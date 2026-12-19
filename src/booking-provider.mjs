// Runde 12: schmale Anbieter-Schnittstelle für Slotsuche, Buchen, Verschieben und Absagen der Patientenseite (docs/API.md
// „Externe Buchungssysteme (später)“). Einzige Umsetzung ist localDemoProvider: der lokale synthetische Kalender über src/scheduling.mjs,
// Verhalten wie bisher. Es gibt KEINE externe Anbindung; eine solche bräuchte einen freigegebenen Anwendungsfall, einen Vertrag und eine
// Datenschutzprüfung (AGENTS.md). Die Oberfläche kennt keinen Anbieter – sie spricht nur mit den eigenen Endpunkten.
// Alle Funktionen arbeiten synchron auf dem übergebenen Stand (Kopie innerhalb einer Aktion); ein Fehler verwirft die ganze Aktion.
import {availableSlots, checkSlot} from './scheduling.mjs';

export const BOOKING_PROVIDER_FUNCTIONS = Object.freeze(['findSlots', 'book', 'reschedule', 'cancel', 'getBooking']);
const CHANNEL = 'portal';
const bookingOf = a => (a ? {id: a.id, patientId: a.patientId, date: a.date, start: a.start, end: a.end, type: a.type, status: a.status, provider: 'local-demo', externalId: null} : null);

export const localDemoProvider = Object.freeze({
  id: 'local-demo',
  external: false,
  // Freie, buchbare Zeiten (Kanal portal: Vorlauf, Puffer, Horizont, Sperrzeiten), chronologisch.
  findSlots(state, {typeId, patientId = null, from, to = null, preference = null, ignoreBookingId = null, now, limit = 400}) {
    return availableSlots(state, {typeId, patientId, from, to, preference, limit, channel: CHANNEL, now, ignoreId: ignoreBookingId})
      .map(slot => ({date: slot.date, start: slot.start, end: slot.end}));
  },
  // Legt den Termin an (meta: zusätzliche Felder des Aufrufers wie Quelle, Vorgang, Notiz). Konflikte werfen über ctx.validateAppointment.
  book(state, ctx, {patientId, typeId, slot, clientToken = null, now, meta = {}}) {
    const pick = checkSlot(state, {date: slot.date, start: slot.start, typeId, patientId, channel: CHANNEL, now});
    const appointment = {id: ctx.id('appt'), patientId, date: slot.date, start: slot.start, type: typeId, assistantId: pick.assistantId ?? 'mfa-1', roomId: pick.roomId ?? state.resources.rooms[0]?.id,
      status: 'booked', ...meta, ...(clientToken ? {clientToken} : {})};
    ctx.validateAppointment(state, appointment, undefined, {channel: CHANNEL, now});
    state.appointments.push(appointment);
    return {booking: appointment};
  },
  // Derselbe Termin erhält einen neuen Platz; der alte ist danach frei.
  reschedule(state, ctx, {bookingId, slot, now}) {
    const appointment = state.appointments.find(a => a.id === bookingId);
    const before = {date: appointment.date, start: appointment.start, end: appointment.end, roomId: appointment.roomId, assistantId: appointment.assistantId};
    const pick = checkSlot(state, {date: slot.date, start: slot.start, typeId: appointment.type, patientId: appointment.patientId, ignoreId: appointment.id, channel: CHANNEL, now});
    Object.assign(appointment, {date: slot.date, start: slot.start, roomId: pick.roomId ?? appointment.roomId, assistantId: pick.assistantId ?? appointment.assistantId});
    ctx.validateAppointment(state, appointment, appointment.id, {channel: CHANNEL, now});
    return {booking: appointment, before};
  },
  cancel(state, ctx, {bookingId, reason = 'patient'}) {
    const appointment = state.appointments.find(a => a.id === bookingId);
    appointment.status = 'cancelled';
    appointment.cancelReason = reason;
    return {booking: appointment};
  },
  getBooking: (state, bookingId) => bookingOf((state.appointments ?? []).find(a => a.id === bookingId) ?? null)
});

// Der Anbieter des Stands. Bis zu einer freigegebenen Anbindung immer der lokale Demo-Kalender.
export const bookingProviderOf = () => localDemoProvider;
