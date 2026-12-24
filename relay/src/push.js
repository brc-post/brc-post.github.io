// "You have mail" for a phone whose page is closed. The notification carries nothing:
// no sender, no text. It only wakes the page's own helper, which says there is new mail.
const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const te = new TextEncoder();
export async function sendPush(url, env) {
  const key = await crypto.subtle.importKey('jwk', JSON.parse(env.VAPID_PRIVATE), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const part = (o) => b64u(te.encode(JSON.stringify(o)));
  const data = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(url).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.CONTACT || 'https://brc-post.github.io/' })}`;
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(data));
  const r = await fetch(url, { method: 'POST', redirect: 'manual', headers: { authorization: `vapid t=${data}.${b64u(sig)}, k=${env.VAPID_PUBLIC}`, ttl: '86400', urgency: 'high', 'content-length': '0' } });
  return r.status === 404 || r.status === 410 ? 'gone' : undefined;
}
