// „Mein Termin“ (docs/R12-JOURNEYS.md Z3): der feste Ort nach der Buchung. Bestätigung als Terminkarte, die ein Neuladen
// übersteht (Sitzung beim Server, nicht im Fenster), Wiederzugang mit Buchungscode und Geburtsdatum, Kalendereintrag,
// Vorbereitung, Absagen und Verschieben (direkt außerhalb der Frist, sonst als Wunsch), simulierte Nachrichten.
import {S, hooks, h, btn, linkBtn, notice, busy, gzIcon, gzCheck, pageHead, backLink, textField, birthField, formErrors, slotPicker, emptyState, skeleton, apptCard, simMessage, codeBox, chip, confirmDialog, statusLine, announce, clearFieldError} from './kit.mjs';
import {api, memo} from './api.mjs';
import {isSessionError, firstName, stampWord, errorText, parseBirth, normalizeCode, displayCode, longDay, timeWord, durationWord, apptLine, apptState, prepState, upcomingOf, plainWords, WEEKDAYS, DAYTIMES, preferenceOf, devWordsIn} from './model.mjs';
import {downloadIcs} from './ics.mjs';
import {groupsOf, mergeGroups} from './booking.mjs';
import {pageUrl} from './paths.mjs';

const go = (route, opts) => hooks.go(route, opts);
const render = opts => hooks.render(opts);
const today = () => S.settings?.demoDate ?? new Date().toISOString().slice(0, 10);
const stateOf = () => S.session?.state ?? {};
const kind = () => stateOf().session?.kind ?? (S.session ? 'demo' : null);
const practicePlace = () => { const p = S.portal?.practice; return p ? `${String(p.name ?? 'Gelenkzentrum Jena').replace(/\s*\(Demo\)/, '')} · ${p.address ?? ''}`.replace(/ · $/, '') : 'Gelenkzentrum Jena'; };
const newToken = () => (globalThis.crypto?.randomUUID?.() ?? `t-${Date.now()}-${Math.random().toString(16).slice(2)}`);
export const messagesFor = id => (stateOf().messages ?? []).filter(m => !id || !m.appointmentId || m.appointmentId === id);
export const codeFor = id => memo.get(`code-${id}`) ?? (stateOf().messages ?? []).find(m => m.appointmentId === id && m.code && m.kind === 'bestaetigung')?.code ?? null;

// ---------------------------------------------------------------- Einstieg

export function renderAppointment(route) {
  if (!S.session) return viewFind({wanted: route.id});
  const list = stateOf().appointments ?? [];
  if (!route.id) {
    const next = upcomingOf(list, today());
    if (next.length === 1 && kind() === 'guest') { setTimeout(() => go({view: 'appointment', id: next[0].id}, {replace: true}), 0); return skeleton(); }
    setTimeout(() => go({view: 'area'}, {replace: true}), 0); return skeleton();
  }
  const a = list.find(x => x.id === route.id) ?? null;
  if (!a) return emptyState({heading: 'h1', mark: 'calendar', fk: 'gz-appt-missing', title: 'Diesen Termin finden wir hier nicht.', text: 'Vielleicht gehört er zu einer anderen Anmeldung oder zu einem anderen Buchungscode.',
    action: h('div', {class: 'gz-actions'}, btn({label: 'Mein Bereich', variant: 'primary', fk: 'gz-to-area', onClick: () => go({view: 'area'})}), linkBtn({label: 'Mit einem anderen Code öffnen', fk: 'gz-other-code', onClick: async () => { await hooks.logout?.({stay: true}); go({view: 'appointment'}); }}))});
  return viewAppointment(a);
}

// ---------------------------------------------------------------- Wiederzugang: Buchungscode und Geburtsdatum

