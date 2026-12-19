// Katalogsuche für EBM und GOÄ: reine Funktionen, ohne DOM, ohne node:-Importe, ohne KI.
// Treffer über Ziffer, Begriffe im Leistungstext, Schlagwörter, eine kuratierte Synonymtabelle
// (nur Wortbrücken, keine medizinischen Aussagen) und Kategorien. Indizes werden je Katalog beim
// ersten Zugriff einmal aufgebaut.
import * as ebm from './catalogs/ebm.mjs';
import * as goae from './catalogs/goae.mjs';

export const CATEGORIES = Object.freeze([
  {key: 'beratung-untersuchung', label: 'Beratung und Untersuchung'},
  {key: 'injektion-punktion', label: 'Injektion und Punktion'},
  {key: 'bildgebung', label: 'Bildgebung'},
  {key: 'physikalisch-manuell', label: 'Physikalisch-manuelle Leistungen'},
  {key: 'berichte-bescheinigungen', label: 'Berichte und Bescheinigungen'},
  {key: 'operativ', label: 'Operative Leistungen'},
  {key: 'anaesthesie', label: 'Anästhesie'},
  {key: 'sonstige', label: 'Sonstige'}
].map(c => Object.freeze(c)));
const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map(c => [c.key, c.label]));

const STOPWORDS = new Set(('der die das den dem des ein eine einer eines einem einen und oder bzw sowie ins in im am an auf aus bei mit ohne von vom zu zur zum fuer je nach ueber unter auch ggf gegebenenfalls z b ca etc als wie '
  + 'nr nummer ziffer gop goae ebm leistung leistungen pro').split(' '));

const QUALIFIERS = ['saeugling', 'neugeboren', 'prostata']; // Ranking im orthopädischen Alltag, keine Regel
const fold = text => String(text ?? '').toLowerCase()
  .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .normalize('NFD').replace(/[̀-ͯ]/g, '');

// Leichte Stammformreduktion: Flexions-/Pluralendungen; „-ung“ bleibt erhalten.
export function stem(token) {
  const t = token;
  if (/ungen$/.test(t)) return t.slice(0, -2);
  if (/ionen$/.test(t)) return t.slice(0, -2);
  if (/(ung|ion)$/.test(t)) return t;
  if (t.length > 5 && /(ern|en|em|er|es)$/.test(t)) return t.replace(/(ern|en|em|er|es)$/, '');
  if (t.length > 4 && /[es]$/.test(t)) return t.slice(0, -1);
  return t;
}

// Kleinschreibung, Umlaute/ß vereinheitlichen, Satzzeichen entfernen, Tokenisierung, Stammform.
export function normalize(text) {
  return fold(text).replace(/[^a-z0-9]+/g, ' ').trim().split(' ')
    .filter(token => token && !STOPWORDS.has(token)).map(stem);
}

