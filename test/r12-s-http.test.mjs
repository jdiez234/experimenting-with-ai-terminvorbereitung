// Runde 12, Paket S über HTTP (docs/API.md „Ergänzung Runde 12: Patientenreisen“): Gastbuchung „Termin zuerst“, Gast-Sitzung, Wiederzugang mit
// Buchungscode, Vorbereitung als Gast, Absagen/Verschieben, simuliertes Konto, Testkonten mit Kürzel und Startlink, Angehörige, Sitzungsablauf,
// Testmodus mit resetTestRun, Praxissicht ohne Codes. Server über createApp (Testmodus, fester Testtag), KI-Stub ohne Modellaufruf.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {countTestObjects} from '../src/test-run.mjs';

const calls = [];
const stub = {provider: 'stub', isAvailable: async () => { return false; }, generate: async () => { calls.push('generate'); throw new Error('kein Modell'); }};

async function boot(t, port, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'gzj-r12-'));
  const {server, store} = await createApp({storePath: join(dir, 'state.json'), ai: stub, testMode: true, testDay: 'fixed', clock: '10:00', ...options}); // R12 Prüfschleife 1: feste Uhrzeit (Termin von TEST-E, Fristen)
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(dir, {recursive: true, force: true}); });
  const base = `http://127.0.0.1:${port}`;
  // Kleiner Client mit eigenem Cookie-Glas und Vorgangsschlüsseln (wie ein Browserprofil).
  const client = () => {
    let cookie = '';
    const tokens = [];
    const headers = () => ({'Content-Type': 'application/json', Origin: base, ...(cookie ? {Cookie: cookie} : {}), ...(tokens.length ? {'X-Intake-Token': tokens.join(',')} : {})});
    const take = r => { const set = r.headers.get('set-cookie'); if (set) cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0]; };
    const out = async r => { take(r); return {status: r.status, body: await r.json()}; };
    return {
      get cookie() { return cookie; },
      state: async () => out(await fetch(`${base}/api/patient/state`, {headers: headers()})),
      act: async (type, payload = {}) => { const res = await out(await fetch(`${base}/api/patient/actions`, {method: 'POST', headers: headers(), body: JSON.stringify({type, payload})})); if (res.body?.extra?.intakeToken) tokens.push(res.body.extra.intakeToken); return res; },
      login: async body => out(await fetch(`${base}/api/patient/session`, {method: 'POST', headers: headers(), body: JSON.stringify(body)})),
      logout: async () => out(await fetch(`${base}/api/patient/logout`, {method: 'POST', headers: headers(), body: '{}'})),
      raw: async (path, init = {}) => { const r = await fetch(base + path, {redirect: 'manual', ...init, headers: {...(cookie ? {Cookie: cookie} : {}), ...(init.headers ?? {})}}); take(r); return r; }
    };
  };
  // Kursversion: Es gibt keine Praxis-API (/api/state, /api/actions antworten 404). Praxisschritte, die eine Reise braucht, laufen direkt über den
  // Store (wie die Praxis sie ausführen würde); resetTestRun über den Kurs-Endpunkt POST /api/patient/demo-reset.
  const practice = async (type, payload) => {
    const st = store.get();
    if (!type) return st;
    if (type === 'resetTestRun') {
      const r = await fetch(`${base}/api/patient/demo-reset`, {method: 'POST', headers: {'Content-Type': 'application/json', Origin: base}, body: JSON.stringify(payload ?? {})});
      return {status: r.status, body: await r.json()};
    }
    try { return {status: 200, body: await store.mutate('mfa-1', {type, payload, expectedVersion: st.version})}; }
    catch (error) { return {status: error.status ?? 500, body: {error: error.message, code: error.code}}; }
  };
  return {base, client, practice, store, dir};
}

const GUEST = {'concern.urgentSigns': ['keine'], 'concern.region': 'Knie', 'identity.returning': 'nein', 'identity.insurance': 'GKV', 'identity.accident': 'nein'};
const PERSON = {'identity.name': 'Erika Erfunden', 'identity.birthDate': '1980-02-03', 'identity.contact.email': 'Erika@Example.invalid', 'identity.reminders.wanted': 'ja'};
let tokenCounter = 0;
const clientToken = () => `r12-test-token-${++tokenCounter}-${'x'.repeat(12)}`;

// Gast bucht bis „verbindlich gebucht“; Ergebnis {c, intakeId, appointmentId, manageCode, slot}.
async function guestBooking(app, person = PERSON, answers = GUEST) {
  const c = app.client();
  let res = await c.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
  assert.equal(res.status, 200);
  const intakeId = res.body.extra.intakeId;
  res = await c.act('updateIntake', {intakeId, patch: answers});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  res = await c.act('offerSlots', {intakeId, perDay: 3, limit: 4});
  assert.equal(res.status, 200);
  assert.ok(res.body.extra.offers.length > 0, JSON.stringify(res.body.extra));
  const slot = {date: res.body.extra.offers[0].date, start: res.body.extra.offers[0].start};
  res = await c.act('updateIntake', {intakeId, patch: person});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  res = await c.act('bookFromIntake', {intakeId, slot, clientToken: clientToken(), privacyAck: true});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return {c, intakeId, appointmentId: res.body.extra.appointmentId, manageCode: res.body.extra.manageCode, slot, body: res.body};
}

