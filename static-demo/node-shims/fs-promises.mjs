// Statische Demo: Ersatz für node:fs/promises im Browser (nur Namen, die src/ai.mjs importiert; Aufruf ist ein Fehler).
import {unavailable} from './unavailable.mjs';
export const access = unavailable('fs.access');
export const mkdtemp = unavailable('fs.mkdtemp');
export const rm = unavailable('fs.rm');
export const constants = Object.freeze({F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1});
export default {access, mkdtemp, rm, constants};
