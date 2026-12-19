// Runde 10, Prüfschleife 2 – Fixer A: Befunde PR2-1…12 (docs/R10-REVIEW-PATIENT-2.md), F2-1…F2-17 (Auswahl, docs/R10-REVIEW-FACHLICH-2.md) und
// DR2-2/5/6/12 (docs/R10-REVIEW-PRAXIS-2.md). Nur synthetische Daten; neue Regeln sind Praxisregel (Entwurf) bzw. KI-Festlegung, ärztliche Freigabe ausstehend.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSeed, DEMO_DATE, SEED_VERSION} from '../src/seed.mjs';
import * as P from '../src/portal.mjs';
import * as PP from '../src/prep-paths.mjs';
import * as AN from '../src/anamnesis.mjs';
import * as D from '../src/decision-aid.mjs';
import * as OP from '../src/op-hints.mjs';
import {practiceRuleHits} from '../src/practice-rules.mjs';
import {r10SummarySections} from '../src/prep-r10.mjs';
import {KNOWLEDGE_BASE as KB} from '../src/knowledge.mjs';
import {whyText} from '../public-patient/model.mjs';

const DATE = '2026-11-19';
const loc = (id, base, details = {}) => ({id, confirmed: true, radiatesTo: [], ...base, details});
const mk = (locations, extra = {}, audience = {age: 52, group: 'erwachsen', gender: 'weiblich'}, prep = {}, identity = {}) => ({kind: 'voranamnese', concern: {unknown: [], answerStates: {}, urgentSigns: ['keine'], locations, ...extra},
  identity: {contact: {}, birthDate: audience.age === null ? null : `${2026 - audience.age}-01-01`, ...identity}, prep: {audience, skipped: [], ...prep}});
const hits = (i, id) => practiceRuleHits(i).filter(h => h.id === id);
const hyp = (i, id = 's1') => { AN.projectMain(i); return D.hypotheses(AN.intakeForLocation(i, id), KB, {date: DATE, urgentAcknowledged: true}); };

test('PR2-1: „Strahlt aus: Ja“ ohne Ziel bleibt „ja“, mit Seite bzw. „ins Bein, wie weit offen“; Rückenmuster und Gehfrage hängen daran', () => {
  const patch = reach => P.applyPatch({concern: {unknown: [], answerStates: {}}, identity: {contact: {}}}, {'concern.locations': [{id: 's1', zoneId: 'ruecken-unten', main: true, confirmed: true, radiation: 'ja', radiatesTo: [],
    ...(reach ? {details: {'concern.radiationReach': reach}} : {})}]});
  const open = patch('offen_links');
  assert.deepEqual(open.errors, []);
  assert.equal(open.intake.concern.locations[0].radiation, 'ja', 'nicht mehr „unbekannt“');
  assert.equal(open.intake.concern.locations[0].details['concern.radiationReach'], 'offen_links');
  // Mit Ziel entfällt die grobe Richtung; „Nein“ ebenso.
  const target = P.applyPatch({concern: {unknown: [], answerStates: {}}, identity: {contact: {}}}, {'concern.locations': [{id: 's1', zoneId: 'ruecken-unten', main: true, confirmed: true, radiation: 'ja', radiatesTo: ['wade-links'], details: {'concern.radiationReach': 'bein_links'}}]});
  assert.equal(target.intake.concern.locations[0].details['concern.radiationReach'], undefined);
  assert.equal(P.radiationReachLabel('offen_links'), 'Strahlt aus (links), bis wohin offen');
  // Plan: „ins Bein, wie weit offen“ trägt Rückenmuster und Gehfrage; „bis wohin offen“ mindestens die Routinefragen (R6).
  const leg = mk([loc('s1', {zoneId: 'ruecken-unten', main: true, radiation: 'ja'}, {'concern.radiationReach': 'bein_links', 'concern.since': 'monate'})]);
  const plan = PP.prepPlan(leg);
  assert.ok(plan.kern.some(x => x.field === 'concern.backLegPattern'), 'Rückenmuster „Bein oder Rücken?“');
  assert.ok(plan.kern.some(x => x.rule === 'V9'), 'Gehfrage');
  const vague = mk([loc('s1', {zoneId: 'schulter-aussen-rechts', main: true, radiation: 'ja'}, {'concern.radiationReach': 'offen'})]);
  assert.equal(PP.backSignsReason(vague), 'ausstrahlung');
  // Entscheidungshilfe: Beinausstrahlung „wie weit offen“ zählt als Ausstrahlung ins Bein, „bis wohin offen“ bleibt offen (nie „keine Ausstrahlung“).
  const r = D.evaluate({field: 'radiation', zoneIn: ['wade', 'oberschenkel-hinten']}, AN.intakeForLocation(leg, 's1'));
  assert.equal(r.result, 'ja');
  const o = D.evaluate({field: 'radiation', zoneIn: ['wade']}, AN.intakeForLocation(mk([loc('s1', {zoneId: 'ruecken-unten', main: true, radiation: 'ja'}, {'concern.radiationReach': 'offen'})]), 's1'));
  assert.equal(o.result, 'offen');
  // Prüfseite nennt die Ausstrahlung.
  const sum = r10SummarySections(leg, AN.patientSummary(leg));
  assert.ok(sum.flatMap(s => s.lines).some(l => l.text === 'Ins Bein (links), wie weit offen'));
});

