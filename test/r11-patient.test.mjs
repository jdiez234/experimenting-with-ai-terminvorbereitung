// Runde 11 – Fixer P: Befunde P11-1 … P11-17 (docs/R11-REVIEW-PATIENT.md), Patientensicht der Terminvorbereitung.
// Nur synthetische Daten; Patienteneingaben gehen an kein Modell. Neue fachliche Festlegungen tragen R11_ORIGIN (ärztliche Freigabe ausstehend).
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../src/portal.mjs';
import * as PP from '../src/prep-paths.mjs';
import * as B from '../src/bodymap.mjs';
import {R11_ORIGIN} from '../src/portal-rules.mjs';
import {prepNextSteps} from '../src/portal-actions.mjs';

const loc = (id, base, details = {}) => ({id, confirmed: true, radiatesTo: [], ...base, details});
const mk = (locations, extra = {}, audience = {age: 52, group: 'erwachsen', gender: 'weiblich'}, prep = {}) => ({kind: 'voranamnese', concern: {unknown: [], answerStates: {}, urgentSigns: ['keine'], locations, ...extra},
  identity: {contact: {}, birthDate: `${2026 - audience.age}-01-01`}, prep: {audience, skipped: [], ...prep}});
const withFlags = i => { i.flags = P.flagsOf(i, null); return i; };
const S = {appointments: [], settings: {portal: {}}};
const keys = i => PP.prepPlan(i).kern.map(x => x.key);

test('R11_ORIGIN ist gesetzt und gekennzeichnet', () => {
  assert.equal(R11_ORIGIN, 'KI-Festlegung R11, ärztliche Freigabe ausstehend');
  assert.equal(PP.R11_ORIGIN, R11_ORIGIN);
  assert.equal(PP.ruleById('S1k').origin, R11_ORIGIN);
});

test('P11-1: Kind hinkt – Patientenzeile ohne Wenn-Satz, mit Zeitraum', () => {
  assert.match(PP.kindTodayText('bein', 'tage'), /^Sie haben angegeben, dass Ihr Kind seit einigen Tagen hinkt .*Bitte lassen Sie das heute ansehen.*116 117/);
  assert.match(PP.kindTodayText('arm', 'heute_gestern'), /seit heute oder gestern einen Arm nicht benutzt/);
  assert.doesNotMatch(PP.TODAY_TEXTS.kind_bein, /^Hinkt/);
  const kid = withFlags(mk([loc('s1', {zoneId: 'leiste-rechts', main: true}, {'concern.since': 'tage', 'concern.childFunction': ['hinkt']})], {injuryAny: 'nein'}, {age: 7, group: 'kind'}));
  const today = PP.todaySteps(kid).find(x => x.code === 'kind_bein');
  assert.ok(today, 'Zeile „heute ansehen“');
  assert.match(today.text, /seit einigen Tagen hinkt/);
});

test('P11-2: bei mehreren Stellen kommt die Unfallfrage direkt nach „Seit wann“ der ersten Stelle', () => {
  const i = mk([loc('s1', {zoneId: 'schulter-vorne-rechts', main: true}, {'concern.since': 'tage', 'concern.course': 'gleich'}), loc('s2', {zoneId: 'hand-vorne-rechts'})], {injuryAny: 'ja', injuryLocations: ['s1', 's2']});
  const k = keys(i);
  assert.ok(k.indexOf('C:concern.injuryAny') < k.indexOf('L:s1:concern.activities'), 'Unfall vor dem Alltag der ersten Stelle');
  assert.ok(k.indexOf('C:concern.injuryAny') > k.indexOf('L:s1:concern.since'), 'nach „Seit wann“ der ersten Stelle');
  assert.ok(k.indexOf('L:s2:concern.injuryWhen') < k.indexOf('L:s2:concern.since'), 'Unfallzeitpunkt der zweiten Stelle vor ihrem „Seit wann“ (dort vorbelegt)');
  // Eine Stelle (R12 Prüfschleife 1, RD1-5): ebenfalls ein eigener Bildschirm direkt nach „Seit wann“.
  const one = PP.prepPlan(mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true})]));
  assert.equal(one.kern.find(x => x.rule === 'U1').screen, 'unfallfrage');
  assert.deepEqual(one.kern.map(x => x.rule).slice(one.kern.findIndex(x => x.rule === 'R3'), one.kern.findIndex(x => x.rule === 'R5') + 1), ['R3', 'R4', 'V4k', 'U1', 'R5']);
});

