// Wissensbasis der ärztlichen Entscheidungshilfe (src/decision-aid.mjs). ES-Modul ohne Importe, ausgeliefert unter /src/knowledge.mjs.
// Vertrag: docs/API.md, „Ergänzung: Beschreiben statt diagnostizieren“. Quellenlage, Lücken, Pflege und Nutzungsrechte: docs/KNOWLEDGE-SOURCES.md.
//
// Grundsätze:
// - Nur Metadaten und eigene, kurze Paraphrasen einzelner Kriterien (höchstens ein Satz je Kriterium), keine Volltextübernahme.
// - Jede Angabe stammt aus einer am 13.11.2026 bzw. 18.11.2026 tatsächlich abgerufenen Seite oder Datei (URL je Quelle; retrievedAt je Quelle).
//   Nicht Abrufbares hat verified:false und wird von keinem Eintrag verwendet.
// - Seitenangaben (locator, clarify) nennen die PDF-Seite. Weicht die gedruckte Seitenzahl ab, steht das im note der Quelle
//   (187-050 Langfassung: gedruckt = PDF − 3; 187-055: gedruckt = PDF − 1; docs/R8-QUELLEN.md).
// - CC-BY-Quellen tragen license, licenseUrl, copyright, attribution und changes; die Entscheidungshilfe gibt sie in jeder Quellenangabe aus.
// - approval: 'ausstehend' kennzeichnet KI-Entwürfe ohne ärztliche Freigabe; die Entscheidungshilfe gibt das im Ergebnis mit aus.
// - Keine Wahrscheinlichkeiten, keine Scores, keine Therapieempfehlungen. Die Einträge sind Hypothesen zur ärztlichen Prüfung, keine Diagnosen.
// - Von einer KI zusammengestellt, nicht fachärztlich geprüft („begrenzte Demo“).
//
// Kriterien (`test`) sind deklarativ und werden in src/decision-aid.mjs → evaluate() ausgewertet. Erlaubte Feldwerte laut src/portal.mjs
// und src/bodymap.mjs (Zonen-Aspekte vorne|hinten|innen|aussen|oben|unten; Zonen-Schlüssel wie 'wade', 'hand-vorne').

const RETRIEVED = '2026-11-13';

// Beinzonen für Ausstrahlung (Schlüssel aus src/bodymap.mjs).
const LEG_ZONES = Object.freeze(['oberschenkel-vorne', 'oberschenkel-hinten', 'schienbein', 'wade', 'ferse', 'fuss-vorne', 'sprunggelenk-innen', 'sprunggelenk-aussen']);
// Quellenreview W1: Osteoporose und Immunsuppression nennt DEGAM Tab. 1 ausdrücklich; das Portal fragt sie mit ab.
// Runde 8 (R8-QUELLEN O13, Nebenbefund): Armzonen aus src/bodymap.mjs einschließlich Ober- und Unterarm (Region „andere Stelle“).
// Gegenüber dem Entwurf um die übrigen Hand-Zonen ergänzt, damit nichts wegfällt, was bisher über regionIn Ellenbogen/Hand zählte.
export const ARM_ZONES = Object.freeze(['oberarm-vorne', 'oberarm-aussen', 'oberarm-hinten', 'ellenbogen-vorne', 'ellenbogen-hinten', 'ellenbogen-aussen', 'ellenbogen-innen',
  'unterarm-vorne', 'unterarm-hinten', 'hand-vorne', 'hand-hinten', 'handgelenk-innen', 'handgelenk-aussen', 'handflaeche', 'handruecken', 'daumen', 'finger']);
const RED_FLAG_ANSWERS = Object.freeze(['krebs', 'gewichtsverlust', 'nachtschmerz', 'kortison', 'osteoporose', 'abwehr']);
// R10-Review F3-2 (Schleife 3): künstliches Gelenk an der Stelle (KI-Zuordnung, ärztliche Freigabe ausstehend).
const PROSTHESIS_TEST = Object.freeze({field: 'concern.siteSurgery', includesAny: ['kuenstliches_gelenk']});
const PROSTHESIS_TEXT = 'Künstliches Gelenk an der Stelle – der Eintrag gilt für das eigene Gelenk (KI-Zuordnung).';
// Prüfpunkte nach Gelenkersatz (klinisches Allgemeinwissen, KI; keine Quelle).
const PROSTHESIS_CHECKS = Object.freeze([{text: 'Überwärmung, Rötung, Erguss; Temperatur messen'}, {text: 'Wunde bzw. Narbe inspizieren'}, {text: 'Stabilität und Beweglichkeit des Gelenkersatzes'}, {text: 'Fortgeleiteten Schmerz mitbedenken (Wirbelsäule, Nachbargelenk)'}]);

