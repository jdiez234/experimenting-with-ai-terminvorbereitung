// Ausdrücklich gekennzeichnetes DEMO-Regelwerk des Patientenportals (Vertrag: docs/API.md, Seed v10).
// Für den synthetischen Prototyp formuliert und von keiner Praxis fachlich, organisatorisch oder rechtlich
// freigegeben. Nur generische organisatorische Hinweise: keine Praxisangebote, keine Vertragsbedingungen,
// keine Erstattungszusagen, keine automatische Auswahl kostenpflichtiger Leistungen. Der Seed bindet das
// Regelwerk als structuredClone unter settings.portalRules ein. Keine node:-Importe (auch im Browser genutzt).

// Kontaktwege, die eine Patientin wählen kann; im Prototyp wird nichts versendet und niemand angerufen.
const CONTACT = Object.freeze(['portal', 'rueckruf', 'telefon']);
// Buchbare Terminarten (Ids aus APPOINTMENT_TYPES) für den direkten Weg. ESWT, Injektion und postoperative
// Kontrolle bleiben dem Team bzw. ärztlichen Aufträgen vorbehalten (Demo-Annahme).
const BOOKABLE = Object.freeze(['initial', 'followup', 'findings', 'video']);
// Neupatienten: nur Erstvorstellung (wie in src/phone-rules.mjs).
const NEW_PATIENT = Object.freeze(['initial']);
const PRIVATE_NOTE = 'Die Behandlung wird privat nach der Gebührenordnung für Ärzte (GOÄ) abgerechnet; eine Erstattung durch Ihre Versicherung wird nicht zugesagt.';

// Herkunftskennzeichnung aller Festlegungen der Runde 8 (docs/R8-FACHENTSCHEIDUNGEN.md): KI-Fachgremium, keine ärztliche Freigabe.
export const R8_ORIGIN = 'KI-Festlegung R8, ärztliche Freigabe vor Patientenbetrieb ausstehend';
// Runde 10 (docs/R10-SPEZIFIKATION.md): Unterscheidungsfragen, „Ihr Termin“, PR13/PR14, Wissensbasis-Schärfungen.
export const R10_ORIGIN = 'KI-Festlegung R10, ärztliche Freigabe ausstehend';
// Runde 11 (docs/R11-REVIEW-PATIENT.md): Patientenpfad – Hinweise sofort, Kinderliste statt Rücken-Routinefragen, Blutverdünner vor Spritze.
export const R11_ORIGIN = 'KI-Festlegung R11, ärztliche Freigabe ausstehend';
const urgent = (value, label, level, afterHours, keywords, extra = {}) => Object.freeze({value, label, level, afterHours, keywords: Object.freeze([...keywords]), origin: R8_ORIGIN, ...extra});
const path = entry => Object.freeze({...entry, bookableTypes: Object.freeze([...(entry.bookableTypes ?? [])]), newPatientTypes: Object.freeze([...(entry.newPatientTypes ?? [])]),
  requiredDocuments: Object.freeze([...(entry.requiredDocuments ?? [])]), hints: Object.freeze([...(entry.hints ?? [])]), contact: CONTACT});

