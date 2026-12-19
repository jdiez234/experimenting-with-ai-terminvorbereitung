// Runde 8: Befunde des Patienten-/UX-KI-Reviews (docs/R8-REVIEW-PATIENT.md, P8-1 … P8-20). Nur Darstellung, Reihenfolge und Kürze;
// fachliche Logik (Warnzeichen, Stufen, Praxisregeln, Rückfragen) unverändert. Nur synthetische Daten.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as PP from '../src/prep-paths.mjs';
import * as AN from '../src/anamnesis.mjs';
import * as P from '../src/portal.mjs';

const loc = (id, base, details = {}) => ({id, confirmed: true, radiatesTo: [], ...base, details});
const mk = (locations, extra = {}, prep = {}) => ({kind: 'voranamnese', concern: {unknown: [], answerStates: {}, urgentSigns: ['keine'], locations, ...extra}, identity: {contact: {}}, prep: {audience: {age: 44, group: 'erwachsen', gender: 'weiblich'}, ...prep}});
const screenOf = (plan, rule, locationId = null) => plan.items.find(x => x.rule === rule && (locationId === null || x.locationId === locationId))?.screen ?? null;

test('P8 (Kürze): Seit wann, Verlauf und – bei einer Stelle – Unfallfrage auf einem Bildschirm; Plan, Bedingungen und Reihenfolge unverändert', () => {
  const one = PP.prepPlan(mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true})]));
  assert.equal(screenOf(one, 'R3', 's1'), 'zeit-s1');
  assert.equal(screenOf(one, 'R4', 's1'), 'zeit-s1');
  // R12 Prüfschleife 1 (RD1-5, „ein Gedanke je Bildschirm“): die Unfallfrage auf einem eigenen Bildschirm direkt danach; die Stärke bleibt bei „Seit wann“ (Zeit vor Aufteilung, gemessen).
  assert.equal(screenOf(one, 'U1'), 'unfallfrage');
  assert.equal(screenOf(one, 'V4k', 's1'), 'staerke-s1', 'R12 Prüfschleife 2 (RP1-22): die Stärke auf einem eigenen Bildschirm');
  // Reihenfolge der Kernfragen wie bisher (R0–R9); Runde 10: Unterscheidungsbildschirm (M1, Z-KN, M3) nach dem Unfallblock, „Ihr Termin“ (A1, A3) nach dem Ziel.
  // R10-Review PR3-3 (Schleife 3): Stärke der Hauptbeschwerde (V4k) auf dem Bildschirm „Seit wann“.
  assert.deepEqual(one.kern.map(x => x.rule), ['R1', 'R2', 'S1', 'S2', 'S3', 'S4', 'R3', 'R4', 'V4k', 'U1', 'R5', 'V1', 'M1', 'Z-KN', 'M3', 'R8', 'A1', 'A3', 'R9']);
  assert.deepEqual(['M1', 'Z-KN', 'M3'].map(id => screenOf(one, id, 's1')), ['beginn-s1', 'muster-s1', 'beginn-s1']);
  assert.deepEqual(['A1', 'A3'].map(id => screenOf(one, id)), ['termin', 'bisher']);
  const two = PP.prepPlan(mk([loc('s1', {zoneId: 'schulter-aussen-links', main: true}), loc('s2', {zoneId: 'nacken'})], {injuryAny: 'ja'}));
  assert.equal(screenOf(two, 'U1'), 'unfallfrage', 'bei mehreren Stellen eigene Unfallfrage');
  assert.equal(screenOf(two, 'U2'), 'unfallfrage', 'verletzte Stelle direkt unter der Unfallfrage');
  // Schreibhand auf dem Bildschirm „Seit wann“ der Schulter, nach Seit wann und Verlauf.
  assert.equal(screenOf(two, 'H1'), 'zeit-s1');
  const order = two.kern.map(x => x.rule);
  assert.ok(order.indexOf('H1') > order.indexOf('R4'));
});

test('P8 (Kürze): Unfallort auf dem Bildschirm „Wann und wie“, wichtigste Einschränkung und Ziel auf einem Bildschirm', () => {
  const i = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.activities': [{activity: 'treppe', status: 'schwerer'}, {activity: 'knien', status: 'nicht_moeglich'}]})], {injuryAny: 'ja'});
  const plan = PP.prepPlan(i);
  assert.equal(screenOf(plan, 'U5'), screenOf(plan, 'U3', 's1'));
  assert.equal(screenOf(plan, 'R7'), 'ziel');
  assert.equal(screenOf(plan, 'R8'), 'ziel');
});

