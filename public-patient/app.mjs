// Patientenseite des Gelenkzentrums Jena (Testversion, nur erfundene Personen). Mobil zuerst, Hash-Routing ohne Nutzdaten in
// der URL. Gestaltung: docs/R12-DESIGN-RICHTUNG.md („Ruhige Hand“); Reisen: docs/R12-JOURNEYS.md; Vertrag: docs/API.md
// („Patientenportal“ und „Ergänzung Runde 12“). Kein Modellaufruf von dieser Seite: Wege, Hinweise und Angebote kommen aus
// lokalen Regeln des Servers. Rahmen (Kopf, Menü, Fuß), Verteiler, Startseite, „Mein Bereich“ und die Zustandsseiten stehen hier;
// Buchung, Termin, Konto und Testleitung in eigenen Modulen.
import {S, hooks, h, icon, btn, linkBtn, notice, busy, dialog, statusLine, revealFocus, counterNode, setCounter, gzIcon, gzMark, jointRule, pageHead, backLink, wayButton, rowList, apptCard, chip, emptyState, skeleton,
  urgentLine, bindSkipLink, focusMain, testBandNodes, announce} from './kit.mjs';
import {api, store, memo, net} from './api.mjs';
import {PAGE_TITLE, pageTitle, TILES, routeOf, hashOf, errorText, intakeStatus, typeWord, plainWords, germanDate, FALLBACK_FIELDS, patientWord, closedText,
  hoursText, upcomingOf, apptShort, apptState, prepState, longDay, dayWord, accountAppointments, apptOwnerTitle, firstName} from './model.mjs';
import {renderFlow, beginTile, restoreDraft, startAreaFlow, flowAlive, intakeExtras, viewChangeAppointment, draftNotice, forgetDraft} from './flow.mjs';
import {renderBooking, renderFollowUp, beginBooking, bookingAlive, clearBooking} from './booking.mjs';
import {renderAppointment, renderReschedule, renderMessages, renderResend} from './appointment.mjs';
import {renderDocs, renderWorse} from './short.mjs';
import {renderLogin, renderAccount, renderStartLink} from './account.mjs';
import {coursePersonaBox, demoResetLink} from './course.mjs';
import {pageUrl} from './paths.mjs';

const main = () => document.getElementById('main');
const today = () => S.settings?.demoDate ?? new Date().toISOString().slice(0, 10);
const testRun = () => (S.settings?.testRun?.active ? S.settings.testRun : null);
const stateOf = () => S.session?.state ?? {};
const sessionKind = () => stateOf().session?.kind ?? (S.session ? 'demo' : null);
const practiceName = () => String(S.portal?.practice?.name ?? 'Gelenkzentrum Jena').replace(/\s*\(Demo\)/, '');

// ---------------------------------------------------------------- Laden

async function loadFields() {
  try {
    const mod = await import('../src/portal.mjs');
    S.fields = mod.PORTAL_FIELDS ?? FALLBACK_FIELDS;
    S.kindFields = mod.KIND_FIELDS ?? null;
    S.portalModule = mod;
  } catch {
    // Ohne das geteilte Modul gelten die Rückfallfelder; Fragen aus extra.next bringen Text und Optionen mit.
    S.fields = FALLBACK_FIELDS;
    S.kindFields = null;
  }
  // Körperkarte (geteiltes Modul). Ohne sie bleibt die Auswahl Körperstelle/Seite als gleichwertiger Rückfall.
  try { S.bodymap = await import('../src/bodymap.mjs'); } catch { S.bodymap = null; }
}

function applySettings(state) {
  const settings = state?.settings ?? {};
  if (settings.portal) S.portal = settings.portal;
  if (settings.portalRules) S.rules = settings.portalRules;
  if (settings.ai) S.ai = settings.ai;
  S.settings = settings;
}

export async function refreshSession({quiet = false} = {}) {
  busy(true);
  try {
    const result = await api.state();
    const had = Boolean(S.session);
    applySettings(result.state);
    S.session = result.session ? {patient: result.state.patient, state: result.state} : null;
    // Nach einem Startlink bzw. neuem Testlauf (?neu=1) beginnt eine neue Person: kein Hinweis auf die beendete Sitzung der vorigen.
    if (result.state?.sessionExpired && (had || !S.loaded) && !S.freshStart) S.sessionExpired = true;
    if (S.session) S.sessionExpired = false;
    S.publicState = result.state;
    S.loadError = null;
    guardWindow(result.state, !S.loaded);
    S.loaded = true;
  } catch (error) {
    if (!quiet) S.loadError = errorText(error, 'load');
  } finally {
    busy(false);
  }
}
hooks.refresh = refreshSession;

// Schutz zwischen zwei Testpersonen: Wechselt die angemeldete Person (Startlink des Servers) oder die Nummer des Testlaufs
// (Zurücksetzen durch die Testleitung), werden beim Laden alle Entwürfe und Merker dieses Fensters verworfen.
const runSig = t => String(t?.runKey ?? t?.run ?? 0);
function guardWindow(state, booting) {
  const sig = `${runSig(state?.settings?.testRun)}|${state?.session?.ownerId ?? state?.session?.patientId ?? ''}`;
  S.runSig = sig.split('|')[0];
  const run = sig.split('|')[0];
  const known = memo.get('sig');
  if (booting && known !== null && (known.split('|')[0] !== run || (known.split('|')[1] && known.split('|')[1] !== sig.split('|')[1]))) {
    try { sessionStorage.clear(); } catch { /* ohne Speicher */ }
    S.flow = null; S.book = null;
  }
  memo.set('sig', sig);
}

// ---------------------------------------------------------------- Rahmen: Testband, Menü, Fuß

function renderShell() {
  const t = testRun();
  const band = document.getElementById('gz-testband');
  if (band) {
    band.hidden = !t;
    // Dauerhaft sichtbar im Testmodus (T12-3): „Testumgebung – bitte erfundene Daten, keine echten Gesundheitsdaten.“
    band.firstElementChild.replaceChildren(...testBandNodes(t?.notice));
  }
  // Ein Kennzeichen im sichtbaren Bereich: im Testmodus das Band, sonst die Marke „Testversion“ am Logo.
  const tag = document.getElementById('gz-brand-tag');
  if (tag) tag.hidden = Boolean(t);
  // Notfallzeile: ein Wortlaut; im Testmodus Nummern sichtbar, aber nicht wählbar (RP1-2).
  const urgent = document.querySelector('.pt-urgent');
  const mode = t && t.dialable !== true ? 'test' : 'live';
  if (urgent && urgent.dataset.mode !== mode) { urgent.dataset.mode = mode; urgent.replaceChildren(urgentLine()); }
  const head = document.getElementById('pt-head-actions');
  head.replaceChildren(h('button', {type: 'button', class: 'pt-head-link', 'data-fk': 'gz-menu', 'aria-haspopup': 'dialog', onclick: openMenu}, gzIcon('menu'), h('span', null, 'Menü')));
  const foot = document.getElementById('pt-foot');
  const p = S.portal?.practice;
  foot.replaceChildren(
    h('p', null, p ? `${practiceName()} · ${p.address}` : 'Gelenkzentrum Jena'),
    h('p', null, 'Testversion mit erfundenen Personen. Keine echte Terminvergabe, kein Versand.'),
    h('p', null, linkBtn({label: 'Über diese Testversion', fk: 'gz-about-link', onClick: () => go({view: 'about'})})),
    demoResetLink(t));
}

