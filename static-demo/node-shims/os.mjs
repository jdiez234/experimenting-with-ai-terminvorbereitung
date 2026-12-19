// Statische Demo: Ersatz für node:os im Browser (nur tmpdir, von src/ai.mjs importiert; Aufruf ist ein Fehler).
import {unavailable} from './unavailable.mjs';
export const tmpdir = unavailable('os.tmpdir');
export default {tmpdir};
