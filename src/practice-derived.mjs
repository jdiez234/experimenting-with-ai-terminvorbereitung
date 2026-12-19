// R13 Schleife 1 (Fixer S2, docs/API.md „Nachtrag R13 Schleife 1“): weitere Ableitungen der Praxisplattform für state.practice.
// Geteiltes Modul ohne node:-Importe und ohne DOM (an den Browser ausgeliefert). Reine Ableitung aus dem Stand; verbindlich ist der Server.
// Keine medizinische Bewertung: zusammengestellt wird nur, was erfasst ist. Neue fachliche Festlegungen tragen R13_ORIGIN (FLAG-REG-05).
import {ALERT_SOURCE_LABELS, allergyFromSnapshot, implantsFromSnapshot, latestConfirmedPrep} from './alerts.mjs';
import {addDays, minutesOf, parseIsoDate, schedulingOf} from './scheduling.mjs';
import {contactRoute} from './registration.mjs';
import {demoNow, list, practiceSettings, R13_ORIGIN} from './practice-common.mjs';

const nameOf = (state, id) => list(state?.patients).find(p => p.id === id)?.name ?? null;
const userName = (state, id) => list(state?.users).find(u => u.id === id)?.name?.split(' · ')[0] ?? id ?? null;
const ACTIVE = a => !['cancelled'].includes(a.status);
const DAY_MS = 86400000;
const daysBetween = (a, b) => Math.round((parseIsoDate(b).time - parseIsoDate(a).time) / DAY_MS);

// ---------------------------------------------------------------- CAVE aus einer Quelle (RA1-4, RJ1-16)

const snapValue = (prep, field) => { const e = prep?.snapshot?.case?.[field]; return e && ['beantwortet', 'verneint'].includes(e.state) ? e.value : null; };
const snapUnknown = (prep, field) => prep?.snapshot?.case?.[field]?.state === 'unbekannt';
const BT_KIND = {tabletten: 'Tabletten', spritzen: 'Spritzen', ass: 'ASS täglich'};
const CONDITION = {diabetes: 'Diabetes', rheuma: 'Rheuma', osteoporose: 'Osteoporose', krebs: 'Krebserkrankung', abwehr: 'Abwehrschwäche', blutung_thrombose: 'Blutungs-/Thromboseneigung', niere: 'Nierenerkrankung', magen: 'Magengeschwür/-blutung'};
// R13 Schleife 2 (RM2-6): Antworten der Schwester in der Checkliste der Terminart (appointment.visitChecks „typ:<n>“) zu Blutverdünner bzw. Allergie.
const CHECK_TOPIC = [['bloodThinner', /Blutverdünn|Gerinnung/i], ['allergies', /Allergi/i]];
function checkAnswers(state, patientId) {
  const out = {};
  for (const a of list(state?.appointments).filter(x => x.patientId === patientId && x.visitChecks)) {
    const type = list(state.settings?.appointmentTypes).find(t => t.id === a.type);
    for (const [key, c] of Object.entries(a.visitChecks)) {
      const m = /^typ:(\d+)$/.exec(key);
      if (!m || typeof c?.value !== 'string' || !c.value.trim()) continue;
      const topic = CHECK_TOPIC.find(([, re]) => re.test(String(list(type?.prep)[Number(m[1])] ?? '')))?.[0];
      if (!topic) continue;
      const v = c.value.trim();
      const value = /^nein\b/i.test(v) ? 'nein' : /^ja\b/i.test(v) ? 'ja' : /weiß nicht|weiss nicht/i.test(v) ? 'offen' : null;
      if (!value) continue;
      const detail = v.includes(' – ') ? v.split(' – ').slice(1).join(' – ').trim() : null;
      if (!out[topic] || String(c.at ?? '') > String(out[topic].at ?? '')) out[topic] = {value, detail, at: c.at ?? null, by: c.by ?? null, appointmentId: a.id};
    }
  }
  return out;
}

