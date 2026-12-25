// BRC Post page logic. All work happens here, in the browser; the page has no
// network access (see the Content-Security-Policy in index.html).

import * as vault from './vault-core.js';
import * as seal from './seal-core.js';
import * as stamp from './stamp-core.js';
import * as drand from './drand-core.js';
import * as giveaway from './giveaway-core.js';
import * as chain from './chain-core.js';
import * as known from './known-core.js';
import * as pass from './pass-core.js';
import qrcode from 'qrcode-generator';
import { sha256 } from '@noble/hashes/sha2';
import { createI18n } from './i18n.js';
import zh from './zh.json';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

// ---------------------------------------------------------------------------
// Small DOM helpers. User-supplied text is only ever set with textContent.
// ---------------------------------------------------------------------------

// A file's own name is shown exactly as it is, in any language (the 中文 switch skips translate="no").
function showName(node, name) {
  const span = document.createElement('span');
  span.textContent = name;
  span.translate = false;
  node.replaceChildren(span);
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null) node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return node;
}

function say(id, text, tone = 'info') {
  const m = $(id);
  m.textContent = text || '';
  if (text) m.dataset.tone = tone; else delete m.dataset.tone;
}

const ICONS = {
  good: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle class="check-ring" pathLength="1" cx="12" cy="12" r="9" transform="rotate(-90 12 12)"/><path class="check-draw" pathLength="1" d="m8 12.5 2.7 2.7L16.5 9.5"/></svg>',
  bad: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>',
  warn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4 2.8 19.5h18.4L12 4Z"/><path d="M12 10v4M12 17h.01"/></svg>',
};

function verdict(tone, title, ...body) {
  const head = el('div', { class: 'verdict-title' });
  head.innerHTML = ICONS[tone]; // fixed icon markup only, never user text
  head.append(el('span', { text: title }));
  const v = el('div', { class: 'verdict', 'data-tone': tone, role: 'status' }, head, ...body);
  v.classList.add(tone === 'bad' ? 'anim-shake' : 'anim-in');
  return v;
}

/** Restart an entrance animation on an element that is being shown again. */
function play(node, ...classes) {
  const cls = classes.length ? classes : ['anim-in'];
  node.classList.remove(...cls);
  void node.offsetWidth; // reflow, so the animation runs again
  node.classList.add(...cls);
}

/** The small 3x3 address picture, the same in every BRC Works tool (known-core.js addressPicture). */
function paintIdenticon(node, address) {
  node.replaceChildren();
  if (!address) { node.classList.add('empty'); node.style.background = ''; return; }
  node.classList.remove('empty');
  for (const colour of known.addressPicture(address).colors) {
    const cell = document.createElement('i');
    cell.style.background = colour;
    node.append(cell);
  }
}

function kv(rows) {
  return el('dl', { class: 'kv' }, rows.map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', {}, v))));
}

function addressNode(address) {
  const name = nameFor(address);
  const fake = lookalikeNote(address);
  return el('span', {}, el('span', { class: 'mono', text: address }), name ? el('span', { text: `  (${name})` }) : null,
    fake ? el('span', { class: 'bad-text lookalike', text: ` ${fake}` }) : null);
}

// ---------------------------------------------------------------------------
// Mailbox state. BRC Post holds only a mailbox: a key for letters and signing,
// which never holds coins. Coin keys are refused outright (see readWalletText).
// The unlocked key lives only in memory and is wiped when the mailbox locks.
// If the person chooses, this device remembers the LOCKED backup (the same
// password-locked file they downloaded), so next time only the password is needed.
// (The code calls the key `wallet` because it is the same kind of Ed25519 key.)
// ---------------------------------------------------------------------------

let wallet = null;          // { privateKey, address }: the open mailbox
let testWallets = null;     // { alice, bob } while trying the page out
let pendingBackup = null;   // a locked mailbox backup waiting for its password
let loadGen = 0;            // bumps on cancel/lock so a slow unlock can't load afterwards
let replacing = null;       // the remembered mailbox a new mailbox would take the place of
let openBackup = null;      // the locked backup of the open mailbox (for Save backup file)
let afterUnlock = null;     // what to do once the mailbox opens (a pasted letter)
let pane = 'auto';          // which part of the mailbox panel shows: auto | create | load
let backupNudge = false;    // just created: Save backup file is the main button until pressed

function randomWallet() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  const w = vault.walletFromPrivateKeyHex(vault.bytesToHex(b));
  b.fill(0);
  return w;
}

// Addresses BRC Post recognises by name come from src/official.js (shared with BRC Pulse).
// An address that imitates one of them is refused for sealing and flagged everywhere else.
function lookalikeNote(address) {
  const o = known.lookalikeOf(address);
  return o ? `Careful: this address looks like the ${o.name} (${o.address.slice(0, 6)}…${o.address.slice(-6)}), but it isn't. Someone may be imitating it. Compare every character.` : '';
}

// Opened inside another page (a frame), or by another window: that page could watch the
// keyboard or rewire buttons, so real wallets aren't loaded here. Test wallets still work.
const EMBEDDED = (() => { try { return window.top !== window.self || !!window.opener; } catch { return true; } })();

const STORE = 'brc-post:mailbox';
/** The locked mailbox backup remembered on this device, if any. Only a mailbox backup is accepted. */
function loadStored() {
  if (EMBEDDED) return null;
  try {
    const t = localStorage.getItem(STORE);
    if (!t || t.length > 20000) return null;
    if (!/"type"\s*:\s*"brc-vault-mailbox-key"/.test(t) || /privateKey/i.test(t)) return null;
    const id = vault.identifyInput(t);
    if (id.wallet) vault.wipeWallet(id.wallet);
    if (id.kind === 'vault-backup' && id.backup.type === vault.MAILBOX_TYPE) return id.backup;
  } catch { /* unreadable or storage blocked */ }
  return null;
}
let stored = loadStored();
// Another tab may have changed the remembered mailbox. Before replacing or forgetting what's
// stored, save any mailbox there that this tab doesn't know about, so none is lost unsaved.
const savedAddrs = new Set(); // mailboxes whose locked backup the person already has from this page
function keepUnknownStored() {
  const disk = loadStored();
  if (disk && !savedAddrs.has(disk.address)) saveBackupFile(disk);
}
function remember(backup) {
  if (EMBEDDED || !backup || backup.type !== vault.MAILBOX_TYPE) return false;
  keepUnknownStored();
  savedAddrs.add(backup.address); // made here (file saved) or opened from its file
  try { localStorage.setItem(STORE, JSON.stringify(backup)); stored = backup; return true; } catch { return false; }
}
function forgetStored() {
  keepUnknownStored();
  try { localStorage.removeItem(STORE); } catch { /* storage blocked */ }
  stored = null;
}
window.addEventListener('storage', (e) => {
  if (e.key !== STORE && e.key !== null) return;
  stored = loadStored();
  if (typeof renderWallet === 'function') renderWallet();
});
const backupName = (b) => `brc-mailbox-key-${b.address.slice(0, 8)}.json`;
function saveBackupFile(backup) {
  savedAddrs.add(backup.address);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2) + '\n'], { type: 'application/json' }));
  a.download = backupName(backup);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
// People you know: mailboxes with the names you gave them, on this device only. Names are only ever shown
// as text. An official address keeps its own name, and a saved name never hides a look-alike warning.
const PEOPLE = 'brc-post:people';
const cleanName = (n) => String(n || '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '').replace(/\s+/g, ' ').trim().slice(0, 30);
function loadPeople() {
  if (EMBEDDED) return [];
  try {
    const v = JSON.parse(localStorage.getItem(PEOPLE) || '[]');
    return (Array.isArray(v) ? v : []).filter((p) => p && /^[0-9a-f]{64}$/.test(p.a) && cleanName(p.n)).slice(0, 100).map((p) => ({ a: p.a, n: cleanName(p.n) }));
  } catch { return []; }
}
let people = loadPeople();
function savePeople() { try { people.length ? localStorage.setItem(PEOPLE, JSON.stringify(people)) : localStorage.removeItem(PEOPLE); return true; } catch { return false; } }
function personName(address) { const p = people.find((x) => x.a === address); return p ? p.n : ''; }
const shareLink = (address) => `https://brc-post.github.io/#to=${address}`;

function nameFor(address) {
  const o = known.officialFor(address);
  if (o) return o.name;
  if (testWallets) {
    if (address === testWallets.alice.address) return 'test mailbox Alice';
    if (address === testWallets.bob.address) return 'test mailbox Bob';
  }
  if (wallet && !testWallets && address === wallet.address) return 'your mailbox';
  // In quotes, so a name you gave never reads like one of BRC Post's own.
  const mine = personName(address);
  return mine ? `“${mine}”` : '';
}

function forgetEverything() {
  if (testWallets) { vault.wipeWallet(testWallets.alice); vault.wipeWallet(testWallets.bob); }
  else if (wallet) vault.wipeWallet(wallet);
  wallet = null;
  testWallets = null;
  pendingBackup = null;
  openBackup = null;
  backupNudge = false;
}

const shortAddr = (a) => `${a.slice(0, 4)} ${a.slice(4, 8)} … ${a.slice(-8, -4)} ${a.slice(-4)}`;

function mailboxMode() {
  return testWallets ? 'test' : wallet ? 'open' : stored ? 'locked' : 'none';
}

function renderWallet() {
  if (!wallet) { $('#share-qr').hidden = true; $('#share-qr').replaceChildren(); $('#btn-share-qr').setAttribute('aria-expanded', 'false'); }
  const mode = mailboxMode();
  const card = $('#wallet');
  const title = $('#wallet-title');
  const sub = $('#wallet-sub');
  card.dataset.state = mode;
  if ((mode === 'open' || mode === 'test') && pane !== 'auto') pane = 'auto';
  $('#mb-none').hidden = !(mode === 'none' && pane === 'auto');
  $('#mb-create').hidden = pane !== 'create';
  $('#mb-locked').hidden = !(mode === 'locked' && pane === 'auto');
  $('#mb-open').hidden = !(mode === 'open' || mode === 'test');
  $('#loader').hidden = pane !== 'load';
  $('#share-box').hidden = mode !== 'open';
  $('#btn-backup').hidden = mode !== 'open' || !openBackup;
  $('#btn-backup').classList.toggle('btn-primary', backupNudge);
  $('#btn-backup').classList.toggle('btn-secondary', !backupNudge);
  $('#btn-link').hidden = !wallet;
  $('#btn-forget').textContent = mode === 'test' ? 'Stop testing' : stored && openBackup && stored.address === wallet?.address ? 'Lock' : 'Close mailbox';
  $('#who').hidden = !testWallets;
  $('#seal-quick').hidden = !testWallets;
  $('#st-test-lock').hidden = !testWallets;
  $('#sign-quick').hidden = !testWallets;
  const testName = testWallets ? (wallet === testWallets.alice ? 'Alice' : 'Bob') : '';
  const shown = wallet ? wallet.address : stored ? stored.address : '';
  if (mode === 'none') {
    title.textContent = 'No mailbox yet';
    sub.textContent = 'A mailbox lets people send you sealed letters that only you can open.';
  } else if (mode === 'locked') {
    title.textContent = 'Your mailbox is locked';
    sub.replaceChildren(el('span', { class: 'mono', text: shortAddr(stored.address) }));
  } else {
    title.textContent = testWallets ? `Acting as test mailbox ${testName}` : 'Your mailbox is open';
    sub.replaceChildren(el('span', { class: 'mono', text: wallet.address }));
  }
  if (mode === 'open') $('#share-url').textContent = shareLink(wallet.address);
  // Every mailbox chip on the page shows the same thing.
  for (const node of $$('[data-idc]')) paintIdenticon(node, shown);
  for (const node of $$('[data-wallet-name]')) node.textContent = mode === 'none' ? 'Get a mailbox' : mode === 'test' ? `Test mailbox ${testName}` : 'Your mailbox';
  for (const node of $$('[data-wallet-sub]')) {
    if (mode === 'none') node.textContent = 'To receive sealed letters';
    else if (mode === 'locked') node.textContent = 'Locked';
    else node.replaceChildren(el('span', { class: 'mono', text: shortAddr(wallet.address) }));
  }
  for (const node of $$('[data-wallet-act]')) node.textContent = mode === 'none' ? 'Get' : mode === 'locked' ? 'Unlock' : 'Open';
  for (const node of $$('[data-wallet-short]')) node.textContent = mode === 'none' ? 'Mailbox' : mode === 'locked' ? 'Locked' : testWallets ? testName : `${wallet.address.slice(0, 4)}…${wallet.address.slice(-4)}`;
  for (const b of $$('#who button')) b.setAttribute('aria-pressed', String(!!testWallets && testWallets[b.dataset.who] === wallet));
  const canSign = !!wallet;
  const wrap = $('#seal-sign-wrap');
  $('#seal-sign').disabled = !canSign;
  if (!canSign) $('#seal-sign').checked = false;
  wrap.setAttribute('aria-disabled', String(!canSign));
  $('#seal-sign-label').textContent = canSign
    ? `Sign it with my mailbox so they know it's from me (${wallet.address.slice(0, 10)}…${wallet.address.slice(-4)}).`
    : "Sign it so they know it's from me. Open your mailbox to use this.";
}

/** A quick pulse on the wallet chips, so a change of wallet is noticed. */
function flashWallet() {
  for (const node of $$('.wallet-chip, .wallet-mini')) play(node, 'flash');
}

// ---------------------------------------------------------------------------
// Wallet sheet: slides up from the bottom on phones, a centred card on desktop.
// ---------------------------------------------------------------------------

const sheet = $('#wallet-sheet');
let sheetReturn = null;

let slide = 0;   // which closing slide is running; opening again cancels it
function openSheet() {
  if (sheet.open) {
    // Opened again while it is still sliding away: keep it. (It used to finish closing, so the tap did nothing.)
    if (sheet.classList.contains('closing')) { slide++; sheet.classList.remove('closing'); }
    return;
  }
  sheetReturn = document.activeElement;
  sheet.classList.remove('closing');
  sheet.showModal();
}

function closeSheet() {
  if (!sheet.open || sheet.classList.contains('closing')) return;
  const mine = ++slide;
  const finish = () => {
    if (mine !== slide) return;
    slide++;
    sheet.classList.remove('closing');
    sheet.close();
    if (sheetReturn && sheetReturn.isConnected) sheetReturn.focus({ preventScroll: true });
  };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { finish(); return; }
  sheet.classList.add('closing');
  sheet.addEventListener('animationend', finish, { once: true });
  setTimeout(finish, 400); // in case animationend never fires
}

for (const b of $$('[data-wallet]')) b.addEventListener('click', openSheet);
$('#btn-sheet-close').addEventListener('click', closeSheet);
sheet.addEventListener('close', () => { afterUnlock = null; removeAsked = false; replacing = null; if (!wallet) say('#unlock-msg', ''); });
$('#btn-sheet-done').addEventListener('click', closeSheet);
sheet.addEventListener('cancel', (e) => { e.preventDefault(); closeSheet(); });
// A tap on the dimmed backdrop closes it. The dialog box itself is the backdrop's hit target, but it
// is also the target of a click that starts in a field and ends outside (selecting a password to
// retype it) and of a click on the card's own scrollbar. So it closes only when the press began and
// ended outside the card. And while a password or code is being typed, a tap outside (often just to
// put a phone's keyboard away) never throws it away: Cancel or × still close.
const outsideSheet = (e) => {
  const r = sheet.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
};
const typingInSheet = () => (pane === 'create' || pane === 'load') && ['#new-password', '#new-confirm', '#wallet-password', '#wallet-paste'].some((sel) => $(sel).value);
let pressOutside = false;
sheet.addEventListener('pointerdown', (e) => { pressOutside = e.target === sheet && outsideSheet(e); });
sheet.addEventListener('click', (e) => {
  const close = pressOutside && e.target === sheet && outsideSheet(e) && !typingInSheet();
  pressOutside = false;
  if (close) closeSheet();
});

$('#btn-test').addEventListener('click', () => {
  forgetEverything();
  testWallets = { alice: randomWallet(), bob: randomWallet() };
  wallet = testWallets.alice;
  pane = 'auto';
  renderWallet();
  flashWallet();
});

for (const b of $$('#who button')) {
  b.addEventListener('click', () => {
    if (!testWallets) return;
    wallet = testWallets[b.dataset.who];
    renderWallet();
    flashWallet();
  });
}

/** Lock: wipe the open mailbox from memory. A remembered mailbox stays, locked. */
function lockMailbox() {
  forgetEverything();
  stopLinking();
  clearLoader();
  clearSecretsFromPage();
  afterUnlock = null;
  pane = 'auto';
  say('#backup-msg', '');
  renderWallet();
}
$('#btn-forget').addEventListener('click', lockMailbox);

function realKeysOff() {
  if (!EMBEDDED) return false;
  $('#frame-warning').hidden = false;
  play($('#frame-warning'), 'anim-shake');
  return true;
}

function setPane(p) {
  pane = p;
  renderWallet();
  if (p === 'create') $('#new-password').focus();
  if (p === 'load') $('#wallet-file').focus();
  if (p === 'auto' && mailboxMode() === 'locked') $('#unlock-password').focus();
}

$('#btn-load').addEventListener('click', () => { if (!realKeysOff()) { clearLoader(); setPane('load'); } });
$('#btn-other').addEventListener('click', () => { if (!realKeysOff()) { clearLoader(); setPane('load'); } });
$('#btn-load-cancel').addEventListener('click', () => { clearLoader(); setPane('auto'); });
$('#btn-paste-code').addEventListener('click', () => { $('#paste-field').hidden = false; $('#btn-paste-code').hidden = true; $('#wallet-paste').focus(); });

function clearLoader() {
  loadGen++;
  $('#wallet-paste').value = '';
  $('#wallet-password').value = '';
  $('#wallet-file').value = '';
  $('#password-field').hidden = true;
  $('#load-remember-wrap').hidden = true;
  $('#paste-field').hidden = true;
  $('#btn-paste-code').hidden = false;
  pendingBackup = null;
  say('#load-msg', '');
}

// --- Create a mailbox, right here: a fresh key, locked with a password at once.
function updateCreate() {
  const pw = $('#new-password').value;
  const confirm = $('#new-confirm').value;
  const problems = vault.passwordProblems(pw, confirm);
  if (!pw && !confirm) say('#new-hint', `At least ${vault.MIN_PASSWORD_LENGTH} characters. A short sentence you'll remember works well.`, 'info');
  else if (problems.length) say('#new-hint', problems[0], pw.length >= vault.MIN_PASSWORD_LENGTH ? 'warn' : 'info');
  else say('#new-hint', 'Passwords match.', 'good');
  $('#btn-create-go').disabled = creating || problems.length > 0 || !$('#new-understand').checked;
  const old = replacing && stored && stored.address === replacing.address ? replacing : null;
  $('#create-replace').hidden = !old;
  if (old) {
    say('#create-replace', $('#new-remember').checked
      ? `Your new mailbox takes the place of ${shortAddr(old.address)} on this device. That one isn't deleted: when you press Create, its locked backup, ${backupName(old)}, is saved to your downloads too. If you remember its password later, open it with I already have a mailbox.`
      : `This device keeps remembering ${shortAddr(old.address)}.`, 'info');
  }
}
let creating = false;
['#new-password', '#new-confirm'].forEach((sel) => $(sel).addEventListener('input', updateCreate));
$('#new-understand').addEventListener('change', updateCreate);
$('#new-confirm').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !$('#btn-create-go').disabled) $('#btn-create-go').click(); });
function clearCreate() {
  $('#new-password').value = '';
  $('#new-confirm').value = '';
  $('#new-understand').checked = false;
  say('#create-msg', '');
  updateCreate();
}
$('#btn-create').addEventListener('click', () => { if (!realKeysOff()) { replacing = null; clearCreate(); setPane('create'); } });
// Locked out (or just want a fresh one)? Make a new mailbox from the locked screen. Nothing is
// thrown away: the old mailbox's locked backup is saved to downloads first (it is the same file
// made when it was created), so it can still be opened later if its password comes back.
$('#btn-new-instead').addEventListener('click', () => {
  if (realKeysOff() || !stored || unlocking) return;
  loadGen++;
  removeAsked = false;
  replacing = stored;
  say('#unlock-msg', '');
  clearCreate();
  setPane('create');
});
$('#new-remember').addEventListener('change', updateCreate);
$('#btn-create-cancel').addEventListener('click', () => { loadGen++; replacing = null; clearCreate(); setPane('auto'); });

