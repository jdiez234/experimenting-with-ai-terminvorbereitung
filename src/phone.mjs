// Telefonassistenz auf einer simulierten Leitung (Vertrag: docs/API.md, Seed v6).
// Keine echte Telefonie, kein externer Dienst, kein Modell: Äußerungen werden ausschließlich lokal und
// schlüsselwortbasiert ausgewertet (interpretUtterance). Termine berechnet allein die serverseitige
// Terminlogik (availableOffers) aus Regelwerk, Arbeitszeit und bestehenden Terminen; das Sprachverständnis
// wählt nie selbst einen Termin. Gebucht wird nur nach ausdrücklichem „Ja“ auf die Zusammenfassung, mit
// erneuter Prüfung über validateAppointment. Ereignismeldungen enthalten nie Äußerungstexte.
import {addDays, parseIsoDate} from './seed.mjs';
import {COMPLAINT_PATTERNS, DEMO_PHONE_RULES, PHONE_TEXT} from './phone-rules.mjs';
import {availableSlots, checkSlot as checkSharedSlot, clockOf, nowOf, phoneRulesView} from './scheduling.mjs';

export const PHONE_ACTIONS = Object.freeze(['startPhoneCall', 'phoneSay', 'endPhoneCall', 'takeoverPhoneCall', 'approvePhoneRules']);
export const PHONE_STEPS = Object.freeze(['begruessung', 'anliegen', 'patiententyp', 'identitaet', 'terminwahl', 'terminart', 'zeitwunsch', 'angebote', 'zusammenfassung', 'bestaetigung', 'gebucht', 'uebergabe']);
export const PHONE_SOURCE = 'phone-demo';
export const MAX_UTTERANCE = 300;
const MAX_TURNS = 80;
const MAX_UNCLEAR = 3;
const MAX_OFFERS = 3;
const DAY_MINUTES = 24 * 60;
const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MONTHS = ['januar', 'februar', 'maerz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'];

// Leitungsadapter. Nur die simulierte Leitung ist implementiert; eine echte Anbindung bräuchte Anbieter,
// Vertrag/AVV, Rufnummernportierung, Aufzeichnungs- und Ansagekonzept – nichts davon liegt vor.
export function createLineAdapter(id = 'simulated-line') {
  if (id !== 'simulated-line') throw new Error(`Leitungsadapter ${String(id)} ist nicht implementiert; verfügbar ist nur simulated-line.`);
  return Object.freeze({id: 'simulated-line', label: 'Simulierte Leitung (Demo)', external: false, line: 'simuliert'});
}

// ---------------------------------------------------------------------------------------------
// Sprachverständnis (lokal, regelbasiert)

// Textnormalisierung und Beschwerdemuster liegen seit Seed v10 in src/phone-rules.mjs (gemeinsam mit dem Patientenportal).
const {fold, words, has} = PHONE_TEXT;
const {bodyPart: BODY_PART, complaint: COMPLAINT, child: CHILD, pregnancy: PREGNANCY, procedure: PROCEDURE, painCompound: PAIN_COMPOUND, strongPain: STRONG_PAIN, fall: FALL, cantWalk: CANT_WALK, complaintWord: COMPLAINT_WORD} = COMPLAINT_PATTERNS;

const INTENTS = [
  ['absagen', ['absagen', 'absage', 'stornieren', 'storno', 'nicht kommen', 'nicht wahrnehmen', 'streichen']],
  ['aendern', ['verschieben', 'verlegen', 'umbuchen', 'umlegen', 'aendern', 'anderen termin', 'termin tauschen']],
  ['neu', ['termin', 'vereinbaren', 'buchen', 'termine', 'terminvereinbarung', 'folgetermin', 'kontrolltermin', 'ersttermin', 'terminwunsch']],
  ['frage', ['frage', 'fragen', 'oeffnungszeit', 'oeffnungszeiten', 'rezept', 'ueberweisung', 'auskunft', 'wissen']]
];
const PATIENT_NEW = ['noch nie', 'noch nicht bei', 'nicht bei ihnen', 'neu', 'neupatient', 'neupatientin', 'erstes mal', 'ersten mal', 'zum ersten mal'];
const PATIENT_EXISTING = ['schon patient', 'schon patientin', 'bereits patient', 'bereits patientin', 'schon mal', 'schon einmal', 'war schon', 'bin schon', 'bestandspatient', 'bestandspatientin', 'schon bei ihnen', 'in behandlung', 'bin patient', 'bin patientin'];
const TYPE_WORDS = [
  ['initial', ['erstvorstellung', 'ersttermin', 'erster termin', 'erstuntersuchung']],
  ['eswt', ['eswt', 'stosswelle', 'stosswellen', 'stosswellentherapie']],
  ['injection', ['injektion', 'injektionen', 'spritze', 'spritzen', 'injektionstherapie']],
  ['video', ['video', 'videosprechstunde', 'online']],
  ['findings', ['befund', 'befunde', 'befundgespraech', 'befundbesprechung', 'ergebnis', 'ergebnisse']],
  ['postop', ['postoperative kontrolle', 'postoperativ', 'wundkontrolle', 'nach der op', 'nach meiner op', 'nach der operation', 'nach meiner operation', 'fadenzug', 'faeden ziehen', 'kontrolltermin nach der op']],
  ['followup', ['kontrolle', 'verlaufskontrolle', 'nachkontrolle', 'folgetermin', 'kontrolltermin', 'verlauf']]
];
const STAFF = ['mitarbeiter', 'mitarbeiterin', 'mensch', 'menschen', 'echte person', 'jemanden sprechen', 'mit jemandem', 'team sprechen', 'mit dem team', 'rezeption', 'empfang', 'durchstellen', 'verbinden', 'arzt sprechen', 'aerztin sprechen'];
const YES = ['ja', 'jawohl', 'genau', 'richtig', 'gerne', 'gern', 'passt', 'einverstanden', 'korrekt', 'ok', 'okay', 'stimmt', 'buchen', 'bestaetigt'];
const NO = ['nein', 'nee', 'nicht', 'keine', 'keinen', 'keiner', 'anderen', 'andere', 'anderer'];
const FLEXIBLE = ['egal', 'flexibel', 'beliebig', 'irgendwann', 'so frueh wie moeglich', 'moeglichst frueh', 'naechstmoeglich', 'wann immer'];
const MORNING = ['vormittag', 'vormittags', 'morgens', 'morgen frueh', 'frueh', 'am vormittag'];
const AFTERNOON = ['nachmittag', 'nachmittags', 'am nachmittag', 'spaeter am tag'];
const ORDINALS = [[0, ['erste', 'ersten', 'erstes', 'erster', 'eins', '1']], [1, ['zweite', 'zweiten', 'zweites', 'zweiter', 'zwei', '2']], [2, ['dritte', 'dritten', 'drittes', 'dritter', 'drei', '3']], [-1, ['letzte', 'letzten', 'letztes']]];
const NAME_STOP = new Set(['guten', 'tag', 'hallo', 'ja', 'nein', 'ich', 'mein', 'meine', 'name', 'heisse', 'bin', 'geboren', 'am', 'den', 'der', 'die', 'das', 'und', 'frau', 'herr', 'hier', 'ist', 'spricht', 'genau', 'gerne', 'also', 'bitte', 'danke', 'geburtsdatum']);

