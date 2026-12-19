// UI-Grundbausteine: DOM-Erzeugung ohne innerHTML, Icons als Inline-SVG,
// Dialoge mit Fokusführung, Meldungen und Formatierung.
// Hinweis CSP: Es werden keine style-Attribute geschrieben; Positionen laufen über CSSOM.

const SVG_NS = 'http://www.w3.org/2000/svg';
let uidCounter = 0;
export const uid = (prefix = 'id') => `${prefix}-${++uidCounter}`;

function appendChildren(el, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false || child === true) continue;
    if (Array.isArray(child)) appendChildren(el, child);
    else if (child instanceof Node) el.append(child);
    else el.append(document.createTextNode(String(child)));
  }
}

export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  let value;
  let hasValue = false;
  if (props) {
    for (const [key, val] of Object.entries(props)) {
      if (val === null || val === undefined || val === false) continue;
      if (key === 'class') el.className = val;
      else if (key === 'dataset') { for (const [k, v] of Object.entries(val)) if (v !== null && v !== undefined) el.dataset[k] = v; }
      else if (key === 'style') { for (const [k, v] of Object.entries(val)) el.style.setProperty(k, v); }
      else if (key === 'value') { value = val; hasValue = true; }
      else if (key.startsWith('on') && typeof val === 'function') el.addEventListener(key.slice(2).toLowerCase(), val);
      else if (val === true) el.setAttribute(key, '');
      else el.setAttribute(key, String(val));
    }
  }
  appendChildren(el, children);
  if (hasValue) el.value = value;
  return el;
}

export function clear(el) {
  el.replaceChildren();
  return el;
}

// ---------------------------------------------------------------- Icons