// Kuratierte Wortbrücken (orthopädischer Praxisalltag). `terms` = Suchwörter, `expand` = Begriffe im
// Katalogtext – nur als ganze Wortstämme, mit „*“ auch als Wortanfang (nie als Wortteil mitten im Wort),
// `label` = Anzeige in „why“, `group`/`category` = bevorzugte Gruppe/Kategorie, `strict` = das Suchwort selbst
// zählt nur als ganzes Wort (z. B. „AU“, „Stoßwelle“), `hint` = Zusatz, wo der Katalog keinen eigenen Begriff hat.
export const SYNONYMS = Object.freeze([
  {label: 'Ultraschall', terms: ['sono', 'sonographie', 'sonografie', 'ultraschall', 'echographie'], expand: ['sonograph*', 'ultraschalluntersuchung*', 'ultraschalldiagnostik*'], group: 'Sonographie', category: 'bildgebung'},
  {label: 'Injektion', terms: ['spritze', 'spritzen', 'injektion', 'injizieren', 'injiziert', 'piks'], expand: ['injektion'], group: 'Injektion'},
  {label: 'intraartikuläre Injektion', terms: ['gelenkspritze', 'gelenkinjektion', 'intraartikulaer'], expand: ['intraartikulaer', 'injektion'], group: 'Injektion'},
  {label: 'Gelenk', terms: ['gelenk'], expand: ['gelenk', 'intraartikulaer']},
  {label: 'Röntgen', terms: ['roentgen', 'rontgen', 'xray', 'x ray', 'radiographie', 'roentgenbild'], expand: ['roentgen*', 'aufnahme*', 'strahlendiagnostik'], group: 'Röntgen', category: 'bildgebung'},
  {label: 'Stoßwellentherapie', terms: ['stosswelle', 'stosswellentherapie', 'eswt', 'stoss'], expand: ['stosswellentherapie'], group: 'Stoßwellentherapie', strict: true},
  {label: 'chirotherapeutisch/manualmedizinisch', terms: ['chiro', 'chirotherapie', 'chiropraktik', 'manipulation', 'einrenken', 'manualtherapie', 'manualmedizin', 'manuelle'], expand: ['chirotherapeutisch', 'chiropraktisch', 'manualmedizinisch'], group: 'Chirotherapie'},
  {label: 'Infiltration', terms: ['infiltration', 'infiltrieren', 'infiltriert', 'umflutung', 'umflutet', 'quaddel', 'quaddeln'], expand: ['infiltration', 'infiltrationsbehandlung'], group: 'Injektion'},
  {label: 'Punktion', terms: ['punktion', 'punktieren', 'punktiert', 'abziehen', 'abpunktieren'], expand: ['punktion'], group: 'Punktion'},
  {label: 'Arbeitsunfähigkeitsbescheinigung', terms: ['au', 'krankschreibung', 'krankgeschrieben', 'arbeitsunfaehigkeit', 'arbeitsunfaehigkeitsbescheinigung'], expand: ['arbeitsunfaehigkeitsbescheinigung', 'arbeitsunfaehig*'], group: 'Bescheinigung', strict: true},
  {label: 'Bescheinigung', terms: ['attest', 'bescheinigung', 'zeugnis', 'nachweis'], expand: ['bescheinigung', 'zeugnis'], group: 'Bescheinigung'},
  {label: 'Bericht/Brief', terms: ['brief', 'arztbrief', 'bericht', 'befundbericht', 'befundbrief'], expand: ['brief', 'bericht', 'arztbrief'], group: 'Bericht'},
  {label: 'Beratung', terms: ['beratung', 'gespraech', 'beraten', 'aufklaerung', 'eroerterung'], expand: ['beratung', 'eroerterung'], group: 'Beratung'},
  {label: 'Untersuchung', terms: ['untersuchung', 'status', 'koerperliche', 'untersuchen', 'befund'], expand: ['untersuchung'], group: 'Untersuchung'},
  {label: 'Knie', terms: ['knie', 'kniegelenk'], expand: ['knie', 'kniegelenk']},
  {label: 'Schulter', terms: ['schulter', 'schultergelenk'], expand: ['schulter']},
  {label: 'Hüfte', terms: ['huefte', 'hueftgelenk', 'hueft'], expand: ['hueft']},
  {label: 'Sprunggelenk', terms: ['sprunggelenk', 'osg', 'usg', 'knoechel'], expand: ['sprunggelenk']},
  {label: 'Wirbelsäule', terms: ['wirbelsaeule', 'ruecken', 'lws', 'hws', 'bws', 'wirbel'], expand: ['wirbelsaeule']},
  {label: 'Verband', terms: ['verband', 'bandage', 'tape', 'tapeverband'], expand: ['verband'], group: 'Verband'},
  {label: 'Ruhigstellung', terms: ['gips', 'ruhigstellung', 'schiene', 'cast', 'fixierung'], expand: ['gips', 'ruhigstellung', 'schiene']},
  {label: 'Orthese', terms: ['orthese'], expand: ['orthese', 'bandage']},
  {label: 'intraartikuläre Injektion', terms: ['hyaluron', 'hyaluronsaeure'], expand: ['intraartikulaer', 'injektion'], hint: 'Kein eigener Katalogbegriff – gesucht wird nach intraartikulärer Injektion; Abrechnungsfähigkeit nicht geprüft.'},
  {label: 'Injektion', terms: ['prp', 'eigenblut', 'eigenbluttherapie'], expand: ['injektion'], hint: 'Kein eigener Katalogbegriff – gesucht wird nach Injektion; Abrechnungsfähigkeit nicht geprüft.'},
  {label: 'Injektion', terms: ['kortison', 'cortison', 'steroid', 'triamcinolon'], expand: ['medikamentoes*', 'infiltrationsbehandlung', 'injektion'], hint: 'Wirkstoff, kein Leistungsbegriff – gesucht wird nach Injektion/Infiltration; Art der Gabe entscheidet.'},
  {label: 'Arthroskopie', terms: ['arthroskopie', 'gelenkspiegelung', 'spiegelung', 'arthroskopisch'], expand: ['arthroskopie', 'arthroskop*'], group: 'Arthroskopie'},
  {label: 'Akupunktur', terms: ['akupunktur', 'nadeln'], expand: ['akupunktur', 'koerperakupunktur'], group: 'Akupunktur'},
  {label: 'Grundpauschale', terms: ['grundpauschale', 'arztkontakt', 'versichertenpauschale', 'pauschale'], expand: ['grundpauschale'], group: 'Grundpauschale'},
  {label: 'Magnetresonanztomographie', terms: ['mrt', 'kernspin', 'magnetresonanz'], expand: ['magnetresonanz*'], group: 'MRT', category: 'bildgebung'},
  {label: 'Computertomographie', terms: ['ct', 'computertomographie'], expand: ['computertomograph*'], category: 'bildgebung'},
  {label: 'Wundversorgung', terms: ['wunde', 'naht', 'naehen', 'wundversorgung'], expand: ['wund', 'naht']},
  {label: 'Lokalanästhesie', terms: ['betaeubung', 'lokalanaesthesie', 'lokalanaesthetika', 'leitungsanaesthesie'], expand: ['lokalanaesthet', 'anaesthesie', 'infiltrationsanaesthesie']}
].map(s => Object.freeze({...s, terms: Object.freeze(s.terms), expand: Object.freeze(s.expand)})));

