// Patientenportal im Server (Vertrag: docs/API.md, Seed v10; Zuschnitt laut docs/UX-ROUND-4.md). Patientenaktionen
// (applyPatientAction, über /api/patient/actions) und Praxisaktionen (applyPortalAction, Delegation aus applyAction
// über ctx wie Telefon, Übergabe, Folgetermin). Regeln und Ableitungen stehen im geteilten Modul src/portal.mjs.
// Grundsätze: Zugriff nur mit Vorgangsschlüssel (intakeToken, gespeichert nur als SHA-256) oder Demo-Sitzung des
// zugeordneten Patienten; nie automatische Zusammenführung; Patientenangaben überschreiben nie Akte oder
// Dokumente; Aufgabentitel und Ereignisse ohne Freitexte, Rufnummern oder Namen; keine Modellaufrufe.
import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {addDays, availableSlots, checkSlot, nowOf, parseIsoDate, minutesOf} from './scheduling.mjs';
import {applyFollowUpAction, appointmentByToken, clientTokenOf, FOLLOWUP_OPEN, onAppointmentCancelled as followUpCancelled, onAppointmentMoved as followUpMoved, rememberToken} from './followup.mjs';
// Runde 12 (Paket S): Konten und Codes, simulierte Nachrichten, Testmodus, Anbieter-Schnittstelle der Buchung.
import * as AC from './accounts.mjs';
import * as MSG from './messages.mjs';
import * as TR from './test-run.mjs';
import {bookingProviderOf} from './booking-provider.mjs';
import {hoursSummary} from './portal-rules.mjs';
import {canonicalSample, validateIntakeSummary} from './ai.mjs';
import {DEMO_PORTAL_RULES, nextOpening, practiceOpenInfo} from './portal-rules.mjs';
import {DEMO_PHONE_RULES} from './phone-rules.mjs';
import {locationLabel, mainLocation, zoneById} from './bodymap.mjs';
import {HYPOTHESIS_NOTE_STATUSES} from './decision-aid.mjs';
import * as P from './portal.mjs';
import * as PP from './prep-paths.mjs';
import * as AN from './anamnesis.mjs';
import {buildPrepIntakes, PREP_APPOINTMENTS, PREP_PATIENTS, prepSamples} from './prep-seed.mjs';
import {validatePrepSummary} from './ai.mjs';
import {SURGERY_LABELS, SURGERY_NOTE_MAX, SURGERY_STATUSES} from './op-hints.mjs';
import {imagingOf, r10SummarySections} from './prep-r10.mjs';
import * as VP from './visit-points.mjs';

export const PATIENT_ACTIONS = Object.freeze(['startIntake', 'updateIntake', 'submitIntake', 'offerSlots', 'bookFromIntake', 'requestAppointment', 'requestCallback', 'withdrawIntake',
  'askQuestion', 'reportChange', 'prepareVisit', 'requestFollowUp', 'changeAppointment', 'resendManageCode', 'sendDocuments',
  'startPreparation', 'updatePreparation', 'confirmPreparation', 'reopenPreparation', 'discardPreparation',
  // Runde 12 (Paket S): Mein Termin (direkt außerhalb der Frist), simuliertes Konto. switchPerson ändert nur die Sitzung (server.mjs).
  'cancelAppointment', 'rescheduleAppointment', 'createAccount', 'requestLoginCode']);
// addUpload nur über POST /api/patient/upload (Store mit geprüftem Dateiinhalt), nie über /api/patient/actions.
export const INTERNAL_PATIENT_ACTIONS = Object.freeze(['addUpload']);
export const MAX_PREP_SNAPSHOTS = 20;
export const PORTAL_ACTIONS = Object.freeze(['setPrepDemoClock', 'reviewIntake', 'linkIntake', 'createPatientFromIntake', 'doctorReviewIntake', 'reviewUpload', 'summarizeIntake', 'replyIntake', 'closeIntake', 'correctIntakeLocation', 'noteHypothesis', 'confirmIntakeItems', 'notePreAnamnesis', 'resetPrepDemo', 'summarizePreparation', 'markSurgery', 'resetTestRun']);
// Zeitfenster der ärztlichen Entscheidung (Übergabe an das Team): Demo-Wortlaut, fachlich zu prüfen.
export const DOCTOR_TIMEFRAMES = Object.freeze({heute: 'heute', morgen: 'bis morgen', diese_woche: 'diese Woche', regulaer: 'regulärer Termin'});
export const CLOSE_OUTCOMES = Object.freeze(['beantwortet', 'rueckruf_erledigt', 'telefonisch_geklaert', 'doppelt', 'abgesagt', 'sonstiges']);
export const PORTAL_SOURCE = 'portal';
export const PORTAL_ACTOR = 'portal';
const MAX_OFFERS = 6;
const MAX_QUESTION = 400;
const MAX_CHANGE = 600;
const MAX_NOTE = 500;
const MAX_ITEM = 120;
const DUPLICATE_HOURS = 24;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,128}$/;

// ---------------------------------------------------------------- Schlüssel und Zugriff

export const hashToken = token => createHash('sha256').update(String(token)).digest('hex');
export const newIntakeToken = () => randomBytes(24).toString('base64url');
const sameHash = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
export const validToken = token => typeof token === 'string' && TOKEN_PATTERN.test(token);

// Zugriff: {patientId|null, tokens:[intakeToken…]} → mit Hashes. Ungültige Tokens werden ignoriert.
export function accessOf(session = {}, extraTokens = []) {
  const tokens = [...(session.tokens ?? []), ...extraTokens].filter(validToken).slice(0, 20);
  // Runde 12: ownerId = angemeldete Person (patientId = aktive Person, z. B. das Kind), kind = Sitzungsart, expired = abgelaufene Sitzung.
  // Prüfschleife 2 (RT2-5): expiredKind = Art der abgelaufenen Sitzung (Rückweg in details.relogin).
  return {patientId: session.patientId ?? null, ownerId: session.ownerId ?? session.patientId ?? null, kind: session.kind ?? null, expired: session.expired === true,
    expiredKind: session.expired === true ? session.expiredKind ?? null : null, tokenHashes: [...new Set(tokens.map(hashToken))]};
}
export const ownsIntake = (intake, access) => Boolean((access.patientId && intake.patientId === access.patientId) || access.tokenHashes.some(hash => sameHash(hash, intake.tokenHash)));

const rulesOf = s => s.settings.portalRules ?? DEMO_PORTAL_RULES;
const phoneRulesOf = s => s.settings.phoneRules ?? DEMO_PHONE_RULES;
const typeOf = (s, typeId) => (s.settings.appointmentTypes ?? []).find(t => t.id === typeId) ?? null;
const lists = s => { for (const key of ['intakes', 'uploads', 'requests', 'tasks', 'patients', 'appointments', 'accounts', 'messages']) if (!Array.isArray(s[key])) s[key] = []; };

// ---------------------------------------------------------------- Prüfschleife 1 (RP1-1, RP1-11): Personen des Kontos, Vorgeschichte

// Angemeldete Person und ihre Angehörigen: [{patient, relation}].
function accountPersons(s, ownerId) {
  const owner = s.patients.find(x => x.id === ownerId);
  if (!owner) return [];
  return [{patient: owner, relation: 'selbst'}, ...(owner.dependents ?? []).map(d => ({patient: s.patients.find(x => x.id === d.patientId), relation: d.relation === 'kind' ? 'kind' : 'andere'})).filter(x => x.patient)];
}
const personView = entry => ({id: entry.patient.id, name: entry.patient.name, birthDate: entry.patient.birthDate ?? null, relation: entry.relation});
// Person des Kontos, an die ein Vorgang „Termin zuerst“ gebunden ist (sonst null: neue Person oder Gast).
function personOfIntake(s, intake) {
  if (!intake?.sessionRef || !intake.patientId) return null;
  const entry = accountPersons(s, intake.sessionRef.ownerId).find(x => x.patient.id === intake.patientId);
  return entry ? personView(entry) : null;
}
// Vorgeschichte: nur stattgefundene Termine (Behandlung läuft, Nachsorge, abgeschlossen oder vor dem Testtag und nicht abgesagt).
function historyOf(s, patientId) {
  const visits = s.appointments.filter(a => a.patientId === patientId && a.status !== 'cancelled' && (['completed', 'aftercare', 'in_consultation'].includes(a.status) || a.date < s.settings.demoDate));
  return {treated: visits.length > 0, lastVisitDate: visits.map(a => a.date).sort().at(-1) ?? null};
}
// „Für mich“ ist die angemeldete Person (ownerId), nie die gerade aktive. personId wird gegen die Personen des Kontos geprüft.
function resolvePerson(s, ctx, access, personId) {
  if (!access.patientId) ctx.fail('Für diese Aktion ist eine Anmeldung nötig.', 401, 'PATIENT_SESSION');
  const ownerId = access.ownerId ?? access.patientId;
  if (typeof personId !== 'string') ctx.fail('personId: Kennung einer Person Ihres Kontos', 400, 'INVALID_PAYLOAD');
  return accountPersons(s, ownerId).find(x => x.patient.id === personId) ?? ctx.fail('Kein Zugriff auf diese Person.', 403, 'NOT_OWNER');
}
// Vorbelegte Felder unterhalb von identity (auch verschachtelt: representative.name) zurücksetzen.
function clearIdentityField(intake, field) {
  const path = field.slice(9).split('.');
  let target = intake.identity;
  for (const key of path.slice(0, -1)) { if (!target?.[key] || typeof target[key] !== 'object') return; target = target[key]; }
  target[path.at(-1)] = null;
}
function bindPerson(s, intake, entry, ownerId) {
  for (const field of intake.prefilled ?? []) if (field.startsWith('identity.')) clearIdentityField(intake, field);
  intake.patientId = entry.patient.id;
  prefill(intake, entry.patient);
  intake.identity.bookedFor = entry.relation;
  intake.sessionRef = {ownerId, patientId: entry.patient.id};
  intake.personHistory = historyOf(s, entry.patient.id);
  if (!intake.personHistory.treated) intake.identity.sameConcern = null;
  prefillRepresentative(s, intake);
}
// Prüfschleife 2 (RT2-2, WCAG 3.3.7): Bucht ein Konto für das eigene Kind bzw. eine andere Person (angehörige Person des Kontos oder neue Person),
// ist die buchende Person die angemeldete. Name und Verhältnis werden aus dem Konto vorbelegt (prefilled, änderbar), statt sie erneut zu verlangen.
// Verhältnis: Kind → „Mutter oder Vater“, sonst „Andere Vertrauensperson“. Ein Gast (ohne Sitzung) gibt beides weiter selbst an.
const REPRESENTATIVE_RELATION = Object.freeze({kind: 'elternteil', andere: 'andere'});
const REPRESENTATIVE_FIELDS = Object.freeze(['identity.representative.name', 'identity.representative.relation']);
function prefillRepresentative(s, intake) {
  const bookedFor = intake?.identity?.bookedFor;
  if (!intake?.sessionRef || !bookedFor || bookedFor === 'selbst' || intake.submittedAt) return false;
  const owner = s.patients.find(x => x.id === intake.sessionRef.ownerId);
  if (!owner?.name) return false;
  const rep = intake.identity.representative && typeof intake.identity.representative === 'object' ? intake.identity.representative : {name: null, relation: null};
  const filled = [];
  if (!rep.name) { rep.name = owner.name; filled.push(REPRESENTATIVE_FIELDS[0]); }
  if (!rep.relation) { rep.relation = REPRESENTATIVE_RELATION[bookedFor] ?? 'andere'; filled.push(REPRESENTATIVE_FIELDS[1]); }
  intake.identity.representative = rep;
  if (filled.length) intake.prefilled = [...new Set([...(intake.prefilled ?? []), ...filled])];
  return filled.length > 0;
}
function unbindPerson(intake, keep = {}) {
  for (const field of intake.prefilled ?? []) if (field.startsWith('identity.') && !REPRESENTATIVE_FIELDS.includes(field) && !Object.prototype.hasOwnProperty.call(keep, field)) clearIdentityField(intake, field);
  intake.patientId = null;
  intake.prefilled = [];
  delete intake.personHistory;
  intake.identity.sameConcern = null;
}
// „Begonnen“ gibt es nur im Testmodus (echter Tag und echte Uhrzeit, RT1-4); im festen Demotag bleibt der Tag maßgeblich.
function startedOf(s, a, at) {
  if (!TR.testRunActive(s)) return false;
  const now = nowOf(s, at);
  return a.date < now.date || (a.date === now.date && minutesOf(a.start) <= now.minutes);
}

function sessionPatient(s, ctx, access) {
  if (!access.patientId) ctx.fail('Bitte melden Sie sich an oder öffnen Sie Ihren Termin mit dem Buchungscode.', 401, 'PATIENT_SESSION');
  return s.patients.find(p => p.id === access.patientId) ?? ctx.fail('Bitte melden Sie sich erneut an.', 401, 'PATIENT_SESSION');
}
function intakeFor(s, ctx, p, access) {
  if (!access.patientId && !access.tokenHashes.length) ctx.fail('Sitzung oder Vorgangsschlüssel erforderlich.', 401, 'PATIENT_SESSION');
  const intake = typeof p.intakeId === 'string' ? s.intakes.find(i => i.id === p.intakeId) : null;
  if (!intake) ctx.fail('Anliegen nicht gefunden', 404, 'NOT_FOUND');
  if (!ownsIntake(intake, access)) ctx.fail('Kein Zugriff auf dieses Anliegen.', 403, 'NOT_OWNER');
  return intake;
}

// ---------------------------------------------------------------- Vorgang

const history = (ctx, actor, action, extra = {}) => ({at: ctx.at, actor, ...(actor === 'praxis' ? {actorId: ctx.userId} : {}), action, ...extra});
const isPlaceholder = (s, patientId) => Boolean(patientId && s.patients.find(p => p.id === patientId)?.placeholder);

function blankIntake(s, ctx, kind, patient, token, mode = null) {
  const rules = rulesOf(s);
  return {
    ...(mode ? {mode} : {}),
    id: ctx.id('intake'), tokenHash: hashToken(token), channel: PORTAL_SOURCE, kind, status: 'entwurf', patientId: patient?.id ?? null,
    identity: {returning: null, name: null, birthDate: null, insurance: null, accident: null, accidentDate: null, accidentPlace: null, contact: {preference: null},
      ...(mode === P.BOOKING_FIRST ? {bookedFor: 'selbst', sameConcern: null, representative: {name: null, relation: null}, reminders: {wanted: null, channel: null}, consents: {}} : {})},
    concern: {region: null, side: null, since: null, course: null, impairment: null, text: '', topic: null, urgentSigns: null, priorExams: null, priorTreatments: null,
      medications: {state: null}, allergies: {state: null}, conditions: {state: null}, unknown: []},
    path: null, suggestedType: null, flags: [], missing: [], questions: {asked: 0, max: rules.maxQuestions, askedFields: []}, summary: null,
    review: {team: {status: 'offen', by: null, at: null}, doctor: {status: 'nicht_erforderlich', by: null, at: null}, question: null},
    prefilled: [], taskIds: [], uploads: [], history: [history(ctx, 'patient', 'startIntake')], createdAt: ctx.at, updatedAt: ctx.at, submittedAt: null
  };
}

// Vorbelegung aus der Akte (Demo-Anmeldung): nur bestätigen oder korrigieren; die Akte selbst ändert sich nie.
function prefill(intake, patient, {region = false} = {}) {
  if (!patient) return;
  Object.assign(intake.identity, {name: patient.name, birthDate: patient.birthDate ?? null, insurance: ['GKV', 'PKV'].includes(patient.insurance) ? patient.insurance : null});
  intake.prefilled = ['identity.name', 'identity.birthDate', ...(intake.identity.insurance ? ['identity.insurance'] : [])];
  if (region) {
    const mapped = P.regionOfRecord(patient.bodyRegion);
    if (mapped) { intake.concern.region = mapped; intake.prefilled.push('concern.region'); }
    if (['rechts', 'links', 'beidseits'].includes(patient.laterality) && P.regionInfo(mapped)?.paired) { intake.concern.side = patient.laterality; intake.prefilled.push('concern.side'); }
  }
}

// Zweiter Vorgang mit gleichem Namen und Geburtsdatum binnen 24 Stunden: Flag doppelt am späteren Vorgang.
function duplicatesOf(s, intake) {
  const key = P.identityKey(intake.identity);
  const samePerson = other => (key && P.identityKey(other.identity) === key) || (intake.patientId && other.patientId === intake.patientId && !isPlaceholder(s, intake.patientId));
  const created = Date.parse(intake.createdAt);
  return s.intakes.filter(other => other.id !== intake.id && !['abgebrochen', 'erledigt'].includes(other.status) && other.submittedAt && samePerson(other)
    && other.kind === intake.kind
    && Math.abs(created - Date.parse(other.createdAt)) <= DUPLICATE_HOURS * 3600_000).map(other => other.id);
}

// Berechnete Felder neu ableiten. Eine Modellzusammenfassung bleibt nur, solange der Text unverändert ist.
function refresh(s, ctx, intake) {
  const patient = intake.patientId && !isPlaceholder(s, intake.patientId) && intake.prefilled?.length ? s.patients.find(p => p.id === intake.patientId) : null;
  const followUp = intake.followUpId ? (s.followUps ?? []).find(f => f.id === intake.followUpId) : null;
  const appointment = intake.relatedAppointmentId ? s.appointments.find(a => a.id === intake.relatedAppointmentId) : null;
  const previous = intake.summary;
  if (intake.kind === PP.PREP_KIND) { AN.projectMain(intake); prepContext(s, intake, appointment); }
  const derived = P.deriveIntake(intake, rulesOf(s), {phoneRules: phoneRulesOf(s), patient, followUp, appointment, duplicates: duplicatesOf(s, intake), uploads: intake.uploads.length, at: ctx.at});
  const typeLabel = typeOf(s, derived.suggestedType)?.label ?? null;
  derived.summary = P.summarize({...intake, ...derived}, rulesOf(s), {at: ctx.at, typeLabel, uploads: intake.uploads.length});
  Object.assign(intake, {path: derived.path, suggestedType: derived.suggestedType, flags: derived.flags, questions: derived.questions, missing: derived.missing,
    summary: previous?.mode === 'claude' && previous.basis === intake.concern.text ? previous : derived.summary});
  return intake.kind === PP.PREP_KIND ? PP.prepPlan(intake, {escalated: prepEscalated(intake)}) : derived.next;
}

