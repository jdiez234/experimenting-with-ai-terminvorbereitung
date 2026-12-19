// Ärztliche Entscheidungshilfe (Vertrag: docs/API.md, „Ergänzung: Beschreiben statt diagnostizieren“). Geteiltes Modul ohne
// node:-Importe; ausgeliefert unter /src/decision-aid.mjs, nur in der Praxisoberfläche und nur für die Arztrolle genutzt.
//
// Regelbasiert und lokal, kein Sprachmodell. Trennung: Patientenaussage → strukturierte Zusammenfassung → Hypothese der
// Entscheidungshilfe → ärztlicher Befund → bestätigte Diagnose. Nichts aus diesem Modul wird Diagnose, Arztbrief oder
// Abrechnung. Keine Wahrscheinlichkeiten, keine Prozentwerte, kein Gesamtscore. Hypothesen erscheinen nur auf Anforderung
// und nur mit mindestens einer tatsächlich abgerufenen Quelle (src/knowledge.mjs, verified: true).
import {ACTIVITIES, ACTIVITY_STATUSES, ANSWER_STATE_LABELS, answerStateOf as rawState, fieldsOf, fieldValue, kindLabel, LOCATION_DETAIL_FIELDS, locationLines, PORTAL_FIELDS} from './portal.mjs';
import {mainLocation, regionsOfZone, zoneById} from './bodymap.mjs';
import {prepPlan, PREP_KIND} from './prep-paths.mjs';

export const STAGES = Object.freeze(['patientenaussage', 'zusammenfassung', 'hypothese', 'aerztlicher_befund', 'bestaetigte_diagnose']);
export const STAGE_LABELS = Object.freeze({patientenaussage: 'Patientenaussage', zusammenfassung: 'Strukturierte Zusammenfassung (lokal, ungeprüft)',
  hypothese: 'Hypothese der Entscheidungshilfe (regelbasiert, zu prüfen)', aerztlicher_befund: 'Ärztlicher Befund', bestaetigte_diagnose: 'Bestätigte Diagnose'});
export const HYPOTHESIS_NOTE_STATUSES = Object.freeze(['weiter_pruefen', 'eher_nicht', 'verworfen']);
export const HYPOTHESIS_NOTE_LABELS = Object.freeze({weiter_pruefen: 'weiter prüfen', eher_nicht: 'eher nicht', verworfen: 'verworfen'});
// Reihenfolge (fachärztliches KI-Review MD5-5): zuerst abzuklärende Erklärungen (Warn- bzw. Atypisch-Rolle), danach alphabetisch –
// bewusst nicht nach Anzahl passender Angaben, damit Einträge mit vielen Kriterien nicht vorne stehen.
export const ORDERING_NOTE = 'Zuerst abzuklärende Erklärungen, danach alphabetisch – keine Wahrscheinlichkeit, keine Gewichtung, kein Ranking.';
export const DEFAULT_MIN_AGE = 18;
export const DISCLAIMER = 'Regelbasierte Hilfe aus einer begrenzten Demo-Wissensbasis (von einer KI zusammengestellt, nicht fachärztlich geprüft). Keine Diagnose; sie ersetzt weder Anamnese noch Untersuchung.';

const label = field => PORTAL_FIELDS[field]?.short ?? field;
// R10-Review F3-13/F3-16 (Schleife 3): einheitliche Zeile für offene Angaben – Alter „nicht bekannt“, Ausstrahlung „Ziel offen“ bzw. „weiß ich nicht“.
const AGE_UNKNOWN = 'Alter: nicht bekannt';
function openLabelOf(r, state) {
  if (r.field === 'identity.birthDate') return AGE_UNKNOWN;
  if (r.field === 'concern.locations' && /^Ausstrahlung: ja, bis wohin offen/.test(String(r.evidence ?? ''))) return 'Ausstrahlung: Ziel offen';
  if (r.field === 'concern.locations' && /^Ausstrahlung: weiß ich nicht/.test(String(r.evidence ?? ''))) return 'Ausstrahlung: weiß ich nicht';
  return `${label(r.field)}: ${CRITERION_STATE_LABELS[state]}`;
}
const optionLabel = (field, value) => (field === 'concern.activities' ? ACTIVITIES.find(a => a.value === value)?.label : PORTAL_FIELDS[field]?.options?.find(o => o.value === value)?.label) ?? value;
// Runde 10 (Entscheidung 5): „Nichts davon bemerkt“ (nicht_beobachtet) ist geprüft und verneint, nie „fehlt“.
const isOpenState = state => !['beantwortet', 'verneint', 'nicht_beobachtet'].includes(state);
// „nicht erfragt“: Die Frage wurde nie gestellt (weder Pflicht noch Folgefrage) – nicht dasselbe wie „nicht beantwortet“ oder „übersprungen“.
const LABELS = {...ANSWER_STATE_LABELS, nicht_erfragt: 'nicht erfragt', uebersprungen: 'übersprungen'};
// Plan-Schlüssel eines Felds aus Sicht der Hauptbeschwerde (bei intakeForLocation: die betrachtete Stelle). Unfall: abgeleitet aus U1.
export function answerKeyOf(intake, field) {
  if (!field) return null;
  if (field === 'identity.accident' && intake?.kind === PREP_KIND) return 'C:concern.injuryAny';
  if (field === 'concern.locations' || field === 'location' || field === 'radiation') return 'C:concern.locations';
  const main = mainLocation(intake?.concern?.locations);
  if (main && LOCATION_DETAIL_FIELDS.includes(field)) return `L:${main.id}:${field}`;
  return `C:${field}`;
}
const planKeys = new WeakMap();
const askedKeysOf = intake => {
  if (!intake || typeof intake !== 'object') return new Set();
  if (!planKeys.has(intake)) planKeys.set(intake, new Set(prepPlan(intake).items.map(x => x.key)));
  return planKeys.get(intake);
};
// Runde 10 (Entscheidung 5): In der Terminvorbereitung gilt „übersprungen“ (prep.skipped), „nicht erfragt“ (nicht im Fragepfad dieses Vorgangs)
// bzw. „nicht beantwortet“ (im Pfad, aber offen) – nicht mehr pauschal „nicht erfragt“ (Analyse 5.2).
function answerStateOf(intake, field) {
  const state = rawState(intake, field);
  if (state !== 'nicht_beantwortet') return state;
  if (intake?.kind === PREP_KIND) {
    const key = answerKeyOf(intake, field);
    if ((intake?.prep?.skipped ?? []).includes(key)) return 'uebersprungen';
    return askedKeysOf(intake).has(key) ? state : 'nicht_erfragt';
  }
  const def = fieldsOf(intake);
  const asked = new Set([...def.core, ...def.optional, ...(intake?.questions?.askedFields ?? [])]);
  return asked.has(field) ? state : 'nicht_erfragt';
}
// Zustand eines Kriteriums für die Arztansicht (I2 „Einordnung“): belegt | verneint | nicht_angegeben | nicht_erfragt | uebersprungen | unbekannt | nicht_beobachtet.
// R10-Review DR2-1/F2-14: Eine Option einer Mehrfachauswahl, die nur nicht angekreuzt ist, heißt „nicht angegeben“ – nicht „verneint“.
// Verneint ist sie nur, wenn ausdrücklich „Nichts davon“ gewählt wurde (Zustand verneint bzw. nicht_beobachtet aus dem Portal).
export const CRITERION_STATES = Object.freeze(['belegt', 'verneint', 'nicht_angegeben', 'nicht_erfragt', 'uebersprungen', 'unbekannt', 'nicht_beobachtet']);
export const CRITERION_STATE_LABELS = Object.freeze({belegt: 'angegeben', verneint: 'geprüft, trifft nicht zu', nicht_angegeben: 'nicht angegeben (Option nicht angekreuzt)', nicht_erfragt: 'nicht erfragt', uebersprungen: 'übersprungen', unbekannt: 'unsicher (weiß nicht / schwer zu sagen)', nicht_beobachtet: 'nichts davon bemerkt'});
// Mehrfachauswahl mit einfachen Optionswerten (nicht Körperkarte, nicht Alltagstätigkeiten mit eigenem Status je Zeile).
const MULTI_EXCLUDED = ['concern.locations', 'concern.activities'];
const isMultiSelect = (intake, field) => Boolean(field) && !MULTI_EXCLUDED.includes(field) && Array.isArray(fieldValue(intake, field)) && fieldValue(intake, field).every(v => typeof v === 'string');
const NONE_VALUES = ['keine', 'nein'];
function criterionState(intake, r) {
  if (r.result === 'ja') return 'belegt';
  const state = r.field ? answerStateOf(intake, r.field) : 'nicht_erfragt';
  if (r.result === 'nein') {
    if (state === 'nicht_beobachtet') return 'nicht_beobachtet';
    // R10-Review DA3-5: „Nichts davon“ heißt je Frage „keine“ bzw. „nein“ (z. B. „nicht operiert“ an der Stelle) – nur dann verneint.
    if (state === 'beantwortet' && isMultiSelect(intake, r.field) && !fieldValue(intake, r.field).some(v => NONE_VALUES.includes(v))) return 'nicht_angegeben';
    return 'verneint';
  }
  if (state === 'uebersprungen') return 'uebersprungen';
  if (['unbekannt', 'schwer_zu_beschreiben', 'wechselnd'].includes(state)) return 'unbekannt';
  return 'nicht_erfragt';
}

