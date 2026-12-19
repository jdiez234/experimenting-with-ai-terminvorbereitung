// Runde 8: offene Punkte der Terminvorbereitung (technisch und fachlich, KI-Festlegungen).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSeed} from '../src/seed.mjs';
import {applyAction, applyPatientActionState} from '../src/domain.mjs';
import {MAX_PREP_SNAPSHOTS} from '../src/portal-actions.mjs';

const login = patientId => ({patientId, tokens: []});
function driver(state = createSeed()) {
  const t = {
    s: state,
    patient(session, type, payload = {}) { const r = applyPatientActionState(t.s, session, {type, payload}); t.s = r.state; return r.extra; },
    staff(type, payload, user = 'doctor') { t.s = applyAction(t.s, user, {type, payload, expectedVersion: t.s.version}); return t.s.events[0]; },
    intake(id) { return t.s.intakes.find(i => i.id === id); }
  };
  return t;
}

test('QA-Review Q9: Fassungen behalten Nummer und Zeit, Schnappschüsse höchstens MAX_PREP_SNAPSHOTS', () => {
  const t = driver();
  const KARIN = login('syn-025');
  const courses = ['gleich', 'besser', 'schlechter'];
  for (let n = 0; n < MAX_PREP_SNAPSHOTS + 3; n += 1) {
    t.patient(KARIN, 'reopenPreparation', {intakeId: 'intake-prep-d1'});
    const i = t.intake('intake-prep-d1');
    const locs = structuredClone(i.concern.locations).map(l => ({id: l.id, zoneId: l.zoneId, main: l.main, confirmed: true, radiatesTo: [], radiation: l.radiation, precision: l.precision,
      details: {...l.details, 'concern.course': courses.find(c => c !== l.details['concern.course'])}}));
    t.patient(KARIN, 'updatePreparation', {intakeId: 'intake-prep-d1', patch: {'concern.locations': locs}});
    t.patient(KARIN, 'confirmPreparation', {intakeId: 'intake-prep-d1'});
  }
  const c = t.intake('intake-prep-d1').prep.confirmations;
  assert.equal(c.length, MAX_PREP_SNAPSHOTS + 4);
  assert.equal(c.filter(x => x.snapshot).length, MAX_PREP_SNAPSHOTS);
  assert.ok(c.slice(0, 4).every(x => x.compacted && !x.snapshot && x.version && x.at));
  assert.deepEqual(c.map(x => x.version), c.map((_, k) => k + 1));
});

test('QA-Review Q12: Zurücksetzen entfernt Uploads der Demo-Vorbereitungen und setzt verschobene Termine zurück', () => {
  const t = driver();
  const seedAppt = structuredClone(t.s.appointments.find(a => a.id === 'appt-prep-4'));
  t.s = structuredClone(t.s);
  t.s.uploads = [...(t.s.uploads ?? []), {id: 'upl-demo-x', intakeId: 'intake-prep-d1', name: 'befund.pdf'}, {id: 'upl-other', intakeId: 'intake-anderer', name: 'x.pdf'}];
  Object.assign(t.s.appointments.find(a => a.id === 'appt-prep-4'), {date: '2026-12-24', start: '07:00'});
  const event = t.staff('resetPrepDemo', {confirm: true});
  assert.deepEqual(t.s.uploads.map(u => u.id).filter(x => x.startsWith('upl-')), ['upl-other']);
  assert.deepEqual(event.removedUploads, ['upl-demo-x']);
  const a = t.s.appointments.find(x => x.id === 'appt-prep-4');
  assert.deepEqual([a.date, a.start, a.status], [seedAppt.date, seedAppt.start, 'booked']);
});

// ---------------------------------------------------------------- Runde 8: Fachfestlegungen (KI-Festlegung, ärztliche Freigabe ausstehend)
import * as P from '../src/portal.mjs';
import * as PP from '../src/prep-paths.mjs';
import * as AN from '../src/anamnesis.mjs';
import {practiceOpenState, R8_ORIGIN, R10_ORIGIN} from '../src/portal-rules.mjs';
import {PRACTICE_RULES, practiceRuleHits} from '../src/practice-rules.mjs';
import {validatePrepSummary} from '../src/ai.mjs';
import {prepSamples} from '../src/prep-seed.mjs';
const loc = (id, base, details = {}) => ({id, confirmed: true, radiatesTo: [], ...base, details});
const code = expected => error => error.code === expected;

