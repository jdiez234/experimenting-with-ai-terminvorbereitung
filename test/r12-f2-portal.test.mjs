// Runde 12, Prüfschleife 1, Fixer F2: Portal-Oberfläche und gemeinsame Bausteine (docs/R12-REVIEW-PATIENT-1.md,
// docs/R12-REVIEW-DESIGN-1.md, docs/R12-REVIEW-TEST-1.md). Reine Modellprüfungen und Prüfungen am Quelltext; das Verhalten im
// Browser prüft scripts/browser/check.mjs --portal.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as M from '../public-patient/model.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('RP1-5/RD1-6: Zeitstempel des Servers erscheinen in Europe/Berlin, eine Schreibweise', () => {
  // Winterzeit (+1) und Sommerzeit (+2); UTC-Stempel nie roh ablesen.
  assert.equal(M.stampWord('2026-12-01T18:44:10.000Z'), '1. Dezember, 19:44 Uhr');
  assert.equal(M.stampWord('2026-07-01T22:30:00Z'), '2. Juli, 0:30 Uhr');
  assert.equal(M.stampWord('2026-12-01T18:44:10+01:00'), '1. Dezember, 18:44 Uhr');
  // Geplante Ortszeiten ohne Zeitzone bleiben, wie sie sind; ein reines Datum hat keine Uhrzeit.
  assert.equal(M.stampWord('2026-12-06T09:00'), '6. Dezember, 9:00 Uhr');
  assert.equal(M.stampWord('2026-12-08'), '8. Dezember');
  assert.equal(M.stampLine('2026-12-01T18:44:10.000Z'), 'Dienstag, 1. Dezember · 19:44 Uhr');
  assert.equal(M.stampLine('2026-12-01T18:44:10.000Z', {short: true}), 'Di, 1. Dez. · 19:44 Uhr');
  assert.equal(M.clockOf('2026-12-01T08:05:00Z'), '9:05 Uhr');
  assert.equal(M.clockOf('kein Datum'), null);
  assert.equal(M.dayWord('2016-03-14', {year: true}), '14. März 2016');
  assert.deepEqual(M.berlinParts('2026-12-31T23:30:00Z'), {iso: '2027-01-01', time: '00:30'});
  assert.equal(M.berlinParts(''), null);
  assert.equal(M.TIME_ZONE, 'Europe/Berlin');
  // Der Server liefert fertige Ortszeit mit; die Oberfläche nimmt sie zuerst.
  assert.match(M.prepState({status: 'gesendet', confirmedAt: '2026-12-01T18:47:00Z'}).text, /gesendet am 1\. Dezember, 19:47 Uhr/);
  assert.match(M.prepState({status: 'gesendet', confirmedAt: '2026-12-01T18:47:00Z', confirmedLabel: '1. Dezember, 19:47 Uhr'}).text, /gesendet am 1\. Dezember, 19:47 Uhr/);
  assert.match(M.prepState({status: 'begonnen', remainingMinutes: 1}).text, /Es fehlt noch etwa 1 Minute\./);
  assert.match(M.prepState({status: 'begonnen', remainingMinutes: 5}).text, /Es fehlen noch etwa 5 Minuten\./);
  const kit = read('public-patient/kit.mjs');
  assert.match(kit, /m\.scheduledLabel \?\? stampWord\(m\.scheduledFor\)/);
  assert.match(kit, /m\?\.createdLabel \?\? stampWord\(m\?\.createdAt\)/);
  // Kein TT.MM.JJJJ mehr auf der Patientenseite (app.mjs).
  assert.doesNotMatch(read('public-patient/app.mjs'), /germanDate\(/);
});

