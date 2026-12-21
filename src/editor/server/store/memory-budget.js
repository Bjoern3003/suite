import fs from 'node:fs';
import os from 'node:os';
import v8 from 'node:v8';

export const HARD_LIMIT_MB = 2048;
export const MAIN_RESERVE_MIN_MB = 384;
export const MAIN_RESERVE_MAX_MB = 640;
export const WORKER_OVERHEAD_MB = 192;
export const WORKER_MIN_MB = 256;
export const PART_HEAP_MB = 768;

const MB = 1048576;

export function constrainedBytes() {
  try {
    const c = Number(process.constrainedMemory?.() ?? 0);
    return Number.isFinite(c) && c > 0 && c < 2 ** 50 ? c : null;
  } catch { return null; }
}

const envLimitMb = () => { const n = Number(process.env.OPENKNX_MEMORY_MB); return Number.isFinite(n) && n >= 512 ? Math.floor(n) : null; };

export function memoryBudget({ totalBytes = os.totalmem(), constrained = constrainedBytes(), hardMb = envLimitMb() ?? HARD_LIMIT_MB } = {}) {
  const limitMb = Math.max(512, Math.floor(Math.min(hardMb, totalBytes / MB, constrained ? constrained / MB : Infinity)));
  const mainReserveMb = Math.round(Math.min(MAIN_RESERVE_MAX_MB, Math.max(MAIN_RESERVE_MIN_MB, limitMb * 0.3)));
  const workerMaxMb = Math.max(WORKER_MIN_MB, limitMb - mainReserveMb - WORKER_OVERHEAD_MB);
  return { limitMb, mainReserveMb, overheadMb: WORKER_OVERHEAD_MB, workerMaxMb, partMb: Math.min(PART_HEAP_MB, workerMaxMb) };
}

export function workerFits(needMb, { rssMb = process.memoryUsage.rss() / MB, budget = memoryBudget() } = {}) {
  return rssMb + budget.overheadMb + Math.max(0, needMb) <= budget.limitMb;
}

export function mainFits(needMb, { rssMb = process.memoryUsage.rss() / MB, budget = memoryBudget() } = {}) {
  return rssMb + Math.max(0, needMb) <= budget.limitMb - budget.overheadMb;
}

export function createHeavyGate({ size = 1 } = {}) {
  let busy = 0;
  let light = 0;
  const waiting = [];
  const take = (l) => { busy += 1; if (l) light += 1; };
  const releaser = (l) => {
    let done = false;
    return () => {
      if (done) return;
      done = true;
      busy -= 1;
      if (l) light -= 1;
      while (waiting.length && busy < size) { const w = waiting.shift(); take(w.light); w.resolve(releaser(w.light)); }
    };
  };
  const tryAcquire = ({ light: l = false } = {}) => { if (busy >= size) return null; take(!!l); return releaser(!!l); };
  const acquire = (opts = {}) => { const r = tryAcquire(opts); return r ? Promise.resolve(r) : new Promise((resolve) => { waiting.push({ resolve, light: !!opts.light }); }); };
  return { acquire, tryAcquire, stats: () => ({ size, busy, light, waiting: waiting.length }) };
}
export const heavyBusy = (gate) => { const s = gate?.stats(); return !!s && s.busy > (s.light ?? 0); };

export const EXTERNAL_FACTOR = 2;
export const HEAP_FACTOR = 7;
export const WHOLE_MIN_HEAP_MB = 384;

function parseZipDirectory(size, readAt) {
  try {
    const tailLen = Math.min(size, 65557);
    const tail = readAt(size - tailLen, tailLen);
    let e = -1;
    for (let i = tailLen - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { e = i; break; }
    if (e < 0) return null;
    const dirSize = tail.readUInt32LE(e + 12);
    const dirOffset = tail.readUInt32LE(e + 16);
    if (dirOffset === 0xFFFFFFFF || dirSize === 0xFFFFFFFF || dirOffset + dirSize > size) return null;
    const dir = readAt(dirOffset, dirSize);
    const sizes = new Map();
    for (let p = 0; p + 46 <= dirSize && dir.readUInt32LE(p) === 0x02014b50;) {
      const unc = dir.readUInt32LE(p + 24);
      if (unc === 0xFFFFFFFF) return null;
      const nameLen = dir.readUInt16LE(p + 28);
      sizes.set(dir.toString('utf8', p + 46, p + 46 + nameLen), unc);
      p += 46 + nameLen + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
    }
    return sizes;
  } catch { return null; }
}

export function zipDirectory(file) {
  let fd = null;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    return parseZipDirectory(size, (at, len) => { const b = Buffer.alloc(len); fs.readSync(fd, b, 0, len, at); return b; });
  } catch { return null; } finally { if (fd !== null) { try { fs.closeSync(fd); } catch { } } }
}