test('R8: Version, Herkunft, Warnzeichen mit Stufe und Ziel, Altwerte lesbar', () => {
  // Runde 10: Regelversion prep-3; PR13/PR14 als Entwurf der Runde 10.
  assert.equal(PP.PREP_RULES_VERSION, 'prep-3 (KI-Festlegung R10, ärztliche Freigabe ausstehend)');
  for (const f of ['concern.injuryAny', 'concern.bloodThinner', 'concern.tinglingWhere', 'prep.filledBy']) assert.equal(P.PORTAL_FIELDS[f].origin, R8_ORIGIN, f);
  assert.equal(PRACTICE_RULES.length, 16); // R10-Review F2-3: PR15; F3-9: PR16
  assert.ok(PRACTICE_RULES.every(r => r.origin === (['PR13', 'PR14', 'PR15', 'PR16'].includes(r.id) ? R10_ORIGIN : R8_ORIGIN)));
  assert.deepEqual(P.urgentLevelOf(['fieber']), {level: 'heute', afterHours: '116117', signs: [P.urgentSignInfo('fieber')]});
  assert.equal(P.urgentLevelOf(['fieber', 'blutung']).level, 'sofort');
  assert.equal(P.urgentLevelOf(['druck_nach_verletzung']).afterHours, 'notaufnahme');
  assert.equal(P.urgentSignInfo('nach_operation').level, 'heute');
  const kid = P.optionsFor('concern.urgentSigns', {prep: {audience: {age: 10, group: 'kind'}}}).map(o => o.value);
  const adult = P.optionsFor('concern.urgentSigns', {prep: {audience: {age: 40, group: 'erwachsen'}}}).map(o => o.value);
  assert.ok(kid.includes('kind_hinken_fieber') && !kid.includes('bein_dick_warm'));
  assert.ok(!adult.includes('kind_hinken_fieber') && adult.includes('bein_dick_warm'));
  assert.ok(!P.PORTAL_FIELDS['concern.urgentSigns'].options.some(o => /Kribbeln/.test(o.label)), 'Kribbeln allein ist kein Warnzeichen');
});

test('R8 O4: Sprechzeiten und Texte je Stufe – kein Rückrufversprechen', () => {
  const s = createSeed();
  const h = s.settings.portal.hours;
  assert.equal(practiceOpenState(h, '2026-11-09', '10:00'), 'offen');
  assert.equal(practiceOpenState(h, '2026-11-09', '16:45'), 'schliesst_bald');
  assert.equal(practiceOpenState(h, '2026-11-09', '19:30'), 'geschlossen');
  assert.equal(practiceOpenState(h, '2026-11-08', '10:00'), 'geschlossen', 'Sonntag');
  assert.equal(practiceOpenState(null, '2026-11-09', '10:00'), 'unbekannt');
  const texts = [];
  for (const openState of ['offen', 'schliesst_bald', 'geschlossen', 'unbekannt']) for (const [level, afterHours] of [['sofort', '112'], ['sofort', 'notaufnahme'], ['heute', '116117'], ['heute', 'notaufnahme']]) {
    const e = PP.prepEscalation({level, afterHours, openState});
    texts.push(e.lines.join(' '));
    assert.ok(e.lines.some(x => x.includes('Diese Seite wird nicht laufend beobachtet.')));
    assert.equal(e.phone.text, 'Telefonnummer der Praxis: in dieser Demo nicht hinterlegt');
  }
  assert.ok(texts.every(t => !/erreichbar|wir rufen|ruft .* an|Rückruf/i.test(t)));
  assert.match(PP.prepEscalation({level: 'heute', openState: 'offen'}).lines[0], /Rufen Sie jetzt die Praxis an/);
  assert.match(PP.prepEscalation({level: 'heute', openState: 'geschlossen'}).lines[0], /Die Praxis ist gerade geschlossen.*116 117/);
  assert.match(PP.prepEscalation({level: 'heute', afterHours: 'notaufnahme', openState: 'geschlossen'}).destination.text, /Notaufnahme eines Krankenhauses/);
  assert.match(PP.prepEscalation({level: 'heute', openState: 'offen', appointmentToday: '14:00'}).lines.join(' '), /Ihr Termin ist heute um 14:00 Uhr/);
  assert.match(PP.unsureHint({openState: 'offen', closesAt: '12:00'}), /\(bis 12:00 Uhr\)/);
});

