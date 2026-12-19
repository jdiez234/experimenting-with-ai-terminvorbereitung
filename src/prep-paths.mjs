// Fragepfade der Terminvorbereitung (Vorgangsart „voranamnese“, Runde 7). Geteiltes Modul ohne node:-Importe und ohne DOM;
// ausgeliefert unter /src/prep-paths.mjs an Patienten- und Praxisoberfläche. Verbindlich ist der Server.
//
// Prüfbare Logik statt freier Gesprächsführung: Jede Frage hat eine Regel-ID, einen Zweck für Vorbereitung oder Einordnung,
// eine Bedingung und eine Stufe (kern | vertiefung). Die Kernerfassung ist kurz; die Vertiefung ist freiwillig, hat ein festes
// Fragebudget und endet nach dokumentierten Stoppregeln. Alle Angaben je Beschwerdestelle liegen an der Stelle selbst
// (location.details/detailStates) – auch bei der Hauptbeschwerde –, damit ein Wechsel der Hauptbeschwerde nichts falsch zuordnet.
// Fragen, Zwecke, Budget und Stoppregeln sind Demo-Annahmen und fachlich zu prüfen (docs/TERMINVORBEREITUNG.md).
import {ACTIVITIES, answerStateOf, D_ARZT_PLACES, fieldValue, injuredLocationIds, possiblyInjuredLocationIds, isLegSoftZone, isTodayFlag, LOCATION_DETAIL_FIELDS, neuroRecheckTriggers, PATTERN_BY_REGION, PORTAL_FIELDS, regionOfDetailLocation, urgentLevelOf, ARM_REGIONS} from './portal.mjs';
import {R8_ORIGIN, R10_ORIGIN, R11_ORIGIN} from './portal-rules.mjs';
import {locationLabel, mainLocation, needsMainChoice, regionsOfZone, zoneById, areaByKey} from './bodymap.mjs';
import {KNOWLEDGE_BASE} from './knowledge.mjs';

export const PREP_KIND = 'voranamnese';
// Runde 8: Festlegungen des KI-Fachgremiums (docs/R8-FACHENTSCHEIDUNGEN.md); vor Patientenbetrieb ärztlich freizugeben.
// Runde 10 (docs/R10-SPEZIFIKATION.md): Unterscheidungsbildschirm je Stelle, bedingte Unterscheidungsfragen, Bildschirm „Ihr Termin“.
export const PREP_RULES_VERSION = 'prep-3 (KI-Festlegung R10, ärztliche Freigabe ausstehend)';
export {R8_ORIGIN, R10_ORIGIN, R11_ORIGIN};
// Höchstens so viele gezählte Vertiefungsfragen (bedingte Anschlussfragen zählen nicht). Ermittelt an den synthetischen
// Abläufen (docs/TERMINVORBEREITUNG.md, Messung); vor Patientenbetrieb in Nutzertests überprüfen. Runde 8: unverändert 4.
export const DEEPEN_BUDGET = 4;
// Zeitschätzung je Frage in Sekunden (Skriptschätzung an den synthetischen Abläufen; Nutzertest steht aus). Ziel laut Nutzer
// (Ergänzung 18.11.): möglichst kurz und angenehm – Kernerfassung bei einer Stelle unter etwa 3 Minuten.
// Patientenreview P8-2 (Runde 8): kalibriert an der Browsermessung scripts/browser/prep-timing.mjs (Lesen 200 Wörter/min + 2,5 s je Tipp,
// je Bildschirm gemessen; docs/TERMINVORBEREITUNG.md, Messung). Bildschirme mit mehreren Fragen sind auf ihre Felder aufgeteilt
// (Sicherheitsblock 18 s mit „Nein, nichts davon“; Seit wann/Verlauf/Unfall 26 s; wichtigste Einschränkung + Ziel 24 s).
// R10-Review PR3-3/PR3-5 (Schleife 3): Karte ohne „Wie genau markiert?“ und mit einem Link statt drei Knöpfen (37 → 33 s), Ziel ohne Vorschläge (13 → 8 s),
// kürzere Kraftzeile bei den Beobachtungen (25 → 21 s), Stärke 0–10 im Kern (8 s); gemessen mit scripts/browser/prep-timing.mjs (20.11.2026).
export const SECONDS_PER_QUESTION = Object.freeze({'identity.accident': 8, 'concern.locations': 33, 'concern.activities': 32, 'concern.goal': 8, 'concern.intensity': 8, 'concern.text': 20, 'concern.urgentSigns': 11,
  'concern.since': 10, 'concern.course': 8, 'concern.observations': 21, 'concern.mainLimitation': 9, 'concern.backSigns': 30,
  'concern.injuryAny': 8, 'concern.injuryLocations': 6, 'concern.injuryWhen': 6, 'concern.injuryHow': 18, 'identity.accidentPlace': 15, 'identity.accidentDate': 8, 'identity.accidentEmployer': 10,
  'prep.safety': 18, 'concern.bloodThinner': 5, 'concern.allergies': 4, 'concern.siteSurgery': 3, 'concern.pregnancy': 2, 'concern.bloodThinnerKind': 0, 'concern.bloodThinnerName': 6, 'concern.allergyKinds': 0,
  'identity.handedness': 5, 'concern.tinglingWhere': 10, 'concern.walkingMinutes': 8, 'concern.workLoad': 12, 'concern.sport': 5, 'concern.occupation': 0, 'concern.childFunction': 20,
  'prep.filledBy': 5, 'prep.textWarningRecheck': 15, 'prep.neuroRecheck': 10, 'prep.legRecheck': 10,
  // Runde 10 (Kalibrierung an scripts/browser/prep-timing.mjs, docs/TERMINVORBEREITUNG.md): Unterscheidungsbildschirm je Stelle (Beginn, Muster,
  // Auslöser), bedingte Unterscheidungsfragen (Ein-Tipp-Zeilen) und Bildschirm „Ihr Termin“ (Erwartung, bisher gemacht, Schmerzmittel).
  // Neu kalibriert nach den Kürzungen zur Zeitgrenze (Messung 19.11.2026, Demo A 269 s, Demo B 472 s).
  'concern.onset': 5, 'concern.triggers': 12, 'concern.kneePattern': 13, 'concern.shoulderPattern': 13, 'concern.hipPattern': 11, 'concern.backLegPattern': 6, 'concern.neckPattern': 10,
  'concern.handPattern': 13, 'concern.elbowPattern': 11, 'concern.footPattern': 13, 'concern.walkingStop': 10, 'concern.downhill': 6, 'concern.relief': 6, 'concern.backOnsetAge': 6, 'concern.rotation': 8,
  'concern.inflammatoryContext': 12, 'concern.visitWish': 11, 'concern.treatmentsTried': 9, 'concern.treatmentHelped': 5, 'concern.injectionWhen': 4, 'concern.imagingWhen': 4, 'concern.painMeds': 5,
  'concern.painMedKind': 5, 'concern.conditionKinds': 12, default: 10});
// Prüfseite und Willkommen (gemessen, Demo A): bleiben in der Restzeit bis zum Bestätigen bzw. in der Gesamtdauer enthalten.
export const REVIEW_SECONDS = 35;
export const WELCOME_SECONDS = 12;
// Angezeigte Dauer der Kernerfassung (Willkommen), aus der Browsermessung scripts/browser/prep-timing.mjs (docs/TERMINVORBEREITUNG.md, Messung).
// Review PR10-5: ehrlich im realistischen Szenario (vollständiges Lesen 150 Wörter/min, 3,5 s je Tipp): eine Stelle etwa 6,5–8 min (A, AP),
// zwei Stellen mit Unfall etwa 11,5 min (B). Der Bestfall (200 Wörter/min, nur neue Zeilen, 2,5 s je Tipp) liegt bei 4,5 bzw. 7,8 min.
export const DURATION_TEXT = 'etwa 6–8 Minuten, mit mehreren Stellen oder nach einem Unfall etwa 12 Minuten';
// Kurzform für den Willkommensbildschirm (Kürze, Runde 10).
// R11 (P11-7): nach Stellenzahl unterschieden (Messung prep-timing B ≈ 12 min realistisch, Persona-Modell R11 bis 13 min).
export const DURATION_SHORT = 'etwa 6–8 Minuten, bei mehreren Stellen oder Unfall 12–15';
// Review PR2-8 (Schleife 2): Startseite mit derselben Spanne wie „Willkommen“; mehrere Stellen bzw. ein Unfall dauern länger (gemessen bis etwa 15 min).
// Willkommen bleibt kurz (Zeitgrenze, jede Zeile zählt im Bestfall von Demo A).
export const DURATION_START = 'meist 6–12 Minuten, mit mehreren Stellen oder nach einem Unfall etwas länger';
// Review PR10-5: Restzeit im realistischen Szenario = Modell (am Bestfall kalibriert) × Faktor; gemessen 1,43–1,46 (A 387/269 s, AP 484/338 s, B 683/468 s).
export const REALISTIC_FACTOR = 1.45;
// Zeitgrenze der Kernerfassung (docs/R10-SPEZIFIKATION.md, Entscheidung 4): eine Stelle ≤ 4,5 min, zwei Stellen mit Unfall ≤ 8,5 min (verbindlich gemessen
// mit scripts/browser/prep-timing.mjs; Tests prüfen das kalibrierte Modell).
export const KERN_LIMIT_SECONDS = Object.freeze({one: 270, twoWithAccident: 510});
export const secondsOf = field => SECONDS_PER_QUESTION[field] ?? SECONDS_PER_QUESTION.default;
// Weiche Stoppregel S6: nach so vielen „weiß ich nicht“/übersprungenen Vertiefungsfragen in Folge wird Aufhören angeboten.
export const SOFT_STOP_AFTER = 2;
export const DEPTHS = Object.freeze(['kern', 'vertiefung', 'fertig']);
// Reihenfolge der bedingten Unterscheidungsfragen je Stelle (Runde 10).
const DIFF_ORDER = Object.freeze(['V9', 'D9', 'D3', 'D10', 'D7']);
// R10-Review F2-10 (Schleife 2, KI-Festlegung): ab 45 Jahren das Beginnalter (D10) vor „bergab“ (D9), damit die axSpA-Frage nicht in die Vertiefung rutscht.
const DIFF_ORDER_45 = Object.freeze(['V9', 'D10', 'D3', 'D9', 'D7']);
const diffOrderFor = intake => (Number.isInteger(intake?.prep?.audience?.age) && intake.prep.audience.age >= 45 ? DIFF_ORDER_45 : DIFF_ORDER);

export const SECTIONS = Object.freeze([
  Object.freeze({key: 'vorab', title: 'Wichtig vorab', short: 'Vorab'}),
  Object.freeze({key: 'stellen', title: 'Wo haben Sie Beschwerden?', short: 'Stellen'}),
  // Runde 8 (O5): Sicherheitsblock direkt nach der Körperkarte (die Stelle muss bekannt sein).
  // Zeitgrenze (R10): kurzer Titel; „Warum fragen wir das?“ nennt Spritze, Punktion und Röntgen.
  Object.freeze({key: 'sicherheit', title: 'Sicherheit', short: 'Sicherheit'}),
  // R10-Review PR3-6 (Schleife 3): Schrittname „Ihre Beschwerden“ statt „Je Stelle“.
  Object.freeze({key: 'stelle', title: 'Ihre Beschwerden je Stelle', short: 'Ihre Beschwerden'}),
  Object.freeze({key: 'alltag', title: 'Ihr Ziel', short: 'Alltag und Ziel'}),
  Object.freeze({key: 'vertiefung', title: 'Freiwillig: genauer beschreiben', short: 'Genauer'}),
  Object.freeze({key: 'pruefen', title: 'Prüfen und bestätigen', short: 'Prüfen'})
]);
export const sectionTitle = key => SECTIONS.find(s => s.key === key)?.title ?? key;

