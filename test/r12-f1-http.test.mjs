// Runde 12, Prüfschleife 1, Fixer F1 über HTTP (docs/API.md „Nachtrag Prüfschleife 1“): Person der Buchung, Terminart nach Vorgeschichte,
// Buchungscode in der Nachricht und „erneut zusenden“, Wortlaut bei Warnzeichen, Angaben aus der Buchung in der Vorbereitung, Testmodus
// (dialable, baseUrl, runKey, GZJ_HOST), Startlinks, Fehlerseite, Sitzungsende, Kurzweg Unterlagen. Server über createApp, feste Uhrzeit.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server.mjs';

const stub = {provider: 'stub', isAvailable: async () => false};

async function boot(t, port, options = {}) {
  const dir = options.dir ?? await mkdtemp(join(tmpdir(), 'gzj-r12-f1-'));
  const {server, store} = await createApp({storePath: join(dir, 'state.json'), ai: stub, testMode: true, testDay: '2026-12-02', clock: '10:00', ...options});
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  const close = async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); };
  t.after(async () => { await close().catch(() => {}); await rm(dir, {recursive: true, force: true}); });
  const base = `http://127.0.0.1:${port}`;
  const client = () => {
    let cookie = '';
    const tokens = [];
    const headers = () => ({'Content-Type': 'application/json', Origin: base, ...(cookie ? {Cookie: cookie} : {}), ...(tokens.length ? {'X-Intake-Token': tokens.join(',')} : {})});
    const take = r => { const set = r.headers.get('set-cookie'); if (set) cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0]; return set; };
    const out = async r => { const set = take(r); return {status: r.status, body: await r.json(), setCookie: set}; };
    return {
      get cookie() { return cookie; },
      state: async () => out(await fetch(`${base}/api/patient/state`, {headers: headers()})),
      act: async (type, payload = {}) => { const res = await out(await fetch(`${base}/api/patient/actions`, {method: 'POST', headers: headers(), body: JSON.stringify({type, payload})})); if (res.body?.extra?.intakeToken) tokens.push(res.body.extra.intakeToken); return res; },
      login: async body => out(await fetch(`${base}/api/patient/session`, {method: 'POST', headers: headers(), body: JSON.stringify(body)})),
      upload: async body => out(await fetch(`${base}/api/patient/upload`, {method: 'POST', headers: headers(), body: JSON.stringify(body)})),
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
  return {base, client, practice, store, dir, close, port};
}

const ANSWERS = {'concern.urgentSigns': ['keine'], 'concern.region': 'Knie', 'identity.insurance': 'GKV', 'identity.accident': 'nein'};
const GUEST = {...ANSWERS, 'identity.returning': 'nein'};
const PERSON = {'identity.name': 'Erika Erfunden', 'identity.birthDate': '1980-02-03', 'identity.contact.email': 'Erika@Example.invalid', 'identity.reminders.wanted': 'ja'};
let tokenCounter = 0;
const clientToken = () => `r12-f1-token-${++tokenCounter}-${'x'.repeat(14)}`;
const firstSlot = async (c, intakeId) => { const r = await c.act('offerSlots', {intakeId, perDay: 3, limit: 4}); assert.ok(r.body.extra.offers.length, JSON.stringify(r.body.extra)); return {slot: {date: r.body.extra.offers[0].date, start: r.body.extra.offers[0].start}, extra: r.body.extra}; };

async function guestBooking(app, person = PERSON, answers = GUEST) {
  const c = app.client();
  let res = await c.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
  const intakeId = res.body.extra.intakeId;
  assert.equal(res.body.extra.person, null, 'Gast: keine Person des Kontos');
  res = await c.act('updateIntake', {intakeId, patch: answers});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const {slot} = await firstSlot(c, intakeId);
  await c.act('updateIntake', {intakeId, patch: person});
  res = await c.act('bookFromIntake', {intakeId, slot, clientToken: clientToken(), privacyAck: true});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return {c, intakeId, appointmentId: res.body.extra.appointmentId, manageCode: res.body.extra.manageCode, slot, body: res.body};
}

