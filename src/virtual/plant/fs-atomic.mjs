import fs from 'node:fs';
import path from 'node:path';
import { N_ } from '../bridge/editor-core.mjs';
import { writeFileAtomicDurable } from '../bridge/server-durable.mjs';

export const RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
export const RETRY_MAX_MS = 1500;
export const RETRY_ASYNC_MAX_MS = 10000;

const SLEEP = new Int32Array(new SharedArrayBuffer(4));
const sleepSync = (ms) => { Atomics.wait(SLEEP, 0, 0, ms); };
const sleepAsync = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
let counter = 0;

function note(log, code, file, start, now, attempts, ok) {
  if (!log) return;
  log(ok ? N_('Der Zugriff auf „{file}“ gelang erst nach {ms} ms und {attempts} Versuchen ({code})') : N_('Der Zugriff auf „{file}“ scheiterte trotz Wiederholung nach {ms} ms und {attempts} Versuchen ({code})'),
    { file, ms: now() - start, attempts, code });
}

function run(step, { file, maxMs, now, log, pause }) {
  const start = now();
  let wait = 20;
  let attempts = 0;
  let code = null;
  const fail = (e) => {
    const left = maxMs - (now() - start);
    if (!RETRY_CODES.has(e?.code) || left <= 0) {
      if (attempts > 1 && RETRY_CODES.has(e?.code)) note(log, e.code, file, start, now, attempts, false);
      throw e;
    }
    code = e.code;
    const ms = Math.min(wait, left);
    wait = Math.min(wait * 2, 500);
    return ms;
  };
  const done = () => { if (attempts > 1) note(log, code, file, start, now, attempts, true); };
  return { attempt: () => { attempts++; return step(); }, fail, done, pause };
}

function syncLoop(step, o) {
  const r = run(step, o);
  for (;;) {
    try { r.attempt(); r.done(); return; } catch (e) { r.pause(r.fail(e)); }
  }
}
async function asyncLoop(step, o) {
  const r = run(step, o);
  for (;;) {
    try { r.attempt(); r.done(); return; } catch (e) { await r.pause(r.fail(e)); }
  }
}

const options = (o, maxMs, sleep) => ({ fsImpl: fs, now: Date.now, log: null, ...o, maxMs: o.maxMs ?? maxMs, pause: o.sleep ?? sleep });

export function freeAsideName(alt, { fsImpl = fs } = {}) {
  const numbered = (n) => (/\.alt\./.test(alt) ? String(alt).replace(/\.alt(?=\.)/, `.alt-${n}`) : `${alt}.${n}`);
  let name = alt;
  for (let n = 2; fsImpl.existsSync(name); n++) name = numbered(n);
  return name;
}

function writeStep(file, text, fsImpl, backup) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${++counter}.tmp`);
  return () => writeFileAtomicDurable(file, text, { fsImpl, tmp, backup });
}

export function writeFileAtomicSync(file, text, o = {}) {
  const x = options(o, RETRY_MAX_MS, sleepSync);
  syncLoop(writeStep(file, text, x.fsImpl, o.backup ?? null), { ...x, file });
}
export function writeFileAtomic(file, text, o = {}) {
  const x = options(o, RETRY_ASYNC_MAX_MS, sleepAsync);
  return asyncLoop(writeStep(file, text, x.fsImpl, o.backup ?? null), { ...x, file });
}
export function readFileSync(file, o = {}) {
  const x = options(o, RETRY_MAX_MS, sleepSync);
  let data;
  syncLoop(() => { data = x.fsImpl.readFileSync(file); }, { ...x, file });
  return data;
}
export function removeFileSync(file, o = {}) {
  const x = options(o, RETRY_MAX_MS, sleepSync);
  syncLoop(() => x.fsImpl.rmSync(file, { force: true }), { ...x, file });
}
export function removeFile(file, o = {}) {
  const x = options(o, RETRY_ASYNC_MAX_MS, sleepAsync);
  return asyncLoop(() => x.fsImpl.rmSync(file, { force: true }), { ...x, file });
}
export function moveFileSync(from, to, o = {}) {
  const x = options(o, RETRY_MAX_MS, sleepSync);
  syncLoop(() => x.fsImpl.renameSync(from, to), { ...x, file: to });
}
export function moveFile(from, to, o = {}) {
  const x = options(o, RETRY_ASYNC_MAX_MS, sleepAsync);
  return asyncLoop(() => x.fsImpl.renameSync(from, to), { ...x, file: to });
}
