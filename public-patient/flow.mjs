// Schrittfolge eines Anliegens (docs/UX-ROUND-4.md c.4–c.11, vereinfacht nach docs/UX-ROUND-5.md Teil B): Beschwerden
// (Warnzeichen zuerst, Körperkarte) → Person → Fragen (adaptiv aus extra.next, höchstens 4 je Seite) → Unterlagen →
// „Bitte prüfen“ → Absenden → Termin oder Alternative → Abschluss. Dringlichkeit führt sofort zum Hinweisbildschirm ohne
// Terminangebote. Entwürfe nur in sessionStorage. Kein Modellaufruf.
import {S, hooks, h, icon, btn, linkBtn, notice, busy, fieldControl, errorList, confirmDialog, statusLine, focusField} from './kit.mjs';
import {api, store} from './api.mjs';
import {
  TILES, kindOfTile, stepsFor, needsStartQuestion, fieldsOfStep, stepTitle, validateFields, patchOf, valuesFromIntake, fieldDef, fieldKey,
  isUrgentValue, isUrgentUnknown, URGENT_FIELD, ESCALATION_TEXT, FALLBACK_CORE, PATH_TEXT, needsConsent, afterText, mayOffer, slotText,
  filterOffers, WEEKDAYS, DAYTIMES, preferenceOf, uploadProblem, sizeText, uploadStatusWord, errorText, intakeStatus, patientWord, typeWord, plainWords,
  STEP_FIELDS, germanDate, shortDay, UPLOAD_MAX_COUNT, localPathCode, flagsEscalated, splitBirth, answerText,
  escalationFields, ESCALATION_PHONE_NOTE, NO_DIRECT_CODES, flagNotes, handoverText, replyTitle, closedText, OWN_CONCERN_TEXT,
  presentOrder, stableSteps, statusHeadline, pagesOf, patientShort, reviewBlocks, localReview, REVIEW_NOTE, cleanLocations, hasLocations, CHANGE_TEXT, hoursUntil,
  reconcileQuestions, mirrorLocation, locationsOpen, ownerLabel, clockOf, hashOf, termsIn, apptLine, devWordsIn
} from './model.mjs';

import {escalationBox} from './booking.mjs';

const go = (route, opts) => hooks.go(route, opts);
// App-„Zurück“ (Bestand B18): ist der vorige Verlaufseintrag genau das Ziel, wird er genommen (Browser-Zurück bleibt stimmig),
// sonst ersetzt die Seite den aktuellen Eintrag statt einen neuen anzulegen.
const goBack = route => { if (history.state?.prev === hashOf(route)) history.back(); else go(route, {replace: true}); };
const render = opts => hooks.render(opts);
const F = () => S.flow;
export const flowAlive = () => Boolean(S.flow);

const today = () => S.portal?.demoDate ?? S.settings?.demoDate ?? new Date().toISOString().slice(0, 10);
const coreOf = kind => S.kindFields?.[kind]?.core ?? FALLBACK_CORE[kind] ?? FALLBACK_CORE.beschwerden;
const serverValues = intake => (intake ? valuesFromIntake(intake) : null);
const escalated = () => {
  const f = F();
  return f?.intake?.status === 'eskaliert' || (f?.intake?.flags ?? []).some(x => x.code === 'dringlich') || isUrgentValue(f?.values?.[URGENT_FIELD]);
};
const urgentUnknown = () => isUrgentUnknown(F()?.values?.[URGENT_FIELD], F()?.values?.unknown);
const pathOf = () => F()?.intake?.path ?? (F()?.values?.['identity.insurance'] ? {code: localPathCode(F().values['identity.insurance'], F().values['identity.accident'])} : null);
// Körperkarte nur mit dem geteilten Modul /src/bodymap.mjs und wenn der Server das Feld kennt; sonst Rückfall Körperstelle/Seite.
const mapAvailable = () => Boolean(S.bodymap && fieldDef(S.fields, 'concern.locations')?.type === 'locations');

// ---------------------------------------------------------------- Entwurf

const DRAFT_EXTRA = ['shownQuestions', 'pageSeen', 'pageStack', 'qCache', 'dropFragen', 'editFields'];
function saveDraft() {
  const f = F();
  if (!f || f.info) return;
  store.save({tile: f.tile, kind: f.kind, step: f.step, values: f.values, intakeId: f.intakeId ?? null, steps: f.steps, returnToSummary: f.returnToSummary, appointmentId: f.appointmentId ?? null,
    savedAt: f.savedAt ?? new Date().toISOString(), intake: f.intake ?? null, next: f.next ?? [], uploads: f.uploads ?? [], view: f.view ?? 'step', prepare: Boolean(f.prepare), tab: S.tab ?? null,
    ...Object.fromEntries(DRAFT_EXTRA.map(k => [k, f[k] ?? null]))});
}
hooks.saveDraft = saveDraft;

export function restoreDraft(draft, {silent = false} = {}) {
  S.flow = {tile: draft.tile, kind: draft.kind, step: draft.step ?? 'beschwerden', steps: draft.steps ?? stepsFor(draft.kind), values: draft.values ?? {unknown: []}, intakeId: draft.intakeId ?? null,
    intake: draft.intake ?? null, next: draft.next ?? [], uploads: draft.uploads ?? [], returnToSummary: Boolean(draft.returnToSummary), appointmentId: draft.appointmentId ?? null, errors: [], restored: true,
    filters: {weekdays: [], daytime: 'egal', earliest: ''}, prepare: Boolean(draft.prepare), mapUi: {}, ...Object.fromEntries(DRAFT_EXTRA.map(k => [k, draft[k] ?? undefined]))};
  if (S.flow.prepare) S.flow.appointment = (S.session?.state?.appointments ?? []).find(a => a.id === S.flow.appointmentId) ?? null;
  S.flow.restored = silent;
  S.flow.savedAt = draft.savedAt ?? null;
  S.flow.tab = draft.tab ?? null;
  // Bestand B03: Nach dem Neuladen Vorgang und offene Fragen vom Server holen (der Entwurf enthält den Vorgang nicht).
  if (S.flow.intakeId) refreshIntake();
  const status = S.flow.intake?.status;
  if (silent) return;
  if (status && status !== 'entwurf' && status !== 'rueckfrage') go({view: 'status'});
  else go({view: 'step', step: S.flow.step});
}

async function refreshIntake() {
  const f = F();
  if (!f?.intakeId || f.refreshing) return;
  f.refreshing = true;
  try {
    const res = await api.state();
    const intake = (res.state?.intakes ?? []).find(i => i.id === f.intakeId) ?? null;
    if (intake && F() === f) {
      f.intake = intake;
      if (Array.isArray(intake.next)) f.next = intake.next;
      if (Array.isArray(intake.concern?.locations)) f.values['concern.locations'] = cleanLocations(intake.concern.locations);
      f.uploads = (intake.uploads ?? []).map(u => ({id: u.id, name: u.name, size: u.size, status: u.status}));
      saveDraft();
    }
  } catch { /* ohne Server bleibt der Entwurf stehen; Fragen kommen mit dem nächsten Speichern */ }
  finally { f.refreshing = false; f.refreshed = true; }
  if (F() === f) render({keepFocus: document.activeElement?.dataset?.fk ? `[data-fk="${document.activeElement.dataset.fk}"]` : null});
}

// Rückfrage vor dem Fortsetzen eines Entwurfs auf einem gemeinsam genutzten Gerät (Bestand B12): Vorname mit Initiale und
// Uhrzeit nennen, „Das bin ich“ setzt fort, „Ich bin nicht …“ beginnt neu (der fremde Entwurf wird auf diesem Gerät vergessen).
export function draftQuestion(draft) {
  const who = ownerLabel(draft?.values?.['identity.name']);
  const when = clockOf(draft?.savedAt);
  return {who, title: who ? `Hier ist ein angefangenes Anliegen von ${who}${when ? ` (zuletzt ${when})` : ''}.` : `Hier ist ein angefangenes Anliegen ohne Namen${when ? ` (zuletzt ${when})` : ''}.`,
    question: who ? `Sind Sie ${who}?` : 'Ist das Ihr Anliegen?', yes: who ? `Ja, ich bin ${who} – weiter` : 'Ja, das ist meins – weiter', no: who ? `Nein – neu beginnen` : 'Nein – neu beginnen',
    copy: Boolean(draft?.tab && S.tab && draft.tab !== S.tab)};
}
export function draftNotice(draft, {onYes, onNo, fk = 'pt-draft-restore'}) {
  const q = draftQuestion(draft);
  return notice({tone: 'info', fk, title: q.title, children: [
    q.copy ? h('p', {'data-fk': 'pt-draft-copy'}, 'Dieses Fenster ist eine Kopie eines anderen Fensters. Damit sich Angaben nicht vermischen, beginnen Sie hier besser neu.') : null,
    h('p', {'data-fk': 'pt-draft-who'}, h('strong', null, q.question)),
    h('div', {class: 'pt-inline-choices'}, btn({label: q.yes, fk: `${fk}-continue`, onClick: onYes}), btn({label: q.no, fk: `${fk}-new`, variant: 'primary', onClick: async () => {
      // Rückfrage vor dem Verwerfen (KI-Review P15): auf diesem Gerät nicht rückgängig zu machen.
      const ok = await confirmDialog({title: 'Neu beginnen?', text: 'Das angefangene Anliegen wird auf diesem Gerät nicht mehr angezeigt. Bereits gesendete Anliegen bleiben bei der Praxis.', confirmLabel: 'Ja, neu beginnen', cancelLabel: 'Nein, zurück', fk: 'pt-discard-confirm'});
      if (ok) onNo();
    }}))].filter(Boolean)});
}
// Fremden Entwurf nur auf diesem Gerät vergessen (kein Zurückziehen beim Server: es ist nicht der Vorgang dieser Person).
export function forgetDraft() { store.clear(); }

export async function clearDraft({confirm = true, message = 'Entwurf gelöscht.'} = {}) {
  if (confirm) {
    const ok = await confirmDialog({title: 'Entwurf löschen?', text: 'Alle Eingaben auf diesem Gerät löschen? Bereits gesendete Anliegen bleiben bei der Praxis.', confirmLabel: 'Ja, löschen', fk: 'pt-draft-confirm'});
    if (!ok) return;
  }
  const f = F();
  const draft = store.load();
  const intakeId = f?.intakeId ?? draft?.intakeId;
  const status = f?.intake?.status ?? draft?.intake?.status ?? 'entwurf';
  if (intakeId && status === 'entwurf') {
    busy(true);
    try { await api.action('withdrawIntake', {intakeId}); } catch { /* Entwurf wird lokal trotzdem gelöscht */ } finally { busy(false); }
  }
  store.clear();
  S.flow = null;
  S.message = message;
  go({view: 'home'});
}

// ---------------------------------------------------------------- Beginn

function newFlow(tile, kind, extra = {}) {
  const loggedIn = Boolean(S.session);
  const values = {unknown: []};
  if (loggedIn) {
    const p = S.session.patient;
    if (p.name) values['identity.name'] = p.name;
    if (p.birthDate) Object.assign(values, {'identity.birthDate': p.birthDate, birthDay: splitBirth(p.birthDate).day, birthMonth: splitBirth(p.birthDate).month, birthYear: splitBirth(p.birthDate).year});
    if (p.insurance) values['identity.insurance'] = p.insurance;
  }
  const steps = stepsFor(kind, {loggedIn});
  return {tile, kind, steps, step: needsStartQuestion(kind, {loggedIn}) ? 'start' : steps[0], values, intakeId: null, intake: null, next: [], uploads: [], errors: [],
    returnToSummary: false, filters: {weekdays: [], daytime: 'egal', earliest: ''}, knownEdit: false, mapUi: {}, pageSeen: [], pageStack: [], shownQuestions: [], qCache: {}, ...extra};
}

export function beginTile(tile) {
  const kind = kindOfTile(tile);
  if (!kind) { go({view: 'home'}); return; }
  if (tile === 'vorbereiten') {
    if (S.session) { go({view: 'area'}); setTimeout(() => document.querySelector('[data-fk="pt-area-termine"]')?.scrollIntoView({block: 'start'}), 50); return; }
    S.flow = {tile, kind, info: true, steps: [], values: {unknown: []}};
    history.replaceState(null, '', '#/anliegen/schritt/start');
    render({focusTitle: true});
    return;
  }
  const draft = store.load();
  // Auch wenn das Anliegen noch im Speicher dieses Fensters liegt: Wer über die Startseite neu beginnt, wird gefragt, ob es seins
  // ist, sobald es einen Namen trägt (gemeinsam genutztes Gerät, Bestand B12).
  const named = Boolean(draft && draftQuestion(draft).who);
  if (draft && draft.kind === kind && draft.intake?.status !== 'eingereicht' && (!F() || F().kind !== kind || named)) {
    // Ein offener Entwurf derselben Art wird angeboten, nicht still überschrieben.
    S.flow = newFlow(tile, kind);
    S.flow.offerRestore = draft;
  } else if (!F() || F().kind !== kind || F().intake?.status && F().intake.status !== 'entwurf') {
    S.flow = newFlow(tile, kind);
  }
  history.replaceState(null, '', `#/anliegen/schritt/${F().step}`);
  saveDraft();
  render({focusTitle: true});
}

// Einstieg aus dem geschützten Bereich: Termin vorbereiten oder Rückfrage der Praxis beantworten.
export async function startAreaFlow(mode, {appointmentId = null, intake = null} = {}) {
  if (mode === 'vorbereiten') {
    // Runde 12 (J12-3): Es gibt genau eine Vorbereitung (/patient/vorbereitung am Termin). Der frühere zweite Weg über
    // prepareVisit wird von keiner Oberfläche mehr ausgelöst; alte Einstiege führen zu „Mein Termin“.
    go(appointmentId ? {view: 'appointment', id: appointmentId} : {view: 'area'});
    return;
  }
  if (mode === 'rueckfrage' && intake) {
    S.flow = newFlow(TILES.find(t => t.kind === intake.kind)?.tile ?? 'unterlagen', intake.kind, {intakeId: intake.id, intake, answer: true, steps: ['unterlagen', 'pruefen'], step: 'unterlagen', values: valuesFromIntake(intake),
      uploads: (intake.uploads ?? []).map(u => ({id: u.id, name: u.name, size: u.size, status: u.status}))});
    go({view: 'step', step: 'unterlagen'});
  }
}

