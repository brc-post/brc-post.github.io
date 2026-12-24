// BRC Mail relay: one mailbox.
//
// It holds locked messages until their owner's devices pick them up. It can't open them, and
// it isn't told who sent them. It is trusted with one thing only: not losing the mail.
//
// This file is the whole behaviour. It runs unchanged on Cloudflare (worker.js), on your own
// server (server.mjs) and inside the page for practice mode. `db` is a tiny table store:
//   get(t,k)  put(t,k,v,exp)  del(t,k)  keys(t) -> [[k,exp]]  wipe()  sweep(now)
import { sha256 } from '@noble/hashes/sha2';
import * as w from '../../src/mail/wire.js';

const DAY = 86400000;
const { LIMITS } = w;
const json = (status, body) => ({ status, body });
const no = (status, error, extra = {}) => json(status, { error, ...extra });

export class MailboxCore {
  /**
   * @param o.address  whose mailbox this is
   * @param o.db       table store
   * @param o.live     { send(device, obj) -> bool, names() } connected devices
   * @param o.names    async (op, args) -> result, for @names (kept apart from mailboxes)
   * @param o.push     async (subscription) -> 'gone' | undefined
   */
  constructor({ address, db, live, names, push, info = {} }) {
    Object.assign(this, { address, db, live, names, push, info });
    this.rates = new Map();
  }

  obj(t, k) { const v = this.db.get(t, k); return v == null ? null : JSON.parse(v); }
  set(t, k, v, exp = 0) { this.db.put(t, k, JSON.stringify(v), exp); }
  get exists() { return this.db.get('m', 'profile') != null; }

  /** Simple in-memory limits per sender address (already turned into a daily code by the host). */
  limit(kind, who, max, now, span = 60000) {
    const k = `${kind}|${who}`, r = this.rates.get(k);
    if (this.rates.size > 5000) this.rates.clear();
    if (!r || now - r.t > span) { this.rates.set(k, { t: now, n: 1 }); return true; }
    return ++r.n <= max;
  }

  /** @returns {status, body} where body is an object or bytes */
  async handle({ method, path, query = {}, body, auth, host, fullPath, who = '', now = Date.now() }) {
    const owner = () => {
      const r = w.checkRequest(this.address, auth, method, host, fullPath, body, now);
      return r === 'ok' ? null : no(401, r, { now });
    };
    const data = () => { try { const o = JSON.parse(w.fromUtf8(body)); return o && typeof o === 'object' ? o : {}; } catch { return {}; } };
    const route = `${method} ${path}`;

    if (route === 'POST /register') return this.register(data(), who, now);
    if (!this.exists) return no(404, 'no mailbox');

    if (route === 'GET /keys') {
      if (!this.limit('keys', who, 120, now)) return no(429, 'slow down');
      return this.keys(query, who, now);
    }
    if (route === 'POST /send') return this.send(data(), who, now);
    if (method === 'PUT' && path.startsWith('/blob/')) return this.putBlob(path.slice(6), String(auth || '').replace(/^pass /, ''), body, who, now);
    if (method === 'GET' && path.startsWith('/blob/')) {
      if (!this.limit('blob', who, 300, now)) return no(429, 'slow down');
      return this.getBlob(path.slice(6));
    }

    const bad = owner();
    if (bad) return bad;
    if (route === 'GET /mail') return this.mail(query, now);
    if (route === 'POST /ack') return this.ack(data(), now);
    if (route === 'PUT /profile') return this.putProfile(data(), now);
    if (route === 'PUT /device') return this.putDevice(data(), now);
    if (route === 'POST /prekeys') return this.addKeys(data(), now);
    if (route === 'GET /status') return this.status(query, now);
    if (route === 'PUT /passes') {
      const { add = [], del = [] } = data(), ok = (l) => Array.isArray(l) && l.length <= LIMITS.passes && l.every((x) => typeof x === 'string' && /^[0-9a-f]{64}$/.test(x));
      if (!ok(add) || !ok(del)) return no(400, 'bad passes');
      const cur = new Set(this.obj('m', 'passes') || []);
      for (const x of del) cur.delete(x);
      for (const x of add) cur.add(x);
      if (cur.size > LIMITS.passes) return no(507, 'too many groups');
      this.set('m', 'passes', [...cur]);
      return json(200, { ok: 1 });
    }
    if (route === 'PUT /push') {
      const { d, url } = data();
      if (!w.isDevice(d)) return no(400, 'bad device');
      if (!url) { this.db.del('push', d); return json(200, { ok: 1 }); }
      if (!pushAllowed(url)) return no(400, 'unknown notification service');
      this.set('push', d, { url, last: 0 });
      return json(200, { ok: 1 });
    }
    if (method === 'DELETE' && path.startsWith('/blob/')) { this.dropBlob(path.slice(6)); return json(200, { ok: 1 }); }
    if (route === 'DELETE /blobs') { for (const [k] of this.db.keys('b')) this.dropBlob(k); this.recount(); return json(200, { ok: 1 }); }
    if (route === 'PUT /name') return this.claim(data(), now);
    if (route === 'DELETE /name') {
      const n = this.obj('m', 'name');
      if (n) { await this.names('release', { name: n, a: this.address, now: Date.now() }); this.db.del('m', 'name'); }
      return json(200, { ok: 1 });
    }
    if (route === 'DELETE /all') {
      const n = this.obj('m', 'name');
      if (n) await this.names('release', { name: n, a: this.address, now: Date.now() });
      this.db.wipe();
      return json(200, { ok: 1 });
    }
    return no(404, 'no such page');
  }

