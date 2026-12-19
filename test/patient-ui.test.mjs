// Reine Modellfunktionen der Patientenseite (public-patient/model.mjs): Statuswörter, Fortschritt, Entwurf ohne
// Nutzdaten in URLs, Fehlertexte, Validierung, Wunschformat. Keine DOM-, Netz- oder Modellaufrufe.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../public-patient/model.mjs';
import {PORTAL_FIELDS, KIND_FIELDS} from '../src/portal.mjs';

test('Statuswörter laut Spezifikation c.10, immer mit Antwort auf „Muss ich noch etwas tun?“', () => {
  const cases = {entwurf: 'Entwurf (nur auf diesem Gerät)', eingereicht: 'in Prüfung', in_pruefung: 'in Prüfung', zugeordnet: 'in Prüfung', rueckfrage: 'Rückfrage der Praxis',
    eskaliert: 'bei der Praxis – ersetzt keinen Anruf', termin_angefragt: 'angefragt', gebucht: 'verbindlich gebucht', erledigt: 'erledigt', abgebrochen: 'zurückgezogen'};
  for (const [status, word] of Object.entries(cases)) {
    const st = M.intakeStatus({status});
    assert.equal(st.word, word, status);
    assert.match(st.todo, /^(Ja:|Nein)/, status);
    assert.ok(st.next.length > 10);
  }
  assert.equal(M.intakeStatus({status: 'eingereicht', kind: 'veraendert'}).word, 'in Prüfung durch den Arzt');
  assert.equal(M.intakeStatus({status: 'gebucht'}, {bring: ['Versichertenkarte']}).todo, 'Ja: Bitte mitbringen: Versichertenkarte.');
  // R12 Prüfschleife 1 (RP1-3): nach einem Warnzeichen nie „wenn es schlimmer wird“, sondern „heute noch ansehen lassen“.
  assert.match(M.intakeStatus({status: 'eskaliert'}).todo, /heute noch ärztlich ansehen – 116 117, bei Lebensgefahr 112/);
  assert.doesNotMatch(M.intakeStatus({status: 'eskaliert'}).todo, /schlimmer/);
  assert.equal(M.appointmentStatus({status: 'cancelled'}).word, 'abgesagt');
  assert.equal(M.appointmentStatus({status: 'booked'}).word, 'verbindlich gebucht');
  assert.equal(M.patientWord('wird vorrangig geprüft'), 'bei der Praxis – ersetzt keinen Anruf');
});

test('keine Entwarnung und keine Diagnose in festen Texten', () => {
  const texts = [M.ESCALATION_TEXT, ...Object.values(M.FIELD_ERRORS), ...Object.values(M.PATH_TEXT).flatMap(Object.values), ...Object.values(M.WHY),
    ...['entwurf', 'eingereicht', 'rueckfrage', 'eskaliert', 'termin_angefragt', 'gebucht'].flatMap(status => Object.values(M.intakeStatus({status})))];
  for (const text of texts) assert.deepEqual(M.forbiddenIn(text), [], text);
  assert.deepEqual(M.forbiddenIn('Das ist nicht dringend.'), ['nicht dringend']);
  assert.match(M.ESCALATION_TEXT, /112/);
  assert.match(M.ESCALATION_TEXT, /116 117/);
});

test('Fortschritt: Schritt x von y, Fragen-Schritt entfällt ohne Fragen', () => {
  const steps = M.stepsFor('beschwerden');
  // Runde 6 (B14): Warnzeichen als eigene kurze Seite vor der Körperkarte.
  assert.deepEqual(steps, ['warnzeichen', 'beschwerden', 'person', 'fragen', 'unterlagen', 'pruefen']);
  const p = M.progress(steps, 'person');
  assert.equal(p.text, 'Schritt 3 von 6: Zu Ihrer Person');
  assert.equal(p.list, '1 Warnzeichen · 2 Beschwerden · 3 Person · 4 Fragen · 5 Unterlagen · 6 Prüfen');
  assert.equal(M.progress(M.stepsFor('beschwerden', {hasQuestions: false}), 'pruefen').text, 'Schritt 5 von 5: Bitte prüfen');
  assert.equal(M.needsStartQuestion('beschwerden'), true);
  assert.equal(M.needsStartQuestion('beschwerden', {loggedIn: true}), false);
  assert.deepEqual(M.stepsFor('frage'), ['person', 'frage', 'pruefen']);
  assert.deepEqual(M.TILES.map(t => t.tile), ['termin', 'vorbereiten', 'unterlagen', 'rueckfrage', 'nach_behandlung']);
});

test('Felder je Schritt passen zum Vertrag (KIND_FIELDS) und Seite nur bei paariger Stelle', () => {
  for (const kind of ['beschwerden', 'unterlagen', 'frage', 'veraendert']) {
    const core = KIND_FIELDS[kind].core;
    for (const step of M.stepsFor(kind)) for (const field of M.fieldsOfStep(step, kind, {}, {core})) assert.ok(PORTAL_FIELDS[field], `${kind}/${step}: ${field}`);
  }
  assert.ok(!M.fieldsOfStep('beschwerden', 'beschwerden', {'concern.region': 'Rücken'}, {core: KIND_FIELDS.beschwerden.core}).includes('concern.side'));
  assert.ok(M.fieldsOfStep('beschwerden', 'beschwerden', {'concern.region': 'Knie'}, {core: KIND_FIELDS.beschwerden.core}).includes('concern.side'));
  assert.ok(!M.fieldsOfStep('person', 'unterlagen', {}, {core: KIND_FIELDS.unterlagen.core}).includes('identity.insurance'));
  assert.ok(M.fieldsOfStep('person', 'beschwerden', {'identity.contact.preference': 'rueckruf'}, {core: KIND_FIELDS.beschwerden.core}).includes('identity.contact.phone'));
  // Rückfallwerte entsprechen den Optionswerten des Servers.
  for (const [field, def] of Object.entries(M.FALLBACK_FIELDS)) {
    if (!def.options || field === 'identity.contact.preference') continue;
    assert.deepEqual(def.options.map(o => o.value), PORTAL_FIELDS[field].options.map(o => o.value), field);
  }
});

