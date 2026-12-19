// Körperkarte für die Patientenseite und die Praxis (Vertrag: docs/API.md, „Ergänzung: Beschreiben statt diagnostizieren“).
// Geteiltes Modul ohne node:-Importe und ohne DOM; ausgeliefert unter /src/bodymap.mjs. Verbindlich ist der Server.
//
// Zweidimensionale Figur im Rahmen 100 × 220 mit Vorder- und Rückansicht. Anatomische Seite: In der Vorderansicht
// blickt man die Person an – ihre rechte Körperseite liegt LINKS im Bild (x < 50). In der Rückansicht liegt ihre
// rechte Seite RECHTS im Bild (x > 50). Zonen sind grobe Ellipsen; eine Markierung ist eine grobe Angabe und keine
// anatomisch genaue Lokalisation. Jede Zone ist auch als Listeneintrag wählbar (gleichwertige Alternative ohne Zeichnung).

export const VIEWS = Object.freeze(['vorne', 'hinten']);
export const VIEW_LABELS = Object.freeze({vorne: 'Vorderansicht', hinten: 'Rückansicht'});
export const FRAME = Object.freeze({width: 100, height: 220});
export const MAX_LOCATIONS = 6;
export const MAX_POINTS = 64;
export const MAX_RADIATES = 4;
export const MAX_LOCATION_TEXT = 80;
export const ASPECTS = Object.freeze(['vorne', 'hinten', 'innen', 'aussen', 'oben', 'unten']);

// Bildseite der rechten Körperseite je Ansicht (für die Beschriftung „rechts“/„links“ am Bildrand).
export const RIGHT_SIDE_ON = Object.freeze({vorne: 'links', hinten: 'rechts'});
// x-Koordinate einer Zone auf der rechten bzw. linken Körperseite: dx ist der Abstand zur Mittellinie.
const xOf = (view, side, dx) => (side === null ? 50 : (view === 'vorne') === (side === 'rechts') ? 50 - dx : 50 + dx);

// Beschriftung: label (Nennform, ohne Artikel) und phrase (Akkusativ mit Artikel, für „Sie haben … markiert“).
// {r} = „rechten“/„linken“ (gebeugt), {R} = „rechte“/„linke“.
const SIDE_WORDS = {rechts: {r: 'rechten', R: 'rechte'}, links: {r: 'linken', R: 'linke'}};
const fill = (template, side) => (side ? template.replaceAll('{r}', SIDE_WORDS[side].r).replaceAll('{R}', SIDE_WORDS[side].R) : template);
const cap = text => text.charAt(0).toUpperCase() + text.slice(1);

