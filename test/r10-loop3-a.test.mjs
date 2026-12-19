// Runde 10, Prüfschleife 3 – Fixer A: Befunde PR3-1…14 (docs/R10-REVIEW-PATIENT-3.md) und F3-1…19 (docs/R10-REVIEW-FACHLICH-3.md).
// Nur synthetische Daten. Neue Regeln und Zuordnungen sind Praxisregel (Entwurf) bzw. KI-Festlegung, ärztliche Freigabe ausstehend.
// Datumsfest: Tests zur Impingement-Quelle (gültig bis 20.11.2026) laufen gegen eine Kopie der Wissensbasis mit gesetztem Gültigkeitsende.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../src/portal.mjs';
import * as PP from '../src/prep-paths.mjs';
import * as AN from '../src/anamnesis.mjs';
import * as D from '../src/decision-aid.mjs';
import {practiceRuleHits, PRACTICE_RULE_LABEL} from '../src/practice-rules.mjs';
import {r10SummarySections} from '../src/prep-r10.mjs';
import {prepNextSteps} from '../src/portal-actions.mjs';
import {KNOWLEDGE_BASE as KB} from '../src/knowledge.mjs';

const DATE = '2026-11-19';
const loc = (id, base, details = {}) => ({id, confirmed: true, radiatesTo: [], ...base, details});
const mk = (locations, extra = {}, audience = {age: 52, group: 'erwachsen', gender: 'weiblich'}, prep = {}) => ({kind: 'voranamnese', concern: {unknown: [], answerStates: {}, urgentSigns: ['keine'], locations, ...extra},
  identity: {contact: {}, birthDate: audience.age === null ? null : `${2026 - audience.age}-01-01`}, prep: {audience, skipped: [], ...prep}});
const hits = (i, id) => practiceRuleHits(i).filter(h => h.id === id);
const withFlags = i => { i.flags = P.flagsOf(i, null); return i; };
const S = {appointments: [], settings: {portal: {}}};
const steps = i => prepNextSteps(S, withFlags(i)).steps;
// Wissensbasis mit festem Gültigkeitsende der Impingement-Quelle (datumsfest, siehe Kopfzeile).
const kbWith = validUntil => { const kb = structuredClone(KB); kb.sources.find(s => s.id === 'dvse-033-056').validUntil = validUntil; return kb; };
const hyp = (i, kb = KB, id = 's1') => { AN.projectMain(i); return D.hypotheses(AN.intakeForLocation(i, id), kb, {date: DATE, urgentAcknowledged: true}); };
const shown = r => (r.items ?? []).map(x => x.id);
const view = (i, id = 's1') => { AN.projectMain(i); return AN.intakeForLocation(i, id); };

