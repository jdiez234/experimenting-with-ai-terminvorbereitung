// `npm run serve:pages`: liefert site/ (aus `npm run build:pages`) wie GitHub Pages in einem Unterordner aus – nur Dateien, keine Server-Logik.
// Standard: http://127.0.0.1:4360/experimenting-with-ai-terminvorbereitung/ (PORT, PAGES_BASE bzw. --base ändern das). Fehlende Pfade
// bekommen wie bei GitHub Pages site/404.html mit Status 404. Nur 127.0.0.1, nur GET und HEAD.
import http from 'node:http';
import {readFile, stat} from 'node:fs/promises';
import {extname, join, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const arg = name => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const MIME = {'.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8'};

export function createPagesServer({dir = resolve(root, 'site'), base = '/experimenting-with-ai-terminvorbereitung/'} = {}) {
  const top = resolve(dir);
  const fileOf = async pathname => {
    const target = resolve(top, `.${pathname}`);
    if (target !== top && !target.startsWith(top + sep)) return null;
    try {
      const info = await stat(target);
      if (info.isDirectory()) return fileOf(`${pathname.replace(/\/?$/, '/')}index.html`);
      return info.isFile() ? target : null;
    } catch { return null; }
  };
  return http.createServer(async (req, res) => {
    const send = (status, body, type, headers = {}) => { res.writeHead(status, {'Content-Type': type, 'Cache-Control': 'no-store', ...headers}); res.end(req.method === 'HEAD' ? undefined : body); };
    if (!['GET', 'HEAD'].includes(req.method)) return send(405, 'Methode nicht erlaubt', MIME['.txt']);
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); } catch { return send(400, 'Ungültige Adresse', MIME['.txt']); }
    if (`${pathname}/` === base) return send(301, '', MIME['.txt'], {Location: base});
    const notFound = async () => { try { return send(404, await readFile(join(top, '404.html')), MIME['.html']); } catch { return send(404, 'Nicht gefunden', MIME['.txt']); } };
    if (!pathname.startsWith(base) || pathname.includes('\0')) return notFound();
    const file = await fileOf(`/${pathname.slice(base.length)}`);
    if (!file) return notFound();
    return send(200, await readFile(file), MIME[extname(file)] ?? 'application/octet-stream');
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = /^\d{2,5}$/.test(process.env.PORT ?? '') ? Number(process.env.PORT) : 4360;
  const base = arg('--base') ?? process.env.PAGES_BASE ?? '/experimenting-with-ai-terminvorbereitung/';
  const server = createPagesServer({dir: resolve(arg('--dir') ?? join(root, 'site')), base});
  server.on('error', error => { console.error(error.code === 'EADDRINUSE' ? `Port ${port} ist belegt (PORT=… wählen).` : error.message); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => console.log(`Statische Demo (nur Dateien aus site/): http://127.0.0.1:${port}${base}\n· Beenden mit Strg+C`));
}
