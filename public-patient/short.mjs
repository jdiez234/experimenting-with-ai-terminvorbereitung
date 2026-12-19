// Kurzwege der Patientenseite (RP1-8, Prüfschleife 1 der Runde 12): „Unterlagen senden“ und „Nach einer Behandlung geht es
// mir schlechter“ als eigene, kurze Abläufe im neuen System – ohne die Pflichtfragen des früheren Anliegenformulars.
// Vertrag: docs/API.md „Nachtrag Prüfschleife 1“ (sendDocuments, escalation.flow) und „Patientenportal“ (reportChange).
// Kein Modellaufruf; Freitext geht nur an den lokalen Server.
import {S, hooks, h, btn, linkBtn, notice, busy, gzIcon, pageHead, backLink, textField, birthField, choiceField, formErrors, emptyState, counterNode, setCounter, announce,
  escalationPanel, gateChoice, signList, sessionEndedNotice, urgentSentNotice} from './kit.mjs';
import {api, memo} from './api.mjs';
import {isSessionError, errorText, parseBirth, upcomingOf, apptShort, UPLOAD_TYPES, UPLOAD_MAX_BYTES, UPLOAD_MAX_COUNT, sizeText, uploadLimitText, signOptions, fieldDef, VERAENDERT_TODO, MAX_TEXT} from './model.mjs';

const go = (route, opts) => hooks.go(route, opts);
const render = opts => hooks.render(opts);
const today = () => S.settings?.demoDate ?? new Date().toISOString().slice(0, 10);
const stateOf = () => S.session?.state ?? {};
const guest = () => stateOf().session?.kind === 'guest';
const home = () => go(S.session && !guest() ? {view: 'area'} : {view: 'home'});
const homeLabel = () => (S.session && !guest() ? 'Zu „Mein Bereich“' : 'Zur Startseite');
// Sitzung beendet (RT2-5): eine Meldung mit dem passenden Rückweg; der Weg zurück führt nach dem Anmelden wieder hierher.
// Art des Rückwegs aus der Antwort des Servers (details.relogin: 'code' = Buchungscode, sonst Anmeldung), sonst aus der Sitzung.
const expire = error => { const kind = error?.details?.relogin === 'code' || (!error?.details?.relogin && guest()) ? 'guest' : 'account'; S.expiredKind = kind; S.sessionExpired = true; S.session = null; return kind; };
const endedNotice = (kind, back, kept) => sessionEndedNotice({kind, kept,
  onLogin: () => { S.afterLogin = back; go({view: 'login'}); }, onCode: () => { S.afterLogin = back; go({view: 'appointment'}); }});
const testNote = id => (S.freeTextNote ? h('p', {class: 'gz-testnote', id, 'data-fk': 'gz-testnote'}, gzIcon('info'), h('span', null, S.freeTextNote)) : null);
const maxBytes = () => Number(S.rules?.uploads?.maxBytes) || UPLOAD_MAX_BYTES;
const maxCount = () => Number(S.rules?.uploads?.maxPerIntake) || UPLOAD_MAX_COUNT;
const identityErrors = (v, errors) => {
  const name = String(v['identity.name'] ?? '').trim();
  if (name.length < 3 || !/\s/.test(name)) errors.push({field: 'name', text: 'Hier fehlen noch Vor- und Nachname.'});
  const birth = parseBirth(v.birthDay, v.birthMonth, v.birthYear, {today: today()});
  if (!birth.iso) errors.push({field: 'birth', text: birth.error === 'zukunft' ? 'Das Geburtsdatum liegt in der Zukunft. Bitte prüfen Sie Tag, Monat und Jahr.' : 'Hier fehlt noch das Geburtsdatum (Tag, Monat, Jahr).'});
  return birth.iso;
};

// ---------------------------------------------------------------- Unterlagen senden: ein Bildschirm

