// Runde 13 (Paket S): einheitlicher Besuchsstatus für beide Rollen (AM-12), Wartezimmer (AM-5, E-06), Nachrückvorschlag aus
// der Warteliste (K-08, AM-7) und Serienvorschläge (K-07). Geteiltes Modul ohne node:-Importe (an den Browser ausgeliefert);
// reine Ableitungen aus dem Stand, keine Entscheidungen. Verbindlich bleiben die Serverprüfungen (checkSlot, Aktionen).
import {addDays, availableSlots, checkSlot, closedDayAt, minutesOf, parseIsoDate} from './scheduling.mjs';
import * as VP from './visit-points.mjs';
import {DOCTOR_NAME, demoNow, list, MFA_NAME, minutesOfStamp, practiceSettings, roleOfUser, startPassed} from './practice-common.mjs';

export const VISIT_STATUS_LABELS = Object.freeze({booked: 'Gebucht', arrived: 'Angekommen', preparing: 'In Vorbereitung', ready: 'Bereit für Arzt', in_consultation: 'Beim Arzt',
  aftercare: 'Nachbereitung', completed: 'Abgeschlossen', cancelled: 'Abgesagt'});
export const WAITING_PHASES = Object.freeze(['wartezimmer', 'bereit', 'aufgerufen', 'beim_arzt', 'nachbereitung']);
export const PHASE_LABELS = Object.freeze({wartezimmer: 'Wartezimmer', bereit: 'Bereit für Arzt', aufgerufen: 'Aufgerufen', beim_arzt: 'Beim Arzt', nachbereitung: 'Nachbereitung'});
const PART_WORDS = {antwort: 'Antwort', anfrage: 'Anfrage', doku: 'Dokumentation', freigabe: 'Freigabe', diagnosen: 'Diagnosen', leistungen: 'Leistungen', brief: 'Brief', folgetermin: 'Folgetermin', rueckfrage: 'Rückfrage',
  protokoll: 'Protokoll', d_bericht: 'D-Bericht', vorbereitung: 'Vorbereitung', sprechstunde: 'Sprechstunde', aufruf: 'Aufruf'};

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const IN_HOUSE = ['arrived', 'preparing', 'ready', 'in_consultation'];

// ---------------------------------------------------------------- Besuchsstatus (eine Zeile für beide Rollen)

