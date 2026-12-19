// Runde 10 (docs/R10-SPEZIFIKATION.md, Paket I1): Unterscheidungsbildschirm, bedingte Unterscheidungsfragen, „Ihr Termin“, PR13/PR14,
// Wissensbasis-Schärfungen und Zustände je Kriterium. Nur synthetische Daten.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSeed} from '../src/seed.mjs';
import {applyPatientActionState} from '../src/domain.mjs';
import * as P from '../src/portal.mjs';
import * as PP from '../src/prep-paths.mjs';
import * as AN from '../src/anamnesis.mjs';
import * as D from '../src/decision-aid.mjs';
import {practiceRuleHits} from '../src/practice-rules.mjs';
import {KNOWLEDGE_BASE as KB} from '../src/knowledge.mjs';
import {prepSamples} from '../src/prep-seed.mjs';

const loc = (id, base, details = {}) => ({id, confirmed: true, radiatesTo: [], ...base, details});
const mk = (locations, extra = {}, audience = {age: 52, group: 'erwachsen', gender: 'weiblich'}, prep = {}) => ({kind: 'voranamnese', concern: {unknown: [], answerStates: {}, urgentSigns: ['keine'], locations, ...extra},
  identity: {contact: {}, birthDate: `${2026 - audience.age}-01-01`}, prep: {audience, skipped: [], ...prep}});
const patient = (s, patientId, type, payload) => { const r = applyPatientActionState(s, {patientId, tokens: []}, {type, payload}); return [r.state, r.extra]; };

test('R10 Entscheidung 1: ein Unterscheidungsbildschirm je Stelle mit Beginn, Muster der Region und Auslösern; Beginn entfällt bei Unfall', () => {
  const knee = PP.prepPlan(mk([loc('s1', {zoneId: 'knie-innen-rechts', main: true})]));
  // R12 Prüfschleife 2 (RP1-22): dieselben drei Fragen auf zwei Bildschirmen (beginn: Beginn und Auslöser; muster: Muster der Region).
  assert.deepEqual(knee.kern.filter(x => ['beginn-s1', 'muster-s1'].includes(x.screen)).map(x => x.field), ['concern.onset', 'concern.kneePattern', 'concern.triggers']);
  assert.deepEqual(knee.kern.filter(x => x.screen === 'beginn-s1').map(x => x.field), ['concern.onset', 'concern.triggers']);
  const injured = PP.prepPlan(mk([loc('s1', {zoneId: 'schulter-aussen-rechts', main: true}, {'concern.injuryWhen': 'tage'})], {injuryAny: 'ja'}));
  assert.deepEqual(injured.kern.filter(x => x.screen === 'muster-s1').map(x => x.field), ['concern.shoulderPattern'], 'nach frischem Unfall nur das Muster');
  // Muster je Region (Z-KN … Z-FU); Schulterblatt ohne Schulter-Muster, Rücken nur mit Beinausstrahlung, Schulter/Hüfte/Nacken ab 16 Jahren.
  const field = (zoneId, base = {}, audience) => PP.patternFieldOf(mk([], {}, audience), loc('s1', {zoneId, ...base}));
  assert.deepEqual([field('huefte-aussen-rechts'), field('nacken'), field('hand-vorne-rechts'), field('ellenbogen-aussen-links'), field('sprunggelenk-aussen-rechts'), field('schulterblatt-rechts'), field('ruecken-unten'),
    field('ruecken-unten', {radiatesTo: ['wade-links']}), field('schulter-vorne-rechts', {}, {age: 12, group: 'kind'})],
  ['concern.hipPattern', 'concern.neckPattern', 'concern.handPattern', 'concern.elbowPattern', 'concern.footPattern', null, null, 'concern.backLegPattern', null]);
  // Höchstens drei Stellen mit Unterscheidungsbildschirm (UX-Leitlinie 1).
  const four = PP.prepPlan(mk(['knie-innen-rechts', 'knie-innen-links', 'schulter-vorne-rechts', 'hand-vorne-links'].map((z, i) => loc(`s${i + 1}`, {zoneId: z, ...(i === 0 ? {main: true} : {})}))));
  assert.deepEqual([...new Set(four.kern.filter(x => x.screen?.startsWith('muster-')).map(x => x.locationId))], ['s1', 's2', 's3']);
});

