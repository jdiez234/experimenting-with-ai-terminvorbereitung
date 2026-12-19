// Terminvorbereitung durch Patienten (Runde 7, Seite /patient/vorbereitung). Mobil zuerst, eine Hauptaktion je Schritt.
// Zwei gleichwertige Wege über denselben gespeicherten Stand: Gespräch (eine Frage nach der anderen, mit digitalem Begleiter) und
// Formular (alles auf einer Seite). Fragefolge, Budget und Stoppregeln aus /src/prep-paths.mjs; verbindlich ist der Server.
// Alle Antworten liegen sofort auf dem Server (Vorgang je Termin, Demo-Anmeldung); im Browser bleiben nur Oberflächenvorlieben
// (sessionStorage). Kein Modellaufruf von dieser Seite. Freitext ist Eingabedatum und löst nichts aus.
import {S, hooks, h, icon, btn, linkBtn, notice, busy, fieldControl, figure, announce, revealFocus} from './kit.mjs';
// Runde 12: Bausteine „Ruhige Hand“ aus dem Baukasten (Paket B): Terminkarte, Gelenklinie, Zeichen. Als Namensraum eingebunden und mit ?. benutzt,
// damit ein fehlender Baustein die Vorbereitung nicht anhält.
import * as K from './kit.mjs';
import {api} from './api.mjs';
import {demoResetLink} from './course.mjs';
import {pageUrl} from './paths.mjs';
import {FALLBACK_FIELDS, errorText, cleanLocations, mergeDetails, germanDate, UNKNOWN} from './model.mjs';
import * as C from './companion.mjs';
// R12 Prüfschleife 1: gemeinsame Hilfen der Patientenseite (Zeit in Europe/Berlin, Sprungziel, Geburtsdatum) – als Namensraum, mit ?. benutzt.
import * as M from './model.mjs';

const R = {
  state: null, intakeId: null, error: null, notice: null, loading: true, history: [], current: null, edit: false, values: {}, mapUi: {}, mapValues: null,
  prefs: C.loadPrefs(), speaking: false, lastSpoken: null, locked: false, saving: Promise.resolve(), savingCount: 0, savedAt: null, flowKey: null,
  // Runde 12 (Paket V): Sackgassen (problem), beendete Sitzung, Verlauf je Frage (navPush, dir), ehrliche Speicherzeile (dirty, slow, online).
  problem: null, sessionEnded: false, expired: null, reloginForm: null, navPush: false, dir: null, dirty: false, slow: 0, online: typeof navigator === 'undefined' ? true : navigator.onLine !== false, loudBatch: false
};
let PP = null; // /src/prep-paths.mjs
let PM = null; // /src/portal.mjs
let AN = null; // /src/anamnesis.mjs
const main = () => document.getElementById('main');
const intake = () => (R.state?.intakes ?? []).find(i => i.id === R.intakeId) ?? null;
const prep = () => intake()?.prep ?? null;
// R12 Prüfschleife 3 (RD1-5): „Seit wann“ trägt nur noch Dauer und Verlauf – die Schreibhand (H1), die der Plan dorthin legt, steht auf einem
// eigenen Bildschirm direkt danach (Reihenfolge und Bedingung unverändert; nur die Darstellung). Einmal je Planobjekt.
const SPLIT_PLANS = new WeakSet();
const OWN_SCREEN = ['identity.handedness'];
function splitPlan(p) {
  if (!p || SPLIT_PLANS.has(p)) return p;
  for (const list of [p.items, p.kern, p.vertiefung, p.pending, p.notOffered, [p.next]]) for (const x of Array.isArray(list) ? list : []) if (x && OWN_SCREEN.includes(x.field) && x.screen?.startsWith('zeit-')) delete x.screen;
  SPLIT_PLANS.add(p);
  return p;
}
const plan = () => splitPlan(prep()?.plan ?? null);
const appointment = () => intake()?.relatedAppointmentId ? (R.state?.appointments ?? []).find(a => a.id === intake().relatedAppointmentId) ?? null : null;
const locations = () => intake()?.concern?.locations ?? [];
const fieldsDef = () => S.fields ?? FALLBACK_FIELDS;
// Eine Schreibweise für Tag und Zeit (RD1-6): „8. Dezember“, „1. Dezember, 19:55 Uhr“ – in Praxiszeit über model.mjs.
const dayText = iso => M.dayWord?.(iso) || germanDate(iso);
const stampText = iso => M.stampWord?.(iso) || '';
const unifyDates = text => String(text ?? '').replace(/\bam (\d{2})\.(\d{2})\.(\d{4}) um (\d{2}):(\d{2}) Uhr/g, (m, d, mo, y, hh, mm) => { const t = M.stampLine?.(`${y}-${mo}-${d}T${hh}:${mm}`); return t ? `am ${t}` : m; })
  .replace(/\bam (\d{2})\.(\d{2})\.(\d{4})\b/g, (m, d, mo, y) => { const t = M.dayWord?.(`${y}-${mo}-${d}`); return t ? `am ${t}` : m; });
// Notruf im Testmodus (RP1-2): Nummern sichtbar, aber nicht wählbar. Vor dem Laden der Einstellungen gilt die sichere Seite.
const dialable = () => (settings() && PP?.dialableOf ? PP.dialableOf(settings()) : false);
const NO_DIAL = () => PP?.NO_DIAL_NOTE ?? 'Im Test nicht wählen';
// Anrufknopf (gemeinsamer Baustein callAction aus kit.mjs, wie auf /patient): wählbar ein Link mit Telefonzeichen; im Testmodus dieselbe Fläche als
// Text mit dem Hinweis „Im Test nicht wählen“. primary: die eine empfohlene Handlung (rot, groß).
function callBtn({label, href, fk = null, primary = false}) {
  if (!href) return null;
  if (K.callAction) return K.callAction({href, label, primary, fk});
  if (dialable()) return h('a', {class: `btn${primary ? ' btn-primary' : ''}`, href, 'data-fk': fk}, label);
  return h('p', {class: 'btn', 'data-fk': fk, 'data-test-call': 'true'}, `${String(label).replace(/ anrufen$/, '')} – ${NO_DIAL()}`);
}
document.addEventListener('click', event => { const a = event.target?.closest?.('a[href^="tel:"]'); if (a && !dialable()) { event.preventDefault(); announce(`${NO_DIAL()}.`); } }, true);
const settings = () => R.state?.settings ?? null;
// Testmodus (GZJ_TEST_MODE=1, docs/API.md Z6): gelesen nur über die API.
const testMode = () => Boolean(PP?.testModeOf?.(settings()));
// Entwicklervermerke („Demo-Wortlaut …“) stehen im Testmodus nicht im Lesetext (T12-12); der Vermerk „ärztlich freizugeben“ steht unter „Über diese Testversion“ und auf der Testleitungsseite (RP1-13).
const demoNote = () => (testMode() ? null : PM?.PATIENT_DEMO_NOTE ?? 'Demo-Wortlaut, ärztlich noch nicht freigegeben.');
const demoNoteLine = (fk = null, cls = 'pt-hint') => { const t = demoNote(); return t ? h('p', {class: cls, 'data-fk': fk}, t) : null; };
const card = a => PP?.appointmentCardText?.(a) ?? null;
// Testmodus (J12-16): die fiktive Testnummer mit Vermerk statt „in dieser Demo nicht hinterlegt“; nie ein tel:-Ziel.
const testPhoneText = () => { const t = settings()?.testRun; return testMode() && t?.phone ? `Telefon der Praxis: ${t.phone} (${t.phoneNote ?? 'Testnummer – bitte nicht anrufen'}).` : null; };
// Rückweg zu „Mein Termin“ der Patientenseite (docs/R12-JOURNEYS.md, Schnittstellenregel).
const myAppointmentHref = () => { const a = appointment(); return pageUrl(a ? `/patient#/termin/${a.id}` : '/patient'); };
C.onSpeaking(on => { R.speaking = on; const fig = document.querySelector('.pc-avatar'); if (fig) fig.classList.toggle('is-speaking', on); });

// ---------------------------------------------------------------- Laden und Routen

async function boot() {
  try {
    [PP, PM, S.bodymap, AN] = await Promise.all([import('../src/prep-paths.mjs'), import('../src/portal.mjs'), import('../src/bodymap.mjs'), import('../src/anamnesis.mjs')]);
    // Review M8-13: Warum-Texte der Terminvorbereitung (keine Zusage einer Reaktion).
    S.fields = PM.PREP_FIELDS ?? PM.PORTAL_FIELDS;
    // R11-Review P11-9: „(freiwillig)“ nicht an jeder Frage (die Willkommensseite sagt „Fast alles ist freiwillig“), einheitlich „Weiß nicht“.
    S.noReq = true;
    S.portalModule = PM;
  } catch {
    R.error = 'Die Seite konnte nicht vollständig geladen werden. Bitte neu laden.';
  }
  S.flow = {activityUi: {}, activityUiNs: {}};
  // Startlink der Testleitung (docs/API.md Nachtrag 8): „?neu=1“ leert vor dem ersten Rendern den Fensterspeicher und verschwindet aus der Adresse.
  const fresh = new URLSearchParams(location.search).get('neu') === '1';
  if (fresh) { try { window.sessionStorage.clear(); } catch { /* ohne Speicher nichts zu leeren */ } history.replaceState(history.state, '', location.pathname + location.hash); R.prefs = C.loadPrefs(); }
  await loadState();
  if (fresh && R.state && !R.state.patient) R.state.sessionExpired = false;
  if (noteRun()) return;
  R.loading = false;
  armIdle();
  await enter(routeNow());
}
async function loadState() {
  try {
    const result = await api.state();
    R.state = result.state;
  } catch (error) { R.error = errorText(error, 'load'); }
  notePerson();
}
// Neuer Testlauf (RT1-5): Die Kennung des Testlaufs ändert sich bei „Sitzung beenden und alles löschen“ und bei jedem Neustart. Ein offenes Fenster
// vergleicht sie – beim Laden, wenn es wieder sichtbar wird, und in Ruhe alle 20 Sekunden über api.run (GET /api/patient/run, ohne Sitzung, ohne Nutzdaten) –
// und räumt bei Abweichung auf: Fensterspeicher und Arbeitsstand leer, zurück zur Patientenseite. Nichts von der vorigen Person bleibt stehen.
const RUN_KEY = 'gzj-prep-run';
let runChecked = 0;
let leaving = false;
function newRun() {
  if (leaving) return true;
  leaving = true;
  C.stop();
  try { window.sessionStorage.clear(); } catch { /* nichts */ }
  R.state = null; R.values = {}; R.history = []; R.partSeen = null;
  main()?.replaceChildren(h('p', {role: 'status'}, 'Ein neuer Testlauf hat begonnen. Sie werden zur Startseite geleitet …'));
  location.replace(pageUrl('/patient?neu=1'));
  return true;
}
// Kennung aus dem geladenen Stand merken; true, wenn dieses Fenster aus einem früheren Testlauf stammt (dann wird aufgeräumt).
function noteRun(key = PP?.runKeyOf?.(settings()) ?? null) {
  if (!key) return false;
  const known = windowStore.get(RUN_KEY);
  if (PP.runChanged(known, key)) return newRun();
  windowStore.set(RUN_KEY, key);
  return false;
}
async function checkRun({force = false} = {}) {
  if (leaving || !testMode() || (!force && Date.now() - runChecked < 4000)) return;
  runChecked = Date.now();
  // Netzaufrufe nur über api.mjs (api.run: {testMode, run, runKey} oder null, wenn nicht erreichbar).
  const info = await api.run?.().catch(() => null) ?? null;
  if (!info || info.testMode === false || info.active === false) return;
  noteRun(info.runKey ?? (info.run !== undefined && info.run !== null ? `run-${info.run}` : null));
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkRun(); });
window.addEventListener('pageshow', event => { checkRun({force: event.persisted === true}); });
window.addEventListener('focus', () => { checkRun(); });
setInterval(() => { if (document.visibilityState === 'visible') checkRun(); }, 20000);
const routeNow = () => (PP?.parsePrepRoute ? PP.parsePrepRoute(location.hash) : {name: 'start', key: null});

// Runde 12 (T12-2): Dieses Fenster merkt sich nur, für welche Person es zuletzt offen war. Wechselt die Person (Startlink, neue Anmeldung,
// Personenwechsel), bleibt nichts von der vorigen in der Oberfläche: Arbeitswerte, Verlauf, Vorlieben und Bestätigungen werden verworfen.
const PERSON_KEY = 'gzj-prep-person';
const TEST_ACK_KEY = 'gzj-prep-test-ack';
const windowStore = {
  get(key) { try { return window.sessionStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { window.sessionStorage.setItem(key, value); } catch { /* ohne Speicher gilt nur der Arbeitsspeicher */ } },
  drop(...keys) { try { for (const k of keys) window.sessionStorage.removeItem(k); } catch { /* nichts */ } }
};
function notePerson() {
  const id = R.state?.patient?.id ?? null;
  const before = windowStore.get(PERSON_KEY);
  if (id && before && before !== id) resetWindow();
  if (id) windowStore.set(PERSON_KEY, id);
}
function resetWindow() {
  C.stop();
  Object.assign(R, {intakeId: null, values: {}, history: [], current: null, edit: false, mapUi: {}, mapValues: null, notice: null, offer: null, problem: null, savedAt: null, dirty: false,
    minutesShown: null, minutesBasis: null, safetyOpen: false, safetyWarned: false, safetyPick: null, safetyAll: false, urgentList: false, treatOpen: null, whenOpen: null, thinnerOther: false,
    recheckAll: false, zeitnahAt: null, pauseCall: false, openListOpen: false, settingsOpen: false, screenGroup: null, lastSpoken: null, locked: false, ackLocal: null});
  R.failed.clear();
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  windowStore.drop('gzj-prep-ui', TEST_ACK_KEY, PERSON_KEY);
  R.prefs = C.loadPrefs();
  S.flow = {activityUi: {}, activityUiNs: {}};
}
// Offene Sitzung beenden (Abmelden, Startlink für eine andere Person): Server-Sitzung, Fensterspeicher und Arbeitsstand.
async function leaveSession() {
  await api.logout().catch(() => {});
  resetWindow();
  R.state = R.state?.settings ? {settings: R.state.settings, intakes: [], appointments: [], patient: null} : null;
  await loadState();
}
// Die Sitzung ist serverseitig beendet (abgelaufen, Testlauf zurückgesetzt): nichts von der Person bleibt sichtbar.
function sessionEnded() {
  const keep = R.state?.settings ? {settings: R.state.settings, intakes: [], appointments: [], patient: null} : null;
  resetWindow();
  R.state = keep; R.sessionEnded = true; R.error = null;
  if (location.hash !== '#/') history.replaceState(null, '', '#/');
  render({focusTitle: true});
}
// Sitzung abgelaufen (RT1-7, 401 SESSION_EXPIRED): eine klare Seite mit dem passenden Rückweg. Anders als bei „Sitzung beendet“ bleiben die Antworten
// dieses Fensters im Arbeitsspeicher (nicht sichtbar), bis dieselbe Person wieder angemeldet ist – dann geht es an derselben Stelle weiter.
function sessionExpired() {
  if (R.expired) return;
  R.expired = {...(PP.reloginWay?.(R.state?.session ?? null, R.state?.patient ?? null) ?? {way: 'offen'}), patientId: R.state?.patient?.id ?? null, kept: Boolean(R.intakeId)};
  R.reloginForm = null; R.error = null; R.notice = null; R.locked = false;
  C.stop();
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  render({focusTitle: true});
  announce('Ihre Sitzung ist abgelaufen. Bitte melden Sie sich wieder an. Ihre Antworten bleiben erhalten.');
  // Im Testmodus kann der Grund auch ein neuer Testlauf sein: dann wird aufgeräumt statt neu angemeldet.
  checkRun({force: true});
}
async function relogin(body) {
  const x = R.expired ?? {};
  const f = R.reloginForm ??= {code: '', values: {}, error: null, sending: false};
  if (f.sending) return;
  f.sending = true; f.error = null; busy(true);
  try {
    const r = await api.session(body);
    if (r.state) R.state = r.state;
    // Angehörige: dieselbe Person wie vor dem Ablauf wieder aktiv setzen.
    if (x.patientId && R.state?.patient?.id !== x.patientId && (R.state?.persons ?? []).some(p => p.id === x.patientId)) {
      try { const sw = await api.action('switchPerson', {patientId: x.patientId}); if (sw.state) R.state = sw.state; } catch { /* dann gilt die angemeldete Person */ }
    }
  } catch (error) {
    f.sending = false; busy(false);
    f.error = error.code === 'CODE_INVALID' ? 'Zu diesen Angaben finden wir keinen Termin. Bitte prüfen Sie den Code und das Geburtsdatum.' : errorText(error);
    render({focus: '[data-fk="pp-relogin-error"]'});
    return;
  }
  busy(false);
  R.expired = null; R.reloginForm = null; R.error = null; R.sessionEnded = false;
  noteRun();
  if (!(x.patientId && R.state?.patient?.id === x.patientId && intake())) { resetWindow(); notePerson(); await enter(routeNow()); return; }
  windowStore.set(PERSON_KEY, x.patientId);
  R.failed.clear();
  R.notice = 'Sie sind wieder angemeldet. Ihre Antworten sind noch da.';
  armIdle();
  render({focusTitle: true});
  announce(R.notice);
  // Was beim Ablauf noch nicht gespeichert war, wird jetzt nachgesendet.
  if (R.dirty) runAuto();
}
// Bestätigung im Testmodus („nur erfundene Angaben“), je Person und Fenster einmal.
const acked = () => { const id = R.state?.patient?.id ?? ''; return Boolean(id) && (R.ackLocal === id || windowStore.get(TEST_ACK_KEY) === id); };
// RP1-10: Wurde „nur erfundene Angaben“ bei der Buchung schon bestätigt (fromBooking.testAck), fragt die Vorbereitung nicht noch einmal.
const needsAck = () => testMode() && !acked() && !(PP?.bookingCarry?.(prep()?.fromBooking)?.testAck);

// Einstieg: Startlink einer Demo-Person (#/start/A…D, nur ohne Testmodus), Termin aus Buchung oder „Mein Termin“ (#/termin/<id>, Z2), sonst die offene Sitzung.
async function enter(route) {
  R.problem = null; R.offer = null; R.sessionEnded = false; R.expired = null;
  const flow = route.name === 'start' && route.key && !testMode() ? demoFlows().find(f => f.key === route.key) ?? null : null;
  R.flowKey = flow?.key ?? null;
  // T12-2: Ein Startlink für eine andere Person beendet zuerst die offene Sitzung.
  if (flow && R.state?.patient && flow.patientId !== R.state.patient.id) { await leaveSession(); R.flowKey = flow.key; }
  if (!R.state?.patient && R.state?.sessionExpired) { R.expired = {way: 'offen', patientId: null, kept: false}; go('#/', {replace: true}); return; }
  if (route.name === 'termin') {
    if (!R.state?.patient) { R.problem = 'anmelden'; go('#/', {replace: true}); return; }
    await openPreparation({appointmentId: route.appointmentId, create: true});
    return;
  }
  // QA-Review Q11: Mit bestehender Sitzung nicht automatisch eine Vorbereitung anlegen – vorhandene öffnen, sonst fragen.
  if (R.state?.patient) await openPreparation({create: false});
  else go(flow ? `#/start/${flow.key}` : '#/', {replace: true});
}
const ROUTE = /^#\/(start\/[A-D]|termin\/[A-Za-z0-9_-]+|willkommen|hinweis|frage|formular|mehr|pruefen|fertig|pause|dringend)?$/;
function go(hash, {replace = false, focus = true} = {}) {
  if (!ROUTE.test(hash)) hash = '#/';
  R.navPush = false;
  if (location.hash !== hash) { if (replace) history.replaceState(null, '', hash); else history.pushState(null, '', hash); }
  render({focusTitle: focus});
}
// Browser-Zurück und -Vor (T12-7): Jede Frage hat einen Verlaufseintrag {q: Schlüssel}; die Taste führt zur vorigen Frage, nicht aus dem Ablauf.
window.addEventListener('popstate', event => {
  const route = routeNow();
  // „Zum Inhalt“ (#main) ist ein Sprungziel, kein Schritt (RT1-2).
  if (route.name === 'skip' || M.isSkipHash?.(location.hash)) return;
  if ((route.name === 'start' && route.key) || route.name === 'termin') { enter(route); return; }
  if (location.hash !== '#/frage') R.edit = false;
  const target = event.state?.q ?? null;
  if (location.hash === '#/frage' && target && intake() && target !== R.current) {
    flushAuto();
    const leaving = R.current ? plan()?.items.find(x => x.key === R.current) : null;
    if (leaving && PP.savesOnNext(leaving)) for (const x of R.screenGroup ?? []) delete R.values[x.key];
    const move = PP.historyMove(R.history, R.current, target);
    if (plan()?.items.some(x => x.key === move.current)) { R.history = move.stack; R.current = move.current; R.dir = move.direction; R.edit = Boolean(event.state?.edit); }
    R.notice = null; R.dirty = false;
    C.stop();
  }
  render({focusTitle: true});
});
// Den Verlaufseintrag der angezeigten Frage führen: neuer Eintrag nach „Weiter“, sonst wird der aktuelle ersetzt.
function syncHistory(root) {
  if (location.hash !== '#/frage') return;
  const key = root.querySelector('[data-fk="pp-dialog"]')?.dataset.key ?? null;
  if (!key) {
    // Nach der letzten Frage steht die Prüfseite: als eigener Eintrag, damit „Zurück“ zur letzten Frage führt.
    if (R.navPush && root.querySelector('[data-fk="pp-review"]')) { R.navPush = false; history.pushState(null, '', '#/pruefen'); }
    return;
  }
  const st = history.state;
  if (st?.q === key) { R.navPush = false; return; }
  const entry = {q: key, n: R.history.length, edit: R.edit || undefined};
  if (st?.q && R.navPush) history.pushState(entry, '', '#/frage'); else history.replaceState(entry, '', '#/frage');
  R.navPush = false;
}
hooks.go = () => render();
hooks.render = opts => render(opts);

// Angehörige (docs/API.md Z4): Hat die aktive Person keinen passenden Termin, bei den eigenen Angehörigen suchen (z. B. Elternteil öffnet den Termin des Kindes).
async function pickAcrossPersons(pick) {
  const persons = R.state?.persons ?? [];
  const home = R.state?.activePersonId ?? R.state?.patient?.id ?? null;
  const others = persons.filter(p => p.id !== home);
  if (!others.length) return null;
  for (const p of others) {
    try { const r = await api.action('switchPerson', {patientId: p.id}); if (r.state) R.state = r.state; } catch { continue; }
    const target = pick();
    if (target) { windowStore.set(PERSON_KEY, R.state?.patient?.id ?? ''); return target; }
  }
  try { const r = await api.action('switchPerson', {patientId: home}); if (r.state) R.state = r.state; } catch { /* Sitzung bleibt bei der zuletzt gewählten Person */ }
  return null;
}
// Den Termin und seine Vorbereitung öffnen (idempotent auf dem Server). appointmentId: ausdrücklich genannter Termin (Gast, Konto, Testkonto).
async function openPreparation({create = true, appointmentId = null} = {}) {
  const today = settings()?.demoDate ?? '';
  const pick = () => PP.prepTarget(R.state?.appointments, {appointmentId, preferredId: demoFlows().find(f => f.patientId === R.state?.patient?.id)?.appointmentId ?? null, today});
  R.offer = null; R.problem = null;
  let target = pick();
  if (!target) target = await pickAcrossPersons(pick);
  if (!target) { R.problem = appointmentId ? PP.prepTargetProblem(R.state?.appointments, appointmentId, today) : 'kein_termin'; go('#/', {replace: true}); return; }
  const existing = (R.state.intakes ?? []).find(i => i.kind === 'voranamnese' && i.relatedAppointmentId === target.id && i.status !== 'abgebrochen');
  if (!existing && !create) { R.offer = target; go('#/', {replace: true}); return; }
  try { await act('startPreparation', {appointmentId: target.id}, {quiet: true, after: r => { R.intakeId = r.extra.intakeId; }}); }
  catch { if (!R.sessionEnded) { R.problem = 'fehler'; go('#/', {replace: true}); } return; }
  const i = intake();
  if (!i) { go('#/', {replace: true}); return; }
  go(i.submittedAt && i.status !== 'ergaenzung' ? '#/fertig' : needsAck() ? '#/hinweis' : '#/willkommen', {replace: true});
}
const demoFlows = () => R.state?.settings?.portal?.prepDemo ?? [];

// Serveraktion; Ergebnis übernimmt den Stand. Fehler bleiben sichtbar, lokale Eingaben gehen nicht verloren.
const SLOW_MS = 400;
const SLOW_TEXT = {updatePreparation: 'Wird gespeichert …', confirmPreparation: 'Wird gesendet …'};
async function act(type, payload, {after = null, quiet = false} = {}) {
  busy(true);
  let slowOn = false;
  const slowTimer = setTimeout(() => { slowOn = true; R.slow++; paintSaved(); announce(SLOW_TEXT[type] ?? 'Einen Moment bitte …'); }, SLOW_MS);
  try {
    // Aktionen der Vorbereitung laufen über die Sitzung; ein mitgesendeter Vorgangsschlüssel der Buchung wird vom Server geduldet (V-S1).
    const result = await api.action(type, payload);
    if (result.state) R.state = result.state;
    R.error = null;
    after?.(result);
    return result;
  } catch (error) {
    // Sitzung serverseitig beendet (abgelaufen oder Testlauf zurückgesetzt): eigene Seite statt Fehlermeldung, nichts bleibt sichtbar.
    // RT1-7: abgelaufen (SESSION_EXPIRED) ist kein Netzfehler und keine Sackgasse – Seite mit Rückweg „Wieder anmelden“, Antworten bleiben im Fenster.
    if (error.code === 'SESSION_EXPIRED') { clearTimeout(slowTimer); if (slowOn) { slowOn = false; R.slow--; } sessionExpired(); throw error; }
    if (error.status === 401 || error.code === 'PATIENT_SESSION') { clearTimeout(slowTimer); if (slowOn) { slowOn = false; R.slow--; } sessionEnded(); throw error; }
    R.error = `${errorText(error)}${error.code === 'NETWORK' || error.code === 'TIMEOUT' ? ' Ihre Eingabe ist noch auf dieser Seite.' : ''}`;
    if (!quiet) render();
    throw error;
  } finally {
    clearTimeout(slowTimer);
    if (slowOn) { R.slow--; paintSaved(); }
    busy(false);
  }
}
// Abgelehnte Aufrufe ohne eigenen Fänger (D12-13): nie als unbehandelte Ausnahme enden; die Meldung steht auf der Seite.
window.addEventListener('unhandledrejection', event => {
  if (event.reason?.name !== 'ApiError') return;
  event.preventDefault();
  if (!R.sessionEnded && !R.expired && !R.error) { R.error = errorText(event.reason); render({keepScroll: true}); }
});
// Verbindung (J12-25): ruhiger Hinweis in der Speicherzeile; bei Rückkehr wird Offenes nachgesendet.
const paintOffline = () => { const off = document.getElementById('gz-offline'); if (off) off.hidden = R.online; };
window.addEventListener('offline', () => { R.online = false; paintOffline(); paintSaved(); announce('Keine Verbindung. Ihre Auswahl bleibt auf dieser Seite.'); });
// RD2-17: Mit der Verbindung wird Ausstehendes nachgesendet; die Speicherzeile wechselt danach von selbst auf „Gespeichert um …“.
window.addEventListener('online', () => {
  R.online = true; paintOffline();
  const retry = [...R.failed].map(key => plan()?.items.find(x => x.key === key)).filter(it => it && !PP.savesOnNext(it) && it.field !== 'concern.locations');
  if (retry.length) for (const it of retry) saveItem(it, {quiet: true}).then(() => paintSaved({pulse: true}), () => paintSaved());
  else if (R.failed.size || R.dirty) runAuto();
  paintSaved();
});

// ---------------------------------------------------------------- Antworten: Werte ↔ Speichern

// Arbeitswerte einer Frage im Format von fieldControl: {[field]: wert, unknown:[field], states:{field: zustand}}.
function valuesFromServer(item) {
  const field = item.field;
  const out = {unknown: [], states: {}};
  let raw;
  if (item.locationId) {
    const l = locations().find(x => x.id === item.locationId);
    raw = l?.detailStates?.[field] ?? l?.details?.[field];
  } else {
    const i = intake();
    const st = i?.concern?.answerStates?.[field];
    if (st) raw = st;
    else if ((i?.concern?.unknown ?? []).includes(field)) raw = UNKNOWN;
    else raw = PM.fieldValue(i, field);
  }
  if (raw === UNKNOWN) out.unknown = [field];
  else if (typeof raw === 'string' && PM.ANSWER_STATES.includes(raw) && !(fieldsDef()[field]?.options ?? []).some(o => o.value === raw)) out.states = {[field]: raw};
  // Leere Zustandsangabe ({state: null}, z. B. Allergien im neuen Vorgang) gilt als unbeantwortet.
  else if (raw !== null && raw !== undefined && raw !== '' && !(Array.isArray(raw) && !raw.length) && !(typeof raw === 'object' && !Array.isArray(raw) && 'state' in raw && !raw.state)) out[field] = structuredClone(raw);
  return out;
}
// Patientenreview P8-8: „Wann ist es passiert?“ aus „Seit wann?“ derselben Stelle vorbelegt (sichtbar, änderbar; gespeichert erst mit „Weiter“).
const SINCE_TO_WHEN = {heute_gestern: 'heute_gestern', tage: 'tage', wochen: 'wochen', monate: 'laenger', laenger: 'laenger'};
// R11 (P11-2): bei mehreren Stellen steht der Unfall jetzt vor „Seit wann“ der weiteren Stellen – „Seit wann“ einer verletzten Stelle aus dem
// Unfallzeitpunkt vorbelegt (sichtbar gewählt, änderbar; gespeichert erst mit „Weiter“).
const WHEN_TO_SINCE = {heute_gestern: 'heute_gestern', tage: 'tage', wochen: 'wochen'};
function prefilled(item, out) {
  if (item.field === 'concern.since' && item.locationId && out[item.field] === undefined && !(out.unknown ?? []).length && !Object.keys(out.states ?? {}).length) {
    const l = locations().find(x => x.id === item.locationId);
    const when = R.values[`L:${item.locationId}:concern.injuryWhen`]?.['concern.injuryWhen'] ?? l?.details?.['concern.injuryWhen'];
    return WHEN_TO_SINCE[when] && (PM.injuredLocationIds?.(intake()) ?? []).includes(item.locationId) ? {...out, [item.field]: WHEN_TO_SINCE[when], prefilledFrom: 'unfall'} : out;
  }
  if (item.field !== 'concern.injuryWhen' || !item.locationId || out[item.field] !== undefined || (out.unknown ?? []).length || Object.keys(out.states ?? {}).length) return out;
  const l = locations().find(x => x.id === item.locationId);
  const since = R.values[`L:${item.locationId}:concern.since`]?.['concern.since'] ?? l?.details?.['concern.since'];
  if (!SINCE_TO_WHEN[since]) return out;
  return {...out, [item.field]: SINCE_TO_WHEN[since], prefilled: since};
}
const valuesOf = item => (R.values[item.key] ??= prefilled(item, valuesFromServer(item)));
function patchValue(values, field) {
  if ((values.unknown ?? []).includes(field)) return UNKNOWN;
  if (values.states?.[field]) return values.states[field];
  const v = values[field];
  if (v === null || v === undefined || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length)) return undefined;
  return v;
}
// Stellen im Patch-Format mit den Angaben JEDER Stelle (auch der Hauptbeschwerde); cleanLocations allein verwirft sie bei main.
function prepLocations(list) {
  // QA-Review Q2: Neue Stellen bekommen nie die ID einer früher entfernten Stelle.
  const retired = new Set(prep()?.retiredLocationIds ?? []);
  const known = new Set(locations().map(l => l.id));
  const used = new Set([...retired, ...known, ...list.map(l => l.id)]);
  let n = Math.max(0, ...[...used].map(id => Number(/^s(\d+)$/.exec(id ?? '')?.[1] ?? 0)));
  list = list.map(l => (retired.has(l.id) && !known.has(l.id) ? {...l, id: `s${++n}`} : l));
  const base = cleanLocations(list);
  return base.map((l, index) => {
    const details = mergeDetails(list[index]);
    return Object.keys(details).length ? {...l, details} : (({details: _drop, ...rest}) => rest)(l);
  });
}
// Speichern hintereinander (Warteschlange), jeweils aus dem aktuellsten Serverstand gebaut.
// QA-Review Q4: fehlgeschlagene Speicherungen bleiben vermerkt (R.failed); Pause, Prüfen, Wechsel und Bestätigen prüfen das.
// QA-Review Q5: Während in einem Textfeld getippt wird, nicht neu zeichnen – nur die Zeile „Gespeichert“ aktualisieren.
R.failed = new Set();
// Runde 12 (T12-6): quiet = Speicherung je Auswahl im Gespräch – nur die Speicherzeile wird aktualisiert (kein Neuzeichnen unter dem Finger).
function enqueue(task, key = '*', {quiet = false} = {}) {
  R.savingCount++;
  if (!quiet) R.loudBatch = true;
  const run = R.saving.then(task).then(() => { R.failed.delete(key); }, () => { R.failed.add(key); }).finally(() => {
    R.savingCount--;
    if (R.savingCount) return;
    const loud = R.loudBatch;
    R.loudBatch = false;
    if (!R.failed.size) { R.savedAt = new Date(); R.dirty = false; }
    const active = document.activeElement;
    const typing = active && (active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && ['text', 'tel', ''].includes(active.type)));
    if (!loud || (typing && !R.failed.size)) { paintSaved({pulse: !R.failed.size}); return; }
    render({keepScroll: true, keepFocus: active?.dataset?.fk ? `[data-fk="${active.dataset.fk}"]` : active?.id ? `#${CSS.escape(active.id)}` : null});
  });
  R.saving = run;
  return run;
}
// Speichern mit Konfliktprüfung je Vorgang (QA-Review Q3): bei INTAKE_CHANGED Stand neu laden und einmal erneut versuchen.
async function savePrep(build) {
  try { return await act('updatePreparation', {...build(), basedOn: intake()?.updatedAt}, {quiet: true}); }
  catch (error) {
    if (error.code !== 'INTAKE_CHANGED') throw error;
    const fresh = await api.state();
    if (fresh.state) R.state = fresh.state;
    R.notice = 'Ihre Vorbereitung wurde in einem anderen Fenster geändert. Wir haben den aktuellen Stand geladen.';
    return act('updatePreparation', {...build(), basedOn: intake()?.updatedAt}, {quiet: true});
  }
}
function saveItem(item, {skip = false, quiet = false} = {}) {
  return enqueue(async () => {
    const i = intake();
    if (!i) return;
    const mode = R.prefs.mode === 'formular' ? 'formular' : 'dialog';
    const values = R.values[item.key];
    const v = values ? patchValue(values, item.field) : undefined;
    if (v === undefined) {
      if (skip && !item.done) await savePrep(() => ({intakeId: i.id, mode, skip: [item.key]}));
      return;
    }
    const unskip = (prep()?.skipped ?? []).includes(item.key) ? {unskip: [item.key]} : {};
    if (item.locationId) {
      // Liste erst beim Senden aus dem aktuellsten Stand bauen (nach einem Konflikt neu geladen).
      const build = () => ({intakeId: i.id, mode, ...unskip, patch: {'concern.locations': prepLocations(locations().map(l => ({...l, details: {...(l.details ?? {})}, detailStates: {...(l.detailStates ?? {})}}))).map(l => (l.id !== item.locationId ? l : {...l, details: {...(l.details ?? {}), [item.field]: v,
        // Stärke im Kern (V4k) mit festem Bezug „meistens in den letzten 7 Tagen“ – auch als einzelne Frage auf ihrem Bildschirm (RD1-5).
        ...(item.rule === 'V4k' && !l.details?.['concern.intensityRef'] ? {'concern.intensityRef': 'meistens'} : {})}}))}});
      await savePrep(build);
    } else {
      await savePrep(() => ({intakeId: i.id, mode, patch: {[item.field]: v}, ...unskip}));
    }
    // Arbeitswerte bleiben erhalten: Ein noch fokussiertes Feld schreibt weiter in dasselbe Objekt (sonst gingen Tastenanschläge verloren).
  }, item.key, {quiet});
}
// Runde 8: mehrere Fragen eines Bildschirms (Sicherheitsblock, Wann und Wie eines Unfalls, Gehen, Beruf/Sport) in einer Speicherung.
// Unbeantwortete Fragen gelten mit „Weiter“ als übersprungen (wie bei Einzelfragen); freiwillige nicht. Review PR2-2: „Überspringen“ übernimmt
// bereits gewählte Antworten wie „Weiter“ und markiert nur die leeren Fragen als übersprungen. Review PR10-1: auch sofort eingeblendete
// Anschlussfragen (synthetic) – sie stehen sichtbar auf dem Bildschirm; ein Tipp auf „Weiter“ geht weiter (der Server übernimmt nur Schlüssel des Plans).
function saveGroup(items, {skip = true, quiet = false} = {}) {
  return enqueue(async () => {
    const i = intake();
    if (!i) return;
    const mode = R.prefs.mode === 'formular' ? 'formular' : 'dialog';
    const caseP = {};
    const locP = {};
    const skipKeys = [];
    const unskip = [];
    for (const it of items) {
      const values = R.values[it.key];
      const v = values ? patchValue(values, it.field) : undefined;
      if (v === undefined) { if (skip && !it.done && !it.optional) skipKeys.push(it.key); continue; }
      if ((prep()?.skipped ?? []).includes(it.key)) unskip.push(it.key);
      if (it.locationId) (locP[it.locationId] ??= {})[it.field] = v; else caseP[it.field] = v;
      // R10-Review PR3-3: Stärke im Kern mit festem Bezug „meistens in den letzten 7 Tagen“ (V4k).
      if (it.rule === 'V4k' && it.locationId && !locOf(it)?.details?.['concern.intensityRef']) locP[it.locationId]['concern.intensityRef'] = 'meistens';
    }
    if (!Object.keys(caseP).length && !Object.keys(locP).length && !skipKeys.length) return;
    const build = () => {
      const patch = {...caseP};
      if (Object.keys(locP).length) patch['concern.locations'] = prepLocations(locations().map(l => ({...l, details: {...(l.details ?? {})}, detailStates: {...(l.detailStates ?? {})}})))
        .map(l => (locP[l.id] ? {...l, details: {...(l.details ?? {}), ...locP[l.id]}} : l));
      return {intakeId: i.id, mode, ...(Object.keys(patch).length ? {patch} : {}), ...(skipKeys.length ? {skip: skipKeys} : {}), ...(unskip.length ? {unskip} : {})};
    };
    await savePrep(build);
  }, items[0]?.key ?? '*', {quiet});
}
// Körperkarte: Liste aus der Karte speichern (Angaben je Stelle bleiben an ihrer Stelle).
async function saveLocations(list) {
  R.mapUi.busy = true; R.mapUi.error = null;
  R.mapValues = prepLocations(list);
  render({keepFocus: R.mapUi.focus ?? null, keepScroll: true});
  await enqueue(async () => {
    try {
      await act('updatePreparation', {intakeId: R.intakeId, mode: R.prefs.mode, patch: {'concern.locations': prepLocations(list)}, basedOn: intake()?.updatedAt}, {quiet: true});
      R.mapValues = null;
    } catch (error) {
      if (error.code === 'INTAKE_CHANGED') { const fresh = await api.state(); if (fresh.state) R.state = fresh.state; R.mapValues = null; }
      R.mapUi.error = `Die Stelle wurde nicht gespeichert. ${errorText(error)}`;
      throw error;
    }
  }, 'C:concern.locations');
  R.mapUi.busy = false;
  render({keepFocus: R.mapUi.focus ?? null, keepScroll: true});
  R.mapUi.focus = null;
}
const mapValuesNow = () => {
  const list = R.mapValues ?? prepLocations(locations().map(l => ({...l})));
  const i = intake();
  const st = i?.concern?.answerStates?.['concern.locations'];
  return {'concern.locations': list, unknown: (i?.concern?.unknown ?? []).filter(f => f === 'concern.locations'), states: st ? {'concern.locations': st} : {}};
};

