// Runde 10, Prüfschleife 3 (SD3-1, SD3-2, SD3-4, SD3-5, SD3-7, SD3-12): ein gemeinsames Punktemodell je Termin.
// Dieselben abhakbaren Punkte stehen in der Aufgabe, im Ankunftsdialog, in „Vorbereitung abschließen“, in der Heute-Zeile und in
// der Kalenderkachel. Geteiltes Modul ohne node:-Importe und ohne DOM (Server: src/portal-actions.mjs, Praxis: public/intake-model.mjs).
// Nur organisatorische Punkte (Unterlagen, Vordrucke, Rückfrage an den Arzt) – kein medizinischer Inhalt, keine Entscheidung.
// Der Stand je Punkt liegt am Termin (appointment.visitChecks[key] = {state, by, at, reason}); Aktion `checkVisitPoint`.
import * as AN from './anamnesis.mjs';
import {practiceRuleHits} from './practice-rules.mjs';
import {PREP_KIND} from './prep-paths.mjs';
import {regionsOfZone, zoneById} from './bodymap.mjs';

const list = value => (Array.isArray(value) ? value : []);
export const POINT_STATES = Object.freeze(['offen', 'erledigt', 'uebersprungen']);
export const MAX_SKIP_REASON = 200;

// Jüngste nicht abgebrochene Voranamnese zu einem Termin (wie prep-panel.mjs prepIntakeFor).
export function prepIntakeOf(state, appointmentId) {
  return list(state?.intakes).filter(i => i.kind === PREP_KIND && i.relatedAppointmentId === appointmentId && i.status !== 'abgebrochen')
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0] || null;
}
// Gilt die Voranamnese als vom Patienten bestätigt (Fassung liegt vor)?
export const isConfirmedPrep = intake => Boolean(intake && list(intake.prep?.confirmations).length);
const viewOf = intake => { try { return AN.confirmedView(intake); } catch { return intake; } };

// Organisatorische Punkte aus der bestätigten Voranamnese, gebündelte Aufträge in einzelne Punkte geteilt (SD3-5).
// [{key, text, hint, attention, when}] – when: 'vorab' (vor dem Termin), 'ankunft' (am Empfang), 'vorbereitung' (vor dem Arztkontakt).
export function prepPointsOf(intake) {
  if (!intake || !isConfirmedPrep(intake)) return [];
  let assist = [];
  try { assist = AN.assistItems(viewOf(intake)); } catch { assist = []; }
  const out = [];
  for (const a of assist) {
    const todo = String(a.todo || '');
    if (a.key === 'spritze') {
      // „…; Blutverdünner ja (Tabletten): vor der Spritze Dr. Demo fragen“ → eigener Punkt mit Aufmerksamkeit (Rückfrage an den Arzt).
      const thinner = /;\s*(Blutverdünner ja[^:]*):\s*vor der Spritze Dr\. Demo fragen/.exec(todo);
      if (thinner) out.push({key: 'vor:spritze-arzt', text: `Blutverdünner laut Patient${/\(([^)]+)\)/.exec(thinner[1]) ? ` (${/\(([^)]+)\)/.exec(thinner[1])[1]})` : ''}: vor der Spritze Dr. Demo fragen`,
        short: 'vor Spritze Dr. Demo fragen (Blutverdünner)',
        hint: 'Organisatorisch: Dr. Demo entscheidet über die Spritze; die Schwester gibt nur die Angabe weiter.', attention: true, when: 'vorbereitung'});
      out.push({key: 'vor:spritze', text: 'Spritze vorbereiten (nach Rücksprache mit Dr. Demo)', short: 'Spritze vorbereiten', hint: 'Der Patient wünscht eine Spritze. Ob gespritzt wird, entscheidet Dr. Demo im Termin.', attention: false, when: 'vorbereitung'});
      continue;
    }
    if (a.key === 'bilder') {
      const [main, ...rest] = todo.split(' – ');
      out.push({key: 'vor:bilder', text: main || 'Vorbefund anfordern', short: (main || 'Vorbefund anfordern').replace(/\s*\([^)]*\)\s*$/, ''), hint: rest.length ? `${rest.join(' – ').replace(/^./, c => c.toUpperCase())}.` : null, attention: false, when: 'vorab'});
      continue;
    }
    if (a.key === 'bescheinigung') { out.push({key: 'vor:bescheinigung', text: 'Bescheinigungsvordruck bereitlegen', short: 'Vordruck bereitlegen', hint: null, attention: false, when: 'ankunft'}); continue; }
    const [main, ...rest] = todo.split(' – ');
    out.push({key: `vor:${a.key}`, short: a.key === 'op_meinung' ? 'OP-Unterlagen bereitlegen' : 'Vorbefunde bereitlegen', text: rest.length ? `${rest.join(' – ').replace(/^./, c => c.toUpperCase())} (${main})` : main, hint: null, attention: false, when: 'vorab'});
  }
  return out;
}

