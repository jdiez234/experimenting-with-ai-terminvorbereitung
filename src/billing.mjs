// Regelbasierte Abrechnungsvorschläge und -prüfung für den synthetischen Prototyp. Reine Funktionen
// ohne DOM und ohne node:-Importe (auch im Browser genutzt). Breite der Suche (Kataloge) und Tiefe der
// Regelprüfung (manuelles Regel-Overlay) sind getrennt: ein auffindbarer Eintrag ist nicht geprüft.
// Vorschläge entstehen nur aus ausdrücklich als erbracht dokumentierten Leistungen; Diagnosen, Terminart
// oder Terminlänge belegen keine Leistung. Die Prüfung ersetzt keine fachliche Abrechnungsprüfung.
import {findCode as findEbm, items as ebmItems, meta as ebmMeta} from './catalogs/ebm.mjs';
import {findCode as findGoae, meta as goaeMeta} from './catalogs/goae.mjs';
import {availableSourceIds, encounterSources} from './clinical.mjs';
import {normalize, relatedEntries, searchCatalog} from './search.mjs';
import {catalogForRoute, contactRoute} from './registration.mjs';

// Kleinschreibung und Umlaute vereinheitlichen, ohne Stammformreduktion (für wörtliche Regionswörter).
const fold = text => String(text ?? '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim();
// Seiten- und Füllwörter zählen beim Abgleich eines KI-Funds mit dokumentierten Leistungen nicht.
const MATCH_STOPWORDS = new Set(['recht', 'link', 'beidseit', 'rechts', 'links', 'der', 'die', 'das', 'des', 'den', 'dem', 'ein', 'eine', 'eines', 'einer', 'und', 'mit', 'in', 'an', 'am', 'im', 'zur', 'zum', 'bei', 'nicht', 'dokumentiert', 'dauer']);

export const CATALOGS = Object.freeze(['EBM', 'GOÄ']);
export const GOAE_FACTOR_MIN = 1.0;
export const GOAE_FACTOR_MAX = 3.5;
export const GOAE_FACTOR_THRESHOLD = 2.3;
// Schwellenwerte für die Begründungspflicht (§ 12 Abs. 3 GOÄ i. V. m. § 5 Abs. 2 bis 4 GOÄ): 2,3fach allgemein; 1,8fach für die
// Abschnitte A, E und O; 1,15fach für Abschnitt M und Nr. 437. Höchstsätze 3,5 / 2,5 / 1,3. Quelle wie in src/handover.mjs
// (gesetze-im-internet.de, abgerufen 11.11.2026). KI-Review Abrechnung 4: Prüfung und Übergabe nutzen dieselben Grenzen.
export function goaeFactorLimits(entry) {
  if (entry?.section === 'M' || entry?.code === '437') return {threshold: 1.15, max: 1.3, basis: '§ 5 Abs. 4 GOÄ'};
  if (['A', 'E', 'O'].includes(entry?.section)) return {threshold: 1.8, max: 2.5, basis: '§ 5 Abs. 3 GOÄ'};
  return {threshold: GOAE_FACTOR_THRESHOLD, max: GOAE_FACTOR_MAX, basis: '§ 5 Abs. 2 GOÄ'};
}
const decimal = n => String(n).replace('.', ',');
export const TIERS = Object.freeze({
  A: 'Durch Dokumentation gestützt',
  B: 'Möglicherweise passend, Voraussetzungen offen',
  C: 'Ergänzende Prüffrage, ohne Nachweis einer Durchführung'
});
export const TIER_KEYS = Object.freeze(Object.keys(TIERS));
export const RESULT_MISSING_TEXT = 'Befund fehlt – ergänzen oder entfernen';
export const C_QUESTION = 'Wurde diese Leistung ebenfalls erbracht und dokumentiert?';
export const catalogMeta = catalog => (catalog === 'GOÄ' ? goaeMeta : catalog === 'EBM' ? ebmMeta : null);
// Runde 13 (L-05): Platzhalter für den Unfallweg. Keine Vorschläge, keine Positionen – im echten Betrieb über das PVS.
export const UV_PLACEHOLDER = Object.freeze({catalog: 'UV-GOÄ', available: false, flag: 'FLAG-CON-15', text: 'UV-GOÄ ist im Prototyp nicht enthalten – im echten Betrieb über das PVS (FLAG-CON-15).'});
export const catalogForInsurance = insurance => (insurance === 'PKV' ? 'GOÄ' : 'EBM');
// Ein Katalog je Kontakt (Runde 6, U11): Abrechnungsweg des Kontakts (eingefroren bzw. zum Termintag gültig), nicht das globale Merkmal.
// Server, Prüfung und Oberfläche nutzen dieselbe Funktion.
export const catalogForContact = (patient, appointment) => (appointment ? catalogForRoute(contactRoute(patient, appointment)) : catalogForInsurance(patient?.insurance));
export const findBillingCode = (catalog, code) => (catalog === 'GOÄ' ? findGoae(code) : catalog === 'EBM' ? findEbm(code) : null);

// Nicht geprüfte Regeln werden stets sichtbar ausgewiesen.
export const UNCHECKED_RULES = Object.freeze([
  'Quartalsbezogene Häufigkeiten über mehrere Besuche wurden nicht geprüft.',
  'Zeitbedingungen (Mindestdauer, Uhrzeiten) wurden nur geprüft, wo eine Dauer dokumentiert ist.',
  'GOÄ-Faktor: Schwelle und Höchstsatz je Abschnitt (§ 5 GOÄ) werden geprüft, ebenso ob eine Begründung vorliegt – ihr Inhalt nicht.',
  'Zielleistungsprinzip (z. B. Betäubung als Teil eines Eingriffs) ist nicht abgebildet; betroffene Positionen bleiben offen.',
  'Fachgruppenspezifische Genehmigungen, Qualifikationen und regionale Verträge wurden nicht geprüft.',
  'Behandlungsfall-, Krankheitsfall- und Sitzungsbezug über diesen Besuch hinaus wurden nicht geprüft.',
  'Besonderheiten der Videosprechstunde (Abschläge, Zuschläge) wurden nicht geprüft.'
]);

// Voraussetzungen, die aus dokumentierten Angaben (service.details) prüfbar sind. test() liefert
// true (dokumentiert erfüllt), false (dokumentiert nicht erfüllt) oder null (nicht dokumentiert).
const documented = value => value !== undefined && value !== null;
const INTRAARTICULAR_WORDS = /intraartikul|ins gelenk|in das gelenk|gelenkhöhle|gelenkinjektion|gelenkspritze/i;
const PREREQS = Object.freeze({
  duration10: {label: 'Mindestdauer 10 Minuten dokumentiert', test: d => (documented(d.durationMinutes) ? d.durationMinutes >= 10 : null)},
  duration20: {label: 'Mindestdauer 20 Minuten dokumentiert', test: d => (documented(d.durationMinutes) ? d.durationMinutes >= 20 : null)},
  organ: {label: 'Untersuchtes Organ bzw. Gelenk dokumentiert', test: d => (documented(d.region) || (documented(d.organs) && d.organs >= 1) ? true : null)},
  moreOrgans: {label: 'Weitere Organe (bis zu drei) dokumentiert', test: d => (documented(d.organs) ? d.organs > 1 : null)},
  region: {label: 'Körperregion dokumentiert', test: d => (documented(d.region) ? true : null)},
  side: {label: 'Seite dokumentiert', test: d => (documented(d.side) ? true : null)},
  age: {label: 'Alter der Person dokumentiert', test: (d, ctx) => (Number.isInteger(ctx.age) ? true : null)},
  // „Spritze ins Knie“ lässt offen, ob intraartikulär (GOÄ 255) oder peri-/paraartikulär (267): nur ein ausdrückliches Wort erfüllt die Legende.
  applikationsart: {label: 'Applikationsart „intraartikulär“ ausdrücklich dokumentiert (sonst peri-/paraartikulär möglich)', test: (d, ctx, service) => (INTRAARTICULAR_WORDS.test(`${service?.label ?? ''} ${service?.quote ?? ''}`) ? true : null)},
  // „Verbandwechsel“: ob der Verband gesondert berechnungsfähig ist (z. B. nach einem Eingriff), steht nicht im Projekt.
  // Legende 800 „Eingehende neurologische Untersuchung“; die orientierende gehört laut Bestimmung zu Nr. 8 zum Ganzkörperstatus.
  eingehendNeuro: {label: 'Eingehende (nicht nur orientierende) neurologische Untersuchung dokumentiert', test: (d, ctx, service) => (/orientierend/i.test(service?.label ?? '') ? false : /eingehend/i.test(service?.label ?? '') ? true : null)},
  // Anmerkung zu 75: Befundmitteilung oder einfacher Befundbericht ist mit der zugrunde liegenden Leistung abgegolten.
  ausfuehrlich: {label: 'Ausführlicher (nicht einfacher) Befundbericht dokumentiert', test: (d, ctx, service) => (/ausführlich|ausfuehrlich/i.test(service?.label ?? '') ? true : null)},
  // EBM: im Ausschnitt 01600 „Ärztlicher Bericht nach Untersuchung“ und 01601 „Individueller Arztbrief“ – Art des Schreibens ärztlich wählen.
  berichtsart: {label: 'Art des Schreibens (Bericht nach Untersuchung 01600 oder individueller Arztbrief 01601) ärztlich wählen', test: (d, ctx, service) => (/arztbrief/i.test(service?.label ?? '') ? true : null)},
  // Zielleistungsprinzip ist im Prototyp nicht abgebildet (docs/CATALOGS.md): Betäubung neben einem Eingriff bleibt offen.
  zielleistung: {label: 'Lokalanästhesie ggf. Bestandteil der Zielleistung (Injektion, Punktion, Wundversorgung) – nicht geprüft', test: (d, ctx) => (ctx.withProcedure ? null : true)},
  // Verbandart (KI-Review fachärztlich MO11): Tape, Schiene, stabilisierender Verband – Legenden 200, 204, 210 unterscheiden sich.
  verbandart: {label: 'Verbandart laut Legende wählen (200 Verband, 204 stabilisierender Verband, 210 kleiner Schienenverband); Schnellverband ausgenommen', test: (d, ctx, service) => (/tape|schiene|rucksack|stabilisier|gilchrist|desault|pflaster/i.test(service?.label ?? '') ? null : true)},
  // „Mobilisation“ ist nicht „Eingriff“: 3305 Wirbelsäulenmobilisierung vs. 3306 Eingriff an der Wirbelsäule.
  chiroArt: {label: 'Eingriff (3306) oder Mobilisierung (3305) laut Dokumentation wählen', test: (d, ctx, service) => (/mobilis/i.test(service?.label ?? '') ? null : true)},
  // Becken: 5030 nennt Teile, 5040 die Beckenübersicht – Art der Aufnahme wählen.
  beckenArt: {label: 'Beckenübersicht (5040) oder Teilaufnahme (5030) laut Dokumentation wählen', test: (d) => (/becken/i.test(String(d.region ?? '')) ? null : true)},
  verbandEigenstaendig: {label: 'Verbandwechsel: gesonderte Berechnungsfähigkeit (z. B. nach Eingriff) ärztlich prüfen', test: (d, ctx, service) => (/wechsel/i.test(service?.label ?? '') ? null : true)},
  complete: {label: 'Vollständige Untersuchung des Organsystems dokumentiert (nicht nur regional)', test: d => (documented(d.complete) ? d.complete === true : null)},
  // Röntgenlegenden „jeweils in zwei Ebenen“ (GOÄ 5010/5020/5030/5100/5105): eine Ebene erfüllt die Legende nicht (U6).
  // Beckenübersicht (5040) ist keine Legende „in zwei Ebenen“; dort entscheidet die Art der Aufnahme (beckenArt).
  twoPlanes: {label: 'Aufnahme in zwei Ebenen dokumentiert', test: d => (/becken/i.test(String(d.region ?? '')) ? true : documented(d.planes) ? d.planes >= 2 : null)}
});

// Leistungsschlüssel des Prototyps mit Katalogzuordnung. Nur orthopädisch-organisatorische Zuordnungen
// gängiger Leistungen; keine Abrechnungsempfehlung. Codes, die der geladene Katalog nicht enthält,
// werden still übergangen (der Eintrag erscheint dann als „ohne Katalogzuordnung“).
export const SERVICE_KINDS = Object.freeze({
  'arzt-patienten-kontakt': {label: 'Persönlicher Arzt-Patienten-Kontakt (Grundpauschale)', ebm: ['18210', '18211', '18212'], goae: ['1'], prerequisites: {ebm: ['age']}},
  'beratung': {label: 'Beratung', ebm: [], goae: ['1'], prerequisites: {}},
  'beratung-eingehend': {label: 'Eingehende Beratung (mindestens 10 Minuten)', ebm: [], goae: ['3'], prerequisites: {goae: ['duration10']}},
  'eroerterung': {label: 'Erörterung (mindestens 20 Minuten)', ebm: [], goae: ['34'], prerequisites: {goae: ['duration20']}},
  'untersuchung-symptombezogen': {label: 'Symptombezogene Untersuchung', ebm: [], goae: ['5'], prerequisites: {}},
  'untersuchung-bewegungsorgane': {label: 'Untersuchung der Stütz- und Bewegungsorgane', ebm: [], goae: ['7'], prerequisites: {goae: ['complete']}},
  'ganzkoerperstatus': {label: 'Ganzkörperstatus', ebm: [], goae: ['8'], prerequisites: {}},
  'neurologische-untersuchung': {label: 'Eingehende neurologische Untersuchung', ebm: [], goae: ['800'], prerequisites: {goae: ['eingehendNeuro']}},
  'sonographie-gelenk': {label: 'Sonographie eines Gelenks/Organs', ebm: ['33050'], goae: ['410'], prerequisites: {goae: ['organ'], ebm: ['organ']}},
  'sonographie-weitere-organe': {label: 'Sonographie weiterer Organe im Anschluss', ebm: [], goae: ['420'], prerequisites: {goae: ['moreOrgans']}},
  'injektion-intraartikulaer': {label: 'Intraartikuläre Injektion', ebm: [], goae: ['255'], prerequisites: {goae: ['region', 'applikationsart']}},
  'injektion-subkutan-intramuskulaer': {label: 'Subkutane oder intramuskuläre Injektion', ebm: [], goae: ['252'], prerequisites: {}},
  // Legenden 267 (eine Körperregion) und 268 (mehrere Körperregionen, auch eine Körperregion beidseitig).
  'infiltration': {label: 'Medikamentöse Infiltrationsbehandlung', ebm: [], goae: ['267'], prerequisites: {goae: ['region']}, resolve: details => ({ebm: [], goae: details?.bilateral ? ['268'] : ['267']})},
  // EBM-Zuordnung der Gelenkpunktion (Punktion I/II) ist nicht verifiziert und bleibt offen.
  // Zuordnung nach den GOÄ-Legenden (U6): 301 Ellenbogen-, Knie- oder Wirbelgelenk; 302 Schulter- oder Hüftgelenk; 300 übrige Gelenke.
  // EBM 02340/02341 heißen im Ausschnitt nur „Punktion I/II“; ohne Leistungslegende keine Zuordnung. Die Leistung bleibt
  // als „erbracht, ohne Katalogzuordnung“ sichtbar (billingProposal.unmapped), die Suche findet beide Positionen.
  'punktion-gelenk': {label: 'Punktion eines Gelenks', ebm: [], goae: [], prerequisites: {goae: ['region']}, resolve: details => {
    const region = fold(String(details?.region ?? ''));
    if (!region) return {ebm: [], goae: []};
    const goae = /knie|ellenbog|wirbel|lws|hws|bws/.test(region) ? ['301'] : /schulter|hueft/.test(region) ? ['302'] : ['300'];
    return {ebm: [], goae};
  }},
  'lokalanaesthesie': {label: 'Infiltrationsanästhesie kleiner Bezirke', ebm: ['02360'], goae: ['490'], prerequisites: {goae: ['zielleistung'], ebm: ['zielleistung']}},
  'chirotherapie-wirbelsaeule': {label: 'Chirotherapeutischer Eingriff an der Wirbelsäule', ebm: ['30201'], goae: ['3306'], prerequisites: {goae: ['chiroArt']}},
  'chirotherapie-extremitaet': {label: 'Manualmedizinischer Eingriff an Extremitätengelenken', ebm: ['30200'], goae: [], prerequisites: {goae: ['region'], ebm: ['region']}},
  // Röntgen: Zuordnung über die dokumentierte Körperregion (amtliche Legenden der Skelettaufnahmen); ohne Region keine Zuordnung.
  'roentgen-gelenk': {label: 'Röntgen eines Skelettabschnitts in zwei Ebenen', ebm: [], goae: [], prerequisites: {goae: ['region', 'twoPlanes', 'beckenArt'], ebm: ['region']}, resolve: details => {
    // Ohne Stammformreduktion (fold), damit die Regionswörter der amtlichen Legenden wörtlich erkannt werden.
    const region = fold(String(details?.region ?? ''));
    if (!region) return {ebm: [], goae: []};
    // GOÄ nach den Legenden 5010 (Finger/Zehen), 5020 (Handgelenk, Mittelhand, Sprunggelenk, Fußwurzel, Mittelfuß, Kniescheibe), 5030 (lange Röhrenknochen, große Gelenke).
    let goae = [];
    if (/halswirbel|hws/.test(region)) goae = ['5100'];
    else if (/lendenwirbel|brustwirbel|lws|bws/.test(region)) goae = ['5105'];
    else if (/finger|zeh/.test(region)) goae = ['5010'];
    else if (/handgelenk|mittelhand|sprunggelenk|fusswurzel|mittelfuss|kniescheib/.test(region)) goae = ['5020'];
    else if (/becken/.test(region)) goae = ['5040', '5030'];
    else if (/oberarm|unterarm|ellenbog|oberschenkel|unterschenkel|knie|hand|fuss|schulter|schluesselbein|kreuzbein|hueft/.test(region)) goae = ['5030'];
    // EBM nach den Kurzlegenden 34231 (Schulter/Schultergürtel), 34232 (Hand, Fuß), 34233 (Extremitäten), 34234 (Becken); Übriges bleibt offen.
    let ebm = [];
    if (/wirbel|lws|hws|bws/.test(region)) ebm = ['34221'];
    else if (/schulter|schluesselbein/.test(region)) ebm = ['34231'];
    else if (/finger|zeh|handgelenk|mittelhand|fusswurzel|mittelfuss|\bhand\b|\bfuss\b/.test(region)) ebm = ['34232'];
    else if (/oberarm|unterarm|ellenbog|oberschenkel|unterschenkel|knie|sprunggelenk/.test(region)) ebm = ['34233'];
    else if (/becken/.test(region)) ebm = ['34234'];
    return {ebm, goae};
  }},
  'bescheinigung-kurz': {label: 'Kurze Bescheinigung (z. B. Arbeitsunfähigkeit)', ebm: [], goae: ['70'], prerequisites: {}},
  'befundbericht': {label: 'Ausführlicher schriftlicher Befundbericht', ebm: ['01601'], goae: ['75'], prerequisites: {goae: ['ausfuehrlich'], ebm: ['berichtsart']}},
  'verwaltungskomplex': {label: 'Verwaltungskomplex', ebm: ['01430'], goae: [], prerequisites: {}},
  // Legende 2001 „einschließlich Naht“, Kurzlegende 02301 „mittels Naht“: nur wenn die Naht wörtlich dokumentiert ist.
  'wundversorgung-klein': {label: 'Kleinchirurgischer Eingriff / primäre Wundversorgung', ebm: ['02300'], goae: ['2000'], prerequisites: {goae: ['region']},
    resolve: details => (details?.suture ? {ebm: ['02301'], goae: ['2001']} : {ebm: ['02300'], goae: ['2000']})},
  'verband': {label: 'Verband (ohne Schnell- und Sprühverbände)', ebm: [], goae: ['200'], prerequisites: {goae: ['region', 'verbandEigenstaendig', 'verbandart']}}
});
export const SERVICE_KIND_KEYS = Object.freeze(Object.keys(SERVICE_KINDS));

const codesOf = (service, catalog) => {
  const explicit = (catalog === 'GOÄ' ? service.goae : service.ebm) ?? [];
  if (explicit.length) return {codes: [...explicit], basis: 'Code bei der dokumentierten Leistung hinterlegt'};
  const kind = service.kind ? SERVICE_KINDS[service.kind] : null;
  if (!kind) return {codes: [], basis: null};
  if (typeof kind.resolve === 'function') {
    const resolved = kind.resolve(service.details ?? {});
    return {codes: [...(catalog === 'GOÄ' ? resolved.goae : resolved.ebm)], basis: `Zuordnung über Leistungsschlüssel „${kind.label}“ und die dokumentierte Region`};
  }
  return {codes: [...(catalog === 'GOÄ' ? kind.goae : kind.ebm)], basis: `Zuordnung über Leistungsschlüssel „${kind.label}“`};
};

const correctionMap = corrections => new Map((Array.isArray(corrections) ? corrections : []).map(c => [c.serviceId, c]));

// Leistungen des Falls plus diktierte Leistungen dieses Termins (applyDictation). Eine diktierte Leistung
// trägt keine festen Codes; die Zuordnung erfolgt ausschließlich über `kind` (SERVICE_KINDS), Nachweis ist `ref`.
export function caseServices(patient, appointment) {
  const dictated = (appointment?.dictatedServices ?? []).filter(entry => entry && typeof entry.id === 'string' && typeof entry.ref === 'string').map(entry => ({
    id: entry.id, label: entry.segment ?? entry.label, quote: entry.label, status: entry.status, sourceId: entry.ref, ebm: [], goae: [], dictated: true, ...(entry.conflict ? {conflict: entry.conflict} : {}),
    ...(entry.kind ? {kind: entry.kind} : {}), ...(entry.details ? {details: {...entry.details}} : {}), ...(entry.resultMissing ? {resultMissing: true} : {})
  }));
  // Nur Leistungen dieses Kontakts: Leistungen mit Quelle eines anderen (früheren) Kontakts entfallen.
  const own = new Set(encounterSources(patient, appointment).map(source => source.id));
  const foreign = new Set((patient?.sources ?? []).map(source => source.id).filter(sourceId => !own.has(sourceId)));
  return [...(patient?.services ?? []).filter(service => !foreign.has(service.sourceId)), ...dictated];
}

// Alle strukturierten Leistungen des Falls mit Verfügbarkeit, Korrektur und Katalogzuordnung.
// Quellen, die keine ärztlich erbrachte Leistung belegen (U5): Patientenangaben und Vorgeschichte.
const NON_EVIDENCE_SOURCES = new Set(['intake', 'history', 'portal']);
export function documentedServices(patient, appointment, {catalog = catalogForContact(patient, appointment), corrections} = {}) {
  const available = new Set(availableSourceIds(patient, appointment));
  const corrected = correctionMap(corrections);
  const sourceType = id => (patient?.sources ?? []).find(x => x.id === id)?.type ?? (String(id).startsWith('dictation:') ? 'dictation' : null);
  return caseServices(patient, appointment).map(service => {
    const correction = corrected.get(service.id) ?? null;
    const {codes} = codesOf(service, catalog);
    const fromPatient = NON_EVIDENCE_SOURCES.has(sourceType(service.sourceId));
    // Patientenangabe oder Vorgeschichte: höchstens „historisch“, nie „erbracht“ (keine ärztlich erbrachte Leistung).
    const effectiveStatus = correction?.verdict === 'nicht erbracht' ? 'verneint' : fromPatient && service.status === 'erbracht' ? 'historisch' : service.status;
    return {
      service, status: service.status, effectiveStatus, available: available.has(service.sourceId), correction,
      codes: codes.filter(code => findBillingCode(catalog, code)), mapped: codes.some(code => findBillingCode(catalog, code)), sourceType: sourceType(service.sourceId), fromPatient, conflict: service.conflict ?? null
    };
  });
}

function prerequisiteState(entry, service, kindKey, catalog, ctx) {
  const kind = kindKey ? SERVICE_KINDS[kindKey] : null;
  const keys = kind ? (kind.prerequisites[catalog === 'GOÄ' ? 'goae' : 'ebm'] ?? []) : [];
  const details = service.details ?? {};
  const met = [];
  const missing = [];
  let applies = true;
  let ageMismatch = false;
  for (const key of keys) {
    const prereq = PREREQS[key];
    const result = prereq.test(details, ctx, service);
    if (result === true) met.push(prereq.label);
    else if (result === false) applies = false;
    else missing.push(prereq.label);
  }
  if (Number.isInteger(ctx.age)) {
    if (Number.isInteger(entry.ageMin) && ctx.age < entry.ageMin) { applies = false; ageMismatch = true; }
    if (Number.isInteger(entry.ageMax) && ctx.age > entry.ageMax) { applies = false; ageMismatch = true; }
    if (applies && (Number.isInteger(entry.ageMin) || Number.isInteger(entry.ageMax))) met.push('Altersgrenze der Position erfüllt');
  } else if (Number.isInteger(entry.ageMin) || Number.isInteger(entry.ageMax)) missing.push('Alter der Person (Altersgrenze der Position)');
  // Die Regeltiefe der Position ist keine Dokumentationsvoraussetzung; sie wird getrennt (ruleDepth, Regelprüfung) ausgewiesen.
  return {applies, met, missing, ageMismatch};
}

const tokens = text => new Set((normalize(text).tokens ?? normalize(text)).filter(t => !MATCH_STOPWORDS.has(t) && t.length > 2));
const overlap = (a, b) => {
  const ta = tokens(a);
  const tb = tokens(b);
  if (!ta.size || !tb.size) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return shared / Math.min(ta.size, tb.size);
};
// Eindeutige Zuordnung eines Funds zu genau einer dokumentierten Leistung: beste Überschneidung ≥ 0,6 und klar vor der zweitbesten.
function uniqueMatch(docs, label) {
  const scored = docs.filter(doc => doc.available).map(doc => ({doc, score: overlap(doc.service.label, label)})).sort((a, b) => b.score - a.score);
  if (!scored.length || scored[0].score < 0.6) return null;
  if (scored.length > 1 && scored[1].score >= scored[0].score) return null;
  return scored[0].doc;
}

// Vorschläge in drei Stufen. options.corrections: ärztliche Korrekturen der Leistungsdokumentation;
// options.aiFindings: vom Modell aus den kanonischen Notizen gefundene Leistungsaussagen (ohne Codes).
export function suggestServices(patient, appointment, {catalog = catalogForContact(patient, appointment), corrections, aiFindings} = {}) {
  if (!CATALOGS.includes(catalog)) return [];
  const docs = documentedServices(patient, appointment, {catalog, corrections});
  const ctx = {age: Number.isInteger(patient?.age) ? patient.age : null,
    withProcedure: docs.some(d => d.effectiveStatus === 'erbracht' && ['injektion-intraartikulaer', 'injektion-subkutan-intramuskulaer', 'infiltration', 'punktion-gelenk', 'wundversorgung-klein'].includes(d.service.kind))};
  const out = [];
  const seen = new Set();
  let rank = 0;
  const push = suggestion => {
    // Je Ziffer höchstens ein Vorschlag (U9): weitere Nachweise derselben Ziffer werden angehängt, nicht als zweite Karte gezeigt.
    const same = out.find(x => x.code === suggestion.code && (x.tier === suggestion.tier || (x.tier !== 'C' && suggestion.tier !== 'C')));
    if (same) {
      if (suggestion.serviceId && !(same.alsoServiceIds ?? []).includes(suggestion.serviceId) && same.serviceId !== suggestion.serviceId) {
        same.alsoServiceIds = [...(same.alsoServiceIds ?? []), suggestion.serviceId];
        // Mehrfach dokumentiert (KI-Review Abrechnung 11): ohne hinterlegte Regel „einmal“ legt die Ärztin/der Arzt die Anzahl fest.
        const entry = findBillingCode(suggestion.catalog, suggestion.code);
        const once = entry?.perCase === 'einmal' || /je sitzung nur einmal/i.test(entry?.ruleNote ?? '');
        const note = `Mehrfach dokumentiert (${1 + same.alsoServiceIds.length} Nachweise) – Anzahl der Positionen ärztlich festlegen`;
        if (!once && same.tier !== 'C') { same.missing = [...(same.missing ?? []).filter(m => !/^Mehrfach dokumentiert/.test(m)), note]; same.tier = 'B'; }
      }
      return;
    }
    const key = `${suggestion.tier}|${suggestion.code}|${suggestion.serviceId ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({...suggestion, id: `sugg-${suggestion.tier}-${suggestion.code}-${suggestion.serviceId ?? 'frei'}`, rank: ++rank});
  };
  const notApplicable = [];
  const deniedCodes = new Set();
  for (const doc of docs) for (const code of doc.codes) if (doc.effectiveStatus === 'verneint') deniedCodes.add(code);

  // A/B aus erbrachten, vorliegenden, nicht korrigierten Leistungen.
  for (const doc of docs) {
    if (doc.effectiveStatus !== 'erbracht' || !doc.available) continue;
    const {basis} = codesOf(doc.service, catalog);
    for (const code of doc.codes) {
      const entry = findBillingCode(catalog, code);
      const state = prerequisiteState(entry, doc.service, doc.service.kind, catalog, ctx);
      // Nicht still verwerfen (U8): Voraussetzung laut Dokumentation nicht erfüllt → sichtbar als „nicht passend“ mit Grund.
      if (!state.applies) {
        notApplicable.push({code, title: entry.title, serviceId: doc.service.id, trigger: doc.service.label, reason: state.ageMismatch
          ? `Altersgrenze laut Kurzlegende nicht erfüllt (${ctx.age} Jahre).` : 'Dokumentierte Angaben erfüllen die Voraussetzungen dieser Position nicht (z. B. Ebenen, Vollständigkeit).'});
        // Passende Altersstufe derselben Gruppe laut Katalog (z. B. 18211 → 18212), nur als Vorschlag mit offener ärztlicher Bestätigung.
        if (state.ageMismatch && catalog === 'EBM' && entry.group) {
          for (const sibling of ebmItems.filter(x => x.group === entry.group && x.code !== code && x.section === entry.section && (Number.isInteger(x.ageMin) || Number.isInteger(x.ageMax))
            && !(Number.isInteger(x.ageMin) && ctx.age < x.ageMin) && !(Number.isInteger(x.ageMax) && ctx.age > x.ageMax))) {
            push({tier: 'B', catalog, code: sibling.code, title: sibling.title, serviceId: doc.service.id, trigger: doc.service.label, quote: doc.service.quote ?? null, sourceId: doc.service.sourceId,
              basis: `Hinterlegte Position ${code} passt nicht zur Altersgrenze; ${sibling.code} ist laut Kurzlegende die Altersstufe für ${ctx.age} Jahre`, met: ['Altersgrenze der Position erfüllt'],
              missing: [`Ersatz von ${code} durch ${sibling.code} ärztlich bestätigen`], conflictsWith: [...(sibling.excludes ?? [])], ruleDepth: sibling.ruleDepth ?? 'checked'});
          }
        }
        continue;
      }
      // Widersprüchliche Dokumentation (erbracht und verneint/historisch): kein A/B, sondern Prüffrage – Konflikt bleibt sichtbar (U10).
      if (doc.conflict) {
        push({tier: 'C', catalog, code, title: entry.title, serviceId: null, trigger: doc.service.label, quote: doc.service.quote ?? null, sourceId: doc.service.sourceId,
          basis: 'Dokumentation widersprüchlich: dieselbe Leistung ist als erbracht und als nicht erbracht bzw. früher/extern dokumentiert', met: state.met,
          missing: ['Widerspruch in der Dokumentation klären (erbracht oder nicht?)', ...state.missing], conflictsWith: [...(entry.excludes ?? [])],
          question: 'Die Dokumentation widerspricht sich. Wurde diese Leistung heute erbracht?', conflict: true, ruleDepth: entry.ruleDepth ?? 'checked'});
        continue;
      }
      const missing = state.missing;
      // R13 Schleife 1 (RA1-6): erbracht, aber ohne dokumentierten Befund → nie „belegt“, sondern Prüffrage (Stufe C).
      if (doc.service.resultMissing) {
        push({tier: 'C', catalog, code, title: entry.title, serviceId: doc.service.id, trigger: doc.service.label, quote: doc.service.quote ?? null, sourceId: doc.service.sourceId, basis, met: state.met,
          missing: [RESULT_MISSING_TEXT, ...missing], missingKey: 'befund', resultMissing: true, question: 'Befund fehlt – ergänzen oder Position entfernen?', conflictsWith: [...(entry.excludes ?? [])], ruleDepth: entry.ruleDepth ?? 'checked'});
        continue;
      }
      push({
        tier: missing.length ? 'B' : 'A', catalog, code, title: entry.title, serviceId: doc.service.id,
        trigger: doc.service.label, quote: doc.service.quote ?? null, sourceId: doc.service.sourceId, basis, met: state.met, missing,
        conflictsWith: [...(entry.excludes ?? [])], ruleDepth: entry.ruleDepth ?? 'checked'
      });
    }
  }
  // Mehrere Organe/Gelenke in einer Sitzung sonographiert (GOÄ 410 je Sitzung einmal): Legende 420 „bis zu drei weiteren
  // Organen im Anschluss an 410 bis 418, je Organ“ als Prüffrage – ob ein weiteres Gelenk als „Organ“ gilt, ist fachlich zu bestätigen.
  if (catalog === 'GOÄ') {
    const multiOrgan = x => (x.alsoServiceIds ?? []).length || docs.some(d => d.service.id === x.serviceId && ((d.service.details?.organs ?? 0) > 1 || d.service.details?.bilateral));
    for (const s0 of out.filter(x => x.tier !== 'C' && /^41[0-8]$/.test(x.code) && multiOrgan(x))) {
      const entry = findBillingCode(catalog, '420');
      if (!entry || out.some(x => x.code === '420')) continue;
      push({tier: 'C', catalog, code: '420', title: entry.title, serviceId: null, trigger: `${s0.code}: mehrere sonographierte Organe/Gelenke dokumentiert`, sourceId: null,
        basis: `Legende 420 (im Anschluss an 410–418, je weiteres Organ); ${s0.code} je Sitzung nur einmal`, met: [], missing: ['Ob das weitere Gelenk als weiteres Organ im Sinne von 420 gilt, fachlich bestätigen'],
        conflictsWith: [...(entry.excludes ?? [])], question: 'Weitere Leistungen prüfen: Ist für das zweite sonographierte Gelenk 420 zutreffend?', ruleDepth: entry.ruleDepth ?? 'checked'});
    }
  }
  const supported = new Set(out.map(s => s.code));

  // B aus Funden (KI oder Simulation): Katalogzuordnung lokal über die Suche. Ein Fund, der eindeutig einer
  // dokumentierten Leistung entspricht, ist durch deren Zuordnung bereits abgedeckt (A/B) oder – ohne Zuordnung
  // bzw. bei verneinter/korrigierter Leistung – kein Anlass für weitere Codes. Nur nicht zuordenbare Funde ergeben
  // höchstens einen Katalogtreffer, ohne Leistungsnachweis und mit der Begründung der Suche.
  for (const finding of Array.isArray(aiFindings) ? aiFindings : []) {
    if (finding?.status !== 'erbracht' || typeof finding.label !== 'string') continue;
    // Fund aus Patientenangaben oder Vorgeschichte belegt keine ärztlich erbrachte Leistung (KI-Review Abrechnung 5).
    if (finding.sourceId && NON_EVIDENCE_SOURCES.has((patient?.sources ?? []).find(x => x.id === finding.sourceId)?.type)) continue;
    const match = uniqueMatch(docs, finding.label);
    if (match) continue;
    const queryTerms = tokens(finding.label);
    const hits = searchCatalog(catalog, finding.label, {limit: 3}).filter(hit => !supported.has(hit.entry.code) && !deniedCodes.has(hit.entry.code));
    const best = hits.find(hit => queryTerms.size > 0 && new Set(hit.matchedTerms ?? []).size / queryTerms.size >= 0.5);
    if (!best) continue;
    const entry = best.entry;
    const source = finding.quote ? `KI-Fund aus den kanonischen Notizen: „${finding.quote}“` : `Simulierter Fund aus den vorliegenden Quellen: „${finding.label}“`;
    const missing = ['Katalogzuordnung des Funds ärztlich prüfen (Zuordnung lokal über die Suche)', 'Kein strukturierter Leistungsnachweis im Fall – Position bliebe ohne Nachweis'];
    if (entry.ruleDepth === 'none') missing.push('Regeln dieser Position sind nicht hinterlegt (nur auffindbar, nicht geprüft)');
    push({
      tier: 'B', catalog, code: entry.code, title: entry.title, serviceId: null,
      trigger: finding.label, sourceId: finding.sourceId ?? null, basis: source,
      met: [], missing, conflictsWith: [...(entry.excludes ?? [])], ruleDepth: entry.ruleDepth ?? 'checked', why: best.why
    });
  }

  // C: Prüffragen ohne Durchführungsnachweis – aus Katalogbeziehungen der A/B-Vorschläge und aus für
  // diesen Termin als geplant/besprochen dokumentierten Leistungen. Verneinte Leistungen erzeugen keine Frage.
  const abCodes = new Set(out.map(s => s.code));
  for (const doc of docs) {
    if (!['geplant', 'besprochen'].includes(doc.effectiveStatus) || !doc.available) continue;
    for (const code of doc.codes) {
      if (abCodes.has(code) || deniedCodes.has(code)) continue;
      const entry = findBillingCode(catalog, code);
      push({
        tier: 'C', catalog, code, title: entry.title, serviceId: null, trigger: doc.service.label, sourceId: doc.service.sourceId,
        basis: `Leistung ist für diesen Termin als ${doc.effectiveStatus} dokumentiert, nicht als erbracht`, met: [], missing: ['Durchführung und Dokumentation der Leistung'],
        conflictsWith: [...(entry.excludes ?? [])], question: C_QUESTION, ruleDepth: entry.ruleDepth ?? 'checked'
      });
    }
  }
  // Nur Beziehungen mit Regelgrundlage werden ungefragt als Prüffrage gezeigt; fachlich verwandte Einträge
  // liefert furtherChecks() auf Anforderung („Weitere Leistungen prüfen“).
  for (const suggestion of out.filter(s => s.tier !== 'C')) {
    const entry = findBillingCode(catalog, suggestion.code);
    for (const related of relatedEntries(catalog, suggestion.code, {limit: 6})) {
      if (!['voraussetzung', 'kombinierbar-laut-regel'].includes(related.relation)) continue;
      // Nur echte Voraussetzungen des Vorschlags (der Vorschlag setzt den verwandten Eintrag voraus). Einträge, die
      // ihrerseits den Vorschlag voraussetzen (Zuschläge, Anschlussleistungen), erscheinen nur auf Anforderung in
      // furtherChecks – nie ungefragt (kein Anreiz zu unbelegten Leistungen).
      if (related.relation === 'voraussetzung' && !(entry?.requires ?? []).includes(related.entry.code)) continue;
      const code = related.entry.code;
      if (abCodes.has(code) || deniedCodes.has(code) || out.some(s => s.tier === 'C' && s.code === code)) continue;
      push({
        tier: 'C', catalog, code, title: related.entry.title, serviceId: null, trigger: `${suggestion.code} ${suggestion.title}`, sourceId: null,
        basis: `${related.label} (${related.basis})`, met: [], missing: ['Durchführung und Dokumentation der Leistung'],
        conflictsWith: [...(related.entry.excludes ?? [])], question: C_QUESTION, ruleDepth: related.entry.ruleDepth ?? 'checked'
      });
    }
  }
  const order = {A: 0, B: 1, C: 2};
  const sorted = out.sort((a, b) => order[a.tier] - order[b.tier] || a.rank - b.rank).map((s, index) => ({...s, rank: index + 1}));
  Object.defineProperty(sorted, 'notApplicable', {value: notApplicable, enumerable: false});
  return sorted;
}

// Gesamtsicht der Vorschläge für die ärztliche Auswahl (Runde 6): A dokumentiert mit passendem Katalogkandidaten, B mögliche Position
// mit offener Voraussetzung, C Prüffragen; dazu sichtbar, was nicht vorgeschlagen wird und warum. Keine Prozente, keine Vergütungshöhe.
const NEXT_ACTION = {A: 'Übernehmen', B: 'Voraussetzung klären oder ergänzen, dann übernehmen', C: 'Prüfen, ob erbracht und dokumentiert'};
export function billingProposal(patient, appointment, {corrections, aiFindings} = {}) {
  const catalog = catalogForContact(patient, appointment);
  const route = appointment ? contactRoute(patient, appointment) : null;
  if (catalog === 'UV-GOÄ') return {catalog, catalogVersion: null, route, groups: {A: [], B: [], C: []}, notApplicable: [], unmapped: [], notSuggested: [], conflicts: [], placeholder: UV_PLACEHOLDER,
    noSuggestion: UV_PLACEHOLDER.text, ordering: null};
  const meta = catalogMeta(catalog);
  const docs = documentedServices(patient, appointment, {catalog, corrections});
  const raw = suggestServices(patient, appointment, {catalog, corrections, aiFindings});
  const suggestions = raw.map(s => ({...s, nextAction: s.conflict ? 'Widerspruch in der Dokumentation klären' : NEXT_ACTION[s.tier],
    nextActionKey: s.conflict ? 'resolve' : {A: 'take', B: 'clarify', C: 'check'}[s.tier]}));
  const unmapped = docs.filter(d => d.effectiveStatus === 'erbracht' && d.available && !d.mapped).map(d => ({serviceId: d.service.id, label: d.service.label,
    // Suchvorschlag: Bezeichnung des Leistungsschlüssels statt des ganzen Satzes (weniger lexikalische Fehltreffer).
    query: d.service.kind ? SERVICE_KINDS[d.service.kind]?.label.replace(/\s*\(.*\)$/, '') : d.service.label,
    hint: d.service.kind && !(catalog === 'GOÄ' ? SERVICE_KINDS[d.service.kind]?.goae : SERVICE_KINDS[d.service.kind]?.ebm)?.length && typeof SERVICE_KINDS[d.service.kind]?.resolve !== 'function'
      ? `Der ${catalog}-Ausschnitt des Prototyps enthält für diese Leistung keine hinterlegte Position.${catalog === 'EBM' ? ' Ob es eine Einzelposition gibt oder die Leistung Bestandteil einer Pauschale ist, ist fachlich zu klären.' : ''}` : null,
    reason: d.service.kind ? `Für „${SERVICE_KINDS[d.service.kind]?.label}“ ist im ${catalog}-Ausschnitt keine Zuordnung hinterlegt (z. B. fehlende Region) – Katalogsuche nutzen` : 'Leistung keinem Leistungsschlüssel zugeordnet – Katalogsuche nutzen'}));
  const notSuggested = docs.filter(d => d.effectiveStatus !== 'erbracht').map(d => ({serviceId: d.service.id, label: d.service.label, status: d.effectiveStatus,
    reason: d.fromPatient ? 'Patientenangabe bzw. Vorgeschichte – belegt keine ärztlich erbrachte Leistung' : {historisch: 'extern, früher oder laut Angabe erbracht – nicht heute', verneint: 'als nicht erbracht dokumentiert', geplant: 'nur geplant', besprochen: 'nur besprochen'}[d.effectiveStatus] ?? 'ohne eindeutigen Status – im Diktat prüfen'}));
  const conflicts = docs.filter(d => d.conflict).map(d => ({serviceId: d.service.id, label: d.service.label, status: d.effectiveStatus}));
  const groups = {A: suggestions.filter(s => s.tier === 'A'), B: suggestions.filter(s => s.tier === 'B'), C: suggestions.filter(s => s.tier === 'C')};
  return {catalog, catalogVersion: meta?.version ?? null, route, groups, notApplicable: raw.notApplicable ?? [], unmapped, notSuggested, conflicts, ...(catalog === 'UV-GOÄ' ? {placeholder: UV_PLACEHOLDER} : {}),
    noSuggestion: !groups.A.length && !groups.B.length ? 'Kein begründeter Vorschlag: Für diesen Kontakt ist keine erbrachte Leistung mit passender Katalogposition dokumentiert.' : null,
    ordering: 'Nach Belegstufe (A dokumentiert, B mit offener Voraussetzung, C Prüffrage), innerhalb nach Reihenfolge der Dokumentation – nicht nach Vergütung.'};
}

// „Weitere Leistungen prüfen“: Katalogbeziehungen zu den ausgewählten bzw. vorgeschlagenen Codes, gruppiert nach
// Art der Beziehung. Keine Durchführungsnachweise, keine Häufigkeitsaussagen („häufig gemeinsam“ gibt es nicht).
export function furtherChecks(catalog, codes, {patient, corrections, limit = 12} = {}) {
  if (!CATALOGS.includes(catalog)) return [];
  const selected = new Set((Array.isArray(codes) ? codes : []).filter(Boolean));
  const denied = new Set();
  if (patient) for (const doc of documentedServices(patient, null, {catalog, corrections})) if (doc.effectiveStatus === 'verneint') for (const code of doc.codes) denied.add(code);
  const out = [];
  const seen = new Set();
  const groupLabel = {voraussetzung: 'Voraussetzung laut Regel', 'kombinierbar-laut-regel': 'Laut geprüfter Regel gegebenenfalls kombinierbar', enthalten: 'Enthaltene Teilleistung (nicht gesondert)', ausschluss: 'Ausschluss laut Regel', verwandt: 'Fachlich verwandt – im Zusammenhang prüfen'};
  for (const code of selected) {
    for (const related of relatedEntries(catalog, code, {limit})) {
      const other = related.entry.code;
      if (selected.has(other) || seen.has(other)) continue;
      seen.add(other);
      // Richtung (KI-Review Abrechnung R18): Zuschläge und Anschlussleistungen setzen die Auswahl voraus – sie sind keine Voraussetzung
      // der Auswahl und stehen deshalb weiter unten.
      const reverse = related.relation === 'voraussetzung' && !(findBillingCode(catalog, code)?.requires ?? []).includes(other);
      out.push({
        code: other, title: related.entry.title, relation: reverse ? 'setzt-voraus' : related.relation, group: reverse ? 'Setzt die Auswahl voraus (Zuschlag oder Anschlussleistung) – nur wenn erbracht' : groupLabel[related.relation] ?? related.label, label: related.label, basis: related.basis,
        from: code, denied: denied.has(other), question: ['ausschluss', 'enthalten'].includes(related.relation) ? null : C_QUESTION, ruleDepth: related.entry.ruleDepth ?? 'checked'
      });
    }
  }
  const order = {voraussetzung: 0, 'kombinierbar-laut-regel': 1, verwandt: 2, 'setzt-voraus': 3, enthalten: 4, ausschluss: 5};
  return out.sort((a, b) => (order[a.relation] ?? 9) - (order[b.relation] ?? 9)).slice(0, limit);
}

// items: [{code, serviceId|null, factor?, catalog?, remark?, tier?}]; options: {patient, appointment, catalog, corrections}.
export function checkBilling(items, {patient, appointment, catalog, corrections} = {}) {
  const issues = [];
  const error = (text, code) => issues.push({level: 'error', ...(code ? {code} : {}), text});
  const warning = (text, code) => issues.push({level: 'warning', ...(code ? {code} : {}), text});
  const unchecked = (text, code) => issues.push({level: 'unchecked', ...(code ? {code} : {}), text});
  const list = Array.isArray(items) ? items : [];
  if (!Array.isArray(items)) error('Positionen fehlen oder sind ungültig.');
  if (!CATALOGS.includes(catalog)) error('Unbekannter Katalog.');
  // Erwarteter Katalog aus dem eingefrorenen Abrechnungsweg des Kontakts, sonst aus der Versicherung des Falls.
  const routeType = appointment ? contactRoute(patient, appointment).routeType : null;
  const expected = catalogForContact(patient, appointment);
  if (CATALOGS.includes(catalog) && catalog !== expected) error(`Katalog ${catalog} passt nicht zum Abrechnungsweg ${routeType ?? patient?.insurance ?? 'unbekannt'} (erwartet ${expected}).`);
  if (!list.length) warning('Keine Positionen erfasst.');

  const services = new Map(caseServices(patient, appointment).map(service => [service.id, service]));
  const corrected = correctionMap(corrections);
  const available = new Set(availableSourceIds(patient, appointment));
  const codes = list.map(item => item?.code);
  const age = Number.isInteger(patient?.age) ? patient.age : null;

  list.forEach(item => {
    const code = item?.code;
    if (item?.catalog && item.catalog !== catalog) error(`Position ${code} stammt aus ${item.catalog}, abgerechnet wird nach ${catalog}.`, code);
    const entry = findBillingCode(catalog, code);
    if (!entry) { error(`Code ${code} ist im ${catalog}-Katalog nicht enthalten.`, code); return; }
    // Leistung muss als erbracht dokumentiert und ihre Nachweisquelle vorhanden sein.
    const service = item.serviceId ? services.get(item.serviceId) : null;
    const correction = item.serviceId ? corrected.get(item.serviceId) : null;
    if (!item.serviceId) error(`${code}: keine dokumentierte Leistung zugeordnet (eine Bestätigung ersetzt den Leistungsnachweis nicht).`, code);
    else if (!service) error(`${code}: zugeordnete Leistung ist im Fall nicht dokumentiert.`, code);
    else if (correction?.verdict === 'nicht erbracht') error(`${code}: Leistung „${service.label}“ wurde ärztlich als nicht erbracht korrigiert.`, code);
    else if (service.status !== 'erbracht') error(`${code}: Leistung „${service.label}“ ist nur als ${service.status} dokumentiert, nicht als erbracht.`, code);
    else if (!available.has(service.sourceId)) error(`${code}: Nachweisquelle der Leistung liegt für diesen Termin noch nicht vor.`, code);
    else if (NON_EVIDENCE_SOURCES.has((patient?.sources ?? []).find(x => x.id === service.sourceId)?.type)) error(`${code}: Nachweis ist eine Patientenangabe bzw. Vorgeschichte – keine ärztlich erbrachte Leistung.`, code);
    else {
      const {codes: mapped} = codesOf(service, catalog);
      if (!mapped.includes(code)) error(`${code}: Code ist bei der Leistung „${service.label}“ nicht hinterlegt; die Leistung belegt diese Position nicht.`, code);
      else {
        const state = prerequisiteState(entry, service, service.kind, catalog, {age});
        if (!state.applies) error(`${code}: dokumentierte Angaben erfüllen die Voraussetzungen dieser Position nicht.`, code);
        for (const text of state.missing) warning(`${code}: Voraussetzung nicht dokumentiert – ${text}.`, code);
      }
    }
    if (service?.conflict) error(`${code}: Leistungsnachweis widersprüchlich – „${service.label}“ ist als erbracht und als nicht erbracht bzw. früher/extern dokumentiert. Erst klären, dann abrechnen.`, code);
    for (const excluded of entry.excludes ?? []) {
      if (codes.includes(excluded)) error(`${code} ist neben ${excluded} nicht berechnungsfähig.`, code);
    }
    for (const included of entry.includes ?? []) {
      if (codes.includes(included)) error(`${included} ist Bestandteil von ${code} und nicht gesondert berechnungsfähig.`, code);
    }
    // Positionen, die nur als einzige Leistung oder neben bestimmten Positionen berechnungsfähig sind (z. B. GOÄ 3).
    if (Array.isArray(entry.onlyWith)) {
      const others = codes.filter(other => other !== code && !entry.onlyWith.includes(other));
      if (others.length) error(`${code} ist nur als einzige Leistung oder neben ${entry.onlyWith.join(', ')} berechnungsfähig; daneben steht ${[...new Set(others)].join(', ')}.`, code);
    }
    const sameCode = list.filter(x => x?.code === code);
    const firstOfCode = list.indexOf(sameCode[0]) === list.indexOf(item);
    if (entry.perCase === 'einmal' && sameCode.length > 1 && firstOfCode) error(`${code} ist je Besuch nur einmal berechnungsfähig.`, code);
    else if (sameCode.length > 1 && firstOfCode && item.serviceId && sameCode.every(x => x.serviceId === item.serviceId)) error(`${code} ist mehrfach mit demselben Leistungsnachweis angesetzt; eine Leistung belegt nur eine Position.`, code);
    else if (sameCode.length > 1 && firstOfCode) warning(`${code} ist mehrfach angesetzt; eine Häufigkeitsregel ist für diese Position nicht hinterlegt (nicht geprüft).`, code);
    if (age !== null && Number.isInteger(entry.ageMin) && age < entry.ageMin) error(`${code}: Alter ${age} liegt unter der Altersgrenze (ab Beginn des ${entry.ageMin + 1}. Lebensjahres).`, code);
    if (age !== null && Number.isInteger(entry.ageMax) && age > entry.ageMax) error(`${code}: Alter ${age} liegt über der Altersgrenze (bis zum vollendeten ${entry.ageMax + 1}. Lebensjahr).`, code);
    if (entry.requires?.length && !entry.requires.some(required => codes.includes(required))) warning(`${code} setzt eine der Positionen ${entry.requires.join(', ')} voraus.`, code);
    if (entry.ruleDepth === 'none') unchecked(`${code}: keine Regeln hinterlegt – Ausschlüsse, Häufigkeiten und Voraussetzungen dieser Position sind ungeprüft.`, code);
    else if (entry.ruleDepth === 'partial') unchecked(`${code}: Regeln nur teilweise hinterlegt.`, code);
    if (item.remark !== undefined && item.remark !== null && (typeof item.remark !== 'string' || item.remark.length > 200)) error(`${code}: Rückfrage/Begründung darf höchstens 200 Zeichen haben.`, code);
    if (catalog === 'GOÄ') {
      if (item.factor === undefined || item.factor === null) warning(`${code}: kein Steigerungsfaktor angegeben.`, code);
      else if (typeof item.factor !== 'number' || item.factor < GOAE_FACTOR_MIN || item.factor > goaeFactorLimits(entry).max) error(`${code}: Faktor muss zwischen 1,0 und ${decimal(goaeFactorLimits(entry).max)} liegen (${goaeFactorLimits(entry).basis}).`, code);
      else if (item.factor > goaeFactorLimits(entry).threshold && !(typeof item.remark === 'string' && item.remark.trim())) error(`${code}: Faktor über ${decimal(goaeFactorLimits(entry).threshold)} ohne Begründung (Begründung ist erforderlich, ${goaeFactorLimits(entry).basis}).`, code);
      else if (item.factor > goaeFactorLimits(entry).threshold) unchecked(`${code}: Faktor über ${decimal(goaeFactorLimits(entry).threshold)} mit Begründung – Inhalt der Begründung nicht geprüft.`, code);
    } else if (item.factor !== undefined && item.factor !== null) error(`${code}: Steigerungsfaktoren gibt es nur in der GOÄ.`, code);
  });
  for (const text of UNCHECKED_RULES) unchecked(text);
  return {complete: !issues.some(issue => issue.level === 'error'), issues};
}