test('RP1-1: „Für mich“ bucht für die angemeldete Person, nie für die aktive; die Person wird übergeben und geprüft', async t => {
  const app = await boot(t, 4451);
  const c = app.client();
  let res = await c.login({testAccount: 'TEST-D'});
  assert.equal(res.status, 200);
  const [miriam, lena] = res.body.persons;
  assert.deepEqual([miriam.relation, lena.relation, lena.name], ['selbst', 'kind', 'Lena Vogt']);
  // RP1-4: Termine aller Personen des Kontos, auch wenn Miriam aktiv ist und selbst keinen hat.
  assert.deepEqual([miriam.appointments.length, lena.appointments.length, lena.appointments[0].id, lena.appointments[0].person.name], [0, 1, 'appt-prep-7', 'Lena Vogt']);
  assert.equal(lena.appointments[0].ics, undefined);
  // Wie im Befund: erst Lenas Termin ansehen (aktive Person = Kind), dann „für mich“ buchen.
  res = await c.act('switchPerson', {patientId: lena.id});
  assert.equal(res.body.session.patientId, lena.id);
  res = await c.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
  const intakeId = res.body.extra.intakeId;
  assert.deepEqual(res.body.extra.person, {id: miriam.id, name: 'Miriam Vogt', birthDate: miriam.birthDate, relation: 'selbst'});
  res = await c.act('updateIntake', {intakeId, patch: {...ANSWERS, 'concern.region': 'Schulter'}});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  let view = (await c.state()).body.intakes.find(i => i.id === intakeId);
  // RP1-11: Miriam war nie in der Praxis → erster Termin, drei Fragen vor den Angeboten (ohne „schon bei uns?“).
  assert.deepEqual([view.person.id, view.identity.name, view.identity.bookedFor, view.personHistory.treated, view.suggestedType, view.suggestedTypeLabel], [miriam.id, 'Miriam Vogt', 'selbst', false, 'initial', 'Erster Termin bei uns']);
  assert.ok(view.coreCount >= 3 && !view.missing.some(m => m.field === 'identity.returning'));
  const {slot, extra} = await firstSlot(c, intakeId);
  assert.match(extra.typeSentence, /Erster Termin bei uns, etwa 45 Minuten/);
  await c.act('updateIntake', {intakeId, patch: {'identity.contact.email': 'miriam@example.invalid'}});
  // Ohne Person: abgelehnt (Konto mit mehreren Personen); falsche Person: abgelehnt; nichts gebucht.
  res = await c.act('bookFromIntake', {intakeId, slot, clientToken: clientToken(), privacyAck: true});
  assert.deepEqual([res.status, res.body.code, res.body.details.persons.map(p => p.name)], [409, 'PERSON_REQUIRED', ['Miriam Vogt', 'Lena Vogt']]);
  res = await c.act('bookFromIntake', {intakeId, slot, clientToken: clientToken(), privacyAck: true, personId: lena.id});
  assert.deepEqual([res.status, res.body.code], [409, 'PERSON_MISMATCH']);
  res = await c.act('bookFromIntake', {intakeId, slot, clientToken: clientToken(), privacyAck: true, personId: miriam.id});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.extra.person.id, res.body.extra.person.relation], [miriam.id, 'selbst']);
  const st = await app.practice();
  const booked = st.appointments.find(a => a.id === res.body.extra.appointmentId);
  assert.deepEqual([booked.patientId, booked.type, booked.bookedFor], [miriam.id, 'initial', 'selbst']);
  assert.equal(st.appointments.filter(a => a.patientId === lena.id && a.status === 'booked').length, 1, 'Lena hat weiter nur ihren Termin');
  res = await c.state();
  assert.equal(res.body.persons[0].appointments.length, 1);

  // Ausdrücklich für das Kind: personId beim Start oder nachträglich; fremde Person 403; ohne Sitzung 401.
  res = await c.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst', personId: lena.id});
  assert.deepEqual([res.body.extra.person.id, res.body.extra.person.relation], [lena.id, 'kind']);
  const second = res.body.extra.intakeId;
  view = (await c.state()).body.intakes.find(i => i.id === second);
  assert.deepEqual([view.identity.bookedFor, view.identity.name, view.personHistory.treated], ['kind', 'Lena Vogt', false]);
  res = await c.act('updateIntake', {intakeId: second, patch: {'identity.bookedFor': 'selbst'}});
  assert.equal(res.body.extra.person.id, miriam.id, '„für mich“ = angemeldete Person');
  res = await c.act('updateIntake', {intakeId: second, personId: lena.id});
  assert.deepEqual([res.status, res.body.extra.person.id], [200, lena.id]);
  assert.equal((await c.act('updateIntake', {intakeId: second, personId: 'syn-001'})).body.code, 'NOT_OWNER');
  assert.equal((await c.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst', personId: 'syn-001'})).body.code, 'NOT_OWNER');
  assert.equal((await c.act('startIntake', {kind: 'frage', personId: lena.id})).status, 400);
  assert.equal((await app.client().act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst', personId: lena.id})).body.code, 'PATIENT_SESSION');
  // „für eine andere Person“ ohne personId: neue Person, Vorgang ohne Fall (wie bisher).
  res = await c.act('updateIntake', {intakeId: second, patch: {'identity.bookedFor': 'andere'}});
  assert.equal(res.body.extra.person, null);
  view = (await c.state()).body.intakes.find(i => i.id === second);
  assert.deepEqual([view.identity.name, view.personHistory], [null, null]);
});

test('RP1-11, RT1-4: Terminart nach Vorgeschichte; Termin von TEST-E in der Zukunft, nach Beginn nicht mehr „kommend“', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'gzj-r12-f1-'));
  let app = await boot(t, 4452, {dir});
  let c = app.client();
  let res = await c.login({testAccount: 'TEST-E'});
  const appt = res.body.appointments.find(a => a.id === 'appt-16');
  assert.deepEqual([appt.date, appt.start, appt.started, appt.upcoming, appt.canCancelDirect, appt.person.relation], ['2026-12-02', '15:30', false, true, false, 'selbst']);
  assert.deepEqual(appt.actions, {prepare: false, cancelDirect: false, rescheduleDirect: false, requestChange: true});
  res = await c.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
  const intakeId = res.body.extra.intakeId;
  await c.act('updateIntake', {intakeId, patch: {...ANSWERS, 'concern.region': 'Schulter', 'identity.contact.email': 'marta@example.invalid'}});
  let view = (await c.state()).body.intakes.find(i => i.id === intakeId);
  assert.deepEqual([view.personHistory.treated, view.suggestedType, view.suggestedTypeLabel], [true, 'followup', 'Kontrolltermin']);
  assert.ok(view.personHistory.lastVisitDate < '2026-12-02');
  res = await c.act('updateIntake', {intakeId, patch: {'identity.sameConcern': 'nein'}});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  view = (await c.state()).body.intakes.find(i => i.id === intakeId);
  assert.deepEqual([view.suggestedType, view.suggestedTypeLabel], ['initial', 'Termin zu neuen Beschwerden']);
  const {slot, extra} = await firstSlot(c, intakeId);
  assert.match(extra.typeSentence, /Termin zu neuen Beschwerden, etwa 45 Minuten/);
  assert.ok(extra.groups.every(g => !(g.date >= '2026-12-24' && g.date <= '2027-01-01')));
  res = await c.act('bookFromIntake', {intakeId, slot, clientToken: clientToken(), privacyAck: true, personId: 'syn-020'});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  res = await c.state();
  assert.equal(res.body.appointments.find(a => a.id !== 'appt-16' && a.status === 'booked' && a.date > '2026-12-02').typeLabel, 'Termin zu neuen Beschwerden');
  // Geschlossene Tage bis zum Horizont für die Oberfläche; Buchen an einem Schließtag ist gesperrt.
  assert.ok(res.body.settings.closedDays.some(d => d.date === '2026-12-24' && /Heiligabend/.test(d.reason) && /Dezember/.test(d.dateLabel)));
  res = await c.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
  await c.act('updateIntake', {intakeId: res.body.extra.intakeId, patch: {...ANSWERS, 'concern.region': 'Hüfte', 'identity.contact.email': 'marta@example.invalid'}});
  res = await c.act('bookFromIntake', {intakeId: res.body.extra.intakeId, slot: {date: '2026-12-28', start: '10:00'}, clientToken: clientToken(), privacyAck: true, personId: 'syn-020'});
  assert.deepEqual([res.status, res.body.code], [409, 'BLOCKED_TIME']);
  assert.match(res.body.error, /Praxis geschlossen/);

  // Derselbe Stand um 16:00 Uhr (ohne Zurücksetzen): der Termin hat begonnen.
  await app.close();
  app = await boot(t, 4453, {dir, clock: '16:00'});
  c = app.client();
  res = await c.login({testAccount: 'TEST-E'});
  const late = res.body.appointments.find(a => a.id === 'appt-16');
  assert.deepEqual([late.start, late.started, late.upcoming, late.canCancelDirect, late.canRescheduleDirect], ['15:30', true, false, false, false]);
  assert.deepEqual(late.actions, {prepare: false, cancelDirect: false, rescheduleDirect: false, requestChange: false});
  assert.equal(res.body.persons[0].appointments.some(a => a.id === 'appt-16'), false);
  assert.equal((await c.act('changeAppointment', {appointmentId: 'appt-16', change: 'absagen'})).body.code, 'APPOINTMENT_NOT_UPCOMING');
  // Zurücksetzen legt ihn neu: nächster offener Tag 8:00 Uhr, innerhalb der Frist.
  res = await app.practice('resetTestRun', {confirm: true});
  assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 300));
  res = await app.client().login({testAccount: 'TEST-E'});
  // Die ersten Termine der Testkonten bleiben nach dem Zurücksetzen auf ihren verschobenen Tagen (nicht auf den festen Daten des Demotags).
  const afterReset = await app.practice();
  assert.deepEqual(afterReset.appointments.filter(a => ['appt-prep-1', 'appt-prep-7'].includes(a.id)).map(a => a.date), ['2026-12-07', '2026-12-11'], 'R12 Prüfschleife 2 (RP2-4): 3 bzw. 7 Praxistage nach dem Testtag');
  const moved = res.body.appointments.find(a => a.id === 'appt-16');
  assert.deepEqual([moved.date, moved.start, moved.started, moved.upcoming, moved.canCancelDirect, moved.actions.requestChange, moved.actions.prepare], ['2026-12-03', '08:00', false, true, false, true, true]);
});

