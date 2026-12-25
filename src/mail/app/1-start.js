// BRC Mail: private letters and chats, locked on this device before they leave it.
// The files in this folder are one program in reading order; the build joins them.
import qrcode from 'qrcode-generator';
import jsQR from 'jsqr';
import { wordlist } from '@scure/bip39/wordlists/english';
import * as vault from '../../vault-core.js';
import * as known from '../../known-core.js';
import { createI18n } from '../../i18n.js';
import zh from '../zh.json';
import es from '../es.json';
import { Mail, MailError, MAX_FILES, FEATURES, EDIT_WINDOW, clean } from '../engine.js';
import { spokenHash } from '../ratchet.js';
import { webNet } from '../net.js';
import { PRICE, nameAllowed, isAddress, utf8 } from '../wire.js';
import { IdbStore, keepSignedIn, keptKey, forgetKept } from '../store.js';
import { keptPasskey, forgetPasskey, passkeyHere, addPasskey, openPasskey } from '../passkey.js';
import { makeStamp } from '../stamp.js';
import { startDemo } from '../demo.js';
import { makeWords, lockWithWords, openWithWords, readWords, wordsProblem, fromBase64Url as unb64u } from '../../pass-core.js';
import { findLinks, forgetLinks, readLink, openSealed, readPayLink, payUrl, wantUrl, POST, PULSE, VAULT } from '../links.js';
import { $, el, own, icon, ib, btn, mark, toast, sheet, topSheet, closeSheets, ask, menu, closeMenu, copy, save, rich } from '../ui.js';

const RELAYS = __RELAY_LIST__, SITE = 'https://brc-post.github.io/mail/', KEYBOX = 'brc-post:mailbox', PREFS = 'brc-mail:prefs';
const i18n = createI18n({ dict: zh, more: { es } });
const T = (s) => i18n.t(s);
const EMBEDDED = (() => { try { return window.top !== window.self || !!window.opener; } catch { return true; } })();
const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); return true; } catch { return false; } },
};
const prefs = { stay: false, idle: 0, notify: false, ...(() => { try { return JSON.parse(ls.get(PREFS) || '{}'); } catch { return {}; } })() };
const savePrefs = () => ls.set(PREFS, JSON.stringify(prefs));
let M = null, wallet = null, demo = false, release = null;
const S = { nav: 'inbox', conv: null, page: null, compose: null, q: '', reply: null, edit: null, files: [], find: null, shown: 60, label: null };

// ---------------------------------------------------------------- look and language
const THEMES = ['auto', 'light', 'dark'];
let theme = THEMES.includes(ls.get('brcworks:theme')) ? ls.get('brcworks:theme') : 'auto';
const darkQ = matchMedia('(prefers-color-scheme: dark)');
function paintTheme() {
  const d = theme === 'dark' || (theme === 'auto' && darkQ.matches);
  document.documentElement.dataset.theme = d ? 'dark' : 'light';
  $('meta[name=theme-color]').content = d ? '#0f1115' : '#f5f6f8';
  $('meta[name=color-scheme]').content = d ? 'dark' : 'light';
}
function setTheme(t) { theme = t; ls.set('brcworks:theme', t === 'auto' ? null : t); paintTheme(); }
darkQ.addEventListener('change', paintTheme);
paintTheme();
const SIZES = { s: 93.75, m: 100, l: 112.5, xl: 125 }, paintSize = () => { document.documentElement.style.fontSize = SIZES[prefs.size] && prefs.size !== 'm' ? `${SIZES[prefs.size]}%` : ''; };
paintSize();
const langBtn = () => el('span', { class: 'row langs', translate: 'no' }, ...[['en', 'English', 'en'], ['es', 'Español', 'es'], ['zh', '中文', 'zh-CN']].map(([l, n, tag]) => el('button', { type: 'button', class: 'btn sm lt', 'data-lang-set': l, lang: tag, hidden: i18n.lang === l }, n)));
const wide = () => matchMedia('(min-width: 48rem) and (hover: hover)').matches;

