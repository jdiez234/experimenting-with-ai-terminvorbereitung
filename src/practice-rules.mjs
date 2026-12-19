// Praxisregeln „abzuklären“ (Runde 8, O1, docs/R8-FACHENTSCHEIDUNGEN.md): quellenunabhängiges Sicherheitsnetz der ärztlichen
// Voranamnese. Geteiltes Modul ohne node:-Importe und ohne DOM; ausgeliefert unter /src/practice-rules.mjs an die Praxisoberfläche.
//
// Jede Regel ist eine Praxisregel (Entwurf) – KI-Festlegung, ärztliche Freigabe ausstehend. Sie stellt keine Diagnose, nennt keine
// Quelle und paraphrasiert keine Leitlinie: Sie nennt den Grund, warum etwas abzuklären ist, und den Klärungsschritt in ärztlicher
// Sprache (klinisches Allgemeinwissen, KI). Die Regeln laufen unabhängig von gesperrten Quellen und auch bei Kindern.
// Bedingungsformat wie `test` in src/knowledge.mjs, erweitert: {scope: 'location'|'case', all|any: [{field, includes|includesAny|
// includesAll|equals|in|notEmpty}]}. Bei scope 'location' wird jede Stelle einzeln geprüft (Felder an der Stelle, z. B. radiatesTo
// oder details['concern.observations']); der Hinweis nennt {Stelle}. `when` ergänzt Bedingungen, die das Format nicht abbildet.
import {R8_ORIGIN, R10_ORIGIN} from './portal-rules.mjs';
import {childArmSpared, childLegLimp, feverInText, fieldValue, injuredLocationIds, injuryLocationUnclear, isJointLocation, isLegSoftZone, isUnknown, possiblyInjuredLocationIds, PORTAL_FIELDS, regionOfDetailLocation, UNKNOWN} from './portal.mjs';
import {locationLabel, regionsOfZone, zoneById} from './bodymap.mjs';
// R11 (A11-14): die tatsächliche Angabe zum Unfall statt „ohne angegebenen Unfall“ (liest sich wie „kein Unfall“).
const accidentWord = i => (isUnknown(i, 'concern.injuryAny') ? 'Unfall unklar' : i?.concern?.injuryAny === 'nein' ? 'Unfall verneint'
  : (i?.prep?.skipped ?? []).some(k => /concern\.injuryAny$/.test(String(k))) ? 'Unfall übersprungen' : i?.concern?.injuryAny ? 'Unfall unklar' : 'Unfall nicht erfragt');

export const PRACTICE_RULE_LABEL = 'Praxisregel (Entwurf) – KI-Festlegung, ärztliche Freigabe ausstehend';
export const PRACTICE_RULE_BASIS = 'praxisregel';

const label = (field, value) => PORTAL_FIELDS[field]?.options?.find(o => o.value === value)?.label ?? String(value);
const list = (field, values) => (values ?? []).map(v => label(field, v)).join(', ');
const lowerFirst = text => String(text ?? '').replace(/^\p{Lu}(?!\p{Lu})/u, c => c.toLowerCase());
const BACK = ['Rücken', 'Nacken'];
const isBackNeck = l => BACK.includes(regionOfDetailLocation(l)) || regionsOfZone(zoneById(l?.zoneId)).some(r => BACK.includes(r));
const signsOf = intake => [...(intake?.concern?.urgentSigns ?? []), ...['textWarningRecheck', 'legRecheck', 'neuroRecheck'].flatMap(k => intake?.prep?.[k] ?? [])];

// Wert eines Felds an einer Stelle (Feld der Stelle selbst oder Angabe je Stelle) bzw. am Vorgang.
function valueAt(intake, location, field) {
  if (location) {
    // Review PR2-1: „Strahlt aus: Ja“ ohne Ziel zählt als Ausstrahlung (Ziel offen).
    if (field === 'radiatesTo') return (location.radiatesTo ?? []).length ? location.radiatesTo : location.radiation === 'ja' ? ['ziel_offen'] : [];
    if (field.startsWith('concern.') && location.details && field in location.details) return location.details[field];
    if (field.startsWith('concern.') && (location.detailStates ?? {})[field]) return null;
    if (['concern.observations', 'concern.tinglingWhere', 'concern.siteSurgery', 'concern.injuryWhen', 'concern.injuryHow', 'concern.walkingStop', 'concern.childFunction', 'concern.activities', 'concern.neckPattern', 'concern.footPattern', 'concern.since'].includes(field)) return null;
  }
  if (field === 'concern.urgentSigns') return signsOf(intake);
  return fieldValue(intake, field);
}
function test(intake, location, c) {
  const v = valueAt(intake, location, c.field);
  const arr = Array.isArray(v) ? v : v === null || v === undefined ? [] : [v];
  if (c.notEmpty) return arr.length > 0;
  if (c.equals !== undefined) return v === c.equals;
  if (c.in) return c.in.includes(v);
  if (c.includes !== undefined) return arr.includes(c.includes);
  if (c.includesAny) return c.includesAny.some(x => arr.includes(x));
  if (c.includesAll) return c.includesAll.every(x => arr.includes(x));
  return false;
}
const holds = (intake, location, cond) => (!cond.all || cond.all.every(c => (c.any ? c.any.some(x => test(intake, location, x)) : test(intake, location, c))))
  && (!cond.any || cond.any.some(c => (c.all ? c.all.every(x => test(intake, location, x)) : test(intake, location, c))));

