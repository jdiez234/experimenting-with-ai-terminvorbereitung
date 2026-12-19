// Runde 12, Paket S ohne HTTP: rollierender Testtag, Schalter, Anbieter-Schnittstelle, Datumstexte, Kennzeichen test:true, Modellsperre für
// Gastangaben, Praxis-Zeilen eines Vorgangs „Termin zuerst“, Neuaufbau des Stands bei anderem Testtag.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, readdir, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createSeed, DEMO_DATE, resolveSeedDay, SEED_VERSION, shiftSeedDates, TEST_PERSONAS} from '../src/seed.mjs';
import {applyAction, applyPatientActionState, DomainError} from '../src/domain.mjs';
import {createStore} from '../src/store.mjs';
import {BOOKING_PROVIDER_FUNCTIONS, bookingProviderOf, localDemoProvider} from '../src/booking-provider.mjs';
import * as P from '../src/portal.mjs';
import {hoursSummary} from '../src/portal-rules.mjs';
import {formatManageCode, manageHash, newManageCode, normalizeManageCode} from '../src/accounts.mjs';

const code = expected => error => error instanceof DomainError && error.code === expected;
const weekday = iso => new Date(`${iso}T00:00:00Z`).getUTCDay();
const stub = {provider: 'stub', isAvailable: async () => false};

test('Seed v19: ohne Testmodus unverändert; im Testmodus Testkonten TEST-A … TEST-H mit Vorgeschichte', () => {
  assert.equal(SEED_VERSION, 20);
  const plain = createSeed();
  assert.deepEqual([plain.settings.demoDate, plain.settings.testRun.active, plain.settings.testRun.today, plain.patients.length, plain.followUps.length, plain.accounts.length, plain.messages.length], [DEMO_DATE, false, 'fixed', 34, 2, 0, 0]);
  const s = createSeed({testMode: true, demoDate: DEMO_DATE});
  assert.deepEqual(s.settings.testRun.personas.map(p => p.id), TEST_PERSONAS.map(p => p.id));
  for (const persona of s.settings.testRun.personas) {
    assert.ok(s.patients.some(p => p.id === persona.patientId && p.synthetic === true), persona.id);
    assert.match(persona.email, /^test-[a-h]@test\.invalid$/);
    assert.equal(persona.startPath, `/patient/start/${persona.id}`);
    assert.ok(s.accounts.some(a => a.patientId === persona.patientId && a.email === persona.email && a.simulated === true && a.verified === true));
    assert.ok(!/Aufgabe|bitte|Sie sollen/i.test(persona.situation), 'Karte nennt die Ausgangslage, nicht die Aufgabe');
  }
  const senior = s.patients.find(p => p.id === 'syn-032');
  assert.ok(senior.age >= 65 && s.appointments.some(a => a.patientId === senior.id && a.status === 'booked' && a.date > DEMO_DATE));
  assert.deepEqual(s.patients.find(p => p.id === 'syn-031').dependents, [{patientId: 'syn-028', relation: 'kind'}]);
  const f = s.followUps[0];
  assert.deepEqual([f.patientId, f.status, f.taskId, s.tasks.some(t => t.id === f.taskId && t.followUpId === f.id)], ['syn-020', 'wartet-auf-patient', 'task-followup-seed-t1', true]);
  assert.ok(s.patients.every(p => p.test !== true) && s.appointments.every(a => a.test !== true), 'Seed-Objekte tragen nie test:true');
  assert.equal(s.settings.portal.phone, null);
  assert.deepEqual([s.settings.testRun.phone, s.settings.testRun.idleLockMinutes], ['0000 000 000', 30]);
});