function openMenu() {
  let el = null;
  const to = route => () => { el.close('nav'); go(route); };
  const kindWord = {persona: 'Testkonto', demo: 'Testkonto', account: 'Konto', guest: 'Termin mit Buchungscode geöffnet'}[sessionKind()] ?? null;
  const next = S.session ? accountAppointments(stateOf(), today())[0] ?? null : null;
  el = dialog({title: 'Menü', fk: 'gz-menu-dialog',
    body: h('nav', {class: 'gz-menu', 'aria-label': 'Menü'},
      S.session ? h('p', {class: 'gz-menu-who', 'data-fk': 'gz-menu-who'}, `${S.session.patient?.name ?? 'Angemeldet'}${kindWord ? ` · ${kindWord}` : ''}`) : null,
      rowList([
        {title: 'Startseite', icon: 'home', fk: 'gz-menu-home', onClick: to({view: 'home'})},
        {title: 'Termin finden', icon: 'calendarPlus', fk: 'gz-menu-book', onClick: to({view: 'book'})},
        next ? {title: apptOwnerTitle(next), sub: apptShort(next.appointment), icon: 'calendar', fk: 'gz-menu-appt', onClick: () => { el.close('nav'); openAppointment(next); }} : S.session ? null : {title: 'Ich habe schon einen Termin', icon: 'calendar', fk: 'gz-menu-appt', onClick: to({view: 'appointment'})},
        S.session && sessionKind() !== 'guest' ? {title: 'Mein Bereich', icon: 'person', fk: 'gz-menu-area', onClick: to({view: 'area'})} : null,
        S.session ? null : {title: 'Anmelden', icon: 'key', fk: 'gz-menu-login', onClick: to({view: 'login'})},
        {title: 'Über diese Testversion', icon: 'info', fk: 'gz-menu-about', onClick: to({view: 'about'})},
        S.session ? {title: sessionKind() === 'guest' ? 'Termin auf diesem Gerät schließen' : 'Abmelden', icon: 'logout', fk: 'gz-menu-logout', onClick: () => { el.close('logout'); logout(); }} : null])),
    actions: [btn({label: 'Schließen', fk: 'gz-menu-close', onClick: () => el.close('cancel')})]});
}

// ---------------------------------------------------------------- Routing

export function go(route, {replace = false} = {}) {
  const hash = hashOf(route);
  if (location.hash === hash) { render({focusTitle: true}); return; }
  // Der vorige Eintrag wird mitgeführt, damit „Zurück“ in der App den Browserverlauf zurückgeht (Bestand B18).
  if (replace) history.replaceState({prev: history.state?.prev ?? null}, '', hash); else history.pushState({prev: location.hash || '#/'}, '', hash);
  render();
}
hooks.go = go;

const needSession = (route, view) => {
  if (S.session) return view();
  S.afterLogin = route;
  return viewNeedLogin();
};

let lastView = null;
let lastHash = null;
export function render(opts = {}) {
  renderShell();
  const route = routeOf(location.hash);
  // „Zum Inhalt“ ist keine Route (RT1-2): Adresse zurückstellen, Fokus auf den Inhalt, Ansicht bleibt stehen.
  if (route.view === 'skip') { history.replaceState(history.state, '', lastHash ?? '#/'); focusMain(); return; }
  lastHash = location.hash || '#/';
  const root = main();
  const scrollY = window.scrollY;
  const active = opts.keepFocus ? opts.keepFocus : null;
  let view;
  if (S.loadError && !S.loaded) view = viewUnreachable();
  else if (route.view === 'home') view = viewHome();
  else if (route.view === 'notfound') view = viewNotFound();
  else if (route.view === 'about') view = viewAbout();
  // Die Seite der Testleitung gehört nicht zur Kursversion.
  else if (route.view === 'testlead') view = viewNotFound();
  else if (route.view === 'startlink') view = renderStartLink(route);
  else if (route.view === 'book') view = renderBooking(route);
  else if (route.view === 'appointment') view = renderAppointment(route);
  else if (route.view === 'reschedule') view = renderReschedule(route);
  else if (route.view === 'followup') view = needSession(route, () => renderFollowUp(route));
  else if (route.view === 'messages') view = renderMessages();
  else if (route.view === 'resend') view = renderResend();
  else if (route.view === 'docs') view = renderDocs(route);
  else if (route.view === 'worse') view = renderWorse(route);
  else if (route.view === 'login') view = S.session ? (setTimeout(() => go({view: 'area'}, {replace: true}), 0), skeleton()) : renderLogin(route);
  else if (route.view === 'account') view = renderAccount();
  else if (route.view === 'area') view = needSession(route, viewArea);
  else if (route.view === 'frage') view = needSession(route, viewQuestion);
  else if (route.view === 'aendern') view = needSession(route, viewChangeAppointment);
  else if (route.view === 'begin') { begin(route.tile); return; }
  else {
    // Neu geladen: Entwurf aus diesem Fenster still wiederherstellen und oben darauf hinweisen (c.14). Mit Namen oder aus
    // einem kopierten Fenster fragt die Ansicht zuerst „Sind Sie …?“ (Bestand B12).
    const draft = flowAlive() ? null : store.load();
    if (draft) restoreDraft(draft, {silent: true});
    view = flowAlive() ? renderFlow(route) : viewHome({lost: true});
  }
  root.replaceChildren(view);
  // Seitentitel je Ansicht (WCAG 2.4.2): beginnt mit der Überschrift der Ansicht.
  document.title = route.view === 'home' ? PAGE_TITLE : pageTitle(root.querySelector('h1')?.textContent);
  const key = `${route.view}:${route.step ?? ''}:${route.id ?? ''}`;
  if (active) {
    window.scrollTo(0, scrollY);
    const el = document.querySelector(active);
    el?.focus({preventScroll: true});
    // Ohne Sprung fokussiert; liegt das Ziel außerhalb des Bildes oder unter der Leiste, mittig zeigen (A11y-Review A2).
    revealFocus(el);
  } else if (opts.focus) {
    // Gibt es das Ziel nach dem Neuaufbau nicht (z. B. Sitzung beendet, andere Ansicht), bekommt die Überschrift den Fokus (RT1-8).
    const el = document.querySelector(opts.focus) ?? root.querySelector('h1');
    el?.focus();
    revealFocus(el);
  } else if ((lastView !== null && key !== lastView) || opts.focusTitle) {
    // Beim ersten Laden kein Fokus auf die Überschrift: Skip-Link, Kopf und Notfallzeile kommen zuerst (A11y-Review B7).
    // Fokus beim Ansichtswechsel auf die Überschrift (c.4).
    window.scrollTo(0, 0);
    root.querySelector('h1')?.focus({preventScroll: true});
  } else {
    window.scrollTo(0, scrollY);
    // Neu geladen mit Rückfrage „Sind Sie …?“: Fokus auf die Frage statt auf den Seitenanfang (KI-Review P15).
    if (lastView === null) root.querySelector('[data-fk="pt-owner-gate"] h1')?.focus({preventScroll: true});
  }
  lastView = key;
}
hooks.render = render;

// Einstiege über die Wege der Startseite. „Termin“ führt in die Buchung „Termin zuerst“; die frühere zweite Vorbereitung
// (prepareVisit) gibt es nicht mehr – ein Weg: /patient/vorbereitung am Termin (J12-3).
function begin(tile) {
  if (tile === 'termin') { history.replaceState(history.state, '', '#/buchen'); beginBooking(); return; }
  // Eigene, kurze Abläufe statt des früheren Anliegenformulars (RP1-8).
  if (tile === 'unterlagen') { go({view: 'docs'}, {replace: true}); return; }
  if (tile === 'nach_behandlung') { go({view: 'worse'}, {replace: true}); return; }
  if (tile === 'vorbereiten') {
    const next = S.session ? accountAppointments(stateOf(), today())[0] ?? null : null;
    if (next) openAppointment(next, {replace: true}); else go(S.session ? {view: 'area'} : {view: 'appointment'}, {replace: true});
    return;
  }
  // Die ausführliche Beschwerdeerfassung mit Körperkarte bleibt für die Prüfungen der Praxisseite erreichbar (nicht verlinkt).
  beginTile(tile === 'erfassung' ? 'termin' : tile);
}