// R11 Schwester (M11-3/M11-6/M11-7/M11-14): Punkte mit Antwort statt bloßem Haken. Die Antwort ist eine organisatorische Angabe
// der Schwester („nein“, „ja – Wirkstoff …“), kein Befund und keine Freigabe; bei „ja“ bzw. „weiß nicht“ ist der Punkt gekennzeichnet
// (flagged) und gehört in die Übergabe an Dr. Demo. ask = {options, flag, placeholder}.
export const MAX_POINT_VALUE = 200;
const ASK_YES_NO = (placeholder = null) => ({options: ['nein', 'ja', 'weiß nicht'], flag: ['ja', 'weiß nicht'], placeholder});
// Themen der Checkliste der Terminart (Wortlaut der Demo-Checkliste, settings.appointmentTypes[].prep).
const TOPICS = [
  {topic: 'blutverduenner', re: /Blutverdünn|Gerinnung/i, ask: () => ASK_YES_NO('bei ja: Wirkstoff, letzte Einnahme')},
  {topic: 'infekt', re: /Infekt|Fieber/i, ask: () => ASK_YES_NO('bei ja: kurz was')},
  {topic: 'allergie', re: /Allergi/i, ask: () => ASK_YES_NO('bei ja: welche')},
  {topic: 'diabetes', re: /Diabetes/i, ask: () => ASK_YES_NO()},
  {topic: 'schwangerschaft', re: /Schwanger/i, ask: () => ({options: ['nein', 'trifft nicht zu', 'ja / möglich', 'weiß nicht'], flag: ['ja / möglich', 'weiß nicht'], placeholder: null})},
  // Bedingter Punkt (M11-6): nur bei Selbstzahlerleistung – zeigt sich, sperrt aber nicht.
  {topic: 'selbstzahler', re: /^Bei Selbstzahlerleistung/i, optional: 'nur bei Selbstzahlerleistung'},
];
// Organisatorische Kurztitel für Verlauf und Ereignisse (M11-16): nur Punkte ohne medizinischen Bezug werden beim Namen genannt.
const LOG_SAFE = /^(Einwilligung liegt vor|Kostenklärung|Bei Selbstzahlerleistung|OP-Bericht|Vordruck|Bescheinigungsvordruck)/;
export const pointLogLabel = point => (point && LOG_SAFE.test(point.short || point.text || '') ? `„${point.short || point.text}“` : String(point?.key || '').startsWith('typ:') ? '(Checkliste der Terminart)' : '(aus der Voranamnese)');

// Angaben der bestätigten Voranamnese zu einem Thema (M11-6): {text, value} oder null. Nur Patientenangaben, ungeprüft.
function prepAnswerOf(intake, topic) {
  if (!intake || !isConfirmedPrep(intake)) return null;
  const c = viewOf(intake)?.concern || {};
  const day = (() => { const at = list(intake.prep?.confirmations).at(-1)?.at; return at ? `${String(at).slice(8, 10)}.${String(at).slice(5, 7)}.` : ''; })();
  const say = (value, text) => ({value, text: `laut Voranamnese${day ? ` (${day})` : ''}: ${text}`});
  if (topic === 'blutverduenner') {
    if (c.bloodThinner === 'nein') return say('nein', 'kein Blutverdünner');
    if (c.bloodThinner === 'ja') return say('ja', `Blutverdünner ja${c.bloodThinnerName ? ` („${c.bloodThinnerName}“)` : ''}`);
  }
  if (topic === 'allergie') {
    if (c.allergies?.state === 'keine') return say('nein', 'keine Allergie');
    if (c.allergies?.state === 'bekannt') return say('ja', `Allergie${c.allergies.text ? ` („${c.allergies.text}“)` : ''}`);
  }
  if (topic === 'diabetes') {
    const kinds = list(c.conditionKinds);
    if (kinds.includes('diabetes')) return say('ja', 'Diabetes');
    if (kinds.includes('keine')) return say('nein', 'kein Diabetes');
  }
  if (topic === 'schwangerschaft') {
    if (c.pregnancy === 'nein') return say('nein', 'nein');
    if (c.pregnancy === 'ja') return say('ja / möglich', 'möglich');
  }
  return null;
}

