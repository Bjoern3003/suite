#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runServerProcess, plainEnv } from './main.mjs';
import { passwortAusArgumenten } from '../../shared/server/access/passwort-arg.js';

export * from './main.mjs';

function isDirectRun() {
  try { return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href; } catch { return false; }
}
export const direktArgumente = (argv, env = process.env) => passwortAusArgumenten(argv, env, 'OPENKNX_PASSWORD');
if (isDirectRun()) {
  const d = direktArgumente(process.argv.slice(2));
  if (d.fehler) { console.error(`Error: ${d.fehler}`); process.exit(2); }
  runServerProcess(plainEnv(), d.argv);
}