function iso(year, month, day) {
  const value = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return parseIsoDate(value) ? value : null;
}

// Datumsausdruck im Text: „12.03.1980“, „12.3.80“, „12. März 1980“, „1980-03-12“; ohne Jahr nur,
// wenn defaultYear angegeben ist (Zeitwunsch). Liefert {iso, raw} oder null.
function findDate(text, {defaultYear = null} = {}) {
  const raw = String(text);
  let m = raw.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (m) return {iso: iso(+m[1], +m[2], +m[3]), raw: m[0]};
  m = raw.match(/\b(\d{1,2})\.\s?(\d{1,2})\.(?:\s?(\d{4}|\d{2})\b)?/);
  if (m && (m[3] || defaultYear)) {
    let year = m[3] ? +m[3] : defaultYear;
    if (m[3]?.length === 2) year += year > (defaultYear ?? 2026) % 100 ? 1900 : 2000;
    return {iso: iso(year, +m[2], +m[1]), raw: m[0]};
  }
  m = raw.match(/\b(\d{1,2})\.?\s+(januar|j[aä]nner|februar|m[aä]rz|maerz|april|mai|juni|juli|august|september|oktober|november|dezember)(?:\s+(\d{4}))?/i);
  if (m && (m[3] || defaultYear)) {
    const name = fold(m[2]);
    const month = name === 'jaenner' ? 1 : name === 'marz' ? 3 : MONTHS.indexOf(name) + 1;
    return {iso: iso(m[3] ? +m[3] : defaultYear, month, +m[1]), raw: m[0]};
  }
  return null;
}

