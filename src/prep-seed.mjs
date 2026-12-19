// Seed v11 (Runde 7): erfundene Personen und Termine für die Terminvorbereitung. Drei Personen ohne Vorbereitung (Live-Ablauf auf
// der Patientenseite) und drei mit bestätigter Vorbereitung (ärztliche Ansicht, Hypothesen, Aktualisierung, KI-Zusammenfassung).
// Seed v12 (Runde 8): ein erfundenes Kind (Kinderpfad, Eltern füllen aus); Demofälle mit Unfall je Stelle und Sicherheitsblock.
// Seed v13 (Runde 9): ein erfundener Erwachsener (syn-029) mit bestätigter Vorbereitung, die den OP-Hinweis zeigt (Sturz auf die Schulter
// vor 2 Wochen, Arm schwächer, Überkopf geht nicht → OP-Q1, docs/R9-OP.md); Einstieg #/voranamnese/appt-prep-8.
// Seed v14 (Runde 10, docs/R10-SPEZIFIKATION.md Entscheidung 8): Die Demofälle beantworten die neuen Fragen (Unterscheidungsbildschirm je Stelle,
// bedingte Unterscheidungsfragen, „Ihr Termin“); neu eine erfundene Erwachsene mit Handbeschwerden (syn-030, appt-prep-9, Karpaltunnel-Bild), damit
// jede Region mit nutzbarer Quelle (Knie, Schulter, Rücken, Hand) im Kern die passende Erklärung zeigt.
// Seed v16 (Runde 10, Prüfschleife 2, DR2-12): zwei bestehende Termine AM DEMOTAG (09.11.) bekommen eine bestätigte Vorbereitung, damit der Ablauf der
// Schwester „7:45 – heutige Patienten vorbereiten“ spielbar ist (DEMO_DAY_CASES; der Arztkalender des Demotags hat keine freie Lücke): appt-6 (Leon Sommer,
// Erstvorstellung 13:00, Handgelenk, Bescheinigung) und appt-7 (Nina Bach, Injektionstherapie 14:00, Spritze, Blutverdünner, Röntgen extern). Sie passen
// zu den Angaben ihrer Akte, sind nicht kanonisch für den Modellpfad (prepSamples) und bleiben beim Zurücksetzen der Demo-Vorbereitungen unberührt.
// Kanonisch für den Modellpfad sind nur die hier erzeugten Vorbereitungen (PREP_SAMPLES), und nur solange sie unverändert sind.
import * as P from './portal.mjs';
import {DEMO_PORTAL_RULES} from './portal-rules.mjs';
import {DEMO_PHONE_RULES} from './phone-rules.mjs';
import {answerLogEntries, prepFingerprint, prepSampleLines, projectMain, snapshotOf} from './anamnesis.mjs';
import {audienceOf, PREP_KIND, prepPlan as PP_plan} from './prep-paths.mjs';

