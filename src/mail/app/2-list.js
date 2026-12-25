
// ---------------------------------------------------------------- drawing: folders and the list
let due = false; const wanted = new Set();
function changed(what) {
  if (!M) return;
  // Sent or thrown away on my other device while it is open here: don't bring it back.
  if (what === 'drafts' && S.compose && M.sentElsewhere === S.compose.id) {
    const c = S.compose, { start, done, shared, ...d } = c, more = JSON.stringify([c.su, c.x]) !== c.shared; // written here and never passed on: keep it, as a letter of its own
    c.done = true; clearTimeout(dTimer); S.compose = null; paneKey = ''; M.sentElsewhere = null;
    if (more) M.saveDraft({ ...structuredClone(d), id: `dr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` });
    toast(more ? 'You finished this letter on another device. What you wrote here is in Drafts.' : 'You finished this letter on another device.'); what = 'msgs';
  }
  wanted.add(what); if (due) return; due = true;
  (document.hidden ? (f) => setTimeout(f, 200) : requestAnimationFrame)(() => {
    due = false; const w = new Set(wanted); wanted.clear();
    if (!M || $('#app').hidden) return;
    if (w.size === 1 && w.has('stamp')) { paintStamps(); return; }
    if (w.size === 1 && w.has('typing')) { paintSub(); drawList(); return; }
    if (w.size === 1 && w.has('drafts')) { drawNav(); if (S.nav === 'drafts') drawList(); return; }
    draw();
  });
}
function showApp() {
  $('#gate').hidden = true; $('#gate').replaceChildren(); $('#app').hidden = false;
  if (M.self.first) { prefs.news = NEWS; savePrefs(); M.self.first = false; M.saveSelf(); S.page = 'you'; }
  draw();
}
function draw() { if (!M) return; drawNav(); drawList(); drawPane(); $('#app').classList.toggle('open', !!(S.conv || S.page || S.compose)); }

const convs = () => [...M.convs.values()], active = (v) => !v.bin && !v.archived && !v.req && !v.invited && !v.snooze;
const requests = () => convs().filter((v) => (v.req || v.invited) && !v.bin && M.contact(v.req || v.admin)?.state !== 'blocked');
const lastOf = (v) => { const l = M.list(v.id), now = Date.now() + 60000; return l.findLast((m) => m.kind !== 'note' && !(m.when > now)) || l.findLast((m) => m.kind !== 'note') || null; };
const NAV = {
  inbox: ['inbox', 'Inbox', (v) => active(v) && (v.kind !== 'letter' || M.list(v.id).some((m) => m.from !== M.me))],
  chats: ['chat', 'Chats', (v) => active(v) && v.kind !== 'letter'],
  letters: ['file', 'Letters', (v) => active(v) && v.kind === 'letter'],
  requests: ['ask', 'Requests'], events: ['cal', 'Coming up'], sched: ['clock', 'Waiting to go'], starred: ['star', 'Starred'],
  sent: ['sent', 'Sent letters', (v) => v.kind === 'letter' && !v.bin && M.list(v.id).some((m) => m.from === M.me)],
  drafts: ['draft', 'Drafts'], later: ['bell', 'Reminders', (v) => v.snooze && !v.bin], archive: ['arch', 'Archive', (v) => v.archived && !v.bin && !v.req], bin: ['bin', 'Bin', (v) => !!v.bin], people: ['people', 'People'],
};
const FOLDERS = ['inbox', 'chats', 'letters', 'requests', 'events', 'sched', 'starred', 'sent', 'drafts', 'later', 'archive', 'bin'];
function unread(k) {
  if (k === 'requests') return requests().length;
  if (k === 'drafts') return M.drafts.size;
  if (k === 'events') return upcoming().length; if (k === 'sched') return scheduled().length;
  if (k === 'later') return convs().filter(NAV.later[2]).length;
  return ['inbox', 'chats', 'letters'].includes(k) ? convs().filter((v) => NAV[k][2](v) && !v.muted && (v.unread || v.mark)).length : 0;
}
const labels = () => [...new Set(convs().flatMap((v) => v.labels || []))].sort();
/** Two folders only show up when there is something in them. */
const folders = () => FOLDERS.filter((k) => !['events', 'sched'].includes(k) || S.nav === k || unread(k));
function goNav(k, label = null) { flushDraft(); Object.assign(S, { sel: null, nav: k, label, conv: null, page: null, compose: null, q: '' }); draw(); $('.rows')?.scrollTo(0, 0); }

