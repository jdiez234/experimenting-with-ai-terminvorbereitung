// Seed v20 (Runde 13, Paket S): Demofälle der Praxisplattform. Ausschließlich erfundene Personen, Daten und Texte; keine echten
// Anbindungen (Post, D-Bericht, AU sind simuliert). Wird von createSeed (src/seed.mjs) am Demotag 2026-11-09 angewendet, vor einer
// Verschiebung auf den Testtag (shiftSeedDates verschiebt alle Daten mit). Vertrag: docs/API.md „Ergänzung Runde 13“, Abschnitt Seed v20.
import {ICD_CATALOG, ICD_VERSION} from './clinical.mjs';
import {buildPrepIntakes} from './prep-seed.mjs';
import {deriveIntake} from './portal.mjs';
import {CERTIFICATE_DEMO_MARK, CERTIFICATE_TRANSMISSION} from './certificates.mjs';
import {MAIL_NOTICE} from './practice.mjs';
import {PRACTICE_DEFAULTS, R13_ORIGIN} from './practice-common.mjs';

const D = '2026-11-09';
const at = (date, clock) => `${date}T${clock}:00`;
const loc = (id, base, details = {}) => ({id, confirmed: true, radiatesTo: [], ...base, details});
const translit = value => value.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z]+/g, '.');

// Hausarztpraxen (erfunden) für die Empfängervorbelegung des Arztbriefs.
const GP = Object.freeze([
  {name: 'Hausarztpraxis Dr. Erfunden (Demo)', place: 'Demostadt'},
  {name: 'Gemeinschaftspraxis am Beispielplatz (Demo)', place: 'Musterdorf'}
]);

// Erfundene Person mit fünf Quellen wie die übrigen Seed-Fälle. appointmentId: Quellen gehören zu diesem (früheren) Kontakt.
function person({id, name, age, birthDate, gender, insurance, region, laterality, visit, reported, observed, assessment, plan, history, facts, missing, appointmentId = null, findings = []}) {
  const src = (n, title, type, section, text, time) => ({id: `source-${id}-${n}`, title, type, text, section, createdAt: time, ...(appointmentId ? {appointmentId} : {})});
  const stamp = appointmentId ? null : at(D, '07:30');
  return {id, name, initials: name.split(' ').map(x => x[0]).join(''), age, birthDate, gender, synthetic: true, caseTitle: `${region} · ${visit}`, bodyRegion: region, laterality,
    summary: `Erfundener Demonstrationsfall (${region}, Seite: ${laterality}). Angaben dienen ausschließlich dem Testen des Praxisablaufs.`, history, documentedFacts: [...facts], missingInfo: [...missing], insurance,
    assessmentFindings: findings.map((f, i) => ({id: `finding-${id}-${i + 1}`, text: f.text, status: f.status, side: f.side, icd: f.icd, sourceId: `source-${id}-3`})), services: [],
    sources: [
      src(1, 'Synthetische Patientenangaben', 'intake', 'reported', reported, stamp ?? `${appointmentId ? '' : ''}`),
      src(2, 'Synthetische Gesprächsnotiz', 'note', 'observed', observed, stamp ?? ''),
      src(3, 'Ärztlich vorgegebene Demo-Notiz', 'physician', 'assessment', assessment, stamp ?? ''),
      src(4, 'Synthetische Vereinbarung', 'note', 'plan', plan, stamp ?? ''),
      src(5, 'Synthetische Vorgeschichte', 'history', 'reported', history, stamp ?? '')
    ]};
}