const person = (id, name, age, birthDate, gender, insurance, region, laterality, reason) => ({
  id, name, initials: name.split(' ').map(x => x[0]).join(''), age, birthDate, gender, synthetic: true, caseTitle: `${region} · Erstvorstellung · Terminvorbereitung (Demo)`,
  bodyRegion: region, laterality, summary: `Erfundener Demonstrationsfall für die Terminvorbereitung (${region}). Angaben dienen ausschließlich dem Testen.`,
  history: `Synthetische Vorgeschichte (${name}): Vor dem ersten Termin liegen keine Unterlagen vor.`,
  documentedFacts: ['Erstvorstellung gebucht (organisatorisch, Demo)'], missingInfo: ['Angaben aus der Terminvorbereitung ärztlich erheben bzw. bestätigen'], insurance, assessmentFindings: [], services: [], prepDemo: true,
  // Je Abschnitt eine kurze synthetische Quelle (vor dem ersten Termin ohne Befund und ohne ärztliche Einschätzung).
  sources: [
    {id: `source-${id}-1`, title: 'Synthetische Terminanfrage', type: 'intake', section: 'reported', text: `Erfundene Person (${name}) bittet um einen Termin: ${reason}`, createdAt: '2026-11-05T09:00:00'},
    {id: `source-${id}-2`, title: 'Synthetische Gesprächsnotiz', type: 'note', section: 'observed', text: `Demo-Notiz (${name}): Der Termin hat noch nicht stattgefunden; Beobachtungen sind nicht dokumentiert.`, createdAt: '2026-11-05T09:00:00'},
    {id: `source-${id}-3`, title: 'Ärztlich vorgegebene Demo-Notiz', type: 'physician', section: 'assessment', text: `Demo-Notiz (${name}): Eine ärztliche Einschätzung liegt vor dem ersten Termin nicht vor.`, createdAt: '2026-11-05T09:00:00'},
    {id: `source-${id}-4`, title: 'Synthetische Vereinbarung', type: 'note', section: 'plan', text: `Erfundene Vereinbarung (${name}): Erstvorstellung ist gebucht, Terminvorbereitung über das Portal möglich.`, createdAt: '2026-11-05T09:00:00'}
  ]
});
export const PREP_PATIENTS = Object.freeze([
  person('syn-022', 'Ilka Brandt', 44, '1982-04-17', 'weiblich', 'GKV', 'Knie', 'nicht dokumentiert', 'Beschwerden am Knie.'),
  person('syn-023', 'Paul Reimann', 57, '1969-02-03', 'männlich', 'PKV', 'Schulter', 'nicht dokumentiert', 'Beschwerden an Schulter und Nacken.'),
  person('syn-024', 'Sabine Roth', 36, '1990-09-21', 'weiblich', 'GKV', 'andere Stelle', 'nicht dokumentiert', 'Beschwerden im Bein, schwer zu beschreiben.'),
  person('syn-025', 'Karin Böhm', 63, '1963-06-08', 'weiblich', 'GKV', 'Knie', 'rechts', 'Beschwerden am rechten Knie.'),
  person('syn-026', 'Ole Berger', 52, '1974-01-29', 'männlich', 'PKV', 'Rücken', 'nicht dokumentiert', 'Rückenbeschwerden und Beschwerden an der Schulter.'),
  person('syn-027', 'Greta Hahn', 37, '1988-12-02', 'weiblich', 'GKV', 'andere Stelle', 'links', 'Beschwerden im linken Bein.'),
  // Seed v12: Kind (10 Jahre), die Eltern füllen die Vorbereitung aus (O10).
  person('syn-028', 'Lena Vogt', 10, '2016-03-14', 'weiblich', 'GKV', 'Knie', 'nicht dokumentiert', 'Knieschmerzen, Termin über die Eltern.'),
  // Seed v13: Erwachsener mit frischer Schulterverletzung (OP-Hinweis OP-Q1).
  person('syn-029', 'Jonas Albrecht', 54, '1972-05-19', 'männlich', 'GKV', 'Schulter', 'rechts', 'Schulterbeschwerden rechts nach einem Sturz.'),
  // Seed v14: Erwachsene mit Kribbeln in der rechten Hand, nachts eingeschlafen (Karpaltunnel-Bild, hand-kts).
  person('syn-030', 'Hanna Seidel', 52, '1974-08-23', 'weiblich', 'GKV', 'Hand/Handgelenk', 'rechts', 'Kribbeln in der rechten Hand, nachts.')
].map(p => Object.freeze(p)));
// Termine (Erstvorstellung, 45 Minuten) in der vierten Woche nach dem Demotag (frei von Sperrzeiten und von den Testterminen). live: ohne Vorbereitung.
export const PREP_APPOINTMENTS = Object.freeze([
  {id: 'appt-prep-1', patientId: 'syn-022', date: '2026-12-08', start: '09:00', roomId: 'room-1', assistantId: 'mfa-1', live: true},
  {id: 'appt-prep-2', patientId: 'syn-023', date: '2026-12-08', start: '10:00', roomId: 'room-2', assistantId: 'mfa-1', live: true},
  {id: 'appt-prep-3', patientId: 'syn-024', date: '2026-12-09', start: '13:00', roomId: 'room-1', assistantId: 'mfa-1', live: true},
  {id: 'appt-prep-4', patientId: 'syn-025', date: '2026-12-09', start: '14:00', roomId: 'room-2', assistantId: 'mfa-1'},
  {id: 'appt-prep-5', patientId: 'syn-026', date: '2026-12-10', start: '09:00', roomId: 'room-1', assistantId: 'mfa-1'},
  {id: 'appt-prep-6', patientId: 'syn-027', date: '2026-12-10', start: '10:00', roomId: 'room-2', assistantId: 'mfa-1'},
  {id: 'appt-prep-7', patientId: 'syn-028', date: '2026-12-10', start: '11:00', roomId: 'room-1', assistantId: 'mfa-1', live: true},
  {id: 'appt-prep-8', patientId: 'syn-029', date: '2026-12-11', start: '09:00', roomId: 'room-1', assistantId: 'mfa-1'},
  {id: 'appt-prep-9', patientId: 'syn-030', date: '2026-12-11', start: '10:00', roomId: 'room-2', assistantId: 'mfa-1'}
].map(a => Object.freeze(a)));
// Drei Demoabläufe der Patientenseite (Startpunkte für die Vorführung).
export const PREP_DEMO_FLOWS = Object.freeze([
  {key: 'A', patientId: 'syn-022', appointmentId: 'appt-prep-1', title: 'Ein klares Anliegen: Knie', hint: 'Eine Stelle markieren, Kernfragen im Gespräch, bestätigen.'},
  {key: 'B', patientId: 'syn-023', appointmentId: 'appt-prep-2', title: 'Mehrere Beschwerden: Schulter und Nacken', hint: 'Zwei Stellen mit unterschiedlichem Verlauf, Wechsel ins Formular, Unterbrechen und Fortsetzen.'},
  {key: 'C', patientId: 'syn-024', appointmentId: 'appt-prep-3', title: 'Schwer einzugrenzen: Bein', hint: '„Schwer einzugrenzen“, „weiß ich nicht“, eine Antwort korrigieren.'},
  {key: 'D', patientId: 'syn-028', appointmentId: 'appt-prep-7', title: 'Kind: Knie (Eltern füllen aus)', hint: 'Kinderpfad mit „Ihr Kind“, Beobachtungen der Eltern, ohne Schwangerschaftsfrage.'}
].map(f => Object.freeze(f)));

