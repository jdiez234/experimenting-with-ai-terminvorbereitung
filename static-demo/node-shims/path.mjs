// Statische Demo: Ersatz für node:path im Browser (nur isAbsolute und join, von src/ai.mjs importiert).
export const isAbsolute = value => String(value).startsWith('/');
export const join = (...parts) => parts.filter(part => part !== '').join('/').replace(/\/{2,}/g, '/');
export default {isAbsolute, join};