// ---------------------------------------------------------------- Server

// Antwort {…Patientensicht, extra}: der Vorgang steht in state.intakes (Zugriff über Sitzung oder Schlüssel).
function takeResult(result) {
  const f = F();
  const extra = result.extra ?? {};
  if (extra.intakeId && !f.intakeId) f.intakeId = extra.intakeId;
  const intake = (result.state?.intakes ?? []).find(i => i.id === (f.intakeId ?? extra.intakeId)) ?? null;
  if (intake) { f.intake = intake; f.intakeId = intake.id; f.uploads = (intake.uploads ?? []).map(u => ({id: u.id, name: u.name, size: u.size, status: u.status})); }
  if (Array.isArray(extra.next)) f.next = extra.next;
  else if (Array.isArray(intake?.next)) f.next = intake.next;
  if (result.state?.patient && S.session) S.session.state = result.state;
  return extra;
}

async function ensureIntake() {
  const f = F();
  if (f.intakeId) return;
  const payload = {kind: f.kind};
  if (S.session?.patient?.id) payload.patientId = S.session.patient.id;
  takeResult(await api.action('startIntake', payload));
  saveDraft();
}

async function savePatch(fields) {
  const f = F();
  await ensureIntake();
  const patch = patchOf(fields, f.values, {server: serverValues(f.intake)});
  if (!Object.keys(patch).length) return;
  takeResult(await api.action('updateIntake', {intakeId: f.intakeId, patch}));
  saveDraft();
}

// Körperkarte: jede Änderung geht sofort an den Server; angezeigt wird danach die vom Server gelieferte Stelle
// (Zone aus der Zeichnung, Körperstelle und Seite abgeleitet).
async function saveLocations(list) {
  const f = F();
  const map = f.mapUi;
  map.busy = true; map.error = null;
  f.values['concern.locations'] = cleanLocations(list);
  if (f.values.states?.['concern.locations']) { f.values.states = {...f.values.states}; delete f.values.states['concern.locations']; }
  f.values.unknown = (f.values.unknown ?? []).filter(x => x !== 'concern.locations');
  f.errors = f.errors.filter(e => e.field !== 'concern.locations' && e.field !== 'concern.region' && e.field !== 'concern.side');
  render({keepFocus: map.focus ?? null});
  busy(true);
  try {
    await ensureIntake();
    takeResult(await api.action('updateIntake', {intakeId: f.intakeId, patch: {'concern.locations': cleanLocations(list)}}));
    const c = f.intake?.concern ?? {};
    f.values['concern.locations'] = cleanLocations(c.locations ?? []);
    // Körperstelle und Seite wie beim Server (abgeleitet aus der Hauptbeschwerde; ohne Stellen setzt der Server sie zurück).
    for (const key of ['region', 'side']) {
      if (c[key]) { f.values[`concern.${key}`] = c[key]; f.values.unknown = (f.values.unknown ?? []).filter(x => x !== `concern.${key}`); }
      else if (!(c.locations ?? []).length && c.regionFrom === null) delete f.values[`concern.${key}`];
    }
    saveDraft();
  } catch (error) {
    map.error = `Die Stelle wurde nicht gespeichert. ${errorText(error)}`;
  } finally { map.busy = false; busy(false); }
  render({keepFocus: map.focus ?? null});
  map.focus = null;
}

// ---------------------------------------------------------------- Ansicht wählen

export function renderFlow(route) {
  const f = F();
  if (f.info) return viewPrepareInfo();
  if (route.view === 'escalation') return viewEscalation();
  if (route.view === 'offers') return viewOffers();
  if (route.view === 'status') return viewStatus();
  const step = route.step ?? f.step;
  if (step !== f.step) f.step = step;
  // Neu geladener Entwurf mit Namen oder aus einem kopierten Fenster: erst fragen, dann Angaben zeigen (Bestand B12).
  if (f.restored && !f.ownerOk) {
    const q = draftQuestion({values: f.values, savedAt: f.savedAt, tab: f.tab});
    if (q.who || q.copy) return viewOwnerGate();
  }
  if (step === 'pruefen') return viewSummary();
  return viewStep(step);
}

function viewOwnerGate() {
  const f = F();
  return h('div', {class: 'pt-stack', 'data-fk': 'pt-owner-gate'},
    h('h1', {tabindex: '-1'}, 'Angefangenes Anliegen'),
    draftNotice({values: f.values, savedAt: f.savedAt, tab: f.tab}, {fk: 'pt-draft-restore',
      onYes: () => { f.ownerOk = true; f.restored = false; f.tab = S.tab; saveDraft(); render({focusTitle: true}); },
      onNo: () => { forgetDraft(); S.flow = null; S.message = 'Das angefangene Anliegen wurde auf diesem Gerät verworfen. Sie können neu beginnen.'; go({view: 'home'}); }}),
    h('p', {class: 'pt-hint'}, 'Auf einem gemeinsam genutzten Gerät sehen Sie so keine Angaben einer anderen Person.'));
}

function viewPrepareInfo() {
  return h('div', {class: 'pt-stack', 'data-fk': 'pt-prepare-info'},
    h('h1', {tabindex: '-1'}, 'Termin vorbereiten'),
    h('p', {'data-fk': 'pt-where'}, 'Sie haben schon einen Termin und möchten Fragen vorab beantworten.'),
    notice({tone: 'info', title: 'Dafür öffnen Sie bitte Ihren Termin.', text: 'Mit Buchungscode oder Anmeldung. Ohne beides: Bringen Sie die Angaben zum Termin mit. Dort fragen wir Sie danach.'}),
    h('p', {'data-fk': 'pt-todo'}, 'Muss ich noch etwas tun? Nein. Sie können die Angaben auch beim Termin machen.'),
    btn({label: 'Termin öffnen', variant: 'primary', fk: 'pt-open-appointment', onClick: () => { S.flow = null; go({view: 'appointment'}); }}),
    btn({label: 'Zur Startseite', fk: 'pt-back', onClick: () => { S.flow = null; go({view: 'home'}); }}));
}

// ---------------------------------------------------------------- Orientierung (eine Zeile, Details eingeklappt)

// Schritte ohne Sprung in der Gesamtzahl (PB7): Der Fragen-Schritt fällt nur weg, wenn feststeht, dass es keine Fragen gibt.
const visibleSteps = () => stableSteps(F().steps, {dropped: Boolean(F().dropFragen)});
function stepOfField(field) {
  const f = F();
  if (field === 'identity.returning') return 'start';
  for (const s of f.steps) if (s !== 'fragen' && ((STEP_FIELDS[s] ?? []).includes(field) || (s === 'unterlagen' && field === 'concern.priorExams' && f.kind === 'unterlagen'))) return s;
  return f.steps.includes('fragen') ? 'fragen' : f.steps[0];
}

function orient(step, {details = true} = {}) {
  const f = F();
  const steps = visibleSteps();
  const index = steps.indexOf(step);
  const n = index + 1;
  const title = f.prepare && step === 'fragen' ? 'Fragen vor Ihrem Termin' : stepTitle(step);
  const text = step === 'start' ? `Vor dem Start · ${stepTitle('start')}` : n ? `Schritt ${n} von ${steps.length} · ${title}` : title;
  const percent = n ? Math.round((n / steps.length) * 100) : 0;
  return h('div', {class: 'pt-orient', 'data-fk': 'pt-orient'},
    h('p', {class: 'pt-progress-text', 'data-fk': 'pt-where'}, h('span', {'data-fk': 'pt-progress'}, text)),
    step === 'start' ? null : h('div', {class: 'pt-progress-bar', role: 'progressbar', 'aria-label': 'Fortschritt', 'aria-valuemin': '0', 'aria-valuemax': String(steps.length), 'aria-valuenow': String(n), 'aria-valuetext': `Schritt ${n} von ${steps.length}`}, h('span', {style: {width: `${percent}%`}})),
    f.prepare && f.appointment ? h('p', {'data-fk': 'pt-prepare-appt'}, `Für Ihren Termin am ${shortDay(f.appointment.date)}, ${f.appointment.start} Uhr (${f.appointment.typeLabel ?? typeWord(f.appointment.type)})`) : null,
    details ? h('details', {class: 'pt-orient-more'}, h('summary', null, 'Was passiert mit meinen Angaben?'),
      h('p', {'data-fk': 'pt-after'}, h('strong', null, 'Nach dem Absenden: '), f.prepare ? afterText({prepare: true}) : Boolean(f.values['identity.insurance']) || escalated() ? afterOf() : 'Das sagen wir Ihnen auf der Seite „Bitte prüfen“.'),
      h('p', {'data-fk': 'pt-todo'}, h('strong', null, 'Muss ich noch etwas tun? '), 'Ja: Fragen beantworten und am Ende absenden.')) : null);
}

// „Was passiert nach dem Absenden?“: Servertext (afterSubmit), lokal nur vor dem ersten Speichern oder bei Dringlichkeit.
function afterOf() {
  const f = F();
  if (escalated()) return afterText({escalated: true});
  if (f.prepare) return afterText({prepare: true});
  return f.intake?.afterSubmit ?? afterText({path: pathOf(), escalated: false, urgentUnknown: urgentUnknown()});
}

function jumpTo(field) {
  const f = F();
  const step = stepOfField(field);
  f.returnToSummary = true;
  if (step === 'fragen') f.editFields = [field];
  f.step = step; saveDraft();
  go({view: 'step', step});
  // Ziel mittig zeigen, dann ohne weiteres Scrollen fokussieren (focusField, A11y-Review A4).
  setTimeout(() => focusField(field), 30);
}

// Ändern einer Stelle bzw. einer Angabe zu einer weiteren Stelle aus „Bitte prüfen“.
function jumpToLocation(id, field = null) {
  const f = F();
  const step = f.steps.find(s => s === 'beschwerden' || s === 'veraenderung') ?? f.steps[0];
  f.returnToSummary = true; f.step = step; saveDraft();
  go({view: 'step', step});
  setTimeout(() => {
    const target = field ? document.querySelector(`#wrap-${id}-${fieldKey(field)} input, #wrap-${id}-${fieldKey(field)}`) : document.querySelector(`[data-fk="pt-location-${id}-edit"]`) ?? document.querySelector(`[data-fk="pt-location-${id}"]`);
    if (!target) return;
    const details = target.closest('details'); if (details) details.open = true;
    target.scrollIntoView({block: 'center'}); target.focus({preventScroll: true});
  }, 30);
}

// Hilfe zum Formular (lokal, regelbasiert): nur auf dem ersten Bildschirm einer Strecke (PB4).
function helpBox() {
  const f = F();
  const samples = (S.portal?.samples ?? []).filter(sample => sampleKind(sample.kind) === f.kind && (!sample.session || sample.session === S.session?.patient?.id));
  return h('details', {class: 'pt-details pt-help', 'data-fk': 'pt-help'}, h('summary', null, 'Fragen zum Formular'),
    h('div', {class: 'pt-stack-sm'},
      S.ai?.available === true ? h('p', null, 'Diese Hilfe ist regelbasiert. Sie füllt nichts aus und schickt nichts an ein KI-Modell.')
        : h('p', {'data-fk': 'pt-help-offline'}, 'Die Hilfe ist gerade nicht verfügbar. Das Formular funktioniert ohne sie. Die Erklärungen stehen bei jeder Frage unter „Warum fragen wir das?“.'),
      // Beispielknöpfe sind ein Werkzeug für das Projektteam, nicht für Testpersonen (T12-12): nur noch mit S.showSamples.
      samples.length && S.showSamples ? h('div', {class: 'pt-samples', 'data-fk': 'pt-samples'}, h('p', null, h('strong', null, 'Beispiel einfügen')),
        h('p', null, 'Erfundene Beispiele. Sie werden nur in die Felder eingefügt. Von dieser Seite geht nichts an ein KI-Modell.'),
        ...samples.map(sample => btn({label: `Beispiel ${sample.scenario}: ${sample.title}`, fk: `pt-sample-${sample.id}`, onClick: () => applySample(sample)}))) : null));
}
const sampleKind = kind => ({neu: 'beschwerden', termin: 'beschwerden', rueckfrage: 'frage', nach_behandlung: 'veraendert'}[kind] ?? kind);
function applySample(sample) {
  const v = F().values;
  if (sample.identity?.name && !S.session) v['identity.name'] = sample.identity.name;
  if (sample.identity?.birthDate && !S.session) Object.assign(v, {'identity.birthDate': sample.identity.birthDate, birthDay: splitBirth(sample.identity.birthDate).day, birthMonth: splitBirth(sample.identity.birthDate).month, birthYear: splitBirth(sample.identity.birthDate).year});
  for (const [field, value] of Object.entries(sample.patch ?? {})) v[field] = value;
  if (sample.text) v['concern.text'] = sample.text;
  if (F().step === 'start' && !v['identity.returning']) v['identity.returning'] = 'nein';
  S.flowMessage = 'Beispiel eingefügt. Bitte prüfen Sie die Angaben.';
  saveDraft();
  render({focus: '[data-fk="pt-message"]'});
  S.flowMessage = null;
}
// T12-3: wahrheitsgemäß – der Entwurf liegt als Vorgang beim Server, für die Praxis sichtbar wird er erst mit dem Absenden.
const draftNote = () => h('p', {class: 'pt-draft-line', 'data-fk': 'pt-draft-note'}, 'Als Entwurf gespeichert – für die Praxis erst nach dem Absenden sichtbar · ',
  linkBtn({label: 'Entwurf löschen', fk: 'pt-draft-clear', onClick: () => clearDraft({confirm: true})}));

