// Verordnungen und Dokumentenausgabe (Vertrag: docs/API.md, „Anmeldung per Karte, Versicherung, Verordnung, Ausgabe“).
// Server-Modul, delegiert aus applyAction.
//
// Anbindungsstatus: KEINE echte Anbindung. Keine qualifizierte elektronische Signatur, kein E-Rezept-Fachdienst, keine
// zertifizierte Formularbedruckung. Jede Verordnung ist eine nicht einlösbare Demo; es gibt keinen Rezeptcode.
// Arzneimittel, Heilmittel und Hilfsmittel sind getrennte Vorgänge mit eigenen Pflichtangaben. Ablauf:
// Entwurf → ärztliche Prüfung (Freigabe) → Signatur (nur simuliert) → Ausgabe (nur Demo) → nachweisbarer Status.
// Medizinische Inhalte (Mittel, Dosierung, Menge, Heilmittel, Hilfsmittel) werden nie vorbelegt oder erfunden; vorbelegt
// werden nur bestätigte Patienten-, Kontakt- und Diagnosedaten. Ein erneuter Ausdruck erzeugt keine neue Verordnung.
import {contactRoute} from './registration.mjs';

export const PRESCRIPTION_ACTIONS = Object.freeze(['createPrescription', 'updatePrescription', 'approvePrescription', 'signPrescription', 'issuePrescription', 'cancelPrescription', 'logOutput']);
export const PRESCRIPTION_KINDS = Object.freeze(['arzneimittel', 'heilmittel', 'hilfsmittel']);
export const KIND_LABELS = Object.freeze({arzneimittel: 'Arzneimittelverordnung', heilmittel: 'Heilmittelverordnung', hilfsmittel: 'Hilfsmittelverordnung'});
export const STATUS_LABELS = Object.freeze({entwurf: 'Entwurf', freigegeben: 'ärztlich freigegeben', signiert_simuliert: 'Signatur simuliert (keine QES)', ausgegeben_demo: 'ausgegeben (Demo, nicht einlösbar)', storniert: 'storniert'});
export const DEMO_MARK = 'DEMO – KEINE GÜLTIGE VERORDNUNG – NICHT EINLÖSBAR';
// Ausgabeweg je Verordnungsart und Abrechnungsweg: nur Beschreibung des realen Verfahrens (siehe docs/INTEGRATION.md),
// im Prototyp immer Demo-Ausgabe.
export function outputPathOf(kind, routeType, {kvnrAvailable = null} = {}) {
  if (kind === 'arzneimittel') {
    if (routeType === 'GKV') return {real: 'E-Rezept über die Telematikinfrastruktur (Pflicht für verschreibungspflichtige Arzneimittel in der GKV seit 01.01.2024); Muster 16 u. a. bei Störung, Hausbesuch, Heimvisite, im Ausland Versicherten oder unbekannter Versichertennummer im Ersatzverfahren', demo: 'Demo-Ausdruck ohne Rezeptcode'};
    return {real: kvnrAvailable === true ? 'E-Rezept möglich, wenn der Versicherer es anbietet (KVNR vorhanden); sonst Privatrezept' : 'Privatrezept (E-Rezept nur mit KVNR und Angebot des Versicherers)', demo: 'Demo-Ausdruck ohne Rezeptcode'};
  }
  if (kind === 'heilmittel') return {real: routeType === 'GKV' ? 'Heilmittelverordnung Muster 13 (Blankoformularbedruckung nur mit KBV-zertifiziertem PVS); elektronisch laut gematik-Roadmap erst ab 1. Halbjahr 2028 geplant' : 'private Verordnung', demo: 'Demo-Ausdruck, kein Vordruck'};
  return {real: routeType === 'GKV' ? 'Hilfsmittelverordnung auf Muster 16 (kein Blankoformular; Seh- und Hörhilfen gesondert); elektronischer Termin nicht belegt' : 'private Verordnung', demo: 'Demo-Ausdruck, kein Vordruck'};
}
// Ausgebbare Dokumentarten (Vorschau, Druckdialog, PDF über den Druckdialog des Browsers).
export const OUTPUT_DOC_TYPES = Object.freeze(['arztbrief', 'terminbestaetigung', 'nachsorge', 'verordnung', 'dokumentation', 'bescheinigung', 'd_bericht']);
export const OUTPUT_CHANNELS = Object.freeze(['vorschau', 'druckdialog', 'pdf']);
// „Druckdialog geöffnet“ ist kein „gedruckt“: Der Browser meldet keinen Druckerfolg.
export const OUTPUT_OUTCOMES = Object.freeze(['vorschau_angezeigt', 'druckdialog_geoeffnet', 'druckdialog_geschlossen_ergebnis_unbekannt', 'pdf_ueber_druckdialog', 'abgebrochen', 'fehler']);
const MAX_ITEMS = 5;
const lists = s => { for (const key of ['prescriptions', 'outputs']) if (!Array.isArray(s[key])) s[key] = []; };