const SOURCES = [
  {id: 'degam-053-007', validUntil: '2030-02-17', usage: 'vorbehalt', usageNote: 'Urheberrechtsvermerk (S. 4) untersagt u. a. Einspeicherung und Verarbeitung in elektronischen Systemen; bis zur Klärung mit der DEGAM nicht verwendet (Quellenreview W17).', title: 'Nicht-spezifische Nackenschmerzen (S3-Leitlinie, DEGAM-Leitlinie Nr. 13)', publisher: 'Deutsche Gesellschaft für Allgemeinmedizin und Familienmedizin (DEGAM)',
    registry: 'AWMF 053-007', version: '3.0', date: 'Stand 16.01.2025', validity: 'gültig 18.02.2025 bis 17.02.2030; Revision geplant ab 01.02.2027', status: 'gueltig',
    scope: 'Hausärztliche Versorgung Erwachsener mit nicht-spezifischen Nackenschmerzen (Grad I und II); Grad III/IV (neurologische Zeichen, strukturelle Pathologie) ausdrücklich nicht Gegenstand.',
    url: 'https://register.awmf.org/assets/guidelines/053-007l_S3_Nackenschmerzen_2025-08.pdf', retrievedAt: RETRIEVED, verified: true,
    note: 'Langfassung als PDF abgerufen; Metadaten aus dem Dokument (S. 1, 4). Die Registerseite selbst war nicht abrufbar (Bot-Schutz des AWMF-Registers).'},
  {id: 'dgou-187-059', validUntil: '2028-03-11', title: 'Spezifischer Kreuzschmerz (S2k-Leitlinie)', publisher: 'Deutsche Gesellschaft für Orthopädie und Unfallchirurgie (DGOU) mit beteiligten Fachgesellschaften',
    registry: 'AWMF 187-059 (Vorversion unter 033-051)', version: '2.0', date: 'letztes Bearbeitungsdatum 12.03.2024', validity: 'gültig bis 11.03.2028; nächste Überprüfung geplant 03/2028', status: 'gueltig',
    scope: 'Spezifische Ursachen akuter/subakuter und chronischer Kreuzschmerzen (u. a. Facettengelenk, diskogen, axiale Spondyloarthritis, Spinalkanalstenose); Red-Flag-Erkrankungen nicht Gegenstand.',
    url: 'https://register.awmf.org/assets/guidelines/187-059l_S2k_Spezifischer-Kreuzschmerz_2024-08.pdf', retrievedAt: RETRIEVED, verified: true,
    note: 'Langfassung als PDF abgerufen; Metadaten S. 1–3 und Versionstabelle am Ende.'},
  {id: 'nvl-007', validUntil: '2022-03-31', title: 'Nationale VersorgungsLeitlinie Nicht-spezifischer Kreuzschmerz, 2. Auflage', publisher: 'Programm für Nationale VersorgungsLeitlinien (BÄK, KBV, AWMF)',
    registry: 'AWMF nvl-007', version: '2. Auflage, Version 1 (2017)', date: 'verabschiedet 02.03.2017', validity: 'abgelaufen (gültig bis spätestens Ende März 2022); laut leitlinien.de nicht mehr gültig und in Überarbeitung', status: 'abgelaufen',
    scope: 'Nicht-spezifischer Kreuzschmerz (Erwachsene).',
    url: 'https://www.leitlinien.de/themen/kreuzschmerz', retrievedAt: RETRIEVED, verified: true,
    note: 'Status von leitlinien.de/themen/kreuzschmerz und Archivseite; Langfassung (Archiv-PDF) für die Metadaten abgerufen. Wegen Ablauf von keinem Eintrag als Beleg verwendet.'},
  // Runde 8 (R8-QUELLEN O8): Langfassung abgerufen, ersetzt den bisherigen Eintrag (nur Kurzversion).
  {id: 'dgou-187-050', reviewBy: '2029-07-11', title: 'Prävention und Therapie der Gonarthrose (S3-Leitlinie)', publisher: 'Deutsche Gesellschaft für Orthopädie und Unfallchirurgie (DGOU) mit BVOU, DEGAM, DGOOC, DGU, DGRh, Deutscher Kniegesellschaft u. a.',
    registry: 'AWMF 187-050', version: '5.0', date: '15.07.2024 (Überarbeitung 2024/07/12)', validity: 'nächste Überprüfung geplant 11.07.2029 (Langfassung PDF S. 309)', status: 'gueltig',
    scope: 'Patientinnen und Patienten mit Gonarthrose (ICD M17) und Osteonekrose des Kniegelenks, ambulant und stationär (PDF S. 45–46); Schwerpunkt Prävention und Therapie, Diagnostik in Abschnitt 2.3. Keine Altersgrenze genannt.',
    url: 'https://register.awmf.org/assets/guidelines/187-050l_S3_Gonarthrose_2025-05.pdf', retrievedAt: '2026-11-18', verified: true,
    note: 'Langfassung (342 PDF-Seiten) abgerufen; Seitenangaben als PDF-Seite (gedruckt = PDF − 3). Kurzversion 187-050k_S3_Gonarthrose_2025-05.pdf und Patientenleitlinie 187-050p_S3_Gonarthrose_2025-05.pdf ebenfalls abgerufen. Vermerk nur „Autorisiert für elektronische Publikation: AWMF online“ und Haftungsausschluss (S. 309), kein Verbot – Nutzungsrecht für Kurzparaphrasen mit der DGOU zu klären (docs/R8-QUELLEN.md).'},
  {id: 'nice-ng226', usage: 'vorbehalt', usageNote: 'NICE-Nutzungsbedingungen (Archivkopie, abgerufen 18.11.2026) Nr. 18.2: Nutzung außerhalb des Vereinigten Königreichs nur mit vorheriger schriftlicher Zustimmung; Nr. 18.3: KI-Nutzung nur nach Genehmigung mit Lizenz. Bis zur Zustimmung nicht verwendet (docs/R7-QUELLEN.md).', title: 'Osteoarthritis in over 16s: diagnosis and management', publisher: 'National Institute for Health and Care Excellence (NICE)',
    registry: 'NICE NG226', version: 'ersetzt CG177', date: 'veröffentlicht 19.10.2022, zuletzt geprüft 19.10.2022', validity: 'gültig; Überprüfung nur bei neuer, empfehlungsrelevanter Evidenz', status: 'gueltig',
    scope: 'Arthrose bei Personen ab 16 Jahren im britischen Versorgungskontext (England).',
    url: 'https://tnaqa.mirrorweb.com/ukgwa/20260505220708mp_/https://www.nice.org.uk/guidance/ng226/chapter/Recommendations', retrievedAt: RETRIEVED, verified: true,
    note: 'nice.org.uk lieferte HTTP 403; abgerufen wurde die Kopie im UK Government Web Archive (Zeitstempel laut Archiv). Internationale Empfehlung, nicht deutscher Versorgungsstandard.'},
  {id: 'nice-ng59', usage: 'vorbehalt', usageNote: 'NICE-Nutzungsbedingungen (Archivkopie, abgerufen 18.11.2026) Nr. 18.2: Nutzung außerhalb des Vereinigten Königreichs nur mit vorheriger schriftlicher Zustimmung; Nr. 18.3: KI-Nutzung nur nach Genehmigung mit Lizenz. Bis zur Zustimmung nicht verwendet (docs/R7-QUELLEN.md).', title: 'Low back pain and sciatica in over 16s: assessment and management', publisher: 'National Institute for Health and Care Excellence (NICE)',
    registry: 'NICE NG59', version: 'mit Änderungen (u. a. zurückgezogene Empfehlungen zu psychologischen Programmen)', date: 'veröffentlicht 30.11.2016, zuletzt aktualisiert 29.07.2026', validity: 'gültig; Überprüfung bei neuer Evidenz', status: 'gueltig',
    scope: 'Kreuzschmerz und Ischiasschmerz bei Personen ab 16 Jahren im britischen Versorgungskontext.',
    url: 'https://tnaqa.mirrorweb.com/ukgwa/20260505220708mp_/https://www.nice.org.uk/guidance/ng59/chapter/Recommendations', retrievedAt: RETRIEVED, verified: true,
    note: 'nice.org.uk lieferte HTTP 403; abgerufen über das UK Government Web Archive. Die Begriffsliste definiert „sciatica“ nicht.'},
  {id: 'dvse-033-056', validUntil: '2026-11-20', registryNote: 'Nachfolge 187-060: DGOU-Leitlinienübersicht (abgerufen 18.11.2026) führt sie als veröffentlicht, verlinkt aber das PDF 033-056; Langfassung 187-060 HTTP 500, Registerseite Bot-Schutz', title: 'Subacromiales Impingement (S2e-Leitlinie)', publisher: 'Deutsche Vereinigung für Schulter- und Ellenbogenchirurgie (DVSE) und DGOU',
    registry: 'AWMF 033-056 (laut Dokument; neuere Nummer 187-060 nur aus Suchergebnissen, nicht geprüft)', version: '1.0 (11.10.2021)', date: '2021', validity: 'gültig 20.11.2021 bis 20.11.2026 (Kap. 16, S. 46); Nachfolge 187-060 nicht abrufbar (Langfassung HTTP 500, Registerseite Bot-Schutz)', status: 'gueltig_laeuft_ab',
    scope: 'Diagnostik und Therapie des mechanischen (Outlet-)Impingements der Schulter, ambulant und stationär.',
    url: 'https://register.awmf.org/assets/guidelines/033-056l_S2e_subacromiales_Impingement_2021-12_01.pdf', retrievedAt: RETRIEVED, verified: true,
    note: 'Langfassung als PDF abgerufen (13.11.2026, erneut 18.11.2026). Ab 21.11.2026 blendet die Entscheidungshilfe den Eintrag über validUntil automatisch aus; Register danach von Hand prüfen.',
    // R10-Review F3-18 (Schleife 3): nicht still verlängern; der Grund steht in jeder Ausblendung (decision-aid expiredText).
    expiryNote: 'Nachfolgeleitlinie 187-060 nicht geprüft (von Hand prüfen)'},
  {id: 'dgou-187-055', reviewBy: '2029-03-30', title: 'Rotatorenmanschettenruptur (S2k-Leitlinie)', publisher: 'DGOU mit D-A-CH Vereinigung für Schulter- und Ellenbogenchirurgie u. a.',
    registry: 'AWMF 187-055 (Nachfolge von 033-041)', version: '3.0', date: 'Zitierangabe 31.03.2025; Versionstabelle „Überarbeitung von 2024/03/31“', validity: 'nächste Überprüfung geplant 30.03.2029', status: 'gueltig',
    scope: 'Diagnostik und Therapie von Rotatorenmanschettenrupturen.',
    url: 'https://register.awmf.org/assets/guidelines/187-055l_S2k_Rotatorenmanschettenruptur_2025-07.pdf', retrievedAt: RETRIEVED, verified: true,
    note: 'Langfassung als PDF abgerufen (13.11.2026, erneut 18.11.2026); Seitenangaben als PDF-Seite (gedruckt = PDF − 1). Die zwei Datumsangaben im Dokument widersprechen sich (2024 vs. 2025).'},
  {id: 'dgh-005-003', validUntil: '2027-01-31', title: 'Diagnostik und Therapie des Karpaltunnelsyndroms (S3-Leitlinie, Update 2022)', publisher: 'Deutsche Gesellschaft für Handchirurgie, Deutsche Gesellschaft für Neurochirurgie u. a.',
    registry: 'AWMF 005-003', version: 'Version 2022 von 1/2022', date: 'Überarbeitung 31.01.2022', validity: 'gültig ab 01.02.2022, fünf Jahre; nächste Überprüfung geplant 30.01.2027', status: 'gueltig',
    scope: 'Diagnostik und Therapie des Karpaltunnelsyndroms.',
    url: 'https://register.awmf.org/assets/guidelines/005-003l_S3_Diagnostik-Therapie-Karpaltunnelsyndrom-KTS_2022-04_01.pdf', retrievedAt: RETRIEVED, verified: true,
    note: 'Langfassung als PDF abgerufen.'},
  {id: 'dgooc-033-001', title: 'Koxarthrose (S2k-Leitlinie)', publisher: 'DGOOC', registry: 'AWMF 033-001', version: 'nicht abgerufen', date: 'nicht abgerufen', validity: 'nicht abgerufen (Dateinamen in Suchergebnissen tragen den Zusatz „abgelaufen“)', status: 'nicht_abgerufen',
    scope: 'Koxarthrose.', url: 'https://register.awmf.org/assets/guidelines/033-001l_S2k_Koxarthrose_2019-07_1-abgelaufen.pdf', retrievedAt: null, verified: false,
    note: 'Nicht abgerufen; nur Suchergebnis. Nicht verwendet.'},
  // Runde 7 (abgerufen am 18.11.2026, docs/R7-QUELLEN.md).
  {id: 'dgou-187-020', validUntil: '2027-04-14', title: 'Schultersteife (S2e-Leitlinie)', publisher: 'DGOU und D-A-CH Vereinigung für Schulter- und Ellenbogenchirurgie (DVSE)',
    registry: 'AWMF 187-020', version: '1.0 (15.03.2022)', date: '15.03.2022', validity: 'gültig 15.04.2022 bis 14.04.2027 (S. 46)', status: 'gueltig',
    scope: 'Primäre und sekundäre Schultersteife bei Erwachsenen; gehäuft zwischen 40 und 60 Jahren (S. 6). Keine ausdrückliche Altersgrenze.',
    url: 'https://register.awmf.org/assets/guidelines/187-020l_S2e_Schultersteife_2022-07.pdf', retrievedAt: '2026-11-18', verified: true,
    note: 'Langfassung als PDF abgerufen; kein Vermerk zu Urheberrecht oder Nutzung gefunden – Nutzungsrecht für Kurzparaphrasen mit der DGOU zu klären.'},
  {id: 'esska-2019-meniskus-trauma', title: 'Management of traumatic meniscus tears: the 2019 ESSKA meniscus consensus', publisher: 'European Society of Sports Traumatology, Knee Surgery and Arthroscopy (ESSKA); Kopf et al., Knee Surg Sports Traumatol Arthrosc 28(4):1177–1194',
    registry: 'DOI 10.1007/s00167-020-05847-3 (PMC7148286)', version: 'Konsens 2019', date: 'veröffentlicht 2020', validity: 'ohne Gültigkeitsangabe (Konsens); Wiedervorlage fachlich festzulegen', status: 'gueltig',
    scope: 'Traumatischer Meniskusriss: akuter Beginn nach ausreichendem Trauma (Frage 1); internationaler Konsens, kein deutscher Versorgungsstandard.',
    url: 'https://www.ebi.ac.uk/europepmc/webservices/rest/PMC7148286/fullTextXML', retrievedAt: '2026-11-18', verified: true,
    license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', copyright: '© The Author(s) 2020',
    attribution: 'Kopf S, Beaufils P, Hirschmann MT, Rotigliano N, Ollivier M, Pereira H, Verdonk R, Darabos N, Ntagiopoulos P, Dejour D, Seil R, Becker R. Management of traumatic meniscus tears: the 2019 ESSKA meniscus consensus. Knee Surg Sports Traumatol Arthrosc. 2020;28(4):1177–1194. https://doi.org/10.1007/s00167-020-05847-3',
    changes: 'Einzelne Aussagen ins Deutsche übertragen, frei paraphrasiert und gekürzt, Portalangaben zugeordnet. Nicht von den Urhebern geprüft oder gebilligt.',
    note: 'Volltext über die Europe-PMC-Schnittstelle abgerufen; PMC-Webseite zeigte ein reCAPTCHA. Endseite 1194 laut R7/Europe-PMC-Zusammenfassung, im XML ohne lpage (docs/R8-QUELLEN.md).'},
  {id: 'esska-2016-meniskus-degen', title: 'Surgical management of degenerative meniscus lesions: the 2016 ESSKA meniscus consensus', publisher: 'European Society of Sports Traumatology, Knee Surgery and Arthroscopy (ESSKA); Beaufils et al., Knee Surg Sports Traumatol Arthrosc 25(2):335–346',
    registry: 'DOI 10.1007/s00167-016-4407-4 (PMC5331096)', version: 'Konsens 2016', date: '16.02.2017 (online)', validity: 'ohne Gültigkeitsangabe (Konsens); fast 10 Jahre alt, Wiedervorlage fachlich festzulegen', status: 'gueltig',
    scope: 'Degenerative Meniskusläsion ohne Knietrauma bei Personen über 35 Jahre; Sportler und junge Personen ausgeschlossen (Methoden). Nur als Kontext-Beleg zur Abgrenzung verwendet.',
    url: 'https://www.ebi.ac.uk/europepmc/webservices/rest/PMC5331096/fullTextXML', retrievedAt: '2026-11-18', verified: true,
    license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', copyright: '© The Author(s) 2017',
    attribution: 'Beaufils P, Becker R, Kopf S, Englund M, Verdonk R, Ollivier M, Seil R. Surgical management of degenerative meniscus lesions: the 2016 ESSKA meniscus consensus. Knee Surg Sports Traumatol Arthrosc. 2017;25(2):335–346. https://doi.org/10.1007/s00167-016-4407-4',
    changes: 'Einzelne Aussagen ins Deutsche übertragen, frei paraphrasiert und gekürzt, Portalangaben zugeordnet. Nicht von den Urhebern geprüft oder gebilligt.',
    note: 'Volltext über die Europe-PMC-Schnittstelle abgerufen (docs/R7-QUELLEN.md); Endseite 346 laut R7/Europe-PMC-Zusammenfassung, im XML ohne lpage.'},
  {id: 'dgou-033-048', title: 'Konservative, operative und rehabilitative Versorgung bei Bandscheibenvorfällen mit radikulärer Symptomatik (S2k)', publisher: 'DGOU', registry: 'AWMF 033-048', version: 'nicht abgerufen', date: 'nicht abgerufen', validity: 'nicht abgerufen', status: 'nicht_abgerufen',
    scope: 'Lumbaler Bandscheibenvorfall mit radikulärer Symptomatik.', url: 'https://register.awmf.org/assets/guidelines/033-048l_S2k_Konservative-operative_rehabilitative-Versorgung-Bandscheibenvorfall-radikulae_2021-06_01.pdf', retrievedAt: null, verified: false,
    note: 'Viermal HTTP 500. Nicht verwendet.'}
];

