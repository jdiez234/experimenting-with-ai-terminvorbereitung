// Statische Demo (GitHub Pages): Patienten-API im Browser (static-demo/backend.mjs) mit simuliertem localStorage, Ersatz für node:crypto,
// Adressen im Unterordner (public-patient/paths.mjs), Build (scripts/build-pages.mjs) und der reine Dateiserver (scripts/serve-pages.mjs).
// Nur erfundene Daten, kein Netz außer 127.0.0.1 (Dateiserver und Kursserver auf Port 0).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash, randomBytes as nodeRandomBytes} from 'node:crypto';
import {mkdtemp, readFile, readdir, rm, stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, posix} from 'node:path';
import {fileURLToPath} from 'node:url';
import * as shim from '../static-demo/node-shims/crypto.mjs';
import {createBackend, MemoryStorage, STORAGE_KEYS, STORAGE_PREFIX, COURSE_PERSONA, COURSE_PERSONA_APPOINTMENT, STATIC_PRIVACY_TEXT} from '../static-demo/backend.mjs';
import {pageUrl} from '../public-patient/paths.mjs';
import {buildPages, IMPORT_MAP, transformPage} from '../scripts/build-pages.mjs';
import {createPagesServer} from '../scripts/serve-pages.mjs';
import {createApp, COURSE_PERSONA as SERVER_PERSONA, COURSE_PERSONA_APPOINTMENT as SERVER_APPOINTMENT} from '../server.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const TEST_DAY = '2026-12-21';
const CLOCK = '10:00';

// Ein „Browser“: Speicher (wie localStorage) und Vorgangsschlüssel wie api.mjs (X-Intake-Token).
function browser(storage = new MemoryStorage(), options = {}) {
  const backend = createBackend({storage, testDay: TEST_DAY, clock: CLOCK, baseUrl: 'https://example.invalid/demo', ...options});
  const tokens = [];
  const call = async (method, path, body) => {
    const headers = {Accept: 'application/json', ...(body !== undefined ? {'Content-Type': 'application/json'} : {}), ...(tokens.length ? {'X-Intake-Token': tokens.join(',')} : {})};
    const res = await backend.handle({method, path, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)});
    assert.equal(typeof res.body, 'string', 'Antwort als JSON-Text wie über die Leitung');
    const data = JSON.parse(res.body);
    if (data?.extra?.intakeToken) tokens.push(data.extra.intakeToken);
    return {status: res.status, body: data};
  };
  return {
    backend, storage, tokens,
    state: () => call('GET', '/api/patient/state'),
    act: (type, payload = {}) => call('POST', '/api/patient/actions', {type, payload}),
    session: body => call('POST', '/api/patient/session', body),
    logout: () => call('POST', '/api/patient/logout', {}),
    reset: (body = {confirm: true}) => call('POST', '/api/patient/demo-reset', body),
    run: () => call('GET', '/api/patient/run'),
    upload: body => call('POST', '/api/patient/upload', body),
    call
  };
}

async function guestBooking(c) {
  let res = await c.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
  assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 300));
  const intakeId = res.body.extra.intakeId;
  await c.act('updateIntake', {intakeId, patch: {'concern.urgentSigns': ['keine'], 'concern.region': 'Knie', 'identity.returning': 'nein', 'identity.insurance': 'GKV', 'identity.accident': 'nein'}});
  const offers = (await c.act('offerSlots', {intakeId, perDay: 3, limit: 4})).body.extra.offers;
  assert.ok(offers.length > 0);
  await c.act('updateIntake', {intakeId, patch: {'identity.name': 'Gast Erfunden', 'identity.birthDate': '1979-04-05', 'identity.contact.mobile': '0000 111 222'}});
  res = await c.act('bookFromIntake', {intakeId, slot: {date: offers[0].date, start: offers[0].start}, clientToken: `statisch-gast-${Date.now()}-xxxxxxxxxxxx`, privacyAck: true});
  assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 300));
  return {intakeId, appointmentId: res.body.extra.appointmentId, state: res.body};
}