function alertFact(state, a) {
  return {state: 'ja', label: a.label, ...(a.substance ? {substance: a.substance} : {}), confirmed: Boolean(a.confirmedBy), source: a.source,
    origin: {source: a.source, sourceLabel: ALERT_SOURCE_LABELS[a.source] ?? a.source, who: userName(state, a.recordedBy), when: a.recordedAt}, alertId: a.id};
}
export function caveFacts(state, patientId) {
  const patient = list(state?.patients).find(p => p.id === patientId);
  if (!patient) return null;
  const alerts = list(patient.alerts).filter(a => !a.retired);
  const prep = latestConfirmedPrep(state, patientId);
  const prepOrigin = prep ? {source: 'voranamnese', sourceLabel: ALERT_SOURCE_LABELS.voranamnese, who: 'Patientenangabe', when: prep.at} : null;
  const none = label => ({state: 'nicht_erfasst', label, confirmed: false, source: null, origin: null});
  const checks = checkAnswers(state, patientId);
  const checkOrigin = c => ({source: 'vorbereitung', sourceLabel: ALERT_SOURCE_LABELS.vorbereitung ?? 'Vorbereitung (Schwester)', who: userName(state, c.by), when: c.at});
  // Blutverdünner
  const btAlert = alerts.find(a => a.kind === 'blutverduenner');
  const bt = snapValue(prep, 'concern.bloodThinner');
  const btKinds = list(snapValue(prep, 'concern.bloodThinnerKind')).map(k => BT_KIND[k]).filter(Boolean);
  const btName = snapValue(prep, 'concern.bloodThinnerName');
  const btPrep = bt === 'ja' ? {value: 'ja', text: `laut Voranamnese: ${[btName, ...btKinds].filter(Boolean).join(', ') || 'ja'}${btName ? '' : ' · Wirkstoff offen'}`}
    : bt === 'nein' ? {value: 'nein', text: 'laut Voranamnese: kein Blutverdünner'} : snapUnknown(prep, 'concern.bloodThinner') ? {value: 'offen', text: 'laut Voranamnese: weiß nicht'} : null;
  let bloodThinner;
  if (btAlert) {
    bloodThinner = {...alertFact(state, btAlert), ...(btPrep ? {prep: btPrep} : {})};
    if (btPrep && (btPrep.value !== 'ja' || (btName && btAlert.substance && btName.toLowerCase() !== btAlert.substance.toLowerCase()) || !btName))
      bloodThinner.conflict = `${btPrep.text} · in der Akte: ${btAlert.substance ?? btAlert.label}`;
  } else if (checks.bloodThinner) {
    const c = checks.bloodThinner;
    bloodThinner = {state: c.value, label: c.value === 'ja' ? `Blutverdünner${c.detail ? `: ${c.detail}` : ''}` : c.value === 'nein' ? 'Kein Blutverdünner' : 'Blutverdünner unklar', ...(c.value === 'ja' && c.detail ? {substance: c.detail} : {}),
      confirmed: false, source: 'vorbereitung', origin: checkOrigin(c), ...(btPrep ? {prep: btPrep} : {}), ...(btPrep && btPrep.value !== c.value ? {conflict: `${btPrep.text} · in der Vorbereitung: ${c.value}${c.detail ? ` (${c.detail})` : ''}`} : {})};
  } else if (btPrep) {
    bloodThinner = {state: btPrep.value, label: btPrep.value === 'ja' ? `Blutverdünner${btName ? `: ${btName}` : ''}` : btPrep.value === 'nein' ? 'Kein Blutverdünner' : 'Blutverdünner unklar',
      ...(btName ? {substance: btName} : {}), substanceOpen: btPrep.value === 'ja' && !btName, confirmed: false, source: 'voranamnese', origin: prepOrigin, prep: btPrep};
  } else bloodThinner = none('Blutverdünner nicht erfasst');
  // Allergien
  // R13 Schleife 2 (RA2-7): eine Beschriftung für Kopf, Eingang, Voranamnese und Akte (allergyFromSnapshot, src/alerts.mjs).
  const alAlerts = alerts.filter(a => a.kind === 'allergie');
  const alPrep = allergyFromSnapshot(prep?.snapshot);
  let allergies;
  if (alAlerts.length) allergies = {...alertFact(state, alAlerts[0]), label: alAlerts.map(a => a.label).join('; ')};
  else if (checks.allergies) {
    const c = checks.allergies;
    allergies = {state: c.value, label: c.value === 'ja' ? `Allergie${c.detail ? `: ${c.detail}` : ''}` : c.value === 'nein' ? 'Keine Allergien bekannt' : 'Allergien unklar', confirmed: false, source: 'vorbereitung', origin: checkOrigin(c),
      ...(alPrep ? {prep: {value: alPrep.state, text: `laut Voranamnese: ${alPrep.label}`}} : {}), ...(alPrep && alPrep.state !== c.value ? {conflict: `laut Voranamnese: ${alPrep.label} · in der Vorbereitung: ${c.value}`} : {})};
  } else if (alPrep) allergies = {state: alPrep.state, label: alPrep.label, ...(alPrep.detail ? {detail: alPrep.detail} : {}), confirmed: false, source: 'voranamnese', origin: prepOrigin};
  else allergies = none('Allergien nicht erfasst');
  // Implantat
  const imAlert = alerts.find(a => a.kind === 'implantat');
  const implants = implantsFromSnapshot(prep?.snapshot);
  const implant = imAlert ? alertFact(state, imAlert) : implants ? {state: 'ja', label: implants.label, prosthesis: implants.prosthesis, confirmed: false, source: 'voranamnese', origin: prepOrigin} : none('Implantat nicht erfasst');
  // Erkrankungen
  const conds = list(snapValue(prep, 'concern.conditionKinds')).filter(k => k !== 'keine');
  const condAlerts = alerts.filter(a => a.kind === 'weitere');
  const conditions = {state: conds.length || condAlerts.length ? 'ja' : snapValue(prep, 'concern.conditionKinds') ? 'nein' : 'nicht_erfasst',
    label: [...condAlerts.map(a => a.label), ...conds.map(k => CONDITION[k] ?? k)].join(', ') || (snapValue(prep, 'concern.conditionKinds') ? 'Keine Erkrankungen angegeben' : 'Erkrankungen nicht erfasst'),
    diabetes: conds.includes('diabetes') || condAlerts.some(a => /diabet/i.test(a.label)), kidney: conds.includes('niere') || condAlerts.some(a => /niere|nephro/i.test(a.label)),
    stomach: conds.includes('magen') || condAlerts.some(a => /magen|ulkus|ulcus/i.test(a.label)), confirmed: condAlerts.some(a => a.confirmedBy), source: condAlerts.length ? condAlerts[0].source : conds.length ? 'voranamnese' : null,
    origin: condAlerts.length ? alertFact(state, condAlerts[0]).origin : conds.length ? prepOrigin : null};
  return {bloodThinner, allergies, implant, conditions};
}

