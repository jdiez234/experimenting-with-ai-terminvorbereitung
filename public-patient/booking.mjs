// Buchung „Termin zuerst“ (docs/R12-JOURNEYS.md Z1, Z7, Z8; Vertrag: docs/API.md „Ergänzung Runde 12“).
// Vier Abschnitte, je Bildschirm ein Gedanke (RD1-5): Vorab (Warnzeichen-Tor, Für wen) → Anliegen (Stelle, kurze Fragen) → Termin → Ihre Daten. Die Buchung fragt nur, was die Terminlogik
// braucht; Verlauf, Alltag, Stärke und Ziel gehören in die Vorbereitung. Sperrgründe (Warnzeichen, Unfall, unklare Versicherung …)
// wirken unverändert: Dann gibt es keine Direktangebote, sondern Terminwunsch oder Rückruf. Kein Modellaufruf.
import {S, hooks, h, btn, linkBtn, notice, busy, gzIcon, progressLine, progressAside, pageHead, choiceField, textField, birthField, formErrors, slotPicker, apptMini, emptyState, skeleton, uid,
  escalationPanel, gateChoice, signList, answerButton, forWhomLine, clearFieldError, urgentSentNotice} from './kit.mjs';
import {api, memo} from './api.mjs';
import {BOOK_STEPS, BOOK_FIELDS, BOOK_TITLES, BOOK_STEP_NAMES, bookLabel, validateBooking, patchOf, parseBirth, errorText, longDay, timeWord, durationWord,
  PATH_TEXT, WEEKDAYS, DAYTIMES, preferenceOf, UNKNOWN, fieldDef, devWordsIn, plainWords, signOptions, valuesFromIntake, dayWord} from './model.mjs';

const go = (route, opts) => hooks.go(route, opts);
const render = opts => hooks.render(opts);
const B = () => S.book;
const today = () => S.settings?.demoDate ?? new Date().toISOString().slice(0, 10);
const testRun = () => (S.settings?.testRun?.active ? S.settings.testRun : null);
const newToken = () => (globalThis.crypto?.randomUUID?.() ?? `t-${Date.now()}-${Math.random().toString(16).slice(2)}`);
const optionsOf = field => fieldDef(S.fields, field)?.options ?? [];
const bookedFor = () => B()?.values['identity.bookedFor'] ?? 'selbst';
// Personen des Kontos (angemeldete Person und Angehörige). „Für mich“ ist immer die angemeldete Person (ownerId), nie die
// zuletzt angesehene (RP1-1). bound: Der Vorgang gehört zu einer Person des Kontos – Name und Geburtsdatum sind bekannt.
const persons = () => (S.session ? (S.session.state?.persons ?? []) : []);
const ownerPerson = () => persons().find(p => p.relation === 'selbst') ?? null;
const personOf = () => persons().find(p => p.id === B()?.personId) ?? null;
const bound = () => Boolean(S.session && personOf());
const personName = () => { const p = personOf(); if (p) return p.relation === 'selbst' && persons().length < 2 ? null : p.name; const n = String(B()?.values['identity.name'] ?? '').trim(); return bookedFor() !== 'selbst' && n ? n : null; };

// ---------------------------------------------------------------- Zustand (nur dieses Fenster)

function fresh() {
  const values = {unknown: [], 'identity.bookedFor': 'selbst'};
  let personId = null;
  if (S.session) {
    personId = (S.session.state?.persons ?? []).find(p => p.relation === 'selbst')?.id ?? S.session.state?.session?.ownerId ?? null;
    const mail = S.session.state?.account?.email;
    if (mail) values['identity.contact.email'] = mail;
  }
  return {values, personId, syncedPerson: undefined, personTouched: false, intakeId: null, intake: null, slots: null, day: null, picked: null, clientToken: null, privacyAck: false, consent: false, mode: 'buchen', showSigns: false,
    filters: {weekdays: [], daytime: 'egal', earliest: ''}, errors: [], serverError: null, saving: false, dir: 'next', escalation: null, sent: null};
}
const KEEP = ['values', 'personId', 'syncedPerson', 'personTouched', 'intakeId', 'day', 'picked', 'clientToken', 'privacyAck', 'consent', 'mode', 'showSigns', 'filters', 'sent'];
const persist = () => { const b = B(); if (b) memo.setJson('book', Object.fromEntries(KEEP.map(k => [k, b[k]]))); };
export const clearBooking = () => { S.book = null; memo.set('book', null); };
function restore() {
  const saved = memo.json('book');
  if (!saved || typeof saved !== 'object' || typeof saved.values !== 'object') return false;
  S.book = {...fresh(), ...Object.fromEntries(KEEP.filter(k => saved[k] !== undefined).map(k => [k, saved[k]]))};
  return true;
}
export const bookingAlive = () => Boolean(S.book) || Boolean(memo.json('book'));

function step(to, dir = 'next', opts = {}) {
  const b = B();
  if (b) { b.dir = dir; b.errors = []; b.serverError = null; persist(); }
  go({view: 'book', step: to}, opts);
}

// ---------------------------------------------------------------- Server

function take(result) {
  const b = B();
  const extra = result.extra ?? {};
  if (extra.intakeId && !b.intakeId) b.intakeId = extra.intakeId;
  const intake = (result.state?.intakes ?? []).find(i => i.id === b.intakeId) ?? null;
  if (intake) b.intake = intake;
  if (result.state?.patient && S.session) S.session.state = result.state;
  const esc = extra.escalation ?? intake?.escalation ?? null;
  if (esc?.unified) b.escalation = esc;
  return extra;
}
async function ensureIntake() {
  const b = B();
  if (b.intakeId) return;
  take(await api.action('startIntake', {kind: 'beschwerden', mode: 'termin_zuerst', ...(bound() ? {personId: b.personId} : {})}));
  b.syncedPerson = bound() ? b.personId : null;
  persist();
}
// Person des Vorgangs mit dem Server abgleichen: Person des Kontos über personId; eine neue Person über identity.bookedFor.
async function syncPerson() {
  const b = B();
  await ensureIntake();
  const want = bound() ? b.personId : null;
  if (want && b.syncedPerson !== want) take(await api.action('updateIntake', {intakeId: b.intakeId, personId: want}));
  b.syncedPerson = want;
  persist();
}
async function save(fields) {
  const b = B();
  await ensureIntake();
  const patch = patchOf(fields, b.values);
  if (!Object.keys(patch).length) return {};
  const extra = take(await api.action('updateIntake', {intakeId: b.intakeId, patch}));
  persist();
  return extra;
}
const escalatedNow = () => { const b = B(); return b?.intake?.status === 'eskaliert' || (b?.intake?.flags ?? []).some(x => x.code === 'dringlich') || Boolean(b?.escalation?.unified); };

async function loadSlots({more = false} = {}) {
  const b = B();
  if (b.loading) return;
  b.loading = true; busy(true);
  try {
    const payload = {intakeId: b.intakeId, perDay: 6, limit: 5, preference: preferenceOf(b.filters), ...(b.consent ? {consent: true} : {}), ...(more && b.slots?.nextFrom ? {from: b.slots.nextFrom} : {})};
    const extra = take(await api.action('offerSlots', payload));
    const groups = groupsOf(extra);
    b.slots = {groups: more ? mergeGroups(b.slots?.groups ?? [], groups) : groups, nextFrom: extra.nextFrom ?? null, code: groups.length ? null : (extra.code ?? 'KEIN_TERMIN'), reason: extra.reason ?? null,
      typeSentence: extra.typeSentence ?? b.slots?.typeSentence ?? null, typeLabel: extra.typeLabel ?? null, durationMinutes: extra.durationMinutes ?? null, missing: extra.missing ?? [], error: null};
    if (more && groups.length) b.day = groups[0].date;
    if (!b.slots.groups.some(g => g.date === b.day)) b.day = b.slots.groups[0]?.date ?? null;
    if (b.picked && !b.slots.groups.some(g => g.date === b.picked.date && g.slots.some(sl => sl.start === b.picked.start))) b.picked = null;
  } catch (error) {
    b.slots = {groups: more ? b.slots?.groups ?? [] : [], nextFrom: null, code: 'FEHLER', reason: null, error: errorText(error, 'load'), missing: []};
  } finally { b.loading = false; busy(false); }
  persist();
}
// Angebote nach Tagen: groups vom Server; sonst aus offers gruppiert.
export function groupsOf(extra) {
  if (Array.isArray(extra?.groups) && extra.groups.length) return extra.groups.map(g => ({date: g.date, slots: (g.slots ?? []).map(sl => ({start: sl.start, end: sl.end ?? null}))})).filter(g => g.slots.length);
  const map = new Map();
  for (const o of extra?.offers ?? []) { if (!o?.date || !o?.start) continue; if (!map.has(o.date)) map.set(o.date, []); map.get(o.date).push({start: o.start, end: o.end ?? null}); }
  return [...map.entries()].sort(([a], [c]) => a.localeCompare(c)).map(([date, slots]) => ({date, slots: slots.sort((x, y) => x.start.localeCompare(y.start))}));
}
export function mergeGroups(a, b) {
  const map = new Map(a.map(g => [g.date, g]));
  for (const g of b) if (!map.has(g.date)) map.set(g.date, g);
  return [...map.values()].sort((x, y) => x.date.localeCompare(y.date));
}