function viewFind({wanted = null} = {}) {
  const f = S.find ??= {code: '', values: {}, errors: [], error: null, sending: false};
  const expired = S.sessionExpired;
  const err = field => f.errors.find(e => e.field === field)?.text ?? null;
  const send = async () => {
    if (f.sending) return;
    const code = normalizeCode(f.code);
    const birth = parseBirth(f.values.birthDay, f.values.birthMonth, f.values.birthYear, {today: today()});
    f.errors = [];
    if (code.length < 6) f.errors.push({field: 'code', text: 'Hier fehlt noch der Buchungscode. Er hat acht Zeichen, zum Beispiel ABCD-2345.'});
    if (!birth.iso) f.errors.push({field: 'birth', text: 'Hier fehlt noch das Geburtsdatum der Person, für die der Termin ist (Tag, Monat, Jahr).'});
    f.error = null;
    if (f.errors.length) { render({focus: '[data-fk="pt-errors"]'}); return; }
    f.sending = true; busy(true);
    try {
      await api.session({code, birthDate: birth.iso});
      S.find = null; S.sessionExpired = false;
      await hooks.refresh?.();
      busy(false);
      const next = upcomingOf(stateOf().appointments ?? [], today());
      const target = (stateOf().appointments ?? []).find(a => a.id === wanted) ?? next[0] ?? (stateOf().appointments ?? [])[0] ?? null;
      const back = S.afterLogin; S.afterLogin = null;
      go(back ?? (target ? {view: 'appointment', id: target.id} : {view: 'area'}), {replace: true});
    } catch (error) {
      f.sending = false; busy(false);
      // Ein Wortlaut für „Code unbekannt“ und „Geburtsdatum passt nicht“ – keine Auskunft, ob es den Code gibt.
      f.error = error.code === 'CODE_INVALID' ? 'Zu diesen Angaben finden wir keinen Termin. Bitte prüfen Sie den Code und das Geburtsdatum.' : errorText(error);
      render({focus: '[data-fk="gz-find-error"]'});
    }
  };
  return h('div', {class: 'pt-stack', 'data-fk': 'gz-find'},
    backLink({label: 'Zur Startseite', onClick: () => go({view: 'home'})}),
    pageHead({title: 'Ihr Termin', lead: 'Mit Buchungscode und Geburtsdatum sehen Sie Ihren Termin. Dort können Sie ihn vorbereiten, verschieben oder absagen.'}),
    // Sitzung beendet (RT2-5): eine Meldung, angesagt und fokussierbar; der Rückweg ist das Formular darunter bzw. die Anmeldung.
    expired ? notice({tone: 'info', fk: 'gz-expired', role: 'status', focusable: true, title: 'Ihre Sitzung ist beendet.',
      text: `Längere Zeit ist nichts geschehen. ${wanted ? 'Ihr Termin ist unverändert gebucht. ' : ''}Bitte öffnen Sie ihn noch einmal mit Buchungscode und Geburtsdatum.`,
      children: S.expiredKind && S.expiredKind !== 'guest' ? h('div', null, btn({label: 'Wieder anmelden', fk: 'gz-relogin', onClick: () => { S.afterLogin ??= wanted ? {view: 'appointment', id: wanted} : null; go({view: 'login'}); }})) : null}) : null,
    formErrors(f.errors),
    f.error ? notice({tone: 'danger', role: 'alert', fk: 'gz-find-error', focusable: true, title: 'Das hat nicht geklappt.', text: f.error}) : null,
    h('form', {class: 'pt-stack', novalidate: true, autocomplete: 'off', onsubmit: e => { e.preventDefault(); send(); }},
      h('div', {class: 'gz-card'},
        textField({id: 'code', label: 'Buchungscode', value: f.code, maxlength: 20, error: err('code'), onInput: v => { f.code = v; }, hint: 'Der Code stand auf der Bestätigung nach der Buchung, zum Beispiel ABCD-2345.', attrs: {autocapitalize: 'characters', 'data-fk': 'gz-find-code', enterSubmits: true}}),
        birthField({id: 'birth', label: 'Geburtsdatum der Person, für die der Termin ist', values: f.values, error: err('birth')})),
      h('div', {class: 'gz-actions'},
        btn({label: 'Termin anzeigen', variant: 'primary', type: 'submit', fk: 'gz-find-send', disabled: f.sending || null}),
        h('p', {class: 'gz-quiet'}, linkBtn({label: 'Ich habe ein Konto – anmelden', fk: 'gz-find-login', onClick: () => go({view: 'login'})}), linkBtn({label: 'Ich habe noch keinen Termin', fk: 'gz-find-book', onClick: () => go({view: 'book'})})))),
    h('section', {class: 'pt-section', 'data-fk': 'gz-find-nocode'}, h('h2', null, 'Code nicht zur Hand?'),
      h('p', {class: 'pt-hint'}, 'Wir senden ihn noch einmal an die E-Mail-Adresse oder Mobilnummer aus Ihrer Buchung.'),
      h('div', null, btn({label: 'Code erneut zusenden', fk: 'gz-find-resend', onClick: () => { S.resend = null; go({view: 'resend'}); }}))));
}

// ---------------------------------------------------------------- Mein Termin

