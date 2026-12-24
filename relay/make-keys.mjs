// Makes the two secrets a relay needs. Run: node relay/make-keys.mjs
import { webcrypto as c } from 'node:crypto';
const k = await c.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
console.log('VAPID_PUBLIC=' + Buffer.from(await c.subtle.exportKey('raw', k.publicKey)).toString('base64url'));
console.log('VAPID_PRIVATE=' + JSON.stringify(await c.subtle.exportKey('jwk', k.privateKey)));
console.log('IP_SALT=' + Buffer.from(c.getRandomValues(new Uint8Array(24))).toString('base64url'));
