// Runde 12, Paket B (Patientenseite: Buchen „Termin zuerst“, Mein Termin, Konto, Testleitung, Gestaltungssystem).
// Reine Funktionen und Quelltextprüfungen ohne DOM; die Reisen selbst prüft scripts/browser/check.mjs --portal im Browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as M from '../public-patient/model.mjs';
import {icsText, icsFile, endOf} from '../public-patient/ics.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const NEW = ['app.mjs', 'booking.mjs', 'appointment.mjs', 'account.mjs', 'icons.mjs', 'ics.mjs', 'course.mjs'];

test('R12-B Routen: Buchen, Mein Termin, Anmelden, Konto, Testleitung, Startlinks – ohne Nutzdaten; Unbekanntes wird „nicht gefunden“', () => {
  for (const route of [{view: 'book', step: 'start'}, {view: 'book', step: 'daten'}, {view: 'appointment'}, {view: 'appointment', id: 'appt-1a2b'}, {view: 'reschedule', id: 'appt-1a2b'}, {view: 'followup', id: 'followup-seed-t1'},
    {view: 'login'}, {view: 'login', tab: 'testkonto'}, {view: 'account'}, {view: 'messages'}, {view: 'about'}, {view: 'testlead'}, {view: 'startlink', id: 'TEST-A'}]) {
    const hash = M.hashOf(route);
    assert.ok(M.isSafeRoute(hash), hash);
    assert.equal(M.routeOf(hash).view, route.view, hash);
    assert.doesNotMatch(hash, /@|\d{4}-\d{2}-\d{2}|[?&=]/);
  }
  assert.deepEqual(M.routeOf('#/termin/appt-1a2b'), {view: 'appointment', id: 'appt-1a2b'});
  assert.equal(M.routeOf('#/buchen').fresh, true);
  assert.deepEqual(M.routeOf('#/gibt-es-nicht'), {view: 'notfound'});
  assert.deepEqual(M.routeOf('#/buchen/daten?name=Erika'), {view: 'notfound'});
  assert.deepEqual(M.routeOf(''), {view: 'home'});
  assert.ok(M.isSafeRoute('#/anliegen/erfassung/neu'), 'ausführliche Erfassung bleibt für die Praxisprüfungen erreichbar');
});

test('R12-B Datum: ein Format – „Dienstag, 8. Dezember · 9:00 Uhr“, kurz „Di, 8. Dez. · 9:00 Uhr“; Jahr nur bei großem Abstand', () => {
  const a = {date: '2026-12-08', start: '09:00', durationMinutes: 30};
  assert.equal(M.apptLine(a), 'Dienstag, 8. Dezember · 9:00 Uhr');
  assert.equal(M.apptShort(a), 'Di, 8. Dez. · 9:00 Uhr');
  assert.equal(M.longDay('2027-06-01', {today: '2026-12-01'}), 'Dienstag, 1. Juni 2027');
  assert.equal(M.longDay('2026-12-08', {today: '2026-12-01'}), 'Dienstag, 8. Dezember');
  assert.equal(M.timeWord('14:05'), '14:05 Uhr');
  assert.equal(M.durationWord(45), 'etwa 45 Minuten');
  assert.equal(M.stampWord('2026-12-06T09:00:00'), '6. Dezember, 9:00 Uhr');
  for (const bad of [null, undefined, '', '2026-13-40', 'x']) { assert.equal(M.dateParts(bad), null); assert.equal(M.hasLeak(M.apptLine({date: bad, start: bad})), false); }
});

