// Runde 8 (docs/R8-QUELLEN.md): Gonarthrose nur aus DGOU 187-050, knie-abklaeren, Freigabestatus, CC-BY-Angaben in der
// Quellenangabe, Gegenlese-Korrekturen (O12), Armzonen für die gesperrten Nacken-Einträge, automatisches Ausblenden 033-056.
// Nur synthetische Daten, kein Modellaufruf.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../src/decision-aid.mjs';
import * as P from '../src/portal.mjs';
import {ARM_ZONES, KNOWLEDGE_BASE as kb} from '../src/knowledge.mjs';

const DATE = '2026-11-18';
const mk = ({birthDate = '1958-03-03', region = 'Knie', zone = 'knie-innen-rechts', radiatesTo = [], c = {}, accident = 'nein'} = {}) => ({
  kind: 'beschwerden', identity: {birthDate, accident, contact: {}}, questions: {askedFields: []}, flags: [],
  concern: {region, urgentSigns: ['keine'], unknown: [], answerStates: {}, locations: [{id: 's1', zoneId: zone, main: true, radiatesTo, confirmed: true}], ...c}});
const entry = id => kb.entries.find(e => e.id === id);
const source = id => kb.sources.find(s => s.id === id);
const crit = (entryId, id) => entry(entryId).criteria.find(c => c.id === id);
const PENDING = 'KI-Entwurf R8, ärztliche Freigabe vor Patientenbetrieb ausstehend';

test('R8: Version erhöht, 187-050 als Langfassung, keine NICE-Quelle in knie-arthrose/knie-abklaeren', () => {
  assert.equal(kb.version, '2026-11-20.1'); // R10-Review F3 (Schleife 3)
  const g = source('dgou-187-050');
  assert.match(g.url, /187-050l_S3_Gonarthrose_2025-05\.pdf$/);
  assert.equal(g.verified, true);
  assert.equal(g.retrievedAt, '2026-11-18');
  assert.match(g.note, /gedruckt = PDF − 3/);
  for (const id of ['knie-arthrose', 'knie-abklaeren']) {
    const e = entry(id);
    assert.deepEqual(e.sources.map(s => s.sourceId), ['dgou-187-050'], id);
    assert.doesNotMatch(JSON.stringify(e), /NICE|45 Jahre|halbe Stunde|stiffnessDuration|atypical/, `${id}: keine NICE-Kriterien`);
    assert.equal(e.approval, 'ausstehend');
    assert.equal(e.approvalNote, PENDING);
    assert.match(e.sources[0].locator, /PDF-Seiten \(gedruckt = PDF − 3\)/);
  }
  // NICE bleibt gesperrt; keine Lam-2022-Quelle und kein Hüfteintrag mit neuer Grundlage.
  for (const id of ['nice-ng226', 'nice-ng59']) assert.equal(source(id).usage, 'vorbehalt');
  assert.ok(!source('lam-2022-zervikale-radikulopathie'));
  assert.ok(entry('knie-atypisch').sources.every(s => s.sourceId === 'nice-ng226'));
  assert.ok(kb.entries.filter(e => e.region === 'Hüfte').every(e => e.sources.every(s => s.sourceId.startsWith('nice-'))));
});

test('R8: alle Kriterienfelder und Antwortwerte existieren im Portal; tragende Kriterien sind keine KI-Zuordnungen (F11)', () => {
  const activities = new Set(P.ACTIVITIES.map(a => a.value));
  for (const e of kb.entries) {
    // Runde 10: zusammengesetzte Kriterien (any/all) werden je einzelner Prüfung kontrolliert.
    const leaves = t => (t.any ?? t.all ? (t.any ?? t.all).flatMap(leaves) : [t]);
    for (const c of e.criteria) for (const test of leaves(c.test)) {
      if (['age', 'location', 'radiation'].includes(test.field)) continue;
      const def = P.PORTAL_FIELDS[test.field];
      assert.ok(def, `${e.id}/${c.id}: Feld ${test.field}`);
      if (test.field === 'concern.activities') { assert.ok(activities.has(test.activity), `${e.id}/${c.id}: Aktivität ${test.activity}`); continue; }
      const values = [...(test.includesAny ?? []), ...(test.in ?? []), ...(test.onlyWithin ?? []), ...(test.equals !== undefined ? [test.equals] : [])];
      if (def.options) for (const v of values) assert.ok(def.options.some(o => o.value === v), `${e.id}/${c.id}: Wert ${v}`);
    }
  }
  for (const id of ['knie-arthrose', 'knie-abklaeren']) {
    const e = entry(id);
    for (const t of e.requiresAny) assert.notEqual(crit(id, t).basis, 'ki-vorschlag', `${id}/${t} tragend, aber KI-Zuordnung`);
  }
});