// ---------------------------------------------------------------- names, times, faces
const hue = (a) => parseInt(a.slice(0, 4), 16) % 8;
function nameOf(a) {
  if (a === M.me) return M.self.name || T('You');
  const o = known.officialFor(a); if (o) return o.name;
  const c = M.contact(a);
  if (c?.name) return c.name;
  if (c?.their) return c.their;
  for (const v of M.groups()) { const m = v.members.find((x) => x.a === a && x.n); if (m) return m.n; }
  return c?.prof?.nm ? '@' + c.prof.nm : `${a.slice(0, 6)}…${a.slice(-4)}`;
}
const meOr = (a, word = 'You') => (a === M.me ? T(word) : nameOf(a));
/** Someone else among my people already goes by this name. */
/** An @name can move to another mailbox. If I know someone by it, say so before anything is sent there. */
const sureOf = async (r, nm) => { const c = M.knewAs(nm, r.a); return !c || ask('This isn\'t the mailbox you know', ['@' + nm, ' ', T('now leads to a different mailbox than the one you know as'), ' ', nameOf(c.a), '. ', T('It may be the same person with a new mailbox, or someone else. Ask them another way first, or compare your six words.')].join(''), 'Write anyway', { danger: true }); };
const sameName = (a) => { const n = nameOf(a).toLowerCase(); return [...M.contacts.values()].some((c) => c.a !== a && ['friend', 'out'].includes(c.state) && nameOf(c.a).toLowerCase() === n); };
const face = (a, cls = '') => el('span', { class: 'av ' + cls, 'data-c': hue(a), 'aria-hidden': 'true', translate: 'no' }, ([...nameOf(a).replace(/^@/, '')][0] || '?').toUpperCase());
const gface = (v, cls = '') => el('span', { class: 'av ' + cls, 'data-c': hue(v.gid), 'aria-hidden': 'true' }, icon('group'));
function convFace(v, cls) {
  if (v.kind === 'dm') return face(v.a, cls);
  if (v.kind === 'group') return gface(v, cls);
  if (v.kind === 'self') return el('span', { class: 'av ' + (cls || ''), 'data-c': 7, 'aria-hidden': 'true' }, icon('draft'));
  const m = M.list(v.id).findLast((x) => x.from !== M.me);
  return face(m ? m.from : v.people[0] || M.me, cls);
}
const convName = (v) => (v.kind === 'self' ? T('Notes to myself') : v.kind === 'dm' ? nameOf(v.a) : v.kind === 'group' ? v.name : v.su || T('(no subject)'));
const toMe = () => (i18n.lang === 'es' ? 'mí' : 'me'); // "para mí", but "yo" as the writer
const loc = () => (i18n.lang === 'zh' ? 'zh-CN' : i18n.lang === 'es' ? (/^es/i.test(navigator.language) ? navigator.language : 'es-419') : undefined), day = (t) => new Date(t).toDateString();
const hm = (t) => new Date(t).toLocaleTimeString(loc(), { hour: 'numeric', minute: '2-digit' });
function when(t) {
  const d = Date.now() - t;
  if (day(t) === day(Date.now())) return hm(t);
  if (d > 0 && d < 6 * 86400000) return new Date(t).toLocaleDateString(loc(), { weekday: 'short' });
  return new Date(t).toLocaleDateString(loc(), { month: 'short', day: 'numeric', ...(new Date(t).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}
const dayName = (t) => (day(t) === day(Date.now()) ? 'Today' : day(t) === day(Date.now() - 86400000) ? 'Yesterday' : new Date(t).toLocaleDateString(loc(), { weekday: 'long', month: 'long', day: 'numeric' }));
const full = (t) => new Date(t).toLocaleString(loc(), { dateStyle: 'medium', timeStyle: 'short' });
const size = (n) => (n < 1000 ? `${n} B` : n < 1e6 ? `${(n / 1e3).toFixed(0)} KB` : `${(n / 1e6).toFixed(1)} MB`);
const link = (a) => `${SITE}#to=${a}`;
function sixWords(a) {
  const h = spokenHash(a), w = []; let acc = 0n;
  for (let i = 0; i < 9; i++) acc = (acc << 8n) | BigInt(h[i]);
  for (let i = 0; i < 6; i++) w.push(wordlist[Number((acc >> BigInt(72 - 11 * (i + 1))) & 2047n)]);
  return w;
}
const wordsRow = (a) => el('div', { class: 'sixw', translate: 'no' }, sixWords(a).map((x) => el('span', {}, x)));

const ERR = {
  offline: 'No connection to the relay right now. Try again in a moment.', slow: 'Too many tries. Wait a few minutes.', busy: 'The relay is busy. Try again in a moment.',
  nomail: 'This address has no mailbox here yet. Send them your link so they can open one.', noname: 'Nobody has that @name.', who: 'That isn\'t an address, a mailbox link or an @name.',
  files: 'Files can go once they have accepted you. Send a few words first.', big: 'That file is too big. The limit is 10 MB.', many: 'That is too many people.',
  taken: 'That name is taken, was given up less than 90 days ago, or looks too much like one that is taken.', name: 'Use 3 to 20 letters, numbers or _ and start with a letter. Some names are held back.',
  devices: 'This mailbox is already open on 5 devices. Remove one first.', refused: 'The relay refused that.', nofile: 'This file is no longer available. Files are kept for 30 days.',
  other: 'That backup belongs to a different mailbox.', file: 'That isn\'t a BRC Mail backup, or it is damaged.', left: 'You\'re no longer in this group.',
  openinv: 'Some people haven\'t answered your invitation yet. Wait for them, or take the invitation back first.',
  oldver: 'Everyone in the group needs the new version of BRC Mail first.',
  gone: 'That device is no longer in your mailbox.', storage: 'This device couldn\'t save your mail, so nothing was sent.', removed: 'This device was removed from the mailbox.',
};
const explain = (e) => ERR[e?.code] || e?.message || 'Something went wrong. Try again.';
const oops = (e) => toast(explain(e));

/** Stops keys and recovery words from being sent to anyone, by mistake or because a scammer asked. */
const WORDS = new Set(wordlist);
function holdsSecret(t) {
  if (/"privateKey"|BRCKEY1[:\s]/i.test(t)) return true;
  let run = 0;
  for (const x of t.toLowerCase().match(/[a-z]+/g) || []) { run = WORDS.has(x) ? run + 1 : 0; if (run >= 12) return true; }
  return false;
}
const SCAM = /private key|recovery (words|phrase)|seed phrase|wallet file|secret words|clave privada|frase (semilla|de recuperaci)|palabras (secretas|de recuperaci)|clave secreta|(your|mailbox) password|tu contrase[ñn]a|私钥|助记词/i;
const COINS = 'That file holds a wallet with coins, not a mailbox. BRC Mail never opens those.';

// ---------------------------------------------------------------- opening the mailbox
function storedBox() {
  if (EMBEDDED) return null;
  try {
    const t = ls.get(KEYBOX); if (!t || /privateKey/i.test(t)) return null;
    const id = vault.identifyInput(t);
    return id.kind === 'vault-backup' && id.backup.type === vault.MAILBOX_TYPE ? id.backup : null;
  } catch { return null; }
}
function gate(...body) {
  $('#app').hidden = true;
  const g = $('#gate'); g.hidden = false;
  g.replaceChildren(el('div', {}, el('div', { class: 'top' }, ib('half', 'Light or dark', () => setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')), langBtn()), ...body.flat().filter(Boolean)));
  g.scrollTop = 0; g.querySelector('[autofocus]')?.focus();
}
const word = () => el('span', { class: 'wordmark' }, el('span', { class: 'wm-l' }, 'BRC'), el('span', { class: 'wm-b' }, 'Mail'));
const lockup = () => el('div', { class: 'lock' }, mark(), word());
const linkBtn = (t, fn) => el('button', { class: 'link', type: 'button', onclick: fn }, t);

function welcome() {
  const kept = storedBox(), gone = !!kept && kept.address === prefs.deleted, box = gone ? null : kept, live = RELAYS.length > 0 && !EMBEDDED, li = (t) => el('li', {}, icon('check'), el('span', {}, t));
  if (box && live) { unlockGate(box); return; }
  const asked = live && /^#to=/.test(location.hash); // came with someone's link
  gate(lockup(), el('h1', {}, asked ? 'Someone wants to write with you privately.' : 'Mail only you and they can read.'), el('p', {}, asked ? 'Make a mailbox: a name and a password, about a minute. Then your chat with them opens by itself. No email address, no phone number, nothing to install.' : 'Letters and chats, locked on your device before they leave it. No email address, no phone number.'), live ? el('p', { class: 'strip', style: 'margin:0' }, 'Early version: no outside security expert has checked it yet. Don\'t use it for anything dangerous to lose.') : null,
    el('ul', {}, li('The relay that carries your mail can\'t open it, and isn\'t told who sent it.'), li('Strangers need a stamp: a few seconds of their computer\'s work. That makes spam expensive.'), li('People you accept write to you for free.')),
    gone ? el('p', { class: 'strip b', role: 'status', style: 'margin:0' }, 'Your mailbox was deleted from the relay and this device.') : null,
    live ? [btn('Make a mailbox', makeGate, 'main full'), btn('I already have one', () => openGate(), 'full')] : el('p', { class: 'strip', style: 'margin:0' }, 'This copy isn\'t connected to a relay, so real mail is off. Practice mode has everything, with pretend people.'),
    btn('Try it with pretend people', runDemo, live ? 'full' : 'main full'), WORKS());
}
const pwField = (label, id, auto) => el('label', { class: 'field' }, el('span', {}, label), el('input', { type: 'password', id, autocomplete: auto, maxlength: 200 }));
// Password managers open a box right under this field. It should open, because that is how the password gets
// saved, so what sits there is a reminder and not the next thing to fill in. "Show" is a second way through.
const newPw = () => {
  const one = pwField('Password (12 characters or more)', 'mk-pw', 'new-password'), two = pwField('The same password again', 'mk-pw2', 'new-password'), i = one.querySelector('input');
  const eye = el('button', { type: 'button', class: 'link', style: 'position:absolute;right:0;top:0;padding:0', onclick: () => { const on = i.type === 'password'; i.type = on ? 'text' : 'password'; two.hidden = on; eye.textContent = on ? 'Hide' : 'Show'; i.focus(); } }, 'Show');
  return el('div', { class: 'stack', style: 'position:relative' }, one, el('p', { class: 'strip', style: 'margin:0;min-height:6.2rem;align-content:center' }, 'Save this password. Nobody can reset it, not even us. If your password manager offers to save it, say yes.'), two, eye);
};
/** The mailbox exists; before going in, one chance to put its password somewhere safe. */
const savedGate = (pw) => new Promise((done) => {
  const box = el('input', { type: 'password', readonly: true, id: 'mk-saved', 'aria-label': 'Your password', autocomplete: 'off', value: pw });
  const eye = btn('Show', () => { const on = box.type === 'password'; box.type = on ? 'text' : 'password'; eye.textContent = on ? 'Hide' : 'Show'; }, 'sm');
  gate(lockup(), el('h1', {}, 'Is your password saved?'), el('p', {}, 'Your mailbox is made and its backup file is in your downloads. Opening it on another day needs this password.'), el('div', { class: 'field' }, box),
    el('div', { class: 'row' }, eye, btn('Copy', () => copy(pw), 'sm')), el('p', { class: 'small' }, 'Check that it is in your password manager under brc-post.github.io, or write it down.'), btn('It\'s saved: open my mail', () => { box.value = ''; done(); }, 'main full'));
});
const stayBox = () => el('label', { class: 'sw' }, el('input', { type: 'checkbox', id: 'stay', checked: prefs.stay }), el('span', {}, el('b', {}, 'Stay signed in on this device'), el('small', {}, 'Anyone who can open this browser can then read your mail.')));
const STEP = { lock: ['Locking your key with your password…', 15], look: ['Asking the relay for a mailbox…', 30], stamp: ['Making the stamp that opens it…', 35], device: ['Adding this device…', 70] };
function steps() {
  const bar = el('i', { style: 'width:3%' }), txt = el('p', { 'aria-live': 'polite' }), node = el('div', { class: 'stack', hidden: true }, el('div', { class: 'stamp' }, bar), txt);
  return { node, tell: (s, p) => { node.hidden = false; txt.textContent = STEP[s][0]; bar.style.width = `${STEP[s][1] + (s === 'stamp' ? 60 * (p || 0) : 0)}%`; } };
}
function makeGate() {
  const msg = el('p', { class: 'bad small', role: 'alert' }), name = el('input', { type: 'text', id: 'mk-name', name: 'username', maxlength: 30, autocomplete: 'username', autofocus: true });
  const go = el('button', { type: 'submit', class: 'btn main full' }, 'Make my mailbox'), st = steps();
  const f = el('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault();
    const pw = $('#mk-pw').value, bad = vault.passwordProblems(pw, $('#mk-pw').type === 'text' ? pw : $('#mk-pw2').value);
    if (bad.length) { msg.textContent = bad[0]; return; }
    const as = clean(name.value, 30);
    go.disabled = true; msg.textContent = '';
    try {
      st.tell('lock');
      const w = vault.newWallet(), backup = await vault.encryptWallet(w, pw, { purpose: 'mailbox' }), check = await vault.decryptBackup(backup, pw);
      if (check.address !== w.address) throw new Error('The backup did not check out. Try again.');
      prefs.stay = $('#stay').checked; delete prefs.deleted; savePrefs();
      if (!ls.set(KEYBOX, JSON.stringify(backup))) toast('This browser didn\'t keep the mailbox. Your backup file opens it next time.');
      save(JSON.stringify(backup, null, 2) + '\n', `brc-mailbox-key-${backup.address.slice(0, 8)}.json`, 'application/json');
      await savedGate(pw);
      gate(lockup(), el('h1', {}, 'Opening your mailbox'), st.node, msg);
      try { await enter(check, { name: as, onStep: st.tell }); } catch (err) { st.node.hidden = true; msg.textContent = explain(err); $('#gate').firstElementChild.append(btn('Try again', () => location.reload(), 'main full')); }
    } catch (err) { go.disabled = false; st.node.hidden = true; msg.textContent = explain(err); }
  } }, el('label', { class: 'field' }, el('span', {}, 'Your name'), name, el('small', {}, 'People you write to see it. You can change it later.')), newPw(), stayBox(), msg, go);
  gate(lockup(), el('h1', {}, 'Make your mailbox'), f, st.node, el('p', { class: 'small' }, 'Your browser will save a backup file. Keep it and your password: nobody, including us, can get a lost mailbox back.'), linkBtn('Back', welcome));
}
function unlockGate(box, { file = false } = {}) {
  const msg = el('p', { class: 'bad small', role: 'alert' }), go = el('button', { type: 'submit', class: 'btn main full' }, 'Open my mail'), pf = pwField('Password', 'un-pw', 'current-password'), st = steps();
  const pass = !file && keptPasskey(box.address), byFace = async () => {
    msg.textContent = ''; quick.disabled = true; let w;
    try { w = await openPasskey(box.address); } catch { quick.disabled = false; msg.textContent = 'That didn\'t work. Try again, or type your password.'; return; }
    try { await enter(w, { onStep: st.tell }); } catch (err) { quick.disabled = false; st.node.hidden = true; msg.textContent = explain(err); }
  }, quick = pass ? btn('Open with face, finger or device code', byFace, 'main full', 'face') : null;
  if (pass) go.classList.remove('main'); else pf.querySelector('input').setAttribute('autofocus', '');
  const f = el('form', { class: 'stack', onsubmit: async (e) => {
    e.preventDefault(); go.disabled = true; go.textContent = 'Opening…'; msg.textContent = '';
    try {
      const w = await vault.decryptBackup(box, $('#un-pw').value);
      if (w.purpose !== 'mailbox') { vault.wipeWallet(w); throw new Error(COINS); }
      const gone = prefs.deleted;
      if (file && (!storedBox() || storedBox().address === gone)) ls.set(KEYBOX, JSON.stringify(box));
      prefs.stay = $('#stay').checked; delete prefs.deleted; savePrefs();
      await enter(w, { onStep: st.tell });
    } catch (err) { go.disabled = false; go.textContent = 'Open my mail'; st.node.hidden = true; msg.textContent = explain(err); $('#un-pw')?.select(); }
  } }, pf, stayBox(), msg, go);
  gate(lockup(), el('h1', {}, 'Welcome back'), el('p', {}, el('span', {}, 'Mailbox'), ' ', el('span', { class: 'mono' }, `${box.address.slice(0, 8)}…${box.address.slice(-6)}`)), quick, quick ? el('p', { class: 'or small' }, 'or type your password') : null, f, st.node, el('div', { class: 'row wrap', style: 'gap:1.2rem' }, linkBtn('Use a different mailbox', () => openGate()), linkBtn('Try it with pretend people', runDemo)));
}
/** The text in a photo of a square code, or ''. Tried at a few sizes, because phone photos are huge. */
async function codeInPhoto(file) {
  let b; try { b = await createImageBitmap(file); } catch { return ''; }
  for (const max of [1200, 1800, 800, 2600]) {
    const k = Math.min(1, max / Math.max(b.width, b.height)), c = el('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(b, 0, 0, c.width, c.height);
    const d = x.getImageData(0, 0, c.width, c.height), q = jsQR(d.data, d.width, d.height); if (q?.data) return q.data;
    await new Promise((r) => setTimeout(r));
  }
  return '';
}
/** Codes from "Add your phone" are links to this page with the locked mailbox after the #. */
const lockedIn = (t) => { const m = /#open=([^&\s]+)/.exec(t); try { return m ? decodeURIComponent(m[1]) : t; } catch { return t; } };
function openGate(given = '') {
  const msg = el('p', { class: 'bad small', role: 'alert' }), t = el('textarea', { rows: 3, placeholder: 'BRCMBOX1:…', 'aria-label': 'Paper code' });
  const read = (text) => {
    msg.textContent = '';
    try {
      const id = vault.identifyInput(lockedIn(text));
      if (id.wallet) { vault.wipeWallet(id.wallet); throw new Error('That is an unlocked key. BRC Mail opens only a mailbox backup made by BRC Post or BRC Mail.'); }
      if (id.kind !== 'vault-backup' || id.backup.type !== vault.MAILBOX_TYPE) throw new Error(COINS);
      unlockGate(id.backup, { file: true });
    } catch (e) { msg.textContent = explain(e); }
  };
  const choose = (accept, fn) => { const p = $('#pick-one'); p.accept = accept; p.onchange = async () => { const x = p.files[0]; p.value = ''; p.accept = ''; msg.textContent = ''; if (x) await fn(x); }; p.click(); };
  const photo = async (x) => { msg.textContent = 'Looking for the code…'; const s = await codeInPhoto(x); if (s) read(s); else msg.textContent = 'There is no square code in that photo. On your computer, open Settings, choose Add your phone, and photograph the code it shows.'; };
  const pick = () => choose('.json,application/json', async (x) => { if (/^image\//.test(x.type)) await photo(x); else if (x.size < 60000) read(await x.text()); else msg.textContent = ERR.file; });
  gate(lockup(), el('h1', {}, 'Open your mailbox'), el('p', {}, 'Choose the backup file you saved (brc-mailbox-key-….json). It works for mailboxes made in BRC Post too.'), btn('Choose the backup file', pick, 'main full', 'file'), btn('Take a photo of the code on your computer', () => choose('image/*', photo), 'full', 'dev'), msg,
    el('p', { class: 'small' }, 'On a phone? Open BRC Mail on your computer, then Settings, then Add your phone. Point your phone\'s camera at the code.'),
    el('details', {}, el('summary', {}, 'Paste or type the paper code instead'), el('div', { class: 'stack', style: 'margin-top:.7rem' }, t, btn('Continue', () => read(t.value), 'sm'))), el('div', { class: 'row', style: 'gap:1.2rem' }, linkBtn('Make a new mailbox', makeGate), linkBtn('Back', welcome)));
  if (given) read(given);
}
const hooks = () => ({ onChange: changed, onNew: arrived });
async function enter(w, { name = '', onStep = () => {} } = {}) {
  if (!(await holdTab(w.address))) { vault.wipeWallet(w); otherTab(w.address); return; }
  try {
    let store;
    try { store = await IdbStore.open(w); } catch { throw new Error('This browser is blocking storage, so mail can\'t be kept here. Private windows often do that.'); }
    const m = new Mail({ wallet: w, store, relays: RELAYS, net: webNet, mine: makeStamp, ...hooks() });
    m.deviceName = deviceName();
    if (!(await m.open())) {
      try { await m.join({ name, onStep }); } catch (e) {
        if (e.code !== 'devices' || !(await ask('Already open on 5 devices', 'Sign out all of them and use only this one? Mail kept on them stays there, but they get nothing new.', 'Use only this one'))) throw e;
        await m.join({ name, onStep, replace: true });
      }
    }
    if (prefs.stay) keepSignedIn(w).catch(() => {}); else forgetKept();
    wallet = w; M = m; demo = false; await m.start();
  } catch (e) { release?.(); throw e; }
  navigator.storage?.persist?.().catch(() => {});
  if (prefs.notify) pushOn().catch(() => {});
  namesFromPost();
  showApp(); goHash();
  passkeyHere().then((y) => { S.canFace = y; if (y && M) changed('self'); });
}
/** Names given to mailboxes in BRC Post are used here too. */
function namesFromPost() {
  try { for (const p of JSON.parse(ls.get('brc-post:people') || '[]')) if (isAddress(p?.a) && p.a !== M.me && !M.contact(p.a) && clean(p.n, 30)) M.contacts.set(p.a, { a: p.a, state: 'none', name: clean(p.n, 30), their: '', since: Date.now() }); } catch { /* none saved */ }
}
async function runDemo() {
  gate(lockup(), el('h1', {}, 'Setting up practice mode'), el('p', {}, 'Making real keys and real stamps for a few pretend people. Nothing leaves this page.'), el('div', { class: 'stamp' }, el('i', { style: 'width:30%' })));
  await new Promise((r) => setTimeout(r, 60));
  try { const m = await startDemo({ mine: makeStamp, hooks: hooks() }); M = m; demo = true; wallet = m.wallet; showApp(); } catch (e) { console.error(e); gate(lockup(), el('h1', {}, 'That didn\'t work'), el('p', {}, explain(e)), btn('Back', welcome)); }
}
/** Two tabs would trip over each other's keys, so one tab holds the mailbox at a time. */
function holdTab(a, steal = false) {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise((ok) => {
    navigator.locks.request('brc-mail:' + a, steal ? { steal: true } : { ifAvailable: true }, (l) => {
      if (!l) { ok(false); return undefined; }
      return new Promise((r) => { release = r; ok(true); });
    }).catch(() => { if (!M || demo) return; const old = M; M = null; old.stop(); old.saving.finally(() => old.store.close?.()); closeSheets(); gate(lockup(), el('h1', {}, 'Your mail moved to another tab'), btn('Use it here instead', () => location.reload(), 'main')); });
  });
}
function otherTab(a) { gate(lockup(), el('h1', {}, 'Already open in another tab'), el('p', {}, 'Your mail can be open in one tab at a time.'), btn('Use it here instead', async () => { await holdTab(a, true); await new Promise((r) => setTimeout(r, 300)); location.reload(); }, 'main')); }
function deviceName() {
  const u = navigator.userAgent, has = (l) => (l.find(([re]) => re.test(u)) || [0, ''])[1];
  return [has([[/Edg\//, 'Edge'], [/Firefox\//, 'Firefox'], [/Chrome\//, 'Chrome'], [/Safari\//, 'Safari']]), has([[/iPhone|iPad/, 'iPhone or iPad'], [/Android/, 'Android'], [/Mac/, 'Mac'], [/Windows/, 'Windows'], [/Linux/, 'Linux']])].filter(Boolean).join(', ');
}
async function lock() {
  if (!M) return;
  flushDraft(); S.recHold?.();
  const m = M; M = null; closeSheets(); closeMenu(); m.stop(); await m.saving; m.store.close?.();
  if (!demo) vault.wipeWallet(wallet);
  wallet = null; release?.(); prefs.stay = false; savePrefs(); await forgetKept(); stopVoice(); clearUrls(); letterOpen.clear(); wordsOpen.clear(); unfolded.clear(); $('#say').textContent = ''; forgetLinks(); $('#paper')?.remove();
  for (const id of ['nav', 'list', 'pane', 'tabs']) $('#' + id).replaceChildren();
  Object.assign(S, { conv: null, page: null, compose: null, q: '', nav: 'inbox', files: [], reply: null, edit: null }); compNode = null; paneKey = '';
  document.title = 'BRC Mail'; welcome();
}
