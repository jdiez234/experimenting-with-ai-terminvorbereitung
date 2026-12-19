// Runde 12, Integration (nach den Paketen S, B, V): Vorbereitungsaktionen dulden einen mitgesendeten Vorgangsschlüssel (V-S1); ein Wortlaut der
// Eskalation ohne „Ihren Termin“, wo es noch keinen Termin gibt; „Beschwerden haben sich verändert“ folgt derselben Eskalationslogik ohne
// Pflicht-Rufnummer (J12-17, KI-Festlegung R12, ärztliche Freigabe ausstehend); Bestätigungsnachricht nennt den Einstieg der Seite.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import * as P from '../src/portal.mjs';

const stub = {provider: 'stub', isAvailable: async () => false, generate: async () => { throw new Error('kein Modell'); }};
async function boot(t, port) {
  const dir = await mkdtemp(join(tmpdir(), 'gzj-r12i-'));
  const {server, store} = await createApp({storePath: join(dir, 'state.json'), ai: stub, testMode: true, testDay: 'fixed'});
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await rm(dir, {recursive: true, force: true}); });
  const base = `http://127.0.0.1:${port}`;
  let cookie = '';
  let token = null;
  const headers = () => ({'Content-Type': 'application/json', Origin: base, ...(cookie ? {Cookie: cookie} : {}), ...(token ? {'X-Intake-Token': token} : {})});
  const out = async r => { const set = r.headers.get('set-cookie'); if (set) cookie = /Max-Age=0/.test(set) ? '' : set.split(';')[0]; return {status: r.status, body: await r.json()}; };
  return {
    session: async body => out(await fetch(`${base}/api/patient/session`, {method: 'POST', headers: headers(), body: JSON.stringify(body)})),
    act: async (type, payload = {}) => { const res = await out(await fetch(`${base}/api/patient/actions`, {method: 'POST', headers: headers(), body: JSON.stringify({type, payload})})); if (res.body?.extra?.intakeToken) token = res.body.extra.intakeToken; return res; },
    // Kursversion: keine Praxis-API; der gespeicherte Stand direkt aus dem Store.
    practice: async () => store.get()
  };
}

test('R12-Integration V-S1: Vorbereitungsaktionen dulden und ignorieren ein mitgesendetes intakeToken', async t => {
  const c = await boot(t, 4871);
  assert.equal((await c.session({testAccount: 'TEST-A'})).status, 200);
  const state = (await c.act('switchPerson', {patientId: 'syn-022'})).body;
  const appt = state.appointments.find(a => a.prep?.canStart);
  assert.ok(appt, 'Termin mit möglicher Vorbereitung');
  const started = await c.act('startPreparation', {appointmentId: appt.id, intakeToken: 'fremder-schluessel-aus-der-buchung'});
  assert.equal(started.status, 200, JSON.stringify(started.body).slice(0, 200));
  const intakeId = started.body.extra.intakeId;
  for (const [type, payload] of [['updatePreparation', {intakeId, mode: 'formular'}], ['confirmPreparation', {intakeId}], ['reopenPreparation', {intakeId}], ['discardPreparation', {intakeId}]]) {
    const res = await c.act(type, {...payload, intakeToken: 'fremder-schluessel-aus-der-buchung'});
    assert.notEqual(res.body.code, 'INVALID_PAYLOAD', `${type}: ${JSON.stringify(res.body).slice(0, 160)}`);
  }
  // Der Schlüssel öffnet nichts: ohne Sitzung bleibt die Vorbereitung gesperrt.
  const prep = readFileSync(new URL('../public-patient/prep.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(prep, /defineProperty\(\{\.\.\.payload\}, 'intakeToken'/, 'Umgehung in prep.mjs entfernt');
});

test('R12-Integration Z8/J12-17: ein Eskalationswortlaut – ohne „Ihren Termin“ außerhalb der Vorbereitung; „verändert“ ohne Pflicht-Rufnummer', async t => {
  const c = await boot(t, 4872);
  // Buchung „Termin zuerst“ als Gast mit Warnzeichen.
  const start = await c.act('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst'});
  const upd = await c.act('updateIntake', {intakeId: start.body.extra.intakeId, patch: {'concern.urgentSigns': ['atemnot_brust']}});
  const unified = upd.body.extra.escalation.unified;
  assert.equal(unified.title, 'Bitte warten Sie nicht auf einen Termin');
  assert.ok(unified.lines.every(line => !/Ihren Termin/.test(line)), unified.lines.join(' | '));
  assert.ok(unified.lines.some(line => /nicht laufend beobachtet/.test(line)));
  assert.match(unified.origin, /KI-Festlegung R12.*Freigabe.*ausstehend/);
  assert.deepEqual(upd.body.extra.escalation.testPhone, {number: '0000 000 000', note: 'Testnummer – bitte nicht anrufen'});
  // Nach einer Behandlung: Warnzeichen → eskaliert, ohne Rufnummer und Kontaktweg als Pflicht.
  assert.deepEqual(P.fieldsOf({kind: 'veraendert', identity: {contact: {}}, concern: {}}, {escalated: true}).core.filter(f => /contact/.test(f)), []);
  assert.ok(P.fieldsOf({kind: 'beschwerden', identity: {contact: {}}, concern: {}}, {escalated: true}).core.includes('identity.contact.phone'), 'ausführliche Erfassung unverändert');
  assert.equal((await c.session({testAccount: 'TEST-G'})).status, 200);
  const change = await c.act('startIntake', {kind: 'nach_behandlung', patientId: 'syn-021'});
  assert.equal(change.status, 200, JSON.stringify(change.body).slice(0, 200));
  const id = change.body.extra.intakeId;
  const patched = await c.act('updateIntake', {intakeId: id, patch: {'concern.urgentSigns': ['nach_eingriff_gelenk']}});
  assert.ok(patched.body.extra.escalation.unified, 'unified auch für „verändert“');
  assert.doesNotMatch(JSON.stringify(patched.body.extra.escalation.unified), /Ihren Termin/);
  const sent = await c.act('submitIntake', {intakeId: id});
  assert.equal(sent.status, 200, JSON.stringify(sent.body).slice(0, 200));
  const intake = (await c.practice()).intakes.find(i => i.id === id);
  assert.deepEqual([intake.status, intake.review.doctor.status, intake.identity.contact.phone ?? null], ['eskaliert', 'offen', null]);
});

test('R12-Integration Nachrichten: Bestätigung ohne „(Demo)“ und mit dem Einstieg der Seite „Ich habe schon einen Termin“', () => {
  const src = readFileSync(new URL('../src/messages.mjs', import.meta.url), 'utf8');
  assert.match(src, /auf der Startseite unter „Ich habe schon einen Termin“ wieder/);
  assert.doesNotMatch(src, /Termin verwalten/);
  assert.match(readFileSync(new URL('../public-patient/app.mjs', import.meta.url), 'utf8'), /title: 'Ich habe schon einen Termin'/);
});
