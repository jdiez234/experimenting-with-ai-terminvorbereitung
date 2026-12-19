// Patientenseite (Demo): reine Funktionen ohne DOM und ohne Netz. Grundlage: docs/UX-ROUND-4.md (c.4–c.14)
// und der Vertrag in docs/API.md („Patientenportal, Seed v10“). Verbindlich sind immer die Angaben des Servers;
// die Texte hier sind die Patientenwortlaute der Spezifikation und gelten, wenn der Server keinen Text liefert.
// Keine medizinische Bewertung: Diese Datei entscheidet nichts über Dringlichkeit, sie zeigt nur Wortlaute an.

export const UNKNOWN = 'unbekannt';
export const DRAFT_KEY = 'gzj-pt-draft';
export const TOKEN_KEY = 'gzj-pt-token';
export const PAGE_TITLE = 'Gelenkzentrum Jena – Patientenseite';
// Seitentitel je Ansicht (WCAG 2.4.2): beginnt mit der Überschrift der Ansicht, ohne Nutzdaten.
export const pageTitle = heading => (heading ? `${String(heading).replace(/\s+/g, ' ').trim()} – Gelenkzentrum Jena` : PAGE_TITLE);
export const UPLOAD_TYPES = Object.freeze(['application/pdf', 'image/png', 'image/jpeg']);
export const UPLOAD_MAX_BYTES = 2 * 1024 * 1024;
export const UPLOAD_MAX_COUNT = 5;
export const MAX_TEXT = 600;
export const MAX_QUESTION = 400;

// ---------------------------------------------------------------- Statuswörter (c.10)

const INTAKE_STATUS = {
  entwurf: {word: 'Entwurf (nur auf diesem Gerät)', todo: 'Ja: Absenden nicht vergessen.', symbol: 'edit', next: 'Ihr Anliegen ist noch nicht gesendet. Erst nach dem Absenden sieht es das Praxisteam.'},
  eingereicht: {word: 'in Prüfung', todo: 'Nein, im Moment nicht. Wir melden uns.', symbol: 'clock', next: 'Das Praxisteam prüft Ihr Anliegen. Es meldet sich auf dem gewählten Weg.'},
  in_pruefung: {word: 'in Prüfung', todo: 'Nein, im Moment nicht. Wir melden uns.', symbol: 'clock', next: 'Das Praxisteam prüft Ihr Anliegen. Es meldet sich auf dem gewählten Weg.'},
  zugeordnet: {word: 'in Prüfung', todo: 'Nein, im Moment nicht. Wir melden uns.', symbol: 'clock', next: 'Das Praxisteam prüft Ihr Anliegen. Es meldet sich auf dem gewählten Weg.'},
  rueckfrage: {word: 'Rückfrage der Praxis', todo: 'Ja: Bitte beantworten Sie die Frage unten.', symbol: 'alert', next: 'Die Praxis braucht noch etwas von Ihnen. Danach geht es weiter.'},
  // Wortlaut wie der Server (docs/API.md „Nachtrag Prüfschleife 2“, Punkt 1; KI-Festlegung R12, ärztliche Freigabe ausstehend): nie „wenn es schlimmer wird“.
  eskaliert: {word: 'bei der Praxis – ersetzt keinen Anruf', todo: 'Ja: Bitte lassen Sie das heute noch ärztlich ansehen – 116 117, bei Lebensgefahr 112. Die Praxis sieht Ihre Meldung erst, wenn sie sie öffnet.', symbol: 'alert', next: 'Ihre Meldung ist bei der Praxis. Das ersetzt keinen Anruf. Sie bekommen hier keinen Terminvorschlag.'},
  termin_angefragt: {word: 'angefragt', todo: 'Nein. Sie bekommen einen Vorschlag. Der Termin gilt erst, wenn er hier „verbindlich gebucht“ heißt.', symbol: 'clock', next: 'Das Team sucht einen passenden Termin. Bis dahin ist noch kein Termin vergeben.'},
  gebucht: {word: 'verbindlich gebucht', todo: 'Nein.', symbol: 'check', next: 'Ihr Termin ist verbindlich gebucht. Das Team prüft Ihre Angaben vor dem Termin.'},
  erledigt: {word: 'erledigt', todo: 'Nein.', symbol: 'check', next: 'Ihr Anliegen ist erledigt.'},
  abgebrochen: {word: 'zurückgezogen', todo: 'Nein.', symbol: 'x', next: 'Sie haben dieses Anliegen zurückgezogen.'}
};

// Sicherheitssatz bei veränderten Beschwerden ohne Eskalation (Wortlaut des Servers, src/portal.mjs patientTodo).
export const VERAENDERT_TODO = 'Nein, im Moment nicht. Wir melden uns. Wenn es schlimmer wird, warten Sie nicht auf unsere Antwort: 116 117 oder bei Lebensgefahr 112.';
// Statuswort, „Muss ich noch etwas tun?“ und „Was passiert jetzt?“ eines Anliegens. bring: Liste „Bitte mitbringen“.
export function intakeStatus(intake, {bring = []} = {}) {
  const status = intake?.status ?? 'eingereicht';
  const base = INTAKE_STATUS[status] ?? INTAKE_STATUS.in_pruefung;
  let todo = base.todo;
  if (status === 'gebucht' && bring.length) todo = `Ja: Bitte mitbringen: ${bring.join(', ')}.`;
  if (status === 'rueckfrage') {
    const asked = (intake?.review?.team?.missing ?? intake?.requested ?? []).filter(Boolean);
    if (asked.length) todo = `Ja: Bitte senden Sie uns noch: ${asked.join(', ')}.`;
  }
  // Anliegen nach der Behandlung: ärztliche Prüfung, nie „Nachricht gesendet“ (c.13).
  if (['nach_behandlung', 'veraendert'].includes(intake?.kind) && ['eingereicht', 'in_pruefung', 'zugeordnet'].includes(status)) todo = VERAENDERT_TODO;
  const word = ['nach_behandlung', 'veraendert'].includes(intake?.kind) && ['eingereicht', 'in_pruefung', 'zugeordnet'].includes(status) ? 'in Prüfung durch den Arzt' : base.word;
  return {status, word, todo, symbol: base.symbol, next: base.next};
}

// Termine: „verbindlich gebucht“, „abgesagt“; Anfragen: „angefragt“ / „in Prüfung“.
export function appointmentStatus(appointment) {
  const s = appointment?.status;
  if (s === 'cancelled' || s === 'abgesagt') return {word: 'abgesagt', symbol: 'x', todo: 'Wenn Sie einen neuen Termin möchten: Termin wegen Beschwerden.'};
  if (s === 'completed' || s === 'stattgefunden' || s === 'done') return {word: 'stattgefunden', symbol: 'check', todo: 'Nein.'};
  if (s === 'aftercare') return {word: 'stattgefunden, in Nachsorge', symbol: 'check', todo: 'Nein.'};
  if (['arrived', 'preparing', 'ready', 'in_consultation'].includes(s)) return {word: 'heute in der Praxis', symbol: 'clock', todo: 'Nein.'};
  if (s === 'requested' || s === 'angefragt' || s === 'open') return {word: 'angefragt', symbol: 'clock', todo: 'Nein. Sie bekommen einen Vorschlag.'};
  if (s === 'waitlist' || s === 'in_pruefung') return {word: 'in Prüfung', symbol: 'clock', todo: 'Nein, im Moment nicht. Wir melden uns.'};
  return {word: 'verbindlich gebucht', symbol: 'check', todo: 'Ja: Bitte bringen Sie Ihre Unterlagen mit.'};
}

// Künftiger, verbindlich gebuchter Termin (nur er kann vorbereitet werden und gilt als „Nächster Termin“).
export const isUpcomingBooked = (appointment, today = '') => appointment?.status === 'booked' && String(appointment?.date ?? '') >= String(today ?? '');

// Rohe Statuswörter des Servers, die auf der Patientenseite nicht erscheinen sollen, werden übersetzt.
export function patientWord(word) {
  const map = {'wird vorrangig geprüft': 'bei der Praxis – ersetzt keinen Anruf', 'dringend an das Team weitergegeben': 'bei der Praxis – ersetzt keinen Anruf', eskaliert: 'bei der Praxis – ersetzt keinen Anruf', eingereicht: 'in Prüfung', booked: 'verbindlich gebucht', cancelled: 'abgesagt'};
  return map[word] ?? word;
}

// ---------------------------------------------------------------- Terminarten in Patientenwortlaut (c.12)

const TYPE_WORDS = {initial: 'Erster Termin bei uns', followup: 'Kontrolltermin', findings: 'Besprechung von Untersuchungsergebnissen', video: 'Termin per Video',
  postop: 'Kontrolle nach einer Operation', eswt: 'Folgetermin Stoßwellenbehandlung', injection: 'Folgetermin Spritzenbehandlung'};
const TYPE_LABEL_WORDS = {Erstvorstellung: 'initial', Verlaufskontrolle: 'followup', 'Befundgespräch': 'findings', Videosprechstunde: 'video', 'Postoperative Kontrolle': 'postop'};
export function typeWord(typeIdOrLabel) {
  if (!typeIdOrLabel) return 'Termin';
  if (TYPE_WORDS[typeIdOrLabel]) return TYPE_WORDS[typeIdOrLabel];
  const id = TYPE_LABEL_WORDS[typeIdOrLabel];
  if (id) return TYPE_WORDS[id];
  if (/^ESWT/i.test(typeIdOrLabel)) return TYPE_WORDS.eswt;
  if (/^Injektion/i.test(typeIdOrLabel)) return TYPE_WORDS.injection;
  return typeIdOrLabel;
}

// Fachwörter aus Seed-Texten in Patientenwortlaut (Vorbereitungslisten, Briefe bleiben unverändert).
const PLAIN = [[/Thromboseprophylaxe/g, 'Mittel gegen Blutgerinnsel'], [/Belastungsvorgabe/g, 'erlaubte Belastung'], [/Arbeitsunfähigkeit/g, 'Krankschreibung'],
  [/OP-Bericht/g, 'Bericht der Operation'], [/Entlassbrief/g, 'Entlassbrief der Klinik'], [/Gerinnungshemmung/g, 'Mittel gegen Blutgerinnsel'], [/Arztbrief/g, 'Brief der Praxis']];
export function plainWords(text) {
  let out = String(text ?? '');
  for (const [pattern, word] of PLAIN) out = out.replace(pattern, word);
  return out.replace(/Entlassbrief der Klinik der Klinik/g, 'Entlassbrief der Klinik');
}

// ---------------------------------------------------------------- Felder und „Warum fragen wir das?“ (c.5)

// Verbindliche Warum-Texte der Spezifikation; sonst gilt der Text des Servers (question.why bzw. PORTAL_FIELDS).
export const WHY = Object.freeze({
  'concern.side': 'Damit wir die richtige Seite untersuchen und Ihre Unterlagen richtig zuordnen.',
  'concern.since': 'Das hilft, die Dauer des Termins und die Vorbereitung zu planen.',
  'identity.birthDate': 'Damit wir Sie nicht mit einer anderen Person verwechseln.',
  'identity.insurance': 'Davon hängt ab, welche Termine Sie direkt buchen können und was Sie mitbringen müssen. Kosten sagen wir Ihnen vorher.',
  'identity.accident': 'Bei Unfällen gelten oft andere Abläufe. Das Team prüft das gesondert.',
  'identity.contact.preference': 'Falls wir eine Frage haben oder sich am Termin etwas ändert.',
  'concern.medications': 'Manche Untersuchungen oder Spritzen hängen davon ab. Der Arzt bespricht das mit Ihnen.',
  'concern.urgentSigns': 'Bei diesen Anzeichen sollte schnell jemand draufschauen. Wir geben Ihr Anliegen dann sofort weiter.'
});
// Review PR2-3/PR2-4 (R10, Schleife 2): In der Terminvorbereitung gilt der eigene Warum-Text des Servers (prepWhy) vor dem Buchungstext.
export const whyText = (field, serverWhy, prepWhy = null) => prepWhy ?? WHY[field] ?? serverWhy ?? 'Das hilft dem Praxisteam bei der Vorbereitung.';

// Kurzname eines Felds für data-fk (pt-field-<name>, pt-why-<name>, pt-unknown-<name>) laut Spezifikation (e).
const FIELD_KEYS = {'identity.contact.preference': 'contact', 'identity.contact.phone': 'phone', 'concern.urgentSigns': 'urgent'};
export const fieldKey = field => FIELD_KEYS[field] ?? String(field).split('.').pop();