// ---------------------------------------------------------------- Startseite: eine Hauptaktion

function viewHome({lost = false} = {}) {
  const message = S.message; S.message = null;
  const st = stateOf();
  const kind = sessionKind();
  const entries = S.session ? accountAppointments(st, today()) : [];
  const next = entries[0] ?? null;
  const draft = store.load();
  // Auf einem gemeinsam genutzten Gerät: Entwurf nur nach „Sind Sie …?“ fortsetzen; sonst auf diesem Gerät vergessen (B12).
  const restore = draft && draft.intakeId !== undefined && !['eingereicht'].includes(draft.intake?.status) ? draftNotice(draft, {onYes: () => restoreDraft({...draft, tab: S.tab}), onNo: () => { forgetDraft(); S.flow = null; S.message = 'Das angefangene Anliegen wurde auf diesem Gerät verworfen.'; render({focus: '[data-fk="pt-message"]'}); }}) : null;
  const booking = bookingAlive() ? notice({tone: 'info', fk: 'gz-book-resume', title: 'Sie haben eine Buchung angefangen.', children: h('div', {class: 'pt-inline-choices'},
    btn({label: 'Weiter buchen', fk: 'gz-book-resume-go', onClick: () => go({view: 'book', step: 'start'})}), btn({label: 'Verwerfen', fk: 'gz-book-resume-drop', onClick: () => { clearBooking(); render({focusTitle: true}); }}))}) : null;
  // Begrüßt wird die angemeldete Person, auch wenn gerade der Bereich eines Angehörigen offen ist.
  const name = (st.persons ?? []).find(p => p.relation === 'selbst')?.name ?? S.session?.patient?.name ?? null;
  const ways = next
    ? [wayButton({primary: true, fk: 'gz-home-appt', iconName: 'calendar', title: apptOwnerTitle(next), sub: `${apptShort(next.appointment)} – ${apptActionsWord(next.appointment)}`, onClick: () => openAppointment(next)}),
       // Weitere Termine des Kontos – jeder mit dem Namen der Person (RP1-4).
       ...entries.slice(1, 3).map(e => wayButton({fk: `gz-home-appt-${e.appointment.id}`, iconName: 'calendar', title: apptOwnerTitle(e), sub: apptShort(e.appointment), onClick: () => openAppointment(e)})),
       wayButton({fk: 'pt-action-termin', iconName: 'calendarPlus', title: 'Weiteren Termin finden', sub: 'Für neue oder wiederkehrende Beschwerden', onClick: () => go({view: 'begin', tile: 'termin'})})]
    : [wayButton({primary: true, fk: 'pt-action-termin', iconName: 'calendarPlus', title: 'Termin finden', sub: 'Für Sie, Ihr Kind oder Angehörige', onClick: () => go({view: 'begin', tile: 'termin'})}),
       S.session && kind !== 'guest'
         ? wayButton({fk: 'gz-home-area', iconName: 'person', title: 'Mein Bereich', sub: 'Termine, Briefe und Nachrichten', onClick: () => go({view: 'area'})})
         : wayButton({fk: 'gz-home-have', iconName: 'calendar', title: 'Ich habe schon einen Termin', sub: 'Ansehen, vorbereiten, verschieben oder absagen', onClick: () => go({view: 'appointment'})})];
  const rows = rowList([
    {title: 'Unterlagen senden', sub: 'Zum Beispiel einen Bericht oder eine Überweisung', icon: 'upload', fk: 'pt-action-unterlagen', onClick: () => go({view: 'docs'})},
    {title: 'Frage an die Praxis', sub: 'Zu Terminen, Unterlagen oder Abläufen', icon: 'chat', fk: 'pt-action-rueckfrage', onClick: () => go(S.session ? {view: 'frage'} : {view: 'begin', tile: 'rueckfrage'})},
    {title: 'Nach einer Behandlung geht es mir schlechter', sub: 'Ein Arzt sieht sich das an', icon: 'pulse', fk: 'pt-action-nach_behandlung', onClick: () => go({view: 'worse'})},
    S.session ? (next && kind !== 'guest' ? {title: 'Mein Bereich', sub: 'Termine, Briefe und Nachrichten', icon: 'person', fk: 'gz-home-area', onClick: () => go({view: 'area'})} : null)
      : {title: 'Anmelden', sub: 'Mit Konto oder Testkonto', icon: 'key', fk: 'gz-home-login', onClick: () => go({view: 'login'})}], {label: 'Weitere Anliegen'});
  return h('div', {class: 'gz-home gz-layout', 'data-fk': 'pt-home'},
    h('div', {class: 'gz-hero'}, gzMark('joint', {className: 'gz-hero-mark'}),
      h('h1', {tabindex: '-1', class: 'gz-display'}, name ? `Guten Tag, ${name}.` : 'Guten Tag.', h('br'), 'Wie können wir Ihnen helfen?')),
    h('div', {class: 'gz-home-main'},
      statusLine(message),
      lost ? notice({tone: 'warn', fk: 'gz-lost', title: 'Diese Seite ist nicht mehr offen.', text: 'Bitte wählen Sie unten aus, was Sie tun möchten. Bereits gesendete Anliegen bleiben bei der Praxis.'}) : null,
      S.loadError ? notice({tone: 'warn', title: 'Einige Angaben konnten nicht geladen werden.', text: S.loadError, children: h('div', null, btn({label: 'Erneut versuchen', fk: 'gz-retry', onClick: retry}))}) : null,
      S.sessionExpired && !S.session ? expiredNotice() : null,
      restore, booking,
      // Kursversion: Testperson mit einem Klick (nur ohne Anmeldung), daneben der Weg als Gast.
      S.session ? null : coursePersonaBox(testRun(), {onGuest: () => go({view: 'begin', tile: 'termin'})}),
      h('nav', {class: 'gz-ways', 'aria-label': 'Die wichtigsten Wege'}, ...ways),
      jointRule({onBg: true}),
      h('section', {class: 'pt-section', 'aria-labelledby': 'gz-more-h'}, h('h2', {id: 'gz-more-h'}, 'Außerdem'), rows)),
    // Adresse und Sprechzeiten: mobil am Ende, ab 1024 px links unter der Begrüßung (RD1-10).
    h('div', {class: 'gz-home-info'}, infoSection()));
}

// Was am Termin wirklich geht, in Worten (RP1-14): aus appointments[].actions des Servers; ohne die Angabe der bisherige Satz.
function apptActionsWord(a) {
  const x = a?.actions;
  if (!x || typeof x !== 'object') return 'ansehen, vorbereiten, verschieben';
  return ['ansehen', x.prepare ? 'vorbereiten' : null, x.cancelDirect || x.rescheduleDirect ? 'verschieben oder absagen' : x.requestChange ? 'Änderung anfragen' : null].filter(Boolean).join(', ');
}
// Termin einer Person des Kontos öffnen: Gehört er nicht zur gerade offenen Person, wird ihr Bereich zuerst geöffnet.
async function openAppointment(entry, opts = {}) {
  const id = entry?.appointment?.id;
  if (!id) return;
  const active = stateOf().activePersonId ?? S.session?.patient?.id ?? null;
  if (entry.person?.id && active && entry.person.id !== active) {
    busy(true);
    try { await api.action('switchPerson', {patientId: entry.person.id}); await refreshSession({quiet: true}); }
    catch (error) { S.areaError = errorText(error); busy(false); go({view: 'area'}); return; }
    busy(false);
  }
  go({view: 'appointment', id}, opts);
}
hooks.openAppointment = openAppointment;