test('R12-B Sprechzeiten: nie „undefined“ (D12-1, J12-11, T12-9) – summary des Servers, sonst aus weekly, sonst nichts', () => {
  const weekly = {so: [], mo: [['08:00', '12:00'], ['13:00', '17:00']], di: [['08:00', '12:00'], ['13:00', '17:00']], mi: [['08:00', '12:00'], ['13:00', '17:00']], do: [['08:00', '12:00'], ['13:00', '17:00']], fr: [['08:00', '12:00'], ['13:00', '17:00']], sa: []};
  assert.equal(M.hoursText({weekly}), 'Mo–Fr 8–12 und 13–17 Uhr');
  assert.equal(M.hoursText({summary: 'Mo–Fr 8–12 und 13–17 Uhr', weekly}), 'Mo–Fr 8–12 und 13–17 Uhr');
  assert.equal(M.hoursText({weekly: {mo: [['08:00', '12:30']], mi: [['08:00', '12:30']]}}), 'Mo 8–12:30 Uhr, Mi 8–12:30 Uhr');
  for (const empty of [null, {}, {timezone: 'Europe/Berlin'}, {weekly: {}}, {start: undefined, end: undefined}]) assert.equal(M.hoursText(empty), null);
  assert.equal(M.hasLeak('Zeiten: undefined–undefined Uhr'), true);
  assert.equal(M.hasLeak('Mo–Fr 8–12 Uhr'), false);
});

test('R12-B Terminstand und Vorbereitung in Worten (nie nur Farbe); Vorbereitung ohne „in Prüfung – wir melden uns“ (J12-18)', () => {
  assert.equal(M.apptState({status: 'booked', date: '2026-12-08'}, '2026-12-01').word, 'gebucht');
  assert.equal(M.apptState({status: 'booked', date: '2026-12-08', patientChange: {type: 'moved'}}, '2026-12-01').word, 'verschoben · gebucht');
  assert.equal(M.apptState({status: 'cancelled', date: '2026-12-08'}, '2026-12-01').word, 'abgesagt');
  assert.equal(M.apptState({status: 'booked', date: '2026-11-08'}, '2026-12-01').word, 'vorbei');
  for (const status of ['keine', 'begonnen', 'gesendet', 'wird_ergaenzt', undefined]) {
    const p = M.prepState({status, remainingMinutes: 2, confirmedAt: '2026-12-02T10:00:00'});
    assert.ok(p.word && p.text && p.action);
    assert.doesNotMatch(`${p.word} ${p.text}`, /in Prüfung|Wir melden uns/);
    assert.equal(M.hasLeak(`${p.word} ${p.text} ${p.action}`), false);
  }
  assert.match(M.prepState({status: 'begonnen', remainingMinutes: 2}).text, /noch etwa 2 Minuten/);
  assert.equal(M.prepState({status: 'gesendet'}).primary, false);
  const list = [{id: 'a', status: 'booked', date: '2026-12-09', start: '09:00'}, {id: 'b', status: 'booked', date: '2026-12-02', start: '10:00'}, {id: 'c', status: 'cancelled', date: '2026-12-03', start: '10:00'}, {id: 'd', status: 'booked', date: '2026-11-03', start: '10:00'}];
  assert.deepEqual(M.upcomingOf(list, '2026-12-01').map(a => a.id), ['b', 'a']);
});

test('R12-B Buchung: nur Felder der Terminlogik (Z1) – keine Anamnese vor dem Termin; Ansprache für Kind und andere Person (Z7)', () => {
  const all = Object.values(M.BOOK_FIELDS).flat();
  for (const anamnesis of ['concern.course', 'concern.activities', 'concern.intensity', 'concern.goal', 'concern.priorExams', 'concern.text', 'concern.locations']) assert.ok(!all.includes(anamnesis), anamnesis);
  assert.deepEqual(M.BOOK_STEPS, ['start', 'anliegen', 'termin', 'daten']);
  assert.equal(M.BOOK_STEP_NAMES.length, M.BOOK_STEPS.length);
  assert.match(M.bookLabel('concern.region', 'kind'), /Ihr Kind/);
  assert.match(M.bookLabel('identity.name', 'andere'), /Person, für die der Termin ist/);
  assert.equal(M.bookLabel('identity.name', 'selbst'), 'Vor- und Nachname');
  for (const title of Object.values(M.BOOK_TITLES)) assert.doesNotMatch(title, /!/);
});