const ICONS = {
  help: [{c: [12, 12, 10]}, 'M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3', 'M12 17h.01'],
  sun: [{c: [12, 12, 4]}, 'M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4'],
  inbox: ['M22 12h-6l-2 3h-4l-2-3H2', 'M5.5 5.1 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.9A2 2 0 0 0 16.8 4H7.2a2 2 0 0 0-1.7 1.1z'],
  calendar: [{r: [3, 4, 18, 18, 2]}, 'M16 2v4M8 2v4M3 10h18'],
  folder: ['M9 2h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z', 'M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2', 'M9 12h6M9 16h4'],
  doc: ['M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z', 'M14 2v6h6', 'M8 13h8M8 17h6'],
  tasks: ['M3 6l1.5 1.5L7 5', 'M3 12l1.5 1.5L7 11', 'M3 18l1.5 1.5L7 17', 'M11 6h10M11 12h10M11 18h10'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  x: ['M6 6l12 12M18 6L6 18'],
  plus: ['M12 5v14M5 12h14'],
  alert: ['M12 3.5 2.5 20h19L12 3.5z', 'M12 10v4.5', 'M12 17.2v.3'],
  info: [{c: [12, 12, 9]}, 'M12 11v5', 'M12 7.7v.3'],
  clock: [{c: [12, 12, 9]}, 'M12 7v5l3 2'],
  arrow: ['M5 12h14M13 6l6 6-6 6'],
  back: ['M19 12H5M11 6l-6 6 6 6'],
  chevronRight: ['M9 6l6 6-6 6'],
  spark: ['M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z', 'M19 16l.7 1.8 1.8.7-1.8.7L19 21l-.7-1.8-1.8-.7 1.8-.7L19 16z'],
  link: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
  lock: [{r: [5, 11, 14, 10, 2]}, 'M8 11V7a4 4 0 0 1 8 0v4'],
  edit: ['M4 20h4L19 9l-4-4L4 16v4z', 'M13.5 6.5l4 4'],
  user: [{c: [12, 8, 4]}, 'M4 21a8 8 0 0 1 16 0'],
  users: [{c: [9, 8, 3.5]}, 'M2.5 20a6.5 6.5 0 0 1 13 0', 'M16 4.6a3.5 3.5 0 0 1 0 6.8', 'M18 14.2a6.5 6.5 0 0 1 3.5 5.8'],
  room: ['M6 21V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v17', 'M3 21h18', 'M12.6 12v.3', 'M16 6h2a1 1 0 0 1 1 1v14'],
  refresh: ['M20 11a8 8 0 0 0-14.3-4.3L4 8.5', 'M4 4v4.5h4.5', 'M4 13a8 8 0 0 0 14.3 4.3L20 15.5', 'M20 20v-4.5h-4.5'],
  reset: ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5'],
  move: ['M7 4L3 8l4 4', 'M3 8h14', 'M17 12l4 4-4 4', 'M21 16H7'],
  shield: ['M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6l8-3z', 'M8.5 12l2.5 2.5 4.5-5'],
  history: ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5', 'M12 7v5l3 2'],
  video: [{r: [2, 6, 14, 12, 2]}, 'M16 10l6-3v10l-6-3'],
  compare: ['M8 3v12', 'M5 12l3 3 3-3', 'M16 21V9', 'M13 12l3-3 3 3'],
  search: [{c: [11, 11, 7]}, 'M20 20l-3.5-3.5'],
  hand: ['M4 12h11', 'M11 7l5 5-5 5', 'M20 5v14'],
  stethoscope: ['M6 3v6a4 4 0 0 0 8 0V3', 'M4.5 3H6M14 3h1.5', 'M10 13v3a5 5 0 0 0 10 0v-2', {c: [20, 12, 2]}],
  dot: [{c: [12, 12, 3]}],
  minus: ['M5 12h14'],
  list: ['M8 6h13M8 12h13M8 18h13', 'M3.5 6h.5M3.5 12h.5M3.5 18h.5'],
  grid: [{r: [3, 3, 7, 18, 1.5]}, {r: [14, 3, 7, 18, 1.5]}],
  mic: [{r: [9, 2, 6, 12, 3]}, 'M5 10v1a7 7 0 0 0 14 0v-1', 'M12 18v3', 'M8.5 21h7'],
  pause: ['M9 5v14', 'M15 5v14'],
  play: ['M7 4.5v15l12-7.5z'],
  stop: [{r: [6, 6, 12, 12, 2]}],
  copy: [{r: [9, 9, 11, 11, 2]}, 'M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1'],
  phone: ['M5 3h3.5l1.8 4.6-2.3 1.5a11 11 0 0 0 5.9 5.9l1.5-2.3L21 14.5V18a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z'],
  // Runde 7: Vorlesen an/aus (Terminvorbereitung).
  volume: ['M4 9.5h3.5L12 5.5v13l-4.5-4H4z', 'M15.5 9a4 4 0 0 1 0 6', 'M18 6.5a7.5 7.5 0 0 1 0 11'],
  mute: ['M4 9.5h3.5L12 5.5v13l-4.5-4H4z', 'M16 9.5l5 5', 'M21 9.5l-5 5'],
  // Runde 9: Sicherheits-Chips der Voranamnese (Blutverdünner, Allergie, Implantat) und ärztliche OP-Markierung.
  drop: ['M12 3.5c-3 4-5.5 7.2-5.5 10.2a5.5 5.5 0 0 0 11 0c0-3-2.5-6.2-5.5-10.2z'],
  allergy: [{c: [12, 12, 3.5]}, 'M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1'],
  implant: ['M9 3h6v4l-1.5 2v12h-3V9L9 7z', 'M10.5 13h3M10.5 17h3'],
  flag: ['M5 21V4', 'M5 4h12l-2.5 4 2.5 4H5'],
  // Runde 13: Rahmen (Paneel, Menü, Darstellung, Tastatur)
  panel: [{r: [3, 4, 18, 16, 2]}, 'M15 4v16'],
  more: [{c: [5, 12, 1.4]}, {c: [12, 12, 1.4]}, {c: [19, 12, 1.4]}],
  moon: ['M20 14.5A8.5 8.5 0 0 1 9.5 4a7 7 0 1 0 10.5 10.5z'],
  monitor: [{r: [3, 4, 18, 12, 2]}, 'M8 20h8M12 16v4'],
  eye: ['M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z', {c: [12, 12, 2.8]}],
  keyboard: [{r: [2, 6, 20, 12, 2]}, 'M6 10h.5M10 10h.5M14 10h.5M18 10h.5M7 14h10'],
  chevronDown: ['M6 9l6 6 6-6'],
  enter: ['M20 5v7a3 3 0 0 1-3 3H5', 'M9 11l-4 4 4 4'],
  wifiOff: ['M3 3l18 18', 'M8.5 16.4a5 5 0 0 1 7 0', 'M5 12.9a10 10 0 0 1 4.2-2.4', 'M19 12.9a10 10 0 0 0-3-2', 'M2 9a15 15 0 0 1 4-2.6', 'M22 9a15 15 0 0 0-10-3.6', 'M12 20v.3'],
};

export function icon(name, {size = 18, className = ''} = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.setAttribute('class', `icon ${className}`.trim());
  for (const part of ICONS[name] || ICONS.dot) {
    let node;
    if (typeof part === 'string') {
      node = document.createElementNS(SVG_NS, 'path');
      node.setAttribute('d', part);
    } else if (part.c) {
      node = document.createElementNS(SVG_NS, 'circle');
      node.setAttribute('cx', part.c[0]);
      node.setAttribute('cy', part.c[1]);
      node.setAttribute('r', part.c[2]);
    } else {
      node = document.createElementNS(SVG_NS, 'rect');
      node.setAttribute('x', part.r[0]);
      node.setAttribute('y', part.r[1]);
      node.setAttribute('width', part.r[2]);
      node.setAttribute('height', part.r[3]);
      node.setAttribute('rx', part.r[4]);
    }
    svg.append(node);
  }
  return svg;
}

// ---------------------------------------------------------------- Formatierung

const clockFmt = new Intl.DateTimeFormat('de-DE', {hour: '2-digit', minute: '2-digit'});
const dayFmt = new Intl.DateTimeFormat('de-DE', {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'});
const shortDayFmt = new Intl.DateTimeFormat('de-DE', {day: '2-digit', month: '2-digit'});

function toDate(value) {
  if (value instanceof Date) return value;
  if (typeof value !== 'string' || !value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function fmtClock(value) {
  const date = toDate(value);
  return date ? clockFmt.format(date) : '–';
}

// Eine Zeitbasis (R13 Schleife 1, docs/API.md Nachtrag Abschnitt 1): Praxisaktionen stempelt der Server mit Demozeit (Demotag + Demo-Uhr,
// ohne „Z“). Ein Zeitstempel wird deshalb gezeigt, wie er ist – Datum und Uhrzeit; nichts wird mehr still auf den Demotag umgebogen.
// setDemoDay setzt app.mjs mit jedem Stand (für fmtStamp: am Demotag nur die Uhrzeit).
let demoDay = null;
export function setDemoDay(iso) { demoDay = typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null; }
export const demoDayOf = () => demoDay;
// Bleibt als Name erhalten (Ansichten rufen es auf), biegt aber nichts mehr um.
export function onDemoDay(value) {
  return toDate(value);
}

// „TT.MM. HH:MM“ – Datum und Uhrzeit des Stempels (Protokolle, Fassungen, Vermerke).
export function fmtStamp(value) {
  const date = toDate(value);
  return date ? `${shortDayFmt.format(date)} ${clockFmt.format(date)}` : '–';
}

export function fmtDay(dateString) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString || '');
  if (!match) return dateString || '';
  return dayFmt.format(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

export function localDateString(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

// ---------------------------------------------------------------- Ansagen und Meldungen

let announceTimer = null;
export function announce(text) {
  const live = document.getElementById('live');
  if (!live || !text) return;
  live.textContent = '';
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => { live.textContent = text; }, 60);
}

const TOAST_ICON = {success: 'check', error: 'alert', warn: 'alert', info: 'info'};

// Meldungen (R13, DP-21): unten Mitte, höchstens eine sichtbar – weitere stehen als Zähler „+n“ an der sichtbaren Meldung –
// und nie über einer Aktionsleiste: Die Meldung rückt über die höchste am unteren Rand haftende Leiste.
function liftToasts() {
  const region = document.getElementById('toasts');
  if (!region || region.closest('dialog')) return;
  let lift = 0;
  // Jede sichtbare Leiste mit data-actionbar am unteren Rand zählt – auch als eigene Rasterzeile ohne sticky/fixed (Übergabe A, .ap-bar).
  for (const bar of document.querySelectorAll('.step-bar, .gx-actionbar, [data-actionbar], .demo-guide.is-open')) {
    const cs = getComputedStyle(bar);
    if (cs.position !== 'sticky' && cs.position !== 'fixed' && !bar.hasAttribute('data-actionbar')) continue;
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = bar.getBoundingClientRect();
    if (r.height && r.bottom >= window.innerHeight - 2 && r.top < window.innerHeight && r.width > window.innerWidth * 0.3) lift = Math.max(lift, window.innerHeight - r.top);
  }
  region.style.setProperty('--toast-lift', `${Math.round(lift)}px`);
}
function syncToasts() {
  const region = document.getElementById('toasts');
  if (!region) return;
  const all = [...region.children];
  all.forEach((el, i) => {
    const more = el.querySelector('.toast-more');
    const hiddenCount = i === all.length - 1 ? all.length - 1 : 0;
    if (more) { more.hidden = hiddenCount === 0; more.textContent = hiddenCount ? `+${hiddenCount}` : ''; more.setAttribute('aria-label', hiddenCount ? `${hiddenCount} weitere ${hiddenCount === 1 ? 'Meldung' : 'Meldungen'} – diese schließen und die nächste zeigen` : ''); }
  });
  liftToasts();
}
if (typeof document !== 'undefined') {
  document.addEventListener('gx:render', liftToasts);
  window.addEventListener('resize', liftToasts);
}

export function toast({tone = 'info', title = '', message = '', action = null, duration} = {}) {
  const region = document.getElementById('toasts');
  if (!region) return () => {};
  let timer = null;
  const dismiss = () => {
    clearTimeout(timer);
    el.remove();
    syncToasts();
  };
  const el = h('div', {class: `toast toast-${tone}`, role: tone === 'error' ? 'alert' : 'status'},
    h('span', {class: 'toast-icon'}, icon(TOAST_ICON[tone] || 'info', {size: 18})),
    h('div', {class: 'toast-text'},
      title && h('strong', null, title),
      message && h('p', null, message)),
    action && h('button', {type: 'button', class: 'btn btn-sm btn-quiet', onclick: () => { dismiss(); action.onClick(); }}, action.label),
    h('button', {type: 'button', class: 'toast-more', hidden: true, onclick: dismiss}),
    h('button', {type: 'button', class: 'icon-btn icon-btn-sm', 'aria-label': 'Meldung schließen', onclick: dismiss}, icon('x', {size: 16})));
  // Ein modaler Dialog macht den Rest der Seite inaktiv; Meldungen wandern deshalb in den obersten Dialog – dort im Fluss
  // direkt unter dem Kopf, damit sie keine Schaltflächen des Dialogs verdecken (MFA-Review R10).
  const openDialogs = document.querySelectorAll('dialog[open]');
  const top = openDialogs.length ? openDialogs[openDialogs.length - 1] : null;
  const frame = top ? top.querySelector(':scope > .dialog-frame') : null;
  if (frame) {
    const head = frame.querySelector(':scope > .dialog-head');
    if (region.parentElement !== frame || region.previousElementSibling !== head) frame.insertBefore(region, head ? head.nextSibling : frame.firstChild);
  } else {
    const host = top || document.body;
    if (region.parentElement !== host) host.append(region);
  }
  region.append(el);
  while (region.children.length > 4) region.firstElementChild.remove();
  const ms = duration !== undefined ? duration : tone === 'error' ? 0 : action ? 10000 : 5200;
  const arm = () => { if (ms) timer = setTimeout(dismiss, ms); };
  el.addEventListener('mouseenter', () => clearTimeout(timer));
  el.addEventListener('focusin', () => clearTimeout(timer));
  el.addEventListener('mouseleave', arm);
  arm();
  syncToasts();
  return dismiss;
}

// ---------------------------------------------------------------- Darstellung hell/dunkel

// 'system' folgt dem Betriebssystem; 'light' und 'dunkel' übersteuern über <html data-theme>. Gemerkt je Browser (gzj-theme).
const THEME_KEY = 'gzj-theme';
export function getTheme() {
  try { const value = localStorage.getItem(THEME_KEY); return value === 'light' || value === 'dark' ? value : 'system'; } catch { return 'system'; }
}
export function setTheme(mode) {
  const value = mode === 'light' || mode === 'dark' ? mode : 'system';
  try { if (value === 'system') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, value); } catch { /* optional */ }
  if (value === 'system') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', value);
  return value;
}
export const isDark = () => (getTheme() === 'system' ? typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches : getTheme() === 'dark');

// ---------------------------------------------------------------- Dialoge

function restoreFocus(opener, focusKey) {
  if (opener && document.contains(opener) && !opener.disabled) { opener.focus(); return; }
  if (focusKey) {
    const again = document.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`);
    if (again) { again.focus(); return; }
  }
  const main = document.getElementById('main');
  if (main) main.focus();
}

// Offene Dialoge mit ungespeicherten Eingaben (RB1-22): app.mjs fragt hasDirtyDialog() vor dem Neuladen der Seite ab.
const dialogsOpen = new Set();
export const hasDirtyDialog = () => [...dialogsOpen].some((d) => d.el.open && d.dirty);

// Öffnet einen modalen Dialog. Escape schließt nur unverbindliche Dialoge (dismissible).
// Eine Dialogfamilie (RJ1-09/10): Kopf (Titel, darunter optional eine Zeile „lead“), Inhalt einspaltig in einem Schriftmaßstab
// (--t-ui; style.css setzt die Leserolle im Dialog darauf), eine Fußzeile (weiß, Linie oben, Hauptaktion rechts).
// size: 'sm' 480 px (Rückfrage) · 'md' 640 px (Formular) · 'lg' 880 px (Altbestand, zweispaltig).
// lead: ein Satz unter dem Titel („Bisher: Fr 04.12. 10:15 · Verlaufskontrolle“) – Text oder Knoten; dialog.setLead(…) ändert ihn.
// summary: Zeile „Das wird gespeichert“ über den Knöpfen. track: false schaltet die Warnung vor dem Neuladen ab (reine Rückfragen).
export function openDialog({title, eyebrow = '', body = null, footer = null, size = 'md', dismissible = true, onClosed = null, summary = null, lead = null, track = true} = {}) {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const focusKey = opener && opener.dataset ? opener.dataset.fk : null;
  const titleId = uid('dialog-title');
  let busy = false;
  let focusBeforeBusy = null;
  let result = null;
  let resolveClosed;
  const closed = new Promise((resolve) => { resolveClosed = resolve; });

  const errorBox = h('div', {class: 'dialog-error', role: 'alert', hidden: true});
  const bodyEl = h('div', {class: 'dialog-body'});
  const footEl = h('footer', {class: 'dialog-foot'});
  const summaryEl = h('p', {class: 'dialog-summary', hidden: true, dataset: {fk: 'dialog-summary'}});
  const closeBtn = h('button', {type: 'button', class: 'icon-btn', 'aria-label': 'Dialog schließen', onclick: () => api.close(null)}, icon('x'));
  const titleEl = h('h2', {id: titleId}, title);
  const leadEl = h('p', {class: 'dialog-lead', hidden: true, dataset: {fk: 'dialog-lead'}});
  const el = h('dialog', {class: `dialog dialog-${size}`, 'aria-labelledby': titleId},
    h('div', {class: 'dialog-frame'},
      h('header', {class: 'dialog-head'},
        h('div', {class: 'dialog-heading'}, eyebrow && h('p', {class: 'eyebrow'}, eyebrow), titleEl, leadEl),
        closeBtn),
      errorBox, bodyEl, summaryEl, footEl));
  let dirty = false;
  let bodySet = false;

  const api = {
    el,
    closed,
    get busy() { return busy; },
    // „geändert“: Eine Eingabe oder Auswahl im Inhalt wurde seit dem Öffnen bzw. seit markClean() gemacht.
    get dirty() { return track && dirty; },
    markClean() { dirty = false; },
    markDirty() { dirty = true; },
    setTitle(text) { titleEl.textContent = text; },
    setLead(...nodes) { clear(leadEl); appendChildren(leadEl, nodes); leadEl.hidden = leadEl.childNodes.length === 0; },
    setBody(...nodes) {
      clear(bodyEl); appendChildren(bodyEl, nodes);
      // Schrittwechsel im selben Dialog (Folgetermin Schritt 1 → 2): der neue Inhalt blendet ruhig ein.
      if (bodySet && el.open) { bodyEl.classList.remove('is-step'); void bodyEl.offsetWidth; bodyEl.classList.add('is-step'); }
      bodySet = true;
    },
    setFooter(...nodes) { clear(footEl); appendChildren(footEl, nodes); footEl.hidden = footEl.childNodes.length === 0; },
    setSummary(...nodes) { clear(summaryEl); appendChildren(summaryEl, nodes); summaryEl.hidden = summaryEl.childNodes.length === 0; },
    setBusy(flag) {
      const next = Boolean(flag);
      if (next === busy) return;
      busy = next;
      if (busy) focusBeforeBusy = el.contains(document.activeElement) ? document.activeElement : null;
      el.setAttribute('aria-busy', busy ? 'true' : 'false');
      el.classList.toggle('is-busy', busy);
      for (const control of el.querySelectorAll('button, input, select, textarea')) {
        if (busy) {
          if (!control.disabled) { control.disabled = true; control.dataset.busyLocked = '1'; }
        } else if (control.dataset.busyLocked) {
          control.disabled = false;
          delete control.dataset.busyLocked;
        }
      }
      if (!busy && el.open) {
        if (focusBeforeBusy && el.contains(focusBeforeBusy) && !focusBeforeBusy.disabled) focusBeforeBusy.focus();
        else api.focusInitial();
        focusBeforeBusy = null;
      }
    },
    setError(content) {
      clear(errorBox);
      if (!content) { errorBox.hidden = true; return; }
      errorBox.hidden = false;
      errorBox.append(h('span', {class: 'dialog-error-icon'}, icon('alert', {size: 18})),
        content instanceof Node ? content : h('p', null, String(content)));
    },
    close(value) {
      if (busy) return;
      result = value === undefined ? null : value;
      if (el.open) el.close();
    },
    // Fokus sinnvoll in den Dialog führen: markiertes Element, erstes Feld, sonst sichere Schaltfläche.
    focusInitial() {
      const target = el.querySelector('[autofocus]:not([disabled])')
        || bodyEl.querySelector('input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])')
        || footEl.querySelector('button.btn-primary:not([disabled])')
        || footEl.querySelector('button:not([disabled])')
        || closeBtn;
      target.focus();
    },
  };

  api.setBody(body);
  api.setFooter(footer);
  api.setSummary(summary);
  api.setLead(lead);
  const touch = (event) => { if (event.isTrusted !== false || event.type !== 'click') dirty = true; };
  bodyEl.addEventListener('input', touch);
  bodyEl.addEventListener('change', touch);
  // Auswahl-Chips und Umschalter sind Knöpfe: Ein Klick auf eine Auswahl zählt als Eingabe.
  bodyEl.addEventListener('click', (event) => { if (event.target instanceof Element && event.target.closest('[role="radio"], [role="checkbox"], [role="switch"], [aria-pressed]')) dirty = true; });
  dialogsOpen.add(api);

  el.addEventListener('cancel', (event) => {
    event.preventDefault();
    if (dismissible && !busy) api.close(null);
  });
  let downOnBackdrop = false;
  el.addEventListener('mousedown', (event) => { downOnBackdrop = event.target === el; });
  el.addEventListener('click', (event) => {
    if (event.target === el && downOnBackdrop && dismissible && !busy) api.close(null);
  });
  el.addEventListener('close', () => {
    const region = document.getElementById('toasts');
    if (region && el.contains(region)) document.body.append(region);
    el.remove();
    dialogsOpen.delete(api);
    if (onClosed) { try { onClosed(result); } catch (error) { console.error(error); } }
    restoreFocus(opener, focusKey);
    resolveClosed(result);
  });

  document.body.append(el);
  el.showModal();
  api.focusInitial();
  return api;
}

export function confirmDialog({title, eyebrow = '', body, confirmLabel = 'Bestätigen', cancelLabel = 'Abbrechen', tone = 'primary', dismissible = true} = {}) {
  const dialog = openDialog({title, eyebrow, size: 'sm', dismissible, track: false, body: typeof body === 'string' ? h('p', null, body) : body});
  dialog.setFooter(
    h('button', {type: 'button', class: 'btn btn-secondary', onclick: () => dialog.close(false)}, cancelLabel),
    h('button', {type: 'button', class: `btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`, onclick: () => dialog.close(true)}, confirmLabel));
  dialog.focusInitial();
  return dialog.closed.then((value) => value === true);
}

// ---------------------------------------------------------------- Quelle ↔ Aussage

// Elemente mit data-ref-to="a b" heben beim Zeigen/Fokussieren Elemente mit data-ref-id hervor.
export function bindCitations(root) {
  const set = (target, on) => {
    const holder = target.closest('[data-ref-to]');
    if (!holder || !root.contains(holder)) return;
    const ids = holder.dataset.refTo.split(' ').filter(Boolean);
    for (const el of root.querySelectorAll('[data-ref-id]')) {
      if (ids.includes(el.dataset.refId)) el.classList.toggle('is-cited', on);
    }
  };
  root.addEventListener('pointerover', (event) => set(event.target, true));
  root.addEventListener('pointerout', (event) => set(event.target, false));
  root.addEventListener('focusin', (event) => set(event.target, true));
  root.addEventListener('focusout', (event) => set(event.target, false));
}
