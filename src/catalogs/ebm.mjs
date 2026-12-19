// Manuell gepflegter AUSSCHNITT des EBM (orthopädisch relevante Gebührenordnungspositionen).
// Die KBV stellt keine maschinenlesbare Gesamtdatei mit Nutzungsfreigabe bereit (siehe docs/CATALOGS.md).
// Ziffer und Kurzlegende jedes Eintrags mit provenance.verified:true wurden am 10.11.2026 über die
// Suche des Online-EBM (https://ebm.kbv.de/, EBM 2026/Q4) abgerufen (scripts/catalogs/verify-ebm.mjs),
// die Kapitelüberschriften über dessen Gliederungsbaum. Keine Punktzahlen, keine Euro-Beträge, keine
// vollständigen Leistungslegenden. Regeln (excludes/requires/perCase/ageMin/ageMax) sind ein MANUELLES,
// verkürztes Overlay (verified:false) – Altersgrenzen nur, wo die Kurzlegende sie nennt, in vollendeten
// Lebensjahren (Alter in Jahren am Behandlungstag).
// Reine Daten, ohne node:-Importe (auch im Browser geladen).

const SOURCE = 'https://ebm.kbv.de/';
const RETRIEVED_AT = '2026-11-10T19:52:22.244Z';
const STAND = 'EBM 2026/Q4 (Online-EBM der KBV)';
const RULE_BASIS = 'Regel-Overlay (manuell, verkürzt)';

export const CHAPTERS = Object.freeze({
  '1': 'Allgemeine Gebührenordnungspositionen',
  '2': 'Allgemeine diagnostische und therapeutische Gebührenordnungspositionen',
  '18': 'Orthopädische Gebührenordnungspositionen',
  '30': 'Spezielle Versorgungsbereiche',
  '33': 'Ultraschalldiagnostik',
  '34': 'Diagnostische und interventionelle Radiologie, Computertomographie, Magnetfeld-Resonanz-Tomographie und Positronenemissionstomographie bzw. Positronenemissionstomographie mit Computertomographie'
});

export const meta = Object.freeze({
  name: 'EBM (orthopädischer Ausschnitt)',
  version: '2026/Q4 – Ausschnitt; Kurzlegenden gegen den Online-EBM der KBV geprüft, keine amtliche Gesamtdatei',
  source: SOURCE,
  retrievedAt: RETRIEVED_AT,
  verified: false,
  scope: 'Ausgewählte Positionen der Kapitel 1, 2, 18, 30, 33 und 34 (Ziffer und Kurzlegende verifiziert); keine vollständige EBM-Abbildung',
  note: 'Manuell gepflegter Ausschnitt für einen synthetischen Prototyp. Kurzlegenden laut Online-EBM; Ausschlüsse, Voraussetzungen und Altersgrenzen sind ein verkürztes, nicht verifiziertes Regel-Overlay. Maßgeblich ist allein der EBM der KBV.',
  license: 'Online-EBM der KBV: „Alle Inhalte und Strukturen dieser Website sind urheber- und leistungsschutzrechtlich geschützt.“ Zitieren und Verlinken sind laut Impressum ausdrücklich erlaubt; übernommen werden daher nur Ziffern und Kurzlegenden mit Quellenangabe.'
});

const GRUND = ['18210', '18211', '18212'];

