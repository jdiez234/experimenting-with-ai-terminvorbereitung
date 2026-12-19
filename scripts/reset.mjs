// `npm run reset`: Demo zurücksetzen.
// Läuft der Kursserver (PORT, Standard 4350), setzt er über POST /api/patient/demo-reset zurück – wie der Knopf auf der Seite.
// Läuft er nicht, wird der gespeicherte Datenstand gelöscht; beim nächsten `npm start` entsteht er frisch aus den erfundenen Seed-Daten.
import {readdir, rm} from 'node:fs/promises';
import {basename, dirname, extname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = /^\d{2,5}$/.test(process.env.PORT ?? '') ? Number(process.env.PORT) : 4350;

async function viaServer() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/patient/demo-reset`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({confirm: true}), signal: controller.signal});
    if (!res.ok) return {reached: true, ok: false, text: (await res.json().catch(() => ({}))).error ?? `HTTP ${res.status}`};
    return {reached: true, ok: true, body: await res.json()};
  } catch {
    return {reached: false};
  } finally {
    clearTimeout(timer);
  }
}

// Ohne laufenden Server: Standard ist der Laufzeitordner .runtime/ (gehört nur zu diesem Projekt). Mit GZJ_STATE nur die Dateien dieses Stands.
async function deleteData() {
  if (!process.env.GZJ_STATE) {
    const dir = join(root, '.runtime');
    await rm(dir, {recursive: true, force: true});
    return dir;
  }
  const path = resolve(process.env.GZJ_STATE);
  const dir = dirname(path);
  const stem = basename(path, extname(path));
  const names = await readdir(dir).catch(() => []);
  for (const name of names) if (name === `${stem}.json` || name === `${stem}.demo.json` || name === `${stem}.workspace.json` || (name.startsWith(`${stem}.`) && name.endsWith('.tmp')) || /^state\.before-(migration|reset)-.*\.json$/.test(name)) await rm(join(dir, name), {force: true});
  for (const sub of ['uploads', 'handover']) await rm(join(dir, sub), {recursive: true, force: true});
  return path;
}

const server = await viaServer();
if (server.reached && server.ok) {
  console.log(`Demo zurückgesetzt (laufender Server auf Port ${port}, Testlauf ${server.body.run}). Bitte die Seite im Browser neu laden.`);
} else if (server.reached) {
  console.error(`Der Server auf Port ${port} hat das Zurücksetzen abgelehnt: ${server.text}`);
  process.exitCode = 1;
} else {
  const target = await deleteData();
  console.log(`Kein Server auf Port ${port} erreichbar – gespeicherter Datenstand gelöscht (${basename(target)}). Beim nächsten „npm start“ beginnt alles frisch.`);
}
