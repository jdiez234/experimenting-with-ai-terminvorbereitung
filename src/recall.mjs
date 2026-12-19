// Runde 13 (Paket S, W-02): Recall-Liste fälliger Kontrollen – reine Ableitung aus den Folgetermin-Aufträgen (followUps).
// Geteiltes Modul ohne node:-Importe. Kontrollintervalle bleiben ärztliche Vorgabe; das System erzeugt keine Recalls.
// Fälligkeit „bald“ ab settings.practice.recallLookaheadDays vor Beginn des Zeitraums (Demo-Annahme, R13_ORIGIN).
import {addDays, parseIsoDate} from './scheduling.mjs';
import {demoNow, list, practiceSettings} from './practice-common.mjs';

const OPEN = ['offen', 'kein-termin', 'wartet-auf-patient'];
const DAY_MS = 86400000;
const daysBetween = (a, b) => Math.round((parseIsoDate(b).time - parseIsoDate(a).time) / DAY_MS);

export function recallList(state, {now = null} = {}) {
  const today = demoNow(state, now).date;
  const lookahead = practiceSettings(state).recallLookaheadDays;
  const appts = new Map(list(state?.appointments).map(a => [a.id, a]));
  const patients = new Map(list(state?.patients).map(p => [p.id, p]));
  const out = [];
  for (const f of list(state?.followUps)) {
    if (!OPEN.includes(f.status) || !f.window?.from || !parseIsoDate(f.window.from) || !parseIsoDate(f.window.to)) continue;
    const booked = f.bookedAppointmentId ? appts.get(f.bookedAppointmentId) : null;
    if (booked && booked.status !== 'cancelled') continue;
    const horizon = addDays(today, lookahead);
    if (f.window.from > horizon) continue;
    const due = f.window.to < today ? 'ueberfaellig' : f.window.from <= today ? 'faellig' : 'bald';
    const patient = patients.get(f.patientId);
    out.push({followUpId: f.id, patientId: f.patientId, name: patient?.name ?? null, phone: patient?.phone ?? null, typeId: f.typeId, reason: f.reason ?? null, window: {...f.window},
      due, days: due === 'ueberfaellig' ? daysBetween(f.window.to, today) : due === 'bald' ? daysBetween(today, f.window.from) : daysBetween(today, f.window.to),
      status: f.status, mode: f.mode, taskId: f.taskId ?? null, assigneeId: f.assigneeId ?? null, recheckDate: f.recheckDate ?? null});
  }
  const rank = {ueberfaellig: 0, faellig: 1, bald: 2};
  return out.sort((a, b) => rank[a.due] - rank[b.due] || a.window.from.localeCompare(b.window.from));
}
