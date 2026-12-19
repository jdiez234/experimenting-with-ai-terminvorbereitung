// Hinweise „mögliche operative Relevanz – ärztlich prüfen“ und ärztliche OP-Markierung (Runde 9, Paket R9-O, docs/R9-OP.md).
// Geteiltes Modul ohne node:-Importe und ohne DOM; ausgeliefert unter /src/op-hints.mjs an die Praxisoberfläche.
//
// Grundsätze (KI-Fachgremium R9, ärztliche Freigabe ausstehend):
// - Die Software stellt keine OP-Indikation. Jeder Hinweis endet mit „operative Abklärung erwägen – ärztlich prüfen“, nennt seinen Grund
//   (short ≤ 60 Zeichen, text lang) und seine Basis. Keine Wahrscheinlichkeiten, keine Formulierung „OP nötig/indiziert“.
// - basis 'quelle': nur aus abgerufenen, nicht gesperrten und nicht abgelaufenen Quellen der Wissensbasis (src/knowledge.mjs) mit
//   Fundstelle (sourceRef); nur im Geltungsbereich der Wissensbasis (Erwachsene, DEFAULT_MIN_AGE der Entscheidungshilfe).
//   Ist die Quelle nicht (mehr) nutzbar, entfällt der Hinweis.
// - basis 'praxisregel': „Praxisregel (Entwurf)“ ohne Quelle und ohne Leitlinienparaphrase (klinisches Allgemeinwissen, KI); alle Alter.
// - Hinweise nur an der verletzten Stelle (injuredLocationIds), nie an einer unverletzten Nebenstelle.
// - Weder Hinweise noch Markierung gelangen in die Patientensicht (src/portal-actions.mjs → intakeView ist eine Positivliste).
import {injuredLocationIds, isJointLocation, PORTAL_FIELDS, regionOfDetailLocation, UNKNOWN} from './portal.mjs';
import {locationLabel} from './bodymap.mjs';
import {KNOWLEDGE_BASE} from './knowledge.mjs';
import {ageOf, DEFAULT_MIN_AGE, usableSource} from './decision-aid.mjs';
import {PRACTICE_RULE_LABEL, sideOfLocation} from './practice-rules.mjs';
import {R10_ORIGIN} from './portal-rules.mjs';

export const R9_ORIGIN = 'KI-Festlegung R9, ärztliche Freigabe ausstehend';
export const OP_HINT_TITLE = 'Mögliche operative Relevanz – ärztlich prüfen';
export const OP_HINT_ACTION = 'operative Abklärung erwägen – ärztlich prüfen';
export const OP_SHORT_MAX = 60;
export const OP_BASIS_LABELS = Object.freeze({quelle: 'Quelle der Wissensbasis (Paraphrase, KI-Zuordnung der Laienangaben)', praxisregel: PRACTICE_RULE_LABEL});

// Ärztliche Markierung (Aktion markSurgery, nur Arztrolle).
export const SURGERY_STATUSES = Object.freeze(['op_pruefen', 'op_beratung', 'konservativ']);
export const SURGERY_LABELS = Object.freeze({op_pruefen: 'OP-Indikation prüfen', op_beratung: 'OP-Beratung einplanen', konservativ: 'Konservativ'});
export const SURGERY_NOTE_MAX = 300;

const label = (field, value) => PORTAL_FIELDS[field]?.options?.find(o => o.value === value)?.label ?? String(value);
const lowerFirst = text => String(text ?? '').replace(/^\p{Lu}(?!\p{Lu})/u, c => c.toLowerCase());
const obsAt = l => l?.details?.['concern.observations'] ?? [];
const howAt = l => l?.details?.['concern.injuryHow'] ?? [];
const whenAt = l => l?.details?.['concern.injuryWhen'] ?? null;
const whenOpen = (intake, l) => l?.detailStates?.['concern.injuryWhen'] === UNKNOWN || (intake?.prep?.skipped ?? []).includes(`L:${l?.id}:concern.injuryWhen`);
const activityAt = (l, activity) => (l?.details?.['concern.activities'] ?? []).find(a => a.activity === activity)?.status ?? null;
const signsOf = intake => [...new Set([...(intake?.concern?.urgentSigns ?? []), ...['textWarningRecheck', 'legRecheck', 'neuroRecheck'].flatMap(k => intake?.prep?.[k] ?? [])])];
const regionOf = l => regionOfDetailLocation(l);
// Kurzname der Stelle für short: Region und Seite (ohne Seite die Bezeichnung der Stelle).
const shortWhere = l => { const r = regionOf(l); const side = sideOfLocation(l); return r && r !== 'andere Stelle' ? `${r}${side ? ` ${side}` : ''}` : (locationLabel(l) ?? 'Stelle'); };
const clampShort = text => (text.length <= OP_SHORT_MAX ? text : `${text.slice(0, OP_SHORT_MAX - 1).trimEnd()}…`);