test('R8 O4: Stufe 2 – Aufgabe, Stufe am Vorgang, nach ärztlicher Sichtung wieder ergänzbar; „weiß ich nicht“ geht weiter', () => {
  const t = driver();
  const ILKA = login('syn-022');
  const {intakeId: id} = t.patient(ILKA, 'startPreparation', {appointmentId: 'appt-prep-1'});
  t.staff('setPrepDemoClock', {clock: '19:30'});
  const r = t.patient(ILKA, 'updatePreparation', {intakeId: id, patch: {'concern.urgentSigns': ['fieber']}});
  assert.equal(r.prep.escalation.level, 'heute');
  assert.equal(r.prep.openState, 'geschlossen');
  t.patient(ILKA, 'confirmPreparation', {intakeId: id});
  const i = t.intake(id);
  assert.deepEqual([i.status, i.escalation.level], ['eskaliert', 'heute']);
  // Praxisreview A8-6: konkrete Handlung, gezeigter Weg, Eingang außerhalb der Sprechzeiten, fällig zum nächsten Öffnungsbeginn.
  const urgentTask = t.s.tasks.find(x => x.intakeId === id && x.portalTask === 'urgent');
  assert.match(urgentTask.title, /^Stufe 2: Arzt heute vorlegen; ruft der Patient an, sofort durchstellen – Patient sah „116 117 anrufen“ \(Eingang 19:30 außerhalb der Sprechzeiten\); kein Rückruf zugesagt$/);
  assert.ok(urgentTask.dueDate > t.s.settings.demoDate && /^\d\d:\d\d$/.test(urgentTask.dueTime), 'fällig zum nächsten Öffnungsbeginn');
  assert.deepEqual([i.escalation.shown.openState, i.escalation.shown.clock, i.escalation.shown.route], ['geschlossen', '19:30', '116 117 anrufen']);
  assert.match(t.s.tasks.find(x => x.intakeId === id && x.portalTask === 'doctor').title, /^Ärztliche Prüfung: Terminvorbereitung – Stufe 2: Fieber ≥ 38 °C/);
  assert.throws(() => t.patient(ILKA, 'reopenPreparation', {intakeId: id}), code('INTAKE_ESCALATED'));
  t.staff('doctorReviewIntake', {intakeId: id, verdict: 'bestaetigt'});
  // QA-Review Q8-2: nach ärztlicher Sichtung ist die Stufe-2-Aufgabe erledigt (mit Vermerk).
  const closed = t.s.tasks.find(x => x.id === urgentTask.id);
  assert.deepEqual([closed.status, closed.closedNote], ['done', 'ärztlich gesichtet (doctor)']);
  assert.equal(t.patient(ILKA, 'reopenPreparation', {intakeId: id}).status, 'ergaenzung');
  assert.equal(PP.prepPlan(t.intake(id)).escalated, false);
  // Warnzeichen werden neu gefragt; die gesichtete Stufe 2 bleibt archiviert und in der Arztansicht sichtbar; Bestätigen eskaliert nicht erneut.
  assert.equal(PP.prepPlan(t.intake(id)).next.key, 'C:concern.urgentSigns');
  assert.deepEqual(t.intake(id).escalationHistory.map(e => [e.level, e.signs]), [['heute', ['fieber']]]);
  t.patient(ILKA, 'updatePreparation', {intakeId: id, patch: {'concern.urgentSigns': ['keine']}});
  assert.match(AN.preAnamnesis(t.intake(id)).kopf.warnzeichen.text, /früher Stufe 2 .*Fieber.*ärztlich gesichtet/);
  // Ohne neues Warnzeichen gilt wieder der normale Ablauf: Die noch offenen Kernfragen sind zu beantworten, es eskaliert nichts erneut.
  assert.throws(() => t.patient(ILKA, 'confirmPreparation', {intakeId: id}), code('INTAKE_INCOMPLETE'));
  assert.equal(t.intake(id).status, 'ergaenzung');
  assert.equal(PP.prepPlan(t.intake(id)).escalated, false);
  // „weiß ich nicht“: Hinweis, Flag unklar ohne Rückrufzusage, Erfassung geht weiter
  const t2 = driver();
  const {intakeId: id2} = t2.patient(ILKA, 'startPreparation', {appointmentId: 'appt-prep-1'});
  const u = t2.patient(ILKA, 'updatePreparation', {intakeId: id2, patch: {'concern.urgentSigns': 'unbekannt'}});
  assert.equal(u.prep.plan.escalated, false);
  assert.equal(u.prep.plan.next.key, 'C:concern.locations');
  assert.match(t2.intake(id2).flags.find(f => f.code === 'unklar').text, /kein Rückruf zugesagt/);
  assert.throws(() => t2.staff('setPrepDemoClock', {clock: '25:00'}), code('INVALID_PAYLOAD'));
});

