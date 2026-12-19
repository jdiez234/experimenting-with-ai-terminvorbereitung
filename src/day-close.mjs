// Runde 13 (Paket S): Tagesabschluss mit Abrechnungsvorbereitung je Kostenträger (S-02, L-10, AM-10) und „Offen bei mir“
// je Rolle (AA-1). Geteiltes Modul ohne node:-Importe (an den Browser ausgeliefert); reine Ableitung, nichts wird
// automatisch geschlossen. Kriterien sind Demo-Annahmen (R13_ORIGIN, FLAG-REG-05/-10).
import {minutesOf} from './scheduling.mjs';
import {contactRoute} from './registration.mjs';
import {recallList} from './recall.mjs';
import {visitState, waitingRoom} from './visit-state.mjs';
import {demoNow, effectiveDueDate, germanDate, isPrepTask, list, nextPracticeDay, R13_ORIGIN, roleOfUser, startPassed, taskAppointmentOf} from './practice-common.mjs';
import {accidentDeadline, answerFollowUp, blockedAppointments, openPrescriptions, prescriptionStageLabel, requestStage, resolvedRules} from './practice-derived.mjs';
import {isEmptyCertificate} from './certificates.mjs';
import {doctorStatement, DOCTOR_RULE_SHORT, isConfirmedPrep, prepIntakeOf} from './visit-points.mjs';

export const DAY_CLOSE_ROLES = Object.freeze(['doctor', 'mfa']);
export const PAYERS = Object.freeze(['GKV', 'PKV', 'BG', 'Selbstzahler', 'ungeklaert']);
const PAYER_OF = {GKV: 'GKV', PKV: 'PKV', selbstzahler: 'Selbstzahler', unfall: 'BG', unbekannt: 'ungeklaert'};
const STARTED = ['arrived', 'preparing', 'ready', 'in_consultation', 'aftercare'];
const CONTACTED = ['in_consultation', 'aftercare', 'completed'];
const SIGHT = t => String(t.portalTask ?? '').startsWith('sichtung:') || t.portalTask === 'urgent' || t.portalTask === 'doctor';
// R13 Schleife 1 (RA1-1): Sichtung nur bei offener Sichtungsaufgabe; die ärztliche Prüfung eines Vorgangs ohne Sichtung ist `pruefung`.
const SIGHT_ONLY = t => String(t.portalTask ?? '').startsWith('sichtung:') || t.portalTask === 'urgent';
const IN_HOUSE = ['arrived', 'preparing', 'ready', 'in_consultation'];
// Nicht verschiebbare Punkte des Tagesabschlusses (KI-Festlegung R13, FLAG-PRX-04).
export const NOT_DEFERRABLE = Object.freeze(['in_house', 'sightings']);
const CALLBACK = t => t.kind === 'rueckruf' || t.source === 'phone-demo' || t.portalTask === 'sichtungFolge';
const open = t => t.status !== 'done';

const ctxOf = (state, now) => {
  const n = demoNow(state, now);
  const patients = new Map(list(state.patients).map(p => [p.id, p]));
  return {n, today: n.date, patients, name: id => patients.get(id)?.name ?? null};
};
const docOf = (state, apptId) => list(state.documents).find(d => d.appointmentId === apptId) ?? null;
const routeOf = (state, a, patients) => contactRoute(patients.get(a.patientId), a).routeType;
const hasCard = (state, patient) => list(patient?.coverages).some(c => c.active !== false && ['karte_gelesen', 'stammdaten_simuliert'].includes(c.checkStatus));
const reportApproved = (state, apptId) => list(state.accidentReports).some(r => r.appointmentId === apptId && r.status === 'freigegeben');
// R13 Schleife 2 (RM2-1, RM2-4): effektive Frist (Voranamnese-Aufgaben am Termintag); `late` = Uhrzeit heute vorbei.
const taskDue = (state, t, today, n = null) => {
  const date = effectiveDueDate(state, t, today);
  if (date > today) return null;
  const m = minutesOf(t.dueTime);
  return {date, overdue: date < today, late: Boolean(n && date === today && m !== null && m < n.minutes)};
};

// ---------------------------------------------------------------- Tagesabschluss

