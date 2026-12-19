// Runde 12, Prüfschleife 2, Fixer G2 (Portal): Befunde aus docs/R12-REVIEW-DESIGN-2.md (RD2), -PATIENT-2.md (RP2) und -TEST-2.md (RT2).
// Geprüft wird am Quelltext und an den reinen Funktionen von model.mjs; das Verhalten im Browser prüfen journey-check.mjs und check.mjs --portal.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as M from '../public-patient/model.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const kit = read('public-patient/kit.mjs');
const css = read('public-patient/patient.css');
const short = read('public-patient/short.mjs');
const app = read('public-patient/app.mjs');
const booking = read('public-patient/booking.mjs');
const appointment = read('public-patient/appointment.mjs');

test('RT2-1: „Nach einer Behandlung“ – jeder Schritt ist eine Route, auch das Tor; der Stand liegt im Fensterspeicher', () => {
  for (const step of ['tor', 'zeichen', 'text', 'dringend', 'gesendet']) {
    assert.equal(M.isSafeRoute(`#/verschlechtert/${step}`), true, step);
    assert.deepEqual(M.routeOf(`#/verschlechtert/${step}`), {view: 'worse', step});
    assert.equal(M.hashOf({view: 'worse', step}), `#/verschlechtert/${step}`);
  }
  assert.deepEqual(M.routeOf('#/verschlechtert/irgendwas'), {view: 'notfound'});
  assert.match(short, /const keepWorse = \(\) => \{ const w = W\(\); if \(w\) memo\.setJson\('worse'/);
  assert.match(short, /const w = S\.worse \?\?= newWorse\(\);/);
  assert.match(short, /const wstep = \(to, opts\) => \{[^\n]*keepWorse\(\); go\(/);
  // Nutzdaten nie in der Adresse: Routen bleiben feste Wörter.
  assert.equal(M.isSafeRoute('#/verschlechtert/text?x=1'), false);
});

test('RD2-3: Notruf im Testmodus in Betriebsgestalt – Knopf statt Kasten, ein Tipp öffnet nur den Hinweis, nie tel:', () => {
  assert.match(kit, /return h\('button', \{type: 'button', class: `\$\{cls\} gz-call--test`, 'data-fk': key, 'data-test-call': 'true', 'aria-haspopup': 'dialog', onclick: \(\) => testCallSheet\(number\)\}/);
  assert.match(kit, /title: 'Testversion – bitte nicht wählen'/);
  assert.match(kit, /`In echt: \$\{number\} anrufen`/);
  // Keine weiße Testfassung mehr: Die rote Fläche des Hauptrufs gilt in beiden Betriebsarten.
  assert.doesNotMatch(css, /\.gz-call--test \{[^}]*background: var\(--surface\)/);
  assert.match(css, /\.gz-call--primary \{[^}]*background: var\(--red\); color: var\(--on-red\)/);
  // Der Hinweis steht einmal unter den Knöpfen, nicht in jedem Knopf.
  assert.match(kit, /'data-fk': 'gz-call-testnote'/);
  const testBranch = kit.slice(kit.indexOf('export function callAction'), kit.indexOf('// Inhalt des Testbands'));
  assert.equal((testBranch.match(/href/g) ?? []).length >= 1, true);
  assert.doesNotMatch(testBranch.split('if (dialable())')[1].split('\n')[1], /href/, 'Testzweig ohne href');
});

test('RD1-17/RD2-12: Kopf – Band mit Kurzform, Marke als Bildzeichen plus gesetzter Name, Notfallzeile einzeilig', () => {
  assert.match(kit, /export function testBandNodes\(notice\)/);
  assert.match(kit, /class: 'gz-band-short', 'aria-hidden': 'true'\}, ' · nur erfundene Daten'/);
  for (const file of ['public-patient/index.html', 'public-patient/vorbereitung.html']) {
    const html = read(file);
    assert.match(html, /<span class="pt-brand-mark"><img src="\/logo\.png" alt=""/, file);
    assert.match(html, /<span class="pt-brand-name">Gelenkzentrum Jena<\/span>/, file);
    assert.match(html, /aria-label="Gelenkzentrum Jena – zur (Startseite|Patientenseite)"/, file);
  }
  assert.match(css, /\.gz-band-long \{ position: absolute; width: 1px;/);
  assert.match(css, /@media \(max-width: 1023px\) \{ \.pt-urgent-test \{ position: absolute;/);
  assert.match(css, /html\[data-test-mode="1"\] \.pt-urgent a\[href\^="tel:"\] \{ pointer-events: none;/, 'RP2-11');
});

test('RT2-4: Fokus nach dem Senden – Abschlussüberschriften sind fokussierbar, dazu eine Ansage', () => {
  assert.match(kit, /h\(heading, \{tabindex: heading === 'h1' \? '-1' : null\}, title\)/);
  assert.match(short, /announce\(D\.done\.count === 1 \? 'Gesendet\. Ihre Unterlage ist bei der Praxis\.'/);
  assert.match(short, /announce\('Gesendet\. Ihre Meldung ist bei der Praxis\.'\)/);
  assert.match(app, /announce\('Gesendet\. Ihre Frage ist bei der Praxis\.'\)/);
});

test('RT2-5: Sitzungsende – ein Baustein mit Rückweg; nie „noch einmal versuchen“, nie „kein Termin frei“', () => {
  for (const code of ['SESSION_EXPIRED', 'PATIENT_SESSION']) assert.equal(M.isSessionError({code, status: 401}), true, code);
  assert.equal(M.isSessionError({status: 401}), true);
  assert.equal(M.isSessionError({code: 'TIME_CONFLICT', status: 409}), false);
  for (const code of ['SESSION_EXPIRED', 'PATIENT_SESSION']) assert.doesNotMatch(M.errorText({code, status: 401}, 'submit'), /noch einmal|wurde noch nicht gesendet/, code);
  assert.match(kit, /export function sessionEndedNotice\(/);
  assert.match(kit, /fk: 'gz-session-ended', role: 'status', focusable: true, title: 'Ihre Sitzung ist beendet\.'/);
  assert.match(kit, /label: 'Wieder anmelden', variant: 'primary', fk: 'gz-session-login'/);
  assert.match(kit, /label: 'Termin mit Buchungscode öffnen', variant: 'primary', fk: 'gz-session-code'/);
  assert.equal((short.match(/isSessionError\(error\)/g) ?? []).length >= 4, true, 'Unterlagen, Liste, Text, dringend');
  assert.match(short, /error\?\.details\?\.relogin === 'code'/, 'Rückweg nach details.relogin des Servers');
  assert.equal((appointment.match(/if \(isSessionError\(error\)\) \{ sessionGone\(a\.id\)/g) ?? []).length, 2, 'Verschieben: Laden und Senden');
  assert.match(appointment, /fk: 'gz-expired', role: 'status', focusable: true/);
});

test('RT2-2: Konto bucht für das eigene Kind – Vertretung vorbelegt und als Zeile gezeigt statt gefragt', () => {
  assert.match(booking, /function prefillRep\(b\)/);
  assert.match(booking, /person\.relation === 'kind' \? 'elternteil' : 'andere'/);
  assert.match(booking, /'data-fk': 'gz-rep-known'/);
  assert.match(booking, /'Sie buchen als '/);
  assert.match(booking, /fk: 'gz-rep-change'/);
  // Person aus dem Konto: Name und Geburtsdatum werden nicht erneut verlangt.
  assert.deepEqual(M.validateBooking({'identity.contact.email': 'a@b.test'}, {bookedFor: 'selbst', loggedIn: true, privacyAck: true}), []);
});

test('RD2-5/RD2-6/RD2-8/RD2-10/RD2-19: Raster, kompakte Leiste, weiche Zonen, Dateiwahl, Tagesstreifen', () => {
  assert.match(css, /@media \(min-width: 768px\) \{ \.gz-answers--grid \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); \} \}/);
  assert.match(css, /\.gz-answers--grid \.gz-answer:not\(\[aria-pressed="true"\]\) \.gz-answer-go \{ display: none; \}/);
  assert.doesNotMatch(booking, /pt-bar--stack/, 'Folgetermin ohne gestapelte Leiste');
  assert.doesNotMatch(appointment.slice(appointment.indexOf('export function renderReschedule')), /pt-bar--stack/, 'Verschieben ohne gestapelte Leiste');
  assert.match(css, /\.pt-area \{ fill: transparent; stroke: none; cursor: pointer; rx: 50%; ry: 50%; \}/);
  assert.match(short, /h\('input', \{class: 'gz-file', id: 'doc-file'/);
  assert.match(short, /h\('label', \{class: 'btn gz-filebtn', for: 'doc-file'/);
  assert.match(css, /\.gz-days\.is-more \{/);
});

test('RT2-6/RT2-7/RT2-8/RT2-10/RD2-9/RD2-18/RD2-20: kleine Punkte', () => {
  assert.match(appointment, /simMessage\(\{kind: 'code'[^\n]*\{heading: 'h2'\}\)/, 'kein Sprung h1 → h3');
  assert.match(short, /legend: 'Welche Warnzeichen treffen zu\?', legendHidden: true/);
  assert.match(kit, /class: legendHidden \? 'sr-only' : 'pt-label'/);
  assert.match(app, /setInterval\(\(\) => \{ if \(document\.visibilityState === 'visible'\) checkRun\(\); \}, RUN_CHECK_MS\)/);
  assert.match(app, /const RUN_CHECK_MS = 20000;/);
  assert.match(short, /memo\.setJson\('docs', \{note: D\.note/);
  assert.match(short, /'data-fk': 'gz-docs-reselect'/);
  assert.match(app, /function viewQuestionSent\(\)/);
  assert.match(kit, /export function clearFieldError\(id\)/);
  assert.match(app, /d\.letters\.length \+ d\.agreements\.length === 0 \? h\('p'/);
  // RP2-3: ohne Treffer kein Knopf, der mit einem Code öffnet.
  assert.match(appointment, /r\.sim\.code \? btn\(\{label: 'Termin mit diesem Code öffnen'/);
  // RP2-1: Statuswort wie der Server; nie „wenn es schlimmer wird“ bei eskaliert.
  assert.equal(M.intakeStatus({status: 'eskaliert'}).word, 'bei der Praxis – ersetzt keinen Anruf');
  assert.doesNotMatch(JSON.stringify(M.intakeStatus({status: 'eskaliert'})), /schlimmer/);
});