test('Validierung beim Weiter: Geburtsdatum, Rufnummer, „weiß ich nicht“ zählt als Antwort', () => {
  const required = ['identity.name', 'identity.birthDate', 'identity.contact.preference'];
  const fields = [...required, 'identity.contact.phone'];
  let errors = M.validateFields(fields, {unknown: []}, {required});
  assert.deepEqual(errors.map(e => e.field), ['identity.name', 'identity.birthDate', 'identity.contact.preference']);
  assert.match(errors[1].text, /Ohne Geburtsdatum können wir Sie nicht sicher zuordnen/);
  errors = M.validateFields(fields, {unknown: [], 'identity.name': 'A B', birthDay: '31', birthMonth: '02', birthYear: '1990', 'identity.contact.preference': 'rueckruf', 'identity.contact.phone': 'abc'}, {required});
  assert.deepEqual(errors.map(e => e.field), ['identity.birthDate', 'identity.contact.phone']);
  assert.deepEqual(M.parseBirth('14', '3', '1987'), {iso: '1987-03-14'});
  assert.equal(M.parseBirth('1', '1', '2030', {today: '2026-11-12'}).error, 'zukunft');
  assert.deepEqual(M.validateFields(['concern.since'], {unknown: ['concern.since']}, {required: ['concern.since']}), []);
});

test('Patch: flache Vertragsfelder, „weiß ich nicht“ als unbekannt, unveränderte Felder entfallen', () => {
  const values = {unknown: ['concern.since'], 'concern.region': 'Knie', 'concern.side': 'rechts', 'concern.urgentSigns': ['keine'], 'concern.text': '  Knie  ', birthDay: '14', birthMonth: '03', birthYear: '1987'};
  const patch = M.patchOf(['concern.region', 'concern.side', 'concern.since', 'concern.urgentSigns', 'concern.text', 'identity.birthDate'], values, {server: {'concern.region': 'Knie'}});
  assert.deepEqual(patch, {'concern.side': 'rechts', 'concern.since': 'unbekannt', 'concern.urgentSigns': ['keine'], 'concern.text': 'Knie', 'identity.birthDate': '1987-03-14'});
  assert.deepEqual(M.toggleUrgent(['keine'], 'fieber', true), ['fieber']);
  assert.deepEqual(M.toggleUrgent(['fieber'], 'keine', true), ['keine']);
  assert.equal(M.isUrgentValue(['keine']), false);
  assert.equal(M.isUrgentValue(['fieber']), true);
  const back = M.valuesFromIntake({identity: {name: 'X', birthDate: '1987-03-14', contact: {preference: 'portal'}}, concern: {region: 'Knie', unknown: ['concern.since']}});
  assert.equal(back.birthDay, '14');
  assert.equal(back['identity.contact.preference'], 'portal');
});

test('Entwurf: nur sessionStorage-Schlüssel, keine Nutzdaten in Routen', () => {
  const mem = new Map();
  const storage = {getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k), clear: () => mem.clear()};
  const store = M.draftStore(storage);
  store.save({kind: 'beschwerden', step: 'person', values: {'identity.name': 'Erika Muster', unknown: []}, intakeId: 'intake-1', secret: 'nicht speichern'});
  store.setToken('tok_abcdefghijklmnopqrstuvwxyz');
  assert.deepEqual([...mem.keys()].sort(), ['gzj-pt-draft', 'gzj-pt-token']);
  const draft = store.load();
  assert.equal(draft.values['identity.name'], 'Erika Muster');
  assert.equal(draft.secret, undefined);
  store.clear();
  assert.equal(mem.size, 0);
  assert.equal(M.parseDraft('{kaputt'), null);
  // Speicher wirft (privates Fenster): kein Absturz.
  const broken = M.draftStore({getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); }, removeItem() { throw new Error('x'); }});
  assert.equal(broken.load(), null);
  assert.equal(broken.token(), null);
  // Routen: nur feste Wörter.
  for (const route of [{view: 'home'}, {view: 'area'}, {view: 'step', step: 'person'}, {view: 'step', step: 'pruefen'}, {view: 'begin', tile: 'termin'}, {view: 'offers'}, {view: 'status'}, {view: 'escalation'}]) {
    const hash = M.hashOf(route);
    assert.ok(M.isSafeRoute(hash), hash);
    assert.doesNotMatch(hash, /syn-|intake-|tok|@|\d{4}-\d{2}/);
  }
  assert.equal(M.isSafeRoute('#/anliegen/schritt/person?name=Erika'), false);
  assert.deepEqual(M.routeOf('#/bereich/syn-020'), {view: 'home'});
  assert.deepEqual(M.routeOf('#/anliegen/uebersicht'), {view: 'step', step: 'pruefen'});
});

test('Fehlertexte nennen Problem, Erhaltenes und nächsten Schritt', () => {
  assert.match(M.errorText({code: 'NETWORK'}, 'submit'), /^Ihr Anliegen wurde noch nicht gesendet\. Ihre Angaben sind noch da\./);
  assert.match(M.errorText({code: 'RESOURCE_CONFLICT'}), /gerade vergeben.*gespeichert.*anderen/);
  assert.equal(M.errorText({code: 'NOT_OWNER', status: 403}), M.errorText({code: 'NOT_FOUND', status: 404}));
  assert.match(M.errorText({status: 401}), /melden Sie sich bitte an.*Eingaben.*bleiben erhalten/);
  assert.match(M.errorText({code: 'UPLOAD_TOO_LARGE', status: 413}), /größer als 2 MB/);
  assert.match(M.errorText({code: 'UPLOAD_TYPE', status: 415}), /PDF oder ein Foto/);
  assert.match(M.errorText({code: 'IRGENDWAS', status: 500}), /Ihre Angaben sind noch da/);
});

test('Uploads, Angebote und Wunschformat', () => {
  assert.equal(M.uploadProblem({type: 'application/pdf', size: 1000}, 0), null);
  assert.match(M.uploadProblem({type: 'application/msword', size: 1000}, 0), /Dateiart/);
  assert.match(M.uploadProblem({type: 'image/png', size: 3 * 1024 * 1024}, 0), /2 MB/);
  assert.match(M.uploadProblem({type: 'image/png', size: 10}, 5), /5 Dateien/);
  assert.equal(M.sizeText(1536), '2 KB');
  assert.equal(M.slotText({date: '2026-11-17', start: '08:00', typeId: 'initial', durationMinutes: 45}), 'Di 17.11., 08:00 Uhr · Erster Termin bei uns · etwa 45 Minuten');
  const offers = [{date: '2026-11-17', start: '08:00'}, {date: '2026-11-18', start: '14:00'}, {date: '2026-11-19', start: '09:00'}];
  assert.deepEqual(M.filterOffers(offers, {weekdays: ['di', 'do'], daytime: 'vormittags'}).map(o => o.date), ['2026-11-17', '2026-11-19']);
  assert.deepEqual(M.preferenceOf({weekdays: ['di', 'do'], daytime: 'nachmittags', earliest: '2026-11-20'}), {weekdays: [2, 4], daytime: 'nachmittags', earliest: '2026-11-20'});
  assert.deepEqual(M.preferenceOf({daytime: 'egal'}), {});
  assert.equal(M.typeWord('Befundgespräch'), 'Besprechung von Untersuchungsergebnissen');
  assert.equal(M.plainWords('Thromboseprophylaxe laut Entlassbrief'), 'Mittel gegen Blutgerinnsel laut Entlassbrief der Klinik');
});

