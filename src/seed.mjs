// Ausschließlich erfundene Demonstrationsdaten. Keine echten Personen, keine Diagnosen,
// keine Behandlungsempfehlungen. Diese Datei ist die kanonische Quelle für alles, was im
// Claude-Modus an den externen Dienst übermittelt werden darf (siehe src/ai.mjs).

import {DICTATION_PROVIDERS} from './dictation.mjs';
import {DEMO_PHONE_RULES} from './phone-rules.mjs';
import {closedDaysBetween, closedReason, DEMO_SCHEDULING} from './scheduling.mjs';
import {DEMO_FOLLOWUP_TEMPLATES} from './followup.mjs';
import {DEMO_PORTAL_RULES, demoHoursFromCalendar} from './portal-rules.mjs';
import {draftLetter, ICD_CATALOG, ICD_VERSION} from './clinical.mjs';
import {checkBilling, findBillingCode} from './billing.mjs';
import {buildPrepIntakes, DEMO_DAY_CASES, PREP_APPOINTMENTS, PREP_DEMO_FLOWS, PREP_PATIENTS} from './prep-seed.mjs';
import * as AN from './anamnesis.mjs';
import {applyR13Seed} from './seed-r13.mjs';

const billingTitle = code => findBillingCode('EBM', code)?.title ?? null;

export const SEED_VERSION = 20;
// Runde 12, Prüfschleife 1: Stand der Seed-Inhalte innerhalb von v19 (geschlossene Tage im Praxiskalender, Termin von TEST-E, dialable).
// Gespeicherte Stände ohne diese Angabe werden wie eine ältere Version neu aufgebaut (src/store.mjs).
// R13 Schleife 1 (S2): Revision 2 – Lückentext-Bausteine, frühere Demo-Verordnung (RA1-2), phoneNotes.
export const SEED_REVISION = 3;
export const DEMO_DATE = '2026-11-09';
export const MISSING_TEXT = 'Nicht angegeben.';
// Praxistage als UTC-Wochentage (0 = Sonntag): Montag bis Freitag.
export const WORKING_WEEKDAYS = Object.freeze([1, 2, 3, 4, 5]);
// Zulässige Zeitwünsche einer Terminanfrage; reine Organisationsangabe ohne klinische Bedeutung.
export const PREFERRED_TIMES = Object.freeze(['Vormittags', 'Nachmittags', 'Flexibel']);
// Navigierbarer Kalenderzeitraum um den Demotag: Wochen zurück und voraus, jeweils ganze Wochen.
const CALENDAR_WEEKS_BACK = 4;
const CALENDAR_WEEKS_AHEAD = 12;
const DAY_MS = 24 * 60 * 60 * 1000;

// Kalendertag JJJJ-MM-TT ausschließlich über UTC prüfen, damit lokale Zeitzonen oder Sommerzeit
// nie einen Tag verschieben. Unmögliche Daten (30. Februar) ergeben null.
export function parseIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return {iso: value, weekday: date.getUTCDay(), time: date.getTime()};
}

export function addDays(iso, days) {
  const parsed = parseIsoDate(iso);
  if (!parsed || !Number.isInteger(days)) throw new RangeError(`Ungültiges Datum: ${iso}`);
  return new Date(parsed.time + days * DAY_MS).toISOString().slice(0, 10);
}

// Montag der Woche, in der das Datum liegt (Sonntag zählt zur ablaufenden Woche).
export function weekStart(iso) {
  const parsed = parseIsoDate(iso);
  if (!parsed) throw new RangeError(`Ungültiges Datum: ${iso}`);
  return addDays(iso, -((parsed.weekday + 6) % 7));
}

// Erster und letzter buchbarer Tag (Montag bis Freitag) rund um den Demotag, beide einschließlich.
export function calendarRange(demoDate = DEMO_DATE) {
  const monday = weekStart(demoDate);
  return {from: addDays(monday, -7 * CALENDAR_WEEKS_BACK), to: addDays(monday, 7 * CALENDAR_WEEKS_AHEAD + 4)};
}

export const SECTION_DEFS = Object.freeze([
  Object.freeze({key: 'reported', title: 'Berichtete Angaben'}),
  Object.freeze({key: 'observed', title: 'Dokumentierte Beobachtungen'}),
  Object.freeze({key: 'assessment', title: 'Ärztliche Einschätzung'}),
  Object.freeze({key: 'plan', title: 'Vereinbarungen'})
]);
export const SECTION_KEYS = Object.freeze(SECTION_DEFS.map(section => section.key));

const pad = value => String(value).padStart(2, '0');

export function toMinutes(value) {
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) throw new RangeError(`Ungültige Uhrzeit: ${value}`);
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}