function infoSection() {
  const p = S.portal?.practice;
  const rules = S.rules;
  const t = testRun();
  const types = (S.settings?.appointmentTypes ?? []).filter(x => x?.id && ['initial', 'followup', 'findings', 'video'].includes(x.id));
  const docs = (rules?.paths ?? []).filter(x => x.requiredDocuments?.length);
  const hours = hoursText(S.portal?.hours);
  const line = (name, ...children) => h('p', {class: 'gz-info-line'}, gzIcon(name), h('span', null, ...children));
  return h('section', {class: 'pt-section gz-info', 'data-fk': 'pt-info', 'aria-labelledby': 'info-h'},
    h('h2', {id: 'info-h'}, 'So erreichen Sie uns'),
    h('div', {class: 'gz-info-lines'},
      line('pin', h('strong', null, practiceName()), h('br'), p?.address ?? 'Jena'),
      line('clock', hours ? `Sprechzeiten: ${hours}` : 'Sprechzeiten: bitte in der Praxis erfragen'),
      line('phone', t?.phone ? `Telefon: ${t.phone} (${t.phoneNote ?? 'Testnummer – bitte nicht anrufen'})` : 'Telefon: in dieser Testversion nicht hinterlegt')),
    types.length ? h('details', {class: 'pt-details'}, h('summary', null, 'Welche Termine gibt es?'),
      h('ul', {class: 'pt-list'}, ...types.map(x => h('li', null, `${x.label ?? typeWord(x.id)}${x.duration ? ` · etwa ${x.duration} Minuten` : ''}`))),
      h('p', {class: 'pt-muted'}, 'Welche Termine Sie hier direkt buchen können, hängt von Ihrer Versicherung ab.')) : null,
    docs.length ? h('details', {class: 'pt-details'}, h('summary', null, 'Was bringe ich mit?'),
      h('ul', {class: 'pt-list'}, ...docs.map(x => h('li', null, `${x.label}: ${x.requiredDocuments.map(plainWords).join(', ')}`)))) : null);
}

// ---------------------------------------------------------------- Zustandsseiten: nicht gefunden, nicht erreichbar, Sitzung beendet, Erklärseite

const viewNotFound = () => emptyState({heading: 'h1', mark: 'broken', fk: 'gz-notfound', title: 'Diese Seite gibt es nicht.', text: 'Vielleicht ist der Link unvollständig. Von der Startseite kommen Sie überall hin.',
  action: btn({label: 'Zur Startseite', variant: 'primary', fk: 'gz-notfound-home', onClick: () => go({view: 'home'})})});

async function retry() {
  await refreshSession();
  render({focusTitle: true});
}
const viewUnreachable = () => emptyState({heading: 'h1', mark: 'broken', fk: 'gz-unreachable', title: 'Die Seite ist gerade nicht erreichbar.', text: 'Es ist nichts verloren gegangen. Bitte versuchen Sie es gleich noch einmal. Bei Lebensgefahr: 112.',
  action: btn({label: 'Erneut versuchen', variant: 'primary', fk: 'gz-retry', onClick: retry})});

const expiredNotice = () => notice({tone: 'info', fk: 'gz-expired', role: 'status', title: 'Ihre Sitzung ist beendet.', text: 'Längere Zeit ist nichts geschehen. Ihre Eingaben auf dieser Seite sind noch da.',
  children: h('div', null, btn({label: 'Wieder anmelden', fk: 'gz-relogin', onClick: () => { S.afterLogin ??= routeOf(location.hash); go({view: 'login'}); }}))});

function viewNeedLogin() {
  return h('div', {class: 'pt-stack', 'data-fk': 'pt-area-locked'},
    pageHead({title: 'Bitte melden Sie sich an', lead: 'Hier sehen angemeldete Patientinnen und Patienten eigene Termine, Briefe und Anliegen. Ohne Anmeldung zeigen wir keine Daten.'}),
    S.sessionExpired ? expiredNotice() : null,
    h('div', {class: 'gz-actions'},
      btn({label: 'Anmelden', variant: 'primary', fk: 'gz-need-login', onClick: () => go({view: 'login'})}),
      h('p', {class: 'gz-quiet'}, linkBtn({label: 'Termin mit Buchungscode öffnen', fk: 'gz-need-code', onClick: () => go({view: 'appointment'})}), linkBtn({label: 'Zur Startseite', onClick: () => go({view: 'home'})}))));
}

function viewAbout() {
  const p = S.portal?.practice;
  const privacy = S.settings?.privacy ?? S.settings?.testRun?.privacy ?? null;
  return h('div', {class: 'pt-stack', 'data-fk': 'gz-about'},
    backLink({label: 'Zur Startseite', onClick: () => go({view: 'home'})}),
    pageHead({title: 'Über diese Testversion', lead: 'Diese Seite ist ein Entwurf. Wir prüfen, ob sie für Patientinnen und Patienten gut verständlich ist.'}),
    h('section', {class: 'gz-card'}, h('h2', null, 'Was Sie wissen sollten'), h('ul', {class: 'pt-list'},
      h('li', null, 'Alle Personen und Termine sind erfunden. Es wird kein echter Termin vergeben.'),
      h('li', null, 'Bitte geben Sie nur erfundene Angaben ein – keinen echten Namen und nichts über Ihre eigene Gesundheit.'),
      h('li', null, 'Es wird nichts versendet. E-Mails und SMS sehen Sie nur als Vorschau auf der Seite.'),
      h('li', null, 'Die Anmeldung ist nachgestellt. Es gibt kein Passwort.'),
      h('li', null, 'Ihre Eingaben werden von keiner KI gelesen und nicht an Dritte weitergegeben.'))),
    h('section', {class: 'gz-card'}, h('h2', null, 'Was noch geprüft wird'), h('ul', {class: 'pt-list'},
      h('li', null, 'Notfallzeile, Warnzeichen und die Hinweise bei Warnzeichen sind Entwürfe. Vor einem Betrieb mit Patientinnen und Patienten gibt eine Ärztin oder ein Arzt sie frei.'),
      h('li', null, `Adresse${p?.address ? ` (${p.address})` : ''} und Sprechzeiten stammen aus öffentlichen Angaben der Praxis und sind hier nicht bestätigt.`),
      h('li', null, 'Eine Telefonnummer der Praxis ist nicht hinterlegt. Im Testbetrieb steht eine Testnummer, die Sie nicht anrufen.'),
      h('li', null, 'Diese Seite ersetzt kein Gespräch mit der Ärztin oder dem Arzt und wird nicht laufend gelesen.'))),
    privacy?.text ? h('section', {class: 'gz-card'}, h('h2', null, privacy.title ?? 'Was passiert mit meinen Angaben?'), h('p', null, privacy.text)) : null,
    h('p', null, 'Bei Lebensgefahr rufen Sie die 112. Wenn die Praxis geschlossen ist, hilft der ärztliche Bereitschaftsdienst unter 116 117.'));
}

// ---------------------------------------------------------------- Abmelden

async function logout({stay = false} = {}) {
  busy(true);
  try { await api.logout(); } catch { /* Sitzung wird lokal trotzdem verworfen */ } finally { busy(false); }
  store.clear();
  try { sessionStorage.clear(); } catch { /* ohne Speicher */ }
  S.session = null; S.flow = null; S.book = null;
  if (stay) { await refreshSession({quiet: true}); return; }
  // Neu laden, damit keine Daten im Speicher oder in der Ansicht bleiben (c.13).
  location.replace(`${location.pathname.replace(/\/start\/.*$/, '')}#/`);
  location.reload();
}
hooks.logout = logout;

// ---------------------------------------------------------------- Mein Bereich