test('Wege: Hinweise ohne Preise und Erstattungszusage, Zustimmung nur PKV/Selbstzahler', () => {
  for (const code of ['gkv', 'pkv', 'selbstzahler', 'unklar', 'unfall']) {
    const text = Object.values(M.PATH_TEXT[code]).join(' ');
    assert.doesNotMatch(text, /€|\d+,\d\d/);
    if (/erstatt/i.test(text)) assert.match(text, /nicht zusagen|nicht zugesagt/);
  }
  assert.equal(M.needsConsent({code: 'pkv'}), true);
  assert.equal(M.needsConsent({code: 'gkv'}), false);
  assert.equal(M.localPathCode('GKV', 'ja'), 'unfall');
  assert.equal(M.mayOffer({path: {directBooking: true}, kind: 'beschwerden'}), true);
  assert.equal(M.mayOffer({path: {directBooking: true}, escalated: true, kind: 'beschwerden'}), false);
  assert.equal(M.mayOffer({path: {directBooking: true}, urgentUnknown: true, kind: 'beschwerden'}), false);
  assert.match(M.afterText({path: {code: 'unklar'}}), /gesondert/);
});

test('KI-Reviews: Rufnummer bei Dringlichkeit, neue Felder, Termin-Statuswörter, Antworten der Praxis', () => {
  // Rufnummer ist bei Eskalation Pflicht, auch beim Kontaktweg „Nur über diese Seite“.
  assert.deepEqual(M.escalationFields(), ['identity.name', 'identity.birthDate', 'identity.contact.preference', 'identity.contact.phone']);
  assert.deepEqual(M.escalationFields({loggedIn: true}), ['identity.contact.preference', 'identity.contact.phone']);
  const urgentErrors = M.validateFields(['identity.contact.phone'], {unknown: [], 'identity.contact.preference': 'portal'}, {required: ['identity.contact.phone'], phoneRequired: true});
  assert.equal(urgentErrors.length, 1);
  assert.match(urgentErrors[0].text, /Ohne Rufnummer können wir Sie nicht erreichen/);
  assert.deepEqual(M.validateFields(['identity.contact.phone'], {unknown: [], 'identity.contact.preference': 'portal'}), []);
  assert.deepEqual(M.validateFields(['identity.contact.phone'], {unknown: [], 'identity.contact.phone': '0000 000000'}, {phoneRequired: true}), []);
  // Neue Felder: Rückfall entspricht dem Server, Werte gelangen in Patch und zurück.
  for (const field of ['identity.accidentEmployer', 'concern.backSigns', 'identity.accidentDate', 'identity.accidentPlace']) assert.ok(PORTAL_FIELDS[field] && M.FALLBACK_FIELDS[field], field);
  // Runde 8, Review M8-7: zusätzlich kind_belastet_nicht (Kinderliste).
  assert.equal(M.FALLBACK_FIELDS['concern.urgentSigns'].options.length, 15);
  const values = {unknown: ['identity.accidentEmployer'], 'concern.backSigns': ['keine']};
  assert.deepEqual(M.patchOf(['identity.accidentEmployer', 'concern.backSigns'], values), {'identity.accidentEmployer': 'unbekannt', 'concern.backSigns': ['keine']});
  const back = M.valuesFromIntake({identity: {accidentEmployer: 'Erfundene Firma'}, concern: {backSigns: ['nachtschmerz']}});
  assert.equal(back['identity.accidentEmployer'], 'Erfundene Firma');
  assert.deepEqual(back['concern.backSigns'], ['nachtschmerz']);
  // Termine: nur künftige gebuchte Termine sind „nächster Termin“ und vorbereitbar.
  assert.equal(M.appointmentStatus({status: 'aftercare'}).word, 'stattgefunden, in Nachsorge');
  assert.equal(M.appointmentStatus({status: 'arrived'}).word, 'heute in der Praxis');
  assert.equal(M.isUpcomingBooked({status: 'booked', date: '2026-11-20'}, '2026-11-12'), true);
  assert.equal(M.isUpcomingBooked({status: 'booked', date: '2026-11-01'}, '2026-11-12'), false);
  assert.equal(M.isUpcomingBooked({status: 'aftercare', date: '2026-11-20'}, '2026-11-12'), false);
  // Status: Antwort, Abschluss, ärztliche Übergabe, neutrale Flag-Sätze ohne Entwarnung.
  assert.equal(M.replyTitle({text: 'x', at: '2026-11-12T09:00:00Z'}), 'Antwort der Praxis vom 12.11.2026');
  assert.equal(M.closedText({status: 'erledigt', closedAt: '2026-11-13T10:00:00Z'}), 'erledigt am 13.11.2026');
  assert.equal(M.closedText({status: 'eingereicht'}), null);
  assert.equal(M.handoverText({review: {doctor: {handover: {timeframeLabel: 'diese Woche'}}}}), 'Der Arzt hat Ihr Anliegen gesehen; das Team vergibt den Termin (Zeitfenster: diese Woche).');
  const notes = M.flagNotes({flags: [{code: 'zeitnah'}, {code: 'arztpruefung'}], afterSubmit: 'Servertext'});
  assert.deepEqual(notes.map(n => n.code), ['zeitnah', 'arztpruefung']);
  assert.equal(notes[0].text, 'Servertext');
  for (const text of [...notes.map(n => n.text), M.OWN_CONCERN_TEXT, M.ESCALATION_PHONE_NOTE, M.VERAENDERT_TODO]) assert.deepEqual(M.forbiddenIn(text), [], text);
  assert.equal(M.mayOffer({path: {directBooking: true}, kind: 'beschwerden', flags: [{code: 'zeitnah'}]}), false);
  assert.ok(M.NO_DIRECT_CODES.includes('FRISCHE_VERLETZUNG'));
  assert.match(M.intakeStatus({status: 'eingereicht', kind: 'veraendert'}).todo, /116 117.*112/);
});

// ---------------------------------------------------------------- UX-Runde 5 (docs/UX-ROUND-5.md Teil B) und Körperkarte
import * as BM from '../src/bodymap.mjs';
import {patientReview, applyPatch} from '../src/portal.mjs';

