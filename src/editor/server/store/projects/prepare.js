import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { convertError } from './product-convert.js';
import { META_VERSION } from '../../../../shared/core/meta.js';
import { late } from './ctx.js';
import { isEntry } from './io.js';
import { runInUnit, unitOf } from './unit-scope.js';
import { background } from './xml-doc.js';
import { DERIVE_CODE_VERSION, deriveDevice, deriveStructure, deviceDerivedStale, ModelDeferred, onDropMemory, READER_VERSION, readDerivedFile, writeDerivedFile } from './derive.js';

const PLAN_CHUNK = 16;
const sha1 = (x) => crypto.createHash('sha1').update(x).digest('hex');

const FACTS_FAILED_FILE = 'facts-failed.json';

export function createPrepare(ctx) {
  const { prepareChecked, prepareFailed, rekeying, restoring, upgrading, copying } = ctx;
  const { appStamp, activeEnsure, activeMissing, boxOf, comFactsOf, factsSnapshot, convertNeeded, convertProducts, couplerCapabilitiesOf, couplerCapsMissing, deviceAppsMissing, dirOf, dptBitsMissing, dptBitsOf, ensureParList, exists, factsMissing, getProduct, localizedTemplate, lockState, parListMissing, primeDeviceApps, productStamp, proxyCandidate,
    productListReady, readIndexShared, warmProducts, xmlDevices, xmlLinks, xmlParts } = late(ctx,
    'appStamp', 'activeEnsure', 'activeMissing', 'boxOf', 'comFactsOf', 'factsSnapshot', 'convertNeeded', 'convertProducts', 'couplerCapabilitiesOf', 'couplerCapsMissing', 'deviceAppsMissing', 'dirOf', 'dptBitsMissing', 'dptBitsOf', 'ensureParList', 'exists', 'factsMissing', 'getProduct', 'localizedTemplate', 'lockState', 'parListMissing', 'primeDeviceApps',
    'productListReady', 'productStamp', 'proxyCandidate', 'readIndexShared', 'warmProducts', 'xmlDevices', 'xmlLinks', 'xmlParts');

  function archivedOrUnknown(prj) {
    const file = path.join(dirOf(prj), 'manage.json');
    if (!fs.existsSync(file)) return false;
    try { return JSON.parse(fs.readFileSync(file, 'utf8'))?.archived === true; } catch { return true; }
  }
  const busy = (prj) => !!ctx.guestStopped?.() || rekeying.has(prj) || restoring.has(prj) || upgrading.has(prj) || !!ctx.appChanging?.has(prj) || copying.has(prj) || !!ctx.foreignWork?.(prj) || lockState(prj).locked;
  const failKey = (prj, kind, id, stamp) => `${prj}|${kind}|${id}|${stamp ?? '-'}`;
  const noteFailed = (key) => { prepareFailed.add(key); while (prepareFailed.size > 4096) prepareFailed.delete(prepareFailed.values().next().value); };
  const checkKey = (prj, d, stamp) => `${prj}|${d.id}|${d.pid}|${d.appId}|${stamp}|${READER_VERSION}|${DERIVE_CODE_VERSION}`;
  const noteChecked = (key) => { prepareChecked.add(key); while (prepareChecked.size > 65536) prepareChecked.delete(prepareChecked.values().next().value); };
  const checkedRef = new WeakRef(prepareChecked);
  onDropMemory((prj) => { const set = checkedRef.deref(); if (set) for (const k of [...set]) if (k.startsWith(`${prj}|`)) set.delete(k); });

  function structureOf(prj) {
    const sc = unitOf(ctx, prj);
    if (sc?.structure) return sc.structure;
    const parts = xmlParts(prj);
    const r = { parts, structure: deriveStructure({ files: parts.files, catalog: parts.catalog, box: parts.box, shared: true }) };
    if (sc) sc.structure = r;
    return r;
  }

  async function preparePlan(prj) {
    const had = ctx.preparing.has(prj);
    ctx.preparing.add(prj);
    try { return await planOf(prj); } finally { if (!had) ctx.preparing.delete(prj); }
  }
  async function prepareNeeded(prj) {
    const had = ctx.preparing.has(prj);
    ctx.preparing.add(prj);
    try { return await planOf(prj, true); } finally { if (!had) ctx.preparing.delete(prj); }
  }
  async function planOf(prj, look = false) {
    if (!exists(prj) || busy(prj)) return null;
    const products = convertNeeded(prj);
    if (products) return { products, devices: [], facts: false };
    if (archivedOrUnknown(prj)) return null;
    const open = { devices: [], facts: false, open: true };
    if (look) {
      try {
        if (!productListReady(prj)) return open;
        await nextTurn();
        if (busy(prj)) return null;
        xmlParts(prj).catalog.stamp?.();
        await nextTurn();
        if (busy(prj)) return null;
        const { files, catalog, box } = xmlParts(prj);
        if (!deriveStructure({ files, catalog, box, shared: true, gemerkt: true })) return open;
      } catch { return open; }
      await nextTurn();
    } else await warmProducts(prj, { stop: () => busy(prj) });
    if (busy(prj)) return null;
    const devices = [];
    let parts = null;
    let structure = null;
    try { ({ parts, structure } = runInUnit(ctx, prj, () => structureOf(prj))); } catch { }
    const list = (structure?.devices ?? []).filter((d) => d.appId && d.pid);
    for (let i = 0; i < list.length; i += PLAN_CHUNK) {
      if (i) {
        await nextTurn();
        if (busy(prj)) return null;
      }
      runInUnit(ctx, prj, () => {
        for (const d of list.slice(i, i + PLAN_CHUNK)) {
          const stamp = appStamp(prj, d.pid, d.appId);
          if (!stamp || prepareFailed.has(failKey(prj, 'dev', d.id, stamp))) continue;
          const checked = checkKey(prj, d, stamp);
          if (prepareChecked.has(checked)) continue;
          if (deviceDerivedStale({ files: parts.files, structure, device: d, box: parts.box, stamp }) || factsMissing(prj, d) || activeMissing(prj, d)) devices.push({ id: d.id, pid: d.pid, appId: d.appId });
          else noteChecked(checked);
        }
      });
      if (look && devices.length) return { devices, facts: false };
    }
    const parSeen = new Set(devices.map((x) => `${x.pid}|${x.appId}`));
    for (const d of list) {
      const key = `${d.pid}|${d.appId}`;
      if (parSeen.has(key)) continue;
      const stamp = appStamp(prj, d.pid, d.appId);
      if (!stamp || prepareFailed.has(failKey(prj, 'dev', d.id, stamp))) continue;
      parSeen.add(key);
      await nextTurn();
      if (busy(prj)) return null;
      if (!prepareFailed.has(failKey(prj, 'par', key, stamp)) && parListMissing(prj, d.pid, d.appId)) devices.push({ id: d.id, pid: d.pid, appId: d.appId });
      if (look && devices.length) return { devices, facts: false };
    }
    const facts = productFactsMissing(prj);
    if (!devices.length && !facts) return null;
    return { devices, facts };
  }

  const couplerDevices = (prj) => xmlDevices(prj).filter((x) => proxyCandidate(x));
  const factsFailedKey = (prj) => ({ kind: 'facts-failed', v: 1, reader: READER_VERSION, meta: META_VERSION, src: sha1(readIndexShared(prj).filter(isEntry).map((e) => `${e.id}@${productStamp(prj, e.id) ?? ''}`).sort().join('|')) });
  function productFactsMissing(prj) {
    if (prepareFailed.has(failKey(prj, 'facts', '-', null))) return false;
    try {
      if (readDerivedFile(boxOf(prj), FACTS_FAILED_FILE, factsFailedKey(prj))) return false;
      return dptBitsMissing(prj) || deviceAppsMissing(prj) || couplerCapsMissing(prj, couplerDevices(prj));
    } catch { return false; }
  }
  function noteFactsFailed(prj) {
    noteFailed(failKey(prj, 'facts', '-', null));
    try { writeDerivedFile(boxOf(prj), FACTS_FAILED_FILE, factsFailedKey(prj), true); } catch { }
  }
  const productFactSteps = (prj) => [
    () => dptBitsOf(prj),
    () => primeDeviceApps(prj),
    () => { for (const x of couplerDevices(prj)) couplerCapabilitiesOf(prj, x.pid, x.appId); },
  ];
  function primeProductFacts(prj) {
    for (const step of productFactSteps(prj)) step();
  }
  const pendingOf = (prj) => ctx.primePending.get(prj);
  const primeIdle = new Set();
  function primeAfterAdd(prj, d) {
    if (!d?.pid || !d.appId) return;
    let job = pendingOf(prj);
    if (!job) {
      job = { products: new Map(), apps: new Map() };
      ctx.primePending.set(prj, job);
      const run = new Promise((r) => { setImmediate(r); }).then(() => {
        ctx.primePending.delete(prj);
        if (busy(prj) || !exists(prj)) return;
        try {
          background(() => {
            dptBitsOf(prj);
            primeDeviceApps(prj);
            for (const [pid, appId] of job.products.values()) couplerCapabilitiesOf(prj, pid, appId);
            for (const [pid, appId] of job.apps.values()) if (parListMissing(prj, pid, appId)) ensureParList(prj, pid, appId);
          });
        } catch { }
      }).finally(() => { primeIdle.delete(run); });
      primeIdle.add(run);
    }
    job.apps.set(`${d.pid}|${d.appId}`, [d.pid, d.appId]);
    if (proxyCandidate(d)) job.products.set(`${d.pid}|${d.appId}`, [d.pid, d.appId]);
  }
  const settlePrime = async () => { while (primeIdle.size) await Promise.all([...primeIdle]); };

  function prepareDevice(prj, item, share) {
    const { parts, structure } = structureOf(prj);
    const d = structure.devices.find((x) => x.id === item.id);
    if (!d || d.pid !== item.pid || d.appId !== item.appId) return undefined;
    const stamp = appStamp(prj, d.pid, d.appId);
    const model = () => {
      const m = localizedTemplate(prj, d.pid, d.appId);
      if (!m) throw new Error('Applikation nicht im Produkt');
      return m;
    };
    const derived = () => deriveDevice({ files: parts.files, structure, device: d, model, box: parts.box, stamp, shared: true });
    let links = null;
    if (deviceDerivedStale({ files: parts.files, structure, device: d, box: parts.box, stamp })) links = derived().links;
    if (factsMissing(prj, d)) {
      links ??= derived().links;
      if (!comFactsOf(prj, { ...d, links }, [], { exact: true, tree: true, share })) throw new Error('KO-Angaben nicht berechnet');
    }
    if (activeMissing(prj, d) && !activeEnsure(prj, d)) throw new Error('Liste der aktiven KOs nicht berechnet');
    if (parListMissing(prj, d.pid, d.appId)) {
      ensureParList(prj, d.pid, d.appId);
      if (parListMissing(prj, d.pid, d.appId)) noteFailed(failKey(prj, 'par', `${d.pid}|${d.appId}`, stamp));
    }
    return stamp;
  }

  async function runPrepare(prj, plan, opts = {}) {
    ctx.preparing.add(prj);
    try { return await prepareRun(prj, plan, opts); } finally { ctx.preparing.delete(prj); }
  }
  async function relieve(prj, pid) {
    if (!ctx.guest) return;
    ctx.cache.delete(`${prj}/${pid}`);
    if (ctx.heapTight()) await ctx.modelDisk.settle();
  }
  async function prepareRun(prj, plan, { progress = () => {}, signal = null, log = (m) => console.log(m), planned = () => {} } = {}) {
    const t0 = performance.now();
    let longestMs = 0;
    const unit = (fn) => { const a = performance.now(); try { return fn(); } finally { longestMs = Math.max(longestMs, performance.now() - a); } };
    const out = { devices: { done: 0, total: plan.devices.length, failed: 0 }, interrupted: false };
    const stop = () => { if (signal?.aborted || busy(prj)) out.interrupted = true; return out.interrupted; };
    if (plan.products) {
      out.products = await convertProducts(prj, { progress: ({ done, total }) => progress({ step: 'products', done, total }), stop, unit, log });
      if (out.products.interrupted) out.interrupted = true;
      if (out.products.failed && !out.interrupted) throw convertError(out.products.failed);
      if (out.products.converted && !stop()) {
        plan = (await preparePlan(prj)) ?? { devices: [] };
        out.devices.total = plan.devices.length;
      }
    }
    planned(plan.devices.map((x) => x.id));
    const report = (step) => progress({ step, done: out[step].done, total: out[step].total });
    const scoped = (fn) => unit(() => runInUnit(ctx, prj, fn));
    const share = new Map();

    if (!out.interrupted && plan.devices.length) {
      report('devices');
      const groups = new Map();
      for (const x of plan.devices) (groups.get(x.pid) ?? groups.set(x.pid, []).get(x.pid)).push(x);
      const fail = (x, e) => {
        out.devices.failed++;
        noteFailed(failKey(prj, 'dev', x.id, appStamp(prj, x.pid, x.appId)));
        noteFailed(failKey(prj, 'par', `${x.pid}|${x.appId}`, appStamp(prj, x.pid, x.appId)));
        log(`Projekt ${prj}: Zwischenspeicher des Geräts ${x.id} nicht neu aufgebaut, das Gerät rechnet beim Öffnen (${e?.message ?? e}).`);
      };
      outer: for (const [pid, list] of groups) {
        await nextTurn();
        if (stop()) break;
        const broken = new Map();
        let productError = null;
        try { if (!unit(() => getProduct(prj, pid))) productError = new Error('Produktdatei fehlt'); } catch (e) { productError = e; }
        for (const appId of new Set(list.map((x) => x.appId))) {
          if (productError) break;
          await nextTurn();
          if (ctx.guest) await (ctx.heapTight() ? ctx.modelDisk.settle() : ctx.modelDisk.room());
          if (stop()) break outer;
          try { if (!unit(() => localizedTemplate(prj, pid, appId))) broken.set(appId, new Error('Applikation nicht im Produkt')); } catch (e) { broken.set(appId, e); }
        }
        for (const x of list) {
          await nextTurn();
          if (stop()) break outer;
          const known = productError ?? broken.get(x.appId);
          if (known) fail(x, known);
          else {
            try {
              const st = scoped(() => prepareDevice(prj, x, share));
              noteChecked(checkKey(prj, x, st ?? appStamp(prj, x.pid, x.appId)));
            } catch (e) { fail(x, e); }
          }
          out.devices.done++;
          report('devices');
        }
        await relieve(prj, pid);
      }
    }
    if (!out.interrupted && !signal?.aborted && !busy(prj) && productFactsMissing(prj)) {
      try {
        for (const step of productFactSteps(prj)) { await nextTurn(); if (stop()) break; unit(step); }
      } catch (e) { log(`Projekt ${prj}: Angaben der Produktdateien nicht gemerkt, das Verknüpfen liest sie selbst (${e?.message ?? e}).`); }
      if (!out.interrupted && productFactsMissing(prj)) noteFactsFailed(prj);
    }
    if (!out.interrupted) {
      await nextTurn();
      if (!signal?.aborted && !busy(prj)) {
        try { unit(() => xmlLinks(prj, { load: false })); } catch (e) {
          if (!(e instanceof ModelDeferred)) log(`Projekt ${prj}: Verknüpfungen nicht zusammengesetzt, das Laden leitet sie ab (${e?.message ?? e}).`);
        }
      }
    }
    const ms = Math.round(performance.now() - t0);
    longestMs = Math.round(longestMs);
    if (out.devices.done) {
      log(`Projekt ${prj} vorbereitet: ${out.devices.done - out.devices.failed}/${out.devices.total} Geräte (${ms} ms, längste Einheit ${longestMs} ms${out.interrupted ? ', unterbrochen' : ''})`);
    }
    return { ...out, ms, longestMs };
  }

  async function factsJob(prj, items, { stop = () => false } = {}) {
    let longestMs = 0;
    const unit = (fn) => { const a = performance.now(); try { return fn(); } finally { longestMs = Math.max(longestMs, performance.now() - a); } };
    const facts = [];
    let interrupted = false;
    const order = [...items].sort((a, b) => `${a.pid}|${a.appId}|${a.state?.lang ?? ''}`.localeCompare(`${b.pid}|${b.appId}|${b.state?.lang ?? ''}`));
    let lastPid = null;
    let lastTpl = null;
    for (const it of order) {
      await nextTurn();
      if (stop() || busy(prj)) { interrupted = true; break; }
      if (lastPid !== null && it.pid !== lastPid) await relieve(prj, lastPid);
      lastPid = it.pid;
      const tpl = `${it.pid}|${it.appId}|${it.state?.lang ?? ''}`;
      if (tpl !== lastTpl && ctx.guest) await (ctx.heapTight() ? ctx.modelDisk.settle() : ctx.modelDisk.room());
      lastTpl = tpl;
      try {
        const r = unit(() => runInUnit(ctx, prj, () => {
          if (it.state) return factsSnapshot(prj, { id: it.id, pid: it.pid, appId: it.appId, links: Object.fromEntries(it.keys.map((k) => [k, []])) }, it.state);
          const { parts, structure } = structureOf(prj);
          const d = structure.devices.find((x) => x.id === it.id);
          if (!d || d.pid !== it.pid || d.appId !== it.appId) return null;
          const model = () => { const m = localizedTemplate(prj, d.pid, d.appId); if (!m) throw new Error('Applikation nicht im Produkt'); return m; };
          const { links } = deriveDevice({ files: parts.files, structure, device: d, model, box: parts.box, stamp: appStamp(prj, d.pid, d.appId), shared: true });
          return factsSnapshot(prj, { ...d, links }, null);
        }));
        facts.push(r ?? { id: it.id, failed: 'nicht rechenbar' });
      } catch (e) { facts.push({ id: it.id, failed: String(e?.message ?? e) }); }
    }
    if (lastPid !== null) await relieve(prj, lastPid);
    return { facts, interrupted, longestMs: Math.round(longestMs) };
  }

  return { preparePlan, prepareNeeded, primeProductFacts, primeAfterAdd, settlePrime, runPrepare, factsJob };
}