// Checkliste der Terminart (APPOINTMENT_TYPES.prep, Demo-Annahme, ärztlich festzulegen) als Punkte „typ:<n>“.
// R11 (M11-6): Themen, die schon ein Punkt der Voranamnese abdeckt (Blutverdünner vor der Spritze), entfallen hier; Antworten der
// Voranamnese stehen als Vorbelegung (prefill) zum Bestätigen bereit. Schlüssel bleiben der Index in der Checkliste.
export function typePointsOf(state, appt, intake = undefined) {
  const type = list(state?.settings?.appointmentTypes).find(t => t.id === appt?.type);
  const prepIntake = intake === undefined ? prepIntakeOf(state, appt?.id) : intake;
  const prepKeys = new Set(prepPointsOf(prepIntake).map(p => p.key));
  const out = [];
  list(type?.prep).forEach((text, n) => {
    const t = TOPICS.find(x => x.re.test(text));
    if (t?.topic === 'blutverduenner' && prepKeys.has('vor:spritze-arzt')) return;
    out.push({key: `typ:${n}`, text, short: text, hint: type.prepDemo !== false ? 'Demo-Checkliste der Terminart, ärztlich festzulegen' : null, attention: false, when: 'vorbereitung', demo: type.prepDemo !== false,
      topic: t?.topic ?? null, ask: t?.ask ? t.ask() : null, prefill: t ? prepAnswerOf(prepIntake, t.topic) : null, optional: t?.optional ?? null, phase: 'vor_arzt'});
  });
  return out;
}

// Ergänzungen der Punkte aus der Voranamnese (M11-3/M11-7/M11-14).
const AHEAD_DAYS = 3;
function workdaysBefore(date, days) {
  const d = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  let left = days;
  while (left > 0) { d.setUTCDate(d.getUTCDate() - 1); const wd = d.getUTCDay(); if (wd !== 0 && wd !== 6) left -= 1; }
  return d.toISOString().slice(0, 10);
}
function enrichPrep(point, appt) {
  if (point.key === 'vor:spritze-arzt') return {...point, ask: {options: ['Dr. Demo informiert', 'Dr. Demo noch nicht erreicht'], flag: ['Dr. Demo informiert', 'Dr. Demo noch nicht erreicht'], placeholder: 'Wirkstoff laut Medikationsplan, letzte Einnahme'}, phase: 'vor_arzt'};
  // Erst nach der Entscheidung von Dr. Demo (M11-7): sperrt „Bereit für Arzt“ nicht.
  if (point.key === 'vor:spritze') return {...point, phase: 'nach_arzt'};
  if (point.when === 'vorab') return {...point, ask: {options: ['liegt vor', 'mitgebracht', 'angefordert', 'nicht vorhanden'], flag: [], placeholder: null}, dueDate: appt?.date ? workdaysBefore(appt.date, AHEAD_DAYS) : null, phase: 'vor_arzt'};
  return {...point, phase: 'vor_arzt'};
}
// Ist eine Antwort gekennzeichnet (gehört in die Übergabe an Dr. Demo)?
export const isFlaggedValue = (point, value) => Boolean(point?.ask && typeof value === 'string' && point.ask.flag.some(f => value === f || value.startsWith(`${f} – `)));