// Pflichtangaben je Art (Demo-Auswahl; die verbindlichen Formularinhalte regeln die Vordrucke, siehe docs/INTEGRATION.md).
const FIELDS = {
  // Stärke gehört zur Bezeichnung (§ 2 Abs. 1 Nr. 4 AMVV, laut fachärztlichem KI-Review MD5-18); Dosierung darf „gemäß Medikationsplan/schriftlicher Anweisung“ lauten.
  arzneimittel: {item: ['name', 'strength', 'form', 'quantity', 'dosage'], itemRequired: ['name', 'strength', 'quantity', 'dosage'], top: [], topRequired: []},
  heilmittel: {item: ['remedy', 'units', 'frequency'], itemRequired: ['remedy', 'units'], top: ['diagnosisRef', 'diagnosisGroup', 'leadingSymptoms', 'therapyGoal', 'urgent'], topRequired: ['diagnosisRef', 'leadingSymptoms']},
  hilfsmittel: {item: ['product', 'quantity', 'aidNumber'], itemRequired: ['product', 'quantity'], top: ['diagnosisRef', 'justification'], topRequired: ['diagnosisRef', 'justification']}
};
const MAX_TEXT = 200;

function confirmedDiagnoses(s, appointment) {
  // Gespeicherte Diagnosen sind ärztlich bestätigt (setDiagnoses, Arztrolle); Status (z. B. Verdacht) bleibt erkennbar.
  return (s.diagnoses ?? []).filter(d => d.appointmentId === appointment.id && d.confirmedBy).map(d => ({id: d.id, code: d.code ?? null, label: d.text ?? '', status: d.status ?? null, side: d.side ?? null}));
}
function prefillOf(s, ctx, appointment) {
  const patient = s.patients.find(p => p.id === appointment.patientId);
  const doctor = s.users.find(u => u.role === 'doctor');
  const route = contactRoute(patient, appointment);
  return {patient: {id: patient.id, name: patient.name, birthDate: patient.birthDate ?? null, address: patient.address ?? null},
    coverage: {routeType: route.routeType, payerName: route.payerName ?? null, coverageType: route.coverageType ?? null, frozen: route.frozen,
      kvnrAvailable: (patient.coverages ?? []).find(c => c.id === route.coverageId)?.kvnrAvailable ?? null},
    contact: {appointmentId: appointment.id, date: appointment.date}, doctor: {id: doctor?.id ?? null, name: doctor?.name ?? null}, diagnoses: confirmedDiagnoses(s, appointment), prefilledAt: ctx.at};
}