function viewAppointment(a) {
  const st = apptState(a, today());
  const fresh = memo.get('booked') === a.id && st.cls === 'booked' && memo.get('manage') !== a.id;
  const moved = memo.get('moved') === a.id && st.cls === 'booked';
  const cancelled = st.cls === 'cancelled';
  const upcoming = st.cls === 'booked';
  const guest = kind() === 'guest';
  const code = guest || fresh ? codeFor(a.id) : null;
  const prep = a.prep ?? null;
  const ps = prepState(prep);
  const bring = (a.requiredDocuments ?? []).map(plainWords);
  const forChild = a.bookedFor === 'kind';
  // Wessen Termin (RP1-4): Für eine andere Person steht nie „Ihr Termin“, sondern ihr Name.
  const other = a.person?.relation && a.person.relation !== 'selbst' ? a.person : null;
  const whose = other?.name ? `Termin für ${other.name}` : forChild ? 'Termin Ihres Kindes' : a.bookedFor === 'andere' ? 'Termin für eine andere Person' : 'Ihr Termin';
  const their = other?.name ? `die Beschwerden von ${firstName(other.name)}` : forChild ? 'die Beschwerden Ihres Kindes' : a.bookedFor === 'andere' ? 'die Beschwerden der Person' : 'Ihre Beschwerden';
  const manage = memo.get('manage') === a.id;
  const direct = {cancel: a.actions?.cancelDirect ?? a.canCancelDirect !== false, move: a.actions?.rescheduleDirect ?? a.canRescheduleDirect !== false};
  const message = S.message; S.message = null;
  const msgs = messagesFor(a.id);
  const changeAsked = (stateOf().intakes ?? []).some(i => i.kind === 'termin_aendern' && i.relatedAppointmentId === a.id && !['abgebrochen', 'erledigt'].includes(i.status));
  const canPrep = upcoming && prep && (prep.canStart || ['begonnen', 'gesendet', 'wird_ergaenzt'].includes(prep.status));
  const prepHref = pageUrl(prep?.link ?? `/patient/vorbereitung#/termin/${a.id}`);
  const prepPrimary = canPrep && ps.primary;
  const title = cancelled ? (other ? 'Der Termin ist abgesagt.' : 'Ihr Termin ist abgesagt.') : fresh ? (other ? 'Der Termin ist gebucht.' : 'Ihr Termin ist gebucht.') : moved ? (other ? 'Der Termin ist verschoben.' : 'Ihr Termin ist verschoben.') : whose;
  const lead = cancelled ? 'Der Platz ist wieder frei. Sie müssen nichts weiter tun.' : fresh ? (other?.name ? `Für ${other.name}. Unten steht, wie es weitergeht.` : 'Wir freuen uns auf Sie. Unten steht, wie es weitergeht.') : moved ? 'Der neue Termin gilt ab sofort. Der alte Platz ist wieder frei.' : null;
  const calendar = upcoming ? btn({label: 'In den Kalender', iconName: null, fk: 'gz-ics', onClick: () => { const ok = downloadIcs(a, {location: practicePlace()}); announce(ok ? 'Kalendereintrag wurde als Datei gespeichert.' : 'Der Kalendereintrag konnte nicht erzeugt werden.'); }}) : null;
  const card = apptCard(a, {today: today(), place: practicePlace(), lift: fresh || moved, actions: [calendar]});

  const prepSection = upcoming && !(fresh && prepPrimary) ? h('section', {class: 'gz-card', 'data-fk': 'gz-prep', 'aria-labelledby': 'gz-prep-h'},
    h('div', {class: 'gz-appt-top'}, h('h2', {id: 'gz-prep-h'}, 'Vorbereitung'), chip(ps.word, {tone: prep?.status === 'gesendet' ? 'ok' : prep?.status && prep.status !== 'keine' ? 'info' : 'wait', iconName: prep?.status === 'gesendet' ? 'check' : 'pen', fk: 'gz-prep-state'})),
    canPrep ? h('p', null, (!prep?.status || prep.status === 'keine') ? `Beschreiben Sie vorab ${their}. Das dauert etwa 6 Minuten.` : ps.text)
      : h('p', {'data-fk': 'gz-prep-closed'}, 'Die Vorbereitung auf dieser Seite geht bis zum Tag vor dem Termin. Bringen Sie Ihre Angaben bitte zum Termin mit – dort fragen wir Sie danach.'),
    canPrep && !prepPrimary ? h('a', {class: 'btn', href: prepHref, 'data-fk': 'gz-prep-link'}, ps.action) : null) : null;
  const steps = fresh ? h('section', {class: 'pt-section', 'data-fk': 'gz-next-steps'}, h('h2', null, 'So geht es weiter'), h('ol', {class: 'gz-steps'},
    canPrep ? h('li', null, h('p', null, `Beschreiben Sie vorab ${their} (etwa 6 Minuten).`)) : null,
    bring.length ? h('li', {'data-fk': 'gz-bring'}, h('p', null, `Bringen Sie mit: ${bring.join(', ')}.`)) : null,
    a.deadlineText ? h('li', null, h('p', null, a.deadlineText)) : null)) : null;
  const bringSection = !fresh && upcoming && bring.length ? h('section', {class: 'pt-section', 'data-fk': 'gz-bring'}, h('h2', null, 'Bitte mitbringen'), h('ul', {class: 'pt-list'}, ...bring.map(x => h('li', null, x)))) : null;
  const codeSection = code && upcoming ? codeBox({copy: true, label: guest ? 'Ihr Buchungscode – bitte notieren' : 'Ihr Buchungscode', value: displayCode(code), hint: 'Damit und mit dem Geburtsdatum finden Sie den Termin wieder: Startseite, „Ich habe schon einen Termin“.'}) : null;
  const change = upcoming ? h('section', {class: 'pt-section', 'data-fk': 'gz-change', 'aria-labelledby': 'gz-change-h'}, h('h2', {id: 'gz-change-h', tabindex: '-1'}, 'Passt der Termin nicht mehr?'),
    a.deadlineText && !fresh ? h('p', {class: 'pt-hint'}, a.deadlineText) : null,
    changeAsked ? notice({tone: 'info', fk: 'gz-change-asked', title: 'Ihr Wunsch ist bei der Praxis.', text: 'Der Termin bleibt gebucht, bis das Team ihn ändert.'}) : null,
    h('div', {class: 'pt-two'},
      btn({label: direct.move ? 'Termin verschieben' : 'Verschieben anfragen', fk: 'gz-move', onClick: () => startMove(a)}),
      h('button', {type: 'button', class: 'btn btn-secondary btn-danger-quiet', 'data-fk': 'gz-cancel', onclick: () => (direct.cancel ? cancel(a) : wish(a, 'absagen', a.deadlineHours?.cancel ?? null))}, h('span', null, direct.cancel ? 'Termin absagen' : 'Absage anfragen'))),
    direct.cancel && direct.move ? null : h('p', {class: 'pt-hint', 'data-fk': 'gz-change-within'}, 'So kurz vor dem Termin senden Sie uns einen Wunsch. Der Termin bleibt gebucht, bis das Team antwortet.')) : null;
  const messages = msgs.length ? h('section', {class: 'pt-section', 'data-fk': 'gz-messages', 'aria-labelledby': 'gz-msg-h'}, h('h2', {id: 'gz-msg-h'}, 'Nachrichten der Praxis'),
    h('p', {class: 'pt-hint'}, S.settings?.testRun?.sendNotice ?? 'In dieser Testversion wird nichts versendet. So sähen die Nachrichten aus.'),
    h('ul', {class: 'gz-msgs'}, ...msgs.slice(0, 6).map(simMessage))) : null;
  const account = guest && !stateOf().account && !cancelled ? h('section', {class: 'gz-card', 'data-fk': 'gz-account-offer'}, h('h2', null, 'Konto anlegen – freiwillig'),
    h('p', null, 'Mit einem Konto sehen Sie Ihre Termine später ohne Buchungscode. Es geht auch ohne.'), h('div', null, btn({label: 'Konto anlegen', fk: 'gz-account-create', onClick: () => go({view: 'account'})}))) : null;
  const quiet = h('p', {class: 'gz-quiet'},
    guest ? null : linkBtn({label: 'Mein Bereich', fk: 'gz-to-area', onClick: () => go({view: 'area'})}),
    fresh && guest && !stateOf().account ? linkBtn({label: 'Konto anlegen – freiwillig', fk: 'gz-account-create', onClick: () => go({view: 'account'})}) : null,
    linkBtn({label: 'Zur Startseite', fk: 'gz-home', onClick: () => { memo.set('booked', null); memo.set('moved', null); memo.set('manage', null); go({view: 'home'}); }}),
    linkBtn({label: guest ? 'Fertig – Termin auf diesem Gerät schließen' : 'Abmelden', fk: 'gz-logout', onClick: () => hooks.logout?.()}));

  return h('div', {class: 'pt-stack', 'data-fk': 'gz-appointment', 'data-state': st.cls},
    h('div', {class: 'gz-done'},
      fresh || moved ? h('span', null, gzCheck(), h('span', {class: 'sr-only'}, 'Erledigt:')) : null,
      pageHead({title, lead, display: fresh || moved || cancelled})),
    statusLine(message),
    S.apptError ? notice({tone: 'danger', role: 'alert', fk: 'pt-server-error', focusable: true, title: 'Das hat nicht geklappt.', text: S.apptError}) : null,
    card,
    prepPrimary ? h('a', {class: 'btn btn-primary btn-block', href: prepHref, 'data-fk': 'gz-prep-start'}, fresh && (!prep?.status || prep.status === 'keine') ? 'Jetzt Termin vorbereiten' : ps.action) : null,
    cancelled ? btn({label: 'Neuen Termin finden', variant: 'primary', block: true, fk: 'gz-rebook', onClick: () => go({view: 'book'})}) : null,
    codeSection, steps, prepSection, bringSection,
    fresh ? h('p', null, linkBtn({label: 'Termin ändern oder absagen', fk: 'gz-manage', onClick: () => { memo.set('manage', a.id); render({focus: '[data-fk="gz-change"] h2'}); }})) : change,
    fresh ? null : messages, fresh ? null : account, quiet,
    guest ? h('p', {class: 'pt-hint'}, 'Auf einem gemeinsam genutzten Gerät schließen Sie den Termin bitte, wenn Sie fertig sind.') : null);
}

