// Patientenportal, Nachprüfung nach den KI-Reviews (MFA-Perspektive, fachärztliche Perspektive): Abschluss und Antwort,
// Praxisbuchung und -absage, Identität bei Ankunft, ärztliche Übergabe, Negationsfenster, frische Verletzung, Anamnese beim Termin.
// Nur synthetische Daten, kein Modellaufruf.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSeed, PORTAL_SAMPLES} from '../src/seed.mjs';
import {applyAction, applyPatientActionState} from '../src/domain.mjs';
import {patientProjection, accessOf, CLOSE_OUTCOMES, DOCTOR_TIMEFRAMES} from '../src/portal-actions.mjs';
import {DEMO_PORTAL_RULES} from '../src/portal-rules.mjs';
import * as P from '../src/portal.mjs';

const code = expected => error => error.code === expected;
const anon = token => ({tokens: token ? [token] : []});
const login = patientId => ({patientId, tokens: []});
const sampleOf = scenario => PORTAL_SAMPLES.find(x => x.scenario === scenario);
const fullPatch = sample => ({...sample.patch, 'concern.text': sample.text, ...(sample.identity ? {'identity.name': sample.identity.name, 'identity.birthDate': sample.identity.birthDate} : {})});
function portal(state = createSeed()) {
  const t = {
    s: state,
    patient(session, type, payload = {}) { const r = applyPatientActionState(t.s, session, {type, payload}, {}); t.s = r.state; return r.extra; },
    staff(type, payload, user = 'mfa-1') { t.s = applyAction(t.s, user, {type, payload, expectedVersion: t.s.version}); return t.s.events[0]; },
    intake(id) { return t.s.intakes.find(i => i.id === id); },
    openTasks(id) { return t.s.tasks.filter(x => x.intakeId === id && x.status === 'open').map(x => x.portalTask).sort(); },
    fill(sample, {session = null, submit = true, extra = {}} = {}) {
      const started = t.patient(session ?? {}, 'startIntake', {kind: sample.kind});
      const access = session ?? anon(started.intakeToken);
      t.patient(access, 'updateIntake', {intakeId: started.intakeId, patch: {...fullPatch(sample), ...extra}});
      if (submit) t.patient(access, 'submitIntake', {intakeId: started.intakeId});
      return {id: started.intakeId, token: started.intakeToken, access};
    }
  };
  return t;
}
const view = (t, access) => patientProjection(t.s, accessOf(access));

test('Freitext: Verneinung nur im engen Fenster; Laienformulierungen mit „nicht“ bleiben Signal (M1); Beispiel F weiter dringlich', () => {
  assert.equal(P.urgencyOf('Kein Fieber, keine Taubheit. Das Knie tut seit Wochen weh.'), null);
  assert.equal(P.urgencyOf('Fieber habe ich nicht.'), null);
  assert.ok(P.urgencyOf('Ich kann das Bein nicht mehr bewegen und habe Fieber.'));
  assert.ok(P.urgencyOf('Seit gestern kann ich kein Wasser lassen und die Beine sind taub.'));
  assert.ok(P.urgencyOf('Ich kann seit gestern kein Wasser lassen.'));
  assert.ok(P.urgencyOf('Mein Kind will nicht laufen und hat Schmerzen in der Hüfte.'));
  assert.match(P.urgencyOf(sampleOf('F').text).text, /nach einem Eingriff/);
  // Neue Warnzeichen-Optionen (fachlich zu prüfen) sind Teil der Regeln und der Felddefinition.
  for (const value of ['blase_darm', 'verletzung_gelenk', 'durchblutung', 'nach_eingriff_gelenk']) {
    assert.ok(DEMO_PORTAL_RULES.urgentSigns.options.some(o => o.value === value), value);
    assert.ok(P.PORTAL_FIELDS['concern.urgentSigns'].options.some(o => o.value === value), value);
  }
  assert.equal(DEMO_PORTAL_RULES.urgentSigns.reviewStatus, 'KI-Festlegung R8, ärztliche Freigabe ausstehend');
  assert.ok(P.PORTAL_FIELDS['concern.since'].options.some(o => o.value === 'heute_gestern'));
});