export function visitState(state, appointment) {
  const a = appointment;
  const open = [];
  const add = (who, kind, count = 1, what = null) => open.push({who, kind, count, what: what ?? PART_WORDS[kind] ?? kind});
  const tasks = list(state.tasks).filter(t => t.appointmentId === a.id && t.status !== 'done');
  const byRole = role => tasks.filter(t => roleOfUser(state, t.assigneeId) === role).length;
  const questions = list(state.questions).filter(q => q.appointmentId === a.id && q.status === 'offen');
  if (['arrived', 'preparing'].includes(a.status)) {
    let blocking = 0;
    try { blocking = VP.visitPoints(state, a).blocking.length; } catch { blocking = 0; }
    add('mfa', 'vorbereitung', blocking || 1, blocking ? `Vorbereitung (${plural(blocking, 'Punkt', 'Punkte')})` : 'Vorbereitung');
  }
  if (a.status === 'ready') add('doctor', a.called ? 'sprechstunde' : 'aufruf', 1, a.called ? 'Sprechstunde' : 'Aufruf');
  if (a.status === 'in_consultation') add('doctor', 'sprechstunde');
  if (a.status === 'aftercare') {
    const doc = list(state.documents).find(d => d.appointmentId === a.id);
    if (!doc) add('doctor', 'doku'); else if (doc.status !== 'approved') add('doctor', 'freigabe');
    const unfall = a.billingRoute?.routeType === 'unfall';
    if (!(a.diagnosesVersion > 0)) add('doctor', 'diagnosen');
    if (!unfall && !list(state.billing).some(b => b.appointmentId === a.id)) add('doctor', 'leistungen');
    if (unfall && !list(state.accidentReports).some(r => r.appointmentId === a.id && r.status === 'freigegeben')) add('doctor', 'd_bericht');
    if (list(state.letters).some(l => l.appointmentId === a.id && l.status !== 'approved')) add('doctor', 'brief');
    if (a.followUpProposal?.status === 'vorschlag') add('doctor', 'folgetermin');
  }
  if (['in_consultation', 'aftercare'].includes(a.status) && list(state.procedures).some(p => p.appointmentId === a.id && p.status === 'entwurf')) add('doctor', 'protokoll');
  const qDoctor = questions.filter(q => q.to === 'doctor').length;
  const qMfa = questions.filter(q => q.to === 'mfa').length;
  if (qDoctor) add('doctor', 'rueckfrage', qDoctor);
  if (qMfa) add('mfa', 'rueckfrage', qMfa);
  // R13 Schleife 1 (RM1-4): Antwort des Arztes auf eine Rückfrage der Schwester bleibt sichtbar, bis sie zur Kenntnis genommen ist.
  const answered = list(state.questions).filter(q => q.appointmentId === a.id && q.to === 'doctor' && q.status === 'beantwortet' && q.answer).sort((x, y) => String(y.answer.at).localeCompare(String(x.answer.at)))[0] ?? null;
  const answer = answered ? {questionId: answered.id, choice: answered.answer.choice ?? null, ...(answered.answer.text ? {text: answered.answer.text} : {}), by: answered.answer.by, at: answered.answer.at, acknowledged: Boolean(answered.answer.acknowledged)} : null;
  if (answer && !answer.acknowledged) add('mfa', 'antwort', 1, `Antwort ${DOCTOR_NAME(state)}: ${[answer.choice, answer.text].filter(Boolean).join(' – ')}`);
  const inVisit = list(state.practiceRequests).filter(r => r.appointmentId === a.id && r.status === 'entschieden' && r.decision?.value === 'im_termin');
  if (inVisit.length) add('doctor', 'anfrage', inVisit.length, inVisit.map(r => (r.kind === 'rezept' ? 'Rezeptanfrage' : 'Überweisungsanfrage')).join(', '));
  const notes = list(state.phoneNotes).filter(n => n.appointmentId === a.id).sort((x, y) => String(y.at).localeCompare(String(x.at))).map(n => ({id: n.id, topic: n.topic, text: n.text, by: n.by, at: n.at}));
  const tDoctor = byRole('doctor');
  const tMfa = byRole('mfa');
  if (tDoctor) add('doctor', 'aufgabe', tDoctor, plural(tDoctor, 'Aufgabe', 'Aufgaben'));
  if (tMfa) add('mfa', 'aufgabe', tMfa, plural(tMfa, 'Aufgabe', 'Aufgaben'));
  const who = new Set(open.map(x => x.who));
  const waitingFor = who.has('doctor') && who.has('mfa') ? 'both' : who.has('doctor') ? 'doctor' : who.has('mfa') ? 'mfa' : null;
  const names = {doctor: DOCTOR_NAME(state), mfa: MFA_NAME(state)};
  const part = role => open.filter(x => x.who === role).map(x => x.what).join(', ');
  const line = waitingFor ? ['doctor', 'mfa'].filter(r => who.has(r)).map(r => `${names[r]}: ${part(r)}`).join(' · ')
    : a.status === 'aftercare' ? 'Bereit zum Abschluss' : a.status === 'booked' ? (startPassed(state, a) ? 'Nicht angekommen' : 'Erwartet') : VISIT_STATUS_LABELS[a.status] ?? a.status;
  return {appointmentId: a.id, status: a.status, label: VISIT_STATUS_LABELS[a.status] ?? a.status, phase: waitingPhase(a), open, waitingFor, line, answer, notes};
}

export function visitStates(state, {now = null} = {}) {
  const today = demoNow(state, now).date;
  const out = {};
  for (const a of list(state.appointments)) {
    if (a.status === 'cancelled') continue;
    if (a.date === today || a.status === 'aftercare' || (IN_HOUSE.includes(a.status) && a.date < today)) out[a.id] = visitState(state, a);
  }
  return out;
}

// ---------------------------------------------------------------- Wartezimmer

export function waitingPhase(a) {
  if (a.status === 'in_consultation') return 'beim_arzt';
  if (a.status === 'aftercare') return 'nachbereitung';
  if (!IN_HOUSE.includes(a.status)) return null;
  if (a.called) return 'aufgerufen';
  return a.status === 'ready' ? 'bereit' : 'wartezimmer';
}
const sinceOf = (a, phase) => {
  const t = a.statusTimes ?? {};
  return {wartezimmer: t.arrived, bereit: t.ready ?? t.arrived, aufgerufen: a.called?.at ?? t.called, beim_arzt: t.in_consultation, nachbereitung: t.aftercare}[phase] ?? null;
};

