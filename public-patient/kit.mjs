// Bausteine der Patientenseite: Zustand, Knöpfe, Hinweise, Felder mit „Warum fragen wir das?“, „Weiß ich nicht“ und
// weiteren Antwortzuständen, Körperkarte, Alltagskarten, Dialog. DOM-Erzeugung über h() aus /ui.mjs (ohne innerHTML).
// Jeder Knopf hat ein sichtbares Wort. Radio- und Ankreuzfelder bleiben sichtbar und anklickbar (Browserprüfung klickt sie).
import {h, icon} from '../ui.mjs';
import {gzIcon, gzMark, gzCheck} from './icons.mjs';
import {UNKNOWN, NO_UNKNOWN, fieldKey, fieldDef, whyText, splitBirth, URGENT_FIELD, URGENT_NOTE, toggleUrgent, MAX_TEXT, STATE_LABELS, urgentGroups,
  MAX_LOCATIONS, MAX_LOCATION_TEXT, nextLocationId, simplifyPoints, needsMain, BODY_FRAME, RADIATION_CHOICES, WIDE_ZONES, needsBothSidesQuestion, bodyAreas,
  REGION_PLAN, REGIONAL_OUTLINES, areaKeyOf, defaultRegionalView, regionalEdges, regionalSentence, mirrorLocation, sideOfLocation, areaForTouched,
  detailValues, detailsOf, mergeDetails, DETAIL_OPTIONAL, detailFieldsShown, termsIn, answerText,
  dateParts, timeWord, apptShort, durationWord, apptState, stampWord, devWordsIn, SIGN_KEYWORDS, firstName} from './model.mjs';

export {h, icon, gzIcon, gzMark, gzCheck};

// Gemeinsamer Zustand (nur im Arbeitsspeicher; Entwurf zusätzlich in sessionStorage, siehe flow.mjs).
export const S = {
  portal: null,        // settings.portal (öffentlich)
  rules: null,         // settings.portalRules
  ai: null,            // settings.ai (Verfügbarkeit der KI-Hilfe)
  fields: null,        // PORTAL_FIELDS aus /src/portal.mjs (oder Rückfall)
  kindFields: null,    // KIND_FIELDS aus /src/portal.mjs
  bodymap: null,       // /src/bodymap.mjs (Zonen, confirmText); ohne Modul gilt der Rückfall Körperstelle/Seite
  session: null,       // {patient, state} nach Anmeldung (Testkonto, Konto oder Gast mit Buchungscode)
  flow: null,          // laufendes Anliegen
  message: null,       // Statusmeldung nach Navigation („Entwurf gelöscht.“)
  pending: 0,
  quietNotes: false,   // Portal: Entwicklervermerke an Feldern nicht zeigen (ein Kennzeichen im Kopf, docs/R12-DESIGN-RICHTUNG.md 3.4)
  freeTextNote: 'Bitte nur erfundene Angaben – keine echten Gesundheitsdaten.' // Zeile unter jedem Freitextfeld (T12-3); null blendet sie aus
};
export const hooks = {go: null, render: null, saveDraft: null};

export function btn({label, fk = null, variant = 'secondary', onClick = null, disabled = false, type = 'button', iconName = null, block = false, describedBy = null, pressed = null, ariaLabel = null}) {
  return h('button', {type, class: `btn btn-${variant}${block ? ' btn-block' : ''}`, 'data-fk': fk, disabled: disabled || null, 'aria-describedby': describedBy, 'aria-pressed': pressed === null ? null : String(pressed), 'aria-label': ariaLabel, onclick: onClick},
    iconName ? icon(iconName) : null, h('span', null, label));
}
export const linkBtn = ({label, fk = null, onClick, ariaLabel = null}) => h('button', {type: 'button', class: 'btn-link', 'data-fk': fk, 'aria-label': ariaLabel, onclick: onClick}, label);

export function notice({tone = 'info', title = '', text = '', children = null, role = null, fk = null, iconName = null, focusable = false}) {
  const sym = iconName ?? {danger: 'alert', warn: 'alert', info: 'info', ok: 'check'}[tone];
  return h('div', {class: `pt-notice pt-notice--${tone}`, role, 'data-fk': fk, tabindex: focusable ? '-1' : null},
    title ? h('p', {class: 'pt-notice-title'}, icon(sym), h('span', null, title)) : null,
    text ? h('p', null, text) : null, children);
}

// Beschäftigt: nach 400 ms erscheint eine sichtbare und angesagte Rückmeldung (T12-11); die Seite wird nie gesperrt.
let slowTimer = null;
export function busy(on) {
  S.pending = Math.max(0, S.pending + (on ? 1 : -1));
  const app = document.getElementById('app');
  app?.classList.toggle('is-pending', S.pending > 0);
  let pill = document.getElementById('gz-busy');
  if (S.pending > 0) {
    if (!slowTimer && !pill) slowTimer = setTimeout(() => {
      slowTimer = null;
      if (S.pending <= 0 || document.getElementById('gz-busy')) return;
      document.body.append(h('p', {id: 'gz-busy', class: 'pt-toast pt-notice pt-notice--info gz-noprint', role: 'status'}, 'Einen Moment bitte – wird gespeichert …'));
    }, 400);
  } else {
    clearTimeout(slowTimer); slowTimer = null;
    pill?.remove();
  }
}

let idCounter = 0;
export const uid = p => `${p}-${++idCounter}`;

// Kurze Ansage in #live (index.html, aria-live=polite). Erst leeren, dann setzen: gleiche Texte werden erneut angesagt.
let liveTimer = null;
export function announce(text) {
  const live = document.getElementById('live');
  if (!live || !text) return;
  live.textContent = '';
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => { live.textContent = text; }, 80);
}

// Fokus im Bild halten (WCAG 2.4.11): nicht über dem Bildrand und nicht unter der festen unteren Leiste (.pt-bar).
export function revealFocus(el) {
  if (!el || typeof el.getBoundingClientRect !== 'function' || !document.contains(el)) return;
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return;
  const bar = [...document.querySelectorAll('.pt-bar')].find(b => !b.contains(el) && ['sticky', 'fixed'].includes(getComputedStyle(b).position));
  const barTop = bar ? bar.getBoundingClientRect().top : window.innerHeight;
  const bottom = Math.min(window.innerHeight, barTop > r.top ? barTop : window.innerHeight);
  if (r.top < 0 || r.bottom > bottom) el.scrollIntoView({block: 'center'});
}

// Zeichenzähler: am Feld per aria-describedby; Live-Region erst ab 80 % der Grenze (sonst eine Ansage bei jedem Zeichen).
export function setCounter(node, length, max) {
  if (!node) return;
  node.textContent = `${length} von ${max} Zeichen`;
  if (length >= Math.ceil(max * 0.8)) node.setAttribute('aria-live', 'polite'); else node.removeAttribute('aria-live');
}
export function counterNode(id, length, max) { const el = h('p', {class: 'pt-counter', id}); setCounter(el, length, max); return el; }

// „Warum fragen wir das?“ als kompakter Aufklapper direkt unter der Frage (Tastatur ohne Zusatzlogik).
export function why(field, serverWhy, prepWhy = null) {
  return h('details', {class: 'pt-why', 'data-fk': `pt-why-${fieldKey(field)}`},
    h('summary', null, 'Warum fragen wir das?'), h('p', null, whyText(field, serverWhy, prepWhy)));
}

// Kompakte Darstellung kurzer Auswahlen (PB2): Raster, eine Zeile oder Skala 0–10.
// Review PR10-3: Ausstrahlungsziele je Region der Stelle (key = Zonenschlüssel ohne Seite; mid = mittige Zone ohne Seite). Reihenfolge von nah nach fern.
const RADIATION_TARGETS = Object.freeze({
  'Rücken': [{key: 'gesaess', label: 'Gesäß'}, {key: 'oberschenkel-hinten', label: 'Oberschenkel'}, {key: 'kniekehle', label: 'Knie'}, {key: 'wade', label: 'Wade/Unterschenkel'}, {key: 'fuss-vorne', label: 'Fuß'}],
  Nacken: [{key: 'schulter-oben', label: 'Schulter'}, {key: 'oberarm-aussen', label: 'Oberarm'}, {key: 'unterarm-vorne', label: 'Unterarm'}, {key: 'finger', label: 'Hand/Finger'}],
  Schulter: [{key: 'nacken', label: 'Nacken', mid: true}, {key: 'oberarm-aussen', label: 'Oberarm'}, {key: 'unterarm-vorne', label: 'Unterarm'}, {key: 'finger', label: 'Hand/Finger'}],
  Ellenbogen: [{key: 'oberarm-aussen', label: 'Oberarm'}, {key: 'unterarm-vorne', label: 'Unterarm'}, {key: 'finger', label: 'Hand/Finger'}],
  'Hand/Handgelenk': [{key: 'unterarm-vorne', label: 'Unterarm'}, {key: 'ellenbogen-vorne', label: 'Ellenbogen'}, {key: 'oberarm-aussen', label: 'Oberarm'}],
  'Hüfte': [{key: 'leiste', label: 'Leiste'}, {key: 'oberschenkel-vorne', label: 'Oberschenkel'}, {key: 'knie-vorne', label: 'Knie'}, {key: 'wade', label: 'Wade/Unterschenkel'}],
  Knie: [{key: 'oberschenkel-vorne', label: 'Oberschenkel'}, {key: 'wade', label: 'Wade/Unterschenkel'}, {key: 'fuss-vorne', label: 'Fuß'}],
  'Fuß/Sprunggelenk': [{key: 'wade', label: 'Wade/Unterschenkel'}, {key: 'knie-vorne', label: 'Knie'}]
});
const VAGUE_REACH = Object.freeze({'Rücken': {dir: 'bein', label: 'Ins Bein, weiß nicht genau wie weit'}, Nacken: {dir: 'arm', label: 'In den Arm, weiß nicht genau wie weit'}});
const sideOfZones = (ids, bm) => { const sides = [...new Set(ids.map(id => bm.zoneById(id)?.side).filter(Boolean))]; return sides.length === 2 ? 'beide' : sides[0] ?? null; };
const LAYOUTS = {'concern.region': 'grid', 'concern.since': 'grid', 'concern.side': 'row', 'identity.returning': 'row', 'concern.intensity': 'scale', 'concern.course': 'grid'};

// Ein Feld nach Typ. ctx: {values, errors, fields, required, onChange, question (aus extra.next), hint, after, title, rerenderOn}.
export function fieldControl(field, ctx) {
  const {values, errors = [], fields, required = []} = ctx;
  const def = {...(fieldDef(fields, field) ?? {}), ...(ctx.question ?? {})};
  // ns: eigener Namensraum (z. B. Angaben je weiterer Stelle „s2“), damit IDs und data-fk eindeutig bleiben.
  const key = ctx.ns ? `${ctx.ns}-${fieldKey(field)}` : fieldKey(field);
  const id = `f-${key}`;
  const error = errors.find(e => e.field === field);
  const errId = `${id}-err`;
  const unknownList = values.unknown ?? [];
  const isUnknown = unknownList.includes(field) || values[field] === UNKNOWN;
  const stateNow = values.states?.[field] ?? null;
  // Runde 8 (P16, Terminvorbereitung): höchstens ein Ausweichknopf „Weiß ich nicht / schwer zu sagen“ (gespeichert als unbekannt);
  // „wechselnd“ und „trifft nicht zu“ bleiben echte Antworten.
  const states = (def.states ?? fieldDef(fields, field)?.states ?? []).filter(st => STATE_LABELS[st] && !(ctx.oneEscape && st === 'schwer_zu_beschreiben'));
  // R10-Review PR3-8 (Schleife 3): Kurzform „Weiß nicht“ (bricht in schmalen Spalten nicht mehr um).
  const unknownText = ctx.oneEscape ? 'Weiß nicht' : 'Weiß ich nicht';
  const allowUnknown = !NO_UNKNOWN.includes(field) && def.allowUnknown !== false;
  // R11-Review P11-9 (Terminvorbereitung, S.noReq): „freiwillig“ steht einmal auf der Willkommensseite statt an jeder Frage; „(nötig)“ bleibt.
  const reqText = required.includes(field) ? ' (nötig)' : S.noReq ? '' : ' (freiwillig)';
  const plus = extra => (reqText ? `${reqText.slice(0, -1)}, ${extra})` : ` (${extra})`);
  const label = ctx.title ?? def.label;
  const set = (value, {unknown = false, state = null} = {}) => {
    const list = (values.unknown ?? []).filter(f => f !== field);
    if (unknown) list.push(field);
    values.unknown = list;
    const st = {...(values.states ?? {})};
    delete st[field];
    if (state) st[field] = state;
    values.states = st;
    if (unknown || state) delete values[field]; else values[field] = value;
    ctx.onChange?.(field);
  };
  const errNode = error ? h('p', {class: 'pt-field-error', id: errId}, icon('alert', {size: 16}), h('span', null, error.text)) : null;
  // Bei Fehlern tragen auch Radio- und Ankreuzfelder aria-invalid (Textfelder setzen es selbst).
  const wrap = (...children) => {
    const el = h('div', {class: 'pt-field', 'data-fk': `pt-field-${key}`, 'data-invalid': error ? 'true' : null, id: `wrap-${key}`}, ...children);
    if (error && !['text', 'phone', 'date'].includes(def.type)) el.querySelectorAll('input[type="radio"], input[type="checkbox"]').forEach(i => i.setAttribute('aria-invalid', 'true'));
    return el;
  };
  const legend = (extra = reqText) => h('legend', {class: 'pt-label', id: ctx.legendId ?? null}, label, h('span', {class: 'pt-req'}, extra));
  const hint = ctx.hint ? h('p', {class: 'pt-hint', 'data-fk': ctx.hintFk ?? null}, ctx.hint) : null;
  const rerender = fk => hooks.render?.({keepFocus: `[data-fk="${fk}"]`});
  // „Weiß ich nicht“ und die erlaubten Antwortzustände als gleichwertige Antworten (gleiche Gruppe, gleiche Größe).
  const unknownChoice = (name, type = 'radio', {rerenderAlways = false, text = unknownText} = {}) => allowUnknown ? h('label', {class: 'pt-choice pt-choice--unknown'},
    h('input', {type, name, value: UNKNOWN, checked: isUnknown || null, 'data-fk': `pt-unknown-${key}`, onchange: e => { if (e.target.checked) set(null, {unknown: true}); else set(null); if (type === 'checkbox' || rerenderAlways) rerender(`pt-unknown-${key}`); }}),
    h('span', null, text)) : null;
  const stateChoices = (name, type = 'radio', {rerenderAlways = false} = {}) => states.map(st => h('label', {class: 'pt-choice pt-choice--unknown'},
    h('input', {type, name, value: st, checked: stateNow === st || null, 'data-fk': `pt-state-${key}-${st}`, onchange: e => { if (e.target.checked) set(null, {state: st}); else set(null); if (type === 'checkbox' || rerenderAlways) rerender(`pt-state-${key}-${st}`); }}),
    h('span', null, STATE_LABELS[st])));

  if (field === 'identity.birthDate') {
    const parts = values.birthDay || values.birthMonth || values.birthYear ? {day: values.birthDay ?? '', month: values.birthMonth ?? '', year: values.birthYear ?? ''} : splitBirth(values[field]);
    // autocomplete aus (T12-3): Der Browser soll hier keine echten Daten vorschlagen – es werden nur erfundene Angaben erwartet.
    const input = (part, text, ac, size) => h('label', null, text,
      h('input', {class: 'pt-input', id: part === 'day' ? id : `${id}-${part}`, inputmode: 'numeric', autocomplete: 'off', 'data-ac': ac, maxlength: size, value: parts[part], 'aria-invalid': error ? 'true' : null, 'aria-describedby': error ? errId : null,
        oninput: e => { values[`birth${part[0].toUpperCase()}${part.slice(1)}`] = e.target.value.replace(/\D/g, ''); ctx.onChange?.(field, {silent: true}); }}));
    return wrap(h('fieldset', null, legend(), h('div', {class: 'pt-birth'}, input('day', 'Tag (TT)', 'bday-day', 2), input('month', 'Monat (MM)', 'bday-month', 2), input('year', 'Jahr (JJJJ)', 'bday-year', 4))),
      errNode, ctx.noWhy ? null : why(field, def.why, def.prepWhy));
  }

  if (def.type === 'locations') return bodymapControl(field, ctx, {def, key, error, errNode, states, stateNow, set, reqText});
  if (def.type === 'activities') return activitiesControl(field, ctx, {def, key, error, errNode, states, stateNow, set, isUnknown, unknownChoice, stateChoices, legend, wrap});

  if (def.type === 'text' || def.type === 'phone' || def.type === 'date') {
    const long = def.type === 'text' && (def.max ?? 0) > 100;
    const max = def.max ?? MAX_TEXT;
    const blocked = isUnknown || Boolean(stateNow);
    const counter = long && !ctx.noCounter ? counterNode(`${id}-count`, String(values[field] ?? '').length, max) : null;
    // Hinweis direkt am Freitextfeld (T12-3), per aria-describedby verbunden.
    const testNote = def.type === 'text' && field !== 'identity.name' && S.freeTextNote && !ctx.noTestNote ? h('p', {class: 'gz-testnote', id: `${id}-test`, 'data-fk': 'gz-testnote'}, gzIcon('info'), h('span', null, S.freeTextNote)) : null;
    const attrs = {class: long ? 'pt-textarea' : 'pt-input', id, name: key, value: blocked ? '' : (values[field] ?? ''), maxlength: def.type === 'date' ? null : max,
      'aria-invalid': error ? 'true' : null, 'aria-describedby': [error ? errId : null, counter ? `${id}-count` : null, ctx.hint ? `${id}-hint` : null, testNote ? `${id}-test` : null].filter(Boolean).join(' ') || null,
      autocomplete: 'off', inputmode: def.type === 'phone' ? 'tel' : null, type: long ? null : def.type === 'date' ? 'date' : def.type === 'phone' ? 'tel' : 'text', disabled: blocked || null,
      oninput: e => { values[field] = e.target.value; if (counter) setCounter(counter, e.target.value.length, max); ctx.onChange?.(field, {silent: true}); },
      // Enter in einem einzeiligen Feld sendet nicht ab (c.15).
      onkeydown: e => { if (e.key === 'Enter' && !long) e.preventDefault(); }};
    const control = long ? h('textarea', {...attrs, rows: ctx.rows ?? 4}) : h('input', attrs);
    const extras = [];
    if (allowUnknown && field !== 'concern.text') extras.push(h('label', {class: 'pt-choice pt-choice--unknown'},
      h('input', {type: 'checkbox', checked: isUnknown || null, 'data-fk': `pt-unknown-${key}`, onchange: e => { set(null, {unknown: e.target.checked}); rerender(`pt-unknown-${key}`); }}), h('span', null, unknownText)));
    extras.push(...stateChoices(`st-${key}`, 'checkbox'));
    const hintNode = ctx.hint ? h('p', {class: 'pt-hint', id: `${id}-hint`, 'data-fk': ctx.hintFk ?? null}, ctx.hint) : null;
    // ctx.lead (Terminvorbereitung, Patientenreview P8-15): Vorschläge zum Antippen zwischen Frage und Textfeld; das Feld heißt dann ctx.textLabel.
    const inner = ctx.lead ? [h('p', {class: 'pt-label pp-lead-q'}, label, h('span', {class: 'pt-req'}, reqText)), ctx.noWhy ? null : why(field, def.why, def.prepWhy), ctx.lead,
      h('label', {class: 'pt-label pt-label--small', for: id}, ctx.textLabel ?? 'In eigenen Worten'), hintNode, control, testNote, counter, extras.length ? h('div', {class: 'pt-choices pt-choices--row'}, ...extras) : null, errNode]
      : [h('label', {class: 'pt-label', for: id}, label, h('span', {class: 'pt-req'}, reqText)), ctx.noWhy ? null : why(field, def.why, def.prepWhy), hintNode, control, testNote, counter,
      extras.length ? h('div', {class: 'pt-choices pt-choices--row'}, ...extras) : null, errNode];
    // Freitext eingeklappt (PB2); das Textfeld bleibt im DOM und ist per Skript befüllbar.
    if (ctx.collapsed) return wrap(h('details', {class: 'pt-more', 'data-fk': `pt-more-${key}`, open: String(values[field] ?? '').length || error ? true : null}, h('summary', null, ctx.collapsed), h('div', {class: 'pt-field'}, ...inner)));
    return wrap(...inner);
  }

  if (field === URGENT_FIELD || ctx.urgentList) {
    const current = values[field];
    const name = `q-${key}`;
    const none = (def.options ?? []).find(x => x.value === 'keine') ?? {value: 'keine', label: 'Nein, nichts davon'};
    // Runde 8 (O3): Hinweis unter einer Option (z. B. „Nicht gemessen?“ beim Fieber).
    const checkbox = opt => h('label', {class: 'pt-choice'}, h('input', {type: 'checkbox', name, value: opt.value, checked: (Array.isArray(current) && current.includes(opt.value)) || null, 'data-fk': `pt-urgent-${opt.value}`,
      onchange: e => { set(toggleUrgent(values[field], opt.value, e.target.checked)); rerender(`pt-urgent-${opt.value}`); }}), h('span', null, opt.label, opt.hint ? h('span', {class: 'pt-choice-hint', 'data-fk': `pt-urgent-hint-${opt.value}`}, opt.hint) : null));
    const urgentNow = Array.isArray(current) && current.some(c => c !== 'keine');
    // Terminvorbereitung (ctx.urgentFlat): eine Liste in fester Reihenfolge (zuerst Stufe „sofort“, die Stufe sieht der Patient nicht).
    const groups = ctx.urgentFlat ? [{key: 'alle', title: null, options: (def.options ?? []).filter(o => o.value !== 'keine')}] : urgentGroups(def.options);
    return wrap(h('fieldset', {'aria-describedby': error ? errId : null}, legend(' (nötig, mehrere möglich)'), ctx.noWhy ? null : why(field, def.why, def.prepWhy),
      ctx.urgentHeader ? h('p', {class: 'pt-urgent-header', 'data-fk': 'pt-urgent-header'}, ctx.urgentHeader) : null,
      ...groups.map(group => h('div', {class: 'pt-group', role: 'group', 'aria-label': group.title ?? 'Warnzeichen'}, group.title ? h('p', {class: 'pt-group-title'}, group.title) : null, h('div', {class: 'pt-choices'}, ...group.options.map(checkbox)))),
      h('div', {class: 'pt-choices pt-choices--end'}, checkbox(none), allowUnknown ? h('label', {class: 'pt-choice pt-choice--unknown'},
        h('input', {type: 'checkbox', checked: isUnknown || null, 'data-fk': `pt-unknown-${key}`, onchange: e => { set(null, {unknown: e.target.checked}); rerender(`pt-unknown-${key}`); }}), h('span', null, unknownText)) : null)),
      ctx.urgentFooter ? h('p', {class: 'pt-urgent-footer', 'data-fk': 'pt-urgent-footer'}, ctx.urgentFooter) : null,
      S.quietNotes ? null : h('p', {class: 'pt-note'}, def.note ?? URGENT_NOTE),
      urgentNow ? notice({tone: 'danger', role: 'alert', title: 'Bitte warten Sie nicht auf einen Termin.', text: 'Bei Lebensgefahr rufen Sie sofort 112. Auf der nächsten Seite steht, was Sie jetzt tun.'}) : null,
      isUnknown && ctx.unsureHint !== false ? h('p', {class: 'pt-hint', 'data-fk': 'pt-urgent-unsure-hint'}, ctx.unsureHint ?? 'Wenn Sie unsicher sind und es schlimmer wird: 112 oder 116 117, siehe oben.') : null,
      errNode);
  }

  if (def.type === 'multi') {
    const current = Array.isArray(values[field]) ? values[field] : [];
    const name = `q-${key}`;
    const exclusive = ['keine', 'nein'];
    // Runde 10: höchstens maxItems Angaben (z. B. Erwartung an den Termin). Review PR10-11: weitere Felder bleiben bedienbar und fokussierbar;
    // ein weiteres Häkchen wird nicht gesetzt, sondern angesagt („Höchstens 2 – bitte zuerst eine andere abwählen“, role=status).
    const max = def.maxItems ?? fieldDef(fields, field)?.maxItems ?? null;
    const full = max && current.length >= max;
    const overNote = max && S.maxNotice === key ? h('p', {class: 'pt-hint pt-max-note', role: 'status', 'data-fk': `pt-max-${key}`}, `Höchstens ${max} – bitte zuerst eine andere abwählen.`) : null;
    // ctx.afterLegend (Terminvorbereitung, Review PR10-12): z. B. „Nichts davon“ direkt unter der Frage, im Rahmen der Frage.
    return wrap(h('fieldset', {'aria-describedby': error ? errId : null}, legend(max ? plus(`höchstens ${max}`) : plus('mehrere möglich')), ctx.afterLegend ?? null, ctx.noWhy ? null : why(field, def.why, def.prepWhy), hint,
      h('div', {class: 'pt-choices'}, ...(def.options ?? []).map(opt => h('label', {class: 'pt-choice'}, h('input', {type: 'checkbox', name, value: opt.value, checked: (current.includes(opt.value) && !isUnknown && !stateNow) || null, 'data-fk': `pt-opt-${key}-${opt.value}`,
        'aria-describedby': overNote ? `pt-max-${key}` : null,
        onchange: e => {
          if (e.target.checked && full && !exclusive.includes(opt.value)) { e.target.checked = false; S.maxNotice = key; announce(`Höchstens ${max} – bitte zuerst eine andere abwählen.`); rerender(`pt-opt-${key}-${opt.value}`); return; }
          if (S.maxNotice === key) S.maxNotice = null;
          let list = (Array.isArray(values[field]) ? values[field] : []).filter(v => v !== opt.value);
          if (e.target.checked) list = exclusive.includes(opt.value) ? [opt.value] : [...list.filter(v => !exclusive.includes(v)), opt.value];
          set(list.length ? list : null);
          rerender(`pt-opt-${key}-${opt.value}`);
        }}), h('span', null, opt.label))), ...stateChoices(`st-${key}`, 'checkbox'), unknownChoice(name, 'checkbox')), overNote), def.note && !(S.quietNotes && devWordsIn(def.note).length) ? h('p', {class: 'pt-note', 'data-fk': `pt-note-${key}`}, def.note) : null, errNode);
  }

  if (def.type === 'state') {
    const current = values[field] && typeof values[field] === 'object' ? values[field] : null;
    const name = `q-${key}`;
    const textId = `${id}-text`;
    return wrap(h('fieldset', {'aria-describedby': error ? errId : null}, legend(), ctx.noWhy ? null : why(field, def.why, def.prepWhy),
      h('div', {class: 'pt-choices pt-choices--row'}, ...(def.options ?? [{value: 'keine', label: 'Nein'}, {value: 'bekannt', label: 'Ja'}]).map(opt => h('label', {class: 'pt-choice'},
        h('input', {type: 'radio', name, value: opt.value, checked: (current?.state === opt.value && !isUnknown) || null, 'data-fk': `pt-opt-${key}-${opt.value}`, onchange: () => { set(opt.value === 'bekannt' ? {state: 'bekannt', ...(current?.text ? {text: current.text} : {})} : {state: 'keine'}); rerender(`pt-opt-${key}-${opt.value}`); }}),
        h('span', null, opt.label))), unknownChoice(name, 'radio', {rerenderAlways: true}))),
      current?.state === 'bekannt' && !isUnknown ? h('div', {class: 'pt-field'}, h('label', {class: 'pt-label', for: textId}, S.noReq ? 'Welche?' : 'Welche? (freiwillig)'),
        h('input', {class: 'pt-input', id: textId, maxlength: def.max ?? 200, value: current.text ?? '', onkeydown: e => { if (e.key === 'Enter') e.preventDefault(); },
          oninput: e => { values[field] = {state: 'bekannt', ...(e.target.value ? {text: e.target.value} : {})}; ctx.onChange?.(field, {silent: true}); }})) : null,
      errNode);
  }

  // enum: Radiogruppe (Pfeiltasten durch den Browser). Antwortzustände und „Weiß ich nicht“ in derselben Gruppe.
  const name = `q-${key}`;
  const layout = ctx.layout ?? LAYOUTS[field] ?? null;
  const options = (def.options ?? []).filter(opt => !(opt.value === 'unklar' && allowUnknown && field !== 'identity.insurance' && field !== 'identity.accident'));
  const scale = layout === 'scale';
  const choice = opt => {
    const ownUnknown = opt.value === 'unklar' && (field === 'identity.insurance' || field === 'identity.accident');
    const fk = ownUnknown ? `pt-unknown-${key}` : `pt-opt-${key}-${opt.value.replace(/[^\p{L}\p{N}_-]/gu, '_')}`;
    const text = ownUnknown && field === 'identity.accident' ? 'Weiß ich nicht' : scale ? opt.value : opt.label;
    return h('label', {class: `pt-choice${ownUnknown ? ' pt-choice--unknown' : ''}`},
      h('input', {type: 'radio', name, value: opt.value, checked: (values[field] === opt.value && !isUnknown && !stateNow) || null, 'data-fk': fk, 'aria-label': scale ? opt.label : null,
        onchange: () => { set(opt.value); if (ctx.rerenderOn?.includes(field)) rerender(fk); }}),
      h('span', {'aria-hidden': scale ? 'true' : null}, text));
  };
  // R11-Review P11-9: „Weiß nicht“ immer als letzte Antwort (z. B. nach „Das wechselt“).
  const extra = field === 'identity.insurance' || field === 'identity.accident' ? [] : [...stateChoices(name), unknownChoice(name)];
  return wrap(h('fieldset', {'aria-describedby': error ? errId : null}, legend(), ctx.noWhy ? null : why(field, def.why, def.prepWhy), hint,
    scale && ctx.scaleHint !== false ? h('p', {class: 'pt-hint'}, 'Es ist Ihre eigene Einschätzung.') : null,
    h('div', {class: `pt-choices${layout ? ` pt-choices--${layout}` : ''}`}, ...options.map(choice), ...(scale ? [] : extra)),
    // Endpunkte sichtbar (KI-Review P5); für Bildschirmleser tragen die Knöpfe selbst den Text.
    scale ? h('p', {class: 'pt-scale-ends', 'aria-hidden': 'true', 'data-fk': `pt-scale-ends-${key}`}, h('span', null, '0 = keine'), h('span', null, '10 = stärkste vorstellbare')) : null,
    scale && extra.length ? h('div', {class: 'pt-choices pt-choices--row'}, ...extra) : null),
    ctx.after ?? null, errNode);
}

