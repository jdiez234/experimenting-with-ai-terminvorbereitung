// Kursversion: nur Patientenseite, immer Testmodus, kein Modellaufruf, Umleitung, gesperrte Praxisrouten, Testperson TEST-A,
// „Demo zurücksetzen“ (Endpunkt und npm run reset) und der mitlaufende Testtag. Server über createApp auf Port 0, nur erfundene Daten.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {execFile} from 'node:child_process';
import {mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {createApp, patientAssetUrls, HOST, PORT, NO_AI, COURSE_PERSONA, NOT_IN_COURSE} from '../server.mjs';
import {createSeed, resolveSeedDay, isOpenDay, TEST_ACCOUNT_FIRST_APPOINTMENTS} from '../src/seed.mjs';
import {closedReason} from '../src/scheduling.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const run = promisify(execFile);

async function boot(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'kurs-'));
  const {server, store} = await createApp({storePath: join(dir, 'state.json'), testDay: '2026-12-21', clock: '10:00', ...options});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(dir, {recursive: true, force: true}); });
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
      reset: async (body = {confirm: true}, extra = {}) => out(await fetch(`${base}/api/patient/demo-reset`, {method: 'POST', headers: {...headers(), ...extra}, body: JSON.stringify(body)})),
      raw: async (path, init = {}) => { const r = await fetch(base + path, {redirect: 'manual', ...init, headers: {...(cookie ? {Cookie: cookie} : {}), ...(init.headers ?? {})}}); take(r); return r; }
    };
  };
  return {base, port, dir, store, client};
}

// Gast bucht „Termin zuerst“ mit erfundenen Angaben.
async function guestBooking(c) {
  let res = await c.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
  const intakeId = res.body.extra.intakeId;
  await c.act('updateIntake', {intakeId, patch: {'concern.urgentSigns': ['keine'], 'concern.region': 'Knie', 'identity.returning': 'nein', 'identity.insurance': 'GKV', 'identity.accident': 'nein'}});
  const offers = (await c.act('offerSlots', {intakeId, perDay: 3, limit: 4})).body.extra.offers;
  assert.ok(offers.length > 0);
  await c.act('updateIntake', {intakeId, patch: {'identity.name': 'Gast Erfunden', 'identity.birthDate': '1979-04-05', 'identity.contact.mobile': '0000 111 222'}});
  res = await c.act('bookFromIntake', {intakeId, slot: {date: offers[0].date, start: offers[0].start}, clientToken: `kurs-gast-${Date.now()}-xxxxxxxxxxxx`, privacyAck: true});
  assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 300));
  return {intakeId, appointmentId: res.body.extra.appointmentId};
}