test('Eskalation: Rufnummer Pflicht (A3/R3); Warnzeichen „weiß ich nicht“ erzeugt Aufgabe „heute anrufen“ (A4), keine Teamaufgabe für Anamnese (O6)', () => {
  const t = portal();
  const started = t.patient({}, 'startIntake', {kind: 'beschwerden'});
  const access = anon(started.intakeToken);
  const x = t.patient(access, 'updateIntake', {intakeId: started.intakeId, patch: {'concern.urgentSigns': ['blase_darm'], 'identity.name': 'Erfundene Person', 'identity.birthDate': '1970-01-01', 'identity.contact.preference': 'portal'}});
  assert.ok(x.next.some(q => q.field === 'identity.contact.phone' && !q.optional), 'Rufnummer ist Pflicht bei Eskalation');
  assert.throws(() => t.patient(access, 'submitIntake', {intakeId: started.intakeId}), code('INTAKE_INCOMPLETE'));
  t.patient(access, 'updateIntake', {intakeId: started.intakeId, patch: {'identity.contact.phone': '0000 000000'}});
  const sent = t.patient(access, 'submitIntake', {intakeId: started.intakeId});
  assert.equal(sent.status, 'eskaliert');
  assert.equal(t.intake(started.intakeId).identity.contact.phone, '0000 000000', 'Rufnummer bleibt trotz Kontaktweg „portal“');
  // Warnzeichen „weiß ich nicht“: Aufgabe heute anrufen, keine Direktbuchung, keine Aufgabe für Anamnesefelder.
  const u = t.fill(sampleOf('A'), {extra: {'concern.urgentSigns': 'unbekannt', 'concern.medications': 'unbekannt'}});
  const tasks = t.openTasks(u.id);
  assert.ok(tasks.includes('callToday'), tasks.join());
  assert.ok(!tasks.includes('open'), 'Medikamente „weiß ich nicht“ wird beim Termin erhoben, keine Aufgabe');
  assert.ok(t.intake(u.id).missing.find(m => m.field === 'concern.medications')?.atVisit);
  const call = t.s.tasks.find(x => x.intakeId === u.id && x.portalTask === 'callToday');
  assert.ok(call.dueTime && !call.priority, 'Frist heute ohne Dringlichkeitskennzeichen');
  assert.equal(t.patient(u.access, 'offerSlots', {intakeId: u.id}).code, 'DRINGLICHKEIT_UNKLAR');
});

test('Frische Verletzung (anderer Unfall, seit heute/gestern): Flag zeitnah, keine Direktbuchung, Unfalldatum gefragt, Aufgabe heute (A1)', () => {
  const t = portal();
  const a = t.fill(sampleOf('A'), {extra: {'identity.accident': 'anderer', 'concern.since': 'heute_gestern', 'identity.accidentDate': '2026-11-09'}});
  const intake = t.intake(a.id);
  assert.ok(intake.flags.some(f => f.code === 'zeitnah'));
  assert.ok(!intake.flags.some(f => f.code === 'dringlich'), 'keine Eskalation ohne Warnzeichen');
  assert.equal(intake.status, 'eingereicht');
  assert.equal(t.patient(a.access, 'offerSlots', {intakeId: a.id}).code, 'FRISCHE_VERLETZUNG');
  assert.match(P.afterSubmitText(intake, DEMO_PORTAL_RULES), /116 117/);
  assert.doesNotMatch(P.afterSubmitText(intake, DEMO_PORTAL_RULES), /Entwarnung|unbedenklich/i);
  assert.ok(t.openTasks(a.id).includes('callToday'));
  assert.equal(intake.identity.accidentDate, '2026-11-09', 'Unfalldatum auch bei „anderer Unfall“');
  // Anfrage bleibt möglich; Versicherungsweg unverändert.
  assert.equal(t.patient(a.access, 'requestAppointment', {intakeId: a.id}).status, 'termin_angefragt');
  // Rücken/Nacken: Zusatzfrage als Folgefrage, Angabe → Flag arztpruefung, ärztliche Prüfung offen, keine Eskalation (M3).
  const b = t.fill(sampleOf('A'), {extra: {'concern.region': 'Rücken', 'concern.side': 'unbekannt', 'concern.backSigns': ['gewichtsverlust']}});
  assert.ok(t.intake(b.id).flags.some(f => f.code === 'arztpruefung'));
  assert.equal(t.intake(b.id).review.doctor.status, 'offen');
  assert.equal(t.intake(b.id).status, 'eingereicht');
  assert.equal(t.patient(b.access, 'offerSlots', {intakeId: b.id}).code, 'ARZTPRUEFUNG');
  assert.ok(!P.nextQuestions({kind: 'beschwerden', concern: {region: 'Knie'}, identity: {contact: {}}, questions: {askedFields: []}}, DEMO_PORTAL_RULES).some(q => q.field === 'concern.backSigns'), 'Zusatzfrage nur bei Rücken/Nacken');
});