test('PR2-2/PR2-3/PR2-4/PR2-5/PR2-8/PR2-9: Warum-Texte, Höchstzahl in der Frage, Dauer, keine internen Kennungen auf Patientenbildschirmen', () => {
  const F = P.PREP_FIELDS;
  assert.equal(F['concern.since'].why, 'Frische und länger bestehende Beschwerden untersucht der Arzt unterschiedlich.');
  const patternWhys = P.PATTERN_FIELDS.map(f => F[f].why);
  assert.equal(new Set(patternWhys).size, patternWhys.length, 'je Region eigener Grund');
  assert.ok(![...patternWhys, F['concern.onset'].why, F['concern.triggers'].why].some(w => /^Das hilft dem Arzt, (gezielt zu untersuchen|die Beschwerden einzuordnen)\.$/.test(w)));
  // Die Patientenseite nimmt den Warum-Text der Vorbereitung (prepWhy) vor dem Buchungstext.
  assert.doesNotMatch(whyText('concern.urgentSigns', F['concern.urgentSigns'].why, F['concern.urgentSigns'].prepWhy), /sofort weiter/);
  assert.match(whyText('concern.urgentSigns', P.PORTAL_FIELDS['concern.urgentSigns'].why), /sofort weiter/, 'Buchungsportal unverändert');
  assert.match(P.labelFor('concern.visitWish'), /\(bis zu 2\)$/);
  // R11 (P11-7): Willkommen nennt die längere Dauer bei mehreren Stellen oder Unfall (bewusste Änderung).
  assert.equal(PP.DURATION_SHORT, 'etwa 6–8 Minuten, bei mehreren Stellen oder Unfall 12–15');
  assert.match(PP.DURATION_START, /^meist 6–12 Minuten, mit mehreren Stellen oder nach einem Unfall etwas länger$/);
  for (const f of ['concern.urgentSigns', 'concern.backSigns', 'prep.neuroRecheck', 'prep.legRecheck', 'prep.textWarningRecheck']) {
    assert.equal(F[f].note, P.PATIENT_DEMO_NOTE);
    assert.doesNotMatch(F[f].note, /KI-Festlegung|R8|R10/);
  }
});

