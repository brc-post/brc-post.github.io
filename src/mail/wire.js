// BRC Mail: what the page and the relay both need to agree on.
// Encodings, signed records, request signatures and stamps. No storage, no network.
import { sha256 } from '@noble/hashes/sha2';
import { ed25519 } from '@noble/curves/ed25519';
import { sandglassHash } from './sandglass.js';

const te = new TextEncoder();
export const utf8 = (s) => te.encode(s);
export const fromUtf8 = (b) => new TextDecoder('utf-8', { fatal: true }).decode(b);
export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
export function hex(b) { let s = ''; for (const x of b) s += x.toString(16).padStart(2, '0'); return s; }
export function unhex(s, len) {
  if (typeof s !== 'string' || !/^(?:[0-9a-f]{2})*$/.test(s) || (len != null && s.length !== len * 2)) throw new Error('bad hex');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}
export function b64(b) {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}
export function unb64(s, len) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) throw new Error('bad base64');
  const t = atob(s), out = new Uint8Array(t.length);
  for (let i = 0; i < t.length; i++) out[i] = t.charCodeAt(i);
  if (len != null && out.length !== len) throw new Error('wrong length');
  return out;
}
export function random(n) { const b = new Uint8Array(n); globalThis.crypto.getRandomValues(b); return b; }
export const isAddress = (a) => typeof a === 'string' && /^[0-9a-f]{64}$/.test(a);
export const isDevice = (d) => typeof d === 'string' && /^[0-9a-f]{16}$/.test(d);
export const isId = (d) => typeof d === 'string' && /^[0-9a-f]{32}$/.test(d);

// ---------------------------------------------------------------------------
// Signed records. The exact text that was signed travels with its signature, so
// there is never a question of how to write the same thing out again.
// ---------------------------------------------------------------------------
const recordBytes = (kind, body) => utf8(`BRC Mail v1 ${kind}\n${body}`);
export function signRecord(kind, obj, wallet) {
  const b = JSON.stringify(obj);
  return { b, s: b64(ed25519.sign(recordBytes(kind, b), wallet.privateKey)) };
}
/** Returns the record's contents, or null unless `address` really signed it. */
export function openRecord(kind, rec, address) {
  try {
    if (!rec || typeof rec.b !== 'string' || rec.b.length > 8000 || !isAddress(address)) return null;
    if (!ed25519.verify(unb64(rec.s, 64), recordBytes(kind, rec.b), unhex(address), { zip215: false })) return null;
    const o = JSON.parse(rec.b);
    return o && typeof o === 'object' && o.a === address ? o : null;
  } catch { return null; }
}

// ---------------------------------------------------------------------------
// Requests only the mailbox's owner may make (read, delete, change settings).
// ---------------------------------------------------------------------------
export const AUTH_WINDOW = 5 * 60 * 1000;
const authBytes = (method, host, path, ts, body) => utf8(['BRC Mail v1 request', method, host, path, ts, hex(sha256(body || new Uint8Array(0)))].join('\n'));
export const signRequest = (wallet, method, host, path, body, ts) => `${ts}.${b64(ed25519.sign(authBytes(method, host, path, ts, body), wallet.privateKey))}`;
export function checkRequest(address, header, method, host, path, body, now) {
  try {
    const m = /^(\d{13})\.([A-Za-z0-9+/=]{88})$/.exec(header || '');
    if (!m) return 'unsigned';
    if (Math.abs(now - Number(m[1])) > AUTH_WINDOW) return 'clock';
    return ed25519.verify(unb64(m[2], 64), authBytes(method, host, path, Number(m[1]), body), unhex(address), { zip215: false }) ? 'ok' : 'signature';
  } catch { return 'signature'; }
}

