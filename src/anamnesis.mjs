// Terminvorbereitung (Runde 7): Zusammenfassung für den Patienten (Alltagssprache, zum Bestätigen) und kompakte ärztliche
// Voranamnese. Geteiltes Modul ohne node:-Importe und ohne DOM (ausgeliefert unter /src/anamnesis.mjs).
//
// Grundsätze: Jede Zeile trägt ihre Herkunft (basis: patient | lokal | ki | arzt) und den Schlüssel der Originalantwort
// (key, siehe src/prep-paths.mjs). Patientenangaben werden nie umgedeutet: „weiß ich nicht“, „übersprungen“, „nicht erfragt“
// und „ausdrücklich verneint“ bleiben getrennt. Keine Diagnose, keine Wahrscheinlichkeit, keine Entwarnung.
import {ACTIVITIES, ACTIVITY_STATUSES, ANSWER_STATE_LABELS, answerStateOf, CHILD_LABELS, D_ARZT_PLACES, fieldValue, neuroRecheckTriggers, injuredLocationIds, injuryLocationUnclear, isTodayFlag, isUnknown, limbOfLocation, limbOfRegion, LOCATION_DETAIL_FIELDS, PATTERN_BY_REGION, PATTERN_FIELDS, PORTAL_FIELDS, radiationReachLabel, regionOfDetailLocation, structureText, urgentSignInfo} from './portal.mjs';
import {areaByKey, locationLabel, mainLocation, PRECISION_LABELS, ZONES, zoneById} from './bodymap.mjs';
import {a2Location, caseKey, impairedActivities, isChild, PREP_KIND as PREP_KIND_AN, locationKey, RULES, locationState, locationValue, orderedLocations, parseKey, prepPlan, stateOfKey, valueOfKey} from './prep-paths.mjs';
import {practiceRuleHits, PRACTICE_RULE_LABEL, sideOfLocation} from './practice-rules.mjs';
import {opSection} from './op-hints.mjs';
import {ageOf as ageOfIntake, CRITERION_STATE_LABELS as D_STATE_LABELS, evaluate as kbEvaluate, hypotheses as kbHypotheses} from './decision-aid.mjs';
import {KNOWLEDGE_BASE} from './knowledge.mjs';

export const BASIS_LABELS = Object.freeze({patient: 'Patientenangabe', lokal: 'Zusammenfassung (lokal, regelbasiert)', ki: 'KI-Zusammenfassung (ungeprüft)', arzt: 'Ärztlich bestätigt bzw. notiert'});
export const STATE_TEXT = Object.freeze({...ANSWER_STATE_LABELS, uebersprungen: 'übersprungen', nicht_erfragt: 'nicht erfragt', nicht_beantwortet: 'nicht beantwortet'});
// Arztansicht (Runde 8, P16): „weiß ich nicht“ und „schwer zu beschreiben“ (Altwert) heißen beide „unsicher“; Überspringen bleibt eigen.
export const DOCTOR_STATE_TEXT = Object.freeze({...STATE_TEXT, unbekannt: 'unsicher (weiß nicht / schwer zu sagen)', schwer_zu_beschreiben: 'unsicher (weiß nicht / schwer zu sagen)'});
const OPEN = ['unbekannt', 'schwer_zu_beschreiben', 'wechselnd', 'trifft_nicht_zu', 'uebersprungen', 'nicht_beantwortet', 'nicht_erfragt'];

const lower = text => String(text ?? '').replace(/^\p{Lu}(?!\p{Lu})/u, c => c.toLowerCase());
const optionLabel = (field, value) => (field === 'concern.activities' ? ACTIVITIES.find(a => a.value === value)?.label : PORTAL_FIELDS[field]?.options?.find(o => o.value === value)?.label) ?? String(value);
// Review M8-19 / Praxisreview A8-15: Praxisregeln nach Handlungsdringlichkeit (Infekt/neurologisch → frische Verletzung → offene Warnzeichen
// → spezifische Ursache → Vorsicht vor Injektion); Hervorhebung einheitlich nach Schwere (Infekt, neurologisch, frische Verletzung, Warnzeichen offen).
// Runde 10: PR13 (Zeichen am Hals-/Nackenmark, heute sichten) neben PR12 (neurologisch); PR14 (Entzündungshemmer mit Risiko, vor Medikation klären)
// neben PR8 (Vorsicht vor Injektion).
// R10-Review F3-9: PR16 (Kind schont den Arm) als dringliche Regel nach PR13.
export const RULE_ORDER = Object.freeze(['PR5', 'PR4', 'PR3', 'PR12', 'PR13', 'PR16', 'PR1', 'PR2', 'PR6', 'PR11', 'PR7', 'PR10', 'PR9', 'PR14', 'PR8']);
const URGENT_RULES = ['PR3', 'PR4', 'PR5', 'PR6', 'PR11', 'PR12', 'PR13', 'PR16'];
// Praxisreview A8-5: Warnzeichen in ärztlicher Kurzform (lokal formuliert; der Patientenwortlaut steht im Protokoll).
export const DOCTOR_SIGN_SHORT = Object.freeze({
  atemnot_brust: 'Atemnot bzw. Brustschmerz/-druck', blase_darm: 'neue Blasen-/Darmstörung oder Taubheit Gesäß/Intimbereich',
  taubheit_laehmung: 'akute Schwäche/Lähmung einer Extremität bzw. Taubheit beider Beine', durchblutung: 'Finger/Zehen blass, kalt, taub (Durchblutung)',
  druck_nach_verletzung: 'zunehmender Ruheschmerz mit praller Haut nach Verletzung/unter Gips', fehlstellung_offen: 'Fehlstellung, Luxation oder offene Wunde nach Unfall',
  blutung: 'starke, anhaltende Blutung', bein_dick_warm: 'Bein/Wade einseitig dicker und warm', fieber: 'Fieber ≥ 38 °C/Schüttelfrost mit Gelenk-/Rückenbeschwerden',
  nach_eingriff_gelenk: 'Entzündungszeichen ≤ 6 Wochen nach Gelenkinjektion bzw. OP', verletzung_gelenk: 'frische Gelenkverletzung mit Erguss bzw. Bewegungs-/Belastungsunfähigkeit',
  starke_schmerzen: 'plötzlich sehr starke, andersartige Schmerzen, therapierefraktär', kind_belastet_nicht: 'Kind: plötzliche Belastungsverweigerung (seit heute/gestern)',
  kind_hinken_fieber: 'Kind: Hinken bzw. Schonhaltung mit Fieber oder Krankheitsgefühl', nach_operation: 'Wade/Bein nach OP (Altwert vor Runde 8)', sturz_unfall_heute: 'Sturz/Unfall heute (Altwert vor Runde 8)'});
export const doctorSignText = values => (values ?? []).filter(x => x !== 'keine').map(x => DOCTOR_SIGN_SHORT[x] ?? urgentSignInfo(x).label).join('; ');
const short = field => PORTAL_FIELDS[field]?.short ?? field;

// ---------------------------------------------------------------- Werte als Text

// Text eines Werts. ctx.location für die Stärke (Bezug liegt an derselben Stelle).
export function valueText(field, value, {location = null, intake = null} = {}) {
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) return null;
  if (field === 'concern.injuryLocations') return value.map(id => locationLabel((intake?.concern?.locations ?? []).find(l => l.id === id)) ?? id).join(', ');
  if (['concern.urgentSigns', 'prep.textWarningRecheck', 'prep.neuroRecheck', 'prep.legRecheck'].includes(field) && Array.isArray(value) && !(value.length === 1 && value[0] === 'keine')) return value.map(v => urgentSignInfo(v).label).join(', ');
  if (field === 'concern.locations') return typeof value === 'string' ? value : value.map(l => `${locationLabel(l) ?? 'Stelle'}${l.main && value.length > 1 ? ' (Hauptbeschwerde)' : ''}`).join('; ');
  if (field === 'concern.activities') return value.map(a => `${optionLabel(field, a.activity)}: ${lower(ACTIVITY_STATUSES.find(x => x.value === a.status)?.label)}`).join('; ');
  if (field === 'concern.intensity') {
    const ref = locationValue(location, 'concern.intensityRef');
    const act = locationValue(location, 'concern.intensityActivity');
    return `${value} von 10${ref ? ` (${lower(optionLabel('concern.intensityRef', ref))}${act ? `: ${act}` : ''})` : ' (Bezug nicht angegeben)'}`;
  }
  if (field === 'concern.urgentSigns' && value.length === 1 && value[0] === 'keine') return 'keines davon';
  if (Array.isArray(value)) return value.map(v => optionLabel(field, v)).join(', ');
  if (typeof value === 'object' && value?.state) return value.state === 'bekannt' ? `ja${value.text ? ` („${value.text}“)` : ''}` : value.state === 'keine' ? 'nein' : 'weiß ich nicht';
  if (PORTAL_FIELDS[field]?.type === 'text') return `„${value}“`;
  return optionLabel(field, value);
}
// Text eines Plan-Schlüssels mit Zustand (Antwort oder Zustandswort).
export function keyText(intake, key, {skipped = null, labels = STATE_TEXT} = {}) {
  const p = parseKey(key);
  if (!p) return null;
  const state = (skipped ?? new Set(intake?.prep?.skipped ?? [])).has(key) && stateOfKey(intake, key) === 'nicht_beantwortet' ? 'uebersprungen' : stateOfKey(intake, key);
  if (['beantwortet', 'verneint', 'nicht_beobachtet'].includes(state)) {
    const location = p.locationId ? (intake?.concern?.locations ?? []).find(l => l.id === p.locationId) : null;
    return {state, text: valueText(p.field, valueOfKey(intake, key), {location, intake}) ?? labels[state]};
  }
  return {state, text: labels[state] ?? state};
}

// ---------------------------------------------------------------- Hauptbeschwerde → Vorgangsfelder

// Spiegelt die Angaben der Hauptbeschwerde in die Vorgangsfelder (für Hinweise, Entscheidungshilfe, Akte). Quelle bleibt die Stelle.
// Mutiert intake.concern; ohne Hauptbeschwerde werden die gespiegelten Felder geleert.
export function projectMain(intake) {
  const c = intake.concern;
  const main = mainLocation(c.locations);
  c.unknown = (c.unknown ?? []).filter(f => !LOCATION_DETAIL_FIELDS.includes(f));
  c.answerStates = {...(c.answerStates ?? {})};
  for (const field of LOCATION_DETAIL_FIELDS) {
    delete c.answerStates[field];
    const state = main?.detailStates?.[field] ?? null;
    if (state === 'unbekannt') { c.unknown.push(field); c[field.split('.')[1]] = null; continue; }
    if (state) { c.answerStates[field] = state; c[field.split('.')[1]] = null; continue; }
    const value = main?.details?.[field];
    c[field.split('.')[1]] = value === undefined ? null : structuredClone(value);
  }
  c.mirroredFrom = main?.id ?? null;
  return intake;
}

// Vorgang aus Sicht einer Stelle (für die Entscheidungshilfe je Stelle): diese Stelle wird Hauptbeschwerde, ihre Angaben gelten.
export function intakeForLocation(intake, locationId) {
  const copy = structuredClone(intake);
  const list = copy.concern?.locations ?? [];
  if (!list.some(l => l.id === locationId)) return null;
  copy.concern.locations = list.map(l => ({...l, main: l.id === locationId}));
  projectMain(copy);
  const zone = zoneById(copy.concern.locations.find(l => l.id === locationId)?.zoneId);
  if (zone) { copy.concern.region = zone.region; copy.concern.side = zone.side ?? null; }
  // Runde 8 (O2, F4): Unfall nur an den verletzten Stellen; an jeder anderen Stelle gilt „kein Unfall“ (keine Trauma-Hypothesen dort).
  // Review M8-3: Ist die verletzte Stelle offen bzw. „weiß ich nicht“, gilt an jeder Stelle „unklar“ – nie eine Verneinung.
  if (copy.concern.injuryAny === 'ja' && injuryLocationUnclear(intake)) copy.identity.accident = 'unklar';
  else if (copy.concern.injuryAny === 'ja' && !injuredLocationIds(intake).includes(locationId)) {
    copy.identity.accident = 'nein';
    for (const f of ['accidentDate', 'accidentPlace', 'accidentEmployer']) copy.identity[f] = null;
  }
  return copy;
}

// ---------------------------------------------------------------- Widersprüche und Korrekturen

// R10-Review DR10-5: Bei angegebenem Unfall beschreibt eine im Freitext genannte andere Körperstelle oft den Hergang („mit dem Fuß
// hängen geblieben“). Ein Ortsabgleich gilt dann nur, wenn ein Satz mit dieser Körperstelle auch Schmerzen nennt („tut weh“, „Schmerzen im …“).
const PAIN_WORDS = /(schmerz|\bweh\b|tut\b|tun\b|zieht|sticht|brennt|kribbel|taub)/i;
function hergangOnly(intake) {
  const c = intake?.concern ?? {};
  const accident = c.injuryAny === 'ja' || ['ja', 'anderer'].includes(intake?.identity?.accident);
  if (!accident) return false;
  const marked = new Set([c.region, ...(c.locations ?? []).map(l => zoneById(l.zoneId)?.region)].filter(Boolean));
  const sentences = String(c.text ?? '').split(/(?<=[.!?;])\s+/);
  return !sentences.some(x => structureText(x).regions.some(r => !marked.has(r)) && PAIN_WORDS.test(x));
}
// Hinweise auf Widersprüche, ohne Umdeutung (zusätzlich zu den Portal-Hinweisen „widerspruch“).
export function contradictionsOf(intake) {
  const out = [];
  for (const f of (intake?.flags ?? []).filter(x => x.code === 'widerspruch')) {
    if (f.source === 'concern.region' && hergangOnly(intake)) continue;
    out.push({text: f.text, key: f.source === 'concern.locations' ? caseKey('concern.locations') : caseKey(f.source), basis: 'lokal'});
  }
  const limitation = intake?.concern?.mainLimitation;
  if (limitation && limitation !== 'andere') {
    const fine = orderedLocations(intake).filter(l => (locationValue(l, 'concern.activities') ?? []).some(a => a.activity === limitation && a.status === 'geht_wie_frueher'));
    if (fine.length && !impairedActivities(intake).some(a => a.activity === limitation)) out.push({text: `Wichtigste Einschränkung „${optionLabel('concern.activities', limitation)}“, im Alltag aber „geht wie vor den Beschwerden“ angegeben`, key: caseKey('concern.mainLimitation'), basis: 'lokal'});
  }
  // Freitext nennt Schwellung, Beobachtung „nichts davon bemerkt“ (nur Hinweis, keine Umdeutung).
  const text = String(intake?.concern?.text ?? '');
  const sentences = text.split(/(?<=[.!?])\s+/);
  const saysSwelling = sentences.some(x => /(geschwollen|schwellung|dick)/i.test(x) && !/(nicht|kein)\w*\s+(\w+\s+)?(geschwollen|schwellung|dick)/i.test(x));
  for (const l of orderedLocations(intake)) {
    if (saysSwelling && locationState(l, 'concern.observations') === 'nicht_beobachtet') out.push({text: `Eigene Worte nennen eine Schwellung, bei „${locationLabel(l)}“ ist „nichts davon bemerkt“ gewählt`, key: locationKey(l.id, 'concern.observations'), basis: 'lokal'});
  }
  // Zwei Stellen mit derselben Zone (doppelt erfasst?).
  const seen = new Map();
  for (const l of orderedLocations(intake)) if (l.zoneId) { if (seen.has(l.zoneId)) out.push({text: `Dieselbe Stelle zweimal markiert (${zoneById(l.zoneId)?.label})`, key: caseKey('concern.locations'), basis: 'lokal'}); seen.set(l.zoneId, l.id); }
  return out;
}
// Selbstkorrekturen aus dem Antwortprotokoll: Felder, die nach einer ersten Antwort geändert wurden (Reihenfolge erhalten).
export function correctionsOf(intake) {
  const byKey = new Map();
  for (const entry of intake?.prep?.answerLog ?? []) {
    if (!byKey.has(entry.key)) byKey.set(entry.key, []);
    byKey.get(entry.key).push(entry);
  }
  const out = [];
  for (const [key, entries] of byKey) {
    const changes = entries.filter(e => e.from !== undefined && e.from !== null && JSON.stringify(e.from) !== JSON.stringify(e.to));
    if (!changes.length) continue;
    const p = parseKey(key);
    const location = p?.locationId ? (intake?.concern?.locations ?? []).find(l => l.id === p.locationId) : null;
    const show = v => (v && typeof v === 'object' && v.state && !Array.isArray(v) && Object.keys(v).length === 1 ? STATE_TEXT[v.state] ?? v.state : valueText(p.field, v, {location}) ?? 'leer');
    out.push({key, label: `${short(p.field)}${location ? ` (${locationLabel(location)})` : ''}`, steps: [show(changes[0].from), ...changes.map(e => show(e.to))], at: changes.at(-1).at});
  }
  return out;
}

// ---------------------------------------------------------------- Versionen (Bestätigungen)

// Runde 8: Felder des Sicherheitsblocks, Unfall je Stelle, Händigkeit, Beruf/Sport, Kinder und R1b gehören zur Fassung.
const R8_CASE = ['concern.injuryAny', 'concern.injuryLocations', 'identity.accidentPlace', 'identity.accidentDate', 'identity.accidentEmployer', 'concern.bloodThinner', 'concern.bloodThinnerKind', 'concern.bloodThinnerName', 'concern.allergies', 'concern.allergyKinds', 'concern.pregnancy', 'concern.conditionKinds', 'identity.handedness', 'concern.workLoad', 'concern.occupation', 'concern.sport', 'prep.filledBy', 'prep.textWarningRecheck', 'prep.neuroRecheck', 'prep.legRecheck'];
// Runde 10: Erwartung an den Termin und Schmerzmittel (Vorgang). Bisherige Behandlung, Wirkung, letzte Spritze und Zeitband der Bilder liegen an der
// Hauptbeschwerde (LOCATION_DETAIL_FIELDS) und gehören damit schon zu Fassung, Vergleich und Protokoll.
export const R10_CASE = Object.freeze(['concern.visitWish', 'concern.painMeds', 'concern.painMedKind']);
const SNAPSHOT_CASE = ['concern.urgentSigns', 'concern.backSigns', 'concern.mainLimitation', 'concern.limitationText', 'concern.goal', 'concern.text', 'identity.accident', 'concern.priorExams', ...R8_CASE, ...R10_CASE];
// Ältere Fassungen (Runde 10, Zwischenstand) trugen Erwartung und Schmerzmittel getrennt unter snapshot.r10 als {Schlüssel: answerOf}.
const ANSWERED = ['beantwortet', 'verneint', 'nicht_beobachtet'];
const fromAnswer = a => (a === null || a === undefined ? {value: null, state: 'nicht_beantwortet'} : !Array.isArray(a) && typeof a === 'object' && a.state ? {value: null, state: a.state} : {value: structuredClone(a), state: 'beantwortet'});
const asAnswer = x => (!x ? null : ANSWERED.includes(x.state) ? x.value : x.state === 'nicht_beantwortet' ? null : {state: x.state});
const caseEntry = (snap, field) => snap?.case?.[field] ?? (snap?.r10 && caseKey(field) in snap.r10 ? {...fromAnswer(snap.r10[caseKey(field)]), legacy: true} : undefined);
export function snapshotOf(intake) {
  const states = {};
  for (const field of SNAPSHOT_CASE) states[field] = {value: structuredClone(fieldValue(intake, field) ?? null), state: answerStateOf(intake, field)};
  return {case: states, locations: structuredClone(intake?.concern?.locations ?? [])};
}
// Unterschiede zwischen zwei Ständen (für „Aktualisiert durch den Patienten“): Liste {key, label, before, after}.
export function diffSnapshots(before, after) {
  if (!before || !after) return [];
  const out = [];
  for (const field of SNAPSHOT_CASE) {
    const a = caseEntry(before, field);
    const b = caseEntry(after, field);
    if ((a?.legacy || b?.legacy) && JSON.stringify(asAnswer(a)) === JSON.stringify(asAnswer(b))) continue;
    if (JSON.stringify(a ?? null) === JSON.stringify(b ?? null) || (a === undefined && b?.state === 'nicht_beantwortet') || (b === undefined && a?.state === 'nicht_beantwortet')) continue;
    // Abgeleitet aus „Unfall je Stelle“ (O2): nicht doppelt als Änderung zeigen.
    if (field === 'identity.accident' && (after.case?.['concern.injuryAny'] || before.case?.['concern.injuryAny'])) continue;
    const t = x => (!x ? 'leer' : ['beantwortet', 'verneint', 'nicht_beobachtet'].includes(x.state) ? valueText(field, x.value) ?? 'leer' : STATE_TEXT[x.state]);
    out.push({key: caseKey(field), label: short(field), before: t(a), after: t(b)});
  }
  const ids = [...new Set([...before.locations.map(l => l.id), ...after.locations.map(l => l.id)])];
  for (const id of ids) {
    const a = before.locations.find(l => l.id === id);
    const b = after.locations.find(l => l.id === id);
    if (!a || !b) { out.push({key: caseKey('concern.locations'), label: 'Beschwerdestelle', before: a ? locationLabel(a) : 'nicht vorhanden', after: b ? locationLabel(b) : 'entfernt'}); continue; }
    if (a.zoneId !== b.zoneId || a.main !== b.main || JSON.stringify(a.radiatesTo ?? []) !== JSON.stringify(b.radiatesTo ?? [])) out.push({key: caseKey('concern.locations'), label: `Stelle ${locationLabel(b)}`, before: `${locationLabel(a)}${a.main ? ' (Hauptbeschwerde)' : ''}`, after: `${locationLabel(b)}${b.main ? ' (Hauptbeschwerde)' : ''}`});
    for (const field of LOCATION_DETAIL_FIELDS) {
      const sa = locationState(a, field);
      const sb = locationState(b, field);
      const va = JSON.stringify(locationValue(a, field));
      const vb = JSON.stringify(locationValue(b, field));
      if (sa === sb && va === vb) continue;
      const t = (l, s) => (['beantwortet', 'verneint', 'nicht_beobachtet'].includes(s) ? valueText(field, locationValue(l, field), {location: l}) : STATE_TEXT[s]);
      out.push({key: locationKey(id, field), label: `${short(field)} (${locationLabel(b)})`, before: t(a, sa), after: t(b, sb)});
    }
  }
  return out;
}

// ---------------------------------------------------------------- Patient: Zusammenfassung zum Bestätigen

// Abschnitte {key, title, lines:[{text, key, editKey}]} in Alltagssprache, Hauptbeschwerde zuerst. Nur Gefragtes erscheint.
// Runde 8 (Patientenreview P12): kurze Sätze, z. B. „Schwerer: Treppensteigen · Geht nicht: Knien · Wie früher: Gehen“; Unfall an der Stelle.
const ACTIVITY_GROUPS = [['schwerer', 'Schwerer'], ['nicht_moeglich', 'Geht nicht'], ['geht_wie_frueher', 'Wie früher'], ['mache_ich_nicht', 'Mache ich sonst nicht'], ['unbekannt', 'Weiß ich nicht']];
export const activitySentence = list => ACTIVITY_GROUPS.map(([status, word]) => [word, (list ?? []).filter(a => a.status === status).map(a => optionLabel('concern.activities', a.activity))])
  .filter(([, names]) => names.length).map(([word, names]) => `${word}: ${names.join(', ')}`).join(' · ');
