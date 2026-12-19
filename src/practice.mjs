// Runde 13 (Paket S): Aktionen der Praxisplattform (Vertrag: docs/API.md „Ergänzung Runde 13“). Delegation aus applyAction über ctx
// wie Telefon, Folgetermin und Verordnung. Server-Modul. Nur synthetische Daten; keine echte Anbindung (simuliert, mit Flag-ID).
// Zusammengesetzte Aktionen (signOff, markNoShows, bookSeries, adoptFollowUpProposal, bookAppointment mit newPatient) stehen in
// src/domain.mjs, weil sie bestehende Aktionen nacheinander ausführen.
import {ALERT_KINDS, ALERT_KIND_LABELS, ALERT_SOURCES} from './alerts.mjs';
import {dayCloseChecklist, dayCloseItemsOf} from './day-close.mjs';
import {minutesOf, parseIsoDate} from './scheduling.mjs';
import {demoNow, effectiveDueDate, list, nextPracticeDay, R13_ORIGIN, roleOfUser} from './practice-common.mjs';
import {applyPrescriptionAction} from './prescriptions.mjs';
import {ANSWER_FOLLOW_UPS, lastPrescriptionOf, QUESTION_TOPICS, questionTopic, requestStage, todayAppointmentOf} from './practice-derived.mjs';
import {NOT_DEFERRABLE} from './day-close.mjs';

export const PRACTICE_ACTIONS = Object.freeze(['createPatient', 'updateContact', 'callPatient', 'recordAlert', 'confirmAlert', 'retireAlert', 'setLongTermDiagnosis',
  'receiveMail', 'assignMail', 'acknowledgeMail', 'createPracticeRequest', 'decidePracticeRequest', 'completePracticeRequest', 'askQuestion', 'answerQuestion', 'withdrawQuestion',
  'createBlock', 'removeBlock', 'saveProcedure', 'approveProcedure', 'recordAccident', 'draftAccidentReport', 'saveAccidentReport', 'approveAccidentReport', 'setLetterRecipient',
  'closeDay', 'dismissFollowUpProposal', 'deferTasks', 'createSurgeryPlan', 'cancelSurgeryPlan', 'setDemoClock', 'recordPhoneNote', 'acknowledgeAnswer', 'queryMailSender']);
export const PRACTICE_LISTS = Object.freeze(['mail', 'practiceRequests', 'certificates', 'questions', 'procedures', 'accidentReports', 'dayCloses', 'surgeryPlans', 'phoneNotes']);

export const GENDERS = Object.freeze(['weiblich', 'männlich', 'divers', 'unbekannt']);
// R13 Schleife 1 (RM1-2): „BG“ = BG/Unfall laut Anruf; der Kostenträger des Kontakts bleibt ärztliche Festlegung (setContactRoute).
export const NEW_PATIENT_INSURANCES = Object.freeze(['GKV', 'PKV', 'selbstzahler', 'BG', 'unbekannt']);
export const MAIL_KINDS = Object.freeze(['befund', 'arztbrief', 'krankenhausbericht', 'labor', 'sonstiges']);
export const MAIL_CHANNELS = Object.freeze(['post', 'fax', 'kim', 'portal']);
export const MAIL_NOTICE = 'Demo-Posteingang – kein Fax-, KIM- oder Postanschluss (FLAG-CON-06)';
export const REQUEST_KINDS = Object.freeze(['rezept', 'ueberweisung']);
export const REQUEST_CHANNELS = Object.freeze(['telefon', 'portal', 'empfang']);
export const REQUEST_DECISIONS = Object.freeze({ausstellen: 'Ausstellen', einbestellen: 'Einbestellen', rueckruf: 'Rückruf', ablehnen: 'Ablehnen', im_termin: 'Im Termin heute'});
export const REQUEST_OUTCOMES = Object.freeze(['abholbereit', 'ausgegeben', 'patient_informiert']);
export const DOCTOR_QUESTION_OPTIONS = Object.freeze(['Ja', 'Nein', 'Einbestellen', 'Rückruf durch Arzt']);
export const BLOCK_KINDS = Object.freeze(['abwesenheit', 'fortbildung', 'team', 'raum', 'geraet', 'op', 'sonstiges']);
// Runde 13 Integration: Aufgabenarten für createTask (wie public/today-model.mjs taskKind) und OP-Vormerkung (O-03, AA-16).
export const TASK_KINDS = Object.freeze(['aufgabe', 'rueckruf', 'rezept', 'ueberweisung', 'befund', 'wiedervorlage', 'versicherung']);
export const TASK_PRIORITIES = Object.freeze(['normal', 'dringlich']);
export const PLAN_SIDES = Object.freeze(['rechts', 'links', 'beidseits', 'ohne Seite']);
export const PLAN_URGENCY = Object.freeze(['elektiv', 'zeitnah', 'dringlich']);
export const PLAN_SETTING = Object.freeze(['ambulant', 'Klinik', 'Ort offen']);
export const PLAN_CONSENT = Object.freeze(['Aufklärung offen', 'Aufklärungstermin planen', 'Aufklärung erfolgt']);
export const PLAN_PREOP = Object.freeze(['Labor', 'Anästhesie', 'Blutverdünner klären', 'Thromboseprophylaxe', 'Absprache Klinik']);
export const SURGERY_PLAN_PREFIX = 'OP-Planung: ';
export const SURGERY_PLAN_NOTICE = 'OP-Vormerkung in der Praxis – keine Übermittlung an Klinik oder OP-Plan (FLAG-CON-18)';
export const PROCEDURE_KINDS = Object.freeze(['injektion', 'eswt']);
// R13 Schleife 1 (RA1-12): Injektion mit Zugangsweg (Pflicht für die Freigabe) und BZ-Hinweis bei Kortison/Diabetes.
export const INJECTION_ROUTES = Object.freeze(['intraartikulaer', 'periartikulaer', 'subakromial', 'sonstiges']);
export const PHONE_NOTE_TOPICS = Object.freeze(['termin', 'absage', 'rezept', 'befund', 'rueckruf', 'sonstiges']);
export const MAIL_ASSIGN_REASONS = Object.freeze({geburtsdatum: 'Geburtsdatum auf weiterer Seite', absender_bestaetigt: 'telefonisch beim Absender bestätigt', auftragsnummer: 'Auftragsnummer passt', sonstiges: 'Sonstiges'});
const PROCEDURE_FIELDS = {injektion: ['site', 'side', 'route', 'preparation', 'batch', 'dose', 'consent', 'asepsis', 'glucoseHint', 'note'], eswt: ['site', 'side', 'device', 'impulses', 'energy', 'frequency', 'session', 'consent', 'note']};
export const ACCIDENT_KINDS = Object.freeze(['arbeitsunfall', 'wegeunfall', 'schulunfall', 'sonstiges']);
export const HEALING = Object.freeze(['allgemein', 'besonders']);
export const ACCIDENT_REPORT_NOTICE = 'D-Bericht-Entwurf (simuliert) – nicht übermittelt; DALE-UV ist nicht angebunden (FLAG-CON-15).';
export const ACCIDENT_TRANSMISSION = 'nicht übermittelt – DALE-UV nicht angebunden (FLAG-CON-15)';
export const RECIPIENT_KINDS = Object.freeze(['hausarzt', 'zuweiser', 'patient', 'sonstige']);
const MISSING = 'Nicht angegeben.';

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const lists = s => { for (const key of PRACTICE_LISTS) if (!Array.isArray(s[key])) s[key] = []; };
const digits = value => String(value ?? '').replace(/\D/g, '');
const normName = value => String(value ?? '').toLocaleLowerCase('de-DE').replace(/\s+/g, ' ').trim();
const nowClockLabel = s => demoNow(s).clock;
const wrap = (ctx, message, status, code, details) => { try { ctx.fail(message, status, code); } catch (error) { error.details = details; throw error; } };

function txt(ctx, value, label, max, {min = 1, optional = false} = {}) {
  if (optional && (value === undefined || value === null || value === '')) return null;
  if (typeof value !== 'string') ctx.fail(`${label} fehlt oder ist kein Text`, 400, 'INVALID_PAYLOAD');
  const v = value.trim();
  if (v.length < min || v.length > max) ctx.fail(`${label}: ${min} bis ${max} Zeichen`, 400, 'INVALID_PAYLOAD');
  if (CONTROL.test(v) || /\p{Cf}/u.test(v)) ctx.fail(`${label} enthält Steuerzeichen`, 400, 'INVALID_PAYLOAD');
  return v;
}
const phoneOf = (ctx, value) => {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const v = txt(ctx, value, 'Telefon', 30, {min: 3});
  if (!/^[0-9 +/()-]+$/.test(v) || digits(v).length < 3) ctx.fail('Telefon: nur Ziffern, Leerzeichen und + / - ( )', 400, 'INVALID_PAYLOAD');
  return v;
};
const emailOf = (ctx, value) => {
  if (value === undefined) return undefined;
  if (value === null || value === '') return null;
  const v = txt(ctx, value, 'E-Mail', 120, {min: 3});
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) ctx.fail('E-Mail-Adresse ungültig', 400, 'INVALID_PAYLOAD');
  return v;
};
const userName = (s, id) => (s.users ?? []).find(u => u.id === id)?.name?.split(' · ')[0] ?? id;
const nextPatientId = s => `syn-${String(Math.max(0, ...s.patients.map(p => Number(/^syn-(\d+)$/.exec(p.id)?.[1] ?? 0))) + 1).padStart(3, '0')}`;

// ---------------------------------------------------------------- Neue Person (auch aus bookAppointment {newPatient})