test('F3-1: Zu jedem Anlass „heute sichten“ eine Patientenzeile „heute ansehen lassen“ (Großzeh, Kind, PR15, PR16, PR12/PR13, unklar)', () => {
  const toe = mk([loc('s1', {zoneId: 'sprunggelenk-aussen-rechts', main: true}, {'concern.since': 'tage', 'concern.observations': ['keine'], 'concern.footPattern': ['grosszehe_akut']})], {injuryAny: 'nein'});
  const s1 = steps(toe);
  assert.equal(s1[0].code, 'gelenk');
  assert.match(s1[0].text, /großen? Zeh.*heute ansehen.*116 117.*112/);
  assert.equal(s1[0].draft, true);
  const kid3 = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'tage', 'concern.childFunction': ['dick_rot_warm']})], {injuryAny: 'nein'}, {age: 3, group: 'klein'});
  assert.match(steps(kid3)[0].text, /bei Ihrem Kind dick, gerötet oder warm.*heute ansehen/);
  const kid7 = mk([loc('s1', {zoneId: 'sprunggelenk-aussen-rechts', main: true}, {'concern.since': 'heute_gestern', 'concern.childFunction': ['will_nicht_laufen']})], {injuryAny: 'nein'}, {age: 7, group: 'kind'});
  assert.deepEqual(steps(kid7).filter(x => x.today).map(x => [x.code, x.rules]), [['kind_bein', ['PR15']]]);
  // Unverändert: heißes Knie eines Erwachsenen.
  const hot = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'tage', 'concern.observations': ['schwellung', 'rot_warm']})], {injuryAny: 'nein'});
  assert.equal(steps(hot)[0].text, PP.HOT_JOINT_TEXT);
  // Für alle Fälle: jede Teamaufgabe „heute“ hat mindestens eine Patientenzeile mit today: true.
  const cases = [toe, kid3, kid7, hot,
    mk([loc('s1', {zoneId: 'nacken', main: true}, {'concern.since': 'wochen', 'concern.neckPattern': ['ungeschickt']})]),
    mk([loc('s1', {zoneId: 'ruecken-unten', main: true}, {'concern.since': 'tage', 'concern.observations': ['kribbeln'], 'concern.tinglingWhere': ['beide_beine']})], {}, undefined, {}),
    mk([loc('s1', {zoneId: 'wade-rechts', main: true}, {'concern.since': 'tage', 'concern.observations': ['schwellung']})]),
    mk([loc('s1', {zoneId: 'ellenbogen-vorne-rechts', main: true}, {'concern.since': 'heute_gestern', 'concern.childFunction': ['schont_arm']})], {injuryAny: 'nein'}, {age: 2, group: 'klein'}),
    mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'wochen'})], {unknown: ['concern.urgentSigns'], urgentSigns: []})];
  for (const i of cases) {
    const st = steps(i);
    if ((i.flags ?? []).some(P.isTodayFlag)) assert.ok(st.some(x => x.today), `Patientenzeile fehlt: ${JSON.stringify(i.flags.filter(P.isTodayFlag).map(f => f.rule ?? f.source))}`);
    // Patientenzeilen tragen keine interne Kennung.
    for (const x of st) assert.doesNotMatch(x.text, /PR\d|KI-Festlegung|R10/);
  }
});

test('PR3-1: nach frischer, besser werdender Verletzung ruhiger Wortlaut – nur tragende Tätigkeiten zählen', () => {
  const sprain = acts => mk([loc('s1', {zoneId: 'sprunggelenk-aussen-rechts', main: true}, {'concern.since': 'tage', 'concern.course': 'besser', 'concern.injuryWhen': 'tage', 'concern.activities': acts})], {injuryAny: 'ja'});
  const calm = sprain([{activity: 'gehen', status: 'schwerer'}, {activity: 'sport', status: 'nicht_moeglich'}]);
  assert.equal(PP.injuryImprovingOf(calm), true, 'Sport „geht zurzeit nicht“ macht den Hinweis nicht strenger');
  const z = steps(calm).find(x => x.code === 'zeitnah');
  assert.equal(z.calm, true);
  assert.match(z.text, /^Es wird besser – gut\. Bitte rufen Sie in der nächsten Sprechzeit/);
  assert.doesNotMatch(z.text, /Notaufnahme/);
  const strict = sprain([{activity: 'gehen', status: 'nicht_moeglich'}]);
  assert.equal(PP.injuryImprovingOf(strict), false, 'Gehen geht nicht → strenger Wortlaut');
  assert.match(steps(strict).find(x => x.code === 'zeitnah').text, /Bitte warten Sie nicht/);
  assert.deepEqual([...PP.LOAD_BEARING_ACTIVITIES].sort(), ['anziehen', 'gehen', 'greifen', 'stehen', 'tragen', 'treppe']);
});