  // -------------------------------------------------------------- profile and devices
  register({ profile, device, keys, passes, stamp }, who, now) {
    if (this.exists) return no(409, 'already here', { ver: this.profile().ver });
    if (!this.limit('reg', who, 10, now, DAY / 24)) return no(429, 'slow down');
    const p = w.openRecord('profile', profile, this.address), d = w.openRecord('device', device, this.address);
    if (!p || !d || !this.goodProfile(p) || !w.isDevice(d.d) || p.devs.length !== 1 || p.devs[0] !== d.d) return no(400, 'bad mailbox');
    if (p.nm) return no(400, 'name differs', { name: '' });
    if (!w.checkStamp(stamp, this.address, sha256(w.utf8(device.b)), w.REGISTER_PRICE, now)) return no(402, 'stamp needed', { price: w.REGISTER_PRICE });
    this.set('m', 'profile', profile); this.set('m', 'born', now);
    this.set('dev', d.d, { rec: device, seen: now });
    this.saveKeys(d.d, keys);
    this.set('m', 'passes', (Array.isArray(passes) ? passes : []).filter((x) => /^[0-9a-f]{64}$/.test(x)).slice(0, LIMITS.passes));
    return json(200, { ok: 1 });
  }
  goodProfile(p) {
    return Number.isInteger(p.ver) && p.ver > 0 && Array.isArray(p.devs) && p.devs.length >= 1 && p.devs.length <= LIMITS.devices && new Set(p.devs).size === p.devs.length
      && p.devs.every(w.isDevice) && Number.isInteger(p.price) && p.price >= -1 && p.price <= w.MAX_PRICE;
  }
  profile() { return JSON.parse(this.obj('m', 'profile').b); }
  /** A new signed profile must follow on from the last one, so two devices can't undo each other. */
  putProfile({ profile, device, keys }, now) {
    const p = w.openRecord('profile', profile, this.address), cur = this.profile();
    if (!p || !this.goodProfile(p)) return no(400, 'bad profile');
    if ((p.nm || '') !== (this.obj('m', 'name') || '') && p.nm) return no(400, 'name differs', { name: this.obj('m', 'name') || '' });
    if (p.ver !== cur.ver + 1) return no(409, 'newer profile here', { profile: this.obj('m', 'profile') });
    if (device) {
      const d = w.openRecord('device', device, this.address);
      if (!d || !p.devs.includes(d.d)) return no(400, 'bad device');
      this.set('dev', d.d, { rec: device, seen: now });
      this.saveKeys(d.d, keys);
    }
    if (!p.devs.every((d) => this.db.get('dev', d) != null)) return no(400, 'unknown device');
    this.set('m', 'profile', profile);
    for (const [d] of this.db.keys('dev')) if (!p.devs.includes(d)) this.dropDevice(d);
    for (const d of p.devs) this.live.send(d, { t: 'prof' }); // so the other devices look at once
    return json(200, { ok: 1 });
  }
  dropDevice(d) {
    this.db.del('dev', d); this.db.del('one', d); this.db.del('push', d);
    for (const [k] of this.db.keys('q')) if (k.split('|')[1] === d) this.dropMail(k);
  }
  putDevice({ device }, now) {
    const d = w.openRecord('device', device, this.address);
    if (!d || !this.profile().devs.includes(d.d)) return no(400, 'bad device');
    const old = this.obj('dev', d.d);
    if (old && JSON.parse(old.rec.b).id > d.id) return no(409, 'newer keys here');
    this.set('dev', d.d, { rec: device, seen: now });
    return json(200, { ok: 1 });
  }
  saveKeys(d, keys) {
    const good = (Array.isArray(keys) ? keys : []).filter((k) => Array.isArray(k) && Number.isInteger(k[0]) && typeof k[1] === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(k[1]));
    const cur = this.obj('one', d) || [];
    this.set('one', d, [...cur, ...good].slice(-LIMITS.prekeys));
  }
  addKeys({ d, keys }) {
    if (!this.profile().devs.includes(d)) return no(400, 'bad device');
    this.saveKeys(d, keys);
    return json(200, { ok: 1, n: this.obj('one', d).length });
  }
  keys(query, who, now) {
    const profile = this.obj('m', 'profile'), out = { profile, now };
    if (query.d) {
      const devs = JSON.parse(profile.b).devs, take = this.limit('one', who, 20, now, DAY / 24);
      out.devs = {};
      for (const d of String(query.d).split(',').slice(0, LIMITS.devices)) {
        if (!devs.includes(d)) continue;
        // One-time keys are handed out once. When they run low or someone asks too often,
        // sessions still start safely on the device's weekly key.
        const list = this.obj('one', d) || [], one = take ? list.shift() : null;
        if (one) this.set('one', d, list);
        out.devs[d] = { rec: this.obj('dev', d).rec, one: one || null };
      }
    }
    return json(200, out);
  }
  /** New mailboxes start with less room for files. */
  fileRoom(now) { return now - (this.obj('m', 'born') || 0) < 7 * DAY ? LIMITS.blobs / 5 : LIMITS.blobs; }
  status({ d }, now) {
    return json(200, { one: (this.obj('one', d) || []).length, name: this.obj('m', 'name'), waiting: this.db.keys('q').filter(([k]) => k.split('|')[1] === d).length, files: this.obj('m', 'blobBytes') || 0, limit: this.fileRoom(now), passes: this.obj('m', 'passes') || [], profile: this.obj('m', 'profile') });
  }