function validateContent(ctx, kind, content) {
  const def = FIELDS[kind];
  if (!content || typeof content !== 'object' || Array.isArray(content)) ctx.fail('content muss ein Objekt sein', 400, 'INVALID_PAYLOAD');
  const allowedTop = ['items', ...def.top, 'note'];
  if (Object.keys(content).some(k => !allowedTop.includes(k))) ctx.fail(`content nur mit ${allowedTop.join(', ')}`, 400, 'INVALID_PAYLOAD');
  const items = content.items ?? [];
  if (!Array.isArray(items) || items.length > MAX_ITEMS) ctx.fail(`items: höchstens ${MAX_ITEMS}`, 400, 'INVALID_PAYLOAD');
  const out = {items: items.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).some(k => !def.item.includes(k))) ctx.fail(`Position nur mit ${def.item.join(', ')}`, 400, 'INVALID_PAYLOAD');
    return Object.fromEntries(def.item.map(k => [k, item[k] === undefined || item[k] === null || item[k] === '' ? null : ctx.text(String(item[k]), k, MAX_TEXT)]));
  })};
  for (const key of def.top) {
    const value = content[key];
    if (key === 'urgent') { if (value !== undefined && typeof value !== 'boolean') ctx.fail('urgent muss true/false sein', 400, 'INVALID_PAYLOAD'); out.urgent = value === true; continue; }
    out[key] = value === undefined || value === null || value === '' ? null : ctx.text(String(value), key, MAX_TEXT);
  }
  out.note = content.note === undefined || content.note === null || content.note === '' ? null : ctx.text(String(content.note), 'note', MAX_TEXT);
  return out;
}
// Fehlende Pflichtangaben (für die Freigabe). Nichts wird ergänzt oder geraten.
export function missingOfPrescription(prescription, s = null) {
  const def = FIELDS[prescription.kind];
  const missing = [];
  if (!prescription.content.items.length) missing.push('mindestens eine Position');
  prescription.content.items.forEach((item, i) => { for (const k of def.itemRequired) if (!item[k]) missing.push(`Position ${i + 1}: ${k}`); });
  for (const k of def.topRequired) if (!prescription.content[k]) missing.push(k);
  if (prescription.content.diagnosisRef && s && !prescription.prefill.diagnoses.some(d => d.id === prescription.content.diagnosisRef)) missing.push('diagnosisRef muss eine bestätigte Diagnose des Kontakts sein');
  if (prescription.prefill.coverage.routeType === 'unbekannt') missing.push('Abrechnungsweg des Kontakts ungeklärt');
  return missing;
}

