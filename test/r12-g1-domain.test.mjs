// Runde 12, Prüfschleife 2, Fixer G1 (docs/API.md „Nachtrag Prüfschleife 2“): Termine der Testkonten 3–7 Praxistage nach dem Testtag,
// Wortlaut nach einem Warnzeichen in „Mein Bereich“, Herkunft übernommener Angaben, Zwischenspeicher der Null-Anzeige. Nur erfundene Daten.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {addWorkdays, createSeed, isOpenDay, TEST_ACCOUNT_FIRST_APPOINTMENTS} from '../src/seed.mjs';
import {PREP_APPOINTMENTS} from '../src/prep-seed.mjs';
import {checkSlot} from '../src/scheduling.mjs';
import {createStore} from '../src/store.mjs';
import {resetTestRun, seedAppointmentsOf} from '../src/test-run.mjs';
import * as P from '../src/portal.mjs';
import * as PP from '../src/prep-paths.mjs';
import {reuseNotice} from '../src/portal-actions.mjs';

const stub = {provider: 'stub', isAvailable: async () => false};

test('RP2-4: erste Termine der Testkonten 3–7 offene Praxistage nach dem Testtag, ohne Schließtage und Überschneidungen', () => {
  assert.deepEqual(TEST_ACCOUNT_FIRST_APPOINTMENTS.map(x => [x.card, x.workdays]), [['A', 3], ['B', 4], ['H', 5], ['C', 6], ['D', 7]]);
  // Mitte Dezember (Weihnachtsschließung), vor Ostern 2027, vor Christi Himmelfahrt 2027, ein Freitag, ein gewöhnlicher Mittwoch.
  for (const day of ['2026-12-02', '2026-12-17', '2026-12-23', '2027-03-24', '2027-04-30', '2026-12-04']) {
    const s = createSeed({testMode: true, demoDate: day, clock: '10:00'});
    const testDay = s.settings.demoDate;
    for (const plan of TEST_ACCOUNT_FIRST_APPOINTMENTS) {
      const a = s.appointments.find(x => x.id === plan.id);
      assert.equal(a.date, addWorkdays(testDay, plan.workdays), `${day} ${plan.card}`);
      assert.ok(isOpenDay(a.date), `${day} ${plan.card}: ${a.date} ist ein offener Praxistag`);
      // offene Praxistage zwischen Testtag und Termin: genau 3 bis 7
      let open = 0;
      for (let d = testDay; d < a.date; d = addWorkdays(d, 1)) open++;
      assert.ok(open >= 3 && open <= 7, `${day} ${plan.card}: ${open}`);
      assert.equal(a.start, plan.start);
      assert.ok(!s.appointments.some(x => x.id !== a.id && x.date === a.date && x.start < a.end && a.start < x.end), `${day} ${plan.card}: keine Überschneidung`);
      const others = structuredClone(s);
      others.appointments = others.appointments.filter(x => x.id !== a.id);
      assert.ok(checkSlot(others, {date: a.date, start: a.start, typeId: a.type, channel: 'staff', now: {date: testDay, minutes: 600}}).ok, `${day} ${plan.card}: im Kalender frei`);
      const flow = (s.settings.portal.prepDemo ?? []).find(f => f.appointmentId === a.id);
      if (flow) assert.deepEqual([flow.date, flow.start], [a.date, a.start], 'Demo-Einstiege der Vorbereitung ziehen mit');
    }
  }
  // Ohne Testmodus bleibt der feste Demostand.
  const fixed = createSeed({testMode: false});
  for (const id of ['appt-prep-1', 'appt-prep-7']) assert.equal(fixed.appointments.find(a => a.id === id).date, PREP_APPOINTMENTS.find(a => a.id === id).date);
});

test('RP2-4: Zurücksetzen und resetPrepDemo legen die Termine wieder 3–7 Praxistage nach dem Testtag', () => {
  const s = createSeed({testMode: true, demoDate: '2026-12-02', clock: '10:00'});
  const a = s.appointments.find(x => x.id === 'appt-prep-1');
  Object.assign(a, {date: '2027-02-01', start: '15:00', patientChange: {type: 'moved'}});
  resetTestRun(s);
  assert.deepEqual([a.date, a.start], ['2026-12-07', '09:00']);
  assert.equal(seedAppointmentsOf(s).find(x => x.id === 'appt-prep-7').date, '2026-12-11');
});