// Wortbrücken für Wortpaare: kommen Begriffe aus jeder Liste in derselben Teilleistung vor, wird zusätzlich
// nach `expand` gesucht (z. B. „Spritze ins Knie“ → intraartikulär).
const JOINT_WORDS = ['gelenk', 'knie', 'kniegelenk', 'schulter', 'schultergelenk', 'huefte', 'hueftgelenk', 'sprunggelenk', 'ellenbogen', 'handgelenk'];
export const PHRASE_SYNONYMS = Object.freeze([
  {label: 'intraartikuläre Injektion', all: [['spritze', 'injektion', 'injizieren', 'hyaluron', 'cortison', 'kortison'], JOINT_WORDS], expand: ['intraartikulaer']},
  {label: 'Gelenkpunktion', all: [['punktion', 'punktieren', 'abziehen'], JOINT_WORDS], expand: ['gelenk', 'punktion']}
].map(p => Object.freeze({...p, all: p.all.map(list => new Set(list.flatMap(normalize))), expandTokens: expandTokensOf(p.expand)})));

// „sonograph*“ → {token: 'sonograph', mode: 'prefix'}; ohne Stern nur ganzes Wort.
function expandTokensOf(list) {
  const out = new Map();
  for (const item of list) {
    const prefix = item.endsWith('*');
    for (const token of normalize(prefix ? item.slice(0, -1) : item)) if (!out.has(token) || prefix) out.set(token, prefix ? 'prefix' : 'whole');
  }
  return [...out].map(([token, mode]) => ({token, mode}));
}

