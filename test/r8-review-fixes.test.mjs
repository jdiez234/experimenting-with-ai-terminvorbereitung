// Runde 8: Befunde des fachlichen KI-Reviews (docs/R8-REVIEW-FACHLICH.md, M8-1 … M8-20), Szenarien aus dem Review.
// Alles KI-Festlegung R8 bzw. Praxisfestlegung (Entwurf), ärztliche Freigabe ausstehend. Nur synthetische Daten.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSeed} from '../src/seed.mjs';
import {applyAction, applyPatientActionState} from '../src/domain.mjs';
import * as P from '../src/portal.mjs';
import * as PP from '../src/prep-paths.mjs';
import * as AN from '../src/anamnesis.mjs';
import {practiceRuleHits, PRACTICE_RULES} from '../src/practice-rules.mjs';
import {DEMO_PORTAL_RULES} from '../src/portal-rules.mjs';

const login = patientId => ({patientId, tokens: []});
const ILKA = login('syn-022');
function driver(state = createSeed()) {
  const t = {s: state,
    patient(session, type, payload = {}) { const r = applyPatientActionState(t.s, session, {type, payload}); t.s = r.state; return r.extra; },
    staff(type, payload, user = 'doctor') { t.s = applyAction(t.s, user, {type, payload, expectedVersion: t.s.version}); return t.s.events[0]; },
    intake(id) { return t.s.intakes.find(i => i.id === id); }};
  return t;
}
const loc = (id, base, details = {}) => ({id, confirmed: true, radiatesTo: [], ...base, details});
const mk = (locations, extra = {}, prep = {}, identity = {}) => ({kind: 'voranamnese', concern: {unknown: [], answerStates: {}, urgentSigns: ['keine'], locations, ...extra}, identity: {contact: {}, ...identity}, prep});
const ids = i => practiceRuleHits(i).map(h => `${h.id}${h.locationId ? `@${h.locationId}` : ''}`);
const code = expected => error => error.code === expected;
const BASE = {'concern.bloodThinner': 'nein', 'concern.allergies': {state: 'keine'}, 'concern.injuryAny': 'nein', 'concern.goal': 'Erfundenes Ziel', 'concern.pregnancy': 'nein'};
const start = () => { const t = driver(); const {intakeId} = t.patient(ILKA, 'startPreparation', {appointmentId: 'appt-prep-1'}); return {t, id: intakeId}; };
const tasksOf = (t, id) => t.s.tasks.filter(x => x.intakeId === id);

