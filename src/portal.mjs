// Patientenportal: Fragefolge, Wegzuordnung, Terminartvorschlag, lokale Strukturierung und Zusammenfassung
// (Vertrag: docs/API.md, Seed v10). Geteiltes Modul ohne node:-Importe und ohne DOM; wird unter
// /src/portal.mjs an Patienten- und Praxisoberfläche ausgeliefert. Verbindlich ist immer der Server.
// Nichts hier wird zu Diagnose, Befund oder Leistung: Patientenangaben bleiben ungeprüfte Angaben, jede
// Zusammenfassungszeile verweist auf ihr Ursprungsfeld (sourceField). Keine medizinische Entwarnung; die
// Dringlichkeitserkennung ist eine Wortliste aus settings.phoneRules (fachlich zu prüfen).
import {isNegated, isNormalStatement, mentionsDiagnostics, NEGATED_BEFORE, regionOfText, sidesIn, timeRefOf} from './dictation.mjs';
import {COMPLAINT_PATTERNS, DEMO_PHONE_RULES, PHONE_TEXT} from './phone-rules.mjs';
import {DEMO_PORTAL_RULES, R8_ORIGIN, R10_ORIGIN, R11_ORIGIN} from './portal-rules.mjs';
import {areaByKey, confirmText, locationLabel, mainLocation, needsMainChoice, regionsOfZone, PRECISION_LABELS, regionSideOf, sidesOfLocations, validateLocations, zoneById} from './bodymap.mjs';

// Arten eines Vorgangs. Die fünf Hauptaktionen (settings.portal.kinds) plus folgetermin (requestFollowUp) und
// termin_aendern (changeAppointment). Vertragsnamen werden als Aliasse angenommen.
export const INTAKE_KINDS = Object.freeze(['beschwerden', 'vorbereiten', 'unterlagen', 'frage', 'veraendert', 'folgetermin', 'termin_aendern', 'voranamnese']);
export const KIND_ALIASES = Object.freeze({neu: 'beschwerden', termin: 'beschwerden', rueckfrage: 'frage', nach_behandlung: 'veraendert'});
export const normalizeKind = kind => KIND_ALIASES[kind] ?? (INTAKE_KINDS.includes(kind) ? kind : null);
export const INTAKE_STATUSES = Object.freeze(['entwurf', 'eingereicht', 'in_pruefung', 'rueckfrage', 'eskaliert', 'zugeordnet', 'termin_angefragt', 'gebucht', 'erledigt', 'abgebrochen', 'ergaenzung']);
// zeitnah: frische Verletzung ohne Warnzeichen (Team bestellt zeitnah ein, keine Direktbuchung); arztpruefung: Angaben,
// die ärztlich gesehen werden sollen, ohne Eskalation (z. B. Zusatzfragen Rücken/Nacken). Beides KI-Review-Vorschläge, fachlich zu prüfen.
export const FLAG_CODES = Object.freeze(['dringlich', 'zeitnah', 'arztpruefung', 'widerspruch', 'unklar', 'unfall', 'nach_behandlung', 'doppelt']);
// Flags, die die Patientenprojektion nie zeigt (Hinweis auf andere Vorgänge).
export const PRACTICE_ONLY_FLAGS = Object.freeze(['doppelt']);
// „Weiß ich nicht“ ist für jedes Feld zulässig.
export const UNKNOWN = 'unbekannt';
// Weitere Antwortzustände neben „weiß ich nicht“ (je Feld laut `states` erlaubt). Fehlende Angaben werden nie umgedeutet.
export const ANSWER_STATES = Object.freeze(['schwer_zu_beschreiben', 'wechselnd', 'trifft_nicht_zu']);
export const ANSWER_STATE_LABELS = Object.freeze({nicht_beobachtet: 'nicht beobachtet', unbekannt: 'weiß ich nicht', schwer_zu_beschreiben: 'schwer zu beschreiben', wechselnd: 'wechselnd', trifft_nicht_zu: 'trifft nicht zu', verneint: 'verneint', nicht_beantwortet: 'nicht beantwortet', beantwortet: 'beantwortet'});
export const MAX_TEXT = 600;
export const MAX_STATE_TEXT = 200;

const opt = (value, label) => Object.freeze({value, label});
// Körperstellen in Alltagssprache. paired: Seite wird erfragt.
export const PORTAL_REGIONS = Object.freeze([
  Object.freeze({value: 'Knie', label: 'Knie', paired: true}),
  Object.freeze({value: 'Schulter', label: 'Schulter', paired: true}),
  Object.freeze({value: 'Hüfte', label: 'Hüfte', paired: true}),
  Object.freeze({value: 'Ellenbogen', label: 'Ellenbogen', paired: true}),
  Object.freeze({value: 'Hand/Handgelenk', label: 'Hand oder Handgelenk', paired: true}),
  Object.freeze({value: 'Fuß/Sprunggelenk', label: 'Fuß oder Sprunggelenk', paired: true}),
  Object.freeze({value: 'Rücken', label: 'Rücken', paired: false}),
  Object.freeze({value: 'Nacken', label: 'Nacken', paired: false}),
  Object.freeze({value: 'andere Stelle', label: 'Eine andere Stelle', paired: false})
]);
// Regionen der Diktaterkennung (src/dictation.mjs) → Portalregion; Alltagswörter, die das Diktat nicht kennt.
const REGION_MAP = {Knie: 'Knie', Schulter: 'Schulter', 'Hüfte': 'Hüfte', Ellenbogen: 'Ellenbogen', Handgelenk: 'Hand/Handgelenk', Hand: 'Hand/Handgelenk', Sprunggelenk: 'Fuß/Sprunggelenk', 'Fuß': 'Fuß/Sprunggelenk', Ferse: 'Fuß/Sprunggelenk', Lendenwirbelsäule: 'Rücken', Wirbelsäule: 'Rücken', Halswirbelsäule: 'Nacken'};
const LAY_REGIONS = [['Rücken', /(?<![a-zäöüß])(rücken|ruecken|kreuz)(?![a-zäöüß])/i], ['Nacken', /(?<![a-zäöüß])nacken(?![a-zäöüß])/i]];

const STATE_OPTIONS = Object.freeze([opt('keine', 'Nein'), opt('bekannt', 'Ja')]);
// Review PR2-9 (R10, Schleife 2): Patientenbildschirme nennen keine internen Rundenkennungen („KI-Festlegung R8“); die Herkunft steht in origin
// und nur in der Arztsicht.
export const PATIENT_DEMO_NOTE = 'Demo-Wortlaut, ärztlich noch nicht freigegeben.';
// Review PR2-1: Wortlaut der groben Ausstrahlung ohne Ziel („Strahlt aus (links), bis wohin: offen“).
export function radiationReachLabel(value) {
  const [dir, side] = String(value ?? '').split('_');
  const sideText = side === 'beide' ? 'beide Seiten' : side ?? null;
  if (dir === 'bein') return side ? `Ins Bein (${sideText}), wie weit offen` : 'Ins Bein, wie weit offen';
  if (dir === 'arm') return side ? `In den Arm (${sideText}), wie weit offen` : 'In den Arm, wie weit offen';
  return side ? `Strahlt aus (${sideText}), bis wohin offen` : 'Strahlt aus, bis wohin offen';
}
// Alltagsaktivitäten (beobachtbar, ohne Selbsttest). Je Region werden die passenden gezeigt.
export const ACTIVITIES = Object.freeze([opt('gehen', 'Gehen'), opt('treppe', 'Treppensteigen'), opt('aufstehen', 'Aufstehen vom Stuhl'), opt('sitzen', 'Längeres Sitzen'),
  opt('stehen', 'Längeres Stehen'), opt('liegen', 'Liegen oder Schlafen'), opt('knien', 'Knien oder Hocken'), opt('sport', 'Sport'), opt('ueberkopf', 'Arm über den Kopf heben'),
  opt('anziehen', 'Anziehen, zum Beispiel Jacke oder Socken'), opt('greifen', 'Greifen oder Festhalten'), opt('tragen', 'Heben oder Tragen'), opt('schreiben', 'Schreiben, Tippen oder Handy'),
  opt('autofahren', 'Autofahren'), opt('arbeit', 'Arbeit'), opt('haushalt', 'Haushalt')]);
export const ACTIVITY_STATUSES = Object.freeze([opt('geht_wie_frueher', 'Geht wie vor den Beschwerden'), opt('schwerer', 'Geht, aber schwerer als vor den Beschwerden'), opt('nicht_moeglich', 'Geht zurzeit nicht'),
  opt('mache_ich_nicht', 'Mache ich sonst auch nicht'), opt('unbekannt', 'Weiß ich nicht')]);
const ACTIVITIES_BY_REGION = {
  Knie: ['gehen', 'treppe', 'aufstehen', 'knien', 'stehen', 'sport'], 'Hüfte': ['gehen', 'treppe', 'aufstehen', 'sitzen', 'liegen', 'anziehen', 'sport'],
  Schulter: ['ueberkopf', 'anziehen', 'liegen', 'tragen', 'arbeit', 'sport'], Ellenbogen: ['greifen', 'tragen', 'schreiben', 'haushalt', 'sport', 'liegen'],
  'Hand/Handgelenk': ['greifen', 'schreiben', 'tragen', 'haushalt', 'anziehen', 'liegen'], 'Fuß/Sprunggelenk': ['gehen', 'stehen', 'treppe', 'sport'],
  'Rücken': ['sitzen', 'stehen', 'aufstehen', 'tragen', 'liegen', 'gehen'], Nacken: ['sitzen', 'autofahren', 'liegen', 'schreiben', 'ueberkopf'],
  'andere Stelle': ['gehen', 'sitzen', 'liegen', 'tragen', 'arbeit', 'haushalt']
};
export const activitiesFor = region => (ACTIVITIES_BY_REGION[region] ?? ACTIVITIES_BY_REGION['andere Stelle']).map(v => ACTIVITIES.find(a => a.value === v));
// Beobachtungen, die nur bei bestimmten Gelenken sinnvoll sind.
const JOINT_ONLY = {wegknicken: ['Knie', 'Fuß/Sprunggelenk', 'Hüfte', 'Schulter'], haengenbleiben: ['Knie', 'Schulter', 'Ellenbogen', 'Hand/Handgelenk', 'Hüfte'], streckt_nicht: ['Knie'],
  sitzen_vorbeugen: ['Rücken', 'Hüfte', 'andere Stelle'], ausschuetteln: ['Hand/Handgelenk', 'Ellenbogen', 'Nacken']};
const INTENSITY = Object.freeze(Array.from({length: 11}, (_, i) => opt(String(i), i === 0 ? '0 – keine Beschwerden' : i === 10 ? '10 – stärkste vorstellbare' : String(i))));
const URGENT = DEMO_PORTAL_RULES.urgentSigns;
// Regionen für Arm- bzw. Beinwortlaute (Runde 8, O6).
export const ARM_REGIONS = Object.freeze(['Schulter', 'Ellenbogen', 'Hand/Handgelenk', 'Nacken']);
export const LEG_REGIONS = Object.freeze(['Rücken', 'Hüfte', 'Knie', 'Fuß/Sprunggelenk']);
// R10-Review PR3-11 (Schleife 3): am Knie, an der Hüfte und am Fuß kurz; der Langtext (Fuß-/Zehenheber, Nervenwurzel) bleibt am Rücken.
const WEAKER_BY_REGION = {Knie: 'Das Bein ist kraftloser als sonst', 'Hüfte': 'Das Bein ist kraftloser als sonst', 'Fuß/Sprunggelenk': 'Der Fuß ist kraftloser als sonst'};
const CHILD_WEAKER = 'Ihr Kind hat weniger Kraft als sonst (Arm oder Bein)';
const WEAKER = {arm: 'Der Arm oder die Hand ist schwächer als sonst (z. B. Dinge fallen aus der Hand, der Arm lässt sich nicht richtig heben)',
  // Review M8-18: ohne „das Bein gibt nach“ (überschneidet sich mit „Gelenk knickt weg“ = Instabilität).
  bein: 'Das Bein oder der Fuß ist schwächer als sonst (z. B. Fuß oder Zehen lassen sich schlecht anheben, Treppensteigen geht wegen fehlender Kraft nicht)', andere: 'Arm, Hand, Bein oder Fuß ist schwächer als sonst'};
