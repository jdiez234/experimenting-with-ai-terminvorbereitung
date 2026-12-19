// Runde 12, Prüfschleife 1, Fixer F1 (docs/API.md „Nachtrag Prüfschleife 1“): Praxiskalender mit geschlossenen Tagen, verschobener Seed ohne
// Termine an Schließtagen, Termin von TEST-E nach Uhrzeit, Tageswechsel ohne Sicherung, Rückstände im Datenordner. Nur erfundene Daten.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createSeed, DEMO_DATE, resolveSeedDay, SEED_REVISION, testEPlacement, TEST_E_APPOINTMENT_ID} from '../src/seed.mjs';
import {availableSlots, checkSlot, closedDaysBetween, closedDaysOfYear, closedReason, nowOf, parseIsoDate} from '../src/scheduling.mjs';
import {createStore} from '../src/store.mjs';
import {staffMessageView} from '../src/messages.mjs';

const stub = {provider: 'stub', isAvailable: async () => false};

test('RP1-14: Feiertage in Thüringen und Schließzeit 24.12.–1.1. sind geschlossene Tage', () => {
  const y26 = Object.fromEntries(closedDaysOfYear(2026).map(d => [d.date, d.reason]));
  for (const date of ['2026-01-01', '2026-04-03', '2026-04-06', '2026-05-01', '2026-05-14', '2026-05-25', '2026-09-20', '2026-10-03', '2026-10-31', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-28', '2026-12-31']) assert.ok(y26[date], date);
  assert.equal(closedReason('2027-01-01'), 'Neujahr');
  assert.equal(closedReason('2027-03-26'), 'Karfreitag');
  assert.equal(closedReason('2026-12-23'), null);
  assert.equal(closedReason('2027-01-06'), null, 'Heilige Drei Könige ist in Thüringen kein Feiertag');
  assert.deepEqual(closedDaysBetween('2026-12-30', '2027-01-02').map(d => d.date), ['2026-12-30', '2026-12-31', '2027-01-01']);
});

test('RP1-14: kein Kanal bietet oder bucht an geschlossenen Tagen; Stände ohne Liste bleiben wie bisher', () => {
  const s = createSeed({testMode: false});
  assert.equal(s.settings.seedRevision, SEED_REVISION);
  assert.ok(s.settings.scheduling.closedDays.some(d => d.date === '2026-12-24'));
  for (const channel of ['staff', 'phone', 'followup', 'portal']) {
    const check = checkSlot(s, {date: '2026-12-28', start: '10:00', typeId: 'followup', channel, now: {date: DEMO_DATE, minutes: 600}});
    assert.ok(check.reasons.some(r => r.code === 'BLOCKED_TIME' && r.kind === 'closed' && /Praxis geschlossen/.test(r.blocked.reason)), channel);
  }
  const slots = availableSlots(s, {typeId: 'followup', from: '2026-12-21', to: '2027-01-08', limit: 400, channel: 'staff'});
  const days = [...new Set(slots.map(x => x.date))];
  assert.ok(days.includes('2026-12-23') && days.includes('2027-01-04'));
  assert.ok(!days.some(d => d >= '2026-12-24' && d <= '2027-01-01'), days.join());
  const old = structuredClone(s);
  delete old.settings.scheduling.closedDays;
  assert.ok(checkSlot(old, {date: '2026-12-28', start: '10:00', typeId: 'followup'}).ok);
});

test('RP1-14: verschobener Seed legt nie einen Termin auf einen geschlossenen Tag; der Testtag selbst ist offen', () => {
  for (const day of ['2026-12-01', '2026-12-02', '2026-12-22', '2027-01-04', '2027-03-25', '2027-04-30']) {
    const s = createSeed({testMode: true, demoDate: day, clock: '10:00'});
    for (const a of s.appointments) {
      assert.equal(closedReason(a.date), null, `${day}: ${a.id} am ${a.date}`);
      assert.ok([1, 2, 3, 4, 5].includes(parseIsoDate(a.date).weekday), `${day}: ${a.id} am ${a.date}`);
    }
    const dates = s.settings.scheduling.closedDays.map(d => d.date);
    assert.ok(dates.every(d => d >= s.settings.calendarRange.from && d <= s.settings.calendarRange.to));
    // Erste Termine der Testkonten bleiben in der Zukunft.
    for (const id of ['appt-prep-1', 'appt-prep-7', 'appt-test-h']) assert.ok(s.appointments.find(a => a.id === id).date > day, id);
  }
  assert.equal(resolveSeedDay('2026-12-24', undefined, true), '2027-01-04', 'Testtag an einem Schließtag → nächster offener Praxistag');
  assert.equal(resolveSeedDay('2026-12-05', undefined, true), '2026-12-07');
});

test('RT1-4: Termin von TEST-E liegt beim Aufbau in der Zukunft – vor 13:30 heute 15:30, danach am nächsten offenen Tag 8:00', () => {
  assert.deepEqual(testEPlacement('2026-12-02', 9 * 60), {date: '2026-12-02', start: '15:30', roomId: 'room-1'});
  assert.deepEqual(testEPlacement('2026-12-02', 13 * 60 + 30), {date: '2026-12-03', start: '08:00', roomId: 'room-2'});
  assert.deepEqual(testEPlacement('2026-12-04', 16 * 60), {date: '2026-12-07', start: '08:00', roomId: 'room-2'}, 'Freitag → Montag');
  assert.deepEqual(testEPlacement('2026-12-23', 16 * 60).date, '2027-01-04', 'vor der Schließzeit → erster offener Tag');
  for (const clock of ['08:15', '13:29', '13:30', '19:45']) {
    const s = createSeed({testMode: true, demoDate: '2026-12-02', clock});
    const a = s.appointments.find(x => x.id === TEST_E_APPOINTMENT_ID);
    const now = nowOf(s);
    assert.ok(a.date > now.date || (a.date === now.date && Number(a.start.slice(0, 2)) * 60 + Number(a.start.slice(3)) > now.minutes), `${clock}: ${a.date} ${a.start}`);
    // Der Platz ist frei: die Prüfung des Kalenders (Arzt, Raum, Schwester, Sperrzeit) ohne den Termin selbst besteht.
    const check = checkSlot(s, {date: a.date, start: a.start, typeId: a.type, patientId: a.patientId, roomId: a.roomId, assistantId: a.assistantId, ignoreId: a.id, channel: 'staff'});
    assert.ok(check.ok, `${clock}: ${JSON.stringify(check.reasons)}`);
    assert.equal(a.end, check.end);
  }
  // Ohne Testmodus bleibt der Demostand: 11:30 am Demotag.
  const plain = createSeed({testMode: false}).appointments.find(x => x.id === TEST_E_APPOINTMENT_ID);
  assert.deepEqual([plain.date, plain.start], [DEMO_DATE, '11:30']);
});

test('RP1-2: dialable ist im Testmodus false, sonst true', () => {
  assert.equal(createSeed({testMode: true, demoDate: DEMO_DATE}).settings.testRun.dialable, false);
  assert.equal(createSeed({testMode: false}).settings.testRun.dialable, true);
});

test('RT1-6, RT1-15: Tageswechsel im Testmodus ohne Sicherung; verwaiste Uploads und Testlauf-Sicherungen werden entfernt und gezählt', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'gzj-r12-f1-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const path = join(dir, 'state.json');
  let store = await createStore(path, {ai: stub, testMode: true, testDay: '2026-12-01', clock: '10:00'});
  // Eingabe einer Testperson im Stand und eine Upload-Datei, die nach dem Tageswechsel niemand mehr kennt.
  const started = await store.mutatePatient({}, {type: 'startIntake', payload: {kind: 'beschwerden', mode: 'termin_zuerst'}});
  await store.mutatePatient({tokens: [started.extra.intakeToken]}, {type: 'updateIntake', payload: {intakeId: started.extra.intakeId, patch: {'identity.name': 'Kennwort Rueckstand'}}});
  assert.ok((await readFile(path, 'utf8')).includes('Kennwort Rueckstand'));
  await mkdir(join(dir, 'uploads'), {recursive: true});
  await writeFile(join(dir, 'uploads', 'upload-00000000-0000-4000-8000-000000000001'), 'Kennwort Rueckstand');
  // Alte Sicherungen: eine aus einem Testlauf (wird entfernt), eine aus dem Praxis-Demostand (bleibt).
  await writeFile(join(dir, 'state.before-migration-alt-test.json'), JSON.stringify({settings: {testRun: {active: true}}, note: 'Kennwort Rueckstand'}));
  await writeFile(join(dir, 'state.before-migration-alt-praxis.json'), JSON.stringify({settings: {testRun: {active: false}}}));
  assert.deepEqual(await store.testResidue(), {backups: 0, orphanUploads: 0}, 'Zählung zwischengespeichert bis zum nächsten Aufräumen');

  store = await createStore(path, {ai: stub, testMode: true, testDay: '2026-12-02', clock: '10:00'});
  assert.equal(store.get().settings.demoDate, '2026-12-02');
  assert.match(store.get().events[0].message, /^Neuer Testtag – Stand neu aufgebaut/);
  assert.doesNotMatch(store.get().events[0].message, /Prototypversion/);
  const files = await readdir(dir);
  assert.deepEqual(files.filter(f => f.startsWith('state.before-')).sort(), ['state.before-migration-alt-praxis.json']);
  assert.deepEqual(await readdir(join(dir, 'uploads')), []);
  for (const f of files.filter(x => x.endsWith('.json'))) assert.ok(!(await readFile(join(dir, f), 'utf8')).includes('Kennwort Rueckstand'), f);
  assert.deepEqual(await store.testResidue(), {backups: 0, orphanUploads: 0});

  // Rückstände, die im laufenden Betrieb auftauchen, zählt und entfernt clearTestResidue (resetTestRun ruft es auf).
  await writeFile(join(dir, 'state.before-reset-x.json'), JSON.stringify({settings: {testRun: {active: true}}}));
  await writeFile(join(dir, 'uploads', 'upload-00000000-0000-4000-8000-000000000002'), 'x');
  const cleared = await store.clearTestResidue();
  assert.deepEqual(cleared, {removed: {backups: 1, orphanUploads: 1}, remaining: {backups: 0, orphanUploads: 0}});
  // resetDemo im Testmodus schreibt keine Sicherung.
  await store.mutate('doctor', {type: 'resetDemo', payload: {}, expectedVersion: store.get().version});
  assert.deepEqual((await readdir(dir)).filter(f => f.startsWith('state.before-reset-')), []);

  // Ohne Testmodus bleibt die Sicherung beim Neuaufbau (Praxis-Demostand), mit dem bisherigen Wortlaut.
  const dir2 = await mkdtemp(join(tmpdir(), 'gzj-r12-f1-'));
  t.after(() => rm(dir2, {recursive: true, force: true}));
  const path2 = join(dir2, 'state.json');
  const plain = createSeed({testMode: false});
  plain.settings.seedRevision = SEED_REVISION - 1;
  await writeFile(path2, JSON.stringify(plain));
  const store2 = await createStore(path2, {ai: stub, testMode: false});
  assert.equal(store2.get().settings.seedRevision, SEED_REVISION);
  assert.equal((await readdir(dir2)).filter(f => f.startsWith('state.before-migration-')).length, 1);
});

test('RP1-6: Die Praxissicht sieht den Buchungscode auch im Nachrichtentext nicht', () => {
  const view = staffMessageView({id: 'm', kind: 'bestaetigung', code: 'ABCD-2345', text: 'Ihr Buchungscode: ABCD-2345. Mit dem Code …'});
  assert.equal(view.code, undefined);
  assert.ok(!JSON.stringify(view).includes('ABCD-2345'));
});
