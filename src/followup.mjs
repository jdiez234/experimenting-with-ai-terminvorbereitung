// Folgetermin-Aufträge (Vertrag: docs/API.md, Seed v7). Delegation aus applyAction über ctx wie Telefon und
// Übergabe. Ohne node:-Importe. Ein Auftrag ist eine organisatorische Vereinbarung: Zeitraum und Vorbereitung
// legt die Ärztin fest; Vorlagen (settings.followUpTemplates) sind Demo-Auswahlhilfen, keine medizinischen
// Kontrollintervalle. Es gibt nie eine scheinbar erfolgreiche Buchung ohne Termin.
import {checkSlot, minutesOf, nowOf, parseIsoDate} from './scheduling.mjs';

export const FOLLOWUP_ACTIONS = Object.freeze(['createFollowUp', 'bookFollowUp', 'updateFollowUp', 'linkFollowUp']);
export const FOLLOWUP_STATUSES = Object.freeze(['offen', 'gebucht', 'wartet-auf-patient', 'kein-termin', 'erledigt', 'abgebrochen', 'nicht-vorgesehen']);
// none: ausdrückliche ärztliche Entscheidung „kein Folgetermin vorgesehen“ (kein Termin, keine Aufgabe).
export const FOLLOWUP_MODES = Object.freeze(['book', 'delegate', 'patient-contacts', 'none']);
// Offene Zustände: Auftrag braucht noch einen Termin. Entschieden: gebucht, erledigt, abgebrochen, nicht vorgesehen.
export const FOLLOWUP_OPEN = Object.freeze(['offen', 'wartet-auf-patient', 'kein-termin']);
export const FOLLOWUP_SETTLED = Object.freeze(['gebucht', 'erledigt', 'abgebrochen', 'nicht-vorgesehen']);
const FOLLOWUP_CLOSED = ['erledigt', 'abgebrochen', 'nicht-vorgesehen'];
// Nur die Arztrolle: Auftrag abbrechen oder „nicht vorgesehen“ festhalten (Anlegen ohnehin nur Arzt).
const DOCTOR_STATUSES = ['abgebrochen', 'nicht-vorgesehen'];
export const TEMPLATE_NOTE = 'Demo-Vorlage; medizinische Vorgaben trifft der Arzt';
const UPDATE_STATUSES = ['kein-termin', 'wartet-auf-patient', 'offen', 'erledigt', 'abgebrochen', 'nicht-vorgesehen'];
const MAX_PREP = 10;
const MAX_PREP_LENGTH = 120;
const MAX_NOTE = 300;
const MAX_TEAM_NOTE = 500;
const MAX_WINDOW_DAYS = 366;
const MAX_TOKENS = 20;
const DEFAULT_ASSIGNEE = 'mfa-1';
export const FOLLOWUP_SOURCE = 'followup';

// Demo-Vorlagen. windowChoices sind organisatorische Auswahlhilfen relativ zum Bezugskontakt (Tage von/bis),
// ausdrücklich keine Kontrollintervalle; „eigener Zeitraum“ hat keine Tage (die Ärztin gibt ihn an).
const CHOICES = Object.freeze([
  Object.freeze({key: 'ca-2-wochen', label: 'in etwa 2 Wochen', days: Object.freeze([12, 16])}),
  Object.freeze({key: 'ca-6-wochen', label: 'in etwa 6 Wochen', days: Object.freeze([39, 45])}),
  Object.freeze({key: 'eigener-zeitraum', label: 'eigener Zeitraum', days: null})
]);
const template = (id, label, typeId, prep, teamHint) => Object.freeze({id, label, typeId, demo: true, note: TEMPLATE_NOTE, prep: Object.freeze(prep), ...(teamHint ? {teamHint} : {}), windowChoices: CHOICES});
export const DEMO_FOLLOWUP_TEMPLATES = Object.freeze([
  template('verlaufskontrolle', 'Verlaufskontrolle', 'followup', ['Versichertenkarte'], 'Zeitraum laut ärztlicher Angabe im Auftrag.'),
  template('befundgespraech', 'Befundgespräch', 'findings', ['Versichertenkarte', 'Externe Befunde, falls noch nicht in der Praxis'], 'Vor dem Termin prüfen, ob die Befunde vorliegen.'),
  template('injektion', 'Injektionsfolgetermin', 'injection', ['Versichertenkarte', 'Aktuelle Medikamentenliste'], 'Ärztliche Planung im Auftrag beachten.'),
  // Eine Quelle der Wahrheit: Terminart postop; Vorbereitung entspricht APPOINTMENT_TYPES.postop.prep (src/seed.mjs).
  template('postoperativ', 'Wundkontrolle / postoperative Kontrolle', 'postop', ['OP-Bericht oder Entlassbrief liegt vor', 'Wundkontrolle und Fadenzug laut Entlassbrief', 'Thromboseprophylaxe und Belastungsvorgabe laut Entlassbrief'], 'Vorbereitung und Zeitraum stammen aus der ärztlichen Vorgabe des Falls (Demo-Annahme).'),
  template('video', 'Videosprechstunde', 'video', ['Gerät mit Kamera und Mikrofon', 'Ruhiger Ort; Zugangsdaten folgen durch das Team'], 'Zugangsdaten verschickt das Team; kein Versand aus dem Prototyp.')
]);

