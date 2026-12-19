// Adressen der Patientenseite. Auf dem Kursserver gelten die festen Pfade (/patient, /patient/vorbereitung, /patient/start/<Kürzel>).
// In der statischen Demo (GitHub Pages, in einem Unterordner; <html data-static-demo>) liegen dieselben Seiten relativ zum Ordner der Demo:
//   /patient                 → <Demo>/              (index.html)
//   /patient/vorbereitung    → <Demo>/vorbereitung.html
//   /patient/start/TEST-A    → <Demo>/?start=TEST-A (static-demo/boot.mjs meldet an, wie der Startlink des Servers)
// Suchteil und Hash bleiben erhalten. Andere Adressen bleiben unverändert.
export const STATIC_DEMO = typeof document !== 'undefined' && document.documentElement?.hasAttribute('data-static-demo');
// Dieses Modul liegt in public-patient/; der Ordner darüber ist die Wurzel der Demo.
const demoRoot = () => new URL('../', import.meta.url);
const PAGE = /^\/patient(?:\/(vorbereitung)|\/start\/([A-Za-z0-9_-]{1,64}))?\/?(\?[^#]*)?(#.*)?$/;

export function pageUrl(path, {staticDemo = STATIC_DEMO, root = null} = {}) {
  if (!staticDemo || typeof path !== 'string') return path;
  const m = PAGE.exec(path);
  if (!m) return path;
  const [, prep, start, query = '', hash = ''] = m;
  const params = new URLSearchParams(query);
  if (start) {
    const to = params.get('to');
    params.delete('to');
    params.set('start', start);
    if (to) params.set('to', to);
  }
  const search = params.toString();
  const url = new URL(`${prep ? 'vorbereitung.html' : ''}${search ? `?${search}` : ''}${hash}`, root ?? demoRoot());
  return `${url.pathname}${url.search}${url.hash}`;
}