test('R8 O2: Unfall je Stelle, abgeleiteter Unfallweg, Trauma nur an der verletzten Stelle, zeitnah', () => {
  const t = driver();
  const PAUL = login('syn-023');
  const {intakeId: id} = t.patient(PAUL, 'startPreparation', {appointmentId: 'appt-prep-2'});
  t.patient(PAUL, 'updatePreparation', {intakeId: id, patch: {'concern.urgentSigns': ['keine'], 'concern.locations': [loc('s1', {zoneId: 'schulter-aussen-links', main: true}), loc('s2', {zoneId: 'knie-vorne-rechts'})], 'concern.injuryAny': 'ja'}});
  let plan = PP.prepPlan(t.intake(id));
  assert.ok(plan.pending.some(x => x.key === 'C:concern.injuryLocations'));
  assert.equal(t.intake(id).identity.accident, 'anderer');
  t.patient(PAUL, 'updatePreparation', {intakeId: id, patch: {'concern.injuryLocations': ['s2'], 'identity.accidentPlace': 'arbeit', 'concern.locations': [loc('s1', {zoneId: 'schulter-aussen-links', main: true}),
    loc('s2', {zoneId: 'knie-vorne-rechts'}, {'concern.injuryWhen': 'tage', 'concern.injuryHow': ['verdreht', 'knall']})]}});
  const i = t.intake(id);
  assert.equal(i.identity.accident, 'ja');
  plan = PP.prepPlan(i);
  assert.ok(plan.items.some(x => x.key === 'L:s2:concern.injuryWhen') && !plan.items.some(x => x.key === 'L:s1:concern.injuryWhen'));
  assert.ok(plan.items.some(x => x.key === 'C:identity.accidentDate'), 'D-Arzt-Ort → Unfalltag');
  assert.ok(i.flags.some(f => f.code === 'zeitnah') && i.flags.some(f => f.code === 'unfall'));
  assert.equal(AN.intakeForLocation(i, 's1').identity.accident, 'nein', 'F4: keine Trauma-Hypothesen an der Schulter');
  assert.equal(AN.intakeForLocation(i, 's2').identity.accident, 'ja');
  assert.ok(practiceRuleHits(i).some(x => x.id === 'PR6' && x.locationId === 's2'));
  t.patient(PAUL, 'updatePreparation', {intakeId: id, patch: {'concern.injuryAny': 'nein'}});
  assert.deepEqual([t.intake(id).identity.accident, t.intake(id).identity.accidentPlace], ['nein', null]);
});