// ---------------------------------------------------------------- Absagen

async function cancel(a) {
  S.apptError = null;
  const ok = await confirmDialog({title: 'Termin wirklich absagen?', text: `${apptLine(a)}. Der Platz wird wieder frei.`, confirmLabel: 'Ja, absagen', cancelLabel: 'Termin behalten', fk: 'gz-cancel-confirm', danger: true});
  if (!ok) return;
  busy(true);
  try {
    await api.action('cancelAppointment', {appointmentId: a.id});
    memo.set('booked', null); memo.set('moved', null); memo.set('manage', null);
    await hooks.refresh?.({quiet: true});
    busy(false);
    render({focusTitle: true});
  } catch (error) {
    busy(false);
    if (error.code === 'WITHIN_DEADLINE') { wish(a, 'absagen', error.details?.minHoursBefore ?? null); return; }
    S.apptError = errorText(error);
    render({focus: '[data-fk="pt-server-error"]'});
  }
}
// Innerhalb der Frist: Wunsch an das Team (bisheriger Weg changeAppointment), mit klarer Ansage.
function wish(a, change, minHours = null) {
  S.change = {appointmentId: a.id, change, weekdays: [], daytime: 'egal', text: '', error: null, result: null, sending: false, within: true, minHours};
  go({view: 'aendern'});
}

