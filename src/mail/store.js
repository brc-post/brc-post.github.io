// Mail kept on this device. Every entry is locked with a key made from the mailbox key, and
// even the entry names are scrambled, so a copy of the browser's files shows nothing.
import { hmac } from '@noble/hashes/hmac';
import { sha256 } from '@noble/hashes/sha2';
import { utf8, fromUtf8, hex } from './wire.js';
import { storageKey, sealBytes, openBytes } from './ratchet.js';

const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const openDb = (name, stores) => { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => { for (const s of stores) r.result.createObjectStore(s); }; return req(r).then((db) => { db.onversionchange = () => db.close(); return db; }); };
// Another tab that still has the mail open can hold this up for ever, so it is asked for but not waited on.
const drop = (name) => Promise.race([req(indexedDB.deleteDatabase(name)).catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
const finish = (tx) => new Promise((ok, no) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error || new Error('storage')); });

export class IdbStore {
  constructor(db, name, wallet) { this.db = db; this.dbName = name; this.key = storageKey(wallet); }
  static async open(wallet) { const name = `brc-mail:${wallet.address.slice(0, 16)}`; return new IdbStore(await openDb(name, ['kv', 'files']), name, wallet); }
  id(s) { return hex(hmac(sha256, this.key, utf8(s)).slice(0, 16)); }
  async load() {
    const out = {}, tx = this.db.transaction('kv'), all = await req(tx.objectStore('kv').getAll());
    for (const box of all) { const [t, k, v] = JSON.parse(fromUtf8(openBytes(this.key, box))); (out[t] ??= {})[k] = v; }
    return out;
  }
  async commit(ops) {
    const rows = ops.map(([t, k, v]) => [this.id(`${t}|${k}`), v == null ? null : sealBytes(this.key, utf8(JSON.stringify([t, k, v])))]);
    const tx = this.db.transaction('kv', 'readwrite', { durability: 'strict' }), s = tx.objectStore('kv');
    for (const [id, box] of rows) { if (box) s.put(box, id); else s.delete(id); }
    await finish(tx);
  }
  async putFile(k, b) { const box = sealBytes(this.key, b), tx = this.db.transaction('files', 'readwrite'); tx.objectStore('files').put(box, this.id('f|' + k)); await finish(tx); }
  async getFile(k) { const b = await req(this.db.transaction('files').objectStore('files').get(this.id('f|' + k))); return b ? openBytes(this.key, b) : null; }
  async delFile(k) { const tx = this.db.transaction('files', 'readwrite'); tx.objectStore('files').delete(this.id('f|' + k)); await finish(tx).catch(() => {}); }
  /** Empties everything first: that works even while another tab is open. */
  async wipe() { try { const tx = this.db.transaction(['kv', 'files'], 'readwrite'); tx.objectStore('kv').clear(); tx.objectStore('files').clear(); await finish(tx); } catch { /* already closed */ } this.db.close(); await drop(this.dbName); }
  close() { this.key.fill(0); this.db.close(); }
}

// "Stay signed in on this device": the mailbox key is locked by a key the browser itself holds
// and never hands out. Anyone who can open this browser can still read the mail, so it is a choice.
const KEEP = 'brc-mail:keep';
export async function keepSignedIn(wallet) {
  const db = await openDb(KEEP, ['k']); try {
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']), iv = crypto.getRandomValues(new Uint8Array(12));
    const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, wallet.privateKey), tx = db.transaction('k', 'readwrite');
    tx.objectStore('k').put({ key, iv, box, a: wallet.address }, 'me'); await finish(tx);
  } finally { db.close(); }
}
export async function keptKey() {
  try { const db = await openDb(KEEP, ['k']); try { const v = await req(db.transaction('k').objectStore('k').get('me')); return v ? { a: v.a, key: new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: v.iv }, v.key, v.box)) } : null; } finally { db.close(); } } catch { return null; }
}
export async function forgetKept() { try { const db = await openDb(KEEP, ['k']); try { const tx = db.transaction('k', 'readwrite'); tx.objectStore('k').clear(); await finish(tx); } finally { db.close(); } } catch { /* nothing kept */ } await drop(KEEP); }