test('Testtag: Schalter, Wochenende, Verschiebung in Praxistagen – kein Seed-Termin fällt aufs Wochenende, nichts Künftiges wird vergangen', () => {
  assert.equal(resolveSeedDay(undefined, new Date(), false), DEMO_DATE);
  assert.equal(resolveSeedDay('fixed', new Date(), true), DEMO_DATE);
  assert.equal(resolveSeedDay('2026-12-05', new Date(), false), '2026-12-07', 'Samstag → Montag');
  assert.equal(resolveSeedDay('real', new Date('2026-12-06T10:00:00Z'), false), '2026-12-07', 'Sonntag → Montag');
  assert.equal(resolveSeedDay(undefined, new Date('2026-12-01T10:00:00Z'), true), '2026-12-01', 'im Testmodus der echte Tag');
  const base = createSeed({testMode: true, demoDate: DEMO_DATE});
  for (const day of ['2026-12-01', '2026-12-04', '2027-01-13', '2027-03-01']) {
    const s = createSeed({testMode: true, demoDate: day});
    assert.deepEqual([s.settings.demoDate, s.settings.portal.demoDate, s.settings.testRun.today], [day, day, 'real']);
    assert.ok(s.settings.calendarRange.from < day && s.settings.calendarRange.to > day);
    assert.equal(s.appointments.length, base.appointments.length);
    for (const a of s.appointments) {
      const before = base.appointments.find(x => x.id === a.id);
      assert.ok([1, 2, 3, 4, 5].includes(weekday(a.date)), `${a.id} am Praxistag`);
      assert.equal(Math.sign(a.date.localeCompare(day)), Math.sign(before.date.localeCompare(DEMO_DATE)), `${a.id}: vorher/heute/nachher bleibt`);
      assert.deepEqual([a.start, a.end, a.status], [before.start, before.end, before.status]);
    }
    // Zeitstempel des Seeds liegen nie nach dem Testtag (z. B. Bestätigungen am Vorabend, einem Sonntag).
    for (const i of s.intakes) assert.ok(i.createdAt.slice(0, 10) <= day && (i.submittedAt ?? '').slice(0, 10) <= day, i.id);
    assert.deepEqual(s.patients.map(p => p.birthDate), base.patients.map(p => p.birthDate), 'Geburtsdaten bleiben');
    assert.ok(s.settings.scheduling.blocked.every(b => [1, 2, 3, 4, 5].includes(weekday(b.date))) && s.settings.scheduling.blocked[0].date === day);
    const f = s.followUps[0];
    assert.ok(f.window.from > day && f.window.to > f.window.from);
    assert.ok(s.tasks.find(t => t.id === f.taskId).title.includes(`${f.window.from.slice(8, 10)}.${f.window.from.slice(5, 7)}.`));
    // Angebote der Patientenseite liegen in der Zukunft.
    s.settings.testRun.active = true;
    let r = applyPatientActionState(s, {}, {type: 'startIntake', payload: {kind: 'beschwerden', mode: 'termin_zuerst'}});
    const {intakeId, intakeToken} = r.extra;
    r = applyPatientActionState(r.state, {tokens: [intakeToken]}, {type: 'updateIntake', payload: {intakeId, patch: {'concern.urgentSigns': ['keine'], 'concern.region': 'Hüfte', 'identity.returning': 'nein', 'identity.insurance': 'GKV', 'identity.accident': 'nein'}}});
    const offers = applyPatientActionState(r.state, {tokens: [intakeToken]}, {type: 'offerSlots', payload: {intakeId}}).extra.offers;
    assert.ok(offers.length > 0 && offers.every(o => o.date > day), `Angebote nach dem ${day}`);
  }
  assert.equal(shiftSeedDates(createSeed({demoDate: DEMO_DATE}), DEMO_DATE, DEMO_DATE).settings.testRun.today, 'fixed');
});

