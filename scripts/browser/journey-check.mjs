// Browserprüfung der Kursversion (headless Chrome über das DevTools-Protokoll, ohne npm-Pakete). `npm run check:browser`
// gegen einen laufenden Kursserver (Standard http://127.0.0.1:4350, sonst BASE=http://127.0.0.1:<Port>). Benötigt Google Chrome
// (CHROME_BIN überschreibt den Pfad). Setzt die Demo am Anfang und am Ende zurück. Alle Eingaben sind erfunden, kein Modellaufruf.
//   T  Startseite: Testband, Kasten „Testperson“, „Demo zurücksetzen“ im Fuß, keine Praxisteile, keine Überbreite (390 und 1280 px)
//   A  Testperson mit einem Klick anmelden → Termin öffnen → Vorbereitung bis zum Abschluss
//   R  „Demo zurücksetzen“ (mit Rückfrage) → Startseite frisch, Fensterspeicher leer, Testperson wieder unvorbereitet
//   M  Testperson: Termin ansehen, verschieben, absagen
//   G  Gast bucht mit erfundenen Daten → bereitet vor → zurücksetzen → Buchung weg
// --shots legt Bildschirmfotos unter .runtime/browser-shots/ ab (git-ignoriert).
// --static prüft stattdessen die statische Demo (npm run build:pages, ausgeliefert von npm run serve:pages; Standard
// BASE=http://127.0.0.1:4360/experimenting-with-ai-terminvorbereitung). Dort gibt es keinen Server: Zustand und Zurücksetzen laufen über die
// Patienten-API im Browser (public-patient/api.mjs). Zusätzlich: Startlinks (?start=, Serverpfad über 404.html), Neuladen behält den Stand,
// und das Netzwerkprotokoll (CDP) darf nur Anfragen an die eigenen statischen Dateien enthalten, ohne Fehlerstatus.
import {launch} from './cdp.mjs';
import * as PP from '../../src/prep-paths.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const STATIC = process.argv.includes('--static');
const PORT_OF = fallback => (/^\d{2,5}$/.test(process.env.PORT ?? '') ? process.env.PORT : fallback);
const BASE = (process.env.BASE || (STATIC ? `http://127.0.0.1:${PORT_OF(4360)}/experimenting-with-ai-terminvorbereitung` : `http://127.0.0.1:${PORT_OF(4350)}`)).replace(/\/+$/, '');
if (/:43(17|40)(\/|$)/.test(BASE)) { console.error('Nie gegen 4317 oder 4340 prüfen.'); process.exit(2); }
// Startseite und Vorbereitung: Server /patient und /patient/vorbereitung; statische Demo <Ordner>/ und <Ordner>/vorbereitung.html.
const ORIGIN = new URL(BASE).origin;
const HOME = STATIC ? new URL(`${BASE}/`).pathname : '/patient';
const START_URL = STATIC ? `${BASE}/` : `${BASE}/patient`;
const prepLink = id => (STATIC ? `a[href*="vorbereitung.html#/termin/${id}"]` : `a[href*="/patient/vorbereitung#/termin/${id}"]`);
const SHOT_PREFIX = STATIC ? 'static' : 'kurs';
const SHOTS = process.argv.includes('--shots');
const results = [];
const ok = (name, detail = '') => { results.push(name); console.log(`✔ ${name}${detail ? ' – ' + detail : ''}`); };
const fail = message => { throw new Error(message); };
const eq = (actual, expected, label) => { if (JSON.stringify(actual) !== JSON.stringify(expected)) fail(`${label}: erwartet ${JSON.stringify(expected)}, erhalten ${JSON.stringify(actual)}`); ok(label); };
const truthy = (value, label, detail = '') => { if (!value) fail(label); ok(label, detail); };
// Statische Demo: Aufrufe über das Modul api.mjs der geöffneten Seite (dieselbe Instanz wie die Seite, Adapter im Browser).
const pageApi = expr => b.eval(`import(${JSON.stringify(`${HOME}public-patient/api.mjs`)}).then(m => ${expr})`);
// Ohne offenen Browser beginnt die statische Demo ohnehin frisch (jeder Start hat ein neues Chrome-Profil, also leeren Browserspeicher).
const resetViaApi = () => (STATIC ? (b ? pageApi('m.api.demoReset().then(() => 200, e => e.status || 500)') : Promise.resolve(200))
  : fetch(`${BASE}/api/patient/demo-reset`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{"confirm":true}'}).then(r => r.status));
const runOf = async () => (STATIC ? pageApi('m.api.run().then(r => r && r.run)') : (await (await fetch(`${BASE}/api/patient/run`)).json()).run);

if (STATIC) {
  let page = '';
  try { page = await (await fetch(START_URL)).text(); } catch { console.error(`Statische Demo nicht erreichbar unter ${BASE}. Bitte zuerst „npm run build:pages“ und „npm run serve:pages“.`); process.exit(2); }
  if (!/data-static-demo="app"/.test(page)) { console.error(`${START_URL} ist keine statische Demo (data-static-demo fehlt).`); process.exit(2); }
} else {
  let publicState;
  try { publicState = await (await fetch(`${BASE}/api/patient/state`)).json(); } catch { console.error(`Kursserver nicht erreichbar unter ${BASE}. Bitte zuerst „npm start“.`); process.exit(2); }
  if (!publicState.settings?.testRun?.course?.active) { console.error(`${BASE} ist kein Kursserver (Testmodus mit Kursangaben fehlt).`); process.exit(2); }
}

const GUEST = {name: 'Testa Probeweg', day: '14', month: '03', year: '1968', email: 'testa.probeweg@test.invalid'};
let b = null;
const has = fk => b.count(`[data-fk="${fk}"]`).then(n => n > 0);
const visible = fk => b.eval(`(() => { const el = document.querySelector('[data-fk="${fk}"]'); return Boolean(el && el.getClientRects().length); })()`);
const click = async fk => { await b.click(`[data-fk="${fk}"]`); await b.waitIdle(); await sleep(80); };
const waitFk = (fk, label = fk, timeout = 10000) => b.waitFor(`document.querySelector('[data-fk="${fk}"]') !== null`, {label, timeout});
const dialogKey = () => b.eval(`(document.querySelector('[data-fk="pp-dialog"]') || {dataset: {}}).dataset.key || null`);
const waitKey = (expected, label) => b.waitFor(`(document.querySelector('[data-fk="pp-dialog"]') || {dataset: {}}).dataset.key === ${JSON.stringify(expected)}`, {label: label || `Frage ${expected}`, timeout: 10000});
const pageText = () => b.eval(`document.getElementById('app').innerText`);
const type = async (selector, text) => { await b.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); el.value = ${JSON.stringify(text)}; el.dispatchEvent(new Event('input', {bubbles: true})); })()`); await sleep(40); };
const patientState = () => (STATIC ? pageApi('m.api.state().then(r => r.state)') : b.eval(`fetch('/api/patient/state', {cache: 'no-store'}).then(r => r.json())`));
const shot = async name => { if (SHOTS) { await sleep(450); console.log(`  Foto: ${await b.screenshot(`${SHOT_PREFIX}-${name}`)}`); } };
const noOverflow = async label => eq(await b.eval('document.documentElement.scrollWidth <= window.innerWidth + 1'), true, `${label}: keine horizontale Überbreite`);
const guard = async label => {
  const info = await b.eval(`(() => { const band = document.querySelector('.gz-testband'); return {band: Boolean(band && band.getClientRects().length), bandText: band ? band.innerText : '', text: document.getElementById('app').innerText,
    practice: [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href')).filter(h => h === '/' || /testleitung|wandbildschirm|#\\/heute|#\\/eingang/.test(h))}; })()`);
  if (!info.band || !/erfundene Daten/.test(info.bandText)) fail(`${label}: Testband fehlt (${info.bandText})`);
  if (info.practice.length) fail(`${label}: Link zur Praxisseite (${info.practice.join(', ')})`);
  const dev = PP.DEV_TEXT_PATTERN.exec(info.text);
  if (dev) fail(`${label}: Entwicklertext („${dev[0]}“)`);
  if (/undefined|NaN/.test(info.text)) fail(`${label}: „undefined“ oder „NaN“ im Text`);
  ok(`${label}: Testband sichtbar, kein Praxislink, kein Entwicklertext`);
};
// Netzwerkprotokoll (nur --static): jede Anfrage muss an die eigenen statischen Dateien unter BASE gehen und ohne Fehlerstatus enden.
let net = null;
const open = async (width, height, {mobile = true} = {}) => {
  b = await launch({width, height});
  await b.setViewport(width, height, {mobile});
  if (STATIC) {
    net = {urls: [], failed: [], allow404: new Set()};
    await b.send('Network.enable');
    b.on('Network.requestWillBeSent', p => net.urls.push(p.request.url));
    b.on('Network.responseReceived', p => { if (p.response.status >= 400) net.failed.push(`${p.response.status} ${p.response.url}`); });
    b.on('Network.loadingFailed', p => { if (!p.canceled) net.failed.push(`${p.errorText} ${p.requestId}`); });
  }
};
const close = async ({allow = null} = {}) => {
  if (!b) return;
  const errors = b.logs.filter(l => l.kind !== 'console.warning' && !(allow && allow.test(l.text)));
  const browser = b; b = null;
  await browser.close();
  if (errors.length) { console.log(errors); fail('Konsolenfehler'); }
  if (STATIC) {
    const foreign = net.urls.filter(u => !u.startsWith(`${ORIGIN}${HOME}`) && !/^(data|blob|about):/.test(u));
    const failed = net.failed.filter(f => !net.allow404.has(f));
    if (foreign.length) fail(`Fremde Netzwerkanfragen: ${[...new Set(foreign)].join(', ')}`);
    if (failed.length) fail(`Fehlgeschlagene Anfragen: ${failed.join(', ')}`);
    ok(`Netzwerk: ${net.urls.length} Anfragen, alle an eigene statische Dateien unter ${HOME}, keine fehlgeschlagen`, [...new Set(net.urls.map(u => new URL(u).pathname.split('/').slice(2, 3)[0] || '(Seite)'))].join(', '));
  }
};
const tapRegion = async (fx, fy) => {
  const box = await b.eval(`(() => { const el = document.querySelector('[data-fk="pt-region-svg"]'); el.scrollIntoView({block: 'center'}); const r = el.getBoundingClientRect(); return {x: r.left + r.width * ${fx}, y: r.top + r.height * ${fy}}; })()`);
  await b.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1});
  await b.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1});
  await sleep(300); await b.waitIdle();
};
// Einfache Antworten bis zur Prüfseite (je Bildschirm die passenden Wahlen, sonst „Weiter“).
const ANSWERS = ['pp-safety-none', 'pt-opt-s1-since-monate', 'pt-opt-s1-course-schlechter', 'pt-opt-s1-intensity-5', 'pt-activity-s1-treppe-schwerer', 'pp-none-s1-observations', 'pt-opt-injuryAny-nein',
  'pt-opt-s1-onset-allmaehlich', 'pp-none-s1-kneePattern', 'pt-opt-s1-triggers-belastung', 'pt-opt-mainLimitation-treppe', 'pt-opt-visitWish-ursache', 'pp-none-s1-treatmentsTried', 'pt-opt-painMeds-nein', 'pp-none-backSigns', 'pp-none-conditionKinds'];