test('P11-3: Kind mit Hüfte und Ausstrahlung – Kinderliste statt Rücken-Routinefragen', () => {
  const kid = mk([loc('s1', {zoneId: 'leiste-rechts', main: true, radiation: 'ja', radiatesTo: ['knie-vorne-rechts']}, {'concern.since': 'tage', 'concern.childFunction': ['nachts_wach']})], {}, {age: 7, group: 'kind'});
  assert.equal(PP.backSignsReason(kid), 'kind');
  const values = P.optionsFor('concern.backSigns', kid).map(o => o.value);
  for (const v of ['krebs', 'kortison', 'osteoporose', 'wirbelsaeulen_op', 'abwehr', 'nachtschmerz']) assert.ok(!values.includes(v), v);
  assert.deepEqual(values, ['gewichtsverlust', 'krank_schlapp', 'blaue_flecken', 'keine']);
  // Kind mit Rücken: Liste wie bisher, ohne Kinderzeilen; Erwachsene sehen die Kinderzeilen nie.
  const back = mk([loc('s1', {zoneId: 'ruecken-unten', main: true})], {}, {age: 12, group: 'kind'});
  assert.ok(P.optionsFor('concern.backSigns', back).some(o => o.value === 'krebs'));
  const adult = mk([loc('s1', {zoneId: 'ruecken-unten', main: true})]);
  assert.ok(!P.optionsFor('concern.backSigns', adult).some(o => P.CHILD_BACK_SIGNS.includes(o.value)));
  // Positive Kinderangabe wird ärztlich gesichtet (Hinweis ohne „Rücken/Nacken“).
  const pos = withFlags(mk([loc('s1', {zoneId: 'leiste-rechts', main: true})], {backSigns: ['blaue_flecken']}, {age: 7, group: 'kind'}));
  assert.ok(pos.flags.some(f => f.source === 'concern.backSigns' && /Zusatzangaben Kind/.test(f.text)));
});

test('P11-4: Erkrankungen ohne die Punkte, die die allgemeinen Gesundheitsfragen schon gefragt haben', () => {
  const i = mk([loc('s1', {zoneId: 'ruecken-unten', main: true})], {backSigns: ['keine'], visitWish: ['spritze']});
  const values = P.optionsFor('concern.conditionKinds', i).map(o => o.value);
  for (const v of ['krebs', 'osteoporose', 'abwehr']) assert.ok(!values.includes(v), v);
  for (const v of ['diabetes', 'rheuma', 'blutung_thrombose', 'niere', 'magen', 'andere', 'keine']) assert.ok(values.includes(v), v);
  // Ohne beantwortete Routinefragen bleibt die ganze Liste; beim erneuten Öffnen der Routinefragen erscheint ihre ganze Liste wieder.
  assert.ok(P.optionsFor('concern.conditionKinds', mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true})])).some(o => o.value === 'krebs'));
  const both = mk([loc('s1', {zoneId: 'ruecken-unten', main: true})], {backSigns: ['keine'], conditionKinds: ['keine']});
  assert.ok(P.optionsFor('concern.backSigns', both).some(o => o.value === 'krebs'));
});

