// How the engine reaches a relay: over the network, or inside the page for practice mode.
import { MailboxCore, MemDb, nameOp, liveChallenge, liveOk, parsePath } from '../../relay/src/core.js';
import { NAME_RULE, nameSkeleton } from './wire.js';

export const webNet = {
  async fetch(url, o) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), url.includes('/blob/') ? 180000 : 25000);
    try {
      const res = await fetch(url, { ...o, signal: c.signal, cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
      const bin = (res.headers.get('content-type') || '').includes('octet-stream');
      return { status: res.status, body: bin ? new Uint8Array(await res.arrayBuffer()) : await res.json().catch(() => ({})) };
    } finally { clearTimeout(t); }
  },
  socket(url) {
    const s = new WebSocket(url), o = { send: (x) => s.send(x), close: () => s.close(), onmessage: null, onclose: null };
    s.onmessage = (e) => o.onmessage && o.onmessage(e.data);
    s.onclose = () => o.onclose && o.onclose();
    return o;
  },
};

/** A whole relay in memory. Practice mode uses it, so nothing leaves the page. */
export function memNet({ now = () => Date.now(), delay = 0 } = {}) {
  const boxes = new Map(), nameDbs = new Map(), live = new Map(), wait = () => new Promise((ok) => setTimeout(ok, delay));
  const names = async (op, a) => { const k = nameSkeleton(a.name); if (!nameDbs.has(k)) nameDbs.set(k, new MemDb()); return nameOp(nameDbs.get(k), op, a.now ? { ...a, now: now() } : a); };
  const box = (address) => { if (!boxes.has(address)) boxes.set(address, new MailboxCore({ address, db: new MemDb(), names, live: { send: (d, o) => { const s = live.get(`${address}|${d}`); if (!s || !s.size) return false; for (const x of s) setTimeout(() => x.onmessage && x.onmessage(JSON.stringify(o)), delay); return true; } } })); return boxes.get(address); };
  const net = {
    box, down: false,
    async fetch(url, o) {
      await wait(); if (net.down) throw new Error('offline');
      const u = new URL(url), nm = /^\/v1\/name\/([a-z0-9_]+)$/.exec(u.pathname);
      if (nm) { const r = NAME_RULE.test(nm[1]) ? await names('get', { name: nm[1] }) : {}; return r.a ? { status: 200, body: r } : { status: 404, body: {} }; }
      const p = parsePath(u.pathname);
      const r = await box(p.address).handle({ method: o.method, path: p.path, query: Object.fromEntries(u.searchParams), body: o.body || null, auth: o.headers['x-brc'], host: u.host, fullPath: u.pathname + u.search, now: now() });
      return { status: r.status, body: r.body instanceof Uint8Array ? r.body : JSON.parse(JSON.stringify(r.body)) };
    },
    socket(url) {
      const u = new URL(url), p = parsePath(u.pathname), c = liveChallenge(); let key = null, open = true;
      const s = { onmessage: null, onclose: null, close() { if (!open) return; open = false; if (key) live.get(key)?.delete(s); setTimeout(() => s.onclose && s.onclose(), 0); },
        send(t) { if (t === 'ping') { setTimeout(() => s.onmessage && s.onmessage('pong'), 0); return; } const m = JSON.parse(t); if (!liveOk(p.address, u.host, c, m, now())) { s.close(); return; } key = `${p.address}|${m.d}`; if (!live.has(key)) live.set(key, new Set()); live.get(key).add(s); setTimeout(() => s.onmessage && s.onmessage('{"t":"ok"}'), 0); } };
      setTimeout(() => (net.down || !box(p.address).exists ? s.close() : s.onmessage && s.onmessage(JSON.stringify({ t: 'hi', c }))), delay);
      return s;
    },
    cut() { net.down = true; for (const l of live.values()) for (const s of [...l]) s.close(); },
  };
  return net;
}