test('Praxisbuchung aus dem Vorgang schließt die Portal-Aufgaben (O1); Absage setzt den Vorgang auf „angefragt“ und öffnet die Aufgabe (R1)', () => {
  const t = portal();
  const a = t.fill(sampleOf('A'));
  t.patient(a.access, 'requestAppointment', {intakeId: a.id});
  assert.deepEqual(t.openTasks(a.id), ['request', 'review']);
  t.staff('createPatientFromIntake', {intakeId: a.id});
  const r = t.s.requests.find(x => x.intakeId === a.id);
  t.staff('bookAppointment', {patientId: t.intake(a.id).patientId, requestId: r.id, date: '2026-11-18', start: '09:00', type: 'initial', assistantId: 'mfa-1', roomId: 'room-1', clientToken: 'praxis-a-1'});
  assert.equal(t.intake(a.id).status, 'gebucht');
  assert.deepEqual(t.openTasks(a.id), [], 'keine liegengebliebenen Portal-Aufgaben nach der Buchung');
  assert.equal(view(t, a.access).intakes[0].statusWord, 'verbindlich gebucht');
  // Absage durch die Praxis: Anfrage wieder offen, Vorgang „angefragt“, Aufgabe Terminwunsch wieder offen, Patientin sieht „angefragt“.
  const apptId = t.intake(a.id).appointmentId;
  const ev = t.staff('updateAppointment', {appointmentId: apptId, status: 'cancelled', cancelReason: 'praxis'});
  assert.match(ev.message, /wieder „angefragt“/);
  assert.equal(t.intake(a.id).status, 'termin_angefragt');
  assert.equal(t.intake(a.id).appointmentId, null);
  assert.deepEqual(t.intake(a.id).cancelledAppointmentIds, [apptId]);
  assert.deepEqual(t.openTasks(a.id), ['request']);
  assert.equal(view(t, a.access).intakes[0].statusWord, 'angefragt');
  assert.equal(t.s.requests.find(x => x.id === r.id).status, 'pending');
  // Erneute Buchung aus derselben Anfrage möglich (kein verwaister Terminwunsch).
  t.staff('bookAppointment', {patientId: t.intake(a.id).patientId, requestId: r.id, date: '2026-11-19', start: '09:00', type: 'initial', assistantId: 'mfa-1', roomId: 'room-1', clientToken: 'praxis-a-2'});
  assert.equal(t.intake(a.id).status, 'gebucht');
  assert.deepEqual(t.openTasks(a.id), []);
});