$('#btn-create-go').addEventListener('click', async () => {
  if (creating || realKeysOff()) return;
  const pw = $('#new-password').value;
  if (vault.passwordProblems(pw, $('#new-confirm').value).length || !$('#new-understand').checked) return;
  creating = true;
  updateCreate();
  const gen = loadGen;
  const keep = $('#new-remember').checked;
  say('#create-msg', 'Making your mailbox. This takes a few seconds on purpose: it makes password guessing slow.', 'info');
  await new Promise((r) => setTimeout(r, 30)); // let the message paint before the slow part
  let w = null;
  try {
    w = vault.newWallet();
    const backup = await vault.encryptWallet(w, pw, { purpose: 'mailbox' });
    const check = await vault.decryptBackup(backup, pw);
    const same = check.address === w.address && check.purpose === 'mailbox';
    vault.wipeWallet(check);
    if (!same) throw new Error('Self-check failed. No mailbox was made.');
    if (gen !== loadGen) return; // cancelled meanwhile
    // The old mailbox this one takes the place of is saved first, as the create screen said.
    if (keep && replacing && stored && stored.address === replacing.address) saveBackupFile(stored);
    saveBackupFile(backup);
    const remembered = keep && remember(backup);
    replacing = null;
    useWallet(w, { backup, keepOpen: true });
    w = null; // now the open mailbox
    clearCreate();
    backupNudge = true;
    renderWallet();
    say('#backup-msg', `Your mailbox is ready. Its backup file, ${backupName(backup)}, should be in your downloads. Don't see it? Press Save backup file now. ${remembered ? "Keep the file somewhere safe: it's how you get back in on another device, or if this browser is cleared." : "This device won't remember your mailbox, so that file is the only way back in."}`, remembered ? 'good' : 'warn');
  } catch (e) {
    if (gen === loadGen) say('#create-msg', e.message, 'bad');
  } finally {
    if (w) vault.wipeWallet(w);
    creating = false;
    updateCreate();
  }
});

// --- Unlock the mailbox this device remembers.
let unlocking = false;
$('#btn-unlock').addEventListener('click', async () => {
  removeAsked = false;
  if (unlocking || !stored || realKeysOff()) return;
  const pw = $('#unlock-password').value;
  if (!pw) { say('#unlock-msg', 'Type your mailbox password.', 'bad'); return; }
  unlocking = true;
  $('#btn-unlock').disabled = true;
  const gen = loadGen;
  const backup = stored;
  say('#unlock-msg', 'Unlocking. This takes a few seconds…', 'info');
  try {
    const w = await vault.unlockAny(backup, pw);
    if (gen !== loadGen || stored !== backup) { vault.wipeWallet(w); return; }
    if (w.purpose !== 'mailbox') { vault.wipeWallet(w); throw new Error(COIN_BACKUP); }
    $('#unlock-password').value = '';
    say('#unlock-msg', '');
    useWallet(w, { backup });
  } catch (e) {
    if (gen === loadGen) { say('#unlock-msg', /password|decrypt|authenticat/i.test(e.message) ? "That password didn't open your mailbox. Try again." : e.message, 'bad'); play($('#unlock-msg'), 'anim-shake'); }
  } finally {
    unlocking = false;
    $('#btn-unlock').disabled = false;
  }
});
$('#unlock-password').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btn-unlock').click(); });

// --- Remove the remembered mailbox from this device (a second press confirms).
let removeAsked = false;
let removeAddr = null;
$('#btn-remove').addEventListener('click', () => {
  if (removeAsked && (!stored || stored.address !== removeAddr)) removeAsked = false; // changed meanwhile: ask again
  if (!removeAsked) {
    removeAsked = true;
    removeAddr = stored ? stored.address : null;
    if (stored) saveBackupFile(stored);
    say('#unlock-msg', `Remove this mailbox from this device? First, check your downloads for ${stored ? backupName(stored) : 'its backup file'}: it's the locked backup, and you'll need it with the password to open this mailbox again. Then press Remove from this device again. The names of people you know are removed too.`, 'warn');
    return;
  }
  removeAsked = false;
  lockMailbox();
  forgetStored();
  people = []; savePeople(); renderPeople();   // who you write to goes with the mailbox
  say('#unlock-msg', '');
  renderWallet();
});

$('#btn-backup').addEventListener('click', () => {
  if (!openBackup) return;
  saveBackupFile(openBackup);
  backupNudge = false;
  renderWallet();
  say('#backup-msg', `Saved ${backupName(openBackup)} to your downloads. It is locked with your password; keep a copy somewhere safe.`, 'good');
});

$('#btn-share').addEventListener('click', async () => {
  if (!wallet || testWallets) return;
  const url = shareLink(wallet.address);
  if (navigator.share) {
    try { await navigator.share({ title: 'Write to my BRC Post mailbox', text: 'Write me a sealed letter that only I can open:', url }); return; } catch { /* closed the share sheet */ return; }
  }
  $('[data-copy="share-url"]').click();
});

/** After forgetting a wallet, remove anything on screen that came from it. */
function clearSecretsFromPage() {
  $('#sign-out').hidden = true;
  $('#sign-block').textContent = '';
  $('#open-out').replaceChildren();
  hideWordsLetter(); clearWordsOut();
  say('#sign-msg', ''); say('#open-msg', '');
}

const NOT_A_MAILBOX_KEY = "This isn't a mailbox backup. A mailbox backup is the brc-mailbox-key-….json file saved when the mailbox was made, or its printed paper code starting BRCMBOX1.";
const COIN_KEY = "That's a key that can hold coins. BRC Post never takes those: no wallet files, private keys or recovery words, so nobody can talk you into pasting one here. It wasn't kept. To prove a coin address, use Add my signature → My coin address. To open letters, use your mailbox.";
const HEX64_NOT_KEY = "That's 64 letters and numbers: an address and a private key both look like that, so BRC Post takes neither. If that's your mailbox address: it's public, and it lets people write to you. To open your mailbox here, choose its backup file, named brc-mailbox-key-….json. Nothing you pasted was kept.";
const COIN_BACKUP = "That's a BRC Vault backup of a coin wallet. BRC Post never opens keys that can hold coins. Use a mailbox instead: press Create my mailbox.";

/** Only a locked mailbox key gets through. Anything that can hold coins is refused and wiped. */
async function readWalletText(text) {
  say('#load-msg', '');
  if (EMBEDDED) throw new Error('BRC Post is open inside another page, so real keys are turned off. Open it in its own tab.');
  // Look at the text before parsing anything: only something that names itself a mailbox key
  // gets parsed. A pasted coin key is refused here, without ever being turned into a key.
  const flat = String(text).replace(/[\u200B-\u200D\u2060\uFEFF\u00AD\s]/g, '').toUpperCase();
  const named = /["\u201C\u201D]TYPE["\u201C\u201D]:["\u201C\u201D]BRC-VAULT-MAILBOX-KEY["\u201C\u201D]/.test(flat);
  if (!named && !flat.startsWith('BRCMBOX1')) {
    $('#wallet-paste').value = '';
    if (/BRC-VAULT-BACKUP|^BRCVAULT1/.test(flat)) throw new Error(COIN_BACKUP);
    if (/^(0X)?[0-9A-F]{64}$/.test(flat)) throw new Error(HEX64_NOT_KEY);
    if (/BROWSERCOIN-WALLET|PRIVATEKEY|^BRCKEY1/.test(flat) || /^\s*([a-z]+\s+){11,}[a-z]+\s*$/i.test(String(text))) throw new Error(COIN_KEY);
    throw new Error(NOT_A_MAILBOX_KEY);
  }
  let id;
  try { id = vault.identifyInput(text); } catch { throw new Error(NOT_A_MAILBOX_KEY); }
  if (id.kind === 'vault-backup' && id.backup.type === vault.MAILBOX_TYPE) {
    pendingBackup = id.backup;
    $('#password-field').hidden = false;
    $('#load-remember-wrap').hidden = false;
    const other = stored && stored.address !== id.backup.address;
    $('#load-remember').checked = !other;
    $('#load-remember-text').textContent = other
      ? `This device remembers mailbox ${shortAddr(stored.address)}. Tick to remember this one instead (that one's locked backup file downloads first: keep it).`
      : 'Remember my mailbox on this device, so next time I only type my password. Not on a shared or public computer.';
    $('#wallet-password').focus();
    say('#load-msg', `Mailbox ${shortAddr(id.backup.address)} found. Type its password, then press Unlock.`, 'info');
    return null;
  }
  if (id.wallet) vault.wipeWallet(id.wallet);
  $('#wallet-paste').value = '';
  throw new Error(id.kind === 'vault-backup' ? COIN_BACKUP : COIN_KEY);
}