test('Z1–Z3: Gast bucht „Termin zuerst“, findet den Termin wieder, bereitet vor, verschiebt und sagt ab', async t => {
  const app = await boot(t, 4431);
  const c = app.client();

  // Öffentliche Sicht: Testmodus, Testkonten, Datenschutzhinweis, Sprechzeiten ohne „undefined“.
  let res = await c.state();
  assert.equal(res.body.settings.testRun.active, true);
  assert.equal(res.body.settings.portal.testMode, true);
  assert.deepEqual(res.body.settings.testRun.personas.map(p => p.id), ['TEST-A', 'TEST-B', 'TEST-C', 'TEST-D', 'TEST-E', 'TEST-G', 'TEST-H']);
  assert.equal(res.body.settings.portal.hours.summary, 'Mo–Fr 8–12 und 13–17 Uhr');
  assert.deepEqual([res.body.settings.portal.hours.start, res.body.settings.portal.hours.end, res.body.settings.portal.hours.weekdays], ['08:00', '17:00', [1, 2, 3, 4, 5]]);
  assert.ok(!JSON.stringify(res.body.settings.portal.hours).includes('undefined'));
  assert.equal(res.body.settings.portal.phone, null);
  assert.equal(res.body.settings.testRun.phone, '0000 000 000');
  assert.match(res.body.settings.privacy.text, /erfundene Daten/);
  assert.deepEqual([res.body.session, res.body.sessionExpired, res.body.persons, res.body.messages], [null, false, [], []]);

  // Start: nur die Fragen der Terminlogik, keine Anamnese.
  res = await c.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
  const intakeId = res.body.extra.intakeId;
  assert.equal(res.body.extra.mode, 'termin_zuerst');
  assert.deepEqual(res.body.extra.next.map(q => q.field), ['concern.urgentSigns', 'concern.region', 'identity.returning', 'identity.insurance', 'identity.accident']);
  assert.equal((await c.act('startIntake', {kind: 'frage', mode: 'termin_zuerst'})).status, 400);
  assert.equal((await c.act('startIntake', {kind: 'beschwerden', mode: 'anders'})).status, 400);

  // Angebote brauchen die Angaben der Terminlogik, aber keinen Namen.
  res = await c.act('offerSlots', {intakeId});
  assert.equal(res.body.extra.code, 'ANGABEN_FEHLEN');
  assert.ok(res.body.extra.missing.includes('concern.region'));
  res = await c.act('updateIntake', {intakeId, patch: GUEST});
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.extra.next, [], 'keine Folgefragen im Modus Termin zuerst');
  const view = res.body.intakes.find(i => i.id === intakeId);
  assert.equal(view.mode, 'termin_zuerst');
  assert.equal(view.test, true);
  assert.deepEqual(view.missing.filter(m => m.blocking), []);
  assert.ok(!view.missing.some(m => /Verlauf|Alltag|Ziel|Stärke/.test(m.label)), 'keine Anamnese-Lücken');
  res = await c.act('offerSlots', {intakeId, perDay: 3, limit: 4});
  assert.equal(res.status, 200);
  const {offers, groups, nextFrom} = res.body.extra;
  assert.ok(offers.length >= 4 && groups.length === 4, 'vier Tage');
  assert.ok(groups.every(g => g.slots.length >= 1 && g.slots.length <= 3 && /^(Montag|Dienstag|Mittwoch|Donnerstag|Freitag), \d{1,2}\. [A-Za-zä]+ \d{4}$/.test(g.dateLabel)));
  assert.ok(offers.every(o => o.date > res.body.settings.demoDate), 'kein Angebot am oder vor dem Testtag');
  assert.match(res.body.extra.typeSentence, /Erster Termin bei uns, etwa 45 Minuten/);
  assert.ok(nextFrom > groups.at(-1).date);
  const more = await c.act('offerSlots', {intakeId, perDay: 2, from: nextFrom});
  assert.ok(more.body.extra.groups[0].date >= nextFrom);
  for (const bad of [{limit: 0}, {limit: 11}, {perDay: 7}, {from: '08.12.2026'}, {seite: 2}]) assert.equal((await c.act('offerSlots', {intakeId, ...bad})).status, 400, JSON.stringify(bad));

  // Buchen: erst Identität und Kontakt, dann Kenntnisnahme; nichts wird halb gespeichert.
  const slot = {date: offers[0].date, start: offers[0].start};
  res = await c.act('bookFromIntake', {intakeId, slot, clientToken: clientToken()});
  assert.deepEqual([res.status, res.body.code], [409, 'IDENTITY_INCOMPLETE']);
  assert.deepEqual(res.body.details.missing, ['identity.name', 'identity.birthDate', 'identity.contact']);
  for (const [field, value] of [['identity.contact.email', 'keine-adresse'], ['identity.contact.email', `${'a'.repeat(120)}@example.invalid`], ['identity.contact.mobile', 'abc'], ['identity.name', 'x'.repeat(81)], ['identity.bookedFor', 'hund'], ['identity.birthDate', '2999-01-01']]) {
    assert.equal((await c.act('updateIntake', {intakeId, patch: {[field]: value}})).status, 400, field);
  }
  res = await c.act('updateIntake', {intakeId, patch: PERSON});
  assert.equal(res.status, 200);
  res = await c.act('bookFromIntake', {intakeId, slot, clientToken: clientToken()});
  assert.deepEqual([res.status, res.body.code], [409, 'PRIVACY_REQUIRED']);
  assert.equal((await c.state()).body.intakes.find(i => i.id === intakeId).status, 'entwurf', 'fehlgeschlagene Buchung sendet nichts ab');
  const token = clientToken();
  res = await c.act('bookFromIntake', {intakeId, slot, clientToken: token, privacyAck: true});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const {manageCode, appointmentId} = res.body.extra;
  assert.match(manageCode, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  assert.equal(res.body.extra.session, 'guest');
  assert.equal(res.body.extra.prepLink, `/patient/vorbereitung#/termin/${appointmentId}`);
  assert.ok(c.cookie, 'Gast-Sitzung gesetzt');
  assert.deepEqual([res.body.session.kind, res.body.patient.guest, res.body.patient.name], ['guest', true, 'Erika Erfunden']);
  const appt = res.body.appointments[0];
  assert.deepEqual([appt.id, appt.status, appt.test, appt.hasManageCode, appt.canCancelDirect, appt.canRescheduleDirect, appt.bookedFor], [appointmentId, 'booked', true, true, true, true, 'selbst']);
  assert.equal(appt.prep.status, 'keine');
  assert.equal(appt.prep.canStart, true);
  assert.equal(appt.address, 'Philosophenweg 32, Jena');
  assert.match(appt.deadlineText, /24 Stunden/);
  // Kalenderdaten ohne Gesundheitsangaben und ohne Namen.
  assert.match(appt.ics.text, /BEGIN:VEVENT[\s\S]*SUMMARY:Termin Gelenkzentrum \(Test\)[\s\S]*END:VCALENDAR\r\n$/);
  assert.ok(appt.ics.text.includes(`DTSTART;TZID=Europe/Berlin:${slot.date.replace(/-/g, '')}T${slot.start.replace(':', '')}00`));
  assert.ok(!/Knie|Erika|Erster Termin/.test(appt.ics.text));
  // Nachrichten: Bestätigung mit Code, zwei Erinnerungs-Vorschauen; alles als Simulation gekennzeichnet, Adresse kleingeschrieben.
  const kinds = res.body.messages.map(m => m.kind).sort();
  // R12 Prüfschleife 1 (RP1-17): Vorschauen, deren Zeitpunkt schon vorbei ist, entstehen nicht (je nach Uhrzeit eine oder zwei).
  assert.ok(kinds[0] === 'bestaetigung' && kinds.length >= 2 && kinds.length <= 3 && kinds.slice(1).every(k => k === 'erinnerung_vorschau'), kinds.join());
  assert.ok(res.body.messages.every(m => m.simulated === true && m.notice === 'Simulation – nichts wurde versendet.' && m.channel === 'email' && m.to === 'erika@example.invalid'));
  assert.equal(res.body.messages.find(m => m.kind === 'bestaetigung').code, manageCode);
  assert.ok(res.body.messages.filter(m => m.kind === 'erinnerung_vorschau').every(m => /T(09:00|07:30):00$/.test(m.scheduledFor)));
  // Wiederholung mit demselben clientToken: nichts Neues, kein Code in der Antwort.
  res = await c.act('bookFromIntake', {intakeId, slot, clientToken: token, privacyAck: true});
  assert.deepEqual([res.status, res.body.extra.repeated, res.body.extra.manageCode], [200, true, undefined]);

  // Praxissicht: Testbuchung gekennzeichnet, Identität ungeprüft, nie Codes oder Hashes.
  let st = await app.practice();
  const pa = st.appointments.find(a => a.id === appointmentId);
  assert.deepEqual([pa.test, pa.source, pa.bookedFor], [true, 'portal', 'selbst']);
  const placeholder = st.patients.find(p => p.id === pa.patientId);
  assert.deepEqual([placeholder.test, placeholder.placeholder, placeholder.contact.email], [true, true, 'erika@example.invalid']);
  assert.ok(st.intakes.find(i => i.id === intakeId).test && st.requests.some(r => r.intakeId === intakeId && r.test) && st.tasks.some(x => x.intakeId === intakeId && x.test));
  assert.ok(!JSON.stringify(st.appointments).includes(manageCode), 'am Termin liegt nur der Hash des Codes');
  assert.equal(countTestObjects(st).appointments, 1);

  // Z3: Wiederzugang in einem frischen Profil – falsche Angaben ohne Auskunft, richtige zeigen denselben Termin.
  const other = app.client();
  for (const body of [{code: manageCode, birthDate: '1980-02-04'}, {code: 'AAAA-AAAA', birthDate: '1980-02-03'}, {code: 'zu kurz', birthDate: '1980-02-03'}]) {
    res = await other.login(body);
    assert.deepEqual([res.status, res.body.code, res.body.error], [401, 'CODE_INVALID', 'Code oder Geburtsdatum passen nicht. Bitte prüfen Sie beide Angaben.']);
  }
  for (const body of [{code: manageCode}, {code: manageCode, birthDate: '1980-02-03', patientId: 'syn-020'}, {code: 'x'.repeat(200), birthDate: '1980-02-03'}, {patientId: pa.patientId}, {}]) assert.equal((await other.login(body)).status, 400, JSON.stringify(body));
  res = await other.login({code: manageCode.toLowerCase().replace('-', ' '), birthDate: '1980-02-03'});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.session.kind, res.body.appointments.length, res.body.appointments[0].id], ['guest', 1, appointmentId]);
  assert.equal(res.body.messages.find(m => m.kind === 'bestaetigung').code, manageCode, 'Bestätigung nach Neuladen wieder abrufbar');

  // Z2: Vorbereitung mit der Gast-Sitzung; Region aus der Buchung nur als Vorschlag.
  res = await other.act('startPreparation', {appointmentId});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.extra.prep.suggestedRegion, {region: 'Knie', side: null, fromIntakeId: intakeId});
  assert.equal(res.body.extra.prep.bookedFor, 'selbst');
  const prepId = res.body.extra.intakeId;
  assert.deepEqual(res.body.intakes.find(i => i.id === prepId).concern.locations ?? [], [], 'Vorschlag ist keine Antwort');
  assert.equal(res.body.appointments[0].prep.status, 'begonnen');
  assert.ok(res.body.appointments[0].prep.remainingMinutes >= 1);
  assert.equal((await c.state()).body.appointments[0].prep.intakeId, prepId, 'gleicher Stand in der ersten Sitzung');

  // Verschieben: Angebote ohne den eigenen Termin, atomar, idempotent; Nachricht und Vorschauen neu.
  res = await other.act('offerSlots', {appointmentId, perDay: 2, limit: 3});
  assert.equal(res.status, 200);
  assert.ok(res.body.extra.offers.length && !res.body.extra.offers.some(o => o.date === slot.date && o.start === slot.start));
  const target = res.body.extra.offers.at(-1);
  const moveToken = clientToken();
  assert.equal((await other.act('rescheduleAppointment', {appointmentId, slot: {date: slot.date, start: slot.start}, clientToken: clientToken()})).body.code, 'UNCHANGED');
  assert.equal((await other.act('rescheduleAppointment', {appointmentId, slot: {date: target.date}, clientToken: clientToken()})).status, 400);
  res = await other.act('rescheduleAppointment', {appointmentId, slot: {date: target.date, start: target.start}, clientToken: moveToken});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.extra.date, res.body.extra.start, res.body.appointments[0].date, res.body.appointments[0].changedByPatient], [target.date, target.start, target.date, 'moved']);
  assert.equal(res.body.appointments[0].prep.intakeId, prepId, 'Vorbereitung bleibt am Termin');
  assert.deepEqual(res.body.messages.map(m => m.kind).sort(), ['aenderung', 'bestaetigung', 'erinnerung_vorschau', 'erinnerung_vorschau']);
  assert.ok(res.body.messages.filter(m => m.kind === 'erinnerung_vorschau').every(m => m.scheduledFor.slice(0, 10) <= target.date && m.scheduledFor.slice(0, 10) >= slot.date));
  assert.equal((await other.act('rescheduleAppointment', {appointmentId, slot: {date: target.date, start: target.start}, clientToken: moveToken})).body.extra.repeated, true);
  st = await app.practice();
  assert.ok(st.tasks.some(x => x.portalTask === 'moved' && x.status === 'open' && !/Erika|Knie/.test(x.title)));
  // Der alte Platz ist wieder frei.
  const third = app.client();
  const again = await third.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
  await third.act('updateIntake', {intakeId: again.body.extra.intakeId, patch: GUEST});
  res = await third.act('offerSlots', {intakeId: again.body.extra.intakeId, perDay: 6, limit: 10});
  assert.ok(res.body.extra.offers.some(o => o.date === slot.date && o.start === slot.start), 'alter Platz wird wieder angeboten');
  // Fremder Termin: kein Zugriff.
  assert.equal((await third.act('cancelAppointment', {appointmentId})).status, 401);

  // Absagen: direkt, mit Bestätigung, Praxis sieht es; Wiederholung ändert nichts.
  assert.equal((await other.act('cancelAppointment', {appointmentId, reason: 'x'.repeat(201)})).status, 400);
  res = await other.act('cancelAppointment', {appointmentId, reason: 'Erfundener Grund'});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.extra.status, res.body.extra.statusWord, res.body.appointments[0].status, res.body.appointments[0].ics], ['cancelled', 'abgesagt', 'cancelled', null]);
  assert.ok(res.body.messages.some(m => m.kind === 'absage') && !res.body.messages.some(m => m.kind === 'erinnerung_vorschau'));
  assert.equal((await other.act('cancelAppointment', {appointmentId})).body.extra.repeated, true);
  st = await app.practice();
  assert.deepEqual([st.appointments.find(a => a.id === appointmentId).status, st.appointments.find(a => a.id === appointmentId).cancelReason], ['cancelled', 'patient']);
  assert.ok(st.tasks.some(x => x.portalTask === 'cancelled' && x.status === 'open'));
  assert.ok(st.events.every(e => !/Erfundener Grund|Erika/.test(e.message)), 'kein Freitext und kein Name im Ereignis');
  assert.equal(st.intakes.find(i => i.id === intakeId).status, 'erledigt');
  assert.deepEqual(calls, [], 'kein Modellaufruf');
});