export function dayCloseChecklist(state, {date = null, now = null} = {}) {
  const {n, today, patients, name} = ctxOf(state, now);
  const day = date ?? today;
  const afterHours = day < today || (day === today && n.minutes >= (minutesOf(state.settings?.dayEnd) ?? 17 * 60));
  const appts = list(state.appointments).filter(a => a.date === day && a.status !== 'cancelled').sort((x, y) => String(x.start).localeCompare(String(y.start)));
  const items = [];
  const push = (key, role, label, refs) => { if (refs.length) items.push({key, role, label, count: refs.length, refs}); };
  const ref = (a, text) => ({appointmentId: a.id, patientId: a.patientId, text: `${a.start} ${name(a.patientId) ?? ''}${text ? ` · ${text}` : ''}`.trim()});

  push('no_show', 'mfa', 'Termine ohne Ankunft', appts.filter(a => a.status === 'booked' && startPassed(state, a, now)).map(a => ref(a, 'nicht angekommen')));
  // R13 Schleife 1 (RM1-9): Personen im Haus zuerst und nicht verschiebbar; „Besuche offen“ ist nur noch die Nachbereitung.
  push('in_house', 'both', 'Noch im Haus', appts.filter(a => IN_HOUSE.includes(a.status)).map(a => ref(a, a.status === 'in_consultation' ? 'beim Arzt' : a.called ? 'aufgerufen' : a.status === 'ready' ? 'bereit für Arzt' : 'Wartezimmer/Vorbereitung')));
  // Integration Schleife 1 (RB1-17): je Besuch, wer dran ist (practice.visits[].waitingFor) – jede Rolle verantwortet nur ihren Anteil.
  push('visits_open', 'both', 'Nachbereitung nicht abgeschlossen', appts.filter(a => a.status === 'aftercare').map(a => ({...ref(a, 'Nachbereitung'), waitingFor: visitState(state, a).waitingFor ?? null})));
  // Ärztliche Punkte: Kontakte des Tages und offene Nachbereitung von Vortagen.
  const doctorScope = list(state.appointments).filter(a => a.status !== 'cancelled' && ((a.date === day && CONTACTED.includes(a.status)) || (a.date < day && ['in_consultation', 'aftercare'].includes(a.status))));
  push('documentation', 'doctor', 'Dokumentation offen', doctorScope.filter(a => docOf(state, a.id)?.status !== 'approved').map(a => ({...ref(a, docOf(state, a.id) ? 'Entwurf' : 'fehlt'), fromEarlierDay: a.date < day})));
  push('billing', 'doctor', 'Kontakte ohne Leistungen oder Diagnosen', doctorScope.filter(a => !(a.diagnosesVersion > 0) || (routeOf(state, a, patients) !== 'unfall' && !list(state.billing).some(b => b.appointmentId === a.id)))
    .map(a => ({...ref(a, [!(a.diagnosesVersion > 0) ? 'Diagnosen' : null, routeOf(state, a, patients) !== 'unfall' && !list(state.billing).some(b => b.appointmentId === a.id) ? 'Leistungen' : null].filter(Boolean).join(', ')), fromEarlierDay: a.date < day})));
  push('letters', 'doctor', 'Arztbriefe im Entwurf', list(state.letters).filter(l => l.status !== 'approved').map(l => ({appointmentId: l.appointmentId, patientId: l.patientId, text: `${name(l.patientId) ?? ''} · Brief-Entwurf`})));
  push('accident_reports', 'doctor', 'D-Bericht nicht freigegeben', list(state.appointments).filter(a => a.date <= day && a.billingRoute?.routeType === 'unfall' && CONTACTED.includes(a.status) && !reportApproved(state, a.id))
    .map(a => { const d = accidentDeadline(state, a, today); return {...ref(a, `D-Bericht (simuliert, FLAG-CON-15) · Frist ${d.dueBy.slice(8, 10)}.${d.dueBy.slice(5, 7)}.${d.overdue ? ' überschritten' : ''}`), fromEarlierDay: a.date < day, dueBy: d.dueBy, overdue: d.overdue}; }));
  for (const role of DAY_CLOSE_ROLES) {
    push('tasks', role, 'Offene Aufgaben mit Frist heute', list(state.tasks).filter(t => open(t) && !SIGHT(t) && !CALLBACK(t) && roleOfUser(state, t.assigneeId) === role && taskDue(state, t, day))
      .map(t => { const due = taskDue(state, t, day); return {taskId: t.id, patientId: t.patientId ?? null, name: name(t.patientId) ?? t.callerName ?? null, text: t.title, dueDate: due.date, overdue: due.overdue}; }));
  }
  push('callbacks', 'mfa', 'Rückrufe offen', list(state.tasks).filter(t => open(t) && CALLBACK(t)).map(t => ({taskId: t.id, patientId: t.patientId ?? null, text: t.title, urgent: t.priority === 'dringlich'})));
  push('sightings', 'doctor', 'Sichtungen ohne Entscheidung', sightingItems(state, name));
  push('cards', 'mfa', 'GKV-Ankunft ohne gelesene Karte', appts.filter(a => !['booked'].includes(a.status) && routeOf(state, a, patients) === 'GKV' && !hasCard(state, patients.get(a.patientId))).map(a => ref(a, 'Karte fehlt')));
  push('mail', 'mfa', 'Post nicht zugeordnet', list(state.mail).filter(m => !m.patientId).map(m => ({mailId: m.id, patientId: null, text: `${m.sender} · ${m.title}`})));
  push('mail', 'doctor', 'Post nicht gesehen', list(state.mail).filter(m => m.patientId && !m.acknowledged).map(m => ({mailId: m.id, patientId: m.patientId, text: `${name(m.patientId) ?? ''} · ${m.title}`})));
  // R13 Schleife 2 (RA2-5): dieselben ärztlichen Punkte wie „Offen bei mir“ – Eingriffsprotokolle, Verordnungen vor Signatur bzw. Ausgabe,
  // Bescheinigungen im Entwurf (leere Entwürfe zählen nicht).
  push('procedures', 'doctor', 'Eingriffsprotokolle nicht freigegeben', list(state.procedures).filter(x => x.status === 'entwurf')
    .map(x => ({procedureId: x.id, appointmentId: x.appointmentId, patientId: x.patientId, text: `${name(x.patientId) ?? ''} · ${x.kind === 'eswt' ? 'ESWT' : 'Injektion'}${x.changedAfterApproval ? ' · nach Freigabe geändert' : ''}`})));
  push('prescriptions', 'doctor', 'Verordnungen vor Signatur bzw. Ausgabe', openPrescriptions(state)
    .map(x => ({prescriptionId: x.id, appointmentId: x.appointmentId, patientId: x.patientId, text: `${name(x.patientId) ?? ''} · ${prescriptionStageLabel(x)}`})));
  push('certificates', 'doctor', 'Bescheinigungen im Entwurf', list(state.certificates).filter(c => c.status === 'entwurf' && !isEmptyCertificate(c))
    .map(c => ({certificateId: c.id, appointmentId: c.appointmentId, patientId: c.patientId, text: `${name(c.patientId) ?? ''} · ${c.kind === 'au' ? 'AU' : c.kind === 'auftrag' ? 'Auftrag' : 'Überweisung'} im Entwurf`})));
  push('requests', 'doctor', 'Anfragen zu entscheiden', list(state.practiceRequests).filter(r => r.status === 'offen').map(r => ({requestId: r.id, patientId: r.patientId, text: `${name(r.patientId) ?? ''} · ${r.kind === 'rezept' ? 'Rezept' : 'Überweisung'}`})));
  push('requests', 'mfa', 'Anfragen auszugeben', list(state.practiceRequests).filter(r => r.status === 'entschieden' && requestStage(state, r) === 'ausgabe').map(r => ({requestId: r.id, patientId: r.patientId, text: `${name(r.patientId) ?? ''} · ${r.decision?.value ?? ''}`})));
  for (const role of DAY_CLOSE_ROLES) push('questions', role, 'Rückfragen offen', list(state.questions).filter(q => q.status === 'offen' && q.to === role).map(q => ({questionId: q.id, appointmentId: q.appointmentId ?? null, patientId: q.patientId, text: `${name(q.patientId) ?? ''} · Rückfrage`})));
  push('blocked_appointments', 'mfa', 'Termine in Sperrzeit oder an Schließtagen', blockedAppointments(state).map(b => ({appointmentId: b.appointmentId, patientId: b.patientId, text: `${b.date.slice(8, 10)}.${b.date.slice(5, 7)}. ${b.start} ${b.name ?? ''} · ${b.reason}`})));
  push('recall', 'mfa', 'Recall fällig', recallList(state, {now}).filter(r => r.due !== 'bald').map(r => ({followUpId: r.followUpId, patientId: r.patientId, text: `${r.name ?? ''} · ${r.due === 'ueberfaellig' ? 'überfällig' : 'fällig'}`})));

  const closes = list(state.dayCloses).filter(c => c.date === day);
  const closed = Object.fromEntries(DAY_CLOSE_ROLES.map(role => [role, closes.filter(c => c.role === role).at(-1) ?? null]));
  for (const item of items) {
    if (NOT_DEFERRABLE.includes(item.key) || (item.key === 'accident_reports' && item.refs.some(r => r.overdue))) item.notDeferrable = NOT_DEFERRABLE.includes(item.key);
    if (item.key === 'accident_reports') item.overdue = item.refs.some(r => r.overdue);
    const roles = item.role === 'both' ? DAY_CLOSE_ROLES : [item.role];
    for (const role of roles) {
      const d = closed[role]?.deferred?.find(x => x.key === item.key);
      if (d) item.deferred = {...(item.deferred ?? {}), [role]: {by: closed[role].by, at: closed[role].at, reason: d.reason}};
    }
  }
  // R13 Schleife 1 (RA1-11, RM1-9): Abschluss für heute erst nach Sprechstundenende oder wenn keine Termine mehr kommen.
  const upcoming = day === today ? appts.filter(a => a.status === 'booked' && !startPassed(state, a, now)).length : 0;
  const inHouse = items.find(i => i.key === 'in_house')?.count ?? 0;
  const dayOver = day < today || afterHours || upcoming === 0;
  const ready = Object.fromEntries(DAY_CLOSE_ROLES.map(role => [role, dayOver && !inHouse && !items.some(i => (i.role === role || i.role === 'both') && NOT_DEFERRABLE.includes(i.key))]));
  return {date: day, afterHours, upcoming, inHouse, dayOver, ready, origin: R13_ORIGIN, items, billingPrep: billingPrep(state, appts, patients, name), closed, done: DAY_CLOSE_ROLES.every(r => closed[r])};
}