test('PR2-6: Prüfseite – „Blutverdünnung: ja – welche Art: offen“, „Ihr Termin“ in Zeilen, einheitlich „Ihr Ziel“, Kribbel-Ort mit Ziel, Kinderwerte klein', () => {
  const i = mk([loc('s1', {zoneId: 'ruecken-unten', main: true, radiation: 'ja', radiatesTo: ['wade-links']}, {'concern.since': 'monate', 'concern.course': 'schlechter', 'concern.observations': ['kribbeln'],
    'concern.tinglingWhere': ['wie_ausstrahlung'], 'concern.treatmentsTried': ['physio', 'roentgen'], 'concern.imagingWhen': 'bis_2_jahre'})],
  {bloodThinner: 'ja', allergies: {state: 'keine'}, backSigns: ['keine'], goal: 'Erfunden', visitWish: ['ursache'], painMeds: 'taeglich', painMedKind: ['nsar']},
  {age: 52, group: 'erwachsen', gender: 'weiblich'}, {skipped: ['C:concern.bloodThinnerKind']});
  const sum = r10SummarySections(i, AN.patientSummary(i));
  const lines = sum.flatMap(s => s.lines.map(l => l.text));
  assert.ok(lines.includes('Blutverdünnung: ja – welche Art: offen'), lines.join(' | '));
  const termin = sum.find(s => s.key === 'termin').lines.map(l => l.text);
  assert.ok(termin.length >= 2 && /^Erwartung: /.test(termin[0]) && termin.some(t => /^Bisher gemacht: /.test(t)) && termin.some(t => /^Schmerzmittel: /.test(t)), termin.join(' | '));
  assert.ok(!sum.some(s => s.title === 'Ziel und weitere Angaben'));
  assert.ok(sum.find(s => s.key === 'sicherheit').lines.some(l => l.key === 'C:concern.backSigns'), 'Routinefragen unter Sicherheit');
  assert.ok(lines.some(t => /Kribbeln oder Taubheit: bis dorthin, wohin es zieht \(Linke Wade\)/.test(t)), lines.join(' | '));
  const kid = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'tage', 'concern.childFunction': ['hinkt', 'sport_nicht']})], {}, {age: 10, group: 'kind'});
  const kidLines = r10SummarySections(kid, AN.patientSummary(kid)).flatMap(s => s.lines.map(l => l.text));
  assert.ok(kidLines.some(t => /^Aufgefallen: hinkt, kann beim Sport/.test(t)), kidLines.join(' | '));
});

test('PR2-7/PR2-10: Kinderpfad mit Kinder-Kniemuster und -Erwartungen; Hand und Ellenbogen mit „Liegen oder Schlafen“', () => {
  const kid = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true})], {}, {age: 10, group: 'kind'});
  const knee = P.optionsFor('concern.kneePattern', kid).map(o => o.value);
  assert.deepEqual(knee, ['kniescheibe_raus', 'hinken', 'unter_kniescheibe_sport', 'ruhe_nachts', 'keine']);
  const adult = P.optionsFor('concern.kneePattern', mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true})])).map(o => o.value);
  assert.deepEqual(adult, ['anlauf', 'vorne_sitzen', 'drehen', 'kniescheibe_raus', 'keine']);
  const wish = P.optionsFor('concern.visitWish', kid);
  assert.ok(!wish.some(o => ['spritze', 'op_meinung'].includes(o.value)));
  assert.equal(wish.find(o => o.value === 'bescheinigung').label, 'Bescheinigung für Schule oder Sport');
  assert.ok(P.optionsFor('concern.visitWish', mk([])).some(o => o.value === 'spritze'), 'Erwachsene unverändert');
  // Kniemuster „hinkt“ bzw. „in Ruhe oder nachts“ wertet PR9 aus.
  const limp = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.kneePattern': ['hinken'], 'concern.since': 'wochen'})], {}, {age: 10, group: 'kind'});
  assert.match(hits(limp, 'PR9')[0]?.text ?? '', /Hüfte mituntersuchen/);
  for (const r of ['Hand/Handgelenk', 'Ellenbogen']) assert.ok(P.activitiesFor(r).some(a => a.value === 'liegen'), r);
});