export const NEW_PATIENT_KEYS = Object.freeze(['name', 'birthDate', 'gender', 'phone', 'email', 'insurance', 'confirmDuplicate']);
export function createPatientRecord(s, ctx, p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) ctx.fail('Angaben zur Person fehlen', 400, 'INVALID_PAYLOAD');
  ctx.only(p, NEW_PATIENT_KEYS, 'createPatient');
  const name = txt(ctx, p.name, 'Name', 80, {min: 3});
  if (name.split(/\s+/).length < 2) ctx.fail('Name: Vor- und Nachname angeben', 400, 'INVALID_PAYLOAD');
  const birth = parseIsoDate(p.birthDate);
  const today = s.settings.demoDate;
  if (!birth || p.birthDate > today || Number(today.slice(0, 4)) - Number(p.birthDate.slice(0, 4)) > 120) ctx.fail('Geburtsdatum als JJJJ-MM-TT, nicht in der Zukunft, höchstens 120 Jahre', 400, 'INVALID_PAYLOAD');
  if (p.gender !== undefined && !GENDERS.includes(p.gender)) ctx.fail(`gender muss ${GENDERS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
  if (!NEW_PATIENT_INSURANCES.includes(p.insurance)) ctx.fail(`insurance muss ${NEW_PATIENT_INSURANCES.join(', ')} sein (Unfallweg nur ärztlich am Kontakt)`, 400, 'INVALID_PAYLOAD');
  if (p.confirmDuplicate !== undefined && typeof p.confirmDuplicate !== 'boolean') ctx.fail('confirmDuplicate muss true/false sein', 400, 'INVALID_PAYLOAD');
  const phone = phoneOf(ctx, p.phone) ?? null;
  const email = emailOf(ctx, p.email) ?? null;
  const candidates = s.patients.filter(x => (normName(x.name) === normName(name) && x.birthDate === p.birthDate) || (phone && x.phone && digits(x.phone) === digits(phone)))
    .map(x => ({id: x.id, name: x.name, birthDate: x.birthDate ?? null, phone: x.phone ?? null}));
  if (candidates.length && p.confirmDuplicate !== true) wrap(ctx, `Möglicherweise schon angelegt: ${candidates.map(c => `${c.name} (${c.id})`).join(', ')}. Bitte prüfen oder bewusst neu anlegen.`, 409, 'POSSIBLE_DUPLICATE', {candidates});
  const age = Number(today.slice(0, 4)) - Number(p.birthDate.slice(0, 4)) - (p.birthDate.slice(5) > today.slice(5) ? 1 : 0);
  const patient = {id: nextPatientId(s), name, initials: name.split(/\s+/).map(x => x[0]).join('').slice(0, 3), age, birthDate: p.birthDate, gender: p.gender ?? 'unbekannt', synthetic: true,
    caseTitle: 'Neue Person · Telefon', bodyRegion: 'nicht angegeben', laterality: 'nicht dokumentiert', summary: 'Am Telefon angelegt (Demo). Identität bei der Ankunft prüfen.',
    history: 'Noch keine Vorgeschichte erfasst.', documentedFacts: [], missingInfo: ['Identität bei Ankunft prüfen (Karte lesen)', ...(p.insurance === 'BG' ? ['BG/Unfall laut Anruf: Unfalltag und Arbeitgeber erfragen; Kostenträger ärztlich festlegen'] : [])], insurance: p.insurance, assessmentFindings: [], services: [], sources: [],
    phone, email, gp: null, identityUnverified: true, source: 'telefon', createdBy: ctx.userId, createdAt: ctx.at, ...(candidates.length ? {duplicateConfirmed: candidates.map(c => c.id)} : {})};
  s.patients.push(patient);
  return patient;
}

// ---------------------------------------------------------------- Abschnitte des D-Berichts (aus Erfasstem, nichts ergänzt)

function accidentSections(s, a) {
  const acc = a.accident ?? {};
  const doc = (s.documents ?? []).find(d => d.appointmentId === a.id && d.status === 'approved');
  const section = key => doc?.sections?.find(x => x.key === key)?.text ?? MISSING;
  const diagnoses = (s.diagnoses ?? []).filter(d => d.appointmentId === a.id && d.confirmedBy);
  const au = (s.certificates ?? []).filter(c => c.appointmentId === a.id && c.kind === 'au' && c.status !== 'storniert').at(-1);
  const kindWord = {arbeitsunfall: 'Arbeitsunfall', wegeunfall: 'Wegeunfall', schulunfall: 'Schulunfall', sonstiges: 'Unfall'}[acc.kind] ?? 'Unfall';
  // R13 Schleife 2 (RA2-10): Daten als TT.MM.JJJJ; Heilverfahren nur aus der ärztlichen Auswahl.
  const de = iso => (/^\d{4}-\d{2}-\d{2}$/.test(iso ?? '') ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : iso ?? '?');
  return [
    {key: 'unfall', title: 'Unfallangaben', text: [`${kindWord} am ${de(acc.date)}${acc.time ? ` um ${acc.time}` : ''}`, acc.place ? `Ort: ${acc.place}` : null, acc.employer ? `Arbeitgeber: ${acc.employer}` : null,
      acc.uvCarrier ? `UV-Träger: ${acc.uvCarrier}` : null, acc.course ? `Hergang (Angabe): ${acc.course}` : null, acc.firstAid ? `Erstversorgung: ${acc.firstAid}` : null].filter(Boolean).join('\n')},
    {key: 'befund', title: 'Befund', text: doc ? section('observed') : MISSING},
    {key: 'diagnosen', title: 'Diagnosen', text: diagnoses.length ? diagnoses.map(d => `${d.text}${d.code ? ` (${d.code})` : ''}${d.side && d.side !== 'nicht dokumentiert' ? `, ${d.side}` : ''} – ${d.status}`).join('\n') : MISSING},
    {key: 'heilverfahren', title: 'Heilverfahren', text: healingText(acc.healing)},
    {key: 'arbeitsunfaehigkeit', title: 'Arbeitsunfähigkeit', text: au?.content?.from && au?.content?.to ? `${de(au.content.from)} bis ${de(au.content.to)} (${au.status === 'entwurf' ? 'AU-Entwurf' : 'AU freigegeben'})` : MISSING}
  ];
}
const healingText = healing => (HEALING.includes(healing) ? `${healing === 'besonders' ? 'Besonderes' : 'Allgemeines'} Heilverfahren (ärztliche Angabe)` : MISSING);
const nextDay = iso => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
// Nächster Praxistag (Montag bis Freitag) nach dem Datum.
export {nextPracticeDay};
const planClean = value => String(value ?? '').replace(/[·\n\r\t]+/g, ' ').replace(/\s+/g, ' ').trim();
// Titel der Teamaufgabe zur OP-Vormerkung (gleiches Muster wie bisher in public/surgery-plan.mjs planTitle, damit ältere Leser es verstehen).
export const surgeryPlanTitle = plan => `${SURGERY_PLAN_PREFIX}${[plan.procedure, plan.side, plan.urgency, plan.setting, plan.consent, ...(plan.preop.length ? [`präop.: ${plan.preop.join(', ')}`] : [])].join(' · ')}`;
// Aufgaben, die „auf morgen“ geschoben werden dürfen: offen, keine Sichtung, kein Rückruf – genau die Aufgaben des Punkts `tasks`
// im Tagesabschluss (src/day-close.mjs). Folgetermin-Aufträge zählen dazu; ihr Zeitraum (followUps[].window) bleibt unverändert.
const SIGHT_TASK = t => String(t.portalTask ?? '').startsWith('sichtung:') || t.portalTask === 'urgent' || t.portalTask === 'doctor';
const CALLBACK_TASK = t => t.kind === 'rueckruf' || t.source === 'phone-demo' || t.portalTask === 'sichtungFolge';
export const deferrableTask = t => t.status !== 'done' && !SIGHT_TASK(t) && !CALLBACK_TASK(t);

// ---------------------------------------------------------------- Aktionen

export function applyPracticeAction(s, ctx, type, p = {}) {
  lists(s);
  const doctor = () => ctx.requireDoctor(ctx.user);
  switch (type) {
    case 'createPatient': {
      const patient = createPatientRecord(s, ctx, p);
      return {patientId: patient.id, message: `Neue Person angelegt (Telefon, Identität ungeprüft)${patient.duplicateConfirmed ? ' – trotz Dublettenhinweis bewusst angelegt' : ''}.`, extra: {patientId: patient.id}};
    }
    case 'updateContact': {
      ctx.only(p, ['patientId', 'phone', 'email'], 'updateContact');
      const patient = ctx.find(s.patients, p.patientId, 'Fall');
      if (p.phone === undefined && p.email === undefined) ctx.fail('Keine Änderung angegeben', 400, 'INVALID_PAYLOAD');
      const phone = phoneOf(ctx, p.phone);
      const email = emailOf(ctx, p.email);
      if (phone !== undefined) patient.phone = phone;
      if (email !== undefined) patient.email = email;
      return {patientId: patient.id, message: `Kontaktdaten geändert (${[phone !== undefined ? 'Telefon' : null, email !== undefined ? 'E-Mail' : null].filter(Boolean).join(', ')}).`};
    }
    case 'callPatient': {
      ctx.only(p, ['appointmentId', 'roomId'], 'callPatient');
      const a = ctx.find(s.appointments, p.appointmentId, 'Termin');
      if (!['arrived', 'preparing', 'ready'].includes(a.status)) ctx.fail('Aufrufen nur bei Personen im Haus vor dem Arztkontakt.', 409, 'INVALID_STATUS');
      const room = ctx.find(s.resources.rooms, p.roomId, 'Raum');
      a.called = {at: ctx.at, by: ctx.userId, roomId: room.id};
      a.currentRoomId = room.id;
      a.statusTimes = {...(a.statusTimes ?? {}), called: ctx.at};
      return {patientId: a.patientId, message: `Aufgerufen: ${room.name} (Termin ${a.start}).`, extra: {appointmentId: a.id}};
    }
    case 'recordAlert': {
      ctx.only(p, ['patientId', 'kind', 'label', 'substance', 'detail', 'source', 'intakeId'], 'recordAlert');
      const patient = ctx.find(s.patients, p.patientId, 'Fall');
      if (!ALERT_KINDS.includes(p.kind)) ctx.fail(`kind muss ${ALERT_KINDS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      if (!ALERT_SOURCES.includes(p.source)) ctx.fail(`source muss ${ALERT_SOURCES.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const substance = txt(ctx, p.substance, 'Wirkstoff', 80, {optional: true});
      if (substance && p.kind !== 'blutverduenner') ctx.fail('substance nur bei Blutverdünnern', 400, 'INVALID_PAYLOAD');
      const label = txt(ctx, p.label, 'Bezeichnung', 80, {optional: true}) ?? (substance ? `${ALERT_KIND_LABELS[p.kind]}: ${substance}` : ALERT_KIND_LABELS[p.kind]);
      const detail = txt(ctx, p.detail, 'Hinweis', 200, {optional: true});
      if (p.intakeId !== undefined) { const intake = ctx.find(s.intakes ?? [], p.intakeId, 'Vorgang'); if (intake.patientId !== patient.id) ctx.fail('Vorgang gehört zu einem anderen Fall', 400, 'INVALID_PAYLOAD'); }
      const same = list(patient.alerts).find(x => !x.retired && x.kind === p.kind && normName(x.substance ?? x.label) === normName(substance ?? label));
      if (same) ctx.fail('Dieser Hinweis ist bereits erfasst.', 409, 'ALERT_EXISTS');
      const byDoctor = ctx.user.role === 'doctor';
      const alert = {id: ctx.id('cave'), kind: p.kind, label, ...(substance ? {substance} : {}), ...(detail ? {detail} : {}), source: p.source, ...(p.intakeId ? {intakeId: p.intakeId} : {}),
        recordedBy: ctx.userId, recordedAt: ctx.at, ...(byDoctor ? {confirmedBy: ctx.userId, confirmedAt: ctx.at} : {})};
      patient.alerts = [...list(patient.alerts), alert];
      return {patientId: patient.id, message: `CAVE-Hinweis erfasst (${ALERT_KIND_LABELS[p.kind]}${byDoctor ? ', ärztlich' : ', Bestätigung offen'}).`, extra: {alertId: alert.id}};
    }
    case 'confirmAlert':
    case 'retireAlert': {
      ctx.only(p, type === 'confirmAlert' ? ['alertId'] : ['alertId', 'reason'], type);
      const patient = s.patients.find(x => list(x.alerts).some(a => a.id === p.alertId)) ?? ctx.fail('CAVE-Hinweis nicht gefunden', 404, 'NOT_FOUND');
      const alert = patient.alerts.find(a => a.id === p.alertId);
      if (alert.retired) ctx.fail('Der Hinweis ist bereits entfernt.', 409, 'INVALID_STATUS');
      if (type === 'confirmAlert') {
        doctor();
        if (alert.confirmedBy) return {unchanged: true};
        Object.assign(alert, {confirmedBy: ctx.userId, confirmedAt: ctx.at});
        return {patientId: patient.id, message: `CAVE-Hinweis ärztlich bestätigt (${ALERT_KIND_LABELS[alert.kind]}).`, extra: {alertId: alert.id}};
      }
      const own = !alert.confirmedBy && alert.recordedBy === ctx.userId;
      if (!own) doctor();
      alert.retired = {by: ctx.userId, at: ctx.at, reason: txt(ctx, p.reason, 'Grund', 200)};
      return {patientId: patient.id, message: `CAVE-Hinweis entfernt (${ALERT_KIND_LABELS[alert.kind]}).`, extra: {alertId: alert.id}};
    }
    case 'setLongTermDiagnosis': {
      doctor();
      ctx.only(p, ['diagnosisId', 'longTerm'], 'setLongTermDiagnosis');
      if (typeof p.longTerm !== 'boolean') ctx.fail('longTerm muss true/false sein', 400, 'INVALID_PAYLOAD');
      const d = ctx.find(s.diagnoses ?? [], p.diagnosisId, 'Diagnose');
      if (!d.confirmedBy) ctx.fail('Nur bestätigte Diagnosen können Dauerdiagnose sein.', 409, 'INVALID_STATUS');
      if (Boolean(d.longTerm) === p.longTerm) return {unchanged: true};
      if (p.longTerm) Object.assign(d, {longTerm: true, longTermSince: ctx.at, longTermBy: ctx.userId}); else { delete d.longTerm; delete d.longTermSince; delete d.longTermBy; }
      return {patientId: d.patientId, message: p.longTerm ? 'Als Dauerdiagnose gekennzeichnet.' : 'Kennzeichen Dauerdiagnose entfernt.', extra: {diagnosisId: d.id}};
    }
    case 'receiveMail': {
      ctx.only(p, ['kind', 'channel', 'sender', 'title', 'text', 'patientName', 'patientBirthDate'], 'receiveMail');
      if (!MAIL_KINDS.includes(p.kind)) ctx.fail(`kind muss ${MAIL_KINDS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      if (!MAIL_CHANNELS.includes(p.channel)) ctx.fail(`channel muss ${MAIL_CHANNELS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const name = txt(ctx, p.patientName, 'Name', 80, {optional: true});
      if (p.patientBirthDate !== undefined && p.patientBirthDate !== null && !parseIsoDate(p.patientBirthDate)) ctx.fail('patientBirthDate als JJJJ-MM-TT', 400, 'INVALID_PAYLOAD');
      const hits = name && p.patientBirthDate ? s.patients.filter(x => normName(x.name) === normName(name) && x.birthDate === p.patientBirthDate) : [];
      const mail = {id: ctx.id('mail'), kind: p.kind, channel: p.channel, sender: txt(ctx, p.sender, 'Absender', 120), title: txt(ctx, p.title, 'Titel', 120), ...(p.text ? {text: txt(ctx, p.text, 'Text', 2000)} : {}),
        receivedAt: ctx.at, receivedBy: ctx.userId, patientId: null, ...(hits.length === 1 ? {suggestion: {patientId: hits[0].id, reason: 'Name und Geburtsdatum passen'}} : {}), simulated: true, notice: MAIL_NOTICE};
      s.mail.push(mail);
      return {message: `Post erfasst (${p.kind}, ${p.channel}, simuliert)${mail.suggestion ? '; Zuordnungsvorschlag vorhanden' : ''}.`, extra: {mailId: mail.id}};
    }
    case 'assignMail': {
      ctx.only(p, ['mailId', 'patientId', 'appointmentId', 'reason', 'reasonNote'], 'assignMail');
      const mail = ctx.find(s.mail, p.mailId, 'Post');
      if (mail.acknowledged) ctx.fail('Bereits ärztlich zur Kenntnis genommen; Zuordnung bleibt.', 409, 'MAIL_ACKNOWLEDGED');
      const patient = ctx.find(s.patients, p.patientId, 'Fall');
      // R13 Schleife 1 (RM1-14): ohne passenden Vorschlag nur mit Grund, woran die Person erkannt wurde.
      if (p.reason !== undefined && !MAIL_ASSIGN_REASONS[p.reason]) ctx.fail(`reason muss ${Object.keys(MAIL_ASSIGN_REASONS).join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const reasonNote = txt(ctx, p.reasonNote, 'Grund', 120, {optional: true});
      if (p.reason === 'sonstiges' && !reasonNote) ctx.fail('Bei „Sonstiges“ bitte kurz angeben, woran die Person erkannt wurde.', 400, 'INVALID_PAYLOAD');
      const bySuggestion = mail.suggestion?.patientId === patient.id;
      if (!bySuggestion && !p.reason) ctx.fail('Ohne passenden Zuordnungsvorschlag bitte angeben, woran die Person erkannt wurde.', 409, 'REASON_REQUIRED');
      if (p.reason) mail.assignReason = {value: p.reason, label: MAIL_ASSIGN_REASONS[p.reason], ...(reasonNote ? {note: reasonNote} : {}), by: ctx.userId, at: ctx.at}; else delete mail.assignReason;
      if (p.appointmentId !== undefined && ctx.find(s.appointments, p.appointmentId, 'Termin').patientId !== patient.id) ctx.fail('Termin gehört nicht zum Fall', 400, 'INVALID_PAYLOAD');
      Object.assign(mail, {patientId: patient.id, assignedBy: ctx.userId, assignedAt: ctx.at});
      if (p.appointmentId) mail.appointmentId = p.appointmentId; else delete mail.appointmentId;
      return {patientId: patient.id, message: `Post der Akte zugeordnet${p.reason ? ` (${MAIL_ASSIGN_REASONS[p.reason]})` : ''}; ärztliche Kenntnisnahme offen.`, extra: {mailId: mail.id, ...(p.reason ? {assignReason: p.reason} : {})}};
    }
    case 'acknowledgeMail': {
      doctor();
      ctx.only(p, ['mailId', 'note', 'task'], 'acknowledgeMail');
      const mail = ctx.find(s.mail, p.mailId, 'Post');
      if (!mail.patientId) ctx.fail('Erst einer Akte zuordnen.', 409, 'MAIL_UNASSIGNED');
      if (mail.acknowledged) return {unchanged: true};
      const note = txt(ctx, p.note, 'Notiz', 200, {optional: true});
      let taskId = null;
      if (p.task !== undefined) {
        if (!p.task || typeof p.task !== 'object' || Array.isArray(p.task) || Object.keys(p.task).some(k => !['title', 'assigneeId'].includes(k))) ctx.fail('task nur mit title und assigneeId', 400, 'INVALID_PAYLOAD');
        const assignee = ctx.find(s.users, p.task.assigneeId ?? 'mfa-1', 'Verantwortliche Person');
        const task = {id: ctx.id('task'), patientId: mail.patientId, title: txt(ctx, p.task.title, 'Aufgabe', 120), assigneeId: assignee.id, status: 'open', dueTime: '', createdAt: ctx.at, source: 'post', mailId: mail.id};
        s.tasks.push(task);
        taskId = task.id;
      }
      mail.acknowledged = {by: ctx.userId, at: ctx.at, ...(note ? {note} : {})};
      if (taskId) mail.taskId = taskId;
      return {patientId: mail.patientId, message: `Post ärztlich zur Kenntnis genommen${taskId ? '; Folgeaufgabe angelegt' : ''}.`, extra: {mailId: mail.id, ...(taskId ? {taskId} : {})}};
    }
    case 'createPracticeRequest': {
      ctx.only(p, ['patientId', 'kind', 'channel', 'text', 'urgent'], 'createPracticeRequest');
      const patient = ctx.find(s.patients, p.patientId, 'Fall');
      if (!REQUEST_KINDS.includes(p.kind)) ctx.fail(`kind muss ${REQUEST_KINDS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      if (!REQUEST_CHANNELS.includes(p.channel)) ctx.fail(`channel muss ${REQUEST_CHANNELS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      if (p.urgent !== undefined && typeof p.urgent !== 'boolean') ctx.fail('urgent muss true/false sein', 400, 'INVALID_PAYLOAD');
      // R13 Schleife 2 (RM1-N1): eine offene Anfrage derselben Art und Person wird benannt (duplicateOf), nicht still verdoppelt.
      const same = s.practiceRequests.find(x => x.patientId === patient.id && x.kind === p.kind && ['offen', 'entschieden'].includes(x.status));
      const r = {id: ctx.id('anfrage'), patientId: patient.id, kind: p.kind, channel: p.channel, text: txt(ctx, p.text, 'Anliegen', 300), urgent: p.urgent === true, status: 'offen', createdBy: ctx.userId, createdAt: ctx.at,
        ...(same ? {duplicateOf: same.id} : {})};
      s.practiceRequests.push(r);
      return {patientId: patient.id, message: `${p.kind === 'rezept' ? 'Rezept' : 'Überweisung'}sanfrage erfasst (${p.channel}); ärztliche Entscheidung offen.${same ? ' Hinweis: Es gibt schon eine offene Anfrage dieser Art.' : ''}`, extra: {requestId: r.id, ...(same ? {duplicateOf: same.id} : {})}};
    }
    case 'decidePracticeRequest': {
      doctor();
      ctx.only(p, ['requestId', 'decision', 'note'], 'decidePracticeRequest');
      const r = ctx.find(s.practiceRequests, p.requestId, 'Anfrage');
      if (r.status === 'erledigt') ctx.fail('Die Anfrage ist bereits erledigt.', 409, 'INVALID_STATUS');
      if (!REQUEST_DECISIONS[p.decision]) ctx.fail(`decision muss ${Object.keys(REQUEST_DECISIONS).join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const note = txt(ctx, p.note, 'Notiz', 200, {optional: true});
      let todayAppt = null;
      if (p.decision === 'im_termin') {
        todayAppt = todayAppointmentOf(s, r.patientId);
        if (!todayAppt) ctx.fail('Die Person hat heute keinen Termin.', 409, 'NO_APPOINTMENT_TODAY');
        r.appointmentId = todayAppt.id;
      }
      r.decision = {value: p.decision, ...(note ? {note} : {}), by: ctx.userId, at: ctx.at};
      r.status = 'entschieden';
      let taskId = null;
      let prescriptionId = null;
      // R13 Schleife 1 (RA1-2): „Ausstellen“ beim Rezept legt den Verordnungsentwurf aus der letzten Verordnung an (Folgerezept,
      // ärztliche Prüfung und Freigabe folgen). Ohne frühere Verordnung oder ohne Kontakt bleibt ein ärztlicher Punkt „Verordnung anlegen“.
      if (p.decision === 'ausstellen' && r.kind === 'rezept') {
        const last = lastPrescriptionOf(s, r.patientId);
        const contact = todayAppointmentOf(s, r.patientId) ?? s.appointments.filter(a => a.patientId === r.patientId && a.status !== 'cancelled' && a.date <= s.settings.demoDate).sort((a, b) => (b.date + b.start).localeCompare(a.date + a.start))[0] ?? null;
        if (last && contact) {
          const created = applyPrescriptionAction(s, ctx, 'createPrescription', {appointmentId: contact.id, kind: 'arzneimittel'});
          const x = s.prescriptions.find(y => y.id === created.extra.prescriptionId);
          x.content = {...x.content, items: last.items.map(i => ({name: i.name ?? null, strength: i.strength ?? null, form: i.form ?? null, quantity: i.quantity ?? null, dosage: i.dosage ?? null}))};
          x.fromPrescriptionId = last.id;
          x.requestId = r.id;
          x.history.push({at: ctx.at, by: ctx.userId, action: 'aus_letzter_verordnung', from: last.id});
          prescriptionId = x.id;
          r.prescriptionId = x.id;
        }
      }
      if (['einbestellen', 'rueckruf'].includes(p.decision)) {
        const name = s.patients.find(x => x.id === r.patientId)?.name ?? 'Patient';
        const task = {id: ctx.id('task'), patientId: r.patientId, title: p.decision === 'einbestellen' ? `${name} einbestellen (Anfrage ${r.kind === 'rezept' ? 'Rezept' : 'Überweisung'})` : `${name} zurückrufen (Anfrage ${r.kind === 'rezept' ? 'Rezept' : 'Überweisung'}, Entscheidung Dr. Demo)`,
          assigneeId: 'mfa-1', status: 'open', dueTime: '', createdAt: ctx.at, source: 'anfrage', practiceRequestId: r.id, ...(note ? {detail: `Hinweis von Dr. Demo: ${note}`} : {})};
        s.tasks.push(task);
        taskId = task.id;
        r.taskId = task.id;
      }
      const follow = taskId ? ' Aufgabe für die Schwester angelegt.' : prescriptionId ? ' Verordnungsentwurf aus der letzten Verordnung angelegt; ärztliche Freigabe offen.' : p.decision === 'ausstellen' ? ' Verordnung noch anlegen.' : p.decision === 'im_termin' ? ` Klärung im Termin um ${todayAppt.start}.` : '';
      return {patientId: r.patientId, message: `Anfrage entschieden: ${REQUEST_DECISIONS[p.decision]}.${follow}`, extra: {requestId: r.id, ...(taskId ? {taskId} : {}), ...(prescriptionId ? {prescriptionId} : {})}};
    }
    case 'completePracticeRequest': {
      ctx.only(p, ['requestId', 'outcome'], 'completePracticeRequest');
      const r = ctx.find(s.practiceRequests, p.requestId, 'Anfrage');
      if (r.status === 'offen') ctx.fail('Erst nach der ärztlichen Entscheidung.', 409, 'REQUEST_UNDECIDED');
      if (r.status === 'erledigt') return {unchanged: true};
      if (['verordnung_anlegen', 'verordnung_freigeben'].includes(requestStage(s, r)) || (r.decision?.value === 'im_termin' && ctx.user.role !== 'doctor')) ctx.fail('Noch nicht ausgabebereit: Die Verordnung bzw. Klärung steht ärztlich aus.', 409, 'REQUEST_NOT_READY');
      if (!REQUEST_OUTCOMES.includes(p.outcome)) ctx.fail(`outcome muss ${REQUEST_OUTCOMES.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      r.outcome = {value: p.outcome, by: ctx.userId, at: ctx.at};
      r.status = 'erledigt';
      return {patientId: r.patientId, message: `Anfrage erledigt (${p.outcome}).`, extra: {requestId: r.id}};
    }
    case 'askQuestion': {
      ctx.only(p, ['patientId', 'appointmentId', 'to', 'question', 'options', 'topic'], 'askQuestion');
      if (p.topic !== undefined && !QUESTION_TOPICS.includes(p.topic)) ctx.fail(`topic muss ${QUESTION_TOPICS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const patient = ctx.find(s.patients, p.patientId, 'Fall');
      if (!['doctor', 'mfa'].includes(p.to)) ctx.fail('to muss doctor oder mfa sein', 400, 'INVALID_PAYLOAD');
      if (p.to === ctx.user.role) ctx.fail('Rückfragen gehen an die andere Rolle.', 400, 'INVALID_PAYLOAD');
      if (p.appointmentId !== undefined && ctx.find(s.appointments, p.appointmentId, 'Termin').patientId !== patient.id) ctx.fail('Termin gehört nicht zum Fall', 400, 'INVALID_PAYLOAD');
      if (p.options !== undefined && (!Array.isArray(p.options) || p.options.length > 4)) ctx.fail('options: höchstens 4 Einträge', 400, 'INVALID_PAYLOAD');
      const options = p.options !== undefined ? [...new Set(p.options.map(o => txt(ctx, o, 'Antwortvorschlag', 40)))] : p.to === 'doctor' ? [...DOCTOR_QUESTION_OPTIONS] : [];
      const q = {id: ctx.id('frage'), patientId: patient.id, ...(p.appointmentId ? {appointmentId: p.appointmentId} : {}), to: p.to, from: ctx.userId, question: txt(ctx, p.question, 'Frage', 200), options, status: 'offen', askedAt: ctx.at};
      q.topic = p.topic ?? questionTopic(q);
      s.questions.push(q);
      return {patientId: patient.id, message: `Rückfrage an ${p.to === 'doctor' ? 'Dr. Demo' : 'die Schwester'} gestellt.`, extra: {questionId: q.id, ...(p.appointmentId ? {appointmentId: p.appointmentId} : {})}};
    }
    case 'answerQuestion': {
      ctx.only(p, ['questionId', 'choice', 'text', 'followUp'], 'answerQuestion');
      if (p.followUp !== undefined && p.followUp !== null && !ANSWER_FOLLOW_UPS.includes(p.followUp)) ctx.fail(`followUp muss ${ANSWER_FOLLOW_UPS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const q = ctx.find(s.questions, p.questionId, 'Rückfrage');
      if (q.to !== ctx.user.role) ctx.fail('Diese Rückfrage richtet sich an die andere Rolle.', 403, 'FORBIDDEN');
      if (q.status !== 'offen') ctx.fail('Die Rückfrage ist nicht mehr offen.', 409, 'INVALID_STATUS');
      if (p.choice === undefined && p.text === undefined) ctx.fail('choice oder text angeben', 400, 'INVALID_PAYLOAD');
      if (p.choice !== undefined && !q.options.includes(p.choice)) ctx.fail('choice muss einer der Antwortvorschläge sein', 400, 'INVALID_PAYLOAD');
      const text = txt(ctx, p.text, 'Antwort', 200, {optional: true});
      q.answer = {...(p.choice !== undefined ? {choice: p.choice} : {}), ...(text ? {text} : {}), ...(p.followUp ? {followUp: p.followUp} : {}), by: ctx.userId, at: ctx.at};
      q.status = 'beantwortet';
      return {patientId: q.patientId, message: 'Rückfrage beantwortet.', extra: {questionId: q.id, ...(q.appointmentId ? {appointmentId: q.appointmentId} : {})}};
    }
    case 'withdrawQuestion': {
      ctx.only(p, ['questionId'], 'withdrawQuestion');
      const q = ctx.find(s.questions, p.questionId, 'Rückfrage');
      if (q.from !== ctx.userId) ctx.fail('Nur die fragende Person kann zurückziehen.', 403, 'FORBIDDEN');
      if (q.status !== 'offen') ctx.fail('Die Rückfrage ist nicht mehr offen.', 409, 'INVALID_STATUS');
      Object.assign(q, {status: 'zurueckgezogen', withdrawnAt: ctx.at});
      return {patientId: q.patientId, message: 'Rückfrage zurückgezogen.', extra: {questionId: q.id}};
    }
    case 'createBlock': {
      ctx.only(p, ['date', 'start', 'end', 'allDay', 'reason', 'kind', 'roomId'], 'createBlock');
      const range = s.settings.calendarRange;
      if (!parseIsoDate(p.date)) ctx.fail('Datum als JJJJ-MM-TT', 400, 'INVALID_DATE');
      if (range && (p.date < range.from || p.date > range.to)) ctx.fail(`Datum liegt außerhalb des Kalenderzeitraums ${range.from} bis ${range.to}`, 400, 'DATE_OUT_OF_RANGE');
      if (!BLOCK_KINDS.includes(p.kind)) ctx.fail(`kind muss ${BLOCK_KINDS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      if (p.allDay !== undefined && typeof p.allDay !== 'boolean') ctx.fail('allDay muss true/false sein', 400, 'INVALID_PAYLOAD');
      const dayStart = minutesOf(s.settings.dayStart);
      const dayEnd = minutesOf(s.settings.dayEnd);
      let start = p.allDay ? s.settings.dayStart : p.start;
      let end = p.allDay ? s.settings.dayEnd : p.end;
      const sm = minutesOf(start);
      const em = minutesOf(end);
      if (sm === null || em === null || sm >= em || sm % 15 || em % 15 || sm < dayStart || em > dayEnd) ctx.fail('Beginn und Ende im Viertelstundenraster innerhalb der Sprechzeit (oder allDay)', 400, 'INVALID_PAYLOAD');
      if (p.roomId !== undefined) ctx.find(s.resources.rooms, p.roomId, 'Raum');
      const reason = txt(ctx, p.reason, 'Grund', 80);
      s.settings.scheduling = {...(s.settings.scheduling ?? {}), blocked: [...list(s.settings.scheduling?.blocked)]};
      const overlap = s.settings.scheduling.blocked.find(b => b.date === p.date && (b.roomId ?? null) === (p.roomId ?? null) && minutesOf(b.start) < em && minutesOf(b.end) > sm);
      if (overlap) ctx.fail(`Überschneidet sich mit der Sperrzeit ${overlap.start}–${overlap.end} (${overlap.reason}).`, 409, 'BLOCK_OVERLAP');
      // R13 Schleife 2 (RB2-10): Abwesenheit bzw. OP-Tag durch die Schwester – Hinweis an den Arzt (open.notices.doctor).
      const notify = ['abwesenheit', 'op'].includes(p.kind) && ctx.user.role !== 'doctor';
      const block = {id: ctx.id('block'), date: p.date, start, end, reason, kind: p.kind, ...(p.roomId ? {roomId: p.roomId} : {}), createdBy: ctx.userId, createdAt: ctx.at, ...(notify ? {notifiedDoctor: true} : {})};
      s.settings.scheduling.blocked.push(block);
      const affected = s.appointments.filter(a => a.date === p.date && a.status === 'booked' && (!p.roomId || a.roomId === p.roomId) && minutesOf(a.start) < em && minutesOf(a.end) > sm).map(a => a.id);
      block.affectedAtCreation = affected;
      return {message: `Sperrzeit eingetragen (${p.date} ${start}–${end}, ${p.kind})${notify ? '; Dr. Demo wird benachrichtigt' : ''}${affected.length ? `; ${affected.length === 1 ? '1 gebuchter Termin liegt' : `${affected.length} gebuchte Termine liegen`} darin – bitte einzeln verschieben` : ''}.`, extra: {blockId: block.id, affected}};
    }
    case 'removeBlock': {
      ctx.only(p, ['blockId', 'reason'], 'removeBlock');
      const blocks = list(s.settings.scheduling?.blocked);
      const block = blocks.find(b => b.id === p.blockId) ?? ctx.fail('Sperrzeit nicht gefunden', 404, 'NOT_FOUND');
      // R13 Schleife 1 (RB1-05, FLAG-PRX-09): Abwesenheit bzw. OP-Tag des Arztes entfernt die Schwester nur mit Grund; der Eintrag bleibt nachvollziehbar.
      const needsReason = ['abwesenheit', 'op'].includes(block.kind) && ctx.user.role !== 'doctor';
      const reason = txt(ctx, p.reason, 'Grund', 200, {optional: !needsReason});
      s.settings.scheduling = {...s.settings.scheduling, blocked: blocks.filter(b => b !== block), removedBlocks: [...list(s.settings.scheduling?.removedBlocks), {...block, blockReason: block.reason, removedBy: ctx.userId, removedAt: ctx.at, ...(reason ? {removedReason: reason, reason} : {reason: null})}]};
      // R13 Schleife 2 (RB2-02): Grund in der Meldung und als Feld im Protokoll.
      return {message: `Sperrzeit entfernt (${block.date} ${block.start}–${block.end}${block.kind ? `, ${block.kind}` : ''})${reason ? ` – Grund: ${reason}` : ''}.`, extra: {blockId: block.id}};
    }
    case 'saveProcedure': {
      ctx.only(p, ['appointmentId', 'kind', 'fields'], 'saveProcedure');
      const a = ctx.find(s.appointments, p.appointmentId, 'Termin');
      if (a.status === 'cancelled') ctx.fail('Termin ist abgesagt', 409, 'APPOINTMENT_CANCELLED');
      if (!PROCEDURE_KINDS.includes(p.kind)) ctx.fail(`kind muss ${PROCEDURE_KINDS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const keys = PROCEDURE_FIELDS[p.kind];
      if (!p.fields || typeof p.fields !== 'object' || Array.isArray(p.fields) || Object.keys(p.fields).some(k => !keys.includes(k))) ctx.fail(`fields nur mit ${keys.join(', ')}`, 400, 'INVALID_PAYLOAD');
      const fields = {};
      for (const key of keys) {
        if (key === 'consent') {
          const c = p.fields.consent;
          if (c === undefined || c === null) { fields.consent = {documented: false}; continue; }
          if (typeof c !== 'object' || Array.isArray(c) || Object.keys(c).some(k => !['documented', 'date', 'form'].includes(k)) || typeof c.documented !== 'boolean') ctx.fail('consent {documented, date?, form?}', 400, 'INVALID_PAYLOAD');
          if (c.date !== undefined && c.date !== null && !parseIsoDate(c.date)) ctx.fail('consent.date als JJJJ-MM-TT', 400, 'INVALID_PAYLOAD');
          fields.consent = {documented: c.documented, ...(c.date ? {date: c.date} : {}), ...(c.form ? {form: txt(ctx, c.form, 'Aufklärungsbogen', 120)} : {})};
          continue;
        }
        const v = p.fields[key];
        if (key === 'route') { if (v !== undefined && v !== null && v !== '' && !INJECTION_ROUTES.includes(v)) ctx.fail(`route muss ${INJECTION_ROUTES.join(', ')} sein`, 400, 'INVALID_PAYLOAD'); fields.route = v || null; continue; }
        if (key === 'glucoseHint') { if (v !== undefined && v !== null && typeof v !== 'boolean') ctx.fail('glucoseHint muss true/false sein', 400, 'INVALID_PAYLOAD'); fields.glucoseHint = v === true; continue; }
        fields[key] = v === undefined || v === null || v === '' ? null : txt(ctx, String(v), key, key === 'note' ? 300 : 120);
      }
      let x = s.procedures.find(y => y.appointmentId === a.id && y.kind === p.kind);
      if (x) {
        // R13 Schleife 2 (RB1-19): Änderung nach der Freigabe – Feldnamen (keine Werte) für den Hinweis beim Arzt.
        if (x.status === 'freigegeben') {
          const changed = keys.filter(k => JSON.stringify(x.fields?.[k] ?? null) !== JSON.stringify(fields[k] ?? null));
          x.changedAfterApproval = {by: ctx.userId, at: ctx.at, fields: changed};
        }
        x.history.push({at: ctx.at, by: ctx.userId, action: 'geaendert', version: x.version, status: x.status});
        Object.assign(x, {fields, version: x.version + 1, status: 'entwurf', updatedAt: ctx.at, updatedBy: ctx.userId});
        delete x.approvedBy; delete x.approvedAt;
      } else {
        x = {id: ctx.id('protokoll'), appointmentId: a.id, patientId: a.patientId, kind: p.kind, status: 'entwurf', version: 1, fields, history: [{at: ctx.at, by: ctx.userId, action: 'entwurf'}], createdAt: ctx.at, createdBy: ctx.userId};
        s.procedures.push(x);
      }
      return {patientId: a.patientId, message: `Eingriffsprotokoll (${p.kind === 'eswt' ? 'ESWT' : 'Injektion'}) gespeichert; ärztliche Freigabe offen.`, extra: {procedureId: x.id, version: x.version}};
    }
    case 'approveProcedure': {
      doctor();
      ctx.only(p, ['procedureId'], 'approveProcedure');
      const x = ctx.find(s.procedures, p.procedureId, 'Eingriffsprotokoll');
      if (x.status === 'freigegeben') return {unchanged: true};
      const f = x.fields;
      const missing = [!f.site ? 'Stelle' : null, !f.side ? 'Seite' : null, f.consent?.documented !== true ? 'Aufklärung dokumentiert' : null,
        x.kind === 'injektion' && !f.preparation ? 'Präparat' : null, x.kind === 'injektion' && !f.route ? 'Zugang' : null, x.kind === 'eswt' && !f.impulses ? 'Impulse' : null].filter(Boolean);
      // R13 Schleife 2 (RA2-4): Die Meldung sagt, was gespeichert ist.
      if (missing.length) wrap(ctx, `Das Protokoll ist als Entwurf gespeichert (Fassung ${x.version}); für die Freigabe fehlt: ${missing.join(', ')}.`, 409, 'PROCEDURE_INCOMPLETE', {missing, saved: {id: x.id, version: x.version, status: x.status}});
      Object.assign(x, {status: 'freigegeben', approvedBy: ctx.userId, approvedAt: ctx.at});
      delete x.changedAfterApproval;
      x.history.push({at: ctx.at, by: ctx.userId, action: 'freigegeben', version: x.version});
      return {patientId: x.patientId, message: 'Eingriffsprotokoll ärztlich freigegeben.', extra: {procedureId: x.id}};
    }
    case 'recordAccident': {
      ctx.only(p, ['appointmentId', 'accident'], 'recordAccident');
      const a = ctx.find(s.appointments, p.appointmentId, 'Termin');
      if (a.status === 'cancelled') ctx.fail('Termin ist abgesagt', 409, 'APPOINTMENT_CANCELLED');
      const x = p.accident;
      const keys = ['date', 'time', 'place', 'kind', 'employer', 'uvCarrier', 'course', 'firstAid', 'healing'];
      if (!x || typeof x !== 'object' || Array.isArray(x) || Object.keys(x).some(k => !keys.includes(k))) ctx.fail(`accident nur mit ${keys.join(', ')}`, 400, 'INVALID_PAYLOAD');
      if (!parseIsoDate(x.date) || x.date > (a.date > s.settings.demoDate ? a.date : s.settings.demoDate)) ctx.fail('Unfalltag als JJJJ-MM-TT, nicht in der Zukunft', 400, 'INVALID_PAYLOAD');
      if (x.time !== undefined && x.time !== null && minutesOf(x.time) === null) ctx.fail('time als HH:MM', 400, 'INVALID_PAYLOAD');
      if (!ACCIDENT_KINDS.includes(x.kind)) ctx.fail(`kind muss ${ACCIDENT_KINDS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      if (x.healing !== undefined && x.healing !== null) { doctor(); if (!HEALING.includes(x.healing)) ctx.fail('healing muss allgemein oder besonders sein', 400, 'INVALID_PAYLOAD'); }
      const previous = a.accident ?? {};
      a.accident = {date: x.date, ...(x.time ? {time: x.time} : {}), place: txt(ctx, x.place, 'Unfallort', 120), kind: x.kind,
        ...(x.employer ? {employer: txt(ctx, x.employer, 'Arbeitgeber', 120)} : {}), ...(x.uvCarrier ? {uvCarrier: txt(ctx, x.uvCarrier, 'UV-Träger', 120)} : {}),
        course: txt(ctx, x.course, 'Hergang', 300), ...(x.firstAid ? {firstAid: txt(ctx, x.firstAid, 'Erstversorgung', 120)} : {}),
        ...((x.healing ?? previous.healing) ? {healing: x.healing ?? previous.healing} : {}), recordedBy: ctx.userId, recordedAt: ctx.at};
      return {patientId: a.patientId, message: 'Unfallangaben erfasst (D-Arzt-Verfahren, simuliert).', extra: {appointmentId: a.id}};
    }
    case 'draftAccidentReport': {
      doctor();
      ctx.only(p, ['appointmentId'], 'draftAccidentReport');
      const a = ctx.find(s.appointments, p.appointmentId, 'Termin');
      if (a.billingRoute?.routeType !== 'unfall') ctx.fail('D-Bericht nur beim Unfallweg (ärztlich festgelegt).', 409, 'ROUTE_NOT_ACCIDENT');
      if (!a.accident) ctx.fail('Unfallangaben fehlen.', 409, 'ACCIDENT_MISSING');
      const existing = s.accidentReports.find(r => r.appointmentId === a.id);
      if (existing?.status === 'freigegeben') ctx.fail('Der D-Bericht ist bereits freigegeben.', 409, 'INVALID_STATUS');
      const doc = s.documents.find(d => d.appointmentId === a.id);
      const basedOn = {documentVersion: doc?.status === 'approved' ? doc.version : null, diagnosesVersion: a.diagnosesVersion ?? 0, accidentAt: a.accident.recordedAt};
      const sections = accidentSections(s, a);
      if (existing) {
        existing.history.push({at: ctx.at, by: ctx.userId, action: 'neu_zusammengestellt', version: existing.version});
        Object.assign(existing, {sections, basedOn, version: existing.version + 1, updatedAt: ctx.at});
        return {patientId: a.patientId, message: 'D-Bericht-Entwurf neu zusammengestellt (simuliert, nicht übermittelt).', extra: {reportId: existing.id}};
      }
      const r = {id: ctx.id('dbericht'), appointmentId: a.id, patientId: a.patientId, status: 'entwurf', version: 1, sections, basedOn, simulated: true, flag: 'FLAG-CON-15', transmission: ACCIDENT_TRANSMISSION,
        notice: ACCIDENT_REPORT_NOTICE, dueBy: nextDay(a.accident.date > a.date ? a.accident.date : a.date), history: [{at: ctx.at, by: ctx.userId, action: 'entwurf'}], createdAt: ctx.at};
      s.accidentReports.push(r);
      return {patientId: a.patientId, message: 'D-Bericht-Entwurf erstellt (simuliert, nicht übermittelt).', extra: {reportId: r.id}};
    }
    case 'saveAccidentReport':
    case 'approveAccidentReport': {
      doctor();
      ctx.only(p, type === 'saveAccidentReport' ? ['reportId', 'sections', 'healing'] : ['reportId'], type);
      const r = ctx.find(s.accidentReports, p.reportId, 'D-Bericht');
      const ra = s.appointments.find(x => x.id === r.appointmentId);
      if (type === 'approveAccidentReport') {
        if (r.status === 'freigegeben') return {unchanged: true};
        for (const sec of r.sections) txt(ctx, sec.text, sec.title, 3000);
        // R13 Schleife 1 (RA1-8): Freigabe erst mit Diagnose und Heilverfahren. Schleife 2 (RA2-10): Heilverfahren nur als ärztliche Auswahl.
        const sec = key => String(r.sections.find(x => x.key === key)?.text ?? '').trim();
        const healing = ra?.accident?.healing ?? r.healing ?? null;
        const missing = [!sec('diagnosen') || sec('diagnosen') === MISSING ? 'Diagnosen' : null, !HEALING.includes(healing) ? 'Heilverfahren' : null].filter(Boolean);
        if (missing.length) wrap(ctx, `Der D-Bericht ist als Entwurf gespeichert (Fassung ${r.version}); für die Freigabe fehlt: ${missing.join(', ')}.`, 409, 'ACCIDENT_REPORT_INCOMPLETE', {missing, saved: {id: r.id, version: r.version, status: r.status}});
        r.sections = r.sections.map(x => (x.key === 'heilverfahren' ? {...x, text: healingText(healing)} : x));
        r.healing = healing;
        r.history.push({at: ctx.at, by: ctx.userId, action: 'freigegeben', version: r.version});
        Object.assign(r, {status: 'freigegeben', approvedBy: ctx.userId, approvedAt: ctx.at});
        return {patientId: r.patientId, message: 'D-Bericht ärztlich freigegeben – nicht übermittelt (FLAG-CON-15).', extra: {reportId: r.id}};
      }
      const keys = r.sections.map(x => x.key);
      if (p.healing !== undefined && p.healing !== null && !HEALING.includes(p.healing)) ctx.fail('healing muss allgemein oder besonders sein', 400, 'INVALID_PAYLOAD');
      if (p.sections === undefined && !p.healing) ctx.fail('sections oder healing angeben', 400, 'INVALID_PAYLOAD');
      if (p.sections !== undefined && (!Array.isArray(p.sections) || p.sections.length !== keys.length || p.sections.some(x => !x || typeof x !== 'object' || !keys.includes(x.key)) || new Set(p.sections.map(x => x.key)).size !== keys.length)) ctx.fail(`Alle Abschnitte erforderlich: ${keys.join(', ')}`, 400, 'INVALID_PAYLOAD');
      r.history.push({at: ctx.at, by: ctx.userId, action: 'geaendert', version: r.version, status: r.status});
      if (p.healing) { if (ra?.accident) ra.accident.healing = p.healing; r.healing = p.healing; }
      const healing = ra?.accident?.healing ?? r.healing ?? null;
      // Heilverfahren immer aus der Auswahl; Freitext in diesem Abschnitt wird nicht übernommen.
      r.sections = r.sections.map(sec => (sec.key === 'heilverfahren' ? {...sec, text: healingText(healing)}
        : p.sections ? {...sec, text: txt(ctx, p.sections.find(x => x.key === sec.key).text, sec.title, 3000), humanEdited: true} : sec));
      Object.assign(r, {version: r.version + 1, status: 'entwurf', updatedAt: ctx.at});
      delete r.approvedBy; delete r.approvedAt;
      return {patientId: r.patientId, message: 'D-Bericht ärztlich bearbeitet; Freigabe erforderlich.', extra: {reportId: r.id}};
    }
    case 'setLetterRecipient': {
      doctor();
      ctx.only(p, ['letterId', 'recipient'], 'setLetterRecipient');
      const l = ctx.find(s.letters ?? [], p.letterId, 'Brief');
      if (l.status === 'approved') ctx.fail('Freigegebener Brief: Empfänger nur nach neuer Fassung änderbar.', 409, 'LETTER_APPROVED');
      const x = p.recipient;
      if (x === null) { l.recipient = null; return {patientId: l.patientId, message: 'Empfänger des Arztbriefs entfernt.', extra: {letterId: l.id}}; }
      if (!x || typeof x !== 'object' || Array.isArray(x) || Object.keys(x).some(k => !['kind', 'name', 'place'].includes(k))) ctx.fail('recipient {kind, name, place?}', 400, 'INVALID_PAYLOAD');
      if (!RECIPIENT_KINDS.includes(x.kind)) ctx.fail(`kind muss ${RECIPIENT_KINDS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      l.recipient = {kind: x.kind, name: txt(ctx, x.name, 'Empfänger', 120), ...(x.place ? {place: txt(ctx, x.place, 'Ort', 80)} : {})};
      l.updatedAt = ctx.at;
      return {patientId: l.patientId, message: 'Empfänger des Arztbriefs gesetzt.', extra: {letterId: l.id}};
    }
    case 'closeDay': {
      ctx.only(p, ['date', 'deferrals'], 'closeDay');
      if (!parseIsoDate(p.date)) ctx.fail('Datum als JJJJ-MM-TT', 400, 'INVALID_DATE');
      if (p.date > s.settings.demoDate) ctx.fail('Ein künftiger Tag kann nicht abgeschlossen werden.', 409, 'DAY_NOT_READY');
      // R13 Schleife 2 (RB2-14): nur der Demotag – ein früherer Tag würde die Punkte von heute verschieben.
      if (p.date !== s.settings.demoDate) wrap(ctx, `Abgeschlossen wird nur der heutige Tag (${p.date.slice(8, 10)}.${p.date.slice(5, 7)}. ist nicht heute).`, 409, 'DAY_NOT_TODAY', {date: p.date, today: s.settings.demoDate});
      const role = ctx.user.role;
      const deferrals = p.deferrals ?? [];
      if (!Array.isArray(deferrals) || deferrals.length > 30) ctx.fail('deferrals: höchstens 30 Einträge', 400, 'INVALID_PAYLOAD');
      const checklist = dayCloseChecklist(s, {date: p.date});
      // R13 Schleife 1 (RA1-11, RM1-9): heute erst nach Sprechstundenende oder wenn keine Termine mehr kommen.
      if (!checklist.dayOver) wrap(ctx, `Die Sprechstunde läuft noch: ${checklist.upcoming === 1 ? '1 Termin kommt' : `${checklist.upcoming} Termine kommen`} noch${checklist.inHouse ? `, ${checklist.inHouse} im Haus` : ''}.`, 409, 'DAY_NOT_OVER', {upcoming: checklist.upcoming, inHouse: checklist.inHouse});
      const mine = dayCloseItemsOf(checklist, role);
      const given = new Map();
      for (const d of deferrals) {
        if (!d || typeof d !== 'object' || Array.isArray(d) || Object.keys(d).some(k => !['key', 'reason'].includes(k))) ctx.fail('Aufschub {key, reason}', 400, 'INVALID_PAYLOAD');
        if (!mine.some(i => i.key === d.key)) ctx.fail(`Punkt ${String(d.key)} gehört nicht zu Ihrer Rolle oder ist leer.`, 400, 'INVALID_PAYLOAD');
        if (NOT_DEFERRABLE.includes(d.key)) wrap(ctx, d.key === 'in_house' ? 'Personen im Haus lassen sich nicht verschieben – Besuch abschließen oder Status klären.' : 'Sichtungen lassen sich nicht verschieben – bitte entscheiden.', 409, 'NOT_DEFERRABLE', {key: d.key});
        given.set(d.key, txt(ctx, d.reason, 'Grund', 200));
      }
      // Wiederholter Abschluss derselben Rolle am selben Tag ohne neue Punkte: ohne Änderung (RB1-20).
      const previous = (s.dayCloses ?? []).filter(c => c.date === p.date && c.role === role).at(-1);
      if (previous && mine.every(i => previous.deferred.some(d => d.key === i.key)) && [...given.keys()].every(k => previous.deferred.some(d => d.key === k))) return {unchanged: true};
      const open = [...new Set(mine.filter(i => !given.has(i.key)).map(i => i.key))];
      if (open.length) wrap(ctx, `Noch offen: ${open.join(', ')}. Erledigen oder mit Grund auf morgen schieben.`, 409, 'DAY_NOT_READY', {open});
      const entry = {id: ctx.id('abschluss'), date: p.date, role, by: ctx.userId, at: ctx.at, origin: R13_ORIGIN,
        deferred: [...given.entries()].map(([key, reason]) => ({key, reason, count: mine.filter(i => i.key === key).reduce((n, i) => n + i.count, 0)}))};
      s.dayCloses.push(entry);
      const label = role === 'doctor' ? 'Arzt' : 'Schwester';
      return {message: `Tagesabschluss ${label} für ${p.date.slice(8, 10)}.${p.date.slice(5, 7)}.: ${entry.deferred.length ? `${entry.deferred.length === 1 ? '1 Punkt' : `${entry.deferred.length} Punkte`} auf morgen` : 'alles erledigt'}.`, extra: {dayCloseId: entry.id, date: p.date}};
    }
    case 'dismissFollowUpProposal': {
      doctor();
      ctx.only(p, ['appointmentId'], 'dismissFollowUpProposal');
      const a = ctx.find(s.appointments, p.appointmentId, 'Termin');
      if (a.followUpProposal?.status !== 'vorschlag') ctx.fail('Kein offener Folgetermin-Vorschlag.', 409, 'NO_PROPOSAL');
      Object.assign(a.followUpProposal, {status: 'verworfen', decidedBy: ctx.userId, decidedAt: ctx.at});
      return {patientId: a.patientId, message: 'Folgetermin-Vorschlag aus dem Diktat verworfen.', extra: {appointmentId: a.id}};
    }
    case 'deferTasks': {
      // Sammelaktion „Aufgaben auf morgen“: Frist auf den nächsten Praxistag (oder toDate). Ohne taskIds: alle offenen Aufgaben
      // der eigenen Rolle mit Frist heute (wie Punkt `tasks` im Tagesabschluss). Status, Zuständigkeit und Uhrzeit bleiben.
      ctx.only(p, ['taskIds', 'toDate', 'reason'], 'deferTasks');
      const today = s.settings.demoDate;
      const to = p.toDate ?? nextPracticeDay(today);
      if (!parseIsoDate(to)) ctx.fail('toDate als JJJJ-MM-TT', 400, 'INVALID_DATE');
      if (to <= today) ctx.fail('Das neue Fälligkeitsdatum muss nach dem Demotag liegen.', 400, 'INVALID_DATE');
      const reason = txt(ctx, p.reason, 'Grund', 200, {optional: true});
      let tasks;
      if (p.taskIds !== undefined) {
        if (!Array.isArray(p.taskIds) || !p.taskIds.length || p.taskIds.length > 50 || p.taskIds.some(x => typeof x !== 'string')) ctx.fail('taskIds: 1 bis 50 Kennungen', 400, 'INVALID_PAYLOAD');
        tasks = [...new Set(p.taskIds)].map(x => ctx.find(s.tasks, x, 'Aufgabe'));
        const blocked = tasks.find(t => !deferrableTask(t));
        if (blocked) ctx.fail(blocked.status === 'done' ? 'Die Aufgabe ist bereits erledigt.' : 'Sichtungen und Rückrufe werden nicht verschoben.', 409, 'TASK_NOT_DEFERRABLE');
        // R13 Schleife 2 (RM2-4): nur Fälliges (Frist heute oder früher; Voranamnesen künftiger Termine sind nicht fällig).
        const notDue = tasks.find(t => effectiveDueDate(s, t, today) > today);
        if (notDue) wrap(ctx, `„${notDue.title}“ ist erst am ${effectiveDueDate(s, notDue, today).slice(8, 10)}.${effectiveDueDate(s, notDue, today).slice(5, 7)}. fällig und wird nicht verschoben.`, 409, 'TASK_NOT_DUE', {taskId: notDue.id, dueDate: effectiveDueDate(s, notDue, today)});
      } else {
        const role = ctx.user.role;
        tasks = (s.tasks ?? []).filter(t => deferrableTask(t) && roleOfUser(s, t.assigneeId) === role && effectiveDueDate(s, t, today) <= today);
        if (!tasks.length) ctx.fail('Keine offenen Aufgaben mit Frist heute.', 409, 'NOTHING_TO_DEFER');
      }
      for (const t of tasks) {
        t.deferrals = [...(t.deferrals ?? []), {from: t.dueDate ?? today, to, by: ctx.userId, at: ctx.at, ...(reason ? {reason} : {})}];
        t.dueDate = to;
      }
      const patients = [...new Set(tasks.map(t => t.patientId).filter(Boolean))];
      return {...(patients.length === 1 ? {patientId: patients[0]} : {}), message: `${tasks.length === 1 ? '1 Aufgabe' : `${tasks.length} Aufgaben`} auf ${to.slice(8, 10)}.${to.slice(5, 7)}. verschoben.`,
        extra: {taskIds: tasks.map(t => t.id), toDate: to}};
    }
    case 'createSurgeryPlan': {
      doctor();
      ctx.only(p, ['patientId', 'appointmentId', 'procedure', 'side', 'urgency', 'setting', 'consent', 'preop', 'assigneeId', 'indication', 'window'], 'createSurgeryPlan');
      // R13 Schleife 2 (RA2-14): Indikation bzw. Diagnose und Wunschzeitraum (beides optional).
      const indication = txt(ctx, p.indication, 'Indikation', 120, {optional: true});
      if (p.window !== undefined && p.window !== null && (typeof p.window !== 'object' || Array.isArray(p.window) || Object.keys(p.window).some(k => !['from', 'to'].includes(k)) || !parseIsoDate(p.window.from) || !parseIsoDate(p.window.to) || p.window.from > p.window.to)) ctx.fail('window {from, to} als JJJJ-MM-TT, from ≤ to', 400, 'INVALID_PAYLOAD');
      const patient = ctx.find(s.patients, p.patientId, 'Fall');
      let appt = null;
      if (p.appointmentId !== undefined && p.appointmentId !== null) {
        appt = ctx.find(s.appointments, p.appointmentId, 'Termin');
        if (appt.patientId !== patient.id) ctx.fail('Termin gehört nicht zum Fall', 400, 'INVALID_PAYLOAD');
      }
      const procedure = planClean(txt(ctx, p.procedure, 'Eingriff', 80));
      if (!procedure) ctx.fail('Eingriff: 1 bis 80 Zeichen', 400, 'INVALID_PAYLOAD');
      // Keine Vorauswahl: Seite, Dringlichkeit, Ort und Aufklärung sind ausdrücklich zu wählen.
      for (const [key, values, label] of [['side', PLAN_SIDES, 'Seite'], ['urgency', PLAN_URGENCY, 'Dringlichkeit'], ['setting', PLAN_SETTING, 'Ort'], ['consent', PLAN_CONSENT, 'Aufklärung']])
        if (!values.includes(p[key])) ctx.fail(`${label} (${key}) muss ${values.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const preop = p.preop ?? [];
      if (!Array.isArray(preop) || preop.some(x => !PLAN_PREOP.includes(x))) ctx.fail(`preop: Liste aus ${PLAN_PREOP.join(', ')}`, 400, 'INVALID_PAYLOAD');
      const assignee = p.assigneeId !== undefined ? ctx.find(s.users, p.assigneeId, 'Verantwortliche Person') : (s.users ?? []).find(u => u.role === 'mfa');
      if (!assignee) ctx.fail('Keine Schwester im Praxisstand.', 409, 'NO_ASSIGNEE');
      const plan = {id: ctx.id('opplan'), patientId: patient.id, appointmentId: appt?.id ?? null, procedure, side: p.side, urgency: p.urgency, setting: p.setting, consent: p.consent,
        preop: PLAN_PREOP.filter(x => preop.includes(x)), ...(indication ? {indication} : {}), ...(p.window ? {window: {from: p.window.from, to: p.window.to}} : {}), status: 'vorgemerkt', assigneeId: assignee.id, createdBy: ctx.userId, createdAt: ctx.at, approvedBy: ctx.userId, approvedAt: ctx.at,
        simulated: true, notice: SURGERY_PLAN_NOTICE};
      // Teamaufgabe wie bisher; an einem abgeschlossenen oder abgesagten Besuch hängt sie nur an der Person (öffnet den Besuch nicht wieder).
      const linkAppt = appt && !['completed', 'cancelled'].includes(appt.status) ? appt.id : null;
      const task = {id: ctx.id('task'), patientId: patient.id, ...(linkAppt ? {appointmentId: linkAppt} : {}), title: surgeryPlanTitle(plan), assigneeId: assignee.id, status: 'open', dueTime: '', createdAt: ctx.at, surgeryPlanId: plan.id};
      s.tasks.push(task);
      plan.taskId = task.id;
      s.surgeryPlans.push(plan);
      return {patientId: patient.id, message: 'OP vorgemerkt (Teamaufgabe angelegt, keine Übermittlung).', extra: {surgeryPlanId: plan.id, taskId: task.id}};
    }
    case 'cancelSurgeryPlan': {
      doctor();
      ctx.only(p, ['surgeryPlanId', 'reason'], 'cancelSurgeryPlan');
      const plan = ctx.find(s.surgeryPlans, p.surgeryPlanId, 'OP-Vormerkung');
      if (plan.status === 'storniert') ctx.fail('Die OP-Vormerkung ist bereits storniert.', 409, 'INVALID_STATUS');
      Object.assign(plan, {status: 'storniert', cancelled: {by: ctx.userId, at: ctx.at, reason: txt(ctx, p.reason, 'Grund', 200)}});
      const task = (s.tasks ?? []).find(t => t.id === plan.taskId);
      if (task && task.status !== 'done') Object.assign(task, {status: 'done', closedBy: 'cancelSurgeryPlan', closedAt: ctx.at});
      return {patientId: plan.patientId, message: 'OP-Vormerkung storniert.', extra: {surgeryPlanId: plan.id}};
    }
    case 'setDemoClock': {
      // R13 Schleife 1 (Zeitbasis): stellbare Demo-Uhr; settings.clockOverride ist der dokumentierte Testschalter. Nur im Demo-Betrieb.
      ctx.only(p, ['clock', 'running'], 'setDemoClock');
      if (s.settings.simulation !== true) ctx.fail('Nur im Demo-Betrieb.', 409, 'INVALID_ACTION');
      if (p.clock !== null && minutesOf(p.clock) === null) ctx.fail('clock: HH:MM oder null', 400, 'INVALID_PAYLOAD');
      if (p.running !== undefined && typeof p.running !== 'boolean') ctx.fail('running muss true/false sein', 400, 'INVALID_PAYLOAD');
      if (p.clock === null) {
        if (!s.settings.clockOverride) return {unchanged: true};
        const was = nowClockLabel(s);
        delete s.settings.clockOverride; delete s.settings.clockRunningFrom;
        return {message: `Demo-Uhr aufgehoben (vorher ${was}; jetzt Uhrzeit des Rechners).`, extra: {clock: null, from: was}};
      }
      const running = p.running !== false;
      const before = nowClockLabel(s);
      s.settings.clockOverride = p.clock;
      if (running) s.settings.clockRunningFrom = new Date().toISOString(); else delete s.settings.clockRunningFrom;
      return {message: `Demo-Uhr von ${before} auf ${p.clock} gestellt (${running ? 'läuft weiter' : 'fest'}).`, extra: {clock: p.clock, running, from: before}};
    }
    case 'recordPhoneNote': {
      const note = recordPhoneNote(s, ctx, p);
      return {...(note.patientId ? {patientId: note.patientId} : {}), message: `Telefonnotiz erfasst (${note.topic}).`, extra: {phoneNoteId: note.id, ...(note.appointmentId ? {appointmentId: note.appointmentId} : {})}};
    }
    case 'acknowledgeAnswer': {
      // R13 Schleife 1 (RM1-4): Die fragende Rolle nimmt die Antwort zur Kenntnis; danach entfällt der Hinweis an Termin und in „Offen bei mir“.
      ctx.only(p, ['questionId'], 'acknowledgeAnswer');
      const q = ctx.find(s.questions, p.questionId, 'Rückfrage');
      if (q.status !== 'beantwortet') ctx.fail('Die Rückfrage ist noch nicht beantwortet.', 409, 'INVALID_STATUS');
      if (q.to === ctx.user.role) ctx.fail('Zur Kenntnis nimmt die fragende Rolle.', 403, 'FORBIDDEN');
      if (q.answer.acknowledged) return {unchanged: true};
      q.answer.acknowledged = {by: ctx.userId, at: ctx.at};
      return {patientId: q.patientId, message: 'Antwort auf Rückfrage zur Kenntnis genommen.', extra: {questionId: q.id, ...(q.appointmentId ? {appointmentId: q.appointmentId} : {})}};
    }
    case 'queryMailSender': {
      ctx.only(p, ['mailId'], 'queryMailSender');
      const mail = ctx.find(s.mail, p.mailId, 'Post');
      if (mail.query && (s.tasks ?? []).some(t => t.id === mail.query.taskId && t.status !== 'done')) return {unchanged: true};
      const assignee = (s.users ?? []).find(u => u.role === 'mfa');
      const task = {id: ctx.id('task'), title: `Beim Absender nachfragen: ${mail.title}`, assigneeId: assignee?.id ?? 'mfa-1', status: 'open', dueTime: '', createdAt: ctx.at, kind: 'befund', source: 'post', mailId: mail.id, ...(mail.patientId ? {patientId: mail.patientId} : {})};
      s.tasks.push(task);
      mail.query = {taskId: task.id, by: ctx.userId, at: ctx.at};
      return {message: 'Rückfrage beim Absender als Aufgabe angelegt.', extra: {mailId: mail.id, taskId: task.id}};
    }
    default: return ctx.fail('Unbekannte Aktion');
  }
}

// R13 Schleife 1 (RM1-1, RM1-3): Telefonnotiz mit Wortlaut, an Person und Termin (auch aus bookAppointment/updateAppointment {phoneNote}).
export function recordPhoneNote(s, ctx, p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) ctx.fail('Telefonnotiz fehlt', 400, 'INVALID_PAYLOAD');
  ctx.only(p, ['patientId', 'appointmentId', 'callerName', 'topic', 'text'], 'recordPhoneNote');
  if (!PHONE_NOTE_TOPICS.includes(p.topic)) ctx.fail(`topic muss ${PHONE_NOTE_TOPICS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
  const patient = p.patientId !== undefined && p.patientId !== null ? ctx.find(s.patients, p.patientId, 'Fall') : null;
  let appt = null;
  if (p.appointmentId !== undefined && p.appointmentId !== null) {
    appt = ctx.find(s.appointments, p.appointmentId, 'Termin');
    if (patient && appt.patientId !== patient.id) ctx.fail('Termin gehört nicht zum Fall', 400, 'INVALID_PAYLOAD');
  }
  const callerName = txt(ctx, p.callerName, 'Anrufername', 80, {optional: true});
  if (!patient && !appt && !callerName) ctx.fail('Person, Termin oder Anrufername angeben', 400, 'INVALID_PAYLOAD');
  if (!Array.isArray(s.phoneNotes)) s.phoneNotes = [];
  const note = {id: ctx.id('notiz'), patientId: patient?.id ?? appt?.patientId ?? null, appointmentId: appt?.id ?? null, ...(callerName ? {callerName} : {}), topic: p.topic, text: txt(ctx, p.text, 'Notiz', 500), by: ctx.userId, at: ctx.at};
  s.phoneNotes.push(note);
  return note;
}

// ---------------------------------------------------------------- Folgetermin-Vorschlag aus dem Diktat (AA-4)

const NUMBER_WORDS = {ein: 1, eine: 1, einer: 1, einem: 1, einen: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12};
const PROPOSAL_RE = /(wiedervorstellung|kontrolle|kontrolltermin|verlaufskontrolle|wiedervorstellen)[^.]*?\bin\s+(\d{1,2}|[a-zäöüß]+)\s+(tag|tagen|woche|wochen|monat|monaten)\b/i;
// Zeitraum aus einem Satz („Wiedervorstellung in drei Wochen“) oder null.
export function parseFollowUpInterval(text) {
  const m = PROPOSAL_RE.exec(String(text ?? ''));
  if (!m) return null;
  const raw = m[2].toLowerCase();
  const value = /^\d+$/.test(raw) ? Number(raw) : NUMBER_WORDS[raw];
  if (!value || value < 1 || value > 24) return null;
  const unit = /^tag/i.test(m[3]) ? 'tage' : /^woche/i.test(m[3]) ? 'wochen' : 'monate';
  return {value, unit};
}
export function proposalWindow(baseDate, interval, demoDate) {
  const days = interval.unit === 'tage' ? interval.value : interval.unit === 'wochen' ? interval.value * 7 : interval.value * 30;
  const pad = interval.unit === 'monate' ? 7 : 2;
  const add = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const base = baseDate > demoDate ? baseDate : demoDate;
  let from = add(base, days - pad);
  if (from < demoDate) from = demoDate;
  return {from, to: add(base, days + pad)};
}
const UNIT_WORD = {tage: ['Tag', 'Tagen'], wochen: ['Woche', 'Wochen'], monate: ['Monat', 'Monaten']};
const NUM_WORD = ['', 'einem', 'zwei', 'drei', 'vier', 'fünf', 'sechs', 'sieben', 'acht', 'neun', 'zehn', 'elf', 'zwölf'];
export const intervalText = i => `in ${NUM_WORD[i.value] ?? i.value} ${UNIT_WORD[i.unit][i.value === 1 ? 0 : 1]}`;
