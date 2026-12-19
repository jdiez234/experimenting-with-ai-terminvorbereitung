// `npm run build:pages`: statische Demo der Patientenseite für GitHub Pages (ohne Server, ohne Abhängigkeiten, ohne Bundler).
// Ergebnis: site/ mit
//   index.html, vorbereitung.html   Seiten aus public-patient/ mit Import-Map (node:* → static-demo/node-shims/) und static-demo/boot.mjs
//   public-patient/, src/, static-demo/   genau die Module, die die Seiten laden (Importgraph), unverändert als ESM
//   ui.mjs, logo.png, lato-*.woff2       aus public/
//   404.html                       leitet die Serverpfade (/patient, /patient/vorbereitung, /patient/start/<Kürzel>) auf die Demo um
//   .nojekyll                      GitHub Pages liefert die Dateien unverändert aus
// Alle Verweise sind relativ: Die Demo läuft in jedem Unterordner (GitHub Pages: /<Repository>/). Nur 404.html kennt den Unterordner
// (PAGES_BASE bzw. --base, Standard /experimenting-with-ai-terminvorbereitung/), weil GitHub Pages sie unter beliebigen Pfaden ausliefert.
import {cp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {dirname, join, posix, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
export const DEFAULT_BASE = '/experimenting-with-ai-terminvorbereitung/';

// node:*-Importe der Module aus src/ (nur src/ai.mjs, src/domain.mjs, src/accounts.mjs, src/portal-actions.mjs) → Ersatz im Browser.
export const IMPORT_MAP = Object.freeze({
  'node:crypto': './static-demo/node-shims/crypto.mjs',
  'node:fs/promises': './static-demo/node-shims/fs-promises.mjs',
  'node:os': './static-demo/node-shims/os.mjs',
  'node:path': './static-demo/node-shims/path.mjs',
  'node:child_process': './static-demo/node-shims/child-process.mjs'
});
const PAGES = {'index.html': {source: 'public-patient/index.html', entry: 'app'}, 'vorbereitung.html': {source: 'public-patient/vorbereitung.html', entry: 'prep'}};
const ENTRIES = ['static-demo/boot.mjs', 'public-patient/app.mjs', 'public-patient/prep.mjs'];
// Pfad in site/ → Quelldatei im Repository (public/ liegt in der Wurzel der Demo, wie auf dem Server).
const sourceOf = path => (/^(public-patient|src|static-demo)\//.test(path) ? path : `public/${path}`);
const REFERENCE_RE = /\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|\bimport\s*['"]([^'"]+)['"]|url\(\s*["']?([^"')]+)["']?\s*\)/g;
const HTML_REF_RE = /\b(?:src|href)="([^"]*)"/g;

// Seite für die Demo: Kennzeichen (Testmodus, statische Demo), relative Verweise, Import-Map und boot.mjs statt app.mjs/prep.mjs.
export function transformPage(html, entry) {
  let out = html.replace(/<html\b([^>]*)>/, (_, attrs) => `<html${attrs} data-test-mode="1" data-static-demo="${entry}">`);
  out = out.replace(/<script type="module" src="\/patient\/(?:app|prep)\.mjs"><\/script>/,
    `<script type="importmap">${JSON.stringify({imports: IMPORT_MAP})}</script>\n  <script type="module" src="static-demo/boot.mjs"></script>`);
  out = out.replace(/(\b(?:src|href)=")\/patient\/([a-z0-9-]+\.(?:css|mjs))"/g, '$1public-patient/$2"')
    .replace(/(\b(?:src|href)=")\/(logo\.png)"/g, '$1$2"')
    .replace(/(\bhref=")\/patient"/g, '$1./"');
  const left = [...out.matchAll(HTML_REF_RE)].map(m => m[1]).filter(ref => ref.startsWith('/') || /^[a-z]+:\/\//i.test(ref));
  if (left.length) throw new Error(`Absolute Verweise in der Seite (${entry}): ${left.join(', ')}`);
  if (!out.includes('static-demo/boot.mjs')) throw new Error(`Einstieg der Seite (${entry}) nicht ersetzt.`);
  return out;
}

// GitHub Pages liefert 404.html für jeden fehlenden Pfad. Serverpfade der Kursversion führen auf die Demo; sonst eine kurze Fehlerseite.
export function notFoundPage(base) {
  const b = JSON.stringify(base);
  return `<!doctype html>
<html lang="de" data-test-mode="1">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <meta name="color-scheme" content="light dark">
  <link rel="icon" href="data:,">
  <title>Seite nicht gefunden – Gelenkzentrum Jena</title>
  <script>
    (function () {
      var base = ${b};
      var path = location.pathname;
      if (path.indexOf(base) !== 0) return;
      var rest = path.slice(base.length);
      var start = /^patient\\/start\\/([A-Za-z0-9-]{1,12})\\/?$/.exec(rest);
      var params = new URLSearchParams(location.search);
      var target = null;
      if (start) target = base + '?start=' + encodeURIComponent(start[1]) + (params.get('to') === 'vorbereitung' ? '&to=vorbereitung' : '');
      else if (/^patient\\/vorbereitung\\/?$/.test(rest)) target = base + 'vorbereitung.html' + location.search + location.hash;
      else if (/^patient\\/?$/.test(rest)) target = base + location.search + location.hash;
      if (target) location.replace(target);
    })();
  </script>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; background: Canvas; color: CanvasText; }
    .band { margin: 0; padding: .5rem 1rem; background: #fff3c4; color: #3d3000; font-size: .95rem; }
    main { max-width: 34rem; margin: 0 auto; padding: 2rem 1rem; line-height: 1.5; }
    a { color: LinkText; }
  </style>
</head>
<body>
  <p class="band">Testumgebung – bitte erfundene Daten, keine echten Gesundheitsdaten.</p>
  <main>
    <h1>Diese Seite gibt es nicht</h1>
    <p>Vielleicht ist der Link unvollständig. Über die Startseite kommen Sie zu Ihrem Termin, zur Buchung und zur Vorbereitung.</p>
    <p>In dringenden Fällen: 112, ärztlicher Bereitschaftsdienst 116 117.</p>
    <p><a href="${base}">Zur Startseite</a></p>
  </main>
</body>
</html>
`;
}

// Importgraph ab den Einstiegen: relative Importe, dynamische Importe mit festem Pfad, CSS-url(). node:* nur über die Import-Map.
export async function collectFiles(dir = root) {
  const files = new Set();
  const queue = [...ENTRIES, ...Object.values(IMPORT_MAP).map(p => p.slice(2))];
  for (const page of Object.values(PAGES)) {
    const html = await readFile(join(dir, page.source), 'utf8');
    for (const m of transformPage(html, page.entry).matchAll(HTML_REF_RE)) if (/\.(?:css|mjs|png|woff2)$/.test(m[1])) queue.push(posix.normalize(m[1]));
  }
  while (queue.length) {
    const path = queue.shift();
    if (files.has(path)) continue;
    files.add(path);
    if (!/\.(?:mjs|css)$/.test(path)) continue;
    const text = await readFile(join(dir, sourceOf(path)), 'utf8');
    for (const m of text.matchAll(REFERENCE_RE)) {
      const spec = m[1] ?? m[2] ?? m[3] ?? m[4];
      if (!spec || spec.startsWith('data:') || spec.startsWith('#')) continue;
      if (spec.startsWith('node:')) {
        if (!IMPORT_MAP[spec]) throw new Error(`${path}: ${spec} hat keinen Ersatz im Browser (IMPORT_MAP).`);
        continue;
      }
      if (!/\.[a-z0-9]+$/i.test(spec)) continue;
      if (spec.startsWith('/') || /^[a-z]+:/i.test(spec)) throw new Error(`${path}: absoluter Verweis ${spec} (in einem Unterordner nicht erreichbar).`);
      const target = posix.normalize(posix.join(posix.dirname(path), spec));
      if (target.startsWith('..')) throw new Error(`${path}: ${spec} liegt außerhalb der Demo.`);
      queue.push(target);
    }
  }
  return [...files].sort();
}

export async function buildPages({out = resolve(root, 'site'), base = DEFAULT_BASE} = {}) {
  if (!/^\/(?:[A-Za-z0-9._-]+\/)*$/.test(base)) throw new Error(`Unterordner muss mit / beginnen und enden: ${base}`);
  const files = await collectFiles(root);
  await rm(out, {recursive: true, force: true});
  await mkdir(out, {recursive: true});
  for (const path of files) {
    await mkdir(dirname(join(out, path)), {recursive: true});
    await cp(join(root, sourceOf(path)), join(out, path));
  }
  for (const [name, page] of Object.entries(PAGES)) await writeFile(join(out, name), transformPage(await readFile(join(root, page.source), 'utf8'), page.entry));
  await writeFile(join(out, '404.html'), notFoundPage(base));
  await writeFile(join(out, '.nojekyll'), '');
  return {out, base, files: [...Object.keys(PAGES), '404.html', '.nojekyll', ...files]};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await buildPages({out: resolve(arg('--out') ?? join(root, 'site')), base: arg('--base') ?? process.env.PAGES_BASE ?? DEFAULT_BASE});
  console.log(`Statische Demo gebaut: ${result.files.length} Dateien in ${result.out.replace(root, '')}/ (Unterordner für 404.html: ${result.base})`);
}