// ---------------------------------------------------------------- Fragen (seitenweise)

// Frage eines Felds: vom Server (extra.next), sonst zwischengespeichert oder aus PORTAL_FIELDS (mit Optionen je Stelle).
function questionDef(field) {
  const f = F();
  const live = (f.next ?? []).find(q => q.field === field);
  if (live) { f.qCache = {...(f.qCache ?? {}), [field]: live}; return live; }
  if (f.qCache?.[field]) return f.qCache[field];
  const d = fieldDef(S.fields, field);
  if (!d) return null;
  const options = S.portalModule?.optionsFor?.(field, f.intake ?? {concern: {region: f.values['concern.region']}}) ?? d.options;
  return {field, label: d.label, why: d.why, type: d.type, options, statuses: d.statuses, max: d.max, note: d.note, states: [...(d.states ?? [])], allowUnknown: true, followUp: true};
}
// Fragen der Vorbereitung ohne Vorgang: Pflicht- und Folgefragen der Art aus /src/portal.mjs (KIND_FIELDS).
function localQuestions(kind) {
  const def = S.kindFields?.[kind] ?? {core: FALLBACK_CORE[kind] ?? [], follow: []};
  const make = (field, followUp) => { const q = questionDef(field); return q ? {...q, followUp} : null; };
  return [...(def.core ?? []).map(x => make(x, false)), ...(def.optional ?? []).map(x => make(x, true)), ...(def.follow ?? []).map(x => make(x, true))].filter(Boolean);
}
function questionsFor() {
  const f = F();
  if (f.prepare) return localQuestions('vorbereiten');
  const fixed = new Set(f.steps.filter(s => s !== 'fragen').flatMap(s => STEP_FIELDS[s] ?? []));
  if (needsStartQuestion(f.kind, {loggedIn: Boolean(S.session)})) fixed.add('identity.returning');
  const list = (f.next ?? []).filter(q => !fixed.has(q.field) && q.field !== 'identity.contact.phone' && (q.field !== 'concern.locations' || mapAvailable()));
  if (S.session) return list.filter(q => !['identity.name', 'identity.birthDate'].includes(q.field));
  return list;
}
// Aktuelle Seite: Felder zum Ändern (aus „Bitte prüfen“ oder „Zurück“), sonst die ersten ungesehenen Fragen.
function currentPage() {
  const f = F();
  if (f.editFields?.length) return withConditional(f.editFields.map(questionDef).filter(Boolean));
  const seen = new Set(f.pageSeen ?? []);
  return withConditional(pagesOf(questionsFor().filter(q => !seen.has(q.field)))[0] ?? []);
}
// Stärke immer mit Bezug (Runde 6, B10): Die Folgefrage „Worauf bezieht sich Ihre Zahl?“ steht direkt unter der Zahl,
// „Bei welcher Tätigkeit?“ direkt unter dem Bezug „Tätigkeit“ – auf derselben Seite, ohne Umweg über den Server.
function withConditional(page) {
  const f = F();
  const v = f.values;
  const answered = field => v[field] !== undefined && v[field] !== null && v[field] !== '' && !(v.unknown ?? []).includes(field) && !v.states?.[field];
  const out = page.filter(q => !['concern.intensityRef', 'concern.intensityActivity'].includes(q.field));
  const i = out.findIndex(q => q.field === 'concern.intensity');
  const seenRef = (f.pageSeen ?? []).includes('concern.intensityRef');
  if (i >= 0 && answered('concern.intensity') && !seenRef) {
    const ref = page.find(q => q.field === 'concern.intensityRef') ?? questionDef('concern.intensityRef');
    const extra = [ref];
    if (v['concern.intensityRef'] === 'taetigkeit') extra.push(page.find(q => q.field === 'concern.intensityActivity') ?? questionDef('concern.intensityActivity'));
    out.splice(i + 1, 0, ...extra.filter(Boolean).map(q => ({...q, followUp: true})));
  } else if (i < 0) {
    for (const q of page.filter(x => ['concern.intensityRef', 'concern.intensityActivity'].includes(x.field))) {
      if (q.field === 'concern.intensityActivity' && v['concern.intensityRef'] !== 'taetigkeit') continue;
      out.push(q);
    }
  }
  return out;
}
const remainingAfterPage = page => {
  const f = F();
  const seen = new Set([...(f.pageSeen ?? []), ...page.map(q => q.field)]);
  return questionsFor().filter(q => !seen.has(q.field)).length;
};

function stepFields(step) {
  const f = F();
  if (step === 'fragen') return currentPage().map(q => q.field);
  let list = fieldsOfStep(step, f.kind, f.values, {core: coreOf(f.kind)});
  if (!mapAvailable()) list = list.filter(x => x !== 'concern.locations');
  // Angemeldet: bekannte Angaben nur zeigen; „Weiter“ heißt „stimmt“ (PB14).
  if (step === 'person' && S.session && !f.knownEdit) list = list.filter(x => !knownFields().includes(x));
  return presentOrder(step, list);
}
const knownFields = () => {
  const p = S.session?.patient ?? {};
  return ['identity.name', 'identity.birthDate', 'identity.insurance'].filter(x => ({'identity.name': p.name, 'identity.birthDate': p.birthDate, 'identity.insurance': p.insurance})[x]);
};
function requiredOf(step) {
  const f = F();
  if (step === 'fragen') return currentPage().filter(q => !q.followUp && !q.optional).map(q => q.field);
  const core = coreOf(f.kind);
  return stepFields(step).filter(x => core.includes(x) || (x === 'identity.contact.phone' && f.values['identity.contact.preference'] === 'rueckruf'));
}

// ---------------------------------------------------------------- Schritt

const stepNumber = step => ({start: 0, warnzeichen: 'warn', beschwerden: 1, veraenderung: 1, person: 2, frage: 3, fragen: 3, unterlagen: 4}[step] ?? step);
export const ownConcernNote = () => h('p', {class: 'pt-hint', 'data-fk': 'pt-own-concern'}, 'Für ein Kind oder eine andere Person buchen Sie über „Termin finden“ auf der Startseite.');

function viewStep(step) {
  const f = F();
  const loggedIn = Boolean(S.session);
  const fields = step === 'start' ? ['identity.returning'] : stepFields(step);
  const required = step === 'start' ? ['identity.returning'] : requiredOf(step);
  const page = step === 'fragen' ? currentPage() : [];
  if (step === 'fragen') f.shownQuestions = [...new Set([...(f.shownQuestions ?? []), ...page.map(q => q.field)])];
  const ctx = {values: f.values, errors: f.errors, fields: S.fields, required, onChange: (field, opts) => { if (!opts?.silent) { f.errors = f.errors.filter(e => e.field !== field); } saveDraft(); },
    rerenderOn: ['concern.region', 'identity.contact.preference', 'identity.insurance', 'identity.accident', 'identity.returning', 'concern.intensity', 'concern.intensityRef'],
    map: {ui: (f.mapUi ??= {}), server: f.intake?.concern?.locations ?? [], intake: f.intake, onSave: saveLocations, busy: f.mapUi?.busy, error: f.mapUi?.error, part: 'main'}};
  const firstScreen = step === 'start' || (step === f.steps[0] && !needsStartQuestion(f.kind, {loggedIn}));
  const restoreOffer = f.offerRestore;
  const body = [];
  if (step === 'person' && loggedIn && !f.knownEdit && knownFields().length) body.push(knownCard());
  if (step === 'fragen') {
    const done = (f.pageSeen ?? []).length;
    const total = done + page.length + remainingAfterPage(page);
    if (page.length && !f.editFields?.length) body.push(h('p', {class: 'pt-hint', 'data-fk': 'pt-questions-left'}, total > page.length ? `${page.length === 1 ? `Frage ${done + 1}` : `Fragen ${done + 1}–${done + page.length}`} von ${total}. Fragen ohne „(nötig)“ können Sie überspringen.` : 'Fragen ohne „(nötig)“ können Sie überspringen.'));
    // Folgefragen nennen die Stelle (KI-Review P4): Sie beziehen sich auf die Hauptbeschwerde, nicht auf weitere Stellen.
    const locs = f.intake?.concern?.locations ?? f.values['concern.locations'] ?? [];
    const mainLoc = S.bodymap?.mainLocation?.(locs) ?? null;
    if (page.length && mainLoc && !f.prepare) body.push(h('p', {class: 'pt-about', 'data-fk': 'pt-questions-about'}, h('strong', null, locs.length > 1 ? 'Zu Ihrer Hauptbeschwerde: ' : 'Zu Ihrer Stelle: '), S.bodymap.locationLabel(mainLoc),
      locs.length > 1 ? h('span', {class: 'pt-hint'}, ' – die weiteren Stellen haben Sie schon einzeln beschrieben.') : null));
    if (!page.length) body.push(h('p', {'data-fk': 'pt-questions-left', role: f.refreshing ? 'status' : null}, f.refreshing ? 'Ihre Fragen werden geladen …' : 'Keine weiteren Fragen.'));
    if (f.loadError) body.push(notice({tone: 'warn', title: 'Die Fragen konnten nicht geladen werden.', text: f.loadError}));
  }
  const urgentFirst = fields[0] === URGENT_FIELD;
  // Rückfall Körperstelle/Seite: mit Körperkarte eingeklappt (offen bei Wert oder Fehler); ohne Karte offen wie bisher.
  const fallback = mapAvailable() && !hasLocations(f.values) ? fields.filter(x => x === 'concern.region' || x === 'concern.side') : [];
  let fallbackBox = null;
  for (const field of fields) {
    const q = page.find(x => x.field === field);
    const opts = {...ctx, question: q ?? null};
    if (field === URGENT_FIELD && urgentFirst) opts.title = 'Zuerst: Trifft heute etwas davon zu?';
    if (field === 'concern.text' && step !== 'frage' && step !== 'veraenderung') Object.assign(opts, {collapsed: 'In eigenen Worten beschreiben (freiwillig)', hint: 'Zum Beispiel: Was tut weh, wann, was hilft. Sie können das Feld auch leer lassen.', noWhy: true});
    if (field === 'concern.region' && fallback.length) opts.title = 'Wo haben Sie Beschwerden?';
    if (field === 'identity.insurance' && f.values[field]) opts.after = pathHint(f.values[field]);
    if (field === 'identity.accident' && f.values[field] === 'ja') opts.after = accidentHints();
    if (field === 'concern.since' && hasLocations(f.values) && mapAvailable()) opts.title = 'Seit wann haben Sie die Hauptbeschwerde ungefähr?';
    if (field === 'concern.intensityRef') Object.assign(opts, {hint: 'Eine Zahl allein ist schwer zu vergleichen. Deshalb fragen wir kurz, worauf sie sich bezieht.'});
    if (field === 'concern.intensityActivity') Object.assign(opts, {hint: 'Zum Beispiel „Treppensteigen“ oder „Arm über den Kopf heben“. Bitte nichts ausprobieren.'});
    // Fachbegriffe in Alltagssprache erklären (Bestand B13).
    const terms = ['concern.backSigns', 'concern.medications', 'concern.conditions'].includes(field) ? termsIn((q?.options ?? fieldDef(S.fields, field)?.options ?? []).map(o => o.label)) : [];
    if (terms.length) opts.hint = terms.join(' ');
    const card = h('div', {class: `pt-card${field === URGENT_FIELD ? ' pt-card--urgent' : ''}`}, fieldControl(field, opts));
    if (fallback.includes(field)) {
      if (!fallbackBox) {
        const open = fallback.some(x => f.values[x] || (f.values.unknown ?? []).includes(x) || f.errors.some(e => e.field === x));
        fallbackBox = h('details', {class: 'pt-details pt-more', 'data-fk': 'pt-more-region', open: open || null}, h('summary', null, 'Ohne Markierung: nur Körperstelle und Seite wählen'), h('div', {class: 'pt-stack-sm'}));
        body.push(fallbackBox);
      }
      fallbackBox.lastChild.append(card);
      continue;
    }
    body.push(card);
    // Weitere Stellen kompakt nach der Hauptbeschwerde und ihrer Dauer (Runde 6): eigener Block je Stelle.
    const furtherAfter = fields.includes('concern.since') ? 'concern.since' : 'concern.locations';
    if (field === furtherAfter && fields.includes('concern.locations') && mapAvailable()) {
      const further = fieldControl('concern.locations', {...ctx, map: {...ctx.map, part: 'further'}, noWhy: true});
      if (further) body.push(h('div', {class: 'pt-card', 'data-fk': 'pt-card-further'}, further));
    }
  }
  if (step === 'unterlagen') body.push(uploadSection());
  const isLast = f.returnToSummary;
  const title = step === 'fragen' && f.prepare ? 'Fragen vor Ihrem Termin' : stepTitle(step);
  return h('form', {class: 'pt-stack', 'data-fk': `pt-step-${stepNumber(step)}`, 'data-step': step, novalidate: true, onsubmit: e => { e.preventDefault(); next(step); }},
    h('h1', {tabindex: '-1'}, title),
    orient(step, {details: !firstScreen || step !== 'start'}),
    restoreOffer ? draftNotice(restoreOffer, {onYes: () => restoreDraft({...restoreOffer, tab: S.tab}), onNo: () => { delete f.offerRestore; forgetDraft(); saveDraft(); render({focusTitle: true}); }}) : null,
    f.restored ? notice({tone: 'info', fk: 'pt-draft-restore', title: 'Wir haben Ihren Entwurf von vorhin wiederhergestellt.', children: h('div', {class: 'pt-inline-choices'},
      btn({label: 'Weiter', fk: 'pt-draft-restore-continue', onClick: () => { f.restored = false; render({focusTitle: true}); }}), btn({label: 'Neu beginnen', fk: 'pt-draft-restore-new', onClick: () => clearDraft({confirm: true})}))}) : null,
    statusLine(S.flowMessage),
    errorList(f.errors),
    f.serverError ? notice({tone: 'danger', role: 'alert', fk: 'pt-server-error', title: 'Das hat nicht geklappt.', text: f.serverError}) : null,
    ...body,
    step === 'start' ? ownConcernNote() : null,
    firstScreen ? helpBox() : null,
    firstScreen ? draftNote() : null,
    h('div', {class: 'pt-bar'},
      btn({label: 'Zurück', fk: 'pt-back', iconName: 'back', onClick: () => back(step)}),
      btn({label: isLast && !(step === 'fragen' && !f.editFields?.length && remainingAfterPage(page)) ? 'Zurück zur Übersicht' : 'Weiter', variant: 'primary', type: 'submit', fk: 'pt-next', disabled: f.saving || null})));
}

