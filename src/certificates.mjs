// Runde 13 (Paket S, B-05, B-06): AU-Bescheinigung und Überweisung bzw. Auftrag – Entwurf → ärztliche Freigabe → Demo-Ausgabe.
// KEINE echte Anbindung: kein eAU-Versand (FLAG-CON-05), keine eÜberweisung bzw. kein KIM (FLAG-CON-06), kein Musterdruck (FLAG-CON-19).
// Vorbelegt werden nur bestätigte Patienten-, Kontakt- und Diagnosedaten; medizinische Inhalte (Zeitraum, Ziel, Fragestellung) nie.
// Ohne node:-Importe (an den Browser ausgeliefert, z. B. für CERTIFICATE_LABELS und missingOfCertificate).
import {contactRoute} from './registration.mjs';
import {parseIsoDate} from './scheduling.mjs';

export const CERTIFICATE_ACTIONS = Object.freeze(['createCertificate', 'updateCertificate', 'approveCertificate', 'issueCertificate', 'cancelCertificate']);
export const CERTIFICATE_KINDS = Object.freeze(['au', 'ueberweisung', 'auftrag']);
export const CERTIFICATE_LABELS = Object.freeze({au: 'Arbeitsunfähigkeitsbescheinigung', ueberweisung: 'Überweisung', auftrag: 'Auftrag'});
export const CERTIFICATE_STATUS_LABELS = Object.freeze({entwurf: 'Entwurf', freigegeben: 'ärztlich freigegeben', ausgegeben_demo: 'ausgegeben (Demo, nichts übermittelt)', storniert: 'storniert'});
export const CERTIFICATE_DEMO_MARK = 'DEMO – KEINE GÜLTIGE BESCHEINIGUNG – NICHTS WURDE ÜBERMITTELT';
export const CERTIFICATE_TRANSMISSION = Object.freeze({au: 'keine Übermittlung (eAU: FLAG-CON-05)', ueberweisung: 'keine Übermittlung (FLAG-CON-06, FLAG-CON-19)', auftrag: 'keine Übermittlung (FLAG-CON-06, FLAG-CON-19)'});
const MAX_DIAG = 5;
const MAX_AU_DAYS = 366;
const lists = s => { if (!Array.isArray(s.certificates)) s.certificates = []; };

const emptyContent = kind => (kind === 'au'
  ? {from: null, to: null, kind: 'erst', diagnosisRefs: [], accident: false, note: null}
  : {target: null, question: null, diagnosisRefs: [], urgency: 'normal', note: null, teamTask: false});

function confirmedDiagnoses(s, appointment) {
  return (s.diagnoses ?? []).filter(d => d.appointmentId === appointment.id && d.confirmedBy).map(d => ({id: d.id, code: d.code ?? null, label: d.text ?? '', status: d.status ?? null, side: d.side ?? null}));
}
function prefillOf(s, ctx, appointment) {
  const patient = s.patients.find(p => p.id === appointment.patientId);
  const doctor = s.users.find(u => u.role === 'doctor');
  const route = contactRoute(patient, appointment);
  return {patient: {id: patient.id, name: patient.name, birthDate: patient.birthDate ?? null}, coverage: {routeType: route.routeType, payerName: route.payerName ?? null},
    contact: {appointmentId: appointment.id, date: appointment.date}, doctor: {id: doctor?.id ?? null, name: doctor?.name ?? null}, diagnoses: confirmedDiagnoses(s, appointment),
    accident: route.routeType === 'unfall' || Boolean(appointment.accident), prefilledAt: ctx.at};
}