// ---------------------------------------------------------------- Bausteine

// Runde 8: Wortlaut je Zielgruppe („Ihr Kind“, O10) und mit Stelle, wo die Frage eine Stelle meint.
const audience = () => prep()?.audience ?? null;
const isChildPath = () => ['klein', 'kind'].includes(audience()?.group);
// R12 Prüfschleife 2 (RP1-22): Der frühere Unterscheidungsbildschirm ist zwei Bildschirme – „Beginn und Auslöser“ (beginn) und das Muster der Region (muster).
const isMuster = screen => Boolean(screen?.startsWith('muster-') || screen?.startsWith('beginn-'));
const TERMIN_SCREENS = ['termin', 'bisher'];
// Patientenreview P8 (Kürze): auf dem Bildschirm „Seit wann/Verlauf (+ Unfall)“ kurze Feldtitel; die Frage selbst steht in der Sprechblase.
// R10-Review PR3-3 (Schleife 3): Schmerzstärke 0–10 an der Hauptbeschwerde im Kern; Bezug fest „meistens, letzte 7 Tage“ (wird mitgespeichert).
const ZEIT_TITLES = {'concern.since': () => 'Seit wann ungefähr?', 'concern.course': () => 'Und seitdem?', 'concern.intensity': () => 'Wie stark meistens in den letzten 7 Tagen?',
  'concern.injuryAny': child => (child ? 'Fing es bei Ihrem Kind mit einem Sturz, Unfall oder einer Verletzung an?' : 'Fing es mit einem Sturz, Unfall oder einer Verletzung an?')};
// Runde 10: Fragen des Unterscheidungsbildschirms nennen die Stelle („Trifft etwas davon auf Ihr rechtes Knie zu?“, PP.musterTexts).
const locOf = item => (item.locationId ? locations().find(l => l.id === item.locationId) ?? null : null);
// Zeitgrenze (R10): kürzere Feldfragen nur in der Vorbereitung (Überschrift bzw. Stellenname nennen die Stelle schon).
const radiates = item => { const l = item ? locOf(item) : null; return Boolean(l && ((l.radiatesTo ?? []).length || l.radiation === 'ja')); };
const PREP_LABELS = {'concern.observations': () => (isChildPath() ? null : 'Haben Sie dort etwas davon bemerkt?'),
  // R11 (P11-17): nach „Strahlt es aus?“ klingt der Kribbel-Ort sonst wie dieselbe Frage.
  'concern.tinglingWhere': item => (radiates(item) ? (isChildPath() ? 'Und das Kribbeln bei Ihrem Kind – wo genau? Das kann anders sein als der Schmerz.' : 'Und das Kribbeln – wo genau? Das kann anders sein als der Schmerz.') : null), 'concern.mainLimitation': () => (isChildPath() ? null : 'Was ist am wichtigsten?'),
  // R10-Review PR3-3: Ziel nur noch als konkretes Ziel in eigenen Worten.
  'concern.goal': () => (isChildPath() ? null : 'Gibt es ein konkretes Ziel?')};
const R10_LABELS = {'concern.relief': () => (isChildPath() ? 'Wird es bei Ihrem Kind eher bei Bewegung oder in Ruhe besser?' : 'Wird es eher bei Bewegung oder in Ruhe besser?'),
  'concern.visitWish': () => PM.labelFor('concern.visitWish', audience()), 'concern.treatmentsTried': () => PM.labelFor('concern.treatmentsTried', audience())};
const label = item => {
  if ((item.screen?.startsWith('zeit-') || item.screen?.startsWith('staerke-') || item.screen === 'unfallfrage') && ZEIT_TITLES[item.field]) return ZEIT_TITLES[item.field](isChildPath());
  if (isMuster(item.screen) && PP.musterTexts) {
    const t = PP.musterTexts(intake(), locOf(item));
    if (item.field === 'concern.onset') return t.onset;
    if (item.field === 'concern.triggers') return t.triggers;
    if (item.field === t.patternField) return t.pattern;
  }
  if (item.screen?.startsWith('diff-') && R10_LABELS[item.field]) return R10_LABELS[item.field]();
  // Review PR2-12: „Bisher gemacht“ an einer weiteren Stelle nennt die Stelle („Unterer Rücken: Was wurde deswegen schon gemacht?“).
  if (item.field === 'concern.treatmentsTried' && item.locationId && item.main === false) return `${item.locationLabel}: ${PM.labelFor('concern.treatmentsTried', audience())}`;
  if (PREP_LABELS[item.field]?.(item)) return PREP_LABELS[item.field](item);
  // „(mehrere möglich)“ nennt die Feldbeschriftung schon selbst (Legende), daher hier nicht doppelt.
  const text = (PM?.labelFor ? PM.labelFor(item.field, audience()) : fieldsDef()[item.field]?.label ?? item.field).replace(/\s*\(mehrere möglich\)/, '');
  // Die Stelle nennt sonst die Überschrift des Bildschirms; nur im Sicherheitsblock (ohne Stellenüberschrift) steht sie an der Frage.
  return item.field === 'concern.siteSurgery' && item.locationLabel && locations().length > 1 ? `${text} (${item.locationLabel})` : text;
};
// Patientenreview P8-6/P8-16: im Kinderpfad „Stelle Ihres Kindes“; nicht eingrenzbare Stelle ohne „Ihre Stelle: Nicht genauer eingrenzbar“.
const whereText = item => {
  if (!item.locationId) return null;
  const l = locations().find(x => x.id === item.locationId);
  const plain = /nicht genauer eingrenzbar/i.test(item.locationLabel ?? '') ? null : item.locationLabel;
  const vague = !plain || l?.precision === 'nicht_eingrenzbar';
  // R11 (P11-8): bei mehreren Stellen einheitlich „Vorderseite der rechten Schulter · Stelle 1 von 2“ (die Sprechblase nennt den Ort nicht noch einmal).
  if (locations().length > 1) {
    const n = PP.orderedLocations ? PP.orderedLocations(intake()).findIndex(x => x.id === item.locationId) + 1 : 0;
    return `${plain ?? 'Stelle'}${vague ? ' (nicht genau eingrenzbar)' : ''}${n > 0 ? ` · Stelle ${n} von ${locations().length}` : ''}`;
  }
  if (vague) return `${isChildPath() ? 'Beschwerden Ihres Kindes' : 'Ihre Beschwerden'}${plain ? `: ${plain}` : ''} (Stelle nicht genau eingrenzbar)`;
  // Review PR10-5 (Kürze ohne Inhaltsverlust): bei einer Stelle einer Region „Ihr rechtes Knie“ – die genaue Stelle steht auf Karte und Prüfseite.
  // Nur wo der Name der Region die Stelle trifft (nicht z. B. Gesäß oder Leiste als „Hüfte“, unterer Rücken als „Rücken“).
  const zkey = S.bodymap?.zoneById?.(l?.zoneId)?.key ?? '';
  const place = !isChildPath() && PP.placePhrase && /^(knie|schulter-(vorne|aussen|hinten|oben)|ellenbogen|hand|daumen|finger|fuss|zehen|grosszehe|vorfuss|ferse|sprunggelenk|nacken)/.test(zkey) ? PP.placePhrase(intake(), l, 'akk') : null;
  // Nennform (placePhrase liefert den Akkusativ: „Ihren rechten Ellenbogen“ → „Ihr rechter Ellenbogen“).
  if (place && !/diese Stelle/.test(place)) return place.replace(/^Ihren (recht|link)en /, 'Ihr $1er ').replace(/^Ihren /, 'Ihr ');
  return `${isChildPath() ? 'Stelle Ihres Kindes' : 'Ihre Stelle'}: ${plain}`;
};
function regionOfLocation(id) {
  const l = locations().find(x => x.id === id);
  return S.bodymap?.zoneById(l?.zoneId)?.region ?? S.bodymap?.areaByKey?.(l?.areaKey)?.region ?? 'andere Stelle';
}
const ONSET_SHORT = Object.freeze({ploetzlich: 'Plötzlich', allmaehlich: 'Nach und nach'});
const RELIEF_DIFF = Object.freeze([{value: 'bewegung', label: 'Eher bei Bewegung'}, {value: 'ruhe', label: 'Eher in Ruhe'}, {value: 'keine', label: 'Weder noch'}]);
// Was davon geholfen hat (A2a): nur die gerade gewählten Behandlungen (auch vor dem Speichern).
function helpedOptions(item) {
  const tried = R.values[`L:${item.locationId}:concern.treatmentsTried`]?.['concern.treatmentsTried'] ?? locOf(item)?.details?.['concern.treatmentsTried'] ?? [];
  const all = fieldsDef()[item.field]?.options ?? [];
  return all.filter(o => o.value === 'keine' || tried.includes(o.value));
}
function questionOverride(item) {
  // R10-Review PR3-2: bei „Welche Art?“ ist „Ich weiß nicht, wie es heißt“ die einzige Unsicher-Antwort (kein zweites „Weiß nicht“ darunter).
  if (item.field === 'concern.bloodThinnerKind') return {allowUnknown: false};
  // R10-Review PR3-2: nach der Kachel „operiert, künstliches Gelenk oder Metall“ nur die Ja-Varianten (Nein ist durch die Kachel beantwortet).
  // R11 (P11-13): „Nein, doch nicht“ als letzte Antwort – hebt die Kachel wieder auf (safetyPick), gespeichert wird „nein“.
  if (item.field === 'concern.siteSurgery' && R.safetyPick?.has('op') && !R.safetyAll) {
    const all = fieldsDef()[item.field]?.options ?? [];
    return {options: [...all.filter(o => o.value !== 'nein'), {value: 'nein', label: 'Nein, doch nicht'}], allowUnknown: true};
  }
  // Runde 10: kurze Antworten auf dem Unterscheidungsbildschirm und in den bedingten Fragen (Anzeige; gespeichert werden dieselben Werte).
  if (isMuster(item.screen) && item.field === 'concern.onset') return {options: (fieldsDef()[item.field]?.options ?? []).map(o => ({...o, label: ONSET_SHORT[o.value] ?? o.label}))};
  if (isMuster(item.screen) && item.field === 'concern.triggers' && PP.triggerOptionsFor) return {options: PP.triggerOptionsFor(intake(), locOf(item)), states: []};
  // R11 (P11-9): nur „Weder noch“ und „Weiß nicht“ als Ausweichantworten (ohne „Trifft nicht zu“).
  if (item.screen?.startsWith('diff-') && item.field === 'concern.relief') return {options: RELIEF_DIFF, states: []};
  if (item.field === 'concern.treatmentHelped') return {options: helpedOptions(item)};
  // Review PR2-7: Erwartungen je Zielgruppe (im Kinderpfad ohne Spritze und OP-Meinung).
  if (item.field === 'concern.visitWish' && PM.optionsFor) return {options: PM.optionsFor(item.field, intake())};
  if ((PM.PATTERN_FIELDS ?? []).includes(item.field)) return {options: PM.optionsFor(item.field, intake(), {location: locOf(item)})};
  // Patientenreview P8 (Kürze, nur Anzeige in der Vorbereitung): kurze Statuswörter, gespeichert werden dieselben Werte.
  // R10-Review PR3-14 (Schleife 3): unter 40 Jahren steht „Sport“ an zweiter Stelle (häufige Haupteinschränkung; die Liste klappt Zeile für Zeile auf).
  if (item.field === 'concern.activities') {
    const list = PM.activitiesFor(regionOfLocation(item.locationId));
    const young = Number.isInteger(audience()?.age) && audience().age < 40;
    // R11 (P11-10, R11_ORIGIN): diagnostisch wichtige Zeile nach vorn – Rücken mit Ausstrahlung ins Bein: „Gehen“ zuerst (Gehstrecke);
    // Unfall bei der Arbeit oder auf dem Arbeitsweg: „Arbeit“ an zweiter Stelle (Arbeitsfähigkeit). Sonst unter 40 Jahren „Sport“ an zweiter Stelle.
    const l = locOf(item);
    const legRad = regionOfLocation(item.locationId) === 'Rücken' && Boolean(l && ((l.radiatesTo ?? []).length || l.radiation === 'ja'));
    const work = ['arbeit', 'arbeitsweg'].includes(intake()?.identity?.accidentPlace) && (PM.injuredLocationIds?.(intake()) ?? []).includes(item.locationId);
    const pick = v => list.find(o => o.value === v);
    let order = list;
    if (legRad && pick('gehen')) order = [pick('gehen'), ...order.filter(o => o.value !== 'gehen')];
    const second = work && pick('arbeit') ? pick('arbeit') : young && pick('sport') ? pick('sport') : null;
    if (second && order[0] !== second) order = [order[0], second, ...order.slice(1).filter(o => o !== second)];
    return {options: order.filter(Boolean), statuses: ACTIVITY_SHORT};
  }
  if (item.field === 'concern.mainLimitation') return {options: PP.limitationOptions(intake())};
  // Patientenreview P8 (Kürze, nur Anzeige auf dem Bildschirm „Seit wann / Und seitdem?“): kurze Antworttexte, gleiche Werte.
  if (item.screen?.startsWith('zeit-') && ZEIT_OPTIONS[item.field]) return {options: (fieldsDef()[item.field]?.options ?? []).map(o => ({...o, label: ZEIT_OPTIONS[item.field][o.value] ?? o.label}))};
  const location = item.locationId ? locations().find(l => l.id === item.locationId) ?? null : null;
  // Patientenreview P8 (Kürze, nur Anzeige): Beobachtungen ohne einleitendes „Die Stelle ist …“/„Das Gelenk …“; Werte und Kraftwortlaut (M8-18) unverändert.
  if (item.field === 'concern.observations' && location) return {options: PM.optionsFor(item.field, intake(), {location}).map(o => ({...o, label: OBS_SHORT[o.value] ?? o.label}))};
  if (['concern.relief', 'concern.tinglingWhere'].includes(item.field) && location) return {options: PM.optionsFor(item.field, intake(), {location})};
  // Patientenreview P8-19: Beobachtungen beim Kind mit „Ihr Kind …“ statt „Es …“ (nur Anzeige; gespeichert werden dieselben Werte).
  // R10-Review PR3-4 (Schleife 3): Arm- bzw. Beinzeilen nur an passenden Stellen (PM.optionsFor mit Stelle).
  if (item.field === 'concern.childFunction') return {options: (PM.optionsFor?.(item.field, intake(), {location}) ?? fieldsDef()[item.field]?.options ?? []).map(o => ({...o, label: o.label.replace(/^Es /, 'Ihr Kind ')}))};
  // Patientenreview P8-13: Rückfrage R1b zeigt zuerst nur die zum Wort passenden Zeichen; die ganze Liste auf Wunsch.
  if (item.field === 'prep.textWarningRecheck') {
    const all = PM.optionsFor(item.field, intake());
    const focus = recheckFocus(all);
    return {options: R.recheckAll || !focus.length ? all : [...all.filter(o => focus.includes(o.value)), ...all.filter(o => o.value === 'keine')]};
  }
  // Warnzeichen und Rückfrage R1b: Liste je Altersgruppe, im Kinderpfad in Elternansprache (O3/O10).
  if (['concern.urgentSigns', 'prep.textWarningRecheck', 'prep.neuroRecheck', 'prep.legRecheck', 'concern.backSigns', 'identity.accidentPlace'].includes(item.field)) return {options: PM.optionsFor(item.field, intake())};
  if (item.field === 'concern.injuryLocations') return {type: 'multi', options: PM.optionsFor(item.field, intake())};
  return null;
}
const ZEIT_OPTIONS = Object.freeze({'concern.since': {heute_gestern: 'Heute oder gestern', tage: 'Einige Tage', wochen: 'Einige Wochen', monate: 'Einige Monate', laenger: 'Länger als ein Jahr'},
  'concern.course': {besser: 'Besser geworden', gleich: 'Gleich geblieben', schlechter: 'Schlechter geworden', wechselnd: 'Es wechselt'}});
const OBS_SHORT = Object.freeze({schwellung: 'Sichtbar dicker als sonst', wegknicken: 'Gibt plötzlich nach oder knickt weg', haengenbleiben: 'Bleibt manchmal hängen oder klemmt',
  // Zeitgrenze (R10): kürzer bei gleichem Sinn (gespeichert werden dieselben Werte; die Kraftminderung M8-18 bleibt im vollen Wortlaut).
  streckt_nicht: 'Lässt sich plötzlich nicht mehr ganz strecken', steif_morgens: 'Morgens steif, wird dann besser', rot_warm: 'Gerötet oder warm'});
const ACTIVITY_SHORT = Object.freeze([{value: 'geht_wie_frueher', label: 'Wie vor den Beschwerden', short: 'wie früher'}, {value: 'schwerer', label: 'Geht, aber schwerer', short: 'schwerer'},
  {value: 'nicht_moeglich', label: 'Geht zurzeit nicht', short: 'geht nicht'}, {value: 'mache_ich_nicht', label: 'Mache ich sonst nicht', short: 'mache ich nicht'}, {value: 'unbekannt', label: 'Weiß nicht', short: 'weiß nicht'}]);
