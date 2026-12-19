// Runde 13 (Paket S, docs/API.md „Ergänzung Runde 13“): gemeinsame Konstanten und kleine Hilfen der Praxisplattform.
// Geteiltes Modul ohne node:-Importe und ohne DOM (an den Browser ausgeliefert). Verbindlich ist der Server.
import {clockOf, minutesOf, nowOf} from './scheduling.mjs';

// Kennzeichnung neuer fachlicher bzw. organisatorischer Festlegungen dieser Runde (FLAG-REG-05).
export const R13_ORIGIN = 'KI-Festlegung R13, ärztliche Freigabe ausstehend';
// Demo-Annahmen der Praxisplattform (settings.practice); Werte aus dem Stand haben Vorrang.
export const PRACTICE_DEFAULTS = Object.freeze({waitWarnMinutes: 20, recallLookaheadDays: 7, origin: R13_ORIGIN});
export const practiceSettings = state => ({...PRACTICE_DEFAULTS, ...(state?.settings?.practice ?? {})});

export const DOCTOR_NAME = state => (state?.users ?? []).find(u => u.role === 'doctor')?.name ?? 'Dr. Demo';
export const MFA_NAME = state => ((state?.users ?? []).find(u => u.role === 'mfa')?.name ?? 'Romy').split(' · ')[0];
export const roleOfUser = (state, userId) => (state?.users ?? []).find(u => u.id === userId)?.role ?? null;
export const patientName = (state, patientId) => (state?.patients ?? []).find(p => p.id === patientId)?.name ?? null;

// „Jetzt“ der Demo: Demotag + aktuelle Uhrzeit (bzw. settings.clockOverride in Tests).
export function demoNow(state, now = null) {
  const n = now ?? nowOf(state);
  return {date: n.date, minutes: n.minutes, clock: clockOf(Math.max(0, Math.min(n.minutes, 24 * 60 - 1)))};
}
// R13 Schleife 1 (eine Zeitbasis): Zeitstempel der Praxisaktionen = Demotag + Demo-Uhr, Format JJJJ-MM-TTTHH:MM:SS.mmm ohne „Z“
// (Ortszeit wie die Seed-Stempel). Sekunden und Millisekunden aus der Echtzeit; innerhalb eines Stands monoton (nach events[0].at).
const pad = (n, w = 2) => String(n).padStart(w, '0');
const STAMP_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})$/;
const stampMs = m => ((Number(m[2]) * 60 + Number(m[3])) * 60 + Number(m[4])) * 1000 + Number(m[5]);
const msStamp = (date, ms) => { const c = Math.min(ms, 86400000 - 1); return `${date}T${pad(Math.floor(c / 3600000))}:${pad(Math.floor(c / 60000) % 60)}:${pad(Math.floor(c / 1000) % 60)}.${pad(c % 1000, 3)}`; };
export function demoStamp(state, real = new Date()) {
  const n = nowOf(state, real.toISOString());
  const date = state?.settings?.demoDate ?? real.toISOString().slice(0, 10);
  let ms = (n.minutes * 60 + real.getSeconds()) * 1000 + real.getMilliseconds();
  const last = STAMP_RE.exec(String(list(state?.events)[0]?.at ?? ''));
  // Monoton nur innerhalb derselben Demo-Minute: eine zurückgestellte Demo-Uhr (setDemoClock) gilt sofort.
  if (last && last[1] === date && Math.floor(stampMs(last) / 60000) === n.minutes && stampMs(last) >= ms) ms = stampMs(last) + 1;
  return msStamp(date, ms);
}
// Anzeige eines Zeitstempels auf der Praxisseite: am Demotag „HH:MM“, sonst „TT.MM. HH:MM“ (Datum des Stempels, nie umgebogen).
export function stampLabel(iso, state = null, {withDate = false} = {}) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(iso)) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const clock = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return !withDate && date === state?.settings?.demoDate ? clock : `${date.slice(8, 10)}.${date.slice(5, 7)}. ${clock}`;
}
// Demo-Uhr für state.practice.now.
export function demoClockInfo(state) {
  const n = nowOf(state);
  const override = state?.settings?.clockOverride ?? null;
  return {date: n.date, clock: clockOf(Math.max(0, Math.min(n.minutes, 24 * 60 - 1))), minutes: n.minutes, mode: !override ? 'echt' : state.settings.clockRunningFrom ? 'laufend' : 'fest', override};
}
// Minuten des Tages aus einem ISO-Zeitstempel in Ortszeit wie nowOf (Seed-Zeitstempel ohne „Z“ gelten als Ortszeit) bzw. null.
// Aktionen speichern echte Zeitstempel; für die Demo-Uhr zählt nur die Uhrzeit (wie fmtStamp in der Oberfläche).
export function minutesOfStamp(iso) {
  if (typeof iso !== 'string' || !/T\d{2}:\d{2}/.test(iso)) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.getHours() * 60 + d.getMinutes();
}
export const dateOfStamp = iso => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : null);
// Liegt der Beginn eines Termins vor „jetzt“ (Vortag oder heute vorbei)?
export function startPassed(state, appointment, now = null) {
  const n = demoNow(state, now);
  if (appointment.date < n.date) return true;
  if (appointment.date > n.date) return false;
  return (minutesOf(appointment.start) ?? 0) < n.minutes;
}
export const germanDate = iso => (typeof iso === 'string' && iso.length >= 10 ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.` : '');
export const list = value => (Array.isArray(value) ? value : []);
// Nächster Praxistag (Montag bis Freitag) nach dem Datum.
export const nextPracticeDay = iso => { const d = new Date(`${iso}T12:00:00Z`); do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() === 0 || d.getUTCDay() === 6); return d.toISOString().slice(0, 10); };
// R13 Schleife 2 (RM2-1, RM2-4): Voranamnese-Aufgabe (Portal-Vorbereitung) und ihr Termin; effektive Frist einer Aufgabe ohne dueDate.
export const isPrepTask = t => Boolean(t && t.portalTask === 'prep' && t.intakeId);
export function taskAppointmentOf(state, t) {
  if (!t) return null;
  if (t.appointmentId) return list(state?.appointments).find(a => a.id === t.appointmentId) ?? null;
  const intake = t.intakeId ? list(state?.intakes).find(i => i.id === t.intakeId) : null;
  return intake?.relatedAppointmentId ? list(state?.appointments).find(a => a.id === intake.relatedAppointmentId) ?? null : null;
}
// Frist (JJJJ-MM-TT): dueDate, sonst – bei Voranamnese-Aufgaben bzw. Aufgaben an einem künftigen Termin – der Termintag, sonst heute.
export function effectiveDueDate(state, t, today = state?.settings?.demoDate) {
  if (t?.dueDate) return t.dueDate;
  const appt = isPrepTask(t) || t?.appointmentId ? taskAppointmentOf(state, t) : null;
  return appt && appt.status !== 'cancelled' && appt.date > today ? appt.date : today;
}
