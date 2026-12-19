// Anmelden und Konto (docs/R12-JOURNEYS.md Z4, Z5): passwortlos und simuliert. Es gibt nirgends ein Passwortfeld; der Einmalcode
// erscheint als Vorschau einer Nachricht auf derselben Seite (kein Versand). Testkonten öffnet das Kürzel von der Szenariokarte
// (TEST-A …); Startlinks der Testleitung melden eine andere offene Person zuerst ab.
import {S, hooks, h, btn, linkBtn, notice, busy, pageHead, backLink, textField, choiceField, formErrors, emptyState, skeleton, codeBox, simMessage, gzIcon} from './kit.mjs';
import {api, memo} from './api.mjs';
import {errorText, findPersona, upcomingOf, FALLBACK_DEMO_PATIENTS} from './model.mjs';

const go = (route, opts) => hooks.go(route, opts);
const render = opts => hooks.render(opts);
const stateOf = () => S.session?.state ?? {};
const testRun = () => S.settings?.testRun ?? null;
const personas = () => testRun()?.personas ?? [];
// Testkonto: im Testmodus mit dem Kürzel ({testAccount}), sonst über die bisherige Anmeldung der erfundenen Person ({patientId}).
const personaSession = persona => api.session(testRun()?.active ? {testAccount: persona.id} : {patientId: persona.patientId});
// Ohne Testmodus gibt es keine Kürzel: Dann stehen die erfundenen Beispielpersonen der Vorführung zur Wahl (bisherige Anmeldung).
const demoPeople = () => (personas().length || testRun()?.active ? [] : (S.portal?.demoPatients ?? FALLBACK_DEMO_PATIENTS));
const sendNote = () => testRun()?.sendNotice ?? 'In dieser Testversion wird nichts versendet.';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const digits = raw => String(raw ?? '').replace(/\D/g, '').slice(0, 6);
const spaced = code => { const c = String(code ?? ''); return /^\d{6}$/.test(c) ? `${c.slice(0, 3)} ${c.slice(3)}` : c; };

async function afterLogin(message = null) {
  S.sessionExpired = false;
  await hooks.refresh?.();
  S.message = message;
  const back = S.afterLogin; S.afterLogin = null;
  go(back ?? {view: 'area'}, {replace: true});
}

// ---------------------------------------------------------------- Anmelden