test('M8-1: Cauda-Konstellation ohne Warnzeichen → Rückfrage R1d, sonst heute ärztlich sichten mit Frist', () => {
  const {t, id} = start();
  t.patient(ILKA, 'updatePreparation', {intakeId: id, patch: {...BASE, 'concern.urgentSigns': ['keine'], 'concern.backSigns': ['keine'], 'concern.locations': [loc('s1', {zoneId: 'ruecken-unten', main: true},
    {'concern.since': 'tage', 'concern.course': 'schlechter', 'concern.activities': [{activity: 'gehen', status: 'schwerer'}], 'concern.observations': ['kribbeln', 'kraft_weniger'], 'concern.intensity': '6', 'concern.tinglingWhere': ['beide_beine', 'gesaess'], 'concern.siteSurgery': ['nein']})]}});
  const plan = PP.prepPlan(t.intake(id));
  assert.equal(plan.next.rule, 'R1d');
  assert.throws(() => t.patient(ILKA, 'updatePreparation', {intakeId: id, skip: ['C:prep.neuroRecheck']}), code('INVALID_PAYLOAD'));
  assert.throws(() => t.patient(ILKA, 'confirmPreparation', {intakeId: id}), code('INTAKE_INCOMPLETE'));
  t.patient(ILKA, 'updatePreparation', {intakeId: id, patch: {'prep.neuroRecheck': ['keine']}});
  t.patient(ILKA, 'confirmPreparation', {intakeId: id});
  const i = t.intake(id);
  const flag = i.flags.find(f => f.source === 'prep.neuroRecheck');
  assert.equal(flag.code, 'arztpruefung');
  assert.match(flag.text, /beiden Beinen.*Po.*verneint: heute ärztlich sichten.*kein Rückruf zugesagt/);
  assert.equal(i.review.doctor.status, 'offen');
  const tasks = tasksOf(t, id);
  // Praxisreview A8-3: Aufgabe je Anlass, konkret, bei der Assistenz, ohne Rückrufzusage; Arzt mit demselben Anlass.
  // R10-Review DR10-7: eine Sichtungsaufgabe je Fall (Schlüssel „sichtung:fall“), die alle Anlässe nennt.
  const sight = tasks.find(x => x.portalTask === 'sichtung:fall');
  assert.ok(sight && sight.dueTime && sight.assigneeId === 'mfa-1', 'Teamaufgabe heute mit Frist bei der Assistenz');
  assert.match(sight.title, /^Sichtung heute: Arzt informieren – Kribbeln\/Taubheit an beiden Beinen und am Po \+ Kraftminderung, Rückfrage Blase\/Darm verneint \(PR12\)\. Anruf beim Patienten nur nach ärztlicher Entscheidung/);
  assert.ok(!tasks.some(x => x.portalTask === 'callToday'), 'kein Rückruf-Etikett');
  const doc = tasks.find(x => x.portalTask === 'doctor');
  assert.ok(doc && doc.dueTime && /^Ärztliche Prüfung heute: Terminvorbereitung – Kribbeln/.test(doc.title), 'ärztliche Prüfung mit Frist heute und konkretem Anlass');
  const brief = AN.preAnamnesis(i);
  // Praxisreview A8-1: Hinweis und PR12 nur einmal – die Regelzeile trägt „heute sichten“.
  assert.ok(!brief.hinweise.some(h => h.key === 'C:prep.neuroRecheck'), 'keine Doppelung zur Praxisregel');
  assert.ok(brief.praxisregeln.some(r => r.id === 'PR12' && r.urgent && r.today));
  // R13 Schleife 1 (RA1-1): „Gesehen“ ohne Sichtungsentscheidung ist gesperrt; die Sichtung erledigt auch die ärztliche Prüfung.
  assert.throws(() => t.staff('doctorReviewIntake', {intakeId: id, verdict: 'bestaetigt'}), e => e.code === 'SIGHTING_REQUIRED');
  t.staff('decideSighting', {intakeId: id, decision: 'termin_bleibt'});
  const closed = tasksOf(t, id).find(x => x.id === sight.id);
  assert.equal(closed.status, 'done', 'nach ärztlicher Sichtung erledigt');
  assert.match(closed.closedNote, /^Sichtung: Termin bleibt/);
  assert.equal(tasksOf(t, id).find(x => x.portalTask === 'doctor').status, 'done', 'ärztliche Prüfung mit erledigt');
  // Ein gewähltes Zeichen gilt mit seiner Stufe (Stufe 1).
  const b = start();
  b.t.patient(ILKA, 'updatePreparation', {intakeId: b.id, patch: {'concern.urgentSigns': ['keine'], 'concern.locations': [loc('s1', {zoneId: 'ruecken-unten', main: true}, {'concern.observations': ['kribbeln'], 'concern.tinglingWhere': ['gesaess']})]}});
  assert.equal(PP.prepPlan(b.t.intake(b.id)).items.find(x => x.rule === 'R1d').done, false);
  b.t.patient(ILKA, 'updatePreparation', {intakeId: b.id, patch: {'prep.neuroRecheck': ['blase_darm']}});
  assert.equal(PP.escalationLevelOf(b.t.intake(b.id)).level, 'sofort');
  assert.equal(b.t.intake(b.id).status, 'eskaliert');
});

