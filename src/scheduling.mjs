// Gemeinsame Terminlogik für Kalender (Server), Telefonassistenz, Folgetermine und Browser
// (Vertrag: docs/API.md, Seed v7). Geteiltes Modul ohne node:-Importe und ohne DOM; wird unter
// /src/scheduling.mjs an den Browser ausgeliefert. Verbindlich ist immer die Prüfung im Server.
// Alle Werte in settings.scheduling sind Demo-Annahmen (demo:true), von keiner Praxis freigegeben.

export const SCHEDULING_CHANNELS = Object.freeze(['staff', 'phone', 'followup', 'portal']);
// Raster für Startzeiten (Minuten), wie Kalender und Telefon bisher.
export const SLOT_STEP = 15;
const DAY_MINUTES = 24 * 60;
const DAY_MS = 86400000;
const DOCTOR = 'doctor';

// DEMO-Annahmen der Terminlogik. Sperrzeiten aus dem früheren Telefonregelwerk (demo-1) übernommen.
export const DEMO_SCHEDULING = Object.freeze({
  version: 'demo-1',
  demo: true,
  // Sperrzeiten gelten für alle Kanäle (erfundene Teamtermine).
  blocked: Object.freeze([
    Object.freeze({date: '2026-11-09', start: '16:00', end: '17:00', reason: 'Teamsitzung (erfunden)'}),
    Object.freeze({date: '2026-11-11', start: '08:00', end: '10:00', reason: 'Interne Fortbildung (erfunden)'}),
    Object.freeze({date: '2026-11-20', start: '13:00', end: '17:00', reason: 'Praxisbesprechung (erfunden)'})
  ]),
  // Mindestabstand des Arztes zu bestehenden Terminen (vor und nach jedem Termin), nur in den Kanälen
  // aus applies.buffer: automatisch angebotene Zeiten. Der Kalender (staff) bucht weiterhin direkt
  // anschließend; der Seed und die Abnahme erlauben Termine „auf Stoß“.
  bufferMinutes: 5,
  // Spätester angebotener Tag: Demotag + horizonDays, nur in den Kanälen aus applies.horizon
  // (zusätzlich gilt für alle der Kalenderzeitraum).
  horizonDays: 42,
  // Frühester Beginn ab „jetzt“ (Demotag + aktuelle Uhrzeit) je Kanal in Stunden; 0 = keine Prüfung.
  // Seed v10: Kanal portal (Patientenportal) wie phone mit 24 Stunden Vorlauf (Demo-Annahme).
  leadTimeHours: Object.freeze({phone: 24, staff: 0, followup: 0, portal: 24}),
  // Welche Kanäle Puffer und Horizont prüfen (Demo-Annahme, siehe oben).
  applies: Object.freeze({buffer: Object.freeze(['phone', 'followup', 'portal']), horizon: Object.freeze(['phone', 'portal'])})
});

// ---------------------------------------------------------------- Datum und Uhrzeit (UTC, ohne Zeitzonenversatz)

export function parseIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return {iso: value, weekday: date.getUTCDay(), time: date.getTime()};
}

export function addDays(iso, days) {
  const parsed = parseIsoDate(iso);
  if (!parsed || !Number.isInteger(days)) throw new RangeError(`Ungültiges Datum: ${iso}`);
  return new Date(parsed.time + days * DAY_MS).toISOString().slice(0, 10);
}