// ---------------------------------------------------------------- Alltag (Aktivitätskarten mit Text)

function activitiesControl(field, ctx, {def, key, errNode, isUnknown, stateNow, set, unknownChoice, stateChoices, legend, wrap}) {
  const {values} = ctx;
  const current = Array.isArray(values[field]) ? values[field] : [];
  const statuses = def.statuses ?? [];
  const setStatus = (activity, status) => {
    const list = current.filter(x => x.activity !== activity);
    list.push({activity, status});
    // Reihenfolge der Karten beibehalten.
    const order = (def.options ?? []).map(o => o.value);
    set(list.sort((a, b) => order.indexOf(a.activity) - order.indexOf(b.activity)));
  };
  // Je weiterer Stelle eigener Zustand und eigene Kennungen (ns), damit sich die Karten nicht mit der Hauptbeschwerde mischen.
  const pre = ctx.ns ? `${ctx.ns}-` : '';
  const ui = ctx.ns ? (S.flow ? ((S.flow.activityUiNs ??= {})[ctx.ns] ??= {}) : {}) : (ctx.activityUi ??= S.flow?.activityUi ?? (S.flow ? (S.flow.activityUi = {}) : {}));
  // Immer genau eine offene Karte: die gewählte oder die erste ohne Antwort (Tastatur und Bildschirmleser folgen dem Fokus).
  const openNow = ui.open ?? (isUnknown || stateNow ? null : (def.options ?? []).find(o => !current.some(x => x.activity === o.value))?.value ?? null);
  const card = opt => {
    const chosen = current.find(x => x.activity === opt.value)?.status ?? null;
    if (!chosen && openNow !== opt.value) {
      return h('div', {class: 'pt-activity pt-activity--done', 'data-fk': `pt-activity-${pre}${opt.value}`},
        h('p', null, h('strong', null, opt.label)),
        linkBtn({label: 'beantworten', fk: `pt-activity-${pre}${opt.value}-open`, ariaLabel: `${opt.label} beantworten`, onClick: () => { ui.open = opt.value; hooks.render?.({keepFocus: `[data-fk="pt-activity-${pre}${opt.value}-${statuses[0]?.value}"]`}); }}));
    }
    // Beantwortete Karten schrumpfen auf eine Zeile mit „ändern“; so bleibt die Seite kurz.
    if (chosen && ui.open !== opt.value && !isUnknown && !stateNow) {
      return h('div', {class: 'pt-activity pt-activity--done', 'data-fk': `pt-activity-${pre}${opt.value}`},
        h('p', null, h('strong', null, `${opt.label}: `), statuses.find(st => st.value === chosen)?.short ?? statuses.find(st => st.value === chosen)?.label ?? chosen),
        linkBtn({label: 'ändern', fk: `pt-activity-${pre}${opt.value}-change`, ariaLabel: `${opt.label} ändern`, onClick: () => { ui.open = opt.value; hooks.render?.({keepFocus: `[data-fk="pt-activity-${pre}${opt.value}-${chosen}"]`}); }}));
    }
    return h('fieldset', {class: 'pt-activity', 'data-fk': `pt-activity-${pre}${opt.value}`},
      h('legend', {class: 'pt-activity-title'}, opt.label),
      h('div', {class: 'pt-choices pt-choices--compact'}, ...statuses.map(st => h('label', {class: `pt-choice${st.value === 'unbekannt' ? ' pt-choice--unknown' : ''}`},
        h('input', {type: 'radio', name: `act-${pre}${opt.value}`, value: st.value, checked: (chosen === st.value && !isUnknown && !stateNow) || null, 'data-fk': `pt-activity-${pre}${opt.value}-${st.value}`,
          onchange: () => {
            ui.open = null; setStatus(opt.value, st.value);
            const nextOpen = (def.options ?? []).find(o => !(values[field] ?? []).some(x => x.activity === o.value));
            announce(`${opt.label}: ${st.label}.${nextOpen ? ` Weiter mit ${nextOpen.label}.` : ' Alle Karten beantwortet.'}`);
            hooks.render?.({keepFocus: nextOpen ? `[data-fk="pt-activity-${pre}${nextOpen.value}-${statuses[0]?.value}"]` : `[data-fk="pt-activity-${pre}${opt.value}-change"]`});
          }}),
        h('span', null, st.label)))));
  };
  return wrap(h('fieldset', null, legend(S.noReq ? ' (nur was Sie wissen)' : ' (freiwillig, nur was Sie wissen)'), ctx.noWhy ? null : why(field, def.why, def.prepWhy),
    // Review PR10-5 (Kürze ohne Inhaltsverlust): der Sicherheitsteil bleibt.
    // R10-Review PR3-13 (Schleife 3): mit Bezug („schätzen“ statt „ausprobieren“).
    // R12 Prüfschleife 3: bei weiteren Stellen nicht noch einmal (ctx.hintSeen, Vorbereitung).
    ctx.hintSeen ? null : h('p', {class: 'pt-hint'}, 'Schätzen Sie einfach – bitte nichts extra ausprobieren.'),
    h('div', {class: 'pt-activities'}, ...(def.options ?? []).map(card)),
    h('div', {class: 'pt-choices pt-choices--row'}, ...stateChoices(`st-${key}`, 'checkbox'), unknownChoice(`q-${key}`, 'checkbox', {text: ctx.oneEscape ? 'Weiß zu allem nicht' : 'Weiß ich zu allem nicht'}))), errNode);
}

// ---------------------------------------------------------------- Körperkarte

const SVG_NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else el.setAttribute(k, String(v));
  }
  for (const child of children.flat()) if (child) el.append(child);
  return el;
}
// Ruhige Figur im Rahmen 100 × 220 (gleiches Raster wie die Zonen in /src/bodymap.mjs), ohne Gesicht und ohne anatomischen
// Anspruch. Eine Hand: weiche Teilformen (Rumpf, Arm, Bein) werden zweimal gezeichnet – erst als Kontur, dann als Fläche –, so
// entsteht ein einziger, durchgehender Umriss. Blickrichtung ohne Gesicht: vorn Schlüsselbeine, Nabel, Kniescheiben, Zehen;
// hinten Wirbelsäule, Schulterblätter, Kniekehlen, Fersen. Gelenke als kleine Cyan-Punkte (Gelenklinie der Marke).
// Alle Teilformen sind für die im Bild rechte Körperhälfte gezeichnet und werden gespiegelt.
const FIG_TORSO = 'M49.4 19 L53.6 19 C53.6 25 53.8 29.5 55.6 31.6 C58 34.2 63 35.4 67.5 37.5 C71 39.5 71.6 46 70.6 52 C70 63 66.8 72 66.2 82 C65.8 92 69.5 98 69.8 106 C70 112 64 116 58 117.5 C54.5 118.3 52 118.6 49.4 118.6 Z';
const FIG_ARM = 'M66 38.4 C72 36.8 77.6 40 78.6 46 C80 58 81 68 81.6 78 C83 88 84 96 84 102 C86 105 86.6 113 84.6 118 C83.4 121.6 79.6 121.6 78.6 118 C77 113 77.4 106 78 102 C77 94 74.6 86 73.6 78 C72.6 68 71 58 69 52 Z';
const FIG_LEG = ['M51 104 L69.6 104 C70.6 122 67 142 65.6 157 C66.6 165 67 172 66 180 C65 190 63.6 196 63 201', 'C55 194 53 186 53 178 C53 170 54 164 54 157 C53 140 51.5 125 51 112 Z'];
const FIG_FOOT = {vorne: 'C64.8 204 66.8 211 65.2 214.8 C63.8 218 56.6 218 55.2 215 C53.6 211.5 54.6 205 55.5 201', hinten: 'C64.2 204 64.6 208.5 63.6 210.8 C62.2 213.6 56.4 213.6 55 210.8 C54 208.5 54.6 204 55.5 201'};
const FIG_JOINTS = [[72.2, 44.5], [77.6, 78], [81, 101.6], [60.2, 110], [59.6, 159.6], [59.3, 201.2]];
const FIG_DETAIL = {
  vorne: {side: ['M52.4 38.8 Q58 40.2 64.6 37.6', 'M56.2 156.2 Q59.6 152.8 63 156.2', 'M56.4 213.4 Q60.3 211.6 64.4 213.2'], mid: []},
  hinten: {side: ['M55.6 47 Q61.5 44.8 64.8 49.6 Q63.8 56.5 57.6 59', 'M52.6 119.8 Q58 123.4 65 120.4', 'M56.4 158.4 Q59.6 161.4 62.8 158.4', 'M59.3 189 L59.3 198'], mid: ['M50 34 L50 106']}
};
const FLIP = 'matrix(-1 0 0 1 100 0)';
export function figure(view) {
  const key = view === 'hinten' ? 'hinten' : 'vorne';
  const shapes = [FIG_TORSO, FIG_ARM, `${FIG_LEG[0]} ${FIG_FOOT[key]} ${FIG_LEG[1]}`];
  const half = flip => svg('g', {transform: flip ? FLIP : null}, ...shapes.map(d => svg('path', {d})));
  const layer = cls => svg('g', {class: cls}, svg('ellipse', {cx: 50, cy: 12.4, rx: 7.6, ry: 9.6}), half(false), half(true));
  const lines = flip => svg('g', {transform: flip ? FLIP : null}, ...FIG_DETAIL[key].side.map(d => svg('path', {d})));
  const joints = flip => svg('g', {transform: flip ? FLIP : null}, ...FIG_JOINTS.map(([cx, cy]) => svg('circle', {cx, cy, r: 1.25})));
  return svg('g', {class: `pt-figure pt-figure--${key}`, 'aria-hidden': 'true'},
    layer('pt-figure-edge'), layer('pt-figure-body'),
    svg('g', {class: 'pt-figure-line'}, lines(false), lines(true), ...FIG_DETAIL[key].mid.map(d => svg('path', {d})), key === 'vorne' ? svg('circle', {class: 'pt-figure-navel', cx: 50, cy: 93, r: 0.7}) : null),
    svg('g', {class: 'pt-figure-joint'}, joints(false), joints(true)));
}
// Umriss einer Regionalansicht (Rahmen 100 × 100, für die rechte Seite gezeichnet; links gespiegelt). Arten: „b“ Körperfläche
// (Zonenmitten liegen darin), „h“ Körperfläche außerhalb des Rahmens (Hinterkopf im Nackenausschnitt), „g“ angedeutete
// Gegenseite, „l“ Linie, „j“ Gelenkpunkt.
const RFIG_CLASS = {b: 'body', h: 'body', g: 'ghost', l: 'line', j: 'joint'};
export function regionalOutline(viewKey, mirror = false, cls = 'pt-rfigure') {
  return svg('g', {class: cls, 'aria-hidden': 'true', transform: mirror ? FLIP : null},
    ...(REGIONAL_OUTLINES[viewKey] ?? []).map(([kind, d]) => svg('path', {d, class: `${cls}-${RFIG_CLASS[kind] ?? 'line'}`})));
}
// Nackenausschnitt der Rückenansicht (60 × 45 um die Nackenzonen; der Hinterkopf liegt oberhalb des Rahmens 100 × 100).
const NECK_BOX = '20 -16 60 45';
// Wörter in den Zonen der Regionalansichten (nur dort, wo die Fläche sie trägt und der Umriss allein nicht genügt).
const RZONE_WORDS = Object.freeze({
  'huefte-vorne': {leiste: 'Leiste', 'huefte-aussen': 'außen', 'oberschenkel-vorne': 'Oberschenkel'},
  'huefte-hinten': {gesaess: 'Gesäß', 'huefte-aussen': 'außen', 'oberschenkel-hinten': 'Oberschenkel'},
  ruecken: {nacken: 'Nacken', gesaess: 'Gesäß'}
});
// Nächste Zone zu einem Punkt: zuerst die Zone, die ihn enthält (zoneAt), sonst die nächstgelegene im Umkreis von 8 Einheiten.
function nearestZone(bm, view, x, y, only = null) {
  const pool = only ?? bm.zonesOfView(view);
  const hit = only ? pool.find(z => ((x - z.shape.cx) / z.shape.rx) ** 2 + ((y - z.shape.cy) / z.shape.ry) ** 2 <= 1) : bm.zoneAt(view, x, y);
  if (hit) return hit;
  let best = null;
  for (const z of pool) {
    const d = Math.hypot(x - z.shape.cx, y - z.shape.cy) - Math.max(z.shape.rx, z.shape.ry);
    if (d < 8 && (!best || d < best.d)) best = {z, d};
  }
  return best?.z ?? null;
}

// Ausschnitt einer Detailansicht: Umriss der Zonen mit Rand, mindestens 18 Einheiten breit und hoch.
function areaBox(area) {
  const xs = area.zones.flatMap(z => [z.shape.cx - z.shape.rx, z.shape.cx + z.shape.rx]);
  const ys = area.zones.flatMap(z => [z.shape.cy - z.shape.ry, z.shape.cy + z.shape.ry]);
  let [x0, x1, y0, y1] = [Math.min(...xs) - 4, Math.max(...xs) + 4, Math.min(...ys) - 4, Math.max(...ys) + 4];
  const grow = (a, b, min) => { const d = Math.max(0, min - (b - a)) / 2; return [a - d, b + d]; };
  [x0, x1] = grow(x0, x1, 18); [y0, y1] = grow(y0, y1, 18);
  return {x: x0, y: y0, width: x1 - x0, height: y1 - y0};
}
const toFrame = (svgEl, e) => {
  const pt = svgEl.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
  const m = svgEl.getScreenCTM(); if (!m) return null;
  const p = pt.matrixTransform(m.inverse());
  return [p.x, p.y];
};
// Versatz beim Setzen mit dem Finger (Einheiten im Rahmen 100): bei 320 px Breite etwa 45 px oberhalb der Fingerspitze.
const AIM_OFFSET = 14;
const DRAG_PX = 6;
const HOLD_MS = 250;
const clamp100 = v => Math.min(100, Math.max(0, Math.round(v * 10) / 10));
const SIDE_ADJ = {rechts: 'rechte', links: 'linke'};
const upperFirstKit = t => String(t ?? '').replace(/^\p{Ll}/u, c => c.toUpperCase());

// Grober Bereich, Ansicht und Seite einer Stelle (für „Ändern“ und die Markierung auf der Gesamtfigur).
function coarseOf(l, bm) {
  const zone = bm.zoneById(l?.zoneId);
  const side = zone?.side ?? l?.point?.side ?? l?.side ?? null;
  const viewKey = l?.regionalView ?? (l?.point && bm.regionalViewByKey?.(l.point.view) ? l.point.view : null);
  const planOf = pred => Object.entries(REGION_PLAN).find(([, p]) => pred(p))?.[0] ?? null;
  if (viewKey) return {key: planOf(p => p.views.includes(viewKey) && (!l.areaKey || p.areas.includes(l.areaKey))) ?? planOf(p => p.views.includes(viewKey)), side, viewKey};
  if (zone && zone.view !== 'detail') {
    for (const view of ['vorne', 'hinten']) {
      const a = bodyAreas(bm, view).find(x => x.zones.some(z => z.id === zone.id));
      if (a) return {key: areaKeyOf(a.id), side: a.side, viewKey: null, figureView: view};
    }
  }
  if (zone) {
    const key = planOf(p => p.views.some(v => bm.regionalShapes(v, zone.side ?? 'rechts').some(s => s.zoneId === zone.id)));
    if (key) return {key, side, viewKey: REGION_PLAN[key].views.find(v => bm.regionalShapes(v, zone.side ?? 'rechts').some(s => s.zoneId === zone.id)) ?? null};
  }
  if (l?.areaKey) { const key = planOf(p => p.areas.includes(l.areaKey)); if (key) return {key, side, viewKey: REGION_PLAN[key].views[0] ?? null}; }
  return null;
}
const coarseLabel = (bm, key, side) => {
  for (const view of ['vorne', 'hinten']) { const a = bodyAreas(bm, view).find(x => areaKeyOf(x.id) === key && (x.side ?? null) === (side ?? null)); if (a) return a.label; }
  for (const view of ['vorne', 'hinten']) { const a = bodyAreas(bm, view).find(x => areaKeyOf(x.id) === key); if (a) return a.label; }
  return key;
};