// [code, Kurzlegende laut Online-EBM, group, category, Overlay-Regeln | null, tags]
const ROWS = [
  ['01430', 'Verwaltungskomplex', 'Allgemeine Leistung', 'sonstige', {perCase: 'mehrfach'}],
  ['01435', 'Haus-/Fachärztliche Bereitschaftspauschale', 'Allgemeine Leistung', 'beratung-untersuchung', null, ['telefon', 'arztkontakt']],
  ['01436', 'Konsultationspauschale', 'Allgemeine Leistung', 'beratung-untersuchung', {perCase: 'einmal', excludes: GRUND}, ['arztkontakt']],
  ['01600', 'Ärztlicher Bericht nach Untersuchung', 'Bericht', 'berichte-bescheinigungen', null, ['befundbericht']],
  ['01601', 'Individueller Arztbrief', 'Bericht', 'berichte-bescheinigungen', {perCase: 'mehrfach'}, ['arztbrief']],
  ['01602', 'Mehrfertigung (z. B. Kopie) eines Berichtes oder Briefes an den Hausarzt', 'Bericht', 'berichte-bescheinigungen', null, ['kopie']],
  ['01610', 'Bescheinigung zur Belastungsgrenze', 'Bescheinigung', 'berichte-bescheinigungen'],
  ['01611', 'Verordnung von medizinischer Rehabilitation', 'Bescheinigung', 'berichte-bescheinigungen', null, ['reha']],
  ['01620', 'Bescheinigung oder Zeugnis', 'Bescheinigung', 'berichte-bescheinigungen', null, ['attest']],
  ['01621', 'Krankheitsbericht', 'Bericht', 'berichte-bescheinigungen'],
  ['01622', 'Kurplan, Gutachten, Stellungnahme', 'Bericht', 'berichte-bescheinigungen', null, ['gutachten']],
  ['02300', 'Kleinchirurgischer Eingriff I und/oder primäre Wundversorgung und/oder Epilation', 'Kleinchirurgie', 'operativ', {perCase: 'mehrfach'}, ['wundversorgung']],
  ['02301', 'Kleinchirurgischer Eingriff II und/oder primäre Wundversorgung mittels Naht', 'Kleinchirurgie', 'operativ', null, ['naht', 'wundversorgung']],
  ['02302', 'Kleinchirurgischer Eingriff III und/oder primäre Wundversorgung bei Säuglingen, Kleinkindern und Kindern', 'Kleinchirurgie', 'operativ', null, ['wundversorgung']],
  ['02310', 'Behandlungskomplex einer/von sekundär heilenden Wunde(n)', 'Wundbehandlung', 'sonstige', null, ['wunde']],
  ['02340', 'Punktion I', 'Punktion', 'injektion-punktion'],
  ['02341', 'Punktion II', 'Punktion', 'injektion-punktion'],
  ['02360', 'Anwendung von Lokalanästhetika', 'Lokalanästhesie', 'anaesthesie', {perCase: 'mehrfach'}, ['infiltration', 'lokalanaesthesie']],
  ['18210', 'Grundpauschale bis 5. Lebensjahr', 'Grundpauschale', 'beratung-untersuchung', {perCase: 'einmal', ageMax: 4, excludes: ['18211', '18212', '01436']}, ['arztkontakt']],
  ['18211', 'Grundpauschale 6. - 59. Lebensjahr', 'Grundpauschale', 'beratung-untersuchung', {perCase: 'einmal', ageMin: 5, ageMax: 58, excludes: ['18210', '18212', '01436']}, ['arztkontakt']],
  ['18212', 'Grundpauschale ab 60. Lebensjahr', 'Grundpauschale', 'beratung-untersuchung', {perCase: 'einmal', ageMin: 59, excludes: ['18210', '18211', '01436']}, ['arztkontakt']],
  ['18215', 'Zuschlag Hygiene', 'Zuschlag', 'sonstige'],
  ['18220', 'Zuschlag für die orthopädische Grundversorgung', 'Zuschlag', 'sonstige', {perCase: 'einmal', requires: GRUND}],
  ['18222', 'Zuschlag zur GOP 18220', 'Zuschlag', 'sonstige', {requires: ['18220']}],
  ['18227', 'Zuschlag zu den Gebührenordnungspositionen 18210 bis 18212', 'Zuschlag', 'sonstige', {requires: GRUND}],
  ['18228', 'Zuschlag TSS-Terminvermittlung oder Hausarztvermittlungsfall', 'Zuschlag', 'sonstige'],
  ['18310', 'Zusatzpauschale Behandlung und ggf. Diagnostik von Erkrankungen des Stütz- und Bewegungsapparates bei Neugeborenen, Säuglingen, Kleinkindern und Kindern', 'Zusatzpauschale', 'beratung-untersuchung'],
  ['18311', 'Zusatzpauschale Behandlung und ggf. Diagnostik von Erkrankungen des Stütz- und Bewegungsapparates bei Jugendlichen und bei Erwachsenen', 'Zusatzpauschale', 'beratung-untersuchung'],
  ['18320', 'Zusatzpauschale Orthopädische oder orthopädisch-rheumatologische Funktionsdiagnostik bzw. Assessment mittels Untersuchungsinventaren', 'Zusatzpauschale', 'beratung-untersuchung'],
  ['18330', 'Zusatzpauschale Diagnostik und/oder orthopädische Therapie eines Patienten mit einer Funktionsstörung der Hand', 'Zusatzpauschale', 'beratung-untersuchung', null, ['hand']],
  ['18331', 'Zusatzpauschale Diagnostik und/oder Behandlung von degenerativen Erkrankungen der Wirbelsäule bei Jugendlichen und bei Erwachsenen', 'Zusatzpauschale', 'beratung-untersuchung', null, ['wirbelsaeule']],
  ['18340', 'Behandlung von sekundär heilenden Wunden oder Decubitalulcera', 'Wundbehandlung', 'sonstige', null, ['wunde']],
  ['30200', 'Manualmedizinischer Eingriff', 'Chirotherapie', 'physikalisch-manuell', null, ['chirotherapie', 'manuelle medizin']],
  ['30201', 'Manualmedizinischer Eingriff an der Wirbelsäule', 'Chirotherapie', 'physikalisch-manuell', null, ['chirotherapie', 'manuelle medizin']],
  ['30440', 'Extrakorporale Stoßwellentherapie bei Fasciitis plantaris', 'Stoßwellentherapie', 'physikalisch-manuell', null, ['eswt', 'ferse']],
  ['30790', 'Eingangsdiagnostik und Abschlussuntersuchung zur Behandlung mittels Körperakupunktur', 'Akupunktur', 'physikalisch-manuell'],
  ['30791', 'Durchführung einer Körperakupunktur', 'Akupunktur', 'physikalisch-manuell'],
  ['33050', 'Gelenk-Sonographie, Sonographie von Sehnen, Muskeln, Bursae', 'Sonographie', 'bildgebung', null, ['ultraschall']],
  ['33051', 'Sonographie der Säuglingshüften', 'Sonographie', 'bildgebung', null, ['ultraschall', 'huefte']],
  ['33052', 'Sonographie offene Fontanelle beim Neugeborenen, Säugling oder Kleinkind', 'Sonographie', 'bildgebung', null, ['ultraschall']],
  ['33053', 'Fraktursonographie', 'Sonographie', 'bildgebung', null, ['ultraschall', 'fraktur']],
  ['34210', 'Übersichtsaufnahmen des Schädels', 'Röntgen', 'bildgebung', null, ['roentgen']],
  ['34220', 'Aufnahmen des knöchernen Thorax', 'Röntgen', 'bildgebung', null, ['roentgen']],
  ['34221', 'Aufnahmen von Teilen der Wirbelsäule', 'Röntgen', 'bildgebung', null, ['roentgen']],
  ['34222', 'Aufnahme(n) der gesamten Wirbelsäule', 'Röntgen', 'bildgebung', null, ['roentgen']],
  ['34223', 'Myelographie(n)', 'Röntgen', 'bildgebung', null, ['roentgen']],
  ['34230', 'Aufnahme von Teilen des Skeletts oder des Kopfes', 'Röntgen', 'bildgebung', null, ['roentgen']],
  ['34231', 'Aufnahmen der Schulter, des Schultergürtels', 'Röntgen', 'bildgebung', null, ['roentgen']],
  ['34232', 'Aufnahmen der Hand, des Fußes', 'Röntgen', 'bildgebung', null, ['roentgen']],
  ['34233', 'Aufnahmen der Extremitäten', 'Röntgen', 'bildgebung', null, ['roentgen', 'knie', 'sprunggelenk']],
  ['34234', 'Aufnahmen des Beckens, der Beckenweichteile', 'Röntgen', 'bildgebung', null, ['roentgen']],
  ['34235', 'Kontrastuntersuchung eines Schulter-, Ellbogen-, Hüft- oder Kniegelenks', 'Röntgen', 'bildgebung', null, ['roentgen', 'arthrographie']],
  ['34236', 'Kontrastuntersuchung eines Gelenks (nicht Schulter, Ellbogen, Hüfte, Knie)', 'Röntgen', 'bildgebung', null, ['roentgen', 'arthrographie']],
  ['34237', 'Röntgenteilaufnahmen des Beckens in mindestens zwei Ebenen', 'Röntgen', 'bildgebung', null, ['roentgen']],
  ['34238', 'Durchführung gehaltener Aufnahmen im Zusammenhang mit den Gebührenordnungspositionen 34230 bis 34233', 'Röntgen', 'bildgebung', {requires: ['34230', '34231', '34232', '34233']}, ['roentgen']]
];

