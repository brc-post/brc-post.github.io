// BRC Mail's encryption: sessions whose keys change with every message.
//
//   Starting a session   X3DH, the way Signal publishes it, plus an ML-KEM-768 secret mixed in
//                        (as in Signal's PQXDH), so mail recorded today can't be opened later
//                        by a quantum computer that breaks X25519 alone.
//   Every message after  the Double Ratchet: each message has its own key, used once and erased.
//   The envelope         an outer layer to the reader's device, from a throwaway key. The relay
//                        sees which mailbox a message is for and roughly how big it is, not who sent it.
//
// Written from Signal's public specifications with the audited noble libraries. None of
// Signal's own (AGPL) code is used. Independent review of THIS file is still to be done.
import { sha256 } from '@noble/hashes/sha2';
import { hkdf } from '@noble/hashes/hkdf';
import { hmac } from '@noble/hashes/hmac';
import { x25519 } from '@noble/curves/ed25519';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { ml_kem768 } from '@noble/post-quantum/ml-kem';
import { utf8, fromUtf8, concat, hex, unhex, b64, unb64, random, signRecord, openRecord, isDevice, isAddress } from './wire.js';

const MAX_SKIP = 500;       // messages missing in a row before a session is refused
const MAX_KEPT = 1500;      // keys kept for messages still on their way

function dh(secret, pub) {
  const out = x25519.getSharedSecret(secret, pub); // throws on an all-zero result
  return out;
}
const pair = () => { const s = x25519.utils.randomPrivateKey(); return { s, p: x25519.getPublicKey(s) }; };
const store = (k) => ({ s: b64(k.s), p: b64(k.p) });
const load = (k) => ({ s: unb64(k.s, 32), p: unb64(k.p, 32) });

// ---------------------------------------------------------------------------
// One device's keys
// ---------------------------------------------------------------------------
export function newDevice(wallet, now) {
  const me = { a: wallet.address, d: hex(random(8)), ik: store(pair()), signed: [], one: {}, nextId: 1, made: now };
  rotateSigned(me, now);
  addOneTime(me, 50);
  return me;
}
export function rotateSigned(me, now) {
  const kem = ml_kem768.keygen();
  me.signed.unshift({ id: me.nextId++, k: store(pair()), kem: { s: b64(kem.secretKey), p: b64(kem.publicKey) }, ts: now });
  // Mail waits up to 30 days, so older keys are kept a little longer than that and then erased.
  me.signed = me.signed.filter((k, i) => i === 0 || now - k.ts < 45 * 86400000);
}
export function addOneTime(me, n) {
  const out = [];
  for (let i = 0; i < n; i++) { const id = me.nextId++, k = pair(); me.one[id] = store(k); out.push([id, b64(k.p)]); }
  return out;
}
export const oneTimePublic = (me) => Object.entries(me.one).map(([id, k]) => [Number(id), k.p]);
export const deviceRecord = (me, wallet, now) => signRecord('device', { a: me.a, d: me.d, ik: me.ik.p, id: me.signed[0].id, spk: me.signed[0].k.p, kem: me.signed[0].kem.p, ts: now }, wallet);
export const deviceCert = (me, wallet) => signRecord('cert', { a: me.a, d: me.d, ik: me.ik.p }, wallet);
export function readDevice(rec, address) {
  const o = openRecord('device', rec, address);
  try {
    if (!o || !isDevice(o.d) || !Number.isInteger(o.id)) return null;
    unb64(o.ik, 32); unb64(o.spk, 32); unb64(o.kem, 1184);
    return o;
  } catch { return null; }
}