// Eskaliert für den Fragepfad: Stufe 2 nach ärztlicher Sichtung ist beim Ergänzen wieder offen (O4, intake.escalation.reviewedBy).
const prepEscalated = intake => P.isEscalated(intake.flags) && !(intake.status === 'ergaenzung' && intake.escalation?.level === 'heute' && intake.escalation?.reviewedBy);
// Runde 8: Zielgruppe (Alter am Termintag, Geschlecht laut Akte), „ausgefüllt von“ bei Kindern, Warnwort im Freitext (R1b).
function prepContext(s, intake, appointment) {
  const patient = intake.patientId ? s.patients.find(p => p.id === intake.patientId) : null;
  intake.prep.audience = PP.audienceOf(intake.identity?.birthDate ?? patient?.birthDate ?? null, appointment?.date ?? s.settings.demoDate, patient?.gender ?? null);
  if (PP.isChild(intake) && !intake.prep.filledBy) intake.prep.filledBy = 'sorgeberechtigt';
  // Review M8-12: mit der Zusatzliste der Terminvorbereitung (nur Rückfrage R1b).
  // QA-Review Q8-1: über alle Freitextfelder der Vorbereitung; field nennt das Feld (nie den Wortlaut).
  const hit = P.prepTextUrgencyOf(intake, phoneRulesOf(s));
  intake.prep.textWarning = hit?.keyword ? {keyword: hit.keyword, field: hit.field} : null;
}
// Sprechzeiten und Uhrzeit (Runde 8, O4): Demo-Datum mit aktueller Serveruhrzeit; settings.portal.demoClock (nur Demo) überschreibt die Uhrzeit.
// QA-Review Q8-3: Uhrzeit in der Zeitzone der Sprechzeiten (hours.timezone, sonst Europe/Berlin), nicht in der Serverzeitzone.
export const clockIn = (at, timeZone = 'Europe/Berlin') => new Intl.DateTimeFormat('de-DE', {timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).format(new Date(at));
export function openInfoOf(s, at = new Date().toISOString()) {
  const clock = s.settings.portal?.demoClock ?? clockIn(at, s.settings.portal?.hours?.timezone ?? 'Europe/Berlin');
  return {...practiceOpenInfo(s.settings.portal?.hours ?? null, s.settings.demoDate, clock), clock, origin: s.settings.portal?.hours?.origin ?? null};
}

// Ärztliche Prüfung wieder offen, wenn sich der Vorgang nach einer Prüfung relevant ändert (Felder ohne Werte).
function reopenDoctor(intake, fields, ctx) {
  const doctor = intake.review.doctor;
  if (['bestaetigt', 'rueckfrage'].includes(doctor.status)) {
    intake.review.doctor = {...doctor, status: 'offen', reopenedAt: ctx.at, changedFields: [...new Set([...(doctor.changedFields ?? []), ...fields])]};
  } else if (doctor.status === 'nicht_erforderlich' && intake.submittedAt && P.needsDoctor(intake.flags)) {
    intake.review.doctor = {...doctor, status: 'offen'};
  }
  if (intake.review.team.status === 'geprueft') intake.review.team = {...intake.review.team, changedSince: true, changedFields: [...new Set([...(intake.review.team.changedFields ?? []), ...fields])]};
}

// Warnzeichen vor dem Absenden: Status eskaliert sofort; „verklickt“ (Warnzeichen zurückgenommen) → wieder Entwurf.
function escalationStatus(intake, ctx) {
  if (intake.submittedAt) return;
  if (P.isEscalated(intake.flags) && intake.status === 'entwurf') { intake.status = 'eskaliert'; if (intake.submittedAt) intake.escalatedOnce = true; intake.history.push(history(ctx, 'patient', 'warnzeichen')); }
  else if (!P.isEscalated(intake.flags) && intake.status === 'eskaliert') { intake.status = 'entwurf'; intake.history.push(history(ctx, 'patient', 'warnzeichenZurueckgenommen')); }
}

function editable(intake, ctx) {
  if (intake.status === 'ergaenzung') return;
  if (intake.status === 'abgebrochen') ctx.fail('Das Anliegen wurde zurückgezogen.', 409, 'INTAKE_WITHDRAWN');
  if (intake.submittedAt && intake.status !== 'rueckfrage') ctx.fail(intake.status === 'eskaliert' ? 'Das Anliegen wurde dringend weitergegeben und ist nicht mehr änderbar.' : 'Das Anliegen ist gesendet und nicht mehr änderbar. Schreiben Sie uns eine Frage, wenn etwas falsch ist.', 409, intake.status === 'eskaliert' ? 'INTAKE_ESCALATED' : 'INTAKE_SUBMITTED');
}

// Änderung übernehmen (Prüfung in src/portal.mjs); Fehler → 400 INVALID_PAYLOAD mit Feld und Grund (ohne Werte).
function patchOrFail(s, ctx, intake, values) {
  const {intake: next, changed, errors} = P.applyPatch(intake, values, {today: s.settings.demoDate});
  if (errors.length) ctx.fail(`Ungültige Angaben: ${errors.map(x => `${x.field ?? 'patch'} (${x.reason})`).join('; ')}`, 400, 'INVALID_PAYLOAD');
  Object.assign(intake, next);
  return changed;
}

// ---------------------------------------------------------------- Aufgaben (ohne Nutzdaten im Titel)

const TASK_TITLES = {
  review: 'Portal-Vorgang prüfen', urgent: 'Dringlich: Portal-Vorgang prüfen (fachlich zu prüfen)', doctor: 'Ärztliche Prüfung: Portal-Vorgang', open: 'Offene Angaben klären (Portal)',
  identity: 'Identität prüfen (Portal-Buchung)', callback: 'Rückruf (Portal)', question: 'Frage aus dem Portal beantworten', upload: 'Unterlage prüfen (Portal)',
  prep: 'Terminvorbereitung prüfen (Portal)', followup: 'Folgetermin-Wunsch aus dem Portal', change: 'Terminänderung prüfen (Portal)', changeShort: 'Kurzfristig: Terminänderung prüfen (Portal)',
  request: 'Terminwunsch aus dem Portal bearbeiten', callToday: 'Heute sichten bzw. anrufen: Warnzeichen unklar, neurologische Angaben, Bein/Gelenk dick oder warm, Unfall unklar oder frisch (Portal, KI-Festlegung R8)',
  handover: 'Übergabe vom Arzt: Termin vergeben (Portal)',
  // Runde 9 (R9-O): nach ärztlicher Markierung „OP-Beratung einplanen“; ohne Notiz und ohne Zusage an den Patienten.
  // R9-Review D9-13/O9-11: kurzer Titel; Ergänzung („Inhalt nicht vorwegnehmen …“) als detail unter „Mehr“.
  opBeratung: 'OP-Beratungstermin planen (ärztlich markiert) – kein Rückruf zugesagt'
};
// Zuständigkeit nach Rolle (MFA-KI-Review O7): Praxisaufgaben bei der Schwester (MFA); Arzt bei Prüfung (seit Seed v15 nur zwei Praxisrollen).
const ASSIGNEE = {upload: 'mfa-1', prep: 'mfa-1', doctor: 'doctor', opBeratung: 'mfa-1'};
function ensureTask(s, ctx, intake, key, {assigneeId = ASSIGNEE[key] ?? 'mfa-1', urgent = false, today = false, title = TASK_TITLES[key]} = {}) {
  const existing = s.tasks.find(t => t.intakeId === intake.id && t.portalTask === key);
  if (existing) {
    if (existing.status === 'done') existing.status = 'open';
    existing.title = title;
    if (intake.patientId && !existing.patientId) existing.patientId = intake.patientId;
    return existing;
  }
  // Dringliche Aufgaben: Frist „sofort“ (aktuelle Uhrzeit) und Dringlichkeitskennzeichen wie bei der Telefonassistenz.
  // today: Frist noch heute (zwei Stunden, spätestens 16:59; Demo-Annahme) ohne Dringlichkeitskennzeichen.
  const now = nowOf(s, ctx.at).minutes;
  const dueMinutes = Math.min(urgent ? now : now + 120, 17 * 60 - 1);
  const task = {id: ctx.id('task'), ...(intake.patientId ? {patientId: intake.patientId} : {}), title, assigneeId, status: 'open',
    dueTime: urgent || today ? `${String(Math.floor(dueMinutes / 60)).padStart(2, '0')}:${String(dueMinutes % 60).padStart(2, '0')}` : '', createdAt: ctx.at,
    kind: PORTAL_SOURCE, portalTask: key, intakeId: intake.id, source: PORTAL_SOURCE, ...(urgent ? {priority: 'dringlich'} : {})};
  s.tasks.push(task);
  intake.taskIds = [...new Set([...intake.taskIds, task.id])];
  return task;
}
const closeTasks = (s, intake, keys = null) => { for (const t of s.tasks) if (t.intakeId === intake.id && (!keys || keys.includes(t.portalTask))) t.status = 'done'; };

// Runde 8, Praxisreview A8-3/A8-6: Aufgaben der Terminvorbereitung je Anlass getrennt, mit konkreter Handlung und Rolle; kein Rückruf zugesagt.
// - Stufe 1/2 (Schwester): Arzt informieren bzw. heute vorlegen; ruft der Patient an, sofort durchstellen. Nennt den gezeigten Weg und den Eingang.
// - „heute sichten“ je Anlass (Schwester): Arzt informieren; Anruf beim Patienten nur nach ärztlicher Entscheidung.
// - Ärztliche Prüfung (Arzt) mit denselben Anlässen.
// Eingang außerhalb der Sprechzeiten → fällig zum nächsten Öffnungsbeginn (dueDate/dueTime). Nach ärztlicher Sichtung erledigt (Q8-2).
const SIGHT_PREFIX = 'sichtung:';
function prepTasks(s, ctx, intake, {urgent, level}) {
  const open = openInfoOf(s, ctx.at);
  const nextOpen = open.state === 'geschlossen' ? nextOpening(s.settings.portal?.hours ?? null, s.settings.demoDate, open.clock) : null;
  const inbound = `Eingang ${open.clock}${open.state === 'geschlossen' ? ' außerhalb der Sprechzeiten' : open.state === 'unbekannt' ? ', Sprechzeiten unbekannt' : ''}`;
  const due = nextOpen ? {dueDate: nextOpen.date, dueTime: nextOpen.time} : null;
  const place = (task, extra = {}) => { if (task && due && task.status === 'open' && !task.dueDate) Object.assign(task, due, extra); return task; };
  const reasons = AN.sightingReasons(intake);
  const escalation = AN.escalationReason(intake);
  if (urgent && level) {
    const route = PP.escalationRouteText({level: level.level, afterHours: level.afterHours, openState: intake.escalation?.shown?.openState ?? open.state});
    const title = level.level === 'sofort'
      ? `Stufe 1: Arzt sofort informieren und dokumentieren – Patient sah „${route}“ (${inbound}); kein Rückruf zugesagt`
      : `Stufe 2: Arzt heute vorlegen; ruft der Patient an, sofort durchstellen – Patient sah „${route}“ (${inbound}); kein Rückruf zugesagt`;
    place(ensureTask(s, ctx, intake, 'urgent', {urgent: true, title}));
  } else {
    // R10-Review DR10-6 (Fachgremium 4.3): Wünsche und Unterlagen als organisatorische Punkte der Schwester – ohne medizinischen Inhalt,
    // ohne Kontaktversprechen („Bescheinigungsvordruck bereitlegen“, „Vorbefund anfordern: Röntgen (länger her)“).
    // R10-Review DR2-4: Titel nennt immer den konkreten Auftrag (ohne Wunsch/Unterlagen: Stammdaten und Versicherung, administrativ).
    ensureTask(s, ctx, intake, 'prep', {title: AN.prepTaskTitle(intake)});
  }
  const current = new Set();
  // R10-Review DR10-7: eine Sichtungsaufgabe je Fall, die alle Anlässe nennt (vorher je Anlass eine Aufgabe).
  if (!urgent && reasons.length) {
    const key = `${SIGHT_PREFIX}fall`;
    current.add(key);
    place(ensureTask(s, ctx, intake, key, {assigneeId: 'mfa-1', today: true, title: `Sichtung heute: Arzt informieren – ${reasons.map(r => r.text).join('; ')}. Anruf beim Patienten nur nach ärztlicher Entscheidung (${inbound})`}));
  }
  for (const t of s.tasks) if (t.intakeId === intake.id && String(t.portalTask).startsWith(SIGHT_PREFIX) && !current.has(t.portalTask) && t.status !== 'done') { t.status = 'done'; t.closedNote = 'Anlass entfällt nach Änderung der Angaben'; }
  if (intake.review.doctor.status === 'offen') {
    const why = [escalation, ...reasons.map(r => r.text)].filter(Boolean);
    const title = why.length ? `Ärztliche Prüfung${urgent ? '' : ' heute'}: Terminvorbereitung – ${why.join('; ')}` : 'Ärztliche Prüfung: Terminvorbereitung';
    place(ensureTask(s, ctx, intake, 'doctor', {urgent, today: why.length > 0, title}));
  }
}

// ---------------------------------------------------------------- Anfrage im Eingang

const REQUEST_KINDS = ['beschwerden', 'unterlagen', 'folgetermin'];
const missingLabels = intake => [...new Set(intake.missing.map(m => m.label.slice(0, MAX_ITEM)))].slice(0, 10);
function ensureRequest(s, ctx, intake, {preference = null} = {}) {
  if (!intake.suggestedType) return null;
  let r = intake.requestId ? s.requests.find(x => x.id === intake.requestId) : null;
  if (!r) {
    r = {id: ctx.id('req-portal'), patientId: intake.patientId ?? null, type: intake.suggestedType, preferredTime: 'Flexibel',
      reason: `${P.kindLabel(intake.kind, rulesOf(s))}${intake.concern.region ? ` · ${intake.concern.region}` : ''} (Portal)`, status: 'pending', missing: [], createdAt: ctx.at, intakeId: intake.id, source: PORTAL_SOURCE};
    s.requests.push(r);
    intake.requestId = r.id;
  }
  if (r.status !== 'booked') r.missing = missingLabels(intake);
  if (preference) { r.preference = structuredClone(preference); r.preferredTime = P.preferredTimeOf(preference); }
  r.updatedAt = ctx.at;
  return r;
}

// ---------------------------------------------------------------- Absenden

// Gemeinsamer Abschluss für submitIntake, askQuestion, reportChange, prepareVisit, requestFollowUp, changeAppointment.
// enforceComplete: Pflichtangaben müssen beantwortet sein („weiß ich nicht“ zählt als Antwort).
function submit(s, ctx, intake, {enforceComplete = true, taskKey = 'review'} = {}) {
  refresh(s, ctx, intake);
  const blocking = P.blockingOf(intake.missing);
  if (enforceComplete && blocking.length) ctx.fail(`Es fehlen noch Angaben: ${blocking.map(m => m.label).join(', ')}.`, 409, 'INTAKE_INCOMPLETE');
  const resubmit = intake.status === 'rueckfrage';
  const urgent = P.isEscalated(intake.flags);
  intake.status = urgent ? 'eskaliert' : 'eingereicht';
  if (urgent) intake.escalatedOnce = true; // bleibt bestehen: keine Entwarnung durch spätere Änderungen (QA3 H1)
  intake.submittedAt ??= ctx.at;
  intake.updatedAt = ctx.at;
  if (resubmit) {
    intake.review.question = {...intake.review.question, open: false, answeredAt: ctx.at};
    if (intake.review.team.status === 'rueckfrage') intake.review.team = {...intake.review.team, status: 'offen'};
  }
  if (P.needsDoctor(intake.flags) && ['nicht_erforderlich', 'rueckfrage'].includes(intake.review.doctor.status)) intake.review.doctor = {...intake.review.doctor, status: 'offen'};
  refresh(s, ctx, intake);
  intake.history.push(history(ctx, 'patient', resubmit ? 'resubmitIntake' : 'submitIntake', {status: intake.status}));
  if (REQUEST_KINDS.includes(intake.kind)) ensureRequest(s, ctx, intake);
  // Veränderung nach der Behandlung: Frist noch heute, damit der Vorgang bei Abwesenheit des Arztes nicht liegen bleibt (KI-Review A5).
  // Runde 8 (O4): Terminvorbereitung mit Stufe am Vorgang und eigenem Aufgabentitel je Stufe (ohne Rückrufzusage).
  const level = urgent && intake.kind === PP.PREP_KIND ? PP.escalationLevelOf(intake) : null;
  // Praxisreview A8-5: festhalten, welche Empfehlung der Patient beim Senden sah (Stufe, Praxisstatus, Uhrzeit).
  if (level) {
    const open = openInfoOf(s, ctx.at);
    const shown = intake.escalation?.shown ?? {openState: open.state, clock: open.clock, date: s.settings.demoDate, route: PP.escalationRouteText({level: level.level, afterHours: level.afterHours, openState: open.state})};
    intake.escalation = {level: level.level, afterHours: level.afterHours, at: intake.escalation?.at ?? ctx.at, reviewedBy: intake.escalation?.reviewedBy ?? null, shown};
  }
  if (intake.kind === PP.PREP_KIND) prepTasks(s, ctx, intake, {urgent, level});
  else {
    ensureTask(s, ctx, intake, urgent ? 'urgent' : taskKey, {urgent, today: intake.kind === 'veraendert'});
    // Review M8-1: Hinweise „heute“ (needsCallToday) geben auch der ärztlichen Prüfung eine Frist heute.
    if (intake.review.doctor.status === 'offen') ensureTask(s, ctx, intake, 'doctor', {urgent, today: intake.kind === 'veraendert' || P.needsCallToday(intake, intake.flags)});
    if (P.needsCallToday(intake, intake.flags) && !urgent) ensureTask(s, ctx, intake, 'callToday', {today: true});
  }
  // Nur organisatorische Lücken werden Teamaufgaben; Anamnese-Angaben werden beim Termin erhoben (atVisit).
  if (intake.missing.some(m => (m.deferred || m.kind === 'klaeren') && !m.atVisit)) ensureTask(s, ctx, intake, 'open');
  // Doppelvorgänge in beide Richtungen kennzeichnen (R5): auch der ältere Vorgang erhält das Flag.
  for (const id of intake.flags.filter(f => f.code === 'doppelt').length ? duplicatesOf(s, intake) : []) { const other = s.intakes.find(i => i.id === id); if (other) refresh(s, ctx, other); }
  return {urgent};
}
// Prüfschleife 2 (RP2-2): Herkunft je übernommenem Feld der Vorbereitung. Aus der Buchung übernommen ist nicht dasselbe wie aus einer früheren
// Vorbereitung; die Oberfläche bildet den Hinweis aus reusedFrom.items bzw. reusedFrom.notice (nie „frühere Vorbereitung“ ohne source 'vorbereitung').
export const REUSE_SOURCES = Object.freeze({buchung: 'Aus Ihrer Buchung', terminanfrage: 'Aus Ihrer Terminanfrage', vorbereitung: 'Aus Ihrer früheren Vorbereitung'});
const upperFirst = text => (text ? text[0].toUpperCase() + text.slice(1) : text);
export function reuseNotice(items) {
  const sources = [...new Set(items.map(i => i.source))];
  const labels = source => items.filter(i => i.source === source).map(i => i.label);
  if (sources.length === 1) {
    const [source] = sources;
    const title = `${REUSE_SOURCES[source]} übernommen`;
    if (source === 'terminanfrage') return {title, text: 'Die Stelle, die Sie bei der Anfrage markiert haben, ist schon eingetragen. Bitte bestätigen oder ändern Sie sie.'};
    if (source === 'vorbereitung') return {title, text: `Schon eingetragen: ${labels(source).join(', ')}. Bitte prüfen Sie es am Ende.`};
    return {title, text: `${upperFirst(labels(source).join(', '))}. Sie können das unterwegs ändern.`};
  }
  return {title: 'Schon eingetragen', text: `${sources.map(source => `${REUSE_SOURCES[source]}: ${labels(source).join(', ')}.`).join(' ')} Sie können alles unterwegs ändern.`};
}
function addReused(intake, {field, source, from, label}) {
  const at = from.submittedAt ?? from.updatedAt;
  const prev = intake.prep.reusedFrom ?? {intakeId: from.id, at, fields: [], items: []};
  const items = [...(prev.items ?? []), {field, source, intakeId: from.id, at, label}];
  intake.prep.reusedFrom = {...prev, fields: [...(prev.fields ?? []), field], items, sources: [...new Set(items.map(i => i.source))], notice: reuseNotice(items)};
}
// Runde 12 (Z8): mit Vorgang zusätzlich „unified“ – derselbe Wortlaut und dieselben Stufen wie in der Terminvorbereitung (PP.prepEscalation),
// einzige Quelle für Buchung und Vorbereitung; testPhone ist die fiktive Testnummer (kein tel:-Ziel).
export const R12_ESCALATION_ORIGIN = 'KI-Festlegung R12, ärztliche Freigabe vor Patientenbetrieb ausstehend';
function escalationInfo(s, intake = null) {
  const escalation = phoneRulesOf(s).escalation ?? {};
  const base = {message: escalation.message ?? null, reviewStatus: escalation.reviewStatus ?? 'fachlich zu prüfen', portalNote: rulesOf(s).escalation?.portalNote ?? null,
    testPhone: s.settings.testRun?.phone ? {number: s.settings.testRun.phone, note: s.settings.testRun.phoneNote ?? null} : null};
  const level = intake ? PP.escalationLevelOf(intake) : null;
  if (!level) return base;
  const open = openInfoOf(s);
  const unified = PP.prepEscalation({...level, openState: open.state, closesAt: open.closesAt, phone: s.settings.portal?.phone ?? null});
  base.flow = escalationFlow(intake, level);
  // Runde 12 (Integration): Außerhalb der Terminvorbereitung gibt es noch keinen Termin, auf den man warten könnte – derselbe Wortlaut,
  // nur „einen Termin“ statt „Ihren Termin“. KI-Festlegung R12, ärztliche Freigabe ausstehend.
  if (unified && intake.kind !== PP.PREP_KIND) {
    const plain = text => String(text).replace(/auf Ihren Termin/g, 'auf einen Termin');
    return {...base, unified: {...unified, title: plain(unified.title), lines: (unified.lines ?? []).map(plain), origin: R12_ESCALATION_ORIGIN}};
  }
  return {...base, unified};
}
// Prüfschleife 1 (RP1-3, RP1-23): ein widerspruchsfreier Wortlaut für die drei Stellen rund um das Senden eines Vorgangs mit Warnzeichen –
// unter der Liste, am Sendeknopf, nach dem Senden. Nichts verspricht eine Weitergabe, bevor gesendet ist; nach „heute noch ansehen lassen“
// folgt nie „wenn es schlimmer wird“. KI-Festlegung R12, ärztliche Freigabe vor Patientenbetrieb ausstehend.
function escalationFlow(intake, level) {
  const id = intake.identity ?? {};
  const anonymous = !id.name && !id.contact?.email && !id.contact?.mobile && !id.contact?.phone;
  const sent = Boolean(intake.submittedAt);
  const sendNote = 'Die Praxis sieht Ihre Meldung erst, wenn sie sie öffnet. Einen Rückruf können wir nicht zusagen.';
  const step = PP.escalationDoneStep(level.level, level.afterHours);
  const mustDo = `Ja. ${step}`;
  // Prüfschleife 2 (RP2-10): nach dem Senden kein „Ja.“ ohne Frage und keine doppelten Sätze. Die Zeilen nennen den Schritt ohne „Ja.“;
  // Frage und Antwort stehen zusätzlich getrennt in afterSend.todo. Nennt der Schritt schon „sieht Ihre Meldung erst …“, entfällt das im Hinweis.
  const note = /sieht Ihre Meldung erst/.test(step) ? 'Einen Rückruf können wir nicht zusagen.' : sendNote;
  // Angegebene Warnzeichen (Code und Wortlaut der Liste), damit die Oberfläche den Grund nennen kann („Sie haben angegeben: …“).
  const signs = (intake.concern?.urgentSigns ?? []).filter(code => code && code !== 'keine' && code !== P.UNKNOWN)
    .map(code => ({code, label: P.PORTAL_FIELDS['concern.urgentSigns']?.options?.find(o => o.value === code)?.label ?? code}));
  return {sent, anonymous, beforeNext: 'Auf der nächsten Seite steht, was Sie jetzt tun.', sendLabel: 'Zusätzlich an die Praxis senden (ersetzt keinen Anruf)', sendNote,
    afterSend: {title: anonymous ? 'Ihre Meldung ist ohne Namen bei der Praxis angekommen.' : 'Ihre Meldung ist bei der Praxis.',
      lines: [...(anonymous ? ['Die Praxis kann Sie damit nicht erreichen.'] : []), note, step], todo: {question: 'Muss ich noch etwas tun?', answer: mustDo}},
    mustDo, step, signs, origin: R12_ESCALATION_ORIGIN};
}
const resultOf = (s, intake) => ({intakeId: intake.id, status: intake.status, statusWord: P.patientStatus(intake), booking: P.bookingCheck(intake, rulesOf(s)),
  afterSubmit: P.afterSubmitText(intake, rulesOf(s)), ...(P.isEscalated(intake.flags) ? {escalation: escalationInfo(s, intake)} : {})});
const requireSubmitted = (intake, ctx) => {
  if (intake.status === 'abgebrochen') ctx.fail('Das Anliegen wurde zurückgezogen.', 409, 'INTAKE_WITHDRAWN');
  if (!intake.submittedAt) ctx.fail('Bitte senden Sie das Anliegen zuerst ab.', 409, 'INTAKE_NOT_SUBMITTED');
};

// ---------------------------------------------------------------- Platzhalterfall und Fallanlage

const ageAt = (birthDate, demoDate) => {
  if (!parseIsoDate(birthDate)) return null;
  const [y, m, d] = birthDate.split('-').map(Number);
  const [Y, M, D] = demoDate.split('-').map(Number);
  return Y - y - (M < m || (M === m && D < d) ? 1 : 0);
};
// Neuer Fall aus Patientenangaben (nie Zusammenführung mit bestehenden Fällen). placeholder: aus einer Buchung ohne Zuordnung.
function patientFromIntake(s, ctx, intake, {placeholder}) {
  const name = intake.identity.name ?? 'Unbekannt (Portal)';
  const parts = name.split(/\s+/).filter(Boolean);
  const insurance = intake.identity.insurance === 'GKV' ? 'GKV' : intake.identity.insurance === 'PKV' || intake.identity.insurance === 'selbstzahler' ? 'PKV' : 'unklar';
  const patient = {
    id: ctx.id('syn-portal'), name, initials: parts.map(x => x[0]).join('').slice(0, 3).toUpperCase(), birthDate: intake.identity.birthDate ?? null, age: ageAt(intake.identity.birthDate, s.settings.demoDate),
    gender: 'nicht angegeben', synthetic: true, source: PORTAL_SOURCE, placeholder, identityVerified: false, insuranceConfirmed: false, intakeId: intake.id,
    caseTitle: placeholder ? 'Platzhalterfall · Patientenportal (Demo)' : 'Neuaufnahme · Patientenportal (Demo)',
    bodyRegion: intake.concern.region ?? 'nicht angegeben', laterality: intake.concern.side ?? 'nicht dokumentiert',
    summary: 'Aus einem Portal-Anliegen angelegt; Angaben stammen von der Patientin bzw. dem Patienten und sind ungeprüft.', history: '',
    documentedFacts: [], missingInfo: ['Identität und Versicherung am Empfang prüfen', ...(insurance === 'unklar' ? ['Versicherungsstatus laut Portal unklar'] : [])],
    // Versicherung laut Patient; Selbstzahler werden im Prototyp über den GOÄ-Katalog geführt (insuranceConfirmed:false).
    insurance, ...(intake.identity.insurance === 'selbstzahler' ? {selfPay: true} : {}), assessmentFindings: [], services: [], sources: [], createdAt: ctx.at,
    // Runde 12: erfundene Kontaktadresse, Erinnerungswunsch und „für wen“ aus der Buchung (für simulierte Nachrichten und Mein Termin).
    ...(intake.identity.contact?.email || intake.identity.contact?.mobile ? {contact: {...(intake.identity.contact.email ? {email: intake.identity.contact.email} : {}), ...(intake.identity.contact.mobile ? {mobile: intake.identity.contact.mobile} : {})}} : {}),
    ...(intake.identity.reminders?.wanted ? {reminders: {wanted: intake.identity.reminders.wanted, channel: intake.identity.reminders.channel ?? null}} : {}),
    ...(intake.identity.bookedFor ? {bookedFor: intake.identity.bookedFor} : {}),
    ...(intake.identity.bookedFor && intake.identity.bookedFor !== 'selbst' && intake.identity.representative?.name ? {representative: {...intake.identity.representative}} : {})
  };
  s.patients.push(patient);
  return patient;
}
// Vorgang einem Fall zuordnen: Anfrage, Aufgaben und Portal-Termine des Vorgangs ziehen mit (Konflikte → 409).
function moveIntakeTo(s, ctx, intake, patientId) {
  const from = intake.patientId;
  intake.patientId = patientId;
  for (const r of s.requests) if (r.intakeId === intake.id) r.patientId = patientId;
  for (const t of s.tasks) if (t.intakeId === intake.id) t.patientId = patientId;
  for (const a of s.appointments) {
    if (a.intakeId !== intake.id || a.patientId === patientId || !from || a.patientId !== from) continue;
    a.patientId = patientId;
    if (a.status !== 'cancelled') ctx.validateAppointment(s, a, a.id, {channel: 'staff'});
  }
}

// ---------------------------------------------------------------- Angebote

// Runde 12: Slotsuche über die Anbieter-Schnittstelle (src/booking-provider.mjs, lokal). paging {from, limit, perDay}: ohne perDay die bisherige
// Auswahl (auf verschiedene Tage verteilt, höchstens limit Zeiten); mit perDay je Tag bis zu perDay Zeiten mit mindestens einer Stunde Abstand.
function pagingOf(ctx, p) {
  const out = {from: null, limit: MAX_OFFERS, perDay: null};
  if (p.from !== undefined) { if (!parseIsoDate(p.from)) ctx.fail('from: JJJJ-MM-TT', 400, 'INVALID_PAYLOAD'); out.from = p.from; }
  if (p.limit !== undefined) { if (!Number.isInteger(p.limit) || p.limit < 1 || p.limit > 10) ctx.fail('limit: 1 bis 10', 400, 'INVALID_PAYLOAD'); out.limit = p.limit; }
  if (p.perDay !== undefined) { if (!Number.isInteger(p.perDay) || p.perDay < 1 || p.perDay > 6) ctx.fail('perDay: 1 bis 6', 400, 'INVALID_PAYLOAD'); out.perDay = p.perDay; }
  return out;
}
function slotsFor(s, ctx, {typeId, patientId, preference, window = null, ignoreBookingId = null, exclude = null, typeLabel: labelOverride = null, paging = {from: null, limit: MAX_OFFERS, perDay: null}}) {
  const now = nowOf(s, ctx.at);
  let from = s.settings.demoDate;
  for (const candidate of [preference?.earliest, window?.from, paging.from]) if (candidate && candidate > from) from = candidate;
  const slots = bookingProviderOf(s).findSlots(s, {typeId, patientId, from, to: window?.to ?? null, preference: preference?.daytime ? {daypart: preference.daytime} : null, ignoreBookingId, now, limit: 400})
    .filter(slot => !preference?.weekdays || preference.weekdays.includes(parseIsoDate(slot.date).weekday))
    .filter(slot => !exclude || !(slot.date === exclude.date && slot.start === exclude.start));
  let picked = [];
  let nextFrom = null;
  if (paging.perDay) {
    const days = [...new Set(slots.map(x => x.date))];
    for (const date of days.slice(0, paging.limit)) {
      let last = -Infinity;
      let count = 0;
      for (const slot of slots.filter(x => x.date === date)) {
        if (count >= paging.perDay || minutesOf(slot.start) - last < 60) continue;
        picked.push(slot); last = minutesOf(slot.start); count++;
      }
    }
    if (days.length > paging.limit) nextFrom = days[paging.limit];
  } else {
    const days = new Set();
    for (const slot of slots) if (picked.length < paging.limit && !days.has(slot.date)) { picked.push(slot); days.add(slot.date); }
    for (const slot of slots) if (picked.length < paging.limit && !picked.includes(slot)) picked.push(slot);
    const lastDay = picked.map(x => x.date).sort().at(-1);
    nextFrom = lastDay ? (slots.find(x => x.date > lastDay)?.date ?? null) : null;
  }
  const type = typeOf(s, typeId);
  const typeLabel = labelOverride ?? P.PATIENT_TYPE_LABELS[typeId] ?? type?.label;
  const offers = picked.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))
    .map(slot => ({date: slot.date, start: slot.start, end: slot.end, typeId, typeLabel, durationMinutes: type?.duration ?? null}));
  const groups = [];
  for (const o of offers) {
    let g = groups.at(-1);
    if (!g || g.date !== o.date) { g = {date: o.date, dateLabel: P.longDate(o.date), weekdayLabel: P.weekdayLabel(o.date), slots: []}; groups.push(g); }
    g.slots.push({start: o.start, end: o.end});
  }
  return {offers, groups, nextFrom, typeLabel: typeLabel ?? null, durationMinutes: type?.duration ?? null,
    typeSentence: typeLabel ? `Wir planen: ${typeLabel}${type?.duration ? `, etwa ${type.duration} Minuten` : ''}.` : null};
}
function offersFor(s, ctx, intake, preference, paging) {
  const followUp = intake.followUpId ? (s.followUps ?? []).find(f => f.id === intake.followUpId) : null;
  return slotsFor(s, ctx, {typeId: intake.suggestedType, patientId: intake.patientId, preference, window: followUp?.window ?? null, typeLabel: P.patientTypeLabelOf(intake), paging});
}
// Stunden bis zum Termin ab „jetzt“ (Testtag + Uhrzeit) und Fristen für Absage/Verschiebung (Telefonregelwerk, Demo: 24 Stunden).
function deadlineOf(s, a, at) {
  const now = nowOf(s, at);
  const hoursBefore = ((parseIsoDate(a.date).time - parseIsoDate(now.date).time) / 86400000) * 24 + (minutesOf(a.start) - now.minutes) / 60;
  const cancel = phoneRulesOf(s).cancel?.minHoursBefore ?? 0;
  const reschedule = phoneRulesOf(s).reschedule?.minHoursBefore ?? 0;
  return {hoursBefore, cancel, reschedule, canCancel: hoursBefore >= cancel, canReschedule: hoursBefore >= reschedule};
}
// Teamaufgabe „zur Kenntnis“ nach einer direkten Absage oder Verschiebung durch die Patientin (ohne Nutzdaten im Titel).
function noticeTask(s, ctx, a, key, title) {
  s.tasks.push({id: ctx.id('task'), patientId: a.patientId, title, assigneeId: 'mfa-1', status: 'open', dueTime: '', createdAt: ctx.at, kind: PORTAL_SOURCE, portalTask: key, source: PORTAL_SOURCE, relatedAppointmentId: a.id});
}
// Runde 12 (Z1): Im Modus „Termin zuerst“ senden bookFromIntake, requestAppointment und requestCallback den Vorgang implizit ab.
// Vorher: Angaben zur Person und ein Kontaktweg (409 IDENTITY_INCOMPLETE mit details.missing), Kenntnisnahme des Datenschutzhinweises (409 PRIVACY_REQUIRED).
const IDENTITY_LABELS = {'identity.name': 'Name', 'identity.birthDate': 'Geburtsdatum', 'identity.representative.name': 'Ihr eigener Name', 'identity.representative.relation': 'Ihr Verhältnis zur Person', 'identity.contact': 'E-Mail-Adresse oder Mobilnummer'};
function privacyAck(s, ctx, target, value) {
  if (value !== undefined && typeof value !== 'boolean') ctx.fail('privacyAck muss true oder false sein', 400, 'INVALID_PAYLOAD');
  if (target.privacy?.version) return target.privacy;
  if (value !== true) ctx.fail('Bitte bestätigen Sie, dass Sie den Datenschutzhinweis zur Kenntnis genommen haben.', 409, 'PRIVACY_REQUIRED');
  return {version: s.settings.testRun?.privacy?.version ?? 'demo-1', at: ctx.at};
}
function implicitSubmit(s, ctx, intake, p) {
  if (!P.isBookingFirst(intake) || intake.submittedAt) return false;
  if (intake.status === 'abgebrochen') ctx.fail('Das Anliegen wurde zurückgezogen.', 409, 'INTAKE_WITHDRAWN');
  const missing = P.bookingIdentityMissing(intake);
  if (missing.length) ctx.fail(`Es fehlen noch Angaben: ${missing.map(f => IDENTITY_LABELS[f] ?? f).join(', ')}.`, 409, 'IDENTITY_INCOMPLETE', {missing});
  intake.identity.consents = {...(intake.identity.consents ?? {}), privacy: privacyAck(s, ctx, intake.identity.consents ?? {}, p.privacyAck)};
  if (!intake.identity.contact.preference) intake.identity.contact.preference = 'portal';
  // Erinnerungsweg muss zu einer angegebenen Adresse passen; sonst der vorhandene Weg.
  const r = intake.identity.reminders;
  if (r?.wanted === 'ja') r.channel = r.channel === 'sms' && intake.identity.contact.mobile ? 'sms' : r.channel === 'email' && intake.identity.contact.email ? 'email' : intake.identity.contact.email ? 'email' : 'sms';
  submit(s, ctx, intake);
  return true;
}
// Zustimmung zum Kostenhinweis (PKV/Selbstzahler) als eigene Handlung, auch nach dem Absenden. Ergebnis: geändert?
function giveConsent(s, ctx, intake, value) {
  if (value === undefined) return false;
  if (typeof value !== 'boolean') ctx.fail('consent muss true oder false sein', 400, 'INVALID_PAYLOAD');
  if (!intake.path?.consentText || intake.path.consentGiven === value) return false;
  intake.path = {...intake.path, consentGiven: value};
  intake.history.push(history(ctx, 'patient', 'consent', {given: value}));
  refresh(s, ctx, intake);
  return true;
}
const preferenceOf = (ctx, value) => {
  const errors = P.preferenceErrors(value);
  if (errors.length) ctx.fail(errors.join('; '), 400, 'INVALID_PAYLOAD');
  return value ? structuredClone(value) : null;
};

