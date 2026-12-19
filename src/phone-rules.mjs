// Ausdrücklich gekennzeichnetes DEMO-Regelwerk der Telefonassistenz (Vertrag: docs/API.md, Seed v6/v7).
// Alle Werte sind für den synthetischen Prototyp erfunden und von keiner Praxis fachlich freigegeben.
// Der Seed bindet das Regelwerk als structuredClone unter settings.phoneRules ein; die Terminlogik in
// src/phone.mjs liest ausschließlich diese Kopie (eine ärztliche Freigabe ändert nur approvedBy/approvedAt).
// Keine node:-Importe: die Datei bleibt auch im Browser nutzbar.

export const DEMO_PHONE_RULES = Object.freeze({
  // Kennung, die jede Telefonbuchung am Termin trägt (rulesVersion).
  version: 'demo-1',
  // Bleibt 'demo': ohne echte Telefonanbindung gibt es keine produktive Aktivierung.
  status: 'demo',
  // Ärztliche Freigabe dieser Version (approvePhoneRules); anfangs nicht freigegeben.
  approvedBy: null,
  approvedAt: null,
  // Terminarten aus APPOINTMENT_TYPES. bookable: von der Assistenz vergebbar; newPatients: auch für
  // Neupatienten; prep: Vorbereitungshinweise in der Zusammenfassung; manualReview: Buchung wird mit
  // Prüfaufgabe für das Team versehen (Terminart braucht organisatorische Rücksprache).
  types: Object.freeze([
    // Erstvorstellung: einzige Terminart für Neupatienten.
    Object.freeze({id: 'initial', bookable: true, newPatients: true, prep: Object.freeze(['Versichertenkarte', 'Vorbefunde und Bildgebung, falls vorhanden', 'Überweisung, falls vorhanden']), manualReview: false}),
    // Verlaufskontrolle: nur Bestandspatienten.
    Object.freeze({id: 'followup', bookable: true, newPatients: false, prep: Object.freeze(['Versichertenkarte']), manualReview: false}),
    // Postoperative Kontrolle (Demo-Annahme, fachlich nicht validiert): nur Bestandspatienten; Unterlagen der Operation mitbringen.
    Object.freeze({id: 'postop', bookable: true, newPatients: false, prep: Object.freeze(['OP-Bericht oder Entlassbrief, falls vorhanden', 'Angaben zu Thromboseprophylaxe und Belastungsvorgabe laut Entlassbrief (Demo-Annahme)']), manualReview: false}),
    // Befundgespräch: nur Bestandspatienten; externe Befunde vorab an die Praxis.
    Object.freeze({id: 'findings', bookable: true, newPatients: false, prep: Object.freeze(['Versichertenkarte', 'Externe Befunde, falls noch nicht in der Praxis']), manualReview: false}),
    // Videosprechstunde: nur Bestandspatienten; Zugangsdaten verschickt das Team (nicht die Assistenz).
    Object.freeze({id: 'video', bookable: true, newPatients: false, prep: Object.freeze(['Gerät mit Kamera und Mikrofon', 'Ruhiger Ort; Zugangsdaten folgen durch das Team']), manualReview: false}),
    // ESWT-Folgetermin: nur Bestandspatienten, Team prüft Serienplanung und Kostenklärung.
    Object.freeze({id: 'eswt', bookable: true, newPatients: false, prep: Object.freeze(['Versichertenkarte', 'Unterlagen der bisherigen Serientermine']), manualReview: true}),
    // Injektions-Folgetermin: nur Bestandspatienten, Team prüft die ärztliche Planung.
    Object.freeze({id: 'injection', bookable: true, newPatients: false, prep: Object.freeze(['Versichertenkarte', 'Aktuelle Medikamentenliste']), manualReview: true})
  ]),
  // Arbeitszeit und Pause stammen aus settings (dayStart, dayEnd, breakStart, breakEnd, workingWeekdays).
  hours: Object.freeze({source: 'settings'}),
  // Sperrzeiten, Puffer, Vorlauf (Kanal phone) und Horizont stehen seit Seed v7 in settings.scheduling
  // (src/scheduling.mjs, DEMO_SCHEDULING); die Telefonlogik liest sie über rulesOf/phoneRulesView.
  scheduling: 'settings.scheduling',
  // Verschieben nur bis minHoursBefore Stunden vor Terminbeginn, sonst Übergabe ans Team.
  reschedule: Object.freeze({minHoursBefore: 24}),
  // Absagen nur bis minHoursBefore Stunden vor Terminbeginn, sonst Übergabe ans Team.
  cancel: Object.freeze({minHoursBefore: 24}),
  // Schlüsselwörter (ganze Wörter, ohne Groß-/Kleinschreibung) führen sofort zur Übergabe ans Team.
  // Keine medizinische Einordnung: die Assistenz erkennt nur Wörter und leitet weiter.
  // Eskalation: Der Wortlaut (Hinweis auf 112 und 116 117) ist ein Demo-Vorschlag und fachlich zu prüfen; eine
  // ärztliche Freigabe des Textes steht aus (reviewStatus). Keine medizinische Einordnung durch das System.
  escalation: Object.freeze({
    reviewStatus: 'fachlich zu prüfen',
    keywords: Object.freeze(['notfall', 'starke schmerzen', 'starken schmerzen', 'taubheit', 'taub', 'lähmung', 'gelähmt', 'fieber', 'atemnot', 'luftnot', 'sturz heute', 'heute gestürzt', 'blut', 'blutet', 'blutung', 'bewusstlos', 'brustschmerzen', 'taubheitsgefühl', 'taubheitsgefuehl', 'lähmungserscheinungen', 'laehmungserscheinungen', 'gestern gestürzt', 'gestern gestuerzt', 'blutig', 'stark blutend', 'unfall heute', 'heute unfall', 'gerade unfall', 'unfall gerade', 'gestern unfall', 'unfall gestern', 'gebrochen', 'bruch', 'wade dick', 'wade geschwollen', 'thrombose', 'bein geschwollen', 'bein dick', 'wasser lassen', 'blase', 'inkontinenz', 'fuß nicht heben', 'fuss nicht heben', 'fuß nicht mehr heben', 'fuss nicht mehr heben', 'kraftlos', 'schwach', 'gips zu eng', 'schiene zu eng', 'ausgerenkt', 'rausgesprungen', 'herausgesprungen', 'steht schief', 'verformt', 'blau', 'kalt', 'unerträglich', 'unertraeglich', 'nicht auftreten', 'nicht belasten', 'nicht mehr auftreten', 'schwindelig', 'schwindel', 'erbrochen', 'übergeben', 'uebergeben', 'schüttelfrost', 'schuettelfrost', 'eiter', 'nässt', 'naesst', 'wunde offen', 'gelenk heiß', 'gelenk heiss', 'gelenk rot', 'gelenk geschwollen', 'heiß und rot', 'heiss und rot', 'rot und dick', 'dick geschwollen', 'verunfallt', 'wunde offen', 'wunde läuft', 'wunde laeuft',
      // Laienformulierungen mit „nicht“/„kein“ sind positive Zeichen (Lähmung, Kaudasyndrom, Belastungsunfähigkeit); KI-Review M1, fachlich zu prüfen.
      'kein wasser lassen', 'nicht wasser lassen', 'nicht mehr bewegen', 'nicht bewegen', 'nicht strecken', 'nicht mehr strecken', 'nicht laufen', 'nicht mehr laufen', 'stuhl nicht halten', 'nicht halten']),
    message: 'Das klingt dringlich. Bei Lebensgefahr wählen Sie bitte sofort die 112; außerhalb der Sprechzeiten erreichen Sie den ärztlichen Bereitschaftsdienst unter 116 117. Während der Sprechzeiten kommen Sie bei starken Beschwerden bitte direkt in die Praxis oder in eine Notaufnahme. Ich gebe Ihr Anliegen jetzt dringlich an das Praxisteam weiter; bitte bleiben Sie telefonisch erreichbar. Ich buche keinen Termin.'
  }),
  // Pflichtangaben zur Identität; Bestandspatienten müssen zu genau einem Fall passen.
  identity: Object.freeze({fields: Object.freeze(['name', 'birthDate']), maxAttempts: 2}),
  // Gründe, aus denen ein Vorgang an das Team geht (Aufgabentitel nennt nur den Grund).
  manualReview: Object.freeze({
    reasons: Object.freeze([
      'Dringlichkeit genannt',
      'Wunsch nach einem Teammitglied',
      'Anliegen dreimal unklar',
      'Identität nicht bestätigt',
      'Frist für Änderung oder Absage unterschritten',
      'Kein freier Termin im Regelzeitraum',
      'Allgemeine Frage an das Team',
      'Terminart nicht über die Assistenz buchbar',
      'Telefonbuchung mit Prüfvorbehalt',
      'Termin nicht über die Assistenz änderbar'
    ])
  })
});