test('F3-2/F3-3: künstliches Gelenk schließt Arthrose, Impingement und Schultersteife aus; Hinweis „Beschwerden nach Gelenkersatz“; Unfall > 6 Wochen trägt nicht', () => {
  const knee = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'monate', 'concern.triggers': ['belastung'], 'concern.activities': [{activity: 'treppe', status: 'schwerer'}], 'concern.siteSurgery': ['kuenstliches_gelenk']})],
    {injuryAny: 'nein'}, {age: 72, group: 'erwachsen'});
  const r = hyp(knee);
  assert.ok(!shown(r).includes('knie-arthrose'));
  assert.match(r.notShown.find(n => n.id === 'knie-arthrose').reason, /Künstliches Gelenk an der Stelle/);
  const hint = KB.uncoveredHints.find(h => h.id === 'knie-gelenkersatz');
  assert.equal(hint.area, 'Beschwerden nach Gelenkersatz (Lockerung, Low-grade-Infekt, Instabilität)');
  assert.equal(D.evaluate(hint.test, view(knee)).result, 'ja');
  assert.ok(hint.checks.every(c => !c.sourceId), 'Prüfpunkte als klinisches Allgemeinwissen (KI), ohne Quelle');
  // Schulterprothese (datumsfest mit gültiger Impingement-Quelle).
  const shoulder = mk([loc('s1', {zoneId: 'schulter-aussen-rechts', main: true}, {'concern.since': 'monate', 'concern.onset': 'allmaehlich', 'concern.triggers': ['nachts', 'belastung'],
    'concern.activities': [{activity: 'ueberkopf', status: 'schwerer'}], 'concern.siteSurgery': ['kuenstliches_gelenk']})], {injuryAny: 'nein'}, {age: 70, group: 'erwachsen'});
  const rs = hyp(shoulder, kbWith('2099-12-31'));
  assert.ok(!shown(rs).includes('schulter-impingement') && !shown(rs).includes('schulter-steife'), shown(rs).join(', '));
  // F3-3: 35 J., Unfall vor mehr als 6 Wochen, Belastungsschmerz → keine Arthrose.
  const young = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'monate', 'concern.triggers': ['belastung'], 'concern.kneePattern': ['drehen'], 'concern.injuryWhen': 'laenger', 'concern.siteSurgery': ['nein']})],
    {injuryAny: 'ja'}, {age: 35, group: 'erwachsen'});
  assert.ok(!shown(hyp(young)).includes('knie-arthrose'));
  // Früher operiert (ohne Prothese) trägt weiter (KI-Festlegung, unverändert).
  const operated = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'monate', 'concern.course': 'gleich', 'concern.triggers': ['belastung'], 'concern.activities': [{activity: 'treppe', status: 'schwerer'}], 'concern.siteSurgery': ['operiert']})], {injuryAny: 'nein'}, {age: 35, group: 'erwachsen'});
  assert.ok(shown(hyp(operated)).includes('knie-arthrose'));
});

test('F3-4/F3-5/F3-6/F3-10/F3-19: Wortlaute der Praxisregeln nach Lage', () => {
  const kid = mk([loc('s1', {zoneId: 'sprunggelenk-aussen-rechts', main: true}, {'concern.since': 'heute_gestern', 'concern.injuryWhen': 'heute_gestern', 'concern.childFunction': ['hinkt', 'dick_rot_warm']})], {injuryAny: 'ja'}, {age: 8, group: 'kind'});
  assert.match(hits(kid, 'PR3')[0].text, /^Kind nach Unfall.*Fraktur bzw\. Fugenverletzung klären.*Infektion mitbedenken/);
  assert.match(P.flagsOf(kid, null).find(f => f.rule === 'PR3').text, /Fraktur bzw\. Fugenverletzung klären/);
  const knee = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'wochen', 'concern.injuryWhen': 'wochen', 'concern.injuryHow': ['verdreht'], 'concern.observations': ['wegknicken']})], {injuryAny: 'ja'});
  assert.match(hits(knee, 'PR6')[0].text, /Kreuzband, Meniskus, Tibiakopf/);
  assert.doesNotMatch(hits(knee, 'PR6')[0].text, /Kahnbein|Syndesmose/);
  // F3-6: Unfall „weiß nicht“ und Dauer „schwer zu beschreiben“ → PR6 mit „Dauer unklar“.
  const unclear = mk([{...loc('s1', {zoneId: 'sprunggelenk-aussen-rechts', main: true}, {'concern.observations': ['schwellung']}), detailStates: {'concern.since': 'schwer_zu_beschreiben'}}], {unknown: ['concern.injuryAny']}, {age: 60, group: 'erwachsen'});
  assert.match(hits(unclear, 'PR6')[0]?.text ?? '', /^Unfall unklar.*Dauer unklar/);
  // F3-10: PR15 bei unklarem Unfall.
  const kid9 = mk([loc('s1', {zoneId: 'sprunggelenk-aussen-rechts', main: true}, {'concern.since': 'tage', 'concern.footPattern': ['nicht_auftreten']})], {unknown: ['concern.injuryAny']}, {age: 9, group: 'kind'});
  assert.match(hits(kid9, 'PR15')[0].text, /\(Unfall unklar;/);
  assert.doesNotMatch(hits(kid9, 'PR15')[0].text, /ohne Unfall/);
  // F3-19: Krebs in der Vorgeschichte an der Wirbelsäule.
  const spine = mk([loc('s1', {zoneId: 'ruecken-oben', main: true}, {'concern.since': 'wochen', 'concern.triggers': ['ruhe', 'nachts']})], {backSigns: ['krebs']}, {age: 66, group: 'erwachsen'});
  assert.match(hits(spine, 'PR7')[0].text, /Wirbelsäulenmetastase bzw\. pathologische Fraktur/);
});