test('Darstellungsreihenfolge: Warnzeichen zuerst, Permutation der Schrittfelder', () => {
  // Beschwerden: Warnzeichen stehen auf der eigenen Seite davor; die Körperkarte steht oben.
  assert.deepEqual(M.fieldsOfStep('warnzeichen', 'beschwerden', {}, {core: KIND_FIELDS.beschwerden.core}), ['concern.urgentSigns']);
  assert.equal(M.PRESENT_ORDER.beschwerden[0], 'concern.locations');
  for (const [step, kind, first] of [['beschwerden', 'beschwerden', 'concern.locations'], ['veraenderung', 'veraendert', 'concern.urgentSigns']]) {
    const fields = M.fieldsOfStep(step, kind, {}, {core: KIND_FIELDS[kind].core});
    const shown = M.presentOrder(step, fields);
    assert.deepEqual([...shown].sort(), [...fields].sort(), step);
    assert.equal(shown[0], first, step);
  }
  assert.ok(M.fieldsOfStep('beschwerden', 'beschwerden', {}, {core: KIND_FIELDS.beschwerden.core}).includes('concern.locations'));
  // Mit markierten Stellen werden Körperstelle und Seite nicht noch einmal gefragt.
  const marked = M.fieldsOfStep('beschwerden', 'beschwerden', {'concern.locations': [{id: 's1', zoneId: 'knie-aussen-rechts'}]}, {core: KIND_FIELDS.beschwerden.core});
  assert.ok(!marked.includes('concern.region') && !marked.includes('concern.side'));
});

test('Warnzeichen-Gruppen decken jede Option genau einmal ab; unbekannte Codes unter „Weitere“', () => {
  const options = PORTAL_FIELDS['concern.urgentSigns'].options;
  const grouped = M.urgentGroups(options).flatMap(g => g.options.map(o => o.value));
  assert.deepEqual([...grouped].sort(), options.filter(o => o.value !== 'keine').map(o => o.value).sort());
  assert.equal(new Set(grouped).size, grouped.length);
  const extra = M.urgentGroups([...options, {value: 'neu_x', label: 'Neues Zeichen'}]);
  assert.equal(extra.at(-1).key, 'weitere');
  assert.deepEqual(extra.at(-1).options.map(o => o.value), ['neu_x']);
});

test('stabiler Fortschritt: Gesamtzahl nimmt nie zu und höchstens einmal ab', () => {
  const steps = M.stepsFor('beschwerden');
  assert.equal(M.stableSteps(steps, {questionsKnown: false}).length, 6);
  assert.equal(M.stableSteps(steps, {questionsKnown: true, questionsShown: 3}).length, 6);
  assert.equal(M.stableSteps(steps, {questionsKnown: true, questionsShown: 0}).length, 5);
  assert.equal(M.stableSteps(steps, {dropped: true, questionsShown: 3}).length, 5);
});

test('Überschrift des Abschlusses folgt dem Statuswort, ohne Entwarnung', () => {
  const cases = [[{status: 'gebucht'}, {}, 'Ihr Termin ist verbindlich gebucht'], [{status: 'termin_angefragt'}, {}, 'Ihr Terminwunsch ist bei der Praxis'],
    [{status: 'eskaliert'}, {prepare: true}, 'Ihre Meldung ist bei der Praxis – das ersetzt keinen Anruf'], [{status: 'rueckfrage'}, {}, 'Die Praxis hat eine Rückfrage'],
    [{status: 'eingereicht'}, {prepare: true}, 'Ihre Angaben zum Termin sind gesendet'], [{status: 'eingereicht', kind: 'termin_aendern'}, {}, 'Ihr Wunsch ist bei der Praxis']];
  for (const [intake, opts, text] of cases) {
    assert.equal(M.statusHeadline(intake, opts), text);
    assert.deepEqual(M.forbiddenIn(text), []);
  }
  assert.ok(!/kein Termin vergeben/.test(M.afterText({prepare: true})));
  assert.match(M.afterText({prepare: true}), /Ihr Termin bleibt wie gebucht/);
});

test('Folgefragen seitenweise: höchstens 4 je Seite, Reihenfolge des Servers, keine Lücke', () => {
  const qs = ['a', 'b', 'concern.activities', 'c', 'd', 'e', 'f', 'g'].map(field => ({field, type: 'enum', options: []}));
  const pages = M.pagesOf(qs);
  assert.ok(pages.every(p => p.length >= 1 && p.length <= 4));
  assert.deepEqual(pages.flat().map(q => q.field), qs.map(q => q.field));
  assert.deepEqual(pages.find(p => p.some(q => q.field === 'concern.activities')).map(q => q.field), ['concern.activities']);
  assert.deepEqual(M.pageOf(qs, 0).map(q => q.field), ['a', 'b']);
  assert.deepEqual(M.pageOf(qs, 9), []);
  // Lange Mehrfachauswahlen zählen doppelt.
  const long = {field: 'x', type: 'multi', options: Array.from({length: 7}, (_, i) => ({value: String(i)}))};
  assert.ok(M.pagesOf([long, long, long].map((q, i) => ({...q, field: `x${i}`}))).every(p => p.length <= 2));
});

test('Routen für Absage und Frage ohne IDs und Token', () => {
  for (const view of ['aendern', 'frage']) {
    const hash = M.hashOf({view});
    assert.ok(M.isSafeRoute(hash), hash);
    assert.equal(M.routeOf(hash).view, view);
    assert.ok(!/[0-9a-f]{8}|appt|token|intake/i.test(hash), hash);
  }
});

test('Patientenwortlaut: kein „Kontaktweg“, kein „Browserfenster“', () => {
  const texts = [...Object.values(M.PATIENT_SHORT), ...Object.values(M.FALLBACK_FIELDS).map(d => d.short), M.REVIEW_NOTE, M.CHANGE_TEXT.keep, M.CHANGE_TEXT.short(24),
    ...Object.values(M.STATE_LABELS), ...M.URGENT_GROUPS.map(g => g.title), ...M.REVIEW_BLOCKS.map(b => b.title)];
  for (const text of texts) {
    assert.ok(!/Kontaktweg|Browserfenster/.test(text), text);
    assert.deepEqual(M.forbiddenIn(text), [], text);
  }
  assert.equal(M.patientShort('identity.contact.preference', PORTAL_FIELDS), 'So erreichen wir Sie');
  assert.ok(!/Gebühr|€|Euro/.test(M.CHANGE_TEXT.short(24)));
});

