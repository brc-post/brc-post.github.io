
// ---------------------------------------------------------------- pages: you, a person, a group, settings
function openPage(p, who = null) { const back = S.conv || (S.page ? S.from : null); flushDraft(); S.recHold?.(); Object.assign(S, { page: p, who, compose: null, conv: null, from: back }); paneKey = ''; draw(); $('#pane').focus(); }
const openPerson = (a) => openPage('person', a);
const cd = (title, ...k) => el('section', { class: 'cd' }, title ? el('h3', {}, title) : null, ...k);
const sw = (on, title, sub, fn) => el('label', { class: 'sw' }, el('input', { type: 'checkbox', checked: !!on, onchange: (e) => fn(e.target.checked, e.target) }), el('span', {}, el('b', {}, title), sub ? el('small', {}, sub) : null));
function qr(text, level = 'M', cls = '') {
  const q = qrcode(0, level); q.addData(text); q.make();
  const n = q.getModuleCount(), NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path'); let d = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  p.setAttribute('d', d); s.append(p); s.setAttribute('viewBox', `0 0 ${n} ${n}`); s.setAttribute('role', 'img'); s.setAttribute('aria-label', 'QR code');
  return el('div', { class: 'qr ' + cls }, s);
}
function pageView() {
  const goBack = () => { const f = S.from; if (f && M.convs.has(f)) openConv(f); else closePane(); };
  const [t, k] = { you: () => ['Your mailbox', youPage()], person: () => ['About this person', personPage(S.who)], group: () => ['About this group', groupPage(M.convs.get(S.who))], thread: () => ['Who is in this letter', threadPage(M.convs.get(S.who))], settings: () => ['Settings', settingsPage()] }[S.page]();
  return [el('div', { class: 'ph' }, ib('back', 'Back', goBack), el('h2', { class: 'grow', style: 'padding-left:.4rem' }, t)), el('div', { class: 'scroll', style: 'padding:0' }, el('div', { class: 'page' }, ...k.filter(Boolean)))];
}
const threadPage = (v) => (v ? [cd(null, ...v.people.map((a) => el('button', { type: 'button', class: 'it', onclick: () => openPerson(a) }, face(a), own(nameOf(a), 'span', { class: 'grow', style: 'align-self:center' }))))] : []);
function youPage() {
  const share = () => navigator.share({ text: `${T('Write to me privately on BRC Mail:')} ${link(M.me)}` }).catch(() => {});
  const drop = async () => { if (await ask('Give up this name?', 'Someone else can then take it, and people who type it would reach them.', 'Give it up', { danger: true })) M.dropName().catch(oops); };
  return [
    cd('Let people write to you', el('p', {}, 'Send this link to anyone. It opens a mailbox for them if they need one, and starts a chat with you.'), el('div', { class: 'row wrap', style: 'align-items:flex-start;gap:1.1rem' }, qr(link(M.me)), el('div', { class: 'stack grow', style: 'min-width:12rem' }, el('span', { class: 'mono' }, link(M.me)), el('div', { class: 'row wrap' }, btn('Copy link', () => copy(link(M.me)), 'main sm', 'copy'), navigator.share ? btn('Share', share, 'sm') : null, btn('Copy address', () => copy(M.me), 'sm'))))),
    cd('Your @name', ...(M.self.at ? [el('p', {}, 'People can find you as ', own('@' + M.self.at, 'b'), '.'), el('div', { class: 'row' }, btn('Copy', () => copy('@' + M.self.at), 'sm'), btn('Give it up', drop, 'sm warn'))] : nameForm())),
    cd('Your six words', el('p', {}, 'Read them to someone on the phone. If they see the same six words for you, nobody is in the middle.'), wordsRow(M.me)),
  ];
}
function nameForm() {
  const i = el('input', { type: 'text', maxlength: 20, placeholder: 'maya', autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Your @name' }), b = el('button', { type: 'submit', class: 'btn sm main' }, 'Take it');
  return [el('p', {}, 'Easier to say than an address. Optional, public, and first come first served.'), el('form', { class: 'row', onsubmit: async (e) => {
    e.preventDefault(); const n = i.value.trim().toLowerCase().replace(/^@/, ''); if (!nameAllowed(n)) { toast(ERR.name); return; }
    b.disabled = true; try { await M.claimName(n); i.blur(); paneKey = ''; draw(); toast('It\'s yours.'); } catch (err) { b.disabled = false; oops(err); }
  } }, i, b)];
}
function personPage(a) {
  const c = M.contact(a) || { a, state: 'none' }, name = el('input', { type: 'text', maxlength: 30, value: c.name || '', placeholder: c.their || T('Name'), 'aria-label': 'What you call them', onchange: () => { M.rename(a, name.value); toast('Saved', null, 1500); } });
  const v = M.convs.get('d:' + a), known2 = ['friend', 'out'].includes(c.state), groups = M.groups().filter((g) => !g.left && !g.invited && g.members.some((m) => m.a === a));
  const remove = async () => { if (await ask('Remove this person?', 'Your chat is deleted from this device and they need a new stamp to write to you.', 'Remove', { danger: true })) { S.from = null; closePane(); M.forget(a).catch(oops); } };
  return [
    el('div', { class: 'row', style: 'gap:1rem' }, face(a, 'l'), el('div', { class: 'grow' }, own(nameOf(a), 'h1'), c.their && c.name && c.their !== c.name ? el('p', { class: 'muted', style: 'margin:.2rem 0 0' }, el('span', {}, 'Calls themselves'), ' ', own(c.their)) : null, c.prof?.nm ? own('@' + c.prof.nm, 'span', { class: 'muted' }) : null)),
    known.lookalikeOf(a) ? el('div', { class: 'strip r', style: 'margin:0' }, 'Careful: this address imitates an official BRC Works address.') : null,
    el('div', { class: 'row wrap' }, c.state !== 'blocked' && c.state !== 'request' ? [btn('Chat', () => startChat(a), 'main sm', 'chat'), btn('Letter', () => compose({ to: [a] }), 'sm', 'pen')] : null, btn('Copy address', () => copy(a), 'sm', 'copy')),
    known2 ? cd('What you call them', name, el('p', { class: 'small muted' }, 'Only you see this.')) : null,
    known2 ? cd('Your notes about them', el('textarea', { rows: 2, maxlength: 1000, 'aria-label': 'Your notes about them', placeholder: 'Where you met, birthdays, anything', value: c.note || '', onchange: (e) => { c.note = e.target.value.slice(0, 1000); M.saveContact(c); M.syncContact(c); toast('Saved', null, 1500); } }), el('p', { class: 'small muted' }, 'Only you see this.')) : null,
    cd('Check it\'s really them', el('p', {}, 'Call or meet them. They open “Your mailbox” and read you their six words. They should be:'), wordsRow(a), !known2 ? null : c.verified ? el('div', { class: 'row wrap' }, el('span', { class: 'tag g' }, icon('shield'), 'Checked'), el('span', { class: 'small muted grow' }, full(c.verified)), btn('Undo', () => M.verify(a, false), 'sm')) : btn('They match', () => M.verify(a, true), 'sm')),
    v && known2 ? cd('This chat', sw(v.muted, 'Mute', 'No notifications from this chat.', (x) => M.flag(v.id, { muted: x ? 1 : 0, muteTill: 0 })), el('div', { class: 'row' }, el('span', { class: 'grow' }, 'Disappearing messages'), btn(ttlName(v.ttl), () => ttlSheet(v), 'sm'))) : null,
    v ? sharedCard(v.id) : null, groups.length ? cd('Groups you share', groups.map((g) => el('button', { type: 'button', class: 'link', onclick: () => openConv(g.id) }, own(g.name)))) : null,
    cd(null, el('span', { class: 'mono' }, a), el('div', { class: 'row wrap' }, c.state === 'blocked' ? btn('Unblock', () => M.unblock(a), 'sm') : btn('Block', () => blockAsk(a), 'sm warn'), known2 ? btn('Remove and delete chat', remove, 'sm warn') : null)),
  ];
}
function groupPage(v) {
  if (!v) return [];
  const mine = v.admin === M.me && !v.left, name = el('input', { type: 'text', maxlength: 60, value: v.name, 'aria-label': 'Name of the group', onchange: () => M.changeGroup(v.id, { name: name.value }) });
  const add = () => { const fr = [...M.contacts.values()].filter((c) => c.state === 'friend' && !v.members.some((m) => m.a === c.a)), s = sheet('Invite to the group', fr.length ? el('div', { class: 'pick' }, fr.map((c) => el('button', { type: 'button', class: 'row', onclick: () => { M.changeGroup(v.id, { add: [c.a] }); s.close(); } }, face(c.a, 's'), own(nameOf(c.a))))) : el('p', {}, 'Everyone you know is already in it.')); };
  const out = async (a) => { if (await ask('Remove them from the group?', 'They stop getting new messages. They keep the ones they have.', 'Remove', { danger: true })) M.changeGroup(v.id, { remove: [a] }); };
  return [
    el('div', { class: 'row', style: 'gap:1rem' }, gface(v, 'l'), own(v.name, 'h1', { class: 'grow' })), mine ? cd('Name of the group', name) : null,
    cd('People', v.members.map((m) => el('div', { class: 'row' }, face(m.a, 's'), el('button', { type: 'button', class: 'link grow', style: 'text-decoration:none;color:inherit', onclick: () => m.a !== M.me && openPerson(m.a) }, own(meOr(m.a))), m.a === v.admin ? el('span', { class: 'tag b' }, 'Looks after the group') : !m.in ? el('span', { class: 'tag' }, 'Invited') : null, mine && m.a !== M.me ? ib('x', 'Remove from the group', () => out(m.a)) : null)), mine && v.members.length < 25 ? btn('Invite someone', add, 'sm', 'plus') : null),
    cd('This chat', sw(v.muted, 'Mute', 'No notifications from this group, except when someone writes your name with @.', (x) => M.flag(v.id, { muted: x ? 1 : 0, muteTill: 0 })), v.left ? null : el('div', { class: 'row' }, el('span', { class: 'grow' }, 'Disappearing messages'), btn(ttlName(v.ttl), () => ttlSheet(v), 'sm'))),
    sharedCard(v.id),
    mine && v.members.some((m) => m.in && m.a !== M.me) ? cd('Hand it over', el('p', {}, 'Someone else can look after the group: invite people, remove them, and change its name. You stay in it until you leave.'), v.asked ? el('p', {}, el('span', {}, 'Waiting for an answer from'), ' ', own(nameOf(v.asked), 'b')) : null, el('div', { class: 'row wrap' }, btn(v.asked ? 'Choose someone else' : 'Choose someone', () => handSheet(v), 'sm'), v.asked ? btn('Take it back', () => M.takeBackOffer(v.id), 'sm') : null)) : null,
    el('p', { class: 'small muted' }, 'Each message is locked separately for each person. Only the person who looks after the group can change who is in it.'), v.left ? null : btn('Leave the group', () => leaveAsk(v), 'warn'),
  ];
}
function handSheet(v) {
  const open = M.openInvites(v), old = M.tooOld(v);
  if (open.length) { sheet('Hand it over', el('p', {}, 'Some people haven\'t answered your invitation yet. Wait for them, or take the invitation back first.'), own(open.map(nameOf).join(', '), 'b')); return; }
  if (old.length) { sheet('Hand it over', el('p', {}, 'Everyone in the group needs the new version of BRC Mail first. We haven\'t seen it yet from:'), own(old.map(nameOf).join(', '), 'b'), el('p', { class: 'small muted' }, 'It arrives by itself the next time they open BRC Mail and write or read something.')); return; }
  const s = sheet('Hand it over', el('p', {}, 'Who looks after the group from now on? Only they can give it back.'), el('div', { class: 'pick' }, v.members.filter((m) => m.in && m.a !== M.me).map((m) => el('button', { type: 'button', class: 'row', onclick: async () => { s.close(); if (await ask('Hand the group over?', [nameOf(m.a), ' ', T('is asked first. If they say yes, they decide who is in it, and you can\'t undo that yourself.')].join(''), 'Ask them')) { try { M.handOver(v.id, m.a); } catch (e) { oops(e); } } } }, face(m.a, 's'), own(nameOf(m.a))))));
}
async function saveMail() { await M.saving; save(JSON.stringify(M.exportBackup()), `brc-mail-${M.me.slice(0, 8)}-${new Date().toISOString().slice(0, 10)}.json`, 'application/json'); M.self.savedAt = Date.now(); M.saveSelf(); draw(); toast('Saved. Photos and files are not in it.'); }
const PRICES = [[PRICE.light, 'A light stamp', 'A few seconds of their computer\'s work. Right for most people.'], [PRICE.standard, 'A standard stamp', 'Four times as much work. Good if you get unwanted mail.'], [PRICE.strong, 'A strong stamp', 'Minutes of work. Only people who really mean it.'], [-1, 'Nobody new', 'Only people you know can write.']];
function settingsPage() {
  const s = M.self.settings, set = (k, x) => { s[k] = x; M.saveSelf(); };
  const nm = el('input', { type: 'text', maxlength: 30, value: M.self.name, 'aria-label': 'Your name', onchange: () => { M.self.name = clean(nm.value, 30); M.saveSelf(); drawNav(); toast('People see it with your next message.'); } }), sg = el('textarea', { rows: 3, maxlength: 500, value: s.sign || '', 'aria-label': 'Signature', onchange: () => set('sign', sg.value) });
  const price = el('div', { class: 'pick', role: 'radiogroup' }, PRICES.map(([p, t, d]) => el('button', { type: 'button', role: 'radio', 'aria-checked': String(M.self.profile.price === p), onclick: () => M.setPrice(p).catch(oops) }, el('b', {}, t), el('small', {}, d))));
  const seg = (label, opts, cur, fn) => el('label', { class: 'field' }, el('span', {}, label), el('select', { onchange: (e) => fn(e.target.value) }, opts.map(([v, t]) => el('option', { value: v, ...(String(v) === String(cur) ? { selected: true } : {}) }, T(t)))));
  const dropDev = async (d) => { if (await ask('Remove that device?', 'It gets no more mail, friends stop hearing from it, and what it already has stays on it. If it was lost or stolen, make a new mailbox instead: it also holds your key.', 'Remove', { danger: true })) M.removeDevice(d).catch(oops); };
  const bring = () => { const p = $('#pick-one'); p.accept = '.json,application/json'; p.onchange = async () => { const f = p.files[0]; p.value = ''; if (!f) return; try { let o; try { o = JSON.parse(await f.text()); } catch { throw new MailError('file'); } const n = M.importBackup(o); toast(n === 1 ? '1 message brought back.' : `${n} messages brought back.`); } catch (e) { oops(e); } }; p.click(); };
  const saveKey = () => { const b = ls.get(KEYBOX); if (b && JSON.parse(b).address === M.me) save(b, `brc-mailbox-key-${M.me.slice(0, 8)}.json`, 'application/json'); else toast('This browser doesn\'t have it. Use the file you saved when you made the mailbox.'); };
  return [
    el('button', { type: 'button', class: 'cd it', style: 'display:flex', onclick: () => openPage('you') }, face(M.me), el('div', { class: 'grow' }, own(M.self.at ? '@' + M.self.at : nameOf(M.me), 'b'), el('div', { class: 'small muted' }, 'Your link, @name and six words')), icon('fwd')),
    cd('Your name', nm, el('p', { class: 'small muted' }, 'People you write to see it.')), cd('What a stranger needs to reach you', price),
    cd('Reading and typing', sw(s.read, 'Tell people when I\'ve read their message', null, (x) => set('read', x)), sw(s.typing, 'Show when I\'m typing', null, (x) => set('typing', x))),
    cd('Letters', seg('Time to undo a sent letter', [[0, 'None'], [5, '5 seconds'], [10, '10 seconds'], [30, '30 seconds']], s.undo, (x) => set('undo', Number(x))), el('label', { class: 'field' }, el('span', {}, 'Signature'), sg)),
    cd('Notifications', sw(prefs.notify && 'Notification' in window && Notification.permission === 'granted', 'Tell me about new mail', 'Shows a name, never the text. On a phone, add BRC Mail to the home screen first.', setNotify), sw(s.sound, 'Play a soft sound', null, (x) => { set('sound', x); if (x) ping(); })),
    cd('Look', seg('Light or dark', [['auto', 'Same as this device'], ['light', 'Light'], ['dark', 'Dark']], theme, setTheme), seg('Size of the text', [['s', 'Small'], ['m', 'Normal'], ['l', 'Large'], ['xl', 'Very large']], prefs.size || 'm', (x) => { prefs.size = x; savePrefs(); paintSize(); }), seg('Newest message in a chat', [['up', 'At the top'], ['down', 'At the bottom']], prefs.up === false ? 'down' : 'up', (x) => { prefs.up = x === 'up'; savePrefs(); }), el('div', { class: 'row' }, el('span', { class: 'grow' }, 'Language'), langBtn())),
    demo ? null : cd('This device', sw(prefs.stay, 'Stay signed in on this device', 'Anyone who can open this browser can then read your mail.', async (x) => { prefs.stay = x; savePrefs(); if (x) await keepSignedIn(wallet).catch(() => {}); else await forgetKept(); }), S.canFace || keptPasskey(M.me) ? sw(!!keptPasskey(M.me), 'Open with face, finger or device code', 'Instead of typing the password. Whoever can unlock this device this way can then read your mail. The password keeps working.', (x, i) => { if (x) passkeyOn(i); else { forgetPasskey(); toast('Off. You can also delete “BRC Mail” from this device\'s saved passkeys.'); } }) : null, seg('Lock by itself when I\'m away', [[0, 'Never'], [5, 'After 5 minutes'], [30, 'After 30 minutes'], [120, 'After 2 hours']], prefs.idle, (x) => { prefs.idle = Number(x); savePrefs(); }), btn('Lock now', () => lock(), 'sm', 'lock')),
    demo ? null : cd('Add your phone', el('p', {}, 'Point your phone\'s camera at a code here, then type your password on the phone. No file to move.'), btn('Show the code', phoneSheet, 'sm main', 'dev')),
    cd('Your devices', M.self.profile.devs.map((d) => el('div', { class: 'row' }, icon('dev'), el('span', { class: 'grow' }, el('span', {}, d === M.dev.d ? 'This device' : 'Another device'), ' ', el('span', { class: 'mono muted' }, d.slice(0, 6))), d === M.dev.d ? null : btn('Remove', () => dropDev(d), 'sm warn'))), el('p', { class: 'small muted' }, 'To add one, open BRC Mail there and choose “I already have one” with your backup file and password. Up to 5 devices.')),
    cd('Backup', el('p', {}, 'Two things to keep: the mailbox key file, and a copy of your mail. The copy opens only with this mailbox.'), el('div', { class: 'row wrap' }, demo ? null : btn('Save key file', saveKey, 'sm', 'down'), btn('Save my mail', saveMail, 'sm', 'down'), btn('Bring mail back', bring, 'sm')), M.usage ? el('p', { class: 'small muted' }, `Waiting files use ${size(M.usage.files)} of ${size(M.usage.limit)} on the relay.`) : null, M.usage?.files ? btn('Clear waiting files', async () => { if (await ask('Clear waiting files?', 'Files you haven\'t opened yet are lost. Ones you have opened stay on this device.', 'Clear', { danger: true })) M.clearFiles().then(() => toast('Cleared.')).catch(oops); }, 'sm') : null),
    cd('Good to know', el('p', {}, 'The relay sees which mailbox a message is for, when, and roughly how big. It can\'t read it, and it isn\'t told who sent it. Like any website, it sees the internet address you connect from, and could guess from that who writes to whom.'), el('p', {}, 'If you lose the key file or the password, your mailbox is gone for good. Nobody can reset it.'), el('p', {}, 'This is a test version. No outside security expert has checked it yet, so don\'t trust it with anything dangerous to lose.'), el('div', { class: 'row wrap', style: 'gap:1.2rem' }, linkBtn('What\'s new', newsSheet), linkBtn('Keyboard shortcuts', keysSheet))),
    worksCard(),
    demo ? btn('Leave practice mode', () => location.reload(), 'warn') : cd('Delete', el('p', {}, 'Removes your mailbox and waiting mail from the relay, and all mail on this device. Nobody else can take your @name for 90 days, and a new mailbox of yours can\'t either.'), btn('Delete this mailbox', delMailbox, 'warn')),
    el('p', { class: 'small muted' }, 'BRC Mail __VERSION__ · ', el('span', { class: 'mono' }, '__BUILD__')),
  ];
}
function phoneSheet() {
  const b = storedBox(); if (!b || b.address !== M.me) { toast('This browser doesn\'t have it. Use the file you saved when you made the mailbox.'); return; }
  const link = `${SITE}#open=${encodeURIComponent(vault.backupToCompact(b))}`;
  sheet('Add your phone', el('ol', { class: 'small', style: 'margin:0;padding-left:1.2rem' }, el('li', {}, 'Open the camera on your phone and point it at this code.'), el('li', {}, 'Tap the link that appears.'), el('li', {}, 'Type your mailbox password on the phone.')), qr(link, 'L', 'wide'),
    el('p', { class: 'small muted' }, 'The code holds your mailbox, still locked with your password. Even so, don\'t show it to anyone or post a picture of it.'));
}
function delMailbox() {
  const i = el('input', { type: 'text', 'aria-label': 'Type DELETE', autocapitalize: 'characters', autofocus: true });
  const said = el('p', { class: 'bad small', role: 'alert' }), del = btn('Delete', async () => {
    if (i.value.trim().toUpperCase() !== 'DELETE') { said.textContent = 'Type the word DELETE first.'; i.focus(); return; }
    del.disabled = true; del.textContent = 'Deleting…'; said.textContent = '';
    const m = M, a = m.me;
    try { await m.deleteMailbox(); } catch (err) { del.disabled = false; del.textContent = 'Delete'; said.textContent = explain(err); return; }
    M = null; prefs.stay = false; prefs.deleted = a; savePrefs(); await forgetKept(); forgetPasskey(); location.reload();
  }, 'warn');
  const s = sheet('Delete this mailbox?', el('p', {}, 'This can\'t be undone. Type DELETE to go on.'), i, said, el('div', { class: 'end' }, btn('Keep it', () => s.close()), del));
}
const KEYS = [['Ctrl + K', 'Go to a person, group or folder'], ['C', 'Write a letter'], ['N', 'New chat'], ['/', 'Search'], ['J  K', 'Next, previous'], ['E', 'Archive'], ['#', 'Move to bin'], ['R', 'Reply'], ['U', 'Mark as unread'], ['X', 'Select this conversation'], ['Esc', 'Close'], ['Ctrl + Enter', 'Send a letter'], ['?', 'This list']];
function keysSheet() { sheet('Keyboard shortcuts', el('div', { class: 'stack' }, KEYS.map(([k, t]) => el('div', { class: 'row' }, el('kbd', { class: 'tag mono', style: 'min-width:6rem;justify-content:center' }, k), el('span', {}, t))))); }

// ---------------------------------------------------------------- telling you about new mail
async function setNotify(on, input) {
  if (!on) { prefs.notify = false; savePrefs(); pushOff(); return; }
  if (!('Notification' in window)) { input.checked = false; toast('On an iPhone, first add BRC Mail to the home screen: Share, then Add to Home Screen.', null, 8000); return; }
  if (await Notification.requestPermission() !== 'granted') { input.checked = false; toast('Notifications are blocked for this page in your browser\'s settings.'); return; }
  prefs.notify = true; savePrefs(); if (!demo) pushOn().catch(() => {});
}
async function pushOn() {
  if (demo || !('serviceWorker' in navigator) || !('PushManager' in window) || !(await navigator.serviceWorker.getRegistration())) return;
  const info = await webNet.fetch(`${M.self.relay}/v1/info`, { method: 'GET', headers: {} }); if (!info.body.vapid) return;
  const reg = await navigator.serviceWorker.ready, k = Uint8Array.from(atob(info.body.vapid.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: k }));
  await M.call('PUT', M.me, '/push', { auth: true, json: { d: M.dev.d, url: sub.endpoint } });
}
async function pushOff() { try { const r = await navigator.serviceWorker?.getRegistration(); await (await r?.pushManager?.getSubscription())?.unsubscribe(); if (M && !demo) await M.call('PUT', M.me, '/push', { auth: true, json: { d: M.dev.d, url: null } }); } catch { /* nothing to undo */ } }
let actx = null;
function ping() {
  try {
    actx ??= new AudioContext(); const t = actx.currentTime, g = actx.createGain(); g.connect(actx.destination);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.06, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    for (const [f, d] of [[660, 0], [880, 0.09]]) { const o = actx.createOscillator(); o.frequency.value = f; o.connect(g); o.start(t + d); o.stop(t + 0.5); }
  } catch { /* no sound here */ }
}
function arrived(m, v) {
  if (!M) return;
  if (m.kind === 'event' && !document.hidden) toast(`${m.ev.t} · ${evWhen(m.ev)}`, ['Open', () => openConv(v.id, m.id)], 12000);
  // Someone listening instead of looking hears what arrives in the chat that is open.
  if (!document.hidden && S.conv === v.id && ['msg', 'mail'].includes(m.kind)) { const p = preview(m); $('#say').textContent = `${nameOf(m.from)}: ${typeof p === 'string' ? p : p.textContent}`; clearTimeout(S.sayT); S.sayT = setTimeout(() => { $('#say').textContent = ''; }, 8000); }
  if (!document.hidden && document.hasFocus() && S.conv === v.id) return;
  if (M.self.settings.sound) ping();
  if (!prefs.notify || !document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
  try { const n = new Notification(m.kind === 'event' ? m.ev.t : m.kind === 'nudge' ? T('No answer yet') : v.req ? T('A message request') : nameOf(m.from), { body: m.kind === 'event' ? evWhen(m.ev) : m.kind === 'nudge' ? convTitle(v) : v.kind === 'group' ? v.name : T(v.kind === 'letter' ? 'New letter' : 'New message'), tag: v.id }); n.onclick = () => { window.focus(); openConv(v.id); n.close(); }; } catch { /* phones use the page's helper instead */ }
}

// ---------------------------------------------------------------- keys, dropped files, links in
function escape() {
  if (closeMenu()) return;
  const top = topSheet();
  if (top?.stay) { ask('Close this?', 'The words are gone for good once it closes, and nobody can open the letter without them.', 'Close it', { danger: true }).then((y) => { if (y) top.close(); }); return; }
  if (top) { top.close(); return; }
  if (picking()) { pickEnd(); return; }
  if (S.msel) { S.msel = null; drawPane(); return; }
  if (S.edit || S.reply) { if (S.edit && field()) field().value = ''; S.edit = S.reply = null; drawPane(); return; }
  if (S.find) { S.find = null; drawPane(); return; }
  const a = document.activeElement;
  if (a?.type === 'search') { S.q = ''; a.value = ''; a.blur(); drawList(); return; }
  if (/^(INPUT|TEXTAREA)$/.test(a?.tagName) && a.value && !S.compose) { a.blur(); return; }
  if (S.conv || S.page || S.compose) closePane();
}
document.addEventListener('keydown', (e) => {
  if (!M || $('#app').hidden) return;
  if (e.key === 'Escape') { escape(); return; }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k' && !topSheet()) { e.preventDefault(); closeMenu(); jumpSheet(); return; }
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || e.ctrlKey || e.metaKey || e.altKey || topSheet() || document.querySelector('.menu, .viewer')) return;
  const v = M.convs.get(S.conv), step = (d) => { const b = [...document.querySelectorAll('#list .it[data-id]')], i = b.findIndex((x) => x.dataset.id === S.conv); if (!b.length) return; b[Math.max(0, Math.min(b.length - 1, i < 0 ? 0 : i + d))].click(); document.activeElement?.blur?.(); };
  const reply = () => { if (v.kind !== 'letter') { field()?.focus(); return; } const m = lastOf(v); if (m && !v.req) replyLetter(m, false); };
  const f = { c: () => compose(), n: newChat, '/': () => $('#list input[type=search]').focus(), j: () => step(1), k: () => step(-1), '?': keysSheet, ...(v ? { x: () => (picking() ? pickToggle(v.id) : pickStart(v.id)), e: () => archive(v), '#': () => toBin(v), u: () => { closePane(); M.flag(v.id, { mark: 1 }); }, r: reply } : {}) }[e.key];
  if (f) { e.preventDefault(); f(); }
});
document.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
document.addEventListener('drop', (e) => { const f = [...(e.dataTransfer?.files || [])]; if (!f.length) return; e.preventDefault(); if (!M) return; const c = $('#pane .compose'); if (c) c.dropFiles(f); else if (S.conv && compNode) addFiles(f); });
async function goHash() {
  if (!M && location.hash.startsWith('#open=')) { openLink(); return; }
  if (!M) return;
  const h = location.hash, give = /^#(?:to=([0-9a-f]{64})&)?(letter|words|signed)=([A-Za-z0-9_-]+)$/.exec(h), m = /^#to=(.+)$/.exec(h); if (!m && !give) return;
  history.replaceState(null, '', location.pathname + location.search);
  if (give) { handOver(give[3], give[2], give[1]); return; }
  let to; try { to = decodeURIComponent(m[1]); } catch { return; }
  openTo(to);
}
async function openTo(text, then = null) {
  try {
    const r = await M.find(text); if (r.a === M.me) { openPage('you'); return; }
    const p = await M.lookup(r.a); if (!(await sureOf(r, r.nm || p.nm))) return;
    if (['friend', 'out'].includes(M.contact(r.a)?.state) || await ask('Write to this mailbox?', `${p.nm ? `@${p.nm} · ` : ''}${r.a.slice(0, 10)}…${r.a.slice(-8)}`, 'Write')) { await startChat(r.a, r); then?.(); }
  } catch (e) { oops(e); }
}
/** Arriving from the code on the computer: take the locked mailbox out of the address bar, then ask for the password. */
function openLink() { const t = location.hash; history.replaceState(null, '', location.pathname + location.search); if (RELAYS.length && !EMBEDDED) openGate(t); else welcome(); }
window.addEventListener('hashchange', goHash);
document.addEventListener('visibilitychange', () => {
  if (!M) return;
  if (document.hidden) { flushDraft(); return; }
  const v = S.conv && M.convs.get(S.conv); if (v?.unread && !v.req) M.read(v.id);
  if (!demo && !M.stopped) { M.poll(); if (!M.ws) { M.wsTries = 0; clearTimeout(M.retryTimer); M.connect(); } }
  draw();
});
window.addEventListener('online', () => { if (M && !M.ws && !M.stopped) { M.wsTries = 0; clearTimeout(M.retryTimer); M.connect(); } });
window.addEventListener('pagehide', flushDraft);
// iPhones lay the keyboard over the page without telling it. Shrink to the part that can be seen, and bring the field into it.
const vv = window.visualViewport, ASKED = new URLSearchParams(location.search);
function fitSeen() {
  if (!vv || vv.scale > 1.05 || ASKED.get('fit') === '0') return;
  const covered = window.innerHeight - vv.height > 80 || document.documentElement.clientHeight - vv.height > 80;
  if (covered) document.documentElement.style.setProperty('--seen', `${Math.round(vv.height)}px`); else document.documentElement.style.removeProperty('--seen');
  if (!covered) return;
  const f = document.activeElement; if (!f?.matches?.('input,textarea')) return;
  requestAnimationFrame(() => { window.scrollTo(0, 0); if (f.closest('.gate,.sheet,.page,.compose')) f.scrollIntoView({ block: 'center' }); });
}
// ?log shows what the browser does with taps and keys, for finding faults on a phone. Never what is typed, and it goes nowhere.
if (ASKED.has('log')) {
  const out = el('pre', { translate: 'no', style: 'position:fixed;left:0;right:0;top:0;z-index:99;margin:0;padding:.3rem;max-height:9rem;overflow:hidden;background:rgba(0,0,0,.78);color:#9f9;font:10px/1.3 monospace;pointer-events:none;white-space:pre-wrap' }), lines = [], t0 = Date.now();
  const name = (n) => (n?.tagName ? n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className ? '.' + n.className.split(' ').slice(0, 2).join('.') : '') : String(n && 'page'));
  const say = (s) => { if (lines.at(-1)?.s === s) lines.at(-1).n++; else lines.push({ s, n: 1, t: ((Date.now() - t0) / 1000).toFixed(1) }); lines.splice(0, lines.length - 10); out.textContent = `BRC Mail __VERSION__ fit ${ASKED.get('fit') ?? 'on'} ${/CriOS/.test(navigator.userAgent) ? 'Chrome' : 'Safari'} ${/OS (\d+_\d+)/.exec(navigator.userAgent)?.[1] || ''}\n` + lines.map((l) => `${l.t} ${l.s}${l.n > 1 ? ' x' + l.n : ''}`).join('\n'); };
  const size = () => `see ${Math.round(vv?.height)}+${Math.round(vv?.offsetTop)} z${vv?.scale.toFixed(2)} in ${window.innerHeight} doc ${document.documentElement.clientHeight} y ${Math.round(window.scrollY)}`;
  for (const k of ['touchstart', 'touchend', 'touchcancel', 'click', 'focusin', 'focusout', 'beforeinput', 'input', 'keydown', 'compositionstart']) document.addEventListener(k, (e) => {
    const p = e.changedTouches?.[0], f = field()?.getBoundingClientRect?.();
    say(`${k} ${name(e.target)}${e.defaultPrevented ? ' PREVENTED' : ''}${p ? ` ${Math.round(p.clientX)},${Math.round(p.clientY)}${k === 'touchstart' && f ? ` box ${Math.round(f.top)}-${Math.round(f.bottom)}` : ''}` : ''}${e.inputType ? ' ' + e.inputType : ''}`);
  }, true);
  vv?.addEventListener('resize', () => say('resize ' + size())); vv?.addEventListener('scroll', () => say('scroll ' + size()));
  window.addEventListener('error', (e) => say('ERROR ' + e.message)); window.addEventListener('unhandledrejection', (e) => say('REJECT ' + (e.reason?.message || e.reason)));
  let act = null; setInterval(() => { const a = name(document.activeElement); if (a !== act) { act = a; say('active ' + a); } }, 300);
  document.body.append(out); say(size());
}
vv?.addEventListener('resize', fitSeen);
document.addEventListener('focusin', () => setTimeout(fitSeen, 350));
window.addEventListener('beforeunload', (e) => { if (M && !demo && [...M.out.values()].some((o) => o.mid && !o.failed && !(o.at > Date.now() + 60000))) e.preventDefault(); });
let lastUse = Date.now();
for (const ev of ['pointerdown', 'keydown', 'touchstart']) document.addEventListener(ev, () => { lastUse = Date.now(); }, { passive: true, capture: true });
setInterval(() => { if (!M) return; M.tick(); if (!demo && prefs.idle && Date.now() - lastUse > prefs.idle * 60000) lock(); }, 1000);