const answerToReview = async () => {
  for (let n = 0; n < 40; n++) {
    await b.waitFor(`document.querySelector('[data-fk="pp-dialog"], [data-fk="pp-review"]') !== null`, {label: 'Frage oder Prüfseite'});
    if (await has('pp-review')) return n;
    const key = await dialogKey();
    for (const fk of ANSWERS) {
      if ((await dialogKey()) !== key) break;
      if (await visible(fk)) await click(fk);
    }
    if ((await dialogKey()) === key && await has('pp-next')) { await click('pp-next'); await sleep(150); }
  }
  return fail('Prüfseite nicht erreicht');
};
const markKnee = async () => {
  await waitKey('C:concern.locations', 'Körperkarte');
  await click('pt-area-vorne-knie-rechts');
  await waitFk('pt-region-svg', 'Regionalansicht Knie');
  await tapRegion(0.16, 0.46);
  await waitFk('pt-location-s1-confirmbox', 'Markierung');
  if (await has('pt-location-s1-radiation-nein')) await click('pt-location-s1-radiation-nein');
};
// Vorbereitung vom Willkommen bis „Danke. Ihre Angaben sind bei der Praxis.“
const prepare = async (label, {width}) => {
  await b.waitFor(`document.querySelector('[data-fk="pp-ack"], [data-fk="pp-welcome"], [data-fk="pp-offer"]') !== null`, {label: `${label}: Vorbereitung`, timeout: 12000});
  if (await has('pp-offer')) await click('pp-offer-go');
  if (await has('pp-ack')) await click('pp-ack-go');
  await waitFk('pp-welcome', `${label}: Willkommen`);
  await guard(`${label} Vorbereitung`);
  await noOverflow(`${label} Vorbereitung (${width} px)`);
  await shot(`${label}-vorbereitung-${width}`);
  await click('pp-go');
  await waitKey('C:concern.urgentSigns', `${label}: Warnzeichen zuerst`);
  await click('pp-urgent-none');
  await markKnee();
  await shot(`${label}-koerperkarte-${width}`);
  await click('pp-next');
  const screens = await answerToReview();
  await waitFk('pp-review', `${label}: Prüfseite`);
  await guard(`${label} Prüfseite`);
  await b.eval('window.scrollTo(0, 0)');
  await b.clickUntil('[data-fk="pp-confirm"]', `document.querySelector('[data-fk="pp-done"]') !== null`, {timeout: 8000, label: `${label}: gesendet`});
  const done = await b.text('[data-fk="pp-done"] h1');
  truthy(/Ihre Angaben sind bei der Praxis/.test(done), `${label}: Vorbereitung abgeschlossen`, `${screens} Bildschirme bis zur Prüfseite`);
  await guard(`${label} Abschluss`);
  await noOverflow(`${label} Abschluss (${width} px)`);
  await shot(`${label}-abschluss-${width}`);
};
// „Demo zurücksetzen“ im Fuß der aktuellen Seite (mit Rückfrage) → frische Startseite.
const resetFromFooter = async label => {
  const runBefore = await runOf();
  await b.eval(`document.querySelector('[data-fk="gz-demo-reset-btn"]').scrollIntoView({block: 'center'})`);
  truthy(await visible('gz-demo-reset-btn'), `${label}: „Demo zurücksetzen“ im Fuß sichtbar`);
  await click('gz-demo-reset-btn');
  await waitFk('gz-demo-reset-confirm', `${label}: Rückfrage`);
  truthy(/Demo zurücksetzen\?/.test(await b.text('[data-fk="gz-demo-reset-confirm"]')), `${label}: Rückfrage „Demo zurücksetzen?“`);
  await shot(`${label}-rueckfrage`);
  // Abbrechen ändert nichts.
  await click('gz-demo-reset-confirm-cancel');
  await sleep(300);
  eq(await runOf(), runBefore, `${label}: „Abbrechen“ setzt nichts zurück`);
  await click('gz-demo-reset-btn');
  await waitFk('gz-demo-reset-confirm', `${label}: Rückfrage erneut`);
  await b.click('[data-fk="gz-demo-reset-confirm-ok"]');
  await b.waitFor(`location.pathname === ${JSON.stringify(HOME)} && document.querySelector('[data-fk="gz-course-persona"]') !== null`, {label: `${label}: frische Startseite`, timeout: 15000});
  await b.waitIdle();
  const st = await patientState();
  eq([st.session, st.patient, await runOf()], [null, null, runBefore + 1], `${label}: abgemeldet, neuer Testlauf`);
  const keys = await b.eval('Object.keys(sessionStorage)');
  truthy(!keys.some(k => /draft|token|prep|book|code/i.test(k)), `${label}: Fensterspeicher ohne Entwurf, Schlüssel oder Code`, keys.join(', ') || 'leer');
  truthy(!/Testa Probeweg|Guten Tag, Ilka/.test(await pageText()), `${label}: nichts von der vorigen Person sichtbar`);
  await guard(`${label} nach dem Zurücksetzen`);
};