const loc = (id, base, details = {}) => ({id, confirmed: true, radiatesTo: [], ...base, details});
// Antwortschritte je Fall: {at, mode, patch}. Spätere Schritte überschreiben frühere (Selbstkorrektur im Protokoll).
const CASES = [
  {key: 'd1', patientId: 'syn-025', appointmentId: 'appt-prep-4', depth: 'vertiefung', skipped: [], confirmAt: ['2026-11-08T18:42:00'],
    steps: [
      {at: '2026-11-08T18:31:00', mode: 'dialog', patch: {'concern.urgentSigns': ['keine']}},
      {at: '2026-11-08T18:33:00', mode: 'dialog', patch: {'concern.locations': [loc('s1', {zoneId: 'knie-innen-rechts', precision: 'ungefaehr', radiation: 'nein', main: true}, {'concern.since': 'monate', 'concern.course': 'schlechter',
        'concern.activities': [{activity: 'treppe', status: 'schwerer'}, {activity: 'gehen', status: 'schwerer'}, {activity: 'knien', status: 'nicht_moeglich'}, {activity: 'sport', status: 'mache_ich_nicht'}], 'concern.siteSurgery': ['nein']})],
        'concern.bloodThinner': 'ja', 'concern.bloodThinnerKind': ['ass'], 'concern.allergies': {state: 'keine'}, 'concern.injuryAny': 'nein'}},
      {at: '2026-11-08T18:36:00', mode: 'dialog', patch: {'concern.locations': [loc('s1', {zoneId: 'knie-innen-rechts', precision: 'ungefaehr', radiation: 'nein', main: true}, {'concern.since': 'monate', 'concern.course': 'schlechter',
        'concern.activities': [{activity: 'treppe', status: 'schwerer'}, {activity: 'gehen', status: 'schwerer'}, {activity: 'knien', status: 'nicht_moeglich'}, {activity: 'sport', status: 'mache_ich_nicht'}],
        'concern.observations': ['steif_morgens'], 'concern.stiffnessDuration': 'kurz', 'concern.onset': 'allmaehlich', 'concern.kneePattern': ['anlauf'], 'concern.triggers': ['belastung', 'nach_belastung'], 'concern.siteSurgery': ['nein'],
        'concern.treatmentsTried': ['physio', 'roentgen'], 'concern.treatmentHelped': ['physio'], 'concern.imagingWhen': 'bis_2_jahre'})],
        'concern.mainLimitation': 'treppe', 'concern.goal': 'Wieder ohne Pause zum Bäcker und zurück gehen', 'concern.visitWish': ['ursache', 'linderung'], 'concern.painMeds': 'taeglich', 'concern.painMedKind': ['nsar']}},
      // Freiwillige Vertiefung (Seed v14): Erkrankungen, Belastung, Stärke.
      {at: '2026-11-08T18:39:00', mode: 'dialog', patch: {'concern.locations': [loc('s1', {zoneId: 'knie-innen-rechts', precision: 'ungefaehr', radiation: 'nein', main: true}, {'concern.since': 'monate', 'concern.course': 'schlechter',
        'concern.activities': [{activity: 'treppe', status: 'schwerer'}, {activity: 'gehen', status: 'schwerer'}, {activity: 'knien', status: 'nicht_moeglich'}, {activity: 'sport', status: 'mache_ich_nicht'}],
        'concern.observations': ['steif_morgens'], 'concern.stiffnessDuration': 'kurz', 'concern.onset': 'allmaehlich', 'concern.kneePattern': ['anlauf'], 'concern.triggers': ['belastung', 'nach_belastung'], 'concern.siteSurgery': ['nein'],
        'concern.treatmentsTried': ['physio', 'roentgen'], 'concern.treatmentHelped': ['physio'], 'concern.imagingWhen': 'bis_2_jahre', 'concern.intensity': '5', 'concern.intensityRef': 'meistens'})],
        'concern.conditionKinds': ['keine'], 'concern.workLoad': ['stehen_gehen']}}
    ]},
  {key: 'd2', patientId: 'syn-026', appointmentId: 'appt-prep-5', depth: 'vertiefung', skipped: [], confirmAt: ['2026-11-08T19:12:00', '2026-11-09T07:40:00'],
    steps: [
      {at: '2026-11-08T19:01:00', mode: 'dialog', patch: {'concern.urgentSigns': ['keine']}},
      {at: '2026-11-08T19:03:00', mode: 'dialog', patch: {'concern.locations': [
        loc('s1', {zoneId: 'ruecken-unten', main: true, radiatesTo: ['wade-rechts'], radiation: 'ja'}, {'concern.since': 'tage', 'concern.course': 'schlechter',
          'concern.activities': [{activity: 'gehen', status: 'schwerer'}, {activity: 'stehen', status: 'schwerer'}, {activity: 'sitzen', status: 'geht_wie_frueher'}]}),
        loc('s2', {zoneId: 'schulter-aussen-links'}, {'concern.since': 'monate', 'concern.course': 'gleich', 'concern.activities': [{activity: 'ueberkopf', status: 'schwerer'}, {activity: 'liegen', status: 'schwerer'}]})],
        'concern.injuryAny': 'nein'}},
      // Selbstkorrektur: „seit einigen Tagen“ → „seit einigen Wochen“ (im Antwortprotokoll erhalten).
      {at: '2026-11-08T19:05:00', mode: 'formular', patch: {'concern.locations': [
        loc('s1', {zoneId: 'ruecken-unten', main: true, radiatesTo: ['wade-rechts'], radiation: 'ja'}, {'concern.since': 'wochen', 'concern.course': 'schlechter',
          'concern.activities': [{activity: 'gehen', status: 'schwerer'}, {activity: 'stehen', status: 'schwerer'}, {activity: 'sitzen', status: 'geht_wie_frueher'}],
          'concern.relief': ['sitzen_vorbeugen'], 'concern.triggers': ['belastung'], 'concern.onset': 'allmaehlich', 'concern.observations': ['kribbeln'], 'concern.tinglingWhere': ['unterschenkel'],
          'concern.siteSurgery': ['nein'], 'concern.walkingStop': 'hinsetzen_vorbeugen', 'concern.walkingMinutes': '5_bis_15',
          'concern.backLegPattern': 'bein', 'concern.downhill': 'bergab', 'concern.treatmentsTried': ['uebungen'], 'concern.treatmentHelped': ['keine'], 'concern.intensity': '6', 'concern.intensityRef': 'meistens'}),
        loc('s2', {zoneId: 'schulter-aussen-links'}, {'concern.since': 'monate', 'concern.course': 'gleich', 'concern.activities': [{activity: 'ueberkopf', status: 'schwerer'}, {activity: 'liegen', status: 'schwerer'}], 'concern.siteSurgery': ['nein'],
          'concern.onset': 'allmaehlich', 'concern.shoulderPattern': ['nachts_liegen'], 'concern.triggers': ['bewegung', 'nachts'], 'concern.rotation': ['hinterkopf']})],
        'concern.bloodThinner': 'nein', 'concern.allergies': {state: 'bekannt', text: 'Pflaster'}, 'concern.allergyKinds': ['pflaster'], 'identity.handedness': 'rechts'}},
      {at: '2026-11-08T19:09:00', mode: 'formular', patch: {'concern.backSigns': ['keine'], 'concern.mainLimitation': 'gehen', 'concern.goal': 'Wieder eine Stunde wandern können', 'concern.visitWish': ['ursache'], 'concern.painMeds': 'bedarf',
        'concern.text': 'Erfundenes Beispiel. Beim längeren Gehen zieht es ins rechte Bein. Wenn ich mich hinsetze, wird es besser.'}},
      // Nach der ersten Bestätigung ergänzt (Version 2): Schulter seither schlechter.
      {at: '2026-11-09T07:38:00', mode: 'dialog', version: 2, patch: {'concern.locations': [
        loc('s1', {zoneId: 'ruecken-unten', main: true, radiatesTo: ['wade-rechts'], radiation: 'ja'}, {'concern.since': 'wochen', 'concern.course': 'schlechter',
          'concern.activities': [{activity: 'gehen', status: 'schwerer'}, {activity: 'stehen', status: 'schwerer'}, {activity: 'sitzen', status: 'geht_wie_frueher'}],
          'concern.relief': ['sitzen_vorbeugen'], 'concern.triggers': ['belastung'], 'concern.onset': 'allmaehlich', 'concern.observations': ['kribbeln'], 'concern.tinglingWhere': ['unterschenkel'],
          'concern.siteSurgery': ['nein'], 'concern.walkingStop': 'hinsetzen_vorbeugen', 'concern.walkingMinutes': '5_bis_15',
          'concern.backLegPattern': 'bein', 'concern.downhill': 'bergab', 'concern.treatmentsTried': ['uebungen'], 'concern.treatmentHelped': ['keine'], 'concern.intensity': '6', 'concern.intensityRef': 'meistens'}),
        loc('s2', {zoneId: 'schulter-aussen-links'}, {'concern.since': 'monate', 'concern.course': 'schlechter', 'concern.activities': [{activity: 'ueberkopf', status: 'schwerer'}, {activity: 'liegen', status: 'schwerer'}], 'concern.siteSurgery': ['nein'],
          'concern.onset': 'allmaehlich', 'concern.shoulderPattern': ['nachts_liegen'], 'concern.triggers': ['bewegung', 'nachts'], 'concern.rotation': ['hinterkopf']})]}}
    ],
    doctorNotes: {anliegen: {text: 'Erfundene ärztliche Notiz: Gehstrecke und Beinausstrahlung im Gespräch genauer erfragen.', by: 'doctor', at: '2026-11-09T07:20:00', basedOnVersion: 1}}},
  {key: 'd3', patientId: 'syn-027', appointmentId: 'appt-prep-6', depth: 'kern', skipped: ['C:concern.goal'], confirmAt: ['2026-11-08T20:05:00'],
    steps: [
      {at: '2026-11-08T19:58:00', mode: 'dialog', patch: {'concern.urgentSigns': ['keine']}},
      {at: '2026-11-08T20:00:00', mode: 'dialog', patch: {'concern.locations': [loc('s1', {areaKey: 'bein', side: 'links', precision: 'wechselt', text: 'mal am Knie, mal in der Wade', radiation: 'unbekannt'},
        {'concern.since': 'schwer_zu_beschreiben', 'concern.course': 'wechselnd', 'concern.activities': [{activity: 'gehen', status: 'schwerer'}, {activity: 'treppe', status: 'unbekannt'}], 'concern.siteSurgery': 'unbekannt',
          'concern.onset': 'unbekannt', 'concern.triggers': 'wechselnd'})],
        'concern.bloodThinner': 'nein', 'concern.allergies': 'unbekannt', 'concern.pregnancy': 'im_termin'}},
      {at: '2026-11-08T20:03:00', mode: 'dialog', patch: {'concern.backSigns': 'unbekannt', 'concern.visitWish': 'unbekannt', 'concern.painMeds': 'nein', 'concern.text': 'Erfundenes Beispiel. Es ist schwer zu sagen, wo genau. Manchmal eher am rechten Bein.'}}
    ]},
  // Seed v13 (Runde 9): Sturz auf die rechte Schulter vor 2 Wochen („vor 1 bis 6 Wochen“), Arm schwächer, Überkopf geht nicht → OP-Q1.
  {key: 'd4', patientId: 'syn-029', appointmentId: 'appt-prep-8', depth: 'kern', skipped: [], confirmAt: ['2026-11-08T21:14:00'],
    steps: [
      {at: '2026-11-08T21:02:00', mode: 'dialog', patch: {'concern.urgentSigns': ['keine']}},
      {at: '2026-11-08T21:05:00', mode: 'dialog', patch: {'concern.locations': [loc('s1', {zoneId: 'schulter-aussen-rechts', precision: 'ungefaehr', radiation: 'nein', main: true}, {'concern.since': 'wochen', 'concern.course': 'gleich',
        'concern.activities': [{activity: 'ueberkopf', status: 'nicht_moeglich'}, {activity: 'liegen', status: 'schwerer'}], 'concern.siteSurgery': ['nein'], 'concern.observations': ['kraft_weniger'],
        'concern.injuryWhen': 'wochen', 'concern.injuryHow': ['gestuerzt'], 'concern.shoulderPattern': ['nicht_halten'], 'concern.treatmentsTried': ['keine'], 'concern.intensity': '7', 'concern.intensityRef': 'meistens'})],
        'concern.bloodThinner': 'nein', 'concern.allergies': {state: 'keine'}, 'concern.injuryAny': 'ja', 'identity.handedness': 'rechts', 'identity.accidentPlace': 'anderswo'}},
      {at: '2026-11-08T21:10:00', mode: 'dialog', patch: {'concern.mainLimitation': 'ueberkopf', 'concern.goal': 'Erfundenes Ziel: den Arm wieder über den Kopf heben können', 'concern.visitWish': ['ursache', 'op_meinung'], 'concern.conditionKinds': ['keine'], 'concern.painMeds': 'bedarf',
        'concern.text': 'Erfundenes Beispiel. Bin vor zwei Wochen auf die rechte Schulter gefallen. Seitdem ist der Arm schwächer.'}}
    ]},
  // Seed v14 (Runde 10): Kribbeln an Daumen bis Mittelfinger rechts, Hand schläft nachts ein, Ausschütteln hilft → hand-kts im Kern (DGH 005-003).
  {key: 'd5', patientId: 'syn-030', appointmentId: 'appt-prep-9', depth: 'kern', skipped: [], confirmAt: ['2026-11-08T21:48:00'],
    steps: [
      {at: '2026-11-08T21:40:00', mode: 'dialog', patch: {'concern.urgentSigns': ['keine']}},
      {at: '2026-11-08T21:43:00', mode: 'dialog', patch: {'concern.locations': [loc('s1', {zoneId: 'handgelenk-innen-rechts', precision: 'ungefaehr', radiation: 'nein', main: true}, {'concern.since': 'monate', 'concern.course': 'schlechter',
        'concern.activities': [{activity: 'greifen', status: 'schwerer'}, {activity: 'schreiben', status: 'schwerer'}, {activity: 'tragen', status: 'geht_wie_frueher'}], 'concern.siteSurgery': ['nein'],
        'concern.observations': ['kribbeln'], 'concern.tinglingWhere': ['hand_daumenseite'], 'concern.onset': 'allmaehlich', 'concern.handPattern': ['nachts_einschlafen'], 'concern.triggers': ['nachts', 'morgens'],
        'concern.treatmentsTried': ['bandage'], 'concern.treatmentHelped': ['bandage'], 'concern.intensity': '4', 'concern.intensityRef': 'meistens'})],
        'concern.bloodThinner': 'nein', 'concern.allergies': {state: 'keine'}, 'concern.injuryAny': 'nein', 'identity.handedness': 'rechts'}},
      {at: '2026-11-08T21:46:00', mode: 'dialog', patch: {'concern.backSigns': ['keine'], 'concern.mainLimitation': 'greifen', 'concern.goal': 'Erfundenes Ziel: nachts durchschlafen, ohne dass die Hand einschläft',
        'concern.visitWish': ['ursache'], 'concern.painMeds': 'nein'}}
    ]}
];

