// Regelbasierte Vorschläge für Diagnosen und Arztbrief. Reine Funktionen ohne DOM und ohne
// node:-Importe, damit Server und Browser dieselben Regeln nutzen. Es wird nichts aus Symptomen
// abgeleitet: Vorschläge stammen ausschließlich aus ausdrücklich dokumentierten ärztlichen Aussagen
// (`assessmentFindings`). Ein Vorschlag ist keine Diagnose; bestätigt wird nur durch die Arztrolle.
import {findCode as findIcd, items as icdItems, meta as icdMeta} from './catalogs/icd10gm.mjs';

export const LETTER_SECTIONS = Object.freeze([
  Object.freeze({key: 'anlass', title: 'Anlass der Vorstellung'}),
  Object.freeze({key: 'anamnese', title: 'Anamnese'}),
  Object.freeze({key: 'befunde', title: 'Befunde und ärztliche Einschätzung'}),
  Object.freeze({key: 'diagnosen', title: 'Diagnosen'}),
  Object.freeze({key: 'vorgehen', title: 'Vereinbartes Vorgehen'})
]);
export const LETTER_KEYS = Object.freeze(LETTER_SECTIONS.map(section => section.key));
export const ICD_CATALOG = 'ICD-10-GM';
export const ICD_VERSION = icdMeta.version;

const REASONS = {
  gesichert: 'Ärztlich als gesichert dokumentiert.',
  verdacht: 'Ärztlich als Verdacht dokumentiert, nicht gesichert.',
  anamnestisch: 'Anamnestische Angabe aus der Vorgeschichte; keine aktuelle ärztliche Diagnose.'
};

// Quellen eines Behandlungskontakts (Seed v7): Eine Quelle mit `appointmentId` gehört genau zu diesem
// (früheren) Termin; Quellen ohne `appointmentId` gehören wie bisher zum aktuellen Kontakt, also zu jedem
// Termin des Falls, der keine eigenen Quellen hat. So mischen sich frühere Kontakte nie in den aktuellen.
export function encounterSources(patient, appointment) {
  const sources = patient?.sources ?? [];
  const own = appointment?.id ? sources.filter(source => source.appointmentId === appointment.id) : [];
  return own.length ? own : sources.filter(source => !source.appointmentId);
}

// Quellen, die für diesen Termin bereits vorliegen (nur Quellen dieses Kontakts). Ohne `receivedSourceIds`
// gelten alle Quellen des Kontakts. Übernommene Diktataussagen des Termins (`dictation:<record>:<statement>`)
// liegen stets vor.
export function availableSourceIds(patient, appointment) {
  const all = encounterSources(patient, appointment).map(source => source.id);
  const received = appointment?.receivedSourceIds;
  const dictated = [...(appointment?.dictatedServices ?? []), ...(appointment?.dictatedFindings ?? [])].map(entry => entry?.ref).filter(ref => typeof ref === 'string' && ref.startsWith('dictation:'));
  return [...(Array.isArray(received) ? all.filter(sourceId => received.includes(sourceId)) : all), ...dictated];
}