// Seite einer Stelle (bei Rücken/Nacken mit Ausstrahlung die Seite der Ausstrahlungszone).
function sideOf(l) {
  const own = zoneById(l?.zoneId)?.side ?? l?.side ?? null;
  if (own) return own;
  const sides = [...new Set((l?.radiatesTo ?? []).map(z => zoneById(z)?.side).filter(Boolean))];
  return sides.length === 1 ? sides[0] : sides.length > 1 ? 'beidseits' : null;
}
const accidentPlaceText = intake => (intake?.identity?.accidentPlace ? label('identity.accidentPlace', intake.identity.accidentPlace) : isUnknown(intake, 'identity.accidentPlace') ? 'Ort unklar' : 'Ort nicht angegeben');
const D_ARZT = ['arbeit', 'arbeitsweg', 'schule_kita', 'ehrenamt'];
const FRESH = ['heute_gestern', 'tage'];
const injuryWhenOpen = (intake, l) => l?.detailStates?.['concern.injuryWhen'] === UNKNOWN || (intake?.prep?.skipped ?? []).includes(`L:${l?.id}:concern.injuryWhen`);
// Kinderpfad PR9 (Review M8-7/M8-17): Stellen, an denen Hüfterkrankungen im Kindesalter sich zeigen können.
const CHILD_HIP_REGIONS = ['Hüfte', 'Knie'];
const CHILD_HIP_ZONE = /oberschenkel|leiste|gesaess/;
const childHipLike = l => CHILD_HIP_REGIONS.includes(regionOfDetailLocation(l)) || CHILD_HIP_ZONE.test(zoneById(l?.zoneId)?.key ?? '');
// R10-Review F2-3 (Schleife 2): auch Fuß- und Kniemuster der Eltern („hinkt“, „will nicht mehr richtig auftreten“).
const childLimps = l => (l.details?.['concern.childFunction'] ?? []).some(x => ['hinkt', 'will_nicht_laufen'].includes(x))
  || (l.details?.['concern.footPattern'] ?? []).some(x => ['hinken', 'nicht_auftreten'].includes(x)) || (l.details?.['concern.kneePattern'] ?? []).includes('hinken')
  || (l.details?.['concern.activities'] ?? []).some(a => a.activity === 'gehen' && ['schwerer', 'nicht_moeglich'].includes(a.status));
const nightPain = l => (l.details?.['concern.childFunction'] ?? []).includes('nachts_wach') || (l.details?.['concern.triggers'] ?? []).includes('nachts') || (l.details?.['concern.kneePattern'] ?? []).includes('ruhe_nachts');
const FRESH_SINCE = ['heute_gestern', 'tage', 'wochen'];
const sinceAt = l => l?.details?.['concern.since'] ?? null;
// R10-Review F2-6 (Schleife 2): Unfallfrage mit „weiß ich nicht“ – an Stellen mit Beschwerden seit höchstens einigen Wochen nie als „kein Unfall“ werten.
// R10-Review F3-6 (Schleife 3): eine unklare bzw. übersprungene Dauer zählt wie „frisch“ (nie als „länger“).
const sinceOpen = l => !sinceAt(l) || ['unbekannt', 'schwer_zu_beschreiben', 'wechselnd'].includes(l?.detailStates?.['concern.since']);
const injuryUnknownAt = (intake, l) => isUnknown(intake, 'concern.injuryAny') && (FRESH_SINCE.includes(sinceAt(l)) || sinceOpen(l));
const sinceText = l => (sinceAt(l) && !sinceOpen(l) ? lowerFirst(label('concern.since', sinceAt(l))) : 'Dauer unklar');
// R10-Review F2-7: Unfall vor 1–6 Wochen mit fortbestehenden Zeichen (dicker, knickt weg, schwächer) oder einer Tätigkeit, die nicht geht.
const subacuteInjuryAt = (intake, l) => injuredLocationIds(intake).includes(l?.id) && l?.details?.['concern.injuryWhen'] === 'wochen'
  && ((l.details?.['concern.observations'] ?? []).some(x => ['schwellung', 'wegknicken', 'kraft_weniger'].includes(x)) || (l.details?.['concern.activities'] ?? []).some(a => a.status === 'nicht_moeglich'));
