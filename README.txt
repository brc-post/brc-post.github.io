BRC Post
========

Sign it. Seal it. Postmark it. Messages and files, with BrowserCoin (BRC) addresses.
Use it online:  https://brc-post.github.io/
Or download it: dist/brc-post.html, one file that also works offline.
Nothing about you, your keys, letters or files is ever sent. Its one connection
is fetching the public drand time beacon when you postmark a file (untick
"Also prove when it was made" to skip it; drand's servers see your IP address,
like any website). The page can reach nothing else.
English / 中文: the button in the top bar switches the page to Simplified Chinese.
It changes only the words shown, never keys, addresses, codes or what you type.

BRC Works: Vault (backups, https://pb-hash.github.io/brc-vault/) · Pulse (the live
BrowserCoin network dashboard, https://pb-hash.github.io/brc-pulse/) · Post.
Independent tools by pb-hash. Not part of the official BrowserCoin project.

What it does
------------
Sign      Prove a coin address is yours by locking a tiny amount in the official
          app with a phrase made here (your key never leaves that app), or sign
          at once with your BRC Post mailbox. Anyone can check either.
Seal      Write a letter only one mailbox can open, anonymous or signed inside
          the encryption. Send it as a link or as a block of text.
Secret    Write to someone with no mailbox: they get a link, and you tell them
words     five words another way. No app, account or BrowserCoin needed.
Postmark  Prove a file existed by a date. Only its fingerprint goes on the chain.
Received  Paste or open anything made here: a letter, a link, a signature, a
          postmark receipt. It goes to the right place by itself.
People    Give the mailboxes you write to a name. Kept on your device only.

Keys: BRC Post never takes a key that can hold coins. Wallet files, private
keys, recovery words and coin backups are refused and not kept. It uses its own
mailbox key, made here, locked with your password (the same way as a BRC Vault
backup) and saved as brc-mailbox-key-....json. The unlocked key stays in memory
only and is wiped when the mailbox locks, after 10 minutes without use, or when
the page closes.

Formats (v1)
------------
Signed message: Ed25519 signature over
  "BrowserCoin Signed Message v1\nAddress: <64 hex>\nMessage:\n<message>"
The opening label means a message signature can never be a coin transaction
(transfers start with the chain id 0xc01dfeed, locks with "LOCK", script
redeems sign a 32-byte hash). Messages are normalised (NFC, LF line endings,
no trailing spaces, invisible characters removed) before signing and checking.
Signing refuses hidden or direction-changing characters, lines starting with
> or ``` (chat apps rewrite those), and look-alike BRC markers.
Verification is strict: canonical signatures only (zip215 off), and the
address must be a clean prime-order key. Small-order and torsioned addresses
are refused, so no address can "sign" without a real private key.

Sealed note: recipient Ed25519 key -> X25519; one-time X25519 key per note;
HKDF-SHA256(shared, salt = one-time key || recipient X25519 key,
info "BRC Post v1") -> 32-byte key + 24-byte nonce; XChaCha20-Poly1305 with
associated data "BRCSEAL1" || recipient address.
Body: version, flags, text length (2 bytes), a 96-byte sender slot (sender
address + signature, all zeros when anonymous, so signed and anonymous notes
are the same size), the text, zero padding to a multiple of 64 bytes.
The optional sender signature covers
"BrowserCoin Sealed Note v1\n" || recipient address || one-time key || text.
The recipient can show others that the sender wrote it.

Letter with secret words (since 0.9.0): five words picked at random from the
2,048-word BIP39 English list (55 bits; never chosen by a person), joined by
single spaces -> scrypt (N = 2^17, r = 8, p = 1, 16-byte random salt; 128 MB a
guess) -> 32-byte key; XChaCha20-Poly1305 with a random 24-byte nonce and
associated data "BRCWORDS1" || version || log2(N) || salt.
Payload: version (1), log2(N) (17), salt, nonce, ciphertext. Body: text length
(2 bytes), text, zero padding to a multiple of 64 bytes. Only N = 2^17 is
accepted when opening, so a link can't ask for a huge amount of memory. It says
nothing about who wrote it, and the link works for as long as someone has it.
Code: src/pass-core.js. Tests: test/pass.test.mjs (includes a second reading of
the format with Node's own scrypt).

Links: https://brc-post.github.io/#words=, #letter= and #signed= carry the
letter or signed message after the #, which a browser doesn't send to the site.
Whatever carries the link (a chat, an email) does have a copy of the locked
letter, and so may the browser's history, or a service that syncs it.
Base64url; #letter= is the 32-byte mailbox address, then the sealed payload.
The page takes it out of the address bar as soon as it is read, but can't take
it out of the history. #to=<address>
starts a letter to a mailbox.
Limit: no forward secrecy. If a wallet key leaks, past notes to it can be read.

Raffle (for BRC Pulse): entrants sign raffleEntryText(height). Only ELIGIBLE
addresses count (for example, addresses that mined a block before a snapshot
height announced in advance), because new wallets cost nothing. The organiser
publishes raffleListHash(entries) before the block, and drawRaffle refuses a
list that doesn't match it. Winner = sorted entries at
SHA-256("BRC raffle v1\n" + height + "\n" + block hash) mod count.
Keep the prize well under the 50 BRC block reward, so the block's miner has no
reason to throw away a block to change the result.

Build and test
--------------
  npm install
  npm test        core tests, independent Python/OpenSSL cross-check,
                  build, headless-browser page checks
  npm run build   writes dist/brc-post.html and dist/SHA256.txt

Builds are reproducible: the build label comes from the code, not the clock.

Status
------
Independent review (Oct 30, 2026): no critical or high findings. All medium
and low findings fixed, each with a regression test: keyless and torsioned
signatures (strict verification), raffle flooding (eligibility list, height
normalised, published list hash checked), an address pasted as a key (now needs
an explicit "this is my address" confirmation), messages that couldn't verify,
hidden characters, signed/anonymous size difference, and loader leftovers.

Later versions had further reviews by independent AI agents, with every finding
fixed (see CHANGES.txt). It has had no professional human audit. The secret-words
letters added in 0.9.0 are covered by tests and by the author's own review only.