test('RP2-1: „Muss ich noch etwas tun?“ nach einem Warnzeichen wie escalation.flow – nie „wenn es schlimmer wird“, als KI-Festlegung gekennzeichnet', () => {
  assert.equal(P.ESCALATED_STEP, PP.escalationDoneStep('heute', null), 'derselbe Satz wie die Ergebnisseite (Stufe heute)');
  const sent = {status: 'eskaliert', submittedAt: '2026-12-02T10:00:00Z'};
  const draft = {status: 'eskaliert', submittedAt: null};
  assert.equal(P.patientStatus(sent), 'bei der Praxis – ersetzt keinen Anruf');
  assert.equal(P.patientStatus(draft), 'Entwurf');
  assert.equal(P.patientTodo(sent), `Ja. ${P.ESCALATED_STEP}`);
  assert.match(P.patientTodo(draft), /heute noch ärztlich ansehen.*noch nicht gesendet/);
  for (const text of [P.patientStatus(sent), P.patientTodo(sent), P.patientTodo(draft)]) assert.doesNotMatch(text, /schlimmer|abwarten|warten Sie|dringend an das Team|weitergegeben|Bitte senden Sie/i, text);
  assert.match(P.ESCALATED_TODO_ORIGIN, /KI-Festlegung R12/);
});

test('RP2-2: Hinweis zu übernommenen Angaben nennt die richtige Herkunft', () => {
  const booking = reuseNotice([{field: 'concern.injuryAny', source: 'buchung', label: 'kein Unfall'}]);
  assert.deepEqual(booking, {title: 'Aus Ihrer Buchung übernommen', text: 'Kein Unfall. Sie können das unterwegs ändern.'});
  assert.doesNotMatch(JSON.stringify(booking), /früheren Vorbereitung|Schreibhand/);
  assert.equal(reuseNotice([{field: 'concern.locations', source: 'terminanfrage', label: 'die markierte Stelle'}]).title, 'Aus Ihrer Terminanfrage übernommen');
  const earlier = reuseNotice([{field: 'identity.handedness', source: 'vorbereitung', label: 'Ihre Schreibhand (rechts)'}]);
  assert.equal(earlier.title, 'Aus Ihrer früheren Vorbereitung übernommen');
  assert.match(earlier.text, /Schreibhand \(rechts\)/);
  const mixed = reuseNotice([{field: 'concern.injuryAny', source: 'buchung', label: 'kein Unfall'}, {field: 'identity.handedness', source: 'vorbereitung', label: 'Ihre Schreibhand (links)'}]);
  assert.equal(mixed.title, 'Schon eingetragen');
  assert.match(mixed.text, /^Aus Ihrer Buchung: kein Unfall\. Aus Ihrer früheren Vorbereitung: Ihre Schreibhand \(links\)\./);
});

test('RT2-9: Null-Anzeige zählt Sicherungen und Dateien ohne Vorgang ohne langen Zwischenspeicher', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'gzj-r12-g1-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const store = await createStore(join(dir, 'state.json'), {ai: stub, testMode: true, testDay: '2026-12-02', clock: '10:00', residueTtlMs: 0});
  assert.deepEqual(await store.testResidue(), {backups: 0, orphanUploads: 0});
  await mkdir(join(dir, 'uploads'), {recursive: true});
  await writeFile(join(dir, 'uploads', 'upload-00000000-0000-4000-8000-0000000000g1'), 'erfunden');
  await writeFile(join(dir, 'state.before-reset-g1.json'), JSON.stringify({settings: {testRun: {active: true}}}));
  assert.deepEqual(await store.testResidue(), {backups: 1, orphanUploads: 1}, 'im Betrieb entstanden – sofort sichtbar');
  const cleared = await store.clearTestResidue();
  assert.deepEqual(cleared.remaining, {backups: 0, orphanUploads: 0});
  // Vorgabe ohne Testoption: höchstens 5 s alt.
  const cached = await createStore(join(dir, 'state.json'), {ai: stub, testMode: true, testDay: '2026-12-02', clock: '10:00'});
  assert.deepEqual(await cached.testResidue(), {backups: 0, orphanUploads: 0});
});
