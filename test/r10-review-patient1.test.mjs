// Review Patientensicht R10, Prüfschleife 1 (docs/R10-REVIEW-PATIENT-1.md, PR10-1 … PR10-13): Bedingungen, Wortlaute und Prüfseite des
// Patientenpfads. Browserabläufe in scripts/browser/prep-check.mjs (A, V, W), Zeitmodell in scripts/browser/prep-timing.mjs. Nur synthetische Daten.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSeed} from '../src/seed.mjs';
import {applyPatientActionState} from '../src/domain.mjs';
import * as P from '../src/portal.mjs';
import * as PP from '../src/prep-paths.mjs';

const loc = (id, base, details = {}) => ({id, confirmed: true, radiatesTo: [], ...base, details});
const mk = (locations, extra = {}, audience = {age: 52, group: 'erwachsen', gender: 'weiblich'}) => ({kind: 'voranamnese', concern: {unknown: [], answerStates: {}, urgentSigns: ['keine'], locations, ...extra},
  identity: {contact: {}, birthDate: `${2026 - audience.age}-01-01`}, prep: {audience, skipped: []}});
const has = (intake, rule) => PP.prepPlan(intake).kern.some(x => x.rule === rule);
const patient = (s, patientId, type, payload) => { const r = applyPatientActionState(s, {patientId, tokens: []}, {type, payload}); return [r.state, r.extra]; };