const SYNONYM_INDEX = (() => {
  const map = new Map();
  for (const syn of SYNONYMS) for (const term of syn.terms) for (const t of normalize(term)) {
    if (!map.has(t)) map.set(t, []);
    map.get(t).push({...syn, expandTokens: expandTokensOf(syn.expand)});
  }
  return map;
})();

const CATALOGS = {EBM: ebm, 'GOÄ': goae};
const systemKey = system => {
  const s = fold(system).replace(/[^a-z]/g, '');
  return s === 'ebm' ? 'EBM' : (s === 'goae' || s === 'goa') ? 'GOÄ' : null;
};
const catalogOf = system => {
  const key = systemKey(system);
  if (!key) throw new Error(`Unbekannter Katalog: ${system}`);
  return CATALOGS[key];
};

// Feldgewichte: Leistungstext > Schlagwort/Gruppe > Abschnitt > Bestimmung.
const FIELDS = [['title', 1, 'im Leistungstext'], ['tags', 1, 'in den Schlagwörtern'], ['group', 0.5, 'in der Gruppe'], ['section', 0.4, 'im Abschnittstitel'], ['note', 0.25, 'in der Bestimmung']];
const indexes = new Map();

export function prepareIndex(system) {
  const key = systemKey(system);
  if (indexes.has(key)) return indexes.get(key);
  const catalog = catalogOf(key);
  const entries = catalog.items;
  // vocab: token -> Map(entryIndex -> beste Feldgewichtung)
  const vocab = new Map();
  const add = (token, i, field) => {
    if (!vocab.has(token)) vocab.set(token, new Map());
    const m = vocab.get(token);
    const prev = m.get(i);
    if (!prev || prev[1] < field[1]) m.set(i, field);
  };
  entries.forEach((entry, i) => {
    const texts = {
      title: [entry.title, entry.context],
      // Die Gruppe steht auch in den Tags; sie zählt nur über das schwächere Feld „group“.
      tags: (entry.tags ?? []).filter(tag => tag !== String(entry.group).toLowerCase()),
      group: [entry.group],
      section: [entry.sectionTitle, entry.subsectionTitle],
      note: [entry.note]
    };
    for (const field of FIELDS) for (const text of texts[field[0]]) for (const token of normalize(text)) add(token, i, field);
  });
  const tokens = [...vocab.keys()];
  // Längennorm: ein gemeinsamer Einleitungstext („Oberarm, …, Hüftgelenk – jeweils in zwei Ebenen“) zählt nur begrenzt mit.
  const titleLength = entries.map(e => {
    const [intro, ...rest] = e.title.split(' – ');
    return Math.max(1, rest.length ? Math.min(6, normalize(intro).length) + normalize(rest.join(' ')).length : normalize(e.title).length);
  });
  const firstToken = entries.map(e => normalize(e.title)[0] ?? null);
  const avgTitleLength = titleLength.reduce((a, b) => a + b, 0) / Math.max(1, titleLength.length);
  const index = {key, entries, vocab, tokens, titleLength, avgTitleLength, firstToken, byCode: new Map(entries.map((e, i) => [fold(e.code).replace(/\s+/g, ''), i])), n: entries.length};
  indexes.set(key, index);
  return index;
}