test('P8-2: immer sechs Abschnitte, auch ohne Stellen und mit Vertiefung; Restzeit enthält die Prüfseite; gemessene Dauer A ≈ 4 Minuten', () => {
  const empty = PP.prepPlan(mk([]));
  assert.equal(PP.progressSections(empty).length, 6);
  const deep = PP.prepPlan(mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true})], {}, {depth: 'vertiefung'}));
  assert.deepEqual(PP.progressSections(deep).map(s => s.key), ['vorab', 'stellen', 'sicherheit', 'stelle', 'alltag', 'pruefen']);
  const done = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'wochen', 'concern.course': 'schlechter', 'concern.activities': [{activity: 'treppe', status: 'schwerer'}],
    'concern.observations': ['keine'], 'concern.siteSurgery': ['nein'], 'concern.onset': 'allmaehlich', 'concern.kneePattern': ['keine'], 'concern.triggers': ['belastung'], 'concern.treatmentsTried': ['keine'], 'concern.intensity': '4'})],
    {injuryAny: 'nein', bloodThinner: 'nein', allergies: {state: 'keine'}, pregnancy: 'nein', goal: 'Erfundenes Ziel', visitWish: ['ursache'], painMeds: 'nein'});
  const p = PP.prepPlan(done);
  assert.equal(p.pending.length, 0);
  assert.equal(p.time.remainingSeconds, PP.REVIEW_SECONDS, 'bis zum Bestätigen bleibt die Prüfseite');
  // Review PR10-5: angezeigt wird die realistische Dauer (eine Stelle etwa 6–8 Minuten, docs/TERMINVORBEREITUNG.md).
  assert.match(PP.DURATION_TEXT, /etwa 6–8 Minuten/);
});

test('P8-3/P8-20: Stufe 2 – Handlung zuerst, ohne Praxisnummer der Bereitschaftsdienst als anrufbare Hauptaktion (nie bei Ziel Notaufnahme)', () => {
  const open = PP.prepEscalation({level: 'heute', afterHours: '116117', openState: 'offen', closesAt: '12:00'});
  assert.equal(open.title, 'Bitte heute noch ärztlich ansehen lassen');
  assert.match(open.lines[0], /^Rufen Sie jetzt die Praxis an \(Sprechzeit bis 12:00 Uhr\)\.$/);
  assert.doesNotMatch(open.lines.join(' '), /Nummer siehe unten/);
  assert.equal(open.primary.href, null);
  assert.deepEqual(open.fallback, {label: '116 117 anrufen', href: 'tel:116117'});
  assert.match(open.send, /Zusätzlich/);
  const withPhone = PP.prepEscalation({level: 'heute', afterHours: '116117', openState: 'offen', phone: '03641 000000'});
  assert.equal(withPhone.fallback, null);
  assert.match(withPhone.primary.href, /^tel:/);
  for (const openState of ['offen', 'schliesst_bald', 'geschlossen', 'unbekannt']) {
    const er = PP.prepEscalation({level: 'heute', afterHours: 'notaufnahme', openState, closesAt: '17:00'});
    assert.equal(er.fallback ?? null, null, `${openState}: kein 116 117 bei Ziel Notaufnahme (M8-5)`);
    assert.doesNotMatch([...er.lines, er.destination.text].join(' '), /116 117/);
  }
});

test('P8-18: „Weiß ich nicht“ bei geschlossener Praxis ohne „heute die Praxis anrufen“', () => {
  const closed = PP.unsureHint({openState: 'geschlossen'});
  assert.doesNotMatch(closed, /Praxis an/);
  assert.match(closed, /116 117/);
  assert.match(closed, /112/);
});

test('P8-14: Prüfseite – Schreibhand an der Stelle, kurze verneinte Zeilen, einheitliche Großschreibung', () => {
  const i = mk([loc('s1', {zoneId: 'schulter-aussen-links', main: true}, {'concern.observations': ['keine'], 'concern.siteSurgery': ['nein']})],
    {injuryAny: 'nein', bloodThinner: 'nein', allergies: {state: 'keine'}, handedness: undefined});
  i.identity.handedness = 'rechts';
  const sum = AN.patientSummary(i);
  assert.ok(!sum.find(x => x.key === 'vorab').lines.some(l => /Schreibhand/.test(l.text)));
  const lines = sum.find(x => x.key === 'stelle-s1').lines.map(l => l.text);
  assert.ok(lines.includes('Schreibhand: Rechts'));
  assert.ok(lines.includes('Nichts Besonderes bemerkt'));
  assert.ok(lines.includes('Nicht operiert, kein künstliches Gelenk oder Metall'));
  assert.ok(lines.includes('Kein Unfall'));
  const safety = sum.find(x => x.key === 'sicherheit').lines.map(l => l.text);
  assert.ok(safety.includes('Allergien: Nein') && safety.includes('Blutverdünnung: Nein'));
});

test('P8-19: Kinderliste mit den Kinderzeichen zuerst; Stufen und Ziele unverändert', () => {
  const kid = {prep: {audience: {age: 9, group: 'kind'}}};
  const list = P.optionsFor('concern.urgentSigns', kid).map(o => o.value);
  assert.ok(list[0].startsWith('kind_') && list[1].startsWith('kind_'));
  assert.ok(list.includes('atemnot_brust') && !list.includes('bein_dick_warm'));
  assert.deepEqual(P.optionsFor('concern.urgentSigns', {prep: {audience: {age: 40, group: 'erwachsen'}}}).map(o => o.value)[0], 'atemnot_brust', 'Erwachsenenliste unverändert');
  for (const v of ['kind_hinken_fieber', 'kind_belastet_nicht']) assert.equal(P.urgentLevelOf([v]).level, 'heute');
});