// Tolerantes Lesen der Patientenprojektion (GET /api/patient/state).
export function areaData(state) {
  const list = key => (Array.isArray(state?.[key]) ? state[key] : []);
  return {
    patient: state?.patient ?? {},
    appointments: list('appointments'),
    followUps: list('followUps'),
    letters: list('letters'),
    agreements: list('agreements'),
    needed: list('documentsNeeded'),
    intakes: list('intakes').filter(i => i.status !== 'abgebrochen'),
    requests: list('requests'),
    persons: list('persons'),
    messages: list('messages')
  };
}

async function switchPerson(id) {
  busy(true);
  try { await api.action('switchPerson', {patientId: id}); await refreshSession({quiet: true}); S.areaError = null; }
  catch (error) { S.areaError = errorText(error); }
  finally { busy(false); render({focus: S.areaError ? '[data-fk="pt-area-error"]' : `[data-fk="gz-person-${id}"]`}); }
}

function viewArea() {
  const message = S.message; S.message = null;
  const error = S.areaError; S.areaError = null;
  const st = stateOf();
  const d = areaData(st);
  const kind = sessionKind();
  const upcoming = upcomingOf(d.appointments, today());
  const entries = accountAppointments(st, today());
  const past = d.appointments.filter(a => !upcoming.includes(a)).sort((a, b) => `${b.date}${b.start}`.localeCompare(`${a.date}${a.start}`));
  const asked = d.intakes.filter(i => i.status === 'rueckfrage');
  const openFollow = d.followUps.filter(f => f.open ?? ['offen', 'wartet-auf-patient', 'kein-termin'].includes(f.status));
  const followAsked = new Set(d.intakes.filter(i => i.kind === 'folgetermin' && !['abgebrochen', 'erledigt', 'gebucht'].includes(i.status)).map(i => i.followUpId));
  // Die Vorbereitung gehört an die Terminkarte, gebuchte Buchungsvorgänge an den Termin – nicht in die Anliegenliste (J12-18).
  const changeAsked = new Set(d.intakes.filter(i => i.kind === 'termin_aendern' && !['abgebrochen', 'erledigt'].includes(i.status)).map(i => i.relatedAppointmentId).filter(Boolean));
  const concerns = d.intakes.filter(i => !['voranamnese', 'vorbereiten', 'termin_aendern'].includes(i.kind) && !(i.status === 'gebucht' && i.mode === 'termin_zuerst') && !(i.kind === 'folgetermin' && i.status === 'gebucht'));
  const persons = d.persons.length > 1 ? d.persons : [];
  const activeOther = persons.find(p => p.active && p.relation !== 'selbst') ?? null;
  const section = (fk, title, ...children) => h('section', {class: 'pt-area-section', 'data-fk': fk, 'aria-labelledby': `${fk}-h`}, h('h2', {id: `${fk}-h`}, title), ...children);
  const empty = text => h('p', {class: 'pt-hint'}, text);
  // Genau eine Hauptaktion: Rückfrage beantworten, sonst nächsten Termin öffnen, sonst Folgetermin aussuchen, sonst Termin finden.
  const followFree = openFollow.find(f => !followAsked.has(f.id)) ?? null;
  const main = asked.length ? 'asked' : entries.length ? 'appt' : followFree ? 'follow' : 'book';
  // Terminkarte mit Stand der Vorbereitung und der nächsten sinnvollen Aktion (RD1-28); bei Angehörigen immer mit Namen (RP1-4).
  const apptBlock = (e, i) => {
    const a = e.appointment;
    const ps = prepState(a.prep);
    const first = i === 0;
    const mine = !e.person?.id || e.person.id === (st.activePersonId ?? d.patient.id);
    const canPrep = mine && a.prep && (a.prep.canStart || ['begonnen', 'wird_ergaenzt'].includes(a.prep.status)) && ps.primary;
    const primary = first && main === 'appt';
    const open = btn({label: first ? 'Termin öffnen' : 'Öffnen', variant: primary && !canPrep ? 'primary' : 'secondary', fk: `gz-appt-open-${a.id}`, ariaLabel: `${apptOwnerTitle(e)} am ${longDay(a.date)} öffnen`, onClick: () => openAppointment(e)});
    const prep = canPrep ? h('a', {class: `btn ${primary ? 'btn-primary' : 'btn-secondary'}`, href: pageUrl(a.prep.link ?? `/patient/vorbereitung#/termin/${a.id}`), 'data-fk': `gz-appt-prepare-${a.id}`}, a.prep.status === 'begonnen' ? 'Vorbereitung fortsetzen' : 'Termin vorbereiten') : null;
    return h('li', {'data-fk': `pt-appt-${a.id}`}, apptCard(a, {today: today(), heading: 'h3', place: a.address ?? null, personName: e.own && persons.length < 2 ? null : e.own ? 'Sie' : e.person?.name ?? null,
      // R3-8: Ein offener Änderungswunsch steht an der Terminkarte (der Termin bleibt gebucht, bis das Team ihn ändert).
      note: (() => { const prepChip = a.prep ? chip(ps.word, {tone: a.prep.status === 'gesendet' ? 'ok' : a.prep.status && a.prep.status !== 'keine' ? 'info' : 'wait', iconName: a.prep.status === 'gesendet' ? 'check' : 'pen', fk: `gz-appt-prep-${a.id}`}) : null;
        const wish = changeAsked.has(a.id) ? chip('Änderung angefragt', {tone: 'wait', iconName: 'clock', fk: `gz-appt-change-${a.id}`}) : null;
        return prepChip && wish ? h('span', {class: 'pt-inline-choices'}, prepChip, wish) : prepChip ?? wish; })(),
      actions: [prep, open]}));
  };
  const pastItem = a => {
    const state = apptState(a, today());
    return h('li', {class: 'pt-item', 'data-fk': `pt-appt-${a.id}`}, h('div', {class: 'pt-item-head'}, h('strong', {class: 'gz-num'}, apptShort(a)), chip(state.word, {tone: state.tone, iconName: state.icon})),
      h('p', null, `${a.typeLabel ?? typeWord(a.type)}${a.durationMinutes ? ` · etwa ${a.durationMinutes} Minuten` : ''}`));
  };
  return h('div', {class: 'pt-stack', 'data-fk': 'pt-area'},
    pageHead({title: activeOther ? `Bereich von ${activeOther.name}` : 'Mein Bereich', lead: d.patient.name && !activeOther ? `Guten Tag, ${d.patient.name}.` : null}),
    statusLine(message),
    error ? notice({tone: 'warn', role: 'alert', fk: 'pt-area-error', focusable: true, title: 'Das hat nicht geklappt.', text: error}) : null,
    persons.length ? h('div', {class: 'pt-stack-sm', role: 'group', 'aria-label': 'Für wen möchten Sie etwas ansehen?', 'data-fk': 'gz-persons'}, h('p', {class: 'pt-label pt-label--small'}, 'Briefe, Anliegen und Angaben von'),
      h('div', {class: 'gz-persons'}, ...persons.map(p => btn({label: `${p.name}${p.relation === 'selbst' ? ' (Sie)' : p.relation === 'kind' ? ' (Ihr Kind)' : ''}`, fk: `gz-person-${p.id}`, pressed: Boolean(p.active), onClick: () => (p.active ? null : switchPerson(p.id))})))) : null,
    asked.length ? notice({tone: 'warn', fk: 'pt-area-next', title: 'Die Praxis hat eine Rückfrage.', text: `Zu Ihrem Anliegen vom ${dateWord(asked[0].submittedAt ?? asked[0].createdAt ?? '')}.`,
      children: h('div', null, btn({label: 'Rückfrage beantworten', variant: 'primary', fk: 'pt-area-next-action', onClick: () => startAreaFlow('rueckfrage', {intake: asked[0]})}))}) : null,
    section('pt-area-termine', persons.length ? 'Termine in Ihrem Konto' : 'Ihre Termine',
      entries.length ? h('ul', {class: 'pt-stack'}, ...entries.map(apptBlock))
        : emptyState({heading: 'h3', mark: 'calendar', fk: 'gz-area-empty', title: 'Kein kommender Termin.', text: followFree ? 'Unten steht eine Empfehlung der Praxis.' : 'Einen Termin finden Sie in zwei Minuten.',
          action: btn({label: 'Termin finden', variant: main === 'book' ? 'primary' : 'secondary', fk: 'gz-area-book', onClick: () => go({view: 'begin', tile: 'termin'})})}),
      past.length ? h('details', {class: 'pt-details', 'data-fk': 'pt-area-past'}, h('summary', null, `${past.some(a => a.status === 'cancelled' && a.date >= today()) ? 'Frühere und abgesagte Termine' : 'Frühere Termine'} (${past.length})`), h('ul', {class: 'pt-stack-sm'}, ...past.map(pastItem))) : null),
    openFollow.length ? section('pt-area-folgetermin', 'Die Praxis möchte Sie wiedersehen',
      h('ul', {class: 'pt-stack-sm'}, ...openFollow.map(f => h('li', {class: 'gz-card', 'data-fk': `pt-followup-item-${f.id}`},
        h('h3', null, f.typeLabel ?? typeWord(f.typeId)), windowText(f.window) ? h('p', null, windowText(f.window)) : null,
        followAsked.has(f.id) ? h('p', null, chip('angefragt', {tone: 'wait', iconName: 'clock'}), ' Ihr Terminwunsch ist bei der Praxis. Sie können auch selbst einen Termin aussuchen.') : null,
        h('div', null, btn({label: 'Termin aussuchen', variant: main === 'follow' && f === followFree ? 'primary' : 'secondary', fk: `pt-followup-${f.id}`, onClick: () => go({view: 'followup', id: f.id})})))))) : null,
    h('section', {class: 'pt-area-section', 'aria-labelledby': 'gz-area-more-h'}, h('h2', {id: 'gz-area-more-h'}, 'Etwas erledigen'), rowList([
      {title: 'Frage an die Praxis', sub: 'Zu Terminen, Unterlagen oder Abläufen', icon: 'chat', fk: 'pt-area-action-frage', onClick: () => go({view: 'frage'})},
      {title: 'Nach einer Behandlung geht es mir schlechter', sub: 'Eine Ärztin oder ein Arzt sieht sich das an', icon: 'pulse', fk: 'pt-area-action-veraendert', onClick: () => go({view: 'worse'})},
      {title: 'Unterlagen senden', sub: 'Zum Beispiel einen Bericht', icon: 'upload', fk: 'pt-area-action-unterlagen', onClick: () => go({view: 'docs'})},
      {title: 'Nachrichten der Praxis', sub: d.messages.length ? `${d.messages.length} als Vorschau – nichts wurde versendet` : 'Noch keine', icon: 'mail', fk: 'gz-area-messages', onClick: () => go({view: 'messages'})},
      entries.length ? {title: 'Weiteren Termin finden', icon: 'calendarPlus', fk: 'gz-area-book', onClick: () => go({view: 'begin', tile: 'termin'})} : null])),
    concerns.length ? section('pt-area-anliegen', 'Ihre Anliegen', h('ul', {class: 'pt-stack-sm'}, ...concerns.map(i => intakeItem(i)))) : null,
    d.needed.length ? section('pt-area-unterlagen', 'Unterlagen, die wir noch brauchen',
      h('ul', {class: 'pt-list'}, ...d.needed.map(x => { const t = plainWords(typeof x === 'string' ? x : x.text ?? x.label ?? ''); return h('li', null, /Versichertenkarte/.test(t) ? `${t} – bringen Sie mit` : t); }))) : null,
    // Als Abschnitt mit h2, damit die h3 darin eine Überschrift darüber haben (A11y-Review C4).
    h('section', {class: 'pt-area-section', 'aria-labelledby': 'pt-area-briefe-h'}, h('h2', {id: 'pt-area-briefe-h'}, 'Briefe und Vereinbarungen'),
    // Ohne Inhalt kein Aufklapper, der nichts öffnet (RD2-20).
    d.letters.length + d.agreements.length === 0 ? h('p', {class: 'pt-hint', 'data-fk': 'pt-area-briefe'}, 'Noch keine Briefe oder Vereinbarungen. Sie erscheinen hier, sobald die Ärztin oder der Arzt sie freigegeben hat.') :
    h('details', {class: 'pt-details', 'data-fk': 'pt-area-briefe'}, h('summary', null, `Anzeigen (${d.letters.length + d.agreements.length})`),
      h('div', {class: 'pt-stack-sm'},
        d.letters.length ? h('ul', {class: 'pt-stack-sm'}, ...d.letters.map(l => h('li', {class: 'pt-item', 'data-fk': `pt-letter-${l.id}`},
          h('div', {class: 'pt-item-head'}, h('strong', null, `Brief der Praxis${l.date ? ` zum Termin vom ${dateWord(l.date)}` : ''}`), h('span', {class: 'pt-hint'}, l.approvedAt ? `freigegeben am ${dateWord(l.approvedAt)}` : 'freigegeben')),
          h('details', {class: 'pt-details'}, h('summary', null, 'Lesen'), h('div', {class: 'pt-stack-sm'}, ...(l.sections ?? []).filter(x => x.text).map(x => h('div', null, x.title ? h('h3', null, x.title) : null, h('p', {class: 'pt-letter'}, x.text)))))))) : empty('Noch kein Brief freigegeben. Briefe erscheinen hier, sobald der Arzt sie freigegeben hat.'),
        h('div', {class: 'pt-item', 'data-fk': 'pt-agreements'}, h('h3', null, 'Vereinbarte nächste Schritte'),
          d.agreements.length ? h('ul', {class: 'pt-stack-sm'}, ...d.agreements.map(x => h('li', null, h('p', {class: 'pt-hint'}, `Termin vom ${dateWord(x.date)}${x.approvedAt ? ` · freigegeben am ${dateWord(x.approvedAt)}` : ''}`), h('p', {class: 'pt-letter'}, x.text))))
            : empty('Noch keine Vereinbarung freigegeben.'))))),
    h('details', {class: 'pt-details', 'data-fk': 'pt-area-person'}, h('summary', null, activeOther ? 'Angaben zur Person' : 'Ihre Angaben'),
      h('dl', {class: 'pt-dl'}, h('div', null, h('dt', null, 'Name'), h('dd', null, d.patient.name ?? '–')),
        h('div', null, h('dt', null, 'Geburtsdatum'), h('dd', null, dateWord(d.patient.birthDate) || '–')),
        d.patient.guest ? null : h('div', null, h('dt', null, 'Versicherung laut Akte'), h('dd', null, insuranceWord(d.patient.insurance))),
        st.account?.email ? h('div', null, h('dt', null, 'Konto'), h('dd', null, st.account.email)) : null),
      linkBtn({label: 'Stimmt etwas nicht? Schreiben Sie uns', fk: 'pt-person-wrong', onClick: () => { S.questionDraft = {topic: 'sonstiges', text: '', error: null, sent: null}; go({view: 'frage'}); }})),
    kind === 'guest' && !st.account ? h('p', null, linkBtn({label: 'Konto anlegen – freiwillig', fk: 'gz-area-account', onClick: () => go({view: 'account'})})) : null,
    h('div', null, btn({label: kind === 'guest' ? 'Fertig – auf diesem Gerät schließen' : 'Abmelden', fk: 'pt-logout-area', onClick: () => logout()})),
    h('p', {class: 'pt-hint'}, 'Auf einem gemeinsam genutzten Gerät melden Sie sich bitte ab, wenn Sie fertig sind.'));
}