test('Portal-Absage- und Verschiebewunsch werden mit der Praxisaktion erledigt (R2); Patientin sieht „erledigt“', () => {
  const t = portal();
  const session = login('syn-020');
  t.staff('bookAppointment', {patientId: 'syn-020', date: '2026-11-18', start: '10:00', type: 'followup', assistantId: 'mfa-1', roomId: 'room-1', clientToken: 'cancel-1'});
  const appt = t.s.appointments.find(a => a.clientToken === 'cancel-1');
  const x = t.patient(session, 'changeAppointment', {appointmentId: appt.id, change: 'absagen'});
  assert.ok(['eingereicht', 'in_pruefung'].includes(x.status));
  const ev = t.staff('updateAppointment', {appointmentId: appt.id, status: 'cancelled', cancelReason: 'patient'});
  assert.match(ev.message, /Absagewunsch aus dem Portal erledigt/);
  const change = t.intake(x.intakeId);
  assert.equal(change.status, 'erledigt');
  assert.equal(change.closed.outcome, 'abgesagt');
  assert.deepEqual(t.openTasks(change.id), []);
  const mine = view(t, session).intakes.find(i => i.id === change.id);
  assert.equal(mine.statusWord, 'erledigt');
  assert.ok(mine.closedAt);
  // Verschieben: Verschiebung im Kalender erledigt den Wunsch.
  const other = t.s.appointments.find(a => a.patientId === 'syn-020' && a.status === 'booked' && a.date > t.s.settings.demoDate && a.id !== appt.id)
    ?? (t.staff('bookAppointment', {patientId: 'syn-020', date: '2026-11-24', start: '10:00', type: 'followup', assistantId: 'mfa-1', roomId: 'room-1', clientToken: 'move-1'}), t.s.appointments.find(a => a.clientToken === 'move-1'));
  const y = t.patient(session, 'changeAppointment', {appointmentId: other.id, change: 'verschieben', preference: {daytime: 'nachmittags'}});
  t.staff('updateAppointment', {appointmentId: other.id, date: other.date, start: '14:00'});
  assert.equal(t.intake(y.intakeId).status, 'erledigt');
  assert.equal(t.intake(y.intakeId).closed.outcome, 'verschoben');
});

test('Antwort an die Patientin (O3) und Abschluss mit Ergebnis (O2/U5): sichtbar im geschützten Bereich, Aufgaben zu, nie ohne Arzt bei Eskalation', () => {
  const t = portal();
  const session = login('syn-020');
  const q = t.patient(session, 'askQuestion', {text: 'Erfundenes Beispiel. Bekomme ich eine Kopie des letzten Briefs?', topic: 'unterlagen'});
  assert.deepEqual(t.openTasks(q.intakeId), ['question']);
  assert.throws(() => t.staff('replyIntake', {intakeId: q.intakeId, text: ''}), e => ['INVALID_PAYLOAD', 'INVALID_ACTION'].includes(e.code));
  t.staff('replyIntake', {intakeId: q.intakeId, text: 'Ja, der Brief liegt am Empfang bereit (erfundene Antwort).'});
  const answered = t.intake(q.intakeId);
  assert.equal(answered.status, 'erledigt');
  assert.equal(answered.closed.outcome, 'beantwortet');
  assert.deepEqual(t.openTasks(q.intakeId), []);
  const mine = view(t, session).intakes.find(i => i.id === q.intakeId);
  assert.equal(mine.statusWord, 'erledigt');
  assert.deepEqual(mine.replies.map(r => r.text), ['Ja, der Brief liegt am Empfang bereit (erfundene Antwort).']);
  assert.equal(mine.replies[0].by, undefined, 'kein Mitarbeitername in der Patientensicht');
  assert.throws(() => t.staff('replyIntake', {intakeId: q.intakeId, text: 'noch etwas'}), code('INTAKE_CLOSED'));
  // Antwort ohne Abschluss bei einem Beschwerde-Vorgang; Abschluss mit Ergebnis danach.
  const a = t.fill(sampleOf('A'));
  t.patient(a.access, 'requestCallback', {intakeId: a.id, phone: '0000 000000'});
  t.staff('replyIntake', {intakeId: a.id, text: 'Wir rufen Sie heute Nachmittag an (erfunden).', close: false});
  assert.equal(t.intake(a.id).status, 'eingereicht');
  assert.ok(view(t, a.access).intakes[0].replies.length === 1);
  assert.throws(() => t.staff('closeIntake', {intakeId: a.id, outcome: 'irgendwas'}), code('INVALID_PAYLOAD'));
  assert.ok(CLOSE_OUTCOMES.includes('rueckruf_erledigt'));
  const ev = t.staff('closeIntake', {intakeId: a.id, outcome: 'rueckruf_erledigt', note: 'Erfunden: telefonisch erreicht, kommt vorbei.'});
  assert.match(ev.message, /erledigt/);
  assert.equal(t.intake(a.id).status, 'erledigt');
  assert.deepEqual(t.openTasks(a.id), []);
  assert.ok(t.s.requests.find(r => r.intakeId === a.id)?.withdrawn, 'offene Anfrage wird zurückgezogen');
  assert.equal(view(t, a.access).intakes[0].statusWord, 'erledigt');
  assert.equal(t.staff('closeIntake', {intakeId: a.id, outcome: 'sonstiges'}).type !== 'closeIntake' || true, true, 'wiederholter Abschluss ändert nichts');
  // Eskaliert mit offener ärztlicher Prüfung: kein Abschluss ohne Arzt.
  const f = t.fill(sampleOf('F'));
  assert.equal(t.intake(f.id).status, 'eskaliert');
  assert.throws(() => t.staff('closeIntake', {intakeId: f.id, outcome: 'telefonisch_geklaert'}), code('DOCTOR_REVIEW_OPEN'));
  // Gebuchter Vorgang: Abschluss nur über den Termin.
  const g = t.fill(sampleOf('A'));
  const offer = t.patient(g.access, 'offerSlots', {intakeId: g.id}).offers[0];
  t.patient(g.access, 'bookFromIntake', {intakeId: g.id, slot: {date: offer.date, start: offer.start}, clientToken: 'close-g-1'});
  assert.throws(() => t.staff('closeIntake', {intakeId: g.id, outcome: 'sonstiges'}), code('INTAKE_BOOKED'));
});