function validateContent(ctx, kind, content) {
  if (!content || typeof content !== 'object' || Array.isArray(content)) ctx.fail('content muss ein Objekt sein', 400, 'INVALID_PAYLOAD');
  const keys = Object.keys(emptyContent(kind));
  if (Object.keys(content).some(k => !keys.includes(k))) ctx.fail(`content nur mit ${keys.join(', ')}`, 400, 'INVALID_PAYLOAD');
  const opt = (value, label, max) => (value === undefined || value === null || value === '' ? null : ctx.text(String(value), label, max));
  const refs = content.diagnosisRefs ?? [];
  if (!Array.isArray(refs) || refs.length > MAX_DIAG || refs.some(x => typeof x !== 'string' || x.length > 80)) ctx.fail(`diagnosisRefs: höchstens ${MAX_DIAG} Kennungen`, 400, 'INVALID_PAYLOAD');
  if (kind === 'au') {
    for (const key of ['from', 'to']) if (content[key] !== undefined && content[key] !== null && !parseIsoDate(content[key])) ctx.fail(`${key} muss JJJJ-MM-TT sein`, 400, 'INVALID_PAYLOAD');
    if (content.kind !== undefined && !['erst', 'folge'].includes(content.kind)) ctx.fail('kind muss erst oder folge sein', 400, 'INVALID_PAYLOAD');
    if (content.accident !== undefined && typeof content.accident !== 'boolean') ctx.fail('accident muss true/false sein', 400, 'INVALID_PAYLOAD');
    return {from: content.from ?? null, to: content.to ?? null, kind: content.kind ?? 'erst', diagnosisRefs: [...new Set(refs)], accident: content.accident === true, note: opt(content.note, 'note', 200)};
  }
  if (content.urgency !== undefined && !['normal', 'dringlich'].includes(content.urgency)) ctx.fail('urgency muss normal oder dringlich sein', 400, 'INVALID_PAYLOAD');
  if (content.teamTask !== undefined && typeof content.teamTask !== 'boolean') ctx.fail('teamTask muss true/false sein', 400, 'INVALID_PAYLOAD');
  return {target: opt(content.target, 'target', 120), question: opt(content.question, 'question', 300), diagnosisRefs: [...new Set(refs)], urgency: content.urgency ?? 'normal',
    note: opt(content.note, 'note', 200), teamTask: content.teamTask === true};
}

// R13 Schleife 2 (RA2-4): Ein Entwurf ohne jeden Inhalt ist kein offener Punkt; ein zweites Öffnen legt keinen weiteren an.
export function isEmptyCertificate(c) {
  if (!c || c.status !== 'entwurf') return false;
  const x = c.content ?? {};
  const refs = Array.isArray(x.diagnosisRefs) ? x.diagnosisRefs : [];
  if (c.kind === 'au') return !x.from && !x.to && !refs.length && !x.note && (x.kind ?? 'erst') === 'erst';
  return !x.target && !x.question && !refs.length && !x.note && !x.teamTask && (x.urgency ?? 'normal') === 'normal';
}
// Vorhandener Entwurf derselben Art am selben Termin (neuester) oder null – den öffnet die Oberfläche statt neu anzulegen.
export function existingCertificateDraft(state, appointmentId, kind) {
  return (state?.certificates ?? []).filter(c => c.appointmentId === appointmentId && c.kind === kind && c.status === 'entwurf')
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))[0] ?? null;
}
// Speicherstand für die Meldung einer abgelehnten Freigabe (RA2-4): was liegt gespeichert vor.
export const savedDraftOf = x => ({id: x.id, version: x.version, status: x.status});
export const incompleteMessage = (x, missing, sep = '; ') => `Der Entwurf ist gespeichert (Fassung ${x.version}); für die Freigabe fehlt: ${missing.join(sep)}.`;

// Fehlende Pflichtangaben für die Freigabe. Nichts wird ergänzt.
export function missingOfCertificate(c) {
  const missing = [];
  const x = c.content;
  if (c.kind === 'au') {
    if (!x.from) missing.push('Beginn (from)');
    if (!x.to) missing.push('Ende (to)');
    if (x.from && x.to) {
      if (x.from > x.to) missing.push('Beginn liegt nach dem Ende');
      else if ((parseIsoDate(x.to).time - parseIsoDate(x.from).time) / 86400000 > MAX_AU_DAYS) missing.push(`Zeitraum höchstens ${MAX_AU_DAYS} Tage`);
    }
    if (!x.diagnosisRefs.length) missing.push('mindestens eine bestätigte Diagnose');
  } else {
    if (!x.target) missing.push('Ziel (Fachgebiet bzw. Leistung)');
    if (!x.question) missing.push('Fragestellung');
  }
  const known = new Set((c.prefill?.diagnoses ?? []).map(d => d.id));
  if (x.diagnosisRefs.some(id => !known.has(id))) missing.push('Diagnose muss eine bestätigte Diagnose des Kontakts sein');
  return missing;
}

