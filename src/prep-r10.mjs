// Runde 10 (docs/R10-SPEZIFIKATION.md): verdichtete Zusammenfassung zum Bestätigen (Patientenseite) mit den neuen Angaben der Terminvorbereitung
// und Bilder für „Hilfreich für den Termin“. Geteiltes Modul ohne node:-Importe und ohne DOM.
import {PATTERN_FIELDS, radiationReachLabel} from './portal.mjs';
import {a2Location, caseKey, locationKey, orderedLocations, prepPlan, TRIGGER_REVIEW, triggerReviewText, valueOfKey} from './prep-paths.mjs';
import {keyText} from './anamnesis.mjs';
import {mainLocation, zoneById} from './bodymap.mjs';

// Protokoll und Fassung der neuen Vorgangsfelder (Erwartung, Schmerzmittel) stehen jetzt in src/anamnesis.mjs (R10_CASE in SNAPSHOT_CASE/LOGGED_CASE);
// hier bleibt nur die verdichtete Zusammenfassung zum Bestätigen (Patientenseite) und „Hilfreich für den Termin“.

const upper = text => String(text ?? '').replace(/^\p{Ll}/u, c => c.toUpperCase());
// R10-Review PR3-10 (Schleife 3): Kurzwerte für die Prüfseite (nur Anzeige; gespeichert bleiben die Werte).
const WISH_SHORT = Object.freeze({ursache: 'wissen, woher es kommt', ernst: 'klären, ob es ernst ist', linderung: 'weniger Schmerzen', spritze: 'eine Spritze', op_meinung: 'Meinung zu einer OP',
  zweitmeinung: 'zweite Meinung', bescheinigung: 'Bescheinigung', verordnung: 'Rezept, z. B. Physiotherapie'});
const THINNER_SHORT = Object.freeze({tabletten: 'Tabletten', spritzen: 'Spritzen', ass: 'ASS bzw. Aspirin', name_unbekannt: 'Name nicht bekannt'});
// Patientenseite „Stimmt das so?“: Zeilen der neuen Fragen in Alltagssprache, an der Stelle bzw. im Abschnitt „Ihr Termin“.
const LOCATION_LINES = [...PATTERN_FIELDS.map(f => [f, f === 'concern.backLegPattern' ? 'Schlimmer' : 'Trifft zu']),
  ['concern.rotation', 'Mit diesem Arm schwerer'], ['concern.downhill', 'Beim Gehen schwerer'], ['concern.backOnsetAge', 'Erste Rückenschmerzen'], ['concern.inflammatoryContext', 'Auch in der Familie']];
const NEGATIVE = Object.freeze({'concern.rotation': 'Hinterkopf und hinter den Rücken greifen: geht wie früher', 'concern.inflammatoryContext': 'Schuppenflechte, Darm- oder Augenentzündung: nichts davon',
  'concern.treatmentsTried': 'Bisher gemacht: noch nichts', 'concern.treatmentHelped': 'Geholfen hat: nichts davon',
  // Review PR10-8: Alltagssprache statt „nichts davon“ bzw. interner Begriffe.
  'concern.painMeds': 'Schmerzmittel: keine', 'concern.conditionKinds': 'Erkrankungen: keine davon'});