test('Z1/Z8: Sperrgründe wirken vor den Angeboten; ein Eskalationswortlaut; Kind und andere Person; Kostenhinweis', async t => {
  const app = await boot(t, 4432);
  const start = async (patch, c = app.client()) => {
    const res = await c.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
    const up = await c.act('updateIntake', {intakeId: res.body.extra.intakeId, patch});
    assert.equal(up.status, 200, JSON.stringify(up.body));
    return {c, intakeId: res.body.extra.intakeId, up};
  };
  const codeOf = async patch => { const x = await start(patch); return (await x.c.act('offerSlots', {intakeId: x.intakeId})).body.extra; };
  assert.equal((await codeOf({...GUEST, 'identity.insurance': 'unklar'})).code, 'KEIN_DIREKTWEG');
  assert.equal((await codeOf({...GUEST, 'identity.accident': 'ja'})).code, 'KEIN_DIREKTWEG');
  assert.equal((await codeOf({...GUEST, 'identity.accident': 'unklar'})).code, 'UNFALL_UNKLAR');
  assert.equal((await codeOf({...GUEST, 'concern.urgentSigns': 'unbekannt'})).code, 'DRINGLICHKEIT_UNKLAR');
  assert.equal((await codeOf({...GUEST, 'identity.returning': 'ja'})).code, 'TERMINART');
  // Anderer Unfall: „seit wann“ wird Pflicht; frische Verletzung sperrt.
  let x = await start({...GUEST, 'identity.accident': 'anderer'});
  let extra = (await x.c.act('offerSlots', {intakeId: x.intakeId})).body.extra;
  assert.deepEqual([extra.code, extra.missing], ['ANGABEN_FEHLEN', ['concern.since']]);
  await x.c.act('updateIntake', {intakeId: x.intakeId, patch: {'concern.since': 'tage'}});
  extra = (await x.c.act('offerSlots', {intakeId: x.intakeId})).body.extra;
  assert.deepEqual([extra.code, extra.offers, extra.alternatives], ['FRISCHE_VERLETZUNG', [], ['requestAppointment', 'requestCallback']]);
  // Alternativweg: Terminwunsch sendet implizit ab – mit Identität, Kontakt und Kenntnisnahme.
  let res = await x.c.act('requestAppointment', {intakeId: x.intakeId});
  assert.deepEqual([res.status, res.body.code], [409, 'IDENTITY_INCOMPLETE']);
  await x.c.act('updateIntake', {intakeId: x.intakeId, patch: {'identity.name': 'Udo Unfall', 'identity.birthDate': '1975-05-05', 'identity.contact.mobile': '0000 111 222'}});
  assert.equal((await x.c.act('requestAppointment', {intakeId: x.intakeId})).body.code, 'PRIVACY_REQUIRED');
  res = await x.c.act('requestCallback', {intakeId: x.intakeId, privacyAck: true});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  res = await x.c.act('requestAppointment', {intakeId: x.intakeId, preference: {daytime: 'vormittags'}});
  assert.deepEqual([res.status, res.body.extra.status], [200, 'termin_angefragt']);
  // Direktbuchung bleibt gesperrt (bestehende Regel), auch mit vollständigen Angaben.
  res = await x.c.act('bookFromIntake', {intakeId: x.intakeId, slot: {date: '2026-11-12', start: '09:00'}, clientToken: clientToken()});
  assert.equal(res.status, 409);

  // Warnzeichen: keine Angebote, ein Wortlaut wie in der Vorbereitung, Testnummer ohne tel:-Ziel, Absenden ohne Rufnummer und ohne Namen.
  const rules = (await app.client().state()).body.settings.portalRules.urgentSigns.options;
  x = await start({'concern.urgentSigns': [rules[0].value]});
  const esc = x.up.body.extra.escalation;
  assert.ok(esc.unified && ['sofort', 'heute'].includes(esc.unified.level) && esc.unified.lines.length >= 2);
  assert.deepEqual(esc.testPhone, {number: '0000 000 000', note: 'Testnummer – bitte nicht anrufen'});
  assert.ok(!JSON.stringify(esc).includes('tel:0000'), 'Testnummer ist kein Anrufziel');
  assert.ok(!/meldet sich|rufen (wir )?Sie (zurück|an)/i.test(esc.unified.lines.join(' ')), 'kein Rückrufversprechen');
  assert.deepEqual(x.up.body.intakes[0].escalation.unified, esc.unified);
  assert.equal((await x.c.act('offerSlots', {intakeId: x.intakeId})).body.extra.code, 'ESKALIERT');
  res = await x.c.act('submitIntake', {intakeId: x.intakeId});
  assert.deepEqual([res.status, res.body.extra.status], [200, 'eskaliert']);
  assert.ok((await app.practice()).tasks.some(k => k.intakeId === x.intakeId && k.priority === 'dringlich'));

  // Kind: buchende Person wird Pflicht; Geburtsdatum des Kindes steuert den Kinderpfad der Vorbereitung.
  x = await start({...GUEST, 'identity.bookedFor': 'kind'});
  const offers = (await x.c.act('offerSlots', {intakeId: x.intakeId})).body.extra.offers;
  const slot = {date: offers[0].date, start: offers[0].start};
  await x.c.act('updateIntake', {intakeId: x.intakeId, patch: {'identity.name': 'Kim Klein', 'identity.birthDate': '2017-04-04', 'identity.contact.mobile': '0000 222 333'}});
  res = await x.c.act('bookFromIntake', {intakeId: x.intakeId, slot, clientToken: clientToken(), privacyAck: true});
  assert.deepEqual(res.body.details.missing, ['identity.representative.name', 'identity.representative.relation']);
  await x.c.act('updateIntake', {intakeId: x.intakeId, patch: {'identity.representative.name': 'Vera Klein', 'identity.representative.relation': 'elternteil'}});
  res = await x.c.act('bookFromIntake', {intakeId: x.intakeId, slot, clientToken: clientToken(), privacyAck: true});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.appointments[0].bookedFor, res.body.patient.name, res.body.messages[0].channel, res.body.messages.length], ['kind', 'Kim Klein', 'sms', 1]);
  res = await x.c.act('startPreparation', {appointmentId: res.body.extra.appointmentId});
  assert.deepEqual([res.body.extra.prep.audience.group, res.body.extra.prep.filledBy, res.body.extra.prep.bookedFor], ['kind', 'sorgeberechtigt', 'kind']);
  // Wiederzugang mit dem Geburtsdatum des Kindes.
  const st = await app.practice();
  assert.equal(st.patients.find(p => p.name === 'Kim Klein').representative.name, 'Vera Klein');

  // PKV: Kostenhinweis mit Zustimmung an der Buchung.
  x = await start({...GUEST, 'identity.insurance': 'PKV'});
  extra = (await x.c.act('offerSlots', {intakeId: x.intakeId})).body.extra;
  assert.equal(extra.code, 'ZUSTIMMUNG');
  extra = (await x.c.act('offerSlots', {intakeId: x.intakeId, consent: true})).body.extra;
  assert.ok(extra.offers.length > 0);
});