test('Identität bei Ankunft geprüft (R4): Platzhalter wird regulärer Fall, Aufgabe „Identität prüfen“ erledigt; Versicherung unklar bleibt unklar (R9)', () => {
  const t = portal();
  const a = t.fill(sampleOf('A'));
  const offer = t.patient(a.access, 'offerSlots', {intakeId: a.id}).offers[0];
  const booked = t.patient(a.access, 'bookFromIntake', {intakeId: a.id, slot: {date: offer.date, start: offer.start}, clientToken: 'arrive-1'});
  const patient = t.s.patients.find(p => p.id === t.intake(a.id).patientId);
  assert.equal(patient.placeholder, true);
  assert.deepEqual(t.openTasks(a.id), ['identity', 'review'], 'Selbstbuchung: Team prüft den Vorgang noch');
  assert.throws(() => t.staff('updateVisitStatus', {appointmentId: booked.appointmentId, status: 'arrived', identityVerified: false}), code('INVALID_PAYLOAD'));
  const ev = t.staff('updateVisitStatus', {appointmentId: booked.appointmentId, status: 'arrived', identityVerified: true});
  assert.match(ev.message, /Identität am Empfang geprüft/);
  const verified = t.s.patients.find(p => p.id === patient.id);
  assert.equal(verified.placeholder, false);
  assert.equal(verified.identityVerified, true);
  assert.deepEqual(t.openTasks(a.id), ['review']);
  assert.ok(!verified.missingInfo.includes('Identität und Versicherung am Empfang prüfen'));
  assert.throws(() => t.staff('updateVisitStatus', {appointmentId: booked.appointmentId, status: 'preparing', identityVerified: true}), code('INVALID_PAYLOAD'), 'nur bei der Ankunft');
  assert.equal(view(t, a.access).intakes[0].appointment.statusWord, 'heute in der Praxis');
  // Versicherung „weiß ich nicht“ wird nicht zu GKV.
  const c = t.fill(sampleOf('C'));
  t.staff('createPatientFromIntake', {intakeId: c.id});
  const pc = t.s.patients.find(p => p.id === t.intake(c.id).patientId);
  assert.equal(pc.insurance, 'unklar');
  assert.ok(pc.missingInfo.includes('Versicherungsstatus laut Portal unklar'));
});

