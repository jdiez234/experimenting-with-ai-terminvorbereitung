import {constants, copyFile, mkdir, open, readdir, readFile, rename, rm} from 'node:fs/promises';
import {basename, dirname, extname, join} from 'node:path';
import {createDemoSeed, createSeed, resolveSeedDay, SEED_REVISION, SEED_VERSION, testModeFromEnv} from './seed.mjs';
import * as AC from './accounts.mjs';
import {demoStamp} from './practice-common.mjs';
import {applyAction, applyPatientActionState, prepareDictation, prepareDraft, prepareIntakeSummary, preparePrepSummary, prepareWorkspaceSwitch, withDerived, DomainError, prepareFindings} from './domain.mjs';
import {accessOf, patientProjection, uploadFor} from './portal-actions.mjs';
import {AiError, AI_PROVIDER, MAX_TIMEOUT_MS, createClaudeProvider} from './ai.mjs';

// Gewünschter Betrieb dieses Starts: Testmodus und Testtag aus den Optionen (Tests) bzw. aus den Schaltern GZJ_TEST_MODE/GZJ_TEST_DAY.
const wantOf = ({testMode, testDay, clock} = {}) => { const mode = testMode ?? testModeFromEnv(); return {testMode: mode, demoDate: resolveSeedDay(testDay, undefined, mode), ...(clock ? {clock} : {})}; };
const WANT_DEFAULT = () => wantOf();
const LISTS = ['users', 'patients', 'appointments', 'documents', 'requests', 'tasks', 'events', 'intakes', 'uploads'];
// Runde 12 (Testtag): Weicht der gespeicherte Stand vom Testtag dieses Starts ab (Schalter GZJ_TEST_MODE/GZJ_TEST_DAY), wird neu aufgebaut.

const isCurrent = (saved, want = WANT_DEFAULT()) => saved?.settings?.seedVersion === SEED_VERSION && saved.settings.seedRevision === SEED_REVISION && saved.settings.demoDate === want.demoDate && saved.settings.testRun?.active === want.testMode && LISTS.every(key => Array.isArray(saved[key])) && Array.isArray(saved.resources?.rooms)
  && Array.isArray(saved.settings.workingWeekdays) && typeof saved.settings.calendarRange?.from === 'string' && typeof saved.settings.calendarRange?.to === 'string';

// Dateien der beiden Arbeitsbereiche: Praxisstand (z. B. state.json), Demostand (state.demo.json)
// und ein kleiner Zeiger, welcher Bereich aktiv ist (state.workspace.json, erst beim ersten Wechsel).
export function workspacePaths(path) {
  const stem = join(dirname(path), basename(path, extname(path)));
  return {praxis: path, demo: `${stem}.demo.json`, pointer: `${stem}.workspace.json`};
}