function useWallet(w, { backup = null, keepOpen = false } = {}) {
  const keep = w;
  forgetEverything();
  wallet = keep;
  openBackup = backup;
  clearSecretsFromPage();
  clearLoader();
  pane = 'auto';
  removeAsked = false;
  say('#backup-msg', '');
  renderWallet();
  flashWallet();
  if (!keepOpen) closeSheet();
  if (afterUnlock) { const next = afterUnlock; afterUnlock = null; next(); }
}

// Ticking "remember this one instead" saves the mailbox it replaces first, while the person is looking.
$('#load-remember').addEventListener('change', () => {
  if ($('#load-remember').checked && stored && pendingBackup && stored.address !== pendingBackup.address) saveBackupFile(stored);
});

$('#btn-load-go').addEventListener('click', async () => {
  const btn = $('#btn-load-go');
  btn.disabled = true;
  const gen = loadGen;
  try {
    if (pendingBackup) {
      const pw = $('#wallet-password').value;
      if (!pw) { say('#load-msg', 'Enter the backup password.', 'bad'); return; }
      say('#load-msg', 'Unlocking. This takes a few seconds…', 'info');
      let w;
      try { w = await vault.unlockAny(pendingBackup, pw); } catch (e) { throw new Error(/password|decrypt|authenticat/i.test(e.message) ? "That password didn't open this mailbox. Try again." : e.message); }
      if (gen !== loadGen) { vault.wipeWallet(w); return; } // cancelled while unlocking
      if (w.purpose !== 'mailbox') { vault.wipeWallet(w); throw new Error(COIN_BACKUP); }
      const backup = pendingBackup;
      if ($('#load-remember').checked) {
        remember(backup);
      }
      useWallet(w, { backup });
      return;
    }
    const text = $('#wallet-paste').value;
    if (!text.trim()) { say('#load-msg', 'Choose your mailbox backup file first.', 'bad'); return; }
    const r = await readWalletText(text);
    if (r) useWallet(r.wallet);
  } catch (e) {
    if (gen === loadGen) say('#load-msg', e.message, 'bad');
  } finally {
    btn.disabled = false;
  }
});

async function loadFile(file) {
  if (!file) return;
  if (file.size > vault.MAX_INPUT_LENGTH) { say('#load-msg', 'This file is far too large to be a mailbox backup.', 'bad'); return; }
  try {
    const text = await file.text();
    $('#wallet-paste').value = '';
    const r = await readWalletText(text);
    if (r) useWallet(r.wallet);
  } catch (e) {
    say('#load-msg', e.message, 'bad');
  }
}

// Editing the pasted text starts over: a pending password or confirmation
// belonged to the old text.
$('#wallet-paste').addEventListener('input', () => {
  if (!pendingBackup) return;
  const keep = $('#wallet-paste').value;
  clearLoader();
  $('#wallet-paste').value = keep;
});

$('#wallet-file').addEventListener('change', (e) => loadFile(e.target.files && e.target.files[0]));
const drop = $('#drop');
for (const ev of ['dragenter', 'dragover']) drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('is-over'); });
for (const ev of ['dragleave', 'drop']) drop.addEventListener(ev, () => drop.classList.remove('is-over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); loadFile(e.dataTransfer.files && e.dataTransfer.files[0]); });
$('#wallet-password').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#btn-load-go').click(); });

// ---------------------------------------------------------------------------
// Screens. Each one has its own #address, so the phone's back gesture works.
// ---------------------------------------------------------------------------

const SCREENS = { words: '#p-words', home: '#s-home', sign: '#p-sign', seal: '#p-seal', postmark: '#p-stamp', received: '#s-received', verify: '#p-verify', open: '#p-open', check: '#p-check', inbox: '#p-inbox' };
const PARENT = { words: 'home', sign: 'home', seal: 'home', postmark: 'home', received: 'home', verify: 'received', open: 'received', check: 'received', inbox: 'received' };
const ALIASES = { stamp: 'postmark', '': 'home' };
const depth = (name) => (name === 'home' ? 0 : PARENT[name] === 'home' ? 1 : 2);
let current = null;

function show(name) {
  if (!SCREENS[name]) name = 'home';
  const prev = current;
  if (prev === name) return;
  current = name;
  // An opened words letter doesn't stay on the page once you leave it.
  if (prev === 'words') hideWordsLetter();
  for (const [n, sel] of Object.entries(SCREENS)) $(sel).hidden = n !== name;
  const screen = $(SCREENS[name]);
  document.body.classList.remove('intro', 'returning');
  if (prev === null) {
    // First screen of the visit. On the home screen, the logo draws itself.
    if (name === 'home') { document.body.classList.add('intro'); $('#hero-mark').classList.add('play'); }
  } else {
    screen.classList.remove('enter-fwd', 'enter-back');
    void screen.offsetWidth;
    screen.classList.add(depth(name) >= depth(prev) ? 'enter-fwd' : 'enter-back');
    if (name === 'home') document.body.classList.add('returning');
    window.scrollTo(0, 0);
    // Move focus to the new screen's title, for keyboards and screen readers.
    const h = screen.querySelector('h2') || screen;
    h.focus({ preventScroll: true });
  }
  document.title = name === 'home' ? 'BRC Post' : `${screen.querySelector('h2').textContent} · BRC Post`;
}

// Inside an embedded viewer (for example a preview frame) the page may not be allowed to change its
// own address. Then Post keeps its own back history instead of the browser's.
let canUseHistory = true;
const memoryBack = [];

/** Go to a screen, adding a history entry so Back (and the phone's back gesture) return here. */
function go(name) {
  if (current === name) return;
  if (canUseHistory) {
    try { history.pushState({ brcPost: true }, '', '#' + name); readHash(); return; } catch { canUseHistory = false; }
  }
  memoryBack.push(current);
  show(name);
}

function goBack() {
  if (canUseHistory && history.state && history.state.brcPost) { history.back(); return; }
  if (memoryBack.length) { show(memoryBack.pop()); return; }
  const parent = PARENT[current] || 'home';
  if (canUseHistory) {
    try { history.replaceState(null, '', '#' + parent); readHash(); return; } catch { canUseHistory = false; }
  }
  show(parent);
}

for (const b of $$('[data-back]')) b.addEventListener('click', goBack);
for (const a of $$('a[href^="#"]')) {
  a.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
    e.preventDefault();
    go(a.dataset.go || a.getAttribute('href').slice(1) || 'home');
  });
}

// Routes, including links from BRC Pulse: #to=<address> opens Post with the address filled in.
// A link like #to=<address> (from BRC Pulse) fills in the Post address, but only when the page
// first opens, only into an empty box, and never inside another page. Later changes to the
// address bar are ignored, so another window can't quietly swap the address while you write.
let firstRoute = true;
function readHash() {
  const initial = firstRoute;
  firstRoute = false;
  let h = '';
  try { h = decodeURIComponent(location.hash.replace(/^#/, '')); } catch { show('home'); return; }
  const to = h.match(/(?:^|&)to=([0-9a-fA-F]{64})(?:&|$)/);
  if (to) {
    const addr = to[1].toLowerCase();
    show('seal');
    try { history.replaceState(null, '', '#seal'); } catch { /* inside a viewer that can't change the address */ }
    if (EMBEDDED) { say('#seal-msg', 'A link tried to fill in the address, but BRC Post is open inside another page, so it was ignored. Paste the address yourself.', 'warn'); return; }
    const current = $('#seal-to').value.trim().toLowerCase();
    // A link fills an empty box, on opening or later (a mailbox link opened in this tab). It never
    // silently replaces an address you are already writing to: that needs your press.
    if (!current || current === addr) {
      sealToTrusted = addr;
      $('#seal-to').value = addr;
      $('#seal-to').dispatchEvent(new Event('input'));
      say('#seal-msg', 'Writing to the mailbox from your link. Check the picture next to the address matches the one they showed you.', 'info');
      $('#seal-text').focus({ preventScroll: true });
    } else {
      pendingLinkTo = addr;
      $('#btn-use-link').hidden = false;
      $('#btn-use-link').textContent = `Write to ${addr.slice(0, 6)}…${addr.slice(-4)} instead`;
      say('#seal-msg', `A mailbox link for ${addr.slice(0, 6)}…${addr.slice(-4)} was opened, but you're already writing to someone else. Nothing was changed.`, 'warn');
    }
    if (!initial) play($('#seal-msg'), 'anim-in');
    return;
  }
  const carried = h.match(/^(letter|words|signed)=([A-Za-z0-9_-]+)$/);
  if (carried) {
    // The letter leaves the address bar (and this tab's history entry) as soon as it is read.
    try { history.replaceState(null, '', carried[1] === 'words' ? '#words' : carried[1] === 'signed' ? '#verify' : '#open'); } catch { /* inside a viewer that can't change the address */ }
    openCarried(carried[1], carried[2]);
    return;
  }
  const key = h.split('&')[0];
  show(ALIASES[key] ?? (SCREENS[key] ? key : 'home'));
}
let pendingLinkTo = '';
$('#btn-use-link').addEventListener('click', () => {
  if (!pendingLinkTo) return;
  sealToTrusted = pendingLinkTo;
  $('#seal-to').value = pendingLinkTo;
  pendingLinkTo = '';
  $('#btn-use-link').hidden = true;
  $('#seal-to').dispatchEvent(new Event('input'));
  say('#seal-msg', 'Now writing to the mailbox from the link. Check the picture matches the one they showed you.', 'info');
});
window.addEventListener('hashchange', readHash);
window.addEventListener('popstate', readHash);

// ---------------------------------------------------------------------------
// I received something: paste it, and it goes to the right place.
// ---------------------------------------------------------------------------

/** Twelve or more plain words: recovery words, which hold coins. (A short sentence is not flagged.) */
const looksLikeRecoveryWords = (t) => vault.looksLikeWords(t) && String(t).trim().split(/[\s,.;:()]+/).filter((w) => /^[a-z]+$/i.test(w)).length >= 12;

/** Open a sealed letter now if the mailbox is open; otherwise ask to unlock, then open it. */
function openPastedLetter() {
  if (wallet) { $('#btn-open').click(); return; }
  if (realKeysOff()) { say('#open-msg', 'BRC Post is open inside another page, so real mailboxes are turned off. Open it in its own tab to read this letter.', 'bad'); return; }
  {
    afterUnlock = () => { go('open'); $('#btn-open').click(); };
    say('#open-msg', stored ? 'This is a sealed letter. Unlock your mailbox to open it.' : 'This is a sealed letter. Open your mailbox to read it.', 'info');
    pane = 'auto';
    renderWallet();
    openSheet();
    if (stored) $('#unlock-password').focus();
  }
}

/** Paste anything BRC Post makes, and it goes to the right place. Returns false if it wasn't recognised. */
function routePaste(text, msgSel) {
  const t = text || '';
  const trimmed = t.trim();
  if (!trimmed) { say(msgSel, ''); return true; }
  const flat = trimmed.replace(/[​-‍⁠﻿­\s]/g, '');
  const link = trimmed.match(/(?:^|brc-post\.github\.io\/?)#(?:[^#\s]*&)?to=([0-9a-fA-F]{64})(?:&|\s|$)/);
  const carry = pass.readCarryLink(trimmed);
  if (carry) {
    openCarried(carry.kind, carry.code, true);
  } else if (/BEGIN BRC WORDS LETTER/i.test(t)) {
    try { showWordsLetter(pass.parseWordsLetter(t), true); } catch (e) { say(msgSel, e.message, 'bad'); return false; }
  } else if (/BEGIN BRC SIGNED MESSAGE|BEGIN BRC CHAIN SIGNED MESSAGE/i.test(t)) {
    $('#verify-text').value = t;
    go('verify');
    $('#btn-verify').click();
  } else if (/BEGIN BRC SEALED NOTE/i.test(t)) {
    $('#open-text').value = t;
    go('open');
    openPastedLetter();
  } else if (/BEGIN BRC STAMP RECEIPT/i.test(t)) {
    $('#st-cmp-receipt').value = t;
    go('check');
    runCompare();
    if (!cmpFp) say('#st-cmp-msg', 'This is a postmark receipt. Choose the file it belongs to, to check they match.', 'info');
  } else if (link) {
    // Someone's mailbox link: start a letter to them.
    const to = link[1].toLowerCase();
    const current = $('#seal-to').value.trim().toLowerCase();
    go('seal');
    if (current && current !== to) {
      say('#seal-msg', `That link is for mailbox ${to.slice(0, 6)}…${to.slice(-4)}, but you're already writing to someone else. To write to the link's mailbox, clear the Seal to box and paste the link again.`, 'warn');
    } else {
      sealToTrusted = to;
      $('#seal-to').value = to;
      $('#seal-to').dispatchEvent(new Event('input'));
      say('#seal-msg', 'Writing to the mailbox from that link. Check the picture next to the address matches the one they showed you.', 'info');
    }
    $('#seal-text').focus();
  } else if (/"type"\s*:\s*"brc-vault-mailbox-key"/i.test(t) || /^BRCMBOX1/i.test(flat)) {
    // A mailbox backup: open it in the mailbox panel, where it asks for the password.
    say(msgSel, '');
    if (realKeysOff()) { say(msgSel, 'BRC Post is open inside another page, so real mailboxes are turned off. Open it in its own tab.', 'bad'); return true; }
    if (msgSel !== '#load-msg') { pane = 'load'; clearLoader(); renderWallet(); openSheet(); }
    readWalletText(t).catch((e) => say('#load-msg', e.message, 'bad'));
    return true;
  } else if (/^(0x)?[0-9a-f]{64}$/i.test(flat)) {
    say(msgSel, "That's 64 letters and numbers: a mailbox address, which is public. To write to it, use Seal a letter. If it's a private key, don't paste it anywhere: BRC Post never needs one. It was cleared.", 'info');
    return true;
  } else if (/BROWSERCOIN-WALLET|PRIVATEKEY|^BRCKEY1|"type"\s*:\s*"brc-vault-backup"|^BRCVAULT1/i.test(flat) || looksLikeRecoveryWords(t)) {
    say(msgSel, COIN_KEY, 'bad');
    return false;
  } else {
    say(msgSel, "This doesn't look like something from BRC Post. Copy the whole block, from -----BEGIN to -----END, or a whole mailbox link.", 'bad');
    return false;
  }
  say(msgSel, '');
  return true;
}
function wirePasteBox(boxSel, msgSel) {
  const box = $(boxSel);
  let timer = 0;
  const run = () => { const ok = routePaste(box.value, msgSel); if (ok || /BROWSERCOIN-WALLET|PRIVATEKEY|BRCKEY1|brc-vault-backup|BRCVAULT1/i.test(box.value) || looksLikeRecoveryWords(box.value)) box.value = ''; };
  box.addEventListener('paste', () => setTimeout(run, 0));
  box.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 700); });
}
wirePasteBox('#rx-text', '#rx-msg');
wirePasteBox('#home-paste', '#home-msg');

// ---------------------------------------------------------------------------
// Sign
// ---------------------------------------------------------------------------

const today = () => new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const FILLS = {
  mine: () => `This address is mine. Signed on ${today()}.`,
  discord: () => `I'm ____ on the BrowserCoin Discord. Signed on ${today()}.`,
  pool: () => `This is my payout address for ____ pool. Signed on ${today()}.`,
};
for (const chip of $$('[data-fill]')) {
  chip.addEventListener('click', () => {
    $('#sign-text').value = FILLS[chip.dataset.fill]();
    updateSignCount();
    $('#sign-text').focus();
  });
}

function updateSignCount() {
  const n = seal.normalizeMessage($('#sign-text').value).length;
  const c = $('#sign-count');
  c.textContent = n ? `${n.toLocaleString('en-US')} / ${seal.MAX_SIGNED_CHARS.toLocaleString('en-US')}` : '';
  if (n > seal.MAX_SIGNED_CHARS) c.dataset.over = ''; else delete c.dataset.over;
}
$('#sign-text').addEventListener('input', updateSignCount);

// Who will see the signature: anyone (posted publicly), or one person (sealed to their address).
let signMode = 'public';
const PRIVACY = {
  public: ['Public and permanent. ', "Signing links this address to what you write, for good. Anyone can then look up its balance and payments. Use an address that holds little, or choose One person."],
  private: ['Only they can check it. ', 'Your signature is sealed inside a letter to their address and tied to them, so nobody else sees it or your address. They could still show others that you wrote it to them, so choose someone you trust.'],
};
function renderSignMode() {
  for (const b of $$('#sign-mode button')) b.setAttribute('aria-checked', String(b.dataset.mode === signMode));
  const note = $('#sign-privacy');
  note.dataset.mode = signMode;
  note.replaceChildren(el('strong', { text: PRIVACY[signMode][0] }), PRIVACY[signMode][1]);
  $('#sign-private').hidden = signMode !== 'private';
  $('#sign-out').hidden = true;
  say('#sign-msg', '');
  renderSignAs();
}
for (const b of $$('#sign-mode button')) b.addEventListener('click', () => { signMode = b.dataset.mode; renderSignMode(); });
$('#sign-mode').addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  e.preventDefault();
  signMode = signMode === 'public' ? 'private' : 'public';
  renderSignMode();
  $(`#sign-mode [data-mode="${signMode}"]`).focus();
});
for (const chip of $$('[data-sign-to]')) chip.addEventListener('click', () => { if (testWallets) $('#sign-to').value = testWallets[chip.dataset.signTo].address; });