export const limbOfRegion = region => (ARM_REGIONS.includes(region) ? 'arm' : LEG_REGIONS.includes(region) ? 'bein' : 'andere');
// Review M8-18: Ober-/Unterschenkel und Ober-/Unterarm gehören zur Region „andere Stelle“, sind aber Bein bzw. Arm (über zone.key).
const LEG_ZONE_KEY = /oberschenkel|unterschenkel|schienbein|wade|kniekehle|gesaess|leiste/;
const ARM_ZONE_KEY = /oberarm|unterarm/;
export function limbOfLocation(location) {
  const key = zoneById(location?.zoneId)?.key ?? '';
  if (LEG_ZONE_KEY.test(key)) return 'bein';
  if (ARM_ZONE_KEY.test(key)) return 'arm';
  return limbOfRegion(regionOfDetailLocation(location));
}
// Beinstelle ohne Gelenk (Wade, Schienbein, Oberschenkel, Kniekehle): Schwellung/Wärme dort → Thrombose mitbedenken (Review M8-10).
export const isLegSoftZone = location => /wade|schienbein|oberschenkel|kniekehle|unterschenkel/.test(zoneById(location?.zoneId)?.key ?? '');
export const JOINT_REGIONS = Object.freeze(['Knie', 'Hüfte', 'Schulter', 'Ellenbogen', 'Hand/Handgelenk', 'Fuß/Sprunggelenk']);
export const isJointLocation = location => JOINT_REGIONS.includes(regionOfDetailLocation(location)) && !isLegSoftZone(location);
const TINGLING_ARM = ['oberarm', 'unterarm', 'hand_daumenseite', 'hand_kleinfingerseite', 'ganze_hand', 'beide_arme'];
const TINGLING_LEG = ['gesaess', 'oberschenkel', 'unterschenkel', 'fuss_oben', 'fuss_sohle_aussen', 'beide_beine'];
// Stufe und Ziel außerhalb der Sprechzeiten eines Warnzeichens (auch Altwerte). Unbekannte Werte gelten als „sofort“ (Vorsicht).
export function urgentSignInfo(value, rules = null) {
  const u = (rules ?? DEMO_PORTAL_RULES).urgentSigns ?? URGENT;
  const option = (u.options ?? []).find(o => o.value === value) ?? URGENT.options.find(o => o.value === value);
  if (option) return {value, level: option.level ?? 'sofort', afterHours: option.afterHours ?? '112', label: option.label};
  const legacy = (u.legacy ?? URGENT.legacy ?? {})[value];
  if (legacy) return {value, level: legacy.level, afterHours: legacy.afterHours, label: legacy.label};
  return {value, level: 'sofort', afterHours: '112', label: value};
}
// Stufe einer Liste von Warnzeichen: sofort vor heute; Ziel außerhalb: 112 vor Notaufnahme vor 116 117 (innerhalb derselben Stufe).
export function urgentLevelOf(values, rules = null) {
  const signs = (values ?? []).filter(v => v !== 'keine' && v !== UNKNOWN).map(v => urgentSignInfo(v, rules));
  if (!signs.length) return null;
  const level = signs.some(x => x.level === 'sofort') ? 'sofort' : 'heute';
  const same = signs.filter(x => x.level === level).map(x => x.afterHours);
  const afterHours = ['112', 'notaufnahme', '116117'].find(t => same.includes(t)) ?? '112';
  return {level, afterHours, signs};
}
// Felder der Erfassung: Frage, Kurzbezeichnung, „Warum fragen wir das?“, Typ und Antwortmöglichkeiten.
// Warum-Texte mit Vorgabe aus docs/UX-ROUND-4.md c.5 sind wörtlich übernommen.
export const PORTAL_FIELDS = Object.freeze({
  'identity.returning': Object.freeze({short: 'Schon bei uns in Behandlung', label: 'Waren Sie schon einmal bei uns in Behandlung?', why: 'Dann kann das Team Ihre bisherigen Unterlagen zuordnen.', type: 'enum',
    options: Object.freeze([opt('ja', 'Ja'), opt('nein', 'Nein')])}),
  'concern.urgentSigns': Object.freeze({short: 'Warnzeichen heute', label: 'Trifft heute etwas davon zu?', why: 'Bei diesen Anzeichen sollte schnell jemand draufschauen. Wir geben Ihr Anliegen dann sofort weiter.', type: 'multi',
    // Review M8-13: Die Terminvorbereitung wird nicht laufend beobachtet – keine Zusage einer Reaktion.
    prepWhy: 'Bei diesen Anzeichen sollten Sie nicht auf den Termin warten. Wir zeigen Ihnen dann, wen Sie anrufen.',
    options: Object.freeze([...URGENT.options.map(o => opt(o.value, o.label)), opt(URGENT.none.value, URGENT.none.label)]), note: PATIENT_DEMO_NOTE, origin: R8_ORIGIN}),
  'concern.region': Object.freeze({short: 'Körperstelle', label: 'Wo haben Sie Beschwerden?', why: 'Damit die passende Terminart vorbereitet wird.', type: 'enum', options: Object.freeze(PORTAL_REGIONS.map(r => opt(r.value, r.label)))}),
  'concern.side': Object.freeze({short: 'Seite', label: 'Welche Seite ist betroffen?', states: Object.freeze(['wechselnd']), why: 'Damit wir die richtige Seite untersuchen und Ihre Unterlagen richtig zuordnen.', type: 'enum',
    options: Object.freeze([opt('links', 'Links'), opt('rechts', 'Rechts'), opt('beidseits', 'Beide')])}),
  'concern.since': Object.freeze({short: 'Seit wann', label: 'Seit wann haben Sie die Beschwerden ungefähr?', states: Object.freeze(['schwer_zu_beschreiben']), why: 'Das hilft, die Dauer des Termins und die Vorbereitung zu planen.',
    // Review PR2-3: in der Terminvorbereitung ist die Dauer eine medizinische Angabe.
    prepWhy: 'Frische und länger bestehende Beschwerden untersucht der Arzt unterschiedlich.', type: 'enum',
    options: Object.freeze([opt('heute_gestern', 'Seit heute oder gestern'), opt('tage', 'Seit einigen Tagen'), opt('wochen', 'Seit einigen Wochen'), opt('monate', 'Seit einigen Monaten'), opt('laenger', 'Länger')])}),
  'concern.text': Object.freeze({short: 'Beschreibung in eigenen Worten', label: 'Beschreiben Sie Ihr Anliegen kurz in eigenen Worten.', why: 'Ihre eigenen Worte helfen dem Team bei der Vorbereitung. Sie werden nicht automatisch medizinisch bewertet.', type: 'text', max: MAX_TEXT}),
  'concern.topic': Object.freeze({short: 'Thema', label: 'Worum geht es?', why: 'So landet Ihre Frage gleich bei der richtigen Stelle im Team.', type: 'enum',
    options: Object.freeze([opt('termin', 'Termin'), opt('unterlagen', 'Unterlagen'), opt('rechnung', 'Rechnung'), opt('sonstiges', 'Sonstiges')])}),
  'identity.name': Object.freeze({short: 'Name', label: 'Wie heißen Sie (Vor- und Nachname)?', why: 'Damit das Praxisteam Ihr Anliegen der richtigen Person zuordnen kann.', type: 'text', max: 80}),
  'identity.birthDate': Object.freeze({short: 'Geburtsdatum', label: 'Wann sind Sie geboren?', why: 'Damit wir Sie nicht mit einer anderen Person verwechseln.', type: 'date'}),
  'identity.insurance': Object.freeze({short: 'Versicherung', label: 'Wie sind Sie versichert?', why: 'Davon hängt ab, welche Termine Sie direkt buchen können und was Sie mitbringen müssen. Kosten sagen wir Ihnen vorher.', type: 'enum',
    options: Object.freeze([opt('GKV', 'Gesetzlich versichert'), opt('PKV', 'Privat versichert'), opt('selbstzahler', 'Ich zahle selbst'), opt('unklar', 'Weiß ich nicht / bin mir unsicher')])}),
  'identity.accident': Object.freeze({short: 'Unfall', label: 'Hängen die Beschwerden mit einem Unfall zusammen?', why: 'Bei Unfällen gelten oft andere Abläufe. Das Team prüft das gesondert.', type: 'enum',
    options: Object.freeze([opt('nein', 'Nein'), opt('ja', 'Ja, bei der Arbeit, auf dem Arbeitsweg oder in Schule oder Kita'), opt('anderer', 'Ja, anderer Unfall'), opt('unklar', 'Unsicher')])}),
  'identity.accidentDate': Object.freeze({short: 'Datum des Unfalls', label: 'An welchem Tag war der Unfall?', origin: R8_ORIGIN, why: 'Das Team braucht das für die gesonderte Prüfung. Bei einer frischen Verletzung bestellt es Sie zeitnah ein.', type: 'date',
    // Review M8-13: in der Terminvorbereitung keine Terminzusage.
    prepWhy: 'Nach Arbeits-, Wege- oder Schulunfällen gelten besondere Abläufe; das Team braucht den Tag für die Zuständigkeit.'}),
  'identity.accidentEmployer': Object.freeze({short: 'Arbeitgeber, Schule oder Kita', label: 'Bei welcher Firma arbeiten Sie bzw. welche Schule oder Kita ist es? (falls bekannt)', origin: R8_ORIGIN, why: 'Nach solchen Unfällen gelten besondere Abläufe; das Team braucht diese Angabe für die Zuständigkeit. Zusagen macht die Praxis dazu nicht über diese Seite.', type: 'text', max: 80}),
  'identity.accidentPlace': Object.freeze({short: 'Ort des Unfalls', label: 'War es ein Arbeits-, Wege- oder Schulunfall? Wo ist es passiert?', why: 'Nach Unfällen bei der Arbeit, auf dem Arbeitsweg oder in Schule, Kita oder Uni gelten besondere Abläufe.', type: 'enum', origin: R8_ORIGIN,
    // Review M8-14: Weg zur Schule, Kita oder Uni; Ehrenamt/Hilfeleistung als D-Arzt-Ort (Praxisfestlegung (Entwurf), von der D-Ärztin zu bestätigen).
    options: Object.freeze([opt('arbeit', 'Bei der Arbeit'), opt('arbeitsweg', 'Auf dem Weg zur oder von der Arbeit, Schule, Kita oder Uni'), opt('schule_kita', 'In Schule, Kita oder Uni'),
      opt('ehrenamt', 'Bei einer ehrenamtlichen Tätigkeit oder einer Hilfeleistung'), opt('anderswo', 'Woanders (z. B. zu Hause, beim Sport in der Freizeit)')])}),
  'identity.contact.preference': Object.freeze({short: 'Kontaktweg', label: 'Wie möchten Sie von uns hören?', why: 'Falls wir eine Frage haben oder sich am Termin etwas ändert.', type: 'enum',
    options: Object.freeze([opt('rueckruf', 'Rückruf durch die Praxis'), opt('portal', 'Nur über diese Seite'), opt('telefon', 'Ich melde mich selbst telefonisch')])}),
  'identity.contact.phone': Object.freeze({short: 'Rufnummer für den Rückruf', label: 'Unter welcher Nummer erreichen wir Sie?', why: 'Für den gewünschten Rückruf und damit das Team Sie bei einem dringenden Anliegen erreicht. Die Nummer erscheint nicht in Aufgabentiteln.', type: 'phone', max: 30}),
  // Runde 12 (Paket S, „Termin zuerst“): für wen der Termin ist, buchende Person, erfundene Kontaktadresse, Erinnerungen (nur Vorschau, kein Versand).
  'identity.bookedFor': Object.freeze({short: 'Termin für', label: 'Für wen ist der Termin?', why: 'Damit wir die richtige Person erwarten und die passenden Fragen stellen.', type: 'enum',
    options: Object.freeze([opt('selbst', 'Für mich'), opt('kind', 'Für mein Kind'), opt('andere', 'Für eine andere Person')])}),
  // Prüfschleife 1 (RP1-11): nur bei einer Person mit Vorgeschichte in der Praxis; „nein“ → Termin zu neuen Beschwerden (KI-Festlegung R12, Praxisfreigabe ausstehend).
  'identity.sameConcern': Object.freeze({short: 'Dieselben Beschwerden', label: 'Geht es um dieselben Beschwerden wie beim letzten Mal?', why: 'Für neue Beschwerden planen wir mehr Zeit ein.', type: 'enum',
    options: Object.freeze([opt('ja', 'Ja, dieselben'), opt('nein', 'Nein, etwas Neues')])}),
  'identity.representative.name': Object.freeze({short: 'Name der buchenden Person', label: 'Wie heißen Sie selbst (Vor- und Nachname)?', why: 'Damit das Team weiß, wer den Termin gebucht hat.', type: 'text', max: 80}),
  'identity.representative.relation': Object.freeze({short: 'Verhältnis zur Person', label: 'In welchem Verhältnis stehen Sie zu der Person?', why: 'Damit das Team weiß, mit wem es spricht.', type: 'enum',
    options: Object.freeze([opt('elternteil', 'Mutter oder Vater'), opt('sorgeberechtigt', 'Sorgeberechtigte Person'), opt('angehoerig', 'Angehörige oder Angehöriger'), opt('betreuung', 'Betreuerin oder Betreuer'), opt('andere', 'Andere Vertrauensperson')])}),
  'identity.contact.email': Object.freeze({short: 'E-Mail (erfunden)', label: 'Unter welcher E-Mail-Adresse erreichen wir Sie?', why: 'Für Bestätigung und Änderungen. In der Testumgebung wird nichts versendet.', type: 'email', max: 120}),
  'identity.contact.mobile': Object.freeze({short: 'Mobilnummer (erfunden)', label: 'Unter welcher Mobilnummer erreichen wir Sie?', why: 'Für Bestätigung und Änderungen. In der Testumgebung wird nichts versendet.', type: 'phone', max: 30}),
  'identity.reminders.wanted': Object.freeze({short: 'Erinnerung gewünscht', label: 'Möchten Sie an den Termin erinnert werden?', why: 'Dann zeigen wir Ihnen eine Erinnerung zwei Tage vorher und am Morgen des Termins. In der Testumgebung nur als Vorschau.', type: 'enum',
    options: Object.freeze([opt('ja', 'Ja'), opt('nein', 'Nein')])}),
  'identity.reminders.channel': Object.freeze({short: 'Erinnerung per', label: 'Wie möchten Sie erinnert werden?', why: 'Wir nehmen den Weg, den Sie angeben.', type: 'enum',
    options: Object.freeze([opt('email', 'E-Mail'), opt('sms', 'SMS')])}),
  'concern.course': Object.freeze({short: 'Verlauf seit Beginn', label: 'Was ist seit Beginn anders geworden?', why: 'So sieht der Arzt, wie sich die Beschwerden entwickeln.', type: 'enum', states: Object.freeze(['schwer_zu_beschreiben']),
    options: Object.freeze([opt('besser', 'Es ist besser geworden'), opt('gleich', 'Es ist gleich geblieben'), opt('schlechter', 'Es ist schlechter geworden'), opt('wechselnd', 'Es wechselt')])}),
  'concern.impairment': Object.freeze({short: 'Einschränkung im Alltag', label: 'Wie sehr schränkt Sie das im Alltag ein?', why: 'Das Team kann den Termin so besser vorbereiten.', type: 'enum',
    options: Object.freeze([opt('kaum', 'Kaum'), opt('deutlich', 'Deutlich'), opt('stark', 'Stark')])}),
  'concern.priorExams': Object.freeze({short: 'Frühere Untersuchungen', label: 'Wurden schon Bilder oder Untersuchungen gemacht?', why: 'Dann können Sie die Unterlagen vorab senden oder zum Termin mitbringen.', type: 'multi',
    options: Object.freeze([opt('roentgen', 'Röntgen'), opt('mrt', 'MRT'), opt('ct', 'CT'), opt('ultraschall', 'Ultraschall'), opt('keine', 'Nein, noch keine')])}),
  'concern.priorTreatments': Object.freeze({short: 'Frühere Behandlungen', label: 'Wurde schon etwas dagegen unternommen?', why: 'Das Team kann den Termin so besser vorbereiten.', type: 'multi',
    options: Object.freeze([opt('krankengymnastik', 'Krankengymnastik'), opt('spritzen', 'Spritzen'), opt('operation', 'Operation'), opt('keine', 'Nein, noch nichts')])}),
  'concern.medications': Object.freeze({short: 'Medikamente', label: 'Nehmen Sie regelmäßig Medikamente?', why: 'Manche Untersuchungen oder Spritzen hängen davon ab. Der Arzt bespricht das mit Ihnen.', type: 'state', options: STATE_OPTIONS, max: MAX_STATE_TEXT}),
  'concern.allergies': Object.freeze({short: 'Allergien', label: 'Haben Sie Allergien oder Unverträglichkeiten?', origin: R8_ORIGIN, why: 'Wichtig vor Spritzen, Untersuchungen mit Kontrastmittel und bei Verbänden.', type: 'state', options: STATE_OPTIONS, max: MAX_STATE_TEXT}),
  'concern.conditions': Object.freeze({short: 'Andere Erkrankungen', label: 'Werden Sie wegen anderer Erkrankungen ärztlich behandelt?', why: 'Das Team bereitet so die Rückfragen für den Termin vor.', type: 'state', options: STATE_OPTIONS, max: MAX_STATE_TEXT}),
  // Beschreiben statt diagnostizieren (Ergänzungsauftrag 13.11.): Ort, Alltag, Verlauf, Auslöser, Beobachtungen, Ziel.
  'concern.locations': Object.freeze({short: 'Beschwerdestellen', label: 'Zeigen Sie, wo Sie Beschwerden haben.', why: 'Sie können mehrere Stellen markieren. Die Markierung ist eine grobe Angabe; der Arzt sieht sie sich an.', type: 'locations',
    states: Object.freeze(['schwer_zu_beschreiben'])}),
  'concern.activities': Object.freeze({short: 'Alltag', label: 'Was gelingt Ihnen deshalb schlechter als sonst?', why: 'So sieht der Arzt, was Sie im Alltag einschränkt. Bitte nichts ausprobieren, was weh tut.', type: 'activities',
    statuses: ACTIVITY_STATUSES, states: Object.freeze(['schwer_zu_beschreiben'])}),
  'concern.triggers': Object.freeze({short: 'Wann es auftritt', label: 'In den letzten 7 Tagen: Wann haben Sie die Beschwerden bemerkt?', why: 'Wann es weh tut, hilft, Gelenk, Sehne oder Nerv zu unterscheiden.', type: 'multi', states: Object.freeze(['wechselnd', 'schwer_zu_beschreiben']),
    options: Object.freeze([opt('bewegung', 'Bei bestimmten Bewegungen'), opt('belastung', 'Bei Belastung, zum Beispiel beim Gehen oder Tragen'), opt('nach_belastung', 'Erst danach, zum Beispiel am Abend nach viel Gehen'), opt('ruhe', 'In Ruhe'),
      opt('nachts', 'Nachts'), opt('morgens', 'Morgens nach dem Aufstehen'), opt('anlaufen', 'Wenn ich mich nach dem Sitzen wieder bewege, danach wird es besser'), opt('ohne', 'Ohne erkennbaren Anlass')])}),
  'concern.observations': Object.freeze({short: 'Beobachtungen', label: 'Haben Sie an der Stelle etwas davon bemerkt?', why: 'Beobachtungen helfen dem Arzt bei der Untersuchung.', type: 'multi', states: Object.freeze(['schwer_zu_beschreiben']),
    // Runde 8 (O6, F16): Kribbeln ohne „länger bestehend“, Kraftminderung als Beobachtung (Wortlaut je Region in optionsFor), „streckt nicht“ nur Knie.
    origin: R8_ORIGIN,
    options: Object.freeze([opt('schwellung', 'Die Stelle ist sichtbar dicker als sonst'), opt('wegknicken', 'Das Gelenk gibt plötzlich nach oder knickt weg'), opt('haengenbleiben', 'Das Gelenk bleibt manchmal hängen oder klemmt'),
      opt('streckt_nicht', 'Das Knie lässt sich manchmal plötzlich nicht mehr ganz strecken'),
      opt('steif_morgens', 'Morgens steif, wird nach einer Weile besser'), opt('kribbeln', 'Kribbeln, Ameisenlaufen oder taubes Gefühl'),
      opt('kraft_weniger', 'Arm, Hand, Bein oder Fuß ist schwächer als sonst'),
      opt('rot_warm', 'Die Stelle ist gerötet oder fühlt sich warm an'), opt('keine', 'Nichts davon bemerkt')])}),
  // Dauer der Morgensteifigkeit, nur nach „morgens steif“: allgemein übliche Anamnesefrage (klinisches Allgemeinwissen, KI; Runde 8, Frage 5).
  'concern.stiffnessDuration': Object.freeze({short: 'Dauer der Morgensteifigkeit', label: 'Wie lange dauert es morgens, bis die Steifigkeit nachlässt?', why: 'Wie lange die Steifigkeit morgens anhält, ist für die Untersuchung der Gelenke wichtig.', type: 'enum',
    states: Object.freeze(['wechselnd', 'schwer_zu_beschreiben']), options: Object.freeze([opt('kurz', 'Weniger als eine halbe Stunde'), opt('lang', 'Länger als eine halbe Stunde')])}),
  'concern.relief': Object.freeze({short: 'Was hilft', label: 'Was hilft Ihnen?', why: 'Das hilft bei der Planung der Behandlung.', type: 'multi', states: Object.freeze(['schwer_zu_beschreiben', 'trifft_nicht_zu']),
    options: Object.freeze([opt('ruhe', 'Ruhe oder Schonung'), opt('bewegung', 'Bewegung'), opt('waerme', 'Wärme'), opt('kaelte', 'Kühlen'), opt('medikament', 'Schmerzmittel'),
      opt('sitzen_vorbeugen', 'Hinsetzen oder nach vorn beugen'), opt('ausschuetteln', 'Die Hand ausschütteln'), opt('keine', 'Bisher hilft nichts')])}),
  'concern.onset': Object.freeze({short: 'Beginn', label: 'Wie hat es angefangen?', why: 'Plötzlich oder schleichend – das deutet auf unterschiedliche Ursachen hin.', type: 'enum', states: Object.freeze(['schwer_zu_beschreiben']),
    options: Object.freeze([opt('ploetzlich', 'Plötzlich, zum Beispiel bei einer Bewegung'), opt('allmaehlich', 'Langsam, nach und nach')])}),
  'concern.frequency': Object.freeze({short: 'Wie oft', label: 'In den letzten 7 Tagen: Wie oft hatten Sie die Beschwerden?', why: 'Das hilft bei der Planung des Termins.', type: 'enum', states: Object.freeze(['schwer_zu_beschreiben']),
    options: Object.freeze([opt('dauernd', 'Fast immer'), opt('taeglich', 'Jeden Tag, aber nicht immer'), opt('woechentlich', 'Ein paar Mal pro Woche'), opt('selten', 'Selten'), opt('wechselnd', 'Das wechselt stark')])}),
  'concern.intensity': Object.freeze({short: 'Stärke (0–10, laut Patient)', label: 'Wie stark sind die Beschwerden? Wählen Sie eine Zahl.', why: '0 heißt keine Beschwerden, 10 die stärksten, die Sie sich vorstellen können. Es ist Ihre eigene Einschätzung, kein Messwert. Danach fragen wir, worauf sich die Zahl bezieht.', type: 'enum',
    states: Object.freeze(['wechselnd', 'schwer_zu_beschreiben']), options: INTENSITY}),
  // Bezug der Stärke (Runde 6, Bestand B10): ohne Bezug ist eine Zahl nicht vergleichbar. Subjektive Angabe, kein Befund.
  'concern.intensityRef': Object.freeze({short: 'Bezug der Stärke', label: 'Worauf bezieht sich Ihre Zahl?', why: 'So weiß der Arzt, wie Ihre Angabe gemeint ist.', type: 'enum',
    options: Object.freeze([opt('aktuell', 'Jetzt gerade'), opt('meistens', 'Meistens in den letzten 7 Tagen'), opt('staerkste', 'Am stärksten in den letzten 7 Tagen'), opt('taetigkeit', 'Bei einer bestimmten Tätigkeit')])}),
  'concern.intensityActivity': Object.freeze({short: 'Tätigkeit zur Stärke', label: 'Bei welcher Tätigkeit?', why: 'Zum Beispiel Treppensteigen oder Arm heben.', type: 'text', max: 80}),
  // Terminvorbereitung (Runde 7): wichtigste Einschränkung aus den genannten Tätigkeiten (Optionen je Vorgang, optionsFor).
  'concern.mainLimitation': Object.freeze({short: 'Wichtigste Einschränkung', label: 'Welche dieser Einschränkungen ist Ihnen am wichtigsten?', why: 'Dann weiß der Arzt, worum es Ihnen vor allem geht.', type: 'enum',
    states: Object.freeze(['schwer_zu_beschreiben']), options: Object.freeze([...ACTIVITIES.map(a => opt(a.value, a.label)), opt('andere', 'Etwas anderes')])}),
  'concern.limitationText': Object.freeze({short: 'Wichtigste Einschränkung in eigenen Worten', label: 'Was ist es? (ein paar Worte genügen)', why: 'Zum Beispiel „mit dem Enkel spielen“.', type: 'text', max: 120}),
  'concern.goal': Object.freeze({short: 'Persönliches Ziel', label: 'Was möchten Sie wieder besser können?', why: 'Ihr Ziel hilft dem Arzt, die Behandlung mit Ihnen zu planen.', type: 'text', max: MAX_STATE_TEXT, states: Object.freeze(['trifft_nicht_zu'])}),
  // Rückfrage auf „Bitte prüfen“: der Patient bestätigt die markierte Seite trotz anderslautendem Text (Hinweis bleibt für das Team).
  'concern.sideReviewed': Object.freeze({short: 'Seite nachgefragt', label: 'Stimmt die markierte Seite?', why: 'Ihr Text nennt eine andere Seite als Ihre Markierung.', type: 'enum',
    options: Object.freeze([opt('markierung', 'Die markierte Seite stimmt')])}),
  // Zusatzfrage bei Rücken/Nacken (fachärztliches KI-Review M3): Patientenangabe mit ärztlicher Prüfung, keine Eskalation, keine Diagnose. Fachlich zu prüfen.
  'concern.backSigns': Object.freeze({short: 'Zusatzfragen Rücken/Nacken', label: 'Trifft etwas davon auf Sie zu?', why: 'Bei Rücken- oder Nackenbeschwerden und bei ausstrahlenden Beschwerden oder Kribbeln sieht sich der Arzt diese Angaben vor dem Termin an.', type: 'multi',
    // Runde 8 (O11): überarbeitete Liste mit Wirbelsäulen-OP; KI-Festlegung, ärztliche Freigabe ausstehend.
    origin: R8_ORIGIN,
    options: Object.freeze([opt('krebs', 'Ich habe oder hatte eine Krebserkrankung'), opt('gewichtsverlust', 'Ich habe in den letzten Monaten ungewollt deutlich abgenommen'), opt('nachtschmerz', 'Die Schmerzen wecken mich nachts und werden im Liegen nicht besser'),
      opt('kortison', 'Ich nehme seit Längerem Kortison (Tabletten oder Spritzen)'), opt('osteoporose', 'Ich habe Osteoporose (Knochenschwund)'),
      opt('abwehr', 'Ich nehme Medikamente, die die Abwehr schwächen, oder habe eine solche Erkrankung'), opt('wirbelsaeulen_op', 'Ich bin schon einmal an der Wirbelsäule operiert worden'),
      // R11 (P11-3, R11_ORIGIN): nur im Kinderpfad ohne Rücken/Nacken (statt Krebs, Kortison, Osteoporose, Wirbelsäulen-OP); ärztlich festzulegen.
      opt('krank_schlapp', 'Wirkt in letzter Zeit oft krank, müde oder schlapp'), opt('blaue_flecken', 'Hat blaue Flecken ohne erkennbaren Grund'), opt('keine', 'Nein, nichts davon')]),
    note: PATIENT_DEMO_NOTE}),
  // ---------------------------------------------------------------- Runde 8 (docs/R8-FACHENTSCHEIDUNGEN.md, KI-Festlegungen)
  // Unfall je Stelle (O2): identity.accident wird daraus abgeleitet und nicht mehr direkt gefragt (Terminvorbereitung).
  'concern.injuryAny': Object.freeze({short: 'Unfall oder Verletzung', label: 'Hat eine der Beschwerden mit einem Sturz, Unfall oder einer Verletzung angefangen?', why: 'Nach einer Verletzung untersucht der Arzt gezielter. Nach Unfällen bei der Arbeit oder in der Schule gelten zudem besondere Abläufe.', type: 'enum', origin: R8_ORIGIN,
    options: Object.freeze([opt('nein', 'Nein'), opt('ja', 'Ja')])}),
  'concern.injuryLocations': Object.freeze({short: 'Verletzte Stelle', label: 'Welche Stelle wurde dabei verletzt?', why: 'Dann ordnen wir den Unfall der richtigen Stelle zu.', type: 'locationRefs', origin: R8_ORIGIN}),
  'concern.injuryWhen': Object.freeze({short: 'Wann verletzt', label: 'Wann ist das ungefähr passiert?', why: 'Eine frische Verletzung sieht sich der Arzt anders an als eine ältere.', type: 'enum', origin: R8_ORIGIN,
    options: Object.freeze([opt('heute_gestern', 'Heute oder gestern'), opt('tage', 'In den letzten 7 Tagen'), opt('wochen', 'Vor 1 bis 6 Wochen'), opt('laenger', 'Vor mehr als 6 Wochen')])}),
  'concern.injuryHow': Object.freeze({short: 'Hergang', label: 'Wie ist es passiert? (mehrere möglich)', why: 'Der Hergang hilft dem Arzt, gezielt zu untersuchen.', type: 'multi', origin: R8_ORIGIN,
    options: Object.freeze([opt('verdreht', 'Verdreht oder umgeknickt'), opt('gestuerzt', 'Hingefallen oder gestürzt'), opt('schlag', 'Angestoßen oder einen Schlag abbekommen'), opt('heben', 'Beim Heben, Tragen oder Auffangen von etwas Schwerem'),
      opt('ausgerenkt', 'Etwas ist herausgesprungen – auch wenn es wieder drin ist'), opt('knall', 'Ich habe einen Knall oder ein Reißen gespürt oder gehört'), opt('anderes', 'Anders')])}),
  // Sicherheitsblock (O5): ein Bildschirm, Details nur nach „Ja“.
  'concern.bloodThinner': Object.freeze({short: 'Blutverdünnung', label: 'Nehmen Sie Medikamente zur Blutverdünnung?', why: 'Wichtig vor einer Spritze oder Punktion. Die Ärztin bzw. der Arzt bespricht das mit Ihnen.', type: 'enum', origin: R8_ORIGIN,
    options: Object.freeze([opt('nein', 'Nein'), opt('ja', 'Ja')])}),
  'concern.bloodThinnerKind': Object.freeze({short: 'Art der Blutverdünnung', label: 'Welche Art? (mehrere möglich)', why: 'Sie müssen nichts nachschlagen.', type: 'multi', origin: R8_ORIGIN,
    options: Object.freeze([opt('tabletten', 'Tabletten zur Blutverdünnung (z. B. nach Thrombose, bei Herzrhythmusstörung, nach Schlaganfall)'), opt('spritzen', 'Spritzen zur Blutverdünnung (z. B. in den Bauch)'), opt('ass', 'ASS oder Aspirin jeden Tag'), opt('name_unbekannt', 'Ich weiß nicht, wie es heißt')])}),
  'concern.bloodThinnerName': Object.freeze({short: 'Name des Mittels', label: 'Name des Mittels (falls Sie ihn wissen)', why: 'Freiwillig.', type: 'text', max: 60, origin: R8_ORIGIN}),
  'concern.allergyKinds': Object.freeze({short: 'Art der Allergie', label: 'Wogegen? (mehrere möglich)', why: 'Danach wird vor jeder Spritze gefragt.', type: 'multi', origin: R8_ORIGIN,
    options: Object.freeze([opt('medikamente', 'Medikamente (z. B. Antibiotika, Schmerzmittel)'), opt('betaeubung', 'Betäubungsspritzen (z. B. beim Zahnarzt)'), opt('pflaster', 'Pflaster, Verband oder Latex'), opt('kontrastmittel', 'Kontrastmittel'),
      opt('desinfektion', 'Desinfektionsmittel oder Jod'), opt('andere', 'Anderes')])}),
  'concern.siteSurgery': Object.freeze({short: 'OP oder Implantat an der Stelle', label: 'Wurden Sie an dieser Stelle schon operiert, oder ist dort ein künstliches Gelenk oder Metall eingesetzt?', why: 'Wichtig vor einer Spritze und für die Untersuchung.', type: 'multi', origin: R8_ORIGIN,
    options: Object.freeze([opt('nein', 'Nein'), opt('operiert', 'Ja, operiert'), opt('kuenstliches_gelenk', 'Ja, künstliches Gelenk'), opt('metall', 'Ja, Metall (z. B. Platte, Schrauben, Nagel)')])}),
  'concern.pregnancy': Object.freeze({short: 'Schwangerschaft möglich', label: 'Könnten Sie zurzeit schwanger sein?', why: 'Wichtig vor Röntgen und manchen Medikamenten.', type: 'enum', origin: R8_ORIGIN,
    options: Object.freeze([opt('nein', 'Nein'), opt('ja', 'Ja'), opt('im_termin', 'Sage ich lieber im Termin')])}),
  // Erkrankungen (V8, Vertiefung); blendet gleichlautende Optionen der Rücken-Zusatzfragen aus.
  'concern.conditionKinds': Object.freeze({short: 'Erkrankungen', label: 'Haben Sie eine dieser Erkrankungen?', why: 'Manche Erkrankungen ändern, was vor einer Spritze oder Untersuchung zu beachten ist.', type: 'multi', origin: R8_ORIGIN,
    options: Object.freeze([opt('diabetes', 'Zuckerkrankheit (Diabetes)'), opt('rheuma', 'Rheuma oder eine andere entzündliche Gelenkerkrankung'), opt('osteoporose', 'Osteoporose (Knochenschwund)'), opt('krebs', 'Krebserkrankung, jetzt oder früher'),
      opt('abwehr', 'Erkrankung oder Medikamente, die die Abwehr schwächen (z. B. dauerhaft Kortison)'), opt('blutung_thrombose', 'Neigung zu Blutungen oder Thrombosen'),
      // Runde 10 (A2/PR14): vor täglichen Entzündungshemmern Niere und Magen (KI-Festlegung R10).
      opt('niere', 'Nierenerkrankung'), opt('magen', 'Magengeschwür oder Magenblutung, jetzt oder früher'), opt('andere', 'Andere'), opt('keine', 'Nein, keine davon')])}),
  // Ort des Kribbelns (O6), nur nach „Kribbeln“; Optionen je Region in optionsFor.
  'concern.tinglingWhere': Object.freeze({short: 'Ort des Kribbelns', label: 'Wo spüren Sie das Kribbeln oder Taubheitsgefühl?', why: 'So weiß der Arzt, wo er genauer untersucht.', type: 'multi', origin: R8_ORIGIN,
    options: Object.freeze([opt('an_der_stelle', 'Nur an der markierten Stelle'), opt('wie_ausstrahlung', 'Dort, wo es auch hinzieht'), opt('oberarm', 'Oberarm'), opt('unterarm', 'Unterarm'), opt('hand_daumenseite', 'Daumen, Zeige- oder Mittelfinger'),
      opt('hand_kleinfingerseite', 'Ring- oder kleiner Finger'), opt('ganze_hand', 'Ganze Hand'), opt('beide_arme', 'Beide Arme oder Hände'), opt('gesaess', 'Po'), opt('oberschenkel', 'Oberschenkel'), opt('unterschenkel', 'Unterschenkel oder Wade'),
      opt('fuss_oben', 'Fußrücken oder große Zehe'), opt('fuss_sohle_aussen', 'Fußsohle oder Außenrand des Fußes'), opt('beide_beine', 'Beide Beine')])}),
  // Gehen (O7, V9): nur Rücken mit Beinausstrahlung oder erschwertem Gehen. Minutenbänder: Praxisfestlegung (Entwurf).
  // R10-Review PR3-12 (Schleife 3): Frage ohne Voraussetzung, die häufigste Antwort „Nein“ zuerst (Werte unverändert).
  'concern.walkingStop': Object.freeze({short: 'Anhalten beim Gehen', label: 'Müssen Sie beim Gehen wegen der Beschwerden stehen bleiben?', why: 'Das hilft dem Arzt, die Beschwerden beim Gehen einzuordnen.', type: 'enum', origin: R8_ORIGIN,
    options: Object.freeze([opt('muss_nicht_anhalten', 'Nein'), opt('stehen_reicht', 'Ja – Stehenbleiben reicht, dann geht es weiter'), opt('hinsetzen_vorbeugen', 'Ja – ich muss mich setzen oder nach vorn beugen (z. B. auf einen Einkaufswagen stützen)')])}),
  'concern.walkingMinutes': Object.freeze({short: 'Gehzeit bis zum Anhalten', label: 'Nach wie vielen Minuten Gehen müssen Sie ungefähr anhalten?', why: 'Eine ungefähre Angabe genügt.', type: 'enum', origin: R8_ORIGIN,
    options: Object.freeze([opt('unter_5', 'Nach weniger als 5 Minuten'), opt('5_bis_15', 'Nach 5 bis 15 Minuten'), opt('ueber_15', 'Nach mehr als 15 Minuten')])}),
  // Händigkeit, Beruf/Belastung, Sport (O9).
  'identity.handedness': Object.freeze({short: 'Schreibhand', label: 'Mit welcher Hand schreiben Sie?', why: 'Das hilft, Beschwerden an Arm oder Hand einzuordnen.', type: 'enum', origin: R8_ORIGIN,
    options: Object.freeze([opt('rechts', 'Rechts'), opt('links', 'Links'), opt('beide', 'Mit beiden gleich')])}),
  'concern.workLoad': Object.freeze({short: 'Belastung bei Arbeit oder Alltag', label: 'Was machen Sie überwiegend – bei der Arbeit oder im Alltag? (mehrere möglich)', why: 'So kann der Arzt die Belastung im Alltag einschätzen.', type: 'multi', origin: R8_ORIGIN,
    options: Object.freeze([opt('sitzend', 'Überwiegend Sitzen'), opt('stehen_gehen', 'Viel Stehen oder Gehen'), opt('schwer', 'Körperlich schwer (Heben, Tragen, Knien)'), opt('ueberkopf', 'Viel mit den Armen über Kopf'),
      opt('schule_ausbildung', 'Schule, Ausbildung oder Studium'), opt('nicht_berufstaetig', 'Zurzeit nicht berufstätig oder in Rente')])}),
  'concern.occupation': Object.freeze({short: 'Beruf', label: 'Beruf (falls Sie möchten)', why: 'Freiwillig.', type: 'text', max: 60, origin: R8_ORIGIN}),
  'concern.sport': Object.freeze({short: 'Sport', label: 'Wie viel Sport machen Sie normalerweise?', why: 'So kann der Arzt die Belastung einschätzen.', type: 'enum', origin: R8_ORIGIN,
    options: Object.freeze([opt('kaum', 'Kaum oder keinen'), opt('freizeit', 'Ab und zu in der Freizeit'), opt('regelmaessig', 'Regelmäßig, mehrmals pro Woche'), opt('wettkampf', 'Im Verein mit Wettkampf oder beruflich')])}),
  // Kinder und Jugendliche (O10).
  'prep.filledBy': Object.freeze({short: 'Ausgefüllt von', label: 'Wer füllt das aus?', why: 'Dann wissen wir, wer die Angaben gemacht hat.', type: 'enum', origin: R8_ORIGIN,
    options: Object.freeze([opt('selbst', 'Ich selbst'), opt('mit_eltern', 'Ich zusammen mit meinen Eltern'), opt('sorgeberechtigt', 'Ein Elternteil bzw. sorgeberechtigte Person'), opt('andere_person', 'Eine andere Person (z. B. Angehörige)')])}),
  'concern.childFunction': Object.freeze({short: 'Beobachtungen beim Kind', label: 'Was ist Ihnen bei Ihrem Kind aufgefallen? (mehrere möglich)', why: 'So sieht der Arzt, was Ihr Kind im Alltag einschränkt.', type: 'multi', origin: R8_ORIGIN,
    options: Object.freeze([opt('hinkt', 'Es hinkt'), opt('will_nicht_laufen', 'Es will nicht laufen oder stehen'), opt('schont_arm', 'Es benutzt einen Arm nicht oder schont ihn'), opt('klagt_bewegung', 'Es klagt oder weint bei bestimmten Bewegungen'),
      opt('nachts_wach', 'Es wacht nachts wegen der Schmerzen auf'), opt('sport_nicht', 'Es kann beim Sport oder Schulsport nicht mitmachen'),
      // R10-Review F2-4 (Schleife 2): auch unter 6 Jahren (ohne Beobachtungsfrage V1) Schwellung, Rötung und Wärme erfassen (PR3; KI-Festlegung, ärztliche Freigabe ausstehend).
      opt('dick_rot_warm', 'Die Stelle ist dick, gerötet oder warm'), opt('keine', 'Nichts davon')])}),
  // Rückfrage bei einem Warnwort im eigenen Text (R1b, nur Terminvorbereitung): dieselbe Liste wie R1.
  // Rückfrage R1d (Review M8-1): Kribbeln/Taubheit an beiden Beinen oder am Po (Rücken), an beiden Armen (Nacken) oder frische Kraftminderung
  // am Rücken. Wortlaut der Optionen wie R1; ein gewähltes Zeichen gilt mit seiner Stufe. KI-Festlegung R8, ärztliche Freigabe ausstehend.
  'prep.neuroRecheck': Object.freeze({short: 'Rückfrage Blase/Darm und Lähmung', label: 'Trifft heute eines davon zu?', why: 'Ihre Angaben zu Kribbeln, Taubheit oder Schwäche können selten auf etwas Dringendes hindeuten. Wir fragen lieber einmal nach.', type: 'multi', origin: R8_ORIGIN,
    options: Object.freeze([opt('blase_darm', URGENT.options.find(o => o.value === 'blase_darm').label), opt('taubheit_laehmung', URGENT.options.find(o => o.value === 'taubheit_laehmung').label), opt(URGENT.none.value, 'Nein, nichts davon')]), note: PATIENT_DEMO_NOTE}),
  // Rückfrage R1c (Review M8-10): Beinstelle dicker oder warm, ohne Warnzeichen „Bein dick/warm“ in R1.
  'prep.legRecheck': Object.freeze({short: 'Rückfrage Bein dicker/warm', label: 'Trifft heute eines davon zu?', why: 'Ein neu dickeres, warmes Bein sollte bald ärztlich angesehen werden. Wir fragen lieber einmal nach.', type: 'multi', origin: R8_ORIGIN,
    options: Object.freeze([opt('bein_dick_warm', URGENT.options.find(o => o.value === 'bein_dick_warm').label), opt('atemnot_brust', URGENT.options.find(o => o.value === 'atemnot_brust').label), opt(URGENT.none.value, 'Nein, nichts davon')]), note: PATIENT_DEMO_NOTE}),
  'prep.textWarningRecheck': Object.freeze({short: 'Rückfrage Warnzeichen', label: 'Trifft heute eines dieser Zeichen zu?', why: 'Sie haben ein Wort geschrieben, das auf ein Warnzeichen hindeuten kann. Wir fragen lieber einmal nach.', type: 'multi', origin: R8_ORIGIN,
    options: Object.freeze([...URGENT.options.map(o => opt(o.value, o.label)), opt(URGENT.none.value, URGENT.none.label)]), note: PATIENT_DEMO_NOTE}),
  // ---------------------------------------------------------------- Runde 10 (docs/R10-SPEZIFIKATION.md, Wortlaute docs/R10-FACHGREMIUM.md, KI-Festlegungen)
  // Unterscheidungsbildschirm je Stelle (Entscheidung 1): ein Muster je Region (Z-KN … Z-FU), höchstens 4 Optionen plus „Nichts davon“.
  // Nur beobachtbare Erfahrungen, keine Selbsttests, keine Fachwörter. Werte und Wortlaute ärztlich zu prüfen (R10_ORIGIN).
  'concern.kneePattern': Object.freeze({short: 'Muster am Knie', label: 'Trifft etwas davon auf Ihr Knie zu?', why: 'Wo und wann es am Knie weh tut, zeigt dem Arzt, welchen Teil des Knies er genauer untersucht.', type: 'multi', origin: R10_ORIGIN,
    options: Object.freeze([opt('anlauf', 'Die ersten Schritte nach dem Sitzen tun weh'), opt('vorne_sitzen', 'Vorne an der Kniescheibe, treppab oder nach langem Sitzen'),
      opt('drehen', 'Beim Drehen auf dem Bein'), opt('kniescheibe_raus', 'Die Kniescheibe ist schon mal herausgesprungen'),
      // Review PR2-7: Kinder unter 16 Jahren bekommen Beobachtungen der Eltern statt Arthrose- und Drehmuster (KNEE_CHILD; Wortlaut KI-Vorschlag, ärztlich zu prüfen).
      opt('hinken', 'Ihr Kind hinkt'), opt('unter_kniescheibe_sport', 'Schmerz vorn unter der Kniescheibe nach dem Sport'), opt('ruhe_nachts', 'Schmerzen auch in Ruhe oder nachts'), opt('keine', 'Nichts davon')])}),
  'concern.shoulderPattern': Object.freeze({short: 'Muster an der Schulter', label: 'Trifft etwas davon auf Ihre Schulter zu?', why: 'Ob der Arm nicht höher geht oder nicht oben bleibt, hilft dem Arzt, die passenden Tests auszuwählen.', type: 'multi', origin: R10_ORIGIN,
    options: Object.freeze([opt('auch_mit_hilfe_nicht', 'Auch mit der anderen Hand kommt der Arm nicht höher'), opt('nicht_halten', 'Ich kann den Arm heben, aber nicht oben halten'),
      opt('rausrutschen', 'Die Schulter fühlt sich an, als rutsche sie heraus'), opt('nachts_liegen', 'Liegen auf dieser Seite tut nachts weh'), opt('keine', 'Nichts davon')])}),
  'concern.hipPattern': Object.freeze({short: 'Muster an der Hüfte', label: 'Trifft etwas davon auf Ihre Hüfte zu?', why: 'Diese typischen Beschreibungen helfen dem Arzt, Hüftgelenk und Sehnen an der Hüfte gezielt zu untersuchen.', type: 'multi', origin: R10_ORIGIN,
    options: Object.freeze([opt('anlauf', 'Die ersten Schritte nach dem Sitzen tun weh'), opt('seitlage', 'Auf dieser Seite kann ich nicht liegen'),
      opt('auto', 'Das Ein- und Aussteigen ins Auto fällt schwer'), opt('keine', 'Nichts davon')])}),
  'concern.backLegPattern': Object.freeze({short: 'Bein oder Rücken schlimmer', label: 'Was ist schlimmer: Bein oder Rücken?', why: 'Ob vor allem das Bein schmerzt, ist für die Untersuchung der Nerven wichtig.', type: 'enum', origin: R10_ORIGIN,
    options: Object.freeze([opt('bein', 'Das Bein'), opt('ruecken', 'Der Rücken'), opt('gleich', 'Etwa gleich')])}),
  'concern.neckPattern': Object.freeze({short: 'Hände oder Gang verändert', label: 'Haben Sie in den letzten Monaten etwas davon bemerkt?', why: 'Veränderungen an Händen oder Gang prüft der Arzt bei Nackenbeschwerden immer mit.', type: 'multi', origin: R10_ORIGIN,
    options: Object.freeze([opt('ungeschickt', 'Meine Hände sind ungeschickter, zum Beispiel beim Knöpfen oder Schreiben'), opt('gang_unsicher', 'Mein Gang ist unsicherer geworden'), opt('keine', 'Nichts davon')])}),
  'concern.handPattern': Object.freeze({short: 'Muster an der Hand', label: 'Trifft etwas davon auf Ihre Hand zu?', why: 'Diese typischen Beschreibungen helfen dem Arzt, gezielt Nerven, Sehnen und Gelenke der Hand zu prüfen.', type: 'multi', origin: R10_ORIGIN,
    options: Object.freeze([opt('nachts_einschlafen', 'Die Hand schläft nachts ein, Ausschütteln hilft'), opt('schnappen', 'Ein Finger schnappt oder bleibt gebeugt hängen'),
      opt('daumenwurzel', 'Die Daumenwurzel schmerzt beim Aufdrehen oder Greifen'), opt('knoten', 'Ein Knoten oder Strang in der Handfläche'), opt('keine', 'Nichts davon')])}),
  'concern.elbowPattern': Object.freeze({short: 'Muster am Ellenbogen', label: 'Trifft etwas davon auf Ihren Ellenbogen zu?', why: 'Wo es am Ellenbogen stört, zeigt dem Arzt, welche Sehne oder welche Stelle er genauer untersucht.', type: 'multi', origin: R10_ORIGIN,
    options: Object.freeze([opt('beule_hinten', 'Eine weiche Beule hinten am Ellenbogen'), opt('streckt_nicht', 'Der Arm lässt sich nicht mehr ganz strecken'),
      opt('greifen_aussen', 'Es tut außen weh, wenn ich etwas greife oder hebe'), opt('keine', 'Nichts davon')])}),
  'concern.footPattern': Object.freeze({short: 'Muster am Fuß', label: 'Trifft etwas davon auf Ihren Fuß zu?', why: 'Diese typischen Beschreibungen helfen dem Arzt, gezielt Ferse, Vorfuß oder Sprunggelenk zu untersuchen.', type: 'multi', origin: R10_ORIGIN,
    // Review PR10-10: „Sockenfalte“ statt „Falte“; Kinder unter 16 bekommen eigene Beobachtungen der Eltern (FOOT_CHILD, Wortlaut KI-Vorschlag, ärztlich zu prüfen).
    options: Object.freeze([opt('erste_schritte', 'Die ersten Schritte morgens tun an der Ferse weh'), opt('vorfuss_brennen', 'Brennen zwischen den Zehen, wie auf einer Sockenfalte'),
      opt('umknicken_oft', 'Ich knicke immer wieder um'), opt('grosszehe_akut', 'Der große Zeh wurde plötzlich rot, heiß und dick'),
      opt('hinken', 'Ihr Kind hinkt'), opt('nicht_auftreten', 'Ihr Kind will nicht mehr richtig auftreten'), opt('nach_sport', 'Schmerzen nach dem Sport, in Ruhe besser'), opt('keine', 'Nichts davon')])}),
  // Bedingte Unterscheidungsfragen (Entscheidung 2, U-7, U-9, U-10, U-11 aus docs/R10-ANALYSE-DIAGNOSTIK.md; Wortlaut KI-Vorschlag).
  'concern.rotation': Object.freeze({short: 'Hinterkopf / hinter den Rücken greifen', label: 'Was fällt mit diesem Arm schwerer als früher?', why: 'Das hilft dem Arzt, gezielt zu untersuchen. Bitte nichts ausprobieren, was weh tut.', type: 'multi', origin: R10_ORIGIN,
    options: Object.freeze([opt('hinterkopf', 'An den Hinterkopf greifen, z. B. Haare kämmen'), opt('ruecken', 'Hinter den Rücken greifen, z. B. Hosentasche'), opt('keine', 'Beides geht wie früher')])}),
  'concern.downhill': Object.freeze({short: 'Bergab oder bergauf schwerer', label: 'Was fällt Ihnen schwerer: bergab oder bergauf gehen?', why: 'Das hilft dem Arzt, die Beschwerden beim Gehen einzuordnen.', type: 'enum', origin: R10_ORIGIN,
    options: Object.freeze([opt('bergab', 'Bergab'), opt('bergauf', 'Bergauf'), opt('gleich', 'Kein Unterschied')])}),
  'concern.backOnsetAge': Object.freeze({short: 'Alter beim ersten Rückenschmerz', label: 'Wie alt waren Sie, als die Rückenschmerzen zuerst auftraten?', why: 'Eine ungefähre Angabe genügt.', type: 'enum', origin: R10_ORIGIN,
    options: Object.freeze([opt('unter_30', 'Jünger als 30'), opt('30_44', '30 bis 44'), opt('ab_45', '45 oder älter')])}),
  'concern.inflammatoryContext': Object.freeze({short: 'Begleitende Erkrankungen (auch Familie)', label: 'Hatten Sie oder Eltern bzw. Geschwister schon einmal etwas davon?', why: 'Das hilft dem Arzt, die Rückenschmerzen einzuordnen.', type: 'multi', origin: R10_ORIGIN,
    options: Object.freeze([opt('psoriasis', 'Schuppenflechte'), opt('darm', 'Morbus Crohn oder Colitis'), opt('auge', 'Entzündung der Regenbogenhaut am Auge'), opt('gesaess_wechselnd', 'Gesäßschmerz, der die Seite wechselt'), opt('keine', 'Nichts davon')])}),
  // „Ihr Termin“ (Entscheidung 3): A1 Erwartung, A2 bisherige Behandlung mit Wirkung und Bildern, A3 Schmerzmittel.
  'concern.visitWish': Object.freeze({short: 'Erwartung an den Termin', label: 'Was erhoffen Sie sich vom Termin? (bis zu 2)', why: 'So kann die Praxis den Termin passend vorbereiten.', type: 'multi', maxItems: 2, origin: R10_ORIGIN,
    // Review PR10-13: Sorge „Ist es etwas Ernstes?“ als eigene Erwartung (sonst nur im Freitext).
    options: Object.freeze([opt('ursache', 'Wissen, woher es kommt'), opt('ernst', 'Klären, ob es ernst ist'), opt('linderung', 'Weniger Schmerzen'), opt('spritze', 'Eine Spritze'), opt('op_meinung', 'Meinung zu einer OP'),
      opt('zweitmeinung', 'Zweite Meinung'), opt('bescheinigung', 'Bescheinigung (Arbeit, Schule)'), opt('verordnung', 'Rezept, z. B. Physiotherapie')])}),
  'concern.treatmentsTried': Object.freeze({short: 'Bisher gemacht', label: 'Was wurde deswegen schon gemacht?', why: 'So wird nichts doppelt gemacht, und vorhandene Bilder können angefordert werden.', type: 'multi', origin: R10_ORIGIN,
    options: Object.freeze([opt('physio', 'Physiotherapie'), opt('uebungen', 'Übungen zu Hause'), opt('spritze', 'Spritze'), opt('bandage', 'Bandage, Schiene, Einlagen'),
      opt('roentgen', 'Röntgen'), opt('mrt', 'MRT'), opt('ct', 'CT'), opt('ultraschall', 'Ultraschall'), opt('keine', 'Noch nichts')])}),
  'concern.treatmentHelped': Object.freeze({short: 'Hat geholfen', label: 'Was davon hat geholfen?', why: 'Das hilft bei der Planung der Behandlung.', type: 'multi', origin: R10_ORIGIN,
    options: Object.freeze([opt('physio', 'Physiotherapie'), opt('uebungen', 'Übungen zu Hause'), opt('spritze', 'Spritze'), opt('bandage', 'Bandage, Schiene, Einlagen'), opt('keine', 'Nichts davon hat geholfen')])}),
  'concern.injectionWhen': Object.freeze({short: 'Letzte Spritze', label: 'Wann war die letzte Spritze?', why: 'Der Abstand ist für die weitere Behandlung wichtig.', type: 'enum', origin: R10_ORIGIN,
    options: Object.freeze([opt('unter_6_wochen', 'In den letzten 6 Wochen'), opt('bis_6_monate', 'Vor 6 Wochen bis 6 Monaten'), opt('laenger', 'Länger her')])}),
  'concern.imagingWhen': Object.freeze({short: 'Bilder von wann', label: 'Wann waren die Bilder ungefähr?', why: 'Sie können Bilder und Berichte vorab senden oder mitbringen.', type: 'enum', origin: R10_ORIGIN,
    options: Object.freeze([opt('unter_6_monate', 'In den letzten 6 Monaten'), opt('bis_2_jahre', 'Vor 6 Monaten bis 2 Jahren'), opt('laenger', 'Länger her')])}),
  'concern.painMeds': Object.freeze({short: 'Schmerzmittel', label: 'Nehmen Sie deswegen Schmerzmittel?', why: 'Bei manchen Schmerzmitteln bespricht der Arzt Magen, Niere und Blutverdünnung.', type: 'enum', origin: R10_ORIGIN,
    options: Object.freeze([opt('nein', 'Nein'), opt('bedarf', 'Ab und zu'), opt('taeglich', 'Fast jeden Tag')])}),
  'concern.painMedKind': Object.freeze({short: 'Art der Schmerzmittel', label: 'Welche ungefähr?', why: 'Sie müssen nichts nachschlagen.', type: 'multi', origin: R10_ORIGIN,
    options: Object.freeze([opt('nsar', 'Ibuprofen, Diclofenac oder ähnliche'), opt('paracetamol_metamizol', 'Paracetamol oder Metamizol (Novalgin)'), opt('stark', 'Stärkere vom Arzt, z. B. Tilidin oder Tramadol')])}),
  // Review PR2-1 (R10, Schleife 2): „Strahlt aus: Ja“ ohne gewähltes Ziel geht nicht verloren. Die Stelle behält radiation 'ja'; hier stehen Seite und
  // grobe Richtung („ins Bein, wie weit offen“). Gesetzt von der Körperkarte, keine eigene Frage. Wert: <richtung>_<seite> bzw. <richtung>.
  'concern.radiationReach': Object.freeze({short: 'Ausstrahlung – wie weit', label: 'Bis wohin zieht es?', why: 'Eine ungefähre Angabe genügt.', type: 'enum', origin: R10_ORIGIN,
    options: Object.freeze(['offen', 'bein', 'arm'].flatMap(dir => ['', '_rechts', '_links', '_beide'].map(side => opt(`${dir}${side}`, radiationReachLabel(`${dir}${side}`)))))})
});
// Elternansprache im Kinderpfad (< 16 Jahre, O10): Fragewortlaut und Optionen, die sich an „Ihr Kind“ richten.
export const CHILD_LABELS = Object.freeze({
  'concern.locations': 'Zeigen Sie, wo Ihr Kind Beschwerden hat.', 'concern.since': 'Seit wann hat Ihr Kind die Beschwerden ungefähr?',
  'concern.observations': 'Haben Sie an der Stelle bei Ihrem Kind etwas davon bemerkt?', 'concern.injuryAny': 'Haben die Beschwerden Ihres Kindes mit einem Sturz, Unfall oder einer Verletzung angefangen?',
  'concern.bloodThinner': 'Nimmt Ihr Kind Medikamente zur Blutverdünnung?', 'concern.allergies': 'Hat Ihr Kind Allergien oder Unverträglichkeiten?',
  'concern.siteSurgery': 'Wurde Ihr Kind an dieser Stelle schon operiert, oder ist dort ein künstliches Gelenk oder Metall eingesetzt?', 'concern.goal': 'Was ist Ihnen für Ihr Kind am wichtigsten?',
  'concern.backSigns': 'Trifft etwas davon auf Ihr Kind zu?', 'concern.sport': 'Wie viel Sport macht Ihr Kind?', 'concern.tinglingWhere': 'Wo spürt Ihr Kind das Kribbeln oder Taubheitsgefühl?',
  'concern.conditionKinds': 'Hat Ihr Kind eine dieser Erkrankungen?', 'concern.triggers': 'In den letzten 7 Tagen: Wann hatte Ihr Kind die Beschwerden?', 'concern.relief': 'Was hilft Ihrem Kind?',
  'concern.intensity': 'Wie stark sind die Beschwerden Ihres Kindes? Wählen Sie eine Zahl.', 'concern.walkingStop': 'Muss Ihr Kind beim Gehen wegen der Beschwerden stehen bleiben?',
  'identity.handedness': 'Mit welcher Hand schreibt Ihr Kind?', 'concern.urgentSigns': 'Trifft heute etwas davon bei Ihrem Kind zu?', 'prep.textWarningRecheck': 'Trifft heute eines dieser Zeichen bei Ihrem Kind zu?',
  // Runde 10
  'concern.visitWish': 'Was erhoffen Sie sich für Ihr Kind vom Termin? (bis zu 2)', 'concern.treatmentsTried': 'Was wurde deswegen bei Ihrem Kind schon gemacht?',
  'concern.painMeds': 'Nimmt Ihr Kind deswegen Schmerzmittel?', 'concern.onset': 'Wie fing es bei Ihrem Kind an?'
});
// Kurzpfad unter 6 Jahren: Ziel ohne „für Ihr Kind“ (O10).
export const SMALL_CHILD_LABELS = Object.freeze({'concern.goal': 'Was ist Ihnen am wichtigsten?'});
export const CHILD_BACK_SIGNS = Object.freeze(['krank_schlapp', 'blaue_flecken']);
export const CHILD_OPTION_LABELS = Object.freeze({
  // R10-Review PR3-4 (Schleife 3): einheitlich „Ihr Kind …“ (Elternansprache wie in den übrigen Kinderfragen).
  'concern.backSigns': Object.freeze({krebs: 'Ihr Kind hat oder hatte eine Krebserkrankung', gewichtsverlust: 'Ihr Kind hat in den letzten Monaten ungewollt deutlich abgenommen', nachtschmerz: 'Die Schmerzen wecken Ihr Kind nachts und werden im Liegen nicht besser',
    kortison: 'Ihr Kind bekommt seit Längerem Kortison', osteoporose: 'Ihr Kind hat Osteoporose (Knochenschwund)', abwehr: 'Ihr Kind nimmt Medikamente, die die Abwehr schwächen, oder hat eine solche Erkrankung',
    wirbelsaeulen_op: 'Ihr Kind ist schon einmal an der Wirbelsäule operiert worden',
    // R11 (P11-3): Kinderliste ohne Rückenbezug (Hüfte, Bein, Arm), R11_ORIGIN.
    krank_schlapp: 'Ihr Kind wirkt in letzter Zeit oft krank, müde oder schlapp', blaue_flecken: 'Ihr Kind hat blaue Flecken ohne erkennbaren Grund'}),
  // Runde 10: Muster in Elternansprache (nur wo die Ich-Form vorkommt).
  'concern.footPattern': Object.freeze({umknicken_oft: 'Ihr Kind knickt immer wieder um'}),
  'concern.elbowPattern': Object.freeze({greifen_aussen: 'Es tut außen weh, wenn Ihr Kind etwas greift oder hebt', streckt_nicht: 'Der Arm lässt sich nicht mehr ganz strecken'})
});
// Review PR10-10: Fußmuster je Zielgruppe (Kinder: Beobachtungen der Eltern; Erwachsene ohne die Kinderzeilen).
const FOOT_CHILD = Object.freeze(['hinken', 'nicht_auftreten', 'umknicken_oft', 'nach_sport']);
const FOOT_CHILD_ONLY = Object.freeze(['hinken', 'nicht_auftreten', 'nach_sport']);
// Review PR2-7: Kniemuster je Zielgruppe wie beim Fuß.
const KNEE_CHILD = Object.freeze(['hinken', 'unter_kniescheibe_sport', 'kniescheibe_raus', 'ruhe_nachts']);
const KNEE_CHILD_ONLY = Object.freeze(['hinken', 'unter_kniescheibe_sport', 'ruhe_nachts']);
// Review PR2-7: Erwartungen im Kinderpfad (keine Spritze, keine OP-Meinung, Bescheinigung für Schule oder Sport).
const VISIT_WISH_CHILD = Object.freeze(['ursache', 'ernst', 'linderung', 'bescheinigung', 'verordnung']);
export const isChildAudience = audience => ['klein', 'kind'].includes(audience?.group);
// Fragewortlaut für die Zielgruppe (Erwachsene unverändert).
export function labelFor(field, audience = null) {
  if (audience?.group === 'klein' && SMALL_CHILD_LABELS[field]) return SMALL_CHILD_LABELS[field];
  if (isChildAudience(audience) && CHILD_LABELS[field]) return CHILD_LABELS[field];
  return PORTAL_FIELDS[field]?.label ?? field;
}
export const PORTAL_FIELD_KEYS = Object.freeze(Object.keys(PORTAL_FIELDS));
// Felder mit dem Warum-Text der Terminvorbereitung (prepWhy, Review M8-13): keine Zusage einer Reaktion oder eines Termins.
export const PREP_FIELDS = Object.freeze(Object.fromEntries(Object.entries(PORTAL_FIELDS).map(([k, d]) => [k, d.prepWhy ? Object.freeze({...d, why: d.prepWhy}) : d])));