test('Z3: Fehlversuche sperren den Buchungscode; Zuordnung zu einer Bestandsakte entwertet ihn', async t => {
  const app = await boot(t, 4433);
  const g = await guestBooking(app);
  const c = app.client();
  for (let i = 0; i < 5; i++) assert.equal((await c.login({code: g.manageCode, birthDate: '1999-09-09'})).body.code, 'CODE_INVALID');
  let res = await c.login({code: g.manageCode, birthDate: '1980-02-03'});
  assert.deepEqual([res.status, res.body.code], [429, 'CODE_LOCKED']);
  // Zweite Buchung: Praxis ordnet einer Bestandsakte zu → Code öffnet nichts mehr.
  const h = await guestBooking(app, {...PERSON, 'identity.name': 'Hans Erfunden', 'identity.contact.email': 'hans@example.invalid'});
  assert.equal((await app.client().login({code: h.manageCode, birthDate: '1980-02-03'})).status, 200);
  res = await app.practice('linkIntake', {intakeId: h.intakeId, patientId: 'syn-001'});
  assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 300));
  res = await app.client().login({code: h.manageCode, birthDate: '1980-02-03'});
  assert.deepEqual([res.status, res.body.code], [401, 'CODE_INVALID']);
  assert.equal((await app.client().login({code: h.manageCode, birthDate: (await app.practice()).patients.find(p => p.id === 'syn-001').birthDate})).status, 401, 'nie eine Bestandsakte');
});

