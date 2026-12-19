// Runde 12 – Paket V: Vorbereitung im neuen Gestaltungssystem, Gast-Einstieg, Testmodus, ehrliches Speichern, Browser-Zurück, Seitentitel,
// Kennzeichen „Testbuchung“ in der Praxis. Reine Funktionen aus src/prep-paths.mjs und Quelltextprüfungen der Browsermodule
// (die Abläufe selbst prüft scripts/browser/journey-check.mjs im echten Browser). Nur synthetische Daten.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as PP from '../src/prep-paths.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const PREP = read('public-patient/prep.mjs');
const CSS = read('public-patient/prep.css');
const HTML = read('public-patient/vorbereitung.html');
const COMPANION = read('public-patient/companion.mjs');

test('Testmodus wird nur über die API gelesen (settings.portal.testMode bzw. settings.testRun.active)', () => {
  assert.equal(PP.testModeOf(null), false);
  assert.equal(PP.testModeOf({portal: {}, testRun: {active: false}}), false);
  assert.equal(PP.testModeOf({portal: {testMode: true}}), true);
  assert.equal(PP.testModeOf({testRun: {active: true}}), true);
  assert.equal(PP.testNoticeOf({testRun: {active: false, notice: 'x'}}), null);
  assert.equal(PP.testNoticeOf({testRun: {active: true}}), 'Testumgebung – bitte erfundene Daten, keine echten Gesundheitsdaten.');
  assert.equal(PP.testNoticeOf({testRun: {active: true, notice: 'Eigener Wortlaut.'}}), 'Eigener Wortlaut.');
  assert.equal(PP.TEST_ACK_LABEL, 'Verstanden – ich gebe nur erfundene Angaben ein');
  assert.match(PP.TEST_FREETEXT_HINT, /erfundene Angaben/);
});

test('T12-16: Leerlaufsperre 10 Minuten, im Testmodus 30 (Vorgabe des Servers, begrenzt)', () => {
  assert.equal(PP.idleLockMinutesOf({}), 10);
  assert.equal(PP.idleLockMinutesOf({testRun: {active: true}}), 30);
  assert.equal(PP.idleLockMinutesOf({testRun: {active: true, idleLockMinutes: 45}}), 45);
  assert.equal(PP.idleLockMinutesOf({testRun: {active: true, idleLockMinutes: 100000}}), 240);
  assert.equal(PP.idleLockMinutesOf({testRun: {active: false, idleLockMinutes: 45}}), 10);
});

test('Z2: Routen – ein Einstieg je Termin (#/termin/<id>), Startlinks A–D, unbekannte Pfade', () => {
  assert.deepEqual(PP.parsePrepRoute('#/termin/appt-prep-1'), {name: 'termin', appointmentId: 'appt-prep-1'});
  assert.deepEqual(PP.parsePrepRoute('#/start/B'), {name: 'start', key: 'B'});
  assert.deepEqual(PP.parsePrepRoute(''), {name: 'start', key: null});
  assert.deepEqual(PP.parsePrepRoute('#/'), {name: 'start', key: null});
  assert.equal(PP.parsePrepRoute('#/frage').name, 'frage');
  assert.equal(PP.parsePrepRoute('#/hinweis').name, 'hinweis');
  assert.equal(PP.parsePrepRoute('#/start/Z').name, 'unknown');
  assert.equal(PP.parsePrepRoute('#/termin/../../etc').name, 'unknown');
  assert.equal(PP.isPrepRoute('#/pruefen'), true);
  assert.equal(PP.isPrepRoute('#/irgendwas'), false);
});