// Punkte des Tagesabschlusses, die eine Rolle verantwortet: eigene und gemeinsame; „Nachbereitung offen“ nur, wenn mindestens ein
// Besuch auf diese Rolle (oder beide bzw. niemanden mehr) wartet – Dr. Demos Nachbereitung verlangt von der Schwester keinen Aufschub.
export function dayCloseItemsOf(checklist, role) {
  return list(checklist?.items).filter(i => (i.role === role || i.role === 'both')
    && (i.key !== 'visits_open' || list(i.refs).some(r => !r.waitingFor || r.waitingFor === 'both' || r.waitingFor === role)));
}

function sightingItems(state, name) {
  const byIntake = new Map();
  for (const t of list(state.tasks)) {
    if (!open(t) || !SIGHT_ONLY(t) || !t.intakeId) continue;
    const intake = list(state.intakes).find(i => i.id === t.intakeId);
    if (intake?.sighting) continue;
    if (!byIntake.has(t.intakeId)) byIntake.set(t.intakeId, {intakeId: t.intakeId, taskId: t.id, patientId: t.patientId ?? intake?.patientId ?? null, appointmentId: intake?.relatedAppointmentId ?? null,
      text: `${name(t.patientId ?? intake?.patientId) ?? 'Vorgang'} · Sichtung`, urgent: t.priority === 'dringlich', due: t.dueTime || null});
  }
  return [...byIntake.values()];
}