  // -------------------------------------------------------------- messages
  hasPass(p) {
    if (typeof p !== 'string' || !/^[0-9a-f]{32}$/.test(p)) return false;
    return (this.obj('m', 'passes') || []).includes(w.hex(sha256(w.unhex(p))));
  }
  async send({ items, pass, stamp, eph, except }, who, now) {
    if (!this.limit('send', who, 240, now)) return no(429, 'slow down');
    const p = this.profile();
    if (!Array.isArray(items) || !items.length || items.length > LIMITS.items) return no(400, 'bad message');
    let hashes;
    try {
      hashes = items.map((it) => {
        if (!w.isDevice(it.d)) throw 0;
        const e = w.unb64(it.e);
        if (e.length > LIMITS.envelope || e.length < 60) throw 0;
        return [it.d, w.hex(sha256(e))];
      });
    } catch { return no(400, 'bad message'); }
    const free = this.hasPass(pass);
    // Every device of the reader must get a copy: say which ones if the sender's list is out of date.
    const want = p.devs.filter((d) => !(free && d === except)), got = hashes.map((h) => h[0]);
    if (want.length !== got.length || new Set(got).size !== got.length || !want.every((d) => got.includes(d))) return no(409, 'devices changed', { profile: this.obj('m', 'profile') });
    if (!free) {
      if (eph) return no(402, 'contacts only');
      if (p.price < 0) return no(403, 'closed');
      if (!stamp) return no(402, 'stamp needed', { price: p.price });
      if (!this.limit('stamp', who, 30, now, DAY / 24)) return no(429, 'slow down');
      if (!w.checkStamp(stamp, this.address, w.rootFromHashes(hashes), p.price, now)) return no(402, 'stamp refused', { price: p.price });
    }
    if (eph) { // typing notes and the like: only for devices that are connected right now
      for (const it of items) this.live.send(it.d, { t: 'eph', e: it.e });
      return json(200, { ok: 1 });
    }
    // One device that is off, or one busy sender, must not stop the others from getting mail.
    const n = this.queue(), exp = now + LIMITS.keepDays * DAY, other = p.devs.length > 1, wake = [];
    const room = items.map((it) => { const c = n.d[it.d] || { n: 0, b: 0 }; return c.n < LIMITS.queue && c.b + it.e.length <= LIMITS.queueBytes && !(other && now - (this.obj('dev', it.d)?.seen || 0) > LIMITS.keepDays * DAY); });
    if (!room.some(Boolean)) return no(507, 'mailbox full');
    for (let i = 0; i < items.length; i++) {
      const id = hashes[i][1].slice(0, 32), { d, e } = items[i];
      if (!room[i]) { this.set('miss', items[i].d, (this.obj('miss', items[i].d) || 0) + 1); continue; } // that device is told when it's back
      if (this.db.get('seen', id) != null) continue; // sent twice: once is enough
      this.db.put('seen', id, '1', exp + 10 * DAY);
      const c = n.d[d] ||= { n: 0, b: 0 }; n.seq++; c.n++; c.b += e.length;
      const rec = { id, e, at: now, ...(free ? {} : { st: { ...stamp, h: hashes, p: p.price } }) };
      this.db.put('q', `${String(n.seq).padStart(12, '0')}|${d}|${id}|${e.length}`, JSON.stringify(rec), exp);
      if (!this.live.send(d, { t: 'mail', m: [rec] })) wake.push(d);
    }
    this.set('m', 'queue', n);
    for (const d of wake) await this.nudge(d, now); // only now: nothing below touches the counts
    return json(200, { ok: 1 });
  }
  queue() { const q = this.obj('m', 'queue'); return q && q.d ? q : { seq: q?.seq || 0, d: {} }; }
  async nudge(d, now) {
    const s = this.obj('push', d);
    if (!s || !this.push || now - s.last < 20000) return;
    s.last = now; this.set('push', d, s);
    try { if (await this.push(s.url) === 'gone') this.db.del('push', d); } catch { /* the mail waits either way */ }
  }
  mail({ d, after = '' }, now) {
    if (!w.isDevice(d)) return no(400, 'bad device');
    const dev = this.obj('dev', d);
    if (dev && now - dev.seen > DAY / 4) { dev.seen = now; this.set('dev', d, dev); }
    const out = []; let bytes = 0, more = false, last = '';
    for (const [k] of this.db.keys('q')) {
      if (k.split('|')[1] !== d || (after && k.split('|')[0] <= String(after))) continue;
      if (out.length >= 200 || bytes > 2e6) { more = true; break; }
      const v = this.db.get('q', k);
      out.push(JSON.parse(v)); bytes += v.length; last = k.split('|')[0];
    }
    return json(200, { m: out, more, last, missed: this.obj('miss', d) || 0, now, ver: this.profile().ver });
  }
  ack({ d, ids, missed }, now) {
    if (!w.isDevice(d) || !Array.isArray(ids)) return no(400, 'bad request');
    if (missed) { const left = (this.obj('miss', d) || 0) - Math.max(0, Number(missed) || 0); if (left > 0) this.set('miss', d, left); else this.db.del('miss', d); }
    const set = new Set(ids.slice(0, 500));
    for (const [k] of this.db.keys('q')) { const [, dd, id] = k.split('|'); if (dd === d && set.has(id)) this.dropMail(k); }
    const dev = this.obj('dev', d);
    if (dev && now - dev.seen > DAY) { dev.seen = now; this.set('dev', d, dev); }
    return json(200, { ok: 1 });
  }
  dropMail(k) {
    if (this.db.get('q', k) == null) return;
    const n = this.queue(), [, d, , len] = k.split('|'), c = n.d[d];
    if (c) { c.n--; c.b -= Number(len); if (c.n <= 0) delete n.d[d]; }
    this.set('m', 'queue', n); this.db.del('q', k);
  }
  /** Count again from what is really there, so a slip can never build up. */
  recount() {
    const n = this.queue(); n.d = {};
    for (const [k] of this.db.keys('q')) { const [, d, , len] = k.split('|'), c = n.d[d] ||= { n: 0, b: 0 }; c.n++; c.b += Number(len); }
    this.set('m', 'queue', n);
    let b = 0; for (const [k] of this.db.keys('b')) b += this.obj('b', k).size;
    this.set('m', 'blobBytes', b);
  }