test('Kursmodus: nur 127.0.0.1, Port 4350 (über PORT änderbar), immer Testmodus, kein Modell', async t => {
  assert.equal(HOST, '127.0.0.1');
  assert.equal(PORT, /^\d{2,5}$/.test(process.env.PORT ?? '') ? Number(process.env.PORT) : 4350);
  const source = await readFile(join(root, 'server.mjs'), 'utf8');
  assert.match(source, /server\.listen\(PORT, HOST,/);
  assert.doesNotMatch(source, /GZJ_HOST|listenLan|networkInterfaces/, 'kein zweiter Lauscher im Netz');
  assert.equal(await NO_AI.isAvailable(), false);
  const app = await boot(t);
  const st = (await app.client().state()).body;
  assert.equal(st.settings.testRun.active, true);
  assert.equal(st.settings.portal.testMode, true);
  assert.equal(st.settings.ai.available, false, 'kein Modellaufruf möglich');
  assert.equal(st.settings.testRun.notice, 'Testumgebung – bitte erfundene Daten, keine echten Gesundheitsdaten.');
  // Das Testband steht schon im ersten Byte der Seiten.
  for (const page of ['/patient', '/patient/vorbereitung']) assert.match(await (await app.client().raw(page)).text(), /<html data-test-mode="1"/, page);
});

test('Umleitung: / führt auf /patient', async t => {
  const app = await boot(t);
  const r = await app.client().raw('/');
  assert.deepEqual([r.status, r.headers.get('location')], [303, '/patient']);
});

test('Gesperrt: Praxisseite, /api/state, /api/actions, /api/session, Wandbildschirm, Testleitung und Quellmodule der Praxis', async t => {
  const app = await boot(t);
  const c = app.client();
  for (const path of ['/api/state', '/api/wall', '/wandbildschirm', '/patient/testleitung', '/index.html', '/app.mjs', '/style.css', '/src/ai.mjs', '/src/seed.mjs', '/src/store.mjs', '/src/billing.mjs', '/src/record.mjs', '/server.mjs', '/package.json', '/.runtime/state.json']) {
    const r = await c.raw(path);
    assert.equal(r.status, 404, path);
    if (path !== '/patient/testleitung') assert.equal((await r.json()).code, 'NOT_IN_COURSE', path);
  }
  for (const [path, body] of [['/api/actions', {type: 'resetTestRun', payload: {confirm: true}, expectedVersion: 1}], ['/api/session', {userId: 'mfa-1'}]]) {
    const r = await c.raw(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    assert.deepEqual([r.status, (await r.json()).error], [404, NOT_IN_COURSE], path);
  }
  // Mit Browser-Kopf eine freundliche Seite mit Testband und Weg zur Startseite.
  const html = await c.raw('/api/state', {headers: {Accept: 'text/html'}});
  assert.equal(html.status, 404);
  assert.match(await html.text(), /href="\/patient"/);
});

test('Erlaubt: alles, was die Patientenseite lädt, ist vorhanden; nichts aus der Praxis', async t => {
  const app = await boot(t);
  const urls = await patientAssetUrls();
  assert.ok(urls.has('/ui.mjs') && urls.has('/logo.png') && urls.has('/lato-700.woff2') && urls.has('/src/portal.mjs') && urls.has('/src/prep-paths.mjs'));
  for (const url of urls) assert.equal((await app.client().raw(url)).status, 200, url);
  for (const name of await readdir(join(root, 'public-patient'))) assert.equal((await app.client().raw(`/patient/${name.replace(/\.html$/, '')}`.replace('/patient/index', '/patient'))).status, 200, name);
  assert.deepEqual((await readdir(join(root, 'public'))).sort(), ['lato-700.woff2', 'lato-regular.woff2', 'logo.png', 'ui.mjs'], 'aus public/ nur, was die Patientenseite lädt');
});

test('Testperson TEST-A (Ilka Brandt): auf der Startseite genannt, Startlink meldet mit einem Klick an, Termin unvorbereitet in der Zukunft', async t => {
  const app = await boot(t);
  const c = app.client();
  const course = (await c.state()).body.settings.testRun.course;
  assert.equal(COURSE_PERSONA, 'TEST-A');
  assert.deepEqual([course.active, course.persona.id, course.persona.name, course.persona.startPath, course.resetPath], [true, 'TEST-A', 'Ilka Brandt', '/patient/start/TEST-A', '/api/patient/demo-reset']);
  assert.equal(course.persona.appointment.date, '2027-01-04', 'Testtag Mo 21.12. + 3 offene Praxistage (22., 23., dann nach der Schließung 4.1.)');
  assert.equal(course.persona.appointment.label, 'Montag, 4. Januar 2027, 9:00 Uhr');
  const r = await c.raw('/patient/start/TEST-A');
  assert.deepEqual([r.status, r.headers.get('location')], [303, '/patient?neu=1']);
  const st = (await c.state()).body;
  assert.deepEqual([st.session.persona, st.patient.name], ['TEST-A', 'Ilka Brandt']);
  const appt = st.appointments.find(a => a.id === 'appt-prep-1');
  assert.deepEqual([appt.status, appt.prep.status, appt.prep.canStart], ['booked', 'keine', true]);
  // Der Gastweg bleibt offen.
  await c.raw('/patient/start/gast');
  assert.equal((await c.state()).body.session, null);
  await guestBooking(app.client());
});

test('Demo zurücksetzen: POST /api/patient/demo-reset ruft resetTestRun auf, beendet alle Sitzungen, Testperson wieder unvorbereitet', async t => {
  const app = await boot(t);
  const a = app.client();
  await a.raw('/patient/start/TEST-A');
  let res = await a.act('startPreparation', {appointmentId: 'appt-prep-1'});
  assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 300));
  assert.equal((await a.state()).body.appointments.find(x => x.id === 'appt-prep-1').prep.status, 'begonnen');
  const g = app.client();
  const booked = await guestBooking(g);
  const before = app.store.get().settings.testRun.run;

  // Schutz: nur POST, nur mit Bestätigung, nur vom eigenen Ursprung und Host.
  assert.equal((await a.raw('/api/patient/demo-reset')).status, 405);
  assert.equal((await a.reset({})).status, 400);
  assert.equal((await a.reset({confirm: true, mehr: 1})).status, 400);
  assert.equal((await a.reset({confirm: 'ja'})).status, 400);
  assert.equal((await a.reset({confirm: true}, {Origin: 'http://example.invalid'})).status, 403);
  assert.equal((await a.reset({confirm: true}, {'Sec-Fetch-Site': 'cross-site'})).status, 403);
  const forged = await new Promise((resolve, reject) => {
    const req = http.request({host: '127.0.0.1', port: app.port, method: 'POST', path: '/api/patient/demo-reset', headers: {Host: 'example.invalid', 'Content-Type': 'application/json'}}, r => { r.resume(); r.on('end', () => resolve(r.statusCode)); });
    req.on('error', reject); req.end('{"confirm":true}');
  });
  assert.equal(forged, 403);
  assert.ok(app.store.get().intakes.some(i => i.id === booked.intakeId), 'abgelehnte Versuche ändern nichts');

  res = await a.reset();
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.match(res.setCookie, /Max-Age=0/);
  assert.deepEqual([res.body.ok, res.body.run, res.body.sessionsEnded, res.body.reseeded], [true, before + 1, 2, false]);
  assert.ok(res.body.removed.intakes >= 1 && res.body.removed.appointments === 1 && res.body.removed.patients === 1, JSON.stringify(res.body.removed));
  assert.ok(!app.store.get().intakes.some(i => i.id === booked.intakeId) && !app.store.get().appointments.some(x => x.id === booked.appointmentId));
  assert.doesNotMatch(JSON.stringify(app.store.get()), /Gast Erfunden|0000 111 222/, 'keine Eingaben mehr im Stand');
  // Beide Fenster sind abgemeldet; die Kennung des Testlaufs hat sich geändert (offene Fenster laden neu).
  assert.equal((await g.state()).body.session, null);
  assert.equal((await (await fetch(`${app.base}/api/patient/run`)).json()).run, before + 1);
  // Frisch: Testperson wieder unvorbereitet, alles erneut spielbar.
  const again = app.client();
  await again.raw('/patient/start/TEST-A');
  const appt = (await again.state()).body.appointments.find(x => x.id === 'appt-prep-1');
  assert.deepEqual([appt.status, appt.prep.status], ['booked', 'keine']);
  assert.equal((await again.act('startPreparation', {appointmentId: 'appt-prep-1'})).status, 200);
});

