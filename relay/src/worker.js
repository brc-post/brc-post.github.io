// BRC Mail relay on Cloudflare Workers. Each mailbox is its own small database (a Durable
// Object), so ten users or a million work the same way.
import { DurableObject } from 'cloudflare:workers';
import { MailboxCore, SqlDb, nameOp, parsePath, liveChallenge, liveOk, pushAllowed } from './core.js';
import { NAME_RULE, nameSkeleton, REGISTER_PRICE, LIMITS, fromUtf8 } from '../../src/mail/wire.js';
import { sendPush } from './push.js';

const VERSION = '0.1.0';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS', 'access-control-allow-headers': 'x-brc, content-type', 'access-control-max-age': '86400' };
const reply = (status, body) => new Response(body instanceof Uint8Array ? body : JSON.stringify(body), { status, headers: { ...CORS, 'content-type': body instanceof Uint8Array ? 'application/octet-stream' : 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" } });

/** The network address is only used to slow down abuse, as a code that changes daily and can't be turned back. */
async function whoIs(req, env) {
  const ip = req.headers.get('cf-connecting-ip') || '0', net = ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip;
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${env.IP_SALT || ''}|${Math.floor(Date.now() / 86400000)}|${net}`));
  return [...new Uint8Array(d).slice(0, 8)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (!env.IP_SALT) return reply(503, { error: 'IP_SALT is not set' });
    if (url.pathname === '/' || url.pathname === '/v1/info') return reply(200, { service: 'BRC Mail relay', version: VERSION, vapid: env.VAPID_PUBLIC || null, register: REGISTER_PRICE, limits: LIMITS, now: Date.now() });
    const nm = /^\/v1\/name\/([a-z0-9_]+)$/.exec(url.pathname);
    if (nm && req.method === 'GET') {
      if (env.GATE && !(await env.GATE.limit({ key: await whoIs(req, env) })).success) return reply(429, { error: 'slow down' });
      if (!NAME_RULE.test(nm[1])) return reply(404, { error: 'no such name' });
      const r = await env.NAMES.get(env.NAMES.idFromName(nameSkeleton(nm[1]))).op('get', { name: nm[1] });
      return r.a ? reply(200, { a: r.a }) : reply(404, { error: 'no such name' });
    }
    const p = parsePath(url.pathname);
    if (!p) return reply(404, { error: 'no such page' });
    const who = await whoIs(req, env);
    if (env.GATE && !(await env.GATE.limit({ key: who })).success) return reply(429, { error: 'slow down' });
    const opening = p.path === '/register' && req.method === 'POST', gate = opening && env.NAMES.get(env.NAMES.idFromName('#open'));
    if (opening && !(await gate.op('open', { who, now: Date.now() })).ok) return reply(429, { error: 'slow down' });
    if (Number(req.headers.get('content-length') || 0) > LIMITS.blob * 1.3) return reply(413, { error: 'too big' });
    const h = new Headers(req.headers);
    h.set('x-who', who);
    const res = await env.MAILBOX.get(env.MAILBOX.idFromName(p.address)).fetch(new Request(req, { headers: h }));
    if (opening && res.status === 200) await gate.op('open', { who, now: Date.now(), done: 1 });
    return res;
  },
};

export class Mailbox extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.db = new SqlDb((q, ...v) => ctx.storage.sql.exec(q, ...v).toArray());
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }
  core(address) {
    if (!this._core) {
      const { env, ctx } = this;
      this._core = new MailboxCore({
        address, db: this.db,
        live: { send: (d, o) => { let ok = false; for (const ws of ctx.getWebSockets()) { if (ws.deserializeAttachment()?.d === d) try { ws.send(JSON.stringify(o)); ok = true; } catch { /* closing */ } } return ok; } },
        names: (op, a) => env.NAMES.get(env.NAMES.idFromName(nameSkeleton(a.name))).op(op, a),
        push: env.VAPID_PRIVATE ? (u) => pushAllowed(u) && sendPush(u, env) : null,
      });
    }
    return this._core;
  }
  async fetch(req) {
    const url = new URL(req.url), p = parsePath(url.pathname), core = this.core(p.address);
    if (p.path === '/live') {
      if (req.headers.get('upgrade') !== 'websocket') return reply(426, { error: 'live only' });
      if (!core.exists) return reply(404, { error: 'no mailbox' });
      // Connections that haven't proven themselves can't crowd out the owner's: few from one place, and none for long.
      const from = req.headers.get('x-who');
      const open = this.ctx.getWebSockets().map((s) => [s, s.deserializeAttachment()]).filter(([, a]) => !a.d).sort((x, y) => x[1].t - y[1].t);
      open.forEach(([s, a], i) => { if (Date.now() - a.t > 30000 || i < open.length - 60) s.close(4001, 'not proven'); });
      if (open.filter(([, a]) => a.w === from && Date.now() - a.t <= 30000).length >= 4) return reply(429, { error: 'slow down' });
      const [client, server] = Object.values(new WebSocketPair()), c = liveChallenge();
      this.ctx.acceptWebSocket(server);
      server.serializeAttachment({ w: from, c, host: url.host, a: p.address, t: Date.now() });
      server.send(JSON.stringify({ t: 'hi', c }));
      return new Response(null, { status: 101, webSocket: client });
    }
    const body = req.method === 'GET' ? null : new Uint8Array(await req.arrayBuffer());
    if (body && body.length > LIMITS.blob * 1.3) return reply(413, { error: 'too big' });
    const r = await core.handle({ method: req.method, path: p.path, query: Object.fromEntries(url.searchParams), body, auth: req.headers.get('x-brc'), host: url.host, fullPath: url.pathname + url.search, who: req.headers.get('x-who') });
    if (core.exists && await this.ctx.storage.getAlarm() == null) await this.ctx.storage.setAlarm(Date.now() + 6 * 3600000);
    if (req.method === 'DELETE' && p.path === '/all' && r.status === 200) await this.ctx.storage.deleteAlarm();
    return reply(r.status, r.body);
  }
  webSocketMessage(ws, msg) {
    const at = ws.deserializeAttachment();
    try {
      const m = JSON.parse(typeof msg === 'string' ? msg : fromUtf8(new Uint8Array(msg)));
      if (!at.d) {
        if (Date.now() - at.t > 30000 || !liveOk(at.a, at.host, at.c, m, Date.now())) { ws.close(4001, 'not proven'); return; }
        ws.serializeAttachment({ d: m.d }); ws.send('{"t":"ok"}');
      }
    } catch { ws.close(4000, 'bad message'); }
  }
  webSocketClose(ws) { try { ws.close(); } catch { /* already closed */ } }
  async alarm() {
    // The address isn't needed to throw away what has expired.
    this.core('').sweep(Date.now()); this._core = null;
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) { const a = ws.deserializeAttachment(); if (!a.d && now - a.t > 60000) ws.close(4001, 'not proven'); }
    if (this.db.get('m', 'profile') != null) await this.ctx.storage.setAlarm(now + 6 * 3600000);
  }
}

export class Names extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.db = new SqlDb((q, ...v) => ctx.storage.sql.exec(q, ...v).toArray()); }
  op(op, a) { return nameOp(this.db, op, a); }
}