// ---------------------------------------------------------------- Idempotenz (clientToken)

// Ein Token je Absicht (1–64 Zeichen). Termine speichern ihn als clientToken (Buchung) bzw. clientTokens (Änderungen).
export function clientTokenOf(value, fail, {required = false} = {}) {
  if (value === undefined && !required) return null;
  if (typeof value !== 'string' || !/^[A-Za-z0-9._:-]{1,64}$/.test(value)) fail('clientToken muss 1 bis 64 Zeichen (Buchstaben, Ziffern, . _ : -) haben', 400, 'INVALID_PAYLOAD');
  return value;
}
export const appointmentByToken = (s, token) => (token ? (s.appointments ?? []).find(a => a.clientToken === token || (a.clientTokens ?? []).includes(token)) ?? null : null);
export function rememberToken(appointment, token) {
  if (!token) return;
  appointment.clientTokens = [...(appointment.clientTokens ?? []), token].slice(-MAX_TOKENS);
}

// ---------------------------------------------------------------- Ableitungen

const germanDate = iso => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
export const windowLabel = window => (window.from === window.to ? germanDate(window.from) : `${germanDate(window.from)}–${germanDate(window.to)}`);
const typeLabelOf = (s, typeId) => (s.settings.appointmentTypes ?? []).find(t => t.id === typeId)?.label ?? typeId;
export const followUpTaskTitle = (s, f) => `Folgetermin vereinbaren: ${typeLabelOf(s, f.typeId)}, ${windowLabel(f.window)}`;

// Abgeleitete Felder für GET /api/state: gebuchter Termin (Kurzform) und stale (gebuchter Termin abgesagt).
export function followUpDerived(state, f) {
  const a = f.bookedAppointmentId ? (state.appointments ?? []).find(x => x.id === f.bookedAppointmentId) : null;
  return {
    ...f,
    appointment: a ? {id: a.id, date: a.date, start: a.start, end: a.end, type: a.type, status: a.status, roomId: a.roomId, assistantId: a.assistantId} : null,
    stale: Boolean(a && a.status === 'cancelled'),
    // R13 Schleife 1 (RM1-H1): freie Zeiten frühestens ab dem Demotag; Zeitraum ganz vorbei → „Zeitraum verstrichen – freie Zeiten ab heute“.
    ...(f.window?.from ? {searchFrom: f.window.from > state.settings.demoDate ? f.window.from : state.settings.demoDate, windowElapsed: Boolean(f.window.to && f.window.to < state.settings.demoDate)} : {})
  };
}

// updateTask: Eine Folgetermin-Aufgabe ist erst erledigt, wenn ihr Auftrag gebucht, erledigt oder abgebrochen ist.
export function followUpTaskGuard(s, task, status, fail) {
  if (task.kind !== 'followup' || status !== 'done') return;
  const f = (s.followUps ?? []).find(x => x.id === task.followUpId);
  if (f && !FOLLOWUP_SETTLED.includes(f.status)) fail(`Der Folgetermin-Auftrag ist noch ${f.status}. Erst buchen, „kein Termin“ mit Zuständigkeit festhalten oder ärztlich abbrechen.`, 409, 'FOLLOWUP_OPEN');
}