// R10-Review F3-8 (Schleife 3): ab dem Laufalter (1 Jahr; Praxisregel (Entwurf), Altersgrenze ärztlich freizugeben).
export const CHILD_MIN_AGE = 1;
const childAge = intake => { const age = intake?.prep?.audience?.age; return Number.isInteger(age) && age >= CHILD_MIN_AGE && age <= 17 ? age : null; };
// R10-Review F3-5: Beispiele für übersehene Verletzungen je Region (klinisches Allgemeinwissen, KI); sonst ohne Beispiel.
const INJURY_EXAMPLES = {'Hand/Handgelenk': 'Kahnbein, SL-Band', 'Fuß/Sprunggelenk': 'Außenband, Syndesmose, Basis Mittelfußknochen V, Processus lateralis tali', Knie: 'Kreuzband, Meniskus, Tibiakopf',
  Schulter: 'Rotatorenmanschette, Tuberculum majus, Luxation', Ellenbogen: 'Radiuskopf'};
const injuryExamples = l => (INJURY_EXAMPLES[regionOfDetailLocation(l)] ? ` (z. B. ${INJURY_EXAMPLES[regionOfDetailLocation(l)]})` : '');
// Erwachsene: Ruhe- und Nachtschmerz an einer Gelenk- bzw. Nicht-Wirbelsäulenstelle ohne Unfall (Review M8-17, vorsichtigere Variante).
const restNightAt = (intake, l) => !isBackNeck(l) && !possiblyInjuredLocationIds(intake).includes(l.id) && ['ruhe', 'nachts'].every(x => (l.details?.['concern.triggers'] ?? []).includes(x));