const o = (value, label) => ({value, label});
// Rückfall, falls /src/portal.mjs nicht geladen werden kann: nur die Felder der festen Schritte. Werte laut Vertrag.
export const FALLBACK_FIELDS = Object.freeze({
  'identity.returning': {short: 'Schon bei uns in Behandlung', label: 'Waren Sie schon einmal bei uns in Behandlung?', type: 'enum', options: [o('ja', 'Ja'), o('nein', 'Nein')]},
  // Runde 8 (O3): Rückfall mit denselben Werten wie src/portal-rules.mjs (KI-Festlegung R8); verbindlich ist der Server.
  'concern.urgentSigns': {short: 'Warnzeichen heute', label: 'Trifft heute etwas davon zu?', type: 'multi', note: 'Demo-Wortlaut, ärztlich noch nicht freigegeben.', options: [
    o('atemnot_brust', 'Atemnot, Schmerzen oder Druck in der Brust'),
    o('blase_darm', 'Seit Kurzem: Sie können kein Wasser lassen, verlieren ungewollt Urin oder Stuhl, oder Po, Innenseite der Oberschenkel oder Intimbereich fühlen sich taub an'),
    o('taubheit_laehmung', 'Seit Kurzem (Stunden oder wenige Tage): Arm, Hand, Bein oder Fuß ist plötzlich deutlich schwächer oder lässt sich nicht mehr bewegen, oder beide Beine werden taub'),
    o('durchblutung', 'Finger oder Zehen sind blass, blau oder kalt und fühlen sich taub an – besonders nach einer Verletzung oder unter Gips, Schiene oder Verband'),
    o('druck_nach_verletzung', 'Nach einer Verletzung oder unter Gips oder Schiene: Die Schmerzen werden immer stärker, auch in Ruhe und trotz Schmerzmittel, und die Haut ist prall und gespannt'),
    o('fehlstellung_offen', 'Nach einem Sturz oder Unfall: Arm oder Bein steht schief, ein Gelenk ist herausgesprungen, oder über der Verletzung ist eine offene Wunde'),
    o('blutung', 'Starke Blutung, die nicht aufhört'),
    o('bein_dick_warm', 'Ein Bein oder eine Wade ist seit Kurzem dicker als das andere und fühlt sich warm, gespannt oder schmerzhaft an – vor allem nach einer Operation, mit Gips oder Schiene, nach Bettlägerigkeit oder einer langen Reise'),
    o('fieber', 'Fieber ab 38 °C (gemessen) oder Schüttelfrost – zusammen mit Ihren Gelenk- oder Rückenbeschwerden'),
    o('nach_eingriff_gelenk', 'In den letzten 6 Wochen eine Spritze ins Gelenk oder eine Operation: Die Stelle wird dicker, heißer oder röter, die Wunde nässt oder eitert, oder Fieber kommt dazu'),
    o('verletzung_gelenk', 'Nach einem Sturz oder Unfall in den letzten Tagen: Das Gelenk ist sofort dick geworden, lässt sich nicht mehr strecken oder beugen, oder Sie können nicht auftreten bzw. den Arm nicht benutzen'),
    o('starke_schmerzen', 'Plötzlich sehr starke Schmerzen, ganz anders als Ihre bisherigen Beschwerden, die auch in Ruhe und mit Schmerzmittel nicht nachlassen'),
    o('kind_belastet_nicht', 'Ihr Kind kann seit heute oder gestern plötzlich nicht mehr auftreten oder ein Bein nicht belasten – auch ohne Unfall und ohne Fieber'),
    o('kind_hinken_fieber', 'Ihr Kind hinkt plötzlich, will ein Bein nicht belasten oder einen Arm nicht bewegen – und hat Fieber oder wirkt krank'), o('keine', 'Nein, heute nichts davon')]},
  'concern.region': {short: 'Körperstelle', label: 'Wo haben Sie Beschwerden?', type: 'enum', options: [o('Knie', 'Knie'), o('Schulter', 'Schulter'), o('Hüfte', 'Hüfte'), o('Ellenbogen', 'Ellenbogen'), o('Hand/Handgelenk', 'Hand oder Handgelenk'), o('Fuß/Sprunggelenk', 'Fuß oder Sprunggelenk'), o('Rücken', 'Rücken'), o('Nacken', 'Nacken'), o('andere Stelle', 'Eine andere Stelle')]},
  'concern.side': {short: 'Seite', label: 'Welche Seite ist betroffen?', type: 'enum', options: [o('links', 'Links'), o('rechts', 'Rechts'), o('beidseits', 'Beide')]},
  'concern.since': {short: 'Seit wann', label: 'Seit wann haben Sie die Beschwerden?', type: 'enum', options: [o('heute_gestern', 'Seit heute oder gestern'), o('tage', 'Seit einigen Tagen'), o('wochen', 'Seit einigen Wochen'), o('monate', 'Seit einigen Monaten'), o('laenger', 'Länger')]},
  'concern.text': {short: 'Beschreibung in eigenen Worten', label: 'Beschreiben Sie Ihr Anliegen kurz in eigenen Worten.', type: 'text', max: MAX_TEXT},
  'concern.topic': {short: 'Thema', label: 'Worum geht es?', type: 'enum', options: [o('termin', 'Termin'), o('unterlagen', 'Unterlagen'), o('rechnung', 'Rechnung'), o('sonstiges', 'Sonstiges')]},
  'identity.name': {short: 'Name', label: 'Wie heißen Sie (Vor- und Nachname)?', type: 'text', max: 80},
  'identity.birthDate': {short: 'Geburtsdatum', label: 'Wann sind Sie geboren?', type: 'date'},
  'identity.insurance': {short: 'Versicherung', label: 'Wie sind Sie versichert?', type: 'enum', options: [o('GKV', 'Gesetzlich versichert'), o('PKV', 'Privat versichert'), o('selbstzahler', 'Ich zahle selbst'), o('unklar', 'Weiß ich nicht / bin mir unsicher')]},
  'identity.accident': {short: 'Unfall', label: 'Hängen die Beschwerden mit einem Unfall zusammen?', type: 'enum', options: [o('nein', 'Nein'), o('ja', 'Ja, bei der Arbeit, auf dem Arbeitsweg oder in Schule oder Kita'), o('anderer', 'Ja, anderer Unfall'), o('unklar', 'Unsicher')]},
  'identity.contact.preference': {short: 'So erreichen wir Sie', label: 'Wie möchten Sie von uns hören?', type: 'enum', options: [o('rueckruf', 'Rückruf durch die Praxis'), o('portal', 'Nur über diese Seite')]},
  'identity.contact.phone': {short: 'Rufnummer für den Rückruf', label: 'Unter welcher Nummer erreichen wir Sie?', type: 'phone', max: 30},
  'identity.accidentDate': {short: 'Datum des Unfalls', label: 'Wann war der Unfall?', type: 'date'},
  // Wortlaut wie src/portal.mjs (S2, Unfallfrage U5 „Arbeits- oder Wegeunfall“); Optionen unverändert.
  'identity.accidentPlace': {short: 'Ort des Unfalls', label: 'War es ein Arbeits-, Wege- oder Schulunfall? Wo ist es passiert?', why: 'Nach Unfällen bei der Arbeit, auf dem Arbeitsweg oder in Schule, Kita oder Uni gelten besondere Abläufe.', type: 'enum', options: [o('arbeit', 'Bei der Arbeit'), o('arbeitsweg', 'Auf dem Weg zur oder von der Arbeit, Schule, Kita oder Uni'), o('schule_kita', 'In Schule, Kita oder Uni'), o('ehrenamt', 'Bei einer ehrenamtlichen Tätigkeit oder einer Hilfeleistung'), o('anderswo', 'Woanders (z. B. zu Hause, beim Sport in der Freizeit)')]},
  'identity.accidentEmployer': {short: 'Arbeitgeber, Schule oder Kita', label: 'Wo arbeiten Sie bzw. welche Schule oder Kita ist es? (falls bekannt)', type: 'text', max: 80},
  'concern.backSigns': {short: 'Zusatzfragen Rücken/Nacken', label: 'Trifft etwas davon auf Sie zu?', type: 'multi', note: 'Demo-Wortlaut, ärztlich noch nicht freigegeben.', options: [
    o('krebs', 'Ich habe oder hatte eine Krebserkrankung'), o('gewichtsverlust', 'Ich habe in den letzten Monaten ungewollt deutlich abgenommen'), o('nachtschmerz', 'Die Schmerzen wecken mich nachts und werden im Liegen nicht besser'),
    o('kortison', 'Ich nehme seit Längerem Kortison (Tabletten oder Spritzen)'), o('osteoporose', 'Ich habe Osteoporose (Knochenschwund)'), o('abwehr', 'Ich nehme Medikamente, die die Abwehr schwächen, oder habe eine solche Erkrankung'),
    o('wirbelsaeulen_op', 'Ich bin schon einmal an der Wirbelsäule operiert worden'),
    // R11 (P11-3): Kinderliste ohne Rückenbezug (nur im Kinderpfad angeboten).
    o('krank_schlapp', 'Wirkt in letzter Zeit oft krank, müde oder schlapp'), o('blaue_flecken', 'Hat blaue Flecken ohne erkennbaren Grund'), o('keine', 'Nein, nichts davon')]},
  'concern.priorExams': {short: 'Frühere Untersuchungen', label: 'Wurden schon Bilder oder Untersuchungen gemacht?', type: 'multi', options: [o('roentgen', 'Röntgen'), o('mrt', 'MRT'), o('ct', 'CT'), o('ultraschall', 'Ultraschall'), o('keine', 'Nein, noch keine')]}
});
const PERSON = ['identity.name', 'identity.birthDate', 'identity.insurance', 'identity.accident', 'identity.contact.preference'];
const CONTACT = ['identity.name', 'identity.birthDate', 'identity.contact.preference'];
// Pflichtfelder je Art (Rückfall; verbindlich ist KIND_FIELDS aus /src/portal.mjs bzw. extra.next).
export const FALLBACK_CORE = Object.freeze({
  beschwerden: ['identity.returning', 'concern.region', 'concern.side', 'concern.since', 'concern.urgentSigns', ...PERSON],
  vorbereiten: ['concern.urgentSigns', 'concern.medications', 'concern.allergies', 'concern.conditions'],
  unterlagen: [...CONTACT, 'concern.priorExams'],
  frage: [...CONTACT, 'concern.text'],
  veraendert: ['concern.urgentSigns', 'concern.text', 'concern.since', 'concern.region', 'concern.side', ...CONTACT],
  folgetermin: [...CONTACT, 'identity.insurance']
});
// Bei Dringlichkeit genügen Name, Geburtsdatum, Kontaktweg und Rufnummer (Server: ESCALATION_CORE; die Rufnummer ist Pflicht,
// auch beim Kontaktweg „Nur über diese Seite“, sonst kann das Team nicht anrufen).
export const ESCALATION_CORE = Object.freeze(['identity.name', 'identity.birthDate', 'identity.contact.preference', 'identity.contact.phone']);
export const escalationFields = ({loggedIn = false} = {}) => ESCALATION_CORE.filter(f => !(loggedIn && ['identity.name', 'identity.birthDate'].includes(f)));
export const ESCALATION_PHONE_NOTE = 'Ohne Rufnummer können wir Sie nicht erreichen.';
// Felder, die ohne Wahl „weiß ich nicht“ nicht erlauben (Name und Geburtsdatum für eine Buchung, c.1 Punkt 5).
export const NO_UNKNOWN = Object.freeze(['identity.name', 'identity.birthDate', 'identity.contact.preference', 'identity.contact.phone', 'concern.topic']);

export const PAIRED_REGIONS = Object.freeze(['Knie', 'Schulter', 'Hüfte', 'Ellenbogen', 'Hand/Handgelenk', 'Fuß/Sprunggelenk']);
export const needsSide = region => !region || region === UNKNOWN || PAIRED_REGIONS.includes(region);

export function fieldDef(fields, field) {
  return fields?.[field] ?? FALLBACK_FIELDS[field] ?? null;
}
export function optionLabel(field, value, fields = null) {
  if (value === UNKNOWN) return 'weiß ich nicht';
  return fieldDef(fields, field)?.options?.find(x => x.value === value)?.label ?? String(value ?? '');
}

// Antwort für die Übersicht: „weiß ich nicht“ statt leer, Listen mit Komma.
export function answerText(field, value, {unknown = [], fields = null} = {}) {
  if (unknown.includes(field) || value === UNKNOWN) return 'weiß ich nicht';
  if (value === null || value === undefined || value === '') return 'nicht angegeben';
  if (Array.isArray(value)) return value.length ? value.map(v => optionLabel(field, v, fields)).join(', ') : 'nicht angegeben';
  if (typeof value === 'object' && 'state' in value) {
    if (value.state === UNKNOWN) return 'weiß ich nicht';
    if (value.state === 'keine') return 'Nein';
    return value.text ? `Ja: ${value.text}` : 'Ja';
  }
  if (field === 'identity.birthDate' || field === 'identity.accidentDate') return germanDate(value);
  if (fieldDef(fields, field)?.type === 'enum') return optionLabel(field, value, fields);
  return String(value);
}

// ---------------------------------------------------------------- Dringlichkeit (c.7)

export const URGENT_FIELD = 'concern.urgentSigns';
export const URGENT_NOTE = 'Liste und Wortlaut sind ein Demo-Vorschlag und fachlich zu prüfen.';
export const ESCALATION_TEXT = 'Was Sie angegeben haben, sollte schnell angesehen werden. Bei Lebensgefahr rufen Sie sofort 112. Außerhalb der Sprechzeiten: ärztlicher Bereitschaftsdienst 116 117. Während der Sprechzeiten: Kommen Sie bei starken Beschwerden direkt in die Praxis oder in eine Notaufnahme.';
// Wert der Warnzeichen-Frage: Liste von Codes, ['keine'] oder 'unbekannt'.
export const isUrgentValue = value => Array.isArray(value) && value.some(code => code !== 'keine');
export const isUrgentUnknown = (value, unknown = []) => value === UNKNOWN || unknown.includes(URGENT_FIELD);
// Auswahl einer Warnzeichen-Option: „Nein, nichts davon“ schließt die anderen aus und umgekehrt.
export function toggleUrgent(current, code, checked) {
  const list = Array.isArray(current) ? current.filter(c => c !== 'keine') : [];
  if (code === 'keine') return checked ? ['keine'] : [];
  const next = checked ? [...new Set([...list, code])] : list.filter(c => c !== code);
  return next;
}

// Wörter, die nie auf der Patientenseite stehen (keine Entwarnung, keine Diagnose; c.1 Punkt 6).
export const FORBIDDEN_PHRASES = Object.freeze(['nicht dringend', 'unbedenklich', 'kein notfall', 'keine sorge', 'kein grund zur sorge', 'diagnose', 'sie brauchen keinen termin']);
export const forbiddenIn = text => FORBIDDEN_PHRASES.filter(p => String(text ?? '').toLocaleLowerCase('de-DE').includes(p));

// Hinweis Startseite: Anliegen nur für die eigene Person (Praxisentscheidung offen, Demo-Hinweis).
export const OWN_CONCERN_TEXT = 'Diese Seite ist für Ihr eigenes Anliegen. Für Kinder oder Angehörige rufen Sie bitte an.';

// ---------------------------------------------------------------- Arten, Schritte und Fortschritt (c.3, c.4)

// Kachel (data-fk pt-action-<tile>) → Art laut Vertrag (src/portal-rules.mjs kinds).
export const TILES = Object.freeze([
  {tile: 'termin', kind: 'beschwerden', title: 'Termin wegen Beschwerden', sub: 'Für neue oder wiederkehrende Beschwerden. Auch wenn Sie noch nie bei uns waren.', icon: 'calendar'},
  {tile: 'vorbereiten', kind: 'vorbereiten', title: 'Termin vorbereiten', sub: 'Sie haben schon einen Termin? Hier beantworten Sie Fragen vorab.', icon: 'tasks', session: true},
  {tile: 'unterlagen', kind: 'unterlagen', title: 'Unterlagen senden', sub: 'Zum Beispiel Bericht vom MRT, Überweisung, Entlassbrief.', icon: 'doc'},
  {tile: 'rueckfrage', kind: 'frage', title: 'Frage an die Praxis', sub: 'Zu Terminen, Unterlagen oder Abläufen. Nicht für Beschwerden.', icon: 'info'},
  {tile: 'nach_behandlung', kind: 'veraendert', title: 'Beschwerden haben sich verändert', sub: 'Nach einer Behandlung bei uns ist etwas neu oder schlimmer. Der Arzt sieht sich das an.', icon: 'stethoscope'}
]);
export const kindOfTile = tile => TILES.find(t => t.tile === tile)?.kind ?? null;
export const tileOfKind = kind => TILES.find(t => t.kind === kind)?.tile ?? null;

const STEP_TITLES = {start: 'Worum geht es?', warnzeichen: 'Zuerst: Warnzeichen', beschwerden: 'Ihre Beschwerden', person: 'Zu Ihrer Person', fragen: 'Noch ein paar Fragen', unterlagen: 'Unterlagen', pruefen: 'Bitte prüfen', frage: 'Ihre Frage', veraenderung: 'Was hat sich verändert?'};
const STEP_SHORT = {warnzeichen: 'Warnzeichen', beschwerden: 'Beschwerden', person: 'Person', fragen: 'Fragen', unterlagen: 'Unterlagen', pruefen: 'Prüfen', frage: 'Frage', veraenderung: 'Veränderung'};
export const stepTitle = key => STEP_TITLES[key] ?? key;
export const stepShort = key => STEP_SHORT[key] ?? key;
// Feste Felder je Schritt; „fragen“ zeigt alle übrigen Fragen aus extra.next.
export const STEP_FIELDS = Object.freeze({
  start: ['identity.returning'],
  // Runde 6 (Bestand B14): Warnzeichen auf eigener, kurzer Seite vor der Körperkarte; die Karte steht dann oben.
  warnzeichen: ['concern.urgentSigns'],
  beschwerden: ['concern.region', 'concern.side', 'concern.since', 'concern.text', 'concern.locations'],
  veraenderung: ['concern.urgentSigns', 'concern.region', 'concern.side', 'concern.since', 'concern.text', 'concern.locations'],
  person: ['identity.name', 'identity.birthDate', 'identity.insurance', 'identity.accident', 'identity.contact.preference', 'identity.contact.phone'],
  frage: ['concern.topic', 'concern.text'],
  unterlagen: []
});
export const SUMMARY_BLOCKS = Object.freeze({warnzeichen: 'beschwerden', beschwerden: 'beschwerden', veraenderung: 'beschwerden', person: 'person', fragen: 'fragen', unterlagen: 'unterlagen', frage: 'fragen'});

// Schritte je Art. „start“ (Schritt 0) zählt nicht mit; „fragen“ entfällt ohne Fragen.
export function stepsFor(kind, {loggedIn = false, hasQuestions = true} = {}) {
  let steps;
  switch (kind) {
    case 'unterlagen': steps = ['person', 'unterlagen', 'fragen', 'pruefen']; break;
    case 'frage': steps = ['person', 'frage', 'pruefen']; break;
    case 'veraendert': steps = ['veraenderung', 'person', 'fragen', 'pruefen']; break;
    case 'vorbereiten': steps = ['fragen', 'pruefen']; break;
    case 'folgetermin': steps = ['person', 'fragen', 'pruefen']; break;
    default: steps = ['warnzeichen', 'beschwerden', 'person', 'fragen', 'unterlagen', 'pruefen'];
  }
  if (!hasQuestions) steps = steps.filter(s => s !== 'fragen');
  void loggedIn;
  return steps;
}
export const needsStartQuestion = (kind, {loggedIn = false} = {}) => kind === 'beschwerden' && !loggedIn;

// Felder eines Schritts für eine Art (Person: nur, was die Art verlangt; Rufnummer nur beim Rückruf; Seite nur bei paariger Stelle).
export function fieldsOfStep(step, kind, values = {}, {core = null} = {}) {
  const required = core ?? FALLBACK_CORE[kind] ?? FALLBACK_CORE.beschwerden;
  let list = STEP_FIELDS[step] ?? [];
  if (step === 'person') list = list.filter(f => required.includes(f) || (f === 'identity.contact.phone' && values['identity.contact.preference'] === 'rueckruf'));
  if (step === 'veraenderung' || step === 'beschwerden') list = list.filter(f => f === 'concern.text' || f === 'concern.locations' || required.includes(f));
  if (step === 'unterlagen' && required.includes('concern.priorExams')) list = ['concern.priorExams'];
  // Mit markierten Stellen leitet der Server Körperstelle und Seite ab; sie werden nicht noch einmal gefragt.
  if (hasLocations(values)) list = list.filter(f => f !== 'concern.region' && f !== 'concern.side');
  return list.filter(f => f !== 'concern.side' || needsSide(values['concern.region']));
}

// Fortschritt: „Schritt 2 von 5: Zu Ihrer Person“ und Liste „1 Beschwerden · 2 Person …“.
export function progress(steps, current) {
  const index = steps.indexOf(current);
  const total = steps.length;
  const n = index < 0 ? 0 : index + 1;
  return {n, total, percent: total ? Math.round((n / total) * 100) : 0, text: n ? `Schritt ${n} von ${total}: ${stepTitle(current)}` : stepTitle(current),
    list: steps.map((s, i) => `${i + 1} ${stepShort(s)}`).join(' · ')};
}

// ---------------------------------------------------------------- Angaben prüfen (Validierung beim „Weiter“)

export function germanDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  return m ? `${m[3]}.${m[2]}.${m[1]}` : String(iso ?? '');
}
const WEEKDAY = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
export function shortDay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!m) return String(iso ?? '');
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return `${WEEKDAY[d.getUTCDay()]} ${m[3]}.${m[2]}.`;
}
export const weekdayCode = iso => ['so', 'mo', 'di', 'mi', 'do', 'fr', 'sa'][new Date(`${iso}T12:00:00Z`).getUTCDay()];

