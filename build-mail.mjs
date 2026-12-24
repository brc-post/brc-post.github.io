// Builds BRC Mail (docs/mail/): one page with everything inside it, a small helper for
// notifications and opening offline, and a single-file copy in dist/ for looking at.
//   relays.json      the relays this copy may talk to. Empty: practice mode only.
//   BRC_RELAYS=...   test builds: a comma-separated list instead, written to build/mail-test/
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

const read = (p) => readFileSync(p, 'utf8'), test = !!process.env.BRC_RELAYS;
const relays = test ? process.env.BRC_RELAYS.split(',') : JSON.parse(read('relays.json'));
for (const r of relays) { const u = new URL(r); if (u.origin !== r || (u.protocol !== 'https:' && !test)) throw new Error(`bad relay ${r}`); }
const { mailVersion, mailTile } = JSON.parse(read('package.json'));
if (!/^\d+\.\d+\.\d+(-test\.\d+)?$/.test(mailVersion)) throw new Error('bad mailVersion');

const base = { bundle: true, format: 'iife', target: ['es2022'], legalComments: 'none', write: false };
const worker = (await build({ ...base, entryPoints: ['src/mail/stamp-worker.js'] })).outputFiles[0].text;
const app = readdirSync('src/mail/app').filter((f) => f.endsWith('.js')).sort().map((f) => read(`src/mail/app/${f}`)).join('\n');
let js = (await build({ ...base, stdin: { contents: app, resolveDir: resolve('src/mail/app'), sourcefile: 'app.js' }, define: { __STAMP_WORKER__: JSON.stringify(worker), __RELAY_LIST__: JSON.stringify(relays) } })).outputFiles[0].text;
js = js.replace(/<\/(script)/gi, '<\\/$1').replaceAll('__VERSION__', mailVersion);
const post = read('build.mjs'), mit = post.slice(post.indexOf(' *   Permission is hereby granted'), post.indexOf(' *   SOFTWARE.`')).trimEnd() + '\n *   SOFTWARE.';
js = `/*! BRC Mail ${mailVersion}, part of BRC Works. MIT License.
 * Includes @noble/ciphers, @noble/curves, @noble/ed25519, @noble/hashes, @noble/post-quantum, @scure/base and
 * @scure/bip39 (Paul Miller), qrcode-generator (Kazuhiko Arase), and Sandglass from BrowserCoin
 * (github.com/swompythesecond/BrowserCoin), each under the MIT License:
${mit}
 */\n${js}`;
const buildId = createHash('sha256').update(js).digest('hex').slice(0, 8);
js = js.replaceAll('__BUILD__', buildId);

const index = read('src/index.html'), light = index.match(/:root \{[\s\S]*?\n\}/)[0], dark = index.match(/:root\[data-theme="dark"\] \{[\s\S]*?\n\}/)[0];
const font = (f, file) => `@font-face { font-family: "${f}"; font-weight: 100 900; font-display: swap; src: url(data:font/woff2;base64,${readFileSync(file).toString('base64')}) format("woff2"); }`;
const svg = read('brand/brc-post-mark.svg');
let html = read('src/mail/index.html')
  .replace('/*__FONTS__*/', () => `/* Geist © Vercel, SIL Open Font License 1.1 */\n${font('Geist', 'fonts/Geist-Variable.subset.woff2')}\n${font('Geist Mono', 'fonts/GeistMono-Variable.subset.woff2')}`)
  .replace('/*__TOKENS__*/', () => `${light}\n${dark}`).replace('/*__CSS__*/', () => read('src/mail/mail.css'))
  .replace('/*__MARK__*/', () => read('brand/mark-inner.txt').trim()).replace('/*__MARK_VIEW__*/', () => svg.match(/viewBox="([^"]+)"/)[1])
  .replace('/*__FAVICON__*/', () => 'data:image/svg+xml,' + encodeURIComponent(svg.trim())).replace('/*__APP__*/', () => js)
  .replace('__RELAYS__', relays.length ? relays.flatMap((r) => [r, r.replace(/^http/, 'ws')]).join(' ') : "'none'");
html = html.replace("'__SCRIPT_HASH__'", `'sha256-${createHash('sha256').update(html.match(/<script>([\s\S]*?)<\/script>/)[1]).digest('base64')}'`);
if (html.match(/<script/g).length !== 1) throw new Error('Expected exactly one script tag');
if (!mailTile || /-test/.test(mailVersion)) html = html.replace('</title>', '</title>\n<meta name="robots" content="noindex, nofollow">');
const single = html.replace(/<!--SITE-ONLY-->[\s\S]*?<!--\/SITE-ONLY-->\n?/, ''), site = html.replace(/<!--\/?SITE-ONLY-->/g, '');

const dir = test ? 'build/mail-test' : 'docs/mail';
mkdirSync(dir, { recursive: true }); mkdirSync('dist', { recursive: true });
writeFileSync(`${dir}/index.html`, site);
writeFileSync(`${dir}/sw.js`, read('src/mail/sw.js').replace('__BUILD__', buildId));
writeFileSync(`${dir}/manifest.webmanifest`, JSON.stringify({ name: 'BRC Mail', short_name: 'BRC Mail', description: 'Letters and chats only you and they can read.', start_url: './', scope: './', display: 'standalone', background_color: '#f5f6f8', theme_color: '#f5f6f8', icons: [192, 512].map((n) => ({ src: `icon-${n}.png`, sizes: `${n}x${n}`, type: 'image/png', purpose: 'any maskable' })) }));
for (const n of [192, 512]) copyFileSync(`brand/mail-icon-${n}.png`, `${dir}/icon-${n}.png`);
if (test) console.log(`${dir} for ${relays.join(', ')}`);
else { writeFileSync('dist/brc-mail.html', single); console.log(`docs/mail/index.html ${(site.length / 1024).toFixed(0)} KB  sha256 ${createHash('sha256').update(site).digest('hex')}`); }
