// Diktat: Anbieter, Abschnitte und lokale, regelbasierte Strukturierung eines Transkripts. Reine
// Funktionen ohne DOM und ohne node:-Importe (auch im Browser genutzt). Es wird nichts ergänzt: Jede
// Aussage ist ein wörtliches Zitat aus dem Transkript (`text`, `span`); keine Kodes, kein Fachwissen.

export const DICTATION_PROVIDERS = Object.freeze([
  Object.freeze({id: 'synthetic', label: 'Synthetisches Testdiktat (Seed, kein Mikrofon)', audio: 'none', processing: 'local', enabled: true}),
  Object.freeze({id: 'local-recording', label: 'Lokale Testaufnahme (nur Arbeitsspeicher, keine Spracherkennung)', audio: 'memory', processing: 'local', enabled: true}),
  Object.freeze({id: 'browser-speech', label: 'Spracherkennung des Browsers (Web Speech API)', audio: 'none', processing: 'browser-vendor', enabled: false, reason: 'externe Audioübertragung nicht freigegeben'}),
  Object.freeze({id: 'external-stt', label: 'Externer Erkennungsdienst (Adapter vorbereitet)', audio: 'none', processing: 'external', enabled: false, reason: 'fehlende Angaben: Anbieter, Vertrag/AVV, Endpunkt, Datenstandort, Freigabe'})
]);

export const DICTATION_SECTIONS = Object.freeze([
  Object.freeze({key: 'anlass', title: 'Anlass'}),
  Object.freeze({key: 'anamnese', title: 'Anamnese'}),
  Object.freeze({key: 'befund', title: 'Befund'}),
  Object.freeze({key: 'diagnose', title: 'Diagnose / ärztliche Einschätzung'}),
  Object.freeze({key: 'leistung', title: 'Leistungen'}),
  Object.freeze({key: 'procedere', title: 'Procedere'}),
  Object.freeze({key: 'aufgabe', title: 'Aufgabe für das Team'})
]);
export const DICTATION_SECTION_KEYS = Object.freeze(DICTATION_SECTIONS.map(section => section.key));
// Zielabschnitt im Dokument; `aufgabe` wird keine Dokumentstelle, sondern eine Aufgabe.
// Leistungen: erbrachte und verneinte Leistungen gehören zu den dokumentierten Beobachtungen, nur geplante und
// besprochene zu den Vereinbarungen (siehe targetFor).
export const SECTION_TARGETS = Object.freeze({anlass: 'reported', anamnese: 'reported', befund: 'observed', diagnose: 'assessment', leistung: 'observed', procedere: 'plan', aufgabe: null});
export function targetFor(section, status = null) {
  if (section === 'leistung') return ['geplant', 'besprochen'].includes(status) ? 'plan' : status === 'historisch' ? 'reported' : 'observed';
  return SECTION_TARGETS[section] ?? null;
}
// Diagnosebezeichnung aus einem diktierten Satz: Statuswörter und Satzzeichen abtrennen (Status bleibt im Feld status).
export function diagnosisLabel(text) {
  let value = String(text ?? '').trim();
  value = value.replace(/^(diagnose|diagnosen|einschätzung)\s*:\s*/iu, '');
  value = value.replace(/^(verdacht auf|v\. ?a\.|am ehesten|möglicherweise|wahrscheinlich)\s+/iu, '');
  value = value.replace(/\s*,?\s*(klinisch\s+)?(gesichert|bestätigt|ausgeschlossen|anamnestisch|nicht gesichert)\.?$/iu, '');
  value = value.replace(/\s+wird\s+(klinisch\s+)?ausgeschlossen\.?$/iu, '');
  value = value.replace(/[.;:,\s]+$/u, '').trim();
  return value ? value.charAt(0).toLocaleUpperCase('de-DE') + value.slice(1) : String(text ?? '').trim();
}
const DIAGNOSTIC = /(?<![A-Za-zÄÖÜäöüß])(sonographie|sono|ultraschall|röntgen|roentgen|mrt|kernspin|ct|computertomographie|labor|blutwerte)(?![A-Za-zÄÖÜäöüß])/iu;
const RESULT_WORDS = /(?<![A-Za-zÄÖÜäöüß])(zeigt|zeigte|zeigen|ergab|ergibt|unauffällig|auffällig|befund|nachweis|darstellung|darstellbar|erguss|fraktur|ohne hinweis|kein hinweis|sichtbar)(?![A-Za-zÄÖÜäöüß])/iu;
export const DICTATION_SIDES = Object.freeze(['rechts', 'links', 'beidseits']);
// historisch: extern, früher oder nur laut Angabe des Patienten erbracht – nie als heute erbracht abrechenbar (Runde 6, U4).
export const DICTATED_SERVICE_STATUSES = Object.freeze(['erbracht', 'besprochen', 'geplant', 'verneint', 'historisch']);
export const DICTATED_FINDING_STATUSES = Object.freeze(['gesichert', 'verdacht', 'ausgeschlossen', 'anamnestisch']);

