// Runde 10 (Integration): neue Vorgangsfelder „Ihr Termin“ in Arztansicht, Fassungen und Protokoll (src/anamnesis.mjs: R10_CASE in SNAPSHOT_CASE und
// LOGGED_CASE, terminOf → kopf.termin; Unterlagen mit Zeitband) und Reihenfolge PR13/PR14. Nur synthetische Daten.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as AN from '../src/anamnesis.mjs';
import * as PP from '../src/prep-paths.mjs';

const loc = (id, base, details = {}) => ({id, confirmed: true, radiatesTo: [], radiation: 'nein', ...base, details});
const mk = (details, extra = {}, prep = {}) => ({kind: 'voranamnese', status: 'eingereicht', flags: [], concern: {unknown: [], answerStates: {}, urgentSigns: ['keine'], injuryAny: 'nein', bloodThinner: 'nein', allergies: {state: 'keine'},
  locations: [loc('s1', {zoneId: 'knie-innen-rechts', main: true}, {'concern.since': 'monate', 'concern.course': 'gleich', 'concern.activities': [{activity: 'treppe', status: 'schwerer'}], 'concern.observations': ['keine'], 'concern.siteSurgery': ['nein'], ...details})], ...extra},
identity: {contact: {}, birthDate: '1960-01-01'}, prep: {audience: {age: 66, group: 'erwachsen', gender: 'weiblich'}, skipped: [], answerLog: [], confirmations: [], ...prep}});

test('R10 Arzt: Erwartung als Chip, Vorbehandlung mit Wirkung, Spritze und Bildern mit Zeitband sowie Schmerzmittel als eine Zeile mit Details', () => {
  const i = mk({'concern.treatmentsTried': ['physio', 'spritze', 'roentgen'], 'concern.treatmentHelped': ['spritze'], 'concern.injectionWhen': 'unter_6_wochen', 'concern.imagingWhen': 'bis_2_jahre'},
    {visitWish: ['op_meinung', 'ursache'], painMeds: 'taeglich', painMedKind: ['nsar']}, {depth: 'vertiefung'});
  const b = AN.preAnamnesis(AN.projectMain(i));
  assert.equal(b.kopf.termin.wish.short, 'OP-Meinung · Ursache klären');
  assert.equal(b.kopf.termin.wish.procedure, true);
  assert.match(b.kopf.termin.wish.text, /^Erwartung an den Termin: Meinung zu einer OP, Wissen, woher es kommt$/);
  assert.equal(b.kopf.termin.line.short, 'Bisher: Physio – half nicht, Spritze < 6 Wo. – hat geholfen · Bilder: Röntgen 6 Mon.–2 J. · Schmerzmittel: fast täglich (NSAR)');
  assert.deepEqual(b.kopf.termin.line.rows.map(r => r.label), ['Bisher gemacht', 'Hat geholfen', 'Letzte Spritze', 'Bilder von wann', 'Schmerzmittel', 'Art der Schmerzmittel']);
  assert.ok(b.kopf.termin.line.rows.every(r => r.question && r.key && r.state), 'jede Detailzeile mit Frage, Schlüssel und Zustand');
  assert.ok(b.unterlagen.some(u => /^Bilder laut Patient .*Röntgen – vor 6 monaten bis 2 jahren · Vorbefund anfordern$/i.test(u.text)), 'Bilder mit Zeitband unter Unterlagen');
  // Erkrankungen bei Wunsch Spritze/OP-Meinung im Kern → im Sicherheitsblock als gefragt (hier unbeantwortet = offen, nicht „nicht erfragt“).
  assert.ok(b.kopf.sicherheit.some(x => /^Erkrankungen: /.test(x.text) && !/nicht erfragt/.test(x.text)));
});