// Alter am Demotag (oder am Tag der Auswertung) aus dem Geburtsdatum der Angabe bzw. der Akte.
export function ageOf(intake, {patient = null, date = null} = {}) {
  const birth = intake?.identity?.birthDate ?? patient?.birthDate ?? null;
  const day = date ?? null;
  if (!birth || !day || !/^\d{4}-\d{2}-\d{2}$/.test(birth) || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return Number.isFinite(patient?.age) ? patient.age : null;
  const [y, m, d] = birth.split('-').map(Number);
  const [Y, M, D] = day.split('-').map(Number);
  return Y - y - (M < m || (M === m && D < d) ? 1 : 0);
}

// ---------------------------------------------------------------- Fallübersicht (ohne Hypothesen)

const LINE = (text, sourceField, extra = {}) => ({text, sourceField, stage: 'patientenaussage', ...extra});
const KEY_GAPS = ['concern.locations', 'concern.since', 'concern.onset', 'concern.course', 'concern.activities', 'concern.triggers', 'concern.observations', 'concern.goal', 'concern.priorExams'];

// Kompakte Übersicht für den Arzt. ctx: {patient, date, appointment}. Jede Zeile nennt ihr Quellenfeld; Patientenangaben bleiben
// Patientenangaben. Ärztliche Korrekturen stehen neben der Originalangabe, nie an ihrer Stelle.
export function caseOverview(intake, ctx = {}) {
  const c = intake?.concern ?? {};
  const id = intake?.identity ?? {};
  const age = ageOf(intake, ctx);
  const corrections = intake?.doctorCorrections ?? [];
  const confirmed = intake?.doctorConfirmedItems ?? {};
  const mark = field => (confirmed[field] ? {doctorConfirmed: {by: confirmed[field].by, at: confirmed[field].at}} : {});
  const opt = (field, value) => (value === null || value === undefined ? null : optionLabel(field, value));
  const stateText = field => LABELS[answerStateOf(intake, field)];
  const say = (field, text) => (isOpenState(answerStateOf(intake, field)) ? stateText(field) : text);

  const anlass = [LINE(`${kindLabel(intake?.kind)}${age !== null ? ` · ${age} Jahre` : ''}${id.insurance ? ` · ${id.insurance === 'unklar' ? 'Versicherung unklar' : id.insurance} (laut Angabe)` : ''}`, 'kind')];
  if (c.text) anlass.push(LINE(`In eigenen Worten: „${c.text}“`, 'concern.text', {quote: true}));
  if (c.goal) anlass.push(LINE(`Persönliches Ziel: „${c.goal}“`, 'concern.goal', {quote: true, ...mark('concern.goal')}));
  else if (answerStateOf(intake, 'concern.goal') === 'trifft_nicht_zu') anlass.push(LINE('Persönliches Ziel: kein bestimmtes Ziel genannt', 'concern.goal'));

  const ort = (c.locations?.length ? locationLines(intake) : [`Körperstelle: ${say('concern.region', c.region ?? 'nicht angegeben')}${c.side ? `, Seite ${c.side}` : ''}`])
    .map(text => LINE(text, c.locations?.length ? 'concern.locations' : 'concern.region', mark('concern.locations')));
  for (const correction of corrections.filter(x => x.target === 'location')) {
    ort.push({text: `Ärztlich korrigiert: ${zoneById(correction.from)?.label ?? 'ohne Zone'} → ${zoneById(correction.to)?.label ?? correction.to}${correction.note ? ` („${correction.note}“)` : ''}`, sourceField: 'concern.locations', stage: 'aerztlicher_befund', by: correction.by, at: correction.at});
  }
  const verlauf = [
    LINE(`Seit: ${say('concern.since', opt('concern.since', c.since) ?? 'nicht angegeben')}`, 'concern.since', mark('concern.since')),
    LINE(`Beginn: ${say('concern.onset', opt('concern.onset', c.onset))}`, 'concern.onset', mark('concern.onset')),
    LINE(`Seit Beginn: ${say('concern.course', opt('concern.course', c.course))}`, 'concern.course', mark('concern.course')),
    LINE(`Wie oft: ${say('concern.frequency', opt('concern.frequency', c.frequency))}`, 'concern.frequency'),
    // Stärke immer mit Bezug (KI-Review fachärztlich MO4): ohne Bezug ist die Zahl nicht vergleichbar.
    LINE(`Stärke laut Patient: ${say('concern.intensity', c.intensity !== null && c.intensity !== undefined
      ? `${c.intensity} von 10 (${c.intensityRef ? `${opt('concern.intensityRef', c.intensityRef)}${c.intensityActivity ? `: ${c.intensityActivity}` : ''}` : 'Bezug nicht angegeben'})` : null)}`, 'concern.intensity'),
    LINE(`Wann es auftritt: ${say('concern.triggers', (c.triggers ?? []).map(x => opt('concern.triggers', x)).join(', '))}`, 'concern.triggers', mark('concern.triggers')),
    LINE(`Was hilft: ${say('concern.relief', (c.relief ?? []).map(x => opt('concern.relief', x)).join(', '))}`, 'concern.relief')
  ];
  const funktion = (c.activities ?? []).filter(a => ['schwerer', 'nicht_moeglich'].includes(a.status))
    .map(a => LINE(`${optionLabel('concern.activities', a.activity)}: ${ACTIVITY_STATUSES.find(s => s.value === a.status)?.label}`, 'concern.activities', mark('concern.activities')));
  const unchanged = (c.activities ?? []).filter(a => a.status === 'geht_wie_frueher').map(a => optionLabel('concern.activities', a.activity));
  if (unchanged.length) funktion.push(LINE(`Geht wie vor den Beschwerden: ${unchanged.join(', ')}`, 'concern.activities'));
  if (!c.activities?.length) funktion.push(LINE(`Alltag: ${stateText('concern.activities')}`, 'concern.activities'));
  const beobachtungen = c.observations?.length ? (c.observations[0] === 'keine' ? [LINE('Beobachtungen: ausdrücklich keine der genannten', 'concern.observations')]
    : c.observations.map(x => LINE(opt('concern.observations', x), 'concern.observations', mark('concern.observations')))) : [LINE(`Beobachtungen: ${stateText('concern.observations')}`, 'concern.observations')];
  if ((c.observations ?? []).includes('steif_morgens')) beobachtungen.push(LINE(`Morgensteifigkeit: ${say('concern.stiffnessDuration', opt('concern.stiffnessDuration', c.stiffnessDuration) ?? 'Dauer nicht angegeben')}`, 'concern.stiffnessDuration'));

  const relevant = [];
  const urgent = c.urgentSigns ?? [];
  relevant.push(LINE(urgent.includes('keine') ? 'Warnzeichen heute: keine angekreuzt (keine Entwarnung)' : urgent.length ? `Warnzeichen heute: ${urgent.map(x => opt('concern.urgentSigns', x)).join('; ')}` : `Warnzeichen heute: ${stateText('concern.urgentSigns')}`, 'concern.urgentSigns'));
  if (id.accident && id.accident !== 'nein') relevant.push(LINE(`Unfall: ${opt('identity.accident', id.accident)}${id.accidentDate ? `, am ${id.accidentDate}` : ''}`, 'identity.accident'));
  for (const field of ['concern.priorExams', 'concern.priorTreatments', 'concern.backSigns']) {
    const value = fieldValue(intake, field);
    if (Array.isArray(value) && value.length) relevant.push(LINE(`${label(field)}: ${value.map(x => opt(field, x)).join(', ')}`, field));
  }
  for (const field of ['concern.medications', 'concern.allergies', 'concern.conditions']) {
    const value = fieldValue(intake, field);
    if (value?.state) relevant.push(LINE(`${label(field)}: ${value.state === 'bekannt' ? `ja${value.text ? ` („${value.text}“)` : ''}` : value.state === 'keine' ? 'nein' : 'weiß ich nicht'}`, field));
  }

  const luecken = KEY_GAPS.map(field => ({field, state: answerStateOf(intake, field)})).filter(x => isOpenState(x.state))
    .map(x => ({text: `${label(x.field)}: ${LABELS[x.state]}`, sourceField: x.field, state: x.state}));
  for (const l of (c.locations ?? []).filter(x => !x.confirmed)) luecken.push({text: `Stelle nicht vom Patienten bestätigt: ${zoneById(l.zoneId)?.label ?? l.text}`, sourceField: 'concern.locations', state: 'unbestaetigt'});
  const widersprueche = (intake?.flags ?? []).filter(f => f.code === 'widerspruch').map(f => ({text: f.text, sourceField: f.source}));
  const hinweise = (intake?.flags ?? []).filter(f => f.code !== 'widerspruch').map(f => ({text: f.text, sourceField: f.source, code: f.code}));
  return {stage: 'zusammenfassung', stageLabel: STAGE_LABELS.zusammenfassung, sections: [
    {key: 'anlass', title: 'Anlass und Sicht des Patienten', lines: anlass},
    {key: 'ort', title: 'Wo', lines: ort},
    {key: 'verlauf', title: 'Verlauf', lines: verlauf},
    {key: 'funktion', title: 'Was im Alltag schwerer fällt', lines: funktion},
    {key: 'beobachtungen', title: 'Beobachtungen des Patienten', lines: beobachtungen},
    {key: 'relevant', title: 'Weitere Angaben', lines: relevant},
    {key: 'luecken', title: 'Fehlt oder unsicher', lines: luecken},
    {key: 'widersprueche', title: 'Widersprüche', lines: widersprueche},
    {key: 'hinweise', title: 'Hinweise', lines: hinweise}
  ]};
}

// ---------------------------------------------------------------- Hypothesen (nur auf Anforderung)

// Auswertung eines deklarativen Kriteriums. Ergebnis {result: 'ja'|'nein'|'offen', evidence: Text, field}.
export function evaluate(test, intake, ctx = {}) {
  const c = intake?.concern ?? {};
  if (!test || typeof test !== 'object') return {result: 'offen', field: null, evidence: 'Kriterium ohne Prüfung'};
  // Runde 10: any = eine von mehreren Angaben genügt (z. B. Anlaufschmerz aus dem Knie-Muster oder den Auslösern). Ergebnis „ja“, sobald eine zutrifft;
  // „nein“, wenn die erste (Hauptfrage) verneint ist und keine zutrifft; sonst offen (Feld und Zustand der ersten offenen Angabe).
  if (Array.isArray(test.any)) {
    const results = test.any.map(t => evaluate(t, intake, ctx));
    const hit = results.find(r => r.result === 'ja');
    if (hit) return hit;
    if (results[0]?.result === 'nein' || results.every(r => r.result === 'nein')) return {...results[0], result: 'nein'};
    return results.find(r => r.result === 'offen') ?? results[0];
  }
  // all = alle Angaben müssen zutreffen (z. B. Kribbeln und Ort).
  if (Array.isArray(test.all)) {
    const results = test.all.map(t => evaluate(t, intake, ctx));
    const no = results.find(r => r.result === 'nein');
    if (no) return no;
    const open = results.find(r => r.result === 'offen');
    if (open) return open;
    return {...results[0], evidence: results.map(r => r.evidence).join(' · ')};
  }
  if (test.field === 'age') {
    const age = ageOf(intake, ctx);
    if (age === null) return {result: 'offen', field: 'identity.birthDate', evidence: 'Alter unbekannt'};
    const ok = (test.min === undefined || age >= test.min) && (test.max === undefined || age <= test.max);
    return {result: ok ? 'ja' : 'nein', field: 'identity.birthDate', evidence: `${age} Jahre`};
  }
  if (test.field === 'location') {
    const zones = (c.locations ?? []).filter(l => !test.mainOnly || l === mainLocation(c.locations)).map(l => zoneById(l.zoneId)).filter(Boolean);
    if (!zones.length) return {result: c.region ? (test.region && test.region !== c.region ? 'nein' : 'offen') : 'offen', field: 'concern.locations', evidence: c.region ? `Stelle ${c.region} (ohne genaue Markierung)` : 'keine Stelle markiert'};
    const hit = zones.find(z => (!test.region || z.region === test.region) && (!test.aspectIn || test.aspectIn.includes(z.aspect)) && (!test.zoneIn || test.zoneIn.includes(z.key)));
    return hit ? {result: 'ja', field: 'concern.locations', evidence: hit.label} : {result: 'nein', field: 'concern.locations', evidence: zones.map(z => z.label).join(', ')};
  }
  if (test.field === 'radiation') {
    // Nur die Ausstrahlung der Hauptbeschwerde zählt (MD5-7); test.anyLocation wertet alle Stellen aus.
    const main = mainLocation(c.locations);
    const targets = (test.anyLocation ? (c.locations ?? []) : main ? [main] : []).flatMap(l => l.radiatesTo ?? []).map(zoneById).filter(Boolean);
    if (main && !test.anyLocation && main.radiation === 'unbekannt') return {result: 'offen', field: 'concern.locations', evidence: 'Ausstrahlung: weiß ich nicht'};
    // Review PR2-1 (R10, Schleife 2): „Ja“ ohne Ziel – grobe Richtung aus details['concern.radiationReach'] („ins Bein, wie weit offen“).
    if (main && !test.anyLocation && main.radiation === 'ja' && !targets.length) {
      const dir = String(main.details?.['concern.radiationReach'] ?? 'offen').split('_')[0];
      const wantsLeg = (test.zoneIn ?? []).some(k => LEG_KEY.test(k)) || (test.regionIn ?? []).some(r => ['Hüfte', 'Knie', 'Fuß/Sprunggelenk'].includes(r));
      const wantsArm = (test.zoneIn ?? []).some(k => ARM_KEY.test(k)) || (test.regionIn ?? []).some(r => ['Schulter', 'Ellenbogen', 'Hand/Handgelenk'].includes(r));
      if (dir === 'offen' || (!wantsLeg && !wantsArm)) return {result: 'offen', field: 'concern.locations', evidence: 'Ausstrahlung: ja, bis wohin offen'};
      const hit = (dir === 'bein' && wantsLeg) || (dir === 'arm' && wantsArm);
      return {result: hit ? 'ja' : 'nein', field: 'concern.locations', evidence: dir === 'bein' ? 'strahlt ins Bein aus (wie weit offen)' : 'strahlt in den Arm aus (wie weit offen)'};
    }
    if (!(c.locations ?? []).length) return {result: 'offen', field: 'concern.locations', evidence: 'keine Stelle markiert'};
    const hit = targets.find(z => (!test.regionIn || test.regionIn.includes(z.region)) && (!test.zoneIn || test.zoneIn.includes(z.key)));
    return hit ? {result: 'ja', field: 'concern.locations', evidence: `strahlt aus bis ${hit.label}`} : {result: 'nein', field: 'concern.locations', evidence: targets.length ? `Ausstrahlung: ${targets.map(z => z.label).join(', ')}` : 'keine Ausstrahlung markiert'};
  }
  const field = test.field;
  const state = answerStateOf(intake, field);
  if (isOpenState(state)) return {result: 'offen', field, evidence: `${label(field)}: ${LABELS[state]}`};
  const value = fieldValue(intake, field);
  // Unsicherer Unfallbezug ist offen, nicht „kein Unfall“ (MD5-9).
  if (field === 'identity.accident' && (value === 'unklar' || value === null || value === undefined)) return {result: 'offen', field, evidence: 'Unfall: unsicher bzw. nicht angegeben'};
  // Praxisreview A8-10: Beleg zum Unfall kurz aus Ort und Zeitpunkt der Stelle („Unfall: bei der Arbeit, heute oder gestern“).
  if (field === 'identity.accident' && (test.in || test.equals !== undefined) && (intake?.identity?.accidentPlace || c.injuryWhen)) {
    const hit = test.in ? test.in.includes(value) : value === test.equals;
    const lowerFirst = text => String(text ?? '').replace(/^\p{Lu}(?!\p{Lu})/u, ch => ch.toLowerCase());
    const bits = [intake?.identity?.accidentPlace ? lowerFirst(optionLabel('identity.accidentPlace', intake.identity.accidentPlace)) : value === 'anderer' ? 'anderer Unfall' : null, c.injuryWhen ? lowerFirst(optionLabel('concern.injuryWhen', c.injuryWhen)) : null].filter(Boolean);
    return {result: hit ? 'ja' : 'nein', field, evidence: `Unfall: ${bits.join(', ')}`};
  }
  if (field === 'concern.activities') {
    const entry = (value ?? []).find(a => a.activity === test.activity);
    if (!entry || entry.status === 'unbekannt') return {result: 'offen', field, evidence: `${optionLabel(field, test.activity)}: nicht angegeben`};
    if (entry.status === 'mache_ich_nicht') return {result: 'offen', field, evidence: `${optionLabel(field, test.activity)}: trifft nicht zu`};
    const ok = (test.statusIn ?? ['schwerer', 'nicht_moeglich']).includes(entry.status);
    return {result: ok ? 'ja' : 'nein', field, evidence: `${optionLabel(field, test.activity)}: ${ACTIVITY_STATUSES.find(s => s.value === entry.status)?.label}`};
  }
  const words = list => list.map(x => optionLabel(field, x)).join(', ');
  // Runde 10: onlyWithin = Angabe liegt ausschließlich in dieser Liste (z. B. Kribbeln nur an Ring- und kleinem Finger).
  if (test.onlyWithin) {
    const list = Array.isArray(value) ? value : [value];
    return {result: list.length && list.every(x => test.onlyWithin.includes(x)) ? 'ja' : 'nein', field, evidence: `${label(field)}: ${words(list)}`};
  }
  if (test.includesAny) {
    const list = Array.isArray(value) ? value : [value];
    const hit = test.includesAny.filter(x => list.includes(x));
    return {result: hit.length ? 'ja' : 'nein', field, evidence: `${label(field)}: ${words(list)}`};
  }
  if (test.equals !== undefined) return {result: value === test.equals ? 'ja' : 'nein', field, evidence: `${label(field)}: ${optionLabel(field, value)}`};
  if (test.in) return {result: test.in.includes(value) ? 'ja' : 'nein', field, evidence: `${label(field)}: ${optionLabel(field, value)}`};
  if (test.min !== undefined || test.max !== undefined) {
    const n = Number(value);
    if (!Number.isFinite(n)) return {result: 'offen', field, evidence: `${label(field)}: keine Zahl`};
    return {result: (test.min === undefined || n >= test.min) && (test.max === undefined || n <= test.max) ? 'ja' : 'nein', field, evidence: `${label(field)}: ${n}`};
  }
  return {result: 'offen', field, evidence: 'Kriterium nicht auswertbar'};
}

const LEG_KEY = /oberschenkel|schienbein|wade|ferse|fuss|sprunggelenk|kniekehle|gesaess|knie|zehe/;
const ARM_KEY = /oberarm|unterarm|ellenbogen|hand|finger|schulter/;
// Warnzeichen und dringliche Hinweise eines Vorgangs (für den Vorrang vor Hypothesen).
export function urgentOf(intake) {
  const signs = (intake?.concern?.urgentSigns ?? []).filter(x => x !== 'keine' && x !== 'unbekannt').map(x => ({text: `Warnzeichen: ${optionLabel('concern.urgentSigns', x)}`, sourceField: 'concern.urgentSigns'}));
  const flags = (intake?.flags ?? []).filter(f => f.code === 'dringlich' && f.source !== 'concern.urgentSigns').map(f => ({text: f.text, sourceField: f.source}));
  return [...signs, ...flags];
}
// Mindestinformation für Hypothesen: Stelle der Hauptbeschwerde und mindestens zwei beantwortete Angaben zu Alltag, Auslösern,
// Beginn, Verlauf oder Beobachtungen. Sonst nur die Fallübersicht (keine Scheinsicherheit).
const DESCRIPTIVE = ['concern.activities', 'concern.triggers', 'concern.onset', 'concern.course', 'concern.observations'];
export function informationState(intake) {
  const c = intake?.concern ?? {};
  const mainZone = zoneById(mainLocation(c.locations)?.zoneId);
  const region = mainZone?.region ?? c.region ?? null;
  const regions = mainZone ? regionsOfZone(mainZone) : region ? [region] : [];
  const answered = DESCRIPTIVE.filter(f => !isOpenState(answerStateOf(intake, f)));
  if (!region || region === 'andere Stelle') return {ok: false, region, reason: 'Keine eindeutige Körperstelle der Hauptbeschwerde. Bitte zuerst im Gespräch klären.'};
  if (answered.length < 2) return {ok: false, region, reason: `Zu wenige beschreibende Angaben (${answered.length} von ${DESCRIPTIVE.length}). Die Informationslage erlaubt keine Hypothesen.`};
  return {ok: true, region, regions, answered};
}

// Eine Quelle ist nur nutzbar, wenn sie abgerufen wurde und am Auswertungstag nicht abgelaufen ist (validUntil, Vermerk „abgelaufen“).
// Ablauf gegen das spätere von Demotag und echtem Tagesdatum prüfen (MD5-16), damit eine abgelaufene Quelle nicht im Demostand weiterlebt.
const today = () => new Date().toISOString().slice(0, 10);
export const usableSource = (source, date = null) => {
  const day = [date, today()].filter(Boolean).sort().at(-1);
  // Quellen mit erkennbarem Nutzungsvorbehalt (usage: 'vorbehalt') werden bis zur Klärung nicht verwendet (Quellenreview W17).
  return Boolean(source?.verified === true && source.usage !== 'vorbehalt' && !/^abgelaufen/i.test(String(source.validity ?? '')) && !(source.validUntil && source.validUntil < day));
};
export const FRESH_INJURY_REASON = 'frische Verletzung – zunächst Verletzungsfolgen abklären';
const FRESH_WHEN = ['heute_gestern', 'tage', 'wochen'];
// Frische Verletzung der Hauptstelle (Sicht je Stelle über intakeForLocation): Stellenangabe der Hauptbeschwerde bzw. projiziertes Feld.
export function freshInjury(intake) {
  if (!['ja', 'anderer'].includes(intake?.identity?.accident)) return false;
  const main = mainLocation(intake?.concern?.locations);
  const when = main?.details?.['concern.injuryWhen'] ?? intake?.concern?.injuryWhen ?? null;
  return FRESH_WHEN.includes(when);
}
// Alle Felder eines (auch zusammengesetzten) Kriteriums.
export const testFields = test => (!test || typeof test !== 'object' ? [] : Array.isArray(test.any) ? test.any.flatMap(testFields) : Array.isArray(test.all) ? test.all.flatMap(testFields) : test.field ? [test.field] : []);
// Offene tragende Kriterien eines ausgeblendeten Eintrags (nicht erfragt, übersprungen, unsicher) – Grund für „tragende Angabe offen“.
const openCarrying = criteria => criteria.filter(c => c.carrying && c.result === 'offen' && !c.hideMissing);
// kb: KNOWLEDGE_BASE aus src/knowledge.mjs. ctx: {patient, date}. Ergebnis {status, reason?, region, items, notShown, disclaimer, ordering}.
export function hypotheses(intake, kb, ctx = {}) {
  const base = {disclaimer: DISCLAIMER, ordering: ORDERING_NOTE, stage: 'hypothese', stageLabel: STAGE_LABELS.hypothese, kbVersion: kb?.version ?? null, kbStatus: kb?.status ?? null};
  if (!kb || !Array.isArray(kb.entries) || !Array.isArray(kb.sources)) return {...base, status: 'nicht_verfuegbar', reason: 'Wissensbasis nicht verfügbar. Die Fallübersicht bleibt nutzbar.', items: [], notShown: []};
  const info = informationState(intake);
  if (!info.ok) return {...base, status: 'zu_wenig_angaben', reason: info.reason, region: info.region, items: [], notShown: []};
  // Warnzeichen haben Vorrang (fachärztliches KI-Review MD5-1): Ohne ausdrückliche Kenntnisnahme werden keine Hypothesen gezeigt;
  // danach stehen die Warnzeichen als erster Block über der Liste. Eine Hypothese darf eine Eskalation nie verdecken.
  const urgent = urgentOf(intake);
  if (urgent.length && ctx.urgentAcknowledged !== true) return {...base, status: 'warnzeichen_vorrang', urgent, region: info.region, items: [], notShown: [],
    reason: 'Es gibt Warnzeichen bzw. einen dringlichen Hinweis. Bitte zuerst diese ärztlich einordnen; mögliche Erklärungen danach nur auf ausdrücklichen Wunsch.'};
  const otherRegions = [...new Set((intake?.concern?.locations ?? []).filter(l => l !== mainLocation(intake?.concern?.locations)).map(l => zoneById(l.zoneId)?.region).filter(r => r && !info.regions.includes(r)))];
  const age = ageOf(intake, ctx);
  const sourceById = new Map(kb.sources.map(s => [s.id, s]));
  const notes = intake?.hypothesisNotes ?? {};
  const items = [];
  const notShown = [];
  for (const entry of kb.entries.filter(e => info.regions.includes(e.region))) {
    // Geltungsbereich Alter (MD5-4): Einträge gelten für Erwachsene bzw. laut Quelle ab minAge; bei Kindern und Jugendlichen nicht anzeigen.
    if (age !== null && age < (entry.minAge ?? DEFAULT_MIN_AGE)) { notShown.push({id: entry.id, label: entry.label, reason: `außerhalb des Geltungsbereichs (ab ${entry.minAge ?? DEFAULT_MIN_AGE} Jahren)`}); continue; }
    const all = (entry.sources ?? []).map(ref => ({...ref, source: sourceById.get(ref.sourceId)})).filter(x => x.source?.verified === true);
    // Runde 7: Ist das Nutzungsrecht auch nur einer zugrunde liegenden Quelle ungeklärt, wird der ganze Eintrag nicht gezeigt – seine
    // Kriterien paraphrasieren diese Quelle mit (z. B. NICE neben einer deutschen Leitlinie).
    // Runde 8 (M8-16): gesperrte Platzhalter (blocked) ohne Kriterien; ebenfalls „Nutzungsrecht ungeklärt“, nie „passt nicht“.
    if (entry.blocked || all.some(x => x.source.usage === 'vorbehalt')) { notShown.push({id: entry.id, label: entry.label, reason: 'Nutzungsrecht der Quelle ungeklärt'}); continue; }
    const sources = all.filter(x => usableSource(x.source, ctx.date));
    if (!sources.length) {
      const reason = !all.length ? 'keine abgerufene Quelle' : all.some(x => x.source.usage === 'vorbehalt') ? 'Nutzungsrecht der Quelle ungeklärt' : 'Quelle abgelaufen';
      const ex = all.find(x => x.source.validUntil);
      // R10-Review F3-18 (Schleife 3): Grund mit Gültigkeitsende und Hinweis zur Nachfolge (expiryNote der Quelle) – nie still verlängert.
      notShown.push({id: entry.id, label: entry.label, reason, ...(reason === 'Quelle abgelaufen' ? {expiredText: `Quelle ${ex?.source.registry ?? ex?.source.id ?? ''} ${ex?.source.validUntil ? `nur gültig bis ${ex.source.validUntil.split('-').reverse().join('.')}` : 'abgelaufen'}, nicht mehr nutzbar${ex?.source.expiryNote ? `; ${ex.source.expiryNote}` : ''}`,
        expiredShort: `Quelle abgelaufen – ${entry.label.replace(/ – mögliche Erklärung \(zu prüfen\)$/, '')}${ex?.source.validUntil ? ` (gültig bis ${ex.source.validUntil.split('-').reverse().join('.')})` : ''}`} : {})});
      continue;
    }
    // Runde 8 (M8-15): Einträge mit hideAfterFreshInjury (z. B. Knie-Arthrose) bei frischer Verletzung an der Stelle nicht als Erklärung zeigen.
    // Frisch: Unfall an dieser Stelle (identity.accident ja/anderer, nicht „unklar“) und Zeitpunkt heute/gestern, letzte 7 Tage oder 1–6 Wochen.
    if (entry.hideAfterFreshInjury && freshInjury(intake)) { notShown.push({id: entry.id, label: entry.label, reason: FRESH_INJURY_REASON}); continue; }
    const forList = [];
    const against = [];
    const context = [];
    const results = new Map();
    const missing = new Map();
    const criteria = [];
    const carryingIds = new Set([...(entry.requires ?? []), ...(entry.requiresAny ?? [])]);
    // Praxisreview A8-10: Bei angegebenem Unfallzeitpunkt an der Stelle gilt der Beginn als beantwortet (nicht unter „Fehlt“).
    // Runde 10 (Analyse 5.4): ebenso der Unfalltag (U6) – der Zeitpunkt an der Stelle (U3) deckt ihn.
    const covered = field => (field === 'concern.onset' || field === 'identity.accidentDate') && Boolean(intake?.concern?.injuryWhen);
    let excludedBy = null;
    for (const criterion of entry.criteria ?? []) {
      const r = evaluate(criterion.test, intake, ctx);
      results.set(criterion.id, r.result);
      const state = criterionState(intake, r);
      const answerKey = answerKeyOf(intake, r.field);
      const basis = criterion.basis ? {basis: criterion.basis} : {};
      const shown = {criterion: criterion.text, evidence: r.evidence, sourceField: r.field, state, answerKey, ...basis};
      criteria.push({id: criterion.id, kind: criterion.kind, text: criterion.text, carrying: carryingIds.has(criterion.id), result: r.result, state, answerKey, evidence: r.evidence, sourceField: r.field,
        ...(r.result === 'offen' ? {openLabel: openLabelOf(r, state)} : {}),
        ...basis, ...(criterion.excludes ? {excludes: true} : {}), ...(criterion.hideMissing ? {hideMissing: true} : {})});
      if (criterion.excludes && criterion.kind === 'against' && r.result === 'ja') excludedBy ??= criterion;
      if (r.result === 'offen') {
        if (r.field && !covered(r.field) && !criterion.hideMissing) {
          const prev = missing.get(r.field);
          missing.set(r.field, {field: r.field, text: openLabelOf(r, state), state, answerKey,
            carrying: Boolean(prev?.carrying || carryingIds.has(criterion.id)), criteria: [...(prev?.criteria ?? []), criterion.id]});
        }
        continue;
      }
      // Kontext (Quellenreview W3/W4/W7): Eingangsbedingung oder Rahmen der Quelle, kein Argument dafür oder dagegen.
      if (criterion.kind === 'kontext') { context.push({...shown, met: r.result === 'ja'}); continue; }
      const hitFor = (criterion.kind === 'for' && r.result === 'ja');
      const hitAgainst = (criterion.kind === 'against' && r.result === 'ja') || (criterion.kind === 'for' && r.result === 'nein' && criterion.absentSpeaksAgainst);
      if (hitFor) forList.push(shown);
      else if (hitAgainst) against.push(shown);
    }
    // R10-Review DR10-10: Eine Angabe, die über ein anderes Feld schon belegt ist (z. B. „Ausschütteln hilft“ im Hand-Muster), wird nicht
    // zusätzlich als offen geführt.
    const answeredVia = new Set((entry.criteria ?? []).filter(c => results.get(c.id) === 'ja').flatMap(c => testFields(c.test)));
    for (const field of entry.missingFields ?? []) {
      if (!isOpenState(answerStateOf(intake, field)) || missing.has(field) || covered(field) || answeredVia.has(field)) continue;
      const state = criterionState(intake, {result: 'offen', field});
      missing.set(field, {field, text: openLabelOf({field}, state), state, answerKey: answerKeyOf(intake, field), carrying: false, criteria: []});
    }
    // Runde 10 (Entscheidung 5): Eine Angabe außerhalb des Geltungsbereichs der Quelle blendet den Eintrag aus (z. B. axSpA bei kurzer Dauer) – mit Grund.
    if (excludedBy) { notShown.push({id: entry.id, label: entry.label, reason: `außerhalb des Geltungsbereichs laut Angabe: ${excludedBy.text}`, criteria}); continue; }
    if (!forList.length) { notShown.push({id: entry.id, label: entry.label, reason: 'keine passende Angabe', criteria, openCarrying: openCarrying(criteria)}); continue; }
    // Anzeige nur, wenn ein tragendes Kriterium zutrifft (requires: alle, requiresAny: mindestens eines) – nicht schon wegen Alter oder Dauer.
    if ((entry.requires ?? []).some(id => results.get(id) !== 'ja') || (entry.requiresAny?.length && !entry.requiresAny.some(id => results.get(id) === 'ja'))) { notShown.push({id: entry.id, label: entry.label, reason: 'tragende Angabe fehlt', criteria, openCarrying: openCarrying(criteria)}); continue; }
    // R10-Review DR10-2: requiresAnyOf – mindestens eine Gruppe muss vollständig zutreffen (z. B. Anlaufschmerz, oder Belastungsschmerz ab 40 Jahren).
    // R10-Review F2-1 (Schleife 2): Gruppen, die nur an einer offenen Angabe scheitern (z. B. Alter unbekannt), führen diese als offene tragende Angabe;
    // der Grund nennt dann „bei unbekanntem Alter“ statt „unter 40 Jahren“. Sonst ist es eine KI-Regel (kiRule) – nie „Quellenrechte ungeklärt“.
    if (entry.requiresAnyOf?.length && !entry.requiresAnyOf.some(group => group.every(id => results.get(id) === 'ja'))) {
      const openGroups = entry.requiresAnyOf.filter(group => group.every(id => ['ja', 'offen'].includes(results.get(id))) && group.some(id => results.get(id) === 'offen'));
      const openIds = new Set(openGroups.flatMap(group => group.filter(id => results.get(id) === 'offen')));
      const opened = criteria.filter(c => openIds.has(c.id) && !c.hideMissing).map(c => ({...c, carrying: true}));
      const ageOpen = opened.some(c => c.sourceField === 'identity.birthDate');
      const why = ageOpen && entry.requiresAnyOfReasonUnknown ? entry.requiresAnyOfReasonUnknown : entry.requiresAnyOfReason ?? 'keine Kombination tragender Angaben erfüllt';
      notShown.push({id: entry.id, label: entry.label, reason: `nicht spezifisch genug: ${why}`, criteria, ...(opened.length ? {openCarrying: opened} : {kiRule: true})}); continue;
    }
    // R10-Review F2-10: Altersschranke eines Eintrags (KI-Festlegung) – ab ageGate.min nur, wenn das Kriterium ageGate.requires zutrifft.
    if (entry.ageGate && age !== null && age >= entry.ageGate.min && results.get(entry.ageGate.requires) !== 'ja') {
      const gate = criteria.find(c => c.id === entry.ageGate.requires);
      notShown.push({id: entry.id, label: entry.label, reason: `nicht gezeigt: ${entry.ageGate.reason}`, criteria, ...(gate && gate.result === 'offen' ? {openCarrying: [{...gate, carrying: true}]} : {kiRule: true})}); continue;
    }
    // R10-Review F3-16 (Schleife 3): bei unbekanntem Alter und offenem Schrankenkriterium wie F2-1 – offene tragende Angabe „Alter: nicht bekannt“ (nicht still gezeigt).
    if (entry.ageGate && age === null && results.get(entry.ageGate.requires) === 'offen') {
      const gate = criteria.find(c => c.id === entry.ageGate.requires);
      const ageOpen = {id: 'alter-unbekannt', kind: 'kontext', text: 'Alter nicht bekannt', carrying: true, result: 'offen', state: 'nicht_erfragt', sourceField: 'identity.birthDate', answerKey: null, openLabel: AGE_UNKNOWN};
      notShown.push({id: entry.id, label: entry.label, reason: `nicht gezeigt: Alter nicht bekannt – ${entry.ageGate.reason}`, criteria, openCarrying: [ageOpen, ...(gate ? [{...gate, carrying: true}] : [])]}); continue;
    }
    // Runde 7 (Facharzt-Review F11): Ein tragendes Kriterium darf nicht allein durch eine KI-Zuordnung (basis ki-vorschlag) erfüllt sein.
    const carrying = [...carryingIds];
    const kiOnly = id => (entry.criteria ?? []).find(c => c.id === id)?.basis === 'ki-vorschlag';
    if (carrying.length && !carrying.some(id => results.get(id) === 'ja' && !kiOnly(id))) { notShown.push({id: entry.id, label: entry.label, reason: 'tragende Angabe nur über eine KI-Zuordnung erfüllt', criteria, openCarrying: openCarrying(criteria)}); continue; }
    const sourceList = sources.map(x => ({id: x.source.id, title: x.source.title, publisher: x.source.publisher, registry: x.source.registry ?? null, version: x.source.version ?? null, date: x.source.date ?? null,
      validity: x.source.validity ?? null, url: x.source.url ?? null, retrievedAt: x.source.retrievedAt ?? null, locator: x.locator ?? null,
      license: x.source.license ?? null, licenseUrl: x.source.licenseUrl ?? null, copyright: x.source.copyright ?? null, attribution: x.source.attribution ?? null, changes: x.source.changes ?? null}));
    // Runde 10: Klärungsschritte als Liste mit Herkunft (Quelle und Fundstelle des Eintrags) für „Im Termin prüfen“.
    const sourceRef = sourceList[0] ? {sourceId: sourceList[0].id, registry: sourceList[0].registry, locator: sourceList[0].locator} : null;
    // Runde 8: approval ('ausstehend' = KI-Entwurf ohne ärztliche Freigabe) und CC-BY-Pflichtangaben (license, licenseUrl, copyright,
    // attribution, changes) werden mitgeliefert; fehlen sie in der Wissensbasis, stehen sie auf null.
    items.push({id: entry.id, label: entry.label, region: entry.region, role: entry.role ?? 'erklaerung', scope: entry.scope ?? null, approval: entry.approval ?? null, approvalNote: entry.approvalNote ?? null,
      for: forList, against, context, missing: [...missing.values()], clarify: [...(entry.clarify ?? [])], criteria,
      // R10-Review DR10-4: eigene Untersuchungsschritte des Eintrags (Text mit Fundstelle bzw. basis 'ki'), sonst die Klärungsschritte.
      checks: entry.checks?.length ? entry.checks.map(c => ({text: c.text, step: true, ...(c.basis ? {basis: c.basis} : {}), sourceRef: c.basis === 'ki' ? null : sourceRef ? {...sourceRef, locator: c.locator ?? sourceRef.locator} : null}))
        : (entry.clarify ?? []).map(text => ({text, sourceRef})),
      sources: sourceList,
      note: notes[entry.id] ? {...notes[entry.id], label: HYPOTHESIS_NOTE_LABELS[notes[entry.id].status]} : null});
  }
  items.sort((a, b) => (a.role === 'abklaeren' ? 0 : 1) - (b.role === 'abklaeren' ? 0 : 1) || a.label.localeCompare(b.label, 'de'));
  const anyVerified = kb.sources.some(s => usableSource(s, ctx.date));
  const outOfScope = !items.length && notShown.length && notShown.every(n => n.reason.startsWith('außerhalb des Geltungsbereichs (ab'));
  // Runde 7 (Facharzt-Review F1): Sind Einträge wegen ungeklärter Quellenrechte ausgeblendet, heißt es nie „passt nicht“.
  const locked = notShown.filter(n => n.reason === 'Nutzungsrecht der Quelle ungeklärt');
  const lockedNote = locked.length ? `${locked.length} mögliche Erklärung(en) zu dieser Region wegen ungeklärter Quellenrechte ausgeblendet (${locked.map(n => n.label).join('; ')}) – dazu ist keine Aussage möglich.` : null;
  // Runde 10 (Entscheidung 5): abgelaufene Quelle mit Grund nennen, nie still weglassen (Analyse 4.4).
  const expired = notShown.filter(n => n.reason === 'Quelle abgelaufen');
  const expiredNote = expired.length ? `${expired.map(n => `${n.label}: ${n.expiredText}`).join('; ')} – dazu ist keine Aussage möglich.` : null;
  // Runde 10 (Analyse 5.1): Ist eine tragende Angabe nicht erfragt, übersprungen oder unsicher, ist das der Grund – nicht die gesperrte Quelle.
  const openCarry = notShown.filter(n => (n.openCarrying ?? []).length);
  const openFields = [...new Map(openCarry.flatMap(n => n.openCarrying).map(c => [c.sourceField, c])).values()];
  // R10-Review F3-13: Ausstrahlung ohne Ziel heißt „Ausstrahlung: Ziel offen“ (nicht „Beschwerdestellen: nicht erfragt“).
  const openText = openFields.length ? `Zu dieser Stelle fehlt eine tragende Angabe: ${openFields.map(c => (c.sourceField === 'identity.birthDate' ? 'Alter (nicht bekannt)' : c.openLabel?.startsWith('Ausstrahlung') ? c.openLabel : `${label(c.sourceField)} (${CRITERION_STATE_LABELS[c.state] ?? 'offen'})`)).join(', ')} – im Termin klären (betrifft: ${openCarry.map(n => n.label).join('; ')}).` : null;
  const noEntry = !kb.entries.some(e => info.regions.includes(e.region));
  // R10-Review F2-1: Von einer KI-Regel ausgeblendete Einträge werden mit Grund und Kennzeichnung genannt (nicht hinter „Quellenrechte“ versteckt).
  const kiHidden = notShown.filter(n => n.kiRule);
  const kiNote = kiHidden.length ? `${kiHidden.map(n => `${n.label.replace(/ – mögliche Erklärung \(zu prüfen\)$/, '')} ausgeblendet: ${n.reason.replace(/^nicht (spezifisch genug|gezeigt): /, '')}`).join('; ')}.` : null;
  // Runde 10: Rahmen je Region – was die Wissensbasis an dieser Stelle nicht abdeckt (kb.regions[region].notCovered).
  const notCovered = [...new Set(info.regions.flatMap(r => kb.regions?.[r]?.notCovered ?? []))];
  const status = !anyVerified ? 'keine_belegte_wissensbasis' : items.length ? 'ok' : outOfScope ? 'nicht_anwendbar' : noEntry ? 'kein_eintrag'
    : openText ? 'tragende_angabe_offen' : kiNote ? 'ki_regel' : locked.length ? 'quelle_gesperrt' : expired.length ? 'quelle_abgelaufen' : 'keine_passende_hypothese';
  const reason = !anyVerified ? 'Die Wissensbasis enthält keine abgerufene Quelle. Hypothesen werden nicht angezeigt.' : items.length ? null
    : outOfScope ? 'Die Wissensbasis gilt nicht für diese Altersgruppe. Keine Hypothesen; das ist keine Entwarnung.'
      : noEntry ? `Für diese Region (${info.region}) enthält die Demo-Wissensbasis keinen Eintrag. Keine Aussage möglich; das ist keine Entwarnung.`
        : openText ? `${openText}${kiNote ? ` ${kiNote}` : ''}${lockedNote ? ` ${lockedNote}` : ''} Das ist keine Entwarnung.`
          : kiNote ? `${kiNote}${lockedNote ? ` ${lockedNote}` : ''} Unter den übrigen hinterlegten Erklärungen passt keine. Das ist keine Entwarnung.`
          : locked.length ? `${lockedNote} Unter den übrigen hinterlegten Erklärungen passt keine. Das ist keine Entwarnung.`
            : expired.length ? `${expiredNote} Unter den übrigen hinterlegten Erklärungen passt keine. Das ist keine Entwarnung.`
              : 'Keine hinterlegte Erklärung passt zu den Angaben. Das ist keine Entwarnung.';
  // R10-Review F3-13: offene tragende Angaben auch neben gezeigten Erklärungen (openCarryingNote; Anzeige in der Arztsicht).
  return {...base, status, ...(lockedNote ? {lockedNote} : {}), ...(kiNote ? {kiNote} : {}), ...(expiredNote ? {expiredNote, expired: expired.map(n => ({id: n.id, label: n.label, text: n.expiredText, short: n.expiredShort}))} : {}), ...(openText && !items.length ? {openNote: openText} : {}),
    ...(openText && items.length ? {openCarryingNote: openText} : {}),
    region: info.region, regions: info.regions, otherRegions, notCovered, ...(urgent.length ? {urgent} : {}), reason, items, notShown};
}