// ---------------------------------------------------------------- Erkennungsmuster
const W = '[A-Za-zÄÖÜäöüß]';
const SIDE_PATTERNS = [
  ['rechts', new RegExp(`(?<!${W})(rechts(seitig\\w*)?|rechte[mnrs]?)(?!${W})`, 'giu')],
  ['links', new RegExp(`(?<!${W})(links(seitig\\w*)?|linke[mnrs]?)(?!${W})`, 'giu')],
  ['beidseits', new RegExp(`(?<!${W})(beidseits|beidseitig\\w*|bilateral\\w*)(?!${W})`, 'giu')]
];
const NEGATION = /(?<![A-Za-zÄÖÜäöüß])(kein|keine|keinen|keinem|keiner|keines|nicht|ohne|verneint|verneinen|ausgeschlossen|negativ)(?![A-Za-zÄÖÜäöüß])/iu;
const UNCERTAIN = /(?<![A-Za-zÄÖÜäöüß])(vermutlich|möglicherweise|unklar\w*|verdacht\w*|fraglich\w*|am ehesten|wahrscheinlich|unwahrscheinlich|unsicher\w*|eventuell|v\. ?a\.)(?![A-Za-zÄÖÜäöüß])/iu;
const TIME_REF = /(?<![A-Za-zÄÖÜäöüß])(seit (?:etwa |ungefähr |circa |ca\. |rund )?[A-Za-zÄÖÜäöüß0-9]+(?: (?:Tagen?|Wochen?|Monaten?|Jahren?|Stunden?))?|vor (?:etwa |ungefähr |circa |ca\. |rund )?[A-Za-zÄÖÜäöüß0-9]+ (?:Tagen?|Wochen?|Monaten?|Jahren?|Stunden?)|in (?:etwa |ungefähr )?[A-Za-zÄÖÜäöüß0-9]+ (?:Tagen?|Wochen?|Monaten?)|heute|gestern|morgen|früher\w*|damals|bisher|zuletzt|beim nächsten (?:Termin|Kontakt))(?![A-Za-zÄÖÜäöüß])/iu;
// Selbstkorrektur: „Entschuldigung“, „Korrektur“, „ich meine“, „nein,“ (Letzteres nur vor einer Seitenangabe).
const CORRECTION = /(?<![A-Za-zÄÖÜäöüß])(Entschuldigung|Korrektur|ich meine|nein(?=,))(?![A-Za-zÄÖÜäöüß])[,:]?\s*/giu;
const LABEL_SENTENCE = /^(erfundenes|synthetisches|fiktives)\s+(demo-)?diktat\b/iu;
const ARTICLE = /(?:^|\s)(der|die|das|des|dem|den|am|im|an|ein|eine|einer|eines|einem|einen|beim|zum|zur)\s+$/iu;
// Ein „normaler“ Befund (beschwerdefrei, unauffällig) widerspricht keiner Seitenangabe der Gegenseite.
const NORMAL = /(?<![A-Za-zÄÖÜäöüß])(beschwerdefrei|unauffällig|ohne befund|frei beweglich)(?![A-Za-zÄÖÜäöüß])/iu;
const REGIONS = [
  ['Handgelenk', /handgelenk/iu], ['Sprunggelenk', /sprunggelenk|(?<![A-Za-zÄÖÜäöüß])(osg|usg)(?![A-Za-zÄÖÜäöüß])/iu], ['Becken', /becken/iu], ['Ellenbogen', /ellenbogen|ellbogen/iu], ['Schulter', /schulter/iu],
  ['Hüfte', /hüft/iu], ['Knie', /knie/iu], ['Ferse', /ferse/iu], ['Hand', /(?<![A-Za-zÄÖÜäöüß])hand(?![A-Za-zÄÖÜäöüß])/iu], ['Fuß', /(?<![A-Za-zÄÖÜäöüß])fuß(?![A-Za-zÄÖÜäöüß])/iu],
  ['Lendenwirbelsäule', /lendenwirbel|lws/iu], ['Brustwirbelsäule', /brustwirbel|bws/iu], ['Halswirbelsäule', /halswirbel|hws/iu], ['Wirbelsäule', /wirbelsäule/iu], ['Ellenbogen', /olecranon/iu]
];