// ---------------------------------------------------------------------------
// Starting a session
// ---------------------------------------------------------------------------
const both = (a, ika, b, ikb) => concat(unhex(a, 32), ika, unhex(b, 32), ikb);
function firstKey(parts, ad, transcript) {
  return hkdf(sha256, concat(new Uint8Array(32).fill(0xff), ...parts), new Uint8Array(32), concat(utf8('BRC Mail v1 session'), sha256(concat(ad, ...transcript))), 32);
}
function kdfRoot(rk, secret) { const o = hkdf(sha256, secret, rk, utf8('BRC Mail v1 ratchet'), 64); return [o.slice(0, 32), o.slice(32)]; }
function kdfChain(ck) { return [hmac(sha256, ck, Uint8Array.of(2)), hmac(sha256, ck, Uint8Array.of(1))]; }

/** `dev` is the reader's checked device record, `one` an optional one-time key [id, key]. */
export function startSession(me, cert, address, dev, one) {
  const ek = pair(), ik = load(me.ik);
  const ikB = unb64(dev.ik, 32), spkB = unb64(dev.spk, 32), kemB = unb64(dev.kem, 1184);
  const opkB = one ? unb64(one[1], 32) : null;
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(kemB);
  const parts = [dh(ik.s, spkB), dh(ek.s, ikB), dh(ek.s, spkB)];
  if (opkB) parts.push(dh(ek.s, opkB));
  parts.push(sharedSecret);
  const ad = both(me.a, ik.p, address, ikB);
  const sk = firstKey(parts, ad, [ek.p, spkB, opkB || new Uint8Array(0), kemB, cipherText]);
  const sid = hex(sha256(concat(utf8('BRC Mail v1 id'), ek.p, spkB, cipherText)).slice(0, 16));
  const mine = pair();
  const [rk, cks] = kdfRoot(sk, dh(mine.s, spkB));
  return {
    sid, ad: b64(ad), rk: b64(rk), dhs: store(mine), dhr: dev.spk, cks: b64(cks), ckr: null, ns: 0, nr: 0, pn: 0, kept: {}, order: [],
    // Sent along with every message until they answer, in case the first ones go missing.
    hello: { cert, ek: b64(ek.p), id: dev.id, one: one ? one[0] : null, kct: b64(cipherText) },
  };
}
/** The reader's side. Returns { session, address, device, usedOne } or throws. */
function answerSession(me, head) {
  const x = head.x;
  const cert = openRecord('cert', x.cert, head.a);
  if (!cert || cert.d !== head.d) throw new Error('sender not proven');
  const ikA = unb64(cert.ik, 32), ekA = unb64(x.ek, 32), kct = unb64(x.kct, 1088);
  const sp = me.signed.find((k) => k.id === x.id);
  if (!sp) throw new Error('key expired');
  let opk = null;
  if (x.one != null) { if (!Object.hasOwn(me.one, x.one)) throw new Error('one-time key already used'); opk = load(me.one[x.one]); }
  const spk = load(sp.k), ik = load(me.ik), kemP = unb64(sp.kem.p, 1184);
  const parts = [dh(spk.s, ikA), dh(ik.s, ekA), dh(spk.s, ekA)];
  if (opk) parts.push(dh(opk.s, ekA));
  parts.push(ml_kem768.decapsulate(kct, unb64(sp.kem.s)));
  const ad = both(head.a, ikA, me.a, ik.p);
  const sk = firstKey(parts, ad, [ekA, spk.p, opk ? opk.p : new Uint8Array(0), kemP, kct]);
  const sid = hex(sha256(concat(utf8('BRC Mail v1 id'), ekA, spk.p, kct)).slice(0, 16));
  if (sid !== head.s) throw new Error('session mismatch');
  return { sid, ad: b64(ad), rk: b64(sk), dhs: store(spk), dhr: null, cks: null, ckr: null, ns: 0, nr: 0, pn: 0, kept: {}, order: [], hello: null, ikA: cert.ik };
}