// Fotos, die größer sind als die Grenze, werden im Browser verkleinert (längste Seite schrittweise kleiner, JPEG). PDFs nicht.
export async function shrinkImage(file, limit) {
  if (!/^image\/(jpeg|png)$/.test(file?.type ?? '') || file.size <= limit || typeof createImageBitmap !== 'function') return file;
  const bitmap = await createImageBitmap(file);
  let side = Math.min(2400, Math.max(bitmap.width, bitmap.height));
  for (let i = 0; i < 6; i += 1) {
    const scale = side / Math.max(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    if (blob && blob.size <= limit) return new File([blob], String(file.name).replace(/\.(png|jpe?g)$/i, '') + '.jpg', {type: 'image/jpeg'});
    side = Math.round(side * 0.75);
  }
  return file;
}
// Prüft eine gewählte Datei; Ergebnis {file} oder {problem}.
async function takeFile(file, count) {
  if (count >= maxCount()) return {problem: `Mehr als ${maxCount()} Dateien nehmen wir hier nicht an. Bringen Sie weitere Unterlagen bitte zum Termin mit.`};
  if (!UPLOAD_TYPES.includes(file?.type)) return {problem: `„${file?.name ?? 'Datei'}“: Diese Dateiart können wir nicht annehmen. Bitte wählen Sie ein PDF oder ein Foto (JPG, PNG).`};
  if (!Number(file.size)) return {problem: `„${file.name}“ ist leer. Bitte wählen Sie eine andere Datei.`};
  let ready = file;
  if (file.size > maxBytes()) { try { ready = await shrinkImage(file, maxBytes()); } catch { ready = file; } }
  if (ready.size > maxBytes()) return {problem: `„${file.name}“ ist größer als ${sizeText(maxBytes()).replace(',0', '')}${file.type === 'application/pdf' ? '. Ein PDF können wir nicht verkleinern – bitte bringen Sie die Unterlage zum Termin mit oder fotografieren Sie die Seiten einzeln.' : ' und ließ sich nicht genug verkleinern. Bitte bringen Sie die Unterlage zum Termin mit.'}`};
  return {file: ready, shrunk: ready !== file};
}

export function renderDocs(route) {
  // Notiz und Terminwahl überstehen das Neuladen (RT2-10); Dateien kann ein Browser nicht behalten – die Seite sagt das dann.
  const kept = S.docs ? null : memo.json('docs');
  const D = S.docs ??= {files: [], note: String(kept?.note ?? ''), apptId: kept?.apptId ?? undefined, reselect: Boolean(kept?.had), values: {}, errors: [], error: null, problems: [], sending: false, intakeId: null, sentIds: [], done: null, expired: null};
  const keep = () => memo.setJson('docs', {note: D.note, apptId: D.apptId ?? null, had: D.files.length > 0});
  const drop = () => { S.docs = null; memo.set('docs', null); };
  if (route.step === 'gesendet') {
    if (!D.done) { setTimeout(() => go({view: 'docs'}, {replace: true}), 0); return h('div'); }
    const title = D.done.count === 1 ? 'Ihre Unterlage ist bei der Praxis.' : 'Ihre Unterlagen sind bei der Praxis.';
    // Der Satz unter der Überschrift wiederholt sie nicht (RT2-12, RP2-13).
    const after = String(D.done.text ?? '').replace(/^Ihre Unterlagen? (ist|sind) bei der Praxis\.\s*/u, '').trim() || 'Das Team sieht sie vor Ihrem Termin an.';
    return h('div', {class: 'pt-stack', 'data-fk': 'gz-docs-sent'},
      emptyState({mark: 'sheet', heading: 'h1', fk: 'gz-docs-done', title, text: after}),
      h('section', {class: 'pt-section'}, h('h2', null, 'Gesendet'), h('ul', {class: 'pt-list'}, ...D.done.names.map(n => h('li', null, n))),
        h('p', {class: 'pt-hint'}, 'Muss ich noch etwas tun? Nein. Die Praxis meldet sich nur, wenn etwas fehlt.')),
      h('div', {class: 'gz-actions'}, btn({label: homeLabel(), variant: 'primary', fk: 'gz-docs-home', onClick: () => { drop(); home(); }}),
        linkBtn({label: 'Weitere Unterlage senden', fk: 'gz-docs-more', onClick: () => { drop(); go({view: 'docs'}); }})));
  }
  if (S.session && D.expired) D.expired = null;
  const upcoming = S.session ? upcomingOf(stateOf().appointments ?? [], today()) : [];
  if (D.apptId === undefined) D.apptId = upcoming.length === 1 ? upcoming[0].id : null;
  const err = field => D.errors.find(e => e.field === field)?.text ?? null;
  const add = async list => {
    D.problems = [];
    for (const raw of list) {
      const res = await takeFile(raw, D.files.length);
      if (res.problem) D.problems.push(res.problem); else D.files.push({file: res.file, name: res.file.name, size: res.file.size, shrunk: res.shrunk});
    }
    D.errors = D.errors.filter(e => e.field !== 'file');
    if (D.files.length) D.reselect = false;
    keep();
    render({focus: D.problems.length ? '[data-fk="gz-docs-problems"]' : '[data-fk="gz-docs-files"]'});
    if (!D.problems.length) announce(`${D.files.length === 1 ? 'Eine Datei' : `${D.files.length} Dateien`} gewählt, noch nicht gesendet.`);
  };
  const send = async () => {
    if (D.sending) return;
    D.errors = []; D.error = null;
    const birth = S.session ? null : identityErrors(D.values, D.errors);
    if (!D.files.length) D.errors.push({field: 'file', text: 'Bitte wählen Sie mindestens eine Datei aus.'});
    if (D.note.length > 400) D.errors.push({field: 'note', text: 'Der Satz ist zu lang (höchstens 400 Zeichen).'});
    if (D.errors.length) { render({focus: '[data-fk="pt-errors"]'}); return; }
    D.sending = true; busy(true);
    // Sofort sichtbar und hörbar beschäftigt, auch bei langsamer Leitung (RT2-10); der Knopf behält den Fokus.
    const sendBtn = document.querySelector('[data-fk="gz-docs-send"]');
    sendBtn?.setAttribute('aria-busy', 'true'); sendBtn?.setAttribute('aria-disabled', 'true');
    const idle = () => { sendBtn?.removeAttribute('aria-busy'); sendBtn?.removeAttribute('aria-disabled'); };
    try {
      if (!D.intakeId) D.intakeId = (await api.action('startIntake', {kind: 'unterlagen'})).extra?.intakeId ?? null;
      if (!S.session) await api.action('updateIntake', {intakeId: D.intakeId, patch: {'identity.name': String(D.values['identity.name']).trim(), 'identity.birthDate': birth}});
      // Bereits übertragene Dateien werden bei einem zweiten Versuch nicht noch einmal gesendet.
      for (const f of D.files) { if (f.sent) continue; await api.upload({intakeId: D.intakeId, file: f.file}); f.sent = true; }
      const res = await api.action('sendDocuments', {intakeId: D.intakeId, ...(D.apptId ? {appointmentId: D.apptId} : {}), ...(D.note.trim() ? {note: D.note.trim()} : {})});
      D.done = {count: D.files.length, names: D.files.map(f => f.name), text: res.extra?.afterSubmit ?? null};
      D.sending = false; busy(false);
      memo.set('docs', null);
      await hooks.refresh?.({quiet: true});
      go({view: 'docs', step: 'gesendet'}, {replace: true});
      // Fokus liegt auf der Überschrift (render); die Ansage ersetzt „gewählt, noch nicht gesendet“ (RT2-4, RP2-13).
      announce(D.done.count === 1 ? 'Gesendet. Ihre Unterlage ist bei der Praxis.' : 'Gesendet. Ihre Unterlagen sind bei der Praxis.');
    } catch (error) {
      D.sending = false; busy(false); idle();
      // Sitzung beendet (RT2-5): eine eindeutige Meldung mit Rückweg; keine Aufforderung, es noch einmal zu versuchen.
      if (isSessionError(error) && S.session) {
        D.expired = expire(error); D.error = null; D.intakeId = null; for (const f of D.files) f.sent = false;
        render({focus: '[data-fk="gz-session-ended"]'});
        return;
      }
      D.error = errorText(error, 'submit').replace('Ihr Anliegen wurde noch nicht gesendet. ', '');
      render({focus: '[data-fk="pt-server-error"]'});
    }
  };
  const who = S.session || D.expired ? null : h('div', {class: 'gz-card', 'data-fk': 'gz-docs-who'}, h('h2', null, 'Von wem ist die Unterlage?'),
    h('p', {class: 'pt-hint'}, 'Damit die Praxis sie der richtigen Person zuordnet.'),
    textField({id: 'name', label: 'Vor- und Nachname', value: D.values['identity.name'] ?? '', maxlength: 80, error: err('name'), onInput: v => { D.values['identity.name'] = v; D.errors = D.errors.filter(e => e.field !== 'name'); }}),
    birthField({id: 'birth', label: 'Geburtsdatum', values: D.values, error: err('birth')}));
  const appt = upcoming.length > 1
    ? choiceField({id: 'docappt', label: 'Zu welchem Termin gehört die Unterlage?', value: D.apptId ?? 'keiner', quiet: ['keiner'], onChange: v => { D.apptId = v === 'keiner' ? null : v; keep(); render({keepFocus: `[data-fk="gz-opt-docappt-${v}"]`}); },
      options: [...upcoming.map(a => ({value: a.id, label: apptShort(a), sub: a.typeLabel ?? null})), {value: 'keiner', label: 'Zu keinem bestimmten Termin'}]})
    : upcoming.length === 1 ? h('p', {class: 'gz-forwhom', 'data-fk': 'gz-docs-appt'}, gzIcon('calendar'), h('span', null, 'Für Ihren Termin am ', h('strong', null, apptShort(upcoming[0])))) : null;
  const count = counterNode('doc-count', D.note.length, 400);
  const full = D.files.length >= maxCount();
  return h('div', {class: 'pt-stack', 'data-fk': 'gz-docs'},
    backLink({label: homeLabel(), onClick: () => { drop(); home(); }}),
    pageHead({title: 'Unterlagen senden', lead: 'Zum Beispiel einen Bericht, eine Überweisung oder ein Foto davon. Mehr brauchen wir dafür nicht.'}),
    D.expired ? endedNotice(D.expired, {view: 'docs'}, D.files.length ? 'Ihre gewählten Dateien und Ihr Text sind noch da. Nach dem Anmelden senden Sie von hier aus.' : 'Ihr Text auf dieser Seite ist noch da.') : null,
    formErrors(D.errors),
    D.error ? notice({tone: 'danger', role: 'alert', fk: 'pt-server-error', focusable: true, title: 'Die Unterlagen wurden noch nicht gesendet.', text: D.error}) : null,
    h('form', {class: 'pt-stack', novalidate: true, autocomplete: 'off', onsubmit: e => { e.preventDefault(); send(); }},
      who, appt,
      h('div', {class: 'pt-field', id: 'wrap-file', 'data-fk': 'gz-field-file', 'data-invalid': err('file') ? 'true' : null},
        h('input', {class: 'gz-file', id: 'doc-file', type: 'file', multiple: true, accept: '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png', disabled: full || null, 'data-fk': 'gz-docs-file', 'aria-describedby': `doc-limit${err('file') ? ' file-err' : ''}`,
          'aria-invalid': err('file') ? 'true' : null, onchange: e => { const list = [...e.target.files]; e.target.value = ''; add(list); }}),
        h('label', {class: 'btn gz-filebtn', for: 'doc-file', 'data-fk': 'gz-docs-pick'}, gzIcon('upload'), h('span', null, D.files.length ? 'Weitere Datei oder weiteres Foto wählen' : 'Foto oder Datei wählen')),
        D.reselect && !D.files.length ? h('p', {class: 'pt-hint', 'data-fk': 'gz-docs-reselect'}, 'Die Seite wurde neu geladen. Bitte wählen Sie die Datei noch einmal aus – Ihr Text ist noch da.') : null,
        h('p', {class: 'pt-hint', id: 'doc-limit', 'data-fk': 'gz-docs-limit'}, uploadLimitText(S.rules)),
        err('file') ? h('p', {class: 'pt-field-error', id: 'file-err'}, gzIcon('warn'), h('span', null, err('file'))) : null),
      D.problems.length ? notice({tone: 'warn', role: 'alert', fk: 'gz-docs-problems', focusable: true, title: D.problems.length === 1 ? 'Eine Datei konnten wir nicht annehmen.' : 'Einige Dateien konnten wir nicht annehmen.', children: h('ul', {class: 'pt-list'}, ...D.problems.map(p => h('li', null, p)))}) : null,
      D.files.length ? h('div', {class: 'pt-stack-sm', tabindex: '-1', 'data-fk': 'gz-docs-files'}, h('h2', null, D.files.length === 1 ? 'Gewählt – noch nicht gesendet' : `${D.files.length} Dateien gewählt – noch nicht gesendet`),
        h('ul', {class: 'pt-upload-list'}, ...D.files.map((f, i) => h('li', {class: 'pt-upload-item'}, h('span', null, h('strong', null, f.name), ` · ${sizeText(f.size)}${f.shrunk ? ' · verkleinert' : ''}`),
          f.sent ? h('span', {class: 'pt-hint'}, 'übertragen') : h('button', {type: 'button', class: 'btn-link', 'data-fk': `gz-docs-remove-${i}`, 'aria-label': `${f.name} entfernen`, onclick: () => { D.files.splice(i, 1); keep(); render({focus: '#doc-file'}); }}, 'Entfernen'))))) : null,
      h('div', {class: 'pt-field', id: 'wrap-note'},
        h('label', {class: 'pt-label', for: 'doc-note'}, 'Möchten Sie etwas dazu sagen?', h('span', {class: 'pt-req'}, ' (freiwillig)')),
        h('textarea', {class: 'pt-textarea gz-textarea--short', id: 'doc-note', rows: 2, maxlength: 400, autocomplete: 'off', 'data-fk': 'gz-docs-note', 'aria-describedby': 'doc-count doc-test', value: D.note, oninput: e => { D.note = e.target.value; setCounter(count, D.note.length, 400); keep(); }}),
        testNote('doc-test'), count),
      D.expired ? null : h('div', {class: 'gz-actions'}, btn({label: D.files.length > 1 ? 'Unterlagen senden' : 'Unterlage senden', variant: 'primary', type: 'submit', fk: 'gz-docs-send', disabled: D.sending || null}))));
}

// ---------------------------------------------------------------- Nach einer Behandlung geht es mir schlechter

// Drei kurze Bildschirme: Warnzeichen-Tor (wie Buchung und Vorbereitung) → bei Bedarf die Liste → „Was hat sich verändert?“.
// Bei einem Warnzeichen zeigt die nächste Seite denselben Eskalationsblock wie überall (ein Wortlaut, escalation.unified/flow).
const W = () => S.worse;
// Stand des Wegs im Fensterspeicher (RT2-1): „Zurück“ und Neuladen führen an dieselbe Stelle, der Text bleibt stehen.
const WORSE_KEEP = ['signs', 'unknown', 'list', 'text', 'since', 'intakeId', 'escalation', 'sent', 'done'];
const keepWorse = () => { const w = W(); if (w) memo.setJson('worse', Object.fromEntries(WORSE_KEEP.map(k => [k, w[k] ?? null]))); };
const dropWorse = () => { S.worse = null; memo.set('worse', null); };
const newWorse = () => {
  const k = memo.json('worse');
  const base = {signs: undefined, unknown: false, list: false, text: '', since: null, values: {}, intakeId: null, escalation: null, sent: null, errors: [], error: null, saving: false, done: null, expired: null};
  if (!k || typeof k !== 'object') return base;
  return {...base, signs: Array.isArray(k.signs) ? k.signs.filter(x => typeof x === 'string') : undefined, unknown: Boolean(k.unknown), list: Boolean(k.list), text: String(k.text ?? '').slice(0, MAX_TEXT),
    since: typeof k.since === 'string' ? k.since : null, intakeId: typeof k.intakeId === 'string' ? k.intakeId : null, escalation: k.escalation && typeof k.escalation === 'object' ? k.escalation : null,
    sent: k.sent === 'dringend' ? 'dringend' : null, done: k.done && typeof k.done === 'object' ? {todo: typeof k.done.todo === 'string' ? k.done.todo : null} : null};
};
const signsOf = () => (Array.isArray(W().signs) ? W().signs : []);
const urgentNow = () => signsOf().some(x => x !== 'keine');
const wstep = (to, opts) => { const w = W(); if (w) { w.errors = []; w.error = null; } keepWorse(); go({view: 'worse', step: to}, opts); };
const kicker = 'Nach einer Behandlung geht es mir schlechter';

async function toEscalation() {
  const w = W();
  if (w.saving) return;
  w.saving = true; w.error = null; busy(true);
  try {
    if (!w.intakeId) w.intakeId = (await api.action('startIntake', {kind: 'veraendert'})).extra?.intakeId ?? null;
    const res = await api.action('updateIntake', {intakeId: w.intakeId, patch: {'concern.urgentSigns': signsOf()}});
    const intake = (res.state?.intakes ?? []).find(i => i.id === w.intakeId) ?? null;
    w.escalation = res.extra?.escalation ?? intake?.escalation ?? null;
    w.saving = false; busy(false);
    wstep('dringend');
  } catch (error) {
    w.saving = false; busy(false);
    if (isSessionError(error) && S.session) { w.expired = expire(error); w.intakeId = null; render({focus: '[data-fk="gz-session-ended"]'}); return; }
    w.error = errorText(error);
    render({focus: '[data-fk="pt-server-error"]'});
  }
}

export function renderWorse(route) {
  const step = route.step ?? 'tor';
  // Ein abgeschlossener Weg wird nicht fortgesetzt: Wer neu beginnt, beginnt leer.
  if (step === 'tor' && (S.worse ?? memo.json('worse'))?.done) dropWorse();
  const w = S.worse ??= newWorse();
  if (S.session && w.expired) w.expired = null;
  const ended = back => (w.expired ? endedNotice(w.expired, back, 'Ihre Angaben auf dieser Seite sind noch da.') : null);
  const serverError = () => (w.error ? notice({tone: 'danger', role: 'alert', fk: 'pt-server-error', focusable: true, title: 'Das hat nicht geklappt.', text: w.error}) : null);
  const noneLabel = S.rules?.urgentSigns?.none?.label ?? 'Nein, heute nichts davon';
  const answered = signsOf().length > 0 || w.unknown;
  if (['text', 'dringend'].includes(step) && !answered) { setTimeout(() => wstep('tor', {replace: true}), 0); return h('div'); }
  if (step === 'gesendet' && !w.done) { setTimeout(() => wstep('tor', {replace: true}), 0); return h('div'); }

  if (step === 'tor') {
    return h('div', {class: 'pt-stack', 'data-fk': 'gz-worse-tor'},
      backLink({label: homeLabel(), onClick: () => { dropWorse(); home(); }}),
      pageHead({kicker, title: 'Trifft heute ein Warnzeichen zu?', lead: 'Zum Beispiel Fieber, eine heiße oder nässende Wunde, Atemnot oder eine plötzliche Lähmung.', id: 'gz-worse-h'}),
      serverError(),
      gateChoice({noneLabel, noneSub: 'Weiter: Was hat sich verändert?', value: w.list ? 'list' : signsOf().length === 1 && signsOf()[0] === 'keine' ? 'none' : null, labelledBy: 'gz-worse-h',
        onNone: () => { w.signs = ['keine']; w.unknown = false; w.list = false; wstep('text'); },
        onList: () => { if (!urgentNow()) w.signs = undefined; w.list = true; wstep('zeichen'); }}),
      h('p', {class: 'pt-hint'}, 'Bei diesen Anzeichen sollten Sie nicht auf eine Antwort der Praxis warten. Wir zeigen Ihnen dann, wen Sie anrufen.'));
  }

  if (step === 'zeichen') {
    const gateError = w.errors.find(e => e.field === 'signs');
    const options = signOptions(S.rules, {child: false, fallback: fieldDef(S.fields, 'concern.urgentSigns')?.options ?? []});
    const change = ({value, unknown, changed}) => { w.signs = value.length ? value : undefined; w.unknown = unknown; w.errors = []; keepWorse(); render({keepFocus: `[data-fk="gz-sign-${changed}"]`}); };
    const next = () => {
      if (!(signsOf().length || w.unknown)) { w.errors = [{field: 'signs', text: `Bitte wählen Sie ein Warnzeichen, „${noneLabel}“ oder „Weiß ich nicht“.`}]; render({focus: '[data-fk="pt-errors"]'}); return; }
      if (urgentNow()) toEscalation(); else wstep('text');
    };
    return h('div', {class: 'pt-stack', 'data-fk': 'gz-worse-zeichen'},
      pageHead({kicker, title: 'Welche Warnzeichen treffen zu?', lead: 'Wählen Sie alles aus, was heute zutrifft.'}),
      formErrors(gateError ? [gateError] : []), ended({view: 'worse', step: 'zeichen'}), serverError(),
      h('div', {id: 'wrap-signs'}, signList({options, value: signsOf(), unknown: w.unknown, onChange: change, noneLabel, error: gateError?.text ?? null, legend: 'Welche Warnzeichen treffen zu?', legendHidden: true,
        onNone: () => { w.signs = ['keine']; w.unknown = false; w.list = false; wstep('text'); }})),
      w.unknown ? h('p', {class: 'pt-hint'}, 'Wenn Sie unsicher sind und es schlimmer wird: 112 oder 116 117.') : null,
      urgentNow() ? h('p', {class: 'pt-hint', 'data-fk': 'gz-signs-next'}, 'Auf der nächsten Seite steht, was Sie jetzt tun.') : null,
      h('div', {class: 'pt-bar'}, btn({label: 'Zurück', fk: 'gz-back', onClick: () => wstep('tor')}), btn({label: 'Weiter', variant: 'primary', fk: 'gz-next', disabled: w.saving || null, onClick: next})));
  }

  if (step === 'dringend') {
    const flow = w.escalation?.flow ?? null;
    const sent = w.sent === 'dringend';
    const needId = !S.session && !sent;
    const err = field => w.errors.find(e => e.field === field)?.text ?? null;
    const send = async () => {
      if (w.saving) return;
      w.errors = []; w.error = null;
      const birth = needId ? identityErrors(w.values, w.errors) : null;
      if (w.errors.length) { render({focus: '[data-fk="pt-errors"]'}); return; }
      w.saving = true; busy(true);
      try {
        if (needId) await api.action('updateIntake', {intakeId: w.intakeId, patch: {'identity.name': String(w.values['identity.name']).trim(), 'identity.birthDate': birth}});
        const res = await api.action('submitIntake', {intakeId: w.intakeId});
        const intake = (res.state?.intakes ?? []).find(i => i.id === w.intakeId) ?? null;
        w.escalation = res.extra?.escalation ?? intake?.escalation ?? w.escalation;
        w.sent = 'dringend';
        // R12 Prüfschleife 3 (R3-2): „Mein Bereich“ zeigt die Meldung sofort – ohne Neuladen (wie beim normalen Senden).
        await hooks.refresh?.({quiet: true});
      } catch (error) {
        if (error.code === 'INTAKE_SUBMITTED') w.sent = 'dringend';
        else if (isSessionError(error) && S.session) w.expired = expire(error);
        else w.error = errorText(error, 'submit').replace('Ihr Anliegen wurde', 'Ihre Meldung wurde');
      }
      finally { w.saving = false; busy(false); keepWorse(); render({focus: w.expired ? '[data-fk="gz-session-ended"]' : w.error ? '[data-fk="pt-server-error"]' : '[data-fk="gz-urgent-sent"]'}); }
    };
    const after = (w.escalation?.flow ?? flow)?.afterSend ?? {title: 'Ihre Meldung ist zusätzlich bei der Praxis.', lines: ['Das Team sieht sie erst, wenn es sie öffnet. Das ersetzt keinen Anruf.']};
    const panel = escalationPanel(w.escalation, {fallbackTitle: 'Bitte heute noch ärztlich ansehen lassen'});
    return h('div', {class: 'pt-stack', 'data-fk': 'gz-worse-dringend'},
      panel,
      formErrors(w.errors), ended({view: 'worse', step: 'dringend'}), serverError(),
      sent ? urgentSentNotice(after, {said: panel.textContent}) : null,
      needId && !w.expired ? h('div', {class: 'gz-card', 'data-fk': 'gz-worse-who'}, h('h2', null, 'Wenn Sie zusätzlich senden möchten'), h('p', {class: 'pt-hint'}, 'Damit die Praxis Ihre Meldung zuordnen kann.'),
        textField({id: 'name', label: 'Vor- und Nachname', value: w.values['identity.name'] ?? '', maxlength: 80, error: err('name'), onInput: v => { w.values['identity.name'] = v; }}),
        birthField({id: 'birth', label: 'Geburtsdatum', values: w.values, error: err('birth')})) : null,
      h('div', {class: 'gz-actions'},
        sent || w.expired ? null : btn({label: flow?.sendLabel ?? w.escalation?.unified?.send ?? 'Zusätzlich an die Praxis senden (ersetzt keinen Anruf)', fk: 'gz-urgent-send', disabled: w.saving || null, onClick: send}),
        sent || w.expired || !flow?.sendNote ? null : h('p', {class: 'pt-hint'}, flow.sendNote),
        sent ? btn({label: homeLabel(), fk: 'gz-home', onClick: () => { dropWorse(); home(); }})
          : linkBtn({label: 'Ich habe mich vertippt – zurück zur Liste', fk: 'gz-urgent-undo', onClick: () => { w.signs = undefined; w.escalation = null; w.list = true; wstep('zeichen', {replace: true}); }})));
  }

  if (step === 'gesendet') {
    return h('div', {class: 'pt-stack', 'data-fk': 'gz-worse-sent'},
      emptyState({mark: 'sheet', heading: 'h1', fk: 'gz-worse-done', title: 'Ihre Meldung ist bei der Praxis.', text: 'Eine Ärztin oder ein Arzt sieht sie sich an. Das Team meldet sich bei Ihnen.'}),
      h('section', {class: 'pt-section', 'data-fk': 'pt-todo'}, h('h2', null, 'Muss ich noch etwas tun?'), h('p', null, w.done.todo ?? VERAENDERT_TODO)),
      h('div', {class: 'gz-actions'}, btn({label: homeLabel(), variant: 'primary', fk: 'gz-home', onClick: () => { dropWorse(); home(); }})));
  }

  // step === 'text'
  const sinceOptions = fieldDef(S.fields, 'concern.since')?.options ?? [];
  const count = counterNode('worse-count', w.text.length, MAX_TEXT);
  const textError = w.errors.find(e => e.field === 'worsetext')?.text ?? null;
  const send = async () => {
    if (w.saving) return;
    w.errors = []; w.error = null;
    if (w.text.trim().length < 3) w.errors.push({field: 'worsetext', text: 'Bitte beschreiben Sie kurz, was sich verändert hat.'});
    if (w.errors.length) { render({focus: '[data-fk="pt-errors"]'}); return; }
    w.saving = true; busy(true);
    try {
      const res = await api.action('reportChange', {text: w.text.trim(), ...(w.unknown ? {} : {urgentSigns: ['keine']}), ...(w.since ? {since: w.since} : {})});
      const intake = res.extra?.intake ?? (res.state?.intakes ?? []).find(i => i.id === res.extra?.intakeId) ?? null;
      const escalation = res.extra?.escalation ?? intake?.escalation ?? null;
      w.saving = false; busy(false);
      await hooks.refresh?.({quiet: true});
      // Der Text selbst kann ein Warnzeichen nennen (Wortliste des Servers): dann gilt derselbe Eskalationsblock.
      if (escalation?.unified || intake?.status === 'eskaliert') { w.escalation = escalation; w.sent = 'dringend'; w.signs = signsOf().length ? w.signs : ['keine']; wstep('dringend', {replace: true}); return; }
      w.done = {todo: intake?.todo ?? null};
      // Gesendet: Der Text wird nicht länger im Fenster gehalten; Fokus auf die Überschrift, dazu eine Ansage (RT2-4).
      w.text = ''; w.since = null;
      wstep('gesendet', {replace: true});
      announce('Gesendet. Ihre Meldung ist bei der Praxis.');
    } catch (error) {
      w.saving = false; busy(false);
      // Sitzung beendet (RT2-5): eine Meldung mit Rückweg, der Text bleibt stehen.
      if (isSessionError(error)) { w.expired = expire(error); w.error = null; keepWorse(); render({focus: '[data-fk="gz-session-ended"]'}); return; }
      w.error = errorText(error, 'submit').replace('Ihr Anliegen wurde', 'Ihre Meldung wurde');
      render({focus: '[data-fk="pt-server-error"]'});
    }
  };
  const login = to => () => { S.afterLogin = {view: 'worse', step: 'text'}; keepWorse(); go(to); };
  const name = S.session && (stateOf().persons ?? []).length > 1 ? S.session.patient?.name : null;
  return h('div', {class: 'pt-stack', 'data-fk': 'gz-worse-text'},
    pageHead({kicker, title: 'Was hat sich verändert?', lead: 'Ein, zwei Sätze genügen. Eine Ärztin oder ein Arzt sieht sich das an.'}),
    name ? h('p', {class: 'gz-forwhom', 'data-fk': 'gz-worse-who'}, gzIcon('person'), h('span', null, 'Meldung für ', h('strong', null, name))) : null,
    formErrors(w.errors, () => 'worsetext'), serverError(),
    // Wer nicht angemeldet ist, erfährt vor dem Schreiben, wie gesendet wird (RT2-11); nach Sitzungsablauf steht hier die eine Meldung (RT2-5).
    w.expired ? ended({view: 'worse', step: 'text'}) : S.session ? null : notice({tone: 'info', fk: 'gz-worse-login', title: 'Zum Senden öffnen Sie bitte Ihren Termin oder melden sich an.', text: 'So weiß die Praxis, von wem die Meldung kommt. Was Sie hier schreiben, bleibt dabei stehen.',
      children: h('div', {class: 'pt-two'}, btn({label: 'Termin mit Buchungscode öffnen', fk: 'gz-worse-code', onClick: login({view: 'appointment'})}), btn({label: 'Anmelden', fk: 'gz-worse-signin', onClick: login({view: 'login'})}))}),
    h('form', {class: 'pt-stack', novalidate: true, autocomplete: 'off', onsubmit: e => { e.preventDefault(); if (S.session) send(); }},
      h('div', {class: 'pt-field', id: 'wrap-worsetext', 'data-invalid': textError ? 'true' : null},
        h('label', {class: 'pt-label', for: 'worse-text'}, 'Ihre Beschreibung'),
        h('textarea', {class: 'pt-textarea', id: 'worse-text', rows: 4, maxlength: MAX_TEXT, autocomplete: 'off', 'data-fk': 'gz-worse-input', 'aria-invalid': textError ? 'true' : null, 'aria-describedby': `worse-hint worse-count worse-test${textError ? ' worse-err' : ''}`,
          value: w.text, oninput: e => { w.text = e.target.value; setCounter(count, w.text.length, MAX_TEXT); keepWorse(); }}),
        h('p', {class: 'pt-hint', id: 'worse-hint'}, 'Zum Beispiel: „Seit zwei Tagen ist das Knie wieder dicker und wärmer als nach der Spritze.“'),
        textError ? h('p', {class: 'pt-field-error', id: 'worse-err'}, gzIcon('warn'), h('span', null, textError)) : null,
        testNote('worse-test'), count),
      sinceOptions.length ? choiceField({id: 'wsince', label: h('span', null, 'Seit wann ist es so?', h('span', {class: 'pt-req'}, ' (freiwillig)')), layout: 'grid', value: w.since, options: sinceOptions,
        onChange: v => { w.since = v; keepWorse(); render({keepFocus: `[data-fk="gz-opt-wsince-${v}"]`}); }}) : null,
      h('div', {class: 'pt-bar'},
        btn({label: 'Zurück', fk: 'gz-back', onClick: () => wstep(w.list ? 'zeichen' : 'tor')}),
        S.session ? btn({label: 'An die Praxis senden', variant: 'primary', type: 'submit', fk: 'gz-worse-send', disabled: w.saving || null}) : null)));
}