// Alter für den Geltungsbereich der Quellen: Angabe der Vorbereitung, sonst Geburtsdatum am Auswertungstag.
function ageFor(intake, ctx) {
  const a = intake?.prep?.audience?.age;
  return Number.isInteger(a) ? a : ageOf(intake, {patient: ctx.patient ?? null, date: ctx.date ?? null});
}
// Quellenangabe {sourceId, locator, title, registry, license?, attribution?, changes?} oder null, wenn die Quelle nicht nutzbar ist.
export function sourceRefOf(sourceId, locator, {kb = KNOWLEDGE_BASE, date = null} = {}) {
  const source = (kb?.sources ?? []).find(s => s.id === sourceId);
  if (!usableSource(source, date)) return null;
  return {sourceId, locator, title: source.title, registry: source.registry, version: source.version, url: source.url, retrievedAt: source.retrievedAt,
    ...(source.license ? {license: source.license, licenseUrl: source.licenseUrl, copyright: source.copyright, attribution: source.attribution, changes: source.changes} : {})};
}

// Zeitfenster „frisch“: bis 6 Wochen (Antwortoptionen „heute/gestern“, „letzte 7 Tage“, „vor 1 bis 6 Wochen“) oder Zeitpunkt unklar bzw. nicht
// angegeben (vorsichtigere Variante). Nur „vor mehr als 6 Wochen“ liegt außerhalb. 187-055 (PDF S. 22) nennt „akut < 6 Wochen“.
// R9-Review O9-2/O9-3: gilt für OP-Q1, OP-Q2, die Blockade in OP-P1, OP-P4 und den Unfall als Zeichen in OP-P2 (Kopplung an die Definition
// des traumatischen Risses der Quelle: plötzlicher Beginn nach ausreichendem Trauma).
const FRESH_WINDOW = ['heute_gestern', 'tage', 'wochen'];
const fresh = (intake, l) => FRESH_WINDOW.includes(whenAt(l)) || whenOpen(intake, l) || !whenAt(l);
const whenText = (intake, l) => (whenOpen(intake, l) ? 'Zeitpunkt unklar' : whenAt(l) ? lowerFirst(label('concern.injuryWhen', whenAt(l))) : 'Zeitpunkt nicht angegeben');
// R9-Review O9-12: OP-Q1 nur an den Schulterzonen ohne Schulterblatt.
const shoulderJoint = l => regionOf(l) === 'Schulter' && !/^schulterblatt-/.test(String(l?.zoneId ?? ''));
// R9-Review O9-1: OP-Q1 nur über Funktionszeichen (Kraft, Überkopf); „herausgesprungen“ ist ein eigenes Mechanikzeichen in OP-P1.
const shoulderSigns = l => [obsAt(l).includes('kraft_weniger') ? 'Arm schwächer' : null, activityAt(l, 'ueberkopf') === 'nicht_moeglich' ? 'Arm über Kopf heben geht nicht' : null].filter(Boolean);
const dislocated = l => howAt(l).includes('ausgerenkt');
const kneeLockSigns = l => [obsAt(l).includes('streckt_nicht') ? 'lässt sich plötzlich nicht ganz strecken' : null, obsAt(l).includes('haengenbleiben') ? 'bleibt hängen bzw. klemmt' : null].filter(Boolean);
const IMPLANT = ['kuenstliches_gelenk', 'metall'];
const IMPLANT_TEXT = Object.freeze({kuenstliches_gelenk: 'künstliches Gelenk', metall: 'Metall (Platte, Schrauben oder Nagel)'});
// R9-Review O9-5: Sehnenriss-Konstellation (Achillessehne, distale Bizepssehne) an Ferse/Wade, Ellenbeuge, Oberarm vorne.
const TENDON_ZONE = /^(ferse|wade|ellenbogen-vorne|oberarm-vorne)-/;
const tendonSite = l => TENDON_ZONE.test(String(l?.zoneId ?? ''));
// R9-Review O9-12: bei unbekanntem Alter in Quellenhinweisen den Geltungsbereich nennen.
const scopeNote = age => (age === null || age === undefined ? '; Alter unbekannt – Geltungsbereich (Erwachsene) prüfen' : '');