test('PR2-12: „Bisher gemacht“ an der länger bestehenden weiteren Stelle, wenn die Hauptbeschwerde frisch ist', () => {
  const i = mk([loc('s1', {zoneId: 'sprunggelenk-aussen-rechts', main: true}, {'concern.since': 'tage', 'concern.injuryWhen': 'tage'}), loc('s2', {zoneId: 'ruecken-unten'}, {'concern.since': 'monate'})], {injuryAny: 'ja', injuryLocations: ['s1']});
  assert.equal(PP.a2Location(i)?.id, 's2');
  const plan = PP.prepPlan(i);
  assert.ok(plan.kern.some(x => x.key === 'L:s2:concern.treatmentsTried'));
  assert.ok(!plan.items.some(x => x.rule === 'V5'), 'keine zweite Frage nach Unterlagen');
  // Hauptbeschwerde seit Monaten: unverändert an der Hauptbeschwerde.
  assert.equal(PP.a2Location(mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'monate'}), loc('s2', {zoneId: 'ruecken-unten'}, {'concern.since': 'laenger'})]))?.id, 's1');
});

test('F2-1/F2-2: Knie-Arthrose – unbekanntes Alter ist offen, unter 40 eine gekennzeichnete KI-Regel, Ausnahme nach Knie-OP; nie „Quellenrechte“', () => {
  const knee = (age, details = {}, identity = {}) => mk([loc('s1', {zoneId: 'knie-innen-rechts', main: true}, {'concern.since': 'monate', 'concern.course': 'schlechter', 'concern.triggers': ['belastung'],
    'concern.activities': [{activity: 'treppe', status: 'schwerer'}], 'concern.kneePattern': ['keine'], 'concern.siteSurgery': ['nein'], 'concern.observations': ['keine'], ...details})], {injuryAny: 'nein'}, {age, group: age === null ? 'unbekannt' : 'erwachsen'}, {}, {accident: 'nein', ...identity});
  const unknown = hyp(knee(null));
  assert.equal(unknown.status, 'tragende_angabe_offen', unknown.reason);
  assert.match(unknown.reason, /Alter \(nicht bekannt\)/);
  assert.match(unknown.notShown.find(n => n.id === 'knie-arthrose').reason, /bei unbekanntem Alter/);
  assert.doesNotMatch(unknown.notShown.find(n => n.id === 'knie-arthrose').reason, /unter 40/);
  const young = hyp(knee(36));
  assert.equal(young.status, 'ki_regel');
  assert.match(young.reason, /Arthrose des Kniegelenks ausgeblendet: .*KI-Festlegung/);
  const operated = hyp(knee(36, {'concern.siteSurgery': ['operiert']}));
  assert.ok(operated.items.some(x => x.id === 'knie-arthrose'), 'nach Knie-OP auch unter 40 (KI-Festlegung, Entwurf)');
  const crit = KB.entries.find(e => e.id === 'knie-arthrose').criteria;
  assert.equal(crit.find(c => c.id === 'ab-40').basis, 'ki-vorschlag');
  assert.doesNotMatch(crit.find(c => c.id === 'ab-40').text, /Laufen/);
});