export const DEMO_PORTAL_RULES = Object.freeze({
  version: 'portal-demo-1',
  demo: true,
  // Freigabe vor Produktivbetrieb: Wege, Unterlagen, Hinweise, Kostenwortlaute, Eskalation, Fragefolge.
  approvedBy: null,
  approvedAt: null,
  note: 'Demo-Regelwerk; vor einem Produktivbetrieb fachlich, organisatorisch und rechtlich freizugeben.',
  // Wege je Versicherungsangabe. directBooking: freie Zeiten werden im Portal angeboten (Kanal portal).
  paths: Object.freeze([
    path({code: 'gkv', label: 'Gesetzlich versichert', bookableTypes: BOOKABLE, newPatientTypes: NEW_PATIENT,
      requiredDocuments: ['Versichertenkarte', 'Überweisung, falls vorhanden'],
      hints: ['Bitte bringen Sie Ihre Versichertenkarte mit. Was Sie sonst mitbringen sollten, zeigen wir Ihnen vor dem Absenden.'], directBooking: true}),
    // PKV und Selbstzahler: Kostenhinweis ohne Erstattungszusage; Buchung erst nach Bestätigung (consentGiven).
    path({code: 'pkv', label: 'Privat versichert', bookableTypes: BOOKABLE, newPatientTypes: NEW_PATIENT,
      requiredDocuments: ['Angaben zu Ihrer Versicherung'],
      hints: ['Die Rechnung bekommen Sie von der Praxis. Ob und wie viel Ihre Versicherung erstattet, können wir nicht zusagen.'], costNote: PRIVATE_NOTE,
      consentText: 'Ich habe den Hinweis zur privaten Abrechnung gelesen.', directBooking: true}),
    path({code: 'selbstzahler', label: 'Selbstzahler', bookableTypes: BOOKABLE, newPatientTypes: NEW_PATIENT,
      requiredDocuments: [],
      hints: ['Die Kosten tragen Sie selbst. Fragen zu den Kosten beantwortet Ihnen das Praxisteam. In dieser Demo sind keine Preise hinterlegt.'],
      costNote: 'Die Behandlung wird Ihnen privat nach der Gebührenordnung für Ärzte (GOÄ) in Rechnung gestellt; eine Erstattung durch Dritte wird nicht zugesagt.',
      consentText: 'Ich habe den Hinweis zur privaten Rechnung gelesen.', directBooking: true}),
    // Unklar: Klärungsweg ohne Sackgasse – Anliegen bleibt vollständig, Terminwunsch oder Rückruf möglich.
    path({code: 'unklar', label: 'Versicherung noch unklar', bookableTypes: [], newPatientTypes: [],
      requiredDocuments: ['Angaben zu Ihrer Versicherung, sobald bekannt'],
      hints: ['Kein Problem. Wir klären das mit Ihnen. Ihr Anliegen geht vollständig an das Team; Sie können einen Termin anfragen oder einen Rückruf wünschen.'], directBooking: false}),
    // Unfall bei der Arbeit, auf dem Arbeitsweg oder in Schule/Kita: gesondert zu prüfender Vorgang, keine Zusagen, keine Direktbuchung.
    path({code: 'unfall', label: 'Unfall bei der Arbeit, auf dem Arbeitsweg oder in Schule oder Kita', bookableTypes: [], newPatientTypes: [],
      requiredDocuments: ['Angaben zum Unfall (wann und wo)'],
      hints: ['Nach einem Unfall bei der Arbeit, auf dem Weg dorthin oder in Schule oder Kita prüft das Team Ihr Anliegen gesondert und meldet sich bei Ihnen. Sie buchen hier keinen Termin.',
        // Hinweis laut fachärztlichem KI-Review (P1, DGUV); ob die Praxis Durchgangsarzt ist, ist eine offene Praxisentscheidung.
        'Nach einem Arbeits-, Wege-, Schul- oder Kita-Unfall ist meist eine Durchgangsärztin oder ein Durchgangsarzt zuständig, auch bei Privatversicherten. Bei einer frischen Verletzung warten Sie bitte nicht auf unseren Rückruf.'], directBooking: false})
  ]),
  // Hauptaktionen der Patientenseite (docs/UX-ROUND-4.md c.3). session: nur mit Demo-Anmeldung.
  // Vertragsnamen bleiben als Aliasse gültig (KIND_ALIASES in src/portal.mjs): neu/termin → beschwerden,
  // rueckfrage → frage, nach_behandlung → veraendert. folgetermin entsteht über requestFollowUp,
  // termin_aendern über changeAppointment (beide keine eigene Kachel).
  kinds: Object.freeze([
    Object.freeze({code: 'beschwerden', label: 'Termin wegen Beschwerden', subtitle: 'Für neue oder wiederkehrende Beschwerden. Auch wenn Sie noch nie bei uns waren.', session: false}),
    Object.freeze({code: 'vorbereiten', label: 'Termin vorbereiten', subtitle: 'Sie haben schon einen Termin? Hier beantworten Sie Fragen vorab.', session: true}),
    Object.freeze({code: 'unterlagen', label: 'Unterlagen senden', subtitle: 'Zum Beispiel Bericht vom MRT, Überweisung, Entlassbrief.', session: false}),
    Object.freeze({code: 'frage', label: 'Frage an die Praxis', subtitle: 'Zu Terminen, Unterlagen oder Abläufen. Nicht für Beschwerden.', session: false}),
    Object.freeze({code: 'veraendert', label: 'Beschwerden haben sich verändert', subtitle: 'Nach einer Behandlung bei uns ist etwas neu oder schlimmer. Der Arzt sieht sich das an.', session: false})
  ]),
  // Interne Arten ohne Kachel.
  internalKinds: Object.freeze([
    Object.freeze({code: 'folgetermin', label: 'Terminwunsch zu einer Empfehlung der Praxis'}),
    Object.freeze({code: 'termin_aendern', label: 'Termin absagen oder verschieben'}),
    Object.freeze({code: 'voranamnese', label: 'Terminvorbereitung: Beschwerden schildern'})
  ]),
  // Warnzeichen-Frage (Schritt 1, unabhängig vom Versicherungsweg). Jede Option verweist auf Wörter aus
  // settings.phoneRules.escalation.keywords. Runde 8 (O3, docs/R8-FACHENTSCHEIDUNGEN.md): vollständig neu formuliert, je Option
  // eine Stufe (level: sofort | heute, für den Patienten unsichtbar) und ein Ziel außerhalb der Sprechzeiten (afterHours:
  // 112 | notaufnahme | 116117). Reihenfolge: zuerst Stufe „sofort“. childLabel: Elternansprache im Kinderpfad (O10).
  // minAge/maxAge: nur für diese Altersgruppe angeboten (Alter unbekannt → Erwachsenenliste). Alles KI-Festlegung R8.
  urgentSigns: Object.freeze({
    reviewStatus: 'KI-Festlegung R8, ärztliche Freigabe ausstehend',
    origin: R8_ORIGIN,
    options: Object.freeze([
      urgent('atemnot_brust', 'Atemnot, Schmerzen oder Druck in der Brust', 'sofort', '112', ['atemnot', 'brustschmerzen', 'luftnot'],
        {childLabel: 'Ihr Kind hat Atemnot, Schmerzen oder Druck in der Brust'}),
      urgent('blase_darm', 'Seit Kurzem: Sie können kein Wasser lassen, verlieren ungewollt Urin oder Stuhl, oder Po, Innenseite der Oberschenkel oder Intimbereich fühlen sich taub an', 'sofort', '112', ['wasser lassen', 'inkontinenz'],
        {childLabel: 'Seit Kurzem: Ihr Kind kann kein Wasser lassen, verliert ungewollt Urin oder Stuhl, oder Po, Innenseite der Oberschenkel oder Intimbereich fühlen sich taub an'}),
      // „Kribbeln“ bewusst nicht enthalten (O3/O6): Kribbeln allein ist eine Beobachtung je Stelle.
      urgent('taubheit_laehmung', 'Seit Kurzem (Stunden oder wenige Tage): Arm, Hand, Bein oder Fuß ist plötzlich deutlich schwächer oder lässt sich nicht mehr bewegen, oder beide Beine werden taub', 'sofort', '112', ['lähmung', 'gelähmt'],
        {childLabel: 'Seit Kurzem (Stunden oder wenige Tage): Bei Ihrem Kind ist Arm, Hand, Bein oder Fuß plötzlich deutlich schwächer oder lässt sich nicht mehr bewegen, oder beide Beine werden taub'}),
      urgent('durchblutung', 'Finger oder Zehen sind blass, blau oder kalt und fühlen sich taub an – besonders nach einer Verletzung oder unter Gips, Schiene oder Verband', 'sofort', '112', ['gips zu eng', 'schiene zu eng'],
        {childLabel: 'Die Finger oder Zehen Ihres Kindes sind blass, blau oder kalt und fühlen sich taub an – besonders nach einer Verletzung oder unter Gips, Schiene oder Verband'}),
      urgent('druck_nach_verletzung', 'Nach einer Verletzung oder unter Gips oder Schiene: Die Schmerzen werden immer stärker, auch in Ruhe und trotz Schmerzmittel, und die Haut ist prall und gespannt', 'sofort', 'notaufnahme', [],
        {childLabel: 'Nach einer Verletzung oder unter Gips oder Schiene: Die Schmerzen Ihres Kindes werden immer stärker, auch in Ruhe und trotz Schmerzmittel, und die Haut ist prall und gespannt'}),
      urgent('fehlstellung_offen', 'Nach einem Sturz oder Unfall: Arm oder Bein steht schief, ein Gelenk ist herausgesprungen, oder über der Verletzung ist eine offene Wunde', 'sofort', 'notaufnahme', ['ausgerenkt', 'rausgesprungen', 'herausgesprungen', 'steht schief', 'verformt', 'wunde offen'],
        {childLabel: 'Nach einem Sturz oder Unfall: Bei Ihrem Kind steht Arm oder Bein schief, ein Gelenk ist herausgesprungen, oder über der Verletzung ist eine offene Wunde'}),
      urgent('blutung', 'Starke Blutung, die nicht aufhört', 'sofort', '112', ['blutung'], {childLabel: 'Ihr Kind hat eine starke Blutung, die nicht aufhört'}),
      // Thrombose ohne Bedingung „nach OP“ (F5); kommen Atemnot oder Brustschmerz hinzu, gilt atemnot_brust (sofort). Nicht im Kinderpfad.
      // Runde 8, Review M8-11: enger gefasst (dicker als das andere UND warm/gespannt/schmerzhaft), damit nicht jeder Beinschmerz eskaliert.
      urgent('bein_dick_warm', 'Ein Bein oder eine Wade ist seit Kurzem dicker als das andere und fühlt sich warm, gespannt oder schmerzhaft an – vor allem nach einer Operation, mit Gips oder Schiene, nach Bettlägerigkeit oder einer langen Reise', 'heute', '116117', ['wade geschwollen', 'wade dick', 'bein geschwollen', 'bein dick', 'thrombose'],
        {minAge: 16}),
      // Schwelle 38 °C und Kontext: Praxisfestlegung (Entwurf).
      urgent('fieber', 'Fieber ab 38 °C (gemessen) oder Schüttelfrost – zusammen mit Ihren Gelenk- oder Rückenbeschwerden', 'heute', '116117', ['fieber', 'schüttelfrost'],
        {hint: 'Nicht gemessen? Wählen Sie das, wenn Sie Schüttelfrost haben oder sich fiebrig krank fühlen.',
          childLabel: 'Ihr Kind hat Fieber ab 38 °C (gemessen) oder Schüttelfrost – zusammen mit seinen Gelenk- oder Rückenbeschwerden',
          childHint: 'Nicht gemessen? Wählen Sie das, wenn Ihr Kind Schüttelfrost hat oder fiebrig krank wirkt.'}),
      // Zeitfenster 6 Wochen: Praxisfestlegung (Entwurf). Spätere Infektzeichen an einem Implantat deckt die Praxisregel PR5 ab.
      urgent('nach_eingriff_gelenk', 'In den letzten 6 Wochen eine Spritze ins Gelenk oder eine Operation: Die Stelle wird dicker, heißer oder röter, die Wunde nässt oder eitert, oder Fieber kommt dazu', 'heute', '116117', ['nässt', 'gelenk heiß', 'eiter'],
        {childLabel: 'Ihr Kind hatte in den letzten 6 Wochen eine Spritze ins Gelenk oder eine Operation: Die Stelle wird dicker, heißer oder röter, die Wunde nässt oder eitert, oder Fieber kommt dazu'}),
      urgent('verletzung_gelenk', 'Nach einem Sturz oder Unfall in den letzten Tagen: Das Gelenk ist sofort dick geworden, lässt sich nicht mehr strecken oder beugen, oder Sie können nicht auftreten bzw. den Arm nicht benutzen', 'heute', 'notaufnahme', ['nicht auftreten', 'nicht belasten'],
        {childLabel: 'Nach einem Sturz oder Unfall in den letzten Tagen: Das Gelenk ist sofort dick geworden, lässt sich nicht mehr strecken oder beugen, oder Ihr Kind kann nicht auftreten bzw. den Arm nicht benutzen'}),
      urgent('starke_schmerzen', 'Plötzlich sehr starke Schmerzen, ganz anders als Ihre bisherigen Beschwerden, die auch in Ruhe und mit Schmerzmittel nicht nachlassen', 'heute', '116117', ['starke schmerzen', 'unerträglich'],
        {childLabel: 'Ihr Kind hat plötzlich sehr starke Schmerzen, ganz anders als bisher, die auch in Ruhe und mit Schmerzmittel nicht nachlassen'}),
      // Nur Kinderpfad (< 16 Jahre, O10): Hinken ohne Fieber ist kein Warnzeichen.
      // Review M8-7 (Praxisfestlegung (Entwurf), vorsichtigere Variante): plötzliches Nicht-Belasten beim Kind auch ohne Unfall und ohne Fieber.
      urgent('kind_belastet_nicht', 'Ihr Kind kann seit heute oder gestern plötzlich nicht mehr auftreten oder ein Bein nicht belasten – auch ohne Unfall und ohne Fieber', 'heute', 'notaufnahme', [], {maxAge: 15}),
      urgent('kind_hinken_fieber', 'Ihr Kind hinkt plötzlich, will ein Bein nicht belasten oder einen Arm nicht bewegen – und hat Fieber oder wirkt krank', 'heute', 'notaufnahme', [], {maxAge: 15})
    ]),
    // Altwerte bleiben lesbar (gespeicherte Vorgänge vor Runde 8): nach_operation → wie bein_dick_warm; sturz_unfall_heute → Stufe heute.
    legacy: Object.freeze({
      nach_operation: Object.freeze({label: 'Nach einer Operation: Wade schmerzt, ist geschwollen oder warm, oder Atemnot (Wortlaut vor Runde 8)', level: 'heute', afterHours: '116117', replacedBy: 'bein_dick_warm'}),
      sturz_unfall_heute: Object.freeze({label: 'Sturz oder Unfall heute (Wortlaut vor Runde 8)', level: 'heute', afterHours: 'notaufnahme', replacedBy: null})
    }),
    // „Nein, heute nichts davon“ erzeugt keinen Text und keine Entwarnung.
    none: Object.freeze({value: 'keine', label: 'Nein, heute nichts davon'}),
    // Fester Satz unter der Liste (O3) und über der Kinderliste (O10).
    footer: 'Wenn Sie glauben, dass es ein Notfall ist: Rufen Sie 112.',
    childHeader: 'Wenn Ihr Kind sehr krank wirkt, kaum zu wecken ist oder schlecht Luft bekommt: Rufen Sie 112.',
    // Review M8-9: fester 112-Satz auch über der Erwachsenenliste (schwer krank, verwirrt, Luftnot). KI-Festlegung R8.
    adultHeader: 'Wenn Sie sich sehr krank fühlen, verwirrt sind oder kaum Luft bekommen: Rufen Sie 112.',
    // „Weiß ich nicht“: Flag unklar, keine Direktbuchung (nur Terminwunsch oder Rückruf).
    unknownBlocksBooking: true
  }),
  // Absage- und Änderungsfrist: dieselben Werte wie die Telefonassistenz (eine Quelle der Wahrheit). Das Portal
  // ändert Termine nie selbst; jeder Wunsch geht als Vorgang an das Team (kein stilles Löschen).
  cancel: Object.freeze({source: 'settings.phoneRules.cancel'}),
  reschedule: Object.freeze({source: 'settings.phoneRules.reschedule'}),
  // Rückfragen der Praxis an die Patientin: höchstens 3 Punkte, je Vorgang eine offene (Vorschlag UX-Runde 4).
  teamQuestions: Object.freeze({maxItems: 3, maxOpen: 1}),
  // Höchstzahl adaptiver Folgefragen je Vorgang; Offenes danach wird eine Aufgabe für das Team (Demo-Annahme).
  maxQuestions: 8,
  // Dringlichkeitserkennung und Wortlaut stammen aus settings.phoneRules.escalation (eine Quelle der Wahrheit).
  escalation: Object.freeze({
    source: 'settings.phoneRules.escalation',
    reviewStatus: 'fachlich zu prüfen',
    label: 'Hinweis auf mögliche Dringlichkeit (Wortliste, fachlich zu prüfen)',
    portalNote: 'Über das Portal wird in diesem Fall kein Termin angeboten.'
  }),
  // Aufbewahrung nicht eingereichter Entwürfe im Server in Tagen (Demo-Annahme, vor Produktivbetrieb festzulegen).
  draftRetentionDays: 7,
  // Upload-Grenzen (Demo-Annahme laut Vertrag).
  uploads: Object.freeze({types: Object.freeze(['application/pdf', 'image/png', 'image/jpeg']), maxBytes: 2 * 1024 * 1024, maxPerIntake: 5})
});

