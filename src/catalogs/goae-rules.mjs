// MANUELLES Regel-Overlay zur GOÄ und Aufbau der Katalogeinträge. Wird von der generierten Datei
// src/catalogs/goae.mjs geladen und in die amtlichen Positionen gemischt. Reine Funktionen, ohne node:-Importe.
//
// Die Regeln sind VERKÜRZT aus den Bestimmungen des Gebührenverzeichnisses übernommen und nicht
// vollständig (verified:false je Regel). Positionen ohne Overlay-Regel haben ruleDepth 'none':
// sie sind suchbar, werden aber nicht regelgeprüft. Analogbewertungen gibt es hier nicht.

const range = (from, to) => ({from, to});

// excludes/requires/includes/combinableWith dürfen Bereiche {from,to} enthalten (numerische Nummern,
// nur tatsächlich vorhandene Positionen werden übernommen).
const SONO_ORGAN = ['410', '411', '412', '413', '414', '415', '416', '417', '418'];
const SONO_DOPPLER = ['422', '423', '424'];
const sonoRules = Object.fromEntries([
  ...SONO_ORGAN.map(code => [code, {perCase: 'einmal', excludes: SONO_ORGAN.filter(c => c !== code), basis: 'Allgemeine Bestimmungen C.VI Nr. 2 und 3', ruleNote: 'Je Sitzung nur einmal; Nr. 410 bis 418 nicht nebeneinander. Das untersuchte Organ ist in der Rechnung anzugeben (nicht geprüft).'}]),
  ...SONO_DOPPLER.map(code => [code, {perCase: 'einmal', excludes: SONO_DOPPLER.filter(c => c !== code), basis: 'Allgemeine Bestimmungen C.VI Nr. 2 und 4'}])
]);
const injectionNote = {ruleNote: 'Nicht mehrfach berechnungsfähig, wenn anstelle einer Mischung mehrere Arzneimittel bei liegender Kanüle nacheinander verabreicht werden (nicht geprüft).', basis: 'Allgemeine Bestimmungen C.II'};

export const RULES = Object.freeze({
  ...sonoRules,
  ...Object.fromEntries(['252', '253', '254', '255', '256', '257', '258', '261'].map(code => [code, injectionNote])),
  '1': {perCase: 'einmal', excludes: ['3', '34'], ruleNote: 'Neben Leistungen der Abschnitte C bis O im Behandlungsfall nur einmal; an demselben Tag mehrfach nur bei Begründung (verkürzt).', basis: 'Allgemeine Bestimmungen B Nr. 2 und 3; Nr. 3; Nr. 34'},
  '3': {perCase: 'einmal', excludes: ['1', '34'], onlyWith: ['5', '6', '7', '8', '800', '801'], ruleNote: 'Nur als einzige Leistung oder neben Nr. 5, 6, 7, 8, 800 oder 801; Mindestdauer zehn Minuten (nicht geprüft).', basis: 'Bestimmung zu Nr. 3; Nr. 34'},
  '4': {perCase: 'einmal', excludes: ['30', '34', '801', '806', '807', '816', '817', '835'], basis: 'Bestimmung zu Nr. 4'},
  '5': {perCase: 'einmal', excludes: ['6', '7', '8'], basis: 'Bestimmung zu Nr. 5'},
  '6': {perCase: 'einmal', excludes: ['5', '7', '8'], basis: 'Bestimmung zu Nr. 6'},
  '7': {perCase: 'einmal', excludes: ['5', '6', '8'], basis: 'Bestimmung zu Nr. 7'},
  '8': {perCase: 'einmal', excludes: ['5', '6', '7', '800'], basis: 'Bestimmung zu Nr. 8'},
  '34': {perCase: 'einmal', excludes: ['1', '3', '4', '15', '30'], ruleNote: 'Innerhalb von 6 Monaten höchstens zweimal (nicht geprüft); Mindestdauer 20 Minuten (nicht geprüft).', basis: 'Bestimmung zu Nr. 34'},
  '420': {requires: ['410', '412', '413', '415', '417', '418'], ruleNote: 'Nur im Anschluss an Nr. 410 bis 418; höchstens dreimal je Sitzung (Häufigkeit nicht geprüft).', basis: 'Legende und Bestimmung zu Nr. 420'},
  '800': {excludes: ['8', '26', '825', '826', '830', '1400'], basis: 'Bestimmung zu Nr. 800'},
  '5035': {excludes: [range(5000, 5031), range(5037, 5121)], ruleNote: 'Je Skelettteil und Sitzung nur einmal (nicht geprüft).', basis: 'Bestimmung zu Nr. 5035'}
});