// Geburtsdatum aus drei Feldern (TT, MM, JJJJ). Ergebnis {iso} oder {error}.
export function parseBirth(day, month, year, {today = null} = {}) {
  const d = String(day ?? '').trim(); const m = String(month ?? '').trim(); const y = String(year ?? '').trim();
  if (!d && !m && !y) return {error: 'leer'};
  if (!/^\d{1,2}$/.test(d) || !/^\d{1,2}$/.test(m) || !/^\d{4}$/.test(y)) return {error: 'format'};
  const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso || iso < '1900-01-01') return {error: 'format'};
  if (today && iso > today) return {error: 'zukunft'};
  return {iso};
}
export function splitBirth(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  return m ? {day: m[3], month: m[2], year: m[1]} : {day: '', month: '', year: ''};
}

const PHONE = /^[+0-9 ()/-]{5,30}$/;
// Fehlertexte (c.4): sagen, was zu tun ist.
export const FIELD_ERRORS = Object.freeze({
  'identity.name': 'Bitte geben Sie Ihren Vor- und Nachnamen an.',
  'identity.birthDate': 'Bitte geben Sie Ihr Geburtsdatum an. Ohne Geburtsdatum können wir Sie nicht sicher zuordnen. Wenn Sie keinen Termin buchen möchten, wählen Sie später „Nur Anliegen senden“.',
  'identity.birthDate.format': 'Bitte geben Sie das Geburtsdatum als Tag, Monat und Jahr ein, zum Beispiel 14, 03 und 1987.',
  'identity.birthDate.zukunft': 'Das Geburtsdatum liegt in der Zukunft. Bitte prüfen Sie die Jahreszahl.',
  'identity.insurance': 'Bitte wählen Sie, wie Sie versichert sind. Wenn Sie unsicher sind, wählen Sie „Weiß ich nicht“.',
  'identity.accident': 'Bitte wählen Sie, ob ein Unfall der Grund ist. Wenn Sie unsicher sind, wählen Sie „Weiß ich nicht“.',
  'identity.contact.preference': 'Bitte wählen Sie, wie wir Sie erreichen können.',
  'identity.contact.phone': 'Bitte geben Sie eine Rufnummer aus Ziffern an, zum Beispiel 0000 000000. Oder wählen Sie „Nur über diese Seite“.',
  'identity.contact.phone.urgent': 'Bitte geben Sie eine Rufnummer aus Ziffern an, zum Beispiel 0000 000000. Ohne Rufnummer können wir Sie nicht erreichen.',
  'identity.returning': 'Bitte wählen Sie, ob Sie schon bei uns waren. Wenn Sie unsicher sind, wählen Sie „Weiß ich nicht“.',
  'concern.region': 'Bitte zeigen Sie auf der Figur, wo Sie Beschwerden haben, oder wählen Sie eine Körperstelle. Passt nichts, wählen Sie „Eine andere Stelle“.',
  'concern.side': 'Bitte wählen Sie die Seite oder „Weiß ich nicht“.',
  'concern.since': 'Bitte wählen Sie, seit wann Sie die Beschwerden haben, oder „Weiß ich nicht“.',
  'concern.urgentSigns': 'Bitte beantworten Sie die Frage „Trifft heute etwas davon zu?“. Sie können auch „Weiß ich nicht“ wählen.',
  'concern.text': 'Bitte schreiben Sie kurz, worum es geht (höchstens 600 Zeichen).',
  'concern.topic': 'Bitte wählen Sie ein Thema.',
  'concern.priorExams': 'Bitte wählen Sie, welche Unterlagen Sie haben, oder „Weiß ich nicht“.',
  'concern.locations': 'Bitte wählen Sie, welche Stelle Ihre Hauptbeschwerde ist.',
  'concern.locations.confirm': 'Bitte bestätigen Sie jede markierte Stelle mit „Ja, passt“ oder ändern Sie sie.',
  'identity.accidentDate': 'Bitte geben Sie das Datum des Unfalls an oder wählen Sie „Weiß ich nicht“.',
  question: 'Bitte schreiben Sie Ihre Frage (höchstens 400 Zeichen).'
});
export const errorFor = field => FIELD_ERRORS[field] ?? 'Bitte beantworten Sie diese Frage oder wählen Sie „Weiß ich nicht“.';

export function hasAnswer(values, field) {
  if ((values.unknown ?? []).includes(field)) return true;
  if (values.states?.[field]) return true;
  if (field === 'identity.birthDate') return Boolean(parseBirth(values.birthDay, values.birthMonth, values.birthYear).iso) || Boolean(values[field]);
  const v = values[field];
  if (Array.isArray(v)) return v.length > 0;
  if (v && typeof v === 'object') return Boolean(v.state);
  return v !== undefined && v !== null && String(v).trim() !== '';
}

// Werte eines Schritts prüfen. required: Pflichtfelder (Server KIND_FIELDS bzw. extra.next ohne followUp).
// phoneRequired: Rufnummer unabhängig vom Kontaktweg nötig (Dringlichkeit).
export function validateFields(fields, values, {required = [], today = null, maxText = MAX_TEXT, phoneRequired = false} = {}) {
  const errors = [];
  for (const field of fields) {
    if (field === 'identity.birthDate') {
      const birth = parseBirth(values.birthDay, values.birthMonth, values.birthYear, {today});
      if (birth.iso || (!values.birthDay && !values.birthMonth && !values.birthYear && values[field])) continue;
      if (birth.error === 'leer' && !required.includes(field)) continue;
      errors.push({field, text: FIELD_ERRORS[birth.error === 'format' ? 'identity.birthDate.format' : birth.error === 'zukunft' ? 'identity.birthDate.zukunft' : 'identity.birthDate']});
      continue;
    }
    if (field === 'identity.contact.phone') {
      if ((phoneRequired || values['identity.contact.preference'] === 'rueckruf') && !PHONE.test(String(values[field] ?? '').trim())) errors.push({field, text: FIELD_ERRORS[phoneRequired ? 'identity.contact.phone.urgent' : field]});
      continue;
    }
    if (field === 'concern.text' && String(values[field] ?? '').length > maxText) { errors.push({field, text: errorFor(field)}); continue; }
    // Mehrere Stellen: genau eine Hauptbeschwerde (der Server meldet sonst „Hauptbeschwerde auswählen“).
    if (field === 'concern.locations') {
      if (needsMain(values[field]) && !values.states?.[field]) errors.push({field, text: FIELD_ERRORS['concern.locations']});
      // Jede Stelle bestätigt der Patient (Seite und Region im Satz), bevor es weitergeht (Runde 6).
      else if (Array.isArray(values[field]) && unconfirmedLocations(values[field]).length) errors.push({field, text: FIELD_ERRORS['concern.locations.confirm']});
      continue;
    }
    // „Die Stelle ist schwer zu beschreiben“ bzw. „Weiß ich nicht“ an der Körperkarte beantwortet auch Körperstelle und Seite
    // (Server: isAnswered; Patientenreview R5P-2). Kein Pflichtfehler, solange keine eigene Körperstelle gewählt ist.
    if ((field === 'concern.region' || field === 'concern.side') && locationsOpen(values) && !hasAnswer(values, 'concern.region')) continue;
    if (required.includes(field) && !hasAnswer(values, field)) errors.push({field, text: errorFor(field)});
  }
  return errors;
}

// Flacher Patch für updateIntake (nur Vertragsfelder; „weiß ich nicht“ → 'unbekannt'). Unveränderte Felder
// (gleich dem Serverstand) werden weggelassen.
export function patchOf(fields, values, {server = null} = {}) {
  const patch = {};
  const unknown = values.unknown ?? [];
  for (const field of fields) {
    let value;
    if (values.states?.[field]) value = values.states[field];
    else if (unknown.includes(field)) value = UNKNOWN;
    else if (field === 'concern.locations') value = Array.isArray(values[field]) ? cleanLocations(values[field]) : values[field];
    else if (field === 'identity.birthDate') value = parseBirth(values.birthDay, values.birthMonth, values.birthYear).iso ?? values[field];
    else value = values[field];
    if (value === undefined || value === null || value === '' || (Array.isArray(value) && !value.length)) continue;
    if (typeof value === 'string' && field !== 'identity.contact.phone') value = value.trim();
    if (server && JSON.stringify(server[field]) === JSON.stringify(value)) continue;
    patch[field] = value;
  }
  return patch;
}

// Werte aus einem Vorgang des Servers (für Vorbelegung, Wiederherstellung und Übersicht).
export function valuesFromIntake(intake) {
  const values = {unknown: [...(intake?.concern?.unknown ?? [])]};
  const id = intake?.identity ?? {};
  const c = intake?.concern ?? {};
  const set = (field, value) => { if (value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && !value.length)) values[field] = value; };
  set('identity.name', id.name); set('identity.birthDate', id.birthDate); set('identity.insurance', id.insurance); set('identity.accident', id.accident);
  set('identity.returning', id.returning); set('identity.accidentDate', id.accidentDate); set('identity.accidentPlace', id.accidentPlace); set('identity.accidentEmployer', id.accidentEmployer);
  set('identity.contact.preference', id.contact?.preference); set('identity.contact.phone', id.contact?.phone);
  for (const key of ['region', 'side', 'since', 'text', 'topic', 'course', 'impairment', 'priorExams', 'priorTreatments', 'medications', 'allergies', 'conditions', 'urgentSigns', 'backSigns',
    'activities', 'triggers', 'observations', 'stiffnessDuration', 'relief', 'onset', 'frequency', 'intensity', 'goal']) set(`concern.${key}`, c[key]);
  if (Array.isArray(c.locations) && c.locations.length) values['concern.locations'] = cleanLocations(c.locations);
  const states = Object.fromEntries(Object.entries(c.answerStates ?? {}).filter(([, v]) => v));
  if (Object.keys(states).length) values.states = states;
  if (values['identity.birthDate']) Object.assign(values, Object.fromEntries(Object.entries(splitBirth(values['identity.birthDate'])).map(([k, v]) => [`birth${k[0].toUpperCase()}${k.slice(1)}`, v])));
  return values;
}

// ---------------------------------------------------------------- Weg je Versicherung (c.6)

export const PATH_TEXT = Object.freeze({
  gkv: {hint: 'Bitte bringen Sie Ihre Versichertenkarte mit. Was Sie sonst mitbringen sollten, zeigen wir Ihnen vor dem Absenden.'},
  pkv: {hint: 'Die Rechnung bekommen Sie von der Praxis. Ob und wie viel Ihre Versicherung erstattet, können wir nicht zusagen.',
    consent: 'Ich habe gelesen, dass ich eine Rechnung bekomme und die Erstattung nicht zugesagt ist.', alternative: 'Ich möchte erst mit der Praxis sprechen'},
  selbstzahler: {hint: 'Die Kosten tragen Sie selbst. Wie hoch sie sind, sagt Ihnen das Team vor dem Termin. In dieser Demo sind keine Preise hinterlegt.',
    consent: 'Ich möchte einen Termin als Selbstzahler. Die Kosten erfahre ich vorher und kann dann noch absagen.', alternative: 'Erst Kosten erfahren'},
  unklar: {hint: 'Kein Problem. Wir klären das mit Ihnen. Ihr Anliegen geht vollständig an das Team.'},
  unfall: {hint: 'Nach einem Unfall bei der Arbeit, auf dem Weg dorthin oder in Schule oder Kita prüft das Team Ihr Anliegen gesondert und meldet sich bei Ihnen. Sie buchen hier keinen Termin.'}
});
// Weg ohne Server ableiten (nur für Hinweise vor dem ersten Speichern; verbindlich ist path vom Server).
export function localPathCode(insurance, accident) {
  if (accident === 'ja') return 'unfall';
  return {GKV: 'gkv', PKV: 'pkv', selbstzahler: 'selbstzahler'}[insurance] ?? 'unklar';
}
export const needsConsent = path => Boolean(path?.consentText) || ['pkv', 'selbstzahler'].includes(path?.code);
export const consentText = path => PATH_TEXT[path?.code]?.consent ?? path?.consentText ?? '';

// „Was passiert nach dem Absenden?“ (c.8). escalated: Flag dringlich/unfall; direct: Termine werden angeboten.
export function afterText({path = null, escalated = false, urgentUnknown = false, prepare = false} = {}) {
  if (escalated) return 'Wir geben Ihr Anliegen dringend an das Team weiter. Sie bekommen hier keinen Terminvorschlag.';
  if (prepare) return 'Das Team sieht Ihre Angaben vor dem Termin. Ihr Termin bleibt wie gebucht.';
  if (path?.code === 'unfall' || path?.code === 'unklar') return 'Das Team prüft Ihr Anliegen gesondert und meldet sich bei Ihnen.';
  if (path?.directBooking && !urgentUnknown) return 'Danach zeigen wir Ihnen freie Termine. Erst wenn Sie einen wählen, ist er verbindlich gebucht.';
  return 'Das Team prüft Ihr Anliegen und meldet sich auf dem gewählten Weg. Bis dahin ist noch kein Termin vergeben.';
}

// Flags, bei denen der Server keine Direktbuchung anbietet (FRISCHE_VERLETZUNG, ARZTPRUEFUNG).
export const NO_OFFER_FLAGS = Object.freeze(['zeitnah', 'arztpruefung']);
// Sperrcodes von offerSlots, bei denen nur Anfrage oder Rückruf bleibt (Filter laden dann keine Angebote nach).
export const NO_DIRECT_CODES = Object.freeze(['KEIN_DIREKTWEG', 'FRISCHE_VERLETZUNG', 'ESKALIERT', 'DRINGLICHKEIT_UNKLAR', 'UNFALL_UNKLAR', 'ARZTPRUEFUNG', 'IDENTITAET', 'TERMINART', 'GEBUCHT']);
// Neutrale Sätze zu Flags der Patientensicht (keine Diagnose, keine Entwarnung). zeitnah nutzt den Servertext afterSubmit.
export function flagNotes(intake) {
  const codes = new Set((intake?.flags ?? []).map(f => f.code));
  const out = [];
  if (codes.has('zeitnah') && !codes.has('dringlich')) out.push({code: 'zeitnah', text: intake?.afterSubmit ?? 'Das Team meldet sich zeitnah bei Ihnen.'});
  if (codes.has('arztpruefung') && !codes.has('dringlich')) out.push({code: 'arztpruefung', text: 'Ein Arzt sieht sich Ihre Zusatzangaben an. Danach meldet sich das Team auf dem gewählten Weg.'});
  return out;
}
// Satz zur ärztlichen Übergabe an das Team (Zeitfenster laut Server).
export const handoverText = intake => (intake?.review?.doctor?.handover?.timeframeLabel ? `Der Arzt hat Ihr Anliegen gesehen; das Team vergibt den Termin (Zeitfenster: ${intake.review.doctor.handover.timeframeLabel}).` : null);
// Antworten der Praxis: „Antwort der Praxis vom TT.MM.JJJJ“.
export const replyTitle = reply => `Antwort der Praxis vom ${germanDate(String(reply?.at ?? '').slice(0, 10))}`;
export const closedText = intake => (intake?.status === 'erledigt' && intake?.closedAt ? `erledigt am ${germanDate(String(intake.closedAt).slice(0, 10))}` : null);

// Darf die Seite Termine anbieten? (zusätzlich prüft der Server über offerSlots)
export function mayOffer({path, escalated = false, urgentUnknown = false, kind = 'beschwerden', flags = []} = {}) {
  return Boolean(path?.directBooking) && !escalated && !urgentUnknown && !(flags ?? []).some(f => NO_OFFER_FLAGS.includes(f.code)) && ['beschwerden', 'neu', 'termin', 'folgetermin'].includes(kind);
}

// ---------------------------------------------------------------- Terminangebote (c.10)

export function slotText(offer, {typeLabel = null} = {}) {
  const type = offer?.typeLabel ?? typeWord(offer?.typeId ?? offer?.type ?? typeLabel);
  const duration = Number(offer?.durationMinutes ?? offer?.duration) || null;
  return `${shortDay(offer?.date)}, ${offer?.start ?? ''} Uhr · ${type}${duration ? ` · etwa ${duration} Minuten` : ''}`;
}
const toMin = hhmm => { const [h, m] = String(hhmm ?? '').split(':').map(Number); return h * 60 + (m || 0); };
export const WEEKDAYS = Object.freeze([['mo', 'Montag', 1], ['di', 'Dienstag', 2], ['mi', 'Mittwoch', 3], ['do', 'Donnerstag', 4], ['fr', 'Freitag', 5]]);
export const DAYTIMES = Object.freeze([['egal', 'Egal'], ['vormittags', 'Vormittags'], ['nachmittags', 'Nachmittags']]);
// Wunschfilter: Wochentage (mo…fr) und Tageszeit (vormittags | nachmittags | egal); höchstens 6 Angebote.
export function filterOffers(offers, {weekdays = [], daytime = 'egal'} = {}, limit = 6) {
  return (offers ?? []).filter(x => (!weekdays.length || weekdays.includes(weekdayCode(x.date)))
    && (daytime === 'egal' || (daytime === 'vormittags' ? toMin(x.start) < 12 * 60 : toMin(x.start) >= 12 * 60))).slice(0, limit);
}
// Wunsch für requestAppointment/offerSlots (Vertrag: weekdays 1–5, daytime vormittags|nachmittags, earliest JJJJ-MM-TT).
export function preferenceOf({weekdays = [], daytime = 'egal', earliest = ''} = {}) {
  const days = WEEKDAYS.filter(([code]) => weekdays.includes(code)).map(([, , n]) => n);
  return {...(days.length ? {weekdays: days} : {}), ...(daytime && daytime !== 'egal' ? {daytime} : {}), ...(earliest ? {earliest} : {})};
}

