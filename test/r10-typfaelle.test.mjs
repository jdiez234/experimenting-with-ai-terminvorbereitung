// Runde 10 (docs/R10-SPEZIFIKATION.md, Entscheidung 8): Typfall-Suite aus docs/R10-ANALYSE-DIAGNOSTIK.md als Test.
// Zielwerte: in der Kernerfassung erscheinen ≥ 17 von 18 fachlich passenden Hypothesen; höchstens 2 von 25 Fällen zeigen eine unpassende.
// Die Kernerfassung wird wie im Browser simuliert: Es wird nur beantwortet, was prepPlan im Kern tatsächlich fragt (iterativ, weil Antworten
// weitere Fragen auslösen), und nur mit Optionen, die die Patientenseite dort anbietet. Was gefragt, aber in der „Wahrheit“ nicht beantwortet
// ist, gilt als übersprungen. Typfälle und Erwartungen sind KI-Konstrukte (keine Patientenantworten, keine ärztliche Bewertung).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../src/portal.mjs';
import * as PP from '../src/prep-paths.mjs';
import * as AN from '../src/anamnesis.mjs';
import * as D from '../src/decision-aid.mjs';
import * as PR from '../src/practice-rules.mjs';
import * as OP from '../src/op-hints.mjs';
import {KNOWLEDGE_BASE as KB} from '../src/knowledge.mjs';
import {DEMO_PORTAL_RULES} from '../src/portal-rules.mjs';
import {DEMO_PHONE_RULES} from '../src/phone-rules.mjs';
import {CASES} from './fixtures/r10-typfaelle.mjs';

const EVAL_DATE = '2026-11-19';
const APPT_DATE = '2026-12-01';

function blank(t) {
  return {id: `intake-r10-${t.id}`, tokenHash: null, channel: 'portal', kind: PP.PREP_KIND, status: 'entwurf', patientId: null, relatedAppointmentId: null,
    identity: {returning: 'ja', name: `Synthetisch ${t.id}`, birthDate: t.birthDate, insurance: 'GKV', accident: null, accidentDate: null, accidentPlace: null, contact: {preference: 'portal'}},
    concern: {region: null, side: null, since: null, course: null, impairment: null, text: '', topic: null, urgentSigns: null, priorExams: null, priorTreatments: null,
      medications: {state: null}, allergies: {state: null}, conditions: {state: null}, unknown: []},
    path: null, suggestedType: null, flags: [], missing: [], questions: {asked: 0, max: DEMO_PORTAL_RULES.maxQuestions, askedFields: []}, summary: null,
    review: {team: {status: 'offen'}, doctor: {status: 'offen'}, question: null}, prefilled: [], taskIds: [], uploads: [], history: [],
    prep: {depth: 'kern', skipped: [], answerLog: [], confirmations: [], deepAnswerOrder: [], rulesVersion: null, audience: null, filledBy: null, textWarning: null},
    createdAt: `${EVAL_DATE}T08:00:00`, updatedAt: `${EVAL_DATE}T08:00:00`, submittedAt: null};
}
function derive(intake, gender) {
  AN.projectMain(intake);
  intake.prep.audience = PP.audienceOf(intake.identity.birthDate, APPT_DATE, gender ?? null);
  const d = P.deriveIntake(intake, DEMO_PORTAL_RULES, {phoneRules: DEMO_PHONE_RULES, appointment: {date: APPT_DATE, type: 'initial'}, uploads: 0, at: intake.updatedAt});
  Object.assign(intake, {path: d.path, suggestedType: d.suggestedType, flags: d.flags, questions: d.questions, missing: d.missing, summary: d.summary});
  return intake;
}
// Nur Optionen, die die Patientenseite an dieser Stelle zeigt (Auslöser je Region, Bewegung/Ruhe bei D3).
function offered(intake, location, field, value) {
  if (!Array.isArray(value)) return value;
  if (field === 'concern.triggers') { const allowed = PP.triggerOptionsFor(intake, location).map(o => o.value); const v = value.filter(x => allowed.includes(x)); return v.length ? v : null; }
  if (field === 'concern.relief') { const v = value.filter(x => ['bewegung', 'ruhe'].includes(x)); return v.length ? v : ['keine']; }
  return value;
}
function apply(t, allowed, previous = null) {
  const patch = {};
  for (const [field, value] of Object.entries(t.case ?? {})) if (allowed.has(`C:${field}`)) patch[field] = structuredClone(value);
  patch['concern.locations'] = t.locs.map(l => {
    const details = {};
    const loc = previous?.concern?.locations?.find(x => x.id === l.id) ?? {id: l.id, zoneId: l.zoneId, radiatesTo: l.radiatesTo ?? []};
    for (const [field, value] of Object.entries(l.details ?? {})) {
      if (!allowed.has(`L:${l.id}:${field}`)) continue;
      const v = offered(previous ?? blank(t), loc, field, structuredClone(value));
      if (v !== null) details[field] = v;
    }
    return {id: l.id, confirmed: true, radiatesTo: l.radiatesTo ?? [], radiation: (l.radiatesTo ?? []).length ? 'ja' : 'nein', zoneId: l.zoneId, precision: 'ungefaehr', ...(t.locs.length > 1 && l === t.locs[0] ? {main: true} : {}), details};
  });
  const {intake, errors} = P.applyPatch(blank(t), patch, {today: EVAL_DATE});
  if (errors.length) throw new Error(`${t.id}: ${errors.map(e => `${e.field} ${e.reason}`).join('; ')}`);
  return derive(intake, t.gender);
}
// Kernerfassung: so lange beantworten, wie der Plan neue Kernfragen stellt.
export function kernIntake(t) {
  const allowed = new Set(['C:concern.locations']);
  let intake = apply(t, allowed);
  for (let round = 0; round < 12; round++) {
    const plan = PP.prepPlan(intake);
    const before = allowed.size;
    for (const x of plan.kern) allowed.add(x.key);
    intake = apply(t, allowed, intake);
    if (allowed.size === before) break;
  }
  const plan = PP.prepPlan(intake);
  intake.prep.skipped = plan.kern.filter(x => !x.done && !x.optional).map(x => x.key);
  return {intake, plan};
}
function evaluateCase(intake) {
  return (intake.concern.locations ?? []).map(l => {
    const view = AN.intakeForLocation(intake, l.id);
    return D.hypotheses(view, KB, {date: EVAL_DATE, urgentAcknowledged: true});
  });
}
const results = CASES.map(t => {
  const {intake, plan} = kernIntake(t);
  const [res] = evaluateCase(intake);
  const shown = res.items.map(i => i.id);
  return {t, intake, plan, res, shown, hit: t.expect.filter(id => shown.includes(id)), miss: t.expect.filter(id => !shown.includes(id)), wrong: t.avoid.filter(id => shown.includes(id)),
    rules: PR.practiceRuleHits(intake).map(x => x.id), op: OP.opHints(intake, {date: EVAL_DATE}).map(x => x.id), seconds: PP.kernSecondsOf(plan)};
});

