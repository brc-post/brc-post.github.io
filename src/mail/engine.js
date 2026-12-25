// BRC Mail's engine: everything between the screen and the relay.
// No page code here, so the whole thing can be tested without a browser.
import { sha256 } from '@noble/hashes/sha2';
import { hkdf } from '@noble/hashes/hkdf';
import * as w from './wire.js';
import * as r from './ratchet.js';

const DAY = 86400000;
/** What this version can do beyond 0.3.0. It travels locked inside messages, so the relay never sees it. */
export const FEATURES = 2;
export const MAX_TEXT = 40000, MAX_GROUP = 25, MAX_FILES = 10, EDIT_WINDOW = 7 * DAY;
export const clean = (s, n = 40) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim().slice(0, n);
const cleanText = (s) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, MAX_TEXT);
const newId = () => w.hex(w.random(16));
const CONTENT = new Set(['msg', 'mail', 'gi']);                       // may open a conversation with a stranger
const WORTH_A_STAMP = new Set(['msg', 'mail', 'gi', 'gj', 'ok']);      // anything else waits for a pass or is dropped

export class MailError extends Error { constructor(code, msg) { super(msg || code); this.code = code; } }

/** Kept in memory: tests, and practice mode. The page's own store is in store.js. */
export class MemStore {
  constructor() { this.t = {}; this.files = new Map(); }
  async load() { return structuredClone(this.t); }
  async commit(ops) { for (const [t, k, v] of ops) { this.t[t] ??= {}; if (v == null) delete this.t[t][k]; else this.t[t][k] = structuredClone(v); } }
  async putFile(k, b) { this.files.set(k, b.slice()); }
  async getFile(k) { return this.files.get(k) || null; }
  async delFile(k) { this.files.delete(k); }
  async wipe() { this.t = {}; this.files.clear(); }
}

export class Mail {
  constructor({ wallet, store, relays, net, mine, now = () => Date.now(), onChange = () => {}, onNew = () => {} }) {
    Object.assign(this, { wallet, store, relays, net, mine, now, onChange, onNew });
    this.me = wallet.address;
    this.self = null; this.contacts = new Map(); this.sessions = new Map(); this.convs = new Map(); this.msgs = new Map();
    this.out = new Map(); this.seen = new Map(); this.drafts = new Map(); this.byConv = new Map();
    this.typing = new Map(); this.devs = new Map(); this.busy = new Set(); this.skew = 0; this.online = false; this.stopped = true;
    this.pendingRc = new Map(); this.sentLog = new Map(); this.saving = Promise.resolve(); this.stamping = new Map(); this.problem = null;
    this.renew = new Set(); this.renewed = new Map(); this.batch = null; this.alias = new Map(); this.taking = Promise.resolve();
  }

  // ------------------------------------------------------------------ saving
  /** Save changes in order. Returns a promise that settles once they are on disk. */
  save(...ops) {
    if (!ops.length) return this.saving;
    if (this.batch) { this.batch.push(...ops); return this.saving; }
    if (this.problem === 'storage') return this.saving; // what is on disk stays consistent; the page says to reload
    const batch = ops.map(([t, k, v]) => [t, k, v == null ? null : structuredClone(v)]);
    const p = this.saving.then(() => (this.problem === 'storage' ? null : this.store.commit(batch)));
    this.saving = p.catch((e) => { this.problem = 'storage'; this.onChange('problem'); });
    return p;
  }
  async open() {
    const d = await this.store.load();
    this.self = d.meta?.self || null;
    const fill = (m, t) => { for (const [k, v] of Object.entries(d[t] || {})) m.set(k, v); };
    fill(this.contacts, 'contacts'); fill(this.sessions, 'sessions'); fill(this.convs, 'convs'); fill(this.out, 'out'); fill(this.seen, 'seen'); fill(this.drafts, 'drafts'); fill(this.sentLog, 'sent');
    for (const m of Object.values(d.msgs || {}).sort((a, b) => a.ts - b.ts)) this.index(m);
    return !!this.self;
  }
  index(m) {
    const had = this.msgs.has(m.id); this.msgs.set(m.id, m); if (m.rid) { if (!this.alias.has(m.rid)) this.alias.set(m.rid, new Set()); this.alias.get(m.rid).add(m.id); }
    let l = this.byConv.get(m.conv);
    if (!l) this.byConv.set(m.conv, l = []);
    const i = had ? l.findIndex((x) => x.id === m.id) : -1;
    if (i >= 0) { l[i] = m; return; }
    let at = l.length; while (at > 0 && l[at - 1].ts > m.ts) at--;
    l.splice(at, 0, m);
  }
  /** Copies kept in case someone asks for a message again: gone with the message. */
  dropLog(ids) { const s = new Set(ids); for (const [id, e] of this.sentLog) if (s.has(e.p.id)) { this.sentLog.delete(id); this.save(['sent', id, null]); } }
  /** Copies still waiting to be sent, to others or to my own devices. */
  dropOut(ids) { const s = new Set(ids); for (const o of [...this.out.values()]) if (s.has(o.mid) || (['msg', 'mail', 'ed'].includes(o.p.t) && s.has(o.p.id)) || (o.p.op === 'msg' && s.has(o.p.m?.id))) { this.out.delete(o.id); this.save(['out', o.id, null]); } }
  /** Removes messages from this device with every copy of them. */
  purge(list) { const ids = list.map((m) => m.id); this.dropLog(ids); this.dropOut(ids); for (const m of list) { for (const f of m.at || []) this.store.delFile(fileKey(m.from, f)); this.unindex(m); } if (ids.length) this.save(...ids.map((id) => ['msgs', id, null])); }
  /** What others call a message, when its number was already taken by someone else's here. */
  wid(id) { const m = this.msgs.get(id); return m?.rid || id; }
  unindex(m) { if (m.rid) this.alias.get(m.rid)?.delete(m.id); this.msgs.delete(m.id); const l = this.byConv.get(m.conv); if (l) { const i = l.findIndex((x) => x.id === m.id); if (i >= 0) l.splice(i, 1); } }
  list(conv) { return this.byConv.get(conv) || []; }
  saveSelf() { return this.save(['meta', 'self', this.self]); }

  // ------------------------------------------------------------------ the relay
  url(address, path, relay) { return `${relay || this.relayOf(address)}/v1/a/${address}${path}`; }
  relayOf(address) { return address === this.me ? (this.self?.relay || this.relays[0]) : (this.contacts.get(address)?.relay || this.relays[0]); }
  async call(method, address, path, { json, bytes, auth = false, pass, relay } = {}) {
    const url = this.url(address, path, relay), body = bytes || (json ? w.utf8(JSON.stringify(json)) : null);
    for (let i = 0; ; i++) {
      const headers = pass ? { 'x-brc': `pass ${pass}` } : {};
      if (auth) { const u = new URL(url); headers['x-brc'] = w.signRequest(this.wallet, method, u.host, u.pathname + u.search, body, Math.round(this.now() + this.skew)); }
      let res;
      try { res = await this.net.fetch(url, { method, headers, body: body || undefined }); } catch { throw new MailError('offline'); }
      if (res.status === 401 && res.body?.error === 'clock' && i === 0) { this.skew = res.body.now - this.now(); continue; }
      return res;
    }
  }
  passOf(n) { return w.hex(hkdf(sha256, this.wallet.privateKey, w.utf8('brc-post:mail'), w.utf8(`BRC Mail v1 pass ${n}`), 16)); }
  get myPass() { return this.passOf(this.self.profile.pn || 0); }
  groupPass(gid) { return this.passOf(`group ${gid} ${this.convs.get('g:' + gid)?.gpn || 0}`); }
  passHash(p) { return w.hex(sha256(w.unhex(p))); }

  /** Open this mailbox for mail on this device: a new mailbox, or one more device for an old one. */
  async join({ name = '', onStep = () => {}, replace = false } = {}) {
    const relay = this.relays[0], now = this.now();
    onStep('look');
    let res, home = relay;
    for (const rl of this.relays) { res = await this.call('GET', this.me, '/keys', { relay: rl }); if (res.status === 200) { home = rl; break; } }
    const dev = r.newDevice(this.wallet, now);
    this.dev = dev;
    const device = r.deviceRecord(dev, this.wallet, now), keys = r.oneTimePublic(dev);
    const settings = { read: true, typing: true, undo: 5, sign: '', sound: false, preview: true };
    if (res.status === 404) {
      const profile = { a: this.me, ver: Math.floor(now / 1000), devs: [dev.d], price: w.PRICE.light, pn: 0, nm: '', ts: now };
      onStep('stamp');
      const stamp = await this.mine(this.me, sha256(w.utf8(device.b)), w.REGISTER_PRICE, now + this.skew, (p) => onStep('stamp', p));
      // The stamp took a while to make, so a dropped connection is worth a few more tries.
      const json = { profile: w.signRecord('profile', profile, this.wallet), device, keys, stamp, passes: [this.passHash(this.passOf(0))] };
      let a;
      for (let i = 0; !a; i++) { try { a = await this.call('POST', this.me, '/register', { relay, json }); } catch (e) { if (i >= 3) throw e; await new Promise((ok) => setTimeout(ok, 400 * 2 ** i)); } }
      if (a.status === 409) { const k = await this.call('GET', this.me, '/keys', { relay }), p = w.openRecord('profile', k.body.profile, this.me); if (p?.devs.length === 1 && p.devs[0] === dev.d) a = { status: 200 }; } // the first try had arrived after all
      if (a.status !== 200) throw new MailError(a.status === 429 ? 'slow' : 'refused', a.body?.error);
      this.self = { dev, relay, profile, name: clean(name, 30), settings, made: now, known: [dev.d], first: true };
    } else if (res.status === 200) {
      onStep('device');
      let old = w.openRecord('profile', res.body.profile, this.me);
      for (let i = 0; ; i++) {
        if (!old) throw new MailError('refused', 'bad profile');
        if (!replace && old.devs.length >= w.LIMITS.devices) throw new MailError('devices');
        const profile = { ...old, ver: old.ver + 1, devs: replace ? [dev.d] : [...old.devs, dev.d], ts: now };
        const a = await this.call('PUT', this.me, '/profile', { relay: home, auth: true, json: { profile: w.signRecord('profile', profile, this.wallet), device, keys } });
        if (a.status === 200) { this.self = { dev, relay: home, profile, name: clean(name, 30), settings, made: now, known: profile.devs, asked: profile.devs.length > 1 ? now : 0 }; break; }
        if (a.status !== 409 || i > 3) throw new MailError(a.status === 429 ? 'slow' : 'refused', a.body?.error);
        old = w.openRecord('profile', a.body.profile, this.me);
      }
    } else throw new MailError('offline');
    await this.saveSelf();
    if (this.self.asked) this.toSelf({ op: 'ask', n: this.deviceName || '' });
  }

  async start() {
    this.dev = this.self.dev; this.stopped = false;
    this.cert = r.deviceCert(this.dev, this.wallet);
    this.connect();
    this.upkeep().catch(() => {});
    this.pump();
  }
  stop() { this.stopped = true; clearTimeout(this.retryTimer); clearTimeout(this.rcTimer); if (this.ws) { const s = this.ws; this.ws = null; s.close(); } }

