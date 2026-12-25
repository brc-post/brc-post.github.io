// ---------------------------------------------------------------- choosing several conversations at once
const picking = () => S.sel instanceof Set;
function pickStart(id = null) { S.sel = new Set(id ? [id] : []); navigator.vibrate?.(10); drawList(); }
function pickEnd() { S.sel = null; drawList(); }
function pickToggle(id) { if (!S.sel.delete(id)) S.sel.add(id); drawList(); }
function pickBar(shown) {
  const sel = [...S.sel].map((id) => M.convs.get(id)).filter(Boolean), n = sel.length, off = !n, all = shown.length && shown.every((v) => S.sel.has(v.id));
  const run = (fn, said, undo) => { const l = sel.map((v) => ({ v, was: { archived: v.archived, bin: v.bin || 0, unread: v.unread, mark: v.mark || 0 } })); if (sel.some((v) => v.id === S.conv)) closePane(); for (const v of sel) fn(v); S.sel = null; draw(); if (said) toast(said, undo ? ['Undo', () => { for (const { v, was } of l) if (M.convs.has(v.id)) M.flag(v.id, { archived: was.archived || false, bin: was.bin }); }] : null); };
  const b = (ic, label, fn) => ib(ic, label, fn, { disabled: off });
  const unreadOnes = sel.some((v) => v.unread || v.mark);
  return el('div', { class: 'selbar', role: 'toolbar', 'aria-label': 'Selected conversations' }, ib('x', 'Stop selecting', pickEnd), el('b', { class: 'grow', role: 'status' }, `${n} selected`), btn(all ? 'None' : 'All', () => { S.sel = new Set(all ? [] : shown.map((v) => v.id)); drawList(); }, 'sm'),
    unreadOnes || off ? b('checks', 'Mark as read', () => run((v) => M.read(v.id))) : b('chat', 'Mark as unread', () => run((v) => M.flag(v.id, { mark: 1 }))),
    S.nav === 'archive' ? b('inbox', 'Back to inbox', () => run((v) => M.flag(v.id, { archived: false }))) : b('arch', 'Archive', () => run((v) => M.flag(v.id, { archived: true }), 'Archived', true)),
    S.nav === 'bin' ? b('inbox', 'Take out of the bin', () => run((v) => M.flag(v.id, { bin: 0 }))) : b('bin', 'Move to bin', () => run((v) => M.flag(v.id, { bin: Date.now(), unread: 0 }), 'Moved to the bin', true)), b('tag', 'Labels', () => labelMany(sel)));
}
function labelMany(list) {
  const inp = el('input', { type: 'text', maxlength: 24, placeholder: 'New label', 'aria-label': 'New label', autofocus: true });
  const put = (l) => { l = clean(l, 24); if (!l) return; for (const v of list) if (!(v.labels || []).includes(l)) M.flag(v.id, { labels: [...(v.labels || []), l] }); s.close(); S.sel = null; draw(); };
  const s = sheet('Labels', labels().length ? el('div', { class: 'pick' }, labels().map((l) => el('button', { type: 'button', onclick: () => put(l) }, own(l, 'b')))) : null, el('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); put(inp.value); } }, inp, btn('Add', () => put(inp.value), 'sm main')));
}
function labelEdit(was) {
  const i = el('input', { type: 'text', maxlength: 24, value: was, 'aria-label': 'Label', autofocus: true }), all = () => convs().filter((v) => (v.labels || []).includes(was));
  const put = (now) => { for (const v of all()) M.flag(v.id, { labels: [...new Set(v.labels.map((l) => (l === was ? now : l)).filter(Boolean))] }); s.close(); if (now) goNav('label', now); else goNav('inbox'); };
  const s = sheet('Label', el('form', { class: 'stack', onsubmit: (e) => { e.preventDefault(); const n = clean(i.value, 24); if (n) put(n); } }, i, el('div', { class: 'end' }, btn('Remove the label', () => put(''), 'warn'), el('button', { type: 'submit', class: 'btn main' }, 'Save'))), el('p', { class: 'small muted' }, 'Conversations stay where they are.'));
}
/** On a phone: hold a conversation to select it; swipe left to archive, right for read or unread. */
function touchRow(n, v) {
  let x0 = null, y0 = 0, d = 0, side = 0, t = null; const back = ['archive', 'bin'].includes(S.nav), W = 84;
  const names = { l: back ? 'Back to inbox' : 'Archive', r: v.unread || v.mark ? 'Mark as read' : 'Mark as unread' }, hint = (k) => el('span', { class: 'sw-' + k }, icon(k === 'l' ? (back ? 'inbox' : 'arch') : v.unread || v.mark ? 'checks' : 'chat'), el('span', {}, names[k]));
  const over = () => { clearTimeout(t); x0 = null; side = 0; S.swiping = false; n.style.transform = ''; n.querySelectorAll('.sw-l,.sw-r').forEach((x) => x.remove()); };
  n.addEventListener('touchstart', (e) => { const p = e.touches[0]; if (picking() || e.touches.length > 1 || p.clientX < 24) return; x0 = p.clientX; y0 = p.clientY; d = 0; side = 0; t = setTimeout(() => { if (x0 == null || side) return; S.heldAt = Date.now(); over(); pickStart(v.id); }, 480); }, { passive: true });
  n.addEventListener('touchmove', (e) => {
    if (x0 == null) return; const p = e.touches[0], dx = p.clientX - x0, dy = Math.abs(p.clientY - y0);
    if (!side) { if (dy > 10) { over(); return; } if (Math.abs(dx) < 14) return; clearTimeout(t); if (v.req || v.invited) { over(); return; } side = 1; S.swiping = true; n.append(hint('l'), hint('r')); }
    d = dx; n.style.transform = `translateX(${Math.max(-W * 1.5, Math.min(W * 1.5, d))}px)`; n.classList.toggle('far', Math.abs(d) > W);
  }, { passive: true });
  n.addEventListener('touchend', () => { const go = side && Math.abs(d) > W ? Math.sign(d) : 0, moved = !!side; over(); if (moved) S.heldAt = Date.now(); if (go < 0) { if (S.nav === 'bin') toBin(v); else archive(v); } else if (go > 0) { if (v.unread || v.mark) M.read(v.id); else M.flag(v.id, { mark: 1 }); } if (moved) drawList(); });
  n.addEventListener('touchcancel', () => { over(); drawList(); });
}

// ---------------------------------------------------------------- saved replies
const quicks = () => M.self.settings.quick || [];
function quickSheet(take, now = '') {
  const box = el('div', { class: 'pick', style: 'max-height:45vh;overflow:auto' }), t = el('textarea', { rows: 3, maxlength: 2000, 'aria-label': 'New saved reply', placeholder: 'Something you write often', value: now });
  const paint = () => box.replaceChildren(...(quicks().length ? quicks().map((x, i) => el('div', { class: 'row' }, el('button', { type: 'button', class: 'grow', onclick: () => { s.close(); take(x); } }, own(x.slice(0, 160))), ib('x', 'Remove', () => { M.saveQuick(quicks().filter((_, k) => k !== i)); paint(); }))) : [el('p', { class: 'muted' }, 'Nothing saved yet. Write one below and it is here in every chat and letter.')]));
  paint();
  const s = sheet('Saved replies', box, t, el('div', { class: 'end' }, btn('Save', async () => { const x = t.value.trim(); if (!x) { t.focus(); return; } if (!(await secretOk(x))) return; if (quicks().length >= 30) { toast('That is the most it holds: 30.'); return; } M.saveQuick([...quicks().filter((y) => y !== x), x]); t.value = ''; paint(); }, 'main')));
}

// ---------------------------------------------------------------- calendar
const ANSWERS = ['Going', 'Maybe', 'Can\'t go'];
const inDays = (n, h) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d; }, stampOf = (d) => { const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
function evWhen(ev, zone = false) {
  const a = new Date(ev.s), b = new Date(ev.e), o = { weekday: 'short', month: 'short', day: 'numeric' };
  if (ev.d) return a.toLocaleDateString(loc(), { ...o, weekday: 'long' });
  const same = day(ev.s) === day(ev.e); return `${a.toLocaleString(loc(), { ...o, hour: 'numeric', minute: '2-digit' })} – ${same ? b.toLocaleTimeString(loc(), { hour: 'numeric', minute: '2-digit', ...(zone ? { timeZoneName: 'short' } : {}) }) : b.toLocaleString(loc(), { ...o, hour: 'numeric', minute: '2-digit' })}`;
}
function eventSheet(v) {
  const t = el('input', { type: 'text', maxlength: 100, autofocus: true }), a = el('input', { type: 'datetime-local', value: stampOf(inDays(1, 10)) }), n = el('select', {}, [[30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours'], [0, 'All day']].map(([x, l]) => el('option', { value: x, ...(x === 60 ? { selected: true } : {}) }, T(l)))), w = el('input', { type: 'text', maxlength: 120 });
  const s = sheet('Invite to something', el('label', { class: 'field' }, el('span', {}, 'What'), t), el('label', { class: 'field' }, el('span', {}, 'When'), a), el('label', { class: 'field' }, el('span', {}, 'How long'), n), el('label', { class: 'field' }, el('span', {}, 'Where (optional)'), w), el('div', { class: 'end' }, btn('Send', async () => {
    const title = clean(t.value, 100), at = new Date(a.value), len = Number(n.value); if (!title) { toast('What is it called?'); t.focus(); return; }
    if (!len) at.setHours(0, 0, 0, 0);
    if (!(at.getTime() + (len || 1440) * 60000 > Date.now())) { toast('Pick a time that is still to come.'); return; }
    const ev = { t: title, s: +at, e: +at + (len || 1440) * 60000, w: clean(w.value, 120), ...(len ? {} : { d: 1 }) };
    if (!(await secretOk(`${title}\n${ev.w}`))) return;
    // Sent as a question with three answers too, so people on an older version can still answer.
    S.stick = true; const m = M.sendChat(v.id, { ev, poll: { q: clean([title, evWhen(ev, true), ev.w].filter(Boolean).join(' · '), 160), o: ANSWERS } }); s.close(); if (m) M.vote(m.id, 0);
  }, 'main')));
}
function eventCard(m) {
  const ev = m.ev, v = M.convs.get(m.conv), off = !!(v?.left || v?.req), d = new Date(ev.s), names = (i) => Object.entries(m.v || {}).filter(([, x]) => x === i).map(([a]) => meOr(a)), over = ev.e < Date.now();
  return el('div', { class: 'card2 ev' }, el('div', { class: 'row', style: 'align-items:flex-start' }, el('span', { class: 'cal', 'aria-hidden': 'true', translate: 'no' }, el('small', {}, d.toLocaleDateString(loc(), { month: 'short' })), el('b', {}, String(d.getDate()))), el('div', { class: 'grow' }, own(ev.t, 'b'), el('div', { class: 'small', translate: 'no' }, evWhen(ev)), ev.w ? own(ev.w, 'div', { class: 'small muted' }) : null)),
    v?.kind === 'self' ? null : el('div', { class: 'rsvp', role: 'group', 'aria-label': 'Your answer' }, ANSWERS.map((x, i) => el('button', { type: 'button', 'aria-pressed': String(m.v?.[M.me] === i), disabled: off || over, onclick: () => { if (m.v?.[M.me] !== i) M.vote(m.id, i); } }, el('span', {}, x), names(i).length ? el('span', { class: 'n', translate: 'no' }, ` ${names(i).length}`) : null))),
    v?.kind === 'group' && names(0).length ? el('span', { class: 'small muted' }, el('span', {}, 'Going'), ': ', own(names(0).join(', '))) : null, over ? el('span', { class: 'small muted' }, 'This is over.') : null, off || over ? null : linkBtn('Add to my calendar', () => saveIcs(m)));
}
const icsText = (s) => String(s).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
function saveIcs(m) {
  const ev = m.ev, z = (t) => new Date(t).toISOString().replace(/[-:]|\.\d{3}/g, ''), day8 = (t) => stampOf(new Date(t)).slice(0, 10).replace(/-/g, ''), next = new Date(ev.s); next.setDate(next.getDate() + 1);
  const fold = (l) => { const o = []; let c = ''; for (const ch of l) { if (utf8(c + ch).length > 73) { o.push(c); c = ' '; } c += ch; } o.push(c); return o.join('\r\n'); };
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//BRC Works//BRC Mail//EN', 'BEGIN:VEVENT', `UID:${m.id}@brc-mail`, `DTSTAMP:${z(m.ts)}`, ...(ev.d ? [`DTSTART;VALUE=DATE:${day8(ev.s)}`, `DTEND;VALUE=DATE:${day8(next)}`] : [`DTSTART:${z(ev.s)}`, `DTEND:${z(ev.e)}`]), `SUMMARY:${icsText(ev.t)}`, ...(ev.w ? [`LOCATION:${icsText(ev.w)}`] : []), ...(ev.d ? [] : ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:BRC Mail', 'TRIGGER:-PT30M', 'END:VALARM']), 'END:VEVENT', 'END:VCALENDAR'];
  save(utf8(L.map(fold).join('\r\n') + '\r\n'), `${ev.t.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 40) || 'event'}.ics`, 'text/calendar');
}
const upcoming = () => [...M.msgs.values()].filter((m) => m.ev && m.ev.e > Date.now() && m.v?.[M.me] !== 2 && !M.convs.get(m.conv)?.bin && !M.convs.get(m.conv)?.req).sort((a, b) => a.ev.s - b.ev.s);
const evRow = (m) => el('button', { type: 'button', class: 'it', onclick: () => openConv(m.conv, m.id) }, el('span', { class: 'cal', 'aria-hidden': 'true', translate: 'no' }, el('small', {}, new Date(m.ev.s).toLocaleDateString(loc(), { month: 'short' })), el('b', {}, String(new Date(m.ev.s).getDate()))), el('div', { class: 'grow' }, own(m.ev.t, 'b'), el('div', { class: 'p', translate: 'no' }, evWhen(m.ev)), el('div', { class: 'p' }, own(convTitle(M.convs.get(m.conv))), m.v?.[M.me] == null ? [' · ', el('span', { class: 'bad' }, 'Not answered')] : null)));
const convTitle = (v) => (v ? (v.kind === 'self' ? T('Notes to myself') : convName(v)) : '');

// ---------------------------------------------------------------- waiting messages, pins, quiet, jumping about
const scheduled = () => [...M.msgs.values()].filter((m) => m.from === M.me && m.when > Date.now() + 40000 && waiting(m)).sort((a, b) => a.when - b.when);
const whenMenu = (at, m) => menu(at, [['up', 'Send now', () => { if (!M.reschedule(m.id)) toast('Too late: it has already gone.'); }], ['clock', 'Another time', () => laterSheet((t) => { if (!M.reschedule(m.id, t)) toast('Too late: it has already gone.'); })], m.kind === 'mail' ? ['edit', 'Stop and edit', () => undoLetter(m.id)] : ['x', 'Cancel', () => M.unsend(m.id), 'bad']]);
function pinStrip(v) {
  const m = v.pin && M.msgs.get(v.pin); if (!m || m.gone || m.conv !== v.id) return null;
  return el('div', { class: 'pinned' }, icon('pin'), el('button', { type: 'button', class: 'grow', 'aria-label': `${T('Pinned message')}: ${(m.x || '').slice(0, 80)}`, onclick: () => { showUpTo(v, m.id); drawPane(); } }, el('small', {}, 'Pinned'), el('span', { class: 'p' }, preview(m))), v.left ? null : ib('x', 'Unpin', () => M.pin(m.id, false)));
}
function muteSheet(v) {
  const set = (till) => { M.flag(v.id, { muted: 1, muteTill: till }); s.close(); toast('Muted', ['Undo', () => M.flag(v.id, { muted: 0, muteTill: 0 })]); };
  const s = sheet('Mute', el('p', {}, v.kind === 'group' ? 'No notifications from this chat, except when someone writes your name with @.' : 'No notifications from this chat.'), el('div', { class: 'pick' }, [['For 1 hour', () => set(Date.now() + 3600000)], ['For 8 hours', () => set(Date.now() + 28800000)], ['Until tomorrow morning', () => set(+inDays(1, 8))], ['Until I turn it back on', () => set(0)]].map(([t, fn]) => el('button', { type: 'button', onclick: fn }, el('b', {}, t)))));
}
function nudgeSheet(v, done = null) {
  const go = (d) => { s.close(); if (done) { done(d); return; } M.nudge(v.id, d); toast(d ? 'It comes back to the top if nobody has answered by then.' : 'No reminder.'); };
  const cur = done ? 0 : v.nudge, s = sheet('Remind me if nobody answers', el('p', {}, 'An answer from anyone in the conversation cancels it. Only you see this.'), el('div', { class: 'pick' }, [[1, 'After 1 day'], [3, 'After 3 days'], [7, 'After 1 week']].map(([d, t]) => el('button', { type: 'button', onclick: () => go(d) }, el('b', {}, t))), cur ? el('button', { type: 'button', onclick: () => go(0) }, el('b', {}, 'No reminder')) : null));
}
/** Ctrl+K: type a few letters, press Enter, and you are there. */
function jumpSheet() {
  const q = el('input', { type: 'search', placeholder: 'A person, a group, a subject', 'aria-label': 'Go to', autofocus: true, oninput: () => { at = 0; paint(); } }), box = el('div', { class: 'pick', role: 'listbox', style: 'max-height:50vh;overflow:auto' }); let at = 0;
  const all = () => { const f = q.value.trim().toLowerCase(), ok = (x) => !f || x.toLowerCase().includes(f), seen = new Set(), out = [];
    for (const v of convs().sort((a, b) => b.last - a.last)) if (!v.bin && ok(convTitle(v))) { out.push([convFace(v, 's'), convTitle(v), () => openConv(v.id)]); if (v.a) seen.add(v.a); }
    if (f) for (const c of M.contacts.values()) if (['friend', 'out'].includes(c.state) && !seen.has(c.a) && ok(nameOf(c.a))) out.push([face(c.a, 's'), nameOf(c.a), () => startChat(c.a)]);
    if (f) for (const k of [...FOLDERS, 'people']) if (ok(T(NAV[k][1]))) out.push([el('span', { class: 'av s', 'data-c': 7 }, icon(NAV[k][0])), T(NAV[k][1]), () => goNav(k)]);
    return out.slice(0, 12); };
  const paint = () => { const l = all(); at = Math.max(0, Math.min(at, l.length - 1)); box.replaceChildren(...(l.length ? l.map(([f, n, fn], i) => el('button', { type: 'button', class: 'row', role: 'option', 'aria-selected': String(i === at), 'aria-checked': i === at ? 'true' : null, onclick: () => { s.close(); fn(); } }, f, own(n))) : [el('p', { class: 'muted' }, 'Nothing found')])); box.children[at]?.scrollIntoView?.({ block: 'nearest' }); };
  q.addEventListener('keydown', (e) => { if (e.isComposing) return; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at += e.key === 'ArrowDown' ? 1 : -1; paint(); } if (e.key === 'Enter') { e.preventDefault(); box.children[at]?.click?.(); } });
  const s = sheet('Go to', q, box); paint();
}

// ---------------------------------------------------------------- names in a group
/** Typing @ in a group offers the people in it. */
function atNames(t, v, paint) {
  const box = el('div', { class: 'sug at', role: 'listbox', hidden: true }); let opts = [], sel = 0, from = 0;
  const close = () => { box.hidden = true; opts = []; };
  const put = (n) => { t.setRangeText(`@${n} `, from, t.selectionStart, 'end'); close(); t.focus(); paint(); };
  const look = () => {
    const m = /(^|\s)@([\p{L}\p{N}_. -]{0,20})$/u.exec(t.value.slice(0, t.selectionStart)); if (!m) { close(); return; }
    from = t.selectionStart - m[2].length - 1; const f = m[2].toLowerCase();
    opts = M.members(v).map((a) => [a, M.publicName(v, a)]).filter(([a, n]) => n && (n.toLowerCase().startsWith(f) || nameOf(a).toLowerCase().startsWith(f))).slice(0, 5); sel = Math.min(sel, Math.max(0, opts.length - 1));
    box.hidden = !opts.length; box.replaceChildren(...opts.map(([a, n], i) => el('button', { type: 'button', role: 'option', tabindex: '-1', 'aria-selected': String(i === sel), class: i === sel ? 'on' : '', onpointerdown: (e) => { e.preventDefault(); put(n); } }, face(a, 's'), own(n))));
  };
  t.addEventListener('input', () => { sel = 0; look(); }); t.addEventListener('blur', close);
  t.addEventListener('keydown', (e) => { if (!opts.length || e.isComposing) return; if (['ArrowDown', 'ArrowUp'].includes(e.key)) { sel = (sel + (e.key === 'ArrowDown' ? 1 : opts.length - 1)) % opts.length; look(); } else if (e.key === 'Enter' || e.key === 'Tab') put(opts[sel][1]); else if (e.key === 'Escape') close(); else return; e.preventDefault(); e.stopImmediatePropagation(); });
  return box;
}

// ---------------------------------------------------------------- on paper
/** Prints one letter, or a whole conversation, without the page around it. */
function printMail(v, only = null) {
  const l = (only ? [only] : M.list(v.id)).filter((m) => m.kind !== 'note' && !m.gone), title = convTitle(v), was = document.title;
  $('#paper')?.remove();
  const node = el('div', { id: 'paper' }, el('h1', { translate: 'no' }, title), l.map((m) => el('section', {}, el('p', { class: 'by' }, own(nameOf(m.from), 'b'), ' · ', own(full(m.ts)), m.kind === 'mail' ? el('span', {}, ' · ', el('span', {}, 'to'), ' ', own([...(m.tos || []), ...(m.cc || [])].map((a) => meOr(a, toMe())).join(', '))) : null), m.ev ? el('p', { translate: 'no' }, [m.ev.t, evWhen(m.ev), m.ev.w].filter(Boolean).join(' · ')) : m.poll ? el('p', { translate: 'no' }, `${m.poll.q} (${m.poll.o.join(' / ')})`) : null, m.brc ? el('p', { translate: 'no' }, `${m.brc.v} BRC → ${m.brc.a}`) : null, m.x ? rich(m.x, { links: false }) : null, (m.at || []).map((f) => { const u = urls.get(`${m.from}|${f.l}`); return typeof u === 'string' && f.type.startsWith('image/') ? el('img', { src: u, alt: f.name }) : el('p', { class: 'by' }, own(`${f.name}, ${size(f.size)}`)); }))));
  document.body.append(node); document.title = title.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 80);
  const done = () => { node.remove(); document.title = was; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done); setTimeout(() => { window.print(); setTimeout(() => { if (matchMedia('(hover: hover)').matches) done(); }, 60000); }, 50);
}
