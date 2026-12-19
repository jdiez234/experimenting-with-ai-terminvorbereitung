// Kursversion „Experimenting with AI“: Testperson mit einem Klick und „Demo zurücksetzen“ auf der Patientenseite.
// Beides gibt es nur, wenn der Server die Kursangaben liefert (settings.testRun.course, nur im Testmodus).
import {h, btn, linkBtn, notice, busy, confirmDialog} from './kit.mjs';
import {api} from './api.mjs';
import {pageUrl, STATIC_DEMO} from './paths.mjs';

export const courseOf = testRun => (testRun?.active && testRun.course?.active ? testRun.course : null);

// Zurücksetzen: Rückfrage, Server setzt den Testlauf zurück (resetTestRun), dann Fensterspeicher leeren und frische Startseite laden.
export async function demoReset() {
  const ok = await confirmDialog({title: 'Demo zurücksetzen?', fk: 'gz-demo-reset-confirm', danger: true,
    text: 'Alle Buchungen, Vorbereitungen und Eingaben aus diesem Durchlauf werden gelöscht. Die Testperson hat danach wieder ihren unvorbereiteten Termin. Sie landen auf der Startseite.',
    confirmLabel: 'Ja, zurücksetzen', cancelLabel: 'Abbrechen'});
  if (!ok) return false;
  busy(true);
  try {
    await api.demoReset();
  } catch (error) {
    busy(false);
    document.getElementById('gz-demo-reset-error')?.remove();
    const el = notice({tone: 'warn', role: 'alert', fk: 'gz-demo-reset-error', title: 'Das Zurücksetzen hat nicht geklappt.',
      text: `${error?.message ?? 'Unbekannter Fehler.'} ${STATIC_DEMO ? 'Alternative: die Website-Daten dieser Seite im Browser löschen.' : 'Alternative: Server stoppen und „npm run reset“ ausführen.'}`});
    el.id = 'gz-demo-reset-error';
    el.classList.add('pt-toast', 'gz-noprint');
    document.body.append(el);
    setTimeout(() => el.remove(), 12000);
    return false;
  }
  try { sessionStorage.clear(); } catch { /* ohne Speicher */ }
  location.replace(pageUrl('/patient?neu=1'));
  return true;
}

// Unaufdringlicher Eintrag im Fuß der Seite.
export const demoResetLink = testRun => (courseOf(testRun)
  ? h('p', {class: 'gz-course-reset', 'data-fk': 'gz-demo-reset'}, linkBtn({label: 'Demo zurücksetzen', fk: 'gz-demo-reset-btn', onClick: demoReset}), ' · Kursversion, alles erfunden')
  : null);

// Kasten auf der Startseite (ohne Anmeldung): Testperson mit einem Klick, daneben der Weg als Gast.
export function coursePersonaBox(testRun, {onGuest} = {}) {
  const course = courseOf(testRun);
  const persona = course?.persona;
  if (!persona?.startPath) return null;
  const when = persona.appointment?.label ? `Ihr erster Termin: ${persona.appointment.label}, noch nicht vorbereitet.` : 'Sie hat einen ersten Termin, noch nicht vorbereitet.';
  return notice({tone: 'info', fk: 'gz-course-persona', iconName: 'info', title: 'Zum Ausprobieren: Testperson',
    children: h('div', {class: 'gz-course-box'},
      h('p', null, h('strong', null, `${persona.name} (${persona.id})`), ` – ${when}`),
      h('div', {class: 'pt-inline-choices'},
        h('a', {class: 'btn btn-primary', href: pageUrl(persona.startPath), 'data-fk': 'gz-course-login'}, 'Als Testperson anmelden'),
        onGuest ? btn({label: 'Als Gast mit erfundenen Daten buchen', fk: 'gz-course-guest', onClick: onGuest}) : null))});
}