try {
  eq(await resetViaApi(), 200, 'Ausgangslage: Demo zurückgesetzt');

  // ---------------------------------------------------------------- T: Startseite bei 1280 und 390 px
  for (const [width, height, mobile] of [[1280, 900, false], [390, 844, true]]) {
    await open(width, height, {mobile});
    await b.goto(`${BASE}/`);
    eq(await b.eval('location.pathname'), HOME, STATIC ? `T (${width} px): der Link öffnet direkt die Patientenseite` : `T (${width} px): / leitet auf /patient`);
    await waitFk('gz-course-persona', `T (${width} px): Kasten Testperson`);
    await guard(`T Start ${width} px`);
    await noOverflow(`T Start ${width} px`);
    const box = await b.text('[data-fk="gz-course-persona"]');
    truthy(/Ilka Brandt \(TEST-A\)/.test(box) && /noch nicht vorbereitet/.test(box), `T (${width} px): Testperson mit Termin genannt`, box.replace(/\s+/g, ' ').slice(0, 160));
    truthy(await has('gz-course-login') && await has('gz-course-guest'), `T (${width} px): „Als Testperson anmelden“ und „Als Gast … buchen“`);
    truthy(await has('gz-demo-reset-btn'), `T (${width} px): „Demo zurücksetzen“ im Fuß`);
    await shot(`start-${width}`);
    await b.eval(`document.querySelector('[data-fk="gz-demo-reset"]').scrollIntoView({block: 'center'})`);
    await shot(`fuss-${width}`);
    await close();
  }

  // ---------------------------------------------------------------- A: Testperson bereitet ihren Termin vor (390 px)
  await open(390, 844);
  await b.goto(START_URL);
  await waitFk('gz-course-login', 'A: Startseite');
  await b.click('[data-fk="gz-course-login"]');
  await b.waitFor(`location.pathname === ${JSON.stringify(HOME)} && document.querySelector('[data-fk="gz-home-appt"]') !== null`, {label: 'A: angemeldet mit Termin', timeout: 12000});
  let st = await patientState();
  eq([st.session?.persona, st.patient?.name], ['TEST-A', 'Ilka Brandt'], 'A: ein Klick meldet die Testperson an');
  truthy(/Guten Tag, Ilka Brandt/.test(await b.text('h1')) && !(await has('gz-course-persona')), 'A: Begrüßung mit Namen, Kasten Testperson verschwindet');
  const appt = st.appointments.find(a => a.id === 'appt-prep-1');
  truthy(appt.status === 'booked' && appt.prep.status === 'keine' && appt.date > st.settings.demoDate, 'A: Termin in der Zukunft, noch nicht vorbereitet', `${appt.dateLabel}, ${appt.timeLabel} (Testtag ${st.settings.demoDate})`);
  await shot('person-start-390');
  await click('gz-home-appt');
  await b.waitFor(`document.querySelector('${prepLink('appt-prep-1')}') !== null`, {label: 'A: Termin mit Weg zur Vorbereitung'});
  await guard('A Termin');
  await shot('person-termin-390');
  await b.click(prepLink('appt-prep-1'));
  await prepare('person', {width: 390});
  eq((await patientState()).appointments.find(a => a.id === 'appt-prep-1').prep.status, 'gesendet', 'A: Termin gilt als vorbereitet');
  // Neu laden: Anmeldung und gesendete Vorbereitung bleiben (Server: Cookie und Datenstand; statisch: Browserspeicher).
  await b.goto(await b.eval('location.href'));
  await waitFk('gz-demo-reset-btn', 'A: Seite nach dem Neuladen');
  st = await patientState();
  eq([st.session?.persona, st.appointments.find(a => a.id === 'appt-prep-1').prep.status], ['TEST-A', 'gesendet'], 'A: nach dem Neuladen weiter angemeldet, Vorbereitung bleibt gesendet');
  await guard('A nach dem Neuladen');
  await shot('person-neu-geladen-390');

  // ---------------------------------------------------------------- R: zurücksetzen aus der Vorbereitung heraus
  await resetFromFooter('R1');
  await b.click('[data-fk="gz-course-login"]');
  await b.waitFor(`document.querySelector('[data-fk="gz-home-appt"]') !== null`, {label: 'R1: Testperson erneut angemeldet', timeout: 12000});
  st = await patientState();
  eq(st.appointments.find(a => a.id === 'appt-prep-1').prep.status, 'keine', 'R1: Testperson ist wieder unvorbereitet (beliebig oft spielbar)');

  // ---------------------------------------------------------------- M: Termin ansehen, verschieben, absagen (Testperson, außerhalb der 24-Stunden-Frist)
  const oldDate = st.appointments.find(a => a.id === 'appt-prep-1').date;
  await click('gz-home-appt');
  await waitFk('gz-move', 'M: Termin mit „Termin verschieben“');
  truthy(/Termin verschieben/.test(await b.text('[data-fk="gz-move"]')) && /Termin absagen/.test(await b.text('[data-fk="gz-cancel"]')), 'M: direkt verschieben und absagen möglich');
  await click('gz-move');
  await b.waitFor(`document.querySelector('[data-fk="gz-reschedule"] [data-fk^="gz-slot-"]') !== null`, {label: 'M: freie Zeiten', timeout: 12000});
  await guard('M Verschieben');
  await click(await b.eval(`document.querySelector('[data-fk="gz-reschedule"] [data-fk^="gz-slot-"]').dataset.fk`));
  await click('gz-move-send');
  await b.waitFor(`document.querySelector('[data-fk="gz-appointment"]') !== null && !document.querySelector('[data-fk="gz-reschedule"]')`, {label: 'M: verschoben', timeout: 12000});
  st = await patientState();
  const moved = st.appointments.find(a => a.id === 'appt-prep-1');
  truthy(moved.status === 'booked' && `${moved.date}${moved.start}` !== `${oldDate}09:00`, 'M: Termin verschoben', `${moved.dateLabel}, ${moved.timeLabel}`);
  await b.eval(`document.querySelector('[data-fk="gz-cancel"]').scrollIntoView({block: 'center'})`);
  await click('gz-cancel');
  await waitFk('gz-cancel-confirm', 'M: Rückfrage Absage');
  await b.click('[data-fk="gz-cancel-confirm-ok"]');
  await b.waitFor(`document.querySelector('[data-fk="gz-rebook"]') !== null`, {label: 'M: abgesagt', timeout: 12000});
  eq((await patientState()).appointments.find(a => a.id === 'appt-prep-1').status, 'cancelled', 'M: Termin abgesagt');
  eq(await resetViaApi(), 200, 'M: danach zurückgesetzt (Termin der Testperson wieder da)');
  if (STATIC) await pageApi('m.api.logout().then(() => 200)');
  else await b.eval(`fetch('/api/patient/logout', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'}).then(r => r.status)`);
  await close({allow: STATIC ? null : /401|Failed to load resource/});

  // ---------------------------------------------------------------- G: Gast bucht und bereitet vor (1280 px), dann zurücksetzen
  await open(1280, 900, {mobile: false});
  await b.goto(START_URL);
  await waitFk('gz-course-guest', 'G: Startseite');
  await click('gz-course-guest');
  await b.waitFor(`document.querySelector('[data-fk="gz-test-ack"], [data-fk="gz-gate-none"]') !== null`, {label: 'G: Buchung beginnt'});
  if (await has('gz-test-ack')) await click('gz-test-ack');
  await waitFk('gz-gate-none', 'G: Warnzeichen-Tor');
  await click('gz-gate-none');
  if (await visible('gz-opt-bookedFor-selbst')) await click('gz-opt-bookedFor-selbst');
  if (await visible('gz-next')) await click('gz-next');
  await b.waitFor(`document.querySelector('[data-fk^="gz-opt-region-"]') !== null`, {label: 'G: Anliegen'});
  const region = await b.eval(`(() => { const all = [...document.querySelectorAll('[data-fk^="gz-opt-region-"]')].map(e => e.dataset.fk); return all.find(f => /knie/i.test(f)) || all[0]; })()`);
  await click(region);
  for (const fk of ['gz-opt-returning-nein', 'gz-opt-insurance-GKV', 'gz-opt-accident-nein']) { await waitFk(fk); await click(fk); }
  await click('gz-next');
  await b.waitFor(`document.querySelector('[data-fk^="gz-slot-"]') !== null`, {label: 'G: Terminangebote', timeout: 12000});
  const today = (await patientState()).settings.demoDate;
  const slot = await b.eval(`document.querySelector('[data-fk^="gz-slot-"]').dataset.fk`);
  truthy(slot.slice(8, 18) > today, 'G: angebotener Termin liegt in der Zukunft', `${slot.slice(8)} nach Testtag ${today}`);
  await guard('G Terminwahl');
  await shot('gast-termine-1280');
  await click(slot);
  await click('gz-next');
  await b.waitFor(`document.getElementById('name') !== null`, {label: 'G: Ihre Daten'});
  await type('#name', GUEST.name); await type('#birth', GUEST.day); await type('#birth-month', GUEST.month); await type('#birth-year', GUEST.year); await type('#email', GUEST.email);
  await click('gz-privacy-ack');
  await click('gz-book');
  await waitFk('gz-appointment', 'G: Bestätigung', 15000);
  await guard('G Bestätigung');
  await noOverflow('G Bestätigung 1280 px');
  st = await patientState();
  const booked = st.appointments.find(a => a.status === 'booked');
  truthy(booked && st.session?.kind === 'guest' && booked.date > st.settings.demoDate, 'G: als Gast gebucht, Termin in der Zukunft', `${booked?.dateLabel}, ${booked?.timeLabel}`);
  const code = (st.messages ?? []).find(m => m.code && m.kind !== 'code')?.code ?? null;
  await shot('gast-bestaetigung-1280');
  await b.click(prepLink(booked.id));
  await prepare('gast', {width: 1280});
  await resetFromFooter('R2');
  const again = await (async () => {
    const login = {code: code ?? 'XXXX-XXXX', birthDate: `${GUEST.year}-${GUEST.month}-${GUEST.day}`};
    if (STATIC) return pageApi(`m.api.session(${JSON.stringify(login)}).then(() => ({code: 'OK'}), e => ({code: e.code}))`);
    return (await fetch(`${BASE}/api/patient/session`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(login)})).json();
  })();
  eq([Boolean(code), again.code], [true, 'CODE_INVALID'], 'R2: Buchungscode des Gasts gilt nach dem Zurücksetzen nicht mehr (Buchung entfernt)');
  await shot('nach-reset-1280');
  await close({allow: STATIC ? null : /401|Failed to load resource/});

  // ---------------------------------------------------------------- S (nur statisch): Startlinks ?start= und der Serverpfad über 404.html
  if (STATIC) {
    await open(390, 844);
    await b.goto(`${BASE}/?start=TEST-A&to=vorbereitung`);
    await b.waitFor(`location.pathname === ${JSON.stringify(`${HOME}vorbereitung.html`)} && !location.search.includes('start')`, {label: 'S: Startlink führt zur Vorbereitung', timeout: 12000});
    await b.waitFor(`document.querySelector('[data-fk="pp-welcome"], [data-fk="pp-offer"], [data-fk="pp-ack"], [data-fk="pp-start"]') !== null`, {label: 'S: Vorbereitung geladen', timeout: 12000});
    eq((await patientState()).session?.persona, 'TEST-A', 'S: ?start=TEST-A&to=vorbereitung meldet die Testperson an');
    await guard('S Startlink Vorbereitung');
    net.allow404.add(`404 ${BASE}/patient/start/TEST-B`);
    await b.goto(`${BASE}/patient/start/TEST-B`);
    await b.waitFor(`location.pathname === ${JSON.stringify(HOME)} && document.querySelector('[data-fk="gz-home-appt"]') !== null`, {label: 'S: Serverpfad /patient/start/TEST-B', timeout: 12000});
    eq((await patientState()).session?.persona, 'TEST-B', 'S: /patient/start/TEST-B (über 404.html) meldet TEST-B an');
    await b.goto(`${BASE}/?start=XYZ`);
    await b.waitFor(`location.hash === '#/anmelden' && !location.search`, {label: 'S: unbekannter Startlink', timeout: 12000});
    eq((await patientState()).session, null, 'S: unbekannter Startlink meldet ab und führt zur Anmeldung');
    await close({allow: /status of 404/});
  }

  eq(await resetViaApi(), 200, 'Ende: Demo zurückgesetzt');
  console.log(`\n${results.length} Prüfungen bestanden.`);
} catch (error) {
  console.error(`✘ ${error.message}`);
  if (b) { try { await b.screenshot(`${SHOT_PREFIX}-FEHLER`); console.log(b.logs.slice(-5)); await b.close(); } catch { /* Browser schon zu */ } }
  console.log(`\n${results.length} Prüfungen bestanden, danach ABBRUCH.`);
  await resetViaApi().catch(() => {});
  process.exit(1);
}