// ---------------------------------------------------------------- node:crypto-Ersatz

test('Ersatz für node:crypto: SHA-256 wie Node (auch an Blockgrenzen und für 2 MB), Kodierungen, Zufall, Vergleich', () => {
  const inputs = ['', 'abc', 'Grüße aus Jena – äöüß ✓', 'a'.repeat(55), 'b'.repeat(56), 'c'.repeat(63), 'd'.repeat(64), 'e'.repeat(65), 'f'.repeat(1000), nodeRandomBytes(2 * 1024 * 1024)];
  for (const input of inputs) {
    for (const encoding of ['hex', 'base64', 'base64url']) assert.equal(shim.createHash('sha256').update(input).digest(encoding), createHash('sha256').update(input).digest(encoding), `${typeof input} ${input.length} ${encoding}`);
  }
  assert.equal(shim.createHash('sha256').update('ab').update('c').digest('hex'), createHash('sha256').update('abc').digest('hex'), 'mehrere update-Aufrufe');
  assert.throws(() => shim.createHash('md5'));
  const bytes = shim.randomBytes(24);
  assert.equal(bytes.length, 24);
  assert.match(bytes.toString('base64url'), /^[A-Za-z0-9_-]{32}$/);
  assert.match(shim.randomBytes(3).toString('hex'), /^[0-9a-f]{6}$/);
  const seen = new Set();
  for (let i = 0; i < 2000; i++) { const n = shim.randomInt(31); assert.ok(Number.isInteger(n) && n >= 0 && n < 31); seen.add(n); }
  assert.equal(seen.size, 31, 'alle Werte kommen vor');
  for (let i = 0; i < 200; i++) { const n = shim.randomInt(5, 8); assert.ok(n >= 5 && n < 8); }
  assert.match(shim.randomUUID(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(shim.timingSafeEqual(new TextEncoder().encode('abc'), new TextEncoder().encode('abc')), true);
  assert.equal(shim.timingSafeEqual(new TextEncoder().encode('abc'), new TextEncoder().encode('abd')), false);
  assert.throws(() => shim.timingSafeEqual(new Uint8Array(2), new Uint8Array(3)), RangeError);
  assert.equal(globalThis.Buffer.isBuffer !== undefined, true, 'in Node bleibt das echte Buffer');
});

// ---------------------------------------------------------------- Patienten-API im Browser

test('Statische Demo: gleiche Werte wie der Kursserver; erster Aufruf baut den Stand aus dem Seed im eigenen Speicherbereich', async () => {
  assert.deepEqual([COURSE_PERSONA, COURSE_PERSONA_APPOINTMENT], [SERVER_PERSONA, SERVER_APPOINTMENT]);
  const c = browser();
  const st = (await c.state()).body;
  assert.equal(st.settings.demoDate, TEST_DAY);
  assert.deepEqual([st.settings.testRun.active, st.settings.testRun.static, st.settings.portal.testMode, st.settings.ai.available], [true, true, true, false]);
  assert.equal(st.settings.testRun.notice, 'Testumgebung – bitte erfundene Daten, keine echten Gesundheitsdaten.', 'Testband wie auf dem Server');
  assert.equal(st.settings.testRun.privacy.text, STATIC_PRIVACY_TEXT);
  assert.equal(st.settings.privacy.text, STATIC_PRIVACY_TEXT, 'auch der Hinweis unter „Über diese Testversion“');
  assert.match(STATIC_PRIVACY_TEXT, /in diesem Browser/);
  const course = st.settings.testRun.course;
  assert.deepEqual([course.active, course.persona.id, course.persona.name, course.persona.startPath], [true, 'TEST-A', 'Ilka Brandt', '/patient/start/TEST-A']);
  assert.equal(course.persona.appointment.label, 'Montag, 4. Januar 2027, 9:00 Uhr');
  assert.equal(st.session, null);
  // Nur Schlüssel mit eigenem Präfix (alle Projektseiten einer github.io-Adresse teilen sich den Speicher).
  const keys = Array.from({length: c.storage.length}, (_, i) => c.storage.key(i));
  assert.ok(keys.length >= 2 && keys.every(k => k.startsWith(STORAGE_PREFIX)), keys.join(', '));
  assert.equal(JSON.parse(c.storage.getItem(STORAGE_KEYS.state)).settings.demoDate, TEST_DAY);
});

test('Statische Demo: Patientensicht der Testperson gleicht der des Kursservers (gleiche Funktionen aus src/)', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'statisch-vergleich-'));
  const {server} = await createApp({storePath: join(dir, 'state.json'), testDay: TEST_DAY, clock: CLOCK});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(dir, {recursive: true, force: true}); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const start = await fetch(`${base}/patient/start/TEST-A`, {redirect: 'manual'});
  const cookie = start.headers.get('set-cookie').split(';')[0];
  const fromServer = await (await fetch(`${base}/api/patient/state`, {headers: {Cookie: cookie}})).json();
  const c = browser();
  assert.equal(c.backend.startLink('TEST-A'), 'persona');
  const fromBrowser = (await c.state()).body;
  // Laufzeitangaben unterscheiden sich gewollt (Adresse, Kennung des Testlaufs, Hinweis „in diesem Browser“).
  const strip = v => { const copy = structuredClone(v); for (const key of ['baseUrl', 'runKey', 'static', 'privacy']) delete copy.settings.testRun[key]; delete copy.settings.privacy; return copy; };
  assert.deepEqual(strip(fromBrowser), strip(fromServer));
  assert.equal(fromBrowser.patient.name, 'Ilka Brandt');
});