// ---------------------------------------------------------------- Uploads (c.9)

export function uploadProblem(file, count = 0) {
  if (count >= UPLOAD_MAX_COUNT) return 'Sie haben schon 5 Dateien gesendet. Mehr nehmen wir hier nicht an. Bringen Sie weitere Unterlagen bitte zum Termin mit.';
  if (!UPLOAD_TYPES.includes(file?.type)) return 'Diese Dateiart können wir nicht annehmen. Bitte senden Sie ein PDF oder ein Foto (JPG, PNG).';
  if (Number(file?.size) > UPLOAD_MAX_BYTES) return 'Die Datei ist größer als 2 MB. Sie können ein Foto in kleinerer Auflösung machen oder die Unterlage zum Termin mitbringen.';
  if (!Number(file?.size)) return 'Die Datei ist leer. Bitte wählen Sie eine andere Datei.';
  return null;
}
export function sizeText(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} Byte`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}
export const uploadStatusWord = status => (['geprüft', 'geprueft', 'vom Team angesehen'].includes(status) ? 'hochgeladen · vom Team angesehen' : 'hochgeladen · wird geprüft');

// ---------------------------------------------------------------- Fehlermeldungen (Problem, Erhaltenes, nächster Schritt)

const ERRORS = {
  PATIENT_SESSION: 'Dafür melden Sie sich bitte an. Ihre Eingaben auf dieser Seite bleiben erhalten.',
  SESSION_EXPIRED: 'Ihre Sitzung ist beendet, weil längere Zeit nichts geschah. Ihre Eingaben auf dieser Seite bleiben erhalten. Bitte melden Sie sich neu an.',
  CODE_INVALID: 'Diese Angaben passen nicht zusammen. Bitte prüfen Sie Code und Geburtsdatum bzw. Adresse und Code.',
  CODE_LOCKED: 'Zu viele Versuche. Bitte warten Sie zehn Minuten oder fordern Sie einen neuen Code an.',
  IDENTITY_INCOMPLETE: 'Es fehlen noch Angaben zur Person oder ein Kontaktweg. Bitte ergänzen Sie die markierten Felder.',
  PRIVACY_REQUIRED: 'Bitte bestätigen Sie, dass Sie den Hinweis „Was passiert mit meinen Angaben?“ gelesen haben.',
  WITHIN_DEADLINE: 'So kurz vor dem Termin geht das hier nicht mehr direkt. Sie können uns einen Wunsch senden; das Team meldet sich.',
  ACCOUNT_EXISTS: 'Zu diesem Termin gibt es schon ein Konto. Bitte melden Sie sich an.',
  EMAIL_TAKEN: 'Diese Adresse ist in der Testumgebung schon vergeben. Bitte nehmen Sie eine andere erfundene Adresse.',
  HORIZON: 'Dieser Termin liegt zu weit in der Zukunft. Bitte wählen Sie einen früheren Termin.',
  BLOCKED_TIME: 'Zu dieser Zeit ist die Praxis nicht da. Bitte wählen Sie einen anderen Termin.',
  TIME_CONFLICT: 'Dieser Termin wurde gerade vergeben. Ihre Angaben sind gespeichert. Bitte wählen Sie einen anderen.',
  NOT_OWNER: 'Das gehört nicht zu Ihrer Anmeldung oder zu diesem Fenster. Bitte prüfen Sie die Auswahl, melden Sie sich neu an oder schreiben Sie uns eine Frage.',
  NOT_FOUND: 'Das gehört nicht zu Ihrer Anmeldung oder zu diesem Fenster. Bitte prüfen Sie die Auswahl, melden Sie sich neu an oder schreiben Sie uns eine Frage.',
  INTAKE_SUBMITTED: 'Ihr Anliegen ist schon gesendet. Es geht nichts verloren. Änderungen schreiben Sie uns bitte als Frage an die Praxis.',
  INTAKE_ESCALATED: 'Ihr Anliegen liegt dringend beim Team. Termine bekommen Sie hier nicht. Bei Lebensgefahr rufen Sie 112.',
  RESOURCE_CONFLICT: 'Dieser Termin wurde gerade vergeben. Ihre Angaben sind gespeichert. Bitte wählen Sie einen anderen.',
  SLOT_TAKEN: 'Dieser Termin wurde gerade vergeben. Ihre Angaben sind gespeichert. Bitte wählen Sie einen anderen.',
  VERSION_CONFLICT: 'Ihr Anliegen wurde inzwischen geändert. Wir haben den neuen Stand geladen. Bitte prüfen Sie ihn und versuchen Sie es noch einmal.',
  UPLOAD_TOO_LARGE: 'Die Datei ist größer als 2 MB. Sie können ein Foto in kleinerer Auflösung machen oder die Unterlage zum Termin mitbringen.',
  BODY_TOO_LARGE: 'Die Datei ist größer als 2 MB. Sie können ein Foto in kleinerer Auflösung machen oder die Unterlage zum Termin mitbringen.',
  UPLOAD_TYPE: 'Diese Dateiart können wir nicht annehmen. Bitte senden Sie ein PDF oder ein Foto (JPG, PNG).',
  UPLOAD_LIMIT: 'Sie haben schon 5 Dateien gesendet. Mehr nehmen wir hier nicht an. Bringen Sie weitere Unterlagen bitte zum Termin mit.',
  INTAKE_INCOMPLETE: 'Es fehlen noch nötige Angaben. Sie stehen unter „Was noch fehlt“ mit dem Knopf „Jetzt angeben“.',
  INTAKE_WITHDRAWN: 'Dieses Anliegen ist zurückgezogen. Bitte beginnen Sie ein neues Anliegen.',
  INTAKE_BOOKED: 'Für dieses Anliegen ist schon ein Termin verbindlich gebucht.',
  BOOKING_NOT_ALLOWED: 'Diesen Termin können wir hier gerade nicht buchen. Ihre Angaben sind gespeichert. Bitte senden Sie einen Terminwunsch oder bitten Sie um einen Rückruf.',
  LEAD_TIME: 'Dieser Termin ist zu kurzfristig. Ihre Angaben sind gespeichert. Bitte wählen Sie einen späteren Termin.',
  CLIENT_TOKEN_CONFLICT: 'Das ging gerade nicht. Ihre Angaben sind gespeichert. Bitte wählen Sie den Termin noch einmal.',
  APPOINTMENT_NOT_UPCOMING: 'Diesen Termin können Sie hier nicht mehr vorbereiten. Bringen Sie die Angaben bitte zum Termin mit.',
  FOLLOWUP_NOT_OPEN: 'Zu dieser Empfehlung ist kein Termin mehr offen.',
  INTAKE_TOKEN: 'Dieses Anliegen können wir in diesem Fenster nicht mehr öffnen. Bitte beginnen Sie neu. Bereits gesendete Anliegen bleiben bei der Praxis.',
  NETWORK: 'Die Seite ist gerade nicht erreichbar. Ihre Angaben sind noch da. Bitte versuchen Sie es gleich noch einmal.',
  TIMEOUT: 'Die Seite hat nicht rechtzeitig geantwortet. Ihre Angaben sind noch da. Bitte versuchen Sie es gleich noch einmal.'
};
// context: 'submit' (Absenden), 'book', 'upload', 'load' – bestimmt den Satz, wenn kein Code passt.
// Sitzung abgelaufen oder nicht (mehr) angemeldet: dafür gibt es eine eigene Meldung mit Rückweg (RT2-5), nie „bitte noch einmal versuchen“.
export const SESSION_CODES = Object.freeze(['SESSION_EXPIRED', 'PATIENT_SESSION', 'SESSION_ENDED', 'SESSION_REQUIRED']);
export const isSessionError = error => SESSION_CODES.includes(error?.code) || error?.status === 401;
export function errorText(error, context = '') {
  const code = error?.code ?? '';
  if (context === 'submit' && !['INTAKE_SUBMITTED', 'INTAKE_ESCALATED', 'PATIENT_SESSION', 'SESSION_EXPIRED', 'NOT_OWNER'].includes(code)) {
    const detail = ERRORS[code] && !['NETWORK', 'TIMEOUT'].includes(code) ? ` ${ERRORS[code]}` : '';
    return `Ihr Anliegen wurde noch nicht gesendet. Ihre Angaben sind noch da. Bitte versuchen Sie es noch einmal.${detail}`;
  }
  if (ERRORS[code]) return ERRORS[code];
  if (error?.status === 401) return ERRORS.PATIENT_SESSION;
  if (error?.status === 429) return ERRORS.CODE_LOCKED;
  if (error?.status === 403) return ERRORS.NOT_OWNER;
  if (error?.status === 413) return ERRORS.UPLOAD_TOO_LARGE;
  if (error?.status === 415) return ERRORS.UPLOAD_TYPE;
  if (error?.status === 409) return 'Das ging gerade nicht, weil sich etwas geändert hat. Ihre Angaben sind noch da. Bitte versuchen Sie es noch einmal.';
  if (context === 'load') return 'Die Angaben konnten nicht geladen werden. Es ist nichts verloren gegangen. Bitte laden Sie die Seite neu.';
  return 'Das hat nicht geklappt. Ihre Angaben sind noch da. Bitte versuchen Sie es noch einmal.';
}

// ---------------------------------------------------------------- Entwurf (c.14): nur sessionStorage

// Nur diese Schlüssel werden gespeichert; nie Nutzdaten in URL, Titel oder Cookies.
// Runde 6 (Bestand B03): Fragenstand (next, qCache, gesehene Seiten) gehört zum Entwurf, sonst fehlen nach dem Neuladen alle
// Folgefragen. tab/owner: Kennung des Fensters und Vorname mit Initiale für die Rückfrage „Sind Sie …?“ (B12), keine weiteren Nutzdaten.
const DRAFT_FIELDS = ['v', 'tile', 'kind', 'step', 'visited', 'values', 'intakeId', 'steps', 'returnToSummary', 'savedAt', 'appointmentId',
  'next', 'qCache', 'pageSeen', 'pageStack', 'shownQuestions', 'dropFragen', 'editFields', 'tab'];
export function serializeDraft(draft) {
  if (!draft || typeof draft !== 'object') return null;
  const out = {v: 1};
  for (const key of DRAFT_FIELDS) if (key !== 'v' && draft[key] !== undefined) out[key] = draft[key];
  return JSON.stringify(out);
}
export function parseDraft(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || data.v !== 1 || typeof data.values !== 'object') return null;
    return data;
  } catch { return null; }
}
// Speicherzugriff immer in try/catch; ohne Speicher funktioniert das Formular weiter, nur ohne Wiederherstellung.
export function draftStore(storage) {
  const safe = fn => { try { return fn(); } catch { return null; } };
  return {
    load: () => parseDraft(safe(() => storage?.getItem(DRAFT_KEY))),
    save: draft => { const raw = serializeDraft(draft); if (raw) safe(() => storage?.setItem(DRAFT_KEY, raw)); return Boolean(raw); },
    token: () => safe(() => storage?.getItem(TOKEN_KEY)) || null,
    setToken: token => safe(() => storage?.setItem(TOKEN_KEY, String(token))),
    clear: () => { safe(() => storage?.removeItem(DRAFT_KEY)); safe(() => storage?.removeItem(TOKEN_KEY)); },
    clearAll: () => safe(() => storage?.clear())
  };
}

// Hash-Routen ohne Nutzdaten (c.2): nur feste Wörter, Kachelnamen und Schrittnamen.
// Runde 12: Buchen (Termin zuerst), Mein Termin, Anmelden, Konto, Nachrichten, Testleitung, Startlinks. Kennungen in der URL sind
// nur Terminkennungen und Testkonto-Kürzel (keine Namen, keine Codes, keine Schlüssel).
export const BOOK_STEPS = Object.freeze(['start', 'anliegen', 'termin', 'daten']);
const ID = '[A-Za-z0-9_-]{1,64}';
const ROUTES = new RegExp(`^#/(?:|start|bereich|bereich/(?:aendern|frage)|anliegen/(?:uebersicht|termin|fertig|dringend|vorbereiten-termin)|anliegen/(?:termin|vorbereiten|unterlagen|rueckfrage|nach_behandlung|folgetermin|erfassung)/neu|anliegen/schritt/(?:start|warnzeichen|beschwerden|person|fragen|unterlagen|pruefen|frage|veraenderung)`
  + `|buchen|buchen/(?:hinweis|start|person|zeichen|stelle|anliegen|termin|daten|dringend|gesendet)|unterlagen|unterlagen/gesendet|verschlechtert|verschlechtert/(?:tor|zeichen|text|dringend|gesendet)|termin/code|termin|termin/${ID}|termin/${ID}/verschieben|folgetermin/${ID}|anmelden|anmelden/(?:testkonto|email)|konto|nachrichten|ueber|testleitung|start/${ID})$`);
export const isSafeRoute = hash => ROUTES.test(String(hash ?? ''));
// Sprungziele innerhalb der Seite sind keine Routen (RT1-2, WCAG 2.4.1): „Zum Inhalt“ (#main) lässt die Ansicht, wie sie ist.
export const SKIP_TARGETS = Object.freeze(['#main']);
export const isSkipHash = hash => SKIP_TARGETS.includes(String(hash ?? ''));
export function routeOf(hash) {
  const value = String(hash ?? '');
  if (isSkipHash(value)) return {view: 'skip'};
  if (value === '#/' || value === '#/start' || value === '' || value === '#') return {view: 'home'};
  if (!isSafeRoute(value)) return /^#\/bereich\//.test(value) ? {view: 'home'} : {view: 'notfound'};
  if (value === '#/bereich') return {view: 'area'};
  if (value === '#/bereich/aendern') return {view: 'aendern'};
  if (value === '#/bereich/frage') return {view: 'frage'};
  const step = /^#\/anliegen\/schritt\/(\w+)$/.exec(value);
  if (step) return {view: 'step', step: step[1]};
  const begin = /^#\/anliegen\/(\w+)\/neu$/.exec(value);
  if (begin) return {view: 'begin', tile: begin[1]};
  if (value === '#/buchen') return {view: 'book', step: 'start', fresh: true};
  const book = /^#\/buchen\/(\w+)$/.exec(value);
  if (book) return {view: 'book', step: book[1]};
  if (value === '#/termin/code') return {view: 'resend'};
  if (value === '#/termin') return {view: 'appointment', id: null};
  const move = new RegExp(`^#/termin/(${ID})/verschieben$`).exec(value);
  if (move) return {view: 'reschedule', id: move[1]};
  const appt = new RegExp(`^#/termin/(${ID})$`).exec(value);
  if (appt) return {view: 'appointment', id: appt[1]};
  const follow = new RegExp(`^#/folgetermin/(${ID})$`).exec(value);
  if (follow) return {view: 'followup', id: follow[1]};
  const login = /^#\/anmelden(?:\/(\w+))?$/.exec(value);
  if (login) return {view: 'login', tab: login[1] ?? null};
  const startLink = new RegExp(`^#/start/(${ID})$`).exec(value);
  if (startLink) return {view: 'startlink', id: startLink[1]};
  const docs = /^#\/unterlagen(?:\/(\w+))?$/.exec(value);
  if (docs) return {view: 'docs', step: docs[1] ?? null};
  const worse = /^#\/verschlechtert(?:\/(\w+))?$/.exec(value);
  if (worse) return {view: 'worse', step: worse[1] ?? null};
  const plain = {'#/konto': 'account', '#/nachrichten': 'messages', '#/ueber': 'about', '#/testleitung': 'testlead'}[value];
  if (plain) return {view: plain};
  const name = value.slice('#/anliegen/'.length);
  return {uebersicht: {view: 'step', step: 'pruefen'}, termin: {view: 'offers'}, fertig: {view: 'status'}, dringend: {view: 'escalation'}, 'vorbereiten-termin': {view: 'step', step: 'fragen'}}[name] ?? {view: 'home'};
}
export const hashOf = ({view, step = null, tile = null, id = null, tab = null}) => ({home: '#/', area: '#/bereich', aendern: '#/bereich/aendern', frage: '#/bereich/frage', step: step === 'pruefen' ? '#/anliegen/uebersicht' : `#/anliegen/schritt/${step}`, begin: `#/anliegen/${tile}/neu`, offers: '#/anliegen/termin', status: '#/anliegen/fertig', escalation: '#/anliegen/dringend',
  book: step ? `#/buchen/${step}` : '#/buchen', docs: step ? `#/unterlagen/${step}` : '#/unterlagen', worse: step ? `#/verschlechtert/${step}` : '#/verschlechtert', resend: '#/termin/code', appointment: id ? `#/termin/${id}` : '#/termin', reschedule: `#/termin/${id}/verschieben`, followup: `#/folgetermin/${id}`, login: tab ? `#/anmelden/${tab}` : '#/anmelden', account: '#/konto', messages: '#/nachrichten', about: '#/ueber', testlead: '#/testleitung', startlink: `#/start/${id}`}[view] ?? '#/');

// ---------------------------------------------------------------- Antwort des Servers normalisieren

