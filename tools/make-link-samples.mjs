// Writes sample links for BRC Pulse's tests: node tools/make-link-samples.mjs ../brc-pulse/tests/post_links.json (after npm test)
import { writeFileSync } from 'node:fs';
import { pass, seal, vault } from '../build/pass-core.mjs';
const a = vault.newWallet(), b = vault.newWallet();
writeFileSync(process.argv[2], JSON.stringify({
  signer: a.address, to: b.address,
  signed: pass.signedToLink(seal.signMessage(a, 'Sample signed message. 你好').armored),
  letter: pass.sealedToLink(seal.sealNote(b.address, 'Sample letter', a).armored),
  words: (await pass.lockWithWords('Sample', pass.makeWords())).link,
}, null, 1) + '\n');