// Bestätigungssatz (Seite und Region) einer Stelle; Rückfall für reine Genauigkeitsangaben ohne Ort.
function confirmOf(l, bm) {
  // Eigene Worte mit Körperbereich bzw. Seite (KI-Review P3): Wortlaut zuerst, Bereich und Seite dahinter.
  if (l?.text && !l.zoneId && !l.point && !l.drawn && (l.areaKey || l.side)) {
    const where = l.areaKey ? bm.areaLabel(l.areaKey, l.side) : `${SIDE_ADJ[l.side] ?? ''} Seite`.trim();
    return `Sie haben die Stelle so beschrieben: „${l.text}“ (${where}). Passt das?`;
  }
  if (l?.wide && l.areaKey) return (bm.confirmText({areaKey: l.areaKey, side: l.side}) ?? '').replace(' angegeben.', ' als Fläche eingezeichnet.');
  return bm.confirmText(l) ?? (l?.precision ? `Sie haben angegeben: ${bm.PRECISION_LABELS?.[l.precision] ?? l.precision}. Passt das?` : null);
}
const precisionWord = (l, bm) => (l?.text && !l.zoneId && !l.point && !l.drawn ? null : l?.precision && !['flaeche'].includes(l.precision) ? bm.PRECISION_LABELS?.[l.precision] ?? null : l?.drawn ? 'als Fläche eingezeichnet' : null);
// Name einer Stelle in der Liste (ohne „Eigene Beschreibung:“-Präfix, wenn eine Zone oder ein Bereich angegeben ist).
const nameOf = (l, bm) => bm.locationLabel?.(l) ?? bm.zoneById(l.zoneId)?.label ?? (l.text ? `„${l.text}“` : 'Stelle');

