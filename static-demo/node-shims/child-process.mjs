// Statische Demo: Ersatz für node:child_process im Browser (nur spawn, von src/ai.mjs importiert; Aufruf ist ein Fehler).
import {unavailable} from './unavailable.mjs';
export const spawn = unavailable('child_process.spawn');
export default {spawn};