// Überschriften wie „Befund:“ setzen den Abschnitt für die folgenden Sätze.
const HEADINGS = [
  ['anlass', /^(anlass|vorstellungsgrund|vorstellungsanlass|grund der vorstellung)\s*:\s*/iu],
  ['anamnese', /^(anamnese|eigenanamnese|vorgeschichte)\s*:\s*/iu],
  ['befund', /^(befunde?|klinischer befund|untersuchungsbefund|untersuchung)\s*:\s*/iu],
  ['diagnose', /^(diagnosen?|einschätzung|beurteilung|ärztliche einschätzung)\s*:\s*/iu],
  ['leistung', /^(leistung(?:en)?(?: heute)?|maßnahmen(?: heute)?|durchgeführt)\s*:\s*/iu],
  ['procedere', /^(procedere|prozedere|weiteres vorgehen|vorgehen|empfehlung)\s*:\s*/iu],
  ['aufgabe', /^(aufgaben?|bitte an das team|für das team|an das team|an die anmeldung|an den empfang)\s*:\s*/iu]
];
const HINTS = [
  ['aufgabe', /(?<![A-Za-zÄÖÜäöüß])(bitte|team|anmeldung|empfang)(?![A-Za-zÄÖÜäöüß]).*(vereinbaren|anfordern|organisieren|mitgeben|schicken|senden|anrufen|erinnern|ausdrucken|eintragen|abstimmen)/iu],
  ['diagnose', /(?<![A-Za-zÄÖÜäöüß])(diagnose\w*|verdacht auf|v\. ?a\.|gesichert|ausgeschlossen|am ehesten|einschätzung)(?![A-Za-zÄÖÜäöüß])/iu],
  ['procedere', /(?<![A-Za-zÄÖÜäöüß])(wiedervorstellung|kontrolle in|kontrolltermin|procedere|prozedere|weiteres vorgehen|vereinbart|bei bedarf)(?![A-Za-zÄÖÜäöüß])/iu],
  ['befund', /(?<![A-Za-zÄÖÜäöüß])(druckschmerz\w*|beweglichkeit|erguss|schwellung|rötung|tastbar|klinisch|inspektion|palpation|gelenkspalt)(?![A-Za-zÄÖÜäöüß])/iu],
  ['anlass', /(?<![A-Za-zÄÖÜäöüß])(stellt sich vor|vorstellung|verlaufskontrolle|befundgespräch|erstvorstellung|kommt zur)(?![A-Za-zÄÖÜäöüß])/iu],
  ['anamnese', /(?<![A-Za-zÄÖÜäöüß])(berichtet|gibt an|angegeben|beschwerden|schmerzen|eigenangabe|verneint|erinnerlich)(?![A-Za-zÄÖÜäöüß])/iu]
];