test('Z2: Termin der Vorbereitung – genannter Termin, sonst der der Demo-Person, sonst der nächste ab morgen', () => {
  const appts = [{id: 'a1', status: 'booked', date: '2026-12-08', start: '09:00'}, {id: 'a2', status: 'booked', date: '2026-12-03', start: '10:00'},
    {id: 'heute', status: 'booked', date: '2026-12-01', start: '11:30'}, {id: 'weg', status: 'cancelled', date: '2026-12-09', start: '08:00'}];
  assert.equal(PP.prepTarget(appts, {today: '2026-12-01'}).id, 'a2');
  assert.equal(PP.prepTarget(appts, {today: '2026-12-01', preferredId: 'a1'}).id, 'a1');
  assert.equal(PP.prepTarget(appts, {today: '2026-12-01', appointmentId: 'a1'}).id, 'a1');
  // Ein ausdrücklich genannter Termin wird nie durch einen anderen ersetzt (kein fremder, kein vergangener, kein abgesagter).
  assert.equal(PP.prepTarget(appts, {today: '2026-12-01', appointmentId: 'fremd'}), null);
  assert.equal(PP.prepTarget(appts, {today: '2026-12-01', appointmentId: 'heute'}), null);
  assert.equal(PP.prepTargetProblem(appts, 'fremd', '2026-12-01'), 'fremd');
  assert.equal(PP.prepTargetProblem(appts, 'heute', '2026-12-01'), 'vorbei');
  assert.equal(PP.prepTargetProblem(appts, 'weg', '2026-12-01'), 'abgesagt');
  assert.equal(PP.prepTargetProblem(appts, 'a1', '2026-12-01'), null);
  assert.equal(PP.prepTarget([], {today: '2026-12-01'}), null);
});

test('T12-10: Seitentitel je Schritt – beginnt mit der Überschrift, nennt Frage und Schritt', () => {
  assert.equal(PP.prepPageTitle({heading: 'Ihr rechtes Knie', detail: 'Seit wann haben Sie die Beschwerden?', step: 4, total: 6}),
    'Ihr rechtes Knie – Seit wann haben Sie die Beschwerden? – Schritt 4 von 6 – Termin vorbereiten – Gelenkzentrum Jena');
  assert.equal(PP.prepPageTitle({heading: 'Stimmt das so?', step: 6, total: 6}), 'Stimmt das so? – Schritt 6 von 6 – Termin vorbereiten – Gelenkzentrum Jena');
  assert.equal(PP.prepPageTitle({}), 'Termin vorbereiten – Gelenkzentrum Jena');
  assert.equal(PP.prepPageTitle({heading: 'Termin vorbereiten'}), 'Termin vorbereiten – Gelenkzentrum Jena');
  const long = PP.prepPageTitle({heading: 'Wichtig vorab', detail: 'x'.repeat(200)});
  assert.ok(long.length < 140 && long.includes('…'));
  assert.doesNotMatch(PP.prepPageTitle({heading: undefined, detail: null}), /undefined|null/);
});

test('T12-6/T12-11: Speicherzeile sagt nie „gespeichert“, wenn es nicht stimmt', () => {
  assert.deepEqual(PP.saveStatus({saving: true, savedAt: '13:59'}), {tone: 'busy', text: 'Wird gespeichert …'});
  // Auswahl getroffen, Speicherung läuft gleich an: nicht die Uhrzeit des vorigen Bildschirms zeigen.
  assert.equal(PP.saveStatus({dirty: true, savedAt: '13:59'}).tone, 'busy');
  assert.deepEqual(PP.saveStatus({savedAt: '14:02'}), {tone: 'ok', text: 'Gespeichert um 14:02'});
  assert.equal(PP.saveStatus({failed: true, savedAt: '14:02'}).tone, 'error');
  assert.match(PP.saveStatus({failed: true, dirty: true}).text, /Noch nicht gespeichert/);
  assert.match(PP.saveStatus({failed: true, offline: true}).text, /Keine Verbindung/);
  assert.match(PP.saveStatus({offline: true, savedAt: '14:02'}).text, /Keine Verbindung/);
  // Warnzeichen und Sicherheitsblock: erst mit „Weiter“ – und das steht da.
  assert.equal(PP.saveStatus({onNext: true, dirty: true, savedAt: '14:02'}).text, 'Diese Antwort wird mit „Weiter“ gespeichert.');
  assert.equal(PP.saveStatus({onNext: true}).text, 'Diese Antwort wird mit „Weiter“ gespeichert.');
  assert.equal(PP.saveStatus({onNext: true, savedAt: '14:02'}).tone, 'ok');
  assert.match(PP.saveStatus({}).text, /als Entwurf gespeichert\. Die Praxis sieht sie erst nach dem Senden/);
  assert.doesNotMatch(PP.saveStatus({}).text, /sofort|nur in diesem Fenster/i);
  assert.match(PP.saveStatus({submitted: true}).text, /erst mit dem Bestätigen an die Praxis gesendet/);
});

