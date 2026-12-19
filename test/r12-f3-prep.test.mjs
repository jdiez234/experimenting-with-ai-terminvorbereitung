// Runde 12, Prüfschleife 1, Fixer F3 (Vorbereitung): Befunde aus docs/R12-REVIEW-PATIENT-1.md (RP1), -DESIGN-1.md (RD1), -TEST-1.md (RT1).
// Reine Funktionen aus src/prep-paths.mjs und Quelltextprüfungen der Seite /patient/vorbereitung. Nur synthetische Angaben.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as PP from '../src/prep-paths.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const PREP = read('public-patient/prep.mjs');
const CSS = read('public-patient/prep.css');
const HTML = read('public-patient/vorbereitung.html');
const COMPANION = read('public-patient/companion.mjs');

const loc = (id, base, details = {}) => ({id, confirmed: true, radiatesTo: [], ...base, details});
const mk = (locations, extra = {}) => ({kind: 'voranamnese', concern: {unknown: [], answerStates: {}, urgentSigns: ['keine'], locations, ...extra}, identity: {contact: {}}, prep: {audience: {age: 44, group: 'erwachsen', gender: 'weiblich'}}});
const TEST = {portal: {testMode: true}, testRun: {active: true, dialable: false, run: 3, runKey: 'k-3'}};

test('RT1-2: „Zum Inhalt“ (#main) ist ein Sprungziel, keine Route – der Schritt bleibt stehen', () => {
  assert.deepEqual(PP.parsePrepRoute('#main'), {name: 'skip'});
  assert.equal(PP.parsePrepRoute('#/frage').name, 'frage');
  assert.equal(PP.parsePrepRoute('#/gibtsnicht').name, 'unknown');
  // Klick wird abgefangen (kein Hash-Wechsel), der Fokus liegt auf <main>; Browser-Zurück/Vor über #main ändert nichts.
  assert.match(PREP, /\.skip-link'\)\?\.addEventListener\('click', event => \{\s*event\.preventDefault\(\);[\s\S]{0,160}m\.focus\(/);
  assert.match(PREP, /route\.name === 'skip' \|\| M\.isSkipHash\?\.\(location\.hash\)\) return;/);
  assert.match(HTML, /<main id="main" class="pt-main" tabindex="-1">/);
});