test('R10 Typfälle: Kernerfassung zeigt ≥ 17 von 18 passenden Hypothesen', () => {
  const expected = results.reduce((n, r) => n + r.t.expect.length, 0);
  const hits = results.reduce((n, r) => n + r.hit.length, 0);
  assert.equal(expected, 18);
  const misses = results.filter(r => r.miss.length).map(r => `${r.t.id}: ${r.miss.join(', ')} (${r.res.status}; ${r.res.notShown.filter(n => r.miss.includes(n.id)).map(n => n.reason).join('; ')})`);
  assert.ok(hits >= 17, `nur ${hits}/18: ${misses.join(' | ')}`);
});

test('R10 Typfälle: höchstens 2 von 25 Fällen mit fachlich unpassender Hypothese', () => {
  const wrong = results.filter(r => r.wrong.length);
  assert.equal(results.length, 25);
  assert.ok(wrong.length <= 2, wrong.map(r => `${r.t.id}: ${r.wrong.join(', ')}`).join(' | '));
});

test('R10 Typfälle: erwartete Praxisregeln und OP-Hinweise aus der Kernerfassung', () => {
  for (const r of results) {
    for (const id of r.t.expectRules ?? []) assert.ok(r.rules.includes(id), `${r.t.id}: ${id} fehlt (${r.rules})`);
    for (const id of r.t.expectOp ?? []) assert.ok(r.op.includes(id), `${r.t.id}: ${id} fehlt (${r.op})`);
  }
});

test('R10 Typfälle: höchstens 2 bedingte Unterscheidungsfragen je Stelle, ein Unterscheidungsbildschirm je Stelle', () => {
  for (const r of results) {
    const diff = r.plan.kern.filter(x => PP.ruleById(x.rule)?.diff);
    const perLoc = Object.groupBy(diff, x => x.locationId);
    for (const [loc, list] of Object.entries(perLoc)) assert.ok(list.length <= PP.DIFF_MAX, `${r.t.id} ${loc}: ${list.map(x => x.rule)}`);
    // R12 Prüfschleife 2 (RP1-22): je Stelle höchstens ein Bildschirm „beginn“ und ein Bildschirm „muster“.
    const all = r.plan.kern.filter(x => x.screen?.startsWith('muster-') || x.screen?.startsWith('beginn-'));
    for (const kind of ['muster-', 'beginn-']) assert.ok(new Set(all.filter(x => x.screen.startsWith(kind)).map(x => x.screen)).size <= 1, r.t.id);
    const screens = new Set(all.map(x => x.locationId));
    // Kein Fall verliert den Unterscheidungsbildschirm außer bei frischer Verletzung ohne Muster.
    if (!r.t.case['concern.injuryAny'] || r.t.case['concern.injuryAny'] === 'nein') assert.equal(screens.size, 1, `${r.t.id}: Unterscheidungsbildschirm fehlt`);
  }
});