export const R13_PATIENTS = Object.freeze([
  // D-Arzt-Fall (AA-5): Arbeitsunfall Knie rechts, Erstvorstellung am Folgetag.
  {id: 'syn-033', name: 'Kai Lorenz', age: 34, birthDate: '1992-02-11', gender: 'männlich', insurance: 'GKV', region: 'Knie', laterality: 'rechts', visit: 'Arbeitsunfall (D-Arzt-Verfahren)',
    appointmentId: 'appt-r13-darzt', contactDate: '2026-11-06',
    reported: 'Erfundene Person berichtet: Am Vortag bei der Arbeit im Lager von einer Palette abgerutscht und mit dem rechten Knie verdreht. Seitdem Schmerzen beim Gehen und beim Treppensteigen. Kein Ausrutscher auf dem Arbeitsweg.',
    observed: 'Demo-Gesprächsnotiz: Die erfundene Person kommt mit leichtem Hinken. Schwellung am rechten Knie innen, Druckschmerz am inneren Gelenkspalt. Kein Erguss tastbar.',
    assessment: 'Ärztliche Demo-Notiz (erfunden): Unfallhergang und Befund am rechten Knie aufgenommen; eine abschließende Diagnose ist nicht dokumentiert. D-Arzt-Verfahren eingeleitet.',
    plan: 'Erfundene Vereinbarung: Schonung, Kühlung, Kontrolle in einer Woche. Arbeitsunfähigkeit für eine Woche besprochen.',
    history: 'Synthetische Vorgeschichte: Keine früheren Beschwerden am rechten Knie. Keine Operationen. Keine Dauermedikation.',
    facts: ['Arbeitsunfall am 05.11. (Eigenangabe)', 'Schwellung rechtes Knie innen'], missing: ['D-Bericht (simuliert, FLAG-CON-15)']},
  // Warnzeichen- und Sichtungsfall mit Voranamnese (Seed-Lücke R13-A1): Knie-TEP links, warm und geschwollen.
  {id: 'syn-034', name: 'Frieda Lang', age: 71, birthDate: '1955-03-28', gender: 'weiblich', insurance: 'GKV', region: 'Knie', laterality: 'links', visit: 'Erstvorstellung · Terminvorbereitung',
    reported: 'Erfundene Person bittet um einen Termin: Das linke Knie mit künstlichem Gelenk ist seit einigen Tagen dicker und warm.',
    observed: 'Demo-Notiz: Der Termin hat noch nicht stattgefunden; Beobachtungen sind nicht dokumentiert.',
    assessment: 'Demo-Notiz: Eine ärztliche Einschätzung liegt vor dem Termin nicht vor.',
    plan: 'Erfundene Vereinbarung: Erstvorstellung ist gebucht, Terminvorbereitung über das Portal.',
    history: 'Synthetische Vorgeschichte: Künstliches Kniegelenk links vor einigen Jahren in einer Klinik (erfunden). Unterlagen liegen nicht vor.',
    facts: ['Künstliches Kniegelenk links (Eigenangabe)'], missing: ['OP-Bericht der Klinik']},
  // Recall überfällig: Kontrolle nach Achillessehnenbeschwerden, Auftrag an das Team, Zeitraum vorbei.
  {id: 'syn-035', name: 'Uwe Sommerfeld', age: 58, birthDate: '1968-09-04', gender: 'männlich', insurance: 'GKV', region: 'Sprunggelenk', laterality: 'links', visit: 'Verlaufskontrolle (früherer Kontakt)',
    appointmentId: 'appt-r13-recall1', contactDate: '2026-10-13',
    reported: 'Erfundene Person berichtet: Ziehen an der linken Ferse hinten beim Laufen seit etwa zwei Monaten, morgens stärker.',
    observed: 'Demo-Gesprächsnotiz: Keine Schwellung, Druckschmerz an der linken Achillessehne oberhalb des Ansatzes.',
    assessment: 'Ärztliche Demo-Notiz (erfunden): Beschwerden an der linken Achillessehne, Verlauf beobachten.',
    plan: 'Erfundene Vereinbarung: Dehnübungen. Kontrolle in etwa drei Wochen; das Team vereinbart den Termin.',
    history: 'Synthetische Vorgeschichte: Läuft regelmäßig. Keine Operationen.',
    facts: ['Beschwerden an der linken Achillessehne (Eigenangabe)'], missing: ['Kontrolltermin noch nicht vereinbart']},
  // Recall fällig: Befundbesprechung Schulter, Patientin meldet sich (noch nicht gemeldet).
  {id: 'syn-036', name: 'Edith Ahrens', age: 63, birthDate: '1962-12-17', gender: 'weiblich', insurance: 'PKV', region: 'Schulter', laterality: 'links', visit: 'Befundgespräch (früherer Kontakt)',
    appointmentId: 'appt-r13-recall2', contactDate: '2026-10-19',
    reported: 'Erfundene Person berichtet: Schmerzen in der linken Schulter beim Anheben des Arms seit dem Sommer.',
    observed: 'Demo-Gesprächsnotiz: Mitgebrachter Ultraschallbefund einer anderen Praxis (erfunden) liegt vor.',
    assessment: 'Ärztliche Demo-Notiz (erfunden): Befund besprochen, konservativer Versuch.',
    plan: 'Erfundene Vereinbarung: Kontrolle in etwa drei Wochen; die Patientin meldet sich zur Terminvereinbarung.',
    history: 'Synthetische Vorgeschichte: Keine Operationen an der Schulter.',
    facts: ['Schulterschmerz links beim Anheben (Eigenangabe)'], missing: ['Rückmeldung der Patientin zum Kontrolltermin']}
].map(x => Object.freeze(x)));

