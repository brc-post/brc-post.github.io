// Opening the mailbox with a face, a fingerprint or the device's own code, instead of typing the password.
// The browser's passkey gives a secret only after that check (WebAuthn's "prf" extension). A key made from
// it locks one more copy of the mailbox key on this device. Nothing about it goes to the relay or anywhere
// else, and the password keeps working. Without a browser that supports it, nothing here is offered.
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';
import { ed25519 } from '@noble/curves/ed25519';
import { utf8, hex, unhex, b64, unb64, random, isAddress } from './wire.js';
import { sealBytes, openBytes } from './ratchet.js';

const SLOT = 'brc-mail:passkey';
const lockKey = (secret, salt, a) => hkdf(sha256, new Uint8Array(secret), salt, utf8(`BRC Mail v1 passkey ${a}`), 32);
export function keptPasskey(a) {
  try { const o = JSON.parse(localStorage.getItem(SLOT)); return o && o.v === 1 && o.a === a && isAddress(o.a) && /^[0-9a-f]{64}$/.test(o.salt) && typeof o.id === 'string' && typeof o.box === 'string' ? o : null; } catch { return null; }
}
export function forgetPasskey() { try { const o = JSON.parse(localStorage.getItem(SLOT)); localStorage.removeItem(SLOT); if (o?.id) PublicKeyCredential.signalUnknownCredential?.({ rpId: location.hostname, credentialId: o.id.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') })?.catch?.(() => {}); } catch { /* none kept */ } }
export async function passkeyHere() { try { return location.protocol !== 'file:' && !!window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; } }

async function secretOf(id, salt) {
  const c = await navigator.credentials.get({ publicKey: { challenge: random(32), rpId: location.hostname, allowCredentials: [{ type: 'public-key', id: unb64(id) }], userVerification: 'required', timeout: 120000, extensions: { prf: { eval: { first: salt } } } } });
  // The flag that says a face, finger or code was really checked, not just that someone touched the device.
  if (!(new Uint8Array(c.response.authenticatorData)[32] & 4)) throw new Error('not checked');
  return c.getClientExtensionResults().prf?.results?.first || null;
}
/** Makes the passkey and locks a copy of the key with it. False when this browser can't. */
export async function addPasskey(wallet, label) {
  const c = await navigator.credentials.create({ publicKey: { challenge: random(32), rp: { id: location.hostname, name: 'BRC Mail' }, user: { id: random(16), name: label, displayName: label }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' }, timeout: 120000, extensions: { prf: {} } } });
  if (!c.getClientExtensionResults().prf?.enabled) return false;
  const salt = random(32), id = b64(new Uint8Array(c.rawId)), secret = await secretOf(id, salt);
  if (!secret || secret.byteLength < 32) return false;
  const key = lockKey(secret, salt, wallet.address), box = b64(sealBytes(key, wallet.privateKey)); key.fill(0);
  localStorage.setItem(SLOT, JSON.stringify({ v: 1, a: wallet.address, id, salt: hex(salt), box }));
  return true;
}
/** The mailbox key, after the check. Throws when it was cancelled, or when what is kept doesn't fit. */
export async function openPasskey(a) {
  const o = keptPasskey(a); if (!o) throw new Error('none');
  const salt = unhex(o.salt, 32), secret = await secretOf(o.id, salt); if (!secret) throw new Error('none');
  const key = lockKey(secret, salt, a); let privateKey; try { privateKey = openBytes(key, unb64(o.box)); } finally { key.fill(0); }
  if (privateKey.length !== 32 || hex(ed25519.getPublicKey(privateKey)) !== a) throw new Error('wrong key');
  return { privateKey, address: a, purpose: 'mailbox' };
}