// Prüfschleife 2 (RT2-5): Rückweg nach Sitzungsende je Art der beendeten Sitzung (server.mjs liefert access.expiredKind).
export const SESSION_RELOGIN = Object.freeze({guest: 'code', account: 'email', persona: 'testAccount', demo: 'demo'});
const SESSION_EXPIRED_TEXT = Object.freeze({
  guest: 'Ihre Sitzung ist abgelaufen. Bitte öffnen Sie Ihren Termin mit Buchungscode und Geburtsdatum erneut; Ihre Eingaben auf dieser Seite bleiben erhalten.',
  default: 'Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an; Ihre Eingaben auf dieser Seite bleiben erhalten.'
});

// ---------------------------------------------------------------- Patientenaktionen

// Ergebnis {patientId?, message, extra, unchanged?}. extra geht an die Patientin (nie ins Ereignis).
// Runde 12 (Z6): Im Testmodus erhält alles, was eine Patientenaktion neu anlegt, das Kennzeichen test:true.
export function applyPatientAction(s, ctx, type, p = {}, access) {
  lists(s);
  // Abgelaufene Sitzung: eigener Code, damit die Oberfläche „Wieder anmelden“ an Ort und Stelle anbieten kann (J12-19).
  // Prüfschleife 1 (RT1-7): auch „kein Zugriff“ ist nach Sitzungsende ein Sitzungsende (Gast in der Vorbereitung: der Vorgang gehört zur Sitzung) → 401 SESSION_EXPIRED.
  const lost = code => code === 'PATIENT_SESSION' || code === 'NOT_OWNER';
  // Prüfschleife 2 (RT2-5): Jede Sitzungsfrage trägt details {session: 'expired'|'missing', relogin, inputKept: true}, damit die Kurzwege
  // („Unterlagen senden“, „Nach einer Behandlung“, Verschieben als Gast) dieselbe Ablaufansicht zeigen statt „versuchen Sie es noch einmal“
  // oder „kein Termin frei“. relogin: 'code' (Gast: Buchungscode + Geburtsdatum), 'email' (Konto), 'testAccount' (Kürzel), 'demo', null (unbekannt).
  const details = (code, extra) => ({...(extra ?? {}), session: code === 'SESSION_EXPIRED' ? 'expired' : 'missing', relogin: SESSION_RELOGIN[access?.expiredKind] ?? null, inputKept: true});
  const inner = {...ctx, fail: (message, status, code, extra) => {
    if (access?.expired && lost(code)) return ctx.fail(SESSION_EXPIRED_TEXT[access?.expiredKind] ?? SESSION_EXPIRED_TEXT.default, 401, 'SESSION_EXPIRED', details('SESSION_EXPIRED', extra));
    if (code === 'PATIENT_SESSION' || code === 'SESSION_EXPIRED') return ctx.fail(message, status, code, details(code, extra));
    return ctx.fail(message, status, code, extra);
  }};
  const before = TR.snapshotIds(s);
  const result = applyPatientActionCore(s, inner, type, p, access);
  TR.markNewAsTest(s, before);
  return result;
}
function applyPatientActionCore(s, ctx, type, p = {}, access) {
  const rules = rulesOf(s);
  switch (type) {
    case 'startIntake': {
      ctx.only(p, ['kind', 'patientId', 'mode', 'personId'], 'startIntake');
      const kind = P.normalizeKind(p.kind);
      if (p.mode !== undefined && (p.mode !== P.BOOKING_FIRST || kind !== 'beschwerden')) ctx.fail(`mode: nur ${P.BOOKING_FIRST} mit kind beschwerden`, 400, 'INVALID_PAYLOAD');
      if (!kind || ['folgetermin', 'termin_aendern', 'voranamnese'].includes(kind)) ctx.fail(`kind muss ${[...rules.kinds.map(k => k.code), ...Object.keys(P.KIND_ALIASES)].join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      if (p.patientId !== undefined && p.patientId !== access.patientId) ctx.fail(access.patientId ? 'Anliegen nur für die eigene Demo-Anmeldung.' : 'Für die Zuordnung ist eine Demo-Anmeldung nötig.', access.patientId ? 403 : 401, access.patientId ? 'NOT_OWNER' : 'PATIENT_SESSION');
      if (rules.kinds.find(k => k.code === kind)?.session) sessionPatient(s, ctx, access);
      // Prüfschleife 1 (RP1-1): „Termin zuerst“ mit Sitzung bucht für die ausdrücklich genannte Person des Kontos, sonst für die angemeldete
      // Person – nie stillschweigend für die gerade aktive (z. B. das Kind, dessen Termin eben vorbereitet wurde).
      if (p.personId !== undefined && !p.mode) ctx.fail('personId nur mit mode termin_zuerst', 400, 'INVALID_PAYLOAD');
      const target = p.mode && (access.patientId || p.personId !== undefined) ? resolvePerson(s, ctx, access, p.personId ?? access.ownerId ?? access.patientId) : null;
      const patient = target ? target.patient : access.patientId ? sessionPatient(s, ctx, access) : null;
      const token = newIntakeToken();
      const intake = blankIntake(s, ctx, kind, patient, token, p.mode ?? null);
      if (target) bindPerson(s, intake, target, access.ownerId ?? access.patientId);
      else prefill(intake, patient, {region: kind === 'veraendert'});
      if (kind === 'veraendert' && patient) intake.relatedAppointmentId = lastTreatment(s, patient.id)?.id ?? null;
      s.intakes.push(intake);
      const next = refresh(s, ctx, intake);
      return {patientId: intake.patientId, message: `Portal-Anliegen begonnen (${P.kindLabel(kind, rules)}).`, extra: {intakeId: intake.id, intakeToken: token, next, prefilled: intake.prefilled, ...(p.mode ? {mode: p.mode, person: personOfIntake(s, intake)} : {})}};
    }
    case 'updateIntake': {
      ctx.only(p, ['intakeId', 'intakeToken', 'patch', 'personId'], 'updateIntake');
      const intake = intakeFor(s, ctx, p, access);
      editable(intake, ctx);
      // Prüfschleife 1 (RP1-1): ausdrücklicher Wechsel der Person des Kontos vor dem Buchen.
      let rebound = false;
      const rebind = () => {
        if (!P.isBookingFirst(intake) || intake.submittedAt) ctx.fail('Die Person lässt sich nur vor dem Buchen wählen.', 409, 'INVALID_ACTION');
        const entry = resolvePerson(s, ctx, access, p.personId);
        if (intake.patientId !== entry.patient.id || intake.identity.bookedFor !== entry.relation) { bindPerson(s, intake, entry, access.ownerId ?? access.patientId); rebound = true; }
      };
      if (p.personId !== undefined && p.patch === undefined) {
        rebind();
        const next = refresh(s, ctx, intake);
        if (!rebound) return {unchanged: true, extra: {intakeId: intake.id, next, status: intake.status, person: personOfIntake(s, intake)}};
        intake.updatedAt = ctx.at;
        intake.history.push(history(ctx, 'patient', 'updateIntake', {fields: ['person']}));
        return {patientId: intake.patientId, message: 'Portal-Anliegen: Person des Kontos gewählt.', extra: {intakeId: intake.id, status: intake.status, next, person: personOfIntake(s, intake)}};
      }
      // Nach dem Absenden dürfen Warnzeichen nur ergänzt, nie zurückgenommen werden (keine Entwarnung durch den Patienten, QA3 H1).
      if (intake.submittedAt && p.patch && Object.prototype.hasOwnProperty.call(p.patch, 'concern.urgentSigns')) {
        const before = (intake.concern?.urgentSigns ?? []).filter(x => x && x !== 'keine' && x !== P.UNKNOWN);
        const after = [].concat(p.patch['concern.urgentSigns'] ?? []).filter(x => x && x !== 'keine' && x !== P.UNKNOWN);
        if (before.some(x => !after.includes(x))) ctx.fail('Warnzeichen können nach dem Absenden nicht zurückgenommen werden; das Praxisteam meldet sich.', 409, 'INTAKE_ESCALATED');
      }
      const changed = patchOrFail(s, ctx, intake, p.patch);
      // Runde 12: „für mein Kind / eine andere Person“ löst den Vorgang von der angemeldeten Person (Vorbelegung entfällt); „für mich“ verbindet wieder.
      // Prüfschleife 1 (RP1-1): „für mich“ ist immer die angemeldete Person (sessionRef.ownerId).
      if (changed.includes('identity.bookedFor') && intake.sessionRef && !intake.submittedAt && p.personId === undefined) {
        if (intake.identity.bookedFor === 'selbst' && intake.patientId !== intake.sessionRef.ownerId) {
          const own = accountPersons(s, intake.sessionRef.ownerId)[0];
          if (own) bindPerson(s, intake, own, intake.sessionRef.ownerId);
        } else if (intake.identity.bookedFor !== 'selbst' && intake.patientId) unbindPerson(intake, p.patch);
        // RT2-2: neue Person aus dem Konto (z. B. „für ein weiteres Kind“) – die angemeldete Person bucht.
        if (intake.identity.bookedFor !== 'selbst' && prefillRepresentative(s, intake)) changed.push(...REPRESENTATIVE_FIELDS.filter(f => !changed.includes(f)));
      }
      if (p.personId !== undefined) { rebind(); if (rebound && !changed.includes('identity.bookedFor')) changed.push('identity.bookedFor'); }
      const next = refresh(s, ctx, intake);
      if (!changed.length) return {unchanged: true, extra: {intakeId: intake.id, next, status: intake.status, ...(P.isBookingFirst(intake) ? {person: personOfIntake(s, intake)} : {})}};
      intake.updatedAt = ctx.at;
      intake.history.push(history(ctx, 'patient', 'updateIntake', {fields: changed}));
      if (intake.prefilled?.some(f => changed.includes(f))) intake.corrected = [...new Set([...(intake.corrected ?? []), ...changed.filter(f => intake.prefilled.includes(f))])];
      escalationStatus(intake, ctx);
      reopenDoctor(intake, changed, ctx);
      const nextAfter = refresh(s, ctx, intake);
      return {patientId: intake.patientId, message: `Portal-Anliegen ergänzt (${changed.length} Angabe(n)).`, extra: {intakeId: intake.id, status: intake.status, next: nextAfter, ...(P.isBookingFirst(intake) ? {person: personOfIntake(s, intake)} : {}), ...(P.isEscalated(intake.flags) ? {escalation: escalationInfo(s, intake)} : {})}};
    }
    case 'submitIntake': {
      ctx.only(p, ['intakeId', 'intakeToken', 'consent'], 'submitIntake');
      const intake = intakeFor(s, ctx, p, access);
      if (intake.status === 'abgebrochen') ctx.fail('Das Anliegen wurde zurückgezogen.', 409, 'INTAKE_WITHDRAWN');
      // Idempotent: erneutes Absenden desselben Vorgangs legt nichts Neues an.
      if (intake.submittedAt && intake.status !== 'rueckfrage') return {unchanged: true, extra: {...resultOf(s, intake), repeated: true}};
      if (p.consent !== undefined) {
        if (typeof p.consent !== 'boolean') ctx.fail('consent muss true oder false sein', 400, 'INVALID_PAYLOAD');
        intake.path = {...(intake.path ?? {}), consentGiven: p.consent};
      }
      submit(s, ctx, intake);
      return {patientId: intake.patientId, message: intake.status === 'eskaliert' ? 'Portal-Anliegen dringend weitergegeben (Warnzeichen, fachlich zu prüfen).' : 'Portal-Anliegen gesendet.', extra: resultOf(s, intake)};
    }
    case 'offerSlots': {
      ctx.only(p, ['intakeId', 'intakeToken', 'appointmentId', 'preference', 'consent', 'from', 'limit', 'perDay'], 'offerSlots');
      const paging = pagingOf(ctx, p);
      const alternatives = ['requestAppointment', 'requestCallback'];
      // Runde 12 (Z3): Angebote zum Verschieben eines eigenen Termins.
      if (p.appointmentId !== undefined) {
        if (p.intakeId !== undefined || p.consent !== undefined) ctx.fail('offerSlots: appointmentId ohne intakeId und consent', 400, 'INVALID_PAYLOAD');
        const patient = sessionPatient(s, ctx, access);
        const a = ownAppointment(s, ctx, patient, p.appointmentId);
        const preference = preferenceOf(ctx, p.preference);
        const deadline = deadlineOf(s, a, ctx.at);
        if (!deadline.canReschedule) return {unchanged: true, extra: {appointmentId: a.id, offers: [], groups: [], nextFrom: null, code: 'WITHIN_DEADLINE', minHoursBefore: deadline.reschedule,
          reason: `Ihr Termin ist in weniger als ${deadline.reschedule} Stunden. Bitte senden Sie uns einen Wunsch; das Team meldet sich.`}};
        // R12 Schleife 3 (R3-4): Termin aus einer Empfehlung der Praxis – nur Zeiten im empfohlenen Zeitraum.
        const window = recommendedWindowOf(s, a);
        const result = slotsFor(s, ctx, {typeId: a.type, patientId: a.patientId, preference, window, ignoreBookingId: a.id, exclude: {date: a.date, start: a.start}, paging});
        return {unchanged: true, extra: {appointmentId: a.id, ...result, ...(window ? {window} : {}), ...(result.offers.length ? {} : {code: 'KEIN_TERMIN', reason: window ? 'Im empfohlenen Zeitraum ist gerade kein anderer Termin frei. Sie können uns einen Wunsch senden.' : 'Zu Ihrem Wunsch ist gerade kein anderer Termin frei. Sie können uns einen Wunsch senden.'}),
          cancelHours: deadline.cancel}};
      }
      const intake = intakeFor(s, ctx, p, access);
      const first = P.isBookingFirst(intake) && !intake.submittedAt;
      if (!first) requireSubmitted(intake, ctx);
      else if (intake.status === 'abgebrochen') ctx.fail('Das Anliegen wurde zurückgezogen.', 409, 'INTAKE_WITHDRAWN');
      const consented = giveConsent(s, ctx, intake, p.consent);
      const preference = preferenceOf(ctx, p.preference);
      const empty = {offers: [], groups: [], nextFrom: null};
      if (intake.status === 'gebucht') return {unchanged: true, extra: {intakeId: intake.id, ...empty, code: 'GEBUCHT', reason: 'Für dieses Anliegen ist bereits ein Termin verbindlich gebucht.'}};
      const done = (extra) => ({unchanged: !consented, message: 'Zustimmung zum Kostenhinweis im Portal erteilt.', patientId: intake.patientId, extra: {intakeId: intake.id, ...extra}});
      if (first) {
        // Termin zuerst: Angebote schon vor dem Absenden und ohne Name; alle Sperrgründe wirken bereits hier.
        const open = P.blockingOf(intake.missing).map(m => m.field);
        if (open.length && !P.isEscalated(intake.flags)) return done({...empty, code: 'ANGABEN_FEHLEN', reason: 'Bitte beantworten Sie zuerst die offenen Fragen.', missing: open});
      }
      let check = P.bookingCheck(intake, rules, {skipIdentity: first});
      // Eine ärztliche Prüfung, die erst beim Absenden entstünde (z. B. Unfall), sperrt schon vorher.
      if (first && check.ok && P.needsDoctor(intake.flags)) check = {ok: false, code: 'ARZTPRUEFUNG', reason: 'Ihr Anliegen wird ärztlich geprüft. Über diese Seite wird kein Termin angeboten; Sie können einen Termin anfragen oder einen Rückruf wünschen.'};
      if (!check.ok) return done({...empty, code: check.code, reason: check.reason, alternatives});
      const result = offersFor(s, ctx, intake, preference, paging);
      return done({...result, ...(result.offers.length ? {} : {code: 'KEIN_TERMIN', reason: 'Zu Ihrem Wunsch ist gerade kein Termin frei. Sie können einen Termin anfragen oder einen Rückruf wünschen.', alternatives}),
        cancelHours: phoneRulesOf(s).cancel?.minHoursBefore ?? null});
    }
    case 'bookFromIntake': {
      ctx.only(p, ['intakeId', 'intakeToken', 'slot', 'clientToken', 'consent', 'privacyAck', 'personId'], 'bookFromIntake');
      const intake = intakeFor(s, ctx, p, access);
      const token = clientTokenOf(p.clientToken, ctx.fail, {required: true});
      const known = appointmentByToken(s, token);
      if (known) {
        if (known.intakeId !== intake.id) ctx.fail('clientToken gehört zu einem anderen Vorgang', 409, 'CLIENT_TOKEN_CONFLICT');
        return {unchanged: true, extra: {intakeId: intake.id, appointmentId: known.id, repeated: true, status: intake.status, statusWord: P.patientStatus(intake), prepLink: prepLinkOf(known)}};
      }
      if (intake.status === 'gebucht') ctx.fail('Für dieses Anliegen ist bereits ein Termin verbindlich gebucht.', 409, 'INTAKE_BOOKED');
      // Prüfschleife 1 (RP1-1): Die Person wird ausdrücklich übergeben und geprüft – nie ein Termin bei einer anderen Person als der angezeigten.
      const bound = personOfIntake(s, intake);
      const mismatch = () => ctx.fail('Der Termin wäre für eine andere Person eingetragen worden als angezeigt. Bitte wählen Sie noch einmal, für wen der Termin ist.', 409, 'PERSON_MISMATCH');
      if (p.personId !== undefined && p.personId !== null) { if (typeof p.personId !== 'string' || p.personId !== intake.patientId) mismatch(); }
      else if (p.personId === null && bound) mismatch();
      else if (bound && accountPersons(s, intake.sessionRef.ownerId).length > 1) ctx.fail('Bitte bestätigen Sie, für wen der Termin ist.', 409, 'PERSON_REQUIRED', {persons: accountPersons(s, intake.sessionRef.ownerId).map(personView)});
      if (intake.sessionRef && intake.patientId && (!bound || (intake.identity.bookedFor === 'selbst') !== (bound.relation === 'selbst'))) mismatch();
      // Runde 12 (Z1): Termin zuerst – Zustimmung zum Kostenhinweis vor dem impliziten Absenden, dann Identität, Kenntnisnahme, Absenden.
      if (P.isBookingFirst(intake) && !intake.submittedAt && p.consent !== undefined) {
        if (typeof p.consent !== 'boolean') ctx.fail('consent muss true oder false sein', 400, 'INVALID_PAYLOAD');
        intake.path = {...(intake.path ?? {}), consentGiven: p.consent};
      }
      // RT2-2: Vertretung aus dem Konto, falls die Oberfläche sie nicht mitgeschickt hat (kein 409 IDENTITY_INCOMPLETE für Eltern mit Konto).
      if (P.isBookingFirst(intake) && !intake.submittedAt) prefillRepresentative(s, intake);
      implicitSubmit(s, ctx, intake, p);
      requireSubmitted(intake, ctx);
      giveConsent(s, ctx, intake, p.consent);
      const check = P.bookingCheck(intake, rules);
      if (!check.ok) ctx.fail(check.reason, 409, 'BOOKING_NOT_ALLOWED');
      const slot = p.slot;
      if (!slot || typeof slot !== 'object' || Array.isArray(slot) || Object.keys(slot).some(k => !['date', 'start'].includes(k)) || !parseIsoDate(slot.date) || minutesOf(slot.start) === null) ctx.fail('slot muss {date, start} sein', 400, 'INVALID_PAYLOAD');
      const now = nowOf(s, ctx.at);
      const placeholder = !intake.patientId;
      const patientId = intake.patientId ?? patientFromIntake(s, ctx, intake, {placeholder: true}).id;
      if (placeholder) { intake.patientId = patientId; intake.placeholderPatientId = patientId; for (const t of s.tasks) if (t.intakeId === intake.id) t.patientId = patientId; for (const r of s.requests) if (r.intakeId === intake.id) r.patientId = patientId; }
      // Runde 12: aus einer Sitzung für das Kind bzw. eine andere Person gebucht → die neue Person wird Angehörige der angemeldeten Person.
      const owner = placeholder && intake.sessionRef ? s.patients.find(x => x.id === intake.sessionRef.ownerId) : null;
      if (owner && !(owner.dependents ?? []).some(d => d.patientId === patientId)) owner.dependents = [...(owner.dependents ?? []), {patientId, relation: intake.identity.bookedFor === 'kind' ? 'kind' : 'andere'}];
      let a;
      if (intake.kind === 'folgetermin' && intake.followUpId) {
        // Kanalregeln portal (Vorlauf, Horizont) zuerst; die Buchung selbst läuft über den Folgetermin-Auftrag.
        const pre = checkSlot(s, {date: slot.date, start: slot.start, typeId: intake.suggestedType, patientId, channel: 'portal', now});
        const lead = pre.reasons.find(r => r.code === 'LEAD_TIME');
        if (lead) ctx.fail(`Vorlauf unterschritten: frühestens ${lead.hours} Stunden im Voraus`, 409, 'LEAD_TIME');
        if (pre.reasons.some(r => r.code === 'HORIZON')) ctx.fail('Buchungshorizont überschritten', 409, 'HORIZON');
        const result = applyFollowUpAction(s, ctx, 'bookFollowUp', {followUpId: intake.followUpId, date: slot.date, start: slot.start, clientToken: token});
        a = s.appointments.find(x => x.id === result.extra.appointmentId);
        Object.assign(a, {source: PORTAL_SOURCE, intakeId: intake.id, notes: 'Folgetermin über das Patientenportal (Demo) gebucht'});
      } else {
        // Runde 12: Buchung über die Anbieter-Schnittstelle (lokaler Demo-Kalender, Verhalten wie bisher).
        a = bookingProviderOf(s).book(s, ctx, {patientId, typeId: intake.suggestedType, slot, clientToken: token, now,
          meta: {notes: 'Über das Patientenportal (Demo) gebucht', source: PORTAL_SOURCE, intakeId: intake.id}}).booking;
      }
      if (intake.identity.bookedFor) a.bookedFor = intake.identity.bookedFor;
      if (P.patientTypeLabelOf(intake) === P.NEW_CONCERN_TYPE_LABEL) a.patientTypeLabel = P.NEW_CONCERN_TYPE_LABEL;
      // Runde 12 (Z3): Buchungscode für den Wiederzugang (am Termin nur der Hash) und simulierte Nachrichten (Bestätigung, Erinnerungs-Vorschau).
      const manageCode = AC.assignManageCode(s, a);
      MSG.bookingMessages(s, ctx, a, {code: manageCode});
      const r = ensureRequest(s, ctx, intake);
      if (r && r.status !== 'booked') { r.bookedFromStatus = r.status; r.status = 'booked'; r.patientId = patientId; a.requestId = r.id; }
      intake.status = 'gebucht';
      intake.appointmentId = a.id;
      intake.updatedAt = ctx.at;
      intake.history.push(history(ctx, 'patient', 'bookFromIntake', {appointmentId: a.id}));
      closeTasks(s, intake, ['request']);
      if (placeholder || isPlaceholder(s, patientId)) ensureTask(s, ctx, intake, 'identity');
      return {patientId, message: `Termin am ${a.date} um ${a.start} über das Patientenportal gebucht${placeholder ? ' (Platzhalterfall, Identität ungeprüft)' : ''}.`,
        extra: {intakeId: intake.id, appointmentId: a.id, status: 'gebucht', statusWord: P.patientStatus(intake), requiredDocuments: requiredDocuments(s, a, intake),
          manageCode, prepLink: prepLinkOf(a), patientId, // Gast-Sitzung nur im Modus „Termin zuerst“; die bisherige Reihenfolge bleibt ohne Sitzung (bestehende Abläufe und Prüfungen).
          session: !access.patientId && P.isBookingFirst(intake) ? 'guest' : null, ...(owner ? {personId: patientId} : {}), person: personOfIntake(s, intake)}};
    }
    case 'requestAppointment': {
      ctx.only(p, ['intakeId', 'intakeToken', 'preference', 'privacyAck'], 'requestAppointment');
      const intake = intakeFor(s, ctx, p, access);
      implicitSubmit(s, ctx, intake, p);
      requireSubmitted(intake, ctx);
      if (intake.status === 'gebucht') ctx.fail('Für dieses Anliegen ist bereits ein Termin verbindlich gebucht.', 409, 'INTAKE_BOOKED');
      if (intake.status === 'eskaliert') ctx.fail('Ihr Anliegen wurde dringend weitergegeben; das Team meldet sich.', 409, 'INTAKE_ESCALATED');
      const preference = preferenceOf(ctx, p.preference);
      if (!intake.suggestedType) intake.suggestedType = intake.kind === 'beschwerden' ? 'initial' : null;
      const r = ensureRequest(s, ctx, intake, {preference});
      if (!r) ctx.fail('Für dieses Anliegen kann kein Termin angefragt werden.', 409, 'INVALID_ACTION');
      intake.preference = preference;
      intake.status = 'termin_angefragt';
      intake.updatedAt = ctx.at;
      intake.history.push(history(ctx, 'patient', 'requestAppointment'));
      ensureTask(s, ctx, intake, 'request');
      return {patientId: intake.patientId, message: 'Terminwunsch aus dem Patientenportal eingegangen.', extra: {intakeId: intake.id, requestId: r.id, status: intake.status, statusWord: P.patientStatus(intake)}};
    }
    case 'requestCallback': {
      ctx.only(p, ['intakeId', 'intakeToken', 'phone', 'privacyAck'], 'requestCallback');
      const intake = intakeFor(s, ctx, p, access);
      implicitSubmit(s, ctx, intake, p);
      requireSubmitted(intake, ctx);
      // Runde 12: ohne eigene Angabe gilt die Mobilnummer aus der Buchung.
      if (p.phone === undefined && !intake.identity.contact?.phone && intake.identity.contact?.mobile) intake.identity.contact.phone = intake.identity.contact.mobile;
      if (p.phone !== undefined) patchOrFail(s, ctx, intake, {'identity.contact.preference': 'rueckruf', 'identity.contact.phone': p.phone});
      else if (!intake.identity.contact?.phone) ctx.fail('Bitte geben Sie eine Rufnummer für den Rückruf an.', 400, 'INVALID_PAYLOAD');
      else intake.identity.contact.preference = 'rueckruf';
      intake.updatedAt = ctx.at;
      intake.history.push(history(ctx, 'patient', 'requestCallback'));
      // Rufnummer nur im Vorgang, nie im Aufgabentitel.
      ensureTask(s, ctx, intake, 'callback', {urgent: intake.status === 'eskaliert'});
      return {patientId: intake.patientId, message: 'Rückrufwunsch aus dem Patientenportal eingegangen.', extra: {intakeId: intake.id, status: intake.status, statusWord: P.patientStatus(intake)}};
    }
    case 'withdrawIntake': {
      ctx.only(p, ['intakeId', 'intakeToken'], 'withdrawIntake');
      const intake = intakeFor(s, ctx, p, access);
      if (intake.status === 'abgebrochen') return {unchanged: true, extra: {intakeId: intake.id, status: intake.status, repeated: true}};
      if (intake.status === 'gebucht') ctx.fail('Für dieses Anliegen ist ein Termin gebucht. Bitte sagen Sie den Termin ab.', 409, 'INTAKE_BOOKED');
      intake.status = 'abgebrochen';
      intake.updatedAt = ctx.at;
      intake.history.push(history(ctx, 'patient', 'withdrawIntake'));
      for (const r of s.requests) if (r.intakeId === intake.id && r.status !== 'booked') r.withdrawn = true;
      closeTasks(s, intake);
      return {patientId: intake.patientId, message: 'Portal-Anliegen zurückgezogen.', extra: {intakeId: intake.id, status: intake.status, statusWord: P.patientStatus(intake)}};
    }
    case 'askQuestion': {
      ctx.only(p, ['text', 'topic'], 'askQuestion');
      const patient = sessionPatient(s, ctx, access);
      const text = ctx.text(p.text, 'Frage', MAX_QUESTION);
      const intake = sessionIntake(s, ctx, 'frage', patient);
      patchOrFail(s, ctx, intake, {'concern.text': text, ...(p.topic !== undefined ? {'concern.topic': p.topic} : {}), ...(intake.identity.contact.preference ? {} : {'identity.contact.preference': 'portal'})});
      submit(s, ctx, intake, {enforceComplete: false, taskKey: 'question'});
      return {patientId: patient.id, message: intake.status === 'eskaliert' ? 'Frage aus dem Portal dringend weitergegeben (Wortliste, fachlich zu prüfen).' : 'Frage aus dem Patientenportal eingegangen.', extra: resultOf(s, intake)};
    }
    case 'reportChange': {
      ctx.only(p, ['text', 'region', 'side', 'since', 'urgentSigns'], 'reportChange');
      const patient = sessionPatient(s, ctx, access);
      const text = ctx.text(p.text, 'Beschreibung der Veränderung', MAX_CHANGE);
      const intake = sessionIntake(s, ctx, 'veraendert', patient, {region: true});
      intake.relatedAppointmentId = lastTreatment(s, patient.id)?.id ?? null;
      patchOrFail(s, ctx, intake, {'concern.text': text, ...(p.region !== undefined ? {'concern.region': p.region} : {}), ...(p.side !== undefined ? {'concern.side': p.side} : {}),
        ...(p.since !== undefined ? {'concern.since': p.since} : {}), ...(p.urgentSigns !== undefined ? {'concern.urgentSigns': p.urgentSigns} : {'concern.urgentSigns': P.UNKNOWN}), ...(intake.identity.contact.preference ? {} : {'identity.contact.preference': 'portal'})});
      // Nie bloße Nachricht: immer ärztliche Prüfung (Flag nach_behandlung).
      submit(s, ctx, intake, {enforceComplete: false});
      return {patientId: patient.id, message: 'Veränderung nach der Behandlung aus dem Portal gemeldet; ärztliche Prüfung offen.', extra: resultOf(s, intake)};
    }
    case 'prepareVisit': {
      ctx.only(p, ['appointmentId', 'patch'], 'prepareVisit');
      const patient = sessionPatient(s, ctx, access);
      const a = ownAppointment(s, ctx, patient, p.appointmentId);
      let intake = s.intakes.find(i => i.kind === 'vorbereiten' && i.relatedAppointmentId === a.id && i.patientId === patient.id && i.status !== 'abgebrochen');
      const created = !intake;
      if (!intake) { intake = sessionIntake(s, ctx, 'vorbereiten', patient); intake.relatedAppointmentId = a.id; }
      const changed = patchOrFail(s, ctx, intake, p.patch);
      if (!created && !changed.length) return {unchanged: true, extra: {intakeId: intake.id, next: refresh(s, ctx, intake), requiredDocuments: requiredDocuments(s, a, intake)}};
      intake.history.push(history(ctx, 'patient', 'prepareVisit', {fields: changed}));
      reopenDoctor(intake, changed, ctx);
      if (intake.status !== 'rueckfrage' && intake.submittedAt) intake.status = 'eingereicht';
      submit(s, ctx, intake, {enforceComplete: false, taskKey: 'prep'});
      return {patientId: patient.id, message: 'Angaben zur Terminvorbereitung aus dem Portal eingegangen.', extra: {...resultOf(s, intake), next: refresh(s, ctx, intake), requiredDocuments: requiredDocuments(s, a, intake)}};
    }
    // ---------------------------------------------------------------- Terminvorbereitung (Runde 7, Vorgangsart voranamnese)
    case 'startPreparation': {
      // Runde 12 (V-S1): ein mitgesendeter Vorgangsschlüssel (intakeToken, z. B. von der Gastbuchung im selben Fenster) wird geduldet und ignoriert – maßgeblich ist die Sitzung.
      ctx.only(p, ['appointmentId', 'intakeToken'], 'startPreparation');
      const patient = sessionPatient(s, ctx, access);
      const a = ownAppointment(s, ctx, patient, p.appointmentId);
      // QA-Review Q11: nur für Termine nach dem heutigen Tag (am Termintag erhebt die Praxis die Anamnese selbst).
      if (!(a.date > s.settings.demoDate)) ctx.fail('Eine Vorbereitung ist nur für Termine ab morgen möglich.', 409, 'APPOINTMENT_NOT_UPCOMING');
      // Idempotent: je Termin höchstens eine laufende Vorbereitung (Doppelklick, zweites Fenster, Fortsetzen auf anderem Gerät).
      const existing = s.intakes.find(i => i.kind === PP.PREP_KIND && i.relatedAppointmentId === a.id && i.patientId === patient.id && i.status !== 'abgebrochen');
      if (existing) return {unchanged: true, extra: {intakeId: existing.id, created: false, prep: prepView(s, existing)}};
      const intake = sessionIntake(s, ctx, PP.PREP_KIND, patient);
      intake.relatedAppointmentId = a.id;
      intake.identity.returning = 'ja';
      intake.identity.contact.preference = 'portal';
      intake.prep = {depth: 'kern', skipped: [], answerLog: [], confirmations: [], deepAnswerOrder: [], rulesVersion: PP.PREP_RULES_VERSION};
      // Vorhandene Antworten wiederverwenden: Stellen aus der Terminanfrage desselben Patienten werden vorgeschlagen, nicht übernommen
      // (confirmed:false – der Patient bestätigt oder ändert sie). Warnzeichen werden immer neu gefragt (sie betreffen heute).
      const origin = s.intakes.find(i => i.id === a.intakeId && i.patientId === patient.id && (i.concern?.locations ?? []).length);
      if (origin) {
        const main = (origin.concern.locations ?? []).find(l => l.main) ?? origin.concern.locations[0];
        const carried = origin.concern.locations.map(l => {
          const details = l === main ? Object.fromEntries(P.LOCATION_DETAIL_FIELDS.map(f => [f, P.fieldValue(origin, f)]).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && !v.length))) : {...(l.details ?? {})};
          return {...structuredClone(l), confirmed: false, details};
        });
        const result = P.applyPatch(intake, {'concern.locations': carried}, {today: s.settings.demoDate});
        if (!result.errors.length) { Object.assign(intake, result.intake); addReused(intake, {field: 'concern.locations', source: P.isBookingFirst(origin) ? 'buchung' : 'terminanfrage', from: origin, label: 'die markierte Stelle'}); }
      }
      // Runde 8 (O9): Schreibhand einmal je Person; aus einer früheren Vorbereitung übernommen und nur bestätigt.
      // Runde 12 (Z2): Region aus der Buchung „Termin zuerst“ als unbestätigter Vorschlag (nie als Antwort gespeichert); „für wen“ aus der Buchung.
      const booking = s.intakes.find(i => i.id === a.intakeId && i.patientId === patient.id) ?? null;
      if (!origin && booking?.concern?.region) intake.prep.suggestedRegion = {region: booking.concern.region, side: booking.concern.side ?? null, fromIntakeId: booking.id};
      const bookedFor = a.bookedFor ?? booking?.identity?.bookedFor ?? null;
      if (bookedFor) intake.prep.bookedFor = bookedFor;
      // Prüfschleife 1 (RP1-10): Unfall aus der Buchung „Termin zuerst“ übernehmen (vorbelegt, änderbar); Warnzeichen nie (sie betreffen heute) –
      // sie stehen nur als Angabe aus der Buchung in prep.fromBooking, damit die Oberfläche am selben Tag bestätigen lassen kann.
      if (booking && P.isBookingFirst(booking)) {
        const accident = booking.identity?.accident ?? null;
        const injuryAny = accident === 'nein' ? 'nein' : ['ja', 'anderer'].includes(accident) ? 'ja' : null;
        intake.prep.fromBooking = {intakeId: booking.id, at: booking.submittedAt ?? booking.updatedAt, urgentSigns: P.isUnknown(booking, 'concern.urgentSigns') ? 'unbekannt' : (booking.concern?.urgentSigns ?? null), accident, injuryAny, testAck: Boolean(booking.identity?.consents?.privacy)};
        if (injuryAny) {
          const result = P.applyPatch(intake, {'concern.injuryAny': injuryAny}, {today: s.settings.demoDate});
          if (!result.errors.length) { Object.assign(intake, result.intake); addReused(intake, {field: 'concern.injuryAny', source: 'buchung', from: booking, label: injuryAny === 'nein' ? 'kein Unfall' : 'ein Unfall'}); }
        }
      }
      const earlier = s.intakes.filter(i => i.kind === PP.PREP_KIND && i.patientId === patient.id && i.id !== intake.id && i.identity?.handedness).at(-1);
      if (earlier) { intake.identity.handedness = earlier.identity.handedness; addReused(intake, {field: 'identity.handedness', source: 'vorbereitung', from: earlier, label: `Ihre Schreibhand (${({rechts: 'rechts', links: 'links', beide: 'beide gleich'})[earlier.identity.handedness] ?? earlier.identity.handedness})`}); }
      const plan = refresh(s, ctx, intake);
      intake.history.push(history(ctx, 'patient', 'startPreparation', {appointmentId: a.id}));
      return {patientId: patient.id, message: 'Terminvorbereitung im Portal begonnen.', extra: {intakeId: intake.id, created: true, plan, prep: prepView(s, intake)}};
    }
    case 'updatePreparation': {
      ctx.only(p, ['intakeId', 'intakeToken', 'patch', 'skip', 'unskip', 'depth', 'mode', 'basedOn'], 'updatePreparation');
      const intake = prepIntakeOf(s, ctx, p, access);
      editable(intake, ctx);
      // QA-Review Q3: zweites Fenster/Gerät – Änderung auf veraltetem Stand wird abgelehnt statt still zu überschreiben.
      if (p.basedOn !== undefined && p.basedOn !== intake.updatedAt) ctx.fail('Die Vorbereitung wurde inzwischen in einem anderen Fenster geändert. Die Seite lädt den aktuellen Stand.', 409, 'INTAKE_CHANGED');
      if (p.mode !== undefined && !['dialog', 'formular'].includes(p.mode)) ctx.fail('mode muss dialog oder formular sein', 400, 'INVALID_PAYLOAD');
      if (p.depth !== undefined && !PP.DEPTHS.includes(p.depth)) ctx.fail(`depth muss ${PP.DEPTHS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const keyList = (value, name) => {
        if (value === undefined) return [];
        if (!Array.isArray(value) || value.length > 20 || value.some(k => !PP.isPrepKey(k))) ctx.fail(`${name}: Liste gültiger Frageschlüssel`, 400, 'INVALID_PAYLOAD');
        return value;
      };
      let skip = keyList(p.skip, 'skip');
      const unskip = keyList(p.unskip, 'unskip');
      if (skip.some(k => ['C:concern.urgentSigns', 'C:prep.neuroRecheck', 'C:prep.legRecheck', 'C:prep.textWarningRecheck'].includes(k))) ctx.fail('Die Frage nach Warnzeichen kann nicht übersprungen werden; „weiß ich nicht“ ist möglich.', 400, 'INVALID_PAYLOAD');
      const before = structuredClone(intake);
      let changed = [];
      if (p.patch !== undefined) {
        // Angaben je Stelle nur an der Stelle (concern.locations[].details); so bleibt die Zuordnung beim Wechsel der Hauptbeschwerde erhalten.
        const direct = Object.keys(p.patch ?? {}).filter(k => P.LOCATION_DETAIL_FIELDS.includes(k));
        if (direct.length) ctx.fail(`Diese Angaben gehören zu einer Stelle (concern.locations[].details): ${direct.join(', ')}`, 400, 'INVALID_PAYLOAD');
        if (intake.submittedAt && intake.status !== 'ergaenzung') ctx.fail('Bitte zuerst „Angaben ergänzen“ wählen.', 409, 'INTAKE_SUBMITTED');
        for (const field of ['concern.urgentSigns', 'prep.textWarningRecheck', 'prep.neuroRecheck', 'prep.legRecheck']) {
          if (!Object.prototype.hasOwnProperty.call(p.patch ?? {}, field) || !intake.escalatedOnce) continue;
          const was = [].concat(P.fieldValue(intake, field) ?? []).filter(x => x !== 'keine' && x !== P.UNKNOWN);
          const now = [].concat(p.patch[field] ?? []).filter(x => x !== 'keine' && x !== P.UNKNOWN);
          if (was.some(x => !now.includes(x))) ctx.fail('Warnzeichen können nach dem Absenden nicht zurückgenommen werden.', 409, 'INTAKE_ESCALATED');
        }
        // QA-Review Q2: Stellen-IDs werden nie wiederverwendet; Angaben, Überspringen und Protokoll einer entfernten Stelle gehen
        // nicht auf eine neue Stelle über.
        const beforeIds = new Set((intake.concern.locations ?? []).map(l => l.id));
        const incoming = Array.isArray(p.patch?.['concern.locations']) ? p.patch['concern.locations'] : null;
        if (incoming) {
          const retired = new Set(intake.prep.retiredLocationIds ?? []);
          const reused = incoming.map(l => l?.id).filter(id => id && retired.has(id) && !beforeIds.has(id));
          if (reused.length) ctx.fail(`Stellen-ID bereits vergeben: ${reused.join(', ')}`, 409, 'LOCATION_ID_REUSED');
        }
        changed = patchOrFail(s, ctx, intake, p.patch);
        if (incoming) {
          const afterIds = new Set((intake.concern.locations ?? []).map(l => l.id));
          const removed = [...beforeIds].filter(id => !afterIds.has(id));
          if (removed.length) {
            intake.prep.retiredLocationIds = [...new Set([...(intake.prep.retiredLocationIds ?? []), ...removed])].slice(-50);
            const gone = k => removed.some(id => String(k).startsWith(`L:${id}:`));
            intake.prep.skipped = (intake.prep.skipped ?? []).filter(k => !gone(k));
            intake.prep.deepAnswerOrder = (intake.prep.deepAnswerOrder ?? []).filter(k => !gone(k));
            if (Array.isArray(intake.prep.deepOffered)) intake.prep.deepOffered = intake.prep.deepOffered.filter(k => !gone(k));
          }
        }
      }
      const prep = intake.prep;
      // QA-Review Q9: nur Schlüssel des Plans nach dieser Änderung überspringen.
      AN.projectMain(intake);
      const planKeys = new Set(PP.prepPlan(intake).items.map(x => x.key));
      skip = skip.filter(k => planKeys.has(k));
      const skipped = new Set(prep.skipped);
      for (const k of skip) skipped.add(k);
      for (const k of unskip) skipped.delete(k);
      const skipChanged = skipped.size !== prep.skipped.length || skip.some(k => !prep.skipped.includes(k));
      prep.skipped = [...skipped];
      const depthChanged = p.depth !== undefined && p.depth !== prep.depth;
      if (p.depth !== undefined) prep.depth = p.depth;
      // Angebot der Vertiefung festschreiben (Patientenreview P1): genau die beim Start angebotenen Fragen (plus bedingte Anschlussfragen).
      if (depthChanged && p.depth === 'vertiefung' && !Array.isArray(prep.deepOffered)) {
        prep.deepOffered = PP.prepPlan({...intake, prep: {...prep, deepOffered: undefined}}).vertiefung.filter(x => !x.done && !x.conditional).map(x => x.key);
      }
      refresh(s, ctx, intake);
      // Runde 10: neue Vorgangsfelder (Erwartung, Schmerzmittel) ebenfalls im Protokoll (src/prep-r10.mjs).
      const entries = AN.answerLogEntries(before, intake, {at: ctx.at, mode: p.mode ?? null});
      prep.answerLog.push(...entries);
      if (prep.answerLog.length > 400) prep.answerLog.splice(0, prep.answerLog.length - 400);
      // Reihenfolge der Vertiefungsantworten (für die weiche Stoppregel S6).
      const deepKeys = new Set(PP.prepPlan(intake).vertiefung.map(x => x.key));
      for (const k of [...entries.map(e => e.key), ...skip]) if (deepKeys.has(k)) { prep.deepAnswerOrder = prep.deepAnswerOrder.filter(x => x !== k); prep.deepAnswerOrder.push(k); }
      if (!changed.length && !skipChanged && !depthChanged && !entries.length) return {unchanged: true, extra: {intakeId: intake.id, status: intake.status, prep: prepView(s, intake)}};
      intake.updatedAt = ctx.at;
      intake.history.push(history(ctx, 'patient', 'updatePreparation', {fields: changed, ...(p.mode ? {mode: p.mode} : {})}));
      escalationStatus(intake, ctx);
      refresh(s, ctx, intake);
      return {patientId: intake.patientId, message: `Terminvorbereitung ergänzt (${entries.length} Antwort(en)).`, extra: {intakeId: intake.id, status: intake.status, prep: prepView(s, intake),
        ...(P.isEscalated(intake.flags) ? {escalation: escalationInfo(s, intake)} : {})}};
    }
    case 'confirmPreparation': {
      ctx.only(p, ['intakeId', 'intakeToken', 'mode'], 'confirmPreparation');
      const intake = prepIntakeOf(s, ctx, p, access);
      if (intake.status === 'abgebrochen') ctx.fail('Die Vorbereitung wurde verworfen.', 409, 'INTAKE_WITHDRAWN');
      if (intake.submittedAt && intake.status !== 'ergaenzung') return {unchanged: true, extra: {intakeId: intake.id, repeated: true, version: intake.prep.confirmations.at(-1)?.version ?? 0, prep: prepView(s, intake)}};
      refresh(s, ctx, intake);
      const unconfirmed = (intake.concern.locations ?? []).filter(l => !l.confirmed);
      if (unconfirmed.length && !P.isEscalated(intake.flags)) ctx.fail('Bitte bestätigen Sie zuerst jede markierte Stelle.', 409, 'INTAKE_INCOMPLETE');
      // R1b: Rückfrage zu einem Warnwort im eigenen Text muss beantwortet sein (ein Zeichen oder „Nein“).
      if (!P.isEscalated(intake.flags) && PP.prepPlan(intake).items.some(x => ['R1b', 'R1c', 'R1d'].includes(x.rule) && !x.done)) ctx.fail('Bitte beantworten Sie zuerst die Rückfrage zu den Warnzeichen.', 409, 'INTAKE_INCOMPLETE');
      const wasConfirmed = intake.prep.confirmations.length > 0;
      const lastSnap = intake.prep.confirmations.at(-1)?.snapshot;
      const changedFields = wasConfirmed ? AN.diffSnapshots(lastSnap, AN.snapshotOf(intake)).map(x => x.key) : [];
      // QA-Review Q10: erneutes Bestätigen ohne Änderung legt keine neue Fassung an.
      if (wasConfirmed && !changedFields.length && !P.isEscalated(intake.flags)) {
        intake.status = 'eingereicht';
        intake.history.push(history(ctx, 'patient', 'confirmPreparationUnchanged'));
        return {patientId: intake.patientId, message: 'Terminvorbereitung ohne Änderung erneut bestätigt (keine neue Fassung).', extra: {intakeId: intake.id, version: intake.prep.confirmations.at(-1).version, unchangedVersion: true, status: intake.status, prep: prepView(s, intake)}};
      }
      if (intake.status === 'ergaenzung') intake.status = 'eingereicht';
      submit(s, ctx, intake, {taskKey: 'prep'});
      const version = intake.prep.confirmations.length + 1;
      intake.prep.confirmations.push({version, at: ctx.at, snapshot: AN.snapshotOf(intake), ...(p.mode && ['dialog', 'formular'].includes(p.mode) ? {mode: p.mode} : {})});
      // QA-Review Q9: Schnappschüsse begrenzt; ältere Fassungen behalten Nummer und Zeit, ihr Inhalt wird verdichtet (nicht mehr vergleichbar).
      for (const c of intake.prep.confirmations.slice(0, -MAX_PREP_SNAPSHOTS)) if (c.snapshot) { delete c.snapshot; c.compacted = true; }
      if (wasConfirmed) {
        intake.prep.updatedSince = {version, at: ctx.at, changes: changedFields};
        reopenDoctor(intake, changedFields, ctx);
        // R11 (M11-1): Ergänzt die Patientin nach der ärztlichen Sichtung, ist die Entscheidung überholt (bleibt sichtbar, erneute Sichtung möglich).
        if (intake.sighting && !intake.sighting.staleSince) intake.sighting = {...intake.sighting, staleSince: ctx.at, staleVersion: version};
      }
      intake.history.push(history(ctx, 'patient', 'confirmPreparation', {version}));
      return {patientId: intake.patientId, message: wasConfirmed ? `Terminvorbereitung vom Patienten aktualisiert (Version ${version}).` : 'Terminvorbereitung vom Patienten bestätigt.',
        extra: {intakeId: intake.id, version, status: intake.status, statusWord: P.patientStatus(intake), prep: prepView(s, intake), ...(P.isEscalated(intake.flags) ? {escalation: escalationInfo(s, intake)} : {})}};
    }
    case 'reopenPreparation': {
      ctx.only(p, ['intakeId', 'intakeToken'], 'reopenPreparation');
      const intake = prepIntakeOf(s, ctx, p, access);
      if (!intake.submittedAt) return {unchanged: true, extra: {intakeId: intake.id, prep: prepView(s, intake)}};
      if (intake.status === 'erledigt') ctx.fail('Diese Vorbereitung ist abgeschlossen.', 409, 'INVALID_ACTION');
      // Runde 8 (O4): Stufe 2 nach ärztlicher Sichtung wieder ergänzbar (intake.escalation.reviewedBy); Stufe 1 nie.
      const reviewedLevel2 = intake.escalation?.level === 'heute' && Boolean(intake.escalation?.reviewedBy);
      if ((intake.status === 'eskaliert' || intake.escalatedOnce) && !reviewedLevel2) ctx.fail('Ihre Angaben wurden dringend weitergegeben. Ergänzungen bitte telefonisch.', 409, 'INTAKE_ESCALATED');
      if (intake.status === 'ergaenzung') return {unchanged: true, extra: {intakeId: intake.id, prep: prepView(s, intake)}};
      const appt = s.appointments.find(x => x.id === intake.relatedAppointmentId);
      if (!appt || appt.status !== 'booked') ctx.fail('Der Termin hat bereits begonnen oder ist nicht mehr gebucht.', 409, 'APPOINTMENT_NOT_UPCOMING');
      // Runde 8 (Restpunkt R8-I): Nach ärztlich gesichteter Stufe 2 gelten die Warnzeichen „heute“ für den damaligen Tag. Sie werden
      // mit Sichtung archiviert (bleiben in der Arztansicht sichtbar) und beim Ergänzen neu gefragt – sonst eskaliert jede Ergänzung erneut.
      if (reviewedLevel2 && intake.status !== 'ergaenzung') {
        intake.escalationHistory = [...(intake.escalationHistory ?? []), {...intake.escalation, signs: [...(intake.concern.urgentSigns ?? [])]}];
        intake.concern.urgentSigns = [];
        intake.concern.unknown = (intake.concern.unknown ?? []).filter(f => f !== 'concern.urgentSigns');
        if (intake.prep) for (const k of ['textWarningRecheck', 'neuroRecheck', 'legRecheck']) delete intake.prep[k];
        intake.concern.unknown = intake.concern.unknown.filter(f => !['prep.textWarningRecheck', 'prep.neuroRecheck', 'prep.legRecheck'].includes(f));
        intake.escalation = null;
        intake.escalatedOnce = false;
        intake.flags = (intake.flags ?? []).filter(f => f.code !== 'dringlich');
      }
      intake.status = 'ergaenzung';
      intake.updatedAt = ctx.at;
      intake.history.push(history(ctx, 'patient', 'reopenPreparation'));
      refresh(s, ctx, intake);
      return {patientId: intake.patientId, message: 'Terminvorbereitung zum Ergänzen geöffnet (bisherige Fassung bleibt erhalten).', extra: {intakeId: intake.id, status: intake.status, prep: prepView(s, intake)}};
    }
    case 'discardPreparation': {
      ctx.only(p, ['intakeId', 'intakeToken'], 'discardPreparation');
      const intake = prepIntakeOf(s, ctx, p, access);
      if (intake.submittedAt) ctx.fail('Bestätigte Angaben bleiben erhalten. Sie können sie ergänzen oder korrigieren.', 409, 'INTAKE_SUBMITTED');
      intake.status = 'abgebrochen';
      intake.withdrawnAt = ctx.at;
      intake.history.push(history(ctx, 'patient', 'discardPreparation'));
      closeTasks(s, intake);
      return {patientId: intake.patientId, message: 'Nicht bestätigte Terminvorbereitung verworfen.', extra: {intakeId: intake.id, status: intake.status}};
    }
    case 'requestFollowUp': {
      ctx.only(p, ['followUpId', 'preference'], 'requestFollowUp');
      const patient = sessionPatient(s, ctx, access);
      const open = (s.followUps ?? []).filter(f => f.patientId === patient.id && FOLLOWUP_OPEN.includes(f.status));
      let f;
      if (p.followUpId !== undefined) {
        f = (s.followUps ?? []).find(x => x.id === p.followUpId) ?? ctx.fail('Empfehlung nicht gefunden', 404, 'NOT_FOUND');
        if (f.patientId !== patient.id) ctx.fail('Kein Zugriff auf diese Empfehlung.', 403, 'NOT_OWNER');
        if (!FOLLOWUP_OPEN.includes(f.status)) ctx.fail('Zu dieser Empfehlung ist kein Termin mehr offen.', 409, 'FOLLOWUP_NOT_OPEN');
      } else if (open.length === 1) f = open[0];
      else ctx.fail(open.length ? 'Bitte wählen Sie die Empfehlung (followUpId).' : 'Es gibt keine offene Empfehlung der Praxis.', open.length ? 400 : 409, open.length ? 'INVALID_PAYLOAD' : 'FOLLOWUP_NOT_OPEN');
      const preference = preferenceOf(ctx, p.preference);
      const existing = s.intakes.find(i => i.kind === 'folgetermin' && i.followUpId === f.id && !['abgebrochen', 'gebucht', 'erledigt'].includes(i.status));
      if (existing) return {unchanged: true, extra: {...resultOf(s, existing), repeated: true}};
      const intake = sessionIntake(s, ctx, 'folgetermin', patient);
      intake.followUpId = f.id;
      if (!intake.identity.contact.preference) intake.identity.contact.preference = 'portal';
      submit(s, ctx, intake, {enforceComplete: false, taskKey: 'followup'});
      const r = ensureRequest(s, ctx, intake, {preference});
      intake.preference = preference;
      if (r && intake.status !== 'eskaliert') intake.status = 'termin_angefragt';
      f.history.push({at: ctx.at, actorId: PORTAL_ACTOR, from: f.status, to: f.status, note: 'Terminwunsch über das Patientenportal'});
      f.updatedAt = ctx.at;
      return {patientId: patient.id, message: 'Terminwunsch zu einer Folgetermin-Empfehlung aus dem Portal eingegangen.', extra: {...resultOf(s, intake), followUpId: f.id}};
    }
    case 'changeAppointment': {
      // Absage oder Verschiebung eigener Termine: das Portal ändert nie selbst (kein stilles Löschen); jeder Wunsch
      // wird ein Vorgang für das Team, mit Hinweis, ob die Frist aus phoneRules.cancel/reschedule eingehalten ist.
      ctx.only(p, ['appointmentId', 'change', 'preference', 'text'], 'changeAppointment');
      const patient = sessionPatient(s, ctx, access);
      const a = ownAppointment(s, ctx, patient, p.appointmentId);
      if (!['absagen', 'verschieben'].includes(p.change)) ctx.fail('change muss absagen oder verschieben sein', 400, 'INVALID_PAYLOAD');
      const preference = p.change === 'verschieben' ? preferenceOf(ctx, p.preference) : null;
      const existing = s.intakes.find(i => i.kind === 'termin_aendern' && i.relatedAppointmentId === a.id && i.change === p.change && !['abgebrochen', 'erledigt'].includes(i.status));
      if (existing) return {unchanged: true, extra: {...resultOf(s, existing), repeated: true, withinDeadline: existing.withinDeadline}};
      const rule = phoneRulesOf(s)[p.change === 'absagen' ? 'cancel' : 'reschedule'] ?? {};
      const now = nowOf(s, ctx.at);
      const dayMs = 86400000;
      const hoursBefore = ((parseIsoDate(a.date).time - parseIsoDate(now.date).time) / dayMs) * 24 + (minutesOf(a.start) - now.minutes) / 60;
      const withinDeadline = hoursBefore >= (rule.minHoursBefore ?? 0);
      const intake = sessionIntake(s, ctx, 'termin_aendern', patient);
      Object.assign(intake, {relatedAppointmentId: a.id, change: p.change, withinDeadline, preference});
      if (p.text !== undefined) patchOrFail(s, ctx, intake, {'concern.text': ctx.text(p.text, 'Hinweis', MAX_QUESTION)});
      if (!intake.identity.contact.preference) intake.identity.contact.preference = 'portal';
      submit(s, ctx, intake, {enforceComplete: false, taskKey: withinDeadline ? 'change' : 'changeShort'});
      return {patientId: patient.id, message: `Wunsch aus dem Portal: Termin am ${a.date} um ${a.start} ${p.change === 'absagen' ? 'absagen' : 'verschieben'} (${withinDeadline ? 'fristgerecht' : 'kurzfristig'}); Team prüft.`,
        extra: {...resultOf(s, intake), withinDeadline, minHoursBefore: rule.minHoursBefore ?? null}};
    }
    // ---------------------------------------------------------------- Runde 12 (Z3): Mein Termin – direkt außerhalb der Frist
    case 'cancelAppointment': {
      ctx.only(p, ['appointmentId', 'reason'], 'cancelAppointment');
      const patient = sessionPatient(s, ctx, access);
      const found = s.appointments.find(x => x.id === p.appointmentId) ?? ctx.fail('Termin nicht gefunden', 404, 'NOT_FOUND');
      if (found.patientId !== patient.id) ctx.fail('Kein Zugriff auf diesen Termin.', 403, 'NOT_OWNER');
      if (found.status === 'cancelled' && found.patientChange?.type === 'cancelled') return {unchanged: true, extra: {appointmentId: found.id, status: 'cancelled', statusWord: P.appointmentStatusWord(found), repeated: true}};
      const a = ownAppointment(s, ctx, patient, p.appointmentId);
      const reason = p.reason === undefined || p.reason === '' ? null : ctx.text(p.reason, 'Grund', 200);
      const deadline = deadlineOf(s, a, ctx.at);
      if (!deadline.canCancel) ctx.fail(`Ihr Termin ist in weniger als ${deadline.cancel} Stunden. Bitte senden Sie uns Ihre Absage als Wunsch; das Team meldet sich.`, 409, 'WITHIN_DEADLINE', {minHoursBefore: deadline.cancel});
      bookingProviderOf(s).cancel(s, ctx, {bookingId: a.id, reason: 'patient'});
      a.patientChange = {type: 'cancelled', at: ctx.at, ...(a.patientChange?.from ? {from: a.patientChange.from} : {})};
      if (reason) a.cancelNote = reason;
      // Buchungsvorgang erledigt, Anfrage zurückgezogen, Aufgaben zu; Vorbereitung bleibt als Nachweis, ihre Aufgaben entfallen.
      for (const intake of s.intakes.filter(i => i.appointmentId === a.id && !['abgebrochen', 'erledigt'].includes(i.status))) {
        intake.status = 'erledigt';
        intake.closed = {outcome: 'abgesagt', by: 'patient', at: ctx.at};
        intake.cancelledAppointmentIds = [...(intake.cancelledAppointmentIds ?? []), a.id];
        intake.history.push(history(ctx, 'patient', 'cancelAppointment', {appointmentId: a.id}));
        intake.updatedAt = ctx.at;
        closeTasks(s, intake);
      }
      for (const r of s.requests) if (r.id === a.requestId && r.status === 'booked') { r.status = r.bookedFromStatus === 'waitlist' ? 'waitlist' : 'pending'; delete r.bookedFromStatus; r.withdrawn = true; }
      for (const intake of s.intakes.filter(i => i.relatedAppointmentId === a.id && [PP.PREP_KIND, 'termin_aendern', 'vorbereiten'].includes(i.kind))) {
        for (const t of s.tasks) if (t.intakeId === intake.id && t.status !== 'done') { t.status = 'done'; t.closedNote = 'Termin vom Patienten abgesagt'; }
        if (intake.kind === 'termin_aendern' && !['abgebrochen', 'erledigt'].includes(intake.status)) { intake.status = 'erledigt'; intake.closed = {outcome: 'abgesagt', by: 'patient', at: ctx.at}; }
      }
      followUpCancelled(s, ctx, a);
      noticeTask(s, ctx, a, 'cancelled', 'Termin vom Patienten abgesagt (Portal) – zur Kenntnis');
      MSG.cancelMessages(s, ctx, a);
      return {patientId: patient.id, message: `Termin am ${a.date} um ${a.start} vom Patienten über das Portal abgesagt (fristgerecht).`, extra: {appointmentId: a.id, status: 'cancelled', statusWord: P.appointmentStatusWord(a)}};
    }
    case 'rescheduleAppointment': {
      ctx.only(p, ['appointmentId', 'slot', 'clientToken'], 'rescheduleAppointment');
      const patient = sessionPatient(s, ctx, access);
      const token = clientTokenOf(p.clientToken, ctx.fail, {required: true});
      const known = appointmentByToken(s, token);
      if (known) {
        if (known.id !== p.appointmentId || known.patientId !== patient.id) ctx.fail('clientToken gehört zu einem anderen Vorgang', 409, 'CLIENT_TOKEN_CONFLICT');
        return {unchanged: true, extra: {appointmentId: known.id, date: known.date, start: known.start, end: known.end, dateLabel: P.longDate(known.date), repeated: true}};
      }
      const a = ownAppointment(s, ctx, patient, p.appointmentId);
      const slot = p.slot;
      if (!slot || typeof slot !== 'object' || Array.isArray(slot) || Object.keys(slot).some(k => !['date', 'start'].includes(k)) || !parseIsoDate(slot.date) || minutesOf(slot.start) === null) ctx.fail('slot muss {date, start} sein', 400, 'INVALID_PAYLOAD');
      if (slot.date === a.date && slot.start === a.start) ctx.fail('Das ist Ihr bisheriger Termin.', 409, 'UNCHANGED');
      const deadline = deadlineOf(s, a, ctx.at);
      if (!deadline.canReschedule) ctx.fail(`Ihr Termin ist in weniger als ${deadline.reschedule} Stunden. Bitte senden Sie uns einen Wunsch; das Team meldet sich.`, 409, 'WITHIN_DEADLINE', {minHoursBefore: deadline.reschedule});
      const window = recommendedWindowOf(s, a);
      if (window && ((window.from && slot.date < window.from) || (window.to && slot.date > window.to))) ctx.fail('Diese Zeit liegt außerhalb des Zeitraums, den die Praxis empfohlen hat. Bitte wählen Sie eine Zeit im empfohlenen Zeitraum oder senden Sie uns einen Wunsch.', 409, 'OUTSIDE_WINDOW', {window});
      const {before} = bookingProviderOf(s).reschedule(s, ctx, {bookingId: a.id, slot, now: nowOf(s, ctx.at)});
      rememberToken(a, token);
      a.patientChange = {type: 'moved', at: ctx.at, from: a.patientChange?.from ?? before};
      followUpMoved(s, ctx, a, before);
      onPracticeMoved(s, {...ctx, userId: PORTAL_ACTOR}, a);
      noticeTask(s, ctx, a, 'moved', 'Termin vom Patienten verschoben (Portal) – zur Kenntnis');
      MSG.moveMessages(s, ctx, a, before);
      return {patientId: patient.id, message: `Termin vom Patienten über das Portal verschoben: ${before.date} ${before.start} → ${a.date} ${a.start} (fristgerecht).`,
        extra: {appointmentId: a.id, date: a.date, start: a.start, end: a.end, dateLabel: P.longDate(a.date)}};
    }
    // ---------------------------------------------------------------- Runde 12 (Z5): simuliertes, passwortloses Konto
    case 'createAccount': {
      ctx.only(p, ['email', 'privacyAck', 'reminders', 'intakeId', 'intakeToken'], 'createAccount');
      // Gast-Sitzung oder Vorgangsschlüssel eines gebuchten Vorgangs; das Konto gehört zum Fall aus dem Portal (nie zu einer Bestandsakte).
      let patient = access.patientId ? s.patients.find(x => x.id === (access.ownerId ?? access.patientId)) ?? null : null;
      if (!patient && p.intakeId !== undefined) { const intake = intakeFor(s, ctx, p, access); patient = intake.patientId ? s.patients.find(x => x.id === intake.patientId) ?? null : null; }
      if (!patient) ctx.fail(access.expired ? 'Ihre Sitzung ist abgelaufen. Bitte öffnen Sie Ihren Termin erneut.' : 'Ein Konto können Sie nach einer Buchung anlegen.', 401, access.expired ? 'SESSION_EXPIRED' : 'PATIENT_SESSION');
      if (AC.accountOfPatient(s, patient.id)) ctx.fail('Für diese Person gibt es schon ein Konto. Bitte melden Sie sich an.', 409, 'ACCOUNT_EXISTS');
      if (patient.source !== PORTAL_SOURCE) ctx.fail('Ein Konto können Sie nach einer Buchung über diese Seite anlegen.', 409, 'INVALID_ACTION');
      if (typeof p.email !== 'string' || p.email.length > P.MAX_EMAIL || !AC.validEmail(p.email)) ctx.fail('Bitte geben Sie eine (erfundene) E-Mail-Adresse an.', 400, 'INVALID_PAYLOAD');
      const email = AC.normalizeEmail(p.email);
      if (AC.accountByEmail(s, email)) ctx.fail('Diese Adresse wird in der Testumgebung schon verwendet. Bitte nehmen Sie eine andere erfundene Adresse.', 409, 'EMAIL_TAKEN');
      const r = p.reminders;
      if (r !== undefined && (!r || typeof r !== 'object' || Array.isArray(r) || Object.keys(r).some(k => !['wanted', 'channel'].includes(k)) || !['ja', 'nein'].includes(r.wanted) || (r.channel !== undefined && r.channel !== null && !['email', 'sms'].includes(r.channel)))) ctx.fail('reminders: {wanted: ja|nein, channel?: email|sms}', 400, 'INVALID_PAYLOAD');
      const privacy = privacyAck(s, ctx, {}, p.privacyAck);
      const account = {id: ctx.id('account'), patientId: patient.id, email, createdAt: ctx.at, simulated: true, verified: false,
        consents: {privacy, reminders: {wanted: r?.wanted ?? patient.reminders?.wanted ?? 'nein', channel: r?.wanted === 'ja' ? (r.channel ?? 'email') : null, at: ctx.at}}, lastLoginAt: null, login: null};
      s.accounts.push(account);
      const issued = AC.issueLoginCode(account, ctx.at);
      const content = MSG.codeMessageContent(email, issued);
      MSG.addMessage(s, ctx, {patientId: patient.id, accountId: account.id, channel: 'email', kind: 'code', title: content.title, text: content.text, code: issued.code, to: email});
      return {patientId: patient.id, message: 'Simuliertes Konto der Patientenseite angelegt (passwortlos, ohne Versand).', extra: {accountId: account.id, email, simulatedMessage: content}};
    }
    case 'requestLoginCode': {
      ctx.only(p, ['email'], 'requestLoginCode');
      if (typeof p.email !== 'string' || p.email.length > P.MAX_EMAIL || !AC.validEmail(p.email)) ctx.fail('Bitte geben Sie eine E-Mail-Adresse an.', 400, 'INVALID_PAYLOAD');
      const email = AC.normalizeEmail(p.email);
      const account = AC.accountByEmail(s, email);
      // Gleiche Antwort mit und ohne Konto (keine Auskunft über die Existenz): ohne Konto ein Code, der nie passt.
      // Prüfschleife 1 (RP1-18): Im Testmodus (nur erfundene Daten) ehrlich statt eines Codes, der nie passt. KI-Festlegung R12; ohne Testmodus unverändert.
      if (!account && TR.testRunActive(s)) return {unchanged: true, extra: {sent: false, code: 'NO_ACCOUNT', reason: 'Zu dieser Adresse gibt es in der Testumgebung kein Konto. Prüfen Sie die Adresse oder legen Sie nach einer Buchung ein Konto an.'}};
      if (!account) return {unchanged: true, extra: {sent: true, simulatedMessage: MSG.codeMessageContent(email, AC.decoyLoginCode(ctx.at))}};
      const issued = AC.issueLoginCode(account, ctx.at);
      const content = MSG.codeMessageContent(email, issued);
      s.messages = s.messages.filter(m => !(m.kind === 'code' && m.accountId === account.id));
      MSG.addMessage(s, ctx, {patientId: account.patientId, accountId: account.id, channel: 'email', kind: 'code', title: content.title, text: content.text, code: issued.code, to: email});
      return {message: 'Einmalcode für ein simuliertes Konto erzeugt (kein Versand).', extra: {sent: true, simulatedMessage: content}};
    }
    // ---------------------------------------------------------------- Prüfschleife 1 (RP1-6): Buchungscode erneut zusenden (simuliert)
    case 'resendManageCode': {
      ctx.only(p, ['contact', 'birthDate'], 'resendManageCode');
      const raw = typeof p.contact === 'string' ? p.contact.trim() : '';
      const digits = raw.replace(/\D/g, '');
      const email = AC.validEmail(raw) ? AC.normalizeEmail(raw) : null;
      const mobile = !email && /^[0-9 +()\/-]{5,30}$/.test(raw) && digits.length >= 5 ? digits : null;
      if (!raw || raw.length > P.MAX_EMAIL || (!email && !mobile)) ctx.fail('Bitte geben Sie die E-Mail-Adresse oder Mobilnummer aus der Buchung an.', 400, 'INVALID_PAYLOAD');
      if (typeof p.birthDate !== 'string' || !parseIsoDate(p.birthDate)) ctx.fail('Bitte geben Sie das Geburtsdatum an (JJJJ-MM-TT).', 400, 'INVALID_PAYLOAD');
      const content = code => MSG.manageCodeMessageContent({channel: email ? 'email' : 'sms', to: raw}, code);
      // Gleiche Antwort mit und ohne Treffer; nie eine Bestandsakte (nur Fälle aus dem Portal), nur gebuchte, kommende Termine.
      const people = new Set(s.patients.filter(x => x.source === PORTAL_SOURCE && x.birthDate === p.birthDate
        && (email ? AC.normalizeEmail(x.contact?.email ?? '') === email : String(x.contact?.mobile ?? '').replace(/\D/g, '') === mobile)).map(x => x.id));
      const a = s.appointments.filter(x => people.has(x.patientId) && x.status === 'booked' && x.manageCodeHash && x.date >= s.settings.demoDate).sort((x, y) => `${x.date}T${x.start}`.localeCompare(`${y.date}T${y.start}`))[0] ?? null;
      // Prüfschleife 2 (RP2-3): ohne Treffer kein Code in der Vorschau (auch kein Lockcode); Antwortform, reply und Version bleiben gleich.
      if (!a) return {unchanged: true, extra: {sent: true, reply: MSG.RESEND_REPLY, simulatedMessage: MSG.noManageCodeMessageContent({channel: email ? 'email' : 'sms', to: raw})}};
      const known = s.messages.find(m => m.appointmentId === a.id && m.kind === 'bestaetigung' && m.code && AC.manageHash(AC.normalizeManageCode(m.code)) === a.manageCodeHash)?.code ?? null;
      if (known) return {unchanged: true, extra: {sent: true, reply: MSG.RESEND_REPLY, simulatedMessage: content(known)}};
      const code = AC.assignManageCode(s, a);
      return {patientId: a.patientId, message: 'Buchungscode neu vergeben und angezeigt (simuliert, kein Versand).', extra: {sent: true, reply: MSG.RESEND_REPLY, simulatedMessage: content(code)}};
    }
    // ---------------------------------------------------------------- Prüfschleife 1 (RP1-8): Kurzweg „Unterlagen senden“ ohne Pflichtfragen
    case 'sendDocuments': {
      ctx.only(p, ['intakeId', 'intakeToken', 'appointmentId', 'note'], 'sendDocuments');
      const intake = intakeFor(s, ctx, p, access);
      if (intake.kind !== 'unterlagen') ctx.fail('Nur für „Unterlagen senden“.', 409, 'INVALID_ACTION');
      if (intake.status === 'abgebrochen') ctx.fail('Das Anliegen wurde zurückgezogen.', 409, 'INTAKE_WITHDRAWN');
      const afterSubmit = 'Ihre Unterlage ist bei der Praxis. Das Team sieht sie vor Ihrem Termin an.';
      if (intake.submittedAt && intake.status !== 'rueckfrage') return {unchanged: true, extra: {intakeId: intake.id, status: intake.status, statusWord: P.patientStatus(intake), afterSubmit, repeated: true}};
      if (!intake.uploads.length) ctx.fail('Bitte wählen Sie zuerst eine Datei.', 409, 'INTAKE_INCOMPLETE');
      if (p.appointmentId !== undefined) intake.relatedAppointmentId = ownAppointment(s, ctx, sessionPatient(s, ctx, access), p.appointmentId).id;
      const patch = {...(p.note !== undefined && p.note !== '' ? {'concern.text': ctx.text(p.note, 'Hinweis', MAX_QUESTION)} : {}), ...(intake.identity.contact.preference ? {} : {'identity.contact.preference': 'portal'})};
      if (Object.keys(patch).length) patchOrFail(s, ctx, intake, patch);
      intake.shortPath = true;
      submit(s, ctx, intake, {enforceComplete: false, taskKey: 'upload'});
      return {patientId: intake.patientId, message: intake.status === 'eskaliert' ? 'Unterlagen aus dem Portal dringend weitergegeben (Wortliste, fachlich zu prüfen).' : 'Unterlagen aus dem Patientenportal eingegangen (Kurzweg).',
        extra: {...resultOf(s, intake), ...(intake.status === 'eskaliert' ? {} : {afterSubmit})}};
    }
    case 'addUpload': {
      // Nur intern aus dem Store (geprüfter Inhalt, SHA-256). Metadaten in den Zustand, Inhalt als Datei.
      ctx.only(p, ['intakeId', 'intakeToken', 'file'], 'addUpload');
      const file = ctx.internal?.upload;
      if (!file) ctx.fail('Unterlagen nur über den Upload-Endpunkt', 400, 'INVALID_ACTION');
      const intake = intakeFor(s, ctx, p, access);
      if (intake.status === 'abgebrochen') ctx.fail('Das Anliegen wurde zurückgezogen.', 409, 'INTAKE_WITHDRAWN');
      const limits = rules.uploads;
      if (!limits.types.includes(file.type)) ctx.fail('Bitte senden Sie ein PDF oder ein Foto (JPG, PNG).', 415, 'UPLOAD_TYPE');
      if (file.size > limits.maxBytes) ctx.fail('Die Datei ist größer als 2 MB.', 413, 'UPLOAD_TOO_LARGE');
      if (intake.uploads.length >= limits.maxPerIntake) ctx.fail(`Höchstens ${limits.maxPerIntake} Dateien je Anliegen.`, 409, 'UPLOAD_LIMIT');
      const upload = {id: ctx.id('upload'), intakeId: intake.id, name: file.name, type: file.type, size: file.size, sha256: file.sha256, storedAt: ctx.at, status: 'ungeprüft'};
      s.uploads.push(upload);
      intake.uploads.push(upload.id);
      intake.updatedAt = ctx.at;
      intake.history.push(history(ctx, 'patient', 'addUpload', {uploadId: upload.id}));
      refresh(s, ctx, intake);
      reopenDoctor(intake, ['uploads'], ctx);
      if (intake.submittedAt) ensureTask(s, ctx, intake, 'upload');
      return {patientId: intake.patientId, message: 'Unterlage über das Patientenportal hochgeladen (ungeprüft).', extra: {intakeId: intake.id, uploadId: upload.id}};
    }
    default:
      return ctx.fail('Unbekannte Aktion');
  }
}

// Vorgang einer Demo-Sitzung (Frage, Veränderung, Vorbereitung, Folgetermin, Terminänderung): vorbelegt, mit Schlüssel.
function sessionIntake(s, ctx, kind, patient, options = {}) {
  const intake = blankIntake(s, ctx, kind, patient, newIntakeToken());
  prefill(intake, patient, options);
  s.intakes.push(intake);
  return intake;
}
function lastTreatment(s, patientId) {
  return s.appointments.filter(a => a.patientId === patientId && ['completed', 'aftercare', 'in_consultation'].includes(a.status))
    .sort((x, y) => `${y.date}T${y.start}`.localeCompare(`${x.date}T${x.start}`))[0] ?? null;
}
// R3-4: Empfohlener Zeitraum eines Termins, der aus einer Empfehlung der Praxis (Folgetermin-Auftrag) gebucht wurde; sonst null.
function recommendedWindowOf(s, a) {
  const f = (s.followUps ?? []).find(x => x.bookedAppointmentId === a.id && x.window && (x.window.from || x.window.to));
  return f ? {from: f.window.from ?? null, to: f.window.to ?? null} : null;
}
function ownAppointment(s, ctx, patient, appointmentId) {
  const a = s.appointments.find(x => x.id === appointmentId) ?? ctx.fail('Termin nicht gefunden', 404, 'NOT_FOUND');
  if (a.patientId !== patient.id) ctx.fail('Kein Zugriff auf diesen Termin.', 403, 'NOT_OWNER');
  if (a.status !== 'booked' || a.date < s.settings.demoDate) ctx.fail('Nur kommende, gebuchte Termine.', 409, 'APPOINTMENT_NOT_UPCOMING');
  // Prüfschleife 1 (RT1-4): im Testmodus auch nicht mehr, sobald der Termin begonnen hat.
  if (startedOf(s, a, ctx.at)) ctx.fail('Dieser Termin hat schon begonnen. Bitte wenden Sie sich an die Praxis.', 409, 'APPOINTMENT_NOT_UPCOMING');
  return a;
}
// Bitte mitbringen: Weg des Vorgangs und Vorbereitung der Terminart (Telefonregelwerk, Patientenwortlaut dort).
function requiredDocuments(s, appointment, intake = null) {
  const prep = (phoneRulesOf(s).types ?? []).find(t => t.id === appointment.type)?.prep ?? [];
  // Prüfschleife 1 (RP1-21): Patientenwortlaut ohne das Fachwort „Bildgebung“.
  return [...new Set([...(intake?.path?.requiredDocuments ?? []), ...prep])].map(text => text.replace('Vorbefunde und Bildgebung, falls vorhanden', 'Frühere Befunde und Röntgen- oder MRT-Bilder, falls vorhanden'));
}

// ---------------------------------------------------------------- Praxisaktionen

const practiceIntake = (s, ctx, id) => ctx.find(s.intakes, id, 'Portal-Vorgang');
const questionItems = (s, ctx, value) => {
  const max = rulesOf(s).teamQuestions?.maxItems ?? 3;
  if (!Array.isArray(value) || !value.length || value.length > max || value.some(x => typeof x !== 'string' || !x.trim() || x.trim().length > MAX_ITEM)) ctx.fail(`missing: 1 bis ${max} Punkte mit je höchstens ${MAX_ITEM} Zeichen`, 400, 'INVALID_PAYLOAD');
  return [...new Set(value.map(x => x.trim()))];
};
const noteOf = (ctx, value) => (value === undefined || value === '' ? null : ctx.text(value, 'Notiz', MAX_NOTE));
function askPatient(s, ctx, intake, items, by) {
  if (intake.review.question?.open) ctx.fail('Zu diesem Vorgang ist bereits eine Rückfrage offen. Bitte telefonisch klären.', 409, 'INTAKE_QUESTION_OPEN');
  if (!intake.submittedAt) ctx.fail('Der Vorgang ist noch nicht gesendet.', 409, 'INTAKE_NOT_SUBMITTED');
  if (['gebucht', 'abgebrochen', 'erledigt'].includes(intake.status)) ctx.fail(`Der Vorgang ist ${intake.status}.`, 409, 'INTAKE_CLOSED');
  intake.review.question = {open: true, items, by, at: ctx.at};
  intake.status = 'rueckfrage';
}

export function applyPortalAction(s, ctx, type, p = {}) {
  lists(s);
  switch (type) {
    case 'reviewIntake': {
      ctx.only(p, ['intakeId', 'verdict', 'missing', 'note'], 'reviewIntake');
      const intake = practiceIntake(s, ctx, p.intakeId);
      // Runde 7 (QA-Review Q7): Rückfragen zur Terminvorbereitung sind (noch) nicht abgebildet – der Patient kann sie dort nicht beantworten.
      if (intake.kind === PP.PREP_KIND && p.verdict === 'rueckfrage') ctx.fail('Rückfragen zur Terminvorbereitung bitte im Termin oder telefonisch klären (in der Demo nicht abgebildet).', 409, 'INVALID_ACTION');
      if (!['geprueft', 'rueckfrage'].includes(p.verdict)) ctx.fail('verdict muss geprueft oder rueckfrage sein', 400, 'INVALID_PAYLOAD');
      const note = noteOf(ctx, p.note);
      if (p.verdict === 'geprueft') {
        if (!intake.submittedAt) ctx.fail('Der Vorgang ist noch nicht gesendet.', 409, 'INTAKE_NOT_SUBMITTED');
        if (intake.review.team.status === 'geprueft' && !intake.review.team.changedSince) ctx.fail('Seit der letzten Prüfung hat sich nichts geändert.', 409, 'ALREADY_REVIEWED');
        intake.review.team = {status: 'geprueft', by: ctx.userId, at: ctx.at, ...(note ? {note} : {})};
        if (intake.status === 'eingereicht') intake.status = intake.patientId && !isPlaceholder(s, intake.patientId) ? 'zugeordnet' : 'in_pruefung';
        closeTasks(s, intake, ['review', 'open']);
      } else {
        const items = questionItems(s, ctx, p.missing);
        askPatient(s, ctx, intake, items, ctx.userId);
        intake.review.team = {status: 'rueckfrage', by: ctx.userId, at: ctx.at, ...(note ? {note} : {})};
      }
      intake.history.push(history(ctx, 'praxis', 'reviewIntake', {verdict: p.verdict}));
      intake.updatedAt = ctx.at;
      refresh(s, ctx, intake);
      if (intake.requestId) ensureRequest(s, ctx, intake);
      return {patientId: intake.patientId, message: p.verdict === 'geprueft' ? 'Portal-Vorgang administrativ geprüft.' : `Rückfrage an die Patientin bzw. den Patienten (${intake.review.question.items.length} Punkt(e)).`, extra: {intakeId: intake.id}};
    }
    case 'linkIntake': {
      ctx.only(p, ['intakeId', 'patientId'], 'linkIntake');
      const intake = practiceIntake(s, ctx, p.intakeId);
      const target = ctx.find(s.patients, p.patientId, 'Fall');
      if (target.placeholder) ctx.fail('Ein Platzhalterfall kann kein Ziel einer Zuordnung sein.', 400, 'INVALID_PAYLOAD');
      if (intake.patientId === target.id) ctx.fail('Der Vorgang ist diesem Fall bereits zugeordnet.', 409, 'ALREADY_LINKED');
      if (intake.patientId && !isPlaceholder(s, intake.patientId)) ctx.fail('Der Vorgang ist bereits einem anderen Fall zugeordnet.', 409, 'ALREADY_LINKED');
      const placeholder = intake.patientId ? s.patients.find(x => x.id === intake.patientId) : null;
      moveIntakeTo(s, ctx, intake, target.id);
      if (placeholder) placeholder.linkedTo = target.id;
      if (['eingereicht', 'in_pruefung'].includes(intake.status)) intake.status = 'zugeordnet';
      closeTasks(s, intake, ['identity']);
      intake.history.push(history(ctx, 'praxis', 'linkIntake', {patientId: target.id}));
      intake.updatedAt = ctx.at;
      refresh(s, ctx, intake);
      return {patientId: target.id, message: 'Portal-Vorgang ausdrücklich einem bestehenden Fall zugeordnet.', extra: {intakeId: intake.id}};
    }
    case 'createPatientFromIntake': {
      ctx.only(p, ['intakeId'], 'createPatientFromIntake');
      const intake = practiceIntake(s, ctx, p.intakeId);
      if (intake.patientId && !isPlaceholder(s, intake.patientId)) ctx.fail('Der Vorgang ist bereits einem Fall zugeordnet.', 409, 'ALREADY_LINKED');
      if (!intake.identity.name || !intake.identity.birthDate) ctx.fail('Für eine Fallanlage braucht es Name und Geburtsdatum.', 409, 'IDENTITY_INCOMPLETE');
      let patient = intake.patientId ? s.patients.find(x => x.id === intake.patientId) : null;
      if (patient) Object.assign(patient, {placeholder: false, caseTitle: 'Neuaufnahme · Patientenportal (Demo)', createdBy: ctx.userId});
      else { patient = patientFromIntake(s, ctx, intake, {placeholder: false}); patient.createdBy = ctx.userId; moveIntakeTo(s, ctx, intake, patient.id); }
      if (['eingereicht', 'in_pruefung'].includes(intake.status)) intake.status = 'zugeordnet';
      intake.history.push(history(ctx, 'praxis', 'createPatientFromIntake', {patientId: patient.id}));
      intake.updatedAt = ctx.at;
      refresh(s, ctx, intake);
      return {patientId: patient.id, message: 'Fall aus einem Portal-Vorgang angelegt (Identität ungeprüft).', extra: {intakeId: intake.id}};
    }
    case 'doctorReviewIntake': {
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['intakeId', 'verdict', 'note', 'missing', 'typeId', 'timeframe'], 'doctorReviewIntake');
      const intake = practiceIntake(s, ctx, p.intakeId);
      if (!['bestaetigt', 'rueckfrage', 'uebergabe_team'].includes(p.verdict)) ctx.fail('verdict muss bestaetigt, rueckfrage oder uebergabe_team sein', 400, 'INVALID_PAYLOAD');
      if (intake.review.doctor.status === 'nicht_erforderlich') ctx.fail('Für diesen Vorgang ist keine ärztliche Prüfung vorgesehen.', 409, 'DOCTOR_REVIEW_NOT_REQUIRED');
      if (intake.review.doctor.status !== 'offen') ctx.fail('Seit der letzten ärztlichen Prüfung hat sich nichts geändert.', 409, 'ALREADY_REVIEWED');
      // R13 Schleife 1 (RA1-1): Bei offener Sichtung erledigt nur die Sichtungsentscheidung (decideSighting) den Vorgang, nicht „Gesehen“.
      if (p.verdict !== 'rueckfrage' && intake.kind === 'voranamnese' && !intake.sighting && (s.tasks ?? []).some(t => t.intakeId === intake.id && t.status !== 'done' && String(t.portalTask ?? '').startsWith('sichtung:')))
        ctx.fail('Erst die Sichtung entscheiden (Heute einbestellen · Termin bleibt · Rückruf).', 409, 'SIGHTING_REQUIRED');
      const note = noteOf(ctx, p.note);
      const previous = intake.review.doctor;
      if (intake.escalation && p.verdict !== 'rueckfrage') intake.escalation = {...intake.escalation, reviewedBy: ctx.userId, reviewedAt: ctx.at};
      if (p.timeframe !== undefined && !DOCTOR_TIMEFRAMES[p.timeframe]) ctx.fail(`timeframe muss ${Object.keys(DOCTOR_TIMEFRAMES).join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      if (p.typeId !== undefined && !typeOf(s, p.typeId)) ctx.fail('typeId unbekannt', 400, 'INVALID_PAYLOAD');
      if (p.verdict === 'uebergabe_team' && (!p.typeId || !p.timeframe)) ctx.fail('Für die Übergabe an das Team sind Terminart (typeId) und Zeitfenster (timeframe) nötig.', 400, 'INVALID_PAYLOAD');
      if (p.verdict !== 'uebergabe_team' && p.typeId !== undefined) ctx.fail('typeId nur bei uebergabe_team', 400, 'INVALID_PAYLOAD');
      const entry = {by: ctx.userId, at: ctx.at, decision: p.verdict, ...(note ? {note} : {}), ...(p.timeframe ? {timeframe: p.timeframe, timeframeLabel: DOCTOR_TIMEFRAMES[p.timeframe]} : {}), ...(p.typeId ? {typeId: p.typeId} : {})};
      if (p.verdict === 'rueckfrage') {
        askPatient(s, ctx, intake, questionItems(s, ctx, p.missing), ctx.userId);
        intake.review.doctor = {status: 'rueckfrage', ...entry, history: [...(previous.history ?? []), entry]};
      } else {
        if (p.missing !== undefined) ctx.fail('missing nur bei rueckfrage', 400, 'INVALID_PAYLOAD');
        intake.review.doctor = {status: 'bestaetigt', ...entry, history: [...(previous.history ?? []), entry]};
        if (intake.status === 'eskaliert') intake.status = 'in_pruefung';
      }
      closeTasks(s, intake, ['doctor']);
      // QA-Review Q8-2 / Praxisreview A8-3: Terminvorbereitung – nach ärztlicher Sichtung sind „Arzt informieren“ (Stufe 1/2) und
      // „Sichtung heute“ erledigt (Vermerk am Eintrag). Eine Rückfrage an den Patienten lässt sie offen.
      if (intake.kind === PP.PREP_KIND && p.verdict !== 'rueckfrage') {
        for (const t of s.tasks) if (t.intakeId === intake.id && t.status !== 'done' && (t.portalTask === 'urgent' || String(t.portalTask).startsWith(SIGHT_PREFIX))) { t.status = 'done'; t.closedNote = `ärztlich gesichtet (${ctx.userId})`; }
      }
      if (p.verdict === 'uebergabe_team') {
        // Übergabe: Terminart aus der Entscheidung, Anfrage im Eingang (buchbar ohne Neueingabe), Teamaufgabe mit Zeitfenster.
        intake.suggestedType = p.typeId;
        intake.handover = {typeId: p.typeId, timeframe: p.timeframe, timeframeLabel: DOCTOR_TIMEFRAMES[p.timeframe], by: ctx.userId, at: ctx.at, ...(note ? {note} : {})};
        refresh(s, ctx, intake);
        const r = ensureRequest(s, ctx, intake);
        if (r) { r.reason = `${P.kindLabel(intake.kind, rulesOf(s))}${intake.concern.region ? ` · ${intake.concern.region}` : ''} (Portal, ärztliche Übergabe: ${DOCTOR_TIMEFRAMES[p.timeframe]})`; r.type = p.typeId; }
        ensureTask(s, ctx, intake, 'handover', {today: p.timeframe === 'heute', title: `Übergabe vom Arzt: ${typeOf(s, p.typeId)?.label ?? p.typeId}, ${DOCTOR_TIMEFRAMES[p.timeframe]} (Portal)`});
        closeTasks(s, intake, ['urgent', 'callToday']);
      }
      intake.history.push(history(ctx, 'praxis', 'doctorReviewIntake', {verdict: p.verdict}));
      intake.updatedAt = ctx.at;
      refresh(s, ctx, intake);
      return {patientId: intake.patientId, message: `Ärztliche Prüfung eines Portal-Vorgangs: ${p.verdict}.`, extra: {intakeId: intake.id}};
    }
    case 'replyIntake': {
      // Kurze Antwort des Teams, sichtbar im geschützten Bereich bzw. im Vorgang der Patientin. Kein Modell, kein Befund.
      ctx.only(p, ['intakeId', 'text', 'close'], 'replyIntake');
      const intake = practiceIntake(s, ctx, p.intakeId);
      if (!intake.submittedAt) ctx.fail('Der Vorgang ist noch nicht gesendet.', 409, 'INTAKE_NOT_SUBMITTED');
      if (['abgebrochen', 'erledigt'].includes(intake.status)) ctx.fail(`Der Vorgang ist ${intake.status}.`, 409, 'INTAKE_CLOSED');
      const text = ctx.text(p.text, 'Antwort', MAX_NOTE);
      if (p.close !== undefined && typeof p.close !== 'boolean') ctx.fail('close muss boolean sein', 400, 'INVALID_PAYLOAD');
      intake.replies = [...(intake.replies ?? []), {text, by: ctx.userId, at: ctx.at}];
      // Runde 12 (Z3): Antwort zusätzlich als simulierte Nachricht „auf der Seite“ (ohne Mitarbeitername).
      if (intake.patientId) { const m = MSG.addMessage(s, ctx, {patientId: intake.patientId, channel: 'seite', kind: 'antwort', title: 'Antwort der Praxis', text}); if (intake.test) m.test = true; }
      closeTasks(s, intake, ['question']);
      const close = p.close ?? intake.kind === 'frage';
      if (close) { intake.status = 'erledigt'; intake.closed = {outcome: 'beantwortet', by: ctx.userId, at: ctx.at}; closeTasks(s, intake); for (const r of s.requests) if (r.intakeId === intake.id && r.status !== 'booked') r.withdrawn = true; }
      intake.history.push(history(ctx, 'praxis', 'replyIntake', {closed: close}));
      intake.updatedAt = ctx.at;
      refresh(s, ctx, intake);
      return {patientId: intake.patientId, message: close ? 'Portal-Vorgang beantwortet und erledigt.' : 'Antwort an die Patientin bzw. den Patienten im Portal hinterlegt.', extra: {intakeId: intake.id, status: intake.status}};
    }
    case 'closeIntake': {
      // Abschluss mit Ergebnis (Rückruf erledigt, doppelt, telefonisch geklärt …): Status erledigt, alle Aufgaben zu, Patientenwort „erledigt“.
      ctx.only(p, ['intakeId', 'outcome', 'note'], 'closeIntake');
      const intake = practiceIntake(s, ctx, p.intakeId);
      if (intake.kind === PP.PREP_KIND) ctx.fail('Eine Terminvorbereitung wird nicht abgeschlossen; sie gehört zum Termin (Ansicht #/voranamnese).', 409, 'INVALID_ACTION');
      if (!CLOSE_OUTCOMES.includes(p.outcome)) ctx.fail(`outcome muss ${CLOSE_OUTCOMES.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      if (intake.status === 'erledigt') return {unchanged: true, extra: {intakeId: intake.id, status: intake.status, repeated: true}};
      if (intake.status === 'abgebrochen') ctx.fail('Der Vorgang wurde zurückgezogen.', 409, 'INTAKE_CLOSED');
      if (intake.status === 'gebucht' && p.outcome !== 'abgesagt') ctx.fail('Für diesen Vorgang ist ein Termin gebucht; er wird mit dem Termin abgeschlossen.', 409, 'INTAKE_BOOKED');
      if (intake.status === 'eskaliert' && intake.review.doctor.status === 'offen') ctx.fail('Dringlicher Vorgang: erst die ärztliche Prüfung abschließen.', 409, 'DOCTOR_REVIEW_OPEN');
      const note = noteOf(ctx, p.note);
      intake.status = 'erledigt';
      intake.closed = {outcome: p.outcome, by: ctx.userId, at: ctx.at, ...(note ? {note} : {})};
      // Ungeprüfte Unterlagen: Prüfaufgabe bleibt offen (MFA-Review R1), der Vorgang wird trotzdem erledigt.
      const unchecked = intake.uploads.some(id => s.uploads.find(u => u.id === id)?.status !== 'geprüft');
      closeTasks(s, intake, unchecked ? Object.keys(TASK_TITLES).filter(k => k !== 'upload') : null);
      for (const r of s.requests) if (r.intakeId === intake.id && r.status !== 'booked') r.withdrawn = true;
      intake.history.push(history(ctx, 'praxis', 'closeIntake', {outcome: p.outcome}));
      intake.updatedAt = ctx.at;
      refresh(s, ctx, intake);
      return {patientId: intake.patientId, message: `Portal-Vorgang erledigt (${p.outcome}).`, extra: {intakeId: intake.id, status: intake.status}};
    }
    case 'correctIntakeLocation': {
      // Ärztliche Korrektur einer markierten Stelle: steht neben der Originalangabe, überschreibt sie nie (Ergänzungsauftrag 13.11.).
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['intakeId', 'locationId', 'zoneId', 'note'], 'correctIntakeLocation');
      const intake = practiceIntake(s, ctx, p.intakeId);
      const location = (intake.concern.locations ?? []).find(l => l.id === p.locationId);
      if (!location) ctx.fail('Stelle nicht gefunden', 404, 'NOT_FOUND');
      if (!zoneById(p.zoneId)) ctx.fail('zoneId unbekannt', 400, 'INVALID_PAYLOAD');
      if (p.zoneId === location.zoneId) ctx.fail('Die Korrektur entspricht der Angabe des Patienten.', 409, 'UNCHANGED');
      const note = noteOf(ctx, p.note);
      intake.doctorCorrections = [...(intake.doctorCorrections ?? []), {target: 'location', locationId: location.id, from: location.zoneId, to: p.zoneId, by: ctx.userId, at: ctx.at, ...(note ? {note} : {})}];
      intake.history.push(history(ctx, 'praxis', 'correctIntakeLocation', {locationId: location.id}));
      intake.updatedAt = ctx.at;
      return {patientId: intake.patientId, message: 'Ärztliche Korrektur einer markierten Stelle (Patientenangabe bleibt erhalten).', extra: {intakeId: intake.id}};
    }
    case 'noteHypothesis': {
      // Notiz des Arztes zu einer Hypothese der Entscheidungshilfe. Nie Diagnose, Arztbrief oder Abrechnung.
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['intakeId', 'hypothesisId', 'status', 'note'], 'noteHypothesis');
      const intake = practiceIntake(s, ctx, p.intakeId);
      if (typeof p.hypothesisId !== 'string' || !/^[a-z0-9-]{1,60}$/.test(p.hypothesisId)) ctx.fail('hypothesisId ungültig', 400, 'INVALID_PAYLOAD');
      if (!HYPOTHESIS_NOTE_STATUSES.includes(p.status)) ctx.fail(`status muss ${HYPOTHESIS_NOTE_STATUSES.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const note = noteOf(ctx, p.note);
      intake.hypothesisNotes = {...(intake.hypothesisNotes ?? {}), [p.hypothesisId]: {status: p.status, by: ctx.userId, at: ctx.at, ...(note ? {note} : {})}};
      intake.updatedAt = ctx.at;
      return {patientId: intake.patientId, message: 'Notiz zu einer Hypothese der Entscheidungshilfe (keine Diagnose).', extra: {intakeId: intake.id}};
    }
    case 'confirmIntakeItems': {
      // Ärztliche Bestätigung einzelner Patientenangaben (z. B. nach der Untersuchung). Kennzeichnung, keine Umdeutung.
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['intakeId', 'fields', 'note'], 'confirmIntakeItems');
      const intake = practiceIntake(s, ctx, p.intakeId);
      if (!Array.isArray(p.fields) || !p.fields.length || p.fields.length > 20 || p.fields.some(f => !P.PORTAL_FIELDS[f])) ctx.fail('fields: 1 bis 20 bekannte Felder', 400, 'INVALID_PAYLOAD');
      const note = noteOf(ctx, p.note);
      const confirmed = {...(intake.doctorConfirmedItems ?? {})};
      for (const field of p.fields) confirmed[field] = {by: ctx.userId, at: ctx.at, ...(note ? {note} : {})};
      intake.doctorConfirmedItems = confirmed;
      intake.history.push(history(ctx, 'praxis', 'confirmIntakeItems', {fields: [...p.fields]}));
      intake.updatedAt = ctx.at;
      return {patientId: intake.patientId, message: `Ärztlich bestätigt: ${p.fields.length} Patientenangabe(n).`, extra: {intakeId: intake.id}};
    }
    case 'reviewUpload': {
      ctx.only(p, ['uploadId', 'status', 'note'], 'reviewUpload');
      const upload = ctx.find(s.uploads, p.uploadId, 'Unterlage');
      if (!['geprüft', 'ungeprüft'].includes(p.status)) ctx.fail('status muss geprüft oder ungeprüft sein', 400, 'INVALID_PAYLOAD');
      const note = noteOf(ctx, p.note);
      Object.assign(upload, {status: p.status, reviewedBy: ctx.userId, reviewedAt: ctx.at, ...(note ? {note} : {})});
      const intake = s.intakes.find(i => i.id === upload.intakeId);
      if (intake && intake.uploads.every(id => s.uploads.find(u => u.id === id)?.status === 'geprüft')) closeTasks(s, intake, ['upload']);
      return {patientId: intake?.patientId, message: `Unterlage aus dem Portal als ${p.status} markiert.`, extra: {uploadId: upload.id}};
    }
    case 'notePreAnamnesis': {
      // Manuelle ärztliche Notiz je Abschnitt der Voranamnese. Steht neben den Patientenangaben, überschreibt sie nie und bleibt bei
      // späteren Patientenänderungen erhalten (mit Hinweis „Patientenangaben seit der Notiz aktualisiert“).
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['intakeId', 'section', 'text'], 'notePreAnamnesis');
      const intake = practiceIntake(s, ctx, p.intakeId);
      if (intake.kind !== PP.PREP_KIND) ctx.fail('Nur für Terminvorbereitungen.', 409, 'INVALID_ACTION');
      if (!PREP_NOTE_SECTIONS.includes(p.section)) ctx.fail(`section muss ${PREP_NOTE_SECTIONS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      if (typeof p.text !== 'string' || p.text.length > MAX_PREP_NOTE) ctx.fail(`text: höchstens ${MAX_PREP_NOTE} Zeichen`, 400, 'INVALID_PAYLOAD');
      const text = p.text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]|\p{Cf}/gu, '').trim();
      intake.doctorNotes = {...(intake.doctorNotes ?? {})};
      const previous = intake.doctorNotes[p.section] ?? null;
      if ((previous?.text ?? '') === text) return {unchanged: true, extra: {intakeId: intake.id}};
      if (text) intake.doctorNotes[p.section] = {text, by: ctx.userId, at: ctx.at, basedOnVersion: intake.prep?.confirmations?.at(-1)?.version ?? 0, ...(previous ? {previous: {text: previous.text, at: previous.at}} : {})};
      else delete intake.doctorNotes[p.section];
      intake.history.push(history(ctx, 'praxis', 'notePreAnamnesis', {section: p.section}));
      intake.updatedAt = ctx.at;
      return {patientId: intake.patientId, message: 'Ärztliche Notiz zur Voranamnese gespeichert (Patientenangaben unverändert).', extra: {intakeId: intake.id}};
    }
    case 'markSurgery': {
      // Runde 9 (R9-O, docs/R9-OP.md): ärztliche Markierung der operativen Relevanz – ärztliche Einschätzung, keine Systemempfehlung.
      // Nur Arztrolle; status null hebt die Markierung auf. Die Notiz steht nie in Ereignis, Verlauf oder Aufgabe und nicht in der
      // Helferinnensicht (staffIntakeView); die Patientensicht (intakeView) enthält weder Status noch Notiz.
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['intakeId', 'status', 'note', 'task'], 'markSurgery');
      const intake = practiceIntake(s, ctx, p.intakeId);
      if (intake.kind !== PP.PREP_KIND) ctx.fail('Nur für Terminvorbereitungen.', 409, 'INVALID_ACTION');
      if (p.status !== null && !SURGERY_STATUSES.includes(p.status)) ctx.fail(`status muss ${SURGERY_STATUSES.join(', ')} oder null sein`, 400, 'INVALID_PAYLOAD');
      if (p.note !== undefined && p.note !== null && (typeof p.note !== 'string' || p.note.length > SURGERY_NOTE_MAX)) ctx.fail(`note: Text mit höchstens ${SURGERY_NOTE_MAX} Zeichen`, 400, 'INVALID_PAYLOAD');
      if (p.task !== undefined && typeof p.task !== 'boolean') ctx.fail('task muss true oder false sein', 400, 'INVALID_PAYLOAD');
      if (p.status === null && p.note) ctx.fail('Ohne Status keine Notiz (status null hebt die Markierung auf).', 400, 'INVALID_PAYLOAD');
      const previous = intake.surgeryMark ?? null;
      // R9-Review D9-1/O9-6: note fehlt (undefined) = Notiz unverändert übernehmen; '' oder null = Notiz löschen.
      const note = p.status === null ? '' : p.note === undefined ? (previous?.note ?? '') : typeof p.note === 'string' ? p.note.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]|\p{Cf}/gu, '').trim() : '';
      if ((previous?.status ?? null) === p.status && (previous?.note ?? '') === note) return {unchanged: true, extra: {intakeId: intake.id}};
      // Änderungsspur (§630f BGB als Maßstab, rechtliche Einordnung offen): frühere Fassungen bleiben mit Person, Zeit, Status und Notiz
      // erhalten – nur in der Arztsicht (staffIntakeView entfernt sie), nie in Verlauf, Ereignis oder Aufgabe.
      if (previous) intake.surgeryMarkPrevious = [...(intake.surgeryMarkPrevious ?? []), {status: previous.status, note: previous.note ?? null, by: previous.by ?? null, at: previous.at ?? null, replacedBy: ctx.userId, replacedAt: ctx.at}];
      intake.surgeryMark = p.status ? {status: p.status, note: note || null, by: ctx.userId, at: ctx.at} : null;
      const noteChanged = (previous?.note ?? '') !== note;
      intake.history.push(history(ctx, 'praxis', 'markSurgery', {status: p.status, from: previous?.status ?? null, ...(noteChanged ? {noteChanged: true} : {})}));
      intake.updatedAt = ctx.at;
      let task = null;
      if (p.status === 'op_beratung' && p.task !== false) {
        // R9-Review D9-13: Termin und Stelle an der Aufgabe (ohne Notiz); Fälligkeit „vor dem Termin“ als Text, nicht als Frist.
        const appointment = intake.relatedAppointmentId ? s.appointments.find(a => a.id === intake.relatedAppointmentId) : null;
        const main = mainLocation(intake.concern?.locations ?? []);
        const where = main ? locationLabel(main) : null;
        task = ensureTask(s, ctx, intake, 'opBeratung', {title: `OP-Beratungstermin planen (ärztlich markiert)${where ? ` · ${where}` : ''} – kein Rückruf zugesagt`});
        if (appointment) task.appointmentId = appointment.id;
        task.detail = `Inhalt nicht vorwegnehmen – Entscheidung im Arztgespräch. Termin beim nächsten Kontakt abstimmen${appointment ? `, vor dem Termin am ${appointment.date.slice(8, 10)}.${appointment.date.slice(5, 7)}.` : ''}.`;
      }
      if (p.status !== 'op_beratung') for (const t of s.tasks) if (t.intakeId === intake.id && t.portalTask === 'opBeratung' && t.status !== 'done') { t.status = 'done'; t.closedNote = 'OP-Markierung ärztlich geändert'; }
      return {patientId: intake.patientId, message: p.status ? `Ärztliche OP-Markierung: „${SURGERY_LABELS[p.status]}“ (ärztliche Einschätzung, keine Systemempfehlung).` : 'Ärztliche OP-Markierung aufgehoben.',
        extra: {intakeId: intake.id, status: p.status, ...(task ? {taskId: task.id} : {})}};
    }
    // R11: checkVisitPoint wird in src/domain.mjs behandelt (Antwortpunkte, value, Sperre „Bereit für Arzt“); der frühere Zweig hier entfällt.
    case 'setPrepDemoClock': {
      // Nur Demo (settings.simulation): feste Uhrzeit für die Sprechzeitentexte der Terminvorbereitung, damit beide Varianten prüfbar sind.
      ctx.only(p, ['clock'], 'setPrepDemoClock');
      if (s.settings.simulation !== true) ctx.fail('Nur im Demo-Betrieb.', 409, 'INVALID_ACTION');
      if (p.clock !== null && !(typeof p.clock === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(p.clock))) ctx.fail('clock: HH:MM oder null', 400, 'INVALID_PAYLOAD');
      s.settings.portal = {...(s.settings.portal ?? {}), demoClock: p.clock};
      return {message: p.clock ? `Demo-Uhrzeit der Terminvorbereitung auf ${p.clock} gesetzt (nur Sprechzeitentexte).` : 'Demo-Uhrzeit der Terminvorbereitung aufgehoben (Serveruhrzeit).', extra: {clock: p.clock}};
    }
    case 'resetPrepDemo': {
      // Kontrolliertes Zurücksetzen nur der synthetischen Terminvorbereitungen (Seed v13, einschließlich d4/appt-prep-8): Vorbereitungen der Demo-Personen
      // und deren Aufgaben werden ersetzt; alles andere bleibt unverändert. Kein Zugriff auf andere Vorgänge.
      ctx.only(p, ['confirm'], 'resetPrepDemo');
      // QA-Review Q8-4: nur im Demo-Betrieb (wie setPrepDemoClock); jede Praxisrolle (Demo-Werkzeug für Team und Arzt).
      if (s.settings.simulation !== true) ctx.fail('Nur im Demo-Betrieb.', 409, 'INVALID_ACTION');
      if (p.confirm !== true) ctx.fail('Bitte das Zurücksetzen ausdrücklich bestätigen (confirm: true).', 400, 'INVALID_PAYLOAD');
      const demoIds = new Set(PREP_PATIENTS.map(x => x.id));
      const removed = s.intakes.filter(i => i.kind === PP.PREP_KIND && demoIds.has(i.patientId));
      const removedIds = new Set(removed.map(i => i.id));
      // QA-Review Q12: auch Uploads dieser Vorgänge (Dateien entfernt der Server über removedUploads) und Termine auf Seed-Werte.
      const removedUploads = (s.uploads ?? []).filter(u => removedIds.has(u.intakeId)).map(u => u.id);
      s.uploads = (s.uploads ?? []).filter(u => !removedIds.has(u.intakeId));
      s.intakes = s.intakes.filter(i => !removedIds.has(i.id));
      s.tasks = s.tasks.filter(t => !removedIds.has(t.intakeId));
      for (const pt of PREP_PATIENTS) if (!s.patients.some(x => x.id === pt.id)) s.patients.push(structuredClone(pt));
      const seedAppointments = TR.seedAppointmentsOf(s);
      for (const fixed of PREP_APPOINTMENTS) {
        // Datum und Uhrzeit aus dem Seed dieses Stands (bei verschobenem Testtag nicht die festen Daten des Demotags).
        const a = seedAppointments.find(x => x.id === fixed.id) ?? fixed;
        const existing = s.appointments.find(x => x.id === a.id);
        if (existing) Object.assign(existing, {status: 'booked', date: a.date, start: a.start, ...(a.end ? {end: a.end} : {})});
        else s.appointments.push(structuredClone(a));
      }
      const {intakes} = buildPrepIntakes(s.settings.demoDate, s.appointments);
      s.intakes.push(...intakes);
      // R10-Review SD3-4: abgehakte Punkte der Demo-Termine gehören zum Demostand der Vorbereitungen.
      for (const i of intakes) { const a = s.appointments.find(x => x.id === i.relatedAppointmentId); if (a) delete a.visitChecks; }
      // R10-Review DR2-4: Aufgaben der Schwester zu den Demofällen (Vordruck, Vorbefund, Spritze …) wie beim Seed.
      s.tasks.push(...AN.prepSeedTasks(intakes).filter(t => !s.tasks.some(x => x.id === t.id)));
      return {message: `Synthetische Terminvorbereitungen zurückgesetzt (${removed.length} entfernt, ${intakes.length} Demofälle neu).`, extra: {removed: removed.length, restored: intakes.length, removedUploads}};
    }
    case 'resetTestRun': {
      // Runde 12 (Z6, docs/R12-TESTBEREITSCHAFT.md Baustein C): der eine Rücksetz-Schritt der Testleitung. Nur im Testmodus; keine Sicherung;
      // Sitzungen beendet der Server (extra.endSessions). Im Ereignis stehen nur Zahlen.
      ctx.only(p, ['confirm'], 'resetTestRun');
      if (s.settings.simulation !== true || !TR.testRunActive(s)) ctx.fail('Nur im Testmodus (GZJ_TEST_MODE=1).', 409, 'INVALID_ACTION');
      if (p.confirm !== true) ctx.fail('Bitte das Zurücksetzen ausdrücklich bestätigen (confirm: true).', 400, 'INVALID_PAYLOAD');
      const result = TR.resetTestRun(s);
      const prep = applyPortalAction(s, ctx, 'resetPrepDemo', {confirm: true});
      const removedUploads = [...new Set([...result.removedUploads, ...(prep.extra?.removedUploads ?? [])])];
      s.settings.testRun = {...s.settings.testRun, run: (s.settings.testRun.run ?? 1) + 1, lastResetAt: ctx.at};
      const remaining = TR.countTestObjects(s);
      return {message: `Testlauf zurückgesetzt: ${result.removed.intakes} Vorgänge, ${result.removed.appointments} Termine, ${result.removed.patients} Personen, ${removedUploads.length} Uploads, ${result.removed.messages} Nachrichten entfernt; Testkonten auf Seed-Stand.`,
        extra: {removed: {...result.removed, uploads: removedUploads.length}, restored: {...result.restored, prep: prep.extra?.restored ?? 0}, remaining, removedUploads, run: s.settings.testRun.run, endSessions: true}};
    }
    case 'summarizePreparation': {
      ctx.only(p, ['intakeId', 'mode', 'simulateFailure'], 'summarizePreparation');
      const intake = practiceIntake(s, ctx, p.intakeId);
      const trusted = ctx.internal?.trustedPrepSummary;
      if (!trusted) ctx.fail('Der Modellpfad läuft nur über den lokalen Server.', 400, 'INVALID_MODE');
      const sample = prepSampleTarget(s, ctx, p).sample;
      const items = validatePrepSummary({items: trusted.items}, sample);
      // Nur Zahl und Prüfgrund verworfener Sätze (deren Text wird nie gespeichert).
      const rejected = (Array.isArray(trusted.rejected) ? trusted.rejected : []).slice(0, 8).map(r => String(r).slice(0, 160));
      intake.prep.aiSummary = {mode: 'claude', provider: trusted.provider ?? 'claude-code-cli', generatedAt: trusted.generatedAt ?? ctx.at, sampleId: sample.id, fingerprint: sample.fingerprint, items, rejectedCount: rejected.length, rejectedReasons: rejected};
      intake.history.push(history(ctx, 'praxis', 'summarizePreparation', {sampleId: sample.id}));
      return {patientId: intake.patientId, message: 'KI-Zusammenfassung einer synthetischen Terminvorbereitung gespeichert (ungeprüft).', extra: {intakeId: intake.id, mode: 'claude'}};
    }
    case 'summarizeIntake': {
      ctx.only(p, ['intakeId', 'mode'], 'summarizeIntake');
      const intake = practiceIntake(s, ctx, p.intakeId);
      const mode = p.mode ?? 'local-rules';
      if (!['local-rules', 'claude'].includes(mode)) ctx.fail('mode muss local-rules oder claude sein', 400, 'INVALID_MODE');
      if (mode === 'local-rules') {
        intake.summary = null;
        refresh(s, ctx, intake);
        return {patientId: intake.patientId, message: 'Lokale Zusammenfassung eines Portal-Vorgangs erstellt.', extra: {intakeId: intake.id}};
      }
      const trusted = ctx.internal?.trustedIntakeSummary;
      if (!trusted) ctx.fail('Der Modellpfad läuft nur über den lokalen Server.', 400, 'INVALID_MODE');
      // Erneute Prüfung: Text weiterhin kanonisch und Ausgabe wörtlich belegt (sonst wird nichts gespeichert).
      const sample = prepareSample(intake, ctx);
      const items = validateIntakeSummary({items: trusted.items.map(({text, quote}) => ({text, quote}))}, sample.text);
      refresh(s, ctx, intake);
      const local = intake.summary.items.filter(item => item.sourceField !== 'concern.text');
      intake.summary = {mode: 'claude', provider: trusted.provider ?? 'claude-code-cli', generatedAt: trusted.generatedAt ?? ctx.at, basis: intake.concern.text, sampleId: sample.sampleId,
        items: [...local, ...items.map(item => ({section: 'angaben', text: `${item.text} (KI-Zusammenfassung, ungeprüft)`, quote: item.quote, sourceField: 'concern.text'}))]};
      return {patientId: intake.patientId, message: 'KI-Zusammenfassung eines kanonischen Beispielanliegens gespeichert (ungeprüft).', extra: {intakeId: intake.id, mode: 'claude'}};
    }
    default:
      return ctx.fail('Unbekannte Aktion');
  }
}