test('RP1-6, RP1-10, RP1-17: Code in der Nachricht, erneut zusenden, Angaben aus der Buchung in der Vorbereitung', async t => {
  const app = await boot(t, 4454);
  const g = await guestBooking(app);
  let res = await g.c.state();
  const confirmation = res.body.messages.find(m => m.kind === 'bestaetigung');
  assert.ok(confirmation.text.includes(`Ihr Buchungscode: ${g.manageCode}.`));
  assert.match(confirmation.createdLabel, /^\d{1,2}\. [A-ZÄÖÜa-zäöü]+, \d{1,2}:\d{2} Uhr$/);
  for (const m of res.body.messages.filter(x => x.kind === 'erinnerung_vorschau')) { assert.ok(m.scheduledFor > '2026-12-02T10:00:00', m.scheduledFor); assert.match(m.scheduledLabel, /Uhr$/); }
  const st = await app.practice();
  assert.ok(!JSON.stringify(st.appointments).includes(g.manageCode), 'am Termin liegt nur der Hash des Codes');

  // Code erneut zusenden (simuliert): gleiche Form, gleiche Antwort (reply) und gleiche Version bei Treffer und Nichttreffer.
  // R12 Prüfschleife 2 (RP2-3): ohne Treffer kein Code in der Vorschau, sondern ehrlich „keine Nachricht“ (delivered:false).
  const fresh = app.client();
  const version = (await fresh.state()).body.version;
  const hit = await fresh.act('resendManageCode', {contact: ' erika@example.INVALID ', birthDate: '1980-02-03'});
  const miss = await fresh.act('resendManageCode', {contact: 'erika@example.invalid', birthDate: '1980-02-04'});
  const other = await fresh.act('resendManageCode', {contact: '0151 0000000', birthDate: '1980-02-03'});
  for (const r of [hit, miss, other]) {
    assert.deepEqual([r.status, r.body.extra.sent, r.body.extra.reply, r.body.version, r.body.session], [200, true, hit.body.extra.reply, version, null]);
    assert.deepEqual(Object.keys(r.body.extra.simulatedMessage).sort(), ['channel', 'code', 'delivered', 'kind', 'notice', 'simulated', 'text', 'title', 'to']);
  }
  assert.match(hit.body.extra.simulatedMessage.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.ok(hit.body.extra.simulatedMessage.text.includes(hit.body.extra.simulatedMessage.code));
  assert.equal(hit.body.extra.simulatedMessage.code, g.manageCode);
  assert.deepEqual([hit.body.extra.simulatedMessage.delivered, miss.body.extra.simulatedMessage.delivered, miss.body.extra.simulatedMessage.code], [true, false, null]);
  assert.doesNotMatch(miss.body.extra.simulatedMessage.text, /[A-Z2-9]{4}-[A-Z2-9]{4}/);
  assert.deepEqual([hit.body.extra.simulatedMessage.channel, other.body.extra.simulatedMessage.channel], ['email', 'sms']);
  assert.equal((await fresh.login({code: hit.body.extra.simulatedMessage.code, birthDate: '1980-02-03'})).status, 200);
  for (const bad of [{contact: 'x', birthDate: '1980-02-03'}, {contact: 'erika@example.invalid', birthDate: '3.2.1980'}, {contact: 'erika@example.invalid'}, {contact: 'erika@example.invalid', birthDate: '1980-02-03', mehr: 1}]) {
    assert.equal((await fresh.act('resendManageCode', bad)).status, 400, JSON.stringify(bad));
  }
  // Bestandsakten sind so nie erreichbar (Testkonto mit Seed-Adresse und richtigem Geburtsdatum → Code, der nie passt).
  const seedTry = await app.client().act('resendManageCode', {contact: 'test-a@test.invalid', birthDate: st.patients.find(p => p.id === 'syn-022').birthDate});
  assert.equal(seedTry.body.version, version);

  // Vorbereitung: Unfall aus der Buchung vorbelegt, Warnzeichen nur als Angabe (nie übernommen).
  res = await g.c.act('startPreparation', {appointmentId: g.appointmentId});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const prepId = res.body.extra.intakeId;
  const fb = res.body.extra.prep.fromBooking;
  assert.deepEqual([fb.intakeId, fb.sameDay, fb.testAck], [g.intakeId, true, true]);
  assert.deepEqual([fb.urgentSigns.value, fb.urgentSigns.none], [['keine'], true]);
  assert.deepEqual(fb.injury, {accident: 'nein', injuryAny: 'nein', label: 'kein Unfall'});
  const prep = (await g.c.state()).body.intakes.find(i => i.id === prepId);
  assert.equal(prep.concern.injuryAny, 'nein');
  assert.equal(prep.concern.urgentSigns, null, 'Warnzeichen betreffen heute und werden neu bestätigt');
  assert.ok(prep.prep.reusedFrom.fields.includes('concern.injuryAny'));
  // Testkonto ohne Buchung über die Seite: nichts zu übernehmen.
  const a = app.client();
  await a.login({testAccount: 'TEST-A'});
  res = await a.act('startPreparation', {appointmentId: 'appt-prep-1'});
  assert.equal(res.body.extra.prep.fromBooking, null);
});

test('RP1-3, RP1-23: ein Wortlaut rund um das Senden bei Warnzeichen, als KI-Festlegung gekennzeichnet', async t => {
  const app = await boot(t, 4455);
  const c = app.client();
  let res = await c.state();
  const signs = res.body.settings.portalRules.urgentSigns.options.map(o => o.value);
  res = await c.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
  const intakeId = res.body.extra.intakeId;
  let seen = [];
  for (const sign of signs) {
    res = await c.act('updateIntake', {intakeId, patch: {'concern.urgentSigns': [sign]}});
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const flow = res.body.extra.escalation?.flow;
    if (!flow) continue;
    seen.push(res.body.extra.escalation.unified.level);
    assert.deepEqual([flow.sent, flow.anonymous], [false, true]);
    assert.equal(flow.beforeNext, 'Auf der nächsten Seite steht, was Sie jetzt tun.');
    assert.equal(flow.sendLabel, 'Zusätzlich an die Praxis senden (ersetzt keinen Anruf)');
    assert.match(flow.origin, /KI-Festlegung R12/);
    assert.match(flow.afterSend.title, /ohne Namen/);
    // Kein Widerspruch: weder ein Versprechen der Weitergabe vor dem Senden noch „wenn es schlimmer wird“ nach „heute noch“.
    const all = [flow.beforeNext, flow.sendLabel, flow.sendNote, flow.afterSend.title, ...flow.afterSend.lines, flow.mustDo].join(' ');
    assert.doesNotMatch(all, /geben wir|weitergegeben|wenn es schlimmer wird|trotzdem/i, sign);
    assert.match(flow.mustDo, res.body.extra.escalation.unified.level === 'heute' ? /^Ja\. .*heute noch/ : /^Ja\. .*112/, sign);
    // R12 Prüfschleife 2 (RP2-10): Zeilen ohne „Ja.“; Frage und Antwort getrennt in afterSend.todo.
    assert.ok(flow.afterSend.lines.includes(flow.step) && flow.mustDo === `Ja. ${flow.step}` && flow.afterSend.todo.answer === flow.mustDo);
  }
  assert.ok(seen.includes('sofort') && seen.includes('heute'), seen.join());
  let view = (await c.state()).body.intakes.find(i => i.id === intakeId);
  assert.doesNotMatch(view.afterSubmit, /Wir geben/);
  res = await c.act('submitIntake', {intakeId});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.extra.status, res.body.extra.escalation.flow.sent, res.body.extra.escalation.flow.anonymous], ['eskaliert', true, true]);
  assert.match(res.body.extra.afterSubmit, /Ihre Angaben sind als dringend bei der Praxis.*ersetzt keinen Anruf/);
  // Mit Namen ist die Meldung nicht anonym (Testkonto, „Nach einer Behandlung geht es mir schlechter“).
  const g = app.client();
  await g.login({testAccount: 'TEST-G'});
  res = await g.act('reportChange', {text: 'erfunden', urgentSigns: [signs[0]]});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.extra.escalation.flow.sent, res.body.extra.escalation.flow.anonymous, res.body.extra.escalation.flow.afterSend.title], [true, false, 'Ihre Meldung ist bei der Praxis.']);
});

