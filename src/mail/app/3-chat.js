
// ---------------------------------------------------------------- one conversation
let compNode = null, compFor = null, paneKey = '';
const urls = new Map();
const clearUrls = () => { for (const u of urls.values()) if (typeof u === 'string') URL.revokeObjectURL(u); urls.clear(); };
/** How many messages to show so that message `id` is among them. */
function showUpTo(v, id) { const l = M.list(v.id), i = l.findIndex((m) => m.id === id); if (i >= 0) S.shown = Math.max(S.shown, l.length - i + 20); S.jump = id; }
function openConv(id, at = null) {
  const v = M.convs.get(id); if (!v) return;
  flushDraft(); S.recHold?.();
  const fresh = v.unread && !v.req ? M.list(id).find((m) => m.from !== M.me && !m.rd && m.kind !== 'note') : null;
  Object.assign(S, { conv: id, page: null, compose: null, reply: null, edit: null, files: [], find: null, shown: 60, jump: null, stick: true, fresh: fresh?.id || null, msel: null });
  if (at) showUpTo(v, at);
  if (!v.req) M.read(id);
  draw();
  if (wide()) compNode?.querySelector('textarea')?.focus();
}
function closePane() { flushDraft(); S.recHold?.(); Object.assign(S, { conv: null, page: null, compose: null }); draw(); }
const backBtn = () => ib('back', 'Back', closePane, { class: 'ib back' });
/** Chats go up: the newest message on top, right under the box to write in. Settings can turn it round. */
const goesUp = (v) => prefs.up !== false && v.kind !== 'letter';
function drawPane() {
  const P = $('#pane');
  if (S.compose) { if (paneKey !== 'c' + S.compose.id) { paneKey = 'c' + S.compose.id; P.replaceChildren(composeView(S.compose)); } return; }
  if (S.page) {
    const k = `p${S.page}${S.who || ''}`, a = document.activeElement;
    if (paneKey === k && P.contains(a) && (['TEXTAREA', 'SELECT'].includes(a.tagName) || (a.tagName === 'INPUT' && a.type !== 'checkbox'))) return; // don't pull a field away while it is in use
    const top = paneKey === k ? $('.scroll', P)?.scrollTop : 0;
    paneKey = k; P.replaceChildren(...pageView()); $('.scroll', P).scrollTop = top || 0; return;
  }
  const v = S.conv && M.convs.get(S.conv);
  if (!v) { S.conv = null; paneKey = ''; P.replaceChildren(empty('lock', 'Pick something to read', 'Or press C to write.')); return; }
  const first = paneKey !== v.id, old = $('.scroll', P), up = goesUp(v), nearEnd = first || S.stick || !old || (up ? old.scrollTop : old.scrollHeight - old.scrollTop - old.clientHeight) < 120, oldH = old?.scrollHeight, oldT = old?.scrollTop;
  if (first) {
    const up = goesUp(v), far = (b) => (up ? b.scrollTop : b.scrollHeight - b.scrollTop - b.clientHeight), down = ib(up ? 'up' : 'down', 'Newest message', () => { const b = $('.scroll', P); b.scrollTo({ top: up ? 0 : b.scrollHeight, behavior: 'smooth' }); }, { class: 'ib jump', hidden: true });
    paneKey = v.id; P.classList.toggle('up', up);
    const head = el('div', { class: 'ph' }), strips = el('div', { class: 'ps' }), jump = el('div', { class: 'dw' }, down), pc = el('div', { class: 'pc' }), scroll = el('div', { class: 'scroll', tabindex: '-1', onscroll: (e) => { down.hidden = v.kind === 'letter' || far(e.target) < 400; } });
    P.replaceChildren(...(up ? [head, strips, pc, jump, scroll] : [head, strips, scroll, jump, pc])); compNode = null;
  }
  drawHead(v);
  $('.ps', P).replaceChildren(...convStrips(v));
  const box = $('.scroll', P);
  box.replaceChildren(v.kind === 'letter' ? lettersView(v) : chatView(v));
  drawComp(v);
  if (S.jump) {
    const n = box.querySelector(`[data-m="${S.jump}"]`); S.jump = null;
    if (n) { n.scrollIntoView({ block: 'center' }); n.animate?.([{ background: 'var(--brand-tint)' }, { background: 'transparent' }], { duration: 1600 }); }
  } else if (S.older) { box.scrollTop = up ? oldT : box.scrollHeight - oldH + oldT; S.older = false; }
  else if (v.kind === 'letter') { if (first) box.querySelector('.let:last-of-type')?.scrollIntoView({ block: 'nearest' }); else box.scrollTop = oldT; }
  else if (up) box.scrollTop = nearEnd ? 0 : oldT + box.scrollHeight - oldH; // new ones come in above: what is being read stays put
  else box.scrollTop = nearEnd ? box.scrollHeight : oldT;
  const newest = v.kind === 'letter' ? null : M.list(v.id).at(-1)?.id; if (up && !first && newest !== S.newest && nearEnd) box.querySelector('.bm')?.classList.add('new'); S.newest = newest;
  S.stick = false;
  if (!v.req && v.unread && !document.hidden) M.read(v.id);
}
function subText(v) {
  const t = M.typing.get(v.id);
  if (t) return v.kind === 'group' ? [own(nameOf(t.a)), ' ', el('span', {}, 'is typing…')] : ['typing…'];
  if (v.kind === 'group') return [v.left ? 'You\'re not in this group any more' : own(v.members.filter((m) => m.in || m.a === M.me).map((m) => meOr(m.a)).join(', '))];
  if (v.kind === 'letter') return [own(v.people.map(nameOf).join(', '))];
  if (v.kind === 'self') return ['Only on your own devices'];
  const c = M.contact(v.a);
  return [c?.state === 'request' ? 'New to you' : c?.state === 'blocked' ? 'Blocked' : c?.verified ? 'Six words checked' : c?.state === 'out' ? 'Waiting for their first answer' : 'Locked for the two of you'];
}
function paintSub() { const v = S.conv && M.convs.get(S.conv), n = $('#pane .ph small'); if (v && n) n.replaceChildren(...subText(v)); }
/** Several messages at once: copy, forward, star, or remove from this device. */
function pickedBar(v) {
  const l = M.list(v.id).filter((m) => S.msel.has(m.id)), done = () => { S.msel = null; drawPane(); }, off = !l.length, say = l.filter((m) => m.x && !m.gone);
  const text = () => say.map((m) => (say.length > 1 ? `${nameOf(m.from)}, ${full(m.ts)}:\n${m.x}` : m.x)).join('\n\n');
  const drop = async () => { if (await ask('Delete these here?', 'They are removed from your devices. The others keep their copies.', 'Delete', { danger: true })) { for (const m of l) M.removeHere(m.id); done(); } };
  const send = async () => { const list = l.filter((m) => !m.gone); done(); await forwardAll(list); };
  return [ib('x', 'Stop selecting', done), el('b', { class: 'grow', role: 'status', style: 'padding-left:.3rem' }, `${l.length} selected`), ib('copy', 'Copy text', () => { copy(text()); done(); }, { disabled: !say.length }), ib('fwd', 'Forward', send, { disabled: off || l.every((m) => m.gone) }), ib('star', 'Star', () => { for (const m of l) if (!m.star) M.star(m.id); done(); }, { disabled: off }), ib('bin', 'Delete here only', drop, { disabled: off })];
}
function drawHead(v) {
  if (S.msel) { $('#pane .ph').replaceChildren(...pickedBar(v)); return; }
  const info = () => (v.kind === 'self' ? null : v.kind === 'dm' ? openPerson(v.a) : v.kind === 'group' ? openPage('group', v.id) : openPage('thread', v.id));
  const find = () => { S.find = S.find ? null : { conv: v.id, q: '', i: 0 }; drawPane(); $('.find input')?.focus(); };
  $('#pane .ph').replaceChildren(...[backBtn(), el('button', { type: 'button', class: 'id', onclick: info }, convFace(v), el('span', { class: 'grow' }, el('h2', { translate: 'no' }, convName(v)), el('small', {}, subText(v)))), v.ttl ? el('span', { class: 'tag b' }, icon('timer'), el('span', {}, ttlName(v.ttl))) : null,
    ...(v.kind === 'letter' ? [ib('arch', v.archived ? 'Back to inbox' : 'Archive', () => archive(v)), ib('bin', v.bin ? 'Take out of the bin' : 'Move to bin', () => toBin(v))] : [ib('search', 'Search this chat', find)]), ib('more', 'More', (e) => convMenu(e.currentTarget, v))].filter(Boolean));
}
function archive(v) { const a = !v.archived; if (a && S.conv === v.id) closePane(); M.flag(v.id, { archived: a }); if (a) toast('Archived', ['Undo', () => M.flag(v.id, { archived: false })]); }
function toBin(v) {
  if (v.bin) { M.flag(v.id, { bin: 0 }); return; }
  if (S.conv === v.id) closePane();
  M.flag(v.id, { bin: Date.now(), unread: 0 }); toast('Moved to the bin', ['Undo', () => M.flag(v.id, { bin: 0 })]);
}
const snooze = (v) => laterSheet((at) => { if (S.conv === v.id) closePane(); M.flag(v.id, { snooze: at }); toast('It comes back to your inbox then.', ['Undo', () => M.flag(v.id, { snooze: 0 })]); }, 'Remind me later', 'The conversation leaves your inbox and comes back at the top at this time.', 'Remind me then');
const TTLS = [[0, 'Off'], [3600, '1 hour'], [86400, '1 day'], [604800, '1 week'], [2592000, '30 days']], ttlName = (s) => TTLS.find((t) => t[0] === (s || 0))?.[1] || `${Math.round(s / 3600)} h`;
function ttlSheet(v) {
  const s = sheet('Disappearing messages', el('p', {}, 'New messages in this chat are removed from everyone\'s device this long after they are read, and from yours this long after you send them. Someone can still take a photo of the screen.'),
    el('div', { class: 'pick', role: 'radiogroup' }, TTLS.map(([n, t]) => el('button', { type: 'button', role: 'radio', 'aria-checked': String((v.ttl || 0) === n), onclick: () => { if ((v.ttl || 0) !== n) M.setTtl(v.id, n); s.close(); } }, el('b', {}, t)))));
}
function labelSheet(v) {
  const inp = el('input', { type: 'text', maxlength: 24, placeholder: 'New label', 'aria-label': 'New label' }), set = new Set(v.labels || []), box = el('div', { class: 'pick' });
  const paint = () => box.replaceChildren(...[...new Set([...labels(), ...set])].map((l) => el('button', { type: 'button', role: 'checkbox', 'aria-checked': String(set.has(l)), onclick: () => { if (!set.delete(l)) set.add(l); paint(); } }, own(l, 'b'))));
  const add = () => { const l = clean(inp.value, 24); if (l) { set.add(l); inp.value = ''; paint(); } };
  paint();
  const s = sheet('Labels', box, el('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); add(); } }, inp, btn('Add', add, 'sm')), el('div', { class: 'end' }, btn('Done', () => { add(); M.flag(v.id, { labels: [...set] }); s.close(); }, 'main')));
}
const leaveAsk = async (v) => { if (await ask('Leave this group?', 'You stop getting its messages. What is already here stays.', 'Leave', { danger: true })) M.leaveGroup(v.id); };
function convMenu(at, v) {
  const gone = async () => { if (await ask('Delete this for good?', 'It is removed from this device. The others keep their copies.', 'Delete', { danger: true })) { if (S.conv === v.id) closePane(); M.removeConv(v.id); } };
  menu(at, [
    v.kind === 'dm' && ['people', 'About this person', () => openPerson(v.a)], v.kind === 'group' && ['group', 'About this group', () => openPage('group', v.id)],
    ['pin', v.pinned ? 'Unpin' : 'Pin to the top', () => M.flag(v.id, { pinned: v.pinned ? 0 : 1 })], v.kind !== 'self' && ['mute', v.muted ? 'Unmute' : 'Mute', () => (v.muted ? M.flag(v.id, { muted: 0, muteTill: 0 }) : muteSheet(v))],
    !v.unread && !v.mark && ['chat', 'Mark as unread', () => { if (S.conv === v.id) closePane(); M.flag(v.id, { mark: 1 }); }], !v.req && ['clock', v.snooze ? 'Back to inbox now' : 'Remind me later', () => (v.snooze ? M.flag(v.id, { snooze: 0 }) : snooze(v))], ['tag', 'Labels', () => labelSheet(v)], v.kind !== 'self' && !v.req && !v.left && lastOf(v)?.from === M.me && ['bell', v.nudge ? 'Change the reminder' : 'Remind me if nobody answers', () => nudgeSheet(v)],
    v.kind !== 'letter' && !v.left && !v.req && ['timer', 'Disappearing messages', () => ttlSheet(v)], ['file', 'Save as a text file', () => exportText(v)], ['print', 'Print', () => printMail(v)], null,
    ['arch', v.archived ? 'Back to inbox' : 'Archive', () => archive(v)], ['bin', v.bin ? 'Take out of the bin' : 'Move to bin', () => toBin(v)], v.bin && ['bin', 'Delete for good', gone, 'bad'],
    v.kind === 'group' && !v.left && ['out', 'Leave the group', () => leaveAsk(v), 'bad'], v.kind === 'dm' && M.contact(v.a)?.state !== 'blocked' && ['shield', 'Block', () => blockAsk(v.a), 'bad'],
  ]);
}
async function blockAsk(a) {
  if (!(await ask('Block this person?', 'Their messages stop arriving. They aren\'t told, though they may notice. Everyone else can keep writing to you as before.', 'Block', { danger: true }))) return;
  const v = M.convs.get(S.conv); if (v && (v.a === a || v.req === a)) closePane();
  try { await M.block(a); toast('Blocked', ['Undo', () => M.unblock(a)]); } catch (e) { oops(e); }
}
function exportText(v) {
  const t = M.list(v.id).filter((m) => m.kind !== 'note' && !m.gone).map((m) => `[${full(m.ts)}] ${nameOf(m.from)}${m.su ? `: ${m.su}` : ''}\n${m.x || ''}${(m.at || []).map((f) => `\n(${f.name}, ${size(f.size)})`).join('')}\n`).join('\n');
  save(utf8(t), `${convName(v).replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 40) || 'chat'}.txt`, 'text/plain');
}
function convStrips(v) {
  const out = [], a = v.req, IMIT = 'Careful: this address imitates an official BRC Works address.';
  if (a && M.contact(a)?.state !== 'friend') {
    const paid = M.list(v.id).some((m) => m.paid), look = known.lookalikeOf(a);
    out.push(el('div', { class: 'strip ' + (look ? 'r' : 'b') }, look ? el('b', {}, IMIT) : null, el('span', {}, own(nameOf(a), 'b'), ' isn\'t in your people yet. The name is what they call themselves.'),
      sameName(a) ? el('b', {}, 'You already know someone with this name. This is a different mailbox.') : null, paid ? el('span', { class: 'small' }, 'They paid a stamp to reach you.') : null,
      el('div', { class: 'row wrap' }, btn('Accept', () => { S.stick = true; M.accept(a); M.read(v.id); }, 'sm'), btn('Delete', async () => { closePane(); await M.forget(a); M.removeConv(v.id); }, 'sm'), btn('Block', () => blockAsk(a), 'sm warn')), el('span', { class: 'small' }, 'They can\'t tell whether you have read this.')));
  }
  if (v.invited) out.push(el('div', { class: 'strip b' }, el('span', {}, own(nameOf(v.admin), 'b'), ' invites you to this group. Everyone in it can write to you there for free.'), el('div', { class: 'row' }, btn('Join', () => { S.stick = true; M.joinGroup(v.id); }, 'sm'), btn('No thanks', () => { closePane(); M.leaveGroup(v.id); M.removeConv(v.id); }, 'sm'))));
  if (v.kind === 'dm' && !a && known.lookalikeOf(v.a)) out.push(el('div', { class: 'strip r' }, IMIT));
  if (v.kind === 'dm' && !a && sameName(v.a)) out.push(el('div', { class: 'strip' }, 'Someone else you know has the same name. Look at their six words if you aren\'t sure who this is.'));
  if (v.noadmin && !v.left) out.push(el('div', { class: 'strip' }, 'The person who looked after this group has left, so nobody can add or remove people now.'));
  if (Date.now() - v.offer < 7 * 86400000 && !v.left && !v.invited) out.push(el('div', { class: 'strip b' }, el('span', {}, own(nameOf(v.admin), 'b'), ' asks you to look after this group: who is in it, and its name.'), el('div', { class: 'row' }, btn('I\'ll do it', () => M.answerOwner(v.id, true), 'sm'), btn('No thanks', () => M.answerOwner(v.id, false), 'sm'))));
  if (v.pend && !v.left && Object.values(v.pend).some((x) => Date.now() - x.at > 3600000)) out.push(el('div', { class: 'strip' }, 'Someone else is sending changes to this group, and the person who looks after it hasn\'t confirmed that. Ask them.'));
  if (v.pin) out.push(pinStrip(v));
  if (S.find?.conv === v.id) out.push(findBar(v));
  return out.filter(Boolean);
}
function findBar(v) {
  const hits = () => (S.find.q.trim() ? M.list(v.id).filter((m) => m.x?.toLowerCase().includes(S.find.q.trim().toLowerCase())) : []), r = hits();
  const go = (i) => { const l = hits(); if (!l.length) return; S.find.i = (i + l.length) % l.length; showUpTo(v, l[l.length - 1 - S.find.i].id); };
  const inp = $('.find input') || el('input', { type: 'search', placeholder: 'Search this chat', 'aria-label': 'Search this chat', value: S.find.q, oninput: () => { S.find.q = inp.value; go(0); drawPane(); inp.focus(); }, onkeydown: (e) => { if (e.key === 'Enter') { go(S.find.i + 1); drawPane(); inp.focus(); } } });
  return el('div', { class: 'row find', style: 'padding:.6rem 1rem 0' }, inp, el('span', { class: 'small muted', style: 'white-space:nowrap' }, S.find.q ? `${r.length ? S.find.i + 1 : 0} / ${r.length}` : ''), ib('up', 'Older match', () => { go(S.find.i + 1); drawPane(); }), ib('x', 'Close search', () => { S.find = null; drawPane(); }));
}
const ES_I = { 'set messages to disappear after': 'Hiciste que los mensajes desaparezcan después de', 'turned disappearing messages off': 'Desactivaste los mensajes que desaparecen', 'made the group': 'Creaste el grupo', 'would rather not look after the group': 'Preferiste no encargarte del grupo', 'handed the group to': 'Entregaste el grupo a', 'pinned a message': 'Fijaste un mensaje', joined: 'Te uniste', left: 'Saliste', 'named the group': 'Llamaste al grupo', invited: 'Invitaste a', removed: 'Quitaste a' };
function noteText(m) {
  // Spanish says who did it in the verb: "creaste el grupo", not "you" and then a verb.
  const mine = i18n.lang === 'es' && m.from === M.me, n = (a) => own(meOr(a)), who = mine ? '' : n(m.from), t = (s) => (mine && ES_I[s] ? own(ES_I[s]) : el('span', {}, s));
  return { ttl: () => (m.s ? [who, ' ', t('set messages to disappear after'), ' ', t(ttlName(m.s))] : [who, ' ', t('turned disappearing messages off')]), made: () => [who, ' ', t('made the group')], renamed: () => [own(m.was), ' ', t('now goes by'), ' ', own(m.x)], late: () => [who, ' ', t('said yes after more than a week. Ask again if you still want to.')], notyet: () => [who, ' ', t('said yes, but the group changed in the meantime. Ask again.')], nothanks: () => [who, ' ', t('would rather not look after the group')], owner: () => [who, ' ', t('handed the group to'), ' ', own(meOr(m.who, 'you'))], pinned: () => [who, ' ', t('pinned a message')], joined: () => [who, ' ', t('joined')], left: () => [who, ' ', t('left')], named: () => [who, ' ', t('named the group'), ' ', own(m.x)], added: () => [who, ' ', t('invited'), ' ', own(meOr(m.who, 'you'))], removed: () => [who, ' ', t('removed'), ' ', own(meOr(m.who, 'you'))], youout: () => [t('You were removed from the group')] }[m.what]?.() || '';
}
function chatView(v) {
  const all = M.list(v.id), l = all.slice(-S.shown), box = el('div', { class: 'chat' }), near = (a, b) => a && b && a.kind !== 'note' && b.kind !== 'note' && a.from === b.from && Math.abs(b.ts - a.ts) < 300000 && day(a.ts) === day(b.ts);
  const up = goesUp(v), rest = [];
  if (all.length > l.length) rest.push(el('div', { class: 'day' }, linkBtn('Show earlier messages', () => { S.shown += 100; S.older = true; drawPane(); })));
  else if (v.kind === 'self') rest.push(el('div', { class: 'note' }, 'Links, lists, photos, anything to keep. Forward messages here too.'));
  else if (v.kind === 'dm' && !v.req) rest.push(el('div', { class: 'note' }, 'Only you and ', own(nameOf(v.a)), ' can read this chat.'));
  if (up) l.reverse(); else box.append(...rest);
  l.forEach((m, i) => {
    if (!i || day(l[i - 1].ts) !== day(m.ts)) box.append(el('div', { class: 'day' }, dayName(m.ts)));
    const line = m.id === S.fresh ? el('div', { class: 'newline', role: 'separator' }, el('span', {}, 'New')) : null; if (line && !up) box.append(line);
    box.append(m.kind === 'note' ? el('div', { class: 'note' }, noteText(m)) : bubble(m, v, { first: !near(l[i - 1], m), last: up ? !near(l[i - 1], m) : !near(m, l[i + 1]) }));
    if (line && up && i < l.length - 1) box.append(line);
  });
  if (up) box.append(...rest);
  return box;
}
const EMO = ['👍', '❤️', '😂', '😮', '😢', '🙏'], ALLEMO = '😀 😄 😅 😂 🙂 😉 😊 😍 😘 😎 🤔 😐 🙄 😴 😮 😢 😭 😡 🤯 🥳 🤗 🤝 👍 👎 👏 🙏 💪 👋 👌 ✌️ 🤞 👀 ❤️ 🧡 💛 💚 💙 💜 💔 🔥 ✨ 🎉 🎂 🎁 ☕ 🍵 🍕 🥑 🌿 🌱 🌸 🌻 ☀️ 🌧️ 🌈 🌋 🐈 🐕 🐒 🦜 ⏰ 📦 📬 ✉️ 📎 📷 🔒 🔑 ⛏️ 🪙 ✅ ❌ ❓ ❗'.split(' ');
const emoGrid = (list, pick) => el('div', { class: 'emo', translate: 'no' }, list.map((e) => el('button', { type: 'button', 'aria-label': e, onclick: () => { closeMenu(); usedEmo(e); pick(e); } }, e)));
/** The ones used last come first. Kept on this device only. */
const usedEmo = (e) => { prefs.emo = [e, ...(Array.isArray(prefs.emo) ? prefs.emo : []).filter((x) => x !== e)].slice(0, 16); savePrefs(); };
const allEmo = () => { const r = (Array.isArray(prefs.emo) ? prefs.emo : []).filter((e) => ALLEMO.includes(e) || EMO.includes(e)); return [...new Set([...r, ...ALLEMO])]; };
function msgMenu(at, m, v) {
  const mine = m.from === M.me, can = !v.req && !m.gone && !v.left;
  const back = async () => { if (await ask('Take this message back?', 'It disappears for everyone. Someone may already have read or copied it.', 'Take it back', { danger: true })) M.removeForAll(m.id); };
  menu(at, [
    can && emoGrid(EMO, (e) => M.react(m.id, e)), can && v.kind !== 'letter' && ['reply', 'Reply', () => startReply(m)], !m.gone && m.x && ['copy', 'Copy text', () => copy(m.x)], !m.gone && !v.req && ['fwd', 'Forward', () => forward(m)], !m.gone && m.at?.length === 1 && canShare(m.at[0]) && ['sent', 'Share outside BRC Mail', () => shareFile(m.at[0], () => M.file(m, m.at[0]))],
    !v.req && ['select', 'Select messages', () => { S.msel = new Set([m.id]); drawPane(); }], ['star', m.star ? 'Remove the star' : 'Star', () => M.star(m.id)], can && v.kind !== 'letter' && ['pin', v.pin === m.id ? 'Unpin' : 'Pin in this chat', () => M.pin(m.id, v.pin !== m.id)], v.kind === 'letter' && !m.gone && ['print', 'Print this letter', () => printMail(v, m)], mine && can && m.x && !m.li && Date.now() - m.ts < EDIT_WINDOW && v.kind !== 'letter' && ['edit', 'Edit', () => startEdit(m)], mine && v.kind !== 'self' && ['info', 'Who has seen it', () => seenSheet(m)], null,
    mine && !m.gone && !v.left && v.kind !== 'self' && ['bin', 'Take back for everyone', back, 'bad'], ['bin', v.kind === 'self' ? 'Delete' : 'Delete here only', () => M.removeHere(m.id), 'bad'],
  ]);
}
const failText = (s) => ({ 'f:closed': 'Only takes mail from people they know', 'f:nomail': 'Has no mailbox here', 'f:files': 'Files not accepted yet', 'f:big': 'File too big', 'f:old': 'Their mailbox looks out of date on the relay' }[s] || 'Not sent');
function seenSheet(m) {
  const n = { q: 'Waiting to go', st: 'Making a stamp', s: 'Sent', d: 'Delivered', r: 'Read' };
  sheet('Who has seen it', el('div', { class: 'stack' }, Object.entries(m.to || {}).map(([a, s]) => el('div', { class: 'row' }, face(a, 's'), own(nameOf(a), 'span', { class: 'grow' }), (m.bcc || []).includes(a) ? el('span', { class: 'tag' }, 'Hidden copy') : null, el('span', { class: 'small ' + (String(s).startsWith('f') ? 'bad' : 'muted') }, n[s] || failText(s))))), el('p', { class: 'small muted' }, full(m.ts)));
}
function files(m, big = false) {
  return (m.at || []).map((f) => {
    const key = `${m.from}|${f.l}`, img = /^image\/(png|jpeg|gif|webp|avif)$/.test(f.type), snd = /^audio\/(webm|mp4|ogg|mpeg|wav|aac)$/.test(f.type), u = urls.get(key);
    const dl = async () => { try { save(await M.file(m, f), f.name); } catch (e) { oops(e); } };
    if ((img || snd) && u !== 0) {
      if (typeof u === 'string') return img ? el('img', { src: u, alt: f.name, tabindex: '0', role: 'button', style: f.w ? `aspect-ratio:${f.w}/${f.h};width:${Math.min(big ? 560 : 340, f.w)}px` : '', onclick: () => viewer(u, f, dl, () => M.file(m, f)), onkeydown: (e) => { if (e.key === 'Enter') viewer(u, f, dl, () => M.file(m, f)); } }) : voice(key, u, f);
      if (u === undefined) { urls.set(key, 1); M.file(m, f).then((b) => urls.set(key, URL.createObjectURL(new Blob([b], { type: f.type })))).catch(() => urls.set(key, 0)).then(() => changed('msgs')); }
      return img ? el('div', { style: `width:${Math.min(340, f.w || 240)}px;max-width:100%;aspect-ratio:${f.w || 4}/${f.h || 3};border-radius:14px;background:var(--hairline)` }) : el('span', { class: 'small' }, 'Loading…');
    }
    return el('button', { type: 'button', class: 'fc', onclick: dl }, icon('file'), el('span', {}, own(f.name, 'b'), el('small', {}, size(f.size))), icon('down'));
  });
}
/** Hands a file to another app on this device, through the device's own share sheet. */
const canShare = (f) => { try { return !!navigator.canShare?.({ files: [new File([''], f.name, { type: f.type || 'application/octet-stream' })] }); } catch { return false; } };
async function shareFile(f, get) { try { await navigator.share({ files: [new File([await get()], f.name, { type: f.type || 'application/octet-stream' })] }); } catch (e) { if (e?.name !== 'AbortError') toast('That couldn\'t be shared. Save it instead.'); } }
function viewer(u, f, dl, get) {
  const pics = [...document.querySelectorAll('#pane img[role=button]')], at = pics.findIndex((x) => x.src === u), step = (d) => { const n = pics[at + d]; if (!n?.isConnected) return; b.remove(); n.click(); };
  const from = document.activeElement, close = () => { b.remove(); from?.focus?.({ preventScroll: true }); };
  const b = el('div', { class: 'viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Photo', tabindex: '-1', onclick: (e) => { if (e.target === b || e.target.tagName === 'IMG') close(); }, onkeydown: (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1); } }, el('img', { src: u, alt: f.name }), pics[at - 1] ? ib('back', 'Photo before', () => step(-1), { class: 'ib pv' }) : null, pics[at + 1] ? ib('fwd2', 'Next photo', () => step(1), { class: 'ib nx' }) : null, el('div', { class: 'row' }, canShare(f) ? ib('sent', 'Share outside BRC Mail', () => shareFile(f, get)) : null, ib('down', 'Save', dl), ib('x', 'Close', close)));
  document.body.append(b); b.focus();
}
function cards(m) {
  const out = [];
  if (m.brc) out.push(el('div', { class: 'card2' }, el('span', { class: 'small muted' }, m.from === M.me ? 'You asked for' : 'Asks you for'), el('span', { class: 'amt', translate: 'no' }, `${m.brc.v} BRC`), m.brc.n ? own(m.brc.n) : null, el('span', { class: 'mono' }, m.brc.a), known.lookalikeOf(m.brc.a) ? el('span', { class: 'bad small' }, 'Careful: this address imitates an official BRC Works address.') : null,
    m.from === M.me ? null : el('span', { class: 'small muted' }, 'BRC Mail never sends coins. Pay from your own wallet, and only if you expected this.'), el('div', { class: 'row wrap' }, btn('Copy address', () => copy(m.brc.a), 'sm'), btn('Copy amount', () => copy(m.brc.v), 'sm'), m.from === M.me && !m.got ? goto('Has it arrived?', wantUrl(m.brc, m.ts)) : null, m.from !== M.me && !m.got && !M.convs.get(m.conv)?.req ? btn('I\'ve paid', () => paidSheet(m), 'sm main') : null), m.got ? el('span', { class: 'tag g' }, icon('check'), m.from === M.me ? 'You marked this as paid' : 'They say it arrived') : m.from === M.me && !M.convs.get(m.conv)?.req ? linkBtn('Mark as paid', () => M.gotPaid(m.id)) : null));
  if (m.li) out.push(listCard(m));
  if (m.ev) out.push(eventCard(m));
  else if (m.poll) {
    const c = m.poll.o.map((_, i) => Object.values(m.v || {}).filter((x) => x === i).length), n = c.reduce((a, b) => a + b, 0), closed = M.convs.get(m.conv)?.left || M.convs.get(m.conv)?.req;
    out.push(el('div', { class: 'card2', translate: 'no' }, el('b', {}, m.poll.q), m.poll.o.map((o, i) => el('button', { type: 'button', class: 'opt' + (m.v?.[M.me] === i ? ' on' : ''), disabled: !!closed, 'aria-pressed': String(m.v?.[M.me] === i), title: Object.entries(m.v || {}).filter(([, x]) => x === i).map(([a]) => meOr(a)).join(', '), onclick: () => M.vote(m.id, i) }, el('i', { style: `width:${n ? (c[i] / n) * 100 : 0}%` }), el('span', {}, o), el('span', {}, String(c[i]))))));
  }
  if (m.who) out.push(el('div', { class: 'card2' }, el('div', { class: 'row' }, face(m.who.a), el('div', { class: 'grow' }, own(m.who.n || nameOf(m.who.a), 'b'), el('div', { class: 'mono muted' }, `${m.who.a.slice(0, 10)}…${m.who.a.slice(-6)}`))), known.lookalikeOf(m.who.a) ? el('span', { class: 'bad small' }, 'Careful: this address imitates an official BRC Works address.') : null, m.from === M.me || m.who.a === M.me || M.convs.get(m.conv)?.req ? null : el('div', { class: 'row' }, btn('Write to them', () => startChat(m.who.a), 'sm'))));
  if (m.nofile) out.push(el('span', { class: 'small' }, 'A file came with this. Files from people you haven\'t accepted aren\'t opened.'));
  return out;
}
const ONLY = /^(?:\p{Extended_Pictographic}\ufe0f?[\u{1f3fb}-\u{1f3ff}]?(?:\u200d\p{Extended_Pictographic}\ufe0f?)*\s*){1,3}$/u;
const waiting = (m) => m.when > Date.now() && Object.values(m.to || {}).some((s) => s === 'q');
/** Very long messages start folded, so one of them doesn't push the rest of the chat away. */
const unfolded = new Set();
function folded(m, x, node) {
  if (unfolded.has(m.id) || S.find || (x.length < 1400 && x.split('\n').length < 26)) return node;
  node.classList.add('fold'); return [node, el('button', { type: 'button', class: 'link', onclick: () => { unfolded.add(m.id); S.older = goesUp(M.convs.get(m.conv)); drawPane(); } }, 'Show all of it')];
}
function bubble(m, v, { first, last }) {
  const mine = m.from === M.me, plain = !m.at && !m.re, q = m.re && M.msgs.get(m.re), fail = mine && Object.values(m.to || {}).find((s) => String(s).startsWith('f')), can = !v.req && !m.gone && !v.left, st = Object.values(m.to || {}).includes('st');
  const L = findLinks(m.li ? '' : m.x), x = L.rest, pics = !x && !m.re && (m.at || m.brc || m.poll || m.who || m.li || L.cards.length);
  const body = m.gone ? el('div', { class: 'bub gone' }, mine ? 'You took this message back' : 'This message was taken back')
    : el('div', { class: 'bub' + (plain && ONLY.test(x) ? ' emo1' : '') + (pics ? ' pic' : '') }, m.re ? el('button', { type: 'button', class: 'q', onclick: () => { if (q) { showUpTo(v, m.re); drawPane(); } } }, q ? [own(meOr(q.from), 'b'), el('span', {}, preview(q))] : el('span', {}, 'An earlier message')) : null, files(m), cards(m), x ? folded(m, x, rich(x, { links: !v.req, find: S.find?.conv === v.id ? S.find.q.trim() : '' })) : null, linkCards(m, L.cards));
  const rx = {}; for (const [a, e] of Object.entries(m.rx || {})) (rx[e] ??= []).push(a);
  const meta = last || m.ed || m.star || fail || st || waiting(m);
  const n = el('div', { class: `bm${mine ? ' me' : ''}${first ? ' gap' : ''}${last ? ' last' : ''}`, 'data-m': m.id }, v.kind === 'group' && !mine && first ? own(nameOf(m.from), 'span', { class: 'nm' }) : null, body,
    Object.keys(rx).length ? el('div', { class: 'rx', translate: 'no' }, Object.entries(rx).map(([e, l]) => el('button', { type: 'button', class: l.includes(M.me) ? 'on' : '', disabled: !can, title: l.map((a) => meOr(a)).join(', '), onclick: () => M.react(m.id, e) }, `${e}${l.length > 1 ? ' ' + l.length : ''}`))) : null,
    !mine && SCAM.test(m.x) ? el('div', { class: 'meta' }, icon('warn', 'bad'), el('span', { class: 'bad' }, 'Never send anyone a key, password or recovery words.')) : null,
    meta ? el('div', { class: 'meta' }, m.star ? icon('star') : null, waiting(m) ? [icon('clock'), el('span', {}, full(m.when)), linkBtn('Change', (e) => whenMenu(e.currentTarget, m))] : [el('span', {}, hm(m.ts)), m.ed && !m.gone ? el('span', {}, 'edited') : null, m.mn ? el('span', { class: 'tag b' }, 'Names you') : null, m.ttl ? icon('timer') : null, fail ? [el('span', { class: 'bad' }, failText(fail)), linkBtn('Try again', () => M.retrySend(m.id))] : mine ? stampOr(m) : null]) : null,
    el('div', { class: 'act' }, can ? [ib('smile', 'React', (e) => menu(e.currentTarget, [emoGrid(allEmo(), (x) => M.react(m.id, x))])), ib('reply', 'Reply', () => startReply(m))] : null, ib('more', 'More', (e) => msgMenu(e.currentTarget, m, v))));
  if (S.msel) {
    const on = S.msel.has(m.id), flip = (e) => { e.preventDefault(); e.stopPropagation(); if (!S.msel.delete(m.id)) S.msel.add(m.id); drawPane(); };
    n.classList.add('pickm'); n.setAttribute('role', 'checkbox'); n.setAttribute('aria-checked', String(on)); n.tabIndex = 0; n.addEventListener('click', flip, true); n.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') flip(e); }); n.prepend(el('span', { class: 'av tick' + (on ? ' on' : ''), 'aria-hidden': 'true' }, on ? icon('check') : null)); return n;
  }
  hold(n.querySelector('.bub'), (p) => msgMenu(p, m, v)); if (can) swipe(n, () => startReply(m));
  return n;
}
function stampOr(m) {
  const a = Object.entries(m.to || {}).find(([, s]) => s === 'st')?.[0];
  return a ? el('span', { class: 'row', style: 'gap:.4rem' }, icon('stamp'), el('span', {}, 'Making a stamp'), el('span', { class: 'stamp', style: 'width:4rem' }, el('i', { 'data-st': a, style: `width:${(M.stamping.get(a) || 0) * 100}%` }))) : statusIcon(m);
}
function paintStamps() { for (const i of document.querySelectorAll('[data-st]')) i.style.width = `${(M.stamping.get(i.dataset.st) || 0) * 100}%`; }
/** Long press on a phone, right click on a computer. */
function hold(n, fn) {
  let t = null, x = 0, y = 0; const mouse = () => matchMedia('(hover: hover)').matches, no = () => clearTimeout(t);
  n.addEventListener('contextmenu', (e) => { if (e.target.closest('a') || (mouse() && String(getSelection()))) return; e.preventDefault(); if (mouse()) fn({ x: e.clientX, y: e.clientY }); });
  n.addEventListener('touchstart', (e) => { ({ clientX: x, clientY: y } = e.touches[0]); t = setTimeout(() => { navigator.vibrate?.(10); fn({ x, y }); }, 420); }, { passive: true });
  for (const k of ['touchend', 'touchcancel', 'touchmove']) n.addEventListener(k, no, { passive: true });
}
function swipe(n, fn) {
  let x0 = null, y0 = 0, d = 0; const end = () => { n.style.transform = ''; if (x0 != null && d > 60) fn(); x0 = null; d = 0; };
  n.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; d = 0; }, { passive: true });
  n.addEventListener('touchmove', (e) => { if (x0 == null) return; d = e.touches[0].clientX - x0; if (Math.abs(e.touches[0].clientY - y0) > 25) { d = 0; end(); return; } if (d > 12) n.style.transform = `translateX(${Math.min(60, d - 12)}px)`; }, { passive: true });
  n.addEventListener('touchend', end); n.addEventListener('touchcancel', () => { d = 0; end(); });
}