export function r10SummarySections(intake, sections) {
  const plan = prepPlan(intake);
  const asked = new Set(plan.items.map(x => x.key));
  const skipped = new Set(intake?.prep?.skipped ?? []);
  const line = (label, key) => {
    if (!asked.has(key)) return null;
    const x = keyText(intake, key, {skipped});
    if (!x || x.state === 'nicht_beantwortet') return null;
    const neg = ['verneint', 'nicht_beobachtet'].includes(x.state);
    const p = /^(?:L:[^:]+|C):(.+)$/.exec(key)?.[1];
    if (neg && NEGATIVE[p]) return {text: NEGATIVE[p], key, editKey: key, state: x.state};
    return {text: `${label}: ${neg ? 'nichts davon' : upper(x.text)}`, key, editKey: key, state: x.state};
  };
  // Kürze (Zeitgrenze, docs/TERMINVORBEREITUNG.md): Beginn und Auslöser in einer Zeile; verneinte Muster nur als kurze Zeile „Sonst nichts davon“.
  const out = sections.map(sec => {
    if (!sec.locationId) return sec;
    const K = field => locationKey(sec.locationId, field);
    let lines = [...sec.lines];
    const onset = lines.find(x => x.key === K('concern.onset'));
    const trig = lines.find(x => x.key === K('concern.triggers'));
    if (onset && trig && onset.state === 'beantwortet' && trig.state === 'beantwortet') {
      const o = keyText(intake, K('concern.onset'), {skipped}).text;
      // Review PR10-4: Auslöser in Kurzform („vor allem bei Belastung und nachts“).
      const vals = valueOfKey(intake, K('concern.triggers'));
      const t = Array.isArray(vals) && vals.every(v => TRIGGER_REVIEW[v]) ? triggerReviewText(vals) : keyText(intake, K('concern.triggers'), {skipped}).text;
      // R10-Review PR3-10 (Schleife 3): „Fing nach und nach an · vor allem bei Belastung und danach“ (statt „…, vor allem … und erst danach“).
      lines = lines.filter(x => x !== trig).map(x => (x === onset ? {...x, text: `Fing ${String(o).replace(/^Langsam, /, '').replace(/,.*$/, '').toLowerCase()} an · vor allem ${String(t).replace(/^\p{Lu}/u, ch => ch.toLowerCase())}`, alsoKey: trig.key} : x));
    }
    // Zeitgrenze (R10): Markierung und „strahlt nicht aus“ in einer Zeile.
    const mark = lines.find(x => x.key === caseKey('concern.locations') && x.state === 'beantwortet');
    const noRad = lines.find(x => x.key === caseKey('concern.locations') && x.state === 'verneint');
    if (mark && noRad) lines = lines.filter(x => x !== noRad).map(x => (x === mark ? {...x, text: `${upper(x.text.replace(/^Markiert: /, ''))}, strahlt nicht aus`} : x));
    // R10-Review PR3-3/PR3-10: „Ungefähr hier“ wird nicht mehr gefragt – nicht auf der Prüfseite nennen.
    lines = lines.map(x => (x.key === caseKey('concern.locations') ? {...x, text: upper(x.text.replace(/^(Ungefähr|Genau) hier(, | – |$)/, ''))} : x)).filter(x => x.text);
    // R10-Review PR3-10: Stärke im Kern mit festem Bezug kurz.
    lines = lines.map(x => (x.key === K('concern.intensity') ? {...x, text: x.text.replace(/^Stärke: (\d+) von 10 \(meistens in den letzten 7 Tagen\)$/, 'Stärke meist $1 von 10 (letzte 7 Tage)')} : x));
    // Zeitgrenze (R10): „Seit einigen Monaten, schlechter geworden“; „Schwerer: …“ ohne Vorsatz „Alltag –“.
    // Review PR10-8: „Länger“ heißt auf der Prüfseite „Seit längerer Zeit“ (ohne eine Jahresgrenze zu behaupten).
    lines = lines.map(x => (x.key === K('concern.since') ? {...x, text: x.text.replace(/, es ist /, ', ').replace(/^Länger\b/, 'Seit über einem Jahr')} : x.key === K('concern.activities') ? {...x, text: x.text.replace(/^Alltag – /, '')} : x));
    // Review PR2-1 (Schleife 2): „Strahlt aus: Ja“ ohne Ziel bleibt sichtbar („Strahlt aus (links), bis wohin offen“).
    const loc = (intake?.concern?.locations ?? []).find(l => l.id === sec.locationId);
    if (loc?.radiation === 'ja' && !(loc.radiatesTo ?? []).length) {
      const at = lines.findIndex(x => x.key === caseKey('concern.locations'));
      lines.splice(at + 1, 0, {text: radiationReachLabel(loc.details?.['concern.radiationReach'] ?? 'offen'), key: caseKey('concern.locations'), editKey: caseKey('concern.locations'), state: 'unbekannt'});
    }
    // Review PR2-6: Kribbel-Ort „wie die Ausstrahlung“ nennt das Ziel; Beobachtungen beim Kind ohne „Es“ und klein.
    const target = (loc?.radiatesTo ?? []).map(z => zoneById(z)?.label).filter(Boolean).join(', ');
    lines = lines.map(x => {
      if (x.key === K('concern.tinglingWhere') && target) return {...x, text: x.text.replace(/^Kribbeln oder Taubheit an: /, 'Kribbeln oder Taubheit: ').replace(/Dort, wo es auch hinzieht|Bis dorthin, wohin es zieht[^,]*/, `bis dorthin, wohin es zieht (${target})`)};
      if (x.key === K('concern.childFunction')) return {...x, text: x.text.replace(/(: |, )Es /g, '$1').replace(/(: |, )(\p{Lu})(?=\p{Ll})/gu, (m, sep, ch) => `${sep}${ch.toLowerCase()}`)};
      return x;
    });
    // R10-Review F3-1 (Nebenbefund): akuter Großzeh im Fußmuster, bei den Beobachtungen „nichts davon“ – nicht unkommentiert untereinander.
    if ((loc?.details?.['concern.footPattern'] ?? []).includes('grosszehe_akut')) lines = lines.map(x => (x.key === K('concern.observations') && x.state === 'nicht_beobachtet' ? {...x, text: `${x.text} (außer dem großen Zeh, siehe unten)`} : x));
    const extra = LOCATION_LINES.map(([field, label]) => line(label, K(field))).filter(Boolean)
      .filter(x => !(PATTERN_FIELDS.some(f => x.key === K(f)) && ['verneint', 'nicht_beobachtet'].includes(x.state)));
    // R10-Review PR3-10: Verneinungen („Kein Unfall“, „Nichts Besonderes bemerkt“) am Ende des Stellenblocks, nicht zwischen den Befunden.
    const all = [...lines, ...extra];
    const neg = x => ['verneint', 'nicht_beobachtet'].includes(x.state) && x.key !== caseKey('concern.locations');
    return {...sec, lines: [...all.filter(x => !neg(x)), ...all.filter(neg)]};
  });
  // Review PR2-12: „Bisher gemacht“ an der Stelle, an der A2 gefragt wurde (Hauptbeschwerde oder die länger bestehende weitere Stelle).
  const main = a2Location(intake) ?? mainLocation(intake?.concern?.locations) ?? orderedLocations(intake)[0] ?? null;
  const L = field => (main ? locationKey(main.id, field) : null);
  const termin = [line('Erwartung', caseKey('concern.visitWish')), main ? line('Bisher gemacht', L('concern.treatmentsTried')) : null, main ? line('Geholfen hat', L('concern.treatmentHelped')) : null,
    main ? line('Letzte Spritze', L('concern.injectionWhen')) : null, main ? line('Bilder von', L('concern.imagingWhen')) : null,
    line('Schmerzmittel', caseKey('concern.painMeds')), line('Welche', caseKey('concern.painMedKind')),
    // Review PR10-2: Erkrankungen (eigener Bildschirm nach „Ihr Termin“) in derselben Zeile; sonst stünde „Ziel und weitere Angaben“ da.
    plan.kern.some(x => x.key === caseKey('concern.conditionKinds')) ? line('Erkrankungen', caseKey('concern.conditionKinds')) : null].filter(Boolean)
    // Review PR10-8: übersprungene Anschlussfragen nur einmal unter „Noch offen“, nicht zusätzlich in der Zeile „Ihr Termin“.
    .filter(x => x.state !== 'uebersprungen');
  if (termin.some(x => x.key === caseKey('concern.conditionKinds'))) for (const sec of out) sec.lines = sec.lines.filter(x => x.key !== caseKey('concern.conditionKinds'));
  // Review PR2-6 (Schleife 2): „Ihr Termin“ in bis zu drei Zeilen – Erwartung · Bisher gemacht (mit Zeitpunkten) · Schmerzmittel und Erkrankungen.
  // R10-Review PR3-10 (Schleife 3): Erkrankungen als eigene Zeile (nicht an „Schmerzmittel“ angehängt).
  const groupOf = x => (x.key === caseKey('concern.visitWish') ? 0 : [caseKey('concern.painMeds'), caseKey('concern.painMedKind')].includes(x.key) ? 2 : x.key === caseKey('concern.conditionKinds') ? 3 : 1);
  const terminLines = [0, 1, 2, 3].map(g => termin.filter(x => groupOf(x) === g)).filter(g => g.length).map(g => ({...g[0], text: g.map(x => x.text).join(' · '), keys: g.map(x => x.key)}));
  // R10-Review PR3-10: Erwartung ohne Großschreibung mitten im Satz („weniger Schmerzen und eine Spritze“).
  const wishes = (intake?.concern?.visitWish ?? []).filter(v => WISH_SHORT[v]);
  for (const t of terminLines) if (t.key === caseKey('concern.visitWish') && wishes.length && t.keys.length === 1) t.text = `Erwartung: ${upper(wishes.map(v => WISH_SHORT[v]).join(' und '))}`;
  if (terminLines.length) out.push({key: 'termin', title: 'Ihr Termin', lines: terminLines});
  // Kürze: Sicherheitsblock komplett verneint → eine Zeile; „nicht operiert“ aller Stellen (Frage desselben Bildschirms) gehört dazu.
  const words = {'C:concern.bloodThinner': 'keine Blutverdünnung', 'C:concern.allergies': 'keine Allergien', 'C:concern.pregnancy': 'nicht schwanger'};
  const safety = out.find(sec => sec.key === 'sicherheit');
  const surgeryLines = out.filter(sec => sec.locationId).map(sec => sec.lines.find(x => x.key === locationKey(sec.locationId, 'concern.siteSurgery')) ?? null);
  const allNoSurgery = surgeryLines.length > 0 && surgeryLines.every(x => x?.state === 'verneint');
  let merged = out;
  if (safety?.lines.length && safety.lines.every(x => x.state === 'verneint' && words[x.key])) {
    const extra = allNoSurgery ? surgeryLines : [];
    const line = {...safety.lines[0], text: upper([...safety.lines.map(x => words[x.key]), ...(extra.length ? ['nicht operiert'] : [])].join(', ')), keys: [...safety.lines.map(x => x.key), ...extra.map(x => x.key)]};
    merged = out.map(sec => (sec === safety ? {...sec, lines: [line]} : extra.length && sec.locationId ? {...sec, lines: sec.lines.filter(x => !extra.includes(x))} : sec));
  }
  // Kürze: „Wichtig vorab“ nur mit „keine Warnzeichen“ → erste Zeile des Abschnitts Sicherheit (eine Überschrift weniger).
  const vorab = merged.find(sec => sec.key === 'vorab');
  const sich = merged.find(sec => sec.key === 'sicherheit');
  if (vorab && sich && vorab.lines.length === 1 && vorab.lines[0].key === caseKey('concern.urgentSigns') && vorab.lines[0].state === 'verneint') {
    merged = merged.filter(sec => sec !== vorab).map(sec => (sec === sich ? {...sec, lines: [{...vorab.lines[0], text: 'Heute keine Warnzeichen'}, ...sec.lines]} : sec));
  }
  // Review PR10-8: Routinefragen heißen auf der Patientenseite „Allgemeine Gesundheitsfragen“ (wie die Überschrift im Gespräch); Erkrankungen
  // (eigener Bildschirm „Vor einer Spritze wichtig“) in Alltagssprache.
  const BACK = caseKey('concern.backSigns');
  merged = merged.map(sec => ({...sec, lines: sec.lines.map(x => {
    if (x.key === BACK) return {...x, text: ['verneint', 'nicht_beobachtet'].includes(x.state) ? 'Allgemeine Gesundheitsfragen: nichts davon trifft zu' : x.text.replace(/^Zusatzfragen( Rücken\/Nacken)?:/, 'Allgemeine Gesundheitsfragen:')};
    if (x.key === caseKey('concern.conditionKinds') && ['verneint', 'nicht_beobachtet'].includes(x.state)) return {...x, text: 'Erkrankungen: keine davon'};
    return x;
  })}));
  // R10-Review PR3-10: „Blutverdünner: Tabletten“ statt Optionstext mit doppelten Klammern.
  const kinds = (intake?.concern?.bloodThinnerKind ?? []).filter(v => THINNER_SHORT[v]);
  if (intake?.concern?.bloodThinner === 'ja' && kinds.length) merged = merged.map(sec => ({...sec, lines: sec.lines.map(x => (x.key === caseKey('concern.bloodThinner') ? {...x, text: `Blutverdünner: ${kinds.map(v => THINNER_SHORT[v]).join(', ')}`} : x))}));
  // R10-Review PR3-10: OP bzw. Implantat an der Stelle unter „Sicherheit“ (dort wurde gefragt), mit Stelle bei mehreren Stellen.
  const safetyNow = merged.find(sec => sec.key === 'sicherheit');
  if (safetyNow) {
    const moved = [];
    const many = merged.filter(sec => sec.locationId).length > 1;
    merged = merged.map(sec => {
      if (!sec.locationId) return sec;
      const op = sec.lines.filter(x => x.key === locationKey(sec.locationId, 'concern.siteSurgery'));
      moved.push(...op.map(x => ({...x, text: many ? `${String(sec.title).replace(/^(Hauptbeschwerde|Weitere Stelle): /, '')}: ${x.text}` : x.text})));
      return op.length ? {...sec, lines: sec.lines.filter(x => !op.includes(x))} : sec;
    });
    merged = merged.map(sec => (sec.key === 'sicherheit' ? {...sec, lines: [...sec.lines, ...moved]} : sec));
  }
  // Review PR2-6: „Blutverdünnung: Ja (übersprungen)“ liest sich, als wäre „Ja“ übersprungen.
  merged = merged.map(sec => ({...sec, lines: sec.lines.map(x => (x.key === caseKey('concern.bloodThinner') && /^Blutverdünnung: Ja \((übersprungen|nicht beantwortet|weiß ich nicht)\)$/.test(x.text) ? {...x, text: 'Blutverdünnung: ja – welche Art: offen'} : x))}));
  // Review PR2-6: Routinefragen als eigene Zeile unter „Sicherheit“, damit der Abschnitt einheitlich „Ihr Ziel“ heißt.
  const backLine = merged.find(sec => sec.key === 'alltag')?.lines.find(x => x.key === BACK);
  const safetySec = merged.find(sec => sec.key === 'sicherheit');
  if (backLine && safetySec) merged = merged.map(sec => (sec === safetySec ? {...sec, lines: [...sec.lines, backLine]} : sec.key === 'alltag' ? {...sec, lines: sec.lines.filter(x => x !== backLine)} : sec)).filter(sec => sec.key !== 'alltag' || sec.lines.length);
  // Kürze: Abschnitt nur mit wichtigster Einschränkung und Ziel heißt „Ihr Ziel“.
  const GOAL_KEYS = ['C:concern.mainLimitation', 'C:concern.limitationText', 'C:concern.goal'];
  const single = merged.filter(sec => sec.locationId).length === 1;
  return merged.map(sec => {
    if (sec.key === 'alltag' && sec.lines.every(x => GOAL_KEYS.includes(x.key))) return {...sec, title: 'Ihr Ziel', lines: sec.lines.map(x => ({...x, text: x.text.replace(/^Ihr Ziel: /, '')}))};
    // Eine Stelle: Überschrift ohne „Hauptbeschwerde:“.
    if (single && sec.locationId) return {...sec, title: sec.title.replace(/^Hauptbeschwerde: /, '')};
    return sec;
  });
}
// Bilder aus „bisher gemacht“ (A2) für „Hilfreich für den Termin“.
export const imagingOf = intake => {
  const main = mainLocation(intake?.concern?.locations);
  return (main?.details?.['concern.treatmentsTried'] ?? []).filter(x => ['roentgen', 'mrt', 'ct', 'ultraschall'].includes(x));
};