test('RT1-2: „Zum Inhalt“ ist keine Route; neue Routen ohne Nutzdaten', () => {
  assert.deepEqual(M.routeOf('#main'), {view: 'skip'});
  assert.equal(M.isSkipHash('#main'), true);
  assert.equal(M.isSkipHash('#/'), false);
  assert.deepEqual(M.routeOf('#/unterlagen'), {view: 'docs', step: null});
  assert.deepEqual(M.routeOf('#/unterlagen/gesendet'), {view: 'docs', step: 'gesendet'});
  assert.deepEqual(M.routeOf('#/verschlechtert/text'), {view: 'worse', step: 'text'});
  assert.deepEqual(M.routeOf('#/termin/code'), {view: 'resend'});
  for (const step of ['start', 'person', 'zeichen', 'stelle', 'anliegen', 'termin', 'daten']) assert.deepEqual(M.routeOf(`#/buchen/${step}`), {view: 'book', step});
  assert.equal(M.routeOf('#/verschlechtert/irgendwas').view, 'notfound');
  assert.equal(M.hashOf({view: 'docs'}), '#/unterlagen');
  assert.equal(M.hashOf({view: 'worse', step: 'text'}), '#/verschlechtert/text');
  assert.equal(M.hashOf({view: 'resend'}), '#/termin/code');
  const app = read('public-patient/app.mjs');
  assert.match(app, /if \(route\.view === 'skip'\) \{ history\.replaceState\(history\.state, '', lastHash \?\? '#\/'\); focusMain\(\); return; \}/);
  assert.match(app, /bindSkipLink\(\);/);
  const kit = read('public-patient/kit.mjs');
  assert.match(kit, /export function bindSkipLink/);
  assert.match(kit, /e\.preventDefault\(\); focusMain\(\);/);
});

test('RP1-4: Termine aller Personen des Kontos, nie „Mein Termin“ für eine andere Person', () => {
  const lena = {id: 'appt-l', date: '2027-01-13', start: '11:00', status: 'booked'};
  const mine = {id: 'appt-m', date: '2026-12-03', start: '13:45', status: 'booked'};
  const state = {appointments: [], persons: [{id: 'p1', name: 'Miriam Vogt', relation: 'selbst', active: true, appointments: []}, {id: 'p2', name: 'Lena Vogt', relation: 'kind', active: false, appointments: [lena]}]};
  let list = M.accountAppointments(state, '2026-12-02');
  assert.equal(list.length, 1);
  assert.equal(M.apptOwnerTitle(list[0]), 'Termin für Lena');
  assert.equal(list[0].own, false);
  state.persons[0].appointments = [mine]; state.appointments = [mine];
  list = M.accountAppointments(state, '2026-12-02');
  assert.deepEqual(list.map(e => e.appointment.id), ['appt-m', 'appt-l'], 'nach Zeit sortiert, ohne Doppelte');
  assert.equal(M.apptOwnerTitle(list[0]), 'Mein Termin');
  // Ohne persons[] (Gast): die eigene Liste.
  assert.equal(M.apptOwnerTitle(M.accountAppointments({appointments: [mine]}, '2026-12-02')[0]), 'Mein Termin');
  // Ein begonnener Termin (upcoming:false vom Server) ist nicht mehr „kommend“ (RP1-14).
  assert.deepEqual(M.upcomingOf([{...mine, upcoming: false}], '2026-12-02'), []);
  assert.equal(M.apptState({...mine, started: true}, '2026-12-02').cls, 'past');
  assert.equal(M.firstName('Lena Vogt'), 'Lena');
  const appt = read('public-patient/appointment.mjs');
  assert.match(appt, /`Termin für \$\{other\.name\}`/);
  assert.match(appt, /die Beschwerden von \$\{firstName\(other\.name\)\}/);
});