function drawNav() {
  const item = (k) => { const n = unread(k); return el('button', { type: 'button', class: 'ni', 'aria-current': S.nav === k && S.page !== 'settings' ? 'page' : null, title: NAV[k][1], onclick: () => goNav(k) }, icon(NAV[k][0]), el('span', {}, NAV[k][1]), n ? el('span', { class: 'n' + (!['drafts', 'later', 'events', 'sched'].includes(k) ? ' hot' : '') }, String(n)) : null); };
  const focus = document.activeElement?.closest?.('#nav, #tabs') ? [...document.activeElement.parentElement.children].indexOf(document.activeElement) : -1, inNav = !!document.activeElement?.closest?.('#nav');
  $('#nav').replaceChildren(el('div', { class: 'brand' }, mark(), word()), btn('Write', (e) => writeMenu(e.currentTarget), 'main', 'pen'),
    ...folders().map(item), el('hr'), item('people'), ...labels().map((l) => el('button', { type: 'button', class: 'ni', title: l, 'aria-current': S.label === l ? 'page' : null, onclick: () => goNav('label', l) }, icon('tag'), own(l))),
    el('div', { class: 'foot' }, el('button', { type: 'button', class: 'who', 'aria-label': `${T('Settings')}: ${M.self.at ? '@' + M.self.at : nameOf(M.me)} ${T(demo ? 'Practice mode' : M.online ? 'Connected' : 'Connecting…')}`, onclick: () => openPage('settings') }, face(M.me), el('div', { class: 'grow' }, own(M.self.at ? '@' + M.self.at : nameOf(M.me), 'b'), el('small', {}, el('i', { class: 'dot' + (M.online ? ' on' : '') }), el('span', {}, demo ? 'Practice mode' : M.online ? 'Connected' : 'Connecting…'))), icon('gear'))));
  const tab = (k, ic, t, on, go) => el('button', { type: 'button', 'aria-current': on ? 'page' : null, onclick: go }, icon(ic), el('span', {}, t), unread(k) ? el('span', { class: 'badge' }, String(unread(k))) : null);
  $('#tabs').replaceChildren(tab('inbox', 'inbox', 'Inbox', S.nav === 'inbox', () => goNav('inbox')), tab('requests', 'ask', 'Requests', S.nav === 'requests', () => goNav('requests')), tab('people', 'people', 'People', S.nav === 'people', () => goNav('people')),
    tab('more', 'more', 'More', !['inbox', 'requests', 'people'].includes(S.nav), (e) => menu(e.currentTarget, [...folders().filter((k) => !['inbox', 'requests'].includes(k)).map((k) => [NAV[k][0], NAV[k][1], () => goNav(k)]), ...labels().map((l) => ['tag', l, () => goNav('label', l)]), null, ['gear', 'Settings', () => openPage('settings')]])));
  if (focus >= 0) $(inNav ? '#nav' : '#tabs').children[focus]?.focus?.({ preventScroll: true });
  const n = unread('inbox') + unread('requests'), ti = n ? `(${n}) BRC Mail` : 'BRC Mail';
  if (document.title !== ti) document.title = ti;
  try { if (n) navigator.setAppBadge?.(n); else navigator.clearAppBadge?.(); } catch { /* not on this browser */ }
}