function findName(text, step) {
  const raw = String(text);
  // Einleitungen ohne i-Flag, damit nur großgeschriebene Wörter als Name gelten („ich bin heute …“ nicht).
  const intro = raw.match(/(?:[Mm]ein [Nn]ame ist|[Ii]ch hei(?:ß|ss)e|[Ii]ch bin|[Hh]ier spricht|[Hh]ier ist|[Nn]ame:)\s+(?:(?:Frau|Herr)\s+)?([A-ZÄÖÜ][\p{L}'-]+(?:\s+[A-ZÄÖÜ][\p{L}'-]+){1,3})/u);
  if (intro) return cleanName(intro[1]);
  if (step !== 'identitaet') return null;
  const date = findDate(raw);
  const rest = date ? raw.replace(date.raw, ' ') : raw;
  const tokens = rest.split(/[\s,;.!?]+/).filter(Boolean);
  const run = [];
  for (const token of tokens) {
    if (/^[A-ZÄÖÜ][\p{L}'-]+$/u.test(token) && !NAME_STOP.has(fold(token))) run.push(token);
    else if (run.length >= 2) break;
    else run.length = 0;
  }
  return run.length >= 2 ? cleanName(run.slice(0, 4).join(' ')) : null;
}
const cleanName = value => {
  const parts = value.split(/\s+/).filter(part => !NAME_STOP.has(fold(part)) && !/^(geboren|am)$/i.test(part));
  return parts.length >= 2 ? parts.join(' ') : null;
};

function findPreference(padded, raw, ctx) {
  const pref = {};
  if (has(padded, FLEXIBLE)) pref.flexible = true;
  if (has(padded, MORNING)) pref.daypart = 'vormittags';
  else if (has(padded, AFTERNOON)) pref.daypart = 'nachmittags';
  const weekday = WEEKDAYS.findIndex(day => padded.includes(` ${fold(day)} `) || padded.includes(` ${fold(day)}s `));
  if (weekday >= 1 && weekday <= 5) pref.weekday = weekday;
  if (has(padded, ['naechste woche', 'naechsten woche', 'kommende woche', 'kommenden woche'])) pref.nextWeek = true;
  if (has(padded, ['uebernaechste woche', 'uebernaechsten woche'])) pref.weekAfterNext = true;
  const demoYear = Number(String(ctx?.demoDate ?? '2026').slice(0, 4));
  const date = findDate(raw, {defaultYear: demoYear});
  if (date?.iso) {
    let value = date.iso;
    if (ctx?.demoDate && value < ctx.demoDate && !/\d{4}/.test(date.raw)) value = iso(demoYear + 1, +value.slice(5, 7), +value.slice(8, 10)) ?? value;
    pref.date = value;
  }
  return Object.keys(pref).length ? pref : null;
}

function findTime(raw) {
  let m = String(raw).match(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\s*(?:uhr)?\b/i);
  if (m && (/:/.test(m[0]) || /uhr/i.test(m[0]))) return `${m[1].padStart(2, '0')}:${m[2]}`;
  m = String(raw).match(/\b(?:um\s+)?([01]?\d|2[0-3])\s*uhr\b/i);
  return m ? `${m[1].padStart(2, '0')}:00` : null;
}

// Wertet eine Äußerung lokal aus. step steuert, welche Angaben gesucht werden (z. B. Name nur bei der
// Identität, Zeitangaben nur beim Zeitwunsch). Ergebnis enthält nur erkannte Felder; nichts wird erfunden.
export function interpretUtterance(text, step = 'anliegen', ctx = {}) {
  const raw = String(text ?? '');
  const padded = words(raw);
  const rules = ctx.rules ?? DEMO_PHONE_RULES;
  const result = {};
  const keyword = (rules.escalation?.keywords ?? []).find(k => has(padded, [k]));
  if (keyword) result.escalation = keyword;
  if (!keyword && CHILD.test(raw) && COMPLAINT.test(raw)) result.escalation = 'kind mit beschwerden';
  if (PREGNANCY.test(raw)) result.manualReview = 'Schwangerschaft genannt';
  // Beschwerdesatz: Körperteil plus Beschwerdewort (ggf. nach Spritze/Operation/Wunde) → Übergabe statt Terminwunsch.
  const complaint = (BODY_PART.test(raw) && COMPLAINT.test(raw)) || PAIN_COMPOUND.test(raw);
  const afterProcedure = PROCEDURE.test(raw) && COMPLAINT.test(raw);
  // R13 Schleife 2 (RM2-2): starke Schmerzen, Sturz bzw. Unfall mit Beschwerde, kaum gehfähig – dringlich (Demo-Annahme, FLAG-TXT-03).
  const strong = STRONG_PAIN.test(raw);
  const rest = raw.replace(new RegExp(FALL.source, 'gi'), ' ');
  const fallWithComplaint = FALL.test(raw) && (COMPLAINT.test(rest) || PAIN_COMPOUND.test(rest) || COMPLAINT_WORD.test(rest));
  const cantWalk = CANT_WALK.test(raw);
  if (!keyword && !result.escalation) {
    if (strong) result.escalation = 'starke schmerzen';
    else if (fallWithComplaint) result.escalation = 'sturz oder unfall mit beschwerden';
    else if (cantWalk) result.escalation = 'kaum gehfähig';
    else if (complaint || afterProcedure) result.escalation = afterProcedure ? 'beschwerden nach eingriff' : 'beschwerden genannt';
  }
  if (complaint || afterProcedure || strong || fallWithComplaint || cantWalk) result.complaint = true;
  if (COMPLAINT_WORD.test(raw) || COMPLAINT.test(raw)) result.complaintWord = true;
  if (has(padded, STAFF)) result.staff = true;
  const yes = has(padded, YES);
  const no = has(padded, NO);
  if (yes && !no) result.yes = true;
  if (no) result.no = true;
  const intent = INTENTS.find(([, phrases]) => has(padded, phrases));
  if (intent) result.intent = intent[0];
  if (has(padded, PATIENT_EXISTING)) result.patientType = 'bestand';
  else if (has(padded, PATIENT_NEW)) result.patientType = 'neu';
  // Eine Terminart wird nie aus einem Beschwerdesatz abgeleitet („nach der Spritze … geschwollen“ ist kein Injektionstermin).
  const type = result.complaint ? null : TYPE_WORDS.find(([, phrases]) => has(padded, phrases));
  if (type) result.typeId = type[0];
  // Eine genannte Terminart ohne Änderungs- oder Absagewunsch gilt als Wunsch nach einem neuen Termin.
  if (type && !result.intent && ['begruessung', 'anliegen'].includes(step)) result.intent = 'neu';
  const name = findName(raw, step);
  if (name) result.name = name;
  // Geburtsdatum nur im Identitätsschritt oder mit ausdrücklichem „geboren“/„Geburtsdatum“.
  if (step === 'identitaet' || /geboren|geburtsdatum/i.test(raw)) {
    const birth = findDate(raw);
    if (birth?.iso && birth.iso >= '1900-01-01' && birth.iso < String(ctx.demoDate ?? '2026-11-09')) result.birthDate = birth.iso;
  }
  if (['zeitwunsch', 'angebote', 'terminart', 'anliegen', 'patiententyp', 'terminwahl'].includes(step)) {
    const pref = findPreference(padded, step === 'terminwahl' ? '' : raw, ctx);
    if (pref) result.preference = pref;
  }
  if (['angebote', 'terminwahl'].includes(step)) {
    const ordinal = ORDINALS.find(([, phrases]) => has(padded, phrases));
    if (ordinal) result.choice = ordinal[0];
    const clock = findTime(raw);
    if (clock) result.choiceTime = clock;
    if (step === 'terminwahl') {
      const date = findDate(raw, {defaultYear: Number(String(ctx.demoDate ?? '2026').slice(0, 4))});
      if (date?.iso) result.choiceDate = date.iso;
    }
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Terminlogik: Hüllen um die gemeinsame Terminlogik (src/scheduling.mjs, Kanal 'phone').

const minutesOf = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));
const dayIndex = date => Math.round(parseIsoDate(date).time / 86400000);
const absolute = (date, minutes) => dayIndex(date) * DAY_MINUTES + minutes;

// Telefonregelwerk zusammengeführt mit settings.scheduling (Sperrzeiten, Puffer, Vorlauf, Horizont).
export function rulesOf(s) {
  return phoneRulesView({...s.settings, phoneRules: s.settings?.phoneRules ?? DEMO_PHONE_RULES});
}

export {nowOf};

// Zusammengeführtes Regelwerk → Überschreibungen der gemeinsamen Terminlogik (z. B. geänderter Horizont im Test).
const overrideOf = rules => (rules ? {
  ...(Array.isArray(rules.blocked) ? {blocked: rules.blocked} : {}),
  ...(Number.isFinite(rules.bufferMinutes) ? {bufferMinutes: rules.bufferMinutes} : {}),
  ...(Number.isFinite(rules.horizonDays) ? {horizonDays: rules.horizonDays} : {}),
  ...(Number.isFinite(rules.leadTimeHours) ? {leadTimeHours: {phone: rules.leadTimeHours}} : {})
} : null);

// Bisherige Kurztexte der Telefonassistenz je Grund der gemeinsamen Prüfung.
const PHONE_REASON = {INVALID_DATE: 'Datum ungültig', INVALID_TIME: 'Datum ungültig', UNKNOWN_TYPE: 'Terminart unbekannt', NOT_WORKING_DAY: 'kein Praxistag', DATE_OUT_OF_RANGE: 'außerhalb des Kalenderzeitraums', LEAD_TIME: 'Vorlauf unterschritten', HORIZON: 'Horizont überschritten', BLOCKED_TIME: 'Sperrzeit'};
const phoneReason = reason => {
  if (!reason) return undefined;
  if (reason.code === 'TIME_CONFLICT') return reason.kind === 'break' ? 'Pause' : 'außerhalb der Arbeitszeit';
  if (reason.code === 'RESOURCE_CONFLICT') return reason.kind === 'doctor' ? 'belegt (inklusive Puffer)' : reason.kind === 'patient' ? 'eigener Termin' : 'Raum oder Schwester belegt';
  return PHONE_REASON[reason.code] ?? reason.text;
};

// Prüft einen Slot im Kanal 'phone'. Liefert {ok, reason?, reasons, roomId?, assistantId?, end?}.
export function checkSlot(s, rules, {date, start, typeId, patientId, ignoreId, now}) {
  const result = checkSharedSlot(s, {date, start, typeId, patientId, ignoreId, now: now ?? nowOf(s), channel: 'phone', rules: overrideOf(rules)});
  if (!result.ok) return {ok: false, reason: phoneReason(result.reasons[0]), reasons: result.reasons};
  return {ok: true, roomId: result.roomId, assistantId: result.assistantId, end: result.end, reasons: []};
}

const mondayAfter = (date, weeks) => {
  const weekday = parseIsoDate(date).weekday;
  return addDays(date, ((8 - weekday) % 7 || 7) + 7 * (weeks - 1));
};

// Höchstens `count` Angebote (Standard 3), bevorzugt auf verschiedene Tage verteilt; Zeitwunsch wie bisher
// (Tageszeit, Wochentag, Datum, nächste/übernächste Woche). exclude: {date,start}, die nicht erneut kommen.
export function availableOffers(s, rules, {typeId, preference = null, patientId, fromDate, count = MAX_OFFERS, ignoreId, now, exclude = []} = {}) {
  const current = now ?? nowOf(s);
  let from = fromDate ?? current.date;
  let to = null;
  if (preference?.nextWeek) { from = mondayAfter(current.date, 1); to = addDays(mondayAfter(current.date, 2), -1); }
  if (preference?.weekAfterNext) from = mondayAfter(current.date, 2);
  if (preference?.date) { from = preference.date; to = preference.date; }
  const slots = availableSlots(s, {typeId, patientId, from, to, preference, limit: count, channel: 'phone', now: current, ignoreId, exclude, spread: 'days', rules: overrideOf(rules)});
  return slots.map((slot, index) => ({id: `offer-${index + 1}`, date: slot.date, start: slot.start, end: slot.end, typeId, roomId: slot.roomId, assistantId: slot.assistantId}));
}

// ---------------------------------------------------------------------------------------------
// Dialog

const dayLabel = date => {
  const p = parseIsoDate(date);
  return `${WEEKDAYS[p.weekday]}, ${date.slice(8, 10)}.${date.slice(5, 7)}.${date.slice(0, 4)}`;
};
const when = (date, start) => `${dayLabel(date)}, ${start} Uhr`;
const typeLabel = (s, typeId) => (s.settings.appointmentTypes ?? []).find(t => t.id === typeId)?.label ?? typeId;
const typeRule = (rules, typeId) => (rules.types ?? []).find(t => t.id === typeId);
const offerList = offers => offers.map((o, i) => `${i + 1}) ${when(o.date, o.start)}`).join('; ');

export function greeting(s) {
  return 'Guten Tag, hier spricht die automatisierte Telefonassistenz der Praxis (Demo auf einer simulierten Leitung). '
    + 'Ich kann Termine vereinbaren, verschieben oder absagen; medizinische Fragen beantworte ich nicht. '
    + 'Das Praxisteam ist erreichbar: Sagen Sie jederzeit „Mitarbeiter“, dann gebe ich an das Team weiter. Worum geht es?';
}

function ageAt(birthDate, demoDate) {
  const [by, bm, bd] = birthDate.split('-').map(Number);
  const [dy, dm, dd] = demoDate.split('-').map(Number);
  return dy - by - (dm < bm || (dm === bm && dd < bd) ? 1 : 0);
}

const sameName = (a, b) => words(a).trim() === words(b).trim();

// Identität: Name und Geburtsdatum müssen zu genau einem Fall passen.
export function matchIdentity(s, name, birthDate) {
  const hits = s.patients.filter(p => typeof p.birthDate === 'string' && p.birthDate === birthDate && sameName(p.name, name));
  return hits.length === 1 ? hits[0] : null;
}

function futureAppointments(s, patientId, now) {
  return s.appointments
    .filter(a => a.patientId === patientId && a.status === 'booked' && absolute(a.date, minutesOf(a.start)) > absolute(now.date, now.minutes))
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}

function addTask(s, ctx, call, reason, appointmentId, {urgent = false} = {}) {
  if (!Array.isArray(s.tasks)) s.tasks = [];
  // Dringliche Rückrufe (Eskalation) erhalten ein Dringlichkeitskennzeichen und eine Frist im Halbstundenraster (Runde 13, AM-3:
  // nächste halbe Stunde, spätestens Sprechstundenende), dazu die Rückrufnummer aus der Akte und einen Hinweis an den Arzt (nur zur Kenntnis).
  const dayEnd = minutesOf(s.settings?.dayEnd ?? '17:00');
  const dueTime = urgent ? clockOf(Math.min(Math.ceil((nowOf(s, ctx.at).minutes + 1) / 30) * 30, dayEnd)) : '';
  const callbackPhone = urgent ? ((s.patients ?? []).find(p => p.id === call.slots.patientId)?.phone ?? null) : null;
  const task = {
    id: ctx.id('task'),
    ...(call.slots.patientId ? {patientId: call.slots.patientId} : {}),
    ...(appointmentId ? {appointmentId} : {}),
    // Titel nennt nur den Grund, nie Gesprächsinhalte.
    title: `${urgent ? 'Dringlich: ' : ''}Rückruf nach Telefonassistenz: ${reason}`,
    assigneeId: 'mfa-1', status: 'open', dueTime, createdAt: ctx.at, source: PHONE_SOURCE, callId: call.id, ...(urgent ? {priority: 'dringlich', kind: 'rueckruf', callbackPhone, doctorNotice: true} : {})
  };
  s.tasks.push(task);
  return task;
}

function handover(s, ctx, call, reason, reply) {
  const urgent = /dringlich|beschwerden/i.test(reason);
  const task = addTask(s, ctx, call, reason, undefined, {urgent});
  call.status = 'uebergabe';
  call.step = 'uebergabe';
  call.handover = {reason, taskId: task.id, at: ctx.at};
  const replies = [reply ?? `Ich gebe Ihr Anliegen an das Praxisteam weiter (${reason}). Sie werden zurückgerufen.`];
  // R13 Schleife 1 (RM1-11): Dringliche Übergabe ohne bekannte Person bzw. Nummer – Name und Rückrufnummer direkt erfragen
  // (die Aufgabe besteht schon; die Antwort ergänzt sie, ohne die Übergabe zu verzögern).
  if (urgent && (!task.callbackPhone || !task.patientId)) {
    call.awaitingContact = true;
    replies[0] = `${replies[0]} Damit wir Sie sofort zurückrufen können: Wie heißen Sie, und unter welcher Telefonnummer erreichen wir Sie?`;
  }
  return {replies, event: `Telefonassistenz: Übergabe an das Team (${reason}); Aufgabe für die Schwester angelegt.`};
}
// Name und Rückrufnummer aus einer kurzen Antwort („Erika Muster, 0000 123456“); nur Ziffernfolgen und Wörter mit Großbuchstaben.
function contactOf(text) {
  const phone = /(\+?\d[\d \/()-]{4,}\d)/.exec(String(text))?.[1]?.trim() ?? null;
  const rest = String(text).replace(phone ?? '', ' ').replace(/\b(ich heiße|mein name ist|ich bin|nummer|telefon|unter|der|die|ist|und|meine|erreichbar)\b/gi, ' ');
  const words = rest.split(/[\s,.;:]+/).filter(w => /^[A-ZÄÖÜ][a-zäöüß-]+$/.test(w));
  return {name: words.length >= 2 ? words.slice(0, 3).join(' ').slice(0, 80) : null, phone: phone && phone.replace(/\D/g, '').length >= 3 ? phone.slice(0, 30) : null};
}

function unclear(s, ctx, call, question) {
  // R13 Schleife 2 (RM2-2): Eine erkannte Beschwerde führt nie zu „nicht verstanden“, sondern zur Übergabe mit Name und Nummer.
  if (call.lastComplaint) return handover(s, ctx, call, 'Beschwerden genannt', rulesOf(s).escalation?.message);
  call.unclear = (call.unclear ?? 0) + 1;
  if (call.unclear >= MAX_UNCLEAR) return handover(s, ctx, call, 'Anliegen dreimal unklar', 'Ich habe Sie leider mehrfach nicht verstanden. Ich gebe Ihr Anliegen an das Praxisteam weiter; Sie werden zurückgerufen.');
  return {replies: [`Das habe ich nicht verstanden. ${question}`]};
}

const QUESTIONS = {
  anliegen: 'Möchten Sie einen Termin vereinbaren, verschieben oder absagen?',
  patiententyp: 'Waren Sie schon einmal bei uns in Behandlung?',
  identitaet: 'Bitte nennen Sie Ihren vollständigen Namen und Ihr Geburtsdatum.',
  terminartNeu: 'Für Neupatienten vergebe ich eine Erstvorstellung. Passt das für Sie?',
  terminart: 'Welche Terminart benötigen Sie: Verlaufskontrolle, Befundgespräch, postoperative Kontrolle, Videosprechstunde, ESWT- oder Injektions-Folgetermin oder Erstvorstellung?',
  zeitwunsch: 'Haben Sie einen Zeitwunsch, zum Beispiel vormittags, nachmittags, einen Wochentag oder ein Datum? Sie können auch „egal“ sagen.',
  angebote: 'Welcher Termin passt: der erste, zweite oder dritte? Oder nennen Sie einen anderen Zeitwunsch.',
  zusammenfassung: 'Bitte antworten Sie mit Ja oder Nein.'
};

function computeOffers(s, ctx, call, {exclude = []} = {}) {
  const rules = rulesOf(s);
  const now = nowOf(s, ctx.at);
  const base = {typeId: call.slots.typeId, patientId: call.slots.patientId, ignoreId: call.slots.appointmentId, now, exclude};
  let offers = availableOffers(s, rules, {...base, preference: call.slots.preference});
  let relaxed = false;
  if (!offers.length && call.slots.preference && !call.slots.preference.flexible) {
    offers = availableOffers(s, rules, {...base, preference: null});
    relaxed = offers.length > 0;
  }
  call.offers = offers.map(({id, date, start, end, typeId, roomId, assistantId}) => ({id, date, start, end, typeId, roomId, assistantId}));
  delete call.slots.offerId;
  return {offers: call.offers, relaxed};
}

function presentOffers(s, ctx, call, intro = '') {
  const {offers, relaxed} = computeOffers(s, ctx, call, {exclude: call.excluded ?? []});
  if (!offers.length) return handover(s, ctx, call, 'Kein freier Termin im Regelzeitraum', 'Im Zeitraum, den ich vergeben darf, finde ich leider keinen freien Termin. Ich gebe Ihr Anliegen an das Praxisteam weiter; Sie werden zurückgerufen.');
  call.step = 'angebote';
  const note = relaxed ? 'Zu Ihrem Zeitwunsch finde ich nichts; ich kann Ihnen stattdessen anbieten: ' : 'Ich kann Ihnen folgende Termine anbieten: ';
  return {replies: [`${intro}${note}${offerList(offers)}. ${QUESTIONS.angebote}`]};
}

function summary(s, call) {
  if (call.slots.intent === 'absagen') {
    const a = s.appointments.find(x => x.id === call.slots.appointmentId);
    return `Zusammenfassung: Sie möchten Ihren Termin am ${when(a.date, a.start)} (${typeLabel(s, a.type)}) absagen. Soll ich ihn verbindlich absagen? ${QUESTIONS.zusammenfassung}`;
  }
  const offer = call.offers.find(o => o.id === call.slots.offerId);
  const rule = typeRule(rulesOf(s), call.slots.typeId);
  const prep = rule?.prep?.length ? ` Bitte bringen Sie mit beziehungsweise bereiten Sie vor: ${rule.prep.join(', ')}.` : '';
  const verb = call.slots.intent === 'aendern' ? 'verschieben auf' : 'buchen:';
  const review = rule?.manualReview ? ' Das Team prüft diese Terminart anschließend noch einmal und meldet sich bei Bedarf.' : '';
  return `Zusammenfassung: ${typeLabel(s, call.slots.typeId)} ${verb} ${when(offer.date, offer.start)} für ${call.slots.identity?.name ?? 'Sie'}.${prep}${review} Soll ich den Termin verbindlich ${call.slots.intent === 'aendern' ? 'verschieben' : 'buchen'}? ${QUESTIONS.zusammenfassung}`;
}

// Fragt nach der nächsten fehlenden Angabe bzw. führt zum nächsten Schritt.
function advance(s, ctx, call, prefix = '') {
  const slots = call.slots;
  const rules = rulesOf(s);
  const ask = (step, question) => { call.step = step; return {replies: [`${prefix}${question}`]}; };
  if (!slots.intent) return ask('anliegen', QUESTIONS.anliegen);
  if (slots.intent === 'frage') return handover(s, ctx, call, 'Allgemeine Frage an das Team', 'Allgemeine Fragen beantwortet das Praxisteam persönlich. Ich gebe Ihr Anliegen weiter; Sie werden zurückgerufen.');
  if (slots.intent !== 'neu') slots.patientType = 'bestand';
  if (!slots.patientType) return ask('patiententyp', QUESTIONS.patiententyp);
  const identity = slots.identity ?? {};
  if (!identity.checked) {
    if (!identity.name && !identity.birthDate) return ask('identitaet', QUESTIONS.identitaet);
    if (!identity.name) return ask('identitaet', 'Bitte nennen Sie noch Ihren vollständigen Namen.');
    if (!identity.birthDate) return ask('identitaet', 'Bitte nennen Sie noch Ihr Geburtsdatum, zum Beispiel 12.03.1980.');
    const match = matchIdentity(s, identity.name, identity.birthDate);
    if (slots.patientType === 'bestand' && !match) {
      call.identityAttempts = (call.identityAttempts ?? 0) + 1;
      slots.identity = {};
      if (call.identityAttempts >= (rules.identity?.maxAttempts ?? 2)) return handover(s, ctx, call, 'Identität nicht bestätigt', 'Ich kann Sie mit diesen Angaben leider nicht eindeutig zuordnen. Ich gebe Ihr Anliegen an das Praxisteam weiter; Sie werden zurückgerufen.');
      // Keine Aussage darüber, ob Name oder Geburtsdatum bekannt ist.
      return ask('identitaet', 'Ich kann Sie mit diesen Angaben leider nicht eindeutig zuordnen. Bitte nennen Sie Ihren vollständigen Namen und Ihr Geburtsdatum noch einmal.');
    }
    // Wer sich als neu vorstellt, aber Name und Geburtsdatum eines bestehenden Falls nennt, wird nicht still
    // zugeordnet: Übergabe zur Prüfung durch das Team, ohne Auskunft über den bestehenden Fall.
    if (match && slots.patientType === 'neu') return handover(s, ctx, call, 'Angaben einer neuen Person passen zu einem bestehenden Fall', 'Danke für Ihre Angaben. Ich gebe Ihr Anliegen zur Prüfung an das Praxisteam weiter; Sie werden zurückgerufen.');
    slots.identity = {name: identity.name, birthDate: identity.birthDate, checked: true, verified: Boolean(match)};
    if (match) slots.patientId = match.id;
    prefix = `${prefix}Danke, ${slots.patientType === 'bestand' ? 'ich habe Sie gefunden' : 'ich habe Ihre Angaben notiert'}. `;
  }
  const now = nowOf(s, ctx.at);
  if ((slots.intent === 'aendern' || slots.intent === 'absagen') && !slots.appointmentId) {
    const own = futureAppointments(s, slots.patientId, now);
    if (!own.length) return handover(s, ctx, call, 'Termin nicht über die Assistenz änderbar', `${prefix}Ich finde keinen künftigen Termin, den ich für Sie ändern kann. Ich gebe Ihr Anliegen an das Praxisteam weiter; Sie werden zurückgerufen.`);
    call.candidates = own.map(a => a.id);
    if (own.length === 1) return ask('terminwahl', `Ich sehe Ihren Termin am ${when(own[0].date, own[0].start)} (${typeLabel(s, own[0].type)}). Meinen Sie diesen Termin?`);
    return ask('terminwahl', `Ich sehe folgende Termine: ${own.map((a, i) => `${i + 1}) ${when(a.date, a.start)} (${typeLabel(s, a.type)})`).join('; ')}. Welchen meinen Sie?`);
  }
  if (slots.appointmentId && !call.deadlineChecked) {
    const a = s.appointments.find(x => x.id === slots.appointmentId);
    const limit = (slots.intent === 'absagen' ? rules.cancel?.minHoursBefore : rules.reschedule?.minHoursBefore) ?? 24;
    if (absolute(a.date, minutesOf(a.start)) - absolute(now.date, now.minutes) < limit * 60) {
      return handover(s, ctx, call, 'Frist für Änderung oder Absage unterschritten', `${prefix}Kurzfristige Änderungen weniger als ${limit} Stunden vor dem Termin nimmt das Praxisteam persönlich vor. Ich gebe Ihr Anliegen weiter; Sie werden zurückgerufen.`);
    }
    call.deadlineChecked = true;
    if (slots.intent === 'aendern') slots.typeId = a.type;
  }
  if (slots.intent === 'absagen') { call.step = 'zusammenfassung'; return {replies: [`${prefix}${summary(s, call)}`]}; }
  if (!slots.typeId) return ask('terminart', slots.patientType === 'neu' ? QUESTIONS.terminartNeu : QUESTIONS.terminart);
  const rule = typeRule(rules, slots.typeId);
  if (!rule?.bookable || (slots.patientType === 'neu' && !rule.newPatients && slots.intent === 'neu')) {
    if (slots.patientType === 'neu') {
      delete slots.typeId;
      return ask('terminart', `${prefix}Diese Terminart kann ich für Neupatienten nicht vergeben. ${QUESTIONS.terminartNeu}`);
    }
    return handover(s, ctx, call, 'Terminart nicht über die Assistenz buchbar');
  }
  if (slots.preference === undefined) return ask('zeitwunsch', QUESTIONS.zeitwunsch);
  if (!slots.offerId) return presentOffers(s, ctx, call, prefix);
  call.step = 'zusammenfassung';
  return {replies: [`${prefix}${summary(s, call)}`]};
}

