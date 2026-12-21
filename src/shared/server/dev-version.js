import { execFileSync } from 'node:child_process';
import { withoutOpenknxEnv } from './access/child-env.js';

export const DEV_HASH_TTL_MS = 1500;

export function createDevHash({ cwd, live = false, ttlMs = DEV_HASH_TTL_MS, exec = execFileSync, now = Date.now } = {}) {
  let value = null;
  let at = null;
  const ermittle = () => {
    try {
      value = String(exec('git', ['rev-parse', '--short', 'HEAD'], { cwd, encoding: 'utf8', windowsHide: true, timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'], env: withoutOpenknxEnv(process.env) })).trim() || null;
    } catch { value = null; }
    at = now();
  };
  ermittle();
  return () => {
    if (live && now() - at >= ttlMs) ermittle();
    return value;
  };
}

export function aboutVersion(version, devHash, shown = null) {
  if (shown) return { version: shown, hash: null };
  return version ? { version, hash: null } : { version: null, hash: devHash?.() ?? null };
}