test('Statische Demo: Startlinks wie /patient/start/<Kürzel> – Testperson, Gast, unbekannt', async () => {
  const c = browser();
  assert.equal(c.backend.startLink('TEST-A'), 'persona');
  let st = (await c.state()).body;
  assert.deepEqual([st.session.persona, st.patient.name], ['TEST-A', 'Ilka Brandt']);
  const appt = st.appointments.find(a => a.id === 'appt-prep-1');
  assert.deepEqual([appt.status, appt.prep.status, appt.prep.canStart], ['booked', 'keine', true]);
  assert.ok(appt.date > TEST_DAY);
  assert.equal(c.backend.startLink('test-d'), 'persona', 'Kürzel ohne Rücksicht auf Groß- und Kleinschreibung');
  assert.equal((await c.state()).body.patient.name, 'Miriam Vogt');
  assert.equal(c.backend.startLink('gast'), 'guest');
  assert.equal((await c.state()).body.session, null);
  c.backend.startLink('TEST-A');
  assert.equal(c.backend.startLink('NIEMAND'), 'unknown');
  assert.equal((await c.state()).body.session, null, 'unbekanntes Kürzel meldet ab');
  assert.equal(c.backend.startLink('<script>'), 'unknown');
});

test('Statische Demo: Neuladen behält Anmeldung und Eingaben (Speicher statt Cookie), ein zweiter Tab sieht denselben Stand', async () => {
  const storage = new MemoryStorage();
  const first = browser(storage);
  first.backend.startLink('TEST-A');
  let res = await first.act('startPreparation', {appointmentId: 'appt-prep-1'});
  assert.equal(res.status, 200, JSON.stringify(res.body).slice(0, 300));
  // Neu laden = neuer Adapter auf demselben Speicher.
  const reloaded = browser(storage);
  const st = (await reloaded.state()).body;
  assert.deepEqual([st.session.persona, st.appointments.find(a => a.id === 'appt-prep-1').prep.status], ['TEST-A', 'begonnen']);
  // Änderung im zweiten Tab ist im ersten sofort sichtbar (gemeinsamer Speicher wie ein gemeinsames Cookie).
  await reloaded.logout();
  assert.equal((await first.state()).body.session, null);
});

