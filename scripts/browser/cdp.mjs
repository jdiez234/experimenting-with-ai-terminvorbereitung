// Minimaler Chrome-DevTools-Protocol-Treiber (Node 22, eingebautes WebSocket) für echte Browserprüfungen
// des lokalen Kursservers. Keine Abhängigkeiten; benötigt ein lokal installiertes Chrome (CHROME_BIN überschreibt den Pfad).
// Screenshots landen unter .runtime/browser-shots/ (git-ignoriert), das Chrome-Profil unter .runtime/chrome-profile-<pid>.
import {spawn} from 'node:child_process';
import {writeFile, mkdir, rm, readFile} from 'node:fs/promises';
import {setTimeout as sleep} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..', '..');
export const SHOTS = resolve(ROOT, '.runtime', 'browser-shots');
const SCRATCH = `${resolve(ROOT, '.runtime')}/`;

export async function launch({width = 1440, height = 900, profile = `${SCRATCH}chrome-profile-${process.pid}`} = {}) {
  // Port 0: Chrome wählt einen freien Port und schreibt ihn in <profil>/DevToolsActivePort. Ein zufälliger fester Port konnte bei
  // parallelen Läufen (oder liegen gebliebenen Chrome-Prozessen) mit einem fremden Browser zusammenfallen – die Prüfung steuerte dann
  // dessen Seite (Integration R13: „Portal C“ maß Praxis-Heute, „webSocketDebuggerUrl“ fehlte).
  await rm(`${profile}/DevToolsActivePort`, {force: true}).catch(() => {});
  let port = 0;
  const proc = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--hide-scrollbars=false',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--window-size=${width},${height}`, 'about:blank',
  ], {stdio: ['ignore', 'ignore', 'pipe']});
  let stderr = '';
  proc.stderr.on('data', (chunk) => { stderr += chunk; });
  let targets = null;
  for (let i = 0; i < 60 && !targets; i += 1) {
    await sleep(250);
    try {
      if (!port) port = Number((await readFile(`${profile}/DevToolsActivePort`, 'utf8')).split('\n')[0]) || 0;
      if (!port) continue;
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      targets = await res.json();
    } catch { /* noch nicht bereit */ }
  }
  if (!targets) { proc.kill(); throw new Error(`Chrome nicht erreichbar: ${stderr.slice(-400)}`); }
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  const logs = [];
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id && pending.has(msg.id)) {
      const {resolve, reject} = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${msg.error.message} ${msg.error.data || ''}`)); else resolve(msg.result);
    } else if (msg.method) {
      for (const fn of listeners.get(msg.method) || []) fn(msg.params);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const msgId = ++id;
    pending.set(msgId, {resolve, reject});
    ws.send(JSON.stringify({id: msgId, method, params}));
  });
  const on = (method, fn) => { if (!listeners.has(method)) listeners.set(method, []); listeners.get(method).push(fn); };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  on('Runtime.consoleAPICalled', (p) => { if (['error', 'warning'].includes(p.type)) logs.push({kind: `console.${p.type}`, text: p.args.map((a) => a.value ?? a.description ?? '').join(' ')}); });
  on('Runtime.exceptionThrown', (p) => logs.push({kind: 'exception', text: p.exceptionDetails.text + ' ' + (p.exceptionDetails.exception?.description || '')}));
  on('Log.entryAdded', (p) => { if (p.entry.level === 'error') logs.push({kind: `log.${p.entry.source}`, text: p.entry.text}); });

  const api = {
    proc, send, on, logs,
    // Emulation immer zurücksetzen, bevor neue Metriken gesetzt werden: Ein Wechsel von mobiler zu
    // Desktop-Emulation ohne Zurücksetzen ließ in Headless-Chrome jedes Eingabeereignis ~5 s auf einen Frame warten.
    async setViewport(w, hgt, {scale = 1, mobile = false} = {}) {
      await send('Emulation.clearDeviceMetricsOverride');
      await send('Emulation.setDeviceMetricsOverride', {width: w, height: hgt, deviceScaleFactor: scale, mobile});
      await sleep(120);
    },
    // Immer ein echtes Laden: zuerst about:blank, dann die Ziel-URL (Hash-Wechsel allein lädt nicht neu).
    async goto(url) {
      const once = () => new Promise((resolve) => { listeners.set('Page.loadEventFired', [...(listeners.get('Page.loadEventFired') || []).filter((f) => !f.once), Object.assign(() => resolve(), {once: true})]); });
      let loaded = once();
      await send('Page.navigate', {url: 'about:blank'});
      await Promise.race([loaded, sleep(3000)]);
      loaded = once();
      await send('Page.navigate', {url});
      await Promise.race([loaded, sleep(8000)]);
      await sleep(150);
    },
    // Wertet einen Ausdruck aus; Promises werden abgewartet; Ergebnis als JSON-Wert.
    async eval(expression) {
      const res = await send('Runtime.evaluate', {expression, awaitPromise: true, returnByValue: true});
      if (res.exceptionDetails) throw new Error(`eval: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}\n${expression.slice(0, 200)}`);
      return res.result.value;
    },
    async waitFor(expression, {timeout = 8000, step = 100, label = expression} = {}) {
      const until = Date.now() + timeout;
      for (;;) {
        const value = await api.eval(expression);
        if (value) return value;
        if (Date.now() > until) throw new Error(`waitFor Zeitüberschreitung: ${label}`);
        await sleep(step);
      }
    },
    async waitIdle() {
      await api.waitFor(`!document.getElementById('app').classList.contains('is-pending')`, {label: 'is-pending aus'});
      await sleep(80);
    },
    // Echter Klick über Eingabeereignisse auf die Mitte des Elements (scrollt es zuvor in den Sichtbereich).
    async click(selector, {index = 0} = {}) {
      const box = await api.eval(`(() => { const els = document.querySelectorAll(${JSON.stringify(selector)}); const el = els[${index}]; if (!el) return null; el.scrollIntoView({block: 'center', inline: 'nearest'}); const r = el.getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height}; })()`);
      if (!box) throw new Error(`click: Element nicht gefunden: ${selector} [${index}]`);
      if (box.w === 0 || box.h === 0) throw new Error(`click: Element ohne Fläche: ${selector}`);
      // Kein mouseMoved: In Headless-Chrome wartete es nach Tastaturereignissen je 5 s auf einen Frame; Druck und
      // Loslassen genügen für einen echten Klick samt Fokuswechsel.
      await send('Input.dispatchMouseEvent', {type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1});
      await send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1});
      await sleep(60);
    },
    // Klickt und wartet auf eine Bedingung; bei Ausbleiben wird der Klick einmal wiederholt (Neuaufbau der Ansicht).
    async clickUntil(selector, condition, {timeout = 4000, label = condition} = {}) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await api.click(selector);
        try { await api.waitFor(condition, {timeout, label}); return attempt; } catch (error) { if (attempt === 2) throw error; }
      }
      return -1;
    },
    async clickText(selector, text, {exact = false} = {}) {
      const index = await api.eval(`(() => { const els = [...document.querySelectorAll(${JSON.stringify(selector)})]; return els.findIndex((el) => ${exact ? `el.textContent.trim() === ${JSON.stringify(text)}` : `el.textContent.includes(${JSON.stringify(text)})`}); })()`);
      if (index < 0) throw new Error(`clickText: kein ${selector} mit Text „${text}“`);
      await api.click(selector, {index});
    },
    async type(selector, text) {
      await api.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); el.select && el.select(); return true; })()`);
      await send('Input.insertText', {text});
      await api.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.dispatchEvent(new Event('input', {bubbles: true})); return true; })()`);
      await sleep(60);
    },
    // Formularfelder programmatisch setzen und change/input auslösen (für select/date).
    async setValue(selector, value) {
      const ok = await api.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', {bubbles: true})); el.dispatchEvent(new Event('change', {bubbles: true})); return true; })()`);
      if (!ok) throw new Error(`setValue: nicht gefunden: ${selector}`);
      await sleep(60);
    },
    async key(key, {code, text} = {}) {
      const keyCode = {Escape: 27, Enter: 13, Tab: 9, ' ': 32, ArrowDown: 40, ArrowUp: 38}[key] || 0;
      const params = {key, code: code || key, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode};
      const typed = text || (key === 'Enter' ? '\r' : key === ' ' ? ' ' : undefined);
      await send('Input.dispatchKeyEvent', {type: 'keyDown', ...params, ...(typed ? {text: typed, unmodifiedText: typed} : {})});
      await send('Input.dispatchKeyEvent', {type: 'keyUp', ...params});
      // Headless-Chrome erzeugt nach einem per Escape geschlossenen <dialog> keine Frames mehr (rAF bleibt aus,
      // Eingaben warten 5 s, das close-Ereignis des nächsten Dialogs bleibt liegen). bringToFront stellt das wieder her.
      await send('Page.bringToFront');
      await sleep(50);
    },
    async screenshot(name, {fullPage = false} = {}) {
      await mkdir(SHOTS, {recursive: true});
      const params = {format: 'png'};
      if (fullPage) {
        const metrics = await send('Page.getLayoutMetrics');
        const {width, height} = metrics.cssContentSize || metrics.contentSize;
        params.clip = {x: 0, y: 0, width, height: Math.min(height, 6000), scale: 1};
        params.captureBeyondViewport = true;
      }
      const res = await send('Page.captureScreenshot', params);
      const file = `${SHOTS}/${name}.png`;
      await writeFile(file, Buffer.from(res.data, 'base64'));
      return file;
    },
    async text(selector) { return api.eval(`(document.querySelector(${JSON.stringify(selector)}) || {}).textContent || null`); },
    async count(selector) { return api.eval(`document.querySelectorAll(${JSON.stringify(selector)}).length`); },
    async close() { try { ws.close(); } catch {} proc.kill(); await sleep(300); await rm(profile, {recursive: true, force: true}).catch(() => {}); },
  };
  return api;
}