// ctx.map: {ui, part ('main' | 'further'), onSave(list), server (Stellen des Servers), intake, busy, error}.
// Hauptbeschwerde zuerst (part 'main'), weitere Stellen kompakt mit eigenen Angaben (part 'further').
function bodymapControl(field, ctx, {def, key, error, errNode, states, stateNow, set, reqText}) {
  const bm = S.bodymap;
  const {values} = ctx;
  const ui = ctx.map.ui;
  const part = ctx.map.part ?? 'main';
  // ctx.map.simple (Terminvorbereitung, Runde 8 / Patientenreview P9): Figur als einziger Hauptweg, Liste und eigene Worte als Links,
  // Ausweichwege eingeklappt hinter „Kann ich nicht genau zeigen“, Genauigkeit erst nach dem Antippen (vorausgewählt „ungefähr“).
  const simple = ctx.map.simple === true;
  const list = Array.isArray(values[field]) ? values[field] : [];
  const server = ctx.map.server ?? [];
  // Abgeleitete Angaben des Servers (Zone aus der Markierung, Seite, Fläche) nur übernehmen, wenn die Markierung noch dieselbe ist.
  const shown = list.map(l => {
    const s = server.find(x => x.id === l.id);
    if (!s) return l;
    const samePoint = JSON.stringify(l.point ? {...l.point} : null) === JSON.stringify(s.point ? (({zoneId, ...rest}) => rest)(s.point) : null);
    const sameDraw = JSON.stringify(l.drawn ?? null) === JSON.stringify(s.drawn ?? null);
    return {...l, ...(samePoint && sameDraw ? {zoneId: s.zoneId ?? l.zoneId, precision: s.precision ?? l.precision, side: s.side ?? l.side, touchedZones: s.touchedZones, wide: s.wide, derivedZoneId: s.derivedZoneId, mismatch: s.mismatch, sideConflict: s.sideConflict} : {}),
      ...(s.detailStates ? {detailStates: s.detailStates} : {})};
  });
  const needsMainNow = needsMain(shown);
  const mainLoc = needsMainNow ? null : shown.find(l => l.main) ?? (shown.length === 1 ? shown[0] : null);
  const others = shown.filter(l => l !== mainLoc);
  const full = list.length >= MAX_LOCATIONS;
  const rerender = focus => hooks.render?.({keepFocus: focus});
  const save = (next, focus = null) => { ui.focus = focus; ctx.map.onSave(next); };
  // Wohin die Karte gerade zeigt: neue Hauptbeschwerde (ohne Stellen), eine Stelle zum Ändern oder eine neue weitere Stelle.
  const tgt = ui.target ?? (part === 'main' && !list.length ? {id: null, part: 'main'} : null);
  const mapHere = Boolean(tgt && tgt.part === part);
  const target = tgt?.id ? shown.find(l => l.id === tgt.id) ?? null : null;
  const markedIds = new Set(shown.map(l => l.zoneId).filter(Boolean));
  const closeMap = () => { ui.target = null; ui.stage = 'overview'; ui.coarse = null; ui.rview = null; ui.wide = null; ui.draw = false; ui.rejecting = null; ui.pendingPrecision = null; ui.textArea = undefined; ui.textSide = undefined; ui.textError = null; ui.vagueOpen = false; };
  const keepBase = l => ({id: l.id, main: l.main, radiatesTo: l.radiatesTo ?? [], ...(l.radiation ? {radiation: l.radiation} : {}), ...(l.bothSides ? {bothSides: true} : {}),
    ...(l.details ? {details: l.details} : {}), ...(l.detailStates ? {detailStates: l.detailStates} : {}), ...(l.text ? {text: l.text} : {})});
  // Neue Stelle anlegen oder die Stelle in Bearbeitung ersetzen. Ortsangaben (Zone, Markierung, Bereich, Zeichnung) ersetzen sich
  // gegenseitig vollständig: eine abgelehnte Zone bleibt nie stehen (Bestand B04).
  const upsert = (patch, {focus = null, confirmed = false, words = false} = {}) => {
    let next;
    let id = tgt?.id && list.some(l => l.id === tgt.id) ? tgt.id : null;
    if (id) {
      next = list.map(l => (l.id === id ? {...(words ? {id: l.id, main: l.main, radiatesTo: l.radiatesTo ?? [], ...(l.radiation ? {radiation: l.radiation} : {}), ...(l.details ? {details: l.details} : {}), ...(l.detailStates ? {detailStates: l.detailStates} : {})} : keepBase(l)), ...patch, confirmed} : l));
    } else {
      if (full) return;
      id = nextLocationId(list);
      const isMain = (tgt?.part ?? part) === 'main' || !list.length;
      next = [...(isMain ? list.map(x => ({...x, main: false})) : list), {id, main: isMain, radiatesTo: [], ...patch, confirmed}];
      announce(`Stelle ${list.length + 1} hinzugefügt.`);
    }
    ui.target = {id, part: tgt?.part ?? part, ...(tgt?.edit ? {edit: true} : {})};
    ui.rejecting = null; ui.wide = null;
    if (confirmed) closeMap();
    save(next, focus ?? (confirmed ? `[data-fk="pt-location-${id}"]` : `[data-fk="pt-location-${id}-confirm"]`));
  };
  const update = (id, patch, focus) => save(list.map(x => (x.id === id ? {...x, ...patch} : x)), focus);
  const pickZone = zone => {
    if (!zone) return;
    const dup = shown.find(l => l.zoneId === zone.id && l.id !== tgt?.id && !l.point);
    if (dup) { announce(`${zone.label} ist schon markiert (Stelle ${shown.indexOf(dup) + 1}).`); rerender(`[data-fk="pt-location-${dup.id}"]`); return; }
    const precision = ui.pendingPrecision === 'ungefaehr' ? {precision: 'ungefaehr'} : {};
    ui.pendingPrecision = null;
    upsert({zoneId: zone.id, ...precision, ...(ui.rview ? {regionalView: ui.rview} : {})});
  };
  const openRegion = (key, side, figureView, viewKey = null) => {
    const plan = REGION_PLAN[key];
    ui.coarse = {key, side: side ?? null};
    const rv = viewKey ?? defaultRegionalView(key, figureView);
    if (plan?.views?.length && rv) { ui.stage = 'region'; ui.rview = rv; hooks.render?.({focus: '[data-fk="pt-region"] h3'}); return; }
    ui.stage = 'zones'; ui.rview = null; hooks.render?.({focus: '[data-fk="pt-area-detail"] h3'});
  };
  // Eine Tabulatorstelle je Gruppe, Pfeiltasten wechseln, Eingabe oder Leertaste wählt.
  const roving = (els, onPick, focusKey) => els.forEach((el, i) => el.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(el); return; }
    const step = {ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1}[e.key];
    if (!step) return;
    e.preventDefault();
    const next = els[(i + step + els.length) % els.length];
    els.forEach(x => x.setAttribute('tabindex', '-1'));
    next.setAttribute('tabindex', '0'); next.focus(); ui[focusKey] = next.dataset.id;
  }));

  // ---- Stufe 1: ganze Figur mit groben Bereichen, Einzeichnen, schwer Lokalisierbares
  const view = ui.view ?? 'vorne';
  const rightOn = bm.RIGHT_SIDE_ON?.[view] ?? (view === 'vorne' ? 'links' : 'rechts');
  // Patientenreview P8-6: im Kinderpfad (ctx.map.child) immer die Seite des Kindes, nie „Ihre“ Seite (Gefahr der Seitenverwechslung).
  const child = ctx.map.child === true;
  const sideSentence = child ? (view === 'vorne' ? 'Sie sehen Ihr Kind von vorn. Die rechte Seite Ihres Kindes ist links im Bild – so, als ob Ihr Kind vor Ihnen steht.' : 'Sie sehen Ihr Kind von hinten. Die rechte Seite Ihres Kindes ist rechts im Bild – so, als ob Sie hinter Ihrem Kind stehen.')
    : view === 'vorne' ? 'Sie sehen die Person von vorn (Gesicht und Zehen). Ihre rechte Seite ist links im Bild.' : 'Sie sehen die Person von hinten (Hinterkopf und Fersen). Ihre rechte Seite ist rechts im Bild.';
  const yourSide = adj => (child ? `${adj} Seite Ihres Kindes` : `Ihre ${adj} Seite`);
  const childSentence = text => (child ? String(text).replace(/^Ihre (rechte|linke) Seite\./, 'Die $1 Seite Ihres Kindes.').replace(/Sie sehen Ihren /g, 'Sie sehen den ').replace(/Sie sehen Ihre /g, 'Sie sehen die ').replace(/Sie sehen Ihr /g, 'Sie sehen das ') : text);
  const areas = bodyAreas(bm, view);
  const coarseMarks = shown.map(l => ({l, c: coarseOf(l, bm)})).filter(x => x.c);
  const areaMarked = a => coarseMarks.filter(({c}) => c.key === areaKeyOf(a.id) && (a.side === null || (c.side ?? null) === a.side));
  // Einfache Form (P9): höchstens zwei sichtbare Ausweichknöpfe; die übrigen Zustände hinter „Kann ich nicht genau zeigen“.
  const overviewVagueBtn = (p, label) => btn({label, fk: `pt-overview-${p}`, pressed: target?.precision === p, onClick: () => upsert({precision: p})});
  const simpleVague = (first, rest, suffix) => {
    const open = Boolean(ui.vagueOpen) || rest.some(b => b?.getAttribute?.('aria-pressed') === 'true');
    return h('div', {class: 'pt-stack-sm pt-vague', role: 'group', 'aria-label': 'Wenn sich die Stelle schwer zeigen lässt', 'data-fk': `pt-vague-${suffix}`},
      h('div', {class: 'pt-inline-choices'}, ...first.slice(0, 1),
        btn({label: 'Kann ich nicht genau zeigen', fk: `pt-vague-toggle-${suffix}`, pressed: open, iconName: open ? 'minus' : 'plus', onClick: () => { ui.vagueOpen = !open; rerender(`[data-fk="pt-vague-toggle-${suffix}"]`); }})),
      open ? h('div', {class: 'pt-inline-choices', 'data-fk': `pt-vague-more-${suffix}`}, ...first.slice(1), ...rest) : null);
  };
  const overview = () => {
    let drawing = null;
    let justDrew = false;
    const focusIndex = Math.max(0, areas.findIndex(a => a.id === ui.focusArea));
    // Auch Bereiche mit nur einer Zone führen in die vergrößerte Ansicht (Bestand B06); nur ganz ohne Bereich (Hals) direkt.
    const chooseArea = a => { ui.focusArea = a.id; const plan = REGION_PLAN[areaKeyOf(a.id)]; if (!plan?.views?.length && !plan?.areas?.length && a.zones.length === 1) { pickZone(a.zones[0]); return; } openRegion(areaKeyOf(a.id), a.side, view); };
    // Zustand im Namen (A11y-Review B1): „, markiert“ bzw. „, Hauptbeschwerde“; sichtbar über Rand und Füllung.
    const areaEls = areas.map((a, i) => {
      const hits = areaMarked(a);
      const marked = hits.length > 0;
      const main = hits.some(({l}) => l === mainLoc) && shown.length > 1;
      return svg('rect', {class: `pt-area${marked ? ' is-marked' : ''}${main ? ' is-main' : ''}`, x: a.rect.x, y: a.rect.y, width: a.rect.width, height: a.rect.height, rx: 3,
        'data-fk': `pt-area-${a.id}`, 'data-id': a.id, role: 'button', tabindex: i === focusIndex ? 0 : -1, 'aria-label': `${a.label}${main ? ', Hauptbeschwerde' : marked ? ', markiert' : ''} – vergrößern`}, svg('title', {}, a.label));
    });
    roving(areaEls, el => chooseArea(areas.find(a => a.id === el.dataset.id)), 'focusArea');
    const radiating = new Set(shown.flatMap(l => l.radiatesTo ?? []));
    const zonesNow = bm.zonesOfView(view).filter(z => markedIds.has(z.id) || radiating.has(z.id))
      .map(z => svg('ellipse', {class: `pt-zone-mark${markedIds.has(z.id) ? ' is-marked' : ' is-radiating'}`, cx: z.shape.cx, cy: z.shape.cy, rx: Math.max(z.shape.rx, 3), ry: Math.max(z.shape.ry, 3), 'aria-hidden': 'true'}));
    const drawnNow = shown.filter(l => l.drawn?.view === view).map(l => svg('polyline', {class: 'pt-drawn', points: l.drawn.points.map(p => p.join(',')).join(' ')}));
    const pointsNow = shown.filter(l => l.point?.view === view).map(l => svg('circle', {class: 'pt-point-mark', cx: l.point.x, cy: l.point.y, r: 2.4, 'aria-hidden': 'true'}));
    const live = svg('polyline', {class: 'pt-drawn pt-drawn--live', points: ''});
    const svgEl = svg('svg', {class: `pt-bodymap-svg${ui.draw ? ' is-drawing' : ''}`, viewBox: `0 0 ${BODY_FRAME.width} ${BODY_FRAME.height}`, role: 'group', 'aria-label': `Figur, ${bm.VIEW_LABELS?.[view] ?? view}. ${sideSentence}`},
      figure(view), ...zonesNow, ...drawnNow, ...pointsNow, live, ...areaEls);
    svgEl.addEventListener('pointerdown', e => {
      if (!ui.draw || full && !target) return;
      e.preventDefault();
      svgEl.setPointerCapture?.(e.pointerId);
      drawing = [toFrame(svgEl, e)].filter(Boolean);
    });
    svgEl.addEventListener('pointermove', e => {
      if (!drawing) return;
      const p = toFrame(svgEl, e); if (!p) return;
      drawing.push(p); live.setAttribute('points', drawing.map(q => q.map(v => v.toFixed(1)).join(',')).join(' '));
    });
    const endDraw = () => {
      if (!drawing) return;
      const points = simplifyPoints(drawing);
      drawing = null;
      justDrew = true;
      ui.draw = false;
      if (!points.length) return;
      // Ein kurzer Strich ist ein Punkt, keine Fläche (Bestand B09).
      const xs = points.map(p => p[0]); const ys = points.map(p => p[1]);
      if (Math.max(...xs) - Math.min(...xs) < 4 && Math.max(...ys) - Math.min(...ys) < 4) {
        const [x, y] = [xs.reduce((s, v) => s + v, 0) / xs.length, ys.reduce((s, v) => s + v, 0) / ys.length];
        if (bm.zoneAt(view, x, y)) { upsert({point: {view, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10}, precision: 'punkt'}); return; }
        const z = nearestZone(bm, view, x, y); if (z) { pickZone(z); return; }
        announce('Bitte zeichnen Sie auf der Figur.'); rerender('[data-fk="pt-bodymap-draw"]'); return;
      }
      // Große Fläche (≥ 3 Zonen): nicht auf eine Stelle verkürzen; Bereich mit Seite vorschlagen, eigene Worte freiwillig (B08).
      const touched = bm.zonesTouched(view, points);
      if (touched.length >= WIDE_ZONES) { ui.wide = {view, points, touchedZones: touched}; hooks.render?.({focus: '[data-fk="pt-wide-question"]'}); return; }
      upsert({drawn: {view, points}});
    };
    svgEl.addEventListener('pointerup', endDraw);
    svgEl.addEventListener('pointercancel', () => { drawing = null; live.setAttribute('points', ''); });
    svgEl.addEventListener('click', e => {
      if (justDrew) { justDrew = false; return; }
      if (ui.draw || (full && !target)) return;
      const own = e.target?.closest?.('[data-id]');
      if (own) { chooseArea(areas.find(a => a.id === own.dataset.id)); return; }
      const p = toFrame(svgEl, e); if (!p) return;
      const zone = nearestZone(bm, view, p[0], p[1]);
      const hit = zone ? areas.find(a => a.zones.includes(zone)) : null;
      if (hit) chooseArea(hit);
    });
    const sideLabels = h('div', {class: 'pt-bodymap-sides', 'aria-hidden': 'true'},
      h('span', {'data-fk': 'pt-bodymap-label-left'}, `← ${yourSide(rightOn === 'links' ? 'rechte' : 'linke')}`),
      h('span', {'data-fk': 'pt-bodymap-label-right'}, `${yourSide(rightOn === 'links' ? 'linke' : 'rechte')} →`));
    const viewBtn = v => btn({label: bm.VIEW_LABELS?.[v] ?? v, fk: `pt-bodymap-view-${v}`, pressed: view === v, onClick: () => { ui.view = v; ui.focusArea = null; rerender(`[data-fk="pt-bodymap-view-${v}"]`); }});
    return h('div', {class: 'pt-stack-sm', 'data-fk': 'pt-bodymap'},
      h('p', {class: `pt-label pt-label--small${simple ? ' sr-only' : ''}`, id: 'pt-view-label'}, 'Figur von vorn oder von hinten:'),
      h('div', {class: 'pt-segment', role: 'group', 'aria-labelledby': 'pt-view-label'}, viewBtn('vorne'), viewBtn('hinten')),
      // Einfache Form (Erwachsene, Zeitgrenze R10): Die Seite steht an den Pfeilen der Figur; der Satz bleibt für Bildschirmleser.
      h('p', {class: `pt-hint${simple && !child ? ' sr-only' : ''}`, 'data-fk': 'pt-bodymap-side-note'}, h('strong', null, `${bm.VIEW_LABELS?.[view] ?? view}: `),
        child ? sideSentence.replace(/^Sie sehen Ihr Kind von (vorn|hinten)\. /, '') : simple ? (view === 'vorne' ? 'Ihre rechte Seite ist links im Bild.' : 'Ihre rechte Seite ist rechts im Bild.') : sideSentence),
      h('div', {class: 'pt-bodymap-frame'}, sideLabels, svgEl),
      simple ? h('p', {class: 'sr-only'}, 'Tippen Sie auf den Bereich; danach zeigen wir ihn größer. Mit der Tastatur: Tabulator zur Figur, Pfeiltasten, dann Eingabetaste.')
        : h('p', {class: 'pt-hint'}, ui.draw ? 'Malen Sie mit Finger oder Maus über die Stelle. Beim Loslassen fragen wir nach.' : 'Tippen Sie auf den Bereich. Danach zeigen wir ihn größer. Mit der Tastatur: Tabulator zur Figur, Pfeiltasten, dann Eingabetaste.'),
      simple ? null : h('div', {class: 'pt-inline-choices'},
        btn({label: ui.draw ? 'Einzeichnen abbrechen' : 'Fläche einzeichnen (freiwillig)', fk: 'pt-bodymap-draw', pressed: Boolean(ui.draw), disabled: full && !target, iconName: 'edit', onClick: () => { ui.draw = !ui.draw; rerender('[data-fk="pt-bodymap-draw"]'); }})),
      simple ? simpleVague([], [overviewVagueBtn('wechselt', 'Die Stelle wechselt'), overviewVagueBtn('nicht_eingrenzbar', 'Kann ich nicht genauer eingrenzen')], 'o') : vagueChoices(null));
  };

  // Gleichwertige Angaben ohne genaue Stelle: wechselt, nicht eingrenzbar, ganze Region (mit Bereich und Seite, wenn bekannt).
  const vagueChoices = (coarse) => {
    const plan = coarse ? REGION_PLAN[coarse.key] : null;
    const areaKey = plan?.areas?.[0] ?? null;
    const a = areaKey ? bm.areaByKey(areaKey) : null;
    const sideOk = a && (!a.paired || coarse?.side);
    const base = sideOk ? {areaKey, ...(a.paired ? {side: coarse.side} : {}), ...(ui.rview ? {regionalView: ui.rview} : {})} : {};
    const choice = (p, label) => btn({label, fk: `pt-${coarse ? 'region' : 'overview'}-${p}`, pressed: target?.precision === p && (!coarse || target?.areaKey === areaKey), onClick: () => upsert({...base, precision: p})});
    return h('div', {class: 'pt-stack-sm pt-vague', role: 'group', 'aria-labelledby': `pt-vague-${coarse ? 'r' : 'o'}`},
      h('p', {class: 'pt-label pt-label--small', id: `pt-vague-${coarse ? 'r' : 'o'}`}, coarse ? 'Schwer zu zeigen? Das ist genauso hilfreich:' : 'Lässt sich die Stelle nicht zeigen?'),
      h('div', {class: 'pt-inline-choices'}, choice('wechselt', 'Die Stelle wechselt'), choice('nicht_eingrenzbar', 'Kann ich nicht genauer eingrenzen')));
  };

  // ---- Stufe 2: vergrößerte Regionalansicht mit Markierung (Versatz und Fadenkreuz gegen Fingerverdeckung)
  const region = () => {
    const coarse = ui.coarse;
    const plan = REGION_PLAN[coarse.key];
    const rv = bm.regionalViewByKey(ui.rview);
    const midline = Boolean(rv?.midline);
    const side = midline ? null : coarse.side ?? 'rechts';
    const shapes = bm.regionalShapes(rv.key, side ?? 'rechts');
    const edges = regionalEdges(rv.key, side);
    const cur = target && target.point?.view === rv.key ? target.point : null;
    const curZone = target?.zoneId ?? null;
    const label = coarseLabel(bm, coarse.key, coarse.side);
    // Name der Stelle unter einem Punkt: Bezeichnung dieser Ansicht (z. B. nur „Fußrücken“), sonst die der Zone (A15).
    const NONE = 'keine benannte Stelle (Ihr Punkt wird genau so gespeichert)';
    const nameAt = (x, y) => { const id = bm.regionalZoneAt(rv.key, side ?? 'rechts', x, y); return shapes.find(s => s.zoneId === id)?.label ?? bm.zoneById(id)?.label ?? null; };
    const zoneEls = shapes.map(s => svg('ellipse', {class: `pt-rzone${curZone === s.zoneId ? ' is-marked' : ''}${markedIds.has(s.zoneId) && curZone !== s.zoneId ? ' is-other' : ''}`, cx: s.cx, cy: s.cy, rx: s.rx, ry: s.ry, 'data-zone': s.zoneId, 'aria-hidden': 'true'}));
    // Kurze, ruhige Beschriftung großer Zonen (RP1-15); rein sichtbar – alle Namen stehen auch in der Liste darunter.
    const zoneLabels = shapes.map(s => { const word = RZONE_WORDS[rv.key]?.[String(s.zoneId).replace(/-(rechts|links)$/, '')]; return word ? svg('text', {class: 'pt-rzone-label', x: s.cx, y: s.cy, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'aria-hidden': 'true'}, word) : null; });
    const hair = svg('g', {class: 'pt-aim', 'aria-hidden': 'true', visibility: 'hidden'},
      svg('line', {class: 'pt-aim-line', x1: 0, y1: 0, x2: 100, y2: 0}), svg('line', {class: 'pt-aim-line', x1: 0, y1: 0, x2: 0, y2: 100}),
      svg('line', {class: 'pt-aim-finger', x1: 0, y1: 0, x2: 0, y2: 0}), svg('circle', {class: 'pt-aim-ring', cx: 0, cy: 0, r: 5}), svg('circle', {class: 'pt-aim-dot', cx: 0, cy: 0, r: 1.2}));
    const marker = cur ? svg('g', {class: 'pt-point', 'data-fk': 'pt-point', tabindex: 0, role: 'button', 'aria-roledescription': 'verschiebbare Markierung', 'aria-describedby': 'pt-point-help',
      'aria-label': `Ihre Markierung: ${nameAt(cur.x, cur.y) ?? NONE}`, transform: `translate(${cur.x} ${cur.y})`},
      svg('circle', {class: 'pt-point-ring', r: 5}), svg('circle', {class: 'pt-point-dot', r: 1.8})) : null;
    // Einfache Form (P8-1): Solange die Markierung unbestätigt ist, nennt der Hinweis darunter die Stelle (nicht doppelt hier).
    const status = h('p', {class: 'pt-hint pt-aim-status', 'aria-live': 'polite', 'data-fk': 'pt-aim-status'}, cur && !(simple && target && !target.confirmed) ? `Markiert: ${nameAt(cur.x, cur.y) ?? NONE}` : '');
    // Nacken (Patientenreview P9, RP1-15): Ausschnitt mit Hinterkopf und Schulteransatz; der Nacken füllt die Bildmitte.
    const neckCrop = simple && coarse.key === 'nacken' && rv.key === 'ruecken';
    const rsvg = svg('svg', {class: `pt-rmap-svg${neckCrop ? ' pt-rmap-svg--neck' : ''}`, viewBox: neckCrop ? NECK_BOX : '0 0 100 100', role: 'group', 'data-fk': 'pt-region-svg', 'aria-label': `${label}: ${rv.label}. ${childSentence(regionalSentence(rv, side))} Links im Bild: ${edges.left}, rechts im Bild: ${edges.right}. Alle Stellen dieser Ansicht stehen auch in der Liste darunter.`},
      regionalOutline(rv.key, side === 'links' && !midline), ...zoneEls, ...zoneLabels, marker, hair);
    const placeAim = (x, y, fx = null, fy = null) => {
      hair.setAttribute('visibility', 'visible');
      const [h1, v1, finger, ring, dot] = hair.children;
      h1.setAttribute('y1', y); h1.setAttribute('y2', y); v1.setAttribute('x1', x); v1.setAttribute('x2', x);
      ring.setAttribute('cx', x); ring.setAttribute('cy', y); dot.setAttribute('cx', x); dot.setAttribute('cy', y);
      if (fx !== null) { finger.setAttribute('x1', fx); finger.setAttribute('y1', fy); finger.setAttribute('x2', x); finger.setAttribute('y2', y); finger.setAttribute('visibility', 'visible'); } else finger.setAttribute('visibility', 'hidden');
      status.textContent = `Unter der Markierung: ${nameAt(x, y) ?? NONE}`;
      if (marker) marker.setAttribute('visibility', 'hidden');
    };
    const areaFor = (x, y) => {
      if (rv.key !== 'ruecken') return plan.areas[0] ?? null;
      return y < 18 ? 'nacken' : y < 50 ? 'ruecken-oben' : 'ruecken-unten';
    };
    const commit = (x, y) => {
      const pt = {view: rv.key, x: clamp100(x), y: clamp100(y), ...(midline ? {} : {side})};
      const zoneHere = bm.regionalZoneAt(rv.key, side ?? 'rechts', pt.x, pt.y);
      // R10-Review PR3-3 (Schleife 3): einfache Form ohne Frage „Wie genau markiert?“ – der erste Tipp gilt als „ungefähr“, ein erneutes Tippen bzw.
      // Verschieben im Zoom als „genau hier“ (die Person hat die Stelle nachgebessert).
      const precision = simple ? (target?.point ? 'punkt' : 'ungefaehr')
        : ui.pendingPrecision === 'ungefaehr' || (target?.point && target.precision === 'ungefaehr') ? 'ungefaehr' : 'punkt';
      ui.pendingPrecision = null;
      const ak = areaFor(pt.x, pt.y);
      const a = ak ? bm.areaByKey(ak) : null;
      upsert({point: pt, regionalView: rv.key, precision, ...(!zoneHere && a ? {areaKey: ak, ...(a.paired ? {side} : {})} : {})}, {focus: '[data-fk="pt-point"]'});
    };
    // Tippen setzt den Punkt genau an die Fingerspitze (KI-Review P2). Erst beim Ziehen (ab DRAG_PX Bewegung) oder Halten
    // (ab HOLD_MS) rückt die Markierung um AIM_OFFSET über den Finger, damit er sie nicht verdeckt. Eine vorhandene Markierung
    // greifen: Abstand bleibt (kein Sprung).
    let aim = null;
    const startOffset = () => {
      if (!aim || aim.offset || aim.grab || !aim.touch) return;
      const offset = neckCrop ? AIM_OFFSET * 0.6 : AIM_OFFSET;
      aim.offset = true; aim.dy = -offset;
      aim.x = clamp100(aim.fx); aim.y = clamp100(aim.fy - offset);
      placeAim(aim.x, aim.y, aim.fx, aim.fy);
    };
    rsvg.addEventListener('pointerdown', e => {
      if (full && !target) return;
      e.preventDefault();
      rsvg.setPointerCapture?.(e.pointerId);
      const p = toFrame(rsvg, e); if (!p) return;
      const touch = e.pointerType === 'touch' || e.pointerType === 'pen';
      const grab = Boolean(cur && Math.hypot(p[0] - cur.x, p[1] - cur.y) < 9);
      const dx = grab ? cur.x - p[0] : 0;
      const dy = grab ? cur.y - p[1] : 0;
      aim = {dx, dy, touch, grab, offset: false, sx: e.clientX, sy: e.clientY, fx: p[0], fy: p[1], x: clamp100(p[0] + dx), y: clamp100(p[1] + dy)};
      placeAim(aim.x, aim.y);
      if (touch && !grab) aim.timer = setTimeout(startOffset, HOLD_MS);
    });
    rsvg.addEventListener('pointermove', e => {
      if (!aim) return;
      const p = toFrame(rsvg, e); if (!p) return;
      aim.fx = p[0]; aim.fy = p[1];
      if (!aim.offset && Math.hypot(e.clientX - aim.sx, e.clientY - aim.sy) >= DRAG_PX) startOffset();
      aim.x = clamp100(p[0] + aim.dx); aim.y = clamp100(p[1] + aim.dy);
      placeAim(aim.x, aim.y, aim.offset ? p[0] : null, aim.offset ? p[1] : null);
    });
    rsvg.addEventListener('pointerup', () => { if (!aim) return; clearTimeout(aim.timer); const {x, y} = aim; aim = null; commit(x, y); });
    rsvg.addEventListener('pointercancel', () => { if (aim) clearTimeout(aim.timer); aim = null; hair.setAttribute('visibility', 'hidden'); if (marker) marker.removeAttribute('visibility'); });
    // Tastatur: Pfeiltasten verschieben (Umschalt: größere Schritte), Entfernen löscht. Gespeichert wird nach einer kurzen Pause.
    let moveTimer = null;
    marker?.addEventListener('keydown', e => {
      const step = e.shiftKey ? 6 : 2;
      const d = {ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step]}[e.key];
      if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removePoint(); return; }
      if (!d) return;
      e.preventDefault();
      cur.x = clamp100(cur.x + d[0]); cur.y = clamp100(cur.y + d[1]);
      marker.setAttribute('transform', `translate(${cur.x} ${cur.y})`);
      status.textContent = `Markiert: ${nameAt(cur.x, cur.y) ?? NONE}`;
      clearTimeout(moveTimer);
      moveTimer = setTimeout(() => commit(cur.x, cur.y), 450);
    });
    const removePoint = () => {
      if (!target) return;
      const rest = list.filter(x => x.id !== target.id);
      announce('Markierung gelöscht.');
      ui.target = {id: null, part: tgt.part};
      save(rest, '[data-fk="pt-point-keyboard"]');
    };
    const viewTabs = plan.views.length > 1 ? h('div', {class: 'pt-segment', role: 'group', 'aria-label': 'Ansicht der Region'}, ...plan.views.map(k => btn({label: bm.regionalViewByKey(k).label, fk: `pt-rview-${k}`, pressed: k === rv.key,
      onClick: () => { ui.rview = k; rerender(`[data-fk="pt-rview-${k}"]`); }}))) : null;
    const prec = target?.point ? target.precision : ui.pendingPrecision;
    // „Genau/ungefähr hier“ nur für Punkt oder Zone, nicht bei ganzer Region, wechselnder oder nicht eingrenzbarer Stelle (P8).
    const pointLike = !target || !['ganze_region', 'wechselt', 'nicht_eingrenzbar'].includes(target.precision);
    const precisionRow = h('fieldset', {class: 'pt-field pt-precision', 'data-fk': 'pt-precision'}, h('legend', {class: 'pt-label pt-label--small'}, simple ? 'Wie genau markiert?' : 'Wie genau ist Ihre Markierung?'),
      h('div', {class: 'pt-choices pt-choices--row'}, ...(simple ? [['ungefaehr', 'Ungefähr hier'], ['punkt', 'Genau hier']] : [['punkt', 'Genau hier'], ['ungefaehr', 'Ungefähr hier']]).map(([p, text]) => h('label', {class: 'pt-choice'},
        h('input', {type: 'radio', name: 'pt-precision', value: p, checked: (prec ?? (target?.point ? 'punkt' : null)) === p || null, 'data-fk': `pt-precision-${p}`, onchange: () => {
          if (target?.point || target?.zoneId) update(target.id, {precision: p}, `[data-fk="pt-precision-${p}"]`);
          else { ui.pendingPrecision = p; rerender(`[data-fk="pt-precision-${p}"]`); }
        }}), h('span', null, text)))),
      !target && !simple ? h('p', {class: 'pt-hint'}, 'Tippen Sie danach auf die Stelle.') : null);
    const areaKeys = plan.areas ?? [];
    const wholeBtns = areaKeys.map(ak => bm.areaByKey(ak)).filter(Boolean).filter(a => !a.paired || coarse.side).map(a => btn({label: `Die ganze Region: ${bm.areaLabel(a.key, a.paired ? coarse.side : null)}`, fk: `pt-region-whole-${a.key}`,
      pressed: target?.areaKey === a.key && target?.precision === 'ganze_region', onClick: () => upsert({areaKey: a.key, ...(a.paired ? {side: coarse.side} : {}), precision: 'ganze_region', regionalView: rv.key})}));
    const zoneBtns = shapes.filter(s => bm.zoneById(s.zoneId)).map(s => { const z = bm.zoneById(s.zoneId); return h('button', {type: 'button', class: `pt-choice pt-zone-option${curZone === z.id ? ' is-marked' : ''}`, 'data-fk': `pt-rzone-${z.id}`, 'aria-pressed': curZone === z.id && !cur ? 'true' : 'false', onclick: () => pickZone(z)}, s.label ?? z.label); });
    const terms = termsIn(shapes.map(s => bm.zoneById(s.zoneId)?.label ?? ''));
    const vagueBase = () => (areaKeys[0] && bm.areaByKey(areaKeys[0]) && (!bm.areaByKey(areaKeys[0]).paired || coarse.side) ? {areaKey: areaFor(50, 60) ?? areaKeys[0], ...(bm.areaByKey(areaKeys[0]).paired ? {side: coarse.side} : {})} : {});
    const regionListDetails = () => h('details', {class: 'pt-details pt-zone-group', 'data-fk': 'pt-region-list', open: ui.regionList || null, ontoggle: e => { ui.regionList = e.target.open; }}, h('summary', null, 'Stelle aus einer Liste wählen'),
      h('div', {class: 'pt-choices'}, ...zoneBtns));
    const regionVagueBtn = (p, text) => btn({label: text, fk: `pt-region-${p}`, pressed: target?.precision === p, onClick: () => upsert({...vagueBase(), precision: p, regionalView: rv.key})});
    return h('div', {class: 'pt-region', 'data-fk': 'pt-region'},
      // Überschrift ohne Klammerzusatz des groben Bereichs (A17), z. B. „Rechter Arm · Arm von hinten“.
      // Einfache Form: die Ansicht steht schon auf dem Umschalter darunter (bzw. bei nur einer Ansicht hier).
      h('h3', {class: 'pt-label', tabindex: '-1', 'data-fk': 'pt-region-title'}, simple && plan.views.length > 1 ? label.replace(/ \([^)]*\)$/, '') : `${label.replace(/ \([^)]*\)$/, '')} · ${rv.label}`),
      viewTabs,
      // Einfache Form: „Sie sehen Ihr Knie von vorn“ sagt schon der Ansichtsknopf; Seite und Richtung bleiben.
      // Einfache Form (Erwachsene, Zeitgrenze R10): Seite und Richtung nennen Überschrift und Randbeschriftung; der Satz bleibt für Bildschirmleser.
      h('p', {class: `pt-hint${simple && !child ? ' sr-only' : ''}`, 'data-fk': 'pt-region-sentence'}, simple ? childSentence(regionalSentence(rv, side)).replace(/\s*Sie sehen [^.]*\./, '') : childSentence(regionalSentence(rv, side))),
      h('div', {class: 'pt-rmap'},
        h('div', {class: 'pt-rmap-edges', 'aria-hidden': 'true'}, h('span', {'data-fk': 'pt-region-edge-left'}, `← ${edges.left}`), h('span', {'data-fk': 'pt-region-edge-right'}, `${edges.right} →`)),
        rsvg),
      status,
      // R12 Prüfschleife 2 (RD2-7): in der einfachen Form sagt die Frage darüber schon „Tippen Sie …“ – der Hinweis bleibt für Bildschirmleser.
      h('p', {class: `pt-hint${simple ? ' sr-only' : ''}`, id: 'pt-point-help'}, simple ? (cur ? 'Zum Verschieben ziehen.' : 'Tippen Sie auf die Stelle.') : 'Tippen Sie auf die Stelle. Zum Verschieben ziehen; dabei steht die Markierung etwas über dem Finger. Tastatur: Pfeiltasten.',
        simple ? h('span', {class: 'sr-only'}, ' Tastatur: Pfeiltasten.') : null),
      pointLike && !simple ? precisionRow : null,
      // R10-Review PR3-5: in der einfachen Form ersetzt „Andere Stelle wählen“ (unten) das Löschen.
      target?.point ? (simple ? null : h('div', {class: 'pt-inline-choices'}, btn({label: 'Markierung löschen', fk: 'pt-point-delete', iconName: 'x', onClick: removePoint}))) : (simple ? linkBtn : btn)({label: 'Markierung mit der Tastatur setzen', fk: 'pt-point-keyboard', onClick: () => commit(50, 50)}),
      target && !target.confirmed ? confirmBlock(target, shown.indexOf(target)) : null,
      simple ? null : regionListDetails(),
      // Einfache Form (Patientenreview P8): Liste, ganze Region und „wechselt/nicht eingrenzbar“ hinter „Kann ich nicht genau zeigen“;
      // nach dem Antippen entfallen die Ausweichwege (die Stelle ist gezeigt; „Nein, ändern“ bleibt).
      simple ? (target?.point ? null : simpleVague([], [regionListDetails(), ...wholeBtns, regionVagueBtn('wechselt', 'Die Stelle wechselt'), regionVagueBtn('nicht_eingrenzbar', 'Kann ich nicht genauer eingrenzen')], 'r')) : h('div', {class: 'pt-stack-sm pt-vague', role: 'group', 'aria-labelledby': 'pt-vague-r'},
        h('p', {class: 'pt-label pt-label--small', id: 'pt-vague-r'}, 'Schwer zu zeigen? Das ist genauso hilfreich:'),
        h('div', {class: 'pt-inline-choices'}, ...wholeBtns,
          btn({label: 'Die Stelle wechselt', fk: 'pt-region-wechselt', pressed: target?.precision === 'wechselt', onClick: () => upsert({...(areaKeys[0] && bm.areaByKey(areaKeys[0]) && (!bm.areaByKey(areaKeys[0]).paired || coarse.side) ? {areaKey: areaFor(50, 60) ?? areaKeys[0], ...(bm.areaByKey(areaKeys[0]).paired ? {side: coarse.side} : {})} : {}), precision: 'wechselt', regionalView: rv.key})}),
          btn({label: 'Kann ich nicht genauer eingrenzen', fk: 'pt-region-nicht_eingrenzbar', pressed: target?.precision === 'nicht_eingrenzbar', onClick: () => upsert({...(areaKeys[0] && bm.areaByKey(areaKeys[0]) && (!bm.areaByKey(areaKeys[0]).paired || coarse.side) ? {areaKey: areaFor(50, 60) ?? areaKeys[0], ...(bm.areaByKey(areaKeys[0]).paired ? {side: coarse.side} : {})} : {}), precision: 'nicht_eingrenzbar', regionalView: rv.key})}))),
      terms.length ? h('details', {class: 'pt-why', 'data-fk': 'pt-terms'}, h('summary', null, 'Begriffe erklärt'), ...terms.map(t => h('p', null, t))) : null,
      // R10-Review PR3-5 (Schleife 3): einfache Form – „Markierung löschen“, „Nein, ändern“ und „Zurück zur Figur“ als ein Textlink „Andere Stelle wählen“.
      simple ? h('div', {class: 'pp-links', 'data-fk': 'pt-region-links'}, linkBtn({label: target?.point ? 'Andere Stelle wählen' : 'Zurück zur Figur', fk: 'pt-region-back', onClick: () => {
        const back = () => { ui.stage = 'overview'; ui.rview = null; ui.coarse = null; ui.rejecting = null; };
        if (target?.point && !target.confirmed) { back(); const rest = list.filter(x => x.id !== target.id); announce('Markierung entfernt. Bitte tippen Sie auf die richtige Stelle.'); ui.target = {id: null, part: tgt.part}; save(rest, '[data-fk="pt-bodymap-view-vorne"]'); return; }
        back(); hooks.render?.({focus: '[data-fk="pt-bodymap-view-vorne"]'}); }}))
        : h('div', {class: 'pt-inline-choices'}, btn({label: 'Zurück zur ganzen Figur', fk: 'pt-region-back', iconName: 'back', onClick: () => { ui.stage = 'overview'; ui.rview = null; ui.coarse = null; hooks.render?.({focus: '[data-fk="pt-bodymap-view-vorne"]'}); }})));
  };

  // ---- Stufe 2 ohne Regionalansicht: vergrößerter Ausschnitt der Figur mit Zonen (z. B. Unterschenkel, Hals)
  const zonesStage = () => {
    const a = areas.find(x => areaKeyOf(x.id) === ui.coarse.key && (x.side ?? null) === (ui.coarse.side ?? null)) ?? bodyAreas(bm, view === 'vorne' ? 'hinten' : 'vorne').find(x => areaKeyOf(x.id) === ui.coarse.key && (x.side ?? null) === (ui.coarse.side ?? null));
    if (!a) { ui.stage = 'overview'; return overview(); }
    const box = areaBox(a);
    const focusIndex = Math.max(0, a.zones.findIndex(z => z.id === ui.focusZone));
    const zoneEls = a.zones.map((z, i) => svg('ellipse', {class: `pt-zone${markedIds.has(z.id) ? ' is-marked' : ''}`, cx: z.shape.cx, cy: z.shape.cy, rx: z.shape.rx, ry: z.shape.ry,
      'data-fk': `pt-zone-${z.id}`, 'data-zone': z.id, 'data-id': z.id, role: 'button', tabindex: i === focusIndex ? 0 : -1, 'aria-label': z.label, 'aria-pressed': markedIds.has(z.id) ? 'true' : 'false'}, svg('title', {}, z.label)));
    roving(zoneEls, el => { ui.focusZone = el.dataset.zone; pickZone(bm.zoneById(el.dataset.zone)); }, 'focusZone');
    const svgEl = svg('svg', {class: 'pt-bodymap-svg pt-bodymap-svg--detail', viewBox: `${box.x} ${box.y} ${box.width} ${box.height}`, role: 'group', 'aria-label': `${a.label}, vergrößert. ${sideSentence}`},
      figure(a.view), ...zoneEls);
    svgEl.addEventListener('click', e => {
      const own = e.target?.closest?.('[data-zone]');
      if (own) { pickZone(bm.zoneById(own.dataset.zone)); return; }
      const p = toFrame(svgEl, e); if (!p) return;
      pickZone(nearestZone(bm, a.view, p[0], p[1], a.zones));
    });
    const sideNote = a.side ? `${upperFirstKit(yourSide(SIDE_ADJ[a.side]))} · ${bm.VIEW_LABELS?.[a.view] ?? a.view}` : bm.VIEW_LABELS?.[a.view] ?? a.view;
    const plan = REGION_PLAN[ui.coarse.key];
    const wholeBtns = (plan?.areas ?? []).map(ak => bm.areaByKey(ak)).filter(x => x && (!x.paired || a.side)).map(x => btn({label: `Die ganze Region: ${bm.areaLabel(x.key, x.paired ? a.side : null)}`, fk: `pt-region-whole-${x.key}`,
      onClick: () => upsert({areaKey: x.key, ...(x.paired ? {side: a.side} : {}), precision: 'ganze_region'})}));
    return h('div', {class: 'pt-area-detail', 'data-fk': 'pt-area-detail'},
      h('h3', {class: 'pt-label', tabindex: '-1'}, a.label),
      h('p', {class: 'pt-hint'}, `${sideNote}. Tippen Sie auf die Stelle oder wählen Sie sie unten.`),
      h('div', {class: 'pt-bodymap-detail'}, svgEl),
      h('div', {class: 'pt-choices'}, ...a.zones.map(z => h('button', {type: 'button', class: `pt-choice pt-zone-option${markedIds.has(z.id) ? ' is-marked' : ''}`, 'data-fk': `pt-areazone-${z.id}`, 'aria-pressed': markedIds.has(z.id) ? 'true' : 'false', onclick: () => pickZone(z)}, z.label))),
      target && !target.confirmed ? confirmBlock(target, shown.indexOf(target)) : null,
      wholeBtns.length ? h('div', {class: 'pt-inline-choices'}, ...wholeBtns) : null,
      vagueChoices(ui.coarse),
      btn({label: 'Zurück zur ganzen Figur', fk: 'pt-area-back', iconName: 'back', onClick: () => { ui.stage = 'overview'; ui.coarse = null; hooks.render?.({focus: `[data-fk="pt-area-${a.id}"]`}); }}));
  };

  // ---- Große Fläche: Bereich mit Seite vorschlagen (ein Klick), eigene Worte freiwillig, oder Hauptstelle wählen
  const widePanel = () => {
    const w = ui.wide;
    const suggestion = areaForTouched(w.touchedZones, bm);
    const sentence = suggestion ? (bm.confirmText({areaKey: suggestion.areaKey, side: suggestion.side}) ?? '').replace(' angegeben.', ' als Fläche eingezeichnet.') : bm.confirmText({wide: true, touchedZones: w.touchedZones}) ?? 'Sie haben einen größeren Bereich markiert. Passt das?';
    const input = h('input', {class: 'pt-input', id: 'pt-wide-text', maxlength: MAX_LOCATION_TEXT, 'data-fk': 'pt-wide-text', value: ui.wideText ?? '', 'aria-describedby': ui.wideError ? 'pt-wide-hint pt-wide-err' : 'pt-wide-hint', 'aria-invalid': ui.wideError ? 'true' : null,
      oninput: e => { ui.wideText = e.target.value; }, onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); keep(); } }});
    const keep = () => {
      const text = String(ui.wideText ?? '').trim();
      if (!text && !suggestion) { ui.wideError = 'Bitte beschreiben Sie den Bereich kurz in eigenen Worten oder wählen Sie eine Hauptstelle.'; hooks.render?.({focus: '#pt-wide-text'}); return; }
      ui.wideText = ''; ui.wideError = null;
      upsert({drawn: {view: w.view, points: w.points}, ...(text ? {text} : {}), ...(suggestion ? {areaKey: suggestion.areaKey, ...(suggestion.side ? {side: suggestion.side} : {})} : {})}, {confirmed: true});
    };
    return h('div', {class: 'pt-confirm pt-wide', role: 'group', 'aria-label': 'Größerer Bereich', 'data-fk': 'pt-wide'},
      h('p', {'data-fk': 'pt-wide-question', tabindex: '-1'}, sentence),
      h('label', {class: 'pt-label pt-label--small', for: 'pt-wide-text'}, suggestion ? 'In eigenen Worten (freiwillig)' : 'Beschreiben Sie den Bereich kurz in eigenen Worten'),
      h('p', {class: 'pt-hint', id: 'pt-wide-hint'}, `Zum Beispiel „ganzer unterer Rücken bis ins rechte Bein“. Höchstens ${MAX_LOCATION_TEXT} Zeichen.`), input,
      ui.wideError ? h('p', {class: 'pt-field-error', id: 'pt-wide-err', role: 'alert'}, icon('alert', {size: 16}), h('span', null, ui.wideError)) : null,
      h('div', {class: 'pt-inline-choices'}, btn({label: 'Ja, so speichern', fk: 'pt-wide-save', variant: 'primary', iconName: 'check', onClick: keep}),
        btn({label: 'Neu einzeichnen', fk: 'pt-wide-redraw', onClick: () => { ui.wide = null; ui.draw = true; rerender('[data-fk="pt-bodymap-draw"]'); }})),
      h('p', {class: 'pt-hint'}, 'Oder wählen Sie die Stelle, an der es am meisten weh tut:'),
      h('div', {class: 'pt-choices'}, ...w.touchedZones.map(id => bm.zoneById(id)).filter(Boolean).slice(0, 6).map(z => h('button', {type: 'button', class: 'pt-choice pt-zone-option', 'data-fk': `pt-wide-main-${z.id}`,
        onclick: () => upsert({zoneId: z.id, drawn: {view: w.view, points: w.points}, text: String(ui.wideText ?? '').trim() || undefined})}, z.label))));
  };

  // ---- Liste nach Bereichen (gleichwertig ohne Zeichnung, voll per Tastatur) und eigene Worte
  // Je Bereich zuerst die Mitte, dann die rechte und die linke Seite mit Zwischenüberschrift (KI-Review P19).
  const SIDE_GROUPS = [[null, 'Mitte'], ['rechts', 'Rechte Seite'], ['links', 'Linke Seite']];
  const listPanel = () => h('div', {class: 'pt-zone-list', 'data-fk': tgt?.id ? `pt-location-${tgt.id}-list` : 'pt-location-list'},
    h('p', {class: 'pt-hint'}, 'Öffnen Sie einen Bereich und wählen Sie die Stelle oder die ganze Region.'),
    ...bm.zoneList().map(group => {
      const groupAreas = (bm.AREAS ?? []).filter(a => a.region === group.region);
      const zoneBtn = z => h('button', {type: 'button', class: `pt-choice pt-zone-option${markedIds.has(z.id) ? ' is-marked' : ''}`, 'data-fk': `pt-zonelist-${z.id}`,
        'aria-pressed': (target ? target.zoneId === z.id : markedIds.has(z.id)) ? 'true' : 'false', onclick: () => { ui.openRegion = group.region; pickZone(z); }}, z.label);
      const areaBtn = (a, s) => h('button', {type: 'button', class: 'pt-choice pt-zone-option pt-zone-option--area', 'data-fk': `pt-arealist-${a.key}${s ? `-${s}` : ''}`,
        onclick: () => { ui.openRegion = group.region; upsert({areaKey: a.key, ...(s ? {side: s} : {}), precision: 'ganze_region'}); }}, `Die ganze Region: ${bm.areaLabel(a.key, s)}`);
      const parts = SIDE_GROUPS.map(([side, title]) => {
        const zs = group.zones.filter(z => (z.side ?? null) === side);
        const as = groupAreas.filter(a => (side === null ? !a.paired : a.paired));
        if (!zs.length && !as.length) return null;
        return h('div', {class: 'pt-group', role: 'group', 'aria-label': title, 'data-fk': `pt-zonelist-group-${side ?? 'mitte'}`},
          h('p', {class: 'pt-group-title'}, title), h('div', {class: 'pt-choices'}, ...zs.map(zoneBtn), ...as.map(a => areaBtn(a, side))));
      }).filter(Boolean);
      return h('details', {class: 'pt-details pt-zone-group', open: ui.openRegion === group.region || (target && bm.zoneById(target.zoneId)?.region === group.region) || null, ontoggle: e => { if (e.target.open) ui.openRegion = group.region; }},
        h('summary', null, group.region === 'andere Stelle' ? 'Andere Stellen (Arm, Bein, Rumpf)' : group.region), ...parts);
    }));
  // Eigene Worte (KI-Review P3): Körperbereich und Seite kurz dazu, damit Region und Seite nicht verloren gehen. Ohne bekannte
  // Seite (beide/weiß nicht) bleibt der Bereich im Wortlaut, weil ein paariger Bereich beim Server eine Seite braucht.
  const textPanel = () => {
    const plan = ui.coarse ? REGION_PLAN[ui.coarse.key] : null;
    if (ui.textArea === undefined) ui.textArea = target?.areaKey ?? plan?.areas?.[0] ?? '';
    if (ui.textSide === undefined) ui.textSide = target?.side ?? sideOfLocation(target, bm) ?? ui.coarse?.side ?? null;
    const a = ui.textArea ? bm.areaByKey(ui.textArea) : null;
    const input = h('input', {class: 'pt-input', id: 'pt-location-text', maxlength: MAX_LOCATION_TEXT, 'data-fk': 'pt-location-text', value: ui.text ?? '', 'aria-describedby': ui.textError ? 'pt-location-text-hint pt-location-text-err' : 'pt-location-text-hint', 'aria-invalid': ui.textError ? 'true' : null,
      oninput: e => { ui.text = e.target.value; }, onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); addText(); } }});
    const clip = t => (t.length > MAX_LOCATION_TEXT ? `${t.slice(0, MAX_LOCATION_TEXT - 1)}…` : t);
    // Eigene Worte ersetzen eine abgelehnte Zone vollständig (Bestand B04).
    const addText = () => {
      const text = String(ui.text ?? '').trim();
      if (!text) { ui.textError = 'Bitte beschreiben Sie die Stelle kurz in eigenen Worten.'; hooks.render?.({focus: '#pt-location-text'}); return; }
      const side = ui.textSide;
      const known = side === 'rechts' || side === 'links';
      const patch = {text, zoneId: null};
      if (a && (!a.paired || known)) Object.assign(patch, {areaKey: a.key, ...(a.paired ? {side} : {}), precision: 'ungefaehr'});
      else if (known) patch.side = side;
      else if (a || side === 'beide') patch.text = clip(`${text} (${[a?.label, side === 'beide' ? 'beide Seiten' : a?.paired ? 'Seite unklar' : null].filter(Boolean).join(', ')})`);
      ui.text = ''; ui.textError = null; ui.textArea = undefined; ui.textSide = undefined;
      upsert(patch, {words: true});
    };
    const sideChoice = (value, text) => h('label', {class: `pt-choice${value === 'unbekannt' ? ' pt-choice--unknown' : ''}`},
      h('input', {type: 'radio', name: 'pt-location-text-side', value, checked: (ui.textSide ?? 'unbekannt') === value || null, 'data-fk': `pt-location-text-side-${value}`,
        onchange: () => { ui.textSide = value === 'unbekannt' ? null : value; }}), h('span', null, text));
    return h('div', {class: 'pt-stack-sm', 'data-fk': 'pt-location-words'}, h('label', {class: 'pt-label', for: 'pt-location-text'}, 'Stelle in eigenen Worten'),
      h('p', {class: 'pt-hint', id: 'pt-location-text-hint'}, `Zum Beispiel „Ellenbogen außen“. Höchstens ${MAX_LOCATION_TEXT} Zeichen.`), input,
      ui.textError ? h('p', {class: 'pt-field-error', id: 'pt-location-text-err', role: 'alert'}, icon('alert', {size: 16}), h('span', null, ui.textError)) : null,
      h('label', {class: 'pt-label pt-label--small', for: 'pt-location-text-area'}, 'Körperbereich (freiwillig)'),
      h('select', {class: 'pt-input', id: 'pt-location-text-area', 'data-fk': 'pt-location-text-area', onchange: e => { ui.textArea = e.target.value; hooks.render?.({keepFocus: '#pt-location-text-area'}); }},
        h('option', {value: '', selected: !a || null}, 'Anderer Bereich oder weiß ich nicht'),
        ...(bm.AREAS ?? []).map(x => h('option', {value: x.key, selected: a?.key === x.key || null}, x.label))),
      !a || a.paired ? h('fieldset', {class: 'pt-field', 'data-fk': 'pt-location-text-side'}, h('legend', {class: 'pt-label pt-label--small'}, 'Welche Seite? (freiwillig)'),
        h('div', {class: 'pt-choices pt-choices--row'}, sideChoice('rechts', 'Rechts'), sideChoice('links', 'Links'), sideChoice('beide', 'Beide Seiten'), sideChoice('unbekannt', 'Weiß ich nicht'))) : null,
      btn({label: target ? 'Übernehmen' : 'Stelle hinzufügen', fk: 'pt-location-text-add', variant: 'primary', onClick: addText}));
  };

  // ---- Bestätigung je Stelle (Seite und Region im Satz) und Korrektur in einem Schritt
  // RP2-5: grober Bereich mit Seite für eine Stelle, die wechselt oder sich nicht eingrenzen lässt (vorhandene Felder areaKey und side).
  // Gilt nur für die Angabe von der ganzen Figur aus (ohne Regionalansicht); in der vergrößerten Ansicht ist der Bereich schon bekannt.
  const vagueOpen = l => ['wechselt', 'nicht_eingrenzbar'].includes(l?.precision) && !l.zoneId && !l.point && !l.regionalView && !l.text && (!l.areaKey || ui.vagueWhereFor === l.id);
  function vagueWhere(l) {
    const rows = [['bein', 'rechts', 'Rechtes Bein'], ['bein', 'links', 'Linkes Bein'], ['arm', 'rechts', 'Rechter Arm'], ['arm', 'links', 'Linker Arm'],
      ['nacken', null, 'Nacken'], ['ruecken-oben', null, 'Oberer Rücken'], ['ruecken-unten', null, 'Unterer Rücken']].filter(([key]) => bm.areaByKey?.(key));
    const qid = `pt-location-${l.id}-where-q`;
    const pick = (areaKey, side, fk) => { ui.vagueWhereFor = l.id; return upsert({precision: l.precision, areaKey: areaKey ?? undefined, side: side ?? undefined, regionalView: undefined}, {focus: `[data-fk="${fk}"]`}); };
    return h('div', {class: 'pt-field pt-vague-where', role: 'group', 'aria-labelledby': qid, 'data-fk': `pt-location-${l.id}-where`},
      h('p', {class: 'pt-label pt-label--small', id: qid}, ctx.map.child ? 'In welchem Bereich vor allem?' : 'In welchem Bereich vor allem?'),
      h('div', {class: 'pt-inline-choices pt-vague-areas'},
        ...rows.map(([key, side, label]) => { const fk = `pt-where-${key}${side ? `-${side}` : ''}`; return btn({label, fk, pressed: l.areaKey === key && (l.side ?? null) === side, onClick: () => pick(key, side, fk)}); }),
        btn({label: 'An mehreren Stellen', fk: 'pt-where-mehrere', pressed: ui.vagueAll === l.id && !l.areaKey, onClick: () => { ui.vagueAll = l.id; if (l.areaKey) pick(null, null, 'pt-where-mehrere'); else rerender('[data-fk="pt-where-mehrere"]'); }})));
  }
  function confirmBlock(l, index) {
    const q = confirmOf(l, bm);
    if (!q) return null;
    const rejecting = ui.rejecting === l.id;
    // Einfache Form (Patientenreview P8-1): „Weiter“ übernimmt die gezeigte Markierung. Hier nur: was markiert ist, die Ausstrahlung
    // (freiwillig) und „Nein, ändern“; „Ja, passt“ bleibt als Zweitknopf (schließt die Karte).
    if (simple && !rejecting) {
      // R10-Review PR3-5 (Schleife 3): Bestätigungszeile ohne Frage („✓ Markiert: …“), Ausstrahlung als eigene Frage ohne inneren Rahmen; „Nein, ändern“ entfällt
      // (Neu tippen verschiebt den Punkt, „Andere Stelle wählen“ führt zurück zur Figur). Eine Hauptaktion: „Weiter“.
      return h('div', {class: 'pt-confirm pt-confirm--simple', role: 'group', 'aria-labelledby': `pt-location-${l.id}-q`, 'data-fk': `pt-location-${l.id}-confirmbox`},
        h('p', {id: `pt-location-${l.id}-q`, class: 'pt-confirm-line', 'data-fk': `pt-location-${l.id}-question`}, h('span', {'aria-hidden': 'true'}, '✓ '),
          // R11-Review P11-11: Bezeichnung der Zone im Nominativ („Markiert: Rechtes Handgelenk, Daumenseite.“) statt Akkusativ ohne Artikel.
          (bm.zoneById?.(l.zoneId)?.label && /^Sie haben .+ markiert\./.test(q) ? `Markiert: ${bm.zoneById(l.zoneId).label}.`
            : q.replace(/\s*Passt das\?$/, '').replace(/ \((ungefähr|genau) hier\)/, '').replace(/^Sie haben (?:die |den |das )?(.+) markiert\.$/, 'Markiert: $1.'))),
        // R12 Prüfschleife 2 (RP2-5): „Die Stelle wechselt“ bzw. „nicht eingrenzbar“ fragt nach Bereich und Seite statt nach der Ausstrahlung.
        vagueOpen(l) ? vagueWhere(l) : radiationField(l, index));
    }
    const mirrored = rejecting ? mirrorLocation(l, bm) : null;
    const otherSide = mirrored ? (sideOfLocation(mirrored, bm) === 'links' ? 'linke' : 'rechte') : null;
    return h('div', {class: 'pt-confirm', role: 'group', 'aria-labelledby': `pt-location-${l.id}-q`, 'data-fk': `pt-location-${l.id}-confirmbox`},
      h('p', {id: `pt-location-${l.id}-q`, 'data-fk': `pt-location-${l.id}-question`}, q),
      rejecting ? h('div', {class: 'pt-stack-sm', 'data-fk': `pt-location-${l.id}-change`},
        h('p', {class: 'pt-label pt-label--small'}, 'Was soll anders sein?'),
        h('div', {class: 'pt-inline-choices'},
          mirrored ? btn({label: `Es ist die ${otherSide} Seite`, fk: `pt-location-${l.id}-mirror`, onClick: () => { announce(`Seite geändert auf ${otherSide} Seite. Bitte bestätigen.`); ui.rejecting = null; const raw = list.find(x => x.id === l.id) ?? l; const m = mirrorLocation({...raw, zoneId: l.zoneId, side: l.side ?? raw.side}, bm);
            // Regionalansicht, Überschrift und Randbeschriftung folgen der neuen Seite (KI-Review P1).
            if (ui.coarse && ui.target?.id === l.id) { ui.coarse = {...ui.coarse, side: sideOfLocation(m, bm) ?? ui.coarse.side}; if (m.point && bm.regionalViewByKey?.(m.point.view)) ui.rview = m.point.view; }
            save(list.map(x => (x.id === l.id ? m : x)), `[data-fk="pt-location-${l.id}-confirm"]`); }}) : null,
          btn({label: 'Andere Stelle zeigen', fk: `pt-location-${l.id}-reshow`, onClick: () => { ui.rejecting = null; ui.target = {id: l.id, part: l === mainLoc ? 'main' : 'further', edit: true}; ui.mode = 'figur'; const c = coarseOf(l, bm); if (c?.key) openRegion(c.key, c.side, c.figureView ?? view, c.viewKey); else { ui.stage = 'overview'; hooks.render?.({focus: '[data-fk="pt-bodymap-view-vorne"]'}); } }}),
          btn({label: 'In eigenen Worten beschreiben', fk: `pt-location-${l.id}-words`, onClick: () => { ui.rejecting = null; ui.target = {id: l.id, part: l === mainLoc ? 'main' : 'further', edit: true}; ui.mode = 'text'; hooks.render?.({focus: '#pt-location-text'}); }})),
        linkBtn({label: 'Doch, es passt', fk: `pt-location-${l.id}-keep`, onClick: () => { ui.rejecting = null; rerender(`[data-fk="pt-location-${l.id}-confirm"]`); }}))
        : h('div', {class: 'pt-inline-choices'}, btn({label: 'Ja, passt', fk: `pt-location-${l.id}-confirm`, iconName: 'check', variant: 'primary', onClick: () => {
          announce(`Stelle ${index + 1} bestätigt.`);
          if (ui.target?.id === l.id) closeMap();
          update(l.id, {confirmed: true}, `[data-fk="pt-location-${l.id}"]`);
        }}),
        btn({label: 'Nein, ändern', fk: `pt-location-${l.id}-reject`, onClick: () => { ui.rejecting = l.id; rerender(`[data-fk="pt-location-${l.id}-${mirrorLocation(l, bm) ? 'mirror' : 'reshow'}"]`); }})));
  }

  // ---- Kompakter Block mit eigenen Angaben je weiterer Stelle (nie von der Hauptbeschwerde übernommen)
  const DETAIL_TITLES = {
    'concern.since': 'Seit wann ungefähr – an dieser Stelle?', 'concern.course': 'Was ist an dieser Stelle seit Beginn anders geworden?',
    'concern.intensity': 'Wie stark sind die Beschwerden an dieser Stelle? Wählen Sie eine Zahl.', 'concern.intensityRef': 'Worauf bezieht sich diese Zahl?',
    'concern.observations': 'Haben Sie an dieser Stelle etwas davon bemerkt?', 'concern.onset': 'Wie hat es an dieser Stelle angefangen?', 'concern.triggers': 'Wann bemerken Sie die Beschwerden an dieser Stelle?',
    'concern.activities': 'Was gelingt Ihnen wegen dieser Stelle schlechter als sonst?'
  };
  const detailsBlock = (l, index) => {
    const P = S.portalModule;
    const shortlist = P?.LOCATION_DETAIL_SHORTLIST ?? ['concern.since', 'concern.course', 'concern.intensity', 'concern.intensityRef', 'concern.observations'];
    const all = [...shortlist, ...DETAIL_OPTIONAL];
    const vals = detailValues(mergeDetails(l), S.fields);
    const region = bm.zoneById(l.zoneId)?.region ?? bm.areaByKey?.(l.areaKey)?.region ?? null;
    const ns = l.id;
    const onChange = () => {
      const fk = document.activeElement?.dataset?.fk ?? null;
      const details = detailsOf(vals, all);
      save(list.map(x => (x.id === l.id ? {...x, details, detailStates: undefined} : x)), fk ? `[data-fk="${fk}"]` : null);
    };
    const control = f => {
      const d = fieldDef(S.fields, f) ?? {};
      const options = P?.optionsFor?.(f, {concern: {region}}) ?? d.options;
      return fieldControl(f, {values: vals, fields: S.fields, required: [], ns, onChange, title: DETAIL_TITLES[f] ?? d.label,
        question: {...d, options, allowUnknown: true, states: [...(d.states ?? [])]}, noWhy: f !== 'concern.intensityRef', layout: f === 'concern.intensity' ? 'scale' : null});
    };
    const shownFields = detailFieldsShown(vals, shortlist);
    const optionalOpen = DETAIL_OPTIONAL.some(f => vals[f] !== undefined || (vals.unknown ?? []).includes(f) || vals.states?.[f]);
    return h('div', {class: 'pt-details-block', 'data-fk': `pt-location-${l.id}-details`, role: 'group', 'aria-labelledby': `pt-location-${l.id}-details-h`},
      h('h4', {class: 'pt-label', id: `pt-location-${l.id}-details-h`}, `Angaben zu Stelle ${index + 1}: ${nameOf(l, bm)}`),
      h('p', {class: 'pt-hint'}, 'Nur für diese Stelle. Was Sie zur Hauptbeschwerde gesagt haben, gilt hier nicht automatisch. Fragen ohne Antwort lassen wir weg.'),
      ...shownFields.map(control),
      h('details', {class: 'pt-more', 'data-fk': `pt-location-${l.id}-more`, open: optionalOpen || null}, h('summary', null, 'Mehr zu dieser Stelle: Beginn, Auslöser, Alltag (freiwillig)'), h('div', {class: 'pt-stack-sm'}, ...DETAIL_OPTIONAL.map(control))));
  };

  // ---- Radio „Hauptbeschwerde“ nur für ältere Entwürfe mit mehreren Stellen ohne Wahl (sonst ist die erste Stelle die Hauptbeschwerde).
  const mainChoice = (l, index, name) => (needsMainNow || shown.length > 1 && !shown.some(x => x.main) ? h('label', {class: 'pt-choice'}, h('input', {type: 'radio', name: 'pt-main-location', checked: l.main || null, 'data-fk': `pt-location-${l.id}-main`,
    'aria-label': `Das ist meine Hauptbeschwerde: Stelle ${index + 1} (${name})`, 'aria-describedby': needsMainNow ? 'pt-location-main-missing' : null, 'aria-invalid': needsMainNow ? 'true' : null,
    onchange: () => save(list.map(x => ({...x, main: x.id === l.id})), `[data-fk="pt-location-${l.id}-main"]`)}), h('span', null, 'Das ist meine Hauptbeschwerde')) : null);

  // Ausstrahlung je Stelle (auch vor der Bestätigung in der einfachen Form, P8-1).
  function radiationField(l, index) {
    const name = nameOf(l, bm);
    const radiates = (l.radiatesTo ?? []).map(z => bm.zoneById(z)).filter(Boolean);
    // Ausstrahlung: Ja (dann bis wohin), Nein, Weiß ich nicht – getrennt gespeichert (R5P-9).
    const radiation = radiates.length ? 'ja' : (ui.radiation?.[l.id] === 'ja' ? 'ja' : l.radiation ?? null);
    // Review PR2-1 (R10, Schleife 2): „Ja“ wird sofort gespeichert (radiation 'ja'); Seite und grobe Richtung ohne Ziel stehen in
    // details['concern.radiationReach'] („offen_links“, „bein_links“ …). Ein gewähltes Ziel ersetzt sie (der Server entfernt sie dann).
    const withReach = reach => ({...(l.details ?? {}), 'concern.radiationReach': reach});
    const reachNow = String(l.details?.['concern.radiationReach'] ?? '');
    const setRadiation = value => {
      ui.radiation = {...(ui.radiation ?? {}), [l.id]: value};
      if (value === 'ja') {
        if ((l.radiatesTo ?? []).length || l.radiation === 'ja') { rerender(`[data-fk="pt-location-${l.id}-radiation-ja"]`); return; }
        update(l.id, {radiation: 'ja', radiatesTo: [], details: withReach(ownSide ? `offen_${ownSide}` : 'offen')}, `[data-fk="pt-location-${l.id}-radiation-ja"]`);
        return;
      }
      const {['concern.radiationReach']: _drop, ...rest} = l.details ?? {};
      update(l.id, {radiation: value, radiatesTo: [], details: rest}, `[data-fk="pt-location-${l.id}-radiation-${value}"]`);
    };
    // Review PR10-3: Ziel der Ausstrahlung als Ein-Tipp-Knöpfe je Region („das Weiteste wählen“); die lange Liste nur noch über „Andere Stelle …“.
    // Ohne Seite der Stelle (z. B. Mitte des unteren Rückens) zuerst die Seite: rechts · links · beide.
    const zone = bm.zoneById(l.zoneId);
    const region = zone?.region ?? bm.areaByKey?.(l.areaKey)?.region ?? null;
    const targets = RADIATION_TARGETS[region] ?? null;
    const ownSide = zone?.side ?? (['rechts', 'links'].includes(l.side) ? l.side : null);
    const chipZones = (t, side) => (t.mid ? [t.key] : (side === 'beide' ? ['rechts', 'links'] : [side]).map(x => `${t.key}-${x}`)).filter(id => bm.zoneById(id) && id !== l.zoneId);
    const radSide = ownSide ?? ui.radSide?.[l.id] ?? sideOfZones(l.radiatesTo ?? [], bm) ?? (/_(rechts|links|beide)$/.exec(reachNow)?.[1] ?? null);
    // Review PR2-1: „weiß nicht genau, wie weit“ als eigener Knopf (Rücken: Bein, Nacken: Arm).
    const vagueReach = VAGUE_REACH[region] ?? null;
    const chosenTarget = targets ? targets.find(t => { const z = chipZones(t, radSide ?? 'rechts'); return z.length && z.length === (l.radiatesTo ?? []).length && z.every(id => (l.radiatesTo ?? []).includes(id)); }) ?? null : null;
    const other = !targets || ui.radOther?.[l.id] || ((l.radiatesTo ?? []).length > 0 && !chosenTarget);
    const needsSide = targets && !ownSide && targets.some(t => !t.mid);
    const sideRow = needsSide ? h('div', {class: 'pt-stack-sm'}, h('p', {class: 'pt-label pt-label--small', id: `rad-side-q-${l.id}`}, 'Auf welcher Seite?'),
      h('div', {class: 'pt-chips-row', role: 'group', 'aria-labelledby': `rad-side-q-${l.id}`}, ...[['rechts', 'Rechts'], ['links', 'Links'], ['beide', 'Beide Seiten']].map(([v, text]) => h('button', {type: 'button', class: `pt-chip-btn${radSide === v ? ' is-chosen' : ''}`,
        'aria-pressed': String(radSide === v), 'data-fk': `pt-location-${l.id}-radside-${v}`, onclick: () => {
          ui.radSide = {...(ui.radSide ?? {}), [l.id]: v};
          const t = chosenTarget ?? targets.find(x => x.key === ui.radPending?.[l.id]) ?? null;
          if (ui.radPending) delete ui.radPending[l.id];
          if (t) update(l.id, {radiation: 'ja', radiatesTo: chipZones(t, v)}, `[data-fk="pt-location-${l.id}-radside-${v}"]`);
          else update(l.id, {radiation: 'ja', radiatesTo: [], details: withReach(`${/^(bein|arm)/.exec(reachNow)?.[1] ?? 'offen'}_${v}`)}, `[data-fk="pt-location-${l.id}-radside-${v}"]`);
        }}, text)))) : null;
    const chips = targets ? h('div', {class: 'pt-stack-sm'}, h('p', {class: 'pt-label pt-label--small', id: `rad-q-${l.id}`}, h('span', {class: 'sr-only'}, `Stelle ${index + 1}: `), 'Bis wohin zieht es? (das Weiteste wählen)'),
      h('div', {class: 'pt-chips-row', role: 'group', 'aria-labelledby': `rad-q-${l.id}`}, ...targets.map(t => {
        const on = chosenTarget === t || ui.radPending?.[l.id] === t.key;
        return h('button', {type: 'button', class: `pt-chip-btn${on ? ' is-chosen' : ''}`, 'aria-pressed': String(on), 'data-fk': `pt-location-${l.id}-radto-${t.key}`,
          onclick: () => {
            ui.radOther = {...(ui.radOther ?? {}), [l.id]: false};
            // Ohne Seite: Ziel vormerken und nach der Seite fragen (nichts wird geraten).
            if (needsSide && !radSide && !t.mid) { ui.radPending = {...(ui.radPending ?? {}), [l.id]: t.key}; announce('Bitte noch die Seite wählen.'); rerender(`[data-fk="pt-location-${l.id}-radside-rechts"]`); return; }
            update(l.id, {radiation: 'ja', radiatesTo: chipZones(t, radSide ?? 'rechts')}, `[data-fk="pt-location-${l.id}-radto-${t.key}"]`);
          }}, t.label);
      })),
      vagueReach ? (() => {
        const on = !(l.radiatesTo ?? []).length && reachNow.startsWith(vagueReach.dir);
        return h('div', {class: 'pt-chips-row'}, h('button', {type: 'button', class: `pt-chip-btn${on ? ' is-chosen' : ''}`, 'aria-pressed': String(on), 'data-fk': `pt-location-${l.id}-radto-vage`,
          onclick: () => update(l.id, {radiation: 'ja', radiatesTo: [], details: withReach(`${vagueReach.dir}${radSide ? `_${radSide}` : ''}`)}, `[data-fk="pt-location-${l.id}-radto-vage"]`)}, vagueReach.label));
      })() : null,
      needsSide && !radSide && ui.radPending?.[l.id] ? h('p', {class: 'pt-hint', role: 'status', 'data-fk': `pt-location-${l.id}-radside-hint`}, 'Bitte noch die Seite wählen.') : null,
      !other ? linkBtn({label: 'Andere Stelle …', fk: `pt-location-${l.id}-radother`, onClick: () => { ui.radOther = {...(ui.radOther ?? {}), [l.id]: true}; rerender(`#rad-${l.id}`); }}) : null) : null;
    const radiateSelect = h('select', {class: 'pt-input', id: `rad-${l.id}`, 'data-fk': `pt-location-${l.id}-radiates`, disabled: radiates.length >= 4 || null,
      onchange: e => { const z = e.target.value; if (!z) return; update(l.id, {radiation: 'ja', radiatesTo: [...new Set([...(l.radiatesTo ?? []), z])]}, `#rad-${l.id}`); }},
      h('option', {value: ''}, radiates.length ? 'Weitere Stelle wählen …' : 'Bis wohin? Bitte wählen …'),
      ...bm.zoneList().map(group => h('optgroup', {label: group.region === 'andere Stelle' ? 'Andere Stellen' : group.region}, ...group.zones.filter(z => z.id !== l.zoneId).map(z => h('option', {value: z.id}, z.label)))));
    return h('fieldset', {class: 'pt-field pt-radiation'}, h('legend', {class: 'pt-label pt-label--small'}, h('span', {class: 'sr-only'}, `Stelle ${index + 1} (${name}): `), 'Strahlt es in andere Stellen aus?', S.noReq ? null : h('span', {class: 'pt-req'}, ' (freiwillig)')),
      h('div', {class: 'pt-choices pt-choices--row'}, ...RADIATION_CHOICES.map(c => h('label', {class: `pt-choice${c.value === 'unbekannt' ? ' pt-choice--unknown' : ''}`},
        h('input', {type: 'radio', name: `pt-rad-${l.id}`, value: c.value, checked: radiation === c.value || null, 'data-fk': `pt-location-${l.id}-radiation-${c.value}`, onchange: () => setRadiation(c.value)}), h('span', null, S.noReq && c.value === 'unbekannt' ? 'Weiß nicht' : c.label)))),
      radiation === 'ja' ? h('div', {class: 'pt-stack-sm'}, sideRow, chips,
        other ? h('label', {class: 'pt-label pt-label--small', for: `rad-${l.id}`}, h('span', {class: 'sr-only'}, `Stelle ${index + 1}: `), targets ? 'Andere Stelle:' : 'Bis wohin strahlt es aus?') : null, other ? radiateSelect : null,
        radiates.length && other ? h('ul', {class: 'pt-chips'}, ...radiates.map(z => h('li', null, h('span', null, `strahlt aus bis ${z.label.replace(/^(Rechte|Linke)(r|s)?\b/, w => w.toLowerCase())}`),
          linkBtn({label: 'entfernen', ariaLabel: `Ausstrahlung bis ${z.label} entfernen`, fk: `pt-location-${l.id}-radiates-remove-${z.id}`, onClick: () => update(l.id, {radiatesTo: l.radiatesTo.filter(r => r !== z.id), radiation: l.radiatesTo.length > 1 ? 'ja' : 'unbekannt'}, `#rad-${l.id}`)})))) : null) : null);
  }
  const locationItem = (l, index) => {
    const name = nameOf(l, bm);
    const isMain = l === mainLoc;
    // R3-6: In der Vorbereitung (einfache Karte) sagt „ungefähr hier“ hinter einer markierten Stelle nichts Neues – nur „genau hier“ und Sonderfälle stehen da.
    const how = simple && l.precision === 'ungefaehr' ? null : precisionWord(l, bm);
    return h('li', {class: `pt-location${isMain && shown.length > 1 ? ' is-main' : ''}`, 'data-fk': `pt-location-${l.id}`, tabindex: '-1', 'aria-label': `Stelle ${index + 1}${isMain ? ', Hauptbeschwerde' : ''}: ${name}`},
      h('p', {class: 'pt-location-name'}, h('strong', null, `Stelle ${index + 1}${isMain && shown.length > 1 ? ' · Hauptbeschwerde' : ''}: `), name, how ? h('span', {class: 'pt-hint'}, ` (${how})`) : null),
      l.text && (l.zoneId || l.areaKey || l.point) ? h('p', {class: 'pt-hint'}, `In Ihren Worten: „${l.text}“`) : null,
      l.mismatch ? h('p', {class: 'pt-hint'}, 'Ihre Zeichnung und die gewählte Stelle passen nicht ganz zusammen. Das Team sieht beides.') : null,
      l.sideConflict ? h('p', {class: 'pt-field-error', 'data-fk': `pt-location-${l.id}-sideconflict`}, icon('alert', {size: 16}), h('span', null, 'Ihre Markierung und die Seite passen nicht zusammen. Bitte prüfen Sie die Stelle noch einmal.')) : null,
      !l.confirmed ? confirmBlock(l, index) : h('p', {class: 'pt-hint', 'data-fk': `pt-location-${l.id}-confirmed`}, icon('check', {size: 16}), ' Von Ihnen bestätigt.'),
      mainChoice(l, index, name),
      l.confirmed && !vagueOpen(l) ? radiationField(l, index) : null,
      h('div', {class: 'pt-inline-choices'},
        btn({label: 'Ändern', fk: `pt-location-${l.id}-edit`, iconName: 'edit', ariaLabel: `Stelle ${index + 1} ändern`, onClick: () => {
          ui.target = {id: l.id, part: isMain ? 'main' : 'further', edit: true}; ui.mode = 'figur'; ui.rejecting = null;
          const c = coarseOf(l, bm);
          if (c?.key) openRegion(c.key, c.side, c.figureView ?? view, c.viewKey); else { ui.stage = 'overview'; hooks.render?.({focus: '[data-fk="pt-bodymap-view-vorne"]'}); }
        }}),
        // Die Hauptbeschwerde bleibt, solange weitere Stellen da sind (sonst würden deren Angaben ihr zugeschrieben).
        isMain && others.length ? null : btn({label: 'Entfernen', fk: `pt-location-${l.id}-remove`, ariaLabel: `Stelle ${index + 1} entfernen`, onClick: () => { const rest = list.filter(x => x.id !== l.id); if (ui.target?.id === l.id) closeMap(); announce(`Stelle ${index + 1} entfernt.`); save(rest, part === 'main' ? '[data-fk="pt-bodymap-view-vorne"]' : '[data-fk="pt-location-add"]'); }})),
      isMain && others.length && !simple ? h('p', {class: 'pt-hint'}, 'Die Hauptbeschwerde können Sie ändern. Entfernen geht, wenn keine weiteren Stellen markiert sind.') : null,
      // ctx.map.noDetails (Terminvorbereitung, Runde 7): Angaben je Stelle fragt der Fragepfad, nicht die Karte.
      !isMain && l.confirmed && !ctx.map.noDetails ? detailsBlock(l, index) : null);
  };

  // ---- Karte (Modus Figur, Liste, eigene Worte) für die Stelle in Bearbeitung bzw. eine neue Stelle
  const mode = ui.mode ?? 'figur';
  const modeBtn = (m, text) => btn({label: text, fk: `pt-location-mode-${m}`, pressed: mode === m, onClick: () => { ui.mode = m; ui.draw = false; rerender(`[data-fk="pt-location-mode-${m}"]`); }});
  const stage = ui.wide ? 'wide' : ui.stage === 'region' && ui.coarse && ui.rview ? 'region' : ui.stage === 'zones' && ui.coarse ? 'zones' : 'overview';
  const mapPanel = () => h('div', {class: 'pt-stack-sm pt-map', 'data-fk': `pt-map-${part}`},
    target && ui.target?.edit ? h('p', {class: 'pt-hint', 'data-fk': 'pt-map-target'}, `Sie ändern Stelle ${shown.indexOf(target) + 1}: ${nameOf(target, bm)}`) : null,
    simple ? null : h('p', {class: 'pt-label pt-label--small', id: `pt-mode-label-${part}`}, 'So zeigen Sie die Stelle:'),
    simple ? null : h('div', {class: 'pt-segment', role: 'group', 'aria-labelledby': `pt-mode-label-${part}`}, modeBtn('figur', 'Figur'), modeBtn('liste', 'Liste'), modeBtn('text', 'Eigene Worte')),
    // Einfache Form: Liste und eigene Worte als Links (gleichwertig erreichbar, aber nicht als erste Entscheidung).
    simple && mode !== 'figur' ? h('div', {class: 'pp-links', 'data-fk': `pt-mode-links-${part}`}, linkBtn({label: '← Zurück zur Figur', fk: `pt-location-mode-figur`, onClick: () => { ui.mode = 'figur'; rerender('[data-fk="pt-location-mode-figur"]'); }})) : null,
    mode === 'figur' ? (stage === 'wide' ? widePanel() : stage === 'region' ? region() : stage === 'zones' ? zonesStage() : overview()) : mode === 'liste' ? listPanel() : textPanel(),
    // R12 Prüfschleife 2 (RP1-24): Liste und eigene Worte stehen mit den übrigen Ausweichwegen hinter „Kann ich nicht genau zeigen“ (ein Schalter statt vier Wegen).
    simple && mode === 'figur' && stage === 'overview' && ui.vagueOpen ? h('div', {class: 'pp-links', 'data-fk': `pt-mode-links-${part}`},
      linkBtn({label: 'Aus einer Liste wählen', fk: 'pt-location-mode-liste', onClick: () => { ui.mode = 'liste'; rerender('[data-fk="pt-location-mode-figur"]'); }}),
      linkBtn({label: 'In eigenen Worten', fk: 'pt-location-mode-text', onClick: () => { ui.mode = 'text'; rerender('[data-fk="pt-location-mode-figur"]'); }})) : null,
    target && !target.confirmed && (mode !== 'figur' || stage === 'overview' || stage === 'wide') ? confirmBlock(target, shown.indexOf(target)) : null,
    list.length && (part === 'further' || target) && !(simple && target?.confirmed === false) ? btn({label: target?.confirmed === false ? 'Karte schließen' : 'Abbrechen', fk: 'pt-map-cancel', onClick: () => { const id = ui.target?.id; closeMap(); rerender(id ? `[data-fk="pt-location-${id}"]` : '[data-fk="pt-location-add"]'); }}) : null);

  // ---- Teil „Hauptbeschwerde“
  if (part === 'main') {
    const isUnknown = (values.unknown ?? []).includes(field);
    const openChoices = !list.length ? [
      states.includes('schwer_zu_beschreiben') ? ['schwer_zu_beschreiben', 'Die Stelle ist schwer zu beschreiben', `pt-state-${key}-schwer_zu_beschreiben`, stateNow === 'schwer_zu_beschreiben'] : null,
      ['unbekannt', S.noReq ? 'Weiß nicht' : 'Weiß ich nicht', `pt-unknown-${key}`, isUnknown]].filter(Boolean) : [];
    const stateBox = openChoices.length ? h('div', {class: 'pt-choices pt-choices--row', 'data-fk': 'pt-location-open'}, ...openChoices.map(([value, text, fk, checked]) => h('label', {class: 'pt-choice pt-choice--unknown'},
      h('input', {type: 'checkbox', checked: checked || null, 'data-fk': fk, onchange: e => {
        if (!e.target.checked) set(null);
        else if (value === 'unbekannt') set(null, {unknown: true});
        else set(null, {state: value});
        rerender(`[data-fk="${fk}"]`);
      }}), h('span', null, text)))) : null;
    const openNow = !list.length && (stateNow || isUnknown);
    // In der vergrößerten Ansicht stehen die Ausweichwege schon dort; „schwer zu beschreiben“/„Weiß ich nicht“ nur auf der Übersicht (P9).
    const showStateBox = !(mapHere && (ui.mode ?? 'figur') === 'figur' && stage !== 'overview') && (!simple || ui.vagueOpen || openNow);
    // Dieselbe Stelle rechts und links markiert: „beidseits“ nur auf ausdrückliches Ja an der Hauptbeschwerde (R5P-9).
    const bothBox = needsBothSidesQuestion(shown, bm) && mainLoc ? (() => {
      const current = mainLoc.bothSides === true ? 'ja' : ui.both ?? null;
      const choose = value => { ui.both = value; save(list.map(x => { const n = {...x}; if (x.id === mainLoc.id && value === 'ja') n.bothSides = true; else delete n.bothSides; return n; }), `[data-fk="pt-both-${value}"]`); };
      return h('fieldset', {class: 'pt-field pt-both', 'data-fk': 'pt-both'}, h('legend', {class: 'pt-label'}, 'Tut es auf beiden Seiten gleichzeitig weh?'),
        h('p', {class: 'pt-hint'}, 'Sie haben dieselbe Stelle rechts und links markiert.'),
        h('div', {class: 'pt-choices pt-choices--row'}, ...[['ja', 'Ja, gleichzeitig'], ['nein', 'Nein, nicht gleichzeitig'], ['unbekannt', S.noReq ? 'Weiß nicht' : 'Weiß ich nicht']].map(([value, text]) => h('label', {class: `pt-choice${value === 'unbekannt' ? ' pt-choice--unknown' : ''}`},
          h('input', {type: 'radio', name: 'pt-both', value, checked: current === value || null, 'data-fk': `pt-both-${value}`, onchange: () => choose(value)}), h('span', null, text)))));
    })() : null;
    const mainItems = needsMainNow ? shown : mainLoc ? [mainLoc] : [];
    const showMap = mapHere && (!target || target === mainLoc || !mainLoc || needsMainNow);
    return h('div', {class: 'pt-field', 'data-fk': `pt-field-${key}`, 'data-invalid': error ? 'true' : null, id: `wrap-${key}`},
      h('fieldset', null, h('legend', {class: simple && (!mainLoc || list.length === 1) ? 'sr-only' : 'pt-label'}, mainLoc ? 'Ihre Hauptbeschwerde' : ctx.title ?? 'Wo ist Ihre Hauptbeschwerde?', h('span', {class: 'pt-req'}, ` ${reqText.trim()}`)),
        ctx.noWhy ? null : why(field, def.why, def.prepWhy),
        simple ? null : h('p', {class: 'pt-hint'}, mainLoc ? 'Weitere Stellen können Sie gleich unten ergänzen.' : 'Beginnen Sie mit der Stelle, die Sie am meisten stört. Eine grobe Angabe genügt.'),
        mainItems.filter(l => !(showMap && target === l)).length ? h('ol', {class: 'pt-locations', 'aria-label': 'Ihre Hauptbeschwerde'}, ...mainItems.filter(l => !(showMap && target === l)).map(l => locationItem(l, shown.indexOf(l)))) : null,
        needsMainNow ? h('p', {class: 'pt-field-error', id: 'pt-location-main-missing', role: 'status', 'data-fk': 'pt-location-main-missing'}, icon('alert', {size: 16}), h('span', null, 'Bitte wählen Sie, welche Stelle Ihre Hauptbeschwerde ist.')) : null,
        bothBox,
        openNow ? h('p', {class: 'pt-hint', 'data-fk': 'pt-location-open-note'}, 'Das ist in Ordnung. Der Arzt fragt beim Termin nach. Sie können die Stelle trotzdem zeigen oder in eigenen Worten beschreiben.') : null,
        showMap ? mapPanel() : null,
        showStateBox ? stateBox : null),
      ctx.map.busy ? h('p', {role: 'status', class: 'pt-hint'}, 'Wird gespeichert …') : null,
      ctx.map.error ? h('p', {class: 'pt-field-error', role: 'alert'}, icon('alert', {size: 16}), h('span', null, ctx.map.error)) : null,
      errNode);
  }

  // ---- Teil „Weitere Stellen“ (nur wenn eine Hauptbeschwerde da ist)
  if (!mainLoc) return null;
  const adding = mapHere && !target;
  const overviewRows = others.length ? h('section', {class: 'pt-location-overview', 'data-fk': 'pt-location-overview', 'aria-labelledby': 'pt-location-overview-h'},
    h('h4', {class: 'pt-label pt-label--small', id: 'pt-location-overview-h'}, 'Welche Angaben gehören zu welcher Stelle?'),
    h('ul', {class: 'pt-list'}, h('li', null, h('strong', null, `Stelle ${shown.indexOf(mainLoc) + 1} (Hauptbeschwerde): `), `${nameOf(mainLoc, bm)} · Seit wann: ${values['concern.since'] ? answerTextOf('concern.since', values) : (values.unknown ?? []).includes('concern.since') ? 'weiß ich nicht' : 'noch offen'} · weitere Fragen dazu folgen auf den nächsten Seiten`),
      ...others.map(l => { const d = detailValues(mergeDetails(l), S.fields); const word = f => (d.states?.[f] ? STATE_LABELS[d.states[f]] ?? d.states[f] : (d.unknown ?? []).includes(f) ? 'weiß ich nicht' : d[f] !== undefined ? answerTextOf(f, d) : 'nicht beantwortet');
        return h('li', {'data-fk': `pt-location-overview-${l.id}`}, h('strong', null, `Stelle ${shown.indexOf(l) + 1}: `), `${nameOf(l, bm)} · Seit wann: ${word('concern.since')} · Stärke: ${d['concern.intensity'] !== undefined ? `${d['concern.intensity']} von 10${d['concern.intensityRef'] ? ` (${lowerFirst(answerTextOf('concern.intensityRef', d))})` : ''}` : word('concern.intensity')}`); }))) : null;
  return h('div', {class: 'pt-field', 'data-fk': 'pt-field-locations-further', id: 'wrap-locations-further'},
    h('fieldset', null, h('legend', {class: simple ? 'sr-only' : 'pt-label'}, 'Weitere Stellen', S.noReq ? null : h('span', {class: 'pt-req'}, ' (freiwillig)')),
      simple ? null : h('p', {class: 'pt-hint'}, 'Haben Sie noch an einer anderen Stelle Beschwerden? Zu jeder weiteren Stelle fragen wir kurz nach.'),
      others.filter(l => !(mapHere && target === l)).length ? h('ol', {class: 'pt-locations', 'aria-label': 'Weitere Stellen'}, ...others.filter(l => !(mapHere && target === l)).map(l => locationItem(l, shown.indexOf(l)))) : null,
      mapHere ? mapPanel() : full ? h('p', {class: 'pt-hint', 'data-fk': 'pt-location-full'}, `Sie haben ${MAX_LOCATIONS} Stellen markiert. Weitere Stellen schreiben Sie bitte unten in das Feld „In eigenen Worten beschreiben“. `,
        linkBtn({label: 'Zum Feld „In eigenen Worten“', fk: 'pt-location-full-text', onClick: () => focusField('concern.text')}))
        // Einfache Form (P8-1): „Weitere Stelle hinzufügen“ übernimmt eine noch unbestätigte Hauptbeschwerde (wie „Weiter“).
        // R10-Review PR3-5: in der einfachen Form als Textlink mit Plus (kein dritter Rahmen).
        : (simple ? linkBtn : btn)({label: others.length ? '+ Noch eine Stelle hinzufügen' : '+ Weitere Stelle hinzufügen', fk: 'pt-location-add', ...(simple ? {} : {iconName: 'plus'}), disabled: (!mainLoc.confirmed && !simple) || null,
          describedBy: !mainLoc.confirmed && !simple ? 'pt-location-add-why' : null, onClick: () => {
            const pending = simple && list.some(x => !x.confirmed);
            ui.target = {id: null, part: 'further'}; ui.stage = 'overview'; ui.mode = ui.mode ?? 'figur'; ui.coarse = null; ui.rview = null; ui.rejecting = null;
            if (pending) { announce('Stelle übernommen.'); save(list.map(x => ({...x, confirmed: true})), '[data-fk="pt-bodymap-view-vorne"]'); return; }
            hooks.render?.({focus: '[data-fk="pt-bodymap-view-vorne"], [data-fk="pt-location-mode-figur"]'}); }}),
      !mainLoc.confirmed && !mapHere && !simple ? h('p', {class: 'pt-hint', id: 'pt-location-add-why'}, 'Bitte bestätigen Sie zuerst die Hauptbeschwerde.') : null,
      adding || ctx.map.noDetails ? null : overviewRows),
    ctx.map.busy ? h('p', {role: 'status', class: 'pt-hint'}, 'Wird gespeichert …') : null);
}
const lowerFirst = text => String(text ?? '').replace(/^\p{Lu}(?!\p{Lu})/u, c => c.toLowerCase());
const answerTextOf = (field, values) => answerText(field, values[field], {unknown: values.unknown ?? [], fields: S.fields});