test('RP1-1: „Für mich“ ist die angemeldete Person; die Person wird ausdrücklich gewählt und mitgesendet', () => {
  const booking = read('public-patient/booking.mjs');
  assert.doesNotMatch(booking, /payload\.patientId = S\.session\.patient\.id/, 'nicht mehr die zuletzt angesehene Person');
  assert.match(booking, /find\(p => p\.relation === 'selbst'\)\?\.id \?\? S\.session\.state\?\.session\?\.ownerId/);
  assert.match(booking, /startIntake', \{kind: 'beschwerden', mode: 'termin_zuerst', \.\.\.\(bound\(\) \? \{personId: b\.personId\} : \{\}\)\}/);
  assert.match(booking, /updateIntake', \{intakeId: b\.intakeId, personId: want\}/);
  assert.match(booking, /\.\.\.\(self \? \{personId: b\.personId\} : \{\}\)\}/, 'bookFromIntake trägt die Person');
  assert.match(booking, /title: 'Für mich', sub: owner\.name/);
  assert.match(booking, /title: `Für \$\{p\.name\}`/);
  assert.match(booking, /forWhomLine\(personName\(\)\)/);
  assert.equal(M.BOOK_TITLES.person, 'Für wen ist der Termin?');
});

test('RD1-5/RT1-13/RP1-9: ein Gedanke je Bildschirm, eigene Überschrift der Warnzeichenliste, Stichwörter', () => {
  assert.equal(M.BOOK_TITLES.start, 'Trifft heute ein Warnzeichen zu?');
  assert.equal(M.BOOK_TITLES.zeichen, 'Welche Warnzeichen treffen zu?');
  assert.deepEqual(M.BOOK_STEPS, ['start', 'anliegen', 'termin', 'daten']);
  const rules = {urgentSigns: {options: [{value: 'fieber', label: 'Fieber …', hint: 'H', childLabel: 'Ihr Kind hat Fieber …', childHint: 'KH'}, {value: 'bein_dick_warm', label: 'Bein', minAge: 16}, {value: 'kind_hinken_fieber', label: 'Ihr Kind hinkt', maxAge: 15}]}};
  assert.deepEqual(M.signOptions(rules, {child: false}).map(o => o.value), ['fieber', 'bein_dick_warm'], 'Kinderpunkte nur im Kinderpfad');
  assert.deepEqual(M.signOptions(rules, {child: true}), [{value: 'fieber', label: 'Ihr Kind hat Fieber …', hint: 'KH'}, {value: 'kind_hinken_fieber', label: 'Ihr Kind hinkt', hint: null}]);
  // Jeder bekannte Code hat ein kurzes Stichwort; der Wortlaut des Servers bleibt vollständig daneben stehen.
  const codes = M.URGENT_GROUPS.flatMap(g => g.codes).filter(c => !['sturz_unfall_heute', 'nach_operation'].includes(c));
  for (const code of codes) assert.ok(M.SIGN_KEYWORDS[code] && M.SIGN_KEYWORDS[code].length <= 52, code);
  for (const text of Object.values(M.SIGN_KEYWORDS)) assert.deepEqual(M.forbiddenIn(text), []);
  const kit = read('public-patient/kit.mjs');
  assert.match(kit, /class: SIGN_KEYWORDS\[o\.value\] \? 'gz-sign-full' : 'gz-sign-key'\}, o\.label\)/, 'voller Wortlaut immer sichtbar');
  assert.match(kit, /export function gateChoice/);
  assert.match(kit, /export function signList/);
  const booking = read('public-patient/booking.mjs');
  assert.match(booking, /start: viewGate, person: viewPerson, zeichen: viewSigns, stelle: viewRegion, anliegen: viewConcern/);
});