// Hinweise des Unfallwegs: alle Servertexte (settings.portalRules bzw. path.hints), sonst der Rückfalltext.
function accidentHints() {
  const server = (F().intake?.path?.code === 'unfall' ? F().intake.path.hints : null) ?? (S.rules?.paths ?? []).find(p => p.code === 'unfall')?.hints ?? [];
  const hints = server.length ? server : [PATH_TEXT.unfall.hint];
  return h('div', {class: 'pt-notice pt-notice--info pt-stack-sm', 'data-fk': 'pt-accident-hints', role: firstShown('unfall')}, ...hints.map((text, i) => h('p', {'data-fk': `pt-accident-hint-${i + 1}`}, text)));
}

// Hinweis zum Versicherungsweg (ohne Unfall; den Unfallweg erklärt accidentHints an der Unfallfrage).
function pathHint(insurance) {
  const code = localPathCode(insurance, null);
  const server = F().intake?.path?.code === code ? F().intake.path : null;
  const text = PATH_TEXT[code]?.hint ?? server?.hints?.[0];
  return h('p', {class: 'pt-notice pt-notice--info', 'data-fk': 'pt-path-hint', role: firstShown(`weg-${code}`)}, text);
}
// role=status nur beim ersten Erscheinen eines Hinweises, nicht bei jedem Neuaufbau der Seite (A11y-Review C7).
const shownHints = new Set();
function firstShown(key) {
  if (shownHints.has(key)) return null;
  shownHints.add(key);
  return 'status';
}

// Bekannte Angaben (angemeldet): kein „Stimmt“-Klick nötig, „Weiter“ heißt „stimmt“ (PB14).
function knownCard() {
  const p = S.session.patient;
  const f = F();
  return h('div', {class: 'pt-card', 'data-fk': 'pt-known'},
    h('h2', null, 'Das wissen wir schon'),
    h('dl', {class: 'pt-dl'}, h('div', null, h('dt', null, 'Name'), h('dd', null, p.name ?? '–')), h('div', null, h('dt', null, 'Geburtsdatum'), h('dd', null, germanDate(p.birthDate))),
      p.insurance ? h('div', null, h('dt', null, 'Versicherung'), h('dd', null, answerText('identity.insurance', p.insurance, {fields: S.fields}))) : null),
    h('p', null, 'Stimmt das nicht? ', linkBtn({label: 'Ändern', fk: 'pt-edit-known', onClick: () => { f.knownEdit = true; render({focus: '#f-name'}); }})));
}

function back(step) {
  const f = F();
  f.errors = []; f.serverError = null;
  if (step === 'fragen' && f.editFields?.length && !f.returnToSummary) { f.editFields = null; saveDraft(); render({focusTitle: true}); return; }
  if (f.returnToSummary) { f.returnToSummary = false; f.editFields = null; go({view: 'step', step: 'pruefen'}); return; }
  // Innerhalb der Fragen: vorherige Seite.
  if (step === 'fragen' && (f.pageStack ?? []).length) {
    const prev = f.pageStack.pop();
    f.pageSeen = (f.pageSeen ?? []).filter(x => !prev.includes(x));
    f.editFields = prev;
    saveDraft(); render({focusTitle: true}); return;
  }
  const steps = visibleSteps();
  const i = steps.indexOf(step);
  if (step === 'start' || (i <= 0 && !needsStartQuestion(f.kind, {loggedIn: Boolean(S.session)}))) { saveDraft(); go(S.session && (f.tile === 'vorbereiten' || f.prepare) ? {view: 'area'} : {view: 'home'}); return; }
  const prev = i <= 0 ? 'start' : steps[i - 1];
  if (prev === 'fragen') { f.pageSeen = []; f.pageStack = []; }
  f.step = prev; saveDraft();
  goBack({view: 'step', step: prev});
}

async function next(step) {
  const f = F();
  if (f.saving) return;
  f.serverError = null;
  const fields = step === 'start' ? ['identity.returning'] : stepFields(step);
  const required = step === 'start' ? ['identity.returning'] : requiredOf(step);
  // Warnzeichen angekreuzt: sofort zum Hinweisbildschirm, ohne auf andere Pflichtangaben zu bestehen (c.7).
  const urgentNow = isUrgentValue(f.values[URGENT_FIELD]);
  f.errors = validateFields(fields, f.values, {required: urgentNow ? [] : required, today: today()});
  if (f.errors.length) { render({focus: '[data-fk="pt-errors"]'}); return; }
  const finishPage = () => {
    if (step !== 'fragen') return;
    const page = fields;
    if (f.editFields?.length) f.editFields = null;
    f.pageSeen = [...new Set([...(f.pageSeen ?? []), ...page])];
    f.pageStack = [...(f.pageStack ?? []), page];
  };
  if (f.prepare) {
    finishPage();
    if (escalated()) { f.view = 'escalation'; saveDraft(); go({view: 'escalation'}); return; }
    if (!f.returnToSummary && currentPage().length) { saveDraft(); render({focusTitle: true}); return; }
    f.returnToSummary = false;
    f.step = 'pruefen'; saveDraft(); go({view: 'step', step: 'pruefen'}); return;
  }
  f.saving = true; busy(true);
  try {
    const extraFields = step === 'person' && S.session && !f.knownEdit ? knownFields() : [];
    await savePatch([...fields, ...extraFields]);
  } catch (error) {
    f.serverError = errorText(error);
    const details = error.details?.details ?? error.details?.errors ?? null;
    if (Array.isArray(details)) f.errors = details.filter(d => d.field).map(d => ({field: d.field, text: `${patientShort(d.field, S.fields)}: bitte prüfen (${d.reason ?? 'ungültig'}).`}));
    f.saving = false; busy(false);
    render({focus: '[data-fk="pt-server-error"]'});
    return;
  }
  f.saving = false; busy(false);
  if (escalated()) { f.view = 'escalation'; saveDraft(); go({view: 'escalation'}); return; }
  finishPage();
  // Weitere Fragen-Seite im selben Schritt (pt-step-3).
  if (step === 'fragen' && currentPage().length && !f.returnToSummary) { saveDraft(); render({focusTitle: true}); return; }
  let target;
  if (f.returnToSummary) { f.returnToSummary = false; target = 'pruefen'; }
  else {
    const steps = f.steps;
    const order = step === 'start' ? -1 : steps.indexOf(step);
    target = steps[order + 1] ?? 'pruefen';
    if (target === 'fragen') { f.pageSeen = []; f.pageStack = []; f.editFields = null; }
    if (target === 'fragen' && !questionsFor().length) { f.dropFragen = true; target = steps[order + 2] ?? 'pruefen'; }
  }
  f.step = target; saveDraft();
  go({view: 'step', step: target});
}

// ---------------------------------------------------------------- Unterlagen (c.9)

function uploadSection() {
  const f = F();
  const path = f.intake?.path;
  const docs = (path?.requiredDocuments ?? []).map(plainWords);
  const asked = f.answer ? (f.intake?.review?.team?.missing ?? (f.intake?.missing ?? []).filter(m => m.kind === 'rueckfrage').map(m => m.label)) : [];
  const count = f.uploads.length;
  const input = h('input', {type: 'file', id: 'pt-file', class: 'pt-file', accept: 'application/pdf,image/png,image/jpeg', multiple: true, 'data-fk': 'pt-upload-input', disabled: count >= UPLOAD_MAX_COUNT || null, 'aria-describedby': 'pt-upload-rules',
    onchange: e => uploadFiles([...e.target.files])});
  return h('div', {class: 'pt-card', 'data-fk': 'pt-upload'},
    asked.length ? notice({tone: 'warn', fk: 'pt-asked', title: 'Die Praxis bittet Sie um:', children: h('ul', {class: 'pt-list'}, ...asked.map(x => h('li', null, plainWords(x))))}) : null,
    h('h2', null, 'Unterlagen senden (freiwillig)'),
    docs.length ? h('div', {class: 'pt-stack-sm', 'data-fk': 'pt-bring'}, h('p', null, h('strong', null, 'Bitte zum Termin mitbringen:')), h('ul', {class: 'pt-list'}, ...docs.map(d => h('li', null, d)))) : null,
    h('p', {id: 'pt-upload-rules'}, 'PDF oder Foto (JPG, PNG), bis 2 MB, höchstens 5 Dateien. Ohne Datei geht es auch: Bringen Sie die Unterlagen zum Termin mit.'),
    h('label', {class: 'pt-label', for: 'pt-file'}, 'Datei auswählen oder Foto machen'),
    input,
    f.uploadError ? h('p', {class: 'pt-field-error', role: 'alert', 'data-fk': 'pt-upload-error'}, icon('alert', {size: 16}), h('span', null, f.uploadError)) : null,
    f.uploadBusy ? h('p', {role: 'status'}, 'Datei wird gesendet …') : null,
    count ? h('ul', {class: 'pt-upload-list', 'aria-label': 'Gesendete Dateien'}, ...f.uploads.map((u, i) => h('li', {class: 'pt-upload-item', 'data-fk': `pt-upload-item-${i + 1}`},
      h('span', null, h('strong', null, u.name), ` · ${sizeText(u.size)}`), h('span', {class: 'pt-hint'}, uploadStatusWord(u.status))))) : null,
    h('p', {class: 'pt-hint'}, 'Unterlagen sieht nur das Praxisteam. Sie werden nicht automatisch ausgewertet. Eine gesendete Datei können Sie hier nicht wieder entfernen; schreiben Sie uns, wenn es die falsche war.'),
    f.answer ? h('div', {class: 'pt-field'}, h('label', {class: 'pt-label', for: 'pt-answer-text'}, 'Ihre Antwort an die Praxis', h('span', {class: 'pt-req'}, ' (freiwillig)')),
      h('textarea', {class: 'pt-textarea', id: 'pt-answer-text', rows: 3, maxlength: 300, value: f.answerText ?? '', 'data-fk': 'pt-answer-text', oninput: e => { f.answerText = e.target.value; saveDraft(); }})) : null);
}

async function uploadFiles(files) {
  const f = F();
  f.uploadError = null;
  for (const file of files) {
    const problem = uploadProblem(file, f.uploads.length);
    if (problem) { f.uploadError = `${file.name}: ${problem}`; continue; }
    f.uploadBusy = true; render({keepFocus: '#pt-file'}); busy(true);
    try {
      await ensureIntake();
      const res = await api.upload({intakeId: f.intakeId, file});
      const before = f.uploads.length;
      takeResult(res);
      if (f.uploads.length === before) f.uploads.push({id: res.extra?.uploadId ?? null, name: file.name, size: file.size, status: 'wird geprüft'});
      saveDraft();
    } catch (error) {
      f.uploadError = `${file.name}: ${errorText(error, 'upload')}`;
    } finally { f.uploadBusy = false; busy(false); }
  }
  render({keepFocus: f.uploadError ? '[data-fk="pt-upload-error"]' : '#pt-file'});
}

// ---------------------------------------------------------------- „Bitte prüfen“ (Prüfung durch den Patienten)

// Angaben in einfacher Sprache: patientReview aus /src/portal.mjs (Serverstand), sonst Rückfall aus model.mjs.
function reviewItems() {
  const f = F();
  const shown = [...new Set([...f.steps.filter(s => s !== 'fragen' && s !== 'pruefen').flatMap(s => stepFields(s)), ...(f.shownQuestions ?? []),
    ...(S.session && f.steps.includes('person') ? knownFields() : []), ...(needsStartQuestion(f.kind, {loggedIn: Boolean(S.session)}) ? ['identity.returning'] : [])])];
  const labelOf = l => S.bodymap?.locationLabel?.(l) ?? l.text ?? 'Stelle';
  let review = null;
  if (!f.prepare && f.intake && typeof S.portalModule?.patientReview === 'function') {
    try { review = S.portalModule.patientReview({...f.intake, questions: {...(f.intake.questions ?? {}), askedFields: [...new Set([...(f.shownQuestions ?? []), ...(f.intake.questions?.askedFields ?? [])])]}}); } catch { review = null; }
  }
  if (!review) review = localReview(f.values, {fields: S.fields, shown, labelOf});
  // Körperkarte „schwer zu beschreiben“/„weiß ich nicht“ deckt Körperstelle und Seite ab: keine leeren Zeilen dafür (R5P-2).
  const openMap = review.items.some(i => i.field === 'concern.locations' && ['schwer_zu_beschreiben', 'unbekannt'].includes(i.state));
  const items = review.items.filter(i => !(i.field === 'concern.text' && i.state === 'nicht_beantwortet') && !(openMap && ['concern.region', 'concern.side'].includes(i.field) && !String(i.text ?? '').trim())).map(i => ({...i, label: patientShort(i.field, S.fields) ?? i.label,
    text: ['identity.birthDate', 'identity.accidentDate'].includes(i.field) && /^\d{4}-\d{2}-\d{2}$/.test(i.text) ? germanDate(i.text) : i.text}));
  if (needsStartQuestion(f.kind, {loggedIn: Boolean(S.session)}) && f.values['identity.returning'] && !items.some(i => i.field === 'identity.returning'))
    items.push({field: 'identity.returning', label: patientShort('identity.returning', S.fields), text: answerText('identity.returning', f.values['identity.returning'], {unknown: f.values.unknown ?? [], fields: S.fields}), state: 'beantwortet'});
  return {items, note: review.note ?? REVIEW_NOTE};
}
const UNSURE = ['unbekannt', 'schwer_zu_beschreiben', 'wechselnd', 'trifft_nicht_zu', 'nicht_beantwortet'];