// Fragen je Stelle und je Vorgang. purpose: wozu die Antwort in Vorbereitung oder ärztlicher Einordnung dient (für Arzt und Doku).
// Die Patientenerklärung („Warum fragen wir das?“) steht in PORTAL_FIELDS[field].why. screen: Fragen mit demselben Bildschirm
// erscheinen im Gespräch zusammen (z. B. Sicherheitsblock, Wann und Wie eines Unfalls). origin: R8_ORIGIN bei Festlegungen der Runde 8.
const R8 = {origin: R8_ORIGIN};
const R10 = {origin: R10_ORIGIN};
export const RULES = Object.freeze([
  {id: 'R0', key: 'C:prep.filledBy', field: 'prep.filledBy', scope: 'case', tier: 'kern', section: 'vorab', conditional: true, ...R8, purpose: 'Wer ausfüllt (O10): bei 16–17 Jahren gefragt, unter 16 gesetzt (Sorgeberechtigte), ab 18 freiwillig.'},
  {id: 'R1', key: 'C:concern.urgentSigns', field: 'concern.urgentSigns', scope: 'case', tier: 'kern', section: 'vorab', ...R8, purpose: 'Sicherheit: Warnzeichen vor allen anderen Fragen. Stufe 1 (sofort) oder 2 (heute) beendet die Erfassung mit einer Handlungsempfehlung (S4); „weiß ich nicht“ gibt einen Hinweis, die Erfassung geht weiter.'},
  {id: 'R2', key: 'C:concern.locations', field: 'concern.locations', scope: 'case', tier: 'kern', section: 'stellen', purpose: 'Lokalisation, Seite, Genauigkeit, Ausstrahlung und Hauptbeschwerde.'},
  {id: 'S1', key: 'C:concern.bloodThinner', field: 'concern.bloodThinner', scope: 'case', tier: 'kern', section: 'sicherheit', screen: 'sicherheit', ...R8, purpose: 'Sicherheit vor Punktion oder Injektion (PR8).'},
  {id: 'S1a', key: 'C:concern.bloodThinnerKind', field: 'concern.bloodThinnerKind', scope: 'case', tier: 'kern', section: 'sicherheit', screen: 'sicherheit', conditional: true, ...R8, purpose: 'Art der Blutverdünnung, nur nach „Ja“ (zählt nicht als eigene Frage).'},
  // R10-Review PR3-3 (Schleife 3): Name des Mittels in der Vertiefung (geringer Ertrag; der Medikationsplan wird ohnehin erbeten).
  {id: 'S1b', key: 'C:concern.bloodThinnerName', field: 'concern.bloodThinnerName', scope: 'case', tier: 'vertiefung', section: 'vertiefung', priority: 7.5, ...R8, purpose: 'Name des Mittels, freiwillig (Vertiefung, nur nach „Blutverdünner: ja“).'},
  // R11 (P11-5, R11_ORIGIN): bei Wunsch Spritze oder OP-Meinung und Blutverdünner der Name im Kern (Bildschirm „Vor einer Spritze wichtig“) –
  // die Ärztin plant die Pause vorab. Gespeichert im selben Feld wie S1b (Kacheln mit den gängigen Handelsnamen oder eigener Name).
  {id: 'S1k', key: 'C:concern.bloodThinnerName', field: 'concern.bloodThinnerName', scope: 'case', tier: 'kern', section: 'alltag', screen: 'erkrankungen', conditional: true, origin: R11_ORIGIN, purpose: 'Name des Blutverdünners im Kern, wenn eine Spritze oder eine OP-Meinung gewünscht ist (Planung von Pause bzw. Überbrückung durch die Ärztin, nie durch den Patienten).'},
  {id: 'S2', key: 'C:concern.allergies', field: 'concern.allergies', scope: 'case', tier: 'kern', section: 'sicherheit', screen: 'sicherheit', ...R8, purpose: 'Allergien und Unverträglichkeiten vor Injektion, Kontrastmittel, Verband.'},
  {id: 'S2a', key: 'C:concern.allergyKinds', field: 'concern.allergyKinds', scope: 'case', tier: 'kern', section: 'sicherheit', screen: 'sicherheit', conditional: true, ...R8, purpose: 'Art der Allergie, nur nach „Ja“.'},
  {id: 'S3', field: 'concern.siteSurgery', scope: 'location', tier: 'kern', section: 'sicherheit', screen: 'sicherheit', ...R8, purpose: 'OP, künstliches Gelenk oder Metall an der Stelle (PR5, Stellenkarte).'},
  {id: 'S4', key: 'C:concern.pregnancy', field: 'concern.pregnancy', scope: 'case', tier: 'kern', section: 'sicherheit', screen: 'sicherheit', conditional: true, ...R8, purpose: 'Schwangerschaft möglich (nicht männlich, 16–50 Jahre; Praxisfestlegung (Entwurf)).'},
  {id: 'H1', key: 'C:identity.handedness', field: 'identity.handedness', scope: 'case', tier: 'kern', section: 'stelle', conditional: true, ...R8, purpose: 'Schreibhand bei Beschwerden an Schulter, Ellenbogen oder Hand (O9).'},
  // Patientenreview P8 (Kürze): Seit wann und Verlauf auf einem Bildschirm („zeit“); bei nur einer Stelle steht dort auch die Unfallfrage (U1).
  {id: 'R3', field: 'concern.since', scope: 'location', tier: 'kern', section: 'stelle', screen: 'zeit', purpose: 'Dauer je Stelle (Zeitbezug), Vorbereitung der Terminart.'},
  {id: 'R4', field: 'concern.course', scope: 'location', tier: 'kern', section: 'stelle', screen: 'zeit', purpose: 'Verlauf je Stelle; unterschiedliche Verläufe mehrerer Stellen bleiben getrennt.'},
  // R10-Review PR3-3 (Schleife 3): Schmerzstärke 0–10 an der Hauptbeschwerde im Kern (Verlaufsmaß, ein Tipp); Bezug fest „meistens in den letzten 7 Tagen“
  // (wird mitgespeichert). Weitere Stellen wie bisher in der Vertiefung (V4). Gegen gestrichene Kernzeilen getauscht (Zeitgrenze).
  // R12 Prüfschleife 2 (RP1-22): Die Stärke steht auf einem eigenen Bildschirm („staerke“). Schleife 1 hatte das wegen der Zeitgrenzen noch verworfen;
  // jetzt gegenfinanziert durch gestrichene Zeilen (Messung 03.12.2026: A 266 s/395 s, B 487 s/714 s; AP 523 s, siehe scripts/browser/prep-timing.mjs).
  {id: 'V4k', field: 'concern.intensity', scope: 'location', tier: 'kern', section: 'stelle', screen: 'staerke', ...R10, purpose: 'Stärke als eigene Einschätzung (0–10) an der Hauptbeschwerde, Bezug „meistens in den letzten 7 Tagen“; kein Messwert.'},
  {id: 'R5', field: 'concern.activities', scope: 'location', tier: 'kern', section: 'stelle', purpose: 'Funktionseinschränkung im Alltag je Stelle. Weitere Stellen derselben Körperregion fragen das nur in der Vertiefung (R5b).'},
  {id: 'K1', field: 'concern.childFunction', scope: 'location', tier: 'kern', section: 'stelle', ...R8, purpose: 'Kinder unter 16 Jahren: Beobachtungen der Eltern statt Alltagskarten (O10, PR9).'},
  // Runde 7, Facharzt-Review F2: Beobachtungen je Stelle in der Kernerfassung (Sicherheit vor Kürze, ca. 10 s je Stelle; ärztlich zu bestätigen).
  {id: 'V1', field: 'concern.observations', scope: 'location', tier: 'kern', section: 'stelle', screen: 'beob', priority: 1, ...R8, purpose: 'Beobachtbare Zeichen (Schwellung, Wegknicken, Hängenbleiben, Morgensteifigkeit, Kribbeln, Kraftminderung, Rötung) für die Untersuchungsplanung; Rötung mit Schwellung → ärztliche Sichtung (PR3).'},
  {id: 'V1a', field: 'concern.stiffnessDuration', scope: 'location', tier: 'kern', section: 'stelle', screen: 'beob', conditional: true, purpose: 'Dauer der Morgensteifigkeit, nur nach „morgens steif“.'},
  // Review M8-1/M8-10: bedingte Rückfragen direkt nach den Beobachtungen der auslösenden Stelle (im Stil von R1b, Wortlaut der Optionen wie R1).
  {id: 'R1d', key: 'C:prep.neuroRecheck', field: 'prep.neuroRecheck', scope: 'case', tier: 'kern', section: 'stelle', conditional: true, ...R8, purpose: 'Rückfrage Blase/Darm bzw. Lähmung bei Kribbeln/Taubheit an beiden Beinen oder am Po, an beiden Armen oder frischer Kraftminderung an Rücken/Nacken; ein gewähltes Zeichen gilt mit Stufe 1, sonst heute ärztlich sichten (PR12).'},
  {id: 'R1c', key: 'C:prep.legRecheck', field: 'prep.legRecheck', scope: 'case', tier: 'kern', section: 'stelle', conditional: true, ...R8, purpose: 'Rückfrage „Bein dicker und warm“ bei Schwellung oder Wärme an Wade, Schienbein, Oberschenkel oder Kniekehle (ab 16 Jahren, R1 ohne bein_dick_warm); sonst heute ärztlich sichten (PR3).'},
  {id: 'V1b', field: 'concern.tinglingWhere', scope: 'location', tier: 'kern', section: 'stelle', screen: 'beob', conditional: true, ...R8, purpose: 'Ort des Kribbelns, nur nach „Kribbeln“ (PR1, PR12).'},
  // Runde 8 (O2): Unfall je Stelle ersetzt V2a; identity.accident wird abgeleitet.
  {id: 'U1', key: 'C:concern.injuryAny', field: 'concern.injuryAny', scope: 'case', tier: 'kern', section: 'stelle', screen: 'unfallfrage', ...R8, purpose: 'Unfallbezug (frische Verletzung, gesonderter Abrechnungs- und Meldeweg, Trauma-Hypothesen nur an verletzten Stellen).'},
  {id: 'U2', key: 'C:concern.injuryLocations', field: 'concern.injuryLocations', scope: 'case', tier: 'kern', section: 'stelle', screen: 'unfallfrage', conditional: true, ...R8, purpose: 'Verletzte Stelle bei mehreren Stellen (bei einer Stelle automatisch).'},
  {id: 'U3', field: 'concern.injuryWhen', scope: 'location', tier: 'kern', section: 'stelle', screen: 'unfall', conditional: true, ...R8, purpose: 'Zeitpunkt je verletzter Stelle (frisch → zeitnah, PR6).'},
  {id: 'U4', field: 'concern.injuryHow', scope: 'location', tier: 'kern', section: 'stelle', screen: 'unfall', conditional: true, ...R8, purpose: 'Hergang je verletzter Stelle (Stellenkarte, PR6).'},
  {id: 'U5', key: 'C:identity.accidentPlace', field: 'identity.accidentPlace', scope: 'case', tier: 'kern', section: 'stelle', conditional: true, ...R8, purpose: 'Arbeits- oder Wegeunfall? Unfallort (Durchgangsarztverfahren bei Arbeit, Arbeitsweg, Schule/Kita/Uni; R13 Schleife 1: Frage nennt den Arbeits-/Wegeunfall ausdrücklich, practice.accidentHint).'},
  {id: 'U6', key: 'C:identity.accidentDate', field: 'identity.accidentDate', scope: 'case', tier: 'kern', section: 'stelle', screen: 'unfallweg', conditional: true, ...R8, purpose: 'Unfalltag, nur beim Durchgangsarztweg.'},
  {id: 'U7', key: 'C:identity.accidentEmployer', field: 'identity.accidentEmployer', scope: 'case', tier: 'kern', section: 'stelle', screen: 'unfallweg', conditional: true, optional: true, ...R8, purpose: 'Firma, Schule oder Kita, nur beim Durchgangsarztweg (freiwillig).'},
  // ---------------------------------------------------------------- Runde 10: Unterscheidungsbildschirm je Stelle (Entscheidung 1, screen „muster“)
  // Beginn (entfällt bei Unfall an der Stelle), Muster der Region (Z-KN … Z-FU, docs/R10-FACHGREMIUM.md 1.9) und Auslöser (früher V2/V3 der Vertiefung)
  // auf einem Bildschirm; nur an den ersten drei Stellen (UX-Leitlinie 1). Zählt zum Schritt „Je Stelle“.
  {id: 'M1', field: 'concern.onset', scope: 'location', tier: 'kern', section: 'stelle', screen: 'beginn', ...R10, separates: ['schulter-steife', 'schulter-impingement', 'ruecken-axspa', 'ruecken-stenose', 'knie-meniskus-trauma'],
    purpose: 'Beginn plötzlich oder nach und nach (U-2): tragend für schulter-steife, für/gegen schulter-impingement, ruecken-axspa, ruecken-stenose, knie-meniskus-trauma. Entfällt bei Unfall an der Stelle (durch den Unfallzeitpunkt gedeckt).'},
  ...[['Z-KN', 'concern.kneePattern', 'Knie: Anlaufschmerz (knie-arthrose, tragend), vorderer Knieschmerz, Drehschmerz, Kniescheibe herausgesprungen (Untersuchungsplanung; ohne Eintrag in der Wissensbasis).'],
    ['Z-SC', 'concern.shoulderPattern', 'Schulter (ohne Schulterblatt, ab 16 J.): Arm auch mit Hilfe nicht höher (schulter-steife), nicht oben halten (schulter-rm-trauma), Instabilitätsgefühl, Nachtschmerz beim Liegen (schulter-steife).'],
    ['Z-HU', 'concern.hipPattern', 'Hüfte (ab 16 J.): Anlaufschmerz, Seitlage, Auto (Untersuchungsplanung; Hüft-Einträge gesperrt).'],
    ['Z-LR', 'concern.backLegPattern', 'Rücken mit Beinausstrahlung: Bein schlimmer als Rücken (ruecken-radikulaer, KI-Zuordnung).'],
    ['Z-NA', 'concern.neckPattern', 'Nacken (ab 16 J.): Hände ungeschickter, Gang unsicherer → PR13 (heute sichten).'],
    ['Z-HA', 'concern.handPattern', 'Hand: nächtliches Einschlafen (hand-kts), schnellender Finger, Daumenwurzel, Knoten (Untersuchungsplanung).'],
    ['Z-EL', 'concern.elbowPattern', 'Ellenbogen: Beule hinten, Streckdefizit, Schmerz außen beim Greifen (Untersuchungsplanung; ohne Eintrag).'],
    ['Z-FU', 'concern.footPattern', 'Fuß/Sprunggelenk: Fersenanlauf, Vorfußbrennen, wiederholtes Umknicken, akuter Großzeh (Untersuchungsplanung; ohne Eintrag).']]
    .map(([id, field, purpose]) => ({id, field, scope: 'location', tier: 'kern', section: 'stelle', screen: 'muster', pattern: true, ...R10, purpose})),
  {id: 'M3', field: 'concern.triggers', scope: 'location', tier: 'kern', section: 'stelle', screen: 'beginn', ...R10, separates: ['knie-arthrose', 'schulter-steife', 'schulter-impingement', 'ruecken-axspa', 'hand-kts'],
    purpose: 'Auslöser (U-1): tragend für knie-arthrose (Belastung, Bewegung), schulter-steife (nachts/Ruhe), ruecken-axspa (nachts); für schulter-impingement, hand-kts; Ruhe- und Nachtschmerz für PR7 (Erwachsene, außerhalb der Wirbelsäule, ohne Unfall) und PR9 (Kinder). Entfällt nach frischer Verletzung an der Stelle. Zeitgrenze (Hauptsitzung R10): im Kern nur, wo ein aktiver Eintrag, eine Praxisregel oder ein OP-Hinweis den Auslöser auswertet (triggerEvaluatedAt), sonst V3 in der Vertiefung.'},
  // Bedingte Unterscheidungsfragen (Entscheidung 2, screen „diff“): nur wenn die Einträge bzw. Regeln, die sie trennen, nach den bisherigen Antworten
  // an dieser Stelle offen sind; höchstens 2 je Stelle (DIFF_MAX), weitere in die Vertiefung. Keine Kaskade (Bedingung nur aus Antworten ohne Bedingung).
  {id: 'V9', field: 'concern.walkingStop', scope: 'location', tier: 'kern', section: 'stelle', screen: 'diff', conditional: true, diff: true, ...R10, separates: ['ruecken-stenose', 'ruecken-radikulaer', 'PR10'],
    purpose: 'Rücken mit Beinausstrahlung oder erschwertem Gehen (U-4, früher Vertiefung V9): Hinsetzen/Vorbeugen trägt ruecken-stenose (187-059 2.5.5); Stehenbleiben reicht → PR10.'},
  {id: 'V9a', field: 'concern.walkingMinutes', scope: 'location', tier: 'kern', section: 'stelle', screen: 'diff', conditional: true, ...R8, purpose: 'Ungefähre Gehzeit bis zum Anhalten (Bänder, Praxisfestlegung (Entwurf)); Anschlusszeile, zählt nicht.'},
  {id: 'D9', field: 'concern.downhill', scope: 'location', tier: 'kern', section: 'stelle', screen: 'diff', conditional: true, diff: true, ...R10, separates: ['ruecken-stenose', 'ruecken-radikulaer'],
    purpose: 'Rücken mit Beinausstrahlung oder erschwertem Gehen, ab 50 J. (U-9; Altersgrenze Praxisfestlegung): Verstärkung beim Bergabgehen (ruecken-stenose, 187-059 2.5.5).'},
  {id: 'D3', field: 'concern.relief', scope: 'location', tier: 'kern', section: 'stelle', screen: 'diff', conditional: true, diff: true, ...R10, separates: ['ruecken-axspa', 'ruecken-nicht-spezifisch'],
    purpose: 'Rücken seit Monaten oder länger mit Morgensteifigkeit oder Nachtschmerz (U-3): Besserung durch Bewegung trägt ruecken-axspa, Besserung durch Ruhe spricht dagegen (187-059 2.3.5). Nur die Optionen Bewegung/Ruhe.'},
  {id: 'D10', field: 'concern.backOnsetAge', scope: 'location', tier: 'kern', section: 'stelle', screen: 'diff', conditional: true, diff: true, ...R10, separates: ['ruecken-axspa'],
    purpose: 'Wie D3 (U-10): Beginnalter der Rückenschmerzen; ab 45 J. außerhalb der Zielgruppe von ruecken-axspa (Geltungsbereich 187-059).'},
  {id: 'D7', field: 'concern.rotation', scope: 'location', tier: 'kern', section: 'stelle', screen: 'diff', conditional: true, diff: true, ...R10, separates: ['schulter-steife', 'schulter-impingement'],
    purpose: 'Schulter ohne Unfall mit erschwertem Überkopf (U-7): Hinterkopf (Außenrotation) bzw. hinter den Rücken greifen (187-020 S. 19; Laienzuordnung KI).'},
  {id: 'R6', key: 'C:concern.backSigns', field: 'concern.backSigns', scope: 'case', tier: 'kern', section: 'alltag', conditional: true, ...R8, purpose: 'Zusatzangaben bei Rücken/Nacken, Ausstrahlung oder Kribbeln; positive Angaben führen zur ärztlichen Sichtung (PR7).'},
  // Patientenreview P8-15: wichtigste Einschränkung und Ziel auf einem Bildschirm („ziel“), Zielvorschläge aus der Einschränkung.
  {id: 'R7', key: 'C:concern.mainLimitation', field: 'concern.mainLimitation', scope: 'case', tier: 'kern', section: 'alltag', screen: 'ziel', conditional: true, purpose: 'Welche Einschränkung dem Patienten am wichtigsten ist (nur bei mindestens zwei genannten Einschränkungen).'},
  {id: 'R7b', key: 'C:concern.limitationText', field: 'concern.limitationText', scope: 'case', tier: 'kern', section: 'alltag', screen: 'ziel', conditional: true, purpose: 'Eigene Worte, wenn die wichtigste Einschränkung nicht in der Liste steht.'},
  {id: 'R8', key: 'C:concern.goal', field: 'concern.goal', scope: 'case', tier: 'kern', section: 'alltag', screen: 'ziel', purpose: 'Persönliches Behandlungsziel in eigenen Worten.'},
  // Runde 10 (Entscheidung 3): Bildschirm „Ihr Termin“ – Erwartung (A1), bisher gemacht mit Wirkung und Bildern (A2, nur bei Beschwerden seit Wochen
  // oder länger), Schmerzmittel (A3); Erkrankungen (V8) nur bei Wunsch „Spritze“ oder „OP-Meinung“ in den Kern.
  {id: 'A1', key: 'C:concern.visitWish', field: 'concern.visitWish', scope: 'case', tier: 'kern', section: 'alltag', screen: 'termin', ...R10, purpose: 'Erwartung an den Termin (höchstens 2): Terminart, Bescheinigung, OP-Meinung (Kurzkopf der Arztansicht, Schwester).'},
  {id: 'A2', field: 'concern.treatmentsTried', scope: 'location', tier: 'kern', section: 'alltag', screen: 'bisher', ...R10, purpose: 'Bisher gemacht an der Hauptbeschwerde (Behandlungen, Bilder; früher V5): keine Doppelbehandlung, Vorbefunde anfordern. Im Kern nur bei Beschwerden seit Monaten oder länger (Zeitgrenze, Hauptsitzung R10); seit Wochen A2v in der Vertiefung.'},
  {id: 'A2b', field: 'concern.injectionWhen', scope: 'location', tier: 'kern', section: 'alltag', screen: 'bisher', conditional: true, ...R10, purpose: 'Zeitband der letzten Spritze (Abstand der Injektionen).'},
  {id: 'A2c', field: 'concern.imagingWhen', scope: 'location', tier: 'kern', section: 'alltag', screen: 'bisher', conditional: true, ...R10, purpose: 'Zeitband der Bilder (Vorbefund anfordern statt doppelt bilden).'},
  // R10-Review PR3-3: „Was davon hat geholfen?“ im Kern direkt unter „Bisher gemacht“, nur zu gewählten Behandlungen (nicht Bilder).
  {id: 'A2k', field: 'concern.treatmentHelped', scope: 'location', tier: 'kern', section: 'alltag', screen: 'bisher', conditional: true, ...R10, purpose: 'Was von der bisherigen Behandlung geholfen hat (entscheidet z. B. über erneute Spritze oder Physiotherapie).'},
  {id: 'A3', key: 'C:concern.painMeds', field: 'concern.painMeds', scope: 'case', tier: 'kern', section: 'alltag', screen: 'bisher', ...R10, purpose: 'Schmerzmittel (PR14); keine Medikamentenliste, Hinweis „Medikationsplan mitbringen“.'},
  {id: 'A3a', key: 'C:concern.painMedKind', field: 'concern.painMedKind', scope: 'case', tier: 'kern', section: 'alltag', screen: 'bisher', conditional: true, ...R10, purpose: 'Art der Schmerzmittel bei fast täglicher Einnahme (PR14).'},
  // Review PR10-2: Erkrankungen auf einem eigenen kurzen Bildschirm nach „Ihr Termin“ („Vor einer Spritze wichtig“, „Nein, keine davon“ als ein Tipp).
  {id: 'V8k', key: 'C:concern.conditionKinds', field: 'concern.conditionKinds', scope: 'case', tier: 'kern', section: 'alltag', screen: 'erkrankungen', conditional: true, ...R10, purpose: 'Erkrankungen im Kern, wenn eine Spritze oder eine OP-Meinung gewünscht ist (vor Spritze/OP relevant, PR7/PR14).'},
  {id: 'R9', key: 'C:concern.text', field: 'concern.text', scope: 'case', tier: 'kern', section: 'alltag', optional: true, purpose: 'Ergänzung in eigenen Worten (wird nie an ein Modell gesendet, nur lokal auf Widersprüche und Warnwörter geprüft).'},
  // R1b (O3): Warnwort im Freitext → Rückfrage auf der Prüfseite statt sofortiger Eskalation.
  {id: 'R1b', key: 'C:prep.textWarningRecheck', field: 'prep.textWarningRecheck', scope: 'case', tier: 'kern', section: 'pruefen', conditional: true, ...R8, purpose: 'Rückfrage, wenn der eigene Text ein Wort der Warnwortliste enthält; ein gewähltes Zeichen gilt mit seiner Stufe, „Nein“ führt zur ärztlichen Sichtung.'},
  // Vertiefung (Priorität laut O9, Runde 10): D11 (1) · V8 (2) · V5 (3) · V7 (5) · V4 (6) · V6 (7) · R5b (8). V2/V3 stehen jetzt im Kern (M1/M3), V9 als
  // bedingte Unterscheidungsfrage im Kern; weitere bedingte Unterscheidungsfragen über DIFF_MAX hinaus kommen mit Priorität 1,5 hierher.
  // Entscheidung 4 (Zeitgrenze überschritten, docs/TERMINVORBEREITUNG.md Messung): die Wirkung der bisherigen Behandlung (A2a) steht in der Vertiefung.
  // Zeitgrenze (Hauptsitzung R10): Auslöser ohne Auswertung an dieser Stelle (z. B. Nacken bei Erwachsenen) und „bisher gemacht“ bei Beschwerden seit Wochen
  // stehen in der Vertiefung (gleiche Felder, gleiche Antworten; Anschlussfragen A2b/A2c folgen ohne Budget).
  {id: 'V3', field: 'concern.triggers', scope: 'location', tier: 'vertiefung', section: 'vertiefung', priority: 4, ...R10, purpose: 'Auslöser an einer Stelle des Unterscheidungsbildschirms, an der kein aktiver Eintrag, keine Praxisregel und kein OP-Hinweis den Auslöser auswertet (Zeitgrenze, Hauptsitzung R10).'},
  {id: 'A2v', field: 'concern.treatmentsTried', scope: 'location', tier: 'vertiefung', section: 'vertiefung', priority: 3, ...R10, purpose: 'Bisher gemacht (Behandlungen, Bilder) bei Beschwerden seit Wochen (Zeitgrenze, Hauptsitzung R10); im Kern erst ab Monaten (A2).'},
  {id: 'A2a', field: 'concern.treatmentHelped', scope: 'location', tier: 'vertiefung', section: 'vertiefung', priority: 2, ...R10, purpose: 'Was von der bisherigen Behandlung geholfen hat (nur nach einer Behandlung an der Hauptbeschwerde; Zeitgrenze, Entscheidung 4).'},
  {id: 'D11', field: 'concern.inflammatoryContext', scope: 'location', tier: 'vertiefung', section: 'vertiefung', priority: 1, ...R10, separates: ['ruecken-axspa'],
    purpose: 'Rücken seit Monaten oder länger, wenn ruecken-axspa nach D3/D10 noch offen ist (U-11): Schuppenflechte, Darmentzündung, Uveitis, wechselseitiger Gesäßschmerz (187-059 2.3.5).'},
  {id: 'V8', key: 'C:concern.conditionKinds', field: 'concern.conditionKinds', scope: 'case', tier: 'vertiefung', section: 'vertiefung', priority: 2, ...R8, purpose: 'Erkrankungen (Diabetes, Rheuma, Osteoporose, Krebs, Abwehrschwäche, Blutungs- oder Thromboseneigung); PR7, blendet Doppelungen in R6 aus.'},
  {id: 'V5', key: 'C:concern.priorExams', field: 'concern.priorExams', scope: 'case', tier: 'vertiefung', section: 'vertiefung', priority: 3, purpose: 'Vorhandene Bilder oder Berichte: Mitbringen oder vorab senden.'},
  {id: 'V7', key: 'C:concern.workLoad', field: 'concern.workLoad', scope: 'case', tier: 'vertiefung', section: 'vertiefung', screen: 'beruf', priority: 5, ...R8, purpose: 'Belastung bei Arbeit oder Alltag (ab 16 Jahren).'},
  {id: 'V7a', key: 'C:concern.occupation', field: 'concern.occupation', scope: 'case', tier: 'vertiefung', section: 'vertiefung', screen: 'beruf', conditional: true, optional: true, ...R8, purpose: 'Beruf, freiwillig.'},
  {id: 'V7b', key: 'C:concern.sport', field: 'concern.sport', scope: 'case', tier: 'vertiefung', section: 'vertiefung', screen: 'beruf', conditional: true, ...R8, purpose: 'Sport (Anschlussfrage zu V7; bei Kindern 6–15 Jahre eigene Frage).'},
  {id: 'V4', field: 'concern.intensity', scope: 'location', tier: 'vertiefung', section: 'vertiefung', priority: 6, purpose: 'Stärke als eigene Einschätzung (0–10), immer mit Bezug (V4a); kein Messwert.'},
  {id: 'V4a', field: 'concern.intensityRef', scope: 'location', tier: 'vertiefung', section: 'vertiefung', conditional: true, purpose: 'Worauf sich die Zahl bezieht; ohne Bezug ist sie nicht vergleichbar.'},
  {id: 'V4b', field: 'concern.intensityActivity', scope: 'location', tier: 'vertiefung', section: 'vertiefung', conditional: true, purpose: 'Tätigkeit zur Stärke, nur bei Bezug „bei einer Tätigkeit“.'},
  {id: 'V6', field: 'concern.relief', scope: 'location', tier: 'vertiefung', section: 'vertiefung', priority: 7, purpose: 'Was entlastet (z. B. Vorbeugen, Bewegung, Ausschütteln).'},
  {id: 'R5b', field: 'concern.activities', scope: 'location', tier: 'vertiefung', section: 'vertiefung', priority: 8, purpose: 'Alltag einer weiteren Stelle in derselben Körperregion wie die Hauptbeschwerde (in der Kernerfassung meist schon beantwortet).'}
].map(r => Object.freeze(r)));
export const ruleById = id => RULES.find(r => r.id === id) ?? null;