test('R12-B „Ihre Daten“: Name, Geburtsdatum, ein Kontaktweg, Kenntnisnahme; bei Kind zusätzlich die buchende Person', () => {
  const ok = {'identity.name': 'Testa Probe', birthDay: '12', birthMonth: '4', birthYear: '1988', 'identity.contact.email': 'testa@beispiel.test'};
  assert.deepEqual(M.validateBooking(ok, {privacyAck: true, today: '2026-12-01'}), []);
  assert.deepEqual(M.validateBooking({...ok, 'identity.contact.email': '', 'identity.contact.mobile': '0000 123456'}, {privacyAck: true}), []);
  assert.deepEqual(M.validateBooking(ok, {privacyAck: false}).map(e => e.field), ['privacy']);
  assert.deepEqual(M.validateBooking({}, {privacyAck: true}).map(e => e.field), ['identity.name', 'identity.birthDate', 'identity.contact.email']);
  assert.deepEqual(M.validateBooking({...ok, birthYear: '2099'}, {privacyAck: true, today: '2026-12-01'}).map(e => e.field), ['identity.birthDate']);
  assert.deepEqual(M.validateBooking({...ok, 'identity.contact.email': 'ohne-at'}, {privacyAck: true}).map(e => e.field), ['identity.contact.email']);
  assert.deepEqual(M.validateBooking(ok, {privacyAck: true, bookedFor: 'kind'}).map(e => e.field), ['identity.representative.name', 'identity.representative.relation']);
  // Angemeldet und für sich selbst: Name und Geburtsdatum kennt die Praxis schon.
  assert.deepEqual(M.validateBooking({'identity.contact.mobile': '0000 123456'}, {privacyAck: true, loggedIn: true}), []);
  // Fehler ohne Schuld und mit Ausweg, nie „Ungültige Eingabe“.
  for (const e of M.validateBooking({}, {privacyAck: false, bookedFor: 'andere'})) { assert.doesNotMatch(e.text, /ungültig|falsch|Fehler/i); assert.ok(e.text.length > 20); }
});

test('R12-B Codes: Buchungscode tolerant gelesen, Testkonto-Kürzel von der Karte (TEST-A … TEST-H)', () => {
  assert.equal(M.normalizeCode(' abcd-2345 '), 'ABCD2345');
  assert.equal(M.displayCode('abcd 2345'), 'ABCD-2345');
  const personas = [{id: 'TEST-A', patientId: 'syn-022'}, {id: 'TEST-E', patientId: 'syn-020'}];
  for (const raw of ['TEST-A', 'test a', 'Test-a', 'a', ' A ']) assert.equal(M.findPersona(personas, raw)?.patientId, 'syn-022', raw);
  for (const raw of ['', 'syn-022', 'TEST-Z', 'TEST', 'Ilka Brandt', 'AB', null]) assert.equal(M.findPersona(personas, raw), null, String(raw));
});

test('R12-B Fehlertexte der neuen Vertragscodes: Problem, Erhaltenes, nächster Schritt – ohne Entwicklerbegriffe', () => {
  for (const code of ['SESSION_EXPIRED', 'CODE_INVALID', 'CODE_LOCKED', 'IDENTITY_INCOMPLETE', 'PRIVACY_REQUIRED', 'WITHIN_DEADLINE', 'ACCOUNT_EXISTS', 'EMAIL_TAKEN', 'HORIZON', 'BLOCKED_TIME', 'TIME_CONFLICT', 'PATIENT_SESSION']) {
    const text = M.errorText({code, status: 409});
    assert.ok(text.length > 30, code);
    assert.deepEqual(M.devWordsIn(text), [], code);
    assert.doesNotMatch(text, new RegExp(code));
  }
  assert.match(M.errorText({code: 'SESSION_EXPIRED', status: 401}), /Eingaben.*bleiben erhalten/);
  assert.match(M.errorText({status: 429}), /Zu viele Versuche/);
  assert.doesNotMatch(M.errorText({code: 'CODE_INVALID', status: 401}), /gibt es nicht|unbekannt/i, 'keine Auskunft, ob es den Code gibt');
});

