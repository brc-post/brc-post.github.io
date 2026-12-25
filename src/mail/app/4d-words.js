// ---------------------------------------------------------------- someone without a mailbox: a link, and five words told another way
const MAX_WORDS_LETTER = 4096;
/** The same letter BRC Post makes with secret words. It opens in any browser, with nothing to install. */
function wordsSheet(text = '', then = null) {
  const t = el('textarea', { rows: 7, maxlength: 4000, 'aria-label': 'Letter', placeholder: 'Write your letter', value: text, autofocus: true }), said = el('p', { class: 'bad small', role: 'alert' }), go = btn('Lock it', () => lock1(), 'main');
  const lock1 = async () => {
    const x = t.value.trim(); if (!x) { t.focus(); return; }
    if (utf8(x).length > MAX_WORDS_LETTER) { said.textContent = 'That is too long for a link: about 4,000 letters is the most.'; return; }
    if (!(await secretOk(x))) return;
    go.disabled = true; go.textContent = 'Locking…'; said.textContent = ''; await new Promise((r) => setTimeout(r, 50));
    const mine = M; // locked or closed while this was being made: nothing of it may show
    try { const words = makeWords(), L = await lockWithWords(x, words); if (M !== mine || !s.box.isConnected) return; s.close(); wordsReady(L.link, words); then?.(); } catch (e) { go.disabled = false; go.textContent = 'Lock it'; said.textContent = /memory|alloc|range/i.test(e?.message || '') ? 'This device ran out of memory for that. Close other pages and try again.' : e?.message || explain(e); }
  };
  const s = sheet('For someone without a mailbox', el('p', {}, 'They get a link that opens in any browser, and need nothing else. You tell them five secret words another way, such as a phone call.'), t, said, el('div', { class: 'end' }, go));
}
function wordsReady(link, words) {
  const one = el('ol', { class: 'steps' }, el('li', {}, [el('b', {}, 'Send them this link'), el('p', { class: 'mono lk' }, link), el('div', { class: 'row wrap' }, btn('Copy the link', () => copy(link), 'sm main', 'copy'), navigator.share ? btn('Share', () => navigator.share({ url: link }).catch(() => {}), 'sm') : null)]),
    el('li', {}, [el('b', {}, 'Tell them these five words another way'), el('div', { class: 'sixw', translate: 'no' }, words.map((w) => el('span', {}, w))), el('div', { class: 'row' }, btn('Copy the words', () => copy(words.join(' ')), 'sm'))]));
  const s = sheet('Your letter is locked', one, el('p', { class: 'small muted' }, 'Never send the words and the link in the same place. BRC Mail doesn\'t keep the words: when this closes, they are gone.'));
  s.stay = true; // a stray tap beside it must not lose the words
}
const wordsOpen = new Map();
/** Opening one that somebody sent: right here, with the five words. */
function wordsCard(m, l) {
  const key = m.id + l.code.slice(0, 40), o = wordsOpen.get(key);
  if (o) return [o.hidden ? el('span', { class: 'bad small' }, 'It contains hidden characters.') : null, rich(o.message, { links: false }), SCAM.test(o.message) ? el('span', { class: 'bad small' }, 'Never send anyone a key, password or recovery words.') : null, el('div', { class: 'row' }, btn('Close it', () => { wordsOpen.delete(key); drawPane(); }, 'sm'))];
  const ask5 = () => {
    const i = el('input', { type: 'text', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', 'aria-label': 'The five words', autofocus: true }), said = el('p', { class: 'bad small', role: 'alert' }), go = el('button', { type: 'submit', class: 'btn main' }, 'Open it');
    const s = sheet('The five words', el('form', { class: 'stack', onsubmit: async (e) => {
      e.preventDefault(); const w = readWords(i.value), bad = wordsProblem(w); if (bad) { said.textContent = bad; return; }
      go.disabled = true; go.textContent = 'Opening…'; await new Promise((r) => setTimeout(r, 50));
      const mine = M;
      try { const x = await openWithWords(unb64u(l.code), w); if (M !== mine || !s.box.isConnected) return; i.value = ''; wordsOpen.set(key, x); s.close(); drawPane(); } catch (err) { go.disabled = false; go.textContent = 'Open it'; said.textContent = err?.message || explain(err); }
    } }, i, said, el('div', { class: 'end' }, go)));
  };
  return [el('span', { class: 'small muted' }, 'It opens with five words. They should reach you another way, such as a phone call.'), el('div', { class: 'row wrap' }, btn('Open it here', ask5, 'sm main'), btn('Copy link', () => copy(l.url), 'sm'))];
}