// Liefert je Eintrag die beste Übereinstimmung des Suchbegriffs (exakt > Präfix > Wortbestandteil).
// Gewichtung: Seltenheit des Suchbegriffs (idf über alle getroffenen Einträge) × Trefferqualität × Feld,
// im Leistungstext zusätzlich normiert nach Textlänge (kurze, passende Legenden zuerst).
// mode: 'loose' (exakt, Wortanfang, Wortteil), 'prefix' (exakt, Wortanfang), 'whole' (nur exakt).
// Wortteil-Treffer in Komposita (z. B. „verband“ in „streckverband“) zählen deutlich weniger als ganze Wörter.
function matchToken(index, needle, mode = 'loose') {
  const hits = new Map();
  if (needle.length < 2) return hits;
  const matched = [];
  const union = new Set();
  for (const token of index.tokens) {
    let quality = 0;
    if (token === needle) quality = 1;
    else if (mode !== 'whole' && needle.length >= 3 && token.startsWith(needle)) quality = 0.75;
    else if (mode === 'loose' && needle.length >= 4 && token.includes(needle)) quality = 0.35;
    if (!quality) continue;
    matched.push([token, quality]);
    for (const i of index.vocab.get(token).keys()) union.add(i);
  }
  if (!matched.length) return hits;
  const weight = Math.log(1 + index.n / (1 + union.size));
  for (const [token, quality] of matched) {
    for (const [i, field] of index.vocab.get(token)) {
      const lengthNorm = field[0] === 'title' ? 1.6 / (0.6 + Math.min(2.5, index.titleLength[i] / index.avgTitleLength)) : 1;
      // Leistungstext beginnt mit dem gesuchten Wort (z. B. Nr. 200 „Verband – …“): Zuschlag.
      const startBonus = field[0] === 'title' && index.firstToken[i] === token ? 1.6 : 1;
      const score = weight * quality * field[1] * lengthNorm * startBonus;
      if (!hits.has(i)) hits.set(i, {});
      const perField = hits.get(i);
      if (!perField[field[0]] || perField[field[0]].score < score) perField[field[0]] = {score, field, token};
    }
  }
  // Bestes Feld zählt voll, weitere Felder (z. B. Schlagwort zusätzlich zum Leistungstext) zur Hälfte.
  const combined = new Map();
  for (const [i, perField] of hits) {
    const list = Object.values(perField).sort((a, b) => b.score - a.score);
    combined.set(i, {...list[0], score: list[0].score + 0.5 * list.slice(1).reduce((sum, h) => sum + h.score, 0)});
  }
  return combined;
}

const CODE_QUERY = /^(\d{1,5}[a-z]?|[a-k]\s?\d?)$/;
const display = text => String(text).trim();

// Mehrteilige Anfragen („Ultraschall der Schulter und Spritze ins Gelenk“) werden an Konjunktionen und
// Satzzeichen in Teilleistungen zerlegt; jede Teilleistung wird einzeln gesucht und die Ergebnisse
// werden abwechselnd zusammengeführt, damit jede Teilleistung unter den ersten Treffern vertreten ist.
// „und“ nach einem Ergänzungsstrich („Stütz- und Bewegungsorgane“) trennt keine Teilleistungen.
const SEGMENT_SPLIT = /\s*(?:[;+\/]|,(?!\s*\p{L}+-)|(?<!-)\s\b(?:und|sowie|plus|danach|anschließend)\b)\s*/iu;

// searchCatalog(system, query, {category, limit, codes}) → [{entry, score, why, matchedTerms, segment}]
export function searchCatalog(system, query, {category, limit = 20, codes} = {}) {
  const raw = String(query ?? '').trim();
  if (!raw) return [];
  const segments = raw.split(SEGMENT_SPLIT).map(x => x.trim()).filter(x => normalize(x).length || /\d/.test(x));
  if (segments.length <= 1) return searchSegment(system, raw, {category, limit, codes}).map(r => ({...r, segment: raw}));
  const lists = segments.map(segment => searchSegment(system, segment, {category, limit, codes}).map(r => ({...r, segment})));
  const merged = new Map();
  const maxLen = Math.max(...lists.map(l => l.length));
  for (let rank = 0; rank < maxLen; rank += 1) {
    for (const list of lists) {
      const r = list[rank];
      if (!r) continue;
      const prev = merged.get(r.entry.code);
      if (!prev) merged.set(r.entry.code, r);
      else merged.set(r.entry.code, {...prev, score: Math.max(prev.score, r.score), why: [...new Set([...prev.why, ...r.why])], matchedTerms: [...new Set([...prev.matchedTerms, ...r.matchedTerms])], segment: `${prev.segment} | ${r.segment}`});
    }
  }
  return [...merged.values()].slice(0, limit);
}