// ---------------------------------------------------------------- Einstieg und Verteiler

export function beginBooking() {
  S.book = fresh();
  memo.set('book', null);
  const needAck = testRun() && memo.get('ack') !== '1';
  go({view: 'book', step: needAck ? 'hinweis' : 'start'}, {replace: location.hash === '#/buchen'});
}

let shownStep = null;
export function renderBooking(route) {
  if (route.fresh) { setTimeout(beginBooking, 0); return skeleton(); }
  if (!S.book && !restore()) {
    if (route.step === 'hinweis' || route.step === 'start') S.book = fresh();
    else { setTimeout(() => go({view: 'book', step: 'start'}, {replace: true}), 0); return skeleton(); }
  }
  const b = B();
  const view = {hinweis: viewNotice, start: viewGate, person: viewPerson, zeichen: viewSigns, stelle: viewRegion, anliegen: viewConcern, termin: viewSlots, daten: viewData, dringend: viewUrgent, gesendet: viewSent}[route.step];
  if (!view) { setTimeout(() => go({view: 'book', step: 'start'}, {replace: true}), 0); return skeleton(); }
  // Ohne die Angaben der Vorstufe geht es an den Anfang zurück (z. B. direkt aufgerufene Adresse).
  if (['stelle', 'anliegen', 'termin', 'daten', 'dringend'].includes(route.step) && !b.intakeId) { setTimeout(() => go({view: 'book', step: 'start'}, {replace: true}), 0); return skeleton(); }
  if (route.step === 'daten' && b.mode === 'buchen' && !b.picked) { setTimeout(() => go({view: 'book', step: 'termin'}, {replace: true}), 0); return skeleton(); }
  const node = view();
  // Bewegung nur beim Schrittwechsel (aus der Gehrichtung), nicht bei jeder Auswahl.
  if (shownStep !== route.step) { node.classList.add('gz-enter'); if (b.dir === 'back') node.classList.add('gz-enter--back'); }
  shownStep = route.step;
  b.dir = 'next';
  return node;
}

const SECTION_OF = {start: 'start', person: 'start', zeichen: 'start', stelle: 'anliegen', anliegen: 'anliegen'};
// Rahmen eines Schritts: Fortschritt, Inhalt, Begleitspalte (ab 1024 px, nur Zusatz).
function frame(stepKey, ...children) {
  const b = B();
  const index = BOOK_STEPS.indexOf(SECTION_OF[stepKey] ?? stepKey);
  const aside = h('aside', {class: 'gz-aside', 'aria-hidden': 'true'},
    h('div', {class: 'gz-aside-card'}, h('h2', null, 'Ihr Weg zum Termin'), progressAside({steps: BOOK_STEP_NAMES, current: index}),
      b.picked ? h('p', null, h('strong', null, 'Gewählt: '), `${longDay(b.picked.date)} · ${timeWord(b.picked.start)}`) : null),
    h('div', {class: 'gz-aside-card'}, h('h2', null, 'Gut zu wissen'), h('p', null, 'Buchen dauert etwa zwei Minuten. Ihre Beschwerden beschreiben Sie danach in Ruhe – oder beim Termin.')));
  return h('div', {class: 'gz-layout', 'data-fk': `gz-book-${stepKey}`, 'data-step': stepKey},
    h('div', {class: 'pt-stack'}, progressLine({steps: BOOK_STEP_NAMES, current: index, text: `Schritt ${index + 1} von ${BOOK_STEPS.length} · ${BOOK_STEP_NAMES[index]}`}), ...children), aside);
}
const serverError = () => (B().serverError ? notice({tone: 'danger', role: 'alert', fk: 'pt-server-error', focusable: true, title: 'Das hat nicht geklappt.', text: B().serverError}) : null);

// ---------------------------------------------------------------- Vorab: Hinweis der Testumgebung (einmal je Fenster)

function viewNotice() {
  const t = testRun();
  const privacy = S.settings?.privacy ?? t?.privacy ?? null;
  return h('div', {class: 'pt-stack', 'data-fk': 'gz-book-hinweis'},
    pageHead({title: BOOK_TITLES.hinweis, kicker: t?.label ?? 'Testversion'}),
    notice({tone: 'warn', fk: 'gz-test-ack-text', title: 'Bitte nur erfundene Angaben.', text: 'Geben Sie keinen echten Namen, kein echtes Geburtsdatum und nichts über Ihre eigene Gesundheit ein. Denken Sie sich eine Person aus.'}),
    h('ul', {class: 'pt-list'}, h('li', null, 'Es wird kein echter Termin gebucht.'), h('li', null, t?.sendNotice ?? 'Es wird nichts versendet.'), h('li', null, 'Ihre Angaben werden nach der Testsitzung gelöscht.')),
    privacy?.text ? h('details', {class: 'pt-details'}, h('summary', null, privacy.title ?? 'Was passiert mit meinen Angaben?'), h('p', null, privacy.text)) : null,
    h('div', {class: 'pt-bar'},
      btn({label: 'Zurück', fk: 'gz-back', onClick: () => go({view: 'home'})}),
      btn({label: 'Verstanden – ich gebe nur erfundene Angaben ein', variant: 'primary', fk: 'gz-test-ack', onClick: () => { memo.set('ack', '1'); step('start', 'next', {replace: true}); }})));
}

// ---------------------------------------------------------------- B1: Vorab – Warnzeichen-Tor, dann „Für wen“, bei Bedarf die Liste

// Ein Gedanke je Bildschirm (RD1-5): Tor (eine Frage, zwei Antworten) → Für wen → nur nach „Ja oder unsicher“ die Liste.
// Warnzeichen je Altersgruppe aus den Regeln des Servers (Wortlaut unverändert; Kinder-Punkte nur bei „Für mein Kind“).
const urgentOptions = () => signOptions(S.rules, {child: bookedFor() === 'kind', fallback: optionsOf('concern.urgentSigns')});
const NONE_LABEL = () => S.rules?.urgentSigns?.none?.label ?? 'Nein, heute nichts davon';
const signsOf = () => { const s = B().values['concern.urgentSigns']; return Array.isArray(s) ? s : []; };
const signsUnknown = () => (B().values.unknown ?? []).includes('concern.urgentSigns');
const gateAnswer = () => (B().showSigns ? 'list' : signsOf().length === 1 && signsOf()[0] === 'keine' ? 'none' : null);

function viewGate() {
  const b = B();
  const why = fieldDef(S.fields, 'concern.urgentSigns')?.prepWhy ?? 'Bei diesen Anzeichen sollten Sie nicht auf einen Termin warten. Wir zeigen Ihnen dann, wen Sie anrufen.';
  return frame('start',
    pageHead({title: BOOK_TITLES.start, lead: 'Zum Beispiel Atemnot, plötzliche Lähmung oder Fieber. Das gilt für Sie oder die Person, für die Sie buchen.', id: 'gz-gate-h'}),
    serverError(),
    gateChoice({noneLabel: NONE_LABEL(), noneSub: 'Weiter zur Buchung', value: gateAnswer(), labelledBy: 'gz-gate-h', disabled: b.saving,
      onNone: () => { b.values['concern.urgentSigns'] = ['keine']; b.values.unknown = (b.values.unknown ?? []).filter(x => x !== 'concern.urgentSigns'); b.showSigns = false; b.escalation = null; step('person'); },
      onList: () => { if (gateAnswer() === 'none') b.values['concern.urgentSigns'] = undefined; b.showSigns = true; step('person'); }}),
    h('details', {class: 'pt-why'}, h('summary', null, 'Warum fragen wir das?'), h('p', null, why)),
    h('p', null, linkBtn({label: 'Zur Startseite', fk: 'gz-back', onClick: () => go({view: 'home'})})));
}