// Fehlerliste oben (role=alert, Links springen zum Feld). Fokus setzt der Aufrufer.
export function errorList(errors) {
  if (!errors?.length) return null;
  return h('div', {class: 'pt-errors', role: 'alert', tabindex: '-1', 'data-fk': 'pt-errors'},
    h('p', null, h('strong', null, errors.length === 1 ? 'Bitte prüfen Sie diese Angabe:' : `Bitte prüfen Sie diese ${errors.length} Angaben:`)),
    h('ul', null, ...errors.map(e => h('li', null, h('a', {href: `#wrap-${fieldKey(e.field)}`, onclick: ev => { ev.preventDefault(); focusField(e.field); }}, e.text)))));
}
export function focusField(field) {
  const wrap = document.getElementById(`wrap-${fieldKey(field)}`);
  const more = wrap?.querySelector('details.pt-more');
  if (more) more.open = true;
  const target = wrap?.querySelector('input:not([disabled]), textarea, select, button') ?? wrap;
  if (!target) return;
  // Erst das Ziel selbst mittig zeigen, dann ohne weiteres Scrollen fokussieren (A11y-Review A4).
  target.scrollIntoView({block: 'center'});
  target.focus({preventScroll: true});
}

// Modaler Dialog mit Fokusführung; Escape schließt (unverbindlich). Ergebnis über onClose(value).
export function dialog({title, body, actions, fk = null, onClose = null}) {
  const opener = document.activeElement;
  const titleId = uid('dlg');
  const el = h('dialog', {class: 'pt-dialog', 'aria-labelledby': titleId, 'data-fk': fk},
    h('div', {class: 'pt-dialog-inner'}, h('h2', {id: titleId, tabindex: '-1'}, title), body, h('div', {class: 'pt-dialog-actions'}, ...actions)));
  el.addEventListener('close', () => { el.remove(); onClose?.(el.returnValue); if (opener && document.contains(opener)) opener.focus(); });
  document.body.append(el);
  el.showModal();
  el.querySelector('h2').focus();
  return el;
}
// danger: Die bestätigende Aktion zerstört etwas (absagen, löschen). Dann ist „behalten“ die Hauptaktion und die
// zerstörende Aktion ein rot beschrifteter Nebenknopf (RD1-12).
export function confirmDialog({title, text, confirmLabel, cancelLabel = 'Abbrechen', fk = null, danger = false}) {
  return new Promise(resolve => {
    let el = null;
    const cancel = btn({label: cancelLabel, variant: danger ? 'primary' : 'secondary', fk: fk ? `${fk}-cancel` : null, onClick: () => el.close('cancel')});
    const ok = btn({label: confirmLabel, variant: danger ? 'danger' : 'primary', fk: fk ? `${fk}-ok` : null, onClick: () => el.close('ok')});
    el = dialog({title, fk, body: h('p', null, text), onClose: v => resolve(v === 'ok'), actions: danger ? [ok, cancel] : [cancel, ok]});
  });
}