// Stoppregeln (dokumentiert, im Ergebnis von prepPlan als stop.reason).
export const STOP_RULES = Object.freeze({
  S1: 'Der Patient beendet die Vertiefung („Das reicht“).',
  S2: `Fragebudget der Vertiefung erreicht (${DEEPEN_BUDGET} gezählte Fragen).`,
  S3: 'Keine anwendbare Frage mehr offen.',
  S4: 'Warnzeichen angegeben (Stufe 1 sofort oder Stufe 2 heute): Erfassung endet mit einer Handlungsempfehlung; die bisherigen Angaben gehen mit.',
  S6: `Nach ${SOFT_STOP_AFTER} Antworten „weiß ich nicht“ oder „übersprungen“ in Folge wird Aufhören angeboten (keine Pflicht).`
});

export const locationKey = (locationId, field) => `L:${locationId}:${field}`;
export const caseKey = field => `C:${field}`;
export function parseKey(key) {
  const m = /^L:([a-z0-9_-]{1,20}):([a-zA-Z.]+)$/.exec(String(key ?? ''));
  if (m) return {scope: 'location', locationId: m[1], field: m[2]};
  const c = /^C:([a-zA-Z.]+)$/.exec(String(key ?? ''));
  return c ? {scope: 'case', locationId: null, field: c[1]} : null;
}
export const isPrepKey = key => {
  const p = parseKey(key);
  return Boolean(p && PORTAL_FIELDS[p.field] && (p.scope === 'case' || LOCATION_DETAIL_FIELDS.includes(p.field)));
};

// ---------------------------------------------------------------- Antwortzustände

// Zustand eines Felds an einer Stelle: beantwortet, verneint, nicht_beobachtet, unbekannt, schwer_zu_beschreiben, wechselnd,
// trifft_nicht_zu, nicht_beantwortet. Gilt für alle Stellen gleich (auch die Hauptbeschwerde).
export function locationState(location, field) {
  if (location?.detailStates?.[field]) return location.detailStates[field];
  const value = location?.details?.[field];
  if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) return 'nicht_beantwortet';
  if (Array.isArray(value) && value.length === 1 && ['keine', 'nein'].includes(value[0])) return field === 'concern.observations' ? 'nicht_beobachtet' : 'verneint';
  if (value === 'nein') return 'verneint';
  return 'beantwortet';
}
export const locationValue = (location, field) => location?.details?.[field] ?? null;
export const OPEN_STATES = Object.freeze(['nicht_beantwortet']);
const answeredState = state => !OPEN_STATES.includes(state);

export function stateOfKey(intake, key) {
  const p = parseKey(key);
  if (!p) return 'nicht_beantwortet';
  if (p.scope === 'location') {
    const l = (intake?.concern?.locations ?? []).find(x => x.id === p.locationId);
    return l ? locationState(l, p.field) : 'nicht_beantwortet';
  }
  if (p.field === 'concern.locations') {
    const list = intake?.concern?.locations ?? [];
    if (answerStateOf(intake, 'concern.locations') !== 'nicht_beantwortet' && !list.length) return answerStateOf(intake, 'concern.locations');
    return list.length && !needsMainChoice(list) && list.every(l => l.confirmed) ? 'beantwortet' : 'nicht_beantwortet';
  }
  return answerStateOf(intake, p.field);
}
const skippedOf = intake => new Set(intake?.prep?.skipped ?? []);

// ---------------------------------------------------------------- Zielgruppe (Runde 8, O10)

// Altersgruppe am Termintag (Praxisfestlegung (Entwurf)): klein < 6, kind 6–15, jugend 16–17, erwachsen ≥ 18; ohne Geburtsdatum
// gilt der Erwachsenenpfad (unbekannt). Der Server legt das Ergebnis unter intake.prep.audience ab.
export function audienceOf(birthDate, date, gender = null) {
  const valid = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);
  if (!valid(birthDate) || !valid(date)) return {age: null, group: 'unbekannt', gender: gender ?? null};
  const [y, m, d] = birthDate.split('-').map(Number);
  const [Y, M, D] = date.split('-').map(Number);
  const age = Y - y - (M < m || (M === m && D < d) ? 1 : 0);
  return {age, group: age < 6 ? 'klein' : age < 16 ? 'kind' : age < 18 ? 'jugend' : 'erwachsen', gender: gender ?? null};
}
const audience = intake => intake?.prep?.audience ?? {age: null, group: 'unbekannt', gender: null};
export const isChild = intake => ['klein', 'kind'].includes(audience(intake).group);
const isSmallChild = intake => audience(intake).group === 'klein';