test('M8-1: PR12 auch bei Kribbeln am Po; Auslöser frische Kraftminderung am Rücken; nicht ohne Auslöser', () => {
  const po = mk([loc('s1', {zoneId: 'ruecken-unten', main: true}, {'concern.observations': ['kribbeln'], 'concern.tinglingWhere': ['gesaess']})]);
  assert.ok(ids(po).includes('PR12@s1'));
  assert.match(practiceRuleHits(po).find(h => h.id === 'PR12').text, /am Gesäß/);
  assert.equal(P.neuroRecheckTriggers(mk([loc('s1', {zoneId: 'ruecken-unten', main: true}, {'concern.observations': ['kraft_weniger'], 'concern.since': 'heute_gestern'})])).length, 1);
  assert.equal(P.neuroRecheckTriggers(mk([loc('s1', {zoneId: 'ruecken-unten', main: true}, {'concern.observations': ['kraft_weniger'], 'concern.since': 'monate'})])).length, 0);
  assert.equal(P.neuroRecheckTriggers(mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.observations': ['kribbeln'], 'concern.tinglingWhere': ['an_der_stelle']})])).length, 0);
});

test('M8-2: R1b „weiß ich nicht“ → Flag unklar, PR11, Aufgabe heute, Kopfzeile nennt die Rückfrage', () => {
  const {t, id} = start();
  t.patient(ILKA, 'updatePreparation', {intakeId: id, patch: {...BASE, 'concern.urgentSigns': ['keine'], 'concern.text': 'Erfundenes Beispiel. Das Bein ist taub.', 'concern.locations': [loc('s1', {zoneId: 'knie-vorne-rechts', main: true},
    {'concern.since': 'wochen', 'concern.course': 'gleich', 'concern.activities': [{activity: 'gehen', status: 'schwerer'}], 'concern.observations': ['keine'], 'concern.siteSurgery': ['nein']})]}});
  t.patient(ILKA, 'updatePreparation', {intakeId: id, patch: {'prep.textWarningRecheck': 'unbekannt'}});
  t.patient(ILKA, 'confirmPreparation', {intakeId: id});
  const i = t.intake(id);
  assert.ok(i.flags.some(f => f.code === 'unklar' && f.source === 'prep.textWarningRecheck' && /„taub“.*weiß ich nicht/.test(f.text)));
  assert.ok(practiceRuleHits(i).some(h => h.id === 'PR11'));
  assert.ok(tasksOf(t, id).some(x => x.portalTask === 'sichtung:fall' && /Warnwort im Freitext/.test(x.title)));
  const warn = AN.preAnamnesis(i).kopf.warnzeichen;
  assert.match(warn.text, /verneint.*Rückfrage zum eigenen Text \(„taub“\): weiß ich nicht/);
  assert.equal(warn.urgent, true);
});

test('M8-3: Unfall bei mehreren Stellen ohne Zuordnung → an allen Stellen „unklar“, Hinweis und PR6, nie „kein Unfall“', () => {
  const two = [loc('s1', {zoneId: 'schulter-aussen-links', main: true}), loc('s2', {zoneId: 'knie-vorne-rechts'})];
  for (const u2 of [undefined, 'unbekannt']) {
    let i = P.applyPatch(mk(two), {'concern.injuryAny': 'ja'}).intake;
    if (u2) i = P.applyPatch(i, {'concern.injuryLocations': u2}).intake;
    assert.equal(P.injuryLocationUnclear(i), true);
    for (const s of ['s1', 's2']) assert.equal(AN.intakeForLocation(i, s).identity.accident, 'unklar', `${s} ${u2}`);
    const flags = P.flagsOf(i, null);
    assert.ok(flags.some(f => f.code === 'unklar' && f.source === 'concern.injuryLocations'));
    assert.ok(P.needsCallToday(i, flags));
    assert.deepEqual(ids(i).filter(x => x.startsWith('PR6')), ['PR6@s1', 'PR6@s2']);
  }
  // Beantwortet: nur die genannte Stelle ist verletzt, die andere „nein“.
  const done = P.applyPatch(mk(two), {'concern.injuryAny': 'ja', 'concern.injuryLocations': ['s2']}).intake;
  assert.equal(AN.intakeForLocation(done, 's1').identity.accident, 'nein');
  assert.equal(P.injuryLocationUnclear(done), false);
  // Eine Stelle, Zeitpunkt „weiß ich nicht“ → unklar + PR6.
  const one = P.applyPatch(mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true})]), {'concern.injuryAny': 'ja'}).intake;
  one.concern.locations[0].detailStates = {'concern.injuryWhen': 'unbekannt'};
  assert.ok(P.flagsOf(one, null).some(f => f.code === 'unklar' && f.source === 'concern.injuryWhen'));
  assert.ok(ids(one).includes('PR6@s1'));
});