async function readJson(path) {
  let raw;
  try { raw = await readFile(path, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
  try { return JSON.parse(raw); } catch { throw new Error(`Gespeicherter Demostand ist kein gültiges JSON: ${path}`); }
}

// Demodatei: veraltete oder fehlende Stände werden ohne Sicherung frisch erzeugt (reine Demo).
async function loadDemo(path, scenario, at, want) {
  const saved = await readJson(path);
  if (saved && Number.isInteger(saved.version) && isCurrent(saved, want) && saved.settings.workspace === 'demo' && saved.settings.demo?.scenario === scenario) return saved;
  return createDemoSeed(scenario, at, want);
}

async function load(path, seedOptions) {
  let raw;
  try {
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return createSeed(seedOptions);
    throw error;
  }
  let saved;
  try { saved = JSON.parse(raw); } catch { throw new Error(`Gespeicherter Demostand ist kein gültiges JSON: ${path}`); }
  if (!saved || typeof saved !== 'object' || !Number.isInteger(saved.version) || !Array.isArray(saved.users)) throw new Error('Ungültige gespeicherte Daten');
  // Runde 12: Ein Stand aus dem anderen Betrieb (mit/ohne Testmodus) gilt als veraltet – die Zusätze der Testkonten gehören nur in den Testmodus.
  if (isCurrent(saved, seedOptions)) return saved;
  // Stand einer älteren Prototypversion: Der Neuaufbau aus dem Seed verwirft bisherige Demo-
  // änderungen. Deshalb wird die alte Datei vorher unverändert als Sicherung daneben abgelegt;
  // erst wenn die Sicherung geschrieben ist, wird neu aufgebaut. Version bleibt monoton.
  // Prüfschleife 1 (RT1-6, RT1-15): Ein Testmodus-Stand enthält Eingaben von Testpersonen, deren Löschung zugesagt ist. Er wird deshalb nie
  // gesichert – weder beim Tageswechsel noch bei einer neuen Version oder beim Wechsel des Betriebs. Verwaiste Upload-Dateien entfernt createStore.
  const fromTestRun = saved.settings?.testRun?.active === true;
  const backup = fromTestRun ? null : await backupBeforeMigration(path);
  const fresh = createSeed(seedOptions);
  fresh.version = saved.version + 1;
  const dayChanged = fromTestRun && seedOptions?.testMode === true && saved.settings?.demoDate !== fresh.settings.demoDate;
  fresh.events.unshift({
    id: `event-migrated-${fresh.version}`, at: demoStamp(fresh), actorId: 'doctor', type: 'seed',
    message: fromTestRun
      ? `${dayChanged ? 'Neuer Testtag' : 'Testumgebung neu gestartet'} – Stand neu aufgebaut. Eingaben des vorigen Testlaufs wurden gelöscht (keine Sicherung).`
      : `Gespeicherter Demostand (Version ${saved.version}) stammte aus einer älteren Prototypversion und wurde neu aufgebaut. Der bisherige Stand liegt unverändert als Sicherung ${basename(backup)} im Laufzeitordner; er wird nicht automatisch übernommen.`
  });
  return fresh;
}

// Sicherungskopie des alten Stands vor einem Neuaufbau: gleicher Ordner, eindeutiger Name,
// nie überschrieben. Schlägt die Sicherung fehl, startet der Server nicht.
export const MIGRATION_BACKUP_PREFIX = 'state.before-migration-';
export const RESET_BACKUP_PREFIX = 'state.before-reset-';
// Prüfschleife 1 (RT1-6): Sicherungsdateien im Datenordner, die einen Testmodus-Stand enthalten (also Eingaben aus Testläufen). Sicherungen
// von Ständen ohne Testmodus (Praxis-Demostand) zählen nicht dazu und bleiben unberührt. Nicht lesbare Sicherungen gelten als Rückstand.
async function testBackupsIn(dir) {
  let names;
  try { names = await readdir(dir); } catch { return []; }
  const out = [];
  for (const name of names.filter(n => (n.startsWith(MIGRATION_BACKUP_PREFIX) || n.startsWith(RESET_BACKUP_PREFIX)) && n.endsWith('.json'))) {
    let test = true;
    try { test = JSON.parse(await readFile(join(dir, name), 'utf8'))?.settings?.testRun?.active === true; } catch { test = true; }
    if (test) out.push(name);
  }
  return out;
}
async function backupBeforeMigration(path, prefix = MIGRATION_BACKUP_PREFIX) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let target = join(dirname(path), `${prefix}${stamp}.json`);
  for (let attempt = 1; ; attempt++) {
    try {
      await copyFile(path, target, constants.COPYFILE_EXCL);
      return target;
    } catch (error) {
      if (error.code !== 'EEXIST' || attempt > 20) throw new Error(`Sicherung des alten Demostands fehlgeschlagen (${error.code ?? error.message}); Neuaufbau abgebrochen.`);
      target = join(dirname(path), `${prefix}${stamp}-${attempt}.json`);
    }
  }
}

const asDomainError = error => {
  if (error instanceof DomainError) return error;
  if (error instanceof AiError) return new DomainError(error.message, error.status, error.code);
  // Unbekannte Anbieterfehler werden nicht im Wortlaut weitergegeben.
  return new DomainError('KI-Entwurf fehlgeschlagen. Es wurde kein Entwurf gespeichert.', 502, 'AI_FAILED');
};

export async function createStore(path, {ai = createClaudeProvider(), testMode, testDay, clock, residueTtlMs} = {}) {
  const want = wantOf({testMode, testDay, clock});
  const paths = workspacePaths(path);
  // Runde 12 (Z6): Testmodus. Ohne Angabe gilt der Schalter GZJ_TEST_MODE (im Seed); createApp({testMode}) setzt ihn ausdrücklich (Tests).
  const withMode = st => { if (testMode !== undefined && st?.settings?.testRun && st.settings.testRun.active !== testMode) st.settings.testRun.active = testMode; if (clock && st?.settings) st.settings.clockOverride = clock; return st; };
  let praxis = withMode(await load(path, want));
  let workspace = 'praxis';
  let state = praxis;
  let available = false;
  let busy = false;
  let queue = Promise.resolve();

  // Atomar: vollständig in eine temporäre Datei schreiben, auf Platte sichern, dann umbenennen.
  async function persistTo(target, next) {
    await mkdir(dirname(target), {recursive: true, mode: 0o700});
    const tmp = `${target}.${process.pid}.tmp`;
    const handle = await open(tmp, 'w', 0o600);
    try {
      await handle.writeFile(JSON.stringify(next, null, 2));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, target);
  }
  const activePath = () => (workspace === 'demo' ? paths.demo : paths.praxis);
  const persist = next => persistTo(activePath(), next);

  // Höchste bekannte Version beider Arbeitsbereiche: Nach jedem Wechsel liegt die neue Version
  // darüber, damit Clients nie eine kleinere Version als zuvor sehen.
  async function knownVersion() {
    const versions = [state.version, praxis.version];
    const demo = await readJson(paths.demo).catch(() => undefined);
    if (Number.isInteger(demo?.version)) versions.push(demo.version);
    return Math.max(...versions);
  }

  const refresh = async () => {
    try { available = Boolean(await ai.isAvailable()); } catch { available = false; }
    return available;
  };

  // Laufzeitstatus der KI ohne Pfade, Zugangsdaten oder Kontoangaben; abgeleitete Felder (stale).
  const view = () => {
    const copy = withDerived(structuredClone(state));
    copy.settings = {...copy.settings, workspace, demo: workspace === 'demo' ? (copy.settings.demo ?? null) : null, ai: {
      available,
      provider: typeof ai.provider === 'string' ? ai.provider : AI_PROVIDER,
      modes: available ? ['simulation', 'claude'] : ['simulation'],
      defaultMode: 'simulation',
      timeoutSeconds: MAX_TIMEOUT_MS / 1000
    }};
    return copy;
  };

  const enqueue = task => {
    const operation = queue.then(task);
    queue = operation.catch(() => {});
    return operation;
  };

  // Alle Zustandsänderungen laufen seriell und werden vor der Erfolgsmeldung gespeichert.
  // Übergabe-Testdateien landen im Laufzeitordner neben dem Stand (z. B. .runtime/handover).
  const handoverDir = join(dirname(path), 'handover');
  const commit = (userId, action, internal = {}) => enqueue(async () => {
    const applied = applyAction(state, userId, action, {...internal, handoverDir});
    const next = applied === state ? applied : withMode(applied);
    // Zurücksetzen des Praxisstands: alten Stand vorher unverändert sichern (wie bei einer Migration).
    // Im Testmodus ohne Sicherung: der Stand enthält Eingaben von Testpersonen (RT1-6).
    if (next !== state && action?.type === 'resetDemo' && workspace === 'praxis' && state.settings?.testRun?.active !== true) await backupBeforeMigration(paths.praxis, RESET_BACKUP_PREFIX);
    if (next !== state) {
      await persist(next);
      state = next;
      if (workspace === 'praxis') praxis = next;
    }
    return view();
  });

  // Arbeitsbereichswechsel: gleiche Warteschlange und Versionsprüfung wie applyAction. Der
  // Praxisstand bleibt beim Eintritt unverändert in seiner Datei; nur der Zielstand wird mit
  // neuer (monotoner) Version und einem Ereignis geschrieben, danach der Zeiger.
  const switchWorkspace = (userId, action) => enqueue(async () => {
    const plan = prepareWorkspaceSwitch(state, userId, action);
    // R13 Schleife 1 (Zeitbasis): Ereignis mit Demozeit wie alle Praxisaktionen.
    const at = demoStamp(state);
    const version = (await knownVersion()) + 1;
    let target;
    let message;
    if (plan.type === 'enterDemo') {
      target = await loadDemo(paths.demo, plan.scenario, at, want);
      message = `Demo-Arbeitsbereich geöffnet (Szenario ${plan.scenario}); der Praxisstand bleibt unverändert gespeichert.`;
    } else {
      target = praxis;
      message = 'Demo-Arbeitsbereich verlassen; zurück im Praxisstand.';
    }
    const next = withMode(structuredClone(target));
    next.version = version;
    next.events.unshift({id: `event-${plan.type}-${version}`, at, actorId: userId, type: plan.type, message});
    if (next.events.length > 500) next.events.length = 500;
    const nextWorkspace = plan.type === 'enterDemo' ? 'demo' : 'praxis';
    await persistTo(nextWorkspace === 'demo' ? paths.demo : paths.praxis, next);
    await persistTo(paths.pointer, {active: nextWorkspace});
    workspace = nextWorkspace;
    state = next;
    if (workspace === 'praxis') praxis = next;
    return view();
  });

  // Der Anbieteraufruf läuft außerhalb der Warteschlange, damit andere Aktionen nicht blockieren.
  // Der anschließende Commit verwendet die ursprüngliche expectedVersion: Hat sich der Stand
  // inzwischen geändert (z. B. ärztliche Bearbeitung), wird der Entwurf verworfen (409).
  // Gilt für alle Modellaufrufe (Dokumentationsentwurf, Leistungsaussagen, Diktat): gleiche Vorprüfung, gleiche Sperre.
  async function withClaude(userId, action, prepare, call, key) {
    const plan = prepare(state, userId, action);
    if (!plan) return view();
    if (busy) throw new DomainError('Es läuft bereits ein KI-Aufruf. Bitte kurz warten.', 429, 'AI_BUSY');
    busy = true;
    let trusted;
    try {
      if (!(await refresh())) throw new DomainError('Claude ist lokal nicht verfügbar. Bitte den Simulationsmodus verwenden.', 503, 'AI_UNAVAILABLE');
      trusted = await call(plan);
    } catch (error) {
      throw asDomainError(error);
    } finally {
      busy = false;
    }
    return commit(userId, action, {[key]: trusted});
  }
  const generateWithClaude = (userId, action) => withClaude(userId, action, prepareDraft, plan => ai.generate(plan.patient, plan.appointmentId), 'trustedDraft');
  const findWithClaude = (userId, action) => withClaude(userId, action, prepareFindings, plan => {
    if (typeof ai.findServices !== 'function') throw new DomainError('Der KI-Anbieter unterstützt keine Leistungsauswertung.', 503, 'AI_UNAVAILABLE');
    return ai.findServices(plan.patient, plan.appointmentId);
  }, 'trustedFindings');
  // Diktatstrukturierung: nur kanonische Seed-Diktate (prepareDictation prüft zeichengenau).
  const structureWithClaude = (userId, action) => withClaude(userId, action, prepareDictation, plan => {
    if (typeof ai.structureDictation !== 'function') throw new DomainError('Der KI-Anbieter unterstützt keine Diktatstrukturierung.', 503, 'AI_UNAVAILABLE');
    return ai.structureDictation(plan.record);
  }, 'trustedStructure');
  // Zusammenfassung eines Portal-Anliegens: nur kanonische Beispielanliegen (PORTAL_SAMPLES, zeichengenau).
  const summarizeWithClaude = (userId, action) => withClaude(userId, action, prepareIntakeSummary, plan => {
    if (typeof ai.summarizeIntake !== 'function') throw new DomainError('Der KI-Anbieter unterstützt keine Zusammenfassung von Anliegen.', 503, 'AI_UNAVAILABLE');
    return ai.summarizeIntake(plan.sample);
  }, 'trustedIntakeSummary');
  // Zusammenfassung einer Terminvorbereitung: nur unveränderte Demo-Vorbereitungen (PREP_SAMPLES, Fingerabdruck).
  const summarizePrepWithClaude = (userId, action) => withClaude(userId, action, preparePrepSummary, plan => {
    if (typeof ai.summarizePreparation !== 'function') throw new DomainError('Der KI-Anbieter unterstützt keine Zusammenfassung der Terminvorbereitung.', 503, 'AI_UNAVAILABLE');
    return ai.summarizePreparation(plan.sample);
  }, 'trustedPrepSummary');

  // ---------------------------------------------------------------- Patientenportal
  // Uploads liegen als Dateien <Laufzeitordner>/uploads/<id> (0600); der Name stammt nie aus Nutzereingaben.
  const uploadDir = join(dirname(path), 'uploads');
  const uploadPath = id => join(uploadDir, basename(id));
  // Gefilterte Sicht (src/portal-actions.mjs). Abgeleitete Felder (z. B. stale) aus withDerived, Schlüssel-Hashes
  // der Vorgänge aus dem Rohstand (withDerived entfernt sie für die Praxis).
  const patientView = (session = {}) => {
    const derived = withDerived(structuredClone(state));
    const view = patientProjection({...derived, intakes: structuredClone(state.intakes ?? [])}, {...accessOf(session), ...(session.expiresInMinutes !== undefined ? {expiresInMinutes: session.expiresInMinutes} : {})});
    // Nur die Verfügbarkeit (kein Anbieterpfad): Die Seite zeigt damit, ob eine Demo-Zusammenfassung über das Modell möglich wäre.
    view.settings = {...view.settings, ai: {available}};
    return view;
  };
  const removeFiles = ids => Promise.all(ids.map(id => rm(uploadPath(id), {force: true}).catch(() => {})));
  // Prüfschleife 1 (RT1-6): Rückstände im Datenordner, die der Stand nicht kennt – Upload-Dateien ohne Vorgang (auch nicht im Demo-Arbeitsbereich)
  // und Sicherungen aus Testläufen. residue() zählt (zwischengespeichert), clearResidue() löscht beides; nur im Testmodus aufgerufen.
  const knownUploadIds = async () => {
    const ids = new Set([...(state.uploads ?? []), ...(praxis.uploads ?? [])].map(u => u.id));
    const demo = await readJson(paths.demo).catch(() => undefined);
    for (const u of demo?.uploads ?? []) ids.add(u.id);
    return ids;
  };
  const orphanUploads = async () => {
    let names;
    try { names = await readdir(uploadDir); } catch { return []; }
    const known = await knownUploadIds();
    return names.filter(name => !known.has(name));
  };
  // Prüfschleife 2 (RT2-9): höchstens 5 s zwischengespeichert (vorher bis zum nächsten Start bzw. Zurücksetzen) – eine im Betrieb entstandene
  // Sicherung oder verwaiste Datei zeigt die Null-Anzeige spätestens beim nächsten „Zähler neu laden“.
  // residueTtlMs: nur für Tests (z. B. 0 = nie zwischenspeichern).
  const RESIDUE_TTL_MS = Number.isFinite(residueTtlMs) && residueTtlMs >= 0 ? residueTtlMs : 5_000;
  let residueCache = null;
  const residue = async () => {
    if (residueCache && Date.now() - residueCache.at < RESIDUE_TTL_MS) return residueCache.value;
    const value = {backups: (await testBackupsIn(dirname(path))).length, orphanUploads: (await orphanUploads()).length};
    residueCache = {at: Date.now(), value};
    return value;
  };
  const clearResidue = () => enqueue(async () => {
    const backups = await testBackupsIn(dirname(path));
    const orphans = await orphanUploads();
    await Promise.all(backups.map(name => rm(join(dirname(path), name), {force: true}).catch(() => {})));
    await Promise.all(orphans.map(name => rm(join(uploadDir, name), {force: true}).catch(() => {})));
    residueCache = null;
    const left = await residue();
    return {removed: {backups: backups.length - left.backups, orphanUploads: orphans.length - left.orphanUploads}, remaining: left};
  });
  // Gleiche Warteschlange und Versionsprüfung wie mutate; Antwort {state: Patientensicht, extra}.
  const mutatePatient = (session, action, internal = {}, beforePersist = null) => enqueue(async () => {
    const {state: next, extra, removedUploads} = applyPatientActionState(state, session, action, internal);
    if (next !== state) {
      if (beforePersist) await beforePersist(extra);
      await persist(next);
      state = next;
      if (workspace === 'praxis') praxis = next;
      if (removedUploads.length) await removeFiles(removedUploads);
    }
    const tokens = [...(session.tokens ?? []), ...(typeof action?.payload?.intakeToken === 'string' ? [action.payload.intakeToken] : []), ...(extra.intakeToken ? [extra.intakeToken] : [])];
    return {state: patientView({...session, tokens}), extra};
  });
  // Runde 12 (Z3/Z5): Anmeldung mit Buchungscode + Geburtsdatum oder E-Mail + Einmalcode. Gleiche Warteschlange; gespeichert wird nur, wenn sich
  // etwas ändert (Fehlversuchszähler, Sperre, verbrauchter Code). Ergebnis {ok, patientId, kind, …} oder {ok:false, status, code, message}.
  const patientLogin = payload => enqueue(async () => {
    const next = structuredClone(state);
    const at = new Date().toISOString();
    const result = 'email' in payload ? AC.loginWithEmailCode(next, payload, at) : AC.loginWithManageCode(next, payload, at);
    if (result.changed) {
      next.version = state.version + 1;
      await persist(next);
      state = next;
      if (workspace === 'praxis') praxis = next;
    }
    return result;
  });
  // Upload: Metadaten über addUpload (Eigentum, Typ, Größe, Anzahl), Datei erst danach und vor dem Speichern des Stands.
  const addPatientUpload = (session, payload, file) => mutatePatient(session, {type: 'addUpload', payload}, {upload: {name: file.name, type: file.type, size: file.size, sha256: file.sha256}}, async extra => {
    await mkdir(uploadDir, {recursive: true, mode: 0o700});
    const handle = await open(uploadPath(extra.uploadId), 'wx', 0o600);
    try { await handle.writeFile(file.buffer); await handle.sync(); } finally { await handle.close(); }
  });
  const readPatientUpload = async (uploadId, session, {practice = false} = {}) => {
    const result = uploadFor(state, uploadId, accessOf(session), {practice});
    if (result.status !== 200) return result;
    return {...result, buffer: await readFile(uploadPath(result.upload.id))};
  };

  // Kursversion: Läuft der Server über Mitternacht, behielte er seinen Testtag, und die Termine der Testkonten lägen irgendwann in der
  // Vergangenheit. „Demo zurücksetzen“ baut den Stand deshalb für den heutigen Testtag neu auf, wenn dieser sich geändert hat. Keine Sicherung
  // (Testmodus). demoDate nur für Tests. Ergebnis: true, wenn neu aufgebaut wurde.
  const reseedIfDayChanged = ({demoDate} = {}) => enqueue(async () => {
    const now = wantOf({testMode, testDay, clock});
    if (demoDate) now.demoDate = demoDate;
    if (workspace !== 'praxis' || now.demoDate === state.settings.demoDate) return false;
    const fresh = withMode(createSeed(now));
    fresh.version = state.version + 1;
    if (fresh.settings.testRun && state.settings.testRun) fresh.settings.testRun = {...fresh.settings.testRun, run: state.settings.testRun.run ?? 1, lastResetAt: state.settings.testRun.lastResetAt ?? null};
    const gone = (state.uploads ?? []).map(u => u.id).filter(id => !(fresh.uploads ?? []).some(u => u.id === id));
    await persist(fresh);
    state = fresh;
    praxis = fresh;
    if (gone.length) await removeFiles(gone);
    return true;
  });

  await persistTo(paths.praxis, praxis);
  // Nach einem Neustart wird der zuletzt aktive Arbeitsbereich wieder geöffnet.
  const pointer = await readJson(paths.pointer).catch(() => undefined);
  if (pointer?.active === 'demo') {
    const demo = await readJson(paths.demo).catch(() => undefined);
    if (demo && Number.isInteger(demo.version) && isCurrent(demo, want) && demo.settings.workspace === 'demo') {
      workspace = 'demo';
      state = demo;
      if (state.version <= praxis.version) {
        state.version = praxis.version + 1;
        await persistTo(paths.demo, state);
      }
    } else {
      await persistTo(paths.pointer, {active: 'praxis'});
    }
  }
  await refresh();
  // Prüfschleife 1 (RT1-6): Im Testmodus bleiben nach dem Start keine Eingaben früherer Testläufe im Datenordner (verwaiste Uploads, Sicherungen).
  if (want.testMode === true) await clearResidue();

  return {
    get: view,
    get workspace() { return workspace; },
    mutate(userId, action) {
      if (action?.type === 'enterDemo' || action?.type === 'leaveDemo') return switchWorkspace(userId, action);
      if (action?.type === 'generateDraft' && action.payload?.mode === 'claude') return generateWithClaude(userId, action);
      if (action?.type === 'findServices' && action.payload?.mode === 'claude') return findWithClaude(userId, action);
      if (action?.type === 'structureDictation' && action.payload?.mode === 'claude') return structureWithClaude(userId, action);
      if (action?.type === 'summarizeIntake' && action.payload?.mode === 'claude') return summarizeWithClaude(userId, action);
      if (action?.type === 'summarizePreparation') return summarizePrepWithClaude(userId, action);
      if (action?.type === 'resetPrepDemo' || action?.type === 'resetTestRun') {
        // QA-Review Q12: Dateien der entfernten Demo-Uploads ebenfalls löschen (nur IDs, die nach dem Zurücksetzen fehlen).
        const before = new Set((state.uploads ?? []).map(u => u.id));
        return Promise.resolve(commit(userId, action)).then(async result => {
          const after = new Set((state.uploads ?? []).map(u => u.id));
          const gone = [...before].filter(x => !after.has(x));
          if (gone.length) await removeFiles(gone);
          return result;
        });
      }
      return commit(userId, action);
    },
    patientView,
    testResidue: residue,
    clearTestResidue: clearResidue,
    reseedIfDayChanged,
    dataDirLabel: basename(dirname(path)),
    patientLogin,
    mutatePatient: (session, action) => mutatePatient(session, action),
    addPatientUpload,
    readPatientUpload
  };
}