function newPatientRecord(s, ctx, identity) {
  const parts = identity.name.split(/\s+/);
  return {
    id: ctx.id('syn-tel'), name: identity.name, initials: parts.map(p => p[0]).join('').slice(0, 3).toUpperCase(),
    birthDate: identity.birthDate, age: ageAt(identity.birthDate, s.settings.demoDate), gender: 'nicht angegeben', synthetic: true, source: PHONE_SOURCE,
    caseTitle: 'Neuaufnahme · Telefonassistenz (Demo)', bodyRegion: 'nicht angegeben', laterality: 'nicht dokumentiert',
    summary: 'Über die simulierte Telefonassistenz angelegte Neuaufnahme; Angaben stammen aus einem Testgespräch.', history: '',
    documentedFacts: [], missingInfo: ['Versicherungsart am Empfang klären', 'Anliegen und Vorbefunde bei der Erstvorstellung erheben'],
    // Versicherungsart wird am Telefon nicht erhoben; Platzhalter bis zur Klärung am Empfang.
    insurance: 'GKV', insuranceConfirmed: false, assessmentFindings: [], services: [], sources: [], createdAt: ctx.at
  };
}

const isConflict = error => error && (error.status === 409 || ['RESOURCE_CONFLICT', 'TIME_CONFLICT', 'NOT_WORKING_DAY', 'DATE_OUT_OF_RANGE'].includes(error.code));