test('F3-8/F3-9: Kinderregeln ab 1 Jahr; PR16 Kind schont den Arm – Teamaufgabe heute und Elternzeile', () => {
  const one = mk([loc('s1', {zoneId: 'schienbein-rechts', main: true}, {'concern.since': 'heute_gestern', 'concern.childFunction': ['will_nicht_laufen']})], {injuryAny: 'nein'}, {age: 1, group: 'klein'});
  assert.equal(hits(one, 'PR15').length, 1);
  assert.ok(P.flagsOf(one, null).some(f => f.rule === 'PR15' && P.isTodayFlag(f)));
  const arm = mk([loc('s1', {zoneId: 'ellenbogen-vorne-rechts', main: true}, {'concern.since': 'heute_gestern', 'concern.childFunction': ['schont_arm', 'klagt_bewegung']})], {injuryAny: 'nein'}, {age: 2, group: 'klein'});
  const pr16 = hits(arm, 'PR16');
  assert.equal(pr16.length, 1);
  assert.match(pr16[0].text, /nach Zug am Arm fragen.*heute ärztlich sichten/);
  assert.equal(pr16[0].label, PRACTICE_RULE_LABEL);
  assert.ok(P.flagsOf(arm, null).some(f => f.rule === 'PR16' && P.isTodayFlag(f)));
  assert.equal(steps(arm).find(x => x.today)?.code, 'kind_arm');
  // Nach einem Unfall nicht (PR6 übernimmt).
  assert.equal(hits(mk([loc('s1', {zoneId: 'ellenbogen-vorne-rechts', main: true}, {'concern.since': 'tage', 'concern.injuryWhen': 'tage', 'concern.childFunction': ['schont_arm']})], {injuryAny: 'ja'}, {age: 2, group: 'klein'}), 'PR16').length, 0);
});