// Textnormalisierung für die Wortlisten (ganze Wörter, ohne Groß-/Kleinschreibung, Umlaute gefaltet).
// Gemeinsam genutzt von Telefonassistenz (src/phone.mjs) und Patientenportal (src/portal.mjs).
const fold = value => String(value ?? '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
const words = value => ` ${fold(value).replace(/[^a-z0-9]+/g, ' ').trim()} `;
const has = (padded, phrases) => phrases.some(phrase => padded.includes(` ${fold(phrase).replace(/[^a-z0-9]+/g, ' ').trim()} `));
export const PHONE_TEXT = Object.freeze({fold, words, has});
// Erstes Eskalationswort aus `keywords`, das als ganzes Wort im Text steht (oder null).
export const escalationKeywordIn = (text, keywords = DEMO_PHONE_RULES.escalation.keywords) => (keywords ?? []).find(k => has(words(text), [k])) ?? null;

// Beschwerdeerkennung (fachlich zu prüfende Demo-Annahme): Körperteil + Beschwerdewort oder Beschwerde nach Eingriff.
// Kinder nur zusammen mit einer Beschwerde oder einem Sturz; Schwangerschaft ist ein Grund für manuelle Prüfung (fachlich zu prüfen).
export const COMPLAINT_PATTERNS = Object.freeze({
  bodyPart: /(?<![a-zäöüß])(knie|hüfte|huefte|schulter|rücken|ruecken|nacken|hand|handgelenk|fuß|fuss|sprunggelenk|ellenbogen|arm|bein|wade|finger|zeh|gelenk|wunde|narbe|kopf)(?![a-zäöüß])/i,
  complaint: /(?<![a-zäöüß])(schmerz\w*|geschwollen|angeschwollen|schwellung|dick|heiß|heiss|rot|gerötet|geroetet|taub|kribbel\w*|blau|kalt|eiter|nässt|naesst|flüssigkeit|fluessigkeit|sekret|läuft aus|laeuft aus|fieber|schüttelfrost|schuettelfrost|nicht (mehr )?(heben|auftreten|belasten|bewegen|strecken|beugen)|unerträglich|unertraeglich|kraftlos|gelähmt|gelaehmt|verdreht|umgeknickt|gestürzt|gestuerzt|gefallen)(?![a-zäöüß])/i,
  child: /(?<![a-zäöüß])(kind|sohn|tochter|\d{1,2} jahre alt|jährige[rs]?)(?![a-zäöüß])/i,
  pregnancy: /(?<![a-zäöüß])(schwanger\w*)(?![a-zäöüß])/i,
  procedure: /(?<![a-zäöüß])(spritze|injektion|operiert|operation|op|arthroskopie|eingriff|gips|schiene|verband|wunde)(?![a-zäöüß])/i,
  // R13 Schleife 2 (RM2-2, fachlich zu prüfen): Schmerz-Komposita („Knieschmerzen“) gelten als Körperteil plus Beschwerde.
  painCompound: /(?<![a-zäöüß])(knie|hüft|hueft|schulter|rücken|ruecken|nacken|hand|handgelenk|fuß|fuss|sprunggelenk|ellenbogen|ellbogen|arm|bein|waden?|finger|zehen?|gelenk|kopf|kreuz|hals|leisten)\w*schmerz\w*/i,
  // Starke Schmerzen in jeder Form („starke Knieschmerzen“, „heftige Schmerzen“, „sehr starke Rückenschmerzen“).
  strongPain: /(?<![a-zäöüß])(stark\w*|heftig\w*|massiv\w*|extrem\w*|unerträglich\w*|unertraeglich\w*|höllisch\w*|hoellisch\w*)\s+(\w+\s+)?\w*schmerz\w*/i,
  // Sturz bzw. Unfall: dringlich zusammen mit einer Beschwerde (Schmerz, Schwellung, Bewegung eingeschränkt).
  fall: /(?<![a-zäöüß])(gestürzt|gestuerzt|sturz|hingefallen|gefallen|ausgerutscht|umgeknickt|unfall\w*|verunfallt|verunglückt|verungluekt|verunglueckt)(?![a-zäöüß])/i,
  // Kaum gehfähig.
  cantWalk: /(?<![a-zäöüß])kaum\s+(noch\s+)?(laufen|gehen|auftreten|stehen|belasten|bewegen)(?![a-zäöüß])/i,
  // Beschwerdewort ohne Körperteil (für „nie ‚nicht verstanden‘ bei erkannter Beschwerde“).
  complaintWord: /schmerz|(?<![a-zäöüß])(tut\s+(so\s+)?weh|weh\s+tut|geschwollen|schwellung|gestürzt|gestuerzt|sturz|hingefallen|unfall\w*|verletzt|verletzung|blutet|fieber|taub|gelähmt|gelaehmt|umgeknickt)(?![a-zäöüß])/i
});

// Beispieläußerungen für die Demo (nur Oberfläche/Tests, nie an ein Modell). Alle Personen sind erfunden.
// Platzhalter {identity} wird mit Name und Geburtsdatum des genannten Seed-Falls gefüllt (fillPhoneScript),
// weil das synthetische Geburtsdatum im Seed gepflegt wird.
export const PHONE_SCRIPTS = Object.freeze([
  Object.freeze({
    id: 'neupatient-erstvorstellung',
    title: 'Neupatientin bucht eine Erstvorstellung',
    expected: 'gebucht',
    utterances: Object.freeze([
      'Guten Tag, ich möchte gerne einen Termin vereinbaren.',
      'Nein, ich war noch nie bei Ihnen.',
      'Mein Name ist Greta Neumann, geboren am 4. Juli 1991.',
      'Ja, eine Erstvorstellung passt.',
      'Am liebsten vormittags.',
      'Das erste bitte.',
      'Ja.'
    ])
  }),
  Object.freeze({
    id: 'bestand-verschieben',
    title: 'Bestandspatientin verschiebt ihren Termin (mit Identitätsprüfung)',
    expected: 'gebucht',
    patientId: 'syn-014',
    utterances: Object.freeze([
      'Hallo, ich muss meinen Termin verschieben.',
      '{identity}',
      'Ja, genau den.',
      'Lieber nachmittags.',
      'Den zweiten.',
      'Ja, bitte so buchen.'
    ])
  }),
  Object.freeze({
    id: 'dringend-uebergabe',
    title: 'Dringliches Anliegen wird an das Team übergeben',
    expected: 'uebergabe',
    utterances: Object.freeze([
      'Ich brauche einen Termin, ich bin heute gestürzt und habe starke Schmerzen im Knie.'
    ])
  })
]);

// Füllt {identity} mit Name und Geburtsdatum (TT.MM.JJJJ) des Seed-Falls; ohne Geburtsdatum bleibt
// der Platzhalter stehen (der Dialog fragt dann erneut).
export function fillPhoneScript(script, state) {
  const patient = script.patientId ? state?.patients?.find(p => p.id === script.patientId) : null;
  const birth = typeof patient?.birthDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(patient.birthDate)
    ? patient.birthDate.split('-').reverse().join('.') : null;
  return script.utterances.map(u => (u === '{identity}' && patient && birth ? `Ich bin ${patient.name}, geboren am ${birth}.` : u));
}
