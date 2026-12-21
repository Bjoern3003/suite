import path from 'node:path';
import { parseDataArg, suiteRoot } from '../../shared/repo/data-layout.mjs';

export const DATA_ARG = '--data';

export function dataDirFromArgs(argv = []) {
  const v = parseDataArg(argv);
  return v ? path.resolve(v) : '';
}

export function withoutDataArg(argv = []) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const s = String(argv[i]);
    if (s === DATA_ARG) { if (argv[i + 1] !== undefined && !String(argv[i + 1]).startsWith('--')) i++; continue; }
    if (s.startsWith(`${DATA_ARG}=`)) continue;
    out.push(argv[i]);
  }
  return out;
}

export function devDataDir(argv, repoWurzel) {
  return path.resolve(dataDirFromArgs(argv) || suiteRoot({ mode: 'dev', repoRoot: repoWurzel }));
}

export function builtDataDir(argv, repoWurzel = null) {
  return dataDirFromArgs(argv) || (repoWurzel ? path.resolve(suiteRoot({ mode: 'dev', repoRoot: repoWurzel })) : suiteRoot({ mode: 'docker' }));
}