test('F3-7/F3-11/F3-14/F3-15/F3-17: Hinweise und Listen (KI, ohne Quelle), PR14 mit Blutungsneigung, PR9 an der Hüfte', () => {
  const acute = mk([loc('s1', {zoneId: 'schulter-aussen-rechts', main: true}, {'concern.since': 'heute_gestern', 'concern.triggers': ['ruhe', 'nachts'], 'concern.activities': [{activity: 'ueberkopf', status: 'nicht_moeglich'}]})], {injuryAny: 'nein'}, {age: 50, group: 'erwachsen'});
  const r = hyp(acute, kbWith('2099-12-31'));
  const imp = r.items.find(x => x.id === 'schulter-impingement');
  if (imp) assert.ok(imp.against.some(c => /seit heute oder gestern/.test(c.criterion)), 'Gegenargument „seit heute/gestern“');
  assert.equal(D.evaluate(KB.uncoveredHints.find(h => h.id === 'schulter-akut').test, view(acute)).result, 'ja');
  const ulnar = mk([loc('s1', {zoneId: 'handgelenk-innen-rechts', main: true}, {'concern.since': 'monate', 'concern.observations': ['kribbeln'], 'concern.tinglingWhere': ['hand_kleinfingerseite']})]);
  assert.equal(D.evaluate(KB.uncoveredHints.find(h => h.id === 'hand-ulnaris').test, view(ulnar)).result, 'ja');
  assert.ok(KB.regions['Hüfte'].notCoveredChild.includes('Coxitis fugax') && KB.regions.Ellenbogen.notCoveredChild.includes('Radiusköpfchensubluxation'));
  const nsar = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'monate'})], {painMeds: 'taeglich', painMedKind: ['nsar'], conditionKinds: ['rheuma', 'blutung_thrombose']}, {age: 50, group: 'erwachsen'});
  assert.match(hits(nsar, 'PR14')[0]?.text ?? '', /Neigung zu Blutungen/);
  const hip = mk([loc('s1', {zoneId: 'huefte-aussen-rechts', main: true}, {'concern.since': 'tage', 'concern.childFunction': ['hinkt']})], {injuryAny: 'nein'}, {age: 4, group: 'klein'});
  const pr9 = hits(hip, 'PR9')[0]?.text ?? '';
  assert.match(pr9, /Hüfte mituntersuchen\./);
  assert.doesNotMatch(pr9, /kann von der Hüfte ausgehen/);
  assert.ok(!practiceRuleHits(mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'wochen', 'concern.triggers': ['ruhe', 'nachts']})], {injuryAny: 'nein'})).some(h => /Praxisfestlegung/.test(h.text)), 'einheitlich „Praxisregel (Entwurf)“');
});

test('F3-13/F3-16: offene tragende Angaben – „Ausstrahlung: Ziel offen“, „Alter: nicht bekannt“ (axSpA wie F2-1)', () => {
  const back = mk([loc('s1', {zoneId: 'ruecken-unten', main: true, radiation: 'ja'}, {'concern.since': 'wochen', 'concern.observations': ['kribbeln'], 'concern.triggers': ['belastung'], 'concern.activities': [{activity: 'sitzen', status: 'schwerer'}]})], {injuryAny: 'nein'});
  const r = hyp(back);
  const labels = [...(r.items ?? []).flatMap(x => x.missing.map(m => m.text)), r.openCarryingNote ?? '', r.openNote ?? ''].join(' | ');
  assert.match(labels, /Ausstrahlung: Ziel offen/);
  assert.doesNotMatch(labels, /Beschwerdestellen: nicht erfragt/);
  const ax = mk([loc('s1', {zoneId: 'ruecken-unten', main: true}, {'concern.since': 'laenger', 'concern.observations': ['steif_morgens'], 'concern.triggers': ['nachts'], 'concern.relief': ['bewegung']})], {injuryAny: 'nein'}, {age: null, group: 'unbekannt'});
  const rx = hyp(ax);
  const n = rx.notShown.find(x => x.id === 'ruecken-axspa');
  assert.ok(!shown(rx).includes('ruecken-axspa'), 'bei unbekanntem Alter nicht still gezeigt');
  assert.ok(n && (n.openCarrying ?? []).some(c => c.sourceField === 'identity.birthDate'), JSON.stringify(n));
});

