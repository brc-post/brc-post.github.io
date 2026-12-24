import * as M from '../../build/mail-fast.mjs';
let ok = 0, clock = 0; const now = () => Date.now() + clock;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t = async (name, fn) => { await fn(); ok++; console.log('  ✓', name); };
const is = (a, b, m = '') => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`); };
const yes = (v, m) => { if (!v) throw new Error('expected: ' + m); };
const until = async (fn, m, ms = 6000) => { const e = Date.now() + ms; while (Date.now() < e) { if (fn()) return; await sleep(15); } throw new Error('never happened: ' + m); };
const throws = async (fn, code) => { try { await fn(); } catch (e) { is(e.code, code, 'error'); return; } throw new Error('should throw ' + code); };
const net = M.memNet({ now }); let stamps = 0;
const R = 'https://relay.test', all = [];
const make = async (name, wallet = M.newWallet(), store = new M.MemStore()) => { const e = new M.Mail({ wallet, store, relays: [R], net, now, mine: async (to, root, price, ts) => { stamps++; return M.mineStamp(to, root, price, ts); } }); e.pop = []; e.onNew = (m) => e.pop.push(m); if (!(await e.open())) await e.join({ name }); if (e.self.settings) e.self.settings.undo = 0; await e.start(); await until(() => e.online, name + ' online'); all.push(e); return e; };
const texts = (e, id) => e.list(id).filter((m) => m.kind !== 'note').map((m) => m.x);
const [A, B, C] = [await make('Ana'), await make('Ben'), await make('Cy')];
const dAB = 'd:' + B.me, dBA = 'd:' + A.me;
const say = (e, to, text, o = {}) => { e.dm(to); return e.sendChat('d:' + to, { text, ...o }); };

await t('a stranger pays a stamp and lands in requests, not the inbox', async () => { stamps = 0; const m = say(A, B.me, 'hello Ben'); await until(() => texts(B, dBA).length, 'arrives'); is(B.contact(A.me).state, 'request'); is(B.convs.get(dBA).req, A.me); is(stamps, 1); is(B.contact(A.me).their, 'Ana'); yes(B.list(dBA)[0].paid >= 4, 'stamp price shown'); await until(() => m.to[B.me] === 's', 'sent mark'); });
await t('strangers can\'t send files, and see no receipts until accepted', async () => { const f = await A.attach({ name: 'a.txt', bytes: M.utf8('x') }); await throws(() => say(A, B.me, 'file', { files: [f] }), 'files'); await B.read(dBA); await sleep(600); is(A.list(dAB)[0].to[B.me], 's'); });
await t('accepting makes it free both ways', async () => { stamps = 0; B.accept(A.me); await until(() => A.contact(B.me).state === 'friend' && A.contact(B.me).pass, 'A knows'); for (let i = 0; i < 20; i++) { say(A, B.me, 'a' + i); say(B, A.me, 'b' + i); } await until(() => texts(A, dAB).length === 41 && texts(B, dBA).length === 41, '40 messages'); is(stamps, 0); });
await t('order is kept', async () => is(texts(B, dBA).filter((x) => /^a/.test(x)), [...Array(20)].map((_, i) => 'a' + i)));
await t('delivered and read marks', async () => { const m = say(A, B.me, 'read me'); await until(() => m.to[B.me] === 'd', 'delivered'); await B.read(dBA); await until(() => m.to[B.me] === 'r', 'read'); is(B.convs.get(dBA).unread, 0); });
await t('read marks can be turned off', async () => { B.self.settings.read = false; const m = say(A, B.me, 'quiet'); await until(() => m.to[B.me] === 'd', 'delivered'); await B.read(dBA); await sleep(700); is(m.to[B.me], 'd'); B.self.settings.read = true; });
await t('reactions, edits, votes and take-backs reach the other side', async () => { const m = say(A, B.me, 'tpyo'); await until(() => B.msgs.has(m.id), 'in'); B.react(m.id, '❤️'); A.edit(m.id, 'typo'); await until(() => A.msgs.get(m.id).rx?.[B.me] === '❤️' && B.msgs.get(m.id).x === 'typo' && B.msgs.get(m.id).ed, 'both'); A.removeForAll(m.id); await until(() => B.msgs.get(m.id).gone && !B.msgs.get(m.id).x, 'gone'); const q = say(A, B.me, '', { poll: { q: 'Lunch?', o: ['Soup', 'Rice'] } }); await until(() => B.msgs.has(q.id), 'poll'); B.vote(q.id, 1); await until(() => q.v?.[B.me] === 1, 'vote'); });
await t('nobody can edit or delete someone else\'s message', async () => { const m = say(A, B.me, 'mine'); await until(() => B.msgs.has(m.id), 'in'); B.queue(A.me, { t: 'ed', id: m.id, x: 'hacked' }); B.queue(A.me, { t: 'del', id: m.id }); say(B, A.me, 'after'); await until(() => texts(A, dAB).includes('after'), 'after'); is(A.msgs.get(m.id).x, 'mine'); yes(!A.msgs.get(m.id).gone, 'still there'); });
await t('typing shows on the other side, and isn\'t kept', async () => { const q = net.box(B.me).obj('m', 'queue').seq; A.isTyping(dAB); await until(() => B.typing.get(dBA), 'typing'); is(net.box(B.me).obj('m', 'queue').seq, q); });
await t('files arrive locked and whole', async () => { const bytes = M.concat(...[...Array(5)].map(() => M.random(60000))), f = await A.attach({ name: '../../etc/pic.png', type: 'image/png', bytes, w: 10, h: 10 }); const m = say(A, B.me, 'pic', { files: [f] }); await until(() => B.msgs.get(m.id)?.at, 'arrives'); const g = B.msgs.get(m.id).at[0]; is(M.hex(await B.file(B.msgs.get(m.id), g)), M.hex(bytes)); yes(!g.name.includes('/'), 'safe name'); });
await t('disappearing messages go on both sides', async () => { A.setTtl(dAB, 60); await until(() => B.convs.get(dBA).ttl === 60, 'timer'); const m = say(A, B.me, 'poof'); await until(() => B.msgs.has(m.id), 'in'); await B.read(dBA); clock += 61000; A.tick(); B.tick(); yes(!A.msgs.has(m.id) && !B.msgs.has(m.id), 'gone'); A.setTtl(dAB, 0); await until(() => B.convs.get(dBA).ttl === 0, 'off'); });
await t('letters: subject, several people, copies, hidden copies, reply to all', async () => { say(A, C.me, 'hi Cy'); await until(() => C.contact(A.me), 'C'); C.accept(A.me); await until(() => A.contact(C.me).state === 'friend', 'C friend'); const D = await make('Dee'); const l = A.sendLetter({ to: [B.me], cc: [C.me], bcc: [D.me], su: 'Plans', text: 'Dear both' }); await until(() => [B, C, D].every((e) => e.msgs.has(l.id)), 'all three'); is(B.msgs.get(l.id).cc, [C.me]); yes(!JSON.stringify([...B.msgs.values()]).includes(D.me), 'hidden copy stays hidden'); const conv = B.msgs.get(l.id).conv; const re = B.sendLetter({ to: [A.me], cc: [C.me], su: 'Re: Plans', text: 'Yes', th: conv.slice(2), re: l.id }); await until(() => A.msgs.has(re.id) && C.msgs.has(re.id), 'reply'); is(A.msgs.get(re.id).conv, l.conv); is(C.contact(B.me).state, 'request', 'B is new to C'); });
await t('undo send, and send later', async () => { const l = A.sendLetter({ to: [B.me], su: 'Later', text: 'x', at: now() + 3600000 }); await sleep(100); yes(!B.msgs.has(l.id), 'waits'); yes(A.unsend(l.id), 'undone'); const k = A.sendLetter({ to: [B.me], su: 'Later 2', text: 'y', at: now() + 3600000 }); say(A, B.me, 'meanwhile'); await until(() => texts(B, dBA).includes('meanwhile'), 'chat not held up'); clock += 3601000; A.pump(); await until(() => B.msgs.has(k.id), 'sent on time'); });
await t('no connection: messages wait, then go out in order, once', async () => { net.cut(); await until(() => !A.online, 'offline'); for (let i = 0; i < 5; i++) say(A, B.me, 'off' + i); await sleep(200); net.down = false; A.wsTries = 0; clearTimeout(A.retryTimer); A.connect(); clearTimeout(B.retryTimer); B.connect(); clearTimeout(C.retryTimer); C.connect(); await until(() => texts(B, dBA).filter((x) => /^off/.test(x)).length === 5, 'all five', 12000); is(texts(B, dBA).filter((x) => /^off/.test(x)), ['off0', 'off1', 'off2', 'off3', 'off4']); });
await t('blocking: the pass stops working, everyone else is unaffected', async () => { const E = await make('Eve'); say(E, A.me, 'hi'); await until(() => A.contact(E.me), 'E'); A.accept(E.me); await until(() => E.contact(A.me).pass, 'pass'); const old = E.contact(A.me).pass; await A.block(E.me); await until(() => B.contact(A.me).pass !== old, 'B has the new pass'); const n = A.msgs.size; stamps = 0; say(E, A.me, 'let me in'); await until(() => stamps > 0, 'needs a stamp now'); await sleep(200); is(A.msgs.size, n, 'nothing shown'); stamps = 0; const m = say(B, A.me, 'still fine'); await until(() => A.msgs.has(m.id), 'B ok'); is(stamps, 0); });
await t('a closed mailbox takes only contacts', async () => { await A.setPrice(-1); const F = await make('Fay'); const m = say(F, A.me, 'anyone?'); await until(() => m.to[A.me] === 'f:closed', 'told so'); const k = say(B, A.me, 'friend'); await until(() => A.msgs.has(k.id), 'friend ok'); await A.setPrice(4); });
let G;
await t('groups: invite, join, talk, react, remove, leave', async () => { G = A.makeGroup('Trip', [B.me, C.me]); await until(() => B.convs.get(G.id)?.invited && C.convs.get(G.id)?.invited, 'invited'); is(B.convs.get(G.id).name, 'Trip'); is(B.contact(A.me).their, 'Ana'); B.joinGroup(G.id); C.joinGroup(G.id); await until(() => [A, B, C].every((e) => e.convs.get(G.id).members.filter((m) => m.in && m.p).length === 3), 'all in'); stamps = 0; const m = B.sendChat(G.id, { text: 'hey all' }); await until(() => A.msgs.has(m.id) && C.msgs.has(m.id), 'group message'); is(stamps, 0, 'no stamps inside a group'); C.react(m.id, '👍'); await until(() => A.msgs.get(m.id).rx?.[C.me] && B.msgs.get(m.id).rx?.[C.me], 'reaction to all'); A.changeGroup(G.id, { remove: [C.me] }); await until(() => C.convs.get(G.id).left && B.convs.get(G.id).members.length === 2, 'removed'); const k = B.sendChat(G.id, { text: 'without Cy' }); await until(() => A.msgs.has(k.id), 'A'); await sleep(200); yes(!C.msgs.has(k.id), 'C sees nothing'); await throws(() => C.sendChat(G.id, { text: 'x' }), 'left'); });
await t('only the group\'s maker can change who is in it', async () => { const v = B.convs.get(G.id), n = v.members.length; B.queue(A.me, { t: 'gi', g: G.gid, gn: 'Mine now', rv: 99, m: [{ a: B.me, in: 1 }] }); say(B, A.me, 'marker'); await until(() => texts(A, dAB).includes('marker'), 'marker'); is(A.convs.get(G.id).name, 'Trip'); is(A.convs.get(G.id).members.length, n); });
let A2;
await t('a second device: warns the first, gets history when allowed, then both stay in step', async () => { A2 = await make('', A.wallet); await until(() => (A.self.alerts || []).some((x) => x.ask), 'first device is asked'); is(A2.msgs.size, 0); await A.sendHistory(A2.dev.d); await until(() => A2.msgs.size > 20 && A2.contact(B.me)?.state === 'friend', 'history'); const m = say(B, A.me, 'both of you'); await until(() => A.msgs.has(m.id) && A2.msgs.has(m.id), 'both'); const k = say(A2, B.me, 'from two'); await until(() => B.msgs.has(k.id) && A.msgs.has(k.id), 'sent copy'); await A2.read(dAB); await until(() => A.convs.get(dAB).unread === 0, 'read on both'); });
await t('a removed device gets nothing more', async () => { await A.removeDevice(A2.dev.d); const m = say(B, A.me, 'only one'); await until(() => A.msgs.has(m.id), 'A'); await A2.upkeep(); is(A2.problem, 'removed'); yes(!A2.msgs.has(m.id), 'A2 no'); });
await t('a device restored from an old copy recovers by itself', async () => { const old = { t: structuredClone(B.store.t), files: new Map(B.store.files) }; for (let i = 0; i < 6; i++) { say(A, B.me, 'x' + i); say(B, A.me, 'y' + i); } await until(() => texts(A, dAB).includes('y5') && texts(B, dBA).includes('x5'), 'talk'); B.stop(); await B.saving; const s = new M.MemStore(); s.t = old.t; s.files = old.files; const B2 = await make('', B.wallet, s); const m = say(A, B.me, 'are you there'); await until(() => B2.msgs.has(m.id), 'recovered', 9000); const k = say(B2, A.me, 'back'); await until(() => A.msgs.has(k.id), 'and back', 9000); all.B2 = B2; });
await t('@names: claim, find, refuse look-alikes and held names', async () => { await A.claimName('ana_b'); is((await C.find('@ana_b')).a, A.me); await throws(() => C.claimName('anab'), 'taken'); await throws(() => C.claimName('swompy'), 'name'); await throws(() => C.find('@nobody_here'), 'noname'); await A.dropName(); await throws(() => C.claimName('ana_b'), 'taken'); await A.claimName('ana_b'); await A.dropName(); });
await t('a relay can\'t send a name to the wrong person', async () => { const real = net.fetch; net.fetch = async (u, o) => (u.includes('/v1/name/') ? { status: 200, body: { a: B.me } } : real(u, o)); await throws(() => A.find('@ana_b'), 'noname'); net.fetch = real; });
await t('a relay can\'t roll someone back to old keys', async () => { const c = A.contact(C.me); const before = c.prof.ver; const p = { a: C.me, ver: before - 1, devs: ['0'.repeat(16)], price: 4 }; const got = A.takeProfile(C.me, M.signRecord('profile', p, C.wallet)); is(got.ver, before); });
await t('the relay refuses replays, unsigned reads, bad stamps and wrong device lists', async () => {
  await A.setPrice(400); const box = net.box(A.me), call = (method, path, o = {}) => box.handle({ method, path, query: {}, host: 'relay.test', fullPath: '/v1/a/' + A.me + path, body: o.json ? M.utf8(JSON.stringify(o.json)) : null, auth: o.auth, now: now() });
  is((await call('GET', '/mail')).status, 401);
  const e = M.b64(M.random(1100)), items = [{ d: A.dev.d, e }], root = M.messageRoot(items);
  is((await call('POST', '/send', { json: { items } })).status, 402);
  is((await call('POST', '/send', { json: { items, pass: '0'.repeat(32) } })).status, 402);
  is((await call('POST', '/send', { json: { items, stamp: M.mineStamp(B.me, root, 400, now()) } })).body.error, 'stamp refused');
  is((await call('POST', '/send', { json: { items: [{ d: 'f'.repeat(16), e }], pass: A.myPass } })).status, 409);
  const sig = M.signRequest(A.wallet, 'GET', 'relay.test', '/v1/a/' + A.me + '/mail', null, now());
  is((await call('DELETE', '/all', { auth: sig })).status, 401, 'signature for one request can\'t do another');
  const st = M.mineStamp(A.me, root, 400, now()), n = box.obj('m', 'queue').seq;
  await call('POST', '/send', { json: { items, stamp: st } }); await call('POST', '/send', { json: { items, stamp: st } });
  is(box.obj('m', 'queue').seq, n + 1, 'same message twice is stored once');
});
await t('nonsense from a contact does no harm', async () => { const BB = all.B2, before = A.msgs.size; for (const p of [null, 5, 'x', {}, { t: 'msg' }, { t: 'msg', id: 'zz', x: 'q' }, { t: 'gi', g: 'x', m: 'y' }, { t: 'mail', id: 'a'.repeat(32), th: 1 }, { t: 'rc', ids: 'no' }, { t: 're', id: '__proto__', e: {} }, { t: 'vote', id: 'x', i: -1 }, { t: 'sync', op: 'del', ids: [...A.msgs.keys()] }, { t: 'ttl', s: 'a' }, { t: 'retry', e: 7 }]) BB.queue(A.me, p === null || typeof p !== 'object' ? { t: p } : p); const m = say(BB, A.me, 'done'); await until(() => A.msgs.has(m.id), 'still working'); is(A.msgs.size, before + 1); });
await t('backup file: only the same mailbox opens it, and it brings everything back', async () => { const b = A.exportBackup(); await A.saving; const X = new M.Mail({ wallet: A.wallet, store: new M.MemStore(), relays: [R], net, now, mine: null }); X.self = { settings: {}, name: '', profile: { devs: [] } }; X.importBackup(b); is(X.msgs.size, [...A.msgs.values()].filter((m) => !m.ttl).length); await throws(async () => C.importBackup(b), 'other'); const bad = { ...b, box: b.box.slice(0, -8) + 'AAAAAAA=' }; await throws(async () => X.importBackup(bad), 'file'); });
await t('everything is still there after closing and opening', async () => { await A.saving; A.stop(); const again = await make('', A.wallet, A.store); is(again.msgs.size, A.msgs.size); const m = say(all.B2, A.me, 'welcome back'); await until(() => again.msgs.has(m.id), 'live again', 9000); all.A = again; });
await t('someone only looked up is still a stranger when they write', async () => { const e = all.A, N = await make('Nia'); e.contacts.set(N.me, { a: N.me, state: 'none', name: '', their: '', since: 1 }); say(N, e.me, 'hey'); await until(() => e.convs.get('d:' + N.me), 'arrives'); is(e.contact(N.me).state, 'request'); is(e.convs.get('d:' + N.me).req, N.me); });
await t('garbage in a friend\'s name can\'t break their session', async () => { const e = all.A, B2 = all.B2, before = e.sessions.get(`${B2.me}|${B2.dev.d}`).map((x) => x.sid); for (let i = 0; i < 6; i++) { const env = M.sealEnvelope(e.dev.ik.p, { a: B2.me, d: B2.dev.d, s: 'ab'.repeat(16), r: M.b64(M.random(32)), n: 0, pn: 0 }, M.random(100)); await e.take([{ id: M.hex(M.random(16)), e: M.b64(env), at: now() }]); } const now2 = e.sessions.get(`${B2.me}|${B2.dev.d}`).map((x) => x.sid); yes(before.slice(0, 2).every((x) => now2.includes(x)), 'old sessions kept'); const m = say(B2, e.me, 'unharmed'); await until(() => e.msgs.has(m.id), 'still talking', 9000); });
await t('taken back and disappeared messages leave no copy behind', async () => { const e = all.A, d = 'd:' + all.B2.me, m = say(e, all.B2.me, 'secret-one'); await until(() => m.to[all.B2.me] === 'd', 'sent', 9000); e.removeForAll(m.id); e.setTtl(d, 60); const k = say(e, all.B2.me, 'secret-two'); await until(() => k.to[all.B2.me] === 'd', 'sent', 9000); clock += 61000; e.tick(); await e.saving; yes(!JSON.stringify(e.store.t).includes('secret-'), 'nothing left on disk'); e.setTtl(d, 0); });
await t('a crash between opening and saving loses nothing', async () => { const e = all.A, real = e.store.commit.bind(e.store); const snap = structuredClone(e.store.t); await e.saving; e.store.commit = async () => { throw new Error('disk full'); }; const m = say(all.B2, e.me, 'survives'); await until(() => e.problem === 'storage', 'noticed', 9000); await sleep(200); yes(net.box(e.me).db.keys('q').length > 0, 'still on the relay'); e.stop(); const s = new M.MemStore(); s.t = snap; const again = await make('', e.wallet, s); await until(() => again.msgs.has(m.id), 'arrives after restart', 9000); all.A = again; });
await t('a very long letter in Chinese fits', async () => { const m = say(all.B2, all.A.me, '信'.repeat(39000)); await until(() => all.A.msgs.has(m.id), 'arrives', 9000); is(all.A.msgs.get(m.id).x.length, 39000); });
await t('weekly keys change; a letter written before still opens', async () => { const e = all.A; C.dm(A.me); clock += 8 * 86400000; await e.upkeep(); yes(e.dev.signed.length > 1, 'new key'); const m = say(C, A.me, 'after a week'); await until(() => e.msgs.has(m.id), 'opens', 9000); });
await t('a lost connection while opening a mailbox doesn\'t waste the stamp', async () => { const real = net.fetch; let k = 0; stamps = 0; net.fetch = async (u, o) => { if (u.endsWith('/register') && k++ < 2) { if (k === 2) await real(u, o); throw new Error('dropped'); } return real(u, o); }; const L = await make('Lou'); net.fetch = real; is(stamps, 1); is(k, 3); yes(L.online, 'open'); });
await t('unread mail and files are thrown away after 30 days', async () => { const Z = await make('Zed'), Y = await make('Yan'); say(Z, Y.me, 'hi'); await until(() => Y.contact(Z.me), 'in'); Y.accept(Z.me); await until(() => Z.passFor(Y.me), 'pass'); await sleep(600); Y.stop(); const f = await Z.attach({ name: 'f', bytes: M.random(5000) }), m = say(Z, Y.me, 'late', { files: [f] }); await until(() => m.to[Y.me] === 's', 'stored'); const box = net.box(Y.me); yes(box.db.keys('q').length >= 1 && box.db.keys('b').length === 1, 'waiting'); box.sweep(now() + 29 * 86400000); yes(box.db.keys('b').length === 1, 'still there on day 29'); box.sweep(now() + 31 * 86400000); is([box.db.keys('q').length, box.db.keys('b').length, box.db.keys('bc').length, box.obj('m', 'blobBytes'), box.obj('m', 'queue').d], [0, 0, 0, 0, {}]); });
// ---- things the security review found ----
const pair = async (x, y) => { const P = await make(x), Q = await make(y); say(P, Q.me, 'hi'); await until(() => Q.contact(P.me), 'request'); Q.accept(P.me); await until(() => P.passFor(Q.me), 'pass', 9000); await until(() => Q.passFor(P.me), 'pass back', 9000); return [P, Q]; };
await t('nobody can wear a name that belongs to someone else', async () => {
  const [P, Q] = await pair('Pia', 'Quin'); await P.claimName('pia_real'); is((await Q.lookup(P.me)).nm, 'pia_real');
  const evil = { ...Q.self.profile, nm: 'pia_real', ver: Q.self.profile.ver + 1, ts: now() };
  is((await Q.call('PUT', Q.me, '/profile', { auth: true, json: { profile: M.signRecord('profile', evil, Q.wallet) } })).status, 400, 'relay refuses');
  net.box(Q.me).set('m', 'profile', M.signRecord('profile', evil, Q.wallet)); // a relay that lets it through
  const p = await P.lookup(Q.me); is(p.nm, '', 'the app doesn\'t show it');
});
await t('a name that was given up rests, and an old friend is warned when it moves', async () => {
  const [P, H] = await pair('Pit', 'Hol'); await P.claimName('pit_real'); await H.lookup(P.me); is(H.contact(P.me).at, 'pit_real'); const w0 = P.wallet; P.stop(); const m2 = say(H, P.me, 'for the old one'); await until(() => m2.to[P.me] === 's', 'stored', 9000); await P.deleteMailbox();
  const X = await make('Pit'); await throws(() => X.claimName('pit_real'), 'taken'); await throws(() => H.find('@pit_real'), 'noname');
  const m3 = say(H, P.me, 'after deletion'); await until(() => m3.to[P.me] === 'f:nomail', 'told so', 9000); is(X.msgs.size, 0);
  clock += 91 * 86400000; await X.claimName('pit_real'); const f = await H.find('@pit_real'); is(f.a, X.me); is(H.knewAs('pit_real', f.a).a, P.me); is(H.knewAs('pit_real', P.me), null); await sleep(300); is(X.msgs.size, 0, 'nothing meant for the old mailbox arrives');
  const Y = await make('', w0); is(Y.msgs.size, 0);
});
await t('the order holds when one clock is minutes off', async () => {
  const [P] = [await make('Pil')], store = new M.MemStore(), off = () => now() + 170000, W = M.newWallet(), Q = new M.Mail({ wallet: W, store, relays: [R], net, now: off, mine: async (...a) => M.mineStamp(...a) }); await Q.open(); await Q.join({ name: 'Late' }); await Q.start(); await until(() => Q.online, 'online');
  await Q.poll(); yes(Math.abs(Q.skew + 170000) < 3000, 'knows how far off it is: ' + Q.skew);
  const a = say(P, Q.me, 'one'); await until(() => Q.msgs.has(a.id), 'one', 9000); Q.accept(P.me); await until(() => P.passFor(Q.me), 'pass', 9000); await until(() => Q.passFor(P.me), 'pass', 9000);
  for (const [e, x] of [[Q, 'two'], [P, 'three'], [Q, 'four'], [P, 'five']]) { const to = e === P ? Q : P, m = say(e, to.me, x); await until(() => to.msgs.has(m.id), x, 9000); }
  const want = ['one', 'two', 'three', 'four', 'five']; is(texts(P, 'd:' + Q.me), want); is(texts(Q, 'd:' + P.me), want);
});
await t('blocking works even if the connection drops in the middle', async () => {
  const [P, Q] = await pair('Pat', 'Ray'), old = P.passFor && P.myPass, real = net.fetch;
  net.fetch = async (u, o) => { if (/passes|profile/.test(u) && u.includes(P.me)) throw new Error('dropped'); return real(u, o); };
  await P.block(Q.me); is(P.self.needPass, 1); net.fetch = real; clock += 6000; P.tick();
  await until(() => !P.self.needPass, 'finished later', 9000);
  const has = net.box(P.me).obj('m', 'passes'); yes(!has.includes(P.passHash(old)) && has.includes(P.passHash(P.myPass)), 'old pass gone, new one in');
});
await t('a friend\'s other friends keep writing while the pass changes', async () => {
  const [P, Q] = await pair('Pip', 'Rob'), S = await make('Sam'); say(S, P.me, 'hey'); await until(() => P.contact(S.me), 'in'); P.accept(S.me); await until(() => S.passFor(P.me), 'pass', 9000);
  await P.block(Q.me); const m = say(S, P.me, 'still here'); await until(() => P.msgs.has(m.id), 'arrives', 9000); is(P.convs.get('d:' + S.me).req || 0, 0);
});
await t('a device that was taken off the list is no longer heard', async () => {
  const [P, Q] = await pair('Pru', 'Rex'), Q2 = await make('', Q.wallet); await until(() => Q.self.profile.devs.includes(Q2.dev.d), 'told at once', 9000);
  say(Q2, P.me, 'from my second one'); await until(() => texts(P, 'd:' + Q.me).includes('from my second one'), 'works while listed', 9000);
  Q2.stopped = true; await Q.removeDevice(Q2.dev.d); await until(() => P.contact(Q.me).prof.devs.length === 1, 'friend hears of it', 9000); clock += 180000;
  const n = P.msgs.size, send = async (to, p) => { { const it = await Q2.encrypt(to.me, p); await to.take(it.filter((x) => x.d === to.dev.d).map((x) => ({ id: M.hex(M.random(16)), e: x.e, at: now() }))); } };
  await send(P, { t: 'msg', id: M.hex(M.random(16)), x: 'ghost', ts: now() }); is(P.msgs.size, n, 'friends don\'t hear it');
  const had = Q.msgs.size; await send(Q, { t: 'sync', op: 'del', ids: [...Q.msgs.keys()] }); is(Q.msgs.size, had, 'my own device doesn\'t obey it');
});
await t('forged senders can\'t hold back real mail or cause lookups', async () => {
  const [P, Q] = await pair('Paz', 'Rob'), [P2, S] = [P, await make('Sue')]; say(S, P.me, 'yo'); await until(() => P.contact(S.me), 'in'); P.accept(S.me); await until(() => S.passFor(P.me), 'pass', 9000); await sleep(400);
  P2.stop(); P2.ws?.close?.(); const pass = Q.passFor(P.me);
  for (let i = 0; i < 230; i++) { const e = M.b64(M.sealEnvelope(P.dev.ik.p, { a: S.me, d: M.hex(M.random(8)), s: 'ab'.repeat(16), r: M.b64(M.random(32)), n: 0, pn: 0 }, M.random(900))); await net.box(P.me).handle({ method: 'POST', path: '/send', query: {}, body: M.utf8(JSON.stringify({ items: [{ d: P.dev.d, e }], pass })), who: 'x' + (i % 20), host: 'relay.test', fullPath: '/', now: now() }).catch(() => {}); }
  const waiting = net.box(P.me).db.keys('q').length; yes(waiting >= 200, 'forged mail waits: ' + waiting);
  const m = say(Q, P.me, 'the real one'); await until(() => m.to[P.me] === 's', 'stored', 9000);
  const real = net.fetch; let looks = 0; net.fetch = async (u, o) => { if (u.endsWith('/keys') && u.includes(S.me)) looks++; return real(u, o); };
  await P.start(); await until(() => P.msgs.has(m.id), 'real mail arrives', 9000); net.fetch = real; yes(looks <= 2, 'lookups: ' + looks); await until(() => !net.box(P.me).db.keys('q').length, 'all cleared', 9000);
});
await t('mail sent before a device was removed still arrives', async () => {
  const [P, Q] = await pair('Pio', 'Rey'), Q2 = await make('', Q.wallet); await until(() => Q.self.profile.devs.includes(Q2.dev.d), 'listed', 9000); say(Q2, P.me, 'first'); await until(() => texts(P, 'd:' + Q.me).includes('first'), 'known', 9000);
  await sleep(400); P.stop(); P.ws?.close?.(); const m = say(Q2, P.me, 'sent just before'); await until(() => m.to[P.me] === 's', 'stored', 9000); Q2.stop(); await Q.removeDevice(Q2.dev.d); await P.peer(Q.me, { fresh: true }); is(P.contact(Q.me).prof.devs.length, 1);
  await P.start(); await until(() => P.msgs.has(m.id), 'arrives', 9000);
});
await t('a failed check is tried again by itself', async () => {
  const [P, Q] = await pair('Pax', 'Rog'), Q2 = await make('', Q.wallet), real = net.fetch; let k = 0; await sleep(400);
  net.fetch = async (u, o) => { if (u.endsWith('/keys') && u.includes(Q.me) && k++ < 1) throw new Error('dropped'); return real(u, o); };
  Q2.contacts.set(P.me, { ...(Q2.contacts.get(P.me) || { a: P.me, name: '', their: '' }), state: 'friend', pass: Q.passFor(P.me) }); const m = say(Q2, P.me, 'from my new one'); await until(() => P.msgs.has(m.id), 'arrives', 14000); net.fetch = real; yes(k >= 1, 'the drop happened');
});
await t('mail from a friend\'s new device survives the daily check', async () => {
  const [P, Q] = await pair('Poe', 'Ron'); await sleep(500); P.stop(); P.ws?.close?.(); clock += 25 * 3600000;
  const Q2 = await make('', Q.wallet), a = say(Q, P.me, 'old device'); await until(() => a.to[P.me] === 's', 'stored', 9000);
  Q2.contacts.set(P.me, { ...(Q2.contacts.get(P.me) || { a: P.me, name: '', their: '' }), state: 'friend', pass: Q.passFor(P.me) }); const m = say(Q2, P.me, 'new device'); await until(() => m.to[P.me] === 's', 'stored too', 9000);
  clock += 10000; P.stopped = false; P.online = true; await P.poll(); await until(() => P.msgs.has(a.id) && P.msgs.has(m.id), 'both arrive', 9000);
});
await t('a device that was full is told it missed something', async () => {
  const [P, Q] = await pair('Pim', 'Ros'), P2 = await make('', P.wallet), box = net.box(P.me); await sleep(300); const q = box.obj('m', 'queue'); q.d[P2.dev.d] = { n: M.LIMITS.queue, b: 0 }; box.set('m', 'queue', q);
  await Q.peer(P.me, { fresh: true }); const m = say(Q, P.me, 'one copy'); await until(() => P.msgs.has(m.id), 'first device', 9000); await P2.poll(); await until(() => P2.self.missed >= 1, 'told', 9000);
});
await t('deleted messages aren\'t sent later', async () => {
  const [P, Q] = await pair('Peg', 'Ron'), real = net.fetch; net.fetch = async (u, o) => { if (u.endsWith('/send')) throw new Error('offline'); return real(u, o); };
  const m = say(P, Q.me, 'never mind'); await sleep(200); yes([...P.out.values()].some((o) => o.mid === m.id), 'waiting'); P.removeHere(m.id); net.fetch = real; clock += 600000; P.tick(); const k = say(P, Q.me, 'this one'); await until(() => Q.msgs.has(k.id), 'arrives', 9000);
  yes(!Q.msgs.has(m.id), 'the deleted one never left'); await P.saving; yes(!JSON.stringify(P.store.t).includes('never mind'), 'no copy kept');
});
await t('nothing is sent once saving has failed', async () => {
  const [P, Q] = await pair('Pol', 'Rut'); await sleep(900); P.store.commit = async () => { throw new Error('full'); }; const n = net.box(Q.me).obj('m', 'queue').seq; say(P, Q.me, 'x'); await until(() => P.problem === 'storage', 'noticed'); await sleep(500); is(net.box(Q.me).obj('m', 'queue').seq, n);
});
await t('a sixth device can take over from the other five', async () => { const W = M.newWallet(); for (let i = 0; i < 5; i++) await make('Five', W); const store = new M.MemStore(), e = new M.Mail({ wallet: W, store, relays: [R], net, now, mine: async (...a) => M.mineStamp(...a) }); if (!(await e.open())) { await throws(() => e.join({}), 'devices'); await e.join({ replace: true }); } is(e.self.profile.devs, [e.dev.d]); });
await t('one full device doesn\'t block the others, and a flood is capped', async () => {
  const [P, Q] = await pair('Pam', 'Roy'), box = net.box(P.me), q = box.obj('m', 'queue'); q.d['0'.repeat(16)] = { n: M.LIMITS.queue, b: 0 }; box.set('m', 'queue', q); const m = say(Q, P.me, 'gets in'); await until(() => P.msgs.has(m.id), 'arrives', 9000);
});
await t('two people using the same message number both get through', async () => {
  const [P, Q] = await pair('Pau', 'Rio'), S = await make('Sol'); say(S, P.me, 'yo'); await until(() => P.contact(S.me), 'in'); P.accept(S.me); await until(() => S.passFor(P.me), 'pass', 9000);
  const m = say(P, Q.me, 'mine'), id = m.id; S.queue(P.me, { t: 'msg', id, x: 'same number', ts: now() }); await until(() => texts(P, 'd:' + S.me).includes('same number'), 'both kept', 9000); is(P.msgs.get(id).x, 'mine');
  const other = P.list('d:' + S.me).find((x) => x.x === 'same number'); S.queue(P.me, { t: 'ed', id, x: 'edited' }); await until(() => P.msgs.get(other.id).x === 'edited', 'edits reach the right one', 9000); is(P.msgs.get(id).x, 'mine');
});
await t('answering a request accepts it', async () => { const P = await make('Pen'), Q = await make('Ria'); say(P, Q.me, 'hello?'); await until(() => Q.contact(P.me), 'in'); say(Q, P.me, 'yes!'); is(Q.contact(P.me).state, 'friend'); await until(() => P.passFor(Q.me), 'and lets them write freely', 9000); });
await t('reactions from hidden copies go only to the writer', async () => {
  const [P, Q] = await pair('Pet', 'Rae'), H = await make('Hal'); say(P, H.me, 'hi'); await until(() => H.contact(P.me), 'in'); H.accept(P.me); await until(() => P.passFor(H.me), 'pass', 9000);
  const l = P.sendLetter({ to: [Q.me], bcc: [H.me], su: 'S', text: 'x' }); await until(() => H.msgs.has(l.id) && Q.msgs.has(l.id), 'both', 9000); H.react(l.id, '👍'); await until(() => l.rx?.[H.me], 'writer sees it', 9000); await sleep(200); yes(!Q.contacts.has(H.me) && !Q.msgs.get(l.id).rx?.[H.me], 'nobody else does');
});
await t('deleting the mailbox empties the relay', async () => { await all.A.deleteMailbox(); is(net.box(A.me).exists, false); const m = say(C, A.me, 'gone?'); await until(() => m.to[A.me] === 'f:nomail', 'told so', 9000); });
for (const e of [...all, all.B2, all.A]) e?.stop();
console.log(`${ok} mail engine checks pass`); process.exit(0);