// Sign as: my coin address (on the chain, no key here) or my mailbox (instant).
let signAs = 'chain';
let scSig = null;        // the chain signature waiting for its lock
let linking = null;      // { mailbox } while the message is a mailbox link
const AS_NOTE = {
  chain: ['No key needed here. ', 'You lock a tiny amount in the official app with a phrase made from your message. Your key signs that lock inside the app, and the chain becomes your signature. Check it on BRC Pulse once the lock is in a block.'],
  mailbox: ['Signed by your mailbox. ', 'Instant, and no coins involved. It proves your mailbox wrote it; link your mailbox to your coin address once, on the chain, so people know whose mailbox it is.'],
};
function renderSignAs() {
  for (const b of $$('#sign-as button')) b.setAttribute('aria-checked', String(b.dataset.as === signAs));
  const note = $('#sign-as-note');
  note.dataset.mode = signAs;
  note.replaceChildren(el('strong', { text: AS_NOTE[signAs][0] }), AS_NOTE[signAs][1]);
  $('#sign-chain-part').hidden = signAs !== 'chain';
  $('#sign-mailbox-part').hidden = signAs !== 'mailbox';
  $('#btn-sign').textContent = signAs === 'chain' ? 'Make the phrase' : signMode === 'private' ? 'Sign and seal for them' : 'Sign with my mailbox';
  resetChainSig();
}
function resetChainSig() {
  scSig = null;
  $('#sc-recipe').hidden = true;
  $('#sc-lockid').value = '';
  tidyScLockId();
  say('#sc-msg', '');
}
function setSignAs(as) {
  if (signAs === as) return;
  signAs = as;
  if (as !== 'chain') { stopLinking(); stopCommit(); }
  $('#sign-out').hidden = true;
  say('#sign-msg', '');
  renderSignAs();
}
for (const b of $$('#sign-as button')) b.addEventListener('click', () => setSignAs(b.dataset.as));
$('#sign-as').addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  e.preventDefault();
  setSignAs(signAs === 'chain' ? 'mailbox' : 'chain');
  $(`#sign-as [data-as="${signAs}"]`).focus();
});
for (const id of ['#sc-address', '#sign-text']) $(id).addEventListener('input', () => { if (scSig) { resetChainSig(); $('#sign-out').hidden = true; } });

function tidyScLockId() {
  const box = $('#sc-lockid'), out = $('#sc-lockid-status');
  const raw = box.value;
  const found = raw.replace(/\s+/g, '').match(/(?<![0-9a-fA-F])(?:0x)?([0-9a-fA-F]{64})(?![0-9a-fA-F])/);
  if (found && found[1].toLowerCase() !== raw) box.value = found[1].toLowerCase();
  delete out.dataset.over; delete out.dataset.good;
  const v = box.value.trim();
  if (!v) out.textContent = 'optional';
  else if (/^[0-9a-f]{64}$/.test(v)) { out.textContent = 'looks right'; out.dataset.good = ''; }
  else { out.textContent = 'not a Lock ID'; out.dataset.over = ''; }
}
$('#sc-lockid').addEventListener('input', () => { tidyScLockId(); $('#sign-out').hidden = true; });

// Linking a mailbox: the message is fixed, already signed by the mailbox.
function startLinking() {
  if (!wallet) return;
  stopCommit();
  linking = { mailbox: wallet.address };
  closeSheet();
  go('sign');
  signAs = 'chain';
  renderSignAs();
  $('#sc-link-note').hidden = false;
  $('#sc-link-mailbox').textContent = `${wallet.address.slice(0, 10)}…${wallet.address.slice(-4)}`;
  $('#sign-text').value = '';
  $('#sign-text').readOnly = true;
  $('#sign-text').placeholder = 'Enter your coin address above. The link message appears here.';
  $('#sign-fills').hidden = true;
  updateLinkText();
  $('#sc-address').focus();
}
function updateLinkText() {
  if (!linking) return;
  const a = $('#sc-address').value.trim();
  let text = '';
  try { if (a && wallet && wallet.address === linking.mailbox) text = chain.linkMessage(wallet, a); } catch { /* shown when making the phrase */ }
  $('#sign-text').value = text;
  updateSignCount();
}
function stopLinking() {
  if (!linking) return;
  linking = null;
  $('#sc-link-note').hidden = true;
  $('#sign-text').readOnly = false;
  $('#sign-text').value = '';
  $('#sign-text').placeholder = "I'm pb-hash on Discord. Today is Oct 31, 2026.";
  $('#sign-fills').hidden = false;
  updateSignCount();
}
$('#sc-address').addEventListener('input', updateLinkText);
function showScWho() {
  const a = $('#sc-address').value.replace(/\s+/g, '').toLowerCase().replace(/^0x/, '');
  const ok = /^[0-9a-f]{64}$/.test(a), off = ok ? known.officialFor(a) : null;
  paintIdenticon($('#sc-idc'), ok ? a : null);
  $('#sc-who').textContent = off ? `\u2713 ${off.name}` : '';
}
$('#sc-address').addEventListener('input', showScWho);
$('#btn-sign-another').addEventListener('click', () => {
  stopLinking(); stopCommit(); resetChainSig();
  $('#sign-out').hidden = true; $('#sign-pulse').hidden = true;
  $('#sign-text').value = ''; updateSignCount(); say('#sign-msg', '');
  $('[data-screen="sign"]').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  $('#sign-text').focus({ preventScroll: true });
});
$('#btn-sc-unlink').addEventListener('click', () => { stopLinking(); resetChainSig(); $('#sign-text').focus(); });
$('#btn-link').addEventListener('click', startLinking);

// Fixing the giveaway list before the draw: the message is fixed and read-only.
let committing = null;
function startCommit(message) {
  stopLinking();
  committing = message;
  go('sign');
  signAs = 'chain';
  renderSignAs();
  $('#sc-commit-note').hidden = false;
  $('#sign-text').value = message;
  $('#sign-text').readOnly = true;
  $('#sign-fills').hidden = true;
  updateSignCount();
  $('#sc-address').focus();
}
function stopCommit() {
  if (!committing) return;
  committing = null;
  $('#sc-commit-note').hidden = true;
  $('#sign-text').readOnly = false;
  $('#sign-text').value = '';
  $('#sign-fills').hidden = false;
  updateSignCount();
}
$('#btn-sc-uncommit').addEventListener('click', () => { stopCommit(); resetChainSig(); $('#sign-text').focus(); });

renderSignMode();

$('#btn-sign').addEventListener('click', () => {
  $('#sign-out').hidden = true;
  $('#sign-pulse').hidden = true;
  if (signAs === 'chain') { makeChainPhrase(); return; }
  if (!wallet) { say('#sign-msg', 'Open your mailbox, or use the test mailboxes, first. Or sign as your coin address, on the chain.', 'bad'); openSheet(); return; }
  try {
    const s = seal.signMessage(wallet, $('#sign-text').value);
    if (signMode === 'private') {
      if (!$('#sign-to').value.trim()) throw new Error('Paste the address of the person who will check it.');
      // A signed letter: the signature covers the recipient and this one letter, so it can't be
      // re-sealed to anyone else or passed off as written to someone else.
      const n = seal.sealNote($('#sign-to').value, s.message, wallet);
      if (n.to === wallet.address) throw new Error("That's your own address. Paste the address of the person who will check it.");
      $('#sign-to').value = n.to;
      const who = nameFor(n.to);
      $('#sign-block').textContent = n.armored;
      $('#sign-out-title').textContent = `Signed and sealed for ${who ? who.replace('test mailbox ', '') : `${n.to.slice(0, 6)}…${n.to.slice(-4)}`}`;
      $('#sign-out-sub').textContent = 'Send this whole block. Only they can open it and check your signature.';
      $('#btn-sign-copy').querySelector('.lbl').textContent = $('#btn-sign-copy').dataset.label = 'Copy the sealed letter';
    } else {
      $('#sign-block').textContent = s.armored;
      $('#sign-out-title').textContent = 'Signed by your mailbox';
      $('#sign-out-sub').textContent = 'Share this whole block. Anyone can check it.';
      $('#btn-sign-copy').querySelector('.lbl').textContent = $('#btn-sign-copy').dataset.label = 'Copy the signed message';
    }
    $('#sign-out').hidden = false;
    play($('#sign-out'));
    say('#sign-msg', '');
  } catch (e) {
    say('#sign-msg', e.message, 'bad');
  }
});

function makeChainPhrase() {
  resetChainSig();
  say('#sign-msg', '');
  try {
    if (linking && (!wallet || wallet.address !== linking.mailbox)) throw new Error('Your mailbox was closed. Open it again to link it.');
    if (linking) updateLinkText();
    const cs = chain.newChainSignature({ address: $('#sc-address').value, text: $('#sign-text').value });
    $('#sc-address').value = cs.address; showScWho();
    scSig = cs;
    $('#sc-amount').textContent = stamp.SUGGESTED_AMOUNT;
    $('#sc-owner-copy').textContent = cs.address;
    $('#sc-phrase').textContent = chain.chainPhrase(cs);
    const scriptHex = chain.chainScriptHex(cs);
    // The app's preview prints each push as "PUSH(32) <first 20 hex>…" (src/chain/scriptDisasm.ts).
    $('#sc-check').textContent = `PUSH(32) ${scriptHex.slice(4, 24)}…`;
    $('#sc-check-owner').textContent = `PUSH(32) ${cs.address.slice(0, 20)}…`;
    $('#sc-recipe').hidden = false;
    play($('#sc-recipe'));
    $('#sc-recipe').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  } catch (e) {
    say('#sign-msg', e.message, 'bad');
    play($('#sign-msg'), 'anim-shake');
  }
}

$('#btn-sc-done').addEventListener('click', () => {
  say('#sc-msg', '');
  if (!scSig) return;
  try {
    const text = chain.chainSignedText(scSig, { lockId: $('#sc-lockid').value.trim() || null });
    $('#sign-block').textContent = text;
    $('#sign-out-title').textContent = linking ? 'Mailbox link signed on the chain' : committing ? 'Giveaway list signed on the chain' : 'Signed on the chain';
    $('#sign-out-sub').textContent = linking
      ? 'Share this link with anyone who should write to you: BRC Post seals letters to your mailbox from it. Anyone can check it on BRC Pulse → Check it once the lock is in a block.'
      : 'Share this whole block. Anyone can check it on BRC Pulse → Check it once the lock is in a block, usually within a few minutes.';
    $('#btn-sign-copy').querySelector('.lbl').textContent = $('#btn-sign-copy').dataset.label = linking ? 'Copy the mailbox link' : 'Copy the signed message';
    $('#sign-pulse').href = pulseCheckUrl(text);
    $('#sign-pulse').hidden = false;
    $('#sign-out').hidden = false;
    play($('#sign-out'));
    $('#sign-out').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  } catch (e) {
    say('#sc-msg', e.message, 'bad');
  }
});

// ---------------------------------------------------------------------------
// Verify
// ---------------------------------------------------------------------------

const PULSE_STAMPS = 'https://pb-hash.github.io/brc-pulse/#stamp';
const pulseCheckUrl = (text) => `https://pb-hash.github.io/brc-pulse/#check=${encodeURIComponent(String(text).trim())}`;