// Paarige Zonen: [key, view, region, aspect, dx, cy, rx, ry, label, phrase]
const PAIRED = [
  ['schulter-vorne', 'vorne', 'Schulter', 'vorne', 18, 44, 6, 5, 'Vorderseite der {r} Schulter', 'die Vorderseite der {r} Schulter'],
  ['schulter-aussen', 'vorne', 'Schulter', 'aussen', 25, 47, 4, 5, 'Außenseite der {r} Schulter', 'die Außenseite der {r} Schulter'],
  ['ellenbogen-vorne', 'vorne', 'Ellenbogen', 'vorne', 27, 78, 4.5, 5, '{R} Ellenbeuge (Vorderseite des Ellenbogens, Armbeuge)', 'die {R} Ellenbeuge'],
  ['hand-vorne', 'vorne', 'Hand/Handgelenk', 'vorne', 31, 110, 5, 8, '{R}s Handgelenk oder {R} Handfläche', 'das {R} Handgelenk oder die {R} Handfläche'],
  ['leiste', 'vorne', 'Hüfte', 'vorne', 9, 108, 5, 4.5, '{R} Leiste (Übergang vom Bauch zum Oberschenkel)', 'die {R} Leiste'],
  ['huefte-aussen', 'vorne', 'Hüfte', 'aussen', 16, 113, 4, 6, 'Außenseite der {r} Hüfte', 'die Außenseite der {r} Hüfte'],
  ['oberschenkel-vorne', 'vorne', 'andere Stelle', 'vorne', 9, 133, 5, 10, 'Vorderseite des {r} Oberschenkels', 'die Vorderseite des {r} Oberschenkels'],
  ['knie-vorne', 'vorne', 'Knie', 'vorne', 9, 159, 3.5, 4, 'Vorderseite des {r} Knies (Kniescheibe)', 'die Vorderseite des {r} Knies'],
  ['knie-innen', 'vorne', 'Knie', 'innen', 4, 162, 2.6, 4.5, 'Innenseite des {r} Knies', 'die Innenseite des {r} Knies'],
  ['knie-aussen', 'vorne', 'Knie', 'aussen', 14, 162, 2.6, 4.5, 'Außenseite des {r} Knies', 'die Außenseite des {r} Knies'],
  ['schienbein', 'vorne', 'andere Stelle', 'vorne', 9, 182, 3.5, 10, '{R}s Schienbein', 'das {R} Schienbein'],
  ['sprunggelenk-innen', 'vorne', 'Fuß/Sprunggelenk', 'innen', 5, 200, 2.5, 3, 'Innenknöchel, {R} Seite', 'den Innenknöchel auf der {r} Seite'],
  ['sprunggelenk-aussen', 'vorne', 'Fuß/Sprunggelenk', 'aussen', 13, 200, 2.5, 3, 'Außenknöchel, {R} Seite', 'den Außenknöchel auf der {r} Seite'],
  ['fuss-vorne', 'vorne', 'Fuß/Sprunggelenk', 'vorne', 9, 210, 4, 4, '{R}r Fußrücken oder Zehen', 'den {r} Fußrücken oder die Zehen'],
  ['schulterblatt', 'hinten', 'Schulter', 'hinten', 13, 52, 6, 7, '{R}s Schulterblatt', 'das {R} Schulterblatt'],
  ['schulter-hinten', 'hinten', 'Schulter', 'hinten', 22, 44, 4.5, 4.5, 'Rückseite der {r} Schulter', 'die Rückseite der {r} Schulter'],
  ['ellenbogen-hinten', 'hinten', 'Ellenbogen', 'hinten', 27, 78, 4.5, 5, '{R} Ellenbogenspitze', 'die {R} Ellenbogenspitze'],
  ['hand-hinten', 'hinten', 'Hand/Handgelenk', 'hinten', 31, 110, 5, 8, '{R}r Handrücken oder {R}s Handgelenk', 'den {r} Handrücken oder das {R} Handgelenk'],
  ['ruecken-unten-seite', 'hinten', 'Rücken', 'unten', 7, 94, 4.5, 6, '{R} Seite des unteren Rückens', 'die {R} Seite des unteren Rückens'],
  ['gesaess', 'hinten', 'Hüfte', 'hinten', 9, 116, 6, 6, '{R} Gesäßhälfte', 'die {R} Gesäßhälfte'],
  ['oberschenkel-hinten', 'hinten', 'andere Stelle', 'hinten', 9, 136, 5, 10, 'Rückseite des {r} Oberschenkels', 'die Rückseite des {r} Oberschenkels'],
  ['kniekehle', 'hinten', 'Knie', 'hinten', 9, 160, 4, 4, '{R} Kniekehle', 'die {R} Kniekehle'],
  ['wade', 'hinten', 'andere Stelle', 'hinten', 9, 180, 4, 9, '{R} Wade', 'die {R} Wade'],
  ['ferse', 'hinten', 'Fuß/Sprunggelenk', 'hinten', 9, 205, 3.5, 5, '{R} Ferse oder Bereich direkt darüber', 'die {R} Ferse oder den Bereich direkt darüber']
];
// Feinere Zonen (Runde 6, Bestand B06): nur in den vergrößerten Regionalansichten und in der Liste, ohne Fläche auf der Gesamtfigur.
// Oberflächenbezeichnungen in Alltagssprache; keine Zuordnung zu Sehnen, Bändern oder anderen tiefen Strukturen.
// [key, region, aspect, label, phrase]
const DETAIL_PAIRED = [
  ['knie-oberhalb', 'Knie', 'vorne', 'Bereich oberhalb der {r} Kniescheibe', 'den Bereich oberhalb der {r} Kniescheibe'],
  ['knie-unterhalb', 'Knie', 'vorne', 'Bereich unterhalb der {r} Kniescheibe', 'den Bereich unterhalb der {r} Kniescheibe'],
  ['schulter-oben', 'Schulter', 'oben', 'Oberseite der {r} Schulter', 'die Oberseite der {r} Schulter'],
  ['oberarm-vorne', 'andere Stelle', 'vorne', 'Vorderseite des {r} Oberarms', 'die Vorderseite des {r} Oberarms'],
  ['oberarm-aussen', 'andere Stelle', 'aussen', 'Außenseite des {r} Oberarms', 'die Außenseite des {r} Oberarms'],
  ['oberarm-hinten', 'andere Stelle', 'hinten', 'Rückseite des {r} Oberarms', 'die Rückseite des {r} Oberarms'],
  ['ellenbogen-aussen', 'Ellenbogen', 'aussen', 'Außenseite des {r} Ellenbogens (daumenseitig)', 'die Außenseite des {r} Ellenbogens'],
  ['ellenbogen-innen', 'Ellenbogen', 'innen', 'Innenseite des {r} Ellenbogens (kleinfingerseitig)', 'die Innenseite des {r} Ellenbogens'],
  ['unterarm-vorne', 'andere Stelle', 'vorne', '{R}r Unterarm, Handflächenseite', 'den {r} Unterarm auf der Handflächenseite'],
  ['unterarm-hinten', 'andere Stelle', 'hinten', '{R}r Unterarm, Handrückenseite', 'den {r} Unterarm auf der Handrückenseite'],
  ['handgelenk-innen', 'Hand/Handgelenk', 'vorne', '{R}s Handgelenk, Handflächenseite', 'das {R} Handgelenk auf der Handflächenseite'],
  ['handgelenk-aussen', 'Hand/Handgelenk', 'hinten', '{R}s Handgelenk, Handrückenseite', 'das {R} Handgelenk auf der Handrückenseite'],
  // R11-Review P11-11: Daumenseite des Handgelenks (typische Stelle nach Sturz auf die Hand) als eigene Oberflächenstelle.
  ['handgelenk-daumenseite', 'Hand/Handgelenk', 'aussen', '{R}s Handgelenk, Daumenseite', 'das {R} Handgelenk auf der Daumenseite'],
  ['handflaeche', 'Hand/Handgelenk', 'vorne', '{R} Handfläche', 'die {R} Handfläche'],
  ['handruecken', 'Hand/Handgelenk', 'hinten', '{R}r Handrücken', 'den {r} Handrücken'],
  ['daumen', 'Hand/Handgelenk', 'vorne', '{R}r Daumen bis zur Daumenwurzel', 'den {r} Daumen bis zur Daumenwurzel'],
  ['finger', 'Hand/Handgelenk', 'vorne', 'Finger der {r} Hand', 'die Finger der {r} Hand'],
  ['zehen', 'Fuß/Sprunggelenk', 'vorne', 'Zehen des {r} Fußes', 'die Zehen des {r} Fußes'],
  ['grosszehe', 'Fuß/Sprunggelenk', 'vorne', '{R} Großzehe', 'die {R} Großzehe'],
  ['vorfuss', 'Fuß/Sprunggelenk', 'unten', '{R}r Fußballen (Vorfuß, Sohlenseite)', 'den {r} Fußballen'],
  ['fusssohle', 'Fuß/Sprunggelenk', 'unten', '{R} Fußsohle', 'die {R} Fußsohle'],
  // KI-Review A16: Außenrand des Fußes (Kleinzehenseite) als eigene Oberflächenstelle.
  ['fuss-aussenrand', 'Fuß/Sprunggelenk', 'aussen', '{R}r Fußaußenrand (Kleinzehenseite)', 'den {r} Fußaußenrand'],
  ['nacken-seite', 'Nacken', 'aussen', '{R} Seite des Nackens', 'die {R} Seite des Nackens'],
  ['brustwirbelsaeule-seite', 'Rücken', 'oben', '{R} Seite des oberen Rückens', 'die {R} Seite des oberen Rückens'],
  ['rippen-seite', 'andere Stelle', 'aussen', '{R} Brustkorbseite (Rippen)', 'die {R} Brustkorbseite']
];
const DETAIL_MIDLINE = [['steissbein', 'Rücken', 'unten', 'Steißbein', 'das Steißbein']];
// Mittige Zonen ohne Seite: [key, view, region, aspect, cy, rx, ry, label, phrase]
const MIDLINE = [
  ['nacken', 'hinten', 'Nacken', 'hinten', 30, 5, 5, 'Nacken', 'den Nacken'],
  ['ruecken-oben', 'hinten', 'Rücken', 'oben', 58, 5, 9, 'Oberer Rücken (zwischen den Schulterblättern)', 'den oberen Rücken'],
  ['ruecken-unten', 'hinten', 'Rücken', 'unten', 94, 4, 7, 'Unterer Rücken (Kreuz), Mitte', 'die Mitte des unteren Rückens'],
  ['hals-vorne', 'vorne', 'andere Stelle', 'vorne', 30, 4, 4, 'Hals vorne', 'den Hals vorne']
];