// Für wen (RP1-1): Mit Konto stehen die Personen des Kontos mit Namen zur Wahl; „Für mich“ ist immer die angemeldete Person.
function viewPerson() {
  const b = B();
  const v = b.values;
  const list = persons();
  const owner = list.find(p => p.relation === 'selbst') ?? null;
  const pick = async (kind, person = null) => {
    if (b.saving) return;
    const before = `${v['identity.bookedFor']}|${b.personId ?? ''}`;
    v['identity.bookedFor'] = kind; b.personId = person?.id ?? null;
    if (before !== `${kind}|${b.personId ?? ''}`) { b.slots = null; b.picked = null; if (b.showSigns) v['concern.urgentSigns'] = undefined; }
    persist();
    if (b.showSigns) { step('zeichen'); return; }
    await leaveStart('stelle');
  };
  const chosen = (kind, id = null) => (b.personTouched && v['identity.bookedFor'] === kind && (b.personId ?? null) === id ? true : null);
  const tap = (kind, person) => () => { b.personTouched = true; pick(kind, person); };
  const answers = owner
    ? [answerButton({title: 'Für mich', sub: owner.name, fk: 'gz-opt-bookedFor-selbst', pressed: chosen('selbst', owner.id), disabled: b.saving, onClick: tap('selbst', owner)}),
      ...list.filter(p => p.relation !== 'selbst').map(p => answerButton({title: `Für ${p.name}`, sub: p.relation === 'kind' ? 'Ihr Kind' : 'Angehörige Person in Ihrem Konto', fk: `gz-opt-person-${p.id}`, pressed: chosen(p.relation === 'kind' ? 'kind' : 'andere', p.id), disabled: b.saving, onClick: tap(p.relation === 'kind' ? 'kind' : 'andere', p)})),
      answerButton({title: 'Für ein weiteres Kind', sub: 'Steht noch nicht in Ihrem Konto', fk: 'gz-opt-bookedFor-kind', pressed: chosen('kind'), disabled: b.saving, onClick: tap('kind', null)}),
      answerButton({title: 'Für eine andere Person', sub: 'Zum Beispiel Partnerin, Partner oder Eltern', fk: 'gz-opt-bookedFor-andere', pressed: chosen('andere'), disabled: b.saving, onClick: tap('andere', null)})]
    : [answerButton({title: 'Für mich', fk: 'gz-opt-bookedFor-selbst', pressed: chosen('selbst'), disabled: b.saving, onClick: tap('selbst', null)}),
      answerButton({title: 'Für mein Kind', fk: 'gz-opt-bookedFor-kind', pressed: chosen('kind'), disabled: b.saving, onClick: tap('kind', null)}),
      answerButton({title: 'Für eine andere Person', sub: 'Zum Beispiel Partnerin, Partner oder Eltern', fk: 'gz-opt-bookedFor-andere', pressed: chosen('andere'), disabled: b.saving, onClick: tap('andere', null)})];
  return frame('person',
    pageHead({title: BOOK_TITLES.person, id: 'gz-person-h'}),
    serverError(),
    h('div', {class: 'gz-answers', role: 'group', 'aria-labelledby': 'gz-person-h', 'data-fk': 'gz-field-bookedFor'}, ...answers),
    h('p', null, linkBtn({label: 'Zurück', fk: 'gz-back', onClick: () => step('start', 'back')})));
}

function viewSigns() {
  const b = B();
  const v = b.values;
  const who = bookedFor();
  const gateError = b.errors.find(e => e.field === 'concern.urgentSigns');
  const change = ({value, unknown, changed}) => {
    v['concern.urgentSigns'] = value.length ? value : undefined;
    v.unknown = unknown ? [...(v.unknown ?? []).filter(x => x !== 'concern.urgentSigns'), 'concern.urgentSigns'] : (v.unknown ?? []).filter(x => x !== 'concern.urgentSigns');
    b.errors = []; persist();
    render({keepFocus: `[data-fk="gz-sign-${changed}"]`});
  };
  const none = async () => { v['concern.urgentSigns'] = ['keine']; v.unknown = (v.unknown ?? []).filter(x => x !== 'concern.urgentSigns'); b.showSigns = false; b.escalation = null; await leaveStart('stelle'); };
  return frame('zeichen',
    forWhomLine(personName()),
    pageHead({title: BOOK_TITLES.zeichen, lead: who === 'kind' ? 'Wählen Sie alles aus, was heute auf Ihr Kind zutrifft.' : who === 'andere' ? 'Wählen Sie alles aus, was heute auf die Person zutrifft.' : 'Wählen Sie alles aus, was heute zutrifft.'}),
    formErrors(gateError ? [gateError] : [], () => 'signs'), serverError(),
    h('div', {id: 'wrap-signs'}, signList({options: urgentOptions(), value: signsOf(), unknown: signsUnknown(), onChange: change, onNone: none, noneLabel: NONE_LABEL(), error: gateError?.text ?? null, errorId: 'gz-gate-err'})),
    signsUnknown() ? h('p', {class: 'pt-hint'}, 'Wenn Sie unsicher sind und es schlimmer wird: 112 oder 116 117.') : null,
    signsOf().some(x => x !== 'keine') ? h('p', {class: 'pt-hint', 'data-fk': 'gz-signs-next'}, b.intake?.escalation?.flow?.beforeNext ?? 'Auf der nächsten Seite steht, was Sie jetzt tun.') : null,
    h('div', {class: 'pt-bar'},
      btn({label: 'Zurück', fk: 'gz-back', onClick: () => step('person', 'back')}),
      btn({label: 'Weiter', variant: 'primary', fk: 'gz-next', disabled: b.saving || null, onClick: () => leaveStart('stelle')})));
}

// Speichert Person und Warnzeichen; danach geht es zur Stelle – oder, bei einem Warnzeichen, zur Seite „Bitte warten Sie nicht“.
async function leaveStart(next = 'stelle') {
  const b = B();
  const v = b.values;
  if (b.saving) return;
  const signs = v['concern.urgentSigns'];
  const answered = (Array.isArray(signs) && signs.length) || signsUnknown();
  if (!answered) {
    if (!b.showSigns) { step('start', 'back'); return; }
    b.errors = [{field: 'concern.urgentSigns', text: `Bitte wählen Sie ein Warnzeichen, „${NONE_LABEL()}“ oder „Weiß ich nicht“.`}]; render({focus: '[data-fk="pt-errors"]'}); return;
  }
  b.saving = true; b.serverError = null; busy(true);
  try {
    b.escalation = null;
    await syncPerson();
    await save(bound() ? ['concern.urgentSigns'] : BOOK_FIELDS.start);
    b.saving = false; busy(false);
    const urgent = Array.isArray(signs) && signs.some(x => x !== 'keine');
    if (urgent || escalatedNow()) step('dringend'); else step(next);
  } catch (error) {
    b.saving = false; busy(false);
    b.serverError = errorText(error);
    render({focus: '[data-fk="pt-server-error"]'});
  }
}

// ---------------------------------------------------------------- Z8: ein Eskalationswortlaut (Quelle: escalation.unified und escalation.flow des Servers)

// Der Block selbst steht in kit.mjs (escalationPanel) – derselbe für Buchung, „Nach einer Behandlung geht es mir schlechter“
// und Vorbereitung. escalationBox bleibt als Name für bestehende Aufrufer.
export const escalationBox = (escalation, opts = {}) => escalationPanel(escalation, opts);