// ---------------------------------------------------------------- Bedingungen

const regionOfLocation = l => {
  const zone = zoneById(l?.zoneId);
  if (zone) return zone.region;
  const area = areaByKey(l?.areaKey);
  return area?.region ?? null;
};
export function orderedLocations(intake) {
  const list = intake?.concern?.locations ?? [];
  const main = mainLocation(list);
  return main ? [main, ...list.filter(l => l !== main)] : [...list];
}
// Eingeschränkte Tätigkeiten über alle Stellen (schwerer oder geht zurzeit nicht), ohne Doppelungen.
export function impairedActivities(intake) {
  const out = [];
  for (const l of orderedLocations(intake)) for (const a of locationValue(l, 'concern.activities') ?? []) {
    if (!['schwerer', 'nicht_moeglich'].includes(a.status)) continue;
    const hit = out.find(x => x.activity === a.activity);
    if (hit) hit.locationIds.push(l.id); else out.push({activity: a.activity, status: a.status, locationIds: [l.id]});
  }
  return out;
}
const BACK_REGIONS = ['Rücken', 'Nacken'];
// Review PR10-6: Kribbeln nur an der Hand (Hand/Handgelenk, ohne Ausstrahlung, Ort nur an der Hand) ist kein Anlass für die Routinefragen –
// das passt zur Hand selbst (z. B. Karpaltunnel). Bleibt Anlass: Kribbeln an beiden Armen/Händen, bis in Unter- oder Oberarm, Ort offen
// (nicht beantwortet/übersprungen) sowie jede Ausstrahlung, „weiß ich nicht“ und alle Rücken-/Nackenstellen (Gangunsicherheit fragt das Nackenmuster).
const HAND_ONLY_TINGLING = ['an_der_stelle', 'hand_daumenseite', 'hand_kleinfingerseite', 'ganze_hand'];
const tinglingAsksBackSigns = l => {
  if (!(locationValue(l, 'concern.observations') ?? []).includes('kribbeln')) return false;
  if (regionOfLocation(l) !== 'Hand/Handgelenk') return true;
  const where = locationValue(l, 'concern.tinglingWhere');
  return !(Array.isArray(where) && where.length > 0 && where.every(x => HAND_ONLY_TINGLING.includes(x)));
};
// R11 (P11-3, R11_ORIGIN): Kinder ohne Rücken- oder Nackenstelle bekommen statt der Rücken-Routinefragen eine kurze Kinderliste (krank/schlapp,
// Gewichtsverlust, nachts geweckt, blaue Flecken; Optionen in portal.mjs optionsFor) – bei jeder Stelle an Bein oder Hüfte sowie bei Ausstrahlung oder Kribbeln.
const CHILD_LEG_REGIONS = ['Hüfte', 'Knie', 'Fuß/Sprunggelenk'];
export const backSignsReason = intake => {
  const locs = orderedLocations(intake);
  if (locs.some(l => regionsOfZone(zoneById(l.zoneId)).some(r => BACK_REGIONS.includes(r)) || BACK_REGIONS.includes(regionOfLocation(l)))) return 'ruecken';
  if (isChild(intake) && !isSmallChild(intake) && locs.some(l => CHILD_LEG_REGIONS.includes(regionOfLocation(l)) || isLegZone(l.zoneId))) return 'kind';
  if (isChild(intake) && (locs.some(l => (l.radiatesTo ?? []).length > 0 || ['unbekannt', 'ja'].includes(l.radiation)) || locs.some(tinglingAsksBackSigns))) return 'kind';
  if (locs.some(l => (l.radiatesTo ?? []).length > 0 || ['unbekannt', 'ja'].includes(l.radiation))) return 'ausstrahlung';
  if (locs.some(tinglingAsksBackSigns)) return 'kribbeln';
  return null;
};
export function backSignsApply(intake) {
  return backSignsReason(intake) !== null;
}
// Bein- oder Gesäßzone (für die Gehfrage V9).
const LEG_ZONE = /oberschenkel|schienbein|wade|gesaess|kniekehle|knie|sprunggelenk|fuss|ferse|zehe|leiste|huefte/;
const isLegZone = id => { const z = zoneById(id); return Boolean(z && (['Hüfte', 'Knie', 'Fuß/Sprunggelenk'].includes(z.region) || LEG_ZONE.test(z.key))); };
const isBack = l => regionOfLocation(l) === 'Rücken' || regionsOfZone(zoneById(l?.zoneId)).includes('Rücken');
// Review M8-20 (vorsichtigere Variante): bei unbekanntem Alter fragen (Erwachsenenpfad), außer laut Akte männlich. Unter 16 nicht im Portal
// (Vertraulichkeit); die Arztansicht nennt das ausdrücklich als „vor Röntgen im Termin klären“.
export const pregnancyApplies = intake => {
  const a = audience(intake);
  if (a.gender === 'männlich') return false;
  return a.age === null || a.age === undefined ? audience(intake).group === 'unbekannt' : Number.isInteger(a.age) && a.age >= 16 && a.age <= 50;
};
const hasSign = (intake, values) => (intake?.concern?.urgentSigns ?? []).some(x => values.includes(x));
// Review M8-10: Beinstellen ohne Gelenk mit „dicker“ oder „warm“.
export const legRecheckLocations = intake => (intake?.concern?.locations ?? []).filter(l => isLegSoftZone(l) && (l.details?.['concern.observations'] ?? []).some(x => ['schwellung', 'rot_warm'].includes(x)));
// ---------------------------------------------------------------- Runde 10: Bedingungen des Unterscheidungsbildschirms und der bedingten Fragen
export const MUSTER_MAX_LOCATIONS = 3;
export const DIFF_MAX = 2;
const TREATMENTS = ['physio', 'uebungen', 'spritze', 'bandage'];
const IMAGING = ['roentgen', 'mrt', 'ct', 'ultraschall'];
export const TREATMENT_VALUES = Object.freeze([...TREATMENTS]);
export const IMAGING_VALUES = Object.freeze([...IMAGING]);
const adultish = intake => { const age = audience(intake).age; return !Number.isInteger(age) || age >= 16; };
const isShoulderBlade = l => /schulterblatt/.test(zoneById(l?.zoneId)?.key ?? '');
// Review PR2-1 (Schleife 2): auch „Ja, ins Bein, wie weit offen“ (radiation 'ja' ohne Ziel, details['concern.radiationReach'] = bein…).
const isLegRadiation = l => (l?.radiatesTo ?? []).some(isLegZone) || (l?.radiation === 'ja' && !(l?.radiatesTo ?? []).length && /^bein/.test(String(locationValue(l, 'concern.radiationReach') ?? '')));
const backLeg = l => isBack(l) && (isLegRadiation(l) || (locationValue(l, 'concern.activities') ?? []).some(a => a.activity === 'gehen' && ['schwerer', 'nicht_moeglich'].includes(a.status)));
// axSpA offen (U-3/U-10): Rücken seit Monaten oder länger mit Morgensteifigkeit oder Nachtschmerz.
const axialOpen = l => isBack(l) && ['monate', 'laenger'].includes(locationValue(l, 'concern.since'))
  && ((locationValue(l, 'concern.observations') ?? []).includes('steif_morgens') || (locationValue(l, 'concern.triggers') ?? []).includes('nachts'));
// Zeitgrenze (Hauptsitzung R10, Entscheidung zu Spezifikation 4): Auslöser (M3) im Kern nur, wo eine Auswertung ihn tatsächlich nutzt –
// aktive (nicht gesperrte) Wissensbasis-Einträge mit einem Kriterium auf concern.triggers (Regionen aus KNOWLEDGE_BASE abgeleitet), PR7 (Ruhe- und
// Nachtschmerz bei Erwachsenen außerhalb der Wirbelsäule ohne Unfall), PR9 (nächtlicher Schmerz bei Kindern, jede Stelle). OP-Hinweise (op-hints.mjs)
// werten den Auslöser nicht aus. Sonst steht die Frage als V3 in der Vertiefung.
const testsField = (t, f) => Boolean(t) && (t.field === f || [...(t.any ?? []), ...(t.all ?? [])].some(x => testsField(x, f)));
export const TRIGGER_KB_REGIONS = Object.freeze([...new Set(KNOWLEDGE_BASE.entries.filter(e => !e.blocked && (e.criteria ?? []).some(c => testsField(c.test, 'concern.triggers'))).map(e => e.region))]);
const regionsOfLocation = l => { const z = zoneById(l?.zoneId); return z ? regionsOfZone(z) : [regionOfLocation(l)].filter(Boolean); };
const isSpine = l => regionsOfLocation(l).some(r => BACK_REGIONS.includes(r));
export function triggerEvaluatedAt(intake, l) {
  if (isChild(intake)) return true;
  if (regionsOfLocation(l).some(r => TRIGGER_KB_REGIONS.includes(r))) return true;
  return !isSpine(l) && !possiblyInjuredLocationIds(intake).includes(l?.id);
}
const LONG = ['monate', 'laenger'];
export function a2Location(intake) {
  const main = mainLocation(intake?.concern?.locations);
  if (main && LONG.includes(locationValue(main, 'concern.since'))) return main;
  if (main && locationValue(main, 'concern.since') === 'wochen') return null;
  return orderedLocations(intake).find(l => l !== main && LONG.includes(locationValue(l, 'concern.since'))) ?? null;
}
const wishesProcedure = intake => (intake?.concern?.visitWish ?? []).some(x => ['spritze', 'op_meinung'].includes(x));
const FRESH_INJURY = ['heute_gestern', 'tage', 'wochen'];
// Frische Verletzung an der Stelle (bis 6 Wochen oder Zeitpunkt offen): Auslöser werden dort nicht gefragt.
const freshInjuryAt = (intake, l) => injuredLocationIds(intake).includes(l?.id) && (FRESH_INJURY.includes(locationValue(l, 'concern.injuryWhen')) || locationState(l, 'concern.injuryWhen') !== 'beantwortet');
// Unterscheidungsbildschirm nur an den ersten drei Stellen (UX-Leitlinie 1, docs/R10-FACHGREMIUM.md 3).
const musterAt = (intake, l) => orderedLocations(intake).slice(0, MUSTER_MAX_LOCATIONS).includes(l);
// Muster-Feld einer Stelle (Z-KN … Z-FU) oder null. Schulter ohne Schulterblatt, Schulter/Hüfte/Nacken ab 16 Jahren, Rücken nur mit Beinausstrahlung.
export function patternFieldOf(intake, l) {
  const field = PATTERN_BY_REGION[regionOfLocation(l)] ?? null;
  if (!field) return null;
  if (field === 'concern.kneePattern') return isLegSoftZone(l) ? null : field;
  if (field === 'concern.shoulderPattern') return adultish(intake) && !isShoulderBlade(l) ? field : null;
  if (['concern.hipPattern', 'concern.neckPattern'].includes(field)) return adultish(intake) ? field : null;
  if (field === 'concern.backLegPattern') return isLegRadiation(l) ? field : null;
  return field;
}
// Wortlaut mit der Stelle (UX-Leitlinie 3: „Ihr rechtes Knie“); im Kinderpfad „das rechte Knie Ihres Kindes“. kase: akk | dat.
const NOUN = {Knie: ['Knie', 'n'], Schulter: ['Schulter', 'f'], 'Hüfte': ['Hüfte', 'f'], 'Hand/Handgelenk': ['Hand', 'f'], Ellenbogen: ['Ellenbogen', 'm'], 'Fuß/Sprunggelenk': ['Fuß', 'm'], 'Rücken': ['Rücken', 'm'], Nacken: ['Nacken', 'm']};
export function placePhrase(intake, l, kase = 'akk') {
  const region = regionOfLocation(l);
  const noun = NOUN[region];
  const child = isChild(intake);
  if (!noun) return kase === 'dat' ? (child ? 'dieser Stelle bei Ihrem Kind' : 'dieser Stelle') : (child ? 'diese Stelle bei Ihrem Kind' : 'diese Stelle');
  const side = ['Rücken', 'Nacken'].includes(region) ? null : zoneById(l?.zoneId)?.side ?? (['rechts', 'links'].includes(l?.side) ? l.side : null);
  const [word, g] = noun;
  const stem = side === 'rechts' ? 'recht' : side === 'links' ? 'link' : null;
  if (child) {
    const art = kase === 'dat' ? (g === 'f' ? 'der' : 'dem') : g === 'n' ? 'das' : g === 'f' ? 'die' : 'den';
    const adj = stem ? `${stem}${kase === 'dat' || g === 'm' ? 'en' : 'e'} ` : '';
    return `${art} ${adj}${word} Ihres Kindes`;
  }
  const pron = kase === 'dat' ? (g === 'f' ? 'Ihrer' : 'Ihrem') : g === 'n' ? 'Ihr' : g === 'f' ? 'Ihre' : 'Ihren';
  const adj = stem ? `${stem}${kase === 'dat' || g === 'm' ? 'en' : g === 'n' ? 'es' : 'e'} ` : '';
  return `${pron} ${adj}${word}`;
}
// Fragen des Unterscheidungsbildschirms mit Stelle (Patientenseite; Wortlaut KI-Vorschlag R10, ärztlich zu prüfen).
export function musterTexts(intake, l) {
  const child = isChild(intake);
  const field = patternFieldOf(intake, l);
  const pattern = field === 'concern.backLegPattern' ? (child ? 'Was ist bei Ihrem Kind schlimmer: Bein oder Rücken?' : 'Was ist schlimmer: Bein oder Rücken?')
    : field === 'concern.neckPattern' ? 'Haben Sie in den letzten Monaten etwas davon bemerkt?'
      : field ? `Trifft etwas davon auf ${placePhrase(intake, l, 'akk')} zu?` : null;
  // Review PR10-7: „Kam es plötzlich oder schleichend?“ statt „Wie fing es an?“ (klang wie die Unfallfrage auf „Seit wann“).
  return {say: `Noch kurz zu ${placePhrase(intake, l, 'dat')}`, onset: child ? 'Kam es bei Ihrem Kind plötzlich oder schleichend?' : 'Kam es plötzlich oder schleichend?',
    triggers: child ? 'Wann merkt Ihr Kind es vor allem?' : 'Wann merken Sie es vor allem?', pattern, patternField: field,
    diff: `Noch eine Frage zu ${placePhrase(intake, l, 'dat')}`};
}
// Auslöser auf dem Unterscheidungsbildschirm: kurze Zeilen je Region (Anzeige; gespeichert werden die Werte von concern.triggers).
// Review PR10-4: „Bewegung“ und „Belastung“ für Laien trennbar – Bewegung „auch ohne Last“, Belastung mit einem Beispiel je Region.
export const TRIGGER_SHORT = Object.freeze({bewegung: 'Bei Bewegung, auch ohne Last', belastung: 'Bei Belastung', nach_belastung: 'Erst danach, z. B. abends', ruhe: 'In Ruhe', nachts: 'Nachts', morgens: 'Morgens nach dem Aufstehen', ohne: 'Ohne erkennbaren Anlass'});
export const TRIGGER_LOAD_BY_REGION = Object.freeze({'Hand/Handgelenk': 'Bei Belastung, z. B. Greifen, Tragen oder Tippen', Ellenbogen: 'Bei Belastung, z. B. Greifen oder Tragen',
  Schulter: 'Bei Belastung, z. B. Tragen oder Arbeiten über Kopf', 'Rücken': 'Bei Belastung, z. B. Heben oder langes Stehen', Nacken: 'Bei Belastung, z. B. langes Sitzen am Bildschirm',
  Knie: 'Bei Belastung, z. B. Gehen', 'Hüfte': 'Bei Belastung, z. B. Gehen', 'Fuß/Sprunggelenk': 'Bei Belastung, z. B. Gehen'});