// ---------------------------------------------------------------------------
// The Double Ratchet
// ---------------------------------------------------------------------------
function sealWith(mk, ad, plain) {
  const o = hkdf(sha256, mk, new Uint8Array(32), utf8('BRC Mail v1 message'), 56);
  return xchacha20poly1305(o.slice(0, 32), o.slice(32), ad).encrypt(plain);
}
function openWith(mk, ad, box) {
  const o = hkdf(sha256, mk, new Uint8Array(32), utf8('BRC Mail v1 message'), 56);
  return xchacha20poly1305(o.slice(0, 32), o.slice(32), ad).decrypt(box);
}
const headAd = (s, h) => concat(unb64(s.ad), utf8(`${h.s}|${h.r}|${h.n}|${h.pn}`));

/** Encrypts one message; changes the session `s`. */
export function ratchetSend(s, plain) {
  const [ck, mk] = kdfChain(unb64(s.cks));
  const h = { s: s.sid, r: s.dhs.p, n: s.ns, pn: s.pn };
  const box = sealWith(mk, headAd(s, h), plain);
  s.cks = b64(ck); s.ns++;
  return { h, box };
}
function skipTo(s, until) {
  if (until - s.nr > MAX_SKIP) throw new Error('too many missing messages');
  while (s.ckr && s.nr < until) {
    const [ck, mk] = kdfChain(unb64(s.ckr));
    const k = `${s.dhr}|${s.nr}`;
    s.kept[k] = b64(mk); s.order.push(k);
    if (s.order.length > MAX_KEPT) delete s.kept[s.order.shift()];
    s.ckr = b64(ck); s.nr++;
  }
}
/** Decrypts one message. Works on a copy: returns the changed session only if it opened. */
export function ratchetOpen(session, h, box) {
  const s = structuredClone(session);
  if (![h.n, h.pn].every((x) => Number.isInteger(x) && x >= 0) || typeof h.r !== 'string') throw new Error('bad header');
  unb64(h.r, 32);
  const ad = headAd(s, h), key = `${h.r}|${h.n}`;
  if (Object.hasOwn(s.kept, key)) {
    const plain = openWith(unb64(s.kept[key]), ad, box);
    delete s.kept[key]; s.order = s.order.filter((k) => k !== key);
    return { s, plain };
  }
  if (h.r !== s.dhr) {
    if (s.dhr !== null) skipTo(s, h.pn);
    s.pn = s.ns; s.ns = 0; s.nr = 0; s.dhr = h.r;
    const theirs = unb64(h.r, 32);
    let [rk, ckr] = kdfRoot(unb64(s.rk), dh(unb64(s.dhs.s), theirs));
    const next = pair();
    s.dhs = store(next); s.ckr = b64(ckr);
    const [rk2, cks] = kdfRoot(rk, dh(next.s, theirs));
    s.rk = b64(rk2); s.cks = b64(cks);
  }
  if (h.n < s.nr) throw new Error('already opened');
  skipTo(s, h.n);
  const [ck, mk] = kdfChain(unb64(s.ckr));
  const plain = openWith(mk, ad, box);
  s.ckr = b64(ck); s.nr++;
  s.hello = null; // they have the session: no need to keep introducing ourselves
  return { s, plain };
}