// Leistungsbegriffe: Zuordnung zu SERVICE_KINDS (src/billing.mjs). Nur eindeutige Treffer zählen.
const SERVICE_SYNONYMS = [
  ['beratung-eingehend', /eingehende\w* beratung|beratung[^.]*eingehend/iu],
  ['beratung', /(?<![A-Za-zÄÖÜäöüß])beratung(?![A-Za-zÄÖÜäöüß])(?![^.]*eingehend)/iu, /eingehende\w* beratung/iu],
  ['eroerterung', /erörterung/iu],
  ['untersuchung-bewegungsorgane', /stütz- und bewegungsorgan|bewegungsorgane/iu],
  ['untersuchung-symptombezogen', /symptombezogene\w* untersuchung/iu],
  ['ganzkoerperstatus', /ganzkörperstatus/iu],
  ['neurologische-untersuchung', /neurologische\w* untersuchung/iu],
  ['sonographie-weitere-organe', /sonographie weiterer|weitere\w* (organe?|gelenke?)\w*[^.]*sonograph/iu],
  ['sonographie-gelenk', /sonograph|ultraschall|geschallt|(?<![A-Za-zÄÖÜäöüß])sono(?![A-Za-zÄÖÜäöüß])/iu, /sonographie weiterer|weitere\w* (organe?|gelenke?)|ultraschall\w*(behandlung|therapie)|therapeutische\w* ultraschall/iu],
  ['injektion-intraartikulaer', /intraartikulär|gelenkinjektion|(injektion|spritze|injiziert|gespritzt)\w*[^.,;]*\b(ins|in das|in den)\b[^.,;]*(gelenk|knie|schulter|hüft|sprunggelenk|ellenbogen)|(ins|in das)\s+(\S+\s+)?(knie|kniegelenk|schultergelenk|hüftgelenk|sprunggelenk|ellenbogengelenk|gelenk)\w*[^.,;]*(injiziert|gespritzt|injektion|spritze)/iu],
  ['injektion-subkutan-intramuskulaer', /subkutan|intramuskulär/iu],
  ['lokalanaesthesie', /lokalanästhesie|infiltrationsanästhesie|örtliche betäubung/iu],
  ['infiltration', /infiltration(?!sanästhesie)|infiltriert|umflutung|umflutet/iu, /infiltrationsanästhesie|lokalanästhesie/iu],
  ['punktion-gelenk', /punktion(?!s(stelle|ort|nadel))|punktiert|abpunktiert/iu],
  ['chirotherapie-wirbelsaeule', /(chirotherap|manualmedizin)[^.]*(wirbelsäule|lws|hws|bws)|(wirbelsäule|lws|hws|bws)[^.]*(chirotherap|manualmedizin)/iu],
  ['chirotherapie-extremitaet', /chirotherap|manualmedizin/iu, /wirbelsäule|lws|hws|bws/iu],
  ['roentgen-gelenk', /röntgen|geröntgt/iu],
  ['bescheinigung-kurz', /[Aa]rbeitsunfähigkeit|[Aa][Uu]-[Bb]escheinigung|[Bb]escheinigung|(?<![A-Za-zÄÖÜäöüß])AU(?![A-Za-zÄÖÜäöüß])/u],
  ['befundbericht', /befundbericht|arztbrief|schriftliche\w* bericht/iu],
  ['wundversorgung-klein', /wundversorgung|wundnaht/iu],
  ['verband', /verband(?!swechsel)/iu, /sprühverband|schnellverband/iu],
  ['arzt-patienten-kontakt', /arzt-patienten-kontakt|grundpauschale/iu]
];
const SERVICE_NOUN = /(?<![A-Za-zÄÖÜäöüß])(beratung|erörterung|untersuchung|sonographie\w*|sono|ultraschall\w*|injektion\w*|infiltration\w*|infiltriert|punktion(?!s(?:stelle|ort|nadel))\w*|punktiert|abpunktiert|spritze|gespritzt|geröntgt|geschallt|röntgen\w*|verband\w*|bescheinigung\w*|arbeitsunfähigkeit\w*|au|befundbericht\w*|arztbrief\w*|wundversorgung|chirotherap\w*|lokalanästhesie|stützverband|tapeverband)(?![A-Za-zÄÖÜäöüß])/iu;
const STATUS_WORDS = {
  besprochen: /(?<![A-Za-zÄÖÜäöüß])(besprochen|erläutert|aufgeklärt|angesprochen|diskutiert|erörtert)(?![A-Za-zÄÖÜäöüß])/iu,
  geplant: /(?<![A-Za-zÄÖÜäöüß])(geplant|vorgesehen|angemeldet|soll|sollen|folgt|vereinbart)(?![A-Za-zÄÖÜäöüß])/iu,
  erbracht: /(?<![A-Za-zÄÖÜäöüß])(durchgeführt|erfolgt|erfolgte|angelegt|angefertigt|erstellt|ausgestellt|verabreicht|injiziert|gespritzt|infiltriert|punktiert|abpunktiert|appliziert|gegeben|geröntgt|geschallt|sonographiert|vorgenommen|gemacht|untersucht)(?![A-Za-zÄÖÜäöüß])/iu
};
// Fenster von höchstens zwei Wörtern, endet an der Satzteilgrenze (KI-Review Abrechnung 1: „Keine Injektion heute, Sonographie …“).
export const NEGATED_BEFORE = /(?<![A-Za-zÄÖÜäöüß])(nicht|kein\w*)\s+(?:[^\s,;]+\s+){0,2}$/iu;
// „Röntgen nicht durchgeführt“ / „Injektion wurde nicht gegeben“: Verneinung bis zu drei Wörter nach der Leistung.
const NEGATED_AFTER_STATUS = /^\s*(?:\S+\s+){0,3}(nicht|keine?)\s+(?:\S+\s+){0,1}(durchgeführt|erfolgt|angefertigt|gegeben|verabreicht|injiziert|gemacht|angelegt|vorgenommen|punktiert|infiltriert)/iu;
const HISTORY = /(?<![A-Za-zÄÖÜäöüß])(gibt an|berichtet|laut patient\w*|nach angabe|eigenangabe|anamnestisch|extern\w*|auswärt\w*|beim hausarzt|vom hausarzt|in einer anderen praxis|andernorts|im krankenhaus|in der klinik|vorbefund\w*|früher|bereits vor|letzte[nms]? (woche|monat|jahr)|im vorjahr|vor (\d+|einem|einer|zwei|drei|vier|fünf|sechs|einigen|mehreren|wenigen) (tag|tagen|woche|wochen|monat|monaten|jahr|jahren))(?![A-Za-zÄÖÜäöüß])/iu;
const TODAY = /(?<![A-Za-zÄÖÜäöüß])(heute|aktuell durchgeführt|in der heutigen sitzung)(?![A-Za-zÄÖÜäöüß])/iu;
export const NEGATED_AFTER = /^\s+(?:\S+\s+){0,1}(nicht|kein\w*)(?![A-Za-zÄÖÜäöüß])/iu;

export function sidesIn(text) {
  const out = [];
  for (const [side, pattern] of SIDE_PATTERNS) {
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(text))) out.push({side, index: match.index, length: match[0].length});
  }
  return out.sort((a, b) => a.index - b.index);
}
const distinctSides = text => [...new Set(sidesIn(text).map(entry => entry.side))];
// Region nach der ersten Nennung im Text (nicht nach Listenreihenfolge); spezifischere Muster (Handgelenk vor Hand) gewinnen bei gleicher Stelle.
const regionOf = text => {
  let best = null;
  REGIONS.forEach(([name, pattern], order) => {
    const m = new RegExp(pattern.source, pattern.flags.replace('g', '')).exec(text);
    if (m && (!best || m.index < best.index || (m.index === best.index && order < best.order))) best = {name, index: m.index, order};
  });
  return best?.name ?? null;
};
const regionsIn = text => new Set(REGIONS.filter(([, pattern]) => pattern.test(text)).map(([name]) => name));