function viewUrgent() {
  const b = B();
  const u = b.escalation?.unified ?? null;
  const flow = b.escalation?.flow ?? b.intake?.escalation?.flow ?? null;
  const sendUrgent = async () => {
    if (b.saving) return;
    b.saving = true; b.serverError = null; busy(true);
    // R3-2: Angemeldete sehen die Meldung danach sofort in „Mein Bereich“.
    try { take(await api.action('submitIntake', {intakeId: b.intakeId})); b.sent = 'dringend'; persist(); if (S.session) await hooks.refresh?.({quiet: true}); }
    catch (error) { b.serverError = error.code === 'INTAKE_SUBMITTED' ? null : errorText(error, 'submit'); if (error.code === 'INTAKE_SUBMITTED') b.sent = 'dringend'; }
    finally { b.saving = false; busy(false); render({focus: b.serverError ? '[data-fk="pt-server-error"]' : '[data-fk="gz-urgent-sent"]'}); }
  };
  const undo = async () => {
    b.values['concern.urgentSigns'] = undefined; b.escalation = null; b.showSigns = true; b.sent = null; persist();
    step('zeichen', 'back', {replace: true});
  };
  const sent = b.sent === 'dringend';
  const anonymous = flow?.anonymous ?? !(bound() || b.values['identity.name']);
  const after = flow?.afterSend ?? {title: anonymous ? 'Ihre Angaben sind ohne Namen bei der Praxis angekommen.' : 'Ihre Angaben sind bei der Praxis.', lines: ['Das Team sieht sie erst, wenn es sie öffnet. Bitte warten Sie nicht darauf.']};
  const panel = escalationPanel(b.escalation);
  return h('div', {class: 'pt-stack', 'data-fk': 'gz-book-dringend'},
    panel,
    h('p', {'data-fk': 'gz-urgent-no-offer'}, 'Über diese Seite bekommen Sie jetzt keinen Terminvorschlag.'),
    serverError(),
    sent ? urgentSentNotice(after, {said: panel.textContent}) : null,
    h('div', {class: 'gz-actions'},
      sent ? null : btn({label: flow?.sendLabel ?? u?.send ?? 'Zusätzlich an die Praxis senden (ersetzt keinen Anruf)', fk: 'gz-urgent-send', disabled: b.saving || null, onClick: sendUrgent}),
      sent || !flow?.sendNote ? null : h('p', {class: 'pt-hint', 'data-fk': 'gz-urgent-send-note'}, flow.sendNote),
      sent ? btn({label: 'Zur Startseite', fk: 'gz-home', onClick: () => { clearBooking(); go({view: 'home'}); }}) : linkBtn({label: 'Ich habe mich vertippt – zurück zur Liste', fk: 'gz-urgent-undo', onClick: undo})));
}

// ---------------------------------------------------------------- B2: Anliegen – erst die Stelle (ein Tipp), dann die kurzen Fragen zur Terminart

const treated = () => Boolean(B()?.intake?.personHistory?.treated);
function concernFields() {
  const v = B().values;
  const fields = [];
  if (!bound()) fields.push('identity.returning');
  else if (treated()) fields.push('identity.sameConcern');
  fields.push('identity.insurance', 'identity.accident');
  if (v['identity.accident'] === 'anderer') fields.push('concern.since');
  return fields;
}
const ID_OF = {'concern.region': 'region', 'identity.returning': 'returning', 'identity.sameConcern': 'sameConcern', 'identity.insurance': 'insurance', 'identity.accident': 'accident', 'concern.since': 'since', 'identity.name': 'name', 'identity.birthDate': 'birth',
  'identity.contact.email': 'email', 'identity.contact.mobile': 'mobile', 'identity.representative.name': 'repname', 'identity.representative.relation': 'relation', privacy: 'privacy'};
const idOf = field => ID_OF[field] ?? field;
const fkValue = value => String(value).replace(/[^\p{L}\p{N}_-]/gu, '_');

function viewRegion() {
  const b = B();
  const v = b.values;
  const who = bookedFor();
  const current = (v.unknown ?? []).includes('concern.region') ? UNKNOWN : v['concern.region'] ?? null;
  const pick = async value => {
    if (b.saving) return;
    if (value === UNKNOWN) { v.unknown = [...(v.unknown ?? []).filter(x => x !== 'concern.region'), 'concern.region']; delete v['concern.region']; }
    else { v['concern.region'] = value; v.unknown = (v.unknown ?? []).filter(x => x !== 'concern.region'); }
    b.slots = null; b.picked = null; b.saving = true; b.serverError = null; busy(true); persist();
    try { await save(['concern.region']); b.saving = false; busy(false); step('anliegen'); }
    catch (error) { b.saving = false; busy(false); b.serverError = errorText(error); render({focus: '[data-fk="pt-server-error"]'}); }
  };
  const options = [...optionsOf('concern.region'), {value: UNKNOWN, label: 'Mehrere Stellen oder weiß nicht'}];
  return frame('stelle',
    forWhomLine(personName()),
    pageHead({title: bookLabel('concern.region', who), lead: 'Die genaue Stelle zeigen Sie später in der Vorbereitung.', id: 'gz-region-h'}),
    serverError(),
    h('div', {class: 'gz-answers gz-answers--grid', role: 'group', 'aria-labelledby': 'gz-region-h', id: 'wrap-region', 'data-fk': 'gz-field-region'},
      ...options.map(o => answerButton({title: o.label, fk: `gz-opt-region-${fkValue(o.value)}`, pressed: current === o.value ? true : null, quiet: o.value === UNKNOWN, disabled: b.saving, onClick: () => pick(o.value)}))),
    h('p', null, linkBtn({label: 'Zurück', fk: 'gz-back', onClick: () => step(b.showSigns ? 'zeichen' : 'person', 'back')})));
}

function viewConcern() {
  const b = B();
  const v = b.values;
  const who = bookedFor();
  if (bound() && !v['identity.insurance']) { const known = valuesFromIntake(b.intake)['identity.insurance']; if (['GKV', 'PKV', 'selbstzahler'].includes(known)) v['identity.insurance'] = known; }
  const err = field => b.errors.find(e => e.field === field)?.text ?? null;
  const set = (field, id) => value => {
    if (value === UNKNOWN) { v.unknown = [...(v.unknown ?? []).filter(x => x !== field), field]; delete v[field]; }
    else { v[field] = value; v.unknown = (v.unknown ?? []).filter(x => x !== field); }
    b.errors = b.errors.filter(e => e.field !== field); b.slots = null; b.picked = null; persist();
    render({keepFocus: `[data-fk="gz-opt-${id}-${fkValue(value)}"]`});
  };
  const valueOf = field => ((v.unknown ?? []).includes(field) ? UNKNOWN : v[field] ?? null);
  const fields = concernFields();
  const returning = fields.includes('identity.returning') ? choiceField({id: 'returning', label: bookLabel('identity.returning', who), layout: 'row', error: err('identity.returning'), value: valueOf('identity.returning'), onChange: set('identity.returning', 'returning'), options: optionsOf('identity.returning')}) : null;
  const same = fields.includes('identity.sameConcern') ? choiceField({id: 'sameConcern', label: bookLabel('identity.sameConcern', who), layout: 'row', error: err('identity.sameConcern'), value: valueOf('identity.sameConcern'), onChange: set('identity.sameConcern', 'sameConcern'),
    options: [{value: 'ja', label: 'Ja, dieselben'}, {value: 'nein', label: 'Nein, etwas Neues'}]}) : null;
  const insurance = choiceField({id: 'insurance', label: bookLabel('identity.insurance', who), quiet: ['unklar'], error: err('identity.insurance'), value: valueOf('identity.insurance'), onChange: set('identity.insurance', 'insurance'),
    options: optionsOf('identity.insurance').map(o => (o.value === 'unklar' ? {...o, label: 'Weiß ich nicht'} : o)), hint: 'Davon hängt ab, welche Termine Sie hier direkt buchen können.'});
  const accident = choiceField({id: 'accident', label: bookLabel('identity.accident', who), quiet: ['unklar'], error: err('identity.accident'), value: valueOf('identity.accident'), onChange: set('identity.accident', 'accident'),
    options: optionsOf('identity.accident').map(o => (o.value === 'unklar' ? {...o, label: 'Weiß ich nicht'} : o))});
  const since = v['identity.accident'] === 'anderer' ? choiceField({id: 'since', label: bookLabel('concern.since', who), layout: 'grid', quiet: [UNKNOWN], error: err('concern.since'), value: valueOf('concern.since'), onChange: set('concern.since', 'since'),
    options: [...optionsOf('concern.since'), {value: UNKNOWN, label: 'Weiß ich nicht'}]}) : null;
  const knownHint = v['identity.returning'] === 'ja' && !S.session ? notice({tone: 'info', fk: 'gz-returning-hint', title: 'Sie haben schon ein Konto?', children: [
    h('p', null, 'Mit Anmeldung müssen Sie nichts doppelt eingeben. Sie können auch ohne Anmeldung weitermachen.'),
    linkBtn({label: 'Anmelden', fk: 'gz-returning-login', onClick: () => go({view: 'login'})})]}) : null;
  const count = fields.filter(f => f !== 'concern.since').length;
  return frame('anliegen',
    forWhomLine(personName()),
    pageHead({title: BOOK_TITLES.anliegen, lead: `${{2: 'Zwei', 3: 'Drei', 4: 'Vier'}[count] ?? 'Ein paar'} kurze Fragen. Danach sehen Sie freie Termine.`}),
    formErrors(b.errors, idOf), serverError(),
    h('form', {class: 'pt-stack gz-questions', novalidate: true, onsubmit: e => { e.preventDefault(); leaveConcern(); }},
      returning, knownHint, same, insurance, accident, since,
      h('div', {class: 'pt-bar'},
        btn({label: 'Zurück', fk: 'gz-back', onClick: () => step('stelle', 'back')}),
        btn({label: 'Termine zeigen', variant: 'primary', type: 'submit', fk: 'gz-next', disabled: b.saving || null}))));
}