// Der Server liefert je Aktion {state?, extra?} bzw. den Zustand mit extra. Vorgang: extra.intake oder aus state.intakes.
export function intakeFrom(response, intakeId) {
  const extra = response?.extra ?? {};
  if (extra.intake && typeof extra.intake === 'object') return extra.intake;
  const state = response?.state ?? response;
  const list = state?.intakes ?? state?.ownIntakes ?? [];
  return list.find(i => i.id === (intakeId ?? extra.intakeId)) ?? (response?.intake ?? null);
}
export const flagsEscalated = flags => (flags ?? []).some(f => f.code === 'dringlich' || f.code === 'unfall');
export const isEscalatedIntake = intake => intake?.status === 'eskaliert' || flagsEscalated(intake?.flags);

// „Noch offen“: blockierende fehlende Angaben in Patientenwortlaut (ohne interne Felder).
export function openItems(missing) {
  return (missing ?? []).filter(m => m.blocking || m.kind === 'rueckfrage' || m.kind === 'unterlage').map(m => ({field: m.field, label: m.label, blocking: Boolean(m.blocking)}));
}

// Rückfall für „Demo-Patient wählen“, solange der Server keine Liste (settings.portal.demoPatients) liefert:
// die in docs/UX-ROUND-4.md c.13 und docs/API.md genannten erfundenen Demo-Personen. Der Server prüft die Wahl.
export const FALLBACK_DEMO_PATIENTS = Object.freeze([
  {id: 'syn-020', name: 'Marta Kühn', note: 'erfundene Person · Bestandspatientin mit früheren Terminen'},
  {id: 'syn-021', name: 'Tobias Reiter', note: 'erfundene Person · nach einer Operation in der Nachsorge'}
]);

// ---------------------------------------------------------------- UX-Runde 5: einfacher bedienen (docs/UX-ROUND-5.md Teil B)

// Darstellungsreihenfolge je Schritt (PB1: Warnzeichen zuerst). fieldsOfStep bleibt für Vertrag und Tests unverändert;
// diese Liste ordnet nur die Anzeige. Felder, die hier fehlen, stehen am Ende in ihrer bisherigen Reihenfolge.
export const PRESENT_ORDER = Object.freeze({
  beschwerden: Object.freeze(['concern.locations', 'concern.region', 'concern.side', 'concern.since', 'concern.text']),
  veraenderung: Object.freeze(['concern.urgentSigns', 'concern.locations', 'concern.region', 'concern.side', 'concern.since', 'concern.text'])
});
export function presentOrder(step, fields) {
  const order = PRESENT_ORDER[step] ?? [];
  const rank = field => (order.includes(field) ? order.indexOf(field) : order.length + fields.indexOf(field));
  return [...fields].sort((a, b) => rank(a) - rank(b));
}

// Zwischenüberschriften der Warnzeichen (PB1). Wortlaut der Optionen kommt unverändert vom Server; unbekannte Codes
// stehen unter „Weitere“. Innerhalb einer Gruppe gilt die Reihenfolge des Servers.
export const URGENT_GROUPS = Object.freeze([
  // Runde 8: neue Schlüssel (O3); die Terminvorbereitung zeigt die Liste ungruppiert nach Stufe (ctx.urgentFlat).
  Object.freeze({key: 'allgemein', title: 'Allgemein', codes: Object.freeze(['atemnot_brust', 'blase_darm', 'taubheit_laehmung', 'blutung', 'starke_schmerzen', 'fieber', 'bein_dick_warm', 'kind_belastet_nicht', 'kind_hinken_fieber'])}),
  Object.freeze({key: 'verletzung', title: 'Nach Sturz oder Verletzung', codes: Object.freeze(['fehlstellung_offen', 'druck_nach_verletzung', 'durchblutung', 'verletzung_gelenk', 'sturz_unfall_heute'])}),
  Object.freeze({key: 'eingriff', title: 'Nach Operation oder Spritze', codes: Object.freeze(['nach_eingriff_gelenk', 'nach_operation'])})
]);
export function urgentGroups(options) {
  const signs = (options ?? []).filter(o => o.value !== 'keine');
  const known = new Set(URGENT_GROUPS.flatMap(g => g.codes));
  const groups = URGENT_GROUPS.map(g => ({key: g.key, title: g.title, options: signs.filter(o => g.codes.includes(o.value))}));
  groups.push({key: 'weitere', title: 'Weitere', options: signs.filter(o => !known.has(o.value))});
  return groups.filter(g => g.options.length);
}

// Fortschritt ohne Sprünge (PB7): Der Fragen-Schritt zählt, bis feststeht, dass es keine Fragen gibt; danach nie wieder.
export function stableSteps(steps, {questionsKnown = false, questionsShown = 0, dropped = false} = {}) {
  if (!steps.includes('fragen')) return [...steps];
  if (dropped || (questionsKnown && !questionsShown)) return steps.filter(s => s !== 'fragen');
  return [...steps];
}

// Überschrift des Abschlusses nach dem Statuswort (PB9).
export function statusHeadline(intake, {prepare = false, answer = false} = {}) {
  const status = intake?.status;
  if (status === 'eskaliert') return 'Ihre Meldung ist bei der Praxis – das ersetzt keinen Anruf';
  if (prepare) return 'Ihre Angaben zum Termin sind gesendet';
  if (answer) return 'Ihre Antwort ist gesendet';
  if (intake?.kind === 'termin_aendern') return 'Ihr Wunsch ist bei der Praxis';
  return {gebucht: 'Ihr Termin ist verbindlich gebucht', termin_angefragt: 'Ihr Terminwunsch ist bei der Praxis', rueckfrage: 'Die Praxis hat eine Rückfrage',
    erledigt: 'Ihr Anliegen ist erledigt', abgebrochen: 'Ihr Anliegen ist zurückgezogen'}[status] ?? 'Ihr Anliegen ist bei der Praxis';
}

// Folgefragen seitenweise (PB2): höchstens size Fragen je Seite, Reihenfolge des Servers, keine Lücke. Felder in `alone`
// (Warnzeichen, Alltagskarten) stehen allein auf ihrer Seite. Mehrfachauswahlen mit mehr als sechs Antworten zählen
// doppelt, damit eine Seite kurz bleibt (höchstens 4 Fragen, meist ≤ 1 700 px bei 390 px).
export const ALONE_FIELDS = Object.freeze(['concern.urgentSigns', 'concern.activities']);
export const questionWeight = q => (q?.type === 'multi' && (q?.options?.length ?? 0) > 6 ? 2 : 1);
export function pagesOf(questions, {size = 4, alone = ALONE_FIELDS} = {}) {
  const pages = [];
  let current = [];
  let weight = 0;
  for (const q of questions ?? []) {
    const field = q?.field ?? q;
    if (alone.includes(field)) { if (current.length) pages.push(current); pages.push([q]); current = []; weight = 0; continue; }
    const w = questionWeight(q);
    if (current.length && weight + w > size) { pages.push(current); current = []; weight = 0; }
    current.push(q); weight += w;
    if (current.length >= size || weight >= size) { pages.push(current); current = []; weight = 0; }
  }
  if (current.length) pages.push(current);
  return pages;
}
export const pageOf = (questions, page = 0, size = 4) => pagesOf(questions, {size})[page] ?? [];

// Kurznamen in Patientenwortlaut (PB15). PORTAL_FIELDS.short des Servers ist Praxisvokabular.
export const PATIENT_SHORT = Object.freeze({
  'identity.contact.preference': 'So erreichen wir Sie', 'identity.contact.phone': 'Rufnummer', 'identity.returning': 'Schon bei uns gewesen',
  'concern.locations': 'Stellen', 'concern.urgentSigns': 'Warnzeichen heute', 'concern.intensity': 'Stärke (Ihre Einschätzung, 0 bis 10)',
  'concern.text': 'In eigenen Worten', 'concern.goal': 'Ihr Ziel', 'concern.activities': 'Alltag', 'concern.triggers': 'Wann es auftritt',
  'concern.stiffnessDuration': 'Wie lange morgens steif'
});
export const patientShort = (field, fields = null) => PATIENT_SHORT[field] ?? fieldDef(fields, field)?.short ?? field;

// Antwortzustände neben „Weiß ich nicht“ (Server: concern.answerStates, je Feld laut question.states erlaubt).
export const STATE_LABELS = Object.freeze({schwer_zu_beschreiben: 'Schwer zu beschreiben', wechselnd: 'Das wechselt', trifft_nicht_zu: 'Trifft nicht zu'});
export const STATE_WORDS = Object.freeze({unbekannt: 'weiß ich nicht', schwer_zu_beschreiben: 'schwer zu beschreiben', wechselnd: 'wechselt', trifft_nicht_zu: 'trifft nicht zu'});

// ---------------------------------------------------------------- Körperkarte (Stellen)

// Nur diese Schlüssel gehen an den Server (validateLocations); abgeleitete Felder des Servers bleiben weg.
export const LOCATION_KEYS = Object.freeze(['id', 'zoneId', 'text', 'main', 'radiatesTo', 'radiation', 'drawn', 'confirmed', 'bothSides', 'precision', 'areaKey', 'side', 'point', 'regionalView', 'details']);
// Ausstrahlung je Stelle (Patientenreview R5P-9): „Ja“ (mit Zielen), „Nein“ und „Weiß ich nicht“ bleiben unterscheidbar.
export const RADIATION_CHOICES = Object.freeze([Object.freeze({value: 'ja', label: 'Ja'}), Object.freeze({value: 'nein', label: 'Nein'}), Object.freeze({value: 'unbekannt', label: 'Weiß ich nicht'})]);
// Große Fläche: ab so vielen berührten Zonen verkürzt der Server nicht auf eine Zone und verlangt eigene Worte (R5P-7).
export const WIDE_ZONES = 3;
// Körperkarte als „schwer zu beschreiben“ oder „weiß ich nicht“ beantwortet (deckt Körperstelle und Seite ab).
export const locationsOpen = values => Boolean(values?.states?.['concern.locations']) || (values?.unknown ?? []).includes('concern.locations');
export const MAX_LOCATIONS = 6;
export const MAX_LOCATION_TEXT = 80;
export const MAX_DRAW_POINTS = 64;
export const BODY_FRAME = Object.freeze({width: 100, height: 220});
export function hasLocations(values) { return Array.isArray(values?.['concern.locations']) && values['concern.locations'].length > 0; }
export function needsMain(locations) { return Array.isArray(locations) && locations.length > 1 && !locations.some(l => l.main); }
// Genauigkeiten, die der Patient wählt (Runde 6). „punkt“ und „flaeche“ ergeben sich aus Markierung bzw. Zeichnung.
export const PRECISION_CHOICES = Object.freeze(['punkt', 'ungefaehr', 'ganze_region', 'wechselt', 'nicht_eingrenzbar']);
const PRECISION_KEYS = ['punkt', 'flaeche', 'ungefaehr', 'ganze_region', 'wechselt', 'nicht_eingrenzbar'];
// Eigene Angaben einer weiteren Stelle zurück ins Patch-Format: Werte und Antwortzustände des Servers (details + detailStates)
// werden wieder ein Objekt {feld: wert | zustand | 'unbekannt'}.
export function mergeDetails(l) {
  const out = {...(l?.details ?? {}), ...(l?.detailStates ?? {})};
  for (const [k, v] of Object.entries(out)) if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) delete out[k];
  return out;
}
export function cleanLocations(list) {
  return (list ?? []).map(l => {
    // Eine Markierung (point) ist die Originalangabe; die Zone leitet der Server daraus ab (verschieben = neue Zone).
    const point = l.point && Number.isFinite(l.point.x) && Number.isFinite(l.point.y) && l.point.view ? {view: l.point.view, x: Math.round(l.point.x * 10) / 10, y: Math.round(l.point.y * 10) / 10, ...(l.point.side ? {side: l.point.side} : {})} : null;
    const out = {id: l.id, zoneId: point ? null : l.zoneId ?? null, main: l.main === true, radiatesTo: [...(l.radiatesTo ?? [])], confirmed: l.confirmed === true};
    // Review PR2-1: „Ja“ ohne Ziel bleibt „ja“ (Richtung grob in details['concern.radiationReach']).
    if (['ja', 'nein', 'unbekannt'].includes(l.radiation)) out.radiation = out.radiatesTo.length ? 'ja' : l.radiation;
    else if (out.radiatesTo.length) out.radiation = 'ja';
    if (l.bothSides === true) out.bothSides = true;
    if (typeof l.text === 'string' && l.text.trim()) out.text = l.text.trim().slice(0, MAX_LOCATION_TEXT);
    if (l.drawn?.view && Array.isArray(l.drawn.points) && l.drawn.points.length) out.drawn = {view: l.drawn.view, points: l.drawn.points.map(p => [p[0], p[1]])};
    if (PRECISION_KEYS.includes(l.precision)) out.precision = l.precision;
    if (l.areaKey) { out.areaKey = l.areaKey; if (l.side) out.side = l.side; }
    else if (l.side && !out.zoneId && !point && (out.drawn || out.text || ['wechselt', 'nicht_eingrenzbar'].includes(out.precision))) out.side = l.side;
    if (point) out.point = point;
    if (l.regionalView) out.regionalView = l.regionalView;
    const details = l.main === true ? {} : mergeDetails(l);
    if (Object.keys(details).length) out.details = details;
    return out;
  });
}
export function nextLocationId(list) {
  const n = Math.max(0, ...(list ?? []).map(l => Number(/^s(\d+)$/.exec(l.id ?? '')?.[1] ?? 0)));
  return `s${n + 1}`;
}
// Zeichnung: Punkte im Rahmen, gerundet, eng beieinander liegende zusammengefasst, höchstens 64 (gleichmäßig ausgedünnt).
export function simplifyPoints(points, {max = MAX_DRAW_POINTS, minDistance = 1.5} = {}) {
  const clamp = (v, hi) => Math.min(hi, Math.max(0, Math.round(v * 10) / 10));
  const out = [];
  for (const [x, y] of points ?? []) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const p = [clamp(x, BODY_FRAME.width), clamp(y, BODY_FRAME.height)];
    const last = out.at(-1);
    if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < minDistance) continue;
    out.push(p);
  }
  if (out.length <= max) return out;
  return Array.from({length: max}, (_, i) => out[Math.round((i * (out.length - 1)) / (max - 1))]);
}

// ---------------------------------------------------------------- „Bitte prüfen“ (Prüfung durch den Patienten)

export const REVIEW_NOTE = 'Das sind Ihre eigenen Angaben. Sie sind keine ärztliche Bewertung. Unsicherheiten dürfen stehen bleiben.';
export const REVIEW_BLOCKS = Object.freeze([
  Object.freeze({key: 'stellen', title: 'Wo und seit wann', fields: Object.freeze(['concern.locations', 'concern.region', 'concern.side', 'concern.since', 'concern.urgentSigns'])}),
  Object.freeze({key: 'verlauf', title: 'Verlauf', fields: Object.freeze(['concern.onset', 'concern.course', 'concern.frequency', 'concern.intensity', 'concern.triggers', 'concern.observations', 'concern.stiffnessDuration', 'concern.relief'])}),
  Object.freeze({key: 'alltag', title: 'Alltag', fields: Object.freeze(['concern.activities'])}),
  Object.freeze({key: 'ziel', title: 'Ihr Ziel', fields: Object.freeze(['concern.goal'])}),
  Object.freeze({key: 'weiteres', title: 'Weitere Angaben', fields: Object.freeze(['concern.text', 'concern.topic', 'concern.backSigns', 'concern.priorExams', 'concern.priorTreatments', 'concern.medications', 'concern.allergies', 'concern.conditions'])}),
  Object.freeze({key: 'person', title: 'Zu Ihrer Person', fields: Object.freeze(['identity.returning', 'identity.name', 'identity.birthDate', 'identity.insurance', 'identity.accident', 'identity.accidentDate', 'identity.accidentPlace', 'identity.accidentEmployer', 'identity.contact.preference', 'identity.contact.phone'])})
]);
// Zeilen von patientReview (oder localReview) nach Blöcken; Felder ohne Block stehen unter „Weitere Angaben“.
export function reviewBlocks(items) {
  const known = new Set(REVIEW_BLOCKS.flatMap(b => b.fields));
  return REVIEW_BLOCKS.map(block => ({key: block.key, title: block.title,
    items: (items ?? []).filter(i => block.fields.includes(i.field) || (block.key === 'weiteres' && !known.has(i.field)))
      .sort((a, b) => block.fields.indexOf(a.field) - block.fields.indexOf(b.field))})).filter(b => b.items.length);
}
// Rückfall ohne /src/portal.mjs: dieselbe Form wie patientReview aus den Werten der Seite. labelOf liefert Stellen-Namen.
export function localReview(values, {fields = null, shown = [], labelOf = null} = {}) {
  const items = [];
  const order = REVIEW_BLOCKS.flatMap(b => b.fields);
  const list = [...new Set([...order.filter(f => shown.includes(f)), ...shown])];
  for (const field of list) {
    const state = values.states?.[field] ?? ((values.unknown ?? []).includes(field) ? UNKNOWN : null);
    if (!state && !hasAnswer(values, field)) continue;
    let text;
    if (state) text = STATE_WORDS[state] ?? state;
    else if (field === 'concern.locations') text = (values[field] ?? []).map(l => `${l.main || values[field].length === 1 ? 'Hauptbeschwerde' : 'Weitere Stelle'}: ${labelOf?.(l) ?? l.text ?? l.zoneId ?? 'Stelle'}`).join('; ');
    else if (field === 'concern.activities') text = (values[field] ?? []).map(a => `${a.activity}: ${a.status}`).join('; ');
    else if (field === 'concern.intensity') text = `${values[field]} von 10`;
    else if (field === 'identity.birthDate') text = germanDate(parseBirth(values.birthDay, values.birthMonth, values.birthYear).iso ?? values[field]);
    else text = answerText(field, values[field], {unknown: values.unknown ?? [], fields});
    items.push({field, label: patientShort(field, fields), text, state: state ?? 'beantwortet'});
  }
  return {items, note: REVIEW_NOTE};
}