// Statusmeldung (role=status); hier nur kurze Bestätigungen.
export function statusLine(text) {
  return text ? h('p', {class: 'pt-notice pt-notice--ok', role: 'status', 'data-fk': 'pt-message', tabindex: '-1'}, icon('check'), ' ', text) : null;
}


// ================================================================ Runde 12: Bausteine „Ruhige Hand“ (docs/R12-DESIGN-RICHTUNG.md 3.3)
// Klassen gz-*; Farben nur aus tokens.css. Alle Bausteine tragen ein sichtbares Wort; Zeichen sind Zusatz, nie die Information.

// Gelenklinie als Trenner (dekorativ).
export const jointRule = ({onBg = false} = {}) => h('div', {class: `gz-joint${onBg ? ' gz-joint--bg' : ''}`, 'aria-hidden': 'true'});

// Fortschritt: Punkte auf der Gelenklinie plus eine Textzeile (die eigentliche Information). steps: Namen, current: Index ab 0.
export function progressLine({steps, current, text = null, fk = 'gz-progress'}) {
  const n = current + 1;
  const line = text ?? `Schritt ${n} von ${steps.length} · ${steps[current] ?? ''}`;
  return h('div', {class: 'gz-progress', 'data-fk': fk},
    h('ol', {class: 'gz-progress-line', 'aria-label': 'Schritte'}, ...steps.map((name, i) => h('li', {class: i < current ? 'is-done' : i === current ? 'is-now' : null, 'aria-current': i === current ? 'step' : null},
      h('span', {class: 'sr-only'}, `${name}${i < current ? ', erledigt' : i === current ? ', dieser Schritt' : ''}`)))),
    h('p', {class: 'gz-progress-text', 'data-fk': 'pt-where'}, line));
}
// Dieselben Schritte senkrecht mit Namen (Begleitspalte ab 1024 px; dort nur Zusatz, deshalb aria-hidden).
export const progressAside = ({steps, current}) => h('ol', {class: 'gz-vsteps', 'aria-hidden': 'true'}, ...steps.map((name, i) => h('li', {class: i < current ? 'is-done' : i === current ? 'is-now' : null}, h('span', null, name))));

