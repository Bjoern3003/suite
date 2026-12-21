import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { grossesLaufwerk } from './laufwerk.mjs';

export const ROOT_PACKAGE_NAME = 'openknx-suite';

function startDir(start) {
  let p;
  if (start instanceof URL) p = fileURLToPath(start);
  else if (typeof start === 'string' && /^file:/i.test(start)) p = fileURLToPath(start);
  else if (typeof start === 'string' && start !== '') p = path.resolve(start);
  else throw new TypeError(`repoRoot: Startpfad fehlt oder ist kein Pfad (${String(start)})`);
  try { if (!fs.statSync(p).isDirectory()) p = path.dirname(p); } catch { p = path.dirname(p); }
  return p;
}

const isRoot = (dir) => {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).name === ROOT_PACKAGE_NAME; } catch { return false; }
};

export function repoRoot(start = process.cwd()) {
  const from = startDir(start);
  for (let dir = from; ; dir = path.dirname(dir)) {
    if (isRoot(dir)) return grossesLaufwerk(dir);
    if (path.dirname(dir) === dir) break;
  }
  throw new Error(`Repo-Wurzel nicht gefunden: keine package.json mit "name": "${ROOT_PACKAGE_NAME}" oberhalb von ${from} (Startpfad ${String(start)})`);
}

export function mainCheckoutRoot(root) {
  const dotGit = path.join(root, '.git');
  let st;
  try { st = fs.statSync(dotGit); } catch { return null; }
  if (st.isDirectory()) return root;
  try {
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, 'utf8'));
    if (!m) return null;
    const gitdir = path.resolve(root, m[1]);
    let common = path.resolve(gitdir, '..', '..');
    try { common = path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim()); } catch { }
    return path.dirname(common);
  } catch { return null; }
}

export function lokaleDatei(root, rel, { main = mainCheckoutRoot(root) } = {}) {
  for (const base of [root, main]) {
    if (!base) continue;
    const p = path.join(base, ...rel.split('/'));
    if (fs.existsSync(p)) return p;
  }
  return null;
}