test('R8 E1: knie-arthrose erscheint über ein Leitsymptom, mit Freigabestatus; KI-Zuordnung allein trägt nicht', () => {
  const h = D.hypotheses(mk({c: {since: 'monate', onset: 'allmaehlich', triggers: ['anlaufen'], activities: [{activity: 'treppe', status: 'schwerer'}]}}), kb, {date: DATE});
  const a = h.items.find(i => i.id === 'knie-arthrose');
  assert.ok(a, JSON.stringify(h.notShown));
  assert.equal(a.approval, 'ausstehend');
  assert.equal(a.approvalNote, PENDING);
  assert.ok(a.for.some(f => /Anlaufschmerz/.test(f.criterion)));
  assert.ok(a.for.some(f => f.basis === 'ki-vorschlag' && /Treppensteigen/.test(f.criterion)));
  assert.ok(a.context.some(c => /ab 65/.test(c.criterion) && c.met), '65 Jahre und älter ist Kontext, kein Argument');
  assert.deepEqual(a.sources.map(s => s.id), ['dgou-187-050']);
  // Nur Treppe (KI-Zuordnung) und Gehen (KI-Zuordnung): nicht anzeigen.
  const ki = D.hypotheses(mk({c: {since: 'monate', onset: 'allmaehlich', triggers: ['ohne'], activities: [{activity: 'treppe', status: 'schwerer'}, {activity: 'gehen', status: 'schwerer'}]}}), kb, {date: DATE});
  assert.ok(!ki.items.some(i => i.id === 'knie-arthrose'));
  assert.match(ki.notShown.find(n => n.id === 'knie-arthrose').reason, /tragende Angabe/);
  // R10-Review DR10-2 (Anker-Effekt): unter 40 Jahren trägt Belastungsschmerz ohne Anlaufschmerz nicht; mit Anlaufschmerz ja, ohne Alterskriterium dagegen.
  const young = D.hypotheses(mk({birthDate: '1996-01-01', c: {since: 'wochen', triggers: ['belastung'], activities: [{activity: 'treppe', status: 'schwerer'}]}}), kb, {date: DATE});
  assert.ok(!young.items.some(i => i.id === 'knie-arthrose'));
  assert.match(young.notShown.find(n => n.id === 'knie-arthrose').reason, /nicht spezifisch genug/);
  const youngStart = D.hypotheses(mk({birthDate: '1996-01-01', c: {since: 'wochen', triggers: ['belastung', 'anlaufen'], activities: [{activity: 'treppe', status: 'schwerer'}]}}), kb, {date: DATE});
  const y = youngStart.items.find(i => i.id === 'knie-arthrose');
  assert.ok(y && !y.against.length && y.context.some(c => /ab 65/.test(c.criterion) && !c.met));
  // Ab 40 Jahren genügt Belastungsschmerz (Leitsymptom).
  assert.ok(D.hypotheses(mk({birthDate: '1980-01-01', c: {since: 'monate', onset: 'allmaehlich', triggers: ['belastung'], activities: [{activity: 'treppe', status: 'schwerer'}]}}), kb, {date: DATE}).items.some(i => i.id === 'knie-arthrose'));
});

test('R8 E2: knie-abklaeren nur bei Rötung/Wärme oder Unfall, steht als abzuklären vorn; Fieber allein (KI) trägt nicht', () => {
  const hot = D.hypotheses(mk({c: {since: 'tage', onset: 'allmaehlich', observations: ['rot_warm', 'schwellung'], triggers: ['belastung']}}), kb, {date: DATE});
  assert.equal(hot.items[0].id, 'knie-abklaeren');
  assert.equal(hot.items[0].role, 'abklaeren');
  assert.equal(hot.items[0].approval, 'ausstehend');
  const arthrose = hot.items.find(i => i.id === 'knie-arthrose');
  assert.ok(arthrose.context.some(c => /aktivierte Arthrose/.test(c.criterion) && c.met));
  const swollen = D.hypotheses(mk({c: {since: 'tage', onset: 'allmaehlich', observations: ['schwellung'], course: 'schlechter'}}), kb, {date: DATE});
  // R10-Review F2-12 (Schleife 2): Schwellung trägt jetzt (Kriterium mit Beleg 187-050); Verschlechterung allein weiterhin nicht.
  assert.ok(swollen.items.some(i => i.id === 'knie-abklaeren'), 'Schwellung ist ein Abklärungsanlass dieses Eintrags');
  const worse = D.hypotheses(mk({c: {since: 'tage', onset: 'allmaehlich', observations: ['wegknicken'], course: 'schlechter'}}), kb, {date: DATE});
  assert.ok(!worse.items.some(i => i.id === 'knie-abklaeren'), 'Verschlechterung allein ist kein Abklärungsanlass dieses Eintrags');
  const injured = D.hypotheses(mk({accident: 'ja', c: {since: 'tage', onset: 'ploetzlich', observations: ['haengenbleiben']}}), kb, {date: DATE});
  assert.ok(injured.items.some(i => i.id === 'knie-abklaeren') && injured.items.some(i => i.id === 'knie-meniskus-trauma'));
  // Gesperrtes knie-atypisch bleibt ausgeblendet und wird benannt.
  assert.equal(injured.notShown.find(n => n.id === 'knie-atypisch').reason, 'Nutzungsrecht der Quelle ungeklärt');
});