test('R10 Zeitgrenze (Hauptsitzung): Auslöser im Kern nur, wo Wissensbasis, Praxisregel oder OP-Hinweis ihn auswerten; sonst Vertiefung (V3)', () => {
  // Regionen mit aktivem Eintrag, der concern.triggers prüft (aus der Wissensbasis abgeleitet, gesperrte Einträge zählen nicht).
  assert.deepEqual([...PP.TRIGGER_KB_REGIONS].sort(), ['Hand/Handgelenk', 'Knie', 'Rücken', 'Schulter']);
  const at = (zoneId, audience) => { const i = mk([loc('s1', {zoneId, main: true})], {}, audience); return PP.triggerEvaluatedAt(i, i.concern.locations[0]); };
  // Nacken bei Erwachsenen: Nacken-Einträge gesperrt, PR7 nur außerhalb der Wirbelsäule → Vertiefung. Hüfte, Ellenbogen, Fuß: PR7 (Ruhe/Nacht) → Kern.
  assert.deepEqual(['knie-innen-rechts', 'schulter-vorne-rechts', 'ruecken-unten', 'hand-vorne-rechts', 'huefte-aussen-rechts', 'ellenbogen-aussen-links', 'sprunggelenk-aussen-rechts', 'nacken'].map(z => at(z)),
    [true, true, true, true, true, true, true, false]);
  assert.equal(at('nacken', {age: 12, group: 'kind'}), true, 'Kinder: PR9 wertet nächtlichen Schmerz an jeder Stelle aus');
  const neck = mk([loc('s1', {zoneId: 'nacken', main: true})]);
  assert.deepEqual(PP.prepPlan(neck).kern.filter(x => ['beginn-s1', 'muster-s1'].includes(x.screen)).map(x => x.field), ['concern.onset', 'concern.neckPattern']);
  const deep = PP.prepPlan({...neck, prep: {...neck.prep, depth: 'vertiefung'}});
  assert.ok(deep.vertiefung.some(x => x.rule === 'V3' && x.key === 'L:s1:concern.triggers'), 'Auslöser am Nacken in der Vertiefung');
  // Hüfte mit früherem Unfall: PR7 wertet dort nicht aus, kein Eintrag → Vertiefung.
  const hip = mk([loc('s1', {zoneId: 'huefte-aussen-rechts', main: true}, {'concern.injuryWhen': 'monate'})], {injuryAny: 'ja'});
  assert.ok(!PP.prepPlan(hip).kern.some(x => x.field === 'concern.triggers'));
  for (const id of ['V3', 'A2v']) assert.ok(PP.ruleById(id).purpose && PP.ruleById(id).tier === 'vertiefung', id);
});