test('P11-5: Spritzenwunsch + Blutverdünner – Name im Kern, Abschluss sagt „nicht selbst absetzen“', () => {
  const base = {bloodThinner: 'ja', bloodThinnerKind: ['tabletten'], visitWish: ['spritze'], painMeds: 'nein'};
  const i = mk([loc('s1', {zoneId: 'ruecken-unten', main: true})], base);
  const plan = PP.prepPlan(i);
  const k = plan.kern.find(x => x.rule === 'S1k');
  assert.ok(k && k.key === 'C:concern.bloodThinnerName' && k.screen === 'erkrankungen');
  assert.ok(!plan.vertiefung.some(x => x.rule === 'S1b'), 'nicht zusätzlich in der Vertiefung');
  // Ohne Spritzenwunsch bleibt der Name in der Vertiefung; nur ASS: keine Rückfrage.
  assert.ok(!PP.prepPlan(mk([loc('s1', {zoneId: 'ruecken-unten', main: true})], {...base, visitWish: ['ursache']})).kern.some(x => x.rule === 'S1k'));
  assert.ok(!PP.prepPlan(mk([loc('s1', {zoneId: 'ruecken-unten', main: true})], {...base, bloodThinnerKind: ['ass']})).kern.some(x => x.rule === 'S1k'));
  const steps = prepNextSteps(S, withFlags(i));
  assert.ok(steps.helpful.some(x => /Blutverdünner bitte nicht selbst ab/.test(x)));
  assert.ok(!steps.helpful.some(x => /^Bitte bringen Sie Ihren Medikationsplan mit/.test(x)), 'eine Zeile statt zwei');
});

test('P11-14: Kinderpfad – Medikationsplan nur bei angegebenen Medikamenten, Kleidungshinweis', () => {
  const kid = withFlags(mk([loc('s1', {zoneId: 'leiste-rechts', main: true}, {'concern.since': 'wochen'})], {bloodThinner: 'nein', painMeds: 'bedarf'}, {age: 7, group: 'kind'}));
  const h = prepNextSteps(S, kid).helpful;
  assert.ok(!h.some(x => /Medikationsplan/.test(x)));
  assert.ok(h.some(x => /Bequeme Kleidung, damit Ihr Kind Hüfte und Bein gut zeigen kann/.test(x)));
  const kidMeds = withFlags(mk([loc('s1', {zoneId: 'leiste-rechts', main: true})], {painMeds: 'taeglich'}, {age: 7, group: 'kind'}));
  assert.ok(prepNextSteps(S, kidMeds).helpful.some(x => /Medikationsplan/.test(x)));
  const adult = withFlags(mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true})], {bloodThinner: 'nein'}));
  assert.ok(prepNextSteps(S, adult).helpful.some(x => /Medikationsplan/.test(x)));
});

test('P11-7: Willkommen nennt die längere Dauer bei mehreren Stellen oder Unfall', () => {
  assert.match(PP.DURATION_SHORT, /6–8 Minuten.*mehreren Stellen oder Unfall 12–15/);
});

test('P11-11: Daumenseite des Handgelenks ist eine eigene Stelle der Handansichten', () => {
  const z = B.zoneById('handgelenk-daumenseite-rechts');
  assert.ok(z && z.region === 'Hand/Handgelenk' && z.label === 'Rechtes Handgelenk, Daumenseite');
  // Rechte Handfläche: Daumen rechts im Bild – die Daumenseite des Handgelenks ebenfalls rechts der Mitte; Handrücken gespiegelt.
  assert.equal(B.regionalZoneAt('hand-innen', 'rechts', 57, 90), 'handgelenk-daumenseite-rechts');
  assert.equal(B.regionalZoneAt('hand-ruecken', 'rechts', 43, 90), 'handgelenk-daumenseite-rechts');
  assert.equal(B.regionalZoneAt('hand-innen', 'rechts', 44, 92), 'handgelenk-innen-rechts', 'Handgelenk mittig bleibt Handflächenseite');
  assert.ok(B.areaByKey('hand').zoneKeys.includes('handgelenk-daumenseite'));
});
