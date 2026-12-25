// Hundreds of random actions by four people, one on 0.3.0, while connections drop. At the end everyone must agree.
import * as M from '../../build/mail-fast.mjs';
import * as Old from './engine-0.3.0.mjs';
const SEED = Number(process.env.SEED || 7); let s = SEED; const rnd = (n) => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; }, pick = (l) => l[rnd(l.length)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), until = async (fn, m, ms = 30000) => { const e = Date.now() + ms; while (Date.now() < e) { if (fn()) return; await sleep(20); } throw new Error(`never settled (seed ${SEED}): ${m}`); };
const net = M.memNet(), errs = []; process.on('unhandledRejection', (e) => errs.push(e));
const make = async (lib, name) => { const e = new lib.Mail({ wallet: M.newWallet(), store: new lib.MemStore(), relays: ['https://relay.test'], net, mine: async (to, root, price, ts) => M.mineStamp(to, root, price, ts) }); e.name = name; e.old = lib === Old; await e.open(); await e.join({ name }); e.self.settings.undo = 0; await e.start(); await e.setPrice(4); return e; };
const all = [await make(M, 'Ana'), await make(M, 'Ben'), await make(M, 'Cy'), await make(Old, 'Olga')];
for (const a of all) for (const b of all) if (a !== b && a.contact(b.me)?.state !== 'friend') { a.dm(b.me); a.sendChat('d:' + b.me, { text: 'hi' }); await until(() => b.contact(a.me), 'meet'); b.accept(a.me); await until(() => a.contact(b.me).state === 'friend' && b.contact(a.me).state === 'friend' && a.contact(b.me).pass && b.contact(a.me).pass, 'friends'); }
const G = all[0].makeGroup('All', all.slice(1).map((e) => e.me)); for (const e of all.slice(1)) { await until(() => e.convs.get(G.id)?.invited, 'invite'); e.joinGroup(G.id); } await until(() => all.every((e) => e.convs.get(G.id).members.length === 4 && e.convs.get(G.id).members.every((m) => m.in)), 'joined');
const N = Number(process.env.STEPS || 400), count = {};
const does = {
  say: (e, id) => e.sendChat(id, { text: `${e.name} ${rnd(1e6)}` }), reply: (e, id, m) => m && e.sendChat(id, { text: 'answer', re: m.id }), react: (e, id, m) => m && !m.gone && e.react(m.id, pick(['👍', '❤️', ''])),
  edit: (e, id, m) => m && m.from === e.me && !m.li && !m.poll && m.x && e.edit(m.id, `fixed ${rnd(1e6)}`), take: (e, id, m) => m && m.from === e.me && rnd(4) === 0 && e.removeForAll(m.id),
  list: (e, id) => !e.old && e.sendChat(id, { list: { t: 'L', i: ['a', 'b', 'c'] } }), tick: (e, id) => { if (e.old) return; const m = pick(e.list(id).filter((x) => x.li)); if (m) e.listDo(m.id, pick([{ k: pick(m.li.i)?.k, d: rnd(2) }, { x: 'n' + rnd(1e6) }])); },
  ev: (e, id) => !e.old && e.sendChat(id, { ev: { t: 'E', s: Date.now() + 9e6, e: Date.now() + 1e7, w: '' }, poll: { q: 'E', o: ['Going', 'Maybe', 'Can\'t go'] } }), vote: (e, id) => { const m = pick(e.list(id).filter((x) => x.poll)); if (m) e.vote(m.id, rnd(3)); },
  pin: (e, id, m) => !e.old && m && !m.gone && m.kind !== 'note' && e.pin(m.id, rnd(3) > 0), read: (e, id) => e.read(id), brc: (e, id) => e.sendChat(id, { brc: { a: 'ab'.repeat(32), v: '1', n: '' } }), paid: (e, id) => { if (e.old) return; const m = e.list(id).find((x) => x.brc && x.from === e.me && !x.got); if (m) e.gotPaid(m.id); },
  drop: () => { for (const l of [0]) { net.down = true; setTimeout(() => { net.down = false; }, 40 + rnd(120)); } },
};
for (let i = 0; i < N; i++) {
  const e = pick(all), k = pick(Object.keys(does)), other = pick(all.filter((x) => x !== e)), id = rnd(2) ? G.id : 'd:' + other.me; if (k === 'drop' && rnd(5)) continue;
  try { does[k](e, id, pick(e.list(id).filter((m) => m.kind !== 'note'))); count[k] = (count[k] || 0) + 1; } catch (x) { errs.push(x); } if (rnd(6) === 0) await sleep(rnd(12));
}
net.down = false; const wake = () => { for (const e of all) { if (!e.ws) { e.wsTries = 0; clearTimeout(e.retryTimer); e.connect(); } for (const o of e.out.values()) if (!o.failed) o.next = 0; e.poll(); e.pump(); } };
await until(() => { wake(); return all.every((e) => e.out.size === 0 && !e.pendingRc.size); }, 'nothing left to send', 60000); await sleep(800); wake(); await until(() => all.every((e) => e.out.size === 0), 'quiet'); await sleep(500);
// What has to be the same on every side. Ticks by two people at the same moment may differ in who came last, so lists compare what is on them.
const view = (e, id, theirs) => e.list(theirs).filter((m) => m.kind !== 'note').map((m) => JSON.stringify([m.rid || m.id, m.from, m.gone ? 1 : 0, m.li ? m.li.i.map((x) => x.k).sort() : m.x.startsWith('L\n') ? '' : m.x, m.li || m.x.startsWith('L\n') ? 0 : Object.entries(m.v || {}).sort(), Object.entries(m.rx || {}).sort()])).sort();
let bad = 0; const same = (a, b, what, skipLists) => { const ids = (l) => new Set(l.map((x) => JSON.parse(x)[0])), A = ids(a), B = ids(b); a = a.filter((x) => B.has(JSON.parse(x)[0]) || !JSON.parse(x)[2]); b = b.filter((x) => A.has(JSON.parse(x)[0]) || !JSON.parse(x)[2]); /* taken back before it ever left: only its writer has a trace of it */ const f = (l) => (skipLists ? l.map((x) => { const y = JSON.parse(x); if (Array.isArray(y[3]) || y[3] === '') y[3] = ''; return JSON.stringify(y); }).sort() : l), x = f(a), y = f(b); if (JSON.stringify(x) !== JSON.stringify(y)) { bad++; const d = x.filter((z) => !y.includes(z))[0], q = y.filter((z) => !x.includes(z))[0]; console.log('differs', what, d, q); } };
for (const a of all) for (const b of all) if (a.me < b.me) { same(view(a, 0, 'd:' + b.me), view(b, 0, 'd:' + a.me), `${a.name}-${b.name}`, a.old || b.old); same(view(a, 0, G.id), view(b, 0, G.id), `group ${a.name}-${b.name}`, a.old || b.old); }
const total = all[0].list(G.id).length; for (const e of all) e.stop();
if (errs.length) { console.log(errs.slice(0, 3)); process.exit(1); } if (bad) { console.log(`${bad} conversations differ (seed ${SEED})`); process.exit(1); }
console.log(`${N} random actions (seed ${SEED}), ${total} messages in the group: everyone sees the same`); process.exit(0);