  // -------------------------------------------------------------- files (locked by the sender)
  putBlob(id, p, body, who, now) {
    if (!this.limit('put', who, 120, now)) return no(429, 'slow down');
    if (!this.hasPass(p)) return no(402, 'contacts only');
    if (!w.isId(id) || !body || !body.length || body.length > LIMITS.blob * 1.2) return no(413, 'too big');
    if (this.db.get('b', id) != null) return no(409, 'taken');
    const used = this.obj('m', 'blobBytes') || 0;
    if (used + body.length > this.fileRoom(now)) return no(507, 'mailbox full');
    const CH = 1 << 20, n = Math.ceil(body.length / CH), exp = now + LIMITS.keepDays * DAY;
    for (let i = 0; i < n; i++) this.db.put('bc', `${id}|${String(i).padStart(3, '0')}`, body.slice(i * CH, (i + 1) * CH), exp);
    this.set('b', id, { n, size: body.length }, exp);
    this.set('m', 'blobBytes', used + body.length);
    return json(200, { ok: 1 });
  }
  getBlob(id) {
    const b = w.isId(id) ? this.obj('b', id) : null;
    if (!b) return no(404, 'gone');
    const out = new Uint8Array(b.size);
    for (let i = 0, o = 0; i < b.n; i++) { const c = new Uint8Array(this.db.get('bc', `${id}|${String(i).padStart(3, '0')}`)); out.set(c, o); o += c.length; }
    return { status: 200, body: out };
  }
  dropBlob(id) {
    const b = w.isId(id) ? this.obj('b', id) : null;
    if (!b) return;
    for (let i = 0; i < b.n; i++) this.db.del('bc', `${id}|${String(i).padStart(3, '0')}`);
    this.db.del('b', id);
    this.set('m', 'blobBytes', Math.max(0, (this.obj('m', 'blobBytes') || 0) - b.size));
  }