test('Z5: Konto aus der Gastbuchung, Einmalcode als simulierte Nachricht, Anmelden, keine Auskunft über Adressen', async t => {
  const app = await boot(t, 4434);
  const g = await guestBooking(app);
  // Ohne Sitzung und ohne Vorgang: kein Konto.
  assert.equal((await app.client().act('createAccount', {email: 'neu@example.invalid', privacyAck: true})).status, 401);
  for (const bad of [{email: 'kaputt', privacyAck: true}, {email: `${'a'.repeat(130)}@x.invalid`, privacyAck: true}, {email: 'ok@example.invalid', privacyAck: true, reminders: {wanted: 'vielleicht'}}, {email: 'ok@example.invalid', privacyAck: true, passwort: 'geheim'}]) {
    assert.equal((await g.c.act('createAccount', bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal((await g.c.act('createAccount', {email: 'ok@example.invalid'})).body.code, 'PRIVACY_REQUIRED');
  assert.equal((await g.c.act('createAccount', {email: 'TEST-A@test.invalid', privacyAck: true})).body.code, 'EMAIL_TAKEN');
  let res = await g.c.act('createAccount', {email: 'Erika.Konto@Example.invalid', privacyAck: true, reminders: {wanted: 'ja', channel: 'email'}});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const first = res.body.extra.simulatedMessage;
  assert.match(first.code, /^\d{6}$/);
  assert.deepEqual([first.kind, first.simulated, first.to, res.body.account.verified, res.body.account.email], ['code', true, 'erika.konto@example.invalid', false, 'erika.konto@example.invalid']);
  assert.ok(res.body.messages.some(m => m.kind === 'code' && m.code === first.code));
  assert.equal((await g.c.act('createAccount', {email: 'zwei@example.invalid', privacyAck: true})).body.code, 'ACCOUNT_EXISTS');
  // Gespeicherter Stand: Konto als Testkonto gekennzeichnet, Ereignis ohne Adresse (die Praxisprojektion gehört nicht zur Kursversion).
  let st = await app.practice();
  assert.ok(st.accounts.some(a => a.email === 'erika.konto@example.invalid' && a.test === true));
  assert.ok(!JSON.stringify(st.events).includes('erika.konto'));

  // Anmelden in einem frischen Profil: neuer Code ersetzt den alten; gleiche Antwortform für unbekannte Adressen.
  const c = app.client();
  res = await c.act('requestLoginCode', {email: 'erika.konto@example.invalid'});
  const second = res.body.extra.simulatedMessage;
  const unknown = (await c.act('requestLoginCode', {email: 'niemand@example.invalid'})).body.extra;
  // R12 Prüfschleife 1 (RP1-18): im Testmodus ehrlich „kein Konto“ statt eines Codes, der nie passt (ohne Testmodus: test/r12-f1-http.test.mjs).
  assert.deepEqual([unknown.sent, unknown.code, res.body.extra.sent], [false, 'NO_ACCOUNT', true]);
  assert.match(second.code, /^\d{6}$/);
  assert.equal((await c.act('requestLoginCode', {email: 'kaputt'})).status, 400);
  assert.equal((await c.login({email: 'niemand@example.invalid', code: '123456'})).body.code, 'CODE_INVALID');
  if (first.code !== second.code) assert.equal((await c.login({email: 'erika.konto@example.invalid', code: first.code})).body.code, 'CODE_INVALID', 'alter Code gilt nicht mehr');
  res = await c.login({email: 'Erika.Konto@example.invalid', code: second.code});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.session.kind, res.body.account.verified, res.body.appointments[0].id], ['account', true, g.appointmentId]);
  assert.equal((await app.client().login({email: 'erika.konto@example.invalid', code: second.code})).body.code, 'CODE_INVALID', 'Code gilt nur einmal');
  // Fünf Fehlversuche sperren den Code.
  const again = (await c.act('requestLoginCode', {email: 'erika.konto@example.invalid'})).body.extra.simulatedMessage.code;
  const wrong = again === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await app.client().login({email: 'erika.konto@example.invalid', code: wrong})).body.code, 'CODE_INVALID');
  assert.deepEqual((r => [r.status, r.body.code])(await app.client().login({email: 'erika.konto@example.invalid', code: again})), [429, 'CODE_LOCKED']);
  // Testkonto mit E-Mail und Code.
  const code = (await c.act('requestLoginCode', {email: 'test-e@test.invalid'})).body.extra.simulatedMessage.code;
  res = await app.client().login({email: 'test-e@test.invalid', code});
  assert.deepEqual([res.status, res.body.patient.name, res.body.session.persona], [200, 'Marta Kühn', 'TEST-E']);
  assert.ok(!/passwor[dt]"|password/i.test(JSON.stringify((await app.practice()).accounts)), 'kein Passwortfeld am Konto');
});

test('Z4: Testkonten mit Kürzel und Startlink, Folgetermin, Angehörige, Frist; Z5: Sitzungsablauf', async t => {
  const app = await boot(t, 4435, {sessionIdleMinutes: 0.004});
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const c = app.client();
  // Kürzel: Groß-/Kleinschreibung egal; unbekannt → ein Wortlaut.
  assert.equal((await c.login({testAccount: 'TEST-Z'})).status, 400);
  assert.equal((await c.login({testAccount: 'x'.repeat(50)})).status, 400);
  let res = await c.login({testAccount: 'test-e'});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.session.kind, res.body.session.persona, res.body.patient.name, res.body.account.email], ['persona', 'TEST-E', 'Marta Kühn', 'test-e@test.invalid']);
  // TEST-E: Brief, offener Folgetermin-Auftrag, Termin am Testtag innerhalb der Frist.
  assert.ok(res.body.letters.length >= 1);
  assert.deepEqual(res.body.followUps.filter(f => f.open).map(f => f.id), ['followup-seed-t1']);
  const today = res.body.appointments.find(a => a.date === res.body.settings.demoDate && a.status === 'booked');
  assert.deepEqual([today.canCancelDirect, today.canRescheduleDirect, today.prep.canStart], [false, false, false]);
  res = await c.act('cancelAppointment', {appointmentId: today.id});
  assert.deepEqual([res.status, res.body.code, res.body.details.minHoursBefore], [409, 'WITHIN_DEADLINE', 24]);
  assert.equal((await c.act('offerSlots', {appointmentId: today.id})).body.extra.code, 'WITHIN_DEADLINE');
  assert.equal((await c.act('rescheduleAppointment', {appointmentId: today.id, slot: {date: '2026-11-12', start: '09:00'}, clientToken: clientToken()})).body.code, 'WITHIN_DEADLINE');
  res = await c.act('changeAppointment', {appointmentId: today.id, change: 'absagen'});
  assert.equal(res.status, 200, 'innerhalb der Frist als Wunsch');
  // Folgetermin buchen: Angebote im ärztlichen Zeitraum.
  res = await c.act('requestFollowUp', {followUpId: 'followup-seed-t1'});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const fuIntake = res.body.extra.intakeId;
  res = await c.act('offerSlots', {intakeId: fuIntake, perDay: 2, limit: 3});
  assert.ok(res.body.extra.offers.length && res.body.extra.offers.every(o => o.date >= '2026-11-30' && o.date <= '2026-12-16'), JSON.stringify(res.body.extra).slice(0, 300));
  res = await c.act('bookFromIntake', {intakeId: fuIntake, slot: {date: res.body.extra.offers[0].date, start: res.body.extra.offers[0].start}, clientToken: clientToken()});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.extra.session, null, 'Sitzung bleibt die des Testkontos');
  assert.equal(res.body.followUps.find(f => f.id === 'followup-seed-t1').status, 'gebucht');

  // Startlink: meldet die offene Person ab und das Testkonto an.
  await pause(10);
  let r = await c.raw('/patient/start/TEST-D?to=vorbereitung');
  assert.deepEqual([r.status, r.headers.get('location')], [303, '/patient/vorbereitung?neu=1']);
  res = await c.state();
  assert.deepEqual([res.body.session.persona, res.body.patient.name, res.body.activePersonId], ['TEST-D', 'Miriam Vogt', 'syn-031']);
  assert.deepEqual(res.body.persons.map(p => [p.id, p.relation, p.active]), [['syn-031', 'selbst', true], ['syn-028', 'kind', false]]);
  assert.deepEqual(res.body.appointments, [], 'eigene Sicht der Mutter ohne Termine');
  // Wechsel zum Kind in einem Schritt; fremde Person nie.
  assert.equal((await c.act('switchPerson', {patientId: 'syn-020'})).status, 403);
  assert.equal((await c.act('switchPerson', {patientId: 'syn-028', mehr: 1})).status, 400);
  res = await c.act('switchPerson', {patientId: 'syn-028'});
  assert.deepEqual([res.status, res.body.extra.activePersonId, res.body.patient.name, res.body.session.ownerId, res.body.appointments.map(a => a.id)], [200, 'syn-028', 'Lena Vogt', 'syn-031', ['appt-prep-7']]);
  res = await c.act('startPreparation', {appointmentId: 'appt-prep-7'});
  assert.deepEqual([res.status, res.body.extra.prep.audience.group], [200, 'kind']);
  res = await c.act('switchPerson', {patientId: 'syn-031'});
  assert.equal(res.body.patient.name, 'Miriam Vogt');
  assert.equal((await app.client().act('switchPerson', {patientId: 'syn-028'})).status, 401);
  // Gast-Startlink beendet nur die Sitzung; unbekanntes Kürzel 404.
  r = await c.raw('/patient/start/gast');
  assert.deepEqual([r.status, r.headers.get('location')], [303, '/patient?neu=1']);
  assert.equal((await c.state()).body.session, null);
  // R12 Prüfschleife 1 (RT1-11): unbekanntes Kürzel führt zur Anmeldung statt auf die Fehlerseite.
  r = await c.raw('/patient/start/TEST-Z');
  assert.deepEqual([r.status, r.headers.get('location')], [303, '/patient?neu=1#/anmelden']);
  // TEST-H (ab 65) und TEST-A haben je einen künftigen Termin außerhalb der Frist.
  for (const id of ['TEST-A', 'TEST-B', 'TEST-C', 'TEST-H']) {
    res = await app.client().login({testAccount: id});
    assert.ok(res.body.appointments.length === 1 && res.body.appointments[0].canCancelDirect && res.body.appointments[0].prep.status === 'keine', id);
  }
  res = await app.client().login({testAccount: 'TEST-G'});
  assert.deepEqual(res.body.appointments.filter(a => a.status === 'booked'), []);

  // Sitzungsablauf (hier 0,24 s): eigene Kennzeichnung und eigener Fehlercode; Eingaben gehen nicht verloren, eine neue Anmeldung genügt.
  const s = app.client();
  await s.login({testAccount: 'TEST-A'});
  await pause(400);
  res = await s.state();
  assert.deepEqual([res.body.session, res.body.sessionExpired], [null, true]);
  res = await s.act('askQuestion', {text: 'Erfundene Frage'});
  assert.deepEqual([res.status, res.body.code], [401, 'SESSION_EXPIRED']);
  assert.equal((await s.act('switchPerson', {patientId: 'syn-022'})).body.code, 'SESSION_EXPIRED');
  await s.login({testAccount: 'TEST-A'});
  assert.equal((await s.act('askQuestion', {text: 'Erfundene Frage'})).status, 200);
});