test('T12-6: Speichern je Auswahl gilt für alles außer Warnzeichen, Rückfragen und Sicherheitsblock', () => {
  assert.equal(PP.savesOnNext({field: 'concern.urgentSigns'}), true);
  assert.equal(PP.savesOnNext({field: 'prep.textWarningRecheck'}), true);
  assert.equal(PP.savesOnNext({field: 'prep.neuroRecheck'}), true);
  assert.equal(PP.savesOnNext({field: 'concern.bloodThinner', screen: 'sicherheit'}), true);
  assert.equal(PP.savesOnNext({field: 'concern.since', screen: 'zeit-s1'}), false);
  assert.equal(PP.savesOnNext({field: 'concern.goal'}), false);
  assert.equal(PP.savesOnNext(null), false);
});

test('T12-7: Browser-Zurück führt zur vorigen Frage – Verlauf als Stapel', () => {
  assert.deepEqual(PP.historyMove(['q1', 'q2'], 'q3', 'q2'), {stack: ['q1'], current: 'q2', direction: 'back'});
  assert.deepEqual(PP.historyMove(['q1', 'q2'], 'q3', 'q1'), {stack: [], current: 'q1', direction: 'back'});
  // Vor-Taste nach einem Schritt zurück: die aktuelle Frage kommt wieder auf den Stapel.
  assert.deepEqual(PP.historyMove(['q1'], 'q2', 'q3'), {stack: ['q1', 'q2'], current: 'q3', direction: 'forward'});
  assert.deepEqual(PP.historyMove(['q1'], 'q2', 'q2'), {stack: ['q1'], current: 'q2', direction: 'same'});
  assert.deepEqual(PP.historyMove(['q1'], 'q2', null), {stack: ['q1'], current: 'q2', direction: 'same'});
  const stack = ['q1'];
  PP.historyMove(stack, 'q2', 'q1');
  assert.deepEqual(stack, ['q1'], 'Eingabe bleibt unverändert');
});

test('Gelenklinie: sechs Punkte, Zustand je Punkt; im Abschluss alle erledigt', () => {
  const sections = PP.PROGRESS_KEYS.map(key => ({key, short: key, title: key}));
  assert.deepEqual(PP.jointSteps(sections, 3).map(s => s.state), ['done', 'done', 'done', 'now', 'open', 'open']);
  assert.deepEqual(PP.jointSteps(sections, 0).map(s => s.state), ['now', 'open', 'open', 'open', 'open', 'open']);
  assert.ok(PP.jointSteps(sections, 5, {complete: true}).every(s => s.state === 'done'));
  assert.deepEqual(PP.jointSteps(null, 0), []);
});

test('Terminkarte: ein Datumsformat („Dienstag, 8. Dezember · 9:00 Uhr“), Dauer in Worten', () => {
  const t = PP.appointmentCardText({date: '2026-12-08', start: '09:00', end: '09:45'});
  assert.equal(t.long, 'Dienstag, 8. Dezember · 9:00 Uhr');
  assert.equal(t.short, 'Di, 8. Dez. · 9:00 Uhr');
  assert.equal(t.duration, 'etwa 45 Minuten');
  assert.equal(PP.appointmentCardText({date: '2027-05-03', start: '14:30'}).short, 'Mo, 3. Mai · 14:30 Uhr');
  assert.equal(PP.appointmentCardText({date: 'kaputt'}), null);
  assert.equal(PP.appointmentCardText(null), null);
  // Texte des Servers haben Vorrang (docs/API.md: weekdayLabel, timeLabel, address).
  const server = PP.appointmentCardText({date: '2026-12-08', start: '09:00', weekdayLabel: 'Dienstag', timeLabel: '9:00 Uhr', address: 'Philosophenweg 32, Jena'});
  assert.equal(server.address, 'Philosophenweg 32, Jena');
  assert.doesNotMatch(JSON.stringify(t), /undefined|NaN/);
});