export function renderLogin(route) {
  const L = S.login ??= {way: null, email: '', code: '', short: '', sim: null, errors: [], error: null, sending: false};
  const ways = [
    ...(personas().length ? [{value: 'testkonto', label: 'Mit Testkonto', sub: 'Das Kürzel steht auf Ihrer Szenariokarte, zum Beispiel TEST-A.'}] : []),
    ...(demoPeople().length ? [{value: 'beispiel', label: 'Mit einer Beispielperson', sub: 'Erfundene Personen dieser Vorführung.'}] : []),
    {value: 'email', label: 'Mit E-Mail-Adresse und Code', sub: 'Für ein Konto, das Sie hier angelegt haben.'},
    {value: 'code', label: 'Mit Buchungscode', sub: 'Ohne Konto: Code und Geburtsdatum.'}];
  const way = L.way ?? (['testkonto', 'email'].includes(route.tab) && (route.tab === 'email' || personas().length) ? route.tab : null) ?? (testRun()?.active && personas().length ? 'testkonto' : 'email');
  const err = field => L.errors.find(e => e.field === field)?.text ?? null;
  const fail = (error, fallback) => { L.sending = false; busy(false); L.error = error?.code === 'CODE_INVALID' ? fallback : errorText(error); render({focus: '[data-fk="gz-login-error"]'}); };

  const loginPersona = async () => {
    if (L.sending) return;
    const persona = findPersona(personas(), L.short);
    L.errors = persona ? [] : [{field: 'short', text: 'Dieses Kürzel kennen wir nicht. Es steht auf Ihrer Karte, zum Beispiel TEST-A.'}];
    L.error = null;
    if (!persona) { render({focus: '[data-fk="pt-errors"]'}); return; }
    L.sending = true; busy(true);
    try { await personaSession(persona); busy(false); S.login = null; await afterLogin(); }
    catch (error) { fail(error, 'Die Anmeldung hat nicht geklappt. Bitte prüfen Sie das Kürzel.'); }
  };
  const requestCode = async () => {
    if (L.sending) return;
    const email = L.email.trim().toLowerCase();
    L.errors = EMAIL.test(email) ? [] : [{field: 'email', text: 'Hier fehlt noch die E-Mail-Adresse Ihres Kontos, zum Beispiel name@beispiel.test.'}];
    L.error = null;
    if (L.errors.length) { render({focus: '[data-fk="pt-errors"]'}); return; }
    L.sending = true; busy(true);
    try {
      const res = await api.action('requestLoginCode', {email});
      // Testmodus: zu dieser Adresse gibt es kein Konto – ehrlich sagen statt einen Code zeigen, der nie gilt (RP1-18).
      if (res.extra?.sent === false && res.extra?.code === 'NO_ACCOUNT') { L.sending = false; busy(false); L.sim = null; L.noAccount = res.extra.reason ?? 'Zu dieser Adresse gibt es hier kein Konto.'; render({focus: '[data-fk="gz-login-noaccount"]'}); return; }
      L.noAccount = null;
      L.sim = res.extra?.simulatedMessage ?? null; L.code = '';
      L.sending = false; busy(false);
      render({focus: '#logincode'});
    } catch (error) { fail(error, null); }
  };
  const loginEmail = async () => {
    if (L.sending) return;
    const code = digits(L.code);
    L.errors = code.length === 6 ? [] : [{field: 'logincode', text: 'Der Code hat sechs Ziffern. Er steht oben in der Vorschau der Nachricht.'}];
    L.error = null;
    if (L.errors.length) { render({focus: '[data-fk="pt-errors"]'}); return; }
    L.sending = true; busy(true);
    try { await api.session({email: L.email.trim().toLowerCase(), code}); busy(false); S.login = null; await afterLogin(); }
    catch (error) { fail(error, 'Adresse und Code passen nicht zusammen. Bitte prüfen Sie beide oder fordern Sie einen neuen Code an.'); }
  };

  const loginDemo = async id => {
    if (L.sending) return;
    L.sending = true; L.error = null; busy(true);
    try { await api.session({patientId: id}); busy(false); S.login = null; await afterLogin(); }
    catch (error) { fail(error, null); }
  };
  let form;
  if (way === 'beispiel') {
    form = h('div', {class: 'pt-stack', 'data-fk': 'gz-login-beispiel'}, h('p', {class: 'pt-hint'}, 'Diese Personen sind erfunden. Im Testbetrieb melden Sie sich stattdessen mit dem Kürzel von Ihrer Karte an.'),
      h('ul', {class: 'pt-stack-sm'}, ...demoPeople().map(p => h('li', null, btn({label: `Als ${p.name ?? 'Beispielperson'} anmelden`, block: true, fk: `gz-demo-${p.id}`, disabled: L.sending || null, onClick: () => loginDemo(p.id)})))));
  } else if (way === 'testkonto') {
    form = h('form', {class: 'pt-stack', novalidate: true, autocomplete: 'off', 'data-fk': 'gz-login-testkonto', onsubmit: e => { e.preventDefault(); loginPersona(); }},
      h('div', {class: 'gz-card'}, textField({id: 'short', label: 'Kürzel von Ihrer Karte', value: L.short, maxlength: 12, error: err('short'), onInput: v => { L.short = v; }, hint: 'Zum Beispiel TEST-A. Ein Passwort gibt es nicht.', attrs: {autocapitalize: 'characters', enterSubmits: true}})),
      btn({label: 'Mit Testkonto anmelden', variant: 'primary', type: 'submit', block: true, fk: 'gz-login-send', disabled: L.sending || null}));
  } else if (way === 'email') {
    form = L.sim
      ? h('form', {class: 'pt-stack', novalidate: true, autocomplete: 'off', 'data-fk': 'gz-login-code', onsubmit: e => { e.preventDefault(); loginEmail(); }},
          simBox(L.sim),
          h('div', {class: 'gz-card'}, textField({id: 'logincode', label: 'Code aus der Nachricht', value: L.code, maxlength: 7, inputmode: 'numeric', error: err('logincode'), onInput: v => { L.code = v; }, hint: 'Sechs Ziffern.', attrs: {enterSubmits: true}})),
          btn({label: 'Anmelden', variant: 'primary', type: 'submit', block: true, fk: 'gz-login-send', disabled: L.sending || null}),
          noCodeHelp(requestCode))
      : h('form', {class: 'pt-stack', novalidate: true, autocomplete: 'off', 'data-fk': 'gz-login-email', onsubmit: e => { e.preventDefault(); requestCode(); }},
          h('div', {class: 'gz-card'}, textField({id: 'email', label: 'E-Mail-Adresse Ihres Kontos', type: 'email', inputmode: 'email', value: L.email, error: err('email'), onInput: v => { L.email = v; }, hint: `Sie bekommen einen Code. ${sendNote()}`, attrs: {enterSubmits: true}})),
          btn({label: 'Code anfordern', variant: 'primary', type: 'submit', block: true, fk: 'gz-login-request', disabled: L.sending || null}));
  } else {
    form = h('div', {class: 'pt-stack', 'data-fk': 'gz-login-bycode'}, h('p', null, 'Mit Buchungscode und Geburtsdatum öffnen Sie Ihren Termin ohne Konto.'),
      btn({label: 'Termin mit Buchungscode öffnen', variant: 'primary', block: true, fk: 'gz-login-tocode', onClick: () => { S.login = null; go({view: 'appointment'}); }}));
  }
  return h('div', {class: 'pt-stack', 'data-fk': 'gz-login'},
    backLink({label: 'Zur Startseite', onClick: () => { S.login = null; go({view: 'home'}); }}),
    pageHead({title: 'Anmelden', lead: 'Ohne Passwort. Sie brauchen nur Ihr Kürzel, Ihre Adresse oder Ihren Buchungscode.'}),
    S.sessionExpired ? notice({tone: 'info', fk: 'gz-expired', title: 'Ihre Sitzung ist beendet.', text: 'Längere Zeit ist nichts geschehen. Bitte melden Sie sich noch einmal an. Ihre Eingaben auf der vorigen Seite sind noch da.'}) : null,
    formErrors(L.errors),
    L.error ? notice({tone: 'danger', role: 'alert', fk: 'gz-login-error', focusable: true, title: 'Das hat nicht geklappt.', text: L.error}) : null,
    L.noAccount && way === 'email' ? notice({tone: 'warn', role: 'alert', fk: 'gz-login-noaccount', focusable: true, title: 'Zu dieser Adresse gibt es hier kein Konto.', text: String(L.noAccount).replace(/^Zu dieser Adresse gibt es[^.]*\.\s*/, '') || null,
      children: h('p', null, linkBtn({label: 'Termin mit Buchungscode öffnen', fk: 'gz-login-noaccount-code', onClick: () => { S.login = null; go({view: 'appointment'}); }}))}) : null,
    choiceField({id: 'way', label: 'Wie möchten Sie sich anmelden?', options: ways, value: way, onChange: value => { L.way = value; L.errors = []; L.error = null; render({keepFocus: `[data-fk="gz-opt-way-${value}"]`}); }}),
    form,
    h('p', {class: 'gz-quiet'}, linkBtn({label: 'Ich habe noch keinen Termin', fk: 'gz-login-book', onClick: () => { S.login = null; go({view: 'book'}); }})));
}