test('RP1-2, RT1-1, RT1-3, RT1-5, RT1-11: Testmodus – nicht wählbar, Adresse, Testlauf-Kennung, Startlinks, Fehlerseite', async t => {
  const app = await boot(t, 4456);
  const c = app.client();
  let res = await c.state();
  const run = res.body.settings.testRun;
  assert.deepEqual([run.dialable, run.baseUrl, run.lan, run.lanWarning, run.run], [false, 'http://127.0.0.1:4456', false, null, 1]);
  assert.match(run.runKey, /^\d{14}[0-9a-f]{6}-1$/);
  let poll = await (await fetch(`${app.base}/api/patient/run`)).json();
  assert.deepEqual(poll, {testMode: true, run: 1, runKey: run.runKey, lastResetAt: null});

  // Host-Prüfung: nur 127.0.0.1 bzw. localhost mit dem eigenen Port; jede andere Adresse wird abgelehnt.
  const viaHost = host => new Promise((resolve, reject) => { const req = http.request({host: '127.0.0.1', port: app.port, path: '/api/patient/run', headers: {Host: host}}, r => { r.resume(); r.on('end', () => resolve(r.statusCode)); }); req.on('error', reject); req.end(); });
  assert.deepEqual([await viaHost('127.0.0.1:4456'), await viaHost('localhost:4456'), await viaHost('192.168.77.7:4456'), await viaHost('example.org')], [200, 200, 403, 403]);

  // Startlinks: ?neu=1 (Oberfläche leert den Fensterspeicher), Karte F in drei Schreibweisen, unbekanntes Kürzel zur Anmeldung.
  await c.login({testAccount: 'TEST-A'});
  for (const key of ['gast', 'F', 'TEST-F', 'test-f']) {
    const r = await c.raw(`/patient/start/${key}`);
    assert.deepEqual([r.status, r.headers.get('location')], [303, '/patient?neu=1'], key);
  }
  assert.equal((await c.state()).body.session, null);
  let r = await c.raw('/patient/start/TEST-B?to=vorbereitung');
  assert.deepEqual([r.status, r.headers.get('location')], [303, '/patient/vorbereitung?neu=1']);
  assert.equal((await c.state()).body.patient.name, 'Paul Reimann');
  r = await c.raw('/patient/start/TEST-Z');
  assert.deepEqual([r.status, r.headers.get('location')], [303, '/patient?neu=1#/anmelden']);
  assert.equal((await c.state()).body.session, null, 'auch ein unbekanntes Kürzel meldet die offene Person ab');
  assert.equal((await c.raw('/patient?neu=1')).status, 200);

  // Fehlerseite im Gestaltungssystem mit Testband; Seiten tragen den Testmodus im ersten Byte.
  r = await c.raw('/patient/gibt-es-nicht', {headers: {Accept: 'text/html'}});
  const html = await r.text();
  assert.equal(r.status, 404);
  assert.match(html, /data-test-mode="1"/);
  assert.match(html, /href="\/patient\/tokens\.css"/);
  assert.match(html, /href="\/patient\/patient\.css"/);
  assert.match(html, /name="color-scheme" content="light dark"/);
  assert.match(html, /class="gz-testband[^"]*"[^>]*>\s*<p>Testumgebung – bitte erfundene Daten/);
  assert.doesNotMatch(html, /\(Demo\)/);
  for (const page of ['/patient', '/patient/vorbereitung']) assert.match(await (await c.raw(page)).text(), /<html data-test-mode="1"/, page);

  // Neuer Testlauf: Kennung ändert sich; ein offenes Fenster mit altem Cookie erfährt „Sitzung beendet“, das Cookie wird gelöscht.
  await c.login({testAccount: 'TEST-A'});
  const reset = await app.practice('resetTestRun', {confirm: true});
  assert.equal(reset.status, 200);
  assert.deepEqual([reset.body.removed.backups, reset.body.removed.orphanUploads], [0, 0]);
  poll = await (await fetch(`${app.base}/api/patient/run`)).json();
  assert.deepEqual([poll.run, poll.runKey === run.runKey, poll.runKey, Boolean(poll.lastResetAt)], [2, false, reset.body.runKey, true]);
  assert.ok(c.cookie);
  const act = await c.act('startPreparation', {appointmentId: 'appt-prep-1'});
  assert.deepEqual([act.status, act.body.code], [401, 'SESSION_EXPIRED']);
  res = await c.state();
  assert.deepEqual([res.body.session, res.body.sessionExpired], [null, true]);
  assert.match(res.setCookie, /Max-Age=0/);
  assert.equal(c.cookie, '');
  assert.equal((await c.state()).body.sessionExpired, false);
});