// OP-Q1, OP-Q2: quellengestützt; OP-P1, OP-P2, OP-P4, OP-P5: Praxisregel (Entwurf). Höchstens sechs Regeln (Alarmmüdigkeit, docs/R9-OP.md).
// R9-Review O9-5: OP-P3 (Warnzeichen Fehlstellung/Luxation/Wunde) gestrichen – der Fall ist bereits Stufe 1, die Zeile wiederholte nur das
// Warnzeichen und war bei mehreren Stellen falsch lokalisiert (O9-4). Vorsichtigere Variante ohne Verlust: Stufe 1 bleibt unverändert.
export const OP_RULES = Object.freeze([
  {id: 'OP-Q1', basis: 'quelle', scope: 'location', sourceId: 'dgou-187-055',
    locator: 'Langfassung Abschn. 7.1 mit Empfehlung 19 (akute Rupturen, v. a. Subscapularis, ohne Kranialisierung oder fortgeschrittene Atrophie) und Hinweis auf Versorgung innerhalb von 3 Wochen nach Trauma (PDF S. 33–34, gedruckt S. 32–33); Ätiologie Trauma einschließlich Luxation bei Älteren (PDF S. 13); 4.1 Anamnese mit „akut < 6 Wochen“ (PDF S. 22)',
    condition: 'Schulterstelle (ohne Schulterblatt) verletzt, Unfall bis 6 Wochen oder Zeitpunkt unklar, und Arm schwächer oder Überkopf nicht möglich; ab 18 Jahren',
    when: ({intake, location: l}) => shoulderJoint(l) && fresh(intake, l) && shoulderSigns(l).length > 0,
    short: ({location: l}) => `${shortWhere(l)}: Unfall, ${shoulderSigns(l)[0]}`,
    text: ({intake, location: l, where, age}) => `${where} nach Unfall (${whenText(intake, l)}; laut Patient: ${[...shoulderSigns(l), dislocated(l) ? 'etwas herausgesprungen' : null].filter(Boolean).join(', ')}): akute Rotatorenmanschettenläsion möglich (Zuordnung der Laienangaben: KI). Laut DGOU 187-055 sollen akute Rupturen zeitnah versorgt werden; innerhalb von 3 Wochen nach dem Trauma versorgte Läsionen scheinen bessere Ergebnisse zu haben (akute RM-Läsionen sind laut Leitlinie eher selten; zum OP-Zeitpunkt keine hochwertigen Studien).${dislocated(l) ? ' Bei Älteren führt eine traumatische Luxation laut 187-055 typischerweise zu RM-Rupturen.' : ''} Kraft und Beweglichkeit prüfen, akut von „akut auf chronisch“ unterscheiden${scopeNote(age)} – ${OP_HINT_ACTION}.`},
  {id: 'OP-Q2', basis: 'quelle', scope: 'location', sourceId: 'esska-2019-meniskus-trauma',
    locator: 'Fragen 2 (instabiler Riss kann einklemmen und blockieren), 13 (Längsrisse, stabiles Knie: Naht für instabile Risse wie Korbhenkelriss empfohlen, Konsens, Grad C) und 17 (möglichst frühe Naht scheint günstiger, Grad C) des Konsenses; Geltungsbereich traumatischer Riss nach Frage 1 (plötzlicher Beginn nach ausreichendem Trauma)',
    condition: 'Kniestelle verletzt, Unfall bis 6 Wochen oder Zeitpunkt unklar, und „lässt sich plötzlich nicht ganz strecken“ oder „bleibt hängen/klemmt“; ab 18 Jahren',
    when: ({intake, location: l}) => regionOf(l) === 'Knie' && fresh(intake, l) && kneeLockSigns(l).length > 0,
    short: ({location: l}) => `${shortWhere(l)}: nach Unfall ${obsAt(l).includes('streckt_nicht') ? 'Streckhemmung' : 'klemmt'}`,
    text: ({intake, location: l, where, age}) => `${where} nach Unfall (${whenText(intake, l)}; laut Patient: ${kneeLockSigns(l).join(', ')}): instabiler Meniskusriss möglich (KI-Zuordnung; „bleibt hängen“ ist keine gesicherte Blockade). Eine Pseudoblockade (Hängenbleiben ohne festes Streckdefizit) ist häufig und kein Beleg für einen instabilen Riss. Laut ESSKA-Konsens 2019 wird für instabile Längsrisse eine Naht empfohlen (Konsens, Grad C), eine möglichst frühe Naht scheint günstiger. Streckdefizit und Bandstabilität untersuchen${scopeNote(age)} – ${OP_HINT_ACTION}.`},
  // Praxisregel: Blockade nach frischem Unfall an einem Gelenk (am Knie nur, wenn OP-Q2 nicht gilt, z. B. Kinder) oder „herausgesprungen“
  // nach Unfall (Erstluxation, alle Gelenke, alle Alter; R9-Review O9-1, auch Patellaluxation O9-5).
  {id: 'OP-P1', basis: 'praxisregel', scope: 'location',
    condition: 'Gelenkstelle verletzt und „herausgesprungen“ (jeder Zeitpunkt) oder – bei Unfall bis 6 Wochen bzw. unklarem Zeitpunkt – „bleibt hängen/klemmt“ bzw. am Knie „nicht ganz strecken“ ohne OP-Q2 an derselben Stelle; alle Alter',
    when: ({intake, location: l, fired}) => (isJointLocation(l) || regionOf(l) === 'Knie') && (dislocated(l) || (fresh(intake, l) && kneeLockSigns(l).length > 0 && !fired.has(`OP-Q2:${l.id}`))),
    short: ({location: l}) => (dislocated(l) ? `${shortWhere(l)}: herausgesprungen nach Unfall` : `${shortWhere(l)}: klemmt nach Unfall`),
    text: ({intake, location: l, where, fired}) => (dislocated(l)
      ? `${where}: nach Unfall laut Patient „etwas herausgesprungen“ (${whenText(intake, l)}): Erstluxation möglich – Begleitverletzungen (Knorpel/Knochen, Kapsel-Labrum, bei Älteren Rotatorenmanschette), Nerv und Durchblutung sowie Instabilität ärztlich einschätzen${kneeLockSigns(l).length && !fired.has(`OP-Q2:${l.id}`) ? `; zudem laut Patient: ${kneeLockSigns(l).join(', ')}` : ''} – ${OP_HINT_ACTION}.`
      : `${where} nach Unfall (${whenText(intake, l)}; laut Patient: ${kneeLockSigns(l).join(', ')}): mechanische Blockade (z. B. eingeklemmter Gewebeanteil oder freier Gelenkkörper) mitbedenken; Bewegungsumfang prüfen, Bildgebung ärztlich entscheiden – ${OP_HINT_ACTION}.`)},
  {id: 'OP-P2', basis: 'praxisregel', scope: 'location',
    condition: 'künstliches Gelenk oder Metall an der Stelle und Schwellung, Rötung/Wärme, Wegknicken, frischer Unfall an der Stelle (bis 6 Wochen oder Zeitpunkt unklar) oder Fieber/Entzündung nach Eingriff; alle Alter',
    when: ({intake, location: l, injured}) => (l?.details?.['concern.siteSurgery'] ?? []).some(x => IMPLANT.includes(x)) && implantSigns(intake, l, injured).length > 0,
    short: ({location: l}) => `${shortWhere(l)}: Implantat mit Problemzeichen`,
    text: ({intake, location: l, where, injured}) => `${where}: laut Patient ${(l.details['concern.siteSurgery'] ?? []).filter(x => IMPLANT.includes(x)).map(x => IMPLANT_TEXT[x]).join(' und ')} an der Stelle, dazu ${implantSigns(intake, l, injured).join(', ')}: Infekt, Lockerung oder Bruch am Implantat mitbedenken; Vorbefunde und Operationsbericht anfordern – ${OP_HINT_ACTION}.`},
  {id: 'OP-P4', basis: 'praxisregel', scope: 'location',
    condition: 'Kniestelle verletzt, Unfall bis 6 Wochen oder Zeitpunkt unklar, und „knickt weg“ oder „Knall/Reißen“ zusammen mit Schwellung; alle Alter',
    when: ({intake, location: l}) => regionOf(l) === 'Knie' && fresh(intake, l) && (obsAt(l).includes('wegknicken') || (howAt(l).includes('knall') && obsAt(l).includes('schwellung'))),
    short: ({location: l}) => `${shortWhere(l)}: ${obsAt(l).includes('wegknicken') ? 'knickt weg nach Unfall' : 'Knall und Schwellung'}`,
    text: ({intake, location: l, where}) => `${where} nach Unfall (${whenText(intake, l)}; laut Patient: ${[obsAt(l).includes('wegknicken') ? 'knickt weg' : null, howAt(l).includes('knall') ? 'Knall/Reißen gespürt' : null, obsAt(l).includes('schwellung') ? 'sichtbar dicker' : null].filter(Boolean).join(', ')}): Bandverletzung (z. B. Kreuzband) klären; ein Instabilitätsgefühl allein beweist keine Bandverletzung – ${OP_HINT_ACTION}.`},
  {id: 'OP-P5', basis: 'praxisregel', scope: 'location',
    condition: 'Stelle an Ferse/Wade, Ellenbeuge oder Oberarm vorne verletzt und „Knall/Reißen“ zusammen mit „schwächer“; alle Alter',
    when: ({location: l}) => tendonSite(l) && howAt(l).includes('knall') && obsAt(l).includes('kraft_weniger'),
    short: ({location: l}) => `${shortWhere(l)}: Knall und Schwäche nach Unfall`,
    text: ({intake, location: l, where}) => `${where}: nach Unfall (${whenText(intake, l)}) Knall/Reißen und Schwäche laut Patient: Sehnenriss möglich (z. B. Achillessehne, distale Bizepssehne) – Funktion klinisch prüfen; die Behandlungsentscheidung ist zeitkritisch, auch wenn konservativ behandelt wird – ${OP_HINT_ACTION}.`}
].map(r => Object.freeze({...r, origin: R9_ORIGIN})));