const ENTRIES = [
  // ------------------------------------------------------------------ Knie
  // Runde 8 (R8-QUELLEN E1): nur aus DGOU 187-050 (Langfassung), ohne NICE – keine Altersschwelle, keine Dauer der Morgensteifigkeit.
  // Tragend (requiresAny) sind nur Kriterien ohne KI-Zuordnung (F11). KI-Entwurf, ärztliche Freigabe ausstehend.
  // R10-Review DR10-2 (Anker-Effekt): Belastungs- oder Bewegungsschmerz allein ist unspezifisch. Ohne Anlaufschmerz trägt er erst ab 40 Jahren
  // (requiresAnyOf, KI-Festlegung nach 187-050: Arthrose im höheren Lebensalter häufiger, S. 48).
  // R10-Review F2-2 (Schleife 2): Die Grenze ist eine KI-Festlegung (basis ki-vorschlag); der Satz zum Laufen (S. 66) ist kein Beleg dafür und entfällt.
  // Ausnahme (KI-Festlegung, Entwurf): nach Knie-OP bzw. früherem Unfall an der Stelle trägt Belastungs- oder Bewegungsschmerz auch unter 40 Jahren
  // (Gonarthrose als Unfallfolge, 2.2.1 und Statement 4, S. 63 – Fundstelle steht schon im Eintrag). Ärztliche Freigabe ausstehend.
  {id: 'knie-arthrose', label: 'Arthrose des Kniegelenks – mögliche Erklärung (zu prüfen)', region: 'Knie', role: 'erklaerung', requiresAny: ['belastung', 'bewegung', 'anlauf'],
    requiresAnyOf: [['anlauf'], ['belastung', 'ab-40'], ['bewegung', 'ab-40'], ['belastung', 'vorschaden'], ['bewegung', 'vorschaden']],
    requiresAnyOfReason: 'Belastungs- bzw. Bewegungsschmerz allein unter 40 Jahren, ohne Anlaufschmerz und ohne frühere Knie-OP bzw. Metall an der Stelle (KI-Festlegung nach 187-050, ärztliche Freigabe ausstehend)',
    requiresAnyOfReasonUnknown: 'Belastungs- bzw. Bewegungsschmerz ohne Anlaufschmerz bei unbekanntem Alter (KI-Festlegung nach 187-050, ärztliche Freigabe ausstehend)',
    // M8-15: „anziehen“ ist am Knie nicht wählbar und daher nicht tragend; bei frischer Verletzung an der Stelle nicht unter den Erklärungen.
    hideAfterFreshInjury: true,
    approval: 'ausstehend', approvalNote: 'KI-Entwurf R8, ärztliche Freigabe vor Patientenbetrieb ausstehend',
    scope: 'Gonarthrose laut DGOU 187-050; Verdacht vor allem aus gezielter Anamnese und Untersuchung; Diagnosestellung mit Röntgen (Empfehlung 10a, Röntgen „essenziell für die Diagnosesicherung“). Keine Altersschwelle und keine Dauer der Morgensteifigkeit in der Quelle.',
    criteria: [
      {id: 'belastung', kind: 'for', text: 'Schmerz bei Belastung gehört zu den Leitsymptomen.', test: {field: 'concern.triggers', includesAny: ['belastung']}},
      {id: 'nach-belastung', kind: 'for', basis: 'ki-vorschlag', text: 'Beschwerden erst nach Belastung (KI-Zuordnung; die Leitlinie beschreibt nach Überbelastung Schmerzen über Stunden bis 1–2 Tage).', test: {field: 'concern.triggers', includesAny: ['nach_belastung']}},
      {id: 'bewegung', kind: 'for', text: 'Schmerz bei Bewegung gehört zu den Leitsymptomen.', test: {field: 'concern.triggers', includesAny: ['bewegung']}},
      // Runde 10: Anlaufschmerz aus dem Knie-Muster (Z-KN, Kern) oder aus den Auslösern.
      {id: 'anlauf', kind: 'for', text: 'Anlaufschmerz gehört zu den Leitsymptomen.', test: {any: [{field: 'concern.kneePattern', includesAny: ['anlauf']}, {field: 'concern.triggers', includesAny: ['anlaufen']}]}},
      {id: 'ruhe-nacht', kind: 'kontext', text: 'Auch Ruhe- und Nachtschmerz nennt die Leitlinie unter den Leitsymptomen. Dass dies zugleich Anlass ist, andere Ursachen abzugrenzen, steht dort nicht (KI-Zuordnung, ärztlich zu prüfen).', test: {field: 'concern.triggers', includesAny: ['ruhe', 'nachts']}},
      // Runde 10 (Analyse 5.4): am Knie nicht wählbar – erscheint nicht als „fehlt“ (im Gespräch erfragen).
      {id: 'anziehen', kind: 'for', hideMissing: true, text: 'Mühe beim An- und Auskleiden nennt die Leitlinie als Beispiel für eine Funktionsstörung.', test: {field: 'concern.activities', activity: 'anziehen', statusIn: ['schwerer', 'nicht_moeglich']}},
      {id: 'gehen', kind: 'for', basis: 'ki-vorschlag', text: 'Gehen fällt schwerer (KI-Zuordnung zu Bewegungseinschränkung bzw. Schongang).', test: {field: 'concern.activities', activity: 'gehen', statusIn: ['schwerer', 'nicht_moeglich']}},
      {id: 'treppe', kind: 'for', basis: 'ki-vorschlag', text: 'Treppensteigen fällt schwerer (KI-Zuordnung zu Bewegungseinschränkung bzw. Funktionsstörung).', test: {field: 'concern.activities', activity: 'treppe', statusIn: ['schwerer', 'nicht_moeglich']}},
      {id: 'aktiviert', kind: 'kontext', text: 'Rötung oder Wärme kommt in entzündlichen Phasen (aktivierte Arthrose) vor; Infektion und rheumatische Entzündung sind abzugrenzen.', test: {field: 'concern.observations', includesAny: ['rot_warm']}},
      {id: 'schwellung', kind: 'kontext', text: 'Schwellung oder Erguss kommt bei aktivierter Arthrose vor; Sonografie, gegebenenfalls Punktion erwägen.', test: {field: 'concern.observations', includesAny: ['schwellung']}},
      {id: 'fieber', kind: 'against', basis: 'ki-vorschlag', text: 'Fieber: eine Infektion als Differenzialdiagnose vorrangig klären (KI-Zuordnung).', test: {field: 'concern.urgentSigns', includesAny: ['fieber']}},
      {id: 'unfall', kind: 'kontext', text: 'Nach einem Unfall kann Bildgebung zur Differenzialdiagnose erforderlich sein (die Leitlinie nennt ein vorangegangenes Trauma als Beispiel); eine frühere Knieverletzung ist zugleich Risikofaktor.', test: {field: 'identity.accident', in: ['ja', 'anderer']}},
      {id: 'ab-40', kind: 'kontext', basis: 'ki-vorschlag', text: 'Ab 40 Jahren (Grenze als KI-Festlegung; die Quelle nennt Arthrose im höheren Lebensalter häufiger).', test: {field: 'age', min: 40}},
      // R10-Review F3-2/F3-3 (Schleife 3): nur frühere OP bzw. Metall an der Stelle – nicht das künstliche Gelenk (dort gibt es keine Gonarthrose mehr) und
      // nicht ein Unfall vor mehr als 6 Wochen (posttraumatische Arthrose entsteht über Jahre; der frühere Unfall bleibt Kontext im Kriterium „unfall“).
      {id: 'vorschaden', kind: 'kontext', basis: 'ki-vorschlag', text: 'Frühere Knie-OP bzw. Metall an der Stelle (KI-Zuordnung; die Quelle beschreibt Gonarthrose als Folge früherer Schäden).', test: {field: 'concern.siteSurgery', includesAny: ['operiert', 'metall']}},
      // R10-Review F3-2: künstliches Gelenk an der Stelle – Eintrag gilt für das eigene Gelenk (Ausschluss mit Grund; Hinweis „Beschwerden nach Gelenkersatz“).
      {id: 'prothese', kind: 'against', excludes: true, basis: 'ki-vorschlag', text: PROSTHESIS_TEXT, test: PROSTHESIS_TEST},
      {id: 'alter', kind: 'kontext', text: 'Arthrose (alle Gelenke) ist im höheren Alter häufiger, ab 65 Jahren betrifft sie knapp die Hälfte der Frauen und knapp ein Drittel der Männer; bei Älteren passen Röntgenveränderungen oft nicht ausreichend zu den Beschwerden.', test: {field: 'age', min: 65}},
      {id: 'wechselnd', kind: 'kontext', basis: 'ki-vorschlag', text: 'Wechselnder Verlauf (KI-Zuordnung; die Leitlinie beschreibt entzündliche und nicht entzündliche Phasen).', test: {field: 'concern.course', equals: 'wechselnd'}},
      {id: 'steif', kind: 'kontext', basis: 'ki-vorschlag', text: 'Das Gelenk wird steifer (KI-Zuordnung; die Patientenleitlinie nennt Steifigkeit ohne Tageszeit- und Dauerangabe).', test: {field: 'concern.observations', includesAny: ['steif_morgens']}}
    ],
    clarify: [
      'Anamnese, Untersuchung und Röntgen zusammen bewerten; für die Erstversorgung kann zunächst auf Bildgebung verzichtet werden (Empfehlung 10).',
      'Untersuchung strukturiert dokumentieren: Gangbild, Erguss oder Bakerzyste, Überwärmung, Beweglichkeit nach der Neutral-Null-Methode, Bandstabilität, Meniskuszeichen, Beinachse im Stehen.',
      'Bildgebung nur, wenn zur Differenzialdiagnose erforderlich, z. B. nach Trauma, bei untypischen Beschwerden oder ungewöhnlichem Verlauf; bei Verdacht auf primär entzündliche Ursache an Punktion mit Synovialanalyse denken.',
      'Differenzialdiagnosen u. a. Meniskusschaden, Bakerzyste, Wirbelsäulenursache, Insertionstendinose, Osteonekrose; seltener Arthritis, Gicht, Gefäßerkrankung, Infektion, CRPS, Tumor.',
      'Zusammenhang mit früherer Knieverletzung prüfen (Arbeits-, Wege- oder anderer gesetzlich versicherter Unfall); Gonarthrose ist Berufskrankheit Nr. 2112 (Anzeigepflicht bei begründetem Verdacht).'
    ],
    // R10-Review DR10-4: Untersuchungsschritte mit Fundstelle (Langfassung 2.3.3, PDF-Seiten; gedruckt = PDF − 3).
    checks: [
      {text: 'Gangbild, Inspektion im Seitenvergleich', locator: '2.3.3 Körperliche Untersuchung, PDF S. 71'},
      {text: 'Erguss (tanzende Patella), Bakerzyste, Überwärmung', locator: '2.3.3, PDF S. 71–72'},
      {text: 'Beweglichkeit nach Neutral-Null-Methode, Streck- und Beugehemmung', locator: '2.3.3, PDF S. 72–73'},
      {text: 'Druckschmerz an Gelenkspalt und Epikondylen', locator: '2.3.3, PDF S. 72'},
      {text: 'Bandstabilität und Meniskuszeichen', locator: '2.3.3, PDF S. 72–73'},
      {text: 'Beinachse im Stehen (Varus, Valgus)', locator: '2.3.3, PDF S. 72'}
    ],
    missingFields: ['concern.triggers', 'concern.activities', 'concern.observations', 'concern.course', 'identity.accident', 'identity.birthDate'],
    sources: [{sourceId: 'dgou-187-050', locator: 'Langfassung, PDF-Seiten (gedruckt = PDF − 3): Kap. 2 Allgemeines (S. 47–48), 2.1.1 Epidemiologie (S. 48), 2.2.1 Gonarthrose als Unfallfolge und Statement 4 (S. 63), Auswirkungen sportlicher Belastungen (S. 66), Empfehlung 10 (S. 71), 2.3.3 Körperliche Untersuchung mit Leitsymptomen und Differenzialdiagnosen (S. 71–73), 2.3.5 Apparative Diagnostik mit Tabelle 4 (S. 76–77); Patientenleitlinie S. 7'}]},
  // Runde 8 (R8-QUELLEN E2): Teilersatz für das gesperrte knie-atypisch, nur aus 187-050. Tragend nur rot-warm und unfall (keine KI-Zuordnung).
  // R10-Review F2-12 (Schleife 2): Schwellung trägt ebenfalls (Kriterium mit Beleg 187-050 stand schon im Eintrag).
  {id: 'knie-abklaeren', label: 'Gerötetes, warmes oder geschwollenes Knie bzw. Knie nach Unfall – andere oder zusätzliche Ursache abklären', region: 'Knie', role: 'abklaeren', requiresAny: ['rot-warm', 'schwellung', 'unfall'],
    approval: 'ausstehend', approvalNote: 'KI-Entwurf R8, ärztliche Freigabe vor Patientenbetrieb ausstehend',
    scope: 'Hinweis auf Angaben, bei denen 187-050 eine Abgrenzung (Labor, Punktion, Bildgebung) vorsieht; keine eigene Diagnose.',
    criteria: [
      {id: 'rot-warm', kind: 'for', text: 'Rötung oder Überwärmung: Serologie (Labor) und gegebenenfalls Punktion zur Abgrenzung von Infektion oder rheumatischer Entzündung.', test: {field: 'concern.observations', includesAny: ['rot_warm']}},
      {id: 'schwellung', kind: 'for', text: 'Schwellung: als mögliche Diagnostik Sonografie, gegebenenfalls Punktion.', test: {field: 'concern.observations', includesAny: ['schwellung']}},
      {id: 'fieber', kind: 'for', basis: 'ki-vorschlag', text: 'Fieber: Infektion abgrenzen (KI-Zuordnung; die Leitlinie nennt Infektionen unter den selteneren Differenzialdiagnosen).', test: {field: 'concern.urgentSigns', includesAny: ['fieber']}},
      {id: 'unfall', kind: 'for', text: 'Nach einem Unfall kann Bildgebung zur Differenzialdiagnose erforderlich sein (die Leitlinie nennt ein vorangegangenes Trauma als Beispiel).', test: {field: 'identity.accident', in: ['ja', 'anderer']}},
      {id: 'verlauf', kind: 'for', basis: 'ki-vorschlag', text: 'Verschlechterung seit Beginn (KI-Zuordnung zu „ungewöhnlichem Krankheitsverlauf“; Tempo ärztlich klären).', test: {field: 'concern.course', equals: 'schlechter'}}
    ],
    clarify: [
      'Überwärmung, Rötung, Erguss untersuchen; bei Verdacht auf primär entzündliche Ursache Punktion mit Synovialanalyse erwägen.',
      'Unfallhergang und Zeitpunkt; Bildgebung, wenn zur Differenzialdiagnose erforderlich.'
    ],
    checks: [
      {text: 'Überwärmung, Rötung, Schwellung, Erguss (tanzende Patella)', locator: '2.3.3 Körperliche Untersuchung, PDF S. 71–72'},
      {text: 'Beweglichkeit, Streck- und Beugehemmung', locator: '2.3.3, PDF S. 72–73'},
      {text: 'Bandstabilität und Meniskuszeichen', locator: '2.3.3, PDF S. 72–73'}
    ],
    missingFields: ['concern.observations', 'identity.accident', 'concern.course'],
    sources: [{sourceId: 'dgou-187-050', locator: 'Langfassung, PDF-Seiten (gedruckt = PDF − 3): Kap. 2 Allgemeines (S. 47), 2.3.3 Körperliche Untersuchung (S. 71–72), Differenzialdiagnosen (S. 73), 2.3.5 Apparative Diagnostik (S. 76–77) mit Tabelle 4 (S. 77)'}]},
  // Runde 8 (fachliches KI-Review M8-16): NICE-gestützte Einträge nur als Platzhalter ohne Kriterien-, Geltungs- und Klärungstexte
  // (Nutzungsbedingungen 18.2/18.3, Zustimmung ausstehend); der Inhalt wird weder gespeichert noch an den Browser ausgeliefert.
  {id: 'knie-atypisch', label: 'Weitere Abklärung bei Knieschmerz (gesperrt, Quelle nicht nutzbar)', region: 'Knie', minAge: 16, role: 'abklaeren', blocked: 'NICE 18.2/18.3, Zustimmung ausstehend',
    criteria: [], clarify: [], missingFields: [], sources: [{sourceId: 'nice-ng226', locator: 'nicht ausgeliefert'}]},

  // ------------------------------------------------------------------ Hüfte
  // M8-16: Platzhalter (siehe oben).
  {id: 'huefte-arthrose', label: 'Arthrose des Hüftgelenks (Eintrag gesperrt, Quelle nicht nutzbar)', region: 'Hüfte', minAge: 16, role: 'erklaerung', blocked: 'NICE 18.2/18.3, Zustimmung ausstehend',
    criteria: [], clarify: [], missingFields: [], sources: [{sourceId: 'nice-ng226', locator: 'nicht ausgeliefert'}]},
  {id: 'huefte-atypisch', label: 'Weitere Abklärung bei Hüftschmerz (gesperrt, Quelle nicht nutzbar)', region: 'Hüfte', minAge: 16, role: 'abklaeren', blocked: 'NICE 18.2/18.3, Zustimmung ausstehend',
    criteria: [], clarify: [], missingFields: [], sources: [{sourceId: 'nice-ng226', locator: 'nicht ausgeliefert'}]},

  // ------------------------------------------------------------------ Schulter
  // Runde 10: bei frischer Verletzung an der Stelle nicht unter den Erklärungen (Quelle: Unfall passt nicht zur typischen Anamnese).
  {id: 'schulter-impingement', label: 'Subakromiales Impingement (Verdacht)', region: 'Schulter', hideAfterFreshInjury: true, approval: 'ausstehend', approvalNote: 'KI-Entwurf R10 (docs/R10-SPEZIFIKATION.md, Entscheidung 5), ärztliche Freigabe vor Patientenbetrieb ausstehend',
    scope: 'Mechanisches (Outlet-)Impingement; Quelle gültig bis 20.11.2026, danach neu prüfen.',
    criteria: [
      {id: 'ueberkopf', kind: 'for', text: 'Beschwerden beim Heben des Arms über die Horizontale bzw. bei Überkopfarbeit.', test: {field: 'concern.activities', activity: 'ueberkopf', statusIn: ['schwerer', 'nicht_moeglich']}},
      {id: 'beginn', kind: 'for', text: 'Schleichender Beginn ohne bestimmtes Ereignis ist typisch.', test: {field: 'concern.onset', equals: 'allmaehlich'}},
      {id: 'ort', kind: 'for', text: 'Beschwerden eher vorne bzw. außen an der Schulter (andere Stellen schließt die Quelle nicht aus).', test: {field: 'location', region: 'Schulter', aspectIn: ['vorne', 'aussen']}},
      {id: 'belastung', kind: 'for', text: 'Beschwerden bei Anstrengung im Alltag oder beim Sport.', test: {field: 'concern.triggers', includesAny: ['belastung']}},
      {id: 'trauma', kind: 'against', text: 'Ein Unfall als Auslöser passt nicht zur typischen Anamnese ohne Trauma.', test: {field: 'identity.accident', in: ['ja', 'anderer']}},
      // Runde 10: Schulterblatt ist nicht das Schultergelenk (Typfall S5) – Ausschluss mit Grund (KI-Zuordnung).
      {id: 'schulterblatt', kind: 'against', excludes: true, basis: 'ki-vorschlag', text: 'Markiert ist das Schulterblatt, nicht das Schultergelenk (KI-Zuordnung; Nacken und Schulterblattregion ärztlich mitbeurteilen).', test: {field: 'location', region: 'Schulter', zoneIn: ['schulterblatt']}},
      // R10-Review F3-2/F3-7 (Schleife 3): künstliches Gelenk schließt aus; Beginn seit heute/gestern spricht dagegen (Quelle 4.1/4.2: schleichender Beginn).
      {id: 'prothese', kind: 'against', excludes: true, basis: 'ki-vorschlag', text: PROSTHESIS_TEXT, test: PROSTHESIS_TEST},
      {id: 'frisch', kind: 'against', basis: 'ki-vorschlag', text: 'Beschwerden erst seit heute oder gestern – die Quelle beschreibt einen schleichenden Beginn ohne bestimmtes Ereignis (KI-Zuordnung).', test: {field: 'concern.since', in: ['heute_gestern']}}
    ],
    clarify: [
      'Schmerzhafter Bogen etwa zwischen 70° und 120° Abduktion; Neer-Test, Hawkins-Kennedy-Test.',
      'Aktive und passive Beweglichkeit unterscheiden (Neutral-Null-Methode).',
      'Halswirbelsäule einschließlich möglicher Radikulopathie mitbeurteilen; Schwellung, Rötung, Überwärmung prüfen.'
    ],
    checks: [
      {text: 'Subakromialer Painful Arc', locator: '5.1.1 Spezielle Tests (S. 12)'},
      {text: 'Neer-Test, Hawkins-Kennedy-Test', locator: '5.1.1 Spezielle Tests (S. 12)'},
      {text: 'Aktive und passive Beweglichkeit unterscheiden (Neutral-Null-Methode, Nacken- und Schürzengriff)', locator: '5.1.1 Bewegungsprüfung (S. 12)'},
      {text: 'Druckschmerz an Akromion, AC-Gelenk, Tuberculum majus/minus, Bizepssulcus', locator: '5.1.1 Palpation (S. 12)'},
      {text: 'Halswirbelsäule mitbeurteilen (einschließlich Radikulopathie)', locator: '5.1.1 Allgemeine Untersuchung (S. 12)'},
      {text: 'Schwellung, Rötung, Überwärmung; Durchblutung, Motorik, Sensibilität', locator: '5.1.1 Allgemeine Untersuchung (S. 12)'}
    ],
    missingFields: ['concern.activities', 'concern.onset', 'concern.locations', 'concern.triggers', 'identity.accident'],
    sources: [{sourceId: 'dvse-033-056', locator: 'Abschnitte 4.1 Anamnese und 4.2 Symptome (S. 10–11), 5.1.1 Klinische Untersuchungen (S. 12)'}]},
  {id: 'schulter-rm-trauma', role: 'abklaeren', requires: ['trauma'], approval: 'ausstehend', approvalNote: 'KI-Entwurf R10 (docs/R10-SPEZIFIKATION.md, Entscheidung 5), ärztliche Freigabe vor Patientenbetrieb ausstehend', label: 'Rotatorenmanschettenläsion nach Unfall (abzuklären)', region: 'Schulter',
    scope: 'Unfallbedingte Rupturen; die Leitlinie unterscheidet akute von „akut auf chronischen“ Läsionen. Degenerative Läsionen sind ohne Angabe zur Kraft nicht abbildbar.',
    criteria: [
      {id: 'trauma', kind: 'for', text: 'Unfall als möglicher Verletzungsmechanismus (Sturz, Auffangen einer Last, Luxation).', test: {field: 'identity.accident', in: ['ja', 'anderer']}},
      {id: 'beginn', kind: 'for', basis: 'ki-vorschlag', text: 'Plötzlicher Beginn (KI-Zuordnung; die Leitlinie fragt den Schmerzbeginn ab und teilt nach Dauer ein: akut unter 6 Wochen, subakut, chronisch).', test: {field: 'concern.onset', equals: 'ploetzlich'}},
      // Runde 10 (U-8): Kraftminderung (Kern) – die Leitlinie nennt sie in der Anamnese (4.1).
      {id: 'kraft', kind: 'for', text: 'Kraftminderung gehört zu den Angaben der Anamnese bei Rotatorenmanschettenläsion.', test: {field: 'concern.observations', includesAny: ['kraft_weniger']}},
      {id: 'halten', kind: 'for', basis: 'ki-vorschlag', text: 'Arm lässt sich heben, aber nicht oben halten (KI-Zuordnung zur Kraftminderung).', test: {field: 'concern.shoulderPattern', includesAny: ['nicht_halten']}}
    ],
    clarify: [
      'Unfallmechanismus, Stellung des Arms, Unfallzeitpunkt, innere oder äußere Ursache.',
      'Kraftminderung, bewegungsabhängiger Schmerz, Ruhe- und Nachtschmerz (lageabhängig), Bewegungseinschränkung, neurologische Symptome.',
      'Voroperationen und Vorschäden; Beruf und Überkopfbelastung.',
      'Akute traumatische Rotatorenmanschettenläsionen sind laut Leitlinie eher selten; akut und „akut auf chronisch“ unterscheiden (PDF S. 34).'
    ],
    // Runde 10 (Analyse 5.4): Unfalldatum nicht mehr als „fehlt“ – der Zeitpunkt an der Stelle (U3) deckt es.
    checks: [
      {text: 'Aktive und passive Beweglichkeit im Seitenvergleich; schmerz- oder kraftbedingt eingeschränkt?', locator: '4.2 c) Bewegungsprüfung (PDF S. 23)'},
      {text: 'Supraspinatus: Jobe-Test, Drop-Arm-Test, 0°-Abduktionstest', locator: '4.2 d) Kraftprüfung (PDF S. 24)'},
      {text: 'Infraspinatus: Außenrotation gegen Widerstand, ARO-Lag-Sign, Hornblower-Zeichen', locator: '4.2 d) Kraftprüfung (PDF S. 24)'},
      {text: 'Subscapularis: Lift-off-, Belly-Press-, Bear-Hug-Test, IRO-Lag-Sign', locator: '4.2 d) Kraftprüfung (PDF S. 24)'},
      {text: 'Druckschmerz an Tuberculum majus/minus, Sulcus bicipitalis, AC-Gelenk', locator: '4.2 b) Palpation (PDF S. 23)'},
      {text: 'Periphere Durchblutung, Motorik und Sensibilität', locator: '4.2 e) Allgemeine Untersuchung (PDF S. 24)'}
    ],
    missingFields: ['identity.accident', 'concern.onset', 'concern.activities'],
    sources: [{sourceId: 'dgou-187-055', locator: 'Ätiologie „Trauma“ (PDF S. 13), 4.1 Anamnese (PDF S. 22), 4.2 Klinische Untersuchung (PDF S. 22–24), Hinweis akut/„akut auf chronisch“ (PDF S. 34)'}]},

  // ------------------------------------------------------------------ Rücken
  {id: 'ruecken-nicht-spezifisch', label: 'Nicht-spezifischer Kreuzschmerz (Arbeitsbegriff; spezifische Ursachen ausschließen)', region: 'Rücken',
    scope: 'Akuter Kreuzschmerz ohne eindeutige Hinweise auf eine spezifische Ursache. Die NVL (nvl-007) ist abgelaufen und in Überarbeitung und wird deshalb nicht als Beleg genutzt.',
    criteria: [
      {id: 'ort', kind: 'for', text: 'Beschwerden im unteren Rücken (Kreuz).', test: {field: 'location', region: 'Rücken', aspectIn: ['unten']}},
      {id: 'kurz', kind: 'kontext', text: 'Zeitfenster laut Präambel 187-059: In den ersten zwei bis drei Wochen gilt das Vorgehen bei nicht-spezifischem Kreuzschmerz (Verweis auf die abgelaufene NVL).', test: {field: 'concern.since', in: ['heute_gestern', 'tage']}},
      {id: 'warnangaben', kind: 'against', text: 'Angaben, bei denen andere Ursachen erwogen werden sollen (Red Flags; ärztlich zu prüfen).', test: {field: 'concern.backSigns', includesAny: RED_FLAG_ANSWERS}},
      {id: 'bein', kind: 'against', basis: 'ki-vorschlag', text: 'Beinausstrahlung: radikulär oder pseudoradikulär ärztlich klären (KI-Vorschlag ohne eindeutigen Beleg).', test: {field: 'radiation', zoneIn: LEG_ZONES}},
      {id: 'unfall', kind: 'against', text: 'Unfall als Auslöser: spezifische Ursache ausschließen.', test: {field: 'identity.accident', in: ['ja', 'anderer']}}
    ],
    clarify: [
      'Bei Hinweisen auf eine spezifische Ursache oder ausbleibender Besserung nach dem leitliniengerechten Vorgehen die Leitlinie „Spezifischer Kreuzschmerz“ heranziehen.'
    ],
    missingFields: ['concern.locations', 'concern.since', 'concern.backSigns', 'identity.accident'],
    // M8-16: nur 187-059; die NICE-NG59-Paraphrasen (Klärungstexte) sind entfernt.
    sources: [{sourceId: 'dgou-187-059', locator: 'Kapitel 1 Präambel (S. 11)'}]},
  {id: 'ruecken-radikulaer', role: 'abklaeren', requiresAny: ['bein'], label: 'Radikulärer Beinschmerz – Nervenwurzelkompression abzuklären', region: 'Rücken',
    scope: 'Belegt ist nur die Abgrenzung radikulär vs. pseudoradikulär. Die Leitlinie 033-048 (Bandscheibenvorfall mit radikulärer Symptomatik) war nicht abrufbar.',
    criteria: [
      {id: 'bein', kind: 'for', text: 'Ausstrahlung ins Bein (ob dermatombezogen-radikulär oder pseudoradikulär, ist ärztlich zu klären).', test: {field: 'radiation', zoneIn: LEG_ZONES}},
      {id: 'kribbeln', kind: 'for', basis: 'ki-vorschlag', text: 'Kribbeln oder taubes Gefühl (KI-Zuordnung; die Leitlinie spricht von neurologischem Defizit, das ärztlich festzustellen ist).', test: {field: 'concern.observations', includesAny: ['kribbeln']}},
      {id: 'bein-schlimmer', kind: 'for', basis: 'ki-vorschlag', text: 'Das Bein ist schlimmer als der Rücken (KI-Zuordnung, klinisches Allgemeinwissen; radikulär vs. pseudoradikulär ärztlich klären).', test: {field: 'concern.backLegPattern', equals: 'bein'}}
    ],
    clarify: [
      'Radikulärer Schmerz, besonders mit neurologischem Defizit, spricht für eine Nervenwurzelkompression und gegen ein rein discogenes Lumbalsyndrom (S. 20).',
      'Neurologischen Status erheben (Kraft, Sensibilität, Reflexe).'
    ],
    // Quelle nur Neurostatus; Lasègue, Fersen-/Zehengang und Klopfschmerz ergänzt die Ansicht als klinisches Allgemeinwissen (KI).
    checks: [
      {text: 'Neurologischen Status erheben (Kraft, Sensibilität, Reflexe)', locator: 'Abschnitt 2.2.5 Klinik (S. 20)'},
      {text: 'Lasègue', basis: 'ki'},
      {text: 'Fersen- und Zehengang', basis: 'ki'}
    ],
    missingFields: ['concern.locations', 'concern.observations'],
    sources: [{sourceId: 'dgou-187-059', locator: 'Präambel (S. 11), Abschnitt 2.2.5 Klinik (S. 20)'}]},
  // Runde 10 (Entscheidung 5): tragend ist die Entlastung durch Flexion (Hinsetzen/Vorbeugen) bzw. die Verstärkung bergab (187-059 2.5.5).
  {id: 'ruecken-stenose', label: 'Lumbale Spinalkanalstenose mit Claudicatio spinalis (Verdacht)', region: 'Rücken', requiresAny: ['sitzen', 'bergab'], approval: 'ausstehend', approvalNote: 'KI-Entwurf R10 (docs/R10-SPEZIFIKATION.md, Entscheidung 5), ärztliche Freigabe vor Patientenbetrieb ausstehend',
    scope: 'Zentrale, laterale oder foraminale Stenose; die Diagnose ist klinisch allein nicht zu stellen.',
    criteria: [
      {id: 'gehen', kind: 'for', text: 'Gehen fällt schwerer (Gehstrecke ärztlich erfragen; die Quelle nennt belastungsabhängige Beschwerden mit verkürzter Gehstrecke).', test: {field: 'concern.activities', activity: 'gehen', statusIn: ['schwerer', 'nicht_moeglich']}},
      {id: 'stehen', kind: 'for', text: 'Verschlechterung auch im Stehen (Stehen bringt keine Erleichterung).', test: {field: 'concern.activities', activity: 'stehen', statusIn: ['schwerer', 'nicht_moeglich']}},
      {id: 'bein', kind: 'for', text: 'Ausstrahlung in ein Bein oder beide Beine.', test: {field: 'radiation', zoneIn: LEG_ZONES}},
      // Runde 10 (U-4): auch aus der Gehfrage (V9 „hinsetzen oder nach vorn beugen“).
      {id: 'sitzen', kind: 'for', text: 'Hinsetzen oder Vorbeugen bringt Erleichterung (eigene Angabe des Patienten).', test: {any: [{field: 'concern.walkingStop', equals: 'hinsetzen_vorbeugen'}, {field: 'concern.relief', includesAny: ['sitzen_vorbeugen']}]}},
      {id: 'bergab', kind: 'for', text: 'Verstärkung beim Bergabgehen (eigene Angabe: bergab schwerer).', test: {field: 'concern.downhill', equals: 'bergab'}},
      {id: 'alter', kind: 'kontext', basis: 'ki-vorschlag', text: 'Höheres Alter (die Quelle nennt keine Grenze; 60 Jahre als KI-Zuordnung).', test: {field: 'age', min: 60}},
      // KI-Vorschlag aus dem fachärztlichen KI-Review (MD5-6), ohne abgerufenen Beleg: ausdrücklich gekennzeichnet, fachlich zu prüfen.
      {id: 'akut', kind: 'against', basis: 'ki-vorschlag', text: 'Plötzlicher Beginn passt eher nicht zur langsam entstehenden Stenose (KI-Vorschlag ohne abgerufenen Beleg, fachlich zu prüfen).', test: {field: 'concern.onset', equals: 'ploetzlich'}},
      {id: 'kurz', kind: 'against', basis: 'ki-vorschlag', text: 'Beschwerden erst seit wenigen Tagen (KI-Vorschlag ohne abgerufenen Beleg, fachlich zu prüfen).', test: {field: 'concern.since', in: ['heute_gestern', 'tage']}},
      {id: 'kribbeln', kind: 'for', text: 'Begleitende Missempfindungen oder Taubheit der Beine kommen vor.', test: {field: 'concern.observations', includesAny: ['kribbeln']}}
    ],
    clarify: [
      'Höheres Alter; Verstärkung beim Bergabgehen, Erleichterung bei Flexion (z. B. Radfahren), Zunahme bei Extension.',
      'Vaskuläre Claudicatio intermittens abgrenzen.',
      'Bei Verdacht MRT und gegebenenfalls Röntgen im Stehen; die Diagnose kann nicht allein klinisch gestellt werden.'
    ],
    checks: [
      {text: 'Schmerzzunahme bei Extension, Erleichterung bei Flexion prüfen', locator: 'Abschnitt 2.5.5 Diagnose (S. 31)'},
      {text: 'Allgemeine Wirbelsäulen- und neurologische Untersuchung', locator: 'Abschnitt 2.5.5 Diagnose (S. 31)'},
      {text: 'Vaskuläre Claudicatio intermittens abgrenzen', locator: 'Abschnitt 2.5.5 Diagnose (S. 31–32)'}
    ],
    missingFields: ['concern.activities', 'concern.locations', 'concern.observations', 'identity.birthDate', 'concern.walkingStop'],
    sources: [{sourceId: 'dgou-187-059', locator: 'Abschnitt 2.5.5 Diagnose (S. 31–32), Empfehlung 2.11 (S. 33)'}]},
  // R10-Review F2-10 (Schleife 2, KI-Festlegung, ärztliche Freigabe ausstehend): ab 45 Jahren nur, wenn der Beginn vor 45 erfragt ist (Zielgruppe der Quelle).
  {id: 'ruecken-axspa', requiresAny: ['steif', 'zeit', 'bewegung'], ageGate: {min: 45, requires: 'beginn-frueh', reason: 'ab dem 45. Lebensjahr: Beginn der ersten Rückenschmerzen vor dem 45. Lebensjahr nicht angegeben (Zielgruppe der Quelle; KI-Festlegung, ärztliche Freigabe ausstehend)'}, approval: 'ausstehend', approvalNote: 'KI-Entwurf R10 (docs/R10-SPEZIFIKATION.md, Entscheidung 5), ärztliche Freigabe vor Patientenbetrieb ausstehend', label: 'Axiale Spondyloarthritis – entzündlicher Rückenschmerz (Verdacht)', region: 'Rücken',
    scope: 'Chronischer, tiefsitzender Kreuzschmerz mit Beginn vor dem 45. Lebensjahr.',
    criteria: [
      {id: 'alter', kind: 'kontext', text: 'Zielgruppe der Empfehlung: Beschwerdebeginn vor dem 45. Lebensjahr (hier nur das aktuelle Alter bekannt).', test: {field: 'age', max: 44}},
      {id: 'chronisch', kind: 'kontext', text: 'Zielgruppe der Empfehlung: chronischer Rückenschmerz.', test: {field: 'concern.since', in: ['monate', 'laenger']}},
      {id: 'langsam', kind: 'for', text: 'Meist langsame Entwicklung.', test: {field: 'concern.onset', equals: 'allmaehlich'}},
      {id: 'steif', kind: 'for', text: 'Länger anhaltende Morgensteifigkeit (Patientenangabe: mehr als eine halbe Stunde).', test: {field: 'concern.stiffnessDuration', equals: 'lang'}},
      {id: 'zeit', kind: 'for', text: 'Schmerz in der Nacht (nächtliches Erwachen ärztlich erfragen).', test: {field: 'concern.triggers', includesAny: ['nachts']}},
      {id: 'bewegung', kind: 'for', text: 'Besserung durch Bewegung.', test: {field: 'concern.relief', includesAny: ['bewegung']}},
      {id: 'ruhe', kind: 'against', text: 'Besserung durch Ruhe widerspricht einem Merkmal des entzündlichen Rückenschmerzes (dort: keine Besserung durch Ruhe).', test: {field: 'concern.relief', includesAny: ['ruhe']}},
      // Runde 10 (Analyse Lücke 9): Geltungsbereich chronisch und Beginn vor 45 als Ausschluss (excludes), Begleitzeichen aus 2.3.5 (U-10, U-11).
      {id: 'kurz', kind: 'against', excludes: true, text: 'Beschwerden erst seit Tagen oder Wochen – die Empfehlung gilt für chronischen Rückenschmerz.', test: {field: 'concern.since', in: ['heute_gestern', 'tage', 'wochen']}},
      {id: 'beginn-spaet', kind: 'against', excludes: true, text: 'Erste Rückenschmerzen ab dem 45. Lebensjahr – die Empfehlung gilt für einen Beginn vor dem 45. Lebensjahr.', test: {field: 'concern.backOnsetAge', equals: 'ab_45'}},
      {id: 'beginn-frueh', kind: 'kontext', text: 'Erste Rückenschmerzen vor dem 45. Lebensjahr (eigene Angabe).', test: {field: 'concern.backOnsetAge', in: ['unter_30', '30_44']}},
      {id: 'begleit', kind: 'for', text: 'Begleitzeichen laut Patient (Schuppenflechte, Darmentzündung, Regenbogenhautentzündung, wechselseitiger Gesäßschmerz, auch in der Familie).', test: {field: 'concern.inflammatoryContext', includesAny: ['psoriasis', 'darm', 'auge', 'gesaess_wechselnd']}}
    ],
    clarify: [
      'Wechselseitiger Gesäßschmerz, periphere Arthritis oder Enthesitis, Uveitis, Psoriasis, chronisch entzündliche Darmerkrankung, familiäre Belastung.',
      'Bei Verdacht rheumatologische Vorstellung erwägen (Empfehlung 2.9); Bildgebung der Iliosakralgelenke statt der LWS.'
    ],
    checks: [
      {text: 'Periphere Gelenke und Sehnenansätze (Arthritis, Enthesitis)', locator: 'Abschnitt 2.3.5 Klinik (S. 24)'}
    ],
    missingFields: ['identity.birthDate', 'concern.since', 'concern.observations', 'concern.triggers', 'concern.relief'],
    sources: [{sourceId: 'dgou-187-059', locator: 'Abschnitt 2.3.5 Klinik (S. 24), Empfehlungen 2.8 (S. 24) und 2.9 (S. 25), Präambel zur Bildgebung (S. 12)'}]},

  // ------------------------------------------------------------------ Nacken
  // Runde 8 (M8-16, erweitert): DEGAM-gestützte Nacken-Einträge wie die NICE-Einträge nur als Platzhalter ohne Kriterien-, Geltungs- und
  // Klärungstexte (Nutzungsvorbehalt, Zustimmung ausstehend); der Inhalt wird weder gespeichert noch an den Browser ausgeliefert.
  {id: 'nacken-nicht-spezifisch', label: 'Nackenschmerz ohne Hinweis auf strukturelle Ursache (Eintrag gesperrt, Quelle nicht nutzbar)', region: 'Nacken', role: 'erklaerung', blocked: 'DEGAM 053-007 Nutzungsvorbehalt, Zustimmung ausstehend',
    criteria: [], clarify: [], missingFields: [], sources: [{sourceId: 'degam-053-007', locator: 'nicht ausgeliefert'}]},
  {id: 'nacken-radikulaer', label: 'Weitere Abklärung bei Nackenschmerz mit Armbeteiligung (Eintrag gesperrt, Quelle nicht nutzbar)', region: 'Nacken', role: 'abklaeren', blocked: 'DEGAM 053-007 Nutzungsvorbehalt, Zustimmung ausstehend',
    criteria: [], clarify: [], missingFields: [], sources: [{sourceId: 'degam-053-007', locator: 'nicht ausgeliefert'}]},

  // ------------------------------------------------------------------ Hand
  // Runde 10 (U-5): tragend Kribbeln oder nächtliches Einschlafen; der Kribbel-Ort wird genutzt (nur Ring-/Kleinfinger → außerhalb des typischen Bildes).
  {id: 'hand-kts', label: 'Karpaltunnelsyndrom (Verdacht)', region: 'Hand/Handgelenk', requiresAny: ['kribbeln', 'nachts'], approval: 'ausstehend', approvalNote: 'KI-Entwurf R10 (docs/R10-SPEZIFIKATION.md, Entscheidung 5), ärztliche Freigabe vor Patientenbetrieb ausstehend',
    scope: 'Kompression des N. medianus im Karpaltunnel; Nachweis elektroneurographisch.',
    criteria: [
      {id: 'kribbeln', kind: 'for', text: 'Kribbeln oder Taubheitsgefühl in der Hand.', test: {field: 'concern.observations', includesAny: ['kribbeln']}},
      {id: 'nachts', kind: 'for', text: 'Nächtliches „Einschlafen der Hand“ bzw. Beschwerden nachts oder gegen Morgen (typisches Erstsymptom).', test: {any: [{field: 'concern.handPattern', includesAny: ['nachts_einschlafen']}, {field: 'concern.triggers', includesAny: ['nachts', 'morgens']}]}},
      {id: 'finger', kind: 'for', basis: 'ki-vorschlag', text: 'Kribbeln an Daumen, Zeige- oder Mittelfinger (die Quelle nennt vorwiegend Mittel- und Ringfinger, später Daumen und Zeigefinger; Laienzuordnung KI).', test: {field: 'concern.tinglingWhere', includesAny: ['hand_daumenseite']}},
      {id: 'finger-ulnar', kind: 'against', excludes: true, basis: 'ki-vorschlag', text: 'Kribbeln nur an Ring- und kleinem Finger – nicht das typische Verteilungsgebiet (Laienzuordnung KI; andere Nervenursache ärztlich klären).', test: {field: 'concern.tinglingWhere', onlyWithin: ['hand_kleinfingerseite']}},
      {id: 'ort', kind: 'for', basis: 'ki-vorschlag', text: 'Beschwerden an Handgelenk oder Handfläche (KI-Vorschlag; die Quelle beschreibt die betroffenen Finger).', test: {field: 'location', region: 'Hand/Handgelenk', aspectIn: ['vorne']}},
      // R10-Review DR10-10: die Musterantwort „Hand schläft nachts ein, Ausschütteln hilft“ beantwortet die Entlastung mit.
      {id: 'ausschuetteln', kind: 'for', text: 'Ausschütteln der Hand bringt Besserung (eigene Angabe des Patienten).', test: {any: [{field: 'concern.relief', includesAny: ['ausschuetteln']}, {field: 'concern.handPattern', includesAny: ['nachts_einschlafen']}]}}
    ],
    clarify: [
      'Betroffene Finger: vorwiegend Mittel- und Ringfinger, später Daumen und Zeigefinger; Ausstrahlung in den Arm möglich.',
      'Daumenballen auf Atrophie sowie Abduktions- und Oppositionsschwäche des Daumens prüfen; Rhizarthrose als Störfaktor beachten.',
      'Zum zuverlässigen Nachweis Elektroneurographie (Empfehlung 8.1).'
    ],
    checks: [
      {text: 'Daumenballen inspizieren und tasten: Atrophie im Seitenvergleich', locator: 'Empfehlung 7.1 (S. 13), Hintergrund (S. 15)'},
      {text: 'Oberflächensensibilität und Zweipunktediskrimination', locator: 'Empfehlung 7.2 (S. 13)'},
      {text: 'Daumenabduktion und -opposition, Flaschenzeichen', locator: 'Empfehlung 7.3 (S. 14), Hintergrund (S. 15)'},
      {text: 'Provokationstests (fakultativ): Phalen-Test, Hoffmann-Tinel-Zeichen', locator: 'Empfehlung 7.4 (S. 14), Hintergrund (S. 15)'},
      {text: 'Daumensattelgelenk mitbeurteilen (Rhizarthrose kann Atrophie vortäuschen)', locator: 'Hintergrund Kapitel 7 (S. 15)'}
    ],
    missingFields: ['concern.observations', 'concern.triggers', 'concern.locations', 'concern.relief'],
    sources: [{sourceId: 'dgh-005-003', locator: 'Statement 5.1 und Kapitel 5 Symptome (S. 11–12), Kapitel 7 Klinische Untersuchung (S. 13–15), Empfehlung 8.1 (S. 16, Übersicht S. 4)'}]}
,
  // ------------------------------------------------------------------ Runde 7 (Quellen vom 18.11.2026, docs/R7-QUELLEN.md C1/C3)
  {id: 'schulter-steife', label: 'Schultersteife (Frozen Shoulder) – mögliche Erklärung (zu prüfen)', region: 'Schulter', role: 'erklaerung', requiresAny: ['beginn', 'nachts', 'beweglich'], hideAfterFreshInjury: true, approval: 'ausstehend', approvalNote: 'KI-Entwurf R10 (docs/R10-SPEZIFIKATION.md, Entscheidung 5), ärztliche Freigabe vor Patientenbetrieb ausstehend',
    scope: 'Primäre Schultersteife setzt kein Trauma voraus; nach Unfall oder Operation spricht die Leitlinie von sekundärer Schultersteife.',
    criteria: [
      {id: 'beginn', kind: 'for', text: 'Langsamer Beginn, zuerst bei Bewegung und Belastung.', test: {field: 'concern.onset', equals: 'allmaehlich'}},
      {id: 'nachts', kind: 'for', text: 'Im Verlauf Ruhe- und Nachtschmerzen mit gestörtem Schlaf.', test: {field: 'concern.triggers', includesAny: ['nachts', 'ruhe']}},
      {id: 'beweglich', kind: 'for', basis: 'ki-vorschlag', text: 'Leitsymptom ist die eingeschränkte aktive und passive Beweglichkeit (KI-Zuordnung: auch mit Hilfe nicht höher bzw. Überkopf fällt schwerer; ersetzt keine Messung).', test: {any: [{field: 'concern.shoulderPattern', includesAny: ['auch_mit_hilfe_nicht']}, {field: 'concern.activities', activity: 'ueberkopf', statusIn: ['schwerer', 'nicht_moeglich']}]}},
      // Runde 10 (U-7, U-8, U-12): Außenrotation zuerst eingeschränkt (S. 19), Kraftminderung untypisch (S. 18), Diabetes als Begleiterkrankung (S. 6).
      {id: 'rotation', kind: 'for', basis: 'ki-vorschlag', text: 'An den Hinterkopf greifen fällt schwerer (Laienzuordnung KI zur Außenrotation, die laut Quelle zuerst eingeschränkt ist).', test: {field: 'concern.rotation', includesAny: ['hinterkopf']}},
      {id: 'rotation-frei', kind: 'against', basis: 'ki-vorschlag', text: 'Hinterkopf und hinter den Rücken greifen gehen wie früher (KI-Zuordnung: spricht gegen eine Einschränkung der Drehbeweglichkeit).', test: {field: 'concern.rotation', includesAny: ['keine']}},
      {id: 'kraft', kind: 'against', text: 'Kraftminderung ist bei der Schultersteife untypisch.', test: {field: 'concern.observations', includesAny: ['kraft_weniger']}},
      // R10-Review F2-5 (Schleife 2): Die Quelle beschreibt einen langsamen Beginn mit Verlauf über Monate (Verlauf, S. 13). Seit heute/gestern blendet den
      // Eintrag aus, seit einigen Tagen spricht dagegen (beides KI-Zuordnung, ärztlich zu entscheiden).
      {id: 'frisch', kind: 'against', excludes: true, basis: 'ki-vorschlag', text: 'Beschwerden erst seit heute oder gestern – die Quelle beschreibt einen langsamen Beginn über Wochen bis Monate (KI-Zuordnung).', test: {field: 'concern.since', in: ['heute_gestern']}},
      {id: 'kurz', kind: 'against', basis: 'ki-vorschlag', text: 'Beschwerden erst seit einigen Tagen – die Quelle beschreibt einen langsamen Beginn über Wochen bis Monate (KI-Zuordnung).', test: {field: 'concern.since', in: ['tage']}},
      {id: 'diabetes', kind: 'kontext', text: 'Begleiterkrankung Diabetes (die Quelle nennt sie als zu erfragen).', test: {field: 'concern.conditionKinds', includesAny: ['diabetes']}},
      // R10-Review F3-2 (Schleife 3): künstliches Gelenk an der Stelle – Eintrag gilt für das eigene Gelenk.
      {id: 'prothese', kind: 'against', excludes: true, basis: 'ki-vorschlag', text: PROSTHESIS_TEXT, test: PROSTHESIS_TEST},
      // Runde 10: Schulterblatt ist nicht das Schultergelenk (Typfall S5) – Ausschluss mit Grund (KI-Zuordnung).
      {id: 'schulterblatt', kind: 'against', excludes: true, basis: 'ki-vorschlag', text: 'Markiert ist das Schulterblatt, nicht das Schultergelenk (KI-Zuordnung; Nacken und Schulterblattregion ärztlich mitbeurteilen).', test: {field: 'location', region: 'Schulter', zoneIn: ['schulterblatt']}},
      {id: 'anziehen', kind: 'for', basis: 'ki-vorschlag', text: 'Alltagsbewegungen wie Anziehen fallen schwerer (KI-Zuordnung zur eingeschränkten Beweglichkeit).', test: {field: 'concern.activities', activity: 'anziehen', statusIn: ['schwerer', 'nicht_moeglich']}},
      {id: 'alter', kind: 'kontext', text: 'Gehäuft zwischen 40 und 60 Jahren.', test: {field: 'age', min: 40, max: 60}},
      {id: 'unfall', kind: 'kontext', text: 'Nach einem Unfall wäre es eine sekundäre Form; die primäre Form setzt kein Trauma voraus.', test: {field: 'identity.accident', in: ['ja', 'anderer']}}
    ],
    clarify: [
      'Aktive und passive Beweglichkeit nach der Neutral-Null-Methode messen; typisch ist die Einschränkung der Außenrotation vor Abduktion und Innenrotation mit festem Anschlag (S. 19).',
      'Röntgen zur Abgrenzung (bei der primären Form unauffällig, S. 6/18); Kraftminderung und Instabilität sind untypisch (S. 18).',
      'Begleiterkrankungen wie Diabetes erfragen (S. 6).'
    ],
    checks: [
      {text: 'Aktive und passive Beweglichkeit im Seitenvergleich messen (Neutral-Null-Methode)', locator: '4.1.1.3 Bewegungsprüfung (S. 19)'},
      {text: 'Reihenfolge der Einschränkung: Außenrotation vor Abduktion vor Innenrotation', locator: '4.1.1.3 Bewegungsprüfung (S. 19)'},
      {text: 'Endgefühl: schmerzhafter, fester Anschlag?', locator: '4.1.1.3 Bewegungsprüfung (S. 19)'},
      {text: 'Skapulothorakaler Rhythmus bei Abduktion beider Arme', locator: '4.1.1.1 Inspektion (S. 19)'},
      {text: 'Kraft und Stabilität (Minderung bzw. Instabilität untypisch)', locator: 'Abschnitt 3.5 Klinik (S. 18)'}
    ],
    missingFields: ['concern.onset', 'concern.triggers', 'concern.activities', 'identity.accident'],
    sources: [{sourceId: 'dgou-187-020', locator: 'Definition (S. 6), Abschnitt 1.1 (S. 6), Verlauf (S. 13), Abschnitt 3.5 Klinik (S. 18), 4.1.1 Untersuchung (S. 19)'}]},
  {id: 'knie-meniskus-trauma', label: 'Meniskusriss nach Knieverletzung – Verdacht (zu prüfen)', region: 'Knie', role: 'abklaeren', requiresAny: ['unfall'],
    scope: 'Traumatischer Riss nach ausreichendem Trauma; degenerative Läsionen sind nicht Gegenstand dieses Eintrags.',
    criteria: [
      {id: 'unfall', kind: 'for', text: 'Ein traumatischer Meniskusriss setzt eine ausreichende Knieverletzung voraus.', test: {field: 'identity.accident', in: ['ja', 'anderer']}},
      {id: 'ploetzlich', kind: 'for', text: 'Typisch ist ein plötzlicher Schmerzbeginn mit dem Ereignis.', test: {field: 'concern.onset', equals: 'ploetzlich'}},
      // Praxisreview A8-10: Hergang der Stelle (Verdrehen, Knall/Reißen) als Beleg; im Konsens nicht wörtlich geprüft → KI-Zuordnung.
      {id: 'hergang', kind: 'for', basis: 'ki-vorschlag', text: 'Hergang laut Patient mit Verdrehen bzw. Knall/Reißen (KI-Zuordnung zum Verletzungsmechanismus; Wortlaut der Quelle dazu nicht geprüft).', test: {field: 'concern.injuryHow', includesAny: ['verdreht', 'knall']}},
      {id: 'blockade', kind: 'for', basis: 'ki-vorschlag', text: 'Ein instabiler Rissanteil kann einklemmen und Blockaden auslösen (KI-Zuordnung: „bleibt hängen“ ist nicht dasselbe wie eine echte Blockade).', test: {field: 'concern.observations', includesAny: ['haengenbleiben']}},
      {id: 'instabil', kind: 'kontext', text: 'Ein Instabilitätsgefühl ist ein Symptom; ob eine Bandverletzung vorliegt, zeigt erst die Untersuchung.', test: {field: 'concern.observations', includesAny: ['wegknicken']}},
      {id: 'schleichend', kind: 'against', text: 'Ohne Unfall und mit langsamem Beginn spricht das Bild eher für eine degenerative Läsion.', test: {field: 'concern.onset', equals: 'allmaehlich'}}
    ],
    clarify: [
      'Mehrere klinische Tests kombinieren (z. B. McMurray, Gelenkspalt-Druckschmerz, Thessaly; Frage 8).',
      'Bandstabilität im Seitenvergleich prüfen (Frage 3); Unfallhergang und Belastbarkeit direkt danach erfragen.',
      'Ob ein MRT nötig ist, soll eine auf den Bewegungsapparat spezialisierte Ärztin bzw. ein entsprechender Arzt entscheiden (Frage 9).'
    ],
    // R10-Review DR10-4: ohne Klammerverweise; die Frage des Konsenses steht als Fundstelle.
    checks: [
      {text: 'Bandstabilität im Seitenvergleich', locator: 'Frage 3 des Konsenses'},
      {text: 'Gelenkspalt-Druckschmerz', locator: 'Frage 8 des Konsenses'},
      {text: 'McMurray-Test, Thessaly-Test (mehrere Tests kombinieren)', locator: 'Frage 8 des Konsenses'}
    ],
    missingFields: ['identity.accident', 'concern.onset', 'concern.observations'],
    sources: [{sourceId: 'esska-2019-meniskus-trauma', locator: 'Einleitung (Definition „meniscus lesion“) und Fragen 1, 2, 3, 8 und 9 des Konsenses'},
      {sourceId: 'esska-2016-meniskus-degen', locator: 'Kontext zur Abgrenzung degenerativ: Definition (Methoden) und „Do degenerative meniscus lesions cause knee symptoms?“ (Grad B)'}]}
];

