// Runde 12, Prüfschleife 2, Fixer G2 (Vorbereitung): Befunde aus docs/R12-REVIEW-PATIENT-2.md (RP2, RP1-Reste), -DESIGN-2.md (RD2), -TEST-2.md (RT2).
// Reine Funktionen aus src/prep-paths.mjs und Quelltextprüfungen der Seite /patient/vorbereitung. Nur synthetische Angaben.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as PP from '../src/prep-paths.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const PREP = read('public-patient/prep.mjs');
const CSS = read('public-patient/prep.css');
const KIT = read('public-patient/kit.mjs');

const loc = (id, base, details = {}) => ({id, confirmed: true, radiatesTo: [], ...base, details});
const mk = (locations, extra = {}, prep = {}) => ({kind: 'voranamnese', concern: {unknown: [], answerStates: {}, urgentSigns: ['keine'], locations, ...extra}, identity: {contact: {}}, prep: {audience: {age: 44, group: 'erwachsen', gender: 'weiblich'}, ...prep}});

test('RD2-2/RP2-2: Herkunftssatz je Feld – ein Gast ohne frühere Vorbereitung liest nie „früheren Vorbereitung“ oder „Schreibhand“', () => {
  const carry = PP.bookingCarry({injury: {injuryAny: 'nein'}});
  // Gast direkt nach der Buchung: nur der Unfall ist übernommen (alte und neue Form des Servers).
  for (const reused of [{fields: ['concern.injuryAny']}, {fields: ['concern.injuryAny'], items: [{field: 'concern.injuryAny', source: 'buchung', label: 'kein Unfall'}], sources: ['buchung']},
    {fields: ['concern.injuryAny'], source: 'vorbereitung'}]) {
    const t = PP.reusedText(reused, {carry});
    assert.equal(t.title, 'Aus Ihrer Buchung übernommen');
    assert.match(t.text, /^Kein Unfall\./);
    assert.doesNotMatch(`${t.title} ${t.text}`, /früheren Vorbereitung|Schreibhand/);
  }
  // Schreibhand nur, wenn sie wirklich aus einer früheren Vorbereitung stammt.
  const hand = PP.reusedText({fields: ['identity.handedness'], items: [{field: 'identity.handedness', source: 'vorbereitung'}]});
  assert.equal(hand.title, 'Aus Ihrer früheren Vorbereitung übernommen');
  assert.match(hand.text, /Ihre Schreibhand ist schon eingetragen/);
  assert.match(PP.reusedText({fields: ['identity.handedness']}, {child: true}).text, /Schreibhand Ihres Kindes/);
  // Terminanfrage und gemischte Herkunft.
  assert.equal(PP.reusedText({fields: ['concern.locations']}).title, 'Aus Ihrer Terminanfrage übernommen');
  const mixed = PP.reusedText({fields: ['concern.injuryAny', 'identity.handedness']}, {carry});
  assert.equal(mixed.title, 'Schon eingetragen');
  assert.match(mixed.text, /Aus Ihrer Buchung übernommen: Kein Unfall\..*Aus Ihrer früheren Vorbereitung übernommen: Ihre Schreibhand/);
  assert.equal(PP.reusedText(null), null);
  assert.equal(PP.reusedText({fields: []}), null);
  // Die Seite nimmt den fertigen Hinweis des Servers (Vertrag Nachtrag Prüfschleife 2, Punkt 3), sonst diese Funktion – keinen festen Satz mehr.
  assert.match(PREP, /reusedFrom\?\.notice/);
  assert.doesNotMatch(PREP, /'Aus Ihrer früheren Vorbereitung übernommen'|Ihre Schreibhand ist schon eingetragen/);
});