test('F2-5/F2-10: Schultersteife nicht bei „seit gestern“; axSpA ab 45 nur mit erfragtem Beginn vor 45 (sonst offene Gesprächsfrage)', () => {
  const shoulder = since => hyp(mk([loc('s1', {zoneId: 'schulter-aussen-rechts', main: true}, {'concern.since': since, 'concern.triggers': ['nachts'], 'concern.activities': [{activity: 'ueberkopf', status: 'nicht_moeglich'}]})], {}, {age: 55, group: 'erwachsen'}));
  const fresh = shoulder('heute_gestern');
  assert.ok(!fresh.items.some(x => x.id === 'schulter-steife'));
  assert.match(fresh.notShown.find(n => n.id === 'schulter-steife').reason, /seit heute oder gestern/);
  const days = shoulder('tage');
  const steife = days.items.find(x => x.id === 'schulter-steife');
  assert.ok(steife && steife.against.some(a => /seit einigen Tagen/.test(a.criterion)));
  const back = (age, extra = {}) => hyp(mk([loc('s1', {zoneId: 'ruecken-unten', main: true, radiation: 'nein'}, {'concern.since': 'laenger', 'concern.onset': 'allmaehlich', 'concern.triggers': ['nachts'], 'concern.observations': ['keine'], ...extra})], {}, {age, group: 'erwachsen'}));
  const old = back(74);
  const ax = old.notShown.find(n => n.id === 'ruecken-axspa');
  assert.match(ax.reason, /45\. Lebensjahr/);
  assert.equal(ax.openCarrying?.[0]?.sourceField, 'concern.backOnsetAge');
  assert.ok(back(74, {'concern.backOnsetAge': 'unter_30'}).items.some(x => x.id === 'ruecken-axspa'), 'Beginn vor 45 angegeben');
  assert.equal(PP.prepPlan(mk([loc('s1', {zoneId: 'ruecken-unten', main: true, radiatesTo: ['wade-rechts']}, {'concern.since': 'laenger', 'concern.triggers': ['nachts']})], {}, {age: 74, group: 'erwachsen'}))
    .kern.filter(x => PP.ruleById(x.rule)?.diff).map(x => x.rule).join(','), 'V9,D10');
});

test('F2-3/F2-4/F2-11: Kind belastet nicht (PR15, heute), Kind „dick, gerötet oder warm“ und akuter Großzeh wie heißes Gelenk (PR3)', () => {
  const foot = since => mk([loc('s1', {zoneId: 'sprunggelenk-aussen-rechts', main: true}, {'concern.since': since, 'concern.footPattern': ['nicht_auftreten']})], {injuryAny: 'nein'}, {age: 7, group: 'kind'});
  const pr15 = hits(foot('tage'), 'PR15');
  assert.equal(pr15.length, 1);
  assert.match(pr15[0].text, /okkulte Fraktur.*heute ärztlich sichten/);
  assert.equal(pr15[0].label, 'Praxisregel (Entwurf) – KI-Festlegung, ärztliche Freigabe ausstehend');
  assert.ok(P.flagsOf(foot('tage'), null).some(f => f.rule === 'PR15' && P.isTodayFlag(f)), 'Teamaufgabe heute');
  assert.ok(!P.flagsOf(foot('wochen'), null).some(f => f.rule === 'PR15'), 'seit Wochen: Regel ohne „heute“');
  assert.doesNotMatch(hits(foot('wochen'), 'PR15')[0].text, /heute/);
  assert.equal(hits(mk([loc('s1', {zoneId: 'sprunggelenk-aussen-rechts', main: true}, {'concern.since': 'tage', 'concern.footPattern': ['nicht_auftreten'], 'concern.injuryWhen': 'tage'})], {injuryAny: 'ja'}, {age: 7, group: 'kind'}), 'PR15').length, 0, 'nicht nach Unfall');
  const small = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'tage', 'concern.childFunction': ['dick_rot_warm']})], {}, {age: 3, group: 'klein'});
  assert.match(hits(small, 'PR3')[0]?.text ?? '', /septische Arthritis bzw\. Osteomyelitis.*heute ärztlich sichten/);
  assert.ok(P.flagsOf(small, null).some(f => f.rule === 'PR3' && P.isTodayFlag(f)));
  assert.ok(P.optionsFor('concern.childFunction', small).some(o => o.value === 'dick_rot_warm'));
  const toe = mk([loc('s1', {zoneId: 'sprunggelenk-aussen-rechts', main: true}, {'concern.since': 'tage', 'concern.observations': ['keine'], 'concern.footPattern': ['grosszehe_akut']})]);
  assert.match(hits(toe, 'PR3')[0]?.text ?? '', /Großzeh .*septische Arthritis zuerst ausschließen/);
  const flags = P.flagsOf(toe, null);
  assert.ok(flags.some(f => f.rule === 'PR3' && P.isTodayFlag(f)));
  assert.ok(flags.some(f => f.code === 'widerspruch' && /nichts davon bemerkt.*Großzeh/.test(f.text)), 'Widerspruch als Hinweis, keine Umdeutung');
});

