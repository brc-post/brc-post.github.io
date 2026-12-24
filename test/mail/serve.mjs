// A real relay plus the test page, for page_test.py.
import { startRelay } from '../../relay/server.mjs';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
await startRelay({ port: 8791 });
createServer((q, r) => { const p = new URL(q.url, 'http://x').pathname.replace(/^\/mail\//, '').replace(/^$/, 'index.html'); try { const b = readFileSync(`build/mail-test/${p}`); r.writeHead(200, { 'content-type': p.endsWith('.html') ? 'text/html' : p.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }); r.end(b); } catch { r.writeHead(404); r.end(); } }).listen(8792, () => console.log('ready'));