// ---------------------------------------------------------------- Rückfrage-Thema und erledigte Regelpunkte (RA1-5)

export const QUESTION_TOPICS = Object.freeze(['blutverduenner', 'infekt', 'allergie', 'sonstiges']);
export function questionTopic(q) {
  if (q?.topic && QUESTION_TOPICS.includes(q.topic)) return q.topic;
  const t = String(q?.question ?? '');
  if (/blutverd|gerinnung|apixaban|rivaroxaban|edoxaban|dabigatran|marcumar|phenprocoumon|\bass\b|xaban/i.test(t)) return 'blutverduenner';
  if (/infekt|fieber|entzünd/i.test(t)) return 'infekt';
  if (/allergi/i.test(t)) return 'allergie';
  return 'sonstiges';
}
const TOPIC_RULES = {blutverduenner: ['PR8'], infekt: ['PR3', 'PR4']};
export function resolvedRules(state) {
  const out = {};
  for (const q of list(state?.questions)) {
    if (q.status !== 'beantwortet' || q.to !== 'doctor' || !q.appointmentId) continue;
    for (const rule of TOPIC_RULES[questionTopic(q)] ?? []) (out[q.appointmentId] ??= {})[rule] = {questionId: q.id, choice: q.answer?.choice ?? null, ...(q.answer?.text ? {text: q.answer.text} : {}), by: q.answer?.by ?? null, at: q.answer?.at ?? null};
  }
  return out;
}
export function questionContext(state) {
  const out = {};
  for (const q of list(state?.questions).filter(x => x.status === 'offen')) {
    const a = q.appointmentId ? list(state.appointments).find(x => x.id === q.appointmentId) : null;
    const type = a ? list(state.settings?.appointmentTypes).find(t => t.id === a.type) : null;
    const prep = a ? list(state.intakes).find(i => i.kind === 'voranamnese' && i.relatedAppointmentId === a.id && i.status !== 'abgebrochen') : null;
    const proc = a ? list(state.procedures).filter(p => p.appointmentId === a.id).at(-1) : null;
    out[q.id] = {topic: questionTopic(q), cave: caveFacts(state, q.patientId),
      plan: a ? {appointmentId: a.id, date: a.date, start: a.start, type: a.type, typeLabel: type?.label ?? type?.name ?? a.type, prepWish: list(prep?.concern?.visitWish)} : null,
      ...(proc ? {procedure: {kind: proc.kind, status: proc.status, fields: proc.fields}} : {})};
  }
  return out;
}

// ---------------------------------------------------------------- Rezept- und Überweisungsanfragen (RA1-2)

