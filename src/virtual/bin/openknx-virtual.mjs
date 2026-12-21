#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { main, direktArgumente } from './main.mjs';

export { main, HILFE, repoManifest, direktArgumente } from './main.mjs';

function isDirectRun() {
  try { return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href; } catch { return false; }
}
const built = typeof OPENKNX_VERSION === 'string' ? { suite: true, uiDir: fileURLToPath(new URL('../public/', import.meta.url)), about: { version: OPENKNX_VERSION, buildTime: typeof OPENKNX_BUILD_TIME === 'string' ? OPENKNX_BUILD_TIME : null } } : {};
if (isDirectRun()) {
  const d = direktArgumente(process.argv.slice(2));
  if (d.fehler) { console.error(`Error: ${d.fehler}`); process.exit(2); }
  main(d.argv, { standalone: true, ...(d.password !== undefined ? { password: d.password } : {}), ...built }).then((r) => { if (r.code) process.exit(r.code); });
}
