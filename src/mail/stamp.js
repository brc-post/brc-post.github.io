// Makes stamps on up to four cores at once.
import { hex, today, PROOFS, mineProof } from './wire.js';
const WORKER = typeof __STAMP_WORKER__ === 'string' ? __STAMP_WORKER__ : '';
let url = null;
export function makeStamp(to, root, price, now, onProgress = () => {}) {
  const day = today(now), cores = Math.max(1, Math.min(PROOFS, (navigator.hardwareConcurrency || 2) - (navigator.hardwareConcurrency > 2 ? 1 : 0)));
  return new Promise((ok, no) => {
    const n = [], todo = [...Array(PROOFS).keys()], ws = []; let left = PROOFS, hashes = 0;
    const end = () => { for (const x of ws) x.terminate(); };
    const tell = () => onProgress(Math.min(0.97, ((PROOFS - left) / PROOFS) * 0.5 + (1 - Math.exp(-hashes / price)) * 0.5));
    const slow = async () => { try { for (let i = 0; i < PROOFS; i++) { let start = null; const lim = 6; for (;;) { let c = 0; start = null; const r = mineProof(to, root, day, i, price, undefined, () => ++c < lim); if (r) { n[i] = r; break; } hashes += lim; tell(); await new Promise((r2) => setTimeout(r2, 0)); } left--; } ok({ day, n }); } catch (e) { no(e); } };
    try {
      url ??= URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' }));
      const give = (x) => { const p = todo.shift(); if (p == null) { x.terminate(); return; } x.postMessage({ to, root: hex(root), day, proof: p, price }); };
      let failed = false;
      for (let i = 0; i < cores; i++) {
        const x = new Worker(url); ws.push(x);
        x.onerror = (e) => { e.preventDefault?.(); if (failed) return; failed = true; end(); left = PROOFS; slow(); };
        x.onmessage = (e) => { if (e.data.more) { hashes += e.data.more; tell(); return; } n[e.data.proof] = e.data.n; left--; tell(); if (!left) { end(); onProgress(1); ok({ day, n }); } else give(x); };
        give(x);
      }
    } catch { end(); slow(); }
  });
}