const freezeZone = zone => Object.freeze(zone);
export const ZONES = Object.freeze([
  ...PAIRED.flatMap(([key, view, region, aspect, dx, cy, rx, ry, label, phrase]) => ['rechts', 'links'].map(side => freezeZone({
    id: `${key}-${side}`, key, view, region, side, aspect, label: cap(fill(label, side)), phrase: fill(phrase, side),
    shape: Object.freeze({cx: xOf(view, side, dx), cy, rx, ry})
  }))),
  ...MIDLINE.map(([key, view, region, aspect, cy, rx, ry, label, phrase]) => freezeZone({id: key, key, view, region, side: null, aspect, label, phrase, shape: Object.freeze({cx: 50, cy, rx, ry})})),
  ...DETAIL_PAIRED.flatMap(([key, region, aspect, label, phrase]) => ['rechts', 'links'].map(side => freezeZone({id: `${key}-${side}`, key, view: 'detail', region, side, aspect, label: cap(fill(label, side)), phrase: fill(phrase, side), shape: null}))),
  ...DETAIL_MIDLINE.map(([key, region, aspect, label, phrase]) => freezeZone({id: key, key, view: 'detail', region, side: null, aspect, label, phrase, shape: null}))
]);
// Grenzregionen (fachärztliches KI-Review MD5-11): Gesäß kann vom Rücken, Schulterblatt vom Nacken ausgehen; die Entscheidungshilfe
// wertet dann beide Regionen aus. Die Region für Weg und Terminart bleibt die erste.
// Übergangszonen zählen zu beiden Regionen (KI-Review A11: Schulter oben/Nacken seitlich je nach Ansicht). Fachlich zu prüfen.
export const ALSO_REGION = Object.freeze({gesaess: 'Rücken', schulterblatt: 'Nacken', 'schulter-oben': 'Nacken', 'nacken-seite': 'Schulter'});
export const regionsOfZone = zone => (zone ? [zone.region, ...(ALSO_REGION[zone.key] ? [ALSO_REGION[zone.key]] : [])] : []);
// Bereiche für „die ganze Region“ bzw. „kann ich nicht genauer eingrenzen“ (Runde 6): Patient nennt Bereich und Seite, keine Zone.
const area = (key, label, region, paired, zoneKeys, phrase) => Object.freeze({key, label, region, paired, zoneKeys: Object.freeze(zoneKeys), phrase});
export const AREAS = Object.freeze([
  area('schulter', 'Schulter', 'Schulter', true, ['schulter-vorne', 'schulter-aussen', 'schulter-oben', 'schulter-hinten', 'schulterblatt'], 'Ihre {R} Schulter'),
  area('arm', 'Ganzer Arm', 'andere Stelle', true, ['oberarm-vorne', 'oberarm-aussen', 'oberarm-hinten', 'ellenbogen-vorne', 'ellenbogen-hinten', 'ellenbogen-aussen', 'ellenbogen-innen', 'unterarm-vorne', 'unterarm-hinten'], 'Ihren ganzen {r} Arm'),
  area('ellenbogen', 'Ellenbogen', 'Ellenbogen', true, ['ellenbogen-vorne', 'ellenbogen-hinten', 'ellenbogen-aussen', 'ellenbogen-innen'], 'Ihren {r} Ellenbogen'),
  area('hand', 'Hand und Handgelenk', 'Hand/Handgelenk', true, ['hand-vorne', 'hand-hinten', 'handgelenk-innen', 'handgelenk-aussen', 'handgelenk-daumenseite', 'handflaeche', 'handruecken', 'daumen', 'finger'], 'Ihre {R} Hand und das Handgelenk'),
  area('huefte', 'Hüfte und Leiste', 'Hüfte', true, ['leiste', 'huefte-aussen', 'gesaess'], 'Ihre {R} Hüfte und Leiste'),
  area('bein', 'Ganzes Bein', 'andere Stelle', true, ['oberschenkel-vorne', 'oberschenkel-hinten', 'knie-vorne', 'kniekehle', 'schienbein', 'wade'], 'Ihr ganzes {R}s Bein'),
  area('knie', 'Knie', 'Knie', true, ['knie-vorne', 'knie-innen', 'knie-aussen', 'knie-oberhalb', 'knie-unterhalb', 'kniekehle'], 'Ihr {R}s Knie'),
  area('fuss', 'Fuß und Sprunggelenk', 'Fuß/Sprunggelenk', true, ['sprunggelenk-innen', 'sprunggelenk-aussen', 'fuss-vorne', 'ferse', 'zehen', 'grosszehe', 'vorfuss', 'fusssohle', 'fuss-aussenrand'], 'Ihren {r} Fuß und das Sprunggelenk'),
  area('nacken', 'Nacken', 'Nacken', false, ['nacken', 'nacken-seite'], 'Ihren Nacken'),
  area('ruecken-oben', 'Oberer Rücken', 'Rücken', false, ['ruecken-oben', 'brustwirbelsaeule-seite'], 'Ihren oberen Rücken'),
  area('ruecken-unten', 'Unterer Rücken', 'Rücken', false, ['ruecken-unten', 'ruecken-unten-seite', 'steissbein'], 'Ihren unteren Rücken')
]);
export const areaByKey = key => AREAS.find(a => a.key === key) ?? null;
const SIDE_AREA_WORD = {rechts: 'rechte', links: 'linke'};
export const areaLabel = (key, side) => { const a = areaByKey(key); if (!a) return null; return a.paired && side ? `${a.label}, ${SIDE_AREA_WORD[side]} Seite` : a.label; };