// Anschlussfragen, die im Gespräch sofort auf demselben Bildschirm erscheinen, sobald die Antwort sie auslöst (vor dem Speichern).
const FOLLOW = {
  // R10-Review PR3-3: Name des Mittels nicht mehr im Kern (Vertiefung S1b).
  'concern.bloodThinner': [['concern.bloodThinnerKind', v => v === 'ja']],
  'concern.allergies': [['concern.allergyKinds', v => v?.state === 'bekannt']],
  'concern.observations': [['concern.stiffnessDuration', v => (v ?? []).includes('steif_morgens')], ['concern.tinglingWhere', v => (v ?? []).includes('kribbeln')]],
  'concern.walkingStop': [['concern.walkingMinutes', v => ['stehen_reicht', 'hinsetzen_vorbeugen'].includes(v)]],
  // Patientenreview P8: verletzte Stelle (bei mehreren Stellen) direkt unter der Unfallfrage; eigene Worte direkt unter „Etwas anderes“.
  'concern.injuryAny': [['concern.injuryLocations', v => v === 'ja' && locations().length >= 2]],
  'concern.mainLimitation': [['concern.limitationText', v => v === 'andere']],
  // Runde 10 (Bildschirm „Ihr Termin“): Anschlusszeilen sofort unter der auslösenden Antwort.
  // Review PR10-2: Erkrankungen (V8k) stehen auf einem eigenen Bildschirm nach „Ihr Termin“ (screen „erkrankungen“), nicht mehr als Anschlusszeile.
  // R10-Review PR3-3: „Was davon hat geholfen?“ (A2k) direkt unter „Bisher gemacht“, nur zu gewählten Behandlungen.
  'concern.treatmentsTried': [['concern.treatmentHelped', v => (v ?? []).some(x => TREATMENT_VALUES.includes(x))], ['concern.injectionWhen', v => (v ?? []).includes('spritze')], ['concern.imagingWhen', v => (v ?? []).some(x => IMAGING_VALUES.includes(x))]],
  'concern.painMeds': [['concern.painMedKind', v => v === 'taeglich']]
};
const IMAGING_VALUES = ['roentgen', 'mrt', 'ct', 'ultraschall'];
const TREATMENT_VALUES = ['physio', 'uebungen', 'spritze', 'bandage'];
const OPTIONAL_FOLLOW = ['concern.bloodThinnerName'];
// Fragen eines Bildschirms (Plan-Einträge mit gleichem screen), dazu sofort eingeblendete Anschlussfragen.
function screenItems(item) {
  const p = plan();
  if (!item?.screen || !p) return [item];
  const members = p.items.filter(x => x.screen === item.screen && (x.tier === 'kern' || p.depth === 'vertiefung'));
  const out = [];
  for (const m of members) {
    const trigger = FOLLOW[m.field];
    const parentOf = Object.entries(FOLLOW).find(([, list]) => list.some(([f]) => f === m.field));
    if (parentOf) {
      // Anschlussfrage aus dem Plan nur zeigen, solange die aktuelle (ggf. noch nicht gespeicherte) Antwort sie auslöst.
      const parent = members.find(x => x.field === parentOf[0] && x.locationId === m.locationId);
      if (parent && !parentOf[1].find(([f]) => f === m.field)[1](valuesOf(parent)[parent.field])) continue;
      if (!out.some(x => x.key === m.key)) out.push(m);
      continue;
    }
    out.push(m);
    for (const [field, when] of trigger ?? []) {
      const key = m.locationId ? `L:${m.locationId}:${field}` : `C:${field}`;
      if (members.some(x => x.key === key) || !when(valuesOf(m)[m.field])) continue;
      out.push({key, field, locationId: m.locationId, locationLabel: m.locationLabel, main: m.main, tier: m.tier, section: m.section, screen: m.screen, conditional: true, optional: OPTIONAL_FOLLOW.includes(field), synthetic: true, done: false, state: 'nicht_beantwortet'});
    }
  }
  return out;
}
// Eine Frage als Steuerelement (dieselbe Darstellung in Gespräch und Formular).
function control(item, {compact = false} = {}) {
  if (item.field === 'concern.locations') {
    // RP1-24: Wurde bei der Buchung „Rücken“ oder „Nacken“ genannt, beginnt die Karte in der Rückansicht (nur die Ansicht – nichts ist vorausgewählt).
    if (R.mapUi.view === undefined && !locations().length && /r(ü|ue)cken|nacken|ges(ä|ae)(ß|ss)/i.test(String(prep()?.suggestedRegion?.region ?? ''))) R.mapUi.view = 'hinten';
    presetSuggestedRegion();
    const map = {ui: R.mapUi, server: locations(), intake: intake(), onSave: saveLocations, busy: R.mapUi.busy, error: R.mapUi.error, noDetails: true, simple: true, child: isChildPath()};
    const values = mapValuesNow();
    const onChange = () => {
      const st = values.states?.['concern.locations'] ?? ((values.unknown ?? []).includes('concern.locations') ? UNKNOWN : null);
      if (st) enqueue(() => act('updatePreparation', {intakeId: R.intakeId, mode: R.prefs.mode, patch: {'concern.locations': st}}, {quiet: true}));
    };
    const ctx = {values, fields: fieldsDef(), required: ['concern.locations'], onChange, map: {...map, part: 'main'}, noWhy: compact};
    const mainPart = fieldControl('concern.locations', ctx);
    const further = values['concern.locations'].length ? fieldControl('concern.locations', {...ctx, map: {...map, part: 'further'}, noWhy: true}) : null;
    keyHints(mainPart);
    if (further) keyHints(further);
    return h('div', {class: 'pp-map'}, mainPart, further ? h('div', {class: 'pp-further', 'data-fk': 'pp-further'}, further) : null);
  }
  const values = valuesOf(item);
  const override = questionOverride(item);
  const urgentLike = ['concern.urgentSigns', 'prep.textWarningRecheck', 'prep.neuroRecheck', 'prep.legRecheck'].includes(item.field);
  const rules = R.state?.settings?.portalRules?.urgentSigns ?? {};
  const form = R.prefs.mode === 'formular';
  const ctx = {values, fields: fieldsDef(), required: [], ns: item.locationId ?? null, question: override ?? undefined, noWhy: false, rows: 3,
    title: label(item), oneEscape: true,
    // Die Anleitung „Schätzen Sie einfach …“ der Alltagskarten steht im Gespräch nur bei der ersten Stelle (bei weiteren Stellen schon gelesen).
    hintSeen: !form && item.field === 'concern.activities' && Boolean(item.locationId) && locations().findIndex(l => l.id === item.locationId) > 0,
    ...(urgentLike ? {urgentList: true, urgentFlat: true, urgentHeader: isChildPath() ? rules.childHeader ?? null : item.field === 'concern.urgentSigns' ? rules.adultHeader ?? null : null, urgentFooter: rules.footer ?? 'Wenn Sie glauben, dass es ein Notfall ist: Rufen Sie 112.', unsureHint: item.field === 'concern.urgentSigns' ? false : prep()?.hints?.unsure ?? null} : {}),
    onChange: (field, opts) => { if (form) scheduleSave(item, opts?.silent ? 900 : 150); else touch(item, opts?.silent ? 900 : 350); },
    rerenderOn: ['concern.intensity', 'concern.mainLimitation', 'concern.onset', 'concern.observations', 'concern.bloodThinner', 'concern.walkingStop', 'concern.injuryAny', 'concern.since', 'concern.injuryWhen', 'concern.painMeds', 'concern.backLegPattern', 'concern.downhill', 'concern.backOnsetAge']};
  // Patientenreview P8-8: vorbelegter Zeitpunkt als eine Zeile mit „Anderer Zeitpunkt“.
  if (item.field === 'concern.injuryWhen' && values.prefilled && !R.whenOpen?.[item.key] && values[item.field] === SINCE_TO_WHEN[values.prefilled]) {
    const text = (fieldsDef()[item.field]?.options ?? []).find(o => o.value === values[item.field])?.label ?? '';
    return h('div', {class: 'pt-field pp-prefilled', 'data-fk': `pp-injurywhen-${item.locationId}`},
      h('p', {class: 'pt-label'}, `Wann ist es passiert? ${text}`, h('span', {class: 'pt-req'}, ' (aus „Seit wann“)')),
      linkBtn({label: 'Anderer Zeitpunkt', fk: 'pp-injurywhen-other', onClick: () => { (R.whenOpen ??= {})[item.key] = true; render({keepFocus: `[data-fk="pt-opt-${item.locationId}-injuryWhen-${values[item.field]}"]`}); }}));
  }
  // Runde 10 (Kürze, wie der Sicherheitsblock P8-9): „Bisher gemacht“ zuerst als Ein-Tipp-Frage „Noch nichts“ / „Ja, schon etwas“; die Liste erst danach.
  const noneNow = JSON.stringify(values[item.field] ?? null) === '["keine"]';
  if (item.field === 'concern.treatmentsTried' && !form) {
    const pickNone = () => {
      values[item.field] = ['keine']; values.unknown = []; values.states = {};
      if (R.treatOpen) delete R.treatOpen[item.key];
      const rest = (R.screenGroup ?? []).filter(x => x.key !== item.key && !x.conditional && !x.optional && patchValue(valuesOf(x), x.field) === undefined);
      if (rest.length) { touch(item); render({keepFocus: `[data-fk="pp-screen-item-${rest[0].key}"] input`}); } else R.advance?.(item);
    };
    const open = !noneNow && (R.treatOpen?.[item.key] || patchValue(values, item.field) !== undefined || item.done);
    // Review PR10-11: beide Knöpfe als benannte Gruppe (Name: die Frage); „Ja, schon etwas“ mit aria-expanded, auch aufgeklappt sichtbar.
    const toggles = qid => h('div', {class: 'pp-modecards', role: 'group', 'aria-labelledby': qid},
      h('button', {type: 'button', class: `pp-modecard${noneNow ? ' is-chosen' : ''}`, 'aria-pressed': String(noneNow), 'data-fk': `pp-none-${item.locationId}-treatmentsTried`, onclick: pickNone}, h('strong', null, 'Noch nichts')),
      h('button', {type: 'button', class: `pp-modecard${open ? ' is-chosen' : ''}`, 'aria-expanded': String(Boolean(open)), 'aria-pressed': String(Boolean(open)), 'data-fk': `pp-treat-some-${item.locationId}`,
        onclick: () => { if (open) return; (R.treatOpen ??= {})[item.key] = true; render({keepFocus: `[data-fk="pt-opt-${item.locationId}-treatmentsTried-physio"]`}); }},
        h('strong', null, 'Ja, schon etwas')));
    if (!open) {
      return h('div', {class: 'pt-field', 'data-fk': `pt-field-${item.locationId}-treatmentsTried`, role: 'group', 'aria-labelledby': `pp-treat-q-${item.locationId}`},
        h('p', {class: 'pt-label', id: `pp-treat-q-${item.locationId}`}, label(item)), toggles(`pp-treat-q-${item.locationId}`));
    }
    const all = fieldsDef()[item.field]?.options ?? [];
    return fieldControl(item.field, {...ctx, afterLegend: toggles(`pp-treat-legend-${item.locationId}`), question: {options: all.filter(o => o.value !== 'keine')}, legendId: `pp-treat-legend-${item.locationId}`});
  }
  // R11 (P11-15): Unfalltag nach „in den letzten 7 Tagen“ mit Ein-Tipp-Knöpfen (Heute, Gestern, Vorgestern); das Datumsfeld bleibt für andere Tage.
  if (item.field === 'identity.accidentDate' && !form) {
    const fresh = locations().some(l => ['heute_gestern', 'tage'].includes(R.values[`L:${l.id}:concern.injuryWhen`]?.['concern.injuryWhen'] ?? l.details?.['concern.injuryWhen']));
    const today = R.state?.settings?.demoDate ?? null;
    const iso = back => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - back); return d.toISOString().slice(0, 10); };
    const chips = fresh && /^\d{4}-\d{2}-\d{2}$/.test(String(today)) ? h('div', {class: 'pt-chips-row', role: 'group', 'aria-label': 'Unfalltag schnell wählen', 'data-fk': 'pp-accident-days'},
      ...[['Heute', 0], ['Gestern', 1], ['Vorgestern', 2]].map(([text, back]) => h('button', {type: 'button', class: `pt-chip-btn${values[item.field] === iso(back) ? ' is-chosen' : ''}`, 'aria-pressed': String(values[item.field] === iso(back)), 'data-fk': `pp-accident-day-${back}`,
        onclick: () => { values[item.field] = iso(back); values.unknown = []; touch(item); render({keepFocus: `[data-fk="pp-accident-day-${back}"]`}); }}, text))) : null;
    // Knöpfe direkt unter der Frage, vor dem Datumsfeld.
    return chips ? fieldControl(item.field, {...ctx, hint: chips}) : fieldControl(item.field, ctx);
  }
  // R12 Prüfschleife 1 (RD1-5): Die Unfallfrage steht allein auf ihrem Bildschirm. „Nein“ ist – wie bei den anderen Ein-Tipp-Antworten – eine vollständige
  // Antwort und geht mit einem Tipp weiter; „Ja“ zeigt bei mehreren Stellen die Anschlussfrage, „Weiß nicht“ bleibt eine Antwort.
  if (item.field === 'concern.injuryAny' && !form && item.screen === 'unfallfrage' && window.location.hash === '#/frage') {
    const cur = (values.unknown ?? []).includes(item.field) ? UNKNOWN : values[item.field] ?? null;
    const set = v => () => {
      values.unknown = v === UNKNOWN ? [item.field] : []; values.states = {};
      if (v === UNKNOWN) delete values[item.field]; else values[item.field] = v;
      if (v === 'nein') { R.advance?.(item); return; }
      touch(item);
      render({keepFocus: `[data-fk="${v === UNKNOWN ? 'pt-unknown-injuryAny' : `pt-opt-injuryAny-${v}`}"]`});
    };
    const tile = (v, text, fk, cls = '') => h('button', {type: 'button', class: `pp-modecard${cls}${cur === v ? ' is-chosen' : ''}`, 'aria-pressed': String(cur === v), 'data-fk': fk, onclick: set(v)}, h('strong', null, text));
    return h('div', {class: 'pt-field', 'data-fk': 'pt-field-injuryAny', role: 'group', 'aria-labelledby': 'pp-q'},
      h('div', {class: 'pp-modecards'}, tile('nein', 'Nein', 'pt-opt-injuryAny-nein'), tile('ja', 'Ja', 'pt-opt-injuryAny-ja'), tile(UNKNOWN, 'Weiß nicht', 'pt-unknown-injuryAny', ' pp-modecard--unknown')),
      K.why?.(item.field, fieldsDef()[item.field]?.why ?? null) ?? null);
  }
  // R12 Prüfschleife 3 (RD1-5): Die Schreibhand steht allein auf ihrem Bildschirm (splitPlan); eine Antwort ist vollständig und geht – wie die
  // Unfallfrage – mit einem Tipp weiter. Im Formular und auf gemeinsamen Bildschirmen bleibt die übliche Auswahl.
  if (item.field === 'identity.handedness' && !form && !item.screen && window.location.hash === '#/frage') {
    const cur = values[item.field] ?? null;
    const set = v => () => { values.unknown = []; values.states = {}; values[item.field] = v; R.advance?.(item); };
    return h('div', {class: 'pt-field', 'data-fk': 'pt-field-handedness', role: 'group', 'aria-labelledby': 'pp-q'},
      h('div', {class: 'pp-modecards'}, ...(fieldsDef()[item.field]?.options ?? []).map(o => h('button', {type: 'button', class: `pp-modecard${cur === o.value ? ' is-chosen' : ''}`, 'aria-pressed': String(cur === o.value), 'data-fk': `pt-opt-handedness-${o.value}`, onclick: set(o.value)}, h('strong', null, o.label)))),
      K.why?.(item.field, fieldsDef()[item.field]?.why ?? null) ?? null);
  }
  // R11 (P11-5, R11_ORIGIN): Name des Blutverdünners vor einer Spritze als Ein-Tipp-Auswahl gängiger Handelsnamen (gespeichert als Text im Feld
  // concern.bloodThinnerName, das Arztsicht und Praxisregeln schon lesen); eigener Name möglich; „Weiß nicht“ = Packung mitbringen.
  if (item.rule === 'S1k') return thinnerNameControl(item, values, form);
  // Review PR10-2: Zeitpunkt von Spritze und Bildern als kompakte Ein-Tipp-Zeile direkt unter „Bisher gemacht“ (ohne eigenen Erklärblock).
  if (WHEN_SHORT[item.field] && !form) {
    const w = WHEN_SHORT[item.field];
    return fieldControl(item.field, {...ctx, title: w.title, noWhy: true, layout: 'row', question: {options: (fieldsDef()[item.field]?.options ?? []).map(o => ({...o, label: w.options[o.value] ?? o.label}))}});
  }
  // Patientenreview P8-10: „Nichts davon“ als großer Knopf zuerst; ein Tipp genügt (im Gespräch geht es direkt weiter).
  if (NONE_FIRST.includes(item.field)) {
    // R12 Prüfschleife 3 (RD1-5, Kürze ohne Inhaltsverlust): Bei weiteren Stellen stehen die Beispiele in Klammern („z. B. …“) nicht noch einmal –
    // dieselbe Zeile wurde bei Stelle 1 schon mit Beispiel gelesen. Wortlaut und Wert der Antwort bleiben gleich.
    const later = !form && item.field === 'concern.observations' && Boolean(item.locationId) && locations().findIndex(l => l.id === item.locationId) > 0;
    const options = (override?.options ?? PM.optionsFor?.(item.field, intake(), {location: item.locationId ? locations().find(l => l.id === item.locationId) : null}) ?? fieldsDef()[item.field]?.options ?? [])
      .map(o => (later && typeof o.label === 'string' ? {...o, label: o.label.replace(/\s*\(z\. ?B\.[^)]*\)/, '')} : o));
    const none = options.find(o => o.value === 'keine');
    if (none) {
      const chosen = (values[item.field] ?? []).length === 1 && values[item.field][0] === 'keine';
      const fk = `pp-none-${item.locationId ? `${item.locationId}-` : ''}${item.field.split('.').pop()}`;
      const pick = () => {
        values[item.field] = ['keine']; values.unknown = []; values.states = {};
        // Runde 10: Auf Bildschirmen mit weiteren offenen Zeilen (Unterscheidungsbildschirm, „Ihr Termin“) erst weiter, wenn alles beantwortet ist.
        const rest = (R.screenGroup ?? []).filter(x => x.key !== item.key && !x.conditional && !x.optional && patchValue(valuesOf(x), x.field) === undefined);
        if (form) { scheduleSave(item, 0); render({keepFocus: `[data-fk="${fk}"]`}); }
        else if (rest.length) { touch(item); render({keepFocus: `[data-fk="pp-screen-item-${rest[0].key}"] input, [data-fk="pp-screen-item-${rest[0].key}"] button`}); }
        else R.advance?.(item);
      };
      const noneBtn = h('button', {type: 'button', class: `pp-modecard pp-none${chosen ? ' is-chosen' : ''}`, 'aria-pressed': String(chosen), 'data-fk': fk, onclick: pick}, h('strong', null, NONE_LABELS[item.field] ?? none.label));
      // Review PR10-12/PR10-9: „Nichts davon“ immer oben direkt unter der eigenen Frage (im Rahmen der Frage, auch im Formular und auf Bildschirmen mit mehreren Fragen).
      return fieldControl(item.field, {...ctx, afterLegend: noneBtn, question: {...(override ?? {}), options: options.filter(o => o.value !== 'keine')}});
    }
  }
  // Patientenreview P8-15: Ziel mit Vorschlägen aus der wichtigsten Einschränkung (ein Tipp), eigene Worte bleiben möglich.
  // R10-Review PR3-3 (Schleife 3): keine Zielvorschläge mehr (sie wiederholten „Was ist am wichtigsten?“); nur ein konkretes Ziel in eigenen Worten.
  // „Trifft nicht zu“ entfällt neben „Weiß ich nicht“.
  if (item.field === 'concern.goal') {
    ctx.question = {...(ctx.question ?? {}), states: []};
    // R11 (Kürze): ein Beispiel genügt.
    // RP1-21: Beispiel nach Alter (kein „Enkel“ für 29-Jährige).
    ctx.hint = isChildPath() ? 'Zum Beispiel „wieder Fußball spielen“.' : Number.isInteger(audience()?.age) && audience().age < 55 ? 'Zum Beispiel „wieder joggen gehen“.' : 'Zum Beispiel „Enkel wieder hochheben“.';
    ctx.noCounter = true;
  }
  // R10-Review PR3-3: Stärke im Kern ohne Zusatzzustände (nur „Weiß ich nicht“) und ohne Erklärsatz unter der Frage.
  if (item.rule === 'V4k') { ctx.question = {...(ctx.question ?? {}), states: []}; ctx.scaleHint = false; ctx.noWhy = true; }
  return fieldControl(item.field, ctx);
}
// Runde 12 (T12-8): Die Figur ist ein einziger Tabulatorhalt, weiter geht es mit den Pfeiltasten. Der Hinweis steht sichtbar unter der Figur, sobald sie
// den Tastaturfokus hat (:focus-visible) – bei Maus und Finger erscheint er nicht. Für Bildschirmleser steht der Hinweis schon im Text der Karte.
const KEY_HINTS = [['[data-fk^="pt-area-"]', 'Tastatur: Mit den Pfeiltasten den Bereich wählen, mit der Eingabetaste vergrößern.'],
  ['[data-fk^="pt-zone-"]', 'Tastatur: Mit den Pfeiltasten die Stelle wählen, mit der Eingabetaste markieren.'],
  ['[data-fk="pt-point"]', 'Tastatur: Mit den Pfeiltasten verschieben (Umschalttaste: größere Schritte). Entfernen löscht die Markierung.']];
function keyHints(node) {
  for (const [selector, text] of KEY_HINTS) {
    const svgEl = node.querySelector(selector)?.closest('svg');
    if (!svgEl || svgEl.nextElementSibling?.classList.contains('pp-keyhint')) continue;
    svgEl.classList.add('pp-keyfigure');
    svgEl.after(h('p', {class: 'pp-keyhint', 'aria-hidden': 'true', 'data-fk': 'pp-keyhint'}, text));
  }
}
// Region aus der Buchung (docs/API.md Z2): nur ein Vorschlag in Worten – nichts ist vorausgewählt oder gespeichert, die Person tippt selbst.
// R12 Prüfschleife 2 (RD2-7, RP2-15): Die bei der Buchung genannte Region steht als eine kurze Zeile über der Frage (keine zweite Anweisung).
// Ist sie eindeutig (Seite bekannt oder Rücken/Nacken), öffnet die Karte direkt vergrößert; „Zurück zur Figur“ zeigt die ganze Figur. Nichts ist vorausgewählt.
function suggestedRegionText() {
  const s = prep()?.suggestedRegion;
  if (!s?.region || locations().length || /andere/i.test(s.region)) return null;
  const side = {rechts: 'rechts', links: 'links', beide: 'beidseits'}[s.side] ?? null;
  return `Bei der Buchung genannt: ${s.region}${side ? ` ${side}` : ''}`;
}
const SUGGESTED_KEYS = Object.freeze({Knie: 'knie', Schulter: 'schulter', 'Hüfte': 'huefte', Ellenbogen: 'arm', 'Hand/Handgelenk': 'hand', 'Fuß/Sprunggelenk': 'fuss', 'Rücken': 'ruecken', Nacken: 'nacken'});
function presetSuggestedRegion() {
  const s = prep()?.suggestedRegion;
  const ui = R.mapUi;
  if (!s?.region || ui.presetTried || ui.stage || ui.target || locations().length || R.prefs.mode === 'formular') return;
  ui.presetTried = true;
  const key = SUGGESTED_KEYS[s.region];
  const midline = ['ruecken', 'nacken'].includes(key);
  if (!key || (!midline && !['rechts', 'links'].includes(s.side))) return;
  const rview = M.defaultRegionalView?.(key, midline ? 'hinten' : 'vorne');
  if (!rview) return;
  ui.coarse = {key, side: midline ? null : s.side}; ui.stage = 'region'; ui.rview = rview;
}
function thinnerNameControl(item, values, form) {
  const field = item.field;
  const kinds = (intake()?.concern?.bloodThinnerKind ?? []).filter(k => k !== 'name_unbekannt');
  const tiles = THINNER_TILES.filter(t => !kinds.length || kinds.includes(t.kind));
  const cur = typeof values[field] === 'string' ? values[field] : '';
  const unknown = (values.unknown ?? []).includes(field);
  const other = !unknown && (R.thinnerOther || (cur && !tiles.some(t => t.text === cur)));
  const set = (v, {asUnknown = false, keepOther = false} = {}) => {
    values.unknown = asUnknown ? [field] : []; values.states = {};
    if (asUnknown || v === null) delete values[field]; else values[field] = v;
    R.thinnerOther = keepOther;
    if (form) scheduleSave(item, 0); else touch(item);
  };
  const radio = (fk, label, checked, onPick) => h('label', {class: 'pt-choice'}, h('input', {type: 'radio', name: 'pp-thinner-name', checked: checked || null, 'data-fk': fk,
    onchange: () => { onPick(); render({keepFocus: `[data-fk="${fk}"]`}); }}), h('span', null, label));
  return h('div', {class: 'pt-field', 'data-fk': 'pp-thinner-name'}, h('fieldset', null,
    h('legend', {class: 'pt-label'}, 'Wie heißt Ihr Blutverdünner?'),
    h('p', {class: 'pt-hint'}, 'Setzen Sie ihn bitte nicht selbst ab – das bespricht die Ärztin bzw. der Arzt mit Ihnen.'),
    h('div', {class: 'pt-choices'}, ...tiles.map((t, i) => radio(`pp-thinner-${i}`, t.text, !unknown && !other && cur === t.text, () => set(t.text))),
      radio('pp-thinner-other', 'Anderer Name', other, () => set(null, {keepOther: true})),
      radio('pp-thinner-unknown', 'Weiß nicht – ich bringe die Packung mit', unknown, () => set(null, {asUnknown: true}))),
    other ? h('label', {class: 'pt-label pt-label--small', for: 'pp-thinner-text'}, 'Name des Mittels') : null,
    other ? h('input', {class: 'pt-input', id: 'pp-thinner-text', 'data-fk': 'pp-thinner-text', maxlength: 60, value: tiles.some(t => t.text === cur) ? '' : cur, onkeydown: e => { if (e.key === 'Enter') e.preventDefault(); },
      oninput: e => { values[field] = e.target.value; values.unknown = []; if (form) scheduleSave(item, 900); else touch(item, 900); }}) : null));
}
const WHEN_SHORT = Object.freeze({'concern.injectionWhen': {title: 'Spritze – wann zuletzt?', options: {unter_6_wochen: 'Unter 6 Wochen', bis_6_monate: '6 Wochen bis 6 Monate', laenger: 'Länger her'}},
  'concern.imagingWhen': {title: 'Bilder – von wann?', options: {unter_6_monate: 'Unter 6 Monaten', bis_2_jahre: '6 Monate bis 2 Jahre', laenger: 'Länger her'}}});
// Felder mit „Nichts davon“ als erstem Knopf (P8-10); die Liste bleibt darunter sichtbar.
const NONE_FIRST = ['concern.observations', 'concern.childFunction', 'concern.backSigns', 'concern.kneePattern', 'concern.shoulderPattern', 'concern.hipPattern', 'concern.neckPattern', 'concern.handPattern',
  'concern.elbowPattern', 'concern.footPattern', 'concern.rotation', 'concern.inflammatoryContext', 'concern.conditionKinds'];
const NONE_LABELS = {'concern.observations': 'Nichts davon bemerkt', 'concern.childFunction': 'Nichts davon aufgefallen', 'concern.backSigns': 'Nein, nichts davon', 'concern.treatmentsTried': 'Noch nichts',
  'concern.conditionKinds': 'Nein, keine davon'};
// Zielvorschläge (P8-15): aus der wichtigsten (bzw. einzigen) Einschränkung, dazu zwei allgemeine. Nur Vorschläge; gespeichert wird der Text.
const GOAL_BY_ACTIVITY = {gehen: 'Wieder länger gehen können', treppe: 'Wieder Treppen steigen ohne Beschwerden', aufstehen: 'Leichter vom Stuhl aufstehen', sitzen: 'Wieder länger sitzen können',
  stehen: 'Wieder länger stehen können', liegen: 'Wieder gut schlafen und liegen', knien: 'Wieder knien oder hocken können', sport: 'Wieder Sport machen', ueberkopf: 'Den Arm wieder über den Kopf heben',
  anziehen: 'Mich wieder ohne Mühe anziehen', greifen: 'Wieder fest zugreifen können', tragen: 'Wieder heben und tragen können', schreiben: 'Wieder schreiben und tippen ohne Beschwerden',
  autofahren: 'Wieder Auto fahren', arbeit: 'Wieder normal arbeiten können', haushalt: 'Den Haushalt wieder schaffen'};