test('RT1-7: Sitzungsablauf in der Vorbereitung eines Gastes → 401 SESSION_EXPIRED (nicht 403), auch beim Upload', async t => {
  const app = await boot(t, 4457, {sessionIdleMinutes: 0.005});
  const g = await guestBooking(app);
  let res = await g.c.act('startPreparation', {appointmentId: g.appointmentId});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const prepId = res.body.extra.intakeId;
  await new Promise(resolve => setTimeout(resolve, 450));
  res = await g.c.act('updatePreparation', {intakeId: prepId, patch: {'concern.urgentSigns': ['keine']}});
  assert.deepEqual([res.status, res.body.code], [401, 'SESSION_EXPIRED']);
  assert.match(res.body.error, /Sitzung ist abgelaufen/);
  res = await g.c.act('confirmPreparation', {intakeId: prepId});
  assert.deepEqual([res.status, res.body.code], [401, 'SESSION_EXPIRED']);
  const pdf = Buffer.from('%PDF-1.4 erfunden');
  res = await g.c.upload({intakeId: prepId, file: {name: 'x.pdf', type: 'application/pdf', size: pdf.length, dataBase64: pdf.toString('base64')}});
  assert.deepEqual([res.status, res.body.code], [401, 'SESSION_EXPIRED']);
  // Nach erneutem Öffnen mit dem Buchungscode geht es weiter; die Antworten sind erhalten.
  assert.equal((await g.c.login({code: g.manageCode, birthDate: '1980-02-03'})).status, 200);
  res = await g.c.act('updatePreparation', {intakeId: prepId, patch: {'concern.urgentSigns': ['keine']}});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  // Echter Fremdzugriff mit gültiger Sitzung bleibt 403.
  const a = app.client();
  await a.login({testAccount: 'TEST-A'});
  res = await a.act('updatePreparation', {intakeId: prepId, patch: {'concern.urgentSigns': ['keine']}});
  assert.deepEqual([res.status, res.body.code], [403, 'NOT_OWNER']);
});