/** A chain-signed message: everything that can be checked offline, and where to check the rest. */
function showChainSigned(text, out) {
  let p;
  try { p = chain.parseChainSigned(text); } catch (e) { say('#verify-msg', e.message, 'bad'); play($('#verify-msg'), 'anim-shake'); return; }
  const where = el('p', {}, 'BRC Post works offline, so it can\'t look at the chain. To finish the check, ',
    el('a', { href: pulseCheckUrl(text), target: '_blank', rel: 'noopener noreferrer', text: 'check it on BRC Pulse' }), ': it finds the lock and checks the address made it.');
  const rows = [['Claims to be signed by', addressNode(p.address)], ['Message', el('div', { class: 'message-box', text: p.message })]];
  if (p.lockId) rows.push(['Lock ID', el('span', { class: 'mono', text: `${p.lockId.slice(0, 16)}…` })]);
  if (p.link && !p.link.valid) {
    out.append(verdict('bad', 'Not a valid mailbox link', el('p', { text: p.link.reason }), kv([['Claims to be', addressNode(p.address)]])));
    return;
  }
  if (p.link) {
    out.append(verdict('warn', "A mailbox link: only the mailbox's side is checked here", el('p', { text: 'The mailbox\'s own signature checks out. Whether the coin address really made this link is not checked yet: anyone can write this block for any coin address. Until BRC Pulse finds the coin address\'s own lock, treat it as a claim.' }), where,
      kv([['Coin address', addressNode(p.link.coin)], ['Mailbox', addressNode(p.link.mailbox)]])));
    return;
  }
  out.append(verdict('warn', 'Not checked yet: it needs BRC Pulse',
    el('p', { text: 'Anyone can write a block like this for any address. It only counts once BRC Pulse finds the lock and confirms that address made it.' }),
    p.hidden ? el('p', { text: 'It also contains invisible or direction-changing characters, so it may not read the way it looks.' }) : null, where, kv(rows)));
}

$('#btn-verify').addEventListener('click', () => {
  const out = $('#verify-out');
  out.replaceChildren();
  say('#verify-msg', '');
  const text = $('#verify-text').value;
  if (!text.trim()) { say('#verify-msg', 'Paste a signed message first.', 'bad'); return; }
  if (chain.looksChainSigned(text)) { showChainSigned(text, out); return; }
  let v;
  try { v = seal.verifySigned(text); } catch (e) { say('#verify-msg', e.message, 'bad'); play($('#verify-msg'), 'anim-shake'); return; }
  if (v.valid && v.hidden) {
    out.append(verdict('warn', 'Valid signature, but the message has hidden characters',
      el('p', { text: 'It contains invisible or direction-changing characters, so it may not read the way it looks. Ask the signer for a plain version.' }),
      kv([['Signed by', addressNode(v.address)], ['Message', el('div', { class: 'message-box', text: v.message })]])));
  } else if (v.valid) {
    out.append(verdict('good', 'Valid signature',
      el('p', { text: 'This exact message was signed by the key that controls this address. It is usually a mailbox: check for a mailbox link to see whose.' }),
      kv([['Signed by', addressNode(v.address)], ['Message', el('div', { class: 'message-box', text: v.message })]])));
  } else {
    out.append(verdict('bad', 'Not valid',
      el('p', { text: v.reason }),
      kv([['Claims to be', addressNode(v.address)]])));
  }
});

// ---------------------------------------------------------------------------
// Seal
// ---------------------------------------------------------------------------

for (const chip of $$('[data-to]')) {
  chip.addEventListener('click', () => {
    if (!testWallets) return;
    $('#seal-to').value = testWallets[chip.dataset.to].address;
  });
}

function updateSealCount() {
  const n = new TextEncoder().encode(seal.normalizeMessage($('#seal-text').value)).length;
  const c = $('#seal-count');
  c.textContent = n ? `${n.toLocaleString('en-US')} / ${seal.MAX_SEALED_BYTES.toLocaleString('en-US')} bytes` : '';
  if (n > seal.MAX_SEALED_BYTES) c.dataset.over = ''; else delete c.dataset.over;
}
$('#seal-text').addEventListener('input', updateSealCount);

// A letter can only be opened by a BRC Post mailbox. A bare 64-character address could just as well be a
// coin address, and a letter sealed to one can never be read. So a bare address must come from a mailbox
// link (or be a known mailbox), or the writer confirms it is a mailbox before sealing.
let sealToTrusted = '';   // an address that came from a mailbox link
function mailboxKnown(a) {
  if (!a) return false;
  if (a === sealToTrusted || personName(a)) return true;
  const o = known.officialFor(a);
  if (o && o.role === 'mailbox') return true;
  if (testWallets && (a === testWallets.alice.address || a === testWallets.bob.address)) return true;
  return !!(wallet && a === wallet.address) || !!(stored && a === stored.address);
}

/** The seal-to box takes an address or a pasted mailbox link. Returns the address to seal to. */
function readSealTo() {
  const raw = $('#seal-to').value;
  if (!chain.looksChainSigned(raw)) {
    let a = null;
    try { a = seal.parseAddress(raw); } catch { /* sealing explains a bad address */ }
    const fake = a ? lookalikeNote(a) : '';
    if (fake) throw new Error(fake);
    const o = a ? known.officialFor(a) : null;
    $('#seal-link-ok-wrap').hidden = true;
    if (o && o.role !== 'mailbox') { $('#seal-mbx-ok-wrap').hidden = true; throw new Error(`That's the ${o.name}, a coin address, not a mailbox. Nobody could ever open a letter sealed to it.`); }
    const sure = mailboxKnown(a);
    $('#seal-mbx-ok-wrap').hidden = !a || sure;
    say('#seal-to-note', o ? `Sealing to the ${o.name}.` : a && sure && a === sealToTrusted ? 'From their mailbox link.' : '', 'info');
    return raw;
  }
  const p = chain.parseChainSigned(raw);
  if (!p.link) throw new Error("That's a message signed on the chain, not a mailbox link. Paste their mailbox link, or their mailbox address.");
  if (!p.link.valid) throw new Error(`That mailbox link isn't valid. ${p.link.reason}`);
  const fake = lookalikeNote(p.link.mailbox) || lookalikeNote(p.link.coin);
  if (fake) throw new Error(fake);
  $('#seal-link-ok-wrap').hidden = false;
  $('#seal-mbx-ok-wrap').hidden = true;
  say('#seal-to-note', `A link to the mailbox of coin address ${p.link.coin.slice(0, 10)}…${p.link.coin.slice(-4)}. Only the mailbox's side can be checked here. Check the link on BRC Pulse → Check it first: anyone can write a link that names someone else's coin address.`, 'warn');
  return p.link.mailbox;
}
function renderSealWho() {
  let a = null;
  try { a = chain.looksChainSigned($('#seal-to').value) ? null : seal.parseAddress($('#seal-to').value); } catch { a = null; }
  const who = $('#seal-to-who');
  who.hidden = !a;
  if (!a) return;
  paintIdenticon(who.querySelector('.idc'), a);
  const name = nameFor(a);
  who.querySelector('.who-text').textContent = `${a.slice(0, 6)}…${a.slice(-6)}${name ? ` · ${name.replace('test mailbox ', 'test mailbox ')}` : ''}`;
}
$('#seal-to').addEventListener('input', () => {
  // Their mailbox link pasted straight into the box: keep just the address, and remember it came from a link.
  const m = $('#seal-to').value.trim().match(/^(?:https?:\/\/)?brc-post\.github\.io\/?#(?:[^#\s]*&)?to=([0-9a-fA-F]{64})(?:&\S*)?$/);
  if (m) { sealToTrusted = m[1].toLowerCase(); $('#seal-to').value = sealToTrusted; }
});
$('#seal-to').addEventListener('input', () => { $('#seal-link-ok').checked = false; $('#seal-mbx-ok').checked = false; renderSealWho(); setTimeout(renderPeople, 0); try { readSealTo(); } catch (e) { $('#seal-link-ok-wrap').hidden = true; say('#seal-to-note', e.message, 'bad'); } });

$('#seal-mbx-ok').addEventListener('change', renderPeople);
$('#btn-seal').addEventListener('click', () => {
  $('#seal-out').hidden = true;
  say('#seal-msg', '');
  if (sealMode === 'words') { lockWithWords(); return; }
  try {
    const signIt = $('#seal-sign').checked && !!wallet;
    const to = readSealTo();
    if (chain.looksChainSigned($('#seal-to').value) && !$('#seal-link-ok').checked) throw new Error('Check the mailbox link on BRC Pulse → Check it first, then tick the box. An unchecked link could send this letter to someone pretending to be them.');
    if (!chain.looksChainSigned($('#seal-to').value) && !mailboxKnown(seal.parseAddress(to)) && !$('#seal-mbx-ok').checked) throw new Error("Is this a BRC Post mailbox? Only a mailbox can open letters, and a coin address looks exactly the same. Tick the box if they gave you this as their mailbox, or tap Ask for their mailbox.");
    const n = seal.sealNote(to, $('#seal-text').value, signIt ? wallet : null);
    if (!chain.looksChainSigned($('#seal-to').value)) $('#seal-to').value = n.to;
    $('#seal-block').textContent = n.armored;
    const who = nameFor(n.to);
    $('#seal-out-title').textContent = `Sealed to ${who ? who.replace('test mailbox ', '') : `${n.to.slice(0, 6)}…${n.to.slice(-4)}`}${n.signed ? ', signed by your mailbox' : ', anonymous'}`;
    const len = $('#seal-len');
    if (n.length > seal.DISCORD_LIMIT) {
      len.dataset.tone = 'warn';
      len.textContent = `${n.length.toLocaleString('en-US')} characters: too long for one Discord message (limit 2,000). Shorten the letter, or send the block as a .txt file.`;
    } else {
      len.dataset.tone = 'info';
      len.textContent = `${n.length.toLocaleString('en-US')} characters. Fits in one Discord message.`;
    }
    $('#btn-seal-send').hidden = !navigator.share;
    sealLink = pass.sealedToLink(n.armored);
    // BRC Mail, same mailboxes: it carries the sealed letter and sends it once the writer presses Send there.
    $('#seal-mail').href = `https://brc-post.github.io/mail/#to=${n.to}&${sealLink.split('#')[1]}`;
    $('#seal-out').hidden = false;
    renderPeople();
    play($('#seal-out'), 'anim-in', 'play');
  } catch (e) {
    say('#seal-msg', e.message, 'bad');
    play($('#seal-msg'), 'anim-shake');
  }
});

// Asking someone for their mailbox: a friendly message to send them.
const ASK_TEXT = "I'd like to send you a private letter that only you can open. Get a free BRC Post mailbox in a few seconds at https://brc-post.github.io (tap Get a mailbox), then send me your mailbox link.";
$('#btn-ask-mailbox').addEventListener('click', async () => {
  const b = $('#btn-ask-mailbox');
  if (navigator.share) { try { await navigator.share({ text: ASK_TEXT }); return; } catch { return; } }
  let ok = false;
  try { await navigator.clipboard.writeText(ASK_TEXT); ok = true; } catch { /* clipboard blocked */ }
  say('#seal-to-note', ok ? 'Copied a message asking for their mailbox link. Paste it to them in Discord, a text or email.' : `Send them this: ${ASK_TEXT}`, 'info');
  play(b, 'flash');
});

// On phones, hand the sealed letter to the share sheet (Messages, Discord, Mail…). Nothing is sent by this page.
$('#btn-seal-send').addEventListener('click', async () => {
  if (!sealLink) return;
  try { await navigator.share({ text: 'A sealed letter for you. Only your BRC Post mailbox can open it.', url: sealLink }); } catch { /* closed the share sheet */ }
});

// ---------------------------------------------------------------------------
// Open
// ---------------------------------------------------------------------------

$('#btn-open').addEventListener('click', () => {
  const out = $('#open-out');
  out.replaceChildren();
  say('#open-msg', '');
  const text = $('#open-text').value;
  if (!text.trim()) { say('#open-msg', 'Paste a sealed letter first.', 'bad'); return; }
  if (!wallet) { openPastedLetter(); return; }
  let o;
  try {
    o = seal.openNote(text, wallet);
  } catch (e) {
    let hint = '';
    try {
      const { to } = seal.parseSealed(text);
      const name = nameFor(to);
      if (testWallets && name) hint = ` It's for ${name.replace('test mailbox ', '')}: switch to ${name.replace('test mailbox ', '')} in your mailbox (top right).`;
      else if (wallet && !testWallets && to !== wallet.address) hint = ` It was sealed to ${to.slice(0, 6)}…${to.slice(-4)}, not to your mailbox (${wallet.address.slice(0, 6)}…${wallet.address.slice(-4)}). Only that mailbox can open it. If that's a coin address, nobody can: ask the sender to seal it to your mailbox link instead.`;
    } catch { /* the original error says enough */ }
    say('#open-msg', e.message + hint, 'bad');
    play($('#open-msg'), 'anim-shake');
    return;
  }
  let fromRow;
  let tone = 'good';
  let title = 'Opened';
  let lede = 'Only your mailbox could open this letter.';
  if (!o.signed) {
    fromRow = el('span', { text: "Anonymous. The sender didn't sign it, so it could be from anyone." });
  } else if (o.signatureValid) {
    fromRow = el('span', {}, addressNode(o.from), el('span', { class: 'ok-text', text: '  signature checked' }));
  } else {
    tone = 'warn';
    title = "Opened, but the sender's signature is wrong";
    lede = "Don't trust who this letter claims to be from.";
    fromRow = addressNode(o.from);
  }
  if (o.hidden && tone === 'good') {
    tone = 'warn';
    lede = 'Opened, but the letter contains invisible or direction-changing characters, so it may not read the way it looks.';
  }
  let rows = [['From', fromRow], ['Letter', el('div', { class: 'message-box', text: o.message })]];
  // Someone may have pasted a signed message into the letter. Signed messages are public and
  // can be copied, so show exactly which words are signed, and flag any words that aren't.
  const sb = o.message.indexOf('-----BEGIN BRC SIGNED MESSAGE-----');
  const se = o.message.indexOf('-----END BRC SIGNATURE-----');
  if (sb >= 0) {
    let inner;
    try { inner = seal.verifySigned(o.message); } catch (e) { inner = { valid: false, reason: e.message }; }
    const outside = se > sb ? (o.message.slice(0, sb) + '\n' + o.message.slice(se + '-----END BRC SIGNATURE-----'.length)).trim() : '';
    rows = [['From', fromRow]];
    if (inner.valid) {
      rows.push(['Signed by', el('span', {}, addressNode(inner.address), el('span', { class: 'ok-text', text: '  signature checked' }))]);
      rows.push(['Signed text', el('div', { class: 'signed-box', text: inner.message })]);
      rows.push(['Note', el('span', { text: "This signed message could have been copied from anywhere. It proves who wrote those words, not who sealed this letter or who it was meant for." })]);
    } else {
      rows.push(['Signature', el('span', { class: 'bad-text', text: `Not valid. ${inner.reason}` })]);
      rows.push(['Letter', el('div', { class: 'message-box', text: o.message })]);
      if (tone === 'good') tone = 'warn';
    }
    if (inner.valid && outside) {
      rows.push(['Not signed', el('div', { class: 'unsigned-box', text: outside })]);
      tone = 'warn';
      title = 'Opened, but part of it is not signed';
      lede = 'Only the signed text below is vouched for. The words in the red box were added by whoever sealed the letter, and could be from anyone.';
    }
  }
  if (chain.looksChainSigned(o.message)) {
    rows.push(['Careful', el('span', { class: 'bad-text', text: 'This letter contains a block "signed on the chain". It is not checked here: paste that block into BRC Pulse → Check it before trusting it.' })]);
    if (tone === 'good') tone = 'warn';
  }
  out.append(verdict(tone, title, el('p', { text: lede }), kv(rows)));
  // Signed by a mailbox: answer it, and give its owner a name.
  if (o.signed && o.signatureValid && !lookalikeNote(o.from) && o.from !== wallet.address) {
    const reply = el('button', { type: 'button', class: 'btn btn-secondary', id: 'btn-reply', text: 'Write back' });
    reply.addEventListener('click', () => {
      setSealMode('mailbox');
      const box = $('#seal-to'), now = box.value.trim().toLowerCase();
      if (now && now !== o.from && $('#seal-text').value.trim()) { go('seal'); say('#seal-msg', "You're already writing to someone else. Finish or clear that letter first.", 'warn'); return; }
      sealToTrusted = o.from; box.value = o.from; box.dispatchEvent(new Event('input')); $('#seal-out').hidden = true;
      if (wallet) $('#seal-sign').checked = true;
      go('seal'); say('#seal-msg', 'Writing back to the mailbox that signed the letter.', 'info'); $('#seal-text').focus();
    });
    out.append(el('div', { class: 'actions' }, reply));
  }
});

// ---------------------------------------------------------------------------
// Copy buttons, top bar
// ---------------------------------------------------------------------------

for (const b of $$('[data-copy]')) {
  b.addEventListener('click', async () => {
    const text = document.getElementById(b.dataset.copy).textContent;
    let ok = false;
    try { await navigator.clipboard.writeText(text); ok = true; } catch {
      const r = document.createRange();
      r.selectNodeContents(document.getElementById(b.dataset.copy));
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      ok = document.execCommand && document.execCommand('copy');
    }
    const lbl = b.querySelector('.lbl') || b;
    if (!b.dataset.label) b.dataset.label = lbl.textContent;
    clearTimeout(b._copyTimer);
    lbl.textContent = ok ? 'Copied' : 'Select and copy';
    if (ok) b.dataset.copied = ''; else delete b.dataset.copied;
    b._copyTimer = setTimeout(() => { lbl.textContent = b.dataset.label; delete b.dataset.copied; }, 1600);
  });
}

const topbar = $('#topbar');
addEventListener('scroll', () => topbar.classList.toggle('is-scrolled', scrollY > 4), { passive: true });

// ---------------------------------------------------------------------------
// Stamp
// ---------------------------------------------------------------------------

let stFile = null;      // { name, size, fingerprint }
let stStamp = null;     // the stamp made from it

/** SHA-256 of a file, read in 4 MB pieces so large files don't need to fit in memory at once. */
async function hashFile(file, onProgress) {
  const h = sha256.create();
  const CHUNK = 4 * 1024 * 1024;
  for (let off = 0; off < file.size; off += CHUNK) {
    h.update(new Uint8Array(await file.slice(off, off + CHUNK).arrayBuffer()));
    if (onProgress) onProgress(Math.min(1, (off + CHUNK) / file.size));
  }
  return vault.bytesToHex(h.digest());
}

const fmtBytes = (n) => n === 1 ? '1 byte' : n < 1024 ? `${n} bytes` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;
const extOf = (name) => { const m = /\.([A-Za-z0-9]{1,5})$/.exec(name || ''); return m ? m[1].toUpperCase() : 'FILE'; };

/** Show reading progress along the bottom of a drop zone. */
function dropState(drop, state, p = 0) {
  if (state) drop.dataset.state = state; else delete drop.dataset.state;
  drop.style.setProperty('--p', String(p));
}

function resetStampFrom(step) {
  if (step <= 2) { stStamp = null; $('#st-recipe').hidden = true; delete $('#st-step2').dataset.done; say('#st-make-msg', ''); }
  if (step <= 3) { $('#st-receipt-out').hidden = true; delete $('#st-step3').dataset.done; say('#st-receipt-msg', ''); }
}

let stReadGen = 0;
$('#st-file').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  const gen = ++stReadGen;
  resetStampFrom(2);
  stFile = null;
  delete $('#st-step1').dataset.done;
  const drop = $('#st-drop');
  if (!file) { dropState(drop, ''); return; }
  if (file.size > 2 * 1024 ** 3) { dropState(drop, ''); showName($('#st-file-title'), file.name); $('#st-file-sub').textContent = 'Files over 2 GB are too large to postmark here.'; return; }
  showName($('#st-file-title'), file.name);
  $('#st-file-sub').textContent = 'Reading…';
  dropState(drop, 'reading', 0);
  try {
    const fp = await hashFile(file, (f) => { if (gen === stReadGen) { $('#st-file-sub').textContent = `Reading… ${Math.round(f * 100)}%`; dropState(drop, 'reading', f); } });
    if (gen !== stReadGen) return; // another file was chosen meanwhile
    stFile = { name: file.name, size: file.size, fingerprint: fp };
    $('#st-file-sub').textContent = `${fmtBytes(file.size)} · fingerprint ${fp.slice(0, 16)}…`;
    $('#st-file-icon').textContent = extOf(file.name);
    dropState(drop, 'done', 1);
    $('#st-step1').dataset.done = '';
  } catch {
    if (gen !== stReadGen) return;
    dropState(drop, '');
    $('#st-file-sub').textContent = 'This file could not be read. Try again.';
  }
});