// ---------------------------------------------------------------- Verschieben

function startMove(a) {
  S.apptError = null;
  if ((a.actions?.rescheduleDirect ?? a.canRescheduleDirect) === false) { wish(a, 'verschieben', a.deadlineHours?.reschedule ?? null); return; }
  S.move = null;
  go({view: 'reschedule', id: a.id});
}

export function renderReschedule(route) {
  if (!S.session) return viewFind({wanted: route.id});
  const a = (stateOf().appointments ?? []).find(x => x.id === route.id) ?? null;
  if (!a || apptState(a, today()).cls !== 'booked') { setTimeout(() => go({view: 'appointment', id: route.id}, {replace: true}), 0); return skeleton(); }
  const m = S.move && S.move.id === a.id ? S.move : (S.move = {id: a.id, slots: null, day: null, picked: null, clientToken: null, loading: false, saving: false, error: null, filters: {weekdays: [], daytime: 'egal', earliest: ''}});
  // R12 Prüfschleife 3 (R3-4): Ein Kontrolltermin aus einer Empfehlung der Praxis wird nur innerhalb des empfohlenen Zeitraums angeboten
  // (wie bei der Folgetermin-Buchung). Der Server begrenzt das beim Verschieben noch nicht – hier wird mit „from“ begonnen und nach „to“ gefiltert.
  const win = followWindowOf(a);
  const load = async ({more = false} = {}) => {
    if (m.loading) return;
    m.loading = true; busy(true);
    try {
      const start = more && m.slots?.nextFrom ? m.slots.nextFrom : win?.from && win.from > today() ? win.from : null;
      const res = await api.action('offerSlots', {appointmentId: a.id, perDay: 6, limit: 5, preference: preferenceOf(m.filters), ...(start ? {from: start} : {})});
      const inWindow = g => !win || ((!win.from || g.date >= win.from) && (!win.to || g.date <= win.to));
      const groups = groupsOf(res.extra).filter(inWindow);
      const nextFrom = res.extra?.nextFrom && (!win?.to || res.extra.nextFrom <= win.to) ? res.extra.nextFrom : null;
      const none = win ? 'Im empfohlenen Zeitraum ist online gerade kein anderer Termin frei. Sie können uns einen Wunsch senden; das Team meldet sich.' : null;
      m.slots = {groups: more ? mergeGroups(m.slots?.groups ?? [], groups) : groups, nextFrom, code: groups.length || (more && m.slots?.groups?.length) ? null : res.extra?.code === 'WITHIN_DEADLINE' ? 'WITHIN_DEADLINE' : 'KEIN_TERMIN',
        reason: groups.length || res.extra?.code === 'WITHIN_DEADLINE' ? res.extra?.reason ?? null : none ?? res.extra?.reason ?? null};
      if (more && groups.length) m.day = groups[0].date;
      if (!m.slots.groups.some(g => g.date === m.day)) m.day = m.slots.groups[0]?.date ?? null;
      m.picked = null;
    } catch (error) {
      // Sitzung beendet (RT2-5): nie „kein Termin frei“ – der Grund ist allein die Sitzung.
      if (isSessionError(error)) { sessionGone(a.id); return; }
      m.slots = {groups: [], code: 'FEHLER', reason: errorText(error, 'load')};
    }
    finally { m.loading = false; busy(false); }
  };
  if (!m.slots) { if (!m.loading) load().then(() => render(S.session ? {focusTitle: true} : {focus: '[data-fk="gz-expired"]'})); return h('div', {class: 'pt-stack', 'data-fk': 'gz-reschedule'}, pageHead({title: 'Termin verschieben'}), skeleton('Freie Termine werden geladen …')); }
  const move = async () => {
    if (m.saving || !m.picked) return;
    m.saving = true; m.error = null; busy(true);
    document.querySelector('[data-fk="gz-move-send"]')?.setAttribute('aria-busy', 'true');
    try {
      await api.action('rescheduleAppointment', {appointmentId: a.id, slot: {date: m.picked.date, start: m.picked.start}, clientToken: m.clientToken ?? (m.clientToken = newToken())});
      memo.set('moved', a.id); memo.set('booked', null);
      S.move = null;
      await hooks.refresh?.({quiet: true});
      busy(false);
      go({view: 'appointment', id: a.id}, {replace: true});
    } catch (error) {
      m.saving = false; busy(false);
      if (error.code === 'WITHIN_DEADLINE') { wish(a, 'verschieben', error.details?.minHoursBefore ?? null); return; }
      if (isSessionError(error)) { sessionGone(a.id); render({focus: '[data-fk="gz-expired"]'}); return; }
      m.error = errorText(error, 'book');
      if (error.status === 409) { m.picked = null; m.clientToken = null; await load(); }
      render({focus: '[data-fk="pt-server-error"]'});
    }
  };
  const has = m.slots.groups.length > 0;
  const within = m.slots.code === 'WITHIN_DEADLINE';
  const reload = async keep => { await load(); render(S.session ? {keepFocus: keep} : {focus: '[data-fk="gz-expired"]'}); };
  const filters = h('div', {class: 'gz-filter'},
    h('fieldset', null, h('legend', {class: 'pt-label pt-label--small'}, 'An welchen Tagen können Sie?'),
      h('div', {class: 'pt-inline-choices'}, ...WEEKDAYS.map(([code, label]) => h('label', {class: 'pt-choice'},
        h('input', {type: 'checkbox', 'data-fk': `gz-weekday-${code}`, checked: m.filters.weekdays.includes(code) || null, onchange: e => { m.filters.weekdays = e.target.checked ? [...m.filters.weekdays, code] : m.filters.weekdays.filter(x => x !== code); reload(`[data-fk="gz-weekday-${code}"]`); }}), h('span', null, label))))),
    h('fieldset', null, h('legend', {class: 'pt-label pt-label--small'}, 'Welche Tageszeit?'),
      h('div', {class: 'pt-inline-choices'}, ...DAYTIMES.map(([code, label]) => h('label', {class: 'pt-choice'},
        h('input', {type: 'radio', name: 'gz-move-daytime', value: code, 'data-fk': `gz-daytime-${code}`, checked: m.filters.daytime === code || null, onchange: () => { m.filters.daytime = code; reload(`[data-fk="gz-daytime-${code}"]`); }}), h('span', null, label))))));
  const reason = String(m.slots.reason ?? '');
  return h('div', {class: 'pt-stack', 'data-fk': 'gz-reschedule'},
    backLink({label: 'Zurück zum Termin', onClick: () => { S.move = null; go({view: 'appointment', id: a.id}); }}),
    pageHead({title: 'Termin verschieben', lead: `Bisher: ${apptLine(a)}. Er bleibt gebucht, bis Sie einen neuen Termin bestätigen.`}),
    win?.text ? h('p', {class: 'pt-hint', 'data-fk': 'gz-move-window'}, win.text) : null,
    m.error ? notice({tone: 'danger', role: 'alert', fk: 'pt-server-error', focusable: true, title: 'Das hat nicht geklappt.', text: m.error}) : null,
    has ? slotPicker({groups: m.slots.groups, day: m.day, picked: m.picked, name: 'gz-move-slot', sentence: m.picked ? `Neu: ${longDay(m.picked.date)}, ${timeWord(m.picked.start)}${a.durationMinutes ? ` (${durationWord(a.durationMinutes)})` : ''}` : null,
      onDay: date => { m.day = date; render({keepFocus: `[data-fk="gz-day-${date}"]`}); },
      onPick: slot => { m.picked = slot; m.clientToken = newToken(); render({keepFocus: `[data-fk="gz-slot-${slot.date}-${String(slot.start).replace(':', '')}"]`}); }})
      : emptyState({mark: 'calendar', fk: 'gz-move-none', title: within ? 'So kurz vor dem Termin geht das hier nicht mehr direkt.' : 'Gerade ist kein anderer Termin frei.',
        text: (reason && !devWordsIn(reason).length ? reason : null) ?? 'Sie können uns einen Wunsch senden; das Team meldet sich.',
        action: btn({label: 'Wunsch an die Praxis senden', variant: 'primary', fk: 'gz-move-wish', onClick: () => wish(a, 'verschieben')})}),
    has && m.slots.nextFrom ? h('p', null, linkBtn({label: 'Spätere Termine zeigen', fk: 'gz-more-slots', onClick: async () => { await load({more: true}); render({focus: `[data-fk="gz-day-${m.day}"]`}); }})) : null,
    within ? null : h('details', {class: 'pt-details', open: m.filters.weekdays.length || m.filters.daytime !== 'egal' || null}, h('summary', null, 'Kein Termin passt?'), h('div', {class: 'pt-stack'}, filters,
      h('div', null, btn({label: 'Wunsch an die Praxis senden', fk: 'gz-move-wish-2', onClick: () => wish(a, 'verschieben')})))),
    // Kompakte Leiste wie in der Buchung (RD2-6): Zurück links, Hauptknopf rechts; der Sperrgrund steht als ruhige Zeile darüber.
    has && !m.picked ? h('p', {class: 'pt-hint gz-pickbar-note', id: 'gz-pick-reason', 'data-fk': 'gz-pick-reason'}, 'Tippen Sie eine Uhrzeit an, dann können Sie verschieben.') : null,
    has ? h('div', {class: 'pt-bar'},
      btn({label: 'Zurück', fk: 'gz-move-back', ariaLabel: 'Zurück zum Termin', onClick: () => { S.move = null; go({view: 'appointment', id: a.id}); }}),
      btn({label: 'Termin verschieben', variant: 'primary', fk: 'gz-move-send', disabled: !m.picked || m.saving || null, describedBy: !m.picked ? 'gz-pick-reason' : null, onClick: move})) : null);
}
// R3-4: Empfohlener Zeitraum, wenn der Termin aus einer Empfehlung der Praxis gebucht wurde (followUps[].bookedAppointmentId).
function followWindowOf(a) {
  const f = (stateOf().followUps ?? []).find(x => x.bookedAppointmentId === a.id && x.window && (x.window.from || x.window.to)) ?? null;
  if (!f) return null;
  const w = f.window;
  const text = w.label ? `Empfohlen von der Praxis: ${w.label}. Wir zeigen nur Zeiten in diesem Zeitraum.` : w.from && w.to ? `Empfohlen von der Praxis: ${longDay(w.from).split(', ')[1]} bis ${longDay(w.to).split(', ')[1]}. Wir zeigen nur Zeiten in diesem Zeitraum.` : null;
  return {from: w.from ?? null, to: w.to ?? null, text};
}
// Sitzung beendet beim Verschieben: Arbeitsstand verwerfen, Wiederzugang zeigen, danach zurück zum Verschieben dieses Termins.
function sessionGone(id) {
  S.expiredKind = kind() === 'guest' ? 'guest' : 'account'; S.sessionExpired = true; S.session = null; S.move = null;
  S.afterLogin = {view: 'reschedule', id};
}