function implantSigns(intake, l, injured) {
  const o = obsAt(l);
  const signs = signsOf(intake);
  // R9-Review O9-3: ein Unfall zählt nur, wenn er frisch ist (sonst oft die Fraktur, wegen der das Metall eingesetzt wurde).
  return [o.includes('schwellung') ? 'Schwellung' : null, o.includes('rot_warm') ? 'Rötung/Wärme' : null, o.includes('wegknicken') ? 'Wegknicken' : null,
    injured.includes(l.id) && fresh(intake, l) ? 'frischer Unfall an der Stelle (periimplantären Bruch bedenken)' : null, signs.includes('nach_eingriff_gelenk') ? 'Entzündungszeichen nach Eingriff' : null, signs.includes('fieber') ? 'Fieber' : null].filter(Boolean);
}

// Ausgelöste Hinweise: [{id, text, short, basis, locationId|null, sourceRef|null, origin, condition}]. ctx: {kb?, date?, patient?}.
export function opHints(intake, ctx = {}) {
  const kb = ctx.kb ?? KNOWLEDGE_BASE;
  const locations = intake?.concern?.locations ?? [];
  const injured = injuredLocationIds(intake);
  const age = ageFor(intake, ctx);
  const inScope = age === null || age >= DEFAULT_MIN_AGE;
  const fired = new Set();
  const out = [];
  for (const rule of OP_RULES) {
    let sourceRef = null;
    if (rule.basis === 'quelle') {
      if (!inScope) continue;
      sourceRef = sourceRefOf(rule.sourceId, rule.locator, {kb, date: ctx.date ?? null});
      if (!sourceRef) continue;
    }
    const push = location => {
      const where = location ? locationLabel(location) ?? 'Stelle' : null;
      const args = {intake, location, where, injured, fired, age};
      fired.add(`${rule.id}:${location?.id ?? ''}`);
      out.push({id: rule.id, text: rule.text(args), short: clampShort(rule.short(args)), basis: rule.basis, basisLabel: OP_BASIS_LABELS[rule.basis], locationId: location?.id ?? null,
        sourceRef: sourceRef ? structuredClone(sourceRef) : null, origin: rule.origin, condition: rule.condition});
    };
    // OP-P2 auch an unverletzten Stellen (Implantat mit Entzündungszeichen); alle anderen Regeln nur an der verletzten Stelle.
    for (const l of locations) if ((rule.id === 'OP-P2' || injured.includes(l.id)) && rule.when({intake, location: l, injured, fired})) push(l);
  }
  return out;
}