for (const id of ['#st-owner', '#st-after-height', '#st-after-hash', '#st-drand']) $(id).addEventListener('input', () => resetStampFrom(2));
$('#st-time').addEventListener('change', () => {
  resetStampFrom(2);
  if (!$('#st-time').checked && autoDrand && $('#st-drand').value.trim() === autoDrand) { $('#st-drand').value = ''; autoDrand = ''; $('#st-drand').dispatchEvent(new Event('input')); }
  if (!$('#st-time').checked) say('#st-time-msg', 'No time beacon: the postmark proves the file existed by the block it lands in, not when it was made.', 'info'); else say('#st-time-msg', '');
});
const utcTime = (ts) => new Date(ts * 1000).toLocaleString('en-US', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'medium' }) + ' UTC';
const localTime = (ts) => new Date(ts * 1000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' });
const localDate = (ts) => new Date(ts * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
// Check a pasted drand beacon right away, offline, so a bad paste is caught before stamping.
$('#st-drand').addEventListener('input', () => {
  const v = $('#st-drand').value.trim(), out = $('#st-drand-status');
  delete out.dataset.over;
  delete out.dataset.good;
  if (!v) { out.textContent = ''; return; }
  try {
    const b = drand.parseDrand(v), age = Date.now() / 1000 - drand.drandRoundTime(b.round);
    out.textContent = `checked: round ${b.round.toLocaleString('en-US')}, ${utcTime(drand.drandRoundTime(b.round))}`;
    out.dataset.good = '';
    // An old beacon still works, but only proves "after" that older moment.
    if (age > 15 * 60) { out.textContent += `: ${Math.round(age / 60).toLocaleString('en-US')} minutes old, copy a fresh one for a tighter proof`; out.dataset.over = ''; delete out.dataset.good; }
  }
  catch { out.textContent = 'not a valid beacon'; out.dataset.over = ''; }
});
// BRC Pulse's "Copy both" gives "92510 <block id>": split it into the two boxes.
$('#st-after-height').addEventListener('input', () => {
  const m = $('#st-after-height').value.trim().match(/^(\d[\d,]*)\s+([0-9a-fA-F]{64})$/);
  if (m) { $('#st-after-height').value = m[1]; $('#st-after-hash').value = m[2].toLowerCase(); }
});
/** Pull the 64-character Lock ID out of whatever was pasted ("Lock ID: ab12…", spaces, line breaks). */
function tidyLockId() {
  const box = $('#st-lockid'), out = $('#st-lockid-status');
  const raw = box.value;
  const found = raw.replace(/\s+/g, '').match(/(?<![0-9a-fA-F])(?:0x)?([0-9a-fA-F]{64})(?![0-9a-fA-F])/);
  if (found && found[1].toLowerCase() !== raw) box.value = found[1].toLowerCase();
  delete out.dataset.over; delete out.dataset.good;
  const v = box.value.trim();
  if (!v) out.textContent = 'optional';
  else if (/^[0-9a-f]{64}$/.test(v)) { out.textContent = 'looks right'; out.dataset.good = ''; }
  else { const n = (v.match(/[0-9a-fA-F]/g) || []).length; out.textContent = n < 64 ? `${n} of 64 characters, part is missing` : 'not a Lock ID'; out.dataset.over = ''; }
}
$('#st-lockid').addEventListener('input', () => { tidyLockId(); resetStampFrom(3); });
$('#btn-st-paste').addEventListener('click', async () => {
  try {
    $('#st-lockid').value = await navigator.clipboard.readText();
    tidyLockId(); resetStampFrom(3);
  } catch {
    // Some browsers only paste from a long-press in the box itself.
    $('#st-lockid').focus();
    const out = $('#st-lockid-status'); out.textContent = 'tap and hold in the box, then Paste'; delete out.dataset.good;
  }
});
$('#btn-st-testlock').addEventListener('click', () => {
  const b = new Uint8Array(32); crypto.getRandomValues(b);
  $('#st-lockid').value = vault.bytesToHex(b);
  tidyLockId(); resetStampFrom(3);
});

// The public time beacon, fetched only when making a postmark (and only if "Also prove when it was made" is
// ticked). Its signature is checked here against drand's key, so a relay can't make one up.
const DRAND_RELAYS = ['https://api.drand.sh', 'https://drand.cloudflare.com', 'https://api2.drand.sh', 'https://api3.drand.sh'];
async function fetchBeacon() {
  for (const base of DRAND_RELAYS) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 4000);
    try {
      const r = await fetch(`${base}/${drand.QUICKNET.chainHash}/public/latest`, { signal: ctl.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!r.ok) continue;
      const j = await r.json();
      const round = Number(j.round), sig = String(j.signature || '').toLowerCase();
      // Genuine is not enough: it must also be current, or "made after" would quietly be days weaker.
      const age = Date.now() / 1000 - drand.drandRoundTime(round);
      if (drand.verifyDrand(round, sig) && age < 120 && age > -60) return { round, signature: sig };
    } catch { /* try the next relay */ } finally { clearTimeout(timer); }
  }
  return null;
}
let stMaking = false, autoDrand = '';

$('#btn-st-make').addEventListener('click', async () => {
  resetStampFrom(2);
  if (!stFile) { say('#st-make-msg', 'Choose a file first.', 'bad'); play($('#st-make-msg'), 'anim-shake'); return; }
  if (stMaking) return;
  const typed = $('#st-drand').value.trim();
  if ($('#st-time').checked && (!typed || typed === autoDrand)) {  // a beacon it fetched before is refreshed each time
    stMaking = true;
    $('#btn-st-make').disabled = true;
    say('#st-time-msg', 'Getting the current time beacon…', 'info');
    try {
      const b = await fetchBeacon();
      if (b) {
        autoDrand = `${b.round} ${b.signature}`;
        $('#st-drand').value = autoDrand;
        $('#st-drand').dispatchEvent(new Event('input'));
        say('#st-time-msg', `Time added: made after ${new Date(drand.drandRoundTime(b.round) * 1000).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'medium' })} (drand round ${b.round.toLocaleString('en-US')}, checked).`, 'good');
      } else {
        if (typed === autoDrand) { $('#st-drand').value = ''; $('#st-drand').dispatchEvent(new Event('input')); }
        autoDrand = '';
        say('#st-time-msg', "Couldn't get the current time from the time service (or this device's clock is off), so this postmark has no exact time. It still proves the file existed by the block it lands in. Press the button again to retry.", 'warn');
      }
    } finally {
      stMaking = false;
      $('#btn-st-make').disabled = false;
    }
  }
  try {
    const h = $('#st-after-height').value.trim();
    const x = $('#st-after-hash').value.trim();
    if (!!h !== !!x) throw new Error('For "after a recent block", fill in both the block number and its ID, or leave both empty.');
    const dv = $('#st-drand').value.trim();
    stStamp = stamp.newStamp({ fingerprint: stFile.fingerprint, owner: $('#st-owner').value, after: h ? { height: h, hash: x } : null, drand: dv ? drand.parseDrand(dv) : null });
    $('#st-owner').value = stStamp.owner;
    $('#st-amount').textContent = stamp.SUGGESTED_AMOUNT;
    $('#st-owner-copy').textContent = stStamp.owner;
    $('#st-phrase').textContent = stamp.stampPhrase(stStamp);
    const scriptHex = stamp.stampScriptHex(stStamp);
    // The app's preview prints the hash line as "PUSH(32) <first 20 hex>…" (src/chain/scriptDisasm.ts).
    $('#st-check').textContent = `PUSH(32) ${scriptHex.slice(4, 24)}…`;
    $('#st-check-owner').textContent = `PUSH(32) ${stStamp.owner.slice(0, 20)}…`;
    $('#st-recipe').hidden = false;
    play($('#st-recipe'));
    $('#st-step2').dataset.done = '';
  } catch (e) {
    say('#st-make-msg', e.message, 'bad');
    play($('#st-make-msg'), 'anim-shake');
  }
});

/** The postmark card: what the receipt proves now, and what BRC Pulse will add once the lock is in a block. */
function renderPostmark(st, file) {
  $('#pm-ext').textContent = extOf(file.name);
  showName($('#pm-name'), file.name);
  $('#pm-size').textContent = `${fmtBytes(file.size)} · stayed on your device`;
  const t = stamp.stampDrandTime(st);
  const pm = $('#pm');
  if (t) {
    // A drand beacon is a checked lower bound: the postmark was made after this moment.
    const d = new Date(t * 1000);
    delete pm.dataset.pending;
    $('#pm-day').textContent = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase();
    $('#pm-year').textContent = String(d.getFullYear());
    $('#pm-line').textContent = `AFTER ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
    $('#pm-after').replaceChildren(document.createTextNode(localTime(t)), el('small', { text: `${localDate(t)}, to the second (drand)` }));
  } else {
    // Without a beacon, the date comes only from the block, which BRC Pulse reads.
    const now = new Date();
    pm.dataset.pending = '';
    $('#pm-day').textContent = now.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase();
    $('#pm-year').textContent = String(now.getFullYear());
    $('#pm-line').textContent = 'AWAITING BLOCK';
    $('#pm-after').replaceChildren(st.after
      ? document.createTextNode(`Block ${Number(st.after.height).toLocaleString('en-US')}`)
      : el('span', { text: 'Not recorded' }), el('small', { text: st.after ? 'checked on BRC Pulse' : 'add a drand beacon to record this' }));
  }
  const locked = !!$('#st-lockid').value.trim();
  $('#pm-title').textContent = locked ? 'Posted' : 'Ready to post';
  $('#pm-sub').textContent = locked ? 'Your receipt is ready. The date is set by the block your lock lands in.'
    : "It's only posted once you press Lock coins in the BrowserCoin app (step 3). Then this receipt proves it; check it on BRC Pulse.";
  $('#pm-by').replaceChildren(document.createTextNode('The lock’s block'), el('small', { text: 'shown on BRC Pulse, usually within minutes' }));
  const who = nameFor(st.owner);
  $('#pm-from').replaceChildren(document.createTextNode(who || 'Your address'),
    el('small', { class: 'mono', text: `${st.owner.slice(0, 6)}…${st.owner.slice(-4)}` }));
}

/** Bring the card into view first, then stamp it, so the postmark lands where it can be seen. */
function revealPostmark() {
  const card = $('#pm-card');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  card.classList.remove('anim-in');
  card.classList.add('pm-wait');
  $('#st-receipt-out').scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
  setTimeout(() => { card.classList.remove('pm-wait'); play(card); }, calm ? 0 : 420);
}

let stReceipt = '';
$('#btn-st-receipt').addEventListener('click', () => {
  resetStampFrom(3);
  if (!stStamp) { say('#st-receipt-msg', 'Make the postmark phrase first (step 2).', 'bad'); play($('#st-receipt-msg'), 'anim-shake'); return; }
  try {
    stReceipt = stamp.receiptText(stStamp, { lockId: $('#st-lockid').value.trim() || null, fileName: stFile.name, fileSize: stFile.size });
    $('#st-receipt').textContent = stReceipt;
    $('#st-pulse').href = pulseCheckUrl(stReceipt);
    $('#st-receipt-out').hidden = false;
    $('#st-step3').dataset.done = '';
    renderPostmark(stStamp, stFile);
    revealPostmark();
  } catch (e) {
    say('#st-receipt-msg', e.message, 'bad');
    play($('#st-receipt-msg'), 'anim-shake');
  }
});

// Named after the file, so the receipt sorts next to it: contract.pdf -> contract-brc-postmark-receipt.txt
const receiptName = () => `${(stFile ? stFile.name : 'file').replace(/\.[^.]{1,8}$/, '').replace(/[^\w.-]+/g, '_').slice(0, 60) || 'file'}-brc-postmark-receipt.txt`;

$('#btn-st-save').addEventListener('click', () => {
  if (!stReceipt) return;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([stReceipt + '\n'], { type: 'text/plain' }));
  a.download = receiptName();
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// On phones, hand the receipt to the share sheet (Messages, Mail, Files…). Nothing is sent by this page.
const canShareFiles = (() => {
  try { return !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.txt', { type: 'text/plain' })] })); } catch { return false; }
})();
$('#btn-st-share').hidden = !canShareFiles;
$('#btn-st-share').addEventListener('click', async () => {
  if (!stReceipt) return;
  try { await navigator.share({ files: [new File([stReceipt + '\n'], receiptName(), { type: 'text/plain' })], title: 'BRC Post postmark receipt' }); } catch { /* closed the share sheet */ }
});

// Offline comparison of a file with a receipt.
let cmpFp = null;
async function runCompare() {
  const text = $('#st-cmp-receipt').value;
  if (!text.trim() || !cmpFp) { say('#st-cmp-msg', ''); return; }
  try {
    const r = stamp.parseReceipt(text);
    if (r.stamp.fingerprint === cmpFp) say('#st-cmp-msg', 'This file matches the receipt exactly. Check the receipt on BRC Pulse → Check it to see the date.', 'good');
    else { say('#st-cmp-msg', "This file doesn't match the receipt. It is a different file, or it was changed after it was postmarked.", 'bad'); play($('#st-cmp-msg'), 'anim-shake'); }
  } catch (e) {
    say('#st-cmp-msg', e.message, 'bad');
  }
}
$('#st-cmp-receipt').addEventListener('input', runCompare);
let cmpGen = 0;
$('#st-cmp-file').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  const gen = ++cmpGen;
  const drop = $('#st-cmp-drop');
  cmpFp = null;
  if (!file) { dropState(drop, ''); runCompare(); return; }
  $('#st-cmp-file-title').textContent = `${file.name}: reading…`;
  dropState(drop, 'reading', 0);
  try {
    const fp = await hashFile(file, (f) => { if (gen === cmpGen) dropState(drop, 'reading', f); });
    if (gen !== cmpGen) return;
    cmpFp = fp;
    showName($('#st-cmp-file-title'), file.name);
    dropState(drop, 'done', 1);
  } catch {
    if (gen !== cmpGen) return;
    dropState(drop, '');
    $('#st-cmp-file-title').textContent = 'This file could not be read. Try again.';
  }
  runCompare();
});


// ---------------------------------------------------------------------------
// Open many letters: a mailbox owner opens a whole BRC Mailbox export at once.
// For the giveaway it keeps one valid, eligible entry per address and makes the
// list to publish, with its fingerprint. Everything happens here, offline.
// ---------------------------------------------------------------------------

let ibExport = null;   // { mailbox, letters: [{ seq, letter }] }
let ibEligible = null; // { set, fingerprint, count }
let ibResult = null;
async function readJsonFile(file) {
  if (!file) return null;
  if (file.size > 50 * 1024 * 1024) throw new Error('This file is far too large.');
  try { return JSON.parse(await file.text()); } catch { throw new Error("This file isn't readable JSON. Choose the file as it was downloaded."); }
}
$('#ib-file').addEventListener('change', async (e) => {
  ibExport = null; $('#ib-out').hidden = true; say('#ib-msg', '');
  const f = e.target.files && e.target.files[0]; if (!f) return;
  try {
    const d = await readJsonFile(f);
    if (!d || !Array.isArray(d.letters) || !d.letters.every((l) => l && typeof l.letter === 'string')) throw new Error("This isn't a letters file from the BRC Mailbox.");
    ibExport = { mailbox: String(d.mailbox || ''), pool: /^[0-9a-f]{64}$/.test(String(d.pool)) ? d.pool : null, round: Number.isSafeInteger(d.round) && d.round > 0 ? d.round : null, letters: d.letters.map((l, i) => ({ seq: Number(l.seq) || i + 1, letter: l.letter })) };
    showName($('#ib-file-title'), f.name);
    $('#ib-file-sub').textContent = `${ibExport.letters.length.toLocaleString('en-US')} letters for ${ibExport.mailbox ? `${ibExport.mailbox.slice(0, 6)}…${ibExport.mailbox.slice(-4)}` : 'an unnamed mailbox'}`;
    dropState($('#ib-drop'), 'done', 1);
  } catch (err) { say('#ib-msg', err.message, 'bad'); dropState($('#ib-drop'), ''); }
});
$('#ib-elig').addEventListener('change', async (e) => {
  ibEligible = null; $('#ib-out').hidden = true; say('#ib-msg', '');
  const f = e.target.files && e.target.files[0]; if (!f) return;
  try {
    const d = await readJsonFile(f);
    if (!d || !Array.isArray(d.addresses)) throw new Error("This isn't an eligible list.");
    const fp = giveaway.eligibleFingerprint(d.addresses);
    if (d.fingerprint && d.fingerprint !== fp) throw new Error("This eligible list doesn't match its own fingerprint. It was changed after it was made.");
    ibEligible = { set: new Set(d.addresses), fingerprint: fp, count: new Set(d.addresses).size };
    showName($('#ib-elig-title'), f.name);
    $('#ib-elig-sub').textContent = `${ibEligible.count.toLocaleString('en-US')} addresses · fingerprint ${fp.slice(0, 16)}…`;
    dropState($('#ib-elig-drop'), 'done', 1);
  } catch (err) { say('#ib-msg', err.message, 'bad'); dropState($('#ib-elig-drop'), ''); }
});
$('#btn-ib-open').addEventListener('click', () => {
  $('#ib-out').hidden = true; say('#ib-msg', '');
  if (!ibExport) { say('#ib-msg', 'Choose the letters file first.', 'bad'); play($('#ib-msg'), 'anim-shake'); return; }
  if (!wallet) { say('#ib-msg', 'Open the mailbox first. Opening needs it.', 'bad'); openSheet(); return; }
  if (ibExport.mailbox && ibExport.mailbox !== wallet.address) { say('#ib-msg', `These letters are for mailbox ${ibExport.mailbox.slice(0, 10)}…, not the key you opened. Open that mailbox's key.`, 'bad'); return; }
  const r = giveaway.readEntries(ibExport.letters.map((l) => l.letter), wallet, ibEligible ? ibEligible.set : null, [ibExport.pool, ...known.OFFICIAL.map((o) => o.address)]);
  ibResult = { ...r, letters: ibExport.letters.length, setAside: r.rejected.map((x) => ({ seq: ibExport.letters[x.index].seq, reason: x.reason })) };
  const rows = $('#ib-rows'); rows.replaceChildren();
  const row = (k, v, small) => rows.append(el('div', {}, el('dt', { text: k }), el('dd', {}, v, small ? el('small', { text: small }) : null)));
  row('Letters', ibResult.letters.toLocaleString('en-US'));
  row('Valid entries', r.entries.length.toLocaleString('en-US'), ibEligible ? 'one per eligible address' : 'one per address; no eligible list checked');
  row('Set aside', r.rejected.length.toLocaleString('en-US'));
  row('List fingerprint', r.fingerprint ? `${r.fingerprint.slice(0, 16)}…` : 'none', r.fingerprint ? 'publish this before the draw' : '');
  $('#ib-fp').textContent = r.fingerprint || '';
  const aside = $('#ib-aside'); aside.replaceChildren();
  if (r.rejected.length) {
    const counts = new Map();
    for (const x of r.rejected) counts.set(x.reason, (counts.get(x.reason) || 0) + 1);
    aside.append(el('p', { class: 'pm-note', text: 'Set aside: ' + [...counts].map(([k, n]) => `${n} × ${k.replace(/\.$/, '')}`).join('; ') + '.' }));
  }
  $('#btn-ib-save').disabled = !r.entries.length;
  $('#btn-ib-commit').hidden = !r.entries.length;
  $('#ib-out').hidden = false; play($('#ib-out'));
});
$('#btn-ib-commit').addEventListener('click', () => {
  if (!ibResult || !ibResult.entries.length) return;
  if (!ibExport.round) { say('#ib-msg', "This letters file doesn't say which drand round the draw uses. Download it again from BRC Pulse → Giveaway.", 'bad'); return; }
  try { startCommit(giveaway.listCommitMessage({ count: ibResult.entries.length, fingerprint: ibResult.fingerprint, round: ibExport.round })); } catch (e) { say('#ib-msg', e.message, 'bad'); }
});
$('#btn-ib-save').addEventListener('click', () => {
  if (!ibResult || !ibResult.entries.length) return;
  const body = { v: 1, mailbox: wallet ? wallet.address : null, round: ibExport ? ibExport.round : null, letters: ibResult.letters, count: ibResult.entries.length, fingerprint: ibResult.fingerprint,
    eligibleFingerprint: ibEligible ? ibEligible.fingerprint : null, addresses: ibResult.entries, setAside: ibResult.setAside };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(body, null, 1) + '\n'], { type: 'application/json' }));
  a.download = 'entries.json';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});