// Nur kanonische Beispielanliegen (PORTAL_SAMPLES, zeichengenau) dürfen an ein Modell; sonst 409 SOURCE_NOT_CANONICAL.
function prepareSample(intake, ctx) {
  try { return canonicalSample(intake.concern.text); } catch (error) { return ctx.fail(error.message, error.status ?? 409, error.code ?? 'SOURCE_NOT_CANONICAL'); }
}
// Vorprüfung für den Store vor dem Modellaufruf: liefert {sample} oder null (lokaler Modus).
export function intakeSummaryTarget(s, ctx, p) {
  ctx.only(p, ['intakeId', 'mode'], 'summarizeIntake');
  const intake = practiceIntake(s, ctx, p.intakeId);
  if (p.mode !== 'claude') return null;
  return {sample: prepareSample(intake, ctx)};
}

// ---------------------------------------------------------------- Praxisseitige Termine (aus src/domain.mjs)

// Buchung durch die Praxis aus einer Portal-Anfrage: Vorgang gebucht, Aufgaben „Terminwunsch“ und „Vorgang prüfen“ erledigt (MFA-KI-Review O1).
export function onPracticeBooked(s, ctx, intake, appointment) {
  lists(s);
  if (intake.appointmentId) return;
  intake.appointmentId = appointment.id;
  if (!['eskaliert', 'abgebrochen'].includes(intake.status)) intake.status = 'gebucht';
  intake.history.push(history(ctx, 'praxis', 'bookByPractice', {appointmentId: appointment.id}));
  intake.updatedAt = ctx.at;
  appointment.intakeId = intake.id;
  closeTasks(s, intake, ['request', 'review', 'handover', 'callToday']);
  if (isPlaceholder(s, intake.patientId)) ensureTask(s, ctx, intake, 'identity');
}
// Absage durch die Praxis: Vorgang zurück auf „angefragt“ (Anfrage wieder offen) und Aufgabe „Terminwunsch“ wieder offen (R1);
// ein Portal-Absagewunsch zu diesem Termin ist damit erledigt (R2). Ergebnis: Hinweistexte.
export function onPracticeCancelled(s, ctx, appointment, {requestReopened = false} = {}) {
  lists(s);
  const notes = [];
  const intake = s.intakes.find(i => i.appointmentId === appointment.id && !['abgebrochen', 'erledigt'].includes(i.status));
  if (intake) {
    intake.cancelledAppointmentIds = [...(intake.cancelledAppointmentIds ?? []), appointment.id];
    intake.appointmentId = null;
    intake.status = requestReopened && intake.requestId ? 'termin_angefragt' : 'in_pruefung';
    intake.history.push(history(ctx, 'praxis', 'cancelByPractice', {appointmentId: appointment.id, reason: appointment.cancelReason ?? null}));
    intake.updatedAt = ctx.at;
    if (intake.status === 'termin_angefragt') ensureTask(s, ctx, intake, 'request');
    notes.push(intake.status === 'termin_angefragt' ? 'Portal-Vorgang wieder „angefragt“; Aufgabe Terminwunsch offen.' : 'Portal-Vorgang wieder in Prüfung.');
  }
  for (const change of s.intakes.filter(i => i.kind === 'termin_aendern' && i.relatedAppointmentId === appointment.id && i.change === 'absagen' && !['abgebrochen', 'erledigt'].includes(i.status))) {
    change.status = 'erledigt';
    change.closed = {outcome: 'abgesagt', by: ctx.userId, at: ctx.at};
    change.history.push(history(ctx, 'praxis', 'closeIntake', {outcome: 'abgesagt', appointmentId: appointment.id}));
    change.updatedAt = ctx.at;
    closeTasks(s, change);
    notes.push('Absagewunsch aus dem Portal erledigt.');
  }
  return notes;
}
// Verschiebung durch die Praxis: Portal-Verschiebewunsch zu diesem Termin erledigt.
export function onPracticeMoved(s, ctx, appointment) {
  lists(s);
  const notes = [];
  for (const change of s.intakes.filter(i => i.kind === 'termin_aendern' && i.relatedAppointmentId === appointment.id && i.change === 'verschieben' && !['abgebrochen', 'erledigt'].includes(i.status))) {
    change.status = 'erledigt';
    change.closed = {outcome: 'verschoben', by: ctx.userId, at: ctx.at};
    change.history.push(history(ctx, 'praxis', 'closeIntake', {outcome: 'verschoben', appointmentId: appointment.id}));
    change.updatedAt = ctx.at;
    closeTasks(s, change);
    notes.push('Verschiebewunsch aus dem Portal erledigt.');
  }
  return notes;
}
// Identität am Empfang geprüft (Karte/Ausweis): Platzhalter wird regulärer Fall, Aufgabe „Identität prüfen“ erledigt (R4).
export function onIdentityVerified(s, ctx, patient) {
  lists(s);
  if (patient.identityVerified) return false;
  Object.assign(patient, {identityVerified: true, placeholder: false, identityVerifiedBy: ctx.userId, identityVerifiedAt: ctx.at});
  if (patient.caseTitle === 'Platzhalterfall · Patientenportal (Demo)') patient.caseTitle = 'Neuaufnahme · Patientenportal (Demo)';
  patient.missingInfo = (patient.missingInfo ?? []).filter(x => x !== 'Identität und Versicherung am Empfang prüfen');
  for (const intake of s.intakes.filter(i => i.patientId === patient.id)) {
    closeTasks(s, intake, ['identity']);
    intake.history.push(history(ctx, 'praxis', 'identityVerified'));
    intake.updatedAt = ctx.at;
  }
  return true;
}