function billingPrep(state, appts, patients, name) {
  const out = Object.fromEntries(PAYERS.map(p => [p, {contacts: 0, ready: 0, missing: [], ...(p === 'BG' ? {note: 'UV-GOÄ im Prototyp nicht enthalten (FLAG-CON-15)'} : {})}]));
  for (const a of appts.filter(x => CONTACTED.includes(x.status))) {
    const route = routeOf(state, a, patients);
    const payer = PAYER_OF[route] ?? 'ungeklaert';
    const what = [];
    if (docOf(state, a.id)?.status !== 'approved') what.push('Dokumentation');
    if (!(a.diagnosesVersion > 0)) what.push('Diagnosen');
    if (route === 'unfall') { if (!reportApproved(state, a.id)) what.push('D-Bericht'); } else if (!list(state.billing).some(b => b.appointmentId === a.id)) what.push('Leistungen');
    if (route === 'GKV' && !hasCard(state, patients.get(a.patientId))) what.push('Karte');
    out[payer].contacts++;
    if (what.length) out[payer].missing.push({appointmentId: a.id, patientId: a.patientId, name: name(a.patientId), what}); else out[payer].ready++;
  }
  return out;
}

// ---------------------------------------------------------------- „Offen bei mir“

const RANKS = {
  doctor: {sichtung: 1, d_bericht_frist: 1.5, rueckfrage: 2, dringlicher_rueckruf: 2, pruefung: 2, aufgabe: 2, regel: 2.5, doku: 3, freigabe: 4, verordnung: 4, diagnosen: 5, leistungen: 5, brief: 6, d_bericht: 6, protokoll: 6, folgeplanung: 7, post: 8, anfrage: 8, bescheinigung: 8,
    sperrzeit_entfernt: 9, abwesenheit_angelegt: 9, cave_zurueckgenommen: 9},
  // R13 Schleife 2 (RM2-1): nach Handlungsbedarf und Frist (Feinrang je Eintrag, siehe openAndNotices).
  mfa: {dringlicher_rueckruf: 1, antwort: 2, aufgabe: 3, wartezimmer: 3, sperrzeit: 3, post: 4, anfrage: 4, recall: 5, no_show: 6}
};
const LABELS = {sichtung: 'Sichtung entscheiden', rueckfrage: 'Rückfrage beantworten', dringlicher_rueckruf: 'Dringlicher Rückruf offen', doku: 'Dokumentation fehlt', freigabe: 'Dokumentation freigeben',
  diagnosen: 'Diagnosen bestätigen', leistungen: 'Leistungen bestätigen', brief: 'Arztbrief freigeben', d_bericht: 'D-Bericht erstellen bzw. freigeben (simuliert)', protokoll: 'Eingriffsprotokoll freigeben',
  folgeplanung: 'Folgetermin aus dem Diktat übernehmen', post: 'Post', anfrage: 'Anfrage', bescheinigung: 'Bescheinigung im Entwurf', antwort: 'Antwort von Dr. Demo', aufgabe: 'Aufgabe',
  wartezimmer: 'Wartet lange', recall: 'Recall', no_show: 'Nicht angekommen', pruefung: 'Ärztliche Prüfung', regel: 'Vor dem Termin klären', verordnung: 'Verordnung anlegen',
  sperrzeit_entfernt: 'Sperrzeit entfernt', sperrzeit: 'Termin in Sperrzeit verschieben', abwesenheit_angelegt: 'Abwesenheit eingetragen', cave_zurueckgenommen: 'CAVE-Eintrag zurückgenommen'};