test('R10 Arzt: „nicht erfragt“, übersprungen und „Noch nichts“ getrennt; seit Wochen steht „bisher gemacht“ in der Vertiefung', () => {
  const weeks = AN.preAnamnesis(AN.projectMain(mk({'concern.since': 'wochen'}, {visitWish: ['ursache'], painMeds: 'nein'})));
  assert.equal(weeks.kopf.termin.line.rows[0].state, 'nicht_erfragt', 'Vertiefung nicht gewählt');
  assert.match(weeks.kopf.termin.line.short, /^Vorbehandlung: nicht erfragt · Schmerzmittel: keine$/);
  const none = AN.preAnamnesis(AN.projectMain(mk({'concern.treatmentsTried': ['keine']}, {visitWish: ['linderung'], painMeds: 'bedarf'})));
  assert.equal(none.kopf.termin.line.short, 'Vorbehandlung: noch nichts · Schmerzmittel: ab und zu');
  assert.equal(none.kopf.termin.wish.short, 'Linderung');
  const skipped = AN.preAnamnesis(AN.projectMain(mk({}, {painMeds: 'nein'}, {skipped: ['C:concern.visitWish', 'L:s1:concern.treatmentsTried']})));
  assert.equal(skipped.kopf.termin.wish.short, 'übersprungen');
  assert.match(skipped.kopf.termin.line.short, /^Vorbehandlung: übersprungen/);
});

test('R10 Fassungen und Protokoll: Erwartung und Schmerzmittel in snapshotOf, diffSnapshots und answerLogEntries (keine Doppelung); ältere Fassungen mit snapshot.r10', () => {
  const a = AN.projectMain(mk({}, {visitWish: ['ursache'], painMeds: 'bedarf'}));
  const b = AN.projectMain(mk({}, {visitWish: ['ursache', 'bescheinigung'], painMeds: 'taeglich', painMedKind: ['nsar']}));
  const sa = AN.snapshotOf(a);
  assert.deepEqual(sa.case['concern.visitWish'], {value: ['ursache'], state: 'beantwortet'});
  assert.deepEqual(AN.diffSnapshots(sa, AN.snapshotOf(b)).map(x => x.key), ['C:concern.visitWish', 'C:concern.painMeds', 'C:concern.painMedKind']);
  const log = AN.answerLogEntries(a, b, {at: '2026-11-19T10:00:00'});
  assert.deepEqual(log.map(x => x.key).filter(k => /visitWish|painMed/.test(k)), ['C:concern.visitWish', 'C:concern.painMeds', 'C:concern.painMedKind'], 'je Änderung genau ein Eintrag');
  // Ältere Fassung (Zwischenstand R10): Werte unter snapshot.r10, nicht in case → kein Scheinunterschied, Bestätigte Ansicht zeigt die alte Erwartung.
  const legacy = {case: Object.fromEntries(Object.entries(sa.case).filter(([f]) => !AN.R10_CASE.includes(f))), locations: sa.locations, r10: {'C:concern.visitWish': ['ursache'], 'C:concern.painMeds': 'bedarf', 'C:concern.painMedKind': null}};
  assert.deepEqual(AN.diffSnapshots(legacy, sa), []);
  assert.deepEqual(AN.diffSnapshots(legacy, AN.snapshotOf(b)).map(x => x.key), ['C:concern.visitWish', 'C:concern.painMeds', 'C:concern.painMedKind']);
  const editing = {...b, status: 'ergaenzung', prep: {...b.prep, confirmations: [{version: 1, at: '2026-11-18T09:00:00', snapshot: legacy}]}};
  assert.deepEqual(AN.confirmedView(editing).concern.visitWish, ['ursache'], 'bestätigte Fassung statt laufender Änderung');
});

test('R10 Reihenfolge: PR13 neben den neurologischen Regeln (heute sichten), PR14 vor der Injektionsvorsicht', () => {
  assert.ok(AN.RULE_ORDER.indexOf('PR13') === AN.RULE_ORDER.indexOf('PR12') + 1);
  assert.ok(AN.RULE_ORDER.indexOf('PR14') < AN.RULE_ORDER.indexOf('PR8'));
  const neck = {...mk({}), concern: {...mk({}).concern, locations: [loc('s1', {zoneId: 'nacken', main: true}, {'concern.since': 'monate', 'concern.neckPattern': ['ungeschickt']})]}};
  const r = AN.preAnamnesis(AN.projectMain(neck)).praxisregeln.find(x => x.id === 'PR13');
  assert.ok(r && r.urgent, 'PR13 hervorgehoben');
  assert.equal(PP.ruleById('A2v').tier, 'vertiefung');
});