test('Körperkarte: nur Vertragsschlüssel gehen an den Server, Zeichnung höchstens 64 Punkte im Rahmen', () => {
  const server = [{id: 's1', zoneId: 'knie-aussen-rechts', main: true, radiatesTo: ['wade-rechts'], confirmed: true, derivedZoneId: 'x', touchedZones: ['x'], mismatch: false,
    drawn: {view: 'vorne', points: [[1, 2]]}}];
  const clean = M.cleanLocations(server);
  assert.deepEqual(Object.keys(clean[0]).sort(), ['confirmed', 'drawn', 'id', 'main', 'radiatesTo', 'radiation', 'zoneId']);
  assert.equal(clean[0].radiation, 'ja');
  assert.ok(Object.keys(clean[0]).every(k => M.LOCATION_KEYS.includes(k)));
  assert.equal(M.nextLocationId(clean), 's2');
  const many = Array.from({length: 500}, (_, i) => [i / 5, 300 - i]);
  const pts = M.simplifyPoints(many);
  assert.ok(pts.length <= 64);
  assert.ok(pts.every(([x, y]) => x >= 0 && x <= 100 && y >= 0 && y <= 220));
  assert.deepEqual(BM.validateLocations([{...clean[0], drawn: {view: 'vorne', points: pts}}]).errors, []);
  assert.equal(M.needsMain([{id: 's1'}, {id: 's2'}]), true);
  assert.equal(M.needsMain([{id: 's1'}, {id: 's2', main: true}]), false);
  // Rechts/links: In der Vorderansicht liegt die rechte Körperseite links im Bild.
  assert.equal(BM.RIGHT_SIDE_ON.vorne, 'links');
  assert.ok(BM.zoneById('knie-aussen-rechts').shape.cx < 50);
  assert.ok(BM.zoneById('kniekehle-rechts').shape.cx > 50);
});

test('Patch: Antwortzustände, Stellen und Alltag im Vertragsformat; der Server nimmt sie an', () => {
  const values = {unknown: [], states: {'concern.since': 'schwer_zu_beschreiben', 'concern.triggers': 'wechselnd'},
    'concern.locations': [{id: 's1', zoneId: 'knie-aussen-rechts', main: false, radiatesTo: [], confirmed: true, derivedZoneId: 'knie-aussen-rechts'}],
    'concern.activities': [{activity: 'gehen', status: 'schwerer'}], 'concern.since': 'wochen'};
  const patch = M.patchOf(['concern.since', 'concern.triggers', 'concern.locations', 'concern.activities'], values);
  assert.equal(patch['concern.since'], 'schwer_zu_beschreiben');
  assert.equal(patch['concern.triggers'], 'wechselnd');
  assert.ok(!('derivedZoneId' in patch['concern.locations'][0]));
  assert.ok(M.hasAnswer(values, 'concern.triggers'));
  const intake = {kind: 'beschwerden', identity: {contact: {}}, concern: {}, flags: [], questions: {askedFields: []}};
  const result = applyPatch(intake, patch);
  assert.deepEqual(result.errors, []);
  assert.equal(result.intake.concern.region, 'Knie');
  // Zurückgelesen: Zustände und Stellen kommen wieder in die Werte der Seite.
  const back = M.valuesFromIntake(result.intake);
  assert.equal(back.states['concern.since'], 'schwer_zu_beschreiben');
  assert.equal(back['concern.locations'][0].zoneId, 'knie-aussen-rechts');
  // Hauptbeschwerde fehlt bei mehreren Stellen: Fehler beim Weiter.
  const two = {...values, 'concern.locations': [{id: 's1', zoneId: 'knie-aussen-rechts'}, {id: 's2', zoneId: 'kniekehle-rechts'}]};
  assert.equal(M.validateFields(['concern.locations'], two)[0]?.field, 'concern.locations');
});

test('„Bitte prüfen“: Blöcke aus patientReview, Unsicherheiten bleiben, Rückfall gleiche Form, kein Befundvokabular', () => {
  const {intake} = applyPatch({kind: 'beschwerden', identity: {contact: {}}, concern: {}, flags: [], questions: {askedFields: ['concern.goal']}},
    {'concern.locations': [{id: 's1', zoneId: 'knie-aussen-rechts'}], 'concern.since': 'schwer_zu_beschreiben', 'concern.goal': 'Treppen steigen', 'identity.name': 'Erfundene Person'});
  const review = patientReview(intake);
  const blocks = M.reviewBlocks(review.items);
  assert.deepEqual(blocks.map(b => b.key).filter(k => k !== 'weiteres'), ['stellen', 'ziel', 'person']);
  assert.ok(blocks[0].items.some(i => i.field === 'concern.since' && i.state === 'schwer_zu_beschreiben'));
  assert.match(review.note, /keine ärztliche Bewertung/);
  const local = M.localReview({unknown: ['concern.onset'], states: {'concern.since': 'schwer_zu_beschreiben'}, 'concern.goal': 'Treppen'}, {fields: PORTAL_FIELDS, shown: ['concern.since', 'concern.onset', 'concern.goal']});
  assert.deepEqual(local.items.map(i => [i.field, i.state]), [['concern.since', 'schwer_zu_beschreiben'], ['concern.onset', 'unbekannt'], ['concern.goal', 'beantwortet']]);
  assert.match(local.note, /keine ärztliche Bewertung/);
  for (const text of [...M.REVIEW_BLOCKS.map(b => b.title), M.REVIEW_NOTE]) assert.ok(!/Befund|Diagnose|Verdacht/i.test(text), text);
});

// ---------------------------------------------------------------- Patientenreview R5P (geringe Gesundheitskompetenz)
import {structureText, flagsOf} from '../src/portal.mjs';
import {readFileSync} from 'node:fs';

test('R5P-2: „schwer zu beschreiben“ oder „Weiß ich nicht“ an der Körperkarte – kein Pflichtfehler für Körperstelle und Seite (wie der Server)', () => {
  const required = ['concern.region', 'concern.side', 'concern.since'];
  const fields = ['concern.locations', ...required];
  for (const values of [{unknown: [], states: {'concern.locations': 'schwer_zu_beschreiben'}, 'concern.since': 'wochen'}, {unknown: ['concern.locations'], 'concern.since': 'wochen'}]) {
    assert.equal(M.locationsOpen(values), true);
    assert.deepEqual(M.validateFields(fields, values, {required}), []);
    const patch = M.patchOf(fields, values);
    const {intake, errors} = applyPatch({kind: 'beschwerden', identity: {contact: {}}, concern: {}, flags: [], questions: {askedFields: []}}, patch);
    assert.deepEqual(errors, []);
    const review = patientReview(intake);
    assert.ok(['schwer_zu_beschreiben', 'unbekannt'].includes(review.items.find(i => i.field === 'concern.locations').state));
  }
  // Ohne Antwort an der Karte bleiben Körperstelle und Seite Pflicht.
  assert.deepEqual(M.validateFields(fields, {unknown: [], 'concern.since': 'wochen'}, {required}).map(e => e.field), ['concern.region', 'concern.side']);
});