function viewSummary() {
  const f = F();
  const path = f.intake?.path ?? null;
  const urgent = escalated();
  const offer = mayOffer({path, escalated: urgent, urgentUnknown: urgentUnknown(), kind: f.kind, flags: f.intake?.flags});
  const review = reviewItems();
  const locBlock = locationsSummary();
  // Je Stelle eigene Zeilen (unten); doppelte Zeilen der Hauptbeschwerde in den allgemeinen Blöcken entfallen dann.
  const perLocation = locBlock ? new Set(['concern.locations', 'concern.region', 'concern.side', 'concern.since', 'concern.course', 'concern.intensity', 'concern.intensityRef', 'concern.intensityActivity', 'concern.observations']) : new Set();
  review.items = review.items.filter(i => !perLocation.has(i.field));
  const blocks = reviewBlocks(review.items).map(block => h('section', {class: 'pt-summary-block', 'data-fk': `pt-summary-${block.key}`, 'aria-labelledby': `sum-${block.key}`},
    // Ohne Ort und Dauer (stehen je Stelle oben) heißt der erste Block nach seinem Inhalt (KI-Review P14).
    h('h2', {id: `sum-${block.key}`}, block.key === 'stellen' && block.items.every(i => i.field === URGENT_FIELD) ? 'Warnzeichen heute' : block.title),
    h('dl', {class: 'pt-review'}, ...block.items.map(item => h('div', {class: `pt-review-row${UNSURE.includes(item.state) ? ' is-unsure' : ''}`, 'data-fk': `pt-review-${fieldKey(item.field)}`},
      h('dt', {class: block.items.length === 1 && block.title.endsWith(item.label) ? 'sr-only' : null}, item.label), h('dd', null, item.text, UNSURE.includes(item.state) ? h('span', {class: 'pt-tag'}, 'offen – der Arzt fragt beim Termin nach') : null),
      f.answer ? null : h('dd', {class: 'pt-review-edit'}, linkBtn({label: 'Ändern', fk: `pt-review-edit-${fieldKey(item.field)}`, ariaLabel: `${item.label} ändern`, onClick: () => jumpTo(item.field)})))))));
  if (f.steps.includes('unterlagen')) blocks.push(h('section', {class: 'pt-summary-block', 'data-fk': 'pt-summary-unterlagen', 'aria-labelledby': 'sum-unterlagen'},
    h('div', {class: 'pt-summary-head'}, h('h2', {id: 'sum-unterlagen'}, 'Unterlagen'), linkBtn({label: 'Ändern', fk: 'pt-review-edit-uploads', onClick: () => { f.returnToSummary = true; f.step = 'unterlagen'; saveDraft(); go({view: 'step', step: 'unterlagen'}); }})),
    h('p', null, f.uploads.length ? f.uploads.map(u => `${u.name} (${uploadStatusWord(u.status)})`).join(', ') : 'Keine Datei gesendet.')));
  const missing = (f.intake?.missing ?? []).filter(m => m.field !== 'consent');
  const costNeeded = needsConsent(path) && !urgent && path?.code !== 'unfall';
  const submitLabel = f.submitting ? 'Wird gesendet …' : f.answer ? 'Antwort senden' : urgent ? 'Anliegen dringend senden' : 'Anliegen senden';
  return h('div', {class: 'pt-stack', 'data-fk': 'pt-summary'},
    h('h1', {tabindex: '-1'}, f.answer ? 'Antwort an die Praxis prüfen' : 'Bitte prüfen'),
    orient('pruefen', {details: false}),
    f.serverError ? notice({tone: 'danger', role: 'alert', fk: 'pt-server-error', title: 'Ihr Anliegen wurde noch nicht gesendet.', text: f.serverError}) : null,
    h('p', {'data-fk': 'pt-review-note'}, review.note),
    f.answer ? null : reconcileBlock(),
    locBlock,
    ...blocks,
    h('section', {class: 'pt-summary-block', 'data-fk': 'pt-missing', 'aria-labelledby': 'sum-missing'}, h('h2', {id: 'sum-missing'}, 'Was noch fehlt'), missingList(missing, {jump: true})),
    costNeeded ? h('section', {class: 'pt-summary-block', 'data-fk': 'pt-cost', 'aria-labelledby': 'sum-cost'}, h('h2', {id: 'sum-cost'}, 'Kosten'),
      h('p', null, path?.costNote ?? PATH_TEXT[path?.code]?.hint), h('p', null, 'Ob Sie einverstanden sind, fragen wir Sie gleich bei der Terminwahl.')) : null,
    h('section', {class: 'pt-summary-block', 'data-fk': 'pt-after', 'aria-labelledby': 'sum-after'}, h('h2', {id: 'sum-after'}, 'Was passiert nach dem Absenden?'),
      h('p', null, f.answer ? 'Das Team sieht Ihre Antwort und meldet sich, falls noch etwas fehlt.' : afterOf())),
    h('p', {'data-fk': 'pt-todo'}, h('strong', null, 'Muss ich noch etwas tun? '), 'Ja: Absenden nicht vergessen.'),
    offer && !f.answer ? btn({label: 'Nur Anliegen senden, ohne Termin', fk: 'pt-submit-only', block: true, disabled: f.submitting || null, onClick: () => submit({only: true})}) : null,
    h('div', {class: 'pt-bar'},
      btn({label: 'Zurück', fk: 'pt-back', iconName: 'back', onClick: () => { const steps = visibleSteps(); const prev = steps[steps.indexOf('pruefen') - 1] ?? steps[0]; f.step = prev; if (prev === 'fragen') { f.pageSeen = []; f.pageStack = []; } saveDraft(); goBack({view: 'step', step: prev}); }}),
      btn({label: submitLabel, variant: 'primary', fk: 'pt-submit', disabled: f.submitting || null, onClick: () => submit({only: false})})));
}

// „Bitte prüfen“ je Stelle (Runde 6): Ort mit Genauigkeit, Ausstrahlung und die eigenen Angaben jeder Stelle, je Zeile „Ändern“.
// Hauptbeschwerde: Felder des Vorgangs; weitere Stellen: ihre eigenen Angaben. Nicht gefragt ≠ nicht beantwortet ≠ weiß ich nicht.
const LOC_SUMMARY_FIELDS = ['concern.since', 'concern.course', 'concern.intensity', 'concern.observations'];
function locationsSummary() {
  const f = F();
  const bm = S.bodymap; const P = S.portalModule;
  const intake = f.intake;
  const locs = intake?.concern?.locations ?? [];
  if (!locs.length || !bm || typeof P?.locationDetailText !== 'function' || f.prepare) return null;
  const main = bm.mainLocation(locs);
  const ordered = [...locs].sort((a, b) => (a === main ? -1 : b === main ? 1 : 0));
  const asked = new Set([...(f.shownQuestions ?? []), ...stepFields('beschwerden')]);
  const word = (l, field) => {
    const isMain = l === main;
    const state = P.locationDetailState(intake, l, field);
    if (isMain && state === 'nicht_beantwortet' && !asked.has(field)) return {text: 'nicht gefragt', state: 'nicht_erfragt'};
    return {text: P.locationDetailText(intake, l, field), state};
  };
  const extraFields = l => (l === main ? [] : DETAIL_EXTRA.filter(fd => l.details?.[fd] !== undefined || l.detailStates?.[fd]));
  return h('section', {class: 'pt-summary-block', 'data-fk': 'pt-summary-stellen', 'aria-labelledby': 'sum-stellen'},
    h('h2', {id: 'sum-stellen'}, locs.length > 1 ? 'Ihre Stellen und was dazu gehört' : 'Wo und seit wann'),
    ...ordered.map((l, i) => {
      const n = locs.indexOf(l) + 1;
      const where = [bm.locationLabel(l), l.precision && l.precision !== 'flaeche' ? bm.PRECISION_LABELS[l.precision] : l.drawn ? 'als Fläche eingezeichnet' : null,
        l.text && (l.zoneId || l.areaKey) ? `in Ihren Worten „${l.text}“` : null,
        l.radiatesTo?.length ? `strahlt aus bis ${l.radiatesTo.map(z => bm.zoneById(z)?.label).filter(Boolean).join(', ')}` : l.radiation === 'nein' ? 'strahlt nicht aus' : l.radiation === 'unbekannt' ? 'Ausstrahlung: weiß ich nicht' : null,
        l.confirmed ? 'von Ihnen bestätigt' : 'noch nicht bestätigt'].filter(Boolean).join(' · ');
      const row = (fk, label, text, state, onEdit) => h('div', {class: `pt-review-row${UNSURE.includes(state) || state === 'nicht_erfragt' ? ' is-unsure' : ''}`, 'data-fk': `pt-review-loc-${l.id}-${fk}`},
        h('dt', null, label), h('dd', null, text), h('dd', {class: 'pt-review-edit'}, linkBtn({label: 'Ändern', fk: `pt-review-edit-loc-${l.id}-${fk}`, ariaLabel: `${label} (Stelle ${n}) ändern`, onClick: onEdit})));
      return h('div', {class: 'pt-summary-location', 'data-fk': `pt-summary-location-${l.id}`},
        h('h3', null, `Stelle ${n}${l === main ? ' · Hauptbeschwerde' : ''}`),
        h('dl', {class: 'pt-review'},
          row('ort', 'Ort', where, l.confirmed ? 'beantwortet' : 'nicht_beantwortet', () => jumpToLocation(l.id)),
          ...[...LOC_SUMMARY_FIELDS, ...extraFields(l)].map(field => { const w = word(l, field); return row(fieldKey(field), patientShort(field, S.fields).replace(/ \(.*\)$/, ''), w.text, w.state, () => (l === main ? jumpTo(field) : jumpToLocation(l.id, field))); })),
        i === 0 && locs.length > 1 ? h('p', {class: 'pt-hint'}, 'Die übrigen Fragen (zum Beispiel Alltag und Auslöser) beziehen sich auf die Hauptbeschwerde.') : null);
    }));
}
const DETAIL_EXTRA = ['concern.onset', 'concern.triggers', 'concern.activities'];

// Rückfrage bei Widerspruch (Patientenreview R5P-8): neutral, ohne Bewertung; die Antwort ändert bzw. setzt die Angabe.
function reconcileBlock() {
  const f = F();
  if (!f.intake) return null;
  const questions = reconcileQuestions(f.intake, {bm: S.bodymap, structure: S.portalModule?.structureText ?? null});
  const answered = f.reconciled ?? {};
  const open = questions.filter(q => !answered[q.key]);
  const done = Object.entries(answered).map(([key, label]) => h('p', {class: 'pt-hint', role: 'status', 'data-fk': `pt-reconcile-${key}-done`}, icon('check', {size: 16}), ` Danke. Ihre Antwort: ${label}.`));
  if (!open.length && !done.length) return null;
  return h('section', {class: 'pt-summary-block pt-reconcile', 'data-fk': 'pt-reconcile', 'aria-labelledby': 'sum-reconcile'},
    h('h2', {id: 'sum-reconcile', tabindex: '-1'}, open.length ? 'Eine kurze Rückfrage' : 'Rückfrage beantwortet'),
    ...open.map(q => h('div', {class: 'pt-stack-sm', 'data-fk': `pt-reconcile-${q.key}`},
      h('p', {'data-fk': `pt-reconcile-${q.key}-text`}, q.text),
      h('div', {class: 'pt-inline-choices'}, ...q.answers.map(a => btn({label: a.label, fk: `pt-reconcile-${q.key}-${a.value}`, disabled: f.saving || null, onClick: () => answerReconcile(q, a)}))))),
    ...done,
    open.length ? h('p', {class: 'pt-hint'}, 'Wenn Sie unsicher sind, wählen Sie „Weiß ich nicht“. Der Arzt fragt beim Termin nach.') : null);
}
async function answerReconcile(q, answer) {
  const f = F();
  if (f.saving) return;
  if (q.key === 'unfall' && answer.value === 'unfall') { f.reconciled = {...(f.reconciled ?? {}), [q.key]: answer.label}; jumpTo('identity.accident'); return; }
  f.saving = true; f.serverError = null; busy(true);
  try {
    await ensureIntake();
    let patch = null;
    if (q.key === 'unfall') patch = answer.value === 'unbekannt' ? {'identity.accident': 'unbekannt'} : null;
    else if (answer.value === 'wechselnd' || answer.value === 'unbekannt') patch = {'concern.side': answer.value};
    else {
      const locations = f.intake?.concern?.locations ?? [];
      const main = S.bodymap?.mainLocation?.(locations) ?? null;
      const zone = main ? S.bodymap.zoneById(main.zoneId) : null;
      // Seite der Hauptbeschwerde tauschen: Zone, Punkt, Zeichnung und Ausstrahlung zusammen spiegeln (KI-Review A3/A4),
      // sonst widersprechen Markierung und Stelle. Die ausdrückliche Antwort gilt als Bestätigung der Seite.
      const mirrored = zone?.side && zone.side !== answer.value ? mirrorLocation(main, S.bodymap) : null;
      if (mirrored) {
        const next = cleanLocations(locations.map(l => (l.id === main.id ? {...mirrored, confirmed: true} : l)));
        patch = {'concern.locations': next};
      } else if (!locations.length && f.intake?.concern?.side !== answer.value) patch = {'concern.side': answer.value};
      // Markierte Seite bestätigt: Antwort am Server festhalten (das Team sieht sie am Hinweis).
      else if (zone?.side === answer.value) patch = {'concern.sideReviewed': 'markierung'};
    }
    if (patch) {
      takeResult(await api.action('updateIntake', {intakeId: f.intakeId, patch}));
      Object.assign(f.values, valuesFromIntake(f.intake));
    }
    f.reconciled = {...(f.reconciled ?? {}), [q.key]: answer.label};
    saveDraft();
  } catch (error) {
    f.serverError = errorText(error);
  } finally { f.saving = false; busy(false); }
  render({focus: '[data-fk="pt-reconcile"] h2'});
}