function retryOffers(s, ctx, call, offer) {
  call.excluded = [...(call.excluded ?? []), {date: offer.date, start: offer.start}];
  const result = presentOffers(s, ctx, call, 'Dieser Termin ist inzwischen leider nicht mehr frei; es wurde nichts gebucht. ');
  return result;
}

// Führt nach ausdrücklichem Ja die Buchung, Verschiebung oder Absage aus (höchstens einmal je Anruf).
function execute(s, ctx, call) {
  if (call.bookingId) return {replies: ['Ihr Vorgang ist bereits erledigt; ich buche nichts erneut.']};
  call.step = 'bestaetigung';
  const rules = rulesOf(s);
  const slots = call.slots;
  const now = nowOf(s, ctx.at);
  if (slots.intent === 'absagen') {
    const a = s.appointments.find(x => x.id === slots.appointmentId);
    if (!a || a.status !== 'booked' || s.documents?.some(d => d.appointmentId === a.id)) return handover(s, ctx, call, 'Termin nicht über die Assistenz änderbar');
    a.status = 'cancelled';
    a.cancelledVia = {source: PHONE_SOURCE, callId: call.id, at: ctx.at, rulesVersion: rules.version};
    // Verknüpfte Anfrage wieder öffnen wie bei updateAppointment (sofern kein anderer aktiver Termin).
    const r = a.requestId ? s.requests?.find(x => x.id === a.requestId) : null;
    if (r && r.status === 'booked' && !s.appointments.some(x => x.id !== a.id && x.requestId === r.id && x.status !== 'cancelled')) {
      r.status = r.bookedFromStatus === 'waitlist' ? 'waitlist' : 'pending';
      delete r.bookedFromStatus;
    }
    // Termin aus einem Folgetermin-Auftrag: Auftrag wieder offen (gemeinsame Regel, src/followup.mjs).
    ctx.onAppointmentCancelled?.(s, a);
    call.bookingId = a.id;
    call.result = {kind: 'cancelled', appointmentId: a.id};
    call.status = 'gebucht';
    call.step = 'gebucht';
    return {replies: [`Ihr Termin am ${when(a.date, a.start)} ist abgesagt. Vielen Dank für Ihren Anruf.`], event: `Telefonassistenz (Demo, Regelwerk ${rules.version}): Termin am ${a.date} um ${a.start} abgesagt.`};
  }
  const offer = call.offers.find(o => o.id === slots.offerId);
  if (!offer) { delete slots.offerId; return presentOffers(s, ctx, call); }
  const ignoreId = slots.intent === 'aendern' ? slots.appointmentId : undefined;
  const check = checkSlot(s, rules, {date: offer.date, start: offer.start, typeId: slots.typeId, patientId: slots.patientId, ignoreId, now});
  if (!check.ok) return retryOffers(s, ctx, call, offer);
  if (slots.intent === 'aendern') {
    const a = s.appointments.find(x => x.id === slots.appointmentId);
    const before = {date: a.date, start: a.start, end: a.end, assistantId: a.assistantId, roomId: a.roomId};
    Object.assign(a, {date: offer.date, start: offer.start, assistantId: check.assistantId, roomId: check.roomId});
    try { ctx.validateAppointment(s, a, a.id); } catch (error) {
      Object.assign(a, before);
      if (isConflict(error)) return retryOffers(s, ctx, call, offer);
      throw error;
    }
    a.phoneChanges = [...(a.phoneChanges ?? []), {at: ctx.at, callId: call.id, from: {date: before.date, start: before.start}, rulesVersion: rules.version}];
    ctx.onAppointmentMoved?.(s, a, before);
    call.bookingId = a.id;
    call.result = {kind: 'rescheduled', appointmentId: a.id, from: {date: before.date, start: before.start}};
    call.status = 'gebucht';
    call.step = 'gebucht';
    return {replies: [`Ihr Termin ist verschoben auf ${when(a.date, a.start)}. Vielen Dank für Ihren Anruf.`], event: `Telefonassistenz (Demo, Regelwerk ${rules.version}): Termin vom ${before.date} ${before.start} auf den ${a.date} um ${a.start} verschoben.`};
  }
  let created = null;
  if (!slots.patientId) {
    created = newPatientRecord(s, ctx, slots.identity);
    s.patients.push(created);
  }
  const a = {id: ctx.id('appt'), patientId: slots.patientId ?? created.id, date: offer.date, start: offer.start, type: slots.typeId, assistantId: check.assistantId, roomId: check.roomId, status: 'booked', notes: 'Über die Telefonassistenz (Demo) gebucht', source: PHONE_SOURCE, rulesVersion: rules.version, phoneCallId: call.id};
  try { ctx.validateAppointment(s, a); } catch (error) {
    if (created) s.patients.splice(s.patients.indexOf(created), 1);
    if (isConflict(error)) return retryOffers(s, ctx, call, offer);
    throw error;
  }
  const rule = typeRule(rules, slots.typeId);
  if (rule?.manualReview) a.manualReview = true;
  s.appointments.push(a);
  if (created) slots.patientId = created.id;
  call.bookingId = a.id;
  call.result = {kind: 'booked', appointmentId: a.id, ...(created ? {newPatientId: created.id} : {})};
  call.status = 'gebucht';
  call.step = 'gebucht';
  if (rule?.manualReview) addTask(s, ctx, call, 'Telefonbuchung mit Prüfvorbehalt', a.id);
  const prep = rule?.prep?.length ? ` Bitte denken Sie an: ${rule.prep.join(', ')}.` : '';
  return {replies: [`Ihr Termin ist gebucht: ${typeLabel(s, a.type)} am ${when(a.date, a.start)}.${prep} Vielen Dank für Ihren Anruf.`], event: `Telefonassistenz (Demo, Regelwerk ${rules.version}): Termin am ${a.date} um ${a.start} gebucht.`};
}

