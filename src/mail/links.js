// Links other BRC Works tools make, recognized inside a message so they can be shown as cards.
// Pure functions: nothing is fetched, and nothing here decides that something is true.
import { linkToSealed, linkToSigned } from '../pass-core.js';
import { parseSealed, openNote, verifySigned } from '../seal-core.js';

export const POST = 'https://brc-post.github.io/', PULSE = 'https://pb-hash.github.io/brc-pulse/', VAULT = 'https://pb-hash.github.io/brc-vault/', MAIL = 'https://brc-post.github.io/mail/';
const RE = /https:\/\/(?:brc-post\.github\.io\/(?:mail\/)?|pb-hash\.github\.io\/brc-pulse\/)#[A-Za-z0-9_=&%.-]+/g;

/** One link → what it is, or null when it isn't one of ours or carries something odd. */
export function readLink(url) {
  let m;
  if ((m = /^https:\/\/pb-hash\.github\.io\/brc-pulse\/#block=([1-9]\d{0,8})&p=([1-9]\d{0,4})(?:&(?:to|amt)=[0-9a-f.]+)*$/.exec(url))) return { k: 'pay', h: Number(m[1]), p: Number(m[2]) };
  if ((m = /^https:\/\/pb-hash\.github\.io\/brc-pulse\/#block=([1-9]\d{0,8})$/.exec(url))) return { k: 'block', h: Number(m[1]) };
  if ((m = /^https:\/\/pb-hash\.github\.io\/brc-pulse\/#my=([0-9a-fA-F]{64})$/.exec(url))) return { k: 'coin', a: m[1].toLowerCase() };
  if ((m = /^https:\/\/brc-post\.github\.io\/(?:mail\/)?#to=([0-9a-fA-F]{64})$/.exec(url))) return { k: 'box', a: m[1].toLowerCase() };
  if ((m = /^https:\/\/brc-post\.github\.io\/#(letter|words|signed)=([A-Za-z0-9_-]{40,60000})$/.exec(url))) {
    try {
      if (m[1] === 'letter') return { k: 'letter', a: parseSealed(linkToSealed(m[2])).to, code: m[2] };
      if (m[1] === 'signed') return { k: 'signed', s: verifySigned(linkToSigned(m[2])), code: m[2] };
      return { k: 'words', code: m[2] };
    } catch { return { k: 'broken' }; }
  }
  return null;
}
/** The links in a text that get a card (three at most), and the text without them. */
const cut = (s, ch) => { let n = s.length; while (n && s[n - 1] === ch) n--; return s.slice(0, n); }; // a loop: /x+$/ is slow on long runs
const seen = new Map();
export function findLinks(text) {
  const t = String(text || ''); if (!t.includes('github.io/')) return { cards: [], rest: t };
  if (!seen.has(t)) { if (seen.size > 300) seen.clear(); seen.set(t, look(t)); }
  return seen.get(t);
}
export const forgetLinks = () => seen.clear();
function look(t) {
  const cards = [];
  const rest = t.replace(RE, (raw) => {
    const url = cut(raw, '.'), c = cards.length < 3 ? readLink(url) : null;
    if (!c) return raw;
    cards.push({ ...c, url }); return raw.slice(url.length);
  });
  return { cards, rest: cards.length ? rest.split('\n').map((l) => l.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim() : t };
}
/** A letter sealed in BRC Post, opened with this mailbox. Same key, so there is no need to go there. */
export const openSealed = (code, wallet) => openNote(linkToSealed(code), wallet);
/** Something pasted by a person that should be a payment link. A bare "123456 7" is not enough: people mistype. */
export function readPayLink(text) { const m = /#block=([1-9]\d{0,8})&p=([1-9]\d{0,4})/.exec(String(text)); return m && /pb-hash\.github\.io\/brc-pulse\//.test(text) ? { k: 'pay', h: Number(m[1]), p: Number(m[2]) } : null; }
/** Pulse watching for what was asked: it says by itself when the payment is in the chain. */
export const wantUrl = (q, ts) => {
  const n = [...String(q.n || '')].slice(0, 40).join('').replace(/\p{Surrogate}/gu, ''); // half an emoji can't go in a link
  return `${PULSE}#my=${q.a}&want=${q.v}&since=${Math.floor(ts / 1000)}${n ? `&for=${encodeURIComponent(n)}` : ''}`;
};
export const payUrl = (l, ask) => `${PULSE}#block=${l.h}&p=${l.p}${ask ? `&to=${ask.a}&amt=${ask.v}` : ''}`;