export function applyCertificateAction(s, ctx, type, p = {}) {
  lists(s);
  ctx.requireDoctor(ctx.user);
  const label = c => CERTIFICATE_LABELS[c.kind];
  switch (type) {
    case 'createCertificate': {
      ctx.only(p, ['appointmentId', 'kind'], 'createCertificate');
      if (!CERTIFICATE_KINDS.includes(p.kind)) ctx.fail(`kind muss ${CERTIFICATE_KINDS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const a = ctx.find(s.appointments, p.appointmentId, 'Termin');
      if (a.status === 'cancelled') ctx.fail('Termin ist abgesagt', 409, 'APPOINTMENT_CANCELLED');
      // RA2-4: vorhandenen Entwurf wieder öffnen statt einen weiteren anzulegen (Oberfläche: existingCertificateDraft).
      if (existingCertificateDraft(s, a.id, p.kind)) return {unchanged: true};
      const prefill = prefillOf(s, ctx, a);
      // Vorschlag (nie still übernommen): Kontakttag als Beginn der AU, die einzige bestätigte Diagnose.
      prefill.suggestion = {...(p.kind === 'au' ? {from: a.date} : {}), diagnosisRefs: prefill.diagnoses.length === 1 ? [prefill.diagnoses[0].id] : []};
      const c = {id: ctx.id('cert'), kind: p.kind, patientId: a.patientId, appointmentId: a.id, status: 'entwurf', version: 1, prefill,
        content: {...emptyContent(p.kind), ...(p.kind === 'au' ? {accident: prefill.accident} : {})}, demo: true, simulated: true, demoMark: CERTIFICATE_DEMO_MARK,
        transmission: CERTIFICATE_TRANSMISSION[p.kind], history: [{at: ctx.at, by: ctx.userId, action: 'entwurf'}], createdAt: ctx.at};
      s.certificates.push(c);
      return {patientId: a.patientId, message: `${label(c)}: Entwurf angelegt (Demo, nichts wird übermittelt).`, extra: {certificateId: c.id}};
    }
    case 'updateCertificate': {
      ctx.only(p, ['certificateId', 'content', 'expectedVersion'], 'updateCertificate');
      const c = ctx.find(s.certificates, p.certificateId, 'Bescheinigung');
      if (c.status !== 'entwurf') ctx.fail('Nur Entwürfe sind änderbar. Eine freigegebene Bescheinigung wird storniert und neu angelegt.', 409, 'CERTIFICATE_LOCKED');
      if (p.expectedVersion !== undefined && p.expectedVersion !== c.version) ctx.fail('Die Bescheinigung wurde inzwischen geändert.', 409, 'VERSION_CONFLICT');
      c.content = validateContent(ctx, c.kind, p.content);
      c.version++;
      c.history.push({at: ctx.at, by: ctx.userId, action: 'geaendert', version: c.version});
      return {patientId: c.patientId, message: `${label(c)}: Entwurf geändert.`, extra: {certificateId: c.id, version: c.version}};
    }
    case 'approveCertificate': {
      ctx.only(p, ['certificateId', 'expectedVersion'], 'approveCertificate');
      const c = ctx.find(s.certificates, p.certificateId, 'Bescheinigung');
      if (c.status !== 'entwurf') ctx.fail('Nur ein Entwurf kann freigegeben werden.', 409, 'CERTIFICATE_LOCKED');
      if (p.expectedVersion !== undefined && p.expectedVersion !== c.version) ctx.fail('Die Bescheinigung wurde inzwischen geändert.', 409, 'VERSION_CONFLICT');
      c.prefill = {...c.prefill, diagnoses: confirmedDiagnoses(s, s.appointments.find(a => a.id === c.appointmentId))};
      const missing = missingOfCertificate(c);
      if (missing.length) { try { ctx.fail(incompleteMessage(c, missing), 409, 'CERTIFICATE_INCOMPLETE'); } catch (error) { error.details = {missing, saved: savedDraftOf(c)}; throw error; } }
      Object.assign(c, {status: 'freigegeben', approvedBy: ctx.userId, approvedAt: ctx.at});
      c.history.push({at: ctx.at, by: ctx.userId, action: 'freigegeben', version: c.version});
      return {patientId: c.patientId, message: `${label(c)} ärztlich freigegeben (Demo).`, extra: {certificateId: c.id}};
    }
    case 'issueCertificate': {
      ctx.only(p, ['certificateId'], 'issueCertificate');
      const c = ctx.find(s.certificates, p.certificateId, 'Bescheinigung');
      if (c.status === 'ausgegeben_demo') return {unchanged: true, extra: {certificateId: c.id, repeated: true}};
      if (c.status !== 'freigegeben') ctx.fail('Ausgabe erst nach der ärztlichen Freigabe.', 409, 'NOT_APPROVED');
      Object.assign(c, {status: 'ausgegeben_demo', issuedAt: ctx.at, issuedBy: ctx.userId});
      c.history.push({at: ctx.at, by: ctx.userId, action: 'ausgegeben_demo', version: c.version});
      let taskId = null;
      if (c.kind !== 'au' && c.content.teamTask) {
        const task = {id: ctx.id('task'), patientId: c.patientId, appointmentId: c.appointmentId, title: `Termin extern vereinbaren lassen: ${c.content.target}`, assigneeId: 'mfa-1', status: 'open', dueTime: '', createdAt: ctx.at, kind: 'ueberweisung', source: 'bescheinigung', certificateId: c.id};
        s.tasks.push(task);
        taskId = task.id;
        ctx.reopenCompletedVisit?.(s, c.appointmentId, ctx.userId, ctx.at, 'task');
      }
      return {patientId: c.patientId, message: `${label(c)}: als Demo ausgegeben – nichts wurde übermittelt.${taskId ? ' Aufgabe für die Schwester angelegt.' : ''}`, extra: {certificateId: c.id, ...(taskId ? {taskId} : {})}};
    }
    case 'cancelCertificate': {
      ctx.only(p, ['certificateId', 'reason'], 'cancelCertificate');
      const c = ctx.find(s.certificates, p.certificateId, 'Bescheinigung');
      if (c.status === 'storniert') return {unchanged: true, extra: {certificateId: c.id, repeated: true}};
      // RA2-4: ein leerer Entwurf wird ohne Grund verworfen.
      const empty = isEmptyCertificate(c);
      const reason = empty && (p.reason === undefined || p.reason === null || p.reason === '') ? null : ctx.text(p.reason, 'Grund', 200);
      c.history.push({at: ctx.at, by: ctx.userId, action: empty ? 'verworfen' : 'storniert', from: c.status, ...(reason ? {reason} : {})});
      c.status = 'storniert';
      if (empty) { c.discarded = true; return {patientId: c.patientId, message: `${label(c)}: leerer Entwurf verworfen.`, extra: {certificateId: c.id}}; }
      // R13 Schleife 1 (RB1-13): Die Teamaufgabe „Termin extern vereinbaren lassen“ entfällt mit dem Storno.
      let closed = 0;
      for (const t of s.tasks ?? []) if (t.certificateId === c.id && t.status !== 'done') { Object.assign(t, {status: 'done', closedBy: 'cancelCertificate', closedAt: ctx.at, closedNote: `${label(c)} storniert – nicht mehr vereinbaren`}); closed++; }
      return {patientId: c.patientId, message: `${label(c)} storniert.${closed ? ' Teamaufgabe geschlossen.' : ''}`, extra: {certificateId: c.id}};
    }
    default: return ctx.fail('Unbekannte Aktion');
  }
}