// ---------------------------------------------------------------- Sprechzeiten (Runde 8, O4)

// Format settings.portal.hours: {timezone, origin, weekly: {mo: [['08:00','12:00'], …], …, so: []}, closedDates: ['JJJJ-MM-TT'], closingSoonMinutes}.
// Im Demo aus den Kalenderzeiten abgeleitet und so gekennzeichnet (Praxisfestlegung (Entwurf), damit beide Textvarianten prüfbar sind).
export const WEEKDAY_KEYS = Object.freeze(['so', 'mo', 'di', 'mi', 'do', 'fr', 'sa']);
export const DEMO_HOURS_ORIGIN = 'Demo: aus Kalenderzeiten abgeleitet';
export function demoHoursFromCalendar(settings) {
  const days = settings?.workingWeekdays ?? [1, 2, 3, 4, 5];
  const {dayStart = '08:00', dayEnd = '17:00', breakStart = null, breakEnd = null} = settings ?? {};
  const blocks = breakStart && breakEnd ? [[dayStart, breakStart], [breakEnd, dayEnd]] : [[dayStart, dayEnd]];
  const weekly = Object.fromEntries(WEEKDAY_KEYS.map((key, index) => [key, days.includes(index) ? blocks.map(b => [...b]) : []]));
  return {timezone: 'Europe/Berlin', origin: DEMO_HOURS_ORIGIN, weekly, closedDates: [], closingSoonMinutes: 30};
}
const toMinutes = hhmm => { const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm ?? '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
// Zustand der Praxis zu Datum und Uhrzeit: {state: offen | schliesst_bald | geschlossen | unbekannt, closesAt}. Ohne Sprechzeiten: unbekannt.
export function practiceOpenInfo(hours, isoDate, hhmm) {
  const now = toMinutes(hhmm);
  if (!hours || typeof hours !== 'object' || !hours.weekly || !/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate ?? '')) || now === null) return {state: 'unbekannt', closesAt: null};
  if ((hours.closedDates ?? []).includes(isoDate)) return {state: 'geschlossen', closesAt: null};
  const day = WEEKDAY_KEYS[new Date(`${isoDate}T00:00:00Z`).getUTCDay()];
  const block = (hours.weekly[day] ?? []).find(([from, to]) => toMinutes(from) <= now && now < toMinutes(to));
  if (!block) return {state: 'geschlossen', closesAt: null};
  // Ende des letzten zusammenhängenden Tagesblocks („bis … Uhr“); bald schließen gilt für das Ende des laufenden Blocks.
  const soon = toMinutes(block[1]) - now <= (hours.closingSoonMinutes ?? 30);
  return {state: soon ? 'schliesst_bald' : 'offen', closesAt: block[1]};
}
export const practiceOpenState = (hours, isoDate, hhmm) => practiceOpenInfo(hours, isoDate, hhmm).state;
// Nächster Öffnungsbeginn ab Datum und Uhrzeit (innerhalb von 14 Tagen): {date, time} oder null (ohne Sprechzeiten).
// Praxisreview A8-6: Teamaufgaben, die außerhalb der Sprechzeiten eingehen, werden zum nächsten Öffnungsbeginn fällig.
export function nextOpening(hours, isoDate, hhmm) {
  const now = toMinutes(hhmm);
  if (!hours || typeof hours !== 'object' || !hours.weekly || !/^\d{4}-\d{2}-\d{2}$/.test(String(isoDate ?? '')) || now === null) return null;
  const start = new Date(`${isoDate}T00:00:00Z`);
  for (let i = 0; i < 14; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    const date = d.toISOString().slice(0, 10);
    if ((hours.closedDates ?? []).includes(date)) continue;
    const blocks = (hours.weekly[WEEKDAY_KEYS[d.getUTCDay()]] ?? []).filter(([from]) => i > 0 || toMinutes(from) > now);
    if (blocks.length) return {date, time: blocks.map(b => b[0]).sort()[0]};
  }
  return null;
}