  /** Refill one-time keys, change the weekly key, notice devices that came or went. */
  async upkeep() {
    const res = await this.call('GET', this.me, `/status?d=${this.dev.d}`, { auth: true });
    if (res.status === 404) { this.problem = 'gone'; this.onChange('problem'); return; }
    if (res.status !== 200) return;
    this.adoptProfile(res.body.profile);
    if (this.problem === 'removed') return;
    this.usage = { files: res.body.files, limit: res.body.limit };
    if (Array.isArray(res.body.passes)) { const miss = [this.myPass, ...this.groups().filter((v) => !v.left && !v.invited).map((v) => this.groupPass(v.gid))].map((p) => this.passHash(p)).filter((h) => !res.body.passes.includes(h)); if (miss.length) await this.call('PUT', this.me, '/passes', { auth: true, json: { add: miss } }); }
    if (res.body.name !== this.self.at) { this.self.at = res.body.name || ''; this.saveSelf(); this.onChange('self'); }
    if (res.body.one < 25) { const keys = r.addOneTime(this.dev, 30); await this.saveSelf(); await this.call('POST', this.me, '/prekeys', { auth: true, json: { d: this.dev.d, keys } }); }
    if (this.now() - this.dev.signed[0].ts > 7 * DAY) { r.rotateSigned(this.dev, this.now()); await this.saveSelf(); await this.putDevice(); }
    // Keys for messages that never came are not kept for ever.
    for (const [id, t] of this.seen) if (this.now() - t > 45 * DAY) { this.seen.delete(id); this.save(['seen', id, null]); }
    for (const [id, e] of this.sentLog) if (this.now() - e.ts > 31 * DAY) { this.sentLog.delete(id); this.save(['sent', id, null]); }
  }
  putDevice() { return this.call('PUT', this.me, '/device', { auth: true, json: { device: r.deviceRecord(this.dev, this.wallet, this.now()) } }); }
  adoptProfile(rec) {
    const p = w.openRecord('profile', rec, this.me);
    if (!p || p.ver < this.self.profile.ver) return;
    if (!p.devs.includes(this.dev.d)) { this.problem = 'removed'; this.onChange('problem'); this.stop(); return; }
    const fresh = p.devs.filter((d) => !this.self.known.includes(d));
    if (fresh.length) { this.self.alerts = [...(this.self.alerts || []), ...fresh.filter((d) => !(this.self.alerts || []).some((x) => x.d === d)).map((d) => ({ d, ts: this.now() }))]; }
    this.self.known = p.devs; this.self.profile = p; this.saveSelf(); this.onChange('self');
  }
  async refreshSelf() { const res = await this.call('GET', this.me, '/keys'); if (res.status === 200) this.adoptProfile(res.body.profile); }
  /** Change the public, signed part of the mailbox (price, devices, pass number, name). */
  async changeProfile(change) {
    let fix = {};
    for (let i = 0; i < 4; i++) {
      const cur = this.self.profile, p = { ...cur, ...fix, ...change(cur), a: this.me, ver: cur.ver + 1, ts: Math.round(this.now() + this.skew) };
      const a = await this.call('PUT', this.me, '/profile', { auth: true, json: { profile: w.signRecord('profile', p, this.wallet) } });
      if (a.status === 200) { this.self.profile = p; this.self.known = p.devs; await this.saveSelf(); this.onChange('self'); return; }
      if (a.body?.error === 'name differs' && i < 2) { fix = { nm: String(a.body.name || '') }; continue; }
      if (a.status !== 409) throw new MailError(a.status === 429 ? 'slow' : 'refused', a.body?.error);
      this.adoptProfile(a.body.profile);
      if (this.stopped) throw new MailError('removed');
    }
    throw new MailError('busy');
  }
  setPrice(price) { return this.changeProfile(() => ({ price })); }
  async removeDevice(d) { await this.changeProfile((p) => ({ devs: p.devs.filter((x) => x !== d) })); for (const k of [...this.sessions.keys()]) if (k === `${this.me}|${d}`) { this.sessions.delete(k); this.save(['sessions', k, null]); } this.self.alerts = (this.self.alerts || []).filter((x) => x.d !== d); await this.saveSelf(); this.tellDevices(); this.onChange('self'); }
  /** Friends stop listening to a removed device as soon as they hear that the list changed. */
  tellDevices() { for (const c of this.contacts.values()) if (c.state === 'friend') this.queue(c.a, { t: 'dev', v: this.self.profile.ver }); }
  async claimName(name) {
    if (!w.nameAllowed(name)) throw new MailError('name');
    const a = await this.call('PUT', this.me, '/name', { auth: true, json: { name } });
    if (a.status !== 200) throw new MailError(a.status === 409 ? 'taken' : a.status === 429 ? 'slow' : 'name');
    await this.changeProfile(() => ({ nm: name })); this.self.at = name; await this.saveSelf(); this.onChange('self');
  }
  async dropName() { const a = await this.call('DELETE', this.me, '/name', { auth: true }); if (a.status !== 200) throw new MailError('refused'); await this.changeProfile(() => ({ nm: '' })); this.self.at = ''; await this.saveSelf(); this.onChange('self'); }
  async clearFiles() { const a = await this.call('DELETE', this.me, '/blobs', { auth: true }); if (a.status !== 200) throw new MailError('refused'); if (this.usage) this.usage.files = 0; this.onChange('self'); }
  async deleteMailbox() { const a = await this.call('DELETE', this.me, '/all', { auth: true }); if (a.status !== 200 && a.status !== 404) throw new MailError('refused'); this.stop(); try { await this.saving; await this.store.wipe(); } catch { /* gone from the relay, which is what counts */ } }

