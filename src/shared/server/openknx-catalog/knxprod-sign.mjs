import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { N_ } from '../../core/i18n.js';
import { withoutOpenknxEnv } from '../access/child-env.js';

export const KPS_TIMEOUT_MS = 2 * 60 * 1000;
export const KPS_NAME = 'kps.exe';

export class KnxprodSignError extends Error {
  constructor(code, text, params = null) {
    super(params ? text.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? '')) : text);
    this.name = 'KnxprodSignError';
    this.code = code;
    this.text = text;
    this.params = params;
  }
}

export const SIGN_REASONS = Object.freeze(['unsupported', 'no-ets', 'failed']);
const unsupported = () => new KnxprodSignError('unsupported', N_('Das Signieren ist auf diesem System nicht verfügbar'));
const noEts = () => new KnxprodSignError('no-ets', N_('Keine passende ETS gefunden'));
const failed = (reason) => new KnxprodSignError('failed', N_('Signieren fehlgeschlagen: {reason}'), { reason });
const aborted = () => new KnxprodSignError('aborted', N_('Das Signieren wurde abgebrochen'));

export function runKps(file, args, { cwd, timeoutMs = KPS_TIMEOUT_MS, signal = null, spawnImpl = spawn } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { resolve({ code: null, signal: null, timedOut: false, aborted: true }); return; }
    let child;
    try {
      child = spawnImpl(file, args, { cwd, shell: false, windowsHide: true, stdio: 'ignore', env: withoutOpenknxEnv(process.env) });
    } catch (e) { reject(e); return; }
    let timedOut = false;
    let wasAborted = false;
    let settled = false;
    const kill = () => { try { child.kill(); } catch { } };
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
    timer.unref?.();
    const onAbort = () => { wasAborted = true; kill(); };
    signal?.addEventListener('abort', onAbort, { once: true });
    const end = () => { settled = true; clearTimeout(timer); signal?.removeEventListener('abort', onAbort); };
    child.once('error', (e) => { if (settled) return; end(); reject(e); });
    child.once('exit', (code, sig) => { if (settled) return; end(); resolve({ code: code ?? null, signal: sig ?? null, timedOut, aborted: wasAborted }); });
  });
}

export function createKnxprodSigner({ kpsPath = null, platform = process.platform, exists = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }, run = runKps, tmpDir = os.tmpdir(), timeoutMs = KPS_TIMEOUT_MS } = {}) {
  const usable = () => typeof kpsPath === 'string' && kpsPath !== '' && platform === 'win32' && path.win32.isAbsolute(kpsPath) && exists(kpsPath);

  async function sign(bytes, { signal = null } = {}) {
    if (!usable()) throw unsupported();
    if (signal?.aborted) throw aborted();
    const work = fs.mkdtempSync(path.join(tmpDir, 'openknx-kps-'));
    try {
      const input = path.join(work, 'in.knxprod');
      const output = path.join(work, 'out.knxprod');
      fs.writeFileSync(input, bytes);
      let result;
      try {
        result = await run(kpsPath, [input, output], { cwd: work, timeoutMs, signal });
      } catch (e) {
        throw failed(String(e?.code ?? e?.message ?? e));
      }
      if (result?.aborted || signal?.aborted) throw aborted();
      if (result?.timedOut) throw failed(`timeout after ${Math.round(timeoutMs / 1000)} s`);
      if (result?.code === 2) throw noEts();
      if (result?.code !== 0) throw failed(`exit code ${result?.code ?? result?.signal ?? '?'}`);
      let out;
      try { out = fs.readFileSync(output); } catch { throw failed('no output file'); }
      if (!out.length) throw failed('empty output file');
      return out;
    } finally {
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }

  return {
    status: async () => (usable() ? { available: true } : { available: false, reason: 'unsupported' }),
    sign,
  };
}