test('R10 Zeitgrenze (Entscheidung 4) als echte Grenze im kalibrierten Modell: Demo A ≤ 270 s, Demo B ≤ 510 s', () => {
  // Antworten wie scripts/browser/prep-timing.mjs (A: Knie, seit Monaten, „Noch nichts“; B: Schulter nach Sturz gestern + Nacken).
  const A = mk([loc('s1', {zoneId: 'knie-aussen-rechts', main: true, radiation: 'nein'}, {'concern.since': 'monate', 'concern.course': 'schlechter', 'concern.activities': [{activity: 'gehen', status: 'schwerer'}, {activity: 'treppe', status: 'schwerer'}],
    'concern.observations': ['keine'], 'concern.siteSurgery': ['nein'], 'concern.onset': 'allmaehlich', 'concern.kneePattern': ['keine'], 'concern.triggers': ['belastung'], 'concern.treatmentsTried': ['keine']})],
  {injuryAny: 'nein', bloodThinner: 'nein', allergies: {state: 'keine'}, pregnancy: 'nein', visitWish: ['ursache'], painMeds: 'bedarf', mainLimitation: 'treppe', goal: 'x'}, {age: 44, group: 'erwachsen', gender: 'weiblich'});
  const B = mk([loc('s1', {zoneId: 'schulter-vorne-links', main: true}, {'concern.since': 'heute_gestern', 'concern.course': 'gleich', 'concern.activities': [{activity: 'ueberkopf', status: 'schwerer'}],
    'concern.observations': ['keine'], 'concern.siteSurgery': ['nein'], 'concern.injuryWhen': 'heute_gestern', 'concern.injuryHow': ['gestuerzt'], 'concern.shoulderPattern': ['keine']}),
  loc('s2', {zoneId: 'nacken'}, {'concern.since': 'heute_gestern', 'concern.course': 'schlechter', 'concern.activities': [{activity: 'sitzen', status: 'schwerer'}], 'concern.observations': ['keine'], 'concern.siteSurgery': ['nein'],
    'concern.onset': 'allmaehlich', 'concern.neckPattern': ['keine']})],
  {injuryAny: 'ja', injuryLocations: ['s1'], bloodThinner: 'nein', allergies: {state: 'keine'}, visitWish: ['ursache'], painMeds: 'nein', mainLimitation: 'ueberkopf', goal: 'x', backSigns: ['keine']}, {age: 35, group: 'erwachsen', gender: 'männlich'});
  const a = PP.kernSecondsOf(PP.prepPlan(A));
  assert.ok(a <= PP.KERN_LIMIT_SECONDS.one && a >= 250, `A ${a} s (Messung 269 s)`);
  assert.ok(PP.kernSecondsOf(PP.prepPlan(B)) <= PP.KERN_LIMIT_SECONDS.twoWithAccident, 'B im Modell (die Browsermessung ist verbindlich: 472 s)');
  assert.ok(!PP.prepPlan(B).kern.some(x => x.key === 'L:s2:concern.triggers'), 'B: Auslöser am Nacken in der Vertiefung');
  // R11 (P11-7): Willkommen unterscheidet nach Stellenzahl bzw. Unfall (bewusste Änderung).
  assert.match(PP.DURATION_SHORT, /6–8 Minuten, bei mehreren Stellen oder Unfall 12–15/);
  assert.ok(PP.REALISTIC_FACTOR > 1.3 && PP.REALISTIC_FACTOR < 1.6, 'Restzeit im realistischen Szenario');
});