test('Statische Demo: Gast bucht, Wiederzugang mit Buchungscode, Absage; „Demo zurücksetzen“ löscht alles und zählt den Testlauf weiter', async () => {
  const storage = new MemoryStorage();
  storage.setItem('andere-seite:einstellung', 'bleibt');
  storage.setItem('gzj-theme', 'dark');
  const c = browser(storage);
  const runBefore = (await c.run()).body;
  const booked = await guestBooking(c);
  let st = (await c.state()).body;
  assert.equal(st.session.kind, 'guest');
  assert.ok(st.appointments.some(a => a.id === booked.appointmentId && a.status === 'booked'));
  const code = (st.messages ?? []).find(m => m.code && m.kind !== 'code')?.code;
  assert.ok(code, 'Buchungscode in der simulierten Bestätigung');
  assert.equal((await c.logout()).body.session, null);
  const login = await c.session({code, birthDate: '1979-04-05'});
  assert.equal(login.status, 200, JSON.stringify(login.body).slice(0, 200));
  assert.equal(login.body.session.kind, 'guest');
  const wrong = await c.session({code, birthDate: '1979-04-06'});
  assert.equal(wrong.status >= 400, true);

  const reset = await c.reset();
  assert.equal(reset.status, 200, JSON.stringify(reset.body));
  assert.deepEqual([reset.body.ok, reset.body.run, reset.body.sessionsEnded], [true, runBefore.run + 1, 1]);
  const run = (await c.run()).body;
  assert.equal(run.run, runBefore.run + 1);
  assert.notEqual(run.runKey, runBefore.runKey, 'neue Kennung: offene Fenster laden frisch');
  st = (await c.state()).body;
  assert.deepEqual([st.session, st.patient], [null, null]);
  assert.doesNotMatch(storage.getItem(STORAGE_KEYS.state), /Gast Erfunden|0000 111 222/, 'keine Eingaben mehr im Speicher');
  assert.equal((await c.session({code, birthDate: '1979-04-05'})).body.code, 'CODE_INVALID', 'Buchungscode gilt nicht mehr');
  assert.deepEqual([storage.getItem('andere-seite:einstellung'), storage.getItem('gzj-theme')], ['bleibt', 'dark'], 'fremde Einträge bleiben');
  // Wieder spielbar: Testperson unvorbereitet.
  c.backend.startLink('TEST-A');
  assert.equal((await c.state()).body.appointments.find(a => a.id === 'appt-prep-1').prep.status, 'keine');
});

test('Statische Demo: Schutzregeln wie auf dem Server (Bestätigung, Methoden, JSON, Upload nur über den Upload-Pfad, Sitzung nötig)', async () => {
  const c = browser();
  assert.equal((await c.call('GET', '/api/patient/demo-reset')).status, 405);
  for (const body of [{}, {confirm: true, mehr: 1}, {confirm: 'ja'}]) assert.equal((await c.reset(body)).status, 400, JSON.stringify(body));
  assert.equal((await c.call('GET', '/api/patient/actions')).status, 405);
  assert.equal((await c.call('GET', '/api/state')).status, 404);
  assert.equal((await c.call('POST', '/api/patient/irgendwas', {})).status, 404);
  assert.deepEqual([(await c.call('POST', '/api/patient/actions', '{kein json')).status, (await c.call('POST', '/api/patient/actions', '[]')).status], [400, 400]);
  assert.equal((await c.call('POST', '/api/patient/actions', 'x'.repeat(100_001))).body.code, 'BODY_TOO_LARGE');
  assert.equal((await c.call('POST', '/api/patient/actions')).status, 415, 'ohne JSON-Rumpf');
  assert.equal((await c.act('addUpload', {})).body.code, 'INVALID_ACTION');
  const sw = await c.act('switchPerson', {patientId: 'syn-028'});
  assert.deepEqual([sw.status, sw.body.code], [401, 'PATIENT_SESSION']);
  assert.equal((await c.session({patientId: 'syn-022', extra: 1})).status, 400);
  assert.equal((await c.session({testAccount: 'TEST-Z'})).status, 400);
  assert.equal((await c.session({testAccount: 'TEST-D'})).status, 200);
  const switched = await c.act('switchPerson', {patientId: 'syn-028'});
  assert.deepEqual([switched.status, switched.body.extra.activePersonId], [200, 'syn-028']);
  assert.equal((await c.act('switchPerson', {patientId: 'syn-022'})).body.code, 'NOT_OWNER');
});

