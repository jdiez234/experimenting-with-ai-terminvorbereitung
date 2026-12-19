// Kursversion „Experimenting with AI“: nur der Patiententeil der Terminvorbereitung des GZJ-Praxisprototyps.
// Immer im Testmodus (erfundene Daten, Testband, Testkonten), nur auf 127.0.0.1, ohne Modellaufruf und ohne externe Dienste.
// Erreichbar ist ausschließlich die Patientenseite: Seiten unter /patient, Startlinks, /api/patient/… und die Dateien, die die
// Patientenseite tatsächlich lädt (Importgraph, wie im LAN-Modus des Prototyps). Alles andere – auch /api/state und /api/actions
// der Praxis – antwortet mit 404. Zurücksetzen: POST /api/patient/demo-reset (nur lokal) oder `npm run reset`.
import http from 'node:http';
import {createHash, randomBytes} from 'node:crypto';
import {readdir, readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve, extname} from 'node:path';
import {createStore} from './src/store.mjs';
import {DomainError} from './src/domain.mjs';
import {SESSION_RELOGIN} from './src/portal-actions.mjs';
import {testRunActive} from './src/test-run.mjs';
import {longDate, shortTime} from './src/portal.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
// PORT: Standard 4350. Der Server lauscht nur auf 127.0.0.1.
export const PORT = /^\d{2,5}$/.test(process.env.PORT ?? '') ? Number(process.env.PORT) : 4350;
export const HOST = '127.0.0.1';
const MAX_BODY_BYTES = 100_000;
// Patientenportal: Demo-Sitzung im Speicher, Upload-Grenzen laut Vertrag.
const PATIENT_COOKIE = 'gzj_patient=';
const MAX_UPLOAD_BODY_BYTES = 3 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const UPLOAD_TYPES = {'application/pdf': [0x25, 0x50, 0x44, 0x46], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/jpeg': [0xff, 0xd8, 0xff]};
const UPLOAD_EXT = {'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg'};
const MAX_PATIENT_SESSIONS = 200;
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const MIME = {'.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2'};
// URL-Pfad → Datei unter public-patient/. Die Seite der Testleitung gehört nicht zur Kursversion.
const PATIENT_PAGES = {
  '/patient': 'index.html',
  '/patient/vorbereitung': 'vorbereitung.html'
};
const SESSION_IDLE_DEFAULT_MIN = 30;
// Kein Modellaufruf: Der KI-Anbieter der Kursversion ist nie verfügbar (die Patientenseite ruft ohnehin kein Modell auf).
export const NO_AI = Object.freeze({provider: 'keiner (Kursversion)', isAvailable: async () => false});
// Die Testperson für den Kurs (Startlink /patient/start/TEST-A): erster Termin, noch nicht vorbereitet.
export const COURSE_PERSONA = 'TEST-A';
export const COURSE_PERSONA_APPOINTMENT = 'appt-prep-1';
export const NOT_IN_COURSE = 'Diese Adresse gehört nicht zur Kursversion. Hier gibt es nur die Patientenseite.';
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const escapeHtml = text => String(text).replace(/[&<>"]/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[ch]);
const notFoundHtml = testRun => `<!doctype html><html lang="de"${testRun?.active ? ' data-test-mode="1"' : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>Seite nicht gefunden – Gelenkzentrum Jena</title>
<link rel="stylesheet" href="/patient/tokens.css"><link rel="stylesheet" href="/patient/patient.css">
<style>body{margin:0;font-family:Lato,system-ui,sans-serif;background:var(--bg,Canvas);color:var(--ink,CanvasText)}.nf-main{max-width:34rem;margin:0 auto;padding:2rem 1rem}.nf-main p{line-height:1.5}.nf-band{position:static}</style></head>
<body>${testRun?.active ? `<aside class="gz-testband nf-band" data-fk="gz-testband" aria-label="Hinweis zur Testumgebung"><p>${escapeHtml(testRun.notice ?? 'Testumgebung – bitte erfundene Daten, keine echten Gesundheitsdaten.')}</p></aside>` : ''}
<main class="pt-main nf-main" id="main"><h1>Diese Seite gibt es nicht</h1><p>Vielleicht ist der Link unvollständig. Über die Startseite kommen Sie zu Ihrem Termin, zur Buchung und zur Vorbereitung.</p><p>In dringenden Fällen: 112, ärztlicher Bereitschaftsdienst 116 117.</p><p><a class="btn btn-primary" href="/patient">Zur Startseite</a></p></main></body></html>`;
// Dateien, die die Patientenseite lädt: statische und dynamische Importe, CSS-url() und src/href der HTML-Seiten, ausgehend von public-patient/.
// Ergebnis: Menge von URL-Pfaden außerhalb von /patient/ (z. B. /src/portal.mjs, /ui.mjs, /logo.png, /lato-700.woff2). 30 s zwischengespeichert.
const REFERENCE_RE = /\bfrom\s*['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)|\bimport\s*['"]([^'"]+)['"]|url\(\s*["']?([^"')]+)["']?\s*\)|\b(?:src|href)="([^"#?]+)"/g;
const fileOfUrl = url => (url.startsWith('/patient/') ? `public-patient/${url.slice(9)}` : url.startsWith('/src/') ? url.slice(1) : `public${url}`);
export async function patientAssetUrls() {
  const seen = new Set();
  const queue = [];
  for (const name of await readdir(resolve(root, 'public-patient')).catch(() => [])) if (/\.(?:mjs|css|html)$/.test(name)) queue.push(`/patient/${name}`);
  while (queue.length) {
    const url = queue.shift();
    let text;
    try { text = await readFile(resolve(root, fileOfUrl(url)), 'utf8'); } catch { continue; }
    for (const m of text.matchAll(REFERENCE_RE)) {
      const spec = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5];
      if (!spec || /^(?:[a-z]+:|\/\/|#)/i.test(spec)) continue;
      const target = new URL(spec, `http://127.0.0.1${url}`).pathname;
      if (target.startsWith('/patient/') || target.startsWith('/api/') || seen.has(target) || !/\.[a-z0-9]+$/i.test(target)) continue;
      seen.add(target);
      if (/\.(?:mjs|js|css)$/.test(target)) queue.push(target);
    }
  }
  return seen;
}

function sendJson(res, status, data, headers = {}) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', ...headers});
  res.end(JSON.stringify(data));
}

// Puffert höchstens `limit` Bytes. Bei Überschreitung wird der Rest gelesen und verworfen und
// erst danach mit 413 geantwortet, damit die Antwort den Client zuverlässig erreicht (ein
// vorzeitiges Schließen würde die Verbindung zurücksetzen). Die Dauer begrenzt requestTimeout.
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    let overflow = Number.isFinite(declared) && declared > limit;
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      if (overflow) return;
      size += chunk.length;
      if (size > limit) {
        overflow = true;
        chunks.length = 0;
      } else chunks.push(chunk);
    });
    req.on('end', () => {
      if (overflow) reject(new DomainError('Anfrage zu groß', 413, 'BODY_TOO_LARGE'));
      else resolve(Buffer.concat(chunks));
    });
    req.on('error', () => reject(new DomainError('Verbindung abgebrochen', 400, 'ABORTED')));
    req.on('close', () => reject(new DomainError('Verbindung abgebrochen', 400, 'ABORTED')));
  });
}

