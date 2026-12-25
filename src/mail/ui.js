// Small page helpers. Anything a person wrote is only ever put on the page as text.
export const $ = (s, r = document) => r.querySelector(s);
export function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v; else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden') n[k] = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(3)) if (c != null && c !== false) n.append(c);
  return n;
}
/** Text a person wrote: never translated. */
export const own = (text, tag = 'span', attrs = {}) => el(tag, { ...attrs, translate: 'no' }, String(text ?? ''));
const P = {
  inbox: '<path d="M3.5 13 6 5.5h12l2.5 7.5v5.5h-17z"/><path d="M3.5 13H8l1.5 2.5h5L16 13h4.5"/>', chat: '<path d="M4 5.5h16v11H10l-4 3.5v-3.5H4z"/>', ask: '<circle cx="10" cy="8" r="3.5"/><path d="M3.5 19.5c.6-3.6 3.2-5.5 6.5-5.5 1.6 0 3 .4 4.1 1.200M18 13v6M15 16h6"/>', star: '<path d="m12 4 2.4 5.2 5.6.7-4.1 3.9 1.1 5.600L12 16.600l-5 2.8 1.1-5.600L4 9.900l5.6-.7z"/>', sent: '<path d="M20.5 3.5 10 14M20.5 3.5 14 20.500l-4-6.5-6.5-4z"/>', draft: '<path d="M14 4H6v16h12V8zM14 4v4h4M9 13h6M9 16.500h4"/>', arch: '<path d="M4 5h16v4H4zM5.5 9v10h13V9M10 13h4"/>', bin: '<path d="M5 7h14M10 7V4.500h4V7M7 7l.8 12.500h8.400L17 7M10.5 11v5M13.5 11v5"/>', people: '<circle cx="9" cy="8.5" r="3.3"/><path d="M3 19c.5-3.4 2.8-5.2 6-5.200s5.5 1.8 6 5.200M15.5 5.600a3.3 3.3 0 0 1 0 5.800M17.5 14.300c2 .7 3.2 2.3 3.5 4.7"/>', gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3.500v2.200M12 18.300v2.200M3.5 12h2.200M18.3 12h2.200M6 6l1.5 1.500M16.5 16.5 18 18M18 6l-1.5 1.500M7.5 16.5 6 18"/>', pen: '<path d="M4.5 19.500l1-4L16 5l3 3L8.5 18.500zM14 7l3 3"/>', search: '<circle cx="11" cy="11" r="6"/><path d="m15.5 15.5 4.5 4.5"/>', back: '<path d="M14.5 5.5 8 12l6.5 6.5"/>', more: '<circle cx="5.5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18.5" cy="12" r="1"/>', clip: '<path d="m19.5 11.5-7.7 7.700a4.6 4.6 0 0 1-6.5-6.500l8-8a3 3 0 0 1 4.3 4.300l-8 8a1.5 1.5 0 0 1-2.1-2.100l7.2-7.2"/>', smile: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14c.8 1.3 2 2 3.5 2s2.7-.7 3.5-2M9 9.700v.1M15 9.700v.1"/>', mic: '<rect x="9" y="3.5" width="6" height="10.5" rx="3"/><path d="M5.5 11.500c.3 3.7 2.8 6 6.5 6s6.2-2.3 6.5-6M12 17.500v3"/>', up: '<path d="M12 19V5M6 11l6-6 6 6"/>', reply: '<path d="M10 6 4.5 11.5 10 17M4.5 11.500H14c3.5 0 5.5 2 5.5 5.500V18"/>', all: '<path d="M8 6 2.5 11.5 8 17M12.5 6 7 11.500l5.5 5.500M7 11.500h8c3.5 0 5.5 2 5.5 5.500V18"/>', fwd: '<path d="m14 6 5.5 5.500L14 17M19.5 11.500H10c-3.5 0-5.5 2-5.5 5.500V18"/>', x: '<path d="m6 6 12 12M18 6 6 18"/>', check: '<path d="m5 12.5 4.5 4.500L19 7.5"/>', checks: '<path d="m2.5 12.5 4.5 4.500L16 7.500M11 16l1 1 9.5-9.5"/>', clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.500V12l3 2"/>', stamp: '<path d="M5 4.500h14v15H5z" stroke-dasharray="2.2 1.8"/><path d="M8.5 8h7v8h-7z"/>', lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8 10.500V8a4 4 0 0 1 8 0v2.5"/>', pin: '<path d="M9 4h6l-.7 6 3.2 3.500h-11L9.7 10zM12 13.500V20"/>', mute: '<path d="M6 16.500h12l-1.5-2.500V10a4.5 4.5 0 0 0-8-2.800M7.5 10v4L6 16.500M10.5 19.500h3M4 4l16 16"/>', bell: '<path d="M6 16.500h12L16.5 14v-4a4.5 4.5 0 0 0-9 0v4zM10.5 19.500h3"/>', copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.500v-4h-11v11h4"/>', down: '<path d="M12 4.500V15M7 10.5 12 15.500l5-5M5 19.500h14"/>', file: '<path d="M14 4H6.500v16h11V7.500zM14 4v3.500h3.5"/>', plus: '<path d="M12 5v14M5 12h14"/>', group: '<circle cx="8" cy="9" r="2.8"/><circle cx="16" cy="9" r="2.8"/><path d="M3 18.500c.4-2.9 2.3-4.5 5-4.5 1.7 0 3.1.6 4 1.8.9-1.2 2.3-1.8 4-1.8 2.7 0 4.6 1.6 5 4.5"/>', shield: '<path d="M12 3.5 5 6v5.500c0 4.3 2.9 7.4 7 9 4.1-1.6 7-4.7 7-9V6z"/><path d="m9 12 2.2 2.200L15.2 10"/>', poll: '<path d="M5 19.500V11M12 19.500v-15M19 19.500V14"/>', coin: '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 8h3.700a2 2 0 0 1 0 4H9.500zM9.5 12h4.200a2 2 0 0 1 0 4H9.500zM9.5 8v8"/>', warn: '<path d="M12 4 3 19.500h18zM12 10v4.500M12 17v.1"/>', edit: '<path d="M4.5 19.500l1-4L16 5l3 3L8.5 18.500z"/>', half: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>', out: '<path d="M10 4.500H5v15h5M14 8l4.5 4-4.5 4M18.5 12H9.5"/>', info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8v.1"/>', tag: '<path d="M4 4h8l8 8-8 8-8-8zM8 8v.1"/>', timer: '<circle cx="12" cy="13.5" r="7"/><path d="M12 9.500v4M9.5 3.500h5"/>', list: '<path d="m4 7 1.500 1.500L8.500 5.500M4 13l1.500 1.500 3-3M4 19l1.500 1.500 3-3M12 7h8M12 13h8M12 19h8"/>', fwd2: '<path d="M9.500 5.500 16 12l-6.500 6.500"/>', play: '<path d="M8 5.500v13l10.500-6.500z" fill="currentColor"/>', pause: '<path d="M8.500 6v12M15.500 6v12" stroke-width="3"/>', face: '<path d="M4 8V5.500A1.500 1.500 0 0 1 5.500 4H8M16 4h2.500A1.500 1.500 0 0 1 20 5.500V8M20 16v2.500a1.500 1.500 0 0 1-1.500 1.500H16M8 20H5.500A1.500 1.500 0 0 1 4 18.500V16M9 9.500v1M15 9.500v1M12 9.500v3.500M9.500 15.500c1.500 1.200 3.500 1.200 5 0"/>', cal: '<rect x="4" y="5.5" width="16" height="14" rx="2.500"/><path d="M4 10h16M8.500 3.500v4M15.500 3.500v4"/>', print: '<path d="M7 9V4h10v5M7 17H4.500v-6.500A1.500 1.500 0 0 1 6 9h12a1.500 1.500 0 0 1 1.500 1.500V17H17M7 14h10v6H7z"/>', quick: '<path d="M4 5.500h16v11H10l-4 3.500v-3.500H4zM8 9.500h8M8 12.500h5"/>', select: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="m8.500 12.200 2.500 2.500 4.500-5"/>', dev: '<rect x="3.5" y="5" width="12" height="9" rx="1.5"/><path d="M2 18h11"/><rect x="15.5" y="9" width="6" height="11" rx="1.5"/>',
};
const NS = 'http://www.w3.org/2000/svg';
export function icon(name, cls = '') { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ic ' + cls); s.setAttribute('aria-hidden', 'true'); s.innerHTML = P[name] || ''; return s; }
export const ib = (name, label, onclick, attrs = {}) => el('button', { type: 'button', class: 'ib', 'aria-label': label, title: label, onclick, ...attrs }, icon(name));
export const btn = (label, onclick, cls = '', ic = null) => el('button', { type: 'button', class: 'btn ' + cls, onclick }, ic ? icon(ic) : null, el('span', {}, label));
export const mark = () => { const s = document.createElementNS(NS, 'svg'), u = document.createElementNS(NS, 'use'); u.setAttribute('href', '#mark'); s.append(u); s.setAttribute('aria-hidden', 'true'); return s; };

export function toast(text, action, ms = 4500) {
  const t = el('div', { class: 'toast' }, el('span', {}, text)), box = $('#toasts');
  if (action) t.append(el('button', { type: 'button', onclick: () => { t.remove(); action[1](); } }, action[0]));
  box.append(t); while (box.children.length > 3) box.firstChild.remove();
  const timer = setTimeout(() => t.remove(), ms); return () => { clearTimeout(timer); t.remove(); };
}
let openSheets = [];
export function sheet(title, ...body) {
  const from = document.activeElement, box = el('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabindex: '-1' }), veil = el('div', { class: 'veil' }, box);
  const close = () => { if (!veil.isConnected) return; veil.remove(); openSheets = openSheets.filter((x) => x !== o); if (o.onclose) o.onclose(); if (from && from.isConnected) from.focus(); };
  const o = { box, close, onclose: null };
  box.append(el('div', { class: 'hd' }, el('h2', {}, title), ib('x', 'Close', close)), ...body.flat().filter(Boolean));
  let down = null; veil.addEventListener('pointerdown', (e) => { down = e.target; }); veil.addEventListener('click', (e) => { if (e.target === veil && down === veil && !o.stay && ![...box.querySelectorAll('input,textarea')].some((i) => i.type !== 'checkbox' && i.value && !i.readOnly && i.type !== 'search')) close(); });
  veil.addEventListener('keydown', (e) => { if (e.key !== 'Tab') return; const f = [...box.querySelectorAll('button,input,textarea,select,a[href]')].filter((x) => !x.disabled && x.offsetParent); if (!f.length) return; if (e.shiftKey && (document.activeElement === f[0] || document.activeElement === box)) { e.preventDefault(); f.at(-1).focus(); } else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); } });
  $('#sheets').append(veil); openSheets.push(o); (box.querySelector('[autofocus]') || box).focus();
  return o;
}
export const topSheet = () => openSheets.at(-1) || null;
export const closeSheets = () => { for (const s of [...openSheets]) s.close(); };
export function ask(title, text, yes, { danger = false, no = 'Cancel' } = {}) {
  return new Promise((ok) => { let v = false; const s = sheet(title, el('p', {}, text), el('div', { class: 'end' }, btn(no, () => s.close()), btn(yes, () => { v = true; s.close(); }, danger ? 'warn' : 'main'))); s.onclose = () => ok(v); s.box.querySelector('.end .btn:last-child').focus(); });
}
let openMenu = null;
export function closeMenu() { if (openMenu) { const m = openMenu; openMenu = null; m.node.remove(); if (m.from?.isConnected) m.from.focus({ preventScroll: true }); return true; } return false; }
/** items: [icon, label, fn, cls] | null for a line | a node */
export function menu(at, items) {
  closeMenu();
  const node = el('div', { class: 'menu', role: 'menu' }, items.filter((x) => x !== false && x !== undefined).map((i) => (i === null ? el('hr') : i instanceof Node ? i : el('button', { type: 'button', role: 'menuitem', class: i[3] || '', onclick: () => { closeMenu(); i[2](); } }, icon(i[0]), el('span', {}, i[1])))));
  document.body.append(node);
  const r = at.getBoundingClientRect ? at.getBoundingClientRect() : { left: at.x, right: at.x, top: at.y, bottom: at.y }, w = node.offsetWidth, H = window.visualViewport && visualViewport.scale < 1.05 ? visualViewport.height : innerHeight; // with a phone's keyboard open there is less room than the window says
  node.style.maxHeight = `${Math.round(H - 16)}px`; const h = node.offsetHeight;
  node.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.right - w > 8 ? r.right - w : r.left))}px`;
  node.style.top = `${r.bottom + h + 12 < H ? r.bottom + 4 : r.top - h - 4 >= 8 ? r.top - h - 4 : Math.max(8, H - h - 8)}px`;
  openMenu = { node, from: at.focus ? at : null };
  node.querySelector('button')?.focus({ preventScroll: true });
  node.addEventListener('keydown', (e) => { const b = [...node.querySelectorAll('button')], i = b.indexOf(document.activeElement); if (e.key === 'ArrowDown') { e.preventDefault(); b[(i + 1) % b.length].focus(); } if (e.key === 'ArrowUp') { e.preventDefault(); b.at(i - 1).focus(); } });
}
document.addEventListener('pointerdown', (e) => { if (openMenu && !openMenu.node.contains(e.target)) { const t = openMenu.from; openMenu.node.remove(); openMenu = null; if (t && t.contains(e.target)) { const stop = (x) => { x.stopPropagation(); x.preventDefault(); }; document.addEventListener('click', stop, { capture: true, once: true }); setTimeout(() => document.removeEventListener('click', stop, true), 400); } } }, true);

export async function copy(text, said = 'Copied') {
  try { await navigator.clipboard.writeText(text); } catch { const t = el('textarea', { value: text, style: 'position:fixed;opacity:0' }); document.body.append(t); t.select(); document.execCommand('copy'); t.remove(); }
  toast(said, null, 1800);
}
export function save(bytes, name, type = 'application/octet-stream') { const a = el('a', { href: URL.createObjectURL(new Blob([bytes], { type })), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 20000); }

/** Light formatting: **bold**, *italic*, `code`, ``` blocks, > quotes, - lists, web links. */
export function rich(text, { links = true, find = '' } = {}) {
  const out = el('div', { class: 'tx', translate: 'no' });
  const plain = (s, into) => { if (!find) { into.append(s); return; } const l = s.toLowerCase(), f = find.toLowerCase(); let i = 0, j; while ((j = l.indexOf(f, i)) >= 0) { into.append(s.slice(i, j), el('mark', {}, s.slice(j, j + f.length))); i = j + f.length; } into.append(s.slice(i)); };
  const inline = (s, into) => {
    const re = /`([^`\n]+)`|\*\*([^*\n]+)\*\*|(?<![\w*])\*([^*\n]+)\*(?![\w*])|(https?:\/\/[^\s<>"'`]+)/g; let i = 0, m;
    while ((m = re.exec(s))) {
      plain(s.slice(i, m.index), into);
      if (m[1]) into.append(el('code', {}, m[1])); else if (m[2]) { const b = el('strong'); inline(m[2], b); into.append(b); } else if (m[3]) { const b = el('em'); inline(m[3], b); into.append(b); }
      else { const u = m[4].replace(/[.,;:!?)\]]+$/, ''); let ok = null; try { ok = new URL(u); } catch { /* not a link */ } if (links && ok && !ok.username) into.append(el('a', { href: ok.href, target: '_blank', rel: 'noopener noreferrer nofollow' }, ok.hostname.startsWith('xn--') || /\.xn--/.test(ok.hostname) ? ok.href : u)); else into.append(u); re.lastIndex = m.index + u.length; }
      i = re.lastIndex;
    }
    plain(s.slice(i), into);
  };
  const parts = String(text).split(/```(?:\w*\n)?([\s\S]*?)```/);
  parts.forEach((p, k) => {
    if (k % 2) { out.append(el('pre', {}, p.replace(/\n$/, ''))); return; }
    let block = null, kind = ''; const lines = p.split('\n');
    lines.forEach((ln, n) => {
      const q = /^> ?(.*)$/.exec(ln), li = /^[-•] (.+)$/.exec(ln), want = q ? 'blockquote' : li ? 'ul' : '';
      if (want !== kind) { block = want ? el(want) : null; kind = want; if (block) out.append(block); }
      if (li) { const x = el('li'); inline(li[1], x); block.append(x); } else if (q) { if (block.childNodes.length) block.append('\n'); inline(q[1], block); } else { inline(ln, out); if (n < lines.length - 1 && !/^(> ?|[-•] )/.test(lines[n + 1])) out.append('\n'); }
    });
  });
  return out;
}