const upper = text => String(text ?? '').replace(/^\p{Ll}/u, c => c.toUpperCase());
// Patientenreview P8-14: kurze Sätze für verneinte Angaben je Stelle (statt „Bemerkt: Nichts davon bemerkt“).
const SHORT_NEGATIVE = Object.freeze({'concern.observations': 'Nichts Besonderes bemerkt', 'concern.childFunction': 'Nichts Besonderes aufgefallen', 'concern.siteSurgery': 'Nicht operiert, kein künstliches Gelenk oder Metall'});
const ARM_REGIONS_SUMMARY = ['Schulter', 'Ellenbogen', 'Hand/Handgelenk'];
export function patientSummary(intake) {
  const plan = prepPlan(intake);
  const asked = new Set(plan.items.map(x => x.key));
  const skipped = new Set(intake?.prep?.skipped ?? []);
  const t = key => keyText(intake, key, {skipped});
  const shown = key => asked.has(key) && !['nicht_beantwortet'].includes(t(key).state);
  const line = (label, key, {format = null} = {}) => {
    if (!asked.has(key)) return null;
    const x = t(key);
    if (!x || x.state === 'nicht_beantwortet' || (x.state === 'uebersprungen' && key === caseKey('concern.text'))) return null;
    const text = format && ['beantwortet', 'verneint', 'nicht_beobachtet'].includes(x.state) ? format(x.text) : x.text;
    // Patientenreview P8-14: einheitliche Großschreibung nach dem Doppelpunkt („Allergien: Nein“ wie „Blutverdünnung: Nein“).
    return {text: label ? `${label}: ${upper(text)}` : text, key, editKey: key, state: x.state};
  };
  const sections = [];
  const vorab = [line('Warnzeichen heute', caseKey('concern.urgentSigns')), line('Rückfrage zu Ihrem Text', caseKey('prep.textWarningRecheck')),
    line('Rückfrage zu Kribbeln, Taubheit oder Schwäche', caseKey('prep.neuroRecheck')), line('Rückfrage zum Bein', caseKey('prep.legRecheck')),
    intake?.prep?.filledBy && intake.prep.filledBy !== 'selbst' ? {text: `Ausgefüllt von: ${optionLabel('prep.filledBy', intake.prep.filledBy)}`, key: caseKey('prep.filledBy'), editKey: caseKey('prep.filledBy'), state: 'beantwortet'} : null].filter(Boolean);
  // Patientenreview P8-14: Schreibhand an der ersten Stelle an Schulter, Ellenbogen oder Hand (nicht unter den Warnzeichen).
  const handedness = line('Schreibhand', caseKey('identity.handedness'));
  const handAt = handedness ? (orderedLocations(intake).find(l => ARM_REGIONS_SUMMARY.includes(regionOfDetailLocation(l))) ?? orderedLocations(intake)[0] ?? null) : null;
  if (handedness && !handAt) vorab.push(handedness);
  sections.push({key: 'vorab', title: 'Wichtig vorab', lines: vorab});
  // Sicherheitsblock (O5) als eigener Abschnitt.
  const thinner = (() => {
    const base = line('Blutverdünnung', caseKey('concern.bloodThinner'));
    if (!base) return null;
    const kind = shown(caseKey('concern.bloodThinnerKind')) ? t(caseKey('concern.bloodThinnerKind')).text : null;
    const name = intake?.concern?.bloodThinnerName ? `„${intake.concern.bloodThinnerName}“` : null;
    return {...base, text: `${base.text}${[kind, name].filter(Boolean).length ? ` (${[kind, name].filter(Boolean).join(', ')})` : ''}`};
  })();
  const allergy = (() => {
    const base = line('Allergien', caseKey('concern.allergies'));
    if (!base) return null;
    const kinds = shown(caseKey('concern.allergyKinds')) ? t(caseKey('concern.allergyKinds')).text : null;
    return {...base, text: kinds ? `${base.text} – ${kinds}` : base.text};
  })();
  const safety = [thinner, allergy, line('Schwangerschaft möglich', caseKey('concern.pregnancy'))].filter(Boolean);
  if (safety.length) sections.push({key: 'sicherheit', title: 'Sicherheit', lines: safety});
  const injured = injuredLocationIds(intake);
  const ordered = orderedLocations(intake);
  const firstInjured = ordered.find(l => injured.includes(l.id)) ?? null;
  for (const l of ordered) {
    const main = l === mainLocation(intake?.concern?.locations);
    const where = [locationLabel(l) ?? 'Stelle'];
    if (l.precision && l.precision !== 'flaeche') where.push(PRECISION_LABELS[l.precision]);
    // Patientenreview P8-14: Die Überschrift nennt die Stelle schon; die erste Zeile sagt nur noch, wie genau markiert wurde.
    const lines = [{text: where.length > 1 ? `Markiert: ${where.slice(1).join(', ')}` : `Stelle: ${where[0]}`, key: caseKey('concern.locations'), editKey: caseKey('concern.locations'), state: 'beantwortet'}];
    if (l.radiatesTo?.length) lines.push({text: `Zieht bis: ${l.radiatesTo.map(z => zoneById(z)?.label).filter(Boolean).join(', ')}`, key: caseKey('concern.locations'), editKey: caseKey('concern.locations'), state: 'beantwortet'});
    else if (l.radiation === 'nein') lines.push({text: 'Zieht nicht in andere Bereiche', key: caseKey('concern.locations'), editKey: caseKey('concern.locations'), state: 'verneint'});
    else if (l.radiation === 'unbekannt') lines.push({text: 'Ob es ausstrahlt: weiß ich nicht', key: caseKey('concern.locations'), editKey: caseKey('concern.locations'), state: 'unbekannt'});
    const K = field => locationKey(l.id, field);
    // Seit wann und Verlauf in einem Satz („Seit einigen Wochen, es ist schlechter geworden“).
    const since = line(null, K('concern.since'));
    const course = line(null, K('concern.course'), {format: x => lower(x)});
    if (since && course) lines.push({text: `${since.state === 'beantwortet' ? since.text : `Seit: ${since.text}`}, ${course.state === 'beantwortet' ? course.text : `Verlauf: ${course.text}`}`, key: since.key, editKey: since.key, state: since.state, alsoKey: course.key});
    else if (since) lines.push({...since, text: since.state === 'beantwortet' ? since.text : `Seit: ${since.text}`});
    else if (course) lines.push({...course, text: `Seit Beginn: ${course.text}`});
    const act = asked.has(K('concern.activities')) ? t(K('concern.activities')) : null;
    if (act && act.state === 'beantwortet') lines.push({text: `Alltag – ${activitySentence(locationValue(l, 'concern.activities'))}`, key: K('concern.activities'), editKey: K('concern.activities'), state: 'beantwortet'});
    else if (act && act.state !== 'nicht_beantwortet') lines.push({text: `Alltag: ${act.text}`, key: K('concern.activities'), editKey: K('concern.activities'), state: act.state});
    for (const [field, label] of [['concern.childFunction', 'Aufgefallen'], ['concern.observations', 'Bemerkt'], ['concern.stiffnessDuration', 'Morgensteifigkeit'], ['concern.tinglingWhere', 'Kribbeln oder Taubheit an'],
      ['concern.siteSurgery', 'Operiert, künstliches Gelenk oder Metall'], ['concern.onset', 'Beginn'], ['concern.triggers', 'Wann es auftritt'], ['concern.intensity', 'Stärke'], ['concern.relief', 'Was hilft']]) {
      const x = line(label, K(field));
      if (x && SHORT_NEGATIVE[field] && ['verneint', 'nicht_beobachtet'].includes(x.state)) lines.push({...x, text: SHORT_NEGATIVE[field]});
      else if (x) lines.push(x);
    }
    if (handedness && l === handAt) lines.push(handedness);
    const walk = line('Beim Gehen', K('concern.walkingStop'));
    if (walk) { const mins = shown(K('concern.walkingMinutes')) ? t(K('concern.walkingMinutes')).text : null; lines.push({...walk, text: mins ? `${walk.text} (${lower(mins)})` : walk.text}); }
    // Unfall an der Stelle (O2, P12): „Unfall: in den letzten 7 Tagen, verdreht oder umgeknickt“; Ort einmal an der ersten verletzten Stelle.
    if (injured.includes(l.id)) {
      const when = shown(K('concern.injuryWhen')) ? t(K('concern.injuryWhen')).text : null;
      const how = shown(K('concern.injuryHow')) ? t(K('concern.injuryHow')).text : null;
      lines.push({text: `Unfall: ${[when ? lower(when) : null, how ? lower(how) : null].filter(Boolean).join(', ') || 'ja'}`, key: K('concern.injuryWhen'), editKey: asked.has(K('concern.injuryWhen')) ? K('concern.injuryWhen') : caseKey('concern.injuryAny'), state: 'beantwortet'});
      if (l === firstInjured) {
        const place = line('Wo passiert', caseKey('identity.accidentPlace'));
        if (place) lines.push(place);
        const day = line('Unfalltag', caseKey('identity.accidentDate'));
        if (day) lines.push(day);
      }
    } else if (main && shown(caseKey('concern.injuryAny')) && (intake?.concern?.injuryAny !== 'ja')) {
      const any = t(caseKey('concern.injuryAny'));
      lines.push({text: any.text === 'Nein' ? 'Kein Unfall' : `Unfall oder Verletzung: ${any.text}`, key: caseKey('concern.injuryAny'), editKey: caseKey('concern.injuryAny'), state: any.state});
    }
    sections.push({key: `stelle-${l.id}`, locationId: l.id, title: `${main ? 'Hauptbeschwerde' : 'Weitere Stelle'}: ${locationLabel(l) ?? 'Stelle'}`, lines});
  }
  const alltag = [line('Am wichtigsten', caseKey('concern.mainLimitation')), line('In eigenen Worten', caseKey('concern.limitationText')), line('Ihr Ziel', caseKey('concern.goal')),
    line('Zusatzfragen', caseKey('concern.backSigns')), line('Erkrankungen', caseKey('concern.conditionKinds')),
    (() => { const w = line('Arbeit oder Alltag', caseKey('concern.workLoad')); return w && intake?.concern?.occupation ? {...w, text: `${w.text} (${intake.concern.occupation})`} : w; })(),
    line('Sport', caseKey('concern.sport')), line('Frühere Untersuchungen', caseKey('concern.priorExams')), line('Ergänzung', caseKey('concern.text'))].filter(Boolean);
  if (alltag.length) sections.push({key: 'alltag', title: 'Ziel und weitere Angaben', lines: alltag});
  return sections;
}

// ---------------------------------------------------------------- Arzt: kompakte Voranamnese

const L = (text, extra = {}) => ({text, basis: 'patient', ...extra});
// ctx: {appointment, patient, uploads, doctorConfirmed}. Ergebnis {head, anliegen, stellen, funktion, positiv, verneint, offen, fragen,
// unterlagen, herkunft, korrekturen, update, widersprueche}. Reihenfolge laut Auftrag (Hauptanliegen und Ziel zuerst).
// ---------------------------------------------------------------- Arzt: „Ihr Termin“ (Runde 10, Entscheidung 3)

// Ärztliche Kurzwörter (Anzeige; die Patientenwortlaute stehen im Popover und im Protokoll).
export const TERMIN_SHORT = Object.freeze({
  'concern.visitWish': {ursache: 'Ursache klären', linderung: 'Linderung', spritze: 'Spritze', op_meinung: 'OP-Meinung', zweitmeinung: 'Zweitmeinung', bescheinigung: 'Bescheinigung', verordnung: 'Rezept/Physio'},
  'concern.treatmentsTried': {physio: 'Physio', uebungen: 'Übungen', spritze: 'Spritze', bandage: 'Bandage/Schiene', roentgen: 'Röntgen', mrt: 'MRT', ct: 'CT', ultraschall: 'Ultraschall'},
  'concern.injectionWhen': {unter_6_wochen: '< 6 Wo.', bis_6_monate: '6 Wo.–6 Mon.', laenger: 'länger her'},
  'concern.imagingWhen': {unter_6_monate: '< 6 Mon.', bis_2_jahre: '6 Mon.–2 J.', laenger: 'länger her'},
  'concern.painMeds': {nein: 'keine', bedarf: 'ab und zu', taeglich: 'fast täglich'},
  'concern.painMedKind': {nsar: 'NSAR', paracetamol_metamizol: 'Paracetamol/Metamizol', stark: 'stärkere (Tilidin/Tramadol)'}
});
const IMAGING_TRIED = ['roentgen', 'mrt', 'ct', 'ultraschall'];
const STATE_SHORT = Object.freeze({unbekannt: 'weiß nicht', schwer_zu_beschreiben: 'weiß nicht', uebersprungen: 'übersprungen', nicht_erfragt: 'nicht erfragt', nicht_beantwortet: 'offen'});
// Erwartung (A1), bisherige Behandlung mit Wirkung und Bildern (A2/A2v, A2a–c, an der Hauptbeschwerde) und Schmerzmittel (A3/A3a).
// Ergebnis: wish {key, state, short, text, question} | null; line {short, rows[{label, key, state, text, question}]} | null; imaging (Werte),
// imagingWhenText, imagingKey, place. „nicht erfragt“ = nicht im Fragepfad bzw. Vertiefung nicht gewählt; übersprungen und „weiß nicht“ getrennt.
function terminOf(intake, {plan, asked, stateIn, t, main}) {
  const item = key => plan.items.find(x => x.key === key) ?? null;
  const stateOf = key => {
    const raw = stateIn(key);
    const it = item(key);
    return raw === 'nicht_beantwortet' && it?.tier === 'vertiefung' && (plan.depth !== 'vertiefung' || plan.notOffered.some(x => x.key === key)) ? 'nicht_erfragt' : raw;
  };
  const answered = st => ['beantwortet', 'verneint', 'nicht_beobachtet'].includes(st);
  const shortOf = (field, values) => (Array.isArray(values) ? values : [values]).filter(v => v !== 'keine').map(v => TERMIN_SHORT[field]?.[v] ?? optionLabel(field, v));
  const row = (label, key, field) => {
    const state = asked.has(key) ? stateOf(key) : 'nicht_erfragt';
    return {label, key, state, question: PORTAL_FIELDS[field]?.label ?? label, text: state === 'nicht_erfragt' ? STATE_TEXT.nicht_erfragt : t(key).text};
  };
  const wishKey = caseKey('concern.visitWish');
  let wish = null;
  if (asked.has(wishKey)) {
    const st = stateOf(wishKey);
    const values = intake?.concern?.visitWish ?? [];
    wish = {key: wishKey, state: st, question: PORTAL_FIELDS['concern.visitWish'].label, text: `Erwartung an den Termin: ${answered(st) ? t(wishKey).text : DOCTOR_STATE_TEXT[st] ?? st}`,
      short: answered(st) ? shortOf('concern.visitWish', values).join(' · ') : STATE_SHORT[st] ?? st, procedure: values.some(v => ['spritze', 'op_meinung'].includes(v))};
  }
  // Fixer A (A2 an der Stelle laut PP.a2Location, nicht nur an der Hauptbeschwerde): „Bisher gemacht“ dort lesen, wo es gefragt wurde.
  main = (() => { const at = a2Location(intake); return at && (asked.has(locationKey(at.id, 'concern.treatmentsTried')) || (locationValue(at, 'concern.treatmentsTried') ?? []).length) ? at : main; })();
  const K = field => (main ? locationKey(main.id, field) : null);
  const tried = main ? locationValue(main, 'concern.treatmentsTried') ?? [] : [];
  const helped = main ? locationValue(main, 'concern.treatmentHelped') ?? [] : [];
  const rows = [];
  const bits = [];
  if (main && (asked.has(K('concern.treatmentsTried')) || tried.length)) {
    const r = row('Bisher gemacht', K('concern.treatmentsTried'), 'concern.treatmentsTried');
    rows.push(r);
    if (answered(r.state)) {
      if (tried.includes('keine')) bits.push('Vorbehandlung: noch nichts');
      const helpedAsked = asked.has(K('concern.treatmentHelped')) && answered(stateOf(K('concern.treatmentHelped')));
      const treat = tried.filter(v => !IMAGING_TRIED.includes(v) && v !== 'keine').map(v => {
        const name = TERMIN_SHORT['concern.treatmentsTried'][v] ?? v;
        const when = v === 'spritze' && answered(stateOf(K('concern.injectionWhen'))) ? ` ${shortOf('concern.injectionWhen', locationValue(main, 'concern.injectionWhen')).join('')}` : '';
        // Nutzerauftrag Prüfschleife 3: ausgeschrieben statt „(half)“.
        const effect = helpedAsked ? (helped.includes(v) ? ' – hat geholfen' : ' – half nicht') : '';
        return `${name}${when}${effect}`;
      });
      if (treat.length) bits.push(`Bisher: ${treat.join(', ')}`);
    } else bits.push(`Vorbehandlung: ${STATE_SHORT[r.state] ?? r.state}`);
    if (tried.some(v => !IMAGING_TRIED.includes(v) && v !== 'keine')) rows.push(row('Hat geholfen', K('concern.treatmentHelped'), 'concern.treatmentHelped'));
    if (tried.includes('spritze')) rows.push(row('Letzte Spritze', K('concern.injectionWhen'), 'concern.injectionWhen'));
    if (tried.some(v => IMAGING_TRIED.includes(v))) rows.push(row('Bilder von wann', K('concern.imagingWhen'), 'concern.imagingWhen'));
  }
  const imaging = tried.filter(v => IMAGING_TRIED.includes(v));
  const imagingWhenSt = main && imaging.length ? stateOf(K('concern.imagingWhen')) : null;
  const imagingWhenText = imaging.length ? (answered(imagingWhenSt) ? lower(t(K('concern.imagingWhen')).text) : `Zeitpunkt ${DOCTOR_STATE_TEXT[imagingWhenSt] ?? STATE_TEXT.nicht_erfragt}`) : null;
  if (imaging.length) bits.push(`Bilder: ${imaging.map(v => TERMIN_SHORT['concern.treatmentsTried'][v]).join(', ')}${answered(imagingWhenSt) ? ` ${shortOf('concern.imagingWhen', locationValue(main, 'concern.imagingWhen')).join('')}` : ''}`);
  const medsKey = caseKey('concern.painMeds');
  if (asked.has(medsKey)) {
    const r = row('Schmerzmittel', medsKey, 'concern.painMeds');
    rows.push(r);
    const kindKey = caseKey('concern.painMedKind');
    const kindSt = asked.has(kindKey) ? stateOf(kindKey) : null;
    if (kindSt) rows.push(row('Art der Schmerzmittel', kindKey, 'concern.painMedKind'));
    const kind = kindSt && answered(kindSt) ? ` (${shortOf('concern.painMedKind', intake?.concern?.painMedKind ?? []).join(', ')})` : '';
    bits.push(`Schmerzmittel: ${answered(r.state) ? `${shortOf('concern.painMeds', intake?.concern?.painMeds).join('') || 'keine'}${kind}` : STATE_SHORT[r.state] ?? r.state}`);
  }
  return {wish, line: rows.length ? {short: bits.join(' · '), rows} : null, imaging, imagingWhenText, imagingKey: main && imaging.length ? K('concern.imagingWhen') : null, place: main ? locationLabel(main) ?? 'Hauptbeschwerde' : null};
}