test('RT1-7: abgelaufene Sitzung – Rückweg je Art der Anmeldung, Antworten bleiben im Fenster', () => {
  assert.deepEqual(PP.reloginWay({kind: 'persona', persona: 'TEST-A', ownerId: 'p1'}), {way: 'testkonto', testAccount: 'TEST-A'});
  assert.deepEqual(PP.reloginWay({kind: 'demo', ownerId: 'syn-021', patientId: 'syn-021'}), {way: 'demo', patientId: 'syn-021'});
  assert.deepEqual(PP.reloginWay({kind: 'guest'}), {way: 'gast'});
  assert.deepEqual(PP.reloginWay(null, {guest: true}), {way: 'gast'});
  assert.deepEqual(PP.reloginWay({kind: 'account'}), {way: 'konto'});
  assert.deepEqual(PP.reloginWay(null), {way: 'offen'});
  // SESSION_EXPIRED ist kein Netzfehler: eigene Ansicht mit Überschrift (Fokus), Ansage und „Wieder anmelden“; der Arbeitsstand wird nicht verworfen.
  const expired = /function sessionExpired\(\) \{[\s\S]*?\n\}/.exec(PREP)[0];
  assert.doesNotMatch(expired, /resetWindow\(\)/, 'Antworten des Fensters bleiben erhalten');
  assert.match(expired, /render\(\{focusTitle: true\}\);\s*announce\('Ihre Sitzung ist abgelaufen/);
  assert.match(PREP, /'data-fk': 'pp-session-expired'/);
  assert.match(PREP, /label: 'Wieder anmelden'[^\n]*fk: 'pp-relogin'[^\n]*relogin\(\{testAccount: x\.testAccount\}\)/);
  assert.match(PREP, /relogin\(\{code, birthDate: birth\.iso\}\)/);
  // Nach dem Anmelden derselben Person: Arbeitsstand behalten, Offenes nachsenden; bei einer anderen Person alles verwerfen.
  const relogin = /async function relogin\(body\) \{[\s\S]*?\n\}/.exec(PREP)[0];
  assert.match(relogin, /if \(!\(x\.patientId && R\.state\?\.patient\?\.id === x\.patientId && intake\(\)\)\) \{ resetWindow\(\);/);
  assert.match(relogin, /if \(R\.dirty\) runAuto\(\);/);
  // Kein endloses „nicht gespeichert (Verbindung?)“ mehr; nach einem Fehler bei „Weiter“ liegt der Fokus auf der Meldung.
  assert.doesNotMatch(PREP, /\(Verbindung\?\)/);
  assert.match(PREP, /render\(R\.error \? \{focus: '\[data-fk="pp-error"\]'\}/);
});

test('RT1-5: neuer Testlauf wird im offenen Fenster erkannt (Kennung des Testlaufs)', () => {
  assert.equal(PP.runKeyOf(TEST), 'k-3');
  assert.equal(PP.runKeyOf({testRun: {active: true, run: 4}}), 'run-4');
  assert.equal(PP.runKeyOf({testRun: {active: false, run: 4}}), null, 'ohne Testmodus keine Kennung');
  assert.equal(PP.runChanged('k-3', 'k-4'), true);
  assert.equal(PP.runChanged('k-3', 'k-3'), false);
  assert.equal(PP.runChanged(null, 'k-3'), false, 'erstes Laden ist kein Wechsel');
  // Vergleich beim Laden, bei Rückkehr ins Fenster und in Ruhe; bei Abweichung Fensterspeicher leer und zurück zur Patientenseite.
  assert.match(PREP, /api\.run\?\.\(\)/);
  assert.match(PREP, /addEventListener\('visibilitychange'[\s\S]{0,400}addEventListener\('pageshow'[\s\S]{0,200}addEventListener\('focus'/);
  const newRun = /function newRun\(\) \{[\s\S]*?\n\}/.exec(PREP)[0];
  assert.match(newRun, /sessionStorage\.clear\(\)[\s\S]*location\.replace\(pageUrl\('\/patient\?neu=1'\)\)/);
  // Startlink „?neu=1“ leert den Fensterspeicher vor dem ersten Rendern.
  assert.match(PREP, /get\('neu'\) === '1'[\s\S]{0,200}sessionStorage\.clear\(\)/);
  // Netzaufrufe nur über api.mjs.
  assert.doesNotMatch(PREP, /\bfetch\(/);
});

test('RP1-2: im Testmodus sind Notrufnummern sichtbar, aber nicht wählbar', () => {
  assert.equal(PP.dialableOf(TEST), false);
  assert.equal(PP.dialableOf({testRun: {active: true}}), false, 'ohne Angabe im Testmodus gilt die sichere Seite');
  assert.equal(PP.dialableOf({testRun: {active: true, dialable: true}}), true);
  assert.equal(PP.dialableOf({portal: {testMode: false}, testRun: {active: false}}), true, 'ohne Testmodus wählbar');
  assert.equal(PP.NO_DIAL_NOTE, 'Im Test nicht wählen');
  // Kein tel:-Ziel wird in prep.mjs an einem Link vorbei an callBtn bzw. der Prüfung dialable() gebaut.
  const telLinks = PREP.split('\n').filter(line => /h\('a', \{[^}]*href: [^}]*tel/.test(line) || /href: 'tel:/.test(line) || /href: `tel:/.test(line));
  assert.ok(telLinks.every(line => /callBtn\(/.test(line)), telLinks.join('\n'));
  // R12 Prüfschleife 2: Die Eskalation ist der gemeinsame Baustein (kit.mjs escalationPanel); prep.mjs baut dort keinen eigenen Praxis-Link mehr.
  assert.match(PREP, /K\.escalationPanel\(/);
  // Kopfzeile: derselbe Baustein wie auf /patient; Sicherheitsnetz für jeden tel:-Link, auch vor dem Laden der Einstellungen.
  assert.match(PREP, /urgentBox\.replaceChildren\(K\.urgentLine\(\)\)/);
  assert.match(PREP, /closest\?\.\('a\[href\^="tel:"\]'\); if \(a && !dialable\(\)\) \{ event\.preventDefault\(\)/);
  assert.match(CSS, /html\[data-test-mode="1"\] a\[href\^="tel:"\] \{ pointer-events: none;/);
});

test('RP1-3: ein widerspruchsfreier Eskalationswortlaut – dieselbe Quelle wie die Patientenseite (prepEscalation)', () => {
  for (const level of ['sofort', 'heute']) for (const openState of ['offen', 'geschlossen', 'unbekannt']) {
    const e = PP.prepEscalation({level, afterHours: level === 'sofort' ? '112' : '116117', openState});
    assert.equal(e.send, 'Zusätzlich an die Praxis senden (ersetzt keinen Anruf)', `${level}/${openState}`);
    assert.doesNotMatch(JSON.stringify(e), /trotzdem an die Praxis/);
  }
  // Nach „heute noch ansehen lassen“ nie „wenn es schlimmer wird“ als Bedingung.
  const step = PP.escalationDoneStep('heute', '116117');
  assert.match(step, /heute noch ärztlich ansehen/);
  assert.doesNotMatch(step, /[Ww]enn es schlimmer wird/);
  assert.match(step, /116 117/); assert.match(step, /112/); assert.match(step, /nicht laufend beobachtet/);
  assert.match(PP.escalationDoneStep('sofort', '112'), /Rufen Sie jetzt die 112/);
  assert.equal(PP.ESCALATION_UNDO, 'Ich habe mich vertippt – zurück zur Frage');
  assert.doesNotMatch(PREP, /Ich habe mich verklickt|Angaben trotzdem/);
});

test('RP1-10: Angaben aus der Buchung werden nicht erneut gefragt', () => {
  assert.deepEqual(PP.bookingCarry(null), {warn: null, unfall: null, testAck: false});
  const same = PP.bookingCarry({sameDay: true, urgentSigns: {value: ['keine'], none: true}, injury: {accident: 'nein', injuryAny: 'nein', label: 'kein Unfall'}, testAck: true});
  assert.deepEqual(same, {warn: 'bestaetigen', unfall: {value: 'nein', label: 'kein Unfall'}, testAck: true});
  // Warnzeichen betreffen heute: an einem anderen Tag oder nach „unsicher“ wird normal gefragt.
  assert.equal(PP.bookingCarry({sameDay: false, urgentSigns: {none: true}}).warn, null);
  assert.equal(PP.bookingCarry({sameDay: true, urgentSigns: {value: 'unbekannt', none: false}}).warn, null);
  assert.equal(PP.bookingCarry({sameDay: true, injury: {accident: 'unklar', injuryAny: null}}).unfall, null, 'unklarer Unfall wird gefragt');
  assert.match(PREP, /Aus Ihrer Buchung übernommen: \$\{carry\.unfall\.label\}\./);
  assert.match(PREP, /label: 'Ändern', fk: 'pp-from-booking-injury-edit'/);
  assert.match(PREP, /Bei der Buchung heute: kein Warnzeichen\. Stimmt das noch\?/);
  assert.match(PREP, /const needsAck = \(\) => testMode\(\) && !acked\(\) && !\(PP\?\.bookingCarry\?\.\(prep\(\)\?\.fromBooking\)\?\.testAck\);/);
});

test('RD1-5: die Unfallfrage steht allein; Dauer, Verlauf und Stärke bleiben zusammen (Zeit vor Aufteilung); Zeitmodell bleibt in der Grenze', () => {
  const one = PP.prepPlan(mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true})]));
  const screen = rule => one.kern.find(x => x.rule === rule)?.screen;
  // R12 Prüfschleife 2 (RP1-22): Dauer und Verlauf zusammen, die Stärke auf einem eigenen Bildschirm.
  assert.deepEqual(one.kern.filter(x => x.screen === 'zeit-s1').map(x => x.rule), ['R3', 'R4']);
  assert.deepEqual(one.kern.filter(x => x.screen === 'staerke-s1').map(x => x.rule), ['V4k']);
  assert.equal(screen('U1'), 'unfallfrage');
  const order = one.kern.map(x => x.rule);
  assert.deepEqual(order.slice(order.indexOf('R3'), order.indexOf('R5') + 1), ['R3', 'R4', 'V4k', 'U1', 'R5']);
  // Zwei Stellen: dieselbe Reihenfolge; die Stärke nur an der Hauptbeschwerde.
  const two = PP.prepPlan(mk([loc('s1', {zoneId: 'schulter-aussen-links', main: true}), loc('s2', {zoneId: 'nacken'})]));
  assert.equal(two.kern.filter(x => x.rule === 'V4k').length, 1);
  assert.ok(two.kern.findIndex(x => x.rule === 'U1') < two.kern.findIndex(x => x.rule === 'R5'));
  assert.ok(PP.kernSecondsOf(one) <= PP.KERN_LIMIT_SECONDS.one, `Kern ${PP.kernSecondsOf(one)} s`);
  // „Nein“ ist eine vollständige Antwort mit einem Tipp (wie die anderen Ein-Tipp-Antworten); im Formular bleiben es Optionsfelder.
  assert.match(PREP, /item\.field === 'concern\.injuryAny' && !form && item\.screen === 'unfallfrage'/);
  assert.match(PREP, /if \(v === 'nein'\) \{ R\.advance\?\.\(item\); return; \}/);
});

test('RD1-9, RD1-15, RD1-30: Schrittzeile wie auf /patient, die Frage ist die Überschrift, Kennzeichen einzeilig', () => {
  assert.equal(PP.progressText(3, 6, 'Ihre Beschwerden'), 'Schritt 4 von 6 · Ihre Beschwerden');
  assert.equal(PP.progressText(0, 6), 'Schritt 1 von 6');
  assert.doesNotMatch(PREP, /'●'\.repeat/, 'keine Zusatzpunkte neben der Gelenklinie');
  assert.doesNotMatch(CSS, /\.pp-progress-line \{[^}]*text-transform: none/, 'gz-progress-text gilt auch in der Vorbereitung');
  // Die Frage als h1 (ein h1 je Bildschirm); die Dachzeile ist ein Absatz.
  assert.match(PREP, /say\(question, subText, \{compact: true, heading: true,/);
  assert.match(PREP, /kicker \? h\('p', \{class: 'pp-qtitle pp-kicker'/);
  assert.doesNotMatch(PREP, /h\('h1', \{tabindex: '-1', class: 'pp-qtitle'\}/);
  assert.match(COMPANION, /const tag = heading \? 'h1' : 'p';/);
  assert.match(CSS, /\.pp-page h1\[tabindex="-1"\]:focus[^{]*\{ outline: none; box-shadow: none; \}/);
  // Kurzes Kennzeichen ohne Umbruch; „kein Mensch“ sichtbar am Einstieg, sonst für Bildschirmleser.
  assert.match(COMPANION, /pc-name-stack/);
  assert.match(COMPANION, /h\('span', \{class: 'sr-only'\}, ', kein Mensch'\)/);
  // Rahmenseiten in der Größe einer Seitenüberschrift; groß nur Abschluss und dringende Einstufung.
  assert.match(CSS, /\.pp-display \{ font-size: var\(--t-title\)/);
  assert.match(CSS, /\.pp-done \.pp-display, \[data-fk="pp-urgent"\] \.pp-display \{ font-size: var\(--t-display\)/);
});

test('RP1-13, RD1-6, RD1-14, RD1-21, RD1-24: kein Entwicklersatz, eine Datumsschreibweise, eine Meldung ohne Verbindung, kurzer Abschluss', () => {
  for (const [name, text] of [['prep.mjs', PREP], ['vorbereitung.html', HTML]]) {
    assert.doesNotMatch(text.split('\n').filter(l => !/^\s*\/\//.test(l)).join('\n'), /vor Patientenbetrieb ärztlich freizugeben|Wortlaut vor Patientenbetrieb/, name);
  }
  // Zeitangaben über die gemeinsamen Funktionen aus model.mjs (Europe/Berlin), nicht über die Uhr des Geräts oder TT.MM.JJJJ.
  assert.match(PREP, /import \* as M from '\.\/model\.mjs';/);
  assert.match(PREP, /Gesendet am \$\{stampText\(last\.at\)/);
  assert.match(PREP, /M\.berlinParts\?\.\(R\.savedAt\)\?\.time/);
  assert.doesNotMatch(PREP, /am \$\{germanDate\(/);
  // Ohne Verbindung kein zusätzlicher Kasten (Band und Speicherzeile genügen).
  assert.match(PREP, /const errorNotice = \(\) => \(R\.error && R\.online \?/);
  // Abschluss: „Gut zu wissen“ ohne die Punkte, die die Überschrift schon sagt; „Bitte mitbringen“ als kurze Liste.
  // R12 Prüfschleife 3 (R3-3): Zeilen „heute ansehen lassen“ stehen als eigener Block über der Terminkarte, nicht in dieser Liste.
  assert.match(PREP, /filter\(x => urgent \|\| \(!\['team', 'arzt'\]\.includes\(x\.code\) && !todayDone\.includes\(x\)\)\)/);
  assert.match(PREP, /h\('h2', null, 'Bitte mitbringen'\), h\('ul', \{class: 'pp-bring'\}/);
  // „Zurück“ ohne Pfeil wie auf /patient (bricht bei großer Schrift nicht ab).
  assert.match(PREP, /btn\(\{label: 'Zurück', fk: 'pp-back', onClick: back\}\)/);
});