test('F2-6/F2-7/F2-15/F2-17: Unfall „weiß nicht“, Unfall vor 1–6 Wochen, Fieber an der Wirbelsäule, Osteoporose mit frischem Rückenschmerz', () => {
  const unknown = mk([loc('s1', {zoneId: 'sprunggelenk-aussen-rechts', main: true}, {'concern.since': 'tage', 'concern.observations': ['schwellung']})], {unknown: ['concern.injuryAny']}, {age: 58, group: 'erwachsen'});
  assert.match(hits(unknown, 'PR6')[0]?.text ?? '', /^Unfall unklar/);
  assert.equal(hits(mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'monate'})], {unknown: ['concern.injuryAny']}), 'PR6').length, 0, 'seit Monaten: nicht');
  const sub = mk([loc('s1', {zoneId: 'handgelenk-innen-rechts', main: true}, {'concern.since': 'wochen', 'concern.injuryWhen': 'wochen', 'concern.injuryHow': ['gestuerzt'], 'concern.observations': ['schwellung']})], {injuryAny: 'ja'}, {age: 30, group: 'erwachsen'});
  const pr6b = hits(sub, 'PR6')[0]?.text ?? '';
  assert.match(pr6b, /Kahnbein/);
  assert.doesNotMatch(pr6b, /heute/);
  assert.ok(KB.regions['Hand/Handgelenk'].notCovered.some(x => /Kahnbein/.test(x)) && KB.regions['Fuß/Sprunggelenk'].notCovered.some(x => /Fraktur/.test(x)));
  const fever = mk([loc('s1', {zoneId: 'nacken', main: true}, {'concern.since': 'tage'})], {urgentSigns: ['fieber']});
  assert.match(hits(fever, 'PR4')[0].text, /spinale Infektion.*Meningismus/);
  const bone = mk([loc('s1', {zoneId: 'ruecken-unten', main: true}, {'concern.since': 'heute_gestern'})], {backSigns: ['osteoporose'], injuryAny: 'nein'}, {age: 66, group: 'erwachsen'});
  assert.match(hits(bone, 'PR7')[0].text, /osteoporotische Wirbelkörperfraktur; Klopfschmerz prüfen/);
});

test('F2-8/DR2-5: PR12 nach Ort (Arme ohne Kauda/Reithose), PR13 ohne Ich-Form und ohne „Nacken (Nacken)“', () => {
  const arms = mk([loc('s1', {zoneId: 'nacken', main: true}, {'concern.observations': ['kribbeln'], 'concern.tinglingWhere': ['beide_arme'], 'concern.neckPattern': ['ungeschickt']})], {}, {age: 62, group: 'erwachsen'}, {neuroRecheck: ['keine']});
  const pr12 = hits(arms, 'PR12')[0].text;
  assert.match(pr12, /zervikale Myelopathie/);
  assert.doesNotMatch(pr12, /Kauda|Gesäß|Intim/);
  const flags = P.flagsOf(arms, null);
  assert.doesNotMatch(flags.find(f => f.rule === 'PR12').text, /Gesäß|Intim/);
  assert.match(flags.find(f => f.rule === 'PR12').text, /Gang, Feinmotorik und Blasenfunktion/);
  const pr13 = flags.find(f => f.rule === 'PR13').text;
  assert.doesNotMatch(pr13, /Nacken \(Nacken\)|Meine Hände/);
  assert.doesNotMatch(hits(arms, 'PR13')[0].text, /Meine Hände/);
  const legs = mk([loc('s1', {zoneId: 'ruecken-unten', main: true}, {'concern.observations': ['kribbeln'], 'concern.tinglingWhere': ['beide_beine']})], {}, {age: 62, group: 'erwachsen'}, {neuroRecheck: ['keine']});
  assert.match(hits(legs, 'PR12')[0].text, /Kauda.*Gesäß- und Intimbereich/);
  assert.match(P.flagsOf(legs, null).find(f => f.rule === 'PR12').text, /Gesäß- und Intimbereich/);
});