function searchSegment(system, raw, {category, limit, codes}) {
  const index = prepareIndex(system);
  const allowed = codes ? new Set([...codes].map(String)) : null;
  const results = new Map();
  const hit = i => {
    if (!results.has(i)) results.set(i, {i, score: 0, why: [], matchedTerms: new Set()});
    return results.get(i);
  };

  // 1) Ziffern: ganze Anfrage oder einzelne Ziffern in der Anfrage.
  const compact = fold(raw).replace(/^(nr|nummer|ziffer|gop|goae|ebm)\.?\s*/, '').replace(/\s+/g, '');
  const codeCandidates = new Set();
  if (CODE_QUERY.test(compact) && (/\d/.test(compact) || compact.length === 1 || /^[a-k]\d$/.test(compact))) codeCandidates.add(compact);
  for (const m of raw.matchAll(/\b\d{1,5}[a-z]?\b/gi)) codeCandidates.add(fold(m[0]));
  for (const cand of codeCandidates) {
    const exact = index.byCode.get(cand);
    if (exact !== undefined) { const r = hit(exact); r.score += 1000; r.why.push('Ziffer stimmt überein'); r.matchedTerms.add(cand); }
    if (/^\d{2,}$/.test(cand)) {
      for (const [code, i] of index.byCode) {
        if (code !== cand && code.startsWith(cand)) { const r = hit(i); r.score += 300 - code.length; r.why.push(`Ziffer beginnt mit „${cand}“`); r.matchedTerms.add(cand); }
      }
    }
  }

  // 2) Begriffe: jedes Wort einzeln, Synonymbrücke als Alternative.
  let words = fold(raw).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(w => w && !STOPWORDS.has(w) && !/^\d/.test(w));
  // Zusammengesetzte Wörter ohne Treffer (z. B. „Gelenkpunktion“) in zwei bekannte Bestandteile zerlegen.
  const known = t => index.vocab.has(t) || SYNONYM_INDEX.has(t) || index.tokens.some(x => x.startsWith(t));
  words = words.flatMap(w => {
    if (w.length < 8 || index.tokens.some(x => x.includes(stem(w))) || SYNONYM_INDEX.has(stem(w))) return [w];
    for (let cut = 4; cut <= w.length - 4; cut += 1) {
      const a = w.slice(0, cut), b = w.slice(cut);
      if (known(stem(a)) && known(stem(b))) return [w, a, b];
    }
    return [w];
  });
  const stems = new Set(words.map(stem));
  const phraseHits = PHRASE_SYNONYMS.filter(p => p.all.every(set => [...set].some(t => stems.has(t))));
  const seenTerms = new Set();
  for (const word of words) {
    const term = stem(word);
    if (seenTerms.has(term)) continue;
    seenTerms.add(term);
    const original = raw.match(new RegExp(`[\\p{L}\\p{N}-]*`, 'gu'))?.find(w => fold(w) === word) ?? word;
    const best = new Map();
    const synonyms = SYNONYM_INDEX.get(term) ?? [];
    const preference = i => {
      const entry = index.entries[i];
      let factor = 1;
      if (synonyms.some(syn => syn.group && entry.group === syn.group)) factor *= 1.5;
      if (synonyms.some(syn => syn.category && entry.category === syn.category)) factor *= 1.3;
      return factor;
    };
    const literalMode = synonyms.some(syn => syn.strict) ? 'whole' : 'loose';
    for (const [i, h] of matchToken(index, term, literalMode)) best.set(i, {...h, score: h.score * preference(i), via: null});
    for (const syn of synonyms) {
      // Mehrere Zielbegriffe einer Wortbrücke im selben Eintrag (z. B. „Injektion“ und „intraartikulär“): bester voll, weitere zur Hälfte.
      const perEntry = new Map();
      for (const {token: target, mode} of syn.expandTokens) {
        if (target === term) continue;
        for (const [i, h] of matchToken(index, target, mode)) {
          // Passt Gruppe/Kategorie des Eintrags zur Wortbrücke (z. B. Ultraschall → Sonographie, Bildgebung), zählt der Treffer stärker.
          if (!perEntry.has(i)) perEntry.set(i, []);
          perEntry.get(i).push({...h, score: h.score * preference(i)});
        }
      }
      for (const [i, list] of perEntry) {
        list.sort((a, b) => b.score - a.score);
        const score = list[0].score + 0.5 * list.slice(1).reduce((sum, h) => sum + h.score, 0);
        const prev = best.get(i);
        if (!prev || prev.score < score) best.set(i, {...list[0], score, via: syn});
      }
    }
    for (const [i, h] of best) {
      if (h.score <= 0) continue;
      const r = hit(i);
      r.score += 10 * h.score;
      r.matchedTerms.add(display(original));
      if (h.via) {
        r.why.push(`Synonym „${display(original)}“ → ${h.via.label}`);
        if (h.via.hint) r.why.push(h.via.hint);
      } else r.why.push(`Begriff „${display(original)}“ ${h.field[2]}`);
    }
  }

  for (const phrase of phraseHits) {
    for (const {token: target, mode} of phrase.expandTokens) {
      for (const [i, h] of matchToken(index, target, mode)) {
        const r = hit(i);
        r.score += 10 * h.score;
        r.why.push(`Wortpaar → ${phrase.label}`);
      }
    }
  }

  // 3) Kategorie als Suchwort (z. B. „Bildgebung“).
  const queryTokens = new Set(normalize(raw));
  for (const c of CATEGORIES) {
    if (normalize(c.label).some(t => queryTokens.has(t) && t.length > 4) || queryTokens.has(stem(c.key.split('-')[0]))) {
      index.entries.forEach((entry, i) => {
        if (entry.category === c.key) { const r = hit(i); r.score += 4; r.why.push(`Kategorie ${c.label}`); }
      });
    }
  }

  // Einschränkende Zielgruppe oder fachfremdes Organ im Leistungstitel (z. B. „Säuglingshüften“, „Prostata“) nur bei passender Anfrage nach oben.
  const folded = fold(raw);
  for (const r of results.values()) {
    const title = fold(index.entries[r.i].title);
    if (QUALIFIERS.some(q => title.includes(q) && !folded.includes(q))) r.score *= 0.15;
  }

  const termCount = Math.max(1, seenTerms.size);
  return [...results.values()]
    .filter(r => (!category || index.entries[r.i].category === category) && (!allowed || allowed.has(index.entries[r.i].code)))
    .map(r => {
      const coverage = r.matchedTerms.size / termCount;
      // Einträge, die mehr Begriffe der Anfrage abdecken, ranken deutlich vor Teiltreffern.
      const c = Math.min(1, coverage);
      return {entry: index.entries[r.i], score: Math.round((r.score * (0.25 + 0.75 * c * c)) * 100) / 100, why: [...new Set(r.why)], matchedTerms: [...r.matchedTerms]};
    })
    .sort((a, b) => b.score - a.score || a.entry.code.localeCompare(b.entry.code, 'de', {numeric: true}))
    .slice(0, limit);
}