const deepFreeze = value => { if (value && typeof value === 'object' && !Object.isFrozen(value)) { Object.values(value).forEach(deepFreeze); Object.freeze(value); } return value; };

// Runde 10 (Arztsicht „Rahmen“): je Region, was die Demo-Wissensbasis nicht abdeckt (klinisches Allgemeinwissen, KI; keine Quelle).
const REGIONS = {
  Knie: {notCovered: ['Kniescheibe/patellofemorale Beschwerden', 'Pes-anserinus- bzw. Bursa-Beschwerden', 'Baker-Zyste', 'Bandverletzung', 'Arthritis/Gicht', 'fortgeleiteter Hüft- oder LWS-Schmerz']},
  Schulter: {notCovered: ['Omarthrose', 'AC-Gelenk', 'Instabilität ohne Unfall', 'Kalkschulter', 'fortgeleiteter HWS-Schmerz']},
  'Hüfte': {notCovered: ['alle Hüft-Einträge gesperrt (Quellenrechte)', 'Trochanterschmerz', 'FAI/Labrum', 'fortgeleiteter LWS- oder ISG-Schmerz', 'Leistenhernie']},
  'Rücken': {notCovered: ['Facettengelenk- und ISG-Schmerz', 'osteoporotische Fraktur', 'Tumor oder Infekt (nur Praxisregeln)']},
  Nacken: {notCovered: ['alle Nacken-Einträge gesperrt (Quellenrechte)', 'zervikale Myelopathie (nur Praxisregel PR13)']},
  // R10-Review F2-7 (Schleife 2): Fraktur bzw. Bandverletzung nach Unfall ausdrücklich nennen.
  'Hand/Handgelenk': {notCovered: ['Rhizarthrose', 'schnellender Finger', 'Dupuytren', 'de Quervain', 'Nervus-ulnaris-Kompression', 'Fraktur/Kahnbein, Bandverletzung (SL-Band)']},
  Ellenbogen: {notCovered: ['kein Eintrag: Epicondylopathie, Bursitis olecrani, distale Bizepssehne, Nervus ulnaris']},
  'Fuß/Sprunggelenk': {notCovered: ['kein Eintrag: Plantarfasziitis, Sprunggelenkverletzung, Fraktur, Morton-Neurom, Gicht']}
};
// R10-Review F3-14 (Schleife 3): bei Kindern statt der Erwachsenenliste (klinisches Allgemeinwissen, KI; keine Quelle). Anzeige: src/anamnesis.mjs (Rahmen).
for (const [region, list] of Object.entries({
  'Hüfte': ['Coxitis fugax', 'septische Arthritis', 'Morbus Perthes', 'Epiphyseolysis capitis femoris'],
  Knie: ['septische Arthritis', 'Osgood-Schlatter', 'Osteochondrosis dissecans', 'fortgeleiteter Hüftschmerz (Perthes, Epiphyseolyse)'],
  'Fuß/Sprunggelenk': ['Morbus Köhler', 'Morbus Sever', 'okkulte Fraktur', 'Fugenverletzung'],
  Ellenbogen: ['Radiusköpfchensubluxation', 'suprakondyläre Fraktur'],
  'Hand/Handgelenk': ['Fugenverletzung', 'okkulte Fraktur'],
  Schulter: ['Klavikulafraktur', 'Fugenverletzung']
})) REGIONS[region].notCoveredChild = list;

