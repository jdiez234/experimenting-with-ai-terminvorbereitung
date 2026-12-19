// Manuell erfasster orthopädischer AUSSCHNITT der ICD-10-GM. Keine amtliche Anbindung, nicht
// gegen die BfArM-Datei geprüft (verified:false). Seitenangaben werden im Prototyp getrennt
// geführt (Feld `side`), nicht als Zusatzkennzeichen am Code.
const deepFreeze = list => Object.freeze(list.map(item => Object.freeze(item)));

export const meta = Object.freeze({
  name: 'ICD-10-GM (orthopädischer Ausschnitt)',
  version: '2026 (nach Kenntnisstand, nicht gegen die amtliche Datei geprüft)',
  source: 'https://www.bfarm.de/DE/Kodiersysteme/Klassifikationen/ICD/ICD-10-GM/_node.html',
  retrievedAt: null,
  verified: false,
  scope: 'Ausgewählte Codes aus Kapitel XIII (M), Kapitel VI (G56) und Kapitel XIX (S) für orthopädische Demofälle',
  note: 'Manuell erfasster Ausschnitt für einen synthetischen Prototyp. Titel und Gültigkeit sind vor jeder realen Verwendung gegen die amtliche Fassung des BfArM zu prüfen.'
});

export const items = deepFreeze([
  {code: 'G56.0', title: 'Karpaltunnel-Syndrom'},
  {code: 'M16.0', title: 'Primäre Koxarthrose, beidseitig'},
  {code: 'M16.1', title: 'Sonstige primäre Koxarthrose'},
  {code: 'M16.7', title: 'Sonstige sekundäre Koxarthrose'},
  {code: 'M16.9', title: 'Koxarthrose, nicht näher bezeichnet'},
  {code: 'M17.0', title: 'Primäre Gonarthrose, beidseitig'},
  {code: 'M17.1', title: 'Sonstige primäre Gonarthrose'},
  {code: 'M17.5', title: 'Sonstige sekundäre Gonarthrose'},
  {code: 'M17.9', title: 'Gonarthrose, nicht näher bezeichnet'},
  {code: 'M22.2', title: 'Krankheiten im Patellofemoralbereich'},
  {code: 'M22.4', title: 'Chondromalacia patellae'},
  {code: 'M25.51', title: 'Gelenkschmerz: Schulterregion [Klavikula, Skapula, Akromioklavikular-, Schulter-, Sternoklavikulargelenk]'},
  {code: 'M25.53', title: 'Gelenkschmerz: Unterarm [Radius, Ulna, Ellenbogengelenk]'},
  {code: 'M25.54', title: 'Gelenkschmerz: Hand [Finger, Handwurzel, Mittelhand, Gelenke zwischen diesen Knochen]'},
  {code: 'M25.55', title: 'Gelenkschmerz: Beckenregion und Oberschenkel [Becken, Femur, Gesäß, Hüfte, Hüftgelenk, Iliosakralgelenk]'},
  {code: 'M25.56', title: 'Gelenkschmerz: Unterschenkel [Fibula, Tibia, Kniegelenk]'},
  {code: 'M25.57', title: 'Gelenkschmerz: Knöchel und Fuß [Fußwurzel, Mittelfuß, Zehen, Sprunggelenk, sonstige Gelenke des Fußes]'},
  {code: 'M48.06', title: 'Spinal(kanal)stenose: Lumbalbereich'},
  {code: 'M51.1', title: 'Lumbale und sonstige Bandscheibenschäden mit Radikulopathie'},
  {code: 'M51.2', title: 'Sonstige näher bezeichnete Bandscheibenverlagerung'},
  {code: 'M53.1', title: 'Zervikobrachial-Syndrom'},
  {code: 'M54.16', title: 'Radikulopathie: Lumbalbereich'},
  {code: 'M54.2', title: 'Zervikalneuralgie'},
  {code: 'M65.4', title: 'Tendovaginitis stenosans [de Quervain]'},
  {code: 'M70.2', title: 'Bursitis olecrani'},
  {code: 'M70.4', title: 'Bursitis praepatellaris'},
  {code: 'M70.6', title: 'Bursitis trochanterica'},
  {code: 'M72.2', title: 'Fibromatose der Plantarfaszie [Fasciitis plantaris]'},
  {code: 'M75.0', title: 'Adhäsive Entzündung der Schultergelenkkapsel'},
  {code: 'M75.1', title: 'Läsionen der Rotatorenmanschette'},
  {code: 'M75.3', title: 'Tendinitis calcarea im Schulterbereich'},
  {code: 'M75.4', title: 'Impingement-Syndrom der Schulter'},
  {code: 'M76.6', title: 'Tendinitis der Achillessehne'},
  {code: 'M77.0', title: 'Epicondylitis ulnaris humeri'},
  {code: 'M77.1', title: 'Epicondylitis radialis humeri'},
  {code: 'M77.3', title: 'Kalkaneussporn'},
  {code: 'M79.66', title: 'Schmerzen in den Extremitäten: Unterschenkel'},
  {code: 'S83.6', title: 'Verstauchung und Zerrung sonstiger und nicht näher bezeichneter Teile des Kniegelenkes'},
  {code: 'S93.40', title: 'Verstauchung und Zerrung des oberen Sprunggelenkes: Teil nicht näher bezeichnet'}
]);

export const findCode = code => items.find(item => item.code === code) ?? null;