// Vorschau der simulierten Nachricht mit dem Code (groß und einzeln ansagbar).
function simBox(sim) {
  return h('div', {class: 'pt-stack-sm', 'data-fk': 'gz-sim-code'},
    notice({tone: 'info', title: sendNote(), text: 'So sähe die Nachricht aus. Ihr Code steht hier:'}),
    codeBox({label: sim?.to ? `Code für ${sim.to}` : 'Ihr Code', value: spaced(sim?.code ?? ''), hint: 'Zehn Minuten gültig.', fk: 'gz-otp'}));
}
function noCodeHelp(again) {
  return h('details', {class: 'pt-details', 'data-fk': 'gz-no-code'}, h('summary', null, 'Ich komme nicht an meinen Code'),
    h('div', {class: 'pt-stack-sm'}, h('p', null, 'In dieser Testversion steht der Code immer oben auf dieser Seite. Sie können ihn neu anzeigen lassen. Im echten Betrieb hilft Ihnen das Praxisteam weiter.'),
      h('div', null, btn({label: 'Code neu anzeigen', fk: 'gz-code-again', onClick: again}))));
}

// ---------------------------------------------------------------- Konto anlegen (Gast → Konto, freiwillig)

export function renderAccount() {
  const st = stateOf();
  if (!S.session) return emptyState({heading: 'h1', mark: 'joint', fk: 'gz-account-locked', title: 'Ein Konto legen Sie nach der Buchung an.', text: 'Buchen Sie zuerst einen Termin oder öffnen Sie Ihren Termin mit dem Buchungscode.',
    action: h('div', {class: 'gz-actions'}, btn({label: 'Termin finden', variant: 'primary', onClick: () => go({view: 'book'})}), linkBtn({label: 'Termin mit Buchungscode öffnen', onClick: () => go({view: 'appointment'})}))});
  const A = S.acct ??= {email: '', ack: false, reminders: false, code: '', sim: null, created: Boolean(st.account && !st.account.verified), errors: [], error: null, sending: false};
  if (st.account?.verified && st.session?.kind !== 'guest') { setTimeout(() => go({view: 'area'}, {replace: true}), 0); return skeleton(); }
  const privacy = S.settings?.privacy ?? testRun()?.privacy ?? {title: 'Was passiert mit meinen Angaben?', text: 'Ihre Angaben bleiben in dieser Testversion auf diesem Rechner. Es wird nichts versendet und nichts an Dritte weitergegeben.'};
  const err = field => A.errors.find(e => e.field === field)?.text ?? null;
  const email = () => (st.account?.email ?? A.email).trim().toLowerCase();
  const fail = (error, fallback) => { A.sending = false; busy(false); A.error = error?.code === 'CODE_INVALID' && fallback ? fallback : errorText(error); render({focus: '[data-fk="gz-account-error"]'}); };
  const create = async () => {
    if (A.sending) return;
    A.errors = [];
    if (!EMAIL.test(email())) A.errors.push({field: 'email', text: 'Hier fehlt noch eine E-Mail-Adresse – bitte erfunden, zum Beispiel name@beispiel.test.'});
    if (!A.ack) A.errors.push({field: 'privacy', text: 'Bitte bestätigen Sie den Hinweis „Was passiert mit meinen Angaben?“.'});
    A.error = null;
    if (A.errors.length) { render({focus: '[data-fk="pt-errors"]'}); return; }
    A.sending = true; busy(true);
    try {
      const res = await api.action('createAccount', {email: email(), privacyAck: true, reminders: {wanted: A.reminders ? 'ja' : 'nein', ...(A.reminders ? {channel: 'email'} : {})}});
      A.created = true; A.sim = res.extra?.simulatedMessage ?? null;
      if (res.state?.patient && S.session) S.session.state = res.state;
      if (!A.sim?.code) A.sim = (await api.action('requestLoginCode', {email: email()})).extra?.simulatedMessage ?? null;
      A.sending = false; busy(false);
      render({focusTitle: true});
    } catch (error) {
      if (error.code === 'ACCOUNT_EXISTS') { A.created = true; try { A.sim = (await api.action('requestLoginCode', {email: email()})).extra?.simulatedMessage ?? null; } catch { /* Code lässt sich neu anzeigen */ } A.sending = false; busy(false); render({focusTitle: true}); return; }
      fail(error, null);
    }
  };
  const again = async () => {
    busy(true);
    try { A.sim = (await api.action('requestLoginCode', {email: email()})).extra?.simulatedMessage ?? null; A.error = null; }
    catch (error) { A.error = errorText(error); }
    finally { busy(false); render({focus: '#acctcode'}); }
  };
  const confirm = async () => {
    if (A.sending) return;
    const code = digits(A.code);
    A.errors = code.length === 6 ? [] : [{field: 'acctcode', text: 'Der Code hat sechs Ziffern. Er steht oben in der Vorschau der Nachricht.'}];
    A.error = null;
    if (A.errors.length) { render({focus: '[data-fk="pt-errors"]'}); return; }
    A.sending = true; busy(true);
    try {
      await api.session({email: email(), code});
      busy(false); S.acct = null; memo.set('booked', null);
      await afterLogin('Ihr Konto ist angelegt. Ihr Termin steht in Ihrem Bereich.');
    } catch (error) { fail(error, 'Der Code passt nicht. Bitte prüfen Sie ihn oder lassen Sie ihn neu anzeigen.'); }
  };
  const next = upcomingOf(st.appointments ?? [], S.settings?.demoDate ?? '')[0] ?? null;
  const back = () => { S.acct = null; go(next ? {view: 'appointment', id: next.id} : {view: 'home'}); };
  if (A.created) {
    return h('div', {class: 'pt-stack', 'data-fk': 'gz-account-code'},
      pageHead({title: 'Code eingeben', kicker: 'Konto anlegen · Schritt 2 von 2', lead: 'Damit bestätigen Sie, dass die Adresse zu Ihnen gehört.'}),
      formErrors(A.errors),
      A.error ? notice({tone: 'danger', role: 'alert', fk: 'gz-account-error', focusable: true, title: 'Das hat nicht geklappt.', text: A.error}) : null,
      h('form', {class: 'pt-stack', novalidate: true, autocomplete: 'off', onsubmit: e => { e.preventDefault(); confirm(); }},
        A.sim ? simBox(A.sim) : notice({tone: 'info', fk: 'gz-code-missing', title: 'Der Code wird gerade nicht angezeigt.', children: h('div', null, btn({label: 'Code neu anzeigen', fk: 'gz-code-again-top', onClick: again}))}),
        h('div', {class: 'gz-card'}, textField({id: 'acctcode', label: 'Code aus der Nachricht', value: A.code, maxlength: 7, inputmode: 'numeric', error: err('acctcode'), onInput: v => { A.code = v; }, hint: 'Sechs Ziffern.', attrs: {enterSubmits: true}})),
        btn({label: 'Konto bestätigen', variant: 'primary', type: 'submit', block: true, fk: 'gz-account-confirm', disabled: A.sending || null}),
        noCodeHelp(again),
        h('p', null, linkBtn({label: 'Später – zurück zum Termin', fk: 'gz-account-later', onClick: back}))));
  }
  return h('div', {class: 'pt-stack', 'data-fk': 'gz-account'},
    backLink({label: 'Zurück zum Termin', onClick: back}),
    pageHead({title: 'Konto anlegen', kicker: 'Freiwillig · Schritt 1 von 2', lead: 'Mit einem Konto sehen Sie Ihre Termine später ohne Buchungscode. Ein Passwort gibt es nicht.'}),
    formErrors(A.errors),
    A.error ? notice({tone: 'danger', role: 'alert', fk: 'gz-account-error', focusable: true, title: 'Das hat nicht geklappt.', text: A.error}) : null,
    h('form', {class: 'pt-stack', novalidate: true, autocomplete: 'off', onsubmit: e => { e.preventDefault(); create(); }},
      h('div', {class: 'gz-card'},
        textField({id: 'email', label: 'E-Mail-Adresse', type: 'email', inputmode: 'email', value: A.email, error: err('email'), onInput: v => { A.email = v; }, hint: `Bitte eine erfundene Adresse, zum Beispiel name@beispiel.test. ${sendNote()}`, attrs: {enterSubmits: true}}),
        h('label', {class: 'pt-choice pt-choice--unknown'}, h('input', {type: 'checkbox', 'data-fk': 'gz-account-reminders', checked: A.reminders || null, onchange: e => { A.reminders = e.target.checked; }}),
          h('span', null, 'Bitte erinnern Sie mich an Termine', h('span', {class: 'pt-choice-sub'}, 'Freiwillig. Hier nur als Vorschau.')))),
      h('div', {class: 'pt-field', id: 'wrap-privacy', 'data-invalid': err('privacy') ? 'true' : null},
        h('details', {class: 'pt-details'}, h('summary', null, privacy.title ?? 'Was passiert mit meinen Angaben?'), h('p', null, privacy.text)),
        h('label', {class: 'pt-choice'}, h('input', {type: 'checkbox', 'data-fk': 'gz-account-ack', checked: A.ack || null, 'aria-invalid': err('privacy') ? 'true' : null, 'aria-describedby': err('privacy') ? 'privacy-err' : null, onchange: e => { A.ack = e.target.checked; }}),
          h('span', null, 'Ich habe den Hinweis „Was passiert mit meinen Angaben?“ gelesen.')),
        err('privacy') ? h('p', {class: 'pt-field-error', id: 'privacy-err'}, gzIcon('warn'), h('span', null, err('privacy'))) : null),
      btn({label: 'Konto anlegen', variant: 'primary', type: 'submit', block: true, fk: 'gz-account-send', disabled: A.sending || null})));
}

