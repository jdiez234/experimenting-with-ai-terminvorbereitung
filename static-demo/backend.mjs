// Statische Demo (GitHub Pages): die Patienten-API des Kursservers (server.mjs, /api/patient/*) läuft hier im Browser.
// Dieselben Funktionen aus src/ wie auf dem Server: Seed und Testtag (seed.mjs), Patientenaktionen (domain.mjs → portal-actions.mjs),
// Anmeldung mit Buchungscode oder E-Mail-Code (accounts.mjs), Projektion für die Patientenseite (portal-actions.mjs), Testlauf (test-run.mjs).
// Ersetzt wird nur, was Node braucht:
//   Datei .runtime/state.json  → Eintrag im Speicher des Browsers (localStorage, Schlüssel mit eigenem Präfix)
//   HttpOnly-Cookie + Sitzungstabelle → ein Sitzungseintrag in diesem Speicher (gilt wie ein Cookie für diesen Browser, 30 Minuten Leerlauf)
//   HTTP-Anfrage/-Antwort → handle({method, path, headers, body}) mit JSON-Text hinein und hinaus (wie über die Leitung)
//   Upload-Datei im Datenordner → nur geprüft (Art, Größe, Signatur, SHA-256) und verworfen; gespeichert werden die Angaben wie auf dem Server
// Nichts verlässt den Browser: kein fetch, kein Modellaufruf, keine externen Dienste. Jede Person hat ihren eigenen Stand im eigenen Browser.
import {createHash} from 'node:crypto';
import {createSeed, resolveSeedDay, SEED_REVISION, SEED_VERSION} from '../src/seed.mjs';
import * as AC from '../src/accounts.mjs';
import {applyPatientActionState, withDerived, DomainError} from '../src/domain.mjs';
import {accessOf, patientProjection, SESSION_RELOGIN} from '../src/portal-actions.mjs';
import {testRunActive} from '../src/test-run.mjs';
import {longDate, shortTime} from '../src/portal.mjs';

// Gleiche Werte wie server.mjs (test/static-demo.test.mjs prüft die Übereinstimmung).
export const COURSE_PERSONA = 'TEST-A';
export const COURSE_PERSONA_APPOINTMENT = 'appt-prep-1';
const MAX_BODY_CHARS = 100_000;
const MAX_UPLOAD_BODY_CHARS = 3 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const UPLOAD_TYPES = {'application/pdf': [0x25, 0x50, 0x44, 0x46], 'image/png': [0x89, 0x50, 0x4e, 0x47], 'image/jpeg': [0xff, 0xd8, 0xff]};
const SESSION_IDLE_DEFAULT_MIN = 30;

// Speicherschlüssel: eigenes Präfix, denn alle Projektseiten unter <name>.github.io teilen sich denselben Browserspeicher.
export const STORAGE_PREFIX = 'gzj-terminvorbereitung-demo:';
export const STORAGE_KEYS = Object.freeze({state: `${STORAGE_PREFIX}state`, meta: `${STORAGE_PREFIX}meta`, session: `${STORAGE_PREFIX}session`});
export const STATIC_PRIVACY_TEXT = 'Dies ist eine Testumgebung. Bitte geben Sie nur erfundene Daten ein, keine echten Gesundheitsdaten. Ihre Angaben bleiben in diesem Browser auf Ihrem Gerät. Sie werden nicht an Dritte, nicht an eine KI und nicht an eine Praxissoftware weitergegeben, und „Demo zurücksetzen“ löscht sie. Es wird nichts versendet: E-Mails und SMS sehen Sie nur als Vorschau auf dieser Seite.';