const COMPARE_FIELDS = ['title', 'section', 'points', 'category', 'ruleDepth', 'requires', 'excludes', 'includes', 'perCase', 'ageMin', 'ageMax', 'provenance'];
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// compareEntries(system, codes) → {items: [{code, title, …} | {code, missing:true}], differences: [Feldnamen]}
export function compareEntries(system, codes = []) {
  const catalog = catalogOf(system);
  const items = [...codes].map(String).map(code => {
    const e = catalog.findCode(code);
    if (!e) return Object.freeze({code, missing: true});
    return Object.freeze({code: e.code, title: e.title, section: e.section, points: e.points ?? null, category: e.category, ruleDepth: e.ruleDepth,
      requires: e.requires ?? [], excludes: e.excludes ?? [], includes: e.includes ?? [], perCase: e.perCase ?? null,
      ageMin: e.ageMin ?? null, ageMax: e.ageMax ?? null, provenance: e.provenance});
  });
  const present = items.filter(i => !i.missing);
  const differences = present.length < 2 ? [] : COMPARE_FIELDS.filter(f => present.some(i => !same(i[f], present[0][f])));
  return {items, differences};
}

const RULE_BASIS = 'Regel-Overlay (manuell, verkürzt)';
const STRUCTURE_BASIS = 'Katalogstruktur';