const FIELD_LABEL = {site: 'Stelle', side: 'Seite', route: 'Zugang', preparation: 'Präparat', batch: 'Charge', dose: 'Dosis', consent: 'Aufklärung', asepsis: 'Asepsis', glucoseHint: 'BZ-Hinweis', note: 'Notiz',
  device: 'Gerät', impulses: 'Impulse', energy: 'Energie', frequency: 'Frequenz', session: 'Sitzung'};
// Sortierschlüssel der Frist: „HH:MM“ (heute), „JJJJ-MM-TT HH:MM“ und ISO-Stempel vergleichbar machen.
const dueKey = (due, today) => { const d = String(due ?? ''); return /^\d{2}:\d{2}$/.test(d) ? `${today} ${d}` : d.replace('T', ' '); };
const byRank = today => (x, y) => x.rank - y.rank || Number(y.overdue) - Number(x.overdue) || Number(y.fromEarlierDay) - Number(x.fromEarlierDay) || dueKey(x.due, today).localeCompare(dueKey(y.due, today));
const createdToday = (stamp, today) => String(stamp ?? '').slice(0, 10) === today;

// „Offen bei mir“ einer Rolle: nur handlungsbedürftige Einträge (Zähler = Zeilen, R13 Schleife 2 RA2-5).
export function openFor(state, role, opts = {}) { return openAndNotices(state, role, opts).open; }
// Handlungsbedürftige Einträge (open) und reine Hinweise (notices, info: true) einer Rolle.
export function openAndNotices(state, role, {now = null} = {}) {
  const {n, today, patients, name} = ctxOf(state, now);
  const items = [];
  const add = (kind, extra) => items.push({kind, rank: RANKS[role][kind], label: LABELS[kind], overdue: false, fromEarlierDay: false, ...extra});
  const apptRef = a => ({appointmentId: a.id, patientId: a.patientId, name: name(a.patientId), due: `${a.date} ${a.start}`, fromEarlierDay: a.date < today});
  if (role === 'doctor') {
    // R13 Schleife 2 (RA2-9): überschrittene Sichtungsfrist als overdue.
    for (const x of sightingItems(state, name)) add('sichtung', {ref: x.intakeId, patientId: x.patientId, name: name(x.patientId), appointmentId: x.appointmentId, due: x.due, priority: x.urgent ? 'dringlich' : null,
      overdue: minutesOf(x.due) !== null && minutesOf(x.due) < n.minutes});
    for (const q of list(state.questions).filter(q => q.status === 'offen' && q.to === 'doctor')) add('rueckfrage', {ref: q.id, patientId: q.patientId, name: name(q.patientId), appointmentId: q.appointmentId ?? null, due: q.askedAt});
    // R13 Schleife 1: ärztliche Prüfung ohne Sichtung und eigene Aufgaben – „Offen bei mir“ kommt vollständig vom Server.
    const sighted = new Set(items.filter(x => x.kind === 'sichtung').map(x => x.ref));
    for (const t of list(state.tasks).filter(t => open(t) && roleOfUser(state, t.assigneeId) === 'doctor')) {
      if (SIGHT_ONLY(t)) continue;
      if (t.portalTask === 'doctor') { if (!t.intakeId || !sighted.has(t.intakeId)) add('pruefung', {ref: t.intakeId ?? t.id, taskId: t.id, patientId: t.patientId ?? null, name: name(t.patientId) ?? t.callerName ?? null, due: t.dueTime || null, label: t.title}); continue; }
      const due = taskDue(state, t, today, n);
      if (!due) continue;
      add('aufgabe', {ref: t.id, taskId: t.id, patientId: t.patientId ?? null, name: name(t.patientId) ?? t.callerName ?? null, appointmentId: t.appointmentId ?? null, due: t.dueDate ? `${t.dueDate}${t.dueTime ? ` ${t.dueTime}` : ''}` : t.dueTime || null, overdue: due.overdue || due.late, label: t.title, priority: t.priority === 'dringlich' ? 'dringlich' : null});
    }
    // Regel „Zuerst ausschließen“ einer bestätigten Voranamnese zu einem heutigen Termin (z. B. PR8), außer erledigt per Rückfrage.
    const resolved = resolvedRules(state);
    const listedIntakes = new Set(items.filter(x => ['sichtung', 'pruefung'].includes(x.kind)).map(x => x.ref));
    for (const a of list(state.appointments).filter(a => a.date === today && !['cancelled', 'completed', 'aftercare'].includes(a.status))) {
      const intake = prepIntakeOf(state, a.id);
      if (!intake || !isConfirmedPrep(intake) || listedIntakes.has(intake.id)) continue;
      let st = null;
      try { st = doctorStatement(intake); } catch { st = null; }
      if (!st?.needed) continue;
      const rules = st.rules.map(r => r.id).filter(id => !resolved[a.id]?.[id]);
      if (!rules.length) continue;
      add('regel', {ref: `${a.id}:${rules.join(',')}`, appointmentId: a.id, patientId: a.patientId, name: name(a.patientId), due: `${a.date} ${a.start}`, rules, intakeId: intake.id,
        label: rules.map(id => DOCTOR_RULE_SHORT[id] || id).join('; ')});
    }
    // Folgerezept aus einer Anfrage: Verordnung anlegen bzw. freigeben, signieren, ausgeben (RA1-2, RA2-19).
    const requestRx = new Set();
    for (const r of list(state.practiceRequests).filter(r => r.status === 'entschieden')) {
      const stage = requestStage(state, r);
      const rx = r.prescriptionId ? list(state.prescriptions).find(p => p.id === r.prescriptionId && p.status !== 'storniert') : null;
      if (rx) requestRx.add(rx.id);
      if (stage === 'verordnung_anlegen') add('verordnung', {ref: r.id, patientId: r.patientId, name: name(r.patientId), due: r.decision?.at ?? null, label: r.kind === 'rezept' ? 'Folgerezept anlegen (Anfrage)' : 'Überweisung anlegen (Anfrage)'});
      else if (stage === 'verordnung_freigeben') add('verordnung', {ref: r.id, patientId: r.patientId, name: name(r.patientId), due: r.decision?.at ?? null, prescriptionId: rx?.id ?? r.prescriptionId ?? null, prescriptionStatus: rx?.status ?? null,
        label: r.kind === 'rezept' ? prescriptionStageLabel(rx, {request: true}) : 'Überweisung freigeben'});
    }
    // Verordnungen ohne Anfrage (Entwurf mit Position, freigegeben, signiert) – RA2-5.
    for (const x of openPrescriptions(state).filter(x => !requestRx.has(x.id) && !x.requestId))
      add('verordnung', {ref: x.id, prescriptionId: x.id, prescriptionStatus: x.status, appointmentId: x.appointmentId, patientId: x.patientId, name: name(x.patientId), due: x.createdAt ?? null, label: prescriptionStageLabel(x)});
    // Hinweise (nur zur Kenntnis): von der Schwester entfernte bzw. eingetragene Abwesenheit oder OP-Tag, zurückgenommener CAVE-Eintrag (heute).
    for (const b of list(state.settings?.scheduling?.removedBlocks).filter(b => createdToday(b.removedAt, today) && roleOfUser(state, b.removedBy) !== 'doctor'))
      add('sperrzeit_entfernt', {ref: b.id, info: true, due: b.removedAt, label: `${b.kind === 'op' ? 'OP-Tag' : 'Abwesenheit'} ${b.date.slice(8, 10)}.${b.date.slice(5, 7)}. entfernt: ${b.removedReason ?? b.reason ?? ''}`.trim()});
    for (const b of list(state.settings?.scheduling?.blocked).filter(b => ['abwesenheit', 'op'].includes(b.kind) && createdToday(b.createdAt, today) && roleOfUser(state, b.createdBy) === 'mfa'))
      add('abwesenheit_angelegt', {ref: b.id, info: true, due: b.createdAt, label: `${b.kind === 'op' ? 'OP-Tag' : 'Abwesenheit'} ${b.date.slice(8, 10)}.${b.date.slice(5, 7)}. ${b.start}–${b.end} eingetragen (Schwester): ${b.reason ?? ''}`.trim()});
    for (const p of list(state.patients)) for (const a of list(p.alerts).filter(a => a.retired && createdToday(a.retired.at, today) && roleOfUser(state, a.retired.by) === 'mfa'))
      add('cave_zurueckgenommen', {ref: a.id, info: true, patientId: p.id, name: p.name, due: a.retired.at, label: `CAVE-Eintrag zurückgenommen (Schwester): ${a.label}`});
    for (const t of list(state.tasks).filter(t => open(t) && t.priority === 'dringlich' && t.doctorNotice)) add('dringlicher_rueckruf', {ref: t.id, patientId: t.patientId ?? null, name: name(t.patientId) ?? t.callerName ?? null, due: t.dueTime || null, info: true, priority: 'dringlich'});
    for (const a of list(state.appointments)) {
      if (a.status === 'cancelled' || a.date > today) continue;
      const doc = docOf(state, a.id);
      const begun = ['in_consultation', 'aftercare'].includes(a.status) || (a.date < today && STARTED.includes(a.status));
      if (begun && !doc) add('doku', apptRef(a));
      else if (doc && doc.status !== 'approved') add('freigabe', {...apptRef(a), ref: doc.id});
      if (a.status === 'aftercare') {
        const unfall = a.billingRoute?.routeType === 'unfall';
        if (!(a.diagnosesVersion > 0)) add('diagnosen', apptRef(a));
        if (!unfall && !list(state.billing).some(b => b.appointmentId === a.id)) add('leistungen', apptRef(a));
        if (a.followUpProposal?.status === 'vorschlag') add('folgeplanung', {...apptRef(a), ref: a.followUpProposal.id});
      }
      if (a.billingRoute?.routeType === 'unfall' && CONTACTED.includes(a.status) && !reportApproved(state, a.id)) {
        const d = accidentDeadline(state, a, today);
        // R13 Schleife 2 (RA2-2): überschrittene Meldefrist steht oben und heißt so.
        add('d_bericht', {...apptRef(a), dueBy: d.dueBy, overdue: d.overdue, daysOver: d.daysOver, reportId: d.reportId,
          ...(d.overdue ? {rank: RANKS.doctor.d_bericht_frist, priority: 'frist', label: `D-Bericht überfällig · Frist ${germanDate(d.dueBy)}`} : {})});
      }
    }
    for (const l of list(state.letters).filter(l => l.status !== 'approved')) add('brief', {ref: l.id, appointmentId: l.appointmentId, patientId: l.patientId, name: name(l.patientId)});
    for (const p of list(state.procedures).filter(p => p.status === 'entwurf')) {
      const changed = p.changedAfterApproval;
      add('protokoll', {ref: p.id, appointmentId: p.appointmentId, patientId: p.patientId, name: name(p.patientId),
        ...(changed ? {changedAfterApproval: changed, label: `Eingriffsprotokoll nach Freigabe geändert (${list(changed.fields).map(f => FIELD_LABEL[f] ?? f).join(', ') || 'Felder'})`} : {})});
    }
    for (const m of list(state.mail).filter(m => m.patientId && !m.acknowledged)) add('post', {ref: m.id, patientId: m.patientId, name: name(m.patientId), due: m.receivedAt, label: `Post zur Kenntnis: ${m.title}`});
    for (const r of list(state.practiceRequests).filter(r => r.status === 'offen')) add('anfrage', {ref: r.id, patientId: r.patientId, name: name(r.patientId), due: r.createdAt, priority: r.urgent ? 'dringlich' : null, label: r.kind === 'rezept' ? 'Rezeptanfrage entscheiden' : 'Überweisungsanfrage entscheiden'});
    // Leere Entwürfe (RA2-4) sind kein offener Punkt.
    for (const c of list(state.certificates).filter(c => c.status === 'entwurf' && !isEmptyCertificate(c))) add('bescheinigung', {ref: c.id, appointmentId: c.appointmentId, patientId: c.patientId, name: name(c.patientId), label: c.kind === 'au' ? 'AU im Entwurf' : c.kind === 'auftrag' ? 'Auftrag im Entwurf' : 'Überweisung im Entwurf'});
  } else {
    const tomorrow = nextPracticeDay(today);
    for (const t of list(state.tasks).filter(t => open(t) && roleOfUser(state, t.assigneeId) === 'mfa')) {
      if (t.priority === 'dringlich') { add('dringlicher_rueckruf', {ref: t.id, patientId: t.patientId ?? null, name: name(t.patientId) ?? t.callerName ?? null, due: t.dueTime || null, priority: 'dringlich', label: t.title, callback: true, phone: t.callbackPhone ?? patients.get(t.patientId)?.phone ?? null}); continue; }
      const base = {ref: t.id, patientId: t.patientId ?? null, name: name(t.patientId) ?? t.callerName ?? null, label: t.title};
      // R13 Schleife 2 (RM2-1): Voranamnesen künftiger Termine nach hinten; nach dem nächsten Praxistag gebündelt.
      const appt = isPrepTask(t) ? taskAppointmentOf(state, t) : null;
      if (appt && !t.dueDate && appt.date > today) {
        const later = appt.date > tomorrow;
        add('aufgabe', {...base, appointmentId: appt.id, appointmentDate: appt.date, due: `${appt.date} ${appt.start}`, rank: later ? 7 : 5, ...(later ? {group: 'voranamnesen_spaeter'} : {})});
        continue;
      }
      // Abschlussprüfung R13 Schleife 2: Eine offene Sichtung ist immer Handlungsbedarf – auch wenn ihre Frist erst am
      // nächsten Praxistag endet (Meldung nach Sprechzeit). Sonst fehlte sie in „Für mich offen“ (sicherheitsrelevant).
      if (SIGHT_ONLY(t)) {
        const sd = taskDue(state, t, today, n);
        add('aufgabe', {...base, ...(t.appointmentId ? {appointmentId: t.appointmentId} : {}), due: t.dueDate ? `${t.dueDate}${t.dueTime ? ` ${t.dueTime}` : ''}` : t.dueTime || null,
          overdue: Boolean(sd && (sd.overdue || sd.late)), rank: 1.5, waitingFor: 'doctor'});
        continue;
      }
      const due = taskDue(state, t, today, n);
      if (!due) continue;
      const late = due.overdue || due.late;
      const callback = CALLBACK(t);
      // Integration Schleife 1 (DR2-3): „Sichtung wartet auf Dr. Demo“ direkt nach dringlichen Rückrufen (Rang 1,5); Schritt liegt beim Arzt.
      const rank = SIGHT_ONLY(t) ? 1.5 : callback ? (late || t.suggestion?.kind === 'eskalation' ? 2 : 3) : late ? 2.5 : 3;
      add('aufgabe', {...base, ...(appt ? {appointmentId: appt.id} : t.appointmentId ? {appointmentId: t.appointmentId} : {}), due: t.dueDate ? `${t.dueDate}${t.dueTime ? ` ${t.dueTime}` : ''}` : t.dueTime || null, overdue: late, rank,
        ...(SIGHT_ONLY(t) ? {waitingFor: 'doctor'} : {}), ...(callback ? {callback: true} : {})});
    }
    for (const q of list(state.questions)) {
      if (q.status === 'offen' && q.to === 'mfa') add('antwort', {ref: q.id, patientId: q.patientId, name: name(q.patientId), appointmentId: q.appointmentId ?? null, due: q.askedAt, label: 'Rückfrage von Dr. Demo'});
      // R13 Schleife 1 (RM1-4): Arztantwort bleibt, bis die Schwester sie zur Kenntnis nimmt (acknowledgeAnswer), ohne 24-h-Grenze.
      // Schleife 2 (RM2-3): mit Folgeaktion (followUp).
      else if (q.status === 'beantwortet' && q.to === 'doctor' && q.answer && !q.answer.acknowledged) {
        const followUp = answerFollowUp(state, q);
        add('antwort', {ref: q.id, patientId: q.patientId, name: name(q.patientId), appointmentId: q.appointmentId ?? null, due: q.answer.at,
          label: `Dr. Demo: ${[q.answer.choice, q.answer.text].filter(Boolean).join(' – ')}`, ...(followUp ? {followUp} : {})});
      }
    }
    for (const w of waitingRoom(state, {now}).filter(w => w.warn)) add('wartezimmer', {ref: w.appointmentId, appointmentId: w.appointmentId, patientId: w.patientId, name: w.name, label: `Wartet seit ${w.waitedMinutes} min`});
    for (const m of list(state.mail).filter(m => !m.patientId)) add('post', {ref: m.id, due: m.receivedAt, label: `Post zuordnen: ${m.title}`});
    for (const b of blockedAppointments(state)) add('sperrzeit', {ref: b.appointmentId, appointmentId: b.appointmentId, patientId: b.patientId, name: b.name, due: `${b.date} ${b.start}`, label: `Termin in Sperrzeit: ${b.reason}`});
    for (const r of list(state.practiceRequests).filter(r => r.status === 'entschieden' && requestStage(state, r) === 'ausgabe')) add('anfrage', {ref: r.id, patientId: r.patientId, name: name(r.patientId), label: `${r.kind === 'rezept' ? 'Rezept' : 'Überweisung'}: ${r.decision?.value ?? ''}`});
    // Integration Schleife 1 (RJ1-02): Ein Recall mit offener Folgetermin-Aufgabe steht nur einmal da – als Recall (Zeitraum, überfällig);
    // die Aufgabenzeile desselben Auftrags entfällt.
    for (const r of recallList(state, {now}).filter(r => r.due !== 'bald')) {
      const dup = r.taskId ? items.findIndex(x => x.kind === 'aufgabe' && x.ref === r.taskId) : -1;
      if (dup >= 0) items.splice(dup, 1);
      add('recall', {ref: r.followUpId, taskId: r.taskId ?? null, patientId: r.patientId, name: r.name, due: r.window.from, overdue: r.due === 'ueberfaellig', ...(r.due === 'ueberfaellig' ? {rank: 4} : {})});
    }
    for (const a of list(state.appointments).filter(a => a.status === 'booked' && a.date === today && startPassed(state, a, now))) add('no_show', apptRef(a));
  }
  const sorted = items.sort(byRank(today));
  return {open: sorted.filter(x => !x.info), notices: sorted.filter(x => x.info)};
}