const PERSON = ['identity.name', 'identity.birthDate', 'identity.insurance', 'identity.accident', 'identity.contact.preference'];
const CONTACT = ['identity.name', 'identity.birthDate', 'identity.contact.preference'];
// Je Art: core (Pflicht, in Schrittfolge), optional (zeigen, nie Pflicht, zählt nicht als Folgefrage), follow
// (adaptive Folgefragen, höchstens maxQuestions). Bedingte Felder siehe applies(). Vorschlag laut UX-Runde 4 c.4/c.5;
// abweichend ist die Warnzeichen-Frage bei vorbereiten und veraendert Pflicht statt Folgefrage (nie durch die Grenze gekappt).
export const KIND_FIELDS = Object.freeze({
  // Folgefragen nach Nutzen für Vorbereitung und ärztliche Entscheidung (Alltag, Auslöser, Verlauf, Beginn, Beobachtungen, Ziel);
  // Medikamente, Allergien und Erkrankungen fragt „Termin vorbereiten“ bzw. der Arzt beim Termin (Ergänzungsauftrag 13.11.).
  beschwerden: {core: ['identity.returning', 'concern.region', 'concern.side', 'concern.since', 'concern.urgentSigns', ...PERSON], optional: ['concern.locations', 'concern.text'],
    follow: ['identity.accidentDate', 'identity.accidentPlace', 'identity.accidentEmployer', 'concern.backSigns', 'concern.activities', 'concern.triggers', 'concern.course', 'concern.onset', 'concern.observations', 'concern.stiffnessDuration', 'concern.goal', 'concern.priorExams', 'concern.intensity', 'concern.intensityRef', 'concern.intensityActivity', 'concern.frequency', 'concern.relief', 'concern.priorTreatments']},
  vorbereiten: {core: ['concern.urgentSigns', 'concern.medications', 'concern.allergies', 'concern.conditions'], optional: ['concern.text'], follow: ['concern.priorExams']},
  unterlagen: {core: [...CONTACT, 'concern.priorExams'], optional: ['concern.text'], follow: ['concern.region', 'concern.side']},
  frage: {core: [...CONTACT, 'concern.text'], optional: ['concern.topic'], follow: []},
  veraendert: {core: ['concern.urgentSigns', 'concern.text', 'concern.since', 'concern.region', 'concern.side', ...CONTACT], optional: ['concern.locations'], follow: ['concern.course', 'concern.activities', 'concern.observations']},
  folgetermin: {core: [...CONTACT, 'identity.insurance'], optional: ['concern.text'], follow: []},
  termin_aendern: {core: [], optional: ['concern.text'], follow: []},
  // Terminvorbereitung (Runde 7): Pflicht sind nur Warnzeichen und Stellen; alles andere steuert src/prep-paths.mjs (Kern/Vertiefung)
  // und wird je Stelle gespeichert. Offenes erzeugt keine Teamaufgabe (atVisit), der Arzt sieht „nicht beantwortet/nicht erfragt“.
  voranamnese: {core: ['concern.urgentSigns', 'concern.locations'], optional: ['concern.text'],
    follow: ['concern.backSigns', 'concern.mainLimitation', 'concern.limitationText', 'concern.goal', 'concern.injuryAny', 'concern.bloodThinner', 'concern.allergies', 'concern.priorExams']}
});
// Bestandspatient (angemeldet oder „schon bei uns“): Folgefragen nur, was sich geändert haben kann (c.5).
// Bestandspatienten: Beobachtungen, Beginn und Stärke bleiben (KI-Review fachärztlich MO3) – sie zeigen Dringlichkeit an.
const RETURNING_FOLLOW = ['identity.accidentDate', 'identity.accidentPlace', 'identity.accidentEmployer', 'concern.backSigns', 'concern.course', 'concern.onset', 'concern.observations', 'concern.stiffnessDuration', 'concern.activities', 'concern.triggers', 'concern.intensity', 'concern.intensityRef', 'concern.intensityActivity', 'concern.priorExams', 'concern.goal'];
// Bei Eskalation genügen Name, Geburtsdatum, Kontaktweg und Rufnummer zum Absenden (c.7; Rufnummer Pflicht laut KI-Reviews A3/R3,
// sonst kann das Team eine dringende Patientin nicht erreichen).
const ESCALATION_CORE = ['identity.name', 'identity.birthDate', 'identity.contact.preference', 'identity.contact.phone'];
// Felder, die beim Termin erhoben werden (Anamnese): „weiß ich nicht“ oder nicht gefragt erzeugt dafür keine Teamaufgabe (MFA-KI-Review O6).
const AT_VISIT_FIELDS = ['concern.mainLimitation', 'concern.limitationText', 'concern.course', 'concern.impairment', 'concern.priorTreatments', 'concern.medications', 'concern.allergies', 'concern.conditions', 'concern.backSigns', 'concern.since', 'concern.side',
  'concern.activities', 'concern.triggers', 'concern.observations', 'concern.relief', 'concern.onset', 'concern.frequency', 'concern.intensity', 'concern.goal', 'concern.locations', 'concern.stiffnessDuration', 'concern.intensityRef', 'concern.intensityActivity'];
