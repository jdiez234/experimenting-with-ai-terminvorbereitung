// Runde 12 (Paket S): Testmodus der Patientenseite (docs/API.md „Ergänzung Runde 12“, Z6). Kennzeichen test:true für alles, was im Testlauf
// über die Patienten-API neu entsteht, und resetTestRun: entfernt genau diese Objekte und setzt die Persona-Testkonten auf den Seed zurück.
// Seed-Demofälle der Praxis (Dokumente, Diagnosen, Abrechnung, Besuchsstatus) bleiben unberührt.
import {createSeed, TEST_E_APPOINTMENT_ID} from './seed.mjs';

export const TEST_LISTS = Object.freeze(['intakes', 'requests', 'appointments', 'patients', 'tasks', 'uploads', 'accounts', 'messages']);
export const testRunOf = s => s?.settings?.testRun ?? null;
export const testRunActive = s => testRunOf(s)?.active === true;

// Vor einer Patientenaktion: bekannte IDs je Liste. Danach erhalten neue Objekte test:true.
export function snapshotIds(s) {
  return Object.fromEntries(TEST_LISTS.map(key => [key, new Set((s[key] ?? []).map(x => x.id))]));
}
export function markNewAsTest(s, before) {
  if (!testRunActive(s)) return 0;
  let count = 0;
  for (const key of TEST_LISTS) for (const item of s[key] ?? []) if (item && !before[key].has(item.id) && item.test !== true) { item.test = true; count++; }
  return count;
}

// Persona-Personen (angemeldete Person und ihre Angehörigen laut Seed).
export function personaPatientIds(seed) {
  const ids = new Set((testRunOf(seed)?.personas ?? []).map(p => p.patientId));
  for (const p of seed.patients ?? []) if (ids.has(p.id)) for (const d of p.dependents ?? []) ids.add(d.patientId);
  return ids;
}

// Termine des Seeds für den Tag und Betrieb dieses Stands (verschobener Testtag, Praxiskalender). Prüfschleife 1: resetPrepDemo setzte die
// Termine der Demo-Vorbereitungen sonst auf die festen Daten des Demotags zurück – an einem späteren Testtag lägen sie in der Vergangenheit.
export const seedAppointmentsOf = s => createSeed({demoDate: s.settings.demoDate, testMode: testRunActive(s), clock: s.settings.clockOverride ?? null}).appointments;