function prescriptionOf(s, ctx, id) {
  const prescription = ctx.find(s.prescriptions, id, 'Verordnung');
  return prescription;
}
const versionOf = (s, docType, refId) => {
  if (docType === 'verordnung') return s.prescriptions.find(x => x.id === refId)?.version ?? null;
  if (docType === 'bescheinigung') return (s.certificates ?? []).find(x => x.id === refId)?.version ?? null;
  if (docType === 'd_bericht') return (s.accidentReports ?? []).find(x => x.id === refId)?.version ?? null;
  if (docType === 'arztbrief') return (s.letters ?? []).find(x => x.id === refId)?.version ?? null;
  if (docType === 'dokumentation' || docType === 'nachsorge') return (s.documents ?? []).find(x => x.id === refId)?.version ?? null;
  // Terminbestätigung: Version aus den gedruckten Termindaten (MFA-Review R8), damit eine Verschiebung den Druck einer alten Vorschau verhindert.
  if (docType === 'terminbestaetigung') { const a = s.appointments.find(x => x.id === refId); return a ? `${a.date}|${a.start}|${a.type}|${a.roomId ?? ''}|${a.status}` : null; }
  return null;
};
export const outputVersionOf = versionOf;
const ownerOf = (s, docType, refId) => {
  if (docType === 'verordnung') return s.prescriptions.find(x => x.id === refId)?.patientId ?? null;
  if (docType === 'bescheinigung') return (s.certificates ?? []).find(x => x.id === refId)?.patientId ?? null;
  if (docType === 'd_bericht') return (s.accidentReports ?? []).find(x => x.id === refId)?.patientId ?? null;
  if (docType === 'arztbrief') return (s.letters ?? []).find(x => x.id === refId)?.patientId ?? null;
  if (docType === 'dokumentation' || docType === 'nachsorge') return (s.documents ?? []).find(x => x.id === refId)?.patientId ?? null;
  if (docType === 'terminbestaetigung') return s.appointments.find(x => x.id === refId)?.patientId ?? null;
  return null;
};
// Nur ärztlich freigegebene bzw. bestätigte Inhalte werden ausgegeben.
const releasable = (s, docType, refId) => {
  // Nur signierte (simuliert) bzw. ausgegebene Verordnungen sind druckbar, nie eine nur freigegebene (MFA-Review R9).
  if (docType === 'verordnung') return ['signiert_simuliert', 'ausgegeben_demo'].includes(s.prescriptions.find(x => x.id === refId)?.status);
  if (docType === 'arztbrief') return (s.letters ?? []).find(x => x.id === refId)?.status === 'approved';
  // Runde 13: Bescheinigung nur als Demo-Ausgabe, D-Bericht nur freigegeben (beides simuliert, nichts übermittelt).
  if (docType === 'bescheinigung') return (s.certificates ?? []).find(x => x.id === refId)?.status === 'ausgegeben_demo';
  if (docType === 'd_bericht') return (s.accidentReports ?? []).find(x => x.id === refId)?.status === 'freigegeben';
  if (docType === 'dokumentation' || docType === 'nachsorge') return (s.documents ?? []).find(x => x.id === refId)?.status === 'approved';
  if (docType === 'terminbestaetigung') return s.appointments.find(x => x.id === refId)?.status === 'booked';
  return false;
};