// Status eines Satzes über eine Leistung: Besprochenes und Geplantes vor Verneinung (z. B. „besprochen und
// noch nicht angefertigt“); ein Statuswort direkt nach „nicht“ zählt als verneint.
export function serviceStatus(text) {
  const positive = key => {
    const match = STATUS_WORDS[key].exec(text);
    if (!match) return null;
    if (NEGATED_BEFORE.test(text.slice(0, match.index))) return null;
    // Verneinung direkt nach dem Statuswort („soll nicht gemacht werden“) hebt es ebenfalls auf.
    if (NEGATED_AFTER.test(text.slice(match.index + match[0].length))) return null;
    return key;
  };
  const spoken = positive('besprochen') ?? positive('geplant');
  if (spoken) return spoken;
  const done = positive('erbracht');
  // Verneinung nur im engen Fenster um die Leistung (Runde 6, U1): „Sonographie durchgeführt, kein Erguss“ bleibt erbracht;
  // „keine Injektion“ ist verneint. Durchführungswort direkt nach „nicht“ („nicht durchgeführt“) prüft positive() bereits.
  const nouns = [...text.matchAll(new RegExp(SERVICE_NOUN.source, 'giu'))];
  const noun = nouns[0] ?? null;
  const negatedAt = m => NEGATED_BEFORE.test(text.slice(0, m.index)) || NEGATED_AFTER_STATUS.test(text.slice(m.index + m[0].length));
  const negatedCount = nouns.filter(negatedAt).length;
  // Gemischter Satz („Keine Injektion, aber eine Beratung durchgeführt“): auf Satzebene unklar; mapDictatedServices ordnet je Teil zu.
  if (negatedCount && negatedCount < nouns.length && done) return null;
  if (negatedCount) return 'verneint';
  // Extern, früher oder nur laut Angabe erbracht (U4): nie „heute erbracht“.
  if (done && HISTORY.test(text) && !TODAY.test(text)) return 'historisch';
  if (!done && NEGATION.test(text) && noun) return null;
  return done;
}

// Zuordnung einer diktierten Leistungsbezeichnung zu einem Leistungsschlüssel; nur eindeutig, sonst null.
export function mapDictatedService(label) {
  if (typeof label !== 'string' || !label.trim()) return null;
  const kinds = SERVICE_SYNONYMS.filter(([, pattern, exclude]) => pattern.test(label) && !(exclude && exclude.test(label))).map(([kind]) => kind);
  return kinds.length === 1 ? kinds[0] : null;
}

// Mehrere Leistungen in einem Satz (Runde 6, U3): Zerlegung an Komma, „und“, „sowie“, „anschließend“; je Teil höchstens ein
// Schlüssel. Status je Teil; fehlt ein Statuswort im Teil, gilt das des ganzen Satzes. Ergebnis [{kind, segment, status}].
const SEGMENT_SPLIT = /\s*(?:,|;|\bund\b|\bsowie\b|\baber\b|\banschließend\b|\bdanach\b)\s*/iu;
export function mapDictatedServices(label) {
  const text = String(label ?? '');
  if (!text.trim()) return [];
  const whole = serviceStatus(text);
  const single = mapDictatedService(text);
  const parts = text.split(SEGMENT_SPLIT).filter(x => x && x.trim());
  const wholeRegions = regionsIn(text);
  const out = [];
  for (const part of parts) {
    const kind = mapDictatedService(part);
    if (!kind || out.some(x => x.kind === kind)) continue;
    const own = serviceStatus(part);
    // Zeitbezug je Satzteil (KI-Review Abrechnung 2): „Röntgen vor drei Monaten, heute Sonographie durchgeführt“ – das Röntgen
    // erbt nie „erbracht“ vom Satz.
    const partHistory = HISTORY.test(part) && !TODAY.test(part);
    const status = own ?? (partHistory && (whole === 'erbracht' || whole === null) ? 'historisch' : whole ?? null);
    // Angaben je Satzteil (KI-Review Abrechnung 3); Region aus dem Satz nur, wenn der Satz genau eine nennt.
    const details = dictatedServiceDetails(part);
    if (!details.region && wholeRegions.size === 1) Object.assign(details, {region: [...wholeRegions][0]}, details.side ? {} : (s => (s.length === 1 ? {side: s[0]} : {}))(distinctSides(text)));
    out.push({kind, segment: part.trim(), status, details, ownStatus: Boolean(own)});
  }
  // Teile mit eigenem Status zählen für sich (gemischter Satz), sonst gilt der ganze Satz.
  if (out.length >= 2 || (out.length === 1 && out[0].ownStatus)) return out.map(({ownStatus, ...x}) => x);
  return single ? [{kind: single, segment: text.trim(), status: whole ?? null, details: dictatedServiceDetails(text)}] : out.map(({ownStatus, ...x}) => x);
}