const historyEntry = (ctx, from, to, note) => ({at: ctx.at, actorId: ctx.userId, from, to, ...(note ? {note} : {})});

function ensureTask(s, ctx, f, {reopen = true} = {}) {
  if (!Array.isArray(s.tasks)) s.tasks = [];
  const existing = f.taskId ? s.tasks.find(t => t.id === f.taskId) : null;
  if (existing) {
    if (reopen && existing.status === 'done') existing.status = 'open';
    if (f.assigneeId) existing.assigneeId = f.assigneeId;
    existing.title = followUpTaskTitle(s, f);
    return existing;
  }
  // Fälligkeit als Datum (MFA-Review R2/O5): Beginn des ärztlichen Zeitraums; bei „Patient meldet sich“ zum Nachhalten.
  const task = {
    id: ctx.id('task'), patientId: f.patientId, title: followUpTaskTitle(s, f), assigneeId: f.assigneeId ?? DEFAULT_ASSIGNEE,
    status: 'open', dueTime: '', dueDate: f.window?.from ?? null, createdAt: ctx.at, kind: 'followup', followUpId: f.id, source: FOLLOWUP_SOURCE
  };
  s.tasks.push(task);
  f.taskId = task.id;
  return task;
}
const closeTask = (s, f) => {
  const task = f.taskId ? (s.tasks ?? []).find(t => t.id === f.taskId) : null;
  if (task) task.status = 'done';
};

// Absage eines Termins aus einem Auftrag (Kalender oder Telefon): Auftrag zurück auf offen, Aufgabe wieder offen.
export function onAppointmentCancelled(s, ctx, appointment) {
  if (!appointment.followUpId) return null;
  const f = (s.followUps ?? []).find(x => x.id === appointment.followUpId);
  if (!f || f.bookedAppointmentId !== appointment.id || f.status !== 'gebucht') return null;
  const reasonText = {patient: 'vom Patienten abgesagt', praxis: 'von der Praxis abgesagt', 'nicht-erschienen': 'Patient nicht erschienen', sonstiges: 'abgesagt (sonstiger Grund)'}[appointment.cancelReason] ?? 'Termin abgesagt';
  f.history.push(historyEntry(ctx, f.status, 'offen', `Termin ${appointment.date} ${appointment.start}: ${reasonText}`));
  f.status = 'offen';
  f.updatedAt = ctx.at;
  ensureTask(s, ctx, f);
  return 'Folgetermin-Auftrag wieder offen; Aufgabe für das Team geöffnet.';
}

// Verschiebung: Verknüpfung bleibt, Historie nennt alten und neuen Zeitpunkt.
export function onAppointmentMoved(s, ctx, appointment, before) {
  if (!appointment.followUpId || (before.date === appointment.date && before.start === appointment.start)) return;
  const f = (s.followUps ?? []).find(x => x.id === appointment.followUpId);
  if (!f || f.bookedAppointmentId !== appointment.id) return;
  f.history.push(historyEntry(ctx, f.status, f.status, `Termin verschoben von ${germanDate(before.date)} ${before.start} auf ${germanDate(appointment.date)} ${appointment.start}`));
  f.updatedAt = ctx.at;
}

// ---------------------------------------------------------------- Eingaben

function windowOf(s, ctx, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !['from', 'to'].includes(k))) ctx.fail('window muss {from, to} sein', 400, 'INVALID_WINDOW');
  const from = parseIsoDate(value.from);
  const to = parseIsoDate(value.to);
  if (!from || !to) ctx.fail('Zeitraum: Datum als JJJJ-MM-TT angeben', 400, 'INVALID_WINDOW');
  if (value.from > value.to) ctx.fail('Zeitraum: Beginn liegt nach dem Ende', 400, 'INVALID_WINDOW');
  if (value.from < s.settings.demoDate) ctx.fail('Zeitraum beginnt vor dem Demotag', 400, 'INVALID_WINDOW');
  if ((to.time - from.time) / 86400000 > MAX_WINDOW_DAYS) ctx.fail('Zeitraum ist zu lang', 400, 'INVALID_WINDOW');
  return {from: value.from, to: value.to};
}
function prepOf(ctx, value, fallback) {
  if (value === undefined) return [...(fallback ?? [])];
  if (!Array.isArray(value) || value.length > MAX_PREP || value.some(x => typeof x !== 'string' || !x.trim() || x.trim().length > MAX_PREP_LENGTH)) ctx.fail(`prep: höchstens ${MAX_PREP} Einträge mit je 1 bis ${MAX_PREP_LENGTH} Zeichen`, 400, 'INVALID_PAYLOAD');
  return value.map(x => x.trim());
}
const assigneeOf = (s, ctx, value) => (value === undefined || value === null ? null : ctx.find(s.users, value, 'Verantwortliche Person').id);
const optionalText = (ctx, value, label, max) => (value === undefined || value === '' ? null : ctx.text(value, label, max));