function goalIdeas() {
  if (isChildPath()) return ['Dass mein Kind wieder ohne Beschwerden mitmachen kann', 'Wissen, woher die Beschwerden kommen'];
  const chosen = R.values['C:concern.mainLimitation']?.['concern.mainLimitation'] ?? intake()?.concern?.mainLimitation;
  const impaired = PP.impairedActivities?.(intake()) ?? [];
  const activity = GOAL_BY_ACTIVITY[chosen] ? chosen : impaired.length === 1 ? impaired[0].activity : null;
  // Zeitgrenze (R10): „Wissen, woher es kommt“ fragt „Ihr Termin“ (A1) als Erwartung; hier nur Ziele im Alltag.
  // Review PR2-5 (Schleife 2): „Weniger Schmerzen“ fragt „Ihr Termin“ ohnehin – hier nur tätigkeitsbezogene Vorschläge (sonst keine).
  return activity ? [GOAL_BY_ACTIVITY[activity]] : impaired.map(a => GOAL_BY_ACTIVITY[a.activity]).filter(Boolean).slice(0, 2);
}
// Rückfrage R1b (P8-13): Warnzeichen, die zum geschriebenen Wort passen (Anzeige; gewertet wird die Auswahl wie bisher).
const RECHECK_FOCUS = [[/fieber|schüttelfrost|schuettelfrost/, ['fieber']], [/atemnot|luftnot|brust/, ['atemnot_brust']],
  [/blase|wasser lassen|inkontinenz|pinkeln|urin|stuhl|reithose|intim|pelzig/, ['blase_darm']], [/taub|lähm|laehm|gelähmt|nicht (mehr )?heben|kraftlos|schwach/, ['taubheit_laehmung']],
  [/wade|bein dick|bein geschwollen|bein\/wade|thrombose/, ['bein_dick_warm']], [/eiter|nässt|naesst|wunde|gelenk hei|gelenk rot|hei(ß|ss) und rot|rot und dick|gelenk/, ['nach_eingriff_gelenk']],
  [/nicht (mehr )?auftreten|nicht belasten|gebrochen|bruch|gestürzt|gestuerzt|sturz|unfall|ausgerenkt|verformt|schief/, ['verletzung_gelenk']], [/starke.? schmerzen|unerträglich|unertraeglich/, ['starke_schmerzen']]];
function recheckFocus(options) {
  const kw = String(prep()?.textWarning?.keyword ?? '').toLowerCase();
  const hit = RECHECK_FOCUS.find(([re]) => re.test(kw));
  return hit ? hit[1].filter(v => options.some(o => o.value === v)) : [];
}
// Das Warnwort im Originaltext (Groß-/Kleinschreibung wie geschrieben).
function recheckWord() {
  const kw = String(prep()?.textWarning?.keyword ?? '');
  const text = String(intake()?.concern?.text ?? '');
  const at = kw ? text.toLowerCase().indexOf(kw.toLowerCase()) : -1;
  return at >= 0 ? text.slice(at, at + kw.length) : null;
}
const timers = new Map();
function scheduleSave(item, delay) {
  clearTimeout(timers.get(item.key));
  timers.set(item.key, setTimeout(() => { timers.delete(item.key); saveItem(item); }, delay));
}
// Runde 12 (T12-6): Im Gespräch wird jede Auswahl kurz nach dem Antippen gespeichert (nicht erst mit „Weiter“). Ausnahme (PP.savesOnNext):
// Warnzeichen, Rückfragen und der Sicherheitsblock – dort würde das Speichern den Ablauf sofort ändern; die Speicherzeile sagt das.
const AUTO = '*auto';
function runAuto() {
  if (R.prefs.mode !== 'dialog' || !R.current || !intake()) return;
  const it = plan()?.items.find(x => x.key === R.current) ?? null;
  const head = it?.screen ? plan().items.find(x => x.screen === it.screen) ?? it : it;
  if (!head || PP.savesOnNext(head) || head.field === 'concern.locations') return;
  if (head.screen) saveGroup(screenItems(head), {skip: false, quiet: true});
  else if (R.values[head.key]) saveItem(head, {quiet: true});
}
function touch(item, delay = 350) {
  if (location.hash !== '#/frage' || R.prefs.mode !== 'dialog' || item.field === 'concern.locations') return;
  R.dirty = true;
  if (!PP.savesOnNext(item)) { clearTimeout(timers.get(AUTO)); timers.set(AUTO, setTimeout(() => { timers.delete(AUTO); runAuto(); }, delay)); }
  paintSaved();
}
function cancelAuto() { clearTimeout(timers.get(AUTO)); timers.delete(AUTO); }
function flushAuto() { if (!timers.has(AUTO)) return; cancelAuto(); runAuto(); }
// Alles Offene sichern: geplante Formularspeicherungen und eine im Gespräch begonnene, noch nicht mit „Weiter“ übernommene Antwort
// (Wechsel der Ansicht, Pause, Prüfen). Ohne Antwort wird nichts übersprungen.
async function flushSaves() {
  for (const [key, t] of timers) { clearTimeout(t); timers.delete(key); const it = plan()?.items.find(x => x.key === key); if (it) saveItem(it); }
  if (R.prefs.mode === 'dialog' && R.current) {
    const it = plan()?.items.find(x => x.key === R.current);
    if (it?.screen) saveGroup(screenItems(it), {skip: false});
    else if (it && R.values[R.current]) saveItem(it);
  }
  await R.saving;
  if (R.failed.size) {
    if (R.expired || R.sessionEnded) return false;
    R.error = 'Mindestens eine Antwort ist noch nicht gespeichert. Bitte versuchen Sie es noch einmal – Ihre Eingabe ist noch auf dieser Seite.';
    render(R.online ? {focus: '[data-fk="pp-error"]'} : {keepScroll: true});
    return false;
  }
  return true;
}

const pause = async () => { if (!(await flushSaves())) return; C.stop(); go('#/pause'); };
function toolbar() {
  const info = C.speechInfo();
  const voiceOn = R.prefs.voice && info.available;
  const setMode = mode => async () => { if (!(await flushSaves())) return; C.stop(); R.prefs.mode = mode; C.savePrefs(R.prefs); announce(mode === 'dialog' ? 'Ansicht Gespräch. Alle Angaben bleiben erhalten.' : 'Ansicht Formular. Alle Angaben bleiben erhalten.'); go(mode === 'dialog' ? '#/frage' : '#/formular'); };
  // R10-Review PR3-6 (Schleife 3): „Gespräch | Formular“ und „Ton“ in ein Menü „Einstellungen“ oben rechts – die Frage beginnt mobil weiter oben.
  return h('div', {class: 'pp-toolbar', role: 'toolbar', 'aria-label': 'Ansicht, Ton und Begleiter'},
    h('details', {class: 'pp-settings', 'data-fk': 'pp-settings', open: R.settingsOpen || null, ontoggle: e => { R.settingsOpen = e.target.open; }}, h('summary', {'data-fk': 'pp-settings-toggle'}, h('span', null, 'Einstellungen')),
      h('div', {class: 'pp-settings-body'},
        h('div', {class: 'pp-seg', role: 'group', 'aria-label': 'Ansicht'},
          btn({label: 'Gespräch', fk: 'pp-mode-dialog', pressed: R.prefs.mode === 'dialog', onClick: setMode('dialog')}),
          btn({label: 'Formular', fk: 'pp-mode-form', pressed: R.prefs.mode === 'formular', onClick: setMode('formular')})),
        h('button', {type: 'button', class: 'btn pp-voice', 'data-fk': 'pp-voice', 'aria-pressed': String(voiceOn), disabled: info.available ? null : true, title: info.reason ?? '',
          onclick: () => { R.prefs.voice = !R.prefs.voice; C.savePrefs(R.prefs); if (!R.prefs.voice) C.stop(); else R.lastSpoken = null; render({keepFocus: '[data-fk="pp-voice"]'}); }},
          icon(voiceOn ? 'volume' : 'mute'), h('span', null, voiceOn ? 'Ton an' : 'Ton aus')),
        // R12 Prüfschleife 1 (RD1-23, Wireframe 4.5): der Begleiter-Schalter liegt bei Ansicht und Ton – unter der Frage bleiben zwei stille Wege in einer Zeile.
        h('button', {type: 'button', class: 'btn', 'data-fk': 'pp-companion-toggle', 'aria-pressed': String(Boolean(R.prefs.companion)),
          onclick: () => { R.prefs.companion = !R.prefs.companion; C.savePrefs(R.prefs); R.settingsOpen = true; render({keepFocus: '[data-fk="pp-companion-toggle"]'}); }}, h('span', null, R.prefs.companion ? 'Begleiter an' : 'Begleiter aus')))));
}
// Fortschritt (Patientenreview P8-2/P8-16): immer sechs Abschnitte, der Abschnitt des angezeigten Bildschirms (nicht der nächsten offenen Frage),
// die Restzeit erst nach der Körperkarte und danach nie steigend (je Sitzung); gleiche Zeile auf Smartphone und Desktop.
function progress(current = null, {review = false} = {}) {
  const p = plan();
  if (!p) return null;
  const sections = PP.progressSections(p);
  const firstOpen = sections.find(s => s.key !== 'pruefen' && s.done < s.total)?.key ?? 'pruefen';
  const key = review ? 'pruefen' : current?.section ?? firstOpen;
  const deep = key === 'vertiefung';
  const index = deep ? sections.length - 1 : Math.max(0, sections.findIndex(s => s.key === key));
  const mapDone = PP.stateOfKey(intake(), 'C:concern.locations') !== 'nicht_beantwortet';
  let left = null;
  if (review || !p.pending.length) left = 'fast fertig';
  // Review PR10-5: auf „Ihr Termin“ (wächst mit den Anschlusszeilen) und danach keine Minutenzahl, sondern „gleich geschafft“.
  else if ([...TERMIN_SCREENS, 'erkrankungen'].includes(current?.screen)) left = 'gleich geschafft';
  else if (mapDone) {
    // Review PR10-5: Restzeit im realistischen Modell (vollständiges Lesen, PP.REALISTIC_FACTOR aus scripts/browser/prep-timing.mjs).
    const mins = Math.max(1, Math.ceil(p.time.remainingSeconds * (PP.REALISTIC_FACTOR ?? 1) / 60));
    // R11 (P11-7): Kommt eine Stelle oder ein Unfall hinzu, darf die Restzeit ehrlich steigen (sonst steht sie minutenlang still); sonst nie steigend.
    const basis = `${locations().length}:${intake()?.concern?.injuryAny === 'ja'}`;
    if (R.minutesBasis !== basis) { R.minutesBasis = basis; R.minutesShown = null; }
    R.minutesShown = Math.min(R.minutesShown ?? mins, mins);
    left = `noch etwa ${R.minutesShown} ${R.minutesShown === 1 ? 'Minute' : 'Minuten'}`;
  }
  // Runde 12 (D12-17): eine Fortschrittsanzeige – die Gelenklinie mit sechs Punkten. Das Stück hinter dem aktuellen Punkt füllt sich je Bildschirm
  // des Abschnitts (--f, 0…1); die Zeile „Schritt x von 6“ bleibt die eigentliche Information.
  const secScreens = [...new Set(p.kern.filter(x => !x.optional && x.section === key).map(x => x.screen ?? x.key))];
  const pos = current ? secScreens.indexOf(current.screen ?? current.key) : -1;
  const frac = review ? 0 : pos > 0 ? Math.min(.9, pos / secScreens.length) : 0;
  // R11 (P11-7): Teilfortschritt je Stelle („Teil 2 von 4“) als Punkte; der Text steht für Bildschirmleser (Kürze: keine zusätzliche Lesezeile).
  const screenLoc = new Map();
  for (const x of p.kern) if (!x.optional && !screenLoc.has(x.screen ?? x.key)) screenLoc.set(x.screen ?? x.key, x.locationId ?? null);
  // RD2-13: Bildschirme ohne Stellenbezug, die zwischen den Bildschirmen der Stelle stehen (Unfallfrage), zählen mit – die Zählung verschweigt keinen.
  const order = [...screenLoc];
  // R12 Prüfschleife 3 (R3-5, RD2-13): stabile Teilzählung. Ein Bildschirm ohne Stellenbezug zwischen den Bildschirmen einer Stelle (Unfallfrage)
  // gehört zu dieser Stelle und trägt ebenfalls „Teil x“. Gezählt werden nur Bildschirme, die in dieser Sitzung gezeigt wurden oder noch offen sind –
  // schon Beantwortetes, das nie gezeigt wird (z. B. aus der Buchung übernommen), lässt keine Lücke („Teil 2“ → „Teil 4“). Zurück verkleinert die Summe nicht.
  const curScreen = current?.screen ?? current?.key;
  const curIndex = order.findIndex(([k]) => k === curScreen);
  const sectionOf = k => p.kern.find(x => (x.screen ?? x.key) === k)?.section;
  const rangeOf = loc => { const idx = order.map(([, l], i) => (l === loc ? i : -1)).filter(i => i >= 0); return idx.length ? [idx[0], idx.at(-1)] : null; };
  const partLoc = current?.section !== 'stelle' ? null : current.locationId
    ?? [...new Set(order.map(([, l]) => l).filter(Boolean))].find(loc => { const r = rangeOf(loc); return r && curIndex > r[0] && curIndex < r[1] + 1 && order.slice(curIndex + 1).some(([, l]) => l === loc); }) ?? null;
  const range = partLoc ? rangeOf(partLoc) : null;
  if (curScreen) (R.partSeen ??= new Set()).add(curScreen);
  const openScreen = k => p.kern.some(x => (x.screen ?? x.key) === k && !x.done && !x.optional);
  const locScreens = range ? order.slice(range[0], range[1] + 1).filter(([k, loc]) => loc === partLoc || (loc === null && sectionOf(k) === 'stelle'))
    .map(([k]) => k).filter(k => k === curScreen || R.partSeen.has(k) || openScreen(k)) : [];
  const part = locScreens.indexOf(curScreen) + 1;
  // R12 Prüfschleife 1 (RD1-9): keine Zusatzpunkte neben der Linie (eine Anzeige); der Teilstand bleibt als Text für Bildschirmleser.
  const sub = part > 0 && locScreens.length > 1 ? h('span', {class: 'sr-only', 'data-fk': 'pp-subprogress'}, `, Teil ${part} von ${locScreens.length}`) : null;
  R.progressNow = {names: sections.map(s => s.short), index};
  return h('div', {class: 'pp-progress gz-progress', 'data-fk': 'pp-progress'},
    h('ol', {class: 'pp-steps gz-progress-line', 'aria-label': 'Abschnitte'}, sections.map((s, i) => {
      const li = h('li', {class: i < index ? 'is-done' : i === index ? 'is-now' : null, 'aria-current': i === index ? 'step' : null},
        h('span', {class: 'sr-only'}, `${s.short}${i < index ? ', erledigt' : i === index ? ', dieser Schritt' : ''}`));
      // Das Stück hinter dem aktuellen Punkt füllt sich je Bildschirm des Abschnitts.
      if (i === index + 1) li.style.setProperty('--f', String(frac));
      return li;
    })),
    // Schritt und Restzeit als zwei Teile einer Zeile (die Restzeit ändert sich seltener als der Schritt).
    h('p', {class: 'pt-progress-text pp-progress-line gz-progress-text'}, deep ? h('span', null, 'Freiwillig: genauer beschreiben') : h('span', {'data-fk': 'pp-step'}, `Schritt ${index + 1} von ${sections.length}`,
      // Abschnittsname wie auf /patient (RD1-9); auf schmalen Bildschirmen nur für Bildschirmleser (dort bricht die Zeile sonst um und kostet Lesezeit je Bildschirm).
      sections[index]?.short ? h('span', {class: 'pp-step-name'}, ` · ${sections[index].short}`) : null, sub), !deep && left ? h('span', {class: 'pp-left'}, left) : null));
}
// Runde 12 (T12-6, T12-11): ehrliche Speicherzeile. Sie sagt, was gilt: wird gespeichert, gespeichert um …, noch nicht gespeichert, erst mit „Weiter“.
function saveState() {
  const it = location.hash === '#/frage' && R.current ? plan()?.items.find(x => x.key === R.current) ?? null : null;
  const head = it?.screen ? plan().items.find(x => x.screen === it.screen) ?? it : it;
  return PP.saveStatus({saving: R.slow > 0 || R.savingCount > 0, failed: R.failed.size > 0, offline: !R.online, savedAt: R.savedAt ? M.berlinParts?.(R.savedAt)?.time ?? R.savedAt.toTimeString().slice(0, 5) : null, dirty: R.dirty,
    onNext: Boolean(head && PP.savesOnNext(head)), submitted: Boolean(intake()?.submittedAt)});
}
const savedLine = () => { const s = saveState(); return h('p', {class: `pp-saved is-${s.tone}`, 'data-fk': 'pp-saved', 'data-tone': s.tone}, h('span', {class: 'pp-saved-mark', 'aria-hidden': 'true'}), h('span', {class: 'pp-saved-text'}, s.text)); };
// Speicherzeile und Hauptknopf ohne Neuzeichnen aktualisieren; pulse: der aktuelle Punkt der Gelenklinie pulsiert einmal („gespeichert“).
function paintSaved({pulse = false} = {}) {
  const line = document.querySelector('[data-fk="pp-saved"]');
  if (line) line.replaceWith(savedLine());
  for (const b of document.querySelectorAll('[data-fk="pp-next"], [data-fk="pp-confirm"], [data-fk="pp-form-review"], [data-fk="pp-go"], [data-fk="pp-offer-go"]')) { if (R.slow > 0) b.setAttribute('aria-busy', 'true'); else b.removeAttribute('aria-busy'); }
  if (pulse) { const dot = document.querySelector('.pp-steps li.is-now'); if (dot) { dot.classList.remove('is-saved'); void dot.offsetWidth; dot.classList.add('is-saved'); } }
}
// RD1-14: ohne Verbindung keine zweite Meldung – das Band oben und die Speicherzeile sagen es schon.
const errorNotice = () => (R.error && R.online ? notice({tone: 'warn', role: 'alert', fk: 'pp-error', title: 'Das hat nicht geklappt.', text: R.error, focusable: true}) : null);
function say(text, sub = null, {compact = false, srPre = null, plain = false, heading = false, fullId = false} = {}) {
  if (R.prefs.voice && R.lastSpoken !== text) { R.lastSpoken = text; setTimeout(() => C.speak(text), 50); }
  const node = C.bubble({text, sub, show: R.prefs.companion && !plain, speaking: R.speaking, compact, plainId: compact, heading, fullId});
  // Patientenreview P8-12: Die Frage ist Fokusziel nach dem Seitenwechsel und Name der Antwortgruppen (aria-labelledby).
  const q = node.querySelector('.pc-text');
  if (q) { q.id = 'pp-q'; q.setAttribute('tabindex', '-1'); if (srPre) q.prepend(h('span', {class: 'sr-only'}, srPre)); }
  return node;
}

// ---------------------------------------------------------------- Ansichten

// Terminkarte (docs/R12-DESIGN-RICHTUNG.md 3.3): der Termin als Gegenstand – dieselbe Karte wie auf der Patientenseite (kit.mjs), hier mit dem
// Stand der Vorbereitung. compact: kleine Zeile mit Namen (Willkommen).
function apptCard(a, {state = null, compact = false, fk = 'pp-appt'} = {}) {
  if (!a) return null;
  const who = R.state?.patient?.name ?? null;
  if (compact) return K.apptMini?.(a, {sub: who, fk}) ?? h('p', {class: 'pp-appt-plain', 'data-fk': fk}, [who, card(a)?.long].filter(Boolean).join(' · '));
  const ics = a.ics?.text ? h('button', {type: 'button', class: 'btn', 'data-fk': 'pp-ics', onclick: () => downloadIcs(a.ics)}, K.gzIcon?.('calendarPlus') ?? null, h('span', null, 'In den Kalender')) : null;
  return K.apptCard?.(a, {today: settings()?.demoDate ?? '', actions: [ics], place: settings()?.portal?.practice?.address ?? null, lift: Boolean(state), heading: 'h2', fk,
    stateOverride: state ? {word: state, tone: 'ok', icon: 'check', cls: 'booked'} : null}) ?? h('p', {class: 'pp-appt-plain', 'data-fk': fk}, card(a)?.long ?? '');
}
// Kalendereintrag: fertiger Text vom Server (ohne Beschwerden, ohne Namen), als Datei aus dem Browser – kein Versand, kein Netzaufruf.
function downloadIcs(ics) {
  try {
    const url = URL.createObjectURL(new Blob([ics.text], {type: 'text/calendar;charset=utf-8'}));
    const a = h('a', {href: url, download: ics.filename ?? 'termin.ics'});
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    announce('Kalenderdatei wird gespeichert.');
  } catch { R.error = 'Die Kalenderdatei konnte nicht erstellt werden.'; render({keepScroll: true}); }
}
// Abmelden: Server-Sitzung und Fensterspeicher; im Testmodus zurück zur Patientenseite (hier gibt es keine Personenauswahl).
const logoutAndLeave = async () => {
  C.stop();
  await api.logout().catch(() => {});
  windowStore.drop('gzj-prep-ui', TEST_ACK_KEY, PERSON_KEY);
  if (testMode()) { location.assign(pageUrl('/patient')); return; }
  location.hash = '#/'; location.reload();
};

function viewStart(flowKey = null) {
  // Testmodus (T12-12): keine Personenauswahl – der Weg führt über den eigenen Termin (Gast) oder das Testkonto der Patientenseite.
  const flows = testMode() ? [] : demoFlows();
  const chosen = flows.find(f => f.key === flowKey);
  const login = async f => {
    try { const r = await api.login(f.patientId); R.state = r.state; notePerson(); await openPreparation(); } catch (error) { R.error = errorText(error); render(); }
  };
  return h('div', {class: 'pt-stack pp-lead', 'data-fk': 'pp-start'},
    h('h1', {tabindex: '-1', class: 'pp-display'}, 'Termin vorbereiten'),
    say('Hier beschreiben Sie Ihre Beschwerden vor dem Termin, in Ruhe und in Ihren Worten.', `Das dauert ${PP?.DURATION_START ?? 'meist 6–12 Minuten'}. Sie können jederzeit pausieren. Ihre Ärztin oder Ihr Arzt liest es vor dem Gespräch.`),
    errorNotice(),
    flows.length ? notice({tone: 'warn', fk: 'pp-demo-login', title: 'Demo-Anmeldung', text: 'Dies ist keine sichere Patientenanmeldung. Wählen Sie eine erfundene Demo-Person. Bitte geben Sie nur erfundene Angaben ein.'}) : null,
    flows.length ? h('div', {class: 'pt-tiles'}, (chosen ? [chosen] : flows).map(f => h('button', {type: 'button', class: 'pt-tile', 'data-fk': `pp-demo-${f.key}`, onclick: () => login(f)},
      h('span', {class: 'pt-tile-title'}, `${f.key}: ${f.name}`), h('span', {class: 'pt-tile-sub'}, `${f.title} · Termin am ${dayText(f.date)} um ${M.timeWord?.(f.start) ?? `${f.start} Uhr`}`)))) : null,
    flows.length && chosen ? linkBtn({label: 'Andere Demo-Person wählen', fk: 'pp-demo-all', onClick: () => go('#/')}) : null,
    flows.length ? null : h('div', {class: 'pp-actions', 'data-fk': 'pp-start-ways'},
      h('p', null, 'Die Vorbereitung öffnen Sie über Ihren Termin: direkt nach der Buchung oder später über „Termin verwalten“ auf der Patientenseite.'),
      h('a', {class: 'btn btn-primary btn-block', href: pageUrl('/patient'), 'data-fk': 'pp-start-portal'}, 'Zur Patientenseite')));
}

// Bestehende Sitzung ohne Vorbereitung: erst fragen, dann anlegen (Q11).
function viewOffer() {
  const a = R.offer;
  return h('div', {class: 'pt-stack pp-lead', 'data-fk': 'pp-offer'},
    h('h1', {tabindex: '-1', class: 'pp-display'}, 'Termin vorbereiten'),
    apptCard(a, {compact: true}),
    say('Möchten Sie Ihre Beschwerden vorab beschreiben?', 'Das ist freiwillig. Ihre Ärztin oder Ihr Arzt liest es vor dem Gespräch.'),
    errorNotice(),
    h('div', {class: 'pt-bar'},
      btn({label: 'Abmelden', fk: 'pp-offer-logout', onClick: logoutAndLeave}),
      btn({label: 'Vorbereitung beginnen', variant: 'primary', fk: 'pp-offer-go', onClick: () => openPreparation({create: true, appointmentId: a.id})})));
}

