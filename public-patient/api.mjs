// Netzschicht der Patientenseite (Vertrag: docs/API.md „Patientenportal, Seed v10“ und „Ergänzung Runde 12“). Erfolg wird nur
// aus einer gültigen Serverantwort abgeleitet; kein lokaler Ersatzzustand, keine stillen Wiederholungen. Der Schlüssel eines
// Vorgangs liegt nur in sessionStorage und geht als Header X-Intake-Token und im Rumpf (intakeToken), nie in die URL.
// Sitzungen (Gast, Konto, Testkonto) hält der Server als HttpOnly-Cookie; die Seite kennt weder Code noch Cookie. In der statischen Demo
// (ohne Server) beantwortet static-demo/backend.mjs die Anfragen im Browser (useLocalBackend).
import {draftStore} from './model.mjs';

const TIMEOUT_MS = 15000;
let storage = null;
try { storage = window.sessionStorage; } catch { storage = null; }
export const store = draftStore(storage);

// Kleine Merker dieses Fensters (keine Nutzdaten): bestätigter Testhinweis, zuletzt gebuchter Termin, Buchungscode zur Anzeige.
const safe = fn => { try { return fn(); } catch { return null; } };
export const memo = {
  get: key => safe(() => storage?.getItem(`gzj-pt-${key}`)) ?? null,
  set: (key, value) => { safe(() => (value === null || value === undefined ? storage?.removeItem(`gzj-pt-${key}`) : storage?.setItem(`gzj-pt-${key}`, String(value)))); },
  json: key => safe(() => JSON.parse(storage?.getItem(`gzj-pt-${key}`) ?? 'null')),
  setJson: (key, value) => { safe(() => storage?.setItem(`gzj-pt-${key}`, JSON.stringify(value))); }
};

export class ApiError extends Error {
  constructor(message, {status = 0, code = 'UNKNOWN', details = null} = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// Beobachter für Verbindungszustand und abgelaufene Sitzung (app.mjs zeigt daraus Hinweise; hier keine Oberfläche).
export const net = {online: true, onChange: null, onExpired: null};
const setOnline = value => { if (net.online !== value) { net.online = value; net.onChange?.(value); } };

// Statische Demo (GitHub Pages, static-demo/boot.mjs): Dort gibt es keinen Server. Ein Adapter im Browser beantwortet dieselben Pfade
// mit denselben Funktionen aus src/ – Anfrage und Antwort gehen als JSON-Text hin und her wie über die Leitung, es gibt kein fetch.
let localBackend = null;
export function useLocalBackend(handle) { localBackend = typeof handle === 'function' ? handle : null; }

async function send(method, path, headers, body, timeout) {
  if (localBackend) {
    const result = await localBackend({method, path, headers, body});
    return {status: result.status, raw: result.body ?? ''};
  }
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeout);
  try {
    const response = await fetch(path, {method, headers, body, credentials: 'same-origin', cache: 'no-store', signal: controller.signal});
    return {status: response.status, raw: await response.text()};
  } catch {
    if (!timedOut) setOnline(false);
    throw new ApiError('Netzwerkfehler', {code: timedOut ? 'TIMEOUT' : 'NETWORK'});
  } finally {
    clearTimeout(timer);
  }
}

async function request(method, path, body, {timeout = TIMEOUT_MS} = {}) {
  const headers = {Accept: 'application/json'};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = store.token();
  if (token) headers['X-Intake-Token'] = token;
  const {status, raw} = await send(method, path, headers, body === undefined ? undefined : JSON.stringify(body), timeout);
  setOnline(true);
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = undefined; }
  if (status < 200 || status > 299) {
    const code = typeof data?.code === 'string' ? data.code : `HTTP_${status}`;
    if (code === 'SESSION_EXPIRED') net.onExpired?.();
    throw new ApiError(typeof data?.error === 'string' ? data.error : `HTTP ${status}`, {status, code, details: data?.details ?? data ?? null});
  }
  if (data === undefined || data === null || typeof data !== 'object') throw new ApiError('Unerwartete Antwort', {status, code: 'BAD_RESPONSE'});
  return data;
}

// Antwort einer Aktion: {state, extra}. Der Server darf den Zustand direkt oder unter state liefern.
function unwrap(data) {
  const extra = data?.extra ?? {};
  const state = data?.state && typeof data.state === 'object' ? data.state : (data && ('patient' in data || 'intakes' in data || 'settings' in data) ? data : null);
  return {state, extra, raw: data};
}

export const api = {
  // Öffentliche Angaben; mit Sitzung zusätzlich eigene Daten; mit Vorgangsschlüssel die eigenen Vorgänge.
  async state() {
    const result = unwrap(await request('GET', '/api/patient/state'));
    return {...result, session: Boolean(result.state?.patient)};
  },
  // Sitzung: genau eine Form – {patientId} (Testkonto), {code, birthDate} (Buchungscode), {email, code} (Konto).
  async session(body) { return unwrap(await request('POST', '/api/patient/session', body)); },
  async login(patientId) { return api.session({patientId}); },
  async logout() { try { await request('POST', '/api/patient/logout', {}); } finally { store.clear(); } },
  // Patientenaktion. intakeToken wird – falls bekannt – zusätzlich im Rumpf mitgegeben.
  async action(type, payload = {}) {
    const token = store.token();
    const body = {type, payload: payload.intakeId && token && !payload.intakeToken ? {...payload, intakeToken: token} : payload};
    const result = unwrap(await request('POST', '/api/patient/actions', body));
    if (result.extra?.intakeToken) store.setToken(result.extra.intakeToken);
    return result;
  },
  async upload({intakeId, file}) {
    const dataBase64 = await toBase64(file);
    const token = store.token();
    return unwrap(await request('POST', '/api/patient/upload', {intakeId, ...(token ? {intakeToken: token} : {}), file: {name: file.name, type: file.type, size: file.size, dataBase64}}, {timeout: 30000}));
  },
  // Kursversion: „Demo zurücksetzen“ (resetTestRun auf dem Server, nur lokal und im Testmodus). Danach ist keine Sitzung mehr offen.
  async demoReset() { try { return await request('POST', '/api/patient/demo-reset', {confirm: true}); } finally { store.clear(); } },
  // Kennung des laufenden Testlaufs (ohne Sitzung, ohne Nutzdaten): {testMode, run, runKey}; null, wenn nicht erreichbar.
  async run() {
    try { return await request('GET', '/api/patient/run', undefined, {timeout: 4000}); }
    catch (error) {
      if (error.status !== 404) return null;
      try { const data = await request('GET', '/api/patient/state', undefined, {timeout: 4000}); return data?.settings?.testRun ?? data?.state?.settings?.testRun ?? null; } catch { return null; }
    }
  },
  async ping() { try { await request('GET', '/api/patient/state', undefined, {timeout: 4000}); return true; } catch { return false; } }
};

function toBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new ApiError('Datei nicht lesbar', {code: 'FILE_READ'}));
    reader.readAsDataURL(file);
  });
}