test('Testtag am 19.12.2026 (Samstag): Montag 21.12. ist Testtag; Termine der Testkonten liegen danach und nie in der Weihnachtsschließung', () => {
  const day = resolveSeedDay('real', new Date('2026-12-19T10:00:00+01:00'), true);
  assert.equal(day, '2026-12-21');
  // Heiligabend bis Neujahr geschlossen: der Testtag springt darüber.
  assert.equal(resolveSeedDay('real', new Date('2026-12-24T10:00:00+01:00'), true), '2027-01-04');
  for (const d of ['2026-12-24', '2026-12-28', '2026-12-31', '2027-01-01']) assert.ok(closedReason(d), d);
  const seed = createSeed({testMode: true, demoDate: day, now: 600});
  const want = {'appt-prep-1': '2027-01-04', 'appt-prep-2': '2027-01-05', 'appt-test-h': '2027-01-06', 'appt-prep-3': '2027-01-07', 'appt-prep-7': '2027-01-08'};
  for (const plan of TEST_ACCOUNT_FIRST_APPOINTMENTS) {
    const a = seed.appointments.find(x => x.id === plan.id);
    assert.equal(a.date, want[plan.id], plan.id);
    assert.ok(a.date > day && isOpenDay(a.date), plan.id);
  }
  for (const a of seed.appointments.filter(x => x.status === 'booked')) assert.ok(isOpenDay(a.date) && a.date >= day, `${a.id} ${a.date}`);
});

