// Runde 12 (Paket S): simulierte Nachrichten der Patientenseite (Bestätigung, Erinnerungs-Vorschau, Code, Änderung, Absage, Antwort) und
// Kalenderdaten (.ics). Es gibt keinen Versand und keinen Anbieter: Nachrichten sind Einträge im Zustand, die die Seite anzeigt.
// Texte enthalten nie Beschwerden oder Freitext der Patientin; Codes stehen getrennt im Feld code (nur in der eigenen Sicht).
import {longDate, shortTime} from './portal.mjs';
import {addDays, clockOf, nowOf} from './scheduling.mjs';

export const MESSAGE_KINDS = Object.freeze(['bestaetigung', 'erinnerung_vorschau', 'code', 'aenderung', 'absage', 'antwort']);
export const MESSAGE_CHANNELS = Object.freeze(['email', 'sms', 'seite']);
export const SIMULATION_NOTICE = 'Simulation – nichts wurde versendet.';
export const ICS_TITLE = 'Termin Gelenkzentrum (Test)';
const MAX_MESSAGES = 600;

// Kontaktweg einer Person: erfundene Adresse aus der Buchung (patient.contact), sonst die Konto-Adresse, sonst nur die Seite.
export function contactFor(s, patientId, {prefer = null} = {}) {
  const patient = (s.patients ?? []).find(p => p.id === patientId) ?? null;
  const owner = (s.patients ?? []).find(p => (p.dependents ?? []).some(d => d.patientId === patientId)) ?? null;
  const account = (s.accounts ?? []).find(a => a.patientId === patientId) ?? (owner ? (s.accounts ?? []).find(a => a.patientId === owner.id) : null) ?? null;
  const email = patient?.contact?.email ?? account?.email ?? null;
  const mobile = patient?.contact?.mobile ?? null;
  if (prefer === 'sms' && mobile) return {channel: 'sms', to: mobile};
  if (prefer === 'email' && email) return {channel: 'email', to: email};
  if (email) return {channel: 'email', to: email};
  if (mobile) return {channel: 'sms', to: mobile};
  return {channel: 'seite', to: null};
}

export function addMessage(s, ctx, {patientId, appointmentId = null, accountId = null, channel = 'seite', kind, title, text, code = null, to = null, scheduledFor = null}) {
  if (!Array.isArray(s.messages)) s.messages = [];
  const message = {id: ctx.id('msg'), patientId, ...(appointmentId ? {appointmentId} : {}), ...(accountId ? {accountId} : {}), channel, kind, title, text,
    ...(code ? {code} : {}), ...(to ? {to} : {}), ...(scheduledFor ? {scheduledFor} : {}), createdAt: ctx.at, simulated: true};
  s.messages.push(message);
  if (s.messages.length > MAX_MESSAGES) s.messages.splice(0, s.messages.length - MAX_MESSAGES);
  return message;
}
export const removePreviews = (s, appointmentId) => { s.messages = (s.messages ?? []).filter(m => !(m.appointmentId === appointmentId && m.kind === 'erinnerung_vorschau')); };

const whenText = a => `${longDate(a.date)} um ${shortTime(a.start)}`;
// Nachrichten an Patienten ohne den Zusatz „(Demo)“ – das Kennzeichen der Testversion steht einmal im Kopf der Seite.
const practiceName = s => String(s.settings.portal?.practice?.name ?? 'Praxis').replace(/\s*\(Demo\)/, '');
const addressText = s => s.settings.portal?.practice?.address ?? null;

// Erinnerungs-Vorschauen: zwei Tage vorher 9:00 Uhr und am Termintag 7:30 Uhr (Zeitpunkte als Vorschau, es läuft kein Zeitgeber).
export function addReminderPreviews(s, ctx, appointment, contact) {
  removePreviews(s, appointment.id);
  const base = {patientId: appointment.patientId, appointmentId: appointment.id, channel: contact.channel, to: contact.to, kind: 'erinnerung_vorschau'};
  // Prüfschleife 1 (RP1-17): Vorschauen, deren Zeitpunkt schon vorbei ist („jetzt“ = Testtag + Uhrzeit), entstehen nicht.
  const now = nowOf(s, ctx.at);
  const nowStamp = `${now.date}T${clockOf(now.minutes)}:00`;
  return [
    {title: 'Erinnerung zwei Tage vorher (Vorschau)', scheduledFor: `${addDays(appointment.date, -2)}T09:00:00`,
      text: `Erinnerung: Ihr Termin ist am ${whenText(appointment)}. ${practiceName(s)}${addressText(s) ? `, ${addressText(s)}` : ''}. Wenn Sie nicht kommen können, sagen Sie bitte über „Mein Termin“ ab.`},
    {title: 'Erinnerung am Morgen des Termins (Vorschau)', scheduledFor: `${appointment.date}T07:30:00`,
      text: `Heute um ${shortTime(appointment.start)} ist Ihr Termin. ${practiceName(s)}${addressText(s) ? `, ${addressText(s)}` : ''}.`}
  ].filter(m => m.scheduledFor > nowStamp).map(m => addMessage(s, ctx, {...base, ...m}));
}
const remindersWanted = (s, appointment) => (s.patients ?? []).find(p => p.id === appointment.patientId)?.reminders?.wanted === 'ja';
const preferOf = (s, appointment) => (s.patients ?? []).find(p => p.id === appointment.patientId)?.reminders?.channel ?? null;