// Frische Verletzung: „anderer Unfall“ mit Beschwerden seit höchstens einigen Tagen (Demo-Annahme, fachlich zu prüfen; KI-Review A1).
const RECENT_SINCE = ['heute_gestern', 'tage'];
export const isRecentInjury = intake => intake?.identity?.accident === 'anderer' && RECENT_SINCE.includes(intake?.concern?.since);

const rulesOf = rules => rules ?? DEMO_PORTAL_RULES;
const pathByCode = (rules, code) => rulesOf(rules).paths.find(p => p.code === code);
export const regionInfo = value => PORTAL_REGIONS.find(r => r.value === value) ?? null;
// Portalregion einer markierten Stelle (Zone, sonst Bereich).
export const regionOfDetailLocation = l => zoneById(l?.zoneId)?.region ?? areaByKey(l?.areaKey)?.region ?? 'andere Stelle';
export const kindLabel = (kind, rules) => [...rulesOf(rules).kinds, ...(rulesOf(rules).internalKinds ?? [])].find(k => k.code === kind)?.label ?? kind;
const optionLabel = (field, value) => (field === 'concern.activities' ? ACTIVITIES.find(o => o.value === value)?.label : PORTAL_FIELDS[field]?.options?.find(o => o.value === value)?.label) ?? value;
// Zeilen der Körperkarte: Hauptbeschwerde zuerst, Ausstrahlung, Zeichnung als grobe Markierung, Bestätigung durch den Patienten.
export function locationLines(intake, {forPatient = false} = {}) {
  const locations = intake?.concern?.locations ?? [];
  const main = mainLocation(locations);
  return [...locations].sort((a, b) => (a === main ? -1 : b === main ? 1 : 0)).map(l => {
    const parts = [`${l === main ? 'Hauptbeschwerde' : 'Weitere Stelle'}: ${locationLabel(l)}`];
    if (l.precision && !['flaeche'].includes(l.precision)) parts.push(PRECISION_LABELS[l.precision]);
    if (l.point) parts.push(`markiert in der Ansicht „${l.point.view}“`);
    if (l.text && l.zoneId) parts.push(`eigene Worte „${l.text}“`);
    // Im Satz klein: „strahlt aus bis rechte Wade“ (Nennform beginnt mit einem gebeugten Seitenwort).
    const inline = label => String(label ?? '').replace(/^(Rechte|Linke)(r|s)?\b/, word => word.toLowerCase());
    if (l.radiatesTo?.length) parts.push(`strahlt aus bis ${l.radiatesTo.map(z => inline(zoneById(z)?.label)).join(', ')}`);
    if (l.drawn) parts.push(`als Fläche eingezeichnet${l.touchedZones?.length > 1 ? ` (berührt ${l.touchedZones.map(z => zoneById(z)?.label).join(', ')})` : ''}; grobe Markierung`);
    parts.push(l.confirmed ? (forPatient ? 'von Ihnen bestätigt' : 'vom Patienten bestätigt') : (forPatient ? 'noch nicht bestätigt' : 'nicht bestätigt'));
    // Eigene Angaben weiterer Stellen (nie von der Hauptbeschwerde übernommen).
    if (l !== main) {
      const own = LOCATION_DETAIL_SHORTLIST.filter(f => f !== 'concern.intensityRef').map(f => `${PORTAL_FIELDS[f].short}: ${locationDetailText(intake, l, f)}`);
      parts.push(`eigene Angaben – ${own.join('; ')}`);
    }
    return parts.join(' · ');
  });
}

// ---------------------------------------------------------------- Feldzugriff

export function fieldValue(intake, field) {
  const [group, ...rest] = field.split('.');
  let value = intake?.[group];
  for (const key of rest) value = value?.[key];
  return value;
}
export const isUnknown = (intake, field) => (intake?.concern?.unknown ?? []).includes(field);
export const answerStateRaw = (intake, field) => intake?.concern?.answerStates?.[field] ?? null;
export function isAnswered(intake, field) {
  if (isUnknown(intake, field) || answerStateRaw(intake, field)) return true;
  // „Die Stelle ist schwer zu beschreiben“ (bzw. Zustand der Körperkarte) beantwortet auch Körperstelle und Seite – als offen, nicht umgedeutet.
  if ((field === 'concern.region' || field === 'concern.side') && (answerStateRaw(intake, 'concern.locations') || isUnknown(intake, 'concern.locations')) && !intake?.concern?.region) return true;
  const value = fieldValue(intake, field);
  const type = PORTAL_FIELDS[field]?.type;
  if (type === 'multi' || type === 'locations' || type === 'activities') return Array.isArray(value) && value.length > 0;
  if (type === 'state') return Boolean(value?.state);
  if (type === 'text' || type === 'phone') return typeof value === 'string' && value.trim().length > 0;
  return value !== null && value !== undefined && value !== '';
}
// Antwortzustand eines Felds: beantwortet, verneint, unbekannt, schwer_zu_beschreiben, wechselnd, trifft_nicht_zu, nicht_beantwortet.
export function answerStateOf(intake, field) {
  const raw = answerStateRaw(intake, field);
  if (raw) return raw;
  if (isUnknown(intake, field)) return UNKNOWN;
  if (!isAnswered(intake, field)) return 'nicht_beantwortet';
  const value = fieldValue(intake, field);
  if (field === 'concern.observations' && Array.isArray(value) && value.length === 1 && value[0] === 'keine') return 'nicht_beobachtet';
  if ((Array.isArray(value) && value.length === 1 && value[0] === 'keine') || value?.state === 'keine' || value === 'nein') return 'verneint';
  return 'beantwortet';
}
// Bestandspatient: Demo-Anmeldung/zugeordneter Fall oder Angabe „schon bei uns in Behandlung“.
export const isReturning = intake => Boolean(intake?.patientId) || intake?.identity?.returning === 'ja';
// Bedingte Felder: Frage „schon bei uns?“ nur ohne Fall; Seite nur bei paariger Stelle (oder noch ohne Stelle);
// Unfalldatum und -ort nur beim Unfallweg; Rufnummer nur beim Rückruf.
function applies(intake, field) {
  if (field === 'identity.returning') return !intake?.patientId;
  if (field === 'concern.side') {
    const region = intake?.concern?.region;
    return !region || regionInfo(region)?.paired === true;
  }
  if (field === 'identity.accidentDate') return intake?.identity?.accident === 'ja' || intake?.identity?.accident === 'anderer';
  if (field === 'identity.accidentPlace' || field === 'identity.accidentEmployer') return intake?.identity?.accident === 'ja';
  if (field === 'concern.stiffnessDuration') return (intake?.concern?.observations ?? []).includes('steif_morgens');
  if (field === 'concern.intensityRef') return intake?.concern?.intensity !== null && intake?.concern?.intensity !== undefined;
  if (field === 'concern.intensityActivity') return intake?.concern?.intensityRef === 'taetigkeit';
  // Runde 6 (B16): auch bei Ausstrahlung oder länger bestehendem Kribbeln (mögliche Ursache an der Wirbelsäule). Demo-Annahme, fachlich zu prüfen.
  // MO6: Übergangszonen (z. B. Gesäß) über regionsOfZone, Ausstrahlung auch „weiß ich nicht“, Kribbeln auch bei weiteren Stellen.
  if (intake?.kind === 'voranamnese') {
    if (field === 'concern.mainLimitation') return (intake?.concern?.locations ?? []).flatMap(l => l.details?.['concern.activities'] ?? []).filter(a => ['schwerer', 'nicht_moeglich'].includes(a.status)).length >= 1;
    if (field === 'concern.limitationText') return intake?.concern?.mainLimitation === 'andere';
  }
  if (field === 'concern.backSigns') return ['Rücken', 'Nacken'].includes(intake?.concern?.region)
    || (intake?.concern?.locations ?? []).some(l => regionsOfZone(zoneById(l.zoneId)).some(r => ['Rücken', 'Nacken'].includes(r)) || (l.radiatesTo ?? []).length > 0 || ['unbekannt', 'ja'].includes(l.radiation)
      || (l.details?.['concern.observations'] ?? []).includes('kribbeln'))
    || (intake?.concern?.observations ?? []).includes('kribbeln');
  return true;
}
// Runde 12 (Z1, „Termin zuerst“): vor den Angeboten nur, was die Terminlogik braucht. „Seit wann“ nur bei „anderer Unfall“ (Regel
// „frische Verletzung“). Name, Geburtsdatum und Kontakt prüft bookFromIntake (bookingIdentityMissing); Anamnese gehört in die Vorbereitung.
export const BOOKING_FIRST = 'termin_zuerst';
export const isBookingFirst = intake => intake?.mode === BOOKING_FIRST && intake?.kind === 'beschwerden';
const BOOKING_FIRST_CORE = ['concern.urgentSigns', 'concern.region', 'identity.returning', 'identity.insurance', 'identity.accident'];
export function bookingFirstCore(intake) {
  return [...BOOKING_FIRST_CORE.filter(f => applies(intake, f)), ...(intake?.identity?.accident === 'anderer' ? ['concern.since'] : [])];
}
// Fehlende Angaben zur Person beim Buchen im Modus „Termin zuerst“ (Feldnamen; contact = E-Mail oder Mobilnummer).
export function bookingIdentityMissing(intake) {
  const id = intake?.identity ?? {};
  const has = field => isAnswered(intake, field) && !isUnknown(intake, field);
  const out = ['identity.name', 'identity.birthDate'].filter(f => !has(f));
  if (id.bookedFor && id.bookedFor !== 'selbst') out.push(...['identity.representative.name', 'identity.representative.relation'].filter(f => !has(f)));
  if (!has('identity.contact.email') && !has('identity.contact.mobile')) out.push('identity.contact');
  return out;
}
export function fieldsOf(intake, {escalated = false} = {}) {
  if (isBookingFirst(intake)) {
    // Bei Warnzeichen wird nichts weiter gefragt und nichts verlangt (ein Wortlaut wie in der Vorbereitung, kein Rückrufversprechen).
    if (escalated) return {core: ['concern.urgentSigns'], optional: [], follow: []};
    return {core: bookingFirstCore(intake), optional: [], follow: []};
  }
  const def = KIND_FIELDS[intake?.kind] ?? KIND_FIELDS.beschwerden;
  let core = def.core.filter(f => applies(intake, f));
  // Terminvorbereitung (Runde 8, O4): keine Rufnummer nötig – die Seite verspricht keinen Rückruf, der Patient ruft selbst an.
  if (escalated && intake?.kind === 'voranamnese') core = core.filter(f => f === 'concern.urgentSigns');
  // Runde 12 (J12-17, KI-Festlegung R12, ärztliche Freigabe ausstehend): „Beschwerden haben sich verändert“ folgt bei Warnzeichen derselben
  // Eskalationslogik wie Buchung und Vorbereitung – kein Rückrufversprechen, deshalb keine Rufnummer und kein Kontaktweg als Pflicht.
  else if (escalated && intake?.kind === 'veraendert') core = core.filter(f => ['concern.urgentSigns', 'identity.name', 'identity.birthDate'].includes(f));
  else if (escalated) core = [...core.filter(f => ESCALATION_CORE.includes(f) || (f === 'concern.urgentSigns')), ...ESCALATION_CORE.filter(f => !core.includes(f))];
  if (intake?.identity?.contact?.preference === 'rueckruf' && !core.includes('identity.contact.phone')) core.push('identity.contact.phone');
  const follow = (intake?.kind === 'beschwerden' && isReturning(intake) ? RETURNING_FOLLOW : def.follow).filter(f => applies(intake, f) && !core.includes(f));
  const optional = def.optional.filter(f => applies(intake, f) && !core.includes(f));
  // Bei Eskalation wird nichts weiter gefragt; Angaben bleiben optional.
  return escalated ? {core, optional: [...optional, ...def.core.filter(f => !core.includes(f) && applies(intake, f))], follow: []} : {core, optional, follow};
}

// Optionen je Vorgang: Aktivitäten nach Region, gelenkbezogene Beobachtungen nur bei passender Stelle.
export function optionsFor(field, intake, {location = null} = {}) {
  const def = PORTAL_FIELDS[field];
  const audience = intake?.prep?.audience ?? null;
  const child = isChildAudience(audience);
  if (field === 'concern.urgentSigns' || field === 'prep.textWarningRecheck') {
    // Altersgruppe (O10): Kinderliste mit kind_hinken_fieber, ohne bein_dick_warm; Alter unbekannt → Erwachsenenliste.
    const age = Number.isInteger(audience?.age) ? audience.age : null;
    const list = URGENT.options.filter(o => (o.minAge === undefined || age === null || age >= o.minAge) && (o.maxAge === undefined ? true : age !== null && age <= o.maxAge));
    // Patientenreview P8-19: im Kinderpfad die Kinderzeichen zuerst (nur Reihenfolge; Stufen und Ziele unverändert).
    const ordered = child ? [...list.filter(o => o.maxAge !== undefined), ...list.filter(o => o.maxAge === undefined)] : list;
    return ordered.map(o => ({value: o.value, label: child && o.childLabel ? o.childLabel : o.label, ...(o.hint ? {hint: child && o.childHint ? o.childHint : o.hint} : {})})).concat([{...URGENT.none}]);
  }
  if (field === 'concern.backSigns') {
    // O11: Optionen, die in den Erkrankungen (V8) schon gewählt oder verneint wurden, entfallen hier – nur solange die Routinefragen selbst noch offen sind
    // (R11, P11-4: wer sie beim Ändern erneut öffnet, sieht wieder die ganze Liste; die Erkrankungen blenden dann ihrerseits die Doppelungen aus).
    const kinds = intake?.concern?.conditionKinds ?? null;
    const own = intake?.concern?.backSigns;
    const known = Array.isArray(kinds) && !(Array.isArray(own) && own.length) ? new Set([...(kinds.includes('keine') ? ['krebs', 'osteoporose', 'abwehr', 'kortison'] : []), ...kinds.filter(k => ['krebs', 'osteoporose'].includes(k)), ...(kinds.includes('abwehr') ? ['abwehr', 'kortison'] : [])]) : new Set();
    // R11 (P11-3, R11_ORIGIN): Kinder ohne Rücken- oder Nackenstelle bekommen eine kurze eigene Liste statt der Rücken-Routinefragen für Erwachsene;
    // „nachts geweckt“ entfällt, wenn „wacht nachts auf“ schon unter „Aufgefallen“ steht. Erwachsene sehen die Kinderzeilen nie.
    const spine = (intake?.concern?.locations ?? []).some(l => ['Rücken', 'Nacken'].includes(regionOfDetailLocation(l)));
    const nightSeen = (intake?.concern?.locations ?? []).some(l => (l.details?.['concern.childFunction'] ?? []).includes('nachts_wach'));
    const allowed = child && !spine ? new Set(['gewichtsverlust', ...(nightSeen ? [] : ['nachtschmerz']), ...CHILD_BACK_SIGNS, 'keine']) : null;
    return def.options.filter(o => !known.has(o.value) && (allowed ? allowed.has(o.value) : !CHILD_BACK_SIGNS.includes(o.value)))
      .map(o => ({...o, label: child ? CHILD_OPTION_LABELS['concern.backSigns'][o.value] ?? o.label : o.label}));
  }
  // R11 (P11-4): Erkrankungen (V8k/V8) ohne die Punkte, die die allgemeinen Gesundheitsfragen (R6) schon gefragt haben (Krebs, Osteoporose,
  // Abwehrschwäche/Kortison); bereits gewählte Werte bleiben sichtbar.
  if (field === 'concern.conditionKinds') {
    const back = intake?.concern?.backSigns;
    const mine = Array.isArray(intake?.concern?.conditionKinds) ? intake.concern.conditionKinds : [];
    const covered = Array.isArray(back) && back.length ? new Set(['krebs', 'osteoporose', 'abwehr']) : new Set();
    return def.options.filter(o => !covered.has(o.value) || mine.includes(o.value)).map(o => ({...o, label: child ? CHILD_OPTION_LABELS[field]?.[o.value] ?? o.label : o.label}));
  }
  if (field === 'concern.tinglingWhere') {
    const region = location ? regionOfDetailLocation(location) : intake?.concern?.region;
    const limb = location ? limbOfLocation(location) : limbOfRegion(region);
    const rad = (location?.radiatesTo ?? []).map(zoneById).filter(Boolean);
    const allowed = new Set(['an_der_stelle', ...(rad.length ? ['wie_ausstrahlung'] : []),
      ...(limb === 'arm' ? TINGLING_ARM : limb === 'bein' ? TINGLING_LEG : [...TINGLING_ARM, ...TINGLING_LEG].filter(v => !v.startsWith('beide')))]);
    // Review PR10-7: mit Ausstrahlung zuerst „Bis dorthin, wohin es zieht (…)“ – nennt das Ziel, statt eine zweite Liste daneben zu stellen.
    const target = rad.length ? rad.map(z => z.label).join(', ') : null;
    const list = def.options.filter(o => allowed.has(o.value)).map(o => (o.value === 'wie_ausstrahlung' && target ? {...o, label: `Bis dorthin, wohin es zieht (${target})`} : {...o}));
    return target ? [...list.filter(o => o.value === 'wie_ausstrahlung'), ...list.filter(o => o.value !== 'wie_ausstrahlung')] : list;
  }
  if (field === 'concern.observations') {
    const region = location ? regionOfDetailLocation(location) : intake?.concern?.region;
    // R10-Review PR3-11 (Schleife 3): Kraftwortlaut je Region (Langtext mit Fuß-/Zehenheber nur am Rücken), „sichtbar dicker“ nicht an Rücken und Nacken.
    // PR3-4: im Kinderpfad ohne Schwellung und Rötung (stehen schon unter „Aufgefallen“), Kribbeln und Kraft in Elternansprache. Ärztlich zu prüfen.
    const weaker = WEAKER_BY_REGION[region] ?? WEAKER[location ? limbOfLocation(location) : limbOfRegion(region)];
    return def.options.filter(o => (!JOINT_ONLY[o.value] || JOINT_ONLY[o.value].includes(region)) && !(o.value === 'schwellung' && ['Rücken', 'Nacken'].includes(region))
      && !(child && ['schwellung', 'rot_warm'].includes(o.value)))
      .map(o => (o.value === 'kraft_weniger' ? {...o, label: child ? CHILD_WEAKER : weaker} : child && o.value === 'kribbeln' ? {...o, label: 'Ihr Kind sagt, es kribbelt oder fühlt sich taub an'} : {...o}));
  }
  // R10-Review PR3-4: „benutzt den Arm nicht“ nur an Arm-Stellen, „hinkt / will nicht laufen“ nur an Bein-Stellen (sonst alle).
  if (field === 'concern.childFunction') {
    const limb = location ? limbOfLocation(location) : null;
    return def.options.filter(o => !(limb === 'bein' && o.value === 'schont_arm') && !(limb === 'arm' && ['hinkt', 'will_nicht_laufen'].includes(o.value))).map(o => ({...o}));
  }
  if (field === 'concern.activities') return activitiesFor(intake?.concern?.region).map(o => ({...o}));
  if (field === 'concern.mainLimitation') {
    const named = new Set((intake?.concern?.locations ?? []).flatMap(l => l.details?.['concern.activities'] ?? []).filter(a => ['schwerer', 'nicht_moeglich'].includes(a.status)).map(a => a.activity));
    return def.options.filter(o => named.has(o.value) || o.value === 'andere').map(o => ({...o}));
  }
  if (field === 'concern.relief') return def.options.filter(o => !JOINT_ONLY[o.value] || JOINT_ONLY[o.value].includes(location ? regionOfDetailLocation(location) : intake?.concern?.region)).map(o => ({...o}));
  // Review M8-14: im Kinderpfad Schul- bzw. Kitaweg in Elternansprache.
  // Review PR10-10: unter 16 Jahren nur Schule/Kita, Schulweg und Woanders (keine Arbeit, kein Ehrenamt).
  if (field === 'identity.accidentPlace' && child) return def.options.filter(o => ['schule_kita', 'arbeitsweg', 'anderswo'].includes(o.value))
    .map(o => (o.value === 'arbeitsweg' ? {...o, label: 'Auf dem Schul- oder Kitaweg'} : o.value === 'schule_kita' ? {...o, label: 'In Schule oder Kita'} : {...o}));
  // R10-Review PR3-4: „Ihr Kind hinkt“ und „Schmerzen auch in Ruhe oder nachts“ nicht erneut, wenn „Aufgefallen“ (K1) schon beantwortet ist.
  if (field === 'concern.kneePattern') {
    const seen = child && (location?.details?.['concern.childFunction'] ?? []).length > 0;
    return def.options.filter(o => o.value === 'keine' || (child ? KNEE_CHILD.includes(o.value) && !(seen && ['hinken', 'ruhe_nachts'].includes(o.value)) : !KNEE_CHILD_ONLY.includes(o.value))).map(o => ({...o}));
  }
  if (field === 'concern.visitWish' && child) return def.options.filter(o => VISIT_WISH_CHILD.includes(o.value)).map(o => (o.value === 'bescheinigung' ? {...o, label: 'Bescheinigung für Schule oder Sport'} : {...o}));
  if (field === 'concern.footPattern') return def.options.filter(o => o.value === 'keine' || (child ? FOOT_CHILD.includes(o.value) : !FOOT_CHILD_ONLY.includes(o.value)))
    .map(o => ({...o, label: child ? CHILD_OPTION_LABELS[field][o.value] ?? o.label : o.label}));
  if (field === 'prep.neuroRecheck' || field === 'prep.legRecheck') {
    // Rückfragen R1d/R1c: Wortlaut der Warnzeichen wie in R1 (im Kinderpfad Elternansprache).
    return def.options.map(o => { const u = URGENT.options.find(x => x.value === o.value); return {...o, label: u ? (child && u.childLabel ? u.childLabel : u.label) : o.label}; });
  }
  if (field === 'concern.injuryLocations') return (intake?.concern?.locations ?? []).map(l => ({value: l.id, label: locationLabel(l) ?? 'Stelle'}));
  // Runde 10: Elternansprache der Muster (CHILD_OPTION_LABELS), sonst die Optionen des Felds.
  if (child && CHILD_OPTION_LABELS[field]) return def.options.map(o => ({...o, label: CHILD_OPTION_LABELS[field][o.value] ?? o.label}));
  return def.options ? def.options.map(o => ({...o})) : null;
}
const question = (field, kind, intake = null) => {
  const def = PORTAL_FIELDS[field];
  const options = optionsFor(field, intake);
  return {field, label: def.label, why: def.why, type: def.type, ...(options ? {options} : {}), ...(def.statuses ? {statuses: def.statuses.map(o => ({...o}))} : {}), ...(def.max ? {max: def.max} : {}), ...(def.note ? {note: def.note} : {}),
    allowUnknown: true, states: [...(def.states ?? [])], followUp: kind === 'follow', optional: kind === 'optional'};
};