// ---------------------------------------------------------------- Buchung

// Bucht einen Termin für den Auftrag (Kanal followup) und setzt ihn auf gebucht. Konflikte werfen 409; da
// applyAction auf einer Kopie arbeitet, bleibt dann nichts gespeichert (auch kein neu angelegter Auftrag).
function bookFor(s, ctx, f, slot, token) {
  if (!slot || typeof slot !== 'object' || Array.isArray(slot)) ctx.fail('slot muss {date, start, roomId?, assistantId?} sein', 400, 'INVALID_PAYLOAD');
  const now = nowOf(s, ctx.at);
  // R13 Schleife 1 (RM1-H1): Folgetermin und Recall nie vor der Demo-Jetztzeit.
  if (parseIsoDate(slot.date) && minutesOf(slot.start) !== null && (slot.date < now.date || (slot.date === now.date && minutesOf(slot.start) < now.minutes)))
    ctx.fail(`Diese Zeit liegt vor jetzt (${germanDate(slot.date)} ${slot.start}). Bitte eine Zeit ab heute wählen.`, 409, 'PAST_SLOT');
  // Raum und Schwester frei wählen, falls nicht angegeben; verbindlich ist die anschließende Serverprüfung.
  const pick = parseIsoDate(slot.date) && typeof slot.start === 'string'
    ? checkSlot(s, {date: slot.date, start: slot.start, typeId: f.typeId, patientId: f.patientId, roomId: slot.roomId ?? null, assistantId: slot.assistantId ?? null, channel: 'followup', now})
    : {};
  const a = {
    id: ctx.id('appt'), patientId: f.patientId, date: slot.date, start: slot.start, type: f.typeId,
    assistantId: slot.assistantId ?? pick.assistantId ?? DEFAULT_ASSIGNEE, roomId: slot.roomId ?? pick.roomId ?? s.resources.rooms[0]?.id,
    status: 'booked', notes: 'Folgetermin aus Auftrag', followUpId: f.id, clientToken: token
  };
  ctx.validateAppointment(s, a, undefined, {channel: 'followup', now});
  s.appointments.push(a);
  const outside = a.date < f.window.from || a.date > f.window.to;
  f.history.push(historyEntry(ctx, f.status, 'gebucht', `Termin am ${germanDate(a.date)} um ${a.start}${outside ? ' (außerhalb des Zeitraums)' : ''}`));
  f.status = 'gebucht';
  f.bookedAppointmentId = a.id;
  f.updatedAt = ctx.at;
  closeTask(s, f);
  return {appointment: a, outside};
}

// ---------------------------------------------------------------- Aktionen