// Runde 12 (D12-13, Z9): Sackgassen als ruhige Seite mit einem Weg weiter – nie die Angaben einer anderen Person, nie ein roher Fehler.
const PROBLEMS = Object.freeze({
  anmelden: ['Bitte öffnen Sie zuerst Ihren Termin', 'Die Vorbereitung gehört zu einem Termin. Öffnen Sie ihn auf der Patientenseite: mit Ihrem Buchungscode unter „Termin verwalten“ oder mit Ihrer Anmeldung. Von dort führt „Termin vorbereiten“ wieder hierher.'],
  fremd: ['Dieser Termin gehört nicht zu Ihrer Anmeldung', 'Bitte öffnen Sie Ihren eigenen Termin auf der Patientenseite. Zum Schutz der Angaben zeigen wir hier nichts an.'],
  vorbei: ['Die Vorbereitung ist geschlossen', 'Am Tag des Termins und danach können Sie hier nichts mehr eintragen. Sagen Sie alles Wichtige bitte im Gespräch.'],
  abgesagt: ['Dieser Termin ist nicht mehr gebucht', 'Für einen abgesagten Termin ist keine Vorbereitung nötig.'],
  kein_termin: ['Kein Termin zum Vorbereiten', 'Für Sie ist kein Termin ab morgen eingetragen. Eine Vorbereitung ist dann nicht nötig.'],
  fehler: ['Gerade nicht erreichbar', 'Die Vorbereitung ließ sich nicht öffnen. Es ist nichts verloren gegangen.']
});
function viewProblem() {
  const [title, text] = PROBLEMS[R.problem] ?? PROBLEMS.fehler;
  const signedIn = Boolean(R.state?.patient);
  return h('div', {class: 'pt-stack pp-lead', 'data-fk': 'pp-problem', 'data-problem': R.problem},
    h('h1', {tabindex: '-1', class: 'pp-display'}, title),
    h('p', {class: 'pp-lead-text'}, text),
    h('div', {class: 'pp-actions'},
      R.problem === 'fehler' ? btn({label: 'Erneut versuchen', variant: 'primary', block: true, fk: 'pp-problem-retry', onClick: () => enter(routeNow())}) : null,
      h('a', {class: `btn${R.problem === 'fehler' ? '' : ' btn-primary'} btn-block`, href: pageUrl('/patient'), 'data-fk': 'pp-problem-portal'}, 'Zur Patientenseite'),
      signedIn ? linkBtn({label: 'Abmelden', fk: 'pp-problem-logout', onClick: logoutAndLeave}) : null));
}
function viewSessionEnded() {
  return h('div', {class: 'pt-stack pp-lead', 'data-fk': 'pp-session-ended'},
    h('h1', {tabindex: '-1', class: 'pp-display'}, 'Ihre Sitzung ist beendet'),
    h('p', {class: 'pp-lead-text'}, 'Zum Schutz Ihrer Angaben wurden Sie abgemeldet. Auf diesem Gerät ist nichts mehr von Ihnen sichtbar.'),
    h('div', {class: 'pp-actions'}, h('a', {class: 'btn btn-primary btn-block', href: pageUrl('/patient'), 'data-fk': 'pp-session-portal'}, 'Zur Patientenseite')));
}
// Sitzung abgelaufen (RT1-7): sagt, was geschehen ist, was erhalten bleibt und wie es weitergeht. Ein Rückweg je Art der Anmeldung.
function viewExpired() {
  const x = R.expired ?? {way: 'offen'};
  const f = R.reloginForm ??= {code: '', values: {}, error: null, errors: [], sending: false};
  const err = field => (f.errors ?? []).find(e => e.field === field)?.text ?? null;
  const sendCode = () => {
    const code = M.normalizeCode ? M.normalizeCode(f.code) : String(f.code).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const birth = M.parseBirth?.(f.values.birthDay, f.values.birthMonth, f.values.birthYear, {today: settings()?.demoDate ?? null}) ?? {iso: null};
    f.errors = [];
    if (code.length < 6) f.errors.push({field: 'pp-relogin-code', text: 'Hier fehlt noch der Buchungscode. Er hat acht Zeichen, zum Beispiel ABCD-2345.'});
    if (!birth.iso) f.errors.push({field: 'pp-relogin-birth', text: 'Hier fehlt noch das Geburtsdatum der Person, für die der Termin ist (Tag, Monat, Jahr).'});
    if (f.errors.length) { f.error = null; render({focus: '[data-fk="pt-errors"], [aria-invalid="true"]'}); return; }
    relogin({code, birthDate: birth.iso});
  };
  const codeForm = () => h('form', {class: 'pt-stack', novalidate: true, autocomplete: 'off', 'data-fk': 'pp-relogin-form', onsubmit: e => { e.preventDefault(); sendCode(); }},
    K.formErrors?.(f.errors ?? []) ?? null,
    K.textField({id: 'pp-relogin-code', label: 'Buchungscode', value: f.code, maxlength: 20, error: err('pp-relogin-code'), onInput: v => { f.code = v; }, hint: 'Er stand auf der Bestätigung nach der Buchung, zum Beispiel ABCD-2345.', fk: 'pp-relogin-code-field',
      attrs: {autocapitalize: 'characters', 'data-fk': 'pp-relogin-code', enterSubmits: true}}),
    K.birthField({id: 'pp-relogin-birth', label: 'Geburtsdatum der Person, für die der Termin ist', values: f.values, error: err('pp-relogin-birth')}),
    h('div', {class: 'pp-actions'}, btn({label: 'Wieder anmelden', variant: 'primary', type: 'submit', block: true, fk: 'pp-relogin', disabled: f.sending || null})));
  const portalLogin = primary => h('a', {class: `btn${primary ? ' btn-primary' : ''} btn-block`, href: pageUrl('/patient#/anmelden'), 'data-fk': primary ? 'pp-relogin' : 'pp-relogin-account'}, primary ? 'Wieder anmelden' : 'Mit Konto oder Testkonto anmelden');
  const way = x.way === 'testkonto' ? [h('p', {class: 'pt-hint', 'data-fk': 'pp-relogin-who'}, `Testkonto ${x.testAccount}`),
      h('div', {class: 'pp-actions'}, btn({label: 'Wieder anmelden', variant: 'primary', block: true, fk: 'pp-relogin', disabled: f.sending || null, onClick: () => relogin({testAccount: x.testAccount})}))]
    : x.way === 'demo' ? [h('div', {class: 'pp-actions'}, btn({label: 'Wieder anmelden', variant: 'primary', block: true, fk: 'pp-relogin', disabled: f.sending || null, onClick: () => relogin({patientId: x.patientId})}))]
    : x.way === 'konto' ? [h('p', {class: 'pt-hint'}, 'Sie melden sich auf der Patientenseite an und öffnen dort Ihren Termin. Über „Termin vorbereiten“ kommen Sie wieder hierher.'), h('div', {class: 'pp-actions'}, portalLogin(true))]
    : [h('h2', {class: 'pp-relogin-h'}, 'Mit Buchungscode wieder anmelden'), codeForm(), x.way === 'offen' ? h('div', {class: 'pp-actions'}, portalLogin(false)) : null];
  return h('div', {class: 'pt-stack pp-lead', 'data-fk': 'pp-session-expired', 'data-way': x.way},
    h('h1', {tabindex: '-1', class: 'pp-display'}, 'Ihre Sitzung ist abgelaufen'),
    h('p', {class: 'pp-lead-text'}, 'Längere Zeit ist nichts geschehen. Zum Schutz Ihrer Angaben haben wir Sie abgemeldet.'),
    h('p', {class: 'pp-lead-text', 'data-fk': 'pp-expired-kept'}, x.kept && x.way !== 'konto' ? 'Ihre Antworten sind nicht verloren. Nach dem Anmelden geht es an derselben Stelle weiter.'
      : 'Was schon gespeichert war, ist nicht verloren. Nach dem Anmelden können Sie weitermachen.'),
    f.error ? notice({tone: 'danger', role: 'alert', fk: 'pp-relogin-error', focusable: true, title: 'Das hat nicht geklappt.', text: f.error}) : null,
    ...way,
    h('div', {class: 'pp-quiet-links'}, h('a', {class: 'btn-link', href: pageUrl('/patient'), 'data-fk': 'pp-expired-portal'}, 'Zur Patientenseite')));
}
// Testmodus (T12-3, Baustein B): Bestätigung vor dem ersten Schritt – nur erfundene Angaben.
function viewAck() {
  const run = settings()?.testRun ?? {};
  const confirm = () => { const id = R.state?.patient?.id ?? ''; R.ackLocal = id; windowStore.set(TEST_ACK_KEY, id); go('#/willkommen', {replace: true}); };
  return h('div', {class: 'pt-stack pp-lead', 'data-fk': 'pp-ack'},
    h('h1', {tabindex: '-1', class: 'pp-display'}, 'Bevor Sie beginnen'),
    h('p', {class: 'pp-lead-text'}, 'Dies ist eine Testumgebung. Bitte geben Sie nur erfundene Angaben ein, keine echten Gesundheitsdaten, auch nicht über andere Personen.'),
    h('p', {class: 'pt-hint', 'data-fk': 'pp-ack-send'}, `${run.sendNotice ?? 'In der Testumgebung wird nichts versendet.'} Es findet keine Behandlung statt.`),
    h('div', {class: 'pt-bar'}, btn({label: PP.TEST_ACK_LABEL, variant: 'primary', fk: 'pp-ack-go', onClick: confirm})));
}

// R12 Prüfschleife 2 (RD2-2, RP2-2): Der Herkunftssatz nennt, was übernommen wurde und woher – je Feld (PP.reusedText). Angaben aus der Buchung
// heißen nie „frühere Vorbereitung“; die Schreibhand wird nur genannt, wenn sie wirklich übernommen wurde.
function reusedNotice(i) {
  // Vertrag „Nachtrag Prüfschleife 2“, Punkt 3: Der Server liefert den fertigen Hinweis (reusedFrom.notice); sonst wird er je Feld gebildet.
  const given = i?.prep?.reusedFrom?.notice;
  const t = given?.title && given?.text ? given : PP.reusedText?.(i?.prep?.reusedFrom, {child: isChildPath(), carry: PP.bookingCarry?.(i?.prep?.fromBooking) ?? null});
  return t ? notice({tone: 'info', fk: 'pp-reused', title: t.title, text: t.text}) : null;
}
function viewWelcome() {
  const i = intake();
  const a = appointment();
  const p = plan();
  const started = (i?.prep && (p?.progress.done ?? 0) > 0) || i?.status === 'ergaenzung';
  const info = C.speechInfo();
  const startMode = async mode => { R.prefs.mode = mode; C.savePrefs(R.prefs); go(mode === 'dialog' ? '#/frage' : '#/formular'); };
  const pick = mode => () => { R.prefs.mode = mode; C.savePrefs(R.prefs); render({keepFocus: `[data-fk="pp-start-${mode === 'dialog' ? 'dialog' : 'form'}"]`}); };
  const left = Math.max(1, Math.ceil((p?.time.remainingSeconds ?? 60) * (PP.REALISTIC_FACTOR ?? 1) / 60));
  // Patientenreview P8-2: ehrliche, gemessene Dauer (scripts/browser/prep-timing.mjs); P8-17: Antwortweg als kompakte Auswahl direkt unter dem Begleiter.
  const modeRow = (mode, title, text) => h('label', {class: 'pt-choice pp-moderow'}, h('input', {type: 'radio', name: 'pp-mode', value: mode, checked: R.prefs.mode === mode || null, 'data-fk': `pp-start-${mode === 'dialog' ? 'dialog' : 'form'}`, onchange: pick(mode)}),
    h('span', null, h('strong', null, title), ` – ${text}`));
  return h('div', {class: 'pt-stack pp-lead', 'data-fk': 'pp-welcome'},
    h('h1', {tabindex: '-1', class: 'pp-display'}, started ? 'Willkommen zurück' : isChildPath() ? 'Den Termin vorbereiten' : 'Ihren Termin vorbereiten'),
    // Runde 12: der Termin als Karte (Name, Wochentag, Datum, Uhrzeit); keine Anrede mit Vornamen allein. P11-9: „freiwillig“ einmal hier statt an jeder Frage.
    apptCard(a, {compact: true}),
    say(started ? 'Schön, dass Sie weitermachen. Ihre Angaben sind gespeichert.' : `${String(PP.DURATION_SHORT ?? PP.DURATION_TEXT ?? 'einige Minuten').replace(/^e/, 'E')}.`,
      started ? (left === 1 ? 'Es fehlt noch etwa 1 Minute.' : `Es fehlen noch etwa ${left} Minuten.`) : 'Fast alles ist freiwillig.', {fullId: true}),
    h('fieldset', {class: 'pt-field pp-modes', 'data-fk': 'pp-mode-choice'}, h('legend', {class: 'sr-only'}, 'So möchte ich antworten:'),
      h('div', {class: 'pt-choices'}, modeRow('dialog', 'Gespräch', 'Frage für Frage'), modeRow('formular', 'Formular', 'eine Seite'))),
    i?.status === 'ergaenzung' ? notice({tone: 'info', fk: 'pp-editing', title: 'Sie ergänzen Ihre bestätigten Angaben.', text: 'Die bisherige Fassung bleibt für die Praxis sichtbar. Bestätigen Sie am Ende erneut.'}) : null,
    reusedNotice(i),
    // Runde 8 (O10): Kinder unter 16 – die Eltern füllen aus, alle Fragen sprechen „Ihr Kind“ an.
    isChildPath() ? notice({tone: 'info', fk: 'pp-child', title: 'Vorbereitung für Ihr Kind', text: 'Bitte füllen Sie das als Elternteil bzw. sorgeberechtigte Person aus – am besten zusammen mit Ihrem Kind.'}) : null,
    errorNotice(),
    audience()?.group === 'erwachsen' ? h('details', {class: 'pt-more', 'data-fk': 'pp-filledby'}, h('summary', null, 'Für jemand anderen ausfüllen'),
      h('div', {class: 'pt-stack-sm'}, fieldControl('prep.filledBy', {values: (R.values['C:prep.filledBy'] ??= {unknown: [], states: {}, 'prep.filledBy': i?.prep?.filledBy ?? undefined}), fields: fieldsDef(), required: [], noWhy: true, oneEscape: true,
        onChange: () => { const v = R.values['C:prep.filledBy']['prep.filledBy']; if (v) enqueue(() => act('updatePreparation', {intakeId: R.intakeId, patch: {'prep.filledBy': v}}, {quiet: true})); }}))) : null,
    h('details', {class: 'pt-more', 'data-fk': 'pp-options'}, h('summary', null, 'Ton und Begleiter'),
      h('div', {class: 'pt-stack-sm'},
        h('label', {class: 'pt-choice'}, h('input', {type: 'checkbox', checked: R.prefs.voice && info.available ? true : null, disabled: info.available ? null : true, 'data-fk': 'pp-opt-voice',
          onchange: e => { R.prefs.voice = e.target.checked; C.savePrefs(R.prefs); if (!e.target.checked) C.stop(); render({keepFocus: '[data-fk="pp-opt-voice"]'}); }}), h('span', null, 'Fragen vorlesen (nur mit einer Stimme dieses Geräts)')),
        info.available ? null : h('p', {class: 'pt-hint', 'data-fk': 'pp-voice-reason'}, info.reason),
        h('label', {class: 'pt-choice'}, h('input', {type: 'checkbox', checked: R.prefs.companion ? true : null, 'data-fk': 'pp-opt-companion',
          onchange: e => { R.prefs.companion = e.target.checked; C.savePrefs(R.prefs); render({keepFocus: '[data-fk="pp-opt-companion"]'}); }}), h('span', null, 'Begleiter anzeigen')),
        h('p', {class: 'pt-hint'}, 'Spracheingabe gibt es hier nicht: Sie würde Ihre Stimme an einen fremden Dienst senden. Tippen und Antippen reicht.'))),
    h('div', {class: 'pt-bar'},
      !i?.submittedAt && started ? btn({label: 'Neu beginnen', fk: 'pp-discard', onClick: discard}) : null,
      btn({label: started ? 'Weitermachen' : 'Los geht’s', variant: 'primary', fk: 'pp-go', onClick: () => startMode(R.prefs.mode)})));
}
async function discard() {
  if (!window.confirm('Alle Angaben dieser Vorbereitung verwerfen und neu beginnen?')) return;
  await act('discardPreparation', {intakeId: R.intakeId});
  R.values = {}; R.history = []; R.partSeen = null; R.current = null; R.mapValues = null; R.minutesShown = null; R.safetyOpen = false; R.safetyWarned = false; R.safetyPick = null; R.safetyAll = false;
  await openPreparation();
}