// Runde 12 (J12-11): Sprechzeiten in einem Satz für die Patientenseite, z. B. „Mo–Fr 8–12 und 13–17 Uhr“. Tage mit gleichen Zeiten werden
// zusammengefasst; ohne Sprechzeiten null.
const DAY_SHORT = {mo: 'Mo', di: 'Di', mi: 'Mi', do: 'Do', fr: 'Fr', sa: 'Sa', so: 'So'};
const DAY_ORDER = ['mo', 'di', 'mi', 'do', 'fr', 'sa', 'so'];
const hourText = hhmm => { const [h, m] = String(hhmm).split(':'); return m === '00' ? String(Number(h)) : `${Number(h)}:${m}`; };
export function hoursSummary(hours) {
  if (!hours?.weekly) return null;
  const keys = DAY_ORDER.filter(k => k in hours.weekly);
  const text = k => (hours.weekly[k] ?? []).map(([from, to]) => `${hourText(from)}–${hourText(to)}`).join(' und ');
  const groups = [];
  for (const k of keys) {
    const t = text(k);
    if (!t) continue;
    const last = groups.at(-1);
    if (last && last.text === t && keys.indexOf(last.to) === keys.indexOf(k) - 1) last.to = k;
    else groups.push({from: k, to: k, text: t});
  }
  if (!groups.length) return null;
  return groups.map(g => `${g.from === g.to ? DAY_SHORT[g.from] ?? g.from : `${DAY_SHORT[g.from] ?? g.from}–${DAY_SHORT[g.to] ?? g.to}`} ${g.text} Uhr`).join(', ');
}