const TRIGGER_LOAD_OTHER = 'Bei Belastung, z. B. Gehen oder Tragen';
// Kurzform auf der Prüfseite („vor allem bei Belastung und nachts“).
export const TRIGGER_REVIEW = Object.freeze({bewegung: 'bei Bewegungen', belastung: 'bei Belastung', nach_belastung: 'danach', ruhe: 'in Ruhe', nachts: 'nachts', morgens: 'morgens', ohne: 'ohne erkennbaren Anlass'});
export const triggerReviewText = values => {
  const words = (values ?? []).map(v => TRIGGER_REVIEW[v]).filter(Boolean);
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} und ${words.at(-1)}` : words[0] ?? null;
};
export function triggerOptionsFor(intake, l) {
  const region = regionOfLocation(l);
  const labelOf = value => (value === 'belastung' ? TRIGGER_LOAD_BY_REGION[region] ?? TRIGGER_LOAD_OTHER : TRIGGER_SHORT[value]);
  // Knie und Hüfte mit „erst danach“ (knie-arthrose, KI-Zuordnung), Hand und Wirbelsäule mit „morgens“ (hand-kts, Morgensteife).
  const values = ['Hand/Handgelenk', 'Rücken', 'Nacken'].includes(region) ? ['bewegung', 'belastung', 'ruhe', 'nachts', 'morgens', 'ohne']
    : ['Knie', 'Hüfte'].includes(region) ? ['bewegung', 'belastung', 'nach_belastung', 'ruhe', 'nachts'] : ['bewegung', 'belastung', 'ruhe', 'nachts', 'ohne'];
  // R10-Review PR3-4 (Schleife 3): Kinderpfad – „wacht nachts auf“ steht schon unter „Aufgefallen“; „Nachts“ nicht ein zweites Mal anbieten (PR9 wertet beides).
  const nightSeen = isChild(intake) && (locationValue(l, 'concern.childFunction') ?? []).includes('nachts_wach');
  return values.filter(value => !(nightSeen && value === 'nachts')).map(value => ({value, label: labelOf(value)}));
}
function applies(intake, rule, location) {
  const main = mainLocation(intake?.concern?.locations);
  const child = isChild(intake);
  const small = isSmallChild(intake);
  const locs = intake?.concern?.locations ?? [];
  switch (rule.id) {
    case 'R0': return audience(intake).group === 'jugend' || (audience(intake).group === 'erwachsen' && Boolean(intake?.prep?.filledBy));
    case 'R5': return !child && (location === main || regionOfLocation(location) !== regionOfLocation(main));
    case 'K1': return child;
    case 'R5b': return !child && location !== main && regionOfLocation(location) === regionOfLocation(main);
    case 'V1': return !small;
    case 'R6': return !small && backSignsApply(intake);
    case 'R7': return !child && impairedActivities(intake).length >= 2;
    case 'R7b': return intake?.concern?.mainLimitation === 'andere';
    case 'V1a': return !small && (locationValue(location, 'concern.observations') ?? []).includes('steif_morgens');
    case 'V1b': return !small && (locationValue(location, 'concern.observations') ?? []).includes('kribbeln');
    case 'V4a': return locationValue(location, 'concern.intensity') !== null && locationValue(location, 'concern.intensity') !== undefined;
    case 'V4b': return locationValue(location, 'concern.intensityRef') === 'taetigkeit';
    case 'S1a': return intake?.concern?.bloodThinner === 'ja';
    case 'S1b': return !child && intake?.concern?.bloodThinner === 'ja' && !wishesProcedure(intake);
    // Nur ASS: der Name ist bekannt (keine Rückfrage).
    case 'S1k': return !child && intake?.concern?.bloodThinner === 'ja' && wishesProcedure(intake) && !((intake?.concern?.bloodThinnerKind ?? []).length && intake.concern.bloodThinnerKind.every(k => k === 'ass'));
    case 'S2a': return intake?.concern?.allergies?.state === 'bekannt';
    case 'S4': return !child && pregnancyApplies(intake);
    case 'H1': return !small && locs.some(l => ['Schulter', 'Ellenbogen', 'Hand/Handgelenk'].includes(regionOfLocation(l)));
    case 'U1': return locs.length > 0;
    case 'U2': return intake?.concern?.injuryAny === 'ja' && locs.length >= 2;
    case 'U3': case 'U4': return injuredLocationIds(intake).includes(location?.id);
    case 'U5': return intake?.concern?.injuryAny === 'ja';
    case 'U6': case 'U7': return intake?.concern?.injuryAny === 'ja' && D_ARZT_PLACES.includes(intake?.identity?.accidentPlace);
    case 'R1b': return Boolean(intake?.prep?.textWarning?.keyword);
    case 'R1d': return !small && neuroRecheckTriggers(intake).length > 0 && !hasSign(intake, ['blase_darm', 'taubheit_laehmung']);
    case 'R1c': return !child && legRecheckLocations(intake).length > 0 && !hasSign(intake, ['bein_dick_warm']);
    case 'V9': return !small && backLeg(location);
    case 'V9a': return ['stehen_reicht', 'hinsetzen_vorbeugen'].includes(locationValue(location, 'concern.walkingStop'));
    // Runde 10: Unterscheidungsbildschirm (nur an den ersten drei Stellen) und bedingte Unterscheidungsfragen.
    // Review PR10-7: Beginn nicht bei Beschwerden seit heute oder gestern (wie nach einem Unfall kaum zu trennen: „plötzlich“ oder „nach und nach“).
    case 'M1': return !small && musterAt(intake, location) && !injuredLocationIds(intake).includes(location?.id) && locationValue(location, 'concern.since') !== 'heute_gestern';
    case 'M3': return !small && musterAt(intake, location) && !freshInjuryAt(intake, location) && triggerEvaluatedAt(intake, location);
    case 'V3': return !small && musterAt(intake, location) && !freshInjuryAt(intake, location) && !triggerEvaluatedAt(intake, location);
    case 'D9': return !small && adultish(intake) && backLeg(location) && (audience(intake).age === null || audience(intake).age === undefined || audience(intake).age >= 50);
    case 'D3': case 'D10': return !small && (rule.id === 'D3' || adultish(intake)) && axialOpen(location);
    case 'D7': return !small && adultish(intake) && regionOfLocation(location) === 'Schulter' && !isShoulderBlade(location) && !injuredLocationIds(intake).includes(location?.id)
      && (locationValue(location, 'concern.activities') ?? []).some(a => a.activity === 'ueberkopf' && ['schwerer', 'nicht_moeglich'].includes(a.status));
    case 'D11': return !small && adultish(intake) && isBack(location) && ['monate', 'laenger'].includes(locationValue(location, 'concern.since'))
      && ((locationValue(location, 'concern.relief') ?? []).includes('bewegung') || ['unter_30', '30_44'].includes(locationValue(location, 'concern.backOnsetAge')));
    case 'A1': return locs.length > 0;
    // Review PR2-12 (Schleife 2): ist die Hauptbeschwerde frisch, fragt A2 an der ersten weiteren Stelle mit Beschwerden seit Monaten oder länger.
    case 'A2': return !small && location === a2Location(intake);
    case 'A2v': return !small && location === main && locationValue(location, 'concern.since') === 'wochen';
    case 'A2a': return (location === main || location === a2Location(intake)) && location !== a2Location(intake) && (locationValue(location, 'concern.treatmentsTried') ?? []).some(x => TREATMENTS.includes(x));
    case 'A2b': return (locationValue(location, 'concern.treatmentsTried') ?? []).includes('spritze');
    case 'A2c': return (locationValue(location, 'concern.treatmentsTried') ?? []).some(x => IMAGING.includes(x));
    case 'A3': return locs.length > 0;
    case 'A3a': return intake?.concern?.painMeds === 'taeglich';
    case 'V8k': return !small && wishesProcedure(intake);
    case 'V8': return !small && !wishesProcedure(intake);
    // Bilder und Berichte (V5) nur noch, wenn „bisher gemacht“ (A2) nicht gefragt wird (frische Beschwerden, unter 6 Jahren).
    case 'V5': return !((a2Location(intake) && !small) || (main && applies(intake, ruleById('A2v'), main)));
    case 'V6': return !small && !applies(intake, ruleById('D3'), location);
    // Kinder 6–15: kein workLoad, Sport als eigene Frage (O9/O10); unter 6 nur Unterlagen (V5).
    case 'V7': return !child && !small;
    case 'V7a': return !child && !small;
    case 'V7b': return !small;
    case 'V4': return !small && !applies(intake, ruleById('V4k'), location);
    case 'V4k': return !small && location === main;
    case 'A2k': return location === a2Location(intake) && (locationValue(location, 'concern.treatmentsTried') ?? []).some(x => TREATMENTS.includes(x));
    default:
      if (rule.pattern) return !small && musterAt(intake, location) && patternFieldOf(intake, location) === rule.field;
      return true;
  }
}

// ---------------------------------------------------------------- Plan

// Bildschirme ohne Stellenbezug (eine Adresse je Vorgang).
// R12 Prüfschleife 2 (RP1-22, RD1-5): ein Gedanke je Bildschirm – „Wie stark“ (staerke), „Beginn und Auslöser“ (beginn) und
// „Bisher gemacht, Schmerzmittel“ (bisher) stehen auf eigenen Bildschirmen; Fragen, Felder und Bedingungen bleiben unverändert.
const CASE_SCREENS = ['sicherheit', 'unfallweg', 'beruf', 'ziel', 'unfallfrage', 'termin', 'bisher', 'erkrankungen'];
const item = (intake, rule, location = null) => {
  const key = location ? locationKey(location.id, rule.field) : rule.key;
  const state = stateOfKey(intake, key);
  const skipped = skippedOf(intake).has(key) && !answeredState(state);
  return {key, rule: rule.id, field: rule.field, locationId: location?.id ?? null, tier: rule.tier, section: rule.section, conditional: rule.conditional === true, optional: rule.optional === true,
    purpose: rule.purpose, state: skipped ? 'uebersprungen' : state, done: answeredState(state) || skipped,
    ...(rule.screen ? {screen: CASE_SCREENS.includes(rule.screen) ? rule.screen : `${rule.screen}-${location?.id ?? 'fall'}`} : {}),
    ...(location ? {locationLabel: locationLabel(location) ?? 'Stelle', main: location === mainLocation(intake?.concern?.locations)} : {})};
};
const ANSWER_LIKE_UNSURE = ['unbekannt', 'uebersprungen', 'schwer_zu_beschreiben'];

// Ergebnis: {version, depth, items (alle anwendbaren Fragen in Reihenfolge), kern, vertiefung (im Budget), notOffered (außerhalb
// des Budgets, „nicht erfragt“), pending (offen für die aktuelle Tiefe), next, budget, stop, progress, escalated}.
export function prepPlan(intake, {escalated = false} = {}) {
  const depth = DEPTHS.includes(intake?.prep?.depth) ? intake.prep.depth : 'kern';
  const locations = orderedLocations(intake);
  const rule = id => ruleById(id);
  const kern = [];
  const push = (id, l = null) => { if (applies(intake, rule(id), l)) kern.push(item(intake, rule(id), l)); };
  push('R0'); push('R1'); push('R2');
  // Sicherheitsblock (O5) auf einem Bildschirm: Blutverdünnung, Allergien, OP/Implantat je Stelle, Schwangerschaft (bedingt).
  if (locations.length) {
    for (const id of ['S1', 'S1a', 'S2', 'S2a']) push(id);
    for (const l of locations) push('S3', l);
    push('S4');
    push('H1');
  }
  // R1d/R1c direkt nach der ersten auslösenden Stelle (eigener Bildschirm, nur bedingt).
  const neuroAt = neuroRecheckTriggers(intake)[0]?.locationId ?? null;
  const legAt = legRecheckLocations(intake)[0]?.id ?? null;
  const unfallBlock = () => {
    push('U1'); push('U2');
    for (const l of locations) for (const id of ['U3', 'U4']) push(id, l);
    for (const id of ['U5', 'U6', 'U7']) push(id);
  };
  // R11 (P11-2, R11_ORIGIN): bei mehreren Stellen die Unfallfrage direkt nach „Seit wann“ der ersten Stelle (wer gestürzt ist, erzählt das zuerst;
  // der Hinweis nach frischer Verletzung kommt dann nach etwa zwei Minuten statt nach sechs). Bei einer Stelle steht sie wie bisher auf „Seit wann“.
  // R12 Prüfschleife 1 (RD1-5): auch bei einer Stelle als eigener Bildschirm direkt nach „Seit wann“ – dieselbe Reihenfolge für alle.
  const unfallEarly = locations.length >= 1;
  const diffOverflow = [];
  for (const [index, l] of locations.entries()) {
    for (const id of ['R3', 'R4', 'V4k']) push(id, l);
    if (unfallEarly && index === 0) unfallBlock();
    for (const id of ['R5', 'K1', 'V1', 'V1a', 'V1b']) push(id, l);
    if (l.id === neuroAt) push('R1d');
    if (l.id === legAt) push('R1c');
    // R12 Prüfschleife 2 (RP1-22): Die Unterscheidungsfragen einer Stelle folgen direkt auf ihre übrigen Fragen – erst alles zu Stelle 1,
    // dann alles zu Stelle 2 (vorher sprang die Reihenfolge von Stelle 2 zurück zu Stelle 1). Der Unfallblock steht weiter davor.
    // Runde 10: höchstens DIFF_MAX bedingte Unterscheidungsfragen je Stelle; überzählige gehen in die Vertiefung (Priorität 1,5).
    for (const r of RULES.filter(x => ['beginn', 'muster'].includes(x.screen))) push(r.id, l);
    let used = 0;
    for (const id of diffOrderFor(intake)) {
      if (!applies(intake, rule(id), l)) continue;
      if (used >= DIFF_MAX) { diffOverflow.push({id, location: l}); continue; }
      used++;
      push(id, l);
      if (id === 'V9') push('V9a', l);
    }
  }
  if (!unfallEarly) unfallBlock();
  for (const id of ['R6', 'R7', 'R7b', 'R8', 'A1']) push(id);
  const a2Loc = a2Location(intake);
  if (a2Loc && applies(intake, rule('A2'), a2Loc)) for (const id of ['A2', 'A2k', 'A2b', 'A2c']) push(id, a2Loc);
  for (const id of ['A3', 'A3a', 'V8k', 'S1k', 'R9', 'R1b']) push(id);
  // Patientenreview P8 (Kürze, nur Darstellung): bei einer Stelle steht die Unfallfrage auf dem Bildschirm „Seit wann/Verlauf“ (P8-8: Zeitbezug
  // im selben Zusammenhang); der Unfallort (U5) auf dem Bildschirm „Wann und wie“ der ersten verletzten Stelle. Reihenfolge und Bedingungen bleiben.
  const u1 = kern.find(x => x.rule === 'U1');
  const firstTime = kern.find(x => x.rule === 'R3');
  // R12 Prüfschleife 1 (RD1-5): Die Unfallfrage bleibt ein eigener Bildschirm („unfallfrage“) – „Seit wann“ trägt nur noch Dauer und Verlauf.
  void u1; void firstTime;
  // Schreibhand (H1) auf dem Bildschirm „Seit wann“ der ersten Stelle an Schulter, Ellenbogen oder Hand.
  const h1 = kern.find(x => x.rule === 'H1');
  const armTime = h1 ? kern.find(x => x.rule === 'R3' && ['Schulter', 'Ellenbogen', 'Hand/Handgelenk'].includes(regionOfLocation(locations.find(l => l.id === x.locationId)))) : null;
  if (h1 && armTime) {
    h1.screen = armTime.screen;
    // Unter „Seit wann/Und seitdem?“ dieser Stelle (der Bildschirm wird mit seiner ersten Frage angesprochen).
    kern.splice(kern.indexOf(h1), 1);
    const last = kern.map(x => x.screen).lastIndexOf(armTime.screen);
    kern.splice(last + 1, 0, h1);
  }
  const u5 = kern.find(x => x.rule === 'U5');
  const firstWhen = kern.find(x => x.rule === 'U3');
  if (u5 && firstWhen) u5.screen = firstWhen.screen;
  // Vertiefung: Kandidaten nach Priorität; bei gleicher Priorität Hauptbeschwerde zuerst, dann Fragen zum Vorgang, dann weitere Stellen
  // (O9). Bedingte Anschlussfragen direkt nach ihrem Auslöser, ohne Budget.
  const candidates = [];
  for (const [index, l] of locations.entries()) for (const r of RULES.filter(x => x.tier === 'vertiefung' && x.scope === 'location' && !x.conditional)) {
    // Wirkung (A2a) nach „bisher gemacht“ in der Vertiefung (A2v) als Anschlussfrage, nicht als eigene gezählte Frage.
    if (r.id === 'A2a' && applies(intake, rule('A2v'), l)) continue;
    if (applies(intake, r, l)) candidates.push({order: r.priority * 1000 + (index === 0 ? 0 : 100 + index), it: item(intake, r, l), location: l});
  }
  // Überzählige bedingte Unterscheidungsfragen (Runde 10, Entscheidung 2) als erste Vertiefungsfragen.
  for (const {id, location: l} of diffOverflow) {
    const r = {...rule(id), tier: 'vertiefung', section: 'vertiefung', conditional: false, screen: undefined};
    candidates.push({order: 1.5 * 1000 + locations.indexOf(l), it: item(intake, r, l), location: l});
  }
  for (const r of RULES.filter(x => x.tier === 'vertiefung' && x.scope === 'case' && !x.conditional)) if (applies(intake, r)) candidates.push({order: r.priority * 1000 + 50, it: item(intake, r), location: null});
  // Kinder 6–15: Sport als eigene gezählte Frage (Priorität wie V7).
  if (isChild(intake) && !isSmallChild(intake)) candidates.push({order: 5 * 1000 + 50, it: item(intake, rule('V7b')), location: null, standalone: true});
  candidates.sort((a, b) => a.order - b.order);
  const vertiefung = [];
  const notOffered = [];
  let used = 0;
  const FOLLOWERS = {'concern.intensity': ['V4a', 'V4b'], 'concern.walkingStop': ['V9a'], 'concern.workLoad': ['V7a', 'V7b'], 'concern.treatmentsTried': ['A2a', 'A2b', 'A2c']};
  const kernKeys = new Set(kern.map(x => x.key));
  for (const c of candidates) {
    // Das Angebot wird beim Start der Vertiefung festgeschrieben (prep.deepOffered, Patientenreview P1): Beantwortete Fragen geben
    // keinen Platz für weitere frei. Vorher (noch kein Angebot) gilt das Budget über die noch offenen Fragen. Bereits Beantwortetes
    // außerhalb des Angebots (z. B. im Formular) bleibt sichtbar, wird aber nicht erneut gefragt.
    const offered = Array.isArray(intake?.prep?.deepOffered) ? new Set(intake.prep.deepOffered) : null;
    const counted = c.standalone ? {...c.it, conditional: false} : c.it;
    if (offered) {
      if (offered.has(c.it.key)) { vertiefung.push(counted); used++; }
      else if (c.it.done) vertiefung.push(counted);
      else { notOffered.push(counted); continue; }
    } else if (c.it.done) vertiefung.push(counted);
    else if (used < DEEPEN_BUDGET) { vertiefung.push(counted); used++; } else { notOffered.push(counted); continue; }
    for (const id of FOLLOWERS[c.it.field] ?? []) if (applies(intake, rule(id), c.location) && !kernKeys.has(c.location ? locationKey(c.location.id, rule(id).field) : rule(id).key)) vertiefung.push({...item(intake, rule(id), c.location), tier: 'vertiefung', section: 'vertiefung', screen: undefined, ...(id === 'A2a' ? {conditional: true} : {})});
  }
  const items = [...kern, ...vertiefung];
  const kernOpen = kern.filter(x => !x.done && !x.optional);
  // Freiwillige Freitextfrage (R9) nicht als eigener Gesprächsschritt, sondern auf der Prüfseite (Patientenreview P7).
  let pending = depth === 'fertig' ? kern.filter(x => x.rule === 'R1b' && !x.done) : [...kern.filter(x => !x.done && !x.optional), ...(depth === 'vertiefung' ? vertiefung.filter(x => !x.done && !x.optional) : [])];
  // Weiche Stoppregel S6: die letzten beiden Vertiefungsantworten waren unsicher oder übersprungen.
  const answeredDeep = vertiefung.filter(x => x.done && x.tier === 'vertiefung' && !x.conditional);
  const tail = (intake?.prep?.deepAnswerOrder ?? []).map(k => answeredDeep.find(x => x.key === k)).filter(Boolean).slice(-SOFT_STOP_AFTER);
  const softStop = depth === 'vertiefung' && tail.length === SOFT_STOP_AFTER && tail.every(x => ANSWER_LIKE_UNSURE.includes(x.state));
  let stop = null;
  if (escalated) { stop = {rule: 'S4', reason: STOP_RULES.S4}; pending = []; }
  else if (depth === 'fertig') stop = {rule: 'S1', reason: STOP_RULES.S1};
  else if (depth === 'vertiefung' && !vertiefung.some(x => !x.done && !x.optional)) stop = notOffered.length ? {rule: 'S2', reason: STOP_RULES.S2} : {rule: 'S3', reason: STOP_RULES.S3};
  const counted = (depth === 'vertiefung' ? items : kern).filter(x => !x.optional);
  const total = counted.length;
  const done = counted.filter(x => x.done).length;
  const remainingSeconds = pending.reduce((sum, x) => sum + secondsOf(x.field), 0) + (escalated ? 0 : REVIEW_SECONDS);
  const deepSeconds = vertiefung.filter(x => !x.done && !x.optional).reduce((sum, x) => sum + secondsOf(x.field), 0);
  return {version: PREP_RULES_VERSION, depth, items, kern, vertiefung, notOffered, pending, next: pending[0] ?? null, kernComplete: !kernOpen.length,
    time: {remainingSeconds, remainingMinutes: Math.max(1, Math.round(remainingSeconds / 60)), deepMinutes: Math.max(1, Math.round(deepSeconds / 60))},
    budget: {max: DEEPEN_BUDGET, used}, stop, softStop: softStop ? {rule: 'S6', reason: STOP_RULES.S6} : null, progress: {done, total}, escalated,
    audience: audience(intake)};
}
// Geschätzte Sekunden der Kernerfassung (für Tests und Messung; Annahmen wie SECONDS_PER_QUESTION).
// Gesamtdauer der Kernerfassung einschließlich Willkommen und Prüfseite (wie die Browsermessung).
export const kernSecondsOf = plan => plan.kern.filter(x => !x.optional).reduce((sum, x) => sum + secondsOf(x.field), 0) + REVIEW_SECONDS + WELCOME_SECONDS;

// ---------------------------------------------------------------- Eskalation (Runde 8, O4)

// Texte der Eskalationsseite je Stufe und Praxisstatus. Kein Text verspricht einen Rückruf; jede Seite sagt „nicht laufend beobachtet“.
// openState: offen | schliesst_bald | geschlossen | unbekannt (practiceOpenState). phone: Rufnummer der Praxis oder null.
export const NOT_WATCHED = 'Diese Seite wird nicht laufend beobachtet.';
// R12 Prüfschleife 1 (RP1-3): ein Wortlaut für die Zweitaktion auf jeder Eskalationsseite (Buchung, „Beschwerden verändert“, Vorbereitung) –
// nie „trotzdem“ (klang, als sei schon etwas gesendet), immer mit dem Zusatz, dass Senden keinen Anruf ersetzt.
export const ESCALATION_SEND = 'Zusätzlich an die Praxis senden (ersetzt keinen Anruf)';
export const ESCALATION_UNDO = 'Ich habe mich vertippt – zurück zur Frage';
export const DEMO_PHONE_TEXT = 'Telefonnummer der Praxis: in dieser Demo nicht hinterlegt';
// Review M8-5: Bei Ziel „Notaufnahme“ (afterHours) nennt jeder Öffnungszustand die Notaufnahme; ohne anrufbare Praxis gibt es keinen Senden-Knopf
// als Hauptaktion, sondern einen Hinweisblock (destination). „schliesst_bald“ nennt die Schlusszeit (closesAt) statt „geschlossen“.
export function prepEscalation({level, afterHours = '112', openState = 'unbekannt', phone = null, appointmentToday = null, closesAt = null} = {}) {
  const phoneLine = phone ? {text: `Telefonnummer der Praxis: ${phone}`, href: `tel:${String(phone).replace(/[^+0-9]/g, '')}`} : {text: DEMO_PHONE_TEXT, href: null};
  if (level === 'sofort') {
    return {level, openState, title: 'Bitte warten Sie nicht auf Ihren Termin', origin: R8_ORIGIN,
      lines: [afterHours === 'notaufnahme' ? 'Bitte lassen Sie sich jetzt in eine Notaufnahme bringen oder rufen Sie 112.' : 'Bitte rufen Sie jetzt die 112 an oder lassen Sie sich sofort in die nächste Notaufnahme bringen. Fahren Sie nicht selbst.',
        'Warten Sie nicht auf die Praxis und nicht auf Ihren Termin.',
        `${NOT_WATCHED} Ihre Angaben sieht das Team erst, wenn es sie öffnet – das ersetzt keinen Notruf.`],
      phone: phoneLine, primary: {label: '112 anrufen', href: 'tel:112'}, destination: null, send: ESCALATION_SEND};
  }
  if (level !== 'heute') return null;
  const er = afterHours === 'notaufnahme';
  const ER_LINE = 'Lassen Sie das heute noch in der Notaufnahme eines Krankenhauses ansehen. Bei Lebensgefahr 112.';
  const destination = er ? {title: 'Notaufnahme', text: ER_LINE} : null;
  const callPractice = {label: 'Praxis anrufen', href: phoneLine.href, note: phone ? null : DEMO_PHONE_TEXT};
  // Patientenreview P8-3: Ohne hinterlegte Praxisnummer bleibt kein gesperrter Knopf als einzige Aktion; außer beim Ziel Notaufnahme
  // (Review M8-5: dort kein 116 117) wird der Bereitschaftsdienst zur anrufbaren Hauptaktion (fallback).
  const BD = {label: '116 117 anrufen', href: 'tel:116117'};
  let lines;
  let primary;
  let fallback = null;
  // Patientenreview P8-20: Die Überschrift sagt „heute ansehen lassen“; die erste Zeile ist gleich die Handlung, die Nummer steht nur am Knopf.
  if (openState === 'offen' || openState === 'schliesst_bald') {
    lines = [openState === 'schliesst_bald' && closesAt ? `Rufen Sie jetzt die Praxis an – sie schließt um ${closesAt} Uhr.${phone ? ` Telefon: ${phone}.` : ''}`
      : `Rufen Sie jetzt die Praxis an${closesAt ? ` (Sprechzeit bis ${closesAt} Uhr)` : ''}.${phone ? ` Telefon: ${phone}.` : ''}`,
      ...(appointmentToday ? [`Ihr Termin ist heute um ${appointmentToday} Uhr. Rufen Sie bitte trotzdem jetzt an, damit das Team Bescheid weiß.`] : []),
      // Ziel Notaufnahme steht im Hinweisblock (destination), nicht doppelt in den Zeilen.
      er ? 'Erreichen Sie die Praxis nicht oder ist sie geschlossen: Notaufnahme (siehe unten).' : 'Erreichen Sie niemanden: ärztlicher Bereitschaftsdienst 116 117.',
      ...(er ? [] : ['Wird es schlimmer, zum Beispiel mit Atemnot oder einer Lähmung: 112.']), NOT_WATCHED];
    primary = callPractice;
    fallback = phone || er ? null : BD;
  } else if (openState === 'geschlossen') {
    lines = [er ? 'Die Praxis ist gerade geschlossen.'
      : 'Die Praxis ist gerade geschlossen. Rufen Sie den ärztlichen Bereitschaftsdienst an: 116 117 (rund um die Uhr).', ...(er ? [] : ['Bei Lebensgefahr 112.']), NOT_WATCHED];
    primary = er ? null : BD;
  } else {
    lines = [er ? 'Während der Sprechzeiten: Rufen Sie die Praxis an. Erreichen Sie die Praxis nicht oder ist sie geschlossen: Notaufnahme (siehe unten).'
      : 'Während der Sprechzeiten: Rufen Sie die Praxis an. Sonst: ärztlicher Bereitschaftsdienst 116 117. Bei Lebensgefahr 112.', NOT_WATCHED];
    primary = er ? null : BD;
  }
  return {level, openState, title: 'Bitte heute noch ärztlich ansehen lassen', origin: R8_ORIGIN, lines, phone: phoneLine, primary, fallback, destination,
    send: ESCALATION_SEND};
}
// Praxisreview A8-5: Welche Empfehlung der Patient gesehen hat (Kurzform für Arztansicht und Teamaufgabe) und der Praxisstatus dazu.
export const OPEN_STATE_TEXT = Object.freeze({offen: 'Praxis geöffnet', schliesst_bald: 'Praxis schließt bald', geschlossen: 'Praxis geschlossen', unbekannt: 'Sprechzeiten unbekannt'});
export function escalationRouteText({level, afterHours = '112', openState = 'unbekannt'} = {}) {
  if (level === 'sofort') return afterHours === 'notaufnahme' ? 'jetzt Notaufnahme oder 112' : '112 anrufen bzw. sofort Notaufnahme';
  if (level !== 'heute') return null;
  const er = afterHours === 'notaufnahme';
  if (openState === 'offen' || openState === 'schliesst_bald') return er ? 'Praxis jetzt anrufen, sonst heute Notaufnahme' : 'Praxis jetzt anrufen, sonst 116 117';
  if (openState === 'geschlossen') return er ? 'heute Notaufnahme' : '116 117 anrufen';
  return er ? 'in den Sprechzeiten Praxis anrufen, sonst heute Notaufnahme' : 'in den Sprechzeiten Praxis anrufen, sonst 116 117';
}
// Review M8-9: Patientenzeile bei neu dickem und rot/warmem Gelenk ohne Unfall (Praxisfestlegung (Entwurf), ärztliche Freigabe ausstehend).
export const HOT_JOINT_TEXT = 'Ist ein Gelenk neu dick, rot und heiß geworden, lassen Sie das bitte heute ansehen: in den Sprechzeiten Praxis anrufen, sonst ärztlicher Bereitschaftsdienst 116 117. Bei Lebensgefahr 112.';
// ---------------------------------------------------------------- R10-Review F3-1 (Schleife 3): Patientenzeile „heute ansehen lassen“
// Jede Angabe, für die das Team „heute sichten“ bekommt (isTodayFlag), hat auf der Patientenseite eine eigene Zeile mit Handlung – der Patient
// verlässt sich nicht darauf, dass die Teamaufgabe heute erledigt wird (die Seite wird nicht laufend beobachtet). Wortlaute: Praxisfestlegung
// (Entwurf), KI-Festlegung R10, ärztliche Freigabe ausstehend; Patienten sehen dazu nur PATIENT_DEMO_NOTE.
const CALL_TODAY = 'in den Sprechzeiten Praxis anrufen, sonst ärztlicher Bereitschaftsdienst 116 117. Bei Lebensgefahr 112.';
export const TODAY_TEXTS = Object.freeze({
  gelenk: HOT_JOINT_TEXT,
  kind_gelenk: `Ist die Stelle bei Ihrem Kind dick, gerötet oder warm, lassen Sie das bitte heute ansehen: ${CALL_TODAY}`,
  zeh: `Ist der große Zeh plötzlich rot, heiß und dick geworden, lassen Sie das bitte heute ansehen: ${CALL_TODAY}`,
  bein: `Ist ein Bein neu dicker, gerötet oder warm geworden, lassen Sie das bitte heute ansehen: ${CALL_TODAY}`,
  // F3-1/F3-10: „ohne angegebenen Unfall“ (bei unklarem Unfall steht der Unfall nicht im Satz).
  // R11 (P11-1, R11_ORIGIN): Aussage statt Wenn-Satz (die Eltern haben es gerade angegeben); mit Zeitraum siehe kindTodayText.
  kind_bein: `Sie haben angegeben, dass Ihr Kind seit Kurzem hinkt oder das Bein nicht belasten will. Bitte lassen Sie das heute ansehen: ${CALL_TODAY}`,
  kind_arm: `Sie haben angegeben, dass Ihr Kind seit Kurzem einen Arm nicht benutzt oder ihn schont. Bitte lassen Sie das heute ansehen: ${CALL_TODAY}`,
  heute: reason => `Zu Ihrer Angabe „${reason}“ sollte heute eine Ärztin oder ein Arzt draufschauen: ${CALL_TODAY}`,
  unklar_warnzeichen: `Sie waren unsicher, ob heute ein Warnzeichen zutrifft. Bleiben Sie unsicher: ${CALL_TODAY}`,
  unklar_unfall: `Sie waren nicht sicher, wo oder wann Sie sich verletzt haben. War es in den letzten Tagen: ${CALL_TODAY}`,
  // RP2-12: Übersprungen ist nicht „nicht sicher“ – der Satz sagt, was fehlt.
  unklar_unfall_offen: `Sie haben nicht angegeben, welche Stelle verletzt ist oder wann es passiert ist. War es in den letzten Tagen: ${CALL_TODAY}`
});
// R11 (P11-1): Patientenzeile mit dem angegebenen Zeitraum („seit einigen Tagen“); kind: bein | arm. Dieselbe Bedingung wie PR15/PR16 (portal.mjs).
const SINCE_PHRASE = Object.freeze({heute_gestern: 'seit heute oder gestern', tage: 'seit einigen Tagen'});
export function kindTodayText(kind, since = null) {
  const when = SINCE_PHRASE[since] ?? 'seit Kurzem';
  return kind === 'arm' ? `Sie haben angegeben, dass Ihr Kind ${when} einen Arm nicht benutzt oder ihn schont. Bitte lassen Sie das heute ansehen: ${CALL_TODAY}`
    : `Sie haben angegeben, dass Ihr Kind ${when} hinkt oder das Bein nicht belasten will. Bitte lassen Sie das heute ansehen: ${CALL_TODAY}`;
}
const TODAY_REASONS = Object.freeze({'prep.neuroRecheck': 'Kribbeln, Taubheit oder Schwäche', 'concern.neckPattern': 'Hände ungeschickter oder Gang unsicherer', 'prep.legRecheck': 'Bein dicker oder warm'});
// R10-Review PR3-1: Für „wird besser“ zählen nur tragende Tätigkeiten (Bein: gehen, stehen, Treppe; Arm: greifen, tragen, anziehen).
// Sport, Knien oder Hocken gehen nach einer Verstauchung erwartbar nicht und machen den Hinweis nicht strenger (KI-Festlegung, ärztlich festzulegen).
export const LOAD_BEARING_ACTIVITIES = Object.freeze(['gehen', 'stehen', 'treppe', 'greifen', 'tragen', 'anziehen']);
export const loadBearingBlocked = activities => (activities ?? []).some(a => a?.status === 'nicht_moeglich' && LOAD_BEARING_ACTIVITIES.includes(a.activity));
const FRESH_SHORT = ['heute_gestern', 'tage'];
// Frisch verletzte Stellen (heute/gestern, letzte 7 Tage) – wie der Hinweis „zeitnah“ (PR6).
export const freshInjuredLocations = intake => (intake?.concern?.locations ?? []).filter(l => injuredLocationIds(intake).includes(l.id) && FRESH_SHORT.includes(locationValue(l, 'concern.injuryWhen')));
// Wird es an jeder frisch verletzten Stelle besser und geht keine tragende Tätigkeit „zurzeit nicht“?
export function injuryImprovingOf(intake) {
  const fresh = freshInjuredLocations(intake);
  return fresh.length > 0 && fresh.every(l => locationValue(l, 'concern.course') === 'besser' && !loadBearingBlocked(locationValue(l, 'concern.activities')));
}
// Ruhiger Hinweis nach frischer, besser werdender Verletzung (PR3-1): nicht nachts auf 116 117 lenken, sondern auf die nächste Sprechzeit.
export function zeitnahText(intake, {improving = injuryImprovingOf(intake), child = isChild(intake), arm = null} = {}) {
  const armish = arm ?? (freshInjuredLocations(intake).length > 0 && freshInjuredLocations(intake).every(l => ARM_REGIONS.includes(regionOfLocation(l))));
  const cannot = child ? (armish ? 'benutzt Ihr Kind den Arm nicht' : 'kann Ihr Kind nicht auftreten') : armish ? 'können Sie den Arm nicht benutzen' : 'können Sie nicht auftreten';
  if (improving) return `Es wird besser – gut. Bitte rufen Sie in der nächsten Sprechzeit in der Praxis an; vielleicht ist ein früherer Termin sinnvoll. Wird es schlechter oder ${cannot}: 116 117, im Notfall 112.`;
  return 'Nach einer frischen Verletzung: Bitte warten Sie nicht auf einen regulären Termin. Rufen Sie in den Sprechzeiten die Praxis an, sonst 116 117; können Sie nicht auftreten oder den Arm nicht benutzen: Notaufnahme.';
}
// Patientenzeilen zu allen „heute“-Anlässen eines Vorgangs (ohne Eskalation). Ergebnis [{code, text, today, draft, rules, locationIds}].
export function todaySteps(intake) {
  const flags = (intake?.flags ?? []).filter(isTodayFlag);
  const locs = intake?.concern?.locations ?? [];
  const fresh = new Set(freshInjuredLocations(intake).map(l => l.id));
  const out = [];
  const add = (code, text, f) => {
    let s = out.find(x => x.code === code && x.text === text);
    if (!s) out.push(s = {code, text, today: true, draft: true, rules: [], locationIds: []});
    if (f.rule && !s.rules.includes(f.rule)) s.rules.push(f.rule);
    if (f.locationId && !s.locationIds.includes(f.locationId)) s.locationIds.push(f.locationId);
  };
  for (const f of flags) {
    if (f.code === 'zeitnah') { add('zeitnah', zeitnahText(intake), f); continue; }
    if (f.code === 'unklar') {
      const skipped = intake?.prep?.skipped ?? [];
      const left = (f.source === 'concern.injuryLocations' && skipped.includes('C:concern.injuryLocations')) || (f.source === 'concern.injuryWhen' && skipped.some(k => /:concern\.injuryWhen$/.test(k)));
      add('unklar', ['concern.urgentSigns', 'prep.textWarningRecheck'].includes(f.source) ? TODAY_TEXTS.unklar_warnzeichen : left ? TODAY_TEXTS.unklar_unfall_offen : TODAY_TEXTS.unklar_unfall, f); continue;
    }
    if (f.source === 'concern.childFunction') {
      const since = locationValue(locs.find(x => x.id === f.locationId), 'concern.since');
      if (f.rule === 'PR16') add('kind_arm', kindTodayText('arm', since), f); else add('kind_bein', kindTodayText('bein', since), f);
      continue;
    }
    if (f.source === 'concern.observations') {
      const l = locs.find(x => x.id === f.locationId) ?? null;
      // Frisch verletzte Stelle: der Hinweis nach der Verletzung (zeitnah) gilt.
      if (l && fresh.has(l.id) && flags.some(x => x.code === 'zeitnah')) continue;
      const d = l?.details ?? {};
      const text = (d['concern.childFunction'] ?? []).includes('dick_rot_warm') ? TODAY_TEXTS.kind_gelenk : (d['concern.footPattern'] ?? []).includes('grosszehe_akut') ? TODAY_TEXTS.zeh
        : l && isLegSoftZone(l) ? TODAY_TEXTS.bein : TODAY_TEXTS.gelenk;
      add('gelenk', text, f);
      continue;
    }
    add('heute', TODAY_TEXTS.heute(TODAY_REASONS[f.source] ?? 'Ihre Beschwerden'), f);
  }
  return out;
}
// Abschlussseite nach einer Eskalation (Review M8-4): kein Schritt nennt ein niedrigeres Ziel als die Stufe.
export function escalationDoneStep(level, afterHours) {
  if (level === 'sofort') return 'Haben Sie noch nicht angerufen? Rufen Sie jetzt die 112. Diese Seite wird nicht laufend beobachtet.';
  if (afterHours === 'notaufnahme') return 'Bitte lassen Sie das heute noch in einer Notaufnahme ansehen. Bei Lebensgefahr 112. Diese Seite wird nicht laufend beobachtet.';
  // R12 Prüfschleife 1 (RP1-3): kein „wenn es schlimmer wird“ nach „heute noch ansehen lassen“ – der Schritt wiederholt die Empfehlung der Stufe.
  return 'Bitte lassen Sie das heute noch ärztlich ansehen: in den Sprechzeiten die Praxis, sonst ärztlicher Bereitschaftsdienst 116 117, bei Lebensgefahr 112. Diese Seite wird nicht laufend beobachtet; die Praxis sieht Ihre Meldung erst, wenn sie sie öffnet.';
}
// Hinweis bei „weiß ich nicht“ zur Warnzeichenfrage (P4), direkt unter der Frage; die Erfassung geht weiter.
export function unsureHint({openState = 'unbekannt', closesAt = null} = {}) {
  const until = ['offen', 'schliesst_bald'].includes(openState) && closesAt ? ` (bis ${closesAt} Uhr)` : '';
  // Patientenreview P8-18: bei geschlossener Praxis nicht „heute die Praxis anrufen“.
  if (openState === 'geschlossen') return 'Die Praxis ist gerade geschlossen. Wenn Sie unsicher sind: ärztlicher Bereitschaftsdienst 116 117, bei Lebensgefahr 112.';
  return `Wenn Sie unsicher sind, ob eines dieser Zeichen zutrifft: Rufen Sie bitte heute die Praxis an${until}. Außerhalb der Sprechzeiten: 116 117. Bei Lebensgefahr: 112.`;
}
// Stufe der Eskalation eines Vorgangs aus den Hinweisen (dringlich mit level); ohne Stufe (Freitext anderer Vorgangsarten): sofort.
export function escalationLevelOf(intake) {
  const flags = (intake?.flags ?? []).filter(f => f.code === 'dringlich');
  if (!flags.length) return null;
  const withLevel = flags.filter(f => f.level);
  if (!withLevel.length) return {level: 'sofort', afterHours: '112'};
  const sofort = withLevel.find(f => f.level === 'sofort');
  return sofort ? {level: 'sofort', afterHours: sofort.afterHours ?? '112'} : {level: 'heute', afterHours: withLevel[0].afterHours ?? '116117'};
}
export {urgentLevelOf};

// Abschnitt eines Plan-Eintrags in der Fortschrittsanzeige.
// Patientenreview P8-2: immer dieselben sechs Abschnitte (die Zahl wächst nie, auch wenn Stellen hinzukommen); die freiwillige Vertiefung
// zählt nicht als eigener Schritt.
export const PROGRESS_KEYS = Object.freeze(['vorab', 'stellen', 'sicherheit', 'stelle', 'alltag', 'pruefen']);
export function progressSections(plan) {
  return PROGRESS_KEYS.map(key => {
    const list = plan.items.filter(x => x.section === key);
    return {key, title: sectionTitle(key), short: SECTIONS.find(s => s.key === key).short, total: list.length, done: list.filter(x => x.done).length};
  });
}
// Optionen der wichtigsten Einschränkung: nur genannte Einschränkungen, dazu „etwas anderes“.
export function limitationOptions(intake) {
  return [...impairedActivities(intake).map(a => ({value: a.activity, label: ACTIVITIES.find(x => x.value === a.activity)?.label ?? a.activity})), {value: 'andere', label: 'Etwas anderes'}];
}
// Werte eines Plan-Eintrags (für Prüfen, Arzt und Tests).
export function valueOfKey(intake, key) {
  const p = parseKey(key);
  if (!p) return null;
  if (p.scope === 'location') return locationValue((intake?.concern?.locations ?? []).find(l => l.id === p.locationId), p.field);
  return fieldValue(intake, p.field);
}

// ---------------------------------------------------------------- Runde 12 (Paket V): Oberflächenlogik der Vorbereitung als reine Funktionen
// (im Browser von public-patient/prep.mjs benutzt, in test/r12-v-*.test.mjs geprüft). Keine fachlichen Festlegungen.

// Testmodus (docs/API.md „Z6“): Schalter GZJ_TEST_MODE=1 → settings.portal.testMode bzw. settings.testRun.active. Ohne Schalter false.
export const testModeOf = settings => settings?.portal?.testMode === true || settings?.testRun?.active === true;
export const TEST_NOTICE = 'Testumgebung – bitte erfundene Daten, keine echten Gesundheitsdaten.';
export const testNoticeOf = settings => (testModeOf(settings) ? settings?.testRun?.notice ?? TEST_NOTICE : null);
export const TEST_ACK_LABEL = 'Verstanden – ich gebe nur erfundene Angaben ein';
export const TEST_FREETEXT_HINT = 'Testumgebung: bitte nur erfundene Angaben, keine echten Gesundheitsdaten.';
// R12 Prüfschleife 1 (RP1-2, docs/API.md Nachtrag 8): Im Testmodus werden Notruf- und Rufnummern gezeigt, aber nicht als tel: verlinkt
// (settings.testRun.dialable === false). Fehlt die Angabe im Testmodus, gilt die sichere Seite: nicht wählbar. Ohne Testmodus wählbar.
export const dialableOf = settings => (testModeOf(settings) ? settings?.testRun?.dialable === true : true);
export const NO_DIAL_NOTE = 'Im Test nicht wählen';
// Kennung des laufenden Testlaufs (RT1-5): ändert sich bei resetTestRun und bei jedem Neustart. Offene Fenster vergleichen sie.
export const runKeyOf = settings => (testModeOf(settings) ? settings?.testRun?.runKey ?? (settings?.testRun?.run !== undefined && settings?.testRun?.run !== null ? `run-${settings.testRun.run}` : null) : null);
export const runChanged = (known, current) => Boolean(known && current && known !== current);
// Sitzung abgelaufen (RT1-7): der passende Rückweg je Art der Anmeldung. 'testkonto' und 'demo' melden mit einem Tipp wieder an,
// 'gast' mit Buchungscode und Geburtsdatum auf derselben Seite, 'konto' über die Anmeldung der Patientenseite; ohne Wissen beides.
export function reloginWay(session, patient = null) {
  const kind = session?.kind ?? null;
  if (kind === 'persona' && session?.persona) return {way: 'testkonto', testAccount: session.persona};
  if (kind === 'demo' && (session?.ownerId ?? session?.patientId)) return {way: 'demo', patientId: session.ownerId ?? session.patientId};
  if (kind === 'guest' || kind === 'gast' || patient?.guest === true) return {way: 'gast'};
  if (kind === 'account' || kind === 'konto') return {way: 'konto'};
  return {way: 'offen'};
}
// Angaben aus der Buchung (RP1-10, docs/API.md Nachtrag 7): was die Vorbereitung nicht noch einmal fragt.
// warn: 'bestaetigen' – am selben Tag „kein Warnzeichen“ gesagt: bestätigen statt Liste; unfall: Zeile „Bei der Buchung gesagt: …“ statt der Frage.
// R12 Prüfschleife 2 (RD2-2, RP2-2): Herkunftssatz für übernommene Angaben auf „Willkommen“. Je Feld steht, woher es stammt: Angaben aus der
// Buchung bzw. Terminanfrage heißen nie „frühere Vorbereitung“; die Schreibhand wird nur genannt, wenn sie wirklich übernommen wurde.
// reusedFrom: {fields: [...], source?: 'buchung' | 'anfrage' | 'vorbereitung', sources?: {feld: quelle}} – ohne Quellenangabe gilt die Vorgabe je Feld.
const REUSED_DEFAULT_SOURCE = Object.freeze({'concern.locations': 'anfrage', 'concern.injuryAny': 'buchung', 'concern.urgentSigns': 'buchung', 'identity.handedness': 'vorbereitung', 'concern.handedness': 'vorbereitung'});
const REUSED_SOURCES = Object.freeze({buchung: 'Aus Ihrer Buchung übernommen', anfrage: 'Aus Ihrer Terminanfrage übernommen', vorbereitung: 'Aus Ihrer früheren Vorbereitung übernommen'});
const reusedSourceOf = (reusedFrom, field) => {
  const given = (reusedFrom?.items ?? []).find(x => x.field === field)?.source ?? (Array.isArray(reusedFrom?.sources) ? null : reusedFrom?.sources?.[field]) ?? reusedFrom?.source ?? null;
  const word = /buch/i.test(given ?? '') ? 'buchung' : /anfrage|anliegen/i.test(given ?? '') ? 'anfrage' : /vorbereit/i.test(given ?? '') ? 'vorbereitung' : null;
  const fallback = REUSED_DEFAULT_SOURCE[field] ?? 'buchung';
  // Eine Angabe aus der Buchung wird auch dann nicht zur „früheren Vorbereitung“, wenn die Quelle nur allgemein genannt ist.
  return word === 'vorbereitung' && fallback !== 'vorbereitung' && !(reusedFrom?.items ?? []).some(x => x.field === field) ? fallback : word ?? fallback;
};
export function reusedText(reusedFrom, {child = false, carry = null} = {}) {
  const fields = [...new Set(reusedFrom?.fields ?? [])];
  if (!fields.length) return null;
  const parts = [];
  for (const field of fields) {
    const source = reusedSourceOf(reusedFrom, field);
    if (field === 'concern.locations') parts.push({source, text: 'Die Stelle, die Sie dort markiert haben, ist schon eingetragen. Bitte bestätigen oder ändern Sie sie.'});
    else if (field === 'concern.injuryAny') parts.push({source, text: `${carry?.unfall?.label ? `${carry.unfall.label[0].toUpperCase()}${carry.unfall.label.slice(1)}` : 'Ihre Angabe zu einem Unfall'}. Sie können das in der Frage ändern.`});
    else if (/handedness$/.test(field)) parts.push({source, text: `${child ? 'Die Schreibhand Ihres Kindes' : 'Ihre Schreibhand'} ist schon eingetragen. Bitte prüfen Sie sie am Ende.`});
  }
  if (!parts.length) return null;
  const sources = [...new Set(parts.map(x => x.source))];
  if (sources.length === 1) return {title: REUSED_SOURCES[sources[0]], text: parts.map(x => x.text).join(' '), sources};
  return {title: 'Schon eingetragen', text: parts.map(x => `${REUSED_SOURCES[x.source]}: ${x.text}`).join(' '), sources};
}
// RD2-4: Warnzeichen in der Reihenfolge der Praxisregeln (dieselbe wie in der Buchung); unbekannte Zeichen bleiben am Ende in ihrer Folge.
export function orderSigns(options, rules) {
  const order = (rules?.urgentSigns?.options ?? []).map(o => o.value);
  const pos = value => { const i = order.indexOf(value); return i < 0 ? order.length : i; };
  return (options ?? []).map((o, i) => ({o, i})).sort((a, b) => pos(a.o.value) - pos(b.o.value) || a.i - b.i).map(x => x.o);
}
export function bookingCarry(fromBooking) {
  const f = fromBooking ?? null;
  if (!f) return {warn: null, unfall: null, testAck: false};
  const inj = f.injury && ['ja', 'nein'].includes(f.injury.injuryAny) ? {value: f.injury.injuryAny, label: f.injury.label ?? (f.injury.injuryAny === 'nein' ? 'kein Unfall' : 'Unfall oder Verletzung')} : null;
  return {warn: f.sameDay === true && f.urgentSigns?.none === true ? 'bestaetigen' : null, unfall: inj, testAck: f.testAck === true};
}
// Fortschrittszeile wie auf der Patientenseite (RD1-9): „Schritt 4 von 6 · Ihre Beschwerden“; die Restzeit folgt als zweiter Teil.
export const progressText = (index, total, name = null) => `Schritt ${index + 1} von ${total}${name ? ` · ${name}` : ''}`;
// Leerlaufsperre der Oberfläche (T12-16): im Testmodus 30 Minuten (settings.testRun.idleLockMinutes), sonst 10.
export const idleLockMinutesOf = settings => (testModeOf(settings) ? Math.min(240, Math.max(1, Number(settings?.testRun?.idleLockMinutes) || 30)) : 10);

// Routen der Seite /patient/vorbereitung. „#/termin/<id>“ ist der eine Einstieg aus Buchung und „Mein Termin“ (Z2); „#/start/<Kürzel>“ der
// Szenario-Einstieg der bisherigen Demo-Personen A–D (ohne Testmodus).
const PREP_VIEWS = Object.freeze(['willkommen', 'hinweis', 'frage', 'formular', 'mehr', 'pruefen', 'fertig', 'pause', 'dringend']);
export function parsePrepRoute(hash) {
  // Sprungziel „Zum Inhalt“ (#main) ist keine Route (RT1-2, WCAG 2.4.1): die Ansicht bleibt, wie sie ist.
  if (String(hash ?? '') === '#main') return {name: 'skip'};
  const h = String(hash ?? '').replace(/^#\/?/, '');
  if (!h) return {name: 'start', key: null};
  const start = /^start\/([A-D])$/.exec(h);
  if (start) return {name: 'start', key: start[1]};
  const appt = /^termin\/([A-Za-z0-9_-]{1,80})$/.exec(h);
  if (appt) return {name: 'termin', appointmentId: appt[1]};
  if (PREP_VIEWS.includes(h)) return {name: h};
  return {name: 'unknown'};
}
export const isPrepRoute = hash => parsePrepRoute(hash).name !== 'unknown';

// Seitentitel je Schritt (WCAG 2.4.2, T12-10): beginnt mit der Überschrift des Bildschirms.
export const PREP_SITE = 'Gelenkzentrum Jena';
export function prepPageTitle({heading = null, detail = null, step = null, total = null} = {}) {
  const clean = t => String(t ?? '').replace(/\s+/g, ' ').trim();
  const head = clean(heading);
  const more = clean(detail);
  const parts = [head || 'Termin vorbereiten'];
  // Die Frage unterscheidet Bildschirme desselben Abschnitts (gekürzt, damit der Titel lesbar bleibt).
  if (more && more !== head) parts.push(more.length > 70 ? more.slice(0, 69).trimEnd() + '…' : more);
  if (Number.isInteger(step) && Number.isInteger(total) && step >= 1 && step <= total) parts.push(`Schritt ${step} von ${total}`);
  if (head && head !== 'Termin vorbereiten') parts.push('Termin vorbereiten');
  // Wie auf /patient ohne Zusatz am Ende; das Kennzeichen der Testversion steht sichtbar im Seitenkopf.
  parts.push(PREP_SITE);
  return parts.join(' – ');
}

// Speichern je Auswahl (T12-6): Antworten, die erst mit „Weiter“ gespeichert werden, weil ihr Speichern den Ablauf sofort ändert
// (Warnzeichen und Rückfragen lösen die Eskalation aus; der Sicherheitsblock wird als Ganzes beantwortet).
export const SAVE_ON_NEXT_FIELDS = Object.freeze(['concern.urgentSigns', 'prep.textWarningRecheck', 'prep.neuroRecheck', 'prep.legRecheck']);
export const savesOnNext = item => Boolean(item) && (SAVE_ON_NEXT_FIELDS.includes(item.field) || item.screen === 'sicherheit');
// Ehrliche Speicherzeile (T12-6, T12-11): sagt nie „gespeichert“, wenn es nicht stimmt. tone: 'busy' | 'ok' | 'error' | 'idle'.
export function saveStatus({saving = false, failed = false, offline = false, savedAt = null, dirty = false, onNext = false, submitted = false} = {}) {
  if (saving || (dirty && !onNext && !failed && !offline)) return {tone: 'busy', text: 'Wird gespeichert …'};
  if (failed) return {tone: 'error', text: offline ? 'Keine Verbindung. Noch nicht gespeichert – Ihre Auswahl bleibt auf dieser Seite.' : 'Noch nicht gespeichert. Bitte erneut versuchen – Ihre Auswahl bleibt auf dieser Seite.'};
  if (offline) return {tone: 'error', text: 'Keine Verbindung. Wir speichern, sobald sie wieder da ist.'};
  if (dirty || (onNext && !savedAt)) return {tone: 'idle', text: onNext ? 'Diese Antwort wird mit „Weiter“ gespeichert.' : 'Noch nicht gespeichert.'};
  if (savedAt) return {tone: 'ok', text: `Gespeichert um ${savedAt}`};
  return {tone: 'idle', text: submitted ? 'Änderungen werden als Entwurf gespeichert und erst mit dem Bestätigen an die Praxis gesendet.'
    : 'Antworten werden als Entwurf gespeichert. Die Praxis sieht sie erst nach dem Senden.'};
}

// Gelenklinie (Fortschritt, docs/R12-DESIGN-RICHTUNG.md 3.3): sechs Punkte, Zustand je Punkt.
export function jointSteps(sections, index, {complete = false} = {}) {
  return (sections ?? []).map((s, i) => ({key: s.key, short: s.short, title: s.title, state: complete || i < index ? 'done' : i === index ? 'now' : 'open'}));
}

// Browser-Zurück (T12-7): Verlauf der Fragen als Stapel. Ziel ist der Schlüssel im Verlaufseintrag des Browsers.
// Liegt er im Stapel, ist es ein Schritt zurück (alles danach entfällt); sonst ein Schritt vor (die aktuelle Frage kommt auf den Stapel).
export function historyMove(stack, current, target) {
  const list = [...(stack ?? [])];
  if (!target || target === current) return {stack: list, current: current ?? null, direction: 'same'};
  const at = list.lastIndexOf(target);
  if (at >= 0) return {stack: list.slice(0, at), current: target, direction: 'back'};
  if (current) list.push(current);
  return {stack: list, current: target, direction: 'forward'};
}

// Termin, den die Vorbereitung öffnet: der ausdrücklich genannte (Link „#/termin/<id>“), sonst der der Demo-Person, sonst der nächste ab morgen.
export function prepTarget(appointments, {appointmentId = null, preferredId = null, today = ''} = {}) {
  const upcoming = (appointments ?? []).filter(a => a.status === 'booked' && a.date > today).sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`));
  if (appointmentId) return upcoming.find(a => a.id === appointmentId) ?? null;
  return upcoming.find(a => a.id === preferredId) ?? upcoming[0] ?? null;
}
// Warum ein genannter Termin nicht vorbereitet werden kann: 'fremd' (gehört nicht zur Anmeldung), 'vorbei' (heute oder früher), 'abgesagt'.
export function prepTargetProblem(appointments, appointmentId, today = '') {
  const a = (appointments ?? []).find(x => x.id === appointmentId);
  if (!a) return 'fremd';
  if (a.status !== 'booked') return 'abgesagt';
  if (!(a.date > today)) return 'vorbei';
  return null;
}