export function toClock(total) {
  if (!Number.isInteger(total) || total < 0 || total >= 24 * 60) throw new RangeError(`Ungültige Minutenzahl: ${total}`);
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

// Rechnet über Minuten seit Mitternacht, damit 09:30 + 30 Minuten 10:00 ergibt (nie 09:60).
export const addMinutes = (start, duration) => toClock(toMinutes(start) + duration);

// Regelbasierter Entwurf ohne Modellaufruf: Quellen werden unverändert je Abschnitt übernommen.
// Mit `appointmentId` nur die Quellen dieses Kontakts (Seed v7: Quellen früherer Kontakte tragen appointmentId).
export function simulationSections(patient, appointmentId) {
  const own = appointmentId ? patient.sources.filter(source => source.appointmentId === appointmentId) : [];
  const pool = own.length ? own : patient.sources.filter(source => !source.appointmentId);
  return SECTION_DEFS.map(({key, title}) => {
    const sources = pool.filter(source => source.section === key);
    return {key, title, text: sources.map(source => source.text).join('\n') || MISSING_TEXT, sourceIds: sources.map(source => source.id)};
  });
}

// Strukturierte Felder der Fälle (Seed v4). Versicherung ist eine synthetische Annahme und steuert
// nur, welcher Katalog (EBM oder GOÄ) im Prototyp angeboten wird.
export const INSURANCES = Object.freeze(['GKV', 'PKV']);
export const LATERALITIES = Object.freeze(['rechts', 'links', 'beidseits', 'mittig', 'nicht dokumentiert']);
export const FINDING_STATUSES = Object.freeze(['gesichert', 'verdacht', 'ausgeschlossen', 'anamnestisch']);
// 'verneint': die Quelle hält ausdrücklich fest, dass die Leistung nicht erbracht wurde.
export const SERVICE_STATUSES = Object.freeze(['geplant', 'besprochen', 'erbracht', 'verneint']);
// Szenarien der geführten Praxis-Demo (Schlüssel A–K; Schritte definiert public/demo-scenarios.mjs).
export const DEMO_SCENARIOS = Object.freeze([
  Object.freeze({key: 'A', title: 'Anfrage bis Nachsorge: Termin, Vorbereitung, Behandlung, Freigabe, Aufgaben'}),
  Object.freeze({key: 'B', title: 'Verspätung oder Absage: Konflikt lösen und neu planen'}),
  Object.freeze({key: 'C', title: 'Fehlende oder widersprüchliche Angaben: Rückfrage und Korrektur'}),
  Object.freeze({key: 'D', title: 'Nachträgliche Dokumentationsänderung: neue Version, erneute Prüfung, Aufgaben'}),
  Object.freeze({key: 'E', title: 'Behandlung mit eintreffenden Notizen, Diagnose- und Abrechnungsvorschlägen, Arztbrief'}),
  Object.freeze({key: 'F', title: 'Abrechnungsassistent: mehrere belegte Leistungen, Katalogsuche, Prüffragen, Konflikt, Korrektur, KI-Ausfall'}),
  Object.freeze({key: 'G', title: 'Diktat bis Übergabe: Diktat, Prüfung, Diagnosen und Leistungen, Arztbrief, Übergabe'}),
  Object.freeze({key: 'H', title: 'Telefonassistenz: Buchung, Eskalation, Terminänderung mit Identitätsprüfung'}),
  Object.freeze({key: 'I', title: 'Akte und Folgetermin: Bestandspatientin, Vorbefund, Behandlung, Folgetermin direkt und delegiert, Absage'}),
  Object.freeze({key: 'J', title: 'Postoperative Nachsorge: Vorgabe, Vorbereitung, Termin, Nachsorgedokumentation'}),
  Object.freeze({key: 'K', title: 'Patientenportal: Anliegen bis Vorbereitung'}),
  // Runde 13.11.: Körperkarte und Alltag → Arzt-Vorbereitung → Anmeldung per Karte (Testadapter) → Verordnungsentwurf → Druckvorschau.
  Object.freeze({key: 'L', title: 'Vom Beschwerdebild bis zur Ausgabe: Körperkarte, Vorbereitung, Karte, Verordnung, Druck'})
]);
export const DEMO_SCENARIO_KEYS = Object.freeze(DEMO_SCENARIOS.map(scenario => scenario.key));

export const APPOINTMENT_TYPES = Object.freeze([
  {id: 'initial', label: 'Erstvorstellung', duration: 45},
  {id: 'followup', label: 'Verlaufskontrolle', duration: 30},
  {id: 'findings', label: 'Befundgespräch', duration: 30},
  {id: 'video', label: 'Videosprechstunde', duration: 15},
  // Vorbereitungs-Checklisten je Terminart sind Demo-Annahmen (ärztlich festzulegen); keine medizinische Vorgabe.
  {id: 'eswt', label: 'ESWT (Serie)', duration: 30, prep: ['Kostenklärung / Vereinbarung über Selbstzahlerleistung liegt vor', 'Einwilligung liegt vor', 'Blutverdünner erfragt', 'Infektzeichen oder Fieber erfragt', 'Schwangerschaft erfragt'], prepDemo: true},
  {id: 'injection', label: 'Injektionstherapie · Folgetermin', duration: 30, prep: ['Einwilligung liegt vor', 'Blutverdünner erfragt', 'Infektzeichen oder Fieber erfragt', 'Allergien erfragt', 'Bei Kortison: Diabetes erfragt', 'Bei Selbstzahlerleistung: Kostenklärung liegt vor'], prepDemo: true},
  {id: 'postop', label: 'Postoperative Kontrolle', duration: 30, prep: ['OP-Bericht oder Entlassbrief liegt vor', 'Wundkontrolle und Fadenzug laut Entlassbrief', 'Thromboseprophylaxe und Belastungsvorgabe laut Entlassbrief'], prepDemo: true}
].map(type => Object.freeze(type)));

const CASES = [
  {
    name: 'Anna Berg', age: 34, gender: 'weiblich', region: 'Knie', laterality: 'rechts', visit: 'Verlaufskontrolle',
    reported: 'Erfundene Person berichtet: Beschwerden am rechten Knie seit etwa drei Wochen, vor allem beim Treppensteigen abwärts. Spaziergänge seien nach eigener Angabe kürzer geworden. Ein Sturz oder Unfall wird ausdrücklich verneint. Das linke Knie wird als beschwerdefrei beschrieben.',
    history: 'Synthetische Vorgeschichte: Vor etwa zwei Jahren ein erfundener Termin wegen des rechten Knies; Unterlagen dazu liegen im Beispiel nicht vor. Operationen werden verneint. Angaben zu Medikamenten fehlen.',
    observed: 'Demo-Gesprächsnotiz: Die erfundene Person kommt ohne Gehhilfe ins Sprechzimmer. Untersuchungsbefunde und Messwerte sind im synthetischen Fall nicht dokumentiert.',
    assessment: 'Ärztliche Demo-Notiz (erfunden): Der Verlauf wird als „subjektiv leicht gebessert“ festgehalten. Eine Diagnose oder abschließende Beurteilung ist nicht dokumentiert.',
    plan: 'Erfundene Vereinbarung: Die fehlenden Angaben zu Medikamenten werden beim nächsten Kontakt ergänzt. Ein weiterer Termin ist noch nicht festgelegt.',
    facts: ['Beschwerden am rechten Knie seit etwa drei Wochen (Eigenangabe)', 'Sturz oder Unfall verneint', 'Kommt ohne Gehhilfe'],
    missing: ['Angaben zu Medikamenten', 'Unterlagen des früheren erfundenen Termins', 'Untersuchungsbefunde und Messwerte']
  },
  {
    name: 'Jonas Falk', age: 47, gender: 'männlich', region: 'Schulter', laterality: 'links', visit: 'Erstvorstellung',
    reported: 'Erfundene Person berichtet: Beschwerden an der linken Schulter seit ungefähr zwei Wochen beim Anheben des Arms über Kopfhöhe. Ein auslösendes Ereignis wird nicht angegeben. Nächtliche Beschwerden werden verneint. Die rechte Schulter wird nicht erwähnt.',
    history: 'Synthetische Vorgeschichte: Laut eigener Angabe überwiegend sitzende Bürotätigkeit. Frühere Beschwerden an der linken Schulter werden verneint. Ob Vorbefunde existieren, ist nicht dokumentiert.',
    observed: 'Demo-Gesprächsnotiz: Die erfundene Person zeigt im Gespräch mit der rechten Hand auf die Außenseite der linken Schulter. Ärztliche Untersuchungsbeobachtungen sind in diesem synthetischen Beispiel noch nicht dokumentiert.',
    assessment: 'Eine ärztliche Einschätzung ist in den vorliegenden synthetischen Quellen noch nicht angegeben.',
    plan: 'Erfundene Vereinbarung: Die erfundene Person und der Arzt vereinbaren, einen Folgetermin organisatorisch abzustimmen. Inhaltliche Festlegungen sind nicht dokumentiert.',
    facts: ['Beschwerden an der linken Schulter seit ungefähr zwei Wochen (Eigenangabe)', 'Nächtliche Beschwerden verneint', 'Kein auslösendes Ereignis angegeben'],
    missing: ['Ärztliche Untersuchungsbeobachtungen', 'Ärztliche Einschätzung', 'Vorbefunde']
  },
  {
    name: 'Clara Winter', age: 58, gender: 'weiblich', region: 'Hüfte', laterality: 'rechts', visit: 'Befundgespräch',
    reported: 'Erfundene Person möchte einen mitgebrachten Befund zur rechten Hüfte besprechen. Die Beschwerdedauer ist nicht dokumentiert. Sie gibt an, unsicher zu sein, ob die Beschwerden beim Gehen oder eher beim Aufstehen stärker sind.',
    history: 'Synthetische Vorgeschichte: Laut eigener Angabe keine frühere Vorstellung wegen der Hüfte. Ein Sturz wird verneint. Angaben zu Vorerkrankungen fehlen im Beispiel.',
    observed: 'Demo-Gesprächsnotiz: Ein mitgebrachter synthetischer Befund liegt als Papierausdruck vor. Sein medizinischer Inhalt ist im Beispiel bewusst nicht hinterlegt. Untersuchungsbefunde sind nicht dokumentiert.',
    assessment: 'Ärztliche Demo-Notiz (erfunden): Der mitgebrachte Befund wurde zur Kenntnis genommen. Eine Bewertung des Befunds ist nicht dokumentiert.',
    plan: 'Erfundene Vereinbarung: Die Beschwerdedauer soll beim nächsten Kontakt nachgetragen werden.',
    facts: ['Mitgebrachter Befund zur rechten Hüfte liegt als Ausdruck vor', 'Sturz verneint', 'Unsicher, ob Beschwerden beim Gehen oder beim Aufstehen stärker sind'],
    missing: ['Beschwerdedauer', 'Inhalt und Bewertung des Befunds', 'Vorerkrankungen']
  },
  {
    name: 'Paul Linden', age: 29, gender: 'männlich', region: 'Sprunggelenk', laterality: 'links', visit: 'Nachkontrolle',
    reported: 'Erfundene Person berichtet bei der Nachkontrolle zum linken Sprunggelenk: Längere Gehstrecken werden als anstrengend beschrieben, kurze Wege als unproblematisch. Ein erneutes Umknicken wird verneint.',
    history: 'Synthetische Vorgeschichte: Erfundenes Umknickereignis beim Hallensport vor etwa sechs Wochen, linke Seite. Das genaue Datum ist nicht dokumentiert. Das rechte Sprunggelenk sei nie betroffen gewesen.',
    observed: 'Demo-Gesprächsnotiz: Die erfundene Person trägt beim Eintreffen feste Halbschuhe und nutzt keine Gehhilfe. Befunde einer körperlichen Untersuchung sind nicht dokumentiert.',
    assessment: 'Eine ärztliche Einschätzung zum Verlauf ist in den synthetischen Quellen nicht angegeben.',
    plan: 'Weitere Vereinbarungen sind in diesem synthetischen Fall nicht dokumentiert.',
    facts: ['Erfundenes Umknickereignis links vor etwa sechs Wochen', 'Erneutes Umknicken verneint', 'Nutzt keine Gehhilfe'],
    missing: ['Genaues Ereignisdatum', 'Untersuchungsbefunde', 'Ärztliche Einschätzung zum Verlauf', 'Vereinbarungen']
  },
  {
    name: 'Mara Stein', age: 52, gender: 'weiblich', region: 'Ferse', laterality: 'rechts', visit: 'ESWT-Folgetermin',
    reported: 'Erfundene Person kommt zum zweiten von drei erfundenen ESWT-Serienterminen an der rechten Ferse. Sie berichtet, die Beschwerden beim ersten Auftreten am Morgen seien „vielleicht etwas weniger“; sicher sei sie nicht. Die linke Ferse wird als unauffällig beschrieben.',
    history: 'Synthetische Vorgeschichte: Der erste erfundene Serientermin fand laut Kalender vor einer Woche statt. Angaben zum Verlauf vor Serienbeginn fehlen. Unverträglichkeiten werden nicht angegeben.',
    observed: 'Demo-Gesprächsnotiz: Die unterschriebene synthetische Einwilligung liegt in den Demo-Unterlagen vor. Geräteeinstellungen und Behandlungsparameter sind im Beispiel bewusst nicht hinterlegt.',
    assessment: 'Ärztliche Demo-Notiz (erfunden): Die Serie wurde in einem früheren erfundenen Termin ärztlich festgelegt. Indikation und Begründung sind im Beispiel nicht hinterlegt; eine Verlaufsbeurteilung ist nicht dokumentiert.',
    plan: 'Erfundene Vereinbarung: Der dritte Serientermin wird organisatorisch im Kalender abgestimmt. Medizinische Festlegungen sind nicht dokumentiert.',
    facts: ['Zweiter von drei erfundenen ESWT-Serienterminen, rechte Ferse', 'Serie wurde früher ärztlich festgelegt', 'Synthetische Einwilligung liegt vor'],
    missing: ['Indikation und Begründung', 'Geräteeinstellungen und Behandlungsparameter', 'Verlauf vor Serienbeginn']
  },
  {
    name: 'Leon Sommer', age: 41, gender: 'männlich', region: 'Handgelenk', laterality: 'rechts', visit: 'Erstvorstellung',
    reported: 'Erfundene Person berichtet über Beschwerden am rechten Handgelenk bei längerer Schreibarbeit an der Tastatur, Beginn vor etwa zehn Tagen. Kribbeln oder Taubheitsgefühl werden verneint.',
    history: 'Synthetische Vorgeschichte: Ein Unfall ist nicht erinnerlich. Vor Jahren gab es einen erfundenen Termin wegen der linken Hand; Einzelheiten dazu sind nicht dokumentiert.',
    observed: 'In diesem synthetischen Beispiel sind noch keine ärztlichen Untersuchungsbeobachtungen dokumentiert; der Termin hat noch nicht stattgefunden.',
    assessment: 'Für diesen synthetischen Fall liegt noch keine ärztliche Einschätzung vor.',
    plan: 'Vereinbarungen sind vor dem erfundenen Ersttermin noch nicht dokumentiert.',
    facts: ['Beschwerden am rechten Handgelenk seit etwa zehn Tagen (Eigenangabe)', 'Kribbeln und Taubheitsgefühl verneint', 'Kein Unfall erinnerlich'],
    missing: ['Untersuchungsbeobachtungen (Termin steht aus)', 'Ärztliche Einschätzung', 'Einzelheiten zum früheren Termin wegen der linken Hand']
  },
  {
    name: 'Nina Bach', age: 63, gender: 'weiblich', region: 'Knie', laterality: 'links', visit: 'Injektionstherapie-Folgetermin',
    reported: 'Erfundene Person ist für einen organisatorischen Folgetermin einer bereits ärztlich festgelegten Injektionstherapie am linken Knie eingetragen. Aktuelle Angaben zum Befinden liegen vor dem Termin nicht vor.',
    history: 'Synthetische Vorgeschichte: Ein erster erfundener Termin der Serie ist im Kalender vermerkt; das Datum ist nicht dokumentiert. Allergien werden laut Aufnahmebogen verneint. Ob blutverdünnende Medikamente eingenommen werden, ist nicht dokumentiert.',
    observed: 'Demo-Notiz der Schwester: Die synthetische Einwilligung ist noch nicht in den Demo-Unterlagen abgelegt. Präparat und Dosierung sind im Beispiel bewusst nicht hinterlegt.',
    assessment: 'Ärztliche Demo-Notiz (erfunden): Die Therapie wurde in einem früheren erfundenen Termin ärztlich festgelegt. Begründung und Verlaufsbeurteilung sind nicht dokumentiert.',
    plan: 'Erfundene Vereinbarung: Vor dem Termin wird geprüft, ob die Demo-Unterlagen vollständig sind. Weitere Vereinbarungen sind nicht dokumentiert.',
    facts: ['Organisatorischer Folgetermin einer Injektionstherapie, linkes Knie', 'Therapie wurde früher ärztlich festgelegt', 'Allergien laut Aufnahmebogen verneint'],
    missing: ['Synthetische Einwilligung noch nicht abgelegt', 'Präparat und Dosierung', 'Angabe zu blutverdünnenden Medikamenten', 'Aktuelles Befinden']
  },
  {
    name: 'Emil Wolf', age: 70, gender: 'männlich', region: 'Lendenwirbelsäule', laterality: 'mittig', visit: 'Befundgespräch',
    reported: 'Erfundene Person bringt einen Befund zur Lendenwirbelsäule zur Besprechung mit. Sie beschreibt Beschwerden „im unteren Rücken, eher mittig“; eine Ausstrahlung in die Beine wird verneint. Angaben zur Belastbarkeit im Alltag fehlen.',
    history: 'Synthetische Vorgeschichte: Die Beschwerden bestehen nach eigener Angabe „seit mehreren Monaten“; ein genauer Beginn ist nicht dokumentiert. Frühere Operationen an der Wirbelsäule werden verneint.',
    observed: 'Der mitgebrachte synthetische Befund ist noch nicht gesichtet; der erfundene Termin steht noch aus. Untersuchungsbeobachtungen sind nicht dokumentiert.',
    assessment: 'Eine ärztliche Einschätzung ist vor dem erfundenen Befundgespräch nicht angegeben.',
    plan: 'Erfundene Vereinbarung laut Anmeldung: Der Befund wird zum Termin im Original mitgebracht.',
    facts: ['Mitgebrachter Befund zur Lendenwirbelsäule', 'Beschwerden „eher mittig“, Ausstrahlung in die Beine verneint', 'Operationen an der Wirbelsäule verneint'],
    missing: ['Genauer Beschwerdebeginn', 'Belastbarkeit im Alltag', 'Sichtung des Befunds (Termin steht aus)']
  },
  {
    name: 'Lena Graf', age: 26, gender: 'weiblich', region: 'Knie', laterality: 'beidseits', visit: 'Terminanfrage',
    reported: 'Erfundene Person wünscht eine Erstvorstellung wegen Beschwerden an beiden Knien (beidseits), rechts nach eigener Angabe stärker als links. Terminpräferenz vormittags; der Wochentag ist noch offen.',
    history: 'Synthetische Vorgeschichte: Laut Anfrage regelmäßiges Laufen als Freizeitsport. Seit wann die Beschwerden bestehen, ist nicht angegeben. Ein Unfall wird nicht erwähnt.',
    observed: 'Es liegt ausschließlich die synthetische Terminanfrage vor. Beobachtungen aus einem Gespräch oder einer Untersuchung sind nicht dokumentiert.',
    assessment: 'Eine ärztliche Einschätzung liegt für diese synthetische Anfrage nicht vor.',
    plan: 'Offen laut synthetischer Anfrage: Der bevorzugte Wochentag wird beim Rückruf erfragt.',
    facts: ['Beschwerden an beiden Knien, rechts nach Eigenangabe stärker als links', 'Terminpräferenz vormittags'],
    missing: ['Bevorzugter Wochentag', 'Beschwerdedauer', 'Beobachtungen und ärztliche Einschätzung']
  },
  {
    name: 'Theo Blum', age: 55, gender: 'männlich', region: 'Hüfte', laterality: 'links', visit: 'Videosprechstunde',
    reported: 'Erfundene Person bittet um eine Videosprechstunde am Nachmittag, um Fragen zu einem früheren erfundenen Termin wegen der linken Hüfte zu besprechen. Neue Beschwerden werden nicht angegeben.',
    history: 'Synthetische Vorgeschichte: Der frühere erfundene Termin liegt etwa drei Monate zurück. Ein Bericht dazu ist im Beispiel nicht hinterlegt. Die rechte Hüfte wird in der Anfrage nicht erwähnt.',
    observed: 'Für die synthetische Videoanfrage sind keine Beobachtungen dokumentiert. Ob die technischen Voraussetzungen für Video geprüft wurden, ist nicht vermerkt.',
    assessment: 'In den synthetischen Quellen zu dieser Videoanfrage ist keine ärztliche Einschätzung enthalten.',
    plan: 'Erfundene Vereinbarung: Die Praxis meldet sich zur Terminabstimmung. Ein Termin ist noch nicht bestätigt.',
    facts: ['Wunsch nach Videosprechstunde am Nachmittag', 'Früherer erfundener Termin wegen der linken Hüfte vor etwa drei Monaten', 'Keine neuen Beschwerden angegeben'],
    missing: ['Bericht zum früheren Termin', 'Prüfung der technischen Voraussetzungen', 'Bestätigter Termin']
  },
  {
    name: 'Ida Stern', age: 44, gender: 'weiblich', region: 'Ellenbogen', laterality: 'rechts', visit: 'Warteliste',
    reported: 'Erfundene Person bittet um Aufnahme auf die Warteliste für einen früheren Folgetermin einer bereits ärztlich festgelegten ESWT am rechten Ellenbogen. Sie kann kurzfristig vormittags kommen.',
    history: 'Synthetische Vorgeschichte: Laut Anfrage handwerkliche Tätigkeit mit der rechten Hand. Wie viele erfundene Serientermine bereits stattgefunden haben, ist nicht dokumentiert. Beschwerden am linken Ellenbogen werden verneint.',
    observed: 'Zur synthetischen Wartelistenanfrage sind keine Beobachtungen dokumentiert.',
    assessment: 'Ärztliche Demo-Notiz (erfunden): Die Serie wurde in einem früheren erfundenen Termin ärztlich festgelegt. Weitere Einschätzungen sind nicht hinterlegt.',
    plan: 'Erfundene Vereinbarung: Bei einem frei werdenden Termin erfolgt eine telefonische Benachrichtigung. Eine Zusage besteht nicht.',
    facts: ['Wartelistenwunsch für ESWT-Folgetermin, rechter Ellenbogen', 'Serie wurde früher ärztlich festgelegt', 'Kurzfristig vormittags verfügbar'],
    missing: ['Anzahl bisheriger Serientermine', 'Terminzusage']
  },
  {
    name: 'Felix Wald', age: 38, gender: 'männlich', region: 'Halswirbelsäule', laterality: 'nicht dokumentiert', visit: 'Verlaufsgespräch',
    reported: 'Erfundene Person wünscht ein Verlaufsgespräch wegen Nackenbeschwerden mit gelegentlichem Ziehen in einen Arm. Welche Seite betroffen ist, geht aus der synthetischen Anfrage nicht hervor. Sie kann nachmittags kommen.',
    history: 'Synthetische Vorgeschichte: Ein erfundener Vortermin ist erwähnt; sein Datum und Inhalt sind nicht dokumentiert. Schwindel wird in der Anfrage weder angegeben noch verneint.',
    observed: 'Beobachtungen sind für diese synthetische Anfrage nicht dokumentiert.',
    assessment: 'Eine ärztliche Einschätzung zum Verlauf ist in dieser erfundenen Anfrage nicht angegeben.',
    plan: 'Offen laut synthetischer Anfrage: Die betroffene Seite wird bei der Terminvereinbarung erfragt.',
    facts: ['Nackenbeschwerden mit gelegentlichem Ziehen in einen Arm (Eigenangabe)', 'Nachmittags verfügbar'],
    missing: ['Betroffene Seite', 'Datum und Inhalt des Vortermins', 'Angabe zu Schwindel (weder angegeben noch verneint)']
  },
  // Seed v4: sechs weitere erfundene Fälle. Ärztliche Einschätzungen sind hier ausdrücklich als
  // erfundene ärztliche Aussagen formuliert, damit der Diagnose-Ablauf demonstrierbar ist.
  {
    name: 'Moritz Kranz', age: 45, gender: 'männlich', region: 'Schulter', laterality: 'rechts', visit: 'Verlaufskontrolle',
    insurance: 'PKV',
    reported: 'Erfundene Person kommt zur Verlaufskontrolle wegen Beschwerden an der rechten Schulter beim Arbeiten über Kopf. Seit dem Vortermin seien die Beschwerden nach eigener Angabe „etwas weniger“. Die linke Schulter wird als beschwerdefrei beschrieben.',
    history: 'Synthetische Vorgeschichte: Erfundener Ersttermin vor etwa sechs Wochen wegen der rechten Schulter. Ein Unfall wird verneint. Angaben zur Physiotherapie fehlen im Beispiel.',
    observed: 'Ärztliche Demo-Notiz (erfunden): Im erfundenen Verlaufstermin fanden statt: eine Beratung zur weiteren Behandlung, nach ärztlicher Angabe eingehend, die Dauer ist nicht dokumentiert; die Untersuchung der Stütz- und Bewegungsorgane; eine Sonographie der rechten Schulter; eine intraartikuläre Injektion in die rechte Schulter. Eine Röntgenaufnahme wurde nicht angefertigt. Einzelbefunde sind im Beispiel bewusst nicht hinterlegt.',
    assessment: 'Ärztliche Demo-Notiz (erfunden): Impingement-Syndrom der rechten Schulter, gesichert seit dem erfundenen Ersttermin. Eine Läsion der Rotatorenmanschette rechts wurde ärztlich ausgeschlossen.',
    plan: 'Erfundene Vereinbarung: Ein weiterer Verlaufstermin wird organisatorisch abgestimmt. Ein ausführlicher schriftlicher Befundbericht an die mitbehandelnde erfundene Praxis wurde besprochen; ob er erstellt wurde, ist nicht dokumentiert.',
    facts: ['Verlaufskontrolle rechte Schulter', 'Beschwerden laut Eigenangabe „etwas weniger“', 'Unfall verneint'],
    missing: ['Angaben zur Physiotherapie', 'Einzelbefunde der Untersuchung'],
    findings: [
      {text: 'Impingement-Syndrom der rechten Schulter', status: 'gesichert', side: 'rechts', icd: 'M75.4', from: 3},
      {text: 'Läsion der Rotatorenmanschette rechts', status: 'ausgeschlossen', side: 'rechts', icd: 'M75.1', from: 3}
    ],
    services: [
      {label: 'Beratung zur weiteren Behandlung', status: 'erbracht', from: 2, kind: 'beratung', ebm: [], goae: ['1']},
      {label: 'Eingehende Beratung (Dauer nicht dokumentiert)', status: 'erbracht', from: 2, kind: 'beratung-eingehend', ebm: [], goae: ['3'], details: {}},
      {label: 'Untersuchung der Stütz- und Bewegungsorgane', status: 'erbracht', from: 2, kind: 'untersuchung-bewegungsorgane', ebm: [], goae: ['7']},
      {label: 'Sonographie der rechten Schulter', status: 'erbracht', from: 2, kind: 'sonographie-gelenk', ebm: [], goae: ['410'], details: {region: 'Schulter', side: 'rechts', organs: 1}},
      {label: 'Intraartikuläre Injektion, rechte Schulter', status: 'erbracht', from: 2, kind: 'injektion-intraartikulaer', ebm: [], goae: ['255'], details: {region: 'Schulter', side: 'rechts'}},
      {label: 'Röntgenaufnahme (nicht angefertigt)', status: 'verneint', from: 2, kind: 'roentgen-gelenk', ebm: [], goae: []},
      {label: 'Ausführlicher schriftlicher Befundbericht (besprochen)', status: 'besprochen', from: 4, kind: 'befundbericht', ebm: [], goae: ['75']}
    ]
  },
  {
    name: 'Rita Kern', age: 66, gender: 'weiblich', region: 'Knie', laterality: 'rechts', visit: 'Folgetermin Gonarthrose',
    reported: 'Erfundene Person berichtet: Belastungsabhängige Beschwerden am rechten Knie, vor allem nach längeren Spaziergängen. Sie möchte die im erfundenen Vortermin angesprochene Injektionsserie mit Hyaluronsäure noch einmal besprechen. Das linke Knie wird als beschwerdefrei beschrieben.',
    history: 'Synthetische Vorgeschichte: Ein erfundener Vortermin wegen des rechten Knies liegt etwa zwei Monate zurück. Operationen am Knie werden verneint. Angaben zur aktuellen Medikation fehlen.',
    observed: 'Demo-Notiz der Schwester: Ein Bericht des erfundenen Vortermins liegt in den Demo-Unterlagen vor. Untersuchungsbefunde des kommenden Termins sind noch nicht dokumentiert.',
    assessment: 'Ärztliche Demo-Notiz (erfunden) aus dem Vortermin: Gonarthrose rechts, gesichert. Eine Serie von Hyaluronsäure-Injektionen wurde als Selbstzahlerleistung besprochen; eine Entscheidung ist nicht dokumentiert.',
    plan: 'Erfundene Vereinbarung: Im Folgetermin wird die besprochene Injektionsserie erneut aufgegriffen. Kosten und Ablauf werden organisatorisch erläutert.',
    facts: ['Beschwerden am rechten Knie nach längeren Spaziergängen (Eigenangabe)', 'Hyaluronsäure-Serie wurde besprochen, nicht entschieden', 'Operationen am Knie verneint'],
    missing: ['Aktuelle Medikation', 'Untersuchungsbefunde des Folgetermins'],
    findings: [
      {text: 'Gonarthrose rechts', status: 'gesichert', side: 'rechts', icd: 'M17.9', from: 3}
    ],
    services: [
      {label: 'Grundpauschale (persönlicher Arzt-Patienten-Kontakt)', status: 'geplant', from: 4, ebm: ['18212'], goae: []},
      {label: 'Hyaluronsäure-Injektionsserie (Selbstzahlerleistung, erfunden)', status: 'besprochen', from: 3, ebm: [], goae: []}
    ]
  },
  {
    name: 'Bernd Ufer', age: 51, gender: 'männlich', region: 'Lendenwirbelsäule', laterality: 'mittig', visit: 'Zweitmeinung',
    reported: 'Erfundene Person bittet um eine Zweitmeinung zu Beschwerden im unteren Rücken. Ein MRT-Befund aus einer anderen erfundenen Praxis werde mitgebracht; sein Inhalt ist im Beispiel nicht hinterlegt. Eine Ausstrahlung in die Beine wird verneint.',
    history: 'Synthetische Vorgeschichte: Die Beschwerden bestehen laut Anfrage seit etwa vier Monaten. Ob bereits eine Behandlung stattfand, ist nicht dokumentiert. Operationen an der Wirbelsäule werden auch in dieser erfundenen Anfrage verneint.',
    observed: 'Es liegt nur die synthetische Zweitmeinungsanfrage vor. Der MRT-Befund wurde noch nicht gesichtet; Untersuchungsbeobachtungen sind nicht dokumentiert.',
    assessment: 'Für diese erfundene Zweitmeinungsanfrage liegt noch keine ärztliche Einschätzung vor.',
    plan: 'Offen laut synthetischer Anfrage: Eine Kopie des MRT-Befunds und die Überweisung werden vor der Terminvergabe angefordert.',
    facts: ['Zweitmeinung zu Beschwerden im unteren Rücken gewünscht', 'MRT-Befund wird mitgebracht, Inhalt nicht hinterlegt', 'Ausstrahlung in die Beine verneint'],
    missing: ['Kopie des MRT-Befunds', 'Überweisung', 'Bisherige Behandlung'],
    findings: [],
    services: []
  },
  {
    name: 'Ole Brink', age: 23, gender: 'männlich', region: 'Sprunggelenk', laterality: 'rechts', visit: 'Nachkontrolle',
    reported: 'Erfundene Person kommt zur Nachkontrolle nach einem erfundenen Umknicken am rechten Sprunggelenk vor etwa drei Wochen. Gehen im Alltag sei wieder möglich, beim Laufen bestehe noch Unsicherheit. Das linke Sprunggelenk wird als unauffällig beschrieben.',
    history: 'Synthetische Vorgeschichte: Erstversorgung im erfundenen Ersttermin dieser Praxis. Frühere Verletzungen am rechten Sprunggelenk werden verneint. Angaben zu Sportpausen fehlen.',
    observed: 'Demo-Notiz der Schwester: Eine Sprunggelenkorthese wird laut Aufnahme mitgebracht. Untersuchungsbefunde des Nachkontrolltermins sind noch nicht dokumentiert.',
    assessment: 'Ärztliche Demo-Notiz (erfunden) aus dem Ersttermin: Verstauchung des rechten oberen Sprunggelenks, gesichert. Eine Bandruptur rechts wurde ärztlich ausgeschlossen.',
    plan: 'Erfundene Vereinbarung: Die Nachkontrolle findet wie geplant statt. Weitere Festlegungen sind nicht dokumentiert.',
    facts: ['Erfundenes Umknicken rechts vor etwa drei Wochen', 'Gehen im Alltag wieder möglich (Eigenangabe)', 'Frühere Verletzungen rechts verneint'],
    missing: ['Angaben zu Sportpausen', 'Untersuchungsbefunde der Nachkontrolle'],
    findings: [
      {text: 'Verstauchung des rechten oberen Sprunggelenks', status: 'gesichert', side: 'rechts', icd: 'S93.40', from: 3},
      {text: 'Bandruptur rechts', status: 'ausgeschlossen', side: 'rechts', icd: null, from: 3}
    ],
    services: [
      {label: 'Grundpauschale (persönlicher Arzt-Patienten-Kontakt)', status: 'geplant', from: 4, ebm: ['18211'], goae: []}
    ]
  },
  {
    name: 'Pia Sander', age: 36, gender: 'weiblich', region: 'Handgelenk', laterality: 'links', visit: 'Videosprechstunde',
    reported: 'Erfundene Person wünscht eine Videosprechstunde wegen Beschwerden am linken Handgelenk an der Daumenseite, vor allem beim Greifen. Kribbeln in den Fingern wird verneint. Das rechte Handgelenk wird nicht erwähnt.',
    history: 'Synthetische Vorgeschichte: Erfundener Ersttermin vor etwa zwei Wochen wegen des linken Handgelenks. Ein Sturz wird verneint. Ob eine Schiene genutzt wird, ist nicht dokumentiert.',
    observed: 'Für die synthetische Videoanfrage sind keine Untersuchungsbeobachtungen dokumentiert. Die technische Erreichbarkeit wurde laut Demo-Notiz der Anmeldung bestätigt.',
    assessment: 'Ärztliche Demo-Notiz (erfunden) aus dem Ersttermin: Verdachtsdiagnose Tendovaginitis stenosans de Quervain links, nicht gesichert. Ein Karpaltunnelsyndrom links wurde ärztlich ausgeschlossen.',
    plan: 'Erfundene Vereinbarung: Die Videosprechstunde wurde aus der synthetischen Anfrage gebucht. Medizinische Festlegungen sind nicht dokumentiert.',
    facts: ['Videosprechstunde wegen linkem Handgelenk gebucht', 'Kribbeln in den Fingern verneint', 'Sturz verneint'],
    missing: ['Nutzung einer Schiene', 'Untersuchungsbeobachtungen'],
    findings: [
      {text: 'Tendovaginitis stenosans de Quervain links', status: 'verdacht', side: 'links', icd: 'M65.4', from: 3},
      {text: 'Karpaltunnelsyndrom links', status: 'ausgeschlossen', side: 'links', icd: 'G56.0', from: 3}
    ],
    services: [
      {label: 'Grundpauschale (Videosprechstunde)', status: 'geplant', from: 4, ebm: ['18211'], goae: []}
    ]
  },
  {
    name: 'Hanne Vogt', age: 68, gender: 'weiblich', region: 'Hüfte', laterality: 'rechts', visit: 'Beratung vor möglicher Operation',
    insurance: 'PKV',
    reported: 'Erfundene Person bittet um ein Beratungsgespräch zu einer möglichen Operation an der rechten Hüfte. Sie beschreibt Beschwerden beim Anziehen von Schuhen und Strümpfen. Die linke Hüfte wird als beschwerdefrei beschrieben.',
    history: 'Synthetische Vorgeschichte: Mehrere erfundene Vortermine wegen der rechten Hüfte im vergangenen Jahr. Allergien werden laut erfundenem Aufnahmebogen verneint. Angaben zu Vorerkrankungen sind unvollständig.',
    observed: 'Zur synthetischen Wartelistenanfrage sind keine Untersuchungsbeobachtungen dokumentiert. Ein erfundener Bericht der Vortermine liegt in den Demo-Unterlagen vor.',
    assessment: 'Ärztliche Demo-Notiz (erfunden) aus einem Vortermin: Koxarthrose rechts, gesichert. Eine Operation wurde bisher nur angesprochen; ein Entschluss ist nicht dokumentiert.',
    plan: 'Erfundene Vereinbarung: Die erfundene Person steht auf der Warteliste für ein ausführliches Beratungsgespräch. Eine Terminzusage besteht nicht.',
    facts: ['Beratungswunsch zu möglicher Operation an der rechten Hüfte', 'Linke Hüfte beschwerdefrei (Eigenangabe)', 'Allergien laut Aufnahmebogen verneint'],
    missing: ['Vollständige Vorerkrankungen', 'Terminzusage'],
    findings: [
      {text: 'Koxarthrose rechts', status: 'gesichert', side: 'rechts', icd: 'M16.9', from: 3}
    ],
    services: [
      {label: 'Ausführliche Beratung vor einer möglichen Operation', status: 'geplant', from: 4, kind: 'beratung-eingehend', ebm: [], goae: ['3']}
    ]
  },
  // Seed v5: ein GKV-Fall mit mehreren ausdrücklich erbrachten Leistungen am Demotag (EBM-Vorschläge).
  {
    name: 'Sven Holm', age: 39, gender: 'männlich', region: 'Handgelenk', laterality: 'rechts', visit: 'Erstvorstellung nach Sturz',
    reported: 'Erfundene Person stellt sich nach einem erfundenen Sturz auf das rechte Handgelenk vor zwei Tagen erstmals vor. Schwellung und Schmerz beim Abstützen werden angegeben; Taubheit der Finger wird verneint. Das linke Handgelenk wird als beschwerdefrei beschrieben.',
    history: 'Synthetische Vorgeschichte: Frühere Verletzungen am rechten Handgelenk werden verneint. Eine Blutverdünnung wird laut Angabe nicht eingenommen. Angaben zum Impfstatus fehlen im Beispiel.',
    observed: 'Ärztliche Demo-Notiz (erfunden): Im erfundenen Ersttermin wurden durchgeführt: eine Sonographie des rechten Handgelenks und die Anlage eines stützenden Verbands am rechten Handgelenk. Eine Röntgenaufnahme des rechten Handgelenks wurde besprochen und ist noch nicht angefertigt. Messwerte sind im Beispiel bewusst nicht hinterlegt.',
    assessment: 'Ärztliche Demo-Notiz (erfunden): Verdachtsdiagnose Distorsion des rechten Handgelenks, nicht gesichert. Ein knöcherner Befund wurde ärztlich noch nicht beurteilt; die Röntgenaufnahme steht aus.',
    plan: 'Erfundene Vereinbarung: Die Röntgenaufnahme des rechten Handgelenks im Haus wird organisatorisch geplant. Eine kurze Arbeitsunfähigkeitsbescheinigung wurde ausgestellt. Ein Kontrolltermin wird nach dem Röntgen abgestimmt.',
    facts: ['Erfundener Sturz auf das rechte Handgelenk vor zwei Tagen', 'Taubheit der Finger verneint', 'Blutverdünnung verneint'],
    missing: ['Impfstatus', 'Röntgenbefund (Aufnahme steht aus; Reihenfolge Sonographie vor Röntgen ist eine Demo-Annahme, fachlich nicht validiert)', 'Druckschmerz in der Tabatière und Stauchungsschmerz (weder angegeben noch verneint)'],
    findings: [
      {text: 'Distorsion des rechten Handgelenks', status: 'verdacht', side: 'rechts', icd: null, from: 3}
    ],
    services: [
      {label: 'Persönlicher Arzt-Patienten-Kontakt', status: 'erbracht', from: 3, kind: 'arzt-patienten-kontakt', ebm: ['18211'], goae: ['1']},
      {label: 'Sonographie des rechten Handgelenks', status: 'erbracht', from: 2, kind: 'sonographie-gelenk', ebm: [], goae: ['410'], details: {region: 'Handgelenk', side: 'rechts', organs: 1}},
      {label: 'Anlage eines stützenden Verbands, rechtes Handgelenk', status: 'erbracht', from: 2, kind: 'verband', ebm: [], goae: [], details: {region: 'Handgelenk', side: 'rechts'}},
      {label: 'Röntgenaufnahme des rechten Handgelenks (besprochen, steht aus)', status: 'besprochen', from: 2, kind: 'roentgen-gelenk', ebm: [], goae: [], details: {region: 'Handgelenk', side: 'rechts'}},
      {label: 'Kurze Arbeitsunfähigkeitsbescheinigung', status: 'erbracht', from: 4, kind: 'bescheinigung-kurz', ebm: [], goae: ['70']}
    ]
  },
  // Seed v7: erfundene Bestandspatientin mit zwei früheren Behandlungskontakten. Quellen früherer Kontakte
  // tragen `appointmentId` (extraSources, Nummern ab 6); Quellen ohne appointmentId gehören zum aktuellen Kontakt.
  {
    name: 'Marta Kühn', age: 52, gender: 'weiblich', region: 'Schulter', laterality: 'rechts', visit: 'Bestandspatientin mit früheren Kontakten',
    reported: 'Erfundene Person berichtet zur heutigen Verlaufskontrolle: Die Beschwerden an der rechten Schulter beim Anheben des Arms über Kopf seien seit dem Befundgespräch etwas geringer. Nächtliche Beschwerden werden verneint. Die linke Schulter wird als beschwerdefrei beschrieben.',
    history: 'Synthetische Vorgeschichte: Zwei erfundene frühere Kontakte in dieser Praxis wegen der rechten Schulter (Erstvorstellung und Befundgespräch); deren freigegebene Unterlagen liegen im Demostand vor. Ein Unfall ist nicht erinnerlich. Angaben zu Medikamenten fehlen.',
    observed: 'Demo-Gesprächsnotiz (erfunden) zum heutigen Kontakt: Untersuchungsbefunde und Messwerte sind für den heutigen Kontakt noch nicht dokumentiert.',
    assessment: 'Ärztliche Demo-Notiz (erfunden) zum heutigen Kontakt: Eine Einschätzung zum heutigen Kontakt ist noch nicht dokumentiert. Die Diagnosen der früheren Kontakte stehen in deren freigegebenen Dokumenten.',
    plan: 'Erfundene Vereinbarung zum heutigen Kontakt: Ob und wann ein weiterer Termin folgt, entscheidet die Ärztin heute. Festlegungen sind noch nicht dokumentiert.',
    facts: ['Beschwerden an der rechten Schulter seit dem Befundgespräch etwas geringer (Eigenangabe)', 'Nächtliche Beschwerden verneint', 'Unfall nicht erinnerlich'],
    missing: ['Angaben zu Medikamenten', 'Untersuchungsbefunde des heutigen Kontakts'],
    birthDate: '1974-03-21',
    extraSources: [
      {number: 6, title: 'Synthetische Nachsorgevereinbarung „Wiedervorstellung“ (ärztlich freigegeben, erfunden)', type: 'physician', section: 'plan', at: '2026-10-28T10:25',
        text: 'Erfundene, ärztlich freigegebene Nachsorgevereinbarung aus dem Befundgespräch vom 28.10.2026: Wiedervorstellung zur Verlaufskontrolle am 09.11.2026 ist gebucht. Über einen weiteren Termin danach entscheidet die Ärztin beim heutigen Kontakt.'},
      {number: 7, title: 'Synthetische Patientenangaben (Erstvorstellung)', type: 'intake', section: 'reported', at: '2026-10-14T08:40', appointmentId: 'appt-14',
        text: 'Erfundene Person berichtet bei der Erstvorstellung: Schmerzen an der rechten Schulter seit etwa sechs Wochen, vor allem beim Anheben des Arms über Kopf. Ein Sturz oder Unfall wird verneint. Die linke Schulter wird als beschwerdefrei beschrieben.'},
      {number: 8, title: 'Ärztliche Demo-Notiz (Erstvorstellung, Beobachtung)', type: 'physician', section: 'observed', at: '2026-10-14T09:30', appointmentId: 'appt-14',
        text: 'Ärztliche Demo-Notiz (erfunden) zur Erstvorstellung: Eine Sonographie der rechten Schulter wurde durchgeführt. Messwerte sind im Beispiel bewusst nicht hinterlegt.'},
      {number: 9, title: 'Ärztlich vorgegebene Demo-Notiz (Erstvorstellung)', type: 'physician', section: 'assessment', at: '2026-10-14T09:35', appointmentId: 'appt-14',
        text: 'Ärztliche Demo-Notiz (erfunden) zur Erstvorstellung: Verdachtsdiagnose Impingement-Syndrom der rechten Schulter, nicht gesichert. Ein externes MRT der rechten Schulter wurde besprochen.'},
      {number: 10, title: 'Synthetische Vereinbarung (Erstvorstellung)', type: 'note', section: 'plan', at: '2026-10-14T09:40', appointmentId: 'appt-14',
        text: 'Erfundene Vereinbarung aus der Erstvorstellung: Befundgespräch nach Vorliegen des externen MRT-Befunds.'},
      {number: 11, title: 'Synthetische Patientenangaben (Befundgespräch)', type: 'intake', section: 'reported', at: '2026-10-28T09:50', appointmentId: 'appt-15',
        text: 'Erfundene Person bringt zum Befundgespräch einen erfundenen externen MRT-Befund der rechten Schulter mit. Die Beschwerden bestünden nach eigener Angabe unverändert.'},
      {number: 12, title: 'Synthetische Gesprächsnotiz (Befundgespräch)', type: 'note', section: 'observed', at: '2026-10-28T10:00', appointmentId: 'appt-15',
        text: 'Demo-Gesprächsnotiz (erfunden): Der erfundene externe MRT-Befund liegt in Kopie vor. Untersuchungsbefunde sind für diesen Kontakt nicht dokumentiert.'},
      {number: 13, title: 'Ärztlich vorgegebene Demo-Notiz (Befundgespräch)', type: 'physician', section: 'assessment', at: '2026-10-28T10:15', appointmentId: 'appt-15',
        text: 'Ärztliche Demo-Notiz (erfunden) zum Befundgespräch: Impingement-Syndrom der rechten Schulter, gesichert. Eine Ruptur der Rotatorenmanschette rechts wurde ärztlich ausgeschlossen.'},
      {number: 14, title: 'Synthetische Vereinbarung (Befundgespräch)', type: 'note', section: 'plan', at: '2026-10-28T10:20', appointmentId: 'appt-15',
        text: 'Erfundene Vereinbarung aus dem Befundgespräch: Wiedervorstellung zur Verlaufskontrolle am 09.11.2026. Ein Arztbrief an die erfundene Hausarztpraxis wurde ärztlich freigegeben.'}
    ],
    findings: [
      {text: 'Impingement-Syndrom der rechten Schulter', status: 'verdacht', side: 'rechts', icd: 'M75.4', from: 9},
      {text: 'Impingement-Syndrom der rechten Schulter', status: 'gesichert', side: 'rechts', icd: 'M75.4', from: 13},
      {text: 'Ruptur der Rotatorenmanschette rechts', status: 'ausgeschlossen', side: 'rechts', icd: null, from: 13}
    ],
    services: [
      {label: 'Grundpauschale (persönlicher Arzt-Patienten-Kontakt)', status: 'erbracht', from: 9, ebm: ['18211'], goae: ['1']},
      {label: 'Sonographie der rechten Schulter', status: 'erbracht', from: 8, kind: 'sonographie-gelenk', ebm: [], goae: [], details: {region: 'Schulter', side: 'rechts', organs: 1}},
      {label: 'Befundbesprechung (persönlicher Arzt-Patienten-Kontakt)', status: 'erbracht', from: 13, ebm: [], goae: []},
      {label: 'Persönlicher Arzt-Patienten-Kontakt (Verlaufskontrolle)', status: 'geplant', from: 4, ebm: [], goae: []}
    ]
  },
  // Seed v7: erfundener postoperativer Fall. Die Nachsorgevorgabe ist eine synthetische Demo-Vorgabe, fachlich
  // nicht validiert; der genannte Zeitraum ist ausdrücklich eine Demo-Annahme, kein medizinischer Standard.
  {
    name: 'Tobias Reiter', age: 41, gender: 'männlich', region: 'Knie', laterality: 'links', visit: 'Postoperative Kontrolle',
    reported: 'Erfundene Person stellt sich zur Kontrolle nach einer erfundenen Arthroskopie des linken Knies vor zehn Tagen vor. Das Gehen an Unterarmgehstützen gelinge nach eigener Angabe zunehmend. Fieber wird verneint. Das rechte Knie wird nicht erwähnt.',
    history: 'Synthetische Vorgeschichte: Zustand nach erfundener Arthroskopie des linken Knies in einer erfundenen Klinik vor zehn Tagen; der Entlassbericht liegt im Beispiel nicht vor. Weitere Operationen werden verneint. Angaben zu Medikamenten fehlen.',
    observed: 'Ärztliche Demo-Notiz (erfunden): Ein Verbandwechsel am linken Knie wurde durchgeführt. Wundbefunde und Messwerte sind im Beispiel bewusst nicht hinterlegt.',
    assessment: 'Ärztliche Demo-Notiz (erfunden): Zustand nach erfundener Arthroskopie des linken Knies, anamnestisch. Eine weitergehende Beurteilung ist nicht dokumentiert.',
    plan: 'Erfundene Vereinbarung: Die weitere Nachsorge richtet sich nach der synthetischen ärztlichen Nachsorgevorgabe. Ein Folgetermin ist noch nicht vereinbart.',
    facts: ['Erfundene Arthroskopie des linken Knies vor zehn Tagen (Eigenangabe)', 'Gehen an Unterarmgehstützen (Eigenangabe)', 'Fieber verneint'],
    missing: ['Entlassbericht der erfundenen Klinik', 'Angaben zu Medikamenten', 'Wundbefund', 'Art des Eingriffs laut OP-Bericht (weder angegeben noch verneint)', 'Thromboseprophylaxe (ob, welche, bis wann) (weder angegeben noch verneint)', 'Belastungsvorgabe (weder angegeben noch verneint)', 'Wadenschmerz oder Thrombosezeichen (weder angegeben noch verneint)', 'Nahtmaterial und Fadenzug (weder angegeben noch verneint)', 'Arbeitsunfähigkeit (weder angegeben noch verneint)'],
    extraSources: [
      {number: 6, title: 'Synthetische ärztliche Nachsorgevorgabe (Demo-Vorgabe, fachlich nicht validiert)', type: 'physician', section: 'plan', at: '2026-11-09T14:20',
        text: 'Erfundene Demo-Vorgabe, fachlich nicht validiert: Laut erfundener Vorgabe in etwa zwei Wochen ein weiterer Kontrolltermin; dieser Zeitraum ist eine Demo-Annahme und kein medizinischer Standard. Mitzubringen: Verbandwechsel-Material, falls von der erfundenen Klinik mitgegeben, sowie der Entlassbericht der erfundenen Klinik. Zuständig für die Terminvereinbarung ist das Praxisteam am Empfang.'}
    ],
    findings: [
      {text: 'Zustand nach erfundener Arthroskopie des linken Knies', status: 'anamnestisch', side: 'links', icd: null, from: 3}
    ],
    services: [
      {label: 'Grundpauschale (persönlicher Arzt-Patienten-Kontakt)', status: 'erbracht', from: 3, ebm: ['18211'], goae: ['1']},
      {label: 'Verbandwechsel am linken Knie', status: 'erbracht', from: 2, kind: 'verband', ebm: [], goae: [], details: {region: 'Knie', side: 'links'}}
    ]
  }
];

// Strukturierte Zusatzangaben der ursprünglichen zwölf Fälle (deren Quellen bleiben wörtlich
// unverändert). `from` ist die Quellnummer des Falls (2 Beobachtung, 3 Einschätzung, 4 Vereinbarung,
// 1/5 berichtete Angaben). Befunde nur, wo eine Quelle sie ausdrücklich enthält.
const GRUNDPAUSCHALE = 'Grundpauschale (persönlicher Arzt-Patienten-Kontakt)';
// Der Arzt-Patienten-Kontakt gilt erst als erbracht, wenn die ärztliche Notiz (Quelle 3) vorliegt und der
// Besuch den Arztkontakt erreicht hat; Fälle vor dem Arztkontakt führen ihn als geplant.
const CASE_DETAILS = [
  {services: [{label: GRUNDPAUSCHALE, status: 'erbracht', from: 3, ebm: ['18211'], goae: ['1']}]},
  {services: [{label: GRUNDPAUSCHALE, status: 'erbracht', from: 3, ebm: ['18211'], goae: ['1']}]},
  {services: [{label: GRUNDPAUSCHALE, status: 'erbracht', from: 3, ebm: ['18211'], goae: ['1']}]},
  {services: [{label: GRUNDPAUSCHALE, status: 'geplant', from: 1, ebm: ['18211'], goae: ['1']}]},
  {insurance: 'PKV', services: [{label: 'ESWT-Serientermin 2 von 3 (Selbstzahlerleistung, erfunden)', status: 'geplant', from: 1, ebm: [], goae: []}]},
  {services: [{label: GRUNDPAUSCHALE, status: 'geplant', from: 4, ebm: ['18211'], goae: ['1']}]},
  {services: [{label: 'Folgetermin der ärztlich festgelegten Injektionstherapie', status: 'geplant', from: 1, ebm: [], goae: ['255']}]},
  {services: [{label: GRUNDPAUSCHALE, status: 'geplant', from: 4, ebm: ['18212'], goae: ['1']}]},
  {},
  {insurance: 'PKV'},
  {},
  {}
];

const VISITS = [
  {start: '08:00', type: 'followup', status: 'completed', notes: 'Synthetischer Beispieltermin · Verlaufskontrolle'},
  {start: '08:45', type: 'initial', status: 'aftercare', notes: 'Synthetischer Beispieltermin · Erstvorstellung'},
  {start: '09:30', type: 'findings', status: 'in_consultation', notes: 'Synthetischer Beispieltermin · mitgebrachter Befund'},
  {start: '10:15', type: 'followup', status: 'ready', notes: 'Synthetischer Beispieltermin · Nachkontrolle'},
  {start: '11:00', type: 'eswt', status: 'arrived', notes: 'Synthetischer Beispieltermin · erfundene ESWT-Serie, Termin 2 von 3'},
  {start: '13:00', type: 'initial', status: 'booked', notes: 'Synthetischer Beispieltermin · Erstvorstellung'},
  {start: '14:00', type: 'injection', status: 'booked', notes: 'Synthetischer Beispieltermin · organisatorischer Folgetermin'},
  {start: '15:00', type: 'findings', status: 'booked', notes: 'Synthetischer Beispieltermin · mitgebrachter Befund'}
];

// Seed v6: ausschließlich erfundene Diktate zu bestehenden Fällen. Kanonische Seedtexte: Nur diese Wortlaute
// dürfen im Claude-Modus übermittelt werden (canonicalDictation in src/ai.mjs prüft zeichengenau).
export const DICTATIONS = Object.freeze([
  {
    id: 'dictation-3', patientId: 'syn-003', title: 'Erfundenes Diktat · Befundgespräch rechte Hüfte (Leistungen und Aufgabe)',
    transcript: 'Erfundenes Diktat. Anlass: Befundgespräch zum mitgebrachten Befund der rechten Hüfte. Anamnese: Die Patientin berichtet, die Beschwerden bestünden seit etwa vier Monaten, vor allem beim Aufstehen. Ein Sturz wird verneint. Befund: Druckschmerz über dem Trochanter der linken, Entschuldigung, der rechten Hüfte, Beweglichkeit endgradig schmerzhaft. Diagnose: Bursitis trochanterica rechts, klinisch gesichert. Verdacht auf beginnende Koxarthrose rechts. Leistungen: Eine Sonographie der rechten Hüfte wurde durchgeführt. Eine Röntgenaufnahme wurde heute nicht angefertigt. Ein ausführlicher Befundbericht an die Hausarztpraxis wurde besprochen. Procedere: Wiedervorstellung in drei Wochen. Bitte an das Team: Kontrolltermin in drei Wochen vereinbaren.'
  },
  {
    id: 'dictation-1', patientId: 'syn-001', title: 'Erfundenes Diktat · Verlaufskontrolle Knie (Selbstkorrektur der Seite)',
    transcript: 'Erfundenes Diktat. Verlaufskontrolle. Die Patientin berichtet über Beschwerden beim Treppabgehen seit etwa drei Wochen, inzwischen etwas besser. Befund: Linkes Knie, Entschuldigung, rechtes Knie: kein Erguss, Druckschmerz am medialen Gelenkspalt. Die Schwellung am linken Knie ist rückläufig. Einschätzung: Der Verlauf ist subjektiv leicht gebessert, eine abschließende Diagnose stelle ich heute nicht. Procedere: Die fehlenden Angaben zu Medikamenten werden beim nächsten Termin ergänzt. Ein weiterer Termin ist noch nicht festgelegt.'
  },
  {
    id: 'dictation-6', patientId: 'syn-006', title: 'Erfundenes Diktat · Erstvorstellung Handgelenk (Verneinung und Unsicherheit)',
    transcript: 'Erfundenes Diktat. Erstvorstellung wegen Beschwerden am rechten Handgelenk seit etwa zehn Tagen bei längerer Tastaturarbeit. Kribbeln oder Taubheitsgefühl werden verneint, ein Unfall ist nicht erinnerlich. Befund: Keine Schwellung, keine Rötung. Druckschmerz über dem rechten Handgelenk streckseitig, fraglich auch radialseitig. Diagnose: Verdacht auf Tendovaginitis stenosans de Quervain rechts. Möglicherweise handelt es sich auch um eine Überlastungsreaktion, das ist unklar. Ein Karpaltunnel-Syndrom wird klinisch ausgeschlossen. Procedere: Eine Röntgenaufnahme ist vorerst nicht vorgesehen. Wiedervorstellung bei Bedarf oder in zwei Wochen.'
  }
].map(entry => Object.freeze(entry)));

// Synthetisches Geburtsdatum, deterministisch aus dem Index und passend zum Alter am Demotag.
export function syntheticBirthDate(index, age, demoDate = DEMO_DATE) {
  const month = ((index * 5) % 12) + 1;
  const day = ((index * 7) % 28) + 1;
  const [demoYear, demoMonth, demoDay] = demoDate.split('-').map(Number);
  const hadBirthday = month < demoMonth || (month === demoMonth && day <= demoDay);
  return `${demoYear - age - (hadBirthday ? 0 : 1)}-${pad(month)}-${pad(day)}`;
}

const REQUESTS = [
  {index: 8, type: 'initial', preferredTime: 'Vormittags', status: 'pending', missing: ['Bevorzugter Wochentag']},
  {index: 9, type: 'video', preferredTime: 'Nachmittags', status: 'pending', missing: []},
  {index: 10, type: 'eswt', preferredTime: 'Vormittags', status: 'waitlist', missing: []},
  {index: 11, type: 'followup', preferredTime: 'Nachmittags', status: 'pending', missing: ['Betroffene Seite']},
  {index: 14, type: 'findings', preferredTime: 'Flexibel', status: 'pending', missing: ['Kopie des MRT-Befunds', 'Überweisung']},
  {index: 16, type: 'video', preferredTime: 'Nachmittags', status: 'booked', bookedFromStatus: 'pending', missing: []},
  {index: 17, type: 'initial', preferredTime: 'Vormittags', status: 'waitlist', missing: ['Vollständige Vorerkrankungen']}
];

// Seed v4: Termine neuer Fälle an anderen Praxistagen im Kalenderzeitraum (nicht am Demotag).
const OTHER_DAY_VISITS = [
  {index: 12, date: '2026-11-06', start: '09:00', type: 'followup', status: 'aftercare', assistantId: 'mfa-1', roomId: 'room-1', notes: 'Synthetischer Beispieltermin · Verlaufskontrolle, Nachsorge offen'},
  {index: 13, date: '2026-11-12', start: '10:00', type: 'followup', status: 'booked', assistantId: 'mfa-1', roomId: 'room-2', notes: 'Synthetischer Beispieltermin · Folgetermin'},
  {index: 16, date: '2026-11-13', start: '14:00', type: 'video', status: 'booked', assistantId: 'mfa-1', roomId: 'room-1', notes: 'Synthetischer Beispieltermin · Videosprechstunde', requestId: 'req-16'},
  {index: 15, date: '2026-11-16', start: '08:30', type: 'followup', status: 'booked', assistantId: 'mfa-1', roomId: 'room-2', notes: 'Synthetischer Beispieltermin · Nachkontrolle'},
  // Seed v5: Erstvorstellung an einem anderen Praxistag, Nachsorge offen (mehrere erbrachte Leistungen, GKV).
  {index: 18, date: '2026-11-06', start: '11:00', type: 'initial', status: 'aftercare', assistantId: 'mfa-1', roomId: 'room-2', notes: 'Synthetischer Beispieltermin · Erstvorstellung nach erfundenem Sturz, Nachsorge offen'},
  // Seed v7 (appt-14 bis appt-17): Bestandspatientin syn-020 mit zwei früheren, abgeschlossenen Kontakten und
  // dem aktuellen Termin am Demotag; postoperativer Fall syn-021 am Demotag in der Nachsorge, ohne Folgetermin.
  {index: 19, date: '2026-10-14', start: '09:00', type: 'initial', status: 'completed', assistantId: 'mfa-1', roomId: 'room-1', notes: 'Synthetischer früherer Kontakt · Erstvorstellung Schulter rechts'},
  {index: 19, date: '2026-10-28', start: '10:00', type: 'findings', status: 'completed', assistantId: 'mfa-1', roomId: 'room-1', notes: 'Synthetischer früherer Kontakt · Befundgespräch mit erfundenem MRT-Befund'},
  {index: 19, date: '2026-11-09', start: '11:30', type: 'followup', status: 'booked', assistantId: 'mfa-1', roomId: 'room-2', notes: 'Synthetischer Beispieltermin · Verlaufskontrolle Bestandspatientin (Wiedervorstellung)'},
  {index: 20, date: '2026-11-09', start: '14:30', type: 'postop', status: 'aftercare', assistantId: 'mfa-1', roomId: 'room-2', notes: 'Synthetischer Beispieltermin · Postoperative Kontrolle, Nachsorge offen, kein Folgetermin'}
];

// Seed v7: freigegebene Unterlagen der früheren Kontakte von syn-020 (Dokumente, Diagnosen, Arztbrief, Abrechnung).
// Alle Inhalte stammen aus den erfundenen Quellen des jeweiligen Kontakts; nichts wird ergänzt.
const PRIOR_CONTACTS = [
  {appointmentId: 'appt-14', documentId: 'doc-14', approvedAt: '2026-10-14T09:55:00',
    diagnoses: [{id: 'diag-14-1', text: 'Impingement-Syndrom der rechten Schulter', status: 'verdacht', side: 'rechts', code: 'M75.4', findingId: 'finding-19-1'}],
    billing: [{code: '18211', serviceId: 'service-19-1'}, {code: '33050', serviceId: 'service-19-2'}]},
  {appointmentId: 'appt-15', documentId: 'doc-15', approvedAt: '2026-10-28T10:30:00',
    diagnoses: [{id: 'diag-15-1', text: 'Impingement-Syndrom der rechten Schulter', status: 'gesichert', side: 'rechts', code: 'M75.4', findingId: 'finding-19-2'}],
    letter: {id: 'letter-15', approvedAt: '2026-10-28T11:00:00'}}
];

function buildPatient(entry, index) {
  const details = index < CASE_DETAILS.length ? CASE_DETAILS[index] : entry;
  const sourceId = number => `source-${index}-${number}`;
  const source = (number, title, type, section, text, time) => ({id: `source-${index}-${number}`, title, type, text, section, createdAt: `${DEMO_DATE}T${time}:00`});
  // Seed v7: zusätzliche Quellen; mit appointmentId gehören sie zu einem früheren Kontakt (Datum = Kontakt).
  const extra = ({number, title, type, section, text, at, appointmentId}) => ({id: sourceId(number), title, type, text, section, createdAt: `${at}:00`, ...(appointmentId ? {appointmentId} : {})});
  return {
    id: `syn-${String(index + 1).padStart(3, '0')}`,
    name: entry.name,
    initials: entry.name.split(' ').map(part => part[0]).join(''),
    age: entry.age,
    birthDate: entry.birthDate ?? syntheticBirthDate(index, entry.age),
    gender: entry.gender,
    synthetic: true,
    caseTitle: `${entry.region} · ${entry.visit}`,
    bodyRegion: entry.region,
    laterality: entry.laterality,
    summary: `Erfundener Demonstrationsfall (${entry.region}, Seite: ${entry.laterality}). Angaben dienen ausschließlich dem Testen des Praxisablaufs.`,
    history: entry.history,
    documentedFacts: [...entry.facts],
    missingInfo: [...entry.missing],
    insurance: details.insurance ?? 'GKV',
    assessmentFindings: (details.findings ?? []).map((finding, number) => ({
      id: `finding-${index}-${number + 1}`, text: finding.text, status: finding.status, side: finding.side, icd: finding.icd, sourceId: sourceId(finding.from)
    })),
    services: (details.services ?? []).map((service, number) => ({
      id: `service-${index}-${number + 1}`, label: service.label, status: service.status, sourceId: sourceId(service.from), ebm: [...service.ebm], goae: [...service.goae],
      ...(service.kind ? {kind: service.kind} : {}), ...(service.details ? {details: {...service.details}} : {})
    })),
    sources: [
      source(1, 'Synthetische Patientenangaben', 'intake', 'reported', entry.reported, '07:30'),
      source(2, 'Synthetische Gesprächsnotiz', 'note', 'observed', entry.observed, '08:00'),
      source(3, 'Ärztlich vorgegebene Demo-Notiz', 'physician', 'assessment', entry.assessment, '08:00'),
      source(4, 'Synthetische Vereinbarung', 'note', 'plan', entry.plan, '08:00'),
      source(5, 'Synthetische Vorgeschichte', 'history', 'reported', entry.history, '07:30'),
      ...(entry.extraSources ?? []).map(extra)
    ]
  };
}

// Seed v10: erfundene Beispielanliegen für das Patientenportal (Szenarien A–I der Runde). Alltagssprache ohne
// Fachbegriffe; jeder Text beginnt mit der Kennzeichnung „Erfundenes Beispiel.“. Kanonisch: nur diese Texte
// (zeichengenau) dürfen im Modellpfad summarizeIntake an ein Modell gehen (src/ai.mjs, canonicalSample).
// session: Demo-Anmeldung als patientId; identity: erfundene Person ohne Akte. Rufnummern sind Platzhalter.
const PHONE_PLACEHOLDER = '0000 000000';
export const PORTAL_SAMPLES = Object.freeze([
  {id: 'portal-a-gkv-knie', scenario: 'A', title: 'Neue Patientin, gesetzlich versichert, Knie', kind: 'beschwerden',
    identity: {name: 'Jana Ostwald', birthDate: '1987-03-14'},
    patch: {'identity.returning': 'nein', 'concern.urgentSigns': ['keine'], 'identity.insurance': 'GKV', 'identity.accident': 'nein', 'identity.contact.preference': 'portal', 'concern.region': 'Knie', 'concern.side': 'rechts', 'concern.since': 'wochen'},
    text: 'Erfundenes Beispiel. Mein rechtes Knie tut seit ungefähr drei Wochen beim Treppensteigen weh. Auf ebener Strecke geht es gut. Einen Unfall hatte ich nicht.'},
  {id: 'portal-b-pkv-schulter', scenario: 'B', title: 'Neuer Patient, privat versichert, Schulter', kind: 'beschwerden',
    identity: {name: 'Henrik Lauber', birthDate: '1969-08-02'},
    patch: {'identity.returning': 'nein', 'concern.urgentSigns': ['keine'], 'identity.insurance': 'PKV', 'identity.accident': 'nein', 'identity.contact.preference': 'rueckruf', 'identity.contact.phone': PHONE_PLACEHOLDER, 'concern.region': 'Schulter', 'concern.side': 'links', 'concern.since': 'monate'},
    text: 'Erfundenes Beispiel. Seit etwa zwei Monaten zieht es in meiner linken Schulter, wenn ich den Arm über den Kopf hebe. Nachts liege ich ungern auf der linken Seite.'},
  {id: 'portal-c-versicherung-unklar', scenario: 'C', title: 'Versicherungsstatus unklar, Hüfte', kind: 'beschwerden',
    identity: {name: 'Selma Fichte', birthDate: '1975-11-23'},
    patch: {'identity.returning': 'nein', 'concern.urgentSigns': ['keine'], 'concern.since': 'wochen', 'identity.insurance': 'unklar', 'identity.accident': 'nein', 'identity.contact.preference': 'portal', 'concern.region': 'Hüfte', 'concern.side': 'rechts'},
    text: 'Erfundenes Beispiel. Seit einigen Wochen merke ich die rechte Hüfte beim längeren Gehen. Meine Versicherung wechselt gerade, deshalb weiß ich nicht genau, wie ich versichert bin.'},
  {id: 'portal-d-bestand-folgetermin', scenario: 'D', title: 'Bestandspatientin möchte einen weiteren Termin (Demo-Anmeldung)', kind: 'beschwerden', session: 'syn-020',
    patch: {'concern.urgentSigns': ['keine'], 'concern.since': 'monate', 'identity.accident': 'nein', 'identity.contact.preference': 'portal', 'concern.region': 'Schulter', 'concern.side': 'rechts'},
    text: 'Erfundenes Beispiel. Ich war wegen meiner rechten Schulter schon bei Ihnen und möchte einen weiteren Termin zur Kontrolle vereinbaren.'},
  {id: 'portal-e-unterlagen-mrt', scenario: 'E', title: 'Unterlagen fehlen noch (Bericht einer MRT-Untersuchung)', kind: 'unterlagen',
    identity: {name: 'Ulf Mertens', birthDate: '1980-05-09'},
    patch: {'identity.contact.preference': 'portal', 'concern.priorExams': ['mrt'], 'concern.region': 'Knie', 'concern.side': 'links'},
    text: 'Erfundenes Beispiel. Mein linkes Knie wurde vor zwei Wochen in einer anderen Praxis im MRT untersucht. Den schriftlichen Bericht habe ich noch nicht, ich möchte die Ergebnisse besprechen.'},
  {id: 'portal-f-moeglicherweise-dringlich', scenario: 'F', title: 'Möglicherweise dringlich: Knie nach einer Spritze', kind: 'beschwerden',
    identity: {name: 'Doris Hagen', birthDate: '1958-01-30'},
    patch: {'identity.returning': 'nein', 'concern.urgentSigns': ['keine'], 'concern.since': 'tage', 'identity.insurance': 'GKV', 'identity.accident': 'nein', 'identity.contact.preference': 'rueckruf', 'identity.contact.phone': PHONE_PLACEHOLDER, 'concern.region': 'Knie', 'concern.side': 'rechts'},
    text: 'Erfundenes Beispiel. Vor drei Tagen habe ich eine Spritze ins rechte Knie bekommen. Seit gestern ist das Knie geschwollen und heiß.'},
  {id: 'portal-g-doppelte-anfrage', scenario: 'G', title: 'Doppelte Anfrage derselben Person (wie A)', kind: 'beschwerden',
    identity: {name: 'Jana Ostwald', birthDate: '1987-03-14'},
    patch: {'identity.returning': 'nein', 'concern.urgentSigns': ['keine'], 'concern.since': 'wochen', 'identity.insurance': 'GKV', 'identity.accident': 'nein', 'identity.contact.preference': 'portal', 'concern.region': 'Knie', 'concern.side': 'rechts'},
    text: 'Erfundenes Beispiel. Ich hatte schon eine Anfrage geschickt, bin aber nicht sicher, ob sie angekommen ist. Es geht um mein rechtes Knie.'},
  {id: 'portal-h-nach-behandlung', scenario: 'H', title: 'Beschwerden haben sich nach der Behandlung verändert (Demo-Anmeldung)', kind: 'veraendert', session: 'syn-021',
    patch: {'concern.urgentSigns': ['keine'], 'concern.since': 'tage', 'concern.region': 'Knie', 'concern.side': 'links', 'concern.course': 'wechselnd'},
    text: 'Erfundenes Beispiel. Seit der Kontrolle bei Ihnen fällt mir das Gehen mit den Stützen leichter, aber das linke Knie fühlt sich abends noch warm an.'},
  {id: 'portal-i-wegeunfall', scenario: 'I', title: 'Arbeits- oder Wegeunfall, Handgelenk', kind: 'beschwerden',
    identity: {name: 'Nils Petersen', birthDate: '1992-06-17'},
    patch: {'identity.returning': 'nein', 'concern.urgentSigns': ['keine'], 'concern.since': 'tage', 'identity.accidentPlace': 'arbeitsweg', 'identity.accidentDate': '2026-11-02', 'identity.insurance': 'GKV', 'identity.accident': 'ja', 'identity.contact.preference': 'portal', 'concern.region': 'Hand/Handgelenk', 'concern.side': 'links'},
    text: 'Erfundenes Beispiel. Ich bin vor einer Woche auf dem Weg zur Arbeit ausgerutscht. Seitdem tut mein linkes Handgelenk beim Abstützen weh.'}
].map(sample => Object.freeze({...sample, synthetic: true})));

// ---------------------------------------------------------------- Runde 12: Testmodus, Personas, rollierender Testtag

// Datenschutzhinweis der Testumgebung (Kenntnisnahme beim Buchen und beim Konto; Wortlaut für den Testlauf, rechtlich nicht geprüft).
export const TEST_PRIVACY = Object.freeze({
  version: 'test-1', title: 'Was passiert mit meinen Angaben? (Testumgebung)',
  text: 'Dies ist eine Testumgebung. Bitte geben Sie nur erfundene Daten ein, keine echten Gesundheitsdaten. Ihre Angaben bleiben auf diesem Testrechner, werden nicht an Dritte, nicht an eine KI und nicht an eine Praxissoftware weitergegeben und nach der Testsitzung gelöscht. Es wird nichts versendet: E-Mails und SMS sehen Sie nur als Vorschau auf dieser Seite.'
});
// Persona-Testkonten T1–T5 (docs/R12-JOURNEYS.md Z4): Person und Ausgangslage; die Aufgabe des Tests steht im Testleitfaden, nicht im Zustand.
// Adressen unter der reservierten Endung .invalid – sie können nie zugestellt werden.
export const TEST_PERSONAS = Object.freeze([
  {id: 'TEST-A', card: 'A', patientId: 'syn-022', name: 'Ilka Brandt', title: 'Erster Termin steht bevor', situation: 'Hat einen ersten Termin gebucht und sich noch nicht vorbereitet.'},
  {id: 'TEST-B', card: 'B', patientId: 'syn-023', name: 'Paul Reimann', title: 'Erster Termin steht bevor', situation: 'Hat einen ersten Termin gebucht und sich noch nicht vorbereitet.'},
  {id: 'TEST-C', card: 'C', patientId: 'syn-024', name: 'Sabine Roth', title: 'Erster Termin steht bevor', situation: 'Hat einen ersten Termin gebucht und sich noch nicht vorbereitet.'},
  {id: 'TEST-D', card: 'D', patientId: 'syn-031', name: 'Miriam Vogt', title: 'Mutter mit Kind', situation: 'Ihre Tochter Lena (10 Jahre) hat einen ersten Termin in der Praxis.'},
  {id: 'TEST-E', card: 'E', patientId: 'syn-020', name: 'Marta Kühn', title: 'Schon Patientin', situation: 'War schon zweimal in der Praxis und hat in Kürze wieder einen Termin. Die Ärztin möchte sie außerdem zur Kontrolle wiedersehen.'},
  {id: 'TEST-G', card: 'G', patientId: 'syn-021', name: 'Tobias Reiter', title: 'Nach einer Operation', situation: 'War vor Kurzem zur Kontrolle nach einer Operation in der Praxis. Ein neuer Termin steht nicht an.'},
  {id: 'TEST-H', card: 'H', patientId: 'syn-032', name: 'Gerda Winkler', title: 'Erster Termin steht bevor (72 Jahre)', situation: 'Ist 72 Jahre alt, hat einen ersten Termin gebucht und sich noch nicht vorbereitet.'}
].map(p => Object.freeze({...p, email: `${p.id.toLowerCase()}@test.invalid`, startPath: `/patient/start/${p.id}`})));
// Karte F ist die freie Gast-Aufgabe (kein Testkonto). TEST-H: zusätzliche Persona ab 65 Jahren (docs/R12-TESTLEITFADEN.md).
const PERSONA_SENIOR = Object.freeze({
  id: 'syn-032', name: 'Gerda Winkler', initials: 'GW', age: 72, birthDate: '1954-05-06', gender: 'weiblich', synthetic: true,
  caseTitle: 'Hüfte · Erstvorstellung · Testkonto (Demo)', bodyRegion: 'Hüfte', laterality: 'nicht dokumentiert',
  summary: 'Erfundener Demonstrationsfall für den Testlauf der Patientenseite (Hüfte). Angaben dienen ausschließlich dem Testen.', history: 'Synthetische Vorgeschichte (Gerda Winkler): Vor dem ersten Termin liegen keine Unterlagen vor.',
  documentedFacts: ['Erstvorstellung gebucht (organisatorisch, Demo)'], missingInfo: ['Angaben aus der Terminvorbereitung ärztlich erheben bzw. bestätigen'], insurance: 'GKV', assessmentFindings: [], services: [], sources: []
});
const PERSONA_APPOINTMENT = Object.freeze({id: 'appt-test-h', patientId: 'syn-032', date: '2026-12-09', start: '09:00', roomId: 'room-2', assistantId: 'mfa-1'});
// TEST-D: erfundene Mutter ohne eigenen Behandlungsfall; Lena Vogt (syn-028) ist ihre angehörige Person.
const PERSONA_PARENT = Object.freeze({
  id: 'syn-031', name: 'Miriam Vogt', initials: 'MV', age: 41, birthDate: '1985-07-12', gender: 'weiblich', synthetic: true, accountOnly: true,
  caseTitle: 'Angehörige Person · Testkonto (Demo)', bodyRegion: 'nicht angegeben', laterality: 'nicht dokumentiert',
  summary: 'Erfundene Mutter von Lena Vogt. Nur Testkonto der Patientenseite, kein eigener Behandlungsfall.', history: 'Synthetisch: keine eigene Vorgeschichte in der Praxis.',
  documentedFacts: [], missingInfo: [], insurance: 'GKV', assessmentFindings: [], services: [], sources: [],
  dependents: [{patientId: 'syn-028', relation: 'kind'}]
});
export const TEST_PHONE = Object.freeze({number: '0000 000 000', note: 'Testnummer – bitte nicht anrufen'});
// Testmodus-Schalter GZJ_TEST_MODE=1 (docs/R12-TESTBEREITSCHAFT.md, Baustein A): Kennzeichnung, test:true, resetTestRun, Leerlaufsperre 30 min.
// Ohne Schalter bleibt alles wie bisher (active:false). Tests schalten über createApp({testMode:true}) bzw. direkt im Zustand.
const envOf = name => (typeof process !== 'undefined' ? process.env?.[name] : undefined);
export const testModeFromEnv = () => envOf('GZJ_TEST_MODE') === '1';
function testRunSettings(active) {
  return {active, label: 'Testumgebung', notice: 'Testumgebung – bitte erfundene Daten, keine echten Gesundheitsdaten.', sendNotice: 'In der Testumgebung wird nichts versendet.',
    // Prüfschleife 1 (RP1-2, Entscheidung Hauptsitzung): Im Testmodus zeigen die Oberflächen Notruf- und Rufnummern an, statt sie als tel:-Ziel zu verlinken.
    dialable: !active,
    today: 'fixed', phone: TEST_PHONE.number, phoneNote: TEST_PHONE.note, idleLockMinutes: 30, run: 1, lastResetAt: null,
    personas: active ? TEST_PERSONAS.map(p => ({...p})) : [], guestCard: {card: 'F', title: 'Freie Aufgabe als Gast', startPath: '/patient/start/gast'}, privacy: {...TEST_PRIVACY}};
}

// Testtag (J12-7). Standard ist der feste Demotag: Tests und Browserprüfungen rechnen mit dem 09.11.2026. Der Schalter GZJ_TEST_DAY
// (nur beim Serverstart gesetzt) macht den echten Tag („real“) oder ein festes Datum zum Testtag; am Wochenende gilt der nächste Praxistag.
// Im Testmodus (GZJ_TEST_MODE=1) gilt ohne weitere Angabe „real“, damit angebotene Termine nie in der Vergangenheit liegen; „fixed“ erzwingt den Demotag.
const isWorkday = iso => WORKING_WEEKDAYS.includes(parseIsoDate(iso).weekday);
// Prüfschleife 1 (RP1-14): offener Praxistag = Montag bis Freitag und nach Praxiskalender nicht geschlossen (Feiertag, 24.12.–1.1.).
export const isOpenDay = iso => isWorkday(iso) && !closedReason(iso);
export function nextWorkday(iso) { let d = iso; while (!isOpenDay(d)) d = addDays(d, 1); return d; }
export function addWorkdays(iso, n) {
  let d = iso;
  for (let left = Math.abs(n); left > 0;) { d = addDays(d, n < 0 ? -1 : 1); if (isOpenDay(d)) left--; }
  return d;
}
const berlinToday = now => new Intl.DateTimeFormat('en-CA', {timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit'}).format(now);
export function resolveSeedDay(value, now = new Date(), testMode = testModeFromEnv()) {
  value ??= envOf('GZJ_TEST_DAY') ?? (testMode ? 'real' : undefined);
  if (value === 'real') return nextWorkday(berlinToday(now));
  if (parseIsoDate(value)) return nextWorkday(value);
  return DEMO_DATE;
}
// Verschiebt alle Daten und Zeitstempel des Seeds vom Demotag auf den Testtag. Jeder Tag behält seinen Abstand in Praxistagen (Termine bleiben
// auf Praxistagen); Wochenendtage hängen am folgenden Praxistag. Geburtsdaten (Schlüssel birthDate, außerhalb des Fensters) und Texte bleiben.
export function shiftSeedDates(seed, base, target) {
  if (base === target) return seed;
  const cache = new Map();
  const baseTime = parseIsoDate(base).time;
  const mapDate = iso => {
    if (cache.has(iso)) return cache.get(iso);
    let out;
    if (isWorkday(iso)) {
      let k = 0;
      for (let d = base; d !== iso;) { d = addDays(d, iso > base ? 1 : -1); if (isWorkday(d)) k += iso > base ? 1 : -1; }
      out = addWorkdays(target, k);
    } else {
      const next = nextWorkday(iso);
      out = addDays(mapDate(next), -Math.round((parseIsoDate(next).time - parseIsoDate(iso).time) / DAY_MS));
    }
    cache.set(iso, out);
    return out;
  };
  const inWindow = iso => { const t = parseIsoDate(iso)?.time; return t !== undefined && t >= baseTime - 250 * DAY_MS && t <= baseTime + 450 * DAY_MS; };
  const walk = (value, key) => {
    if (typeof value === 'string') {
      if (key === 'birthDate') return value;
      const m = /^(\d{4}-\d{2}-\d{2})(T[0-9:.]+Z?)?$/.exec(value);
      return m && inWindow(m[1]) ? mapDate(m[1]) + (m[2] ?? '') : value;
    }
    if (Array.isArray(value)) return value.map(item => walk(item, key));
    if (value && typeof value === 'object') { for (const k of Object.keys(value)) value[k] = walk(value[k], k); return value; }
    return value;
  };
  walk(seed, null);
  seed.settings.demoDate = target;
  seed.settings.calendarRange = calendarRange(target);
  if (seed.settings.scheduling) seed.settings.scheduling.closedDays = closedDaysBetween(seed.settings.calendarRange.from, seed.settings.calendarRange.to);
  // Aufgabentitel des Folgetermin-Auftrags nennt den Zeitraum als Text: neu aus dem verschobenen Zeitraum.
  const de = iso => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
  for (const f of seed.followUps ?? []) { const t = (seed.tasks ?? []).find(x => x.id === f.taskId); if (t) t.title = t.title.replace(/\d{2}\.\d{2}\.\d{4}–\d{2}\.\d{2}\.\d{4}/, `${de(f.window.from)}–${de(f.window.to)}`); }
  if (seed.settings.portal) seed.settings.portal.demoDate = target;
  if (seed.settings.testRun) seed.settings.testRun.today = 'real';
  return seed;
}

// testMode (Vorgabe: Schalter GZJ_TEST_MODE): nur dann enthält der Seed die Zusätze der Testkonten (Elternteil TEST-D, Persona TEST-H mit Termin,
// Folgetermin-Auftrag für TEST-E, simulierte Konten). Ohne Testmodus bleibt der Praxis-Demostand unverändert (bestehende Prüfungen).
// Prüfschleife 1 (RT1-4, RP1-14): Termin des Testkontos TEST-E. Fest um 11:30 am Testtag wäre er nachmittags vorbei und weiter „gebucht“.
// Im Testmodus liegt er deshalb – gerechnet ab der Uhrzeit beim Aufbau (Start, resetTestRun) – vor 13:30 Uhr am Testtag um 15:30 Uhr, danach am
// nächsten offenen Praxistag um 8:00 Uhr: immer in der Zukunft und, außer vor Wochenende oder Schließtag, innerhalb der 24-Stunden-Frist.
export const TEST_E_APPOINTMENT_ID = 'appt-16';
const TEST_E_SAME_DAY = Object.freeze({until: 13 * 60 + 30, start: '15:30', roomId: 'room-1'});
const TEST_E_NEXT_DAY = Object.freeze({start: '08:00', roomId: 'room-2'});
export function testEPlacement(demoDate, now = new Date()) {
  const minutes = typeof now === 'number' ? now : now.getHours() * 60 + now.getMinutes();
  return minutes < TEST_E_SAME_DAY.until ? {date: demoDate, start: TEST_E_SAME_DAY.start, roomId: TEST_E_SAME_DAY.roomId} : {date: addWorkdays(demoDate, 1), start: TEST_E_NEXT_DAY.start, roomId: TEST_E_NEXT_DAY.roomId};
}
// Prüfschleife 2 (RP2-4): Die ersten Termine der Testkonten lagen mit dem verschobenen Seed rund sechs Wochen nach dem Testtag („nächste Woche“
// auf Karte A, „bald“ auf Karte H passten nicht). Im Testmodus liegen sie 3 bis 7 offene Praxistage nach dem Testtag (Praxiskalender: Wochenende,
// Feiertage und 24.12.–1.1. zählen nicht), je an einem eigenen Tag, zu Uhrzeiten ohne Überschneidung mit den übrigen Seed-Terminen dieser Tage.
// Reihenfolge: A (+3), B (+4), H (+5), C (+6), Lena/D (+7). Ohne Testmodus bleibt der Demostand unverändert.
export const TEST_ACCOUNT_FIRST_APPOINTMENTS = Object.freeze([
  Object.freeze({id: 'appt-prep-1', card: 'A', workdays: 3, start: '09:00', roomId: 'room-1'}),
  Object.freeze({id: 'appt-prep-2', card: 'B', workdays: 4, start: '10:00', roomId: 'room-2'}),
  Object.freeze({id: 'appt-test-h', card: 'H', workdays: 5, start: '10:00', roomId: 'room-2'}),
  Object.freeze({id: 'appt-prep-3', card: 'C', workdays: 6, start: '13:00', roomId: 'room-1'}),
  Object.freeze({id: 'appt-prep-7', card: 'D', workdays: 7, start: '11:00', roomId: 'room-1'})
]);
function finalizeSeed(seed, {testMode, now}) {
  if (!testMode) return seed;
  const durationOf = a => seed.settings.appointmentTypes.find(type => type.id === a.type).duration;
  const visit = seed.appointments.find(a => a.id === TEST_E_APPOINTMENT_ID);
  if (visit) {
    const place = testEPlacement(seed.settings.demoDate, now);
    Object.assign(visit, {date: place.date, start: place.start, end: addMinutes(place.start, durationOf(visit)), roomId: place.roomId});
  }
  for (const plan of TEST_ACCOUNT_FIRST_APPOINTMENTS) {
    const a = seed.appointments.find(x => x.id === plan.id);
    if (!a) continue;
    Object.assign(a, {date: addWorkdays(seed.settings.demoDate, plan.workdays), start: plan.start, end: addMinutes(plan.start, durationOf(a)), roomId: plan.roomId});
    for (const flow of seed.settings.portal?.prepDemo ?? []) if (flow.appointmentId === a.id) Object.assign(flow, {date: a.date, start: a.start});
  }
  return seed;
}

// now: Uhrzeit beim Aufbau (nur für den Termin von TEST-E im Testmodus; Tests übergeben eine feste Zeit).
// clock ('HH:MM', nur Tests): feste Uhrzeit des Stands (settings.clockOverride, siehe nowOf in src/scheduling.mjs).
export function createSeed({testMode = testModeFromEnv(), demoDate = resolveSeedDay(undefined, undefined, testMode), now = new Date(), clock = null} = {}) {
  if (typeof clock === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(clock)) now = toMinutes(clock); else clock = null;
  const date = DEMO_DATE;
  const appointmentTypes = APPOINTMENT_TYPES.map(type => ({...type}));
  const duration = typeId => appointmentTypes.find(type => type.id === typeId).duration;
  const users = [
    {id: 'doctor', name: 'Dr. Demo', role: 'doctor'},
    {id: 'mfa-1', name: 'Romy · Schwester', role: 'mfa'}
  ];
  const patients = CASES.map(buildPatient);
  const appointments = VISITS.map((visit, index) => ({
    id: `appt-${index + 1}`,
    patientId: patients[index].id,
    date,
    start: visit.start,
    end: addMinutes(visit.start, duration(visit.type)),
    type: visit.type,
    doctorId: 'doctor',
    assistantId: 'mfa-1',
    roomId: index % 2 ? 'room-2' : 'room-1',
    status: visit.status,
    notes: visit.notes
  }));
  OTHER_DAY_VISITS.forEach((visit, offset) => appointments.push({
    id: `appt-${VISITS.length + offset + 1}`,
    patientId: patients[visit.index].id,
    date: visit.date,
    start: visit.start,
    end: addMinutes(visit.start, duration(visit.type)),
    type: visit.type,
    doctorId: 'doctor',
    assistantId: visit.assistantId,
    roomId: visit.roomId,
    status: visit.status,
    notes: visit.notes,
    ...(visit.requestId ? {requestId: visit.requestId} : {})
  }));
  const seedDocument = (id, patient, appointmentId, createdAt, approvedAt) => ({
    id,
    patientId: patient.id,
    appointmentId,
    status: approvedAt ? 'approved' : 'draft',
    draftMode: 'simulation',
    provenance: {mode: 'simulation', provider: 'local-rules', generatedAt: createdAt},
    sections: simulationSections(patient, appointmentId),
    version: 1,
    humanEdited: false,
    createdAt,
    updatedAt: approvedAt || createdAt,
    ...(approvedAt ? {approvedBy: 'doctor', approvedAt} : {}),
    history: []
  });
  // Seed v7: Unterlagen der früheren Kontakte (freigegeben). Diagnosen mit Datum des Kontakts, Status und Seite.
  const priorDocuments = [];
  const priorDiagnoses = [];
  const priorLetters = [];
  const priorBilling = [];
  for (const contact of PRIOR_CONTACTS) {
    const appointment = appointments.find(a => a.id === contact.appointmentId);
    const patient = patients.find(p => p.id === appointment.patientId);
    const document = seedDocument(contact.documentId, patient, appointment.id, contact.approvedAt, contact.approvedAt);
    priorDocuments.push(document);
    const diagnoses = contact.diagnoses.map(d => ({
      id: d.id, appointmentId: appointment.id, patientId: patient.id, date: appointment.date, text: d.text, status: d.status, side: d.side,
      code: d.code, catalog: ICD_CATALOG, catalogVersion: ICD_VERSION, origin: 'manual', findingId: d.findingId, confirmedBy: 'doctor', confirmedAt: contact.approvedAt
    }));
    priorDiagnoses.push(...diagnoses);
    appointment.diagnosesVersion = 1;
    if (contact.letter) {
      priorLetters.push({
        id: contact.letter.id, appointmentId: appointment.id, patientId: patient.id, status: 'approved',
        sections: draftLetter({patient, appointment, document, diagnoses}), version: 2, humanEdited: false,
        basedOn: {documentVersion: document.version, diagnosesVersion: 1}, history: [],
        createdAt: contact.approvedAt, updatedAt: contact.letter.approvedAt, approvedBy: 'doctor', approvedAt: contact.letter.approvedAt
      });
    }
    if (contact.billing) {
      const items = contact.billing.map((item, index) => ({id: `${appointment.id}-pos-${index + 1}`, code: item.code, title: null, serviceId: item.serviceId, origin: 'suggested', tier: null}));
      priorBilling.push({appointmentId: appointment.id, patientId: patient.id, catalog: 'EBM', items, version: 1, updatedAt: contact.approvedAt, updatedBy: 'doctor', patient, appointment});
    }
  }
  // Seed v11 (Runde 7): Personen und Termine der Terminvorbereitung; drei Vorbereitungen bereits bestätigt.
  patients.push(...PREP_PATIENTS.map(p => structuredClone(p)));
  // Seed v19 (Runde 12): Elternteil des Testkontos TEST-D (ohne eigenen Termin; Lena Vogt ist die angehörige Person) und TEST-H (72 Jahre, erster Termin).
  if (testMode) patients.push(structuredClone(PERSONA_PARENT), structuredClone(PERSONA_SENIOR));
  if (testMode) appointments.push({id: PERSONA_APPOINTMENT.id, patientId: PERSONA_APPOINTMENT.patientId, date: PERSONA_APPOINTMENT.date, start: PERSONA_APPOINTMENT.start, end: addMinutes(PERSONA_APPOINTMENT.start, duration('initial')),
    type: 'initial', doctorId: 'doctor', assistantId: PERSONA_APPOINTMENT.assistantId, roomId: PERSONA_APPOINTMENT.roomId, status: 'booked', notes: 'Synthetischer Beispieltermin · Erstvorstellung · Testkonto TEST-H (noch nicht vorbereitet)'});
  for (const a of PREP_APPOINTMENTS) appointments.push({id: a.id, patientId: a.patientId, date: a.date, start: a.start, end: addMinutes(a.start, duration('initial')), type: 'initial', doctorId: 'doctor',
    assistantId: a.assistantId, roomId: a.roomId, status: 'booked', notes: `Synthetischer Beispieltermin · Erstvorstellung · Terminvorbereitung (Demo${a.live ? ', noch nicht vorbereitet' : ''})`});
  const prepBuilt = buildPrepIntakes(date, appointments);
  // Seed v16 (R10-Review DR2-12): Vorbereitungen zu zwei Terminen des Demotags (appt-6, appt-7), nicht kanonisch für den Modellpfad.
  const dayBuilt = buildPrepIntakes(date, appointments, {cases: DEMO_DAY_CASES, patients});
  prepBuilt.intakes.push(...dayBuilt.intakes);
  const seed = {
    version: 1,
    users,
    patients,
    appointments,
    documents: [
      seedDocument('doc-1', patients[0], 'appt-1', `${date}T08:25:00`, `${date}T08:30:00`),
      seedDocument('doc-2', patients[1], 'appt-2', `${date}T09:25:00`),
      ...priorDocuments
    ],
    requests: REQUESTS.map(request => ({
      id: `req-${request.index}`,
      patientId: patients[request.index].id,
      type: request.type,
      preferredTime: request.preferredTime,
      reason: patients[request.index].caseTitle,
      status: request.status,
      missing: [...request.missing],
      createdAt: `${date}T07:00:00`,
      ...(request.bookedFromStatus ? {bookedFromStatus: request.bookedFromStatus} : {})
    })),
    tasks: [
      {id: 'task-1', patientId: patients[1].id, appointmentId: 'appt-2', title: 'Rücksprache zur Terminplanung (freie Aufgabe, erfunden)', assigneeId: 'mfa-1', status: 'open', dueTime: '11:30', createdAt: `${date}T09:25:00`},
      {id: 'task-2', patientId: patients[3].id, appointmentId: 'appt-4', title: 'Vollständigkeit der Demo-Unterlagen prüfen', assigneeId: 'mfa-1', status: 'in_progress', dueTime: '10:15', createdAt: `${date}T08:00:00`},
      // Seed v16 (R10-Review DR2-4/DR2-12): Aufgaben der Schwester zu den bestätigten Demo-Vorbereitungen (nur organisatorische Punkte, wie beim Zurücksetzen).
      ...(typeof AN.prepSeedTasks === 'function' ? AN.prepSeedTasks(prepBuilt.intakes) : []),
      // Seed v19 (TEST-E): Nachhalte-Aufgabe zum offenen Folgetermin-Auftrag (fällig zum Beginn des Zeitraums, nicht am Demotag).
      ...(!testMode ? [] : [{id: 'task-followup-seed-t1', patientId: 'syn-020', title: 'Folgetermin vereinbaren: Verlaufskontrolle, 30.11.2026–16.12.2026', assigneeId: 'mfa-1', status: 'open', dueTime: '', dueDate: '2026-11-30',
        createdAt: '2026-10-28T10:35:00', kind: 'followup', followUpId: 'followup-seed-t1', source: 'followup'}])
    ],
    // Seed v4: lokale Arbeitsdaten des Behandlungsarbeitsplatzes, anfangs leer.
    diagnoses: priorDiagnoses,
    rejectedFindings: [],
    billing: priorBilling.map(({patient, appointment, ...record}) => ({...record, items: record.items.map(item => ({...item, title: billingTitle(item.code)})), check: checkBilling(record.items, {patient, appointment, catalog: record.catalog})})),
    letters: priorLetters,
    feedback: [],
    // Seed v5: ärztliche Korrekturen der Leistungsdokumentation und KI-Funde aus den Notizen, anfangs leer.
    serviceCorrections: [],
    serviceFindings: [],
    // Seed v6: Diktate, simulierte Telefonate und Übergaben, anfangs leer.
    dictations: [],
    phoneCalls: [],
    handovers: [],
    // Seed v7: Folgetermin-Aufträge, anfangs leer (Aufgaben tragen optional kind:'followup' und followUpId).
    // Seed v19 (Runde 12, TEST-E): ein offener ärztlicher Auftrag für Marta Kühn („Patient meldet sich“), damit der Folgetermin auf der
    // Patientenseite spielbar ist (J12-13). Zeitraum innerhalb des Portal-Horizonts.
    followUps: !testMode ? [] : [{
      id: 'followup-seed-t1', patientId: 'syn-020', appointmentId: 'appt-15', typeId: 'followup', reason: 'Kontrolle in etwa 6 Wochen (erfundener ärztlicher Auftrag)',
      window: {from: '2026-11-30', to: '2026-12-16'}, prep: [], mode: 'patient-contacts', status: 'wartet-auf-patient', assigneeId: 'mfa-1', taskId: 'task-followup-seed-t1',
      history: [{at: '2026-10-28T10:35:00', actorId: 'doctor', from: null, to: 'wartet-auf-patient', note: 'Auftrag angelegt'}],
      createdBy: 'doctor', createdAt: '2026-10-28T10:35:00', updatedAt: '2026-10-28T10:35:00'
    }],
    // Seed v10: Vorgänge und Uploads des Patientenportals, anfangs leer (entstehen über /api/patient/*).
    intakes: prepBuilt.intakes,
    uploads: [],
    // Seed v19 (Runde 12): simulierte Konten der Persona-Testkonten (passwortlos, Einmalcode) und simulierte Nachrichten (anfangs leer).
    accounts: !testMode ? [] : TEST_PERSONAS.map(p => ({id: `account-${p.id.toLowerCase()}`, patientId: p.patientId, email: p.email, createdAt: `${date}T07:00:00`, simulated: true, verified: true,
      consents: {privacy: {version: TEST_PRIVACY.version, at: `${date}T07:00:00`}, reminders: {wanted: 'nein', channel: null, at: `${date}T07:00:00`}}, lastLoginAt: null, login: null})),
    messages: [],
    events: [{id: 'event-seed', at: `${date}T08:00:00`, actorId: 'doctor', type: 'seed', message: 'Synthetischer Praxistag vorbereitet.'}],
    resources: {rooms: [{id: 'room-1', name: 'Sprechzimmer 1'}, {id: 'room-2', name: 'Sprechzimmer 2'}]},
    settings: {
      seedVersion: SEED_VERSION,
      seedRevision: SEED_REVISION,
      demoDate: date,
      // Kalender: Tag-/Wochennavigation innerhalb dieses Zeitraums, nur an Praxistagen.
      workingWeekdays: [...WORKING_WEEKDAYS],
      calendarRange: calendarRange(date),
      dayStart: '08:00',
      dayEnd: '17:00',
      breakStart: '12:00',
      breakEnd: '13:00',
      simulation: true,
      // Arbeitsbereich: 'praxis' (Normalbetrieb) oder 'demo' (getrennte Demodatei, siehe store.mjs).
      workspace: 'praxis',
      demo: null,
      // Platzhalter; der Server ersetzt ihn zur Laufzeit durch die tatsächliche Verfügbarkeit.
      ai: {available: false, provider: 'claude-code-cli', modes: ['simulation'], defaultMode: 'simulation', timeoutSeconds: 90},
      appointmentTypes,
      // Seed v6: Diktatanbieter (nur synthetisch und lokale Testaufnahme aktiviert) und erfundene Testdiktate.
      dictation: {providers: DICTATION_PROVIDERS.map(provider => ({...provider})), samples: DICTATIONS.map(entry => ({...entry}))},
      phone: {
        line: 'simuliert',
        provider: {id: 'simulated-line', label: 'Simulierte Leitung (keine echte Telefonanbindung)', external: false},
        nlu: {provider: 'local-rules', external: false},
        rulesVersion: DEMO_PHONE_RULES.version
      },
      phoneRules: structuredClone(DEMO_PHONE_RULES),
      // Seed v7: gemeinsame Terminlogik (Demo-Annahmen) und Folgetermin-Vorlagen (Demo-Auswahlhilfen).
      // Prüfschleife 1 (RP1-14): closedDays = Feiertage in Thüringen und Schließzeit 24.12.–1.1. im Kalenderzeitraum (Demo-Annahme).
      scheduling: {...structuredClone(DEMO_SCHEDULING), closedDays: closedDaysBetween(calendarRange(date).from, calendarRange(date).to)},
      followUpTemplates: structuredClone(DEMO_FOLLOWUP_TEMPLATES),
      // Seed v10: Demo-Regelwerk und Praxisinformation des Patientenportals.
      portalRules: structuredClone(DEMO_PORTAL_RULES),
      portal: portalInfo(users, date),
      // Seed v19 (Runde 12): Testmodus der Patientenseite (Kennzeichnung, Personas, Testnummer, Datenschutzhinweis).
      testRun: testRunSettings(testMode)
    }
  };
  if (clock) seed.settings.clockOverride = clock;
  // Seed v20 (Runde 13): Demofälle der Praxisplattform (src/seed-r13.mjs).
  applyR13Seed(seed, {simulationSections, addMinutes, duration});
  return finalizeSeed(demoDate === DEMO_DATE ? seed : shiftSeedDates(seed, DEMO_DATE, demoDate), {testMode, now});
}

// Seed v10: Praxisinformation für die Patientenseite. Nur bekannte Angaben: Name mit Demo-Kennzeichnung,
// Anschrift laut docs/BRAND-RESEARCH.md (öffentliche Website), Rollen aus dem Demostand. Keine Telefonnummer,
// keine Sprechzeiten, keine Postleitzahl (auf der Website uneinheitlich), keine Angebote: „in dieser Demo nicht hinterlegt“.
const ROLE_LABELS = {doctor: 'Ärztin bzw. Arzt', mfa: 'Schwester (MFA)'};
function portalInfo(users, date) {
  return {
    practice: {name: 'Gelenkzentrum Jena (Demo)', address: 'Philosophenweg 32, Jena', addressNote: 'laut öffentlicher Praxis-Website; im Prototyp nicht bestätigt'},
    demoNotice: 'Demo-Anmeldung – keine sichere Patientenanmeldung. Nur erfundene Daten verwenden.',
    roles: [...new Set(users.map(user => user.role))].map(role => ({role, label: ROLE_LABELS[role] ?? role})),
    contactWays: [
      {code: 'portal', label: 'Hier im Portal nachsehen'},
      {code: 'rueckruf', label: 'Rückruf durch die Praxis'},
      {code: 'telefon', label: 'Telefon', note: 'Telefonnummer der Praxis: in dieser Demo nicht hinterlegt'}
    ],
    paths: DEMO_PORTAL_RULES.paths.map(p => ({code: p.code, label: p.label})),
    kinds: DEMO_PORTAL_RULES.kinds.map(k => ({...k})),
    phone: null,
    phoneNote: 'Telefonnummer der Praxis: in dieser Demo nicht hinterlegt',
    // Seed v12 (Runde 8, O4): Sprechzeiten im Demo aus den Kalenderzeiten abgeleitet und so gekennzeichnet (Praxisfestlegung (Entwurf));
    // steuern die Texte der zweistufigen Eskalation. dArzt: Praxisentscheidung offen (null). demoClock: nur Demo, feste Uhrzeit für Prüfungen.
    hours: demoHoursFromCalendar({workingWeekdays: [...WORKING_WEEKDAYS], dayStart: '08:00', dayEnd: '17:00', breakStart: '12:00', breakEnd: '13:00'}),
    hoursNote: 'Sprechzeiten: Demo, aus den Kalenderzeiten abgeleitet (nicht die echten Sprechzeiten der Praxis)',
    dArzt: null,
    demoClock: null,
    demoDate: date,
    samples: PORTAL_SAMPLES.map(sample => structuredClone(sample)),
    // Seed v11: Einstiege der Terminvorbereitung (nur erfundene Personen, Demo-Anmeldung).
    prepDemo: PREP_DEMO_FLOWS.map(f => ({...f, name: PREP_PATIENTS.find(p => p.id === f.patientId).name, date: PREP_APPOINTMENTS.find(a => a.id === f.appointmentId).date, start: PREP_APPOINTMENTS.find(a => a.id === f.appointmentId).start}))
  };
}

// Frischer Stand für den Demo-Arbeitsbereich. Szenario C simuliert eintreffende Notizen: Beim
// laufenden Befundgespräch (appt-3) liegen anfangs nur die berichteten Angaben vor.
export function createDemoSeed(scenario, startedAt, seedOptions = {}) {
  if (!DEMO_SCENARIO_KEYS.includes(scenario)) throw new RangeError(`Unbekanntes Demo-Szenario: ${scenario}`);
  const seed = createSeed(seedOptions);
  seed.settings.workspace = 'demo';
  seed.settings.demo = {scenario, startedAt, options: {}};
  // Szenario E: Der Besuch von Moritz Kranz (appt-9, dokumentierte ärztliche Einschätzung und erbrachte
  // GOÄ-Leistungen) findet im Demo-Arbeitsbereich am Demotag um 15:30 im Arztkontakt statt; die Notizen
  // treffen schrittweise ein, zu Beginn liegen nur die berichteten Angaben vor. Nur der Demostand weicht so ab.
  if (scenario === 'E') {
    const visit = seed.appointments.find(a => a.id === 'appt-9');
    const patient = seed.patients.find(p => p.id === visit.patientId);
    const minutes = APPOINTMENT_TYPES.find(type => type.id === visit.type).duration;
    Object.assign(visit, {date: seed.settings.demoDate, start: '15:30', end: addMinutes('15:30', minutes), status: 'arrived', notes: `${visit.notes} · Demo-Szenario E`});
    visit.receivedSourceIds = patient.sources.filter(source => source.section === 'reported').map(source => source.id);
  }
  // Szenario F: derselbe Besuch, alle Notizen liegen vor, die Dokumentation ist bereits freigegeben – der Arzt
  // beginnt direkt bei Diagnosen und Leistungen (mehrere erbrachte Leistungen, Prüffragen, Konflikte, Korrektur).
  if (scenario === 'F') {
    const visit = seed.appointments.find(a => a.id === 'appt-9');
    const patient = seed.patients.find(p => p.id === visit.patientId);
    const minutes = APPOINTMENT_TYPES.find(type => type.id === visit.type).duration;
    Object.assign(visit, {date: seed.settings.demoDate, start: '15:30', end: addMinutes('15:30', minutes), status: 'in_consultation', notes: `${visit.notes} · Demo-Szenario F`});
    seed.documents.push({
      id: 'doc-9', patientId: patient.id, appointmentId: visit.id, status: 'approved', draftMode: 'simulation',
      provenance: {mode: 'simulation', provider: 'local-rules', generatedAt: `${seed.settings.demoDate}T15:40:00`},
      sections: simulationSections(patient), version: 1, humanEdited: false, createdAt: `${seed.settings.demoDate}T15:40:00`, updatedAt: `${seed.settings.demoDate}T15:45:00`,
      approvedBy: 'doctor', approvedAt: `${seed.settings.demoDate}T15:45:00`, history: []
    });
  }
  // Szenario G: Befundgespräch von Clara Winter (appt-3) läuft am Demotag im Arztkontakt, noch ohne Dokument;
  // zum Fall gibt es ein erfundenes Diktat (DICTATIONS). Der Basisstand erfüllt das bereits; hier nur abgesichert.
  if (scenario === 'G') {
    const visit = seed.appointments.find(a => a.id === 'appt-3');
    Object.assign(visit, {date: seed.settings.demoDate, status: 'in_consultation', notes: `${visit.notes} · Demo-Szenario G`});
    seed.documents = seed.documents.filter(d => d.appointmentId !== visit.id);
  }
  // Szenario I: Verlaufskontrolle der Bestandspatientin syn-020 (appt-16) läuft im Arztkontakt, noch ohne Dokument;
  // die früheren Kontakte (appt-14, appt-15) sind mit freigegebenen Unterlagen in der Akte.
  if (scenario === 'I') {
    const visit = seed.appointments.find(a => a.id === 'appt-16');
    // Im Testmodus liegt der Termin von TEST-E nicht fest am Demotag (finalizeSeed); das Szenario braucht ihn heute.
    Object.assign(visit, {date: seed.settings.demoDate, start: '11:30', end: '12:00', roomId: 'room-2', status: 'in_consultation', notes: `${visit.notes} · Demo-Szenario I`});
    seed.documents = seed.documents.filter(d => d.appointmentId !== visit.id);
  }
  // Szenario J: postoperative Kontrolle von syn-021 (appt-17) in der Nachsorge, ohne Folgetermin-Auftrag; die
  // Nachsorgevorgabe ist eine synthetische Demo-Vorgabe (fachlich nicht validiert). Der Basisstand erfüllt das.
  if (scenario === 'J') {
    const visit = seed.appointments.find(a => a.id === 'appt-17');
    Object.assign(visit, {status: 'aftercare', notes: `${visit.notes} · Demo-Szenario J`});
    seed.followUps = seed.followUps.filter(f => f.appointmentId !== visit.id);
  }
  // Szenario K: Praxisstand ohne Änderung; die Vorgänge entstehen in der Demo über das Patientenportal (/patient).
  seed.events[0] = {...seed.events[0], message: `Synthetischer Demo-Arbeitsbereich vorbereitet (Szenario ${scenario}).`};
  return seed;
}