test('R10 Wortlaut: Fragen ≤ 12 Wörter, Stelle in der Frage, Kinder-Wortlaut „Ihr Kind“', () => {
  const words = text => text.split(/\s+/).filter(Boolean).length;
  const adult = PP.musterTexts(mk([]), loc('s1', {zoneId: 'knie-innen-rechts'}));
  assert.equal(adult.pattern, 'Trifft etwas davon auf Ihr rechtes Knie zu?');
  assert.equal(adult.say, 'Noch kurz zu Ihrem rechten Knie');
  assert.equal(PP.musterTexts(mk([]), loc('s1', {zoneId: 'schulter-vorne-links'})).pattern, 'Trifft etwas davon auf Ihre linke Schulter zu?');
  assert.equal(PP.musterTexts(mk([]), loc('s1', {zoneId: 'ellenbogen-aussen-rechts'})).pattern, 'Trifft etwas davon auf Ihren rechten Ellenbogen zu?');
  const kid = PP.musterTexts(mk([], {}, {age: 10, group: 'kind'}), loc('s1', {zoneId: 'knie-vorne-links'}));
  assert.equal(kid.pattern, 'Trifft etwas davon auf das linke Knie Ihres Kindes zu?');
  assert.match(kid.onset, /Ihrem Kind/);
  assert.match(kid.triggers, /Ihr Kind/);
  for (const t of [adult.onset, adult.triggers, adult.pattern, kid.pattern, kid.onset, kid.triggers]) assert.ok(words(t) <= 12, t);
  for (const f of [...P.PATTERN_FIELDS, 'concern.rotation', 'concern.downhill', 'concern.backOnsetAge', 'concern.inflammatoryContext', 'concern.visitWish', 'concern.treatmentsTried', 'concern.painMeds', 'concern.painMedKind']) {
    const def = P.PORTAL_FIELDS[f];
    assert.ok(words(def.label) <= 12, `${f}: ${def.label}`);
    for (const o of def.options) assert.ok(words(o.label) <= 12, `${f}/${o.value}: ${o.label}`);
    // Review PR10-10: Fußmuster je Zielgruppe – gezählt werden die gezeigten Optionen (Erwachsene bzw. Kinder).
    for (const who of [mk([]), mk([], {}, {age: 10, group: 'kind'})]) assert.ok((P.optionsFor(f, who) ?? def.options).filter(o => o.value !== 'keine').length <= (f.endsWith('Pattern') ? 4 : 9), f);
    assert.equal(def.origin, P.PORTAL_FIELDS['concern.kneePattern'].origin);
  }
  assert.equal(P.labelFor('concern.visitWish', {age: 10, group: 'kind'}), 'Was erhoffen Sie sich für Ihr Kind vom Termin? (bis zu 2)'); // Review PR2-5: Höchstzahl in der Frage
});

test('R10 Entscheidung 2: bedingte Unterscheidungsfragen nur bei offenen Einträgen, höchstens 2 je Stelle, Rest in die Vertiefung', () => {
  // Rücken mit Beinausstrahlung, 74 J., chronisch, nachts → V9 (Gehen) und – R10-Review F2-10 (ab 45 Jahren) – D10 (Beginnalter) im Kern; D3/D9 überzählig → Vertiefung.
  const back = mk([loc('s1', {zoneId: 'ruecken-unten', main: true, radiatesTo: ['wade-rechts']}, {'concern.since': 'laenger', 'concern.triggers': ['nachts'], 'concern.observations': ['steif_morgens']})], {}, {age: 74, group: 'erwachsen'});
  const plan = PP.prepPlan(back);
  assert.deepEqual(plan.kern.filter(x => PP.ruleById(x.rule)?.diff).map(x => x.rule), ['V9', 'D10']);
  assert.ok(plan.kern.filter(x => x.screen === 'diff-s1').every(x => x.conditional));
  assert.deepEqual(PP.prepPlan({...back, prep: {...back.prep, depth: 'vertiefung'}}).vertiefung.filter(x => ['concern.relief', 'concern.downhill'].includes(x.field)).map(x => x.field), ['concern.relief', 'concern.downhill']);
  for (const id of ['V9', 'D9', 'D3', 'D10', 'D7']) assert.ok(PP.ruleById(id).purpose && PP.ruleById(id).separates?.length, id);
  // Schulter ohne Unfall, Überkopf schwerer → Drehbeweglichkeit (Steife vs. Impingement); mit Unfall nicht.
  const shoulder = act => mk([loc('s1', {zoneId: 'schulter-aussen-rechts', main: true}, {'concern.activities': [{activity: 'ueberkopf', status: act}]})]);
  assert.ok(PP.prepPlan(shoulder('schwerer')).kern.some(x => x.rule === 'D7'));
  assert.ok(!PP.prepPlan(shoulder('geht_wie_frueher')).kern.some(x => x.rule === 'D7'));
});