test('R12-B Kalendereintrag: gültiges VCALENDAR mit Datum, Dauer, Ort – ohne Beschwerden, Terminart oder Namen', () => {
  const a = {id: 'appt-1', date: '2026-12-08', start: '09:00', durationMinutes: 45, typeLabel: 'Erster Termin bei uns', patientName: 'Testa Probe'};
  const text = icsText(a, {location: 'Gelenkzentrum Jena · Philosophenweg 32, Jena', now: new Date('2026-12-01T10:00:00Z')});
  for (const line of ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'DTSTART;TZID=Europe/Berlin:20261208T090000', 'DTEND;TZID=Europe/Berlin:20261208T094500', 'SUMMARY:Termin Gelenkzentrum (Test)', 'END:VEVENT', 'END:VCALENDAR']) assert.ok(text.split('\r\n').includes(line), line);
  assert.match(text, /LOCATION:Gelenkzentrum Jena · Philosophenweg 32\\, Jena/);
  assert.doesNotMatch(text, /Erster Termin|Testa|Knie|Beschwerd/);
  assert.equal(endOf({start: '16:40', durationMinutes: 30}), '17:10');
  assert.equal(icsText({date: 'x', start: '09:00'}), null);
  // Der fertige Text des Servers hat Vorrang; ein unbrauchbarer Dateiname wird ersetzt.
  const server = icsFile({...a, ics: {filename: 'termin.ics', text: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n'}});
  assert.deepEqual([server.filename, server.text.startsWith('BEGIN:VCALENDAR')], ['termin.ics', true]);
  assert.equal(icsFile({...a, ics: {filename: '../../x.exe', text: 'kaputt'}}).filename, 'termin-gelenkzentrum-2026-12-08.ics');
});

test('R12-B Gestaltungssystem: Farben nur in tokens.css, hell und dunkel, Kontrastmodus, reduzierte Bewegung, Zielgrößen', () => {
  const tokens = read('public-patient/tokens.css');
  const css = read('public-patient/patient.css');
  assert.equal((css.match(/#[0-9A-Fa-f]{3,8}\b/g) ?? []).length, 0, 'keine Hex-Farben außerhalb von tokens.css');
  assert.doesNotMatch(css, /rgba?\(/, 'keine festen Farben in patient.css');
  for (const name of ['--bg', '--surface', '--ink', '--ink-2', '--line-strong', '--petrol', '--on-petrol', '--cyan', '--ok', '--red', '--focus', '--t-display', '--t-body', '--r-s', '--r-m', '--r-l', '--e-2', '--d-3', '--figure-fill', '--mark']) assert.match(tokens, new RegExp(`${name}:`), name);
  assert.match(tokens, /--t-body: 1\.125rem/, 'Lesetext 18 px');
  assert.match(tokens, /@media \(prefers-color-scheme: dark\) \{\s*:root \{[^}]*--bg: #0F1822/);
  assert.match(tokens, /@media \(forced-colors: active\)/);
  assert.match(tokens, /@media \(prefers-contrast: more\)/);
  assert.match(tokens, /@media \(prefers-reduced-motion: reduce\) \{\s*:root \{ --d-1: 0ms; --d-2: 0ms; --d-3: 0ms; --d-4: 0ms; \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \*, \*::before, \*::after \{ transition: none !important; animation: none !important;/);
  assert.match(css, /@media \(forced-colors: active\) \{\s*\.btn-primary, \.gz-way--primary \{ background: Highlight; color: HighlightText;/);
  assert.doesNotMatch(css, /infinite/, 'keine Endlosanimation');
  // Rot nur für Fehler und Warnzeichen: Markierung der Körperkarte und Notfallzeile nutzen es nicht als Fläche.
  assert.match(css, /\.pt-point-ring \{ fill: var\(--mark-fill\); stroke: var\(--mark-ring\)/);
  assert.match(css, /\.pt-urgent \{ background: var\(--surface\); color: var\(--ink\)/);
  // Zeiger darüber nur bei echten Zeigern und nie als „gewählt“ (D12-16).
  for (const line of css.split('\n').filter(l => l.includes(':hover'))) assert.ok(/^@media \(hover: hover\)/.test(line) || /^  \./.test(line), `Hover außerhalb von @media (hover: hover): ${line.slice(0, 60)}`);
  assert.match(css, /--target: 56px|min-height: var\(--target\)/);
  assert.match(tokens, /--target: 56px;/);
  assert.match(tokens, /--target-min: 48px;/);
  // Prüfschleife 1 (F2): gemeinsame Bausteine für Portal und Vorbereitung (Eskalation, Antwortknopf, Warnzeichen-Liste, eigene Kontrollen) – Grenze 80 kB.
  assert.ok(Buffer.byteLength(css) + Buffer.byteLength(tokens) < 80000, 'tokens.css + patient.css bleiben schlank (< 80 kB)');
});

test('R12-B Schutzgeländer im Quelltext: kein Passwortfeld, kein automatisches Ausfüllen, keine Entwicklertexte, Hinweis am Freitext', () => {
  const kit = read('public-patient/kit.mjs');
  const html = read('public-patient/index.html');
  for (const file of [...NEW, 'kit.mjs', 'flow.mjs']) {
    const src = read(`public-patient/${file}`);
    assert.doesNotMatch(src, /type: 'password'|type="password"/, `${file}: kein Passwortfeld`);
    assert.doesNotMatch(src, /autocomplete: '(?!off')[a-z-]+'/, `${file}: autocomplete nur „off“`);
  }
  for (const file of NEW) {
    const visible = read(`public-patient/${file}`).split('\n').filter(line => !/^\s*\/\//.test(line)).join('\n').replace(/\/\/ [^\n]*/g, '');
    assert.deepEqual(M.devWordsIn(visible).filter(w => !(file === 'app.mjs' && w === 'im Prototyp')), [], file);
    assert.doesNotMatch(visible, /Demo-|\(Demo\)'|Prototyp mit/, file);
  }
  assert.match(kit, /class: 'gz-testnote', id: `\$\{id\}-test`/);
  assert.match(kit, /testNote \? `\$\{id\}-test` : null/, 'Hinweis per aria-describedby am Feld');
  assert.match(html, /id="gz-testband"[^>]*aria-label="Hinweis zur Testumgebung"/);
  assert.match(html, /<meta name="color-scheme" content="light dark">/);
  assert.match(html, /href="tel:112"[^>]*>112<\/a>[\s\S]*href="tel:116117"/);
  assert.doesNotMatch(html, /Demo/);
  // Die alte zweite Vorbereitung wird von keiner Oberfläche mehr ausgelöst (J12-3).
  for (const file of ['app.mjs', 'booking.mjs', 'appointment.mjs']) assert.doesNotMatch(read(`public-patient/${file}`), /'prepareVisit'/, file);
  assert.match(read('public-patient/flow.mjs'), /if \(mode === 'vorbereiten'\) \{[\s\S]{0,400}go\(appointmentId \? \{view: 'appointment', id: appointmentId\}/);
  // Seitentitel je Ansicht.
  assert.match(read('public-patient/app.mjs'), /document\.title = route\.view === 'home' \? PAGE_TITLE : pageTitle\(/);
  assert.equal(M.pageTitle('  Ihre   Daten '), 'Ihre Daten – Gelenkzentrum Jena');
});
