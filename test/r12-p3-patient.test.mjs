// Runde 12, Prüfschleife 3, Fixer P3 (Patientenseite): Befunde aus docs/R12-REVIEW-3.md (R3-*, RD1-5, RT2-4).
// Quelltextprüfungen der Seiten /patient und /patient/vorbereitung; das Verhalten im Browser prüfen scripts/browser/journey-check.mjs (Abschnitt Q)
// (Browserabschnitte im Prototyp). Nur synthetische Angaben.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const PREP = read('public-patient/prep.mjs');
const SHORT = read('public-patient/short.mjs');
const BOOK = read('public-patient/booking.mjs');
const APPT = read('public-patient/appointment.mjs');
const KIT = read('public-patient/kit.mjs');

// Den Rumpf einer Funktion im Quelltext ausschneiden (bis zur nächsten Funktion auf oberster Ebene).
const fnBody = (src, name) => {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `Funktion ${name} fehlt`);
  const rest = src.slice(start + 1);
  const end = rest.search(/\n(?:async )?function |\nconst [A-Za-z_]+ = /);
  return src.slice(start, end < 0 ? undefined : start + 1 + end);
};

test('R3-1: „Nein, heute nichts davon – weiter“ über der Warnzeichenliste setzt „keine“, bevor es weitergeht', () => {
  const body = fnBody(PREP, 'urgentSignList');
  // Der obere Knopf bekommt eine Hülle, die den Wert setzt; erst dann ruft sie den Weiter-Schritt.
  assert.match(body, /const none = onNone \? \(\) => \{ values\[item\.field\] = \['keine'\]; values\.unknown = \[\]; R\.urgentList = false; R\.notice = null; onNone\(\); \} : null;/);
  assert.match(body, /fkPrefix: 'pt-urgent', onNone: none,/);
  assert.doesNotMatch(body, /fkPrefix: 'pt-urgent', onNone,/);
  // Das Tor setzt den Wert wie bisher (gleiches Verhalten an beiden Stellen).
  assert.match(fnBody(PREP, 'urgentGate'), /onNone: \(\) => \{ values\['concern\.urgentSigns'\] = \['keine'\]; values\.unknown = \[\];/);
  // Der gemeinsame Baustein ruft onNone für den oberen Knopf (Buchung und Vorbereitung).
  assert.match(KIT, /'data-fk': `\$\{fkPrefix\}-none-top`, onclick: onNone/);
  // Browserprüfung vorhanden (Erwachsene und Kinderpfad).
});

test('R3-2: Nach dem dringenden Senden wird der Bereich neu geladen (Kurzweg und Buchung)', () => {
  const dringend = SHORT.slice(SHORT.indexOf("if (step === 'dringend')"), SHORT.indexOf("if (step === 'gesendet')"));
  assert.match(dringend, /w\.sent = 'dringend';\s*\/\/[^\n]*\n\s*await hooks\.refresh\?\.\(\{quiet: true\}\);/);
  assert.match(BOOK, /b\.sent = 'dringend'; persist\(\); if \(S\.session\) await hooks\.refresh\?\.\(\{quiet: true\}\);/);
});

test('R3-3: „Heute ansehen lassen“ steht auf dem Abschluss als eigener Block über der Terminkarte, nicht unter „Gut zu wissen“', () => {
  const done = fnBody(PREP, 'viewDone');
  assert.match(done, /const todayDone = urgent \? \[\] : \(steps\?\.steps \?\? \[\]\)\.filter\(x => x\.today && !x\.calm\);/);
  // Reihenfolge: Block vor der Terminkarte.
  assert.ok(done.indexOf('doneTodayBlock(todayDone, a)') > 0 && done.indexOf('doneTodayBlock(todayDone, a)') < done.indexOf("apptCard(a, {state: urgent ? null : 'vorbereitet'})"));
  // Die Liste „Gut zu wissen“ lässt diese Zeilen aus.
  assert.match(done, /!todayDone\.includes\(x\)/);
  const block = fnBody(PREP, 'doneTodayBlock');
  assert.match(block, /Bitte heute ansehen lassen – nicht bis zum Termin warten/);
  assert.match(block, /bleibt trotzdem gebucht/);
  assert.match(block, /callBtn\(\{label: '116 117 anrufen'/);
  // Kennzeichnung des Wortlauts (außerhalb des Testmodus als Zeile, im Testmodus im Leitfaden).
  assert.match(block, /demoNoteLine\('pp-done-today-note'\)/);
});

test('R3-4: Verschieben eines Termins aus einer Empfehlung bietet nur Zeiten im empfohlenen Zeitraum', () => {
  assert.match(APPT, /function followWindowOf\(a\)/);
  assert.match(APPT, /x\.bookedAppointmentId === a\.id/);
  const view = APPT.slice(APPT.indexOf('export function renderReschedule'), APPT.indexOf('function followWindowOf'));
  assert.match(view, /const win = followWindowOf\(a\);/);
  assert.match(view, /groupsOf\(res\.extra\)\.filter\(inWindow\)/);
  assert.match(view, /win\.from > today\(\) \? win\.from/);
  assert.match(view, /res\.extra\.nextFrom <= win\.to/);
  assert.match(view, /'data-fk': 'gz-move-window'/);
});

test('RD1-5, R3-5: Schreibhand auf eigenem Bildschirm; Teilzählung ohne Lücken', () => {
  assert.match(PREP, /const OWN_SCREEN = \['identity\.handedness'\];/);
  assert.match(PREP, /const plan = \(\) => splitPlan\(prep\(\)\?\.plan \?\? null\);/);
  // splitPlan nimmt nur die Bildschirmzuordnung „zeit-…“ zurück und lässt Reihenfolge und Bedingung unverändert.
  const split = fnBody(PREP, 'splitPlan');
  assert.match(split, /x\.screen\?\.startsWith\('zeit-'\)\) delete x\.screen/);
  const prog = fnBody(PREP, 'progress');
  assert.match(prog, /R\.partSeen \?\?= new Set\(\)/);
  assert.match(prog, /k === curScreen \|\| R\.partSeen\.has\(k\) \|\| openScreen\(k\)/);
});

test('splitPlan im Ablauf: Schreibhand verliert nur die gemeinsame Bildschirmzuordnung', () => {
  // Die Funktion aus dem Quelltext auswerten (ohne Browser): gleicher Code wie auf der Seite.
  const src = `${PREP.match(/const SPLIT_PLANS = new WeakSet\(\);[\s\S]*?\nconst plan = /)[0].replace(/\nconst plan = $/, '')}; return splitPlan;`;
  const splitPlan = new Function(src)();
  const hand = () => ({key: 'C:identity.handedness', field: 'identity.handedness', screen: 'zeit-s1'});
  const since = () => ({key: 'L:s1:concern.since', field: 'concern.since', screen: 'zeit-s1'});
  const p = {items: [since(), hand()], kern: [since(), hand()], pending: [hand()], next: hand()};
  splitPlan(p);
  assert.deepEqual([p.items[1].screen, p.kern[1].screen, p.pending[0].screen, p.next.screen], [undefined, undefined, undefined, undefined]);
  assert.deepEqual([p.items[0].screen, p.kern[0].screen], ['zeit-s1', 'zeit-s1']);
  assert.equal(splitPlan(null), null);
});

test('RT2-4: Nach Sitzungsablauf landet der Fokus auf der Überschrift, nie auf <body>', () => {
  const render = fnBody(PREP, 'render');
  assert.match(render, /\(R\.expired \|\| R\.sessionEnded\) && \(!document\.activeElement \|\| document\.activeElement === document\.body\)\) root\.querySelector\('h1'\)\?\.focus/);
});

test('R3-9, R3-11, RP2-10: Seitentitel ohne doppelte Stelle, keine Vorschau ohne Nachricht, „nicht laufend beobachtet“ einmal', () => {
  assert.match(PREP, /filter\(n => !n\.classList\?\.contains\('sr-only'\)\)/);
  assert.match(APPT, /r\.sim\.code \? h\('ul', \{class: 'gz-msgs'\}, simMessage/);
  assert.match(APPT, /Es wurde keine Nachricht erzeugt\./);
  assert.match(KIT, /export function urgentSentNotice\(after, \{said = ''\} = \{\}\)/);
  assert.match(SHORT, /urgentSentNotice\(after, \{said: panel\.textContent\}\)/);
  assert.match(BOOK, /urgentSentNotice\(after, \{said: panel\.textContent\}\)/);
});