// „Was noch fehlt“: nötige Angaben mit Sprung, Unterlagen einzeln, übrige Fragen in einer Zeile (kein Fehler).
function missingList(missing, {jump = false, sent = false} = {}) {
  const needed = missing.filter(m => m.blocking);
  const docs = missing.filter(m => !m.blocking && (m.kind === 'unterlage' || m.kind === 'rueckfrage'));
  const later = missing.filter(m => !m.blocking && !docs.includes(m));
  if (!needed.length && !docs.length && !later.length) return h('p', null, sent ? 'Im Moment nichts.' : 'Nichts Nötiges. Sie können absenden.');
  return h('ul', {class: 'pt-list'},
    ...needed.map(m => h('li', null, plainWords(m.label), ' – nötig. ', jump ? h('button', {type: 'button', class: 'btn-link', onclick: () => jumpTo(m.field)}, 'Jetzt angeben') : null)),
    ...docs.map(m => h('li', null, plainWords(m.label), m.kind === 'unterlage' ? ' (bringen Sie mit oder senden Sie vorab)' : '')),
    later.length ? h('li', null, `Weitere Fragen (${later.map(m => patientShort(m.field, S.fields) === m.field ? m.label : patientShort(m.field, S.fields)).map(x => x.replace(/ \(weiß ich nicht\)$/, '')).join(', ')}) klären wir mit Ihnen. Das ist kein Fehler.`) : null);
}

async function submit({only}) {
  const f = F();
  if (f.submitting) return;
  f.submitting = true; f.serverError = null;
  // Doppelklick: Knopf sofort sperren (Server zusätzlich idempotent).
  document.querySelectorAll('[data-fk="pt-submit"], [data-fk="pt-submit-only"]').forEach(b => { b.disabled = true; });
  const label = document.querySelector('[data-fk="pt-submit"] span'); if (label) label.textContent = 'Wird gesendet …';
  busy(true);
  try {
    if (f.prepare) {
      await sendPrepare();
      f.submitting = false; busy(false); saveDraft();
      go({view: 'status'});
      return;
    }
    await ensureIntake();
    if (f.answer && String(f.answerText ?? '').trim()) {
      const base = String(f.intake?.concern?.text ?? '').trim();
      const add = `Antwort auf die Rückfrage der Praxis: ${f.answerText.trim()}`;
      const text = `${base ? `${base}\n` : ''}${add}`.slice(-600);
      takeResult(await api.action('updateIntake', {intakeId: f.intakeId, patch: {'concern.text': text}}));
      f.answerText = '';
    }
    takeResult(await api.action('submitIntake', {intakeId: f.intakeId}));
    f.submittedOnly = only;
    f.submitting = false; busy(false);
    saveDraft();
    if (f.answer) { await refreshArea(); go({view: 'status'}); return; }
    const urgent = f.intake?.status === 'eskaliert' || flagsEscalated(f.intake?.flags?.filter(x => x.code === 'dringlich'));
    // Auch ohne Direktbuchung (Versicherung unklar, Unfall, Dringlichkeit unklar) folgt die Wahl Terminwunsch oder Rückruf – keine Sackgasse.
    if (!only && !urgent && ['beschwerden', 'folgetermin'].includes(f.kind)) { f.offers = null; go({view: 'offers'}); }
    else go({view: 'status'});
  } catch (error) {
    f.submitting = false; busy(false);
    if (error.code === 'INTAKE_SUBMITTED') { go({view: 'status'}); return; }
    f.serverError = errorText(error, 'submit');
    // Dringlich und es fehlt etwas (z. B. die Rufnummer): auf dem Hinweisbildschirm nachtragen.
    if (error.code === 'INTAKE_INCOMPLETE' && (escalated() || error.details?.escalated)) { f.view = 'escalation'; saveDraft(); go({view: 'escalation'}); return; }
    render({focus: '[data-fk="pt-server-error"]'});
  }
}

async function sendPrepare() {
  const f = F();
  const fields = localQuestions('vorbereiten').map(q => q.field);
  const patch = patchOf(fields, f.values);
  const extra = takeResult(await api.action('prepareVisit', {appointmentId: f.appointmentId, patch}));
  f.bring = extra.requiredDocuments ?? [];
  await refreshArea();
}

async function refreshArea() {
  if (!S.session) return;
  try { const res = await api.state(); if (res.session && res.state?.patient) S.session = {patient: res.state.patient, state: res.state}; } catch { /* Bereich lädt beim Öffnen neu */ }
}

// ---------------------------------------------------------------- Dringlichkeit (c.7, PB11)

// Runde 12 (J12-17, KI-Festlegung R12, ärztliche Freigabe ausstehend): „Beschwerden haben sich verändert“ nutzt bei Warnzeichen denselben
// Eskalationsblock wie Buchung und Vorbereitung (escalation.unified, Testnummer) – ohne Rückrufversprechen und ohne Pflicht-Rufnummer.
function viewEscalationUnified() {
  const f = F();
  const answered = f.intake ? valuesFromIntake(f.intake) : {};
  const need = S.session ? [] : ['identity.name', 'identity.birthDate'];
  const shown = need.filter(x => !answered[x] || f.escalationEdit?.includes(x));
  f.escalationEdit = shown;
  const ctx = {values: f.values, errors: f.errors, fields: S.fields, required: need, onChange: () => saveDraft(), noWhy: true};
  const sent = Boolean(f.intake?.submittedAt);
  return h('div', {class: 'pt-stack', 'data-fk': 'pt-escalation-view'},
    escalationBox(f.intake?.escalation ?? null),
    h('p', {'data-fk': 'pt-after'}, 'Über diese Seite bekommen Sie keine schnelle Antwort. Ihre Angaben sieht das Team erst, wenn es sie öffnet.'),
    errorList(f.errors),
    f.serverError ? notice({tone: 'danger', role: 'alert', fk: 'pt-server-error', title: 'Ihr Anliegen wurde noch nicht gesendet.', text: f.serverError}) : null,
    shown.length ? h('div', {class: 'pt-card', 'data-fk': 'pt-escalation-contact'}, h('h2', null, 'Damit die Praxis Ihre Angaben zuordnen kann'), ...shown.map(x => fieldControl(x, ctx))) : null,
    h('div', {class: 'pt-bar pt-bar--stack'},
      btn({label: f.submitting ? 'Wird gesendet …' : 'Angaben trotzdem an die Praxis senden', fk: 'pt-submit', disabled: f.submitting || sent || null, onClick: () => submitUrgent(need)}),
      btn({label: 'Ich habe mich verklickt', fk: 'pt-escalation-undo', onClick: undoUrgent})));
}

function viewEscalation() {
  const f = F();
  if (f.kind === 'veraendert' && !f.prepare) return viewEscalationUnified();
  // Rufnummer zuerst (Pflicht bei Dringlichkeit, unabhängig vom Kontaktweg), dann Name, Geburtsdatum, Kontaktweg.
  const need = escalationFields({loggedIn: Boolean(S.session)});
  const answered = f.intake ? valuesFromIntake(f.intake) : {};
  const missingFields = f.prepare ? [] : need.filter(x => !answered[x] || f.escalationEdit?.includes(x));
  // Das Telefonfeld steht immer da (vorbelegt, falls schon angegeben), damit die Nummer geprüft und korrigiert werden kann.
  const shownFields = f.prepare ? [] : ['identity.contact.phone', ...missingFields.filter(x => x !== 'identity.contact.phone')];
  if (!f.prepare && answered['identity.contact.phone'] && f.values['identity.contact.phone'] === undefined) f.values['identity.contact.phone'] = answered['identity.contact.phone'];
  f.escalationEdit = shownFields;
  const ctx = {values: f.values, errors: f.errors, fields: S.fields, required: need, onChange: () => saveDraft(), rerenderOn: ['identity.contact.preference'], noWhy: true};
  const phoneCtx = {...ctx, noWhy: false, hint: ESCALATION_PHONE_NOTE, hintFk: 'pt-escalation-phone-note', question: {label: 'Unter welcher Nummer erreichen wir Sie heute?'}};
  const submitted = f.intake?.submittedAt || (f.intake?.status === 'eskaliert' && f.intake?.submitted);
  const tel = (num, text) => h('a', {class: 'pt-tel', href: `tel:${num}`}, text);
  return h('div', {class: 'pt-stack', 'data-fk': 'pt-escalation-view'},
    h('div', {class: 'pt-notice pt-notice--danger', role: 'alert', 'data-fk': 'pt-escalation', tabindex: '-1'},
      h('h1', {tabindex: '-1'}, icon('alert', {size: 24}), ' Bitte warten Sie nicht auf einen Termin'),
      h('p', null, h('strong', null, ESCALATION_TEXT)),
      h('p', {class: 'pt-tel-row'}, tel('112', 'Notruf 112'), tel('116117', 'Bereitschaftsdienst 116 117')),
      h('p', null, 'Wir geben Ihr Anliegen jetzt dringend an das Team weiter. Sie bekommen hier keinen Terminvorschlag.')),
    errorList(f.errors),
    f.serverError ? notice({tone: 'danger', role: 'alert', fk: 'pt-server-error', title: 'Ihr Anliegen wurde noch nicht gesendet.', text: f.serverError}) : null,
    shownFields.length ? h('div', {class: 'pt-card', 'data-fk': 'pt-escalation-contact'}, h('h2', null, 'Damit das Team Sie heute erreicht'),
      ...shownFields.map(x => fieldControl(x, x === 'identity.contact.phone' ? phoneCtx : ctx))) : null,
    h('p', {'data-fk': 'pt-missing'}, h('strong', null, 'Noch offen: '), missingFields.length ? missingFields.map(x => patientShort(x, S.fields)).join(', ') : 'nichts. Sie können jetzt senden.'),
    h('p', {'data-fk': 'pt-after'}, h('strong', null, 'Nach dem Absenden: '), 'Das Team sieht Ihr Anliegen sofort als dringend. Ein Arzt prüft es. Eine Wartezeit können wir hier nicht nennen.'),
    h('p', {'data-fk': 'pt-todo'}, h('strong', null, 'Muss ich noch etwas tun? '), 'Ja: Jetzt senden und erreichbar bleiben.'),
    h('div', {class: 'pt-bar pt-bar--stack'},
      btn({label: f.submitting ? 'Wird gesendet …' : 'Anliegen dringend senden', variant: 'primary', fk: 'pt-submit', disabled: f.submitting || submitted || null, onClick: () => submitUrgent(need)}),
      btn({label: 'Ich habe mich verklickt', fk: 'pt-escalation-undo', onClick: undoUrgent})));
}

async function submitUrgent(need) {
  const f = F();
  if (f.submitting) return;
  const fields = f.escalationEdit ?? [];
  f.errors = validateFields(fields, f.values, {required: fields, today: today(), phoneRequired: !f.prepare && f.kind !== 'veraendert'});
  if (f.errors.length) { render({focus: '[data-fk="pt-errors"]'}); return; }
  f.submitting = true; f.serverError = null; busy(true);
  document.querySelectorAll('[data-fk="pt-submit"]').forEach(b => { b.disabled = true; });
  try {
    if (f.prepare) {
      await sendPrepare();
    } else {
      if (fields.length) await savePatch(fields);
      if (!escalatedOnServer()) await savePatch([URGENT_FIELD]);
      takeResult(await api.action('submitIntake', {intakeId: f.intakeId}));
    }
    f.submitting = false; busy(false); f.escalationEdit = []; saveDraft();
    go({view: 'status'});
  } catch (error) {
    f.submitting = false; busy(false);
    f.serverError = errorText(error, 'submit');
    render({focus: '[data-fk="pt-server-error"]'});
  }
  void need;
}
const escalatedOnServer = () => (F().intake?.flags ?? []).some(x => x.code === 'dringlich') || F().intake?.status === 'eskaliert';

function undoUrgent() {
  const f = F();
  // Auswahl zurücksetzen und die Frage wieder zeigen; gespeichert wird erst mit der neuen Antwort (Verlauf beim Server).
  delete f.values[URGENT_FIELD];
  f.values.unknown = (f.values.unknown ?? []).filter(x => x !== URGENT_FIELD);
  f.undoneUrgent = true;
  const step = f.steps.find(s => s === 'warnzeichen' || s === 'beschwerden' || s === 'veraenderung') ?? (f.steps.includes('fragen') ? 'fragen' : f.steps[0]);
  if (step === 'fragen') { f.pageSeen = (f.pageSeen ?? []).filter(x => x !== URGENT_FIELD); f.editFields = [URGENT_FIELD]; }
  f.step = step; f.errors = [{field: URGENT_FIELD, text: 'Bitte beantworten Sie die Frage „Trifft heute etwas davon zu?“ noch einmal.'}];
  saveDraft();
  go({view: 'step', step});
}

// ---------------------------------------------------------------- Termin (c.10, PB10)

