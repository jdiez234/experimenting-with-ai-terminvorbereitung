// Runde 12 (Paket S): simulierte, passwortlose Konten der Patientenseite, Einmalcodes und Buchungscodes (Vertrag: docs/API.md
// „Ergänzung Runde 12: Patientenreisen“). Nur Server. Es wird nie etwas versendet: Codes erscheinen als simulierte Nachricht auf dem
// Bildschirm. Kein Passwort. Im Zustand liegen nur Hashes der Codes; Klartext steht in der eigenen Nachricht der Person (messages[].code).
import {createHash, randomInt, timingSafeEqual} from 'node:crypto';
import {isEmail} from './portal.mjs';

export const MANAGE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const MANAGE_LENGTH = 8;
export const MAX_CODE_INPUT = 20;
export const MAX_ATTEMPTS = 5;
export const LOCK_MINUTES = 10;
export const LOGIN_CODE_MINUTES = 10;

const sha = value => createHash('sha256').update(String(value)).digest('hex');
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const plusMinutes = (at, minutes) => new Date(Date.parse(at) + minutes * 60_000).toISOString();

// ---------------------------------------------------------------- Buchungscode (Gast-Wiederzugang)

export function newManageCode() {
  let out = '';
  for (let i = 0; i < MANAGE_LENGTH; i++) out += MANAGE_ALPHABET[randomInt(MANAGE_ALPHABET.length)];
  return out;
}
export const formatManageCode = code => `${code.slice(0, 4)}-${code.slice(4)}`;
// Eingabe ohne Beachtung von Groß-/Kleinschreibung, Leerzeichen und Bindestrichen; ungültige Form → ''.
export function normalizeManageCode(value) {
  if (typeof value !== 'string' || value.length > MAX_CODE_INPUT) return '';
  const code = value.toUpperCase().replace(/[\s-]/g, '');
  return code.length === MANAGE_LENGTH && [...code].every(ch => MANAGE_ALPHABET.includes(ch)) ? code : '';
}
export const manageHash = code => sha(`manage:${code}`);
// Neuer, im Stand eindeutiger Code für einen Termin; Ergebnis im Anzeigeformat XXXX-XXXX. Am Termin liegt nur der Hash.
export function assignManageCode(s, appointment) {
  let code;
  do { code = newManageCode(); } while ((s.appointments ?? []).some(a => a.manageCodeHash === manageHash(code)));
  appointment.manageCodeHash = manageHash(code);
  delete appointment.manageFailed;
  delete appointment.manageLock;
  return formatManageCode(code);
}

// Prüfschleife 1 (RP1-6): Code gleicher Form, der nie passt (Antwort ohne Treffer bei „Code erneut zusenden“).
export function decoyManageCode(s) {
  let code;
  do { code = newManageCode(); } while ((s.appointments ?? []).some(a => a.manageCodeHash === manageHash(code)));
  return formatManageCode(code);
}
const invalid = (changed = false) => ({ok: false, status: 401, code: 'CODE_INVALID', changed,
  message: 'Code oder Geburtsdatum passen nicht. Bitte prüfen Sie beide Angaben.'});
const locked = () => ({ok: false, status: 429, code: 'CODE_LOCKED', changed: false,
  message: `Zu viele Versuche. Bitte warten Sie ${LOCK_MINUTES} Minuten oder wenden Sie sich an die Testleitung.`});

// Gast-Wiederzugang: Buchungscode + Geburtsdatum der Person, für die der Termin ist. Ändert s nur bei Fehlversuchen (Zähler, Sperre).
// Der Code öffnet nur Fälle aus dem Portal (Platzhalter bzw. daraus angelegte Fälle), nie eine Bestandsakte.
export function loginWithManageCode(s, payload, at) {
  const code = normalizeManageCode(payload?.code);
  const birthDate = typeof payload?.birthDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.birthDate) ? payload.birthDate : null;
  if (!code) return invalid();
  const hash = manageHash(code);
  const appointment = (s.appointments ?? []).find(a => same(a.manageCodeHash, hash));
  if (!appointment) return invalid();
  if (appointment.manageLock && appointment.manageLock.until > at) return locked();
  const patient = (s.patients ?? []).find(p => p.id === appointment.patientId);
  if (birthDate && patient && patient.source === 'portal' && patient.birthDate === birthDate) {
    const changed = Boolean(appointment.manageFailed || appointment.manageLock);
    delete appointment.manageFailed;
    delete appointment.manageLock;
    return {ok: true, changed, patientId: patient.id, appointmentId: appointment.id, kind: 'guest'};
  }
  appointment.manageFailed = (appointment.manageFailed ?? 0) + 1;
  if (appointment.manageFailed >= MAX_ATTEMPTS) { appointment.manageLock = {until: plusMinutes(at, LOCK_MINUTES)}; appointment.manageFailed = 0; }
  return invalid(true);
}

// ---------------------------------------------------------------- Konto und Einmalcode

export const normalizeEmail = value => (typeof value === 'string' ? value.trim().toLowerCase() : '');
export const validEmail = value => isEmail(normalizeEmail(value));
export const newLoginCode = () => String(randomInt(1_000_000)).padStart(6, '0');
const loginHash = (accountId, code) => sha(`login:${accountId}:${code}`);
export const accountByEmail = (s, email) => (s.accounts ?? []).find(a => a.email === normalizeEmail(email)) ?? null;
export const accountOfPatient = (s, patientId) => (s.accounts ?? []).find(a => a.patientId === patientId) ?? null;

// Neuer Einmalcode für ein Konto (ersetzt den alten). Ergebnis {code, expiresAt}.
export function issueLoginCode(account, at) {
  const code = newLoginCode();
  account.login = {codeHash: loginHash(account.id, code), expiresAt: plusMinutes(at, LOGIN_CODE_MINUTES), attempts: 0};
  return {code, expiresAt: account.login.expiresAt};
}
// Code, der nie passt (Adresse ohne Konto): gleiche Form der Antwort, keine Auskunft über die Existenz.
export const decoyLoginCode = at => ({code: newLoginCode(), expiresAt: plusMinutes(at, LOGIN_CODE_MINUTES)});

export function loginWithEmailCode(s, payload, at) {
  const fail = (changed = false) => ({ok: false, status: 401, code: 'CODE_INVALID', changed, message: 'Der Code passt nicht oder ist abgelaufen. Bitte fordern Sie einen neuen Code an.'});
  const email = normalizeEmail(payload?.email);
  const code = typeof payload?.code === 'string' ? payload.code.replace(/\s/g, '') : '';
  if (!isEmail(email) || !/^\d{6}$/.test(code)) return fail();
  const account = accountByEmail(s, email);
  if (!account || !account.login) return fail();
  if (account.login.attempts >= MAX_ATTEMPTS) return {ok: false, status: 429, code: 'CODE_LOCKED', changed: false, message: 'Zu viele Versuche. Bitte fordern Sie einen neuen Code an.'};
  if (account.login.expiresAt <= at) { account.login = null; return fail(true); }
  if (!same(account.login.codeHash, loginHash(account.id, code))) { account.login.attempts += 1; return fail(true); }
  if (!(s.patients ?? []).some(p => p.id === account.patientId)) return fail();
  account.login = null;
  account.verified = true;
  account.lastLoginAt = at;
  return {ok: true, changed: true, patientId: account.patientId, accountId: account.id, kind: 'account'};
}

// Sicht für die Patientin (ohne Code-Hashes).
export const accountView = account => (account ? {id: account.id, email: account.email, createdAt: account.createdAt, verified: Boolean(account.verified), consents: structuredClone(account.consents ?? {})} : null);
