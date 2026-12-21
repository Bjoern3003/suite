import fs from 'node:fs';
import { writeFileDurable } from '../../shared/server/durable-write.js';

export const RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
export const RETRY_MAX_MS = 1500;
export const RETRY_ASYNC_MAX_MS = 30000;

export { writeFileDurable };

const FSYNC_UNSUPPORTED = ['EINVAL', 'ENOTSUP', 'EPERM', 'ENOSYS'];
const DIR_IGNORED = ['EINVAL', 'ENOTSUP', 'EPERM', 'ENOSYS', 'EISDIR', 'EACCES', 'EBADF'];
export async function fsyncTree(root, { skip = [], fsImpl = fs, platform = process.platform, tick = async () => {}, every = 16, parallel: parallelIn = 8, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), maxMs = RETRY_MAX_MS, now = Date.now } = {}) {
  const files = [];
  const dirs = [];
  const walk = (dir) => {
    dirs.push(dir);
    for (const e of fsImpl.readdirSync(dir, { withFileTypes: true })) {
      const p = dir + '/' + e.name;
      if (dir === root && skip.includes(e.name)) continue;
      if (e.isDirectory()) walk(p); else if (e.isFile()) files.push(p);
    }
  };
  walk(root);
  const parallel = Number.isFinite(parallelIn) && parallelIn >= 1 ? Math.floor(parallelIn) : 1;
  const fp = fsImpl.promises;
  const openHandle = fp?.open
    ? (p) => fp.open(p, 'r+')
    : async (p) => { const fd = fsImpl.openSync(p, 'r+'); return { sync: async () => fsImpl.fsyncSync(fd), close: async () => fsImpl.closeSync(fd) }; };
  const openRetry = async (p) => {
    const start = now();
    let wait = 20;
    for (;;) {
      try { return await openHandle(p); } catch (e) {
        const left = maxMs - (now() - start);
        if (!RETRY_CODES.has(e?.code) || left <= 0 || failed) throw e;
        await sleep(Math.min(wait, left));
        wait = Math.min(wait * 2, 500);
      }
    }
  };
  let n = 0;
  let next = 0;
  let failed = false;
  let firstErr = null;
  let tickChain = Promise.resolve();
  const worker = async () => {
    while (!failed && next < files.length) {
      const p = files[next++];
      try {
        const h = await openRetry(p);
        try {
          try { await h.sync(); } catch (e) { if (!FSYNC_UNSUPPORTED.includes(e?.code)) throw e; }
        } finally { await h.close(); }
        if (++n % every === 0) { tickChain = tickChain.then(() => tick()); await tickChain; }
      } catch (e) { failed = true; firstErr ??= e; throw e; }
    }
  };
  await Promise.allSettled(Array.from({ length: Math.max(1, Math.min(parallel, files.length)) }, worker));
  if (firstErr) throw firstErr;
  if (platform === 'win32') return;
  for (const d of dirs.reverse()) {
    let fd;
    try { fd = fsImpl.openSync(d, 'r'); } catch (e) { if (DIR_IGNORED.includes(e?.code)) continue; throw e; }
    try {
      try { fsImpl.fsyncSync(fd); } catch (e) { if (!DIR_IGNORED.includes(e?.code)) throw e; }
    } finally { fsImpl.closeSync(fd); }
  }
}

const SLEEP = new Int32Array(new SharedArrayBuffer(4));
export function sleepSync(ms) { Atomics.wait(SLEEP, 0, 0, ms); }
const sleepAsync = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const defaultLog = (m) => console.warn(m);

function report(log, from, to, code, start, now, attempts, ok) {
  log(`fs-retry: rename ${ok ? 'gelang erst' : 'scheiterte trotz Wiederholung'} (${code}) → ${to} nach ${now() - start} ms, ${attempts} Versuchen`);
}

export function renameSync(from, to, { fsImpl = fs, sleep = sleepSync, maxMs = RETRY_MAX_MS, now = Date.now, log = defaultLog } = {}) {
  const start = now();
  let wait = 20;
  let attempts = 0;
  let code = null;
  for (;;) {
    attempts++;
    try {
      fsImpl.renameSync(from, to);
      if (attempts > 1) report(log, from, to, code, start, now, attempts, true);
      return;
    } catch (e) {
      const left = maxMs - (now() - start);
      if (!RETRY_CODES.has(e?.code) || left <= 0) {
        if (attempts > 1 && RETRY_CODES.has(e?.code)) report(log, from, to, e.code, start, now, attempts, false);
        throw e;
      }
      code = e.code;
      sleep(Math.min(wait, left));
      wait = Math.min(wait * 2, 500);
    }
  }
}

export function rmSync(file, { fsImpl = fs, sleep = sleepSync, maxMs = RETRY_MAX_MS, now = Date.now } = {}) {
  const start = now();
  let wait = 20;
  for (;;) {
    try {
      fsImpl.rmSync(file, { force: true });
      return;
    } catch (e) {
      const left = maxMs - (now() - start);
      if (!RETRY_CODES.has(e?.code) || left <= 0) throw e;
      sleep(Math.min(wait, left));
      wait = Math.min(wait * 2, 500);
    }
  }
}

export async function renameAsync(from, to, { fsImpl = fs, sleep = sleepAsync, maxMs = RETRY_ASYNC_MAX_MS, now = Date.now, log = defaultLog } = {}) {
  const start = now();
  let wait = 20;
  let attempts = 0;
  let code = null;
  for (;;) {
    attempts++;
    try {
      fsImpl.renameSync(from, to);
      if (attempts > 1) report(log, from, to, code, start, now, attempts, true);
      return;
    } catch (e) {
      const left = maxMs - (now() - start);
      if (!RETRY_CODES.has(e?.code) || left <= 0) {
        if (attempts > 1 && RETRY_CODES.has(e?.code)) report(log, from, to, e.code, start, now, attempts, false);
        throw e;
      }
      code = e.code;
      await sleep(Math.min(wait, left));
      wait = Math.min(wait * 2, 500);
    }
  }
}
