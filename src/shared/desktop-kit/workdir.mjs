import fs from 'node:fs';
import path from 'node:path';
import { repoRoot } from '../repo/root.mjs';
import { LAYOUT } from '../repo/layout.mjs';

export const REPO_ROOT = repoRoot(import.meta.url);

const BUILD = LAYOUT.build.out;

export function outputDirs(name, repo = REPO_ROOT) {
  return { out: path.join(repo, BUILD, name), work: path.join(repo, BUILD, 'tmp', name) };
}

export function assertWorkDir(dir, repo = REPO_ROOT) {
  const base = path.resolve(repo, BUILD, 'tmp');
  const rel = path.relative(base, path.resolve(dir));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Arbeitsordner ${dir} liegt nicht unter ${base} – nichts gelöscht.`);
  }
  return path.resolve(dir);
}

const LOCKED = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);

export function prepareWorkDir(dir, repo = REPO_ROOT, { warn = (m) => console.warn(m), fsImpl = fs } = {}) {
  const abs = assertWorkDir(dir, repo);
  fsImpl.mkdirSync(abs, { recursive: true });
  const skipped = [];
  for (const name of fsImpl.readdirSync(abs)) {
    try { fsImpl.rmSync(path.join(abs, name), { recursive: true, force: true }); } catch (e) {
      if (!LOCKED.has(e?.code)) throw e;
      skipped.push(name);
    }
  }
  if (skipped.length) {
    warn(`Warning: could not remove ${skipped.join(', ')} in ${abs} (in use, probably a running program started from there). Kept; the build continues. `
      + 'Start the program from the output directory in the output directory instead (the build copies the exe there).');
  }
  return abs;
}

export function assertOutDir(dir, repo = REPO_ROOT) {
  const base = path.resolve(repo, BUILD);
  const abs = path.resolve(dir);
  const rel = path.relative(base, abs);
  if (!/^[a-z]+-desktop$/.test(rel)) {
    throw new Error(`Ausgabeordner ${dir} ist kein build/<name>-desktop unter ${base} – nichts gelöscht.`);
  }
  return abs;
}

export function prepareOutDir(dir, version, { all = false, repo = REPO_ROOT, warn = (m) => console.warn(m), fsImpl = fs } = {}) {
  const abs = assertOutDir(dir, repo);
  fsImpl.mkdirSync(abs, { recursive: true });
  const skipped = [];
  for (const e of fsImpl.readdirSync(abs)) {
    if (!all && e.includes(`-${version}-`)) continue;
    try { fsImpl.rmSync(path.join(abs, e), { recursive: true, force: true }); } catch (err) {
      if (!LOCKED.has(err?.code)) throw err;
      skipped.push(e);
    }
  }
  if (skipped.length) warn(`Warning: could not remove ${skipped.join(', ')} in ${abs} (in use, probably a running program started from there). Kept; the build continues.`);
  return abs;
}