function statusIcon(m) {
  const s = Object.values(m.to || {}); if (!s.length) return null;
  const t = (ic, label, cls) => { const i = icon(ic, cls); i.removeAttribute('aria-hidden'); i.setAttribute('role', 'img'); i.setAttribute('aria-label', T(label)); return i; };
  if (s.some((x) => String(x).startsWith('f'))) return t('warn', 'Not sent', 'bad');
  if (s.includes('st')) return t('stamp', 'Making a stamp');
  if (s.includes('q')) return t('clock', 'Waiting to go');
  if (s.every((x) => x === 'r')) return t('checks', 'Read', 'r');
  if (s.every((x) => x === 'r' || x === 'd')) return t('checks', 'Delivered');
  return t('check', 'Sent');
}
/** Splits off the earlier letter quoted at the end of an answer. */
function splitQuote(x) {
  const l = x.split('\n'); let i = l.length;
  while (i > 0 && (/^>/.test(l[i - 1]) || !l[i - 1].trim())) i--;
  if (!l.slice(i).some((s) => /^>/.test(s))) return [x, ''];
  if (i > 0 && /:$/.test(l[i - 1])) i--;
  const own1 = l.slice(0, i).join('\n').trimEnd();
  return own1 ? [own1, l.slice(i).join('\n')] : [x, ''];
}
function preview(m) {
  if (!m) return '';
  if (m.gone) return el('i', {}, 'Message taken back');
  if (m.li) return el('span', {}, el('span', {}, 'List'), ': ', own(m.li.t || m.li.i.map((x) => x.x).join(', ').slice(0, 80)));
  const L = findLinks(m.x || ''), t = splitQuote(L.rest)[0].replace(/\s+/g, ' ').replace(/[*`]/g, '').slice(0, 120);
  if (t.trim()) return own(t);
  if (L.cards.length) return el('span', {}, { pay: 'A payment on the chain', block: 'A block on the chain', coin: 'A coin address', box: 'A mailbox', letter: 'A sealed letter from BRC Post', words: 'A letter with secret words', signed: 'A signed message' }[L.cards[0].k] || 'A damaged link');
  if (m.ev) return el('span', {}, el('span', {}, 'Invitation'), ': ', own(m.ev.t));
  if (m.poll) return own(m.poll.q);
  if (m.brc) return el('span', {}, 'Asks for BRC');
  if (m.who) return el('span', {}, 'Introduces someone');
  if (m.at) return m.at[0].type.startsWith('image/') ? el('span', {}, 'Photo') : m.at[0].type.startsWith('audio/') ? el('span', {}, 'Voice message') : own(m.at[0].name);
  return m.nofile ? el('span', {}, 'A file') : '';
}
function row(v) {
  const m = lastOf(v), un = v.unread || v.mark, d = v.draft, t = M.typing.get(v.id), letter = v.kind === 'letter';
  const who = letter ? [...new Set(M.list(v.id).filter((x) => x.kind !== 'note').map((x) => x.from))].map((a) => meOr(a, 'me')).join(', ') || v.people.map(nameOf).join(', ') : convName(v);
  const line = t ? el('span', { class: 'good' }, 'typing…') : d ? [el('span', { class: 'bad' }, 'Draft'), ' ', own(d)] : v.invited ? el('span', {}, 'Invites you to a group') : [v.kind === 'group' && m && m.from !== M.me ? own(nameOf(m.from) + ': ') : null, preview(m)];
  const on = picking() && S.sel.has(v.id);
  const n = el('button', { type: 'button', class: 'it' + (un ? ' un' : ''), 'data-id': v.id, 'aria-current': S.conv === v.id && !picking() ? 'true' : null, 'aria-pressed': picking() ? String(on) : null, onclick: (e) => { if (Date.now() - (S.heldAt || 0) < 700) return; if (picking()) pickToggle(v.id); else if (e.ctrlKey || e.metaKey || e.shiftKey) pickStart(v.id); else openConv(v.id); }, oncontextmenu: (e) => { e.preventDefault(); if (matchMedia('(hover: hover)').matches && !picking()) convMenu({ x: e.clientX, y: e.clientY }, v); } },
    picking() ? el('span', { class: 'av tick' + (on ? ' on' : ''), 'aria-hidden': 'true' }, on ? icon('check') : null) : convFace(v), el('div', { class: 'grow' }, el('div', { class: 't' }, own(who, 'b'), el('time', {}, v.snooze ? when(v.snooze) : v.last ? when(v.last) : '')),
      letter ? el('div', { class: 'su', translate: v.su ? 'no' : null }, v.su || '(no subject)') : null,
      el('div', { class: 'r' }, m && m.from === M.me && !d && !t ? statusIcon(m) : null, el('div', { class: 'p' }, line), letter && M.list(v.id).some((x) => x.at) ? icon('clip') : null, v.pinned ? icon('pin') : null, v.muted ? icon('mute') : null, v.ment ? el('span', { class: 'badge', role: 'img', 'aria-label': T('You are named') }, '@') : null, v.nudged ? el('span', { class: 'tag w' }, 'No answer yet') : v.nudge ? icon('bell') : null, v.unread ? el('span', { class: 'badge' }, String(v.unread)) : v.mark ? el('span', { class: 'badge' }, '•') : null),
      v.labels?.length ? el('div', { class: 'row wrap', style: 'gap:.3rem;margin-top:.2rem' }, v.labels.map((l) => el('span', { class: 'tag', translate: 'no' }, l))) : null));
  touchRow(n, v); return n;
}
const empty = (ic, t, p, b) => el('div', { class: 'empty' }, icon(ic), el('b', {}, t), p ? el('p', {}, p) : null, b);
function hit(m) {
  const v = M.convs.get(m.conv);
  return el('button', { type: 'button', class: 'it', onclick: () => openConv(m.conv, m.id) }, face(m.from), el('div', { class: 'grow' }, el('div', { class: 't' }, own(meOr(m.from, 'me'), 'b'), el('time', {}, when(m.ts))), v && v.kind !== 'dm' ? el('div', { class: 'su' }, own(convName(v))) : null, el('div', { class: 'p' }, S.q ? snippet(m.x || m.su || '', S.q) : preview(m))));
}
function snippet(t, q) {
  q = q.split(' ').filter((x) => !/^\w+:/.test(x)).join(' '); t = t.replace(/\s+/g, ' ');
  const i = Math.max(0, t.toLowerCase().indexOf(q.toLowerCase()) - 25);
  return rich((i ? '…' : '') + t.slice(i, i + 140), { links: false, find: q });
}
/** Everything here happens on this device: the relay never sees what you look for. */
function search(q) {
  const f = {}, words = q.replace(/\b(from|in|has|before|after):(\S+)/gi, (_, k, v) => { f[k.toLowerCase()] = v.toLowerCase(); return ''; }).trim().toLowerCase(), out = [];
  const has = { photo: (m) => m.at?.some((f) => f.type.startsWith('image/')), voice: (m) => m.at?.some((f) => f.type.startsWith('audio/')), list: (m) => m.li, brc: (m) => m.brc, file: (m) => m.at, link: (m) => /https?:/.test(m.x), star: (m) => m.star };
  for (const m of [...M.msgs.values()].sort((a, b) => b.ts - a.ts)) {
    const v = M.convs.get(m.conv);
    if (m.kind === 'note' || m.gone || !v || (v.req && M.contact(v.req)?.state === 'blocked')) continue;
    if (f.from && !(f.from === 'me' ? m.from === M.me : nameOf(m.from).toLowerCase().includes(f.from) || m.from.startsWith(f.from))) continue;
    if (f.has && !(has[f.has] || (() => false))(m)) continue;
    if (f.before && !(m.ts < Date.parse(f.before))) continue;
    if (f.after && !(m.ts >= Date.parse(f.after))) continue;
    if (f.in && !convName(v).toLowerCase().includes(f.in)) continue;
    if (words && ![m.x, m.su, nameOf(m.from), ...(m.at || []).map((x) => x.name)].some((x) => x && x.toLowerCase().includes(words))) continue;
    out.push(m); if (out.length >= 150) break;
  }
  return out;
}
const prow = (c) => el('button', { type: 'button', class: 'it', 'data-id': 'p' + c.a, 'aria-current': S.page === 'person' && S.who === c.a ? 'true' : null, onclick: () => openPerson(c.a) }, face(c.a), el('div', { class: 'grow' }, el('div', { class: 't' }, own(nameOf(c.a), 'b'), c.verified ? el('span', { class: 'tag g' }, icon('shield'), 'Checked') : null), el('div', { class: 'p' }, c.state === 'out' ? 'Waiting for their first answer' : c.prof?.nm ? own('@' + c.prof.nm) : el('span', { class: 'mono' }, `${c.a.slice(0, 10)}…${c.a.slice(-6)}`))));
const EMPTY = {
  inbox: () => empty('inbox', 'All quiet', 'New letters and chats arrive here. Share your link so people can write to you.', btn('Show my link', () => openPage('you'), 'main sm')),
  chats: () => empty('chat', 'No chats yet', 'Start one with someone you know.', btn('New chat', newChat, 'main sm')),
  letters: () => empty('file', 'No letters yet', 'Letters are for longer things, with a subject and several people.', btn('Write a letter', () => compose(), 'main sm')),
  requests: () => empty('shield', 'No requests', 'When someone new writes, their first message waits here until you decide.'),
  starred: () => empty('star', 'Nothing starred', 'Star a message to find it again here.'), sent: () => empty('sent', 'Nothing sent yet'),
  drafts: () => empty('draft', 'No drafts', 'Letters you start are kept here until you send them.'),
  events: () => empty('cal', 'Nothing coming up', 'Invitations you haven\'t turned down are listed here.'), sched: () => empty('clock', 'Nothing waiting', 'Messages with a time to go are listed here until they do.'),
  later: () => empty('bell', 'No reminders', 'Choose “Remind me later” on a conversation and it comes back to the top at that time.'),
  archive: () => empty('arch', 'Archive is empty', 'Archived conversations come back by themselves when someone writes.'),
  bin: () => empty('bin', 'The bin is empty', 'Things stay here for 30 days.'), label: () => empty('tag', 'Nothing with this label'),
  people: () => empty('people', 'No people yet', 'Add someone by their @name, address or mailbox link, or send them yours.', btn('Add someone', addPerson, 'main sm')),
};
function listRows() {
  if (/\bhas:unread\b/.test(S.q)) { // whole conversations, not messages
    const w = S.q.replace(/\bhas:unread\b/, '').trim().toLowerCase(), l = convs().filter((v) => !v.bin && !v.req && !v.invited && (v.unread || v.mark) && (!w || convTitle(v).toLowerCase().includes(w))).sort((a, b) => b.last - a.last);
    return l.length ? l.map(row) : [empty('checks', 'Everything is read')];
  }
  if (S.q) {
    const r = search(S.q), p = [...M.contacts.values()].filter((c) => ['friend', 'out'].includes(c.state) && nameOf(c.a).toLowerCase().includes(S.q.toLowerCase())).slice(0, 5);
    if (!r.length && !p.length) return [empty('search', 'Nothing found', 'You can also use from:maya, has:file, has:link, before:2026-12-01 or in:trip.')];
    return [...(p.length ? [el('div', { class: 'sect' }, 'People'), ...p.map(prow)] : []), ...(r.length ? [el('div', { class: 'sect' }, 'Messages'), ...r.map(hit)] : [])];
  }
  if (S.nav === 'people') {
    const by = (f) => [...M.contacts.values()].filter(f).sort((a, b) => nameOf(a.a).localeCompare(nameOf(b.a))), all = by((c) => ['friend', 'out'].includes(c.state)), bl = by((c) => c.state === 'blocked');
    return [...(all.length ? all.map(prow) : [EMPTY.people()]), ...(bl.length ? [el('div', { class: 'sect' }, 'Blocked'), ...bl.map(prow)] : [])];
  }
  if (S.nav === 'events') return upcoming().map(evRow);
  if (S.nav === 'sched') return scheduled().map((m) => { const n = hit(m); $('time', n).textContent = when(m.when); return el('div', { class: 'row wt' }, n, ib('more', 'More', (e) => whenMenu(e.currentTarget, m))); });
  if (S.nav === 'starred') return [...M.msgs.values()].filter((m) => m.star).sort((a, b) => b.ts - a.ts).map(hit);
  if (S.nav === 'drafts') return [...M.drafts.values()].sort((a, b) => b.ts - a.ts).map((d) => el('button', { type: 'button', class: 'it', 'aria-current': S.compose?.id === d.id ? 'true' : null, onclick: () => compose(d) }, el('span', { class: 'av', 'data-c': 7 }, icon('draft')), el('div', { class: 'grow' }, el('div', { class: 't' }, own(d.to.map(nameOf).join(', ') || T('Nobody yet'), 'b'), el('time', {}, when(d.ts))), el('div', { class: 'su', translate: d.su ? 'no' : null }, d.su || '(no subject)'), el('div', { class: 'p' }, own(d.x.slice(0, 100))))));
  const f = S.nav === 'label' ? (v) => (v.labels || []).includes(S.label) && !v.bin : NAV[S.nav][2];
  S.rows = (S.nav === 'requests' ? requests() : convs().filter(f)).filter((v) => M.list(v.id).length || v.kind === 'group' || v.draft || S.conv === v.id).sort((a, b) => (b.pinned || 0) - (a.pinned || 0) || b.last - a.last); return S.rows.map(row);
}
function drawList() {
  if (S.swiping) return; // a finger is on a row: it is drawn again when it lifts
  const L = $('#list'), focus = document.activeElement, keep = L.contains(focus) ? focus.dataset.id : null, top = $('.rows', L)?.scrollTop || 0;
  let head = $('.lh', L);
  if (!head) {
    const q = el('input', { type: 'search', placeholder: 'Search everything', 'aria-label': 'Search everything', oninput: (e) => { S.q = e.target.value.trim(); drawList(); } });
    head = el('div', { class: 'lh' }, el('div', { class: 'row' }, el('h1', { class: 'grow' }), el('span', { class: 'hb row' })), el('div', { class: 'search' }, icon('search'), q), el('div', { class: 'chipbar', role: 'group', 'aria-label': 'Show only', onpointerdown: (e) => e.preventDefault() }, [['unread', 'Unread'], ['photo', 'Photos'], ['file', 'Files'], ['link', 'Links'], ['voice', 'Voice'], ['list', 'Lists'], ['brc', 'BRC']].map(([k, t]) => el('button', { type: 'button', 'data-k': k, onclick: () => { const on = S.q.includes(`has:${k}`); S.q = [S.q.replace(/\bhas:\w*/g, '').trim(), on ? '' : `has:${k}`].filter(Boolean).join(' '); q.value = S.q; drawList(); q.focus(); } }, t))));
    q.addEventListener('focus', () => head.classList.add('finding')); q.addEventListener('blur', () => { if (!S.q) head.classList.remove('finding'); });
    L.replaceChildren(head, el('div', { class: 'strips' }), el('div', { class: 'rows' }), el('button', { type: 'button', class: 'fab', 'aria-label': 'Write', onclick: (e) => writeMenu(e.currentTarget) }, icon('pen')));
  }
  const h = $('h1', head), key = S.q ? 'Search' : S.label ? 'l:' + S.label : NAV[S.nav]?.[1] || 'Inbox';
  if (h.dataset.k !== key) { h.dataset.k = key; h.replaceChildren(!S.q && S.label ? own(S.label) : key); }
  const qi = $('input', head); if (qi.value.trim() !== S.q) qi.value = S.q;
  if (!S.q && document.activeElement !== qi) head.classList.remove('finding'); for (const c of head.querySelectorAll('.chipbar button')) c.setAttribute('aria-pressed', String(S.q.includes(`has:${c.dataset.k}`)));
  const emptyBin = async () => { if (await ask('Empty the bin?', 'Everything in it is removed from this device for good.', 'Empty the bin', { danger: true })) for (const v of convs()) if (v.bin) await M.removeConv(v.id); };
  $('.hb', head).replaceChildren(...(S.q ? [] : S.nav === 'label' && !picking() ? [ib('edit', 'Rename or remove this label', () => labelEdit(S.label)), $('.rows .it', L) ? ib('select', 'Select', () => pickStart()) : null].filter(Boolean) : S.nav === 'people' ? [ib('plus', 'Add someone', addPerson)] : S.nav === 'bin' && convs().some((v) => v.bin) ? [btn('Empty', emptyBin, 'sm')] : [unread(S.nav) && ['inbox', 'chats', 'letters'].includes(S.nav) ? ib('checks', 'Mark all as read', () => { for (const v of convs()) if (NAV[S.nav][2](v)) M.read(v.id); }) : null, (S.rows0 = !['starred', 'drafts', 'requests', 'events', 'sched'].includes(S.nav)) && !picking() && $('.rows .it', L) ? ib('select', 'Select', () => pickStart()) : null].filter(Boolean)));
  $('.strips', L).replaceChildren(...strips());
  S.rows = null; const rows = listRows(), R = $('.rows', L); if (!S.rows || S.q) S.sel = null;
  L.classList.toggle('picking', picking()); $('.selbar', L)?.remove(); if (picking()) { head.after(pickBar(S.rows)); }
  R.replaceChildren(...(rows.length ? rows : [EMPTY[S.nav]()])); R.scrollTop = top;
  if (keep) R.querySelector(`[data-id="${CSS.escape(keep)}"]`)?.focus({ preventScroll: true });
}
function strips() {
  const out = [], strip = (c, ...k) => out.push(el('div', { class: 'strip ' + c }, ...k)), wipe = btn('Remove everything here', wipeHere, 'sm warn');
  if (demo && S.nav === 'inbox') strip('b', el('span', {}, 'Practice mode: pretend people, real encryption. Nothing leaves this page and nothing is kept.'));
  if (S.newer) strip('b', el('span', {}, 'A new version of BRC Mail is ready.'), el('div', { class: 'row' }, btn('Reload', async () => { flushDraft(); await M.saving; location.reload(); }, 'sm main')));
  if (M.problem === 'storage') strip('r', el('span', {}, 'This device couldn\'t save your mail. Free some space, then reload. New mail stays on the relay until then.'));
  if (M.problem === 'removed') strip('r', el('span', {}, 'This device was removed from your mailbox. What is here stays readable, but nothing new arrives.'), el('div', { class: 'row' }, wipe));
  if (M.problem === 'gone') strip('r', el('span', {}, 'The relay no longer has this mailbox. It may have been deleted from another device.'), el('div', { class: 'row' }, wipe));
  for (const a of M.self.alerts || []) strip('', el('span', {}, 'A new device opened your mailbox.'), a.n ? own(a.n, 'b') : null, el('span', {}, 'If this wasn\'t you, remove it now and make a new mailbox: someone has your key file and password.'),
    el('div', { class: 'row wrap' }, a.ask ? btn('It\'s me: send it my mail', async () => { try { await M.sendHistory(a.d); toast('Your mail is on its way to that device.'); } catch (e) { oops(e); } }, 'sm') : null, btn('It\'s me', () => M.quiet(a.d), 'sm'), btn('Remove it', async () => { try { await M.removeDevice(a.d); toast('Removed.'); } catch (e) { oops(e); } }, 'sm warn')));
  if (!demo && S.nav === 'inbox' && prefs.news !== NEWS && M.msgs.size > 3) strip('b', el('span', {}, 'BRC Mail can do more now: shared lists, invitations, swiping, opening with your face.'), el('div', { class: 'row' }, btn('Show me', newsSheet, 'sm main'), btn('Close', () => { prefs.news = NEWS; savePrefs(); draw(); }, 'sm')));
  else if (S.canFace && !demo && !prefs.stay && !prefs.faceAsked && !keptPasskey(M.me) && S.nav === 'inbox') strip('b', el('span', {}, 'Open your mail with your face, a finger or this device\'s code, instead of typing your password?'), el('div', { class: 'row wrap' }, btn('Turn it on', () => { prefs.faceAsked = 1; savePrefs(); passkeyOn(); }, 'sm main'), btn('Not now', () => { prefs.faceAsked = 1; savePrefs(); draw(); }, 'sm')));
  const kept = Math.max(M.self.savedAt || 0, M.self.saveAsk || 0, M.self.made || 0);
  if (!demo && S.nav === 'inbox' && M.self.profile.devs.length === 1 && M.msgs.size > 40 && Date.now() - kept > 30 * 86400000) strip('b', el('span', {}, 'Your mail is only on this device. Save a locked copy now and then, or add your phone.'), el('div', { class: 'row wrap' }, btn('Save my mail', saveMail, 'sm main'), btn('Later', () => { M.self.saveAsk = Date.now(); M.saveSelf(); draw(); }, 'sm')));
  if (M.self.missed) strip('', el('span', {}, 'Some mail didn\'t reach this device: too much was waiting, or it was away for over a month. Look on your other devices.'), el('div', { class: 'row' }, btn('OK', () => { M.self.missed = 0; M.saveSelf(); draw(); }, 'sm')));
  if (M.self.asked && Date.now() - M.self.asked < 7 * 86400000) strip('b', el('span', {}, 'This device is new here. Open BRC Mail on your other device and choose “send it my mail” to bring your messages over.'), el('div', { class: 'row' }, btn('Not needed', () => { M.self.asked = 0; M.saveSelf(); draw(); }, 'sm')));
  return out;
}
async function wipeHere() {
  if (!(await ask('Remove everything on this device?', 'Messages and files kept on this device are removed. Other devices are not touched.', 'Remove', { danger: true }))) return;
  const m = M; M = null; m.stop(); await m.saving; await m.store.wipe(); await forgetKept(); forgetPasskey(); location.reload();
}
