import {randomUUID} from 'node:crypto';
import {createDemoSeed, createSeed, DEMO_SCENARIO_KEYS, DICTATIONS, LATERALITIES, MISSING_TEXT, parseIsoDate, PREFERRED_TIMES, SECTION_DEFS, simulationSections, toClock, WORKING_WEEKDAYS} from './seed.mjs';
import {AiError, canonicalDictation, canonicalRequest, validateDictationStructure, validateDraft, validateFindings} from './ai.mjs';
import {detectCorrection, DICTATION_SECTION_KEYS, dictatedServiceDetails, finalizeStatements, isNegated, isUncertain, mapDictatedFinding, mapDictatedService, mapDictatedServices, SECTION_TARGETS, serviceStatus, statementWording, structureTranscript, targetFor, diagnosisLabel} from './dictation.mjs';
import {applyPhoneAction, PHONE_ACTIONS} from './phone.mjs';
import {applyHandoverAction, HANDOVER_ACTIONS, handoverIsStale} from './handover.mjs';
import {checkSlot, nowOf} from './scheduling.mjs';
import * as VP from './visit-points.mjs';
import {applyFollowUpAction, appointmentByToken, clientTokenOf, FOLLOWUP_ACTIONS, followUpDerived, followUpTaskGuard, onAppointmentCancelled, onAppointmentMoved, rememberToken} from './followup.mjs';
import {findCode as findIcd} from './catalogs/icd10gm.mjs';
import {applyRegistrationAction, catalogForRoute, contactRoute, onArrival, REGISTRATION_ACTIONS} from './registration.mjs';
import {applyPrescriptionAction, PRESCRIPTION_ACTIONS} from './prescriptions.mjs';
import {accessOf, applyPatientAction, applyPortalAction, intakeSummaryTarget, prepSampleTarget, onIdentityVerified, onPracticeBooked, onPracticeCancelled, onPracticeMoved, PATIENT_ACTIONS, PORTAL_ACTIONS, PORTAL_ACTOR, pruneDrafts} from './portal-actions.mjs';
import {patientStatus} from './portal.mjs';
import {draftLetter, ICD_CATALOG, ICD_VERSION, LETTER_KEYS, LETTER_SECTIONS, CONFIRMABLE_STATUSES, availableSourceIds, encounterSources, letterDiagnosisText, suggestDiagnoses} from './clinical.mjs';
import {applyPracticeAction, createPatientRecord, recordPhoneNote, intervalText, parseFollowUpInterval, PRACTICE_ACTIONS, PRACTICE_LISTS, proposalWindow, TASK_KINDS, TASK_PRIORITIES} from './practice.mjs';
import {applyCertificateAction, CERTIFICATE_ACTIONS} from './certificates.mjs';
import {caveLine, longTermDiagnoses} from './alerts.mjs';
import {visitStates, waitingRoom, waitlistCandidates} from './visit-state.mjs';
import {recallList} from './recall.mjs';
import {dayCloseChecklist, dayCloseItemsOf, openAndNotices} from './day-close.mjs';
import {demoClockInfo, demoStamp, effectiveDueDate, practiceSettings, R13_ORIGIN, startPassed, taskAppointmentOf} from './practice-common.mjs';
import * as PD from './practice-derived.mjs';
import {seedAtClock} from './seed-r13.mjs';
import {followUpTaskTitle} from './followup.mjs';
import {caseServices, catalogForInsurance, checkBilling, documentedServices, findBillingCode, GOAE_FACTOR_MAX, GOAE_FACTOR_MIN, suggestServices, TIER_KEYS} from './billing.mjs';

export class DomainError extends Error {
  constructor(message, status = 400, code = 'INVALID_ACTION', details) {
    super(message);
    Object.assign(this, {status, code, details});
  }
}