// PR1–PR12 (Wortlaut der Hinweise laut docs/R8-FACHENTSCHEIDUNGEN.md, O1), PR13/PR14 laut docs/R10-SPEZIFIKATION.md (Entscheidung 6), PR15 und Ergänzungen
// aus Prüfschleife 2 (docs/R10-REVIEW-FACHLICH-2.md, alle Entwurf). Jede nennt eine Handlung.
export const PRACTICE_RULES = Object.freeze([
  {id: 'PR1', condition: {scope: 'location', all: [{field: 'radiatesTo', notEmpty: true}, {field: 'concern.observations', includesAny: ['kribbeln', 'kraft_weniger']}]},
    text: ({where, intake: i, location: l}) => `Ausstrahlung mit Kribbeln/Schwäche laut Patient (${where}; Ort: ${list('concern.tinglingWhere', valueAt(i, l, 'concern.tinglingWhere')) || 'nicht angegeben'}): neurologische Untersuchung der betroffenen Extremität, Kraftgrad dokumentieren.`},
  {id: 'PR2', condition: {scope: 'location', all: [{field: 'concern.observations', includes: 'kraft_weniger'}]},
    text: ({where}) => `Kraftminderung laut Patient (${where}): gezielte Kraftprüfung vor einer Einordnung als Schmerzhemmung.`},
  // Review M8-9/M8-10: an Gelenken schon „gerötet/warm“ allein; an Beinstellen ohne Gelenk (Wade, Schienbein, Oberschenkel, Kniekehle) schon
  // „dicker“ oder „warm“ – dort Thrombose und Infektion statt „degenerativ“.
  // R10-Review F2-4/F2-11 (Schleife 2, Entwurf): auch „dick, gerötet oder warm“ in den Beobachtungen der Eltern (Kinder, auch unter 6 Jahren) und der akute Großzeh.
  {id: 'PR3', condition: {scope: 'location', any: [{field: 'concern.observations', includesAll: ['schwellung', 'rot_warm']}, {field: 'concern.observations', includes: 'rot_warm'}, {field: 'concern.observations', includes: 'schwellung'},
    {field: 'concern.childFunction', includes: 'dick_rot_warm'}, {field: 'concern.footPattern', includes: 'grosszehe_akut'}]},
    when: ({location: l}) => { const o = l.details?.['concern.observations'] ?? []; return (o.includes('schwellung') && o.includes('rot_warm')) || (o.includes('rot_warm') && isJointLocation(l)) || isLegSoftZone(l)
      || (l.details?.['concern.childFunction'] ?? []).includes('dick_rot_warm') || (l.details?.['concern.footPattern'] ?? []).includes('grosszehe_akut'); },
    text: ({where, intake, location: l}) => {
      // R10-Review F3-4 (Schleife 3): nach (möglichem) Unfall an der Stelle Fraktur bzw. Fugenverletzung vor Infekt.
      if ((l.details?.['concern.childFunction'] ?? []).includes('dick_rot_warm') && possiblyInjuredLocationIds(intake).includes(l.id)) return `Kind nach Unfall, laut Eltern dick, gerötet oder warm (${where}): Fraktur bzw. Fugenverletzung klären; bei Fieber, fehlender Unfallplausibilität oder Zunahme ohne Belastung Infektion mitbedenken; Bildgebung ärztlich entscheiden.`;
      if ((l.details?.['concern.childFunction'] ?? []).includes('dick_rot_warm')) return `Kind: ${where} laut Eltern dick, gerötet oder warm: septische Arthritis bzw. Osteomyelitis zuerst ausschließen (Temperatur, Belastbarkeit, ganze Extremität); heute ärztlich sichten.`;
      if ((l.details?.['concern.footPattern'] ?? []).includes('grosszehe_akut')) return `Großzeh laut Patient plötzlich rot, heiß und dick (${where}): akute Gelenkentzündung – septische Arthritis zuerst ausschließen, besonders bei Diabetes; heute ärztlich sichten.`;
      const o = l.details?.['concern.observations'] ?? [];
      const parts = [o.includes('schwellung') ? 'dick' : null, o.includes('rot_warm') ? 'rot/warm' : null].filter(Boolean).join(' und ');
      return isLegSoftZone(l) ? `${where} laut Patient ${parts}: tiefe Venenthrombose und Infektion abklären.`
        : `${where} laut Patient ${parts}: entzündliche oder infektiöse Ursache abklären, bevor degenerativ eingeordnet wird.`;
    }},
  {id: 'PR4', condition: {scope: 'case', any: [{field: 'concern.urgentSigns', includes: 'fieber'}]}, when: ({intake}) => (intake?.concern?.locations ?? []).length > 0,
    // Review M8-8: verneintes Fieber („kein Fieber“) zählt nicht.
    alsoWhen: ({intake}) => feverInText(intake?.concern?.text) && (intake?.concern?.locations ?? []).length > 0,
    // R10-Review F2-15 (Schleife 2, Entwurf): an Rücken- und Nackenstellen spinale Infektion, am Nacken zusätzlich Meningismus; Stufe unverändert.
    text: ({intake: i}) => {
      const locs = i?.concern?.locations ?? [];
      const spine = locs.some(isBackNeck);
      const neck = locs.some(l => regionOfDetailLocation(l) === 'Nacken' || regionsOfZone(zoneById(l?.zoneId)).includes('Nacken'));
      return `Fieber mit Gelenk- bzw. Rückenbeschwerden angegeben: Infekt als Ursache abklären${spine ? '; spinale Infektion (Spondylodiszitis, epiduraler Abszess) mitbedenken' : ''}${neck ? '; bei Nackensteife mit Fieber Meningismus prüfen' : ''}.`;
    }},
  {id: 'PR5', condition: {scope: 'location', all: [{field: 'concern.siteSurgery', includesAny: ['kuenstliches_gelenk', 'metall']},
    {any: [{field: 'concern.observations', includesAny: ['schwellung', 'rot_warm']}, {field: 'concern.urgentSigns', includesAny: ['fieber', 'nach_eingriff_gelenk']}]}]},
    text: ({where}) => `Implantat an der ${where} mit Entzündungszeichen: Implantatinfekt erwägen, unabhängig vom Abstand zur Operation.`},
  // Review M8-3: auch bei unklarer Stellenzuordnung (alle Stellen möglicherweise verletzt) und bei unbekanntem Zeitpunkt.
  // R10-Review F2-6 (Schleife 2): auch bei Unfallfrage „weiß ich nicht“ an Stellen mit Beschwerden seit höchstens einigen Wochen; F2-7: PR6b (Unfall vor 1–6 Wochen
  // mit fortbestehenden Zeichen) ohne „heute sichten“.
  {id: 'PR6', condition: {scope: 'location', all: []}, when: ({intake, location: l}) => (injuredLocationIds(intake).includes(l.id) && (FRESH.includes(valueAt(intake, l, 'concern.injuryWhen')) || injuryWhenOpen(intake, l)))
      || (injuryLocationUnclear(intake) && possiblyInjuredLocationIds(intake).includes(l.id)) || injuryUnknownAt(intake, l) || subacuteInjuryAt(intake, l),
    text: ({where, intake: i, location: l}) => {
      if (injuryUnknownAt(i, l) && !injuredLocationIds(i).includes(l.id)) return `Unfall unklar („weiß ich nicht“; ${where}, ${sinceText(l)}): Verletzung erfragen; bei Schwellung oder fehlender Belastbarkeit Fraktur und Instabilität klären; Bildgebung ärztlich entscheiden.`;
      if (subacuteInjuryAt(i, l) && !injuryLocationUnclear(i)) return `Unfall vor 1–6 Wochen mit fortbestehenden Beschwerden (${where}, ${list('concern.injuryHow', valueAt(i, l, 'concern.injuryHow')) || 'Hergang nicht angegeben'}): übersehene Fraktur oder Bandverletzung${injuryExamples(l)} mitbedenken; Bildgebung ärztlich entscheiden (PR6b, Entwurf).`;
      const unclearSite = injuryLocationUnclear(i);
      const when = unclearSite ? 'Zuordnung des Unfalls zu dieser Stelle unklar' : injuryWhenOpen(i, l) ? 'Zeitpunkt unklar' : lowerFirst(label('concern.injuryWhen', valueAt(i, l, 'concern.injuryWhen')));
      return `${unclearSite || injuryWhenOpen(i, l) ? 'Möglicherweise frische Verletzung' : 'Frische Verletzung'} (${where}, ${when}, ${list('concern.injuryHow', valueAt(i, l, 'concern.injuryHow')) || 'Hergang nicht angegeben'}): Instabilität und Fraktur klären; Bildgebung ärztlich entscheiden; Unfallweg (D-Arzt) prüfen, wenn der Ort Arbeit, Weg oder Schule ist${D_ARZT.includes(i?.identity?.accidentPlace) ? ` (laut Patient: ${accidentPlaceText(i)})` : ''}.`;
    }},
  {id: 'PR7', condition: {scope: 'case', any: [{field: 'concern.backSigns', includesAny: ['krebs', 'gewichtsverlust', 'nachtschmerz', 'kortison', 'osteoporose', 'abwehr', 'wirbelsaeulen_op']},
    {field: 'concern.conditionKinds', includesAny: ['krebs', 'osteoporose', 'abwehr']}]},
    when: ({intake}) => (intake?.concern?.backSigns ?? []).some(x => x !== 'keine') || (intake?.concern?.locations ?? []).some(isBackNeck),
    // Review M8-17 (Erwachsene, vorsichtigere Variante): Ruhe- und Nachtschmerz an einer Stelle außerhalb der Wirbelsäule ohne Unfall.
    alsoWhen: ({intake}) => !childAge(intake) && (intake?.concern?.locations ?? []).some(l => restNightAt(intake, l)),
    text: ({intake: i}) => {
      const items = [...(i?.concern?.backSigns ?? []).filter(x => x !== 'keine').map(x => label('concern.backSigns', x)), ...(i?.concern?.conditionKinds ?? []).filter(x => ['krebs', 'osteoporose', 'abwehr'].includes(x)).map(x => `${label('concern.conditionKinds', x)} (aus den Gesundheitsfragen)`)];
      const spine = (i?.concern?.locations ?? []).some(isBackNeck);
      const night = childAge(i) ? [] : (i?.concern?.locations ?? []).filter(l => restNightAt(i, l)).map(l => locationLabel(l) ?? 'Stelle');
      // Review M8-19: an Stellen außerhalb der Wirbelsäule nicht „Rücken/Nacken“ nennen.
      const head = items.length ? (spine ? `Zusatzangaben bei Rücken/Nacken (${items.join('; ')})` : `Allgemeine Gesundheitsangaben (${items.join('; ')})`) : null;
      // R10-Review F2-17 (Schleife 2, Entwurf): Osteoporose bzw. Kortison mit frischem Rückenschmerz ohne Unfall → Wirbelkörperfraktur nennen.
      const bone = [...(i?.concern?.backSigns ?? []), ...(i?.concern?.conditionKinds ?? [])].some(x => ['osteoporose', 'kortison'].includes(x));
      const freshSpine = (i?.concern?.locations ?? []).some(l => isBackNeck(l) && ['heute_gestern', 'tage'].includes(sinceAt(l)) && !possiblyInjuredLocationIds(i).includes(l.id));
      const fracture = bone && freshSpine ? ', insbesondere osteoporotische Wirbelkörperfraktur; Klopfschmerz prüfen; Bildgebung ärztlich entscheiden'
        // R10-Review F3-19 (Schleife 3, Entwurf): Krebs in der Vorgeschichte an der Wirbelsäule.
        : spine && [...(i?.concern?.backSigns ?? []), ...(i?.concern?.conditionKinds ?? [])].includes('krebs') ? ', insbesondere Wirbelsäulenmetastase bzw. pathologische Fraktur; neurologischen Status und Klopfschmerz prüfen; Bildgebung ärztlich entscheiden' : '';
      return [head ? `${head}: spezifische Ursache erwägen${fracture}${spine ? ', bevor als nicht-spezifisch eingeordnet wird' : ''}.` : null,
        night.length ? `Ruhe- und Nachtschmerz ohne Unfall (${night.join('; ')}): andere Ursachen abgrenzen (Praxisregel (Entwurf)).` : null].filter(Boolean).join(' ');
    }},
  {id: 'PR8', condition: {scope: 'case', all: [{field: 'concern.bloodThinner', equals: 'ja'}]},
    text: ({intake: i}) => `Blutverdünnung laut Patient (${[list('concern.bloodThinnerKind', i?.concern?.bloodThinnerKind), i?.concern?.bloodThinnerName ? `„${i.concern.bloodThinnerName}“` : ''].filter(Boolean).join(', ') || 'Art nicht angegeben'}): vor Punktion oder Injektion Wirkstoff und letzte Einnahme klären.`},
  // Review M8-7/M8-17: 2–17 Jahre; Hüfte, Gesäß, Leiste, Oberschenkel oder Knie mit Hinken bzw. Gehverweigerung oder erschwertem Gehen.
  // Zusammengelegt (Obergrenze zwölf Regeln) mit nächtlichem Schmerz ohne Unfall bei Kindern/Jugendlichen.
  {id: 'PR9', condition: {scope: 'case', all: []}, ownCondition: true,
    when: ({intake}) => childAge(intake) !== null && (intake?.concern?.locations ?? []).some(l => (childHipLike(l) && childLimps(l)) || (nightPain(l) && !possiblyInjuredLocationIds(intake).includes(l.id))),
    text: ({intake: i}) => {
      const locs = i?.concern?.locations ?? [];
      const hip = locs.filter(l => childHipLike(l) && childLimps(l)).map(l => locationLabel(l) ?? 'Stelle');
      const night = locs.filter(l => nightPain(l) && !possiblyInjuredLocationIds(i).includes(l.id)).map(l => locationLabel(l) ?? 'Stelle');
      // R10-Review F3-17: an der Hüfte selbst ohne den Satz zur Fortleitung.
      const atHip = locs.filter(l => childHipLike(l) && childLimps(l)).every(l => regionOfDetailLocation(l) === 'Hüfte');
      return [hip.length ? `Kind/Jugendliche mit Hinken oder Gehverweigerung und Schmerz an Hüfte, Oberschenkel oder Knie (${hip.join('; ')}): Hüfte mituntersuchen${atHip ? '' : ' (Knie- und Oberschenkelschmerz kann von der Hüfte ausgehen)'}.` : null,
        night.length ? `Kind/Jugendliche: nächtliche Schmerzen (${night.join('; ')}) ohne Unfall: knöcherne Ursache (Tumor, Infekt) mitbedenken; Bildgebung ärztlich entscheiden.` : null].filter(Boolean).join(' ');
    }},
  {id: 'PR10', condition: {scope: 'location', all: [{field: 'concern.walkingStop', equals: 'stehen_reicht'}]},
    text: () => 'Besserung beim Gehen schon durch Stehenbleiben: Gefäßursache mitbedenken (Pulsstatus).'},
  // Review M8-2: auch die Rückfragen R1b/R1c/R1d mit „weiß ich nicht“.
  {id: 'PR11', condition: {scope: 'case', all: []}, when: ({intake}) => ['concern.urgentSigns', 'prep.textWarningRecheck', 'prep.legRecheck', 'prep.neuroRecheck'].some(f => isUnknown(intake, f)), ownCondition: true,
    text: ({intake: i}) => `${isUnknown(i, 'concern.urgentSigns') ? 'Warnzeichenfrage' : 'Rückfrage zu den Warnzeichen'} mit „weiß ich nicht“ beantwortet: bei Sichtung bzw. im Termin zuerst nachfragen.`},
  // Review M8-1: auch Kribbeln/Taubheit am Po (Laienangabe zum Gesäß- bzw. Intimbereich).
  {id: 'PR12', condition: {scope: 'location', any: [{field: 'concern.tinglingWhere', includesAny: ['beide_beine', 'beide_arme', 'gesaess']}]},
    // R10-Review F2-8/DR2-5 (Schleife 2): Wortlaut nach Ort – Beine/Po wie bisher (Kauda, Reithose); beide Arme: zervikale Myelopathie, ohne Reithose.
    text: ({intake: i, location: l}) => {
      const where = valueAt(i, l, 'concern.tinglingWhere') ?? [];
      const lower = where.includes('beide_beine') || where.includes('gesaess');
      const arms = where.includes('beide_arme');
      const lowerText = `Gefühlsstörung ${where.includes('gesaess') && !where.includes('beide_beine') ? 'am Gesäß' : 'an beiden Beinen'} laut Patient: zentrale oder rückenmarksnahe Ursache (auch Kauda) mitbedenken; Blase/Darm und Sensibilität im Gesäß- und Intimbereich aktiv nachfragen`;
      const armText = 'Gefühlsstörung an beiden Armen laut Patient: zervikale Myelopathie bzw. zentrale Ursache mitbedenken; Gang, Feinmotorik, Reflexe und Pyramidenbahnzeichen prüfen; Blasenfunktion nachfragen';
      const both = (valueAt(i, l, 'concern.neckPattern') ?? []).some(x => ['ungeschickt', 'gang_unsicher'].includes(x)) && arms ? ' (zusammen mit PR13)' : '';
      return `${[lower ? lowerText : null, arms ? armText : null].filter(Boolean).join('. ')}${both}; heute ärztlich sichten.`;
    }},
  // Runde 10 (Entscheidung 6, Entwurf; klinisches Allgemeinwissen, KI): PR13 Zeichen am Hals-/Nackenmark, PR14 tägliche Entzündungshemmer mit Risiko.
  {id: 'PR13', r10: true, condition: {scope: 'location', all: [{field: 'concern.neckPattern', includesAny: ['ungeschickt', 'gang_unsicher']}]},
    // R10-Review DR2-5: ohne Ich-Form der Patientenoption.
    text: ({where, intake: i, location: l}) => `Feinmotorik- oder Gangstörung laut Patient (${where}: ${(valueAt(i, l, 'concern.neckPattern') ?? []).filter(x => x !== 'keine').map(x => ({ungeschickt: 'Hände ungeschickter, z. B. beim Knöpfen oder Schreiben', gang_unsicher: 'Gang unsicherer'})[x] ?? label('concern.neckPattern', x)).join(', ')}): Myelopathiezeichen prüfen (Gang, Feinmotorik, Reflexe); Blasenfunktion nachfragen; heute ärztlich sichten.`},
  // R10-Review F2-9 (Schleife 2, Entwurf): Kortison bzw. Abwehrschwäche zählt als Risiko; sind die Erkrankungen nicht erfragt, nennt PR14 das (ohne zusätzliche Patientenfrage).
  {id: 'PR14', r10: true, condition: {scope: 'case', all: [{field: 'concern.painMeds', equals: 'taeglich'}, {field: 'concern.painMedKind', includes: 'nsar'}]},
    when: ({intake}) => nsarRisks(intake).length > 0 || !conditionsAsked(intake),
    text: ({intake: i}) => {
      const risks = nsarRisks(i);
      return risks.length ? `Tägliche Einnahme entzündungshemmender Schmerzmittel laut Patient bei ${risks.join(', ')}: vor weiterer Medikation Magen-, Nieren-, Herz-Kreislauf- und Blutungsrisiko klären.`
        : 'Tägliche Einnahme entzündungshemmender Schmerzmittel laut Patient; Erkrankungen nicht erfragt: Magen-, Nieren-, Herz-Kreislauf- und Blutungsrisiko im Termin erfragen.';
    }},
  // R10-Review F2-3 (Schleife 2): PR15 Kind belastet das Bein nicht bzw. hinkt ohne Unfall an einer Beinstelle einschließlich Fuß und Unterschenkel (2–15 Jahre).
  {id: 'PR15', r10: true, condition: {scope: 'location', all: []}, when: ({intake, location: l}) => { const a = childAge(intake); return a !== null && a <= 15 && childLegLimp(l) && !possiblyInjuredLocationIds(intake).includes(l.id); },
    // R10-Review F3-10 (Schleife 3): „ohne angegebenen Unfall“ bzw. „Unfall unklar“ (kein Widerspruch zu PR6).
    text: ({where, intake: i, location: l}) => `Kind belastet das Bein nicht bzw. hinkt (${accidentWord(i)}; ${where}${sinceAt(l) ? `, ${lowerFirst(label('concern.since', sinceAt(l)))}` : ''}): knöcherne oder infektiöse Ursache und okkulte Fraktur mitbedenken; Temperatur, Hüfte und ganze Extremität untersuchen; Bildgebung ärztlich entscheiden${['heute_gestern', 'tage'].includes(sinceAt(l)) ? '; heute ärztlich sichten' : ''}.`},
  // R10-Review F3-9 (Schleife 3): PR16 Kind schont den Arm ohne angegebenen Unfall (1–15 Jahre) – Radiusköpfchensubluxation (Zug am Arm), Fraktur, Infekt.
  {id: 'PR16', r10: true, condition: {scope: 'location', all: []}, when: ({intake, location: l}) => { const a = childAge(intake); return a !== null && a <= 15 && childArmSpared(l) && !possiblyInjuredLocationIds(intake).includes(l.id); },
    text: ({where, intake: i, location: l}) => `Kind schont den Arm (${accidentWord(i)}; ${where}${sinceAt(l) ? `, ${lowerFirst(label('concern.since', sinceAt(l)))}` : ''}): nach Zug am Arm fragen; Fraktur (Schlüsselbein bis Unterarm) und Infekt mitbedenken; ganze Extremität und Temperatur untersuchen; Bildgebung ärztlich entscheiden${['heute_gestern', 'tage'].includes(sinceAt(l)) ? '; heute ärztlich sichten' : ''}.`}
].map(r => Object.freeze({...r, origin: r.r10 ? R10_ORIGIN : R8_ORIGIN, label: PRACTICE_RULE_LABEL})));