// Frage an die Praxis als eigener Bildschirm (PB12).
function viewQuestion() {
  if (S.questionDraft?.sent === 'ok') return viewQuestionSent();
  return h('div', {class: 'pt-stack', 'data-fk': 'pt-question'},
    backLink({label: 'Zurück zu Mein Bereich', fk: 'pt-question-back', onClick: () => { S.questionDraft = null; go({view: 'area'}); }}),
    pageHead({title: 'Frage an die Praxis'}),
    questionForm());
}
// Frage gesendet (RD2-9): eine eigene, ruhige Seite wie bei den Unterlagen – kein leeres Formular, das zum Doppelsenden einlädt.
function viewQuestionSent() {
  const back = () => { S.questionDraft = null; go({view: 'area'}); };
  return h('div', {class: 'pt-stack', 'data-fk': 'pt-question-result'},
    emptyState({mark: 'sheet', heading: 'h1', fk: 'gz-question-done', title: 'Ihre Frage ist bei der Praxis.', text: 'Das Team antwortet auf dieser Seite unter „Mein Bereich“.'}),
    h('section', {class: 'pt-section'}, h('h2', null, 'Muss ich noch etwas tun?'), h('p', null, 'Nein, im Moment nicht.')),
    h('div', {class: 'gz-actions'}, btn({label: 'Zu „Mein Bereich“', variant: 'primary', fk: 'gz-question-home', onClick: back}),
      linkBtn({label: 'Weitere Frage stellen', fk: 'gz-question-more', onClick: () => { S.questionDraft = null; render({focusTitle: true}); }})));
}

