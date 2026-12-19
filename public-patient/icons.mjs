// Zeichensatz der Patientenseite (docs/R12-DESIGN-RICHTUNG.md 3.5): eigene Inline-SVGs im Raster 24 × 24, Strich 1,75,
// runde Enden, currentColor, Größe in em (wächst mit dem Text). Ein Zeichen steht nie ohne Wort; alle sind aria-hidden.
// Dazu die Gelenklinie als Marke (zwei Segmente, die sich in einem cyanfarbenen Punkt treffen) und das Häkchen der Bestätigung.
const NS = 'http://www.w3.org/2000/svg';

const PATHS = Object.freeze({
  calendar: ['M6.5 5h11A2.5 2.5 0 0 1 20 7.5v10a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.500v-10A2.5 2.500 0 0 1 6.5 5z', 'M8 3v4', 'M16 3v4', 'M4 10h16'],
  calendarPlus: ['M6.5 5h11A2.5 2.5 0 0 1 20 7.5v10a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.500v-10A2.5 2.500 0 0 1 6.5 5z', 'M8 3v4', 'M16 3v4', 'M4 10h16', 'M12 12.5v5', 'M9.5 15h5'],
  clock: ['M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16z', 'M12 8v4l3 2'],
  pin: ['M12 21s-6-5.200-6-10a6 6 0 1 1 12 0c0 4.800-6 10-6 10z', 'M12 9a2 2 0 1 0 0 4a2 2 0 0 0 0-4z'],
  person: ['M12 4.500a3.500 3.500 0 1 0 0 7a3.500 3.500 0 0 0 0-7z', 'M5 20c.800-3.600 3.600-5.500 7-5.500s6.200 1.900 7 5.500'],
  people: ['M9 5.500a3 3 0 1 0 0 6a3 3 0 0 0 0-6z', 'M3 19.500c.600-3 2.900-4.700 6-4.700s5.400 1.700 6 4.700', 'M16 6a2.700 2.700 0 0 1 0 5.400', 'M17.500 14.900c1.900.500 3.100 2 3.500 4.100'],
  key: ['M8 10.500a3.500 3.500 0 1 0 0 7a3.500 3.500 0 0 0 0-7z', 'M10.500 11.500L19 3', 'M16 6l2.500 2.500', 'M13.500 8.500l2 2'],
  phone: ['M6 4h3l1.500 4-2 1.500a11 11 0 0 0 5 5l1.500-2 4 1.500v3a2 2 0 0 1-2 2A15 15 0 0 1 4 6a2 2 0 0 1 2-2z'],
  doc: ['M7 3h7l4 4v14H7z', 'M14 3v4h4', 'M10 12h5', 'M10 16h5'],
  upload: ['M12 16V5', 'M8 9l4-4 4 4', 'M5 19h14'],
  pen: ['M4 20l1-4L16 5l3 3L8 19z', 'M14 7l3 3'],
  check: ['M5 12.500l4.500 4.500L19 7.500'],
  cross: ['M6 6l12 12', 'M18 6L6 18'],
  next: ['M9 5l7 7-7 7'],
  back: ['M15 5l-7 7 7 7'],
  info: ['M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16z', 'M12 11v5.500', 'M12 7.800v.100'],
  warn: ['M12 4l9 16H3z', 'M12 10v4.500', 'M12 17.200v.100'],
  help: ['M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16z', 'M9.600 9.600a2.500 2.500 0 1 1 3.500 2.300c-.700.400-1.100 1-1.100 1.800', 'M12 16.800v.100'],
  menu: ['M4 7h16', 'M4 12h16', 'M4 17h16'],
  mail: ['M5.500 6h13A2.500 2.500 0 0 1 21 8.500v7a2.500 2.500 0 0 1-2.500 2.500h-13A2.500 2.500 0 0 1 3 15.500v-7A2.500 2.500 0 0 1 5.500 6z', 'M4 8l8 6 8-6'],
  chat: ['M5 5h14v10H10l-4 4v-4H5z'],
  home: ['M4 11l8-7 8 7', 'M6 10v10h12V10'],
  logout: ['M10 4H5v16h5', 'M14 8l4 4-4 4', 'M18 12H9'],
  refresh: ['M19 12a7 7 0 1 1-2.200-5.100', 'M19 4v4h-4'],
  pulse: ['M3 12h4l2-5 4 10 2-5h6'],
  move: ['M4 8h13', 'M14 5l3 3-3 3', 'M20 16H7', 'M10 13l-3 3 3 3'],
  trash: ['M5 7h14', 'M9 7V4h6v3', 'M7 7l1 13h8l1-13'],
  print: ['M7 9V4h10v5', 'M7 17H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2', 'M7 14h10v6H7z']
});
export const ICON_NAMES = Object.freeze(Object.keys(PATHS));

