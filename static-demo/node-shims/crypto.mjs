// Statische Demo: Ersatz für node:crypto im Browser (Import-Map der Seiten in site/). Nur die Funktionen, die die Module aus src/
// tatsächlich verwenden: createHash('sha256') synchron (die Domänenlogik ist synchron, Web Crypto digest wäre asynchron), randomBytes,
// randomInt, randomUUID (Web Crypto getRandomValues/randomUUID) und timingSafeEqual. In Node gilt immer das echte node:crypto.

const enc = new TextEncoder();
const toBytes = data => {
  if (typeof data === 'string') return enc.encode(data);
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  throw new TypeError('Daten müssen Text oder Bytes sein.');
};

// ---------------------------------------------------------------- SHA-256 (FIPS 180-4), reines JavaScript
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);
export function sha256(input) {
  const bytes = toBytes(input);
  const bitLength = bytes.length * 8;
  const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(padded.length - 4, bitLength >>> 0);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i++) W[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = W[i - 15], b = W[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, H[i]);
  return out;
}

// ---------------------------------------------------------------- Kodierungen wie Buffer#toString
const hex = bytes => Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('');
const base64 = bytes => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};
function encode(bytes, encoding) {
  if (encoding === 'hex') return hex(bytes);
  if (encoding === 'base64') return base64(bytes);
  if (encoding === 'base64url') return base64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  throw new TypeError(`Kodierung ${encoding} wird in der statischen Demo nicht unterstützt.`);
}
// Bytes mit toString(kodierung) wie ein Buffer (randomBytes(24).toString('base64url')).
class Bytes extends Uint8Array {
  toString(encoding) { return encoding === undefined || encoding === 'utf8' ? new TextDecoder().decode(this) : encode(this, encoding); }
}

export function createHash(algorithm) {
  if (String(algorithm).toLowerCase() !== 'sha256') throw new Error(`Hashverfahren ${algorithm} gibt es in der statischen Demo nicht (nur sha256).`);
  const parts = [];
  let done = false;
  return {
    update(data) { if (done) throw new Error('Digest already called'); parts.push(toBytes(data)); return this; },
    digest(encoding) {
      if (done) throw new Error('Digest already called');
      done = true;
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) { all.set(p, at); at += p.length; }
      const out = sha256(all);
      return encoding === undefined ? new Bytes(out) : encode(out, encoding);
    }
  };
}

const webCrypto = () => {
  const c = globalThis.crypto;
  if (!c?.getRandomValues) throw new Error('Web Crypto fehlt in diesem Browser.');
  return c;
};
export function randomBytes(size) {
  const out = new Bytes(size);
  for (let i = 0; i < size; i += 65536) webCrypto().getRandomValues(out.subarray(i, Math.min(size, i + 65536)));
  return out;
}
// randomInt(max) bzw. randomInt(min, max): gleichverteilt in [min, max) ohne Modulo-Verzerrung.
export function randomInt(min, max) {
  if (max === undefined) { max = min; min = 0; }
  const range = max - min;
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || range <= 0 || range > 0x100000000) throw new RangeError('randomInt: ungültiger Bereich');
  const limit = Math.floor(0x100000000 / range) * range;
  const buf = new Uint32Array(1);
  for (;;) {
    webCrypto().getRandomValues(buf);
    if (buf[0] < limit) return min + (buf[0] % range);
  }
}
export function randomUUID() {
  const c = webCrypto();
  if (typeof c.randomUUID === 'function') return c.randomUUID();
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = hex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export function timingSafeEqual(a, b) {
  const x = toBytes(a), y = toBytes(b);
  if (x.length !== y.length) throw new RangeError('Input buffers must have the same byte length');
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

// src/accounts.mjs und src/portal-actions.mjs vergleichen Hashwerte mit timingSafeEqual(Buffer.from(a), Buffer.from(b)). Im Browser gibt es kein
// Buffer; ein kleines Buffer.from (Text → Bytes) genügt dafür. Nur gesetzt, wenn es kein Buffer gibt (also nie in Node).
if (typeof globalThis.Buffer === 'undefined') {
  Object.defineProperty(globalThis, 'Buffer', {value: Object.freeze({from: value => new Bytes(toBytes(typeof value === 'string' ? value : value))}), configurable: true, writable: true, enumerable: false});
}

export default {createHash, randomBytes, randomInt, randomUUID, timingSafeEqual};