async function leaveConcern() {
  const b = B();
  const v = b.values;
  if (b.saving) return;
  const fields = concernFields();
  const has = f => (v.unknown ?? []).includes(f) || (v[f] !== undefined && v[f] !== null && v[f] !== '');
  if (!has('concern.region')) { step('stelle', 'back'); return; }
  // „Dieselben Beschwerden?“ ist freiwillig (Vertrag); alle anderen Fragen braucht die Terminlogik.
  b.errors = fields.filter(f => f !== 'identity.sameConcern' && !has(f)).map(f => ({field: f, text: `Bitte wählen Sie eine Antwort: ${bookLabel(f, bookedFor())}`}));
  if (b.errors.length) { render({focus: '[data-fk="pt-errors"]'}); return; }
  b.saving = true; b.serverError = null; busy(true);
  try {
    await save(['concern.region', ...fields.filter(f => has(f))]);
    b.slots = null; b.picked = null;
    await loadSlots();
    b.saving = false; busy(false);
    if (escalatedNow() || b.slots?.code === 'ESKALIERT') step('dringend'); else step('termin');
  } catch (error) {
    b.saving = false; busy(false);
    b.serverError = errorText(error);
    render({focus: '[data-fk="pt-server-error"]'});
  }
}

// ---------------------------------------------------------------- B3: Termin wählen

const pickedSentence = (picked, slots) => (picked ? `${longDay(picked.date)}, ${timeWord(picked.start)}${slots?.durationMinutes ? ` (${durationWord(slots.durationMinutes)})` : ''}` : null);

function viewSlots() {
  const b = B();
  if (!b.slots) { if (!b.loading) loadSlots().then(() => render({focusTitle: true})); return frame('termin', forWhomLine(personName()), pageHead({title: BOOK_TITLES.termin}), skeleton('Freie Termine werden geladen …')); }
  const sl = b.slots;
  const path = b.intake?.path ?? {};
  const has = sl.groups.length > 0;
  const reload = async keep => { b.picked = null; await loadSlots(); render({keepFocus: keep}); };
  const filters = h('div', {class: 'gz-filter', 'data-fk': 'gz-filter'},
    h('fieldset', null, h('legend', {class: 'pt-label pt-label--small'}, 'An welchen Tagen können Sie?'),
      h('div', {class: 'pt-inline-choices'}, ...WEEKDAYS.map(([code, label]) => h('label', {class: 'pt-choice'},
        h('input', {type: 'checkbox', 'data-fk': `gz-weekday-${code}`, checked: b.filters.weekdays.includes(code) || null, onchange: e => { b.filters.weekdays = e.target.checked ? [...b.filters.weekdays, code] : b.filters.weekdays.filter(x => x !== code); reload(`[data-fk="gz-weekday-${code}"]`); }}), h('span', null, label))))),
    h('fieldset', null, h('legend', {class: 'pt-label pt-label--small'}, 'Welche Tageszeit?'),
      h('div', {class: 'pt-inline-choices'}, ...DAYTIMES.map(([code, label]) => h('label', {class: 'pt-choice'},
        h('input', {type: 'radio', name: 'gz-daytime', value: code, 'data-fk': `gz-daytime-${code}`, checked: b.filters.daytime === code || null, onchange: () => { b.filters.daytime = code; reload(`[data-fk="gz-daytime-${code}"]`); }}), h('span', null, label))))));
  const alternatives = (primary = false) => h('div', {class: 'pt-two', 'data-fk': 'gz-alternatives'},
    btn({label: 'Terminwunsch senden', variant: primary ? 'primary' : 'secondary', fk: 'gz-request', onClick: () => { b.mode = 'anfrage'; step('daten'); }}),
    btn({label: 'Rückruf erbitten', fk: 'gz-callback', onClick: () => { b.mode = 'rueckruf'; step('daten'); }}));

  let body;
  if (sl.error) {
    body = [notice({tone: 'warn', role: 'alert', fk: 'gz-slots-error', title: 'Die freien Termine konnten nicht geladen werden.', text: sl.error}),
      btn({label: 'Erneut versuchen', variant: 'primary', fk: 'gz-retry', onClick: async () => { b.slots = null; render(); }})];
  } else if (sl.code === 'ZUSTIMMUNG' && !b.consent) {
    // Kosten als eine Entscheidung (nur PKV/Selbstzahler): „Einverstanden“ oder gleich groß die Alternative.
    body = [h('section', {class: 'gz-card', 'data-fk': 'gz-cost', 'aria-labelledby': 'gz-cost-h'}, h('h2', {id: 'gz-cost-h'}, 'Kosten'),
      h('p', null, plainHint(path.costNote ?? PATH_TEXT[path.code]?.hint ?? sl.reason ?? 'Für diesen Termin entstehen Kosten, die Sie selbst tragen oder mit Ihrer Versicherung abrechnen.')),
      h('div', {class: 'pt-two'},
        btn({label: 'Einverstanden – Termine zeigen', variant: 'primary', fk: 'gz-consent', onClick: async () => { b.consent = true; b.slots = null; persist(); await loadSlots(); render({focusTitle: true}); }}),
        btn({label: PATH_TEXT[path.code]?.alternative ?? 'Erst mit der Praxis sprechen', fk: 'gz-talk-first', onClick: () => { b.mode = 'rueckruf'; step('daten'); }})),
      h('p', {class: 'pt-hint'}, 'Ohne Einverständnis buchen wir keinen Termin. Ein Rückruf geht trotzdem.'))];
  } else if (sl.code === 'ANGABEN_FEHLEN') {
    body = [notice({tone: 'info', fk: 'gz-slots-missing', title: 'Es fehlt noch eine Antwort.', text: 'Bitte beantworten Sie die Fragen zu Ihrem Anliegen. Danach sehen Sie die freien Termine.'}),
      btn({label: 'Zu den Fragen', variant: 'primary', fk: 'gz-to-concern', onClick: () => step('anliegen', 'back')})];
  } else if (!has) {
    const empty = sl.code === 'KEIN_TERMIN';
    body = [emptyState({mark: 'calendar', fk: 'gz-no-slots', title: empty ? 'Online ist gerade nichts frei.' : 'Hier können wir Ihnen keinen Termin direkt anbieten.',
      text: plainHint(sl.reason) || (empty ? 'Sie können uns einen Terminwunsch senden oder um einen Rückruf bitten.' : 'Das Team meldet sich bei Ihnen. Senden Sie einen Terminwunsch oder bitten Sie um einen Rückruf.'),
      action: alternatives(true)}),
      empty && (b.filters.weekdays.length || b.filters.daytime !== 'egal') ? h('details', {class: 'pt-details', open: true}, h('summary', null, 'Ihre Wünsche zu Tag und Zeit'), filters) : null];
  } else {
    body = [
      b.conflict ? notice({tone: 'warn', role: 'alert', fk: 'gz-conflict', title: 'Diese Zeit wurde gerade vergeben.', text: 'Hier sind die nächsten freien Zeiten.'}) : null,
      slotPicker({groups: sl.groups, day: b.day, picked: b.picked, name: 'gz-slot', sentence: pickedSentence(b.picked, sl),
        onDay: date => { b.day = date; persist(); render({keepFocus: `[data-fk="gz-day-${date}"]`}); },
        onPick: slot => { b.picked = slot; b.clientToken = newToken(); b.conflict = false; persist(); render({keepFocus: `[data-fk="gz-slot-${slot.date}-${String(slot.start).replace(':', '')}"]`}); }}),
      sl.nextFrom ? h('p', null, linkBtn({label: 'Spätere Termine zeigen', fk: 'gz-more-slots', onClick: async () => { await loadSlots({more: true}); render({focus: `[data-fk="gz-day-${b.day}"]`}); }})) : null,
      h('details', {class: 'pt-details', 'data-fk': 'gz-none-fits', open: b.filters.weekdays.length || b.filters.daytime !== 'egal' || null}, h('summary', null, 'Kein Termin passt?'),
        h('div', {class: 'pt-stack'}, filters, h('p', {class: 'pt-hint'}, 'Oder das Team sucht für Sie:'), alternatives(false)))];
  }
  const blocked = has && !b.picked;
  return frame('termin',
    forWhomLine(personName()),
    pageHead({title: BOOK_TITLES.termin, lead: has || sl.code === 'ZUSTIMMUNG' ? sl.typeSentence ?? (sl.typeLabel ? `${sl.typeLabel}${sl.durationMinutes ? ` · ${durationWord(sl.durationMinutes)}` : ''}` : null) : null}),
    serverError(), ...body.filter(Boolean),
    // Kompakte Leiste (RD1-2, RP1-16): Zurück links, Hauptknopf rechts; der Sperrgrund steht als ruhige Zeile bei den Zeiten.
    blocked ? h('p', {class: 'pt-hint', id: 'gz-pick-reason', 'data-fk': 'gz-pick-reason'}, 'Tippen Sie eine Uhrzeit an, dann geht es weiter.') : null,
    h('div', {class: 'pt-bar'},
      btn({label: 'Zurück', fk: 'gz-back', onClick: () => step('anliegen', 'back')}),
      has ? btn({label: b.picked ? `Weiter mit ${shortPick(b.picked)}` : 'Weiter', variant: 'primary', fk: 'gz-next', disabled: blocked || null, describedBy: blocked ? 'gz-pick-reason' : null, onClick: () => { b.mode = 'buchen'; step('daten'); }}) : null));
}
const shortPick = p => { const d = longDay(p.date).split(',')[0].slice(0, 2); return `${d}, ${timeWord(p.start)}`; };
const plainHint = text => { const t = String(text ?? '').replace(/Praxisteam/g, 'Team').replace(/\s*In dieser Demo sind keine Preise hinterlegt\./, ''); return devWordsIn(t).length ? '' : t; };

