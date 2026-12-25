// ---------------------------------------------------------------- cards for what the other BRC Works tools make
const goto = (label, href, cls = 'sm') => el('a', { class: 'btn ' + cls, href, target: '_blank', rel: 'noopener noreferrer' }, el('span', {}, label));
const shortA = (a) => `${a.slice(0, 8)}…${a.slice(-6)}`;
const cardHead = (ic, title) => el('div', { class: 'row ch' }, icon(ic), el('b', {}, title));
const letterOpen = new Map();
/** Is this an answer to "Ask for BRC"? Then what was asked for goes along, so Pulse can compare. */
const askOf = (m) => { const q = m.re && M.msgs.get(m.re); return q?.brc && q.conv === m.conv && q.from !== m.from && (q.from === M.me || m.from === M.me) ? q.brc : null; };
/** Who signed something. A name they gave themselves says nothing, so the address is always there. */
const signer = (a, hidden) => [el('span', { class: 'mono muted' }, shortA(a)), known.lookalikeOf(a) ? el('span', { class: 'bad small' }, 'Careful: this address imitates an official BRC Works address.') : null, hidden ? el('span', { class: 'bad small' }, 'It contains hidden characters.') : null, ['friend', 'out'].includes(M.contact(a)?.state) || a === M.me || known.officialFor(a) ? null : el('span', { class: 'small muted' }, 'This isn\'t one of your people. The name is what they call themselves.')];
function linkCards(m, list) {
  const v = M.convs.get(m.conv), stranger = !!v?.req, box = (...k) => el('div', { class: 'card2' }, ...k), imit = (a) => (known.lookalikeOf(a) ? el('span', { class: 'bad small' }, 'Careful: this address imitates an official BRC Works address.') : null);
  return list.map((l) => {
    if (l.k === 'pay') {
      const q = askOf(m), mine = m.from === M.me;
      return box(cardHead('coin', 'A payment on the chain'), el('span', { class: 'num', translate: 'no' }, `#${l.h.toLocaleString('en-US')} · ${l.p}`),
        el('span', { class: 'small muted' }, q ? (mine ? 'You sent this as the payment they asked for.' : 'They say this is the payment you asked for. Check it before you count on it.') : 'BRC Mail can\'t see the chain. BRC Pulse shows who paid whom, and how much.'),
        el('div', { class: 'row wrap' }, goto('Check it on BRC Pulse', payUrl(l, q), 'sm main'), q && !mine && !M.msgs.get(m.re).got ? btn('It arrived', () => M.gotPaid(m.re), 'sm') : null));
    }
    if (l.k === 'block') return box(cardHead('coin', 'A block on the chain'), el('span', { class: 'num', translate: 'no' }, `#${l.h.toLocaleString('en-US')}`), el('div', { class: 'row' }, goto('See it on BRC Pulse', l.url)));
    if (l.k === 'coin') return box(cardHead('coin', 'A coin address'), el('span', { class: 'mono' }, l.a), imit(l.a), el('div', { class: 'row wrap' }, btn('Copy address', () => copy(l.a), 'sm'), goto('See it on BRC Pulse', l.url)));
    if (l.k === 'box') return box(cardHead('people', 'A mailbox'), el('div', { class: 'row' }, face(l.a), el('div', { class: 'grow' }, own(nameOf(l.a), 'b'), el('div', { class: 'mono muted' }, shortA(l.a)))), imit(l.a), l.a === M.me ? el('span', { class: 'small muted' }, 'This is your own mailbox.') : stranger ? null : el('div', { class: 'row' }, btn('Write to them', () => startChat(l.a), 'sm')));
    if (l.k === 'letter') {
      const mine = l.a === M.me, o = letterOpen.get(m.id + l.code.slice(0, 40));
      const open = () => { let x; try { x = openSealed(l.code, wallet); } catch { x = { err: 1 }; } letterOpen.set(m.id + l.code.slice(0, 40), x); drawPane(); };
      return box(cardHead('lock', 'A sealed letter from BRC Post'), o?.err ? el('span', { class: 'bad small' }, 'This letter is damaged. Ask for it again.') : o ? [o.signed ? el('span', { class: 'small ' + (o.signatureValid ? 'good' : 'bad') }, o.signatureValid ? ['Signed by ', own(nameOf(o.from), 'b')] : 'The signature inside is not genuine.') : null, o.signed ? null : el('span', { class: 'small muted' }, 'Not signed: it doesn\'t say who wrote it.'), o.signed && o.signatureValid ? signer(o.from, o.hidden) : null, SCAM.test(o.message) ? el('span', { class: 'bad small' }, 'Never send anyone a key, password or recovery words.') : null, rich(o.message, { links: !stranger })]
        : el('span', { class: 'small muted' }, mine ? 'Sealed for your mailbox.' : [el('span', {}, 'Only this mailbox can open it:'), ' ', own(nameOf(l.a), 'b')]), el('div', { class: 'row' }, mine && !o ? btn('Open it here', open, 'sm main') : mine && o && !o.err ? btn('Close it', () => { letterOpen.delete(m.id + l.code.slice(0, 40)); drawPane(); }, 'sm') : null, btn('Copy link', () => copy(l.url), 'sm')));
    }
    if (l.k === 'words') return box(cardHead('lock', 'A letter with secret words'), el('span', { class: 'small muted' }, 'It opens in BRC Post with five words. They should reach you another way, such as a phone call.'), el('div', { class: 'row' }, goto('Open in BRC Post', l.url), btn('Copy link', () => copy(l.url), 'sm')));
    if (l.k === 'signed') return box(cardHead('shield', 'A signed message'), l.s.valid ? [el('span', { class: 'small good' }, ['Genuine: signed by ', own(nameOf(l.s.address), 'b')]), signer(l.s.address, l.s.hidden), el('blockquote', { class: 'tx', translate: 'no' }, l.s.message.slice(0, 2000)), el('span', { class: 'small muted' }, 'This proves which address signed it, not who that is.')] : el('span', { class: 'bad small' }, 'Not genuine: the text was changed, or this address didn\'t sign it.'), el('div', { class: 'row' }, goto('Open in BRC Post', l.url)));
    return box(cardHead('warn', 'A damaged link'), el('span', { class: 'small muted' }, 'Part of it is missing. Ask for it again.'));
  });
}
/** Answering "Ask for BRC" with the payment itself. Paying happens in their own wallet, never here. */
function paidSheet(m) {
  const i = el('input', { type: 'text', 'aria-label': 'Payment link', placeholder: 'https://pb-hash.github.io/brc-pulse/#block=…&p=…', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', autofocus: true }), said = el('p', { class: 'bad small', role: 'alert' });
  const s = sheet('Show that you paid', el('ol', { class: 'small steps' }, el('li', {}, 'Pay from your own wallet, and wait until the payment is in a block.'), el('li', {}, [el('a', { href: `${PULSE}#my=${m.brc.a}`, target: '_blank', rel: 'noopener noreferrer' }, 'Open their address on BRC Pulse'), ' and tap the block number of your payment.']), el('li', {}, 'Copy the link to your payment there, and paste it here.')), i, said,
    el('div', { class: 'end' }, btn('Send', () => {
      const l = readPayLink(i.value.trim()); if (!l) { said.textContent = 'That isn\'t a payment link from BRC Pulse. It ends in something like #block=123456&p=7.'; i.focus(); return; }
      S.stick = true; M.sendChat(m.conv, { text: payUrl(l), re: m.id }); s.close();
    }, 'main')));
}
/** The four tools, in the settings and before the mail opens. */
const WORKS = () => el('p', { class: 'small muted works' }, el('b', {}, 'BRC Works:'), ' ', el('a', { href: VAULT, target: '_blank', rel: 'noopener noreferrer' }, 'Vault keeps it'), ' · ', el('a', { href: POST, target: '_blank', rel: 'noopener noreferrer' }, 'Post seals it'), ' · ', el('a', { href: PULSE, target: '_blank', rel: 'noopener noreferrer' }, 'Pulse checks it'), ' · ', el('span', { 'aria-current': 'page' }, 'Mail delivers it'));
const worksCard = () => cd(null, own('BRC Works', 'h3'), el('p', {}, 'Mail is one of four small, independent tools for BrowserCoin.'),
  ...[['lock', 'BRC Vault', 'Back up a wallet, or your mailbox key on paper.', VAULT], ['file', 'BRC Post', 'Write to someone without a mailbox, sign a message, postmark a file.', POST], ['poll', 'BRC Pulse', 'See the chain live, and check payments and signatures.', PULSE]].map(([ic, n, t, u]) => el('a', { class: 'it wk', href: u, target: '_blank', rel: 'noopener noreferrer' }, icon(ic), el('span', { class: 'grow' }, el('b', { translate: 'no' }, n), el('small', {}, t)), icon('fwd'))),
  el('p', { class: 'small muted' }, 'Only BRC Vault ever asks for a key that holds coins. If anything else asks for yours, it isn\'t us.'));

/** Handed over by BRC Post: something already sealed or signed, to send from here. */
async function handOver(code, kind, to) {
  const url = `${POST}#${kind}=${code}`, l = readLink(url);
  if (l?.k === 'letter' && to && l.a !== to) { toast('That letter is sealed for a different mailbox, so they couldn\'t open it.'); return; }
  if (!l || l.k === 'broken') { toast('That link is damaged. Copy it again in BRC Post.'); return; }
  const put = (id) => { const v = M.convs.get(id); if (!v) return; flushDraft(); compNode = null; paneKey = ''; v.draft = [v.draft, url].filter(Boolean).join('\n'); M.saveConv(v); openConv(id); toast('It\'s in the box. Send it when you\'re ready.'); };
  if (to) { await openTo(to, () => put('d:' + to)); return; }
  choose('Send it to', (id) => { put(id); });
}