// Nächste Fragen: offene Pflichtfelder, offene optionale Felder, danach offene Folgefragen. Bereits gestellte
// Folgefragen zählen nicht erneut; neue nur bis rules.maxQuestions. „Weiß ich nicht“ gilt als beantwortet und
// wird nicht erneut gefragt. Was offen bleibt, wird beim Absenden eine Aufgabe für das Team (missingOf).
const CONDITIONAL_FOLLOW = ['concern.intensityRef', 'concern.intensityActivity', 'concern.stiffnessDuration', 'identity.accidentDate', 'identity.accidentPlace', 'identity.accidentEmployer', 'concern.backSigns'];
export function nextQuestions(intake, rules) {
  const max = rulesOf(rules).maxQuestions;
  const asked = intake?.questions?.askedFields ?? [];
  const {core, optional, follow} = fieldsOf(intake, {escalated: isEscalated(intake?.flags)});
  const out = [...core.filter(f => !isAnswered(intake, f)).map(f => question(f, 'core', intake)), ...optional.filter(f => !isAnswered(intake, f)).map(f => question(f, 'optional', intake))];
  // Folgefragen erst, wenn die Pflichtfelder beantwortet sind: Sonst wäre das Fragebudget verbraucht, bevor bedingte
  // Folgefragen (Unfalldatum/-ort, Arbeitgeber, Zusatzfragen Rücken/Nacken) überhaupt gelten (Befund Frontend-Runde).
  if (out.some(q => !q.optional)) return out;
  // Bedingte Folgefragen (nur nach einer bestimmten Antwort, z. B. Dauer der Morgensteifigkeit) zählen nicht gegen das Budget,
  // sonst wären sie praktisch nie erreichbar (Befund UI-Korrekturrunde).
  let budget = Math.max(0, max - asked.filter(f => !CONDITIONAL_FOLLOW.includes(f)).length);
  for (const f of follow) {
    if (isAnswered(intake, f)) continue;
    if (asked.includes(f) || CONDITIONAL_FOLLOW.includes(f)) out.push(question(f, 'follow', intake));
    else if (budget > 0) { out.push(question(f, 'follow', intake)); budget--; }
  }
  return out;
}
// Neuer Stand der gestellten Folgefragen nach nextQuestions (für questions.asked).
export const askedAfter = (intake, next) => [...new Set([...(intake?.questions?.askedFields ?? []), ...next.filter(q => q.followUp).map(q => q.field)])];

// ---------------------------------------------------------------- Eingaben

const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]|\p{Cf}/gu;
const clean = value => String(value).replace(CONTROL, '').trim();
// Runde 12: einfache Formprüfung einer (erfundenen) E-Mail-Adresse; es wird nie etwas versendet.
export const MAX_EMAIL = 120;
export const isEmail = value => typeof value === 'string' && value.length <= MAX_EMAIL && /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:.]{2,}$/.test(value);
const PATCH_KEYS = [...PORTAL_FIELD_KEYS, 'consent'];
// Ausschließende Antworten einer Mehrfachauswahl („Nein, nichts davon“).
const EXCLUSIVE_VALUES = ['keine', 'nein'];
export const MAX_PATCH_KEYS = 25;

function setField(intake, field, value) {
  const [group, ...rest] = field.split('.');
  let target = intake[group];
  for (const key of rest.slice(0, -1)) target = target[key] ??= {};
  target[rest.at(-1)] = value;
}
const validDate = raw => typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) && !Number.isNaN(Date.parse(`${raw}T00:00:00Z`)) && new Date(`${raw}T00:00:00Z`).toISOString().slice(0, 10) === raw;

// Prüft und übernimmt eine Änderung (flache Feldnamen, z. B. {"concern.region":"Knie"}) in eine Kopie des
// Vorgangs. 'unbekannt' markiert „weiß ich nicht“. Ergebnis {intake, changed:[Felder], errors:[{field,reason}]}.
// Felder, die je weiterer Beschwerdestelle eigene Antworten haben können (kurz gehalten, keine überlange Befragung).
// Runde 7: auch Entlastung, Dauer der Morgensteifigkeit, Tätigkeit zur Stärke und Häufigkeit je Stelle (Terminvorbereitung speichert alles je Stelle).
// Runde 8: Unfall je Stelle, OP/Implantat, Ort des Kribbelns, Gehen, Beobachtungen beim Kind (alle je Stelle, KI-Festlegung R8).
// Runde 10 (Entscheidung 1): Feld des Musters je Region (Z-KN … Z-FU); Rücken nur mit Beinausstrahlung (Z-LR).
export const PATTERN_BY_REGION = Object.freeze({Knie: 'concern.kneePattern', Schulter: 'concern.shoulderPattern', 'Hüfte': 'concern.hipPattern', 'Rücken': 'concern.backLegPattern',
  Nacken: 'concern.neckPattern', 'Hand/Handgelenk': 'concern.handPattern', Ellenbogen: 'concern.elbowPattern', 'Fuß/Sprunggelenk': 'concern.footPattern'});
export const PATTERN_FIELDS = Object.freeze([...new Set(Object.values(PATTERN_BY_REGION))]);
export const LOCATION_DETAIL_FIELDS = Object.freeze(['concern.since', 'concern.onset', 'concern.course', 'concern.intensity', 'concern.intensityRef', 'concern.triggers', 'concern.observations', 'concern.activities',
  'concern.relief', 'concern.stiffnessDuration', 'concern.intensityActivity', 'concern.frequency',
  'concern.injuryWhen', 'concern.injuryHow', 'concern.siteSurgery', 'concern.tinglingWhere', 'concern.walkingStop', 'concern.walkingMinutes', 'concern.childFunction',
  // Runde 10: Muster je Region, bedingte Unterscheidungsfragen und bisherige Behandlung (an der Hauptbeschwerde) liegen ebenfalls an der Stelle.
  ...PATTERN_FIELDS, 'concern.rotation', 'concern.downhill', 'concern.backOnsetAge', 'concern.inflammatoryContext',
  'concern.treatmentsTried', 'concern.treatmentHelped', 'concern.injectionWhen', 'concern.imagingWhen', 'concern.radiationReach']);
export const LOCATION_DETAIL_SHORTLIST = Object.freeze(['concern.since', 'concern.course', 'concern.intensity', 'concern.intensityRef', 'concern.observations']);
const EMPTY_INTAKE = () => ({concern: {unknown: [], answerStates: {}}, identity: {contact: {}}});
export function validateLocationDetails(details, {today = null} = {}) {
  const keys = Object.keys(details ?? {});
  const bad = keys.filter(k => !LOCATION_DETAIL_FIELDS.includes(k));
  if (bad.length) return {values: null, states: null, errors: [`nur ${LOCATION_DETAIL_FIELDS.join(', ')}`]};
  if (!keys.length) return {values: {}, states: {}, errors: []};
  const result = applyPatch(EMPTY_INTAKE(), details, {today});
  if (result.errors.length) return {values: null, states: null, errors: result.errors.map(e => `${e.field ?? ''} (${e.reason})`)};
  const values = {};
  const states = {};
  for (const field of keys) {
    const state = result.intake.concern.answerStates?.[field] ?? (result.intake.concern.unknown.includes(field) ? UNKNOWN : null);
    if (state) states[field] = state; else values[field] = fieldValue(result.intake, field);
  }
  return {values, states, errors: []};
}
// Antwortzustand eines Detailfelds einer Stelle (für die Hauptbeschwerde gelten die Felder des Vorgangs).
export function locationDetailState(intake, location, field) {
  if (location === mainLocation(intake?.concern?.locations)) return answerStateOf(intake, field);
  if (location?.detailStates?.[field]) return location.detailStates[field];
  const value = location?.details?.[field];
  if (value === undefined || value === null || (Array.isArray(value) && !value.length)) return 'nicht_beantwortet';
  if (field === 'concern.observations' && Array.isArray(value) && value.length === 1 && value[0] === 'keine') return 'nicht_beobachtet';
  return 'beantwortet';
}
// Kurztext der Angaben einer Stelle (für Zusammenfassung, Prüfen, Arzt und Akte).
export function locationDetailText(intake, location, field) {
  const main = location === mainLocation(intake?.concern?.locations);
  const state = locationDetailState(intake, location, field);
  if (!['beantwortet', 'verneint'].includes(state)) return ANSWER_STATE_LABELS[state];
  const value = main ? fieldValue(intake, field) : location.details[field];
  if (field === 'concern.intensity') {
    const ref = main ? intake?.concern?.intensityRef : location.details['concern.intensityRef'];
    const act = main ? intake?.concern?.intensityActivity : null;
    return `${value} von 10${ref ? ` (${(label => label.charAt(0).toLowerCase() + label.slice(1))(optionLabel('concern.intensityRef', ref))}${act ? `: ${act}` : ''})` : ' (Bezug nicht angegeben)'}`;
  }
  if (field === 'concern.activities') return value.map(a => `${optionLabel(field, a.activity)}: ${ACTIVITY_STATUSES.find(x => x.value === a.status)?.label.toLowerCase()}`).join('; ');
  if (Array.isArray(value)) return value.map(v => optionLabel(field, v)).join(', ');
  return optionLabel(field, value);
}
export function applyPatch(intake, patch, {today = null} = {}) {
  const next = structuredClone(intake);
  const errors = [];
  const changed = [];
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return {intake: next, changed, errors: [{field: null, reason: 'patch muss ein Objekt sein'}]};
  const keys = Object.keys(patch);
  if (!keys.length || keys.length > MAX_PATCH_KEYS) errors.push({field: null, reason: `patch braucht 1 bis ${MAX_PATCH_KEYS} Felder`});
  next.concern.unknown = [...(next.concern.unknown ?? [])];
  next.concern.answerStates = {...(next.concern.answerStates ?? {})};
  for (const field of keys) {
    if (!PATCH_KEYS.includes(field)) { errors.push({field, reason: 'unbekanntes Feld'}); continue; }
    const raw = patch[field];
    if (field === 'consent') {
      if (typeof raw !== 'boolean') errors.push({field, reason: 'consent muss true oder false sein'});
      else if (next.path?.consentGiven !== raw) { next.path = {...(next.path ?? {}), consentGiven: raw}; changed.push('consent'); }
      continue;
    }
    const def = PORTAL_FIELDS[field];
    // Felder der Terminvorbereitung (prep.*) nur dort, wo es eine Vorbereitung gibt.
    if (field.startsWith('prep.') && (!next.prep || typeof next.prep !== 'object')) { errors.push({field, reason: 'nur in der Terminvorbereitung'}); continue; }
    const before = JSON.stringify([fieldValue(next, field) ?? null, next.concern.unknown.includes(field), next.concern.answerStates[field] ?? null]);
    if (ANSWER_STATES.includes(raw) && !(def.options ?? []).some(o => o.value === raw)) {
      // „schwer zu beschreiben“, „wechselnd“, „trifft nicht zu“: als eigener Zustand gespeichert, nie als Antwort umgedeutet.
      if (!(def.states ?? []).includes(raw)) { errors.push({field, reason: `Zustand ${raw} ist hier nicht vorgesehen`}); continue; }
      setField(next, field, null);
      next.concern.unknown = next.concern.unknown.filter(f => f !== field);
      next.concern.answerStates[field] = raw;
    } else if (raw === UNKNOWN) {
      delete next.concern.answerStates[field];
      const empty = {text: '', phone: '', multi: null, state: {state: UNKNOWN}}[def.type] ?? (['identity.insurance', 'identity.accident'].includes(field) ? 'unklar' : null);
      setField(next, field, empty);
      if (!next.concern.unknown.includes(field)) next.concern.unknown.push(field);
    } else {
      let value;
      if (def.type === 'text') {
        if (typeof raw !== 'string' || clean(raw).length > def.max) { errors.push({field, reason: `Text mit höchstens ${def.max} Zeichen`}); continue; }
        value = clean(raw);
      } else if (def.type === 'email') {
        const mail = typeof raw === 'string' ? clean(raw).toLowerCase() : '';
        if (!isEmail(mail)) { errors.push({field, reason: `E-Mail-Adresse mit höchstens ${def.max} Zeichen`}); continue; }
        value = mail;
      } else if (def.type === 'phone') {
        if (typeof raw !== 'string' || !/^[+0-9 ()/-]{5,30}$/.test(raw.trim())) { errors.push({field, reason: 'Rufnummer aus Ziffern, Leerzeichen, + ( ) / -'}); continue; }
        value = raw.trim();
      } else if (def.type === 'date') {
        if (!validDate(raw) || raw < '1900-01-01' || (today && raw > today)) { errors.push({field, reason: 'Datum als JJJJ-MM-TT, nicht in der Zukunft'}); continue; }
        value = raw;
      } else if (def.type === 'enum') {
        if (!def.options.some(o => o.value === raw)) { errors.push({field, reason: `zulässig: ${def.options.map(o => o.value).join(', ')}, ${UNKNOWN}`}); continue; }
        value = raw;
      } else if (def.type === 'multi') {
        const list = Array.isArray(raw) ? [...new Set(raw)] : null;
        if (!list || !list.length || list.some(x => !def.options.some(o => o.value === x)) || (EXCLUSIVE_VALUES.some(x => list.includes(x)) && list.length > 1)) { errors.push({field, reason: `Liste aus ${def.options.map(o => o.value).join(', ')} („keine“/„nein“ nur allein)`}); continue; }
        if (def.maxItems && list.length > def.maxItems) { errors.push({field, reason: `höchstens ${def.maxItems} Angaben`}); continue; }
        value = list;
      } else if (def.type === 'locationRefs') {
        // Stellen-IDs der eigenen Markierungen (U2); fremde IDs entfallen bei der Ableitung.
        const list = Array.isArray(raw) ? [...new Set(raw)] : null;
        if (!list || !list.length || list.length > 10 || list.some(x => typeof x !== 'string' || !/^[a-z0-9_-]{1,20}$/.test(x))) { errors.push({field, reason: 'Liste von Stellen-IDs'}); continue; }
        value = list;
      } else if (def.type === 'locations') {
        const result = validateLocations(raw);
        if (result.errors.length) { errors.push({field, reason: result.errors.join('; ')}); continue; }
        // Angaben je weiterer Stelle (Runde 6, Bestand B01): mit denselben Regeln geprüft wie die Felder der Hauptbeschwerde.
        const detailErrors = [];
        // Review PR2-1: „Ja“ ohne Ziel bleibt „ja“ (src/bodymap.mjs macht daraus „unbekannt“); die grobe Richtung steht dann in
        // details['concern.radiationReach']. Mit Ziel bzw. bei „Nein“/„Weiß ich nicht“ entfällt sie.
        result.value.forEach((location, index) => {
          if (raw[index]?.radiation === 'ja' && !(location.radiatesTo ?? []).length) location.radiation = 'ja';
          if (location.details && 'concern.radiationReach' in location.details && !(location.radiation === 'ja' && !(location.radiatesTo ?? []).length)) {
            const {['concern.radiationReach']: _drop, ...rest} = location.details;
            location.details = rest;
          }
        });
        for (const location of result.value) if (location.details) {
          const checked = validateLocationDetails(location.details, {today});
          if (checked.errors.length) detailErrors.push(`Stelle ${location.id}: ${checked.errors.join('; ')}`);
          else { location.details = checked.values; location.detailStates = checked.states; }
        }
        if (detailErrors.length) { errors.push({field, reason: detailErrors.join(' · ')}); continue; }
        value = result.value;
      } else if (def.type === 'activities') {
        const allowed = ACTIVITIES.map(a => a.value);
        const statuses = ACTIVITY_STATUSES.map(a => a.value);
        const list = Array.isArray(raw) ? raw : null;
        const ok = list && list.length >= 1 && list.length <= ACTIVITIES.length && list.every(x => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).every(k => ['activity', 'status'].includes(k))
          && allowed.includes(x.activity) && statuses.includes(x.status)) && new Set(list.map(x => x.activity)).size === list.length;
        if (!ok) { errors.push({field, reason: `Liste [{activity, status}] mit activity aus ${allowed.join(', ')} und status aus ${statuses.join(', ')}`}); continue; }
        value = list.map(x => ({activity: x.activity, status: x.status}));
      } else if (def.type === 'state') {
        const entry = typeof raw === 'string' ? {state: raw} : raw;
        if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).some(k => !['state', 'text'].includes(k)) || !['bekannt', 'keine'].includes(entry.state)
          || (entry.text !== undefined && (typeof entry.text !== 'string' || clean(entry.text).length > def.max)) || (entry.state === 'keine' && entry.text)) {
          errors.push({field, reason: `{state: bekannt|keine, text?} oder ${UNKNOWN}`}); continue;
        }
        value = {state: entry.state, ...(entry.state === 'bekannt' && entry.text && clean(entry.text) ? {text: clean(entry.text)} : {})};
      }
      setField(next, field, value);
      next.concern.unknown = next.concern.unknown.filter(f => f !== field);
      delete next.concern.answerStates[field];
    }
    if (JSON.stringify([fieldValue(next, field) ?? null, next.concern.unknown.includes(field), next.concern.answerStates[field] ?? null]) !== before) changed.push(field);
  }
  if ((changed.includes('concern.text') || changed.includes('concern.locations')) && !keys.includes('concern.sideReviewed') && next.concern.sideReviewed) next.concern.sideReviewed = null;
  // Körperkarte: Stelle und Seite der Hauptbeschwerde werden übernommen (sofern nicht in derselben Änderung ausdrücklich gesetzt).
  if (changed.includes('concern.locations') && Array.isArray(next.concern.locations) && next.concern.locations.length) {
    const derived = regionSideOf(next.concern.locations);
    if (derived && !keys.includes('concern.region')) {
      if (next.concern.region !== derived.region) changed.push('concern.region');
      next.concern.region = derived.region;
      next.concern.unknown = next.concern.unknown.filter(f => f !== 'concern.region');
    }
    if (derived && !keys.includes('concern.side')) {
      if (derived.side) { if (next.concern.side !== derived.side) changed.push('concern.side'); next.concern.side = derived.side; next.concern.unknown = next.concern.unknown.filter(f => f !== 'concern.side'); }
    }
    next.concern.regionFrom = derived ? 'concern.locations' : null;
    if (!derived && next.concern.regionFrom !== undefined && !keys.includes('concern.region')) { next.concern.region = null; next.concern.side = null; }
  }
  // Stelle ohne Seitenbezug: eine frühere Seitenangabe entfällt. Ohne Unfallweg entfallen Datum und Ort.
  const drop = field => { setField(next, field, null); next.concern.unknown = next.concern.unknown.filter(f => f !== field); };
  // Eine aus der Körperkarte abgeleitete Seite bleibt, auch wenn die Region keine paarige Stelle ist (z. B. „ganzes rechtes Bein“).
  if (changed.includes('concern.region') && !applies(next, 'concern.side') && !(next.concern.regionFrom === 'concern.locations' && regionSideOf(next.concern.locations)?.side)) drop('concern.side');
  if (changed.includes('identity.accident') && next.identity.accident !== 'ja') { drop('identity.accidentPlace'); drop('identity.accidentEmployer'); }
  if (changed.includes('identity.accident') && !['ja', 'anderer'].includes(next.identity.accident)) drop('identity.accidentDate');
  // QA-Review Q8-5: Stellenbezüge müssen auf vorhandene Stellen zeigen (sonst 400 wie bei den übrigen Feldern, kein stilles Verwerfen).
  if (keys.includes('concern.injuryLocations') && Array.isArray(next.concern.injuryLocations)) {
    const known = new Set((next.concern.locations ?? []).map(l => l.id));
    const unknownRefs = next.concern.injuryLocations.filter(id => !known.has(id));
    if (unknownRefs.length) errors.push({field: 'concern.injuryLocations', reason: `unbekannte Stelle(n) ${unknownRefs.join(', ')}`});
  }
  // Runde 8 (O2): In der Terminvorbereitung wird identity.accident aus „Unfall je Stelle“ abgeleitet und nicht direkt gefragt.
  if (next.kind === 'voranamnese' && ['concern.injuryAny', 'identity.accidentPlace', 'concern.locations', 'concern.injuryLocations'].some(f => changed.includes(f))) deriveAccident(next, changed, drop);
  // Rufnummer nur, wenn sie gebraucht wird (Rückruf oder Eskalation) oder in derselben Änderung mitgeschickt wurde.
  if (changed.includes('identity.contact.preference') && next.identity?.contact?.preference !== 'rueckruf' && next.identity?.contact?.phone !== undefined && !keys.includes('identity.contact.phone') && !(next.flags ?? []).some(f => f.code === 'dringlich')) delete next.identity.contact.phone;
  return {intake: next, changed, errors};
}

// Orte mit Durchgangsarztverfahren (Arbeit, Arbeitsweg, Schule/Kita/Uni).
export const D_ARZT_PLACES = Object.freeze(['arbeit', 'arbeitsweg', 'schule_kita', 'ehrenamt']);
// Verletzte Stellen (U2): bei einer Stelle automatisch diese, sonst die Auswahl (nur vorhandene Stellen).
export function injuredLocationIds(intake) {
  const c = intake?.concern ?? {};
  if (c.injuryAny !== 'ja') return [];
  const list = c.locations ?? [];
  if (list.length === 1) return [list[0].id];
  return (c.injuryLocations ?? []).filter(id => list.some(l => l.id === id));
}
// Review M8-3: Unfall angegeben, aber bei mehreren Stellen die verletzte Stelle offen, „weiß ich nicht“ oder übersprungen → keine Stelle gilt als
// unverletzt (jede ist „möglicherweise verletzt“). „Nicht verletzt“ nur, wenn U2 beantwortet ist und die Stelle nicht nennt.
export function injuryLocationUnclear(intake) {
  const c = intake?.concern ?? {};
  if (c.injuryAny !== 'ja' || (c.locations ?? []).length < 2) return false;
  return !injuredLocationIds(intake).length;
}
export const possiblyInjuredLocationIds = intake => (injuryLocationUnclear(intake) ? (intake?.concern?.locations ?? []).map(l => l.id) : injuredLocationIds(intake));
// Ableitung: ja (D-Arzt-Ort), anderer (Unfall anderswo oder Ort noch offen), unklar (U1 oder U5 „weiß ich nicht“), nein.
function deriveAccident(next, changed, drop) {
  const c = next.concern;
  const id = next.identity;
  const unknown = field => (c.unknown ?? []).includes(field);
  if (c.injuryAny !== 'ja') { for (const f of ['identity.accidentPlace', 'identity.accidentDate', 'identity.accidentEmployer', 'concern.injuryLocations']) if (fieldValue(next, f) !== null && fieldValue(next, f) !== undefined || unknown(f)) drop(f); }
  else if (!D_ARZT_PLACES.includes(id.accidentPlace)) { drop('identity.accidentDate'); drop('identity.accidentEmployer'); }
  if (c.injuryAny === 'ja' && Array.isArray(c.injuryLocations)) c.injuryLocations = c.injuryLocations.filter(x => (c.locations ?? []).some(l => l.id === x));
  const accident = c.injuryAny === 'nein' ? 'nein' : unknown('concern.injuryAny') ? 'unklar' : c.injuryAny === 'ja'
    ? (D_ARZT_PLACES.includes(id.accidentPlace) ? 'ja' : unknown('identity.accidentPlace') ? 'unklar' : 'anderer') : null;
  if (id.accident !== accident) { id.accident = accident; if (!changed.includes('identity.accident')) changed.push('identity.accident'); }
  c.unknown = c.unknown.filter(f => f !== 'identity.accident');
  id.accidentFrom = 'concern.injuryAny';
}