test('R10 Entscheidung 3: „Ihr Termin“ – Erwartung, bisher gemacht (Kern ab Monaten, seit Wochen Vertiefung), Schmerzmittel; Erkrankungen nur bei Spritze/OP-Meinung; Wirkung in der Vertiefung', () => {
  const base = (since, extra = {}, details = {}) => mk([loc('s1', {zoneId: 'knie-innen-rechts', main: true}, {'concern.since': since, ...details})], extra);
  const fresh = PP.prepPlan(base('tage'));
  // R12 Prüfschleife 2 (RP1-22): Erwartung (termin) und „Bisher gemacht, Schmerzmittel“ (bisher) auf zwei Bildschirmen.
  const TERMIN = ['termin', 'bisher'];
  assert.deepEqual(fresh.kern.filter(x => TERMIN.includes(x.screen)).map(x => x.rule), ['A1', 'A3']);
  assert.deepEqual(fresh.kern.filter(x => x.screen === 'termin').map(x => x.rule), ['A1']);
  const months = PP.prepPlan(base('monate', {visitWish: ['spritze'], painMeds: 'taeglich'}, {'concern.treatmentsTried': ['physio', 'mrt']}));
  // R10-Review PR3-3 (Schleife 3): „Was davon hat geholfen?“ (A2k) im Kern direkt unter „Bisher gemacht“.
  assert.deepEqual(months.kern.filter(x => TERMIN.includes(x.screen)).map(x => x.rule), ['A1', 'A2', 'A2k', 'A2c', 'A3', 'A3a']);
  // Review PR10-2: Erkrankungen auf eigenem Bildschirm nach „Ihr Termin“.
  assert.deepEqual(months.kern.filter(x => x.screen === 'erkrankungen').map(x => x.rule), ['V8k']);
  // R10-Review PR3-3 (Schleife 3): die Wirkung steht jetzt im Kern (A2k, zeitneutral gegen gestrichene Zeilen getauscht), nicht mehr in der Vertiefung.
  assert.ok(!months.kern.some(x => x.rule === 'A2a') && months.kern.some(x => x.rule === 'A2k'), 'Wirkung im Kern als A2k');
  assert.ok(!PP.prepPlan({...base('monate', {}, {'concern.treatmentsTried': ['physio']}), prep: {audience: {age: 52, group: 'erwachsen'}, depth: 'vertiefung', skipped: []}}).vertiefung.some(x => x.rule === 'A2a'));
  // Zeitgrenze (Hauptsitzung R10): seit Wochen „bisher gemacht“ nur in der Vertiefung (A2v); Spritze/Bilder und Wirkung folgen dort ohne Budget.
  const weeks = PP.prepPlan(base('wochen', {visitWish: ['spritze'], painMeds: 'taeglich'}));
  assert.deepEqual(weeks.kern.filter(x => TERMIN.includes(x.screen)).map(x => x.rule), ['A1', 'A3', 'A3a']);
  assert.ok(weeks.kern.some(x => x.rule === 'V8k' && x.screen === 'erkrankungen'));
  const deep = PP.prepPlan({...base('wochen', {}, {'concern.treatmentsTried': ['spritze', 'mrt']}), prep: {audience: {age: 52, group: 'erwachsen'}, depth: 'vertiefung', skipped: []}});
  assert.deepEqual(deep.vertiefung.filter(x => ['A2v', 'A2a', 'A2b', 'A2c'].includes(x.rule)).map(x => [x.rule, x.conditional]), [['A2v', false], ['A2a', true], ['A2b', true], ['A2c', true]]);
  assert.ok(!deep.kern.some(x => ['A2b', 'A2c'].includes(x.rule)), 'Anschlussfragen nicht im Kern, wenn A2 in der Vertiefung steht');
  assert.ok(!deep.vertiefung.some(x => x.rule === 'V5'), 'keine doppelte Frage nach Unterlagen');
  assert.ok(!PP.prepPlan(base('wochen')).kern.some(x => x.rule === 'V8k'));
  assert.throws(() => { const r = P.applyPatch({concern: {unknown: [], answerStates: {}}, identity: {}}, {'concern.visitWish': ['ursache', 'spritze', 'linderung']}); if (r.errors.length) throw new Error(r.errors[0].reason); }, /höchstens 2/);
});

