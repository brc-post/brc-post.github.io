// The same engine through a real relay over the network, with real Sandglass stamps.
// RELAY=http://127.0.0.1:8787 tests a running one (Cloudflare's local server); without it, server.mjs is started.
import * as M from '../../build/mail-core.mjs';
import WebSocket from 'ws';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let ok = 0;
const t = async (n, f) => { const s = Date.now(); await f(); ok++; console.log('  ✓', n, `(${((Date.now() - s) / 1000).toFixed(1)} s)`); };
const until = async (fn, m, ms = 60000) => { const e = Date.now() + ms; while (Date.now() < e) { if (fn()) return; await sleep(20); } throw new Error('never happened: ' + m); };
let R = process.env.RELAY, srv = null;
if (!R) { const { startRelay } = await import('../../relay/server.mjs'); srv = await startRelay(); R = `http://127.0.0.1:${srv.port}`; }
globalThis.WebSocket = WebSocket;
const make = async (name, wallet = M.newWallet()) => { const e = new M.Mail({ wallet, store: new M.MemStore(), relays: [R], net: M.webNet, mine: async (...a) => M.mineStamp(...a) }); await e.open(); await e.join({ name }); await e.start(); await until(() => e.online, name + ' online'); return e; };
let A, B;
await t('two mailboxes made, each with a real stamp', async () => { A = await make('Ana'); B = await make('Ben'); });
await t('first letter with a real stamp, live delivery', async () => { await B.setPrice(100); A.dm(B.me); const m = A.sendChat('d:' + B.me, { text: 'hello' }); await until(() => B.msgs.has(m.id), 'arrives'); if (!(B.msgs.get(m.id).paid >= 100)) throw new Error('stamp not seen'); B.accept(A.me); await until(() => A.contact(B.me).state === 'friend', 'friends'); });
await t('100 messages each way', async () => { for (let i = 0; i < 100; i++) { A.sendChat('d:' + B.me, { text: 'a' + i }); B.sendChat('d:' + A.me, { text: 'b' + i }); } await until(() => A.list('d:' + B.me).length >= 201 && B.list('d:' + A.me).length >= 201, 'all'); });
await t('a 5 MB file', async () => { const bytes = new Uint8Array(5e6).map((_, i) => i * 7); const f = await A.attach({ name: 'big.bin', type: 'x/y', bytes }); const m = A.sendChat('d:' + B.me, { files: [f] }); await until(() => B.msgs.get(m.id)?.at, 'file'); const got = await B.file(B.msgs.get(m.id), B.msgs.get(m.id).at[0]); if (got.length !== 5e6 || got[4999999] !== bytes[4999999]) throw new Error('changed'); });
await t('names', async () => { await A.claimName('test_' + Math.random().toString(36).slice(2, 8).replace(/[^a-z]/g, 'x')); const g = await B.find('@' + A.self.at); if (g.a !== A.me) throw new Error('wrong'); });
await t('waits on the relay while away, delivered on return', async () => { B.stop(); const m = A.sendChat('d:' + B.me, { text: 'while away' }); await until(() => m.to[B.me] === 's', 'stored'); B.stopped = false; B.connect(); await until(() => B.msgs.has(m.id), 'delivered'); await until(() => m.to[B.me] === 'd', 'marked'); });
await t('strangers can\'t read, delete or listen in', async () => { const u = `${R}/v1/a/${A.me}`; for (const [m, p] of [['GET', '/mail?d=' + A.dev.d], ['DELETE', '/all'], ['PUT', '/passes'], ['POST', '/ack']]) { const r = await fetch(u + p, { method: m, body: m === 'GET' ? undefined : '{}' }); if (r.status !== 401) throw new Error(m + p + r.status); } const ws = new WebSocket(u.replace('http', 'ws') + '/live'); await new Promise((r) => ws.on('open', r)); ws.send(JSON.stringify({ d: A.dev.d, sig: 'x' })); await new Promise((r) => ws.on('close', r)); });
await t('delete', async () => { await A.deleteMailbox(); await B.deleteMailbox(); if ((await fetch(`${R}/v1/a/${A.me}/keys`)).status !== 404) throw new Error('still there'); });
console.log(`${ok} relay checks pass`); process.exit(0);