test('Testtag läuft mit: Neustart oder Zurücksetzen an einem neuen Tag baut den Stand für den neuen Testtag auf', async t => {
  const app = await boot(t);
  assert.equal(app.store.get().settings.demoDate, '2026-12-21');
  const run = app.store.get().settings.testRun.run;
  assert.equal(await app.store.reseedIfDayChanged(), false, 'gleicher Tag: nichts zu tun');
  assert.equal(await app.store.reseedIfDayChanged({demoDate: '2027-01-11'}), true);
  const st = app.store.get();
  assert.equal(st.settings.demoDate, '2027-01-11');
  assert.equal(st.settings.testRun.run, run, 'Kennung des Testlaufs bleibt (der Reset erhöht sie)');
  assert.ok(st.appointments.find(a => a.id === 'appt-prep-1').date > '2027-01-11');
});

test('npm run reset: ohne Server wird der Datenstand gelöscht, mit Server über den Endpunkt zurückgesetzt', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'kurs-reset-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const state = join(dir, 'state.json');
  for (const name of ['state.json', 'state.demo.json', 'state.workspace.json', 'fremd.txt']) await writeFile(join(dir, name), '{}');
  // Ein Port, auf dem sicher niemand lauscht: kurz öffnen und wieder schließen.
  const probe = http.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const free = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  let out = await run(process.execPath, [join(root, 'scripts/reset.mjs')], {env: {...process.env, PORT: String(free), GZJ_STATE: state}});
  assert.match(out.stdout, /Datenstand gelöscht/);
  assert.deepEqual((await readdir(dir)).sort(), ['fremd.txt'], 'nur die Dateien des Stands');

  const app = await boot(t);
  const c = app.client();
  await c.raw('/patient/start/TEST-A');
  await c.act('startPreparation', {appointmentId: 'appt-prep-1'});
  const before = app.store.get().settings.testRun.run;
  out = await run(process.execPath, [join(root, 'scripts/reset.mjs')], {env: {...process.env, PORT: String(app.port), GZJ_STATE: state}});
  assert.match(out.stdout, /Demo zurückgesetzt \(laufender Server/);
  assert.equal(app.store.get().settings.testRun.run, before + 1);
  assert.equal((await c.state()).body.session, null);
});

test('Browser: „Demo zurücksetzen“ im Fuß beider Seiten, Testperson-Kasten nur ohne Anmeldung, Fensterspeicher wird geleert', async () => {
  const read = p => readFile(join(root, p), 'utf8');
  const [app, prep, course, api] = await Promise.all(['public-patient/app.mjs', 'public-patient/prep.mjs', 'public-patient/course.mjs', 'public-patient/api.mjs'].map(read));
  assert.match(app, /demoResetLink\(t\)\);/);
  assert.match(prep, /demoResetLink\(s\.testRun\)\);/);
  assert.match(app, /S\.session \? null : coursePersonaBox\(testRun\(\)/);
  assert.match(course, /label: 'Demo zurücksetzen'/);
  assert.match(course, /'Als Testperson anmelden'/);
  assert.match(course, /sessionStorage\.clear\(\)/);
  assert.match(api, /request\('POST', '\/api\/patient\/demo-reset', \{confirm: true\}\)/);
});