// Terminkarte: Wochentag, Datum, Uhrzeit in einem Format („Dienstag“, „8. Dezember“, „9:00 Uhr“); nutzt die Texte des Servers, wenn vorhanden.
const WEEKDAYS = Object.freeze(['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag']);
const MONTHS = Object.freeze(['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']);
export function appointmentCardText(a) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(a?.date ?? ''));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12));
  const tm = /^(\d{1,2}):(\d{2})/.exec(String(a?.start ?? ''));
  const minutes = (() => { const e = /^(\d{1,2}):(\d{2})/.exec(String(a?.end ?? '')); return tm && e ? (Number(e[1]) * 60 + Number(e[2])) - (Number(tm[1]) * 60 + Number(tm[2])) : null; })();
  const weekday = a?.weekdayLabel ?? WEEKDAYS[d.getUTCDay()];
  const day = `${Number(m[3])}. ${MONTHS[Number(m[2]) - 1]}`;
  const time = a?.timeLabel ?? (tm ? `${Number(tm[1])}:${tm[2]} Uhr` : '');
  return {weekday, day, year: m[1], time, duration: Number.isFinite(minutes) && minutes > 0 ? `etwa ${minutes} Minuten` : null,
    long: `${weekday}, ${day} · ${time}`.replace(/ · $/, ''), short: `${weekday.slice(0, 2)}, ${Number(m[3])}. ${MONTHS[Number(m[2]) - 1].slice(0, 3)}${MONTHS[Number(m[2]) - 1].length > 4 ? '.' : ''} · ${time}`.replace(/ · $/, ''),
    address: a?.address ?? null};
}

// Anrede (docs/R12-DESIGN-RICHTUNG.md 3.6): kein Vorname allein. Ohne sicheres Geschlecht „Guten Tag, Vorname Nachname“.
export function greeting(name) {
  const n = String(name ?? '').replace(/\s+/g, ' ').trim();
  return n ? `Guten Tag, ${n}.` : 'Guten Tag.';
}

// Entwicklertexte, die im Testmodus nicht im Lesetext stehen dürfen (T12-12).
export const DEV_TEXT_PATTERN = /Demo-Text|fachlich zu prüfen|im Prototyp|\(Demo-Hinweis\)|Demo-Person|Demo-Anmeldung|Demo-Wortlaut|KI-Festlegung|undefined|\bNaN\b/;