// Dokumentierte Voraussetzungen, soweit sie wörtlich in der Bezeichnung stehen (Region, Seite).
export function dictatedServiceDetails(label) {
  const region = regionOf(String(label ?? ''));
  const sides = distinctSides(String(label ?? ''));
  // Ebenen (Röntgen) und Dauer, nur wenn wörtlich genannt (Runde 6, U6); nichts wird ergänzt.
  const value = String(label ?? '');
  const planes = /(zwei|2|beiden)\s+ebenen/iu.test(value) ? 2 : /(einer|eine|1)\s+ebene\b/iu.test(value) ? 1 : null;
  const duration = /(\d{1,3})\s*(min|minuten)\b/iu.exec(value);
  // Wörtlich genannte Merkmale, die eine Leistungslegende unterscheidet (Naht; beidseits bzw. mehrere Regionen).
  const suture = /naht|genäht|vernäht/iu.test(value);
  const bilateral = /(?<![A-Za-zÄÖÜäöüß])(beide[rn]?|beidseit\w*|bds)(?![A-Za-zÄÖÜäöüß])/iu.test(value) || regionsIn(value).size > 1 || sides.length > 1;
  return {...(region ? {region} : {}), ...(sides.length === 1 ? {side: sides[0]} : {}), ...(planes ? {planes} : {}), ...(duration ? {durationMinutes: Number(duration[1])} : {}),
    ...(suture ? {suture: true} : {}), ...(bilateral ? {bilateral: true} : {})};
}

// Status und Seite einer diktierten ärztlichen Aussage. `gesichert` nur bei ausdrücklicher Formulierung
// („gesichert“, „bestätigt“ oder Überschrift „Diagnose:“), nie aus Beschwerden; ohne Kennzeichen null.
export function mapDictatedFinding(text, {heading} = {}) {
  const value = String(text ?? '');
  const sides = distinctSides(value);
  const side = sides.length === 1 ? sides[0] : 'nicht dokumentiert';
  let status = null;
  if (/(?<![A-Za-zÄÖÜäöüß])(nicht gesichert|nicht bestätigt|nicht ausgeschlossen|nicht auszuschließen|nicht sicher ausgeschlossen)(?![A-Za-zÄÖÜäöüß])/iu.test(value) || UNCERTAIN.test(value)) status = 'verdacht';
  else if (/(?<![A-Za-zÄÖÜäöüß])(ausgeschlossen|kein hinweis auf|kein anhalt für|keine hinweise auf)(?![A-Za-zÄÖÜäöüß])/iu.test(value)) status = 'ausgeschlossen';
  else if (/(?<![A-Za-zÄÖÜäöüß])(anamnestisch|zustand nach|z\. ?n\.)(?![A-Za-zÄÖÜäöüß])/iu.test(value)) status = 'anamnestisch';
  else if (/(?<![A-Za-zÄÖÜäöüß])(gesichert|bestätigt)(?![A-Za-zÄÖÜäöüß])/iu.test(value)) status = 'gesichert';
  else if (/^diagnosen?$/iu.test(String(heading ?? '').trim()) && !NEGATION.test(value)) status = 'gesichert';
  return {status, side};
}

// ---------------------------------------------------------------- Strukturierung
// Sätze mit Positionen im Transkript; Abkürzungen („z. B.“, „ca.“, „V. a.“) trennen nicht.
function sentences(transcript) {
  const out = [];
  const abbreviation = /(?:^|\s)(z\. ?b|ca|bzw|dr|nr|v\. ?a|z\. ?n|ggf|evtl|bds|li|re|usw|etc)\.$/iu;
  let start = 0;
  const push = end => {
    let a = start;
    let b = end;
    while (a < b && /\s/.test(transcript[a])) a++;
    while (b > a && /\s/.test(transcript[b - 1])) b--;
    if (b > a) out.push([a, b]);
  };
  for (let i = 0; i < transcript.length; i++) {
    const char = transcript[i];
    if (char === '\n') { push(i); start = i + 1; continue; }
    if (!/[.!?;]/.test(char)) continue;
    const next = transcript[i + 1];
    if (next !== undefined && !/\s/.test(next)) continue;
    if (char === '.' && abbreviation.test(transcript.slice(Math.max(0, i - 6), i + 1))) continue;
    push(i + 1);
    start = i + 1;
  }
  push(transcript.length);
  return out;
}

function headingOf(sentence) {
  for (const [section, pattern] of HEADINGS) {
    const match = pattern.exec(sentence);
    if (match) return {section, length: match[0].length, word: match[1]};
  }
  return null;
}

const hintOf = sentence => {
  if (SERVICE_NOUN.test(sentence) && serviceStatus(sentence) && !/(?<![A-Za-zÄÖÜäöüß])(zeigt|ergibt|ergab)(?![A-Za-zÄÖÜäöüß])/iu.test(sentence)) return 'leistung';
  return HINTS.find(([, pattern]) => pattern.test(sentence))?.[0] ?? null;
};