// Seitenkopf: Kennzeile (optional), h1 (fokussierbar für den Schrittwechsel), ein Satz.
export function pageHead({title, lead = null, kicker = null, display = false, id = null}) {
  return h('div', {class: 'gz-pagehead'}, kicker ? h('p', {class: 'gz-kicker'}, kicker) : null,
    h('h1', {tabindex: '-1', id, class: display ? 'gz-display' : null}, title), lead ? h('p', {class: 'gz-lead'}, lead) : null);
}
export const backLink = ({label = 'Zurück', onClick, fk = 'gz-back'}) => h('p', {class: 'gz-backrow'}, h('button', {type: 'button', class: 'btn-link', 'data-fk': fk, onclick: onClick}, gzIcon('back'), h('span', null, label)));

// Großer Weg (Startseite): Zeichen, Titel, ein Satz. primary = die eine Hauptaktion des Bildschirms.
export function wayButton({title, sub = null, iconName = 'next', fk = null, primary = false, onClick = null, href = null}) {
  const attrs = {class: `gz-way${primary ? ' gz-way--primary' : ''}`, 'data-fk': fk, 'data-primary': primary ? 'true' : null};
  const children = [h('span', {class: 'gz-way-icon'}, gzIcon(iconName)), h('span', {class: 'gz-way-title'}, title), sub ? h('span', {class: 'gz-way-sub'}, sub) : null, h('span', {class: 'gz-way-go'}, gzIcon('next'))];
  return href ? h('a', {...attrs, href}, ...children) : h('button', {...attrs, type: 'button', onclick: onClick}, ...children);
}
// Ruhige Zeilen (56 px) in einer Karte.
export function rowList(rows, {label = null, fk = null} = {}) {
  return h('ul', {class: 'gz-rows', 'aria-label': label, 'data-fk': fk}, ...rows.filter(Boolean).map(r => h('li', null, r.href
    ? h('a', {class: 'gz-row', href: r.href, 'data-fk': r.fk ?? null}, r.icon ? gzIcon(r.icon) : null, h('span', {class: 'gz-row-text'}, r.title, r.sub ? h('span', {class: 'gz-row-sub'}, r.sub) : null), gzIcon('next'))
    : h('button', {type: 'button', class: 'gz-row', 'data-fk': r.fk ?? null, onclick: r.onClick}, r.icon ? gzIcon(r.icon) : null, h('span', {class: 'gz-row-text'}, r.title, r.sub ? h('span', {class: 'gz-row-sub'}, r.sub) : null), gzIcon('next')))));
}

// Stand als Marke: Zeichen plus Wort (nie nur Farbe).
export const chip = (word, {tone = 'info', iconName = 'info', fk = null} = {}) => h('span', {class: `gz-chip gz-chip--${tone}`, 'data-fk': fk}, gzIcon(iconName), h('span', null, word));

// Terminkarte – der Gegenstand. a: Termin der Patientensicht; actions: Knöpfe; today: Bezugstag für den Stand.
export function apptCard(a, {today = '', actions = [], place = null, lift = false, heading = 'h2', stateOverride = null, fk = null, personName = null, note = null} = {}) {
  const p = dateParts(a?.date);
  const st = stateOverride ?? apptState(a, today);
  const other = a?.person && a.person.relation && a.person.relation !== 'selbst';
  const who = personName ? `Für ${personName}` : other && a.person.name ? `Für ${a.person.name}` : a?.bookedFor === 'kind' ? 'Termin für Ihr Kind' : a?.bookedFor === 'andere' ? 'Termin für eine andere Person' : null;
  const where = a?.address ?? place ?? null;
  const dateText = p ? `${p.day}. ${p.month}${p.year !== Number(String(today).slice(0, 4)) && today ? ` ${p.year}` : ''}` : (a?.dateLabel ?? '');
  const titleId = uid('appt');
  return h('article', {class: `gz-appt gz-appt--${st.cls}${lift ? ' gz-appt--lift' : ''}`, 'data-fk': fk ?? `gz-appt-${a?.id ?? 'neu'}`, 'aria-labelledby': titleId},
    h('div', {class: 'gz-appt-top'}, h('span', {class: 'gz-appt-weekday'}, p?.weekday ?? a?.weekdayLabel ?? 'Termin'), chip(st.word, {tone: st.tone, iconName: st.icon, fk: 'gz-appt-state'})),
    who ? h('p', {class: 'gz-appt-who', 'data-fk': 'gz-appt-who'}, gzIcon('person'), h('span', null, who)) : null,
    h(heading, {class: 'gz-appt-date', id: titleId}, dateText),
    h('p', {class: 'gz-appt-time'}, [timeWord(a?.start), durationWord(a?.durationMinutes)].filter(Boolean).join(' · ')),
    jointRule(),
    h('p', {class: 'gz-appt-type'}, a?.typeLabel ?? 'Termin im Gelenkzentrum'),
    where ? h('p', {class: 'gz-appt-place'}, where) : null,
    note ? h('p', {class: 'gz-appt-note'}, note) : null,
    actions.filter(Boolean).length ? h('div', {class: 'gz-appt-actions'}, ...actions.filter(Boolean)) : null);
}
// Kleine Terminzeile (gewählter Termin bleibt in den Folgeschritten sichtbar).
export function apptMini(a, {label = 'Ändern', onChange = null, sub = null, fk = 'gz-appt-mini'} = {}) {
  return h('div', {class: 'gz-apptmini', 'data-fk': fk}, h('p', {class: 'gz-apptmini-text'}, apptShort(a), sub ? h('span', {class: 'gz-apptmini-sub'}, sub) : null),
    onChange ? h('button', {type: 'button', class: 'btn-link', 'data-fk': `${fk}-change`, 'aria-label': 'Anderen Termin wählen', onclick: onChange}, label) : null);
}

// Terminauswahl: Tage als Streifen, Uhrzeiten als Pillen (echte Optionsfelder), darunter der Satz zur Auswahl.
// groups: [{date, slots:[{start,end}]}]; picked: {date,start}|null; onPick(slot) setzt die Wahl; onDay(date) wechselt den Tag.
export function slotPicker({groups, day, picked, onPick, onDay, name = 'slot', sentence = null}) {
  const list = Array.isArray(groups) ? groups.filter(g => g?.date && (g.slots ?? []).length) : [];
  if (!list.length) return null;
  const active = list.find(g => g.date === day) ?? list[0];
  const part = start => (Number(String(start).slice(0, 2)) < 12 ? 'Vormittag' : 'Nachmittag');
  const parts = ['Vormittag', 'Nachmittag'].map(title => ({title, slots: active.slots.filter(sl => part(sl.start) === title)})).filter(x => x.slots.length);
  const ap = dateParts(active.date);
  const strip = h('div', {class: 'gz-days', role: 'group', 'aria-label': 'Tag wählen', 'data-fk': 'gz-days'}, ...list.map(g => {
    const p = dateParts(g.date);
    const on = g.date === active.date;
    return h('button', {type: 'button', class: 'gz-day', 'aria-pressed': String(on), 'data-fk': `gz-day-${g.date}`, 'aria-label': `${p.weekday}, ${p.day}. ${p.month}, ${g.slots.length === 1 ? 'eine Zeit' : `${g.slots.length} Zeiten`} frei`, onclick: () => onDay(g.date)},
      h('span', {class: 'gz-day-wd'}, p.weekdayShort), h('span', {class: 'gz-day-num'}, String(p.day)), h('span', {class: 'gz-day-mon'}, p.monthShort));
  }));
  const more = () => strip.classList.toggle('is-more', strip.scrollWidth - strip.scrollLeft - strip.clientWidth > 12);
  strip.addEventListener('scroll', more, {passive: true});
  requestAnimationFrame(() => { strip.querySelector('[aria-pressed="true"]')?.scrollIntoView({block: 'nearest', inline: 'nearest'}); more(); });
  const fs = h('fieldset', {class: 'pt-stack-sm', 'data-fk': 'gz-slots'}, h('legend', {class: 'pt-label'}, `${ap.weekday}, ${ap.day}. ${ap.month}`),
    ...parts.map(group => h('div', {class: 'gz-slotgroup'}, h('p', {class: 'gz-slotgroup-title'}, group.title),
      h('div', {class: 'gz-slots'}, ...group.slots.map(sl => {
        const on = picked?.date === active.date && picked?.start === sl.start;
        return h('label', {class: 'gz-slot'}, h('input', {type: 'radio', name, value: `${active.date}T${sl.start}`, checked: on || null, 'data-fk': `gz-slot-${active.date}-${String(sl.start).replace(':', '')}`,
          'aria-label': `${timeWord(sl.start)}`, onchange: () => onPick({date: active.date, start: sl.start, end: sl.end ?? null})}),
          gzIcon('check', {className: 'gz-slot-mark'}), h('span', {'aria-hidden': 'true'}, timeWord(sl.start).replace(' Uhr', '')));
      })))));
  return h('div', {class: 'pt-stack'}, strip, fs, sentence ? h('p', {class: 'gz-chosen', role: 'status', 'data-fk': 'gz-chosen'}, sentence) : null);
}

// Leerzustand: Zeichen, ein Satz, eine Aktion. Nie nur „Keine Einträge“.
export function emptyState({title, text = null, action = null, mark = 'empty', fk = null, heading = 'h2'}) {
  return h('div', {class: 'gz-empty', 'data-fk': fk}, gzMark(mark), h(heading, {tabindex: heading === 'h1' ? '-1' : null}, title), text ? h('p', null, text) : null, action);
}
// Laden: Gerüst in Form des Zielbildschirms plus Statuszeile.
export const skeleton = (text = 'Wird geladen …') => h('div', {class: 'gz-skel', 'data-fk': 'gz-loading'}, h('span'), h('span'), h('span'), h('span'), h('p', {class: 'sr-only', role: 'status'}, text));

// Simulierte Nachricht (kein Versand): Kanal, Zeitpunkt, Text, Kennzeichen „Simulation“.
const CHANNEL_WORD = {email: 'E-Mail', sms: 'SMS', seite: 'Auf dieser Seite'};
export function simMessage(m, opts = null) {
  const heading = opts?.heading ?? 'h3';
  const when = m?.scheduledFor ? `geplant für ${m.scheduledLabel ?? stampWord(m.scheduledFor)}` : (m?.createdLabel ?? stampWord(m?.createdAt));
  return h('li', {class: 'gz-msg', 'data-fk': `gz-msg-${m?.kind ?? 'nachricht'}`},
    h('p', {class: 'gz-sim'}, gzIcon(m?.channel === 'sms' ? 'chat' : 'mail'), h('span', null, `${CHANNEL_WORD[m?.channel] ?? 'Nachricht'} · Vorschau`)),
    h('div', {class: 'gz-msg-head'}, h(heading, {class: 'gz-msg-title'}, m?.title ?? 'Nachricht der Praxis'), when ? h('span', {class: 'gz-msg-meta'}, when) : null),
    m?.text ? h('p', {class: 'gz-msg-text'}, String(m.text).replace(/\s*\(Demo\)/g, '')) : null,
    h('p', {class: 'gz-msg-meta'}, m?.notice ?? 'Simulation – nichts wurde versendet.'));
}
// Code groß und kopierbar (Buchungscode, Einmalcode).
export function codeBox({label, value, hint = null, fk = 'gz-code', copy = false}) {
  const doCopy = async () => { try { await navigator.clipboard.writeText(String(value)); announce('Code kopiert.'); } catch { announce('Kopieren ging nicht. Bitte notieren Sie den Code.'); } };
  return h('div', {class: 'gz-code', 'data-fk': fk}, h('p', {class: 'gz-code-label'}, label),
    h('div', {class: 'gz-code-row'}, h('p', {class: 'gz-code-value', 'data-fk': `${fk}-value`}, value), copy ? h('button', {type: 'button', class: 'btn-link', 'data-fk': `${fk}-copy`, 'aria-label': 'Code kopieren', onclick: doCopy}, 'Kopieren') : null),
    hint ? h('p', {class: 'gz-code-label'}, hint) : null);
}

// Eine Fehlermeldung verschwindet, sobald das Feld bearbeitet wird (RD2-18): am Feld und in der Liste oben – ohne Neuaufbau,
// damit Fokus und Schreibmarke bleiben. Geprüft wird beim nächsten Absenden wieder.
export function clearFieldError(id) {
  const wrap = document.getElementById(`wrap-${id}`);
  if (!wrap || wrap.dataset.invalid !== 'true') return;
  delete wrap.dataset.invalid;
  wrap.querySelector(':scope > .pt-field-error')?.remove();
  for (const el of wrap.querySelectorAll('[aria-invalid="true"]')) el.removeAttribute('aria-invalid');
  const box = document.querySelector('[data-fk="pt-errors"]');
  const item = box ? [...box.querySelectorAll('li')].find(li => li.querySelector('a')?.getAttribute('href') === `#wrap-${id}`) : null;
  if (!item) return;
  item.remove();
  const left = box.querySelectorAll('li').length;
  if (!left) { box.remove(); return; }
  const head = box.querySelector('strong');
  if (head) head.textContent = left === 1 ? 'Bitte prüfen Sie diese Angabe:' : `Bitte prüfen Sie diese ${left} Angaben:`;
}