test('RP1-2/RP1-3/RD1-4: ein Eskalationsblock, im Testmodus nicht wählbar, kein widersprüchlicher Wortlaut', () => {
  const kit = read('public-patient/kit.mjs');
  assert.match(kit, /export const dialable = /);
  assert.match(kit, /return !\(t\?\.active && t\.dialable !== true\);/);
  assert.match(kit, /export const testCallNote = number => `Im Test nicht wählen – in echt: \$\{number\} anrufen`;/);
  assert.match(kit, /if \(dialable\(\)\) return h\('a', \{class: cls, href/);
  assert.match(kit, /document\.addEventListener\('click', e => \{\s*const link = e\.target instanceof Element \? e\.target\.closest\('a\[href\^="tel:"\]'\) : null;\s*if \(!link \|\| dialable\(\)\) return;\s*e\.preventDefault\(\);/);
  assert.match(kit, /export function escalationPanel/);
  assert.doesNotMatch(kit, /geben wir Ihr Anliegen dringend an das Team weiter/);
  // Buchung und „Nach einer Behandlung …“ nutzen denselben Block und den Wortlaut des Servers (escalation.flow).
  for (const file of ['public-patient/booking.mjs', 'public-patient/short.mjs']) {
    const src = read(file);
    assert.match(src, /escalationPanel\(/, file);
    assert.match(src, /flow\?\.sendLabel/, file);
    assert.doesNotMatch(src, /href: `tel:|href: 'tel:/, `${file}: keine eigenen tel:-Links`);
  }
  assert.match(M.intakeStatus({status: 'eskaliert'}).todo, /heute noch ärztlich ansehen/);
  // Statische Seite: kein Entwicklervermerk in der Notfallzeile (RP1-13, RT1-12).
  const html = read('public-patient/index.html');
  assert.doesNotMatch(html, /ärztlich freizugeben/);
  assert.doesNotMatch(html, /pt-urgent[\s\S]*sr-only[\s\S]*<\/div>\s*<main/);
  assert.match(html, /<span class="pt-urgent-group">/);
});

test('RP1-6/RP1-7/RP1-8/RD1-12: Code erneut zusenden, Absage in der Frist, Kurzwege, zerstörende Aktion', () => {
  const appt = read('public-patient/appointment.mjs');
  assert.match(appt, /api\.action\('resendManageCode', \{contact, birthDate: birth\.iso\}\)/);
  assert.match(appt, /label: 'Code erneut zusenden'/);
  assert.match(appt, /direct\.cancel \? cancel\(a\) : wish\(a, 'absagen'/, 'in der Frist ohne Bestätigungsdialog direkt zum Wunsch');
  assert.match(appt, /direct\.cancel \? 'Termin absagen' : 'Absage anfragen'/);
  assert.match(appt, /confirmLabel: 'Ja, absagen', cancelLabel: 'Termin behalten', fk: 'gz-cancel-confirm', danger: true/);
  const kit = read('public-patient/kit.mjs');
  assert.match(kit, /variant: danger \? 'primary' : 'secondary'/);
  assert.match(kit, /variant: danger \? 'danger' : 'primary'/);
  const short = read('public-patient/short.mjs');
  assert.match(short, /api\.action\('sendDocuments'/);
  assert.match(short, /api\.action\('reportChange'/);
  assert.doesNotMatch(short, /identity\.contact\.preference|concern\.priorExams|concern\.side/, 'keine sachfremden Pflichtfragen');
  assert.match(M.uploadLimitText(null), /höchstens 2 MB je Datei, bis zu 5 Dateien/);
  assert.match(M.uploadLimitText({uploads: {maxBytes: 10 * 1024 * 1024, maxPerIntake: 3}}), /höchstens 10 MB je Datei, bis zu 3 Dateien/);
  const app = read('public-patient/app.mjs');
  assert.match(app, /if \(tile === 'unterlagen'\) \{ go\(\{view: 'docs'\}/);
  assert.match(app, /if \(tile === 'nach_behandlung'\) \{ go\(\{view: 'worse'\}/);
});

test('RT1-5/RT1-8/RT1-3: neuer Testlauf, Sitzung beendet, Startlink leert das Fenster; Demo zurücksetzen', () => {
  const app = read('public-patient/app.mjs');
  assert.match(app, /document\.addEventListener\('visibilitychange', checkRun\);/);
  assert.match(app, /window\.addEventListener\('focus', checkRun\);/);
  assert.match(app, /runSig\(now\) === S\.runSig\) return;\s*try \{ sessionStorage\.clear\(\); \}/);
  // Statische Demo: dieselbe Adresse über pageUrl (public-patient/paths.mjs; auf dem Server unverändert /patient?neu=1).
  assert.match(app, /location\.replace\(pageUrl\('\/patient\?neu=1'\)\);/);
  assert.match(app, /if \(!params\.has\('neu'\)\) return;\s*try \{ sessionStorage\.clear\(\); \}/);
  assert.match(app, /const el = document\.querySelector\(opts\.focus\) \?\? root\.querySelector\('h1'\);/);
  assert.match(app, /fk: 'gz-expired', role: 'status'/);
  // Kursversion: statt der Testleitung „Demo zurücksetzen“ im Fuß (Rückfrage, Fensterspeicher leeren, frische Startseite).
  const course = read('public-patient/course.mjs');
  assert.match(course, /confirmDialog\(\{title: 'Demo zurücksetzen\?'/);
  assert.match(course, /await api\.demoReset\(\);/);
  assert.match(course, /try \{ sessionStorage\.clear\(\); \} catch \{ \/\* ohne Speicher \*\/ \}\s*location\.replace\(pageUrl\('\/patient\?neu=1'\)\);/);
  assert.doesNotMatch(app + read('public-patient/api.mjs'), /testlead\.mjs|'\/api\/state'|'\/api\/actions'/);
});

test('RD1-1/RD1-2/RD1-7/RD1-13/RP1-12/RP1-16: Gestaltung – keine Strichelung, Zeichen an Aufklappern, eigene Kontrollen', () => {
  const css = read('public-patient/patient.css');
  assert.doesNotMatch(css, /dashed/, 'keine Strichelung mehr im System (RD1-27)');
  assert.deepEqual(css.split('\n').filter(line => /stroke-dasharray/.test(line) && /\.pt-/.test(line)), [], 'Figur, Zonen und Fadenkreuz ohne gestrichelte Linien');
  assert.doesNotMatch(css, /pt-figure-eye|pt-figure-hair/);
  assert.match(css, /\.pt-area \{ fill: transparent; stroke: none;/);
  assert.match(css, /details\.pt-details > summary::after, \.pt-more > summary::after/);
  assert.match(css, /\.pt-choice input\[type="radio"\], \.pt-choice input\[type="checkbox"\] \{ appearance: none;[^}]*width: 1\.35em; height: 1\.35em;/);
  assert.match(css, /@media \(max-height: 44em\) \{ \.pt-bar \{ position: static;/);
  assert.match(css, /\.pt-urgent-group \{ display: inline-flex;[^}]*white-space: nowrap;/);
  assert.doesNotMatch(css, /\.pt-urgent-inner \{[^}]*flex-wrap: nowrap/);
  assert.match(css, /\.gz-call--primary \{ min-height: 72px; background: var\(--red\);/);
  assert.match(css, /\.btn-danger \{ color: var\(--red-dark\);/);
  assert.match(css, /\.gz-offline \{[^}]*background: var\(--ochre-tint\)/);
  // Figur ohne Gesicht: keine Augen-, Nasen- oder Mundpfade im Baustein.
  const kit = read('public-patient/kit.mjs');
  assert.doesNotMatch(kit, /pt-figure-eye|pt-figure-hair|l-1 3\.5 h2/);
  assert.match(kit, /class: 'pt-figure-joint'/);
  assert.match(kit, /const NECK_BOX = '20 -16 60 45';/);
  // Jede Zonenmitte der Regionalansichten Hüfte und Rücken liegt weiter im Rahmen 0–100 (Umriss passt zur Geometrie).
  assert.ok(M.REGIONAL_OUTLINES['huefte-vorne'].some(([k]) => k === 'g'), 'Hüfte: Gegenseite angedeutet');
  assert.ok(M.REGIONAL_OUTLINES.ruecken.some(([k]) => k === 'h'), 'Nacken: Hinterkopf im Ausschnitt');
});