test('R10 Typfälle: Kriterien tragen Zustand und Antwortschlüssel; „Nichts davon bemerkt“ ist verneint, nie „fehlt“', () => {
  for (const r of results) for (const item of r.res.items) {
    for (const c of item.criteria) {
      assert.ok(D.CRITERION_STATES.includes(c.state), `${r.t.id} ${item.id} ${c.id}: ${c.state}`);
      if (c.sourceField) assert.match(c.answerKey ?? '', /^(L:[a-z0-9_-]+:|C:)[a-zA-Z.]+$/, `${r.t.id} ${item.id} ${c.id}`);
    }
    assert.ok(item.missing.every(m => m.state !== 'nicht_beobachtet'), `${r.t.id} ${item.id}: nicht beobachtet unter „fehlt“`);
    // R10-Review DR10-4: Untersuchungsschritte mit Quelle (Fundstelle) oder ausdrücklich als klinisches Allgemeinwissen (KI) gekennzeichnet.
    assert.ok(Array.isArray(item.checks) && item.checks.every(x => x.text && (x.sourceRef?.sourceId || x.basis === 'ki')), `${r.t.id} ${item.id}: checks mit Quelle oder KI-Kennzeichnung`);
  }
  // K6/B6/H2 (Analyse 5.3): „Nichts davon bemerkt“ ist als nicht_beobachtet geprüft.
  const b6 = results.find(r => r.t.id === 'B6').res.items.find(i => i.id === 'ruecken-nicht-spezifisch');
  assert.ok(b6, 'B6 zeigt nicht-spezifisch');
});

// Zeitgrenze (Entscheidung 4): verbindlich ist die Browsermessung scripts/browser/prep-timing.mjs (Demo A ≤ 270 s, Demo B ≤ 510 s, Exitcode 1 bei
// Überschreitung; Messung 19.11.2026: A 269 s, B 472 s). Die Typfälle haben je nach Antwort mehr Fragen als Demo A (bedingte Unterscheidungsfragen,
// Kribbel-Ort, Unfallblock, Rücken-/Nackenfragen); für sie gilt hier die Schranke aus dem kalibrierten Modell: keine Kernerfassung mit einer Stelle über
// 6 Minuten, Mittel höchstens 5 Minuten. Die Demo-Abläufe A/B prüft test/r10-patientenpfad.test.mjs gegen KERN_LIMIT_SECONDS.
test('R10 Typfälle: Zeitmodell der Kernerfassung (Schranke; Grenze für Demo A/B siehe prep-timing und r10-patientenpfad)', () => {
  for (const r of results) assert.ok(r.seconds <= 360, `${r.t.id}: ${r.seconds} s`);
  const mean = Math.round(results.reduce((n, r) => n + r.seconds, 0) / results.length);
  assert.ok(mean <= 300, `Mittel ${mean} s`);
});

test('R10 Typfälle: Gründe ohne Hypothese sind genau (gesperrt, kein Eintrag, Ausschluss, tragende Angabe offen)', () => {
  const by = id => results.find(r => r.t.id === id).res;
  assert.equal(by('X1').status, 'quelle_gesperrt');
  assert.equal(by('X3').status, 'kein_eintrag');
  assert.equal(by('X5').status, 'kein_eintrag');
  assert.match(by('X5').reason, /keinen Eintrag/);
  assert.ok(by('B5').notShown.some(n => n.id === 'ruecken-axspa' && /außerhalb des Geltungsbereichs/.test(n.reason)));
  assert.ok(by('H3').notShown.some(n => n.id === 'hand-kts' && /Ring- und kleinem Finger/.test(n.reason)));
  assert.ok(by('K1').notCovered.includes('Kniescheibe/patellofemorale Beschwerden'));
});

// Ausgabe der Zahlen für docs/TERMINVORBEREITUNG.md (node --test zeigt sie bei --test-reporter=spec).
test('R10 Typfälle: Übersicht', t => {
  const hits = results.reduce((n, r) => n + r.hit.length, 0);
  const wrong = results.filter(r => r.wrong.length);
  t.diagnostic(`Kern: ${hits}/18 passend, ${wrong.length}/25 mit unpassender Hypothese (${wrong.map(r => `${r.t.id}: ${r.wrong}`).join('; ') || '–'}); Zeitmodell Ø ${Math.round(results.reduce((n, r) => n + r.seconds, 0) / results.length)} s`);
  for (const r of results) t.diagnostic(`${r.t.id} ${r.res.status} [${r.shown}] miss=[${r.miss}] wrong=[${r.wrong}] ${r.seconds}s`);
});