// ---------------------------------------------------------------- Weg und Terminart

// Weg nach Versicherungsangabe; ein Unfall bei der Arbeit, auf dem Arbeitsweg oder in Schule/Kita geht immer
// gesondert (unfall). Die Dringlichkeit hängt nie vom Weg ab (flagsOf).
export function assignPath(intake, rules) {
  const insurance = intake?.identity?.insurance;
  const code = intake?.identity?.accident === 'ja' ? 'unfall' : {GKV: 'gkv', PKV: 'pkv', selbstzahler: 'selbstzahler'}[insurance] ?? 'unklar';
  const path = pathByCode(rules, code);
  const {contact, newPatientTypes, ...rest} = path;
  return {...structuredClone(rest), newPatientTypes: [...newPatientTypes], contact: [...contact], ...(path.consentText ? {consentGiven: intake?.path?.consentGiven === true} : {})};
}

// Terminartvorschlag (Regel, ungeprüft): Beschwerden → Erstvorstellung, bei Bestandspatienten Verlaufskontrolle;
// Unterlagen eines Bestandspatienten → Befundgespräch; Folgetermin → Terminart des Auftrags; Vorbereitung →
// Terminart des Termins; Frage, Veränderung, Terminänderung → kein Vorschlag (Team bzw. Arzt entscheidet).
export function suggestType(intake, rules, {followUp = null, appointment = null} = {}) {
  // Ärztliche Übergabe an das Team: die Terminart der Entscheidung gilt (kein Regelvorschlag mehr).
  if (intake?.handover?.typeId) return intake.handover.typeId;
  switch (intake?.kind) {
    // Prüfschleife 1 (RP1-11): „Termin zuerst“ mit Person des Kontos – die Terminart folgt der tatsächlichen Vorgeschichte (personHistory, vom Server gesetzt).
    case 'beschwerden':
      if (isBookingFirst(intake) && intake.patientId && intake.personHistory) return intake.personHistory.treated && intake.identity?.sameConcern !== 'nein' ? 'followup' : 'initial';
      return isReturning(intake) ? 'followup' : 'initial';
    case 'unterlagen': return isReturning(intake) ? 'findings' : 'initial';
    case 'folgetermin': return followUp?.typeId ?? 'followup';
    case 'vorbereiten': case 'voranamnese': return appointment?.type ?? null;
    default: return null;
  }
}

// Direkt buchbar im Portal: keine Eskalation, Warnzeichen-Frage nicht offen („weiß ich nicht“ sperrt), Weg mit
// directBooking, Name und Geburtsdatum, Zustimmung zum Kostenhinweis, Terminart im Weg (Neupatienten nur
// newPatientTypes; Folgetermin: Terminart des ärztlichen Auftrags). Ergebnis {ok, code, reason}.
export function bookingCheck(intake, rules, {skipIdentity = false} = {}) {
  const path = intake?.path ?? assignPath(intake, rules);
  const type = intake?.suggestedType;
  const flags = intake?.flags ?? [];
  const handedOver = intake?.review?.doctor?.decision === 'uebergabe_team';
  if (intake?.status === 'eskaliert' || (isEscalated(flags) && !handedOver)) return {ok: false, code: 'ESKALIERT', reason: 'Ihr Anliegen wird dringend vom Praxisteam geprüft. Über diese Seite wird kein Termin angeboten.'};
  // Unklarer Unfallbezug (Arbeits-/Wegeunfall?) ist wie ein unklarer Versicherungsstatus: Klärung durch das Team, keine Direktbuchung.
  if (intake?.identity?.accident === 'unklar' || isUnknown(intake, 'identity.accident')) return {ok: false, code: 'UNFALL_UNKLAR', reason: 'Ob es ein Arbeits- oder Wegeunfall war, klärt das Team mit Ihnen. Sie können einen Termin anfragen oder einen Rückruf wünschen.'};
  if (rulesOf(rules).urgentSigns?.unknownBlocksBooking && isUnknown(intake, 'concern.urgentSigns') && !handedOver) return {ok: false, code: 'DRINGLICHKEIT_UNKLAR', reason: 'Das Team sieht sich Ihr Anliegen zuerst an. Sie können einen Termin anfragen oder einen Rückruf wünschen.'};
  if (flags.some(f => f.code === 'zeitnah') && !handedOver) return {ok: false, code: 'FRISCHE_VERLETZUNG', reason: 'Nach einer frischen Verletzung vergibt das Team den Termin zeitnah und meldet sich bei Ihnen. Bitte warten Sie nicht auf einen regulären Termin; außerhalb der Sprechzeiten: 116 117.'};
  if (!path.directBooking) return {ok: false, code: 'KEIN_DIREKTWEG', reason: path.code === 'unfall' ? 'Nach einem Unfall prüft das Team Ihr Anliegen gesondert. Sie können einen Termin anfragen oder einen Rückruf wünschen.' : 'Ihr Versicherungsstatus ist noch offen. Sie können einen Termin anfragen oder einen Rückruf wünschen; das Team klärt den Rest mit Ihnen.'};
  // Keine Entwarnung durch den Patienten: Solange eine ärztliche Prüfung offen ist oder das Anliegen nach dem Absenden einmal
  // dringend war, gibt es keine Direktbuchung – auch wenn Warnzeichen später zurückgenommen wurden (QA3 H1).
  if (!handedOver && (intake?.review?.doctor?.status === 'offen' || intake?.escalatedOnce === true)) return {ok: false, code: 'ARZTPRUEFUNG', reason: 'Ihr Anliegen wird ärztlich geprüft. Über diese Seite wird kein Termin angeboten; Sie können einen Rückruf wünschen.'};
  for (const field of skipIdentity ? [] : ['identity.name', 'identity.birthDate']) {
    if (!isAnswered(intake, field) || isUnknown(intake, field)) return {ok: false, code: 'IDENTITAET', reason: 'Für eine direkte Buchung brauchen wir Ihren Namen und Ihr Geburtsdatum. Sie können stattdessen einen Termin anfragen.'};
  }
  if (path.consentText && path.consentGiven !== true) return {ok: false, code: 'ZUSTIMMUNG', reason: 'Bitte bestätigen Sie den Kostenhinweis oder wählen Sie „Erst mit der Praxis sprechen“.'};
  // Folgetermin aus einem ärztlichen Auftrag: Terminart des Auftrags ist vorgegeben (auch außerhalb bookableTypes).
  const ordered = intake.kind === 'folgetermin' && Boolean(intake.followUpId) && Boolean(intake.patientId);
  if (!ordered && (!type || !path.bookableTypes.includes(type) || (!intake.patientId && !path.newPatientTypes.includes(type)))) return {ok: false, code: 'TERMINART', reason: 'Diesen Termin vergibt das Praxisteam. Bitte fragen Sie ihn an; das Team meldet sich.'};
  return {ok: true, code: null, reason: null};
}

// ---------------------------------------------------------------- Lokale Strukturierung des Freitexts

// R10-Review DR2-2: Schmerzwörter für den Ortsabgleich bei angegebenem Unfall (gleiche Regel wie hergangOnly in src/anamnesis.mjs).
const PAIN_WORDS = /(schmerz|\bweh\b|tut\b|tun\b|zieht|sticht|brennt|kribbel|taub)/i;
const NECK_SHORT = Object.freeze({ungeschickt: 'Hände ungeschickter (z. B. Knöpfen, Schreiben)', gang_unsicher: 'Gang unsicherer'});
// R10-Review F2-3: Kind hinkt bzw. will nicht auftreten an einer Beinstelle (Beobachtung der Eltern oder Fuß-/Kniemuster).
// R10-Review F3-9: Kind schont den Arm an einer Arm-Stelle (Beobachtung der Eltern).
const CHILD_ARM = /oberarm|unterarm|ellenbogen|hand|finger|daumen|schulter|schluesselbein/;
export const childArmSpared = l => (['Schulter', 'Ellenbogen', 'Hand/Handgelenk'].includes(regionOfDetailLocation(l)) || CHILD_ARM.test(zoneById(l?.zoneId)?.key ?? ''))
  && (l?.details?.['concern.childFunction'] ?? []).includes('schont_arm');
const CHILD_LEG = /oberschenkel|unterschenkel|schienbein|wade|kniekehle|gesaess|leiste|knie|fuss|ferse|zehe|sprunggelenk|huefte/;
export const childLegLimp = l => {
  const leg = ['Hüfte', 'Knie', 'Fuß/Sprunggelenk'].includes(regionOfDetailLocation(l)) || CHILD_LEG.test(zoneById(l?.zoneId)?.key ?? '');
  const d = l?.details ?? {};
  return leg && ((d['concern.childFunction'] ?? []).some(x => ['hinkt', 'will_nicht_laufen'].includes(x)) || (d['concern.footPattern'] ?? []).some(x => ['hinken', 'nicht_auftreten'].includes(x))
    || (d['concern.kneePattern'] ?? []).includes('hinken'));
};
const SENTENCE = text => String(text ?? '').split(/(?<=[.!?])\s+|\n+/).map(x => x.trim()).filter(Boolean);
// Kennzeichnungssatz der erfundenen Beispiele („Erfundenes Beispiel.“) zählt nicht als Angabe.
const LABEL_SENTENCE = /^(erfundenes|synthetisches|fiktives)\s+beispiel\b/iu;
const regionsIn = sentence => {
  const found = [];
  const dictated = regionOfText(sentence);
  if (dictated && REGION_MAP[dictated]) found.push(REGION_MAP[dictated]);
  for (const [region, pattern] of LAY_REGIONS) if (pattern.test(sentence) && !found.includes(region)) found.push(region);
  return found;
};

// Regeln aus src/dictation.mjs: Seiten, Stellen, Zeitangaben, Verneinungen je Satz. Nur wörtliche Funde.
const SIDE_NEGATED = /(?<![A-Za-zÄÖÜäöüß])(nicht|kein\w*)\s+(?:(?:das|die|der|den|dem|im|am|an|auf|beim|zum|zur)\s+)?$/iu;
const POSITIVE_IN_NEGATED = /(?<![A-Za-zÄÖÜäöüß])(kann|könnte|kannst|geht|gelingt|schaffe|aber|jedoch|sondern|schmerz\w*|weh|knickt|zieht|brennt|sticht|blockiert|steif)(?![A-Za-zÄÖÜäöüß])/iu;
const NOUN_NEGATION = /(?<![A-Za-zÄÖÜäöüß])kein(?:e|en|em|er|es)?\s+[A-Za-zÄÖÜäöüß-]+/giu;
export function structureText(text) {
  const out = {regions: [], sides: [], timeRefs: [], negated: [], diagnostics: false};
  for (const sentence of SENTENCE(text)) {
    if (LABEL_SENTENCE.test(sentence)) continue;
    // Verneinung nur im engen Fenster (Patientenreview R5P-3): eine Seite ist nur verneint, wenn „nicht“/„kein“ direkt davor steht
    // („nicht links“); „kann mit dem linken Knie nicht mehr Treppen steigen“ bleibt eine positive Seitenangabe. Als verneint gelten
    // nur Wortgruppen „kein …“ (z. B. „keine Schwellung“) und unauffällige Angaben, nie der ganze Satz mit einer Beschwerde.
    const normal = isNormalStatement(sentence);
    for (const region of regionsIn(sentence)) if (!out.regions.includes(region)) out.regions.push(region);
    for (const {side, index} of sidesIn(sentence)) {
      const negated = normal || SIDE_NEGATED.test(sentence.slice(0, index));
      if (!out.sides.some(x => x.side === side && x.negated === negated)) out.sides.push({side, negated});
    }
    const time = timeRefOf(sentence);
    if (time && !out.timeRefs.includes(time)) out.timeRefs.push(time);
    // Ganzer Satz nur, wenn er schlicht verneint („Einen Unfall hatte ich nicht.“) und keine Beschwerde oder Einschränkung schildert.
    if (normal || (isNegated(sentence) && !POSITIVE_IN_NEGATED.test(sentence))) out.negated.push(sentence);
    else for (const match of sentence.matchAll(NOUN_NEGATION)) if (!out.negated.includes(match[0])) out.negated.push(match[0]);
    if (mentionsDiagnostics(sentence)) out.diagnostics = true;
  }
  return out;
}

// ---------------------------------------------------------------- Hinweise (flags)

// Dringlichkeit im Freitext: Wortliste der Telefonassistenz (settings.phoneRules.escalation) sowie Beschwerde
// nach einem Eingriff oder bei einem Kind (COMPLAINT_PATTERNS). Eine gewöhnliche Beschwerdeschilderung allein ist
// im Portal der Normalfall und führt nicht zur Eskalation. Keine medizinische Einordnung.
// Verneinung nur im engen Fenster um das Schlüsselwort („kein Fieber“, „Fieber habe ich nicht“); ein Satz wie „Ich kann das Bein
// nicht mehr bewegen und habe Fieber“ bleibt ein Signal (fachärztliches KI-Review M1, QA3 N3 bleibt erfüllt). Phrasen der Liste,
// die selbst „nicht“/„kein“ enthalten, sind positive Zeichen. Demo-Annahme, fachlich zu prüfen.
const NEGATION_WORD = /(?<![a-z])(nicht|kein[a-z]*)(?![a-z])/iu;
// Nach dem Schlüsselwort bis zu drei Wörter bis zur Verneinung („Fieber habe ich nicht“).
const NEGATED_AFTER_WIDE = /^\s+(?:\S+\s+){0,3}(nicht|kein\w*)(?![A-Za-zÄÖÜäöüß])/iu;
const positivePhrase = (padded, phrase) => {
  const needle = ` ${PHONE_TEXT.fold(phrase).replace(/[^a-z0-9]+/g, ' ').trim()} `;
  let from = 0;
  while (true) {
    const index = padded.indexOf(needle, from);
    if (index < 0) return false;
    if (NEGATION_WORD.test(needle)) return true;
    const before = padded.slice(0, index + 1);
    const after = padded.slice(index + needle.length - 1);
    if (!NEGATED_BEFORE.test(before) && !NEGATED_AFTER_WIDE.test(after)) return true;
    from = index + 1;
  }
};
const positiveMatch = (sentence, regex) => {
  const match = regex.exec(sentence);
  if (!match) return false;
  return !NEGATED_BEFORE.test(sentence.slice(0, match.index)) && !NEGATED_AFTER_WIDE.test(sentence.slice(match.index + match[0].length));
};
export function urgencyOf(text, phoneRules = DEMO_PHONE_RULES) {
  const whole = String(text ?? '');
  if (!whole.trim()) return null;
  const keywords = phoneRules?.escalation?.keywords ?? DEMO_PHONE_RULES.escalation.keywords;
  const {procedure, complaint, child} = COMPLAINT_PATTERNS;
  for (const sentence of SENTENCE(whole)) {
    const padded = PHONE_TEXT.words(sentence);
    const keyword = (keywords ?? []).find(k => positivePhrase(padded, k));
    if (keyword) return {keyword, text: `Wort „${keyword}“ aus der Dringlichkeitsliste genannt (fachlich zu prüfen)`};
  }
  // Beschwerde-Heuristik über den ganzen Text (Eingriff in Satz 1, Beschwerde in Satz 2), Beschwerdewort nicht verneint.
  if (SENTENCE(whole).some(sentence => positiveMatch(sentence, complaint))) {
    if (procedure.test(whole)) return {keyword: null, text: 'Beschwerden nach einem Eingriff genannt (fachlich zu prüfen)'};
    if (child.test(whole)) return {keyword: null, text: 'Beschwerden bei einem Kind genannt (fachlich zu prüfen)'};
  }
  return null;
}

// Review M8-12: Zusatzliste nur für die Terminvorbereitung (Treffer führen nur zur Rückfrage R1b, daher großzügiger). Nähe-Suche bis
// 4 Wörter Abstand; Verneinung im engen Fenster wie urgencyOf. „Stuhl“ allein bewusst nicht (Stuhl = Sitzmöbel), dafür „Stuhlgang“.
// KI-Festlegung R8, ärztliche Freigabe ausstehend.
const PREP_EXTRA_WORDS = Object.freeze(['pinkeln', 'urin', 'stuhlgang', 'pelzig', 'reithose', 'intim', 'intimbereich', 'verwirrt', 'nicht gehen', 'nicht mehr gehen', 'nicht stehen', 'nicht mehr stehen']);
const PREP_NEAR = Object.freeze([
  {label: 'Bein/Wade dick oder warm', groups: [/^(wade|waden|bein|beine|unterschenkel)$/, /^(dick|dicker|geschwollen|warm|heiss|heiß)$/]},
  {label: 'Gelenk heiß und dick', groups: [/^(gelenk|knie|huefte|hüfte|schulter|ellenbogen|sprunggelenk|knoechel|knöchel)$/, /^(heiss|heiß|warm)$/, /^(dick|geschwollen|rot)$/]}
]);
const NEAR_NEGATION = /^(nicht|kein|keine|keinen|keiner|keines|nie)$/;
function nearMatch(sentence) {
  const tokens = PHONE_TEXT.fold(sentence).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  for (const rule of PREP_NEAR) {
    const folded = rule.groups.map(g => new RegExp(PHONE_TEXT.fold(g.source), 'u'));
    const positions = folded.map(g => tokens.map((t, i) => (g.test(t) ? i : -1)).filter(i => i >= 0));
    if (positions.some(p => !p.length)) continue;
    const all = positions.flat();
    const span = Math.max(...positions.map(p => p[0])) - Math.min(...positions.map(p => p[0]));
    if (span > 4 * (positions.length - 1)) continue;
    const from = Math.max(0, Math.min(...all) - 2);
    if (tokens.slice(from, Math.max(...all) + 3).some(t => NEAR_NEGATION.test(t))) continue;
    // Wortlaut des Patienten für die Rückfrage („Sie haben „Wade … geschwollen“ geschrieben“).
    const original = String(sentence).toLocaleLowerCase('de-DE').split(/[^\p{L}0-9]+/u).filter(Boolean);
    const first = Math.min(...positions.map(p => p[0]));
    const last = Math.max(...positions.map(p => p[0]));
    return original.length === tokens.length ? `${original[first]} … ${original[last]}` : rule.label;
  }
  return null;
}
// QA-Review Q8-1: alle Freitexte der Terminvorbereitung (eigene Worte, Ziel, Einschränkung, Beruf, Mittelname, Zustandstexte, Worte je Stelle).
export function prepFreeTexts(intake) {
  const c = intake?.concern ?? {};
  const out = [['concern.text', c.text], ['concern.goal', c.goal], ['concern.limitationText', c.limitationText], ['concern.occupation', c.occupation], ['concern.bloodThinnerName', c.bloodThinnerName],
    ...['concern.medications', 'concern.allergies', 'concern.conditions'].map(f => [f, c[f.split('.')[1]]?.text]),
    ...(c.locations ?? []).flatMap(l => [['concern.locations', l.text], ['concern.intensityActivity', l.details?.['concern.intensityActivity']]])];
  return out.filter(([, text]) => typeof text === 'string' && text.trim()).map(([field, text]) => ({field, text}));
}
// Erster Treffer der Warnwortprüfung (R1b) über alle Freitexte; field nennt das Feld (für den Hinweis), nie den Wortlaut.
export function prepTextUrgencyOf(intake, phoneRules = DEMO_PHONE_RULES) {
  for (const {field, text} of prepFreeTexts(intake)) { const hit = prepUrgencyOf(text, phoneRules); if (hit) return {...hit, field}; }
  return null;
}
export function prepUrgencyOf(text, phoneRules = DEMO_PHONE_RULES) {
  const hit = urgencyOf(text, phoneRules);
  if (hit) return hit;
  for (const sentence of SENTENCE(text)) {
    const padded = PHONE_TEXT.words(sentence);
    const keyword = PREP_EXTRA_WORDS.find(k => positivePhrase(padded, k)) ?? nearMatch(sentence);
    if (keyword) return {keyword, text: `Wort „${keyword}“ aus der Zusatzliste der Terminvorbereitung genannt (fachlich zu prüfen)`};
  }
  return null;
}
// Review M8-8: Fieber im eigenen Text nur, wenn nicht verneint („kein Fieber“, „Fieber habe ich nicht“) – dieselbe Logik wie urgencyOf.
const FEVER_WORD = /(?<![\d,.])(3[89]|4[0-2])([,.]\d)?\s*(°|grad)|fieber|schüttelfrost|schuettelfrost/iu;
export const feverInText = text => SENTENCE(text).some(sentence => positiveMatch(sentence, FEVER_WORD));

const norm = value => String(value ?? '').toLocaleLowerCase('de-DE').replace(/\s+/g, ' ').trim();
export const identityKey = identity => (identity?.name && identity?.birthDate ? `${norm(identity.name)}|${identity.birthDate}` : null);

