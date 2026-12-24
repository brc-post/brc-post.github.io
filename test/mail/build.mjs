// Test builds. "fast" swaps the slow stamp hash for a quick one, so hundreds of messages take seconds.
import { build } from 'esbuild';
const base = { bundle: true, format: 'esm', platform: 'neutral', logLevel: 'error' };
await build({ ...base, entryPoints: ['test/mail/entry.js'], outfile: 'build/mail-core.mjs' });
await build({ ...base, entryPoints: ['relay/src/entry-node.js'], outfile: 'relay/build/relay-core.mjs' });
await build({ ...base, entryPoints: ['test/mail/entry.js'], outfile: 'build/mail-fast.mjs', plugins: [{ name: 'fast', setup(b) { b.onLoad({ filter: /mail[\\/]sandglass\.js$/ }, () => ({ contents: "import { sha256 } from '@noble/hashes/sha2'; export const sandglassHash = (x) => sha256(x);", loader: 'js', resolveDir: process.cwd() })); } }] });