test('RP1-8: Kurzweg „Unterlagen senden“ ohne Pflichtfragen; Musterdatei aus docs/testlauf', async t => {
  const app = await boot(t, 4458);
  const c = app.client();
  await c.login({testAccount: 'TEST-E'});
  let res = await c.act('startIntake', {kind: 'unterlagen'});
  const intakeId = res.body.extra.intakeId;
  res = await c.act('sendDocuments', {intakeId});
  assert.deepEqual([res.status, res.body.code], [409, 'INTAKE_INCOMPLETE']);
  const pdf = await readFile(new URL('../docs/testlauf/Muster-MRT-Bericht.pdf', import.meta.url));
  assert.ok(pdf.subarray(0, 5).toString() === '%PDF-' && pdf.length < 100_000);
  assert.ok(pdf.toString('latin1').includes('Muster') && pdf.toString('latin1').includes('erfunden'));
  res = await c.upload({intakeId, file: {name: 'Muster-MRT-Bericht.pdf', type: 'application/pdf', size: pdf.length, dataBase64: pdf.toString('base64')}});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  res = await c.act('sendDocuments', {intakeId, appointmentId: 'appt-16', note: 'Bericht vom MRT (erfunden)'});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual([res.body.extra.status, res.body.extra.afterSubmit], ['eingereicht', 'Ihre Unterlage ist bei der Praxis. Das Team sieht sie vor Ihrem Termin an.']);
  const view = res.body.intakes.find(i => i.id === intakeId);
  assert.deepEqual([view.afterSubmit, view.relatedAppointmentId, view.uploads.length], [res.body.extra.afterSubmit, 'appt-16', 1]);
  assert.match(view.submittedLabel, /Uhr$/);
  assert.equal((await c.act('sendDocuments', {intakeId})).body.extra.repeated, true);
  const st = await app.practice();
  assert.ok(st.tasks.some(x => x.intakeId === intakeId && x.status !== 'done'), 'Aufgabe für das Team');
  // Nur für die Art „unterlagen“.
  res = await c.act('startIntake', {kind: 'frage'});
  assert.equal((await c.act('sendDocuments', {intakeId: res.body.extra.intakeId})).body.code, 'INVALID_ACTION');
});

