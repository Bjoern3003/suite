import fs from 'node:fs';
import { setImmediate as nextTurn } from 'node:timers/promises';

export const IDLE_MS = 1500;
export const MAX_MS = 30000;
let override = null;
export const setDeferMs = (ms) => { override = ms; };
const waitMs = () => {
  if (override !== null) return override;
  const env = process.env.OPENKNX_DEFER_MS;
  return env !== undefined && env !== '' && Number.isFinite(Number(env)) ? Number(env) : IDLE_MS;
};

const pending = new Map();
let timer = null;
let firstAt = 0;
let exitHooked = false;
let portions = null;
const barriers = new Map();
const fileBarriers = new Map();

function hookExit() {
  if (exitHooked) return;
  exitHooked = true;
  process.once('exit', () => { try { flushDeferred(); } catch (e) { console.error(`Zusammenschreiben beim Beenden fehlgeschlagen (${e?.message ?? e}) – das Protokoll bleibt, der nächste Start spielt es nach.`); } });
}

export function setBarrier(dir, run, files = []) {
  clearBarrier(dir);
  hookExit();
  barriers.set(dir, { run, files: new Set(files) });
  for (const f of files) fileBarriers.set(f, dir);
}
export function clearBarrier(dir) {
  const b = barriers.get(dir);
  if (!b) return;
  for (const f of b.files) if (fileBarriers.get(f) === dir) fileBarriers.delete(f);
  barriers.delete(dir);
}
let merging = 0;
export function asMerge(fn) { merging++; try { return fn(); } finally { merging--; } }
export const runBarrier = (dir, opts = undefined) => {
  const b = barriers.get(dir);
  if (!b) return;
  merging++;
  try { b.run(opts); } finally { merging--; }
};

const overlays = new Map();
export const setOverlay = (file, dir, data) => { overlays.set(file, { dir, data }); };
export const overlayOf = (file) => overlays.get(file)?.data ?? null;
export function clearOverlays(dir) { for (const [f, o] of [...overlays]) if (o.dir === dir) overlays.delete(f); }
export function guardWrite(file) {
  const d = fileBarriers.get(file);
  if (d === undefined || merging) return;
  if (process.env.OPENKNX_XML_WRITE_MODE === 'verify') throw new Error(`Programmfehler: ${file} wird geschrieben, während das Änderungsprotokoll offen ist – vorher zusammenschreiben (deferred.js runBarrier)`);
  runBarrier(d);
}
export const hasBarrier = (dir) => barriers.has(dir);
export function barrierNear(p) {
  const norm = (x) => String(x).split('\\').join('/').toLowerCase();
  const q = norm(p);
  for (const d of barriers.keys()) { const n = norm(d); if (q.startsWith(n) || n.startsWith(q.endsWith('/') ? q : `${q}/`)) return true; }
  return false;
}
export const anyBarrier = () => barriers.size > 0 && merging === 0;
export function flushBarriers() {
  let failed = null;
  for (const d of [...barriers.keys()]) { try { runBarrier(d); } catch (e) { failed ??= e; } }
  if (failed) throw failed;
}

let onHold = null;
export const setDeferHold = (fn) => { onHold = fn; };
function arm() {
  clearTimeout(timer);
  const wait = Math.max(0, Math.min(waitMs() || IDLE_MS, firstAt + MAX_MS - Date.now()));
  timer = setTimeout(() => {
    timer = null;
    if (portions || onHold?.()) return;
    firstAt = Date.now();
    flushDeferredAsync(null, { tick: nextTurn, barriers: false, stop: () => !!onHold?.() });
  }, wait);
  timer.unref?.();
}

export function deferWrite(file, dir, kind, run, info = null) {
  hookExit();
  if (!pending.size) firstAt = Date.now();
  pending.set(file, { dir, kind, run, info });
  if (waitMs() <= 0) { runEntry(file); return; }
  arm();
}

export const peekDeferred = (file) => pending.get(file)?.info ?? null;

function runEntry(file) {
  const e = pending.get(file);
  if (!e) return;
  pending.delete(file);
  if (!fs.existsSync(e.dir)) return;
  try { e.run(); } catch { }
}

export function flushPath(file) {
  const d = fileBarriers.get(file);
  if (d !== undefined) runBarrier(d, { soft: true });
  if (pending.has(file)) runEntry(file);
}

export function flushDeferred(dir = null, { barriers: withBarriers = true } = {}) {
  let failed = null;
  for (const d of withBarriers ? [...barriers.keys()] : []) {
    if (dir !== null && d !== dir) continue;
    try { runBarrier(d); } catch (e) { failed ??= e; }
  }
  if (failed) throw failed;
  for (const file of [...pending.keys()]) if (dir === null || pending.get(file)?.dir === dir) runEntry(file);
  if (!pending.size) { clearTimeout(timer); timer = null; }
}

export async function flushDeferredAsync(dir, { tick, batch = 25, barriers: withBarriers = true, stop = null } = {}) {
  let failed = null;
  for (const d of withBarriers ? [...barriers.keys()] : []) {
    if (dir !== null && d !== dir) continue;
    try { runBarrier(d); } catch (e) { failed ??= e; }
  }
  if (failed) throw failed;
  while (portions) await portions;
  let end;
  portions = new Promise((resolve) => { end = resolve; });
  try {
    let n = 0;
    for (const file of [...pending.keys()]) {
      if (dir !== null && pending.get(file)?.dir !== dir) continue;
      runEntry(file);
      if (tick && ++n % batch === 0) { await tick(); if (stop?.()) break; }
    }
  } finally {
    portions = null;
    if (!pending.size) { clearTimeout(timer); timer = null; } else if (!timer && !onHold?.()) arm();
    end();
  }
}

export function cancelDeferred(file) { pending.delete(file); }

export function discardDeferred(dir = null, kind = null) {
  if (kind === null) {
    for (const d of [...barriers.keys()]) if (dir === null || d === dir) clearBarrier(d);
    if (dir === null) overlays.clear(); else clearOverlays(dir);
  }
  for (const [file, e] of [...pending]) if ((dir === null || e.dir === dir) && (kind === null || e.kind === kind)) pending.delete(file);
  if (!pending.size) { clearTimeout(timer); timer = null; }
}

export const pendingCount = () => pending.size;