// ---------------------------------------------------------------- Termin absagen oder verschieben (PB5)

export const CHANGE_TEXT = Object.freeze({
  keep: 'Ihr Termin bleibt gebucht, bis das Team ihn ändert. Sie sehen den Stand hier.',
  short: hours => `Ihr Termin ist in weniger als ${hours} Stunden. Das Team prüft Ihren Wunsch und meldet sich bei Ihnen.`
});
export function hoursUntil(appointment, now) {
  const at = Date.parse(`${appointment?.date}T${appointment?.start ?? '00:00'}:00Z`);
  const from = Date.parse(now);
  return Number.isFinite(at) && Number.isFinite(from) ? (at - from) / 3600000 : null;
}

// ---------------------------------------------------------------- Rückfrage bei Widerspruch (Patientenreview R5P-8)

// Neutrale Rückfrage auf „Bitte prüfen“, wenn der Server einen Widerspruch zu Seite oder Unfall meldet. Keine Bewertung,
// nur die beiden Angaben nebeneinander und die Frage „Was stimmt?“. bm: /src/bodymap.mjs, structure: structureText aus
// /src/portal.mjs (optional). Ergebnis [{key, source, text, answers:[{value, label}]}].
export const SIDE_ANSWERS = Object.freeze([{value: 'rechts', label: 'Rechts'}, {value: 'links', label: 'Links'}, {value: 'wechselnd', label: 'Es wechselt'}, {value: 'unbekannt', label: 'Weiß ich nicht'}]);
export const ACCIDENT_ANSWERS = Object.freeze([{value: 'unfall', label: 'Es gab einen Sturz oder Unfall'}, {value: 'kein', label: 'Es war kein Unfall'}, {value: 'unbekannt', label: 'Weiß ich nicht'}]);
const SIDE_WORD = {rechts: 'rechts', links: 'links', beidseits: 'beidseits'};
const SIDE_ADJ = {rechts: 'rechten', links: 'linken'};
export function reconcileQuestions(intake, {bm = null, structure = null} = {}) {
  const flags = (intake?.flags ?? []).filter(f => f.code === 'widerspruch');
  const c = intake?.concern ?? {};
  const out = [];
  const sideFlag = flags.find(f => (f.source === 'concern.locations' || f.source === 'concern.side') && /^Seite im Text/.test(f.text ?? ''));
  if (sideFlag) {
    const locations = c.locations ?? [];
    const main = bm?.mainLocation?.(locations) ?? (locations.length === 1 ? locations[0] : locations.find(l => l.main)) ?? null;
    const zone = main ? bm?.zoneById?.(main.zoneId) : null;
    const marked = locations.length ? [...new Set(locations.flatMap(l => [l.zoneId, ...(l.radiatesTo ?? [])]).map(id => bm?.zoneById?.(id)?.side).filter(Boolean))] : (c.side ? [c.side] : []);
    // Seiten im eigenen Text (nicht verneint); ohne Modul aus dem Hinweistext des Servers.
    let textSides = structure ? [...new Set((structure(c.text ?? '').sides ?? []).filter(x => !x.negated).map(x => x.side))] : (/\(([^)]*)\)/.exec(sideFlag.text)?.[1] ?? '').split(', ').filter(Boolean);
    const other = textSides.filter(x => !marked.includes(x));
    textSides = other.length ? other : textSides;
    const said = textSides.map(x => `„${SIDE_WORD[x] ?? x}“`).join(' und ') || 'eine andere Seite';
    const first = zone?.side ? `Sie haben ${zone.phrase} markiert.`
      : locations.length && marked.length ? `Ihre Markierung liegt auf der ${marked.map(x => SIDE_ADJ[x] ?? x).join(' und ')} Seite.`
      : c.side ? `Sie haben die Seite „${SIDE_WORD[c.side] ?? c.side}“ gewählt.` : 'Ihre Angaben zur Seite passen nicht ganz zusammen.';
    out.push({key: 'seite', source: sideFlag.source, text: `${first} In Ihrem Text steht ${said}. Was stimmt?`, answers: SIDE_ANSWERS.map(a => ({...a}))});
  }
  if (flags.some(f => f.source === 'identity.accident')) {
    out.push({key: 'unfall', source: 'identity.accident', text: 'Sie haben „kein Unfall“ gewählt. In Ihrem Text steht etwas von einem Sturz oder Unfall. Was stimmt?', answers: ACCIDENT_ANSWERS.map(a => ({...a}))});
  }
  return out;
}
// Spiegelbildliche Zone (gleiche Stelle, andere Seite), z. B. knie-innen-rechts → knie-innen-links.
export const mirrorZoneId = (zoneId, side) => (/-(rechts|links)$/.test(String(zoneId ?? '')) ? String(zoneId).replace(/-(rechts|links)$/, `-${side}`) : null);
// „Tut es auf beiden Seiten gleichzeitig weh?“ nur, wenn dieselbe Region rechts und links markiert ist (R5P-9).
export function needsBothSidesQuestion(locations, bm) {
  const list = locations ?? [];
  const main = bm?.mainLocation?.(list) ?? null;
  const zone = main ? bm.zoneById(main.zoneId) : null;
  if (!zone?.side) return false;
  return list.some(l => { const z = bm.zoneById(l.zoneId); return l !== main && z && z.region === zone.region && z.side && z.side !== zone.side; });
}

// ---------------------------------------------------------------- Körperkarte: grobe Bereiche

// Grobe Bereiche der ersten Stufe (Patientenreview R5P-4): große Tippflächen je Seite, danach eine vergrößerte Detailansicht
// mit den Zonen dieses Bereichs. Rechtecke im Rahmen 100 × 220; dx = Abstand zur Mittellinie (Seite wie in /src/bodymap.mjs).
// Mindestgröße: 20 Einheiten je Seite; bei 240 px Figurbreite (2,4 px je Einheit) also ≥ 48 px.
// [key, view, Geschlecht, Nomen, Zonen-Schlüssel, dx von, dx bis, y von, y bis]; mittige Bereiche: [key, view, Name, Zonen-IDs, halbe Breite, y von, y bis].
const PAIRED_AREAS = [
  ['schulter', 'vorne', 'f', 'Schulter', ['schulter-vorne', 'schulter-aussen'], 10, 36, 34, 58],
  ['arm', 'vorne', 'm', 'Arm (Ellenbeuge)', ['ellenbogen-vorne'], 16, 38, 58, 94],
  ['hand', 'vorne', 'f', 'Hand', ['hand-vorne'], 22, 46, 94, 126],
  ['huefte', 'vorne', 'f', 'Hüfte oder Leiste', ['leiste', 'huefte-aussen'], 0, 22, 100, 124],
  ['oberschenkel', 'vorne', 'm', 'Oberschenkel', ['oberschenkel-vorne'], 0, 21, 124, 150],
  ['knie', 'vorne', 'n', 'Knie', ['knie-vorne', 'knie-innen', 'knie-aussen'], 0, 21, 150, 172],
  ['unterschenkel', 'vorne', 'm', 'Unterschenkel', ['schienbein'], 0, 21, 172, 194],
  ['fuss', 'vorne', 'm', 'Fuß oder Knöchel', ['sprunggelenk-innen', 'sprunggelenk-aussen', 'fuss-vorne'], 0, 21, 194, 220],
  ['schulter', 'hinten', 'f', 'Schulter oder Schulterblatt', ['schulterblatt', 'schulter-hinten'], 10, 36, 34, 62],
  ['arm', 'hinten', 'm', 'Arm (Ellenbogen)', ['ellenbogen-hinten'], 16, 38, 62, 94],
  ['hand', 'hinten', 'f', 'Hand', ['hand-hinten'], 22, 46, 94, 126],
  ['gesaess', 'hinten', 'f', 'Gesäßhälfte oder Hüfte', ['gesaess'], 0, 22, 104, 126],
  ['oberschenkel', 'hinten', 'm', 'Oberschenkel', ['oberschenkel-hinten'], 0, 21, 126, 150],
  ['knie', 'hinten', 'n', 'Knie (Kniekehle)', ['kniekehle'], 0, 21, 150, 170],
  ['unterschenkel', 'hinten', 'f', 'Wade', ['wade'], 0, 21, 170, 194],
  ['fuss', 'hinten', 'f', 'Ferse', ['ferse'], 0, 21, 194, 220]
];
const MID_AREAS = [
  ['hals', 'vorne', 'Hals vorne', ['hals-vorne'], 11, 14, 34],
  ['nacken', 'hinten', 'Nacken', ['nacken'], 11, 16, 40],
  ['ruecken', 'hinten', 'Rücken', ['ruecken-oben', 'ruecken-unten', 'ruecken-unten-seite-rechts', 'ruecken-unten-seite-links'], 10, 40, 104]
];
const ADJ = {rechts: {f: 'Rechte', m: 'Rechter', n: 'Rechtes'}, links: {f: 'Linke', m: 'Linker', n: 'Linkes'}};
export function bodyAreas(bm, view) {
  const xOf = (side, dx) => ((view === 'vorne') === (side === 'rechts') ? 50 - dx : 50 + dx);
  const areas = [];
  for (const [key, v, gender, noun, keys, dx0, dx1, y0, y1] of PAIRED_AREAS.filter(a => a[1] === view)) {
    for (const side of ['rechts', 'links']) {
      const xs = [xOf(side, dx0), xOf(side, dx1)].sort((a, b) => a - b);
      areas.push({id: `${v}-${key}-${side}`, view, side, label: `${ADJ[side][gender]} ${noun}`, zones: keys.map(k => bm.zoneById(`${k}-${side}`)).filter(Boolean),
        rect: {x: xs[0], y: y0, width: xs[1] - xs[0], height: y1 - y0}});
    }
  }
  for (const [key, v, label, ids, half, y0, y1] of MID_AREAS.filter(a => a[1] === view)) {
    areas.push({id: `${v}-${key}`, view, side: null, label, zones: ids.map(id => bm.zoneById(id)).filter(Boolean), rect: {x: 50 - half, y: y0, width: 2 * half, height: y1 - y0}});
  }
  return areas.filter(a => a.zones.length).sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
}
export const AREA_MIN_UNITS = 20;

// ---------------------------------------------------------------- Runde 6: mehrstufige Körperkarte, je Stelle eigene Angaben

// Grober Bereich der Gesamtfigur (bodyAreas: id „<ansicht>-<key>[-<seite>]“) → Bereich für „die ganze Region“ (AREAS in
// /src/bodymap.mjs) und vergrößerte Regionalansichten (REGIONAL_VIEWS). Ohne Regionalansicht bleibt der vergrößerte Ausschnitt der Figur.
export const REGION_PLAN = Object.freeze({
  schulter: Object.freeze({areas: ['schulter'], views: ['schulter-vorne', 'schulter-hinten']}),
  arm: Object.freeze({areas: ['ellenbogen', 'arm'], views: ['ellenbogen-vorne', 'ellenbogen-hinten']}),
  hand: Object.freeze({areas: ['hand'], views: ['hand-innen', 'hand-ruecken']}),
  huefte: Object.freeze({areas: ['huefte'], views: ['huefte-vorne', 'huefte-hinten']}),
  gesaess: Object.freeze({areas: ['huefte'], views: ['huefte-vorne', 'huefte-hinten']}),
  oberschenkel: Object.freeze({areas: ['bein'], views: ['huefte-vorne', 'huefte-hinten']}),
  knie: Object.freeze({areas: ['knie', 'bein'], views: ['knie-vorne', 'knie-hinten']}),
  unterschenkel: Object.freeze({areas: ['bein'], views: []}),
  fuss: Object.freeze({areas: ['fuss'], views: ['fuss-oben', 'fuss-unten']}),
  nacken: Object.freeze({areas: ['nacken'], views: ['ruecken']}),
  ruecken: Object.freeze({areas: ['ruecken-oben', 'ruecken-unten'], views: ['ruecken']}),
  hals: Object.freeze({areas: [], views: []})
});
export const areaKeyOf = coarseId => String(coarseId ?? '').split('-')[1] ?? null;
// Rückseiten-Ansichten: Für die RECHTE Seite liegt die Körpermitte hier links im Bild (bei Vorderansichten rechts).
const BACK_TYPE = new Set(['knie-hinten', 'schulter-hinten', 'ellenbogen-hinten', 'hand-ruecken', 'fuss-unten', 'huefte-hinten', 'ruecken']);
export const isBackView = key => BACK_TYPE.has(key);
// Passende Regionalansicht zur Blickrichtung der Gesamtfigur (Rückansicht → Ansicht von hinten).
export function defaultRegionalView(coarseKey, figureView) {
  const views = REGION_PLAN[coarseKey]?.views ?? [];
  return views.find(v => isBackView(v) === (figureView === 'hinten')) ?? views[0] ?? null;
}
// Beschriftung der Bildränder einer Regionalansicht, bezogen auf die Person: „außen“ / „zur Körpermitte“; Rücken: Seiten.
// Hand und Fuß: Daumen-/Kleinfingerseite bzw. Großzehen-/Kleinzehenseite statt „zur Körpermitte“ (KI-Review A1/A2).
const HAND_FOOT_EDGES = {
  'hand-innen': ['Kleinfingerseite', 'Daumenseite'], 'hand-ruecken': ['Daumenseite', 'Kleinfingerseite'],
  'fuss-oben': ['Großzehenseite (innen)', 'Kleinzehenseite (außen)'], 'fuss-unten': ['Kleinzehenseite (außen)', 'Großzehenseite (innen)']
};
export function regionalEdges(viewKey, side) {
  if (viewKey === 'ruecken') return {left: 'Ihre linke Seite', right: 'Ihre rechte Seite'};
  if (HAND_FOOT_EDGES[viewKey]) { const [l, r] = HAND_FOOT_EDGES[viewKey]; return side === 'links' ? {left: r, right: l} : {left: l, right: r}; }
  const midRight = !isBackView(viewKey) === (side !== 'links');
  return midRight ? {left: 'außen', right: 'zur Körpermitte'} : {left: 'zur Körpermitte', right: 'außen'};
}
// Satz zur Blickrichtung je Ansicht: Seite der Person + Satz der Ansicht (orientation aus /src/bodymap.mjs).
export function regionalSentence(view, side) {
  if (!view) return '';
  const who = view.midline ? '' : `Ihre ${side === 'links' ? 'linke' : 'rechte'} Seite. `;
  return `${who}${view.orientation}`;
}

