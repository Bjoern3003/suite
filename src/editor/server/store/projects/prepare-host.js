import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { isLegacy } from '../../../../shared/server/product-places.js';
import { UPGRADE, workDir } from './base.js';
import { late } from './ctx.js';
import { flushDeferred, hasBarrier } from './deferred.js';
import { rawSize } from './io.js';
import { background } from './xml-doc.js';
import { cachesRenewed, dropDerived, dropMemory } from './derive.js';
import { convertError } from './product-convert.js';
import { holdAlive, releaseOwnedLock } from './work-owner.js';
import { templateBytes } from './model-cache.js';
import { workerFits } from '../memory-budget.js';

export const STOP_MS = 5000;
export const FACTS_WAIT_MS = 200;
const FACTS_RETRY_MS = 1000;
const FACTS_BATCH = 10;
const PROJECT_XML_FACTOR = 4;
export const FACTS_ROOM_TRIES = 30;
const HOLD_MS = 30000;

export function createPrepareHost(ctx) {
  const runner = ctx.prepareRunner;
  if (!runner) return { prepareRunProjects: () => [], prepareRunning: () => false, prepareHeld: () => false, haltPrepare: () => {}, stopPrepare: () => undefined, closePrepare: async () => {}, renewFactsLater: () => {}, settleFactsWorker: async () => {} };
  const { exporting, keys, preparing, prepareChecked, prepareFailed, writeCount } = ctx;
  const { boxOf, dirOf, exists, factsAdopt, factsGather, factsSame, lockState, prepareNeeded, productsRunning, productWritesAt, readProjectShared, refreshFacts, xmlSizes } = late(ctx, 'boxOf', 'dirOf', 'exists', 'factsAdopt', 'factsGather', 'factsSame', 'lockState', 'prepareNeeded', 'productsRunning', 'productWritesAt', 'readProjectShared', 'refreshFacts', 'xmlSizes');
  const setDerivedFrom = ctx.noteDerivedFrom;
  const hold = (ctx.prepareHold = new Set());
  const runs = new Map();
  let closed = false;

  const ownOf = (set, prj) => [...set].filter((k) => k.startsWith(`${prj}|`));
  const blocked = (prj) => (exporting.get(prj) ?? 0) > 0 || ctx.copying.has(prj) || ctx.rekeying.has(prj) || ctx.restoring.has(prj) || ctx.upgrading.has(prj) || ctx.raisePending.has(prj)
    || ctx.appChanging.has(prj) || productsRunning(prj) || !!ctx.api.prepareVeto?.(prj) || ctx.foreignWork(prj);

  async function grant(run) {
    for (const end = performance.now() + HOLD_MS; ; await sleep(100)) {
      if (runs.get(run.prj) !== run || run.level || !exists(run.prj) || lockState(run.prj).locked) return false;
      if (!blocked(run.prj)) break;
      if (performance.now() > end) return false;
    }
    flushDeferred(run.dir);
    hold.add(run.prj);
    run.held = true;
    return true;
  }
  function release(run) {
    if (!run.held) return;
    run.held = false;
    const { prj, dir } = run;
    try {
      ctx.rawSettled?.delete(dir);
      for (const c of [ctx.rawCache, ctx.infoCache, ctx.xmlFiles]) c.delete(prj);
      dropDerived(dir);
      productWritesAt(dir).forget();
      cachesRenewed(prj);
      if (!isLegacy(dir)) {
        dropMemory(prj, 'repaired');
      }
      ctx.factsChecked.delete(prj);
    } finally { hold.delete(prj); for (const fn of run.waiters) fn(); }
  }
  function converted(run, signal) {
    return new Promise((resolve) => {
      const look = () => { if (!isLegacy(run.dir) && !run.held) done(); };
      const done = () => { run.waiters.delete(look); signal?.removeEventListener('abort', done); resolve(); };
      run.waiters.add(look);
      signal?.addEventListener('abort', done, { once: true });
      run.settled.then(done);
      if (signal?.aborted) done(); else look();
    });
  }
  function sweep(run) {
    try { ctx.snapshots.sweepUnfinished(run.prj); } catch (e) { console.warn(`Projekt ${run.prj}: unfertige Sicherungen nicht entfernt (${e?.message ?? e}).`); }
    const cache = path.join(run.dir, 'cache');
    for (const [at, names] of [[cache, () => fs.readdirSync(cache)], [run.dir, () => fs.readdirSync(run.dir)]]) {
      try { for (const n of names()) if (n.endsWith(`.${run.tag}.tmp`)) fs.rmSync(path.join(at, n), { force: true }); } catch { }
    }
  }

  async function start(prj, mode, { progress = () => {}, signal = null, log = (m) => console.log(m) } = {}) {
    for (let other; (other = runs.get(prj)); ) { await other.settled; if (other.level > 1) return { stopped: true, halted: true }; }
    if (closed) return { stopped: true };
    const { cipher } = boxOf(prj);
    const dir = dirOf(prj);
    flushDeferred(dir);
    const token = crypto.randomUUID();
    const run = { prj, dir, level: 0, held: false, dropped: false, tag: `w${token.slice(0, 8)}`, writes: writeCount.get(prj) ?? 0, ids: [], derived: new Map(), waiters: new Set(), listeners: new Set([progress]), step: null };
    const report = (x) => { run.step = x; for (const fn of run.listeners) fn(x); };
    const job = {
      mode, dataDir: ctx.dataDir, prj, token, hostToken: ctx.ownerToken, hostRaise: ctx.raisePending.has(prj), backup: ctx.backup(), parser: ctx.parserSum, tag: run.tag,
      checked: ownOf(prepareChecked, prj), failed: ownOf(prepareFailed, prj),
    };
    const k = keys.get(prj);
    const notAlive = holdAlive(token);
    const had = preparing.has(prj);
    preparing.add(prj);
    const worker = runner.start(job, cipher && { ...cipher, zip: k?.zip, plain: k?.plain }, {
      waiting: () => report({ step: 'waiting' }), started: () => report({ step: 'start' }), planned: (ids) => { run.ids = ids; }, progress: report, log, console: (level, text) => console[level](text), hold: () => grant(run), release: () => release(run),
    });
    run.halt = (n) => { run.level = Math.max(run.level, n); if (n > 1) run.dropped = true; worker.halt(n); };
    run.kill = () => { run.dropped = true; worker.kill(); };
    const abort = () => run.halt(1);
    signal?.addEventListener('abort', abort, { once: true });
    let answer = null;
    const work = (async () => {
      try { answer = await worker.done; return run.level > 1 ? { ...answer, halted: true } : answer; } finally {
        signal?.removeEventListener('abort', abort);
        notAlive();
        releaseOwnedLock(path.dirname(workDir(dir, UPGRADE)), token);
        if (!answer || answer.stopped) sweep(run);
        runs.delete(prj);
        try {
          release(run);
          if (exists(prj)) {
            if (!run.dropped) adopt(run, answer);
            if (run.derived.size) { productWritesAt(dir).forget(); cachesRenewed(prj); setDerivedFrom(prj, run.derived); }
          }
        } finally { if (!had) preparing.delete(prj); }
      }
    })();
    run.settled = work.then(() => {}, () => {});
    runs.set(prj, run);
    if (signal?.aborted) abort();
    return work;
  }
  function adopt(run, answer) {
    const { prj, dir } = run;
    flushDeferred(dir, { barriers: false });
    cachesRenewed(prj);
    if ((writeCount.get(prj) ?? 0) !== run.writes) { if (run.ids.length) refreshFacts(prj, run.ids); return; }
    for (const k of answer?.checked ?? []) prepareChecked.add(k);
    for (const k of answer?.failed ?? []) prepareFailed.add(k);
  }

  const none = (r) => ({ ...(r.halted && { halted: true }), devices: { done: 0, total: 0, failed: 0 }, interrupted: true, ms: 0, longestMs: 0 });
  async function runPrepare(prj, plan, opts) {
    const r = await start(prj, 'prepare', opts);
    if (r.stopped) return none(r);
    if ('productsOld' in r) throw convertError(r.productsOld);
    return { ...r.result, ...(r.halted && { halted: true }) };
  }
  async function ensureProducts(prj, opts = {}) {
    const dir = dirOf(prj);
    const { progress = null, signal = null } = opts;
    const run = runs.get(prj);
    if (run && (isLegacy(dir) || run.held)) {
      if (progress) { run.listeners.add(progress); if (run.step) progress(run.step); }
      try { await converted(run, signal); } finally { run.listeners.delete(progress); }
      if (signal?.aborted || run.level > 1) throw convertError(null);
    }
    if (!isLegacy(dir)) return;
    const r = await start(prj, 'products', opts);
    if (!r.result?.converted && isLegacy(dir)) throw convertError(r.result?.failed ?? null);
  }
  function noteDerivedFrom(prj, map) {
    for (const [id, from] of map) runs.get(prj)?.derived.set(id, from);
    return setDerivedFrom(prj, map);
  }

  function ending(run, n) {
    run.halt(n);
    return (run.ending ??= (async () => {
      const cancel = new AbortController();
      await Promise.race([run.settled, sleep(STOP_MS, undefined, { signal: cancel.signal, ref: false }).catch(() => {})]);
      cancel.abort();
      run.kill();
      await run.settled;
    })());
  }
  const finish = (run, n) => (run.facts ? (run.kill(), run.settled) : ending(run, n));
  const stopPrepare = (prj) => { const run = runs.get(prj); return run && finish(run, 2); };
  async function closePrepare() {
    closed = true;
    clearTimeout(factsTimer);
    factsWanted.clear();
    factsShort.clear();
    await Promise.all([...runs.values()].map((run) => finish(run, 1)));
  }
  const factsWanted = new Map();
  const factsBroken = new Set();
  const factsShort = new Map();
  let factsTimer = null;
  let factsDrain = null;
  const idle = () => new Promise((r) => { setImmediate(r); });
  function armFacts(ms) {
    clearTimeout(factsTimer);
    factsTimer = setTimeout(() => {
      factsTimer = null;
      factsDrain ??= drainFacts().catch((e) => { console.warn(`KO-Angaben nicht im Hintergrund erneuert (${e?.message ?? e}).`); }).finally(() => { factsDrain = null; if (factsWanted.size && !closed) armFacts(FACTS_RETRY_MS); });
    }, ms);
    factsTimer.unref?.();
  }
  const fits = (needMb) => (ctx.workerFits ?? workerFits)(needMb);
  function projectXmlBytes(prj) {
    const box = boxOf(prj);
    let n = rawSize(box, 'project/project.xml') ?? 0;
    for (let i = 0; i < 64; i++) { const x = rawSize(box, `project/${i}.xml`); if (x == null) break; n += x; }
    return n;
  }
  function factsNeedMb(prj, items) {
    let most = 0;
    const sizes = new Map();
    for (const it of items) {
      try {
        const xml = sizes.get(it.pid) ?? sizes.set(it.pid, xmlSizes(prj, it.pid)).get(it.pid);
        most = Math.max(most, templateBytes(xml, it.appId, xml?.byApp?.size));
      } catch { }
    }
    let tree = 0;
    if (items.some((it) => it.xml)) { try { tree = projectXmlBytes(prj) * PROJECT_XML_FACTOR; } catch { tree = 0; } }
    return (most + tree) / 1048576;
  }
  function factsNoRoom(prj, ids) {
    const n = (factsShort.get(prj) ?? 0) + 1;
    if (n < FACTS_ROOM_TRIES) { factsShort.set(prj, n); renewFactsLater(prj, ids); return; }
    factsShort.delete(prj);
    console.warn(`Projekt ${prj}: KO-Angaben nicht im Hintergrund erneuert – kein Platz im Speicherbudget; sie bleiben vorgemerkt.`);
  }
  function renewFactsLater(prj, ids) {
    if (closed || typeof prj !== 'string' || !ids?.length) return;
    const set = factsWanted.get(prj) ?? factsWanted.set(prj, new Set()).get(prj);
    for (const id of ids) set.add(id);
    if (!factsDrain) armFacts(FACTS_WAIT_MS);
  }
  async function settleFactsWorker(rounds = 50) {
    for (let i = 0; i < rounds; i++) {
      if (factsTimer) { clearTimeout(factsTimer); factsTimer = null; }
      if (!factsDrain) {
        if (!factsWanted.size || closed) return;
        armFacts(0);
        await new Promise((r) => { setTimeout(r, 1); });
      }
      await factsDrain;
      await new Promise((r) => { setImmediate(r); });
    }
  }
  function factsHold(prj) {
    try {
      if (!exists(prj) || lockState(prj).locked || isLegacy(dirOf(prj))) return 'drop';
      if (runs.has(prj) || preparing.has(prj) || blocked(prj) || hold.has(prj)) return 'later';
    } catch { return 'drop'; }
    return null;
  }
  async function gatherFacts(prj, ids) {
    const items = [];
    const marks = new Map();
    const later = [];
    const had = ctx.openProjects?.has(prj);
    try {
      const devs = new Map(background(() => readProjectShared(prj).devices).map((d) => [d.id, d]));
      for (let i = 0; i < ids.length; i++) {
        if (i && i % FACTS_BATCH === 0) { await idle(); if (factsHold(prj)) { later.push(...ids.slice(i)); break; } }
        const d = devs.get(ids[i]);
        const g = d ? background(() => factsGather(prj, d)) : null;
        if (!g || factsBroken.has(`${prj}|${d.id}|${g.item.stamp}`)) continue;
        if (g.item.xml && hasBarrier(dirOf(prj))) { later.push(d.id); continue; }
        items.push(g.item);
        marks.set(d.id, { ...g.mark, stamp: g.item.stamp });
      }
    } finally { if (!had) ctx.openProjects?.delete(prj); }
    return { items, marks, later };
  }
  async function drainFacts() {
    for (const prj of [...factsWanted.keys()]) {
      if (closed) return;
      const why = factsHold(prj);
      if (why === 'drop') { factsWanted.delete(prj); factsShort.delete(prj); continue; }
      if (why) continue;
      const ids = [...factsWanted.get(prj)];
      factsWanted.delete(prj);
      if (!fits(0)) { factsNoRoom(prj, ids); continue; }
      let got;
      try { got = await gatherFacts(prj, ids); } catch { factsShort.delete(prj); continue; }
      if (closed) return;
      if (got.later.length) renewFactsLater(prj, got.later);
      if (!got.items.length) factsShort.delete(prj);
      if (got.items.length && !factsHold(prj)) {
        if (!fits(factsNeedMb(prj, got.items))) { factsNoRoom(prj, got.items.map((x) => x.id)); continue; }
        factsShort.delete(prj);
        await runFacts(prj, got.items, got.marks);
      } else if (got.items.length) renewFactsLater(prj, got.items.map((x) => x.id));
    }
  }
  async function runFacts(prj, items, marks) {
    if (closed) return;
    const { cipher } = boxOf(prj);
    const dir = dirOf(prj);
    const token = crypto.randomUUID();
    const run = { prj, dir, level: 0, held: false, dropped: false, tag: `w${token.slice(0, 8)}`, waiters: new Set(), facts: true };
    const job = {
      mode: 'facts', dataDir: ctx.dataDir, prj, token, hostToken: ctx.ownerToken, hostRaise: ctx.raisePending.has(prj), backup: ctx.backup(), parser: ctx.parserSum, tag: run.tag,
      checked: [], failed: [], items,
    };
    const k = keys.get(prj);
    const notAlive = holdAlive(token);
    const worker = runner.start(job, cipher && { ...cipher, zip: k?.zip, plain: k?.plain }, {
      log: (m) => console.log(m), console: (level, text) => console[level](text), hold: () => false, release: () => {}, light: true,
    });
    run.halt = (n) => { run.level = Math.max(run.level, n); if (n > 1) run.dropped = true; worker.halt(n); };
    run.kill = () => { run.dropped = true; worker.kill(); };
    let answer = null;
    const work = (async () => {
      try { answer = await worker.done; } catch (e) { console.warn(`Projekt ${prj}: KO-Angaben nicht im Hintergrund erneuert (${e?.message ?? e}).`); } finally {
        notAlive();
        releaseOwnedLock(path.dirname(workDir(dir, UPGRADE)), token);
        if (!answer || answer.stopped) sweep(run);
        runs.delete(prj);
      }
      if (answer?.result?.facts && !run.dropped && run.level < 2) await adoptFacts(prj, answer.result.facts, marks);
    })();
    run.settled = work.then(() => {}, () => {});
    runs.set(prj, run);
    await run.settled;
  }
  async function adoptFacts(prj, facts, marks) {
    const had = ctx.openProjects?.has(prj);
    try {
      const batch = ctx.factsOpts?.batch ?? FACTS_BATCH;
      for (let i = 0; i < facts.length; i += batch) {
        if (i) await idle();
        if (closed) return;
        const why = factsHold(prj);
        if (why) { if (why === 'later') renewFactsLater(prj, facts.slice(i).map((r) => r.id)); return; }
        const devs = new Map(background(() => readProjectShared(prj).devices).map((d) => [d.id, d]));
        for (const r of facts.slice(i, i + batch)) {
          const d = devs.get(r.id);
          const mark = marks.get(r.id);
          if (!d || !mark) continue;
          if (r.failed) {
            if (background(() => factsSame(prj, d, mark))) factsBroken.add(`${prj}|${d.id}|${mark.stamp}`);
            else renewFactsLater(prj, [d.id]);
            continue;
          }
          background(() => factsAdopt(prj, d, r, mark));
        }
      }
    } catch { } finally { if (!had) ctx.openProjects?.delete(prj); }
  }

  return {
    renewFactsLater, settleFactsWorker,
    prepareRunProjects: () => [...runs.keys(), ...hold],
    preparePlan: (prj) => prepareNeeded(prj), runPrepare, ensureProducts, noteDerivedFrom, prepareRunning: (prj) => runs.has(prj), prepareHeld: (prj) => hold.has(prj),
    haltPrepare: (prj) => { stopPrepare(prj); }, stopPrepare, closePrepare,
  };
}