test('R8 CC BY: ESSKA 2019/2016 mit license, licenseUrl, attribution, changes – in jeder Quellenangabe der Hypothese', () => {
  for (const id of ['esska-2019-meniskus-trauma', 'esska-2016-meniskus-degen']) {
    const s = source(id);
    assert.equal(s.license, 'CC BY 4.0');
    assert.equal(s.licenseUrl, 'https://creativecommons.org/licenses/by/4.0/');
    assert.match(s.attribution, /ESSKA meniscus consensus\. Knee Surg Sports Traumatol Arthrosc\..*https:\/\/doi\.org\/10\.1007\/s00167-/);
    assert.match(s.changes, /Nicht von den Urhebern geprüft oder gebilligt/);
    assert.match(s.copyright, /^© The Author\(s\) 20(20|17)$/);
  }
  const h = D.hypotheses(mk({accident: 'anderer', c: {since: 'tage', onset: 'ploetzlich', observations: ['haengenbleiben'], activities: [{activity: 'treppe', status: 'schwerer'}]}}), kb, {date: DATE});
  const m = h.items.find(i => i.id === 'knie-meniskus-trauma');
  assert.deepEqual(m.sources.map(s => s.id), ['esska-2019-meniskus-trauma', 'esska-2016-meniskus-degen']);
  for (const s of m.sources) {
    assert.equal(s.license, 'CC BY 4.0');
    assert.ok(s.licenseUrl && s.attribution && s.changes && s.copyright);
  }
  assert.equal(m.approval, null, 'Einträge ohne Freigabevermerk liefern approval null');
  // Quellen ohne CC BY: Felder vorhanden, aber null (bestehendes Ausgabeobjekt nur erweitert).
  const a = h.items.find(i => i.id === 'knie-abklaeren');
  assert.equal(a.sources[0].license, null);
  assert.equal(a.sources[0].attribution, null);
  for (const key of ['id', 'title', 'publisher', 'registry', 'version', 'date', 'validity', 'url', 'retrievedAt', 'locator']) assert.ok(key in a.sources[0], key);
});