test('DR2-2: Körperstelle im Text bei angegebenem Unfall nur mit Schmerzangabe als Widerspruch (kein Fehlalarm in Heute/Eingang)', () => {
  const base = text => ({...mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'tage', 'concern.injuryWhen': 'tage'})], {injuryAny: 'ja', region: 'Knie', text}), identity: {contact: {}, accident: 'anderer'}});
  const hergang = P.flagsOf(base('Erfundenes Beispiel. Ich bin mit dem Fuß hängen geblieben und aufs Knie gefallen.'), null);
  assert.ok(!hergang.some(f => f.code === 'widerspruch' && f.source === 'concern.region'), hergang.map(f => f.text).join(' | '));
  const pain = P.flagsOf(base('Erfundenes Beispiel. Seitdem tut auch der Fuß weh.'), null);
  assert.ok(pain.some(f => f.code === 'widerspruch' && f.source === 'concern.region'));
});

test('DR2-6: OP-Block ohne Hinweis nennt den Regelumfang und den OP-Wunsch, keine Entwarnung', () => {
  const i = mk([loc('s1', {zoneId: 'leiste-rechts', main: true}, {'concern.since': 'laenger'})], {visitWish: ['op_meinung']}, {age: 66, group: 'erwachsen'});
  const op = OP.opSection(i, {date: DATE});
  assert.equal(op.hints.length, 0);
  assert.equal(op.none.text, 'Regeln nur für frische Verletzung, Implantat und Sehnenriss – hier nicht ausgelöst');
  assert.equal(op.none.wish, 'Patient wünscht eine OP-Meinung (Erwartung an den Termin)');
  assert.match(op.none.scope, /keine Aussage über eine OP-Indikation/);
  assert.equal(OP.opSection(mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true})])).none.wish, null);
});

test('DR2-12: Seed v16 – zwei Termine am Demotag mit bestätigter Vorbereitung und Aufgaben der Schwester', () => {
  assert.equal(SEED_VERSION, 20);
  const s = createSeed();
  for (const [id, appt, task] of [['intake-prep-d6', 'appt-6', /Bescheinigungsvordruck/], ['intake-prep-d7', 'appt-7', /Blutverdünner ja.*Vorbefund anfordern: Röntgen/]]) {
    const i = s.intakes.find(x => x.id === id);
    assert.equal(i.status, 'eingereicht');
    assert.equal(i.relatedAppointmentId, appt);
    assert.equal(s.appointments.find(a => a.id === appt).date, DEMO_DATE);
    assert.equal(s.patients.find(p => p.id === i.patientId).id, s.appointments.find(a => a.id === appt).patientId);
    // R11 (M11-5): Kurztitel der Aufgabe; die Aufträge selbst stehen in den Assistenzpunkten (Liste unter der Aufgabe).
    assert.match(s.tasks.find(t => t.intakeId === id)?.title ?? '', /^Voranamnese( .+)? · \d+ Punkte?$/);
    assert.match(AN.assistItems(AN.confirmedView(i)).map(a => a.todo).join(' · '), task);
  }
  // Nicht kanonisch für den Modellpfad.
  assert.ok(!s.settings.portal.prepDemo.some(f => ['appt-6', 'appt-7'].includes(f.appointmentId)));
});