// Seed v16 (DR2-12): Vorbereitungen zu bestehenden Terminen des Demotags (Personen aus src/seed.mjs, Index 5 und 6).
export const DEMO_DAY_CASES = Object.freeze([
  // appt-6, Leon Sommer (41 J., Erstvorstellung 13:00): rechtes Handgelenk seit einigen Tagen bei Tastaturarbeit, kein Kribbeln, kein Unfall (wie seine Akte);
  // wünscht eine Bescheinigung für die Arbeit → Vordruck bereitlegen.
  {key: 'd6', patientId: 'syn-006', appointmentId: 'appt-6', depth: 'kern', skipped: [], confirmAt: ['2026-11-08T19:55:00'],
    steps: [
      {at: '2026-11-08T19:46:00', mode: 'dialog', patch: {'concern.urgentSigns': ['keine']}},
      {at: '2026-11-08T19:49:00', mode: 'dialog', patch: {'concern.locations': [loc('s1', {zoneId: 'handgelenk-aussen-rechts', precision: 'ungefaehr', radiation: 'nein', main: true}, {'concern.since': 'tage', 'concern.course': 'gleich',
        'concern.activities': [{activity: 'schreiben', status: 'schwerer'}, {activity: 'greifen', status: 'geht_wie_frueher'}, {activity: 'tragen', status: 'geht_wie_frueher'}], 'concern.siteSurgery': ['nein'],
        'concern.observations': ['keine'], 'concern.onset': 'allmaehlich', 'concern.handPattern': ['keine'], 'concern.triggers': ['belastung'], 'concern.intensity': '3', 'concern.intensityRef': 'meistens'})],
        'concern.bloodThinner': 'nein', 'concern.allergies': {state: 'keine'}, 'concern.injuryAny': 'nein', 'identity.handedness': 'rechts'}},
      {at: '2026-11-08T19:53:00', mode: 'dialog', patch: {'concern.goal': 'Erfundenes Ziel: wieder einen ganzen Arbeitstag am Rechner schaffen',
        'concern.visitWish': ['ursache', 'bescheinigung'], 'concern.painMeds': 'bedarf'}}
    ]},
  // appt-7, Nina Bach (63 J., Injektionstherapie 14:00): linkes Knie seit Langem, Spritze vor 6 Wochen bis 6 Monaten, Röntgen vor 6 Monaten bis 2 Jahren (extern),
  // Blutverdünnung (Tabletten), Diabetes; Allergien verneint (wie ihr Aufnahmebogen) → vor der Spritze ärztlich klären, Vorbefund anfordern.
  {key: 'd7', patientId: 'syn-007', appointmentId: 'appt-7', depth: 'kern', skipped: [], confirmAt: ['2026-11-08T20:31:00'],
    steps: [
      {at: '2026-11-08T20:20:00', mode: 'dialog', patch: {'concern.urgentSigns': ['keine']}},
      {at: '2026-11-08T20:24:00', mode: 'dialog', patch: {'concern.locations': [loc('s1', {zoneId: 'knie-vorne-links', precision: 'ungefaehr', radiation: 'nein', main: true}, {'concern.since': 'laenger', 'concern.course': 'gleich',
        'concern.activities': [{activity: 'treppe', status: 'schwerer'}, {activity: 'gehen', status: 'schwerer'}, {activity: 'knien', status: 'nicht_moeglich'}], 'concern.siteSurgery': ['nein'],
        'concern.observations': ['steif_morgens'], 'concern.stiffnessDuration': 'kurz', 'concern.onset': 'allmaehlich', 'concern.kneePattern': ['anlauf'], 'concern.triggers': ['belastung', 'nach_belastung'],
        // R10-Review PR3-3 (Schleife 3): „Was hat geholfen?“ im Kern – die letzte Spritze half (Planung der Injektionstherapie); Stärke bleibt offen (Gesprächsliste).
        'concern.treatmentsTried': ['physio', 'spritze', 'roentgen'], 'concern.treatmentHelped': ['spritze'], 'concern.injectionWhen': 'bis_6_monate', 'concern.imagingWhen': 'bis_2_jahre'})],
        'concern.bloodThinner': 'ja', 'concern.bloodThinnerKind': ['tabletten'], 'concern.allergies': {state: 'keine'}, 'concern.injuryAny': 'nein'}},
      {at: '2026-11-08T20:28:00', mode: 'dialog', patch: {'concern.mainLimitation': 'treppe', 'concern.goal': 'Erfundenes Ziel: wieder ohne Pause die Treppe zur Wohnung schaffen',
        'concern.visitWish': ['spritze', 'linderung'], 'concern.painMeds': 'bedarf', 'concern.conditionKinds': ['diabetes']}}
    ]}
].map(c => Object.freeze(c)));

