// Digitaler Begleiter der Terminvorbereitung (Runde 7; Runde 12: Zeichen statt Figur, Text ohne Sprechblase), optionale Sprachausgabe.
// Der Begleiter ist ausdrücklich als Software gekennzeichnet. Er gibt Orientierung, stellt keine eigenen Fragen und bewertet nichts.
// Sprachausgabe: nur Stimmen, die der Browser als lokal meldet (SpeechSynthesisVoice.localService), nur Deutsch, nur feste
// Fragetexte der Seite (keine Patientenangaben). Ohne lokale deutsche Stimme bleibt die Ausgabe aus und das wird gesagt.
// Spracheingabe gibt es nicht: Browser-Spracherkennung überträgt Audio an einen externen Dienst (keine Freigabe).
import {h} from './kit.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, ...children) => {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  for (const c of children) node.append(c);
  return node;
};
const PREF_KEY = 'gzj-prep-ui';
// UI-Vorlieben nur für dieses Fenster (sessionStorage): Modus, Vorlesen, Begleiter. Keine Patientenangaben.
export function loadPrefs() {
  try { return {mode: 'dialog', voice: false, companion: true, ...JSON.parse(window.sessionStorage.getItem(PREF_KEY) || '{}')}; } catch { return {mode: 'dialog', voice: false, companion: true}; }
}
export function savePrefs(prefs) {
  try { window.sessionStorage.setItem(PREF_KEY, JSON.stringify({mode: prefs.mode, voice: prefs.voice, companion: prefs.companion})); } catch { /* ohne Speicher gelten die Vorgaben */ }
}

// Runde 12 (D12-9, docs/R12-DESIGN-RICHTUNG.md 3.5): Begleiterzeichen statt Gesicht – ein Kreis mit der Gelenklinie (zwei Striche, die sich in einem
// cyanfarbenen Punkt treffen). Kein Blinzeln, nichts läuft endlos; beim Vorlesen ist der Punkt größer (Zustand, keine Dauerschleife).
export function avatar({speaking = false, size = 40} = {}) {
  return el('svg', {viewBox: '0 0 40 40', width: String(size), height: String(size), class: `pc-avatar${speaking ? ' is-speaking' : ''}`, 'aria-hidden': 'true', focusable: 'false'},
    el('circle', {cx: '20', cy: '20', r: '20', class: 'pc-avatar-bg'}),
    el('path', {d: 'M10.5 27.5 L19 15 L29.5 22.5', class: 'pc-avatar-line'}),
    el('circle', {cx: '19', cy: '15', r: '4', class: 'pc-avatar-dot'}));
}
// Häkchen im Kreis für den Abschluss (64 px, zeichnet sich einmal; bei reduzierter Bewegung steht es sofort).
export function checkMark() {
  return el('svg', {viewBox: '0 0 64 64', width: '64', height: '64', class: 'pc-check', 'aria-hidden': 'true', focusable: 'false'},
    el('circle', {cx: '32', cy: '32', r: '29', class: 'pc-check-ring'}),
    el('path', {d: 'M20 33 L28.5 41.5 L44.5 24.5', class: 'pc-check-tick', pathLength: '1'}));
}
export const COMPANION_LABEL = 'Digitaler Assistent';
export const COMPANION_NOTE = 'Software, kein Mensch';

// Kennzeichen des Begleiters (einmal je Bildschirm): Zeichen + „Digitaler Assistent · Software“. full: mit „kein Mensch“ sichtbar (Einstieg, Abschluss).
// R12 Prüfschleife 1 (RD1-30): das Kennzeichen bricht nie zufällig um – kurz ist es einzeilig; in der vollen Fassung (Einstieg) steht „Software, kein Mensch“
// als gewollte zweite Zeile neben dem Zeichen.
export function idLine({speaking = false, full = false} = {}) {
  return h('p', {class: `pc-id${full ? ' pc-id--full' : ''}`, 'data-fk': 'pc-id'}, avatar({speaking}),
    full ? h('span', {class: 'pc-name-stack'}, h('span', {class: 'pc-name'}, COMPANION_LABEL), h('span', {class: 'pc-name-note'}, COMPANION_NOTE))
      : h('span', {class: 'pc-name'}, `${COMPANION_LABEL} · Software`, h('span', {class: 'sr-only'}, ', kein Mensch')));
}
// Was der Begleiter sagt: ein Hauptsatz (Frage oder Zusage) und höchstens ein kurzer Zusatz – als Text auf dem Grund, ohne Sprechblase.
// show: Begleiter eingeblendet; plainId: das Kennzeichen steht schon an anderer Stelle des Bildschirms (im Gespräch über der Überschrift).
// heading: die Frage ist die Hauptüberschrift des Bildschirms (h1, RD1-15); fullId: Kennzeichen mit „kein Mensch“ (nur am Einstieg).
export function bubble({text, sub = null, show = true, speaking = false, fk = 'pc-bubble', plainId = false, heading = false, fullId = false}) {
  const tag = heading ? 'h1' : 'p';
  if (!show) return h('div', {class: 'pc-plain', 'data-fk': fk}, h(tag, {class: 'pc-text'}, text), sub ? h('p', {class: 'pc-sub'}, sub) : null);
  return h('div', {class: `pc-wrap${plainId ? ' is-compact' : ''}`, 'data-fk': fk},
    plainId ? null : idLine({speaking, full: fullId}),
    h(tag, {class: 'pc-text'}, text), sub ? h('p', {class: 'pc-sub'}, sub) : null);
}

// ---------------------------------------------------------------- Sprachausgabe (lokal)

const synth = typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
let voice = null;
let voiceChecked = false;
function pickVoice() {
  if (!synth) return null;
  const list = synth.getVoices() || [];
  voiceChecked = list.length > 0;
  voice = list.find(v => v.localService && /^de(-|_|$)/i.test(v.lang)) ?? null;
  return voice;
}
if (synth) { pickVoice(); try { synth.addEventListener('voiceschanged', pickVoice); } catch { /* ältere Browser */ } }
// Zustand für die Oberfläche: available (lokale deutsche Stimme), reason (warum nicht).
export function speechInfo() {
  if (!synth) return {available: false, reason: 'Dieser Browser kann nicht vorlesen.'};
  if (!voice) pickVoice();
  if (voice) return {available: true, reason: null, voiceName: voice.name};
  return {available: false, reason: voiceChecked ? 'Auf diesem Gerät ist keine lokale deutsche Stimme vorhanden. Vorlesen über einen Onlinedienst ist in dieser Demo nicht freigegeben.' : 'Stimmen werden noch geladen …'};
}
let onState = () => {};
export function onSpeaking(fn) { onState = fn; }
export function speak(text) {
  stop();
  if (!synth || !voice || !text) return false;
  const u = new SpeechSynthesisUtterance(String(text).slice(0, 400));
  u.voice = voice;
  u.lang = voice.lang;
  u.rate = 0.95;
  u.onstart = () => onState(true);
  u.onend = u.onerror = () => onState(false);
  synth.speak(u);
  return true;
}
export function stop() { if (synth) { try { synth.cancel(); } catch { /* nichts */ } } onState(false); }