// ---------------------------------------------------------------- Entwurfsaufbewahrung

// Nicht gesendete Entwürfe älter als draftRetentionDays werden entfernt (samt Upload-Metadaten). Ergebnis: entfernte Upload-Ids.
export function pruneDrafts(s, at) {
  lists(s);
  const days = rulesOf(s).draftRetentionDays;
  if (!Number.isFinite(days)) return [];
  const limit = Date.parse(at) - days * 86400000;
  const stale = s.intakes.filter(i => !i.submittedAt && Date.parse(i.updatedAt) < limit);
  if (!stale.length) return [];
  const ids = new Set(stale.map(i => i.id));
  const removed = s.uploads.filter(u => ids.has(u.intakeId)).map(u => u.id);
  s.intakes = s.intakes.filter(i => !ids.has(i.id));
  s.uploads = s.uploads.filter(u => !ids.has(u.intakeId));
  s.tasks = s.tasks.filter(t => !ids.has(t.intakeId));
  // Nachvollziehbar, ohne Nutzdaten (QA3 M2): Anzahl der entfernten Entwürfe und Dateien.
  if (!Array.isArray(s.events)) s.events = [];
  s.events.unshift({id: `event-portal-prune-${Date.parse(at)}`, at, actorId: 'portal', type: 'pruneDrafts', message: `${stale.length} nicht gesendete Portal-Entwürfe nach ${days} Tagen Aufbewahrung entfernt (${removed.length} Datei(en)).`});
  return removed;
}