function el(tag, attrs = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  node.append(...children.filter(Boolean));
  return node;
}

export function gzIcon(name, {className = ''} = {}) {
  const paths = PATHS[name] ?? PATHS.info;
  return el('svg', {viewBox: '0 0 24 24', class: `gz-icon ${className}`.trim(), 'aria-hidden': 'true', focusable: 'false'}, ...paths.map(d => el('path', {d})));
}

// Gelenklinie als Marke: zwei Segmente auf einer ruhigen Fläche, Gelenkpunkt in Cyan. variant: 'joint' | 'calendar' | 'sheet' | 'empty' | 'broken'.
export function gzMark(variant = 'joint', {className = 'gz-empty-mark'} = {}) {
  const shapes = {
    joint: [el('path', {class: 'gz-mark-line', d: 'M17 47L31 30L49 24'}), el('circle', {class: 'gz-mark-dot', cx: 31, cy: 30, r: 5})],
    calendar: [el('rect', {class: 'gz-mark-line', x: 18, y: 20, width: 28, height: 26, rx: 4}), el('path', {class: 'gz-mark-line', d: 'M18 28h28M25 16v6M39 16v6'}), el('circle', {class: 'gz-mark-dot', cx: 32, cy: 37, r: 4.500})],
    sheet: [el('path', {class: 'gz-mark-line', d: 'M22 16h14l8 8v24H22z'}), el('path', {class: 'gz-mark-line', d: 'M27 35l4 4l7-8'}), el('circle', {class: 'gz-mark-dot', cx: 44, cy: 24, r: 4.500})],
    empty: [el('path', {class: 'gz-mark-line', d: 'M16 40l6-16h20l6 16v6H16z'}), el('path', {class: 'gz-mark-line', d: 'M16 40h10l2 4h8l2-4h10'}), el('circle', {class: 'gz-mark-dot', cx: 32, cy: 24, r: 4.500})],
    broken: [el('path', {class: 'gz-mark-line', d: 'M14 36h12'}), el('path', {class: 'gz-mark-line', d: 'M38 28h12'}), el('circle', {class: 'gz-mark-dot', cx: 32, cy: 32, r: 5})]
  };
  return el('svg', {viewBox: '0 0 64 64', class: className, 'aria-hidden': 'true', focusable: 'false'}, el('circle', {class: 'gz-mark-tint', cx: 32, cy: 32, r: 30}), ...(shapes[variant] ?? shapes.joint));
}

// Häkchen im Kreis (64 px), zeichnet sich einmal; mit Textalternative über den Aufrufer (sr-only daneben).
export function gzCheck({draw = true} = {}) {
  return el('svg', {viewBox: '0 0 64 64', class: `gz-check${draw ? ' gz-check--draw' : ''}`, 'aria-hidden': 'true', focusable: 'false'},
    el('circle', {cx: 32, cy: 32, r: 30}), el('path', {d: 'M20 33l8 8l16-17'}));
}