// Risiken für PR14 (Blutverdünnung, Niere, Magen, Kortison bzw. Abwehrschwäche, ab 65 Jahren) und ob die Erkrankungen erfragt wurden.
function nsarRisks(i) {
  const kinds = i?.concern?.conditionKinds ?? [];
  const steroid = (i?.concern?.backSigns ?? []).includes('kortison') || kinds.includes('abwehr');
  // R10-Review F3-15 (Schleife 3, Entwurf): Neigung zu Blutungen bzw. Thrombosen zählt als Risiko.
  return [i?.concern?.bloodThinner === 'ja' ? 'Blutverdünnung' : null, ...kinds.filter(x => ['niere', 'magen', 'blutung_thrombose'].includes(x)).map(x => label('concern.conditionKinds', x)),
    steroid ? 'Kortison bzw. Abwehrschwäche' : null, Number.isInteger(i?.prep?.audience?.age) && i.prep.audience.age >= 65 ? `${i.prep.audience.age} Jahre` : null].filter(Boolean);
}
const conditionsAsked = i => (i?.concern?.conditionKinds ?? []).length > 0 || isUnknown(i, 'concern.conditionKinds') || Boolean(i?.concern?.answerStates?.['concern.conditionKinds']);
// Ausgelöste Praxisregeln eines Vorgangs: [{id, text, scope, locationId, basis, label, origin}]. Keine Diagnose, keine Quelle.
export function practiceRuleHits(intake) {
  const out = [];
  const locations = intake?.concern?.locations ?? [];
  for (const rule of PRACTICE_RULES) {
    const push = location => out.push({id: rule.id, text: rule.text({intake, location, where: location ? locationLabel(location) ?? 'Stelle' : null, side: location ? sideOf(location) : null}),
      scope: rule.condition.scope, locationId: location?.id ?? null, basis: PRACTICE_RULE_BASIS, label: PRACTICE_RULE_LABEL, origin: rule.origin});
    if (rule.condition.scope === 'location') {
      for (const l of locations) if (holds(intake, l, rule.condition) && (!rule.when || rule.when({intake, location: l}))) push(l);
      continue;
    }
    const base = rule.ownCondition ? true : holds(intake, null, rule.condition);
    if ((base && (!rule.when || rule.when({intake}))) || (rule.alsoWhen && rule.alsoWhen({intake}))) push(null);
  }
  return out;
}
export const sideOfLocation = sideOf;
