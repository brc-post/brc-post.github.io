
// ---------------------------------------------------------------- letters
S.openLet = {};
function lettersView(v) {
  const l = M.list(v.id).filter((m) => m.kind !== 'note'), box = el('div', { class: 'letters' }, el('h1', { translate: v.su ? 'no' : null }, v.su || '(no subject)'));
  l.forEach((m, i) => box.append(letter(m, v, i === l.length - 1)));
  return box;
}
function letter(m, v, last) {
  const open = S.openLet[m.id] ??= last || !m.rd || Date.now() - m.rd < 4000, mine = m.from === M.me, wait = waiting(m), toggle = () => { S.openLet[m.id] = !open; drawPane(); };
  const fails = mine ? Object.entries(m.to || {}).filter(([, s]) => String(s).startsWith('f')) : [], others = [...new Set([m.from, ...(m.tos || []), ...(m.cc || [])])].filter((a) => a !== M.me);
  const list = [...(m.tos || []), ...(m.cc || [])].map((a) => meOr(a, toMe())).join(', '), hidden = mine && m.bcc?.length ? el('p', { class: 'small muted' }, el('span', {}, 'Hidden copy'), ': ', own(m.bcc.map(nameOf).join(', '))) : null;
  const rx = Object.entries(m.rx || {});
  const head = el('div', { class: 'row lhd', style: 'padding-right:.6rem' }, el('button', { type: 'button', class: 'lh-b', 'aria-expanded': String(open), onclick: toggle }, face(m.from), el('span', { class: 'grow' }, el('span', { class: 'row', style: 'gap:.4rem' }, own(meOr(m.from, 'me'), 'b'), m.star ? icon('star') : null, m.at ? icon('clip') : null), el('small', {}, open ? [el('span', {}, 'to'), ' ', own(list || nameOf(M.me))] : preview(m))), el('span', { class: 'row small muted', style: 'gap:.4rem' }, mine ? statusIcon(m) : null, el('time', {}, when(m.ts)))), open ? ib('more', 'More', (e) => msgMenu(e.currentTarget, m, v)) : null);
  const n = el('article', { class: 'let', 'data-m': m.id }, head);
  if (!open) return n;
  n.append(el('div', { class: 'body' }, m.gone ? el('p', { class: 'muted' }, 'This letter was taken back.') : [!mine && SCAM.test(m.x) ? el('p', { class: 'bad small' }, 'Never send anyone a key, password or recovery words.') : null, ...((L) => [L.rest ? rich(L.rest, { links: !v.req }) : null, ...linkCards(m, L.cards)])(findLinks(splitQuote(m.x)[0])), splitQuote(m.x)[1] ? el('details', { class: 'quoted' }, el('summary', {}, 'Earlier text'), rich(splitQuote(m.x)[1], { links: !v.req })) : null, m.at ? el('div', { class: 'row wrap', style: 'margin-top:1rem' }, files(m, true)) : null, cards(m), hidden, rx.length ? el('div', { class: 'rx', style: 'margin:.6rem 0 0', translate: 'no' }, rx.map(([a, e]) => el('button', { type: 'button', title: meOr(a), class: a === M.me ? 'on' : '', onclick: () => M.react(m.id, e) }, e))) : null]));
  if (Object.values(m.to || {}).includes('st')) n.append(el('div', { class: 'ft' }, stampOr(m)));
  if (wait) n.append(el('div', { class: 'ft' }, icon('clock'), el('span', { class: 'grow small muted' }, full(m.when)), btn('Stop and edit', () => undoLetter(m.id), 'sm')));
  if (fails.length) n.append(el('div', { class: 'ft' }, fails.map(([a, s]) => el('span', { class: 'bad small' }, own(nameOf(a)), ': ', el('span', {}, failText(s)))), btn('Try again', () => M.retrySend(m.id), 'sm')));
  if (last && !v.req && !m.gone && !wait) n.append(el('div', { class: 'ft' }, btn('Reply', () => replyLetter(m, false), 'sm', 'reply'), others.length > 1 ? btn('Reply to all', () => replyLetter(m, true), 'sm', 'all') : '', btn('Forward', () => forward(m), 'sm', 'fwd')));
  return n;
}
const quote = (m) => `\n\n${full(m.ts)}, ${nameOf(m.from)}:\n${(m.x || '').split('\n').slice(0, 300).map((l) => '> ' + l).join('\n')}`;
const sign = () => (M.self.settings.sign ? `\n\n${M.self.settings.sign}` : '');
function replyLetter(m, all) {
  const v = M.convs.get(m.conv), first = m.from === M.me ? m.tos : [m.from], to = [...new Set(all ? [...first, ...m.tos] : first)].filter((a) => a !== M.me);
  compose({ to, cc: all ? m.cc.filter((a) => a !== M.me && !to.includes(a)) : [], su: /^re:/i.test(v.su) ? v.su : `Re: ${v.su}`, x: sign() + quote(m), th: v.id.slice(2), re: m.id });
}
function undoLetter(id) {
  const m = M.unsend(id); if (!m) { toast('Too late: it has already gone.'); return; }
  compose({ to: m.tos, cc: m.cc, bcc: m.bcc, su: m.su, x: m.x, files: m.at || [], th: M.convs.has(m.conv) ? m.conv.slice(2) : null, re: m.re || null });
}
async function forward(m) {
  if (m.kind !== 'mail') { forwardAll([m]); return; }
  const fs = [];
  try { for (const f of m.at || []) fs.push(await M.attach({ name: f.name, type: f.type, w: f.w, h: f.h, dur: f.dur, bytes: await M.file(m, f) })); } catch (e) { oops(e); return; }
  compose({ su: /^fwd:/i.test(m.su || '') ? m.su : `Fwd: ${m.su || ''}`, x: sign() + quote(m), files: fs });
}
/** One or more messages, in their order, to one conversation, or to several people each in their own chat. */
async function forwardAll(list) {
  if (list.length === 1 && list[0].kind === 'mail') { forward(list[0]); return; }
  const got = [];
  try { for (const m of list) { const fs = []; for (const f of m.at || []) fs.push({ name: f.name, type: f.type, w: f.w, h: f.h, dur: f.dur, bytes: await M.file(m, f) }); got.push([m, fs]); } } catch (e) { oops(e); return; }
  const files = got.some(([, f]) => f.length), can = (id) => !files || M.canAttach(M.members(M.convs.get(id)));
  choose('Forward to', async (ids) => {
    const ok = ids.filter(can), no = ids.length - ok.length; if (!ok.length) { toast(ERR.files); return; }
    const missed = [];
    for (const id of ok) try {
      for (const [m, fs] of got) { // each copy of a file is locked with a key of its own
        const at = []; for (const f of fs) at.push(await M.attach(f));
        M.sendChat(id, { text: m.li ? '' : m.x, files: at, poll: m.poll, ev: m.ev, list: m.li ? { t: m.li.t, i: m.li.i.map((x) => x.x) } : null, who: m.who, brc: m.brc });
      }
    } catch (e) { if (ids.length === 1) { oops(e); return; } missed.push(id); }
    if (missed.length) toast(el('span', {}, 'Everyone else has it, but it did not go to:', ' ', own(missed.map((id) => convName(M.convs.get(id))).join(', '))), null, 9000);
    else if (ids.length === 1) openConv(ok[0]); else toast(no ? `Sent to ${ok.length}. ${no} can't get files yet: they haven't accepted you.` : `Sent to ${ok.length}, each in their own chat.`);
  }, false, true);
}
/** Someone to do something with. With several, fn gets a list; without, one conversation. */
function choose(title, fn, onlyPeople = false, several = false) {
  const on = new Set(); let many = false;
  const box = el('div', { class: 'pick', style: 'max-height:50vh;overflow:auto' }), q = el('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search', autofocus: true, oninput: () => paint() }), foot = el('div', { class: 'row wrap' });
  const ready = (id) => { if (id === 'n:self') M.saveConv(M.notes()); else if (id.startsWith('d:')) M.dm(id.slice(2)); };
  const done = (ids) => { ids.forEach(ready); s.close(); fn(several ? ids : ids[0]); };
  const pick = (id, f, n) => el('button', { type: 'button', class: 'row' + (on.has(id) ? ' on' : ''), 'aria-pressed': many ? String(on.has(id)) : null, onclick: () => { if (!many) { done([id]); return; } if (on.has(id)) on.delete(id); else if (on.size < 25) on.add(id); const at = box.scrollTop, i = [...box.children].findIndex((x) => x === document.activeElement); paint(); box.scrollTop = at; box.children[i]?.focus(); } }, f, own(n, 'span'), many && on.has(id) ? icon('check') : null), said = el('p', { class: 'small muted', translate: 'no', style: 'margin:0;flex:1 1 100%' });
  const label = (id) => (id === 'n:self' ? T('Notes to myself') : id.startsWith('d:') ? nameOf(id.slice(2)) : M.convs.get(id)?.name || '');
  const paint = () => {
    const f = q.value.toLowerCase(), g = onlyPeople ? [] : M.groups().filter((v) => !v.left && !v.invited && v.name.toLowerCase().includes(f)), p = [...M.contacts.values()].filter((c) => ['friend', 'out'].includes(c.state) && nameOf(c.a).toLowerCase().includes(f));
    box.replaceChildren(...(!onlyPeople && T('Notes to myself').toLowerCase().includes(f) ? [pick('n:self', convFace(M.convs.get('n:self') || { kind: 'self' }, 's'), T('Notes to myself'))] : []), ...g.map((v) => pick(v.id, gface(v, 's'), v.name)), ...p.map((c) => pick('d:' + c.a, face(c.a, 's'), nameOf(c.a))));
    if (!box.children.length) box.append(el('p', { class: 'muted' }, 'Nobody found.'));
    said.textContent = [...on].map(label).join(', ');
    foot.replaceChildren(...(many && on.size ? [said] : []), ...(!several ? [] : many ? [el('button', { type: 'button', class: 'btn main', disabled: !on.size, onclick: () => done([...on]) }, on.size > 1 ? `Send to ${on.size}, each on its own` : 'Send')] : [linkBtn('Choose several', () => { many = true; paint(); q.focus(); })]));
  };
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); box.querySelector('button')?.click(); if (many) { q.value = ''; paint(); } } });
  const s = sheet(title, q, box, several ? foot : null); paint();
}
function compose(d = {}) {
  flushDraft(); closeSheets();
  const id = d.id || `dr${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  S.compose = { to: [], cc: [], bcc: [], su: '', x: sign(), files: [], th: null, re: null, ...structuredClone(d), id };
  S.compose.start = JSON.stringify([S.compose.su, S.compose.x, S.compose.to]); S.compose.shared = written(S.compose); S.conv = null; S.page = null; paneKey = ''; draw();
  const p = $('#pane'), t = $('textarea', p); t.selectionStart = t.selectionEnd = 0; (S.compose.to.length ? t : $('.to input', p)).focus(); t.scrollTop = 0;
}
let dTimer = null;
const written = (c) => JSON.stringify([c.su, c.x, c.to, c.cc, c.bcc, c.files.length]);
function keepDraft(now = false) {
  const c = S.compose; if (!c || c.done) return;
  clearTimeout(dTimer);
  const go = () => {
    const { start, done, shared, ...d } = c;
    if (JSON.stringify([c.su, c.x, c.to]) === start && !c.files.length && !M.drafts.has(c.id)) return;
    if (!c.to.length && !c.su.trim() && !c.x.trim() && !c.files.length) { if (M.drafts.has(c.id)) M.dropDraft(c.id); } else M.saveDraft(structuredClone(d));
  };
  if (now) { go(); M.shareDraft(c.id); c.shared = written(c); } else dTimer = setTimeout(() => { if (M && S.compose === c) go(); }, 700);
}
/** One line of people: To, Copy or Hidden. */
function peopleLine(label, key, c, onChange) {
  const inp = el('input', { type: 'text', 'aria-label': label, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: key === 'to' ? 'Name, @name, address or link' : null }), sug = el('div', { class: 'sug', hidden: true, role: 'listbox' }), box = el('div', { class: 'to' });
  let sel = 0, opts = [], busy = false; const taken = () => [...c.to, ...c.cc, ...c.bcc];
  const addAll = (g) => { inp.value = ''; const more = M.members(g).filter((a) => !taken().includes(a)); c[key].push(...more); paint(); onChange(); inp.focus(); toast(el('span', {}, `${more.length} added from`, ' ', own(g.name))); };
  const add = (a) => { inp.value = ''; if (a === M.me) toast('That is your own mailbox.'); else if (!taken().includes(a)) c[key].push(a); paint(); onChange(); inp.focus(); };
  const direct = () => /^@\w|[0-9a-f]{64}/i.test(inp.value.trim());
  const resolve = async (sending = false) => {
    const t = inp.value.trim(); if (!t || busy) return;
    if (opts.length && !direct()) { const o = opts[Math.min(sel, opts.length - 1)]; if (!o.g) add(o.a); else if (!sending) addAll(o.g); else { toast('That is a group. Tap its name to add everyone in it.'); inp.focus(); suggest(); } return; }
    busy = true; inp.disabled = true;
    try {
      const f = await M.find(t), p = await M.lookup(f.a); if (!(await sureOf(f, f.nm || p.nm))) { inp.disabled = false; return; }
      if (!M.contact(f.a)) { M.contacts.set(f.a, { a: f.a, state: 'none', name: '', their: '', since: Date.now(), relay: f.relay, prof: { ver: p.ver, devs: p.devs, price: p.price, nm: p.nm || '' } }); }
      inp.disabled = false; add(f.a);
    } catch (e) { inp.disabled = false; oops(e); } finally { busy = false; }
  };
  const suggest = () => {
    const t = inp.value.trim().toLowerCase().replace(/^@/, '');
    opts = t ? [...M.contacts.values()].filter((x) => ['friend', 'out'].includes(x.state) && !taken().includes(x.a) && (nameOf(x.a).toLowerCase().includes(t) || x.prof?.nm?.includes(t))).slice(0, 6) : [];
    // A group's name stands for everyone in it.
    if (t) for (const g of M.groups()) if (!g.left && !g.invited && g.name.toLowerCase().includes(t) && M.members(g).some((a) => !taken().includes(a)) && opts.length < 8) opts.push({ a: 'g', g });
    sel = Math.min(sel, Math.max(0, opts.length - 1)); sug.hidden = !opts.length;
    sug.replaceChildren(...opts.map((x, i) => el('button', { type: 'button', role: 'option', tabindex: '-1', 'aria-selected': String(i === sel), class: i === sel ? 'on' : '', onpointerdown: (e) => { e.preventDefault(); if (x.g) addAll(x.g); else add(x.a); } }, x.g ? gface(x.g, 's') : face(x.a, 's'), x.g ? el('span', {}, own(x.g.name), el('small', {}, `Everyone in this group (${M.members(x.g).length})`)) : el('span', {}, own(nameOf(x.a)), x.prof?.nm ? own('@' + x.prof.nm, 'small') : null))));
  };
  inp.addEventListener('input', () => { sel = 0; suggest(); });
  inp.addEventListener('blur', () => { sug.hidden = true; if (direct()) resolve(); });
  inp.addEventListener('keydown', (e) => {
    const has = inp.value.trim();
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) return;
    if (e.key === 'Enter' || ([',', 'Tab', ';'].includes(e.key) && has)) { e.preventDefault(); resolve(); }
    else if (e.key === 'Backspace' && !inp.value && c[key].length) { c[key].pop(); paint(); onChange(); inp.focus(); }
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && opts.length) { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : opts.length - 1)) % opts.length; suggest(); }
  });
  const paint = () => {
    sug.hidden = true; opts = [];
    box.replaceChildren(el('label', {}, label), ...c[key].map((a) => el('span', { class: 'pchip' + (M.passFor(a) ? '' : ' st'), title: M.passFor(a) ? null : 'Needs a stamp: you haven\'t written to each other yet' }, face(a, 's'), own(nameOf(a)), M.passFor(a) ? null : icon('stamp'), ib('x', 'Remove', () => { c[key] = c[key].filter((x) => x !== a); paint(); onChange(); }))), inp, sug);
  };
  box.resolve = resolve; box.input = inp; box.addEventListener('click', (e) => { if (e.target === box || e.target.tagName === 'LABEL') inp.focus(); });
  paint(); return box;
}
function composeView(c) {
  const h = el('span', { class: 'small muted grow' }), hint = () => { const n = [...c.to, ...c.cc, ...c.bcc].filter((a) => !M.passFor(a)).length; h.textContent = n ? (n === 1 ? 'Needs 1 stamp: a few seconds of work.' : `Needs ${n} stamps: a few seconds of work each.`) : ''; };
  const ch = () => { keepDraft(); hint(); }, to = peopleLine('To', 'to', c, ch), cc = peopleLine('Copy', 'cc', c, ch), bcc = peopleLine('Hidden', 'bcc', c, ch), more = linkBtn('Add copies', () => { cc.hidden = bcc.hidden = false; more.hidden = true; cc.input.focus(); });
  cc.hidden = bcc.hidden = !(c.cc.length || c.bcc.length); more.hidden = !cc.hidden;
  const su = el('input', { type: 'text', maxlength: 200, 'aria-label': 'Subject', value: c.su, oninput: () => { c.su = su.value; ch(); } }), t = el('textarea', { 'aria-label': 'Letter', placeholder: 'Write your letter', maxlength: 40000, value: c.x, oninput: () => { c.x = t.value; ch(); } }), att = el('div', { style: 'padding:0 1rem' });
  const drawAtt = () => att.replaceChildren(...(c.files.length ? [attBar(c.files, () => { drawAtt(); keepDraft(); })] : [])), add = async (l) => { await addFiles(l, c.files); drawAtt(); keepDraft(); };
  const wrap = (b) => { const s = t.selectionStart, e = t.selectionEnd, x = t.value.slice(s, e) || T('text'); t.setRangeText(b + x + b, s, e, 'end'); t.selectionStart = s + b.length; t.selectionEnd = s + b.length + x.length; t.focus(); c.x = t.value; ch(); };
  const send = async (at = 0) => {
    for (const b of [to, cc, bcc]) if (b.input.value.trim()) { await b.resolve(true); if (b.input.value.trim()) return; }
    if (S.compose !== c || c.done) return;
    const all = [...c.to, ...c.cc, ...c.bcc], fresh = c.x.split('\n').filter((l) => !l.startsWith('>')).join('\n');
    if (!all.length) { toast('Who is it for?'); to.input.focus(); return; }
    if (!c.su.trim() && !c.x.trim() && !c.files.length) { toast('The letter is empty.'); return; }
    if (!(await secretOk(`${c.su}\n${fresh}`))) return;
    if (!c.files.length && /\b(attached|attachment|enclosed|adjunto|adjunta)\b|附件/i.test(fresh) && !(await ask('Send without a file?', 'Your letter mentions an attachment, but nothing is attached.', 'Send it anyway'))) return;
    let m; try { m = M.sendLetter({ to: c.to, cc: c.cc, bcc: c.bcc, su: c.su, text: c.x, files: c.files, th: c.th, re: c.re, at }); } catch (e) { oops(e); return; }
    c.done = true; clearTimeout(dTimer); M.dropDraft(c.id); S.compose = null; paneKey = '';
    if (c.nudge) M.nudge(m.conv, c.nudge);
    if (c.th) openConv(m.conv); else draw();
    const u = M.self.settings.undo; toast(at ? 'It goes when its time comes, while BRC Mail is open.' : 'Letter sent', u || at ? ['Undo', () => undoLetter(m.id)] : null, at ? 5000 : Math.max(2000, u * 1000 - 300)); setTimeout(() => changed('msgs'), u * 1000 + 100);
  };
  const bin = async () => { if ((c.x.trim() !== sign().trim() || c.su.trim()) && !(await ask('Throw this letter away?', 'The draft is deleted.', 'Throw away', { danger: true }))) return; c.done = true; clearTimeout(dTimer); for (const f of c.files) M.dropFile(f); M.dropDraft(c.id); S.compose = null; draw(); };
  const fmt = (tag, label, b) => el('button', { type: 'button', class: 'ib', title: label, 'aria-label': label, onclick: () => wrap(b) }, el(tag, { translate: 'no' }, tag.toUpperCase()));
  const v = el('div', { class: 'compose' }, el('div', { class: 'ph' }, backBtn(), el('h2', { class: 'grow', style: 'padding-left:.4rem' }, c.re ? 'Reply' : 'New letter'), more, ib('bin', 'Throw away', bin)), to, cc, bcc, el('div', { class: 'to' }, el('label', {}, 'Subject'), su), t, att,
    el('div', { class: 'cfoot' }, btn('Send', () => send(), 'brand', 'sent'), ib('clock', 'Send later', () => laterSheet((at) => send(at))), ib('clip', 'Add files', () => pickFiles(add)), ib('quick', 'Saved replies', () => quickSheet((x) => { t.setRangeText(x, t.selectionStart, t.selectionEnd, 'end'); c.x = t.value; t.focus(); ch(); })), ((b) => b)(ib('bell', 'Remind me if nobody answers', (e) => { const b = e.currentTarget; nudgeSheet(null, (d) => { c.nudge = d; b.classList.add('on'); toast('It comes back to the top if nobody has answered by then.'); keepDraft(); }); }, { class: 'ib' + (c.nudge ? ' on' : '') })), fmt('b', 'Bold', '**'), fmt('i', 'Italic', '*'), h));
  v.addEventListener('keydown', (e) => { const k = e.ctrlKey || e.metaKey; if (k && e.key === 'Enter') { e.preventDefault(); send(); } if (k && e.target === t && (e.key === 'b' || e.key === 'i')) { e.preventDefault(); wrap(e.key === 'b' ? '**' : '*'); } });
  t.addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); add(f); } });
  v.dropFiles = add; hint(); drawAtt(); if (c.away) { t.before(el('div', { class: 'strip' }, 'Files were added to this letter on another device. Add them here again, or finish it there.')); } return v;
}
function writeMenu(at) { menu(at, [['pen', 'New letter', () => compose()], ['chat', 'New chat', newChat], ['group', 'New group', newGroup], ['draft', 'Notes to myself', () => { M.saveConv(M.notes()); openConv('n:self'); }], null, ['lock', 'To someone without a mailbox', () => wordsSheet()], ['ask', 'Invite someone', () => openPage('you')]]); }

// ---------------------------------------------------------------- finding people
function finder(title, label, fn) {
  const i = el('input', { type: 'text', placeholder: '@name, address or mailbox link', 'aria-label': 'Who', autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false', autofocus: true }), msg = el('p', { class: 'small bad', role: 'alert' }), box = el('div', { class: 'pick', style: 'max-height:40vh;overflow:auto' }), go = el('button', { type: 'submit', class: 'btn main' }, label);
  const paint = () => { const t = i.value.trim().toLowerCase().replace(/^@/, ''); msg.textContent = ''; box.replaceChildren(...[...M.contacts.values()].filter((c) => ['friend', 'out'].includes(c.state) && (!t || nameOf(c.a).toLowerCase().includes(t) || c.prof?.nm?.includes(t))).sort((a, b) => nameOf(a.a).localeCompare(nameOf(b.a))).slice(0, 30).map((c) => el('button', { type: 'button', class: 'row', onclick: () => { s.close(); fn(c.a); } }, face(c.a, 's'), own(nameOf(c.a))))); };
  const f = el('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault(); const t = i.value.trim(); if (!t) return;
    if (box.children.length === 1 && !/[@#:/]|[0-9a-f]{64}/i.test(t)) { box.firstChild.click(); return; }
    go.disabled = true; msg.textContent = '';
    try { const r = await M.find(t); if (r.a === M.me) throw new MailError('x', 'That is your own mailbox.'); const p = await M.lookup(r.a); if (!(await sureOf(r, r.nm || p.nm))) { go.disabled = false; return; } s.close(); fn(r.a, r); } catch (err) { msg.textContent = explain(err); go.disabled = false; const a = /[0-9a-f]{64}/i.exec(t); if (err.code === 'nomail' && a) msg.append(' ', el('a', { href: `https://brc-post.github.io/#to=${a[0].toLowerCase()}`, target: '_blank', rel: 'noopener' }, 'Or send them a sealed letter with BRC Post.')); else if (['nomail', 'noname', 'who'].includes(err.code)) msg.append(' ', linkBtn('Write to someone without a mailbox', () => { s.close(); wordsSheet(); })); }
  } }, i, msg, box, el('div', { class: 'end' }, go));
  i.addEventListener('input', paint); const s = sheet(title, f); paint();
}
const newChat = () => finder('New chat', 'Start', startChat), addPerson = () => finder('Add someone', 'Find', startChat);
async function startChat(a, r = {}) {
  if (M.contact(a)?.state === 'blocked') { openPerson(a); return; }
  if (M.contact(a)?.state === 'none') M.contacts.delete(a);
  if (M.contact(a)?.state === 'request') M.accept(a);
  const c = M.touch(a, 'out'); if (r.relay) c.relay = r.relay;
  await M.saveContact(c); if (!c.prof) await M.lookup(a).catch(() => {});
  const v = M.dm(a); M.saveConv(v); openConv(v.id);
  if (known.lookalikeOf(a)) toast('Careful: this address imitates an official BRC Works address.', null, 9000); else if (!M.passFor(a)) toast('Your first message carries a stamp. It takes a few seconds to make.');
}
function newGroup() {
  const name = el('input', { type: 'text', maxlength: 60, autofocus: true }), set = new Set(), box = el('div', { class: 'pick', style: 'max-height:40vh;overflow:auto' }), fr = [...M.contacts.values()].filter((c) => c.state === 'friend').sort((a, b) => nameOf(a.a).localeCompare(nameOf(b.a)));
  if (!fr.length) { sheet('New group', el('p', {}, 'Groups are made from people who have accepted you. Add someone first.')); return; }
  const paint = () => box.replaceChildren(...fr.map((c) => el('button', { type: 'button', class: 'row', role: 'checkbox', 'aria-checked': String(set.has(c.a)), onclick: () => { if (!set.delete(c.a)) set.add(c.a); paint(); } }, face(c.a, 's'), own(nameOf(c.a), 'span', { class: 'grow' }), set.has(c.a) ? icon('check') : null))); paint();
  const s = sheet('New group', el('label', { class: 'field' }, el('span', {}, 'Name of the group'), name), el('div', { class: 'field' }, el('span', {}, 'Who is in it (up to 25)'), box), el('div', { class: 'end' }, btn('Make the group', () => { if (!set.size) { toast('Choose at least one person.'); return; } try { const v = M.makeGroup(name.value || T('Group'), [...set]); s.close(); openConv(v.id); } catch (e) { oops(e); } }, 'main')));
}