test('F3-18: abgelaufene Quelle mit Grund und Nachfolgehinweis – nicht still verlängert, Tests nicht datumsabhängig', () => {
  const sh = mk([loc('s1', {zoneId: 'schulter-aussen-rechts', main: true}, {'concern.since': 'monate', 'concern.onset': 'allmaehlich', 'concern.triggers': ['belastung'], 'concern.activities': [{activity: 'ueberkopf', status: 'schwerer'}]})], {injuryAny: 'nein'});
  const expired = hyp(sh, kbWith('2026-11-20'), 's1');
  // usableSource vergleicht mit dem späteren von Demotag und Tagesdatum; mit einer Kopie „gültig bis 2000-01-01“ ist der Ablauf in jedem Fall erreicht.
  const old = hyp(sh, kbWith('2000-01-01'));
  const n = old.notShown.find(x => x.id === 'schulter-impingement');
  assert.equal(n.reason, 'Quelle abgelaufen');
  assert.match(n.expiredText, /nur gültig bis 01\.01\.2000, nicht mehr nutzbar; Nachfolgeleitlinie 187-060 nicht geprüft/);
  assert.match(n.expiredShort, /^Quelle abgelaufen – Subakromiales Impingement/);
  assert.ok((old.expired ?? []).some(x => x.id === 'schulter-impingement'));
  // Echte Wissensbasis: gezeigt oder (ab 21.11.2026) mit Grund ausgeblendet – nie still verlängert, nie ohne Grund.
  const real = hyp(sh);
  assert.ok(shown(real).includes('schulter-impingement') || real.notShown.some(x => x.id === 'schulter-impingement' && x.reason === 'Quelle abgelaufen' && /187-060/.test(x.expiredText)));
  assert.equal(KB.sources.find(s => s.id === 'dvse-033-056').validUntil, '2026-11-20', 'Gültigkeit nicht verlängert');
  assert.ok(expired.status);
});

test('PR3-2/PR3-3: Name des Mittels in der Vertiefung; Stärke 0–10 und „Was hat geholfen?“ im Kern; Zeitmodell Ablauf A ≤ 270 s', () => {
  const i = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'monate', 'concern.treatmentsTried': ['physio', 'roentgen']})], {bloodThinner: 'ja'}, {age: 44, group: 'erwachsen', gender: 'weiblich'});
  const plan = PP.prepPlan(i);
  assert.ok(!plan.kern.some(x => x.rule === 'S1b'), 'Name des Mittels nicht im Kern');
  assert.ok(plan.kern.some(x => x.rule === 'V4k' && x.key === 'L:s1:concern.intensity' && x.screen === 'staerke-s1'), 'Stärke im Kern auf eigenem Bildschirm (R12 Prüfschleife 2, RP1-22)');
  assert.ok(plan.kern.some(x => x.rule === 'A2k' && x.screen === 'bisher'), '„Was hat geholfen?“ direkt unter „Bisher gemacht“ (Bildschirm „bisher“)');
  const onlyImages = PP.prepPlan(mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'monate', 'concern.treatmentsTried': ['roentgen']})]));
  assert.ok(!onlyImages.kern.some(x => x.rule === 'A2k'), 'nicht nach nur Bildern');
  // Zeitmodell (kalibriert an scripts/browser/prep-timing.mjs): Ablauf A wie gemessen.
  const a = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'monate', 'concern.activities': [{activity: 'treppe', status: 'schwerer'}, {activity: 'gehen', status: 'schwerer'}]})], {}, {age: 44, group: 'erwachsen', gender: 'weiblich'});
  assert.ok(PP.kernSecondsOf(PP.prepPlan(a)) <= PP.KERN_LIMIT_SECONDS.one, `${PP.kernSecondsOf(PP.prepPlan(a))} s`);
});

