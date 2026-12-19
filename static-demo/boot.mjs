// Statische Demo (GitHub Pages): Einstieg beider Seiten (index.html, vorbereitung.html in site/). Die Seiten laden nur dieses Modul.
// 1. Patienten-API im Browser einhängen (static-demo/backend.mjs, Zustand im localStorage dieses Browsers; ohne Speicher im Arbeitsspeicher).
// 2. Startlink ?start=<Kürzel>[&to=vorbereitung] wie /patient/start/<Kürzel> des Servers: anmelden bzw. abmelden, dann ?neu=1.
// 3. Die eigentliche Seite laden (public-patient/app.mjs bzw. prep.mjs, unverändert wie auf dem Server).
// Es gibt keinen Netzaufruf: Eingaben verlassen den Browser nie.
import {createBackend, MemoryStorage} from './backend.mjs';
import {useLocalBackend} from '../public-patient/api.mjs';

const root = new URL('../', import.meta.url);
const ENTRIES = {app: '../public-patient/app.mjs', prep: '../public-patient/prep.mjs'};

// localStorage, wenn der Browser speichern lässt; sonst nur für dieses Fenster (nach dem Neuladen beginnt alles frisch).
function storageOf() {
  try {
    const probe = `${'gzj-terminvorbereitung-demo:'}probe`;
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return window.localStorage;
  } catch {
    return new MemoryStorage();
  }
}

const backend = createBackend({storage: storageOf(), baseUrl: root.href.replace(/\/$/, '')});
useLocalBackend(request => backend.handle(request));

// Startlink: wie der Server erst die Sitzung setzen, dann auf die Zielseite mit ?neu=1 (die Seite leert dann ihren Fensterspeicher).
function startLink() {
  const params = new URLSearchParams(location.search);
  if (!params.has('start')) return false;
  const result = backend.startLink(params.get('start'));
  const file = result !== 'unknown' && params.get('to') === 'vorbereitung' ? 'vorbereitung.html' : '';
  const target = new URL(`${file}?neu=1${result === 'unknown' ? '#/anmelden' : ''}`, root);
  const here = new URL(location.href);
  if (target.pathname === here.pathname || (file === '' && /\/index\.html$/.test(here.pathname))) {
    history.replaceState(null, '', `${target.pathname}${target.search}${target.hash}`);
    return false;
  }
  location.replace(target.href);
  return true;
}

const page = document.documentElement.dataset.staticDemo;
if (!startLink()) {
  import(ENTRIES[page] ?? ENTRIES.app).catch(error => {
    console.error('Die Demo konnte nicht geladen werden:', error?.message);
    const main = document.getElementById('main');
    if (main) main.textContent = 'Die Seite konnte nicht geladen werden. Bitte neu laden.';
  });
}
