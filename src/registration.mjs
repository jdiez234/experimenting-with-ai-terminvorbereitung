// Anmeldung, Versicherung und Abrechnungsweg je Kontakt (Vertrag: docs/API.md, „Anmeldung per Karte, Versicherung,
// Verordnung, Ausgabe“). Server-Modul, delegiert aus applyAction über ctx wie Telefon/Übergabe/Folgetermin/Portal.
//
// Anbindungsstatus: KEINE echte Anbindung. Kartenlesen läuft über einen austauschbaren TESTADAPTER mit erfundenen
// Karten (simulierte Demo). Eine vorbereitete Schnittstelle für eine echte Anbindung (Kartenterminal/Konnektor bzw.
// TI-Gateway, Versichertenstammdatenmanagement) ist beschrieben in docs/INTEGRATION.md, aber nicht implementiert.
// Getrennt dargestellt: (1) Karte gelesen, (2) Stammdatenprüfung (hier nur simuliert), (3) Leistungsanspruch (im Prototyp
// nicht feststellbar). Auf der Karte liegt keine Patientenakte; ein Kartenlesevorgang gibt keine Berechtigung zum Abruf
// weiterer Gesundheitsdaten. Nie automatische Zusammenführung; bestätigte Stammdaten werden nie still überschrieben.

import {findCode as findGoae} from './catalogs/goae.mjs';
export const REGISTRATION_ACTIONS = Object.freeze(['readInsuranceCard', 'resolveCardRead', 'recordCoverage', 'simulateVsdCheck', 'setContactRoute', 'addSelfPayService', 'removeSelfPayService']);
// Adaptergrenze „Stammdatenquelle“ (nicht „Karte“): künftig auch eGK, VSDM 2.0 mit Gesundheits-ID oder Online-Check-in (docs/INTEGRATION.md).
export const ADAPTER = Object.freeze({id: 'testadapter', boundary: 'Stammdatenquelle', label: 'Testadapter mit erfundenen Karten', mode: 'simulierte Demo', real: false,
  note: 'Keine echte Kartenleser-, Konnektor- oder TI-Anbindung. Keine echten Versichertenkarten einlesen.'});
export const COVERAGE_TYPES = Object.freeze(['GKV', 'PKV', 'selbstzahler', 'beihilfe', 'unfall', 'sonstige', 'unbekannt']);
export const COVERAGE_LABELS = Object.freeze({GKV: 'Gesetzlich versichert', PKV: 'Privat versichert', selbstzahler: 'Selbstzahler', beihilfe: 'Beihilfe (Erstattungskontext neben PKV)',
  unfall: 'Unfallversicherung (Arbeits-/Wegeunfall, zu klären)', sonstige: 'Sonstiger Kostenträger', unbekannt: 'Kostenträger unbekannt'});
// Abrechnungsweg eines Kontakts (ein Patient kann z. B. GKV sein und einzelne Selbstzahlerleistungen erhalten).
export const ROUTE_TYPES = Object.freeze(['GKV', 'PKV', 'selbstzahler', 'unfall', 'unbekannt']);
export const CHECK_STATUS_LABELS = Object.freeze({ungeprueft: 'ungeprüft', karte_gelesen: 'Karte gelesen (Testadapter)', stammdaten_simuliert: 'Stammdatenprüfung simuliert – kein echter Abgleich',
  nachweis_gesehen: 'Nachweis vom Team gesehen', laut_portal: 'laut Patientenangabe (Portal)', seed: 'Demo-Ausgangsdaten'});
// Nachweisarten (docs/INTEGRATION.md): Ersatzverfahren mit Muster 5 und elektronische Ersatzbescheinigung sind eigene Wege.
export const PROOF_TYPES = Object.freeze(['versicherungsnachweis', 'versicherungsschein', 'mündliche_angabe', 'karte_defekt', 'karte_vergessen', 'ersatzverfahren_muster5', 'ersatzbescheinigung_kim', 'technische_stoerung', 'sonstiges']);
const ENTITLEMENT_NOTE = 'Leistungsanspruch: im Prototyp nicht feststellbar (keine Anbindung).';

// Erfundene Testkarten. Inhalt angelehnt an die Struktur von Versichertenstammdaten, aber ohne Anspruch auf
// Vollständigkeit oder Formatkonformität. Szenarien: unverändert, geänderte Adresse, geänderte Versicherung, neu,
// unklare Zuordnung (gleicher Name, anderes Geburtsdatum), nicht lesbar, technischer Fehler.
export const TEST_CARDS = Object.freeze([
  {id: 'karte-a-unveraendert', label: 'A: bekannter GKV-Demopatient, Angaben unverändert', patientHint: 'syn-001'},
  {id: 'karte-b-adresse', label: 'B: bekannter Patient, neue Adresse', patientHint: 'syn-002'},
  {id: 'karte-b-kasse', label: 'B: bekannter Patient, Kassenwechsel', patientHint: 'syn-003'},
  {id: 'karte-neu', label: 'Neuer Patient (nicht in der Praxis bekannt)'},
  {id: 'karte-e-unklar', label: 'E: gleicher Name wie ein bekannter Fall, anderes Geburtsdatum', patientHint: 'syn-001'},
  {id: 'karte-d-defekt', label: 'D: Karte nicht lesbar'},
  {id: 'karte-fehler', label: 'Technischer Fehler am Testadapter'},
  // AM-11/RM1-7: Normalfall „Karte dieser Person“ – erzeugt aus den Stammdaten des Kontexts (Termin bzw. Fall), Angaben unverändert.
  {id: 'karte-person', label: 'Karte dieser Person (aus den Stammdaten, unverändert)', contextual: true}
]);
const SYNTHETIC_PAYERS = Object.freeze({a: {name: 'Erfundene Krankenkasse Nord (Demo)', ik: '999000001'}, b: {name: 'Erfundene Ersatzkasse Süd (Demo)', ik: '999000002'}});