test('M8-4: Abschlussseite nennt nie ein niedrigeres Ziel als die Stufe', () => {
  const cases = [[['blase_darm'], /112/, /116 117/], [['verletzung_gelenk'], /Notaufnahme/, /116 117/], [['fieber'], /116 117/, null]];
  for (const [signs, must, never] of cases) {
    const {t, id} = start();
    t.patient(ILKA, 'updatePreparation', {intakeId: id, patch: {'concern.urgentSigns': signs}});
    const c = t.patient(ILKA, 'confirmPreparation', {intakeId: id});
    const step = c.prep.nextSteps.steps.find(x => x.code === 'notfall');
    assert.match(step.text, must, signs.join());
    if (never) assert.doesNotMatch(step.text, never, signs.join());
    assert.match(step.text, /nicht laufend beobachtet/);
    assert.doesNotMatch(step.text, /Rückruf|rufen wir/);
  }
});

test('M8-5: Stufe 2 mit Ziel Notaufnahme nennt die Notaufnahme in allen Öffnungszuständen; ohne Praxis kein Senden als Hauptaktion', () => {
  for (const openState of ['offen', 'schliesst_bald', 'geschlossen', 'unbekannt']) {
    const e = PP.prepEscalation({level: 'heute', afterHours: 'notaufnahme', openState, closesAt: '17:00'});
    const all = [...e.lines, e.destination?.text ?? ''].join(' ');
    assert.match(all, /Notaufnahme/, openState);
    assert.doesNotMatch(all, /116 117/, openState);
    assert.ok(e.lines.some(l => /nicht laufend beobachtet/.test(l)));
    if (['geschlossen', 'unbekannt'].includes(openState)) { assert.equal(e.primary, null); assert.equal(e.destination.title, 'Notaufnahme'); }
    else assert.equal(e.primary.label, 'Praxis anrufen');
  }
  const soon = PP.prepEscalation({level: 'heute', afterHours: '116117', openState: 'schliesst_bald', closesAt: '17:00'});
  assert.match(soon.lines[0], /schließt um 17:00 Uhr/);
  assert.doesNotMatch(soon.lines.join(' '), /gerade geschlossen/);
  assert.match(soon.lines.join(' '), /116 117/);
});

test('M8-7: Kinder – PR9 2–17 Jahre, Oberschenkel/Leiste, Gehverweigerung; neue Kinderoption ohne Fieber', () => {
  const kid = (age, zoneId, fn) => mk([loc('s1', {zoneId, main: true}, {'concern.childFunction': fn})], {}, {audience: {age, group: age < 6 ? 'klein' : age < 16 ? 'kind' : 'jugend'}});
  assert.ok(ids(kid(6, 'knie-vorne-rechts', ['hinkt'])).includes('PR9'));
  assert.ok(ids(kid(12, 'oberschenkel-vorne-rechts', ['hinkt'])).includes('PR9'));
  assert.ok(ids(kid(12, 'leiste-rechts', ['will_nicht_laufen'])).includes('PR9'));
  assert.ok(!ids(kid(12, 'schulter-aussen-links', ['schont_arm'])).includes('PR9'));
  const list = P.optionsFor('concern.urgentSigns', {prep: {audience: {age: 7, group: 'kind'}}}).map(o => o.value);
  assert.ok(list.includes('kind_belastet_nicht'));
  assert.ok(!P.optionsFor('concern.urgentSigns', {prep: {audience: {age: 30, group: 'erwachsen'}}}).some(o => o.value === 'kind_belastet_nicht'));
  assert.deepEqual([P.urgentSignInfo('kind_belastet_nicht').level, P.urgentSignInfo('kind_belastet_nicht').afterHours], ['heute', 'notaufnahme']);
  // Runde 10: PR13/PR14 ergänzt (docs/R10-SPEZIFIKATION.md, Entscheidung 6).
  assert.equal(PRACTICE_RULES.length, 16); // R10-Review F2-3: PR15; F3-9: PR16
});