test('Statische Demo: Sitzung läuft nach 30 Minuten Leerlauf ab (wie das Cookie des Servers)', async () => {
  let clock = Date.parse('2026-12-21T09:00:00Z');
  const c = browser(new MemoryStorage(), {now: () => clock});
  c.backend.startLink('TEST-A');
  assert.equal((await c.state()).body.session.persona, 'TEST-A');
  clock += 29 * 60_000;
  assert.equal((await c.state()).body.session.persona, 'TEST-A', 'jede Anfrage verlängert');
  clock += 31 * 60_000;
  const st = (await c.state()).body;
  assert.equal(st.session, null);
  const res = await c.act('startPreparation', {appointmentId: 'appt-prep-1'});
  assert.deepEqual([res.status, res.body.code, res.body.details?.relogin], [401, 'SESSION_EXPIRED', 'testAccount']);
});

test('Statische Demo: Upload wird im Browser geprüft (Art, Signatur, Größe) und nur mit seinen Angaben gespeichert', async () => {
  const c = browser();
  c.backend.startLink('TEST-A');
  const started = await c.act('startIntake', {kind: 'unterlagen'});
  assert.equal(started.status, 200, JSON.stringify(started.body).slice(0, 300));
  const intakeId = started.body.extra.intakeId;
  const pdf = Buffer.from('%PDF-1.4\n% erfundene Musterdatei\n');
  const ok = await c.upload({intakeId, file: {name: 'Muster/Bericht.pdf', type: 'application/pdf', size: pdf.length, dataBase64: pdf.toString('base64')}});
  assert.equal(ok.status, 200, JSON.stringify(ok.body).slice(0, 300));
  const raw = JSON.parse(c.storage.getItem(STORAGE_KEYS.state));
  const saved = raw.uploads.find(u => u.id === ok.body.extra.uploadId);
  assert.deepEqual([saved.name, saved.type, saved.size, saved.sha256], ['MusterBericht.pdf', 'application/pdf', pdf.length, createHash('sha256').update(pdf).digest('hex')]);
  assert.doesNotMatch(c.storage.getItem(STORAGE_KEYS.state), /erfundene Musterdatei|JVBERi0/, 'Dateiinhalt wird nicht gespeichert');
  const png = await c.upload({intakeId, file: {name: 'x.png', type: 'image/png', size: pdf.length, dataBase64: pdf.toString('base64')}});
  assert.deepEqual([png.status, png.body.code], [415, 'UPLOAD_TYPE']);
  assert.equal((await c.upload({intakeId, file: {name: 'x.exe', type: 'application/x-msdownload', size: 1, dataBase64: 'AA=='}})).body.code, 'UPLOAD_TYPE');
  assert.equal((await c.upload({intakeId, file: {name: 'x.pdf', type: 'application/pdf', dataBase64: 'A$=='}})).body.code, 'INVALID_PAYLOAD');
  const big = Buffer.concat([pdf, Buffer.alloc(2 * 1024 * 1024)]);
  assert.equal((await c.upload({intakeId, file: {name: 'gross.pdf', type: 'application/pdf', size: big.length, dataBase64: big.toString('base64')}})).body.code, 'UPLOAD_TOO_LARGE');
  assert.equal((await c.upload({intakeId, extra: 1, file: {}})).body.code, 'INVALID_PAYLOAD');
});

test('Statische Demo: voller oder gesperrter Speicher führt zu einer verständlichen Meldung statt zu stillem Verlust', async () => {
  const c = browser();
  await c.state();
  c.storage.setItem = () => { throw new Error('QuotaExceededError'); };
  const res = await c.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
  assert.deepEqual([res.status, res.body.code], [507, 'STORAGE_FULL']);
  assert.match(res.body.error, /Demo zurücksetzen/);
});

