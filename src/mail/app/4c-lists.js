// ---------------------------------------------------------------- shared lists
function listSheet(v) {
  const t = el('input', { type: 'text', maxlength: 100, autofocus: true }), x = el('textarea', { rows: 6, maxlength: 6000, placeholder: T('One thing on each line') });
  const s = sheet(v.kind === 'self' ? 'New list' : 'Share a list', el('label', { class: 'field' }, el('span', {}, 'What it is for'), t), el('label', { class: 'field' }, el('span', {}, 'What is on it'), x, v.kind === 'self' ? null : el('small', {}, 'Everyone in the chat can tick things off and add more.')), el('div', { class: 'end' }, btn('Send', async () => {
    const items = x.value.split('\n').map((l) => clean(l.replace(/^\s*(?:[-*•☐☑]|\[.?\])\s*/, ''), 120)).filter(Boolean); if (!items.length) { toast('Write at least one thing.'); x.focus(); return; }
    if (items.length > 50) { toast('A list holds up to 50 things.'); return; }
    if (!(await secretOk(`${t.value}\n${x.value}`))) return;
    S.stick = true; M.sendChat(v.id, { list: { t: clean(t.value, 100), i: items } }); s.close();
  }, 'main')));
}
function listCard(m) {
  const v = M.convs.get(m.conv), off = !!(v?.left || v?.req || v?.invited), l = m.li, done = l.i.filter((x) => x.d).length, plain = v && M.members(v).some((a) => !(M.contact(a)?.fv >= 2));
  const inp = el('input', { type: 'text', maxlength: 120, placeholder: 'Add something', 'aria-label': 'Add something', enterkeyhint: 'done', 'data-li': m.id }), add = () => { const x = clean(inp.value, 120); if (!x) return; S.liFocus = m.id; M.listDo(m.id, { x }); };
  const old = document.querySelector(`[data-li="${m.id}"]`); if (old) { inp.value = S.liFocus === m.id ? '' : old.value; if (document.activeElement === old || S.liFocus === m.id) queueMicrotask(() => { if (inp.isConnected) inp.focus({ preventScroll: true }); }); } if (S.liFocus === m.id) S.liFocus = null;
  return el('div', { class: 'card2 li' }, el('div', { class: 'row' }, icon('list'), own(l.t || T('List'), 'b', { class: 'grow' }), el('span', { class: 'small muted', translate: 'no' }, `${done} / ${l.i.length}`)),
    el('div', { class: 'lis' }, l.i.map((x) => el('div', { class: 'row' }, el('button', { type: 'button', role: 'checkbox', class: 'grow', 'aria-checked': String(!!x.d), disabled: off, title: x.d ? meOr(x.d) : null, onclick: () => M.listDo(m.id, { k: x.k, d: x.d ? 0 : 1 }) }, el('i', { 'aria-hidden': 'true' }, x.d ? icon('check') : null), own(x.x)), off ? null : ib('x', 'Remove', () => M.listDo(m.id, { k: x.k, gone: 1 }))))),
    off || l.i.length >= 50 ? null : el('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); add(); } }, inp, ib('plus', 'Add to the list', add)), plain ? el('span', { class: 'small muted' }, 'People on an older version see it as plain text for now.') : null);
}

// ---------------------------------------------------------------- voice messages: one player, so a new message arriving doesn't stop it
const P0 = { key: null, a: null, rate: 1 };
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function voice(key, u, f) {
  const here = () => P0.key === key, long = () => (f.dur || (here() && Number.isFinite(P0.a.duration) ? P0.a.duration : 0)), node = el('div', { class: 'vo', role: 'group', 'aria-label': 'Voice message', 'data-vo': key }), play = ib('play', 'Play', () => toggle()), bar = el('input', { type: 'range', min: 0, max: 1000, value: 0, 'aria-label': 'Position', oninput: () => { if (here() && long()) { try { P0.a.currentTime = (bar.value / 1000) * long(); } catch { /* not every recording can jump */ } } } }), time = el('span', { class: 'small', translate: 'no' }), rate = el('button', { type: 'button', class: 'rate', 'aria-label': 'Speed', translate: 'no', onclick: () => { P0.rate = P0.rate === 1 ? 1.5 : P0.rate === 1.5 ? 2 : 1; if (P0.a) P0.a.playbackRate = P0.rate; paintVoice(); } });
  const toggle = () => {
    if (!here()) { P0.a?.pause(); P0.a = new Audio(u); P0.key = key; P0.a.preload = 'auto'; for (const e of ['timeupdate', 'play', 'pause', 'ended']) P0.a.addEventListener(e, paintVoice); P0.a.addEventListener('error', () => toast('This voice message can\'t be played here.')); }
    if (P0.a.paused) { P0.a.playbackRate = P0.rate; if (P0.a.ended) P0.a.currentTime = 0; P0.a.play().catch(() => {}); } else P0.a.pause();
  };
  node.paint = () => { const on = here() && !P0.a.paused, t = here() ? P0.a.currentTime : 0; play.replaceChildren(icon(on ? 'pause' : 'play')); play.setAttribute('aria-label', T(on ? 'Pause' : 'Play')); play.title = T(on ? 'Pause' : 'Play'); if (document.activeElement !== bar || on) bar.value = long() ? Math.min(1000, (t / long()) * 1000) : 0; bar.setAttribute('aria-valuetext', mmss(t)); time.textContent = mmss(t || long()); rate.textContent = `${P0.rate}×`; };
  node.append(play, bar, time, rate); node.paint(); return node;
}
const paintVoice = () => { for (const n of document.querySelectorAll('[data-vo]')) n.paint?.(); };
const stopVoice = () => { P0.a?.pause(); P0.a = P0.key = null; };

// ---------------------------------------------------------------- everything shared in a conversation
function sharedCard(id) {
  const all = M.list(id).filter((m) => !m.gone).reverse(), withFiles = all.filter((m) => m.at), n = S.sharedAll === id ? 200 : 12, links = [];
  for (const m of all) for (const x of (m.x || '').match(/https?:\/\/[^\s<>"'`]+/g) || []) { const u = x.replace(/[.,;:!?)\]]+$/, ''); if (!readLink(u) && !links.some((l) => l.u === u) && links.length < 40) links.push({ u, m }); }
  if (!withFiles.length && !links.length) return null;
  return cd('Photos, files and links', withFiles.length ? el('div', { class: 'row wrap' }, withFiles.slice(0, n).flatMap((m) => files(m))) : null, withFiles.length > n ? linkBtn('Show all', () => { S.sharedAll = id; paneKey = ''; drawPane(); }) : null,
    links.length ? el('ul', { class: 'lks' }, links.slice(0, n).map(({ u, m }) => el('li', {}, el('a', { href: u, target: '_blank', rel: 'noopener noreferrer nofollow', translate: 'no' }, u), ' ', el('span', { class: 'small muted', translate: 'no' }, `${meOr(m.from)}, ${when(m.ts)}`)))) : null);
}

// ---------------------------------------------------------------- what is new, once after an update
const NEWS = '0.4', NEW = [['arch', 'Swipe a conversation', 'Left to archive, right for unread. Hold it to choose several.'], ['list', 'Share a list', 'Tap + in a chat. Everyone ticks things off and adds more.'], ['cal', 'Invite to something', 'They answer with one tap, and it goes into any calendar.'], ['face', 'Open with your face or finger', 'In Settings, under This device.'], ['coin', 'Answer “Ask for BRC”', 'Send the payment itself. Both of you can check it on BRC Pulse.'], ['draft', 'Notes to myself', 'Tap Write. Forward anything there to keep it.'], ['bell', 'Remind me if nobody answers', 'The bell under a letter, or the menu of a chat.'], ['quick', 'Saved replies', 'Write something once, use it in every chat and letter.'], ['fwd', 'Forward to several people', 'Choose several when you forward. Each gets it in their own chat.'], ['half', 'English, Español, 中文', 'In Settings, under Look.']];
const newsSheet = () => { prefs.news = NEWS; savePrefs(); const s = sheet('What\'s new', el('div', { class: 'news' }, NEW.map(([ic, t, d]) => el('div', { class: 'row' }, icon(ic), el('div', {}, el('b', {}, t), el('p', {}, d))))), el('div', { class: 'end' }, btn('Good', () => { s.close(); draw(); }, 'main'))); };

// ---------------------------------------------------------------- face or fingerprint
async function passkeyOn(input = null) {
  try {
    if (await addPasskey(wallet, `${T('Mailbox')} ${M.me.slice(0, 8)}`)) { toast('Done. Next time, open your mail with your face, finger or device code.'); paneKey = ''; draw(); return true; }
    toast('This browser can\'t do that yet. Your password keeps working.');
  } catch (e) { if (e?.name !== 'NotAllowedError' && e?.name !== 'AbortError') toast('This browser can\'t do that yet. Your password keeps working.'); }
  if (input) input.checked = false; return false;
}
