import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { buildViewer, VIEWER_OUT } from '../shared/build.js';
import { createRebuilder, createViewerSwap, viewerOptions, WATCH_PATHS } from './viewer-rebuild.js';
import { repoRoot } from '../../src/shared/repo/root.mjs';
import { devHost, devHostLabel } from '../shared/dev-host.mjs';

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.json': 'application/json; charset=utf-8' };

const ROOT = repoRoot(import.meta.url);
process.env.OPENKNX_DEV_BUILD ??= '1';
const EXAMPLES = path.join(ROOT, 'build', 'viewer-examples');
const { port, build, watch } = viewerOptions(process.argv.slice(2), process.env);

const OUT = build ? VIEWER_OUT : (process.env.OPENKNX_VIEWER_OUT || VIEWER_OUT);
const swap = createViewerSwap({ out: OUT, build: buildViewer, fs });
if (build) await buildViewer({ out: OUT });
else if (!fs.existsSync(path.join(OUT, 'index.html'))) {
  console.error(`Kein gebauter Viewer unter ${path.relative(ROOT, OUT) || OUT} – erst bauen: npm run build:viewer (oder gleich mit Neubau starten: npm run start:viewer:dev)`);
  process.exit(1);
}
const rebuild = () => swap.rebuild();
const server = http.createServer((req, res) => {
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); return res.end('400'); }
  if (p.endsWith('/')) p += 'index.html';
  let base = swap.root();
  if (p.startsWith('/viewer-examples/')) { base = EXAMPLES; p = p.slice('/viewer-examples'.length); }
  const f = path.join(base, p);
  if (!f.startsWith(base + path.sep) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('404'); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.once('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} ist bereits belegt – läuft dort schon ein anderes Programm? Anderen Port wählen: node scripts/viewer/serve-viewer.js <Port>` : e.message);
  process.exit(1);
});
const HOST = devHost(process.env);
server.listen(port, HOST, () => {
  console.log(`OpenKNX Viewer auf http://${devHostLabel(HOST)}:${port}/${HOST === '127.0.0.1' ? '' : ' (nicht nur lokal erreichbar: OPENKNX_DEV_HOST)'}`);
  if (!watch) return;
  const rebuilder = createRebuilder({ build: rebuild });
  for (const rel of WATCH_PATHS) {
    try { fs.watch(path.join(ROOT, rel), { recursive: true }, () => rebuilder.trigger()); } catch (e) { console.error(`Beobachten von ${rel} nicht möglich: ${e.message}`); }
  }
  console.log('Änderungen unter src/viewer/, src/shared/ und scripts/shared/build.js bauen den Viewer neu (--no-watch schaltet das ab).');
});