  // -------------------------------------------------------------- @names
  async claim({ name }, now) {
    if (!w.nameAllowed(String(name))) return no(400, 'name not allowed');
    if (!this.limit('name', 'me', 10, now, DAY / 24)) return no(429, 'slow down');
    if (this.naming) return no(429, 'slow down');
    this.naming = true;
    try { return await this.claimOne(name); } finally { this.naming = false; }
  }
  async claimOne(name) {
    const old = this.obj('m', 'name');
    if (old === name) return json(200, { ok: 1 });
    const r = await this.names('claim', { name, a: this.address, now: Date.now() });
    if (!r.ok) return no(409, 'taken');
    if (old && w.nameSkeleton(old) !== w.nameSkeleton(name)) await this.names('release', { name: old, a: this.address, now: Date.now() });
    this.set('m', 'name', name);
    return json(200, { ok: 1 });
  }

  /** Remove what has expired. Called on a timer. */
  sweep(now) {
    if (!this.exists) return;
    for (const [k, exp] of this.db.keys('q')) if (exp && exp < now) this.dropMail(k);
    for (const [k, exp] of this.db.keys('b')) if (exp && exp < now) this.dropBlob(k);
    this.db.sweep(now); this.recount();
  }
}

/** One @name. Its key is the look-alike form, so "maya" and "rnaya" are the same entry. */
/** A name someone gave up rests this long. Otherwise a stranger could take it at once and get what friends still send to it. */
export const NAME_REST = 90 * DAY;
export function nameOp(db, op, { name, a, who, now, done }) {
  if (op === 'open') return openGate(db, who, now, done);
  const v = db.get('n', 'n'), cur = v ? JSON.parse(v) : null;
  if (op === 'get') return cur && cur.name === name && !cur.free ? { a: cur.a } : {};
  if (op === 'claim') { if (cur && cur.a !== a && !(cur.free && now - cur.free > NAME_REST)) return {}; db.put('n', 'n', JSON.stringify({ name, a }), 0); return { ok: 1 }; }
  if (op === 'release') { if (cur && cur.a === a && cur.name === name) db.put('n', 'n', JSON.stringify({ name, a, free: now || Date.now() }), 0); return { ok: 1 }; }
  return {};
}