// Vergrößerte Regionalansichten (Runde 6): Rahmen 100 × 100, Formen für die RECHTE Körperseite; für links wird x gespiegelt
// (x' = 100 − x). Mittige Ansichten (Rücken) tragen feste Zonen-Ids. Die Beschriftung der Ansicht nennt Blickrichtung und Seite.
// Hand und Fuß (KI-Review A1/A2): Blick auf die eigene Hand bzw. den eigenen Fuß. Rechte Hand: Handfläche (Finger oben) mit dem
// Daumen rechts im Bild, Handrücken mit dem Daumen links; rechter Fuß von oben mit der Großzehe links, Fußsohle mit der Großzehe rechts.
// Knie und Ellenbogen (A5): seitliche Zonen liegen auf dem Rand des (verbreiterten) Umrisses, ihre Mitte im Umriss.
// Optional label: Bezeichnung nur in dieser Ansicht (A15), gespeichert wird immer die Zonen-Id.
const shape = (zone, cx, cy, rx, ry, label = null) => Object.freeze({zone, cx, cy, rx, ry, ...(label ? {label} : {})});
const rview = (key, area, label, orientation, shapes, {midline = false} = {}) => Object.freeze({key, area, label, orientation, midline, shapes: Object.freeze(shapes)});
export const REGIONAL_VIEWS = Object.freeze([
  rview('knie-vorne', 'knie', 'Knie von vorn', 'Sie sehen Ihr Knie von vorn. Die Innenseite liegt zur Körpermitte.', [shape('knie-oberhalb', 50, 18, 16, 10), shape('knie-vorne', 50, 44, 13, 12), shape('knie-unterhalb', 50, 70, 16, 10), shape('knie-innen', 75, 46, 10, 18), shape('knie-aussen', 25, 46, 10, 18)]),
  rview('knie-hinten', 'knie', 'Knie von hinten', 'Sie sehen Ihr Knie von hinten (Kniekehle).', [shape('kniekehle', 50, 46, 15, 18), shape('knie-innen', 25, 46, 10, 18), shape('knie-aussen', 75, 46, 10, 18)]),
  rview('schulter-vorne', 'schulter', 'Schulter von vorn', 'Sie sehen Ihre Schulter von vorn. Die Außenseite liegt vom Körper weg.', [shape('schulter-oben', 50, 14, 22, 9), shape('schulter-vorne', 52, 44, 15, 15), shape('schulter-aussen', 18, 46, 10, 16), shape('oberarm-vorne', 33, 82, 9, 13), shape('oberarm-aussen', 18, 82, 5, 12)]),
  rview('schulter-hinten', 'schulter', 'Schulter von hinten', 'Sie sehen Ihre Schulter von hinten. Das Schulterblatt liegt zur Körpermitte.', [shape('schulter-oben', 50, 14, 22, 9), shape('schulter-hinten', 62, 40, 14, 14), shape('schulterblatt', 28, 64, 16, 16), shape('oberarm-hinten', 70, 82, 10, 13), shape('oberarm-aussen', 83, 80, 4, 12)]),
  rview('ellenbogen-vorne', 'ellenbogen', 'Arm von vorn (Handfläche zeigt nach vorn)', 'Daumenseite = Außenseite, Kleinfingerseite = Innenseite.', [shape('oberarm-vorne', 50, 14, 16, 11), shape('ellenbogen-vorne', 50, 46, 11, 12), shape('ellenbogen-aussen', 32, 46, 8, 13), shape('ellenbogen-innen', 68, 46, 8, 13), shape('unterarm-vorne', 50, 80, 14, 12)]),
  rview('ellenbogen-hinten', 'ellenbogen', 'Arm von hinten', 'Sie sehen die Rückseite Ihres Arms mit der Ellenbogenspitze.', [shape('oberarm-hinten', 50, 14, 16, 11), shape('ellenbogen-hinten', 50, 46, 11, 12), shape('ellenbogen-aussen', 68, 46, 8, 13), shape('ellenbogen-innen', 32, 46, 8, 13), shape('unterarm-hinten', 50, 80, 14, 12)]),
  rview('hand-innen', 'hand', 'Hand, Handfläche', 'Sie sehen Ihre Handfläche, die Finger zeigen nach oben.', [shape('finger', 44, 16, 22, 12), shape('daumen', 78, 56, 13, 16), shape('handflaeche', 48, 54, 15, 15), shape('handgelenk-innen', 44, 90, 16, 8), shape('handgelenk-daumenseite', 57, 90, 6, 9)]),
  rview('hand-ruecken', 'hand', 'Hand, Handrücken', 'Sie sehen Ihren Handrücken, die Finger zeigen nach oben.', [shape('finger', 56, 16, 22, 12), shape('daumen', 22, 56, 13, 16), shape('handruecken', 52, 54, 15, 15), shape('handgelenk-aussen', 56, 90, 16, 8), shape('handgelenk-daumenseite', 43, 90, 6, 9)]),
  rview('fuss-oben', 'fuss', 'Fuß von oben', 'Sie sehen Ihren Fuß von oben, die Zehen zeigen nach oben. Die Großzehe liegt zur Körpermitte.', [shape('grosszehe', 20, 14, 9, 10), shape('zehen', 47, 11, 20, 8), shape('fuss-vorne', 44, 46, 15, 15, '{R}r Fußrücken'), shape('fuss-aussenrand', 68, 50, 6, 16), shape('sprunggelenk-innen', 30, 84, 8, 9), shape('sprunggelenk-aussen', 68, 84, 8, 9)]),
  rview('fuss-unten', 'fuss', 'Fußsohle', 'Sie sehen Ihre Fußsohle, die Zehen zeigen nach oben.', [shape('grosszehe', 72, 18, 9, 8), shape('vorfuss', 48, 30, 20, 9), shape('fusssohle', 54, 56, 14, 14), shape('fuss-aussenrand', 28, 50, 6, 14), shape('ferse', 50, 88, 14, 9, '{R} Ferse')]),
  rview('huefte-vorne', 'huefte', 'Hüfte und Oberschenkel von vorn', 'Sie sehen Ihre Hüfte von vorn. Die Leiste liegt zur Körpermitte.', [shape('leiste', 66, 32, 14, 10), shape('huefte-aussen', 18, 38, 9, 17), shape('oberschenkel-vorne', 46, 76, 18, 15)]),
  rview('huefte-hinten', 'huefte', 'Gesäß und Oberschenkel von hinten', 'Sie sehen Ihre Gesäßseite von hinten.', [shape('gesaess', 46, 38, 20, 16), shape('huefte-aussen', 82, 36, 9, 17), shape('oberschenkel-hinten', 54, 78, 18, 14)]),
  rview('ruecken', 'ruecken-unten', 'Rücken und Nacken von hinten', 'Sie sehen Ihren Rücken von hinten: Ihre rechte Seite ist rechts im Bild.', [
    shape('nacken', 50, 8, 8, 6), shape('nacken-seite-rechts', 60, 14, 5, 6), shape('nacken-seite-links', 40, 14, 5, 6),
    shape('ruecken-oben', 50, 34, 8, 12), shape('brustwirbelsaeule-seite-rechts', 68, 34, 9, 12), shape('brustwirbelsaeule-seite-links', 32, 34, 9, 12),
    shape('rippen-seite-rechts', 81, 52, 5, 9), shape('rippen-seite-links', 19, 52, 5, 9),
    shape('ruecken-unten', 50, 64, 7, 9), shape('ruecken-unten-seite-rechts', 66, 66, 8, 11), shape('ruecken-unten-seite-links', 34, 66, 8, 11),
    shape('steissbein', 50, 82, 5, 5), shape('gesaess-rechts', 68, 88, 12, 10), shape('gesaess-links', 32, 88, 12, 10)], {midline: true})
]);
export const regionalViewByKey = key => REGIONAL_VIEWS.find(v => v.key === key) ?? null;
// Formen einer Regionalansicht für eine Seite: Zonen-Id und gespiegelte Koordinaten.
export function regionalShapes(viewKey, side) {
  const view = regionalViewByKey(viewKey);
  if (!view) return [];
  const lab = s => (s.label ? {label: cap(fill(s.label, side))} : {});
  return view.shapes.map(s => (view.midline ? {zoneId: s.zone, cx: s.cx, cy: s.cy, rx: s.rx, ry: s.ry, ...lab(s)}
    : {zoneId: `${s.zone}-${side}`, cx: side === 'links' ? 100 - s.cx : s.cx, cy: s.cy, rx: s.rx, ry: s.ry, ...lab(s)}));
}
export function regionalZoneAt(viewKey, side, x, y) {
  let best = null;
  for (const s of regionalShapes(viewKey, side)) { const d = ((x - s.cx) / s.rx) ** 2 + ((y - s.cy) / s.ry) ** 2; if (d <= 1 && (!best || d < best.d)) best = {zoneId: s.zoneId, d}; }
  return best?.zoneId ?? null;
}
// Genauigkeit einer Stelle: wie sicher der Patient den Ort angibt (nie aus der Zeichnung geraten).
export const PRECISIONS = Object.freeze(['punkt', 'flaeche', 'ungefaehr', 'ganze_region', 'wechselt', 'nicht_eingrenzbar']);
export const PRECISION_LABELS = Object.freeze({punkt: 'genau hier', flaeche: 'als Fläche', ungefaehr: 'ungefähr hier', ganze_region: 'die ganze Region', wechselt: 'die Stelle wechselt', nicht_eingrenzbar: 'kann ich nicht genauer eingrenzen'});