test('R10 Entscheidung 6: PR13 (Hände/Gang bei Nackenbeschwerden, heute sichten) und PR14 (tägliche Entzündungshemmer mit Risiko)', () => {
  const neck = mk([loc('s1', {zoneId: 'nacken', main: true}, {'concern.neckPattern': ['ungeschickt']})]);
  assert.ok(practiceRuleHits(neck).some(h => h.id === 'PR13' && /Myelopathie/.test(h.text) && /heute ärztlich sichten/.test(h.text)));
  const flags = P.flagsOf(neck, null);
  assert.ok(flags.some(f => f.rule === 'PR13' && P.isTodayFlag(f)), 'Teamaufgabe mit Frist heute');
  assert.ok(!practiceRuleHits(mk([loc('s1', {zoneId: 'nacken', main: true}, {'concern.neckPattern': ['keine']})])).some(h => h.id === 'PR13'));
  const meds = (extra, age = 52) => practiceRuleHits(mk([loc('s1', {zoneId: 'knie-innen-rechts', main: true})], {painMeds: 'taeglich', painMedKind: ['nsar'], ...extra}, {age, group: 'erwachsen'})).some(h => h.id === 'PR14');
  assert.equal(meds({conditionKinds: ['keine']}), false, 'ohne Risiko (Erkrankungen erfragt) kein Hinweis');
  // R10-Review F2-9: Erkrankungen nicht erfragt → Hinweis „im Termin erfragen“ (ohne zusätzliche Patientenfrage).
  assert.equal(meds({}), true, 'Erkrankungen nicht erfragt');
  assert.equal(meds({conditionKinds: ['keine'], backSigns: ['kortison']}), true, 'Kortison zählt als Risiko');
  assert.equal(meds({bloodThinner: 'ja'}), true);
  assert.equal(meds({conditionKinds: ['magen']}), true);
  assert.equal(meds({}, 70), true);
  assert.equal(meds({painMedKind: ['paracetamol_metamizol'], bloodThinner: 'ja'}), false);
});

test('R10 Entscheidung 5: Zustände je Kriterium – übersprungen, nicht erfragt, verneint, nicht beobachtet; Schlüssel der Antwort', () => {
  const base = mk([loc('s1', {zoneId: 'hand-vorne-rechts', main: true}, {'concern.since': 'monate', 'concern.course': 'gleich', 'concern.observations': ['keine'], 'concern.activities': [{activity: 'greifen', status: 'schwerer'}], 'concern.onset': 'allmaehlich'})],
    {}, {age: 52, group: 'erwachsen'}, {skipped: ['L:s1:concern.handPattern']});
  AN.projectMain(base);
  const h = D.hypotheses(AN.intakeForLocation(base, 's1'), KB, {date: '2026-11-19', urgentAcknowledged: true});
  const kts = h.notShown.find(n => n.id === 'hand-kts');
  const crit = id => kts.criteria.find(c => c.id === id);
  assert.equal(crit('kribbeln').state, 'nicht_beobachtet', '„Nichts davon bemerkt“ = geprüft, verneint');
  assert.equal(crit('nachts').state, 'uebersprungen', 'übersprungenes Muster bleibt „übersprungen“');
  assert.equal(crit('nachts').answerKey, 'L:s1:concern.handPattern');
  assert.equal(crit('ausschuetteln').state, 'nicht_erfragt', 'nicht im Pfad = nicht erfragt');
  assert.equal(h.status, 'tragende_angabe_offen');
  assert.match(h.reason, /tragende Angabe: .*übersprungen/);
  assert.doesNotMatch(h.reason, /Quellenrechte/);
});