// Voranamnese des Sichtungsfalls (wie DEMO_DAY_CASES in src/prep-seed.mjs).
const SIGHTING_CASE = Object.freeze({key: 'r13-sicht', patientId: 'syn-034', appointmentId: 'appt-r13-sicht', depth: 'kern', skipped: [], confirmAt: [at(D, '07:42')],
  steps: [
    {at: at(D, '07:31'), mode: 'dialog', patch: {'concern.urgentSigns': ['keine']}},
    {at: at(D, '07:36'), mode: 'dialog', patch: {'concern.locations': [loc('s1', {zoneId: 'knie-vorne-links', precision: 'ungefaehr', radiation: 'nein', main: true}, {'concern.since': 'tage', 'concern.course': 'schlechter',
      'concern.activities': [{activity: 'treppe', status: 'schwerer'}, {activity: 'gehen', status: 'schwerer'}], 'concern.siteSurgery': ['kuenstliches_gelenk'], 'concern.observations': ['schwellung', 'rot_warm'],
      'concern.onset': 'allmaehlich', 'concern.triggers': ['belastung'], 'concern.treatmentsTried': ['keine'], 'concern.intensity': '6', 'concern.intensityRef': 'meistens'})],
      'concern.bloodThinner': 'nein', 'concern.allergies': {state: 'bekannt', text: 'Pflaster'}, 'concern.allergyKinds': ['pflaster'], 'concern.injuryAny': 'nein'}},
    {at: at(D, '07:40'), mode: 'dialog', patch: {'concern.goal': 'Erfundenes Ziel: wieder ohne Schmerzen einkaufen gehen', 'concern.visitWish': ['ursache'], 'concern.conditionKinds': ['keine'], 'concern.painMeds': 'bedarf'}}
  ]});

const TEXT_BLOCKS = Object.freeze([
  // R13 Schleife 1 (RB1-03, FLAG-PRX-08): Lückentext statt fertiger Negativbefunde – dokumentiert wird nur, was untersucht wurde.
  {id: 'tb-knie', kind: 'normalbefund', region: 'Knie', title: 'Untersuchung Knie (Lückentext)', text: 'Inspektion: Schwellung … Rötung … Achse … Palpation: Erguss … Druckschmerz Gelenkspalt … Patella … Beweglichkeit: Streckung/Beugung …/…/… Bandführung: … Durchblutung, Motorik, Sensibilität: …'},
  {id: 'tb-schulter', kind: 'normalbefund', region: 'Schulter', title: 'Untersuchung Schulter (Lückentext)', text: 'Inspektion: Atrophie … Schwellung … Palpation: Druckschmerz … Beweglichkeit aktiv/passiv: Abduktion … Flexion … Rotation … Kraft: … Durchblutung, Motorik, Sensibilität: …'},
  {id: 'tb-huefte', kind: 'normalbefund', region: 'Hüfte', title: 'Untersuchung Hüfte (Lückentext)', text: 'Inspektion: Gangbild … Palpation: Druckschmerz Trochanter … Beweglichkeit: Flexion … Innen-/Außenrotation …/… Leistenschmerz bei Rotation … Durchblutung, Motorik, Sensibilität: …'},
  {id: 'tb-lws', kind: 'normalbefund', region: 'Lendenwirbelsäule', title: 'Untersuchung LWS (Lückentext)', text: 'Inspektion: Lot … Beckenstand … Palpation: Klopfschmerz … Druckschmerz paravertebral … Beweglichkeit: Finger-Boden-Abstand … cm. Neurologie: Kraft … Reflexe … Sensibilität … Lasègue …'},
  {id: 'tb-osg', kind: 'normalbefund', region: 'Sprunggelenk', title: 'Untersuchung Sprunggelenk (Lückentext)', text: 'Inspektion: Schwellung … Hämatom … Palpation: Druckschmerz Außenknöchel … Innenknöchel … Beweglichkeit: … Bandführung: … Durchblutung, Motorik, Sensibilität: …'},
  {id: 'tb-injektion', kind: 'protokoll', title: 'Injektionsprotokoll (Lückentext)', text: 'Aufklärung: erfolgt am … (Bogen …). Stelle und Seite: … Zugang: … Präparat und Charge: … Menge: … Hautdesinfektion und Asepsis: … Verträglichkeit: … Hinweise nach der Spritze: …'}
].map(b => Object.freeze({...b, origin: R13_ORIGIN, label: `${R13_ORIGIN} (FLAG-PRX-08)`, approval: 'ausstehend', flag: 'FLAG-PRX-08', template: true})));

// Statuszeiten der Besuche des Demotags (Wartezimmer).
const STATUS_TIMES = Object.freeze({
  'appt-1': {arrived: '07:52', preparing: '07:54', ready: '07:57', in_consultation: '08:01', aftercare: '08:27', completed: '08:31'},
  'appt-2': {arrived: '08:38', preparing: '08:40', ready: '08:44', in_consultation: '08:47', aftercare: '09:28'},
  'appt-3': {arrived: '09:21', preparing: '09:23', ready: '09:30', called: '09:33', in_consultation: '09:34'},
  'appt-4': {arrived: '10:02', preparing: '10:05', ready: '10:12'},
  'appt-5': {arrived: '10:51'},
  'appt-17': {arrived: '14:22', preparing: '14:24', ready: '14:27', in_consultation: '14:31', aftercare: '14:58'}
});

const seedDoc = (id, patient, appointmentId, createdAt, approvedAt, simulationSections) => ({id, patientId: patient.id, appointmentId, status: approvedAt ? 'approved' : 'draft', draftMode: 'simulation',
  provenance: {mode: 'simulation', provider: 'local-rules', generatedAt: createdAt}, sections: simulationSections(patient, appointmentId), version: 1, humanEdited: false, createdAt,
  updatedAt: approvedAt || createdAt, ...(approvedAt ? {approvedBy: 'doctor', approvedAt} : {}), history: []});