// Wortlaut ohne den zurückgenommenen Teil einer Selbstkorrektur (nur Auslassung, keine Ergänzung).
function correctionWithin(text, offset) {
  CORRECTION.lastIndex = 0;
  const match = CORRECTION.exec(text);
  if (!match) return null;
  const before = text.slice(0, match.index);
  const after = text.slice(match.index + match[0].length);
  const beforeSides = sidesIn(before);
  const afterSides = sidesIn(after.slice(0, 60));
  const isNein = /^nein$/iu.test(match[1]);
  if (isNein && !(beforeSides.length && afterSides.length)) return null;
  let retractStart;
  let from;
  if (beforeSides.length && afterSides.length) {
    const last = beforeSides[beforeSides.length - 1];
    from = last.side;
    const article = ARTICLE.exec(before.slice(0, last.index));
    retractStart = article ? last.index - article[0].replace(/^\s/, '').length : last.index;
  } else {
    const trimmed = before.replace(/[\s,:;–-]+$/u, '');
    const cut = Math.max(trimmed.lastIndexOf(','), trimmed.lastIndexOf(':'), trimmed.lastIndexOf(';'));
    retractStart = cut >= 0 ? cut + 1 : Math.max(0, trimmed.lastIndexOf(' ', trimmed.lastIndexOf(' ') - 1) + 1);
    while (retractStart < trimmed.length && /\s/.test(trimmed[retractStart])) retractStart++;
    from = trimmed.slice(retractStart);
  }
  const retractEnd = before.replace(/[\s,:;–-]+$/u, '').length;
  const clean = `${text.slice(0, retractStart)}${after}`.replace(/\s{2,}/g, ' ').trim();
  return {from, sideCorrection: Boolean(beforeSides.length && afterSides.length), span: [offset + retractStart, offset + retractEnd], clean: clean.charAt(0).toLocaleUpperCase('de-DE') + clean.slice(1)};
}

const contradictionScope = new Set(['befund', 'diagnose', 'leistung']);

// Gemeinsame Nachbearbeitung (lokal und nach einem Modellaufruf): Zeitbezug, Seitenwidersprüche, Prüfliste.
export function finalizeStatements(transcript, statements) {
  const review = [];
  const list = statements.map((statement, index) => ({...statement, id: statement.id ?? `st-${index + 1}`, flags: [...(statement.flags ?? [])]}));
  for (const statement of list) {
    const wording = statement.clean ?? statement.text;
    if (statement.timeRef === undefined) statement.timeRef = TIME_REF.exec(wording)?.[0] ?? null;
    if (statement.section === 'leistung' && !statement.status) {
      statement.flags.push('status-unklar');
      review.push({statementId: statement.id, reason: 'Leistungsstatus (erbracht, besprochen, geplant, verneint) ist nicht eindeutig.'});
    }
    if (statement.flags.includes('mehrere-seiten')) review.push({statementId: statement.id, reason: 'Mehrere Seitenangaben in einer Aussage; Seite bitte prüfen.'});
    if (statement.flags.includes('modell-abweichung')) review.push({statementId: statement.id, reason: 'Das Modell weicht bei Verneinung, Unsicherheit oder Leistungsstatus von der lokalen Prüfung ab; bitte prüfen.'});
    if (statement.flags.includes('selbstkorrektur') && !statement.clean) review.push({statementId: statement.id, reason: 'Selbstkorrektur ohne eindeutige Ersetzung; Wortlaut bitte prüfen.'});
    // Erbrachte diagnostische Leistung ohne dokumentiertes Ergebnis (im Satz oder im folgenden Satz): Prüfhinweis.
    if (statement.section === 'leistung' && statement.status === 'erbracht' && DIAGNOSTIC.test(wording)) {
      const following = list[list.indexOf(statement) + 1];
      const context = `${wording} ${following ? (following.clean ?? following.text) : ''}`;
      if (!RESULT_WORDS.test(context)) {
        statement.flags.push('ergebnis-fehlt');
        review.push({statementId: statement.id, reason: 'Diagnostische Leistung ohne dokumentiertes Ergebnis; Befund bitte ergänzen oder bewusst offen lassen.'});
      }
    }
  }
  // Seite aus dem Kontext: Diagnose- oder Befundaussage ohne Seite, während die Aussagen davor genau eine Seite nennen.
  for (const statement of list) {
    if (!['diagnose', 'befund'].includes(statement.section) || statement.side) continue;
    const prior = list.slice(0, list.indexOf(statement)).filter(prev => ['anlass', 'befund', 'diagnose', 'anamnese'].includes(prev.section) && prev.side && ['rechts', 'links'].includes(prev.side));
    const sides = [...new Set(prior.map(prev => prev.side))];
    if (sides.length === 1) {
      statement.sideSuggested = sides[0];
      statement.flags.push('seite-aus-kontext');
      review.push({statementId: statement.id, reason: `Seite nicht im Satz genannt; aus dem Kontext: ${sides[0]} – bitte bestätigen oder ändern (keine stillschweigende Übernahme).`});
    }
  }
  // Seitenwiderspruch: zwei bejahende Aussagen derselben Region (Befund, Diagnose, Leistung) mit Gegenseite.
  const seen = [];
  for (const statement of list) {
    if (!contradictionScope.has(statement.section) || !['rechts', 'links'].includes(statement.side)) continue;
    const wording = statement.clean ?? statement.text;
    const region = regionOf(wording);
    if (!region || NORMAL.test(wording)) continue;
    const other = seen.find(prior => prior.region === region && prior.side !== statement.side);
    if (other) {
      statement.flags.push('seitenwiderspruch');
      review.push({statementId: statement.id, reason: `Seitenwiderspruch: ${region} ${statement.side}, in Aussage ${other.id} dagegen ${other.side}.`});
    }
    seen.push({id: statement.id, region, side: statement.side});
  }
  return {statements: list, review};
}

