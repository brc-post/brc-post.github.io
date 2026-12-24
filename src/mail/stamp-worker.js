// Runs apart from the page so making a stamp never freezes it.
import { mineProof, unhex } from './wire.js';
self.onmessage = (e) => {
  const { to, root, day, proof, price } = e.data; let last = Date.now(), done = 0;
  const n = mineProof(to, unhex(root, 32), day, proof, price, undefined, (i) => { const t = Date.now(); if (t - last > 200) { self.postMessage({ proof, more: i - done }); done = i; last = t; } return true; });
  self.postMessage({ proof, n });
};