test('R8 O5/O6/O7/O9: Sicherheitsblock, Kraft/Kribbeln-Ort, Gehfrage, Händigkeit, Praxisregeln', () => {
  const t = driver();
  const d2 = t.intake('intake-prep-d2');
  const hits = practiceRuleHits(d2).map(x => x.id);
  assert.ok(hits.includes('PR1'));
  const brief = AN.preAnamnesis(d2);
  assert.ok(brief.kopf.sicherheit.some(x => /^Blutverdünnung: nein/.test(x.text)));
  assert.ok(brief.stellen[0].rows.some(r => r.label === 'Kribbeln, Ort laut Patient' && /Unterschenkel/.test(r.text)));
  assert.ok(brief.stellen[0].rows.some(r => r.label === 'Anhalten beim Gehen'));
  assert.ok(!brief.hinweise.some(h => h.code === 'arztpruefung' && /Zusatzangaben/.test(h.text)));
  // Kraftminderung je Region, „streckt nicht“ nur Knie
  const arm = P.optionsFor('concern.observations', null, {location: {zoneId: 'schulter-aussen-links'}});
  const knee = P.optionsFor('concern.observations', null, {location: {zoneId: 'knie-vorne-rechts'}});
  assert.match(arm.find(o => o.value === 'kraft_weniger').label, /Arm oder die Hand/);
  assert.ok(knee.some(o => o.value === 'streckt_nicht') && !arm.some(o => o.value === 'streckt_nicht'));
  const tingle = P.optionsFor('concern.tinglingWhere', null, {location: {zoneId: 'ruecken-unten', radiatesTo: ['wade-rechts']}}).map(o => o.value);
  assert.ok(tingle.includes('wie_ausstrahlung') && tingle.includes('beide_beine') && !tingle.includes('beide_arme'));
  // PR5 Implantat mit Entzündungszeichen, PR2/PR12, PR10
  const syn = {kind: 'voranamnese', concern: {urgentSigns: ['keine'], locations: [loc('s1', {zoneId: 'knie-vorne-rechts'}, {'concern.siteSurgery': ['kuenstliches_gelenk'], 'concern.observations': ['schwellung', 'kraft_weniger', 'kribbeln'], 'concern.tinglingWhere': ['beide_beine']}),
    loc('s2', {zoneId: 'ruecken-unten'}, {'concern.walkingStop': 'stehen_reicht'})]}, identity: {}, prep: {}};
  const ids = practiceRuleHits(syn).map(x => x.id);
  for (const r of ['PR2', 'PR5', 'PR10', 'PR12']) assert.ok(ids.includes(r), r);
});

test('R8 O10: Kinderpfad – Altersgruppen, Sorgeberechtigte, keine Schwangerschaft, childFunction statt Alltag, Jugendliche gefragt', () => {
  const t = driver();
  const LENA = login('syn-028');
  const {intakeId: id, prep} = t.patient(LENA, 'startPreparation', {appointmentId: 'appt-prep-7'});
  assert.deepEqual([prep.audience.group, prep.audience.age, prep.filledBy], ['kind', 10, 'sorgeberechtigt']);
  t.patient(LENA, 'updatePreparation', {intakeId: id, patch: {'concern.urgentSigns': ['keine'], 'concern.locations': [loc('s1', {zoneId: 'knie-vorne-rechts'}, {'concern.childFunction': ['hinkt']})]}});
  const plan = PP.prepPlan(t.intake(id));
  assert.ok(plan.items.some(x => x.key === 'L:s1:concern.childFunction') && !plan.items.some(x => x.field === 'concern.activities'));
  assert.ok(!plan.items.some(x => x.field === 'concern.pregnancy' || x.field === 'concern.workLoad'));
  assert.ok(practiceRuleHits(t.intake(id)).some(x => x.id === 'PR9'));
  assert.equal(P.labelFor('concern.bloodThinner', prep.audience), 'Nimmt Ihr Kind Medikamente zur Blutverdünnung?');
  assert.deepEqual(['klein', 'kind', 'jugend', 'erwachsen'], [PP.audienceOf('2022-01-01', '2026-12-10').group, PP.audienceOf('2014-01-01', '2026-12-10').group, PP.audienceOf('2009-06-01', '2026-12-10').group, PP.audienceOf('1990-01-01', '2026-12-10').group]);
  const teen = {kind: 'voranamnese', concern: {locations: []}, identity: {}, prep: {audience: {age: 17, group: 'jugend'}}};
  assert.equal(PP.prepPlan(teen).pending[0].key, 'C:prep.filledBy');
});

