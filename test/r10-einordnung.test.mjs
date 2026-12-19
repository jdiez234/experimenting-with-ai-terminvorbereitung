// Runde 10, Paket I2 (Entscheidung 7): Arztsicht „Einordnung“ je Stelle (AN.locationAssessment, eingebunden in preAnamnesis).
// Nur synthetische Seed-Angaben; lokal, kein Modell. Robust gegen Erweiterungen der Wissensbasis (I1): geprüft werden Form und Regeln.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSeed} from '../src/seed.mjs';
import * as AN from '../src/anamnesis.mjs';
import {ZONES} from '../src/bodymap.mjs';

const s = createSeed();
const ctxOf = i => ({patient: s.patients.find(p => p.id === i.patientId), date: s.settings.demoDate});
const demo = appt => s.intakes.find(i => i.kind === 'voranamnese' && i.relatedAppointmentId === appt && i.submittedAt);
const briefOf = (appt, extra = {}) => { const i = demo(appt); return AN.preAnamnesis(i, {...ctxOf(i), ...extra}); };
const SCORE = /%|Prozent|Score|Punktzahl|Wahrscheinlich|wahrscheinlichste|Belegte Dafür-Angaben|Rang/i;

test('R10-I2: Einordnung je Stelle in preAnamnesis – Bausteine, Grenzen, Herkunft', () => {
  for (const appt of ['appt-prep-4', 'appt-prep-5', 'appt-prep-8']) {
    const brief = briefOf(appt, {urgentAcknowledged: true});
    for (const st of brief.stellen) {
      const e = st.einordnung;
      assert.ok(e, `${appt} ${st.id}: Einordnung vorhanden`);
      assert.equal(e.origin, AN.ASSESSMENT_ORIGIN);
      assert.ok(Array.isArray(e.lead) && e.lead.length, `${appt}: Leitbefund`);
      assert.ok(Array.isArray(e.first));
      assert.ok(e.checks.length <= AN.ASSESSMENT_LIMITS.checks, `${appt}: ≤ 6 Prüfpunkte`);
      assert.ok(e.questions.length <= AN.ASSESSMENT_LIMITS.questions, `${appt}: ≤ 3 Gesprächsfragen`);
      for (const c of e.checks) {
        assert.ok(['quelle', 'ki'].includes(c.origin.kind), 'Herkunft je Punkt');
        if (c.origin.kind === 'quelle') assert.ok(c.origin.short && c.origin.locator, `Quelle mit Fundstelle: ${c.text}`);
        else assert.equal(c.origin.title, AN.KI_GENERAL);
        assert.doesNotMatch(c.text, /Röntgen|MRT|Bildgebung|Punktion|Labor/, `keine Bildgebungs- oder Laboranordnung: ${c.text}`);
      }
      assert.ok(e.rahmen.length > 10, 'Rahmensatz');
      assert.equal(e.erklaerungen.hold, 'vor der Untersuchung nicht festlegen');
      // Eigene Texte der Einordnung (Quellentexte der Wissensbasis bleiben wörtlich) ohne Score, Prozent oder Reihung.
      const own = [...e.lead.map(c => c.short), ...e.erklaerungen.names, e.erklaerungen.ordering, ...e.checks.map(c => c.text), ...e.questions.map(q => q.label), e.rahmen].join(' | ');
      assert.doesNotMatch(own, SCORE, `${appt}: keine Scores, Prozentwerte oder Reihung`);
      assert.ok(!Object.keys(e.erklaerungen.items[0] ?? {}).some(k => /score|rank|weight|prob/i.test(k)), 'keine Score-Felder');
    }
  }
});

test('R10-I2: Antwort-Chips nennen Frage und Originalantwort; „nicht erfragt“ nie als verneint', () => {
  const brief = briefOf('appt-prep-4');
  const e = brief.stellen[0].einordnung;
  for (const c of e.lead.filter(x => x.key)) {
    assert.ok(c.question && c.answer, `Chip ${c.short}: Frage und Antwort`);
    assert.notEqual(c.state, 'nicht_erfragt', 'nicht Erfragtes fehlt im Leitbefund');
    if (['verneint', 'nicht_beobachtet'].includes(c.state)) assert.equal(c.tone, 'neg');
  }
  const onset = e.lead.find(c => c.field === 'concern.onset');
  if (onset) { assert.equal(onset.question, 'Wie hat es angefangen?'); assert.ok(onset.rule); }
  for (const item of e.erklaerungen.items) {
    for (const cell of item.offen) assert.notEqual(cell.chip.tone, 'neg', `offen ≠ verneint (${cell.chip.short})`);
    for (const cell of item.dafuer) assert.ok(cell.chip.answer, 'Dafür-Zelle mit Antwort');
    assert.ok(item.sources.every(x => x.locator), 'Quelle mit Fundstelle');
  }
});