// ---------------------------------------------------------------- Startlinks der Testleitung (#/start/TEST-A, #/start/gast)

let starting = null;
export function renderStartLink(route) {
  const id = String(route.id ?? '');
  const guest = /^gast$/i.test(id);
  const persona = guest ? null : findPersona(personas(), id);
  if (!guest && !persona) return emptyState({heading: 'h1', mark: 'broken', fk: 'gz-start-unknown', title: 'Diesen Startlink kennen wir nicht.', text: 'Bitte prüfen Sie den Link. Die Testperson erreichen Sie über die Startseite (TEST-A).', action: btn({label: 'Zur Startseite', variant: 'primary', onClick: () => go({view: 'home'}, {replace: true})})});
  if (starting !== id) {
    starting = id;
    (async () => {
      // Eine andere offene Person wird zuerst abgemeldet; Entwürfe und Merker dieses Fensters werden geleert.
      try { await api.logout(); } catch { /* ohne Sitzung */ }
      try { sessionStorage.clear(); } catch { /* ohne Speicher */ }
      S.session = null; S.flow = null; S.book = null; S.login = null; S.acct = null; S.find = null;
      try {
        if (persona) await personaSession(persona);
        await hooks.refresh?.();
        starting = null;
        go(persona ? {view: 'area'} : {view: 'home'}, {replace: true});
      } catch (error) {
        starting = null;
        S.startError = errorText(error);
        await hooks.refresh?.({quiet: true});
        go({view: 'login', tab: 'testkonto'}, {replace: true});
      }
    })();
  }
  return h('div', {class: 'pt-stack', 'data-fk': 'gz-start'}, pageHead({title: guest ? 'Die Seite wird vorbereitet' : 'Sie werden angemeldet'}), skeleton(guest ? 'Die Seite wird vorbereitet …' : 'Sie werden angemeldet …'));
}

export {simMessage};