// R10-Review DR10-2/DR10-3 (Anker-Effekt): Angaben, die auf einen nicht hinterlegten Bereich zeigen. Die Zuordnung ist klinisches
// Allgemeinwissen (KI, keine Quelle); sie erscheint in derselben Zeile wie die Erklärungen als „Nicht von der Wissensbasis abgedeckt: …“.
// checks: Untersuchungsschritte mit Fundstelle, soweit eine abgerufene Quelle sie nennt (187-050 listet sie in der Knieuntersuchung);
// note: Kontext aus einer Quelle (ESSKA 2019: traumatische Meniskusrisse oft zusammen mit Bandverletzungen).
const UNCOVERED_HINTS = [
  {id: 'knie-pf', region: 'Knie', area: 'Kniescheibe/patellofemoral', test: {field: 'concern.kneePattern', includesAny: ['vorne_sitzen']},
    checks: [{text: 'Patellamobilität, Krepitation', sourceId: 'dgou-187-050', locator: '2.3.3 Körperliche Untersuchung, PDF S. 72'},
      {text: 'Druckschmerz an Patellafacetten und -rand, Verschiebeschmerz, Zohlen-Zeichen', sourceId: 'dgou-187-050', locator: '2.3.3, PDF S. 72'}]},
  {id: 'knie-patella-instabil', region: 'Knie', area: 'Kniescheibeninstabilität', test: {field: 'concern.kneePattern', includesAny: ['kniescheibe_raus']},
    checks: [{text: 'Patellamobilität', sourceId: 'dgou-187-050', locator: '2.3.3, PDF S. 72'}]},
  {id: 'knie-band', region: 'Knie', area: 'Bandverletzung', injuredOnly: true, test: {any: [{field: 'concern.injuryHow', includesAny: ['knall']}, {field: 'concern.observations', includesAny: ['wegknicken']}]},
    note: {text: 'Traumatische Meniskusrisse treten oft zusammen mit Bandverletzungen auf.', sourceId: 'esska-2019-meniskus-trauma', locator: 'Einleitung'},
    checks: [{text: 'Lachman-Test, Schubladentest, Pivot-Shift-Test', sourceId: 'dgou-187-050', locator: '2.3.3, PDF S. 73'},
      {text: 'Außen- und Innenband: Varus-/Valgusstabilität in Streckung und Beugung', sourceId: 'dgou-187-050', locator: '2.3.3, PDF S. 73'}]},
  {id: 'schulter-instabil', region: 'Schulter', area: 'Instabilität', test: {field: 'concern.shoulderPattern', includesAny: ['rausrutschen']}},
  {id: 'schulter-rm-degen', region: 'Schulter', area: 'Rotatorenmanschette ohne Unfall', withoutInjury: true, test: {field: 'concern.shoulderPattern', includesAny: ['nicht_halten']}},
  {id: 'huefte-trochanter', region: 'Hüfte', area: 'Trochanterschmerz', test: {field: 'concern.hipPattern', includesAny: ['seitlage']}},
  {id: 'hand-schnellend', region: 'Hand/Handgelenk', area: 'schnellender Finger', test: {field: 'concern.handPattern', includesAny: ['schnappen']}},
  {id: 'hand-rhiz', region: 'Hand/Handgelenk', area: 'Rhizarthrose', test: {field: 'concern.handPattern', includesAny: ['daumenwurzel']}},
  {id: 'hand-dupuytren', region: 'Hand/Handgelenk', area: 'Dupuytren', test: {field: 'concern.handPattern', includesAny: ['knoten']}},
  {id: 'ellenbogen-epi', region: 'Ellenbogen', area: 'Epicondylopathie', test: {field: 'concern.elbowPattern', includesAny: ['greifen_aussen']}},
  {id: 'ellenbogen-bursa', region: 'Ellenbogen', area: 'Bursitis olecrani', test: {field: 'concern.elbowPattern', includesAny: ['beule_hinten']}},
  {id: 'ellenbogen-streck', region: 'Ellenbogen', area: 'Streckdefizit (Ursache offen)', test: {field: 'concern.elbowPattern', includesAny: ['streckt_nicht']}},
  {id: 'fuss-plantar', region: 'Fuß/Sprunggelenk', area: 'Plantarfasziitis', test: {field: 'concern.footPattern', includesAny: ['erste_schritte']}},
  {id: 'fuss-morton', region: 'Fuß/Sprunggelenk', area: 'Morton-Neurom', test: {field: 'concern.footPattern', includesAny: ['vorfuss_brennen']}},
  {id: 'fuss-instabil', region: 'Fuß/Sprunggelenk', area: 'Sprunggelenkinstabilität', test: {field: 'concern.footPattern', includesAny: ['umknicken_oft']}},
  {id: 'fuss-gicht', region: 'Fuß/Sprunggelenk', area: 'Gicht/Arthritis am Großzeh', test: {field: 'concern.footPattern', includesAny: ['grosszehe_akut']}},
  // R10-Review F3-2 (Schleife 3): künstliches Gelenk an der Stelle – Arthrose-, Impingement- und Schultersteife-Einträge sind ausgeschlossen; hier der nicht
  // hinterlegte Bereich mit Prüfpunkten (klinisches Allgemeinwissen, KI). Ob eine Praxisregel „Low-grade-Infekt mitbedenken“ gewünscht ist: ärztlich zu entscheiden.
  ...['Knie', 'Schulter', 'Hüfte'].map(region => ({id: `${region === 'Hüfte' ? 'huefte' : region.toLowerCase()}-gelenkersatz`, region, area: 'Beschwerden nach Gelenkersatz (Lockerung, Low-grade-Infekt, Instabilität)',
    test: PROSTHESIS_TEST, checks: PROSTHESIS_CHECKS})),
  // R10-Review F3-7: akuter Schulterschmerz ohne Unfall (seit heute/gestern oder Tagen) – Kalkschulter, Bursitis, Infekt (KI, keine Quelle); Bildgebung entscheidet die Ärztin.
  {id: 'schulter-akut', region: 'Schulter', area: 'akuter Schulterschmerz ohne Unfall (z. B. Kalkschulter, Bursitis, Infekt)', withoutInjury: true, test: {field: 'concern.since', in: ['heute_gestern', 'tage']},
    checks: [{text: 'Überwärmung, Rötung; Temperatur messen'}, {text: 'Aktive und passive Beweglichkeit (schmerzbedingt aufgehoben?)'}, {text: 'Halswirbelsäule mitbeurteilen; links auch an kardiale Ursache denken'}]},
  // R10-Review F3-11: Kribbeln nur an Ring- und Kleinfinger (Kleinfingerseite) – Nervus-ulnaris-Kompression (KI, keine Quelle).
  {id: 'hand-ulnaris', region: 'Hand/Handgelenk', area: 'Nervus-ulnaris-Kompression', test: {field: 'concern.tinglingWhere', onlyWithin: ['hand_kleinfingerseite']},
    checks: [{text: 'Sensibilität an der Kleinfingerseite'}, {text: 'Hoffmann-Tinel-Zeichen am Sulcus ulnaris'}, {text: 'Froment-Zeichen, Kraft der Handbinnenmuskeln'}, {text: 'Halswirbelsäule (C8) mitbeurteilen'}]}
];