export function preAnamnesis(intake, ctx = {}) {
  const c = intake?.concern ?? {};
  const plan = prepPlan(intake, {escalated: (intake?.flags ?? []).some(f => f.code === 'dringlich')});
  const asked = new Set(plan.items.map(x => x.key));
  const skipped = new Set(intake?.prep?.skipped ?? []);
  const locations = orderedLocations(intake);
  const main = mainLocation(c.locations);
  const confirmed = intake?.doctorConfirmedItems ?? {};
  const mark = field => (confirmed[field] ? {basis: 'arzt', confirmedBy: confirmed[field].by, confirmedAt: confirmed[field].at} : {});
  const t = key => keyText(intake, key, {skipped, labels: DOCTOR_STATE_TEXT});
  const stateIn = key => (asked.has(key) ? t(key).state : 'nicht_erfragt');
  const injured = injuredLocationIds(intake);

  // Hauptanliegen und Ziel
  const anliegen = [];
  if (main) {
    const bits = [locationLabel(main)];
    const course = t(locationKey(main.id, 'concern.course'));
    const since = t(locationKey(main.id, 'concern.since'));
    if (['beantwortet'].includes(since.state)) bits.push(lower(since.text));
    if (['beantwortet'].includes(course.state)) bits.push(lower(course.text));
    // Praxisreview A8-12: beim Kind das Leitsymptom (z. B. „hinkt“) im Hauptanliegen, hervorgehoben.
    const child = (locationValue(main, 'concern.childFunction') ?? []).filter(x => x !== 'keine');
    const strong = child.length ? `${child.map(x => lower(optionLabel('concern.childFunction', x)).replace(/^(ihr kind|es) /i, '')).join(', ')} (laut ${intake?.prep?.filledBy && intake.prep.filledBy !== 'selbst' ? 'Eltern' : 'Angabe'})` : null;
    anliegen.push(L(`Hauptanliegen: ${bits.join(' · ')}${locations.length > 1 ? ` (dazu ${locations.length - 1} weitere Stelle${locations.length > 2 ? 'n' : ''})` : ''}`, {key: caseKey('concern.locations'), ...mark('concern.locations'), ...(strong ? {strong} : {})}));
  } else if (stateIn(caseKey('concern.locations')) !== 'nicht_erfragt' && answerStateOf(intake, 'concern.locations') !== 'nicht_beantwortet') {
    anliegen.push(L(`Hauptanliegen: Stelle ${STATE_TEXT[answerStateOf(intake, 'concern.locations')]}`, {key: caseKey('concern.locations'), open: true}));
  }
  const goal = t(caseKey('concern.goal'));
  anliegen.push(L(`Behandlungsziel (eigene Worte): ${goal.text}`, {key: caseKey('concern.goal'), state: goal.state, ...mark('concern.goal')}));
  const impaired = impairedActivities(intake);
  const limitation = c.mainLimitation;
  if (limitation && limitation !== 'andere') {
    const hit = impaired.find(a => a.activity === limitation);
    const where = hit ? hit.locationIds.map(id => locationLabel(locations.find(l => l.id === id))).join(', ') : null;
    anliegen.push(L(`Wichtigste Einschränkung: ${plain(optionLabel('concern.activities', limitation))}${where ? ` (${where})` : ''}`, {key: caseKey('concern.mainLimitation')}));
  } else if (limitation === 'andere') anliegen.push(L(`Wichtigste Einschränkung (eigene Worte): ${c.limitationText ? `„${c.limitationText}“` : 'nicht beschrieben'}`, {key: caseKey('concern.limitationText')}));
  else if (impaired.length === 1) anliegen.push(L(`Einzige genannte Einschränkung: ${plain(optionLabel('concern.activities', impaired[0].activity))} (${lower(ACTIVITY_STATUSES.find(x => x.value === impaired[0].status)?.label)})`, {key: locationKey(impaired[0].locationIds[0], 'concern.activities')}));

  // Stellen: Lokalisation, Seite, Verlauf (je Stelle getrennt)
  const stellen = locations.map(l => {
    const zone = zoneById(l.zoneId);
    const rows = [['concern.since', 'Seit'], ['concern.onset', 'Beginn'], ['concern.course', 'Verlauf'], ['concern.intensity', 'Stärke (laut Patient)'], ['concern.triggers', 'Wann'], ['concern.relief', 'Was hilft'],
      ['concern.observations', 'Beobachtet'], ['concern.stiffnessDuration', 'Morgensteifigkeit'], ['concern.childFunction', 'Beim Kind aufgefallen'], ['concern.siteSurgery', 'OP/Implantat an der Stelle'],
      ['concern.walkingStop', 'Anhalten beim Gehen'], ['concern.walkingMinutes', 'Gehzeit bis zum Anhalten']].map(([field, label]) => {
      const key = locationKey(l.id, field);
      const state = stateIn(key);
      if (['concern.stiffnessDuration', 'concern.childFunction', 'concern.walkingStop', 'concern.walkingMinutes'].includes(field) && state === 'nicht_erfragt') return null;
      return {label, key, state, text: state === 'nicht_erfragt' ? STATE_TEXT.nicht_erfragt : t(key).text, open: OPEN.includes(state)};
    }).filter(Boolean);
    // Runde 8 (O6): Ort des Kribbelns mit Seite; Kraftminderung als Beobachtung mit Arm/Hand bzw. Bein/Fuß.
    const side = sideOfLocation(l);
    const obs = locationValue(l, 'concern.observations') ?? [];
    if (obs.includes('kribbeln')) {
      const where = t(locationKey(l.id, 'concern.tinglingWhere'));
      rows.push({label: 'Kribbeln, Ort laut Patient', key: locationKey(l.id, 'concern.tinglingWhere'), state: stateIn(locationKey(l.id, 'concern.tinglingWhere')),
        text: `${asked.has(locationKey(l.id, 'concern.tinglingWhere')) ? where.text : STATE_TEXT.nicht_erfragt}${side ? ` (${side})` : ''}`, open: OPEN.includes(where.state)});
    }
    if (obs.includes('kraft_weniger')) {
      const limb = limbOfRegion(regionOfDetailLocation(l));
      rows.push({label: 'Schwächer laut Patient', key: locationKey(l.id, 'concern.observations'), state: 'beantwortet', text: `${limb === 'arm' ? 'Arm/Hand' : limb === 'bein' ? 'Bein/Fuß' : 'Arm, Hand, Bein oder Fuß'}${side ? ` (${side})` : ''}`, open: false});
    }
    // Runde 8 (O2): „Unfall: {Wann}, {Hergang}; Ort: {Ort}“ an der verletzten Stelle.
    if (injured.includes(l.id)) {
      const when = t(locationKey(l.id, 'concern.injuryWhen'));
      const how = t(locationKey(l.id, 'concern.injuryHow'));
      const place = asked.has(caseKey('identity.accidentPlace')) ? t(caseKey('identity.accidentPlace')).text : STATE_TEXT.nicht_erfragt;
      // R10-Review DR2-11: Hergang als Kurzwort (ohne Ich-Form) wie an den Antwort-Chips.
      const howText = how.state === 'beantwortet' ? listShort('concern.injuryHow', locationValue(l, 'concern.injuryHow')) || how.text : how.text;
      rows.push({label: 'Unfall', key: locationKey(l.id, 'concern.injuryWhen'), state: when.state, text: `${when.text}, ${howText}; Ort: ${place}`, open: OPEN.includes(when.state)});
    }
    const correction = (intake?.doctorCorrections ?? []).filter(x => x.target === 'location' && x.locationId === l.id).at(-1) ?? null;
    return {id: l.id, label: locationLabel(l) ?? 'Stelle', main: l === main, side: zone?.side ?? l.side ?? null, sideText: zone?.side ? `Seite ${zone.side} (anatomisch, vom Patienten markiert)` : l.side ? `Seite ${l.side}` : 'ohne Seite',
      precision: l.precision ? PRECISION_LABELS[l.precision] : null, confirmed: l.confirmed === true, sideConflict: l.sideConflict === true,
      radiation: l.radiatesTo?.length ? `zieht bis ${l.radiatesTo.map(z => zoneById(z)?.label).join(', ')}` : l.radiation === 'nein' ? 'keine Ausstrahlung (verneint)' : l.radiation === 'unbekannt' ? 'Ausstrahlung: weiß ich nicht' : l.radiation === 'ja' ? radiationReachLabel(locationValue(l, 'concern.radiationReach')) : 'Ausstrahlung nicht angegeben',
      words: l.text ?? null, inputWay: l.point ? 'Punkt markiert' : l.drawn ? 'Fläche gezeichnet' : l.areaKey ? 'Bereich gewählt' : l.zoneId ? 'aus Liste gewählt' : 'in eigenen Worten',
      rows, doctorCorrection: correction ? {to: zoneById(correction.to)?.label ?? correction.to, note: correction.note ?? null, by: correction.by, at: correction.at} : null};
  });

  // Funktion
  const funktion = [];
  for (const l of locations) {
    const key = locationKey(l.id, 'concern.activities');
    const list = locationValue(l, 'concern.activities') ?? [];
    for (const a of list.filter(x => ['nicht_moeglich', 'schwerer'].includes(x.status)).sort((x, y) => (x.status === 'nicht_moeglich' ? -1 : 0) - (y.status === 'nicht_moeglich' ? -1 : 0))) {
      funktion.push(L(`${optionLabel('concern.activities', a.activity)}: ${lower(ACTIVITY_STATUSES.find(x => x.value === a.status)?.label)}${locations.length > 1 ? ` (${locationLabel(l)})` : ''}`, {key, ...mark('concern.activities')}));
    }
    if (!list.length && asked.has(key)) funktion.push(L(`Alltag${locations.length > 1 ? ` (${locationLabel(l)})` : ''}: ${t(key).text}`, {key, open: true}));
  }

  // Positiv und ausdrücklich verneint
  const positiv = [];
  const verneint = [];
  const urgent = c.urgentSigns ?? [];
  // Praxisreview A8-14: Warnzeichen (angekreuzt bzw. verneint) stehen nur im Kopf.
  for (const l of locations) {
    const where = locations.length > 1 ? ` (${locationLabel(l)})` : '';
    const obsKey = locationKey(l.id, 'concern.observations');
    const obs = locationValue(l, 'concern.observations') ?? [];
    if (obs.length && !obs.includes('keine')) positiv.push(L(`Beobachtet${where}: ${valueText('concern.observations', obs)}`, {key: obsKey}));
    if (locationState(l, 'concern.observations') === 'nicht_beobachtet') verneint.push(L(`Keine der Beobachtungen bemerkt${where} (Schwellung, Wegknicken, Hängenbleiben, Morgensteifigkeit, Kribbeln, Rötung je nach Stelle)`, {key: obsKey}));
    if (l.radiatesTo?.length) positiv.push(L(`Zieht bis ${l.radiatesTo.map(z => zoneById(z)?.label).filter(Boolean).join(', ')}${where}`, {key: caseKey('concern.locations')}));
    if (l.radiation === 'nein') verneint.push(L(`Keine Ausstrahlung${where}`, {key: caseKey('concern.locations')}));
    const tr = locationValue(l, 'concern.triggers') ?? [];
    if (tr.some(x => ['nachts', 'ruhe'].includes(x))) positiv.push(L(`Beschwerden ${tr.filter(x => ['nachts', 'ruhe'].includes(x)).map(x => lower(optionLabel('concern.triggers', x))).join(' und ')}${where}`, {key: locationKey(l.id, 'concern.triggers')}));
    const fine = (locationValue(l, 'concern.activities') ?? []).filter(a => a.status === 'geht_wie_frueher');
    if (fine.length) verneint.push(L(`Geht wie vor den Beschwerden${where}: ${fine.map(a => optionLabel('concern.activities', a.activity)).join(', ')}`, {key: locationKey(l.id, 'concern.activities')}));
  }
  const back = c.backSigns ?? [];
  // R11 (P11-3): bei Kindern ohne Rücken-/Nackenstelle eigene Kinderliste („Zusatzangaben Kind“).
  const backWord = backSignsWord(intake, locations);
  if (back.length && !back.includes('keine') && !practiceRuleHits(intake).some(x => x.id === 'PR7')) positiv.push(L(`${backWord}: ${valueText('concern.backSigns', back)}`, {key: caseKey('concern.backSigns'), urgent: true}));
  else if (back.includes('keine')) verneint.push(L(`${backWord}: keine davon`, {key: caseKey('concern.backSigns')}));
  // Unfall, Blutverdünnung und Allergien stehen im Kopf (Person und Anliegen bzw. Sicherheit); ohne Unfallfrage der Terminvorbereitung hier.
  const accidentKey = caseKey('identity.accident');
  if (!asked.has(caseKey('concern.injuryAny'))) {
    if (intake?.identity?.accident === 'nein') verneint.push(L('Kein Unfall', {key: accidentKey}));
    else if (['ja', 'anderer'].includes(intake?.identity?.accident)) positiv.push(L(`Unfall: ${optionLabel('identity.accident', intake.identity.accident)}`, {key: accidentKey}));
  }

  // Offen, unsicher, widersprüchlich
  const offen = [];
  for (const it of plan.items) {
    if (it.optional || !it.done && it.state === 'nicht_beantwortet' && it.tier === 'vertiefung' && plan.depth !== 'vertiefung') continue;
    const state = it.state;
    if (!OPEN.includes(state) || state === 'trifft_nicht_zu') continue;
    offen.push({text: `${short(it.field)}${it.locationLabel && locations.length > 1 ? ` (${it.locationLabel})` : ''}: ${DOCTOR_STATE_TEXT[state]}`, key: it.key, state, basis: 'patient'});
  }
  const notAsked = plan.depth === 'vertiefung' ? plan.notOffered : plan.vertiefung.filter(x => !x.done);
  for (const l of locations.filter(x => !x.confirmed)) offen.push({text: `Stelle nicht vom Patienten bestätigt: ${locationLabel(l)}`, key: caseKey('concern.locations'), state: 'unbestaetigt', basis: 'patient'});
  const widersprueche = contradictionsOf(intake);
  const korrekturen = correctionsOf(intake);
  // Runde 8 (O1): Praxisregeln immer ausgewertet; eine Bedingung, die eine Praxisregel auslöst, steht nicht noch einmal als Hinweis.
  const order = id => (RULE_ORDER.includes(id) ? RULE_ORDER.indexOf(id) : RULE_ORDER.length);
  const praxisregeln = practiceRuleHits(intake).map(x => ({...x, text: doctorRuleText(x.text), key: x.locationId ? caseKey('concern.locations') : null, ...(URGENT_RULES.includes(x.id) ? {urgent: true} : {})}))
    .sort((a, b) => order(a.id) - order(b.id));
  const fired = new Set(praxisregeln.map(x => x.id));
  // Praxisreview A8-1 (O1): Ein Hinweis, dessen Bedingung eine Praxisregel auslöst, steht nicht noch einmal da. Hat er die Frist „heute“,
  // trägt die Regelzeile das Kennzeichen „heute sichten“ (Review M8-19: Frist bleibt sichtbar). Hinweise mit zusätzlicher Aussage
  // (Thrombose an der Beinstelle, Fieber im Text, offene Unfallzuordnung) bleiben eigene Zeilen.
  const merged = f => f.rule && fired.has(f.rule) && !(f.code === 'unklar' && ['concern.injuryLocations', 'concern.injuryWhen'].includes(f.source)) && !(f.rule === 'PR3' && /Thrombose|Fieber/.test(f.text));
  for (const f of (intake?.flags ?? []).filter(x => merged(x) && isTodayFlag(x))) for (const r of praxisregeln.filter(x => x.id === f.rule)) { r.today = true; r.urgent = true; }
  // Stufe 1/2 steht im eigenen Banner; der Arbeitsunfall als eigene Zeile „D-Arzt-Verfahren prüfen“ (A8-9).
  const hinweise = (intake?.flags ?? []).filter(f => !['widerspruch', 'unfall'].includes(f.code) && !(f.code === 'dringlich' && f.level) && !merged(f))
    .map(f => ({text: f.text, code: f.code, basis: 'lokal', key: caseKey(f.source), ...(f.level ? {level: f.level} : {}), ...(isTodayFlag(f) ? {urgent: true, today: true} : {})}));
  if ((intake?.flags ?? []).some(f => f.code === 'unfall')) {
    const id = intake.identity ?? {};
    const date = id.accidentDate ? `${id.accidentDate.slice(8, 10)}.${id.accidentDate.slice(5, 7)}.${id.accidentDate.slice(0, 4)}` : 'nicht angegeben';
    const place = id.accidentPlace ? lower(optionLabel('identity.accidentPlace', id.accidentPlace)) : 'Arbeit, Weg, Schule/Kita oder Ehrenamt';
    hinweise.unshift({text: `Arbeits-, Wege- oder Schulunfall (${place}) – D-Arzt-Verfahren prüfen: Unfalltag ${date}; ${id.accidentEmployer ? `Firma/Einrichtung „${id.accidentEmployer}“` : 'Firma/Einrichtung nicht angegeben'}`,
      code: 'unfall', basis: 'patient', key: caseKey('identity.accidentPlace'), urgent: true, dArzt: true});
  }

  // Nachfragen im Gespräch (aus offenen Angaben; keine Untersuchungsempfehlung ohne Quelle – die steht in der Entscheidungshilfe)
  const fragen = [];
  for (const w of widersprueche) fragen.push({text: `Klären: ${w.text}`, key: w.key, basis: 'lokal'});
  for (const o of offen.filter(x => ['unbekannt', 'schwer_zu_beschreiben', 'uebersprungen'].includes(x.state)).slice(0, 6)) fragen.push({text: `Nachfragen: ${o.text}`, key: o.key, basis: 'lokal'});
  if (notAsked.length) fragen.push({text: `Nicht erfragt (${plan.depth === 'vertiefung' ? 'außerhalb des Fragebudgets' : 'Vertiefung nicht gewählt'}): ${[...new Set(notAsked.map(x => short(x.field)))].join(', ')}`, key: null, basis: 'lokal'});

  // Runde 10: „Ihr Termin“ für die Kernkarte (Erwartung als Chip, Vorbehandlung/Schmerzmittel als eine Zeile mit Details per Klick).
  const termin = terminOf(intake, {plan, asked, stateIn, t, main});

  // Unterlagen
  const unterlagen = [];
  const exams = c.priorExams ?? [];
  if (exams.length && !exams.includes('keine')) unterlagen.push(L(`Laut Patient bereits gemacht: ${valueText('concern.priorExams', exams)}`, {key: caseKey('concern.priorExams')}));
  else if (exams.includes('keine')) unterlagen.push(L('Laut Patient noch keine Bilder oder Untersuchungen', {key: caseKey('concern.priorExams')}));
  // Runde 10: Bilder aus „bisher gemacht“ (Hauptbeschwerde) mit Zeitband – Vorbefund anfordern statt doppelt bilden.
  if (termin.imaging.length) unterlagen.push(L(`Bilder laut Patient (${termin.place}): ${termin.imaging.map(x => optionLabel('concern.treatmentsTried', x)).join(', ')} – ${termin.imagingWhenText} · Vorbefund anfordern`, {key: termin.imagingKey}));
  for (const u of ctx.uploads ?? []) unterlagen.push({text: `Hochgeladen: ${u.name} (${u.status ?? 'ungeprüft'})`, basis: 'patient', uploadId: u.id});
  if (!unterlagen.length) unterlagen.push({text: 'Keine Unterlagen über das Portal; Vorbefunde nicht bekannt', basis: 'lokal'});

  // Herkunft
  const log = intake?.prep?.answerLog ?? [];
  const modes = {dialog: log.filter(e => e.mode === 'dialog').length, formular: log.filter(e => e.mode === 'formular').length};
  const confirmations = intake?.prep?.confirmations ?? [];
  const herkunft = [
    {text: `Patientenangaben über das Portal (Demo-Anmeldung, keine sichere Identifizierung); ${confirmations.length ? `vom Patienten bestätigt am ${String(confirmations.at(-1).at).replace('T', ' ').slice(0, 16)} (Version ${confirmations.at(-1).version})` : 'noch nicht vom Patienten bestätigt'}`, basis: 'patient'},
    {text: `Eingabe: ${modes.dialog} Antworten im Gespräch, ${modes.formular} im Formular; Fragepfad ${plan.version}, Tiefe „${plan.depth}“`, basis: 'lokal'},
    {text: 'Gliederung und Zeilen dieser Übersicht: lokal regelbasiert (src/anamnesis.mjs), kein Sprachmodell', basis: 'lokal'},
    ...(Object.keys(confirmed).length ? [{text: `Ärztlich bestätigt: ${Object.keys(confirmed).map(short).join(', ')}`, basis: 'arzt'}] : [])
  ];

  // Aktualisierung nach einer früheren Bestätigung
  let update = null;
  if (intake?.status === 'ergaenzung' && confirmations.length) {
    update = {pending: true, at: intake.updatedAt, version: confirmations.at(-1).version, changes: diffSnapshots(confirmations.at(-1).snapshot, snapshotOf(intake))};
  } else if (confirmations.length > 1) {
    const prev = confirmations.at(-2);
    const last = confirmations.at(-1);
    update = {at: last.at, version: last.version, previousVersion: prev.version, changes: diffSnapshots(prev.snapshot, last.snapshot)};
  } else if (intake?.status === 'ergaenzung' && confirmations.length) {
    update = {pending: true, at: intake.updatedAt, version: confirmations.at(-1).version, changes: diffSnapshots(confirmations.at(-1).snapshot, snapshotOf(intake))};
  }
  // Runde 8 (F14): Kopfzeile der Arztansicht – Hinweise · Person und Anliegen · Sicherheit · Ziel · Beruf/Sport (danach Stellenkarten).
  const audience = intake?.prep?.audience ?? null;
  const urgentState = stateIn(caseKey('concern.urgentSigns'));
  const level = (intake?.flags ?? []).find(f => f.code === 'dringlich' && f.level);
  const signs = [...new Set([...(c.urgentSigns ?? []), ...['textWarningRecheck', 'neuroRecheck', 'legRecheck'].flatMap(k => intake?.prep?.[k] ?? [])])].filter(x => x !== 'keine');
  const warn = level ? L(`Warnzeichen: ${level.level === 'sofort' ? 'Stufe 1 (sofort)' : 'Stufe 2 (heute)'} – ${doctorSignText(signs)}`, {key: caseKey('concern.urgentSigns'), urgent: true, basis: 'lokal', level: level.level, signs})
    : (c.urgentSigns ?? []).includes('keine') ? L('Warnzeichen: verneint (keine Entwarnung)', {key: caseKey('concern.urgentSigns')})
      : urgentState === 'unbekannt' ? L('Warnzeichen: weiß ich nicht', {key: caseKey('concern.urgentSigns'), urgent: true}) : L(`Warnzeichen: ${DOCTOR_STATE_TEXT[urgentState] ?? urgentState}`, {key: caseKey('concern.urgentSigns'), open: true});
  // Review M8-2: Rückfragen R1b/R1c/R1d mit ihrer Antwort in der Kopfzeile („weiß ich nicht“ hervorgehoben).
  if (!level) {
    const KW = intake?.prep?.textWarning?.keyword;
    const extra = [['prep.textWarningRecheck', `Rückfrage zum eigenen Text${KW ? ` („${KW}“)` : ''}`], ['prep.neuroRecheck', 'Rückfrage Blase/Darm bzw. Lähmung'], ['prep.legRecheck', 'Rückfrage Bein dicker/warm']]
      .filter(([f]) => asked.has(caseKey(f))).map(([f, name]) => { const st = stateIn(caseKey(f)); return {name, st, text: st === 'unbekannt' ? 'weiß ich nicht' : st === 'verneint' ? 'verneint' : DOCTOR_STATE_TEXT[st] ?? st}; });
    if (extra.length) { warn.text = `${warn.text}; ${extra.map(x => `${x.name}: ${x.text}`).join('; ')}`; if (extra.some(x => x.st !== 'verneint')) warn.urgent = true; }
  }
  const person = [];
  if (Number.isInteger(audience?.age) || ctx.patient?.gender) person.push(L(`${Number.isInteger(audience?.age) ? `${audience.age} Jahre` : 'Alter nicht bekannt'} · ${audience?.gender ?? ctx.patient?.gender ?? 'Geschlecht nicht angegeben'}`, {basis: 'lokal'}));
  if (intake?.prep?.filledBy && intake.prep.filledBy !== 'selbst') person.push(L(`Ausgefüllt von: ${optionLabel('prep.filledBy', intake.prep.filledBy)}`, {key: caseKey('prep.filledBy')}));
  if (asked.has(caseKey('identity.handedness'))) person.push(L(`Schreibhand: ${lower(t(caseKey('identity.handedness')).text)}`, {key: caseKey('identity.handedness'), open: OPEN.includes(stateIn(caseKey('identity.handedness')))}));
  if (anliegen[0] && /^Hauptanliegen/.test(anliegen[0].text)) person.push(anliegen[0]);
  if (asked.has(caseKey('concern.injuryAny'))) {
    const any = stateIn(caseKey('concern.injuryAny'));
    // Praxisreview A8-9: frische Verletzung auch an einer Nebenstelle im Kopf, hervorgehoben.
    if (c.injuryAny === 'ja' && injured.length) for (const l of locations.filter(x => injured.includes(x.id))) {
      const when = t(locationKey(l.id, 'concern.injuryWhen'));
      const how = t(locationKey(l.id, 'concern.injuryHow')).state === 'beantwortet' ? listShort('concern.injuryHow', locationValue(l, 'concern.injuryHow')) : t(locationKey(l.id, 'concern.injuryHow')).text;
      const fresh = ['heute_gestern', 'tage'].includes(locationValue(l, 'concern.injuryWhen'));
      const place = asked.has(caseKey('identity.accidentPlace')) ? lower(t(caseKey('identity.accidentPlace')).text) : STATE_TEXT.nicht_erfragt;
      // R9-Review D9-6: der Hergang steht direkt hier (vorher nur „Hergang siehe PR6“ – ein Verweis auf einen Verweis).
      person.push(L(`${fresh ? 'Frisch verletzt' : 'Unfall'}${l === main && locations.length > 1 ? ' (Hauptstelle)' : ''}: ${locationLabel(l)} – ${lower(when.text)}, ${lower(how)}; Ort: ${place}`,
        {key: locationKey(l.id, 'concern.injuryWhen'), ...(fresh ? {urgent: true} : {})}));
    }
    else if (c.injuryAny === 'ja') person.push(L(`Unfall: ja, verletzte Stelle ${stateIn(caseKey('concern.injuryLocations')) === 'unbekannt' ? 'unklar („weiß ich nicht“)' : 'nicht angegeben'} – alle Stellen gelten als möglicherweise verletzt; Ort: ${asked.has(caseKey('identity.accidentPlace')) ? t(caseKey('identity.accidentPlace')).text : STATE_TEXT.nicht_erfragt}`, {key: caseKey('concern.injuryLocations'), open: true, urgent: true}));
    else person.push(L(`Unfall: ${any === 'verneint' ? 'nein' : lower(DOCTOR_STATE_TEXT[any] ?? any)}`, {key: caseKey('concern.injuryAny'), open: OPEN.includes(any)}));
  }
  const safetyLine = (label, key, extra = null) => {
    const raw = stateIn(key);
    const deep = plan.items.find(x => x.key === key)?.tier === 'vertiefung';
    const state = raw === 'nicht_beantwortet' && deep && (plan.depth !== 'vertiefung' || plan.notOffered.some(x => x.key === key)) ? 'nicht_erfragt' : raw;
    // Praxisreview A8-12: Antwortwerte einheitlich klein nach dem Doppelpunkt.
    const field = parseKey(key)?.field;
    const text = state === 'nicht_erfragt' ? 'nicht erfragt' : state === 'beantwortet' && CHIP_SHORT[field] && fieldValue(intake, field) ? listShort(field, fieldValue(intake, field)) || lower(t(key).text) : lower(t(key).text);
    return L(`${label}: ${text}${extra && ['beantwortet'].includes(state) && extra() ? ` (${extra()})` : ''}`, {key, open: OPEN.includes(state) || state === 'nicht_erfragt'});
  };
  const sicherheit = [
    // R10-Review DR10-11: Art der Blutverdünnung immer zeigen, wenn angegeben (vor einer Spritze relevant), als Kurzwort.
    safetyLine('Blutverdünnung', caseKey('concern.bloodThinner'), () => [(c.bloodThinnerKind ?? []).length ? listShort('concern.bloodThinnerKind', c.bloodThinnerKind) : null, c.bloodThinnerName ? `„${c.bloodThinnerName}“` : null].filter(Boolean).join(', ')),
    safetyLine('Allergien', caseKey('concern.allergies'), () => (stateIn(caseKey('concern.allergyKinds')) === 'beantwortet' ? t(caseKey('concern.allergyKinds')).text : null)),
    L(`OP/Implantat an der Stelle: ${locations.length ? locations.map(l => `${locations.length > 1 ? `${locationLabel(l)}: ` : ''}${stateIn(locationKey(l.id, 'concern.siteSurgery')) === 'nicht_erfragt' ? 'nicht erfragt' : lower(t(locationKey(l.id, 'concern.siteSurgery')).text)}`).join('; ') : 'nicht erfragt'}`,
      {key: locations[0] ? locationKey(locations[0].id, 'concern.siteSurgery') : null}),
    // Review M8-20: nicht gefragte Schwangerschaft ausdrücklich nennen (unter 16 Jahren über das Portal bewusst nicht gefragt).
    ...(asked.has(caseKey('concern.pregnancy')) ? [safetyLine('Schwangerschaft möglich', caseKey('concern.pregnancy'))]
      : audience?.gender !== 'männlich' && Number.isInteger(audience?.age) && audience.age >= 12 && audience.age < 16 ? [L('Schwangerschaft: nicht erfragt (Alter unter 16) – vor Röntgen im Termin klären', {open: true, basis: 'lokal'})] : []),
    (() => {
      const x = safetyLine('Erkrankungen', caseKey('concern.conditionKinds'));
      // R11 (P11-4): Krebs, Osteoporose, Kortison/Abwehr stehen bei beantworteten Zusatzfragen (R6) dort – beide Felder gemeinsam lesen.
      const r6 = r6Conditions(c);
      if (r6.length) { x.text = /: (nein|keine)/.test(x.text) || /nicht erfragt|offen|nicht beantwortet/.test(x.text) ? `Erkrankungen: ${r6.join(', ')} (Zusatzangaben)` : `${x.text}, ${r6.join(', ')} (Zusatzangaben)`; x.open = false; }
      else if (/nicht erfragt/.test(x.text)) x.text = `${x.text} (u. a. Diabetes, Abwehrschwäche) – vor Injektion im Termin klären`;
      return x;
    })()
  ];
  const ziel = anliegen.filter(x => !/^Hauptanliegen/.test(x.text));
  const beruf = [];
  if (asked.has(caseKey('concern.workLoad')) && stateIn(caseKey('concern.workLoad')) !== 'nicht_beantwortet') beruf.push(L(`Arbeit/Alltag: ${t(caseKey('concern.workLoad')).text}${c.occupation ? ` (Beruf: „${c.occupation}“)` : ''}`, {key: caseKey('concern.workLoad')}));
  if (asked.has(caseKey('concern.sport')) && stateIn(caseKey('concern.sport')) !== 'nicht_beantwortet') beruf.push(L(`Sport: ${t(caseKey('concern.sport')).text}`, {key: caseKey('concern.sport')}));
  // Archivierte, ärztlich gesichtete Stufe 2 (Ergänzen danach fragt die Warnzeichen neu) bleibt am Warnzeichen-Eintrag sichtbar.
  const earlier = (intake?.escalationHistory ?? []).map(e => `früher Stufe ${e.level === 'sofort' ? '1' : '2'} am ${String(e.at ?? '').slice(0, 10)} (${valueText('concern.urgentSigns', (e.signs ?? []).filter(x => x !== 'keine')) || 'ohne Angabe'}; ärztlich gesichtet)`);
  if (earlier.length) warn.text = `${warn.text} · ${earlier.join(' · ')}`;
  // Praxisreview A8-14: „Alltag: nicht beantwortet“ nur unter „Offen oder unsicher“.
  const offenKeys = new Set(offen.map(o => o.key));
  for (let i = funktion.length - 1; i >= 0; i--) if (funktion[i].open && offenKeys.has(funktion[i].key)) funktion.splice(i, 1);
  // Unfallangaben stehen im Kopf; der Hinweis „Unfall“ in „positiv“ entfällt dann.
  // R11 (Arztansicht, A11-1/A11-2): ärztliche Reihenfolge der Stellen (Warnzeichen bzw. „heute sichten“ → Hauptbeschwerde → Rest) als
  // Feld je Stelle; `stellen` selbst bleibt in Patientenreihenfolge (Schwesterrolle, Nummern im Protokoll). Dazu der Anlass in einem Satz.
  const levelFlag = (intake?.flags ?? []).find(f => f.code === 'dringlich' && f.level);
  for (const s of stellen) {
    const l = locations.find(x => x.id === s.id);
    const why = [];
    if (s.main && (levelFlag || (c.urgentSigns ?? []).some(x => !['keine', 'unbekannt'].includes(x)))) why.push('Warnzeichen');
    if (injured.includes(s.id) && ['heute_gestern', 'tage'].includes(locationValue(l, 'concern.injuryWhen'))) why.push('frisch verletzt');
    for (const r of praxisregeln.filter(x => x.today && (x.locationId === s.id || (!x.locationId && s.main)))) why.push(r.id);
    s.urgentWhy = why;
    s.priority = why.length ? 0 : s.main ? 1 : 2;
  }
  const kopfAnlass = anlassOf(intake, {stellen, locations, injured, t, main});
  const sichtGrund = praxisregeln.filter(r => r.today).map(r => ({id: r.id, locationId: r.locationId ?? null, label: (stellen.find(s => s.id === r.locationId) ?? {}).label ?? null, text: r.text}));
  const kopf = {warnzeichen: warn, person, sicherheit, ziel, beruf, termin: {wish: termin.wish, line: termin.line}, anlass: kopfAnlass, sichtGrund};
  const head = {status: intake?.status, version: confirmations.at(-1)?.version ?? 0, confirmedAt: confirmations.at(-1)?.at ?? null, depth: plan.depth, rulesVersion: plan.version,
    escalated: plan.escalated, appointment: ctx.appointment ? {date: ctx.appointment.date, start: ctx.appointment.start, type: ctx.appointment.type} : null,
    // R11 (A11-4/M11-1): ärztliche Sichtungsentscheidung (Aktion decideSighting, Fixer M) – nur Anzeige, keine automatische Folge.
    sighting: intake?.sighting ?? null};
  // Runde 9 (R9-O, docs/R9-OP.md): Hinweise „mögliche operative Relevanz – ärztlich prüfen“ und ärztliche OP-Markierung.
  const op = opSection(intake, {date: ctx.date ?? null, patient: ctx.patient ?? null});
  // Runde 10 (Entscheidung 7): „Einordnung“ je Stelle. ctx.assessment === false lässt sie weg (Liste, Chips); ein Fehler darf die
  // Voranamnese nie verdecken – dann fehlt nur die Einordnung (einordnung: null).
  if (ctx.assessment !== false) {
    for (const s of stellen) {
      try { s.einordnung = locationAssessment(intake, s.id, {...ctx, plan, praxisregeln, op}); } catch { s.einordnung = null; }
    }
  }
  return {head, kopf, op, praxisregeln, praxisregelLabel: PRACTICE_RULE_LABEL, anliegen, stellen, funktion, positiv, verneint, offen, widersprueche, hinweise, korrekturen, fragen, unterlagen, herkunft, update};
}