export const insuranceWord = value => ({GKV: 'Gesetzlich versichert', gkv: 'Gesetzlich versichert', PKV: 'Privat versichert', pkv: 'Privat versichert', selbstzahler: 'Ich zahle selbst', unklar: 'noch unklar'}[value] ?? (value || '–'));

export function statusWord(word, symbol = 'clock', small = false) {
  const alert = /dringend|Rückfrage/.test(word);
  return h('span', {class: `pt-status-word${alert ? ' pt-status-word--alert' : ''}${small ? ' pt-status-word--small' : ''}`, 'data-fk': 'pt-status-word'}, icon(symbol, {size: small ? 16 : 22}), h('span', null, word));
}

function intakeItem(i) {
  const st = intakeStatus(i, {bring: i.path?.requiredDocuments ?? []});
  const word = closedText(i) ?? (i.statusWord ? patientWord(i.statusWord) : st.word);
  const asked = (i.question?.items ?? (i.missing ?? []).filter(m => m.kind === 'rueckfrage').map(m => m.label)).filter(Boolean);
  const date = i.submittedAt ?? i.createdAt ?? '';
  return h('li', {class: 'pt-item', id: `intake-${i.id}`, 'data-fk': `pt-intake-${i.id}`},
    h('div', {class: 'pt-item-head'}, h('strong', null, `${i.kindLabel ?? kindWord(i.kind)}${date ? ` vom ${dateWord(date)}` : ''}`), statusWord(word, st.symbol, true)),
    h('p', null, h('strong', null, 'Muss ich noch etwas tun? '), i.todo ?? st.todo),
    ...intakeExtras(i),
    i.status === 'rueckfrage' ? h('div', {class: 'pt-stack-sm', 'data-fk': 'pt-missing'}, h('p', null, h('strong', null, 'Was fehlt noch: '), asked.join(', ') || 'siehe Nachricht der Praxis'),
      btn({label: 'Fehlendes nachreichen', fk: `pt-answer-${i.id}`, onClick: () => startAreaFlow('rueckfrage', {intake: i})})) : null);
}
function windowText(w) {
  if (!w) return '';
  if (w.label) return w.label;
  if (w.from && w.to) return `Empfohlener Zeitraum: ${longDay(w.from).split(', ')[1]} bis ${longDay(w.to).split(', ')[1]}`;
  return '';
}
// Ein Datum im Lesetext: „1. Dezember 2026“ in Praxiszeit (RD1-6).
const dateWord = iso => dayWord(iso, {year: true});
const kindWord = kind => TILES.find(t => t.kind === kind)?.title ?? ({folgetermin: 'Terminwunsch', termin_aendern: 'Termin ändern', neu: 'Termin wegen Beschwerden', termin: 'Termin wegen Beschwerden', rueckfrage: 'Frage an die Praxis', nach_behandlung: 'Beschwerden haben sich verändert'}[kind] ?? 'Anliegen');

function questionForm() {
  const v = S.questionDraft ??= {topic: '', text: '', error: null, sent: null};
  const topics = (S.fields?.['concern.topic'] ?? FALLBACK_FIELDS['concern.topic']).options;
  const count = counterNode('q-count', v.text.length, 400);
  const topicError = v.error && !v.topic;
  const textError = v.error && v.topic && (!v.text.trim() || v.text.length > 400);
  const send = async () => {
    v.error = null;
    if (!v.topic || !v.text.trim() || v.text.length > 400) { v.error = !v.topic ? 'Bitte wählen Sie ein Thema.' : 'Bitte schreiben Sie Ihre Frage (höchstens 400 Zeichen).'; render({focus: '[data-fk="pt-question-error"]'}); return; }
    busy(true);
    try {
      const res = await api.action('askQuestion', {topic: v.topic, text: v.text.trim()});
      const intake = res.extra?.intake ?? null;
      const escalated = intake?.status === 'eskaliert' || (intake?.flags ?? []).some(f => f.code === 'dringlich') || res.extra?.escalated || res.extra?.status === 'eskaliert' || Boolean(res.extra?.escalation);
      S.questionDraft = {topic: '', text: '', error: null, sent: escalated ? 'escalated' : 'ok'};
      await refreshSession({quiet: true});
    } catch (error) {
      // Abgelaufene Sitzung: Der Text bleibt stehen; nach dem Anmelden führt der Weg hierher zurück (J12-19).
      if (['SESSION_EXPIRED', 'PATIENT_SESSION'].includes(error.code)) { S.sessionExpired = true; S.session = null; S.afterLogin = {view: 'frage'}; }
      v.error = errorText(error);
    }
    finally { busy(false); render({focus: v.error ? '[data-fk="pt-question-error"]' : S.questionDraft?.sent === 'ok' ? '[data-fk="gz-question-done"] h1' : '[data-fk="pt-question-result"]'}); if (!v.error && S.questionDraft?.sent === 'ok') announce('Gesendet. Ihre Frage ist bei der Praxis.'); }
  };
  return h('div', {class: 'pt-stack'},
    h('p', {class: 'pt-muted'}, 'Für Beschwerden nutzen Sie bitte „Nach einer Behandlung geht es mir schlechter“.'),
    v.sent === 'escalated' ? notice({tone: 'danger', fk: 'pt-question-result', role: 'alert', focusable: true, title: 'Ihre Nachricht geht dringend an das Team.', text: 'Was Sie geschrieben haben, sollte schnell angesehen werden. Bei Lebensgefahr rufen Sie sofort 112. Außerhalb der Sprechzeiten: 116 117.'}) : null,
    v.error ? h('p', {class: 'pt-field-error', id: 'q-err', role: 'alert', tabindex: '-1', 'data-fk': 'pt-question-error'}, icon('alert', {size: 16}), h('span', null, v.error)) : null,
    h('fieldset', {'aria-describedby': topicError ? 'q-err' : null}, h('legend', {class: 'pt-label'}, 'Thema'),
      h('div', {class: 'pt-inline-choices'}, ...topics.map(t => h('label', {class: 'pt-choice'}, h('input', {type: 'radio', name: 'q-topic', value: t.value, checked: v.topic === t.value || null, 'data-fk': `pt-question-topic-${t.value}`, 'aria-invalid': topicError ? 'true' : null, onchange: () => { v.topic = t.value; }}), h('span', null, t.label))))),
    h('div', {class: 'pt-field'},
      h('label', {class: 'pt-label', for: 'q-text'}, 'Ihre Frage'),
      h('textarea', {class: 'pt-textarea', id: 'q-text', maxlength: 400, rows: 4, autocomplete: 'off', 'aria-describedby': textError ? 'q-err q-count q-test' : 'q-count q-test', 'aria-invalid': textError ? 'true' : null, 'data-fk': 'pt-question-text', value: v.text, oninput: e => { v.text = e.target.value; setCounter(count, v.text.length, 400); }}),
      S.freeTextNote ? h('p', {class: 'gz-testnote', id: 'q-test', 'data-fk': 'gz-testnote'}, gzIcon('info'), h('span', null, S.freeTextNote)) : null,
      count),
    btn({label: 'Frage an die Praxis senden', variant: 'primary', block: true, fk: 'pt-question-send', onClick: send}));
}