test('Statische Demo: neuer Testtag baut den gespeicherten Stand neu auf (wie ein Serverstart an einem neuen Tag), Sitzung endet', async () => {
  const storage = new MemoryStorage();
  const before = browser(storage);
  before.backend.startLink('TEST-A');
  await guestBooking(browser(storage));
  const later = browser(storage, {testDay: '2027-01-11'});
  const st = (await later.state()).body;
  assert.equal(st.settings.demoDate, '2027-01-11');
  assert.equal(st.session, null, 'Sitzung aus dem alten Stand gilt nicht mehr');
  assert.ok(st.settings.testRun.course.persona.appointment.date > '2027-01-11');
  assert.doesNotMatch(storage.getItem(STORAGE_KEYS.state), /Gast Erfunden/);
});

test('Statische Demo: kein Netzaufruf im Adapter, im Einstieg und im Ersatz für node:*', async () => {
  for (const dir of ['static-demo', 'static-demo/node-shims']) {
    for (const name of (await readdir(join(root, dir))).filter(n => n.endsWith('.mjs'))) {
      const text = await readFile(join(root, dir, name), 'utf8');
      assert.doesNotMatch(text, /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|navigator\.serviceWorker/, `${dir}/${name}`);
    }
  }
});

// ---------------------------------------------------------------- Adressen im Unterordner

test('Adressen: auf dem Server unverändert, in der statischen Demo relativ zum Ordner der Demo', () => {
  const root = new URL('https://example.invalid/experimenting-with-ai-terminvorbereitung/');
  const s = path => pageUrl(path, {staticDemo: true, root});
  assert.equal(pageUrl('/patient?neu=1'), '/patient?neu=1', 'Server (kein data-static-demo)');
  assert.equal(pageUrl('/patient/vorbereitung#/termin/x', {staticDemo: false}), '/patient/vorbereitung#/termin/x');
  assert.equal(s('/patient'), '/experimenting-with-ai-terminvorbereitung/');
  assert.equal(s('/patient?neu=1'), '/experimenting-with-ai-terminvorbereitung/?neu=1');
  assert.equal(s('/patient#/termin/appt-prep-1'), '/experimenting-with-ai-terminvorbereitung/#/termin/appt-prep-1');
  assert.equal(s('/patient#/anliegen/unterlagen/neu'), '/experimenting-with-ai-terminvorbereitung/#/anliegen/unterlagen/neu');
  assert.equal(s('/patient/vorbereitung#/termin/appt-prep-1'), '/experimenting-with-ai-terminvorbereitung/vorbereitung.html#/termin/appt-prep-1');
  assert.equal(s('/patient/start/TEST-A'), '/experimenting-with-ai-terminvorbereitung/?start=TEST-A');
  assert.equal(s('/patient/start/TEST-A?to=vorbereitung'), '/experimenting-with-ai-terminvorbereitung/?start=TEST-A&to=vorbereitung');
  assert.equal(s('#/anmelden'), '#/anmelden');
  assert.equal(s('/andere/seite'), '/andere/seite');
  assert.equal(s(null), null);
});

// ---------------------------------------------------------------- Build und Dateiserver