test('R10 Entscheidung 5: abgelaufene Quelle mit Grund, Region ohne Eintrag ausdrücklich, Rahmen je Region', () => {
  const shoulder = mk([loc('s1', {zoneId: 'schulter-aussen-rechts', main: true}, {'concern.since': 'monate', 'concern.course': 'gleich', 'concern.onset': 'allmaehlich', 'concern.triggers': ['belastung'],
    'concern.activities': [{activity: 'ueberkopf', status: 'schwerer'}]})]);
  AN.projectMain(shoulder);
  const later = D.hypotheses(AN.intakeForLocation(shoulder, 's1'), KB, {date: '2026-11-21', urgentAcknowledged: true});
  assert.ok(!later.items.some(i => i.id === 'schulter-impingement'));
  assert.match(later.expiredNote, /Subakromiales Impingement.*gültig bis 20\.11\.2026/);
  const foot = mk([loc('s1', {zoneId: 'sprunggelenk-aussen-rechts', main: true}, {'concern.since': 'monate', 'concern.course': 'gleich', 'concern.onset': 'allmaehlich'})]);
  AN.projectMain(foot);
  const f = D.hypotheses(AN.intakeForLocation(foot, 's1'), KB, {date: '2026-11-19', urgentAcknowledged: true});
  assert.equal(f.status, 'kein_eintrag');
  assert.ok(f.notCovered.some(x => /Plantarfasziitis/.test(x)));
});

test('R10: Hypothesen behalten ihre Form (I2) und ergänzen criteria (state, answerKey) und checks mit Quelle', () => {
  const s = createSeed();
  const d5 = s.intakes.find(i => i.id === 'intake-prep-d5');
  const h = D.hypotheses(AN.intakeForLocation(d5, 's1'), KB, {date: '2026-11-19', urgentAcknowledged: true});
  const kts = h.items.find(i => i.id === 'hand-kts');
  assert.ok(kts, 'Demofall d5 zeigt im Kern das Karpaltunnel-Bild');
  for (const k of ['for', 'against', 'context', 'missing', 'clarify', 'sources']) assert.ok(Array.isArray(kts[k]), k);
  assert.ok(kts.for.every(x => x.state === 'belegt' && /^L:s1:|^C:/.test(x.answerKey)));
  // R10-Review DR10-4: eigene Untersuchungsschritte des Eintrags (3–6) mit Quelle und Fundstelle.
  assert.ok(kts.checks.length >= 3 && kts.checks.length <= 6 && kts.checks.every(c => c.sourceRef.sourceId === 'dgh-005-003' && c.sourceRef.locator));
  assert.ok(kts.criteria.find(c => c.id === 'nachts').answerKey === 'L:s1:concern.handPattern');
});

test('R10 Seed v14: je Region mit Quelle zeigt ein Demofall im Kern die passende Erklärung; Fingerabdrücke konsistent', () => {
  const s = createSeed();
  const shown = (id, locId) => D.hypotheses(AN.intakeForLocation(s.intakes.find(i => i.id === id), locId), KB, {date: '2026-11-19', urgentAcknowledged: true}).items.map(i => i.id);
  assert.ok(shown('intake-prep-d1', 's1').includes('knie-arthrose'));
  assert.ok(shown('intake-prep-d2', 's1').includes('ruecken-stenose'));
  assert.ok(shown('intake-prep-d4', 's1').includes('schulter-rm-trauma'));
  assert.ok(shown('intake-prep-d5', 's1').includes('hand-kts'));
  assert.ok(practiceRuleHits(s.intakes.find(i => i.id === 'intake-prep-d1')).some(h => h.id === 'PR14'), 'd1: täglich Ibuprofen + ASS → PR14');
  for (const sample of prepSamples()) assert.equal(AN.prepFingerprint(s.intakes.find(i => i.id === sample.intakeId)), sample.fingerprint, sample.id);
  assert.equal(prepSamples().length, 5);
});