const provenance = Object.freeze({verified: true, url: SOURCE, retrievedAt: RETRIEVED_AT, stand: STAND});
const RULE_FIELDS = ['excludes', 'requires', 'includes', 'combinableWith', 'perCase', 'ageMin', 'ageMax'];

export const items = Object.freeze(ROWS.map(([code, title, group, category, rule, tags = []]) => {
  const section = String(Number(code.slice(0, 2)));
  const entry = {code, title, system: 'EBM', section, sectionTitle: `Kapitel ${section}: ${CHAPTERS[section]}`, group, category,
    tags: Object.freeze([...new Set([group.toLowerCase(), ...tags])]), demo: false, provenance};
  const has = rule && RULE_FIELDS.some(field => rule[field] !== undefined);
  for (const field of RULE_FIELDS) if (rule?.[field] !== undefined) entry[field] = Array.isArray(rule[field]) ? Object.freeze([...rule[field]]) : rule[field];
  // 'checked' = Ausschlüsse oder Voraussetzungen hinterlegt; 'partial' = nur Häufigkeit/Alter; 'none' = keine Regelprüfung.
  entry.ruleDepth = !has ? 'none' : (rule.excludes || rule.requires) ? 'checked' : 'partial';
  if (has) entry.rule = Object.freeze({verified: false, source: RULE_BASIS});
  return Object.freeze(entry);
}));

export const sections = Object.freeze(Object.keys(CHAPTERS).map(key => Object.freeze({key, title: `Kapitel ${key}: ${CHAPTERS[key]}`, count: items.filter(i => i.section === key).length})));

const byCode = new Map(items.map(item => [item.code, item]));
export const findCode = code => byCode.get(String(code)) ?? null;