// Alle Punkte eines Termins mit Stand: {intake, prep, type, all, open, done, blocking, flagged, total}. prep = Punkte aus der Voranamnese.
// blocking = offene Punkte, die „Bereit für Arzt“ sperren (ohne „nach Rücksprache“ und ohne bedingte Punkte; M11-4/M11-7).
export function visitPoints(state, appt) {
  if (!appt) return {intake: null, prep: [], type: [], all: [], open: [], done: [], blocking: [], flagged: [], total: 0};
  const intake = prepIntakeOf(state, appt.id);
  const checks = appt.visitChecks || {};
  const withState = p => {
    const c = checks[p.key];
    const value = typeof c?.value === 'string' ? c.value : null;
    return {...p, group: p.key.startsWith('typ:') ? 'terminart' : 'voranamnese', state: c && POINT_STATES.includes(c.state) ? c.state : 'offen', by: c?.by ?? null, at: c?.at ?? null, reason: c?.reason ?? null,
      value, flagged: isFlaggedValue(p, value)};
  };
  const prep = prepPointsOf(intake).map(p => withState(enrichPrep(p, appt)));
  const type = typePointsOf(state, appt, intake).map(withState);
  const all = [...prep, ...type];
  const open = all.filter(p => p.state === 'offen');
  return {intake, prep, type, all, open, done: all.filter(p => p.state !== 'offen'), blocking: open.filter(p => p.phase !== 'nach_arzt' && !p.optional), flagged: all.filter(p => p.flagged), total: all.length};
}
export const knownPointKeys = (state, appt) => new Set(visitPoints(state, appt).all.map(p => p.key));

// R11 Schwester – Lesefunktion für Arztansicht und Übergabe (docs/API.md „R11 Schwester“): Punkte eines Termins mit Stand und Antwort.
// Ausnahmen zuerst (gekennzeichnet, übersprungen, offen), dann erledigte. Kein medizinischer Inhalt über die Punkttexte hinaus.
export function visitPointsFor(state, appointmentId) {
  const appt = list(state?.appointments).find(a => a.id === appointmentId) || null;
  if (!appt) return null;
  const pts = visitPoints(state, appt);
  const rank = p => (p.flagged ? 0 : p.state === 'uebersprungen' ? 1 : p.state === 'offen' ? 2 : 3);
  const points = pts.all.map(p => ({key: p.key, group: p.group, text: p.text, short: p.short || p.text, state: p.state, value: p.value, reason: p.reason, by: p.by, at: p.at,
    flagged: p.flagged, attention: Boolean(p.attention), phase: p.phase, optional: p.optional || null, blocking: p.state === 'offen' && p.phase !== 'nach_arzt' && !p.optional}))
    .sort((a, b) => rank(a) - rank(b));
  const last = pts.done.map(p => p.at).filter(Boolean).sort().at(-1) || null;
  const lastBy = last ? pts.done.find(p => p.at === last)?.by ?? null : null;
  return {appointmentId: appt.id, intakeId: pts.intake?.id ?? null, total: pts.total, open: pts.open.length, blocking: pts.blocking.length, flagged: pts.flagged.length,
    skipped: pts.all.filter(p => p.state === 'uebersprungen').length, lastAt: last, lastBy, points};
}

// ---------------------------------------------------------------- Ärztliche Klärung aus denselben Regeldaten (SD3-2, SD3-12)