test('Store: anderer Testtag oder anderer Betrieb → gesicherter Neuaufbau; Testmodus-Option setzt den Schalter', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'gzj-r12-store-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const path = join(dir, 'state.json');
  let store = await createStore(path, {ai: stub, testMode: true, testDay: '2026-12-01'});
  assert.deepEqual([store.get().settings.demoDate, store.get().settings.testRun.active, store.get().patients.length], ['2026-12-01', true, 36]);
  const version = store.get().version;
  store = await createStore(path, {ai: stub, testMode: true, testDay: '2026-12-01'});
  assert.equal(store.get().version, version, 'gleicher Tag: Stand bleibt');
  store = await createStore(path, {ai: stub, testMode: true, testDay: '2026-12-02'});
  assert.deepEqual([store.get().settings.demoDate, store.get().version > version], ['2026-12-02', true]);
  // R12 Prüfschleife 1 (RT1-6): Ein Testmodus-Stand wird nie gesichert (Eingaben von Testpersonen).
  assert.equal((await readdir(dir)).filter(f => f.startsWith('state.before-migration-')).length, 0);
  store = await createStore(path, {ai: stub, testMode: false});
  assert.deepEqual([store.get().settings.demoDate, store.get().settings.testRun.active, store.get().patients.length], [DEMO_DATE, false, 34]);
  // resetDemo behält den Schalter des Starts.
  const dir2 = await mkdtemp(join(tmpdir(), 'gzj-r12-store-'));
  t.after(() => rm(dir2, {recursive: true, force: true}));
  store = await createStore(join(dir2, 'state.json'), {ai: stub, testMode: true, testDay: 'fixed'});
  const after = await store.mutate('doctor', {type: 'resetDemo', payload: {}, expectedVersion: store.get().version});
  assert.equal(after.settings.testRun.active, true);
});

test('Anbieter-Schnittstelle: localDemoProvider mit findSlots, book, reschedule, cancel, getBooking – ohne externe Anbindung', () => {
  assert.deepEqual(Object.keys(localDemoProvider).filter(k => typeof localDemoProvider[k] === 'function').sort(), [...BOOKING_PROVIDER_FUNCTIONS].sort());
  assert.deepEqual([localDemoProvider.id, localDemoProvider.external, bookingProviderOf()], ['local-demo', false, localDemoProvider]);
  const s = createSeed();
  const now = {date: s.settings.demoDate, minutes: 9 * 60};
  let n = 0;
  const ctx = {id: prefix => `${prefix}-t${++n}`, validateAppointment: (state, a) => { if (state.appointments.some(x => x !== a && x.status !== 'cancelled' && x.date === a.date && x.start === a.start && x.roomId === a.roomId)) throw new Error('Konflikt'); a.end = a.end ?? '23:59'; }};
  const slots = localDemoProvider.findSlots(s, {typeId: 'initial', from: s.settings.demoDate, now});
  assert.ok(slots.length > 10 && slots.every(x => x.date > s.settings.demoDate && Object.keys(x).join() === 'date,start,end'), 'nur buchbare Zeiten mit Vorlauf');
  const {booking} = localDemoProvider.book(s, ctx, {patientId: 'syn-001', typeId: 'initial', slot: slots[0], clientToken: 'tok', now, meta: {source: 'portal'}});
  assert.deepEqual([booking.status, booking.source, booking.clientToken, booking.date], ['booked', 'portal', 'tok', slots[0].date]);
  assert.ok(!localDemoProvider.findSlots(s, {typeId: 'initial', patientId: 'syn-002', from: slots[0].date, now}).some(x => x.date === slots[0].date && x.start === slots[0].start), 'gebuchte Zeit wird nicht mehr angeboten');
  const other = localDemoProvider.findSlots(s, {typeId: 'initial', patientId: 'syn-001', from: slots[0].date, ignoreBookingId: booking.id, now}).find(x => x.date !== slots[0].date);
  const moved = localDemoProvider.reschedule(s, ctx, {bookingId: booking.id, slot: other, now});
  assert.deepEqual([moved.before.date, moved.before.start, moved.booking.id, moved.booking.date], [slots[0].date, slots[0].start, booking.id, other.date]);
  localDemoProvider.cancel(s, ctx, {bookingId: booking.id, reason: 'patient'});
  assert.deepEqual(localDemoProvider.getBooking(s, booking.id), {id: booking.id, patientId: 'syn-001', date: other.date, start: other.start, end: booking.end, type: 'initial', status: 'cancelled', provider: 'local-demo', externalId: null});
  assert.equal(localDemoProvider.getBooking(s, 'gibt-es-nicht'), null);
});