const BY_ID = new Map(ZONES.map(z => [z.id, z]));
export const zoneById = id => BY_ID.get(id) ?? null;
export const zonesOfView = view => ZONES.filter(z => z.view === view);

// Gruppierte Liste für die Auswahl ohne Zeichnung: je Region die Zonen, rechts vor links, mittig zuerst.
export function zoneList() {
  const order = ['Nacken', 'Schulter', 'Ellenbogen', 'Hand/Handgelenk', 'Rücken', 'Hüfte', 'Knie', 'Fuß/Sprunggelenk', 'andere Stelle'];
  return order.map(region => ({region, zones: ZONES.filter(z => z.region === region).sort((a, b) => (a.side === b.side ? 0 : a.side === null ? -1 : b.side === null ? 1 : a.side === 'rechts' ? -1 : 1))}))
    .filter(group => group.zones.length);
}

// Normierter Abstand eines Punkts zur Ellipse (≤ 1: innerhalb).
const distance = (zone, x, y) => ((x - zone.shape.cx) / zone.shape.rx) ** 2 + ((y - zone.shape.cy) / zone.shape.ry) ** 2;
// Zone an einem Punkt: die nächstgelegene Ellipse, die den Punkt enthält (sonst null). Kein Raten außerhalb der Zonen.
export function zoneAt(view, x, y) {
  if (!VIEWS.includes(view) || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  let best = null;
  for (const zone of zonesOfView(view)) {
    const d = distance(zone, x, y);
    if (d <= 1 && (!best || d < best.d)) best = {zone, d};
  }
  return best?.zone ?? null;
}
// Alle Zonen, in denen mindestens ein Punkt einer Zeichnung liegt (Reihenfolge nach Anzahl der Punkte).
export function zonesTouched(view, points) {
  const count = new Map();
  for (const [x, y] of points ?? []) { const zone = zoneAt(view, x, y); if (zone) count.set(zone.id, (count.get(zone.id) ?? 0) + 1); }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}
// Zone im Schwerpunkt einer Zeichnung; liegt der Schwerpunkt außerhalb aller Zonen, die meistberührte Zone.
export function zoneOfDrawing(view, points) {
  if (!points?.length) return null;
  const cx = points.reduce((sum, p) => sum + p[0], 0) / points.length;
  const cy = points.reduce((sum, p) => sum + p[1], 0) / points.length;
  return zoneAt(view, cx, cy)?.id ?? zonesTouched(view, points)[0] ?? null;
}

// Bestätigungssatz für die Patientin (keine Diagnose, nur Ort).
export function confirmText(location) {
  if (location?.wide && location.touchedZones?.length) {
    const labels = location.touchedZones.map(id => zoneById(id)?.label).filter(Boolean);
    return `Sie haben einen größeren Bereich markiert (${labels.slice(0, 4).join(', ')}${labels.length > 4 ? ' …' : ''}). Passt das?`;
  }
  const zone = zoneById(location?.zoneId);
  const how = location?.precision && !['punkt', 'flaeche'].includes(location.precision) ? ` (${PRECISION_LABELS[location.precision]})` : '';
  if (!zone) {
    if (location?.areaKey) return `Sie haben ${fill(areaByKey(location.areaKey).phrase, location.side ?? null)}${how} angegeben. Passt das?`;
    return location?.text ? `Sie haben die Stelle so beschrieben: „${location.text}“${how}. Passt das?` : null;
  }
  return `Sie haben ${zone.phrase}${how} markiert. Passt das?`;
}
export const locationLabel = location => {
  const zone = zoneById(location?.zoneId);
  if (zone) return zone.label;
  if (location?.areaKey) return areaLabel(location.areaKey, location.side);
  if (location?.wide && location.touchedZones?.length) return `Größerer Bereich${location.side ? `, ${SIDE_AREA_WORD[location.side]} Seite` : ''}`;
  if (location?.text) return `Eigene Beschreibung: ${location.text}`;
  if (location?.precision === 'wechselt') return 'Die Stelle wechselt';
  if (location?.precision === 'nicht_eingrenzbar') return 'Nicht genauer eingrenzbar';
  return 'Stelle nicht angegeben';
};

// Prüfung und Normalisierung von concern.locations (für applyPatch). Ergebnis {value, errors}.
const CONTROL = /[\u0000-\u001F\u007F]|\p{Cf}/gu;
const cleanText = value => String(value).replace(CONTROL, '').trim();
const ID = /^[a-z0-9-]{1,24}$/;
const LOCATION_KEYS = ['id', 'zoneId', 'text', 'main', 'radiatesTo', 'radiation', 'drawn', 'confirmed', 'bothSides', 'precision', 'areaKey', 'side', 'point', 'regionalView', 'details'];
export function validateLocations(raw) {
  const errors = [];
  if (!Array.isArray(raw) || raw.length > MAX_LOCATIONS) return {value: null, errors: [`Liste mit höchstens ${MAX_LOCATIONS} Stellen`]};
  const ids = new Set();
  const value = [];
  raw.forEach((entry, index) => {
    const where = `Stelle ${index + 1}`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).some(k => !LOCATION_KEYS.includes(k))) { errors.push(`${where}: nur ${LOCATION_KEYS.join(', ')}`); return; }
    const id = entry.id ?? `s${index + 1}`;
    if (typeof id !== 'string' || !ID.test(id) || ids.has(id)) { errors.push(`${where}: id fehlt oder doppelt`); return; }
    ids.add(id);
    let zoneId = entry.zoneId ?? null;
    if (zoneId !== null && !zoneById(zoneId)) { errors.push(`${where}: unbekannte Zone`); return; }
    const text = entry.text === undefined || entry.text === null ? null : typeof entry.text === 'string' ? cleanText(entry.text) : undefined;
    if (text === undefined || (text && text.length > MAX_LOCATION_TEXT)) { errors.push(`${where}: Text mit höchstens ${MAX_LOCATION_TEXT} Zeichen`); return; }
    let drawn = null;
    if (entry.drawn !== undefined && entry.drawn !== null) {
      const d = entry.drawn;
      const ok = d && typeof d === 'object' && VIEWS.includes(d.view) && Array.isArray(d.points) && d.points.length >= 1 && d.points.length <= MAX_POINTS
        && d.points.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && p[0] >= 0 && p[0] <= FRAME.width && p[1] >= 0 && p[1] <= FRAME.height);
      if (!ok) { errors.push(`${where}: Zeichnung {view, points:[[x,y]]} mit 1 bis ${MAX_POINTS} Punkten im Rahmen ${FRAME.width} × ${FRAME.height}`); return; }
      drawn = {view: d.view, points: d.points.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10])};
    }
    // Genauigkeit, Bereich und Punkt (Runde 6). Ein Punkt ist die ursprüngliche Markierung (Ansicht + Koordinaten), verschiebbar.
    if (entry.precision !== undefined && !PRECISIONS.includes(entry.precision)) { errors.push(`${where}: precision aus ${PRECISIONS.join(', ')}`); return; }
    if (entry.areaKey !== undefined && entry.areaKey !== null && !areaByKey(entry.areaKey)) { errors.push(`${where}: unbekannter Bereich`); return; }
    if (entry.side !== undefined && entry.side !== null && !['rechts', 'links'].includes(entry.side)) { errors.push(`${where}: side muss rechts oder links sein`); return; }
    if (entry.areaKey && areaByKey(entry.areaKey).paired && !entry.side && !zoneId) { errors.push(`${where}: Seite des Bereichs nötig`); return; }
    if (entry.regionalView !== undefined && entry.regionalView !== null && !regionalViewByKey(entry.regionalView)) { errors.push(`${where}: unbekannte Regionalansicht`); return; }
    let point = null;
    if (entry.point !== undefined && entry.point !== null) {
      const pt = entry.point;
      const frame = VIEWS.includes(pt?.view) ? FRAME : regionalViewByKey(pt?.view) ? {width: 100, height: 100} : null;
      if (!frame || !Number.isFinite(pt.x) || !Number.isFinite(pt.y) || pt.x < 0 || pt.y < 0 || pt.x > frame.width || pt.y > frame.height || Object.keys(pt).some(k => !['view', 'x', 'y', 'side'].includes(k))) { errors.push(`${where}: point {view, x, y, side?} im Rahmen der Ansicht`); return; }
      if (pt.side !== undefined && !['rechts', 'links'].includes(pt.side)) { errors.push(`${where}: point.side muss rechts oder links sein`); return; }
      point = {view: pt.view, x: Math.round(pt.x * 10) / 10, y: Math.round(pt.y * 10) / 10, ...(pt.side ? {side: pt.side} : {})};
      const fromPoint = VIEWS.includes(pt.view) ? zoneAt(pt.view, pt.x, pt.y)?.id ?? null : regionalZoneAt(pt.view, pt.side ?? entry.side ?? 'rechts', pt.x, pt.y);
      if (!zoneId && fromPoint) zoneId = fromPoint;
      point.zoneId = fromPoint;
      // Mittige Ansicht (Rücken): Seite aus der Lage ableiten, wenn der Punkt neben keiner Zone liegt (KI-Review A10). Rechts der Person = rechts im Bild.
      if (!pt.side && regionalViewByKey(pt.view)?.midline && !fromPoint && (pt.x > 58 || pt.x < 42)) point.sideDerived = pt.x > 58 ? 'rechts' : 'links';
    }
    if (entry.details !== undefined && (entry.details === null || typeof entry.details !== 'object' || Array.isArray(entry.details))) { errors.push(`${where}: details muss ein Objekt sein`); return; }
    if (!zoneId && !text && !drawn && !entry.areaKey && !['wechselt', 'nicht_eingrenzbar'].includes(entry.precision)) { errors.push(`${where}: Zone, Bereich, Zeichnung oder Beschreibung nötig`); return; }
    const radiatesTo = entry.radiatesTo === undefined ? [] : entry.radiatesTo;
    if (!Array.isArray(radiatesTo) || radiatesTo.length > MAX_RADIATES || radiatesTo.some(z => !zoneById(z))) { errors.push(`${where}: Ausstrahlung als Liste von höchstens ${MAX_RADIATES} Zonen`); return; }
    if (entry.main !== undefined && typeof entry.main !== 'boolean') { errors.push(`${where}: main muss true oder false sein`); return; }
    if (entry.bothSides !== undefined && typeof entry.bothSides !== 'boolean') { errors.push(`${where}: bothSides muss true oder false sein`); return; }
    // Ausstrahlung: 'ja' (mit radiatesTo), 'nein' oder 'unbekannt' – Verneinung und Unwissen bleiben unterscheidbar.
    if (entry.radiation !== undefined && !['ja', 'nein', 'unbekannt'].includes(entry.radiation)) { errors.push(`${where}: radiation muss ja, nein oder unbekannt sein`); return; }
    if (entry.confirmed !== undefined && typeof entry.confirmed !== 'boolean') { errors.push(`${where}: confirmed muss true oder false sein`); return; }
    // Abgeleitet aus der Zeichnung (die Originalmarkierung bleibt gespeichert). Ohne gewählte Zone gilt die abgeleitete.
    const touchedZones = drawn ? zonesTouched(drawn.view, drawn.points) : [];
    // Große Fläche (≥ 3 Zonen): nicht auf eine Zone verkürzen (Patientenreview R5P-7); die Stelle bleibt „mehrere Bereiche“.
    const wide = touchedZones.length >= 3;
    const derivedZoneId = drawn && !wide ? zoneOfDrawing(drawn.view, drawn.points) : null;
    if (!zoneId && derivedZoneId) zoneId = derivedZoneId;
    if (!zoneId && !derivedZoneId && wide && !text && !entry.areaKey) { errors.push(`${where}: große Fläche ohne Zone – bitte kurz in eigenen Worten beschreiben, einen Bereich oder eine Hauptstelle wählen`); return; }
    // Seite einer großen Fläche, wenn alle berührten Zonen auf derselben Seite liegen (Bestand B08).
    const touchedSides = [...new Set(touchedZones.map(id => zoneById(id)?.side).filter(Boolean))];
    const side = entry.side ?? (zoneId ? null : touchedSides.length === 1 ? touchedSides[0] : point?.sideDerived ?? null);
    // Seite der Markierung gegen die Seite der Stelle (KI-Review A3/A4): Widerspruch wird nie still bestätigt.
    const markSide = point ? (point.zoneId ? zoneById(point.zoneId)?.side : point.side) ?? null : null;
    const sideConflict = Boolean(zoneId && markSide && zoneById(zoneId)?.side && zoneById(zoneId).side !== markSide);
    // Herkunft der Zone (A13): gewählt, aus dem Punkt oder aus der Zeichnung abgeleitet.
    const zoneSource = !zoneId ? null : point && point.zoneId === zoneId ? 'aus_punkt' : drawn && derivedZoneId === zoneId ? 'aus_zeichnung' : 'gewaehlt';
    const precision = entry.precision ?? (point && !drawn ? 'punkt' : drawn ? 'flaeche' : entry.areaKey ? 'ganze_region' : null);
    const radiation = radiatesTo.length ? 'ja' : entry.radiation === 'ja' ? 'unbekannt' : (entry.radiation ?? null);
    value.push({id, zoneId, ...(text ? {text} : {}), ...(precision ? {precision} : {}), ...(entry.areaKey ? {areaKey: entry.areaKey} : {}), ...(side ? {side} : {}), ...(point ? {point} : {}), ...(entry.regionalView ? {regionalView: entry.regionalView} : {}), ...(entry.details ? {details: entry.details} : {}), main: entry.main === true, ...(entry.bothSides === true ? {bothSides: true} : {}), radiatesTo: [...new Set(radiatesTo)].filter(z => z !== zoneId), radiation,
      ...(drawn ? {drawn, derivedZoneId, touchedZones, wide, mismatch: Boolean(derivedZoneId && entry.zoneId && derivedZoneId !== entry.zoneId)} : {}), ...(zoneSource ? {zoneSource} : {}),
      ...(sideConflict ? {sideConflict: true} : {}), confirmed: entry.confirmed === true && !sideConflict});
  });
  if (value.filter(l => l.main).length > 1) errors.push('Nur eine Hauptbeschwerde');
  return {value: errors.length ? null : value, errors};
}
// Bei genau einer Stelle ist sie die Hauptbeschwerde (keine Wahl nötig). Bei mehreren bleibt die Wahl beim Patienten.
export const mainLocation = locations => (locations?.length === 1 ? locations[0] : (locations ?? []).find(l => l.main) ?? null);
export const needsMainChoice = locations => (locations?.length ?? 0) > 1 && !(locations ?? []).some(l => l.main);