// Schlichte Umrisse der Regionalansichten im Rahmen 100 × 100, gezeichnet für die RECHTE Körperseite (links gespiegelt,
// wie die Formen in /src/bodymap.mjs). Eigene, einfache Pfade ohne fremde Vorlagen; keine anatomische Genauigkeit.
// Jeder Eintrag: [Klasse, Pfad]; „b“ = Körperfläche, „l“ = Linie (Falte, Wirbelsäule, Kniescheibe).
// Knie und Ellenbogen etwas breiter (KI-Review A5): seitliche Zonen liegen mit ihrer Mitte im Umriss.
// Runde 12 (RD1-1, RP1-15): weiche Umrisse in einer Hand (nur M, L, Q, Z und a – die Tests rechnen die Flächen „b“ nach).
const LEG = 'M28 0 L72 0 Q73 18 77 32 Q84 46 76 60 Q68 76 67 100 L33 100 Q32 76 24 60 Q16 46 23 32 Q27 18 28 0 Z';
const ARM = 'M35 0 L65 0 Q66 20 69 34 Q78 46 68 58 Q63 78 62 100 L38 100 Q37 78 32 58 Q22 46 31 34 Q34 20 35 0 Z';
// Gelenkpunkt als Pfad (Kreis aus zwei Bögen).
const dot = (x, y, r = 1.7) => `M${x - r} ${y} a${r} ${r} 0 1 0 ${2 * r} 0 a${r} ${r} 0 1 0 ${-2 * r} 0`;
const PALM = 'M32 30 L80 30 L80 68 Q78 84 64 86 L42 86 Q30 82 30 68 Z M38 84 L74 84 L74 100 L38 100 Z';
const FINGERS = 'M35 33 L35 8 Q40 2 45 8 L45 33 Z M47 31 L47 3 Q52 -2 57 3 L57 31 Z M59 31 L59 5 Q64 0 69 5 L69 31 Z M71 33 L71 12 Q75 7 79 12 L79 33 Z';
const THUMB = 'M31 66 Q18 64 9 48 Q7 39 13 37 Q19 36 23 44 Q27 52 33 54 Z';
// Waagrecht gespiegelter Pfad (x' = 100 − x) für M, L, Q, Z (absolut) und a (relativ). KI-Review A1/A2: Handfläche und Fuß
// werden aus denselben Formen gespiegelt gezeichnet, damit Umriss und Zonen dieselbe Seite zeigen.
export function flipPath(d) {
  const tokens = String(d).match(/[A-Za-z]|-?\d*\.?\d+/g) ?? [];
  const out = [];
  let cmd = null; let args = [];
  const ARITY = {M: 2, L: 2, Q: 4, a: 7, Z: 0};
  const flush = () => {
    if (!cmd) return;
    const n = ARITY[cmd];
    if (!n) { out.push(cmd); return; }
    for (let i = 0; i < args.length; i += n) {
      const g = args.slice(i, i + n).map(Number);
      if (cmd === 'a') { g[4] = 1 - g[4]; g[5] = -g[5]; } else for (let k = 0; k < g.length; k += 2) g[k] = 100 - g[k];
      out.push(`${cmd}${g.map(v => Math.round(v * 100) / 100).join(' ')}`);
    }
  };
  for (const t of tokens) { if (/[A-Za-z]/.test(t)) { flush(); cmd = t; args = []; if (!(t in ARITY)) throw new Error(`flipPath: ${t}`); } else args.push(t); }
  flush();
  return out.join(' ');
}
const FOOT_TOP = 'M28 24 Q40 20 60 20 Q84 20 90 30 L84 62 L80 100 L24 100 L26 62 Z';
const FOOT_TOES = 'M72 13 a8 9 0 1 0 16 0 a8 9 0 1 0 -16 0 M59 9 a5 6 0 1 0 10 0 a5 6 0 1 0 -10 0 M48 10 a4.5 5.5 0 1 0 9 0 a4.5 5.5 0 1 0 -9 0 M39 13 a4 5 0 1 0 8 0 a4 5 0 1 0 -8 0 M31 17 a3.5 4.5 0 1 0 7 0 a3.5 4.5 0 1 0 -7 0';
const SOLE = 'M16 22 Q22 4 42 6 Q72 6 82 22 Q86 40 76 60 Q70 72 68 84 Q66 98 50 98 Q34 98 32 84 Q30 70 24 56 Q12 38 16 22 Z';
export const REGIONAL_OUTLINES = Object.freeze({
  // Arten: „b“ Körperfläche (jede Zonenmitte liegt darin), „h“ Körperfläche außerhalb des Rahmens, „g“ angedeutete Gegenseite,
  // „l“ Linie (Falte, Wirbelsäule, Kniescheibe), „j“ Gelenkpunkt.
  'knie-vorne': [['b', LEG], ['l', 'M40 45 a10 11 0 1 0 20 0 a10 11 0 1 0 -20 0']],
  'knie-hinten': [['b', LEG], ['l', 'M34 45 Q50 55 66 45']],
  // Schulter von vorn: Arm links im Bild, Achsel als Einschnitt, Rumpf bis zum unteren Rand, Schlüsselbein zum Hals.
  'schulter-vorne': [['b', 'M100 6 Q74 3 52 6 Q26 9 14 22 Q6 32 8 48 Q9 76 13 100 L43 100 Q45 80 47 62 Q50 55 54 62 Q57 80 58 100 L100 100 Z'], ['l', 'M100 27 Q82 24 64 17'], ['j', dot(35, 31)]],
  // Schulterblatt liegt im Rumpf (A14): Rumpf reicht bis zum unteren Bildrand, Achsel als Einschnitt.
  'schulter-hinten': [['b', 'M0 6 Q26 3 48 6 Q74 9 86 22 Q94 32 92 48 Q91 76 87 100 L57 100 Q55 80 53 62 Q50 55 46 62 Q43 80 42 100 L0 100 Z'], ['l', 'M14 50 Q30 44 42 50 Q39 70 26 82 Q16 68 14 50'], ['l', 'M2 12 L2 96'], ['j', dot(65, 31)]],
  'ellenbogen-vorne': [['b', ARM], ['l', 'M39 46 Q50 52 61 46']],
  'ellenbogen-hinten': [['b', ARM], ['l', 'M45 47 a5 5 0 1 0 10 0 a5 5 0 1 0 -10 0']],
  // Rechte Hand: Handfläche mit dem Daumen rechts im Bild, Handrücken mit dem Daumen links (A1/A2).
  'hand-innen': [['b', flipPath(PALM)], ['b', flipPath(FINGERS)], ['b', flipPath(THUMB)], ['l', flipPath('M38 60 Q54 66 72 56')]],
  'hand-ruecken': [['b', PALM], ['b', FINGERS], ['b', THUMB], ['l', 'M40 36 L76 36']],
  // Rechter Fuß: von oben mit der Großzehe links, Sohle mit der Großzehe rechts (A2).
  'fuss-oben': [['b', flipPath(FOOT_TOP)], ['b', flipPath(FOOT_TOES)]],
  'fuss-unten': [['b', flipPath(SOLE)], ['l', flipPath('M26 20 Q50 14 76 22')]],
  // Hüfte von vorn (rechte Seite): Taille oben, Beckenkamm, Oberschenkel; die Körpermitte liegt rechts, das andere Bein ist angedeutet.
  'huefte-vorne': [['g', 'M100 50 Q90 50 87 57 Q88 80 90 100 L100 100 Z'], ['b', 'M100 0 L24 0 Q21 12 13 24 Q7 34 9 48 Q12 76 20 100 L70 100 Q72 76 76 56 Q86 47 100 47 Z'], ['l', 'M75 54 Q58 42 34 18'], ['j', dot(52, 44)]],
  'huefte-hinten': [['g', 'M0 50 Q10 50 13 57 Q12 80 10 100 L0 100 Z'], ['b', 'M0 0 L76 0 Q79 12 87 24 Q93 34 91 48 Q88 76 80 100 L30 100 Q28 76 24 56 Q14 47 0 47 Z'], ['l', 'M25 58 Q48 69 74 55'], ['l', 'M1 12 Q6 30 1 46']],
  // Rücken und Nacken: Hinterkopf oberhalb des Rahmens (sichtbar nur im Nackenausschnitt), Nackenlinie, Wirbelsäule, Schulterblätter.
  'ruecken': [['h', 'M38.5 -8 a11.5 12.5 0 1 0 23 0 a11.5 12.5 0 1 0 -23 0'],
    ['b', 'M43 0 L57 0 Q57.5 7 60 10 Q78 12.5 92 18 Q96 20 95 25 L89 42 Q85 56 85 70 Q86 86 90 100 L10 100 Q14 86 15 70 Q15 56 11 42 L5 25 Q4 20 8 18 Q22 12.5 40 10 Q42.5 7 43 0 Z'],
    ['l', 'M42 -1.5 Q50 4 58 -1.5'], ['l', 'M50 11 L50 84'], ['l', 'M61 27 Q70 23 76 31 Q74 42 63 46'], ['l', 'M39 27 Q30 23 24 31 Q26 42 37 46'], ['l', 'M50 89 L50 100']]
});

// Seite einer Stelle (Zone, Bereich oder Markierung).
export function sideOfLocation(l, bm) {
  return bm?.zoneById?.(l?.zoneId)?.side ?? l?.point?.side ?? l?.side ?? null;
}
// Gleiche Stelle auf der anderen Körperseite (Korrektur einer falschen Seite in einem Schritt). Markierungen in paarigen
// Regionalansichten und auf der Figur werden gespiegelt; die Bestätigung beginnt neu.
export function mirrorLocation(l, bm) {
  const side = sideOfLocation(l, bm);
  if (!side) return null;
  const other = side === 'rechts' ? 'links' : 'rechts';
  const next = {...l, confirmed: false};
  if (l.zoneId && mirrorZoneId(l.zoneId, other)) next.zoneId = mirrorZoneId(l.zoneId, other);
  if (l.point) {
    const regional = bm?.regionalViewByKey?.(l.point.view);
    // Mittige Ansicht (Rücken): Punkt einer seitigen Stelle ebenfalls spiegeln (KI-Review A4), sonst widersprechen Punkt und Seite.
    const flipX = !(regional && regional.midline) || Boolean(side);
    next.point = {...l.point, ...(flipX ? {x: Math.round((100 - l.point.x) * 10) / 10} : {}), ...(l.point.side ? {side: other} : {})};
    delete next.point.zoneId;
    if (l.point.side) next.zoneId = null;
  }
  if (l.drawn) next.drawn = {...l.drawn, points: l.drawn.points.map(([x, y]) => [Math.round((100 - x) * 10) / 10, y])};
  if (l.side) next.side = other;
  next.radiatesTo = (l.radiatesTo ?? []).map(z => mirrorZoneId(z, other) ?? z);
  return next;
}
// Große Fläche: Bereich, der die meisten berührten Zonen enthält (für „Ja, das ist Ihr ganzes rechtes Bein“ ohne Pflichttext).
export function areaForTouched(touched, bm) {
  const zones = (touched ?? []).map(id => bm?.zoneById?.(id)).filter(Boolean);
  const sides = [...new Set(zones.map(z => z.side).filter(Boolean))];
  let best = null;
  for (const a of bm?.AREAS ?? []) {
    const hits = zones.filter(z => a.zoneKeys.includes(z.key)).length;
    if (hits && (!best || hits > best.hits || (hits === best.hits && a.zoneKeys.length > best.area.zoneKeys.length))) best = {area: a, hits};
  }
  if (!best || best.hits < Math.ceil(zones.length / 2)) return null;
  if (best.area.paired && sides.length !== 1) return null;
  return {areaKey: best.area.key, side: best.area.paired ? sides[0] : null};
}

// Werte eines Detailblocks (weitere Stelle) für fieldControl: {feld: wert, unknown: [...], states: {...}} und zurück.
export function detailValues(details, fields) {
  const values = {unknown: [], states: {}};
  for (const [field, v] of Object.entries(details ?? {})) {
    const states = fieldDef(fields, field)?.states ?? [];
    if (v === UNKNOWN) values.unknown.push(field);
    else if (typeof v === 'string' && states.includes(v) && !(fieldDef(fields, field)?.options ?? []).some(o => o.value === v)) values.states[field] = v;
    else values[field] = v;
  }
  return values;
}
export function detailsOf(values, fieldList) {
  const out = {};
  for (const field of fieldList) {
    if (values.states?.[field]) out[field] = values.states[field];
    else if ((values.unknown ?? []).includes(field)) out[field] = UNKNOWN;
    else if (values[field] !== undefined && values[field] !== null && values[field] !== '' && !(Array.isArray(values[field]) && !values[field].length)) out[field] = values[field];
  }
  // Bezug ohne Zahl ergibt keinen Sinn; Tätigkeit nur beim Bezug „Tätigkeit“ (gleich wie beim Server).
  if (!('concern.intensity' in out) || out['concern.intensity'] === UNKNOWN) delete out['concern.intensityRef'];
  return out;
}
// Felder des kompakten Blocks je weiterer Stelle: Kurzliste des Servers, Bezug nur nach einer Zahl (bedingte Folgefrage).
// Alltag je weiterer Stelle (KI-Review P4), kompakt im aufklappbaren Teil.
export const DETAIL_OPTIONAL = Object.freeze(['concern.onset', 'concern.triggers', 'concern.activities']);
export function detailFieldsShown(values, shortlist) {
  return (shortlist ?? []).filter(f => f !== 'concern.intensityRef' || (values['concern.intensity'] !== undefined && !(values.unknown ?? []).includes('concern.intensity') && !values.states?.['concern.intensity']));
}
// Stellen, die noch nicht bestätigt sind (vor „Weiter“ nachfragen, Bestand B04/B09).
export const unconfirmedLocations = locations => (locations ?? []).filter(l => !l.confirmed);