// ctx: {phoneRules, patient (Stammdaten bei Demo-Anmeldung), duplicates: [intakeIds]}.
const SINCE_RANK = Object.freeze({heute_gestern: 0, tage: 1, wochen: 2, monate: 3, laenger: 4});
// „seit 3 Tagen“, „seit gestern“, „seit zwei Wochen“, „seit Monaten“, „seit Jahren“ → Dauerstufe der Auswahlliste.
export function sinceFromText(text) {
  const match = /(?<![a-zäöüß])seit\s+(heute|gestern|vorgestern|(?:\d+|einem|einer|zwei|drei|vier|fünf|sechs|sieben|acht|neun|zehn|einigen|ein paar|mehreren|vielen)?\s*(tag|tagen|woche|wochen|monat|monaten|jahr|jahren))(?![a-zäöüß])/iu.exec(String(text ?? ''));
  if (!match) return null;
  const word = match[1].toLowerCase();
  const unit = (match[2] ?? word).toLowerCase();
  const bucket = /heute|gestern/.test(word) ? 'heute_gestern' : unit.startsWith('tag') ? 'tage' : unit.startsWith('woche') ? 'wochen' : unit.startsWith('monat') ? (/^(\d+)/.test(word) && Number(word.match(/^\d+/)[0]) >= 12 ? 'laenger' : 'monate') : 'laenger';
  return {bucket, phrase: match[0]};
}
// Review M8-1: Auslöser der Rückfrage R1d je Stelle (Kribbeln/Taubheit an beiden Beinen oder am Po, an beiden Armen; frische Kraftminderung an
// Rücken oder Nacken). Ergebnis [{locationId, text}]. KI-Festlegung R8 (konservative Mechanik), ärztliche Freigabe ausstehend.
const SPINE = ['Rücken', 'Nacken'];
const isSpine = l => SPINE.includes(regionOfDetailLocation(l)) || regionsOfZone(zoneById(l?.zoneId)).some(r => SPINE.includes(r));
export function neuroRecheckTriggers(intake) {
  const out = [];
  for (const l of intake?.concern?.locations ?? []) {
    const where = (l.details?.['concern.tinglingWhere'] ?? []);
    const obs = l.details?.['concern.observations'] ?? [];
    const parts = [];
    if (where.includes('beide_beine')) parts.push('Kribbeln/Taubheit an beiden Beinen');
    if (where.includes('gesaess')) parts.push('Kribbeln/Taubheit am Po');
    if (where.includes('beide_arme')) parts.push('Kribbeln/Taubheit an beiden Armen');
    if (obs.includes('kraft_weniger') && isSpine(l) && ['heute_gestern', 'tage'].includes(l.details?.['concern.since'])) parts.push(`Kraftminderung, Beschwerden ${optionLabel('concern.since', l.details['concern.since']).replace(/^\p{Lu}/u, ch => ch.toLowerCase())}`);
    const places = [where.includes('beide_beine') ? 'an beiden Beinen' : null, where.includes('gesaess') ? 'am Po' : null, where.includes('beide_arme') ? 'an beiden Armen' : null].filter(Boolean);
    const weak = parts.some(x => x.startsWith('Kraftminderung'));
    if (parts.length) out.push({locationId: l.id, text: `${parts.join(', ')} (${locationLabel(l) ?? 'Stelle'})`, places, weak});
  }
  return out;
}
// Anlass der Rückfrage R1d in Alltagssprache (Patientenseite).
export function neuroRecheckReason(intake) {
  const t = neuroRecheckTriggers(intake);
  const places = [...new Set(t.flatMap(x => x.places))];
  const parts = [places.length ? `Kribbeln oder Taubheit ${places.join(' und ')}` : null, t.some(x => x.weak) ? 'eine neue Schwäche' : null].filter(Boolean);
  return parts.join(' sowie ') || 'Kribbeln, Taubheit oder Schwäche';
}
export function flagsOf(intake, rules, {phoneRules = DEMO_PHONE_RULES, patient = null, duplicates = []} = {}) {
  const flags = [];
  const add = (code, text, source) => flags.push({code, text, source});
  const concern = intake?.concern ?? {};
  const prep = intake?.kind === 'voranamnese';
  // Rückfragen R1b (Warnwort im Text), R1c (Bein dicker/warm) und R1d (Blase/Darm, Lähmung): ein gewähltes Zeichen gilt mit seiner Stufe.
  const RECHECKS = ['prep.textWarningRecheck', 'prep.legRecheck', 'prep.neuroRecheck'];
  const recheckOf = field => (prep ? [].concat(fieldValue(intake, field) ?? []).filter(x => x !== 'keine') : []);
  const recheck = RECHECKS.flatMap(recheckOf);
  const signs = [...new Set([...(concern.urgentSigns ?? []).filter(x => x !== 'keine'), ...recheck])];
  // Runde 8 (O3/O4): Stufe am Flag (sofort | heute); die Erfassung endet in beiden Stufen.
  const level = urgentLevelOf(signs, rules);
  const LEVEL_TEXT = {sofort: 'Stufe 1 – sofort (112/Notaufnahme)', heute: 'Stufe 2 – heute ärztlich ansehen'};
  if (signs.length) flags.push({code: 'dringlich', level: level.level, afterHours: level.afterHours, text: `Warnzeichen angegeben, ${LEVEL_TEXT[level.level]}: ${signs.map(x => urgentSignInfo(x, rules).label).join('; ')} (KI-Festlegung R8, ärztliche Freigabe ausstehend)`, source: recheck.length && !(concern.urgentSigns ?? []).some(x => x !== 'keine') ? RECHECKS.find(f => recheckOf(f).length) : 'concern.urgentSigns'});
  // Review M8-12: in der Terminvorbereitung mit Zusatzliste (nur Rückfrage, keine Eskalation).
  // QA-Review Q8-1: in der Terminvorbereitung über alle Freitextfelder (Feldname im Hinweis).
  const urgent = prep ? prepTextUrgencyOf(intake, phoneRules) : urgencyOf(concern.text, phoneRules);
  const inField = urgent?.field && urgent.field !== 'concern.text' ? ` im Feld „${PORTAL_FIELDS[urgent.field]?.short ?? urgent.field}“` : ' im Text';
  // R1b (nur Terminvorbereitung): Ein Warnwort im Freitext eskaliert nicht sofort; die Prüfseite fragt nach. „Nein“ → ärztliche Sichtung.
  if (urgent && prep) {
    if (!urgent.keyword) add('arztpruefung', `${urgent.text.replace(' (fachlich zu prüfen)', '')}${urgent.field !== 'concern.text' ? inField : ''}: ärztlich sichten; Arzt entscheidet über den Termin`, urgent.field);
    else if ((intake?.prep?.textWarningRecheck ?? []).length === 1 && intake.prep.textWarningRecheck[0] === 'keine') add('arztpruefung', `Warnwort${inField} („${urgent.keyword}“), Rückfrage verneint: ärztlich sichten`, urgent.field);
    // Review M8-2: „weiß ich nicht“ bei R1b ergibt mehr Information als „Nein“, nicht weniger.
    else if (isUnknown(intake, 'prep.textWarningRecheck')) flags.push({code: 'unklar', text: `Warnwort${inField} („${urgent.keyword}“), Rückfrage mit „weiß ich nicht“ beantwortet: bei Sichtung zuerst die Warnzeichen nachfragen (kein Rückruf zugesagt)`, source: 'prep.textWarningRecheck', rule: 'PR11'});
  } else if (urgent) add('dringlich', urgent.text, 'concern.text');
  if (isUnknown(intake, 'concern.urgentSigns')) flags.push({code: 'unklar', text: 'Warnzeichenfrage mit „weiß ich nicht“ beantwortet – bei Sichtung zuerst die Warnzeichen nachfragen (kein Rückruf zugesagt)', source: 'concern.urgentSigns', rule: 'PR11'});
  // Review M8-1: Kribbeln/Taubheit beidseits oder am Po, an beiden Armen oder frische Kraftminderung am Rücken ohne angekreuztes Warnzeichen →
  // heute ärztlich sichten (Teamaufgabe mit Frist); die Antwort auf die Rückfrage R1d steht im Hinweis. Kein Rückruf zugesagt.
  if (prep && !signs.length) {
    const neuro = neuroRecheckTriggers(intake);
    if (neuro.length) {
      const state = answerStateOf(intake, 'prep.neuroRecheck');
      const answer = {verneint: 'verneint', unbekannt: 'weiß ich nicht', nicht_beantwortet: 'nicht beantwortet'}[state] ?? ANSWER_STATE_LABELS[state] ?? state;
      // R10-Review F2-8/DR2-5 (Schleife 2): Rückfrage nach Ort getrennt – Beine/Po: Blase/Darm und Reithose; beide Arme: Gang, Feinmotorik, Blase (ohne Reithose).
      const places = new Set(neuro.flatMap(x => x.places));
      const lower = places.has('an beiden Beinen') || places.has('am Po') || neuro.some(x => x.weak && !ARM_REGIONS.includes(regionOfDetailLocation((concern.locations ?? []).find(l => l.id === x.locationId))));
      const arms = places.has('an beiden Armen');
      const ask = [lower ? 'Blase/Darm und Gefühl im Gesäß- und Intimbereich aktiv nachfragen' : null, arms ? 'Gang, Feinmotorik und Blasenfunktion nachfragen' : null].filter(Boolean).join('; ') || 'Blase/Darm und Kraft nachfragen';
      flags.push({code: 'arztpruefung', text: `${neuro.map(x => x.text).join('; ')}; Rückfrage Blase/Darm bzw. Lähmung: ${answer}: heute ärztlich sichten; ${ask} (kein Rückruf zugesagt; KI-Festlegung R8)`, source: 'prep.neuroRecheck', rule: 'PR12'});
    }
  }
  // Review M8-3: Unfall angegeben, Stelle oder Zeitpunkt unklar → nie „kein Unfall“, sondern Klärung bei Sichtung (heute).
  if (prep && concern.injuryAny === 'ja') {
    if (injuryLocationUnclear(intake)) flags.push({code: 'unklar', text: 'Unfall angegeben, verletzte Stelle unklar (Zuordnung offen bzw. „weiß ich nicht“): alle Stellen gelten als möglicherweise verletzt – bei Sichtung zuerst klären, welche Stelle und ob frisch (kein Rückruf zugesagt)', source: 'concern.injuryLocations', rule: 'PR6'});
    const skipped = new Set(intake?.prep?.skipped ?? []);
    const whenOpen = (concern.locations ?? []).filter(l => injuredLocationIds(intake).includes(l.id) && (l.detailStates?.['concern.injuryWhen'] === UNKNOWN || skipped.has(`L:${l.id}:concern.injuryWhen`)));
    if (whenOpen.length) flags.push({code: 'unklar', text: `Unfall (${whenOpen.map(l => locationLabel(l)).join('; ')}): Zeitpunkt unklar („weiß ich nicht“ bzw. übersprungen) – bei Sichtung klären, ob die Verletzung frisch ist (kein Rückruf zugesagt)`, source: 'concern.injuryWhen', rule: 'PR6'});
  }
  if (prep) {
    // O2: frische Verletzung je Stelle (heute/gestern oder letzte 7 Tage) ohne Warnzeichen.
    const fresh = (concern.locations ?? []).filter(l => injuredLocationIds(intake).includes(l.id) && ['heute_gestern', 'tage'].includes(l.details?.['concern.injuryWhen']));
    if (fresh.length && !signs.length) flags.push({code: 'zeitnah', text: `Frische Verletzung (${fresh.map(l => `${locationLabel(l)}: ${optionLabel('concern.injuryWhen', l.details['concern.injuryWhen'])}`).join('; ')}): bei Sichtung zuerst klären; Arzt entscheidet über den Termin, keine Direktbuchung (KI-Festlegung R8)`, source: 'concern.injuryWhen', rule: 'PR6'});
  } else if (isRecentInjury(intake) && !signs.length) add('zeitnah', 'Frische Verletzung (anderer Unfall, Beschwerden seit höchstens einigen Tagen): zeitnah einbestellen, keine Direktbuchung (fachlich zu prüfen)', 'identity.accident');
  // Dick und gerötet/warm, ohne Verletzung, oder Fieber im eigenen Text (KI-Review fachärztlich MO1): heute ärztlich ansehen, keine Direktbuchung.
  // Demo-Annahme, fachlich zu prüfen; keine Diagnose.
  // Review M8-8: Fieber im Text nur unverneint; der Hinweis nennt nur tatsächlich gewählte Beobachtungen.
  const fever = feverInText(concern.text);
  // Runde 7 (Facharzt-Review F3): auch Angaben weiterer Stellen (location.details) prüfen und die Stelle nennen.
  const mirrored = (concern.locations ?? []).find(l => l.id === concern.mirroredFrom) ?? null;
  const obsSets = [{obs: concern.observations ?? [], where: mirrored ? locationLabel(mirrored) : null, location: mirrored}, ...(concern.locations ?? []).filter(l => l.id !== concern.mirroredFrom).map(l => ({obs: l.details?.['concern.observations'] ?? [], where: locationLabel(l), location: l}))];
  for (const {obs, where, location} of obsSets) {
    const swollen = obs.includes('schwellung');
    const warm = obs.includes('rot_warm');
    // Review M8-9: an Gelenken schon „gerötet/warm“ allein; M8-10: an Beinstellen ohne Gelenk schon „dicker“ oder „warm“ (Thrombose mitbedenken).
    const joint = location ? isJointLocation(location) : JOINT_REGIONS.includes(concern.region);
    const leg = location ? isLegSoftZone(location) : false;
    if ((swollen && warm) || (fever && (swollen || warm)) || (warm && joint) || (leg && (swollen || warm))) {
      const parts = [swollen ? 'dick' : null, warm ? 'gerötet/warm' : null].filter(Boolean).join(' und ');
      flags.push({code: 'arztpruefung', text: `${where ? `Stelle „${where}“` : 'Stelle'} laut Patient ${parts}${fever ? '; Fieber im eigenen Text genannt' : ''}${leg ? ' (Beinstelle ohne Gelenk: Thrombose mitbedenken)' : ''}: ärztlich sichten; Arzt entscheidet über den Termin`, source: 'concern.observations', rule: 'PR3', ...(location?.id ? {locationId: location.id} : {})});
    }
  }
  // R10-Review F2-4/F2-11 (Schleife 2, Entwurf): Kind „dick, gerötet oder warm“ (Beobachtung der Eltern) und akuter Großzeh wie ein heißes Gelenk.
  if (prep) for (const l of concern.locations ?? []) {
    const child = (l.details?.['concern.childFunction'] ?? []).includes('dick_rot_warm');
    const toe = (l.details?.['concern.footPattern'] ?? []).includes('grosszehe_akut');
    // R10-Review F3-4 (Schleife 3): nach (möglichem) Unfall an der Stelle zuerst Fraktur bzw. Fugenverletzung klären.
    const injuredHere = possiblyInjuredLocationIds(intake).includes(l.id);
    if (child) flags.push({code: 'arztpruefung', text: `Stelle „${locationLabel(l) ?? 'Stelle'}“ laut Eltern dick, gerötet oder warm (Kind${injuredHere ? ', nach Unfall' : ''}): ärztlich sichten, heute; ${injuredHere ? 'Fraktur bzw. Fugenverletzung klären' : 'Infektion zuerst ausschließen'}; Arzt entscheidet über den Termin (KI-Festlegung R10)`, source: 'concern.observations', rule: 'PR3', locationId: l.id});
    if (toe) flags.push({code: 'arztpruefung', text: `Großzeh laut Patient plötzlich rot, heiß und dick (${locationLabel(l) ?? 'Fuß'}): ärztlich sichten, heute; Arzt entscheidet über den Termin (KI-Festlegung R10)`, source: 'concern.observations', rule: 'PR3', locationId: l.id});
    if (toe && (l.details?.['concern.observations'] ?? []).length === 1 && l.details['concern.observations'][0] === 'keine') add('widerspruch', `Beobachtungen „nichts davon bemerkt“, im Fußmuster aber „Großzeh plötzlich rot, heiß und dick“ (${locationLabel(l) ?? 'Fuß'}; Arzt klärt, keine Umdeutung)`, 'concern.footPattern');
  }
  // R10-Review F2-3 (PR15, Entwurf): Kind belastet das Bein nicht bzw. hinkt ohne Unfall, Beschwerden seit heute/gestern oder Tagen → heute ärztlich sichten.
  if (prep && !signs.length) {
    const age = intake?.prep?.audience?.age;
    // R10-Review F3-8 (Schleife 3): ab 1 Jahr (Laufalter); F3-10: „ohne angegebenen Unfall“ bzw. „Unfall unklar“; F3-9: PR16 Arm geschont.
    const noAccident = isUnknown(intake, 'concern.injuryAny') ? 'Unfall unklar' : 'ohne angegebenen Unfall';
    if (Number.isInteger(age) && age >= 1 && age <= 15) for (const l of concern.locations ?? []) {
      if (possiblyInjuredLocationIds(intake).includes(l.id) || !['heute_gestern', 'tage'].includes(l.details?.['concern.since'])) continue;
      const since = optionLabel('concern.since', l.details['concern.since']).replace(/^\p{Lu}/u, ch => ch.toLowerCase());
      if (childLegLimp(l)) flags.push({code: 'arztpruefung', text: `Kind belastet das Bein nicht bzw. hinkt (${noAccident}; ${locationLabel(l) ?? 'Stelle'}, ${since}): heute ärztlich sichten; Arzt entscheidet über den Termin (kein Rückruf zugesagt; KI-Festlegung R10)`, source: 'concern.childFunction', rule: 'PR15', locationId: l.id});
      else if (childArmSpared(l)) flags.push({code: 'arztpruefung', text: `Kind schont den Arm (${noAccident}; ${locationLabel(l) ?? 'Stelle'}, ${since}): heute ärztlich sichten; nach Zug am Arm fragen; Arzt entscheidet über den Termin (kein Rückruf zugesagt; KI-Festlegung R10)`, source: 'concern.childFunction', rule: 'PR16', locationId: l.id});
    }
  }
  // Runde 10 (PR13, Entwurf): Hände ungeschickter bzw. Gang unsicherer bei Nackenbeschwerden → heute ärztlich sichten (Teamaufgabe mit Frist).
  if (prep && !signs.length) for (const l of concern.locations ?? []) {
    const neck = (l.details?.['concern.neckPattern'] ?? []).filter(x => x !== 'keine');
    // R10-Review DR2-5: Kurzform ohne Ich-Form und ohne doppelte Stelle („Nacken (Nacken)“).
    if (neck.length) flags.push({code: 'arztpruefung', text: `${neck.map(x => NECK_SHORT[x] ?? optionLabel('concern.neckPattern', x)).join(', ')} laut Patient (${locationLabel(l) ?? 'Nacken'}): heute ärztlich sichten; Arzt entscheidet über den Termin (kein Rückruf zugesagt; KI-Festlegung R10)`, source: 'concern.neckPattern', rule: 'PR13', locationId: l.id});
  }
  const backSigns = (concern.backSigns ?? []).filter(x => x !== 'keine');
  if (backSigns.length) flags.push({code: 'arztpruefung', text: `${backSigns.some(x => CHILD_BACK_SIGNS.includes(x)) ? 'Zusatzangaben Kind (allgemein)' : 'Zusatzangaben Rücken/Nacken'}: ${backSigns.map(x => optionLabel('concern.backSigns', x)).join('; ')}: ärztlich sichten; Arzt entscheidet über den Termin`, source: 'concern.backSigns', rule: 'PR7'});
  const structured = structureText(concern.text);
  const textSides = new Set(structured.sides.filter(x => !x.negated).map(x => x.side));
  // Unfall im eigenen Text, aber „kein Unfall“ gewählt (fachärztliches KI-Review MD5-10): nur Hinweis, keine Umdeutung.
  if (intake?.identity?.accident === 'nein' && SENTENCE(concern.text).some(x => ACCIDENT_WORDS.test(x) && !(isNegated(x) && !POSITIVE_IN_NEGATED.test(x)))) add('widerspruch', 'Im eigenen Text wird ein Sturz oder Unfall genannt, gewählt ist „kein Unfall“ (Team bzw. Arzt klärt)', 'identity.accident');
  const locationSides = sidesOfLocations(concern.locations);
  if (locationSides.length && textSides.size) {
    // Abgleich mit allen markierten Stellen (inklusive Ausstrahlung): Text nennt eine Seite, die nirgends markiert ist.
    const other = [...textSides].filter(x => x !== 'beidseits' && !locationSides.includes(x));
    if (other.length) add('widerspruch', `Seite im Text (${[...textSides].join(', ')}) passt nicht zu den markierten Stellen (${locationSides.join(', ')})${concern.sideReviewed === 'markierung' ? '; Patient hat die markierte Seite auf Rückfrage bestätigt' : ''}`, 'concern.locations');
  } else if (concern.side && textSides.size) {
    const expected = concern.side === 'beidseits' ? new Set(['rechts', 'links', 'beidseits']) : new Set([concern.side]);
    const mismatch = [...textSides].some(x => !expected.has(x)) || (concern.side === 'beidseits' && textSides.size === 1 && !textSides.has('beidseits'));
    if (mismatch) add('widerspruch', `Seite im Text (${[...textSides].join(', ')}) weicht von der Auswahl (${concern.side}) ab`, 'concern.side');
  }
  // Dauer im eigenen Text gegen die gewählte Dauer (B15): nur Hinweis bei deutlichem Abstand, keine Umdeutung.
  const textSince = sinceFromText(concern.text);
  if (textSince && concern.since && SINCE_RANK[concern.since] !== undefined && Math.abs(SINCE_RANK[textSince.bucket] - SINCE_RANK[concern.since]) >= 2) {
    add('widerspruch', `Dauer im Text („${textSince.phrase}“) passt nicht zur Auswahl „${optionLabel('concern.since', concern.since)}“ (Team bzw. Arzt klärt)`, 'concern.since');
  }
  for (const location of concern.locations ?? []) {
    if (location.sideConflict) add('widerspruch', `Seite der Markierung passt nicht zur gewählten Stelle „${zoneById(location.zoneId)?.label}“ – bitte Seite neu bestätigen`, 'concern.locations');
    if (location.mismatch) add('widerspruch', `Zeichnung liegt eher bei „${zoneById(location.derivedZoneId)?.label}“, gewählt ist „${zoneById(location.zoneId)?.label}“ (Patient bestätigt bzw. Team prüft)`, 'concern.locations');
  }
  const markedRegions = new Set([concern.region, ...(concern.locations ?? []).map(l => zoneById(l.zoneId)?.region)].filter(Boolean));
  // R10-Review DR2-2 (wie DR10-5 in der Voranamnese): Bei angegebenem Unfall beschreibt eine andere Körperstelle im Text oft den Hergang
  // („mit dem Fuß hängen geblieben“). Dann zählen nur Sätze, die an dieser Stelle auch Schmerzen nennen.
  const accidentGiven = concern.injuryAny === 'ja' || ['ja', 'anderer'].includes(intake?.identity?.accident);
  const textRegions = accidentGiven ? [...new Set(SENTENCE(concern.text).filter(x => PAIN_WORDS.test(x)).flatMap(x => structureText(x).regions))] : structured.regions;
  if (concern.region && concern.region !== 'andere Stelle' && textRegions.length && !textRegions.some(r => markedRegions.has(r))) {
    add('widerspruch', `Körperstelle im Text (${textRegions.join(', ')}) weicht von der Auswahl (${concern.region}) ab`, 'concern.region');
  }
  if (patient) {
    if (intake.identity?.name && norm(intake.identity.name) !== norm(patient.name)) add('widerspruch', 'Name laut Patient weicht von der Akte ab (Team prüft)', 'identity.name');
    if (intake.identity?.birthDate && patient.birthDate && intake.identity.birthDate !== patient.birthDate) add('widerspruch', 'Geburtsdatum laut Patient weicht von der Akte ab (Team prüft)', 'identity.birthDate');
    if (intake.identity?.insurance && patient.insurance && intake.identity.insurance !== patient.insurance && intake.identity.insurance !== 'unklar') add('widerspruch', `Versicherung laut Patient geändert (Akte: ${patient.insurance}, Patient: ${intake.identity.insurance})`, 'identity.insurance');
  }
  if (intake?.identity?.accident === 'ja') add('unfall', 'Unfall bei der Arbeit, auf dem Arbeitsweg oder in Schule/Kita angegeben: gesondert zu prüfen', 'identity.accident');
  if (intake?.identity?.insurance === 'unklar') add('unklar', 'Versicherungsstatus unklar: Klärung durch das Team', 'identity.insurance');
  if (intake?.identity?.accident === 'unklar') add('unklar', prep && concern.injuryAny === 'ja' ? 'Unfallort unklar (Arbeits-, Wege- oder Schulunfall?): Team klärt' : 'Unklar, ob ein Unfall vorliegt', 'identity.accident');
  if (intake?.kind === 'veraendert') add('nach_behandlung', 'Beschwerden haben sich nach der Behandlung verändert: ärztliche Prüfung', 'kind');
  if (duplicates.length) add('doppelt', 'Weiterer Vorgang mit gleichem Namen und Geburtsdatum binnen 24 Stunden (keine automatische Zusammenführung)', 'identity.name');
  return flags;
}
// Eskalation nur bei Warnzeichen bzw. Dringlichkeitswörtern (UX-Runde 4 c.7). Ein Unfall ist ein gesondert zu
// prüfender Weg (keine Angebote, ärztliche Prüfung), aber keine Dringlichkeit (Abweichung vom Vertrag, siehe Bericht).
const ACCIDENT_WORDS = /(?<![a-zäöüß])(sturz|gestürzt|gestuerzt|unfall|umgeknickt|verdreht|ausgerutscht|hingefallen|gefallen)(?![a-zäöüß])/iu;
export const isEscalated = flags => (flags ?? []).some(f => f.code === 'dringlich');
export const isUrgent = isEscalated;
// Ärztliche Prüfpflicht: Warnzeichen, Unfall, Veränderung nach der Behandlung, inhaltlicher Widerspruch (nicht Stammdaten).
export const needsDoctor = flags => (flags ?? []).some(f => ['dringlich', 'unfall', 'nach_behandlung', 'arztpruefung'].includes(f.code) || (f.code === 'widerspruch' && String(f.source).startsWith('concern.') && f.source !== 'concern.since'));
// (Abweichende Dauer zwischen Text und Auswahl ist ein Klärungshinweis für Team und Arzt, keine Pflicht zur ärztlichen Vorprüfung.)
// Teamaufgabe „heute anrufen“: Warnzeichen „weiß ich nicht“ (A4) oder frische Verletzung (A1). Demo-Annahme, fachlich zu prüfen.
// Runde 8 (Review M8-1/2/3/10): auch neurologische Angaben (R1d), Bein dicker/warm (R1c), „weiß ich nicht“ bei R1b und unklare Unfallzuordnung.
const TODAY_SOURCES = Object.freeze({arztpruefung: ['concern.observations', 'prep.neuroRecheck', 'prep.legRecheck', 'concern.neckPattern', 'concern.childFunction'], unklar: ['concern.urgentSigns', 'prep.textWarningRecheck', 'concern.injuryLocations', 'concern.injuryWhen']});
export const isTodayFlag = f => f?.code === 'zeitnah' || (TODAY_SOURCES[f?.code] ?? []).includes(f?.source);
export const needsCallToday = (intake, flags) => (flags ?? []).some(isTodayFlag);
// Projektion für die Patientenseite: ohne Hinweise auf andere Vorgänge.
export const patientFlags = flags => (flags ?? []).filter(f => !PRACTICE_ONLY_FLAGS.includes(f.code));

// ---------------------------------------------------------------- Fehlendes

const EXAM_DOCS = {roentgen: 'Röntgen', mrt: 'MRT', ct: 'CT', ultraschall: 'Ultraschall'};
// Offene Angaben: Pflichtfelder (blocking), Folgefragen (deferred: nicht mehr gefragt → Aufgabe), „weiß ich
// nicht“ (klären), Zustimmung zum Kostenhinweis, Unterlagen zu genannten Untersuchungen, Rückfragen des Teams.
export function missingOf(intake, rules, {uploads = 0} = {}) {
  const out = [];
  const asked = intake?.questions?.askedFields ?? [];
  const {core, follow} = fieldsOf(intake, {escalated: isEscalated(intake?.flags)});
  for (const field of core) if (!isAnswered(intake, field)) out.push({field, label: PORTAL_FIELDS[field].short, kind: 'angabe', blocking: true});
  // Mehrere Stellen ohne gewählte Hauptbeschwerde: der Patient wählt (keine automatische Umdeutung).
  if (needsMainChoice(intake?.concern?.locations) && !isEscalated(intake?.flags)) out.push({field: 'concern.locations', label: 'Hauptbeschwerde auswählen', kind: 'angabe', blocking: true});
  // atVisit: wird ohnehin beim Termin erhoben (Anamnese) und erzeugt keine Teamaufgabe und keine Rückfrage (MFA-KI-Review O6).
  for (const field of follow) if (!isAnswered(intake, field)) out.push({field, label: PORTAL_FIELDS[field].short, kind: 'angabe', blocking: false, deferred: !asked.includes(field), ...((AT_VISIT_FIELDS.includes(field) || intake?.kind === 'voranamnese') ? {atVisit: true} : {})});
  for (const field of intake?.concern?.unknown ?? []) if (PORTAL_FIELDS[field] && field !== 'concern.urgentSigns') out.push({field, label: `${PORTAL_FIELDS[field].short} (weiß ich nicht)`, kind: 'klaeren', blocking: false, ...((AT_VISIT_FIELDS.includes(field) || intake?.kind === 'voranamnese') ? {atVisit: true} : {})});
  const path = intake?.path ?? assignPath(intake, rules);
  if (path.consentText && path.consentGiven !== true && !isEscalated(intake?.flags) && !['frage', 'termin_aendern', 'veraendert'].includes(intake?.kind)) out.push({field: 'consent', label: 'Bestätigung des Kostenhinweises', kind: 'zustimmung', blocking: false});
  if (!uploads) {
    const exams = (intake?.concern?.priorExams ?? []).filter(x => EXAM_DOCS[x]);
    for (const exam of exams) out.push({field: 'uploads', label: `Bericht vom ${EXAM_DOCS[exam]}, falls vorhanden`, kind: 'unterlage', blocking: false});
    if (!exams.length && structureText(intake?.concern?.text).diagnostics) out.push({field: 'uploads', label: 'Berichte über bereits erfolgte Untersuchungen, falls vorhanden', kind: 'unterlage', blocking: false});
  }
  for (const label of intake?.review?.question?.open ? intake.review.question.items : []) out.push({field: 'team', label, kind: 'rueckfrage', blocking: false});
  return out;
}
export const blockingOf = missing => (missing ?? []).filter(m => m.blocking);