// ---------------------------------------------------------------- Sicht der Praxisrollen auf einen Vorgang (GET /api/state)

// Datensparsamkeit (MD5-22, Q8, R9-O): ärztliche Notizen zu Hypothesen und zur Voranamnese nur in der Arztsicht; von der OP-Markierung
// sieht die Helferinnensicht den Status, nicht die Notiz. Demo-Rollen sind keine Authentifizierung; die Trennung ist eine Projektion.
export function staffIntakeView(intake, role) {
  if (role === 'doctor') return intake;
  const {hypothesisNotes, doctorNotes, surgeryMark, surgeryMarkPrevious, ...rest} = intake;
  return surgeryMark ? {...rest, surgeryMark: {...surgeryMark, note: null}} : rest;
}

// ---------------------------------------------------------------- Projektion für GET /api/patient/state

const pickIdentity = identity => structuredClone(identity);
function intakeView(s, intake) {
  const rules = rulesOf(s);
  const a = intake.appointmentId ? s.appointments.find(x => x.id === intake.appointmentId) : null;
  // Prüfschleife 2 (RP2-1): „Muss ich noch etwas tun?“ nach einem Warnzeichen wörtlich wie escalation.flow.mustDo (Stufe des Vorgangs);
  // todoOrigin kennzeichnet den Satz als KI-Festlegung (ärztliche Freigabe ausstehend).
  const escalation = P.isEscalated(intake.flags) ? escalationInfo(s, intake) : null;
  const escalatedTodo = intake.status === 'eskaliert' && escalation?.flow ? (intake.submittedAt ? escalation.flow.mustDo : `${escalation.flow.mustDo} ${P.ESCALATED_UNSENT_NOTE}`) : null;
  return {
    id: intake.id, kind: intake.kind, mode: intake.mode ?? null, test: intake.test === true, kindLabel: P.kindLabel(intake.kind, rules), status: intake.status, statusWord: P.patientStatus(intake),
    todo: escalatedTodo ?? P.patientTodo(intake), todoOrigin: intake.status === 'eskaliert' ? P.ESCALATED_TODO_ORIGIN : null,
    identity: pickIdentity(intake.identity), concern: structuredClone(intake.concern), prefilled: [...(intake.prefilled ?? [])], path: structuredClone(intake.path),
    suggestedType: intake.suggestedType, suggestedTypeLabel: P.patientTypeLabelOf(intake) ?? P.PATIENT_TYPE_LABELS[intake.suggestedType] ?? null,
    // Prüfschleife 1 (RP1-1, RP1-11): Person des Kontos, Vorgeschichte, Zahl der Fragen vor den Angeboten.
    ...(P.isBookingFirst(intake) ? {person: personOfIntake(s, intake), personHistory: intake.personHistory ? {...intake.personHistory} : null, coreCount: P.bookingFirstCore(intake).length} : {}),
    flags: P.patientFlags(intake.flags).map(({code, text, source}) => ({code, text, source})), missing: structuredClone(intake.missing), questions: {asked: intake.questions.asked, max: intake.questions.max},
    question: intake.review.question?.open ? {items: [...intake.review.question.items], at: intake.review.question.at} : null,
    replies: (intake.replies ?? []).map(r => ({text: r.text, at: r.at})), ...(intake.closed ? {closedAt: intake.closed.at} : {}),
    review: {team: {status: intake.review.team.status}, doctor: {status: intake.review.doctor.status, ...(intake.handover ? {handover: {timeframeLabel: intake.handover.timeframeLabel}} : {})}},
    next: P.nextQuestions(intake, rules), booking: P.bookingCheck(intake, rules),
    afterSubmit: intake.shortPath && intake.status !== 'eskaliert' ? 'Ihre Unterlage ist bei der Praxis. Das Team sieht sie vor Ihrem Termin an.' : P.afterSubmitText(intake, rules),
    ...(escalation ? {escalation} : {}),
    ...(intake.followUpId ? {followUpId: intake.followUpId} : {}), ...(intake.relatedAppointmentId ? {relatedAppointmentId: intake.relatedAppointmentId} : {}),
    ...(intake.change ? {change: intake.change, withinDeadline: intake.withinDeadline} : {}), ...(intake.preference ? {preference: structuredClone(intake.preference)} : {}),
    appointment: a ? appointmentView(s, a, intake) : null,
    uploads: intake.uploads.map(id => s.uploads.find(u => u.id === id)).filter(Boolean).map(u => ({id: u.id, name: u.name, type: u.type, size: u.size, storedAt: u.storedAt, status: u.status === 'geprüft' ? 'vom Team angesehen' : 'wird geprüft'})),
    ...(intake.kind === PP.PREP_KIND ? {prep: prepView(s, intake)} : {}),
    createdAt: intake.createdAt, updatedAt: intake.updatedAt, submittedAt: intake.submittedAt, submittedLabel: MSG.stampLabel(intake.submittedAt)
  };
}
const prepLinkOf = a => `/patient/vorbereitung#/termin/${a.id}`;
// Runde 12 (Z2, J12-18): Stand der Vorbereitung je Termin.
function appointmentPrep(s, a) {
  const out = appointmentPrepRaw(s, a);
  return out.confirmedAt ? {...out, confirmedLabel: MSG.stampLabel(out.confirmedAt)} : out;
}
function appointmentPrepRaw(s, a) {
  const canStart = a.status === 'booked' && a.date > s.settings.demoDate;
  const intake = s.intakes.find(i => i.kind === PP.PREP_KIND && i.relatedAppointmentId === a.id && i.patientId === a.patientId && i.status !== 'abgebrochen');
  if (!intake) return {status: 'keine', canStart, link: prepLinkOf(a)};
  if (intake.status === 'ergaenzung') return {status: 'wird_ergaenzt', intakeId: intake.id, confirmedAt: intake.prep?.confirmations?.at(-1)?.at ?? null, canStart, link: prepLinkOf(a)};
  if (intake.submittedAt) return {status: 'gesendet', intakeId: intake.id, confirmedAt: intake.prep?.confirmations?.at(-1)?.at ?? intake.submittedAt, canStart, link: prepLinkOf(a)};
  return {status: 'begonnen', intakeId: intake.id, remainingMinutes: PP.prepPlan(intake, {escalated: prepEscalated(intake)}).time?.remainingMinutes ?? null, canStart, link: prepLinkOf(a)};
}
function appointmentView(s, a, intake = null, at = new Date().toISOString()) {
  const type = typeOf(s, a.type);
  // Prüfschleife 1 (RT1-4): ein begonnener Termin (nur Testmodus) ist nicht mehr „kommend“; keine Selbstbedienung, kein Wunsch.
  const started = startedOf(s, a, at);
  const upcoming = a.status === 'booked' && a.date >= s.settings.demoDate && !started;
  const deadline = upcoming ? deadlineOf(s, a, at) : null;
  const prep = appointmentPrep(s, a);
  const owner = s.patients.find(x => (x.dependents ?? []).some(d => d.patientId === a.patientId)) ?? null;
  const patient = s.patients.find(x => x.id === a.patientId) ?? null;
  const relation = owner ? ((owner.dependents.find(d => d.patientId === a.patientId).relation === 'kind') ? 'kind' : 'andere') : 'selbst';
  const hours = deadline ? Math.max(deadline.cancel, deadline.reschedule) : (phoneRulesOf(s).cancel?.minHoursBefore ?? null);
  return {id: a.id, date: a.date, start: a.start, end: a.end, type: a.type, typeLabel: a.patientTypeLabel ?? P.PATIENT_TYPE_LABELS[a.type] ?? type?.label ?? a.type, durationMinutes: type?.duration ?? null,
    started, upcoming, person: patient ? {id: patient.id, name: patient.name, relation} : null,
    actions: {prepare: upcoming && prep.canStart, cancelDirect: Boolean(deadline?.canCancel), rescheduleDirect: Boolean(deadline?.canReschedule), requestChange: upcoming && !(deadline?.canCancel && deadline?.canReschedule)},
    status: a.status, statusWord: P.appointmentStatusWord(a), source: a.source ?? null, requiredDocuments: a.status === 'cancelled' ? [] : requiredDocuments(s, a, intake),
    // Runde 12 (Z3): ausgeschriebenes Datum, Ort, Selbstbedienung mit Frist, Stand der Vorbereitung, Kalenderdaten ohne Gesundheitsangaben.
    dateLabel: P.longDate(a.date), weekdayLabel: P.weekdayLabel(a.date), timeLabel: P.shortTime(a.start),
    address: s.settings.portal?.practice?.address ?? null, addressNote: s.settings.portal?.practice?.addressNote ?? null,
    bookedFor: a.bookedFor ?? 'selbst', test: a.test === true, intakeId: a.intakeId ?? null, hasManageCode: Boolean(a.manageCodeHash),
    canCancelDirect: Boolean(deadline?.canCancel), canRescheduleDirect: Boolean(deadline?.canReschedule), hoursBefore: deadline ? Math.round(deadline.hoursBefore) : null,
    deadlineHours: {cancel: phoneRulesOf(s).cancel?.minHoursBefore ?? null, reschedule: phoneRulesOf(s).reschedule?.minHoursBefore ?? null},
    deadlineText: hours ? `Bis ${hours} Stunden vor dem Termin können Sie hier selbst absagen oder verschieben. Danach senden Sie uns einen Wunsch; das Team meldet sich.` : null,
    ...(a.patientChange ? {changedByPatient: a.patientChange.type} : {}),
    prep, ics: a.status === 'booked' ? MSG.icsOf(s, a) : null};
}