test('Build: site/ enthält nur relative Verweise, alle Module des Importgraphs, Import-Map für node:*, 404.html und .nojekyll', async t => {
  const out = await mkdtemp(join(tmpdir(), 'statisch-site-'));
  t.after(() => rm(out, {recursive: true, force: true}));
  const {files, base} = await buildPages({out, base: '/experimenting-with-ai-terminvorbereitung/'});
  for (const name of ['index.html', 'vorbereitung.html', '404.html', '.nojekyll', 'static-demo/boot.mjs', 'static-demo/backend.mjs', 'public-patient/app.mjs', 'public-patient/prep.mjs', 'src/domain.mjs', 'ui.mjs', 'logo.png', 'lato-700.woff2']) assert.ok(files.includes(name), name);
  // Nichts vom Server, aus den Tests, Laufzeitdaten oder der Praxisseite.
  for (const name of files) assert.doesNotMatch(name, /^(server\.mjs|src\/store\.mjs|test\/|\.runtime|docs\/|scripts\/|package\.json|public\/|index\.mjs|app\.mjs$)/, name);
  for (const page of ['index.html', 'vorbereitung.html']) {
    const html = await readFile(join(out, page), 'utf8');
    assert.match(html, /<html lang="de" data-test-mode="1" data-static-demo="(app|prep)">/);
    assert.match(html, /<script type="importmap">/);
    assert.match(html, /<script type="module" src="static-demo\/boot\.mjs"><\/script>/);
    assert.doesNotMatch(html, /(?:src|href)="\/|https?:\/\//, `${page}: nur relative Verweise`);
    assert.deepEqual(JSON.parse(/<script type="importmap">(.*?)<\/script>/.exec(html)[1]).imports, IMPORT_MAP);
  }
  // Jeder relative Import jeder ausgelieferten Datei zeigt auf eine ausgelieferte Datei; node:* nur über die Import-Map.
  const re = /\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|\bimport\s*['"]([^'"]+)['"]|url\(\s*["']?([^"')]+)["']?\s*\)/g;
  for (const name of files.filter(f => /\.(mjs|css)$/.test(f))) {
    for (const m of (await readFile(join(out, name), 'utf8')).matchAll(re)) {
      const spec = m[1] ?? m[2] ?? m[3] ?? m[4];
      if (!/\.[a-z0-9]+$/i.test(spec) && !spec.startsWith('node:')) continue;
      if (spec.startsWith('node:')) { assert.ok(IMPORT_MAP[spec], `${name}: ${spec}`); continue; }
      assert.ok(!spec.startsWith('/'), `${name}: absoluter Verweis ${spec}`);
      const target = posix.normalize(posix.join(posix.dirname(name), spec));
      assert.ok((await stat(join(out, target))).isFile(), `${name} → ${target}`);
    }
  }
  const notFound = await readFile(join(out, '404.html'), 'utf8');
  assert.match(notFound, new RegExp(`var base = "${base}"`));
  assert.match(notFound, /Testumgebung – bitte erfundene Daten/);
  assert.throws(() => transformPage('<html><script type="module" src="/patient/app.mjs"></script><img src="/anders.png"></html>', 'app'), /Absolute Verweise/);
});

test('Dateiserver: liefert site/ nur unter dem Unterordner aus, fehlende Pfade mit 404.html, nur GET/HEAD, kein Ausbruch aus dem Ordner', async t => {
  const out = await mkdtemp(join(tmpdir(), 'statisch-serve-'));
  await buildPages({out, base: '/demo/'});
  const server = createPagesServer({dir: out, base: '/demo/'});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(out, {recursive: true, force: true}); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const home = await fetch(`${url}/demo/`);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /data-static-demo="app"/);
  const mod = await fetch(`${url}/demo/public-patient/app.mjs`);
  assert.deepEqual([mod.status, mod.headers.get('content-type')], [200, 'text/javascript; charset=utf-8']);
  const redirect = await fetch(`${url}/demo`, {redirect: 'manual'});
  assert.deepEqual([redirect.status, redirect.headers.get('location')], [301, '/demo/']);
  const missing = await fetch(`${url}/demo/patient/start/TEST-A`);
  assert.equal(missing.status, 404);
  assert.match(await missing.text(), /var base = "\/demo\/"/);
  assert.equal((await fetch(`${url}/demo/../package.json`)).status, 404);
  assert.equal((await fetch(`${url}/demo/%2e%2e/%2e%2e/package.json`)).status, 404);
  assert.equal((await fetch(`${url}/index.html`)).status, 404, 'außerhalb des Unterordners nichts');
  assert.equal((await fetch(`${url}/demo/`, {method: 'POST'})).status, 405);
});