// Ärztliche Markierung des Vorgangs für Arzt- und Helferinnensicht ({status, label, note, by, at} oder null). In der Helferinnensicht
// entfernt der Server die Notiz (server.mjs → staffIntakeView), note ist dann null.
export function surgeryMarkOf(intake) {
  const m = intake?.surgeryMark;
  if (!m || !SURGERY_STATUSES.includes(m.status)) return null;
  return {status: m.status, label: SURGERY_LABELS[m.status], note: typeof m.note === 'string' && m.note ? m.note : null, by: m.by ?? null, at: m.at ?? null};
}
// R9-Review O9-6: frühere Fassungen der Markierung (neueste zuerst) – nur in der Arztsicht vorhanden (staffIntakeView entfernt sie).
// Eintrag {status, label, note, by, at, replacedBy, replacedAt}; status ist nie null (eine aufgehobene Markierung steht als replacedAt).
export function surgeryMarkHistoryOf(intake) {
  return (Array.isArray(intake?.surgeryMarkPrevious) ? intake.surgeryMarkPrevious : []).filter(m => SURGERY_STATUSES.includes(m?.status))
    .map(m => ({status: m.status, label: SURGERY_LABELS[m.status], note: typeof m.note === 'string' && m.note ? m.note : null, by: m.by ?? null, at: m.at ?? null, replacedBy: m.replacedBy ?? null, replacedAt: m.replacedAt ?? null}))
    .reverse();
}

