// Kalendereintrag (.ics) für einen Termin, lokal im Browser erzeugt (kein Netzaufruf, kein Versand). Vorrang hat der fertige
// Text des Servers (appointments[].ics.text, docs/API.md „Ergänzung Runde 12“). Der Rückfall hier enthält dieselben Angaben:
// Datum, Dauer, Ort – keine Beschwerden, keine Terminart, keinen Namen.
const pad = n => String(n).padStart(2, '0');
const stamp = (date, time) => `${String(date).replace(/-/g, '')}T${String(time).replace(':', '')}00`;
const esc = text => String(text ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

export function endOf(appointment) {
  if (appointment?.end) return appointment.end;
  const [h, m] = String(appointment?.start ?? '00:00').split(':').map(Number);
  const total = h * 60 + m + (Number(appointment?.durationMinutes) > 0 ? Number(appointment.durationMinutes) : 30);
  return `${pad(Math.floor(total / 60) % 24)}:${pad(total % 60)}`;
}

export function icsText(appointment, {location = 'Gelenkzentrum Jena', title = 'Termin Gelenkzentrum (Test)', now = new Date()} = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(appointment?.date ?? '')) || !/^\d{2}:\d{2}/.test(String(appointment?.start ?? ''))) return null;
  const dtstamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`;
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Gelenkzentrum Jena//Patientenseite Test//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:${esc(appointment.id ?? `${appointment.date}-${appointment.start}`)}@gelenkzentrum-jena.test.invalid`, `DTSTAMP:${dtstamp}`,
    `DTSTART;TZID=Europe/Berlin:${stamp(appointment.date, appointment.start)}`, `DTEND;TZID=Europe/Berlin:${stamp(appointment.date, endOf(appointment))}`,
    `SUMMARY:${esc(title)}`, `LOCATION:${esc(location)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n') + '\r\n';
}

// Liefert {filename, text} oder null. Der Servertext gilt nur, wenn er wie ein Kalender aussieht.
export function icsFile(appointment, opts = {}) {
  const server = appointment?.ics;
  const text = typeof server?.text === 'string' && /^BEGIN:VCALENDAR/.test(server.text) ? server.text : icsText(appointment, {location: server?.location ?? opts.location, title: server?.title ?? opts.title, now: opts.now});
  if (!text) return null;
  const filename = /^[\w.-]{1,80}\.ics$/.test(String(server?.filename ?? '')) ? server.filename : `termin-gelenkzentrum-${appointment.date}.ics`;
  return {filename, text};
}

export function downloadIcs(appointment, opts = {}) {
  const file = icsFile(appointment, opts);
  if (!file) return false;
  const url = URL.createObjectURL(new Blob([file.text], {type: 'text/calendar;charset=utf-8'}));
  const a = document.createElement('a');
  a.href = url; a.download = file.filename; a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return true;
}