export const DRAFT_MODES = Object.freeze(['simulation', 'claude']);
const MAX_EVENTS = 500;
const VISIT_FLOW = ['booked', 'arrived', 'preparing', 'ready', 'in_consultation', 'aftercare', 'completed'];
const DRAFT_PAYLOAD_KEYS = ['appointmentId', 'mode', 'regenerate'];
const REQUEST_PAYLOAD_KEYS = ['requestId', 'preferredTime', 'missing', 'clarification'];
const MAX_MISSING_ITEMS = 10;
const MAX_MISSING_LENGTH = 120;
const MAX_CLARIFICATION_LENGTH = 2000;
const MAX_DIAGNOSES = 20;
const MAX_BILLING_ITEMS = 40;
const FEEDBACK_KINDS = ['unklar', 'fehlt', 'unnoetig', 'sonstiges'];
const LIST_DEFAULTS = ['diagnoses', 'rejectedFindings', 'billing', 'letters', 'feedback', 'serviceCorrections', 'serviceFindings', 'dictations', 'phoneCalls', 'handovers', 'followUps', 'intakes', 'uploads', 'cardReads', 'prescriptions', 'outputs', ...PRACTICE_LISTS];
const DICTATION_MODES = ['local-rules', 'claude'];
const DICTATION_DECISIONS = ['übernommen', 'abgelehnt', 'geändert'];
const MAX_DICTATION_DECISIONS = 100;
const MAX_DICTATED_TEXT = 1000;
const CORRECTION_VERDICTS = ['nicht erbracht', 'bestätigt'];
const TASK_OUTCOMES = ['erreicht', 'nicht erreicht', 'termin vereinbart', 'erledigt ohne kontakt'];
const TASK_PAYLOAD_KEYS = ['patientId', 'appointmentId', 'title', 'assigneeId', 'dueTime', 'dueDate', 'kind', 'priority', 'callbackPhone', 'callerName'];
const taskPhone = value => {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !/^[0-9 +/()-]{3,30}$/.test(value.trim()) || value.replace(/\D/g, '').length < 3) fail('callbackPhone: 3 bis 30 Zeichen, nur Ziffern, Leerzeichen und + / - ( )', 400, 'INVALID_PAYLOAD');
  return value.trim();
};
const CANCEL_REASONS = ['patient', 'praxis', 'nicht-erschienen', 'sonstiges'];
const MAX_REMARK_LENGTH = 200;
// R11 Schwester (M11-1): Entscheidungen der ärztlichen Sichtung und Kennung der Aufgaben (Sichtung bzw. Folgeaufgabe der Schwester).
export const SIGHTING_DECISIONS = Object.freeze({heute_einbestellen: 'Heute einbestellen', termin_bleibt: 'Termin bleibt', rueckruf: 'Rückruf durch Praxis'});
const MAX_SIGHTING_NOTE = 200;
const SIGHT_PREFIX = 'sichtung:';
const SIGHT_FOLLOW = 'sichtungFolge';
// R11 Schwester (M11-8): Fristen auf das Praxisraster (halbe Stunden), spätestens Sprechstundenende.
const minutesOfClock = value => (typeof value === 'string' && /^\d{2}:\d{2}$/.test(value) ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5)) : null);
const clockOfMinutes = total => `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
const gridUp = minutes => Math.ceil(minutes / 30) * 30;
const gridNear = minutes => Math.round(minutes / 30) * 30;
const nowClock = (s, at) => clockOfMinutes(nowOf(s, at).minutes);
const nextWorkingDay = date => { const d = new Date(`${date}T12:00:00Z`); do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() === 0 || d.getUTCDay() === 6); return d.toISOString().slice(0, 10); };
function alignPortalDueTimes(s, before) {
  const end = minutesOfClock(s.settings?.dayEnd) ?? 17 * 60;
  for (const t of s.tasks ?? []) {
    if (before.has(t.id) || t.source !== 'portal' || t.priority === 'dringlich' || !t.dueTime || t.dueDate) continue;
    const m = minutesOfClock(t.dueTime);
    if (m === null) continue;
    t.dueTime = clockOfMinutes(Math.min(gridNear(m), end));
  }
}

const fail = (message, status, code, details) => { throw new DomainError(message, status, code, details); };
const only = (p, keys, label) => {
  if (Object.keys(p).some(key => !keys.includes(key))) fail(`${label} akzeptiert nur ${keys.join(', ')}.`, 400, 'INVALID_PAYLOAD');
};
const find = (list, id, label) => list.find(item => item.id === id) || fail(`${label} nicht gefunden`, 404, 'NOT_FOUND');
const text = (value, label, max = 10000) => (typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : fail(`${label} fehlt oder ist zu lang`));
const time = value => {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) fail('Ungültige Uhrzeit');
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
};
const now = () => new Date().toISOString();
const id = prefix => `${prefix}-${randomUUID()}`;
const fromAi = run => {
  try { return run(); } catch (error) {
    if (error instanceof AiError) throw new DomainError(error.message, error.status, error.code);
    throw error;
  }
};

// Ein Brief ist veraltet, wenn das freigegebene Dokument sich seit seiner Erstellung (basedOn) geändert hat oder der Wortlaut
// seines Diagnoseabschnitts nicht mehr stimmt. R13 Schleife 2 (RA2-3): Eine neue Diagnosen-Fassung mit gleichem Wortlaut (z. B. erneute
// Bestätigung) macht den Brief nicht ungültig; ältere Briefe ohne basedOn.diagnosesText vergleichen wie bisher die Fassung.
const diagnosesTextOf = (state, appointment) => letterDiagnosisText((state.diagnoses ?? []).filter(d => d.appointmentId === appointment.id), appointment);
export function letterStaleReason(state, letter) {
  const appointment = state.appointments.find(a => a.id === letter.appointmentId);
  const document = state.documents.find(d => d.appointmentId === letter.appointmentId);
  if (!appointment || !document || document.status !== 'approved') return {code: 'dokumentation_nicht_freigegeben', text: 'Die Dokumentation ist nicht (mehr) freigegeben – erst freigeben, dann den Brief neu ableiten.'};
  if (document.version !== letter.basedOn?.documentVersion) return {code: 'dokumentation_geaendert', text: 'Die Dokumentation wurde seit dem Briefentwurf geändert – Brief neu ableiten.'};
  if ((appointment.diagnosesVersion ?? 0) === letter.basedOn?.diagnosesVersion) return null;
  if (typeof letter.basedOn?.diagnosesText === 'string' && letter.basedOn.diagnosesText === diagnosesTextOf(state, appointment)) return null;
  return {code: 'diagnosen_geaendert', text: 'Die Diagnosen (z. B. Kodierung) wurden geändert; der Diagnoseabschnitt des Briefs stimmt nicht mehr – Brief neu ableiten.'};
}
export const letterIsStale = (state, letter) => letterStaleReason(state, letter) !== null;
const letterBasis = (state, document, appointment) => ({documentVersion: document.version, diagnosesVersion: appointment?.diagnosesVersion ?? 0, ...(appointment ? {diagnosesText: diagnosesTextOf(state, appointment)} : {})});

// Abgeleitete Felder für GET /api/state (nicht gespeichert): `stale` je Brief und Übergabe, je Folgetermin-Auftrag
// `appointment` und `stale`.
export function withDerived(state) {
  for (const key of LIST_DEFAULTS) if (!Array.isArray(state[key])) state[key] = [];
  state.letters = state.letters.map(letter => {
    const reason = letterStaleReason(state, letter);
    const omitted = (letter.sections ?? []).flatMap(x => x.omitted ?? []);
    return {...letter, stale: reason !== null, staleReason: reason, ...(omitted.length ? {hints: omitted.map(text => ({kind: 'befund_fehlt', text: `Nicht in den Brief übernommen (Befund fehlt): ${text}`}))} : {})};
  });
  state.handovers = state.handovers.map(handover => ({...handover, stale: handoverIsStale(state, handover)}));
  state.followUps = state.followUps.map(followUp => followUpDerived(state, followUp));
  // Portal-Vorgänge: Statuswort für den Patienten; der Schlüssel-Hash verlässt den Server nie.
  state.intakes = state.intakes.map(({tokenHash, ...intake}) => ({...intake, patientStatus: patientStatus(intake)}));
  // Runde 13 (Paket S): Ableitungen der Praxisplattform – nie gespeichert, aus dem Stand berechnet (docs/API.md „Ergänzung Runde 13“).
  state.practice = practiceDerived(state);
  return state;
}

export function practiceDerived(state) {
  const settings = practiceSettings(state);
  const both = {doctor: openAndNotices(state, 'doctor'), mfa: openAndNotices(state, 'mfa')};
  const open = {doctor: both.doctor.open, mfa: both.mfa.open};
  const notices = {doctor: both.doctor.notices, mfa: both.mfa.notices};
  const cave = {};
  const longTerm = {};
  for (const patient of state.patients ?? []) {
    cave[patient.id] = caveLine(state, patient.id);
    const lt = longTermDiagnoses(state, patient.id);
    if (lt.length) longTerm[patient.id] = lt;
  }
  const dayClose = dayCloseChecklist(state);
  const caveFactsOf = {};
  for (const patient of state.patients ?? []) caveFactsOf[patient.id] = PD.caveFacts(state, patient.id);
  // R13 Schleife 2 (RM2-6): Antworten der Vorbereitung (Quelle „vorbereitung“) auch in der CAVE-Zeile, statt einer Ableitung aus der Voranamnese.
  for (const [patientId, facts] of Object.entries(caveFactsOf)) {
    const fromCheck = [['blutverduenner', facts?.bloodThinner], ['allergie', facts?.allergies]].filter(([, f]) => f?.source === 'vorbereitung');
    if (!fromCheck.length) continue;
    const kinds = new Set(fromCheck.map(([k]) => k));
    const items = (cave[patientId] ?? []).filter(x => x.alertId || !kinds.has(x.kind));
    for (const [kind, f] of fromCheck) items.push({label: f.label, tone: f.state === 'ja' ? 'warn' : f.state === 'nein' ? 'no' : 'open', detail: f.conflict ?? null, origin: f.origin, kind, confirmed: false});
    cave[patientId] = items.sort((a, b) => ['blutverduenner', 'allergie', 'implantat', 'weitere'].indexOf(a.kind) - ['blutverduenner', 'allergie', 'implantat', 'weitere'].indexOf(b.kind));
  }
  const visits = visitStates(state);
  const payer = PD.payerByPatient(state);
  for (const v of Object.values(visits)) {
    const a = state.appointments.find(x => x.id === v.appointmentId);
    if (!a) continue;
    v.payer = PD.payerOfAppointment(state, a);
    // R13 Schleife 2 (RM2-6): Vorbereitungsstand je Besuch (Punkte aus Voranamnese und Checkliste der Terminart).
    if (a.date === state.settings.demoDate) {
      let pts = null;
      try { pts = VP.visitPointsFor(state, a.id); } catch { pts = null; }
      if (pts) v.prep = {total: pts.total, open: pts.open, blocking: pts.blocking, flagged: pts.flagged, done: pts.total - pts.open, lastAt: pts.lastAt, lastBy: pts.lastBy,
        lastByName: (state.users ?? []).find(u => u.id === pts.lastBy)?.name?.split(' · ')[0] ?? null};
    }
    // R13 Schleife 2 (RM2-3): Folgeaktion zur Antwort von Dr. Demo.
    if (v.answer) { const q = (state.questions ?? []).find(x => x.id === v.answer.questionId); const followUp = q ? PD.answerFollowUp(state, q) : null; if (followUp) v.answer.followUp = followUp; }
  }
  // R13 Schleife 2 (RA2-3): Kodevorschläge für Besuche in Sprechstunde bzw. Nachbereitung (Katalogtreffer, ärztlich zu bestätigen).
  const codeSuggestions = {};
  for (const a of state.appointments.filter(x => ['in_consultation', 'aftercare'].includes(x.status))) {
    const patient = (state.patients ?? []).find(p => p.id === a.patientId);
    let list = [];
    try { list = suggestDiagnoses(patient, a); } catch { list = []; }
    const coded = list.filter(x => x.code).map(x => ({findingId: x.findingId, text: x.text, status: x.status, side: x.side, code: x.code, title: x.title, origin: x.origin ?? 'akte'}));
    if (coded.length) codeSuggestions[a.id] = coded;
  }
  // R13 Schleife 1 (RA1-11, RJ1-02): ein Zähler-Aggregat je Rolle für Schiene, Heute, Aufgaben, Eingang und Tagesabschluss.
  const detail = {};
  for (const role of ['doctor', 'mfa']) {
    const mine = open[role];
    const roleTasks = (state.tasks ?? []).filter(t => t.status !== 'done' && (state.users ?? []).find(u => u.id === t.assigneeId)?.role === role);
    const today = state.settings.demoDate;
    const post = role === 'doctor' ? (state.mail ?? []).filter(m => m.patientId && !m.acknowledged).length : (state.mail ?? []).filter(m => !m.patientId).length;
    // Integration Schleife 1 (RJ1-02): Eingang „für mich“ zählt genau die Einträge der Eingangsliste – Anfragen auch nach „Ausstellen“,
    // solange die Verordnung beim Arzt liegt; Rückfragen werden in Heute bzw. Akte beantwortet und zählen nur als eigene Zahl.
    const anfragen = mine.filter(x => x.kind === 'anfrage' || (role === 'doctor' && x.kind === 'verordnung')).length;
    const sichtungen = role === 'doctor' ? mine.filter(x => x.kind === 'sichtung').length : 0;
    const rueckfragen = (state.questions ?? []).filter(q => q.status === 'offen' && q.to === role).length;
    // R13 Schleife 2 (RA2-5): Zähler = Zeilen (open enthält keine Hinweise mehr); persons = verschiedene Personen.
    detail[role] = {open: mine.length, info: notices[role].length, persons: new Set(mine.map(x => x.patientId ?? x.name ?? x.ref)).size, tasks: roleTasks.length, tasksDue: roleTasks.filter(t => effectiveDueDate(state, t, today) <= today).length,
      inbox: {total: post + anfragen + sichtungen, post, anfragen, sichtungen, rueckfragen},
      dayClose: dayCloseItemsOf(dayClose, role).filter(i => !i.deferred?.[role]).length, fromEarlierDays: mine.filter(x => x.fromEarlierDay).length};
  }
  return {origin: R13_ORIGIN, settings, now: demoClockInfo(state), visits, waitingRoom: waitingRoom(state), cave, caveFacts: caveFactsOf, longTerm, recall: recallList(state), dayClose,
    open: {...open, notices, counts: {doctor: detail.doctor.open, mfa: detail.mfa.open, detail}}, codeSuggestions,
    prescriptionContext: PD.prescriptionContext(state), answers: PD.answersByPatient(state),
    resolvedRules: PD.resolvedRules(state), questionContext: PD.questionContext(state), requestContext: PD.requestContext(state), surgeryPlans: PD.surgeryPlanList(state),
    payer, accidentDeadlines: PD.accidentDeadlines(state), accidentHint: PD.accidentHints(state), procedureContext: PD.procedureContext(state),
    blockedAppointments: PD.blockedAppointments(state), closedDays: PD.closedDayList(state), phoneNotes: PD.phoneNotesByPatient(state), log: PD.practiceLog(state), rules: PD.practiceRules(state)};
}

function letterRevision(l, actorId, at) {
  return {
    version: l.version,
    sections: structuredClone(l.sections),
    status: l.status,
    basedOn: {...l.basedOn},
    ...(l.approvedBy ? {approvedBy: l.approvedBy, approvedAt: l.approvedAt} : {}),
    actorId,
    at
  };
}

// Vorprüfung für enterDemo/leaveDemo. Der Wechsel selbst erfolgt im Store (zwei Dateien), läuft
// aber über dieselbe Warteschlange und dieselbe Versionsprüfung wie jede andere Aktion.
export function prepareWorkspaceSwitch(state, userId, action) {
  const {type, payload: p} = precheck(state, action);
  find(state.users, userId, 'Benutzer');
  const workspace = state.settings.workspace ?? 'praxis';
  if (type === 'enterDemo') {
    only(p, ['scenario'], 'enterDemo');
    if (!DEMO_SCENARIO_KEYS.includes(p.scenario)) fail(`Szenario muss einer der Schlüssel ${DEMO_SCENARIO_KEYS.join(', ')} sein`, 400, 'INVALID_SCENARIO');
    return {type, scenario: p.scenario, from: workspace};
  }
  if (type === 'leaveDemo') {
    only(p, [], 'leaveDemo');
    if (workspace !== 'demo') fail('Es ist kein Demo-Arbeitsbereich aktiv.', 409, 'NOT_IN_DEMO');
    return {type, from: workspace};
  }
  return fail('Unbekannte Aktion');
}

function precheck(state, action) {
  if (!action || typeof action !== 'object' || Array.isArray(action)) fail('Ungültige Eingabe');
  const {type, payload = {}, expectedVersion} = action;
  if (expectedVersion !== state.version) fail('Der Stand wurde zwischenzeitlich geändert. Bitte aktualisieren.', 409, 'VERSION_CONFLICT');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('Ungültige Eingabe');
  return {type, payload};
}

// R13 Schleife 1 (RA1-6): Diagnostische Leistung (Sonographie, Röntgen, MRT, CT, Labor) mit Prüfhinweis „ohne dokumentiertes Ergebnis“,
// zu der im selben Diktat kein Befundsatz übernommen wird: Leistung ohne Befund (Stufe C, nie „belegt“). KI-Festlegung R13.
const DIAGNOSTIC_KIND = /sono|roentgen|röntgen|rontgen|mrt|ct|labor/i;
function resultMissingOf(d, entry, applied) {
  if (!(d.statement?.flags ?? []).includes('ergebnis-fehlt') || d.changed) return false;
  if (!DIAGNOSTIC_KIND.test(String(entry.kind ?? entry.segment ?? d.wording))) return false;
  // Befundsatz direkt danach (z. B. „Röntgen … angefertigt. Gelenkspalt medial verschmälert.“) gilt als Ergebnis.
  const next = applied[applied.indexOf(d) + 1];
  return !(next && next.section === 'befund');
}

// R13 Schleife 1 (RM1-1): phoneNote an bookAppointment/updateAppointment – nur {topic, text}.
function phoneNoteOf(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !['topic', 'text'].includes(k))) fail('phoneNote nur mit topic und text', 400, 'INVALID_PAYLOAD');
  return {topic: value.topic, text: value.text};
}

function requireDoctor(user) {
  if (user.role !== 'doctor') fail('Nur die Arztrolle darf diese Aktion ausführen.', 403, 'FORBIDDEN');
}

// Kalendertag nur als JJJJ-MM-TT und ausschließlich über UTC geprüft: kein Zeitzonenversatz.
// Buchbar sind Praxistage (settings.workingWeekdays) innerhalb von settings.calendarRange.
function validateDate(s, value) {
  const parsed = parseIsoDate(value);
  if (!parsed) fail('Ungültiges Datum, erwartet JJJJ-MM-TT', 400, 'INVALID_DATE');
  const weekdays = Array.isArray(s.settings.workingWeekdays) ? s.settings.workingWeekdays : WORKING_WEEKDAYS;
  if (!weekdays.includes(parsed.weekday)) fail('An diesem Tag ist keine Sprechstunde (Praxistage Montag bis Freitag)', 400, 'NOT_WORKING_DAY');
  const range = s.settings.calendarRange;
  if (range && (value < range.from || value > range.to)) fail(`Datum liegt außerhalb des Kalenderzeitraums ${range.from} bis ${range.to}`, 400, 'DATE_OUT_OF_RANGE');
}

// Serverprüfung eines Termins über die gemeinsame Terminlogik (src/scheduling.mjs). Kanal 'staff' (Kalender):
// ohne Vorlauf, Puffer und Horizont; Sperrzeiten gelten. Andere Kanäle (followup) übergeben `channel`.
function validateAppointment(s, a, ignoreId, {channel = 'staff', now: current} = {}) {
  find(s.patients, a.patientId, 'Fall');
  validateDate(s, a.date);
  find(s.settings.appointmentTypes, a.type, 'Terminart');
  time(a.start);
  const check = checkSlot(s, {date: a.date, start: a.start, typeId: a.type, patientId: a.patientId, roomId: a.roomId, assistantId: a.assistantId, doctorId: 'doctor', ignoreId, channel, now: current});
  const first = code => check.reasons.find(r => r.code === code);
  if (first('TIME_CONFLICT')) fail('Termin liegt außerhalb der Arbeitszeit oder in der Pause', 409, 'TIME_CONFLICT');
  if (!s.users.some(u => u.id === a.assistantId && u.role === 'mfa')) fail('Schwester (MFA) auswählen');
  find(s.resources.rooms, a.roomId, 'Raum');
  const lead = first('LEAD_TIME');
  if (lead) fail(`Vorlauf unterschritten: frühestens ${lead.hours} Stunden im Voraus`, 409, 'LEAD_TIME');
  const horizon = first('HORIZON');
  if (horizon) fail(`Buchungshorizont überschritten (höchstens ${horizon.days} Tage)`, 409, 'HORIZON');
  const blocked = first('BLOCKED_TIME');
  if (blocked) fail(blocked.blocked.closed ? `${blocked.blocked.reason}. Bitte wählen Sie einen anderen Tag.` : `Sperrzeit ${blocked.blocked.start}–${blocked.blocked.end}: ${blocked.blocked.reason}`, 409, 'BLOCKED_TIME');
  a.doctorId = 'doctor';
  a.end = check.end;
  const conflict = check.reasons.find(r => r.code === 'RESOURCE_CONFLICT');
  if (conflict) fail(conflict.with ? `Termin kollidiert mit ${conflict.with.start}–${conflict.with.end}` : `Termin kollidiert: ${conflict.text}`, 409, 'RESOURCE_CONFLICT');
}

// Invariante: Ein abgeschlossener Besuch hat eine gültige Freigabe und keine offene Aufgabe.
// Wird das nachträglich verletzt (ärztliche Nachbearbeitung, neue oder wiedereröffnete Aufgabe),
// geht der Besuch sichtbar in die Nachsorge zurück und der Vorgang wird am Termin festgehalten.
function reopenCompletedVisit(s, appointmentId, actorId, at, reason) {
  const a = s.appointments.find(x => x.id === appointmentId);
  if (!a || a.status !== 'completed') return false;
  a.status = 'aftercare';
  a.reopenings = [...(a.reopenings ?? []), {at, actorId, reason}];
  return true;
}

// Vollständige Momentaufnahme einer Dokumentversion, bevor sie ersetzt wird.
function revision(d, actorId, at) {
  return {
    version: d.version,
    sections: structuredClone(d.sections),
    status: d.status,
    draftMode: d.draftMode,
    ...(d.provenance ? {provenance: structuredClone(d.provenance)} : {}),
    ...(d.approvedBy ? {approvedBy: d.approvedBy, approvedAt: d.approvedAt} : {}),
    actorId,
    at
  };
}

// Gemeinsame Prüfung für generateDraft: Rolle, Eingabe, Termin und Schutz bestehender Dokumente.
function draftTarget(s, user, p) {
  requireDoctor(user);
  if (Object.keys(p).some(key => !DRAFT_PAYLOAD_KEYS.includes(key))) fail('generateDraft akzeptiert nur appointmentId, mode und regenerate. Entwurfsinhalte können nicht vom Client geliefert werden.', 400, 'INVALID_PAYLOAD');
  const mode = p.mode ?? 'simulation';
  if (!DRAFT_MODES.includes(mode)) fail('Unbekannter Entwurfsmodus', 400, 'INVALID_MODE');
  if (p.regenerate !== undefined && typeof p.regenerate !== 'boolean') fail('regenerate muss true oder false sein', 400, 'INVALID_PAYLOAD');
  const appointment = find(s.appointments, p.appointmentId, 'Termin');
  if (appointment.status === 'cancelled') fail('Termin ist abgesagt', 409, 'APPOINTMENT_CANCELLED');
  const patient = find(s.patients, appointment.patientId, 'Fall');
  const existing = s.documents.find(d => d.appointmentId === appointment.id);
  if (existing && p.regenerate !== true) return {mode, appointment, patient, existing, unchanged: true};
  if (existing?.humanEdited) fail('Ärztlich bearbeitete Dokumentation wird nie automatisch überschrieben.', 409, 'HUMAN_EDITED');
  if (existing?.status === 'approved') fail('Freigegebene Dokumentation kann nicht neu erzeugt werden.', 409, 'DOCUMENT_APPROVED');
  // Eintreffende Notizen: Der Simulationsentwurf nutzt nur vorliegende Quellen; der Modellaufruf überträgt
  // stets alle kanonischen Quellen und wird deshalb erst nach Eingang aller Notizen zugelassen.
  // Seed v7: Quellen früherer Kontakte (appointmentId) zählen nicht zum aktuellen Termin (encounterSources).
  const availableIds = availableSourceIds(patient, appointment);
  const pending = encounterSources(patient, appointment).filter(source => !availableIds.includes(source.id)).length;
  if (mode === 'claude' && pending > 0) fail(`${pending} Notiz(en) sind noch nicht eingetroffen. Der Modellaufruf überträgt alle kanonischen Quellen und ist erst danach möglich.`, 409, 'SOURCES_PENDING');
  if (mode === 'claude') demoAiFault(s);
  const availablePatient = {...patient, sources: patient.sources.filter(source => availableIds.includes(source.id))};
  return {mode, appointment, patient, availablePatient, existing, unchanged: false};
}

// Demo-Option „KI-Ausfall simulieren“: Modellaufrufe schlagen wie bei fehlender CLI fehl; alles Lokale läuft weiter.
function demoAiFault(s) {
  if (s.settings.workspace === 'demo' && s.settings.demo?.options?.aiFault === true) fail('KI-Ausfall simuliert (Demo-Option). Die Katalogsuche und die regelbasierten Vorschläge arbeiten weiter; Simulationsmodus verfügbar.', 503, 'AI_UNAVAILABLE');
}

// Gemeinsame Prüfung für findServices (Leistungsaussagen aus den kanonischen Notizen).
function findingsTarget(s, user, p) {
  requireDoctor(user);
  only(p, ['appointmentId', 'mode', 'regenerate'], 'findServices');
  const mode = p.mode ?? 'simulation';
  if (!DRAFT_MODES.includes(mode)) fail('Unbekannter Modus', 400, 'INVALID_MODE');
  if (p.regenerate !== undefined && typeof p.regenerate !== 'boolean') fail('regenerate muss true oder false sein', 400, 'INVALID_PAYLOAD');
  const appointment = find(s.appointments, p.appointmentId, 'Termin');
  if (appointment.status === 'cancelled') fail('Termin ist abgesagt', 409, 'APPOINTMENT_CANCELLED');
  const patient = find(s.patients, appointment.patientId, 'Fall');
  const existing = (s.serviceFindings ?? []).find(f => f.appointmentId === appointment.id);
  if (existing && p.regenerate !== true) return {mode, appointment, patient, existing, unchanged: true};
  const availableIds = availableSourceIds(patient, appointment);
  const pending = encounterSources(patient, appointment).filter(source => !availableIds.includes(source.id)).length;
  if (mode === 'claude' && pending > 0) fail(`${pending} Notiz(en) sind noch nicht eingetroffen. Der Modellaufruf überträgt alle kanonischen Quellen und ist erst danach möglich.`, 409, 'SOURCES_PENDING');
  if (mode === 'claude') demoAiFault(s);
  return {mode, appointment, patient, availableIds, existing, unchanged: false};
}

export function prepareFindings(state, userId, action) {
  const {payload} = precheck(state, action);
  const target = findingsTarget(state, find(state.users, userId, 'Benutzer'), payload);
  if (target.unchanged) return null;
  fromAi(() => canonicalRequest(target.patient, target.appointment.id));
  return {patient: structuredClone(target.patient), appointmentId: target.appointment.id};
}

// Vorprüfung für den Claude-Modus, bevor der externe Aufruf startet. Gibt null zurück, wenn ein
// bestehendes Dokument unverändert bleibt (kein Aufruf nötig), sonst den zu übermittelnden Fall.
export function prepareDraft(state, userId, action) {
  const {payload} = precheck(state, action);
  const target = draftTarget(state, find(state.users, userId, 'Benutzer'), payload);
  if (target.unchanged) return null;
  fromAi(() => canonicalRequest(target.patient, target.appointment.id));
  return {patient: structuredClone(target.patient), appointmentId: target.appointment.id};
}

// ---------------------------------------------------------------- Diktat
// Gemeinsame Prüfung für structureDictation (Rolle, Eingabe, Diktat, Termin).
function dictationTarget(s, user, p) {
  requireDoctor(user);
  only(p, ['dictationRecordId', 'mode', 'regenerate'], 'structureDictation');
  const mode = p.mode ?? 'local-rules';
  if (!DICTATION_MODES.includes(mode)) fail('Unbekannter Modus', 400, 'INVALID_MODE');
  if (p.regenerate !== undefined && typeof p.regenerate !== 'boolean') fail('regenerate muss true oder false sein', 400, 'INVALID_PAYLOAD');
  const record = find(s.dictations ?? [], p.dictationRecordId, 'Diktat');
  if (record.status === 'verworfen') fail('Das Diktat wurde verworfen.', 409, 'DICTATION_DISCARDED');
  if ((record.decisions ?? []).some(d => d.decision !== 'abgelehnt')) fail('Aus diesem Diktat wurden bereits Aussagen übernommen; eine neue Strukturierung ist nicht mehr möglich.', 409, 'ALREADY_APPLIED');
  const appointment = find(s.appointments, record.appointmentId, 'Termin');
  if (appointment.status === 'cancelled') fail('Termin ist abgesagt', 409, 'APPOINTMENT_CANCELLED');
  if (record.mode === mode && p.regenerate !== true) return {mode, record, appointment, unchanged: true};
  if (mode === 'claude') demoAiFault(s);
  return {mode, record, appointment, unchanged: false};
}

export function prepareDictation(state, userId, action) {
  const {payload} = precheck(state, action);
  const target = dictationTarget(state, find(state.users, userId, 'Benutzer'), payload);
  if (target.unchanged || target.mode !== 'claude') return null;
  const request = fromAi(() => canonicalDictation(target.record));
  return {record: {dictationId: request.dictationId, patientId: target.record.patientId, transcript: request.transcript}};
}

// Aus geprüften Modellaussagen dieselbe Struktur wie bei der lokalen Strukturierung (Zitat, Position, Prüfliste).
function structureFromModel(transcript, items) {
  return finalizeStatements(transcript, items.map(item => {
    const start = transcript.indexOf(item.quote);
    const flags = [];
    if (item.negated) flags.push('verneinung');
    if (item.uncertain) flags.push('unsicher');
    // Lokale Gegenprobe: abweichende Verneinung/Unsicherheit wird markiert, nicht still übernommen.
    if (item.negated !== isNegated(item.quote) || item.uncertain !== isUncertain(item.quote)) flags.push('modell-abweichung');
    // Leistungsstatus des Modells gegen die lokale Regel: Abweichung wird markiert und als Prüfpunkt geführt.
    const localStatus = item.section === 'leistung' ? serviceStatus(item.quote) : null;
    if (item.status && localStatus && localStatus !== item.status && !flags.includes('modell-abweichung')) flags.push('modell-abweichung');
    // Selbstkorrektur im Zitat wird wie lokal erkannt (zurückgenommener Teil, korrigierter Wortlaut).
    const correction = detectCorrection(item.quote, start);
    if (correction) flags.push('selbstkorrektur');
    return {
      section: item.section, text: item.quote, span: [start, start + item.quote.length], side: item.side, negated: item.negated, uncertain: item.uncertain,
      ...(item.status ? {status: item.status} : {}), ...(correction ? {corrected: {from: correction.from, span: correction.span}, clean: correction.clean} : {}), flags
    };
  }));
}

const dictationRevision = (record, actorId, at) => ({version: record.version, mode: record.mode, provenance: structuredClone(record.provenance), structured: structuredClone(record.structured), actorId, at});

// Dokument des Termins für die Übernahme: bestehendes als neue Entwurfsfassung (Freigabe zurückgenommen) oder neu.
function documentForDictation(s, appointment, userId, at, provenance) {
  const existing = s.documents.find(d => d.appointmentId === appointment.id);
  if (existing) {
    existing.history.push(revision(existing, userId, at));
    existing.version++;
    existing.status = 'draft';
    existing.humanEdited = true;
    delete existing.approvedBy;
    delete existing.approvedAt;
    existing.updatedAt = at;
    return existing;
  }
  const d = {
    id: id('doc'), patientId: appointment.patientId, appointmentId: appointment.id, status: 'draft', draftMode: 'dictation', provenance,
    sections: SECTION_DEFS.map(({key, title}) => ({key, title, text: MISSING_TEXT, sourceIds: []})), version: 1, humanEdited: true, createdAt: at, updatedAt: at, history: []
  };
  s.documents.push(d);
  return d;
}

// `internal.trustedDraft` wird ausschließlich vom Store nach einem Anbieteraufruf gesetzt.
// Die HTTP-Schicht reicht nur {type,payload,expectedVersion} durch; Client-Felder erreichen
// diesen Parameter nie. Auch ein vertrauenswürdiger Entwurf wird hier erneut geprüft.
function makeCtx(user, userId, at, internal) {
  const ctx = {user, userId, at, fail, find, id, text, time, only, requireDoctor, validateAppointment, reopenCompletedVisit, internal};
  ctx.onAppointmentCancelled = (state, appointment) => onAppointmentCancelled(state, ctx, appointment);
  ctx.onAppointmentMoved = (state, appointment, before) => onAppointmentMoved(state, ctx, appointment, before);
  return ctx;
}

// ---------------------------------------------------------------- Runde 13: zusammengesetzte Aktionen
// Führen bestehende Aktionen nacheinander aus (jede mit eigener Prüfung, eigenem Ereignis, eigener Version) – atomar: scheitert ein
// Schritt, wird nichts gespeichert (der Store übernimmt nur das Endergebnis). Zum Schluss ein zusammenfassendes Ereignis.
export const COMPOSITE_ACTIONS = Object.freeze(['signOff', 'markNoShows', 'bookSeries', 'adoptFollowUpProposal']);
const MAX_NO_SHOWS = 30;
const SERIES_MAX = 10;

function step(current, userId, type, payload, internal, details) {
  try {
    return applyAction(current, userId, {type, payload, expectedVersion: current.version}, internal);
  } catch (error) {
    if (error instanceof DomainError) error.details = {...(error.details ?? {}), ...details};
    throw error;
  }
}
function finish(start, current, userId, type, message, extra = {}, patientId = null) {
  const s = structuredClone(current);
  const at = demoStamp(current);
  s.version = current.version + 1;
  s.events.unshift({id: id('event'), at, actorId: userId, type, ...(patientId ? {patientId} : {}), message, ...extra});
  if (s.events.length > MAX_EVENTS) s.events.length = MAX_EVENTS;
  return s;
}

function applyComposite(state, userId, type, p, internal) {
  const user = find(state.users, userId, 'Benutzer');
  switch (type) {
    case 'markNoShows': {
      only(p, ['appointmentIds'], 'markNoShows');
      if (!Array.isArray(p.appointmentIds) || !p.appointmentIds.length || p.appointmentIds.length > MAX_NO_SHOWS || new Set(p.appointmentIds).size !== p.appointmentIds.length) fail(`appointmentIds: 1 bis ${MAX_NO_SHOWS} verschiedene Termine`, 400, 'INVALID_PAYLOAD');
      for (const appointmentId of p.appointmentIds) {
        const a = find(state.appointments, appointmentId, 'Termin');
        if (a.status !== 'booked' || !startPassed(state, a)) { const e = new DomainError('Nur gebuchte Termine, deren Beginn vorbei ist, können als „nicht erschienen“ markiert werden.', 409, 'NOT_NO_SHOW'); e.details = {appointmentId}; throw e; }
      }
      let current = state;
      for (const appointmentId of p.appointmentIds) current = step(current, userId, 'updateAppointment', {appointmentId, status: 'cancelled', cancelReason: 'nicht-erschienen'}, internal, {appointmentId});
      const out = finish(state, current, userId, 'markNoShows', `${p.appointmentIds.length === 1 ? '1 Termin' : `${p.appointmentIds.length} Termine`} als „nicht erschienen“ markiert (Tagesabschluss).`, {appointmentIds: [...p.appointmentIds]});
      // R13 Schleife 1 (RM1-9): Vorbereitungsaufgaben der entfallenen Termine werden geschlossen statt „auf morgen“ geschoben
      // (Folgetermin-Aufträge und Rückrufe bleiben; sie gehören zum Vorgang, nicht zum Termin).
      let closedTasks = 0;
      for (const t of out.tasks ?? []) {
        // R13 Schleife 2 (RM2-4): auch Vorbereitungsaufgaben, deren Vorgang auf den Termin zeigt (intake.relatedAppointmentId).
        const apptId = t.appointmentId ?? (t.portalTask === 'prep' ? taskAppointmentOf(out, t)?.id : null);
        if (t.status === 'done' || !p.appointmentIds.includes(apptId) || t.followUpId || t.kind === 'rueckruf' || t.kind === 'followup' || t.surgeryPlanId) continue;
        Object.assign(t, {status: 'done', closedNote: 'Termin entfallen (nicht erschienen)', closedAt: out.events[0].at});
        closedTasks++;
      }
      if (closedTasks) { out.events[0].message += ` ${closedTasks === 1 ? '1 Aufgabe' : `${closedTasks} Aufgaben`} des Termins geschlossen (Termin entfallen).`; out.events[0].closedTasks = closedTasks; }
      return out;
    }
    case 'bookSeries': {
      only(p, ['patientId', 'typeId', 'items', 'label', 'requestId'], 'bookSeries');
      const patient = find(state.patients, p.patientId, 'Fall');
      find(state.settings.appointmentTypes, p.typeId, 'Terminart');
      if (!Array.isArray(p.items) || p.items.length < 2 || p.items.length > SERIES_MAX) fail(`items: 2 bis ${SERIES_MAX} Termine`, 400, 'INVALID_PAYLOAD');
      const items = p.items.map((item, index) => {
        if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).some(k => !['date', 'start', 'roomId', 'assistantId'].includes(k))) fail('Eintrag nur mit date, start, roomId, assistantId', 400, 'INVALID_PAYLOAD');
        if (index && `${item.date}` <= `${p.items[index - 1].date}`) fail('Termine aufsteigend und je Tag höchstens einer', 400, 'INVALID_PAYLOAD');
        return item;
      });
      const label = p.label === undefined ? (p.typeId === 'eswt' ? 'ESWT-Serie' : 'Terminserie') : text(p.label, 'Bezeichnung', 60);
      // R13 Schleife 1 (RM1-H1): keine Serie vor der Demo-Jetztzeit.
      const nowAt = nowOf(state);
      items.forEach((item, index) => { if (typeof item.date === 'string' && typeof item.start === 'string' && /^\d{2}:\d{2}$/.test(item.start) && (item.date < nowAt.date || (item.date === nowAt.date && time(item.start) < nowAt.minutes))) { const e = new DomainError(`Termin ${index + 1} liegt vor jetzt (${item.date} ${item.start}).`, 409, 'PAST_SLOT'); e.details = {index: index + 1}; throw e; } });
      // R13 Schleife 1 (RM1-8): ohne requestId die offene Anfrage derselben Person und Terminart übernehmen (Warteliste vor offen).
      const autoRequest = p.requestId === undefined ? (state.requests ?? []).filter(r => r.patientId === patient.id && ['waitlist', 'pending'].includes(r.status) && (r.typeId ?? r.type) === p.typeId)
        .sort((a, b) => (a.status === 'waitlist' ? 0 : 1) - (b.status === 'waitlist' ? 0 : 1))[0] ?? null : null;
      if (autoRequest) p = {...p, requestId: autoRequest.id};
      const seriesId = id('serie');
      let current = state;
      const appointmentIds = [];
      items.forEach((item, index) => {
        const pick = checkSlot(current, {date: item.date, start: item.start, typeId: p.typeId, patientId: patient.id, roomId: item.roomId ?? null, assistantId: item.assistantId ?? null, channel: 'staff'});
        const payload = {patientId: patient.id, date: item.date, start: item.start, type: p.typeId, assistantId: item.assistantId ?? pick.assistantId ?? 'mfa-1', roomId: item.roomId ?? pick.roomId ?? current.resources.rooms[0]?.id,
          ...(index === 0 && p.requestId ? {requestId: p.requestId} : {})};
        current = step(current, userId, 'bookAppointment', payload, internal, {index: index + 1});
        appointmentIds.push(current.events[0].appointmentId);
      });
      const out = finish(state, current, userId, 'bookSeries', `${label}: ${items.length} Termine gebucht.${autoRequest ? ' Offene Anfrage damit erledigt.' : ''}`, {seriesId, appointmentIds, ...(p.requestId ? {requestId: p.requestId} : {})}, patient.id);
      appointmentIds.forEach((appointmentId, index) => { const a = out.appointments.find(x => x.id === appointmentId); a.series = {id: seriesId, index: index + 1, count: items.length, label}; });
      return out;
    }
    case 'adoptFollowUpProposal': {
      requireDoctor(user);
      only(p, ['appointmentId', 'mode', 'window', 'typeId', 'reason'], 'adoptFollowUpProposal');
      const a = find(state.appointments, p.appointmentId, 'Termin');
      const proposal = a.followUpProposal;
      if (proposal?.status !== 'vorschlag') fail('Kein offener Folgetermin-Vorschlag.', 409, 'NO_PROPOSAL');
      if (p.mode !== undefined && !['delegate', 'book', 'patient-contacts'].includes(p.mode)) fail('mode muss delegate, book oder patient-contacts sein', 400, 'INVALID_PAYLOAD');
      const payload = {appointmentId: a.id, typeId: p.typeId ?? proposal.typeId, reason: p.reason ?? `Wiedervorstellung ${intervalText(proposal.interval)} (aus dem Diktat)`, window: p.window ?? proposal.window, mode: p.mode ?? 'delegate'};
      let current = step(state, userId, 'createFollowUp', payload, internal, {part: 'followUp'});
      const followUpId = current.events[0].followUpId;
      const out = finish(state, current, userId, 'adoptFollowUpProposal', 'Folgetermin-Vorschlag aus dem Diktat übernommen.', {appointmentId: a.id, followUpId}, a.patientId);
      const f = out.followUps.find(x => x.id === followUpId);
      const appt = out.appointments.find(x => x.id === a.id);
      Object.assign(appt.followUpProposal, {status: 'uebernommen', followUpId, decidedBy: userId, decidedAt: out.events[0].at});
      // Die diktierte Team-Aufgabe wird zur Aufgabe des Auftrags (kein doppelter Weg).
      const dictated = proposal.taskId ? out.tasks.find(t => t.id === proposal.taskId && t.status !== 'done') : null;
      if (dictated && f.taskId && f.taskId !== dictated.id) {
        const created = out.tasks.find(t => t.id === f.taskId);
        out.tasks = out.tasks.filter(t => t !== created);
        Object.assign(dictated, {kind: 'followup', followUpId: f.id, source: 'followup', title: followUpTaskTitle(out, f), dueDate: f.window.from, assigneeId: f.assigneeId ?? dictated.assigneeId});
        delete dictated.appointmentId;
        f.taskId = dictated.id;
      } else if (dictated && !f.taskId) {
        Object.assign(dictated, {status: 'done', closedNote: 'als Folgetermin-Auftrag übernommen'});
      }
      return out;
    }
    case 'signOff': {
      requireDoctor(user);
      only(p, ['appointmentId', 'parts'], 'signOff');
      const a = find(state.appointments, p.appointmentId, 'Termin');
      if (a.status === 'cancelled') fail('Termin ist abgesagt', 409, 'APPOINTMENT_CANCELLED');
      const parts = p.parts;
      const KEYS = ['documentation', 'diagnoses', 'billing', 'letter', 'handover', 'followUp'];
      if (!parts || typeof parts !== 'object' || Array.isArray(parts) || !Object.keys(parts).length || Object.keys(parts).some(k => !KEYS.includes(k))) fail(`parts: mindestens einer aus ${KEYS.join(', ')}`, 400, 'INVALID_PAYLOAD');
      let current = state;
      const steps = [];
      const run = (part, type, payload) => {
        const next = step(current, userId, type, payload, internal, {part});
        if (next !== current) steps.push({part, type, message: next.events[0].message});
        current = next;
      };
      if (parts.documentation !== undefined) {
        if (parts.documentation !== true) fail('documentation muss true sein', 400, 'INVALID_PAYLOAD');
        const doc = current.documents.find(d => d.appointmentId === a.id);
        if (!doc) { const e = new DomainError('Es gibt noch keine Dokumentation zu diesem Besuch.', 409, 'APPROVAL_REQUIRED'); e.details = {part: 'documentation'}; throw e; }
        if (doc.status !== 'approved') run('documentation', 'approveDocument', {documentId: doc.id});
      }
      if (parts.diagnoses !== undefined) run('diagnoses', 'setDiagnoses', {appointmentId: a.id, ...parts.diagnoses});
      if (parts.billing !== undefined) run('billing', 'updateBilling', {appointmentId: a.id, ...parts.billing});
      if (parts.letter !== undefined) {
        if (parts.letter !== true && (!parts.letter || typeof parts.letter !== 'object' || Array.isArray(parts.letter) || Object.keys(parts.letter).some(k => k !== 'recipient'))) fail('letter: true oder {recipient}', 400, 'INVALID_PAYLOAD');
        let letter = (current.letters ?? []).find(l => l.appointmentId === a.id);
        if (!letter) run('letter', 'generateLetter', {appointmentId: a.id});
        else if (letter.status !== 'approved' && letterIsStale(current, letter) && !letter.humanEdited) run('letter', 'generateLetter', {appointmentId: a.id, regenerate: true});
        letter = current.letters.find(l => l.appointmentId === a.id);
        if (parts.letter.recipient !== undefined && letter.status !== 'approved') run('letter', 'setLetterRecipient', {letterId: letter.id, recipient: parts.letter.recipient});
        if (letter.status !== 'approved') run('letter', 'approveLetter', {letterId: letter.id});
      }
      if (parts.handover !== undefined) {
        if (parts.handover !== true) fail('handover muss true sein', 400, 'INVALID_PAYLOAD');
        run('handover', 'prepareHandover', {appointmentId: a.id});
      }
      if (parts.followUp !== undefined) {
        const fu = parts.followUp;
        if (!fu || typeof fu !== 'object' || Array.isArray(fu)) fail('followUp muss ein Objekt sein', 400, 'INVALID_PAYLOAD');
        if (fu.fromProposal === true) {
          const {fromProposal, ...rest} = fu;
          current = (() => { try { return applyComposite(current, userId, 'adoptFollowUpProposal', {appointmentId: a.id, ...rest}, internal); } catch (error) { if (error instanceof DomainError) error.details = {...(error.details ?? {}), part: 'followUp'}; throw error; } })();
          steps.push({part: 'followUp', type: 'adoptFollowUpProposal', message: current.events[0].message});
        } else run('followUp', 'createFollowUp', {appointmentId: a.id, ...fu});
      }
      const names = {documentation: 'Dokumentation', diagnoses: 'Diagnosen', billing: 'Leistungen', letter: 'Brief', handover: 'Übergabe', followUp: 'Folgetermin'};
      const done = [...new Set(steps.map(x => x.part))];
      return finish(state, current, userId, 'signOff', `Abschluss-Blatt freigegeben: ${done.length ? done.map(k => names[k]).join(', ') : 'nichts zu tun (bereits erledigt)'}.`, {appointmentId: a.id, steps}, a.patientId);
    }
    default: return fail('Unbekannte Aktion');
  }
}

export function applyAction(state, userId, action = {}, internal = {}) {
  const checked = precheck(state, action);
  const {type} = checked;
  let p = checked.payload;
  if (COMPOSITE_ACTIONS.includes(type)) return applyComposite(state, userId, type, p, internal);
  let s = structuredClone(state);
  const user = find(s.users, userId, 'Benutzer');
  // R13 Schleife 1 (eine Zeitbasis): Praxisaktionen stempeln mit Demotag + Demo-Uhr (docs/API.md „Nachtrag R13 Schleife 1“).
  let at = demoStamp(state);
  let patientId;
  let message;
  let extra = {};

  switch (type) {
    case 'bookAppointment': {
      // Runde 13 (AM-1): neue Person am Telefon – Anlegen und Buchen in einer Aktion (scheitert die Buchung, entsteht keine Person).
      if (p.newPatient !== undefined) {
        if (p.patientId !== undefined) fail('patientId und newPatient schließen sich aus', 400, 'INVALID_PAYLOAD');
        if (p.clientToken !== undefined && appointmentByToken(s, p.clientToken)) fail('clientToken gehört zu einem anderen Vorgang', 409, 'CLIENT_TOKEN_CONFLICT');
        const created = createPatientRecord(s, makeCtx(user, userId, at, internal), p.newPatient);
        const {newPatient, ...rest} = p;
        p = {...rest, patientId: created.id}; // Eingabe des Aufrufers bleibt unverändert (Wiederholung nach Versionskonflikt)
        extra.newPatient = true;
      }
      // Idempotenz: ein bereits verarbeiteter clientToken liefert den vorhandenen Termin, nichts Neues.
      const token = clientTokenOf(p.clientToken, fail);
      const known = appointmentByToken(s, token);
      if (known) {
        if (known.patientId !== p.patientId || known.followUpId) fail('clientToken gehört zu einem anderen Vorgang', 409, 'CLIENT_TOKEN_CONFLICT');
        patientId = known.patientId;
        message = 'Termin bereits gebucht (wiederholte Anfrage); kein weiterer Termin angelegt.';
        extra = {appointmentId: known.id, repeated: true};
        break;
      }
      const a = {id: id('appt'), patientId: p.patientId, date: p.date, start: p.start, type: p.type, assistantId: p.assistantId, roomId: p.roomId, status: 'booked', notes: '', ...(token ? {clientToken: token} : {})};
      validateAppointment(s, a);
      if (p.requestId) {
        const r = find(s.requests, p.requestId, 'Anfrage');
        if (r.patientId !== a.patientId || r.status === 'booked') fail('Anfrage passt nicht oder ist bereits gebucht');
        // Die Terminart darf bewusst von der Anfrage abweichen. Der Ausgangsstatus (pending oder
        // waitlist) bleibt gespeichert, damit eine Absage die Anfrage dorthin zurücksetzen kann.
        r.bookedFromStatus = r.status;
        r.status = 'booked';
        a.requestId = r.id;
        // Portal-Vorgang: Buchung durch die Praxis macht den Vorgang „gebucht“ und schließt seine Aufgaben; die Patientin sieht „verbindlich gebucht“.
        const intake = r.intakeId ? (s.intakes ?? []).find(i => i.id === r.intakeId) : null;
        if (intake) onPracticeBooked(s, {id, at, userId}, intake, a);
      }
      s.appointments.push(a);
      patientId = a.patientId;
      message = `Termin am ${a.date} um ${a.start} bestätigt.`;
      // Runde 13 (AM-9): Nachtrag einer zurückliegenden Uhrzeit heute bleibt möglich, wird aber gekennzeichnet.
      const current = nowOf(s, at);
      const pastStart = a.date < current.date || (a.date === current.date && time(a.start) < current.minutes);
      extra = {appointmentId: a.id, ...(extra.newPatient ? {patientId: a.patientId, newPatient: true} : {}), ...(pastStart ? {pastStart: true} : {})};
      // R13 Schleife 1 (RM1-1): Wortlaut der Telefonnotiz am neuen Termin speichern (im selben Schritt).
      if (p.phoneNote !== undefined) { const note = recordPhoneNote(s, makeCtx(user, userId, at, internal), {...phoneNoteOf(p.phoneNote), patientId: a.patientId, appointmentId: a.id}); extra.phoneNoteId = note.id; message += ' Telefonnotiz gespeichert.'; }
      break;
    }
    case 'updateAppointment': {
      const a = find(s.appointments, p.appointmentId, 'Termin');
      const token = clientTokenOf(p.clientToken, fail);
      const known = appointmentByToken(s, token);
      if (known) {
        if (known.id !== a.id) fail('clientToken gehört zu einem anderen Vorgang', 409, 'CLIENT_TOKEN_CONFLICT');
        patientId = a.patientId;
        message = 'Änderung bereits ausgeführt (wiederholte Anfrage); nichts geändert.';
        extra = {appointmentId: a.id, repeated: true};
        break;
      }
      if (['completed', 'cancelled'].includes(a.status)) fail('Abgeschlossener Termin kann nicht geändert werden');
      if (p.status && p.status !== 'cancelled') fail('Statuswechsel über Besuchsablauf ausführen');
      message = 'Termin aktualisiert.';
      if (p.status === 'cancelled') {
        // Absagegrund (MFA-Review O9): patient, praxis, nicht-erschienen, sonstiges; „nicht erschienen“ öffnet einen Auftrag wie jede Absage.
        if (p.cancelReason !== undefined && !CANCEL_REASONS.includes(p.cancelReason)) fail(`cancelReason muss ${CANCEL_REASONS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
        a.status = 'cancelled';
        if (p.cancelReason) a.cancelReason = p.cancelReason;
        const notes = [p.cancelReason === 'nicht-erschienen' ? 'Patient nicht erschienen; Termin abgesagt.' : 'Termin abgesagt.'];
        // Kein freigegebenes Dokument für einen abgesagten Besuch: Freigabe wird als Revision
        // archiviert und zurückgenommen, der Text bleibt erhalten.
        for (const d of s.documents) {
          if (d.appointmentId !== a.id || d.status !== 'approved') continue;
          d.history.push(revision(d, userId, at));
          d.version++;
          d.status = 'draft';
          delete d.approvedBy;
          delete d.approvedAt;
          d.updatedAt = at;
          notes.push('Dokumentationsfreigabe zurückgenommen.');
        }
        // Die verknüpfte Anfrage wird wieder geöffnet (pending bzw. waitlist wie vor der Buchung),
        // sofern kein anderer aktiver Termin aus ihr hervorgegangen ist. Der Verweis am
        // abgesagten Termin bleibt als Nachweis bestehen.
        const r = a.requestId ? s.requests.find(x => x.id === a.requestId) : null;
        const otherActive = r ? s.appointments.some(x => x.id !== a.id && x.requestId === r.id && x.status !== 'cancelled') : false;
        if (r && r.status === 'booked' && !otherActive) {
          r.status = r.bookedFromStatus === 'waitlist' ? 'waitlist' : 'pending';
          delete r.bookedFromStatus;
          notes.push(r.status === 'waitlist' ? 'Anfrage wieder auf der Warteliste.' : 'Anfrage wieder offen.');
        }
        // Termin aus einem Folgetermin-Auftrag: Auftrag zurück auf offen, Aufgabe wieder offen.
        const followUpNote = onAppointmentCancelled(s, {id, at, userId}, a);
        if (followUpNote) notes.push(followUpNote);
        // Portal-Vorgang: zurück auf „angefragt“ bzw. in Prüfung; Absagewunsch aus dem Portal erledigt.
        notes.push(...onPracticeCancelled(s, {id, at, userId}, a, {requestReopened: Boolean(r && r.status !== 'booked' && !otherActive)}));
        message = notes.join(' ');
        // Runde 13 (K-08, AM-7): frei gewordene Lücke und passende Anfragen der Warteliste (nur Kennungen; nur ab heute).
        if (a.date >= s.settings.demoDate && a.start && a.end) {
          const gap = {date: a.date, start: a.start, end: a.end};
          extra.gap = gap;
          extra.waitlist = waitlistCandidates(s, gap).map(c => c.requestId);
        }
      } else {
        const movedDay = p.date !== undefined && p.date !== a.date;
        const before = {date: a.date, start: a.start};
        for (const key of ['date', 'start', 'type', 'assistantId', 'roomId']) if (p[key] !== undefined) a[key] = p[key];
        validateAppointment(s, a, a.id);
        onAppointmentMoved(s, {id, at, userId}, a, before);
        const portalNotes = before.date !== a.date || before.start !== a.start ? onPracticeMoved(s, {id, at, userId}, a) : [];
        message = [movedDay ? `Termin auf den ${a.date} um ${a.start} verschoben.` : 'Termin aktualisiert.', ...portalNotes].join(' ');
      }
      rememberToken(a, token);
      patientId = a.patientId;
      extra = {appointmentId: a.id, ...(extra.gap ? {gap: extra.gap, waitlist: extra.waitlist} : {})};
      if (p.phoneNote !== undefined) { const note = recordPhoneNote(s, makeCtx(user, userId, at, internal), {...phoneNoteOf(p.phoneNote), patientId: a.patientId, appointmentId: a.id}); extra.phoneNoteId = note.id; message += ' Telefonnotiz gespeichert.'; }
      break;
    }
    case 'updateVisitStatus': {
      const a = find(s.appointments, p.appointmentId, 'Termin');
      if (!VISIT_FLOW.includes(a.status) || VISIT_FLOW.indexOf(p.status) !== VISIT_FLOW.indexOf(a.status) + 1) fail('Dieser Statuswechsel ist nicht vorgesehen');
      if (p.status === 'aftercare') requireDoctor(user);
      // R11 Schwester (M11-4): „Bereit für Arzt“ nur, wenn jeder Punkt der Vorbereitung erledigt oder mit Grund übersprungen ist –
      // unabhängig vom Client. Punkte „nach Rücksprache mit Dr. Demo“ und bedingte Punkte sperren nicht (M11-7).
      if (p.status === 'ready') {
        const blocking = VP.visitPoints(s, a).blocking;
        if (blocking.length) fail(`Vorbereitung noch nicht abgeschlossen: ${blocking.length === 1 ? 'ein Punkt ist' : `${blocking.length} Punkte sind`} offen (${blocking.slice(0, 3).map(x => x.short || x.text).join(' · ')}${blocking.length > 3 ? ' …' : ''}). Bitte abhaken oder mit Grund überspringen.`, 409, 'OPEN_VISIT_POINTS');
      }
      if (p.status === 'completed') {
        if (!s.documents.some(d => d.appointmentId === a.id && d.status === 'approved')) fail('Ärztliche Dokumentationsfreigabe fehlt', 409, 'APPROVAL_REQUIRED');
        if (s.tasks.some(t => t.appointmentId === a.id && t.status !== 'done')) fail('Offene Aufgaben vor Abschluss erledigen', 409, 'OPEN_TASKS');
      }
      a.status = p.status;
      // Runde 13 (E-06, AM-5): Zeitpunkt je Status für Wartezimmer und Wartedauer.
      a.statusTimes = {...(a.statusTimes ?? {}), [p.status]: at};
      if (p.status === 'in_consultation' && !a.currentRoomId) a.currentRoomId = a.called?.roomId ?? a.roomId;
      patientId = a.patientId;
      message = `Besuchsstatus: ${p.status}`;
      // Abrechnungsweg zum Behandlungstermin festhalten (spätere Versicherungswechsel ändern diesen Kontakt nicht).
      if (p.status === 'arrived') onArrival(s, {id, at, userId}, a);
      // Ankunft mit geprüfter Identität (Karte/Ausweis): Platzhalterfall aus dem Portal wird regulärer Fall (MFA-KI-Review R4).
      if (p.identityVerified !== undefined) {
        if (p.identityVerified !== true) fail('identityVerified muss true sein', 400, 'INVALID_PAYLOAD');
        if (p.status !== 'arrived') fail('identityVerified nur bei der Ankunft', 400, 'INVALID_PAYLOAD');
        const patient = find(s.patients, a.patientId, 'Fall');
        if (onIdentityVerified(s, {id, at, userId}, patient)) message += ' · Identität am Empfang geprüft.';
        // Runde 13 (AM-1): am Telefon angelegte Person – Identität jetzt geprüft.
        if (patient.identityUnverified) { delete patient.identityUnverified; patient.identityVerifiedAt = at; if (!message.includes('Identität')) message += ' · Identität am Empfang geprüft.'; }
      }
      break;
    }
    case 'generateDraft': {
      const target = draftTarget(s, user, p);
      if (target.unchanged) return state;
      patientId = target.patient.id;
      let generated;
      let provenance;
      if (target.mode === 'claude') {
        const draft = internal?.trustedDraft;
        if (!draft || typeof draft !== 'object') fail('KI-Entwürfe werden ausschließlich vom lokalen Serverdienst erzeugt.', 503, 'AI_UNAVAILABLE');
        generated = fromAi(() => {
          const request = canonicalRequest(target.patient, target.appointment.id);
          if (draft.patientId !== request.caseId) throw new AiError('KI-Ausgabe verworfen: Entwurf gehört nicht zu diesem Fall. Es wurde kein Entwurf gespeichert.', 502, 'AI_INVALID_OUTPUT');
          return validateDraft({sections: draft.sections}, request.sources);
        });
        provenance = {
          mode: 'claude',
          provider: typeof draft.provider === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(draft.provider) ? draft.provider : 'unknown',
          generatedAt: typeof draft.generatedAt === 'string' && !Number.isNaN(Date.parse(draft.generatedAt)) ? draft.generatedAt : at
        };
        message = 'KI-Entwurf (Claude) aus synthetischen Quellen erstellt; ärztliche Prüfung erforderlich.';
      } else {
        generated = simulationSections(target.availablePatient, target.appointment.id);
        provenance = {mode: 'simulation', provider: 'local-rules', generatedAt: at};
        message = 'Quellenbasierter Simulationsentwurf erstellt; kein Modellaufruf.';
      }
      const sections = SECTION_DEFS.map(({key, title}) => {
        const section = generated.find(x => x.key === key);
        return {key, title, text: section.text, sourceIds: [...section.sourceIds]};
      });
      if (target.existing) {
        const d = target.existing;
        d.history.push(revision(d, userId, at));
        d.sections = sections;
        d.version++;
        d.status = 'draft';
        d.draftMode = target.mode;
        d.provenance = provenance;
        d.updatedAt = at;
        message = `${message} Vorherige Version bleibt als Revision erhalten.`;
      } else {
        s.documents.push({id: id('doc'), patientId, appointmentId: target.appointment.id, status: 'draft', draftMode: target.mode, provenance, sections, version: 1, humanEdited: false, createdAt: at, updatedAt: at, history: []});
      }
      extra = {mode: target.mode};
      break;
    }
    case 'saveDocument': {
      requireDoctor(user);
      const d = find(s.documents, p.documentId, 'Dokument');
      if (!Array.isArray(p.sections) || p.sections.length !== d.sections.length || p.sections.some(x => !x || typeof x !== 'object') || new Set(p.sections.map(x => x.key)).size !== d.sections.length) fail('Alle Dokumentabschnitte erforderlich');
      const sections = d.sections.map(x => {
        const input = p.sections.find(y => y.key === x.key);
        if (!input) fail('Abschnitt fehlt');
        const value = text(input.text, 'Abschnitt');
        // sourceIds bleiben als Herkunft des ursprünglichen Entwurfs stehen; geänderter Text ist
        // dadurch nicht quellengeprüft und wird je Abschnitt dauerhaft als bearbeitet markiert.
        return {...x, text: value, needsSourceReview: true, ...(x.humanEdited || value !== x.text ? {humanEdited: true} : {})};
      });
      d.history.push(revision(d, userId, at));
      d.sections = sections;
      d.version++;
      d.status = 'draft';
      d.humanEdited = true;
      delete d.approvedBy;
      delete d.approvedAt;
      d.updatedAt = at;
      patientId = d.patientId;
      message = 'Ärztliche Bearbeitung als neue Version gespeichert; Freigabe erforderlich.';
      if (reopenCompletedVisit(s, d.appointmentId, userId, at, 'documentation')) {
        message = 'Ärztliche Nachbearbeitung nach Abschluss: Freigabe zurückgenommen, Besuch zurück in der Nachsorge. Erneute Freigabe und erneuter Abschluss erforderlich.';
        extra = {appointmentId: d.appointmentId, reopened: true};
      }
      break;
    }
    case 'approveDocument': {
      requireDoctor(user);
      const d = find(s.documents, p.documentId, 'Dokument');
      if (find(s.appointments, d.appointmentId, 'Termin').status === 'cancelled') fail('Dokument eines abgesagten Termins kann nicht freigegeben werden', 409, 'APPOINTMENT_CANCELLED');
      if (d.status === 'approved') fail('Dokument bereits freigegeben', 409, 'ALREADY_APPROVED');
      for (const section of d.sections) text(section.text, 'Dokumentabschnitt');
      d.history.push(revision(d, userId, at));
      d.version++;
      d.status = 'approved';
      d.approvedBy = userId;
      d.approvedAt = at;
      d.updatedAt = at;
      d.sections.forEach(x => { x.needsSourceReview = false; });
      patientId = d.patientId;
      message = 'Dokumentation ärztlich freigegeben.';
      break;
    }
    case 'createTask': {
      // Runde 13 Integration (AM-16, AM-17): Art, Dringlichkeit, Rückrufnummer, Wiedervorlage mit Datum; Rückruf an eine Person ohne Akte
      // (ohne patientId, dafür callerName und callbackPhone). Das Ereignis nennt nur die Art, nie Titel, Name oder Nummer.
      only(p, TASK_PAYLOAD_KEYS, 'createTask');
      const kind = p.kind ?? null;
      if (kind !== null && !TASK_KINDS.includes(kind)) fail(`kind muss ${TASK_KINDS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      if (p.priority !== undefined && !TASK_PRIORITIES.includes(p.priority)) fail(`priority muss ${TASK_PRIORITIES.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const withoutRecord = p.patientId === undefined || p.patientId === null;
      if (withoutRecord) {
        if (kind !== 'rueckruf') fail('Ohne Akte ist nur ein Rückruf möglich (kind: rueckruf, callerName, callbackPhone).', 400, 'INVALID_PAYLOAD');
        if (p.appointmentId) fail('Ein Termin setzt eine Akte voraus.', 400, 'INVALID_PAYLOAD');
      } else find(s.patients, p.patientId, 'Fall');
      find(s.users, p.assigneeId, 'Verantwortliche Person');
      if (p.appointmentId && find(s.appointments, p.appointmentId, 'Termin').patientId !== p.patientId) fail('Termin gehört nicht zum Fall');
      if (p.dueTime) time(p.dueTime);
      if (p.dueDate !== undefined && p.dueDate !== null) {
        if (!parseIsoDate(p.dueDate)) fail('dueDate als JJJJ-MM-TT', 400, 'INVALID_DATE');
        if (p.dueDate < state.settings.demoDate) fail('Die Frist darf nicht vor dem Demotag liegen.', 400, 'INVALID_DATE');
      }
      const callbackPhone = taskPhone(p.callbackPhone);
      if (callbackPhone && kind !== 'rueckruf') fail('callbackPhone nur bei kind: rueckruf', 400, 'INVALID_PAYLOAD');
      if (withoutRecord && !callbackPhone) fail('Rückruf ohne Akte braucht eine Rückrufnummer (callbackPhone).', 400, 'INVALID_PAYLOAD');
      const callerName = p.callerName === undefined || p.callerName === null || p.callerName === '' ? null : text(p.callerName, 'Name der anrufenden Person', 80);
      if (callerName && /[\u0000-\u001F\u007F]/.test(callerName)) fail('Name enthält Steuerzeichen', 400, 'INVALID_PAYLOAD');
      if (withoutRecord && !callerName) fail('Rückruf ohne Akte braucht den Namen der anrufenden Person (callerName).', 400, 'INVALID_PAYLOAD');
      if (callerName && !withoutRecord) fail('callerName nur bei einem Rückruf ohne Akte', 400, 'INVALID_PAYLOAD');
      s.tasks.push({id: id('task'), ...(withoutRecord ? {} : {patientId: p.patientId}), ...(p.appointmentId ? {appointmentId: p.appointmentId} : {}), title: text(p.title, 'Aufgabe', 250), assigneeId: p.assigneeId, status: 'open',
        dueTime: p.dueTime || '', ...(p.dueDate ? {dueDate: p.dueDate} : {}), createdAt: at, ...(kind ? {kind} : {}), ...(p.priority === 'dringlich' ? {priority: 'dringlich'} : {}),
        ...(kind === 'rueckruf' ? {callbackPhone: callbackPhone ?? null, ...(p.priority === 'dringlich' ? {doctorNotice: true} : {})} : {}), ...(callerName ? {callerName, withoutRecord: true} : {})});
      patientId = withoutRecord ? null : p.patientId;
      message = kind === 'rueckruf' ? `Rückruf angelegt${withoutRecord ? ' (ohne Akte)' : ''}${p.priority === 'dringlich' ? ', dringlich' : ''}.` : 'Aufgabe angelegt.';
      if (p.appointmentId && reopenCompletedVisit(s, p.appointmentId, userId, at, 'task')) {
        message = 'Aufgabe zu einem abgeschlossenen Besuch angelegt: Besuch zurück in der Nachsorge, bis die Aufgabe erledigt und der Abschluss erneut bestätigt ist.';
        extra = {appointmentId: p.appointmentId, reopened: true};
      }
      break;
    }
    case 'updateTask': {
      const t = find(s.tasks, p.taskId, 'Aufgabe');
      if (!['open', 'in_progress', 'done'].includes(p.status)) fail('Ungültiger Aufgabenstatus');
      followUpTaskGuard(s, t, p.status, fail);
      // R11 Schwester (M11-1): Die Sichtung schließt Dr. Demo mit einer Entscheidung (decideSighting); die Schwester hakt sie nicht ab.
      if (p.status === 'done' && t.status !== 'done' && String(t.portalTask || '').startsWith(SIGHT_PREFIX) && user.role !== 'doctor')
        fail('Die Sichtung schließt Dr. Demo mit einer Entscheidung ab („Heute einbestellen“, „Termin bleibt“ oder „Rückruf durch Praxis“). Danach erscheint Ihr nächster Schritt als eigene Aufgabe.', 409, 'SIGHTING_PENDING');
      // Portal-Unterlagen: erst prüfen, dann erledigen (MFA-Review R2).
      if (p.status === 'done' && t.portalTask === 'upload' && (s.intakes ?? []).find(i => i.id === t.intakeId)?.uploads?.some(id => (s.uploads ?? []).find(u => u.id === id)?.status !== 'geprüft'))
        fail('Die Unterlage ist noch nicht geprüft. Bitte im Vorgang als geprüft markieren.', 409, 'UPLOAD_UNCHECKED');
      // „Termin vereinbart“ nur mit tatsächlich gebuchtem Termin des Vorgangs (MFA-Review R1).
      if (p.outcome === 'termin vereinbart' && t.intakeId) {
        const intake = (s.intakes ?? []).find(i => i.id === t.intakeId);
        if (!intake?.appointmentId) fail('„Termin vereinbart“ setzt einen gebuchten Termin voraus. Bitte zuerst buchen.', 409, 'NO_APPOINTMENT');
      }
      if (p.assigneeId) {
        find(s.users, p.assigneeId, 'Verantwortliche Person');
        t.assigneeId = p.assigneeId;
      }
      // Rückrufaufgaben (Telefonassistenz): Ergebnis und Versuche festhalten; „nicht erreicht“ hält die Aufgabe offen.
      if (p.outcome !== undefined) {
        if (!TASK_OUTCOMES.includes(p.outcome)) fail(`outcome muss ${TASK_OUTCOMES.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
        if (p.note !== undefined && (typeof p.note !== 'string' || p.note.trim().length > MAX_REMARK_LENGTH)) fail(`note darf höchstens ${MAX_REMARK_LENGTH} Zeichen haben`, 400, 'INVALID_PAYLOAD');
        t.attempts = [...(t.attempts ?? []), {at, actorId: userId, outcome: p.outcome, ...(typeof p.note === 'string' && p.note.trim() ? {note: p.note.trim()} : {})}];
        if (p.outcome === 'nicht erreicht' && p.status === 'done') fail('„Nicht erreicht“ erledigt die Aufgabe nicht; sie bleibt offen.', 409, 'TASK_NOT_REACHED');
        // R13 Schleife 1 (RM1-11): „erneut um …“ setzt die Frist; ab dem dritten Fehlversuch ein Vorschlag (KI-Festlegung R13).
        if (p.retryAt !== undefined) {
          if (p.outcome !== 'nicht erreicht' || typeof p.retryAt !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(p.retryAt)) fail('retryAt (HH:MM) nur bei „nicht erreicht“', 400, 'INVALID_PAYLOAD');
          t.dueTime = p.retryAt;
          t.attempts.at(-1).retryAt = p.retryAt;
        }
        const missed = t.attempts.filter(x => x.outcome === 'nicht erreicht').length;
        if (missed >= 3) t.suggestion = {kind: 'eskalation', text: 'Dreimal nicht erreicht – an Dr. Demo geben oder schriftlich informieren', origin: R13_ORIGIN, attempts: missed};
      } else if (p.retryAt !== undefined) fail('retryAt (HH:MM) nur bei „nicht erreicht“', 400, 'INVALID_PAYLOAD');
      t.status = p.status;
      patientId = t.patientId;
      message = 'Aufgabe aktualisiert.';
      if (p.status !== 'done' && t.appointmentId && reopenCompletedVisit(s, t.appointmentId, userId, at, 'task')) {
        message = 'Aufgabe eines abgeschlossenen Besuchs wieder geöffnet: Besuch zurück in der Nachsorge, bis die Aufgabe erledigt und der Abschluss erneut bestätigt ist.';
        extra = {appointmentId: t.appointmentId, reopened: true};
      }
      break;
    }
    case 'updateRequest': {
      // Reine Organisationsdaten zur Klärung einer Anfrage (alle Rollen). Keine Terminart-, Fall-
      // oder Statusänderung; nichts davon erreicht den kanonischen KI-Pfad (nur Fallquellen).
      if (Object.keys(p).some(key => !REQUEST_PAYLOAD_KEYS.includes(key))) fail('updateRequest akzeptiert nur requestId, preferredTime, missing und clarification.', 400, 'INVALID_PAYLOAD');
      const r = find(s.requests, p.requestId, 'Anfrage');
      if (p.preferredTime === undefined && p.missing === undefined && p.clarification === undefined) fail('Keine Änderung angegeben', 400, 'INVALID_PAYLOAD');
      // Nach der Buchung bleiben offene Angaben und Notiz klärbar (sie betreffen den Fall weiterhin);
      // der Zeitwunsch ist mit dem gebuchten Termin erledigt und wird nicht mehr geändert.
      if (r.status === 'booked' && p.preferredTime !== undefined) fail('Der Zeitwunsch einer gebuchten Anfrage kann nicht mehr geändert werden', 409, 'REQUEST_BOOKED');
      const changes = [];
      if (p.preferredTime !== undefined) {
        if (!PREFERRED_TIMES.includes(p.preferredTime)) fail(`Zeitwunsch muss ${PREFERRED_TIMES.join(', ')} sein`, 400, 'INVALID_PREFERRED_TIME');
        r.preferredTime = p.preferredTime;
        changes.push(`Zeitwunsch „${p.preferredTime}“`);
      }
      if (p.missing !== undefined) {
        // Die Liste ist der verbleibende Stand offener Angaben: Entfernte Einträge gelten als
        // geklärt, neue Einträge als zusätzlich offen. Nur knappe, bereinigte Stichpunkte.
        if (!Array.isArray(p.missing) || p.missing.length > MAX_MISSING_ITEMS || p.missing.some(item => typeof item !== 'string' || !item.trim() || item.length > MAX_MISSING_LENGTH)) {
          fail(`missing muss eine Liste von höchstens ${MAX_MISSING_ITEMS} Einträgen mit je 1 bis ${MAX_MISSING_LENGTH} Zeichen sein`, 400, 'INVALID_MISSING');
        }
        const previous = Array.isArray(r.missing) ? r.missing : [];
        const next = [...new Set(p.missing.map(item => item.trim()))];
        // Seed v10: Geklärte Einträge bleiben nachvollziehbar (eine Liste für „Was fehlt“, auch in der Akte).
        const clarified = previous.filter(item => !next.includes(item));
        if (clarified.length) r.clarified = [...(r.clarified ?? []), ...clarified.map(item => ({text: item, at, by: userId}))];
        const resolved = clarified.length;
        const opened = next.filter(item => !previous.includes(item)).length;
        r.missing = next;
        if (resolved) changes.push(`${resolved} offene Angabe(n) geklärt`);
        if (opened) changes.push(`${opened} Angabe(n) neu offen`);
      }
      if (p.clarification !== undefined) {
        r.clarification = text(p.clarification, 'Klärungsnotiz', MAX_CLARIFICATION_LENGTH);
        changes.push('Klärungsnotiz gespeichert');
      }
      r.updatedAt = at;
      r.updatedBy = userId;
      patientId = r.patientId;
      // Das Ereignis nennt nur Art und Umfang der Änderung, nicht den Wortlaut der Notiz.
      message = `Anfrage ergänzt: ${changes.join('; ') || 'ohne inhaltliche Änderung'}.`;
      break;
    }
    case 'receiveSource': {
      // Simuliert das Eintreffen einer Notiz während eines Besuchs. Quellen selbst bleiben unverändert.
      only(p, ['appointmentId', 'sourceId'], 'receiveSource');
      const a = find(s.appointments, p.appointmentId, 'Termin');
      const patient = find(s.patients, a.patientId, 'Fall');
      const own = encounterSources(patient, a);
      if (!own.some(source => source.id === p.sourceId)) fail('Quelle gehört nicht zu diesem Fall', 400, 'INVALID_SOURCE');
      if (!Array.isArray(a.receivedSourceIds) || a.receivedSourceIds.includes(p.sourceId)) return state;
      a.receivedSourceIds = own.map(source => source.id).filter(sourceId => sourceId === p.sourceId || a.receivedSourceIds.includes(sourceId));
      patientId = a.patientId;
      message = `Notiz eingetroffen (${a.receivedSourceIds.length} von ${own.length} Quellen liegen vor).`;
      break;
    }
    case 'setDiagnoses': {
      requireDoctor(user);
      only(p, ['appointmentId', 'diagnoses', 'rejectedFindingIds'], 'setDiagnoses');
      const a = find(s.appointments, p.appointmentId, 'Termin');
      if (a.status === 'cancelled') fail('Termin ist abgesagt', 409, 'APPOINTMENT_CANCELLED');
      const patient = find(s.patients, a.patientId, 'Fall');
      // Vorschläge stammen aus ärztlichen Einschätzungsquellen oder aus übernommenen Diktataussagen dieses Termins.
      const findings = [...(patient.assessmentFindings ?? []), ...(a.dictatedFindings ?? [])];
      const invalid = message => fail(message, 400, 'INVALID_DIAGNOSIS');
      if (!Array.isArray(p.diagnoses) || p.diagnoses.length > MAX_DIAGNOSES) invalid(`diagnoses muss eine Liste mit höchstens ${MAX_DIAGNOSES} Einträgen sein`);
      const diagnoses = p.diagnoses.map(input => {
        if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('Ungültige Diagnose');
        if (Object.keys(input).some(key => !['text', 'status', 'side', 'code', 'origin', 'findingId'].includes(key))) invalid('Unbekanntes Feld in einer Diagnose');
        if (typeof input.text !== 'string' || !input.text.trim() || input.text.trim().length > 200) invalid('Diagnosetext muss 1 bis 200 Zeichen haben');
        if (!CONFIRMABLE_STATUSES.includes(input.status)) invalid(`Status muss ${CONFIRMABLE_STATUSES.join(', ')} sein; ausgeschlossene Aussagen werden nicht als Diagnose gespeichert`);
        if (!LATERALITIES.includes(input.side)) invalid(`Seite muss ${LATERALITIES.join(', ')} sein`);
        if (input.code !== null && input.code !== undefined && !findIcd(input.code)) invalid(`Code ${String(input.code)} ist im ICD-10-GM-Ausschnitt nicht enthalten`);
        if (!['suggested', 'manual'].includes(input.origin)) invalid('origin muss suggested oder manual sein');
        if (input.findingId !== undefined && !findings.some(f => f.id === input.findingId)) invalid('findingId gehört nicht zu diesem Fall');
        if (input.origin === 'suggested' && input.findingId === undefined) invalid('Übernommene Vorschläge benötigen findingId');
        return {
          id: id('diag'), appointmentId: a.id, patientId: a.patientId, text: input.text.trim(), status: input.status, side: input.side,
          code: input.code ?? null, catalog: ICD_CATALOG, catalogVersion: ICD_VERSION, origin: input.origin,
          ...(input.findingId !== undefined ? {findingId: input.findingId} : {}), confirmedBy: userId, confirmedAt: at
        };
      });
      const rejected = p.rejectedFindingIds ?? [];
      if (!Array.isArray(rejected) || rejected.some(x => !findings.some(f => f.id === x))) invalid('rejectedFindingIds enthält unbekannte Befunde');
      for (const key of LIST_DEFAULTS) if (!Array.isArray(s[key])) s[key] = [];
      // Runde 13 (A-04): Kennzeichen Dauerdiagnose bleibt an der gleichen Diagnose (Text, Code, Seite) erhalten.
      for (const d of diagnoses) {
        const before = s.diagnoses.find(x => x.appointmentId === a.id && x.longTerm && x.text === d.text && (x.code ?? null) === d.code && x.side === d.side);
        if (before) Object.assign(d, {longTerm: true, longTermSince: before.longTermSince ?? before.confirmedAt, longTermBy: before.longTermBy ?? before.confirmedBy});
      }
      s.diagnoses = [...s.diagnoses.filter(d => d.appointmentId !== a.id), ...diagnoses];
      s.rejectedFindings = [...s.rejectedFindings.filter(r => r.appointmentId !== a.id), ...[...new Set(rejected)].map(findingId => ({appointmentId: a.id, findingId, actorId: userId, at}))];
      a.diagnosesVersion = (a.diagnosesVersion ?? 0) + 1;
      patientId = a.patientId;
      message = `Diagnosen bestätigt: ${diagnoses.length} (davon ${diagnoses.filter(d => !d.code).length} nicht kodiert).`;
      break;
    }
    case 'updateBilling': {
      requireDoctor(user);
      only(p, ['appointmentId', 'items'], 'updateBilling');
      const corrections = (s.serviceCorrections ?? []).filter(c => c.appointmentId === p.appointmentId);
      const findingsForBilling = (s.serviceFindings ?? []).find(f => f.appointmentId === p.appointmentId);
      const a = find(s.appointments, p.appointmentId, 'Termin');
      if (a.status === 'cancelled') fail('Termin ist abgesagt', 409, 'APPOINTMENT_CANCELLED');
      const patient = find(s.patients, a.patientId, 'Fall');
      // Katalog aus dem Abrechnungsweg des Kontakts (nicht aus einem globalen Patientenmerkmal).
      const route = contactRoute(patient, a);
      if (route.routeType === 'unfall' || route.routeType === 'unbekannt') fail(route.routeType === 'unfall' ? 'Unfallweg: Abrechnung nicht im Prototyp (gesondert zu klären).' : 'Abrechnungsweg des Kontakts ungeklärt.', 409, 'ROUTE_UNCLEAR');
      const catalog = catalogForRoute(route);
      if (!Array.isArray(p.items) || p.items.length > MAX_BILLING_ITEMS) fail(`items muss eine Liste mit höchstens ${MAX_BILLING_ITEMS} Positionen sein`, 400, 'INVALID_PAYLOAD');
      const services = patient.services ?? [];
      const suggestions = suggestServices(patient, a, {catalog, corrections, aiFindings: findingsForBilling?.items});
      const items = p.items.map((input, index) => {
        if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Ungültige Position', 400, 'INVALID_PAYLOAD');
        if (Object.keys(input).some(key => !['code', 'serviceId', 'factor', 'remark', 'tier'].includes(key))) fail('Unbekanntes Feld in einer Position', 400, 'INVALID_PAYLOAD');
        if (input.remark !== undefined && (typeof input.remark !== 'string' || input.remark.trim().length > MAX_REMARK_LENGTH)) fail(`Rückfrage/Begründung darf höchstens ${MAX_REMARK_LENGTH} Zeichen haben`, 400, 'INVALID_PAYLOAD');
        if (input.tier !== undefined && input.tier !== null && !TIER_KEYS.includes(input.tier)) fail('tier muss A, B oder C sein', 400, 'INVALID_PAYLOAD');
        const entry = typeof input.code === 'string' ? findBillingCode(catalog, input.code) : null;
        if (!entry) fail(`Code ${String(input.code)} ist im ${catalog}-Ausschnitt nicht enthalten`, 400, 'INVALID_BILLING_CODE');
        const serviceId = input.serviceId ?? null;
        if (serviceId !== null && (typeof serviceId !== 'string' || serviceId.length > 80)) fail('serviceId muss null oder eine Leistungs-ID sein', 400, 'INVALID_PAYLOAD');
        if (input.factor !== undefined && catalog !== 'GOÄ') fail('Steigerungsfaktoren gibt es nur in der GOÄ', 400, 'INVALID_FACTOR');
        if (input.factor !== undefined && (typeof input.factor !== 'number' || !Number.isFinite(input.factor) || input.factor < GOAE_FACTOR_MIN || input.factor > GOAE_FACTOR_MAX)) fail('Faktor muss zwischen 1,0 und 3,5 liegen', 400, 'INVALID_FACTOR');
        const documented = documentedServices(patient, a, {catalog, corrections}).find(x => x.service.id === serviceId);
        const suggested = Boolean(documented && documented.effectiveStatus === 'erbracht' && documented.codes.includes(entry.code));
        const remark = typeof input.remark === 'string' && input.remark.trim() ? input.remark.trim() : null;
        // Die Stufe wird serverseitig aus den aktuellen Vorschlägen abgeleitet; ein Client kann sie nicht frei setzen.
        const suggestion = suggestions.find(x => x.code === entry.code && x.tier !== 'C' && x.serviceId === serviceId);
        return {id: `${a.id}-pos-${index + 1}`, code: entry.code, title: entry.title, serviceId, origin: suggested ? 'suggested' : 'manual', tier: suggestion ? suggestion.tier : null,
          ...(remark ? {remark} : {}), ...(input.factor !== undefined ? {factor: input.factor} : {})};
      });
      // R13 Schleife 1 (RA1-6): Leistung ohne dokumentierten Befund nur mit ärztlicher Bemerkung (bewusst übernommen).
      const documentedNow = documentedServices(patient, a, {catalog, corrections});
      const noResult = items.filter(item => !item.remark && documentedNow.find(x => x.service.id === item.serviceId)?.service.resultMissing).map(item => item.code);
      if (noResult.length) { const e = new DomainError(`Befund fehlt: ${noResult.join(', ')} – Befund ergänzen, Position entfernen oder mit Bemerkung bewusst übernehmen.`, 409, 'RESULT_MISSING'); e.details = {items: noResult}; throw e; }
      const check = checkBilling(items, {patient, appointment: a, catalog, corrections});
      for (const key of LIST_DEFAULTS) if (!Array.isArray(s[key])) s[key] = [];
      const existing = s.billing.find(b => b.appointmentId === a.id);
      const record = {appointmentId: a.id, patientId: a.patientId, catalog, items, check, version: (existing?.version ?? 0) + 1, updatedAt: at, updatedBy: userId};
      s.billing = existing ? s.billing.map(b => (b === existing ? record : b)) : [...s.billing, record];
      patientId = a.patientId;
      const errors = check.issues.filter(issue => issue.level === 'error').length;
      message = `Abrechnung (${catalog}) gespeichert: ${items.length} Position(en), ${errors} Fehler in der Prüfung.`;
      break;
    }
    case 'generateLetter': {
      requireDoctor(user);
      only(p, ['appointmentId', 'regenerate'], 'generateLetter');
      if (p.regenerate !== undefined && typeof p.regenerate !== 'boolean') fail('regenerate muss true oder false sein', 400, 'INVALID_PAYLOAD');
      const a = find(s.appointments, p.appointmentId, 'Termin');
      if (a.status === 'cancelled') fail('Termin ist abgesagt', 409, 'APPOINTMENT_CANCELLED');
      const patient = find(s.patients, a.patientId, 'Fall');
      const document = s.documents.find(d => d.appointmentId === a.id);
      if (!document || document.status !== 'approved') fail('Für den Arztbrief ist eine freigegebene Dokumentation erforderlich', 409, 'APPROVAL_REQUIRED');
      for (const key of LIST_DEFAULTS) if (!Array.isArray(s[key])) s[key] = [];
      const existing = s.letters.find(l => l.appointmentId === a.id);
      if (existing && p.regenerate !== true) return state;
      if (existing?.humanEdited) fail('Ärztlich bearbeiteter Brief wird nie automatisch überschrieben.', 409, 'HUMAN_EDITED');
      if (existing?.status === 'approved') fail('Freigegebener Brief kann nicht neu erzeugt werden.', 409, 'LETTER_APPROVED');
      const sections = draftLetter({patient, appointment: a, document, diagnoses: s.diagnoses.filter(d => d.appointmentId === a.id)});
      const basedOn = letterBasis(s, document, a);
      if (existing) {
        existing.history.push(letterRevision(existing, userId, at));
        Object.assign(existing, {sections, version: existing.version + 1, status: 'draft', basedOn, updatedAt: at});
        message = 'Arztbriefentwurf regelbasiert neu erstellt; vorherige Version bleibt als Revision erhalten.';
      } else {
        // Runde 13 (AA-13): Empfänger aus den Stammdaten (Hausarztpraxis) vorbelegt, ärztlich änderbar (setLetterRecipient).
        const recipient = patient.gp?.name ? {kind: 'hausarzt', name: patient.gp.name, ...(patient.gp.place ? {place: patient.gp.place} : {})} : null;
        s.letters.push({id: id('letter'), appointmentId: a.id, patientId: a.patientId, status: 'draft', sections, version: 1, humanEdited: false, basedOn, recipient, history: [], createdAt: at, updatedAt: at});
        message = 'Arztbriefentwurf regelbasiert erstellt; kein Modellaufruf, ärztliche Freigabe erforderlich.';
      }
      patientId = a.patientId;
      break;
    }
    case 'saveLetter': {
      requireDoctor(user);
      only(p, ['letterId', 'sections'], 'saveLetter');
      for (const key of LIST_DEFAULTS) if (!Array.isArray(s[key])) s[key] = [];
      const l = find(s.letters, p.letterId, 'Brief');
      if (!Array.isArray(p.sections) || p.sections.length !== LETTER_KEYS.length || p.sections.some(x => !x || typeof x !== 'object') || new Set(p.sections.map(x => x.key)).size !== LETTER_KEYS.length || p.sections.some(x => !LETTER_KEYS.includes(x.key))) fail('Alle fünf Briefabschnitte erforderlich');
      const sections = LETTER_SECTIONS.map(({key, title}) => {
        const previous = l.sections.find(x => x.key === key) ?? {key, title, text: '', sourceRefs: []};
        const value = text(p.sections.find(x => x.key === key).text, 'Briefabschnitt');
        return {...previous, text: value, ...(previous.humanEdited || value !== previous.text ? {humanEdited: true} : {})};
      });
      l.history.push(letterRevision(l, userId, at));
      // Gespeichert wird gegen den aktuellen Stand: basedOn zeigt auf Dokument und Diagnosen, die
      // beim Speichern vorlagen (der Client zeigt `stale` vor dem Speichern an).
      const a = s.appointments.find(x => x.id === l.appointmentId);
      const document = s.documents.find(d => d.appointmentId === l.appointmentId);
      if (document?.status === 'approved') l.basedOn = letterBasis(s, document, a);
      Object.assign(l, {sections, version: l.version + 1, status: 'draft', humanEdited: true, updatedAt: at});
      delete l.approvedBy;
      delete l.approvedAt;
      patientId = l.patientId;
      message = 'Arztbrief ärztlich bearbeitet und als neue Version gespeichert; Freigabe erforderlich.';
      break;
    }
    case 'approveLetter': {
      requireDoctor(user);
      only(p, ['letterId'], 'approveLetter');
      for (const key of LIST_DEFAULTS) if (!Array.isArray(s[key])) s[key] = [];
      const l = find(s.letters, p.letterId, 'Brief');
      if (find(s.appointments, l.appointmentId, 'Termin').status === 'cancelled') fail('Brief eines abgesagten Termins kann nicht freigegeben werden', 409, 'APPOINTMENT_CANCELLED');
      // R13 Schleife 2 (RA2-3): zuerst der eigentliche Grund (veraltet), dann „bereits freigegeben“.
      const staleReason = letterStaleReason(s, l);
      if (staleReason) fail(`${staleReason.text} (Brief nicht freigegeben)`, 409, 'LETTER_STALE', {reason: staleReason});
      if (l.status === 'approved') fail('Brief bereits freigegeben', 409, 'ALREADY_APPROVED');
      for (const section of l.sections) text(section.text, 'Briefabschnitt');
      l.history.push(letterRevision(l, userId, at));
      Object.assign(l, {version: l.version + 1, status: 'approved', approvedBy: userId, approvedAt: at, updatedAt: at});
      patientId = l.patientId;
      message = 'Arztbrief ärztlich freigegeben.';
      break;
    }
    case 'correctService': {
      requireDoctor(user);
      only(p, ['appointmentId', 'serviceId', 'verdict', 'note'], 'correctService');
      const a = find(s.appointments, p.appointmentId, 'Termin');
      if (a.status === 'cancelled') fail('Termin ist abgesagt', 409, 'APPOINTMENT_CANCELLED');
      const patient = find(s.patients, a.patientId, 'Fall');
      const service = caseServices(patient, a).find(x => x.id === p.serviceId);
      if (!service) fail('Leistung gehört nicht zu diesem Fall', 400, 'INVALID_SERVICE');
      if (!CORRECTION_VERDICTS.includes(p.verdict)) fail(`verdict muss ${CORRECTION_VERDICTS.join(' oder ')} sein`, 400, 'INVALID_PAYLOAD');
      if (p.verdict === 'bestätigt' && !(s.serviceCorrections ?? []).some(c => c.appointmentId === a.id && c.serviceId === service.id)) fail('Es gibt keine Korrektur, die bestätigt werden könnte', 409, 'NO_CORRECTION');
      if (p.note !== undefined && (typeof p.note !== 'string' || p.note.trim().length > MAX_REMARK_LENGTH)) fail(`note darf höchstens ${MAX_REMARK_LENGTH} Zeichen haben`, 400, 'INVALID_PAYLOAD');
      for (const key of LIST_DEFAULTS) if (!Array.isArray(s[key])) s[key] = [];
      const note = typeof p.note === 'string' && p.note.trim() ? p.note.trim() : null;
      s.serviceCorrections = [...s.serviceCorrections.filter(c => !(c.appointmentId === a.id && c.serviceId === service.id)),
        {id: id('corr'), appointmentId: a.id, patientId: a.patientId, serviceId: service.id, verdict: p.verdict, ...(note ? {note} : {}), actorId: userId, at}];
      // Gespeicherte Abrechnung erneut prüfen, ohne Positionen zu verändern: der Konflikt wird sichtbar.
      const record = s.billing.find(b => b.appointmentId === a.id);
      if (record) record.check = checkBilling(record.items, {patient, appointment: a, catalog: record.catalog, corrections: s.serviceCorrections.filter(c => c.appointmentId === a.id)});
      patientId = a.patientId;
      // Diktierte Leistungen werden ohne Wortlaut genannt (Ereignisse enthalten nie Transkripttext).
      message = `Leistungsdokumentation korrigiert: ${service.dictated ? `diktierte Leistung (Aussage ${service.sourceId.split(':').pop()})` : `„${service.label}“`} – ${p.verdict}.`;
      break;
    }
    case 'findServices': {
      const target = findingsTarget(s, user, p);
      if (target.unchanged) return state;
      patientId = target.patient.id;
      let items;
      let provider;
      if (target.mode === 'claude') {
        const found = internal?.trustedFindings;
        if (!found || typeof found !== 'object') fail('KI-Auswertungen werden ausschließlich vom lokalen Serverdienst erzeugt.', 503, 'AI_UNAVAILABLE');
        items = fromAi(() => {
          const request = canonicalRequest(target.patient, target.appointment.id);
          if (found.patientId !== request.caseId) throw new AiError('KI-Ausgabe verworfen: Ergebnis gehört nicht zu diesem Fall. Es wurde nichts gespeichert.', 502, 'AI_INVALID_OUTPUT');
          // Nur die kanonischen Quellen dieses Kontakts gehen an das Modell; gespeichert werden nur Aussagen dazu.
          return validateFindings({items: found.items}, request.sources).filter(item => target.availableIds.includes(item.sourceId));
        });
        provider = typeof found.provider === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(found.provider) ? found.provider : 'unknown';
        message = `KI-Auswertung (Claude) der synthetischen Notizen: ${items.length} Leistungsaussage(n); ärztliche Prüfung erforderlich.`;
      } else {
        // Simulation: strukturierte Leistungen des Seeds, deren Quelle vorliegt; kein Modellaufruf.
        const sources = new Map(target.patient.sources.map(x => [x.id, x]));
        items = (target.patient.services ?? []).filter(x => target.availableIds.includes(x.sourceId))
          .map(x => ({label: x.label, status: x.status, quote: null, sourceId: x.sourceId}));
        provider = 'local-rules';
        message = `Simulierte Leistungsauswertung aus den vorliegenden Quellen: ${items.length} Leistungsaussage(n); kein Modellaufruf.`;
      }
      for (const key of LIST_DEFAULTS) if (!Array.isArray(s[key])) s[key] = [];
      const record = {appointmentId: target.appointment.id, patientId, mode: target.mode, provider, generatedAt: at, version: (target.existing?.version ?? 0) + 1, items};
      s.serviceFindings = [...s.serviceFindings.filter(f => f.appointmentId !== target.appointment.id), record];
      extra = {mode: target.mode};
      break;
    }
    case 'recordDictation': {
      requireDoctor(user);
      only(p, ['appointmentId', 'dictationId'], 'recordDictation');
      const a = find(s.appointments, p.appointmentId, 'Termin');
      if (a.status === 'cancelled') fail('Termin ist abgesagt', 409, 'APPOINTMENT_CANCELLED');
      // Ein Diktat dokumentiert einen stattgefundenen Kontakt: erst ab dem Arztkontakt (auch als Nachdiktat danach).
      if (!['in_consultation', 'aftercare', 'completed'].includes(a.status)) fail('Ein Diktat ist erst ab dem Arztkontakt möglich; der Besuch hat noch nicht begonnen.', 409, 'VISIT_NOT_STARTED');
      const sample = DICTATIONS.find(entry => entry.id === p.dictationId);
      if (!sample || sample.patientId !== a.patientId) fail('Diktat gehört nicht zu diesem Fall', 400, 'INVALID_DICTATION');
      for (const key of LIST_DEFAULTS) if (!Array.isArray(s[key])) s[key] = [];
      // Höchstens ein offener Entwurf je Termin: ein älterer, noch nicht übernommener Entwurf wird verworfen (ohne Wortlaut).
      for (const old of s.dictations.filter(d => d.appointmentId === a.id && d.status === 'entwurf')) {
        delete old.transcript; delete old.structured; delete old.history;
        old.decisions = (old.decisions ?? []).map(({statementId, decision, ref, at: decidedAt, actorId}) => ({statementId, decision, ...(ref ? {ref} : {}), at: decidedAt, actorId}));
        Object.assign(old, {status: 'verworfen', discardedAt: at, discardedBy: userId, replacedBy: true});
      }
      const record = {
        id: id('dict'), appointmentId: a.id, patientId: a.patientId, dictationId: sample.id, provider: 'synthetic', transcript: sample.transcript,
        structured: structureTranscript(sample.transcript), mode: 'local-rules', provenance: {provider: 'local-rules', generatedAt: at},
        version: 1, status: 'entwurf', decisions: [], history: [], createdAt: at, actorId: userId
      };
      s.dictations.push(record);
      patientId = a.patientId;
      // Ereignisse nennen nie den Wortlaut des Diktats.
      message = `Synthetisches Diktat erfasst und lokal strukturiert: ${record.structured.statements.length} Aussage(n), ${record.structured.review.length} Prüfhinweis(e).`;
      extra = {dictationRecordId: record.id};
      break;
    }
    case 'structureDictation': {
      const target = dictationTarget(s, user, p);
      if (target.unchanged) return state;
      const record = target.record;
      let structured;
      let provenance;
      if (target.mode === 'claude') {
        const trusted = internal?.trustedStructure;
        if (!trusted || typeof trusted !== 'object') fail('KI-Strukturierungen werden ausschließlich vom lokalen Serverdienst erzeugt.', 503, 'AI_UNAVAILABLE');
        structured = fromAi(() => {
          const request = canonicalDictation(record);
          if (trusted.dictationId !== request.dictationId) throw new AiError('KI-Ausgabe verworfen: Ergebnis gehört nicht zu diesem Diktat. Es wurde nichts gespeichert.', 502, 'AI_INVALID_OUTPUT');
          const checked = validateDictationStructure({statements: trusted.statements}, request.transcript);
          return {...structureFromModel(request.transcript, checked.statements), discarded: (Array.isArray(trusted.discarded) ? trusted.discarded.length : 0) + checked.discarded.length};
        });
        provenance = {
          provider: typeof trusted.provider === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(trusted.provider) ? trusted.provider : 'unknown',
          generatedAt: typeof trusted.generatedAt === 'string' && !Number.isNaN(Date.parse(trusted.generatedAt)) ? trusted.generatedAt : at,
          discarded: structured.discarded
        };
        delete structured.discarded;
        message = `Diktat über Claude strukturiert: ${structured.statements.length} Aussage(n), ${provenance.discarded} verworfen; ärztliche Prüfung erforderlich.`;
      } else {
        structured = structureTranscript(record.transcript);
        provenance = {provider: 'local-rules', generatedAt: at};
        message = `Diktat lokal neu strukturiert: ${structured.statements.length} Aussage(n); kein Modellaufruf.`;
      }
      record.history = [...(record.history ?? []), dictationRevision(record, userId, at)];
      Object.assign(record, {structured, mode: target.mode, provenance, version: record.version + 1, decisions: []});
      patientId = record.patientId;
      extra = {mode: target.mode, dictationRecordId: record.id};
      break;
    }
    case 'applyDictation': {
      requireDoctor(user);
      only(p, ['dictationRecordId', 'decisions'], 'applyDictation');
      const record = find(s.dictations ?? [], p.dictationRecordId, 'Diktat');
      if (record.status === 'verworfen') fail('Das Diktat wurde verworfen.', 409, 'DICTATION_DISCARDED');
      const a = find(s.appointments, record.appointmentId, 'Termin');
      if (a.status === 'cancelled') fail('Termin ist abgesagt', 409, 'APPOINTMENT_CANCELLED');
      if (!Array.isArray(p.decisions) || !p.decisions.length || p.decisions.length > MAX_DICTATION_DECISIONS) fail(`decisions muss eine Liste mit 1 bis ${MAX_DICTATION_DECISIONS} Einträgen sein`, 400, 'INVALID_PAYLOAD');
      const statements = new Map(record.structured.statements.map(statement => [statement.id, statement]));
      const previous = new Map((record.decisions ?? []).map(d => [d.statementId, d]));
      const seen = new Set();
      const decisions = p.decisions.map(input => {
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['statementId', 'decision', 'text', 'section'].includes(key))) fail('Ungültige Entscheidung', 400, 'INVALID_PAYLOAD');
        const statement = statements.get(input.statementId) ?? fail('Aussage gehört nicht zu diesem Diktat', 400, 'INVALID_PAYLOAD');
        if (seen.has(statement.id)) fail('Jede Aussage nur einmal entscheiden', 400, 'INVALID_PAYLOAD');
        seen.add(statement.id);
        if (!DICTATION_DECISIONS.includes(input.decision)) fail(`decision muss ${DICTATION_DECISIONS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
        if (previous.get(statement.id) && previous.get(statement.id).decision !== 'abgelehnt') fail('Diese Aussage wurde bereits übernommen.', 409, 'ALREADY_APPLIED');
        if (input.section !== undefined && !DICTATION_SECTION_KEYS.includes(input.section)) fail('Unbekannter Diktatabschnitt', 400, 'INVALID_PAYLOAD');
        if (input.section !== undefined && input.decision !== 'geändert') fail('section nur bei decision „geändert“', 400, 'INVALID_PAYLOAD');
        if (input.decision === 'geändert' && (typeof input.text !== 'string' || !input.text.trim() || input.text.trim().length > MAX_DICTATED_TEXT)) fail(`Geänderter Text muss 1 bis ${MAX_DICTATED_TEXT} Zeichen haben`, 400, 'INVALID_PAYLOAD');
        if (input.decision === 'geändert' && (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(input.text) || /\p{Cf}/u.test(input.text))) fail('Geänderter Text enthält Steuer- oder Formatzeichen', 400, 'INVALID_PAYLOAD');
        if (input.decision !== 'geändert' && input.text !== undefined) fail('text nur bei decision „geändert“', 400, 'INVALID_PAYLOAD');
        const section = input.section ?? statement.section;
        const wording = input.decision === 'geändert' ? input.text.trim() : statementWording(statement);
        return {statement, decision: input.decision, section, wording, ref: `dictation:${record.id}:${statement.id}`, changed: input.decision === 'geändert', sectionChanged: input.section !== undefined && input.section !== statement.section};
      });
      const applied = decisions.filter(d => d.decision !== 'abgelehnt');
      const counts = {document: 0, findings: 0, services: 0, tasks: 0};
      const documentAdditions = new Map();
      a.dictatedFindings = Array.isArray(a.dictatedFindings) ? a.dictatedFindings : [];
      a.dictatedServices = Array.isArray(a.dictatedServices) ? a.dictatedServices : [];
      let reopened = false;
      // Runde 13 (AA-4): diktierte Wiedervorstellung „in N Wochen“ wird ein Folgetermin-Vorschlag am Besuch (ärztlich zu übernehmen).
      const proposalFrom = (d, interval) => {
        if (a.followUpProposal && a.followUpProposal.status !== 'verworfen') return;
        a.followUpProposal = {id: id('fvorschlag'), text: d.wording.slice(0, 200), interval, window: proposalWindow(a.date, interval, s.settings.demoDate), typeId: 'followup', ref: d.ref, status: 'vorschlag', createdAt: at, origin: R13_ORIGIN};
      };
      for (const d of applied) {
        if (d.section === 'procedere') { const interval = parseFollowUpInterval(d.wording); if (interval) proposalFrom(d, interval); }
      }
      for (const d of applied) {
        if (d.section === 'aufgabe') {
          const interval = parseFollowUpInterval(d.wording);
          if (interval) proposalFrom(d, interval);
          s.tasks.push({id: id('task'), patientId: a.patientId, appointmentId: a.id, title: text(d.wording, 'Aufgabe', 250), assigneeId: 'mfa-1', status: 'open', dueTime: '', createdAt: at, dictatedRef: d.ref,
            ...(interval && a.followUpProposal?.status === 'vorschlag' ? {followUpProposalId: a.followUpProposal.id} : {})});
          if (interval && a.followUpProposal?.status === 'vorschlag') a.followUpProposal.taskId = s.tasks.at(-1).id;
          counts.tasks++;
          reopened = reopenCompletedVisit(s, a.id, userId, at, 'task') || reopened;
          continue;
        }
        const leistungStatus = d.section === 'leistung' ? (d.changed || d.sectionChanged ? serviceStatus(d.wording) : (d.statement.status ?? serviceStatus(d.wording))) : null;
        const target = targetFor(d.section, leistungStatus);
        documentAdditions.set(target, [...(documentAdditions.get(target) ?? []), d]);
        if (d.section === 'diagnose') {
          const mapped = mapDictatedFinding(d.wording, {heading: d.changed || d.sectionChanged ? undefined : d.statement.heading});
          if (mapped.status) {
            a.dictatedFindings.push({id: id('dfind'), text: text(diagnosisLabel(d.wording), 'Diagnosetext', 200), status: mapped.status, side: LATERALITIES.includes(mapped.side) ? mapped.side : 'nicht dokumentiert', ref: d.ref});
            counts.findings++;
          }
        }
        if (d.section === 'leistung') {
          const status = d.changed || d.sectionChanged ? serviceStatus(d.wording) : (d.statement.status ?? serviceStatus(d.wording));
          const details = dictatedServiceDetails(d.wording);
          // Mehrere Leistungen in einem Satz (Runde 6, U3): je Schlüssel ein Eintrag mit eigenem Status, gemeinsamer Belegstelle.
          const parts = mapDictatedServices(d.wording);
          const entries = parts.length ? parts.map(part => ({kind: part.kind, status: part.status ?? status ?? null, segment: part.segment, details: part.details})) : [{kind: null, status: status ?? null, segment: null, details}];
          for (const entry of entries) {
            // Angaben je Satzteil (Region, Seite, Ebenen …); bei einer Leistung im Satz die des ganzen Satzes.
            const own = entries.length > 1 ? (entry.details ?? {}) : {...details, ...(entry.details ?? {})};
            a.dictatedServices.push({id: id('dsvc'), label: text(d.wording, 'Leistung', 300), status: entry.status, ...(entry.kind ? {kind: entry.kind} : {}), ...(entry.segment && entries.length > 1 ? {segment: text(entry.segment, 'Leistung', 300)} : {}),
              ...(Object.keys(own).length ? {details: own} : {}), ...(resultMissingOf(d, entry, applied) ? {resultMissing: true} : {}), ref: d.ref, dictatedAt: at});
            counts.services++;
          }
        }
      }
      // Widersprüchliche Angaben zur selben Leistung (Runde 6, U10): erbracht und verneint/historisch nebeneinander → Prüfbedarf,
      // nichts wird stillschweigend umgebucht. Eine bestätigte Abrechnung dieses Termins wird als „zu prüfen“ markiert.
      // Widerspruch nur bei gleicher Leistung an derselben Stelle (KI-Review Abrechnung 12): rechtes und linkes Knie widersprechen
      // sich nicht; fehlt Region oder Seite in einer Aussage, passt sie zu jeder.
      const withKind = a.dictatedServices.filter(x => x.kind);
      const same = (x, y, field) => !x.details?.[field] || !y.details?.[field] || x.details[field] === y.details[field];
      const opposed = (x, y) => (x.status === 'erbracht' && ['verneint', 'historisch'].includes(y.status)) || (y.status === 'erbracht' && ['verneint', 'historisch'].includes(x.status));
      for (const entry of withKind) {
        const conflict = withKind.some(other => other !== entry && other.kind === entry.kind && same(entry, other, 'region') && same(entry, other, 'side') && opposed(entry, other));
        if (conflict) entry.conflict = 'widerspruechlich'; else delete entry.conflict;
      }
      const billingRecord = (s.billing ?? []).find(b => b.appointmentId === a.id);
      if (billingRecord && counts.services) {
        billingRecord.needsReview = {at, reason: 'Leistungsdokumentation nach der Bestätigung geändert (Diktat)'};
        // Gespeicherte Prüfung auf die neue Dokumentationslage bringen; die Auswahl selbst bleibt unverändert (ärztliche Entscheidung).
        const billingPatient = s.patients.find(x => x.id === a.patientId);
        billingRecord.check = checkBilling(billingRecord.items, {patient: billingPatient, appointment: a, catalog: billingRecord.catalog, corrections: (s.serviceCorrections ?? []).filter(c => c.appointmentId === a.id)});
      }
      if (documentAdditions.size) {
        const doc = documentForDictation(s, a, userId, at, {mode: 'dictation', provider: record.mode, generatedAt: at});
        doc.sections = doc.sections.map(section => {
          const additions = documentAdditions.get(section.key);
          if (!additions) return section;
          const addition = additions.map(d => d.wording).join('\n');
          // Manuelles bleibt erhalten: angehängt, nie ersetzt; nur der Platzhalter „Nicht angegeben.“ weicht.
          const base = section.text?.trim() === MISSING_TEXT ? '' : (section.text ?? '');
          return {...section, text: text(base ? `${base}\n${addition}` : addition, 'Dokumentabschnitt'), needsSourceReview: true, humanEdited: true, dictated: [...(section.dictated ?? []), ...additions.map(d => d.ref)]};
        });
        counts.document = [...documentAdditions.values()].flat().length;
        reopened = reopenCompletedVisit(s, a.id, userId, at, 'documentation') || reopened;
      }
      const decided = new Map((record.decisions ?? []).map(d => [d.statementId, d]));
      for (const d of decisions) {
        decided.set(d.statement.id, {statementId: d.statement.id, decision: d.decision, ...(d.changed ? {text: d.wording} : {}), ...(d.sectionChanged ? {section: d.section} : {}), ...(d.decision !== 'abgelehnt' ? {ref: d.ref} : {}), at, actorId: userId});
      }
      record.decisions = [...decided.values()];
      if (applied.length) record.status = 'übernommen';
      patientId = a.patientId;
      message = `Diktat geprüft: ${applied.length} Aussage(n) übernommen, ${decisions.length - applied.length} abgelehnt (Dokument ${counts.document}, Diagnosen ${counts.findings}, Leistungen ${counts.services}, Aufgaben ${counts.tasks}).${counts.document ? ' Neue Entwurfsfassung; Freigabe erforderlich.' : ''}${reopened ? ' Besuch zurück in der Nachsorge.' : ''}`;
      extra = {dictationRecordId: record.id, ...(reopened ? {appointmentId: a.id, reopened: true} : {})};
      break;
    }
    case 'discardDictation': {
      requireDoctor(user);
      only(p, ['dictationRecordId'], 'discardDictation');
      const record = find(s.dictations ?? [], p.dictationRecordId, 'Diktat');
      if (record.status === 'verworfen') return state;
      // Nur Metadaten bleiben; Transkript, Struktur, Fassungen und Wortlaute der Entscheidungen werden entfernt.
      delete record.transcript;
      delete record.structured;
      delete record.history;
      record.decisions = (record.decisions ?? []).map(({statementId, decision, ref, at: decidedAt, actorId}) => ({statementId, decision, ...(ref ? {ref} : {}), at: decidedAt, actorId}));
      Object.assign(record, {status: 'verworfen', discardedAt: at, discardedBy: userId});
      patientId = record.patientId;
      message = 'Diktat verworfen; Transkript und Strukturierung entfernt.';
      extra = {dictationRecordId: record.id};
      break;
    }
    case 'checkVisitPoint': {
      // Runde 10 (SD3-4/5/7), R11 Schwester (M11-3/M11-15/M11-16): ein Punkt der gemeinsamen Checkliste eines Termins – abgehakt (optional
      // mit kurzer Antwort `value`, z. B. „nein“ oder „ja – Wirkstoff …“), bewusst übersprungen (mit Grund) oder wieder offen. Organisatorisch;
      // kein Befund, keine ärztliche Entscheidung. Ersetzt den gleichnamigen Zweig in src/portal-actions.mjs (dort nicht mehr erreichbar).
      only(p, ['appointmentId', 'key', 'state', 'reason', 'value'], 'checkVisitPoint');
      const appt = find(s.appointments, p.appointmentId, 'Termin');
      if (appt.status === 'cancelled') fail('Der Termin ist abgesagt.', 409, 'INVALID_ACTION');
      const pts = VP.visitPoints(s, appt);
      const point = typeof p.key === 'string' ? pts.all.find(x => x.key === p.key) : null;
      if (!point) fail('Unbekannter Punkt zu diesem Termin.', 400, 'INVALID_PAYLOAD');
      if (!VP.POINT_STATES.includes(p.state)) fail(`state muss ${VP.POINT_STATES.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const reason = p.reason === undefined || p.reason === '' ? null : text(p.reason, 'Grund', VP.MAX_SKIP_REASON);
      if (p.state === 'uebersprungen' && !reason) fail('Bitte einen Grund für das Überspringen angeben.', 400, 'INVALID_PAYLOAD');
      const value = p.value === undefined || p.value === null || p.value === '' ? null : text(p.value, 'Antwort', VP.MAX_POINT_VALUE);
      if (value && p.state !== 'erledigt') fail('Eine Antwort gehört nur zu einem erledigten Punkt.', 400, 'INVALID_PAYLOAD');
      const prev = appt.visitChecks?.[p.key] ?? null;
      if ((prev?.state ?? 'offen') === p.state && (prev?.reason ?? null) === reason && (prev?.value ?? null) === value) return state;
      appt.visitChecks = {...(appt.visitChecks ?? {})};
      if (p.state === 'offen') delete appt.visitChecks[p.key];
      else appt.visitChecks[p.key] = {state: p.state, by: userId, at, ...(reason ? {reason} : {}), ...(value ? {value} : {})};
      const after = VP.visitPoints(s, appt);
      let note = '';
      if (after.intake) {
        const prepOpen = after.prep.filter(x => x.state === 'offen').length;
        for (const t of s.tasks.filter(t => t.intakeId === after.intake.id && t.portalTask === 'prep')) {
          if (after.prep.length && !prepOpen && t.status !== 'done') { t.status = 'done'; t.closedNote = 'alle Punkte der Voranamnese erledigt'; note = ' Vorbereitungsaufgabe erledigt.'; }
          else if (prepOpen && t.status === 'done' && t.closedNote === 'alle Punkte der Voranamnese erledigt') { t.status = 'open'; delete t.closedNote; note = ' Vorbereitungsaufgabe wieder offen.'; }
          // M11-15: der erste Haken setzt die Aufgabe „in Arbeit“ (kein eigener Schritt „Beginnen“).
          else if (prepOpen && t.status === 'open' && p.state !== 'offen') t.status = 'in_progress';
        }
      }
      const word = {erledigt: 'erledigt', uebersprungen: 'übersprungen', offen: 'wieder offen'}[p.state];
      // M11-16: organisatorischer Kurztitel statt „Vorbereitungspunkt“; nie die Antwort, nie medizinischer Wortlaut.
      patientId = appt.patientId;
      message = `Vorbereitungspunkt ${VP.pointLogLabel(point)} ${word} (Termin ${appt.start}).${note}`;
      extra = {appointmentId: appt.id, key: p.key};
      break;
    }
    case 'decideSighting': {
      // R11 Schwester (M11-1): Die Sichtung „heute“ einer Voranamnese schließt Dr. Demo mit einer von drei Entscheidungen. Die Schwester
      // bekommt daraus ihren nächsten Schritt als eigene Aufgabe (oder den Vermerk „Termin bleibt“). Keine automatische Entscheidung.
      requireDoctor(user);
      only(p, ['intakeId', 'decision', 'note'], 'decideSighting');
      const intake = find(s.intakes ?? [], p.intakeId, 'Vorgang');
      if (intake.kind !== 'voranamnese') fail('Eine Sichtung gibt es nur zu einer Voranamnese.', 409, 'INVALID_ACTION');
      if (!SIGHTING_DECISIONS[p.decision]) fail(`decision muss ${Object.keys(SIGHTING_DECISIONS).join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const note = p.note === undefined || p.note === null || p.note === '' ? null : text(p.note, 'Hinweis', MAX_SIGHTING_NOTE);
      const sightTasks = s.tasks.filter(t => t.intakeId === intake.id && (String(t.portalTask || '').startsWith(SIGHT_PREFIX) || t.portalTask === 'urgent'));
      if (!sightTasks.length && !intake.sighting) fail('Zu diesem Vorgang ist keine Sichtung offen.', 409, 'NO_SIGHTING');
      const label = SIGHTING_DECISIONS[p.decision];
      const clock = nowClock(s, at);
      const person = s.patients.find(x => x.id === intake.patientId)?.name || [intake.identity?.firstName, intake.identity?.lastName].filter(Boolean).join(' ') || 'Patient';
      const previous = intake.sighting ?? null;
      intake.sighting = {decision: p.decision, label, note, by: userId, at, ...(previous ? {previous: {decision: previous.decision, by: previous.by, at: previous.at}} : {})};
      intake.history = [...(intake.history ?? []), {at, actor: 'praxis', actorId: userId, action: 'decideSighting', decision: p.decision}];
      intake.updatedAt = at;
      for (const t of sightTasks) if (t.status !== 'done') { t.status = 'done'; t.closedNote = `Sichtung: ${label} (Dr. Demo ${clock})`; }
      // R13 Schleife 1 (RA1-1): Die Sichtungsentscheidung erledigt die ärztliche Prüfung des Vorgangs mit (eine Handlung).
      for (const t of s.tasks) if (t.intakeId === intake.id && t.portalTask === 'doctor' && t.status !== 'done') { t.status = 'done'; t.closedNote = `mit der Sichtung erledigt (${label}, Dr. Demo ${clock})`; }
      if (intake.review?.doctor?.status === 'offen') {
        const entry = {by: userId, at, decision: 'sichtung', sighting: p.decision};
        intake.review.doctor = {status: 'bestaetigt', ...entry, history: [...(intake.review.doctor.history ?? []), entry]};
      }
      // Frühere Folgeaufgabe bei geänderter Entscheidung ablegen.
      for (const t of s.tasks) if (t.intakeId === intake.id && t.portalTask === SIGHT_FOLLOW && t.status !== 'done') { t.status = 'done'; t.closedNote = 'Entscheidung zur Sichtung geändert'; }
      let followTask = null;
      if (p.decision !== 'termin_bleibt') {
        // Frist: in einer halben Stunde (Praxisraster); nach Sprechstundenende der nächste Praxistag, eine halbe Stunde nach Beginn.
        const endMin = minutesOfClock(s.settings.dayEnd) ?? 17 * 60;
        const soon = gridUp(nowOf(s, at).minutes + 30);
        const nextDay = soon > endMin ? nextWorkingDay(s.settings.demoDate) : null;
        const dueMin = nextDay ? gridUp((minutesOfClock(s.settings.dayStart) ?? 8 * 60) + 30) : soon;
        followTask = {id: id('task'), ...(intake.patientId ? {patientId: intake.patientId} : {}), assigneeId: 'mfa-1', status: 'open', createdAt: at, kind: 'portal', source: 'portal',
          portalTask: SIGHT_FOLLOW, intakeId: intake.id, sightingDecision: p.decision, dueTime: clockOfMinutes(dueMin), ...(nextDay ? {dueDate: nextDay} : {}),
          title: p.decision === 'heute_einbestellen'
            ? `${person} anrufen: heute einbestellen (Entscheidung Dr. Demo, ${clock})`
            : `${person} zurückrufen (Entscheidung Dr. Demo, ${clock})`,
          ...(note ? {detail: `Hinweis von Dr. Demo: ${note}`} : {})};
        s.tasks.push(followTask);
        intake.taskIds = [...new Set([...(intake.taskIds ?? []), followTask.id])];
      }
      patientId = intake.patientId;
      message = `Sichtung entschieden: ${label}.${followTask ? ' Folgeaufgabe für die Schwester angelegt.' : ' Kein Anruf nötig.'}`;
      extra = {intakeId: intake.id, decision: p.decision, ...(followTask ? {taskId: followTask.id} : {})};
      break;
    }
    case 'setDemoOptions': {
      only(p, ['options'], 'setDemoOptions');
      if (s.settings.workspace !== 'demo' || !s.settings.demo) fail('Es ist kein Demo-Arbeitsbereich aktiv.', 409, 'NOT_IN_DEMO');
      if (!p.options || typeof p.options !== 'object' || Array.isArray(p.options) || Object.keys(p.options).some(key => key !== 'aiFault')) fail('options akzeptiert nur aiFault', 400, 'INVALID_PAYLOAD');
      if (p.options.aiFault !== undefined && typeof p.options.aiFault !== 'boolean') fail('aiFault muss true oder false sein', 400, 'INVALID_PAYLOAD');
      s.settings.demo = {...s.settings.demo, options: {...(s.settings.demo.options ?? {}), ...p.options}};
      message = `Demo-Option gesetzt: KI-Ausfall ${s.settings.demo.options.aiFault ? 'simuliert' : 'aufgehoben'}.`;
      break;
    }
    case 'addFeedback': {
      only(p, ['kind', 'text', 'scenario', 'step'], 'addFeedback');
      if (!FEEDBACK_KINDS.includes(p.kind)) fail(`Art muss ${FEEDBACK_KINDS.join(', ')} sein`, 400, 'INVALID_FEEDBACK');
      if (typeof p.text !== 'string' || !p.text.trim() || p.text.trim().length > 1000) fail('Feedbacktext muss 1 bis 1000 Zeichen haben', 400, 'INVALID_FEEDBACK');
      if (p.scenario !== undefined && !DEMO_SCENARIO_KEYS.includes(p.scenario)) fail('Unbekanntes Szenario', 400, 'INVALID_FEEDBACK');
      if (p.step !== undefined && (typeof p.step !== 'string' || !p.step.trim() || p.step.length > 80)) fail('step muss 1 bis 80 Zeichen haben', 400, 'INVALID_FEEDBACK');
      for (const key of LIST_DEFAULTS) if (!Array.isArray(s[key])) s[key] = [];
      s.feedback.push({id: id('feedback'), at, actorId: userId, ...(p.scenario !== undefined ? {scenario: p.scenario} : {}), ...(p.step !== undefined ? {step: p.step.trim()} : {}), kind: p.kind, text: p.text.trim()});
      // Das Ereignis nennt nur die Art, nie den Wortlaut.
      message = `Feedback erfasst (Art: ${p.kind}).`;
      break;
    }
    case 'resetDemo':
      // Im Demo-Arbeitsbereich wird nur die Demodatei mit demselben Szenario neu aufgesetzt (alle Rollen).
      // Der Praxisstand wird nur durch die Arztrolle zurückgesetzt; der Store sichert ihn vorher als Datei.
      if (state.settings.workspace !== 'demo') requireDoctor(user);
      // R13 Schleife 2 (RM2-5): resetDemo {at: 'HH:MM'} baut den Praxisstand zu dieser Uhrzeit (Demo-Uhr fest), z. B. Tagesbeginn 07:45.
      only(p, ['at'], 'resetDemo');
      if (p.at !== undefined && p.at !== null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(p.at)) fail('at als HH:MM', 400, 'INVALID_PAYLOAD');
      if (p.at && state.settings.workspace === 'demo') fail('Ein Stand zu einer Uhrzeit ist nur im Praxisstand möglich.', 409, 'INVALID_ACTION');
      s = state.settings.workspace === 'demo' ? createDemoSeed(state.settings.demo?.scenario ?? 'A', at) : p.at ? seedAtClock(createSeed({clock: p.at}), p.at) : createSeed();
      message = state.settings.workspace === 'demo' ? 'Synthetischer Demostand zurückgesetzt.' : `Synthetischer Praxisstand zurückgesetzt${p.at ? ` – Stand um ${p.at} (Demo-Uhr fest)` : ''}; der vorherige Stand wurde als Sicherung abgelegt.`;
      break;
    default: {
      if (PHONE_ACTIONS.includes(type) || HANDOVER_ACTIONS.includes(type) || FOLLOWUP_ACTIONS.includes(type) || PORTAL_ACTIONS.includes(type) || REGISTRATION_ACTIONS.includes(type) || PRESCRIPTION_ACTIONS.includes(type)
        || PRACTICE_ACTIONS.includes(type) || CERTIFICATE_ACTIONS.includes(type)) {
        for (const key of LIST_DEFAULTS) if (!Array.isArray(s[key])) s[key] = [];
        const ctx = makeCtx(user, userId, at, internal);
        const handler = PHONE_ACTIONS.includes(type) ? applyPhoneAction : HANDOVER_ACTIONS.includes(type) ? applyHandoverAction : FOLLOWUP_ACTIONS.includes(type) ? applyFollowUpAction
          : REGISTRATION_ACTIONS.includes(type) ? applyRegistrationAction : PRESCRIPTION_ACTIONS.includes(type) ? applyPrescriptionAction
          : PRACTICE_ACTIONS.includes(type) ? applyPracticeAction : CERTIFICATE_ACTIONS.includes(type) ? applyCertificateAction : applyPortalAction;
        const before = new Set((s.tasks ?? []).map(t => t.id));
        const result = handler(s, ctx, type, p);
        if (result.unchanged) return state;
        alignPortalDueTimes(s, before);
        ({patientId, message} = result);
        extra = result.extra ?? {};
        break;
      }
      fail('Unbekannte Aktion');
    }
  }

  s.version = state.version + 1;
  // R13 Schleife 2 (RB2-09): Uhr-Ereignisse tragen die neue Demo-Uhr (Chronologie springt nicht).
  if (type === 'setDemoClock' || type === 'resetDemo') at = demoStamp(s);
  // Ereignisse enthalten nur Typ, Modus und Kurzmeldung, niemals Prompts oder Modellantworten.
  s.events.unshift({id: id('event'), at, actorId: userId, type, ...(patientId ? {patientId} : {}), message, ...extra});
  if (s.events.length > MAX_EVENTS) s.events.length = MAX_EVENTS;
  return s;
}

// ---------------------------------------------------------------- Patientenportal (Seed v10)

// Patientenaktion (POST /api/patient/actions). session: {patientId|null, tokens:[intakeToken aus Kopfzeile]}; ein
// intakeToken im Payload zählt zusätzlich. expectedVersion ist optional. Ergebnis {state, extra, removedUploads}:
// unveränderter Stand (gleiches Objekt), wenn nichts gespeichert werden muss (z. B. offerSlots). Ereignisse nennen
// nur Typ und Kurzmeldung (Akteur 'portal'), nie Freitexte, Schlüssel oder Rufnummern.
export function applyPatientActionState(state, session = {}, action = {}, internal = {}) {
  if (!action || typeof action !== 'object' || Array.isArray(action)) fail('Ungültige Eingabe');
  const {type, payload = {}, expectedVersion} = action;
  if (expectedVersion !== undefined && expectedVersion !== state.version) fail('Der Stand wurde zwischenzeitlich geändert. Bitte aktualisieren.', 409, 'VERSION_CONFLICT');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('Ungültige Eingabe');
  if (!PATIENT_ACTIONS.includes(type) && !(type === 'addUpload' && internal.upload)) fail('Unbekannte Aktion');
  const s = structuredClone(state);
  for (const key of LIST_DEFAULTS) if (!Array.isArray(s[key])) s[key] = [];
  const at = now();
  const removedUploads = pruneDrafts(s, at);
  const access = accessOf(session, typeof payload.intakeToken === 'string' ? [payload.intakeToken] : []);
  const ctx = {user: null, userId: PORTAL_ACTOR, at, fail, find, id, text, time, only, validateAppointment, reopenCompletedVisit, internal,
    requireDoctor: () => fail('Nur die Arztrolle darf diese Aktion ausführen.', 403, 'FORBIDDEN')};
  const before = new Set((s.tasks ?? []).map(t => t.id));
  const result = applyPatientAction(s, ctx, type, payload, access);
  alignPortalDueTimes(s, before);
  if (result.unchanged && !removedUploads.length) return {state, extra: result.extra ?? {}, removedUploads};
  s.version = state.version + 1;
  if (!result.unchanged) s.events.unshift({id: id('event'), at, actorId: PORTAL_ACTOR, type, ...(result.patientId ? {patientId: result.patientId} : {}), message: result.message, ...(result.extra?.intakeId ? {intakeId: result.extra.intakeId} : {})});
  if (s.events.length > MAX_EVENTS) s.events.length = MAX_EVENTS;
  return {state: s, extra: result.extra ?? {}, removedUploads};
}

// Vorprüfung für summarizePreparation (alle Praxisrollen, Runde 7): nur unveränderte Demo-Vorbereitungen aus dem Seed.
// simulateFailure (Demo) und der Demo-Schalter „KI-Ausfall“ scheitern vor jedem Modellaufruf.
export function preparePrepSummary(state, userId, action) {
  const {payload} = precheck(state, action);
  find(state.users, userId, 'Benutzer');
  const s = {...state, intakes: state.intakes ?? []};
  const target = prepSampleTarget(s, {fail, find, only}, payload);
  demoAiFault(state);
  if (target.simulateFailure) fail('KI-Ausfall simuliert (Demo). Die lokale Übersicht bleibt vollständig nutzbar.', 503, 'AI_UNAVAILABLE');
  return target;
}

// Vorprüfung für summarizeIntake im Claude-Modus (alle Praxisrollen): nur kanonische Beispielanliegen.
export function prepareIntakeSummary(state, userId, action) {
  const {payload} = precheck(state, action);
  find(state.users, userId, 'Benutzer');
  const s = {...state, intakes: state.intakes ?? []};
  const target = intakeSummaryTarget(s, {fail, find, only}, payload);
  if (!target) return null;
  demoAiFault(state);
  return target;
}