  // ------------------------------------------------------------------ people
  /** An address, a mailbox link or an @name → { a, relay }. */
  async find(text) {
    const t = String(text).trim();
    const m = /(?:^|[#=:/\s])([0-9a-fA-F]{64})(?![0-9a-fA-F])/.exec(t);
    if (m) return { a: m[1].toLowerCase() };
    const n = t.replace(/^@/, '').toLowerCase();
    if (!w.NAME_RULE.test(n)) throw new MailError('who');
    for (const relay of this.relays) {
      let res;
      try { res = await this.net.fetch(`${relay}/v1/name/${n}`, { method: 'GET', headers: {} }); } catch { throw new MailError('offline'); }
      if (res.status === 200 && w.isAddress(res.body.a)) {
        // The owner's own signed profile has to agree. A name is still only as good as the relay that
        // keeps the list: for anything that matters, people compare their six words.
        const k = await this.call('GET', res.body.a, '/keys', { relay }), p = k.status === 200 && w.openRecord('profile', k.body.profile, res.body.a);
        if (p && p.nm === n) return { a: res.body.a, relay, nm: n };
      }
    }
    throw new MailError('noname');
  }
  contact(a) { return this.contacts.get(a) || null; }
  saveContact(c) { this.contacts.set(c.a, c); return this.save(['contacts', c.a, c]); }
  /** Add or get someone. state: friend (either side may write freely), out (I wrote first), request, blocked, group */
  touch(a, state) {
    let c = this.contacts.get(a);
    if (!c) { c = { a, state, name: '', their: '', since: this.now() }; this.contacts.set(a, c); }
    else if (c.state === 'none') { c.state = state; c.since = this.now(); }
    else if (state === 'out' && ['group', 'request'].includes(c.state)) c.state = c.state === 'request' ? 'friend' : 'out';
    return c;
  }
  /** Someone I know who had this @name, when it now leads to a different mailbox. */
  knewAs(nm, a) { return nm ? [...this.contacts.values()].find((c) => c.a !== a && c.state !== 'none' && (c.at === nm || c.prof?.nm === nm)) || null : null; }
  async lookup(a) { const p = await this.peer(a, { fresh: true }), say = p.say ?? p.nm; return { ...p, nm: say && await this.holdsName(a, say) ? say : '' }; }
  /** Anyone can write any @name in their own profile. It is shown only if the relay's list says it is theirs. */
  async holdsName(a, say) {
    let ok = false;
    try { const res = await this.net.fetch(`${this.relayOf(a)}/v1/name/${say}`, { method: 'GET', headers: {} }); ok = res.status === 200 && res.body.a === a; if (!ok && res.status !== 200 && res.status !== 404) return false; } catch { return false; }
    const c = this.contacts.get(a); if (c?.prof?.say === say) { c.prof.nm = ok ? say : ''; if (ok) c.at = say; c.nmAt = this.now(); this.saveContact(c); this.onChange('contacts'); }
    return ok;
  }
  /** Their signed profile. Never goes back to an older one. */
  async peer(a, { fresh = false } = {}) {
    if (a === this.me) return this.self.profile;
    const c = this.contacts.get(a);
    if (c?.prof && !fresh) return c.prof;
    const tries = c?.relay ? [c.relay, ...this.relays.filter((x) => x !== c.relay)] : this.relays;
    for (const relay of tries) {
      const res = await this.call('GET', a, '/keys', { relay });
      if (res.status === 200) { const p = this.takeProfile(a, res.body.profile); if (!p) throw new MailError('refused', 'bad profile'); if (c) { c.relay = relay; this.saveContact(c); } return p; }
      if (res.status !== 404) throw new MailError(res.status === 429 ? 'slow' : 'offline');
    }
    throw new MailError('nomail');
  }
  takeProfile(a, rec) {
    const p = w.openRecord('profile', rec, a), c = this.contacts.get(a);
    if (!p || !Array.isArray(p.devs) || !p.devs.length || p.devs.length > w.LIMITS.devices || !p.devs.every(w.isDevice)) return null;
    if (c) {
      const had = c.prof;
      if (c.prof && p.ver < c.prof.ver) return c.prof;
      // What a removed device sent before it was removed can still be on its way, so its keys are kept a month.
      for (const d of c.prof?.devs || []) if (!p.devs.includes(d)) (c.gone ??= {})[d] = Number.isFinite(p.ts) ? Math.min(p.ts, this.now() + this.skew) : this.now();
      for (const [d, at] of Object.entries(c.gone || {})) if (p.devs.includes(d) || this.now() - at > 31 * DAY) { delete c.gone[d]; if (!p.devs.includes(d)) { this.sessions.delete(`${a}|${d}`); this.save(['sessions', `${a}|${d}`, null]); } }
      c.prof = { ver: p.ver, ts: Number.isFinite(p.ts) ? Math.min(p.ts, this.now() + this.skew) : 0, devs: p.devs, price: Number.isInteger(p.price) ? Math.min(p.price, w.MAX_PRICE) : w.PRICE.light, say: typeof p.nm === 'string' && w.NAME_RULE.test(p.nm) ? p.nm : '', nm: '' }; c.profAt = this.now();
      if (c.prof.say && c.prof.say === had?.nm) c.prof.nm = had.nm;
      this.saveContact(c);
      if (c.prof.say && (!c.prof.nm || this.now() - (c.nmAt || 0) > DAY)) { c.nmAt = this.now(); this.holdsName(a, c.prof.say); }
      return c.prof;
    }
    return p;
  }
  async rename(a, name) { const c = this.touch(a, 'friend'); c.name = clean(name, 30); await this.saveContact(c); this.syncContact(c); this.onChange('contacts'); }
  async verify(a, yes) { const c = this.contacts.get(a); c.verified = yes ? this.now() : 0; await this.saveContact(c); this.syncContact(c); this.onChange('contacts'); }
  accept(a) {
    const c = this.touch(a, 'friend'); c.state = 'friend'; this.saveContact(c);
    for (const v of this.convs.values()) if (v.req === a) { delete v.req; this.saveConv(v); }
    this.queue(a, { t: 'ok' }); this.syncContact(c);
    const ids = []; for (const m of this.msgs.values()) if (m.from === a) ids.push(m.rid || m.id);
    if (ids.length) this.receipt(a, 'd', ids);
    this.onChange('contacts');
  }
  async block(a) {
    const before = this.contacts.get(a)?.state, c = this.touch(a, 'blocked');
    c.state = 'blocked'; c.pass = null; if (['friend', 'out'].includes(before)) { this.self.needPass = 1; this.saveSelf(); }
    await this.saveContact(c); this.syncContact(c); this.onChange('contacts');
    await this.newPass().catch(() => {}); // without a connection now, tick() does it as soon as there is one
  }
  unblock(a) { const c = this.contacts.get(a); c.state = 'friend'; this.saveContact(c); this.syncContact(c); this.queue(a, { t: 'pass' }); this.onChange('contacts'); }
  /** After blocking someone: the old "write to me for free" pass stops working, and everyone else gets the new one. */
  async newPass() {
    if (!this.self.needPass || this.rotating || this.stopped) return;
    this.rotating = true;
    try {
      // The new pass works before anyone hears of it, and the old one stops last: friends are never locked out.
      const old = this.self.profile.pn || 0, next = old + 1, put = async (json) => { const a = await this.call('PUT', this.me, '/passes', { auth: true, json }); if (a.status !== 200) throw new MailError('busy'); };
      await put({ add: [this.passHash(this.passOf(next))] });
      await this.changeProfile((p) => ({ pn: Math.max(p.pn || 0, next) }));
      await put({ del: [next - 1, next - 2, next - 3].filter((n) => n >= 0).map((n) => this.passHash(this.passOf(n))) });
      this.self.needPass = 0; await this.saveSelf();
    } finally { this.rotating = false; }
    for (const c of this.contacts.values()) if (c.state === 'friend') this.queue(c.a, { t: 'pass' });
  }
  async forget(a) {
    const c = this.contacts.get(a); if (!c) return;
    if (['friend', 'out'].includes(c.state)) { await this.block(a); }
    await this.removeConv('d:' + a);
    for (const v of [...this.convs.values()]) if (v.req === a) await this.removeConv(v.id);
    if (c.state !== 'blocked' || !c.keepBlocked) { this.contacts.delete(a); await this.save(['contacts', a, null]); }
    this.onChange('contacts');
  }

  // ------------------------------------------------------------------ conversations
  saveConv(v) { this.convs.set(v.id, v); return this.save(['convs', v.id, v]); }
  conv(id, make) { let v = this.convs.get(id); if (!v && make) { v = { id, last: 0, unread: 0, ...make }; this.convs.set(id, v); } return v; }
  dm(a) { return this.conv('d:' + a, { kind: 'dm', a }); }
  /** Notes to myself: they go to my own devices only. `people` and `su` are for 0.3.0, which shows it as a plain conversation. */
  notes() { return this.conv('n:self', { kind: 'self', people: [], su: 'Notes to myself' }); }
  async flag(id, change) { const v = this.convs.get(id); if (!v) return; Object.assign(v, change); await this.saveConv(v); this.toSelf({ op: 'conv', id, f: change }); this.onChange('convs'); }
  async removeConv(id) {
    const v = this.convs.get(id); if (!v) return;
    this.purge([...this.list(id)]);
    this.convs.delete(id); this.byConv.delete(id); await this.save(['convs', id, null]); this.onChange('convs');
  }
  members(v) { return v.kind === 'self' ? [] : v.kind === 'dm' ? [v.a] : v.kind === 'group' ? v.members.filter((m) => m.a !== this.me && m.in).map((m) => m.a) : v.people.filter((a) => a !== this.me); }
  /** When a message of mine was written, by the relay's clock: phones and computers disagree by seconds or minutes.
   *  Always after everything already in the conversation, so an answer never lands above what it answers. */
  writeTime(id) { const now = Math.round(this.now() + this.skew), last = this.list(id).at(-1)?.ts || 0; return last >= now && last < now + 300000 ? last + 1 : now; }
  addMsg(m, { unread = false } = {}) {
    this.index(m);
    const v = this.convs.get(m.conv);
    if (m.ts > (v.last || 0)) v.last = m.when > this.now() + 60000 ? this.now() : m.ts; // one that waits doesn't date the conversation in the future
    if (m.from !== this.me && m.kind !== 'note') { delete v.nudge; delete v.nudged; }
    if (unread) { v.unread = (v.unread || 0) + 1; if (m.mn) v.ment = 1; if (!v.muted && v.archived) v.archived = false; if (v.bin) v.bin = 0; if (v.snooze) v.snooze = 0; }
    this.save(['msgs', m.id, m], ['convs', v.id, v]);
  }

  // ------------------------------------------------------------------ writing
  async attach(file) {
    if (file.bytes.length > w.LIMITS.blob - 1024) throw new MailError('big');
    const f = { l: newId(), name: clean(file.name, 120) || 'file', type: String(file.type || '').slice(0, 80), size: file.bytes.length, ...(file.w ? { w: file.w, h: file.h } : {}), ...(file.dur ? { dur: file.dur } : {}) };
    await this.store.putFile(fileKey(this.me, f), file.bytes);
    return f;
  }
  dropFile(f) { return this.store.delFile(fileKey(this.me, f)); }
  canAttach(list) { return list.every((a) => !!this.passFor(a)); }
  passFor(a) {
    if (a === this.me) return this.myPass;
    const c = this.contacts.get(a); if (c?.pass) return c.pass;
    for (const v of this.convs.values()) if (v.kind === 'group') { const m = v.members.find((x) => x.a === a); if (m?.p) return m.p; }
    return null;
  }
  /** Writing to someone whose request is waiting accepts them. */
  writeTo(a) { if (this.contacts.get(a)?.state === 'request') this.accept(a); else this.saveContact(this.touch(a, 'out')); }
  /** Send into a chat or a group. */
  sendChat(id, { text = '', files = [], re = null, brc = null, poll = null, who = null, ev = null, list = null, at = 0 }) {
    const v = this.convs.get(id); if (!v || v.left) throw new MailError('left');
    const li = list && cleanList({ t: list.t, i: (list.i || []).map((y) => ({ k: newId().slice(0, 8), x: y })) }), now = this.now(), x = li ? listText(li) : cleanText(text);
    if (!x.trim() && !files.length && !brc && !poll && !who) return null;
    const to = this.members(v);
    if (files.length && !this.canAttach(to)) throw new MailError('files');
    const m = { id: newId(), conv: id, from: this.me, ts: at || this.writeTime(id), kind: 'msg', x, to: Object.fromEntries(to.map((a) => [a, 'q'])) };
    if (re) m.re = re; if (files.length) m.at = files; if (brc) m.brc = brc; if (poll) m.poll = poll; if (who) m.who = who; if (ev) m.ev = ev; if (li) m.li = li; if (at) m.when = at;
    const mn = v.kind === 'group' ? this.mentioned(v, x) : [];
    if (v.ttl) { m.ttl = v.ttl; m.exp = (at || now) + v.ttl * 1000; }
    v.draft = ''; v.lastTy = 0; this.addMsg(m);
    const p = { t: 'msg', id: m.id, ts: m.ts, x, ...(re ? { re: this.wid(re) } : {}), ...(files.length ? { at: files } : {}), ...(brc ? { brc } : {}), ...(poll ? { poll } : {}), ...(who ? { who } : {}), ...(ev ? { ev } : {}), ...(li ? { li } : {}), ...(mn.length ? { mn } : {}), ...(v.ttl ? { ttl: v.ttl } : {}), ...(v.kind === 'group' ? { g: v.gid } : {}) };
    if (v.kind === 'dm') this.writeTo(v.a);
    for (const a of to) this.queue(a, p, { mid: m.id, at });
    if (v.kind === 'self' && m.at && this.self.profile.devs.length > 1) { m.own = 1; this.shareOwn(m); }
    this.syncMsg(m); this.onChange('msgs');
    return m;
  }
  /** Files in my notes: a locked copy waits in my own mailbox for my other devices. */
  async shareOwn(m) {
    if (m.busy || this.stopped) return; Object.defineProperty(m, 'busy', { value: 1, configurable: true });
    try { const at = []; for (const f of m.at || []) { const u = f.b ? f : await this.upload(this.me, f); if (typeof u === 'string') { delete m.own; this.save(['msgs', m.id, m]); return; } at.push(u); } if (m.gone || !this.msgs.has(m.id)) return; m.at = at; delete m.own; this.save(['msgs', m.id, m]); this.syncMsg(m); } catch { /* tried again later */ } finally { delete m.busy; }
  }
  /** Ticking, adding or removing one thing on a shared list. The last word counts. */
  listDo(mid, { k, d, x, gone }) {
    const m = this.msgs.get(mid), v = m && this.convs.get(m.conv); if (!m?.li || v.left || v.req) return;
    if (!k) { if (m.li.i.length >= 50) return; k = newId().slice(0, 8); }
    const op = { k, ...(gone ? { gone: 1 } : x != null ? { x: clean(x, 120) } : { d: d ? 1 : 0 }) }; if (!listApply(m, op, this.me)) return;
    this.save(['msgs', mid, m]); this.toThese(v, m, { t: 'li', id: this.wid(mid), ...op }); this.syncMsg(m); this.onChange('msgs');
  }
  /** What a member calls themselves. Never the name I gave them: that one is only mine. */
  publicName(v, a) { return v.members.find((m) => m.a === a)?.n || this.contacts.get(a)?.their || ''; }
  /** Whoever is named with @ in a message to a group. */
  mentioned(v, x) { return this.members(v).filter((a) => hasName(x, this.publicName(v, a))); }
  /** A message that waits for its time: send it now, or choose another time. */
  reschedule(mid, at = 0) {
    const m = this.msgs.get(mid), list = [...this.out.values()].filter((o) => o.mid === mid && o.at > this.now()); if (!m || !list.length) return false;
    m.when = at; m.ts = at || this.writeTime(m.conv); if (m.ttl) m.exp = (at || this.now()) + m.ttl * 1000;
    for (const o of list) { o.at = at; o.p.ts = m.ts; this.save(['out', o.id, o]); }
    this.unindex(m); this.addMsg(m); this.syncMsg(m); this.onChange('msgs'); this.pump(); return true;
  }
  /** Come back to me if nobody has answered by then. A new message from anyone else cancels it. */
  nudge(id, days) { return this.flag(id, { nudge: days ? this.now() + days * DAY : 0, nudged: 0 }); }
  pin(mid, on = true) { const m = this.msgs.get(mid), v = m && this.convs.get(m.conv); if (!v) return; v.pin = on ? mid : ''; this.saveConv(v); if (on) this.note(v, this.me, 'pinned'); this.toAll(v, { t: 'pin', id: this.wid(mid), on: on ? 1 : 0 }); this.toSelf({ op: 'conv', id: v.id, f: { pin: v.pin } }); this.onChange('msgs'); }
  saveQuick(list) { this.self.settings.quick = list.slice(0, 30); this.saveSelf(); this.toSelf({ op: 'quick', l: this.self.settings.quick }); }
  /** Send a letter: a subject, several people, copies. `undo` seconds to change your mind. */
  sendLetter({ to, cc = [], bcc = [], su = '', text = '', files = [], th = null, re = null, at = 0 }) {
    const uniq = (l) => [...new Set(l)].filter((a) => a !== this.me);
    to = uniq(to); cc = uniq(cc).filter((a) => !to.includes(a)); bcc = uniq(bcc).filter((a) => !to.includes(a) && !cc.includes(a));
    const all = [...to, ...cc, ...bcc];
    if (!all.length) throw new MailError('who');
    if (all.length > 50) throw new MailError('many');
    if (files.length && !this.canAttach(all)) throw new MailError('files');
    const now = this.now(), when = at || now + (this.self.settings.undo || 0) * 1000, thread = th || newId(), id = 'l:' + thread;
    const v = this.conv(id, { kind: 'letter', su: clean(su, 200), people: [] });
    v.people = [...new Set([...v.people, ...to, ...cc, ...bcc])];
    const m = { id: newId(), conv: id, from: this.me, ts: at || this.writeTime(id), kind: 'mail', su: clean(su, 200), x: cleanText(text), tos: to, cc, bcc, to: Object.fromEntries(all.map((a) => [a, 'q'])), when };
    if (re) m.re = re; if (files.length) m.at = files;
    this.addMsg(m);
    for (const a of all) this.writeTo(a);
    const p = { t: 'mail', id: m.id, th: v.id.slice(2, 34), ts: m.ts, su: m.su, x: m.x, to, cc, ...(re ? { re: this.wid(re) } : {}), ...(files.length ? { at: files } : {}) };
    for (const a of all) this.queue(a, p, { mid: m.id, at: when });
    this.syncMsg(m); this.onChange('msgs');
    return m;
  }
  /** Take back something that hasn't left yet. Returns false if any copy already has. */
  cancel(mid) {
    const mine = [...this.out.values()].filter((o) => o.mid === mid);
    if (!mine.length || mine.some((o) => this.busy.has(o.a) && !(o.at > this.now()))) return false;
    const m = this.msgs.get(mid);
    if (m && Object.keys(m.to || {}).length !== mine.length) return false;
    for (const o of mine) { this.out.delete(o.id); this.save(['out', o.id, null]); }
    return true;
  }
  unsend(mid) { const m = this.msgs.get(mid); if (!m || !this.cancel(mid)) return null; this.unindex(m); this.save(['msgs', mid, null]); this.toSelf({ op: 'del', ids: [mid] }); if (!this.list(m.conv).length && m.kind === 'mail') { this.convs.delete(m.conv); this.save(['convs', m.conv, null]); } this.onChange('msgs'); return m; }
  retrySend(mid) {
    const m = this.msgs.get(mid); if (!m) return;
    for (const o of this.out.values()) if (o.mid === mid) { o.failed = null; o.next = 0; o.tries = 0; m.to[o.a] = 'q'; this.save(['out', o.id, o]); }
    this.save(['msgs', mid, m]); this.onChange('msgs'); this.pump();
  }
  toAll(v, p, opt) { for (const a of this.members(v)) this.queue(a, { ...p, ...(v.kind === 'group' ? { g: v.gid } : {}) }, opt); }
  /** Everyone who got this message, and nobody who didn't: someone with a hidden copy only answers its writer. */
  toThese(v, m, p) {
    if (v.kind !== 'letter') { this.toAll(v, p); return; }
    const seen = [...(m.tos || []), ...(m.cc || [])], to = m.from === this.me ? Object.keys(m.to || {}) : seen.includes(this.me) ? [m.from, ...seen] : [m.from];
    for (const a of new Set(to)) if (a !== this.me) this.queue(a, p);
  }
  react(mid, e) {
    const m = this.msgs.get(mid), v = m && this.convs.get(m.conv); if (!m) return;
    m.rx ??= {}; if (e && m.rx[this.me] !== e) m.rx[this.me] = e; else { delete m.rx[this.me]; e = ''; }
    if (m.brc && m.from === this.me) m.got = m.rx[this.me] === '✅' ? this.now() : 0;
    this.save(['msgs', mid, m]); this.toThese(v, m, { t: 're', id: this.wid(mid), e }); this.syncMsg(m); this.onChange('msgs');
  }
  vote(mid, i) { const m = this.msgs.get(mid); if (!m?.poll) return; m.v ??= {}; const cur = m.v[this.me] === i ? null : i; if (cur == null) delete m.v[this.me]; else m.v[this.me] = i; this.save(['msgs', mid, m]); this.toThese(this.convs.get(m.conv), m, { t: 'vote', id: this.wid(mid), i: cur }); this.syncMsg(m); this.onChange('msgs'); }
  edit(mid, text) {
    const m = this.msgs.get(mid), x = cleanText(text); if (!m || m.from !== this.me || m.gone || !x.trim() || x === m.x) return;
    m.x = x; m.ed = this.now(); this.save(['msgs', mid, m]);
    for (const o of this.out.values()) if (o.mid === mid && !o.items && o.p.x != null) { o.p.x = x; this.save(['out', o.id, o]); }
    const held = new Set([...this.out.values()].filter((o) => o.mid === mid && !o.items && o.at > this.now()).map((o) => o.a)); // not sent yet: it leaves already corrected
    if (!held.size) this.toThese(this.convs.get(m.conv), m, { t: 'ed', id: mid, x }); this.syncMsg(m); this.onChange('msgs');
  }
  removeForAll(mid) { const m = this.msgs.get(mid); if (!m || m.from !== this.me) return; if (this.unsend(mid)) return; this.toThese(this.convs.get(m.conv), m, { t: 'del', id: mid }); this.blank(m); this.syncMsg(m); this.onChange('msgs'); }
  removeHere(mid) { const m = this.msgs.get(mid); if (!m) return; this.purge([m]); this.toSelf({ op: 'del', ids: [mid] }); this.onChange('msgs'); }
  blank(m) { this.dropLog([m.id]); this.dropOut([m.id]); for (const f of m.at || []) this.store.delFile(fileKey(m.from, f)); m.x = ''; m.gone = 1; delete m.at; delete m.rx; delete m.brc; delete m.poll; delete m.v; delete m.who; delete m.ev; delete m.li; this.save(['msgs', m.id, m]); }
  star(mid) { const m = this.msgs.get(mid); m.star = m.star ? 0 : 1; this.save(['msgs', mid, m]); this.toSelf({ op: 'star', id: mid, s: m.star }); this.onChange('msgs'); }
  /** The one who asked for BRC says it came. A tick on the message tells the other side, on every version. */
  gotPaid(mid) { const m = this.msgs.get(mid); if (!m?.brc || m.from !== this.me || m.got) return; m.got = this.now(); if (m.rx?.[this.me] !== '✅') this.react(mid, '✅'); else { this.save(['msgs', mid, m]); this.syncMsg(m); this.onChange('msgs'); } }
  setTtl(id, s) { const v = this.convs.get(id); v.ttl = s; this.saveConv(v); this.note(v, this.me, 'ttl', { s }); this.toAll(v, { t: 'ttl', s }); this.toSelf({ op: 'conv', id, f: { ttl: s } }); this.onChange('msgs'); }
  note(v, from, what, extra = {}, ts = this.now()) { this.addMsg({ id: newId(), conv: v.id, from, ts, kind: 'note', what, ...extra }); }
  isTyping(id) {
    if (!this.self.settings.typing) return; const v = this.convs.get(id), t = this.now(); if (!v || t - (v.lastTy || 0) < 4000) return; v.lastTy = t;
    for (const a of this.members(v)) if (this.passFor(a) && this.contacts.get(a)?.state !== 'request' && (this.sessions.get(this.sessKeys(a)[0]) || []).length) this.ephemeral(a, { t: 'ty', ...(v.kind === 'group' ? { g: v.gid } : {}) });
  }
  sessKeys(a) { return (a === this.me ? this.self.profile.devs.filter((d) => d !== this.dev.d) : this.contacts.get(a)?.prof?.devs || []).map((d) => `${a}|${d}`); }
  async ephemeral(a, p) { try { const items = await this.encrypt(a, p); await this.saving; if (this.problem === 'storage') return; await this.call('POST', a, '/send', { json: { items, pass: this.passFor(a), eph: true } }); } catch { /* only a typing note */ } }
  async read(id, upTo = Infinity) {
    const v = this.convs.get(id); if (!v || (!v.unread && !v.mark)) return;
    const by = new Map(), ops = [], now = this.now();
    for (const m of this.list(id)) if (m.from !== this.me && !m.rd && m.ts <= upTo && m.kind !== 'note') { m.rd = now; if (m.ttl) m.exp = now + m.ttl * 1000; ops.push(['msgs', m.id, m]); by.set(m.from, [...(by.get(m.from) || []), m.rid || m.id]); }
    v.unread = 0; v.mark = 0; v.ment = 0; v.nudged = 0; ops.push(['convs', id, v]); this.save(...ops);
    if (this.self.settings.read && !v.req) for (const [a, ids] of by) if (this.contacts.get(a)?.state !== 'blocked') this.receipt(a, 'r', ids);
    this.toSelf({ op: 'read', id, ts: now }); this.onChange('convs');
  }
  receipt(a, k, ids) {
    if (!this.passFor(a)) return;
    const key = `${a}|${k}`; this.pendingRc.set(key, [...(this.pendingRc.get(key) || []), ...ids]);
    clearTimeout(this.rcTimer); this.rcTimer = setTimeout(() => { for (const [kk, l] of this.pendingRc) { const [x, y] = kk.split('|'); for (let i = 0; i < l.length; i += 200) this.queue(x, { t: 'rc', k: y, ids: l.slice(i, i + 200) }); } this.pendingRc.clear(); }, 400);
  }
  saveDraft(d) { d.ts = this.now(); this.drafts.set(d.id, d); this.onChange('drafts'); return this.save(['drafts', d.id, d]); }
  /** An unfinished letter follows me to my other devices when I leave it. Files stay where they were added. */
  shareDraft(id) { const d = this.drafts.get(id); if (!d || d.shared === d.ts) return; d.shared = d.ts; this.save(['drafts', id, d]); const { files, shared, ...x } = d; this.toSelf({ op: 'draft', d: { ...x, n: files?.length || 0 } }); }
  dropDraft(id) { if (this.drafts.get(id)?.shared) this.toSelf({ op: 'undraft', id }); this.drafts.delete(id); this.onChange('drafts'); return this.save(['drafts', id, null]); }

  // ------------------------------------------------------------------ groups
  makeGroup(name, people) {
    people = [...new Set(people)].filter((a) => a !== this.me);
    if (!people.length || people.length + 1 > MAX_GROUP) throw new MailError('many');
    if (this.groups().filter((v) => !v.left && !v.invited).length + 2 > w.LIMITS.passes) throw new MailError('many');
    const gid = newId(), v = this.conv('g:' + gid, { kind: 'group', gid, name: clean(name, 60) || 'Group', admin: this.me, rv: 1, gpn: 0 });
    v.members = [{ a: this.me, n: this.self.name, p: this.groupPass(gid), in: 1 }, ...people.map((a) => ({ a, n: this.contacts.get(a)?.their || '' }))];
    v.last = this.now(); this.saveConv(v); this.note(v, this.me, 'made');
    this.addPass(this.groupPass(gid)); this.roster(v); this.toSelf({ op: 'group', v }); this.onChange('convs');
    return v;
  }
  groups() { return [...this.convs.values()].filter((v) => v.kind === 'group'); }
  async addPass(p, del = []) { try { const a = await this.call('PUT', this.me, '/passes', { auth: true, json: { add: p ? [this.passHash(p)] : [], del: del.map((x) => this.passHash(x)) } }); if (a.status !== 200) throw 0; } catch { this.self.passTodo = [...(this.self.passTodo || []), [p, del]]; this.saveSelf(); } }
  /** The person who made the group tells everyone who is in it. */
  roster(v, extra = [], more = {}) {
    const p = { t: 'gi', ...more, g: v.gid, gn: v.name, rv: v.rv, m: v.members.map(({ a, n, p: pp, in: i }) => ({ a, n, ...(i ? { p: pp, in: 1 } : {}) })), ttl: v.ttl || 0 };
    for (const a of [...v.members.map((m) => m.a), ...extra]) if (a !== this.me) this.queue(a, { ...p, ...(v.members.find((m) => m.a === a)?.in ? {} : { m: p.m.map(({ p: _, ...o }) => o) }) });
  }
  joinGroup(id) {
    const v = this.convs.get(id); if (!v?.invited) return; delete v.invited; delete v.req;
    const p = this.groupPass(v.gid), me = v.members.find((m) => m.a === this.me); if (me) { me.in = 1; me.p = p; me.n = this.self.name; }
    this.addPass(p); this.saveConv(v); this.queue(v.admin, { t: 'gj', g: v.gid, gp: p }); this.toSelf({ op: 'group', v }); this.onChange('convs');
  }
  leaveGroup(id) { const v = this.convs.get(id); if (!v || v.left) return; this.toAll(v, { t: 'gl' }); if (v.invited) this.queue(v.admin, { t: 'gl', g: v.gid }); this.addPass(null, [this.groupPass(v.gid)]); v.left = 1; delete v.invited; delete v.offer; delete v.willing; delete v.asked; delete v.pend; this.saveConv(v); this.toSelf({ op: 'group', v }); this.onChange('convs'); }
  changeGroup(id, { name, add = [], remove = [] }) {
    const v = this.convs.get(id); if (v.admin !== this.me || v.left) return;
    if (name) { v.name = clean(name, 60) || v.name; this.note(v, this.me, 'named', { x: v.name }); }
    const gone = v.members.filter((m) => remove.includes(m.a) && m.a !== this.me).map((m) => m.a);
    v.members = v.members.filter((m) => !gone.includes(m.a));
    for (const a of add) if (!v.members.some((m) => m.a === a) && v.members.length < MAX_GROUP) { v.members.push({ a, n: this.contacts.get(a)?.their || '' }); this.note(v, this.me, 'added', { who: a }); }
    for (const a of gone) this.note(v, this.me, 'removed', { who: a });
    if (gone.includes(v.asked)) delete v.asked;
    if (gone.length) this.newGroupPass(v);
    v.rv++; this.saveConv(v); this.roster(v, gone); this.toSelf({ op: 'group', v }); this.onChange('convs');
  }
  /** Hands the group to someone else in it. Everyone has to follow, and 0.3.0 can't, so it waits until all have a newer version. */
  tooOld(v) { return v.members.filter((m) => m.a !== this.me && !(this.contacts.get(m.a)?.fv >= 2)).map((m) => m.a); }
  /** Someone still thinking about an invitation would be left with the old owner, so the group waits for them. */
  openInvites(v) { return v.members.filter((m) => m.a !== this.me && !m.in).map((m) => m.a); }
  handOver(id, a) {
    const v = this.convs.get(id); if (!v || v.admin !== this.me || v.left || a === this.me || !v.members.some((m) => m.a === a && m.in)) return;
    if (this.openInvites(v).length) throw new MailError('openinv');
    if (this.tooOld(v).length) throw new MailError('oldver');
    if (v.asked && v.asked !== a) this.queue(v.asked, { t: 'go', g: v.gid, off: 1 });
    v.asked = a; v.askedAt = this.now(); this.saveConv(v); this.queue(a, { t: 'go', g: v.gid }); this.toSelf({ op: 'group', v }); this.onChange('convs');
  }
  /** My answer when the owner asks me to look after the group. Nobody becomes an owner without saying yes. */
  takeBackOffer(id) { const v = this.convs.get(id); if (!v?.asked) return; this.queue(v.asked, { t: 'go', g: v.gid, off: 1 }); delete v.asked; this.saveConv(v); this.toSelf({ op: 'group', v }); this.onChange('convs'); }
  answerOwner(id, yes) { const v = this.convs.get(id); if (!v?.offer) return; delete v.offer; if (yes) v.willing = { a: v.admin, t: this.now() }; else delete v.willing; this.saveConv(v); this.queue(v.admin, { t: 'ga', g: v.gid, y: yes ? 1 : 0 }); this.toSelf({ op: 'group', v }); this.onChange('convs'); }
  passOn(v, a) {
    delete v.asked; if (this.tooOld(v).length || this.openInvites(v).length) { this.note(v, a, 'notyet'); this.saveConv(v); this.queue(a, { t: 'go', g: v.gid, off: 1 }); this.onChange('convs'); return; }
    v.rv++; v.admin = a; this.saveConv(v); this.note(v, this.me, 'owner', { who: a }); this.roster(v, [], { adm: a }); this.toSelf({ op: 'group', v }); this.onChange('convs');
  }
  newGroupPass(v) { const old = this.groupPass(v.gid); v.gpn = (v.gpn || 0) + 1; const p = this.groupPass(v.gid), me = v.members.find((m) => m.a === this.me); if (me) me.p = p; this.addPass(p, [old]); return p; }

  // ------------------------------------------------------------------ sending
  queue(a, p, { mid = null, at = 0 } = {}) {
    if (a !== this.me && this.contacts.get(a)?.state === 'blocked' && !p.g) return;
    this.seq = Math.max(this.now() * 1000, (this.seq || 0) + 1);
    const o = { id: String(this.seq), a, p, mid, at, tries: 0, next: 0 };
    this.out.set(o.id, o); this.save(['out', o.id, o]); this.pump();
  }
  /** Things only my own other devices need to know. */
  toSelf(p) { if (this.self.profile.devs.length > 1) this.queue(this.me, { t: 'sync', ...p }); }
  syncMsg(m) { this.toSelf({ op: 'msg', m, v: this.convs.get(m.conv) }); }
  syncContact(c) { const { prof, relay, ...x } = c; this.toSelf({ op: 'contact', c: x }); }
  pump() {
    if (this.stopped || this.batch || this.problem === 'storage') return;
    clearTimeout(this.pumpTimer);
    const now = this.now(), next = new Map(); let soon = Infinity;
    for (const o of [...this.out.values()].sort((x, y) => Number(x.id) - Number(y.id))) {
      if (o.failed || next.has(o.a)) continue;
      if (o.at > now) { soon = Math.min(soon, o.at); continue; } // a letter that waits doesn't hold up the rest
      next.set(o.a, o);
    }
    for (const [a, o] of next) {
      if (this.busy.has(a)) continue;
      if (o.next > now) { soon = Math.min(soon, o.next); continue; }
      this.busy.add(a);
      this.deliver(o).catch((e) => { o.tries++; o.next = this.now() + Math.min(300000, 2000 * 2 ** Math.min(o.tries, 8)); this.keep(o); if (!(e instanceof MailError)) this.lastError = e; }).finally(() => { this.busy.delete(a); this.pump(); });
    }
    if (soon < Infinity) this.pumpTimer = setTimeout(() => this.pump(), Math.min(60000, Math.max(20, soon - now)));
  }
  mark(o, s) { const m = o.mid && this.msgs.get(o.mid); if (!m || !m.to) return; const rank = { q: 0, st: 0, s: 1, d: 2, r: 3 }; if (rank[m.to[o.a]] > rank[s]) return; m.to[o.a] = s; this.save(['msgs', m.id, m]); this.onChange('msgs'); }
  fail(o, why) { o.failed = why; this.mark(o, 'f:' + why); if (o.mid) this.keep(o); else { this.out.delete(o.id); this.save(['out', o.id, null]); } }
  keep(o) { return this.out.has(o.id) ? this.save(['out', o.id, o]) : this.saving; }
  done(o) { this.out.delete(o.id); return this.save(['out', o.id, null]); }

  async deliver(o) {
    for (let round = 0; round < 6; round++) {
      if (o.p.at?.length && !o.sentFiles) { const at = []; for (const f of o.p.at) { const u = await this.upload(o.a, f); if (typeof u === 'string') return this.fail(o, u); at.push(u); } o.p = { ...o.p, at }; o.sentFiles = 1; this.keep(o); }
      if (!o.items) {
        try { o.items = await this.encrypt(o.a, this.dress(o)); } catch (e) { if (e.code === 'nomail') return this.fail(o, 'nomail'); throw e; }
        if (!o.items.length) return this.done(o); // no other devices of mine
        o.stamp = null; await this.keep(o);
      }
      await this.saving; if (this.problem === 'storage') { o.items = null; throw new MailError('storage'); } // never send with keys that aren't saved
      const pass = this.passFor(o.a), body = { items: o.items };
      if (pass) body.pass = pass;
      if (o.a === this.me) body.except = this.dev.d;
      if (!pass) {
        if (!WORTH_A_STAMP.has(o.p.t)) return this.done(o);
        if (!o.stamp || w.today(this.now() + this.skew) - o.stamp.day > 0) {
          const price = (await this.peer(o.a)).price;
          if (price < 0) return this.fail(o, 'closed');
          this.mark(o, 'st'); this.stamping.set(o.a, 0);
          try { o.stamp = await this.mine(o.a, w.messageRoot(o.items), Math.max(w.PROOFS, price), this.now() + this.skew, (p) => { this.stamping.set(o.a, p); this.onChange('stamp'); }); } finally { this.stamping.delete(o.a); }
          await this.keep(o);
        }
        body.stamp = o.stamp;
      }
      if (!this.out.has(o.id)) return; // taken back or disappeared while waiting
      const res = await this.call('POST', o.a, '/send', { json: body });
      if (res.status === 200) {
        if (!this.out.has(o.id)) return;
        if (o.mid || o.p.t !== 'rc') for (const it of o.items) { const id = w.hex(sha256(w.unb64(it.e))).slice(0, 32), e = { a: o.a, p: o.p, ts: this.now() }; if (WORTH_A_STAMP.has(o.p.t) || ['ed', 'del', 're', 'ttl'].includes(o.p.t)) { this.sentLog.set(id, e); this.save(['sent', id, e]); } }
        const sent = o.mid && this.msgs.get(o.mid), at = sent && this.convs.get(sent.conv); if (at && sent.ts > (at.last || 0) && sent.ts <= this.now() + this.skew + 60000) { at.last = sent.ts; this.saveConv(at); }
        this.mark(o, 's'); return this.done(o);
      }
      const known = this.contacts.get(o.a)?.prof?.ver;
      if (res.status === 409 && o.a !== this.me && w.openRecord('profile', res.body.profile, o.a)?.ver < known) return this.fail(o, 'old');
      if (res.status === 409) { if (o.a === this.me) this.adoptProfile(res.body.profile); else if (!this.takeProfile(o.a, res.body.profile)) return this.fail(o, 'refused'); o.items = null; continue; }
      if (res.status === 402) {
        if (pass) { const c = this.contacts.get(o.a); if (c) { c.pass = null; this.saveContact(c); } for (const v of this.groups()) for (const m of v.members) if (m.a === o.a && m.p) { delete m.p; this.saveConv(v); } if (o.a === this.me) await this.call('PUT', this.me, '/passes', { auth: true, json: { add: [this.passHash(this.myPass)] } }); }
        o.stamp = null; await this.peer(o.a, { fresh: true }); continue;
      }
      if (res.status === 403) return this.fail(o, 'closed');
      if (res.status === 404) return this.fail(o, 'nomail');
      if (res.status === 400 || res.status === 413) return this.fail(o, 'refused');
      if (res.status === 507 && o.mid) this.mark(o, 'q');
      throw new MailError('busy');
    }
    throw new MailError('busy');
  }
  /** Adds who I am and, for people I write to, the pass that lets them answer free of postage. */
  dress(o) {
    if (o.a === this.me) return o.p;
    const p = { ...o.p }, c = this.contacts.get(o.a);
    if (this.self.name) p.n = this.self.name;
    p.fv = FEATURES;
    if (c && ['friend', 'out'].includes(c.state)) p.p = this.myPass;
    return p;
  }
  async encrypt(a, payload) {
    const prof = await this.peer(a), devs = prof.devs.filter((d) => !(a === this.me && d === this.dev.d));
    const stale = (d) => this.renew.has(`${a}|${d}`), need = devs.filter((d) => stale(d) || !(this.sessions.get(`${a}|${d}`) || []).length || !this.sessions.get(`${a}|${d}`)[0].ik);
    const got = {};
    if (need.length) {
      const res = await this.call('GET', a, `/keys?d=${need.join(',')}`);
      if (res.status !== 200) throw new MailError(res.status === 404 ? 'nomail' : 'busy');
      for (const d of need) { const dev = r.readDevice(res.body.devs?.[d]?.rec, a); if (dev && dev.d === d) got[d] = { dev, one: res.body.devs[d].one }; }
    }
    // From here on nothing waits, so two messages can never use the same key.
    const items = [];
    for (const d of devs) {
      const key = `${a}|${d}`; let list = this.sessions.get(key) || [];
      if (!list.length || !list[0].ik || (stale(d) && got[d])) {
        if (!got[d]) { if (!list.length) { this.takeProfileLater(a); throw new MailError('busy', 'device keys'); } }
        else { const s = r.startSession(this.dev, this.cert, a, got[d].dev, got[d].one); s.ik = got[d].dev.ik; list = [s, ...list].slice(0, 5); this.renew.delete(key); }
      }
      const s = list[0]; items.push({ d, e: w.b64(r.encryptTo(this.dev, s, s.ik, payload)) });
      this.sessions.set(key, list); this.save(['sessions', key, list]);
    }
    return items;
  }
  takeProfileLater(a) { const c = this.contacts.get(a); if (c) delete c.prof; }
  async upload(a, f) {
    const bytes = await this.store.getFile(fileKey(this.me, f)); if (!bytes) return 'refused';
    const box = r.sealFile(bytes), id = newId(), res = await this.call('PUT', a, `/blob/${id}`, { bytes: box.box, pass: this.passFor(a) || '' });
    if (res.status === 402) return 'files'; if (res.status === 413) return 'big'; if (res.status !== 200) throw new MailError('busy');
    return { ...f, b: id, in: a, k: box.key, hs: box.h };
  }
  /** Bytes of an attached file, fetched and opened the first time. */
  async file(m, f) {
    const key = fileKey(m.from, f), have = await this.store.getFile(key); if (have) return have;
    if (!f.b) throw new MailError('nofile');
    const res = await this.call('GET', f.in, `/blob/${f.b}`);
    if (res.status !== 200) throw new MailError(res.status === 404 ? 'nofile' : 'offline');
    const bytes = r.openFile(f.k, f.hs, res.body);
    await this.store.putFile(key, bytes);
    return bytes;
  }

  // ------------------------------------------------------------------ receiving
  connect() {
    if (this.stopped) return;
    const u = new URL(this.url(this.me, '/live')), again = () => { if (this.stopped) return; this.setOnline(false); this.wsTries = (this.wsTries || 0) + 1; clearTimeout(this.retryTimer); this.retryTimer = setTimeout(() => this.connect(), Math.min(60000, 1000 * 2 ** Math.min(this.wsTries, 6)) * (0.7 + Math.random() * 0.6)); this.poll(); };
    let s;
    try { s = this.net.socket(u.href.replace(/^http/, 'ws')); } catch { again(); return; }
    this.ws = s;
    s.onmessage = (t) => {
      if (t === 'pong') { this.lastPong = this.now(); return; }
      let m; try { m = JSON.parse(t); } catch { return; }
      if (m.t === 'hi') s.send(JSON.stringify({ d: this.dev.d, sig: w.signRequest(this.wallet, 'LIVE', u.host, `${m.c}/${this.dev.d}`, null, Math.round(this.now() + this.skew)) }));
      else if (m.t === 'ok') { this.wsTries = 0; this.lastPong = this.now(); this.setOnline(true); this.poll(); this.pump(); }
      else if (m.t === 'mail') this.take(m.m);
      else if (m.t === 'eph') this.takeEphemeral(m.e);
      else if (m.t === 'prof') this.refreshSelf().catch(() => {});
    };
    s.onclose = () => { if (this.ws === s) { this.ws = null; again(); } };
  }
  setOnline(v) { if (this.online !== v) { this.online = v; if (v) for (const o of this.out.values()) if (!o.failed) o.next = 0; this.onChange('online'); } }
  async poll() {
    if (this.polling || this.stopped) return; this.polling = true;
    let after = '';
    try { for (let i = 0; i < 50; i++) { const t0 = this.now(), res = await this.call('GET', this.me, `/mail?d=${this.dev.d}${after && '&after=' + after}`, { auth: true }); if (res.status !== 200) { if (res.status === 404) { this.problem = 'gone'; this.onChange('problem'); } break; } if (Number.isFinite(res.body.now)) this.skew = Math.round(res.body.now - (t0 + this.now()) / 2); if (res.body.ver && res.body.ver !== this.self.profile.ver) await this.refreshSelf(); if (this.stopped) break; if (res.body.m.length) await this.take(res.body.m); if (res.body.missed) { this.self.missed = (this.self.missed || 0) + res.body.missed; await this.saveSelf(); this.onChange('self'); this.call('POST', this.me, '/ack', { auth: true, json: { d: this.dev.d, ids: [], missed: res.body.missed } }).catch(() => {}); } if (!res.body.more || !/^\d+$/.test(res.body.last || '')) break; after = res.body.last; } }
    catch { /* offline: the live connection keeps trying */ } finally { this.polling = false; }
  }
  /** Something couldn't be checked: ask for it again soon, without waiting for a new connection. */
  lookLater() { if (this.laterTimer || this.stopped) return; this.laterWait = Math.min((this.laterWait || 2500) * 2, 300000); this.laterTimer = setTimeout(() => { this.laterTimer = null; this.poll().then(() => { if (!this.laterTimer) this.laterWait = 0; }); }, this.laterWait); this.laterTimer.unref?.(); }
  /** Open what arrived, save it, and only then tell the relay it can let go. */
  take(list) { const p = this.taking.then(() => this.takeNow(list)); this.taking = p.catch(() => {}); return p; }
  /**
   * Was the device this came from on its owner's signed list? 'later' when that can't be found out now.
   * Anyone can write any sender on an envelope, so nothing is looked up for a message that doesn't open.
   */
  async listed(it) {
    let head, box; try { ({ head, box } = r.openEnvelope(this.dev, w.unb64(it.e))); } catch { return true; } // not for me to open: openOne deals with it
    const { a, d } = head, own = a === this.me, c = own ? null : this.contacts.get(a);
    if (!own && (!c?.prof || !['friend', 'out', 'group'].includes(c.state))) return true;
    if ((own ? this.self.profile : c.prof).devs.includes(d)) { if (c && this.now() - Math.max(c.profAt || 0, c.profTry || 0) > DAY && this.online) { c.profTry = this.now(); this.peer(a, { fresh: true }).catch(() => {}); } return true; }
    const got = Number.isFinite(it.at) ? it.at : this.now() + this.skew;
    if (!own && c.gone?.[d]) return got <= c.gone[d] + 120000; // sent before its owner took it off the list
    try { r.decryptFrom(this.dev, this.sessions.get(`${a}|${d}`) || [], head, box); } catch { return false; }
    try {
      if (own) { await this.refreshSelf(); return this.self.profile.devs.includes(d); }
      // One look is enough for everything that reached the relay before it.
      const p = (c.profAt || 0) + this.skew > got + 5000 ? c.prof : await this.peer(a, { fresh: true });
      return p.devs.includes(d) || got <= (c.gone?.[d] || p.ts || 0) + 120000;
    } catch (e) { return e.code === 'nomail' ? true : 'later'; }
  }
  async takeNow(list) {
    const ids = [];
    for (const it of list) {
      if (typeof it?.id !== 'string' || typeof it.e !== 'string' || this.problem === 'storage') continue;
      if (!this.seen.has(it.id)) { const ok = await this.listed(it); if (ok === 'later') { this.lookLater(); continue; } if (!ok) { this.seen.set(it.id, this.now()); this.save(['seen', it.id, this.now()]); } }
      ids.push(it.id);
      if (this.seen.has(it.id)) continue;
      // The message, its used-up key and "seen" are saved together, so a crash can't leave one without the others.
      this.batch = []; this.seen.set(it.id, this.now());
      try { this.openOne(it); } catch (e) { this.lastError = e; }
      const ops = this.batch; this.batch = null;
      this.save(...ops, ['seen', it.id, this.now()]); this.pump();
    }
    if (!ids.length) return;
    await this.saving;
    if (this.problem === 'storage') return; // not safely kept: leave it on the relay
    this.call('POST', this.me, '/ack', { auth: true, json: { d: this.dev.d, ids } }).catch(() => {});
  }
  unwrap(bytes) {
    const { head, box } = r.openEnvelope(this.dev, bytes), key = `${head.a}|${head.d}`, list = this.sessions.get(key) || [];
    const o = r.decryptFrom(this.dev, list, head, box);
    if (o.fresh) o.session.ik = o.session.ikA;
    const rest = list.filter((s) => s.sid !== o.session.sid);
    this.sessions.set(key, [o.session, ...rest].slice(0, 5)); this.save(['sessions', key, this.sessions.get(key)]);
    if (o.usedOne != null) { delete this.dev.one[o.usedOne]; this.saveSelf(); }
    return { from: head.a, dev: head.d, p: o.payload };
  }
  openOne(it) {
    const bytes = w.unb64(it.e); let o;
    try { o = this.unwrap(bytes); }
    catch (e) {
      // Not openable (for example this device was restored from an old copy). Ask someone I know to send it again, once.
      this.lastError = e; let head; try { head = r.openEnvelope(this.dev, bytes).head; } catch { return; }
      const c = this.contacts.get(head.a);
      if (head.a === this.me || (c && ['friend', 'out'].includes(c.state))) { const k = `${head.a}|${head.d}`, last = this.renewed.get(k) || 0; if (this.now() - last > 3600000) { this.renewed.set(k, this.now()); this.renew.add(k); } this.queue(head.a, { t: 'retry', e: it.id }); }
      return;
    }
    if (o.from === this.me) { if (o.p.t === 'sync') this.takeSync(o.p, o.dev); else if (o.p.t === 'retry') this.resend(this.me, o.p.e); return; }
    let paid = null;
    if (it.st) { const mine = Array.isArray(it.st.h) && it.st.h.some(([d, h]) => d === this.dev.d && h === w.hex(sha256(bytes))); paid = mine && w.checkStamp(it.st, this.me, w.rootFromHashes(it.st.h), it.st.p, this.now(), { days: 40 }) && it.st.p >= Math.min(w.PRICE.light, Math.max(1, this.self.profile.price)) ? it.st.p : 0; }
    const now = this.now() + this.skew, at = Number.isFinite(it.at) && it.at > 1.6e12 && it.at <= now + DAY ? Math.min(it.at, now) : now;
    this.handle(o.from, o.p, at, paid);
  }
  takeEphemeral(e) { try { const h = r.openEnvelope(this.dev, w.unb64(e)).head; if (!this.contacts.get(h.a)?.prof?.devs.includes(h.d)) return; const o = this.unwrap(w.unb64(e)); if (o.p.t === 'ty' && this.contacts.get(o.from)?.state !== 'blocked') { const id = o.p.g ? 'g:' + o.p.g : 'd:' + o.from; if (!this.convs.has(id)) return; this.typing.set(id, { a: o.from, t: this.now() }); this.onChange('typing'); } } catch { /* nothing lost */ } }
  resend(a, id) { const e = this.sentLog.get(id); if (!e || e.a !== a || e.again) return; e.again = 1; this.save(['sent', id, e]); this.queue(a, e.p); }

  handle(a, p, at, paid) {
    if (!p || typeof p !== 'object') return;
    let c = this.contacts.get(a);
    if (c?.state === 'blocked') return;
    const g = w.isId(p.g) ? this.convs.get('g:' + p.g) : null, member = g?.members.find((m) => m.a === a);
    const named = typeof p.n === 'string' ? clean(p.n, 30) : null;
    if (!c || c.state === 'none') {
      if (member) { c = this.touch(a, 'group'); } else if (!CONTENT.has(p.t)) return; else c = this.touch(a, 'request');
    }
    if (named != null && named !== c.their) { const was = c.their, v = this.convs.get('d:' + a); c.their = named; if (was && v && !v.req && this.now() - (c.renAt || 0) > 60000) { c.renAt = this.now(); this.note(v, a, 'renamed', { was, x: named }); } }
    if (typeof p.p === 'string' && /^[0-9a-f]{32}$/.test(p.p)) c.pass = p.p;
    if (Number.isInteger(p.fv) && p.fv > 0 && p.fv < 1000) c.fv = p.fv;
    if (c.state === 'out' && ['ok', 'msg', 'mail'].includes(p.t) && !p.g) { c.state = 'friend'; this.syncContact(c); this.queue(a, { t: 'pass' }); }
    this.saveContact(c);
    const inGroup = !!(g && member && !g.left && !g.invited), stranger = !inGroup && ['request', 'group'].includes(c.state);
    const ts = Number.isFinite(p.ts) && p.ts <= at + 300000 && p.ts > at - 31 * DAY ? p.ts : at;
    const own = (id) => { if (!w.isId(id)) return null; const all = [id, ...(this.alias.get(id) || [])].map((x) => this.msgs.get(x)).filter((m) => m && ours(m)); return all.find((m) => m.from === a) || all[0] || null; };
    const ours = (m) => { const v = this.convs.get(m.conv); return v && (!p.g || v.gid === p.g) && (v.kind === 'dm' ? v.a === a : v.kind === 'group' ? v.members.some((x) => x.a === a) : v.people.includes(a)); };
    switch (p.t) {
      case 'msg': case 'mail': {
        if (!w.isId(p.id)) return;
        let v, started = true, id0 = p.id;
        // Someone else already used this number: keep both messages apart instead of dropping one.
        if (this.msgs.has(id0)) { if (this.msgs.get(id0).from === a) return; id0 = w.hex(sha256(w.utf8(`${a}|${p.id}`))).slice(0, 32); if (this.msgs.has(id0)) return; }
        const m = { id: id0, ...(id0 !== p.id ? { rid: p.id } : {}), from: a, ts, kind: p.t, x: cleanText(p.x) };
        if (p.t === 'msg') {
          if (p.g) { if (!g || !member || g.left || g.invited) return; v = g; }
          else v = this.dm(a);
        } else {
          if (!w.isId(p.th)) return;
          const l = (x) => (Array.isArray(x) ? [...new Set(x)].filter(w.isAddress).slice(0, 50) : []);
          m.su = clean(p.su, 200); m.tos = l(p.to); m.cc = l(p.cc);
          let id = 'l:' + p.th; const old = this.convs.get(id);
          if (old && !old.people.includes(a)) id = `l:${p.th}:${a.slice(0, 16)}`; // a stranger can't slip into a thread
          started = !this.convs.has(id);
          v = this.conv(id, { kind: 'letter', su: m.su, people: [] });
          v.people = [...new Set([...v.people, a, ...m.tos, ...m.cc])].filter((x) => x !== this.me).slice(0, 60);
        }
        m.conv = v.id;
        if (w.isId(p.re)) m.re = own(p.re)?.id || p.re;
        const files = (Array.isArray(p.at) ? p.at : []).slice(0, MAX_FILES).map(cleanFile).filter(Boolean);
        if (files.length && !stranger) m.at = files;
        if (p.brc && w.isAddress(p.brc.a) && /^\d{1,8}(\.\d{1,8})?$/.test(String(p.brc.v))) m.brc = { a: p.brc.a, v: String(p.brc.v), n: clean(p.brc.n, 80) };
        if (p.poll && Array.isArray(p.poll.o)) { const o = p.poll.o.slice(0, 8).map((x) => clean(x, 80)).filter(Boolean); if (o.length > 1) m.poll = { q: clean(p.poll.q, 160), o }; }
        if (m.poll && m.poll.o.length === 3) { const ev = cleanEvent(p.ev); if (ev) m.ev = ev; }
        if (p.t === 'msg') { const li = cleanList(p.li); if (li) { m.li = li; m.x = listText(li); } }
        if (p.g && Array.isArray(p.mn) && p.mn.length <= MAX_GROUP && p.mn.includes(this.me) && [this.self.name, member?.a ? this.publicName(g, this.me) : ''].some((y) => hasName(m.x, y))) m.mn = 1;
        if (p.who && w.isAddress(p.who.a)) m.who = { a: p.who.a, n: clean(p.who.n, 30) };
        if (Number.isInteger(p.ttl) && p.ttl > 0 && p.ttl <= 366 * 86400) m.ttl = p.ttl;
        if (paid) m.paid = paid;
        if (!m.x.trim() && !m.at && !m.brc && !m.poll && !m.who && !m.su) { if (!files.length) return; m.nofile = files.length; }
        if (stranger && started) v.req = a; // a stranger answering a friend's letter doesn't take the friend's thread with them
        this.addMsg(m, { unread: true });
        this.typing.delete(v.id);
        if (!stranger && !p.g) this.receipt(a, 'd', [p.id]);
        this.onChange('msgs'); if (!v.muted || m.mn) this.onNew(m, v);
        break;
      }
      case 'dev': if (c.prof && Number.isInteger(p.v) && p.v > c.prof.ver) this.taking = this.taking.then(() => this.peer(a, { fresh: true })).catch(() => {}); break;
      case 'ok': case 'pass': this.onChange('contacts'); break;
      case 'rc': for (const id of (Array.isArray(p.ids) ? p.ids : []).slice(0, 200)) { const m = own(id); if (m && m.from === this.me && m.to && a in m.to && !String(m.to[a]).startsWith('f')) { const to = p.k === 'r' ? 'r' : 'd'; if (m.to[a] !== 'r') { m.to[a] = to; this.save(['msgs', m.id, m]); } } } this.onChange('msgs'); break;
      case 're': { const m = own(p.id); if (!m || m.gone) return; m.rx ??= {}; const e = [...String(p.e || '')].slice(0, 8).join(''); if (e && /\p{Extended_Pictographic}/u.test(e)) m.rx[a] = e; else delete m.rx[a]; if (m.brc && m.from === a) m.got = e === '✅' ? at : 0; this.save(['msgs', m.id, m]); this.onChange('msgs'); break; }
      case 'vote': { const m = own(p.id); if (!m?.poll) return; m.v ??= {}; if (Number.isInteger(p.i) && p.i >= 0 && p.i < m.poll.o.length) m.v[a] = p.i; else delete m.v[a]; this.save(['msgs', m.id, m]); this.onChange('msgs'); break; }
      case 'ed': { const m = own(p.id); if (!m || m.from !== a || m.gone || m.li) return; const x = cleanText(p.x); if (!x.trim()) return; m.x = x; m.ed = at; this.save(['msgs', m.id, m]); this.onChange('msgs'); break; }
      case 'del': { const m = own(p.id); if (!m || m.from !== a) return; this.blank(m); this.onChange('msgs'); break; }
      case 'ttl': { const v = p.g ? g : this.convs.get('d:' + a); if (!v || (p.g && !member) || !Number.isInteger(p.s) || p.s < 0 || p.s > 366 * 86400) return; v.ttl = p.s; this.saveConv(v); this.note(v, a, 'ttl', { s: p.s }, ts); this.onChange('msgs'); break; }
      case 'li': { const m = own(p.id); if (!m?.li || m.gone || (p.g ? !inGroup : stranger)) return; if (listApply(m, p, a)) { this.save(['msgs', m.id, m]); this.onChange('msgs'); } break; }
      case 'go': if (inGroup && g.admin === a) { if (p.off) { delete g.offer; delete g.willing; } else { g.offer = this.now(); g.mark = 1; } this.saveConv(g); this.onChange('convs'); } break;
      case 'ga': if (inGroup && g.admin === this.me && g.asked === a && member.in) { if (p.y && this.now() - (g.askedAt || 0) >= 7 * DAY) { delete g.asked; this.note(g, a, 'late'); this.saveConv(g); this.queue(a, { t: 'go', g: g.gid, off: 1 }); this.toSelf({ op: 'group', v: g }); this.onChange('convs'); } else if (p.y) this.passOn(g, a); else { delete g.asked; this.note(g, a, 'nothanks'); this.saveConv(g); this.onChange('convs'); } } break;
      case 'pin': { const v = p.g ? g : this.convs.get('d:' + a), m = own(p.id); if (!v || (p.g && !inGroup) || (!p.g && stranger) || !m || m.gone || m.conv !== v.id) return; if (p.on) { if (v.pin === m.id) return; v.pin = m.id; this.note(v, a, 'pinned', {}, ts); } else if (v.pin === m.id) v.pin = ''; this.saveConv(v); this.onChange('msgs'); break; }
      case 'retry': if (w.isId(p.e)) this.resend(a, p.e); break;
      case 'gi': this.takeRoster(a, c, p, at, stranger); break;
      case 'gj': { if (!g || g.admin !== this.me || g.invited || g.req || g.left || !member || !/^[0-9a-f]{32}$/.test(p.gp || '')) return; const first = !member.in; member.in = 1; member.p = p.gp; if (named) member.n = named; g.rv++; this.saveConv(g); if (first) this.note(g, a, 'joined'); this.roster(g); this.onChange('convs'); break; }
      case 'gl': { if (!g || !member) return; g.members = g.members.filter((m) => m.a !== a); if (g.asked === a) delete g.asked; if (g.pend) delete g.pend[a]; this.note(g, a, 'left'); if (a === g.admin) g.noadmin = 1; if (g.admin === this.me && !g.invited && !g.req && !g.left) { g.rv++; this.newGroupPass(g); this.roster(g); } this.saveConv(g); this.onChange('convs'); break; }
    }
  }
  takeRoster(a, c, p, at, stranger) {
    if (!w.isId(p.g) || !Array.isArray(p.m) || p.m.length > MAX_GROUP || !Number.isInteger(p.rv)) return;
    const id = 'g:' + p.g, old = this.convs.get(id);
    // The new owner's first list can arrive before the news that the group was handed over: keep it until then.
    if (old && old.admin !== a && !old.invited && !old.left && !old.req && p.rv > old.rv && p.rv <= old.rv + 1000 && old.members.some((x) => x.a === a && x.in)) {
      const had = old.pend?.[a]; if (!had || p.rv > had.p.rv) { old.pend = { ...old.pend, [a]: { at, p: { g: p.g, gn: clean(p.gn, 60), rv: p.rv, m: p.m.map((x) => ({ a: String(x?.a).slice(0, 64), n: clean(x?.n, 30), ...(x?.in ? { in: 1 } : {}), ...(typeof x?.p === 'string' ? { p: x.p.slice(0, 32) } : {}) })) } } }; this.saveConv(old); }
      return;
    }
    if (old && (old.admin !== a || p.rv <= old.rv)) return;
    const seen = new Set(), m = p.m.filter((x) => x && w.isAddress(x.a) && !seen.has(x.a) && seen.add(x.a)).map((x) => ({ a: x.a, n: clean(x.n, 30), ...(x.in ? { in: 1 } : {}), ...(/^[0-9a-f]{32}$/.test(x.p || '') ? { p: x.p } : {}) }));
    const inIt = m.some((x) => x.a === this.me), name = clean(p.gn, 60) || 'Group';
    if (!old) { if (!inIt || this.groups().filter((x) => x.invited && x.admin === a).length >= 5) return; const v = this.conv(id, { kind: 'group', gid: p.g, admin: a, gpn: 0 }); Object.assign(v, { name, members: m, rv: p.rv, invited: 1, ttl: Number.isInteger(p.ttl) && p.ttl > 0 && p.ttl <= 366 * 86400 ? p.ttl : 0, unread: 1, last: at }); if (stranger) v.req = a; this.saveConv(v); this.onChange('convs'); this.onNew({ from: a, kind: 'invite', conv: id }, v); return; }
    if (old.left && inIt) { old.left = 0; old.invited = 1; old.unread = 1; }
    if (!inIt) { delete old.offer; delete old.willing; delete old.pend; if (!old.left) { old.left = 1; this.note(old, a, 'youout', {}, at); this.addPass(null, [this.groupPass(p.g)]); } old.rv = p.rv; this.saveConv(old); this.onChange('convs'); return; }
    if (old.name !== name) this.note(old, a, 'named', { x: name }, at);
    const was = new Map(old.members.map((x) => [x.a, x]));
    let lost = false;
    for (const x of m) if (x.in && !was.get(x.a)?.in && x.a !== this.me && x.a !== a) this.note(old, x.a, 'joined', {}, at);
    for (const x of old.members) if (!m.some((y) => y.a === x.a) && x.a !== this.me) { lost = true; this.note(old, a, 'removed', { who: x.a }, at); }
    old.name = name; old.rv = p.rv; old.members = m;
    const me = m.find((x) => x.a === this.me);
    // Only for a group I am really in, and only to someone who was in it before; to me only if I said yes.
    const heir = w.isAddress(p.adm) && p.adm !== a && !old.invited && !old.req && !old.left && m.some((x) => x.a === p.adm && x.in) && (p.adm === this.me ? old.willing?.a === a && this.now() - old.willing.t < 7 * DAY : was.get(p.adm)?.in) ? p.adm : null;
    if (heir) { old.admin = heir; delete old.noadmin; delete old.willing; delete old.offer; this.note(old, a, 'owner', { who: heir }, at); }
    if (!old.invited) { const knew = me.in; me.in = 1; me.p = lost ? this.newGroupPass(old) : this.groupPass(p.g); if ((lost || !knew) && old.admin !== this.me) this.queue(old.admin, { t: 'gj', g: p.g, gp: me.p }); }
    const wait = heir && old.pend?.[heir]; if (heir) delete old.pend; else if (old.pend) { for (const [x, y] of Object.entries(old.pend)) if (y.p.rv <= old.rv || !m.some((z) => z.a === x && z.in)) delete old.pend[x]; if (!Object.keys(old.pend).length) delete old.pend; }
    if (heir === this.me) this.toSelf({ op: 'group', v: old }); // my other devices may not have heard my yes yet
    this.saveConv(old); this.onChange('convs');
    if (wait) this.takeRoster(heir, this.contacts.get(heir), wait.p, wait.at, false);
  }

  // ------------------------------------------------------------------ my other devices
  takeSync(p, dev) {
    if (p.op === 'msg' && p.m && p.v) { for (const k of Object.keys(p.m.to || {})) if (['q', 'st'].includes(p.m.to[k])) p.m.to[k] = 's'; if (!this.convs.has(p.v.id)) { const v = structuredClone(p.v); v.unread = 0; this.convs.set(v.id, v); this.save(['convs', v.id, v]); } const old = this.msgs.get(p.m.id); if (old && p.m.gone) { this.blank(old); this.onChange('msgs'); return; } if (old) Object.assign(old, p.m); const m = old || p.m; this.addMsg(m); if (p.m.from === this.me && p.v.kind === 'dm') this.saveContact(this.touch(p.v.a, 'out')); }
    else if (p.op === 'read') { const v = this.convs.get(p.id); if (v) { for (const m of this.list(p.id)) if (m.from !== this.me && !m.rd) { m.rd = p.ts; if (m.ttl) m.exp = p.ts + m.ttl * 1000; this.save(['msgs', m.id, m]); } v.unread = 0; this.saveConv(v); } }
    else if (p.op === 'contact' && w.isAddress(p.c?.a)) { const c = this.contacts.get(p.c.a) || {}; this.saveContact({ ...c, ...p.c }); if (p.c.state === 'friend') for (const v of this.convs.values()) if (v.req === p.c.a) { delete v.req; this.saveConv(v); } }
    else if (p.op === 'conv') { const v = this.convs.get(p.id); if (v) { Object.assign(v, p.f); this.saveConv(v); } }
    else if (p.op === 'group' && p.v?.kind === 'group') { const v = this.convs.get(p.v.id); if (!v || p.v.rv >= v.rv) this.saveConv({ ...p.v, unread: v?.unread || 0 }); }
    else if (p.op === 'draft' && typeof p.d?.id === 'string') { const d = p.d, old = this.drafts.get(d.id), l = (x) => (Array.isArray(x) ? x.filter(w.isAddress).slice(0, 50) : []); if (!old || !(old.ts >= d.ts)) { this.drafts.set(d.id, { id: d.id.slice(0, 40), to: l(d.to), cc: l(d.cc), bcc: l(d.bcc), su: clean(d.su, 200), x: cleanText(d.x), th: d.th || null, re: d.re || null, nudge: d.nudge || 0, ts: d.ts, shared: d.ts, files: old?.files || [], away: Math.max(0, (d.n || 0) - (old?.files?.length || 0)) }); this.save(['drafts', d.id, this.drafts.get(d.id)]); this.onChange('drafts'); } }
    else if (p.op === 'undraft' && typeof p.id === 'string') { this.sentElsewhere = p.id; if (this.drafts.delete(p.id)) { this.save(['drafts', p.id, null]); this.onChange('drafts'); } }
    else if (p.op === 'quick' && Array.isArray(p.l)) { this.self.settings.quick = p.l.filter((x) => typeof x === 'string').slice(0, 30).map((x) => cleanText(x).slice(0, 2000)); this.saveSelf(); }
    else if (p.op === 'star') { const m = this.msgs.get(p.id); if (m) { m.star = p.s; this.save(['msgs', m.id, m]); } }
    else if (p.op === 'del') this.purge((p.ids || []).map((id) => this.msgs.get(id)).filter(Boolean));
    else if (p.op === 'ask') { this.self.alerts = [...(this.self.alerts || []).filter((x) => x.d !== dev), { d: dev, ts: this.now(), ask: 1, n: clean(p.n, 40) }]; this.saveSelf(); this.onChange('self'); return; }
    else if (p.op === 'hist') { this.takeHistory(p.f).catch((e) => { this.lastError = e; }); return; }
    this.onChange('msgs');
  }
  /** Answer "a new device wants your mail" with yes: contacts, groups and messages, locked to my own mailbox. */
  async sendHistory(d) {
    await this.refreshSelf();
    if (!this.self.profile.devs.includes(d)) throw new MailError('gone');
    let n = 5000, bytes; do { bytes = w.utf8(JSON.stringify(this.snapshot(n))); n = Math.floor(n / 2); } while (bytes.length > 8e6 && n > 0);
    const f = await this.attach({ name: 'history', bytes });
    const u = await this.upload(this.me, f); await this.dropFile(f);
    if (typeof u === 'string') throw new MailError(u);
    this.queue(this.me, { t: 'sync', op: 'hist', f: u }); this.quiet(d);
  }
  quiet(d) { this.self.alerts = (this.self.alerts || []).filter((x) => x.d !== d); this.saveSelf(); this.onChange('self'); }
  async takeHistory(f) {
    if (!this.self.asked) return; // only a device that asked, and only once
    const o = cleanFile(f), res = o && await this.call('GET', this.me, `/blob/${o.b}`); if (!o || res.status !== 200) return;
    this.self.asked = 0; await this.saveSelf();
    this.merge(JSON.parse(w.fromUtf8(r.openFile(o.k, o.hs, res.body)))); this.call('DELETE', this.me, `/blob/${o.b}`, { auth: true }).catch(() => {});
  }
  snapshot(max = Infinity) {
    const msgs = [...this.msgs.values()].filter((m) => !m.ttl).sort((x, y) => y.ts - x.ts).slice(0, max);
    return { v: 1, a: this.me, name: this.self.name, sign: this.self.settings.sign, contacts: [...this.contacts.values()].map(({ prof, ...c }) => c), convs: [...this.convs.values()], msgs };
  }
  /** Adds what isn't here yet; never overwrites newer things. */
  merge(d) {
    if (d.a !== this.me) throw new MailError('other');
    if (!this.self.name && d.name) this.self.name = clean(d.name, 30); if (!this.self.settings.sign && d.sign) this.self.settings.sign = cleanText(d.sign).slice(0, 500); this.saveSelf();
    const ops = []; let n = 0;
    for (const c of d.contacts || []) { const cur = this.contacts.get(c.a); if (w.isAddress(c.a) && (!cur || ['request', 'group', 'out'].includes(cur.state))) { this.contacts.set(c.a, { ...cur, ...c }); ops.push(['contacts', c.a, this.contacts.get(c.a)]); } }
    for (const v of d.convs || []) if (!this.convs.has(v.id)) { this.convs.set(v.id, { ...v, unread: 0 }); ops.push(['convs', v.id, this.convs.get(v.id)]); }
    for (const m of d.msgs || []) if (w.isId(m.id) && !this.msgs.has(m.id) && this.convs.has(m.conv)) { this.index(m); ops.push(['msgs', m.id, m]); n++; }
    this.save(...ops); this.onChange('all'); return n;
  }
  exportBackup() { const salt = w.random(16), data = this.snapshot(); return { type: 'brc-mail-backup', v: 1, address: this.me, made: new Date(this.now()).toISOString(), salt: w.hex(salt), box: w.b64(r.sealBytes(r.backupKey(this.wallet, salt), w.utf8(JSON.stringify(data)))) }; }
  importBackup(o) { if (o?.type !== 'brc-mail-backup' || o.v !== 1) throw new MailError('file'); if (o.address !== this.me) throw new MailError('other'); let t; try { t = w.fromUtf8(r.openBytes(r.backupKey(this.wallet, w.unhex(o.salt, 16)), w.unb64(o.box))); } catch { throw new MailError('file'); } return this.merge(JSON.parse(t)); }

  // ------------------------------------------------------------------ every so often
  tick() {
    const now = this.now(); let ch = false;
    const old = []; for (const m of this.msgs.values()) if (m.exp && m.exp <= now) old.push(m);
    if (old.length) { ch = true; this.purge(old); }
    for (const [k, t] of this.typing) if (now - t.t > 7000) { this.typing.delete(k); this.onChange('typing'); }
    for (const v of [...this.convs.values()]) if (v.bin && now - v.bin > 30 * DAY) this.removeConv(v.id);
    for (const v of this.convs.values()) if (v.snooze && v.snooze <= now) { v.snooze = 0; v.mark = 1; v.last = now; this.saveConv(v); ch = true; this.onNew({ from: v.a || v.people?.[0] || this.me, kind: 'remind', conv: v.id }, v); }
    for (const v of this.convs.values()) {
      if (v.nudge && v.nudge <= now) { v.nudge = 0; v.nudged = 1; v.mark = 1; v.archived = false; v.last = now; this.saveConv(v); ch = true; this.onNew({ from: v.a || v.people?.[0] || this.me, kind: 'nudge', conv: v.id }, v); }
      if (v.muteTill && v.muteTill <= now) { v.muteTill = 0; v.muted = 0; this.saveConv(v); ch = true; }
    }
    if (now - (this.lastOwn || 0) > 30000 && this.online) { this.lastOwn = now; for (const m of this.list('n:self')) if (m.own) this.shareOwn(m); }
    // Something in the calendar that I said yes to: half an hour before it starts, once.
    if (now - (this.lastEv || 0) > 20000) { this.lastEv = now; for (const m of this.msgs.values()) if (m.ev && !m.evr && m.v?.[this.me] === 0 && m.ev.s - now < 1800000 && m.ev.s > now) { m.evr = 1; this.save(['msgs', m.id, m]); const v = this.convs.get(m.conv); if (v) this.onNew({ ...m, kind: 'event' }, v); } }
    if (ch) this.onChange('msgs');
    if (this.stopped) return;
    if (this.ws && this.online) { if (now - (this.lastPing || 0) > 40000) { this.lastPing = now; try { this.ws.send('ping'); } catch { /* closing */ } } if (now - this.lastPong > 100000) { const s = this.ws; this.ws = null; this.setOnline(false); try { s.close(); } catch { /* gone */ } this.connect(); } }
    if (this.self.needPass && this.online && now - (this.lastPass || 0) > 5000) { this.lastPass = now; this.newPass().catch(() => {}); }
    if (this.self.passTodo?.length && this.online) { const l = this.self.passTodo; this.self.passTodo = []; for (const [p, d] of l) this.addPass(p, d); }
    if (now - (this.lastKeep || (this.lastKeep = now)) > 6 * 3600000) { this.lastKeep = now; this.upkeep().catch(() => {}); }
  }
}
const listText = (l) => cleanText([l.t, ...l.i.map((x) => `${x.d ? '☑' : '☐'} ${x.x}`)].filter(Boolean).join('\n'));
/** Is this name written with @ in the text? */
function hasName(x, name) { const n = String(name || '').toLowerCase(); return !!n && new RegExp(`(^|[^\\p{L}\\p{N}_@])@${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'u').test(String(x).toLowerCase()); }
/** A shared list: a title and up to 50 things, each with a number of its own. */
export function cleanList(l) {
  if (!l || typeof l !== 'object' || !Array.isArray(l.i) || l.i.length > 50) return null;
  const seen = new Set(), i = l.i.filter((x) => x && typeof x.k === 'string' && /^[0-9a-f]{8}$/.test(x.k) && !seen.has(x.k) && seen.add(x.k)).map((x) => ({ k: x.k, x: clean(x.x, 120) })).filter((x) => x.x);
  return i.length ? { t: clean(l.t, 100), i } : null;
}
function listApply(m, p, by) {
  if (typeof p.k !== 'string' || !/^[0-9a-f]{8}$/.test(p.k)) return false; const i = m.li.i, at = i.findIndex((x) => x.k === p.k);
  if (p.gone) { if (at < 0) return false; i.splice(at, 1); }
  else if (typeof p.x === 'string') { const x = clean(p.x, 120); if (at >= 0 || !x || i.length >= 50) return false; i.push({ k: p.k, x }); }
  else { if (at < 0) return false; if (p.d) i[at].d = by; else delete i[at].d; }
  m.x = listText(m.li); return true;
}
/** A calendar entry: a title, a start and an end within the next few years, a place. */
export function cleanEvent(e) {
  if (!e || typeof e !== 'object' || !Number.isFinite(e.s) || e.s < 1.5e12 || e.s > 4.1e12) return null;
  const t = clean(e.t, 100); if (!t) return null;
  return { t, s: Math.round(e.s), e: Number.isFinite(e.e) && e.e > e.s && e.e - e.s < 31 * DAY ? Math.round(e.e) : Math.round(e.s) + 3600000, w: clean(e.w, 120), ...(e.d ? { d: 1 } : {}) };
}
export const fileKey = (from, f) => `${from}|${f.l}`;
function cleanFile(f) {
  if (!f || !w.isId(f.l) || !w.isId(f.b) || !w.isAddress(f.in) || typeof f.k !== 'string' || !/^[0-9a-f]{64}$/.test(f.hs || '')) return null;
  const n = (x) => (Number.isFinite(x) && x > 0 && x < 1e9 ? Math.round(x) : 0);
  return { l: f.l, b: f.b, in: f.in, k: f.k, hs: f.hs, name: clean(f.name, 120).replace(/[\\/]/g, '_') || 'file', type: /^[a-z0-9.+-]+\/[a-z0-9.+-]+/i.exec(String(f.type))?.[0].toLowerCase() || '', size: n(f.size), ...(n(f.w) && n(f.h) ? { w: n(f.w), h: n(f.h) } : {}), ...(n(f.dur) ? { dur: n(f.dur) } : {}) };
}