test('PR10-6: Routinefragen nicht bei Kribbeln nur an der Hand; Sicherheitsanlässe bleiben', () => {
  const hand = where => mk([loc('s1', {zoneId: 'handflaeche-rechts', main: true, radiation: 'nein'}, {'concern.observations': ['kribbeln'], ...(where ? {'concern.tinglingWhere': where} : {})})]);
  assert.equal(has(hand(['an_der_stelle']), 'R6'), false, 'Kribbeln nur an der Stelle');
  assert.equal(has(hand(['hand_daumenseite', 'ganze_hand']), 'R6'), false, 'Kribbeln nur an Fingern bzw. Hand');
  assert.equal(has(hand(['beide_arme']), 'R6'), true, 'Kribbeln an beiden Armen/Händen bleibt Anlass');
  assert.equal(has(hand(['unterarm']), 'R6'), true, 'Kribbeln bis in den Unterarm bleibt Anlass');
  assert.equal(has(hand(null), 'R6'), true, 'Ort offen: weiter gefragt (vorsichtig)');
  assert.equal(PP.backSignsReason(hand(['beide_arme'])), 'kribbeln');
  // Hand mit Ausstrahlung, Knie mit Kribbeln, Nacken: unverändert.
  assert.equal(has(mk([loc('s1', {zoneId: 'handflaeche-rechts', main: true, radiatesTo: ['unterarm-vorne-rechts'], radiation: 'ja'}, {'concern.observations': ['keine']})]), 'R6'), true);
  assert.equal(has(mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.observations': ['kribbeln'], 'concern.tinglingWhere': ['an_der_stelle']})]), 'R6'), true);
  const neck = mk([loc('s1', {zoneId: 'nacken', main: true, radiation: 'nein'}, {'concern.observations': ['keine'], 'concern.since': 'wochen'})]);
  assert.equal(PP.backSignsReason(neck), 'ruecken');
  assert.ok(has(neck, 'R6') && PP.prepPlan(neck).kern.some(x => x.field === 'concern.neckPattern'), 'Nacken: Routinefragen und Hände/Gang (Gangunsicherheit) bleiben');
  // Kribbeln an beiden Armen löst weiter die Rückfrage Blase/Darm bzw. Lähmung aus (R1d).
  assert.ok(has(hand(['beide_arme']), 'R1d'));
});

test('PR10-7: Beginn nicht bei „seit heute oder gestern“; Frage „Kam es plötzlich oder schleichend?“', () => {
  const knee = since => mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': since})]);
  assert.equal(has(knee('heute_gestern'), 'M1'), false);
  assert.equal(has(knee('tage'), 'M1'), true);
  assert.equal(PP.musterTexts(knee('tage'), knee('tage').concern.locations[0]).onset, 'Kam es plötzlich oder schleichend?');
  // Kribbel-Ort: mit Ausstrahlung zuerst „Bis dorthin, wohin es zieht (…)“.
  const back = loc('s1', {zoneId: 'ruecken-unten', main: true, radiatesTo: ['wade-rechts'], radiation: 'ja'});
  const opts = P.optionsFor('concern.tinglingWhere', mk([back]), {location: back});
  assert.equal(opts[0].value, 'wie_ausstrahlung');
  assert.match(opts[0].label, /Bis dorthin, wohin es zieht \(Rechte Wade\)/);
});

test('PR10-4: Auslöser regionsspezifisch, Prüfseite in Kurzform', () => {
  const at = zoneId => PP.triggerOptionsFor(mk([]), loc('s1', {zoneId}));
  const load = zoneId => at(zoneId).find(o => o.value === 'belastung').label;
  assert.match(load('handflaeche-rechts'), /Greifen, Tragen oder Tippen/);
  assert.match(load('schulter-aussen-rechts'), /Arbeiten über Kopf/);
  assert.match(load('ruecken-unten'), /Heben oder langes Stehen/);
  assert.match(load('knie-vorne-rechts'), /z\. B\. Gehen$/);
  assert.equal(at('knie-vorne-rechts').find(o => o.value === 'bewegung').label, 'Bei Bewegung, auch ohne Last');
  assert.equal(PP.triggerReviewText(['belastung', 'nachts']), 'bei Belastung und nachts');
  assert.equal(PP.triggerReviewText(['bewegung', 'belastung', 'ruhe']), 'bei Bewegungen, bei Belastung und in Ruhe');
});

test('PR10-10/PR10-13: Kinder-Fußmuster und Unfallorte, Erwartung „Klären, ob es ernst ist“', () => {
  const child = mk([], {}, {age: 9, group: 'kind'});
  const kid = P.optionsFor('concern.footPattern', child).map(o => o.value);
  assert.deepEqual(kid, ['umknicken_oft', 'hinken', 'nicht_auftreten', 'nach_sport', 'keine']);
  assert.ok(P.optionsFor('concern.footPattern', child).every(o => !/^Ich /.test(o.label)), 'Elternansprache');
  const adult = P.optionsFor('concern.footPattern', mk([])).map(o => o.value);
  assert.ok(!adult.some(v => ['hinken', 'nicht_auftreten', 'nach_sport'].includes(v)));
  assert.match(P.PORTAL_FIELDS['concern.footPattern'].options.find(o => o.value === 'vorfuss_brennen').label, /Sockenfalte/);
  assert.ok(!P.optionsFor('identity.accidentPlace', child).some(o => ['arbeit', 'ehrenamt'].includes(o.value)));
  assert.equal(P.optionsFor('identity.accidentPlace', mk([])).length, 5, 'Erwachsene unverändert');
  assert.ok(P.PORTAL_FIELDS['concern.visitWish'].options.some(o => o.value === 'ernst'));
  // Kinderwerte werden gespeichert (gültige Optionen).
  assert.equal(P.PORTAL_FIELDS['concern.footPattern'].options.filter(o => o.value !== 'keine').length, 7);
});

test('PR10-2/PR10-8: Erkrankungen eigener Bildschirm; Prüfseite ohne interne Begriffe, Übersprungenes nur unter „Noch offen“', () => {
  let s = createSeed();
  let r;
  [s, r] = patient(s, 'syn-022', 'startPreparation', {appointmentId: 'appt-prep-1'});
  const id = r.intakeId;
  [s, r] = patient(s, 'syn-022', 'updatePreparation', {intakeId: id, mode: 'dialog', patch: {'concern.urgentSigns': ['keine'], 'concern.locations': [loc('s1', {zoneId: 'knie-innen-rechts', radiation: 'nein'},
    {'concern.since': 'laenger', 'concern.course': 'schlechter', 'concern.activities': [{activity: 'treppe', status: 'schwerer'}], 'concern.observations': ['kribbeln'], 'concern.tinglingWhere': ['an_der_stelle'], 'concern.siteSurgery': ['nein'],
      'concern.onset': 'allmaehlich', 'concern.kneePattern': ['keine'], 'concern.triggers': ['belastung', 'nachts'], 'concern.treatmentsTried': ['spritze']})],
  'concern.injuryAny': 'nein', 'concern.bloodThinner': 'nein', 'concern.allergies': {state: 'keine'}, 'concern.pregnancy': 'nein', 'concern.visitWish': ['spritze'], 'concern.painMeds': 'nein',
  'concern.backSigns': ['keine'], 'concern.conditionKinds': ['keine'], 'concern.goal': 'Erfunden'}});
  // Spritze-Zeitpunkt (Anschlussfrage) übersprungen – wie nach einem Tipp auf „Weiter“ (PR10-1).
  [s, r] = patient(s, 'syn-022', 'updatePreparation', {intakeId: id, mode: 'dialog', skip: ['L:s1:concern.injectionWhen']});
  assert.ok(r.prep.plan.items.some(x => x.key === 'C:concern.conditionKinds' && x.screen === 'erkrankungen'));
  const all = r.prep.summary.flatMap(x => x.lines.map(l => l.text)).join(' | ');
  // R10-Review PR3-13 (Schleife 3): „Länger“ heißt „Länger als ein Jahr“ (Wortlaut ärztlich abzugleichen).
  assert.match(all, /Seit über einem Jahr, schlechter geworden/);
  assert.match(all, /vor allem bei Belastung und nachts/);
  assert.match(all, /Allgemeine Gesundheitsfragen: nichts davon trifft zu/);
  assert.match(all, /Schmerzmittel: keine/);
  assert.match(all, /Erkrankungen: keine davon/);
  assert.doesNotMatch(all, /Zusatzfragen|Übersprungen|übersprungen|Ziel und weitere Angaben/);
  assert.ok(r.prep.plan.items.find(x => x.key === 'L:s1:concern.injectionWhen').state === 'uebersprungen', 'unter „Noch offen“');
});