const clean = value => String(value ?? '').trim();
const norm = value => clean(value).toLocaleLowerCase('de-DE').replace(/\s+/g, ' ');
const lists = s => { for (const key of ['cardReads']) if (!Array.isArray(s[key])) s[key] = []; };

// ---------------------------------------------------------------- Versicherungseinträge

// Versicherungseinträge eines Falls. Ohne gespeicherte Einträge wird einer aus den Demo-Ausgangsdaten abgeleitet
// (patient.insurance), klar als solcher gekennzeichnet.
export function coveragesOf(patient) {
  if (Array.isArray(patient?.coverages) && patient.coverages.length) return patient.coverages;
  if (!patient) return [];
  const type = COVERAGE_TYPES.includes(patient.insurance) ? patient.insurance : 'unbekannt';
  return [{id: `${patient.id}-cov-seed`, type, payer: null, memberId: null, validFrom: null, validTo: null, source: 'seed', sourceAt: null, checkStatus: 'seed', active: true, derived: true,
    ...(patient.selfPay ? {note: 'Selbstzahler laut Ausgangsdaten'} : {})}];
}
// Mit Datum zählt allein der Gültigkeitszeitraum (MFA-Review R5/R6): Ein abgelöster Eintrag gilt für frühere Kontakte weiter.
// Ohne Datum: der aktuell aktive Eintrag. Bei mehreren gültigen gewinnt der mit dem spätesten Beginn.
export const activeCoverage = (patient, date = null) => coveragesOf(patient)
  .filter(c => c.type !== 'beihilfe' && (date ? ((!c.validFrom || c.validFrom <= date) && (!c.validTo || c.validTo >= date)) : c.active !== false))
  .sort((a, b) => String(b.validFrom ?? '').localeCompare(String(a.validFrom ?? '')))[0] ?? null;
const dayBefore = date => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
// Beginn eines neuen Eintrags: ausdrücklich angegeben, sonst Tag des Kontexttermins bzw. Demotag (nicht die echte Uhrzeit).
const startOf = (s, ctx, explicit = null, appointment = null) => explicit ?? appointment?.date ?? s.settings?.demoDate ?? ctx.at.slice(0, 10);
// Vorhandene Einträge zum Beginn des neuen beenden (gültig bis Vortag), nicht für alle Daten löschen.
const endCoverages = (coverages, from, ctx) => { for (const c of coverages) if (c.type !== 'beihilfe' && c.active !== false) { c.active = false; c.endedAt = ctx.at; if (!c.validTo || c.validTo >= from) c.validTo = dayBefore(from); } };
// Vor jedem Versicherungswechsel: begonnene und abgeschlossene Kontakte ohne eingefrorenen Weg mit dem bisherigen Stand festhalten.
function freezeStartedContacts(s, ctx, patient, {except = null} = {}) {
  for (const a of s.appointments.filter(x => x.patientId === patient.id && x.id !== except && !x.billingRoute && !['booked', 'cancelled'].includes(x.status))) a.billingRoute = {...snapshotRoute(patient, a, ctx), source: 'eingefroren vor Versicherungswechsel'};
}
const routeOfCoverage = coverage => (!coverage ? 'unbekannt' : coverage.type === 'beihilfe' ? 'PKV' : ['GKV', 'PKV', 'selbstzahler', 'unfall'].includes(coverage.type) ? coverage.type : 'unbekannt');

// Abrechnungsweg eines Kontakts: eingefrorener Stand (ab Ankunft bzw. ausdrücklich gesetzt) oder abgeleitet aus dem am
// Termintag gültigen Versicherungseintrag. Ein späterer Versicherungswechsel ändert eingefrorene Kontakte nie.
export function contactRoute(patient, appointment) {
  if (appointment?.billingRoute) return {...appointment.billingRoute, frozen: true};
  const coverage = activeCoverage(patient, appointment?.date ?? null);
  return {routeType: routeOfCoverage(coverage), coverageId: coverage?.id ?? null, coverageType: coverage?.type ?? null, payerName: coverage?.payer?.name ?? null, source: coverage?.source ?? null, frozen: false};
}
// Runde 13 (L-05): Unfallweg ohne Rückfall auf EBM – UV-GOÄ ist im Prototyp nicht enthalten (Platzhalter, FLAG-CON-15).
export const catalogForRoute = route => (['PKV', 'selbstzahler'].includes(route?.routeType) ? 'GOÄ' : route?.routeType === 'unfall' ? 'UV-GOÄ' : 'EBM');
function snapshotRoute(patient, appointment, ctx, {routeType = null, coverageId = null, note = null} = {}) {
  const coverage = coverageId ? coveragesOf(patient).find(c => c.id === coverageId) : activeCoverage(patient, appointment.date);
  return {routeType: routeType ?? routeOfCoverage(coverage), coverageId: coverage?.id ?? null, coverageType: coverage?.type ?? null, payerName: coverage?.payer?.name ?? null,
    checkStatus: coverage?.checkStatus ?? null, source: coverage?.source ?? null, fixedAt: ctx.at, fixedBy: ctx.userId, ...(note ? {note} : {})};
}
// Bei Ankunft einfrieren (Stand zum Behandlungstermin). Aufruf aus updateVisitStatus.
export function onArrival(s, ctx, appointment) {
  const patient = s.patients.find(p => p.id === appointment.patientId);
  if (!appointment.billingRoute && patient) appointment.billingRoute = snapshotRoute(patient, appointment, ctx);
  return appointment.billingRoute;
}