// Einfache Felder für die neuen Formulare (Buchung, Anmeldung): Beschriftung über dem Feld, Hilfetext darunter, Fehler am Feld.
export function textField({id, label, value = '', onInput, hint = null, error = null, type = 'text', inputmode = null, maxlength = 120, fk = null, optional = false, placeholder = null, attrs = {}}) {
  const describedBy = [error ? `${id}-err` : null, hint ? `${id}-hint` : null].filter(Boolean).join(' ') || null;
  return h('div', {class: 'pt-field', id: `wrap-${id}`, 'data-fk': fk ?? `gz-field-${id}`, 'data-invalid': error ? 'true' : null},
    h('label', {class: 'pt-label', for: id}, label, optional ? h('span', {class: 'pt-req'}, ' (freiwillig)') : null),
    h('input', {class: 'pt-input', id, type, inputmode, maxlength, value, autocomplete: 'off', autocapitalize: type === 'email' ? 'none' : null, spellcheck: 'false', placeholder, 'aria-invalid': error ? 'true' : null, 'aria-describedby': describedBy,
      oninput: e => { clearFieldError(id); onInput(e.target.value); }, ...Object.fromEntries(Object.entries(attrs).filter(([k]) => k !== 'enterSubmits'))}),
    hint ? h('p', {class: 'pt-hint', id: `${id}-hint`}, hint) : null,
    error ? h('p', {class: 'pt-field-error', id: `${id}-err`}, gzIcon('warn'), h('span', null, error)) : null);
}
// Geburtsdatum als drei Felder (Tag, Monat, Jahr); values trägt birthDay/birthMonth/birthYear.
export function birthField({id = 'birth', label = 'Geburtsdatum', values, onInput, error = null, hint = null}) {
  const part = (key, text, size, suffix) => h('label', null, text, h('input', {class: 'pt-input', id: suffix ? `${id}-${suffix}` : id, inputmode: 'numeric', autocomplete: 'off', maxlength: size, value: values[key] ?? '',
    'aria-invalid': error ? 'true' : null, 'aria-describedby': [error ? `${id}-err` : null, hint ? `${id}-hint` : null].filter(Boolean).join(' ') || null,
    oninput: e => { values[key] = e.target.value.replace(/\D/g, ''); clearFieldError(id); onInput?.(); }}));
  return h('div', {class: 'pt-field', id: `wrap-${id}`, 'data-fk': `gz-field-${id}`, 'data-invalid': error ? 'true' : null},
    h('fieldset', null, h('legend', {class: 'pt-label'}, label), h('div', {class: 'pt-birth'}, part('birthDay', 'Tag', 2, null), part('birthMonth', 'Monat', 2, 'month'), part('birthYear', 'Jahr', 4, 'year'))),
    hint ? h('p', {class: 'pt-hint', id: `${id}-hint`}, hint) : null,
    error ? h('p', {class: 'pt-field-error', id: `${id}-err`}, gzIcon('warn'), h('span', null, error)) : null);
}
// Antwortkacheln als echte Optionsfelder. options: [{value, label, sub?}]; unknown: Werte, die ruhig abgesetzt werden.
export function choiceField({id, label, options, value, onChange, error = null, layout = null, quiet = [], fk = null, hint = null, legendClass = 'pt-label'}) {
  const describedBy = [error ? `${id}-err` : null, hint ? `${id}-hint` : null].filter(Boolean).join(' ') || null;
  return h('div', {class: 'pt-field', id: `wrap-${id}`, 'data-fk': fk ?? `gz-field-${id}`, 'data-invalid': error ? 'true' : null},
    h('fieldset', {'aria-describedby': describedBy}, h('legend', {class: legendClass}, label), hint ? h('p', {class: 'pt-hint', id: `${id}-hint`}, hint) : null,
      h('div', {class: `pt-choices${layout ? ` pt-choices--${layout}` : ''}`}, ...options.map(o => h('label', {class: `pt-choice${quiet.includes(o.value) ? ' pt-choice--unknown' : ''}`},
        h('input', {type: 'radio', name: id, value: o.value, checked: value === o.value || null, 'aria-invalid': error ? 'true' : null, 'data-fk': `gz-opt-${id}-${String(o.value).replace(/[^\p{L}\p{N}_-]/gu, '_')}`, onchange: () => onChange(o.value)}),
        h('span', null, o.label, o.sub ? h('span', {class: 'pt-choice-sub'}, o.sub) : null))))),
    error ? h('p', {class: 'pt-field-error', id: `${id}-err`}, gzIcon('warn'), h('span', null, error)) : null);
}
// Fehlerliste für die neuen Formulare (Sprung zum Feld über wrap-<id>).
export function formErrors(errors, idOf = f => f) {
  if (!errors?.length) return null;
  return h('div', {class: 'pt-errors', role: 'alert', tabindex: '-1', 'data-fk': 'pt-errors'},
    h('p', null, h('strong', null, errors.length === 1 ? 'Bitte prüfen Sie diese Angabe:' : `Bitte prüfen Sie diese ${errors.length} Angaben:`)),
    h('ul', null, ...errors.map(e => h('li', null, h('a', {href: `#wrap-${idOf(e.field)}`, onclick: ev => {
      ev.preventDefault();
      const wrap = document.getElementById(`wrap-${idOf(e.field)}`);
      const target = wrap?.querySelector('input, textarea, select, button') ?? wrap;
      target?.scrollIntoView({block: 'center'}); target?.focus({preventScroll: true});
    }}, e.text)))));
}


// ================================================================ Runde 12, Prüfschleife 1: gemeinsame Bausteine (Portal und Vorbereitung)

// Wählbar? Im Testmodus (settings.testRun.dialable === false) werden Notruf- und Rufnummern gezeigt, aber nie als tel: verlinkt
// (RP1-2, Entscheidung der Hauptsitzung). Voraussetzung: S.settings trägt die Einstellungen der Patientensicht.
export const dialable = () => {
  // Vor dem ersten Laden der Einstellungen entscheidet das Kennzeichen des Servers am <html>-Element (data-test-mode="1").
  if (!S.settings) return !(typeof document !== 'undefined' && document.documentElement?.dataset?.testMode === '1');
  const t = S.settings.testRun;
  return !(t?.active && t.dialable !== true);
};
const telDigits = href => String(href ?? '').replace(/^tel:/, '').replace(/[^+0-9]/g, '');
export const telWord = href => ({112: '112', 116117: '116 117'}[telDigits(href)] ?? String(href ?? '').replace(/^tel:/, ''));
export const testCallNote = number => `Im Test nicht wählen – in echt: ${number} anrufen`;

// Testmodus: Ein Tipp auf eine Notrufnummer wählt nie – er öffnet nur diesen Hinweis (RD2-3). So sieht der Rufknopf im Test
// genauso aus wie im Betrieb (rote Fläche), und der moderierte Test misst die echte Gewichtung.
export function testCallSheet(number, {practice = false} = {}) {
  let el = null;
  el = dialog({title: 'Testversion – bitte nicht wählen', fk: 'gz-test-call-sheet',
    body: h('div', {class: 'pt-stack-sm'},
      h('p', {class: 'gz-testcall-real'}, gzIcon('phone'), h('span', null, practice ? 'In echt: die Praxis anrufen' : `In echt: ${number} anrufen`)),
      h('p', {class: 'pt-hint'}, practice ? 'Dies ist eine Testumgebung. Die Nummer ist erfunden, hier wird nichts gewählt.' : 'Dies ist eine Testumgebung. Hier wird nichts gewählt.')),
    actions: [btn({label: 'Schließen', variant: 'primary', fk: 'gz-test-call-close', onClick: () => el.close('cancel')})]});
  return el;
}
// Rufaktion: im Betrieb ein großer tel:-Link; im Testmodus derselbe Knopf in derselben Gestalt, der nur den Hinweis öffnet.
// primary = die empfohlene Handlung (rot gefüllt, 72 px); weitere Nummern umrandet.
export function callAction({href, label, primary = false, note = null, fk = null}) {
  const number = telWord(href);
  const key = fk ?? `gz-tel-${telDigits(href)}`;
  const cls = `gz-call${primary ? ' gz-call--primary' : ''}`;
  const text = (main, sub) => h('span', {class: 'gz-call-text'}, h('span', {class: 'gz-call-label'}, main), sub ? h('span', {class: 'gz-call-note'}, sub) : null);
  if (dialable()) return h('a', {class: cls, href, 'data-fk': key}, gzIcon('phone'), text(label ?? `${number} anrufen`, note));
  return h('button', {type: 'button', class: `${cls} gz-call--test`, 'data-fk': key, 'data-test-call': 'true', 'aria-haspopup': 'dialog', onclick: () => testCallSheet(number)}, gzIcon('phone'), text(label ?? `${number} anrufen`, note));
}

// Inhalt des Testbands (ein Wortlaut für beide Seiten): Kennwort, voller Satz und – nur sichtbar unter 600 px – die Kurzform.
// Der volle Satz bleibt immer im Band (Vorleseprogramme, Prüfungen); schmal steht sichtbar „Testumgebung · nur erfundene Daten“.
export function testBandNodes(notice) {
  const text = String(notice ?? 'Testumgebung – bitte erfundene Daten, keine echten Gesundheitsdaten.');
  const [first, ...rest] = text.split(' – ');
  return [h('strong', null, first), rest.length ? h('span', {class: 'gz-band-long'}, ` – ${rest.join(' – ')}`) : null,
    h('span', {class: 'gz-band-short', 'aria-hidden': 'true'}, ' · nur erfundene Daten')].filter(Boolean);
}
// Notfallzeile im Kopf (ein Wortlaut für beide Seiten). Zwei Gruppen, die als Ganzes umbrechen (RP1-12: 260 px ohne Abschneiden).
// Testmodus: Die Nummern sind Knöpfe, die nur den Hinweis öffnen; der Zusatz „Im Test nicht wählen“ steht ab 600 px in der Zeile,
// darunter nur für Vorleseprogramme (RD1-17, RD2-12: eine Zeile, Kopf ≤ 120 px).
export function urgentLine() {
  const ok = dialable();
  const num = (href, word, aria) => (ok ? h('a', {href, class: 'pt-nowrap', 'aria-label': aria}, word)
    : h('button', {type: 'button', class: 'pt-urgent-num pt-nowrap', 'data-test-call': 'true', 'aria-haspopup': 'dialog', 'aria-label': `${aria} – im Test nicht wählbar`, onclick: () => testCallSheet(word)}, word));
  return h('p', {class: 'pt-urgent-inner'},
    h('span', {class: 'pt-urgent-group'}, h('strong', null, 'Notfall:'), ' ', num('tel:112', '112', 'Notruf 112')),
    h('span', {class: 'pt-urgent-group'}, h('span', null, h('span', {class: 'gz-wide-only'}, 'ärztlicher '), 'Bereitschaft', h('span', {class: 'gz-wide-only'}, 'sdienst'), ':'), ' ', num('tel:116117', '116 117', 'Ärztlicher Bereitschaftsdienst 116 117')),
    ok ? null : h('span', {class: 'pt-urgent-test', 'data-fk': 'gz-urgent-test'}, testCallNote('112')));
}
// Sicherheitsnetz: Solange nicht gewählt werden darf, löst kein tel:-Link der Seite die Wählfunktion aus (auch Altbestand).
if (typeof document !== 'undefined') {
  document.addEventListener('click', e => {
    const link = e.target instanceof Element ? e.target.closest('a[href^="tel:"]') : null;
    if (!link || dialable()) return;
    e.preventDefault();
    announce(testCallNote(telWord(link.getAttribute('href'))));
  }, true);
}

// Ein Eskalationsblock für Buchung, „Nach einer Behandlung geht es mir schlechter“ und Vorbereitung (RP1-3, RD1-4, RP1-23).
// Wortlaut und Reihenfolge der Nummern kommen aus escalation.unified des Servers (ärztlich freizugeben; hier unverändert).
// Die empfohlene Nummer ist die eine große, rot gefüllte Aktion; 112 bleibt als zweite Nummer sichtbar.
export function escalationPanel(escalation, {heading = 'h1', reason = 'Warnzeichen angegeben', fallbackTitle = 'Bitte warten Sie nicht auf einen Termin'} = {}) {
  const u = escalation?.unified ?? null;
  const t = S.settings?.testRun?.active ? S.settings.testRun : null;
  const test = escalation?.testPhone ?? S.settings?.escalation?.testPhone ?? (t?.phone ? {number: t.phone, note: t.phoneNote} : null);
  const calls = [];
  const add = (c, extra = {}) => { if (c?.href && !calls.some(x => telDigits(x.href) === telDigits(c.href))) calls.push({href: c.href, label: c.label, ...extra}); };
  add(u?.primary); add(u?.fallback);
  if (!calls.length) add(u && u.level !== 'sofort' && !u.destination ? {label: '116 117 anrufen', href: 'tel:116117'} : {label: '112 anrufen', href: 'tel:112'});
  add({label: '112 anrufen', href: 'tel:112'}, {note: 'bei Lebensgefahr'});
  const practiceTest = Boolean(test?.number && u?.primary && !u.primary.href && /Praxis/.test(u.primary.label ?? ''));
  const given = (escalation?.flow?.signs ?? []).map(x => SIGN_KEYWORDS[x?.code] ?? null).filter(Boolean);
  const lines = (u?.lines ?? ['Bei Lebensgefahr rufen Sie sofort die 112. Außerhalb der Sprechzeiten hilft der ärztliche Bereitschaftsdienst 116 117.', 'Diese Seite wird nicht laufend beobachtet.']).filter(x => !devWordsIn(x).length);
  return h('section', {class: 'gz-urgent', role: 'alert', 'data-fk': 'pt-escalation', 'data-level': u?.level ?? null, tabindex: '-1'},
    reason ? h('p', {class: 'gz-urgent-kicker'}, gzIcon('warn'), h('span', null, reason)) : null,
    h(heading, {tabindex: '-1', class: 'gz-display'}, u?.title ?? fallbackTitle),
    // Der Grund in einem Satz (RP1-23): die angegebenen Warnzeichen als Stichwörter.
    given.length ? h('p', {class: 'gz-urgent-given', 'data-fk': 'gz-urgent-given'}, `Sie haben angegeben: ${given.slice(0, 3).join(', ')}${given.length > 3 ? ' und Weiteres' : ''}.`) : null,
    lines[0] ? h('p', {class: 'gz-urgent-lead'}, lines[0]) : null,
    h('div', {class: 'gz-urgent-calls', 'data-fk': 'gz-urgent-calls'},
      // Testmodus: Der Wortlaut nennt die Praxis; ihre Testnummer steht als Text an erster Stelle (nie wählbar).
      practiceTest ? h('button', {type: 'button', class: 'gz-call gz-call--primary gz-call--test', 'data-fk': 'gz-test-phone', 'data-test-call': 'true', 'aria-haspopup': 'dialog', onclick: () => testCallSheet(test.number, {practice: true})}, gzIcon('phone'), h('span', {class: 'gz-call-text'}, h('span', {class: 'gz-call-label'}, test.number), h('span', {class: 'gz-call-note'}, `Praxis · ${test.note ?? 'Testnummer – bitte nicht anrufen'}`))) : null,
      ...calls.map((c, i) => callAction({...c, primary: i === 0 && !practiceTest}))),
    // Testmodus: genau eine Zeile unter den Knöpfen – die Knöpfe selbst sehen aus wie im Betrieb (RD2-3).
    dialable() ? null : h('p', {class: 'gz-urgent-testnote', 'data-fk': 'gz-call-testnote'}, gzIcon('info'), h('span', null, `${testCallNote(practiceTest ? 'die Praxis' : telWord(calls[0].href))}.`)),
    u?.destination ? h('p', {class: 'gz-urgent-dest'}, h('strong', null, `${u.destination.title}: `), u.destination.text) : null,
    lines.length > 1 ? h('ul', {class: 'gz-urgent-more'}, ...lines.slice(1).map(x => h('li', null, x))) : null,
    test?.number && !practiceTest ? h('p', {class: 'gz-urgent-phone', 'data-fk': 'gz-test-phone'}, `Telefon der Praxis: ${test.number}${test.note ? ` (${test.note})` : ''}`) : null);
}

// Sitzung beendet (RT2-5): eine Meldung, ein Rückweg – in „Unterlagen senden“, „Nach einer Behandlung“ und beim Verschieben.
// kind: 'guest' (Termin war per Buchungscode geöffnet) oder 'account'. kept sagt ehrlich, was auf der Seite noch da ist.
export function sessionEndedNotice({kind = 'account', kept = 'Ihre Eingaben auf dieser Seite sind noch da.', onLogin = null, onCode = null}) {
  return notice({tone: 'info', fk: 'gz-session-ended', role: 'status', focusable: true, title: 'Ihre Sitzung ist beendet.',
    text: `Längere Zeit ist nichts geschehen. ${kept}`,
    children: h('div', {class: 'gz-actions'}, kind === 'guest'
      ? btn({label: 'Termin mit Buchungscode öffnen', variant: 'primary', fk: 'gz-session-code', onClick: onCode})
      : btn({label: 'Wieder anmelden', variant: 'primary', fk: 'gz-session-login', onClick: onLogin}),
      kind === 'guest' && onLogin ? linkBtn({label: 'Mit Konto anmelden', fk: 'gz-session-login', onClick: onLogin}) : null)});
}

// Nach „Zusätzlich an die Praxis senden“ (RP2-10): Titel, die Zeilen des Servers ohne Dopplung, dann Frage und Antwort
// „Muss ich noch etwas tun?“ als solche – nie ein Absatz, der mit „Ja.“ beginnt.
// RP2-10: said = Text, der auf der Seite schon steht (z. B. der Eskalationsblock darüber) – „Diese Seite wird nicht laufend beobachtet“ steht dann nicht zweimal.
const NOT_WATCHED_RX = /\s*Diese Seite wird nicht laufend beobachtet(?:[;.]\s*|$)/;
export function urgentSentNotice(after, {said = ''} = {}) {
  const dropWatched = x => (NOT_WATCHED_RX.test(said) ? x.replace(/\s*Diese Seite wird nicht laufend beobachtet(?:;\s*(\p{Ll})|\.\s*|$)/u, (m, c) => (c ? ` ${c.toUpperCase()}` : ' ')).trim() : x);
  const lines = (after?.lines ?? []).filter(x => typeof x === 'string' && x && !devWordsIn(x).length).map(dropWatched).filter(Boolean);
  const todo0 = after?.todo?.question && after?.todo?.answer ? after.todo : null;
  const todo = todo0 ? {...todo0, answer: dropWatched(todo0.answer)} : null;
  const shown = todo ? lines.filter(x => !todo.answer.includes(x)) : lines;
  return notice({tone: 'info', fk: 'gz-urgent-sent', role: 'status', focusable: true, title: after?.title ?? 'Ihre Meldung ist zusätzlich bei der Praxis.',
    children: h('div', {class: 'pt-stack-sm'}, ...shown.map(x => h('p', null, x)), todo ? h('p', {'data-fk': 'gz-urgent-todo'}, h('strong', null, `${todo.question} `), todo.answer) : null)});
}

// Sprunglink „Zum Inhalt“ (RT1-2, WCAG 2.4.1): setzt den Fokus auf <main>, ohne die Adresse zu ändern – die Ansicht bleibt.
export function focusMain() {
  const main = document.getElementById('main');
  if (!main) return;
  main.setAttribute('tabindex', '-1');
  main.focus({preventScroll: true});
  main.scrollIntoView({block: 'start'});
}
export function bindSkipLink() {
  for (const link of document.querySelectorAll('a.skip-link')) {
    if (link.dataset.bound) continue;
    link.dataset.bound = '1';
    link.addEventListener('click', e => { e.preventDefault(); focusMain(); });
  }
}

// Antwortknopf: eine Frage, ein Tipp – tippen heißt antworten und weitergehen. Gleiche Form wie die Antwortkachel (Radius, Rand,
// Höhe), statt des Kreises ein Pfeil. pressed zeigt eine frühere Antwort (Häkchen), wenn man zurückkommt.
export function answerButton({title, sub = null, fk = null, pressed = null, onClick = null, disabled = false, quiet = false}) {
  return h('button', {type: 'button', class: `gz-answer${quiet ? ' gz-answer--quiet' : ''}`, 'data-fk': fk, 'aria-pressed': pressed === null ? null : String(Boolean(pressed)), disabled: disabled || null, onclick: onClick},
    h('span', {class: 'gz-answer-text'}, h('span', {class: 'gz-answer-title'}, title), sub ? h('span', {class: 'gz-answer-sub'}, sub) : null),
    gzIcon(pressed ? 'check' : 'next', {className: 'gz-answer-go'}));
}
// Warnzeichen-Tor, Stufe 1 (RD1-8: ein Baustein für Buchung und Vorbereitung): kurze Frage, zwei Antworten.
export function gateChoice({noneLabel = 'Nein, heute nichts davon', noneSub = null, listLabel = 'Ja oder unsicher – Liste zeigen', listSub = 'Sie sehen die Warnzeichen und wählen aus', onNone, onList, value = null, disabled = false, labelledBy = null, fkNone = 'gz-gate-none', fkList = 'gz-gate-list'}) {
  return h('div', {class: 'gz-answers', role: 'group', 'aria-labelledby': labelledBy, 'data-fk': 'gz-gate'},
    answerButton({title: noneLabel, sub: noneSub, fk: fkNone, pressed: value === 'none' ? true : null, disabled, onClick: onNone}),
    answerButton({title: listLabel, sub: listSub, fk: fkList, pressed: value === 'list' ? true : null, disabled, onClick: onList}));
}
// Warnzeichen-Liste, Stufe 2 (RP1-9): Zwischenüberschriften, je Punkt ein Stichwort und darunter der vollständige Wortlaut des
// Servers; „nichts davon“ oben als Ausweg und unten als Antwort. onChange({value, unknown}) meldet die neue Auswahl.
export function signList({options, value = [], unknown = false, legend, legendId = null, legendHidden = false, onChange, onNone = null, noneLabel = 'Nein, heute nichts davon', unknownLabel = 'Weiß ich nicht', error = null, errorId = 'gz-sign-err', fkPrefix = 'gz-sign', flat = false}) {
  const chosen = Array.isArray(value) ? value.filter(x => x !== 'keine') : [];
  const none = Array.isArray(value) && value.length === 1 && value[0] === 'keine';
  const toggle = (code, on) => onChange({value: on ? [...chosen.filter(x => x !== code), code] : chosen.filter(x => x !== code), unknown: false, changed: code});
  const item = o => h('label', {class: 'pt-choice gz-sign'},
    h('input', {type: 'checkbox', checked: chosen.includes(o.value) || null, 'data-fk': `${fkPrefix}-${o.value}`, 'aria-invalid': error ? 'true' : null, onchange: e => toggle(o.value, e.target.checked)}),
    h('span', null, SIGN_KEYWORDS[o.value] ? h('span', {class: 'gz-sign-key'}, SIGN_KEYWORDS[o.value]) : null, h('span', {class: SIGN_KEYWORDS[o.value] ? 'gz-sign-full' : 'gz-sign-key'}, o.label), o.hint ? h('span', {class: 'pt-choice-sub'}, o.hint) : null));
  const groups = flat ? [{key: 'alle', title: null, options}] : urgentGroups(options);
  return h('fieldset', {class: 'pt-stack gz-signs', 'aria-describedby': error ? errorId : null, 'data-fk': `${fkPrefix}s`},
    legend ? h('legend', {class: legendHidden ? 'sr-only' : 'pt-label', id: legendId}, legend, h('span', {class: 'pt-req'}, ' (mehrere möglich)')) : null,
    onNone ? h('p', {class: 'gz-signs-top'}, h('button', {type: 'button', class: 'btn-link', 'data-fk': `${fkPrefix}-none-top`, onclick: onNone}, `${noneLabel} – weiter`)) : null,
    ...groups.map(g => h('div', {class: 'pt-stack-sm', role: 'group', 'aria-label': g.title ?? 'Warnzeichen'}, g.title ? h('p', {class: 'gz-signs-group'}, g.title) : null, h('div', {class: 'pt-choices'}, ...g.options.map(item)))),
    h('div', {class: 'pt-choices pt-choices--end'},
      h('label', {class: 'pt-choice pt-choice--unknown'}, h('input', {type: 'checkbox', checked: none || null, 'data-fk': `${fkPrefix}-keine`, onchange: e => onChange({value: e.target.checked ? ['keine'] : [], unknown: false, changed: 'keine'})}), h('span', null, noneLabel)),
      unknownLabel ? h('label', {class: 'pt-choice pt-choice--unknown'}, h('input', {type: 'checkbox', checked: unknown || null, 'data-fk': `${fkPrefix}-unbekannt`, onchange: e => onChange({value: [], unknown: e.target.checked, changed: 'unbekannt'})}), h('span', null, unknownLabel)) : null),
    error ? h('p', {class: 'pt-field-error', id: errorId}, gzIcon('warn'), h('span', null, error)) : null);
}
// Zeile „Termin für …“ über Terminwahl, Daten und Bestätigung (RP1-1): wessen Termin, immer mit Namen.
export const forWhomLine = (name, {fk = 'gz-for-whom'} = {}) => (name ? h('p', {class: 'gz-forwhom', 'data-fk': fk}, gzIcon('person'), h('span', null, 'Termin für ', h('strong', null, name))) : null);
export {firstName};