export function waitingRoom(state, {now = null} = {}) {
  const n = demoNow(state, now);
  const warnAt = practiceSettings(state).waitWarnMinutes;
  const rooms = new Map(list(state.resources?.rooms).map(r => [r.id, r.name]));
  const patients = new Map(list(state.patients).map(p => [p.id, p]));
  const minutesSince = iso => { const m = minutesOfStamp(iso); return m === null ? null : Math.max(0, n.minutes - m); };
  const out = [];
  for (const a of list(state.appointments)) {
    if (a.date !== n.date) continue;
    const phase = waitingPhase(a);
    if (!phase) continue;
    const since = sinceOf(a, phase);
    const arrivedAt = a.statusTimes?.arrived ?? null;
    const waited = minutesSince(arrivedAt);
    const roomId = a.currentRoomId ?? (['aufgerufen', 'beim_arzt'].includes(phase) ? a.roomId : null);
    out.push({appointmentId: a.id, patientId: a.patientId, name: patients.get(a.patientId)?.name ?? null, start: a.start, status: a.status, phase, phaseLabel: PHASE_LABELS[phase],
      since, minutes: minutesSince(since), arrivedAt, waitedMinutes: waited, roomId: roomId ?? null, roomName: roomId ? rooms.get(roomId) ?? roomId : null,
      warn: ['wartezimmer', 'bereit'].includes(phase) && waited !== null && waited >= warnAt, warnAt});
  }
  const order = phase => WAITING_PHASES.indexOf(phase);
  return out.sort((x, y) => order(x.phase) - order(y.phase) || (y.waitedMinutes ?? 0) - (x.waitedMinutes ?? 0) || x.start.localeCompare(y.start));
}

