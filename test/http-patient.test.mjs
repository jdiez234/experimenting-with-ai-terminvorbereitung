// HTTP der Patientenseite (/patient, /api/patient/*): Routen, Demo-Sitzung, Ursprungsschutz, Uploads.
// Server nur über createApp mit temporärem Laufzeitordner und KI-Stub (kein Modellaufruf), Port 4421.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm, stat, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {PORTAL_SAMPLES} from '../src/seed.mjs';

const stub = {provider: 'stub', isAvailable: async () => false};

test('Patientenseite über HTTP: Routen, Sitzung, Schlüssel, Ursprungsschutz, Upload-Grenzen', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'gzj-http-patient-'));
  const {server} = await createApp({storePath: join(dir, 'state.json'), ai: stub});
  await new Promise(resolve => server.listen(4421, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(dir, {recursive: true, force: true}); });
  const base = 'http://127.0.0.1:4421';
  const post = (path, data, headers = {}) => fetch(base + path, {method: 'POST', headers: {'Content-Type': 'application/json', Origin: base, ...headers}, body: typeof data === 'string' ? data : JSON.stringify(data)});
  const json = async r => ({status: r.status, body: await r.json(), headers: r.headers});

  // Routen und Quellmodule.
  let r = await fetch(`${base}/patient`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  for (const path of ['/src/portal.mjs', '/src/portal-rules.mjs']) {
    r = await fetch(base + path);
    assert.equal(r.status, 200, path);
    assert.match(r.headers.get('content-type'), /javascript/);
  }
  for (const path of ['/patient/gibt-es-nicht.mjs', '/patient/../server.mjs', '/patient/index.json', '/src/portal-actions.mjs', '/src/billing.mjs', '/api/patient/unbekannt']) assert.equal((await fetch(base + path)).status, 404, path);

  // Öffentlich: nur Einstellungen, keine Patientendaten.
  let res = await json(await fetch(`${base}/api/patient/state`));
  assert.equal(res.status, 200);
  assert.deepEqual([res.body.patient, res.body.session, res.body.intakes], [null, null, []]);
  assert.equal(res.body.settings.portal.practice.name, 'Gelenkzentrum Jena (Demo)');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.body.events, undefined);

  // Ursprungsschutz und Inhaltstyp wie bei /api/*.
  assert.equal((await post('/api/patient/actions', {type: 'startIntake', payload: {kind: 'beschwerden'}}, {Origin: 'https://untrusted.invalid'})).status, 403);
  assert.equal((await post('/api/patient/actions', {type: 'startIntake', payload: {kind: 'beschwerden'}}, {'Sec-Fetch-Site': 'cross-site'})).status, 403);
  assert.equal((await post('/api/patient/actions', {type: 'startIntake', payload: {kind: 'beschwerden'}}, {'Sec-Fetch-Site': 'same-site'})).status, 403);
  assert.equal((await post('/api/patient/actions', 'x', {'Content-Type': 'text/plain'})).status, 415);
  assert.equal((await post('/api/patient/actions', '{kaputt')).status, 400);
  assert.equal((await post('/api/patient/actions', {type: 'startIntake', payload: {kind: 'beschwerden'}, pad: 'x'.repeat(100_001)})).status, 413);
  assert.equal((await fetch(`${base}/api/patient/actions`, {method: 'PUT', headers: {Origin: base}})).status, 405);

  // Anonymer Vorgang: Schlüssel nur in der Antwort, danach über X-Intake-Token.
  res = await json(await post('/api/patient/actions', {type: 'startIntake', payload: {kind: 'unterlagen'}}));
  assert.equal(res.status, 200);
  const {intakeId, intakeToken} = res.body.extra;
  assert.match(intakeToken, /^[A-Za-z0-9_-]{20,}$/);
  assert.deepEqual(res.body.intakes.map(i => i.id), [intakeId]);
  assert.ok(!JSON.stringify(res.body.intakes).includes(intakeToken), 'Schlüssel nicht im Zustand');
  const sample = PORTAL_SAMPLES.find(x => x.scenario === 'E');
  const patch = {...sample.patch, 'concern.text': sample.text, 'identity.name': sample.identity.name, 'identity.birthDate': sample.identity.birthDate};
  assert.equal((await post('/api/patient/actions', {type: 'updateIntake', payload: {intakeId, patch}})).status, 401, 'ohne Schlüssel');
  assert.equal((await post('/api/patient/actions', {type: 'updateIntake', payload: {intakeId, patch}}, {'X-Intake-Token': 'y'.repeat(32)})).status, 403, 'fremder Schlüssel');
  res = await json(await post('/api/patient/actions', {type: 'updateIntake', payload: {intakeId, patch}}, {'X-Intake-Token': intakeToken}));
  assert.equal(res.status, 200);
  res = await json(await post('/api/patient/actions', {type: 'submitIntake', payload: {intakeId, intakeToken}}));
  assert.deepEqual([res.status, res.body.extra.statusWord], [200, 'in Prüfung']);
  res = await json(await fetch(`${base}/api/patient/state`, {headers: {'X-Intake-Token': intakeToken}}));
  assert.deepEqual(res.body.intakes.map(i => i.id), [intakeId]);
  assert.deepEqual((await json(await fetch(`${base}/api/patient/state`))).body.intakes, []);
  assert.equal((await post('/api/patient/actions', {type: 'addUpload', payload: {intakeId}}, {'X-Intake-Token': intakeToken})).status, 400, 'addUpload nur über den Upload-Endpunkt');

  // Upload: Typ, Signatur, Größe; Ablage 0600 unter <Laufzeitordner>/uploads/<id>.
  const pdf = Buffer.from('%PDF-1.4\n% Erfundene Testdatei\n');
  const upload = (file, headers = {'X-Intake-Token': intakeToken}) => post('/api/patient/upload', {intakeId, file}, headers);
  res = await json(await upload({name: '../../etc/bericht.pdf', type: 'application/pdf', size: pdf.length, dataBase64: pdf.toString('base64')}));
  assert.equal(res.status, 200);
  const uploadId = res.body.extra.uploadId;
  assert.match(uploadId, /^upload-[0-9a-f-]{36}$/);
  const meta = res.body.intakes[0].uploads[0];
  assert.deepEqual([meta.name, meta.type, meta.size, meta.status], ['....etcbericht.pdf', 'application/pdf', pdf.length, 'wird geprüft']);
  const info = await stat(join(dir, 'uploads', uploadId));
  assert.equal(info.mode & 0o777, 0o600);
  assert.deepEqual(await readFile(join(dir, 'uploads', uploadId)), pdf);
  assert.equal((await json(await upload({name: 'x.html', type: 'text/html', size: 4, dataBase64: Buffer.from('<p>').toString('base64')}))).body.code, 'UPLOAD_TYPE');
  r = await upload({name: 'x.pdf', type: 'application/pdf', size: 5, dataBase64: Buffer.from('hallo').toString('base64')});
  assert.deepEqual([r.status, (await r.json()).code], [415, 'UPLOAD_TYPE'], 'Signatur passt nicht');
  const big = Buffer.concat([Buffer.from('%PDF'), Buffer.alloc(2 * 1024 * 1024)]);
  r = await upload({name: 'gross.pdf', type: 'application/pdf', size: big.length, dataBase64: big.toString('base64')});
  assert.deepEqual([r.status, (await r.json()).code], [413, 'UPLOAD_TOO_LARGE']);
  r = await post('/api/patient/upload', {intakeId, file: {name: 'riesig.pdf', type: 'application/pdf', dataBase64: 'A'.repeat(3 * 1024 * 1024 + 10)}}, {'X-Intake-Token': intakeToken});
  assert.deepEqual([r.status, (await r.json()).code], [413, 'UPLOAD_TOO_LARGE'], 'Rumpf über 3 MB');
  assert.equal((await upload({name: 'b.pdf', type: 'application/pdf', size: pdf.length, dataBase64: pdf.toString('base64')}, {})).status, 401);

  // Herunterladen: nur Eigentümer.
  r = await fetch(`${base}/api/patient/upload/${uploadId}`, {headers: {'X-Intake-Token': intakeToken}});
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.match(r.headers.get('content-disposition'), /^attachment; filename="unterlage-[0-9a-f]{8}\.pdf"$/);
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), pdf);
  assert.equal((await fetch(`${base}/api/patient/upload/${uploadId}`)).status, 401);
  assert.equal((await fetch(`${base}/api/patient/upload/${uploadId}`, {headers: {'X-Intake-Token': 'z'.repeat(32)}})).status, 403);
  // Kursversion: keine Praxisrolle – /api/session und /api/state gibt es nicht, ein Rollen-Cookie öffnet keine Unterlage.
  assert.equal((await post('/api/session', {userId: 'mfa-1'})).status, 404);
  assert.equal((await fetch(`${base}/api/patient/upload/${uploadId}`, {headers: {Cookie: 'gzj_demo_role=mfa-1'}})).status, 401);
  assert.equal((await fetch(`${base}/api/state`)).status, 404);

  // Demo-Sitzung: Cookie HttpOnly, SameSite=Strict, Path=/api/patient; nur eigene Daten.
  assert.equal((await post('/api/patient/session', {patientId: 'syn-999'})).status, 400);
  r = await post('/api/patient/session', {patientId: 'syn-020'});
  assert.equal(r.status, 200);
  const setCookie = r.headers.get('set-cookie');
  assert.match(setCookie, /^gzj_patient=[A-Za-z0-9_-]{40,};/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.match(setCookie, /Path=\/api\/patient/);
  const cookie = setCookie.split(';')[0];
  res = await json(await fetch(`${base}/api/patient/state`, {headers: {Cookie: cookie}}));
  assert.deepEqual([res.body.patient.id, res.body.session.demo], ['syn-020', true]);
  assert.match(res.body.session.notice, /keine sichere Patientenanmeldung/);
  assert.ok(res.body.appointments.length > 0 && res.body.appointments.every(a => a.statusWord));
  assert.ok(!res.body.intakes.some(i => i.id === intakeId) && !JSON.stringify(res.body.intakes).includes(sample.identity.name), 'fremder anonymer Vorgang nicht sichtbar');
  res = await json(await post('/api/patient/actions', {type: 'askQuestion', payload: {text: 'Erfundene Frage zu meinen Unterlagen'}}, {Cookie: cookie}));
  assert.deepEqual([res.status, res.body.extra.statusWord], [200, 'in Prüfung']);
  assert.equal((await post('/api/patient/actions', {type: 'askQuestion', payload: {text: 'Erfundene Frage'}})).status, 401);
  assert.equal((await post('/api/patient/actions', {type: 'submitIntake', payload: {intakeId}}, {Cookie: cookie})).status, 403, 'fremder Vorgang trotz Sitzung');
  r = await post('/api/patient/logout', {}, {Cookie: cookie});
  assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie'), /Max-Age=0/);
  res = await json(await fetch(`${base}/api/patient/state`, {headers: {Cookie: cookie}}));
  assert.equal(res.body.patient, null, 'Sitzung nach Abmelden ungültig');
});