// R10-Review DR2-6 (Schleife 2): Ohne ausgelösten Hinweis darf die Zeile nicht wie eine Entwarnung lesen. none nennt den Regelumfang, den OP-Wunsch
// des Patienten (Erwartung an den Termin, ohne Wertung) und dass degenerative Gelenke ohne Quelle keinen OP-Hinweis erzeugen.
export const OP_NONE_TEXT = 'Regeln nur für frische Verletzung, Implantat und Sehnenriss – hier nicht ausgelöst';
export const OP_NONE_SCOPE = 'Für degenerative Gelenkbeschwerden (z. B. Arthrose) erzeugt die Demo keinen OP-Hinweis, solange keine nutzbare Quelle vorliegt (Hüft-Einträge gesperrt) – das ist keine Aussage über eine OP-Indikation.';
export const OP_WISH_TEXT = 'Patient wünscht eine OP-Meinung (Erwartung an den Termin)';
export function opNone(intake, hints) {
  const wish = (intake?.concern?.visitWish ?? []).includes('op_meinung');
  if (hints.length && !wish) return null;
  return {text: hints.length ? null : OP_NONE_TEXT, short: hints.length ? null : 'nur frische Verletzung, Implantat, Sehnenriss geprüft – nicht ausgelöst', scope: hints.length ? null : OP_NONE_SCOPE, wish: wish ? OP_WISH_TEXT : null, origin: R10_ORIGIN};
}
// Teil `op` der ärztlichen Voranamnese (AN.preAnamnesis): {title, action, hints, none, mark, previous, origin}.
export function opSection(intake, ctx = {}) {
  const hints = opHints(intake, ctx);
  return {title: OP_HINT_TITLE, action: OP_HINT_ACTION, hints, none: opNone(intake, hints), mark: surgeryMarkOf(intake), previous: surgeryMarkHistoryOf(intake), origin: R9_ORIGIN};
}