export function zipDirectoryOf(source) {
  if (Buffer.isBuffer(source) || source instanceof Uint8Array) return parseZipDirectory(source.length, (at, len) => Buffer.from(source.subarray(at, at + len)));
  return parseZipDirectory(source.size, (at, len) => source.read(at, at + len));
}

export function zipBytesOf(source) {
  const d = zipDirectoryOf(source);
  return d ? [...d.values()].reduce((x, y) => x + y, 0) : null;
}

export const MAIN_HEAP_FACTOR = 3.9;
export function mainLiftLimit(unzippedBytes, { heapLimitMb = Math.floor(v8.getHeapStatistics().heap_size_limit / MB), memoryMb = null } = {}) {
  if (unzippedBytes === null || unzippedBytes === undefined) return null;
  const mb = unzippedBytes / MB;
  const real = memoryMb ?? Math.floor(Math.min(os.totalmem(), constrainedBytes() ?? Infinity) / MB);
  if (mb * MAIN_HEAP_FACTOR > heapLimitMb) return { kind: 'heap', mb: heapLimitMb };
  if (mb * (EXTERNAL_FACTOR + MAIN_HEAP_FACTOR) > real) return { kind: 'memory', mb: real };
  return null;
}

export function zipUncompressedBytes(file) {
  const d = zipDirectory(file);
  if (!d) return null;
  let sum = 0;
  for (const v of d.values()) sum += v;
  return sum;
}

export function wholeHeapMb(unzippedBytes, workerMaxMb) {
  if (unzippedBytes === null || unzippedBytes === undefined) return workerMaxMb;
  const mb = unzippedBytes / MB;
  const left = workerMaxMb - Math.ceil(mb * EXTERNAL_FACTOR);
  return left >= Math.max(WHOLE_MIN_HEAP_MB, Math.ceil(mb * HEAP_FACTOR)) ? left : null;
}

export const ENTRY_MODELS = {
  light: { baseMb: 130, rssPerMb: 7.5, heapPerMb: 3.5 },
  staged: { baseMb: 130, rssPerMb: 7.5, heapPerMb: 3.5 },
};
export const TREE_MODELS = {
  light: { baseMb: 130, rssPerMb: 19, heapPerMb: 11 },
  staged: { baseMb: 130, rssPerMb: 33, heapPerMb: 25 },
};
export const MAIN_SPARE_MB = 200;

export const entryModelOf = (job) => (job?.kind === 'app' && job.staged === true ? ENTRY_MODELS.staged : ENTRY_MODELS.light);

export function entryJobHeaps(entryBytes, { workerMaxMb, partMb, model = ENTRY_MODELS.staged }) {
  const mb = entryBytes / MB;
  const rssCap = workerMaxMb + WORKER_OVERHEAD_MB + MAIN_SPARE_MB;
  const need = Math.ceil(mb * model.heapPerMb);
  const big = Math.min(workerMaxMb, Math.floor(rssCap - model.baseMb - mb * (model.rssPerMb - model.heapPerMb)));
  if (big < need) return null;
  const first = Math.min(partMb, big);
  return { first, second: big > first ? big : null };
}

export function treeMaxBytes(job, { workerMaxMb }) {
  const m = job?.kind === 'app' && job.staged === true ? TREE_MODELS.staged : TREE_MODELS.light;
  const rssCap = workerMaxMb + WORKER_OVERHEAD_MB + MAIN_SPARE_MB;
  const mb = Math.min(workerMaxMb / m.heapPerMb, (rssCap - m.baseMb) / m.rssPerMb);
  return Math.max(0, Math.floor(mb * MB));
}

export const ENTRY_JOB_KINDS = new Set(['early', 'app', 'facts']);

export function entryBytesOf(job) {
  if (!ENTRY_JOB_KINDS.has(job?.kind) || !job.file || !job.name) return null;
  return zipDirectory(job.file)?.get(job.name) ?? null;
}