export function applyPrescriptionAction(s, ctx, type, p = {}) {
  lists(s);
  switch (type) {
    case 'createPrescription': {
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['appointmentId', 'kind'], 'createPrescription');
      if (!PRESCRIPTION_KINDS.includes(p.kind)) ctx.fail(`kind muss ${PRESCRIPTION_KINDS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const a = ctx.find(s.appointments, p.appointmentId, 'Termin');
      if (a.status === 'cancelled') ctx.fail('Termin ist abgesagt', 409, 'APPOINTMENT_CANCELLED');
      const prescription = {id: ctx.id('vo'), kind: p.kind, patientId: a.patientId, appointmentId: a.id, status: 'entwurf', version: 1, prefill: prefillOf(s, ctx, a),
        content: {items: [], ...Object.fromEntries(FIELDS[p.kind].top.map(k => [k, k === 'urgent' ? false : null])), note: null}, history: [{at: ctx.at, by: ctx.userId, action: 'entwurf'}], createdAt: ctx.at, demo: true};
      s.prescriptions.push(prescription);
      return {patientId: a.patientId, message: `${KIND_LABELS[p.kind]}: Entwurf angelegt (Demo, nicht einlösbar).`, extra: {prescriptionId: prescription.id}};
    }
    case 'updatePrescription': {
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['prescriptionId', 'content', 'expectedVersion'], 'updatePrescription');
      const x = prescriptionOf(s, ctx, p.prescriptionId);
      if (x.status !== 'entwurf') ctx.fail('Nur Entwürfe sind änderbar. Eine freigegebene Verordnung wird storniert und neu angelegt.', 409, 'PRESCRIPTION_LOCKED');
      if (p.expectedVersion !== undefined && p.expectedVersion !== x.version) ctx.fail('Die Verordnung wurde inzwischen geändert.', 409, 'VERSION_CONFLICT');
      x.content = validateContent(ctx, x.kind, p.content);
      x.version++;
      x.history.push({at: ctx.at, by: ctx.userId, action: 'geaendert', version: x.version});
      return {patientId: x.patientId, message: `${KIND_LABELS[x.kind]}: Entwurf geändert.`, extra: {prescriptionId: x.id, version: x.version}};
    }
    case 'approvePrescription': {
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['prescriptionId', 'expectedVersion'], 'approvePrescription');
      const x = prescriptionOf(s, ctx, p.prescriptionId);
      if (x.status !== 'entwurf') ctx.fail('Nur ein Entwurf kann freigegeben werden.', 409, 'PRESCRIPTION_LOCKED');
      if (p.expectedVersion !== undefined && p.expectedVersion !== x.version) ctx.fail('Die Verordnung wurde inzwischen geändert.', 409, 'VERSION_CONFLICT');
      x.prefill = {...x.prefill, diagnoses: confirmedDiagnoses(s, s.appointments.find(a => a.id === x.appointmentId))};
      const missing = missingOfPrescription(x, s);
      // R13 Schleife 2 (RA2-4): die Meldung sagt, was gespeichert ist.
      if (missing.length) { try { ctx.fail(`Der Entwurf ist gespeichert (Fassung ${x.version}); für die Freigabe fehlt: ${missing.join('; ')}.`, 409, 'PRESCRIPTION_INCOMPLETE'); } catch (error) { error.details = {missing, saved: {id: x.id, version: x.version, status: x.status}}; throw error; } }
      x.status = 'freigegeben';
      x.approvedBy = ctx.userId; x.approvedAt = ctx.at;
      x.history.push({at: ctx.at, by: ctx.userId, action: 'freigegeben', version: x.version});
      return {patientId: x.patientId, message: `${KIND_LABELS[x.kind]} ärztlich freigegeben (Demo).`, extra: {prescriptionId: x.id}};
    }
    case 'signPrescription': {
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['prescriptionId'], 'signPrescription');
      const x = prescriptionOf(s, ctx, p.prescriptionId);
      if (x.status !== 'freigegeben') ctx.fail('Signieren erst nach der ärztlichen Freigabe.', 409, 'NOT_APPROVED');
      x.status = 'signiert_simuliert';
      x.signature = {at: ctx.at, by: ctx.userId, kind: 'simuliert', note: 'Keine qualifizierte elektronische Signatur; kein Heilberufsausweis angebunden.'};
      x.history.push({at: ctx.at, by: ctx.userId, action: 'signiert_simuliert', version: x.version});
      return {patientId: x.patientId, message: `${KIND_LABELS[x.kind]}: Signatur simuliert (keine QES).`, extra: {prescriptionId: x.id}};
    }
    case 'issuePrescription': {
      // Erstausgabe als Demo. Wiederholung ist ein erneuter Ausdruck über logOutput, nie eine neue Verordnung.
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['prescriptionId'], 'issuePrescription');
      const x = prescriptionOf(s, ctx, p.prescriptionId);
      if (x.status === 'ausgegeben_demo') return {unchanged: true, extra: {prescriptionId: x.id, repeated: true}};
      if (x.status !== 'signiert_simuliert') ctx.fail('Ausgabe erst nach Freigabe und (simulierter) Signatur.', 409, 'NOT_SIGNED');
      x.status = 'ausgegeben_demo';
      x.issuedAt = ctx.at; x.issuedBy = ctx.userId;
      x.history.push({at: ctx.at, by: ctx.userId, action: 'ausgegeben_demo', version: x.version});
      return {patientId: x.patientId, message: `${KIND_LABELS[x.kind]}: als Demo ausgegeben (nicht einlösbar, keine Übertragung).`, extra: {prescriptionId: x.id}};
    }
    case 'cancelPrescription': {
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['prescriptionId', 'reason'], 'cancelPrescription');
      const x = prescriptionOf(s, ctx, p.prescriptionId);
      if (x.status === 'storniert') return {unchanged: true, extra: {prescriptionId: x.id, repeated: true}};
      const reason = ctx.text(p.reason, 'Grund', 200);
      x.history.push({at: ctx.at, by: ctx.userId, action: 'storniert', from: x.status, reason});
      x.status = 'storniert';
      return {patientId: x.patientId, message: `${KIND_LABELS[x.kind]} storniert.`, extra: {prescriptionId: x.id}};
    }
    case 'logOutput': {
      // Ausgabeprotokoll mit Patienten-, Versions- und Freigabeprüfung. Ändert nie den fachlichen Status eines Dokuments.
      ctx.only(p, ['docType', 'refId', 'channel', 'outcome', 'expectedPatientId', 'expectedVersion'], 'logOutput');
      if (!OUTPUT_DOC_TYPES.includes(p.docType)) ctx.fail(`docType muss ${OUTPUT_DOC_TYPES.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      if (!OUTPUT_CHANNELS.includes(p.channel)) ctx.fail(`channel muss ${OUTPUT_CHANNELS.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      if (!OUTPUT_OUTCOMES.includes(p.outcome)) ctx.fail(`outcome muss ${OUTPUT_OUTCOMES.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const owner = ownerOf(s, p.docType, p.refId);
      if (!owner) ctx.fail('Dokument nicht gefunden', 404, 'NOT_FOUND');
      if (p.expectedPatientId !== owner) ctx.fail('Das Dokument gehört zu einem anderen Patienten. Ausgabe abgebrochen.', 409, 'PATIENT_MISMATCH');
      const version = versionOf(s, p.docType, p.refId);
      if (p.expectedVersion !== undefined && p.expectedVersion !== version) ctx.fail('Inzwischen gibt es eine neuere Fassung. Bitte Vorschau neu öffnen.', 409, 'VERSION_CONFLICT');
      if (p.channel !== 'vorschau' && !releasable(s, p.docType, p.refId)) ctx.fail('Nur freigegebene Inhalte werden gedruckt oder als PDF ausgegeben.', 409, 'NOT_RELEASED');
      const previous = s.outputs.filter(o => o.docType === p.docType && o.refId === p.refId && o.channel !== 'vorschau');
      const entry = {id: ctx.id('ausgabe'), docType: p.docType, refId: p.refId, version, patientId: owner, channel: p.channel, outcome: p.outcome, at: ctx.at, by: ctx.userId,
        reprint: p.channel !== 'vorschau' && previous.length > 0, demo: ['verordnung', 'bescheinigung', 'd_bericht'].includes(p.docType), note: p.outcome === 'druckdialog_geoeffnet' ? 'Druckdialog geöffnet; ob gedruckt wurde, meldet der Browser nicht.' : null};
      s.outputs.unshift(entry);
      return {patientId: owner, message: `Ausgabe protokolliert: ${p.docType} (${p.channel}, ${p.outcome})${entry.reprint ? ', erneuter Ausdruck – keine neue Verordnung' : ''}.`, extra: {outputId: entry.id, reprint: entry.reprint}};
    }
    default: ctx.fail('Unbekannte Aktion');
  }
}

// Sicht für Akte und Behandlung: Verordnungen und Ausgaben eines Patienten bzw. Kontakts.
export function prescriptionsView(s, {patientId = null, appointmentId = null} = {}) {
  lists(s);
  const match = x => (!patientId || x.patientId === patientId) && (!appointmentId || x.appointmentId === appointmentId);
  return {prescriptions: s.prescriptions.filter(match).map(x => ({...structuredClone(x), kindLabel: KIND_LABELS[x.kind], statusLabel: STATUS_LABELS[x.status], missing: x.status === 'entwurf' ? missingOfPrescription(x, s) : [],
    outputPath: outputPathOf(x.kind, x.prefill.coverage.routeType, {kvnrAvailable: x.prefill.coverage.kvnrAvailable ?? null}), demoMark: DEMO_MARK, outputs: s.outputs.filter(o => o.docType === 'verordnung' && o.refId === x.id)})),
    outputs: s.outputs.filter(o => (!patientId || o.patientId === patientId))};
}
