// Letters locked with secret words, and links that carry a letter. Pure functions, no page code.
//
// A words letter is for someone with no mailbox: the sender sends the link one way and says five
// words another way. The words are made here, never chosen by a person, so they can't be weak:
// five words from the 2,048-word BIP39 English list are 55 bits, and every guess costs a scrypt
// run of 128 MiB (the same setting as BRC Vault's backups).
//
//   payload    = version(1) | logN(1) | salt(16) | nonce(24) | ciphertext
//   key        = scrypt(words joined by single spaces, salt, N = 2^logN, r = 8, p = 1, 32 bytes)
//   ciphertext = XChaCha20-Poly1305(key, nonce, body), with "BRCWORDS1" | version | logN | salt as
//                associated data
//   body       = text length (2 bytes, big-endian) | text (UTF-8) | zeros up to a multiple of 64
//
// Links carry the payload after the #, which a browser never sends to any server:
//   #words=<base64url payload>     a words letter
//   #letter=<base64url address(32) | sealed payload>   a letter sealed to a mailbox
//   #signed=<base64url UTF-8>      a signed message

import { scryptAsync } from '@noble/hashes/scrypt';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { wordlist } from '@scure/bip39/wordlists/english';
import { hasHiddenCharacters, MAX_SEALED_BYTES, parseSealed } from './seal-core.js';
import { bytesToHex, hexToBytes } from './vault-core.js';

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });
const VERSION = 1;
const LOG_N = 17;
const SALT = 16;
const NONCE = 24;
const PAD = 64;
const HEAD = 2 + SALT + NONCE;
export const WORDS = 5;
export const WORDS_BEGIN = '-----BEGIN BRC WORDS LETTER-----';
export const WORDS_END = '-----END BRC WORDS LETTER-----';
export const SITE = 'https://brc-post.github.io/';
const SEALED_BEGIN = '-----BEGIN BRC SEALED NOTE-----';
const SEALED_END = '-----END BRC SEALED NOTE-----';
const KNOWN = new Set(wordlist);

export function toBase64Url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text) {
  const t = String(text).replace(/\s+/g, '');
  if (!t || !/^[A-Za-z0-9_-]+$/.test(t) || t.length % 4 === 1) throw new Error('This link is damaged. Ask for it again, and copy all of it.');
  let bin;
  try { bin = atob(t.replace(/-/g, '+').replace(/_/g, '/')); } catch { throw new Error('This link is damaged. Ask for it again, and copy all of it.'); }
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Five random words. 2,048 divides 65,536 exactly, so every word is equally likely. */
export function makeWords(n = WORDS) {
  const r = new Uint16Array(n);
  crypto.getRandomValues(r);
  const out = [...r].map((x) => wordlist[x % 2048]);
  r.fill(0);
  return out;
}

/** Words as someone typed them: capitals, commas, dashes and extra spaces don't matter. */
export function readWords(text) {
  return String(text).normalize('NFKC').toLowerCase().split(/[^a-z]+/).filter(Boolean);
}

/** What's wrong with the typed words, in plain English, or '' if they could be right. */
export function wordsProblem(words) {
  if (words.length !== WORDS) return `There should be ${WORDS} words. You typed ${words.length}.`;
  const i = words.findIndex((w) => !KNOWN.has(w));
  return i < 0 ? '' : `Word ${i + 1} isn't one BRC Post uses. Check its spelling.`;
}

async function wordsKey(words, salt, logN, onProgress) {
  const pw = enc.encode(words.join(' '));
  try { return await scryptAsync(pw, salt, { N: 2 ** logN, r: 8, p: 1, dkLen: 32, onProgress }); } finally { pw.fill(0); }
}

const aadFor = (head) => { const tag = enc.encode('BRCWORDS1'); const a = new Uint8Array(tag.length + 2 + SALT); a.set(tag, 0); a.set(head.subarray(0, 2 + SALT), tag.length); return a; };

export async function lockWithWords(text, words, { onProgress } = {}) {
  const message = String(text).replace(/\r\n?/g, '\n');
  if (!message.trim()) throw new Error('Write a letter first.');
  if (wordsProblem(words)) throw new Error(wordsProblem(words));
  const bytes = enc.encode(message);
  if (bytes.length > MAX_SEALED_BYTES) throw new Error(`A letter holds up to ${MAX_SEALED_BYTES.toLocaleString('en-US')} bytes of text. This one has ${bytes.length.toLocaleString('en-US')}.`);
  const head = new Uint8Array(HEAD);
  crypto.getRandomValues(head);
  head[0] = VERSION; head[1] = LOG_N;
  const body = new Uint8Array(Math.ceil((2 + bytes.length) / PAD) * PAD);
  body[0] = bytes.length >> 8; body[1] = bytes.length & 255; body.set(bytes, 2);
  const key = await wordsKey(words, head.subarray(2, 2 + SALT), LOG_N, onProgress);
  const ct = xchacha20poly1305(key, head.subarray(2 + SALT), aadFor(head)).encrypt(body);
  key.fill(0); body.fill(0); bytes.fill(0);
  const payload = new Uint8Array(HEAD + ct.length);
  payload.set(head, 0); payload.set(ct, HEAD);
  return { payload, link: `${SITE}#words=${toBase64Url(payload)}`, armored: [WORDS_BEGIN, ...toBase64Url(payload).match(/.{1,64}/g), WORDS_END].join('\n') };
}

/** Checks a words letter's shape. Throws a plain-English error if it can't be one. */
export function checkWordsPayload(p) {
  if (p[0] !== VERSION) throw new Error('This letter was made by a newer version of BRC Post, or its link is damaged.');
  // Only the setting this version writes: a link can't make the page burn memory with a huge one.
  if (p[1] !== LOG_N) throw new Error('This link is damaged. Ask for it again, and copy all of it.');
  const ct = p.length - HEAD - 16;
  if (ct < PAD || ct % PAD || ct > MAX_SEALED_BYTES + PAD * 2) throw new Error('Part of this link is missing. Ask for it again, and copy all of it.');
  return p;
}

export function parseWordsLetter(text) {
  const t = String(text).replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, '').split('\n').map((l) => l.replace(/^\s*>\s?/, '')).join('\n');
  const a = t.indexOf(WORDS_BEGIN), b = t.indexOf(WORDS_END);
  if (a < 0) throw new Error('This is not a letter locked with secret words.');
  if (b < a) throw new Error('The last line of the letter is missing. Copy the whole block.');
  return checkWordsPayload(fromBase64Url(t.slice(a + WORDS_BEGIN.length, b)));
}