export const KNOWLEDGE_BASE = deepFreeze({
  version: '2026-11-20.1',
  regions: REGIONS,
  uncoveredHints: UNCOVERED_HINTS,
  uncoveredHintsNote: 'Zuordnung von Patientenangaben zu nicht hinterlegten Bereichen: klinisches Allgemeinwissen (KI), keine Quelle; R10-Review DR10-2/DR10-3.',
  regionsNote: 'Nicht abgedeckte Bereiche je Region: klinisches Allgemeinwissen (KI), keine Quelle; R10_ORIGIN.',
  builtAt: '2026-11-19',
  status: 'begrenzte Demo',
  note: 'Von einer KI aus am 13.11.2026 abgerufenen Leitlinien zusammengestellt; nicht fachärztlich geprüft. Nur Metadaten und kurze eigene Paraphrasen einzelner Kriterien. '
    + 'Keine Diagnosen, keine Wahrscheinlichkeiten, keine Therapieempfehlungen. Regionen Fuß/Sprunggelenk und Ellenbogen ohne Einträge. Runde 7: NICE wegen Nutzungsbedingungen gesperrt, Schultersteife und traumatischer Meniskusriss ergänzt. Runde 8: Gonarthrose nur aus DGOU 187-050 (Langfassung, KI-Entwurf, ärztliche Freigabe ausstehend), Gegenlese-Korrekturen, CC-BY-Angaben. Runde 8 (fachliches KI-Review M8-15/M8-16): NICE-gestützte Einträge nur als Platzhalter ohne Kriterientexte (nicht ausgeliefert), Kreuzschmerz nur aus 187-059, DEGAM-Nacken-Einträge ebenso, Knie-Arthrose bei frischer Verletzung ausgeblendet, Ruhe-/Nachtschmerz als Kontext. Runde 10 (KI-Entwurf, ärztliche Freigabe ausstehend): Kriterien aus den neuen Unterscheidungsfragen (Knie-/Schulter-/Hand-Muster, Gehen, bergab, Bewegung/Ruhe, Beginnalter, Drehbeweglichkeit), Stenose tragend über Flexion bzw. bergab, KTS mit Kribbel-Ort, Kraftminderung bei Rotatorenmanschette/Schultersteife, Diabetes als Kontext, Geltungsbereich axSpA (chronisch, Beginn vor 45) als Ausschluss, nicht abgedeckte Bereiche je Region. Quellenlage und Lücken: docs/KNOWLEDGE-SOURCES.md.',
  sources: SOURCES,
  entries: ENTRIES
});
