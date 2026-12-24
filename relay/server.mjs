// The same relay on your own computer or server (Node 22.13 or newer).
//   npm i && npm run relay        then put HTTPS in front of it (Caddy, nginx, a tunnel).
// PORT, DATA (a folder), PUBLIC_HOST (the name people reach it by), VAPID_PUBLIC, VAPID_PRIVATE,
// TRUST_PROXY=1 if a proxy you run sets X-Forwarded-For.
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { WebSocketServer } from 'ws';
import { MailboxCore, nameOp, parsePath, liveChallenge, liveOk, pushAllowed, NAME_RULE, nameSkeleton, REGISTER_PRICE, LIMITS, sendPush } from './build/relay-core.mjs';

export function startRelay({ port = 0, data = ':memory:', publicHost = null, env = {} } = {}) {
  if (data !== ':memory:') mkdirSync(data, { recursive: true });
  const file = new DatabaseSync(data === ':memory:' ? data : `${data}/relay.db`);
  file.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; CREATE TABLE IF NOT EXISTS kv (o TEXT, t TEXT, k TEXT, v, e INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (o,t,k)) WITHOUT ROWID');
  const st = Object.fromEntries(Object.entries({
    get: 'SELECT v FROM kv WHERE o=? AND t=? AND k=?', put: 'INSERT INTO kv VALUES (?,?,?,?,?) ON CONFLICT (o,t,k) DO UPDATE SET v=excluded.v, e=excluded.e',
    del: 'DELETE FROM kv WHERE o=? AND t=? AND k=?', keys: 'SELECT k,e FROM kv WHERE o=? AND t=? ORDER BY k', wipe: 'DELETE FROM kv WHERE o=?', sweep: 'DELETE FROM kv WHERE o=? AND e>0 AND e<?',
    owners: "SELECT o FROM kv WHERE t='m' AND k='profile'",
  }).map(([k, q]) => [k, file.prepare(q)]));
  const dbFor = (o) => ({
    get: (t, k) => st.get.get(o, t, k)?.v ?? null, put: (t, k, v, e = 0) => { st.put.run(o, t, k, v, e); }, del: (t, k) => { st.del.run(o, t, k); },
    keys: (t) => st.keys.all(o, t).map((r) => [r.k, r.e]), wipe: () => { st.wipe.run(o); }, sweep: (n) => { st.sweep.run(o, n); },
  });
  const cores = new Map(), live = new Map();
  const names = async (op, a) => nameOp(dbFor('@' + nameSkeleton(a.name)), op, a);
  const core = (address) => {
    let c = cores.get(address);
    if (!c) {
      if (cores.size > 5000) cores.clear();
      cores.set(address, c = new MailboxCore({ address, db: dbFor(address), names,
        live: { send: (d, o) => { const s = live.get(`${address}|${d}`); if (!s || !s.size) return false; for (const x of s) x.send(JSON.stringify(o)); return true; } },
        push: env.VAPID_PRIVATE ? (u) => pushAllowed(u) && sendPush(u, env) : null }));
    }
    return c;
  };
  const salt = randomBytes(16);
  const who = (req) => { const ip = (env.TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress || ''; return createHash('sha256').update(salt).update(String(Math.floor(Date.now() / 86400000))).update(ip).digest('hex').slice(0, 16); };
  const head = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS', 'access-control-allow-headers': 'x-brc, content-type', 'access-control-max-age': '86400', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" };
  const send = (res, status, body) => { const bin = body instanceof Uint8Array; res.writeHead(status, { ...head, 'content-type': bin ? 'application/octet-stream' : 'application/json' }); res.end(bin ? body : JSON.stringify(body)); };
  const seen = new Map(), slow = (k, max, span) => { const now = Date.now(), r = seen.get(k); if (seen.size > 50000) seen.clear(); if (!r || now - r.t > span) { seen.set(k, { t: now, n: 1 }); return false; } return ++r.n > max; };
  const server = createServer(async (req, res) => {
    try {
      const host = publicHost || req.headers.host, url = new URL(req.url, 'http://x');
      if (req.method === 'OPTIONS') { res.writeHead(204, head); res.end(); return; }
      if (url.pathname === '/' || url.pathname === '/v1/info') return send(res, 200, { service: 'BRC Mail relay', version: '0.1.0', vapid: env.VAPID_PUBLIC || null, register: REGISTER_PRICE, limits: LIMITS, now: Date.now() });
      const nm = /^\/v1\/name\/([a-z0-9_]+)$/.exec(url.pathname);
      if (nm && req.method === 'GET') { const r = NAME_RULE.test(nm[1]) ? await names('get', { name: nm[1] }) : {}; return r.a ? send(res, 200, { a: r.a }) : send(res, 404, { error: 'no such name' }); }
      const p = parsePath(url.pathname);
      if (!p) return send(res, 404, { error: 'no such page' });
      const from = who(req), opening = p.path === '/register' && req.method === 'POST', gate = { who: from, now: Date.now() };
      if (slow(from, env.TEST ? 1e9 : 600, 60000)) return send(res, 429, { error: 'slow down' });
      if (opening && !nameOp(dbFor('#open'), 'open', gate).ok) return send(res, 429, { error: 'slow down' });
      const chunks = []; let n = 0;
      for await (const c of req) { n += c.length; if (n > LIMITS.blob * 1.3) { send(res, 413, { error: 'too big' }); req.destroy(); return; } chunks.push(c); }
      const r = await core(p.address).handle({ method: req.method, path: p.path, query: Object.fromEntries(url.searchParams), body: req.method === 'GET' ? null : new Uint8Array(Buffer.concat(chunks)), auth: req.headers['x-brc'], host, fullPath: url.pathname + url.search, who: from });
      if (opening && r.status === 200) nameOp(dbFor('#open'), 'open', { ...gate, done: 1 });
      send(res, r.status, r.body);
    } catch (e) { if (!res.headersSent) send(res, 500, { error: 'relay problem' }); }
  });
  const wss = new WebSocketServer({ server, maxPayload: 4096 });
  const waiting = new Map();
  wss.on('connection', (ws, req) => {
    ws.on('error', () => {});
    let p = null; try { p = parsePath(new URL(req.url, 'http://x').pathname); } catch { /* not an address */ }
    const from = who(req);
    if ((waiting.get(from) || 0) >= 4) { ws.close(4029, 'slow down'); return; }
    if (!p || p.path !== '/live' || !core(p.address).exists) { ws.close(4004, 'no mailbox'); return; }
    const c = liveChallenge(), host = publicHost || req.headers.host; let key = null, held = true;
    waiting.set(from, (waiting.get(from) || 0) + 1);
    const free = () => { if (!held) return; held = false; const n = waiting.get(from) - 1; if (n > 0) waiting.set(from, n); else waiting.delete(from); };
    const timer = setTimeout(() => { if (!key) ws.close(4001, 'not proven'); }, 30000);
    ws.send(JSON.stringify({ t: 'hi', c }));
    ws.on('message', (m) => {
      const s = String(m);
      if (s === 'ping') { ws.send('pong'); return; }
      if (key) return;
      try { const o = JSON.parse(s); if (!liveOk(p.address, host, c, o, Date.now())) throw 0; key = `${p.address}|${o.d}`; if (!live.has(key)) live.set(key, new Set()); live.get(key).add(ws); free(); ws.send('{"t":"ok"}'); } catch { ws.close(4001, 'not proven'); }
    });
    ws.on('close', () => { free(); clearTimeout(timer); if (key) { live.get(key)?.delete(ws); if (!live.get(key)?.size) live.delete(key); } });
  });
  const timer = setInterval(() => { for (const { o } of st.owners.all()) core(o).sweep(Date.now()); }, 6 * 3600000);
  return new Promise((ok) => server.listen(port, () => ok({ port: server.address().port, core, close: () => { clearInterval(timer); for (const c of wss.clients) c.terminate(); server.close(); file.close(); } })));
}
if (import.meta.url === `file://${process.argv[1]}`) {
  // Requests are signed for one relay by name. Without the real name, another relay could pass them on here.
  if (!process.env.PUBLIC_HOST) { console.error('Set PUBLIC_HOST to the name people reach this relay by, for example relay.example.org'); process.exit(1); }
  const r = await startRelay({ port: Number(process.env.PORT || 8790), data: process.env.DATA || './relay-data', publicHost: process.env.PUBLIC_HOST || null, env: process.env });
  console.log(`BRC Mail relay on port ${r.port}`);
}