// ---------------------------------------------------------------- B4: Ihre Daten, Hinweise, verbindlich buchen

const SUBMIT_LABEL = {buchen: 'Termin verbindlich buchen', anfrage: 'Terminwunsch senden', rueckruf: 'Rückruf erbitten'};

// Wer bucht für die Person (RT2-2, WCAG 3.3.7)? Ein Konto, das für eine eigene Person bucht, kennt Namen und – beim Kind – das
// Verhältnis schon: Die Angaben werden vorbelegt und als Zeile gezeigt statt erneut gefragt. 'none' | 'known' | 'fields'.
const REP_NAME = 'identity.representative.name';
const REP_REL = 'identity.representative.relation';
function prefillRep(b) {
  const person = personOf();
  const owner = ownerPerson();
  if (!S.session || !person || person.relation === 'selbst' || !owner?.name || b.repFor === person.id) return;
  // Vorbelegung gilt je gewählter Person; ein Wechsel der Person verwirft eine frühere Vorbelegung.
  b.repFor = person.id; b.needRep = false;
  b.values[REP_NAME] = person.representative?.name ?? owner.name;
  // Wie der Server (docs/API.md „Nachtrag Prüfschleife 2“, Punkt 7): beim Kind „Mutter oder Vater“, sonst „Andere Vertrauensperson“.
  b.values[REP_REL] = person.representative?.relation ?? (person.relation === 'kind' ? 'elternteil' : 'andere');
}
function repMode(b) {
  if (bookedFor() === 'selbst') return 'none';
  if (!bound() || b.needRep) return 'fields';
  return String(b.values[REP_NAME] ?? '').trim() && b.values[REP_REL] ? 'known' : 'fields';
}

function viewData() {
  const b = B();
  const v = b.values;
  const who = bookedFor();
  const t = testRun();
  const self = bound();
  const known = personOf();
  const privacy = S.settings?.privacy ?? t?.privacy ?? {title: 'Was passiert mit meinen Angaben?', text: 'Ihre Angaben bleiben in dieser Testversion auf diesem Rechner. Es wird nichts versendet und nichts an Dritte weitergegeben.'};
  const err = field => b.errors.find(e => e.field === field)?.text ?? null;
  const input = field => value => { v[field] = value; b.errors = b.errors.filter(e => e.field !== field); persist(); };
  prefillRep(b);
  const mode = repMode(b);
  const relWord = optionsOf(REP_REL).find(o => o.value === v[REP_REL])?.label ?? null;
  const person = self
    ? h('div', {class: 'gz-card', 'data-fk': 'gz-known'}, h('h2', null, known.relation === 'selbst' ? 'Der Termin ist für Sie' : 'Der Termin ist für'),
        h('p', {class: 'gz-known-name'}, h('strong', null, known.name ?? '')), known.birthDate ? h('p', {class: 'pt-hint'}, `geboren am ${dayWord(known.birthDate, {year: true})}`) : null,
        h('p', null, linkBtn({label: 'Für jemand anderen buchen', fk: 'gz-known-change', onClick: () => step('person', 'back')})))
    : h('div', {class: 'gz-card'}, who === 'selbst' ? null : h('h2', null, who === 'kind' ? 'Ihr Kind' : 'Die Person, für die der Termin ist'),
        textField({id: 'name', label: bookLabel('identity.name', who), value: v['identity.name'] ?? '', maxlength: 80, error: err('identity.name'), onInput: input('identity.name'), hint: t ? 'Bitte einen erfundenen Namen.' : null}),
        birthField({id: 'birth', label: bookLabel('identity.birthDate', who), values: v, error: err('identity.birthDate'), onInput: () => { b.errors = b.errors.filter(e => e.field !== 'identity.birthDate'); persist(); }}));
  const rep = mode === 'none' ? null : mode === 'known'
    ? h('div', {class: 'gz-known', 'data-fk': 'gz-rep-known'},
        h('p', null, gzIcon('person'), h('span', null, 'Sie buchen als ', h('strong', null, v[REP_NAME]), relWord ? ` (${relWord})` : '')),
        linkBtn({label: 'Ändern', fk: 'gz-rep-change', ariaLabel: 'Eigenen Namen und Verhältnis ändern', onClick: () => { b.needRep = true; render({focus: '#repname'}); }}))
    : h('div', {class: 'gz-card'}, h('h2', null, 'Und Sie selbst'),
    textField({id: 'repname', label: 'Ihr Vor- und Nachname', value: v['identity.representative.name'] ?? '', maxlength: 80, error: err('identity.representative.name'), onInput: input('identity.representative.name')}),
    choiceField({id: 'relation', label: who === 'kind' ? 'Sie sind' : 'In welchem Verhältnis stehen Sie zu der Person?', error: err('identity.representative.relation'), value: v['identity.representative.relation'] ?? null,
      options: optionsOf('identity.representative.relation').filter(o => (who === 'kind' ? ['elternteil', 'sorgeberechtigt', 'andere'].includes(o.value) : o.value !== 'elternteil')),
      onChange: value => { v['identity.representative.relation'] = value; b.errors = b.errors.filter(e => e.field !== 'identity.representative.relation'); persist(); render({keepFocus: `[data-fk="gz-opt-relation-${value}"]`}); }}));
  const contact = h('div', {class: 'gz-card'}, h('h2', null, 'Wie erreichen wir Sie?'), h('p', {class: 'pt-hint'}, `Eine Angabe genügt. ${t?.sendNotice ?? 'In dieser Testversion wird nichts versendet.'}`),
    textField({id: 'email', label: 'E-Mail-Adresse', type: 'email', inputmode: 'email', value: v['identity.contact.email'] ?? '', error: err('identity.contact.email'), onInput: input('identity.contact.email'), placeholder: null, hint: 'Zum Beispiel name@beispiel.test'}),
    textField({id: 'mobile', label: 'oder Mobilnummer', type: 'tel', inputmode: 'tel', maxlength: 30, value: v['identity.contact.mobile'] ?? '', error: err('identity.contact.mobile'), onInput: input('identity.contact.mobile'), hint: 'Zum Beispiel 0000 123456'}),
    b.mode === 'buchen' ? h('label', {class: 'pt-choice pt-choice--unknown'}, h('input', {type: 'checkbox', 'data-fk': 'gz-reminder', checked: v['identity.reminders.wanted'] === 'ja' || null, onchange: e => { v['identity.reminders.wanted'] = e.target.checked ? 'ja' : 'nein'; persist(); }}),
      h('span', null, 'Bitte erinnern Sie mich an den Termin', h('span', {class: 'pt-choice-sub'}, 'Zwei Tage vorher und am Morgen – hier nur als Vorschau.'))) : null);
  const privacyId = uid('privacy');
  const privacyBox = h('div', {class: 'pt-field', id: 'wrap-privacy', 'data-fk': 'gz-field-privacy', 'data-invalid': err('privacy') ? 'true' : null},
    h('details', {class: 'pt-details', 'data-fk': 'gz-privacy-text'}, h('summary', null, privacy.title ?? 'Was passiert mit meinen Angaben?'), h('p', null, privacy.text)),
    h('label', {class: 'pt-choice'}, h('input', {type: 'checkbox', id: privacyId, 'data-fk': 'gz-privacy-ack', checked: b.privacyAck || null, 'aria-invalid': err('privacy') ? 'true' : null, 'aria-describedby': err('privacy') ? 'privacy-err' : null,
      onchange: e => { b.privacyAck = e.target.checked; b.errors = b.errors.filter(x => x.field !== 'privacy'); clearFieldError('privacy'); persist(); }}), h('span', null, 'Ich habe den Hinweis „Was passiert mit meinen Angaben?“ gelesen.')),
    err('privacy') ? h('p', {class: 'pt-field-error', id: 'privacy-err'}, gzIcon('warn'), h('span', null, err('privacy'))) : null);
  const lead = b.mode === 'buchen' ? 'Damit die Praxis weiß, wer kommt.' : b.mode === 'anfrage' ? 'Das Team sucht einen Termin und meldet sich bei Ihnen.' : 'Das Team ruft Sie zurück. Bis dahin ist noch kein Termin vergeben.';
  return frame('daten',
    b.mode === 'buchen' && b.picked ? apptMini(b.picked, {sub: b.slots?.typeLabel ?? null, onChange: () => step('termin', 'back')}) : null,
    forWhomLine(self && persons().length > 1 ? known.name : null),
    pageHead({title: BOOK_TITLES.daten, lead}),
    formErrors(b.errors, idOf), serverError(),
    h('form', {class: 'pt-stack', novalidate: true, autocomplete: 'off', onsubmit: e => { e.preventDefault(); submitBooking(); }},
      person, rep, contact, privacyBox,
      h('div', {class: 'pt-bar'},
        btn({label: 'Zurück', fk: 'gz-back', onClick: () => step('termin', 'back')}),
        btn({label: SUBMIT_LABEL[b.mode] ?? SUBMIT_LABEL.buchen, variant: 'primary', type: 'submit', fk: 'gz-book', disabled: b.saving || null}))));
}