test('Z6: resetTestRun entfernt Testläufe, beendet Sitzungen, setzt Testkonten zurück, ohne Sicherung; ohne Testmodus gesperrt', async t => {
  const app = await boot(t, 4436);
  const before = await app.practice();
  const seedCounts = {patients: before.patients.length, appointments: before.appointments.length, intakes: before.intakes.length, tasks: before.tasks.length, requests: before.requests.length};
  // Testlauf: Gastbuchung mit Konto und Vorbereitung; Testkonto TEST-B verschiebt, TEST-A sagt ab; TEST-E bucht den Folgetermin; TEST-D bucht für eine weitere Person.
  const g = await guestBooking(app);
  await g.c.act('createAccount', {email: 'lauf@example.invalid', privacyAck: true});
  await g.c.act('startPreparation', {appointmentId: g.appointmentId});
  const b = app.client();
  await b.login({testAccount: 'TEST-B'});
  let res = await b.act('offerSlots', {appointmentId: 'appt-prep-2'});
  res = await b.act('rescheduleAppointment', {appointmentId: 'appt-prep-2', slot: {date: res.body.extra.offers[0].date, start: res.body.extra.offers[0].start}, clientToken: clientToken()});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const a = app.client();
  await a.login({testAccount: 'TEST-A'});
  await a.act('startPreparation', {appointmentId: 'appt-prep-1'});
  assert.equal((await a.act('cancelAppointment', {appointmentId: 'appt-prep-1'})).status, 200);
  const e = app.client();
  await e.login({testAccount: 'TEST-E'});
  res = await e.act('requestFollowUp', {});
  const offers = (await e.act('offerSlots', {intakeId: res.body.extra.intakeId})).body.extra.offers;
  assert.equal((await e.act('bookFromIntake', {intakeId: res.body.extra.intakeId, slot: {date: offers[0].date, start: offers[0].start}, clientToken: clientToken()})).status, 200);
  const d = app.client();
  await d.login({testAccount: 'TEST-D'});
  res = await d.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
  const kidIntake = res.body.extra.intakeId;
  assert.deepEqual(res.body.extra.prefilled.slice(0, 2), ['identity.name', 'identity.birthDate']);
  res = await d.act('updateIntake', {intakeId: kidIntake, patch: {...GUEST, 'identity.bookedFor': 'andere'}});
  // R12 Prüfschleife 2 (RT2-2): Die Angaben der Person entfallen; vorbelegt bleibt nur die buchende Person aus dem Konto.
  assert.deepEqual([res.body.intakes.find(i => i.id === kidIntake).identity.name, res.body.intakes.find(i => i.id === kidIntake).prefilled], [null, ['identity.representative.name', 'identity.representative.relation']], 'Vorbelegung entfällt für eine andere Person');
  assert.deepEqual(res.body.intakes.find(i => i.id === kidIntake).identity.representative, {name: 'Miriam Vogt', relation: 'andere'});
  const kidOffers = (await d.act('offerSlots', {intakeId: kidIntake})).body.extra.offers;
  await d.act('updateIntake', {intakeId: kidIntake, patch: {'identity.name': 'Opa Erfunden', 'identity.birthDate': '1940-01-01', 'identity.representative.name': 'Miriam Vogt', 'identity.representative.relation': 'angehoerig', 'identity.contact.email': 'opa@example.invalid'}});
  res = await d.act('bookFromIntake', {intakeId: kidIntake, slot: {date: kidOffers[0].date, start: kidOffers[0].start}, clientToken: clientToken(), privacyAck: true});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.extra.session, res.body.persons.length, res.body.persons.at(-1).name, res.body.persons.at(-1).relation], [null, 3, 'Opa Erfunden', 'andere']);
  assert.equal((await d.act('switchPerson', {patientId: res.body.extra.personId})).body.appointments.length, 1);

  let st = await app.practice();
  const counts = countTestObjects(st);
  assert.ok(counts.intakes >= 5 && counts.accounts === 1, JSON.stringify(counts));
  // Kursversion: Zurücksetzen über POST /api/patient/demo-reset (ruft resetTestRun auf).
  assert.equal((await app.practice('resetTestRun', {})).status, 400);
  assert.equal((await app.practice('resetTestRun', {confirm: true, mehr: 1})).status, 400);
  res = await app.practice('resetTestRun', {confirm: true});
  assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 400));
  const result = res.body;
  assert.equal(result.sessionsEnded, 5);
  assert.ok(result.removed.patients === 2 && result.removed.appointments === 3 && result.removed.accounts === 1 && result.removed.intakes === 5 && result.removed.messages >= 5, JSON.stringify(result.removed));
  assert.ok(result.run === 2 && result.reseeded === false);
  st = await app.practice();
  assert.deepEqual({patients: st.patients.length, appointments: st.appointments.length, intakes: st.intakes.length, tasks: st.tasks.length, requests: st.requests.length}, seedCounts);
  assert.deepEqual(countTestObjects(st), {intakes: 0, requests: 0, appointments: 0, patients: 0, tasks: 0, uploads: 0, accounts: 0, messages: 0}, 'Null-Anzeige');
  assert.ok(st.settings.testRun.lastResetAt && st.settings.testRun.run === 2);
  for (const [id, key] of [['appt-prep-1', 'status'], ['appt-prep-2', 'date'], ['appt-prep-2', 'start']]) assert.equal(st.appointments.find(x => x.id === id)[key], before.appointments.find(x => x.id === id)[key], `${id}.${key}`);
  assert.ok(st.appointments.every(x => !x.patientChange));
  assert.equal(st.followUps.find(f => f.id === 'followup-seed-t1').status, 'wartet-auf-patient');
  assert.deepEqual(st.patients.find(p => p.id === 'syn-031').dependents, [{patientId: 'syn-028', relation: 'kind'}]);
  assert.deepEqual([st.messages.length, st.accounts.length], [0, 7]);
  assert.ok(!/Erika|Opa Erfunden|lauf@example/.test(JSON.stringify(st)), 'keine Eingaben der Testpersonen mehr im Stand');
  // Keine Sicherungsdatei mit den Eingaben.
  assert.deepEqual((await readdir(app.dir)).filter(f => /before-/.test(f)), []);
  // Alle Sitzungen beendet: Person B sieht nichts von A; alter Code und altes Konto öffnen nichts.
  for (const c of [g.c, a, b, e, d]) { const s2 = await c.state(); assert.deepEqual([s2.body.session, s2.body.appointments, s2.body.messages], [null, [], []]); }
  assert.equal((await app.client().login({code: g.manageCode, birthDate: '1980-02-03'})).status, 401);
  assert.equal((await app.client().act('requestLoginCode', {email: 'lauf@example.invalid'})).body.extra.code, 'NO_ACCOUNT');
  assert.equal((await app.client().login({email: 'lauf@example.invalid', code: '123456'})).status, 401);
  // Danach ist alles wieder spielbar.
  res = await app.client().login({testAccount: 'TEST-A'});
  assert.deepEqual([res.body.appointments[0].status, res.body.appointments[0].prep.status], ['booked', 'keine']);
  await guestBooking(app);
});