// Lokale Katalogsuche im ICD-Ausschnitt über die Titelwörter (ohne Füllwörter und Klammerzusätze). Ein
// Eintrag passt, wenn alle seine kennzeichnenden Wörter im Text stehen; nur ein eindeutiger Treffer zählt.
const ICD_FILLERS = new Set(['sonstige', 'sonstiger', 'sonstiges', 'primaere', 'sekundaere', 'nicht', 'naeher', 'bezeichnet', 'bezeichnete', 'der', 'des', 'die', 'das', 'und', 'mit', 'im', 'in', 'teil', 'teile', 'n', 'naeher']);
const foldWords = text => String(text ?? '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').split(/[^a-z0-9]+/).filter(Boolean);
export function searchIcd(text) {
  const words = new Set(foldWords(text));
  if (!words.size) return null;
  const hits = icdItems.filter(item => {
    const terms = foldWords(item.title.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')).filter(word => !ICD_FILLERS.has(word));
    return terms.length > 0 && terms.some(word => word.length >= 5) && terms.every(word => words.has(word));
  });
  return hits.length === 1 ? hits[0] : null;
}
const DICTATED_REASON = 'Katalogtreffer zur diktierten Aussage, nicht bestätigt';

// Nur Aussagen aus einer ärztlichen Einschätzungsquelle, die zum Fall gehört und vorliegt. Angaben der
// erfundenen Person (Vorgeschichte, berichtete Angaben) sind nie Grundlage eines Diagnosevorschlags.
function usableFindings(patient, appointment) {
  const available = new Set(availableSourceIds(patient, appointment));
  const sources = new Map((patient?.sources ?? []).map(source => [source.id, source]));
  return (patient?.assessmentFindings ?? []).filter(finding => {
    const source = sources.get(finding.sourceId);
    return source && available.has(source.id) && source.section === 'assessment' && source.type === 'physician';
  });
}

// Zulässige Status einer bestätigten Diagnose: Ausgeschlossenes wird nie als Diagnose gespeichert.
export const CONFIRMABLE_STATUSES = Object.freeze(['gesichert', 'verdacht', 'anamnestisch']);

// Diktierte ärztliche Aussagen des Termins (applyDictation): Status und Seite bleiben, Code nur als Katalogtreffer.
function dictatedFindings(appointment) {
  return (appointment?.dictatedFindings ?? []).filter(finding => finding && typeof finding.ref === 'string' && typeof finding.text === 'string');
}

export function suggestDiagnoses(patient, appointment) {
  const dictated = dictatedFindings(appointment).filter(finding => finding.status !== 'ausgeschlossen').map(finding => {
    const entry = searchIcd(finding.text);
    return {
      findingId: finding.id, text: finding.text, status: finding.status, side: finding.side,
      code: entry ? entry.code : null, title: entry ? entry.title : null, sourceId: finding.ref, origin: 'dictation',
      reason: entry ? `${DICTATED_REASON}.` : 'Diktierte ärztliche Aussage; kein eindeutiger Katalogtreffer, nicht bestätigt.'
    };
  });
  return [...usableFindings(patient, appointment)
    .filter(finding => finding.status !== 'ausgeschlossen')
    .map(finding => {
      const entry = finding.icd ? findIcd(finding.icd) : null;
      return {
        findingId: finding.id,
        text: finding.text,
        status: finding.status,
        side: finding.side,
        code: entry ? entry.code : null,
        title: entry ? entry.title : null,
        sourceId: finding.sourceId,
        reason: REASONS[finding.status] ?? 'Ärztlich dokumentierte Aussage.'
      };
    }), ...dictated];
}

// Ausdrücklich ausgeschlossene Aussagen: werden nie vorgeschlagen, aber zur Information angezeigt.
export function excludedFindings(patient, appointment) {
  return usableFindings(patient, appointment)
    .filter(finding => finding.status === 'ausgeschlossen')
    .map(finding => ({findingId: finding.id, text: finding.text, side: finding.side, sourceId: finding.sourceId, reason: 'Ärztlich ausgeschlossen; wird nicht als Diagnose vorgeschlagen.'}))
    .concat(dictatedFindings(appointment).filter(finding => finding.status === 'ausgeschlossen')
      .map(finding => ({findingId: finding.id, text: finding.text, side: finding.side, sourceId: finding.ref, origin: 'dictation', reason: 'Im Diktat ärztlich ausgeschlossen; wird nicht als Diagnose vorgeschlagen.'})));
}

const STATUS_LABEL = {gesichert: 'gesichert', verdacht: 'Verdacht', ausgeschlossen: 'ausgeschlossen', anamnestisch: 'anamnestisch'};

export function diagnosisLine(diagnosis) {
  const side = diagnosis.side && diagnosis.side !== 'nicht dokumentiert' ? `, Seite: ${diagnosis.side}` : '';
  const code = diagnosis.code ? `ICD-10-GM ${diagnosis.code}` : 'nicht kodiert';
  return `${diagnosis.text} (${STATUS_LABEL[diagnosis.status] ?? diagnosis.status}${side}; ${code})`;
}

// Wortlaut des Diagnoseabschnitts im Arztbrief (R13 Schleife 2, RA2-3): Grundlage für „Brief veraltet“ – nur ein geänderter
// Wortlaut macht eine neue Freigabe nötig.
export function letterDiagnosisText(diagnoses = [], appointment = null) {
  const confirmed = diagnoses.filter(d => (d.appointmentId === undefined || d.appointmentId === appointment?.id) && d.status !== 'ausgeschlossen');
  const current = confirmed.filter(d => d.status !== 'anamnestisch');
  const historical = confirmed.filter(d => d.status === 'anamnestisch');
  return [
    current.length ? current.map(diagnosisLine).join('\n') : 'Keine bestätigten Diagnosen dokumentiert.',
    ...(historical.length ? [`Anamnestische Angaben (keine aktuelle Diagnose): ${historical.map(diagnosisLine).join('; ')}`] : [])
  ].join('\n');
}
// R13 Schleife 2 (RA2-11): Sätze einer diktierten diagnostischen Leistung ohne dokumentierten Befund (appointment.dictatedServices[].resultMissing)
// stehen nicht im Brief („Sonographie … durchgeführt“ ohne Befund wäre eine Aussage ohne Ergebnis). Rückgabe {text, omitted}.
function withoutResultMissing(text, appointment) {
  const labels = [...new Set((appointment?.dictatedServices ?? []).filter(x => x?.resultMissing && typeof x.label === 'string' && x.label.trim()).map(x => x.label.trim()))];
  let out = String(text ?? '');
  const omitted = [];
  for (const label of labels) {
    if (!out.includes(label)) continue;
    out = out.split(label).join('');
    omitted.push(label);
  }
  if (!omitted.length) return {text, omitted};
  out = out.split('\n').map(line => line.replace(/\s{2,}/g, ' ').trim()).filter(Boolean).join('\n');
  return {text: out || 'Nicht angegeben.', omitted};
}

// Arztbriefentwurf aus dem freigegebenen Dokument und den bestätigten Diagnosen. Bewusst ohne
// Abrechnungsdaten: Die Funktion erhält keine Abrechnung und gibt keine Abrechnungsziffern aus.
export function draftLetter({patient, appointment, document, diagnoses = []}) {
  const section = key => document?.sections?.find(x => x.key === key);
  const docText = key => section(key)?.text?.trim() || 'Nicht angegeben.';
  const confirmed = diagnoses.filter(d => (d.appointmentId === undefined || d.appointmentId === appointment?.id) && d.status !== 'ausgeschlossen');
  const diagnosisText = letterDiagnosisText(diagnoses, appointment);
  const germanDate = iso => (/^\d{4}-\d{2}-\d{2}$/.test(iso ?? '') ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : 'nicht angegebenem Datum');
  const texts = {
    anlass: `Synthetischer Demonstrationsfall. Vorstellung am ${germanDate(appointment?.date)} um ${appointment?.start ?? '–'} Uhr: ${patient?.caseTitle ?? 'Anlass nicht angegeben'}.`,
    anamnese: docText('reported'),
    befunde: `${docText('observed')}\nÄrztliche Einschätzung: ${docText('assessment')}`,
    diagnosen: diagnosisText,
    vorgehen: docText('plan')
  };
  const refs = {
    anlass: ['appointment'],
    anamnese: ['document:reported'],
    befunde: ['document:observed', 'document:assessment'],
    diagnosen: confirmed.map(d => `diagnosis:${d.id}`),
    vorgehen: ['document:plan']
  };
  return LETTER_SECTIONS.map(({key, title}) => {
    const clean = key === 'diagnosen' || key === 'anlass' ? {text: texts[key], omitted: []} : withoutResultMissing(texts[key], appointment);
    return {key, title, text: clean.text, sourceRefs: refs[key], ...(clean.omitted.length ? {omitted: clean.omitted} : {})};
  });
}