async function loadOffers() {
  const f = F();
  f.offersLoading = true; busy(true);
  try {
    // Zustimmung zum Kostenhinweis ist eine eigene Handlung; sie geht mit der nächsten Abfrage an den Server.
    const extra = takeResult(await api.action('offerSlots', {intakeId: f.intakeId, preference: preferenceOf(f.filters), ...(f.consent ? {consent: true} : {})}));
    f.offers = extra.offers ?? [];
    f.offerReason = extra.reason ?? null;
    f.offerCode = extra.code ?? null;
    f.cancelHours = extra.cancelHours ?? null;
  } catch (error) {
    f.offers = [];
    f.offerReason = errorText(error);
  } finally { f.offersLoading = false; busy(false); }
  render({keepFocus: f.keepOfferFocus ?? null, focus: f.focusOffers ?? null, focusTitle: !f.keepOfferFocus && !f.focusOffers});
  f.keepOfferFocus = null; f.focusOffers = null;
}

function viewOffers() {
  const f = F();
  if (f.offers === null || f.offers === undefined) { if (!f.offersLoading) setTimeout(loadOffers, 0); return h('div', {class: 'pt-stack', 'data-fk': 'pt-offers'}, h('h1', {tabindex: '-1'}, 'Termin wählen'), h('p', {role: 'status'}, 'Freie Termine werden geladen …')); }
  const path = f.intake?.path ?? {};
  const consentNeeded = ((needsConsent(path) && !(f.consent || path.consentGiven)) || f.offerCode === 'ZUSTIMMUNG') && !f.talkFirst;
  const list = consentNeeded ? [] : filterOffers(f.offers, f.filters);
  const chosen = f.selected != null ? list.find(o => offerKey(o) === f.selected) : null;
  const blockReason = !list.length ? null : !chosen ? 'Bitte wählen Sie zuerst einen Termin.' : null;
  const cancelHours = f.cancelHours ?? S.settings?.cancel?.minHoursBefore ?? null;
  const filterActive = f.filters.weekdays.length || f.filters.daytime !== 'egal';
  const reload = fk => { f.selected = null; f.keepOfferFocus = fk; saveDraft(); if (f.offers?.length || !NO_DIRECT_CODES.includes(f.offerCode)) loadOffers(); else render({keepFocus: fk}); };
  const wishes = h('div', {class: 'pt-stack-sm', 'data-fk': 'pt-alternatives'},
    h('fieldset', null, h('legend', {class: 'pt-label'}, 'An welchen Tagen können Sie?', h('span', {class: 'pt-req'}, ' (freiwillig)')),
      h('div', {class: 'pt-inline-choices'}, ...WEEKDAYS.map(([code, label]) => h('label', {class: 'pt-choice'},
        h('input', {type: 'checkbox', 'data-fk': `pt-weekday-${code}`, checked: f.filters.weekdays.includes(code) || null, onchange: e => { f.filters.weekdays = e.target.checked ? [...f.filters.weekdays, code] : f.filters.weekdays.filter(x => x !== code); reload(`[data-fk="pt-weekday-${code}"]`); }}),
        h('span', null, label))))),
    h('fieldset', {'data-fk': 'pt-daytime'}, h('legend', {class: 'pt-label'}, 'Welche Tageszeit?', h('span', {class: 'pt-req'}, ' (freiwillig)')),
      h('div', {class: 'pt-inline-choices'}, ...DAYTIMES.map(([code, label]) => h('label', {class: 'pt-choice'},
        h('input', {type: 'radio', name: 'daytime', value: code, 'data-fk': `pt-daytime-${code}`, checked: f.filters.daytime === code || null, onchange: () => { f.filters.daytime = code; reload(`[data-fk="pt-daytime-${code}"]`); }}),
        h('span', null, label))))),
    h('label', {class: 'pt-label', for: 'pt-earliest'}, 'Frühestens ab (freiwillig)'),
    h('input', {type: 'date', id: 'pt-earliest', class: 'pt-input', min: today(), value: f.filters.earliest ?? '', onchange: e => { f.filters.earliest = e.target.value; saveDraft(); }}),
    btn({label: 'Termin anfragen', variant: list.length ? 'secondary' : 'primary', block: true, fk: 'pt-request', onClick: requestAppointment}),
    callbackControl());
  // Kosten als eine Entscheidung (nur PKV/Selbstzahler): „Einverstanden“ oder gleich groß „Erst mit der Praxis sprechen“.
  const costDecision = consentNeeded ? h('section', {class: 'pt-card', 'data-fk': 'pt-cost', 'aria-labelledby': 'cost-h'},
    h('h2', {id: 'cost-h'}, 'Kosten'),
    h('p', null, path.costNote ?? PATH_TEXT[path.code]?.hint),
    h('p', null, h('strong', null, path.consentText ?? PATH_TEXT[path.code]?.consent ?? 'Ich habe den Hinweis gelesen.')),
    h('div', {class: 'pt-two'},
      btn({label: 'Einverstanden', variant: 'primary', fk: 'pt-consent', onClick: () => { f.consent = true; f.focusOffers = '[data-fk="pt-offers-title"]'; saveDraft(); loadOffers(); }}),
      btn({label: PATH_TEXT[path.code]?.alternative ?? 'Erst mit der Praxis sprechen', fk: 'pt-talk-first', onClick: () => { f.talkFirst = true; f.showCallback = true; render({focus: '#pt-cb-phone, [data-fk="pt-callback"]'}); }})),
    h('p', {class: 'pt-hint'}, 'Ohne Einverständnis buchen wir keinen Termin. Ein Terminwunsch oder Rückruf geht trotzdem.')) : null;
  const offersBody = list.length ? h('fieldset', {class: 'pt-stack-sm'}, h('legend', {class: 'pt-label'}, h('span', {tabindex: '-1', 'data-fk': 'pt-offers-title'}, `Freie Termine (${list.length})`)),
    ...list.map((o, i) => h('label', {class: 'pt-choice pt-choice--offer', 'data-fk': `pt-offer-${i + 1}`},
      h('input', {type: 'radio', name: 'offer', value: offerKey(o), checked: f.selected === offerKey(o) || null, onchange: () => { f.selected = offerKey(o); f.clientToken = newToken(); render({keepFocus: `[data-fk="pt-offer-${i + 1}"] input`}); }}),
      h('span', null, slotText(o, {typeLabel: f.intake?.suggestedType}))))) : null;
  return h('div', {class: 'pt-stack', 'data-fk': 'pt-offers'},
    h('h1', {tabindex: '-1'}, list.length || consentNeeded ? 'Termin wählen' : 'Termin anfragen'),
    h('div', {class: 'pt-orient', 'data-fk': 'pt-orient'}, h('p', {class: 'pt-progress-text', 'data-fk': 'pt-where'}, h('span', {'data-fk': 'pt-progress'}, 'Ihr Anliegen ist bei der Praxis · Termin'))),
    f.serverError ? notice({tone: 'danger', role: 'alert', fk: 'pt-server-error', title: 'Das hat nicht geklappt.', text: f.serverError}) : null,
    costDecision,
    !list.length && !consentNeeded ? notice({tone: f.offerCode === 'FRISCHE_VERLETZUNG' ? 'warn' : 'info', fk: 'pt-offer-reason', title: f.offers.length && !f.talkFirst ? 'Zu Ihrer Auswahl gibt es hier keinen freien Termin.' : 'Hier können wir Ihnen gerade keinen Termin direkt anbieten.',
      text: f.talkFirst ? 'Senden Sie einen Terminwunsch oder bitten Sie um einen Rückruf. Das Team klärt die Kosten mit Ihnen.' : f.offerReason ? patientReason(f.offerReason) : 'Es gibt in der nächsten Zeit keine passende freie Zeit. Sie können einen Terminwunsch senden oder um einen Rückruf bitten.'}) : null,
    offersBody,
    chosen ? h('p', {'data-fk': 'pt-book-summary'}, h('strong', null, 'Ihre Wahl: '), slotText(chosen, {typeLabel: f.intake?.suggestedType}), cancelHours ? ` Absagen geht bis ${cancelHours} Stunden vorher.` : '') : null,
    consentNeeded ? null : list.length ? h('details', {class: 'pt-details', 'data-fk': 'pt-filters', open: filterActive || f.showCallback || f.filtersOpen || null, ontoggle: e => { f.filtersOpen = e.target.open; }},
      h('summary', null, 'Kein passender Termin?'), wishes) : wishes,
    h('p', null, linkBtn({label: 'Ohne Termin abschließen', fk: 'pt-skip-offers', onClick: () => go({view: 'status'})})),
    list.length ? h('div', {class: 'pt-bar pt-bar--stack'},
      blockReason ? h('p', {class: 'pt-blocked', id: 'pt-book-reason', 'data-fk': 'pt-book-reason'}, icon('info', {size: 16}), h('span', null, blockReason)) : null,
      btn({label: f.booking ? 'Wird gebucht …' : 'Diesen Termin verbindlich buchen', variant: 'primary', block: true, fk: 'pt-book', disabled: Boolean(blockReason) || f.booking || null, describedBy: blockReason ? 'pt-book-reason' : null, onClick: book})) : null);
}
const offerKey = o => `${o.date}T${o.start}`;
const newToken = () => (globalThis.crypto?.randomUUID?.() ?? `t-${Date.now()}-${Math.random().toString(16).slice(2)}`);
const patientReason = reason => String(reason).replace(/Praxisteam/g, 'Team');

function callbackControl() {
  const f = F();
  const phoneKnown = f.values['identity.contact.preference'] === 'rueckruf' && f.values['identity.contact.phone'];
  return h('div', {class: 'pt-stack-sm'},
    !phoneKnown && f.showCallback ? h('div', {class: 'pt-field', id: 'wrap-cbphone'}, h('label', {class: 'pt-label', for: 'pt-cb-phone'}, 'Ihre Rufnummer für den Rückruf', h('span', {class: 'pt-req'}, ' (nötig)')),
      h('input', {class: 'pt-input', id: 'pt-cb-phone', type: 'tel', inputmode: 'tel', autocomplete: 'off', value: f.cbPhone ?? '', oninput: e => { f.cbPhone = e.target.value; }, onkeydown: e => { if (e.key === 'Enter') e.preventDefault(); }}),
      f.cbError ? h('p', {class: 'pt-field-error', role: 'alert'}, f.cbError) : null) : null,
    btn({label: 'Rückruf anfragen', block: true, fk: 'pt-callback', onClick: () => requestCallback(phoneKnown)}));
}

async function book() {
  const f = F();
  if (f.booking) return;
  const chosen = filterOffers(f.offers, f.filters).find(o => offerKey(o) === f.selected);
  if (!chosen) return;
  f.booking = true; f.serverError = null; busy(true);
  document.querySelector('[data-fk="pt-book"]')?.setAttribute('disabled', '');
  try {
    const payload = {intakeId: f.intakeId, slot: {date: chosen.date, start: chosen.start}, clientToken: f.clientToken ?? (f.clientToken = newToken())};
    if (f.consent) payload.consent = true;
    const extra = takeResult(await api.action('bookFromIntake', payload));
    f.booked = f.intake?.appointment ?? {...chosen, id: extra.appointmentId};
    if (extra.requiredDocuments) f.bring = extra.requiredDocuments;
    f.booking = false; busy(false); saveDraft();
    go({view: 'status'});
  } catch (error) {
    f.booking = false; busy(false);
    f.serverError = errorText(error, 'book');
    if (error.status === 409) { f.selected = null; f.offers = null; f.clientToken = null; }
    render({focus: '[data-fk="pt-server-error"]'});
  }
}

async function requestAppointment() {
  const f = F();
  f.serverError = null; busy(true);
  try {
    takeResult(await api.action('requestAppointment', {intakeId: f.intakeId, preference: preferenceOf(f.filters)}));
    f.requested = true; busy(false); saveDraft();
    go({view: 'status'});
  } catch (error) { busy(false); f.serverError = errorText(error); render({focus: '[data-fk="pt-server-error"]'}); }
}

async function requestCallback(phoneKnown) {
  const f = F();
  if (!phoneKnown && !f.showCallback) { f.showCallback = true; render({focus: '#pt-cb-phone'}); return; }
  const phone = phoneKnown ? null : String(f.cbPhone ?? '').trim();
  if (!phoneKnown && !/^[+0-9 ()/-]{5,30}$/.test(phone)) { f.cbError = 'Bitte geben Sie eine Rufnummer aus Ziffern an, zum Beispiel 0000 000000.'; render({focus: '#pt-cb-phone'}); return; }
  f.cbError = null; f.serverError = null; busy(true);
  try {
    takeResult(await api.action('requestCallback', {intakeId: f.intakeId, ...(phone ? {phone} : {})}));
    f.callback = true; busy(false); saveDraft();
    go({view: 'status'});
  } catch (error) { busy(false); f.serverError = errorText(error); render({focus: '[data-fk="pt-server-error"]'}); }
}

// ---------------------------------------------------------------- Abschluss (c.11, PB9)