const PRESCRIPTION_DONE = ['ausgegeben_demo'];
// Letzte Arzneimittelverordnung der Person: aus prescriptions[] oder dem Verordnungsarchiv der Person (patients[].priorPrescriptions, Seed).
// Ergebnis {id, date, status, items, source} oder null.
export function lastPrescriptionOf(state, patientId, {exclude = null} = {}) {
  const appts = new Map(list(state?.appointments).map(a => [a.id, a]));
  const own = list(state?.prescriptions).filter(x => x.patientId === patientId && x.kind === 'arzneimittel' && x.status !== 'storniert' && x.id !== exclude && list(x.content?.items).length)
    .map(x => ({id: x.id, date: appts.get(x.appointmentId)?.date ?? String(x.issuedAt ?? x.createdAt ?? '').slice(0, 10), status: x.status, items: list(x.content?.items), source: 'Verordnung', at: String(x.issuedAt ?? x.approvedAt ?? x.createdAt ?? '')}));
  const archive = list(list(state?.patients).find(p => p.id === patientId)?.priorPrescriptions).filter(x => x.id !== exclude && list(x.items).length)
    .map(x => ({id: x.id, date: x.date, status: x.status, items: list(x.items), source: x.source ?? 'Verordnungsarchiv', at: `${x.date}T00:00`}));
  return [...own, ...archive].sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
}
export function todayAppointmentOf(state, patientId) {
  const today = state?.settings?.demoDate;
  return list(state?.appointments).filter(a => a.patientId === patientId && a.date === today && !['cancelled', 'completed'].includes(a.status)).sort((a, b) => String(a.start).localeCompare(String(b.start)))[0] ?? null;
}
export function requestStage(state, r) {
  if (r.status === 'erledigt') return 'erledigt';
  if (r.status === 'offen') return 'zu_entscheiden';
  const v = r.decision?.value;
  if (v === 'im_termin') return 'im_termin';
  if (['einbestellen', 'rueckruf'].includes(v)) return 'team';
  if (v === 'ablehnen') return 'ausgabe';
  if (v === 'ausstellen') {
    if (r.kind === 'rezept') {
      const x = (r.prescriptionId ? list(state.prescriptions).find(p => p.id === r.prescriptionId && p.status !== 'storniert') : null)
        ?? list(state.prescriptions).find(p => p.patientId === r.patientId && p.status !== 'storniert' && String(p.createdAt) >= String(r.decision?.at ?? '')) ?? null;
      if (!x) return 'verordnung_anlegen';
      return PRESCRIPTION_DONE.includes(x.status) ? 'ausgabe' : 'verordnung_freigeben';
    }
    const c = list(state.certificates).find(x => x.patientId === r.patientId && ['ueberweisung', 'auftrag'].includes(x.kind) && x.status !== 'storniert' && String(x.createdAt) >= String(r.decision?.at ?? ''));
    if (!c) return 'verordnung_anlegen';
    return c.status === 'ausgegeben_demo' ? 'ausgabe' : 'verordnung_freigeben';
  }
  return 'ausgabe';
}
export function requestContext(state) {
  const out = {};
  for (const r of list(state?.practiceRequests)) {
    const patient = list(state.patients).find(p => p.id === r.patientId);
    const last = lastPrescriptionOf(state, r.patientId, {exclude: r.prescriptionId ?? null});
    const today = todayAppointmentOf(state, r.patientId);
    const cert = r.kind === 'ueberweisung' ? list(state.certificates).filter(x => x.patientId === r.patientId && ['ueberweisung', 'auftrag'].includes(x.kind) && x.status !== 'storniert').at(-1) ?? null : null;
    out[r.id] = {age: patient?.age ?? null, cave: caveFacts(state, r.patientId),
      lastPrescription: last ? {id: last.id, date: last.date, status: last.status, source: last.source, items: last.items.map(i => ({name: i.name, strength: i.strength, form: i.form ?? null, quantity: i.quantity, dosage: i.dosage}))} : null,
      noMedication: r.kind === 'rezept' && !last, appointmentToday: today ? {appointmentId: today.id, start: today.start} : null,
      prescriptionId: r.prescriptionId ?? null, certificateId: cert?.id ?? null, stage: requestStage(state, r), duplicateOf: r.duplicateOf ?? null,
      ...(r.kind === 'rezept' ? amtsOf(state, r.patientId, last?.items) : {})};
  }
  return out;
}

// ---------------------------------------------------------------- Verordnungen: Stufe, AMTS-Hinweis (RA2-5, RA2-6, RA2-19)

const OPEN_RX = ['entwurf', 'freigegeben', 'signiert_simuliert'];
// Verordnungen, die noch bei der Arztrolle liegen (Entwurf mit Position, freigegeben, signiert – vor der Demo-Ausgabe).
export const openPrescriptions = state => list(state?.prescriptions).filter(x => OPEN_RX.includes(x.status) && (x.status !== 'entwurf' || list(x.content?.items).length));
export function prescriptionStageLabel(x, {request = false} = {}) {
  const what = request || x?.requestId ? 'Folgerezept' : 'Verordnung';
  if (!x || x.status === 'entwurf') return `${what} prüfen und freigeben`;
  if (x.status === 'freigegeben') return `${what} signieren (simuliert)`;
  if (x.status === 'signiert_simuliert') return `${what} ausgeben (Demo)`;
  return what;
}
export const AMTS_NOTE = 'Arzneimitteldaten und AMTS-Prüfung nicht im Prototyp – Begleitmedikation, Wechselwirkungen, Nierenfunktion und Dosis im PVS prüfen (FLAG-CON-21)';
export const NSAR_ORIGIN = Object.freeze({kind: 'ki', short: 'KI-Festlegung', title: 'KI-Festlegung R13 (NSAR-Prüfhinweis), ärztliche Freigabe ausstehend (FLAG-CON-21)'});
// NSAR-ähnliche Wirkstoffe (Namensmuster, auch erfundene Demo-Präparate wie „Demoprofen“). Keine Arzneimitteldatenbank (FLAG-CON-21).
const NSAR = /profen|diclofenac|naproxen|etoricoxib|celecoxib|coxib\b|indometacin|meloxicam|piroxicam|acemetacin|lornoxicam|\bnsar\b|\bnsaid\b/i;
// AMTS-Rahmen einer Arzneimittelverordnung: immer „nicht im Prototyp“; bei NSAR mit Alter ≥ 65, Blutverdünner, Niere oder Magen ein
// sichtbarer Prüfhinweis (KI-Festlegung). Nichts wird gesperrt, keine Dosis- oder Wechselwirkungsprüfung.
export function amtsOf(state, patientId, items) {
  const amts = {available: false, note: AMTS_NOTE, flag: 'FLAG-CON-21'};
  const nsar = list(items).filter(i => NSAR.test(String(i?.name ?? '')));
  if (!nsar.length) return {amts, amtsHint: null};
  const patient = list(state?.patients).find(p => p.id === patientId);
  const cave = caveFacts(state, patientId);
  const triggers = [];
  if (Number(patient?.age) >= 65) triggers.push(`Alter ${patient.age}`);
  if (cave?.bloodThinner?.state === 'ja') triggers.push('Blutverdünner');
  else if (cave?.bloodThinner?.state === 'offen') triggers.push('Blutverdünner unklar');
  if (cave?.conditions?.kidney) triggers.push('Nierenerkrankung');
  if (cave?.conditions?.stomach) triggers.push('Magenerkrankung');
  if (!triggers.length) return {amts, amtsHint: null};
  return {amts, amtsHint: {kind: 'nsar', triggers, drugs: nsar.map(i => i.name),
    text: `NSAR-ähnliches Präparat bei ${triggers.join(', ')}: Begleitmedikation (Blutverdünner, Kortison, weitere Schmerzmittel), Nierenfunktion und Magenschutz prüfen – im Prototyp nicht prüfbar.`,
    origin: NSAR_ORIGIN, flag: 'FLAG-CON-21'}};
}
export function prescriptionContext(state) {
  const out = {};
  for (const x of list(state?.prescriptions).filter(x => x.kind === 'arzneimittel' && OPEN_RX.includes(x.status))) {
    const patient = list(state.patients).find(p => p.id === x.patientId);
    out[x.id] = {age: patient?.age ?? null, cave: caveFacts(state, x.patientId), stage: prescriptionStageLabel(x), ...amtsOf(state, x.patientId, x.content?.items)};
  }
  return out;
}