test('R8 O12: Gegenlese-Korrekturen übernommen', () => {
  assert.equal(crit('schulter-rm-trauma', 'beginn').basis, 'ki-vorschlag');
  assert.match(crit('schulter-rm-trauma', 'beginn').text, /^Plötzlicher Beginn \(KI-Zuordnung; die Leitlinie fragt den Schmerzbeginn ab/);
  assert.equal(entry('schulter-rm-trauma').sources[0].locator, 'Ätiologie „Trauma“ (PDF S. 13), 4.1 Anamnese (PDF S. 22), 4.2 Klinische Untersuchung (PDF S. 22–24), Hinweis akut/„akut auf chronisch“ (PDF S. 34)');
  assert.equal(crit('ruecken-radikulaer', 'kribbeln').basis, 'ki-vorschlag');
  assert.deepEqual(entry('ruecken-radikulaer').requiresAny, ['bein']);
  assert.equal(entry('ruecken-radikulaer').sources[0].locator, 'Präambel (S. 11), Abschnitt 2.2.5 Klinik (S. 20)');
  assert.equal(crit('ruecken-axspa', 'ruhe').text, 'Besserung durch Ruhe widerspricht einem Merkmal des entzündlichen Rückenschmerzes (dort: keine Besserung durch Ruhe).');
  assert.match(entry('ruecken-axspa').sources[0].locator, /Empfehlungen 2\.8 \(S\. 24\) und 2\.9 \(S\. 25\)/);
  assert.match(entry('ruecken-stenose').sources[0].locator, /Empfehlung 2\.11 \(S\. 33\)/);
  assert.match(entry('hand-kts').sources[0].locator, /Kapitel 7 .*Empfehlung 8\.1 \(S\. 16/);
  assert.match(entry('knie-meniskus-trauma').sources[0].locator, /^Einleitung \(Definition „meniscus lesion“\)/);
  assert.equal(source('dvse-033-056').validity, 'gültig 20.11.2021 bis 20.11.2026 (Kap. 16, S. 46); Nachfolge 187-060 nicht abrufbar (Langfassung HTTP 500, Registerseite Bot-Schutz)');
  // Rücken: Kribbeln (KI-Zuordnung) ohne Beinausstrahlung trägt radikulär nicht mehr.
  const back = D.hypotheses(mk({region: 'Rücken', zone: 'ruecken-unten', c: {since: 'wochen', onset: 'allmaehlich', observations: ['kribbeln'], triggers: ['bewegung']}}), kb, {date: DATE});
  assert.ok(!back.items.some(i => i.id === 'ruecken-radikulaer'));
});

test('R8 Impingement: validUntil 2026-11-20 bleibt, ab 21.11.2026 automatisch ausgeblendet', () => {
  assert.equal(source('dvse-033-056').validUntil, '2026-11-20');
  const shoulder = mk({region: 'Schulter', zone: 'schulter-aussen-rechts', c: {since: 'monate', onset: 'allmaehlich', triggers: ['belastung'], activities: [{activity: 'ueberkopf', status: 'schwerer'}]}});
  // Vor dem Ablauf nur prüfbar, solange das echte Tagesdatum nicht später liegt (usableSource prüft auch gegen heute).
  if (new Date().toISOString().slice(0, 10) <= '2026-11-20') assert.ok(D.hypotheses(shoulder, kb, {date: '2026-11-20'}).items.some(i => i.id === 'schulter-impingement'));
  const later = D.hypotheses(shoulder, kb, {date: '2026-11-21'});
  assert.ok(!later.items.some(i => i.id === 'schulter-impingement'));
  assert.equal(later.notShown.find(n => n.id === 'schulter-impingement').reason, 'Quelle abgelaufen');
  assert.equal(D.usableSource(source('dvse-033-056'), '2026-11-21'), false);
});

test('R8 Nebenbefund: Armzonen werten Ober- und Unterarm als Armausstrahlung, ohne Verlust bei Hand/Ellenbogen; Nacken-Einträge gesperrt', () => {
  for (const z of ['oberarm-aussen', 'unterarm-vorne', 'ellenbogen-innen', 'hand-vorne', 'handgelenk-innen', 'finger', 'daumen']) assert.ok(ARM_ZONES.includes(z), z);
  const neck = r => mk({region: 'Nacken', zone: 'nacken', radiatesTo: [r], c: {since: 'wochen', onset: 'allmaehlich', triggers: ['bewegung'], observations: ['kribbeln'], backSigns: ['keine']}});
  // DEGAM gesperrt (Platzhalter): alles ausgeblendet, ehrlich benannt.
  const locked = D.hypotheses(neck('oberarm-aussen-rechts'), kb, {date: DATE});
  assert.deepEqual(locked.items, []);
  assert.equal(locked.status, 'quelle_gesperrt');
  assert.ok(locked.notShown.length && locked.notShown.every(n => n.reason === 'Nutzungsrecht der Quelle ungeklärt'));
  // Zonenlogik der Armausstrahlung an einem synthetischen Testeintrag (nur Test).
  const test1 = {id: 'test-nacken-arm', label: 'Testeintrag Nacken mit Arm', region: 'Nacken', role: 'abklaeren', requiresAny: ['arm'],
    criteria: [{id: 'arm', kind: 'for', text: 'Test: Ausstrahlung in den Arm', test: {field: 'radiation', zoneIn: ARM_ZONES}}], sources: [{sourceId: 'test-quelle'}]};
  const synthetic = {...kb, sources: [...kb.sources, {id: 'test-quelle', title: 'Testquelle', verified: true}], entries: [...kb.entries.filter(e => !e.blocked), test1]};
  for (const r of ['oberarm-aussen-rechts', 'unterarm-vorne-rechts', 'hand-vorne-rechts']) {
    const item = D.hypotheses(neck(r), synthetic, {date: DATE}).items.find(i => i.id === 'test-nacken-arm');
    assert.ok(item?.for.some(f => /Arm/.test(f.criterion)), r);
  }
});

test('R8 M8-16: NICE-gestützte Einträge nur als Platzhalter ohne Kriterientexte; Kreuzschmerz nur aus 187-059; weiter „Nutzungsrecht ungeklärt“', () => {
  for (const id of ['knie-atypisch', 'huefte-arthrose', 'huefte-atypisch']) {
    const e = entry(id);
    assert.equal(e.blocked, 'NICE 18.2/18.3, Zustimmung ausstehend', id);
    assert.deepEqual([e.criteria, e.clarify, e.missingFields], [[], [], []], id);
    assert.equal(e.scope, undefined, id);
  }
  for (const id of ['nacken-nicht-spezifisch', 'nacken-radikulaer']) {
    const e = entry(id);
    assert.match(e.blocked, /DEGAM 053-007/, id);
    assert.deepEqual([e.criteria, e.clarify, e.missingFields, e.scope], [[], [], [], undefined], id);
  }
  // Keine NICE-Paraphrase in Einträgen (Quellenmetadaten mit Nutzungsvermerk dürfen bleiben).
  assert.doesNotMatch(JSON.stringify(kb.entries.map(({blocked, ...rest}) => rest)), /NICE|atypical|45 Jahre|laut NICE|NICE-Bedingung/);
  assert.deepEqual(entry('ruecken-nicht-spezifisch').sources.map(s => s.sourceId), ['dgou-187-059']);
  const hip = D.hypotheses(mk({region: 'Hüfte', zone: 'huefte-aussen-rechts', c: {since: 'monate', triggers: ['belastung'], activities: [{activity: 'gehen', status: 'schwerer'}]}}), kb, {date: DATE});
  assert.equal(hip.status, 'quelle_gesperrt');
  for (const id of ['huefte-arthrose', 'huefte-atypisch']) assert.equal(hip.notShown.find(n => n.id === id).reason, 'Nutzungsrecht der Quelle ungeklärt');
  // Auch ohne Nutzungsvermerk an der Quelle bleibt ein Platzhalter gesperrt.
  const cleared = {...kb, sources: kb.sources.map(x => (x.id.startsWith('nice-') ? (({usage, usageNote, ...rest}) => rest)(x) : x))};
  assert.equal(D.hypotheses(mk({region: 'Hüfte', zone: 'huefte-aussen-rechts', c: {since: 'monate', triggers: ['belastung'], activities: [{activity: 'gehen', status: 'schwerer'}]}}), cleared, {date: DATE}).notShown.find(n => n.id === 'huefte-arthrose').reason, 'Nutzungsrecht der Quelle ungeklärt');
});

test('R8 M8-15: Knie-Arthrose nicht nach frischer Verletzung; Ruhe-/Nachtschmerz als Kontext; „anziehen“ nicht tragend', () => {
  assert.ok(!entry('knie-arthrose').requiresAny.includes('anziehen'));
  assert.equal(crit('knie-arthrose', 'ruhe-nacht').kind, 'kontext');
  assert.match(crit('knie-arthrose', 'ruhe-nacht').text, /andere Ursachen abzugrenzen/);
  const injured = c => mk({accident: 'anderer', c: {since: 'tage', onset: 'ploetzlich', triggers: ['belastung'], observations: ['schwellung'], ...c}});
  const withLoc = when => { const i = injured(); i.concern.locations[0].details = {'concern.injuryWhen': when}; return i; };
  for (const when of ['heute_gestern', 'tage', 'wochen']) {
    const h = D.hypotheses(withLoc(when), kb, {date: DATE});
    assert.ok(!h.items.some(i => i.id === 'knie-arthrose'), when);
    assert.equal(h.notShown.find(n => n.id === 'knie-arthrose').reason, D.FRESH_INJURY_REASON);
    assert.ok(h.items.some(i => i.id === 'knie-abklaeren'), `${when}: Abklärung bleibt`);
  }
  // Ältere Verletzung bzw. unklare Zuordnung: weiter als mögliche Erklärung (mit Unfall als Kontext).
  assert.ok(D.hypotheses(withLoc('laenger'), kb, {date: DATE}).items.some(i => i.id === 'knie-arthrose'));
  const unclear = withLoc('tage');
  unclear.identity.accident = 'unklar';
  assert.ok(D.hypotheses(unclear, kb, {date: DATE}).items.some(i => i.id === 'knie-arthrose'));
  // Ruhe-/Nachtschmerz allein trägt nicht mehr.
  const night = D.hypotheses(mk({c: {since: 'monate', onset: 'allmaehlich', triggers: ['ruhe', 'nachts'], course: 'gleich'}}), kb, {date: DATE});
  assert.ok(!night.items.some(i => i.id === 'knie-arthrose'));
});