// ---------------------------------------------------------------------------
// Swipe right to go back. Inside apps that keep the edge swipe for themselves,
// this gives the page its own back gesture. Starts near the left edge only.
// ---------------------------------------------------------------------------

let swipe = null;
const hint = $('#edge-hint');
function endSwipe(back) {
  if (!swipe) return;
  const scr = swipe.screen;
  swipe = null;
  scr.classList.remove('dragging');
  hint.style.opacity = '0';
  hint.style.transform = '';
  if (back) {
    scr.style.transform = ''; scr.style.opacity = '';
    scr.querySelector('[data-back]').click();
    return;
  }
  scr.classList.add('snap');
  scr.style.transform = ''; scr.style.opacity = '';
  setTimeout(() => scr.classList.remove('snap'), 400);
}
document.addEventListener('touchstart', (e) => {
  if (current === 'home' || sheet.open || e.touches.length !== 1) return;
  const t = e.touches[0];
  if (t.clientX > Math.min(72, innerWidth * 0.2)) return;
  if (e.target.closest('input, textarea, pre, .inline-copy, .chips')) return;
  swipe = { x: t.clientX, y: t.clientY, t: performance.now(), dx: 0, horizontal: null, screen: $(SCREENS[current]) };
}, { passive: true });
document.addEventListener('touchmove', (e) => {
  if (!swipe) return;
  const t = e.touches[0], dx = t.clientX - swipe.x, dy = t.clientY - swipe.y;
  if (swipe.horizontal === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) swipe.horizontal = Math.abs(dx) > Math.abs(dy) * 1.2 && dx > 0;
  if (swipe.horizontal === false) { swipe = null; return; }
  if (!swipe.horizontal) return;
  swipe.dx = Math.max(0, dx);
  const p = Math.min(1, swipe.dx / 120);
  swipe.screen.classList.add('dragging');
  swipe.screen.style.transform = `translateX(${Math.round(swipe.dx * 0.55)}px)`;
  swipe.screen.style.opacity = String(1 - p * 0.25);
  hint.style.opacity = String(p);
  hint.style.transform = `translateX(${Math.round(p * 64)}px) scale(${0.7 + p * 0.3})`;
}, { passive: true });
document.addEventListener('touchend', () => {
  if (!swipe) return;
  const fast = swipe.dx > 60 && swipe.dx / Math.max(1, performance.now() - swipe.t) > 0.5;
  endSwipe(swipe.horizontal === true && (swipe.dx > 100 || fast));
});
document.addEventListener('touchcancel', () => endSwipe(false)); // the browser took the gesture (e.g. Safari's own back swipe)

