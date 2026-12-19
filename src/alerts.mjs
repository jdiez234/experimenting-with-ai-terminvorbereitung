// Runde 13 (Paket S, A-03/A-04, AA-2): CAVE-Hinweise je Patient und Dauerdiagnosen. Geteiltes Modul ohne node:-Importe
// (an den Browser ausgeliefert). Quelle sind gepflegte Einträge (patients[].alerts, Herkunft Telefon/Empfang/Arzt/Voranamnese)
// und die letzte bestätigte Voranamnese der Person. Keine medizinische Ableitung, keine Bewertung: angezeigt wird, was angegeben ist.
import {list} from './practice-common.mjs';

export const ALERT_KINDS = Object.freeze(['blutverduenner', 'allergie', 'implantat', 'weitere']);
export const ALERT_SOURCES = Object.freeze(['voranamnese', 'telefon', 'empfang', 'arzt']);
export const ALERT_KIND_LABELS = Object.freeze({blutverduenner: 'Blutverdünner', allergie: 'Allergie', implantat: 'Implantat', weitere: 'Weitere'});
export const ALERT_SOURCE_LABELS = Object.freeze({voranamnese: 'Voranamnese (Patientenangabe)', telefon: 'Telefon', empfang: 'Empfang', arzt: 'Arzt', vorbereitung: 'Vorbereitung (Schwester)'});
const KIND_ORDER = ['blutverduenner', 'allergie', 'implantat', 'weitere'];

const BT_KIND = {tabletten: 'Tabletten', spritzen: 'Spritzen', ass: 'ASS täglich', name_unbekannt: 'Name unbekannt'};
const ALLERGY_KIND = {medikamente: 'Medikamente', betaeubung: 'Betäubungsspritzen', pflaster: 'Pflaster/Latex', kontrastmittel: 'Kontrastmittel', desinfektion: 'Desinfektionsmittel/Jod', andere: 'Anderes'};
const CONDITION = {diabetes: 'Diabetes', rheuma: 'Rheuma/entzündliche Gelenkerkrankung', osteoporose: 'Osteoporose', krebs: 'Krebserkrankung', abwehr: 'Abwehrschwäche', blutung_thrombose: 'Blutungs-/Thromboseneigung'};
const SURGERY = {operiert: 'operiert', kuenstliches_gelenk: 'künstliches Gelenk', metall: 'Metall'};
const SIDE = {links: 'links', rechts: 'rechts'};

// Stelle aus der Zonenkennung („knie-vorne-links“ → „Knie links“).
export function zonePlace(zoneId) {
  const parts = String(zoneId ?? '').split('-').filter(Boolean);
  if (!parts.length) return 'Stelle';
  const side = SIDE[parts.at(-1)] ?? null;
  const region = parts[0] === 'lws' || parts[0] === 'hws' ? parts[0].toUpperCase() : parts[0].charAt(0).toUpperCase() + parts[0].slice(1);
  return side ? `${region} ${side}` : region;
}

// Letzte bestätigte Voranamnese einer Person (Snapshot) oder null.
export function latestConfirmedPrep(state, patientId) {
  const candidates = list(state?.intakes).filter(i => i?.patientId === patientId && i.kind === 'voranamnese' && list(i.prep?.confirmations).length && !['abgebrochen', 'entwurf'].includes(i.status));
  if (!candidates.length) return null;
  const last = candidates.map(i => ({intake: i, conf: i.prep.confirmations.at(-1)})).sort((a, b) => String(b.conf.at).localeCompare(String(a.conf.at)))[0];
  return last.conf?.snapshot ? {intakeId: last.intake.id, at: last.conf.at, snapshot: last.conf.snapshot} : null;
}

const entry = (snapshot, field) => snapshot?.case?.[field] ?? null;
const valueOf = (snapshot, field) => { const e = entry(snapshot, field); return e && ['beantwortet', 'verneint'].includes(e.state) ? e.value : null; };
const unknown = (snapshot, field) => entry(snapshot, field)?.state === 'unbekannt';

// R13 Schleife 2 (RA2-7): eine Beschriftung für Allergie und Implantat – dieselbe in practice.cave (Eingang) und practice.caveFacts
// (Kopf, Voranamnese, Akte). Allergie: Wortlaut des Patienten, sonst die gewählten Arten; die Arten stehen als detail.
export function allergyFromSnapshot(snapshot) {
  const allergies = valueOf(snapshot, 'concern.allergies');
  const st = allergies && typeof allergies === 'object' ? allergies.state : allergies;
  if (st === 'bekannt') {
    const kinds = list(valueOf(snapshot, 'concern.allergyKinds')).map(k => ALLERGY_KIND[k] ?? k);
    const text = typeof allergies === 'object' && allergies.text ? String(allergies.text).trim() : '';
    const what = text || kinds.join(', ');
    return {state: 'ja', label: `Allergie${what ? `: ${what}` : ''}`, detail: kinds.length && text ? kinds.join(', ') : null, kinds};
  }
  if (st === 'keine') return {state: 'nein', label: 'Keine Allergien bekannt', detail: null, kinds: []};
  if (st === 'unbekannt' || unknown(snapshot, 'concern.allergies')) return {state: 'offen', label: 'Allergien unklar', detail: null, kinds: []};
  return null;
}
// Implantat bzw. Voroperation an den Stellen der Voranamnese: „OP/Implantat: Knie links (künstliches Gelenk)“ oder null.
export function implantsFromSnapshot(snapshot) {
  const implants = list(snapshot?.locations).map(l => ({place: zonePlace(l.zoneId), raw: list(l.details?.['concern.siteSurgery']).filter(v => v !== 'nein')})).filter(x => x.raw.length);
  if (!implants.length) return null;
  return {label: `OP/Implantat: ${implants.map(x => `${x.place} (${x.raw.map(v => SURGERY[v] ?? v).join(', ')})`).join('; ')}`, prosthesis: implants.some(x => x.raw.includes('kuenstliches_gelenk'))};
}