// ---------------------------------------------------------------------------
// Stamps: a little mining work tied to one message to one mailbox on one day.
// A stamp is four small proofs rather than one, so the wait is much more even.
// ---------------------------------------------------------------------------
export const PROOFS = 4;
export const PRICE = { light: 1000, standard: 4000, strong: 20000 };
export const REGISTER_PRICE = 300;
export const MAX_PRICE = 100000;
const STAMP_TAG = utf8('brc-post-stamp-v1');
export const today = (now) => Math.floor(now / 86400000);
export const stampLimit = (price) => (2 ** 48 * PROOFS) / Math.max(PROOFS, price);
export function stampInput(to, root, day, proof, nonce) {
  const tail = new Uint8Array(4 + 1 + 8), dv = new DataView(tail.buffer);
  dv.setUint32(0, day); dv.setUint8(4, proof);
  tail.set(nonce, 5);
  return concat(STAMP_TAG, unhex(to, 32), root, tail);
}
export const stampValue = (digest) => { let v = 0; for (let i = 0; i < 6; i++) v = v * 256 + digest[i]; return v; };
/** One fingerprint for all the copies of a message (one per device). */
export const messageRoot = (items) => sha256(concat(utf8('BRC Mail v1 root'), ...items.map((it) => concat(unhex(it.d, 8), sha256(typeof it.e === 'string' ? unb64(it.e) : it.e)))));
export const rootFromHashes = (list) => sha256(concat(utf8('BRC Mail v1 root'), ...list.map(([d, h]) => concat(unhex(d, 8), unhex(h, 32)))));
export function checkStamp(stamp, to, root, price, now, { days = 1 } = {}) {
  try {
    if (!stamp || !Number.isInteger(stamp.day) || !Array.isArray(stamp.n) || stamp.n.length !== PROOFS) return false;
    const age = today(now) - stamp.day;
    if (age < -1 || age > days) return false;
    const limit = stampLimit(price);
    for (let i = 0; i < PROOFS; i++) if (!(stampValue(sandglassHash(stampInput(to, root, stamp.day, i, unhex(stamp.n[i], 8)))) < limit)) return false;
    return true;
  } catch { return false; }
}
/** Mines one of the four proofs; `more()` returns false to stop early. Used by the page's workers and by tests. */
export function mineProof(to, root, day, proof, price, start = random(4), more = null) {
  const nonce = new Uint8Array(8), dv = new DataView(nonce.buffer), limit = stampLimit(price);
  nonce.set(start, 0);
  for (let i = 0; ; i++) {
    dv.setUint32(4, i);
    if (stampValue(sandglassHash(stampInput(to, root, day, proof, nonce))) < limit) return hex(nonce);
    if (more && !more(i + 1)) return null;
  }
}
export const mineStamp = (to, root, price, now) => { const day = today(now); return { day, n: [0, 1, 2, 3].map((i) => mineProof(to, root, day, i, price)) }; };

// ---------------------------------------------------------------------------
// @names. Two names that look alike count as the same name, so nobody can take
// "paypa1" once "paypal" is gone.
// ---------------------------------------------------------------------------
export const NAME_RULE = /^[a-z][a-z0-9_]{2,19}$/;
export function nameSkeleton(name) {
  return name.replace(/_/g, '').replace(/rn/g, 'm').replace(/vv/g, 'w').replace(/[1li]/g, 'i').replace(/0/g, 'o').replace(/5/g, 's').replace(/8/g, 'b').replace(/2/g, 'z');
}
const HELD = ['admin', 'administrator', 'browsercoin', 'brc', 'brcworks', 'brcpost', 'brcmail', 'brcvault', 'brcpulse', 'swompy', 'support', 'help', 'helpdesk', 'official', 'security', 'postmaster', 'abuse', 'root', 'system', 'mail', 'relay', 'giveaway', 'cryptec', 'tabpool', 'fulgurpool', 'moderator', 'staff', 'team', 'anthropic', 'claude'].map(nameSkeleton);
export const nameAllowed = (n) => NAME_RULE.test(n) && !HELD.includes(nameSkeleton(n)) && !/^brc_?(works|post|mail|vault|pulse|support|admin|help|team)/.test(n);

export const LIMITS = Object.freeze({
  devices: 5, envelope: 180 * 1024, items: 5, queue: 2000, queueBytes: 25 * 1024 * 1024,
  blob: 10 * 1024 * 1024, blobs: 250 * 1024 * 1024, keepDays: 30, prekeys: 60, passes: 60,
});