test('PR3-4/PR3-11/PR3-12: Kinderpfad ohne Wiederholungen, Kraftzeile je Region, Gehfrage mit „Nein“ zuerst', () => {
  const kid = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.childFunction': ['hinkt', 'nachts_wach']})], {}, {age: 8, group: 'kind'});
  const l = kid.concern.locations[0];
  assert.ok(!P.optionsFor('concern.childFunction', kid, {location: l}).some(o => o.value === 'schont_arm'), 'am Knie keine Armzeile');
  assert.ok(!P.optionsFor('concern.childFunction', kid, {location: {...l, zoneId: 'ellenbogen-vorne-rechts'}}).some(o => o.value === 'hinkt'), 'am Ellenbogen keine Beinzeile');
  const knee = P.optionsFor('concern.kneePattern', kid, {location: l}).map(o => o.value);
  assert.ok(!knee.includes('hinken') && !knee.includes('ruhe_nachts') && knee.includes('unter_kniescheibe_sport'));
  assert.ok(!PP.triggerOptionsFor(kid, l).some(o => o.value === 'nachts'), '„Nachts“ nicht ein drittes Mal');
  const obs = P.optionsFor('concern.observations', kid, {location: l});
  assert.ok(!obs.some(o => ['schwellung', 'rot_warm'].includes(o.value)));
  assert.match(obs.find(o => o.value === 'kribbeln').label, /^Ihr Kind sagt/);
  const adult = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true})]);
  assert.equal(P.optionsFor('concern.observations', adult, {location: adult.concern.locations[0]}).find(o => o.value === 'kraft_weniger').label, 'Das Bein ist kraftloser als sonst');
  const back = mk([loc('s1', {zoneId: 'ruecken-unten', main: true})]);
  const backObs = P.optionsFor('concern.observations', back, {location: back.concern.locations[0]});
  assert.ok(!backObs.some(o => o.value === 'schwellung') && /Zehen/.test(backObs.find(o => o.value === 'kraft_weniger').label));
  assert.equal(P.PORTAL_FIELDS['concern.walkingStop'].options[0].value, 'muss_nicht_anhalten');
  assert.equal(P.PORTAL_FIELDS['concern.walkingStop'].label, 'Müssen Sie beim Gehen wegen der Beschwerden stehen bleiben?');
});

test('PR3-10: Prüfseite – Kurzwerte, Erwartung klein im Satz, OP unter Sicherheit, Erkrankungen eigene Zeile, Verneinungen am Ende', () => {
  const i = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true, radiation: 'nein', precision: 'ungefaehr'}, {'concern.since': 'monate', 'concern.course': 'schlechter', 'concern.observations': ['keine'], 'concern.onset': 'allmaehlich',
    'concern.triggers': ['belastung', 'nach_belastung'], 'concern.siteSurgery': ['operiert'], 'concern.treatmentsTried': ['keine'], 'concern.intensity': '6', 'concern.intensityRef': 'meistens'})],
  {injuryAny: 'nein', bloodThinner: 'ja', bloodThinnerKind: ['tabletten'], allergies: {state: 'keine'}, visitWish: ['linderung', 'spritze'], painMeds: 'nein', conditionKinds: ['diabetes']}, {age: 52, group: 'erwachsen', gender: 'weiblich'});
  i.identity.accident = 'nein';
  const sum = r10SummarySections(i, AN.patientSummary(i));
  const lines = sum.flatMap(s => s.lines.map(l => l.text));
  assert.ok(lines.includes('Blutverdünner: Tabletten'), lines.join(' | '));
  assert.ok(lines.includes('Erwartung: Weniger Schmerzen und eine Spritze'), lines.join(' | '));
  assert.ok(lines.some(t => /^Fing nach und nach an · vor allem bei Belastung und danach$/.test(t)), lines.join(' | '));
  assert.ok(lines.includes('Stärke meist 6 von 10 (letzte 7 Tage)'));
  assert.ok(!lines.some(t => /Ungefähr hier/.test(t)));
  const safety = sum.find(s => s.key === 'sicherheit').lines.map(l => l.key);
  assert.ok(safety.includes('L:s1:concern.siteSurgery'), 'OP an der Stelle unter „Sicherheit“');
  const termin = sum.find(s => s.key === 'termin').lines.map(l => l.text);
  assert.ok(termin.some(t => /^Erkrankungen: /.test(t)) && !termin.some(t => /Schmerzmittel.*Erkrankungen/.test(t)), termin.join(' | '));
  const block = sum.find(s => s.locationId === 's1').lines;
  const firstNeg = block.findIndex(x => ['verneint', 'nicht_beobachtet'].includes(x.state) && x.key !== 'C:concern.locations');
  assert.ok(firstNeg === -1 || block.slice(firstNeg).every(x => ['verneint', 'nicht_beobachtet'].includes(x.state)), block.map(x => `${x.state}:${x.text}`).join(' | '));
});