// Eine Liste für „Was fehlt“ (Akte): Einträge aus patient.missingInfo, die ein Portal-Vorgang beantwortet hat.
// Konservative Zuordnung über Stichwörter; Ergebnis {field, at, intakeId} oder null. Nur „Patientenangabe“.
const MISSING_FIELDS = [[/medikament/i, 'concern.medications'], [/allergi/i, 'concern.allergies'], [/vorerkrank|erkrankung/i, 'concern.conditions'], [/(?<![a-zäöüß])seite(?![a-zäöüß])/i, 'concern.side'], [/versicherung/i, 'identity.insurance']];
export function answeredBy(missingText, intakes) {
  const field = MISSING_FIELDS.find(([pattern]) => pattern.test(String(missingText)))?.[1];
  if (!field) return null;
  const intake = [...(intakes ?? [])].filter(i => i.status !== 'entwurf' && i.status !== 'abgebrochen').reverse()
    .find(i => isAnswered(i, field) && !isUnknown(i, field) && !(PORTAL_FIELDS[field].type === 'state' && fieldValue(i, field)?.state === UNKNOWN));
  return intake ? {field, intakeId: intake.id, at: intake.submittedAt ?? intake.updatedAt} : null;
}

// ---------------------------------------------------------------- Zusammenfassung (lokal)

const STATE_WORDS = {bekannt: 'ja', keine: 'nein', [UNKNOWN]: 'weiß ich nicht'};
const listLabel = (field, values) => (values ?? []).map(v => optionLabel(field, v)).join(', ');

// Lokale Zusammenfassung für die Vorbereitung im Eingang. Jede Zeile: {section, text, sourceField}.
// Abschnitte: anlass, angaben, dokumente, fehlend, widersprueche, naechster_schritt, zustaendigkeit.
// Alles sind Patientenangaben (ungeprüft); nichts wird zu Diagnose oder Befund.
export function summarize(intake, rules, {at = null, typeLabel = null, uploads = 0} = {}) {
  const items = [];
  const add = (section, text, sourceField) => items.push({section, text, sourceField});
  const unknown = field => isUnknown(intake, field) || Boolean(answerStateRaw(intake, field));
  const say = (field, value) => (answerStateRaw(intake, field) ? ANSWER_STATE_LABELS[answerStateRaw(intake, field)] : isUnknown(intake, field) ? 'weiß ich nicht' : value);
  const c = intake?.concern ?? {};
  const id = intake?.identity ?? {};
  const line = (section, field, value) => { if ((value !== null && value !== undefined && value !== '') || unknown(field)) add(section, `${PORTAL_FIELDS[field].short}: ${say(field, value)}`, field); };
  add('anlass', `Anliegen: ${kindLabel(intake?.kind, rules)}`, 'kind');
  line('anlass', 'concern.topic', c.topic ? optionLabel('concern.topic', c.topic) : null);
  line('anlass', 'concern.region', c.region ? optionLabel('concern.region', c.region) : null);
  line('anlass', 'concern.side', c.side ? optionLabel('concern.side', c.side) : null);
  for (const text of locationLines(intake)) add('anlass', text, 'concern.locations');
  if (!c.locations?.length && answerStateRaw(intake, 'concern.locations')) add('anlass', `Beschwerdestellen: ${ANSWER_STATE_LABELS[answerStateRaw(intake, 'concern.locations')]}`, 'concern.locations');
  if (intake?.suggestedType && isEscalated(intake?.flags)) add('anlass', 'Terminart und Zeitfenster laut ärztlicher Entscheidung (dringlich; kein regulärer Vorschlag)', 'suggestedType');
  else if (intake?.suggestedType) add('anlass', `Vorgeschlagene Terminart (Regel, ungeprüft): ${typeLabel ?? intake.suggestedType}`, 'suggestedType');
  line('angaben', 'identity.returning', id.returning ? optionLabel('identity.returning', id.returning) : null);
  if (c.urgentSigns?.includes('keine')) add('angaben', 'Warnzeichen heute: keine angekreuzt', 'concern.urgentSigns');
  else line('angaben', 'concern.urgentSigns', c.urgentSigns?.length ? listLabel('concern.urgentSigns', c.urgentSigns) : null);
  if (id.insurance) add('angaben', `Versicherung (laut Patient): ${optionLabel('identity.insurance', id.insurance)}${intake?.path ? ` · Weg: ${intake.path.label}` : ''}`, 'identity.insurance');
  line('angaben', 'identity.accident', id.accident ? optionLabel('identity.accident', id.accident) : null);
  line('angaben', 'identity.accidentDate', id.accidentDate);
  line('angaben', 'identity.accidentPlace', id.accidentPlace ? optionLabel('identity.accidentPlace', id.accidentPlace) : null);
  line('angaben', 'identity.contact.preference', id.contact?.preference ? optionLabel('identity.contact.preference', id.contact.preference) : null);
  for (const field of ['concern.since', 'concern.course', 'concern.impairment', 'concern.onset', 'concern.frequency']) line('angaben', field, c[field.slice(8)] ? optionLabel(field, c[field.slice(8)]) : null);
  line('angaben', 'concern.intensity', c.intensity !== null && c.intensity !== undefined ? `${c.intensity} von 10` : null);
  for (const field of ['concern.triggers', 'concern.observations', 'concern.relief']) {
    const value = c[field.slice(8)];
    if (Array.isArray(value) && value.length === 1 && value[0] === 'keine') add('angaben', `${PORTAL_FIELDS[field].short}: ${field === 'concern.observations' ? 'nicht beobachtet (ausdrücklich)' : `${optionLabel(field, 'keine')} (ausdrücklich)`}`, field);
    else line('angaben', field, value?.length ? listLabel(field, value) : null);
  }
  if (c.activities?.length) add('angaben', `Alltag (laut Patient): ${c.activities.map(a => `${optionLabel('concern.activities', a.activity) ?? a.activity} – ${ACTIVITY_STATUSES.find(x => x.value === a.status)?.label.toLowerCase()}`).join('; ')}`, 'concern.activities');
  else line('angaben', 'concern.activities', null);
  line('angaben', 'concern.goal', c.goal ? `„${c.goal}“` : null);
  const structured = structureText(c.text);
  if (c.text) {
    const found = [
      structured.regions.length ? `Stelle ${structured.regions.join(', ')}` : null,
      structured.sides.filter(x => !x.negated).length ? `Seite ${[...new Set(structured.sides.filter(x => !x.negated).map(x => x.side))].join(', ')}` : null,
      structured.timeRefs.length ? `Zeitangabe „${structured.timeRefs.join('“, „')}“` : null
    ].filter(Boolean);
    add('angaben', found.length ? `Im eigenen Text genannt: ${found.join('; ')}` : 'Eigener Text liegt vor (ohne erkannte Stelle, Seite oder Zeitangabe)', 'concern.text');
    for (const sentence of structured.negated) add('angaben', `Im eigenen Text verneint: „${sentence}“`, 'concern.text');
  } else if (unknown('concern.text')) add('angaben', `${PORTAL_FIELDS['concern.text'].short}: weiß ich nicht`, 'concern.text');
  for (const field of ['concern.priorExams', 'concern.priorTreatments']) line('dokumente', field, c[field.slice(8)]?.length ? listLabel(field, c[field.slice(8)]) : null);
  for (const field of ['concern.medications', 'concern.allergies', 'concern.conditions']) {
    const value = c[field.slice(8)];
    if (value?.state) add('angaben', `${PORTAL_FIELDS[field].short}: ${STATE_WORDS[value.state] ?? value.state}${value.text ? ` („${value.text}“)` : ''}`, field);
  }
  if (uploads) add('dokumente', `Gesendete Unterlagen: ${uploads} (ungeprüft)`, 'uploads');
  // Bestand B11: nie gefragt ≠ weiß ich nicht ≠ fehlt (Pflicht).
  for (const m of intake?.missing ?? []) add('fehlend', m.kind === 'klaeren' ? `Offen (Patient: ${m.label.replace(/ \(weiß ich nicht\)$/, '')} – weiß ich nicht)` : m.deferred ? `Nicht erfragt: ${m.label}` : m.atVisit ? `Beim Termin zu erheben: ${m.label}` : `Fehlt noch: ${m.label}`, m.field);
  for (const flag of intake?.flags ?? []) add('widersprueche', `Hinweis: ${flag.text}`, flag.source);
  const flags = intake?.flags ?? [];
  const path = intake?.path;
  const step = isUrgent(flags) ? 'Ärztliche Prüfung, dringend (fachlich zu prüfen); Patientin bzw. Patient kontaktieren'
    : flags.some(f => f.code === 'unfall') ? 'Unfallweg gesondert prüfen; keine Zusage'
    : flags.some(f => f.code === 'nach_behandlung') ? 'Ärztliche Prüfung der Veränderung nach der Behandlung'
    : intake?.kind === 'frage' ? 'Frage beantworten'
    : intake?.kind === 'termin_aendern' ? 'Terminänderung prüfen und ausführen'
    : path?.code === 'unklar' ? 'Versicherungsstatus klären; Terminwunsch bleibt erhalten'
    : blockingOf(intake?.missing).length ? 'Fehlende Angaben erfragen'
    : bookingCheck(intake, rules).ok ? 'Termin anbieten bzw. Buchung bestätigen'
    : 'Terminwunsch bearbeiten';
  add('naechster_schritt', `Vorgeschlagener nächster Schritt: ${step}`, 'status');
  add('zustaendigkeit', `Zuständig: ${needsDoctor(flags) ? 'Ärztin bzw. Arzt (Prüfung), danach Team' : 'Praxisteam (Schwester)'} · Status: ${patientStatus(intake)}`, 'status');
  return {mode: 'local-rules', generatedAt: at, items};
}

// Prüfung durch den Patienten vor dem Absenden: Angaben in einfacher Sprache, je Zeile das Feld zum Ändern.
// Keine ärztliche Bewertung; Unsicherheiten bleiben stehen und werden so weitergegeben.
const REVIEW_FIELDS = ['concern.locations', 'concern.region', 'concern.side', 'concern.since', 'concern.urgentSigns', 'concern.onset', 'concern.course', 'concern.frequency', 'concern.intensity',
  'concern.triggers', 'concern.observations', 'concern.activities', 'concern.relief', 'concern.goal', 'concern.backSigns', 'concern.priorExams', 'concern.priorTreatments', 'concern.medications',
  'concern.allergies', 'concern.conditions', 'concern.text', 'identity.name', 'identity.birthDate', 'identity.insurance', 'identity.accident', 'identity.accidentDate', 'identity.contact.preference', 'identity.contact.phone'];
export function patientReview(intake) {
  const c = intake?.concern ?? {};
  const asked = new Set([...fieldsOf(intake).core, ...fieldsOf(intake).optional, ...(intake?.questions?.askedFields ?? [])]);
  const out = [];
  for (const field of REVIEW_FIELDS) {
    const locationState = answerStateRaw(intake, 'concern.locations') || isUnknown(intake, 'concern.locations');
    if (field === 'concern.region' && (c.locations?.length || locationState)) continue;
    if (field === 'concern.side' && (c.locations?.length || locationState || !applies(intake, field))) continue;
    const state = answerStateOf(intake, field);
    if (state === 'nicht_beantwortet' && !asked.has(field)) continue;
    const value = fieldValue(intake, field);
    let text;
    if (state !== 'beantwortet' && state !== 'verneint') text = ANSWER_STATE_LABELS[state];
    else if (field === 'concern.locations') text = locationLines(intake, {forPatient: true}).map(x => x.split(' · ').slice(0, 2).join(', ')).join('; ');
    else if (field === 'concern.activities') text = value.map(a => `${optionLabel(field, a.activity)}: ${ACTIVITY_STATUSES.find(x => x.value === a.status)?.label}`).join('; ');
    else if (field === 'concern.intensity') text = `${value} von 10`;
    else if (field === 'identity.birthDate' || field === 'identity.accidentDate') text = value;
    else if (Array.isArray(value)) text = listLabel(field, value);
    else if (value && typeof value === 'object') text = `${STATE_WORDS[value.state] ?? value.state}${value.text ? ` (${value.text})` : ''}`;
    else text = PORTAL_FIELDS[field]?.options ? optionLabel(field, value) : String(value);
    out.push({field, label: PORTAL_FIELDS[field].short, text, state});
  }
  return {items: out, note: 'Das sind Ihre eigenen Angaben. Sie sind keine ärztliche Bewertung. Unsicherheiten dürfen stehen bleiben.'};
}

// ---------------------------------------------------------------- Statuswörter für Patientinnen und Patienten

// Wörter laut docs/UX-ROUND-4.md c.10; interne Wörter (eskaliert, Vorgang) erscheinen nie.
const INTAKE_WORDS = {entwurf: 'Entwurf', eingereicht: 'in Prüfung', in_pruefung: 'in Prüfung', zugeordnet: 'in Prüfung', rueckfrage: 'Rückfrage der Praxis', ergaenzung: 'wird von Ihnen ergänzt',
  eskaliert: 'bei der Praxis – ersetzt keinen Anruf', termin_angefragt: 'angefragt', gebucht: 'verbindlich gebucht', erledigt: 'erledigt', abgebrochen: 'zurückgezogen'};
// R12 Prüfschleife 2 (RP2-1, RP1-3): Nach einem Warnzeichen sagt „Mein Bereich“ dasselbe wie die Ergebnisseite (escalation.flow): heute noch
// ärztlich ansehen lassen, die Praxis sieht die Meldung erst, wenn sie sie öffnet. Nie „wenn es schlimmer wird“ (das klänge nach Abwarten) und
// kein „dringend an das Team weitergegeben“ (die Praxis beobachtet die Seite nicht laufend). Die Patientensicht ersetzt den Satz durch
// escalation.flow.mustDo der Stufe (sofort: 112). KI-Festlegung R12, ärztliche Freigabe vor Patientenbetrieb ausstehend.
export const ESCALATED_TODO_ORIGIN = 'KI-Festlegung R12, ärztliche Freigabe vor Patientenbetrieb ausstehend';
export const ESCALATED_STEP = 'Bitte lassen Sie das heute noch ärztlich ansehen: in den Sprechzeiten die Praxis, sonst ärztlicher Bereitschaftsdienst 116 117, bei Lebensgefahr 112. Diese Seite wird nicht laufend beobachtet; die Praxis sieht Ihre Meldung erst, wenn sie sie öffnet.';
export const ESCALATED_UNSENT_NOTE = 'Ihre Meldung ist noch nicht gesendet. Senden ersetzt keinen Anruf.';
export function patientStatus(intake) {
  if (intake?.status === 'eskaliert' && !intake?.submittedAt) return 'Entwurf';
  if (['eingereicht', 'in_pruefung', 'zugeordnet'].includes(intake?.status) && intake?.review?.doctor?.status === 'offen') return 'in Prüfung durch den Arzt';
  return INTAKE_WORDS[intake?.status] ?? 'in Prüfung';
}
// „Muss ich noch etwas tun?“ (immer „Ja: …“ oder „Nein, …“).
export function patientTodo(intake) {
  switch (intake?.status) {
    case 'entwurf': return 'Ja: Absenden nicht vergessen.';
    case 'rueckfrage': return 'Ja: Bitte beantworten Sie die Frage unten.';
    // Runde 8 (O4): kein Rückrufversprechen, kein „Bleiben Sie erreichbar“.
    // R12 Prüfschleife 2 (RP2-1): Wortlaut wie escalation.flow (Stufe „heute“); KI-Festlegung R12 (ESCALATED_TODO_ORIGIN).
    case 'eskaliert': return intake?.submittedAt ? `Ja. ${ESCALATED_STEP}` : `Ja. ${ESCALATED_STEP} ${ESCALATED_UNSENT_NOTE}`;
    case 'termin_angefragt': return 'Nein. Sie bekommen einen Vorschlag. Der Termin gilt erst, wenn er hier „verbindlich gebucht“ heißt.';
    case 'gebucht': return (intake?.path?.requiredDocuments ?? []).length ? `Ja: Bitte mitbringen: ${intake.path.requiredDocuments.join(', ')}.` : 'Nein.';
    case 'erledigt': case 'abgebrochen': return 'Nein.';
    default: return intake?.kind === 'veraendert' ? 'Nein, im Moment nicht. Wir melden uns. Wenn es schlimmer wird, warten Sie nicht auf unsere Antwort: 116 117 oder bei Lebensgefahr 112.' : 'Nein, im Moment nicht. Wir melden uns.';
  }
}
export const appointmentStatusWord = a => (a?.status === 'cancelled' ? 'abgesagt' : a?.status === 'completed' ? 'stattgefunden' : a?.status === 'aftercare' ? 'stattgefunden, in Nachsorge' : ['arrived', 'preparing', 'ready', 'in_consultation'].includes(a?.status) ? 'heute in der Praxis' : 'verbindlich gebucht');
export const requestStatusWord = r => (r?.status === 'booked' ? 'verbindlich gebucht' : r?.withdrawn ? 'zurückgezogen' : r?.status === 'waitlist' ? 'in Prüfung' : 'angefragt');
export const followUpStatusWord = f => ({gebucht: 'verbindlich gebucht', offen: 'Termin noch zu vereinbaren', 'wartet-auf-patient': 'Termin noch zu vereinbaren', 'kein-termin': 'in Prüfung', erledigt: 'erledigt', abgebrochen: 'entfällt', 'nicht-vorgesehen': 'entfällt'}[f?.status] ?? 'in Prüfung');

// Was passiert nach dem Absenden? (c.8, regelbasiert).
export function afterSubmitText(intake, rules) {
  // Prüfschleife 1 (RP1-3): vor dem Senden kein Versprechen einer Weitergabe; nach dem Senden, was wirklich geschehen ist.
  if (isUrgent(intake?.flags)) return intake?.submittedAt ? 'Ihre Angaben sind als dringend bei der Praxis. Sie bekommen hier keinen Terminvorschlag. Das ersetzt keinen Anruf.'
    : 'Sie bekommen hier keinen Terminvorschlag. Auf der nächsten Seite steht, was Sie jetzt tun.';
  if ((intake?.flags ?? []).some(f => f.code === 'zeitnah')) return 'Das Team bestellt Sie nach einer frischen Verletzung zeitnah ein und meldet sich. Bitte warten Sie nicht auf einen regulären Termin; außerhalb der Sprechzeiten: 116 117.';
  if (intake?.kind === 'veraendert') return 'Ein Arzt sieht sich Ihre Angaben an, danach meldet sich das Team. Wenn es schlimmer wird, warten Sie nicht auf unsere Antwort: 116 117 oder bei Lebensgefahr 112.';
  if (intake?.path?.code === 'unfall' || intake?.path?.code === 'unklar') return 'Das Team prüft Ihr Anliegen gesondert und meldet sich bei Ihnen.';
  if (bookingCheck(intake, rules).ok) return 'Danach zeigen wir Ihnen freie Termine. Erst wenn Sie einen wählen, ist er verbindlich gebucht.';
  return 'Das Team prüft Ihr Anliegen und meldet sich auf dem gewählten Weg. Bis dahin ist noch kein Termin vergeben.';
}

// ---------------------------------------------------------------- Terminwunsch

// Wunschformat (requestAppointment, offerSlots): {weekdays?:[1..5], daytime?:'vormittags'|'nachmittags', earliest?:'JJJJ-MM-TT'}.
export function preferenceErrors(preference) {
  if (preference === undefined || preference === null) return [];
  if (typeof preference !== 'object' || Array.isArray(preference)) return ['preference muss ein Objekt sein'];
  const errors = [];
  if (Object.keys(preference).some(k => !['weekdays', 'daytime', 'earliest'].includes(k))) errors.push('preference akzeptiert nur weekdays, daytime, earliest');
  if (preference.weekdays !== undefined && (!Array.isArray(preference.weekdays) || !preference.weekdays.length || preference.weekdays.length > 5 || preference.weekdays.some(d => !Number.isInteger(d) || d < 1 || d > 5))) errors.push('weekdays: Liste aus 1 (Montag) bis 5 (Freitag)');
  if (preference.daytime !== undefined && !['vormittags', 'nachmittags'].includes(preference.daytime)) errors.push('daytime: vormittags oder nachmittags');
  if (preference.earliest !== undefined && !validDate(preference.earliest)) errors.push('earliest: JJJJ-MM-TT');
  return errors;
}
// Bisheriger Zeitwunsch einer Anfrage (PREFERRED_TIMES) aus dem Wunsch.
export const preferredTimeOf = preference => ({vormittags: 'Vormittags', nachmittags: 'Nachmittags'}[preference?.daytime] ?? 'Flexibel');

// ---------------------------------------------------------------- Gesamtableitung

// Leitet alle berechneten Felder ab (ohne doppelt-Prüfung über andere Vorgänge: ctx.duplicates).
// ctx: {phoneRules, patient, followUp, appointment, duplicates, uploads, at, typeLabel}.
export function deriveIntake(intake, rules, ctx = {}) {
  const work = structuredClone(intake);
  work.path = assignPath(work, rules);
  work.suggestedType = suggestType(work, rules, ctx);
  work.flags = flagsOf(work, rules, ctx);
  const next = nextQuestions(work, rules);
  const askedFields = askedAfter(work, next);
  // Gezählt wird nur gegen das Budget; bedingte Folgefragen stehen in askedFields, zählen aber nicht mit.
  work.questions = {asked: askedFields.filter(f => !CONDITIONAL_FOLLOW.includes(f)).length, max: rulesOf(rules).maxQuestions, askedFields};
  work.missing = missingOf(work, rules, ctx);
  const summary = summarize(work, rules, {at: ctx.at ?? null, typeLabel: ctx.typeLabel ?? null, uploads: ctx.uploads ?? 0});
  return {path: work.path, suggestedType: work.suggestedType, flags: work.flags, questions: work.questions, missing: work.missing, summary, next};
}

// Terminarten im Patientenwortlaut (docs/UX-ROUND-4.md c.12).
// Prüfschleife 1 (RP1-11): bekannte Person mit neuen Beschwerden – Terminart initial (längerer Termin), aber nicht „Erster Termin bei uns“.
export const NEW_CONCERN_TYPE_LABEL = 'Termin zu neuen Beschwerden';
export const patientTypeLabelOf = intake => (isBookingFirst(intake) && intake?.personHistory?.treated && intake?.suggestedType === 'initial' ? NEW_CONCERN_TYPE_LABEL : (PATIENT_TYPE_LABELS[intake?.suggestedType] ?? null));
export const PATIENT_TYPE_LABELS = Object.freeze({initial: 'Erster Termin bei uns', followup: 'Kontrolltermin', findings: 'Besprechung von Untersuchungsergebnissen', video: 'Termin per Video',
  postop: 'Kontrolle nach einer Operation', eswt: 'Folgetermin Stoßwellenbehandlung', injection: 'Folgetermin Spritzenbehandlung'});
// Portalregion zu einer Akten-Region (z. B. bodyRegion „Knie“) für die Vorbelegung, sonst null.
export const regionOfRecord = text => structureText(text).regions[0] ?? null;

// ---------------------------------------------------------------- Runde 12: Datumstexte für Patienten (J12-7)

const WEEKDAYS_LONG = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MONTHS_LONG = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
// „Dienstag, 8. Dezember 2026“ (year:false lässt das Jahr weg). Ungültiges Datum → der übergebene Text.
export function longDate(iso, {year = true, weekday = true} = {}) {
  if (!validDate(iso)) return String(iso ?? '');
  const d = new Date(`${iso}T00:00:00Z`);
  return `${weekday ? `${WEEKDAYS_LONG[d.getUTCDay()]}, ` : ''}${d.getUTCDate()}. ${MONTHS_LONG[d.getUTCMonth()]}${year ? ` ${d.getUTCFullYear()}` : ''}`;
}
export const weekdayLabel = iso => (validDate(iso) ? WEEKDAYS_LONG[new Date(`${iso}T00:00:00Z`).getUTCDay()] : '');
// „9:00 Uhr“ aus „09:00“.
export const shortTime = hhmm => (/^\d{2}:\d{2}$/.test(String(hhmm ?? '')) ? `${Number(hhmm.slice(0, 2))}:${hhmm.slice(3)} Uhr` : String(hhmm ?? ''));