export async function openWithWords(payload, words, { onProgress } = {}) {
  checkWordsPayload(payload);
  if (wordsProblem(words)) throw new Error(wordsProblem(words));
  const head = payload.slice(0, HEAD);
  const key = await wordsKey(words, head.subarray(2, 2 + SALT), head[1], onProgress);
  let body;
  try { body = xchacha20poly1305(key, head.subarray(2 + SALT), aadFor(head)).decrypt(payload.slice(HEAD)); } catch {
    throw new Error("Those words don't open this letter. Check each one and their order.");
  } finally { key.fill(0); }
  const n = (body[0] << 8) | body[1];
  if (2 + n > body.length || body.subarray(2 + n).some((x) => x)) throw new Error('This letter is damaged inside.');
  let message;
  try { message = dec.decode(body.subarray(2, 2 + n)); } catch { throw new Error('This letter is damaged inside.'); } finally { body.fill(0); }
  return { message, hidden: hasHiddenCharacters(message) };
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

export function sealedToLink(armored) {
  const { to, payload } = parseSealed(armored);
  const all = new Uint8Array(32 + payload.length);
  all.set(hexToBytes(to, 32), 0); all.set(payload, 32);
  return `${SITE}#letter=${toBase64Url(all)}`;
}

/** Back to the same block of text, character for character. */
export function linkToSealed(code) {
  const all = fromBase64Url(code);
  if (all.length < 32 + 100) throw new Error('Part of this link is missing. Ask for it again, and copy all of it.');
  const b64 = toBase64Url(all.subarray(32)).replace(/-/g, '+').replace(/_/g, '/');
  const text = [SEALED_BEGIN, `To: ${bytesToHex(all.subarray(0, 32))}`, '', ...b64.padEnd(Math.ceil(b64.length / 4) * 4, '=').match(/.{1,64}/g), SEALED_END].join('\n');
  parseSealed(text);
  return text;
}

export const signedToLink = (armored) => `${SITE}#signed=${toBase64Url(enc.encode(armored))}`;
export function linkToSigned(code) {
  let t;
  try { t = dec.decode(fromBase64Url(code)); } catch { throw new Error('This link is damaged. Ask for it again, and copy all of it.'); }
  if (!/^-----BEGIN BRC SIGNED MESSAGE-----\n[\s\S]+-----END BRC SIGNATURE-----$/.test(t)) throw new Error('This link is damaged. Ask for it again, and copy all of it.');
  return t;
}

/** A pasted BRC Post link that carries something. Returns { kind, code } or null. */
export function readCarryLink(text) {
  const m = String(text).trim().match(/^(?:<)?(?:https?:\/\/)?brc-post\.github\.io\/?(?:\?[^#\s]*)?#(letter|words|signed)=([A-Za-z0-9_\-\s]+?)>?$/);
  return m ? { kind: m[1], code: m[2].replace(/\s+/g, '') } : null;
}