// Wie isCurrent in src/store.mjs: Ein gespeicherter Stand gilt nur für denselben Seed, denselben Testtag und den Testmodus.
const LISTS = ['users', 'patients', 'appointments', 'documents', 'requests', 'tasks', 'events', 'intakes', 'uploads'];
export const isCurrent = (saved, want) => saved?.settings?.seedVersion === SEED_VERSION && saved.settings.seedRevision === SEED_REVISION && saved.settings.demoDate === want.demoDate
  && saved.settings.testRun?.active === want.testMode && LISTS.every(key => Array.isArray(saved[key])) && Array.isArray(saved.resources?.rooms)
  && Array.isArray(saved.settings.workingWeekdays) && typeof saved.settings.calendarRange?.from === 'string' && typeof saved.settings.calendarRange?.to === 'string';

// Speicher im Arbeitsspeicher mit der Schnittstelle von localStorage: für Tests und als Rückfall, wenn der Browser nichts speichern lässt.
export class MemoryStorage {
  #map = new Map();
  get length() { return this.#map.size; }
  key(index) { return [...this.#map.keys()][index] ?? null; }
  getItem(key) { return this.#map.has(String(key)) ? this.#map.get(String(key)) : null; }
  setItem(key, value) { this.#map.set(String(key), String(value)); }
  removeItem(key) { this.#map.delete(String(key)); }
  clear() { this.#map.clear(); }
}

const json = (status, data) => ({status, body: JSON.stringify(data)});
const displayName = value => String(value ?? '').replace(/[\u0000-\u001f\u007f/\\]|\p{Cf}/gu, '').trim().slice(0, 120) || 'Unterlage';
const randomHex = bytes => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(bytes)), x => x.toString(16).padStart(2, '0')).join('');
const headerOf = (headers, name) => { const key = Object.keys(headers ?? {}).find(k => k.toLowerCase() === name); return key ? headers[key] : undefined; };

// storage: localStorage (Browser) oder MemoryStorage (Tests). testDay/clock nur für Tests (wie createApp). baseUrl: Adresse der Demo (Anzeige).
export function createBackend({storage, testDay, clock, sessionIdleMinutes, baseUrl = null, now = () => Date.now()} = {}) {
  if (!storage) throw new Error('createBackend braucht einen Speicher (localStorage oder MemoryStorage).');
  const wantNow = () => ({testMode: true, demoDate: resolveSeedDay(testDay, undefined, true), ...(clock ? {clock} : {})});
  const want = wantNow();
  const idleMs = (Number.isFinite(sessionIdleMinutes) && sessionIdleMinutes > 0 ? sessionIdleMinutes : SESSION_IDLE_DEFAULT_MIN) * 60_000;
  const withMode = st => { if (st?.settings?.testRun) st.settings.testRun.active = true; if (clock && st?.settings) st.settings.clockOverride = clock; return st; };

  const read = key => { try { return storage.getItem(key); } catch { return null; } };
  const remove = key => { try { storage.removeItem(key); } catch { /* nichts */ } };
  const write = (key, value) => {
    try { storage.setItem(key, value); } catch {
      throw new DomainError('Der Speicher dieses Browsers ist voll oder gesperrt. Bitte „Demo zurücksetzen“ wählen oder die Website-Daten dieser Seite löschen.', 507, 'STORAGE_FULL');
    }
  };
  const readJson = key => { const text = read(key); if (!text) return null; try { return JSON.parse(text); } catch { return null; } };

  // Kennung dieses Datenstands (wie bootId des Servers): neu beim ersten Seed, beim neuen Testtag und beim Zurücksetzen.
  const bootId = () => readJson(STORAGE_KEYS.meta)?.bootId ?? null;
  const newBoot = () => write(STORAGE_KEYS.meta, JSON.stringify({bootId: new Date(now()).toISOString().replace(/[-:.TZ]/g, '').slice(0, 14) + randomHex(3)}));

  // ---------------------------------------------------------------- Zustand
  // Jede Anfrage liest den gespeicherten Stand (andere Tabs desselben Browsers können ihn geändert haben); unveränderter Text wird nicht neu gelesen.
  let raw = null;
  let state = null;
  const persist = next => { const text = JSON.stringify(next); write(STORAGE_KEYS.state, text); state = next; raw = text; };
  function load() {
    const text = read(STORAGE_KEYS.state);
    if (state && text !== null && text === raw && bootId()) return state;
    let saved = null;
    try { saved = text ? JSON.parse(text) : null; } catch { saved = null; }
    if (saved && typeof saved === 'object' && Number.isInteger(saved.version) && Array.isArray(saved.users) && isCurrent(saved, want) && bootId()) {
      state = withMode(saved);
      raw = text;
      return state;
    }
    // Erster Besuch, neuer Testtag oder unlesbarer Stand: frisch aus dem Seed (wie der Server beim Start; im Testmodus keine Sicherung).
    const fresh = withMode(createSeed(want));
    if (saved && Number.isInteger(saved?.version)) {
      fresh.version = saved.version + 1;
      if (fresh.settings.testRun && saved.settings?.testRun) fresh.settings.testRun = {...fresh.settings.testRun, run: saved.settings.testRun.run ?? 1, lastResetAt: saved.settings.testRun.lastResetAt ?? null};
      fresh.events.unshift({id: `event-migrated-${fresh.version}`, at: new Date(now()).toISOString(), actorId: 'doctor', type: 'seed',
        message: 'Neuer Testtag – Stand neu aufgebaut. Eingaben des vorigen Testlaufs wurden gelöscht (keine Sicherung).'});
    }
    remove(STORAGE_KEYS.session);
    newBoot();
    persist(fresh);
    return state;
  }

  const coursePersonaOf = s => {
    const persona = (s.settings.testRun?.personas ?? []).find(p => p.id === COURSE_PERSONA);
    if (!persona) return null;
    const appt = (s.appointments ?? []).find(a => a.id === COURSE_PERSONA_APPOINTMENT && a.patientId === persona.patientId);
    return {id: persona.id, name: persona.name, startPath: persona.startPath, situation: persona.situation,
      appointment: appt ? {date: appt.date, start: appt.start, label: `${longDate(appt.date)}, ${shortTime(appt.start)}`, status: appt.status} : null};
  };
  // Laufzeitangaben wie runtimeTestRun im Server; dazu static:true und der Datenschutzhinweis für den Browser.
  const runtimeTestRun = testRun => ({...testRun, baseUrl, lan: false, lanWarning: null, runKey: `${bootId()}-${testRun.run ?? 1}`, static: true,
    privacy: {...(testRun.privacy ?? {}), text: STATIC_PRIVACY_TEXT},
    course: {active: true, persona: coursePersonaOf(load()), resetPath: '/api/patient/demo-reset'}});

  const patientView = (session = {}) => {
    const current = load();
    const derived = withDerived(structuredClone(current));
    const view = patientProjection({...derived, intakes: structuredClone(current.intakes ?? [])}, {...accessOf(session), ...(session.expiresInMinutes !== undefined ? {expiresInMinutes: session.expiresInMinutes} : {})});
    view.settings = {...view.settings, ai: {available: false}};
    return view;
  };
  const withRuntime = v => {
    if (v?.settings?.testRun) v.settings.testRun = runtimeTestRun(v.settings.testRun);
    if (v?.settings?.privacy) v.settings.privacy = {...v.settings.privacy, text: STATIC_PRIVACY_TEXT};
    return v;
  };
  const patientViewOf = session => withRuntime(patientView(session));

  // Wie store.mutatePatient: Aktion auf den Stand anwenden, speichern, Patientensicht mit allen bekannten Vorgangsschlüsseln.
  function mutatePatient(session, action, internal = {}) {
    const current = load();
    const {state: next, extra} = applyPatientActionState(current, session, action, internal);
    if (next !== current) persist(next);
    const tokens = [...(session.tokens ?? []), ...(typeof action?.payload?.intakeToken === 'string' ? [action.payload.intakeToken] : []), ...(extra.intakeToken ? [extra.intakeToken] : [])];
    return {state: patientView({...session, tokens}), extra};
  }
  // Wie store.patientLogin: gespeichert wird nur, wenn sich etwas ändert (Fehlversuche, Sperre, verbrauchter Code).
  function patientLogin(payload) {
    const current = load();
    const next = structuredClone(current);
    const at = new Date(now()).toISOString();
    const result = 'email' in payload ? AC.loginWithEmailCode(next, payload, at) : AC.loginWithManageCode(next, payload, at);
    if (result.changed) { next.version = current.version + 1; persist(next); }
    return result;
  }

  // ---------------------------------------------------------------- Sitzung (statt Cookie)
  const none = {patientId: null, ownerId: null, kind: null, expired: false};
  const endSession = () => remove(STORAGE_KEYS.session);
  const startSession = (patientId, kind) => {
    const t = now();
    write(STORAGE_KEYS.session, JSON.stringify({ownerId: patientId, activeId: patientId, kind, createdAt: new Date(t).toISOString(), lastSeenAt: t, boot: bootId()}));
  };
  // Wie patientSessionOf im Server; berührt die Sitzung (Leerlauf zählt ab der letzten Anfrage).
  function patientSessionOf() {
    load(); // zuerst den Stand: ein neuer Testtag beendet die Sitzung (neue Kennung)
    const entry = readJson(STORAGE_KEYS.session);
    if (!entry) return none;
    // Eine Sitzung aus einem früheren Datenstand (neuer Testtag, Zurücksetzen in einem anderen Tab) gilt als beendet.
    if (!entry.boot || entry.boot !== bootId()) return {...none, expired: true, stale: true};
    const t = now();
    if (entry.expired || t - entry.lastSeenAt > idleMs) {
      if (!entry.expired) write(STORAGE_KEYS.session, JSON.stringify({...entry, expired: true}));
      return {...none, expired: true, expiredKind: entry.kind ?? null};
    }
    const patients = load().patients;
    const owner = patients.find(p => p.id === entry.ownerId);
    if (!owner) { endSession(); return none; }
    const allowed = [owner.id, ...(owner.dependents ?? []).map(d => d.patientId)];
    const activeId = allowed.includes(entry.activeId) && patients.some(p => p.id === entry.activeId) ? entry.activeId : owner.id;
    write(STORAGE_KEYS.session, JSON.stringify({...entry, activeId, lastSeenAt: t}));
    return {patientId: activeId, ownerId: owner.id, kind: entry.kind, expired: false, expiresInMinutes: Math.ceil(idleMs / 60_000)};
  }
  const intakeTokensOf = headers => String(headerOf(headers, 'x-intake-token') ?? '').split(',').map(x => x.trim()).filter(Boolean).slice(0, 10);
  const sessionOf = headers => ({...patientSessionOf(), tokens: intakeTokensOf(headers)});
  const freshSession = (patientId, kind, headers) => ({patientId, ownerId: patientId, kind, expired: false, expiresInMinutes: Math.ceil(idleMs / 60_000), tokens: intakeTokensOf(headers)});
  const sessionKindOf = patientId => ((load().settings.testRun?.personas ?? []).some(x => x.patientId === patientId) ? 'persona' : 'demo');
  const personaOf = value => (typeof value === 'string' && value.length <= 12 ? (load().settings.testRun?.personas ?? []).find(x => x.id === value.trim().toUpperCase()) ?? null : null);

  // ---------------------------------------------------------------- Startlinks und Zurücksetzen
  // Startlink (/patient/start/<Kürzel> des Servers, hier ?start=<Kürzel>): offene Sitzung beenden, Testperson anmelden.
  // Ergebnis: 'persona' (angemeldet), 'guest' (nur abgemeldet) oder 'unknown' (abgemeldet, weiter zur Anmeldung).
  function startLink(id) {
    const value = String(id ?? '');
    load();
    if (!/^[A-Za-z0-9-]{1,12}$/.test(value)) { endSession(); return 'unknown'; }
    if (['gast', 'f', 'test-f'].includes(value.toLowerCase())) { endSession(); return 'guest'; }
    const persona = personaOf(value);
    if (persona && load().patients.some(p => p.id === persona.patientId)) { startSession(persona.patientId, 'persona'); return 'persona'; }
    endSession();
    return 'unknown';
  }
  // „Demo zurücksetzen“: alle Einträge dieser Demo im Browserspeicher löschen und frisch aus dem Seed für den heutigen Testtag aufbauen.
  // Gründlicher als resetTestRun auf dem Server (dort bleibt der Praxisstand): hier gibt es nur den Testlauf. Die Nummer des Testlaufs zählt weiter.
  function demoReset() {
    const previous = load();
    const hadSession = read(STORAGE_KEYS.session) !== null;
    const run = (previous.settings.testRun?.run ?? 1) + 1;
    const keys = [];
    try { for (let i = 0; i < storage.length; i++) { const key = storage.key(i); if (key?.startsWith(STORAGE_PREFIX)) keys.push(key); } } catch { /* ohne Speicher */ }
    for (const key of new Set([...keys, ...Object.values(STORAGE_KEYS)])) remove(key);
    const today = wantNow();
    const fresh = withMode(createSeed(today));
    fresh.version = previous.version + 1;
    fresh.settings.testRun = {...fresh.settings.testRun, run, lastResetAt: new Date(now()).toISOString()};
    want.demoDate = today.demoDate;
    newBoot();
    persist(fresh);
    const testRun = runtimeTestRun(fresh.settings.testRun);
    return {ok: true, run, runKey: testRun.runKey, demoDate: fresh.settings.demoDate, reseeded: today.demoDate !== previous.settings.demoDate, sessionsEnded: hadSession ? 1 : 0, removed: null};
  }

  // ---------------------------------------------------------------- Anfragen wie /api/patient/* des Servers
  const parseBody = (body, limit) => {
    if (typeof body !== 'string') throw new DomainError('JSON erforderlich', 415, 'CONTENT_TYPE');
    if (body.length > limit) throw new DomainError('Anfrage zu groß', 413, 'BODY_TOO_LARGE');
    let value;
    try { value = JSON.parse(body); } catch { throw new DomainError('Ungültiges JSON', 400, 'INVALID_JSON'); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new DomainError('Ungültige Eingabe');
    return value;
  };
  const expiredError = session => new DomainError(session.expired ? 'Ihre Sitzung ist abgelaufen. Bitte melden Sie sich erneut an.' : 'Für diese Aktion ist eine Anmeldung nötig.', 401, session.expired ? 'SESSION_EXPIRED' : 'PATIENT_SESSION',
    {session: session.expired ? 'expired' : 'missing', relogin: SESSION_RELOGIN[session.expiredKind] ?? null, inputKept: true});

  function route(method, path, headers, body) {
    load();
    if (method === 'GET' && path === '/api/patient/state') {
      const session = sessionOf(headers);
      if (session.stale) endSession();
      return json(200, patientViewOf(session));
    }
    if (method === 'GET' && path === '/api/patient/run') {
      const testRun = load().settings.testRun;
      const run = testRun ? runtimeTestRun(testRun) : null;
      return json(200, {testMode: testRun?.active === true, run: testRun?.run ?? null, runKey: run?.runKey ?? null, lastResetAt: testRun?.lastResetAt ?? null});
    }
    if (path === '/api/patient/demo-reset') {
      if (method !== 'POST') return json(405, {error: 'Methode nicht erlaubt', code: 'METHOD_NOT_ALLOWED'});
      if (!testRunActive(load())) throw new DomainError('Zurücksetzen geht nur im Testmodus.', 409, 'INVALID_ACTION');
      const data = parseBody(body, MAX_BODY_CHARS);
      if (Object.keys(data).join(',') !== 'confirm' || data.confirm !== true) throw new DomainError('Bitte das Zurücksetzen bestätigen ({confirm: true}).', 400, 'INVALID_PAYLOAD');
      return json(200, demoReset());
    }
    if (!['/api/patient/session', '/api/patient/logout', '/api/patient/actions', '/api/patient/upload'].includes(path)) return json(404, {error: 'Nicht gefunden', code: 'NOT_FOUND'});
    if (method !== 'POST') return json(405, {error: 'Methode nicht erlaubt', code: 'METHOD_NOT_ALLOWED'});

    if (path === '/api/patient/session') {
      const data = parseBody(body, MAX_BODY_CHARS);
      const keys = Object.keys(data).sort().join(',');
      const s = load();
      const ok = (patientId, kind) => { startSession(patientId, kind); return json(200, patientViewOf(freshSession(patientId, kind, headers))); };
      if (keys === 'patientId') {
        const patient = typeof data.patientId === 'string' ? s.patients.find(p => p.id === data.patientId) : null;
        if (!patient || patient.source === 'portal' || patient.placeholder || patient.test) throw new DomainError('Unbekannter Demo-Patient', 400, 'INVALID_PAYLOAD');
        return ok(patient.id, sessionKindOf(patient.id));
      }
      if (keys === 'testAccount') {
        if (!testRunActive(s)) throw new DomainError('Testkonten gibt es nur im Testmodus.', 409, 'INVALID_ACTION');
        const persona = personaOf(data.testAccount);
        if (!persona || !s.patients.some(p => p.id === persona.patientId)) throw new DomainError('Dieses Kürzel kennen wir nicht. Bitte prüfen Sie die Karte.', 400, 'INVALID_PAYLOAD');
        return ok(persona.patientId, 'persona');
      }
      if (keys === 'birthDate,code' || keys === 'code,email') {
        if (Object.values(data).some(v => typeof v !== 'string' || v.length > 120)) throw new DomainError('Ungültige Angaben', 400, 'INVALID_PAYLOAD');
        const result = patientLogin(data);
        if (!result.ok) throw new DomainError(result.message, result.status, result.code);
        return ok(result.patientId, result.kind);
      }
      throw new DomainError('Anmeldung mit {testAccount}, {patientId}, {code, birthDate} oder {email, code}.', 400, 'INVALID_PAYLOAD');
    }
    if (path === '/api/patient/logout') {
      parseBody(body, MAX_BODY_CHARS);
      endSession();
      return json(200, patientViewOf({tokens: []}));
    }
    if (path === '/api/patient/actions') {
      const data = parseBody(body, MAX_BODY_CHARS);
      if (data.type === 'addUpload') throw new DomainError('Unterlagen nur über den Upload-Endpunkt', 400, 'INVALID_ACTION');
      const session = sessionOf(headers);
      if (data.type === 'switchPerson') {
        const payload = data.payload;
        if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).some(k => k !== 'patientId') || typeof payload.patientId !== 'string') throw new DomainError('switchPerson akzeptiert nur patientId.', 400, 'INVALID_PAYLOAD');
        if (!session.patientId) throw expiredError(session);
        const patients = load().patients;
        const owner = patients.find(p => p.id === session.ownerId);
        if (![owner.id, ...(owner.dependents ?? []).map(d => d.patientId)].includes(payload.patientId) || !patients.some(p => p.id === payload.patientId)) throw new DomainError('Kein Zugriff auf diese Person.', 403, 'NOT_OWNER');
        const entry = readJson(STORAGE_KEYS.session);
        write(STORAGE_KEYS.session, JSON.stringify({...entry, activeId: payload.patientId}));
        return json(200, {...patientViewOf({...session, patientId: payload.patientId}), extra: {activePersonId: payload.patientId}});
      }
      const result = mutatePatient(session, {type: data.type, payload: data.payload, expectedVersion: data.expectedVersion});
      // Gastbuchung ohne Sitzung → Gast-Sitzung am Platzhalterfall (Wiederzugang später über Buchungscode + Geburtsdatum).
      if (data.type === 'bookFromIntake' && result.extra?.session === 'guest' && !session.patientId && result.extra.patientId && !result.extra.repeated) {
        startSession(result.extra.patientId, 'guest');
        return json(200, {...patientViewOf(freshSession(result.extra.patientId, 'guest', headers)), extra: result.extra});
      }
      return json(200, {...withRuntime(result.state), extra: result.extra});
    }
    // /api/patient/upload: gleiche Prüfungen wie der Server; die Datei selbst wird nicht gespeichert (nur Name, Art, Größe, SHA-256).
    let data;
    try { data = parseBody(body, MAX_UPLOAD_BODY_CHARS); } catch (error) {
      if (error?.code === 'BODY_TOO_LARGE') throw new DomainError('Die Datei ist größer als 2 MB.', 413, 'UPLOAD_TOO_LARGE');
      throw error;
    }
    if (Object.keys(data).some(key => !['intakeId', 'intakeToken', 'file'].includes(key))) throw new DomainError('Upload akzeptiert nur intakeId, intakeToken und file.', 400, 'INVALID_PAYLOAD');
    const file = data.file;
    if (!file || typeof file !== 'object' || Array.isArray(file) || Object.keys(file).some(key => !['name', 'type', 'size', 'dataBase64'].includes(key)) || typeof file.dataBase64 !== 'string') throw new DomainError('file muss {name, type, size, dataBase64} sein', 400, 'INVALID_PAYLOAD');
    const magic = UPLOAD_TYPES[file.type];
    if (!magic) throw new DomainError('Bitte senden Sie ein PDF oder ein Foto (JPG, PNG).', 415, 'UPLOAD_TYPE');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(file.dataBase64) || file.dataBase64.length % 4 === 1) throw new DomainError('dataBase64 ist kein gültiges Base64', 400, 'INVALID_PAYLOAD');
    let binary;
    try { binary = atob(file.dataBase64); } catch { throw new DomainError('dataBase64 ist kein gültiges Base64', 400, 'INVALID_PAYLOAD'); }
    if (binary.length > MAX_UPLOAD_BYTES) throw new DomainError('Die Datei ist größer als 2 MB.', 413, 'UPLOAD_TOO_LARGE');
    if (!binary.length || (file.size !== undefined && file.size !== binary.length)) throw new DomainError('Dateigröße passt nicht zum Inhalt', 400, 'INVALID_PAYLOAD');
    const bytes = Uint8Array.from(binary, ch => ch.charCodeAt(0));
    if (!magic.every((byte, index) => bytes[index] === byte)) throw new DomainError('Der Inhalt passt nicht zur Dateiart.', 415, 'UPLOAD_TYPE');
    const meta = {name: displayName(file.name), type: file.type, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex')};
    const result = mutatePatient(sessionOf(headers), {type: 'addUpload', payload: {intakeId: data.intakeId, ...(data.intakeToken !== undefined ? {intakeToken: data.intakeToken} : {}), file: meta}}, {upload: meta});
    return json(200, {...withRuntime(result.state), extra: result.extra});
  }

  // Eine Anfrage wie über HTTP: {method, path, headers, body: JSON-Text} → {status, body: JSON-Text}. Fehler wie im Server.
  async function handle({method = 'GET', path = '/', headers = {}, body} = {}) {
    const pathname = new URL(path, 'http://static-demo.invalid').pathname;
    try {
      return route(String(method).toUpperCase(), pathname, headers, body);
    } catch (error) {
      if (error instanceof DomainError) return json(error.status, {error: error.message, code: error.code, ...(error.details ? {details: error.details} : {})});
      console.error('Lokaler Fehler der Demo:', error?.message);
      return json(500, {error: 'Lokale Verarbeitung fehlgeschlagen', code: 'INTERNAL_ERROR'});
    }
  }

  return {handle, startLink, demoReset, load, get state() { return load(); }};
}