// ---------------------------------------------------------------- Testadapter

function testCardData(s, cardId, contextPatientId = null) {
  const p = id => s.patients.find(x => x.id === id);
  switch (cardId) {
    case 'karte-a-unveraendert': { const x = p('syn-001'); return x && card(x, {address: addressOf(x), payer: SYNTHETIC_PAYERS.a, memberId: 'X000000001'}); }
    case 'karte-b-adresse': { const x = p('syn-002'); return x && card(x, {address: {street: 'Erfundene Straße 7', zip: '00000', city: 'Demostadt'}, payer: SYNTHETIC_PAYERS.a, memberId: 'X000000002'}); }
    case 'karte-b-kasse': { const x = p('syn-003'); return x && card(x, {address: addressOf(x), payer: SYNTHETIC_PAYERS.b, memberId: 'Y000000003'}); }
    case 'karte-neu': return {name: 'Erfundene Neupatientin', birthDate: '1979-08-21', gender: 'w', address: {street: 'Beispielweg 3', zip: '00000', city: 'Demostadt'}, insurance: {type: 'GKV', payer: SYNTHETIC_PAYERS.b, memberId: 'Y000000099'}};
    case 'karte-person': {
      const x = contextPatientId ? p(contextPatientId) : null;
      if (!x || x.placeholder) return null;
      const cov = activeCoverage(x);
      const known = cov && cov.payer && cov.memberId;
      return card(x, {address: addressOf(x), payer: known ? cov.payer : SYNTHETIC_PAYERS.a, memberId: known ? cov.memberId : `Z${String(x.id).replace(/\D/g, '').padStart(9, '0').slice(-9)}`, type: cov && ['GKV', 'PKV'].includes(cov.type) ? cov.type : 'GKV'});
    }
    case 'karte-e-unklar': { const x = p('syn-001'); return x && {name: x.name, birthDate: shiftYear(x.birthDate), gender: x.gender ?? null, address: {street: 'Andere Gasse 1', zip: '00000', city: 'Demostadt'}, insurance: {type: 'GKV', payer: SYNTHETIC_PAYERS.b, memberId: 'Y000000123'}}; }
    default: return null;
  }
}
const addressOf = patient => patient.address ?? null;
const shiftYear = date => (date ? `${Number(date.slice(0, 4)) - 7}${date.slice(4)}` : '1970-01-01');
const card = (patient, {address, payer, memberId, type = 'GKV'}) => ({name: patient.name, birthDate: patient.birthDate, gender: patient.gender ?? null, address, insurance: {type, payer, memberId}});

// Testadapter: liefert {status, data?, error?}. Austauschbar gegen eine echte Anbindung (nicht implementiert).
export function readCardWithAdapter(s, cardId, contextPatientId = null) {
  if (cardId === 'karte-d-defekt') return {status: 'nicht_lesbar', error: 'Die Karte konnte nicht gelesen werden (Testfall).'};
  if (cardId === 'karte-fehler') return {status: 'technischer_fehler', error: 'Technischer Fehler am Testadapter (Testfall). Keine Daten übernommen.'};
  const data = testCardData(s, cardId, contextPatientId);
  return data ? {status: 'gelesen', data} : {status: 'keine_karte', error: cardId === 'karte-person' ? 'Ohne Termin bzw. Fall gibt es keine „Karte dieser Person“.' : 'Keine Testkarte mit dieser Kennung.'};
}

// Zuordnungsvorschläge: nur Vorschläge, nie automatisch. „stark“ = Name und Geburtsdatum oder Versichertennummer gleich;
// „schwach“ = nur Name oder nur Geburtsdatum (Dublettenwarnung).
export function matchCandidates(s, data) {
  const out = [];
  for (const patient of s.patients.filter(x => !x.placeholder)) {
    const reasons = [];
    const sameName = norm(patient.name) === norm(data.name);
    const sameBirth = Boolean(patient.birthDate && patient.birthDate === data.birthDate);
    const sameMember = coveragesOf(patient).some(c => c.memberId && c.memberId === data.insurance?.memberId);
    if (sameName) reasons.push('gleicher Name');
    if (sameBirth) reasons.push('gleiches Geburtsdatum');
    if (sameMember) reasons.push('gleiche Versichertennummer');
    if (!reasons.length) continue;
    out.push({patientId: patient.id, name: patient.name, birthDate: patient.birthDate ?? null, strength: (sameName && sameBirth) || sameMember ? 'stark' : 'schwach', reasons});
  }
  return out.sort((a, b) => (a.strength === b.strength ? 0 : a.strength === 'stark' ? -1 : 1));
}

// Unterschiede zwischen Karte und Fall (Feld, bisher, Karte). Bestätigte Felder werden markiert.
export function cardDiffs(patient, data) {
  const coverage = activeCoverage(patient);
  const diffs = [];
  const add = (field, label, before, after) => { if (JSON.stringify(before ?? null) !== JSON.stringify(after ?? null)) diffs.push({field, label, before: before ?? null, after: after ?? null, confirmed: Boolean(patient.confirmed?.[field])}); };
  add('name', 'Name', patient.name, data.name);
  add('birthDate', 'Geburtsdatum', patient.birthDate ?? null, data.birthDate);
  add('address', 'Anschrift', patient.address ?? null, data.address ?? null);
  add('insurance.type', 'Versicherungsart', coverage?.type ?? null, data.insurance?.type ?? null);
  add('insurance.payer', 'Kostenträger', coverage?.payer?.name ?? null, data.insurance?.payer?.name ?? null);
  add('insurance.memberId', 'Versichertennummer', coverage?.memberId ?? null, data.insurance?.memberId ?? null);
  return diffs;
}