// ---------------------------------------------------------------- Nachrichten (alle, simuliert)

export function renderMessages() {
  if (!S.session) return viewFind();
  const msgs = stateOf().messages ?? [];
  return h('div', {class: 'pt-stack', 'data-fk': 'gz-messages-view'},
    backLink({label: 'Zurück', onClick: () => go({view: 'area'})}),
    pageHead({title: 'Nachrichten der Praxis', lead: S.settings?.testRun?.sendNotice ?? 'In dieser Testversion wird nichts versendet. So sähen die Nachrichten aus.'}),
    msgs.length ? h('ul', {class: 'gz-msgs'}, ...msgs.map(m => simMessage(m, {heading: 'h2'})))
      : emptyState({mark: 'empty', fk: 'gz-messages-empty', title: 'Noch keine Nachrichten.', text: 'Nach einer Buchung steht hier die Bestätigung.', action: btn({label: 'Termin finden', variant: 'primary', onClick: () => go({view: 'book'})})}));
}

// ---------------------------------------------------------------- Buchungscode erneut zusenden (RP1-6, simuliert)

// Ohne Sitzung: Kontakt aus der Buchung und Geburtsdatum. Die Antwort ist immer eine Nachricht (kein Hinweis, ob es den Termin
// gibt); in der Testumgebung erscheint sie als Vorschau auf der Seite – nichts wird versendet.
export function renderResend() {
  const r = S.resend ??= {contact: '', values: {}, errors: [], error: null, sending: false, sim: null};
  const err = field => r.errors.find(e => e.field === field)?.text ?? null;
  const sendNote = S.settings?.testRun?.sendNotice ?? 'In dieser Testversion wird nichts versendet.';
  const send = async () => {
    if (r.sending) return;
    const contact = r.contact.trim();
    const birth = parseBirth(r.values.birthDay, r.values.birthMonth, r.values.birthYear, {today: today()});
    r.errors = []; r.error = null;
    if (contact.length < 5) r.errors.push({field: 'contact', text: 'Hier fehlt noch die E-Mail-Adresse oder Mobilnummer aus Ihrer Buchung.'});
    if (!birth.iso) r.errors.push({field: 'birth', text: 'Hier fehlt noch das Geburtsdatum der Person, für die der Termin ist (Tag, Monat, Jahr).'});
    if (r.errors.length) { render({focus: '[data-fk="pt-errors"]'}); return; }
    r.sending = true; busy(true);
    try {
      const res = await api.action('resendManageCode', {contact, birthDate: birth.iso});
      r.sim = res.extra?.simulatedMessage ?? {code: null};
      r.sending = false; busy(false);
      render({focus: '[data-fk="gz-resend-result"]'});
    } catch (error) {
      r.sending = false; busy(false);
      r.error = errorText(error);
      render({focus: '[data-fk="gz-resend-error"]'});
    }
  };
  const useCode = () => { S.find = {code: r.sim?.code ?? '', values: {...r.values}, errors: [], error: null, sending: false}; S.resend = null; go({view: 'appointment'}); };
  if (r.sim) {
    return h('div', {class: 'pt-stack', 'data-fk': 'gz-resend'},
      backLink({label: 'Zurück', onClick: () => { S.resend = null; go({view: 'appointment'}); }}),
      pageHead({title: r.sim.code ? 'Der Code ist unterwegs' : 'Keine Buchung zu diesen Angaben', lead: r.sim.code ? 'Der Buchungscode steht in dieser Nachricht.' : 'In echt käme an diese Adresse keine Nachricht. Bitte prüfen Sie Adresse oder Nummer und das Geburtsdatum.'}),
      // R3-11: Ohne Treffer gibt es keine Nachricht – also auch keine Vorschau einer Nachricht, nur den Hinweis.
      r.sim.code ? notice({tone: 'info', fk: 'gz-resend-result', role: 'status', focusable: true, title: sendNote, text: 'So sähe die Nachricht aus:'})
        : notice({tone: 'info', fk: 'gz-resend-result', role: 'status', focusable: true, title: 'Es wurde keine Nachricht erzeugt.', text: sendNote}),
      r.sim.code ? h('ul', {class: 'gz-msgs'}, simMessage({kind: 'code', channel: r.sim.channel, title: r.sim.title ?? 'Ihr Buchungscode', text: r.sim.text, createdAt: null, notice: r.sim.notice}, {heading: 'h2'})) : null,
      r.sim.code ? codeBox({copy: true, label: r.sim.to ? `Buchungscode für ${r.sim.to}` : 'Buchungscode aus der Nachricht', value: displayCode(r.sim.code), fk: 'gz-resend-code'}) : null,
      // Ohne Treffer gibt es keinen Code und deshalb keinen Knopf, der mit einem Code öffnet (RP2-3).
      h('div', {class: 'gz-actions'}, r.sim.code ? btn({label: 'Termin mit diesem Code öffnen', variant: 'primary', fk: 'gz-resend-use', onClick: useCode})
          : btn({label: 'Andere Angaben versuchen', variant: 'primary', fk: 'gz-resend-again', onClick: () => { r.sim = null; render({focusTitle: true}); }}),
        r.sim.code ? linkBtn({label: 'Andere Angaben versuchen', fk: 'gz-resend-again', onClick: () => { r.sim = null; render({focusTitle: true}); }}) : null));
  }
  return h('div', {class: 'pt-stack', 'data-fk': 'gz-resend'},
    backLink({label: 'Zurück', onClick: () => { S.resend = null; go({view: 'appointment'}); }}),
    pageHead({title: 'Code erneut zusenden', lead: `Wir senden den Buchungscode an die Adresse oder Nummer aus Ihrer Buchung. ${sendNote}`}),
    formErrors(r.errors),
    r.error ? notice({tone: 'danger', role: 'alert', fk: 'gz-resend-error', focusable: true, title: 'Das hat nicht geklappt.', text: r.error}) : null,
    h('form', {class: 'pt-stack', novalidate: true, autocomplete: 'off', onsubmit: e => { e.preventDefault(); send(); }},
      h('div', {class: 'gz-card'},
        textField({id: 'contact', label: 'E-Mail-Adresse oder Mobilnummer aus der Buchung', value: r.contact, maxlength: 120, error: err('contact'), onInput: v => { r.contact = v; }, hint: 'Genau so, wie Sie sie beim Buchen angegeben haben.', attrs: {'data-fk': 'gz-resend-contact', autocapitalize: 'none'}}),
        birthField({id: 'birth', label: 'Geburtsdatum der Person, für die der Termin ist', values: r.values, error: err('birth')})),
      h('div', {class: 'gz-actions'}, btn({label: 'Code erneut zusenden', variant: 'primary', type: 'submit', fk: 'gz-resend-send', disabled: r.sending || null}))));
}
void stampWord;