test('Ohne Testmodus unverändert: wählbar, keine Startlinks, Anmeldecode ohne Auskunft, GZJ_HOST wirkungslos', async t => {
  const app = await boot(t, 4459, {testMode: false, testDay: 'fixed', lanHost: '192.168.77.7'});
  const c = app.client();
  const res = await c.state();
  assert.deepEqual([res.body.settings.testRun.active, res.body.settings.testRun.dialable, res.body.settings.testRun.baseUrl, res.body.settings.testRun.lan], [false, true, 'http://127.0.0.1:4459', false]);
  assert.equal((await c.raw('/patient/start/TEST-F')).status, 404);
  const html = await (await c.raw('/patient/gibt-es-nicht', {headers: {Accept: 'text/html'}})).text();
  assert.doesNotMatch(html, /data-test-mode|gz-testband/);
  assert.doesNotMatch(await (await c.raw('/patient')).text(), /data-test-mode/);
  const unknown = (await c.act('requestLoginCode', {email: 'niemand@example.invalid'})).body.extra;
  assert.equal(unknown.sent, true);
  assert.match(unknown.simulatedMessage.code, /^\d{6}$/);
  assert.deepEqual(await (await fetch(`${app.base}/api/patient/run`)).json(), {testMode: false, run: 1, runKey: res.body.settings.testRun.runKey, lastResetAt: null});
});