test('R5P-4: grobe Bereiche der Körperkarte decken jede Zone genau einmal ab und sind mindestens 20 Einheiten (≥ 44 px bei 240 px Figurbreite) groß', () => {
  for (const view of BM.VIEWS) {
    const areas = M.bodyAreas(BM, view);
    const ids = areas.flatMap(a => a.zones.map(z => z.id));
    assert.deepEqual([...ids].sort(), BM.zonesOfView(view).map(z => z.id).sort(), view);
    for (const a of areas) {
      assert.ok(a.rect.width >= M.AREA_MIN_UNITS && a.rect.height >= M.AREA_MIN_UNITS, `${a.id} ${a.rect.width}×${a.rect.height}`);
      assert.ok(a.rect.width * 2.4 >= 44 && a.rect.height * 2.4 >= 44);
      // Seite: rechte Bereiche liegen in der Vorderansicht links im Bild, in der Rückansicht rechts.
      if (a.side) assert.equal((a.rect.x + a.rect.width / 2 < 50) === ((view === 'vorne') === (a.side === 'rechts')), true, a.id);
    }
  }
  assert.equal(M.bodyAreas(BM, 'vorne').find(a => a.id === 'vorne-knie-rechts').label, 'Rechtes Knie');
});

test('R5P-7/9: große Fläche braucht eigene Worte; Ausstrahlung ja/nein/weiß ich nicht und „beide Seiten gleichzeitig“ nur auf Ja', () => {
  const wide = {id: 's1', zoneId: null, main: true, radiatesTo: [], confirmed: true, drawn: {view: 'hinten', points: [[50, 60], [50, 90], [57, 100], [59, 140], [59, 175]]}};
  assert.ok(BM.zonesTouched('hinten', wide.drawn.points).length >= M.WIDE_ZONES);
  assert.notDeepEqual(BM.validateLocations(M.cleanLocations([wide])).errors, []);
  const ok = BM.validateLocations(M.cleanLocations([{...wide, text: 'vom Kreuz bis in die Wade'}]));
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.value[0].wide, true);
  assert.match(BM.confirmText(ok.value[0]), /größeren Bereich/);
  const no = M.cleanLocations([{id: 's1', zoneId: 'knie-vorne-rechts', radiation: 'nein', radiatesTo: []}, {id: 's2', zoneId: 'knie-vorne-links', radiation: 'unbekannt'}]);
  assert.deepEqual(no.map(l => l.radiation), ['nein', 'unbekannt']);
  assert.deepEqual(BM.validateLocations(no).value.map(l => l.radiation), ['nein', 'unbekannt']);
  // Dieselbe Stelle rechts und links: Frage erst mit Hauptbeschwerde; „beidseits“ nur mit bothSides.
  assert.equal(M.needsBothSidesQuestion(no, BM), false, 'ohne Hauptbeschwerde keine Frage');
  const main = no.map((l, i) => ({...l, main: i === 0}));
  assert.equal(M.needsBothSidesQuestion(main, BM), true);
  assert.equal(BM.regionSideOf(main).side, 'rechts');
  const both = M.cleanLocations(main.map((l, i) => (i === 0 ? {...l, bothSides: true} : l)));
  assert.equal(both[0].bothSides, true);
  assert.equal(BM.regionSideOf(both).side, 'beidseits');
  assert.equal(M.needsBothSidesQuestion(M.cleanLocations([{id: 's1', zoneId: 'knie-vorne-rechts', main: true}, {id: 's2', zoneId: 'schulter-vorne-links'}]), BM), false, 'andere Region');
});

test('R5P-8: neutrale Rückfrage bei Widerspruch zu Seite oder Unfall, ohne Bewertung', () => {
  const intake = {kind: 'beschwerden', identity: {accident: 'nein', contact: {}}, concern: {text: 'Erfunden: Seit dem Sturz tut mein linkes Knie weh.', unknown: [],
    locations: [{id: 's1', zoneId: 'knie-innen-rechts', main: true, radiatesTo: [], confirmed: true}], region: 'Knie', side: 'rechts'}};
  intake.flags = flagsOf(intake, null);
  const qs = M.reconcileQuestions(intake, {bm: BM, structure: structureText});
  const side = qs.find(q => q.key === 'seite');
  assert.equal(side.text, 'Sie haben die Innenseite des rechten Knies markiert. In Ihrem Text steht „links“. Was stimmt?');
  assert.deepEqual(side.answers.map(a => a.value), ['rechts', 'links', 'wechselnd', 'unbekannt']);
  assert.ok(qs.some(q => q.key === 'unfall'));
  for (const q of qs) assert.deepEqual(M.forbiddenIn(q.text), [], q.text);
  // Ohne Modul: Seiten aus dem Hinweistext des Servers.
  assert.match(M.reconcileQuestions(intake, {bm: BM}).find(q => q.key === 'seite').text, /„links“/);
  assert.equal(M.mirrorZoneId('knie-innen-rechts', 'links'), 'knie-innen-links');
  assert.equal(M.mirrorZoneId('ruecken-unten', 'links'), null);
  // „Es wechselt“ ist für die Seite ein erlaubter Zustand.
  assert.deepEqual(applyPatch(intake, {'concern.side': 'wechselnd'}).errors, []);
  assert.deepEqual(M.reconcileQuestions({...intake, flags: []}, {bm: BM, structure: structureText}), []);
});

test('Neue Felder: Morgensteifigkeit, neue Optionen und „wechselt“ als echte Antwort werden gezeigt und zurückgelesen', () => {
  assert.equal(M.patientShort('concern.stiffnessDuration', PORTAL_FIELDS), 'Wie lange morgens steif');
  assert.ok(M.REVIEW_BLOCKS.find(b => b.key === 'verlauf').fields.includes('concern.stiffnessDuration'));
  const {intake, errors} = applyPatch({kind: 'beschwerden', identity: {contact: {}}, concern: {region: 'Knie'}, flags: [], questions: {askedFields: []}},
    {'concern.observations': ['steif_morgens', 'rot_warm'], 'concern.stiffnessDuration': 'lang', 'concern.frequency': 'wechselnd'});
  assert.deepEqual(errors, []);
  const back = M.valuesFromIntake(intake);
  assert.equal(back['concern.stiffnessDuration'], 'lang');
  assert.equal(back['concern.frequency'], 'wechselnd');
  assert.equal(back.states?.['concern.frequency'], undefined, '„wechselt“ ist hier eine Antwort, kein Zustand');
  assert.ok(PORTAL_FIELDS['concern.observations'].options.some(o => o.value === 'rot_warm'));
  assert.ok(['osteoporose', 'abwehr'].every(v => M.FALLBACK_FIELDS['concern.backSigns'].options.some(o => o.value === v)));
});