function viewStatus() {
  const f = F();
  const intake = f.intake ?? {status: 'eingereicht'};
  const bring = (f.bring ?? intake.appointment?.requiredDocuments ?? intake.path?.requiredDocuments ?? []).map(plainWords);
  const st = intakeStatus(intake, {bring});
  const baseWord = f.prepare && intake.status !== 'eskaliert' ? 'in Prüfung' : intake.statusWord ? patientWord(intake.statusWord) : st.word;
  // Nach dem Absenden bleibt auf gemeinsam genutzten Geräten kein Entwurf mit Angaben zurück (QA3 N6); der Vorgangsschlüssel bleibt für die Statusansicht.
  try { sessionStorage.removeItem('gzj-pt-draft'); } catch { /* kein Speicher */ }
  const word = f.callback && !['termin_angefragt', 'gebucht', 'eskaliert'].includes(intake.status) ? `${baseWord} · Rückruf angefragt` : baseWord;
  const booked = intake.status === 'gebucht';
  const todo = booked && bring.length ? 'Ja: Bitte bringen Sie mit:' : (f.prepare && intake.status !== 'eskaliert' ? 'Nein.' : intake.todo) ?? st.todo;
  const appt = f.booked ?? (booked ? intake.appointment : null);
  const alert = intake.status === 'eskaliert';
  const nextWhat = f.callback ? 'Das Team ruft Sie zurück. Bis dahin ist noch kein Termin vergeben.' : f.answer ? 'Das Team sieht Ihre Antwort und prüft sie.'
    : f.prepare && !alert ? afterText({prepare: true})
    : f.kind === 'veraendert' && !alert ? (intake.afterSubmit ?? 'Ein Arzt sieht sich Ihre Angaben an. Danach meldet sich das Team auf dem gewählten Weg.') : st.next;
  const closed = closedText(intake);
  const openNow = (intake.missing ?? []).filter(m => m.kind === 'rueckfrage' || m.kind === 'unterlage');
  return h('div', {class: 'pt-stack', 'data-fk': 'pt-status'},
    h('h1', {tabindex: '-1'}, statusHeadline(intake, {prepare: f.prepare, answer: f.answer})),
    statusLine(S.flowMessage),
    h('div', null, statusWordEl(closed ?? word, alert ? 'alert' : st.symbol)),
    appt ? notice({tone: 'ok', fk: 'pt-booked', title: apptLine(appt), text: `${appt.typeLabel ?? typeWord(appt.typeId ?? appt.type ?? intake.suggestedType)}${appt.durationMinutes ? ` · etwa ${appt.durationMinutes} Minuten` : ''}. Gelenkzentrum Jena.`}) : null,
    h('section', {class: 'pt-answer', 'data-fk': 'pt-todo'}, h('h2', null, 'Muss ich noch etwas tun?'), h('p', null, todo),
      booked && bring.length ? h('ul', {class: 'pt-list', 'data-fk': 'pt-bring'}, ...bring.map(b => h('li', null, b))) : null),
    h('section', {class: 'pt-answer', 'data-fk': 'pt-next-what'}, h('h2', null, 'Was passiert jetzt?'), h('p', null, nextWhat)),
    ...intakeExtras(intake),
    intake.status === 'rueckfrage' ? notice({tone: 'warn', fk: 'pt-question-of-practice', title: 'Rückfrage der Praxis', children: [
      h('ul', {class: 'pt-list'}, ...(intake.question?.items ?? []).map(x => h('li', null, x))),
      btn({label: 'Fehlendes nachreichen', fk: `pt-answer-${intake.id}`, onClick: () => startAreaFlow('rueckfrage', {intake})})]}) : null,
    intake.status === 'rueckfrage' || openNow.length ? h('div', {'data-fk': 'pt-missing'}, h('p', null, h('strong', null, 'Noch offen: ')), missingList(openNow, {sent: true})) : null,
    S.session ? null : btn({label: 'Stand aktualisieren', fk: 'pt-status-refresh', block: true, onClick: refreshStatus}),
    h('details', {class: 'pt-details', 'data-fk': 'pt-sent'}, h('summary', null, 'Was Sie gesendet haben'), sentList()),
    h('p', {class: 'pt-hint', 'data-fk': 'pt-after'}, S.session ? 'Den Stand sehen Sie auch später in „Mein Bereich“.' : 'Diese Seite zeigt den Stand, solange dieses Fenster offen ist. Danach meldet sich das Team auf dem gewählten Weg.'),
    btn({label: S.session ? 'Mein Bereich' : 'Zur Startseite', variant: 'primary', block: true, fk: 'pt-status-done', onClick: () => { const area = Boolean(S.session); if (area) { S.flow = null; store.clear(); refreshArea().then(() => go({view: 'area'})); } else go({view: 'home'}); }}),
    h('p', {class: 'pt-links'}, linkBtn({label: 'Etwas ist falsch? Schreiben Sie es uns', fk: 'pt-status-correct', onClick: () => { S.flow = null; go(S.session ? {view: 'frage'} : {view: 'begin', tile: 'rueckfrage'}); }}),
      linkBtn({label: 'Angaben von diesem Gerät löschen', fk: 'pt-draft-clear', onClick: () => clearDraft({confirm: true, message: 'Angaben von diesem Gerät gelöscht. Ihr Anliegen bleibt bei der Praxis.'})})));
}

async function refreshStatus() {
  const f = F();
  busy(true);
  try {
    const res = await api.state();
    const intake = (res.state?.intakes ?? []).find(i => i.id === f.intakeId);
    if (intake) { f.intake = intake; saveDraft(); }
    S.flowMessage = 'Stand aktualisiert.';
  } catch (error) { S.flowMessage = errorText(error, 'load'); }
  finally { busy(false); }
  render({focus: '[data-fk="pt-message"]'});
  S.flowMessage = null;
}

// Zusätze zum Stand eines Vorgangs (Statusansicht und Mein Bereich): ärztliche Übergabe, neutrale Flag-Sätze, Antworten der Praxis.
export function intakeExtras(intake) {
  const handover = handoverText(intake);
  const notes = ['erledigt', 'abgebrochen', 'gebucht'].includes(intake?.status) ? [] : flagNotes(intake);
  const replies = Array.isArray(intake?.replies) ? intake.replies : [];
  return [
    handover ? h('p', {class: 'pt-notice pt-notice--info', 'data-fk': 'pt-handover'}, handover) : null,
    ...notes.map(n => h('p', {class: `pt-notice pt-notice--${n.code === 'zeitnah' ? 'warn' : 'info'}`, 'data-fk': `pt-flag-${n.code}`}, n.text)),
    replies.length ? h('section', {class: 'pt-replies', 'data-fk': 'pt-replies', 'aria-label': 'Antworten der Praxis'},
      ...replies.map((r, i) => h('div', {class: 'pt-reply', 'data-fk': `pt-reply-${i + 1}`}, h('h3', null, replyTitle(r)), h('p', {class: 'pt-letter'}, r.text)))) : null
  ].filter(Boolean);
}

function statusWordEl(word, symbol) {
  const alert = /dringend|Rückfrage/.test(word);
  return h('span', {class: `pt-status-word${alert ? ' pt-status-word--alert' : ''}`, 'data-fk': 'pt-status-word', role: 'status'}, icon(symbol ?? 'check', {size: 22}), h('span', null, word));
}

function sentList() {
  const {items} = reviewItems();
  const rows = items.map(i => h('div', null, h('dt', null, i.label), h('dd', null, i.text)));
  if (F().uploads.length) rows.push(h('div', null, h('dt', null, 'Dateien'), h('dd', null, F().uploads.map(u => u.name).join(', '))));
  return rows.length ? h('dl', {class: 'pt-dl'}, ...rows) : h('p', null, 'Keine Angaben gespeichert.');
}

// ---------------------------------------------------------------- Termin absagen oder verschieben (PB5, changeAppointment)

export function viewChangeAppointment() {
  const c = S.change ??= {appointmentId: null, change: null, weekdays: [], daytime: 'egal', text: '', error: null, result: null, sending: false};
  const appt = (S.session?.state?.appointments ?? []).find(a => a.id === c.appointmentId) ?? null;
  if (!appt) return h('div', {class: 'pt-stack', 'data-fk': 'pt-change-appointment'}, h('h1', {tabindex: '-1'}, 'Termin absagen oder verschieben'),
    notice({tone: 'info', title: 'Bitte wählen Sie den Termin in „Mein Bereich“.'}), btn({label: 'Mein Bereich', variant: 'primary', fk: 'pt-change-back', onClick: () => go({view: 'area'})}));
  const minHours = S.settings?.[c.change === 'verschieben' ? 'reschedule' : 'cancel']?.minHoursBefore ?? null;
  const hours = hoursUntil(appt, `${today()}T${new Date().toISOString().slice(11, 16)}:00Z`);
  const short = minHours !== null && hours !== null && hours < minHours;
  const when = `${apptLine(appt)} · ${appt.typeLabel ?? typeWord(appt.type)}`;
  const backToAppt = () => { S.change = null; go({view: 'appointment', id: appt.id}); };
  if (c.result) {
    return h('div', {class: 'pt-stack', 'data-fk': 'pt-change-appointment'},
      h('h1', {tabindex: '-1'}, 'Ihr Wunsch ist bei der Praxis'),
      h('div', null, statusWordEl(c.result.word, 'clock')),
      h('p', {'data-fk': 'pt-change-keep'}, CHANGE_TEXT.keep),
      c.result.short ? h('p', {class: 'pt-notice pt-notice--info', 'data-fk': 'pt-change-short'}, CHANGE_TEXT.short(c.result.minHours)) : null,
      h('section', {class: 'pt-answer', 'data-fk': 'pt-todo'}, h('h2', null, 'Muss ich noch etwas tun?'), h('p', null, 'Nein. Das Team meldet sich bei Ihnen.')),
      btn({label: 'Zurück zum Termin', variant: 'primary', block: true, fk: 'pt-change-done', onClick: backToAppt}));
  }
  const send = async () => {
    if (c.sending) return;
    c.error = null;
    if (!c.change) { c.error = 'Bitte wählen Sie: absagen oder verschieben.'; render({focus: '[data-fk="pt-change-error"]'}); return; }
    c.sending = true; busy(true);
    document.querySelector('[data-fk="pt-change-send"]')?.setAttribute('disabled', '');
    try {
      const payload = {appointmentId: appt.id, change: c.change, ...(c.change === 'verschieben' ? {preference: preferenceOf({weekdays: c.weekdays, daytime: c.daytime})} : {}), ...(c.text.trim() ? {text: c.text.trim()} : {})};
      const res = await api.action('changeAppointment', payload);
      const intake = res.extra?.intake ?? (res.state?.intakes ?? []).find(i => i.id === res.extra?.intakeId) ?? null;
      c.result = {word: patientWord(intake?.statusWord ?? 'in Prüfung'), short: res.extra?.withinDeadline === false, minHours: res.extra?.minHoursBefore ?? minHours};
      if (res.state?.patient && S.session) S.session.state = res.state;
    } catch (error) { c.error = errorText(error); }
    finally { c.sending = false; busy(false); render({focusTitle: true, focus: c.error ? '[data-fk="pt-change-error"]' : null}); }
  };
  return h('div', {class: 'pt-stack', 'data-fk': 'pt-change-appointment'},
    h('h1', {tabindex: '-1'}, c.within ? (c.change === 'absagen' ? 'Absage anfragen' : c.change === 'verschieben' ? 'Verschieben anfragen' : 'Wunsch an die Praxis senden') : 'Termin absagen oder verschieben'),
    c.within ? notice({tone: 'info', fk: 'pt-change-within', title: 'So kurz vor dem Termin geht das hier nicht mehr direkt.', text: 'Ihr Termin ist noch nicht abgesagt oder verschoben. Senden Sie uns Ihren Wunsch – der Termin bleibt gebucht, bis das Team antwortet.'}) : null,
    h('p', {'data-fk': 'pt-change-which'}, h('strong', null, 'Ihr Termin: '), when),
    c.error ? h('p', {class: 'pt-field-error', id: 'pt-change-err', role: 'alert', tabindex: '-1', 'data-fk': 'pt-change-error'}, icon('alert', {size: 16}), h('span', null, c.error)) : null,
    h('fieldset', {class: 'pt-card', 'aria-describedby': c.error && !c.change ? 'pt-change-err' : null}, h('legend', {class: 'pt-label'}, 'Was möchten Sie?', h('span', {class: 'pt-req'}, ' (nötig)')),
      h('div', {class: 'pt-choices pt-choices--row'}, ...[['absagen', 'Absagen'], ['verschieben', 'Verschieben']].map(([code, label]) => h('label', {class: 'pt-choice'},
        h('input', {type: 'radio', name: 'pt-change', value: code, checked: c.change === code || null, 'data-fk': `pt-change-${code}`, 'aria-invalid': c.error && !c.change ? 'true' : null, onchange: () => { c.change = code; render({keepFocus: `[data-fk="pt-change-${code}"]`}); }}), h('span', null, label))))),
    c.change === 'verschieben' ? h('fieldset', {class: 'pt-card'}, h('legend', {class: 'pt-label'}, 'Wann passt es Ihnen besser?', h('span', {class: 'pt-req'}, ' (freiwillig)')),
      h('div', {class: 'pt-inline-choices'}, ...WEEKDAYS.map(([code, label]) => h('label', {class: 'pt-choice'},
        h('input', {type: 'checkbox', 'data-fk': `pt-change-weekday-${code}`, checked: c.weekdays.includes(code) || null, onchange: e => { c.weekdays = e.target.checked ? [...c.weekdays, code] : c.weekdays.filter(x => x !== code); }}), h('span', null, label)))),
      h('div', {class: 'pt-inline-choices'}, ...DAYTIMES.map(([code, label]) => h('label', {class: 'pt-choice'},
        h('input', {type: 'radio', name: 'pt-change-daytime', value: code, checked: c.daytime === code || null, 'data-fk': `pt-change-daytime-${code}`, onchange: () => { c.daytime = code; }}), h('span', null, label))))) : null,
    h('div', {class: 'pt-field'}, h('label', {class: 'pt-label', for: 'pt-change-text'}, 'Möchten Sie uns noch etwas sagen?', h('span', {class: 'pt-req'}, ' (freiwillig)')),
      h('textarea', {class: 'pt-textarea', id: 'pt-change-text', rows: 3, maxlength: 300, 'data-fk': 'pt-change-text', value: c.text, oninput: e => { c.text = e.target.value; }})),
    h('p', {'data-fk': 'pt-change-keep'}, CHANGE_TEXT.keep),
    short ? h('p', {class: 'pt-notice pt-notice--info', 'data-fk': 'pt-change-short'}, CHANGE_TEXT.short(minHours)) : null,
    h('div', {class: 'pt-bar'},
      btn({label: 'Zurück', fk: 'pt-change-back', iconName: 'back', onClick: backToAppt}),
      btn({label: c.sending ? 'Wird gesendet …' : 'Wunsch senden', variant: 'primary', fk: 'pt-change-send', disabled: c.sending || null, onClick: send})));
}