// ---------------------------------------------------------------------------
// The envelope: hides the sender and rounds the size
// ---------------------------------------------------------------------------
export function paddedLength(n) {
  if (n <= 1000) return 1000;
  const e = Math.floor(Math.log2(n)), step = 2 ** Math.max(6, e - 3); // at most 12% bigger
  return Math.ceil(n / step) * step;
}
const envKey = (eph, ik, shared) => hkdf(sha256, shared, concat(eph, ik), utf8('BRC Mail v1 envelope'), 56);
export function sealEnvelope(deviceKey, head, box) {
  const ik = unb64(deviceKey, 32), eph = pair();
  const h = utf8(JSON.stringify(head));
  const n = 8 + h.length + box.length, inner = new Uint8Array(paddedLength(n)), dv = new DataView(inner.buffer);
  dv.setUint32(0, h.length); dv.setUint32(4, box.length);
  inner.set(h, 8); inner.set(box, 8 + h.length);
  const o = envKey(eph.p, ik, dh(eph.s, ik));
  return concat(Uint8Array.of(1), eph.p, xchacha20poly1305(o.slice(0, 32), o.slice(32)).encrypt(inner));
}
export function openEnvelope(me, bytes) {
  if (bytes.length < 60 || bytes[0] !== 1) throw new Error('unknown kind of message');
  const eph = bytes.slice(1, 33), ik = load(me.ik);
  const o = envKey(eph, ik.p, dh(ik.s, eph));
  const inner = xchacha20poly1305(o.slice(0, 32), o.slice(32)).decrypt(bytes.slice(33)), dv = new DataView(inner.buffer, inner.byteOffset);
  const a = dv.getUint32(0), b = dv.getUint32(4);
  if (a + b + 8 > inner.length) throw new Error('damaged message');
  const head = JSON.parse(fromUtf8(inner.slice(8, 8 + a)));
  if (!isAddress(head.a) || !isDevice(head.d)) throw new Error('damaged message');
  return { head, box: inner.slice(8 + a, 8 + a + b) };
}

/** Encrypt `payload` (an object) on session `s` for a device whose identity key is `ik`. */
export function encryptTo(me, s, ik, payload) {
  const { h, box } = ratchetSend(s, utf8(JSON.stringify(payload)));
  const head = { a: me.a, d: me.d, ...h };
  if (s.hello) head.x = s.hello;
  return sealEnvelope(ik, head, box);
}
/** `sessions` are those kept with the sender's device. Returns the opened payload and what to save. */
export function decryptFrom(me, sessions, head, box) {
  let s = sessions.find((x) => x.sid === head.s), fresh = false, usedOne = null;
  if (!s) {
    if (!head.x) throw new Error('no session');
    s = answerSession(me, head); fresh = true; usedOne = head.x.one;
  }
  const r = ratchetOpen(s, head, box);
  return { payload: JSON.parse(fromUtf8(r.plain)), session: r.s, fresh, usedOne };
}

// ---------------------------------------------------------------------------
// Files, and everything kept on this device
// ---------------------------------------------------------------------------
export function sealBytes(key, plain) { const n = random(24); return concat(n, xchacha20poly1305(key, n).encrypt(plain)); }
export function openBytes(key, box) { return xchacha20poly1305(key, box.slice(0, 24)).decrypt(box.slice(24)); }
export function sealFile(bytes) {
  const key = random(32), padded = new Uint8Array(paddedLength(bytes.length + 4));
  new DataView(padded.buffer).setUint32(0, bytes.length);
  padded.set(bytes, 4);
  const box = sealBytes(key, padded);
  return { key: b64(key), box, h: hex(sha256(box)) };
}
export function openFile(key, h, box) {
  if (hex(sha256(box)) !== h) throw new Error('This file was changed on the way.');
  const p = openBytes(unb64(key, 32), box), n = new DataView(p.buffer, p.byteOffset).getUint32(0);
  if (n > p.length - 4) throw new Error('damaged file');
  return p.slice(4, 4 + n);
}
export const storageKey = (wallet) => hkdf(sha256, wallet.privateKey, utf8('brc-post:mail'), utf8('BRC Mail v1 storage'), 32);
export const backupKey = (wallet, salt) => hkdf(sha256, wallet.privateKey, salt, utf8('BRC Mail v1 backup'), 32);
/** The part of a mailbox's address people can read to each other: 66 bits, stretched 4,096 times. */
export function spokenHash(address) {
  let h = sha256(concat(utf8('BRC Mail v1 words'), unhex(address, 32)));
  for (let i = 0; i < 4096; i++) h = sha256(concat(h, unhex(address, 32)));
  return h;
}
export { ml_kem768 };