test('Hilfen: Datumstexte, Sprechzeiten in einem Satz, E-Mail-Form, Buchungscode', () => {
  assert.equal(P.longDate('2026-12-08'), 'Dienstag, 8. Dezember 2026');
  assert.equal(P.longDate('2026-03-01', {year: false, weekday: false}), '1. März');
  assert.deepEqual([P.longDate('kaputt'), P.longDate(undefined), P.shortTime('09:05'), P.shortTime('14:30'), P.shortTime(null), P.weekdayLabel('2026-12-12')], ['kaputt', '', '9:05 Uhr', '14:30 Uhr', '', 'Samstag']);
  assert.equal(hoursSummary(createSeed().settings.portal.hours), 'Mo–Fr 8–12 und 13–17 Uhr');
  assert.equal(hoursSummary({weekly: {mo: [['08:00', '12:30']], di: [], mi: [['08:00', '12:30']], do: [['14:00', '18:00']]}}), 'Mo 8–12:30 Uhr, Mi 8–12:30 Uhr, Do 14–18 Uhr');
  assert.deepEqual([hoursSummary(null), hoursSummary({weekly: {}})], [null, null]);
  for (const ok of ['a@b.invalid', 'vor.nach+x@example.invalid']) assert.ok(P.isEmail(ok), ok);
  for (const bad of ['', 'a@b', 'a b@c.invalid', 'a@@b.invalid', '<a@b.invalid>', `${'a'.repeat(120)}@b.invalid`, null, 5]) assert.ok(!P.isEmail(bad), String(bad));
  const raw = newManageCode();
  assert.match(formatManageCode(raw), /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(normalizeManageCode(` ${formatManageCode(raw).toLowerCase()} `), raw);
  for (const bad of ['', 'ABCD-EFG', 'ABCD-EFG1', 'ABCD-EFGO', 'x'.repeat(21), null, 12345678]) assert.equal(normalizeManageCode(bad), '', String(bad));
  assert.notEqual(manageHash(raw), raw);
});

test('Gastangaben gehen nie an ein Modell; test:true nur im Testmodus und nur für Neues', () => {
  const s = createSeed({testMode: true, demoDate: DEMO_DATE});
  let r = applyPatientActionState(s, {}, {type: 'startIntake', payload: {kind: 'beschwerden', mode: 'termin_zuerst'}});
  const {intakeId, intakeToken} = r.extra;
  const session = {tokens: [intakeToken]};
  r = applyPatientActionState(r.state, session, {type: 'updateIntake', payload: {intakeId, patch: {'concern.urgentSigns': ['keine'], 'concern.region': 'Schulter', 'identity.returning': 'nein', 'identity.insurance': 'GKV', 'identity.accident': 'nein',
    'identity.bookedFor': 'andere', 'identity.name': 'Gerd Gast', 'identity.birthDate': '1950-06-07', 'identity.representative.name': 'Gabi Gast', 'identity.representative.relation': 'angehoerig', 'identity.contact.mobile': '0000 555 666',
    'concern.text': 'Erfundener Freitext eines Gastes, der nie an ein Modell gehen darf.'}}});
  const offers = applyPatientActionState(r.state, session, {type: 'offerSlots', payload: {intakeId}}).extra.offers;
  r = applyPatientActionState(r.state, session, {type: 'bookFromIntake', payload: {intakeId, slot: {date: offers[0].date, start: offers[0].start}, clientToken: 'r12-domain-token-000000001', privacyAck: true}});
  const st = r.state;
  const intake = st.intakes.find(i => i.id === intakeId);
  assert.deepEqual([intake.test, intake.mode, intake.status, intake.identity.consents.privacy.version], [true, 'termin_zuerst', 'gebucht', 'test-1']);
  // Modellpfad: nur kanonische Seed-Texte – der Gastvorgang wird vor jedem Aufruf abgelehnt.
  assert.throws(() => applyAction(st, 'mfa-1', {type: 'summarizeIntake', payload: {intakeId, mode: 'claude'}, expectedVersion: st.version}, {trustedIntakeSummary: {items: []}}), code('SOURCE_NOT_CANONICAL'));
  // Kennzeichen: alles Neue, nichts aus dem Seed.
  const seedIds = new Set([...s.patients, ...s.appointments, ...s.tasks, ...s.requests, ...s.intakes].map(x => x.id));
  for (const key of ['patients', 'appointments', 'tasks', 'requests', 'intakes', 'messages']) for (const item of st[key]) assert.equal(item.test === true, !seedIds.has(item.id) && !s[key].some(x => x.id === item.id), `${key} ${item.id}`);
  assert.ok(st.events.every(e => !/Gerd|Gabi|0000 555|Freitext/.test(e.message)), 'Ereignisse ohne Nutzdaten');
  assert.ok(st.tasks.every(x => !/Gerd|Gabi|0000 555/.test(x.title)), 'Aufgabentitel ohne Nutzdaten');
  // Ohne Testmodus: gleiche Reise, kein Kennzeichen; resetTestRun gesperrt.
  const plain = createSeed();
  const p1 = applyPatientActionState(plain, {}, {type: 'startIntake', payload: {kind: 'beschwerden', mode: 'termin_zuerst'}});
  assert.equal(p1.state.intakes.at(-1).test, undefined);
  assert.throws(() => applyAction(plain, 'mfa-1', {type: 'resetTestRun', payload: {confirm: true}, expectedVersion: plain.version}), code('INVALID_ACTION'));
  // Die bisherige Reihenfolge (ohne mode) bleibt unverändert: Name und Geburtsdatum vor den Angeboten.
  const classic = applyPatientActionState(plain, {}, {type: 'startIntake', payload: {kind: 'beschwerden'}});
  assert.ok(classic.extra.next.some(q => q.field === 'identity.name') && classic.state.intakes.at(-1).mode === undefined && classic.state.intakes.at(-1).identity.bookedFor === undefined);
});

test('resetTestRun entfernt auch Upload-Dateien der Testläufe', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'gzj-r12-upload-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const store = await createStore(join(dir, 'state.json'), {ai: stub, testMode: true, testDay: 'fixed'});
  const started = await store.mutatePatient({}, {type: 'startIntake', payload: {kind: 'unterlagen'}});
  const buffer = Buffer.from('%PDF-1.4 erfunden');
  const up = await store.addPatientUpload({tokens: [started.extra.intakeToken]}, {intakeId: started.extra.intakeId, file: {name: 'Muster.pdf', type: 'application/pdf', size: buffer.length, sha256: 'x'}}, {name: 'Muster.pdf', type: 'application/pdf', size: buffer.length, sha256: 'x', buffer});
  assert.equal((await readFile(join(dir, 'uploads', up.extra.uploadId))).length, buffer.length);
  assert.equal(store.get().uploads[0].test, true);
  const after = await store.mutate('mfa-1', {type: 'resetTestRun', payload: {confirm: true}, expectedVersion: store.get().version});
  assert.deepEqual([after.uploads.length, after.intakes.some(i => i.test)], [0, false]);
  assert.deepEqual(await readdir(join(dir, 'uploads')), []);
  assert.deepEqual(after.events[0].remaining, {intakes: 0, requests: 0, appointments: 0, patients: 0, tasks: 0, uploads: 0, accounts: 0, messages: 0});
});