// Gefilterte Sicht: ohne Sitzung nur Einstellungen und Vorgänge zu mitgesendeten Schlüsseln. Nie Ereignisse,
// interne Notizen, Klärungsnotizen, Quellen, Diagnosen, Aufgaben oder Daten anderer Patienten.
// QA-Review Q8-6: Die Patientensicht erhält die Warnzeichen ohne Stichwortlisten (keywords) und ohne Altwerte (legacy); die Wortliste bleibt serverseitig.
function patientRules(rules) {
  const copy = structuredClone(rules);
  if (copy.urgentSigns) {
    delete copy.urgentSigns.legacy;
    copy.urgentSigns.options = (copy.urgentSigns.options ?? []).map(({keywords, ...option}) => option);
  }
  return copy;
}
// Runde 12 (J12-11, T12-9): Sprechzeiten mit Zusammenfassung; start/end/weekdays passend zu weekly (nie undefined).
function hoursView(hours, note = null) {
  if (!hours) return null;
  const copy = structuredClone(hours);
  const keys = ['so', 'mo', 'di', 'mi', 'do', 'fr', 'sa'];
  const blocks = keys.flatMap(k => copy.weekly?.[k] ?? []);
  return {...copy, summary: hoursSummary(copy), summaryNote: copy.origin ?? note ?? null, start: blocks.map(b => b[0]).sort()[0] ?? null, end: blocks.map(b => b[1]).sort().at(-1) ?? null,
    weekdays: keys.map((k, i) => ((copy.weekly?.[k] ?? []).length ? i : null)).filter(x => x !== null), note: note ?? ''};
}
export function patientProjection(s, access) {
  lists(s);
  const rules = rulesOf(s);
  const phoneRules = phoneRulesOf(s);
  const patient = access.patientId ? s.patients.find(p => p.id === access.patientId) ?? null : null;
  const intakes = s.intakes.filter(i => (patient && i.patientId === patient.id) || access.tokenHashes.some(hash => sameHash(hash, i.tokenHash)));
  const settings = {
    // Beispielanliegen ohne Bezug auf Demo-Fälle (session), damit die Sicht keine fremden Fallkennungen nennt.
    // Keine Liste der Demo-Patienten in der Patientensicht: Sie würde fremde Fallkennungen und Namen nennen. Die Demo-Anmeldung
    // kennt ihre zwei Beispielpersonen in der Oberfläche; der Server prüft die Wahl.
    portal: s.settings.portal ? {...structuredClone(s.settings.portal), testMode: TR.testRunActive(s), hours: hoursView(s.settings.portal.hours, s.settings.portal.hoursNote), samples: (s.settings.portal.samples ?? []).map(({session, ...sample}) => structuredClone({...sample, demoLogin: Boolean(session)}))} : null, portalRules: patientRules(rules), demoDate: s.settings.demoDate,
    // Die Wortliste der Dringlichkeit bleibt serverseitig (QA3 N5); die Seite erhält nur Hinweistext und Prüfstatus.
    escalation: {...escalationInfo(s)},
    cancel: {minHoursBefore: phoneRules.cancel?.minHoursBefore ?? null, source: 'settings.phoneRules.cancel'}, reschedule: {minHoursBefore: phoneRules.reschedule?.minHoursBefore ?? null, source: 'settings.phoneRules.reschedule'},
    leadTimeHours: s.settings.scheduling?.leadTimeHours?.portal ?? null,
    appointmentTypes: (s.settings.appointmentTypes ?? []).map(t => ({id: t.id, label: P.PATIENT_TYPE_LABELS[t.id] ?? t.label, duration: t.duration})),
    preferredTimes: ['vormittags', 'nachmittags'],
    // Runde 12 (Z6): Testmodus (Schalter, Kennzeichnung, Testkonten, Testnummer) und Datenschutzhinweis mit Kenntnisnahme.
    testRun: s.settings.testRun ? structuredClone(s.settings.testRun) : null,
    // Prüfschleife 1 (RP1-14): geschlossene Tage (Feiertage, 24.12.–1.1.) ab dem Testtag bis zum Buchungshorizont – für Kalender und Erklärtexte.
    closedDays: (s.settings.scheduling?.closedDays ?? []).filter(d => d.date >= s.settings.demoDate && d.date <= addDays(s.settings.demoDate, s.settings.scheduling?.horizonDays ?? 42)).map(d => ({date: d.date, dateLabel: P.longDate(d.date), reason: d.reason})),
    privacy: s.settings.testRun?.privacy ? {...s.settings.testRun.privacy} : null
  };
  const base = {version: s.version, synthetic: true, settings, session: null, sessionExpired: access.expired === true, patient: null, persons: [], activePersonId: null, account: null, messages: [],
    appointments: [], followUps: [], letters: [], agreements: [], documentsNeeded: [], requests: [],
    intakes: intakes.map(i => intakeView(s, i))};
  if (!patient) return base;
  // Runde 12 (Z4): angemeldete Person (owner) und ihre Angehörigen; patient ist die aktive Person.
  const owner = s.patients.find(p => p.id === (access.ownerId ?? patient.id)) ?? patient;
  // Prüfschleife 1 (RP1-4): je Person die kommenden, gebuchten Termine (ohne Kalenderdatei) – Startseite und „Mein Bereich“ zeigen alle Personen des Kontos.
  const upcomingOf = id => s.appointments.filter(a => a.patientId === id && a.status === 'booked' && a.date >= s.settings.demoDate).sort((x, y) => `${x.date}T${x.start}`.localeCompare(`${y.date}T${y.start}`))
    .map(a => { const {ics, ...view} = appointmentView(s, a, s.intakes.find(i => i.appointmentId === a.id && i.patientId === id) ?? null); return view; }).filter(a => a.upcoming);
  const personOf = (p, relation) => ({id: p.id, name: p.name, birthDate: p.birthDate ?? null, relation, active: p.id === patient.id, appointments: upcomingOf(p.id)});
  const persons = [personOf(owner, 'selbst'), ...(owner.dependents ?? []).map(d => { const dep = s.patients.find(p => p.id === d.patientId); return dep ? personOf(dep, d.relation) : null; }).filter(Boolean)];
  const persona = (s.settings.testRun?.personas ?? []).find(x => x.patientId === owner.id) ?? null;
  const kind = access.kind ?? (persona ? 'persona' : 'demo');
  const own = list => (list ?? []).filter(x => x && x.patientId === patient.id);
  const appointments = own(s.appointments).sort((x, y) => `${x.date}T${x.start}`.localeCompare(`${y.date}T${y.start}`));
  const ownIds = new Set(appointments.map(a => a.id));
  const dateOf = id => appointments.find(a => a.id === id)?.date ?? null;
  const followUps = own(s.followUps).map(f => ({id: f.id, typeId: f.typeId, typeLabel: P.PATIENT_TYPE_LABELS[f.typeId] ?? typeOf(s, f.typeId)?.label ?? f.typeId, window: {...f.window},
    status: f.status, statusWord: P.followUpStatusWord(f), open: FOLLOWUP_OPEN.includes(f.status), prep: [...(f.prep ?? [])], bookedAppointmentId: f.bookedAppointmentId ?? null}));
  const letters = own(s.letters).filter(l => l.status === 'approved' && ownIds.has(l.appointmentId)).map(l => ({id: l.id, appointmentId: l.appointmentId, date: dateOf(l.appointmentId), approvedAt: l.approvedAt ?? null,
    sections: structuredClone(l.sections), stale: Boolean(l.stale)}));
  const agreements = own(s.documents).filter(d => d.status === 'approved' && ownIds.has(d.appointmentId)).map(d => ({documentId: d.id, appointmentId: d.appointmentId, date: dateOf(d.appointmentId), approvedAt: d.approvedAt ?? null,
    title: 'Vereinbarungen', text: d.sections.find(x => x.key === 'plan')?.text ?? null})).filter(x => x.text && x.text !== 'Nicht angegeben.');
  const upcoming = appointments.filter(a => a.status === 'booked' && a.date >= s.settings.demoDate);
  const needed = [];
  const need = (text, ref) => { if (!needed.some(n => n.text === text)) needed.push({text, ...ref}); };
  for (const a of upcoming) for (const text of requiredDocuments(s, a)) need(text, {appointmentId: a.id});
  for (const f of followUps.filter(x => x.open)) for (const text of f.prep) need(text, {followUpId: f.id});
  return {
    ...base,
    session: {patientId: patient.id, ownerId: owner.id, kind, ...(persona ? {persona: persona.id} : {}), demo: true, notice: s.settings.portal?.demoNotice ?? 'Demo-Anmeldung – keine sichere Patientenanmeldung',
      ...(access.expiresInMinutes !== undefined ? {expiresInMinutes: access.expiresInMinutes} : {})},
    patient: {id: patient.id, name: patient.name, birthDate: patient.birthDate ?? null, insurance: patient.insurance ?? null, guest: patient.source === PORTAL_SOURCE, test: patient.test === true},
    persons, activePersonId: patient.id, account: AC.accountView(AC.accountOfPatient(s, owner.id)), messages: MSG.messagesFor(s, [patient.id, owner.id]),
    appointments: appointments.map(a => appointmentView(s, a, intakes.find(i => i.appointmentId === a.id))),
    followUps, letters, agreements, documentsNeeded: needed,
    requests: own(s.requests).map(r => ({id: r.id, type: r.type, typeLabel: P.PATIENT_TYPE_LABELS[r.type] ?? r.type, status: r.status, statusWord: P.requestStatusWord(r), ...(r.intakeId ? {intakeId: r.intakeId} : {}), ...(r.preference ? {preference: structuredClone(r.preference)} : {})}))
  };
}