// Ein Dialogschritt. Mutiert `call` und ggf. `s` (Termin, Fall, Aufgabe). Liefert {replies[], event?}.
export function phoneTurn(s, ctx, call, text) {
  const rules = rulesOf(s);
  call.slots = call.slots ?? {};
  call.offers = call.offers ?? [];
  const slots = call.slots;
  const u = interpretUtterance(text, call.step, {rules, demoDate: s.settings.demoDate});
  call.lastComplaint = Boolean(u.complaintWord);
  if (call.status === 'uebergabe' && call.awaitingContact) {
    const c = contactOf(text);
    const task = (s.tasks ?? []).find(t => t.id === call.handover?.taskId);
    if (task) {
      if (c.phone && !task.callbackPhone) task.callbackPhone = c.phone;
      if (c.name && !task.patientId && !task.callerName) task.callerName = c.name;
    }
    delete call.awaitingContact;
    call.contact = {name: Boolean(c.name), phone: Boolean(c.phone)};
    return {replies: [c.phone ? 'Danke. Das Praxisteam ruft Sie so schnell wie möglich zurück. Bei starken Beschwerden oder Notfall wählen Sie bitte 112.' : 'Danke. Ohne Nummer kann das Team nur über die Akte zurückrufen; bei starken Beschwerden oder Notfall wählen Sie bitte 112.'],
      event: `Telefonassistenz: Kontakt für den dringlichen Rückruf ergänzt (${[c.name ? 'Name' : null, c.phone ? 'Nummer' : null].filter(Boolean).join(', ') || 'keine Angabe'}).`};
  }
  if (call.status === 'uebergabe') return {replies: ['Ihr Anliegen liegt beim Praxisteam. Sie werden zurückgerufen.']};
  // Nach einer erledigten Buchung bleibt der Status „gebucht“: Eine Dringlichkeit oder der Wunsch nach dem Team
  // erzeugt dann nur die Rückrufaufgabe (call.handover), ohne das Ergebnis des Anrufs zu überschreiben.
  if (call.step === 'gebucht' && (u.escalation || u.staff)) {
    const result = handover(s, ctx, call, u.escalation ? 'Dringlichkeit nach Buchung genannt' : 'Wunsch nach einem Teammitglied nach Buchung', u.escalation ? rules.escalation?.message : undefined);
    call.status = 'gebucht';
    call.step = 'gebucht';
    return result;
  }
  if (u.escalation) return handover(s, ctx, call, 'Dringlichkeit genannt', rules.escalation?.message);
  if (u.manualReview) return handover(s, ctx, call, `Manuelle Prüfung: ${u.manualReview}`, 'Danke für den Hinweis. Das klärt das Praxisteam persönlich mit Ihnen; Sie werden zurückgerufen. Ich buche keinen Termin.');
  if (u.staff) return handover(s, ctx, call, 'Wunsch nach einem Teammitglied', 'Gerne. Ich gebe an das Praxisteam weiter; Sie werden zurückgerufen.');
  if (call.step === 'gebucht') return {replies: [call.bookingId ? 'Ihr Vorgang ist bereits erledigt; ich buche nichts erneut. Auf Wiederhören.' : 'Vielen Dank, auf Wiederhören.']};

  // Angaben, die unabhängig vom Schritt mitgenannt werden, werden übernommen (nie überschrieben).
  const early = ['begruessung', 'anliegen', 'patiententyp'].includes(call.step);
  if (early) {
    if (u.intent && !slots.intent) slots.intent = u.intent;
    if (u.patientType && !slots.patientType) slots.patientType = u.patientType;
    if (u.typeId && !slots.typeId && slots.intent === 'neu') slots.typeId = u.typeId;
    if (u.preference && slots.preference === undefined && !u.preference.date) slots.preference = u.preference;
  }
  if (['begruessung', 'anliegen', 'patiententyp', 'identitaet'].includes(call.step)) {
    slots.identity = slots.identity?.checked ? slots.identity : {...(slots.identity ?? {}), ...(u.name ? {name: u.name} : {}), ...(u.birthDate ? {birthDate: u.birthDate} : {})};
  }

  switch (call.step) {
    case 'begruessung':
    case 'anliegen':
      if (!slots.intent) return unclear(s, ctx, call, QUESTIONS.anliegen);
      return advance(s, ctx, call);
    case 'patiententyp':
      if (!slots.patientType) {
        if (u.yes) slots.patientType = 'bestand';
        else if (u.no) slots.patientType = 'neu';
        else return unclear(s, ctx, call, QUESTIONS.patiententyp);
      }
      return advance(s, ctx, call);
    case 'identitaet':
      if (!u.name && !u.birthDate) return unclear(s, ctx, call, QUESTIONS.identitaet);
      return advance(s, ctx, call);
    case 'terminwahl': {
      const candidates = (call.candidates ?? []).map(id => s.appointments.find(a => a.id === id)).filter(Boolean);
      let chosen = null;
      if (candidates.length === 1 && u.yes) chosen = candidates[0];
      else if (u.choice !== undefined) chosen = u.choice === -1 ? candidates.at(-1) : candidates[u.choice];
      else if (u.choiceDate || u.choiceTime) {
        const hits = candidates.filter(a => (!u.choiceDate || a.date === u.choiceDate) && (!u.choiceTime || a.start === u.choiceTime));
        if (hits.length === 1) chosen = hits[0];
      }
      if (!chosen && u.no && candidates.length === 1) return handover(s, ctx, call, 'Termin nicht über die Assistenz änderbar');
      if (!chosen) return unclear(s, ctx, call, candidates.length === 1 ? 'Meinen Sie diesen Termin? Bitte mit Ja oder Nein antworten.' : 'Welchen Termin meinen Sie: den ersten, zweiten …?');
      slots.appointmentId = chosen.id;
      return advance(s, ctx, call);
    }
    case 'terminart':
      if (u.typeId) slots.typeId = u.typeId;
      else if (slots.patientType === 'neu' && u.yes) slots.typeId = 'initial';
      else if (slots.patientType === 'neu' && u.no) return handover(s, ctx, call, 'Terminart nicht über die Assistenz buchbar');
      else return unclear(s, ctx, call, slots.patientType === 'neu' ? QUESTIONS.terminartNeu : QUESTIONS.terminart);
      if (u.preference && slots.preference === undefined && !u.preference.date) slots.preference = u.preference;
      return advance(s, ctx, call);
    case 'zeitwunsch':
      if (!u.preference) return unclear(s, ctx, call, QUESTIONS.zeitwunsch);
      slots.preference = u.preference;
      return advance(s, ctx, call);
    case 'angebote': {
      let chosen = null;
      if (u.choice !== undefined) chosen = u.choice === -1 ? call.offers.at(-1) : call.offers[u.choice];
      else if (u.choiceTime) {
        const hits = call.offers.filter(o => o.start === u.choiceTime && (!u.preference?.weekday || parseIsoDate(o.date).weekday === u.preference.weekday));
        if (hits.length === 1) chosen = hits[0];
      } else if (u.preference && !u.no) {
        const sameDay = call.offers.filter(o => (u.preference.weekday && parseIsoDate(o.date).weekday === u.preference.weekday) || (u.preference.date && o.date === u.preference.date));
        if (sameDay.length === 1 && !u.preference.daypart) chosen = sameDay[0];
        else { slots.preference = u.preference; call.excluded = []; return presentOffers(s, ctx, call); }
      }
      if (chosen) { slots.offerId = chosen.id; return advance(s, ctx, call); }
      if (u.no) { delete slots.preference; call.excluded = [...(call.excluded ?? []), ...call.offers.map(o => ({date: o.date, start: o.start}))]; call.step = 'zeitwunsch'; return {replies: [`Gut. ${QUESTIONS.zeitwunsch}`]}; }
      return unclear(s, ctx, call, QUESTIONS.angebote);
    }
    case 'zusammenfassung':
      if (u.yes) return execute(s, ctx, call);
      if (u.no) {
        if (slots.intent === 'absagen') {
          delete slots.intent; delete slots.appointmentId; call.deadlineChecked = false;
          call.step = 'anliegen';
          return {replies: [`Gut, Ihr Termin bleibt bestehen. ${QUESTIONS.anliegen}`]};
        }
        delete slots.offerId; delete slots.preference;
        call.step = 'zeitwunsch';
        return {replies: [`Gut, dann suchen wir einen anderen Termin; es wurde nichts gebucht. ${QUESTIONS.zeitwunsch}`]};
      }
      return unclear(s, ctx, call, QUESTIONS.zusammenfassung);
    default:
      return unclear(s, ctx, call, QUESTIONS.anliegen);
  }
}