test('M8-8/M8-9/M8-10: verneintes Fieber, warmes Gelenk, Beinstelle mit Rückfrage R1c', () => {
  const neg = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.observations': ['schwellung']})], {text: 'Erfundenes Beispiel. Ich habe kein Fieber.'});
  assert.ok(!ids(neg).includes('PR4'));
  assert.ok(!P.flagsOf(neg, null).some(f => /gerötet|Fieber/.test(f.text)));
  const warm = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.observations': ['rot_warm']})]);
  assert.ok(ids(warm).includes('PR3@s1'));
  const wf = P.flagsOf(warm, null).find(f => f.rule === 'PR3');
  assert.match(wf.text, /gerötet\/warm/);
  assert.doesNotMatch(wf.text, /dick/);
  const calf = mk([loc('s1', {zoneId: 'wade-links', main: true}, {'concern.observations': ['schwellung', 'rot_warm']})], {}, {audience: {age: 50, group: 'erwachsen'}});
  assert.match(practiceRuleHits(calf).find(h => h.id === 'PR3').text, /Venenthrombose/);
  assert.ok(PP.prepPlan(calf).kern.some(x => x.rule === 'R1c'));
  assert.ok(!PP.prepPlan({...calf, concern: {...calf.concern, urgentSigns: ['bein_dick_warm']}}).kern.some(x => x.rule === 'R1c'));
  assert.ok(!PP.prepPlan({...calf, prep: {audience: {age: 10, group: 'kind'}}}).kern.some(x => x.rule === 'R1c'));
  assert.match(DEMO_PORTAL_RULES.urgentSigns.adultHeader, /112/);
});

test('M8-11/M8-12/M8-13/M8-14: Wortlaut Bein, Zusatzwörter, Warum-Texte, Unfallweg', () => {
  assert.doesNotMatch(P.urgentSignInfo('bein_dick_warm').label, /oder schmerzt/);
  assert.match(P.urgentSignInfo('bein_dick_warm').label, /dicker als das andere/);
  for (const text of ['Meine Wade ist seit gestern geschwollen und warm.', 'Ich kann seit gestern kaum pinkeln.', 'Am Po fühlt sich alles pelzig an.', 'Das Knie ist heiß und dick.']) assert.ok(P.prepUrgencyOf(text), text);
  for (const text of ['Ich stehe schwer vom Stuhl auf.', 'Die Wade ist nicht dick.']) assert.equal(P.prepUrgencyOf(text), null, text);
  assert.doesNotMatch(P.PREP_FIELDS['concern.urgentSigns'].why, /sofort weiter/);
  assert.doesNotMatch(P.PREP_FIELDS['identity.accidentDate'].why, /einbestellen|bestellt/);
  assert.match(P.PORTAL_FIELDS['identity.accidentPlace'].options.find(o => o.value === 'arbeitsweg').label, /Schule, Kita oder Uni/);
  assert.match(P.optionsFor('identity.accidentPlace', {prep: {audience: {age: 10, group: 'kind'}}}).find(o => o.value === 'arbeitsweg').label, /Schul- oder Kitaweg/);
  // Review PR10-10: unter 16 Jahren keine Arbeit und kein Ehrenamt.
  assert.deepEqual(P.optionsFor('identity.accidentPlace', {prep: {audience: {age: 10, group: 'kind'}}}).map(o => o.value), ['arbeitsweg', 'schule_kita', 'anderswo']);
  assert.ok(P.D_ARZT_PLACES.includes('ehrenamt'));
});