export const RULE_BASIS = 'Regel-Overlay (manuell, verkürzt)';

// Kategorien (Schlüssel wie CATEGORIES in src/search.mjs).
const KEYWORD_GROUPS = [
  [/chirotherap|chiroprakt/i, 'Chirotherapie', 'physikalisch-manuell'],
  [/arthroskop/i, 'Arthroskopie', 'operativ'],
  [/ultraschall|sonograph/i, 'Sonographie', 'bildgebung'],
  [/blutentnahme/i, 'Blutentnahme', 'sonstige'],
  [/infusion|transfusion/i, 'Infusion/Transfusion', 'sonstige'],
  [/injektion|infiltration/i, 'Injektion', 'injektion-punktion'],
  [/punktion/i, 'Punktion', 'injektion-punktion'],
  [/verband|gips|schiene/i, 'Verband', 'sonstige'],
  [/bescheinigung|zeugnis|gutachten/i, 'Bescheinigung', 'berichte-bescheinigungen'],
  [/bericht|brief/i, 'Bericht', 'berichte-bescheinigungen'],
  [/^zuschlag/i, 'Zuschlag', null]
];

const SUBSECTION_CLASS = {
  'B.I': ['Beratung/Untersuchung', 'beratung-untersuchung'],
  'B.II': ['Zuschlag', 'sonstige'],
  'B.III': ['Beratung/Untersuchung', 'beratung-untersuchung'],
  'B.IV': ['Visite/Besuch', 'beratung-untersuchung'],
  'B.V': ['Zuschlag', 'sonstige'],
  'B.VI': ['Bericht', 'berichte-bescheinigungen'],
  'B.VII': ['Todesfeststellung', 'sonstige'],
  'C.I': ['Verband', 'sonstige'],
  'C.II': ['Injektion', 'injektion-punktion'],
  'C.III': ['Punktion', 'injektion-punktion'],
  'C.IV': ['Kontrastmittel', 'bildgebung'],
  'C.V': ['Impfung/Testung', 'sonstige'],
  'C.VI': ['Sonographie', 'bildgebung'],
  'C.VII': ['Sonstige Leistung', 'sonstige'],
  'C.VIII': ['Zuschlag ambulante OP', 'operativ'],
  'L.XVI': ['Orthopädisch konservativ', 'physikalisch-manuell'],
  'O.I': ['Röntgen', 'bildgebung'],
  'O.II': ['Nuklearmedizin', 'bildgebung'],
  'O.III': ['MRT', 'bildgebung'],
  'O.IV': ['Strahlentherapie', 'sonstige']
};
const SECTION_CLASS = {
  B: ['Grundleistung', 'beratung-untersuchung'],
  C: ['Sonderleistung', 'sonstige'],
  D: ['Anästhesie', 'anaesthesie'],
  E: ['Physikalische Therapie', 'physikalisch-manuell'],
  L: ['Chirurgie/Orthopädie', 'operativ'],
  M: ['Labor', 'sonstige'],
  N: ['Histologie/Zytologie', 'sonstige'],
  P: ['Sektion', 'sonstige']
};

// Gruppe und Kategorie aus Abschnitt, Unterabschnitt und Leistungstext (heuristisch, nur für Suche und Filter).
export function classify({title, section, subsection}) {
  let [group, category] = SUBSECTION_CLASS[`${section}.${subsection}`] ?? SECTION_CLASS[section] ?? ['Gebietsbezogene Leistung', 'sonstige'];
  if (section === 'B' && (subsection === 'I' || subsection === 'III' || !subsection)) {
    if (/beratung|erörterung|gespräch/i.test(title)) group = 'Beratung';
    else if (/untersuchung|status/i.test(title)) group = 'Untersuchung';
  }
  const keyword = KEYWORD_GROUPS.find(([pattern]) => pattern.test(title));
  const imaging = section === 'O' || (section === 'C' && (subsection === 'IV' || subsection === 'VI'));
  // Abschnitt E (physikalisch-medizinisch): „Ultraschallbehandlung“ bleibt physikalische Therapie, keine Sonographie.
  if (keyword && !['D', 'E', 'M', 'N', 'P'].includes(section)) {
    const [, g, c] = keyword;
    if (g === 'Zuschlag') group = g;
    else if (!imaging || g === 'Sonographie') { group = g; if (c) category = c; }
  }
  return {group, category};
}