// relatedEntries(system, code) → [{entry, relation, label, basis}]; nie „häufig gemeinsam abgerechnet“.
export function relatedEntries(system, code, {limit = 8} = {}) {
  const catalog = catalogOf(system);
  const target = catalog.findCode(String(code));
  if (!target) return [];
  const out = [];
  const seen = new Set([target.code]);
  const push = (entry, relation, label, basis) => {
    if (!entry || seen.has(entry.code)) return;
    seen.add(entry.code);
    out.push(Object.freeze({entry, relation, label, basis}));
  };
  const find = c => catalog.findCode(c);
  for (const c of target.requires ?? []) push(find(c), 'voraussetzung', `Nr. ${target.code} setzt eine dieser Positionen voraus`, RULE_BASIS);
  for (const e of catalog.items) if (e.requires?.includes(target.code)) push(e, 'voraussetzung', `Setzt Nr. ${target.code} voraus`, RULE_BASIS);
  for (const c of target.excludes ?? []) push(find(c), 'ausschluss', `Nicht neben Nr. ${target.code} berechnungsfähig`, RULE_BASIS);
  for (const e of catalog.items) if (e.excludes?.includes(target.code)) push(e, 'ausschluss', `Nicht neben Nr. ${target.code} berechnungsfähig`, RULE_BASIS);
  for (const c of target.includes ?? []) push(find(c), 'enthalten', `In Nr. ${target.code} enthalten`, RULE_BASIS);
  for (const e of catalog.items) if (e.includes?.includes(target.code)) push(e, 'enthalten', `Enthält Nr. ${target.code}`, RULE_BASIS);
  for (const c of target.combinableWith ?? []) push(find(c), 'kombinierbar-laut-regel', `Laut Regel neben Nr. ${target.code} berechnungsfähig`, RULE_BASIS);
  for (const e of catalog.items) if (e.combinableWith?.includes(target.code)) push(e, 'kombinierbar-laut-regel', `Laut Regel neben Nr. ${target.code} berechnungsfähig`, RULE_BASIS);
  // Verwandt: gleicher (Unter-)Abschnitt und gleiche Gruppe, nach Nähe der Ziffer.
  const num = c => (/^\d+/.test(c) ? parseInt(c, 10) : NaN);
  const near = catalog.items
    .filter(e => !seen.has(e.code) && e.section === target.section && (e.subsection ?? null) === (target.subsection ?? null) && e.group === target.group)
    .sort((a, b) => (Math.abs(num(a.code) - num(target.code)) || 0) - (Math.abs(num(b.code) - num(target.code)) || 0));
  for (const e of near) { if (out.length >= limit) break; push(e, 'verwandt', `Gleiche Gruppe „${target.group}“ im selben Abschnitt`, STRUCTURE_BASIS); }
  return out.slice(0, limit);
}

// catalogSummary(system) → Zahlen für Oberfläche und Doku.
export function catalogSummary(system) {
  const catalog = catalogOf(system);
  const items = catalog.items;
  const byRuleDepth = {checked: 0, partial: 0, none: 0};
  const byCategory = Object.fromEntries(CATEGORIES.map(c => [c.key, 0]));
  for (const e of items) { byRuleDepth[e.ruleDepth] += 1; byCategory[e.category] += 1; }
  return {total: items.length, verified: items.filter(e => e.provenance?.verified).length, demo: items.filter(e => e.demo).length,
    byRuleDepth, byCategory, sections: catalog.sections, meta: catalog.meta};
}

export const categoryLabel = key => CATEGORY_LABEL[key] ?? key;