export function bookingMessages(s, ctx, appointment, {code = null} = {}) {
  const contact = contactFor(s, appointment.patientId);
  const out = [addMessage(s, ctx, {patientId: appointment.patientId, appointmentId: appointment.id, channel: contact.channel, to: contact.to, kind: 'bestaetigung', code,
    title: 'Ihr Termin ist gebucht',
    text: `Ihr Termin am ${whenText(appointment)} ist verbindlich gebucht. ${practiceName(s)}${addressText(s) ? `, ${addressText(s)}` : ''}.${code ? ` Ihr Buchungscode: ${code}. Mit dem Code und dem Geburtsdatum finden Sie den Termin auf der Startseite unter „Ich habe schon einen Termin“ wieder.` : ''}`})];
  if (remindersWanted(s, appointment)) out.push(...addReminderPreviews(s, ctx, appointment, contactFor(s, appointment.patientId, {prefer: preferOf(s, appointment)})));
  return out;
}
export function cancelMessages(s, ctx, appointment) {
  removePreviews(s, appointment.id);
  const contact = contactFor(s, appointment.patientId);
  return [addMessage(s, ctx, {patientId: appointment.patientId, appointmentId: appointment.id, channel: contact.channel, to: contact.to, kind: 'absage', title: 'Ihr Termin ist abgesagt',
    text: `Ihr Termin am ${whenText(appointment)} ist abgesagt. Sie können jederzeit einen neuen Termin suchen.`})];
}
export function moveMessages(s, ctx, appointment, before) {
  const contact = contactFor(s, appointment.patientId);
  const out = [addMessage(s, ctx, {patientId: appointment.patientId, appointmentId: appointment.id, channel: contact.channel, to: contact.to, kind: 'aenderung', title: 'Ihr Termin ist verschoben',
    text: `Ihr Termin ist jetzt am ${whenText(appointment)} (vorher: ${whenText(before)}). Der bisherige Termin ist frei.`})];
  if (remindersWanted(s, appointment)) out.push(...addReminderPreviews(s, ctx, appointment, contactFor(s, appointment.patientId, {prefer: preferOf(s, appointment)})));
  else removePreviews(s, appointment.id);
  return out;
}
// Prüfschleife 1 (RP1-6): „Code erneut zusenden (simuliert)“ – gleiche Form bei Treffer und Nichttreffer.
export const manageCodeMessageContent = ({channel, to}, code) => ({channel, kind: 'code', to, code, title: 'Ihr Buchungscode',
  text: `Ihr Buchungscode: ${code}. Mit dem Code und dem Geburtsdatum öffnen Sie Ihren Termin auf der Startseite unter „Ich habe schon einen Termin“.`, simulated: true, delivered: true, notice: SIMULATION_NOTICE});
// Prüfschleife 2 (RP2-3): Passen Kontakt und Geburtsdatum zu keiner Buchung, ginge in echt keine Nachricht hinaus. Die Vorschau zeigt deshalb keinen
// Code (auch keinen, der nie passt), sondern sagt ehrlich, dass nichts ankäme. Gleiche Schlüssel wie bei einem Treffer.
export const RESEND_REPLY = 'Wenn die Angaben zu einer Buchung passen, bekommen Sie gleich eine Nachricht mit Ihrem Buchungscode.';
export const noManageCodeMessageContent = ({channel, to}) => ({channel, kind: 'code', to, code: null, title: 'Keine Nachricht an diese Angaben',
  text: `Zu diesen Angaben gibt es hier keine Buchung. In echt käme an ${channel === 'sms' ? 'diese Mobilnummer' : 'diese Adresse'} keine Nachricht. Bitte prüfen Sie ${channel === 'sms' ? 'die Mobilnummer' : 'die E-Mail-Adresse'} und das Geburtsdatum – es zählen die Angaben aus der Buchung.`,
  simulated: true, delivered: false, notice: SIMULATION_NOTICE});