// ---------------------------------------------------------------- writing in a chat
const field = () => compNode?.querySelector('textarea');
function startReply(m) { if (S.edit && field()) field().value = ''; S.reply = m.id; S.edit = null; drawPane(); field()?.focus(); }
function startEdit(m) { S.edit = m.id; S.reply = null; drawPane(); const t = field(); if (t) { t.value = m.x; t.focus(); fit(t); compNode.paint(); } }
const fit = (t) => { if (CSS.supports('field-sizing', 'content')) return; t.style.height = 'auto'; t.style.height = `${Math.min(176, t.scrollHeight + 2)}px`; };
function flushDraft() {
  if (!M) return;
  if (field() && compFor && !S.edit) { const v = M.convs.get(compFor), t = field().value; if (v && (v.draft || '') !== t) { v.draft = t; M.saveConv(v); } }
  if (S.compose) keepDraft(true);
}
function drawComp(v) {
  const slot = $('#pane .pc'), blocked = v.kind === 'dm' && M.contact(v.a)?.state === 'blocked';
  if (v.kind === 'letter' || v.left || v.req || v.invited || blocked) { compNode = null; slot.replaceChildren(...(blocked ? [el('div', { class: 'comp' }, el('div', { class: 'row' }, el('span', { class: 'grow muted' }, 'You blocked this person.'), btn('Unblock', () => M.unblock(v.a), 'sm')))] : [])); return; }
  if (!compNode || compFor !== v.id) {
    compFor = v.id;
    const t = el('textarea', { rows: 1, placeholder: 'Message', 'aria-label': 'Message', maxlength: 20000, value: v.draft || '' }), sendB = ib('up', 'Send', () => sendNow(), { class: 'ib send' }), micB = ib('mic', 'Record a voice message', () => record(v));
    const later = () => laterSheet((at) => sendNow({ at }));
    const paint = () => { sendB.hidden = !(t.value.trim() || S.files.length || S.edit); micB.hidden = !sendB.hidden || !navigator.mediaDevices?.getUserMedia; };
    const names = v.kind === 'group' ? atNames(t, v, paint) : null; // before the keys below: Enter picks a name first
    t.addEventListener('input', () => { fit(t); paint(); M.isTyping(v.id); });
    t.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter' && !e.shiftKey && matchMedia('(hover: hover)').matches) { e.preventDefault(); sendNow(); }
      if (e.key === 'ArrowUp' && !t.value && !S.edit) { const m = [...M.list(v.id)].reverse().find((x) => x.from === M.me && x.x && !x.gone && !x.li); if (m) { e.preventDefault(); startEdit(m); } }
    });
    t.addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); addFiles(f); } });
    sendB.addEventListener('contextmenu', (e) => { e.preventDefault(); menu(sendB, [['clock', 'Send later', later]]); });
    const self = v.kind === 'self', plus = (e) => menu(e.currentTarget, [['clip', 'Photos and files', () => pickFiles()], ['quick', 'Saved replies', () => quickSheet((x) => { t.setRangeText(x, t.selectionStart, t.selectionEnd, 'end'); t.focus(); fit(t); paint(); }, t.value.trim())], ['cal', self ? 'Something in the calendar' : 'Invite to something', () => eventSheet(v)], ['list', self ? 'New list' : 'Share a list', () => listSheet(v)], !self && ['poll', 'Ask a question', () => pollSheet(v)], !self && ['coin', 'Ask for BRC', () => brcSheet(v)], !self && ['people', 'Introduce someone', () => choose('Introduce someone', (id) => { const a = id.slice(2); S.stick = true; M.sendChat(v.id, { who: { a, n: M.contact(a)?.their || M.contact(a)?.name || '' } }); }, true)], !self && ['clock', 'Send later', () => (t.value.trim() || S.files.length ? later() : toast('Write the message first.'))]]);
    const smile = (e) => menu(e.currentTarget, [emoGrid(allEmo(), (x) => { t.setRangeText(x, t.selectionStart, t.selectionEnd, 'end'); t.focus(); paint(); })]);
    compNode = el('div', { class: 'comp' }, el('div', { class: 'cx' }), el('div', { class: 'bar' }, names, ib('plus', 'Add', plus), t, ib('smile', 'Emoji', smile), micB, sendB));
    compNode.paint = paint; slot.replaceChildren(compNode); fit(t);
  }
  const m = M.msgs.get(S.edit || S.reply), cancel = () => { if (S.edit) field().value = ''; S.edit = S.reply = null; drawPane(); };
  compNode.querySelector('.cx').replaceChildren(...(m ? [el('div', { class: 'ctx' }, el('div', {}, el('b', {}, S.edit ? 'Editing' : 'Reply'), el('span', {}, preview(m))), ib('x', 'Cancel', cancel))] : []), ...(S.files.length ? [attBar(S.files, () => drawPane())] : []));
  compNode.paint();
}
const attBar = (list, redraw) => el('div', { class: 'atts' }, list.map((f, i) => el('span', { class: 'att' }, icon('file'), own(f.name), el('small', { class: 'muted' }, size(f.size)), ib('x', 'Remove', () => { M.dropFile(f); list.splice(i, 1); redraw(); }))));
async function secretOk(t) {
  if (!holdsSecret(t)) return true;
  await ask('This looks like a secret key', 'Your message seems to contain a private key or recovery words. Anyone who has them can take the coins, and nobody honest ever asks for them. It was not sent.', 'OK', { no: 'Close' });
  return false;
}
async function sendNow({ at = 0 } = {}) {
  const v = M.convs.get(S.conv), t = field(), text = t.value.trim();
  if (!v || (!text && !S.files.length) || !(await secretOk(text)) || S.conv !== v.id) return;
  if (S.edit) { M.edit(S.edit, text); S.edit = null; }
  else {
    try { M.sendChat(v.id, { text, files: S.files, re: S.reply, at }); } catch (e) { oops(e); return; }
    S.files = []; S.reply = null; S.fresh = null; if (at) toast('It goes when its time comes, while BRC Mail is open.');
  }
  t.value = ''; fit(t); v.draft = ''; S.stick = true; draw(); t.focus();
}
function pickFiles(done = addFiles) { const p = $('#pick'); p.onchange = () => { const f = [...p.files]; p.value = ''; done(f); }; p.click(); }
/** Photos are redrawn first: smaller, and without the place and camera details phones hide in them. */
async function prepare(file) {
  if (/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type)) {
    try {
      const b = await createImageBitmap(file), k = Math.min(1, 2400 / Math.max(b.width, b.height)), c = el('canvas');
      c.width = Math.round(b.width * k); c.height = Math.round(b.height * k); c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
      const type = file.type === 'image/png' && file.size < 1.5e6 ? 'image/png' : 'image/jpeg', out = await new Promise((r) => c.toBlob(r, type, 0.86));
      if (out) return { name: file.name.replace(/\.\w+$/, '') + (type === 'image/png' ? '.png' : '.jpg'), type, bytes: new Uint8Array(await out.arrayBuffer()), w: c.width, h: c.height };
    } catch { /* a kind of photo this browser can't redraw */ }
    toast('This photo couldn\'t be cleaned, so details such as the place it was taken may still be in it.', null, 7000);
  }
  return { name: file.name, type: file.type || '', bytes: new Uint8Array(await file.arrayBuffer()) };
}
async function addFiles(list, into = null) {
  const target = into || S.files, conv = S.conv;
  if (!into && !M.canAttach(M.members(M.convs.get(conv)))) { toast(ERR.files); return; }
  for (const f of list) {
    if (target.length >= MAX_FILES) { toast('Up to 10 files at a time.'); break; }
    if (f.size > 40e6) { toast(ERR.big); continue; }
    try { target.push(await M.attach(await prepare(f))); } catch (e) { oops(e); }
  }
  if (!into && S.conv === conv) { draw(); field()?.focus(); }
}
async function record(v) {
  if (!M.canAttach(M.members(v))) { toast(ERR.files); return; }
  let st; try { st = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { toast('The microphone isn\'t allowed. You can change that in your browser\'s site settings.'); return; }
  const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported(t)) || '', r = new MediaRecorder(st, type ? { mimeType: type, audioBitsPerSecond: 32000 } : {}), parts = [], t0 = Date.now(); let keep = false;
  const stop = (k) => { keep = k; if (r.state !== 'inactive') r.stop(); }, time = el('span', { class: 'grow', role: 'timer' }, '0:00');
  const tick = setInterval(() => { const s = Math.floor((Date.now() - t0) / 1000); time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; if (s >= 600) stop(true); }, 250);
  const bar = el('div', { class: 'comp' }, el('div', { class: 'row' }, el('i', { class: 'dot', style: 'background:var(--danger)' }), time, btn('Cancel', () => stop(false), 'sm'), ib('up', 'Send', () => stop(true), { class: 'ib send' })));
  compNode.hidden = true; $('#pane .pc').append(bar); S.recHold = () => stop(false);
  r.ondataavailable = (e) => parts.push(e.data);
  r.onstop = async () => {
    clearInterval(tick); S.recHold = null; for (const x of st.getTracks()) x.stop(); bar.remove(); if (compNode) compNode.hidden = false;
    if (!keep || !M) return;
    try {
      const b = new Blob(parts), f = await M.attach({ name: `voice.${/mp4/.test(r.mimeType) ? 'm4a' : /ogg/.test(r.mimeType) ? 'ogg' : 'webm'}`, type: (r.mimeType || 'audio/webm').split(';')[0], bytes: new Uint8Array(await b.arrayBuffer()), dur: Math.round((Date.now() - t0) / 1000) });
      S.stick = true; M.sendChat(v.id, { files: [f] });
    } catch (e) { oops(e); }
  };
  r.start();
}
function pollSheet(v) {
  const q = el('input', { type: 'text', maxlength: 160, autofocus: true }), os = ['Answer 1', 'Answer 2', 'Answer 3', 'Answer 4', 'Answer 5'].map((t) => el('input', { type: 'text', maxlength: 80, 'aria-label': t, placeholder: t }));
  const s = sheet('Ask a question', el('label', { class: 'field' }, el('span', {}, 'Question'), q), el('div', { class: 'field' }, el('span', {}, 'Answers to choose from'), os), el('div', { class: 'end' }, btn('Send', () => {
    const o = os.map((x) => clean(x.value, 80)).filter(Boolean); if (!q.value.trim() || o.length < 2) { toast('Write a question and at least two answers.'); return; }
    S.stick = true; M.sendChat(v.id, { poll: { q: clean(q.value, 160), o } }); s.close();
  }, 'main')));
}
function brcSheet(v) {
  const a = el('input', { type: 'text', maxlength: 80, placeholder: '64 letters and numbers', value: M.self.settings.coin || '' }), n = el('input', { type: 'text', inputmode: 'decimal', placeholder: '10', autofocus: true }), t = el('input', { type: 'text', maxlength: 80 });
  const s = sheet('Ask for BRC', el('p', {}, 'They get your coin address and the amount, and pay from their own wallet. BRC Mail never touches coins.'), el('label', { class: 'field' }, el('span', {}, 'Amount in BRC'), n), el('label', { class: 'field' }, el('span', {}, 'Your coin address'), a, el('small', {}, 'Use your wallet\'s address, not this mailbox\'s.')), el('label', { class: 'field' }, el('span', {}, 'What it is for'), t), el('div', { class: 'end' }, btn('Send', () => {
    const x = a.value.trim().toLowerCase(), amt = n.value.trim().replace(',', '.');
    if (!/^\d{1,8}(\.\d{1,8})?$/.test(amt) || !(Number(amt) > 0)) { toast('That amount doesn\'t look right.'); return; }
    if (!isAddress(x)) { toast('A coin address has 64 letters and numbers.'); return; }
    if (x === M.me) { toast('That is this mailbox\'s address, which isn\'t for coins. Use your wallet\'s address.'); return; }
    M.self.settings.coin = x; M.saveSelf(); S.stick = true; M.sendChat(v.id, { brc: { a: x, v: amt, n: clean(t.value, 80) } }); s.close();
  }, 'main')));
}
function laterSheet(fn, title = 'Send later', text = 'It waits on this device and goes when the time comes, as long as BRC Mail is open. If it isn\'t, it goes the next time you open it.', ok = 'Send at this time') {
  const now = new Date(), pad = (n) => String(n).padStart(2, '0'), f = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const tm = new Date(now), ev = new Date(now); tm.setDate(tm.getDate() + 1); tm.setHours(8, 0, 0, 0); ev.setHours(18, 0, 0, 0);
  const i = el('input', { type: 'datetime-local', value: f(tm), min: f(now), 'aria-label': 'When' }), go = (d) => { if (!(d > Date.now())) { toast('Pick a time that is still to come.'); return; } s.close(); fn(+d); };
  const s = sheet(title, el('p', {}, text),
    el('div', { class: 'pick' }, ev - now > 6e5 ? el('button', { type: 'button', onclick: () => go(ev) }, el('b', {}, 'This evening, 6 pm')) : null, el('button', { type: 'button', onclick: () => go(tm) }, el('b', {}, 'Tomorrow morning, 8 am'))), i, el('div', { class: 'end' }, btn(ok, () => go(new Date(i.value)), 'main')));
}