// Ableitung aus der Voranamnese: [{kind, label, tone, detail}] (ohne Bewertung).
export function alertsFromPrep(prep) {
  if (!prep) return [];
  const s = prep.snapshot;
  const out = [];
  const bt = valueOf(s, 'concern.bloodThinner');
  if (bt === 'ja') {
    const kinds = list(valueOf(s, 'concern.bloodThinnerKind')).map(k => BT_KIND[k] ?? k).filter(k => k !== 'Name unbekannt');
    const name = valueOf(s, 'concern.bloodThinnerName');
    out.push({kind: 'blutverduenner', label: `Blutverdünner${name ? `: ${name}` : ''}`, tone: 'warn', detail: [kinds.join(', '), name ? null : 'Wirkstoff offen'].filter(Boolean).join(' · ') || null});
  } else if (bt === 'nein') out.push({kind: 'blutverduenner', label: 'Kein Blutverdünner', tone: 'no', detail: null});
  else if (unknown(s, 'concern.bloodThinner')) out.push({kind: 'blutverduenner', label: 'Blutverdünner unklar', tone: 'open', detail: '„weiß ich nicht“'});
  const allergy = allergyFromSnapshot(s);
  if (allergy) out.push({kind: 'allergie', label: allergy.label, tone: allergy.state === 'ja' ? 'warn' : allergy.state === 'nein' ? 'no' : 'open', detail: allergy.detail});
  const implants = implantsFromSnapshot(s);
  if (implants) out.push({kind: 'implantat', label: implants.label, tone: 'warn', detail: null});
  const conditions = list(valueOf(s, 'concern.conditionKinds')).filter(k => k !== 'keine').map(k => CONDITION[k] ?? null).filter(Boolean);
  if (conditions.length) out.push({kind: 'weitere', label: conditions.join(', '), tone: 'warn', detail: 'Erkrankung laut Voranamnese'});
  const pregnancy = valueOf(s, 'concern.pregnancy');
  if (pregnancy === 'ja') out.push({kind: 'weitere', label: 'Schwangerschaft möglich', tone: 'warn', detail: null});
  return out;
}

const activeAlerts = patient => list(patient?.alerts).filter(a => !a.retired);
const userName = (state, id) => (state?.users ?? []).find(u => u.id === id)?.name?.split(' · ')[0] ?? id ?? null;

// CAVE-Zeile im Format von Paket C (setCaveProvider): null = nichts erfasst, sonst
// [{label, tone, detail, origin: {source, who, when}, kind, alertId?, confirmed}], sortiert nach Art.
export function caveLine(state, patientId) {
  const patient = (state?.patients ?? []).find(p => p.id === patientId);
  if (!patient) return null;
  const kept = activeAlerts(patient).map(a => ({
    label: a.label, tone: 'warn', detail: [a.substance && !a.label.includes(a.substance) ? a.substance : null, a.detail].filter(Boolean).join(' · ') || null,
    origin: {source: a.source, who: userName(state, a.recordedBy), when: a.recordedAt}, kind: a.kind, alertId: a.id, confirmed: Boolean(a.confirmedBy),
    ...(a.confirmedBy ? {confirmedBy: userName(state, a.confirmedBy), confirmedAt: a.confirmedAt} : {})
  }));
  const keptKinds = new Set(kept.map(a => a.kind));
  const prep = latestConfirmedPrep(state, patientId);
  // Gepflegte Einträge ersetzen die Ableitung derselben Art („weitere“ ergänzt sich).
  const derived = alertsFromPrep(prep).filter(a => a.kind === 'weitere' || !keptKinds.has(a.kind))
    .map(a => ({...a, origin: {source: 'voranamnese', who: 'Patientenangabe', when: prep.at}, intakeId: prep.intakeId, confirmed: false}));
  const all = [...kept, ...derived];
  if (!all.length) return null;
  return all.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || (a.tone === 'warn' ? -1 : 1) - (b.tone === 'warn' ? -1 : 1));
}

// Dauerdiagnosen einer Person (bestätigte Diagnosen mit longTerm), neueste Bestätigung zuerst.
export function longTermDiagnoses(state, patientId) {
  const appts = new Map(list(state?.appointments).map(a => [a.id, a]));
  return list(state?.diagnoses).filter(d => d.patientId === patientId && d.longTerm === true && d.confirmedBy)
    .map(d => ({diagnosisId: d.id, text: d.text, code: d.code ?? null, side: d.side, status: d.status, since: d.longTermSince ?? d.confirmedAt ?? null, appointmentId: d.appointmentId, date: appts.get(d.appointmentId)?.date ?? d.date ?? null}))
    .sort((a, b) => String(b.since).localeCompare(String(a.since)));
}
