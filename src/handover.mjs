// Internes Übergabeformat gzj-handover/1 und Übergabeadapter (Vertrag: docs/API.md, Seed v6).
// Geteiltes Modul: wird auch an den Browser ausgeliefert, daher keine node:-Importe. Das Schreiben der
// Testdatei übernimmt eine per useFileWriter gesetzte Funktion (src/handover-fs.mjs, nur Server).
// Es gibt hier keine PVS-Schnittstelle und keinen Privatabrechnungsweg; ein allgemeiner JSON-Export ist
// keine PVS-Schnittstelle, ein GOÄ-Rechnungsentwurf beweist weder Übertragung noch Erstattungsfähigkeit.
import {catalogForInsurance, catalogMeta, caseServices, findBillingCode, goaeFactorLimits} from './billing.mjs';

export const HANDOVER_SCHEMA = 'gzj-handover/1';
export const HANDOVER_ACTIONS = Object.freeze(['prepareHandover', 'exportHandover']);
export const DRAFT_BANNER = 'ENTWURF – kein Rechnungsversand, keine Erstattungsaussage, keine Übertragung';

// Punktwert nach § 5 Abs. 1 Satz 3 GOÄ: „Der Punktwert beträgt 5,82873 Cent.“
// Geprüft am 11.11.2026 gegen https://www.gesetze-im-internet.de/go__1982/__5.html.
// Ganzzahlig als 582873 / 100000 Cent, damit keine Gleitkommarundung entsteht.
export const GOAE_POINT_VALUE_CENT = 5.82873;
const POINT_VALUE_NUMERATOR = 582873; // Cent × 10^5
// Schwellenwerte für die Begründungspflicht (§ 12 Abs. 3 GOÄ i. V. m. § 5 Abs. 2 bis 4 GOÄ):
// 2,3fach allgemein; 1,8fach für Leistungen der Abschnitte A, E und O (§ 5 Abs. 3); 1,15fach für
// Abschnitt M und Nummer 437 (§ 5 Abs. 4). Höchstsätze entsprechend 3,5 / 2,5 / 1,3.
// Quelle: https://www.gesetze-im-internet.de/go__1982/__12.html, __5.html (abgerufen 11.11.2026).
// Gemeinsame Funktion mit der Abrechnungsprüfung (src/billing.mjs).
export {goaeFactorLimits};

export const HANDOVER_ADAPTERS = Object.freeze([
  Object.freeze({id: 'test-file', label: 'Testdatei (lokal, Kennzeichnung TEST)', enabled: true, catalogs: Object.freeze(['EBM', 'GOÄ']),
    note: 'Schreibt die Übergabe als JSON-Datei in den lokalen Laufzeitordner (handover/). Kein Versand, keine PVS-Schnittstelle.'}),
  Object.freeze({id: 'goae-invoice-draft', label: 'GOÄ-Rechnungsentwurf (Text)', enabled: true, catalogs: Object.freeze(['GOÄ']),
    note: 'Nur für GOÄ-Fälle. Entwurf mit Prüfliste der Pflichtangaben nach § 12 GOÄ; kein Rechnungsversand, keine Erstattungsaussage.'}),
  Object.freeze({id: 'pvs', label: 'Praxisverwaltungssystem (PVS)', enabled: false, catalogs: Object.freeze(['EBM', 'GOÄ']),
    missing: Object.freeze(['Hersteller und Produkt des PVS', 'Schnittstellenart (z. B. GDT oder BDT als Formatnamen; Herstellerschnittstelle)', 'Transportweg', 'Betriebsstätten- und Arztnummer']),
    note: 'Nicht implementiert. GDT/BDT sind hier nur als Namen genannt.'}),
  Object.freeze({id: 'billing-center', label: 'Privatärztliche Verrechnungsstelle', enabled: false, catalogs: Object.freeze(['GOÄ']),
    missing: Object.freeze(['Anbieter', 'Vertrag (einschließlich Auftragsverarbeitung)', 'Datenformat', 'Einwilligung der behandelten Person']),
    note: 'Nicht implementiert.'})
]);

// --- Datei schreiben (nur Server) ---------------------------------------------------------------
let fileWriter = null;
// Setzt die synchrone Schreibfunktion (dir, name, content) → tatsächlicher Pfad. Ohne sie wird der
// Pfad nur berechnet und `written:false` gespeichert.
export function useFileWriter(fn) { fileWriter = typeof fn === 'function' ? fn : null; }