// Zeitstempel in Ortszeit (Europe/Berlin) als Text: „1. Dezember, 19:44 Uhr“ (RP1-5, RD1-6). Geplante Zeiten ohne Zeitzone bleiben, wie sie sind.
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export function stampLabel(value) {
  if (typeof value !== 'string' || !value) return null;
  const local = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(value);
  if (local) return `${Number(local[3])}. ${MONTHS[Number(local[2]) - 1]}, ${Number(local[4])}:${local[5]} Uhr`;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('de-DE', {timeZone: 'Europe/Berlin', day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23'}).formatToParts(d).map(x => [x.type, x.value]));
  return `${Number(parts.day)}. ${MONTHS[Number(parts.month) - 1]}, ${Number(parts.hour)}:${parts.minute} Uhr`;
}
export const codeMessageContent = (email, {code, expiresAt}) => ({channel: 'email', kind: 'code', to: email, code, expiresAt, title: 'Ihr Anmeldecode',
  text: 'Mit diesem Code melden Sie sich an. Er gilt 10 Minuten und nur einmal.', simulated: true, notice: SIMULATION_NOTICE});

// Sicht der Patientin: nur eigene Nachrichten, neueste zuerst (Vorschauen nach ihrem geplanten Zeitpunkt).
export function messagesFor(s, patientIds) {
  const ids = new Set(patientIds.filter(Boolean));
  return (s.messages ?? []).filter(m => ids.has(m.patientId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || (a.scheduledFor ?? '').localeCompare(b.scheduledFor ?? ''))
    .map(m => ({id: m.id, ...(m.appointmentId ? {appointmentId: m.appointmentId} : {}), channel: m.channel, kind: m.kind, title: m.title, text: m.text, ...(m.code ? {code: m.code} : {}),
      ...(m.to ? {to: m.to} : {}), ...(m.scheduledFor ? {scheduledFor: m.scheduledFor, scheduledLabel: stampLabel(m.scheduledFor)} : {}), createdAt: m.createdAt, createdLabel: stampLabel(m.createdAt), simulated: true, notice: SIMULATION_NOTICE}));
}
// Praxissicht: nie Codes.
// Prüfschleife 1: Der Buchungscode steht jetzt auch im Text der Bestätigung – in der Praxissicht wird er dort unkenntlich gemacht.
export const staffMessageView = m => { const {code, ...rest} = m; return code && typeof rest.text === 'string' ? {...rest, text: rest.text.split(code).join('(nur für die Patientin sichtbar)')} : rest; };

// ---------------------------------------------------------------- Kalender (.ics)

const icsEscape = text => String(text).replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const icsStamp = (date, time) => `${date.replace(/-/g, '')}T${time.replace(':', '')}00`;
// Kalendereintrag ohne Gesundheitsangaben: Titel, Zeit, Ort, Testhinweis. Kein Name, keine Terminart, kein Beschwerdetext.
export function icsOf(s, appointment) {
  if (!appointment?.date || !appointment?.start || !appointment?.end) return null;
  const location = addressText(s) ? `${practiceName(s)}, ${addressText(s)}` : practiceName(s);
  const start = icsStamp(appointment.date, appointment.start);
  const end = icsStamp(appointment.date, appointment.end);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//GZJ AI Lab//Testumgebung//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VTIMEZONE', 'TZID:Europe/Berlin',
    'BEGIN:STANDARD', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET', 'END:STANDARD',
    'BEGIN:DAYLIGHT', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST', 'END:DAYLIGHT',
    'END:VTIMEZONE',
    'BEGIN:VEVENT', `UID:${appointment.id}@gzj-test.invalid`, `DTSTAMP:${icsStamp(s.settings.demoDate, '00:00')}Z`,
    `DTSTART;TZID=Europe/Berlin:${start}`, `DTEND;TZID=Europe/Berlin:${end}`, `SUMMARY:${icsEscape(ICS_TITLE)}`, `LOCATION:${icsEscape(location)}`,
    `DESCRIPTION:${icsEscape('Testumgebung – erfundene Daten. Es wurde kein echter Termin vergeben.')}`, 'END:VEVENT', 'END:VCALENDAR'];
  return {filename: `termin-${appointment.date}.ics`, title: ICS_TITLE, start: `${appointment.date}T${appointment.start}:00`, end: `${appointment.date}T${appointment.end}:00`, location, text: `${lines.join('\r\n')}\r\n`};
}
