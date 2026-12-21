import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { buildStyleguide, STYLEGUIDE_OUT } from '../shared/build.js';
import { PORTS } from '../../src/shared/core/ports.js';
import { devHost, devHostLabel } from '../shared/dev-host.mjs';

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

const root = STYLEGUIDE_OUT;
await buildStyleguide({ out: root });
const port = process.env.PORT || process.argv[2] || PORTS.styleguide;
const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end('400'); }
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(root, p);
  if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('404'); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
const HOST = devHost(process.env);
server.listen(port, HOST, () => console.log(`Musterseite auf http://${devHostLabel(HOST)}:${port}/${HOST === '127.0.0.1' ? '' : ' (nicht nur lokal erreichbar: OPENKNX_DEV_HOST)'}`));