// Setzt den Testlauf zurück (s wird verändert). Ergebnis {removed, restored, removedUploads}.
export function resetTestRun(s) {
  const fresh = createSeed({demoDate: s.settings.demoDate, testMode: true, clock: s.settings.clockOverride ?? null});
  for (const key of [...TEST_LISTS, 'followUps', 'events']) if (!Array.isArray(s[key])) s[key] = [];
  const removed = {patients: 0, intakes: 0, appointments: 0, requests: 0, tasks: 0, uploads: 0, messages: 0, accounts: 0};
  const restored = {appointments: 0, followUps: 0, accounts: 0};

  // 1. Alles mit test:true und alles, was darauf verweist.
  const gonePatients = new Set(s.patients.filter(p => p.test === true).map(p => p.id));
  const goneIntakes = new Set(s.intakes.filter(i => i.test === true || gonePatients.has(i.patientId)).map(i => i.id));
  const goneAppointments = new Set(s.appointments.filter(a => a.test === true || gonePatients.has(a.patientId)).map(a => a.id));
  const goneRequests = new Set(s.requests.filter(r => r.test === true || gonePatients.has(r.patientId) || goneIntakes.has(r.intakeId)).map(r => r.id));
  const drop = (key, test) => { const before = s[key].length; s[key] = s[key].filter(x => !test(x)); if (key in removed) removed[key] += before - s[key].length; };
  const removedUploads = s.uploads.filter(u => u.test === true || goneIntakes.has(u.intakeId)).map(u => u.id);
  drop('uploads', u => removedUploads.includes(u.id));
  drop('tasks', t => t.test === true || gonePatients.has(t.patientId) || goneIntakes.has(t.intakeId) || goneAppointments.has(t.appointmentId));
  drop('requests', r => goneRequests.has(r.id));
  drop('appointments', a => goneAppointments.has(a.id));
  drop('intakes', i => goneIntakes.has(i.id));
  drop('patients', p => gonePatients.has(p.id));
  drop('events', e => gonePatients.has(e.patientId) || goneIntakes.has(e.intakeId));
  // Nachrichten und Konten: nichts davon gehört zum Praxis-Demostand; alles zurück auf den Seed.
  removed.messages = s.messages.length - (fresh.messages ?? []).length;
  s.messages = structuredClone(fresh.messages ?? []);
  const seedAccounts = new Set((fresh.accounts ?? []).map(a => a.id));
  removed.accounts = (s.accounts ?? []).filter(a => !seedAccounts.has(a.id)).length;
  restored.accounts = seedAccounts.size;
  s.accounts = structuredClone(fresh.accounts ?? []);

  // 2. Personas: von Patienten geänderte Seed-Termine, Folgetermin-Aufträge des Seeds, Angehörige.
  for (const a of s.appointments) {
    if (!a.patientChange) continue;
    const seedAppt = fresh.appointments.find(x => x.id === a.id);
    if (seedAppt) Object.assign(a, {date: seedAppt.date, start: seedAppt.start, end: seedAppt.end, roomId: seedAppt.roomId, assistantId: seedAppt.assistantId, status: seedAppt.status});
    for (const key of ['patientChange', 'cancelReason', 'cancelNote', 'manageCodeHash', 'manageFailed', 'manageLock']) delete a[key];
    restored.appointments++;
  }
  for (const a of s.appointments) if (!fresh.appointments.some(x => x.id === a.id && x.manageCodeHash)) for (const key of ['manageFailed', 'manageLock']) delete a[key];
  // Prüfschleife 1 (RT1-4): Der Termin von TEST-E wird bei jedem Zurücksetzen neu gelegt (ab der jetzigen Uhrzeit immer in der Zukunft).
  const seedE = fresh.appointments.find(x => x.id === TEST_E_APPOINTMENT_ID);
  const currentE = s.appointments.find(x => x.id === TEST_E_APPOINTMENT_ID);
  if (seedE && currentE && currentE.status === 'booked') Object.assign(currentE, {date: seedE.date, start: seedE.start, end: seedE.end, roomId: seedE.roomId});
  for (const f of fresh.followUps ?? []) {
    const index = s.followUps.findIndex(x => x.id === f.id);
    const current = index >= 0 ? s.followUps[index] : null;
    // Ein von der Praxis weitergeführter Auftrag (Termin aus der Praxis, der noch besteht) bleibt, wie er ist.
    const booked = current?.bookedAppointmentId ? s.appointments.find(a => a.id === current.bookedAppointmentId) : null;
    if (current && booked) continue;
    if (index >= 0) s.followUps[index] = structuredClone(f); else s.followUps.push(structuredClone(f));
    const seedTask = (fresh.tasks ?? []).find(t => t.id === f.taskId);
    if (seedTask) { const ti = s.tasks.findIndex(t => t.id === seedTask.id); if (ti >= 0) s.tasks[ti] = structuredClone(seedTask); else s.tasks.push(structuredClone(seedTask)); }
    restored.followUps++;
  }
  for (const p of s.patients) {
    const seedPatient = fresh.patients.find(x => x.id === p.id);
    if (seedPatient?.dependents) p.dependents = structuredClone(seedPatient.dependents);
    else if (p.dependents) { p.dependents = p.dependents.filter(d => !gonePatients.has(d.patientId)); if (!p.dependents.length) delete p.dependents; }
    if (p.linkedTo && gonePatients.has(p.linkedTo)) delete p.linkedTo;
  }
  return {removed, restored, removedUploads};
}

// Null-Anzeige der Testleitung: Zahl der Objekte mit test:true je Liste.
export function countTestObjects(s) {
  return Object.fromEntries(TEST_LISTS.map(key => [key, (s[key] ?? []).filter(x => x?.test === true).length]));
}