const MISSING_TEXT = {'identity.name': 'Hier fehlen noch Vor- und Nachname.', 'identity.birthDate': 'Hier fehlt noch das Geburtsdatum.', 'identity.contact.email': 'Bitte geben Sie eine E-Mail-Adresse oder eine Mobilnummer an.',
  'identity.contact.mobile': 'Bitte geben Sie eine E-Mail-Adresse oder eine Mobilnummer an.', 'identity.contact': 'Bitte geben Sie eine E-Mail-Adresse oder eine Mobilnummer an.',
  'identity.representative.name': 'Hier fehlt noch Ihr eigener Name.', 'identity.representative.relation': 'Bitte wählen Sie, in welchem Verhältnis Sie zu der Person stehen.'};

async function submitBooking() {
  const b = B();
  const v = b.values;
  if (b.saving) return;
  const who = bookedFor();
  const self = bound();
  prefillRep(b);
  const rep = repMode(b);
  b.errors = validateBooking(v, {bookedFor: self ? 'selbst' : who, today: today(), loggedIn: self, privacyAck: b.privacyAck});
  // Person aus dem Konto: Name und Geburtsdatum sind bekannt; gefragt sind dann höchstens die eigenen Angaben der buchenden Person.
  if (self && rep === 'fields') {
    if (String(v[REP_NAME] ?? '').trim().length < 3) b.errors.unshift({field: REP_NAME, text: MISSING_TEXT[REP_NAME]});
    if (!v[REP_REL]) b.errors.splice(b.errors[0]?.field === REP_NAME ? 1 : 0, 0, {field: REP_REL, text: MISSING_TEXT[REP_REL]});
  }
  if (b.mode === 'rueckruf' && !String(v['identity.contact.mobile'] ?? '').trim()) b.errors.push({field: 'identity.contact.mobile', text: 'Für den Rückruf brauchen wir eine Rufnummer.'});
  if (b.errors.length) { render({focus: '[data-fk="pt-errors"]'}); return; }
  b.saving = true; b.serverError = null; busy(true);
  document.querySelector('[data-fk="gz-book"]')?.setAttribute('aria-busy', 'true');
  try {
    const birth = parseBirth(v.birthDay, v.birthMonth, v.birthYear).iso;
    if (birth) v['identity.birthDate'] = birth;
    const mail = String(v['identity.contact.email'] ?? '').trim();
    if (v['identity.reminders.wanted'] === 'ja') v['identity.reminders.channel'] = mail ? 'email' : 'sms'; else delete v['identity.reminders.channel'];
    const fields = [...(self ? [] : ['identity.name', 'identity.birthDate']), ...(rep === 'none' ? [] : [REP_NAME, REP_REL]),
      'identity.contact.email', 'identity.contact.mobile', ...(b.mode === 'buchen' ? ['identity.reminders.wanted', 'identity.reminders.channel'] : [])];
    await syncPerson();
    await save(fields);
    if (b.mode === 'buchen') {
      const payload = {intakeId: b.intakeId, slot: {date: b.picked.date, start: b.picked.start}, clientToken: b.clientToken ?? (b.clientToken = newToken()), privacyAck: true, ...(b.consent ? {consent: true} : {}), ...(self ? {personId: b.personId} : {})};
      const result = await api.action('bookFromIntake', payload);
      const extra = result.extra ?? {};
      const appointmentId = extra.appointmentId;
      if (extra.manageCode) memo.set(`code-${appointmentId}`, extra.manageCode);
      memo.set('booked', appointmentId);
      const forPerson = self ? b.personId : null;
      b.saving = false; busy(false);
      clearBooking();
      await hooks.refresh?.({quiet: true});
      // Der Termin gehört zur gewählten Person: Ihr Bereich wird geöffnet, damit die Bestätigung den richtigen Termin zeigt.
      if (forPerson && S.session?.state?.activePersonId && S.session.state.activePersonId !== forPerson) { try { await api.action('switchPerson', {patientId: forPerson}); await hooks.refresh?.({quiet: true}); } catch { /* Bestätigung zeigt dann den Weg über „Mein Bereich“ */ } }
      go({view: 'appointment', id: appointmentId}, {replace: true});
      return;
    }
    const type = b.mode === 'anfrage' ? 'requestAppointment' : 'requestCallback';
    take(await api.action(type, {intakeId: b.intakeId, privacyAck: true, ...(b.mode === 'anfrage' ? {preference: preferenceOf(b.filters)} : {})}));
    b.sent = b.mode; b.saving = false; busy(false); persist();
    step('gesendet', 'next', {replace: true});
  } catch (error) {
    b.saving = false; busy(false);
    if (error.code === 'IDENTITY_INCOMPLETE' && Array.isArray(error.details?.missing)) {
      const seen = new Map();
      if (error.details.missing.some(f => String(f).startsWith('identity.representative'))) b.needRep = true;
      for (const f of error.details.missing) { const field = f in ID_OF ? f : 'identity.contact.email'; if (!seen.has(idOf(field))) seen.set(idOf(field), {field, text: MISSING_TEXT[f] ?? MISSING_TEXT[field] ?? 'Hier fehlt noch eine Angabe.'}); }
      b.errors = [...seen.values()];
      render({focus: '[data-fk="pt-errors"]'}); return;
    }
    if (error.code === 'PRIVACY_REQUIRED') { b.errors = [{field: 'privacy', text: errorText(error)}]; render({focus: '[data-fk="pt-errors"]'}); return; }
    if (['RESOURCE_CONFLICT', 'TIME_CONFLICT', 'SLOT_TAKEN', 'LEAD_TIME', 'HORIZON', 'BLOCKED_TIME', 'CLIENT_TOKEN_CONFLICT'].includes(error.code)) {
      // Zeit inzwischen vergeben: Eingaben bleiben, die Auswahl zeigt die nächsten freien Zeiten desselben Tags.
      b.picked = null; b.clientToken = null; b.slots = null; b.conflict = true; persist();
      await loadSlots();
      step('termin', 'back', {replace: true});
      return;
    }
    if (error.code === 'INTAKE_ESCALATED') { step('dringend'); return; }
    if (['PERSON_MISMATCH', 'PERSON_REQUIRED'].includes(error.code)) { b.syncedPerson = undefined; b.serverError = 'Bitte wählen Sie noch einmal, für wen der Termin ist.'; persist(); step('person', 'back'); return; }
    b.serverError = errorText(error, b.mode === 'buchen' ? 'book' : 'submit');
    render({focus: '[data-fk="pt-server-error"]'});
  }
}