// ---------------------------------------------------------------------------------------------
// Aktionen

const findCall = (s, ctx, callId) => ctx.find(s.phoneCalls, callId, 'Anruf');
const ensureOpen = (ctx, call) => {
  if (call.endedAt) ctx.fail('Der Anruf ist bereits beendet.', 409, 'CALL_ENDED');
  if (call.takenOverBy) ctx.fail('Das Gespräch führt bereits das Praxisteam.', 409, 'CALL_ENDED');
  // R13 Schleife 1 (RM1-11): nach einer dringlichen Übergabe genau eine Antwort mit Name und Rückrufnummer.
  if (call.status === 'uebergabe' && !call.awaitingContact) ctx.fail('Das Anliegen liegt beim Praxisteam; weitere Äußerungen werden nicht mehr aufgenommen.', 409, 'CALL_ENDED');
};

export function applyPhoneAction(s, ctx, type, p = {}) {
  if (!Array.isArray(s.phoneCalls)) s.phoneCalls = [];
  if (!Array.isArray(s.tasks)) s.tasks = [];
  const rules = rulesOf(s);
  switch (type) {
    case 'startPhoneCall': {
      ctx.only(p, ['callerName'], 'startPhoneCall');
      const callerName = p.callerName === undefined || p.callerName === '' ? null : ctx.text(p.callerName, 'Anrufername', 80);
      const line = createLineAdapter(s.settings.phone?.provider?.id ?? 'simulated-line');
      const call = {
        id: ctx.id('call'), startedAt: ctx.at, status: 'laufend', line: line.line, rulesVersion: rules.version, step: 'begruessung',
        ...(callerName ? {callerName} : {}),
        turns: [{at: ctx.at, from: 'assistenz', text: greeting(s)}], slots: {}, offers: [], unclear: 0
      };
      s.phoneCalls.unshift(call);
      return {message: `Simulierter Anruf gestartet (Telefonassistenz, Regelwerk ${rules.version}).`, extra: {callId: call.id}};
    }
    case 'phoneSay': {
      ctx.only(p, ['callId', 'text'], 'phoneSay');
      const call = findCall(s, ctx, p.callId);
      ensureOpen(ctx, call);
      const said = ctx.text(p.text, 'Äußerung', MAX_UTTERANCE);
      if (call.turns.length >= MAX_TURNS) ctx.fail('Das Gespräch ist zu lang für die Demo; bitte beenden oder an das Team übergeben.', 409, 'CALL_TOO_LONG');
      call.turns.push({at: ctx.at, from: 'anrufer', text: said});
      const result = phoneTurn(s, ctx, call, said);
      for (const reply of result.replies) call.turns.push({at: ctx.at, from: 'assistenz', text: reply});
      return {
        ...(call.slots.patientId ? {patientId: call.slots.patientId} : {}),
        // Meldung ohne Äußerungstext: nur Schritt bzw. Ergebnis.
        message: result.event ?? `Telefonassistenz: Schritt „${call.step}“.`,
        extra: {callId: call.id, step: call.step, ...(call.bookingId ? {appointmentId: call.bookingId} : {})}
      };
    }
    case 'endPhoneCall': {
      ctx.only(p, ['callId'], 'endPhoneCall');
      const call = findCall(s, ctx, p.callId);
      if (call.endedAt) ctx.fail('Der Anruf ist bereits beendet.', 409, 'CALL_ENDED');
      call.endedAt = ctx.at;
      if (call.status === 'laufend') call.status = 'beendet';
      return {...(call.slots?.patientId ? {patientId: call.slots.patientId} : {}), message: `Simulierter Anruf beendet (Status: ${call.status}).`, extra: {callId: call.id}};
    }
    case 'takeoverPhoneCall': {
      ctx.only(p, ['callId'], 'takeoverPhoneCall');
      const call = findCall(s, ctx, p.callId);
      ensureOpen(ctx, call);
      call.takenOverBy = ctx.userId;
      call.takenOverAt = ctx.at;
      call.status = 'uebergabe';
      call.step = 'uebergabe';
      call.handover = {...(call.handover ?? {}), reason: call.handover?.reason ?? 'Übernahme durch das Team', at: ctx.at, takenOverBy: ctx.userId};
      call.turns.push({at: ctx.at, from: 'assistenz', text: 'Ich verbinde Sie jetzt mit dem Praxisteam.'});
      return {...(call.slots?.patientId ? {patientId: call.slots.patientId} : {}), message: 'Simulierter Anruf vom Team übernommen.', extra: {callId: call.id}};
    }
    case 'approvePhoneRules': {
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['version'], 'approvePhoneRules');
      if (!s.settings.phoneRules) s.settings.phoneRules = structuredClone(DEMO_PHONE_RULES);
      const current = s.settings.phoneRules;
      if (p.version !== current.version) ctx.fail(`Regelwerk-Version ${String(p.version)} ist nicht aktuell (aktuell: ${current.version}).`, 409, 'RULES_VERSION_MISMATCH');
      current.approvedBy = ctx.userId;
      current.approvedAt = ctx.at;
      return {message: `Telefon-Regelwerk ${current.version} ärztlich freigegeben (Status bleibt Demo; keine Telefonanbindung).`};
    }
    default:
      return ctx.fail('Unbekannte Aktion');
  }
}