// Upload lesen: Eigentümer (Sitzung oder Schlüssel) oder Praxisrolle. Ergebnis Metadaten oder null.
export function uploadFor(s, uploadId, access, {practice = false} = {}) {
  lists(s);
  const upload = s.uploads.find(u => u.id === uploadId);
  if (!upload) return {status: 404};
  if (practice) return {status: 200, upload};
  const intake = s.intakes.find(i => i.id === upload.intakeId);
  if (!access.patientId && !access.tokenHashes.length) return {status: 401};
  return intake && ownsIntake(intake, access) ? {status: 200, upload} : {status: 403};
}

// ---------------------------------------------------------------- Terminvorbereitung (Runde 7)

export const PREP_NOTE_SECTIONS = Object.freeze(['anliegen', 'stellen', 'funktion', 'offen', 'plan']);
const MAX_PREP_NOTE = 800;
function prepIntakeOf(s, ctx, p, access) {
  const intake = intakeFor(s, ctx, p, access);
  if (intake.kind !== PP.PREP_KIND) ctx.fail('Kein Vorgang der Terminvorbereitung.', 409, 'INVALID_ACTION');
  return intake;
}
// Was als Nächstes geschieht – nur tatsächlich organisierte Wege der Demo (Aufgabe für die Schwester, Arzt im Termin, Portalaktionen).
export function prepNextSteps(s, intake) {
  const a = s.appointments.find(x => x.id === intake.relatedAppointmentId) ?? null;
  const when = a ? `am ${a.date.split('-').reverse().join('.')} um ${a.start} Uhr` : '';
  // QA-Review Q1: „dringend weitergegeben“ nur, wenn es wirklich gesendet ist (Status eskaliert).
  const escalated = intake.status === 'eskaliert';
  // Runde 8 (O4): kein Rückrufversprechen; im eskalierten Fall gilt die Handlungsempfehlung der Stufe (prepView.escalation).
  const flags = intake.flags ?? [];
  const reopenable = intake.escalation?.level === 'heute' && Boolean(intake.escalation?.reviewedBy);
  // Review M8-4: Schritt „notfall“ je Stufe – nie ein niedrigeres Ziel als die Handlungsempfehlung der Stufe.
  const level = escalated ? (intake.escalation?.level ? intake.escalation : PP.escalationLevelOf(intake)) : null;
  // R10-Review F3-1 (Schleife 3): zu jedem Anlass „heute sichten“ der Teamaufgabe eine Patientenzeile „heute ansehen lassen“ (Großzeh, Kind dick/rot/warm,
  // PR15, PR12/PR13, unklare Angaben), vor den übrigen Schritten; PR3-1: nach frischer, besser werdender Verletzung der ruhige Wortlaut. Praxisfestlegung (Entwurf).
  const today = PP.todaySteps(intake).map(x => (x.code === 'zeitnah' ? {...x, calm: PP.injuryImprovingOf(intake)} : x));
  const steps = escalated
    ? [{code: 'dringend', text: 'Ihre Angaben sind als dringend an die Praxis gegangen. Das Team sieht sie, wenn es sie öffnet; einen Rückruf können wir nicht zusagen.'},
      {code: 'notfall', level: level?.level ?? 'sofort', afterHours: level?.afterHours ?? '112', text: PP.escalationDoneStep(level?.level ?? 'sofort', level?.afterHours ?? '112')}]
    : [...today, {code: 'team', text: `Das Praxisteam sieht Ihre Angaben vor Ihrem Termin ${when} durch.`}, {code: 'arzt', text: 'Ihre Ärztin bzw. Ihr Arzt bespricht sie mit Ihnen im Termin. Eine Antwort über diese Seite gibt es dazu nicht.'},
      ...(flags.some(f => f.code === 'unfall') ? [{code: 'unfall', text: s.settings.portal?.dArzt === true ? 'Nach einem Arbeits-, Wege- oder Schulunfall: Bitte nennen Sie den Unfall beim Termin am Empfang.' : 'Nach einem Arbeits-, Wege- oder Schulunfall ist meist eine Durchgangsärztin oder ein Durchgangsarzt zuständig. Das Team klärt mit Ihnen, wohin Sie gehen.'}] : []),
      {code: 'aendern', text: 'Bis zum Termin können Sie Ihre Angaben hier ergänzen oder korrigieren. Die bisherige Fassung bleibt für die Praxis sichtbar.'},
      {code: 'nicht_ueberwacht', text: 'Diese Seite wird nicht laufend beobachtet. Wenn es deutlich schlimmer wird, warten Sie nicht auf den Termin: in den Sprechzeiten Praxis anrufen, sonst 116 117, bei Lebensgefahr 112.'}];
  // Runde 10: Bilder auch aus „bisher gemacht“ (A2); Medikationsplan statt Medikamentenliste (Entscheidung 3).
  const exams = [...new Set([...(intake.concern?.priorExams ?? []), ...imagingOf(intake)])].filter(x => ['roentgen', 'mrt', 'ct', 'ultraschall'].includes(x));
  // R11 (P11-5/P11-14, R11_ORIGIN, Wortlaut ärztlich bzw. von der Praxis festzulegen): mit Blutverdünner „nicht selbst absetzen“; bei Kindern den
  // Medikationsplan nur bei angegebenen Medikamenten, dazu bequeme Kleidung.
  const child = PP.isChild(intake);
  const thinner = intake.concern?.bloodThinner === 'ja';
  const meds = thinner || intake.concern?.painMeds === 'taeglich' || (intake.concern?.conditionKinds ?? []).some(x => !['keine', 'andere'].includes(x));
  const medLine = thinner ? 'Setzen Sie Ihren Blutverdünner bitte nicht selbst ab, auch nicht vor einer Spritze – das bespricht die Ärztin bzw. der Arzt mit Ihnen. Bringen Sie die Packung oder den Medikationsplan mit.'
    : !child || meds ? 'Bitte bringen Sie Ihren Medikationsplan mit, falls Sie einen haben.' : null;
  const helpful = [...(a ? requiredDocuments(s, a, intake) : []), ...(escalated || !medLine ? [] : [medLine]),
    ...(child && !escalated ? [`Bequeme Kleidung, damit Ihr Kind ${['Schulter', 'Ellenbogen', 'Hand/Handgelenk'].includes(P.regionOfDetailLocation(PP.orderedLocations(intake)[0] ?? null)) ? 'Arm und Schulter' : 'Hüfte und Bein'} gut zeigen kann.`] : [])];
  if (exams.length) helpful.push(`Berichte oder Bilder von: ${exams.map(x => ({roentgen: 'Röntgen', mrt: 'MRT', ct: 'CT', ultraschall: 'Ultraschall'})[x]).join(', ')} – mitbringen oder vorab über „Unterlagen senden“`);
  return {steps, helpful: [...new Set(helpful)], ways: escalated ? (reopenable ? ['ergaenzen'] : []) : ['ergaenzen', 'unterlagen', 'frage'], appointment: a ? {id: a.id, date: a.date, start: a.start} : null};
}
// Prüfschleife 1 (RP1-10): Angaben aus der Buchung „Termin zuerst“ für die Vorbereitung (Warnzeichen als Angabe, Unfall vorbelegt).
function prepFromBooking(s, intake) {
  const fb = intake.prep?.fromBooking;
  if (!fb) return null;
  const signs = fb.urgentSigns;
  const none = Array.isArray(signs) && signs.length === 1 && signs[0] === 'keine';
  const day = at => (at ? new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date(at)) : null);
  return {intakeId: fb.intakeId, at: fb.at ?? null, atLabel: MSG.stampLabel(fb.at), sameDay: Boolean(fb.at) && day(fb.at) === day(new Date().toISOString()),
    urgentSigns: signs === null || signs === undefined ? null : {value: structuredClone(signs), none, at: fb.at ?? null},
    injury: fb.accident ? {accident: fb.accident, injuryAny: fb.injuryAny ?? null, label: fb.accident === 'nein' ? 'kein Unfall' : (P.PORTAL_FIELDS['identity.accident'].options.find(o => o.value === fb.accident)?.label ?? fb.accident)} : null,
    testAck: fb.testAck === true};
}
function prepView(s, intake) {
  const plan = PP.prepPlan(intake, {escalated: prepEscalated(intake)});
  // Runde 8 (O4): Texte der Eskalation und des Hinweises bei „weiß ich nicht“ nach Sprechzeiten (Serverzeit, im Demo demoDate).
  const open = openInfoOf(s);
  const a = s.appointments.find(x => x.id === intake.relatedAppointmentId) ?? null;
  const level = prepEscalated(intake) ? PP.escalationLevelOf(intake) : null;
  const phone = s.settings.portal?.phone ?? null;
  return {depth: intake.prep?.depth ?? 'kern', skipped: [...(intake.prep?.skipped ?? [])], reusedFrom: intake.prep?.reusedFrom ?? null, retiredLocationIds: [...(intake.prep?.retiredLocationIds ?? [])],
    confirmations: (intake.prep?.confirmations ?? []).map(c => ({version: c.version, at: c.at})), plan, summary: r10SummarySections(intake, AN.patientSummary(intake)),
    audience: structuredClone(intake.prep?.audience ?? null), filledBy: intake.prep?.filledBy ?? null, textWarning: intake.prep?.textWarning ?? null,
    suggestedRegion: intake.prep?.suggestedRegion ? {...intake.prep.suggestedRegion} : null, bookedFor: intake.prep?.bookedFor ?? null,
    fromBooking: prepFromBooking(s, intake),
    escalation: level ? PP.prepEscalation({...level, openState: open.state, closesAt: open.closesAt, phone, appointmentToday: a && a.date === s.settings.demoDate ? a.start : null}) : null,
    hints: {unsure: PP.unsureHint({openState: open.state, closesAt: open.closesAt})}, openState: open.state, closesAt: open.closesAt ?? null, hoursOrigin: open.origin,
    nextSteps: intake.submittedAt ? prepNextSteps(s, intake) : null, rulesVersion: PP.PREP_RULES_VERSION};
}
// Kanonische Terminvorbereitung für den Modellpfad: nur ein Demofall aus dem Seed und nur, solange seine Antworten unverändert sind.
// Übermittelt werden die im Seed berechneten Zeilen, nie der Laufzeitstand.
export function prepSampleTarget(s, ctx, p) {
  ctx.only(p, ['intakeId', 'mode', 'simulateFailure'], 'summarizePreparation');
  const intake = practiceIntake(s, ctx, p.intakeId);
  if (p.mode !== undefined && p.mode !== 'claude') ctx.fail('mode muss claude sein (die lokale Übersicht entsteht ohne Aktion)', 400, 'INVALID_MODE');
  if (p.simulateFailure !== undefined && typeof p.simulateFailure !== 'boolean') ctx.fail('simulateFailure muss true oder false sein', 400, 'INVALID_PAYLOAD');
  const sample = prepSamples().find(x => x.intakeId === intake.id);
  if (!sample) ctx.fail('Nur synthetische Demofälle aus dem Seed dürfen an ein Modell. Für diese Vorbereitung gilt die lokale Übersicht.', 409, 'SOURCE_NOT_CANONICAL');
  if (AN.prepFingerprint(intake) !== sample.fingerprint) ctx.fail('Die Angaben dieses Demofalls wurden verändert; sie sind nicht mehr kanonisch und gehen nicht an ein Modell.', 409, 'SOURCE_NOT_CANONICAL');
  return {sample, simulateFailure: p.simulateFailure === true};
}