// ---------------------------------------------------------------- Terminwunsch oder Rückruf gesendet

function viewSent() {
  const b = B();
  const callback = b.sent === 'rueckruf';
  const bring = (b.intake?.path?.requiredDocuments ?? []).map(plainWords);
  return h('div', {class: 'pt-stack', 'data-fk': 'gz-book-gesendet'},
    emptyState({mark: 'sheet', heading: 'h1', fk: 'gz-sent', title: callback ? 'Ihre Bitte um Rückruf ist bei der Praxis.' : 'Ihr Terminwunsch ist bei der Praxis.',
      text: callback ? 'Das Team ruft Sie zurück. Bis dahin ist noch kein Termin vergeben.' : 'Das Team sucht einen passenden Termin und meldet sich bei Ihnen. Bis dahin ist noch kein Termin vergeben.'}),
    h('section', {class: 'pt-section'}, h('h2', null, 'So geht es weiter'), h('ol', {class: 'gz-steps'},
      h('li', null, h('p', null, 'Das Team meldet sich auf dem Weg, den Sie angegeben haben.')),
      bring.length ? h('li', null, h('p', null, `Halten Sie bereit: ${bring.join(', ')}.`)) : null,
      h('li', null, h('p', null, 'Wird es schlimmer, warten Sie nicht: 116 117 oder bei Lebensgefahr 112.')))),
    btn({label: 'Zur Startseite', variant: 'primary', block: true, fk: 'gz-home', onClick: () => { clearBooking(); go({view: 'home'}); }}));
}

// ---------------------------------------------------------------- Folgetermin (Empfehlung der Praxis): Angebote im Zeitfenster, dann buchen

export function renderFollowUp(route) {
  const state = S.session?.state ?? {};
  const f = (state.followUps ?? []).find(x => x.id === route.id) ?? null;
  const u = S.follow && S.follow.id === route.id ? S.follow : (S.follow = {id: route.id, intakeId: null, slots: null, day: null, picked: null, clientToken: null, loading: false, error: null, saving: false, requested: false});
  if (!f) return emptyState({heading: 'h1', mark: 'calendar', fk: 'gz-follow-none', title: 'Diese Empfehlung gibt es nicht mehr.', text: 'Vielleicht ist der Termin schon gebucht.', action: btn({label: 'Mein Bereich', variant: 'primary', onClick: () => go({view: 'area'})})});
  const load = async () => {
    u.loading = true; busy(true);
    try {
      const res = await api.action('requestFollowUp', {followUpId: f.id});
      u.intakeId = res.extra?.intakeId ?? (res.state?.intakes ?? []).find(i => i.kind === 'folgetermin' && i.followUpId === f.id && !['abgebrochen', 'erledigt'].includes(i.status))?.id ?? null;
      const offers = await api.action('offerSlots', {intakeId: u.intakeId, perDay: 6, limit: 5});
      const groups = groupsOf(offers.extra);
      u.slots = {groups, nextFrom: offers.extra?.nextFrom ?? null, reason: offers.extra?.reason ?? null, durationMinutes: offers.extra?.durationMinutes ?? null};
      u.day = groups[0]?.date ?? null;
      if (res.state?.patient && S.session) S.session.state = offers.state?.patient ? offers.state : res.state;
    } catch (error) { u.error = errorText(error); u.slots = {groups: []}; }
    finally { u.loading = false; busy(false); render({focusTitle: true}); }
  };
  if (!u.slots) { if (!u.loading) load(); return h('div', {class: 'pt-stack', 'data-fk': 'gz-follow'}, pageHead({title: 'Ihr Folgetermin'}), skeleton('Freie Termine werden geladen …')); }
  const book = async () => {
    if (u.saving || !u.picked) return;
    u.saving = true; busy(true);
    try {
      const res = await api.action('bookFromIntake', {intakeId: u.intakeId, slot: {date: u.picked.date, start: u.picked.start}, clientToken: u.clientToken ?? (u.clientToken = newToken())});
      const id = res.extra?.appointmentId;
      if (res.extra?.manageCode) memo.set(`code-${id}`, res.extra.manageCode);
      memo.set('booked', id);
      S.follow = null; busy(false);
      await hooks.refresh?.({quiet: true});
      go({view: 'appointment', id}, {replace: true});
    } catch (error) {
      u.saving = false; busy(false); u.error = errorText(error, 'book');
      if (error.status === 409) { u.slots = null; u.picked = null; u.clientToken = null; }
      render({focus: '[data-fk="pt-server-error"]'});
    }
  };
  const has = u.slots.groups.length > 0;
  return h('div', {class: 'pt-stack', 'data-fk': 'gz-follow'},
    pageHead({title: 'Ihr Folgetermin', lead: `${f.typeLabel ?? 'Kontrolle'}${f.window?.label ? ` · ${f.window.label}` : ''}`}),
    u.error ? notice({tone: 'danger', role: 'alert', fk: 'pt-server-error', focusable: true, title: 'Das hat nicht geklappt.', text: u.error}) : null,
    has ? slotPicker({groups: u.slots.groups, day: u.day, picked: u.picked, name: 'gz-follow-slot', sentence: pickedSentence(u.picked, u.slots),
      onDay: date => { u.day = date; render({keepFocus: `[data-fk="gz-day-${date}"]`}); },
      onPick: slot => { u.picked = slot; u.clientToken = newToken(); render({keepFocus: `[data-fk="gz-slot-${slot.date}-${String(slot.start).replace(':', '')}"]`}); }})
      : emptyState({mark: 'calendar', fk: 'gz-follow-wait', title: 'Ihr Terminwunsch ist bei der Praxis.', text: plainHint(u.slots.reason) || 'Im empfohlenen Zeitraum ist online gerade nichts frei. Das Team sucht einen Termin und meldet sich bei Ihnen.'}),
    // Kompakte Leiste wie in der Buchung (RD2-6): Zurück links, Hauptknopf rechts; der Sperrgrund steht als ruhige Zeile darüber.
    has && !u.picked ? h('p', {class: 'pt-hint gz-pickbar-note', id: 'gz-pick-reason', 'data-fk': 'gz-pick-reason'}, 'Tippen Sie eine Uhrzeit an, dann können Sie buchen.') : null,
    h('div', {class: 'pt-bar'},
      btn({label: 'Zurück', fk: 'gz-back', ariaLabel: 'Zurück zu Mein Bereich', onClick: () => { S.follow = null; go({view: 'area'}); }}),
      has ? btn({label: 'Termin verbindlich buchen', variant: 'primary', fk: 'gz-book', disabled: !u.picked || u.saving || null, describedBy: !u.picked ? 'gz-pick-reason' : null, onClick: book}) : null));
}