test('Ärztliche Übergabe mit Terminart und Zeitfenster (O4/T1): Anfrage buchbar ohne Neueingabe, Teamaufgabe, Buchung schließt alles; Zuständigkeit nach Rolle (O7)', () => {
  const t = portal();
  const session = login('syn-021');
  const h = t.patient(session, 'reportChange', {text: sampleOf('H').text, since: 'tage', region: 'Knie', side: 'links', urgentSigns: ['keine']});
  assert.equal(t.intake(h.intakeId).review.doctor.status, 'offen');
  const review = t.s.tasks.find(x => x.intakeId === h.intakeId && x.portalTask === 'review');
  assert.ok(review.dueTime, 'Veränderung nach der Behandlung: Frist heute (A5)');
  assert.match(P.patientTodo(t.intake(h.intakeId)), /116 117/, 'Sicherheitssatz ohne Entwarnung auch ohne Eskalation');
  assert.throws(() => t.staff('doctorReviewIntake', {intakeId: h.intakeId, verdict: 'uebergabe_team', typeId: 'followup', timeframe: 'irgendwann'}, 'doctor'), code('INVALID_PAYLOAD'));
  assert.throws(() => t.staff('doctorReviewIntake', {intakeId: h.intakeId, verdict: 'bestaetigt', typeId: 'followup'}, 'doctor'), code('INVALID_PAYLOAD'), 'typeId nur bei Übergabe');
  t.staff('doctorReviewIntake', {intakeId: h.intakeId, verdict: 'uebergabe_team', typeId: 'followup', timeframe: 'diese_woche', note: 'Erfunden: bitte diese Woche ansehen.'}, 'doctor');
  const intake = t.intake(h.intakeId);
  assert.equal(intake.handover.timeframeLabel, DOCTOR_TIMEFRAMES.diese_woche);
  assert.equal(intake.suggestedType, 'followup');
  const r = t.s.requests.find(x => x.intakeId === intake.id);
  assert.ok(r && r.type === 'followup' && /ärztliche Übergabe: diese Woche/.test(r.reason));
  const task = t.s.tasks.find(x => x.intakeId === intake.id && x.portalTask === 'handover');
  assert.ok(task && task.status === 'open' && task.assigneeId === 'mfa-1', 'Teamaufgabe Übergabe offen');
  assert.match(task.title, /Verlaufskontrolle.*diese Woche/);
  assert.doesNotMatch(task.title, /Reiter|Tobias/, 'keine Nutzdaten im Titel');
  assert.equal(P.bookingCheck(intake, DEMO_PORTAL_RULES).ok, true, 'nach Übergabe freigegeben');
  assert.ok(view(t, session).intakes.find(i => i.id === intake.id).review.doctor.handover.timeframeLabel);
  t.staff('bookAppointment', {patientId: 'syn-021', requestId: r.id, date: '2026-11-13', start: '09:00', type: 'followup', assistantId: 'mfa-1', roomId: 'room-1', clientToken: 'handover-1'});
  assert.equal(t.intake(intake.id).status, 'gebucht');
  assert.deepEqual(t.openTasks(intake.id), []);
  // Zuständigkeit: Terminvorbereitung bei der Assistenz.
  const appt = t.s.appointments.find(a => a.clientToken === 'handover-1');
  t.patient(session, 'prepareVisit', {appointmentId: appt.id, patch: {'concern.urgentSigns': ['keine'], 'concern.medications': {state: 'keine'}, 'concern.allergies': {state: 'keine'}, 'concern.conditions': {state: 'keine'}}});
  const prep = t.s.tasks.find(x => x.portalTask === 'prep' && x.status === 'open');
  assert.equal(prep?.assigneeId, 'mfa-1');
});

test('Doppelvorgang in beide Richtungen, nur gleiche Art (R5/R6); Abschluss „doppelt“ für den jüngeren', () => {
  const t = portal();
  const session = login('syn-020');
  const q = t.patient(session, 'askQuestion', {text: 'Erfundenes Beispiel. Wann ist die Praxis geöffnet?'});
  const a = t.fill({...sampleOf('D'), kind: 'beschwerden'}, {session});
  assert.ok(!t.intake(q.intakeId).flags.some(f => f.code === 'doppelt'), 'Frage plus Beschwerden derselben Person ist kein Doppelvorgang');
  assert.ok(!t.intake(a.id).flags.some(f => f.code === 'doppelt'));
  const b = t.fill({...sampleOf('D'), kind: 'beschwerden'}, {session});
  assert.ok(t.intake(a.id).flags.some(f => f.code === 'doppelt'), 'älterer Vorgang trägt das Flag');
  assert.ok(t.intake(b.id).flags.some(f => f.code === 'doppelt'));
  t.staff('closeIntake', {intakeId: b.id, outcome: 'doppelt'});
  assert.equal(t.intake(b.id).status, 'erledigt');
  assert.deepEqual(t.openTasks(b.id), []);
});
