// Runde 12, Prüfschleife 2, Fixer G1 über HTTP (docs/API.md „Nachtrag Prüfschleife 2“): Wortlaut nach Warnzeichen in „Mein Bereich“,
// Herkunft übernommener Angaben, „Code erneut zusenden“ ohne Lockcode, „Die Stelle wechselt“ mit Bereich und Seite, Elternbuchung mit Konto,
// LAN nur Patientenseite, eindeutige Sitzungsfehler in den Kurzwegen. Server über createApp (Port 0), feste Uhrzeit, nur erfundene Daten.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {locationLines} from '../src/portal.mjs';

const stub = {provider: 'stub', isAvailable: async () => false};
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function boot(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'gzj-r12-g1-'));
  const {server, store} = await createApp({storePath: join(dir, 'state.json'), ai: stub, testMode: true, testDay: '2026-12-02', clock: '10:00', ...options});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(dir, {recursive: true, force: true}); });
  const base = `http://127.0.0.1:${port}`;
  const client = () => {
    let cookie = '';
    const tokens = [];
    const headers = () => ({'Content-Type': 'application/json', Origin: base, ...(cookie ? {Cookie: cookie} : {}), ...(tokens.length ? {'X-Intake-Token': tokens.join(',')} : {})});
    const take = r => { const set = r.headers.get('set-cookie'); if (set) cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0]; };
    const out = async r => { take(r); return {status: r.status, body: await r.json()}; };
    return {
      get cookie() { return cookie; },
      dropTokens() { tokens.length = 0; },
      state: async () => out(await fetch(`${base}/api/patient/state`, {headers: headers()})),
      act: async (type, payload = {}) => { const res = await out(await fetch(`${base}/api/patient/actions`, {method: 'POST', headers: headers(), body: JSON.stringify({type, payload})})); if (res.body?.extra?.intakeToken) tokens.push(res.body.extra.intakeToken); return res; },
      login: async body => out(await fetch(`${base}/api/patient/session`, {method: 'POST', headers: headers(), body: JSON.stringify(body)})),
      upload: async body => out(await fetch(`${base}/api/patient/upload`, {method: 'POST', headers: headers(), body: JSON.stringify(body)}))
    };
  };
  // Kursversion: keine Praxis-API; der Stand direkt aus dem Store.
  const practice = async () => store.get();
  // Anfrage mit frei gewähltem Host-Kopf (fetch erlaubt keinen eigenen Host): so sieht der Server eine Anfrage über die LAN-Adresse.
  const raw = (path, {host = `127.0.0.1:${port}`, method = 'GET', headers = {}, body = null} = {}) => new Promise((resolve, reject) => {
    const req = http.request({host: '127.0.0.1', port, path, method, headers: {Host: host, ...headers}}, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8')}));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
  return {base, port, client, practice, raw, store};
}

const GUEST = {'concern.urgentSigns': ['keine'], 'concern.region': 'Knie', 'identity.insurance': 'GKV', 'identity.accident': 'nein', 'identity.returning': 'nein'};
let counter = 0;
const clientToken = () => `r12-g1-token-${++counter}-${'x'.repeat(14)}`;
const firstSlot = async (c, intakeId) => { const r = await c.act('offerSlots', {intakeId, perDay: 3, limit: 4}); assert.ok(r.body.extra.offers?.length, JSON.stringify(r.body.extra)); return {date: r.body.extra.offers[0].date, start: r.body.extra.offers[0].start}; };
async function guestBooking(app) {
  const c = app.client();
  let res = await c.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
  const intakeId = res.body.extra.intakeId;
  await c.act('updateIntake', {intakeId, patch: GUEST});
  const slot = await firstSlot(c, intakeId);
  await c.act('updateIntake', {intakeId, patch: {'identity.name': 'Erika Erfunden', 'identity.birthDate': '1980-02-03', 'identity.contact.email': 'erika@example.invalid'}});
  res = await c.act('bookFromIntake', {intakeId, slot, clientToken: clientToken(), privacyAck: true});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return {c, intakeId, appointmentId: res.body.extra.appointmentId, manageCode: res.body.extra.manageCode};
}
const PDF = Buffer.from('%PDF-1.4\n% erfundene Testdatei\n');
const pdfFile = {name: 'muster.pdf', type: 'application/pdf', size: PDF.length, dataBase64: PDF.toString('base64')};

test('RP2-1, RP2-10: „Mein Bereich“ nach einem Warnzeichen wie die Ergebnisseite; Zeilen nach dem Senden ohne „Ja.“ und ohne Dopplung', async t => {
  const app = await boot(t);
  const g = app.client();
  await g.login({testAccount: 'TEST-G'});
  let res = await g.act('reportChange', {text: 'Erfunden: die Stelle ist wärmer.', urgentSigns: ['fieber']});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const flow = res.body.extra.escalation.flow;
  assert.equal(res.body.extra.statusWord, 'bei der Praxis – ersetzt keinen Anruf');
  // Wortlaut nach dem Senden: Schritt ohne „Ja.“, Frage und Antwort getrennt, „sieht Ihre Meldung erst“ nur einmal.
  assert.ok(flow.afterSend.lines.every(line => !/^Ja\./.test(line)), flow.afterSend.lines.join(' | '));
  assert.equal(flow.afterSend.lines.join(' ').match(/sieht Ihre Meldung erst/g)?.length, 1);
  assert.deepEqual(flow.afterSend.todo, {question: 'Muss ich noch etwas tun?', answer: flow.mustDo});
  assert.deepEqual(flow.signs.map(x => x.code), ['fieber']);
  assert.match(flow.signs[0].label, /^Fieber ab 38/);
  // „Mein Bereich → Ihre Anliegen“ sagt dasselbe.
  const area = (await g.state()).body.intakes.find(i => i.id === res.body.extra.intakeId);
  assert.equal(area.statusWord, 'bei der Praxis – ersetzt keinen Anruf');
  assert.equal(area.todo, flow.mustDo);
  assert.match(area.todo, /^Ja\. Bitte lassen Sie das heute noch ärztlich ansehen/);
  assert.doesNotMatch(`${area.statusWord} ${area.todo}`, /schlimmer|dringend an das Team|weitergegeben/i);
  assert.match(area.todoOrigin, /KI-Festlegung R12/);
  // Stufe „sofort“: der Bereich nennt die 112, wie die Ergebnisseite.
  res = await g.act('reportChange', {text: 'Erfunden.', urgentSigns: ['atemnot_brust']});
  const sofort = (await g.state()).body.intakes.find(i => i.id === res.body.extra.intakeId);
  assert.equal(sofort.todo, res.body.extra.escalation.flow.mustDo);
  assert.match(sofort.todo, /112/);
  // Andere Anliegen: kein todoOrigin.
  assert.ok((await g.state()).body.intakes.filter(i => i.status !== 'eskaliert').every(i => i.todoOrigin === null));
});

test('RP2-2: Gast nach der Buchung – übernommen „aus Ihrer Buchung“, nie „aus Ihrer früheren Vorbereitung“', async t => {
  const app = await boot(t);
  const g = await guestBooking(app);
  const res = await g.c.act('startPreparation', {appointmentId: g.appointmentId});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const reused = res.body.extra.prep.reusedFrom;
  assert.deepEqual(reused.fields, ['concern.injuryAny']);
  assert.deepEqual(reused.items.map(i => [i.field, i.source, i.label, i.intakeId]), [['concern.injuryAny', 'buchung', 'kein Unfall', g.intakeId]]);
  assert.deepEqual(reused.sources, ['buchung']);
  assert.deepEqual(reused.notice, {title: 'Aus Ihrer Buchung übernommen', text: 'Kein Unfall. Sie können das unterwegs ändern.'});
  assert.doesNotMatch(JSON.stringify(reused), /früheren Vorbereitung|Schreibhand|handedness/);
});

test('RP2-3: „Code erneut zusenden“ ohne passende Buchung zeigt keinen Code, sondern ehrlich „keine Nachricht“; Antwort gleich', async t => {
  const app = await boot(t);
  const g = await guestBooking(app);
  const c = app.client();
  const version = (await c.state()).body.version;
  const hit = await c.act('resendManageCode', {contact: 'erika@example.invalid', birthDate: '1980-02-03'});
  const miss = await c.act('resendManageCode', {contact: 'erika@falsch.invalid', birthDate: '1980-02-03'});
  const sms = await c.act('resendManageCode', {contact: '0151 0000000', birthDate: '1980-02-03'});
  for (const r of [hit, miss, sms]) assert.deepEqual([r.status, r.body.version, r.body.extra.sent, r.body.extra.reply], [200, version, true, 'Wenn die Angaben zu einer Buchung passen, bekommen Sie gleich eine Nachricht mit Ihrem Buchungscode.']);
  assert.deepEqual([hit.body.extra.simulatedMessage.code, hit.body.extra.simulatedMessage.delivered], [g.manageCode, true]);
  for (const r of [miss, sms]) {
    const m = r.body.extra.simulatedMessage;
    assert.deepEqual([m.code, m.delivered, m.title], [null, false, 'Keine Nachricht an diese Angaben']);
    assert.match(m.text, /keine Buchung.*keine Nachricht/);
    assert.doesNotMatch(m.text, /[A-Z2-9]{4}-[A-Z2-9]{4}/);
  }
  assert.match(sms.body.extra.simulatedMessage.text, /Mobilnummer/);
});

test('RP2-5: „Die Stelle wechselt“ nimmt Bereich und Seite auf; paariger Bereich ohne Seite wird abgelehnt', async t => {
  const app = await boot(t);
  const c = app.client();
  await c.login({testAccount: 'TEST-C'});
  let res = await c.act('startPreparation', {appointmentId: 'appt-prep-3'});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const intakeId = res.body.extra.intakeId;
  res = await c.act('updatePreparation', {intakeId, patch: {'concern.locations': [{id: 's1', precision: 'wechselt', areaKey: 'bein'}]}});
  assert.equal(res.status, 400, 'Seite fehlt');
  assert.match(res.body.error, /Seite des Bereichs nötig/);
  res = await c.act('updatePreparation', {intakeId, patch: {'concern.locations': [{id: 's1', precision: 'wechselt', areaKey: 'bein', side: 'links'}]}});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  let intake = (await app.practice()).intakes.find(i => i.id === intakeId);
  assert.deepEqual(intake.concern.locations.map(l => [l.precision, l.areaKey, l.side]), [['wechselt', 'bein', 'links']]);
  assert.match(locationLines(intake, {forPatient: true})[0], /Ganzes Bein, linke Seite · die Stelle wechselt/);
  // Ohne Bereich bleibt „Die Stelle wechselt“ möglich (Unwissen ist erlaubt).
  res = await c.act('updatePreparation', {intakeId, patch: {'concern.locations': [{id: 's1', precision: 'wechselt'}]}});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  intake = (await app.practice()).intakes.find(i => i.id === intakeId);
  assert.match(locationLines(intake)[0], /Die Stelle wechselt/);
});

test('RT2-2: Elternbuchung mit Konto – Vertretung aus dem Konto vorbelegt, kein 409; Gast weiter mit eigener Angabe', async t => {
  const app = await boot(t);
  const d = app.client();
  let res = await d.login({testAccount: 'TEST-D'});
  const lena = res.body.persons.find(p => p.relation === 'kind');
  // Kind des Kontos (Lena).
  res = await d.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst', personId: lena.id});
  let intakeId = res.body.extra.intakeId;
  assert.ok(res.body.extra.prefilled.includes('identity.representative.name') && res.body.extra.prefilled.includes('identity.representative.relation'));
  let view = (await d.state()).body.intakes.find(i => i.id === intakeId);
  assert.deepEqual(view.identity.representative, {name: 'Miriam Vogt', relation: 'elternteil'});
  assert.equal(view.identity.bookedFor, 'kind');
  await d.act('updateIntake', {intakeId, patch: {...GUEST, 'identity.returning': undefined}});
  await d.act('updateIntake', {intakeId, patch: GUEST});
  let slot = await firstSlot(d, intakeId);
  await d.act('updateIntake', {intakeId, patch: {'identity.contact.email': 'miriam@example.invalid'}});
  res = await d.act('bookFromIntake', {intakeId, slot, clientToken: clientToken(), privacyAck: true, personId: lena.id});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  // Ein weiteres Kind (neue Person): eigene Angaben des Kindes nötig, Vertretung trotzdem aus dem Konto.
  res = await d.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
  intakeId = res.body.extra.intakeId;
  res = await d.act('updateIntake', {intakeId, patch: {...GUEST, 'identity.bookedFor': 'kind'}});
  view = (await d.state()).body.intakes.find(i => i.id === intakeId);
  assert.deepEqual([view.identity.name, view.identity.representative], [null, {name: 'Miriam Vogt', relation: 'elternteil'}]);
  slot = await firstSlot(d, intakeId);
  await d.act('updateIntake', {intakeId, patch: {'identity.name': 'Jonas Vogt', 'identity.birthDate': '2018-04-05', 'identity.contact.email': 'miriam@example.invalid'}});
  res = await d.act('bookFromIntake', {intakeId, slot, clientToken: clientToken(), privacyAck: true, personId: null});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  // Zurück auf „für mich“: keine Vertretung.
  res = await d.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst', personId: lena.id});
  intakeId = res.body.extra.intakeId;
  await d.act('updateIntake', {intakeId, patch: {'identity.bookedFor': 'selbst'}});
  view = (await d.state()).body.intakes.find(i => i.id === intakeId);
  assert.deepEqual([view.identity.name, view.identity.representative?.name ?? null, view.prefilled.some(f => f.startsWith('identity.representative'))], ['Miriam Vogt', null, false]);
  // Gast ohne Sitzung: Vertretung bleibt Pflicht.
  const guest = app.client();
  res = await guest.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
  intakeId = res.body.extra.intakeId;
  await guest.act('updateIntake', {intakeId, patch: {...GUEST, 'identity.bookedFor': 'kind'}});
  slot = await firstSlot(guest, intakeId);
  await guest.act('updateIntake', {intakeId, patch: {'identity.name': 'Kind Erfunden', 'identity.birthDate': '2017-01-01', 'identity.contact.email': 'gast@example.invalid'}});
  res = await guest.act('bookFromIntake', {intakeId, slot, clientToken: clientToken(), privacyAck: true});
  assert.deepEqual([res.status, res.body.code, res.body.details.missing], [409, 'IDENTITY_INCOMPLETE', ['identity.representative.name', 'identity.representative.relation']]);
});

test('RT2-3: nur 127.0.0.1 (fremder Host 403 HOST_FORBIDDEN); Praxis-API gibt es in der Kursversion nicht', async t => {
  const app = await boot(t);
  const res = await app.raw('/patient', {host: `192.168.1.36:${app.port}`});
  assert.deepEqual([res.status, JSON.parse(res.text).code], [403, 'HOST_FORBIDDEN']);
  assert.equal((await app.raw('/api/state')).status, 404);
});

test('RT2-5: Sitzungsende in den Kurzwegen und beim Verschieben als Gast – eindeutiger Code mit Rückweg, nie „kein Termin frei“', async t => {
  const app = await boot(t, {sessionIdleMinutes: 0.004});
  // Gast: Verschieben nach Ablauf.
  const g = await guestBooking(app);
  await wait(400);
  for (const [type, payload] of [['offerSlots', {appointmentId: g.appointmentId}], ['rescheduleAppointment', {appointmentId: g.appointmentId, slot: {date: '2026-12-21', start: '09:00'}}], ['changeAppointment', {appointmentId: g.appointmentId, change: 'verschieben'}]]) {
    const res = await g.c.act(type, payload);
    assert.deepEqual([res.status, res.body.code, res.body.details], [401, 'SESSION_EXPIRED', {session: 'expired', relogin: 'code', inputKept: true}], type);
    assert.match(res.body.error, /Buchungscode und Geburtsdatum/);
    assert.doesNotMatch(JSON.stringify(res.body), /kein anderer Termin|KEIN_TERMIN|noch einmal/i);
  }
  // Ohne jede Sitzung (Cookie schon gelöscht): PATIENT_SESSION, ebenfalls mit details.
  const none = app.client();
  let res = await none.act('offerSlots', {appointmentId: g.appointmentId});
  assert.deepEqual([res.status, res.body.code, res.body.details.session, res.body.details.relogin], [401, 'PATIENT_SESSION', 'missing', null]);
  assert.doesNotMatch(res.body.error, /Demo-Anmeldung/);
  // Testkonto: Unterlagen senden zu einem Termin nach Ablauf.
  const e = app.client();
  await e.login({testAccount: 'TEST-E'});
  const started = await e.act('startIntake', {kind: 'unterlagen'});
  const intakeId = started.body.extra.intakeId;
  assert.equal((await e.upload({intakeId, file: pdfFile})).status, 200);
  await wait(400);
  res = await e.act('sendDocuments', {intakeId, appointmentId: 'appt-16', note: 'erfunden'});
  assert.deepEqual([res.status, res.body.code, res.body.details], [401, 'SESSION_EXPIRED', {session: 'expired', relogin: 'testAccount', inputKept: true}]);
  assert.match(res.body.error, /melden Sie sich erneut an/);
  // Mit Vorgangsschlüssel geht der Upload weiter (die Eingaben bleiben); ohne Schlüssel ebenfalls 401 mit Rückweg.
  assert.equal((await e.upload({intakeId, file: pdfFile})).status, 200);
  e.dropTokens();
  res = await e.upload({intakeId, file: pdfFile});
  assert.deepEqual([res.status, res.body.code, res.body.details?.relogin], [401, 'SESSION_EXPIRED', 'testAccount']);
  res = await e.act('switchPerson', {patientId: 'syn-020'});
  assert.deepEqual([res.status, res.body.code, res.body.details?.session], [401, 'SESSION_EXPIRED', 'expired']);
  // Nach einer Behandlung: mit Konto nach Ablauf ebenfalls SESSION_EXPIRED mit Rückweg.
  const tg = app.client();
  await tg.login({testAccount: 'TEST-G'});
  await wait(400);
  res = await tg.act('reportChange', {text: 'erfunden', urgentSigns: ['keine']});
  assert.deepEqual([res.status, res.body.code, res.body.details?.relogin], [401, 'SESSION_EXPIRED', 'testAccount']);
});
