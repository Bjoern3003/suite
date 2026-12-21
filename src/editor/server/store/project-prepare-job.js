import path from 'node:path';
import { format } from 'node:util';
import v8 from 'node:v8';
import { dataLayout } from '../../../shared/repo/data-layout.mjs';
import { createCatalog } from './catalog.js';
import { createLiftRunner } from './knxprod-lift-runner.js';
import { createProjects } from './projects.js';
import { discardDeferred, flushDeferred, setDeferHold } from './projects/deferred.js';
import { setTmpTag } from './projects/io.js';
import { holdAlive } from './projects/work-owner.js';
import { createStateStore } from './state.js';

const LEVELS = ['log', 'info', 'warn', 'error'];
const view = (u8) => (u8 ? Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength) : null);
const heapTight = () => { const h = v8.getHeapStatistics(); return h.used_heap_size > h.heap_size_limit / 3; };
const plain = (o) => { try { return o && JSON.parse(JSON.stringify(o)); } catch { return null; } };

function lazyCatalog(dataDir) {
  let real = null;
  const of = () => (real ??= createCatalog({ dataDir, stateStore: createStateStore({ dataDir }) }));
  return { listProducts: () => of().listProducts(), getFile: (id) => of().getFile(id), getEntry: (id) => of().getEntry(id) };
}

export async function runPrepareJob({ id, prepare: job, key, stop, port }) {
  const post = (m) => port.postMessage({ id, ...m });
  const level = () => Atomics.load(stop, 0);
  for (const l of LEVELS) console[l] = (...args) => post({ console: { level: l, text: format(...args) } });
  const dir = path.join(dataLayout(job.dataDir).editor.projects, job.prj);
  const secrets = key ? { cipher: { key: view(key.key), salt: view(key.salt), kdf: key.kdf }, zip: view(key.zip), plain: view(key.plain) } : null;
  let ctx = null;
  let answer = null;
  let held = false;
  port.on('message', (m) => { if (m.id === id && m.hold !== undefined) { answer?.(m.hold); answer = null; } });
  const holdHost = async () => { held = await new Promise((resolve) => { answer = resolve; post({ hold: true }); }); return held; };
  const releaseHost = () => {
    if (!held) return;
    held = false;
    flushDeferred(dir);
    post({ release: true });
  };
  let out;
  try {
    setDeferHold(() => level() > 1 || job.mode === 'facts');
    setTmpTag(job.tag);
    holdAlive(job.hostToken);
    const store = createProjects({
      dataDir: job.dataDir, catalog: lazyCatalog(job.dataDir), backup: () => job.backup, liftRunner: createLiftRunner({ inline: true }),
      ...(job.parser !== undefined && { modelDiskOpts: { parser: job.parser } }),
      guest: { token: job.token, hostToken: job.hostToken, hostRaise: job.hostRaise, stopped: () => level() > 0, heapTight, holdHost, releaseHost, ready: (c) => { ctx = c; } },
    });
    if (secrets) ctx.keys.set(job.prj, secrets);
    for (const k of job.checked) ctx.prepareChecked.add(k);
    for (const k of job.failed) ctx.prepareFailed.add(k);
    const opts = { progress: (progress) => post({ progress }), log: (text) => post({ log: text }) };
    let ids = null;
    if (job.mode === 'products') out = { result: await ctx.convertProducts(job.prj, { ...opts, stop: () => level() > 0 }) };
    else if (job.mode === 'facts') out = { result: await ctx.factsJob(job.prj, job.items ?? [], { stop: () => level() > 0 }) };
    else {
      const plan = await ctx.preparePlan(job.prj);
      out = { result: plan ? await ctx.runPrepare(job.prj, plan, { ...opts, signal: { get aborted() { return level() > 0; } }, planned: (x) => { ids = x; post({ planned: x }); } }) : { devices: { done: 0, total: 0, failed: 0 }, interrupted: level() > 0, ms: 0, longestMs: 0 } };
    }
    if (!level()) {
      store.settlePrune();
      await store.modelDisk.settle();
    }
    out = { done: { ...out, ids, checked: [...ctx.prepareChecked].filter((k) => !job.checked.includes(k)), failed: [...ctx.prepareFailed].filter((k) => !job.failed.includes(k)) } };
  } catch (e) {
    out = e?.extra?.code === 'productsOld' && 'failed' in e.extra ? { done: { productsOld: plain(e.extra.failed) } }
      : { error: { message: String(e?.message ?? e), ...(Number.isInteger(e?.status) && typeof e.text === 'string' && { status: e.status, text: e.text, extra: plain(e.extra), params: plain(e.params) }) } };
  }
  try { if (level() > 1 || job.mode === 'facts') discardDeferred(dir); else flushDeferred(dir); } catch (e) { console.warn(`Aufgeschobene Dateien nicht geschrieben (${e?.message ?? e}).`); }
  ctx?.keys.clear();
  if (secrets) for (const b of [secrets.cipher.key, secrets.cipher.salt, secrets.zip, secrets.plain]) b?.fill(0);
  post(out);
}