test('R10: Zusammenfassung zum Bestätigen, Antwortprotokoll und neue Fassung auch für Erwartung und Schmerzmittel', () => {
  let s = createSeed();
  let r;
  [s, r] = patient(s, 'syn-022', 'startPreparation', {appointmentId: 'appt-prep-1'});
  const id = r.intakeId;
  [s, r] = patient(s, 'syn-022', 'updatePreparation', {intakeId: id, mode: 'dialog', patch: {'concern.urgentSigns': ['keine'], 'concern.locations': [loc('s1', {zoneId: 'knie-innen-rechts', radiation: 'nein'},
    {'concern.since': 'monate', 'concern.course': 'gleich', 'concern.activities': [{activity: 'treppe', status: 'schwerer'}], 'concern.observations': ['keine'], 'concern.siteSurgery': ['nein'],
      'concern.onset': 'allmaehlich', 'concern.kneePattern': ['anlauf'], 'concern.triggers': ['belastung'], 'concern.treatmentsTried': ['physio']})],
  'concern.injuryAny': 'nein', 'concern.bloodThinner': 'nein', 'concern.allergies': {state: 'keine'}, 'concern.pregnancy': 'nein', 'concern.visitWish': ['ursache'], 'concern.painMeds': 'bedarf', 'concern.goal': 'Erfunden'}});
  const sum = r.prep.summary;
  const all = sum.flatMap(x => x.lines.map(l => l.text)).join(' | ');
  assert.match(all, /Trifft zu: Die ersten Schritte nach dem Sitzen tun weh/);
  // Review PR10-4: Kurzform ohne Beispiel („vor allem bei Belastung und nachts“).
  // R10-Review PR3-10 (Schleife 3): „Fing nach und nach an · vor allem …“.
  assert.match(all, /Fing nach und nach an · vor allem bei Belastung(?!,)/);
  // Zeitgrenze (R10): verdichtete Prüfseite ohne Inhaltsverlust – Warnzeichen im Abschnitt Sicherheit, „nicht operiert“ in der Sicherheitszeile,
  // Markierung und Ausstrahlung in einer Zeile; jede Zeile behält ihre Schlüssel zum Ändern.
  assert.ok(!sum.some(x => x.key === 'vorab'));
  assert.deepEqual(sum.find(x => x.key === 'sicherheit').lines.map(l => l.text), ['Heute keine Warnzeichen', 'Keine Blutverdünnung, keine Allergien, nicht schwanger, nicht operiert']);
  assert.ok(sum.find(x => x.key === 'sicherheit').lines[1].keys.includes('L:s1:concern.siteSurgery'));
  assert.ok(!all.includes('Nicht operiert, kein künstliches Gelenk'));
  assert.match(all, /, strahlt nicht aus/);
  // Review PR2-6: „Ihr Termin“ in bis zu drei Zeilen (Erwartung · Bisher gemacht · Schmerzmittel und Erkrankungen).
  assert.deepEqual(sum.find(x => x.key === 'termin').lines.map(l => l.text), ['Erwartung: Wissen, woher es kommt', 'Bisher gemacht: Physiotherapie', 'Schmerzmittel: Ab und zu']);
  assert.ok(s.intakes.find(i => i.id === id).prep.answerLog.some(e => e.key === 'C:concern.visitWish'));
  [s, r] = patient(s, 'syn-022', 'confirmPreparation', {intakeId: id, mode: 'dialog'});
  [s, r] = patient(s, 'syn-022', 'reopenPreparation', {intakeId: id});
  [s, r] = patient(s, 'syn-022', 'updatePreparation', {intakeId: id, mode: 'dialog', patch: {'concern.visitWish': ['ursache', 'bescheinigung']}});
  [s, r] = patient(s, 'syn-022', 'confirmPreparation', {intakeId: id, mode: 'dialog'});
  assert.equal(r.version, 2, 'Änderung nur der Erwartung ergibt eine neue Fassung');
  assert.ok(s.intakes.find(i => i.id === id).prep.updatedSince.changes.includes('C:concern.visitWish'));
  assert.ok(r.prep.nextSteps.helpful.some(x => /Medikationsplan/.test(x)), 'Hinweis „Medikationsplan mitbringen“');
});