export function structureTranscript(transcript) {
  if (typeof transcript !== 'string' || !transcript.trim()) return {statements: [], review: []};
  const statements = [];
  let current = null;
  for (const [start, end] of sentences(transcript)) {
    let a = start;
    let sentence = transcript.slice(a, end);
    if (LABEL_SENTENCE.test(sentence)) continue;
    const heading = headingOf(sentence);
    if (heading) {
      current = heading.section;
      a += heading.length;
      sentence = transcript.slice(a, end);
      if (!sentence.trim()) continue;
    }
    // Selbstkorrektur über die Satzgrenze („… linkes Knie. Korrektur: rechtes Knie.“): die vorige Aussage wird ersetzt.
    CORRECTION.lastIndex = 0;
    const leading = CORRECTION.exec(sentence);
    const previous = statements[statements.length - 1];
    if (leading && leading.index === 0 && previous && previous.side && sidesIn(sentence).length) {
      const newSide = distinctSides(sentence)[0];
      previous.corrected = {from: previous.side, span: [...previous.span]};
      previous.side = newSide;
      previous.span = [previous.span[0], end];
      previous.text = transcript.slice(previous.span[0], end);
      delete previous.clean;
      if (!previous.flags.includes('selbstkorrektur')) previous.flags.push('selbstkorrektur');
      continue;
    }
    let section = heading ? heading.section : (hintOf(sentence) ?? current ?? 'anamnese');
    // Geplante oder besprochene Leistung unter „Procedere“ (Runde 6): als Leistung mit Status führen, Ziel bleibt der Plan.
    if (section === 'procedere' && SERVICE_NOUN.test(sentence) && ['geplant', 'besprochen'].includes(serviceStatus(sentence))) section = 'leistung';
    const flags = [];
    if (!heading && !hintOf(sentence) && !current) flags.push('abschnitt-unsicher');
    const correction = correctionWithin(sentence, a);
    const wording = correction ? correction.clean : sentence;
    const sides = distinctSides(wording);
    const side = sides.length === 1 ? sides[0] : null;
    if (sides.length > 1) flags.push('mehrere-seiten');
    if (correction) flags.push('selbstkorrektur');
    const negated = NEGATION.test(wording);
    const uncertain = UNCERTAIN.test(wording);
    if (negated) flags.push('verneinung');
    if (uncertain) flags.push('unsicher');
    const statement = {section, text: transcript.slice(a, end), span: [a, end], side, negated, uncertain, timeRef: TIME_REF.exec(wording)?.[0] ?? null, flags};
    if (heading) statement.heading = heading.word;
    if (section === 'leistung') {
      const status = serviceStatus(wording);
      if (status) statement.status = status;
    }
    if (correction) {
      statement.corrected = {from: correction.from, span: correction.span};
      statement.clean = correction.clean;
    }
    statements.push(statement);
  }
  return finalizeStatements(transcript, statements);
}

// Wortlaut einer Aussage für die Übernahme: ohne zurückgenommenen Teil, sonst das Zitat.
export const statementWording = statement => (statement?.clean ?? statement?.text ?? '').trim();

// Findet ein (whitespace-normalisiertes) Zitat im Transkript und liefert die Originalposition.
export function locateQuote(transcript, quote) {
  const words = String(quote ?? '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const pattern = new RegExp(words.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'u');
  const match = pattern.exec(transcript);
  return match ? [match.index, match.index + match[0].length] : null;
}

export const sidesOfText = distinctSides;
// Selbstkorrektur in einem Zitat (auch für Modellaussagen): {from, span, clean} oder null.
export const detectCorrection = (text, offset = 0) => {
  const found = correctionWithin(String(text ?? ''), offset);
  return found ? {from: found.from, span: found.span, clean: found.clean} : null;
};
export const isUncertain = text => UNCERTAIN.test(String(text ?? ''));
export const isNegated = text => NEGATION.test(String(text ?? ''));
// Für das Patientenportal (src/portal.mjs): dieselbe Erkennung von Region, Zeitangabe und Untersuchungswörtern.
export const regionOfText = text => regionOf(String(text ?? ''));
export const timeRefOf = text => String(text ?? '').match(TIME_REF)?.[0] ?? null;
export const mentionsDiagnostics = text => DIAGNOSTIC.test(String(text ?? ''));
export const isNormalStatement = text => NORMAL.test(String(text ?? ''));