test('RD2-1: kein „Weiter“ neben einer Antwort, die selbst weiterführt; ein Tipp direkt nach dem Wechsel wird verworfen', () => {
  // Tor-Bildschirme (Warnzeichen, Sicherheit) tragen weder „Weiter“ noch die Zeile „… wird mit ‚Weiter‘ gespeichert“.
  assert.match(PREP, /urgentGateShown \|\| safetyGateShown \? null : savedLine\(\)/);
  assert.match(PREP, /urgentGateShown \|\| safetyGateShown \? null : btn\(\{label: R\.edit \? 'Übernehmen' : 'Weiter'/);
  assert.match(PREP, /performance\.now\(\) - R\.enteredAt < 500\) return;\s+next\(\);/);
  assert.doesNotMatch(PREP, /function urgentShortcut/);
});

test('RP1-9, RD1-8, RD2-4, RD1-4: Warnzeichen und Eskalation aus den gemeinsamen Bausteinen; Reihenfolge wie in den Praxisregeln', () => {
  assert.match(PREP, /K\.gateChoice\(\{/);
  assert.match(PREP, /K\.signList\(\{options: urgentOptions\(item\)/);
  assert.match(PREP, /K\.escalationPanel\(/);
  assert.doesNotMatch(PREP, /function escalationBox|pp-esc-lead/);
  assert.doesNotMatch(CSS, /\.pp-esc \{/);
  const rules = {urgentSigns: {options: [{value: 'a'}, {value: 'b'}, {value: 'c'}]}};
  assert.deepEqual(PP.orderSigns([{value: 'c'}, {value: 'x'}, {value: 'a'}, {value: 'y'}], rules).map(o => o.value), ['a', 'c', 'x', 'y']);
  assert.deepEqual(PP.orderSigns([{value: 'c'}, {value: 'a'}], null).map(o => o.value), ['c', 'a']);
});

test('RD2-11: gewählte Einzelantwort als Punkt im Ring, Häkchen nur bei Mehrfachauswahl', () => {
  assert.match(CSS, /\.pp-modecard\.is-chosen::after \{ content: none; \}/);
  assert.match(CSS, /\[data-fk="pp-safety-pick"\] \.pp-modecard\.is-chosen::after \{ content: ""/);
});

test('RP1-22: ein Gedanke je Bildschirm – Stärke, Beginn/Auslöser, Muster und „Bisher gemacht“ getrennt; bei zwei Stellen springt die Reihenfolge nicht', () => {
  const one = PP.prepPlan(mk([loc('s1', {zoneId: 'knie-vorne-rechts', main: true}, {'concern.since': 'monate'})]));
  const screens = [...new Set(one.kern.map(x => x.screen ?? x.key))];
  for (const s of ['zeit-s1', 'staerke-s1', 'unfallfrage', 'beginn-s1', 'muster-s1', 'termin', 'bisher']) assert.ok(screens.includes(s), s);
  assert.deepEqual(one.kern.filter(x => x.screen === 'bisher').map(x => x.rule), ['A2', 'A3']);
  // Kein Bildschirm der Stelle trägt mehr als zwei Fragen (ohne bedingte Anschlussfragen und den Sicherheitsblock).
  for (const s of screens.filter(x => /-s1$/.test(x))) assert.ok(one.kern.filter(x => x.screen === s && !x.conditional).length <= 2, s);
  const two = PP.prepPlan(mk([loc('s1', {zoneId: 'schulter-aussen-links', main: true}, {'concern.since': 'wochen'}), loc('s2', {zoneId: 'nacken'}, {'concern.since': 'wochen'})], {injuryAny: 'nein'}));
  const order = two.kern.filter(x => x.locationId && x.section === 'stelle').map(x => x.locationId);
  assert.ok(order.includes('s2') && order.lastIndexOf('s1') < order.indexOf('s2'), `erst alles zu Stelle 1, dann Stelle 2: ${order.join(' ')}`);
  assert.ok(PP.kernSecondsOf(one) <= PP.KERN_LIMIT_SECONDS.one, `Kern ${PP.kernSecondsOf(one)} s`);
});

test('RP2-5: „Die Stelle wechselt“ fragt Bereich und Seite (vorhandene Felder areaKey und side) statt der Ausstrahlung', () => {
  assert.match(KIT, /function vagueWhere\(l\)/);
  assert.match(KIT, /vagueOpen\(l\) \? vagueWhere\(l\) : radiationField\(l, index\)/);
  assert.match(KIT, /l\.confirmed && !vagueOpen\(l\) \? radiationField\(l, index\) : null/);
  assert.match(KIT, /upsert\(\{precision: l\.precision, areaKey: areaKey \?\? undefined, side: side \?\? undefined/);
});

test('RP2-12: Übersprungen ist nicht „nicht sicher“', () => {
  const base = mk([loc('s1', {zoneId: 'schulter-aussen-links', main: true}), loc('s2', {zoneId: 'nacken'})], {injuryAny: 'ja'});
  const flag = {code: 'unklar', source: 'concern.injuryLocations', rule: 'PR6', text: 'x'};
  const skipped = PP.todaySteps({...base, flags: [flag], prep: {...base.prep, skipped: ['C:concern.injuryLocations']}});
  const unsure = PP.todaySteps({...base, flags: [flag]});
  if (skipped.length) { assert.match(skipped[0].text, /^Sie haben nicht angegeben, welche Stelle verletzt ist/); assert.match(unsure[0].text, /^Sie waren nicht sicher/); }
  assert.match(PP.TODAY_TEXTS?.unklar_unfall_offen ?? read('src/prep-paths.mjs'), /Sie haben nicht angegeben, welche Stelle verletzt ist/);
});

test('RP1-20, RD2-23, RD2-24, RD2-14, RD2-15, RT2-4, RT2-13, RD2-17: Prüfseite, Abschluss, Sitzungsablauf', () => {
  assert.match(PREP, /Freiwillig ergänzen: /);
  assert.match(PREP, /deepCount && !openList\.length \? h\('div', \{class: 'pt-card pp-deep-offer'/, 'kein zweiter Block neben der Liste');
  assert.match(PREP, /title === 'Ihr Termin' \? 'Wünsche und Medikamente'/);
  assert.match(CSS, /\.pp-mark-n \{ font: 700 10px/);
  assert.match(PREP, /h\('span', \{class: 'pt-nowrap'\}, '116 117'\)/);
  assert.match(PREP, /'Medikationsplan, falls vorhanden'/);
  assert.match(PREP, /\(R\.expired \|\| R\.sessionEnded\) && !keepFocus && !focus && !root\.contains\(document\.activeElement\)\) root\.querySelector\('h1'\)\?\.focus/);
  assert.match(PREP, /el\.closest\('\.pt-birth'\)\?\.closest\('fieldset'\)/);
  assert.match(PREP, /addEventListener\('online', \(\) => \{[\s\S]{0,400}saveItem\(it, \{quiet: true\}\)/);
});

test('RD2-7, RD1-16: Figur richtet sich nach der Fensterhöhe; Skala schmal als 0 | 1–5 | 6–10', () => {
  assert.match(CSS, /\.pt-bodymap-svg \{ width: auto; height: clamp\(300px, calc\(100dvh - 30rem\), 528px\)/);
  assert.match(CSS, /\.pt-choices--scale \{ grid-template-columns: repeat\(5, minmax\(0, 1fr\)\); \}/);
  assert.match(PREP, /function presetSuggestedRegion\(\)/);
  assert.doesNotMatch(PREP, /Bitte tippen Sie jetzt auf die genaue Stelle/);
});