// Gespräch: genau eine Frage (bzw. ein Bildschirm zusammengehöriger Fragen), Begleiter stellt sie, eine Hauptaktion.
function currentItem() {
  const p = plan();
  if (!p) return null;
  const found = R.current ? p.items.find(x => x.key === R.current) ?? null : p.next;
  // Bildschirm mit mehreren Fragen: immer mit seiner ersten Frage ansprechen (stabile Adresse für Zurück und Prüfen).
  if (found?.screen) return p.items.find(x => x.screen === found.screen) ?? found;
  return found;
}
// Sicherheitsblock (P8-9): eine kurze Frage, „Nein, nichts davon“ als ein Tipp; Einzelfragen erst bei „Doch, etwas davon“.
function safetyQuestion(group) {
  const preg = group.some(x => x.field === 'concern.pregnancy');
  const where = locations().length > 1 ? 'an einer der Stellen' : 'an der Stelle';
  return isChildPath() ? `Nimmt Ihr Kind Blutverdünner, hat es Allergien oder wurde es ${where} schon operiert?`
    // R10-Review PR3-13: ganzer Satz statt Stichwortliste; der Knopf „Nein, nichts davon“ nennt jede Zeile ausgeschrieben (P8-9).
    : `Gibt es etwas, das wir vor einer Behandlung wissen müssen${preg ? '' : ''}?`;
}
const SAFETY_NONE = {'concern.bloodThinner': 'nein', 'concern.allergies': {state: 'keine'}, 'concern.siteSurgery': ['nein'], 'concern.pregnancy': 'nein'};
function safetyGate(group, advance) {
  const preg = group.some(x => x.field === 'concern.pregnancy');
  const parts = ['keine Blutverdünner', 'keine Allergien', 'nicht operiert, kein künstliches Gelenk oder Metall', preg ? 'nicht schwanger' : null].filter(Boolean);
  const none = () => {
    for (const x of group) if (SAFETY_NONE[x.field] !== undefined && !x.synthetic) R.values[x.key] = {unknown: [], states: {}, [x.field]: structuredClone(SAFETY_NONE[x.field])};
    advance();
  };
  // R12 Prüfschleife 2 (RD2-1, RD1-8): dieselben Antwortknöpfe wie am Warnzeichen-Tor – „Nein, nichts davon“ führt mit einem Tipp weiter.
  return h('div', {class: 'pp-answer pp-safety-gate', 'data-fk': 'pp-screen-sicherheit'},
    h('div', {class: 'gz-answers', role: 'group', 'aria-labelledby': 'pp-q'},
      K.answerButton({title: 'Nein, nichts davon', sub: `${parts.join(', ').replace(/^k/, 'K')}.`, fk: 'pp-safety-none', onClick: none}),
      (() => { const b = K.answerButton({title: 'Doch, etwas davon', fk: 'pp-safety-some', onClick: () => { R.safetyOpen = true; R.safetyPick = new Set(); render({keepFocus: '[data-fk="pp-safety-pick"] button'}); }}); b.setAttribute('aria-expanded', 'false'); return b; })()),
    h('details', {class: 'pt-why', 'data-fk': 'pp-safety-why'}, h('summary', null, 'Warum fragen wir das?'),
      h('p', null, 'Wichtig vor einer Spritze, Punktion oder Röntgenaufnahme. Die Ärztin bzw. der Arzt bespricht das mit Ihnen; Sie müssen nichts nachschlagen.')));
}
// R10-Review PR3-2 (Schleife 3): Sicherheitsblock zweistufig wie das Warnzeichen-Tor – nach „Doch, etwas davon“ erst „Was davon trifft zu?“ (große Kacheln),
// dann nur zu angetippten Kacheln die Anschlussfrage. Nicht angetippte gelten als „nein“ und stehen so auf der Prüfseite. „Alle Fragen einzeln“ zeigt die
// bisherige Liste (mit „Weiß nicht“ je Frage).
const SAFETY_TOPICS = [
  {key: 'blut', fields: ['concern.bloodThinner'], label: () => 'Blutverdünner', yes: {'concern.bloodThinner': 'ja'}},
  {key: 'allergie', fields: ['concern.allergies'], label: () => 'Allergie oder Unverträglichkeit', yes: {'concern.allergies': {state: 'bekannt'}}},
  {key: 'op', fields: ['concern.siteSurgery'], label: () => (locations().length > 1 ? 'Operation, künstliches Gelenk oder Metall an einer der Stellen' : 'Operation, künstliches Gelenk oder Metall an der Stelle'), yes: null},
  {key: 'schwanger', fields: ['concern.pregnancy'], label: () => 'Schwangerschaft möglich', yes: {'concern.pregnancy': 'ja'}}
];
function safetyPick(group) {
  const child = isChildPath();
  const pick = R.safetyPick ?? (R.safetyPick = new Set());
  const topics = SAFETY_TOPICS.filter(t => group.some(x => t.fields.includes(x.field) && !x.synthetic));
  const toggle = t => () => {
    if (pick.has(t.key)) pick.delete(t.key); else pick.add(t.key);
    for (const x of group.filter(y => t.fields.includes(y.field) && !y.synthetic)) {
      if (!pick.has(t.key)) R.values[x.key] = {unknown: [], states: {}, [x.field]: structuredClone(SAFETY_NONE[x.field])};
      else if (t.yes) R.values[x.key] = {unknown: [], states: {}, [x.field]: structuredClone(t.yes[x.field])};
      else delete R.values[x.key];
    }
    render({keepFocus: `[data-fk="pp-safety-pick-${t.key}"]`});
  };
  // R11 (P11-13): „Nein, doch nicht“ an allen Stellen hebt die Kachel „Operation …“ wieder auf (der Wert bleibt „nein“).
  const opItems = group.filter(x => x.field === 'concern.siteSurgery' && !x.synthetic);
  if (pick.has('op') && opItems.length && opItems.every(x => JSON.stringify(patchValue(valuesOf(x), x.field) ?? null) === '["nein"]')) pick.delete('op');
  // Erst mit der ersten Kachel werden die übrigen Themen auf „nein“ gesetzt (vorher bleibt alles offen).
  if (pick.size) for (const t of topics) if (!pick.has(t.key)) for (const x of group.filter(y => t.fields.includes(y.field) && !y.synthetic)) if (patchValue(valuesOf(x), x.field) === undefined) R.values[x.key] = {unknown: [], states: {}, [x.field]: structuredClone(SAFETY_NONE[x.field])};
  const followFields = {blut: ['concern.bloodThinnerKind'], allergie: ['concern.allergyKinds'], op: ['concern.siteSurgery'], schwanger: ['concern.pregnancy']};
  const follow = group.filter(x => [...pick].some(k => followFields[k].includes(x.field)));
  return h('div', {class: 'pt-card pp-answer pp-screen', 'data-fk': 'pp-screen-sicherheit'},
    h('p', {class: 'pt-label', id: 'pp-safety-pick-q'}, 'Was davon trifft zu?', h('span', {class: 'pt-req'}, ' (mehrere möglich)')),
    h('div', {class: 'pp-modecards', role: 'group', 'aria-labelledby': 'pp-safety-pick-q', 'data-fk': 'pp-safety-pick'}, ...topics.map(t => h('button', {type: 'button', class: `pp-modecard${pick.has(t.key) ? ' is-chosen' : ''}`,
      'aria-pressed': String(pick.has(t.key)), 'data-fk': `pp-safety-pick-${t.key}`, onclick: toggle(t)}, h('strong', null, t.label(child))))),
    ...follow.map(x => h('div', {class: 'pp-screen-item', 'data-fk': `pp-screen-item-${x.key}`}, control(x, {compact: false}))),
    h('div', {class: 'pp-links'}, linkBtn({label: 'Unsicher? Alle Fragen einzeln beantworten', fk: 'pp-safety-all', onClick: () => { R.safetyAll = true; render({keepFocus: '[data-fk="pp-screen-sicherheit"] input'}); }})));
}
// Kurze Sprechblase je Bildschirm (Patientenreview P8: eine kurze Frage; Erklärungen hinter „Warum fragen wir das?“).
function screenSay(item, group) {
  const child = isChildPath();
  // R11 (P11-8): Den Ort nennt bei mehreren Stellen die Überschrift („… · Stelle 1 von 2“); für Bildschirmleser steht er vor der Frage (srPre in viewDialog).
  const pre = '';
  if (item.screen === 'sicherheit') return [safetyQuestion(group), null];
  if (item.screen?.startsWith('zeit-')) return [`${pre}${child ? 'Seit wann hat Ihr Kind die Beschwerden?' : 'Seit wann haben Sie die Beschwerden?'}`, null];
  if (item.screen?.startsWith('unfall-')) return [`${pre}Wann und wie ist es passiert?`, null];
  if (item.screen?.startsWith('staerke-')) return [label(group[0]), null];
  // R11 (P11-15, R11_ORIGIN, Wortlaut von der Praxis festzulegen): Zweck in Alltagssprache und gleich hier, was zu tun ist.
  if (item.screen === 'unfallweg') return ['Unfall bei der Arbeit, auf dem Weg dorthin oder in Schule, Kita oder Uni',
    'Dann ist meist die Berufsgenossenschaft oder Unfallkasse zuständig, nicht die Krankenkasse, oft mit einer Durchgangsärztin bzw. einem Durchgangsarzt. Dafür brauchen wir Tag und Firma bzw. Schule.'];
  if (item.screen === 'beruf') return [label(item), 'Freiwillig.'];
  if (item.screen === 'ziel' || item.screen === 'unfallfrage') return [label(group[0]), null];
  // Runde 10: Unterscheidungsbildschirm, bedingte Fragen und „Ihr Termin“ – die Sprechblase stellt die erste Frage (sie nennt die Stelle bzw. die
  // Überschrift nennt sie; Zeitgrenze: keine zusätzliche Einleitungszeile, UX-Leitlinie 5: ohne diagnostischen Zweck).
  if (isMuster(item.screen) || item.screen?.startsWith('diff-') || TERMIN_SCREENS.includes(item.screen)) return [label(group[0]), null];
  // Review M8-1/M8-10: Rückfragen R1d/R1c nennen den Anlass in Worten des Patienten.
  if (item.field === 'prep.neuroRecheck') {
    return [`${child ? 'Sie haben bei Ihrem Kind' : 'Sie haben'} ${PM.neuroRecheckReason?.(intake()) ?? 'Kribbeln, Taubheit oder Schwäche'} angegeben. Trifft heute eines davon zu?`, 'Wir fragen lieber einmal nach.'];
  }
  if (item.field === 'prep.legRecheck') return [`Sie haben angegeben, dass ${(PP.legRecheckLocations?.(intake()) ?? []).map(l => (plan()?.items ?? []).find(x => x.locationId === l.id)?.locationLabel).filter(Boolean)[0] ?? 'eine Stelle am Bein'} dicker oder warm ist. Trifft heute eines davon zu?`, 'Wir fragen lieber einmal nach.'];
  // R10-Review PR3-13: Die Frage nennt die Beispiele selbst (die Liste ist noch nicht sichtbar).
  if (item.field === 'concern.urgentSigns') return [child ? 'Hat Ihr Kind heute ein Warnzeichen, zum Beispiel Atemnot, eine plötzliche Lähmung oder Fieber?' : 'Haben Sie heute ein Warnzeichen, zum Beispiel Atemnot, eine plötzliche Lähmung oder Fieber?', null];
  if (item.field === 'concern.locations') return [child ? 'Tippen Sie, wo es Ihr Kind am meisten stört.' : 'Tippen Sie, wo es am meisten stört.', null];
  // Review PR10-6: Begründung nach dem tatsächlichen Anlass (Kribbeln, Ausstrahlung oder Rücken/Nacken).
  if (item.field === 'concern.backSigns') {
    const why = PP.backSignsReason?.(intake()) ?? 'ruecken';
    // R11 (P11-3): Kinderliste ohne Rückenbezug (KI-Festlegung R11, ärztlich festzulegen).
    if (why === 'kind') return [label(item), 'Das fragen wir bei Kindern immer kurz. Meist trifft nichts davon zu.'];
    const lead = why === 'kribbeln' ? `Weil Sie ${child ? 'bei Ihrem Kind ' : ''}Kribbeln angegeben haben` : why === 'ausstrahlung' ? 'Weil die Beschwerden ausstrahlen (oder Sie es nicht sicher wissen)' : null;
    return [label(item), lead ? `${lead}, stellen wir ein paar kurze Routinefragen. Meist trifft nichts davon zu.` : 'Routinefragen bei Rücken- oder Nackenbeschwerden. Meist trifft nichts davon zu.'];
  }
  return [`${pre}${label(item)}`, null];
}
// Patientenreview P8-4: Hinweis nach frischer Verletzung sofort dort, wo sie angegeben wird (nicht erst auf der Prüfseite).
const FRESH = ['heute_gestern', 'tage'];
function freshInjuryShown(group) {
  for (const x of group) {
    if (x.field === 'concern.injuryWhen' && FRESH.includes(valuesOf(x)[x.field])) return true;
    if (x.field === 'concern.injuryAny' && valuesOf(x)[x.field] === 'ja') {
      const since = group.find(y => y.field === 'concern.since');
      if (since && FRESH.includes(valuesOf(since)['concern.since'])) return true;
      // R12 Prüfschleife 1 (RD1-5): die Unfallfrage steht allein – „Seit wann“ der einen Stelle ist dann schon gespeichert.
      if (!since && locations().length === 1 && FRESH.includes(valueAt(group, locations()[0], 'concern.since'))) return true;
    }
  }
  return false;
}
// Review PR2-11 (Schleife 2, KI-Entwurf, ärztliche Festlegung ausstehend): Wird es an jeder frisch verletzten Stelle besser und geht nichts „zurzeit nicht“,
// lautet der Hinweis ruhiger („in den nächsten Tagen anrufen“); sonst unverändert „heute anrufen“. Der Satz zu Auftreten/Notaufnahme bleibt immer.
function injuryImproving(group = []) {
  const fresh = locations().filter(l => FRESH.includes(valueAt(group, l, 'concern.injuryWhen') ?? (locations().length === 1 && valueAt(group, l, 'concern.injuryAny') === 'ja' ? valueAt(group, l, 'concern.since') : null)));
  if (!fresh.length) return false;
  // Review PR3-1 (Schleife 3): nur tragende Tätigkeiten zählen (Gehen, Stehen, Treppe; Greifen, Tragen, Anziehen) – Sport oder Knien nicht.
  return fresh.every(l => valueAt(group, l, 'concern.course') === 'besser' && !(PP.loadBearingBlocked?.(valueAt(group, l, 'concern.activities') ?? []) ?? false));
}
function valueAt(group, l, field) {
  const it = group.find(x => x.field === field && (x.locationId === l.id || (!x.locationId && field === 'concern.injuryAny')));
  const v = it ? valuesOf(it)[field] : undefined;
  if (v !== undefined) return v;
  return field === 'concern.injuryAny' ? intake()?.concern?.injuryAny : l.details?.[field];
}
function strictCannot(group) {
  const fresh = locations().filter(l => FRESH.includes(valueAt(group, l, 'concern.injuryWhen') ?? (locations().length === 1 ? valueAt(group, l, 'concern.since') : null)));
  const arm = fresh.length > 0 && fresh.every(l => (PM.ARM_REGIONS ?? []).includes(PM.regionOfDetailLocation?.(l)));
  const leg = fresh.length > 0 && fresh.every(l => !(PM.ARM_REGIONS ?? []).includes(PM.regionOfDetailLocation?.(l)));
  const child = isChildPath();
  if (arm) return child ? 'Benutzt Ihr Kind den Arm nicht' : 'Können Sie den Arm nicht benutzen';
  if (leg) return child ? 'Kann Ihr Kind nicht auftreten' : 'Können Sie nicht auftreten';
  return child ? 'Kann Ihr Kind nicht auftreten oder den Arm nicht benutzen' : 'Können Sie nicht auftreten oder den Arm nicht benutzen';
}
// R11 (P11-2): Der Hinweis nach frischer Verletzung steht einmal vollständig (mit „Jetzt anrufen – den Rest später“); auf weiteren Bildschirmen
// derselben Sitzung nur noch eine ruhige Zeile (kein zweiter Kasten mit Knopf).
const callLater = () => linkBtn({label: 'Jetzt anrufen – den Rest später', fk: 'pp-call-pause', onClick: () => { R.pauseCall = true; pause(); }});
function zeitnahNotice(fk = 'pp-zeitnah-now', group = [], {again = false} = {}) {
  if (again) return notice({tone: 'info', fk: 'pp-zeitnah-again', text: injuryImproving(group) ? 'Nach der frischen Verletzung: bitte in der nächsten Sprechzeit in der Praxis anrufen (Hinweis von vorhin).'
    : 'Nach der frischen Verletzung: bitte heute die Praxis anrufen, sonst 116 117 (Hinweis von vorhin).'});
  const a = appointment();
  // Review PR3-1: ruhige Fassung ohne role="alert" und ohne Lenkung auf 116 117 bei geschlossener Praxis (Wortlaut PP.zeitnahText, ärztlich festzulegen).
  if (injuryImproving(group)) {
    const arm = locations().filter(l => FRESH.includes(valueAt(group, l, 'concern.injuryWhen') ?? (locations().length === 1 ? valueAt(group, l, 'concern.since') : null))).every(l => (PM.ARM_REGIONS ?? []).includes(PM.regionOfDetailLocation?.(l)));
    return notice({tone: 'info', fk, title: 'Hinweis nach einer frischen Verletzung', text: PP.zeitnahText(intake(), {improving: true, child: isChildPath(), arm}), children: fk === 'pp-zeitnah-now' ? h('div', {class: 'pp-links'}, callLater()) : null});
  }
  const open = prep()?.openState;
  const closes = prep()?.closesAt;
  const call = ['offen', 'schliesst_bald'].includes(open) ? `Rufen Sie heute die Praxis an${closes ? ` (Sprechzeit bis ${closes} Uhr)` : ''}, sonst ärztlicher Bereitschaftsdienst 116 117.`
    : open === 'geschlossen' ? 'Die Praxis ist gerade geschlossen: ärztlicher Bereitschaftsdienst 116 117.' : 'Rufen Sie in den Sprechzeiten die Praxis an, sonst ärztlicher Bereitschaftsdienst 116 117.';
  const phone = R.state?.settings?.portal?.phone ?? null;
  return notice({tone: 'warn', role: 'alert', fk, title: 'Wichtig nach einer frischen Verletzung',
    // Review PR10-10: im Kinderpfad „Kann Ihr Kind …“.
    // R10-Review PR3-1: Arm bzw. Bein nach der verletzten Stelle (nicht beides).
    text: `Bitte warten Sie nicht bis zum Termin${a ? ` am ${dayText(a.date)}` : ''}. ${call} ${strictCannot(group)}: Notaufnahme.`,
    children: h('div', {class: 'pt-inline-choices'},
      phone && ['offen', 'schliesst_bald'].includes(open) ? callBtn({label: 'Praxis anrufen', href: `tel:${String(phone).replace(/[^+0-9]/g, '')}`, fk: `${fk}-practice`}) : null,
      callBtn({label: '116 117 anrufen', href: 'tel:116117', fk: `${fk}-116117`}), fk === 'pp-zeitnah-now' ? callLater() : null)});
}
// R11 (P11-1, R11_ORIGIN): Kind hinkt bzw. schont den Arm seit heute/gestern oder einigen Tagen ohne angegebenen Unfall – der Hinweis „heute ansehen
// lassen“ steht dort, wo die Eltern es ankreuzen (gleiche Bedingung wie PR15/PR16 in portal.mjs, mit den noch nicht gespeicherten Antworten).
function childTodayNotice(item) {
  if (item.field !== 'concern.childFunction' || !item.locationId) return null;
  const age = audience()?.age;
  if (!(Number.isInteger(age) && age >= 1 && age <= 15)) return null;
  const l = locOf(item);
  const since = l?.details?.['concern.since'];
  if (!l || !['heute_gestern', 'tage'].includes(since) || (PM.possiblyInjuredLocationIds?.(intake()) ?? []).includes(l.id)) return null;
  const now = {...l, details: {...(l.details ?? {}), 'concern.childFunction': valuesOf(item)['concern.childFunction'] ?? []}};
  const kind = PM.childLegLimp?.(now) ? 'bein' : PM.childArmSpared?.(now) ? 'arm' : null;
  if (!kind || !PP.kindTodayText) return null;
  return notice({tone: 'info', fk: 'pp-child-today', title: 'Bitte heute ansehen lassen', children: h('div', {class: 'pt-stack-sm'}, h('p', null, PP.kindTodayText(kind, since)),
    h('div', {class: 'pp-links'}, callLater(), linkBtn({label: 'Weiter ausfüllen', fk: 'pp-child-today-go', onClick: () => R.advance?.(item)})),
    demoNoteLine())});
}
// Weiter auf der Körperkarte (P8-1): eine gerade gezeigte, noch nicht bestätigte Markierung gilt mit „Weiter“ als bestätigt.
async function confirmPendingMarks() {
  await R.saving;
  const list = R.mapValues ?? prepLocations(locations().map(l => ({...l})));
  if (list.some(l => !l.confirmed)) {
    R.mapUi = {};
    await saveLocations(list.map(l => ({...l, confirmed: true})));
    announce(list.length > 1 ? 'Stellen übernommen.' : 'Stelle übernommen.');
  }
  return PP.stateOfKey(intake(), 'C:concern.locations') !== 'nicht_beantwortet';
}
function viewDialog() {
  const p = plan();
  if (p?.escalated) return viewUrgent();
  const item = currentItem();
  // Die angezeigte Frage bleibt stehen, bis der Patient selbst weitergeht (sonst springt z. B. die Körperkarte nach der Bestätigung
  // der ersten Stelle weiter, bevor eine zweite Stelle hinzugefügt werden kann).
  if (item) R.current = item.key;
  if (item && R.enteredAuto) { R.enteredBy = item.key; R.enteredAt = performance.now(); }
  else if (item && R.enteredBy !== item.key) { R.enteredBy = null; R.enteredAt = null; }
  R.enteredAuto = false;
  // Patientenreview P8: kein eigener Bildschirm für das Vertiefungsangebot – es steht oben auf der Prüfseite.
  if (!item) return viewReview();
  const group = screenItems(item);
  R.screenGroup = group;
  const multi = group.length > 1;
  const where = whereText(item);
  const isMap = item.field === 'concern.locations';
  const isUrgent = item.field === 'concern.urgentSigns';
  const isSafety = item.screen === 'sicherheit';
  const urgentValues = isUrgent ? valuesOf(item) : null;
  const next = async ({skip = false, auto = false} = {}) => {
    // R10-Review PR3-9: „Weiß ich nicht“ steht erst in der Liste – der Hinweis nennt den Weg dorthin.
    // RP2-8: Der Hinweis nennt nur Knöpfe, die es auf diesem Bildschirm gibt.
    if (isUrgent && !skip && !patchValue(urgentValues, item.field)) { R.notice = urgentGateShown ? `Bitte tippen Sie auf eine der beiden Antworten. Wenn Sie unsicher sind: „${urgentLabels(warnConfirm).list}“.` : 'Bitte wählen Sie eine Antwort – auch „Weiß ich nicht“ ist möglich.'; render({keepFocus: '[data-fk="pp-notice"]'}); return; }
    if (isMap && !skip && !(await confirmPendingMarks())) {
      R.notice = needsMain() ? 'Bitte wählen Sie, welche Stelle Ihre Hauptbeschwerde ist.' : 'Bitte tippen Sie auf die Stelle – oder auf „Kann ich nicht genau zeigen“.';
      render({keepFocus: '[data-fk="pp-notice"]'}); return;
    }
    // P8-9: leerer Sicherheitsblock wird einmal nachgefragt (gerade Blutverdünnung ist vor einer Spritze wichtig).
    // R12 Prüfschleife 2: Am Tor gibt es kein „Weiter“ – die Nachfrage gilt dort für „Überspringen“.
    if (isSafety && !auto && !R.safetyWarned && group.every(x => patchValue(valuesOf(x), x.field) === undefined && !x.done)) {
      R.safetyWarned = true;
      R.notice = `Sie haben die Sicherheitsfragen leer gelassen. Ohne Angabe fragt die Ärztin bzw. der Arzt vor einer Spritze nach. Tippen Sie noch einmal auf „${skip ? 'Überspringen' : 'Weiter'}“, um ohne Angabe weiterzugehen.`;
      render({keepFocus: '[data-fk="pp-notice"]'}); return;
    }
    cancelAuto();
    if (multi) await saveGroup(screenItems(item), {skip: true}); else await saveItem(item, {skip: true});
    if (group.some(x => R.failed.has(x.key)) || R.failed.has(item.key)) {
      if (R.expired || R.sessionEnded) return;
      // RD1-14: ohne Verbindung genügen Band und Speicherzeile; sonst eine Meldung mit Fokus (RT1-7, WCAG 3.3.1).
      R.error = R.online ? 'Ihre Antwort wurde noch nicht gespeichert. Bitte tippen Sie noch einmal auf „Weiter“.' : null;
      render(R.error ? {focus: '[data-fk="pp-error"]'} : {keepScroll: true});
      if (!R.error) announce('Keine Verbindung. Ihre Antwort ist noch nicht gespeichert und bleibt auf dieser Seite.');
      return;
    }
    C.stop();
    R.notice = null;
    R.history.push(item.key);
    R.current = null;
    R.dirty = false;
    if (R.edit) { R.edit = false; go('#/pruefen'); return; }
    R.navPush = true; R.dir = 'forward';
    R.enteredAuto = auto;
    render({focusTitle: true});
  };
  R.advance = () => next({auto: true});
  // Runde 12 (T12-7): „Zurück“ ist derselbe Schritt wie die Zurück-Taste des Browsers. Gespeicherte Antworten bleiben; nur auf Bildschirmen, die erst
  // mit „Weiter“ speichern, wird die noch nicht übernommene Auswahl verworfen (wie bisher).
  const back = () => {
    C.stop(); R.notice = null; flushAuto(); R.dirty = false;
    // Aus der Warnzeichenliste zurück zur Frage (zweite Stufe des Tors), nicht zum vorigen Bildschirm.
    if (isUrgent && R.urgentList && !item.done) { R.urgentList = false; delete R.values[item.key]; R.dir = 'back'; render({focusTitle: true}); return; }
    const st = history.state;
    if (st?.q === item.key && !st.edit && st.n > 0 && R.history.length) { history.back(); return; }
    if (PP.savesOnNext(item)) for (const x of group) delete R.values[x.key];
    const prev = R.history.pop();
    if (prev) { R.current = prev; R.dir = 'back'; render({focusTitle: true}); } else go('#/willkommen');
  };
  const soft = p.softStop;
  const carry = PP.bookingCarry?.(prep()?.fromBooking) ?? {warn: null, unfall: null, testAck: false};
  // RP1-10: am Buchungstag „kein Warnzeichen“ gesagt – bestätigen lassen statt die Frage neu zu stellen (die Liste bleibt einen Tipp entfernt).
  const warnConfirm = isUrgent && carry.warn === 'bestaetigen' && !R.urgentList && !item.done;
  // R12 Prüfschleife 2 (RD2-1, RP1-9, RD1-8): dasselbe zweistufige Tor wie in der Buchung. Erst die Frage mit zwei Antwortknöpfen (ein Tipp führt
  // weiter, daneben steht kein „Weiter“), dann – nur auf Wunsch – die Liste auf einem eigenen Bildschirm mit „Weiter“.
  const urgentGateShown = isUrgent && !R.urgentList && !(urgentValues['concern.urgentSigns'] ?? []).some(x => x !== 'keine') && !(urgentValues.unknown ?? []).length;
  const safetyGateShown = isSafety && !R.safetyOpen && !group.some(x => patchValue(valuesOf(x), x.field) !== undefined || x.done);
  const [askedQuestion, sub] = screenSay(item, group);
  const question = warnConfirm ? (isChildPath() ? 'Bei der Buchung heute: kein Warnzeichen bei Ihrem Kind. Stimmt das noch?' : 'Bei der Buchung heute: kein Warnzeichen. Stimmt das noch?')
    : isUrgent && !urgentGateShown ? (isChildPath() ? 'Welche Warnzeichen treffen heute auf Ihr Kind zu?' : 'Welche Warnzeichen treffen heute zu?') : askedQuestion;
  // Dachzeile: alter Bezug des Bildschirms (auch Seitentitel). Sichtbar nur, wenn sie mehr sagt als der Abschnitt in der Fortschrittszeile.
  const headTitle = isSafety ? PP.sectionTitle('sicherheit') : TERMIN_SCREENS.includes(item.screen) ? 'Ihr Termin' : item.screen === 'erkrankungen' ? conditionsTitle()
    : where ?? (item.field === 'concern.backSigns' ? 'Ein paar allgemeine Gesundheitsfragen' : item.section === 'stellen' && isChildPath() ? 'Wo hat Ihr Kind Beschwerden?' : PP.sectionTitle(item.section));
  // Bei genau einer Stelle steht sie nur auf ihrem ersten Bildschirm („Seit wann“) – danach wäre sie auf jedem Bildschirm dieselbe Zeile (Lesezeit ohne Gewinn);
  // bei mehreren Stellen steht sie immer (dort unterscheidet sie). Bildschirmleser hören den Bezug über den Seitentitel.
  const whereShown = where && (locations().length > 1 || item.screen?.startsWith('zeit-') || !item.screen) ? where : null;
  const kicker = (isMap ? suggestedRegionText() : null) ?? whereShown ?? (!where && ([...TERMIN_SCREENS, 'erkrankungen'].includes(item.screen) || item.field === 'concern.backSigns') ? headTitle : null);
  const subText = sub ?? (item.tier === 'vertiefung' ? 'Freiwillig – „Weiß ich nicht“ oder „Überspringen“ ist in Ordnung.' : null);
  const safetyAnswered = isSafety && group.some(x => patchValue(valuesOf(x), x.field) !== undefined || x.done);
  const goalIdeasShown = false;
  // Erste Feldbeschriftung steht schon in der Sprechblase (nur für Bildschirmleser sichtbar).
  const firstAsked = R.prefs.companion && (item.screen?.startsWith('zeit-') || item.screen?.startsWith('staerke-') || item.screen?.startsWith('beob-') || isMuster(item.screen) || item.screen?.startsWith('diff-') || item.screen === 'unfallfrage' || item.screen === 'ziel' || TERMIN_SCREENS.includes(item.screen) || item.screen === 'erkrankungen') && group[0]?.field !== 'concern.goal';
  let body;
  if (urgentGateShown) body = null;
  else if (isUrgent) body = h('div', {class: 'pt-card pp-answer pp-answer--asked'}, urgentSignList(item, urgentValues, {onNone: () => next({auto: true}), labelledBy: 'pp-q'}));
  else if (isSafety && !R.safetyOpen && !safetyAnswered) body = safetyGate(group, () => next({auto: true}));
  else if (isSafety && R.safetyOpen && !R.safetyAll && !group.some(x => x.done)) body = safetyPick(group);
  else if (multi) body = h('div', {class: 'pt-card pp-answer pp-screen', 'data-fk': `pp-screen-${item.screen}`}, ...group.map((x, i) => h('div', {class: `pp-screen-item${i === 0 && firstAsked ? ' pp-screen-item--asked' : ''}`, 'data-fk': `pp-screen-item-${x.key}`}, control(x, {compact: false}))));
  else body = h('div', {class: `pt-card pp-answer${R.prefs.companion && !isMap ? (goalIdeasShown ? ' pp-answer--lead' : ' pp-answer--asked') : ''}`}, control(item, {compact: true}));
  return h('form', {class: 'pp-shell gz-layout', 'data-fk': 'pp-dialog', 'data-key': item.key, 'data-title': headTitle, novalidate: true, onsubmit: e => {
    e.preventDefault();
    // R12 Prüfschleife 2 (RD2-1): Ein Tipp auf „Weiter“ unmittelbar nach einem Bildschirmwechsel, den eine Antwort ausgelöst hat, galt noch dem
    // vorigen Bildschirm – er wird verworfen, solange hier nichts beantwortet ist.
    if (!R.dirty && R.enteredBy === item.key && R.enteredAt && performance.now() - R.enteredAt < 500) return;
    next();
  }},
    h('div', {class: 'pt-stack pp-task'},
    progress(item),
    R.prefs.companion ? C.idLine({speaking: R.speaking}) : null,
    // R12 Prüfschleife 1 (RD1-15): Die Frage ist die Hauptüberschrift (h1). Darüber steht nur, was sie verortet – die Stelle oder ein eigener Bezug
    // („Ihr Termin“); den Abschnitt nennt die Fortschrittszeile. Bei mehreren Stellen nennt die Frage die Stelle für Bildschirmleser (Patientenreview P6).
    kicker ? h('p', {class: 'pp-qtitle pp-kicker', 'data-fk': isMap ? 'pp-suggested-region' : 'pp-kicker'}, kicker) : null,
    say(question, subText, {compact: true, heading: true, srPre: item.locationId && locations().length > 1 ? `${item.locationLabel}: ` : null}),
    soft ? notice({tone: 'info', fk: 'pp-softstop', title: 'Wir können hier gern aufhören.', children: h('div', {class: 'pt-inline-choices'},
      btn({label: 'Das reicht, zur Übersicht', variant: 'primary', fk: 'pp-softstop-stop', onClick: async () => { await act('updatePreparation', {intakeId: R.intakeId, depth: 'fertig'}); R.current = null; go('#/pruefen'); }}))}) : null,
    R.notice ? notice({tone: 'info', role: 'alert', fk: 'pp-notice', text: R.notice, focusable: true}) : null,
    errorNotice(),
    urgentGateShown ? urgentGate(item, urgentValues, {onNone: () => next({auto: true}), confirm: warnConfirm}) : null,
    carriedInjuryLine(item, carry),
    multi ? sameAsScreen(group, () => next({auto: true})) : sameAsShortcut(item, () => next()),
    // Runde 8 (O4, P4): Hinweis bei „weiß ich nicht“ direkt unter der Frage; die Erfassung geht weiter.
    isUrgent && (urgentValues.unknown ?? []).includes(item.field) ? notice({tone: 'info', fk: 'pp-urgent-unsure', text: `${prep()?.hints?.unsure ?? 'Wenn Sie unsicher sind: Rufen Sie heute die Praxis an, außerhalb der Sprechzeiten 116 117, bei Lebensgefahr 112.'} Sie können hier trotzdem weitermachen.`}) : null,
    body,
    freshInjuryShown(group) ? (() => { const again = Boolean(R.zeitnahAt) && R.zeitnahAt !== item.key; if (!again) R.zeitnahAt = item.key; return zeitnahNotice('pp-zeitnah-now', group, {again}); })() : null,
    childTodayNotice(item),
    // Auf den beiden Tor-Bildschirmen führt die Antwort selbst weiter: dort gibt es kein „Weiter“ und keine Speicherzeile, die es verspricht.
    urgentGateShown || safetyGateShown ? null : savedLine(),
    h('div', {class: 'pt-bar'},
      btn({label: 'Zurück', fk: 'pp-back', onClick: back}),
      urgentGateShown || safetyGateShown ? null : btn({label: R.edit ? 'Übernehmen' : 'Weiter', variant: 'primary', type: 'submit', fk: 'pp-next'})),
    // Überspringen als Textlink unter der Leiste (Patientenreview P15), nicht bei Warnzeichen und Körperkarte.
    h('div', {class: 'pp-links'},
      !isMap && !isUrgent && !['prep.neuroRecheck', 'prep.legRecheck'].includes(item.field) ? linkBtn({label: 'Überspringen', fk: 'pp-skip', onClick: () => next({skip: true})}) : null,
      // Runde 12: Ansicht und Ton stehen unter der Aufgabe – oben bleibt nur, was zur Frage gehört.
      toolbar()),
    p.depth === 'vertiefung' && item.tier === 'vertiefung' ? linkBtn({label: 'Das reicht – zur Übersicht', fk: 'pp-enough', onClick: async () => { if (!(await flushSaves())) return; await act('updatePreparation', {intakeId: R.intakeId, depth: 'fertig'}); R.current = null; go('#/pruefen'); }}) : null,
    null), sideAside());
}
// Begleitspalte ab 1024 px (D12-11): der Termin klein und die Schritte mit Namen. Enthält nichts, was mobil fehlt, und kein Bedienelement
// (die Schrittliste ist dort nur Zusatz und für Hilfstechnik ausgeblendet – maßgeblich bleibt die Zeile „Schritt x von 6“).
function sideAside() {
  const t = card(appointment());
  const now = R.progressNow;
  return h('aside', {class: 'gz-aside pp-aside', 'aria-label': isChildPath() ? 'Der Termin' : 'Ihr Termin', 'data-fk': 'pp-aside'},
    t ? h('div', {class: 'gz-aside-card'}, h('p', {class: 'gz-kicker'}, isChildPath() ? 'Der Termin' : 'Ihr Termin'), h('p', {class: 'pp-aside-when'}, t.long), K.jointRule?.() ?? null,
      h('p', null, 'Sie können jederzeit pausieren. Was gespeichert ist, bleibt erhalten.')) : null,
    now && K.progressAside ? h('div', {class: 'gz-aside-card'}, K.progressAside({steps: now.names, current: now.index})) : null);
}
const needsMain = () => Boolean(S.bodymap?.needsMainChoice?.(locations()));
// Review PR10-2: Überschrift des Bildschirms „Erkrankungen“ nach dem Wunsch (Spritze bzw. nur OP-Meinung).
const conditionsTitle = () => ((intake()?.concern?.visitWish ?? []).includes('spritze') ? 'Vor einer Spritze wichtig' : 'Vor einer OP-Beratung wichtig');
// Weitere Stellen (Patientenreview P6): „Wie bei …“ übernimmt die Antwort einer früheren Stelle mit einem Tipp (nur Einfachauswahl).
// Runde 10: auch auf dem Unterscheidungsbildschirm (Beginn, Auslöser und – bei gleicher Region – das Muster).
const SAME_AS_FIELDS = ['concern.since', 'concern.course', 'concern.onset', 'concern.triggers', 'concern.kneePattern', 'concern.shoulderPattern', 'concern.hipPattern', 'concern.backLegPattern',
  'concern.neckPattern', 'concern.handPattern', 'concern.elbowPattern', 'concern.footPattern'];
const answered = v => typeof v === 'string' || (Array.isArray(v) && v.length > 0);
function sameAsSource(item) {
  const list = locations();
  const index = list.findIndex(l => l.id === item.locationId);
  return list.slice(0, Math.max(0, index)).reverse().find(l => answered(l.details?.[item.field])) ?? null;
}
// Antworttext einer früheren Stelle (Einzel- oder Mehrfachauswahl) mit den auf dem Bildschirm gezeigten Wortlauten.
function sameAsText(x, v) {
  const options = questionOverride(x)?.options ?? fieldsDef()[x.field]?.options ?? [];
  const words = [].concat(v).map(value => (value === 'keine' ? 'nichts davon' : options.find(o => o.value === value)?.label ?? (fieldsDef()[x.field]?.options ?? []).find(o => o.value === value)?.label)).filter(Boolean);
  return words.length === [].concat(v).length ? words.join(', ') : null;
}
function sameAsShortcut(item, onDone) {
  if (!item.locationId || !SAME_AS_FIELDS.includes(item.field) || patchValue(valuesOf(item), item.field) !== undefined) return null;
  const list = locations();
  const source = sameAsSource(item);
  if (!source) return null;
  const value = source.details[item.field];
  const option = (fieldsDef()[item.field]?.options ?? []).find(o => o.value === value);
  if (!option) return null;
  const where = (plan()?.items ?? []).find(x => x.locationId === source.id)?.locationLabel;
  return h('div', {class: 'pp-sameas', 'data-fk': 'pp-sameas'},
    btn({label: `Wie bei Stelle ${list.indexOf(source) + 1}${where ? ` (${where})` : ''}: ${option.label}`, block: true, fk: `pp-sameas-${item.field.split('.').pop()}`, onClick: () => {
      R.values[item.key] = {unknown: [], states: {}, [item.field]: value};
      onDone();
    }}));
}
// Bildschirm „Seit wann + Verlauf“ einer weiteren Stelle: beide Antworten der früheren Stelle mit einem Tipp.
function sameAsScreen(group, onDone) {
  const items = group.filter(x => x.locationId && SAME_AS_FIELDS.includes(x.field));
  if (!items.length || items.some(x => patchValue(valuesOf(x), x.field) !== undefined)) return null;
  const source = sameAsSource(items[0]);
  if (!source) return null;
  const parts = items.map(x => [x, source.details?.[x.field], sameAsText(x, source.details?.[x.field] ?? [])]).filter(([, v, t]) => answered(v) && t);
  if (!parts.length) return null;
  const complete = parts.length === items.length && group.every(x => items.includes(x) || x.optional || x.conditional);
  const where = (plan()?.items ?? []).find(x => x.locationId === source.id)?.locationLabel;
  const text = parts.map(([, , t], i) => (i ? t.replace(/^Es /, 'es ') : t)).join(' · ');
  return h('div', {class: 'pp-sameas', 'data-fk': 'pp-sameas'},
    btn({label: `Wie bei Stelle ${locations().indexOf(source) + 1}${where ? ` (${where})` : ''}: ${text}`, block: true, fk: isMuster(items[0].screen) ? 'pp-sameas-muster' : 'pp-sameas-since', onClick: () => {
      for (const [x, v] of parts) R.values[x.key] = {unknown: [], states: {}, [x.field]: structuredClone(v)};
      if (complete) onDone(); else { touch(parts[0][0]); render({keepFocus: '[data-fk="pp-next"]'}); }
    }}));
}
// Warnzeichen (Patientenreview P3; R12 Prüfschleife 2: RD2-1, RP1-9, RD1-8, RD2-4): dieselben Bausteine wie in der Buchung (kit.mjs gateChoice, signList).
// Stufe 1: zwei Antwortknöpfe – „Nein, heute nichts davon“ ist eine vollständige Antwort und führt weiter; „Ja oder unsicher“ zeigt die Liste.
// Stufe 2: die Liste mit Zwischenüberschriften und Stichwort je Punkt; Reihenfolge wie in den Praxisregeln (dieselbe wie in der Buchung).
const urgentLabels = confirm => ({none: confirm ? 'Ja, weiterhin kein Warnzeichen' : 'Nein, heute nichts davon', list: confirm ? 'Es hat sich etwas geändert – Liste zeigen' : 'Ja oder unsicher – Liste zeigen'});
function urgentOptions(item) {
  const options = (PM.optionsFor(item.field, intake()) ?? []).filter(o => o.value !== 'keine');
  const ordered = PP.orderSigns ? PP.orderSigns(options, settings()?.portalRules) : options;
  // Patientenreview P8-19: im Kinderpfad stehen die Kinderzeichen oben (eine Liste ohne Zwischenüberschriften).
  return isChildPath() ? [...ordered.filter(o => /^kind_/.test(o.value)), ...ordered.filter(o => !/^kind_/.test(o.value))] : ordered;
}
function urgentGate(item, values, {onNone = null, confirm = false, form = false} = {}) {
  const none = (values['concern.urgentSigns'] ?? []).length === 1 && values['concern.urgentSigns'][0] === 'keine';
  const open = Boolean(R.urgentList) || (values['concern.urgentSigns'] ?? []).some(x => x !== 'keine') || (values.unknown ?? []).length > 0;
  const words = urgentLabels(confirm);
  const node = K.gateChoice({noneLabel: words.none, noneSub: confirm ? 'Aus Ihrer Buchung übernommen' : null, listLabel: words.list, listSub: null,
    value: form ? (open ? 'list' : none ? 'none' : null) : null, labelledBy: form ? 'pp-form-urgent-q' : 'pp-q', fkNone: 'pp-urgent-none', fkList: 'pp-urgent-list',
    onNone: () => { values['concern.urgentSigns'] = ['keine']; values.unknown = []; R.urgentList = false; R.notice = null; if (onNone) onNone(); else { scheduleSave(item, 0); render({keepFocus: '[data-fk="pp-urgent-none"]', keepScroll: true}); } },
    onList: () => { R.urgentList = true; R.notice = null; if (none) values['concern.urgentSigns'] = undefined; if (form) render({keepFocus: '[data-fk="pp-urgent-list"]', keepScroll: true}); else { R.dir = 'forward'; render({focusTitle: true}); } }});
  node.classList.add('pp-urgent-gate');
  if (form) node.querySelector('[data-fk="pp-urgent-list"]')?.setAttribute('aria-expanded', String(open));
  if (confirm) node.querySelector('[data-fk="pp-urgent-none"] .gz-answer-sub')?.setAttribute('data-fk', 'pp-from-booking-warn');
  return node;
}
function urgentSignList(item, values, {onNone = null, labelledBy = null} = {}) {
  const form = R.prefs.mode === 'formular';
  const chosen = (values[item.field] ?? []).some(x => x !== 'keine');
  // Der feste 112-Satz der Praxisregeln steht weiter über der Liste, der Notfallsatz darunter (Wortlaut unverändert, ärztlich freizugeben).
  const rules = settings()?.portalRules?.urgentSigns ?? {};
  const header = isChildPath() ? rules.childHeader ?? null : rules.adultHeader ?? null;
  // R12 Prüfschleife 3 (R3-1): „Nein, heute nichts davon – weiter“ über der Liste ist eine vollständige Antwort – wie am Tor und in der Buchung
  // wird erst der Wert gesetzt, dann geht es weiter (vorher meldete „Weiter“ eine leere Pflichtfrage).
  const none = onNone ? () => { values[item.field] = ['keine']; values.unknown = []; R.urgentList = false; R.notice = null; onNone(); } : null;
  const node = K.signList({options: urgentOptions(item), value: values[item.field] ?? [], unknown: (values.unknown ?? []).includes(item.field), fkPrefix: 'pt-urgent', onNone: none, flat: isChildPath(),
    onChange: ({value, unknown, changed}) => {
      values[item.field] = value.length ? value : undefined; values.unknown = unknown ? [item.field] : []; R.notice = null;
      if (form) scheduleSave(item, 150); else touch(item, 350);
      render({keepFocus: `[data-fk="${changed === 'unbekannt' ? 'pt-unknown-urgent' : `pt-urgent-${changed}`}"]`, keepScroll: true});
    }});
  node.querySelector('[data-fk="pt-urgent-unbekannt"]')?.setAttribute('data-fk', 'pt-unknown-urgent');
  if (labelledBy) node.setAttribute('aria-labelledby', labelledBy);
  const def = fieldsDef()[item.field] ?? {};
  return h('div', {class: 'pt-stack-sm', 'data-fk': 'pp-urgent-signs'},
    form ? null : K.why?.(item.field, def.why, def.prepWhy) ?? null,
    header ? h('p', {class: 'pt-urgent-header', 'data-fk': 'pt-urgent-header'}, header) : null, node,
    h('p', {class: 'pt-urgent-footer', 'data-fk': 'pt-urgent-footer'}, rules.footer ?? 'Wenn Sie glauben, dass es ein Notfall ist: Rufen Sie 112.'),
    chosen ? h('p', {class: 'pt-hint', 'data-fk': 'pp-signs-next'}, 'Auf der nächsten Seite steht, was Sie jetzt tun.') : null,
    demoNoteLine(null, 'pt-note'));
}
// RP1-10: Die Unfallfrage ist aus der Buchung beantwortet und wird nicht noch einmal gestellt. Die übernommene Antwort steht einmal sichtbar
// auf dem Bildschirm „Seit wann“ der Hauptbeschwerde – mit „Ändern“ (führt zur Frage; danach geht es an der nächsten offenen Stelle weiter).
function carriedInjuryLine(item, carry) {
  if (!carry?.unfall || !item.screen?.startsWith('zeit-') || item.main === false) return null;
  const now = intake()?.concern?.injuryAny ?? null;
  if (now !== carry.unfall.value || !(prep()?.reusedFrom?.fields ?? ['concern.injuryAny']).includes('concern.injuryAny')) return null;
  if (!plan()?.items.some(x => x.key === 'C:concern.injuryAny')) return null;
  return h('p', {class: 'pp-carried', 'data-fk': 'pp-from-booking-injury'}, h('span', null, `Aus Ihrer Buchung übernommen: ${carry.unfall.label}.`), ' ',
    linkBtn({label: 'Ändern', fk: 'pp-from-booking-injury-edit', ariaLabel: `Angabe aus der Buchung ändern: ${carry.unfall.label}`, onClick: async () => {
      if (!(await flushSaves())) return;
      R.history.push(item.key); R.current = 'C:concern.injuryAny'; R.navPush = true; R.dir = 'forward'; R.notice = null;
      render({focusTitle: true});
    }}));
}
// Nach der Kernerfassung: freiwillige Vertiefung anbieten (Dauer sichtbar), Übersicht gleichwertig. (Route #/mehr; im Ablauf steht das
// Angebot als kurze Karte oben auf der Prüfseite, Patientenreview P8.)
function viewMore() {
  const p = plan();
  const count = p.vertiefung.filter(x => !x.done && !x.conditional).length;
  const choose = depth => async () => { await act('updatePreparation', {intakeId: R.intakeId, depth}); R.current = null; go(depth === 'vertiefung' ? (R.prefs.mode === 'formular' ? '#/formular' : '#/frage') : '#/pruefen'); };
  return h('div', {class: 'pt-stack', 'data-fk': 'pp-more'},
    h('div', {class: 'pp-head'}, progress(null, {review: true}), toolbar()),
    h('h1', {tabindex: '-1'}, 'Das Wichtigste haben Sie geschafft'),
    say('Danke. Das Wichtigste ist erfasst.', `Freiwillig: noch ${count} kurze Fragen (etwa ${p.time.deepMinutes} Minute${p.time.deepMinutes === 1 ? '' : 'n'}).`),
    errorNotice(),
    h('div', {class: 'pp-modecards'},
      h('button', {type: 'button', class: 'pp-modecard', 'data-fk': 'pp-more-yes', onclick: choose('vertiefung')}, h('strong', null, 'Ja, genauer beschreiben'), h('span', null, `${count} kurze Fragen, jede überspringbar`)),
      h('button', {type: 'button', class: 'pp-modecard', 'data-fk': 'pp-more-no', onclick: choose('fertig')}, h('strong', null, 'Nein, zur Übersicht'), h('span', null, 'Sie können später noch ergänzen'))));
}