// Regeln, die in der Einordnung unter „Zuerst ausschließen“ stehen (Praxisregeln der bestätigten Fassung; Warnzeichen als eigene Zeile).
// Rückgabe [{id, locationId, today}] – ohne medizinischen Wortlaut; den liefert die Arztrolle selbst (Einordnung).
export function doctorRulesOf(intake) {
  if (!intake || intake.kind !== PREP_KIND) return [];
  const view = viewOf(intake);
  let hits = [];
  try { hits = practiceRuleHits(view); } catch { hits = []; }
  let sight = [];
  try { sight = AN.sightingReasons(view).map(r => r.rule).filter(Boolean); } catch { sight = []; }
  const seen = new Set();
  const out = [];
  const signs = list(view?.concern?.urgentSigns).filter(x => !['keine', 'unbekannt'].includes(x));
  const level = list(view?.flags).find(f => f.code === 'dringlich' && f.level);
  if (level || signs.length) out.push({id: level ? `Stufe ${level.level === 'sofort' ? '1' : '2'}` : 'Warnzeichen', locationId: null, today: true, warn: true});
  for (const r of hits) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    out.push({id: r.id, locationId: r.locationId ?? null, today: sight.includes(r.id)});
  }
  const order = AN.RULE_ORDER || [];
  const rank = r => (r.warn ? -1 : order.includes(r.id) ? order.indexOf(r.id) : order.length);
  return out.sort((a, b) => rank(a) - rank(b));
}
// Organisatorischer Kurztext für die Schwester (kein medizinischer Inhalt): nur dort, wo er ohnehin in ihrem Auftrag steht.
export const TEAM_RULE_WORD = Object.freeze({PR8: 'Blutverdünner vor der Spritze'});
// Ärztliche Kurztexte für Heute (Arztrolle); maßgeblich bleibt der Langtext in der Einordnung.
export const DOCTOR_RULE_SHORT = Object.freeze({
  PR1: 'Neurologisch untersuchen (Kribbeln/Schwäche)', PR2: 'Kraft gezielt prüfen', PR3: 'Entzündung/Infekt abklären', PR4: 'Infekt abklären (Fieber)',
  PR5: 'Implantat mit Entzündungszeichen: Infekt erwägen', PR6: 'Frische Verletzung: Instabilität/Fraktur einschätzen', PR7: 'Spezifische Ursache erwägen',
  PR8: 'vor Spritze: Blutverdünner klären', PR9: 'Kind: Hüfte bzw. knöcherne Ursache mitbedenken', PR10: 'Gefäßursache mitbedenken',
  PR11: 'Warnzeichen zuerst nachfragen („weiß ich nicht“)', PR12: 'Zentrale Ursache mitbedenken – heute sichten', PR13: 'Myelopathiezeichen prüfen – heute sichten',
  PR14: 'NSAR täglich bei Risiko: vor Medikation klären', PR15: 'Kind belastet Bein nicht: knöcherne/infektiöse Ursache mitbedenken',
});
// Aussage zur ärztlichen Ebene einer Voranamnese aus denselben Regeldaten: {needed, rules, text, teamText}.
export function doctorStatement(intake) {
  const rules = doctorRulesOf(intake);
  if (!rules.length) return {needed: false, rules, text: null, teamText: null};
  const ids = rules.map(r => r.id);
  const words = rules.map(r => TEAM_RULE_WORD[r.id]).filter(Boolean);
  const today = rules.some(r => r.today || r.warn);
  return {needed: true, rules, today,
    text: `${today ? 'Heute ärztlich sichten' : 'Im Termin ärztlich klären'}: ${ids.join(' · ')}`,
    // R11 (M11-12): für die Schwester ohne Regelkennungen (PR…) und ohne Verweis auf die Einordnung.
    teamText: `Dr. Demo klärt ${today ? 'heute' : 'im Termin'}${words.length ? ` (${words.join('; ')})` : ''}`};
}

// ---------------------------------------------------------------- R11 Schwester (M11-19): Voranamnese ↔ Terminanlass

// Organisatorischer Hinweis für die Terminplanung: Die Voranamnese nennt eine andere Körperregion als der Terminanlass der Akte
// (z. B. Knie in der Voranamnese, „Sprunggelenk · Nachkontrolle“ in der Akte). Keine medizinische Aussage; null, wenn es passt
// oder sich nicht sicher sagen lässt.
const REGION_WORDS = [['Schulter', /Schulter/i], ['Ellenbogen', /Ellenbogen/i], ['Hand/Handgelenk', /Hand/i], ['Hüfte', /Hüfte|Leiste/i], ['Knie', /Knie/i],
  ['Fuß/Sprunggelenk', /Sprunggelenk|Fuß|Ferse|Zeh/i], ['Rücken', /Rücken|Lendenwirbel|Brustwirbel|LWS|BWS/i], ['Nacken', /Nacken|Halswirbel|HWS/i]];
export function prepRegionMismatch(state, appt) {
  if (!appt) return null;
  const intake = prepIntakeOf(state, appt.id);
  if (!intake || !isConfirmedPrep(intake)) return null;
  const patient = list(state?.patients).find(p => p.id === appt.patientId);
  const title = String(patient?.caseTitle || '');
  const apptRegions = REGION_WORDS.filter(([, re]) => re.test(title.split('·')[0] || '')).map(([r]) => r);
  if (!apptRegions.length) return null;
  const locs = list(viewOf(intake)?.concern?.locations);
  const prepRegions = [...new Set(locs.flatMap(l => regionsOfZone(zoneById(l.zoneId))).filter(r => r && r !== 'andere Stelle'))];
  if (!prepRegions.length || prepRegions.some(r => apptRegions.includes(r))) return null;
  return {prep: prepRegions.join(', '), appointment: title, text: `Voranamnese nennt ${prepRegions.join(', ')}, Terminanlass in der Akte: ${title} – Terminart und Dauer prüfen`};
}