/** Limits on opening mailboxes across the whole relay: a few a day from one place, and so many a day in all. */
export const OPEN = { each: 20, all: 1000 };
function openGate(db, who, now, done) {
  const day = String(w.today(now)), n = (k) => Number(db.get('open', k) || 0), put = (k, v) => db.put('open', k, String(v), now + 2 * DAY);
  if (done) { put(day, n(day) + 1); return { ok: 1 }; }
  db.sweep(now);
  const k = `${day}|${who}`;
  if (n(k) >= OPEN.each || n(day) >= OPEN.all) return {};
  put(k, n(k) + 1); return { ok: 1 };
}

/** Notifications only ever go to the browsers' own notification services. */
export function pushAllowed(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.port && !u.username && url.length < 1000 && (['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'].includes(u.hostname) || /\.(push\.apple\.com|notify\.windows\.com|push\.services\.mozilla\.com)$/.test(u.hostname));
  } catch { return false; }
}

/** Table store kept in memory: practice mode and tests. */
export class MemDb {
  constructor() { this.t = new Map(); }
  tab(t) { let m = this.t.get(t); if (!m) this.t.set(t, m = new Map()); return m; }
  get(t, k) { const r = this.tab(t).get(k); return r ? r[0] : null; }
  put(t, k, v, exp = 0) { this.tab(t).set(k, [v, exp]); }
  del(t, k) { this.tab(t).delete(k); }
  list(t) { return [...this.tab(t)].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, [v, e]]) => [k, v, e]); }
  keys(t) { return this.list(t).map(([k, , e]) => [k, e]); }
  wipe() { this.t.clear(); }
  sweep(now) { for (const m of this.t.values()) for (const [k, [, e]] of m) if (e && e < now) m.delete(k); }
}
/** The same store on SQLite. `sql(query, ...values)` returns rows as objects. */
export class SqlDb {
  constructor(sql) { this.sql = sql; this.ready = sql("SELECT name FROM sqlite_master WHERE type='table' AND name='kv'").length > 0; }
  make() { if (!this.ready) { this.sql('CREATE TABLE IF NOT EXISTS kv (t TEXT NOT NULL, k TEXT NOT NULL, v, e INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (t, k)) WITHOUT ROWID'); this.ready = true; } }
  get(t, k) { if (!this.ready) return null; const r = this.sql('SELECT v FROM kv WHERE t=? AND k=?', t, k)[0]; return r ? r.v : null; }
  put(t, k, v, exp = 0) { this.make(); this.sql('INSERT INTO kv (t,k,v,e) VALUES (?,?,?,?) ON CONFLICT (t,k) DO UPDATE SET v=excluded.v, e=excluded.e', t, k, v, exp); }
  del(t, k) { if (this.ready) this.sql('DELETE FROM kv WHERE t=? AND k=?', t, k); }
  list(t) { return this.ready ? this.sql('SELECT k,v,e FROM kv WHERE t=? ORDER BY k', t).map((r) => [r.k, r.v, r.e]) : []; }
  keys(t) { return this.ready ? this.sql('SELECT k,e FROM kv WHERE t=? ORDER BY k', t).map((r) => [r.k, r.e]) : []; }
  wipe() { if (this.ready) this.sql('DELETE FROM kv'); }
  sweep(now) { if (this.ready) this.sql('DELETE FROM kv WHERE e>0 AND e<?', now); }
}

/** Reads /v1/a/<address>/<rest>. */
export function parsePath(pathname) {
  const m = /^\/v1\/a\/([0-9a-f]{64})(\/[a-z0-9/]*)$/.exec(pathname);
  return m ? { address: m[1], path: m[2] } : null;
}
/** Live connection: the device proves itself by signing a fresh challenge. */
export const liveChallenge = () => w.hex(w.random(16));
export const liveOk = (address, host, challenge, msg, now) => w.isDevice(msg.d) && w.checkRequest(address, msg.sig, 'LIVE', host, `${challenge}/${msg.d}`, null, now) === 'ok';