// A file dropped anywhere outside a drop zone would otherwise open in the tab, showing a
// wallet file's contents. Ignore such drops.
for (const ev of ['dragover', 'drop']) document.addEventListener(ev, (e) => { if (!(e.target instanceof Element && e.target.closest('.drop'))) e.preventDefault(); });

// A real wallet is forgotten after 10 minutes without use, in case the tab is left open.
const IDLE_MS = 10 * 60 * 1000;
let lastActive = Date.now();
for (const ev of ['pointerdown', 'keydown', 'input', 'touchstart']) document.addEventListener(ev, () => { lastActive = Date.now(); }, { passive: true, capture: true });
function idleCheck() {
  if (Date.now() - lastActive > IDLE_MS && !$('#words-out').hidden) clearWordsOut();
  if (Date.now() - lastActive > IDLE_MS && !$('#wl-out').hidden) { hideWordsLetter(); say('#wl-msg', 'Hidden after 10 minutes without use. Type the words again to read it.', 'info'); }
  if (wallet && !testWallets && Date.now() - lastActive > IDLE_MS) {
    lockMailbox();
    if (!stored) {
      $('#wallet-sub').textContent = 'Your mailbox was closed after 10 minutes without use. Open it again from its backup when you need it.';
      for (const node of $$('[data-wallet-sub]')) node.textContent = 'Closed after 10 minutes idle';
    } else say('#unlock-msg', 'Locked after 10 minutes without use.', 'info');
  }
}
setInterval(idleCheck, 15 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) idleCheck(); });

// ---------------------------------------------------------------------------
// People you know, letters locked with secret words, links that carry a letter, and the theme
// ---------------------------------------------------------------------------

let sealLink = '';
let editPeople = false;
function renderPeople() {
  const list = $('#people-list');
  $('#people').hidden = !people.length;
  if (!people.length) editPeople = false;
  $('#people-edit').textContent = editPeople ? 'Done' : 'Edit';
  list.replaceChildren(...people.map((p) => {
    const idc = el('span', { class: 'idc' }); paintIdenticon(idc, p.a);
    const label = el('span', { text: p.n }); label.translate = false;
    const b = el('button', { type: 'button', class: editPeople ? 'chip del' : 'chip', title: editPeople ? 'Remove from this device' : p.a }, idc, label, editPeople ? el('span', { text: ' ×' }) : null);
    b.addEventListener('click', () => {
      if (editPeople) { people = people.filter((x) => x.a !== p.a); savePeople(); renderPeople(); return; }
      $('#seal-to').value = p.a; $('#seal-to').dispatchEvent(new Event('input')); $('#seal-text').focus();
    });
    return b;
  }));
  // Offer to remember an address once it is known to be a mailbox.
  let a = null;
  try { a = chain.looksChainSigned($('#seal-to').value) ? null : seal.parseAddress($('#seal-to').value); } catch { a = null; }
  const sure = a && !EMBEDDED && !testWallets && !personName(a) && !known.officialFor(a) && !lookalikeNote(a) && !(wallet && a === wallet.address) && (mailboxKnown(a) || $('#seal-mbx-ok').checked);
  $('#keep').hidden = !sure;
}
$('#people-edit').addEventListener('click', () => { editPeople = !editPeople; renderPeople(); });
$('#keep').addEventListener('submit', (e) => {
  e.preventDefault();
  const n = cleanName($('#keep-name').value);
  if (!n) { $('#keep-name').focus(); return; }
  if (/brc\s*(works|post|vault|pulse)/i.test(n) || known.OFFICIAL.some((o) => o.name.toLowerCase() === n.toLowerCase())) { say('#seal-to-note', "That name could be mistaken for one of BRC Post's own. Pick another.", 'warn'); return; }
  let a; try { a = seal.parseAddress($('#seal-to').value); } catch { return; }
  people = [...people.filter((p) => p.a !== a), { a, n }].slice(-100);
  const ok = savePeople();
  $('#keep-name').value = '';
  $('#seal-to').dispatchEvent(new Event('input'));
  say('#seal-to-note', ok ? '' : "This browser doesn't let the page remember things, so the name lasts until you close it.", 'info');
});
window.addEventListener('storage', (e) => { if (e.key === PEOPLE || e.key === null) { people = loadPeople(); renderPeople(); } });

let sealMode = 'mailbox';
function setSealMode(m) {
  sealMode = m;
  for (const b of $$('#seal-mode button')) b.setAttribute('aria-pressed', String(b.dataset.mode === m));
  const w = m === 'words';
  $('#seal-to-part').hidden = w; $('#seal-sign-wrap').hidden = w; $('#seal-mode-help').hidden = !w;
  $('#btn-seal').textContent = w ? 'Lock the letter' : 'Seal the letter';
  $('#seal-out').hidden = true; clearWordsOut(); say('#seal-msg', '');
}
for (const b of $$('#seal-mode button')) b.addEventListener('click', () => setSealMode(b.dataset.mode));

let wordsLink = '';
// scrypt keeps the page busy while it runs, so let "Locking…" or "Opening…" show first.
const painted = () => new Promise((r) => setTimeout(r, 40));
let lockRun = 0;
function clearWordsOut() { lockRun++; wordsLink = ''; $('#words-link').textContent = ''; $('#words-show').textContent = ''; $('#words-out').hidden = true; $('#words-qr').hidden = true; $('#words-qr').replaceChildren(); $('#btn-words-qr').setAttribute('aria-expanded', 'false'); }
async function lockWithWords() {
  clearWordsOut();
  const mine = lockRun, btn = $('#btn-seal'), words = pass.makeWords();
  btn.disabled = true; btn.textContent = 'Locking…';
  const text = $('#seal-text').value;
  await painted();
  try {
    if (mine !== lockRun) return;
    const L = await pass.lockWithWords(text, words);
    if (mine !== lockRun) return;
    wordsLink = L.link;
    $('#words-link').textContent = L.link; $('#words-show').textContent = words.join(' ');
    $('#btn-words-send').hidden = !navigator.share;
    $('#words-out').hidden = false; play($('#words-out'), 'anim-in');
    $('#words-out').scrollIntoView({ block: 'nearest' });
  } catch (e) {
    if (mine === lockRun) { say('#seal-msg', e.message, 'bad'); play($('#seal-msg'), 'anim-shake'); }
  } finally { btn.disabled = false; btn.textContent = sealMode === 'words' ? 'Lock the letter' : 'Seal the letter'; }
}
$('#seal-text').addEventListener('input', clearWordsOut);   // also cancels a lock still running on the old text
async function copyLink(btn, text) {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch { /* clipboard blocked */ }
  const lbl = btn.querySelector('.lbl'); if (!btn.dataset.label) btn.dataset.label = lbl.textContent;
  clearTimeout(btn._copyTimer); lbl.textContent = ok ? 'Copied' : "Couldn't copy"; if (ok) btn.dataset.copied = '';
  btn._copyTimer = setTimeout(() => { lbl.textContent = btn.dataset.label; delete btn.dataset.copied; }, 1600);
}
$('#btn-seal-link').addEventListener('click', () => sealLink && copyLink($('#btn-seal-link'), sealLink));
$('#btn-words-link').addEventListener('click', () => wordsLink && copyLink($('#btn-words-link'), wordsLink));
$('#btn-words-send').addEventListener('click', async () => { if (wordsLink) try { await navigator.share({ text: "I sent you a private letter. I'll tell you the five words that open it separately.", url: wordsLink }); } catch { /* closed the share sheet */ } });
$('#btn-words-again').addEventListener('click', () => { $('#seal-text').value = ''; updateSealCount(); clearWordsOut(); $('#seal-text').focus(); });

let wordsLetter = null;   // the locked letter waiting for its words (never its text)
let openRun = 0;
function hideWordsLetter() {
  openRun++;
  $('#wl-text').textContent = ''; $('#wl-out').hidden = true; $('#wl-words').value = ''; say('#wl-msg', '');
  $('#wl-form').hidden = false;
}
function showWordsLetter(payload, push = false) {
  hideWordsLetter();
  wordsLetter = payload;
  if (push) go('words'); else show('words');
  $('#wl-form').hidden = !payload;
  if (payload) $('#wl-words').focus({ preventScroll: true });
}
$('#wl-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  say('#wl-msg', '');
  if (realKeysOff()) { say('#wl-msg', 'BRC Post is open inside another page, so letters are turned off here. Open the link in its own tab.', 'bad'); return; }
  if (!wordsLetter) { say('#wl-msg', 'There is no letter here. Open the link you were sent, or paste it on the first page.', 'bad'); return; }
  const words = pass.readWords($('#wl-words').value), problem = pass.wordsProblem(words);
  if (problem) { say('#wl-msg', problem, 'bad'); play($('#wl-msg'), 'anim-shake'); return; }
  const btn = $('#btn-wl-open'), mine = ++openRun;
  btn.disabled = true; btn.textContent = 'Opening…';
  await painted();
  try {
    if (mine !== openRun) return;
    const o = await pass.openWithWords(wordsLetter, words);
    if (mine !== openRun) return;
    $('#wl-text').textContent = o.message; $('#wl-words').value = ''; $('#wl-form').hidden = true; $('#wl-out').hidden = false;
    if (o.hidden) say('#wl-msg', 'This letter contains invisible or direction-changing characters, so it may not read the way it looks.', 'warn');
    play($('#wl-out'), 'anim-in');
  } catch (err) { if (mine === openRun) { say('#wl-msg', err.message, 'bad'); play($('#wl-msg'), 'anim-shake'); } } finally { btn.disabled = false; btn.textContent = 'Open the letter'; }
});
$('#btn-wl-hide').addEventListener('click', () => { hideWordsLetter(); say('#wl-msg', 'Hidden. Type the words again to read it.', 'info'); });

/** A link that carries a letter, a words letter or a signed message. */
function openCarried(kind, code, push = false) {
  const to = (name) => (push ? go(name) : show(name));
  try {
    if (kind === 'words') { showWordsLetter(pass.checkWordsPayload(pass.fromBase64Url(code)), push); return; }
    if (kind === 'signed') { const t = pass.linkToSigned(code); to('verify'); $('#verify-text').value = t; $('#btn-verify').click(); return; }
    const t = pass.linkToSealed(code); to('open'); $('#open-text').value = t; openPastedLetter();
  } catch (e) {
    if (kind === 'words') { showWordsLetter(null, push); $('#wl-form').hidden = true; say('#wl-msg', e.message, 'bad'); } else { to(kind === 'signed' ? 'verify' : 'open'); say(kind === 'signed' ? '#verify-msg' : '#open-msg', e.message, 'bad'); }
  }
}

// A signed message can travel as a link too: it opens on the Verify screen, already checked.
const signedNow = () => $('#sign-block').textContent;
new MutationObserver(() => { const on = /^-----BEGIN BRC SIGNED MESSAGE-----/.test(signedNow()), a = $('#sign-mail'); $('#btn-sign-link').hidden = a.hidden = !on; if (on) a.href = `https://brc-post.github.io/mail/#${pass.signedToLink(signedNow()).split('#')[1]}`; else a.removeAttribute('href'); }).observe($('#sign-block'), { childList: true, characterData: true, subtree: true });
$('#btn-sign-link').addEventListener('click', () => copyLink($('#btn-sign-link'), pass.signedToLink(signedNow())));
/** Show or hide a QR code of a link, drawn here on the page. */
function toggleQr(btn, box, text, label) {
  const on = box.hidden && !!text;
  box.hidden = !on; btn.setAttribute('aria-expanded', String(on)); box.replaceChildren();
  if (!on) return;
  let q;
  try { q = qrcode(0, 'L'); q.addData(text, 'Byte'); q.make(); if (q.getModuleCount() > 141) throw new Error('too dense'); } catch { box.append(el('p', { class: 'field-help', text: 'This letter is too long for a QR code a phone can read. Send the link instead.' })); return; }
  const n = q.getModuleCount(), z = n + 8; let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
  box.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${z} ${z}" shape-rendering="crispEdges" role="img"><rect width="${z}" height="${z}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
  box.firstChild.setAttribute('aria-label', label);
}
$('#btn-share-qr').addEventListener('click', () => toggleQr($('#btn-share-qr'), $('#share-qr'), wallet ? shareLink(wallet.address) : '', 'QR code of your mailbox link'));
$('#btn-words-qr').addEventListener('click', () => toggleQr($('#btn-words-qr'), $('#words-qr'), wordsLink, 'QR code of the letter\'s link'));

// Light, dark, or the same as the device. Remembered on this device.
const THEMES = ['auto', 'light', 'dark'], THEME_SAY = { auto: 'Theme: same as your device', light: 'Theme: light', dark: 'Theme: dark' };
let theme = 'auto';
try { const t = localStorage.getItem('brcworks:theme'); if (THEMES.includes(t)) theme = t; } catch { /* storage blocked */ }
const darkDevice = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  document.documentElement.dataset.theme = theme === 'auto' ? (darkDevice.matches ? 'dark' : 'light') : theme;
  const b = $('#theme'); b.dataset.t = theme; b.title = THEME_SAY[theme]; b.setAttribute('aria-label', THEME_SAY[theme]);
}
darkDevice.addEventListener('change', applyTheme);
$('#theme').addEventListener('click', () => {
  theme = THEMES[(THEMES.indexOf(theme) + 1) % 3];
  try { theme === 'auto' ? localStorage.removeItem('brcworks:theme') : localStorage.setItem('brcworks:theme', theme); } catch { /* storage blocked */ }
  applyTheme();
});
applyTheme();
renderPeople();

if (EMBEDDED) { $('#frame-warning').hidden = false; $('#btn-load').title = 'Turned off inside another page'; }
renderWallet();
readHash();

// English / 中文 switch (top bar). Changes only the words on the page, never keys, letters, signed text or files.
const i18n = createI18n({ dict: zh });
i18n.start();