// ---------------------------------------------------------------- R11: Arztansicht – Reihenfolge, Anlass, Prüflisten-Gruppen

// R11 (P11-3): Zusatzfragen beim Kind ohne Rücken-/Nackenstelle sind die Kinderliste, nicht die Rücken-Warnfragen.
function backSignsWord(intake, locations) {
  const backSite = (locations ?? []).some(l => ['Rücken', 'Nacken'].includes(regionOfDetailLocation(l)));
  return isChild(intake) && !backSite ? 'Zusatzangaben Kind' : 'Zusatzangaben Rücken/Nacken';
}
// R11 (P11-4): Erkrankungen aus den Zusatzfragen (R6), die in der Erkrankungsfrage dann nicht mehr gefragt werden.
const R6_CONDITION = Object.freeze({krebs: 'Krebs (jetzt/früher)', osteoporose: 'Osteoporose', kortison: 'Kortison dauerhaft', abwehr: 'Abwehrschwäche'});
const r6Conditions = c => [...new Set((c?.backSigns ?? []).filter(v => R6_CONDITION[v] && !((c?.conditionKinds ?? []).includes(v))).map(v => R6_CONDITION[v]))];

export const R11_ORIGIN = 'KI-Festlegung R11, ärztliche Freigabe ausstehend';
// Ärztliche Reihenfolge der Stellen (stabil): priority 0 (Warnzeichen, frisch verletzt, „heute sichten“) → 1 Hauptbeschwerde → 2 Rest.
export const doctorOrder = stellen => (stellen ?? []).map((s, i) => ({s, i})).sort((a, b) => (a.s.priority ?? 2) - (b.s.priority ?? 2) || a.i - b.i).map(x => x.s);
// Anlass in einem Satz aus der ärztlich ersten Stelle: Stelle · frisch verletzt (wann, wie) bzw. seit/Verlauf · dazu weitere Stellen.
function anlassOf(intake, {stellen, locations, injured, t, main}) {
  const order = doctorOrder(stellen);
  const first = order[0];
  if (!first) return {text: null, locationId: null, parts: [], others: []};
  const l = locations.find(x => x.id === first.id);
  const parts = [];
  const when = locationValue(l, 'concern.injuryWhen');
  if (injured.includes(first.id) && ['heute_gestern', 'tage'].includes(when)) {
    const how = listShort('concern.injuryHow', locationValue(l, 'concern.injuryHow') ?? []);
    parts.push(`frisch verletzt (${[CHIP_SHORT_WHEN[when], how].filter(Boolean).join(', ')})`);
  } else {
    for (const f of ['concern.since', 'concern.course']) {
      const key = locationKey(first.id, f);
      const v = locationValue(l, f) ?? (l === main ? intake?.concern?.[f.split('.')[1]] : null);
      if (v && t(key).state === 'beantwortet') parts.push(optShort(f, v));
    }
    if (injured.includes(first.id)) parts.push(INJURY_WHEN_SHORT[when] ?? 'Unfall, Zeitpunkt offen');
  }
  const child = (locationValue(l, 'concern.childFunction') ?? []).filter(x => x !== 'keine');
  if (child.length) parts.push(`${listShort('concern.childFunction', child).replace(/\bes /g, '')} (laut ${intake?.prep?.filledBy && intake.prep.filledBy !== 'selbst' ? 'Eltern' : 'Angabe'})`);
  const others = order.slice(1).map(s => `${s.label}${s.main ? ' (Hauptbeschwerde)' : ''}`);
  const text = [first.label, ...parts].join(' · ') + (others.length ? ` · dazu ${others.join(', ')}` : '');
  return {text, locationId: first.id, parts, others};
}
const CHIP_SHORT_WHEN = Object.freeze({heute_gestern: 'heute/gestern', tage: 'vor wenigen Tagen'});
// Feste Gruppen der Prüfliste (Untersuchungsgang, keine Gewichtung). Zuordnung eines Prüfpunkts über Stichwörter: KI-Festlegung R11.
export const CHECK_GROUPS = Object.freeze(['Inspektion', 'Palpation', 'Bewegung', 'Tests', 'Neuro/DMS']);
const GROUP_START = [['Bewegung', /^(aktive und passive beweglich|passive beweglich|beweglichkeit|gelenkbeweglich|patellamobilit|reihenfolge der einschränkung|[a-z]{2,4}-beweglich|ellenbogen-beweglich)/i], ['Inspektion', /^(daumenballen inspizieren|inspektion|gangbild|gang\b|beinachse|rückfußachse|vorfußstellung|fehlstellung|schwellung|haut|temperatur|überwärmung, rötung)/i], ['Palpation', /^(druck|tast|palp|klopf|erguss|bruchpforten|apophysen|klavikula|achillessehne tasten|peronealsehnen|ganze extremität)/i]];
const GROUP_ANY = [
  ['Neuro/DMS', /neuro|sensibilit|reflex|myelopath|motorik|durchblutung|\bpulse?\b|fußpulse|lasègue|lasegue|tinel|phalen|froment|intrinsics|spurling|hoffmann|\bdms\b|kribbel/i],
  ['Tests', /test|zeichen|lachman|schublade|pivot|mcmurray|thessaly|meniskus|apprehension|relocation|painful arc|jobe|drop-arm|hook|finkelstein|grind|mulder|aufklappbar|bandstabil|instabilit|seitenb|varus|valgus|kompression|einbeinstand|kraft|widerstand|ac-druck/i],
  ['Bewegung', /beweglich|neutral-null|rotation|streck|beug|bewegung|mobilität|dehnbar|greifen|spontanbewegung|belastbarkeit/i],
  ['Palpation', /druck|tast|palp|erguss|überwärm|klopf|baker|patellafacet|gelenkspalt|zohlen|tabatiere|umfang|tuberositas/i],
  ['Inspektion', /inspektion|gang|achse|fehlstellung|schwellung|rötung|haut|stellung|temperatur|allgemeinzustand|atrophie/i]];
export function checkGroupOf(text, {rule = null} = {}) {
  if (rule === 'PR1') return 'Neuro/DMS';
  if (rule === 'PR2') return 'Tests';
  const t = String(text ?? '');
  for (const [g, re] of GROUP_START) if (re.test(t)) return g;
  for (const [g, re] of GROUP_ANY) if (re.test(t)) return g;
  return 'Tests';
}

// ---------------------------------------------------------------- Arzt: Einordnung je Stelle (Runde 10, Entscheidung 7)

// docs/R10-SPEZIFIKATION.md Entscheidung 7, docs/R10-FACHGREMIUM.md 4.1/4.2. Lokal, regelbasiert, kein Sprachmodell. Bausteine:
// Leitbefund (Antwort-Chips mit Frage und Originalantwort) · Zuerst ausschließen · Mögliche Erklärungen (Namen, Tabelle dafür/dagegen/offen,
// Quelle mit Fundstelle; feste Reihenfolge „abzuklären“ zuerst, dann alphabetisch) · Im Termin prüfen (≤ 6, Herkunft je Punkt) ·
// Im Gespräch klären (≤ 3) · Rahmen (was die Wissensbasis an dieser Stelle nicht abdeckt). Keine Scores, keine Reihung nach Trefferzahl,
// keine Übernahme in Befund/Diagnose/Abrechnung, keine Bildgebungsanordnung; „nicht erfragt“ und „unsicher“ nie als „verneint“.
export const ASSESSMENT_ORIGIN = 'KI-Festlegung R10, ärztliche Freigabe ausstehend';
export const ASSESSMENT_HOLD = 'vor der Untersuchung nicht festlegen';
export const ASSESSMENT_LIMITS = Object.freeze({checks: 6, questions: 3});
// R13 Schleife 1 (RA1-10): Prüfliste bei künstlichem Gelenk mit Entzündungszeichen (KI-Festlegung R13, FLAG-REG-06).
const NATIVE_ONLY_CHECK = /Menisk|Patellafacett|Krepitation|Bandstabil|Patellamobil|Lachman|Schublade|Pivot/i;
export const PROSTHESIS_INFECT_PATH_NAME = 'Gelenkersatz mit Entzündungszeichen – Infekt abklären (KI-Festlegung)';
export const PROSTHESIS_INFECT_SOURCE_NOTE = 'keine Leitlinienquelle hinterlegt – die Gonarthrose-Leitlinie gilt nicht für den Gelenkersatz (FLAG-REG-06)';
// Abklärungspfad bei Gelenkersatz mit Entzündungszeichen: Kriterien und Prüfpunkte als KI-Festlegung, ohne Quellenangabe.
function infectPathway(x) {
  const origin = {kind: 'ki', short: 'KI-Festlegung', title: PROSTHESIS_INFECT_TITLE, locator: null};
  const asKi = list => (list ?? []).map(c => ({...c, ki: true}));
  return {...x, name: PROSTHESIS_INFECT_PATH_NAME, label: PROSTHESIS_INFECT_PATH_NAME, scope: `Hinweis auf Angaben am Gelenkersatz; ${PROSTHESIS_INFECT_SOURCE_NOTE}. Keine eigene Diagnose.`,
    dafuer: asKi(x.dafuer), dagegen: asKi(x.dagegen), offen: asKi(x.offen), nichtZutreffend: asKi(x.nichtZutreffend), nichtAngegeben: asKi(x.nichtAngegeben),
    sources: [], origin, sourceNote: PROSTHESIS_INFECT_SOURCE_NOTE, dd: [], checks: PROSTHESIS_INFECT_CHECKS.map(text => ({text, origin}))};
}
export const PROSTHESIS_INFECT_TITLE = 'KI-Festlegung R13 (Prothese mit Entzündungszeichen), ärztliche Freigabe ausstehend (FLAG-REG-06)';
export const PROSTHESIS_INFECT_CHECKS = Object.freeze(['Wunde bzw. Narbe inspizieren', 'Überwärmung, Rötung, Erguss', 'Temperatur messen', 'Labor: CRP und BSG (Entzündungswerte)',
  'Gelenkpunktion vor jeder Antibiose erwägen (Keimnachweis)', 'Stabilität und Beweglichkeit des Gelenkersatzes']);
export const KI_GENERAL = 'klinisches Allgemeinwissen (KI)';
// R10-Review DA3-2: „Zuerst ausschließen“ nur mit Ausschlussziel. Untersuchungsaufträge (PR1, PR2) stehen als erste, hervorgehobene Punkte unter
// „Im Termin prüfen“, Medikationssicherheit (PR8, PR14) in der Zeile „Vor Spritze/Medikation“, OP-Hinweise nur in der OP-Karte.
// Unbekannte (neue) Regeln gelten als Ausschluss – sie bleiben immer sichtbar oben.
export const EXAM_RULES = Object.freeze(['PR1', 'PR2']);
export const MEDICATION_RULES = Object.freeze(['PR8', 'PR14']);
// R10-Review DA3-6: Abklärungspfade sind keine Erklärung (eigene Zeile „Vorgehen laut Pfad“). Wissensbasis kann role: 'pfad' setzen.
const PATHWAY_IDS = ['knie-abklaeren'];
export const isPathway = item => item?.role === 'pfad' || PATHWAY_IDS.includes(item?.id);
// R10-Review DA3-5: Zustand eines Kontexts der Quelle – eine nicht angekreuzte Option heißt „nicht angegeben“, nie „trifft nicht zu“.
export const CONTEXT_STATE_TEXT = Object.freeze({belegt: 'trifft zu', verneint: 'nicht erfüllt (laut Angabe)', nicht_angegeben: 'nicht angegeben', nicht_erfragt: 'nicht erfragt',
  uebersprungen: 'übersprungen', unbekannt: 'unsicher', nicht_beobachtet: 'nichts davon bemerkt'});
const DD_SENTENCE = /^Differenzialdiagnosen?\s*(?:u\.\s?a\.\s*)?:?\s*/i;
// R10-Review DA3-13: Kinder und Jugendliche – eigene, KI-gekennzeichnete Liste nicht enthaltener Bereiche statt der Erwachsenenliste.
export const CHILD_NOT_COVERED = Object.freeze({
  Knie: ['Apophysitis (Osgood-Schlatter, Sinding-Larsen-Johansson)', 'fortgeleiteter Hüftschmerz (Perthes, Epiphysenlösung)', 'juvenile Arthritis', 'Osteochondrosis dissecans'],
  Hüfte: ['Coxitis fugax', 'Morbus Perthes', 'Epiphysenlösung', 'juvenile Arthritis'],
  'Fuß/Sprunggelenk': ['Apophysitis calcanei (Sever)', 'Wachstumsfugenverletzung', 'juvenile Arthritis'],
  Rücken: ['Spondylolyse/-listhese', 'Morbus Scheuermann', 'Infekt/Tumor (nur Praxisregeln)']
});
const CHILD_NOT_COVERED_DEFAULT = ['Wachstumsfugen- und Apophysenbeschwerden', 'juvenile Arthritis'];
// Ohne nutzbare Quelle: Untersuchungsschritte aus docs/R10-FACHGREMIUM.md Abschnitt 1, Spalte „nur im Termin“ (klinisches Allgemeinwissen (KI)).
export const REGION_CHECKS = Object.freeze({
  Knie: ['Erguss (tanzende Patella)', 'Beweglichkeit (Neutral-Null)', 'Bandstabilität (Lachman, Varus/Valgus)', 'Meniskuszeichen (McMurray, Thessaly)', 'Beinachse im Stehen', 'Hüft-Innenrotation', 'Druckpunkte (Gelenkspalt, Pes anserinus)'],
  Schulter: ['Aktive und passive Beweglichkeit (Außenrotation)', 'Kraftprüfung je Sehne', 'Painful Arc', 'AC-Druck', 'Instabilitätstests (Apprehension, Relocation)', 'HWS-Screening'],
  // R10-Review DA3-11: KI-Prüfpunkte mindestens als Objekt + Test (kein Einzelwort).
  Hüfte: ['Hüft-Innenrotation (schmerzhaft/eingeschränkt?)', 'Druckschmerz Leiste', 'Druckschmerz Trochanter', 'Gangbild, Trendelenburg-Zeichen', 'LWS: Klopfschmerz, Lasègue', 'Bruchpforten tasten', 'Leisten- und Fußpulse'],
  Rücken: ['Neurostatus (Kraft, Reflexe, Sensibilität)', 'Lasègue-Zeichen', 'Fersen- und Zehengang', 'Klopfschmerz der Dornfortsätze'],
  Nacken: ['Spurling-Test', 'Neurostatus der Arme', 'Myelopathiezeichen (Reflexe, Hoffmann, Gang)', 'HWS-Beweglichkeit'],
  'Hand/Handgelenk': ['Tabatiere-Druck', 'Phalen-Test, Tinel-Zeichen', 'Thenaratrophie im Seitenvergleich', 'Sensibilität der Finger', 'Grind-Test Daumensattelgelenk', 'Finkelstein-Test'],
  Ellenbogen: ['Druckschmerz am Epikondylus', 'Widerstandstests (Handgelenk-Extension/-Flexion)', 'Hook-Test', 'Tinel am Sulcus ulnaris', 'Ellenbogen-Beweglichkeit (Streckung/Beugung)'],
  'Fuß/Sprunggelenk': ['Druckpunkte (Malleolenhinterkante, Basis MT5, Navikulare)', 'Thompson-Test', 'Vordere Schublade OSG', 'Rückfußachse im Stehen', 'Fußpulse tasten']
});
// R10-Review DR2-7/F2-13: KI-Prüfpunkte je Lage (Muster der Region, Alter, Unfall, Ausstrahlung) statt einer festen Liste je Region.
// Alles klinisches Allgemeinwissen (KI), Kennzeichnung bleibt; keine Bildgebungsanordnung.
const CHILD_LEG = ['Knie', 'Hüfte', 'Fuß/Sprunggelenk', 'Oberschenkel', 'Unterschenkel'];
export const SITUATION_CHECKS = Object.freeze({
  kindKnie: ['Hüft-Innenrotation im Seitenvergleich (Perthes/Epiphysenlösung)', 'Druckschmerz Tuberositas tibiae und unterer Patellapol', 'Gangbild', 'Erguss und Überwärmung', 'Temperatur und Allgemeinzustand'],
  kindBein: ['Temperatur und Allgemeinzustand', 'Gangbild und Belastbarkeit', 'Hüft-Innenrotation im Seitenvergleich', 'Ganze Extremität: Schwellung, Überwärmung, Druckschmerz', 'Apophysen (Ferse, Tuberositas) tasten'],
  kind: ['Temperatur und Allgemeinzustand', 'Inspektion: Schwellung, Rötung, Fehlstellung', 'Beweglichkeit im Seitenvergleich', 'Druckschmerz'],
  grosszehe: ['Überwärmung, Rötung und Schwellung des Großzehengrundgelenks', 'Temperatur messen', 'Haut: Verletzung als Eintrittspforte', 'Gelenkbeweglichkeit', 'Pulse und Sensibilität (v. a. bei Diabetes)'],
  ferse: ['Druckschmerz am plantaren Fersenbein-Ansatz', 'Achillessehne tasten (Ansatz, Verdickung)', 'Fersen-Kompression von seitlich', 'Tarsaltunnel (Tinel)', 'Dehnbarkeit der Wade'],
  vorfuss: ['Druckschmerz zwischen den Mittelfußköpfchen', 'Mulder-Zeichen', 'Sensibilität der Zehen', 'Vorfußstellung (Spreizfuß)'],
  instabil: ['Vordere Schublade OSG', 'Talare Aufklappbarkeit', 'Peronealsehnen tasten', 'Rückfußachse', 'Einbeinstand'],
  fussOhneUnfall: ['Inspektion: Schwellung, Rötung', 'Überwärmung und Erguss', 'Beweglichkeit oberes und unteres Sprunggelenk', 'Druckpunkte', 'Pulse und Sensibilität'],
  rueckenOhneAusstrahlung: ['Klopfschmerz der Dornfortsätze', 'LWS-Beweglichkeit', 'Neurostatus (Kraft, Reflexe, Sensibilität)', 'Lasègue'],
  entzuendung: ['Überwärmung, Rötung, Erguss', 'Temperatur messen'],
  // R10-Review F3-4/F3-9/F3-11/F3-12 (Schleife 3, KI): Kind nach Unfall, Kind am Arm (unter 6 Jahren ohne Widerstandstests),
  // Beinstelle ohne Gelenk (kein „Erguss“), ulnares Kribbeln.
  kindBeinUnfall: ['Druckpunkte an Knochen und Wachstumsfugen (Malleolen, Fibulaepiphyse, Basis MT5)', 'Fehlstellung, Schwellung', 'Gangbild und Belastbarkeit', 'Ganze Extremität untersuchen', 'Durchblutung, Motorik, Sensibilität'],
  kindArmUnfall: ['Druckpunkte Klavikula bis Hand (suprakondylär, Radiuskopf, distaler Radius)', 'Fehlstellung, Schwellung', 'Durchblutung, Motorik, Sensibilität', 'Spontanbewegung und Greifen beobachten', 'Temperatur und Allgemeinzustand'],
  kindArm: ['Temperatur und Allgemeinzustand', 'Spontanbewegung und Greifen beobachten', 'Klavikula bis Hand tasten (Druckschmerz)', 'Schwellung, Fehlstellung', 'Passive Beweglichkeit im Seitenvergleich'],
  beinWeichteil: ['Umfangsdifferenz im Seitenvergleich', 'Druckschmerz entlang der tiefen Venen', 'Überwärmung, Rötung', 'Fußpulse tasten', 'Temperatur messen'],
  ulnaris: ['Sensibilität Kleinfingerseite', 'Tinel am Sulcus ulnaris', 'Froment-Zeichen', 'Kraft der Intrinsics (Fingerspreizen)', 'HWS-Screening (C8)']
});
const CHILD_ARM = ['Schulter', 'Ellenbogen', 'Hand/Handgelenk'];
const LEG_JOINTS = ['Knie', 'Hüfte', 'Fuß/Sprunggelenk'];
function situationChecks(intake, l, region, {injured, rules = [], age = null} = {}) {
  const child = isChild(intake);
  const footPattern = locationValue(l, 'concern.footPattern') ?? [];
  const hot = (locationValue(l, 'concern.observations') ?? []).includes('rot_warm') || footPattern.includes('grosszehe_akut') || rules.some(r => ['PR3', 'PR4', 'PR5'].includes(r.id));
  let list;
  const limb = limbOfLocation(l);
  const tingle = locationValue(l, 'concern.tinglingWhere') ?? [];
  if (child && injured) list = limb === 'arm' || CHILD_ARM.includes(region) ? SITUATION_CHECKS.kindArmUnfall : SITUATION_CHECKS.kindBeinUnfall;
  else if (child && (limb === 'arm' || CHILD_ARM.includes(region))) list = age !== null && age >= 6 ? [...SITUATION_CHECKS.kind, ...(REGION_CHECKS[region] ?? []).filter(x => !/Meniskus|Instabilit|Hook|Thompson/i.test(x))] : SITUATION_CHECKS.kindArm;
  else if (child) list = region === 'Knie' ? SITUATION_CHECKS.kindKnie : CHILD_LEG.includes(region) ? SITUATION_CHECKS.kindBein : [...SITUATION_CHECKS.kind, ...(REGION_CHECKS[region] ?? []).filter(x => !/Meniskus|Instabilit|Hook|Thompson/i.test(x))];
  else if (region === 'Hand/Handgelenk' && tingle.length && tingle.every(x => x === 'hand_kleinfingerseite')) list = SITUATION_CHECKS.ulnaris;
  else if (limb === 'bein' && !LEG_JOINTS.includes(region) && !injured) list = SITUATION_CHECKS.beinWeichteil;
  else if (region === 'Fuß/Sprunggelenk') list = footPattern.includes('grosszehe_akut') ? SITUATION_CHECKS.grosszehe : footPattern.includes('erste_schritte') ? SITUATION_CHECKS.ferse
    : footPattern.includes('vorfuss_brennen') ? SITUATION_CHECKS.vorfuss : footPattern.includes('umknicken_oft') ? SITUATION_CHECKS.instabil : injured ? REGION_CHECKS[region] : SITUATION_CHECKS.fussOhneUnfall;
  else if (region === 'Rücken' && !(l.radiatesTo ?? []).length && !injured) list = SITUATION_CHECKS.rueckenOhneAusstrahlung;
  else list = REGION_CHECKS[region] ?? [];
  // Bei Entzündungszeichen bzw. Infekt-Regel zuerst Überwärmung und Temperatur (Reihenfolge nach der ausgelösten Regel).
  // R10-Review F3-4: Kind nach Unfall – Fraktur/Fuge zuerst; „Temperatur“ rückt über die PR3-Regel unter die ersten drei.
  if (child && injured) return [...list];
  return hot && !list.some(x => /Überwärmung/.test(x)) ? [...SITUATION_CHECKS.entzuendung, ...list] : hot ? [...list.filter(x => /Überwärmung|Temperatur/.test(x)), ...list.filter(x => !/Überwärmung|Temperatur/.test(x))] : [...list];
}
// Differenzialfelder des Fachgremiums ohne Eintrag in der Wissensbasis (KI-Festlegung R10). Eine Liste der Wissensbasis
// (kb.notCovered[Region]) hat Vorrang. Gesperrte und abgelaufene Einträge nennt der Rahmen gesondert.
export const NOT_COVERED = Object.freeze({
  Knie: ['Kniescheibe/patellofemoral', 'Pes anserinus/Bursa', 'Baker-Zyste', 'Bandverletzung', 'Arthritis/Gicht', 'fortgeleiteter Hüft- oder LWS-Schmerz'],
  Schulter: ['Omarthrose', 'AC-Gelenk', 'Instabilität', 'Kalkschulter', 'fortgeleiteter HWS-Schmerz'],
  Hüfte: ['Trochanterschmerz', 'FAI/Labrum', 'fortgeleiteter LWS-/ISG-Schmerz', 'Leistenhernie', 'Gefäßursache'],
  Rücken: ['Fraktur/Osteoporose', 'Tumor/Infekt (nur Praxisregeln)', 'ISG'],
  Nacken: ['Myelopathie (nur Praxisregeln)', 'Facettengelenke'],
  'Hand/Handgelenk': ['Rhizarthrose', 'Tendovaginitis stenosans', 'Ulnaris-Kompression', 'fortgeleiteter HWS-Schmerz'],
  Ellenbogen: ['Epicondylopathie', 'Bursitis', 'Sulcus-ulnaris-Syndrom', 'distale Bizepssehne'],
  'Fuß/Sprunggelenk': ['Bandverletzung/Fraktur', 'Plantarfasziitis', 'Achillessehne', 'Arthrose']
});