// Region und Seite der Hauptbeschwerde (für Weg, Terminart und Seitenabgleich). „beidseits“ nur, wenn dieselbe Stelle
// auf beiden Seiten markiert ist. Ohne Zone (nur Beschreibung): andere Stelle, Seite offen.
export function regionSideOf(locations) {
  const main = mainLocation(locations);
  if (!main) return null;
  const zone = zoneById(main.zoneId);
  if (!zone) {
    const a = areaByKey(main.areaKey);
    if (a) return {region: a.region, side: a.paired ? main.side ?? null : null};
    // Große Fläche: Region nur, wenn alle berührten Zonen in derselben Region liegen; Seite, wenn einheitlich.
    const touched = (main.touchedZones ?? []).map(zoneById).filter(Boolean);
    const regions = [...new Set(touched.map(z => z.region))];
    return {region: regions.length === 1 ? regions[0] : 'andere Stelle', side: main.side ?? null};
  }
  if (!zone.side) return {region: zone.region, side: null};
  const sides = new Set((locations ?? []).map(l => zoneById(l.zoneId)).filter(z => z && z.region === zone.region && z.side).map(z => z.side));
  // Zwei Seiten markiert heißt nicht automatisch „beide gleichzeitig“ (Patientenreview R5P-6): Seite der Hauptbeschwerde,
  // „beidseits“ nur, wenn der Patient es bei der Hauptbeschwerde ausdrücklich bestätigt (bothSides).
  return {region: zone.region, side: sides.size > 1 && main.bothSides === true ? 'beidseits' : zone.side, ...(sides.size > 1 ? {otherSide: true} : {})};
}
// Seiten aller markierten Stellen (für den Widerspruchsabgleich mit dem Freitext).
export const sidesOfLocations = locations => [...new Set((locations ?? []).flatMap(l => [l.zoneId, ...(l.radiatesTo ?? [])]).map(id => zoneById(id)?.side).filter(Boolean))];