// --- Kanonische Form und SHA-256 (rein, browsertauglich) ----------------------------------------
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(item => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`;
  const keys = Object.keys(value).filter(key => value[key] !== undefined).sort();
  return `{${keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

// SHA-256 nach FIPS 180-4 über die UTF-8-Bytes des Textes; Ergebnis hexadezimal.
export function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  const length = bytes.length;
  const blocks = Math.ceil((length + 9) / 64);
  const data = new Uint8Array(blocks * 64);
  data.set(bytes);
  data[length] = 0x80;
  const view = new DataView(data.buffer);
  view.setUint32(data.length - 8, Math.floor(length / 0x20000000));
  view.setUint32(data.length - 4, (length * 8) >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let block = 0; block < blocks; block++) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(block * 64 + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return [...h].map(x => x.toString(16).padStart(8, '0')).join('');
}

// SHA-256 der kanonischen JSON-Form ohne das Feld `hash`.
export function canonicalHash(payload) {
  const {hash, ...rest} = payload ?? {};
  return sha256Hex(canonicalJson(rest));
}

// --- Übergabe aufbauen --------------------------------------------------------------------------
const userRole = (s, id) => s.users?.find(u => u.id === id)?.role;
const billingErrors = record => (record?.check?.issues ?? []).filter(issue => issue.level === 'error');

// Voraussetzungen für eine Übergabe; jeder Eintrag {code, text}. Leere Liste = bereit.
export function handoverBlockers(s, appointment) {
  const blockers = [];
  if (!appointment) return [{code: 'APPOINTMENT_MISSING', text: 'Termin nicht gefunden.'}];
  if (appointment.status === 'cancelled') blockers.push({code: 'APPOINTMENT_CANCELLED', text: 'Der Termin ist abgesagt.'});
  const document = s.documents?.find(d => d.appointmentId === appointment.id);
  if (!document) blockers.push({code: 'DOCUMENT_MISSING', text: 'Es gibt noch keine Dokumentation zu diesem Besuch.'});
  else if (document.status !== 'approved') blockers.push({code: 'DOCUMENT_NOT_APPROVED', text: 'Die Dokumentation ist nicht ärztlich freigegeben.'});
  if (!((appointment.diagnosesVersion ?? 0) > 0)) blockers.push({code: 'DIAGNOSES_MISSING', text: 'Die Diagnosen sind noch nicht ärztlich gespeichert.'});
  const billing = s.billing?.find(b => b.appointmentId === appointment.id);
  if (!billing) blockers.push({code: 'BILLING_MISSING', text: 'Die Abrechnung ist noch nicht gespeichert.'});
  else {
    if (userRole(s, billing.updatedBy) !== 'doctor') blockers.push({code: 'BILLING_NOT_CONFIRMED', text: 'Die Abrechnung ist nicht ärztlich bestätigt.'});
    if (!billing.items?.length) blockers.push({code: 'BILLING_EMPTY', text: 'Die Abrechnung enthält keine Positionen.'});
    const errors = billingErrors(billing).length;
    if (errors) blockers.push({code: 'BILLING_ERRORS', text: `Die Abrechnungsprüfung meldet ${errors} Fehler.`});
  }
  return blockers;
}

function evidenceOf(patient, appointment, serviceId) {
  if (!serviceId) return null;
  const service = caseServices(patient, appointment).find(x => x.id === serviceId);
  if (!service) return null;
  return {sourceId: service.sourceId ?? null, status: service.status ?? null, label: service.label ?? null,
    ...(Number.isFinite(service.details?.durationMinutes) ? {durationMinutes: service.details.durationMinutes} : {})};
}

// Baut die Nutzlast gzj-handover/1 aus dem gespeicherten Stand (ohne Namen der Person, nur Fallkennung).
export function buildHandover(s, appointment, {createdAt = new Date().toISOString()} = {}) {
  const blockers = handoverBlockers(s, appointment);
  const patient = s.patients?.find(p => p.id === appointment?.patientId) ?? null;
  const document = s.documents?.find(d => d.appointmentId === appointment?.id) ?? null;
  const billing = s.billing?.find(b => b.appointmentId === appointment?.id) ?? null;
  const diagnoses = (s.diagnoses ?? []).filter(d => d.appointmentId === appointment?.id);
  const catalog = billing?.catalog ?? catalogForInsurance(patient?.insurance);
  const stand = catalogMeta(catalog)?.version ?? null;
  const type = s.settings?.appointmentTypes?.find(t => t.id === appointment?.type);
  const issues = billing?.check?.issues ?? [];
  const payload = {
    schema: HANDOVER_SCHEMA,
    createdAt,
    synthetic: true,
    practice: {name: 'GZJ Praxisprototyp (synthetisch)', id: 'demo-praxis'},
    case: {id: patient?.id ?? null, insurance: patient?.insurance ?? null},
    encounter: {appointmentId: appointment?.id ?? null, date: appointment?.date ?? null, start: appointment?.start ?? null, end: appointment?.end ?? null, type: type ? {id: type.id, label: type.label} : {id: appointment?.type ?? null}},
    document: document ? {id: document.id, version: document.version, approvedAt: document.approvedAt ?? null, approvedBy: document.approvedBy ?? null} : null,
    diagnoses: diagnoses.map(d => ({catalog: 'ICD-10-GM', version: d.catalogVersion ?? null, code: d.code ?? null, text: d.text, status: d.status, side: d.side, sideCode: ({rechts: 'R', links: 'L', beidseits: 'B'})[d.side] ?? null})),
    services: (billing?.items ?? []).map(item => {
      const entry = findBillingCode(catalog, item.code);
      return {
        catalog, stand, code: item.code, title: entry?.title ?? item.title ?? null,
        ...(Number.isFinite(entry?.points) ? {points: entry.points} : {}),
        ...(item.factor !== undefined && item.factor !== null ? {factor: item.factor} : {}),
        serviceId: item.serviceId ?? null,
        evidence: evidenceOf(patient, appointment, item.serviceId),
        ...(item.remark ? {remark: item.remark} : {})
      };
    }),
    check: {
      complete: Boolean(billing?.check?.complete) && !billingErrors(billing).length,
      errors: issues.filter(i => i.level === 'error').map(i => i.text),
      warnings: issues.filter(i => i.level === 'warning').map(i => i.text),
      unchecked: issues.filter(i => i.level === 'unchecked').map(i => i.text)
    },
    approvals: {
      document: document?.approvedBy ? {by: document.approvedBy, at: document.approvedAt} : null,
      diagnoses: diagnoses.length ? {by: diagnoses[0].confirmedBy ?? null, at: diagnoses[0].confirmedAt ?? null} : (appointment?.diagnosesVersion ? {by: null, at: null, note: 'ohne Diagnoseeintrag gespeichert'} : null),
      billing: billing ? {by: billing.updatedBy ?? null, at: billing.updatedAt ?? null, role: userRole(s, billing.updatedBy) ?? null} : null
    }
  };
  payload.hash = canonicalHash(payload);
  const basedOn = {
    documentVersion: document?.version ?? null, billingVersion: billing?.version ?? null, diagnosesVersion: appointment?.diagnosesVersion ?? 0,
    // Ärztliche Korrekturen der Leistungsdokumentation und Regelfehler ändern die Grundlage, ohne die Abrechnungsversion zu erhöhen.
    corrections: (s.serviceCorrections ?? []).filter(c => c.appointmentId === appointment?.id).length,
    billingErrors: (billing?.check?.issues ?? []).filter(issue => issue.level === 'error').length
  };
  return {payload, blockers, basedOn};
}

// Veraltet, sobald Dokument, Diagnosen oder Abrechnung seit der Vorbereitung geändert wurden oder
// die Voraussetzungen nicht mehr erfüllt sind.
export function handoverIsStale(state, handover) {
  const appointment = state.appointments?.find(a => a.id === handover?.appointmentId);
  if (!appointment) return true;
  const document = state.documents?.find(d => d.appointmentId === appointment.id);
  const billing = state.billing?.find(b => b.appointmentId === appointment.id);
  const basedOn = handover.basedOn ?? {};
  if (!document || document.status !== 'approved' || document.version !== basedOn.documentVersion) return true;
  if ((appointment.diagnosesVersion ?? 0) !== basedOn.diagnosesVersion) return true;
  if (!billing || billing.version !== basedOn.billingVersion) return true;
  const corrections = (state.serviceCorrections ?? []).filter(c => c.appointmentId === appointment.id).length;
  const billingErrors = (billing.check?.issues ?? []).filter(issue => issue.level === 'error').length;
  if (corrections !== (basedOn.corrections ?? 0) || billingErrors !== (basedOn.billingErrors ?? 0)) return true;
  return appointment.status === 'cancelled';
}

// --- GOÄ-Rechnungsentwurf -----------------------------------------------------------------------
const euro = cents => `${(cents / 100).toFixed(2).replace('.', ',')} €`;
const factorText = factor => String(factor).replace('.', ',');
const germanDate = iso => (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split('-').reverse().join('.') : 'Datum fehlt');

// Betrag in Cent = Punktzahl × Punktwert × Faktor, kaufmännisch gerundet (§ 5 Abs. 1 Satz 4 GOÄ:
// Bruchteile unter 0,5 abrunden, ab 0,5 aufrunden). Faktor mit höchstens zwei Nachkommastellen.
export function goaeAmountCents(points, factor) {
  if (!Number.isFinite(points) || !Number.isFinite(factor)) return null;
  const factor100 = Math.round(factor * 100);
  return Math.floor((points * POINT_VALUE_NUMERATOR * factor100 + 5e6) / 1e7);
}

const minDurationOf = entry => {
  const m = `${entry?.title ?? ''} ${entry?.note ?? ''}`.match(/mindestens\s+(\d+)\s+Minuten/i);
  return m ? Number(m[1]) : null;
};

// Rechnungsentwurf als Text plus Struktur. Nur für GOÄ; ohne Faktor wird nicht gerechnet („Faktor fehlt“).
export function renderInvoiceDraft(payload, meta = catalogMeta('GOÄ')) {
  const services = (payload?.services ?? []).filter(x => x.catalog === 'GOÄ');
  const date = payload?.encounter?.date ?? null;
  const positions = services.map((service, index) => {
    const entry = findBillingCode('GOÄ', service.code);
    const points = Number.isFinite(service.points) ? service.points : entry?.points;
    const factor = Number.isFinite(service.factor) ? service.factor : null;
    const limits = goaeFactorLimits(entry);
    const minDuration = minDurationOf(entry);
    const amountCents = factor === null ? null : goaeAmountCents(points, factor);
    return {
      pos: index + 1, date, code: service.code, title: service.title ?? entry?.title ?? null, points: Number.isFinite(points) ? points : null, factor, amountCents,
      threshold: limits.threshold, max: limits.max, aboveThreshold: factor !== null && factor > limits.threshold, aboveMax: factor !== null && factor > limits.max,
      reason: service.remark ?? null, minDuration, documentedMinutes: service.evidence?.durationMinutes ?? null
    };
  });
  const status = ok => (ok ? 'erfüllt' : 'offen');
  const missingFactor = positions.filter(p => p.factor === null);
  const missingPoints = positions.filter(p => p.points === null);
  const above = positions.filter(p => p.aboveThreshold);
  const timed = positions.filter(p => p.minDuration !== null);
  const checklist = [
    {key: 'date', label: 'Datum der Erbringung der Leistung (§ 12 Abs. 2 Nr. 1 GOÄ)', status: status(Boolean(date))},
    {key: 'numberTitle', label: 'Nummer und Bezeichnung jeder Leistung (§ 12 Abs. 2 Nr. 2 GOÄ)', status: status(positions.length > 0 && positions.every(p => p.code && p.title))},
    {key: 'amount', label: 'Betrag jeder Leistung (§ 12 Abs. 2 Nr. 2 GOÄ)', status: status(positions.length > 0 && positions.every(p => p.amountCents !== null)),
      ...(missingFactor.length || missingPoints.length ? {detail: `ohne Betrag: Pos. ${[...new Set([...missingFactor, ...missingPoints].map(p => p.pos))].join(', ')}`} : {})},
    {key: 'factor', label: 'Steigerungssatz jeder Leistung (§ 12 Abs. 2 Nr. 2 GOÄ)', status: status(positions.length > 0 && !missingFactor.length),
      ...(missingFactor.length ? {detail: `Faktor fehlt: Pos. ${missingFactor.map(p => p.pos).join(', ')}`} : {})},
    {key: 'reason', label: 'Schriftliche Begründung bei Überschreitung des Schwellenwerts (§ 12 Abs. 3 GOÄ)',
      status: !above.length ? 'entfällt' : status(above.every(p => p.reason)), ...(above.length ? {detail: `über Schwellenwert: Pos. ${above.map(p => p.pos).join(', ')}; ob die Rückfrage/Begründung inhaltlich trägt, ist nicht geprüft`} : {})},
    {key: 'maxFactor', label: 'Faktor innerhalb des Gebührenrahmens (§ 5 GOÄ)', status: status(!positions.some(p => p.aboveMax)),
      ...(positions.some(p => p.aboveMax) ? {detail: `über Höchstsatz: Pos. ${positions.filter(p => p.aboveMax).map(p => p.pos).join(', ')}`} : {})},
    {key: 'minDuration', label: 'Mindestdauer bei zeitgebundenen Leistungen angegeben (§ 12 Abs. 2 Nr. 2 GOÄ)',
      status: !timed.length ? 'entfällt' : status(timed.every(p => Number.isFinite(p.documentedMinutes) && p.documentedMinutes >= p.minDuration)),
      ...(timed.length ? {detail: timed.map(p => `Pos. ${p.pos}: mindestens ${p.minDuration} Minuten, dokumentiert ${Number.isFinite(p.documentedMinutes) ? `${p.documentedMinutes} Minuten` : 'keine Dauer'}`).join('; ')} : {})}
  ];
  const totalCents = positions.reduce((sum, p) => sum + (p.amountCents ?? 0), 0);
  const lines = [
    DRAFT_BANNER,
    'Rechnungsentwurf nach GOÄ – synthetischer Demofall, nicht zur Versendung bestimmt',
    `Grundlage: ${meta?.name ?? 'GOÄ'} (${meta?.version ?? 'Stand unbekannt'}); Punktwert ${String(GOAE_POINT_VALUE_CENT).replace('.', ',')} Cent (§ 5 Abs. 1 Satz 3 GOÄ)`,
    `Fall: ${payload?.case?.id ?? '–'} · Leistungsdatum: ${germanDate(date)} · Prüfsumme der Übergabe: ${payload?.hash ? payload.hash.slice(0, 16) : '–'}`,
    '',
    'Pos. | Datum | Nr. | Leistung | Punkte | Faktor | Betrag'
  ];
  for (const p of positions) {
    const amount = p.factor === null ? 'Faktor fehlt' : p.amountCents === null ? 'Punktzahl fehlt' : euro(p.amountCents);
    lines.push(`${p.pos} | ${germanDate(p.date)} | ${p.code} | ${p.title ?? 'Bezeichnung fehlt'}${p.minDuration ? ` (Mindestdauer ${p.minDuration} Minuten)` : ''} | ${p.points ?? '–'} | ${p.factor === null ? 'Faktor fehlt' : factorText(p.factor)} | ${amount}`);
    if (p.aboveThreshold) lines.push(`    Begründung (Faktor über ${factorText(p.threshold)}): ${p.reason ?? 'fehlt'}`);
  }
  if (!positions.length) lines.push('(keine GOÄ-Positionen)');
  lines.push('', `Summe der berechneten Positionen: ${euro(totalCents)}${missingFactor.length ? ` – ${missingFactor.length} Position(en) ohne Faktor nicht berechnet` : ''}`, '',
    'Pflichtangaben nach § 12 GOÄ (Prüfliste):');
  for (const item of checklist) lines.push(`[${item.status}] ${item.label}${item.detail ? ` – ${item.detail}` : ''}`);
  lines.push('Nicht Teil dieses Entwurfs: Angaben zu Rechnungssteller und Zahlungspflichtigen, Entschädigungen und Auslagen (§ 12 Abs. 2 Nr. 4 und 5 GOÄ), Minderung nach § 6a GOÄ.',
    'Die Regelprüfung der Positionen ist unvollständig (siehe Prüfhinweise der Abrechnung).', DRAFT_BANNER);
  return {text: lines.join('\n'), positions, totalCents, checklist, banner: DRAFT_BANNER};
}

// --- Aktionen -----------------------------------------------------------------------------------
const SAFE_ID = /^[A-Za-z0-9-]{1,80}$/;

export function applyHandoverAction(s, ctx, type, p = {}) {
  if (!Array.isArray(s.handovers)) s.handovers = [];
  switch (type) {
    case 'prepareHandover': {
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['appointmentId'], 'prepareHandover');
      const appointment = ctx.find(s.appointments, p.appointmentId, 'Termin');
      const {payload, blockers, basedOn} = buildHandover(s, appointment, {createdAt: ctx.at});
      if (blockers.length) {
        try { ctx.fail(`Übergabe nicht möglich: ${blockers.map(b => b.text).join(' ')}`, 409, 'HANDOVER_BLOCKED'); } catch (error) {
          error.details = {blockers};
          throw error;
        }
      }
      const existing = s.handovers.find(h => h.appointmentId === appointment.id && !handoverIsStale(s, h)
        && h.basedOn?.documentVersion === basedOn.documentVersion && h.basedOn?.billingVersion === basedOn.billingVersion && h.basedOn?.diagnosesVersion === basedOn.diagnosesVersion
        && (h.basedOn?.corrections ?? 0) === basedOn.corrections && (h.basedOn?.billingErrors ?? 0) === basedOn.billingErrors);
      if (existing) return {patientId: appointment.patientId, message: 'Übergabe ist bereits auf aktuellem Stand vorbereitet.', extra: {handoverId: existing.id}};
      const handover = {id: ctx.id('handover'), appointmentId: appointment.id, patientId: appointment.patientId, status: 'vorbereitet', payload, hash: payload.hash, basedOn, exports: [], createdAt: ctx.at, actorId: ctx.userId};
      s.handovers.push(handover);
      return {patientId: appointment.patientId, message: `Übergabe (${HANDOVER_SCHEMA}) vorbereitet: ${payload.services.length} Position(en), ${payload.diagnoses.length} Diagnose(n).`, extra: {handoverId: handover.id}};
    }
    case 'exportHandover': {
      ctx.only(p, ['handoverId', 'adapter'], 'exportHandover');
      if (!['doctor', 'mfa'].includes(ctx.user.role)) ctx.fail('Nur Arzt oder Schwester dürfen eine Übergabe ausgeben.', 403, 'FORBIDDEN');
      const handover = ctx.find(s.handovers, p.handoverId, 'Übergabe');
      const adapter = HANDOVER_ADAPTERS.find(a => a.id === p.adapter);
      if (!adapter) ctx.fail('Unbekannter Übergabeadapter', 400, 'INVALID_ADAPTER');
      if (!adapter.enabled) ctx.fail(`Adapter „${adapter.label}“ ist nicht aktiviert. Fehlende Angaben: ${adapter.missing.join(', ')}.`, 409, 'ADAPTER_DISABLED');
      const catalog = handover.payload?.services?.[0]?.catalog ?? catalogForInsurance(handover.payload?.case?.insurance);
      if (!adapter.catalogs.includes(catalog)) ctx.fail(`Adapter „${adapter.label}“ gilt nur für ${adapter.catalogs.join(', ')}; dieser Fall wird nach ${catalog} abgerechnet.`, 409, 'ADAPTER_DISABLED');
      if (handoverIsStale(s, handover)) ctx.fail('Dokument, Diagnosen oder Abrechnung wurden seit der Vorbereitung geändert. Bitte Übergabe neu vorbereiten.', 409, 'HANDOVER_STALE');
      if (canonicalHash(handover.payload) !== handover.hash) ctx.fail('Prüfsumme der Übergabe stimmt nicht; bitte neu vorbereiten.', 409, 'HANDOVER_STALE');
      const entry = {adapter: adapter.id, at: ctx.at, actorId: ctx.userId, hash: handover.hash};
      if (adapter.id === 'test-file') {
        if (!SAFE_ID.test(handover.id)) ctx.fail('Ungültige Übergabekennung', 400, 'INVALID_PAYLOAD');
        const name = `${handover.id}.json`;
        const content = `${JSON.stringify({test: true, label: 'TEST – kein Versand, keine PVS-Schnittstelle, synthetische Daten', exportedAt: ctx.at, exportedBy: ctx.userId, handoverId: handover.id, payload: handover.payload}, null, 2)}\n`;
        const dir = ctx.internal?.handoverDir;
        entry.path = `handover/${name}`;
        entry.written = false;
        if (dir && fileWriter) {
          // Gespeichert wird nur der Pfad relativ zum Laufzeitordner, kein absoluter Rechnerpfad.
          try { fileWriter(dir, name, content); entry.written = true; } catch {
            ctx.fail('Testdatei konnte nicht geschrieben werden.', 500, 'HANDOVER_WRITE_FAILED');
          }
        }
      } else {
        const draft = renderInvoiceDraft(handover.payload);
        entry.text = draft.text;
        entry.totalCents = draft.totalCents;
        entry.checklist = draft.checklist;
      }
      handover.exports.push(entry);
      handover.status = 'uebergeben-test';
      const what = adapter.id === 'test-file' ? (entry.written ? 'Testdatei geschrieben' : 'Testdatei vorbereitet (nicht geschrieben)') : 'GOÄ-Rechnungsentwurf erzeugt (kein Versand)';
      return {patientId: handover.patientId, message: `Übergabe ausgegeben über „${adapter.label}“: ${what}.`, extra: {handoverId: handover.id, adapter: adapter.id}};
    }
    default:
      return ctx.fail('Unbekannte Aktion');
  }
}