// ---------------------------------------------------------------- Aktionen

const ACCEPTABLE = ['name', 'birthDate', 'address', 'insurance'];
export function applyRegistrationAction(s, ctx, type, p = {}) {
  lists(s);
  switch (type) {
    case 'readInsuranceCard': {
      // Kontext (Termin bzw. Fall) wird beim Lesen festgehalten; ein Wechsel des geöffneten Patienten verliert die Zuordnung nicht.
      ctx.only(p, ['testCardId', 'appointmentId', 'patientId'], 'readInsuranceCard');
      if (!TEST_CARDS.some(c => c.id === p.testCardId)) ctx.fail('testCardId unbekannt (nur Testadapter)', 400, 'INVALID_PAYLOAD');
      const appointment = p.appointmentId ? ctx.find(s.appointments, p.appointmentId, 'Termin') : null;
      const contextPatientId = appointment?.patientId ?? p.patientId ?? null;
      if (contextPatientId) ctx.find(s.patients, contextPatientId, 'Fall');
      const result = readCardWithAdapter(s, p.testCardId, contextPatientId);
      const read = {id: ctx.id('cardread'), at: ctx.at, by: ctx.userId, adapter: ADAPTER.id, mode: ADAPTER.mode, testCardId: p.testCardId, status: result.status,
        context: {appointmentId: appointment?.id ?? null, patientId: contextPatientId}, state: result.status === 'gelesen' ? 'vorschau' : 'fehlgeschlagen',
        ...(result.error ? {error: result.error} : {}), ...(result.data ? {data: result.data, candidates: matchCandidates(s, result.data)} : {})};
      s.cardReads.unshift(read);
      return {patientId: contextPatientId ?? undefined, message: result.status === 'gelesen' ? 'Karte gelesen (Testadapter): Vorschau, noch nichts übernommen.' : `Kartenlesen nicht erfolgreich (${result.status}); Ersatzweg: manuelle Erfassung.`,
        extra: {cardReadId: read.id, status: read.status}};
    }
    case 'resolveCardRead': {
      ctx.only(p, ['cardReadId', 'decision', 'patientId', 'accept', 'expectedContextPatientId', 'note', 'confirmIdentityChange'], 'resolveCardRead');
      const read = ctx.find(s.cardReads, p.cardReadId, 'Kartenlesevorgang');
      if (read.state !== 'vorschau') ctx.fail('Dieser Kartenlesevorgang ist bereits abgeschlossen.', 409, 'CARD_READ_CLOSED');
      // Schutz bei Patientenwechsel: Die Oberfläche schickt den Fall mit, in dessen Kontext sie die Vorschau zeigt.
      if (p.expectedContextPatientId !== undefined && (p.expectedContextPatientId ?? null) !== (read.context.patientId ?? null)) ctx.fail('Die Vorschau gehört zu einem anderen Patienten bzw. Termin. Bitte neu öffnen.', 409, 'CONTEXT_MISMATCH');
      if (!['zuordnen', 'neu_anlegen', 'verwerfen'].includes(p.decision)) ctx.fail('decision muss zuordnen, neu_anlegen oder verwerfen sein', 400, 'INVALID_PAYLOAD');
      const note = p.note === undefined ? null : ctx.text(p.note, 'Notiz', 300);
      if (p.decision === 'verwerfen') {
        Object.assign(read, {state: 'verworfen', resolvedAt: ctx.at, resolvedBy: ctx.userId, ...(note ? {note} : {})});
        return {patientId: read.context.patientId ?? undefined, message: 'Kartenlesevorgang verworfen; nichts übernommen.', extra: {cardReadId: read.id}};
      }
      let patient;
      if (p.decision === 'zuordnen') {
        patient = ctx.find(s.patients, p.patientId, 'Fall');
        if (patient.placeholder) ctx.fail('Ein Platzhalterfall wird über den Portal-Vorgang zugeordnet.', 409, 'PLACEHOLDER');
        if (read.context.patientId && read.context.patientId !== patient.id) ctx.fail('Die Karte wurde im Kontext eines anderen Falls gelesen. Bitte bewusst im richtigen Fall neu lesen.', 409, 'CONTEXT_MISMATCH');
        const accept = Array.isArray(p.accept) ? p.accept : [];
        if (accept.some(f => !ACCEPTABLE.includes(f))) ctx.fail(`accept nur aus ${ACCEPTABLE.join(', ')}`, 400, 'INVALID_PAYLOAD');
        const diffs = cardDiffs(patient, read.data);
        const identityDiff = diffs.some(d => ['name', 'birthDate'].includes(d.field));
        // Name UND Geburtsdatum zugleich zu übernehmen hieße eine andere Person einzutragen (MFA-Review R3): nur mit ausdrücklicher Bestätigung und Notiz.
        if (accept.includes('name') && accept.includes('birthDate') && diffs.some(d => d.field === 'name') && diffs.some(d => d.field === 'birthDate') && (p.confirmIdentityChange !== true || !note))
          ctx.fail('Name und Geburtsdatum zugleich ändern: nur mit ausdrücklicher Bestätigung und Notiz (mögliche Verwechslung).', 409, 'IDENTITY_CHANGE_CONFIRM');
        // Identität weicht ab und wird nicht übernommen: Anschrift und Versicherung einer womöglich anderen Person nicht übernehmen (R4).
        if (identityDiff && !accept.some(f => ['name', 'birthDate'].includes(f)) && accept.some(f => ['address', 'insurance'].includes(f)))
          ctx.fail('Name oder Geburtsdatum weichen ab: Anschrift und Versicherung werden nicht übernommen. Nur „zuordnen ohne Übernahme“ möglich.', 409, 'IDENTITY_DIFF');
        // Name oder Geburtsdatum weichen ab: keine Übernahme ohne ausdrückliche Auswahl (mögliche Verwechslung).
        if (diffs.some(d => ['name', 'birthDate'].includes(d.field)) && !accept.some(f => ['name', 'birthDate'].includes(f)) && !note)
          ctx.fail('Name oder Geburtsdatum weichen ab. Bitte Identität prüfen und bewusst übernehmen oder mit Notiz zuordnen.', 409, 'IDENTITY_DIFF');
        const history = [];
        for (const field of accept) {
          if (field === 'name' && read.data.name !== patient.name) { history.push({field, before: patient.name, after: read.data.name}); patient.name = read.data.name; }
          if (field === 'birthDate' && read.data.birthDate !== patient.birthDate) { history.push({field, before: patient.birthDate ?? null, after: read.data.birthDate}); patient.birthDate = read.data.birthDate; }
          if (field === 'address' && JSON.stringify(read.data.address) !== JSON.stringify(patient.address ?? null)) { history.push({field, before: patient.address ?? null, after: read.data.address}); patient.address = structuredClone(read.data.address); }
          if (field === 'insurance') addCoverageFromCard(s, ctx, patient, read);
        }
        patient.masterDataHistory = [...(patient.masterDataHistory ?? []), ...history.map(h => ({...h, at: ctx.at, by: ctx.userId, source: 'karte', cardReadId: read.id}))];
        // Kartenlesung festhalten, auch ohne Übernahme (R15): Zeitpunkt am aktiven Eintrag; Prüfstatus nur, wenn Art und Versichertennummer passen.
        if (!accept.includes('insurance') && !identityDiff) {
          const coverages = coveragesOf(patient).map(({derived, ...c}) => c);
          const current = coverages.find(c => c.type !== 'beihilfe' && c.active !== false);
          if (current) { current.lastCardReadId = read.id; current.lastCardReadAt = ctx.at; if (current.type === read.data.insurance?.type && current.memberId && current.memberId === read.data.insurance?.memberId) current.checkStatus = 'karte_gelesen'; patient.coverages = coverages; }
        }
        Object.assign(read, {state: 'uebernommen', resolvedAt: ctx.at, resolvedBy: ctx.userId, patientId: patient.id, accepted: [...accept], ...(note ? {note} : {})});
      } else {
        // Neu anlegen ist bei einem starken Treffer nur mit Begründung möglich (keine Dublette ohne Absicht).
        if (read.candidates?.some(c => c.strength === 'stark') && !note) ctx.fail('Es gibt einen starken Treffer. Neu anlegen nur mit Begründung.', 409, 'POSSIBLE_DUPLICATE');
        // Im Termin eines anderen (echten) Patienten keine Neuanlage: die Karte passt nicht zum Termin (MFA-Review R3).
        const ctxPatient = read.context.patientId ? s.patients.find(x => x.id === read.context.patientId) : null;
        if (read.context.appointmentId && ctxPatient && !ctxPatient.placeholder) ctx.fail('Die Karte passt nicht zum Patienten dieses Termins. Bitte Ankunft abbrechen; den neuen Fall außerhalb des Termins anlegen.', 409, 'CARD_NOT_FOR_APPOINTMENT');
        patient = {id: ctx.id('syn-karte'), name: read.data.name, initials: read.data.name.split(/\s+/).map(x => x[0]).join('').slice(0, 3).toUpperCase(), birthDate: read.data.birthDate, gender: read.data.gender ?? 'nicht angegeben',
          synthetic: true, source: 'karte', caseTitle: 'Neuaufnahme · Karte (Testadapter)', bodyRegion: 'nicht angegeben', laterality: 'nicht dokumentiert', summary: 'Aus einem Kartenlesevorgang (Testadapter, erfundene Daten) angelegt.',
          history: '', documentedFacts: [], missingInfo: [], insurance: read.data.insurance?.type ?? 'unbekannt', address: structuredClone(read.data.address ?? null), assessmentFindings: [], services: [], sources: [], createdAt: ctx.at, createdBy: ctx.userId};
        s.patients.push(patient);
        addCoverageFromCard(s, ctx, patient, read);
        Object.assign(read, {state: 'neu_angelegt', resolvedAt: ctx.at, resolvedBy: ctx.userId, patientId: patient.id, ...(note ? {note} : {})});
      }
      const appointment = read.context.appointmentId ? s.appointments.find(a => a.id === read.context.appointmentId) : null;
      if (appointment && appointment.patientId === patient.id) appointment.registration = {cardReadId: read.id, at: ctx.at, by: ctx.userId};
      return {patientId: patient.id, message: p.decision === 'zuordnen' ? `Karte dem Fall zugeordnet; übernommen: ${(read.accepted ?? []).join(', ') || 'nichts'}.` : 'Neuer Fall aus Karte (Testadapter) angelegt.',
        extra: {cardReadId: read.id, patientId: patient.id}};
    }
    case 'recordCoverage': {
      // Manuelle Erfassung (Ersatzweg, z. B. PKV ohne Kartenweg, Karte defekt, Beihilfe, Unfall): nachvollziehbar mit Nachweisart.
      ctx.only(p, ['patientId', 'type', 'payerName', 'memberId', 'validFrom', 'validTo', 'proof', 'note', 'replaces', 'kvnrAvailable', 'eRezeptOffered', 'signatureNoted', 'insuredType', 'zip'], 'recordCoverage');
      for (const key of ['kvnrAvailable', 'eRezeptOffered']) if (p[key] !== undefined && typeof p[key] !== 'boolean') ctx.fail(`${key} muss true oder false sein`, 400, 'INVALID_PAYLOAD');
      if (p.type !== 'PKV' && (p.kvnrAvailable !== undefined || p.eRezeptOffered !== undefined)) ctx.fail('kvnrAvailable/eRezeptOffered nur bei PKV', 400, 'INVALID_PAYLOAD');
      const patient = ctx.find(s.patients, p.patientId, 'Fall');
      if (!COVERAGE_TYPES.includes(p.type)) ctx.fail(`type muss ${COVERAGE_TYPES.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      if (!PROOF_TYPES.includes(p.proof)) ctx.fail(`proof muss ${PROOF_TYPES.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      for (const key of ['validFrom', 'validTo']) if (p[key] !== undefined && p[key] !== null && !/^\d{4}-\d{2}-\d{2}$/.test(p[key])) ctx.fail(`${key} als JJJJ-MM-TT`, 400, 'INVALID_PAYLOAD');
      const payerName = p.payerName === undefined || p.payerName === null ? null : ctx.text(p.payerName, 'Kostenträger', 120);
      const memberId = p.memberId === undefined || p.memberId === null ? null : ctx.text(p.memberId, 'Versichertennummer', 30);
      const note = p.note === undefined ? null : ctx.text(p.note, 'Notiz', 300);
      // Ersatzverfahren (Muster 5): Pflichtangaben laut docs/INTEGRATION.md als Demo – Kostenträger, Versichertennummer und Vermerk der Unterschrift.
      // Ersatzverfahren laut KBV (Quellenreview I2): Kassenname, Versichertenart, PLZ und Unterschrift auf Muster 5 nötig;
      // Versichertennummer nur nach Möglichkeit. Name und Geburtsdatum stehen im Fall.
      if (p.insuredType !== undefined && !['mitglied', 'familienversichert', 'rentner'].includes(p.insuredType)) ctx.fail('insuredType muss mitglied, familienversichert oder rentner sein', 400, 'INVALID_PAYLOAD');
      if (p.zip !== undefined && (typeof p.zip !== 'string' || !/^\d{5}$/.test(p.zip))) ctx.fail('zip muss eine fünfstellige Postleitzahl sein', 400, 'INVALID_PAYLOAD');
      if (p.proof === 'ersatzverfahren_muster5' && (!payerName || !p.insuredType || !p.zip || p.signatureNoted !== true)) ctx.fail('Ersatzverfahren: Kassenname, Versichertenart, Postleitzahl und Vermerk der Unterschrift (Muster 5) nötig; Versichertennummer nach Möglichkeit.', 400, 'INVALID_PAYLOAD');
      freezeStartedContacts(s, ctx, patient);
      const before = activeCoverage(patient);
      const coverages = coveragesOf(patient).map(({derived, ...c}) => c);
      const from = startOf(s, ctx, p.validFrom ?? null);
      if (p.replaces) {
        const old = coverages.find(c => c.id === p.replaces);
        if (!old) ctx.fail('Zu ersetzender Eintrag nicht gefunden', 404, 'NOT_FOUND');
        old.active = false; old.endedAt = ctx.at; if (!old.validTo || old.validTo >= from) old.validTo = dayBefore(from);
      }
      const coverage = {id: ctx.id('cov'), type: p.type, payer: payerName ? {name: payerName} : null, memberId, validFrom: from, validTo: p.validTo ?? null, source: 'manuell', sourceAt: ctx.at, sourceBy: ctx.userId,
        ...(p.proof === 'ersatzverfahren_muster5' ? {signatureNoted: true, insuredType: p.insuredType, zip: p.zip} : {}),
        proof: p.proof, checkStatus: ['versicherungsnachweis', 'versicherungsschein', 'ersatzbescheinigung_kim'].includes(p.proof) ? 'nachweis_gesehen' : 'ungeprueft', active: true, ...(note ? {note} : {}),
        // PKV: kein eGK-Kartenprozess (PKV-Verband); für E-Rezept zählt, ob eine KVNR vorliegt und der Versicherer es anbietet.
        ...(p.type === 'PKV' ? {kvnrAvailable: p.kvnrAvailable ?? null, eRezeptOffered: p.eRezeptOffered ?? null} : {})};
      // Beihilfe ist ein zusätzlicher Erstattungskontext und ersetzt keine Versicherung.
      if (p.type !== 'beihilfe' && !p.replaces) endCoverages(coverages, from, ctx);
      patient.coverages = [...coverages, coverage];
      if (p.type !== 'beihilfe') patient.insurance = ['GKV', 'PKV'].includes(p.type) ? p.type : patient.insurance;
      // Prüfaufgabe nur bei echter Änderung (Art, Kostenträger oder Versichertennummer), nicht bei gleicher Angabe (R17).
      const changed = p.type !== 'beihilfe' && (before?.type !== p.type || (payerName && before?.payer?.name !== payerName) || (memberId && before?.memberId !== memberId));
      if (changed) onCoverageChanged(s, ctx, patient, {from});
      // Zehn-Tage-Frist nur, wenn kein gültiger Nachweis vorliegt (KBV; Quellenreview I1) – nicht beim Ersatzverfahren.
      if (p.proof === 'karte_vergessen') s.tasks.push({id: ctx.id('task'), patientId: patient.id, title: 'Versicherungsnachweis fehlt: innerhalb von zehn Tagen nachreichen lassen (laut KBV)', assigneeId: 'mfa-1', status: 'open', dueTime: '', createdAt: ctx.at, kind: 'versicherung', source: 'registrierung'});
      return {patientId: patient.id, message: `Versicherung manuell erfasst (${COVERAGE_LABELS[p.type]}, Nachweis: ${p.proof}).`, extra: {coverageId: coverage.id}};
    }
    case 'simulateVsdCheck': {
      // Nur Simulation: kein Versichertenstammdatenmanagement, kein Prüfungsnachweis, kein Leistungsanspruch.
      ctx.only(p, ['patientId', 'coverageId'], 'simulateVsdCheck');
      const patient = ctx.find(s.patients, p.patientId, 'Fall');
      const coverage = (patient.coverages ?? []).find(c => c.id === p.coverageId);
      if (!coverage) ctx.fail('Versicherungseintrag nicht gefunden', 404, 'NOT_FOUND');
      if (coverage.type !== 'GKV' || coverage.source !== 'karte') ctx.fail('Die simulierte Stammdatenprüfung gibt es nur für per Karte gelesene GKV-Einträge.', 409, 'NOT_APPLICABLE');
      const quarter = `${ctx.at.slice(0, 4)}-Q${Math.floor((Number(ctx.at.slice(5, 7)) - 1) / 3) + 1}`;
      coverage.vsdCheck = {at: ctx.at, by: ctx.userId, quarter, result: 'simuliert', proofCode: null, note: 'Simulation ohne Abgleich mit einem Fachdienst; einen Prüfungsnachweis liefert nur eine echte VSDM-Anbindung.'};
      coverage.checkStatus = 'stammdaten_simuliert';
      return {patientId: patient.id, message: 'Stammdatenprüfung simuliert (kein echter Abgleich). Leistungsanspruch nicht festgestellt.', extra: {coverageId: coverage.id}};
    }
    case 'setContactRoute': {
      // Abrechnungsweg des Kontakts ausdrücklich setzen (z. B. Unfallweg, Selbstzahler-Termin). Abgeschlossene Kontakte bleiben, wie sie sind.
      ctx.only(p, ['appointmentId', 'routeType', 'coverageId', 'note'], 'setContactRoute');
      const a = ctx.find(s.appointments, p.appointmentId, 'Termin');
      if (a.status === 'completed') ctx.fail('Abgeschlossener Kontakt: Abrechnungsweg bleibt unverändert.', 409, 'CONTACT_CLOSED');
      if ((s.billing ?? []).some(b => b.appointmentId === a.id && b.status === 'approved')) ctx.fail('Abrechnung des Kontakts ist bereits freigegeben; Änderung nur nach Rücknahme.', 409, 'BILLING_APPROVED');
      if (!ROUTE_TYPES.includes(p.routeType)) ctx.fail(`routeType muss ${ROUTE_TYPES.join(', ')} sein`, 400, 'INVALID_PAYLOAD');
      const patient = ctx.find(s.patients, a.patientId, 'Fall');
      if (p.coverageId && !coveragesOf(patient).some(c => c.id === p.coverageId)) ctx.fail('Versicherungseintrag gehört nicht zu diesem Fall', 400, 'INVALID_PAYLOAD');
      const note = p.note === undefined ? null : ctx.text(p.note, 'Notiz', 300);
      // Unfallweg nur nach ausdrücklicher (D-)ärztlicher Entscheidung, nie automatisch aus einer Patientenangabe.
      if (p.routeType === 'unfall') { ctx.requireDoctor(ctx.user); if (!note) ctx.fail('Unfallweg nur mit Notiz zur ärztlichen Entscheidung (D-Arzt-Verfahren prüfen).', 409, 'NOTE_REQUIRED'); }
      a.billingRoute = snapshotRoute(patient, a, ctx, {routeType: p.routeType, coverageId: p.coverageId ?? null, note});
      return {patientId: a.patientId, message: `Abrechnungsweg des Kontakts: ${p.routeType}.`, extra: {appointmentId: a.id}};
    }
    case 'addSelfPayService': {
      // Gesonderte Selbstzahlerleistung bei einem (z. B. GKV-)Kontakt. Die schriftliche Vereinbarung vor der Leistung wird hier
      // nur als Demo-Bestätigung erfasst; keine Preise, keine Rechnung.
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['appointmentId', 'label', 'goaeCode', 'agreementConfirmed'], 'addSelfPayService');
      const a = ctx.find(s.appointments, p.appointmentId, 'Termin');
      if (a.status === 'cancelled') ctx.fail('Termin ist abgesagt', 409, 'APPOINTMENT_CANCELLED');
      const label = ctx.text(p.label, 'Leistung', 120);
      if (p.agreementConfirmed !== true) ctx.fail('Ohne bestätigte schriftliche Vereinbarung (Demo) keine Selbstzahlerleistung.', 409, 'AGREEMENT_REQUIRED');
      const goaeCode = p.goaeCode === undefined || p.goaeCode === null || p.goaeCode === '' ? null : ctx.text(p.goaeCode, 'GOÄ-Ziffer', 12);
      // Ziffer muss im hinterlegten GOÄ-Katalog stehen; keine erfundenen Ziffern.
      if (goaeCode && !findGoae(goaeCode)) ctx.fail(`GOÄ-Ziffer ${goaeCode} steht nicht im hinterlegten Katalog.`, 400, 'UNKNOWN_CODE');
      a.selfPayServices = [...(a.selfPayServices ?? []), {id: ctx.id('selbst'), label, goaeCode, goaeTitle: goaeCode ? findGoae(goaeCode).title : null, routeType: 'selbstzahler', agreement: {confirmed: true, at: ctx.at, by: ctx.userId, note: 'Demo-Bestätigung, kein unterschriebenes Formular'}, createdAt: ctx.at}];
      return {patientId: a.patientId, message: 'Gesonderte Selbstzahlerleistung erfasst (Abrechnungsweg nur für diese Leistung).', extra: {appointmentId: a.id}};
    }
    case 'removeSelfPayService': {
      ctx.requireDoctor(ctx.user);
      ctx.only(p, ['appointmentId', 'serviceId'], 'removeSelfPayService');
      const a = ctx.find(s.appointments, p.appointmentId, 'Termin');
      if (a.status === 'completed') ctx.fail('Abgeschlossener Kontakt bleibt unverändert.', 409, 'CONTACT_CLOSED');
      const before = (a.selfPayServices ?? []).length;
      a.selfPayServices = (a.selfPayServices ?? []).filter(x => x.id !== p.serviceId);
      if (a.selfPayServices.length === before) ctx.fail('Leistung nicht gefunden', 404, 'NOT_FOUND');
      return {patientId: a.patientId, message: 'Selbstzahlerleistung entfernt.', extra: {appointmentId: a.id}};
    }
    default: ctx.fail('Unbekannte Aktion');
  }
}

function addCoverageFromCard(s, ctx, patient, read) {
  const insurance = read.data.insurance ?? {};
  const appointment = read.context.appointmentId ? s.appointments.find(a => a.id === read.context.appointmentId) : null;
  // Der Kontext-Termin (heutige Ankunft) bekommt den neuen Stand; nur andere begonnene Kontakte werden mit dem alten festgehalten.
  freezeStartedContacts(s, ctx, patient, {except: appointment?.patientId === patient.id ? appointment.id : null});
  const coverages = coveragesOf(patient).map(({derived, ...c}) => c);
  const same = coverages.find(c => c.active !== false && c.type === insurance.type && c.memberId && c.memberId === insurance.memberId);
  if (same) { Object.assign(same, {checkStatus: 'karte_gelesen', lastCardReadId: read.id, lastCardReadAt: ctx.at}); patient.coverages = coverages; return same; }
  const from = startOf(s, ctx, null, appointment);
  // R13 Schleife 2 (RM2-6): Füllt die Karte einen bisher leeren Kostenträger (keine Versicherung, Art „unbekannt“ oder ohne
  // Versichertennummer und Kostenträger), ist das keine Versicherungsänderung – keine Prüfaufgabe für künftige Termine.
  const filled = c => c.active !== false && c.type && c.type !== 'unbekannt' && (c.memberId || c.payer?.name || c.payer?.ik);
  const wasEmpty = !coverages.some(filled);
  endCoverages(coverages, from, ctx);
  const coverage = {id: ctx.id('cov'), type: COVERAGE_TYPES.includes(insurance.type) ? insurance.type : 'unbekannt', payer: insurance.payer ? {...insurance.payer} : null, memberId: insurance.memberId ?? null,
    validFrom: from, validTo: null, source: 'karte', sourceAt: ctx.at, sourceBy: ctx.userId, cardReadId: read.id, checkStatus: 'karte_gelesen', active: true};
  patient.coverages = [...coverages, coverage];
  if (['GKV', 'PKV'].includes(coverage.type)) patient.insurance = coverage.type;
  // Den Kontext-Termin mit dem neuen Stand festhalten, damit er abrechenbar ist (R5).
  if (appointment && appointment.patientId === patient.id && appointment.status !== 'booked' && appointment.status !== 'completed') appointment.billingRoute = snapshotRoute(patient, appointment, ctx);
  if (!wasEmpty) onCoverageChanged(s, ctx, patient, {from, appointmentId: appointment?.id ?? null});
  return coverage;
}
// Versicherungswechsel: eingefrorene Kontakte bleiben; für künftige, noch nicht eingefrorene Termine entsteht eine Prüfaufgabe.
function onCoverageChanged(s, ctx, patient, {from = null, appointmentId = null} = {}) {
  const future = s.appointments.filter(a => a.patientId === patient.id && a.status === 'booked' && !a.billingRoute && a.id !== appointmentId && (!from || a.date >= from));
  if (!future.length) return;
  if (s.tasks.some(t => t.patientId === patient.id && t.kind === 'versicherung' && t.status !== 'done')) return;
  s.tasks.push({id: ctx.id('task'), patientId: patient.id, title: 'Versicherungsänderung prüfen (künftige Termine)', assigneeId: 'mfa-1', status: 'open', dueTime: '', createdAt: ctx.at, kind: 'versicherung', source: 'registrierung'});
}

// Übersicht für Akte und Anmeldung: Versicherungseinträge mit Herkunft und Prüfstatus, offene Kartenlesevorgänge, Hinweis zum Leistungsanspruch.
export function registrationView(s, patientId) {
  lists(s);
  const patient = s.patients.find(p => p.id === patientId);
  if (!patient) return null;
  return {adapter: ADAPTER, coverages: coveragesOf(patient).map(c => ({...c, typeLabel: COVERAGE_LABELS[c.type], checkLabel: CHECK_STATUS_LABELS[c.checkStatus] ?? c.checkStatus})), entitlementNote: ENTITLEMENT_NOTE,
    cardReads: s.cardReads.filter(r => r.patientId === patientId || r.context?.patientId === patientId).map(r => ({id: r.id, at: r.at, by: r.by, status: r.status, state: r.state, mode: r.mode})),
    masterDataHistory: structuredClone(patient.masterDataHistory ?? []), cardNote: 'Auf der Versichertenkarte liegt keine Patientenakte. Lokale Akte und eine gegebenenfalls separat angebundene ePA sind getrennt.'};
}