// ---------------------------------------------------------------- start
i18n.start();
i18n.onChange(() => { paneKey = ''; if (M) draw(); });
if ('serviceWorker' in navigator && location.protocol === 'https:' && location.origin === new URL(SITE).origin && !EMBEDDED) {
  // Pages stay open for days on a phone. Look for a new version now and then, and offer it; nobody is interrupted.
  const had = !!navigator.serviceWorker.controller; let looked = Date.now();
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - looked > 300000) { looked = Date.now(); r.update().catch(() => {}); } });
    setInterval(() => { looked = Date.now(); r.update().catch(() => {}); }, 3600000);
  }).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!had) return; S.newer = true; if (M) draw(); else if (![...document.querySelectorAll('#gate input,#gate textarea')].some((i) => i.type !== 'checkbox' && i.value) && !$('#gate .stamp')?.offsetParent) location.reload(); });
}
(async () => {
  if (RELAYS.length && !EMBEDDED && prefs.stay && !location.hash.startsWith('#open=')) {
    const k = await keptKey(), box = storedBox();
    if (k && (!box || box.address === k.a)) { try { await enter({ privateKey: k.key, address: k.a, purpose: 'mailbox' }); return; } catch (e) { toast(explain(e)); } }
  }
  if (location.hash.startsWith('#open=')) openLink(); else welcome();
})();