// Kurzer Hinweis auf den Vorgang eines anderen Menschen am selben Gerät (B12): Vorname und Initiale, sonst nichts.
export function ownerLabel(name) {
  const parts = String(name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return null;
  return parts.length > 1 ? `${parts[0]} ${parts.at(-1)[0]}.` : parts[0];
}
// Zeiten immer in der Zeitzone der Praxis (RP1-5, RD1-6): Zeitstempel des Servers sind UTC; gezeigt wird Europe/Berlin – auf der
// Patientenseite und in der Vorbereitung über dieselben Funktionen (berlinParts, stampWord, stampLine, clockOf).
export const TIME_ZONE = 'Europe/Berlin';
const ZONED = /(?:Z|[+-]\d{2}:?\d{2})$/;
let berlinFormat = null;
// {iso: 'JJJJ-MM-TT', time: 'HH:MM'} eines Zeitpunkts in Europe/Berlin. Zeitstempel ohne Zeitzone (geplante Ortszeiten wie
// „2026-12-06T09:00“) gelten schon als Praxiszeit und bleiben unverändert; ein reines Datum hat keine Uhrzeit.
export function berlinParts(value) {
  const raw = value instanceof Date ? value.toISOString() : String(value ?? '');
  const local = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(raw);
  if (!local) return null;
  if (!local[2] || !ZONED.test(raw)) return dateParts(local[1]) ? {iso: local[1], time: local[2] ?? null} : null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return null;
  berlinFormat ??= new Intl.DateTimeFormat('en-CA', {timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
  const part = Object.fromEntries(berlinFormat.formatToParts(d).map(x => [x.type, x.value]));
  return {iso: `${part.year}-${part.month}-${part.day}`, time: `${part.hour === '24' ? '00' : part.hour}:${part.minute}`};
}
// Uhrzeit eines Zeitpunkts in Praxiszeit: „9:05 Uhr“ (eine Schreibweise, ohne führende Null – wie timeWord).
export function clockOf(iso) {
  const p = berlinParts(iso);
  return p?.time ? timeWord(p.time) : null;
}

// Fachbegriffe in Alltagssprache (Bestand B13). Kurz und ohne Bewertung; erscheinen als Hinweis neben Stellen und Fragen.
export const TERMS = Object.freeze([
  ['Leiste', 'Leiste: Übergang vom Bauch zum Oberschenkel.'],
  ['Ellenbeuge', 'Ellenbeuge: Vorderseite des Ellenbogens, dort wo sich der Arm beugt.'],
  ['Ellenbogenspitze', 'Ellenbogenspitze: der spitze Knochen hinten am Ellenbogen.'],
  ['Kniekehle', 'Kniekehle: Rückseite des Knies.'],
  ['Achillessehne', 'Achillessehne: der feste Strang über der Ferse.'],
  ['Innenknöchel', 'Innenknöchel: Knochen innen am Sprunggelenk (zur Körpermitte).'],
  ['Außenknöchel', 'Außenknöchel: Knochen außen am Sprunggelenk.'],
  ['Schulterblatt', 'Schulterblatt: flacher Knochen hinten auf dem Rücken.'],
  ['Fußballen', 'Fußballen: Polster unter dem Vorderfuß, hinter den Zehen.'],
  ['Steißbein', 'Steißbein: unteres Ende der Wirbelsäule.'],
  ['Kortison', 'Kortison: ein entzündungshemmendes Medikament, zum Beispiel als Tablette.'],
  ['Osteoporose', 'Osteoporose: Knochenschwund, die Knochen brechen leichter.'],
  ['Abwehr schwächen', 'Medikamente, die die Abwehr schwächen: zum Beispiel nach einer Organverpflanzung oder bei Rheuma. Wenn Sie unsicher sind, wählen Sie „Weiß ich nicht“.']
]);
export function termsIn(texts) {
  const all = (Array.isArray(texts) ? texts : [texts]).join(' ');
  return TERMS.filter(([word]) => all.includes(word)).map(([, text]) => text);
}

// ================================================================ Runde 12: Datum, Termin, Buchung „Termin zuerst“

// Ein Datumsformat (docs/R12-DESIGN-RICHTUNG.md 3.6): „Dienstag, 8. Dezember · 9:00 Uhr“, kurz „Di, 8. Dez. · 9:00 Uhr“.
const WD_LONG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MONTH_LONG = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const MONTH_SHORT = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sept.', 'Okt.', 'Nov.', 'Dez.'];
export function dateParts(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (Number.isNaN(d.getTime()) || d.getUTCDate() !== Number(m[3])) return null;
  const wd = d.getUTCDay();
  return {iso: `${m[1]}-${m[2]}-${m[3]}`, weekday: WD_LONG[wd], weekdayShort: WEEKDAY[wd], day: Number(m[3]), month: MONTH_LONG[Number(m[2]) - 1], monthShort: MONTH_SHORT[Number(m[2]) - 1], year: Number(m[1])};
}
export const timeWord = hhmm => (/^\d{1,2}:\d{2}/.test(String(hhmm ?? '')) ? `${Number(String(hhmm).split(':')[0])}:${String(hhmm).split(':')[1].slice(0, 2)} Uhr` : '');
export const timeShort = hhmm => timeWord(hhmm).replace(' Uhr', '');
// Jahr nur, wenn der Tag mehr als drei Monate vom Bezugstag entfernt ist (J12-7).
export function longDay(iso, {today = null, year = false} = {}) {
  const p = dateParts(iso);
  if (!p) return '';
  const far = today && dateParts(today) ? Math.abs(Date.parse(p.iso) - Date.parse(dateParts(today).iso)) > 92 * 86400000 : false;
  return `${p.weekday}, ${p.day}. ${p.month}${year || far ? ` ${p.year}` : ''}`;
}
export function shortDayWord(iso) {
  const p = dateParts(iso);
  return p ? `${p.weekdayShort}, ${p.day}. ${p.monthShort}` : '';
}
export const apptLine = (a, opts = {}) => [longDay(a?.date, opts), timeWord(a?.start)].filter(Boolean).join(' · ');
export const apptShort = a => [shortDayWord(a?.date), timeWord(a?.start)].filter(Boolean).join(' · ');
export const durationWord = minutes => (Number(minutes) > 0 ? `etwa ${Number(minutes)} Minuten` : '');
// Zeitpunkt als „8. Dezember, 9:00 Uhr“ (Nachrichten, „gesendet am“) – in Praxiszeit (berlinParts).
export function stampWord(iso) {
  const b = berlinParts(iso);
  const p = b ? dateParts(b.iso) : null;
  return p ? `${p.day}. ${p.month}${b.time ? `, ${timeWord(b.time)}` : ''}` : '';
}
// Zeitpunkt in der einen Terminschreibweise: „Dienstag, 8. Dezember · 9:00 Uhr“ (kurz: „Di, 8. Dez. · 9:00 Uhr“).
export function stampLine(iso, {short = false, today = null} = {}) {
  const b = berlinParts(iso);
  if (!b) return '';
  return [short ? shortDayWord(b.iso) : longDay(b.iso, {today}), b.time ? timeWord(b.time) : ''].filter(Boolean).join(' · ');
}
// Tag im Lesetext: „8. Dezember“ bzw. „8. Dezember 2026“ (Geburtsdatum, „vom …“). Eine Schreibweise statt TT.MM.JJJJ.
export function dayWord(iso, {year = false} = {}) {
  const b = berlinParts(iso);
  const p = b ? dateParts(b.iso) : null;
  return p ? `${p.day}. ${p.month}${year ? ` ${p.year}` : ''}` : '';
}
// Heute und jetzt in Praxiszeit (für „Zurückgesetzt um …“ und Vergleiche mit Terminbeginn).
export const nowParts = (now = new Date()) => berlinParts(now.toISOString());

// Stand eines Termins in Worten (nie nur Farbe). tone: ok | wait | info | off.
export function apptState(a, today = '') {
  if (a?.status === 'cancelled') return {word: 'abgesagt', tone: 'off', icon: 'cross', cls: 'cancelled'};
  if (a?.status === 'booked' && (String(a?.date ?? '') < String(today ?? '') || a.started === true || a.upcoming === false)) return {word: 'vorbei', tone: 'off', icon: 'check', cls: 'past'};
  if (a?.status === 'booked') {
    if (a.patientChange?.type === 'moved') return {word: 'verschoben · gebucht', tone: 'ok', icon: 'check', cls: 'booked'};
    return {word: 'gebucht', tone: 'ok', icon: 'check', cls: 'booked'};
  }
  if (['requested', 'angefragt'].includes(a?.status)) return {word: 'angefragt', tone: 'wait', icon: 'clock', cls: 'requested'};
  return {word: patientWord(a?.statusWord ?? appointmentStatus(a).word), tone: 'info', icon: 'info', cls: 'other'};
}
// Stand der Vorbereitung an der Terminkarte (J12-18): eigener Wortlaut, kein „in Prüfung – wir melden uns“.
export function prepState(prep) {
  const status = prep?.status ?? 'keine';
  if (status === 'gesendet') return {word: 'Vorbereitung gesendet', text: `Ihre Angaben sind bei der Praxis${prep?.confirmedLabel || prep?.confirmedAt ? ` (gesendet am ${prep.confirmedLabel ?? stampWord(prep.confirmedAt)})` : ''}. Sie werden im Termin besprochen.`, action: 'Angaben ergänzen', primary: false};
  if (status === 'wird_ergaenzt') return {word: 'Vorbereitung wird ergänzt', text: 'Sie ergänzen gerade Ihre Angaben. Bitte senden Sie sie am Ende noch einmal.', action: 'Ergänzen fortsetzen', primary: true};
  if (status === 'begonnen') return {word: 'Vorbereitung begonnen', text: `Sie haben angefangen${Number(prep?.remainingMinutes) > 0 ? `. Es ${Number(prep.remainingMinutes) === 1 ? 'fehlt noch etwa 1 Minute' : `fehlen noch etwa ${prep.remainingMinutes} Minuten`}` : ''}.`, action: 'Vorbereitung fortsetzen', primary: true};
  return {word: 'Noch nicht vorbereitet', text: 'Beschreiben Sie vorab Ihre Beschwerden. Das dauert etwa 6 Minuten.', action: 'Jetzt vorbereiten', primary: true};
}
// Kommend: gebucht, nicht vor dem Bezugstag und – wenn der Server es sagt (upcoming:false) – noch nicht begonnen (RP1-14).
export const upcomingOf = (appointments, today = '') => (appointments ?? []).filter(a => a?.status === 'booked' && a.upcoming !== false && String(a.date ?? '') >= String(today ?? '')).sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`));

// Sprechzeiten aus settings.portal.hours (summary vom Server; sonst aus weekly zusammengefasst; nie „undefined“).
export function hoursText(hours) {
  if (!hours || typeof hours !== 'object') return null;
  if (typeof hours.summary === 'string' && hours.summary.trim()) return hours.summary.trim();
  const weekly = hours.weekly;
  if (!weekly || typeof weekly !== 'object') return null;
  const order = ['mo', 'di', 'mi', 'do', 'fr', 'sa', 'so'];
  const names = {mo: 'Mo', di: 'Di', mi: 'Mi', do: 'Do', fr: 'Fr', sa: 'Sa', so: 'So'};
  const hour = t => { const [hh, mm] = String(t).split(':'); return mm === '00' ? String(Number(hh)) : `${Number(hh)}:${mm}`; };
  const spanText = spans => (Array.isArray(spans) ? spans.filter(x => Array.isArray(x) && x.length === 2).map(([a, b]) => `${hour(a)}–${hour(b)}`).join(' und ') : '');
  const runs = [];
  for (const day of order) {
    const text = spanText(weekly[day]);
    if (!text) continue;
    const last = runs.at(-1);
    if (last && last.text === text && order.indexOf(last.to) === order.indexOf(day) - 1) last.to = day; else runs.push({from: day, to: day, text});
  }
  return runs.length ? runs.map(r => `${r.from === r.to ? names[r.from] : `${names[r.from]}–${names[r.to]}`} ${r.text} Uhr`).join(', ') : null;
}

// Buchung „Termin zuerst“ (Z1): Felder je Schritt. Mehr fragt die Buchung nicht; alles Weitere gehört in die Vorbereitung.
export const BOOK_FIELDS = Object.freeze({
  start: ['identity.bookedFor', 'concern.urgentSigns'],
  anliegen: ['concern.region', 'identity.returning', 'identity.insurance', 'identity.accident'],
  daten: ['identity.name', 'identity.birthDate', 'identity.contact.email', 'identity.contact.mobile']
});
export const BOOK_TITLES = Object.freeze({hinweis: 'Bevor Sie beginnen', start: 'Trifft heute ein Warnzeichen zu?', person: 'Für wen ist der Termin?', zeichen: 'Welche Warnzeichen treffen zu?', anliegen: 'Damit wir den passenden Termin finden', termin: 'Wann passt es Ihnen?', daten: 'Ihre Daten', dringend: 'Bitte warten Sie nicht auf einen Termin'});
export const BOOK_STEP_NAMES = Object.freeze(['Vorab', 'Anliegen', 'Termin', 'Ihre Daten']);
// Anrede der Fragen je nach betroffener Person.
export function bookLabel(field, bookedFor = 'selbst') {
  const other = bookedFor === 'kind' ? 'kind' : bookedFor === 'andere' ? 'andere' : 'selbst';
  const L = {
    'concern.region': {selbst: 'Wo haben Sie Beschwerden?', kind: 'Wo hat Ihr Kind Beschwerden?', andere: 'Wo hat die Person Beschwerden?'},
    'identity.returning': {selbst: 'Waren Sie schon einmal bei uns?', kind: 'War Ihr Kind schon einmal bei uns?', andere: 'War die Person schon einmal bei uns?'},
    'identity.sameConcern': {selbst: 'Geht es um dieselben Beschwerden wie beim letzten Mal?', kind: 'Geht es um dieselben Beschwerden wie beim letzten Mal?', andere: 'Geht es um dieselben Beschwerden wie beim letzten Mal?'},
    'identity.insurance': {selbst: 'Wie sind Sie versichert?', kind: 'Wie ist Ihr Kind versichert?', andere: 'Wie ist die Person versichert?'},
    'identity.accident': {selbst: 'Hängen die Beschwerden mit einem Unfall zusammen?', kind: 'Hängen die Beschwerden mit einem Unfall zusammen?', andere: 'Hängen die Beschwerden mit einem Unfall zusammen?'},
    'concern.since': {selbst: 'Seit wann haben Sie die Beschwerden ungefähr?', kind: 'Seit wann hat Ihr Kind die Beschwerden ungefähr?', andere: 'Seit wann hat die Person die Beschwerden ungefähr?'},
    'identity.name': {selbst: 'Vor- und Nachname', kind: 'Vor- und Nachname Ihres Kindes', andere: 'Vor- und Nachname der Person, für die der Termin ist'},
    'identity.birthDate': {selbst: 'Geburtsdatum', kind: 'Geburtsdatum Ihres Kindes', andere: 'Geburtsdatum der Person'},
    'concern.urgentSigns': {selbst: 'Trifft heute eines dieser Warnzeichen zu?', kind: 'Trifft heute bei Ihrem Kind eines dieser Warnzeichen zu?', andere: 'Trifft heute bei der Person eines dieser Warnzeichen zu?'}
  };
  return L[field]?.[other] ?? null;
}
// Prüfung der Angaben im Schritt „Ihre Daten“ (der Server prüft verbindlich; hier nur die verständliche Meldung am Feld).
export function validateBooking(values, {bookedFor = 'selbst', today = null, loggedIn = false, privacyAck = false} = {}) {
  const errors = [];
  const text = f => String(values?.[f] ?? '').trim();
  if (!(loggedIn && bookedFor === 'selbst')) {
    if (text('identity.name').length < 3 || !/\s/.test(text('identity.name'))) errors.push({field: 'identity.name', text: 'Hier fehlen noch Vor- und Nachname.'});
    const birth = parseBirth(values?.birthDay, values?.birthMonth, values?.birthYear, {today});
    if (!birth.iso) errors.push({field: 'identity.birthDate', text: birth.error === 'zukunft' ? 'Das Geburtsdatum liegt in der Zukunft. Bitte prüfen Sie Tag, Monat und Jahr.' : birth.error === 'format' ? 'Dieses Geburtsdatum gibt es nicht. Bitte Tag, Monat und Jahr als Zahlen eingeben, zum Beispiel 12, 4, 1988.' : 'Hier fehlt noch das Geburtsdatum (Tag, Monat, Jahr).'});
  }
  if (bookedFor !== 'selbst') {
    if (text('identity.representative.name').length < 3) errors.push({field: 'identity.representative.name', text: 'Hier fehlt noch Ihr eigener Name.'});
    if (!text('identity.representative.relation')) errors.push({field: 'identity.representative.relation', text: 'Bitte wählen Sie, in welchem Verhältnis Sie zu der Person stehen.'});
  }
  const email = text('identity.contact.email');
  const mobile = text('identity.contact.mobile');
  if (!email && !mobile) errors.push({field: 'identity.contact.email', text: 'Bitte geben Sie eine E-Mail-Adresse oder eine Mobilnummer an (eine genügt, bitte erfunden).'});
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.push({field: 'identity.contact.email', text: 'Diese E-Mail-Adresse sieht unvollständig aus. Beispiel: name@beispiel.test'});
  if (mobile && !/^[0-9 +()/-]{5,30}$/.test(mobile)) errors.push({field: 'identity.contact.mobile', text: 'Die Mobilnummer darf nur Ziffern, Leerzeichen und + ( ) / - enthalten.'});
  if (!privacyAck) errors.push({field: 'privacy', text: 'Bitte bestätigen Sie den Hinweis „Was passiert mit meinen Angaben?“.'});
  return errors;
}
// Buchungscode für die Anzeige („ABCD-EFGH“) und für die Eingabe (nur Buchstaben und Ziffern, groß).
export const normalizeCode = raw => String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
export const displayCode = raw => { const c = normalizeCode(raw); return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : String(raw ?? ''); };
// Testkonto-Kürzel von der Szenariokarte: „test a“, „TEST-A“, „a“ → „TEST-A“.
export function normalizePersonaCode(raw) {
  const c = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (/^TEST[A-Z0-9]$/.test(c)) return `TEST-${c.slice(4)}`;
  if (/^[A-Z]$/.test(c)) return `TEST-${c}`;
  return null;
}
export const findPersona = (personas, raw) => { const id = normalizePersonaCode(raw); return id ? (personas ?? []).find(p => String(p.id).toUpperCase() === id) ?? null : null; };
// Kein sichtbarer Text darf „undefined“, „null“ oder „NaN“ enthalten (D12-1); Prüffunktion für Tests und Browserprüfung.
export const hasLeak = text => /\bundefined\b|\bnull\b|\bNaN\b|\[object Object\]/.test(String(text ?? ''));
// Entwicklerbegriffe, die im Lesetext nichts zu suchen haben (D12-8, T12-12).
export const DEV_WORDS = Object.freeze(['Demo-Text', 'fachlich zu prüfen', 'im Prototyp', '(Demo-Hinweis)', 'Demo-Patient', 'Demo-Anmeldung', 'Demo-Person', 'Demo-Wortlaut']);
export const devWordsIn = text => DEV_WORDS.filter(w => String(text ?? '').includes(w));

// ================================================================ Runde 12, Prüfschleife 1

// Stichwörter vor den Warnzeichen (RP1-9): nur Lesehilfe über dem vollständigen, unveränderten Wortlaut des Servers.
// KI-Festlegung R12, ärztliche Freigabe vor Patientenbetrieb ausstehend. Unbekannte Codes bekommen kein Stichwort.
export const SIGN_KEYWORDS = Object.freeze({
  atemnot_brust: 'Atemnot oder Brustschmerz', blase_darm: 'Blase, Darm oder Taubheit im Schritt', taubheit_laehmung: 'Plötzliche Schwäche oder Lähmung',
  durchblutung: 'Finger oder Zehen blass, kalt, taub', druck_nach_verletzung: 'Schmerz wird unter Gips oder Schiene immer stärker', fehlstellung_offen: 'Fehlstellung oder offene Wunde',
  blutung: 'Starke Blutung', bein_dick_warm: 'Ein Bein dick und warm', fieber: 'Fieber oder Schüttelfrost', nach_eingriff_gelenk: 'Nach Spritze oder Operation: heiß, rot, dick',
  verletzung_gelenk: 'Gelenk nach Unfall sofort dick', starke_schmerzen: 'Plötzlich sehr starke Schmerzen', kind_belastet_nicht: 'Kind tritt plötzlich nicht mehr auf', kind_hinken_fieber: 'Kind hinkt und hat Fieber'
});
// Warnzeichen je Person aus den Regeln des Servers (Wortlaut unverändert): Kinderpunkte nur für Kinder, Erwachsenenpunkte nur für Erwachsene.
export function signOptions(rules, {child = false, fallback = []} = {}) {
  const list = rules?.urgentSigns?.options;
  if (Array.isArray(list) && list.length) {
    return list.filter(o => (child ? !(o.minAge >= 16) : o.maxAge === undefined || o.maxAge === null))
      .map(o => ({value: o.value, label: child ? o.childLabel ?? o.label : o.label, hint: (child ? o.childHint ?? o.hint : o.hint) ?? null}));
  }
  return (fallback ?? []).filter(o => o.value !== 'keine' && (child || !/^kind_/.test(o.value)));
}
// Kommende Termine aller Personen eines Kontos (RP1-4): [{appointment, person, own}] nach Zeit; ohne persons[] die eigene Liste.
export function accountAppointments(state, today = '') {
  const persons = Array.isArray(state?.persons) ? state.persons : [];
  const seen = new Set();
  const out = [];
  const push = (a, person) => { if (!a?.id || seen.has(a.id)) return; seen.add(a.id); out.push({appointment: a, person, own: !person || person.relation === 'selbst'}); };
  const active = persons.find(p => p.active) ?? null;
  for (const a of upcomingOf(state?.appointments ?? [], today)) push(a, persons.find(p => p.id === a.person?.id) ?? active);
  for (const p of persons) for (const a of upcomingOf(p.appointments ?? [], today)) push(a, p);
  return out.sort((x, y) => `${x.appointment.date}${x.appointment.start}`.localeCompare(`${y.appointment.date}${y.appointment.start}`));
}
// Vorname für „Termin für Lena“; ohne Namen ein neutrales Wort.
export const firstName = name => String(name ?? '').trim().split(/\s+/)[0] || 'die Person';
// Wessen Termin: „Mein Termin“ nur für die angemeldete Person selbst, sonst immer mit Namen (RP1-4).
export function apptOwnerTitle(entry) {
  if (!entry || entry.own) return 'Mein Termin';
  return `Termin für ${firstName(entry.person?.name ?? entry.appointment?.person?.name)}`;
}
// Upload-Grenze in Worten (RP1-8), aus den Regeln des Servers.
export function uploadLimitText(rules) {
  const max = Number(rules?.uploads?.maxBytes) || UPLOAD_MAX_BYTES;
  const count = Number(rules?.uploads?.maxPerIntake) || UPLOAD_MAX_COUNT;
  return `PDF oder Foto (JPG, PNG), höchstens ${sizeText(max).replace(',0', '')} je Datei, bis zu ${count} Dateien. Größere Fotos verkleinern wir vor dem Senden automatisch.`;
}