export function applyFollowUpAction(s, ctx, type, p = {}) {
  if (!Array.isArray(s.followUps)) s.followUps = [];
  switch (type) {
    case 'createFollowUp': {
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['appointmentId', 'templateId', 'typeId', 'reason', 'window', 'targetDate', 'prep', 'teamNote', 'mode', 'assigneeId', 'clientToken', 'slot', 'preference'], 'createFollowUp');
      // Tageszeitwunsch (MFA-Review O7): bleibt am Auftrag und wird beim Buchen aus der Aufgabe vorbelegt.
      if (p.preference !== undefined && (!p.preference || typeof p.preference !== 'object' || Array.isArray(p.preference) || Object.keys(p.preference).some(k => k !== 'daypart') || (p.preference.daypart !== undefined && !['vormittags', 'nachmittags'].includes(p.preference.daypart)))) ctx.fail('preference akzeptiert nur daypart vormittags|nachmittags', 400, 'INVALID_PAYLOAD');
      const token = clientTokenOf(p.clientToken, ctx.fail, {required: p.slot !== undefined});
      const repeated = token ? s.followUps.find(f => f.clientToken === token) : null;
      if (repeated) {
        return {patientId: repeated.patientId, message: 'Folgetermin-Auftrag bereits angelegt (wiederholte Anfrage); nichts Neues angelegt.',
          extra: {followUpId: repeated.id, repeated: true, ...(repeated.bookedAppointmentId ? {appointmentId: repeated.bookedAppointmentId} : {})}};
      }
      if (p.slot !== undefined && p.mode !== 'book') ctx.fail('slot ist nur mit mode book zulässig', 400, 'INVALID_PAYLOAD');
      if (p.slot !== undefined && appointmentByToken(s, token)) ctx.fail('clientToken gehört zu einem anderen Vorgang', 409, 'CLIENT_TOKEN_CONFLICT');
      const a = ctx.find(s.appointments, p.appointmentId, 'Termin');
      if (a.status === 'cancelled') ctx.fail('Termin ist abgesagt', 409, 'APPOINTMENT_CANCELLED');
      const templates = s.settings.followUpTemplates ?? DEMO_FOLLOWUP_TEMPLATES;
      const tpl = p.templateId === undefined ? null : templates.find(t => t.id === p.templateId) ?? ctx.fail('Unbekannte Vorlage', 400, 'INVALID_TEMPLATE');
      const typeId = p.typeId ?? tpl?.typeId;
      if (!(s.settings.appointmentTypes ?? []).some(t => t.id === typeId)) ctx.fail('Terminart unbekannt', 400, 'INVALID_PAYLOAD');
      if (!FOLLOWUP_MODES.includes(p.mode)) ctx.fail(`mode muss ${FOLLOWUP_MODES.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const reason = ctx.text(p.reason, p.mode === 'none' ? 'Begründung' : 'Anlass', 200);
      // „Kein Folgetermin vorgesehen“ braucht keinen Zeitraum; ohne Angabe gilt der Tag des Bezugskontakts bzw. Demotag.
      const fallbackDay = a.date > s.settings.demoDate ? a.date : s.settings.demoDate;
      const window = p.mode === 'none' && p.window === undefined ? {from: fallbackDay, to: fallbackDay} : windowOf(s, ctx, p.window);
      if (p.targetDate !== undefined && (!parseIsoDate(p.targetDate) || p.targetDate < window.from || p.targetDate > window.to)) ctx.fail('Wunschdatum muss im Zeitraum liegen', 400, 'INVALID_WINDOW');
      const assigneeId = assigneeOf(s, ctx, p.assigneeId) ?? (['book', 'none'].includes(p.mode) ? null : DEFAULT_ASSIGNEE);
      const status = {'patient-contacts': 'wartet-auf-patient', none: 'nicht-vorgesehen'}[p.mode] ?? 'offen';
      const f = {
        id: ctx.id('followup'), patientId: a.patientId, appointmentId: a.id, ...(tpl ? {templateId: tpl.id} : {}), typeId, reason, window, ...(p.preference?.daypart ? {preference: {daypart: p.preference.daypart}} : {}),
        ...(p.targetDate !== undefined ? {targetDate: p.targetDate} : {}), prep: prepOf(ctx, p.prep, tpl?.prep),
        ...(optionalText(ctx, p.teamNote, 'Hinweis für das Team', MAX_TEAM_NOTE) ? {teamNote: p.teamNote.trim()} : {}),
        ...(assigneeId ? {assigneeId} : {}), mode: p.mode, status, history: [historyEntry(ctx, null, status, 'Auftrag angelegt')],
        ...(token ? {clientToken: token} : {}), createdBy: ctx.userId, createdAt: ctx.at, updatedAt: ctx.at
      };
      s.followUps.push(f);
      if (p.mode === 'none') return {patientId: a.patientId, message: 'Ärztlich festgehalten: kein Folgetermin vorgesehen.', extra: {followUpId: f.id}};
      // Delegation und „Patient meldet sich“ erhalten eine Aufgabe mit Fälligkeit (Nachhalten), damit nichts unbemerkt veraltet.
      if (p.mode === 'delegate' || p.mode === 'patient-contacts') ensureTask(s, ctx, f);
      // Weg A atomar: Auftrag und Termin in einer Aktion; bei Konflikt wird nichts gespeichert.
      if (p.slot !== undefined) {
        const {appointment, outside} = bookFor(s, ctx, f, p.slot, token);
        if (outside) f.outsideWindow = true;
        return {patientId: a.patientId, message: `Folgetermin-Auftrag angelegt und Termin am ${appointment.date} um ${appointment.start} gebucht.`,
          extra: {followUpId: f.id, appointmentId: appointment.id, ...(outside ? {outsideWindow: true} : {})}};
      }
      const how = {book: 'zur direkten Buchung', delegate: 'an das Team übergeben (Aufgabe angelegt)', 'patient-contacts': 'Patient meldet sich'}[p.mode];
      return {patientId: a.patientId, message: `Folgetermin-Auftrag angelegt (${typeLabelOf(s, typeId)}, ${windowLabel(window)}), ${how}.`, extra: {followUpId: f.id, ...(f.taskId ? {taskId: f.taskId} : {})}};
    }
    case 'bookFollowUp': {
      ctx.only(p, ['followUpId', 'date', 'start', 'roomId', 'assistantId', 'clientToken'], 'bookFollowUp');
      const token = clientTokenOf(p.clientToken, ctx.fail, {required: true});
      const f = ctx.find(s.followUps, p.followUpId, 'Folgetermin-Auftrag');
      const known = appointmentByToken(s, token);
      if (known) {
        if (known.followUpId !== f.id) ctx.fail('clientToken gehört zu einem anderen Vorgang', 409, 'CLIENT_TOKEN_CONFLICT');
        return {patientId: f.patientId, message: 'Folgetermin bereits gebucht (wiederholte Anfrage); kein weiterer Termin angelegt.', extra: {appointmentId: known.id, followUpId: f.id, repeated: true}};
      }
      if (!FOLLOWUP_OPEN.includes(f.status)) ctx.fail(`Der Auftrag ist ${f.status}; eine Buchung ist nur für offene Aufträge möglich.`, 409, 'FOLLOWUP_NOT_OPEN');
      const {appointment, outside} = bookFor(s, ctx, f, {date: p.date, start: p.start, roomId: p.roomId, assistantId: p.assistantId}, token);
      if (outside) f.outsideWindow = true;
      return {patientId: f.patientId, message: `Folgetermin am ${appointment.date} um ${appointment.start} gebucht.`, extra: {appointmentId: appointment.id, followUpId: f.id, ...(outside ? {outsideWindow: true} : {})}};
    }
    case 'updateFollowUp': {
      ctx.only(p, ['followUpId', 'status', 'note', 'assigneeId', 'recheckDate'], 'updateFollowUp');
      // Wiedervorlage (MFA-Review O6): eigenes Datum am Auftrag, Fälligkeit der Aufgabe folgt ihm.
      if (p.recheckDate !== undefined && (p.recheckDate !== null && !parseIsoDate(p.recheckDate))) ctx.fail('recheckDate muss JJJJ-MM-TT oder null sein', 400, 'INVALID_PAYLOAD');
      const f = ctx.find(s.followUps, p.followUpId, 'Folgetermin-Auftrag');
      if (!UPDATE_STATUSES.includes(p.status)) ctx.fail(`status muss ${UPDATE_STATUSES.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const note = optionalText(ctx, p.note, 'Notiz', MAX_NOTE);
      const assigneeId = assigneeOf(s, ctx, p.assigneeId);
      if (FOLLOWUP_CLOSED.includes(f.status)) ctx.fail(`Der Auftrag ist bereits ${f.status}.`, 409, 'FOLLOWUP_CLOSED');
      if (DOCTOR_STATUSES.includes(p.status)) ctx.requireDoctor(ctx.user);
      const booked = f.bookedAppointmentId ? s.appointments.find(x => x.id === f.bookedAppointmentId) : null;
      const activeBooking = f.status === 'gebucht' && booked && booked.status !== 'cancelled';
      if (p.status === 'erledigt' && !activeBooking) ctx.fail('Erledigt ist ein Auftrag nur mit gebuchtem Termin; sonst „kein Termin“ mit Zuständigkeit oder ärztlich abbrechen.', 409, 'FOLLOWUP_OPEN');
      if (activeBooking && p.status !== 'erledigt') ctx.fail('Für den Auftrag ist ein Termin gebucht. Erst den Termin absagen, dann den Auftrag ändern.', 409, 'FOLLOWUP_BOOKED');
      if (p.status === 'kein-termin' && !assigneeId) ctx.fail('„Kein Termin“ verlangt eine Zuständigkeit (assigneeId).', 400, 'ASSIGNEE_REQUIRED');
      const from = f.status;
      if (assigneeId) f.assigneeId = assigneeId;
      if (p.recheckDate !== undefined) f.recheckDate = p.recheckDate;
      f.status = p.status;
      f.history.push(historyEntry(ctx, from, p.status, note));
      f.updatedAt = ctx.at;
      if (p.status === 'kein-termin' || p.status === 'offen') ensureTask(s, ctx, f);
      else if (p.status === 'wartet-auf-patient') { if (f.taskId) ensureTask(s, ctx, f, {reopen: false}); }
      else closeTask(s, f);
      if (f.recheckDate && f.taskId) { const task = s.tasks.find(t => t.id === f.taskId); if (task) task.dueDate = f.recheckDate; }
      return {patientId: f.patientId, message: `Folgetermin-Auftrag: ${from} → ${p.status}.`, extra: {followUpId: f.id, ...(f.taskId ? {taskId: f.taskId} : {})}};
    }
    case 'linkFollowUp': {
      // Bestehenden, bereits gebuchten Termin des Patienten nachträglich als Folgetermin verknüpfen (MFA-Review K1);
      // keine neue Buchung, keine Verfügbarkeitsprüfung nötig. Alle Rollen.
      ctx.only(p, ['followUpId', 'appointmentId'], 'linkFollowUp');
      const f = ctx.find(s.followUps, p.followUpId, 'Folgetermin-Auftrag');
      const a = ctx.find(s.appointments, p.appointmentId, 'Termin');
      if (FOLLOWUP_CLOSED.includes(f.status)) ctx.fail(`Der Auftrag ist bereits ${f.status}.`, 409, 'FOLLOWUP_CLOSED');
      const booked = f.bookedAppointmentId ? s.appointments.find(x => x.id === f.bookedAppointmentId) : null;
      if (f.status === 'gebucht' && booked && booked.status !== 'cancelled') ctx.fail('Für den Auftrag ist bereits ein Termin gebucht.', 409, 'FOLLOWUP_BOOKED');
      if (a.patientId !== f.patientId) ctx.fail('Der Termin gehört zu einem anderen Fall.', 400, 'INVALID_PAYLOAD');
      if (a.status !== 'booked') ctx.fail('Nur ein gebuchter, noch nicht begonnener Termin kann verknüpft werden.', 409, 'APPOINTMENT_NOT_LINKABLE');
      if (a.followUpId && a.followUpId !== f.id) ctx.fail('Der Termin ist bereits mit einem anderen Auftrag verknüpft.', 409, 'APPOINTMENT_LINKED');
      if (a.id === f.appointmentId) ctx.fail('Der Bezugskontakt selbst kann nicht der Folgetermin sein.', 400, 'INVALID_PAYLOAD');
      const from = f.status;
      a.followUpId = f.id;
      f.bookedAppointmentId = a.id;
      f.status = 'gebucht';
      const outside = a.date < f.window.from || a.date > f.window.to;
      if (outside) f.outsideWindow = true;
      f.history.push(historyEntry(ctx, from, 'gebucht', `Bestehender Termin ${a.date} ${a.start} verknüpft${outside ? ' (außerhalb des Zeitraums)' : ''}`));
      f.updatedAt = ctx.at;
      closeTask(s, f);
      return {patientId: f.patientId, message: `Bestehender Termin am ${a.date} um ${a.start} als Folgetermin verknüpft.`, extra: {followUpId: f.id, appointmentId: a.id, ...(outside ? {outsideWindow: true} : {})}};
    }
    default:
      return ctx.fail('Unbekannte Aktion');
  }
}