// Formular: dieselben Fragen gruppiert nach Abschnitt und Stelle; jede Änderung wird sofort gespeichert.
function viewForm() {
  const p = plan();
  if (p?.escalated) return viewUrgent();
  // Die Rückfrage R1b steht auf der Prüfseite (O3), nicht im Formular.
  const items = p.items.filter(x => (x.tier === 'kern' || p.depth === 'vertiefung') && x.rule !== 'R1b');
  // Review PR10-9: Überschriften wie im Gespräch – „Ein paar allgemeine Gesundheitsfragen“ (R6), „Ihr Ziel“, „Ihr Termin“ (mit Erkrankungen und
  // „Bisher gemacht“ der Hauptbeschwerde); die Unfall-Torfrage mit Ort steht vor den Stellen (deren Unfalldetails folgen dann darunter).
  const FORM_GROUPS = {gesundheit: 'Ein paar allgemeine Gesundheitsfragen', termin: 'Ihr Termin', unfall: 'Unfall oder Verletzung'};
  const UNFALL_RULES = ['U1', 'U2', 'U5', 'U6', 'U7'];
  const groupKey = it => ([...TERMIN_SCREENS, 'erkrankungen'].includes(it.screen) ? 'termin' : it.field === 'concern.backSigns' ? 'gesundheit' : UNFALL_RULES.includes(it.rule) ? 'unfall'
    : it.locationId ? `loc-${it.locationId}` : it.section);
  const groups = [];
  for (const it of items) {
    const gkey = groupKey(it);
    let g = groups.find(x => x.key === gkey);
    if (!g) { g = {key: gkey, title: FORM_GROUPS[gkey] ?? (it.locationId && gkey.startsWith('loc-') ? `${it.main ? 'Hauptbeschwerde' : 'Weitere Stelle'}: ${it.locationLabel}` : PP.sectionTitle(it.section)), items: []}; groups.push(g); }
    g.items.push(it);
  }
  const unfall = groups.find(g => g.key === 'unfall');
  const firstLoc = groups.findIndex(g => g.key.startsWith('loc-'));
  if (unfall && firstLoc >= 0 && groups.indexOf(unfall) > firstLoc) { groups.splice(groups.indexOf(unfall), 1); groups.splice(firstLoc, 0, unfall); }
  // Ziel vor „Ihr Termin“, Gesundheitsfragen davor (Reihenfolge des Gesprächs).
  const alltag = groups.find(g => g.key === 'alltag');
  if (alltag) alltag.title = 'Ihr Ziel';
  const canDeepen = p.depth === 'kern' && p.kernComplete && p.vertiefung.some(x => !x.done);
  // Patientenreview P8-5: auch im Formular zuerst das Tor „Nein, heute nichts davon / Ja oder unsicher“; die Liste erst auf Wunsch.
  const urgentItem = items.find(x => x.field === 'concern.urgentSigns');
  const urgentValues = urgentItem ? valuesOf(urgentItem) : null;
  const urgentOpen = urgentValues && (R.urgentList || (urgentValues['concern.urgentSigns'] ?? []).some(x => x !== 'keine') || (urgentValues.unknown ?? []).length);
  const formItem = it => {
    if (it === urgentItem) {
      return [h('p', {class: 'pt-label', id: 'pp-form-urgent-q'}, isChildPath() ? 'Trifft heute bei Ihrem Kind eines dieser Warnzeichen zu? (nötig)' : 'Trifft heute eines dieser Warnzeichen zu? (nötig)'),
        urgentGate(it, urgentValues, {form: true}), urgentOpen ? urgentSignList(it, urgentValues, {labelledBy: 'pp-form-urgent-q'}) : null,
        (urgentValues.unknown ?? []).includes(it.field) ? notice({tone: 'info', fk: 'pp-urgent-unsure', text: `${prep()?.hints?.unsure ?? ''} Sie können hier trotzdem weitermachen.`}) : null];
    }
    return [it.tier === 'vertiefung' ? h('p', {class: 'pt-tag'}, 'freiwillig') : null, control(it, {compact: false})];
  };
  // P8-9: Sicherheitsblock auch im Formular mit einem Knopf „Nichts davon“.
  const safetyItems = items.filter(x => x.screen === 'sicherheit');
  const safetyNone = safetyItems.length && safetyItems.every(x => patchValue(valuesOf(x), x.field) === undefined) ? h('button', {type: 'button', class: 'pp-modecard', 'data-fk': 'pp-safety-none',
    onclick: () => { for (const x of safetyItems) if (SAFETY_NONE[x.field] !== undefined) R.values[x.key] = {unknown: [], states: {}, [x.field]: structuredClone(SAFETY_NONE[x.field])}; saveGroup(safetyItems, {skip: false}); render({keepScroll: true}); }},
    h('strong', null, 'Nein, nichts davon'), h('span', null, 'Keine Blutverdünnung, keine Allergien, nicht operiert, kein künstliches Gelenk oder Metall' + (safetyItems.some(x => x.field === 'concern.pregnancy') ? ', nicht schwanger.' : '.'))) : null;
  return h('div', {class: 'pt-stack', 'data-fk': 'pp-form'},
    h('div', {class: 'pp-head'}, progress(), toolbar()),
    h('h1', {tabindex: '-1'}, 'Ihre Angaben'),
    R.prefs.companion ? C.bubble({text: 'Bitte beantworten Sie die erste Frage. Alles andere ist freiwillig.', sub: 'Jede Antwort wird als Entwurf gespeichert.'}) : null,
    errorNotice(),
    ...groups.map(g => h('section', {class: 'pt-card pp-group', 'data-fk': `pp-group-${g.key}`, 'aria-label': g.title},
      h('h2', null, g.title),
      g.key === 'sicherheit' ? safetyNone : null,
      ...g.items.map(it => h('div', {class: `pp-item${it.state === 'uebersprungen' ? ' is-skipped' : ''}`, 'data-fk': `pp-item-${it.key}`, id: `item-${it.key.replace(/[^a-z0-9]/gi, '-')}`},
        ...formItem(it))))),
    canDeepen ? h('div', {class: 'pt-card', 'data-fk': 'pp-form-more'}, h('p', null, `Freiwillig: noch ${p.vertiefung.filter(x => !x.done && !x.conditional).length} Fragen zum genaueren Beschreiben (etwa ${p.time.deepMinutes} Minute${p.time.deepMinutes === 1 ? '' : 'n'}).`),
      btn({label: 'Fragen einblenden', fk: 'pp-form-deepen', onClick: async () => { await act('updatePreparation', {intakeId: R.intakeId, depth: 'vertiefung'}); render(); }})) : null,
    savedLine(),
    h('div', {class: 'pt-bar'}, btn({label: 'Weiter zur Übersicht', variant: 'primary', fk: 'pp-form-review', onClick: async () => { if (!(await flushSaves())) return; await confirmPendingMarks(); go('#/pruefen'); }})),
    null);
}

// Warnzeichen (Runde 8, O4): Handlungsempfehlung der Stufe (1 sofort | 2 heute) nach Sprechzeiten; keine weiteren Fragen, keine
// Rufnummer und kein Rückrufversprechen. Eine Hauptaktion (anrufen), dazu „Angaben an die Praxis senden“.
// R12 Prüfschleife 1 (RD1-4): Im Kasten steht die Handlung; „nicht laufend beobachtet“ und die Praxisnummer folgen ruhig unter den Knöpfen (escalationMore).
// Der Wortlaut bleibt unverändert (ärztlich freizugeben).
// R12 Prüfschleife 2 (RD1-4, RD1-8): derselbe Eskalationsblock wie auf /patient (kit.mjs escalationPanel) – Kennzeichen, Überschrift, ein Satz groß,
// die empfohlene Nummer als rote Hauptaktion, 112 daneben, übrige Zeilen darunter. Wortlaut unverändert aus prep.escalation (PP.prepEscalation).
function escalationBlock(e, {heading = 'h1', reason = 'Warnzeichen angegeben', callFk = 'pp-urgent-call', fk = 'pp-urgent-text'} = {}) {
  const panel = K.escalationPanel(e ? {unified: e} : null, {heading, reason, fallbackTitle: 'Bitte warten Sie nicht auf Ihren Termin'});
  panel.dataset.open = e?.openState ?? '';
  panel.classList.add('pp-esc-panel');
  panel.setAttribute('data-fk', fk);
  panel.querySelector('.gz-call--primary')?.setAttribute('data-fk', callFk);
  panel.querySelector('.gz-urgent-dest')?.setAttribute('data-fk', 'pp-esc-destination');
  // Die Zeile zur Praxisnummer (z. B. „in dieser Demo nicht hinterlegt“) bleibt einmal und ruhig am Ende stehen, wenn die Praxis kein Anrufziel ist.
  if (e?.phone?.text && !e.phone.href && !panel.querySelector('[data-fk="gz-test-phone"]')) panel.append(h('p', {class: 'gz-urgent-phone', 'data-fk': 'pp-esc-phone'}, e.phone.text));
  return panel;
}
function viewUrgent() {
  const i = intake();
  const e = prep()?.escalation ?? null;
  const sent = i?.submittedAt && i.status !== 'ergaenzung';
  const send = async () => {
    await act('confirmPreparation', {intakeId: R.intakeId, mode: R.prefs.mode});
    go('#/fertig');
  };
  // „Ich habe mich vertippt – zurück zur Frage“ nur vor dem Absenden: Warnzeichen (bzw. Rückfrage R1b) auf „Nein“ zurück, dann erneut fragen.
  const undo = () => {
    const patch = {};
    if ((i?.concern?.urgentSigns ?? []).some(x => x !== 'keine')) patch['concern.urgentSigns'] = ['keine'];
    if ((i?.prep?.textWarningRecheck ?? []).some(x => x !== 'keine')) patch['prep.textWarningRecheck'] = ['keine'];
    const fromRecheck = Boolean(patch['prep.textWarningRecheck']) && !patch['concern.urgentSigns'];
    R.values['C:concern.urgentSigns'] = {unknown: [], states: {}};
    delete R.values['C:prep.textWarningRecheck'];
    enqueue(() => act('updatePreparation', {intakeId: R.intakeId, patch}, {quiet: true})).then(() => { if (fromRecheck) go('#/pruefen'); else { R.current = 'C:concern.urgentSigns'; go('#/frage'); } });
  };
  // Patientenreview P8-3: Hauptaktion ist immer ein Anruf (bzw. bei Ziel Notaufnahme der Hinweisblock); ohne hinterlegte Praxisnummer
  // kein gesperrter Knopf, sondern der Bereitschaftsdienst (fallback). „Senden“ ist nur Zweitaktion.
  return h('div', {class: 'pt-stack', 'data-fk': 'pp-urgent'},
    escalationBlock(e),
    errorNotice(),
    h('div', {class: 'pp-actions pp-urgent-actions'},
      // Review M8-5: Senden an eine (möglicherweise geschlossene) Praxis ist nie die Hauptaktion.
      sent ? btn({label: 'Zur Bestätigung', fk: 'pp-urgent-done', onClick: () => go('#/fertig')})
        : btn({label: e?.send ?? PP.ESCALATION_SEND ?? 'Zusätzlich an die Praxis senden (ersetzt keinen Anruf)', fk: 'pp-urgent-send', onClick: send}),
      sent ? null : linkBtn({label: PP.ESCALATION_UNDO ?? 'Ich habe mich vertippt – zurück zur Frage', fk: 'pp-urgent-undo', onClick: undo})),
    // Review PR2-9: ohne interne Rundenkennung („KI-Festlegung R8“); die Herkunft steht nur in der Arztsicht.
    demoNoteLine('pp-urgent-origin', 'pt-note'));
}

// Prüfen: Alltagssprache, Körpermarkierungen, „Ändern“ an jeder Zeile, eine Hauptaktion „Bestätigen“.
function marksFigure() {
  const bm = S.bodymap;
  if (!bm) return null;
  const list = locations();
  const zones = list.map((l, index) => ({n: index + 1, m: AN?.markOf(l), l})).filter(z => z.m);
  const views = ['vorne', 'hinten'].filter(view => zones.some(z => z.m.view === view));
  if (!views.length) return null;
  const NS = 'http://www.w3.org/2000/svg';
  const svgEl = (tag, attrs, ...kids) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v)); n.append(...kids); return n; };
  return h('div', {class: 'pp-figures', 'data-fk': 'pp-figures'}, views.map(view => {
    const svg = svgEl('svg', {viewBox: '0 0 100 220', class: 'pp-figure', role: 'img', 'aria-label': `${view === 'vorne' ? 'Vorderansicht' : 'Rückansicht'} mit ${zones.filter(z => z.m.view === view).length} Markierung(en)`});
    svg.append(figure(view));
    // RD2-23: Eine einzelne Markierung trägt keine Ziffer (die Zeile darunter nennt die Stelle); bei mehreren ist die Ziffer lesbar groß.
    for (const z of zones.filter(x => x.m.view === view)) {
      const {cx, cy} = z.m;
      const many = list.length > 1;
      svg.append(svgEl('circle', {cx, cy, r: many ? 8 : 5.5, class: z.l.main || !many ? 'pp-mark is-main' : 'pp-mark'}));
      if (many) svg.append(svgEl('text', {x: cx, y: cy + 3.6, class: 'pp-mark-n', 'text-anchor': 'middle', 'aria-hidden': 'true'}, String(z.n)));
      else svg.append(svgEl('circle', {cx, cy, r: 9.5, class: 'pp-mark-halo', 'aria-hidden': 'true'}));
    }
    // Patientenreview P8-6: im Kinderpfad die Seite des Kindes.
    return h('figure', null, svg, h('figcaption', null, `${view === 'vorne' ? 'Vorne' : 'Hinten'} (${isChildPath() ? 'rechte Seite Ihres Kindes' : 'Ihre rechte Seite'} ist ${view === 'vorne' ? 'links' : 'rechts'} im Bild)`));
  }));
}
// Review M8-9: Gelenk neu dick und rot/warm ohne Unfall (wie prepNextSteps; Anzeige schon vor dem Senden).
// R10-Review F2-11/F2-4 (Schleife 2): auch akuter Großzeh (Fußmuster) und „dick, gerötet oder warm“ beim Kind – dieselbe Patientenzeile wie beim heißen Gelenk.
// R10-Review F3-1 (Schleife 3): dieselben Anlässe wie die Teamaufgabe „heute sichten“ (PP.todaySteps); Wortlaut Praxisfestlegung (Entwurf).
function todayNotices(i) {
  // Die Patientensicht der Hinweise trägt weder Regel noch Stelle; die Anlässe werden deshalb lokal aus denselben Angaben bestimmt (PM.flagsOf, wie der Server).
  let flags = i?.flags ?? [];
  try { if (PM.flagsOf) flags = PM.flagsOf(i, R.state?.settings?.portalRules ?? null); } catch { /* Server-Hinweise genügen */ }
  const steps = PP.todaySteps?.({...i, flags}) ?? [];
  const other = steps.filter(x => x.code !== 'zeitnah');
  return [steps.some(x => x.code === 'zeitnah') ? zeitnahNotice('pp-zeitnah', [], {again: false}) : null,
    other.length ? notice({tone: 'warn', fk: other.some(x => x.code === 'gelenk') ? 'pp-hot-joint' : 'pp-today', title: 'Bitte heute ansehen lassen',
      children: h('div', {class: 'pt-stack-sm'}, ...other.map(x => h('p', {'data-code': x.code}, x.text)), demoNoteLine())}) : null];
}
function viewReview() {
  const i = intake();
  const p = plan();
  if (p?.escalated) return viewUrgent();
  const summary = prep()?.summary ?? [];
  const edit = key => () => {
    if (R.prefs.mode === 'formular') { go('#/formular'); setTimeout(() => { const el = document.getElementById(`item-${key.replace(/[^a-z0-9]/gi, '-')}`); el?.scrollIntoView({block: 'center'}); el?.querySelector('input,textarea,button')?.focus(); }, 60); return; }
    R.current = key; R.edit = true; go('#/frage');
  };
  const recheck = p.items.find(x => x.rule === 'R1b' && !x.done) ?? null;
  let open = p.items.filter(x => !x.done && !x.optional && x.rule !== 'R1b' && (x.tier === 'kern' || p.depth === 'vertiefung'));
  let skipped = p.items.filter(x => x.state === 'uebersprungen' && !x.optional);
  const locationsDone = PP.stateOfKey(i, 'C:concern.locations') !== 'nicht_beantwortet';
  const deepCount = p.depth === 'kern' && p.kernComplete ? p.vertiefung.filter(x => !x.done && !x.conditional).length : 0;
  const confirm = async () => {
    const textItem = p.items.find(x => x.key === 'C:concern.text');
    if (textItem && R.values[textItem.key]) saveItem(textItem);
    if (!(await flushSaves())) return;
    await act('confirmPreparation', {intakeId: R.intakeId, mode: R.prefs.mode});
    C.stop();
    go('#/fertig');
  };
  // Patientenreview P8-14: Übersprungenes nur einmal (unter „Noch offen“), nicht zusätzlich im Abschnitt.
  // R10-Review PR3-3 (Schleife 3): ein leer gelassenes konkretes Ziel ist eine Antwort („kein konkretes Ziel“), kein offener Punkt auf der Prüfseite.
  const quiet = x => x.key === 'C:concern.goal';
  open = open.filter(x => !quiet(x)); skipped = skipped.filter(x => !quiet(x));
  const openKeys = new Set([...open, ...skipped].map(x => x.key));
  const sections = summary.map(sec => ({...sec, title: reviewTitle(sec.title), lines: sec.lines.filter(line => !(line.state === 'uebersprungen' && (openKeys.has(line.key) || quiet(line)))).map(line => ({...line, text: reviewText(line.text)}))}))
    .filter(sec => sec.lines.length);
  const openList = [...open, ...skipped.filter(x => !open.includes(x))];
  const word = recheckWord();
  const deepen = async () => { await act('updatePreparation', {intakeId: R.intakeId, depth: 'vertiefung'}); R.current = null; go(R.prefs.mode === 'formular' ? '#/formular' : '#/frage'); };
  return h('div', {class: 'pt-stack', 'data-fk': 'pp-review'},
    progress(null, {review: true}),
    h('h1', {tabindex: '-1'}, 'Stimmt das so?'),
    errorNotice(),
    // R1b (O3, P8-13): Warnwort im eigenen Text → kurze Rückfrage mit den passenden Zeichen, bevor bestätigt werden kann.
    recheck ? h('section', {class: 'pt-card pp-recheck', 'data-fk': 'pp-recheck', role: 'group', 'aria-labelledby': 'pp-recheck-q'},
      h('h2', {id: 'pp-recheck-q'}, word ? `Sie haben „${word}“ geschrieben. Trifft das heute zu?` : `Ihr Text klingt nach einem Warnzeichen („${prep()?.textWarning?.keyword ?? '…'}“). Trifft das heute zu?`),
      control(recheck),
      !R.recheckAll && recheckFocus(PM.optionsFor(recheck.field, intake())).length ? linkBtn({label: 'Andere Warnzeichen anzeigen', fk: 'pp-recheck-all', onClick: () => { R.recheckAll = true; render({keepFocus: '[data-fk="pp-recheck-all"]'}); }}) : null,
      btn({label: 'Antwort übernehmen', variant: 'primary', fk: 'pp-recheck-save', onClick: async () => {
        if (!patchValue(valuesOf(recheck), recheck.field)) { R.notice = 'Bitte wählen Sie ein Zeichen oder „Nein, heute nichts davon“.'; render({keepFocus: '[data-fk="pp-recheck-save"]'}); return; }
        await saveItem(recheck); render({focusTitle: true});
      }})) : null,
    R.notice && recheck ? notice({tone: 'info', role: 'alert', fk: 'pp-notice', text: R.notice}) : null,
    marksFigure(),
    ...sections.map(sec => h('section', {class: 'pt-card pp-sum', 'data-fk': `pp-sum-${sec.key}`, 'aria-label': sec.title},
      h('h2', null, sec.title),
      h('ul', {class: 'pp-sum-lines'}, sec.lines.map(line => h('li', {class: `pp-sum-line is-${line.state}`},
        h('span', null, line.text), linkBtn({label: 'Ändern', fk: `pp-edit-${line.key}`, ariaLabel: `${line.text} ändern`, onClick: edit(line.editKey)})))))),
    // R11 (P11-12): „Noch offen“ als eine ruhige, zugeklappte Zeile statt einer Liste wie ein Fehlerprotokoll.
    // RP1-20: ein Block für alles Freiwillige – offene Angaben und (falls angeboten) die weiteren kurzen Fragen als letzte Zeile.
    openList.length ? h('details', {class: 'pt-card pt-more pp-open', 'data-fk': 'pp-open', open: R.openListOpen || null, ontoggle: e => { R.openListOpen = e.target.open; }},
      h('summary', null, `Freiwillig ergänzen: ${openList.length === 1 ? '1 Angabe offen' : `${openList.length} Angaben offen`}${deepCount ? `, dazu ${deepCount} kurze Fragen` : ''}`),
      h('ul', {class: 'pp-sum-lines'}, openList.map(x => h('li', null,
        h('span', null, `${openLabel(x)}${x.locationLabel && locations().length > 1 ? ` (${x.locationLabel})` : ''}: ${x.state === 'uebersprungen' ? 'übersprungen' : 'noch nicht beantwortet'}`),
        linkBtn({label: 'Ergänzen', fk: `pp-fill-${x.key}`, onClick: edit(x.key)}))),
        deepCount ? h('li', {'data-fk': 'pp-review-more'}, h('span', null, `Noch ${deepCount} kurze Fragen zum genaueren Beschreiben (etwa ${p.time.deepMinutes} Min.)`), linkBtn({label: 'Beantworten', fk: 'pp-more-yes', onClick: deepen})) : null)) : null,
    p.items.some(x => x.key === 'C:concern.text') ? h('details', {class: 'pt-card pt-more', 'data-fk': 'pp-review-text', open: (R.values['C:concern.text'] && R.values['C:concern.text']['concern.text']) || null},
      h('summary', null, 'Eigene Worte ergänzen (freiwillig)'),
      h('div', {class: 'pt-stack-sm'}, control(p.items.find(x => x.key === 'C:concern.text')),
        btn({label: 'Ergänzung speichern', fk: 'pp-review-text-save', onClick: async () => { await saveItem(p.items.find(x => x.key === 'C:concern.text')); render({keepFocus: '[data-fk="pp-review-text-save"]'}); }}))) : null,
    // R10-Review PR3-10 (Schleife 3): freiwillige Vertiefung als ruhige Karte unter den Angaben (konkurriert nicht mit „Bestätigen und senden“).
    deepCount && !openList.length ? h('div', {class: 'pt-card pp-deep-offer', 'data-fk': 'pp-review-more'},
      // R11 (Kürze, gleicher Inhalt): kürzere Zeile.
      h('p', null, `Freiwillig: noch ${deepCount} kurze Fragen (etwa ${p.time.deepMinutes} Min.)`),
      linkBtn({label: 'Beantworten', fk: 'pp-more-yes', onClick: deepen})) : null,
    // Review PR3-1/F3-1 (Schleife 3): Hinweise „heute ansehen lassen“ einmal unten über dem Bestätigen (nicht vor den Angaben).
    ...todayNotices(i),
    !locationsDone ? notice({tone: 'warn', fk: 'pp-need-map', text: 'Bitte zeigen Sie zuerst, wo Sie Beschwerden haben (oder wählen Sie „Kann ich nicht genau zeigen“).'}) : null,
    h('div', {class: 'pt-bar'},
      btn({label: 'Zurück', fk: 'pp-review-back', onClick: () => { R.current = R.history.pop() ?? null; go(R.prefs.mode === 'formular' ? '#/formular' : '#/frage'); }}),
      btn({label: i?.status === 'ergaenzung' ? 'Änderungen bestätigen' : 'Bestätigen und senden', variant: 'primary', fk: 'pp-confirm', disabled: !locationsDone || Boolean(recheck), onClick: confirm})));
}