// Wendet Seed v20 auf den Seed am Demotag an (verändert seed). helpers: {simulationSections, addMinutes, duration}.
export function applyR13Seed(seed, {simulationSections, addMinutes, duration}) {
  const byId = id => seed.patients.find(p => p.id === id);
  const appt = id => seed.appointments.find(a => a.id === id);
  // 1 · Neue Personen (Quellen früherer Kontakte tragen appointmentId und das Datum des Kontakts).
  for (const entry of R13_PATIENTS) {
    const p = person(entry);
    const stamp = entry.contactDate ? at(entry.contactDate, '09:00') : at(D, '07:30');
    p.sources = p.sources.map(x => ({...x, createdAt: x.createdAt || stamp}));
    seed.patients.push(p);
  }
  const push = (a, type) => seed.appointments.push({doctorId: 'doctor', assistantId: 'mfa-1', notes: '', ...a, end: addMinutes(a.start, duration(type)), type});
  push({id: 'appt-r13-darzt', patientId: 'syn-033', date: '2026-11-06', start: '10:00', roomId: 'room-1', status: 'aftercare', notes: 'Synthetischer Beispieltermin · Arbeitsunfall, D-Arzt-Verfahren (Demo)',
    statusTimes: {arrived: at('2026-11-06', '09:48'), ready: at('2026-11-06', '09:57'), in_consultation: at('2026-11-06', '10:01'), aftercare: at('2026-11-06', '10:40')},
    billingRoute: {routeType: 'unfall', coverageId: 'syn-033-cov-seed', coverageType: 'GKV', payerName: null, checkStatus: 'seed', source: 'seed', fixedAt: at('2026-11-06', '10:05'), fixedBy: 'doctor', note: 'D-Arzt-Verfahren: Arbeitsunfall (erfunden)'},
    accident: {date: '2026-11-05', time: '14:20', place: 'Lager der Arbeitsstelle', kind: 'arbeitsunfall', employer: 'Erfundene Logistik GmbH (Demo)', uvCarrier: 'Erfundene Berufsgenossenschaft (Demo)',
      course: 'Beim Abladen von einer Palette abgerutscht, rechtes Knie verdreht (Angabe des Patienten).', firstAid: 'Kühlung vor Ort', recordedBy: 'mfa-1', recordedAt: at('2026-11-06', '09:50')}}, 'initial');
  push({id: 'appt-r13-sicht', patientId: 'syn-034', date: '2026-11-26', start: '13:00', roomId: 'room-2', status: 'booked', notes: 'Synthetischer Beispieltermin · Erstvorstellung · Terminvorbereitung mit Sichtung (Demo)'}, 'initial');
  push({id: 'appt-r13-recall1', patientId: 'syn-035', date: '2026-10-13', start: '09:00', roomId: 'room-2', status: 'completed', notes: 'Synthetischer früherer Kontakt · Verlaufskontrolle Achillessehne'}, 'followup');
  push({id: 'appt-r13-recall2', patientId: 'syn-036', date: '2026-10-19', start: '10:30', roomId: 'room-1', status: 'completed', notes: 'Synthetischer früherer Kontakt · Befundgespräch Schulter'}, 'findings');
  push({id: 'appt-r13-eswt3', patientId: 'syn-005', date: '2026-11-16', start: '11:00', roomId: 'room-1', status: 'booked', notes: 'Synthetischer Beispieltermin · ESWT-Serie, Termin 3 von 3',
    series: {id: 'serie-r13-1', index: 3, count: 3, label: 'ESWT-Serie'}}, 'eswt');
  appt('appt-5').series = {id: 'serie-r13-1', index: 2, count: 3, label: 'ESWT-Serie'};
  // Dokumente: D-Arzt-Besuch freigegeben, frühere Kontakte der Recall-Fälle freigegeben.
  seed.documents.push(seedDoc('doc-r13-darzt', byId('syn-033'), 'appt-r13-darzt', at('2026-11-06', '10:35'), at('2026-11-06', '10:40'), simulationSections),
    seedDoc('doc-r13-recall1', byId('syn-035'), 'appt-r13-recall1', at('2026-10-13', '09:25'), at('2026-10-13', '09:30'), simulationSections),
    seedDoc('doc-r13-recall2', byId('syn-036'), 'appt-r13-recall2', at('2026-10-19', '10:55'), at('2026-10-19', '11:00'), simulationSections)
  );
  for (const id of ['appt-r13-recall1', 'appt-r13-recall2']) appt(id).diagnosesVersion = 1;
  seed.diagnoses.push(
    {id: 'diag-r13-recall1', appointmentId: 'appt-r13-recall1', patientId: 'syn-035', date: '2026-10-13', text: 'Beschwerden der linken Achillessehne', status: 'verdacht', side: 'links', code: null, catalog: ICD_CATALOG, catalogVersion: ICD_VERSION, origin: 'manual', confirmedBy: 'doctor', confirmedAt: at('2026-10-13', '09:30')},
    {id: 'diag-r13-recall2', appointmentId: 'appt-r13-recall2', patientId: 'syn-036', date: '2026-10-19', text: 'Schulterschmerz links beim Anheben', status: 'gesichert', side: 'links', code: null, catalog: ICD_CATALOG, catalogVersion: ICD_VERSION, origin: 'manual', confirmedBy: 'doctor', confirmedAt: at('2026-10-19', '11:00')});
  // 2 · Kontaktdaten (synthetisch, nie zustellbar) und Hausarztpraxen.
  seed.patients.forEach((p, index) => {
    p.phone ??= `0000 1${String(index + 1).padStart(5, '0')}`;
    p.email ??= `${translit(p.name)}@beispiel.invalid`;
    p.gp ??= index % 3 === 2 ? null : GP[index % 2];
  });
  // 3 · Wartezimmer am Demotag.
  for (const [id, times] of Object.entries(STATUS_TIMES)) appt(id).statusTimes = Object.fromEntries(Object.entries(times).map(([k, v]) => [k, at(D, v)]));
  Object.assign(appt('appt-3'), {called: {at: at(D, '09:33'), by: 'mfa-1', roomId: 'room-1'}, currentRoomId: 'room-1'});
  appt('appt-2').currentRoomId = 'room-2';
  // 4 · CAVE Nina Bach (Telefon, Wirkstoff, noch nicht ärztlich bestätigt) und Dauerdiagnose Marta Kühn.
  byId('syn-007').alerts = [{id: 'cave-r13-1', kind: 'blutverduenner', label: 'Blutverdünner: Apixaban', substance: 'Apixaban', detail: 'Tabletten, laut Telefonat mit der Patientin (erfundene Angabe)', source: 'telefon', recordedBy: 'mfa-1', recordedAt: at('2026-11-06', '11:12')}];
  const marta = seed.diagnoses.find(d => d.id === 'diag-15-1');
  if (marta) Object.assign(marta, {longTerm: true, longTermSince: at('2026-10-28', '10:30'), longTermBy: 'doctor'});
  // 5 · Voranamnese mit Sichtung „heute“ (PR5: künstliches Gelenk, gerötet/warm) und die offenen Aufgaben dazu.
  const built = buildPrepIntakes(D, seed.appointments, {cases: [SIGHTING_CASE], patients: seed.patients});
  for (const intake of built.intakes) {
    intake.review = {team: {status: 'offen', by: null, at: null}, doctor: {status: 'offen', by: null, at: null}, question: null};
    intake.taskIds = ['task-r13-sicht', 'task-r13-sicht-arzt'];
    seed.intakes.push(intake);
  }
  // 5b · Integration Schleife 1 (AM-6): offene Frage aus dem Portal (Hanne Vogt, Kontaktweg Rückruf mit Nummer). Abgeleitete Felder
  // (Weg, Fehlendes, Zusammenfassung) rechnet die Portal-Logik wie beim echten Absenden.
  {
    const hv = byId('syn-018');
    const q = {id: 'intake-r13-frage', seeded: 'r13', tokenHash: null, channel: 'portal', kind: 'frage', status: 'eingereicht', patientId: hv.id,
      identity: {returning: null, name: hv.name, birthDate: hv.birthDate ?? null, insurance: ['GKV', 'PKV'].includes(hv.insurance) ? hv.insurance : null, accident: null, accidentDate: null, accidentPlace: null,
        contact: {preference: 'rueckruf', phone: hv.phone ?? '0000 100018'}},
      concern: {region: null, side: null, since: null, course: null, impairment: null, topic: null, urgentSigns: null, priorExams: null, priorTreatments: null,
        text: 'Erfundenes Beispiel. Ist der MRT-Befund meines rechten Knies schon bei Ihnen angekommen? Ich möchte ihn beim nächsten Termin besprechen.',
        medications: {state: null}, allergies: {state: null}, conditions: {state: null}, unknown: [], answerStates: {}},
      path: null, suggestedType: null, flags: [], missing: [], questions: {asked: 0, max: 8, askedFields: []}, summary: null,
      review: {team: {status: 'offen', by: null, at: null}, doctor: {status: 'nicht_erforderlich', by: null, at: null}, question: null},
      prefilled: ['identity.name', 'identity.birthDate', 'identity.insurance'], taskIds: ['task-r13-frage'], uploads: [],
      history: [{at: at(D, '07:55'), actor: 'patient', action: 'startIntake'}, {at: at(D, '07:56'), actor: 'patient', action: 'submitIntake', status: 'eingereicht'}],
      createdAt: at(D, '07:55'), updatedAt: at(D, '07:56'), submittedAt: at(D, '07:56')};
    const derived = deriveIntake(q, seed.settings.portalRules, {at: at(D, '07:56')});
    Object.assign(q, {path: derived.path, suggestedType: derived.suggestedType, flags: derived.flags, questions: derived.questions, missing: derived.missing, summary: derived.summary});
    seed.intakes.push(q);
    seed.tasks.push({id: 'task-r13-frage', patientId: hv.id, title: 'Frage aus dem Portal beantworten', assigneeId: 'mfa-1', status: 'open', dueTime: '', createdAt: at(D, '07:56'), kind: 'portal', portalTask: 'question', intakeId: q.id, source: 'portal'});
  }
  // 6 · Aufgaben: Sichtung (Schwester informiert Arzt), ärztliche Prüfung, Recall-Aufgaben.
  seed.tasks.push(
    {id: 'task-r13-sicht', patientId: 'syn-034', title: 'Sichtung heute: Arzt informieren – Implantat mit Entzündungszeichen: Vorderseite des linken Knies (Kniescheibe) (PR5). Anruf bei der Patientin nur nach ärztlicher Entscheidung (Eingang 07:42)',
      assigneeId: 'mfa-1', status: 'open', dueTime: '09:30', createdAt: at(D, '07:42'), kind: 'portal', portalTask: 'sichtung:fall', intakeId: 'intake-prep-r13-sicht', source: 'portal'},
    {id: 'task-r13-sicht-arzt', patientId: 'syn-034', title: 'Ärztliche Prüfung heute: Terminvorbereitung – Implantat mit Entzündungszeichen: Vorderseite des linken Knies (Kniescheibe) (PR5)',
      assigneeId: 'doctor', status: 'open', dueTime: '09:30', createdAt: at(D, '07:42'), kind: 'portal', portalTask: 'doctor', intakeId: 'intake-prep-r13-sicht', source: 'portal'},
    {id: 'task-r13-recall1', patientId: 'syn-035', title: 'Folgetermin vereinbaren: Verlaufskontrolle, 26.10.2026–06.11.2026', assigneeId: 'mfa-1', status: 'open', dueTime: '', dueDate: '2026-10-26',
      createdAt: at('2026-10-13', '09:31'), kind: 'followup', followUpId: 'followup-r13-recall1', source: 'followup'},
    {id: 'task-r13-recall2', patientId: 'syn-036', title: 'Folgetermin vereinbaren: Verlaufskontrolle, 06.11.2026–13.11.2026', assigneeId: 'mfa-1', status: 'open', dueTime: '', dueDate: '2026-11-06',
      createdAt: at('2026-10-19', '11:01'), kind: 'followup', followUpId: 'followup-r13-recall2', source: 'followup'});
  // 7 · Recall: zwei offene Folgetermin-Aufträge früherer Kontakte (überfällig bzw. fällig).
  const fu = (id, patientId, appointmentId, window, mode, status, taskId, createdAt, reason) => ({id, patientId, appointmentId, typeId: 'followup', reason, window, prep: ['Versichertenkarte'], mode, status, assigneeId: 'mfa-1', taskId,
    history: [{at: createdAt, actorId: 'doctor', from: null, to: status, note: 'Auftrag angelegt'}], createdBy: 'doctor', createdAt, updatedAt: createdAt});
  seed.followUps.push(
    fu('followup-r13-recall1', 'syn-035', 'appt-r13-recall1', {from: '2026-10-26', to: '2026-11-06'}, 'delegate', 'offen', 'task-r13-recall1', at('2026-10-13', '09:31'), 'Kontrolle in etwa drei Wochen (erfundener ärztlicher Auftrag)'),
    fu('followup-r13-recall2', 'syn-036', 'appt-r13-recall2', {from: '2026-11-06', to: '2026-11-13'}, 'patient-contacts', 'wartet-auf-patient', 'task-r13-recall2', at('2026-10-19', '11:01'), 'Kontrolle in etwa drei Wochen (erfundener ärztlicher Auftrag)'));
  // 8 · Warteliste: seit wann.
  for (const [id, since] of [['req-10', at('2026-11-02', '10:15')], ['req-17', at('2026-11-04', '16:40')]]) { const r = seed.requests.find(x => x.id === id); if (r) r.waitlistSince = since; }
  // 9 · Post im Eingang (simuliert).
  seed.mail = [
    {id: 'mail-r13-1', kind: 'befund', channel: 'fax', sender: 'Radiologie am Demoplatz (erfunden)', title: 'MRT Lendenwirbelsäule', text: 'Erfundener Befund. MRT der Lendenwirbelsäule ohne Hinweis auf eine Einengung der Nervenwurzeln. Leichte Abnutzung der unteren Bandscheiben.',
      receivedAt: at(D, '07:55'), receivedBy: 'mfa-1', patientId: null, suggestion: {patientId: 'syn-015', reason: 'Name und Geburtsdatum passen'}, simulated: true, notice: MAIL_NOTICE},
    {id: 'mail-r13-2', kind: 'krankenhausbericht', channel: 'post', sender: 'Klinik Beispielstadt, Orthopädie (erfunden)', title: 'Entlassbrief nach Knieoperation links', text: 'Erfundener Entlassbrief. Arthroskopischer Eingriff am linken Knie. Belastung nach Schmerz, Fadenzug am 12. Tag.',
      receivedAt: at(D, '08:20'), receivedBy: 'mfa-1', patientId: 'syn-021', appointmentId: 'appt-17', assignedBy: 'mfa-1', assignedAt: at(D, '08:22'), simulated: true, notice: MAIL_NOTICE},
    {id: 'mail-r13-3', kind: 'labor', channel: 'fax', sender: 'Hausarztpraxis am Beispielweg (erfunden)', title: 'Laborbefund ohne Namen auf Seite 1', text: 'Erfundener Laborbefund. Entzündungswerte im Normbereich.',
      receivedAt: at(D, '08:41'), receivedBy: 'mfa-1', patientId: null, simulated: true, notice: MAIL_NOTICE}
  ];
  // 10 · Rezept- und Überweisungsanfragen.
  seed.practiceRequests = [
    {id: 'anfrage-r13-1', patientId: 'syn-008', kind: 'rezept', channel: 'telefon', text: 'Bittet um ein Folgerezept für das bisherige Schmerzmittel (erfundene Angabe, Mittel laut Akte prüfen).', urgent: false, status: 'offen', createdBy: 'mfa-1', createdAt: at(D, '08:05')},
    {id: 'anfrage-r13-2', patientId: 'syn-014', kind: 'ueberweisung', channel: 'portal', text: 'Wünscht eine Überweisung zur Radiologie für eine MRT des rechten Knies vor dem Termin am 12.11. (erfundene Angabe).', urgent: false, status: 'offen', createdBy: 'mfa-1', createdAt: at('2026-11-08', '19:12')}
  ];
  // 11 · Rückfrage Romy → Dr. Demo am Besuch von Nina Bach.
  seed.questions = [{id: 'frage-r13-1', patientId: 'syn-007', appointmentId: 'appt-7', to: 'doctor', from: 'mfa-1', question: 'Spritze heute trotz Apixaban wie geplant vorbereiten?', options: ['Ja', 'Nein', 'Einbestellen', 'Rückruf durch Arzt'], status: 'offen', askedAt: at(D, '08:15')}];
  // 12 · Eingriffsprotokoll ESWT (Entwurf der Schwester) zu appt-5.
  seed.procedures = [{id: 'protokoll-r13-1', appointmentId: 'appt-5', patientId: 'syn-005', kind: 'eswt', status: 'entwurf', version: 1,
    fields: {site: 'Ferse', side: 'rechts', device: 'Demo-Stoßwellengerät (erfunden)', impulses: '2000', energy: null, frequency: null, session: '2 von 3', consent: {documented: true, date: '2026-11-02', form: 'ESWT-Aufklärung (Demo)'}, note: null},
    history: [{at: at(D, '10:55'), by: 'mfa-1', action: 'entwurf'}], createdAt: at(D, '10:55'), createdBy: 'mfa-1'}];
  // 13 · AU-Entwurf im D-Arzt-Fall (simuliert).
  const lorenz = byId('syn-033');
  seed.certificates = [{id: 'cert-r13-1', kind: 'au', patientId: 'syn-033', appointmentId: 'appt-r13-darzt', status: 'entwurf', version: 1,
    prefill: {patient: {id: lorenz.id, name: lorenz.name, birthDate: lorenz.birthDate}, coverage: {routeType: 'unfall', payerName: null}, contact: {appointmentId: 'appt-r13-darzt', date: '2026-11-06'},
      doctor: {id: 'doctor', name: 'Dr. Demo'}, diagnoses: [], accident: true, prefilledAt: at('2026-11-06', '10:38')},
    content: {from: '2026-11-06', to: '2026-11-13', kind: 'erst', diagnosisRefs: [], accident: true, note: null}, demo: true, simulated: true, demoMark: CERTIFICATE_DEMO_MARK, transmission: CERTIFICATE_TRANSMISSION.au,
    history: [{at: at('2026-11-06', '10:38'), by: 'doctor', action: 'entwurf'}], createdAt: at('2026-11-06', '10:38')}];
  // 13b · R13 Schleife 1 (RA1-2): frühere Demo-Verordnung von Emil Wolf (erfundenes Präparat, nicht einlösbar) für den Medikationskontext.
  // Als Verordnungsarchiv der Person (kein Termin, keine Verordnungsliste): Quelle für requestContext.lastPrescription.
  byId('syn-008').priorPrescriptions = [{id: 'vo-r13-wolf-1', kind: 'arzneimittel', date: '2026-10-12', status: 'ausgegeben_demo', by: 'doctor', source: 'Verordnungsarchiv (Demo)',
    items: [{name: 'Demoprofen (erfundenes Präparat)', strength: '400 mg', form: 'Filmtabletten', quantity: '20 Stück', dosage: 'bei Bedarf bis 3× täglich 1 Tablette (erfundene Angabe)'}]}];
  seed.phoneNotes = [];
  seed.accidentReports = [];
  seed.dayCloses = [];
  seed.surgeryPlans = [];
  // 14 · Sperrzeiten mit Kennung und Art; neue Abwesenheit.
  const kinds = ['team', 'fortbildung', 'team'];
  seed.settings.scheduling.blocked = [...seed.settings.scheduling.blocked.map((b, i) => ({...b, id: `block-${i + 1}`, kind: kinds[i] ?? 'sonstiges'})),
    {id: 'block-4', date: '2026-12-15', start: seed.settings.dayStart, end: seed.settings.dayEnd, reason: 'Abwesenheit Dr. Demo (Urlaub)', kind: 'abwesenheit', createdBy: 'mfa-1', createdAt: at('2026-11-02', '08:10')}];
  // 15 · Textbausteine und Demo-Annahmen der Praxisplattform.
  seed.settings.textBlocks = TEXT_BLOCKS.map(b => ({...b}));
  seed.settings.practice = {...PRACTICE_DEFAULTS};
  return seed;
}

