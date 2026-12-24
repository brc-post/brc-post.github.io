// Words letters and carry links: node test/pass.test.mjs (after npm test has bundled build/seal-core.mjs)
import assert from 'node:assert/strict';
import { scryptSync, webcrypto } from 'node:crypto';
import { pass as P, seal as S, vault as V } from '../build/pass-core.mjs';
import { xchacha20poly1305 } from '@noble/ciphers/chacha';
if (!globalThis.crypto) globalThis.crypto = webcrypto;
let n = 0; const ok = (t) => { n++; console.log('ok -', t); };
const rejects = async (f, re, what) => { await assert.rejects(f, re); ok(what); };

const words = P.makeWords();
assert.equal(words.length, 5); assert.equal(P.wordsProblem(words), '');
const seen = new Set(); for (let i = 0; i < 400; i++) for (const w of P.makeWords()) seen.add(w); assert.ok(seen.size > 1100, `${seen.size}`);
ok('five words from the list, and they vary');

const secret = '  The gate code is 4471#\r\n\tDon\'t text it.  \n仓库密码 🔑\n';
const L = await P.lockWithWords(secret, words);
const o = await P.openWithWords(L.payload, words);
assert.equal(o.message, secret.replace(/\r\n/g, '\n')); assert.equal(o.hidden, false); ok('opens to exactly the same text, spaces and tabs included');
assert.equal((await P.openWithWords(L.payload, P.readWords(` ${words.join(', ').toUpperCase()}. `))).message, o.message); ok('capitals, commas and extra spaces in the typed words are fine');
assert.equal((await P.openWithWords(P.parseWordsLetter('> ' + L.armored.split('\n').join('\n> ')), words)).message, o.message); ok('the text block works too, even quoted in a chat');
const link = P.readCarryLink(L.link); assert.equal(link.kind, 'words'); assert.deepEqual(P.fromBase64Url(link.code), L.payload); ok('the link carries the same letter');

// The format, rebuilt with node's own scrypt rather than this code's.
{ const p = L.payload, key = scryptSync(words.join(' '), p.slice(2, 18), 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 });
  const aad = Buffer.concat([Buffer.from('BRCWORDS1'), p.slice(0, 18)]), body = xchacha20poly1305(new Uint8Array(key), p.slice(18, 42), new Uint8Array(aad)).decrypt(p.slice(42));
  assert.equal(new TextDecoder().decode(body.slice(2, 2 + ((body[0] << 8) | body[1]))), o.message); assert.equal(body.length % 64, 0); }
ok('an independent reading of the format agrees (node scrypt)');

const other = words.slice(); other[0] = other[0] === 'zoo' ? 'abandon' : 'zoo';
await rejects(() => P.openWithWords(L.payload, other), /don't open this letter/, 'one wrong word does not open it');
await rejects(() => P.openWithWords(L.payload, [...words].reverse().join() === words.join() ? other : [...words].reverse()), /don't open/, 'the right words in the wrong order do not open it');
for (const i of [3, 20, 50, L.payload.length - 1]) { const bad = L.payload.slice(); bad[i] ^= 1; await assert.rejects(() => P.openWithWords(bad, words)); } ok('a change anywhere in the letter makes it refuse');
{ const big = L.payload.slice(); big[1] = 30; await rejects(() => P.openWithWords(big, words), /damaged/, 'a link asking for a huge amount of memory is refused before any work'); }
{ const cut = L.payload.slice(0, -5); await rejects(() => P.openWithWords(cut, words), /missing/, 'a cut-off link says so'); }
await rejects(() => P.openWithWords(L.payload, words.slice(1)), /should be 5 words. You typed 4/, 'four words are refused with a reason');
await rejects(() => P.openWithWords(L.payload, ['abandn', ...words.slice(1)]), /Word 1 isn't one/, 'a misspelt word is pointed at by number, never repeated');
await rejects(() => P.lockWithWords('   ', words), /Write a letter/, 'an empty letter is refused');
await rejects(() => P.lockWithWords('é'.repeat(2049), words), /up to 4,096 bytes/, 'a letter over the limit is refused');
assert.equal((await P.openWithWords((await P.lockWithWords('é'.repeat(2048), words)).payload, words)).message.length, 2048); ok('a letter at the limit works');
assert.equal((await P.openWithWords((await P.lockWithWords('pay \u202Eevil', words)).payload, words)).hidden, true); ok('direction-changing characters are flagged');
assert.notDeepEqual((await P.lockWithWords('a', words)).payload, (await P.lockWithWords('a', words)).payload); ok('the same letter never locks the same way twice');

// Links for letters sealed to a mailbox, and signed messages
const w = V.newWallet(), from = V.newWallet();
for (const text of ['Hi', 'x'.repeat(4096), '你好 👋']) {
  const note = S.sealNote(w.address, text, from), k = P.readCarryLink(P.sealedToLink(note.armored)); assert.equal(k.kind, 'letter');
  assert.equal(P.linkToSealed(k.code), note.armored); assert.equal(S.openNote(P.linkToSealed(k.code), w).message, text);
}
ok('a sealed letter survives the trip through a link, character for character');
const sm = S.signMessage(from, 'This address is mine.\n\nSigned today. 签名'), sk = P.readCarryLink(P.signedToLink(sm.armored)); assert.equal(P.linkToSigned(sk.code), sm.armored); assert.equal(S.verifySigned(P.linkToSigned(sk.code)).valid, true); ok('so does a signed message');
assert.throws(() => P.linkToSigned(P.toBase64Url(new TextEncoder().encode('hello'))), /damaged/); assert.throws(() => P.linkToSealed('AAAA'), /missing/); assert.throws(() => P.fromBase64Url('a+b'), /damaged/);
assert.equal(P.readCarryLink('https://evil.example/brc-post.github.io/#words=AAAA'), null); assert.equal(P.readCarryLink('https://brc-post.github.io.evil.example/#words=AAAA'), null); assert.equal(P.readCarryLink(`https://brc-post.github.io/#to=${w.address}`), null);
ok('damaged links and other sites\' links are not taken');
console.log(`${n} words-letter tests passed`);