function blank(c, date, patient) {
  return {id: `intake-prep-${c.key}`, tokenHash: null, channel: 'portal', kind: PREP_KIND, status: 'entwurf', patientId: c.patientId, relatedAppointmentId: c.appointmentId, demoPrep: c.key,
    identity: {returning: 'ja', name: patient.name, birthDate: patient.birthDate, insurance: patient.insurance, accident: null, accidentDate: null, accidentPlace: null, contact: {preference: 'portal'}},
    concern: {region: null, side: null, since: null, course: null, impairment: null, text: '', topic: null, urgentSigns: null, priorExams: null, priorTreatments: null,
      medications: {state: null}, allergies: {state: null}, conditions: {state: null}, unknown: []},
    path: null, suggestedType: null, flags: [], missing: [], questions: {asked: 0, max: DEMO_PORTAL_RULES.maxQuestions, askedFields: []}, summary: null,
    // Vom Team bereits durchgesehen (Demo), damit die ärztliche Ansicht im Mittelpunkt steht und der Eingang unverändert bleibt.
    review: {team: {status: 'geprueft', by: 'mfa-1', at: c.confirmAt[0]}, doctor: {status: 'nicht_erforderlich', by: null, at: null}, question: null},
    prefilled: ['identity.name', 'identity.birthDate', 'identity.insurance'], taskIds: [], uploads: [], history: [{at: `${date}T07:00:00`, actor: 'patient', action: 'startPreparation'}],
    prep: {depth: 'kern', skipped: [], answerLog: [], confirmations: [], deepAnswerOrder: [], rulesVersion: null, audience: null, filledBy: null, textWarning: null},
    createdAt: c.steps[0].at, updatedAt: c.steps[0].at, submittedAt: null};
}
export function derivePrepSeed(intake, appointment, patientRecord = null) {
  projectMain(intake);
  // Runde 8: wie prepContext im Server (Zielgruppe, Warnwort im Freitext).
  const patient = patientRecord ?? PREP_PATIENTS.find(p => p.id === intake.patientId);
  intake.prep.audience = audienceOf(intake.identity.birthDate, appointment?.date ?? null, patient?.gender ?? null);
  const hit = P.prepUrgencyOf(intake.concern.text, DEMO_PHONE_RULES);
  intake.prep.textWarning = hit?.keyword ? {keyword: hit.keyword} : null;
  const d = P.deriveIntake(intake, DEMO_PORTAL_RULES, {phoneRules: DEMO_PHONE_RULES, appointment, uploads: 0, at: intake.updatedAt});
  Object.assign(intake, {path: d.path, suggestedType: d.suggestedType, flags: d.flags, questions: d.questions, missing: d.missing, summary: d.summary});
  return intake;
}
// Erzeugt die bestätigten Demo-Vorbereitungen (deterministisch). Ergebnis {intakes, samples}.
export function buildPrepIntakes(date, appointments, {cases = CASES, patients = PREP_PATIENTS} = {}) {
  const intakes = [];
  const samples = [];
  for (const c of cases) {
    const patient = patients.find(p => p.id === c.patientId);
    const appointment = appointments.find(a => a.id === c.appointmentId);
    if (!patient || !appointment) throw new Error(`prep-seed ${c.key}: Person oder Termin fehlt`);
    let intake = blank(c, date, patient);
    for (const step of c.steps) {
      if (step.version === 2) intake.status = 'ergaenzung';
      const before = structuredClone(intake);
      const {intake: next, errors} = P.applyPatch(intake, step.patch, {today: date});
      if (errors.length) throw new Error(`prep-seed ${c.key}: ${errors.map(e => `${e.field} ${e.reason}`).join('; ')}`);
      intake = derivePrepSeed(next, appointment, patient);
      intake.prep.answerLog.push(...answerLogEntries(before, intake, {at: step.at, mode: step.mode}));
      intake.updatedAt = step.at;
      const index = c.steps.indexOf(step);
      const v1Last = c.steps.map(x => x.version !== 2).lastIndexOf(true);
      const confirmAt = index === v1Last ? c.confirmAt[0] : index === c.steps.length - 1 && c.steps.some(x => x.version === 2) ? c.confirmAt[1] : null;
      if (confirmAt) {
        intake.prep.depth = c.depth;
        intake.prep.skipped = [...c.skipped];
        const version = intake.prep.confirmations.length + 1;
        intake.prep.confirmations.push({version, at: confirmAt, snapshot: snapshotOf(intake), mode: step.mode});
        intake.status = 'eingereicht';
        intake.submittedAt ??= confirmAt;
        intake.updatedAt = confirmAt;
        intake.history.push({at: confirmAt, actor: 'patient', action: 'confirmPreparation', version});
      }
    }
    intake.prep.depth = c.depth;
    intake.prep.skipped = [...c.skipped];
    // Facharzt-Review F18: Angebot der Vertiefung wie im Live-Ablauf festschreiben (beantwortete Vertiefungsfragen).
    if (c.depth === 'vertiefung') intake.prep.deepOffered = PP_plan(intake).vertiefung.filter(x => x.done && !x.conditional).map(x => x.key);
    if (c.doctorNotes) intake.doctorNotes = structuredClone(c.doctorNotes);
    intakes.push(intake);
    samples.push({id: `prep-${c.key}`, intakeId: intake.id, patientId: c.patientId, lines: prepSampleLines(intake), fingerprint: prepFingerprint(intake)});
  }
  return {intakes, samples};
}
// Kanonische Vorbereitungen (Modellpfad). Einmal berechnet; der Inhalt hängt nur vom Seed ab.
let cached = null;
export function prepSamples() {
  if (!cached) {
    const appointments = PREP_APPOINTMENTS.map(a => ({...a, type: 'initial'}));
    cached = Object.freeze(buildPrepIntakes('2026-11-09', appointments).samples.map(s => Object.freeze(s)));
  }
  return cached;
}