export const isClock = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
export const minutesOf = value => (isClock(value) ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5)) : null);
export const clockOf = total => `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
const dayIndex = date => Math.round(parseIsoDate(date).time / DAY_MS);
const absolute = (date, minutes) => dayIndex(date) * DAY_MINUTES + minutes;
const overlaps = (a1, a2, b1, b2) => a1 < b2 && a2 > b1;

// „Jetzt“ = Demotag (settings.demoDate) + aktuelle lokale Uhrzeit des Zeitstempels.
// settings.clockOverride ('HH:MM', nur Tests über createApp({clock})) ersetzt die Uhrzeit, damit Fristen und der Termin von TEST-E prüfbar sind.
// R13 Schleife 1 (Zeitbasis, docs/API.md „Nachtrag R13 Schleife 1“): settings.clockOverride ist der dokumentierte Testschalter (Aktion setDemoClock).
// Mit settings.clockRunningFrom (Echtzeit, ISO) läuft die gestellte Uhr ab diesem Zeitpunkt weiter (höchstens 23:59); `at` zählt dann nicht.
export function nowOf(state, at = new Date().toISOString()) {
  const fixed = minutesOf(state.settings?.clockOverride);
  if (fixed !== null) {
    const from = Date.parse(state.settings?.clockRunningFrom ?? '');
    const run = Number.isFinite(from) ? Math.max(0, Math.floor((Date.now() - from) / 60000)) : 0;
    return {date: state.settings.demoDate, minutes: Math.min(fixed + run, 24 * 60 - 1)};
  }
  const d = new Date(at);
  return {date: state.settings.demoDate, minutes: d.getHours() * 60 + d.getMinutes()};
}

// Zeitraum aus einer organisatorischen Auswahl (Vorlage windowChoices.days) relativ zu einem Bezugsdatum.
export function windowFromDays(baseDate, days) {
  return {from: addDays(baseDate, days[0]), to: addDays(baseDate, days[1])};
}

// ---------------------------------------------------------------- Regeln

// Wirksame Terminregeln: settings.scheduling, sonst die Demo-Annahmen. `override` (z. B. aus einem
// zusammengeführten Telefonregelwerk) ersetzt einzelne Felder.
export function schedulingOf(state, override = null) {
  const base = state?.settings?.scheduling ?? DEMO_SCHEDULING;
  return override ? {...base, ...override, leadTimeHours: {...base.leadTimeHours, ...(override.leadTimeHours ?? {})}, applies: {...base.applies, ...(override.applies ?? {})}} : base;
}

const leadHours = (rules, channel) => {
  const value = rules.leadTimeHours?.[channel] ?? (channel === 'followup' ? rules.leadTimeHours?.staff : undefined);
  return Number.isFinite(value) ? value : 0;
};
const appliesTo = (rules, key, channel) => (rules.applies?.[key] ?? DEMO_SCHEDULING.applies[key]).includes(channel);

// Telefonregelwerk mit den Werten der gemeinsamen Terminlogik (Sperrzeiten, Puffer, Vorlauf, Horizont).
// settings.phoneRules enthält diese Felder nicht mehr; Anzeige und Telefonlogik nutzen diese Sicht.
export function phoneRulesView(settings) {
  const rules = settings?.phoneRules ?? {};
  const scheduling = settings?.scheduling ?? DEMO_SCHEDULING;
  return {
    ...rules,
    blocked: scheduling.blocked ?? [],
    bufferMinutes: scheduling.bufferMinutes ?? 0,
    leadTimeHours: scheduling.leadTimeHours?.phone ?? 0,
    horizonDays: scheduling.horizonDays ?? 0,
    schedulingVersion: scheduling.version ?? null
  };
}

// ---------------------------------------------------------------- Praxiskalender: geschlossene Tage (Runde 12, Prüfschleife 1, RP1-14)

// Ostersonntag (gregorianisch, Gauß/Butcher) als JJJJ-MM-TT.
function easterSunday(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
// Geschlossene Tage eines Jahres: gesetzliche Feiertage in Thüringen und die Schließzeit der Praxis vom 24.12. bis 1.1.
// (Demo-Annahme „Praxiskalender“, von keiner Praxis freigegeben). Ergebnis [{date, reason}], sortiert.
export function closedDaysOfYear(year) {
  const easter = easterSunday(year);
  const fixed = (md, reason) => ({date: `${year}-${md}`, reason});
  const out = [fixed('01-01', 'Neujahr'), {date: addDays(easter, -2), reason: 'Karfreitag'}, {date: addDays(easter, 1), reason: 'Ostermontag'}, fixed('05-01', 'Tag der Arbeit'),
    {date: addDays(easter, 39), reason: 'Christi Himmelfahrt'}, {date: addDays(easter, 50), reason: 'Pfingstmontag'}, fixed('09-20', 'Weltkindertag'), fixed('10-03', 'Tag der Deutschen Einheit'),
    fixed('10-31', 'Reformationstag'), fixed('12-24', 'Heiligabend (Praxis geschlossen)'), fixed('12-25', '1. Weihnachtstag'), fixed('12-26', '2. Weihnachtstag'),
    ...['12-27', '12-28', '12-29', '12-30'].map(md => fixed(md, 'Praxis zwischen den Jahren geschlossen')), fixed('12-31', 'Silvester (Praxis geschlossen)')];
  return out.sort((x, y) => x.date.localeCompare(y.date));
}
// Geschlossene Tage in einem Zeitraum (beide Grenzen einschließlich).
export function closedDaysBetween(from, to) {
  if (!parseIsoDate(from) || !parseIsoDate(to) || to < from) return [];
  const out = [];
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) out.push(...closedDaysOfYear(year).filter(d => d.date >= from && d.date <= to));
  return out;
}
const CLOSED_CACHE = new Map();
// Ist der Tag nach Praxiskalender geschlossen? (unabhängig vom Stand; für den Seed und die Wahl des Testtags)
export function closedReason(date) {
  const year = Number(String(date).slice(0, 4));
  if (!CLOSED_CACHE.has(year)) CLOSED_CACHE.set(year, new Map(closedDaysOfYear(year).map(d => [d.date, d.reason])));
  return CLOSED_CACHE.get(year).get(date) ?? null;
}
// Geschlossener Tag laut Stand (settings.scheduling.closedDays) oder null. Stände ohne die Liste kennen keine geschlossenen Tage.
export function closedDayAt(state, date, rules = schedulingOf(state)) {
  return (rules.closedDays ?? []).find(d => d.date === date) ?? null;
}

// Sperrzeit, die ein Zeitraum berührt (oder null).
// Runde 13 (K-06): Sperrzeiten mit roomId sperren nur diesen Raum (siehe roomBlockedAt), alle anderen die Sprechstunde.
export function blockedAt(state, date, startMin, endMin, rules = schedulingOf(state)) {
  return (rules.blocked ?? []).find(b => !b.roomId && b.date === date && overlaps(startMin, endMin, minutesOf(b.start), minutesOf(b.end))) ?? null;
}
export function roomBlockedAt(state, roomId, date, startMin, endMin, rules = schedulingOf(state)) {
  return (rules.blocked ?? []).find(b => b.roomId && b.roomId === roomId && b.date === date && overlaps(startMin, endMin, minutesOf(b.start), minutesOf(b.end))) ?? null;
}

const rooms = state => (state.resources?.rooms ?? []).map(room => room.id);
const assistantIds = state => (state.users ?? []).filter(user => user.role !== DOCTOR).map(user => user.id);

// ---------------------------------------------------------------- Prüfung eines Slots

// Prüft einen Terminwunsch gegen alle Regeln. Ergebnis {ok, reasons:[{code,text,kind?,with?}], end,
// roomId?, assistantId?}. Fehlen roomId/assistantId, wird eine freie Kombination gewählt (Reihenfolge
// der Räume bzw. Mitarbeiterinnen; prefer* zuerst). Reihenfolge der Gründe: Datum, Terminart, Praxistag,
// Kalenderzeitraum, Arbeitszeit, Pause, Vorlauf, Horizont, Sperrzeit, Arzt, Fall, Raum, Schwester (MFA).
export function checkSlot(state, {date, start, typeId, patientId = null, roomId = null, assistantId = null, doctorId = DOCTOR, ignoreId = null, channel = 'staff', now = null, rules: override = null, preferRoomId = null, preferAssistantId = null} = {}) {
  const settings = state.settings;
  const rules = schedulingOf(state, override);
  const reasons = [];
  const add = (code, text, extra = {}) => reasons.push({code, text, ...extra});
  const parsed = parseIsoDate(date);
  const type = (settings.appointmentTypes ?? []).find(t => t.id === typeId);
  const startMin = minutesOf(start);
  if (!parsed) add('INVALID_DATE', 'Datum ungültig', {kind: 'date'});
  if (!type) add('UNKNOWN_TYPE', 'Terminart unbekannt', {kind: 'type'});
  if (startMin === null) add('INVALID_TIME', 'Uhrzeit ungültig', {kind: 'time'});
  if (reasons.length) return {ok: false, reasons, end: null};
  const endMin = startMin + type.duration;
  const end = endMin < DAY_MINUTES ? clockOf(endMin) : null;
  const weekdays = Array.isArray(settings.workingWeekdays) ? settings.workingWeekdays : [1, 2, 3, 4, 5];
  if (!weekdays.includes(parsed.weekday)) add('NOT_WORKING_DAY', 'kein Praxistag', {kind: 'day'});
  const range = settings.calendarRange;
  if (range && (date < range.from || date > range.to)) add('DATE_OUT_OF_RANGE', 'außerhalb des Kalenderzeitraums', {kind: 'range'});
  if (startMin < minutesOf(settings.dayStart) || endMin > minutesOf(settings.dayEnd)) add('TIME_CONFLICT', 'außerhalb der Arbeitszeit', {kind: 'hours'});
  if (overlaps(startMin, endMin, minutesOf(settings.breakStart), minutesOf(settings.breakEnd))) add('TIME_CONFLICT', 'Pause', {kind: 'break'});
  const lead = leadHours(rules, channel);
  const current = lead > 0 || appliesTo(rules, 'horizon', channel) ? (now ?? nowOf(state)) : null;
  if (lead > 0 && absolute(date, startMin) < absolute(current.date, current.minutes) + lead * 60) add('LEAD_TIME', 'Vorlauf unterschritten', {kind: 'lead', hours: lead});
  if (appliesTo(rules, 'horizon', channel) && dayIndex(date) > dayIndex(current.date) + (rules.horizonDays ?? 0)) add('HORIZON', 'Horizont überschritten', {kind: 'horizon', days: rules.horizonDays ?? 0});
  // Geschlossener Tag (Feiertag, Schließzeit) wirkt in allen Kanälen wie eine ganztägige Sperrzeit.
  const closed = closedDayAt(state, date, rules);
  const blocked = closed ? {date, start: settings.dayStart, end: settings.dayEnd, reason: `Praxis geschlossen: ${closed.reason}`, closed: true} : blockedAt(state, date, startMin, endMin, rules);
  if (blocked) add('BLOCKED_TIME', closed ? 'Praxis geschlossen' : 'Sperrzeit', {kind: closed ? 'closed' : 'blocked', blocked: {...blocked}});
  const buffer = appliesTo(rules, 'buffer', channel) ? (rules.bufferMinutes ?? 0) : 0;
  const sameDay = (state.appointments ?? []).filter(x => x.id !== ignoreId && x.status !== 'cancelled' && x.date === date && isClock(x.start) && isClock(x.end));
  const hit = (predicate, pad = 0) => sameDay.find(x => predicate(x) && overlaps(startMin - pad, endMin + pad, minutesOf(x.start), minutesOf(x.end))) ?? null;
  const span = x => ({appointmentId: x.id, start: x.start, end: x.end});
  // Ein Arzt: jeder Termin desselben Arztes blockiert, in Kanälen mit Puffer inklusive Puffer.
  const doctorHit = hit(x => (x.doctorId ?? DOCTOR) === doctorId, buffer);
  if (doctorHit) add('RESOURCE_CONFLICT', buffer ? 'belegt (inklusive Puffer)' : 'Arzt belegt', {kind: 'doctor', with: span(doctorHit)});
  const patientHit = patientId ? hit(x => x.patientId === patientId) : null;
  if (patientHit) add('RESOURCE_CONFLICT', 'eigener Termin', {kind: 'patient', with: span(patientHit)});
  const busy = (key, value) => hit(x => x[key] === value) ?? (key === 'roomId' ? roomBlock(value) : null);
  const roomBlock = value => { const b = roomBlockedAt(state, value, date, startMin, endMin, rules); return b ? {id: b.id ?? 'block', start: b.start, end: b.end, status: 'blocked'} : null; };
  let room = roomId;
  let assistant = assistantId;
  if (room) {
    const roomHit = busy('roomId', room);
    if (roomHit) add('RESOURCE_CONFLICT', 'Raum belegt', {kind: 'room', with: span(roomHit)});
  }
  if (assistant) {
    const assistantHit = busy('assistantId', assistant);
    if (assistantHit) add('RESOURCE_CONFLICT', 'Schwester belegt', {kind: 'assistant', with: span(assistantHit)});
  }
  if (!room || !assistant) {
    const order = (list, prefer) => (prefer && list.includes(prefer) ? [prefer, ...list.filter(x => x !== prefer)] : list);
    if (!room) room = order(rooms(state), preferRoomId).find(id => !busy('roomId', id)) ?? null;
    if (!assistant) assistant = order(assistantIds(state), preferAssistantId).find(id => !busy('assistantId', id)) ?? null;
    if (!room || !assistant) add('RESOURCE_CONFLICT', 'Raum oder Schwester belegt', {kind: !room ? 'room' : 'assistant'});
  }
  return {ok: reasons.length === 0, reasons, end, ...(room ? {roomId: room} : {}), ...(assistant ? {assistantId: assistant} : {})};
}

// ---------------------------------------------------------------- Freie Zeiten

const DAYPARTS = {vormittags: 'am', am: 'am', nachmittags: 'pm', pm: 'pm'};
function matchesPreference(state, date, startMin, preference) {
  if (!preference || (preference.flexible && !preference.daypart && !preference.weekday && !preference.date)) return true;
  const part = DAYPARTS[preference.daypart] ?? null;
  if (part === 'am' && startMin >= minutesOf(state.settings.breakStart)) return false;
  if (part === 'pm' && startMin < minutesOf(state.settings.breakEnd)) return false;
  if (preference.weekday && parseIsoDate(date).weekday !== preference.weekday) return false;
  if (preference.date && date !== preference.date) return false;
  return true;
}

// Freie, regelkonforme Startzeiten ab `from` (einschließlich) bis `to` (einschließlich; Standard: Horizont
// im Kanal mit Horizont, sonst Kalenderende). Jede Zeit erfüllt checkSlot vollständig; Raum und Schwester
// werden frei gewählt. spread:'days' verteilt die Auswahl zuerst auf verschiedene Tage (wie am Telefon).
// Ergebnis chronologisch: [{date,start,end,roomId,assistantId}].
export function availableSlots(state, {typeId, patientId = null, from, to = null, preference = null, limit = 3, channel = 'staff', now = null, ignoreId = null, exclude = [], spread = 'none', rules: override = null, step = SLOT_STEP, maxScan = 400, excludePast = true} = {}) {
  const settings = state.settings;
  const type = (settings.appointmentTypes ?? []).find(t => t.id === typeId);
  if (!type || !parseIsoDate(from)) return [];
  const rules = schedulingOf(state, override);
  const current = now ?? nowOf(state);
  let last = to && parseIsoDate(to) ? to : (settings.calendarRange?.to ?? addDays(from, 60));
  if (appliesTo(rules, 'horizon', channel)) {
    const horizon = addDays(current.date, rules.horizonDays ?? 0);
    if (horizon < last) last = horizon;
  }
  if (settings.calendarRange?.to && settings.calendarRange.to < last) last = settings.calendarRange.to;
  const slots = [];
  const dayStart = minutesOf(settings.dayStart);
  const dayEnd = minutesOf(settings.dayEnd);
  for (let date = from; date <= last && slots.length < maxScan; date = addDays(date, 1)) {
    if (preference?.date && date !== preference.date) { if (date > preference.date) break; continue; }
    if (closedDayAt(state, date, rules)) continue;
    for (let m = dayStart; m + type.duration <= dayEnd; m += step) {
      // Runde 13 (AM-9): heute keine Zeiten anbieten, die schon begonnen haben (Demo-Uhr).
      if (excludePast && date === current.date && m < current.minutes) continue;
      const start = clockOf(m);
      if (exclude.some(x => x.date === date && x.start === start)) continue;
      if (!matchesPreference(state, date, m, preference)) continue;
      const check = checkSlot(state, {date, start, typeId, patientId, ignoreId, channel, now: current, rules: override});
      if (check.ok) slots.push({date, start, end: check.end, roomId: check.roomId, assistantId: check.assistantId});
    }
  }
  if (spread !== 'days') return slots.slice(0, limit);
  const picked = [];
  const days = new Set();
  for (const slot of slots) {
    if (picked.length >= limit) break;
    if (!days.has(slot.date)) { picked.push(slot); days.add(slot.date); }
  }
  for (const slot of slots) {
    if (picked.length >= limit) break;
    if (!picked.includes(slot)) picked.push(slot);
  }
  return picked.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
}