// ---------------------------------------------------------------- R13 Schleife 2 (RM2-5, RA2-8): Demostand zu einer Uhrzeit
// Alles, was laut Seed am Demotag erst nach `clock` geschieht, entfällt: Statuszeiten danach (Besuch fällt auf den letzten Stand davor
// bzw. „booked“), Aufruf, Unterlagen zurückgesetzter Besuche sowie Aufgaben, Post, Anfragen, Rückfragen, Vorgänge und Ereignisse mit späterem
// Zeitstempel. Die Demo-Uhr steht danach fest auf `clock`. Verändert und liefert `seed`.
const VISIT_ORDER = ['booked', 'arrived', 'preparing', 'ready', 'in_consultation', 'aftercare', 'completed'];
const BY_APPOINTMENT = ['documents', 'dictations', 'diagnoses', 'billing', 'letters', 'handovers', 'procedures', 'certificates', 'prescriptions', 'serviceCorrections', 'serviceFindings', 'phoneNotes'];
const BY_STAMP = ['tasks', 'mail', 'practiceRequests', 'questions', 'procedures', 'certificates', 'prescriptions', 'phoneNotes', 'documents', 'letters', 'handovers', 'dictations', 'intakes', 'uploads', 'messages'];
const stampOf = x => x?.createdAt ?? x?.askedAt ?? x?.receivedAt ?? x?.submittedAt ?? x?.at ?? null;
export function seedAtClock(seed, clock) {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(clock ?? ''));
  if (!m) return seed;
  const today = seed.settings.demoDate;
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  const limit = `${today}T${clock}:59.999`;
  const after = stamp => typeof stamp === 'string' && stamp.slice(0, 10) === today && stamp > limit;
  const startMin = a => Number(String(a.start).slice(0, 2)) * 60 + Number(String(a.start).slice(3, 5));
  const rewound = new Set();
  for (const a of seed.appointments.filter(x => x.date === today && !['booked', 'cancelled'].includes(x.status))) {
    const times = a.statusTimes ?? {};
    let status = a.status;
    if (Object.keys(times).length) {
      const kept = Object.fromEntries(Object.entries(times).filter(([, v]) => !after(v)));
      if (Object.keys(kept).length !== Object.keys(times).length) status = VISIT_ORDER.filter(k => kept[k]).at(-1) ?? 'booked';
      if (Object.keys(kept).length) a.statusTimes = kept; else delete a.statusTimes;
    } else if (startMin(a) > minutes) status = 'booked';
    if (a.called && after(a.called.at)) { delete a.called; if (a.statusTimes) delete a.statusTimes.called; }
    if (status !== a.status) {
      rewound.add(a.id);
      a.status = status;
      if (['booked', 'arrived', 'preparing', 'ready'].includes(status)) { delete a.diagnosesVersion; delete a.dictatedFindings; delete a.dictatedServices; delete a.followUpProposal; }
      if (status === 'booked') { delete a.called; delete a.currentRoomId; delete a.visitChecks; }
    }
  }
  for (const key of BY_APPOINTMENT) if (Array.isArray(seed[key])) seed[key] = seed[key].filter(x => !rewound.has(x.appointmentId));
  for (const key of BY_STAMP) if (Array.isArray(seed[key])) seed[key] = seed[key].filter(x => !after(stampOf(x)));
  const intakes = new Set((seed.intakes ?? []).map(i => i.id));
  seed.tasks = (seed.tasks ?? []).filter(t => !t.intakeId || intakes.has(t.intakeId));
  for (const i of seed.intakes ?? []) if (Array.isArray(i.taskIds)) i.taskIds = i.taskIds.filter(id => seed.tasks.some(t => t.id === id));
  seed.events = (seed.events ?? []).filter(e => !after(e.at)).map(e => (e.type === 'seed' ? {...e, at: `${today}T${clock}:00`} : e));
  if (!seed.events.length) seed.events = [{id: 'event-seed', at: `${today}T${clock}:00`, actorId: 'doctor', type: 'seed', message: 'Synthetischer Praxistag vorbereitet.'}];
  seed.settings.clockOverride = clock;
  delete seed.settings.clockRunningFrom;
  seed.settings.seededAt = clock;
  return seed;
}