// ---------------------------------------------------------------- Start

// Fensterkennung (Bestand B12): sessionStorage wird beim Duplizieren eines Tabs mitkopiert, window.name und die laufende
// Seite nicht. Eine Kopie bekommt eine neue Kennung; ihr Entwurf gilt dann als „aus einem anderen Fenster“ und wird nicht
// still fortgesetzt. Zusätzlich meldet sich ein noch offenes Ursprungsfenster über BroadcastChannel.
const TAB_KEY = 'gzj-pt-tab';
function initTab() {
  const newId = () => (globalThis.crypto?.randomUUID?.() ?? `t${Date.now()}${Math.random().toString(16).slice(2)}`).slice(0, 12);
  let stored = null;
  try { stored = sessionStorage.getItem(TAB_KEY); } catch { /* ohne Speicher */ }
  const mine = stored && window.name === `gzj-pt-${stored}` ? stored : null;
  S.tab = mine ?? newId();
  try { sessionStorage.setItem(TAB_KEY, S.tab); } catch { /* ohne Speicher */ }
  window.name = `gzj-pt-${S.tab}`;
  try {
    const channel = new BroadcastChannel('gzj-pt');
    channel.onmessage = e => {
      if (e.data?.type === 'hello' && e.data.tab === S.tab && e.data.nonce !== nonce) channel.postMessage({type: 'mine', tab: S.tab, to: e.data.nonce});
      // Ein anderes, älteres Fenster hat dieselbe Kennung: dieses Fenster ist die Kopie.
      if (e.data?.type === 'mine' && e.data.to === nonce) {
        S.tab = newId();
        try { sessionStorage.setItem(TAB_KEY, S.tab); } catch { /* ohne Speicher */ }
        window.name = `gzj-pt-${S.tab}`;
        if (S.flow && S.flow.tab && S.flow.tab !== S.tab) { S.flow.restored = true; S.flow.ownerOk = false; }
        render();
      }
    };
    const nonce = Math.random().toString(36).slice(2);
    channel.postMessage({type: 'hello', tab: S.tab, nonce});
  } catch { /* ohne BroadcastChannel genügt window.name */ }
}

// Unerwarteter Fehler (abgelehnter Aufruf ohne eigene Behandlung): ruhige Meldung mit Ausweg statt stiller Sackgasse (D12-13).
function showTrouble() {
  if (document.getElementById('gz-trouble')) return;
  const el = h('div', {id: 'gz-trouble', class: 'pt-toast pt-notice pt-notice--warn gz-noprint', role: 'alert', 'data-fk': 'gz-trouble'},
    h('p', {class: 'pt-notice-title'}, gzIcon('warn'), h('span', null, 'Das hat gerade nicht geklappt.')), h('p', null, 'Ihre Eingaben auf dieser Seite sind noch da.'),
    h('div', {class: 'pt-inline-choices'}, btn({label: 'Erneut versuchen', fk: 'gz-trouble-retry', onClick: async () => { el.remove(); await refreshSession({quiet: true}); render(); }}), btn({label: 'Schließen', fk: 'gz-trouble-close', onClick: () => el.remove()})));
  document.body.append(el);
}

function watchConnection() {
  const band = document.getElementById('gz-offline');
  const show = online => { if (band) band.hidden = online; };
  net.onChange = show;
  window.addEventListener('offline', () => { net.online = false; show(false); });
  window.addEventListener('online', async () => { if (await api.ping()) { net.online = true; show(true); } });
  // Sitzung beendet (RT1-8): geschützte Ansichten wechseln sofort auf „Bitte melden Sie sich an“ – mit Fokus und Ansage.
  net.onExpired = () => {
    S.sessionExpired = true;
    if (!S.session) return;
    const route = routeOf(location.hash);
    if (!['area', 'frage', 'aendern', 'followup'].includes(route.view)) return;
    S.session = null; S.afterLogin ??= route;
    setTimeout(() => render({focusTitle: true}), 0);
  };
  window.addEventListener('unhandledrejection', showTrouble);
}

// Neuer Testlauf bei offenem Fenster (RT1-5): Kommt das Fenster wieder in den Vordergrund, wird die Kennung des Testlaufs
// verglichen. Hat die Testleitung zurückgesetzt (oder die Instanz neu gestartet), bleibt nichts von der vorigen Person stehen:
// Fensterspeicher leeren, Arbeitsspeicher verwerfen, Startseite neu laden.
let runChecked = 0;
const RUN_CHECK_MS = 20000;
async function checkRun() {
  if (!testRun() || document.visibilityState === 'hidden' || Date.now() - runChecked < 2000) return;
  runChecked = Date.now();
  const now = await api.run();
  if (!now || !S.runSig || runSig(now) === S.runSig) return;
  try { sessionStorage.clear(); } catch { /* ohne Speicher */ }
  S.session = null; S.flow = null; S.book = null; S.login = null; S.acct = null; S.find = null; S.move = null; S.short = null; S.worse = null; S.docs = null;
  location.replace(pageUrl('/patient?neu=1'));
}
function watchRun() {
  document.addEventListener('visibilitychange', checkRun);
  window.addEventListener('focus', checkRun);
  window.addEventListener('pageshow', checkRun);
  // Bleibt das Fenster ununterbrochen vorn (Laptop im Test), gibt es kein Fokus- oder Sichtbarkeitsereignis: alle 20 s nachsehen (RT2-8).
  setInterval(() => { if (document.visibilityState === 'visible') checkRun(); }, RUN_CHECK_MS);
}
// Startlinks des Servers enden auf ?neu=1: Fensterspeicher (auch Gast-Entwürfe) vor dem ersten Rendern leeren (RT1-3).
function freshStart() {
  const params = new URLSearchParams(location.search);
  if (!params.has('neu')) return;
  try { sessionStorage.clear(); } catch { /* ohne Speicher */ }
  S.freshStart = true;
  history.replaceState(null, '', `${location.pathname}${location.hash}`);
}

// Startlinks als Pfad (/patient/start/TEST-A) werden wie die Hash-Form behandelt.
function pathStart() {
  const m = /\/patient\/start\/([A-Za-z0-9_-]{1,64})\/?$/.exec(location.pathname);
  if (m) history.replaceState(null, '', `/patient#/start/${m[1]}`);
}

async function boot() {
  document.title = PAGE_TITLE;
  // Portal: ein Kennzeichen im Kopf statt Vermerken an jedem Feld (docs/R12-DESIGN-RICHTUNG.md 3.4).
  S.quietNotes = true;
  freshStart();
  pathStart();
  initTab();
  watchConnection();
  watchRun();
  bindSkipLink();
  window.addEventListener('popstate', () => render());
  window.addEventListener('hashchange', () => render());
  await Promise.all([loadFields(), refreshSession()]);
  if (memo.get('booked') && !S.session) memo.set('booked', null);
  render({focusTitle: false});
}
boot();