// ---------------------------------------------------------------- Barrierearmut nach KI-Review (WCAG 2.2 AA), Quelltextprüfung ohne DOM
test('A11y-Review: Fokus bleibt im Bild, Zustände und Fehler sind maschinenlesbar, Ansagen nur bei Neuem', () => {
  const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  const kit = read('public-patient/kit.mjs');
  const flow = read('public-patient/flow.mjs');
  const app = read('public-patient/app.mjs');
  const css = read('public-patient/patient.css');
  // A1: Rückfrage-Überschrift fokussierbar, Dank als Statusmeldung.
  assert.match(flow, /h\('h2', \{id: 'sum-reconcile', tabindex: '-1'\}/);
  assert.match(flow, /role: 'status', 'data-fk': `pt-reconcile-\$\{key\}-done`/);
  // A2/A4: nach dem Fokus sichtbar machen; erst das Ziel zeigen, dann ohne Scrollen fokussieren.
  assert.match(kit, /export function revealFocus/);
  assert.match(app, /revealFocus\(el\)/);
  assert.match(kit, /target\.scrollIntoView\(\{block: 'center'\}\);\s*target\.focus\(\{preventScroll: true\}\)/);
  assert.match(flow, /setTimeout\(\(\) => focusField\(field\), 30\)/);
  // A3: Leiste bei niedrigem Fenster nicht fest, Knöpfe nebeneinander.
  assert.match(css, /@media \(max-height: 500px\) \{\s*\.pt-bar \{ position: static; \}/);
  assert.match(css, /\.pt-bar \.btn \{ min-width: 0;/);
  assert.ok(!/min-width: min\(100%, 9em\)/.test(css));
  // B1/B2: Zustand im Namen der Bereiche, aria-pressed an Zonen-Knöpfen, keine doppelte Stelle.
  assert.match(kit, /', Hauptbeschwerde' : marked \? ', markiert'/);
  assert.match(kit, /'data-fk': `pt-areazone-\$\{z\.id\}`, 'aria-pressed'/);
  assert.match(kit, /ist schon markiert \(Stelle/);
  // B3: Bestätigungsgruppe an der Frage, Ansagen in #live.
  assert.match(kit, /'aria-labelledby': `pt-location-\$\{l\.id\}-q`/);
  assert.match(kit, /getElementById\('live'\)/);
  // B4/B5: eindeutige Namen je Stelle, Fehler verknüpft.
  assert.match(kit, /Das ist meine Hauptbeschwerde: Stelle \$\{index \+ 1\}/);
  assert.match(kit, /id: 'pt-location-main-missing', role: 'status'/);
  assert.match(kit, /'aria-describedby': ui\.wideError \? 'pt-wide-hint pt-wide-err'/);
  // B6: Radio-/Ankreuzfelder bei Fehlern aria-invalid; Absage und Frage verknüpfen den Fehler mit der Gruppe.
  assert.match(kit, /input\[type="radio"\], input\[type="checkbox"\]'\)\.forEach\(i => i\.setAttribute\('aria-invalid', 'true'\)\)/);
  assert.match(flow, /'aria-describedby': c\.error && !c\.change \? 'pt-change-err' : null/);
  assert.match(app, /'aria-describedby': topicError \? 'q-err' : null/);
  // B7: beim ersten Laden keine Überschrift fokussieren.
  assert.match(app, /lastView !== null && key !== lastView/);
  assert.match(app, /h\('h2', \{id: 'pt-area-briefe-h'\}/);
  // C1/C2/C3/C5/C6/C7
  // R12 Prüfschleife 1 (RD1-1): Bereiche im Ruhezustand ohne Kontur; Fokus und Markierung tragen den sichtbaren Rand (≥ 3:1).
  assert.match(css, /\.pt-area:focus-visible \{ stroke: var\(--focus\); stroke-width: 1\.2/);
  assert.match(css, /\.pt-area\.is-marked \{[^}]*stroke: var\(--petrol\)/);
  assert.match(css, /\.pt-urgent a \{[^}]*min-height: 44px/);
  assert.match(kit, /length >= Math\.ceil\(max \* 0\.8\)/);
  assert.ok(!/'aria-live': 'polite'\}, `\$\{/.test(kit + app), 'Zähler nicht dauerhaft live');
  assert.match(flow, /'aria-valuetext': `Schritt \$\{n\} von \$\{steps\.length\}`/);
  assert.match(kit, /Weiß ich zu allem nicht/);
  assert.match(flow, /role: firstShown\('unfall'\)/);
});

// ---------------------------------------------------------------- Runde 6: mehrstufige Körperkarte, je Stelle eigene Angaben
test('R6: Regionalansichten – jede grobe Region hat Bereich bzw. Ansichten; Bildränder beziehen sich auf die Person', () => {
  for (const [key, plan] of Object.entries(M.REGION_PLAN)) {
    for (const v of plan.views) { assert.ok(BM.regionalViewByKey(v), `${key}: ${v}`); assert.ok(M.REGIONAL_OUTLINES[v]?.length, `Umriss ${v}`); }
    for (const a of plan.areas) assert.ok(BM.areaByKey(a), `${key}: Bereich ${a}`);
  }
  for (const v of BM.REGIONAL_VIEWS) assert.ok(M.REGIONAL_OUTLINES[v.key], v.key);
  // Rechtes Knie von vorn: Außenseite liegt links im Bild (Zone knie-aussen bei x 25, auf dem Umrissrand), Körpermitte rechts.
  assert.deepEqual(M.regionalEdges('knie-vorne', 'rechts'), {left: 'außen', right: 'zur Körpermitte'});
  assert.equal(BM.regionalZoneAt('knie-vorne', 'rechts', 20, 46), 'knie-aussen-rechts');
  assert.deepEqual(M.regionalEdges('knie-vorne', 'links'), {left: 'zur Körpermitte', right: 'außen'});
  assert.equal(BM.regionalZoneAt('knie-vorne', 'links', 80, 46), 'knie-aussen-links');
  // Rückansicht: Schulterblatt (zur Körpermitte) liegt bei der rechten Schulter links im Bild.
  assert.deepEqual(M.regionalEdges('schulter-hinten', 'rechts'), {left: 'zur Körpermitte', right: 'außen'});
  assert.ok(BM.regionalShapes('schulter-hinten', 'rechts').find(s => s.zoneId === 'schulterblatt-rechts').cx < 50);
  assert.equal(M.defaultRegionalView('knie', 'hinten'), 'knie-hinten');
  assert.match(M.regionalSentence(BM.regionalViewByKey('knie-vorne'), 'links'), /^Ihre linke Seite\. Sie sehen Ihr Knie von vorn/);
});

test('R6: Stellen im Vertragsformat (Punkt, Bereich, Genauigkeit, eigene Angaben); der Server nimmt sie an; Hauptbeschwerde ohne details', () => {
  const list = M.cleanLocations([
    {id: 's1', main: true, point: {view: 'knie-vorne', x: 16, y: 46, side: 'rechts', zoneId: 'knie-aussen-rechts'}, zoneId: 'knie-aussen-rechts', precision: 'punkt', regionalView: 'knie-vorne', details: {'concern.since': 'x'}, confirmed: true},
    {id: 's2', areaKey: 'schulter', side: 'links', precision: 'wechselt', details: {'concern.since': 'heute_gestern'}, detailStates: {'concern.course': 'schwer_zu_beschreiben', 'concern.observations': 'unbekannt'}},
    {id: 's3', precision: 'nicht_eingrenzbar', text: 'Erfunden: mal hier, mal da'}]);
  assert.equal(list[0].zoneId, null, 'Zone folgt der Markierung (Server leitet ab)');
  assert.deepEqual(list[0].point, {view: 'knie-vorne', x: 16, y: 46, side: 'rechts'});
  assert.equal(list[0].details, undefined, 'Hauptbeschwerde nutzt concern.*');
  assert.deepEqual(list[1].details, {'concern.since': 'heute_gestern', 'concern.course': 'schwer_zu_beschreiben', 'concern.observations': 'unbekannt'});
  for (const l of list) assert.ok(Object.keys(l).every(k => M.LOCATION_KEYS.includes(k)), JSON.stringify(l));
  const v = BM.validateLocations(list);
  assert.deepEqual(v.errors, []);
  assert.equal(v.value[0].zoneId, 'knie-aussen-rechts');
});

test('R6: Seite in einem Schritt korrigieren (Spiegeln von Zone, Markierung, Bereich und Zeichnung); Bereich zu großer Fläche', () => {
  const m1 = M.mirrorLocation({id: 's1', point: {view: 'knie-vorne', x: 84, y: 46, side: 'links'}, zoneId: 'knie-aussen-links', confirmed: true}, BM);
  assert.deepEqual([m1.point.x, m1.point.side, m1.zoneId, m1.confirmed], [16, 'rechts', null, false]);
  assert.equal(BM.validateLocations(M.cleanLocations([m1])).value[0].zoneId, 'knie-aussen-rechts');
  assert.equal(M.mirrorLocation({id: 's1', zoneId: 'ellenbogen-aussen-rechts', radiatesTo: ['finger-rechts']}, BM).radiatesTo[0], 'finger-links');
  assert.equal(M.mirrorLocation({id: 's1', areaKey: 'bein', side: 'rechts'}, BM).side, 'links');
  assert.equal(M.mirrorLocation({id: 's1', zoneId: 'nacken'}, BM), null, 'mittige Stelle hat keine Seite');
  assert.deepEqual(M.areaForTouched(['oberschenkel-vorne-rechts', 'knie-vorne-rechts', 'schienbein-rechts'], BM), {areaKey: 'bein', side: 'rechts'});
  assert.equal(M.areaForTouched(['knie-vorne-rechts', 'knie-vorne-links', 'schienbein-rechts'], BM), null, 'beide Seiten: kein Vorschlag');
});

test('R6: Detailblock je weiterer Stelle – Antwortzustände bleiben unterscheidbar, Bezug der Stärke nur nach einer Zahl', () => {
  const values = M.detailValues({'concern.since': 'tage', 'concern.course': 'schwer_zu_beschreiben', 'concern.intensity': '3', 'concern.intensityRef': 'aktuell', 'concern.observations': ['keine'], 'concern.onset': 'unbekannt'}, PORTAL_FIELDS);
  assert.deepEqual(values.unknown, ['concern.onset']);
  assert.deepEqual(values.states, {'concern.course': 'schwer_zu_beschreiben'});
  assert.equal(values['concern.course'], undefined);
  const fields = [...['concern.since', 'concern.course', 'concern.intensity', 'concern.intensityRef', 'concern.observations'], ...M.DETAIL_OPTIONAL];
  assert.deepEqual(M.detailsOf(values, fields), {'concern.since': 'tage', 'concern.course': 'schwer_zu_beschreiben', 'concern.intensity': '3', 'concern.intensityRef': 'aktuell', 'concern.observations': ['keine'], 'concern.onset': 'unbekannt'});
  // „Wechselt“ beim Verlauf ist eine Option, kein Zustand.
  assert.equal(M.detailValues({'concern.course': 'wechselnd'}, PORTAL_FIELDS)['concern.course'], 'wechselnd');
  assert.ok(!M.detailFieldsShown({unknown: []}, ['concern.intensity', 'concern.intensityRef']).includes('concern.intensityRef'));
  assert.ok(M.detailFieldsShown({'concern.intensity': '4', unknown: []}, ['concern.intensity', 'concern.intensityRef']).includes('concern.intensityRef'));
  assert.equal(M.detailsOf({'concern.intensityRef': 'aktuell', unknown: ['concern.intensity']}, fields)['concern.intensityRef'], undefined);
});

test('R6: Bestätigung je Stelle vor „Weiter“; Entwurf behält Fragenstand (B03); Rückfrage „Sind Sie …?“ nur mit Vorname und Initiale (B12)', () => {
  const errs = M.validateFields(['concern.locations'], {'concern.locations': [{id: 's1', main: true, confirmed: false}]});
  assert.match(errs[0].text, /bestätigen/);
  assert.deepEqual(M.validateFields(['concern.locations'], {'concern.locations': [{id: 's1', main: true, confirmed: true}]}), []);
  const mem = new Map();
  const store = M.draftStore({getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: k => mem.delete(k)});
  store.save({kind: 'beschwerden', step: 'fragen', values: {unknown: []}, next: [{field: 'concern.course'}], pageSeen: ['concern.activities'], shownQuestions: ['concern.activities'], tab: 'abc'});
  const d = store.load();
  assert.deepEqual([d.next.length, d.pageSeen, d.tab], [1, ['concern.activities'], 'abc']);
  assert.equal(M.ownerLabel('Anna Maria Muster'), 'Anna M.');
  assert.equal(M.ownerLabel(''), null);
  assert.ok(M.isSafeRoute('#/anliegen/schritt/warnzeichen'));
  assert.ok(M.termsIn(['Ich nehme dauerhaft Kortison']).length === 1);
});