const expandCodes = (list, known) => (list ?? []).flatMap(item => {
  if (typeof item === 'string') return known.has(item) ? [item] : [];
  const out = [];
  for (const code of known) if (/^\d+$/.test(code) && Number(code) >= item.from && Number(code) <= item.to) out.push(code);
  return out.sort((a, b) => Number(a) - Number(b));
});

const freezeList = list => (list && list.length ? Object.freeze([...list]) : undefined);
const tagOf = text => String(text).toLowerCase();

// Baut den eingefrorenen Katalog aus Metadaten, Gliederung und Zeilen der generierten Datei.
export function buildCatalog(rawMeta, outline, rows) {
  const known = new Set(rows.map(row => row[0]));
  const sectionTitle = Object.fromEntries(outline.map(s => [s.key, `${s.key}. ${s.title}`]));
  const subsectionTitle = Object.fromEntries(outline.flatMap(s => s.subsections.map(sub => [`${s.key}.${sub.key}`, `${sub.key}. ${sub.title}`])));
  const provenance = Object.freeze({verified: Boolean(rawMeta.verified), url: rawMeta.source, retrievedAt: rawMeta.retrievedAt, stand: rawMeta.version});
  const items = rows.map(([code, title, points, section, subsection, note, context]) => {
    const rule = RULES[code];
    const {group, category} = classify({title, section, subsection});
    const entry = {
      code, title, system: 'GOÄ', section, sectionTitle: sectionTitle[section],
      ...(subsection ? {subsection, subsectionTitle: subsectionTitle[`${section}.${subsection}`]} : {}),
      ...(context ? {context} : {}),
      group, category,
      tags: Object.freeze([...new Set([tagOf(group), ...(rule?.tags ?? [])])]),
      ...(Number.isFinite(points) ? {points} : {}),
      ...(note ? {note} : {}),
      // 'checked' = Ausschlüsse, Voraussetzungen oder Häufigkeit hinterlegt; 'partial' = nur Hinweis; 'none' = nur Suche.
      ruleDepth: !rule ? 'none' : (rule.excludes || rule.requires || rule.perCase || rule.includes) ? 'checked' : 'partial',
      demo: false,
      provenance
    };
    if (rule) {
      const excludes = freezeList(expandCodes(rule.excludes, known).filter(c => c !== code));
      const requires = freezeList(expandCodes(rule.requires, known));
      const includes = freezeList(expandCodes(rule.includes, known));
      const combinableWith = freezeList(expandCodes(rule.combinableWith, known));
      const onlyWith = freezeList(expandCodes(rule.onlyWith, known));
      Object.assign(entry, {
        ...(excludes ? {excludes} : {}), ...(requires ? {requires} : {}), ...(includes ? {includes} : {}),
        ...(combinableWith ? {combinableWith} : {}), ...(onlyWith ? {onlyWith} : {}), ...(rule.perCase ? {perCase: rule.perCase} : {}),
        ...(rule.ruleNote ? {ruleNote: rule.ruleNote} : {}),
        ...(!note && rule.ruleNote ? {note: rule.ruleNote} : {}),
        rule: Object.freeze({verified: false, basis: rule.basis ?? null, source: RULE_BASIS})
      });
    }
    return Object.freeze(entry);
  });
  const byCode = new Map(items.map(item => [item.code, item]));
  const counts = {...rawMeta.counts, ruleChecked: items.filter(i => i.ruleDepth === 'checked').length};
  const meta = Object.freeze({
    ...rawMeta,
    counts: Object.freeze(counts),
    scope: 'Vollständiges Gebührenverzeichnis der Anlage zur GOÄ (Abschnitte B bis P); Regelprüfung nur für wenige Positionen (Regel-Overlay).',
    note: 'Leistungstexte und Punktzahlen aus der XML-Datei von gesetze-im-internet.de; DM-Beträge verworfen, keine Euro-Beträge, keine Analogbewertungen. Regeln nur im Overlay (manuell, verkürzt, nicht verifiziert).'
  });
  const sections = Object.freeze(outline.map(s => Object.freeze({key: s.key, title: sectionTitle[s.key], count: items.filter(i => i.section === s.key).length})));
  return {meta, items: Object.freeze(items), sections, findCode: code => byCode.get(String(code)) ?? null};
}