// Integration Schleife 1 (RB1-25, FLAG-PRX-03): Daten für den Wandbildschirm – nur Initialen, Raum und Aufrufzeit, keine Namen,
// Kennungen, Terminarten oder internen Stände. Grundlage des nur lesenden Endpunkts GET /api/wall.
const initialsOfName = (patient) => {
  const text = patient ? (patient.initials || String(patient.name || '').split(/\s+/).map(part => part[0] || '').join('')) : '';
  return text ? `${text.split('').join('. ')}.` : '–';
};
export function wallView(state, {now = null} = {}) {
  const n = demoNow(state, now);
  const patients = new Map(list(state.patients).map(p => [p.id, p]));
  const rows = waitingRoom(state, {now});
  const clockOf = iso => { const m = minutesOfStamp(iso); return m === null ? null : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
  const called = rows.filter(r => r.phase === 'aufgerufen').map(r => ({initials: initialsOfName(patients.get(r.patientId)), room: r.roomName ?? null, at: clockOf(r.since), minutes: r.minutes}))
    .sort((a, b) => (a.minutes ?? 0) - (b.minutes ?? 0));
  const waiting = rows.filter(r => r.phase === 'wartezimmer').sort((a, b) => String(a.arrivedAt ?? '').localeCompare(String(b.arrivedAt ?? ''))).map(r => ({initials: initialsOfName(patients.get(r.patientId))}));
  const practice = String(state.settings?.portal?.practice?.name ?? 'Praxis').replace(/\s*\(Demo\)/, '');
  // R13 Schleife 2 (RB2-13): Demo-Kennzeichnung für die Fußzeile des Wandbildschirms (im Demo-Betrieb).
  return {date: n.date, clock: `${String(Math.floor(n.minutes / 60)).padStart(2, '0')}:${String(n.minutes % 60).padStart(2, '0')}`, practice, called, waiting, origin: 'Nur Initialen (FLAG-PRX-03)',
    demo: state.settings?.simulation === true ? 'Demo · synthetische Daten' : null};
}

// ---------------------------------------------------------------- Warteliste: Nachrücken bei einer Lücke

const prefersPart = (state, preferred, startMin) => {
  if (preferred === 'Vormittags') return startMin < (minutesOf(state.settings.breakStart) ?? 12 * 60);
  if (preferred === 'Nachmittags') return startMin >= (minutesOf(state.settings.breakEnd) ?? 13 * 60);
  return true;
};

export function waitlistCandidates(state, {date, start, end}) {
  const s0 = minutesOf(start);
  const e0 = minutesOf(end);
  if (!parseIsoDate(date) || s0 === null || e0 === null || e0 <= s0) return [];
  const gap = e0 - s0;
  const patients = new Map(list(state.patients).map(p => [p.id, p]));
  const types = new Map(list(state.settings?.appointmentTypes).map(t => [t.id, t]));
  const out = [];
  for (const r of list(state.requests)) {
    if (!['waitlist', 'pending'].includes(r.status) || !r.patientId) continue;
    const type = types.get(r.type);
    if (!type || type.duration > gap || !prefersPart(state, r.preferredTime, s0)) continue;
    const check = checkSlot(state, {date, start, typeId: r.type, patientId: r.patientId, channel: 'staff'});
    if (!check.ok) continue;
    out.push({requestId: r.id, patientId: r.patientId, name: patients.get(r.patientId)?.name ?? null, type: r.type, typeLabel: type.label, preferredTime: r.preferredTime, status: r.status,
      since: r.waitlistSince ?? r.createdAt ?? null, fit: type.duration === gap ? 'genau' : 'passt', roomId: check.roomId ?? null, assistantId: check.assistantId ?? null});
  }
  return out.sort((x, y) => (x.status === 'waitlist' ? 0 : 1) - (y.status === 'waitlist' ? 0 : 1) || (x.fit === 'genau' ? 0 : 1) - (y.fit === 'genau' ? 0 : 1) || String(x.since).localeCompare(String(y.since)));
}

// ---------------------------------------------------------------- Serienvorschlag

export const SERIES_LIMITS = Object.freeze({minCount: 2, maxCount: 10, minInterval: 1, maxInterval: 60});
const isOpenPracticeDay = (state, date) => {
  const weekdays = Array.isArray(state.settings?.workingWeekdays) ? state.settings.workingWeekdays : [1, 2, 3, 4, 5];
  return weekdays.includes(parseIsoDate(date).weekday) && !closedDayAt(state, date);
};

// Vorschlag je Termin; Abstand und Anzahl sind ärztliche Vorgaben (keine Systemempfehlung).
export function seriesProposal(state, {patientId = null, typeId, firstDate, start, count, intervalDays, roomId = null} = {}) {
  if (!parseIsoDate(firstDate) || minutesOf(start) === null) throw new RangeError('firstDate und start erforderlich');
  if (!Number.isInteger(count) || count < SERIES_LIMITS.minCount || count > SERIES_LIMITS.maxCount) throw new RangeError('count 2 bis 10');
  if (!Number.isInteger(intervalDays) || intervalDays < SERIES_LIMITS.minInterval || intervalDays > SERIES_LIMITS.maxInterval) throw new RangeError('intervalDays 1 bis 60');
  const range = state.settings?.calendarRange;
  const items = [];
  const used = [];
  for (let index = 0; index < count; index++) {
    let date = addDays(firstDate, index * intervalDays);
    let guard = 0;
    while (!isOpenPracticeDay(state, date) && guard++ < 14) date = addDays(date, 1);
    if (used.includes(date)) date = addDays(date, 1);
    while (!isOpenPracticeDay(state, date) && guard++ < 28) date = addDays(date, 1);
    used.push(date);
    const outOfRange = range && (date < range.from || date > range.to);
    const check = outOfRange ? {ok: false, reasons: [{code: 'DATE_OUT_OF_RANGE', text: 'außerhalb des Kalenderzeitraums'}]}
      : checkSlot(state, {date, start, typeId, patientId, roomId, channel: 'staff', preferRoomId: roomId});
    let alternative = null;
    if (!check.ok && !outOfRange) {
      const [slot] = availableSlots(state, {typeId, patientId, from: date, to: addDays(date, 4), limit: 1, channel: 'staff'});
      alternative = slot ? {date: slot.date, start: slot.start, roomId: slot.roomId, assistantId: slot.assistantId} : null;
    }
    items.push({index: index + 1, date, start, ok: check.ok, reasons: (check.reasons ?? []).map(r => ({code: r.code, text: r.text})), roomId: check.roomId ?? roomId ?? null, assistantId: check.assistantId ?? null, alternative});
  }
  return items;
}