// Kurzwerte der Antwort-Chips (Laienangabe bleibt Laienangabe; der Wortlaut steht im Tooltip).
const CHIP_SHORT = Object.freeze({
  'concern.since': {heute_gestern: 'seit heute/gestern', tage: 'seit Tagen', wochen: 'seit Wochen', monate: 'seit Monaten', laenger: 'seit länger'},
  'concern.course': {besser: 'besser geworden', gleich: 'gleich geblieben', schlechter: 'zunehmend', wechselnd: 'wechselnd'},
  'concern.onset': {ploetzlich: 'plötzlich begonnen', allmaehlich: 'allmählich begonnen'},
  'concern.triggers': {bewegung: 'Bewegungsschmerz', belastung: 'Belastungsschmerz', nach_belastung: 'nach Belastung', ruhe: 'Ruheschmerz', nachts: 'Nachtschmerz', morgens: 'morgens', anlaufen: 'Anlaufschmerz', ohne: 'ohne Anlass'},
  'concern.observations': {schwellung: 'geschwollen', wegknicken: 'knickt weg', haengenbleiben: 'bleibt hängen', streckt_nicht: 'lässt sich nicht ganz strecken', steif_morgens: 'morgens steif', kribbeln: 'Kribbeln/taub', kraft_weniger: 'schwächer', rot_warm: 'rot/warm'},
  'concern.stiffnessDuration': {kurz: 'morgens steif < 30 min', lang: 'morgens steif > 30 min'},
  'concern.walkingStop': {stehen_reicht: 'Gehpause: Stehen reicht', hinsetzen_vorbeugen: 'Gehpause: setzen/vorbeugen', muss_nicht_anhalten: 'geht ohne Pause'},
  'concern.relief': {ruhe: 'Ruhe', bewegung: 'Bewegung', waerme: 'Wärme', kaelte: 'Kühlen', medikament: 'Schmerzmittel', sitzen_vorbeugen: 'Hinsetzen/Vorbeugen', ausschuetteln: 'Ausschütteln', keine: 'nichts'},
  // R10-Review DR10-1: Antworten des Unterscheidungsbildschirms als Laienangabe (Wortlaut im Tooltip).
  'concern.kneePattern': {anlauf: 'erste Schritte nach Sitzen schmerzhaft', vorne_sitzen: 'vorn an der Kniescheibe, treppab/Sitzen', drehen: 'Schmerz beim Drehen auf dem Bein', kniescheibe_raus: 'Kniescheibe schon herausgesprungen'},
  'concern.shoulderPattern': {auch_mit_hilfe_nicht: 'Arm auch mit Hilfe nicht höher', nicht_halten: 'Arm heben ja, oben halten nein', rausrutschen: 'Gefühl, Schulter rutscht heraus', nachts_liegen: 'Liegen auf der Seite nachts schmerzhaft'},
  'concern.hipPattern': {anlauf: 'erste Schritte nach Sitzen schmerzhaft', seitlage: 'Liegen auf der Seite nicht möglich', auto: 'Ein-/Aussteigen ins Auto schwer'},
  'concern.backLegPattern': {bein: 'Bein > Rücken', ruecken: 'Rücken > Bein', gleich: 'Bein = Rücken'},
  'concern.neckPattern': {ungeschickt: 'Hände ungeschickter', gang_unsicher: 'Gang unsicherer'},
  'concern.handPattern': {nachts_einschlafen: 'Hand schläft nachts ein, Ausschütteln hilft', schnappen: 'Finger schnappt/bleibt gebeugt', daumenwurzel: 'Daumenwurzel schmerzt beim Greifen', knoten: 'Knoten/Strang in der Handfläche'},
  'concern.elbowPattern': {beule_hinten: 'weiche Beule hinten', streckt_nicht: 'Arm nicht ganz zu strecken', greifen_aussen: 'außen Schmerz beim Greifen/Heben'},
  'concern.footPattern': {erste_schritte: 'erste Schritte morgens: Ferse', vorfuss_brennen: 'Brennen zwischen den Zehen', umknicken_oft: 'knickt immer wieder um', grosszehe_akut: 'Großzeh plötzlich rot, heiß, dick'},
  'concern.rotation': {hinterkopf: 'Hinterkopf greifen schwerer', ruecken: 'hinter den Rücken greifen schwerer'},
  'concern.downhill': {bergab: 'bergab schwerer', bergauf: 'bergauf schwerer', gleich: 'bergauf = bergab'},
  // R10-Review DR10-11: Hergang ohne Ich-Form, Erkrankungen und Blutverdünnung als Kurzwort.
  'concern.injuryHow': {verdreht: 'verdreht/umgeknickt', gestuerzt: 'gestürzt', schlag: 'Schlag/angestoßen', heben: 'beim Heben/Auffangen', ausgerenkt: 'herausgesprungen', knall: 'Knall/Reißen', anderes: 'anders'},
  'concern.conditionKinds': {diabetes: 'Diabetes', rheuma: 'Rheuma/entzündliche Gelenkerkrankung', osteoporose: 'Osteoporose', krebs: 'Krebs (jetzt/früher)', abwehr: 'Abwehrschwäche', blutung_thrombose: 'Blutungs-/Thromboseneigung',
    niere: 'Nierenerkrankung', magen: 'Magengeschwür/-blutung', andere: 'andere', keine: 'nein, keine davon'},
  'concern.bloodThinnerKind': {tabletten: 'Tabletten', spritzen: 'Spritzen', ass: 'ASS täglich', name_unbekannt: 'Name unbekannt'}
});
// R10-Review DR2-11: Anzeigename eines Abklärungspfads kurz (Wortlaut der Wissensbasis bleibt im Eintrag).
const DISPLAY_NAME = Object.freeze({'knie-abklaeren': 'Geschwollenes/warmes Knie bzw. nach Unfall (Pfad DGOU)'});
const INJURY_WHEN_SHORT = Object.freeze({heute_gestern: 'Unfall heute/gestern', tage: 'Unfall ≤ 7 Tage', wochen: 'Unfall vor 1–6 Wochen', laenger: 'Unfall > 6 Wochen'});
const ACTIVITY_SHORT = Object.freeze({ueberkopf: 'Überkopf', treppe: 'Treppe', aufstehen: 'Aufstehen', sitzen: 'Sitzen', stehen: 'Stehen', liegen: 'Liegen', knien: 'Knien', greifen: 'Greifen', tragen: 'Tragen', schreiben: 'Schreiben', anziehen: 'Anziehen'});
const STATUS_SHORT = Object.freeze({schwerer: 'schwerer', nicht_moeglich: 'geht nicht', geht_wie_frueher: 'wie früher', mache_ich_nicht: 'macht sie/er nicht', unbekannt: 'unsicher'});
const NEG_SHORT = Object.freeze({'concern.observations': 'nichts davon bemerkt', 'concern.childFunction': 'nichts aufgefallen', 'concern.triggers': 'kein Auslöser',
  ...Object.fromEntries(PATTERN_FIELDS.map(f => [f, `${PORTAL_FIELDS[f]?.short ?? 'Muster'}: nichts davon`])), 'concern.rotation': 'Hinterkopf/Rücken greifen wie früher'});
const UNSURE_STATES = ['unbekannt', 'schwer_zu_beschreiben', 'uebersprungen', 'wechselnd'];
const CHIP_TONE = Object.freeze({beantwortet: 'val', verneint: 'neg', nicht_beobachtet: 'neg', unbekannt: 'open', schwer_zu_beschreiben: 'open', uebersprungen: 'open', wechselnd: 'open', trifft_nicht_zu: 'neg', nicht_beantwortet: 'na', nicht_erfragt: 'na'});
const plain = text => String(text ?? '').replace(/,? zum Beispiel.*$/i, '').replace(/\s*\(z\. ?B\.[^)]*\)/g, '').trim();
// Satzartige Optionen klein, Orte und Namen (z. B. „Unterschenkel oder Wade“) unverändert.
const KEEP_CASE = ['concern.tinglingWhere'];
const optShort = (field, value) => CHIP_SHORT[field]?.[value] ?? (KEEP_CASE.includes(field) ? plain(optionLabel(field, value)) : lower(plain(optionLabel(field, value))));
const listShort = (field, values) => [...new Set((Array.isArray(values) ? values : [values]).filter(v => v !== null && v !== undefined && (v !== 'keine' || field === 'concern.conditionKinds')).map(v => optShort(field, v)))].join(', ');
const nameOf = item => String(item?.short ?? item?.label ?? '').split(/ – | \(/)[0].trim();
const EXAM = /(untersuch|test\b|-test|prüfen|beweglichkeit|status|gangbild|erguss|überwärmung|bandstabilität|meniskuszeichen|beinachse|mitbeurteilen|abgrenzen|schmerzhafter bogen|atrophie|tasten|messen)/i;
const NOT_EXAM = /(röntgen|\bmrt\b|bildgebung|elektroneuro|punktion|labor|serolog|berufskrankheit|differenzialdiagnosen|erfragen|unfallmechanismus|unfallhergang|voroperation|vorstellung|zusammenhang|leitlinie|anamnese)/i;
const upperFirst = text => String(text ?? '').replace(/^\p{Ll}/u, c => c.toUpperCase());
export const UNCOVERED_LABEL = 'Nicht von der Wissensbasis abgedeckt';
// R10-Review DA3-6: beim Trauma gleichrangig zu den Erklärungen formuliert.
export const UNCOVERED_LABEL_INJURY = 'Nicht in der Wissensbasis, durch Angaben gestützt';
export const CHILD_FRAME = 'Wissensbasis gilt nicht für Kinder und Jugendliche (Einträge erst ab 18 Jahren) – keine Entwarnung';
const DEFAULT_KB_MIN_AGE = 18;
// R10-Review DR10-4: Prüfpunkt ohne Fremdverweise („(Frage 3)“, „; Frage 8“, Seitenangaben) – die Fundstelle steht in der Herkunft.
export const cleanCheck = text => upperFirst(String(text ?? '').replace(/\s*\((?:Frage|S\.|PDF S\.)[^)]*\)/g, '').replace(/;\s*Frage \d+/g, '').replace(/\s*\(z\. ?B\.\s*([^)]*)\)/g, ': $1').replace(/\s+/g, ' ').replace(/\.$/, '').trim());
// Begriffsschlüssel für nahezu gleiche Untersuchungsschritte (z. B. „Aktive und passive Beweglichkeit … messen“ und „… unterscheiden“).
const CHECK_CONCEPTS = [['beweglich', /beweglichkeit|neutral-null|bewegungsausma/i], ['achse', /beinachse|\bachse\b/i], ['seitenband', /varus-|valgusstabil|seitenband|außen- und innenband/i],
  ['band', /bandstabil|lachman|schublade|pivot/i], ['meniskus', /meniskus|mcmurray|thessaly/i], ['erguss', /erguss/i], ['neuro', /neurolog|neurostatus/i], ['gang', /gangbild|gangart/i],
  ['hws', /halswirbels|hws/i], ['lasegue', /lasègue|lasegue/i], ['phalen', /phalen|tinel/i], ['thenar', /thenar|daumenballen/i], ['kraft', /kraftpr|kraft je|kraft und stab/i], ['painful', /painful arc|schmerzhafter bogen/i]];