test('Anrede ohne Vornamen allein; keine Entwicklertexte im Testmodus (Muster)', () => {
  assert.equal(PP.greeting('Ilka Brandt'), 'Guten Tag, Ilka Brandt.');
  assert.equal(PP.greeting(''), 'Guten Tag.');
  for (const text of ['Demo-Wortlaut, ärztlich noch nicht freigegeben.', '(Demo-Text, fachlich zu prüfen)', 'Demo-Anmeldung', 'undefined–undefined Uhr']) assert.match(text, PP.DEV_TEXT_PATTERN);
  assert.doesNotMatch('Testumgebung – bitte erfundene Daten, keine echten Gesundheitsdaten.', PP.DEV_TEXT_PATTERN);
});

test('Vorbereitung im Browser: ein Ablauf, Gast-Einstieg über die Sitzung, neue Sitzung bei Personenwechsel', () => {
  // Einstieg aus Buchung und „Mein Termin“; Rückweg dorthin (docs/R12-JOURNEYS.md, Schnittstellenregel).
  assert.match(PREP, /route\.name === 'termin'/);
  assert.match(PREP, /openPreparation\(\{appointmentId: route\.appointmentId, create: true\}\)/);
  assert.match(PREP, /`\/patient#\/termin\/\$\{a\.id\}`/);
  // Die alte zweite Vorbereitung (prepareVisit) wird von dieser Seite nie ausgelöst.
  assert.doesNotMatch(PREP, /prepareVisit/);
  // Startlink für eine andere Person beendet zuerst die Sitzung; beendete Sitzung zeigt nichts mehr an.
  assert.match(PREP, /flow\.patientId !== R\.state\.patient\.id\) \{ await leaveSession\(\)/);
  // R12 Prüfschleife 1 (RT1-7): abgelaufen (SESSION_EXPIRED) führt auf die Seite mit Rückweg, jede andere 401 auf „Sitzung beendet“.
  assert.match(PREP, /error\.code === 'SESSION_EXPIRED'\) \{[\s\S]{0,120}sessionExpired\(\)/);
  assert.match(PREP, /error\.status === 401 \|\| error\.code === 'PATIENT_SESSION'\) \{[\s\S]{0,120}sessionEnded\(\)/);
  assert.match(PREP, /function resetWindow\(\)/);
  // Kein Modellaufruf und kein eigener Netzaufruf von dieser Seite (alles über api.mjs an den eigenen Server).
  assert.doesNotMatch(PREP, /summarizePreparation|\bfetch\(|XMLHttpRequest|sendBeacon/);
});

test('Testmodus in der Oberfläche: keine Personenauswahl, Bestätigung vor dem Start, Hinweis an Freitext, Autofill aus', () => {
  assert.match(PREP, /const flows = testMode\(\) \? \[\] : demoFlows\(\);/);
  assert.match(PREP, /PP\.TEST_ACK_LABEL/);
  assert.match(PREP, /needsAck\(\) \? '#\/hinweis' : '#\/willkommen'/);
  assert.match(PREP, /S\.freeTextNote = testMode\(\) \?/);
  assert.match(PREP, /el\.setAttribute\('autocomplete', 'off'\)/);
  // Entwicklervermerke nur über demoNote() (im Testmodus leer).
  assert.equal((PREP.match(/'Demo-Wortlaut, ärztlich noch nicht freigegeben\.'/g) ?? []).length, 1);
  // Kennzeichen einmal im Kopf; der Hinweis der Testumgebung dauerhaft, die Notfallzeile neutral, ohne Entwicklervermerk (RP1-13).
  assert.equal((HTML.match(/class="pt-brand-tag"/g) ?? []).length, 1);
  assert.match(HTML, /id="gz-testband"[^>]*hidden/);
  assert.match(HTML, /Notfall:<\/strong>.*tel:112.*Bereitschaft.*tel:116117/s);
  assert.doesNotMatch(HTML, /ärztlich freizugeben|Patientenbetrieb/);
  // Notfallzeile im selben Wortlaut wie auf /patient (index.html).
  const urgent = html => /<div class="pt-urgent"[\s\S]*?<\/div>/.exec(html)?.[0].replace(/\s+/g, ' ');
  assert.equal(urgent(HTML), urgent(read('public-patient/index.html')));
  assert.doesNotMatch(HTML, /Demo-Text|fachlich zu prüfen|pt-demo-band/);
  assert.match(HTML, /<meta name="color-scheme" content="light dark">/);
  assert.match(HTML, /tokens\.css[\s\S]*patient\.css[\s\S]*prep\.css/);
});

test('Speichern je Auswahl, Rückmeldung bei langsamer Verbindung, Browser-Zurück, Seitentitel im Quelltext', () => {
  assert.match(PREP, /else touch\(item, opts\?\.silent \? 900 : 350\)/);
  assert.match(PREP, /saveGroup\(screenItems\(head\), \{skip: false, quiet: true\}\)/);
  assert.match(PREP, /const SLOW_MS = 400;/);
  assert.match(PREP, /setAttribute\('aria-busy', 'true'\)/);
  assert.match(PREP, /history\.pushState\(entry, '', '#\/frage'\)/);
  assert.match(PREP, /PP\.historyMove\(R\.history, R\.current, target\)/);
  assert.match(PREP, /document\.title = PP\?\.prepPageTitle/);
  assert.doesNotMatch(PREP, /Antworten werden sofort gespeichert|Jede Antwort wird sofort gespeichert/);
  // T12-17: die Warnzeichen-Radiogruppe trägt kein aria-pressed.
  assert.doesNotMatch(PREP, /role: 'radio'[^\n]*'aria-pressed'/);
});

test('T12-8: sichtbarer Tastaturhinweis an der Körperkarte nur bei Tastaturfokus', () => {
  assert.match(PREP, /Mit den Pfeiltasten den Bereich wählen, mit der Eingabetaste vergrößern/);
  assert.match(CSS, /\.pp-keyhint \{ display: none;/);
  assert.match(CSS, /\.pp-keyfigure:has\(:focus-visible\) \+ \.pp-keyhint/);
});

test('Gestaltungssystem: prep.css nur mit Tokens, keine Endlosanimation, Begleiter ohne Gesicht, Rot nur für Warnzeichen und Fehler', () => {
  assert.equal((CSS.match(/#[0-9A-Fa-f]{3,8}\b/g) ?? []).length, 0, 'keine Hex-Farben in prep.css');
  assert.doesNotMatch(CSS, /rgba?\(/);
  assert.doesNotMatch(CSS, /infinite/);
  assert.doesNotMatch(COMPANION, /eyes|mouth|blink/i);
  assert.match(COMPANION, /pc-avatar-dot/);
  // Rot nur an Eskalation und Fehlerzustand der Speicherzeile.
  const red = CSS.split('\n').filter(line => /var\(--red/.test(line));
  assert.ok(red.length > 0 && red.every(line => /\.pp-esc|\.pp-saved\.is-error|\.pp-call-urgent/.test(line)), red.join('\n'));
  assert.doesNotMatch(CSS.split('\n').filter(line => /\.pp-mark/.test(line)).join('\n'), /--red/);
  // Bewegung nur bei erlaubter Animation; Dauern aus den Tokens.
  for (const m of CSS.matchAll(/animation: ([^;]+);/g)) assert.match(m[1], /var\(--d-[1-4]\)/);
  assert.match(CSS, /forced-colors: active/);
});