// R11 (P11-12): Prüfseite in ruhiger Alltagssprache – keine Beispiele („zum Beispiel …“) mitten in Komma-Listen, kein „übersprungen“ an Teilangaben,
// kleingeschriebene Nicht-Hauptwörter nach dem Doppelpunkt bzw. Komma („Schwerer: längeres Sitzen“), einheitliche Überschrift „Ihr Ziel …“. Nur Anzeige.
const LOWER_STARTS = new Set(['Die', 'Der', 'Das', 'Den', 'Dem', 'Ein', 'Eine', 'Einen', 'Es', 'Längeres', 'Langes', 'Lange', 'Morgens', 'Nachts', 'Abends', 'Wissen', 'Klären', 'Weniger', 'Eher',
  'Weiß', 'Bei', 'Beim', 'Vor', 'Nach', 'Mit', 'Ohne', 'Seit', 'In', 'Im', 'Erst', 'Gibt', 'Bleibt', 'Lässt', 'Gerötet', 'Sichtbar', 'Plötzlich', 'Nur', 'Auch', 'Mehr', 'Ganz', 'Schlecht', 'Besser', 'Ab', 'Fast', 'Immer', 'Oft', 'Manchmal', 'Schwerer', 'Leichter']);
const lowerStarts = text => text.replace(/(: |, | und )(\p{Lu}\p{Ll}+)/gu, (m, sep, word) => (LOWER_STARTS.has(word) ? `${sep}${word.toLowerCase()}` : m));
// RP1-20: „Markiert: ungefähr hier“ sagt nichts über die Stelle; eine wechselnde Stelle steht nicht zweimal in der Zeile. RD2-24: Der Abschnitt mit
// Wünschen, bisherigen Behandlungen und Schmerzmitteln heißt nach seinem Inhalt (nicht „Ihr Termin“).
const reviewText = text => lowerStarts(String(text ?? '').replace(/, zum Beispiel [^,·]+/g, '').replace(/ \(z\. ?B\.[^)]*\)/g, '').replace(/, übersprungen\b/g, '')
  .replace(/\s*·\s*Markiert: (?:ungefähr|genau) hier\.?/g, '').replace(/(Die Stelle wechselt|Nicht genauer eingrenzbar)\s*·\s*Markiert: (?:die Stelle wechselt|nicht genauer eingrenzbar)\.?/gi, '$1'));
const reviewTitle = title => (title === 'Ziel und weitere Angaben' ? 'Ihr Ziel und weitere Angaben' : title === 'Ihr Termin' ? 'Wünsche und Medikamente' : title);
// Review PR10-8: „Noch offen“ in Alltagssprache statt interner Kurzbegriffe („Muster an der Schulter“, „Zusatzfragen Rücken/Nacken“).
const PATTERN_PLACE = {'concern.kneePattern': 'am Knie', 'concern.shoulderPattern': 'an der Schulter', 'concern.hipPattern': 'an der Hüfte', 'concern.handPattern': 'an der Hand',
  'concern.elbowPattern': 'am Ellenbogen', 'concern.footPattern': 'am Fuß'};
const OPEN_LABELS = {'concern.backSigns': 'Allgemeine Gesundheitsfragen', 'concern.neckPattern': 'Hände oder Gang verändert', 'concern.backLegPattern': 'Bein oder Rücken schlimmer',
  'concern.conditionKinds': 'Erkrankungen', 'concern.injectionWhen': 'Wann die letzte Spritze war', 'concern.imagingWhen': 'Von wann die Bilder sind', 'concern.painMedKind': 'Welche Schmerzmittel',
  'concern.onset': 'Plötzlich oder schleichend', 'concern.triggers': 'Wann Sie es vor allem merken', 'concern.intensity': 'Stärke 0–10', 'concern.treatmentHelped': 'Was geholfen hat'};
const openLabel = x => (PATTERN_PLACE[x.field] ? `Typische Beschwerden ${PATTERN_PLACE[x.field]}` : OPEN_LABELS[x.field] ?? fieldsDef()[x.field]?.short ?? x.field);
// Patientenreview P8-7: Zeitstempel in deutscher Ortszeit (Europe/Berlin), nicht in UTC.
function berlinTime(iso) {
  const tz = R.state?.settings?.portal?.hours?.timezone ?? 'Europe/Berlin';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const date = d.toLocaleDateString('de-DE', {timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric'});
  const time = d.toLocaleTimeString('de-DE', {timeZone: tz, hour: '2-digit', minute: '2-digit'});
  return `${date} um ${time} Uhr`;
}
// RD2-15: Mitbringliste als ruhige Stichworte (keine Kästchen, die bedienbar aussehen; kein ganzer Satz zwischen Nomen).
const bringText = text => String(text ?? '').replace(/^Bitte bringen Sie Ihren Medikationsplan mit, falls Sie einen haben\.?$/, 'Medikationsplan, falls vorhanden').replace(/, falls vorhanden, Frühere Befunde/, ', falls vorhanden; frühere Befunde');
function viewDone() {
  const i = intake();
  const a = appointment();
  const steps = prep()?.nextSteps;
  const last = prep()?.confirmations?.at(-1);
  const urgent = i?.status === 'eskaliert';
  const ways = steps?.ways ?? [];
  const reopen = async () => { await act('reopenPreparation', {intakeId: R.intakeId}); R.history = []; R.current = null; go('#/willkommen'); };
  // R12 Prüfschleife 3 (R3-3): „Heute ansehen lassen“ steht nicht mehr als Punkt unter „Gut zu wissen“ unter der grünen Karte „vorbereitet ✓“,
  // sondern als eigener Block mit Anrufwegen darüber – und sagt, dass der Termin trotzdem bleibt. Ruhige Fassungen (calm) bleiben in der Liste.
  const todayDone = urgent ? [] : (steps?.steps ?? []).filter(x => x.today && !x.calm);
  // Runde 12 (D12-4): der Abschluss als eigener Moment – die Gelenklinie läuft einmal durch, das Häkchen zeichnet sich, die Terminkarte trägt den neuen Stand.
  // Bei einer dringenden Einstufung entfallen Häkchen und Linie; dort steht die Handlungsempfehlung zuerst.
  return h('div', {class: `pt-stack pp-done${urgent ? ' is-urgent' : ''}`, 'data-fk': 'pp-done'},
    urgent ? null : h('div', {class: 'pp-done-mark', role: 'img', 'aria-label': 'Gesendet', 'data-fk': 'pp-done-mark'},
      h('ol', {class: 'pp-steps gz-progress-line is-complete', 'aria-hidden': 'true'}, PP.PROGRESS_KEYS.map(() => h('li', {class: 'is-done'}))),
      K.gzCheck?.({draw: true}) ?? null),
    h('h1', {tabindex: '-1', class: 'pp-display'}, urgent ? 'Als dringend an die Praxis gesendet' : 'Danke. Ihre Angaben sind bei der Praxis.'),
    say(urgent ? 'Ihre Angaben sind dringend an das Team gegangen.' : 'Ihre Ärztin oder Ihr Arzt liest sie vor dem Gespräch.', last ? `Gesendet am ${stampText(last.at) || berlinTime(last.at)}${last.version > 1 ? ` (Fassung ${last.version})` : ''}.` : null, {plain: true}),
    // Runde 8 (O4): dieselbe Handlungsempfehlung wie vor dem Senden; kein Rückrufversprechen.
    urgent ? escalationBlock(prep()?.escalation, {heading: 'h2', reason: null, callFk: 'pp-done-call', fk: 'pp-done-urgent'}) : null,
    errorNotice(),
    urgent ? null : doneTodayBlock(todayDone, a),
    apptCard(a, {state: urgent ? null : 'vorbereitet'}),
    // R10-Review F3-1: Zeilen „heute ansehen lassen“ zuerst und hervorgehoben (Ton nach Lage: nach besser werdender Verletzung ruhig, PR3-1).
    // R12 Prüfschleife 1 (RD1-21, Wireframe 4.6): kurz bleiben. „Heute ansehen lassen“ zuerst und hervorgehoben; was die Überschrift schon sagt
    // (Team und Ärztin lesen die Angaben), steht nicht noch einmal als Punkt. Daten in der einen Terminschreibweise (RD1-6).
    steps ? h('section', {class: 'pp-done-sec', 'data-fk': 'pp-next-steps'}, h('h2', null, urgent ? 'So geht es weiter' : 'Gut zu wissen'),
      h('ul', {class: 'pt-list'}, steps.steps.filter(x => urgent || (!['team', 'arzt'].includes(x.code) && !todayDone.includes(x))).map(x => h('li', {'data-code': x.code, class: x.today && !x.calm ? 'pp-step-today' : null}, x.today && !x.calm ? h('strong', null, unifyDates(x.text)) : unifyDates(x.text)))),
      steps.steps.some(x => x.draft && !todayDone.includes(x)) ? demoNoteLine('pp-next-steps-note') : null) : null,
    !urgent && steps?.helpful?.length ? h('section', {class: 'pp-done-sec', 'data-fk': 'pp-helpful'}, h('h2', null, 'Bitte mitbringen'), h('ul', {class: 'pp-bring'}, steps.helpful.map(x => h('li', null, bringText(x))))) : null,
    // Hauptaktion ist der Weg zurück zum Termin; alles Weitere sind stille Wege (Wireframe 4.6). „Abmelden“ ist nie die Hauptaktion.
    h('div', {class: 'pp-actions gz-actions', 'data-fk': 'pp-ways'},
      h('a', {class: `btn ${urgent ? '' : 'btn-primary '}btn-block`, href: myAppointmentHref(), 'data-fk': 'pp-to-appointment'}, 'Zu meinem Termin'),
      h('div', {class: 'pp-quiet-links gz-quiet'},
        ways.includes('ergaenzen') ? linkBtn({label: 'Angaben ergänzen oder korrigieren', fk: 'pp-reopen', onClick: reopen}) : null,
        ways.includes('unterlagen') ? h('a', {class: 'btn-link', href: pageUrl('/patient#/anliegen/unterlagen/neu'), 'data-fk': 'pp-upload'}, 'Unterlagen senden') : null,
        ways.includes('frage') ? h('a', {class: 'btn-link', href: pageUrl('/patient#/bereich/frage'), 'data-fk': 'pp-question'}, 'Frage an die Praxis') : null,
        linkBtn({label: R.state?.patient?.guest ? 'Termin auf diesem Gerät schließen' : 'Abmelden', fk: 'pp-logout', onClick: logoutAndLeave})),
      h('p', {class: 'pt-hint'}, R.state?.patient?.guest ? 'Auf einem gemeinsam genutzten Gerät bitte schließen.' : 'Auf einem gemeinsam genutzten Gerät bitte abmelden.')));
}

// R3-3: Block „Bitte heute ansehen lassen“ auf dem Abschluss (Wortlaut der Zeilen vom Server, ärztliche Freigabe ausstehend – im Testmodus steht der
// Vermerk unter „Über diese Testversion“ und im Leitfaden, sonst hier als Zeile). Anrufwege wie beim Hinweis nach frischer Verletzung; im Testmodus wählt nichts.
function doneTodayBlock(list, a) {
  if (!list.length) return null;
  const open = ['offen', 'schliesst_bald'].includes(prep()?.openState);
  const phone = R.state?.settings?.portal?.phone ?? null;
  const when = a ? dayText(a.date) : null;
  return notice({tone: 'warn', fk: 'pp-done-today', title: 'Bitte heute ansehen lassen – nicht bis zum Termin warten',
    children: h('div', {class: 'pt-stack-sm'},
      ...list.map(x => h('p', {'data-code': x.code, 'data-fk': `pp-done-today-${x.code}`}, unifyDates(x.text))),
      when ? h('p', {'data-fk': 'pp-done-today-keep'}, `Der Termin am ${when} bleibt trotzdem gebucht.`) : null,
      h('div', {class: 'pt-inline-choices'},
        phone && open ? callBtn({label: 'Praxis anrufen', href: `tel:${String(phone).replace(/[^+0-9]/g, '')}`, fk: 'pp-done-today-practice'}) : null,
        callBtn({label: '116 117 anrufen', href: 'tel:116117', fk: 'pp-done-today-116117'})),
      list.some(x => x.draft) ? demoNoteLine('pp-done-today-note') : null)});
}

function viewPause() {
  const logout = logoutAndLeave;
  const guest = Boolean(R.state?.patient?.guest);
  // R11 (P11-1/P11-2): nach „Jetzt anrufen – den Rest später“ stehen die Anrufwege oben (Praxis in den Sprechzeiten, sonst 116 117).
  const phone = R.state?.settings?.portal?.phone ?? null;
  const open = ['offen', 'schliesst_bald'].includes(prep()?.openState);
  return h('div', {class: 'pt-stack', 'data-fk': 'pp-paused'},
    h('h1', {tabindex: '-1'}, R.pauseCall ? 'Bitte jetzt anrufen' : 'Pause'),
    R.pauseCall ? notice({tone: 'info', fk: 'pp-pause-call', text: open ? 'Rufen Sie jetzt die Praxis an. Erreichen Sie niemanden: ärztlicher Bereitschaftsdienst 116 117. Bei Lebensgefahr 112.'
      : 'In den Sprechzeiten: Praxis anrufen. Sonst: ärztlicher Bereitschaftsdienst 116 117. Bei Lebensgefahr 112.',
    children: h('div', {class: 'pt-inline-choices'}, phone && open ? callBtn({label: 'Praxis anrufen', href: `tel:${String(phone).replace(/[^+0-9]/g, '')}`, fk: 'pp-pause-call-practice', primary: true}) : null,
      callBtn({label: '116 117 anrufen', href: 'tel:116117', fk: 'pp-pause-call-116117', primary: !(phone && open)}))}) : null,
    say('Kein Problem. Ihre Angaben sind gespeichert.', `Sie können später weitermachen, auch auf einem anderen Gerät: ${guest ? 'über „Termin verwalten“ mit Ihrem Buchungscode und Geburtsdatum' : 'mit derselben Anmeldung'}. Noch nicht gesendete Angaben sieht die Praxis erst nach „Bestätigen und senden“.`),
    h('p', {class: 'pt-hint'}, 'Benutzen andere dieses Gerät? Dann melden Sie sich bitte ab. Ihre Angaben bleiben bei der Praxis gespeichert, aber nicht auf diesem Gerät sichtbar.'),
    h('div', {class: 'pt-bar'},
      btn({label: 'Abmelden', fk: 'pp-pause-logout', onClick: logout}),
      btn({label: 'Weitermachen', variant: 'primary', fk: 'pp-resume', onClick: () => { R.pauseCall = false; go(R.prefs.mode === 'formular' ? '#/formular' : '#/frage'); }})));
}

// Schutz auf gemeinsam genutzten Geräten: nach 10 Minuten ohne Eingabe werden die Angaben ausgeblendet.
// Runde 12 (T12-16): im Testmodus 30 Minuten (lautes Denken), Vorgabe aus settings.testRun.idleLockMinutes.
const idleMs = () => (PP?.idleLockMinutesOf?.(settings()) ?? 10) * 60 * 1000;
let idleTimer = null;
function armIdle() { clearTimeout(idleTimer); idleTimer = setTimeout(() => { if (R.state?.patient && !R.locked) { R.locked = true; C.stop(); render(); } }, idleMs()); }
['pointerdown', 'keydown', 'input'].forEach(type => window.addEventListener(type, () => { if (!R.locked) armIdle(); }, {passive: true}));
function viewLocked() {
  return h('div', {class: 'pt-stack', 'data-fk': 'pp-locked'},
    h('h1', {tabindex: '-1'}, 'Sind Sie noch da?'),
    h('p', null, 'Zum Schutz Ihrer Angaben haben wir sie nach längerer Pause ausgeblendet. Gespeichert ist alles.'),
    h('div', {class: 'pt-bar'},
      btn({label: 'Abmelden', fk: 'pp-locked-logout', onClick: logoutAndLeave}),
      btn({label: 'Weiter', variant: 'primary', fk: 'pp-unlock', onClick: () => { R.locked = false; armIdle(); render({focusTitle: true}); }})));
}

// ---------------------------------------------------------------- Rendern

// focus: Ziel nach einem Wechsel innerhalb der Körperkarte (kit.mjs ruft hooks.render({focus}) auf, Patientenreview P8-11).
function render({focusTitle = false, keepFocus = null, keepScroll = false, focus = null} = {}) {
  const root = main();
  if (!root) return;
  const y = window.scrollY;
  let view;
  const hash = location.hash || '#/';
  // Einstellungen der Patientensicht für die gemeinsamen Bausteine (Rufaktion, Notfallzeile: wählbar oder nicht).
  S.settings = settings() ?? S.settings ?? null;
  S.freeTextNote = testMode() ? PP?.TEST_FREETEXT_HINT ?? null : null;
  // Entwicklervermerke an Feldern des Baukastens stehen im Testmodus nicht im Lesetext (T12-12).
  S.quietNotes = testMode();
  if (R.loading) view = h('p', {role: 'status'}, 'Die Seite wird geladen …');
  else if (R.expired) view = viewExpired();
  else if (R.locked) view = viewLocked();
  else if (R.sessionEnded) view = viewSessionEnded();
  else if (R.problem) view = viewProblem();
  else if (R.state?.patient && !intake() && R.offer) view = viewOffer();
  else if (!R.state?.patient || !intake()) view = viewStart(/^#\/start\/([A-D])$/.exec(hash)?.[1] ?? R.flowKey);
  // Testmodus: vor dem ersten Schritt die Bestätigung „nur erfundene Angaben“ (nicht vor Abschluss- oder Eskalationsseiten).
  else if (needsAck() && !['#/fertig', '#/dringend', '#/pause'].includes(hash) && !plan()?.escalated) view = viewAck();
  else if (hash === '#/willkommen' || hash === '#/hinweis') view = viewWelcome();
  else if (hash === '#/frage') view = viewDialog();
  else if (hash === '#/formular') view = viewForm();
  else if (hash === '#/mehr') view = viewMore();
  else if (hash === '#/pruefen') view = viewReview();
  else if (hash === '#/fertig') view = intake().submittedAt && intake().status !== 'ergaenzung' ? viewDone() : viewReview();
  else if (hash === '#/pause') view = viewPause();
  else if (hash === '#/dringend') view = viewUrgent();
  else view = viewWelcome();
  root.replaceChildren(view);
  // Schrittwechsel: der neue Bildschirm kommt aus der Gehrichtung (Bewegungsmuster 2; bei reduzierter Bewegung ohne Verschiebung).
  if (focusTitle && view.classList) view.classList.add('pp-enter', R.dir === 'back' ? 'is-back' : 'is-forward');
  R.dir = null;
  // Die feste Notfallzeile der Seite (116 117) widerspricht keiner Eskalationsseite mit 112/Notaufnahme: dort ausgeblendet.
  const escalated = Boolean(view.matches?.('[data-fk="pp-urgent"]') || (view.matches?.('[data-fk="pp-done"]') && intake()?.status === 'eskaliert'));
  document.body.classList.toggle('pp-escalated', escalated);
  paintChrome(view);
  decorate(root);
  syncHistory(root);
  // RT2-4: „Sitzung abgelaufen/beendet“ trägt den Fokus immer auf der Überschrift – auch wenn ein späteres Neuzeichnen (fehlgeschlagene Speicherung) folgt.
  if ((R.expired || R.sessionEnded) && !keepFocus && !focus && !root.contains(document.activeElement)) root.querySelector('h1')?.focus({preventScroll: true});
  if (keepFocus) { window.scrollTo(0, y); const el = document.querySelector(keepFocus); el?.focus({preventScroll: true}); revealFocus(el); }
  else if (focus) {
    const el = document.querySelector(focus);
    if (el) { if (!el.hasAttribute('tabindex') && !/^(A|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) el.setAttribute('tabindex', '-1'); el.focus({preventScroll: true}); revealFocus(el); }
    const title = document.querySelector('[data-fk="pt-region-title"]');
    if (title && el === title) announce(`Vergrößert: ${title.textContent}. Tippen Sie auf die Stelle oder wählen Sie „Markierung mit der Tastatur setzen“.`);
  }
  else if (focusTitle) {
    // RP1-25: Ansagen des vorigen Bildschirms bleiben nicht stehen.
    const live = document.getElementById('live'); if (live && !R.expired && !R.notice) live.textContent = '';
    window.scrollTo(0, 0);
    // Patientenreview P8-12: im Gespräch auf die Frage (Sprechblase), sonst auf die Überschrift.
    (root.querySelector('[data-fk="pp-dialog"] #pp-q') ?? root.querySelector('h1'))?.focus({preventScroll: true});
  }
  else if (keepScroll) window.scrollTo(0, y);
  // R12 Prüfschleife 3 (RT2-4): Fand ein gewünschtes Fokusziel nach dem Sitzungsende nicht statt (Ziel gibt es auf der Ablaufseite nicht), landet
  // der Fokus nicht auf <body>, sondern auf der Überschrift „Ihre Sitzung ist abgelaufen“.
  if ((R.expired || R.sessionEnded) && (!document.activeElement || document.activeElement === document.body)) root.querySelector('h1')?.focus({preventScroll: true});
}

// Seitenrahmen außerhalb von <main>: Kennzeichen im Kopf, Hinweis der Testumgebung, Kopfaktion, Fuß, Seitentitel (T12-10).
function paintChrome(view) {
  const test = testMode();
  const s = settings();
  document.body.classList.toggle('is-test', test);
  // Wie auf /patient: im Testmodus trägt das Band das Kennzeichen (dauerhaft sichtbar), sonst die Marke „Testversion“ am Logo – nie beides.
  const band = document.getElementById('gz-testband');
  if (band) {
    band.hidden = !test;
    // Ein Wortlaut und eine Gestalt für beide Seiten (kit.mjs testBandNodes: schmal die Kurzform, der volle Satz bleibt im Band).
    const text = String(PP?.testNoticeOf?.(s) ?? PP?.TEST_NOTICE ?? 'Testumgebung');
    const [first, ...rest] = text.split(' – ');
    band.firstElementChild?.replaceChildren(...(K.testBandNodes?.(text) ?? [h('strong', null, first), rest.length ? ` – ${rest.join(' – ')}` : '']));
  }
  const tag = document.getElementById('gz-brand-tag');
  if (tag) tag.hidden = test;
  const off = document.getElementById('gz-offline');
  if (off) off.hidden = R.online;
  // Notfallzeile (RP1-2): im Testmodus bleiben die Nummern sichtbar, sind aber kein Anrufziel; dahinter einmal „Im Test nicht wählen“.
  const urgentBox = document.querySelector('.pt-urgent');
  if (urgentBox && s && K.urgentLine) {
    const mode = dialable() ? 'live' : 'test';
    if (urgentBox.dataset.mode !== mode) { urgentBox.dataset.mode = mode; urgentBox.replaceChildren(K.urgentLine()); }
  }
  const actions = document.getElementById('pt-head-actions');
  if (actions) {
    const inFlow = view.matches?.('[data-fk="pp-dialog"], [data-fk="pp-form"]');
    actions.replaceChildren(inFlow ? btn({label: 'Pause', fk: 'pp-pause', iconName: 'pause', onClick: pause})
      : h('a', {class: 'pt-head-link', href: intake() ? myAppointmentHref() : pageUrl('/patient'), 'data-fk': 'pp-head-link'}, intake() ? 'Mein Termin' : 'Startseite'));
  }
  const foot = document.getElementById('pt-foot');
  if (foot && s) {
    const practice = s.portal?.practice;
    foot.replaceChildren(
      h('p', null, practice?.address ? `${String(practice.name ?? 'Gelenkzentrum Jena').replace(/\s*\(Demo\)/, '')} · ${practice.address}` : 'Gelenkzentrum Jena'),
      h('p', null, 'Testversion mit erfundenen Personen. Keine echte Terminvergabe, kein Versand.'),
      h('p', null, h('a', {class: 'btn-link', href: pageUrl('/patient#/ueber'), 'data-fk': 'gz-about-link'}, 'Über diese Testversion')),
      demoResetLink(s.testRun));
  }
  const heading = view.dataset?.title ?? view.querySelector?.('h1')?.textContent ?? null;
  // R3-9: Der Seitentitel nennt die Stelle einmal – ohne den Vorspann nur für Bildschirmleser („Nacken: Nacken: …“).
  const qNode = view.matches?.('[data-fk="pp-dialog"]') ? view.querySelector('#pp-q') : null;
  const question = qNode ? [...qNode.childNodes].filter(n => !n.classList?.contains('sr-only')).map(n => n.textContent).join('').replace(/^([^:]{1,60}: )\1/, '$1') : null;
  const m = /Schritt (\d+) von (\d+)/.exec(view.querySelector?.('.pt-progress-text')?.textContent ?? '');
  document.title = PP?.prepPageTitle ? PP.prepPageTitle({heading, detail: question, step: m ? Number(m[1]) : null, total: m ? Number(m[2]) : null, test}) : 'Termin vorbereiten – Gelenkzentrum Jena';
}
// Freitextfelder (T12-3): nie automatisch ausfüllen; im Testmodus steht an jedem Feld der Hinweis, per aria-describedby verbunden.
function decorate(root) {
  const test = testMode();
  // RD2-14: „116 117“ bricht nicht zwischen den Ziffern um (Text bleibt unverändert, nur ein umbruchfreier Rahmen).
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const hits = [];
  while (walker.nextNode()) { const t = walker.currentNode; if (t.nodeValue.includes('116 117') && !t.parentElement?.closest('.pt-nowrap, textarea, input, option, title')) hits.push(t); }
  for (const t of hits) {
    const parts = t.nodeValue.split('116 117');
    const frag = document.createDocumentFragment();
    parts.forEach((part, i) => { if (i) frag.append(h('span', {class: 'pt-nowrap'}, '116 117')); if (part) frag.append(part); });
    t.replaceWith(frag);
  }
  let n = 0;
  for (const el of root.querySelectorAll('textarea, input[type="text"], input:not([type]), input[type="tel"], input[type="date"]')) {
    el.setAttribute('autocomplete', 'off');
    // Felder aus dem Baukasten tragen den Hinweis schon selbst (S.freeTextNote → gz-testnote).
    if (!test || el.type === 'date' || el.dataset.testHint || /-test\b/.test(el.getAttribute('aria-describedby') ?? '')) continue;
    // RT2-13: Tag, Monat und Jahr sind eine Angabe – der Hinweis steht einmal unter der Gruppe und hängt an der Gruppe, nicht an jedem Feld.
    const group = el.closest('.pt-birth')?.closest('fieldset') ?? null;
    if (group) {
      if (!group.dataset.testHint) { const gid = `pp-testhint-${++n}`; group.dataset.testHint = gid; group.setAttribute('aria-describedby', [group.getAttribute('aria-describedby'), gid].filter(Boolean).join(' '));
        group.after(h('p', {class: 'gz-testnote pp-testhint', id: gid, 'data-fk': 'gz-testnote'}, K.gzIcon?.('info') ?? null, h('span', null, PP.TEST_FREETEXT_HINT))); }
      el.dataset.testHint = group.dataset.testHint;
      continue;
    }
    const id = `pp-testhint-${++n}`;
    el.dataset.testHint = id;
    el.setAttribute('aria-describedby', [el.getAttribute('aria-describedby'), id].filter(Boolean).join(' '));
    el.after(h('p', {class: 'gz-testnote pp-testhint', id, 'data-fk': 'gz-testnote'}, K.gzIcon?.('info') ?? null, h('span', null, PP.TEST_FREETEXT_HINT)));
  }
}

// Sprunglink „Zum Inhalt“ (RT1-2, WCAG 2.4.1): setzt den Fokus auf den Inhalt und ändert weder Adresse noch Schritt.
document.querySelector('.skip-link')?.addEventListener('click', event => {
  event.preventDefault();
  const m = main();
  if (!m) return;
  m.focus({preventScroll: true});
  m.scrollIntoView({block: 'start'});
});
armIdle();
boot();