test('R10-I2: Reihenfolge fest (abzuklären zuerst, dann alphabetisch), nicht nach Trefferzahl', () => {
  for (const appt of ['appt-prep-5', 'appt-prep-8', 'appt-prep-4']) {
    for (const st of briefOf(appt, {urgentAcknowledged: true}).stellen) {
      const items = st.einordnung.erklaerungen.items;
      const expected = [...items].sort((a, b) => (a.role === 'abklaeren' ? 0 : 1) - (b.role === 'abklaeren' ? 0 : 1) || a.label.localeCompare(b.label, 'de'));
      assert.deepEqual(items.map(x => x.id), expected.map(x => x.id));
      assert.deepEqual(st.einordnung.erklaerungen.names, items.map(x => x.name));
      // Dieselbe Antwort je Zeile höchstens einmal.
      for (const item of items) for (const col of [item.dafuer, item.dagegen, item.offen]) {
        const keys = col.map(c => c.chip.key).filter(Boolean);
        assert.equal(new Set(keys).size, keys.length, `${item.id}: Antwort je Spalte einmal`);
      }
    }
  }
});

test('R10-I2: Warnzeichen zuerst – ohne Kenntnisnahme keine Namen möglicher Erklärungen', () => {
  const i = structuredClone(demo('appt-prep-4'));
  i.concern.urgentSigns = ['fieber'];
  const e = AN.locationAssessment(i, i.concern.locations[0].id, ctxOf(i));
  assert.equal(e.erklaerungen.urgentFirst, true);
  assert.deepEqual(e.erklaerungen.names, []);
  assert.ok(e.first.some(x => x.kind === 'warnzeichen' && x.urgent), 'Warnzeichen unter „Zuerst ausschließen“');
  assert.ok(e.checks.length, 'Prüfpunkte bleiben sichtbar');
  const ack = AN.locationAssessment(i, i.concern.locations[0].id, {...ctxOf(i), urgentAcknowledged: true});
  assert.equal(ack.erklaerungen.urgentFirst, false);
});

test('R10-I2: Region ohne Eintrag – Prüfpunkte als klinisches Allgemeinwissen (KI), Rahmen ohne Entwarnung', () => {
  const i = structuredClone(demo('appt-prep-4'));
  const elbow = ZONES.find(z => z.region === 'Ellenbogen');
  i.concern.locations[0].zoneId = elbow.id ?? elbow.key;
  const e = AN.locationAssessment(i, i.concern.locations[0].id, ctxOf(i));
  assert.equal(e.checksBasis, 'ki');
  assert.ok(e.checks.length > 0 && e.checks.every(c => c.origin.kind === 'ki'));
  assert.deepEqual(e.erklaerungen.names, []);
  assert.match(e.rahmen, /Ellenbogen|nicht enthalten/);
});

test('R10-I2: Klärungsschritte werden in Untersuchungspunkte zerlegt; Zusatzrolle und Abschaltung', () => {
  const groups = AN.examStepsOf(['Anamnese, Untersuchung und Röntgen zusammen bewerten; für die Erstversorgung kann zunächst auf Bildgebung verzichtet werden.',
    'Untersuchung strukturiert dokumentieren: Gangbild, Erguss oder Bakerzyste, Überwärmung.', 'Schmerzhafter Bogen; Neer-Test, Hawkins-Kennedy-Test.']);
  assert.deepEqual(groups, [['Gangbild', 'Erguss oder Bakerzyste', 'Überwärmung'], ['Schmerzhafter Bogen'], ['Neer-Test, Hawkins-Kennedy-Test']]);
  assert.equal(AN.sourceShort({publisher: 'Deutsche Gesellschaft für Orthopädie und Unfallchirurgie (DGOU)', registry: 'AWMF 187-050'}), 'DGOU 187-050');
  const off = briefOf('appt-prep-4', {assessment: false});
  assert.ok(off.stellen.every(st => st.einordnung === undefined), 'assessment:false lässt die Einordnung weg');
});