test('M8-17/M8-18/M8-19/M8-20: Nachtschmerz, Kraftwortlaut, PR7-Text, Schwangerschaft', () => {
  const night = mk([loc('s1', {zoneId: 'knie-vorne-links', main: true}, {'concern.childFunction': ['nachts_wach']})], {injuryAny: 'nein'}, {audience: {age: 8, group: 'kind'}});
  assert.match(practiceRuleHits(night).find(h => h.id === 'PR9').text, /nächtliche Schmerzen.*Tumor, Infekt/);
  const adult = mk([loc('s1', {zoneId: 'knie-vorne-links', main: true}, {'concern.triggers': ['ruhe', 'nachts']})], {injuryAny: 'nein'}, {audience: {age: 60, group: 'erwachsen'}});
  assert.match(practiceRuleHits(adult).find(h => h.id === 'PR7').text, /Ruhe- und Nachtschmerz/);
  const kneeOpts = P.optionsFor('concern.observations', null, {location: {zoneId: 'knie-vorne-rechts'}});
  assert.doesNotMatch(kneeOpts.find(o => o.value === 'kraft_weniger').label, /gibt nach/);
  assert.match(P.optionsFor('concern.observations', null, {location: {zoneId: 'wade-links'}}).find(o => o.value === 'kraft_weniger').label, /Bein oder der Fuß/);
  assert.ok(!P.optionsFor('concern.tinglingWhere', null, {location: {zoneId: 'wade-links'}}).some(o => o.value === 'oberarm'));
  const knee = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.observations': ['kribbeln'], 'concern.tinglingWhere': ['an_der_stelle']})], {backSigns: ['krebs']});
  const pr7 = practiceRuleHits(knee).find(h => h.id === 'PR7').text;
  assert.doesNotMatch(pr7, /Rücken\/Nacken/);
  assert.match(pr7, /Allgemeine Gesundheitsangaben/);
  // Zeitnah bleibt neben PR6 sichtbar (hervorgehoben).
  const fresh = P.applyPatch(mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.injuryWhen': 'tage', 'concern.injuryHow': ['verdreht']})]), {'concern.injuryAny': 'ja', 'identity.accidentPlace': 'anderswo'}).intake;
  fresh.flags = P.flagsOf(fresh, null);
  // Praxisreview A8-1: Frist „heute“ bleibt als Kennzeichen an PR6 sichtbar (keine doppelte Zeile).
  assert.ok(AN.preAnamnesis(fresh).praxisregeln.some(r => r.id === 'PR6' && r.today && r.urgent));
  assert.ok(!AN.preAnamnesis(fresh).hinweise.some(h => h.code === 'zeitnah'));
  // Schwangerschaft: unbekanntes Alter gefragt (außer männlich), unter 16 ausdrücklich „nicht erfragt – vor Röntgen klären“.
  assert.equal(PP.pregnancyApplies({prep: {audience: {age: null, group: 'unbekannt', gender: null}}}), true);
  assert.equal(PP.pregnancyApplies({prep: {audience: {age: null, group: 'unbekannt', gender: 'männlich'}}}), false);
  const teen = mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true})], {}, {audience: {age: 14, group: 'kind', gender: 'weiblich'}});
  assert.ok(AN.preAnamnesis(teen).kopf.sicherheit.some(l => /Schwangerschaft: nicht erfragt \(Alter unter 16\) – vor Röntgen/.test(l.text)));
});

// Runde 10 ersetzt M8-15 (4): Auslöser und Beginn stehen jetzt im Kern (Unterscheidungsbildschirm), nicht mehr in der Vertiefung.
test('M8-15 (4) / R10: am Knie stehen Auslöser und Beginn im Kern (Unterscheidungsbildschirm), nicht in der Vertiefung', () => {
  const plan = PP.prepPlan(mk([loc('s1', {zoneId: 'knie-innen-rechts', main: true})], {}, {audience: {age: 63, group: 'erwachsen', gender: 'weiblich'}}));
  // R12 Prüfschleife 2 (RP1-22): Beginn und Auslöser auf dem Bildschirm „beginn“, das Muster auf „muster“ – weiter alle im Kern.
  assert.deepEqual(plan.kern.filter(x => ['beginn-s1', 'muster-s1'].includes(x.screen)).map(x => x.field), ['concern.onset', 'concern.kneePattern', 'concern.triggers']);
  assert.ok(!plan.vertiefung.some(x => ['concern.onset', 'concern.triggers'].includes(x.field)), plan.vertiefung.map(x => x.rule).join(' '));
});