// ---------------------------------------------------------------- Antworten von Dr. Demo mit Folgeaktion (RM2-3)

export const ANSWER_FOLLOW_UPS = Object.freeze(['reschedule', 'book', 'callback', 'none']);
const FOLLOW_OF_CHOICE = {Nein: 'reschedule', Einbestellen: 'book', 'Rückruf durch Arzt': 'callback'};
export function answerFollowUp(state, q) {
  if (!q?.answer) return null;
  const kind = q.answer.followUp ?? FOLLOW_OF_CHOICE[q.answer.choice] ?? null;
  if (!kind || kind === 'none') return null;
  const a = q.appointmentId ? list(state?.appointments).find(x => x.id === q.appointmentId) : null;
  const today = state?.settings?.demoDate;
  if (kind === 'reschedule') {
    if (!a || a.date < today || ['cancelled', 'completed', 'aftercare', 'in_consultation'].includes(a.status)) return null;
    return {kind, appointmentId: a.id, patientId: q.patientId, label: 'Termin verschieben …', cancelReason: 'praxis', note: 'Ärztliche Entscheidung'};
  }
  if (kind === 'book') return {kind, appointmentId: a?.id ?? null, patientId: q.patientId, label: 'Termin vereinbaren …', note: 'Ärztliche Entscheidung'};
  return {kind: 'callback', appointmentId: a?.id ?? null, patientId: q.patientId, label: 'Rückruf für Dr. Demo anlegen …', note: 'Rückruf durch Dr. Demo'};
}
// Beantwortete Rückfragen je Person für den Verlauf der Akte (neueste zuerst).
export function answersByPatient(state) {
  const out = {};
  for (const q of list(state?.questions).filter(x => x.status === 'beantwortet' && x.answer)) {
    (out[q.patientId] ??= []).push({questionId: q.id, appointmentId: q.appointmentId ?? null, to: q.to, from: q.from ?? null, question: q.question, choice: q.answer.choice ?? null, text: q.answer.text ?? null,
      followUp: answerFollowUp(state, q), by: q.answer.by ?? null, byName: userName(state, q.answer.by), at: q.answer.at ?? null, acknowledged: Boolean(q.answer.acknowledged)});
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return out;
}

// ---------------------------------------------------------------- OP-Vormerkungen, Kostenträger, D-Arzt (RA1-3, RA1-8)

export function surgeryPlanList(state) {
  const tasks = new Map(list(state?.tasks).map(t => [t.id, t]));
  const items = list(state?.surgeryPlans).map(p => ({id: p.id, patientId: p.patientId, name: nameOf(state, p.patientId), appointmentId: p.appointmentId ?? null, procedure: p.procedure, side: p.side, urgency: p.urgency,
    setting: p.setting, consent: p.consent, preop: list(p.preop), indication: p.indication ?? null, window: p.window ?? null, status: p.status, taskId: p.taskId ?? null, taskStatus: tasks.get(p.taskId)?.status ?? null, createdAt: p.createdAt, createdBy: p.createdBy}))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const byPatient = {};
  for (const p of items) (byPatient[p.patientId] ??= []).push(p.id);
  return {items, byPatient, notice: 'OP-Vormerkung in der Praxis – keine Übermittlung an Klinik oder OP-Plan (FLAG-CON-18)'};
}
const ROUTE_SHORT = {GKV: 'GKV', PKV: 'PKV', selbstzahler: 'Selbstzahler', unfall: 'UV', unbekannt: 'Kostenträger offen'};
export function payerOfAppointment(state, a) {
  const patient = list(state?.patients).find(p => p.id === a.patientId);
  const route = contactRoute(patient, a);
  if (route.routeType === 'unfall') {
    const carrier = a.accident?.uvCarrier ?? null;
    return {routeType: 'unfall', short: 'UV', label: `UV · ${carrier ?? 'UV-Träger offen'}`, appointmentId: a.id, uvCarrier: carrier};
  }
  const short = ROUTE_SHORT[route.routeType] ?? (patient?.insurance === 'BG' ? 'BG/Unfall (Angabe)' : patient?.insurance ?? 'Kostenträger offen');
  return {routeType: route.routeType ?? null, short, label: route.payerName ? `${short} · ${route.payerName}` : short, appointmentId: a.id};
}
export function payerByPatient(state) {
  const today = state?.settings?.demoDate;
  const out = {};
  for (const patient of list(state?.patients)) {
    const appts = list(state.appointments).filter(a => a.patientId === patient.id && ACTIVE(a));
    // Maßgeblich: heutiger Kontakt, sonst offener Kontakt (Nachbereitung), sonst nächster künftiger, sonst Stammdaten.
    const pick = appts.find(a => a.date === today) ?? appts.filter(a => ['in_consultation', 'aftercare'].includes(a.status)).sort((a, b) => b.date.localeCompare(a.date))[0]
      ?? appts.filter(a => a.date > today).sort((a, b) => a.date.localeCompare(b.date))[0] ?? null;
    if (pick) out[patient.id] = payerOfAppointment(state, pick);
    else out[patient.id] = {routeType: null, short: patient.insurance === 'BG' ? 'BG/Unfall (Angabe)' : patient.insurance ?? 'Kostenträger offen', label: patient.insurance === 'BG' ? 'BG/Unfall (Angabe am Telefon)' : patient.insurance ?? 'Kostenträger offen', appointmentId: null};
  }
  return out;
}
const nextDay = iso => addDays(iso, 1);
export function accidentDeadline(state, a, today = state?.settings?.demoDate) {
  const report = list(state?.accidentReports).find(r => r.appointmentId === a.id) ?? null;
  const base = a.accident?.date && a.accident.date > a.date ? a.accident.date : a.date;
  const dueBy = report?.dueBy ?? nextDay(base);
  const done = report?.status === 'freigegeben';
  const overdue = !done && dueBy < today;
  return {dueBy, overdue, daysOver: overdue ? daysBetween(dueBy, today) : 0, reportId: report?.id ?? null, status: !report ? 'fehlt' : report.status};
}
export function accidentDeadlines(state) {
  const out = {};
  for (const a of list(state?.appointments)) if (ACTIVE(a) && a.billingRoute?.routeType === 'unfall' && ['in_consultation', 'aftercare', 'completed'].includes(a.status)) out[a.id] = accidentDeadline(state, a);
  return out;
}
const PLACE_LABEL = {arbeit: 'bei der Arbeit', arbeitsweg: 'auf dem Arbeits- bzw. Schulweg', schule_kita: 'in Schule, Kita oder Uni', ehrenamt: 'bei Ehrenamt oder Hilfeleistung', anderswo: 'woanders (Freizeit, zu Hause)'};
const D_PLACES = ['arbeit', 'arbeitsweg', 'schule_kita', 'ehrenamt'];
export function accidentHints(state) {
  const out = {};
  for (const i of list(state?.intakes)) {
    if (i.kind !== 'voranamnese' || !i.relatedAppointmentId || !list(i.prep?.confirmations).length) continue;
    if (i.concern?.injuryAny !== 'ja') continue;
    const place = i.identity?.accidentPlace ?? null;
    out[i.relatedAppointmentId] = {place, placeLabel: place ? PLACE_LABEL[place] ?? place : 'Unfallort nicht angegeben', dArzt: D_PLACES.includes(place), intakeId: i.id};
  }
  return out;
}

// ---------------------------------------------------------------- Eingriffsprotokoll-Kontext (RA1-12)

export function procedureContext(state) {
  const out = {};
  const today = state?.settings?.demoDate;
  for (const a of list(state?.appointments).filter(x => ACTIVE(x) && x.date === today)) {
    const cave = caveFacts(state, a.patientId);
    const prep = list(state.intakes).find(i => i.kind === 'voranamnese' && i.relatedAppointmentId === a.id && i.status !== 'abgebrochen');
    const zone = list(prep?.concern?.locations).find(l => l.main)?.zoneId ?? list(prep?.concern?.locations)[0]?.zoneId ?? null;
    const zoneSide = zone ? (/-links$/.test(zone) ? 'links' : /-rechts$/.test(zone) ? 'rechts' : null) : null;
    const patient = list(state.patients).find(p => p.id === a.patientId);
    const recordSide = ['links', 'rechts', 'beidseits'].includes(patient?.laterality) ? patient.laterality : null;
    const side = zoneSide ? {value: zoneSide, source: 'Voranamnese'} : recordSide ? {value: recordSide, source: 'Termin'} : null;
    out[a.id] = {cave, sideSuggestion: side, diabetes: Boolean(cave?.conditions?.diabetes), anticoagulant: cave?.bloodThinner?.state === 'ja', origin: R13_ORIGIN};
  }
  return out;
}

// ---------------------------------------------------------------- Sperrzeiten, Schließtage (RB1-08, RB1-14)

export function closedDayList(state) {
  const range = state?.settings?.calendarRange;
  return list(schedulingOf(state).closedDays).filter(d => !range || (d.date >= range.from && d.date <= range.to)).map(d => ({date: d.date, reason: d.reason}));
}
export function blockedAppointments(state) {
  const today = demoNow(state).date;
  const rules = schedulingOf(state);
  const out = [];
  for (const a of list(state?.appointments)) {
    if (a.status !== 'booked' || a.date < today) continue;
    const s = minutesOf(a.start);
    const e = minutesOf(a.end) ?? (s + 15);
    const closed = list(rules.closedDays).find(d => d.date === a.date);
    const block = closed ? null : list(rules.blocked).find(b => b.date === a.date && (!b.roomId || b.roomId === a.roomId) && minutesOf(b.start) < e && minutesOf(b.end) > s);
    if (closed || block) out.push({appointmentId: a.id, patientId: a.patientId, name: nameOf(state, a.patientId), date: a.date, start: a.start, blockId: block?.id ?? null, reason: closed ? closed.reason : block.reason, kind: closed ? 'geschlossen' : block.kind ?? 'sonstiges'});
  }
  return out.sort((x, y) => (x.date + x.start).localeCompare(y.date + y.start));
}

// ---------------------------------------------------------------- Telefonnotizen (RM1-1, RM1-3)

export function phoneNotesByPatient(state) {
  const out = {};
  for (const n of list(state?.phoneNotes)) if (n.patientId) (out[n.patientId] ??= []).push({...n, byName: userName(state, n.by)});
  for (const k of Object.keys(out)) out[k].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return out;
}

// ---------------------------------------------------------------- Praxisprotokoll (RB1-05)

const MAIL_REASON_LABEL = {geburtsdatum: 'Geburtsdatum geprüft', absender_bestaetigt: 'Absender bestätigt', auftragsnummer: 'Auftragsnummer', sonstiges: 'Sonstiges'};
const LOG_TYPES = ['closeDay', 'createBlock', 'removeBlock', 'deferTasks', 'markNoShows', 'setDemoClock', 'receiveMail', 'assignMail', 'queryMailSender', 'resetDemo'];
export function practiceLog(state, {limit = 100} = {}) {
  const closes = list(state?.dayCloses);
  const removed = list(state?.settings?.scheduling?.removedBlocks);
  const out = [];
  for (const e of list(state?.events)) {
    if (!(LOG_TYPES.includes(e.type) || !e.patientId)) continue;
    const item = {id: e.id, at: e.at, actorId: e.actorId, actorName: userName(state, e.actorId), type: e.type, message: e.message};
    if (e.type === 'closeDay' && e.dayCloseId) { const c = closes.find(x => x.id === e.dayCloseId); if (c) item.details = {date: c.date, role: c.role, deferred: c.deferred}; }
    if (e.type === 'removeBlock' && e.blockId) { const r = removed.find(x => x.id === e.blockId); if (r) item.details = {date: r.date, start: r.start, end: r.end, kind: r.kind, reason: r.removedReason ?? null}; }
    if (e.type === 'deferTasks' && e.toDate) {
      const t = list(state.tasks).find(x => list(e.taskIds).includes(x.id));
      const d = list(t?.deferrals).filter(x => x.at === e.at).at(-1);
      item.details = {toDate: e.toDate, count: list(e.taskIds).length, reason: d?.reason ?? null};
    }
    if (e.type === 'assignMail' && e.assignReason) item.details = {reason: e.assignReason};
    if (e.type === 'createBlock' && e.blockId) { const b = [...list(state?.settings?.scheduling?.blocked), ...removed].find(x => x.id === e.blockId); if (b) item.details = {date: b.date, start: b.start, end: b.end, kind: b.kind, reason: b.reason ?? null}; }
    // R13 Schleife 2 (RB2-02): Grund und betroffener Tag als eigene Felder.
    const d = item.details ?? {};
    item.reason = e.type === 'closeDay' ? ([...new Set(list(d.deferred).map(x => x.reason).filter(Boolean))].join('; ') || null)
      : e.type === 'assignMail' ? (MAIL_REASON_LABEL[d.reason] ?? d.reason ?? null) : d.reason ?? null;
    item.day = d.date ?? (e.type === 'deferTasks' ? String(e.at ?? '').slice(0, 10) : String(e.at ?? '').slice(0, 10)) ?? null;
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

// ---------------------------------------------------------------- Praxisvorgaben und Freigabestand (RB1-04, X-01/X-02)

export const PROSTHESIS_INFECT_ORIGIN = 'KI-Festlegung R13 (Prothese mit Entzündungszeichen), ärztliche Freigabe ausstehend (FLAG-REG-06)';
export function practiceRules(state) {
  const p = practiceSettings(state);
  const sch = schedulingOf(state);
  const lead = sch.leadTimeHours ?? {};
  const pending = {origin: R13_ORIGIN, approval: 'ausstehend'};
  const rules = [
    {id: 'wait-warn', area: 'Wartezimmer', title: 'Hinweis „wartet lange“', value: `ab ${p.waitWarnMinutes} Minuten`, flag: 'FLAG-PRX-02', ...pending},
    {id: 'recall-lookahead', area: 'Recall', title: 'Recall „bald fällig“', value: `${p.recallLookaheadDays} Tage vor Beginn des Zeitraums`, flag: 'FLAG-REG-05', ...pending},
    {id: 'dayclose-criteria', area: 'Tagesabschluss', title: 'Prüfpunkte des Tagesabschlusses', value: 'Noch im Haus, nicht angekommen, Nachbereitung, Dokumentation, Leistungen/Diagnosen, Briefe, D-Bericht, Aufgaben, Rückrufe, Sichtungen, Karten, Post, Anfragen, Rückfragen, Recall, Termine in Sperrzeiten', flag: 'FLAG-PRX-04', ...pending},
    {id: 'dayclose-fixed', area: 'Tagesabschluss', title: 'Nicht verschiebbar', value: 'Noch im Haus, Sichtungen; Abschluss erst nach Sprechstundenende oder ohne weitere Termine', flag: 'FLAG-PRX-04', ...pending},
    {id: 'dayclose-reason', area: 'Tagesabschluss', title: 'Aufschub nur mit Grund', value: 'ein Grund je Punkt (1–200 Zeichen)', flag: 'FLAG-PRX-04', ...pending},
    {id: 'd-report-due', area: 'D-Arzt', title: 'Frist D-Bericht', value: 'Folgetag nach Unfall bzw. Erstvorstellung (Demo-Annahme)', flag: 'FLAG-CON-15', ...pending},
    {id: 'd-report-required', area: 'D-Arzt', title: 'Freigabe D-Bericht', value: 'nur mit Diagnose und Heilverfahren', flag: 'FLAG-CON-15', ...pending},
    {id: 'callback-escalation', area: 'Telefon', title: 'Rückruf nach Fehlversuchen', value: 'ab dem 3. „nicht erreicht“: Vorschlag „an Dr. Demo geben oder schriftlich informieren“', flag: 'FLAG-ORG-02', ...pending},
    {id: 'callback-urgent-grid', area: 'Telefon', title: 'Frist dringlicher Rückruf', value: 'nächste halbe Stunde, spätestens Sprechstundenende', flag: 'FLAG-ORG-02', ...pending},
    {id: 'mail-assign-reason', area: 'Post', title: 'Zuordnung ohne Vorschlag', value: 'nur mit Grund (Geburtsdatum, Absender bestätigt, Auftragsnummer, Sonstiges)', flag: 'FLAG-CON-20', ...pending},
    {id: 'prosthesis-infect', area: 'Voranamnese', title: 'Prothese mit Entzündungszeichen', value: 'Untersuchen: Wunde/Narbe, Überwärmung/Erguss, Temperatur, CRP/BSG, Punktion vor Antibiose erwägen; keine Meniskuszeichen', flag: 'FLAG-REG-06', origin: PROSTHESIS_INFECT_ORIGIN, approval: 'ausstehend'},
    {id: 'nsar-hint', area: 'Verordnung', title: 'NSAR-Prüfhinweis', value: 'bei NSAR und Alter ≥ 65, Blutverdünner, Nieren- oder Magenerkrankung: Begleitmedikation und Nierenfunktion prüfen (Hinweis, keine Sperre)', flag: 'FLAG-CON-21', origin: NSAR_ORIGIN.title, approval: 'ausstehend'},
    {id: 'result-missing', area: 'Abrechnung', title: 'Leistung ohne Befund', value: 'nicht „belegt“; Stufe C „Befund fehlt“', flag: 'FLAG-REG-05', ...pending},
    {id: 'lead-time', area: 'Termine', title: 'Vorlauf je Kanal', value: Object.entries(lead).map(([k, v]) => `${k} ${v} h`).join(' · '), flag: 'FLAG-REG-05', origin: 'Demo-Annahme', approval: 'ausstehend'},
    {id: 'closed-days', area: 'Termine', title: 'Schließtage', value: 'Feiertage Thüringen, 24.12.–1.1. geschlossen', flag: 'FLAG-ORG-04', origin: 'Demo-Annahme', approval: 'ausstehend'},
    ...list(state?.settings?.textBlocks).map(b => ({id: `textblock-${b.id}`, area: 'Textbausteine', title: b.title, value: b.kind === 'normalbefund' ? 'Lückentext ohne vorbelegte Befunde' : 'Lückentext', flag: 'FLAG-PRX-08', origin: b.origin ?? R13_ORIGIN, approval: b.approval ?? 'ausstehend'}))
  ];
  return rules;
}