const cookieValue = (req, name) => (req.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(name))?.slice(name.length);
const isJson = req => req.headers['content-type']?.split(';')[0].trim().toLowerCase() === 'application/json';
async function readJson(req, limit) {
  if (!isJson(req)) throw new DomainError('JSON erforderlich', 415, 'CONTENT_TYPE');
  const raw = await readBody(req, limit);
  let body;
  try { body = JSON.parse(raw.toString('utf8')); } catch { throw new DomainError('Ungültiges JSON', 400, 'INVALID_JSON'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DomainError('Ungültige Eingabe');
  return body;
}
// Dateiname nur als bereinigte Anzeige-Metadaten (nie für den Speicherpfad).
const displayName = value => String(value ?? '').replace(/[\u0000-\u001f\u007f/\\]|\p{Cf}/gu, '').trim().slice(0, 120) || 'Unterlage';

export async function createApp({storePath = resolve(root, '.runtime/state.json'), ai = NO_AI, testMode = true, testDay, sessionIdleMinutes, clock} = {}) {
  // clock ('HH:MM'): feste Uhrzeit nur für Tests. testMode ist in der Kursversion immer an (nur Tests schalten ihn aus).
  const storeOptions = {ai, testMode, ...(testDay !== undefined ? {testDay} : {}), ...(clock ? {clock} : {})};
  const store = await createStore(storePath, storeOptions);
  const bootId = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14) + randomBytes(3).toString('hex');
  // Angaben zur Testperson des Kurses für die Startseite (ohne Anmeldung sichtbar): Name, Startlink, Termin.
  const coursePersonaOf = s => {
    const persona = (s.settings.testRun?.personas ?? []).find(p => p.id === COURSE_PERSONA);
    if (!persona) return null;
    const appt = (s.appointments ?? []).find(a => a.id === COURSE_PERSONA_APPOINTMENT && a.patientId === persona.patientId);
    return {id: persona.id, name: persona.name, startPath: persona.startPath, situation: persona.situation,
      appointment: appt ? {date: appt.date, start: appt.start, label: `${longDate(appt.date)}, ${shortTime(appt.start)}`, status: appt.status} : null};
  };
  // Laufzeitangaben des Testmodus: Adresse, Kennung des Testlaufs (ändert sich bei Reset und Neustart), Kursangaben.
  const runtimeTestRun = testRun => {
    const port = server.address()?.port ?? PORT;
    return {...testRun, baseUrl: `http://${HOST}:${port}`, lan: false, lanWarning: null, runKey: `${bootId}-${testRun.run ?? 1}`,
      course: {active: true, persona: coursePersonaOf(store.get()), resetPath: '/api/patient/demo-reset'}};
  };
  // Nur die Patientenseite (Routenliste des LAN-Modus im Prototyp): alles andere gibt es in der Kursversion nicht.
  let assetCache = null;
  const patientAssets = async () => { if (!assetCache || Date.now() - assetCache.at > 30_000) assetCache = {at: Date.now(), urls: await patientAssetUrls()}; return assetCache.urls; };
  const courseAllows = async (req, path) => {
    if (path === '/') return true;
    if (path.startsWith('/api/patient/') || /^\/patient\/start\/[A-Za-z0-9-]{1,12}$/.test(path)) return true;
    const page = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path;
    if (page === '/patient/testleitung') return false;
    if (page === '/patient' || page.startsWith('/patient/')) return true;
    return req.method === 'GET' && (await patientAssets()).has(path);
  };
  const patientViewOf = session => { const v = store.patientView(session); if (v.settings?.testRun) v.settings.testRun = runtimeTestRun(v.settings.testRun); return v; };
  const withRuntime = v => { if (v?.settings?.testRun) v.settings.testRun = runtimeTestRun(v.settings.testRun); return v; };
  // Sitzungen der Patientenseite: Token-Hash → {ownerId, activeId, kind, createdAt, lastSeenAt}, nur im Speicher (Neustart meldet alle ab).
  // ownerId = angemeldete Person, activeId = aktive Person (switchPerson), kind = persona | demo | guest | account;
  // Ablauf nach Leerlauf (Vorgabe 30 Minuten; GZJ_SESSION_IDLE_MIN bzw. createApp({sessionIdleMinutes})).
  const envIdle = Number(process.env.GZJ_SESSION_IDLE_MIN);
  const idleMinutes = Number.isFinite(sessionIdleMinutes) && sessionIdleMinutes > 0 ? sessionIdleMinutes : Number.isInteger(envIdle) && envIdle >= 1 && envIdle <= 1440 ? envIdle : SESSION_IDLE_DEFAULT_MIN;
  const idleMs = idleMinutes * 60_000;
  const patientSessions = new Map();
  const tokenKey = token => createHash('sha256').update(token).digest('hex');
  const rawPatients = () => store.get().patients;
  // Ergebnis {patientId, ownerId, kind, expired, expiresInMinutes}; berührt die Sitzung (Leerlauf zählt ab der letzten Anfrage).
  const patientSessionOf = req => {
    const none = {patientId: null, ownerId: null, kind: null, expired: false};
    const token = cookieValue(req, PATIENT_COOKIE);
    const entry = token ? patientSessions.get(tokenKey(token)) : null;
    // Ein Cookie, das der Server nicht (mehr) kennt – Zurücksetzen, Neustart –, ist eine beendete Sitzung.
    if (!entry) return token ? {...none, expired: true, stale: true} : none;
    const now = Date.now();
    if (entry.expired || now - entry.lastSeenAt > idleMs) { entry.expired = true; return {...none, expired: true, expiredKind: entry.kind ?? null}; }
    const patients = rawPatients();
    const owner = patients.find(p => p.id === entry.ownerId);
    if (!owner) { patientSessions.delete(tokenKey(token)); return none; }
    entry.lastSeenAt = now;
    const allowed = [owner.id, ...(owner.dependents ?? []).map(d => d.patientId)];
    if (!allowed.includes(entry.activeId) || !patients.some(p => p.id === entry.activeId)) entry.activeId = owner.id;
    return {patientId: entry.activeId, ownerId: owner.id, kind: entry.kind, expired: false, expiresInMinutes: Math.ceil(idleMs / 60_000)};
  };
  const endSession = req => { const token = cookieValue(req, PATIENT_COOKIE); if (token) patientSessions.delete(tokenKey(token)); };
  // Neue Sitzung; eine offene Sitzung dieses Browsers wird vorher beendet. Ergebnis: Set-Cookie-Wert.
  const startSession = (req, patientId, kind) => {
    endSession(req);
    const token = randomBytes(32).toString('base64url');
    if (patientSessions.size >= MAX_PATIENT_SESSIONS) patientSessions.delete(patientSessions.keys().next().value);
    patientSessions.set(tokenKey(token), {ownerId: patientId, activeId: patientId, kind, createdAt: new Date().toISOString(), lastSeenAt: Date.now()});
    return `${PATIENT_COOKIE}${token}; HttpOnly; SameSite=Strict; Path=/api/patient`;
  };
  const expireCookie = `${PATIENT_COOKIE}; HttpOnly; SameSite=Strict; Path=/api/patient; Max-Age=0`;
  const sessionKindOf = patientId => ((store.get().settings.testRun?.personas ?? []).some(x => x.patientId === patientId) ? 'persona' : 'demo');
  const personaOf = value => (typeof value === 'string' && value.length <= 12 ? (store.get().settings.testRun?.personas ?? []).find(x => x.id === value.trim().toUpperCase()) ?? null : null);
  // Vorgangsschlüssel nur aus der Kopfzeile X-Intake-Token (kommagetrennt, höchstens 10), nie aus der URL.
  const intakeTokensOf = req => String(req.headers['x-intake-token'] ?? '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 10);
  const sessionOf = req => ({...patientSessionOf(req), tokens: intakeTokensOf(req)});
  const freshSession = (patientId, kind, req) => ({patientId, ownerId: patientId, kind, expired: false, expiresInMinutes: Math.ceil(idleMs / 60_000), tokens: intakeTokensOf(req)});

  // Demo zurücksetzen (Kursversion): das bestehende resetTestRun des Prototyps, danach alle Patientensitzungen beenden und Rückstände im
  // Datenordner löschen. Hat seit dem Start ein neuer Tag begonnen, wird der Stand zusätzlich für den heutigen Testtag neu aufgebaut,
  // damit alle Termine wieder in der Zukunft liegen. Ergebnis: Zahlen ohne Inhalte.
  async function demoReset() {
    const practiceUser = store.get().users.find(u => u.role === 'mfa') ?? store.get().users[0];
    const next = await store.mutate(practiceUser.id, {type: 'resetTestRun', payload: {confirm: true}, expectedVersion: store.get().version});
    const event = next.events.find(e => e.type === 'resetTestRun') ?? next.events[0] ?? {};
    const sessionsEnded = patientSessions.size;
    patientSessions.clear();
    const reseeded = await store.reseedIfDayChanged();
    const cleared = await store.clearTestResidue();
    const testRun = runtimeTestRun(store.get().settings.testRun);
    return {ok: true, run: testRun.run, runKey: testRun.runKey, demoDate: store.get().settings.demoDate, reseeded, sessionsEnded,
      removed: event.removed ? {...event.removed, ...cleared.removed} : null};
  }

  async function handle(req, res) {
    res.setHeader('Content-Security-Policy', CSP);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');

    // Schutz gegen DNS-Rebinding und fremde Ursprünge: nur der eigene Loopback-Host zählt.
    const port = server.address()?.port;
    const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
    if (!hosts.has(req.headers.host)) return sendJson(res, 403, {error: 'Unzulässiger Host', code: 'HOST_FORBIDDEN'});
    const origin = req.headers.origin;
    if (origin !== undefined && !(origin.startsWith('http://') && hosts.has(origin.slice(7)))) return sendJson(res, 403, {error: 'Unzulässiger Ursprung', code: 'ORIGIN_FORBIDDEN'});
    const fetchSite = req.headers['sec-fetch-site'];
    if (fetchSite === 'cross-site' || (req.method !== 'GET' && fetchSite === 'same-site')) return sendJson(res, 403, {error: 'Seitenübergreifende Anfrage abgelehnt', code: 'ORIGIN_FORBIDDEN'});

    try {
      const path = new URL(req.url, 'http://127.0.0.1').pathname;
      const state = store.get();
      const notFound = (message = null) => {
        if (String(req.headers.accept ?? '').includes('text/html')) { res.writeHead(404, {'Content-Type': 'text/html; charset=utf-8'}); return res.end(notFoundHtml(state.settings.testRun)); }
        return sendJson(res, 404, {error: message ?? 'Nicht gefunden', code: message ? 'NOT_IN_COURSE' : 'NOT_FOUND'});
      };
      // Nur die Patientenseite. Praxisseite, /api/state, /api/actions, /api/session, Wandbildschirm und Testleitung gibt es hier nicht.
      if (!(await courseAllows(req, path))) return notFound(NOT_IN_COURSE);
      if (path === '/') { res.writeHead(303, {Location: '/patient'}); return res.end(); }
      if (path.startsWith('/api/patient/')) return await handlePatient(req, res, path);
      if (req.method !== 'GET') return sendJson(res, 405, {error: 'Methode nicht erlaubt', code: 'METHOD_NOT_ALLOWED'});

      // Startlinks, nur im Testmodus. Eine offene Sitzung wird beendet; /patient/start/gast beendet nur. Weiterleitung auf die
      // Patientenseite (to=vorbereitung → Terminvorbereitung) mit ?neu=1: die Oberfläche leert vor dem ersten Rendern den Fensterspeicher.
      const start = path.match(/^\/patient\/start\/([A-Za-z0-9-]{1,12})$/);
      if (start && testRunActive(state)) {
        const target = `${new URL(req.url, 'http://127.0.0.1').searchParams.get('to') === 'vorbereitung' ? '/patient/vorbereitung' : '/patient'}?neu=1`;
        if (['gast', 'f', 'test-f'].includes(start[1].toLowerCase())) { endSession(req); res.writeHead(303, {Location: target, 'Set-Cookie': expireCookie}); return res.end(); }
        const persona = personaOf(start[1]);
        if (persona && state.patients.some(p => p.id === persona.patientId)) { res.writeHead(303, {Location: target, 'Set-Cookie': startSession(req, persona.patientId, 'persona')}); return res.end(); }
        // Unbekanntes Kürzel: zur Anmeldung statt auf die Fehlerseite; eine offene Sitzung endet auch hier.
        endSession(req);
        res.writeHead(303, {Location: '/patient?neu=1#/anmelden', 'Set-Cookie': expireCookie});
        return res.end();
      }
      const page = PATIENT_PAGES[path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path];
      let asset;
      if (page) asset = `public-patient/${page}`;
      else if (/^\/patient\/[a-zA-Z0-9_-]+\.(?:mjs|css|svg|png|woff2)$/.test(path)) asset = `public-patient/${path.slice(9)}`;
      else if ((await patientAssets()).has(path)) asset = fileOfUrl(path);
      else return notFound();
      let content;
      try { content = await readFile(resolve(root, asset)); } catch (error) { if (error?.code === 'ENOENT') return notFound(); throw error; }
      // Die Seiten der Patientenseite kennen den Testmodus schon im ersten Byte (Band ohne Sprung beim Laden).
      if (page && testRunActive(state)) content = Buffer.from(content.toString('utf8').replace(/<html\b(?![^>]*data-test-mode)/, '<html data-test-mode="1"'));
      res.writeHead(200, {'Content-Type': MIME[extname(asset)] || 'application/octet-stream'});
      res.end(content);
    } catch (error) {
      if (res.headersSent) return res.destroy();
      if (error?.code === 'ENOENT') return sendJson(res, 404, {error: 'Nicht gefunden', code: 'NOT_FOUND'});
      if (error instanceof DomainError) {
        if (res.destroyed || res.socket?.destroyed) return undefined;
        return sendJson(res, error.status, {error: error.message, code: error.code, ...(error.details ? {details: error.details} : {})});
      }
      console.error('Lokaler Serverfehler:', error?.message);
      return sendJson(res, 500, {error: 'Lokale Verarbeitung fehlgeschlagen', code: 'INTERNAL_ERROR'});
    }
  }

  // ---------------------------------------------------------------- /api/patient/* (Patientenseite, Demo)
  // Gleiche Host-/Origin-/Sec-Fetch-Prüfungen wie oben (bereits in handle erfolgt). Keine Nutzdaten in URLs oder Logs.
  async function handlePatient(req, res, path) {
    if (req.method === 'GET' && path === '/api/patient/state') {
      const session = sessionOf(req);
      // Unbekanntes Cookie: abgelaufen melden und das Cookie löschen (RT1-5).
      return sendJson(res, 200, patientViewOf(session), session.stale ? {'Set-Cookie': `${PATIENT_COOKIE}; HttpOnly; SameSite=Strict; Path=/api/patient; Max-Age=0`} : {});
    }
    // Prüfschleife 1 (RT1-5): Kennung des Testlaufs ohne Nutzdaten – offene Fenster erkennen daran einen neuen Testlauf.
    if (req.method === 'GET' && path === '/api/patient/run') {
      const testRun = store.get().settings.testRun;
      const run = testRun ? runtimeTestRun(testRun) : null;
      return sendJson(res, 200, {testMode: testRun?.active === true, run: testRun?.run ?? null, runKey: run?.runKey ?? null, lastResetAt: testRun?.lastResetAt ?? null});
    }
    const download = path.match(/^\/api\/patient\/upload\/(upload-[0-9a-f-]{36})$/);
    if (req.method === 'GET' && download) {
      // Kursversion: nur Eigentümer (Sitzung oder Vorgangsschlüssel); eine Praxisrolle gibt es hier nicht.
      const result = await store.readPatientUpload(download[1], sessionOf(req), {practice: false});
      const lost = patientSessionOf(req).expired;
      if (result.status === 401 || (result.status === 403 && lost)) throw new DomainError(lost ? 'Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an.' : 'Sitzung oder Vorgangsschlüssel erforderlich.', 401, lost ? 'SESSION_EXPIRED' : 'PATIENT_SESSION',
        {session: lost ? 'expired' : 'missing', relogin: SESSION_RELOGIN[patientSessionOf(req).expiredKind] ?? null, inputKept: true});
      if (result.status === 403) throw new DomainError('Kein Zugriff auf diese Unterlage.', 403, 'NOT_OWNER');
      if (result.status !== 200) throw new DomainError('Nicht gefunden', 404, 'NOT_FOUND');
      res.writeHead(200, {'Content-Type': result.upload.type, 'Content-Disposition': `attachment; filename="unterlage-${result.upload.id.slice(7, 15)}.${UPLOAD_EXT[result.upload.type] ?? 'bin'}"`, 'Content-Security-Policy': "default-src 'none'; sandbox"});
      return res.end(result.buffer);
    }
    // Kursversion: „Demo zurücksetzen“ von der Patientenseite. Nur im Testmodus und nur über 127.0.0.1 (Verbindung und Host-Kopf);
    // Rückfrage in der Oberfläche, im Rumpf {confirm:true}. Beendet alle Patientensitzungen und löscht das Cookie dieses Browsers.
    if (path === '/api/patient/demo-reset') {
      if (req.method !== 'POST') return sendJson(res, 405, {error: 'Methode nicht erlaubt', code: 'METHOD_NOT_ALLOWED'});
      if (!LOOPBACK.has(req.socket?.remoteAddress) || !LOOPBACK.has(req.socket?.localAddress)) throw new DomainError('Zurücksetzen geht nur am eigenen Rechner (127.0.0.1).', 403, 'LOCAL_ONLY');
      if (!testRunActive(store.get())) throw new DomainError('Zurücksetzen geht nur im Testmodus.', 409, 'INVALID_ACTION');
      const body = await readJson(req, MAX_BODY_BYTES);
      if (Object.keys(body).join(',') !== 'confirm' || body.confirm !== true) throw new DomainError('Bitte das Zurücksetzen bestätigen ({confirm: true}).', 400, 'INVALID_PAYLOAD');
      return sendJson(res, 200, await demoReset(), {'Set-Cookie': expireCookie});
    }
    if (!['/api/patient/session', '/api/patient/logout', '/api/patient/actions', '/api/patient/upload'].includes(path)) return sendJson(res, 404, {error: 'Nicht gefunden', code: 'NOT_FOUND'});
    if (req.method !== 'POST') return sendJson(res, 405, {error: 'Methode nicht erlaubt', code: 'METHOD_NOT_ALLOWED'});
    if (path === '/api/patient/session') {
      const body = await readJson(req, MAX_BODY_BYTES);
      const keys = Object.keys(body).sort().join(',');
      const state = store.get();
      const ok = (patientId, kind) => sendJson(res, 200, patientViewOf(freshSession(patientId, kind, req)), {'Set-Cookie': startSession(req, patientId, kind)});
      // Runde 12: genau eine von vier Formen (docs/API.md „Sitzungen“).
      if (keys === 'patientId') {
        // Bisherige Demo-Anmeldung: nur Personen aus dem Seed, nie Platzhalter-, Portal- oder Testfälle.
        const patient = typeof body.patientId === 'string' ? state.patients.find(p => p.id === body.patientId) : null;
        if (!patient || patient.source === 'portal' || patient.placeholder || patient.test) throw new DomainError('Unbekannter Demo-Patient', 400, 'INVALID_PAYLOAD');
        return ok(patient.id, sessionKindOf(patient.id));
      }
      if (keys === 'testAccount') {
        if (!testRunActive(state)) throw new DomainError('Testkonten gibt es nur im Testmodus.', 409, 'INVALID_ACTION');
        const persona = personaOf(body.testAccount);
        if (!persona || !state.patients.some(p => p.id === persona.patientId)) throw new DomainError('Dieses Kürzel kennen wir nicht. Bitte prüfen Sie die Karte.', 400, 'INVALID_PAYLOAD');
        return ok(persona.patientId, 'persona');
      }
      if (keys === 'birthDate,code' || keys === 'code,email') {
        if (Object.values(body).some(v => typeof v !== 'string' || v.length > 120)) throw new DomainError('Ungültige Angaben', 400, 'INVALID_PAYLOAD');
        const result = await store.patientLogin(body);
        if (!result.ok) throw new DomainError(result.message, result.status, result.code);
        return ok(result.patientId, result.kind);
      }
      throw new DomainError('Anmeldung mit {testAccount}, {patientId}, {code, birthDate} oder {email, code}.', 400, 'INVALID_PAYLOAD');
    }
    if (path === '/api/patient/logout') {
      if (!isJson(req)) throw new DomainError('JSON erforderlich', 415, 'CONTENT_TYPE');
      await readBody(req, MAX_BODY_BYTES);
      endSession(req);
      return sendJson(res, 200, patientViewOf({tokens: []}), {'Set-Cookie': `${PATIENT_COOKIE}; HttpOnly; SameSite=Strict; Path=/api/patient; Max-Age=0`});
    }
    if (path === '/api/patient/actions') {
      const body = await readJson(req, MAX_BODY_BYTES);
      // Nur die drei Vertragsfelder; addUpload ist hier nicht zulässig (nur über /api/patient/upload).
      if (body.type === 'addUpload') throw new DomainError('Unterlagen nur über den Upload-Endpunkt', 400, 'INVALID_ACTION');
      const session = sessionOf(req);
      // Runde 12 (Z4): switchPerson ändert nur die Sitzung (aktive Person), nie den Stand.
      if (body.type === 'switchPerson') {
        const payload = body.payload;
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).some(k => k !== 'patientId') || typeof payload.patientId !== 'string') throw new DomainError('switchPerson akzeptiert nur patientId.', 400, 'INVALID_PAYLOAD');
        if (!session.patientId) throw new DomainError(session.expired ? 'Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an.' : 'Für diese Aktion ist eine Anmeldung nötig.', 401, session.expired ? 'SESSION_EXPIRED' : 'PATIENT_SESSION',
          {session: session.expired ? 'expired' : 'missing', relogin: SESSION_RELOGIN[session.expiredKind] ?? null, inputKept: true});
        const owner = store.get().patients.find(p => p.id === session.ownerId);
        if (![owner.id, ...(owner.dependents ?? []).map(d => d.patientId)].includes(payload.patientId) || !store.get().patients.some(p => p.id === payload.patientId)) throw new DomainError('Kein Zugriff auf diese Person.', 403, 'NOT_OWNER');
        patientSessions.get(tokenKey(cookieValue(req, PATIENT_COOKIE))).activeId = payload.patientId;
        return sendJson(res, 200, {...patientViewOf({...session, patientId: payload.patientId}), extra: {activePersonId: payload.patientId}});
      }
      const result = await store.mutatePatient(session, {type: body.type, payload: body.payload, expectedVersion: body.expectedVersion});
      // Runde 12 (Z1): Gastbuchung ohne Sitzung → Gast-Sitzung am Platzhalterfall (Wiederzugang später über Buchungscode + Geburtsdatum).
      if (body.type === 'bookFromIntake' && result.extra?.session === 'guest' && !session.patientId && result.extra.patientId && !result.extra.repeated) {
        const cookie = startSession(req, result.extra.patientId, 'guest');
        return sendJson(res, 200, {...patientViewOf(freshSession(result.extra.patientId, 'guest', req)), extra: result.extra}, {'Set-Cookie': cookie});
      }
      return sendJson(res, 200, {...withRuntime(result.state), extra: result.extra});
    }
    if (path === '/api/patient/upload') {
      let body;
      try { body = await readJson(req, MAX_UPLOAD_BODY_BYTES); } catch (error) {
        if (error?.code === 'BODY_TOO_LARGE') throw new DomainError('Die Datei ist größer als 2 MB.', 413, 'UPLOAD_TOO_LARGE');
        throw error;
      }
      if (Object.keys(body).some(key => !['intakeId', 'intakeToken', 'file'].includes(key))) throw new DomainError('Upload akzeptiert nur intakeId, intakeToken und file.', 400, 'INVALID_PAYLOAD');
      const file = body.file;
      if (!file || typeof file !== 'object' || Array.isArray(file) || Object.keys(file).some(key => !['name', 'type', 'size', 'dataBase64'].includes(key)) || typeof file.dataBase64 !== 'string') throw new DomainError('file muss {name, type, size, dataBase64} sein', 400, 'INVALID_PAYLOAD');
      const magic = UPLOAD_TYPES[file.type];
      if (!magic) throw new DomainError('Bitte senden Sie ein PDF oder ein Foto (JPG, PNG).', 415, 'UPLOAD_TYPE');
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(file.dataBase64)) throw new DomainError('dataBase64 ist kein gültiges Base64', 400, 'INVALID_PAYLOAD');
      const buffer = Buffer.from(file.dataBase64, 'base64');
      if (buffer.length > MAX_UPLOAD_BYTES) throw new DomainError('Die Datei ist größer als 2 MB.', 413, 'UPLOAD_TOO_LARGE');
      if (!buffer.length || (file.size !== undefined && file.size !== buffer.length)) throw new DomainError('Dateigröße passt nicht zum Inhalt', 400, 'INVALID_PAYLOAD');
      // Inhalt muss zum angegebenen Typ passen (Dateisignatur); er wird nie ausgewertet oder als Anweisung gelesen.
      if (!magic.every((byte, index) => buffer[index] === byte)) throw new DomainError('Der Inhalt passt nicht zur Dateiart.', 415, 'UPLOAD_TYPE');
      const sha256 = createHash('sha256').update(buffer).digest('hex');
      const result = await store.addPatientUpload(sessionOf(req), {intakeId: body.intakeId, ...(body.intakeToken !== undefined ? {intakeToken: body.intakeToken} : {}), file: {name: displayName(file.name), type: file.type, size: buffer.length, sha256}},
        {name: displayName(file.name), type: file.type, size: buffer.length, sha256, buffer});
      return sendJson(res, 200, {...withRuntime(result.state), extra: result.extra});
    }
    return sendJson(res, 404, {error: 'Nicht gefunden', code: 'NOT_FOUND'});
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch(error => {
      console.error('Lokaler Serverfehler:', error?.message);
      if (res.headersSent) res.destroy();
      else sendJson(res, 500, {error: 'Lokale Verarbeitung fehlgeschlagen', code: 'INTERNAL_ERROR'});
    });
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  return {server, store, demoReset};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // GZJ_STATE: eigener Zustandspfad (z. B. getrennte Prüfinstanz). Standard: .runtime/state.json im Projektordner.
  const {server, store} = await createApp({...(process.env.GZJ_STATE ? {storePath: resolve(process.env.GZJ_STATE)} : {})});
  server.on('error', error => {
    console.error(error.code === 'EADDRINUSE' ? `Port ${PORT} ist bereits belegt. Anderen Port wählen, z. B. PORT=4351 npm start.` : error.message);
    process.exitCode = 1;
  });
  server.listen(PORT, HOST, () => {
    const base = `http://${HOST}:${PORT}`;
    console.log(`Terminvorbereitung (Kursversion, nur Patientenseite): ${base}\n· Nur erfundene Daten · Testmodus (Testtag ${store.get().settings.demoDate}) · kein Modellaufruf, keine externen Dienste\n· Testperson Ilka Brandt mit einem Klick: ${base}/patient/start/${COURSE_PERSONA}\n· Beenden mit Strg+C`);
  });
}