const checkConcept = text => (CHECK_CONCEPTS.find(([, re]) => re.test(text)) ?? [String(text).toLowerCase().replace(/[^a-zäöüß]/g, '').slice(0, 24)])[0];
// Klärungsschritte einer Quelle → Untersuchungspunkte (Gruppen; eine Aufzählung nach „Untersuchung …:“ wird je Schritt zerlegt).
// Bildgebung, Labor, Punktion und Gesprächsinhalte bleiben in der Tabelle der Erklärung (keine Anordnung durch die Software).
export function examStepsOf(clarify) {
  const groups = [];
  for (const sentence of clarify ?? []) {
    const s = String(sentence).trim().replace(/\.$/, '');
    const list = /^Untersuchung[^:]*:\s*(.+)$/i.exec(s);
    if (list) { groups.push(list[1].split(/,\s+/).map(x => upperFirst(x.trim())).filter(Boolean)); continue; }
    for (const clause of s.split(/;\s+/)) if (EXAM.test(clause) && !NOT_EXAM.test(clause)) groups.push([upperFirst(clause.trim())]);
  }
  return groups;
}
// Kurzbezeichnung einer Quelle („DGOU 187-050“, „ESSKA 2020“); Fundstelle bleibt eigenes Feld.
export function sourceShort(source) {
  if (!source) return null;
  const abbr = (/\(([A-ZÄÖÜ]{2,}[A-ZÄÖÜa-z-]*)\)/.exec(String(source.publisher ?? '')) ?? /^([A-ZÄÖÜ]{3,})\b/.exec(String(source.publisher ?? '')) ?? [])[1] ?? null;
  const num = (/AWMF\s+(\S+)/.exec(String(source.registry ?? '')) ?? [])[1] ?? null;
  const year = (/(\d{4})/.exec(String(source.date ?? '')) ?? [])[1] ?? null;
  if (num) return `${abbr ?? 'AWMF'} ${num}`;
  if (abbr) return `${abbr}${year ? ` ${year}` : ''}`;
  return String(source.title ?? '').split(/[:(]/)[0].trim().slice(0, 40) || null;
}

// Antwort-Chip: Kurzwert (sichtbar) + Frage, Originalantwort, Zustand, Regel und letzter Eintrag im Antwortprotokoll (Tooltip).
function chipFactory(intake, plan, skipped) {
  const items = new Map(plan.items.map(x => [x.key, x]));
  const logs = new Map();
  for (const e of intake?.prep?.answerLog ?? []) logs.set(e.key, e);
  const corrections = new Map(correctionsOf(intake).map(c => [c.key, c.steps]));
  const child = isChild(intake);
  return (key, text, {tone = null, answer = null, state = null, question = null} = {}) => {
    const p = key ? parseKey(key) : null;
    const item = key ? items.get(key) ?? null : null;
    const tx = !key ? {state: state ?? 'beantwortet', text: answer ?? text} : item || p?.field === 'concern.locations' ? keyText(intake, key, {skipped, labels: DOCTOR_STATE_TEXT}) : {state: 'nicht_erfragt', text: STATE_TEXT.nicht_erfragt};
    const st = state ?? tx.state;
    const last = key ? logs.get(key) : null;
    return {key: key ?? null, field: p?.field ?? null, short: text, state: st, stateText: DOCTOR_STATE_TEXT[st] ?? st, tone: tone ?? CHIP_TONE[st] ?? 'open',
      question: question ?? (p ? (child && CHILD_LABELS[p.field]) || PORTAL_FIELDS[p.field]?.label || short(p.field) : null),
      answer: answer ?? tx.text, rule: item?.rule ?? null, tier: item?.tier ?? null, at: last?.at ?? null, mode: last?.mode ?? null, corrected: key ? corrections.get(key) ?? null : null};
  };
}

// Leitbefund einer Stelle: ein Satz aus Antwort-Chips. Nicht Erfragtes fehlt (steht unter „Im Gespräch klären“), Unsicheres heißt „unsicher“,
// Verneintes steht ausdrücklich da. Seit/Verlauf der Hauptbeschwerde stehen schon im Hauptanliegen und werden nicht wiederholt.
function leadOf(intake, l, {chip, asked, skipped, main, injured}) {
  const out = [];
  const K = f => locationKey(l.id, f);
  const t = key => keyText(intake, key, {skipped, labels: DOCTOR_STATE_TEXT});
  const field = (f, render, {neg = null} = {}) => {
    const key = K(f);
    if (!asked.has(key)) return;
    const x = t(key);
    if (x.state === 'beantwortet') { const s = render(locationValue(l, f)); if (s) out.push(chip(key, s)); }
    else if (['verneint', 'nicht_beobachtet'].includes(x.state)) out.push(chip(key, neg ?? NEG_SHORT[f] ?? `${lower(short(f))}: verneint`));
    else if (UNSURE_STATES.includes(x.state)) out.push(chip(key, `${short(f)}: ${x.state === 'uebersprungen' ? 'übersprungen' : x.state === 'wechselnd' ? 'wechselnd' : 'unsicher'}`));
  };
  if (!main) { field('concern.since', v => optShort('concern.since', v)); field('concern.course', v => optShort('concern.course', v)); }
  // Unfall an der Stelle (Wortlaut wie bisher an der Stellenkarte, R9-Review D9-6: Hergang nicht abschneiden).
  if (injured.includes(l.id)) {
    const when = t(K('concern.injuryWhen'));
    const how = t(K('concern.injuryHow'));
    const fresh = ['heute_gestern', 'tage'].includes(locationValue(l, 'concern.injuryWhen'));
    // R10-Review DR2-8: kurz („Unfall ≤ 7 Tage“); Zeitpunkt und Hergang im Tooltip (Kopfzeile nennt den Hergang schon).
    out.push(chip(K('concern.injuryWhen'), INJURY_WHEN_SHORT[locationValue(l, 'concern.injuryWhen')] ?? `Unfall: ${lower(when.text)}`, {tone: fresh ? 'urgent' : 'pos', answer: `${when.text}; Hergang: ${how.state === 'beantwortet' ? listShort('concern.injuryHow', locationValue(l, 'concern.injuryHow')) : how.text}`}));
  } else if (asked.has(caseKey('concern.injuryAny'))) {
    // An der Hauptbeschwerde steht „Unfall nein“ schon als Chip im Kopf; „weiß nicht“ (F2-6) steht an jeder Stelle im Leitbefund.
    const any = t(caseKey('concern.injuryAny'));
    if (!main && (any.state === 'verneint' || (any.state === 'beantwortet' && intake?.concern?.injuryAny === 'nein'))) out.push(chip(caseKey('concern.injuryAny'), 'kein Unfall', {tone: 'neg'}));
    else if (UNSURE_STATES.includes(any.state)) out.push(chip(caseKey('concern.injuryAny'), 'Unfall: unklar', {tone: 'open'}));
  }
  // R10-Review DR10-1: Antworten des Unterscheidungsbildschirms (Muster der Region, bedingt Drehbeweglichkeit und bergab) direkt nach dem Unfall.
  const pattern = PATTERN_BY_REGION[regionOfDetailLocation(l)] ?? null;
  if (pattern) field(pattern, v => listShort(pattern, v));
  field('concern.rotation', v => listShort('concern.rotation', v));
  field('concern.downhill', v => optShort('concern.downhill', v));
  field('concern.onset', v => optShort('concern.onset', v));
  // R10-Review F2-5: Bei „seit heute/gestern“ (ohne Unfall) wird der Beginn bewusst nicht gefragt – frisch, nicht „nicht erfragt“.
  if (onsetCoveredBySince(intake, l, asked) && !injured.includes(l.id)) out.push(chip(K('concern.since'), 'Beginn: frisch (seit heute/gestern)', {question: 'Seit wann? (Beginn bei frischen Beschwerden nicht gesondert gefragt)', answer: 'seit heute oder gestern'}));
  field('concern.triggers', v => listShort('concern.triggers', v));
  field('concern.childFunction', v => listShort('concern.childFunction', v).replace(/\bes /g, ''));
  // Morgensteife und Kribbeln mit Dauer bzw. Ort als eigener Chip (nicht doppelt).
  const detailed = [['steif_morgens', 'concern.stiffnessDuration'], ['kribbeln', 'concern.tinglingWhere']].filter(([, f]) => asked.has(K(f)) && t(K(f)).state === 'beantwortet').map(([v]) => v);
  field('concern.observations', v => listShort('concern.observations', (v ?? []).filter(x => !detailed.includes(x))), {neg: 'nichts davon bemerkt'});
  if ((locationValue(l, 'concern.observations') ?? []).includes('steif_morgens')) field('concern.stiffnessDuration', v => optShort('concern.stiffnessDuration', v));
  if ((locationValue(l, 'concern.observations') ?? []).includes('kribbeln')) field('concern.tinglingWhere', v => `Kribbeln: ${listShort('concern.tinglingWhere', v)}`);
  // Ausstrahlung (Körperkarte, Frage R2).
  // Review PR2-1/Fixer A: „strahlt aus“ ohne Ziel – grobe Richtung (concern.radiationReach), Reichweite offen (Gesprächsfrage).
  const reachless = l.radiation === 'ja' && !l.radiatesTo?.length;
  // R10-Review DA3-11: Zonenname klein im Satz („strahlt bis rechte Wade“).
  const rad = l.radiatesTo?.length ? `strahlt bis ${l.radiatesTo.map(z => zoneById(z)?.label).filter(Boolean).map(lower).join(', ')}` : l.radiation === 'nein' ? 'keine Ausstrahlung' : l.radiation === 'unbekannt' ? 'Ausstrahlung: unsicher'
    : reachless ? lower(radiationReachLabel(locationValue(l, 'concern.radiationReach'))) : null;
  if (rad) out.push(chip(caseKey('concern.locations'), rad, {answer: rad, state: l.radiation === 'nein' ? 'verneint' : l.radiation === 'unbekannt' ? 'unbekannt' : 'beantwortet', question: 'Strahlt es in andere Bereiche aus? (Körperkarte)'}));
  // Alltag: höchstens zwei Einschränkungen („geht nicht“ zuerst), Rest als Zahl.
  const acts = (locationValue(l, 'concern.activities') ?? []).filter(a => ['nicht_moeglich', 'schwerer'].includes(a.status)).sort((a, b) => (a.status === 'nicht_moeglich' ? -1 : 0) - (b.status === 'nicht_moeglich' ? -1 : 0));
  if (acts.length && asked.has(K('concern.activities'))) out.push(chip(K('concern.activities'), `${acts.slice(0, 2).map(a => `${ACTIVITY_SHORT[a.activity] ?? plain(optionLabel('concern.activities', a.activity))} ${STATUS_SHORT[a.status]}`).join(', ')}${acts.length > 2 ? ` (+${acts.length - 2})` : ''}`));
  field('concern.walkingStop', v => optShort('concern.walkingStop', v));
  field('concern.relief', v => `hilft: ${listShort('concern.relief', v)}`, {neg: 'nichts hilft'});
  return out;
}

// Beginn durch „seit heute/gestern“ gedeckt (Frage M1 entfällt dann im Patientenpfad).
const sinceOf = (intake, l) => locationValue(l, 'concern.since') ?? (l === mainLocation(intake?.concern?.locations) ? intake?.concern?.since : null);
function onsetCoveredBySince(intake, l, asked) {
  return sinceOf(intake, l) === 'heute_gestern' && !asked.has(locationKey(l.id, 'concern.onset'));
}
// R10-Review DR2-11: Patientenwortlaut im Regeltext ohne Ich-Form (Hergang als Kurzwort wie an den Antwort-Chips).
export function doctorRuleText(text) {
  let out = String(text ?? '');
  for (const o of PORTAL_FIELDS['concern.injuryHow']?.options ?? []) if (CHIP_SHORT['concern.injuryHow'][o.value]) out = out.split(o.label).join(CHIP_SHORT['concern.injuryHow'][o.value]);
  return out;
}
// Zeile einer Erklärung → Antwortschlüssel der Stelle (Hauptbeschwerde-Sicht: Stellenfelder liegen an der Stelle, Unfall am Zeitpunkt).
function keyOfField(field, l, injured) {
  if (!field || field === 'identity.birthDate') return null;
  if (field === 'concern.locations') return caseKey('concern.locations');
  if (['identity.accident', 'identity.accidentDate'].includes(field)) return injured.includes(l.id) ? locationKey(l.id, 'concern.injuryWhen') : caseKey('concern.injuryAny');
  if (LOCATION_DETAIL_FIELDS.includes(field)) return locationKey(l.id, field);
  return caseKey(field);
}
const activityText = text => {
  let out = plain(String(text ?? ''));
  for (const s of ACTIVITY_STATUSES) out = out.replace(s.label, STATUS_SHORT[s.value] ?? lower(s.label));
  return out.replace(/^(.+?), zum Beispiel [^:]*:/, '$1:');
};

// R10-Review DA3-3: „Vor Spritze/Medikation“ – nur das Zusammenstellen vorhandener Angaben (Blutverdünner mit Art, Diabetes, letzte Spritze,
// Allergie, Infektzeichen, Dauermedikation) als Antwort-Chips; keine Freigabe- und keine Kontraindikationsaussage. Sichtbar bei Wunsch „Spritze“
// oder ausgelöster Regel PR8/PR14. Offene Punkte gehen als Fragen in „Im Gespräch klären“. Auswahl der Chips: KI-Festlegung, Freigabe ausstehend.
export const MEDICATION_NOTE = 'Zusammenstellung der Angaben vor Spritze/Medikation – keine Freigabe- oder Kontraindikationsaussage';
function medicationOf(intake, {plan, asked, chip, skipped, l, rules}) {
  const c = intake?.concern ?? {};
  const wish = (c.visitWish ?? []).includes('spritze');
  const meds = rules.some(r => r.id === 'PR14') || c.painMeds === 'taeglich';
  if (!wish && !rules.length) return {show: false, chips: [], open: [], rules: [], wish: false};
  const item = key => plan.items.find(x => x.key === key) ?? null;
  // Vertiefungsfrage ohne gewählte Vertiefung = nicht erfragt (wie in der Sicherheitszeile des Kopfs).
  const stateOf = key => {
    if (!asked.has(key)) return 'nicht_erfragt';
    const raw = keyText(intake, key, {skipped}).state;
    return raw === 'nicht_beantwortet' && item(key)?.tier === 'vertiefung' && (plan.depth !== 'vertiefung' || (plan.notOffered ?? []).some(x => x.key === key)) ? 'nicht_erfragt' : raw;
  };
  const chips = [];
  const open = [];
  const ask = (id, label, key, state = 'nicht_beantwortet') => open.push({id: `med-${id}`, key, field: parseKey(key)?.field ?? null, carrying: false, kind: 'vorSpritze', question: null, label, state,
    stateText: DOCTOR_STATE_TEXT[state] ?? state, chip: chip(key, label, {state, answer: DOCTOR_STATE_TEXT[state] ?? state})});
  const UNSURE = ['unbekannt', 'schwer_zu_beschreiben'];
  // Blutverdünner (Art, Name); die letzte Einnahme fragt der Pfad nie – immer offen bei „ja“.
  const btKey = caseKey('concern.bloodThinner');
  const bt = stateOf(btKey);
  if (c.bloodThinner === 'ja') {
    const kinds = (c.bloodThinnerKind ?? []).filter(v => v !== 'name_unbekannt');
    const named = Boolean(c.bloodThinnerName) || kinds.includes('ass');
    chips.push(chip(btKey, `Blutverdünner: ${[kinds.length ? listShort('concern.bloodThinnerKind', kinds) : 'Art offen', c.bloodThinnerName ? `„${c.bloodThinnerName}“` : named ? null : 'Wirkstoff offen'].filter(Boolean).join(' · ')}`, {tone: 'pos'}));
    ask('bt', named ? 'Blutverdünner: letzte Einnahme' : 'Blutverdünner: Wirkstoff, letzte Einnahme', btKey);
  } else if (bt === 'verneint' || c.bloodThinner === 'nein') chips.push(chip(btKey, 'kein Blutverdünner', {tone: 'neg'}));
  else { chips.push(chip(btKey, `Blutverdünner: ${UNSURE.includes(bt) ? 'unsicher' : bt === 'nicht_erfragt' ? 'nicht erfragt' : 'offen'}`, {state: bt})); ask('bt', 'Blutverdünner', btKey, bt); }
  // Erkrankungen: Diabetes immer; Niere, Magen und Blutungsneigung bei Dauermedikation bzw. wenn angekreuzt.
  const ckKey = caseKey('concern.conditionKinds');
  const ck = stateOf(ckKey);
  const kinds = c.conditionKinds ?? [];
  if (kinds.includes('diabetes')) chips.push(chip(ckKey, 'Diabetes', {tone: 'pos'}));
  else if (kinds.includes('keine')) chips.push(chip(ckKey, 'kein Diabetes', {tone: 'neg'}));
  else if (kinds.length) chips.push(chip(ckKey, 'Diabetes nicht angekreuzt', {tone: 'na', state: 'beantwortet'}));
  else { chips.push(chip(ckKey, `Erkrankungen: ${ck === 'nicht_erfragt' ? 'nicht erfragt' : UNSURE.includes(ck) ? 'unsicher' : 'offen'}`, {state: ck})); ask('ck', 'Erkrankungen (Diabetes, Abwehrschwäche)', ckKey, ck); }
  for (const v of ['niere', 'magen', 'blutung_thrombose', 'abwehr']) if (kinds.includes(v) && (meds || v === 'abwehr' || v === 'blutung_thrombose')) chips.push(chip(ckKey, optShort('concern.conditionKinds', v), {tone: 'pos'}));
  // R11 (P11-4): Kortison bzw. Abwehrschwäche aus den Zusatzfragen (R6) – vor Kortison-Injektion relevant.
  for (const v of ['kortison', 'abwehr']) if ((c.backSigns ?? []).includes(v) && !kinds.includes('abwehr')) chips.push(chip(caseKey('concern.backSigns'), R6_CONDITION[v], {tone: 'pos'}));
  // Schmerzmittel (Dauermedikation) nur, wenn für die Medikation relevant.
  if (meds) {
    const pmKey = caseKey('concern.painMeds');
    const kind = (c.painMedKind ?? []).length ? ` (${(c.painMedKind ?? []).map(v => TERMIN_SHORT['concern.painMedKind'][v] ?? v).join(', ')})` : '';
    chips.push(chip(pmKey, `Schmerzmittel ${TERMIN_SHORT['concern.painMeds'][c.painMeds] ?? 'offen'}${kind}`, {tone: c.painMeds === 'taeglich' ? 'pos' : 'val'}));
  }
  // Letzte Spritze (Zeitband) an der Stelle, an der „Bisher gemacht“ gefragt wurde.
  const at = a2Location(intake) ?? l;
  const tried = locationValue(at, 'concern.treatmentsTried') ?? [];
  if (tried.includes('spritze')) {
    const ijKey = locationKey(at.id, 'concern.injectionWhen');
    const when = locationValue(at, 'concern.injectionWhen');
    chips.push(chip(ijKey, `letzte Spritze ${when ? TERMIN_SHORT['concern.injectionWhen'][when] ?? optShort('concern.injectionWhen', when) : 'Zeitpunkt offen'}`, {tone: 'pos'}));
    ask('ij', 'Bisherige Spritzen: Mittel, Anzahl', ijKey);
  } else if (wish && tried.length) chips.push(chip(locationKey(at.id, 'concern.treatmentsTried'), 'bisher keine Spritze', {tone: 'neg'}));
  // Allergie.
  const alKey = caseKey('concern.allergies');
  const al = stateOf(alKey);
  if (c.allergies?.state === 'keine' || al === 'verneint') chips.push(chip(alKey, 'keine Allergie', {tone: 'neg'}));
  else if (c.allergies?.state === 'bekannt') chips.push(chip(alKey, `Allergie: ${c.allergies.text ? `„${c.allergies.text}“` : (c.allergyKinds ?? []).length ? listShort('concern.allergyKinds', c.allergyKinds) : 'ja'}`, {tone: 'pos'}));
  else { chips.push(chip(alKey, `Allergie: ${UNSURE.includes(al) ? 'unsicher' : al === 'nicht_erfragt' ? 'nicht erfragt' : 'offen'}`, {state: al})); ask('al', 'Allergien', alKey, al); }
  // Infektzeichen nur, wenn angegeben (Fieber; rot/warm an der Stelle).
  if ((c.urgentSigns ?? []).includes('fieber')) chips.push(chip(caseKey('concern.urgentSigns'), 'Fieber', {tone: 'urgent'}));
  if ((locationValue(l, 'concern.observations') ?? []).includes('rot_warm')) chips.push(chip(locationKey(l.id, 'concern.observations'), 'rot/warm an der Stelle', {tone: 'urgent'}));
  return {show: true, wish, chips, open, rules, note: MEDICATION_NOTE, origin: ASSESSMENT_ORIGIN};
}

// Einordnung einer Stelle. ctx: {patient, date, urgentAcknowledged, plan?, praxisregeln?, op?, kb?}. Ergebnis siehe docs/API.md (Runde 10).
export function locationAssessment(intake, locationId, ctx = {}) {
  const locations = orderedLocations(intake);
  const l = locations.find(x => x.id === locationId);
  if (!l) return null;
  const kb = ctx.kb ?? KNOWLEDGE_BASE;
  const plan = ctx.plan ?? prepPlan(intake, {escalated: (intake?.flags ?? []).some(f => f.code === 'dringlich')});
  const asked = new Set(plan.items.map(x => x.key));
  const skipped = new Set(intake?.prep?.skipped ?? []);
  const main = l === mainLocation(intake?.concern?.locations);
  const injured = injuredLocationIds(intake);
  const chip = chipFactory(intake, plan, skipped);
  const region = regionOfDetailLocation(l) ?? null;

  // 1. Leitbefund
  const lead = leadOf(intake, l, {chip, asked, skipped, main, injured});

  // 2. Zuerst ausschließen: Warnzeichen (an der Hauptbeschwerde), Praxisregeln dieser Stelle (fallbezogene an der Hauptbeschwerde), OP-Hinweise.
  const first = [];
  const level = (intake?.flags ?? []).find(f => f.code === 'dringlich' && f.level);
  const signs = (intake?.concern?.urgentSigns ?? []).filter(x => !['keine', 'unbekannt'].includes(x));
  if (main && (level || signs.length)) first.push({kind: 'warnzeichen', id: level ? `Stufe ${level.level === 'sofort' ? '1' : '2'}` : 'Warnzeichen', text: doctorSignText(signs) || 'Warnzeichen angekreuzt', urgent: true, basis: 'lokal'});
  else if (main && answerStateOf(intake, 'concern.urgentSigns') === 'unbekannt') first.push({kind: 'warnzeichen', id: 'Warnzeichen', text: 'Warnzeichenfrage mit „weiß ich nicht“ beantwortet', urgent: true, open: true, basis: 'lokal'});
  const rules = (ctx.praxisregeln ?? practiceRuleHits(intake).map(x => ({...x, text: doctorRuleText(x.text)}))).filter(r => r.locationId === l.id || (!r.locationId && main));
  const ruleItem = r => ({kind: 'praxisregel', id: r.id, text: r.text, locationId: r.locationId ?? null, urgent: Boolean(r.urgent), today: Boolean(r.today), basis: 'praxisregel'});
  // R10-Review DA3-2: nur Regeln mit Ausschlussziel unter „Zuerst ausschließen“; Untersuchungsaufträge und Medikationssicherheit eigene Zeilen.
  for (const r of rules.filter(x => !EXAM_RULES.includes(x.id) && !MEDICATION_RULES.includes(x.id))) first.push(ruleItem(r));
  // R10-Review F3-17: PR12 und PR13 bzw. PR15 und PR9 an derselben Stelle als eine Zeile (beide Langtexte im Popover).
  for (const [a, b] of [['PR13', 'PR12'], ['PR15', 'PR9']]) {
    const ia = first.findIndex(x => x.id === a);
    const ib = first.findIndex(x => x.id === b);
    if (ia === -1 || ib === -1) continue;
    const A = first[ia];
    const B = first[ib];
    first[ia] = {...A, id: `${a} · ${b}`, ids: [a, b], text: `${a}: ${A.text} — ${b}: ${B.text}`, short: null, merged: [A, B], urgent: A.urgent || B.urgent, today: A.today || B.today};
    first.splice(ib, 1);
  }
  const examRules = rules.filter(x => EXAM_RULES.includes(x.id)).map(ruleItem);
  const op = ctx.op ?? opSection(intake, {date: ctx.date ?? null, patient: ctx.patient ?? null});
  const opHints = (op?.hints ?? []).filter(x => x.locationId === l.id).map(hint => ({kind: 'op', id: hint.id, text: hint.text, short: hint.short, basis: hint.basis === 'praxisregel' ? 'praxisregel' : 'kientwurf'}));
  const medication = main ? medicationOf(intake, {plan, asked, chip, skipped, l, rules: rules.filter(x => MEDICATION_RULES.includes(x.id)).map(ruleItem)}) : null;

  // 3. Mögliche Erklärungen (immer ausgewertet; Namen nur nach Kenntnisnahme der Warnzeichen, MD5-1).
  const view = intakeForLocation(intake, l.id);
  const res = kbHypotheses(view, kb, {patient: ctx.patient ?? null, date: ctx.date ?? null, urgentAcknowledged: true});
  const urgentFirst = Boolean(res.urgent?.length) && ctx.urgentAcknowledged !== true;
  const injuryShort = lead.find(c => /^Unfall/.test(c.short) && c.key === locationKey(l.id, 'concern.injuryWhen'))?.short ?? null;
  // Zustand einer offenen Zeile aus dem Wortlaut der Entscheidungshilfe (Erweiterung I1: row.state hat Vorrang).
  const openState = text => (/übersprungen/.test(text) ? 'uebersprungen' : /nicht erfragt/.test(text) ? 'nicht_erfragt' : /unsicher|weiß|schwer zu/.test(text) ? 'unbekannt' : /trifft nicht zu/.test(text) ? 'trifft_nicht_zu' : 'nicht_beantwortet');
  const cell = (row, column) => {
    const field = row.sourceField ?? row.field ?? null;
    const key = ['identity.accident', 'identity.accidentDate'].includes(field) || !row.answerKey ? keyOfField(field, l, injured) : row.answerKey;
    const evidence = String(row.evidence ?? row.text ?? '');
    const value = key && column !== 'offen' ? valueOfKey(intake, key) : null;
    const shortText = field === 'concern.activities' ? activityText(evidence) : field === 'identity.birthDate' ? evidence
      : ['identity.accident', 'identity.accidentDate'].includes(field) && injuryShort && column !== 'offen' ? injuryShort
        : CHIP_SHORT[field] && value !== null && value !== undefined && column !== 'offen' ? listShort(field, value) || null : null;
    const offen = column === 'offen' ? {state: row.state ?? openState(evidence)} : {};
    const base = key ? chip(key, shortText ?? (column === 'offen' ? `${short(field)}: ${evidence.split(': ').pop()}` : evidence.replace(/^[^:]+:\s*/, '')), {...offen, ...(column === 'offen' ? {answer: evidence.split(': ').pop()} : {})})
      : chip(null, evidence, {question: field === 'identity.birthDate' ? 'Alter (aus dem Geburtsdatum, lokal berechnet)' : null, state: column === 'offen' ? 'nicht_beantwortet' : 'beantwortet'});
    const shortClean = column === 'offen' ? activityText(base.short) : base.short.length > 64 ? `${base.short.slice(0, 62).replace(/[\s,]+\S*$/, '')} …` : base.short;
    return {criterion: row.criterion ?? row.label ?? null, basis: row.basis ?? null, state: row.state ?? (column === 'offen' ? base.state : column === 'dagegen' ? 'spricht_dagegen' : 'spricht_dafuer'), chip: {...base, short: shortClean}};
  };
  // Dieselbe Antwort je Zeile höchstens einmal (Fachgremium 4.1 Nr. 3): Kriterien mit gleichem Schlüssel zusammenfassen.
  const merge = cells => {
    const out = [];
    for (const c of cells) {
      const same = c.chip.key ? out.find(x => x.chip.key === c.chip.key) : null;
      if (same) { if (c.criterion && !same.criteria.includes(c.criterion)) same.criteria.push(c.criterion); same.ki = same.ki && c.basis === 'ki-vorschlag'; continue; }
      out.push({criteria: c.criterion ? [c.criterion] : [], ki: c.basis === 'ki-vorschlag', state: c.state, chip: c.chip});
    }
    return out;
  };
  // Durch eine andere Angabe gedeckt (R10-Analyse 5.4): Unfalldatum bei angegebenem Unfallzeitpunkt der Stelle.
  // R10-Review F2-5: ebenso der Beginn bei „seit heute/gestern“ (frisch; nicht gesondert gefragt).
  const coveredField = field => (['identity.accidentDate', 'concern.onset'].includes(field) && Boolean(locationValue(l, 'concern.injuryWhen'))) || (field === 'concern.onset' && onsetCoveredBySince(intake, l, asked));
  const entryOf = id => (kb.entries ?? []).find(e => e.id === id) ?? null;
  // Offene Alltagszeile: welche Tätigkeit (Kriterium der Wissensbasis), z. B. „Anziehen: nicht erfragt“ statt „Alltag: nicht erfragt“.
  const withActivity = (entryId, row) => {
    if (row.field !== 'concern.activities' || !Array.isArray(row.criteria) || !row.criteria.length) return row;
    const crit = (entryOf(entryId)?.criteria ?? []).find(c => row.criteria.includes(c.id) && c.test?.activity);
    if (!crit) return row;
    const name = ACTIVITY_SHORT[crit.test.activity] ?? plain(optionLabel('concern.activities', crit.test.activity));
    return {...row, text: `${name}: ${String(row.text ?? '').split(': ').pop()}`, activity: name};
  };
  // Dafür-Kriterien mit Ergebnis „nein“, die nicht schon unter „dagegen“ stehen (Zustand aus der Entscheidungshilfe).
  const notMet = item => (item.criteria ?? []).filter(c => c.kind === 'for' && c.result === 'nein' && !(item.against ?? []).some(a => a.criterion === c.text))
    .map(c => ({criterion: c.text, evidence: c.evidence, sourceField: c.sourceField, answerKey: c.answerKey, basis: c.basis, state: c.state}));
  const negShort = ch => {
    if (!ch.field) return ch.short;
    if (['verneint', 'nicht_beobachtet'].includes(ch.state) && NEG_SHORT[ch.field]) return NEG_SHORT[ch.field];
    if (ch.field === 'concern.injuryAny' || ch.field === 'identity.accident') return `Unfall: ${lower(String(ch.answer ?? ch.short).replace(/^Unfall:\s*/i, ''))}`;
    if (ch.field === 'concern.urgentSigns') return 'Warnzeichen: keine angekreuzt';
    const q = short(ch.field);
    return q && !String(ch.short).toLowerCase().startsWith(String(q).toLowerCase()) ? `${q}: ${ch.short}` : ch.short;
  };
  const sourceOf = s => ({id: s.id, short: sourceShort(s), title: s.title, publisher: s.publisher, version: s.version ?? null, validity: s.validity ?? null, retrievedAt: s.retrievedAt ?? null, locator: s.locator ?? null, url: s.url ?? null,
    // R10-Review DA3-4: Pflichtangaben der Quelle (vorher nur im Abschnitt „Diagnostische Unterstützung“).
    registry: s.registry ?? null, license: s.license ?? null, licenseUrl: s.licenseUrl ?? null, copyright: s.copyright ?? null, attribution: s.attribution ?? null, changes: s.changes ?? null});
  // R10-Review DR2-1: Dieselbe Antwort steht nie zugleich unter „Dafür“ und „Dagegen“ – ein nicht erfülltes Dafür-Kriterium, dessen Antwort ein
  // anderes Kriterium belegt (andere Option derselben Frage gewählt), gilt als „nicht angegeben“ (eingeklappter Rest), nicht als Gegenangabe.
  const chipId = ch => (ch.key ? `${ch.key}|${ch.short}` : null);
  const forKeys = item => new Set((item.for ?? []).map(r => chipId(cell(r, 'dafuer').chip)).filter(Boolean));
  const notMetSplit = item => { const keys = forKeys(item); return notMet(item).map(c => (c.state !== 'nicht_angegeben' && keys.has(chipId(cell(c, 'dagegen').chip)) ? {...c, state: 'nicht_angegeben'} : c)); };
  const items = (res.items ?? []).map(item => ({
    id: item.id, name: DISPLAY_NAME[item.id] ?? nameOf(item), label: item.label, role: item.role, approval: item.approval ?? null, scope: item.scope ?? null,
    dafuer: merge((item.for ?? []).map(r => cell(r, 'dafuer'))), dagegen: merge((item.against ?? []).map(r => cell(r, 'dagegen'))), offen: merge((item.missing ?? []).filter(r => !coveredField(r.field)).map(r => cell(withActivity(item.id, r), 'offen'))),
    // Optional (Erweiterung I1): geprüft und nicht zutreffend.
    // Geprüft und nicht zutreffend (R10-Analyse 5.5): Dafür-Kriterium mit Ergebnis „nein“, das nicht schon unter „dagegen“ steht.
    // R10-Review DR10-8: bei Musterfragen „nicht angekreuzt (gewählt: …)“ statt „trifft nicht zu“.
    // R10-Review DR2-1/F2-14: nur ausdrücklich Verneintes („Nichts davon“, gegenteilige Ein-Tipp-Antwort) gilt als geprüft und nicht zutreffend;
    // der Chip nennt die Frage in Kurzform („Unfall: nein“, „Beobachtungen: nichts davon bemerkt“).
    nichtZutreffend: merge(notMetSplit(item).filter(c => c.state !== 'nicht_angegeben').map(c => cell(c, 'dagegen')))
      .map(c => ({...c, chip: {...c.chip, short: negShort(c.chip)}})),
    // Eine nur nicht angekreuzte Option einer Mehrfachauswahl ist „nicht angegeben“ – weder dafür noch dagegen (eingeklappter Rest).
    nichtAngegeben: merge(notMetSplit(item).filter(c => c.state === 'nicht_angegeben').map(c => cell(c, 'dagegen')))
      .map(c => ({...c, pattern: PATTERN_FIELDS.includes(c.chip.field), chip: {...c.chip, short: `gewählt: ${c.chip.short}`, state: 'nicht_angegeben', stateText: D_STATE_LABELS.nicht_angegeben}})),
    kontext: (item.context ?? []).map(c => { const state = c.met === true ? 'belegt' : c.state ?? 'nicht_erfragt'; return {criterion: c.criterion, met: c.met === true, state, stateText: CONTEXT_STATE_TEXT[state] ?? state}; }),
    // R10-Review DA3-4/DA3-6: Differenzialdiagnosen der Quelle (graue Zeile, ohne Bewertung) und die übrigen Klärungsschritte (Quelle und Geltungsbereich).
    dd: (item.clarify ?? []).filter(x => DD_SENTENCE.test(String(x))).map(x => String(x).replace(DD_SENTENCE, '').replace(/\.$/, '').trim()).filter(Boolean),
    clarify: (item.clarify ?? []).filter(x => !DD_SENTENCE.test(String(x))),
    pathway: isPathway(item),
    sources: (item.sources ?? []).map(sourceOf)}));

  // 3a. Nicht von der Wissensbasis abgedeckt (R10-Review DR10-2/DR10-3, Anker-Effekt): Angaben, die auf einen nicht hinterlegten Bereich
  // zeigen (Zuordnung klinisches Allgemeinwissen (KI)), mit den Chips der Angaben und – soweit eine abgerufene Quelle sie nennt – Untersuchungsschritten.
  const kiOrigin = {kind: 'ki', short: 'KI', title: KI_GENERAL, locator: null};
  const srcOrigin = (sourceId, locator) => { const src = (kb.sources ?? []).find(x => x.id === sourceId); return src ? {kind: 'quelle', short: sourceShort(src), title: src.title, locator: locator ?? null} : kiOrigin; };
  const uncovered = [];
  if (res.status !== 'nicht_anwendbar' && !urgentFirst) {
    for (const hint of (kb.uncoveredHints ?? []).filter(x => x.region === region)) {
      if (hint.injuredOnly && !injured.includes(l.id)) continue;
      if (hint.withoutInjury && injured.includes(l.id)) continue;
      const r = kbEvaluate(hint.test, view, {patient: ctx.patient ?? null, date: ctx.date ?? null});
      if (r.result !== 'ja') continue;
      const fields = (Array.isArray(hint.test.any) ? hint.test.any : [hint.test]).filter(t => kbEvaluate(t, view, {}).result === 'ja').map(t => t.field);
      const chips = fields.map(f => {
        const key = keyOfField(f, l, injured);
        const vals = (Array.isArray(locationValue(l, f)) ? locationValue(l, f) : [locationValue(l, f)]).filter(v => (Array.isArray(hint.test.any) ? hint.test.any : [hint.test]).some(t => t.field === f && (t.includesAny ?? []).includes(v)));
        return chip(key, listShort(f, vals) || short(f));
      });
      uncovered.push({id: hint.id, area: hint.area, basis: 'ki', chips,
        note: hint.note ? {text: hint.note.text, origin: srcOrigin(hint.note.sourceId, hint.note.locator)} : null,
        checks: (hint.checks ?? []).map(c => ({text: c.text, origin: c.sourceId ? srcOrigin(c.sourceId, c.locator) : kiOrigin}))});
    }
    // R10-Review DA3-13: Ort „vorne/Kniescheibe“ (Körperkarte) löst den Bereich Kniescheibe/patellofemoral ebenfalls aus, nicht nur das Muster.
    const pf = (kb.uncoveredHints ?? []).find(x => x.id === 'knie-pf');
    if (pf && region === 'Knie' && !uncovered.some(u => /Kniescheibe/.test(u.area)) && /Kniescheibe|knie-vorne/i.test(`${l.zoneId ?? ''} ${locationLabel(l) ?? ''}`)) {
      uncovered.push({id: 'knie-pf-ort', area: pf.area, basis: 'ki', chips: [chip(caseKey('concern.locations'), 'Ort: vorne/Kniescheibe', {question: 'Wo genau? (Körperkarte)', answer: locationLabel(l) ?? 'vorne am Knie', state: 'beantwortet'})],
        note: null, checks: (pf.checks ?? []).map(c => ({text: c.text, origin: c.sourceId ? srcOrigin(c.sourceId, c.locator) : kiOrigin}))});
    }
  }

  // 4. Im Termin prüfen (R10-Review DR10-4): je Erklärung 3–6 Untersuchungsschritte – zuerst die der Quelle (mit Fundstelle), sonst bzw. ergänzend
  // klinisches Allgemeinwissen (KI). Ohne Klammerverweise; nahezu gleiche Schritte über einen Begriffsschlüssel nur einmal. Gesamtliste ≤ 6, reihum
  // aus den Erklärungen (und den nicht abgedeckten Bereichen), damit jede vertreten ist.
  const perItem = new Map();
  // R10-Review F3-6: „Unfall unklar“ wie Unfall (Trauma-Druckpunkte zuerst).
  const injuryUnclear = !injured.includes(l.id) && isUnknown(intake, 'concern.injuryAny');
  const regionList = situationChecks(intake, l, region, {injured: injured.includes(l.id) || injuryUnclear, rules, age: ageOfIntake(intake, ctx)});
  for (const item of res.items ?? []) {
    const src = (item.sources ?? []).find(x => !/^Kontext/i.test(String(x.locator ?? ''))) ?? item.sources?.[0] ?? null;
    const origin = src ? {kind: 'quelle', short: sourceShort(src), title: src.title, locator: src.locator ?? null, hypothesisId: item.id} : kiOrigin;
    const list = [];
    const push = (text, o) => { const t = cleanCheck(text); if (t && !list.some(x => checkConcept(x.text) === checkConcept(t))) list.push({text: t, origin: o}); };
    for (const c of item.checks ?? []) {
      const text = typeof c === 'string' ? c : c.text ?? c.label;
      const ref = typeof c === 'object' ? c.sourceRef ?? null : null;
      const refSource = ref && typeof ref === 'object' ? (kb.sources ?? []).find(x => x.id === ref.sourceId) ?? null : null;
      const o = c?.basis === 'ki' || c?.basis === 'ki-vorschlag' ? kiOrigin
        : ref ? {kind: 'quelle', short: refSource ? sourceShort(refSource) : origin.short, title: refSource?.title ?? origin.title, locator: (typeof ref === 'object' ? ref.locator : ref) ?? origin.locator, hypothesisId: item.id} : origin;
      if (c?.step === true) { push(text, o); continue; }
      // Kurze Schritte unverändert; Sätze der Quelle wie die Klärungsschritte zerlegen (ohne Bildgebung, Labor, Gesprächsinhalte).
      const step = !/[;:]/.test(String(text)) && String(text).split(/\s+/).length <= 6 && !NOT_EXAM.test(String(text));
      for (const group of step ? [[upperFirst(String(text).replace(/\.$/, ''))]] : examStepsOf([text])) for (const g of group) push(g, o);
    }
    if (!(item.checks ?? []).length) for (const group of examStepsOf(item.clarify)) for (const g of group) push(g, origin);
    for (const k of regionList) { if (list.length >= 3) break; push(k, kiOrigin); }
    perItem.set(item.id, list.slice(0, ASSESSMENT_LIMITS.checks));
  }
  const streams = [...uncovered.filter(u => u.checks.length).map(u => u.checks), ...[...perItem.values()]];
  const checks = [];
  const pool = [];
  for (let round = 0; streams.some(x => x.length > round); round++) for (const st of streams) if (st[round]) pool.push(st[round]);
  for (const c of pool) if (!checks.some(x => checkConcept(x.text) === checkConcept(c.text)) && !pool.slice(0, pool.indexOf(c)).some(x => x !== c && checkConcept(x.text) === checkConcept(c.text) && !checks.includes(x))) {
    if (checks.length < ASSESSMENT_LIMITS.checks) checks.push(c);
  }
  const checksMore = new Set(pool.map(c => checkConcept(c.text)).filter(k => !checks.some(x => checkConcept(x.text) === k))).size;
  const ki = !checks.length || checks.every(c => c.origin.kind === 'ki');
  // Ohne Erklärung: klinisches Allgemeinwissen (KI) der Region bis zur Höchstzahl; mit Erklärung mindestens drei Punkte.
  const target = perItem.size ? 3 : ASSESSMENT_LIMITS.checks;
  for (const k of regionList) if (checks.length < target && !checks.some(x => checkConcept(x.text) === checkConcept(k))) checks.push({text: k, origin: kiOrigin});
  // R10-Review DR2-7: Kind – die altersbezogenen Punkte (Hüfte, Temperatur, Gangbild) zuerst, dann die übrigen.
  if (isChild(intake)) {
    const lead3 = regionList.slice(0, 3).filter(k => !checks.slice(0, 3).some(x => checkConcept(x.text) === checkConcept(k))).map(k => ({text: k, origin: kiOrigin}));
    const rest = checks.filter(x => !lead3.some(y => checkConcept(y.text) === checkConcept(x.text)));
    checks.splice(0, checks.length, ...[...lead3, ...rest].slice(0, ASSESSMENT_LIMITS.checks));
  }  // R10-Review F3-12: bei PR3, PR4 oder PR5 steht „Temperatur messen“ immer unter den ersten drei Punkten (auch mit eigenen Schritten eines Eintrags).
  if (rules.some(r => ['PR3', 'PR4', 'PR5'].includes(r.id))) {
    const at = checks.findIndex(c => /Temperatur/.test(c.text));
    if (at === -1 || at > 2) {
      const temp = at === -1 ? {text: 'Temperatur messen', origin: kiOrigin} : checks.splice(at, 1)[0];
      checks.splice(Math.min(2, checks.length), 0, temp);
      checks.splice(ASSESSMENT_LIMITS.checks);
    }
  }


  // 5. Im Gespräch klären: offene tragende Angaben zuerst (auch von Einträgen, die genau daran scheitern), höchstens drei.
  const carryingFields = id => { const e = entryOf(id); const ids = [...(e?.requires ?? []), ...(e?.requiresAny ?? [])]; return new Set((e?.criteria ?? []).filter(c => ids.includes(c.id)).map(c => c.test?.field).filter(Boolean)); };
  const candidates = [];
  // Nicht fragen: Gedecktes, Alter, Körperkarte und Folgefragen, deren Auslöser fehlt (z. B. Dauer der Morgensteife ohne Morgensteife).
  const notApplicable = field => { const rule = RULES.find(r => r.field === field && r.scope === 'location'); return Boolean(rule?.conditional) && !asked.has(locationKey(l.id, field)); };
  const covered = field => coveredField(field) || field === 'identity.birthDate' || field === 'concern.locations' || notApplicable(field);
  for (const item of res.items ?? []) {
    const carry = carryingFields(item.id);
    for (const m0 of item.missing ?? []) if (!covered(m0.field)) { const m = withActivity(item.id, m0); candidates.push({field: m.field, text: m.activity ? `${m.activity}:` : m.text, state: m.state ?? openState(String(m.text ?? '')), carrying: carry.has(m.field) || m.carrying === true}); }
  }
  // R10-Review DR10-10: Gesprächsfragen aus nicht gezeigten Einträgen nur, wenn keine Angabe dagegen spricht (z. B. keine „Gehpause“-Frage
  // aus der Stenose bei plötzlichem Beginn vor wenigen Tagen).
  const contradicted = n => (n.criteria ?? []).some(c => c.kind === 'against' && c.result === 'ja');
  for (const n of (res.notShown ?? []).filter(x => Array.isArray(x.openCarrying) && !contradicted(x))) {
    for (const c of n.openCarrying) if (c.sourceField && !covered(c.sourceField)) candidates.push({field: c.sourceField, text: null, state: c.state ?? null, carrying: true});
  }
  for (const n of (res.notShown ?? []).filter(x => /tragende Angabe fehlt/.test(x.reason) && !Array.isArray(x.openCarrying) && !contradicted(x))) {
    for (const field of carryingFields(n.id)) if (!covered(field) && !['beantwortet', 'verneint', 'nicht_beobachtet'].includes(answerStateOf(view, field))) candidates.push({field, text: null, state: null, carrying: true});
  }
  // Fixer A (PR2-1): Ausstrahlung ohne Ziel – „Bis wohin zieht es?“ als offene Gesprächsfrage.
  if (l.radiation === 'ja' && !l.radiatesTo?.length) candidates.push({field: 'concern.radiationReach', text: null, state: 'nicht_beantwortet', carrying: false});
  // F2-1: Alter unbekannt (kein Geburtsdatum) ist eine offene tragende Angabe, nicht „gedeckt“.
  if (ageOfIntake(intake, ctx) === null && (res.notShown ?? []).some(n => (n.openCarrying ?? []).some(c => c.sourceField === 'identity.birthDate')) || (ageOfIntake(intake, ctx) === null && (res.items ?? []).some(it => (it.criteria ?? []).some(c => c.sourceField === 'identity.birthDate' && c.result === 'offen'))))
    candidates.unshift({field: 'identity.birthDate', text: null, state: 'nicht_beantwortet', carrying: true});
  const questions = [];
  for (const c of [...candidates.filter(x => x.carrying), ...candidates.filter(x => !x.carrying)]) {
    const key = c.field === 'identity.birthDate' ? caseKey('identity.birthDate') : c.field === 'concern.radiationReach' ? locationKey(l.id, 'concern.radiationReach') : keyOfField(c.field, l, injured);
    const label = c.field === 'concern.activities' && c.text ? activityText(c.text.split(':')[0]) : null;
    const id = `${key}|${label ?? ''}`;
    if (!key || questions.some(q => q.id === id)) continue;
    const ch = chip(key, label ? `${label}?` : short(c.field), c.state && c.state !== 'beantwortet' ? {state: c.state} : {});
    // Fragen mit Antwortliste („Trifft etwas davon …?“) ohne die Liste nicht zitieren – dann die Kurzbezeichnung.
    const listQuestion = /\bdavon\b/i.test(String(ch.question ?? ''));
    const age = c.field === 'identity.birthDate';
    questions.push({id, key, field: c.field, carrying: c.carrying, question: label ? `Fällt „${label}“ schwerer als früher?` : age ? 'Wie alt sind Sie?' : listQuestion ? null : ch.question, label: label ?? (age ? 'Alter (nicht bekannt)' : short(c.field)), state: ch.state, stateText: age ? 'nicht bekannt' : ch.stateText, chip: ch});
  }
  // Ohne offene Kriterien: unsichere bzw. übersprungene Angaben dieser Stelle.
  if (!questions.length) {
    for (const it of plan.items.filter(x => x.locationId === l.id && ['unbekannt', 'schwer_zu_beschreiben', 'uebersprungen'].includes(x.state))) {
      const ch = chip(it.key, short(it.field));
      questions.push({id: it.key, key: it.key, field: it.field, carrying: false, question: /\bdavon\b/i.test(String(ch.question ?? '')) ? null : ch.question, label: short(it.field), state: ch.state, stateText: ch.stateText, chip: ch});
    }
  }

  // 6. Rahmen: was die Wissensbasis an dieser Stelle nicht abdeckt.
  const notShown = res.notShown ?? [];
  const locked = notShown.filter(n => /Nutzungsrecht/.test(n.reason)).map(n => nameOf(n));
  const expired = notShown.filter(n => /abgelaufen/.test(n.reason)).map(n => nameOf(n));
  const expiredShort = (res.expired?.length ? res.expired.map(x => x.short ?? `Quelle abgelaufen – ${nameOf(x)}${x.text ? ` (${x.text})` : ''}`)
    : notShown.filter(n => /abgelaufen/.test(n.reason)).map(n => n.expiredShort ?? `Quelle abgelaufen – ${nameOf(n)}${n.expiredText ? ` (${n.expiredText})` : ''}`));
  const regionEntries = (kb.entries ?? []).filter(e => e.region === region);
  // R10-Review DR2-7/DR2-9: „kein Eintrag: …“ und „alle … gesperrt“ nicht doppelt (der Grund steht in der Zeile „Mögliche Erklärungen“).
  const notCoveredAll = (res.notCovered?.length ? res.notCovered : kb.regions?.[region]?.notCovered ?? NOT_COVERED[region] ?? [])
    .filter(x => !/gesperrt \(Quellenrechte\)/.test(x)).flatMap(x => (/^kein Eintrag:\s*/.test(x) ? x.replace(/^kein Eintrag:\s*/, '').split(/,\s*/) : [x]));
  const areaKey = text => String(text).toLowerCase().split(/[\s/-]+/)[0].slice(0, 7);
  // R10-Review F2-16: bei Kindern und Jugendlichen steht der Alterssatz immer zuerst.
  const childFrame = res.status === 'nicht_anwendbar' || isChild(intake) || (ageOfIntake(intake, ctx) ?? 99) < DEFAULT_KB_MIN_AGE;
  // R10-Review DA3-13: bei Kindern die altersbezogene Liste (KI-Festlegung) statt der Erwachsenenliste.
  const notCovered = (childFrame ? kb.regions?.[region]?.notCoveredChild ?? CHILD_NOT_COVERED[region] ?? CHILD_NOT_COVERED_DEFAULT : notCoveredAll).filter(x => !uncovered.some(u => areaKey(u.area) === areaKey(x)));
  const where = !region || region === 'andere Stelle' ? 'Stelle ohne Region – die Wissensbasis deckt sie nicht ab' : null;
  const rahmen = [childFrame ? CHILD_FRAME : null, where,
    !where && notCovered.length ? `${region} – nicht enthalten${childFrame ? ' (Kindesalter, KI-Auswahl)' : ''}: ${notCovered.join(', ')}` : null,
    // R10-Review F3-18: abgelaufene Quelle mit Grund (gültig bis …).
    !where && expiredShort.length ? expiredShort.join(' · ') : null,
    !where && locked.length && res.status !== 'quelle_gesperrt' ? `gesperrt (Quellenrechte): ${locked.join(', ')}` : null]
    .filter(Boolean).join(' · ').replace(/^$/, 'Unvollständige Demo-Wissensbasis') + '.';
  // R10-Review DR2-9: ohne Erklärung eine Zeile; Namen gesperrter Einträge und der volle Grund nur im Tooltip.
  const regionName = region && region !== 'andere Stelle' ? region : 'Stelle';
  const shortReason = res.status === 'ok' ? null
    : res.status === 'nicht_anwendbar' || (childFrame && !(res.items ?? []).length) ? 'Für Kinder und Jugendliche keine Einträge – keine Aussage, keine Entwarnung.'
      : res.status === 'quelle_gesperrt' ? `${regionName}: Einträge gesperrt (Quellenrechte) – keine Aussage, keine Entwarnung.`
        : res.status === 'kein_eintrag' ? `${regionName}: kein Eintrag in der Wissensbasis – keine Aussage, keine Entwarnung.`
          : res.status === 'quelle_abgelaufen' ? `${regionName}: Quelle abgelaufen – keine Aussage, keine Entwarnung.`
            : res.status === 'tragende_angabe_offen' ? 'Tragende Angabe offen – im Gespräch klären, keine Entwarnung.'
              : res.status === 'ki_regel' ? 'Ausgeblendet durch KI-Festlegung (Freigabe ausstehend) – keine Entwarnung.'
              : res.status === 'keine_passende_hypothese' ? 'Keine hinterlegte Erklärung passt – keine Entwarnung.'
                : res.reason ? `${String(res.reason).replace(/\s*$/, '')} Keine Entwarnung.` : null;
  const reasonDetail = [res.reason, res.kiNote && !String(res.reason ?? '').includes(res.kiNote) ? res.kiNote : null, locked.length ? `Gesperrt: ${locked.join('; ')} (nicht ausgewertet – ob die Angaben gepasst hätten, ist offen).` : null].filter(Boolean).join(' ');

  // R10-Review DA3-6: Abklärungspfade getrennt von den Erklärungen (eigene Zeile); die Namen nennen nur Erklärungen.
  const explItems = items.filter(x => !x.pathway);
  const pathways = items.filter(x => x.pathway);
  // R10-Review DA3-3: offene Angaben vor Spritze/Medikation gehen in „Im Gespräch klären“ (nach den tragenden Angaben).
  const shownQuestions = [...questions.slice(0, ASSESSMENT_LIMITS.questions), ...(medication?.show ? medication.open : [])];
  // R10-Review DA3-10: Eine Gesprächsliste – darunter grau, was an dieser Stelle sonst offen ist bzw. nicht erfragt wurde.
  const shownKeys = new Set(shownQuestions.map(q => q.key));
  const alsoOpen = {notAnswered: [], notAsked: []};
  const FREE_TEXT = ['text', 'textarea'];
  const ALSO_SHORT = {'concern.workLoad': 'Arbeit/Alltag', 'concern.visitWish': 'Erwartung', 'concern.priorExams': 'Vorbefunde', 'concern.injuryAny': 'Unfall', 'concern.backSigns': backSignsWord(intake, locations).replace('Zusatzangaben', 'Zusatzfragen')};
  const alsoName = field => ALSO_SHORT[field] ?? String(PORTAL_FIELDS[field]?.short ?? field).replace(/\s*\(.*\)$/, '');
  for (const it of plan.items.filter(x => (x.locationId === l.id || (main && !x.locationId)) && !shownKeys.has(x.key) && !x.optional && !FREE_TEXT.includes(PORTAL_FIELDS[x.field]?.type))) {
    const st = keyText(intake, it.key, {skipped}).state;
    const name = alsoName(it.field);
    if (!st || ['beantwortet', 'verneint', 'nicht_beobachtet'].includes(st)) continue;
    const list = st === 'nicht_erfragt' || (it.tier === 'vertiefung' && plan.depth !== 'vertiefung') ? alsoOpen.notAsked : alsoOpen.notAnswered;
    if (!list.includes(name)) list.push(name);
  }
  for (const it of plan.notOffered ?? []) {
    if (!(it.locationId === l.id || (main && !it.locationId)) || it.optional || FREE_TEXT.includes(PORTAL_FIELDS[it.field]?.type)) continue;
    const name = alsoName(it.field);
    if (!alsoOpen.notAsked.includes(name) && !alsoOpen.notAnswered.includes(name)) alsoOpen.notAsked.push(name);
  }
  // R11 (A11-7, E8): Angaben des Patienten getrennt von den Lücken. Lücken je festem Zustandswort (übersprungen · weiß nicht · nicht
  // beantwortet · nicht erfragt) – nie als „verneint“; was schon unter „Nachfragen“ steht, zählt dort (ein Ort je Angabe).
  const GAP_OF = {uebersprungen: 'uebersprungen', unbekannt: 'weissNicht', schwer_zu_beschreiben: 'weissNicht', nicht_beantwortet: 'nichtBeantwortet', nicht_erfragt: 'nichtErfragt'};
  const gaps = {uebersprungen: [], weissNicht: [], nichtBeantwortet: [], nichtErfragt: []};
  const gapSeen = new Set();
  const addGap = (kind, name, key, question) => { if (!kind || gapSeen.has(name)) return; gapSeen.add(name); gaps[kind].push({name, key, question: question ?? null}); };
  const questionNames = new Set(shownQuestions.map(q => alsoName(q.field ?? '')));
  for (const it of plan.items.filter(x => (x.locationId === l.id || (main && !x.locationId)) && !shownKeys.has(x.key) && !x.optional && !FREE_TEXT.includes(PORTAL_FIELDS[x.field]?.type))) {
    const st = keyText(intake, it.key, {skipped}).state;
    if (!st || ['beantwortet', 'verneint', 'nicht_beobachtet', 'wechselnd', 'trifft_nicht_zu'].includes(st)) continue;
    const name = alsoName(it.field);
    if (questionNames.has(name)) continue;
    const kind = st === 'nicht_beantwortet' && it.tier === 'vertiefung' && plan.depth !== 'vertiefung' ? 'nichtErfragt' : GAP_OF[st];
    addGap(kind, name, it.key, PORTAL_FIELDS[it.field]?.label ?? null);
  }
  for (const it of plan.notOffered ?? []) {
    if (!(it.locationId === l.id || (main && !it.locationId)) || it.optional || FREE_TEXT.includes(PORTAL_FIELDS[it.field]?.type)) continue;
    const name = alsoName(it.field);
    if (!questionNames.has(name)) addGap('nichtErfragt', name, it.key, PORTAL_FIELDS[it.field]?.label ?? null);
  }
  const given = lead.filter(ch => !['uebersprungen', 'unbekannt', 'schwer_zu_beschreiben'].includes(ch.state) || ch.tone === 'urgent');
  for (const ch of lead.filter(x => !given.includes(x))) {
    const name = String(ch.short).replace(/:\s*(übersprungen|unsicher|unklar)$/, '');
    if (!shownKeys.has(ch.key) && !questionNames.has(name)) addGap(GAP_OF[ch.state], name, ch.key, ch.question);
  }
  // R13 Schleife 1 (RA1-10): Künstliches Gelenk an der Stelle mit Rötung/Überwärmung bzw. Schwellung (PR5): Infektdiagnostik statt
  // Meniskus-/Patellapunkten. Feste Liste als KI-Festlegung R13 (FLAG-REG-06), ärztliche Freigabe ausstehend.
  let checksRule = null;
  const siteSurgery = locationValue(l, 'concern.siteSurgery') ?? [];
  const observations = locationValue(l, 'concern.observations') ?? [];
  if (siteSurgery.includes('kuenstliches_gelenk') && (rules.some(r => r.id === 'PR5') || observations.some(o => ['rot_warm', 'schwellung'].includes(o)))) {
    checksRule = 'prothese-infekt';
    const infectOrigin = {kind: 'ki', short: 'KI-Festlegung', title: PROSTHESIS_INFECT_TITLE, locator: null};
    checks.splice(0, checks.length, ...PROSTHESIS_INFECT_CHECKS.map(text => ({text, origin: infectOrigin})));
    const NATIVE_ONLY = /Menisk|Patellafacett|Krepitation|Bandstabil|Patellamobil|Lachman|Schublade|Pivot/i;
    for (const [key, list] of perItem) perItem.set(key, list.filter(c => !NATIVE_ONLY.test(c.text)));
  }
  const groupedChecks = checks.map(c => ({...c, group: checkGroupOf(c.text)}));
  const examRuleItems = rules.filter(x => EXAM_RULES.includes(x.id)).map(r => ({...ruleItem(r), group: checkGroupOf(r.text, {rule: r.id})}));
  return {locationId: l.id, label: locationLabel(l) ?? 'Stelle', main, region, origin: ASSESSMENT_ORIGIN,
    lead, given, gaps, groupOrigin: R11_ORIGIN, first, examRules: examRuleItems, opHints, medication, rules: rules.map(ruleItem),
    erklaerungen: {status: res.status, reason: res.reason ?? null, short: shortReason, detail: reasonDetail || null, urgentFirst, hold: ASSESSMENT_HOLD, names: urgentFirst ? [] : explItems.map(x => x.name), items: urgentFirst ? [] : explItems.map(x => ({...x, checks: perItem.get(x.id) ?? []})),
      // R13 Schleife 2 (RA2-15): Bei Gelenkersatz mit Entzündungszeichen keine Gonarthrose-Leitlinie als Quelle des Infektpfads – KI-Festlegung.
      pathways: urgentFirst ? [] : pathways.map(x => (checksRule === 'prothese-infekt' ? infectPathway(x) : {...x, checks: perItem.get(x.id) ?? []})),
      dd: urgentFirst ? [] : explItems.filter(x => x.dd.length).map(x => ({id: x.id, text: x.dd.join(' '), source: x.sources[0] ?? null})),
      // R10-Review F3-13: offene tragende Angaben auch neben gezeigten Erklärungen.
      openNote: urgentFirst ? null : res.openCarryingNote ?? null,
      uncovered: checksRule === 'prothese-infekt' ? uncovered.map(u => ({...u, checks: (u.checks ?? []).filter(c => !NATIVE_ONLY_CHECK.test(c.text))})) : uncovered, uncoveredLabel: injured.includes(l.id) && uncovered.length ? UNCOVERED_LABEL_INJURY : UNCOVERED_LABEL,
      count: explItems.length, locked, expired, ordering: 'abzuklären zuerst, dann alphabetisch – keine Gewichtung'},
    checks: groupedChecks, checksMore: checksRule ? 0 : checksMore, checksBasis: ki || checksRule ? 'ki' : 'quelle', checksRule, questions: shownQuestions, questionsMore: Math.max(0, questions.length - ASSESSMENT_LIMITS.questions), alsoOpen,
    rahmen, notCovered, kbVersion: res.kbVersion ?? null};
}

// Nutzt structureText nur, damit Freitext lokal (nie über ein Modell) auf Seitenangaben geprüft werden kann.
export const textSides = text => structureText(text).sides.filter(x => !x.negated).map(x => x.side);

// ---------------------------------------------------------------- Antwortprotokoll (Selbstkorrekturen)

// Antwort eines Schlüssels: Wert, {state} bei „weiß ich nicht“ usw., oder null (offen). Stellen als Bezeichnungsliste.
export function answerOf(intake, key) {
  const p = parseKey(key);
  if (!p) return null;
  if (p.field === 'concern.locations') {
    const list = intake?.concern?.locations ?? [];
    return list.length ? list.map(l => `${locationLabel(l) ?? 'Stelle'}${l === mainLocation(list) && list.length > 1 ? ' (Hauptbeschwerde)' : ''}`).join('; ') : null;
  }
  const state = stateOfKey(intake, key);
  if (['beantwortet', 'verneint', 'nicht_beobachtet'].includes(state)) return structuredClone(valueOfKey(intake, key));
  return state === 'nicht_beantwortet' ? null : {state};
}
const LOGGED_CASE = ['concern.urgentSigns', 'concern.locations', 'concern.backSigns', 'concern.mainLimitation', 'concern.limitationText', 'concern.goal', 'concern.text', 'identity.accident', 'concern.priorExams', ...R8_CASE, ...R10_CASE];
const keysOf = intake => [...LOGGED_CASE.map(caseKey), ...(intake?.concern?.locations ?? []).flatMap(l => LOCATION_DETAIL_FIELDS.map(f => locationKey(l.id, f)))];
// Einträge {at, key, from, to, mode} für alle geänderten Antworten zwischen zwei Ständen.
export function answerLogEntries(before, after, {at, mode = null} = {}) {
  const out = [];
  for (const key of [...new Set([...keysOf(before), ...keysOf(after)])]) {
    const from = answerOf(before, key);
    const to = answerOf(after, key);
    if (JSON.stringify(from) !== JSON.stringify(to)) out.push({at, key, from, to, ...(mode ? {mode} : {})});
  }
  return out;
}

// ---------------------------------------------------------------- Anlässe „heute ärztlich sichten“ (Teamaufgaben, Arztliste)

// Praxisreview A8-3: je Hinweis mit Frist „heute“ ein konkreter, lokal formulierter Anlass in ärztlicher Kurzform (ohne Freitext des
// Patienten). Ergebnis [{key, text}]; key ist stabil je Anlass (Aufgabenschlüssel).
const answerWord = (intake, field) => ({verneint: 'verneint', unbekannt: '„weiß ich nicht“'})[answerStateOf(intake, field)] ?? 'offen';
export function sightingReasons(intake) {
  const flags = (intake?.flags ?? []).filter(isTodayFlag);
  const hits = practiceRuleHits(intake);
  const locs = intake?.concern?.locations ?? [];
  const labelOf = id => locationLabel(locs.find(l => l.id === id)) ?? 'Stelle';
  const out = [];
  for (const f of flags) {
    let text;
    if (f.source === 'prep.neuroRecheck') {
      const t = neuroRecheckTriggers(intake);
      const places = [...new Set(t.flatMap(x => x.places))];
      text = `${places.length ? `Kribbeln/Taubheit ${places.join(' und ')}` : 'neue Schwäche am Rücken/Nacken'}${places.length && t.some(x => x.weak) ? ' + Kraftminderung' : ''}, Rückfrage Blase/Darm ${answerWord(intake, 'prep.neuroRecheck')} (PR12)`;
    } else if (f.source === 'prep.legRecheck') text = `Bein/Wade dicker oder warm, Rückfrage ${answerWord(intake, 'prep.legRecheck')} (R1c)`;
    else if (f.source === 'concern.observations') {
      const implant = f.locationId && hits.some(h => h.id === 'PR5' && h.locationId === f.locationId);
      text = implant ? `Implantat mit Entzündungszeichen: ${labelOf(f.locationId)} (PR5)` : `${f.text.split(': ')[0]} (PR3)`;
    } else if (f.code === 'zeitnah') {
      const fresh = locs.filter(l => injuredLocationIds(intake).includes(l.id) && ['heute_gestern', 'tage'].includes(l.details?.['concern.injuryWhen']));
      const dArzt = D_ARZT_PLACES.includes(intake?.identity?.accidentPlace);
      text = `${dArzt ? 'frischer Arbeits-, Wege- oder Schulunfall' : 'frische Verletzung'}: ${fresh.map(l => `${locationLabel(l)} (${lower(optionLabel('concern.injuryWhen', l.details['concern.injuryWhen']))})`).join('; ')}${dArzt ? ' – D-Arzt-Weg klären' : ''} (PR6)`;
    } else if (f.source === 'concern.urgentSigns') text = 'Warnzeichenfrage mit „weiß ich nicht“ beantwortet (PR11)';
    else if (f.source === 'prep.textWarningRecheck') text = 'Warnwort im Freitext, Rückfrage mit „weiß ich nicht“ beantwortet (PR11)';
    else if (f.source === 'concern.injuryLocations') text = 'Unfall angegeben, verletzte Stelle unklar';
    else if (f.source === 'concern.injuryWhen') text = 'Unfall angegeben, Zeitpunkt unklar (frisch?)';
    // R10-Review DR10-7: PR13 mit Inhalt („Hände ungeschickter laut Patient (PR13)“) statt „Nacken (Nacken) laut Patient“.
    else if (f.source === 'concern.neckPattern') {
      const l = locs.find(x => x.id === f.locationId);
      const what = listShort('concern.neckPattern', (l?.details?.['concern.neckPattern'] ?? []).filter(x => x !== 'keine'));
      text = `${what || 'Hände oder Gang verändert'} laut Patient${locs.filter(x => regionOfDetailLocation(x) === 'Nacken').length > 1 ? ` (${labelOf(f.locationId)})` : ''} (PR13)`;
    }
    else text = f.text.split(': ')[0];
    // R10-Review DR2-2/DR2-5: Kurzform „PR6 frische Verletzung …“ (Kennung vorn) für Heute und Eingang; Langtext (Flag) nur per Klick.
    const rule = /\((PR\d+|R1c)\)\s*$/.exec(text)?.[1] ?? null;
    out.push({key: `${f.code}-${f.source}${f.locationId ? `-${f.locationId}` : ''}`, text, rule, short: rule ? `${rule} ${text.replace(/\s*\((PR\d+|R1c)\)\s*$/, '')}` : text, full: f.text ?? null});
  }
  // Nach Handlungsdringlichkeit wie die Praxisregeln (A8-15).
  const rank = r => { const id = /\((PR\d+)\)/.exec(r.text)?.[1]; return id && RULE_ORDER.includes(id) ? RULE_ORDER.indexOf(id) : RULE_ORDER.length; };
  return out.sort((a, b) => rank(a) - rank(b));
}
// ---------------------------------------------------------------- Schwester (MFA): Wünsche und Unterlagen (R10-Review DR10-6, Fachgremium 4.3)

// Organisatorische Punkte ohne medizinischen Inhalt und ohne Kontaktversprechen: [{key, chip, todo}]. chip für die Liste, todo für die Aufgabe.
// Spritze: Hinweis auf Blutverdünnung (PR8) nur als Planungsangabe; Bilder bzw. Vorbefunde: „Vorbefund ({Zeitband}) anfordern“ – nie eine Anordnung.
export function assistItems(intake) {
  const c = intake?.concern ?? {};
  const wish = Array.isArray(c.visitWish) ? c.visitWish : [];
  const out = [];
  if (wish.includes('spritze')) {
    // R10-Review DR2-4: ohne Regelkennung – die Schwester plant und gibt die Blutverdünnung an Dr. Demo weiter (keine eigene medizinische Handlung).
    const thinner = c.bloodThinner === 'ja' ? `Blutverdünner ja${(c.bloodThinnerKind ?? []).length ? ` (${listShort('concern.bloodThinnerKind', c.bloodThinnerKind)})` : ''}` : null;
    // Aufgabentitel ohne Behandlungsinhalt (Datenschutzregel der Aufgaben); der volle Auftrag steht im Vorgang („Für Sie zu tun“).
    out.push({key: 'spritze', chip: 'Spritze gewünscht', todo: `Spritze gewünscht – Termin entsprechend planen${thinner ? `; ${thinner}: vor der Spritze Dr. Demo fragen` : ''}`,
      title: `Eingriffswunsch einplanen${thinner ? `; ${thinner}: vorab Dr. Demo fragen` : ''}`});
  }
  if (wish.includes('op_meinung')) out.push({key: 'op_meinung', chip: 'OP-Meinung', todo: 'OP-Meinung gewünscht – Vorbefunde und OP-Berichte bereitlegen'});
  if (wish.includes('zweitmeinung')) out.push({key: 'zweitmeinung', chip: 'Zweitmeinung', todo: 'Zweitmeinung gewünscht – Vorbefunde bereitlegen'});
  if (wish.includes('bescheinigung')) out.push({key: 'bescheinigung', chip: 'Bescheinigung', todo: 'Bescheinigungsvordruck bereitlegen'});
  // Bilder dort, wo „Bisher gemacht“ gefragt wurde (PP.a2Location), sonst an der Hauptbeschwerde.
  const a2 = a2Location(intake);
  const main = a2 && (locationValue(a2, 'concern.treatmentsTried') ?? []).length ? a2 : mainLocation(c.locations);
  const tried = main ? locationValue(main, 'concern.treatmentsTried') ?? [] : [];
  const imaging = tried.filter(v => ['roentgen', 'mrt', 'ct', 'ultraschall'].includes(v));
  if (imaging.length) {
    const when = locationValue(main, 'concern.imagingWhen');
    const band = when ? TERMIN_SHORT['concern.imagingWhen'][when] : 'Zeitpunkt offen';
    const what = imaging.map(v => TERMIN_SHORT['concern.treatmentsTried'][v]).join(', ');
    // R10-Review DR2-4: Adressat offen – Herkunft beim Patienten erfragen, falls nicht aus unserer Praxis.
    out.push({key: 'bilder', chip: `Vorbefund anfordern: ${what}`, todo: `Vorbefund anfordern: ${what} (${band}) – falls nicht aus unserer Praxis, Herkunft beim Patienten erfragen`});
  }
  return out;
}
// R10-Review DR2-4: Titel der Vorbereitungsaufgabe der Schwester – immer mit konkretem Auftrag. Ohne organisatorischen Punkt bleibt nur die
// administrative Durchsicht (Stammdaten, Versicherung); kein medizinischer Inhalt.
// Prüfschleife 3 (SD3-3): in Praxisansichten heißt der Fragebogen „Voranamnese“.
export const PREP_TASK_ADMIN = 'Voranamnese: Stammdaten und Versicherung prüfen (administrativ)';
export function prepTaskTitle(intake) {
  const assist = assistItems(intake);
  // R11 (M11-5): Kurztitel „Voranamnese <Name> · n Punkte“; die Punkte selbst stehen als Liste darunter (src/visit-points.mjs).
  const name = [intake?.identity?.firstName, intake?.identity?.lastName].filter(Boolean).join(' ');
  return assist.length ? `Voranamnese${name ? ` ${name}` : ''} · ${assist.length} ${assist.length === 1 ? 'Punkt' : 'Punkte'}` : PREP_TASK_ADMIN;
}
// R10-Review DR2-4: Aufgaben der Schwester für die bestätigten Demo-Vorbereitungen des Seeds (sonst entstehen sie erst beim Bestätigen im Portal).
// Nur organisatorische Punkte (assistItems); Demofälle sind vom Team schon durchgesehen, deshalb keine Aufgabe ohne Auftrag. Deterministische IDs.
export function prepSeedTasks(intakes, {at = null} = {}) {
  const out = [];
  for (const intake of intakes ?? []) {
    if (intake?.kind !== PREP_KIND_AN || !(intake.prep?.confirmations ?? []).length || ['abgebrochen', 'entwurf'].includes(intake.status)) continue;
    const view = confirmedView(intake);
    if (!assistItems(view).length) continue;
    const task = {id: `task-prep-${intake.id}`, ...(intake.patientId ? {patientId: intake.patientId} : {}), title: prepTaskTitle(view), assigneeId: 'mfa-1', status: 'open', dueTime: '',
      createdAt: at ?? intake.prep.confirmations.at(-1).at, kind: 'portal', portalTask: 'prep', intakeId: intake.id, source: 'portal'};
    intake.taskIds = [...new Set([...(intake.taskIds ?? []), task.id])];
    out.push(task);
  }
  return out;
}

// Anlass der Eskalation in ärztlicher Kurzform („Stufe 2: Fieber …“).
export function escalationReason(intake) {
  const level = (intake?.flags ?? []).find(f => f.code === 'dringlich' && f.level);
  if (!level) return null;
  const c = intake?.concern ?? {};
  const signs = [...new Set([...(c.urgentSigns ?? []), ...['textWarningRecheck', 'neuroRecheck', 'legRecheck'].flatMap(k => intake?.prep?.[k] ?? [])])].filter(x => x !== 'keine');
  return `Stufe ${level.level === 'sofort' ? '1' : '2'}: ${doctorSignText(signs)}`;
}

// ---------------------------------------------------------------- Kanonische Zeilen für den Modellpfad

// Frage-Antwort-Zeilen eines Vorgangs ({key, frage, antwort}); für PREP_SAMPLES aus dem Seed berechnet, nie aus dem Laufzeitstand.
export function prepSampleLines(intake) {
  const plan = prepPlan(intake);
  const lines = [];
  for (const it of plan.items) {
    const tx = keyText(intake, it.key);
    if (!tx || tx.state === 'nicht_beantwortet') continue;
    lines.push({key: it.key, frage: `${short(it.field)}${it.locationLabel ? ` – ${it.locationLabel}${it.main ? ' (Hauptbeschwerde)' : ''}` : ''}`, antwort: tx.text});
  }
  for (const l of orderedLocations(intake)) {
    if (l.radiatesTo?.length) lines.push({key: caseKey('concern.locations'), frage: `Ausstrahlung – ${locationLabel(l)}`, antwort: l.radiatesTo.map(z => zoneById(z)?.label).join(', ')});
  }
  return lines;
}
// Fingerabdruck der für den Modellpfad maßgeblichen Antworten (ändert sich bei jeder inhaltlichen Änderung).
export const prepFingerprint = intake => JSON.stringify(prepSampleLines(intake));

// Lage einer Markierung auf der Gesamtfigur (Rahmen 100 × 220): Zone, sonst Mitte der Zonen des gewählten Bereichs (auf der Seite);
// null ohne Ort (nur eigene Worte, „wechselt“ ohne Bereich). area:true kennzeichnet die ungefähre Lage.
export function markOf(location) {
  const zone = zoneById(location?.zoneId);
  if (zone?.shape && ['vorne', 'hinten'].includes(zone.view)) return {view: zone.view, cx: zone.shape.cx, cy: zone.shape.cy, area: false};
  const area = areaByKey(location?.areaKey);
  if (!area) return null;
  const zones = ZONES.filter(z => area.zoneKeys.includes(z.key) && ['vorne', 'hinten'].includes(z.view) && (!area.paired || !location.side || z.side === location.side));
  if (!zones.length) return null;
  const view = zones.filter(z => z.view === 'vorne').length >= zones.filter(z => z.view === 'hinten').length ? 'vorne' : 'hinten';
  const inView = zones.filter(z => z.view === view);
  return {view, cx: inView.reduce((s, z) => s + z.shape.cx, 0) / inView.length, cy: inView.reduce((s, z) => s + z.shape.cy, 0) / inView.length, area: true};
}

// QA-Review Q6: Vorgang im Stand der letzten Bestätigung (für die Praxis, solange der Patient ergänzt). Ohne Bestätigung: unverändert.
export function confirmedView(intake) {
  const last = intake?.prep?.confirmations?.at(-1);
  if (!last?.snapshot) return intake;
  const copy = structuredClone(intake);
  copy.concern.locations = structuredClone(last.snapshot.locations);
  copy.concern.unknown = (copy.concern.unknown ?? []).filter(f => !Object.keys(last.snapshot.case).includes(f));
  copy.concern.answerStates = {...(copy.concern.answerStates ?? {})};
  const legacy = Object.fromEntries(R10_CASE.filter(f => !(f in last.snapshot.case)).map(f => [f, caseEntry(last.snapshot, f)]).filter(([, e]) => e));
  for (const [field, entry] of Object.entries({...last.snapshot.case, ...legacy})) {
    const [group, key] = field.split('.');
    if (!copy[group]) continue;
    delete copy.concern.answerStates[field];
    if (entry.state === 'unbekannt') { copy[group][key] = null; copy.concern.unknown.push(field); }
    else if (['beantwortet', 'verneint', 'nicht_beobachtet', 'nicht_beantwortet'].includes(entry.state)) copy[group][key] = structuredClone(entry.value);
    else { copy[group][key] = null; copy.concern.answerStates[field] = entry.state; }
  }
  copy.status = 'eingereicht';
  return projectMain(copy);
}