test('Ohne Testmodus bleibt alles wie bisher: kein test:true, kein Kürzel, kein resetTestRun, keine Zusätze im Seed; 404-Seite', async t => {
  const app = await boot(t, 4437, {testMode: false});
  const st = await app.practice();
  assert.deepEqual([st.settings.testRun.active, st.settings.testRun.personas, st.patients.length, st.followUps.length, st.accounts.length, st.settings.demoDate], [false, [], 34, 2, 0, '2026-11-09']);
  assert.equal((await app.client().login({testAccount: 'TEST-A'})).status, 409);
  assert.equal((await app.practice('resetTestRun', {confirm: true})).status, 409);
  assert.equal((await app.client().raw('/patient/start/TEST-A')).status, 404);
  const g = await guestBooking(app);
  const after = await app.practice();
  assert.ok(after.appointments.every(a => a.test !== true) && after.intakes.every(i => i.test !== true));
  assert.equal(g.body.settings.portal.testMode, false);
  // Bisherige Demo-Anmeldung bleibt; Portal-Fälle sind über patientId nie erreichbar.
  assert.equal((await app.client().login({patientId: 'syn-020'})).body.session.kind, 'demo');
  assert.equal((await app.client().login({patientId: after.appointments.find(a => a.id === g.appointmentId).patientId})).status, 400);
  // J12-24: unbekannter Pfad – HTML für Browser, JSON sonst; Testleitungsseite erst, wenn es sie gibt.
  let r = await app.client().raw('/patient/irgendwas', {headers: {Accept: 'text/html'}});
  assert.equal(r.status, 404);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.match(await r.text(), /Zur Startseite/);
  r = await app.client().raw('/patient/irgendwas');
  assert.deepEqual([r.status, (await r.json()).code], [404, 'NOT_FOUND']);
});