test('R8 R1b: Warnwort im eigenen Text → Rückfrage statt Abbruch; Zeichen gilt mit Stufe, „Nein“ → ärztliche Sichtung', () => {
  const t = driver();
  const ILKA = login('syn-022');
  const {intakeId: id} = t.patient(ILKA, 'startPreparation', {appointmentId: 'appt-prep-1'});
  t.patient(ILKA, 'updatePreparation', {intakeId: id, patch: {'concern.urgentSigns': ['keine'], 'concern.text': 'Erfundenes Beispiel. Das Bein ist taub.'}});
  let i = t.intake(id);
  assert.equal(i.status, 'entwurf');
  assert.ok(PP.prepPlan(i).pending.some(x => x.rule === 'R1b'));
  assert.throws(() => t.patient(ILKA, 'confirmPreparation', {intakeId: id}), code('INTAKE_INCOMPLETE'));
  t.patient(ILKA, 'updatePreparation', {intakeId: id, patch: {'prep.textWarningRecheck': ['keine']}});
  i = t.intake(id);
  assert.ok(i.flags.some(f => f.code === 'arztpruefung' && /Rückfrage verneint/.test(f.text)));
  t.patient(ILKA, 'updatePreparation', {intakeId: id, patch: {'prep.textWarningRecheck': ['taubheit_laehmung']}});
  assert.equal(t.intake(id).status, 'eskaliert');
  assert.equal(t.intake(id).flags.find(f => f.code === 'dringlich').level, 'sofort');
  // Andere Vorgangsarten: Freitext eskaliert weiter sofort; prep.* nur in der Vorbereitung
  assert.ok(P.flagsOf({kind: 'beschwerden', concern: {text: 'Das Bein ist taub.'}, identity: {}}, null).some(f => f.code === 'dringlich'));
  assert.ok(P.applyPatch({concern: {unknown: [], answerStates: {}}, identity: {contact: {}}}, {'prep.filledBy': 'selbst'}).errors.length);
});

test('R8: Prüfseite in Satzform, KI-Validator bindet Kribbeln an den Ort, Seed-Fingerabdruck konsistent', () => {
  const s = createSeed();
  const d1 = AN.patientSummary(s.intakes.find(i => i.id === 'intake-prep-d1'));
  assert.ok(d1.flatMap(x => x.lines).some(l => l.text === 'Alltag – Schwerer: Treppensteigen, Gehen · Geht nicht: Knien oder Hocken · Mache ich sonst nicht: Sport'));
  assert.ok(d1.find(x => x.key === 'stelle-s1').lines.some(l => /^Kein Unfall$/.test(l.text)));
  assert.ok(!d1.find(x => x.key === 'alltag').lines.some(l => /Unfall/.test(l.text)));
  const d2 = prepSamples().find(x => x.id === 'prep-d2');
  assert.throws(() => validatePrepSummary({items: [{text: 'Kribbeln, Ameisenlaufen oder taubes Gefühl.', keys: ['L:s1:concern.observations']}]}, d2), code('AI_INVALID_OUTPUT'));
  assert.equal(validatePrepSummary({items: [{text: 'Kribbeln, Ameisenlaufen oder taubes Gefühl am Unterschenkel oder Wade.', keys: ['L:s1:concern.observations', 'L:s1:concern.tinglingWhere']}]}, d2).length, 1);
  for (const sample of prepSamples()) assert.equal(AN.prepFingerprint(s.intakes.find(i => i.id === sample.intakeId)), sample.fingerprint, sample.id);
});

test('KI-Zusammenfassung: satzweise Prüfung – gültige Sätze bleiben, verworfene nur gezählt; unter der Hälfte alles verworfen', async () => {
  const {filterPrepSummary} = await import('../src/ai.mjs');
  const {prepSamples} = await import('../src/prep-seed.mjs');
  const sample = prepSamples().find(x => x.id === 'prep-d2');
  const goal = sample.lines.find(l => l.key === 'C:concern.goal');
  const good = {text: `Ziel: ${goal.antwort}`, keys: ['C:concern.goal']};
  const bad = {text: 'Bandscheibenvorfall wahrscheinlich.', keys: ['C:concern.goal']};
  const r = filterPrepSummary({items: [good, good, bad]}, sample);
  assert.equal(r.items.length, 2);
  assert.equal(r.rejected.length, 1);
  assert.doesNotMatch(r.rejected[0], /Bandscheibenvorfall/, 'verworfener Satztext wird nicht übernommen');
  assert.throws(() => filterPrepSummary({items: [good, bad, bad]}, sample), /zu viele Sätze verworfen/);
  assert.throws(() => filterPrepSummary({items: [good], extra: 1}, sample), /unerwartete Felder/);
});
