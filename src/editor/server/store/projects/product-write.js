import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fsyncTree, RETRY_CODES, RETRY_MAX_MS, renameSync, rmSync, writeFileDurable } from '../../fs-retry.js';
import { writeZip } from '../../knxproj/zip-write.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { clearWork, StoreError, workDir } from './base.js';
import { SECRET, syncDir } from './io.js';
import { FOLDER, productsUnreadable, signedList, signedName, statIf } from './product-folder.js';
import { diskName, isLegacy, isProductRel, projectFileOf } from '../../../../shared/server/product-places.js';
import { acquireLock, isWorkBusy, lockState } from './work-owner.js';

const PLAN = 'COMMIT';
const CANCEL = 'CANCEL';
const OPEN = 'OPEN';
const MAKER = /^M-[0-9A-Fa-f]{4}$/;
const AGAIN_MS = 5000;
const EIO_MS = 30000;

const sha1 = (x) => crypto.createHash('sha1').update(x).digest('hex');
const pause = (ms) => { if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const isXml = (rel) => projectFileOf(rel) !== null;
const isRaw = (rel) => rel.startsWith('knxproj/') && !isProductRel(rel);
const inside = (rel) => typeof rel === 'string' && !/[\\\0]|^[a-z]:/i.test(rel) && rel.split('/').every((x) => x && x !== '.' && x !== '..');
const codeOf = (e) => e?.code ?? e?.extra?.code ?? String(e?.message ?? e);
const busy = (detail) => Object.assign(new StoreError(409, N_('Eine Änderung an den Produktdaten des Projekts ist noch nicht abgeschlossen ({detail}) – es wurde nichts geändert. Bitte später erneut versuchen.'), { code: 'productsBusy' }, { detail }), { code: 'EBUSY' });
const pendingXml = (detail) => Object.assign(new StoreError(409, N_('Eine Änderung am Projekt ist noch nicht abgeschlossen ({detail}). Erst danach lässt es sich wieder lesen und bearbeiten – bitte später erneut versuchen.'), { code: 'productsBusy' }, { detail }), { code: 'EBUSY' });
const damagedPlan = (detail) => Object.assign(new StoreError(409, N_('Eine Änderung an den Produktdaten des Projekts ist unvollständig und lässt sich nicht abschließen ({detail}). Bitte das Projekt auf einen Checkpoint oder eine Sicherung zurücksetzen oder durch einen Import überschreiben.'), { code: 'productsBusy', damaged: true }, { detail }), { code: 'EBUSY' });
const changed = () => new StoreError(409, N_('Der Projektkatalog wurde inzwischen geändert – die Änderung an den Produktdaten wurde nicht ausgeführt. Bitte erneut versuchen.'), { code: 'productsChanged' });
export const workBusy = () => new StoreError(409, N_('Am Projekt läuft gerade ein anderer Vorgang – bitte warten.'), { code: 'workBusy' });

let epochs = 0;

export function createProductWrites({ retryMs = RETRY_MAX_MS, token = crypto.randomUUID(), readOnly = false } = {}) {
  const states = new Map();
  const open = new Map();
  const cancelled = new Set();
  const placed = new Set();
  const rootOf = (dir) => workDir(dir, 'products');
  const workThere = (root) => { try { return !!statIf(root); } catch (e) { throw productsUnreadable(codeOf(e)); } };
  const fileIn = (dir, rel) => path.join(dir, ...rel.split('/'));
  const stateOf = (dir) => {
    if (!states.has(dir)) states.set(dir, { steady: false, epoch: ++epochs, again: 0, index: undefined, waiting: null, blocked: null, where: null, doubt: null, damaged: null, hold: false, placed: 0, plan: undefined });
    return states.get(dir);
  };
  const reset = (s) => Object.assign(s, { steady: false, epoch: ++epochs, again: 0, waiting: null, plan: undefined });

  const readIf = (file) => { try { return fs.readFileSync(file); } catch (e) { if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') return null; throw e; } };
  function readPlan(root) {
    const bytes = readIf(path.join(root, PLAN));
    if (!bytes) return null;
    try {
      const p = JSON.parse(bytes.toString('utf8'));
      if (Array.isArray(p?.moves) && Array.isArray(p.removes) && inside(p.op) && !p.op.includes('/') && p.moves.every((m) => inside(m?.from) && inside(m.to)) && p.removes.every(inside)) return p;
    } catch { }
    throw Object.assign(busy(PLAN), { broken: true });
  }
  const isCancelled = (root, plan) => cancelled.has(plan.op) || readIf(path.join(root, CANCEL))?.toString('utf8') === plan.op;
  const printOf = (file) => { const b = readIf(file); return b && { size: b.length, sha1: sha1(b) }; };
  const same = (a, b) => (a && b ? a.size === b.size && a.sha1 === b.sha1 : !a && !b);
  function stepsOf(dir, plan) {
    return plan.moves.map((m) => {
      const from = path.join(rootOf(dir), plan.op, m.from);
      const to = fileIn(dir, m.to);
      const key = `${plan.op}/${m.from}`;
      const st = statIf(from);
      const was = plan.other?.[m.to];
      const lost = () => { const now = printOf(to); return !same(now, m) && (was === undefined || same(now, was)); };
      if (st ? st.size !== m.size : !placed.has(key) && lost()) throw Object.assign(busy(m.to), { broken: true });
      return { from, to, key, rel: m.to, open: !!st };
    });
  }
  const under = (rel) => (isProductRel(rel) ? rel.slice(FOLDER.length + 1) : `../${rel}`);
  function indexStaged(root) {
    try {
      const ops = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory());
      return ops.length === 1 && !!statIf(path.join(root, ops[0].name, OPEN));
    } catch { return false; }
  }

  function planStaged(root) {
    let plan;
    try { plan = readPlan(root); } catch { return indexStaged(root); }
    return !!plan && !!statIf(path.join(root, plan.op, OPEN));
  }

  function overlay(dir) {
    const s = stateOf(dir);
    const root = rootOf(dir);
    const plan = readPlan(root);
    if (!plan || isCancelled(root, plan)) { s.waiting = null; return; }
    const steps = stepsOf(dir, plan);
    if (statIf(path.join(root, plan.op, OPEN))) { s.waiting = null; return; }
    s.waiting = new Map([...steps.filter((x) => x.open).map((x) => [under(x.rel), x.from]), ...plan.removes.map((rel) => [under(rel), null])]);
  }

  function dropPlan(root, maxMs) {
    try { rmSync(path.join(root, PLAN), { maxMs }); } catch { return false; }
    try { clearWork(root); } catch { }
    return true;
  }
  function cancel(root, plan, maxMs) {
    cancelled.add(plan.op);
    if (dropPlan(root, maxMs)) return true;
    try { writeFileDurable(path.join(root, CANCEL), plan.op); } catch { }
    return false;
  }
  function dropEmpty(dir, folder) {
    const top = path.join(dir, FOLDER);
    for (let d = folder; d !== top && d.startsWith(top); d = path.dirname(d)) { try { fs.rmdirSync(d); } catch { return; } }
  }
  function othersOwn(plan, x) {
    const was = plan.other?.[x.rel];
    if (was === undefined) return false;
    return !same(printOf(x.to), was);
  }
  function apply(dir, plan, maxMs, { fresh = false } = {}) {
    const root = rootOf(dir);
    const s = stateOf(dir);
    let steps;
    try { steps = stepsOf(dir, plan); } catch (e) {
      if (fresh || !e.broken || !certain(s, e) || !statIf(path.join(root, plan.op, OPEN))) throw e;
      console.warn(`Produktdaten: ein unterbrochener Vorgang ist unvollständig (${codeOf(e)}) und wird verworfen; es gilt der Stand davor (${dir}).`);
      return cancel(root, plan, maxMs);
    }
    const mark = path.join(root, plan.op, OPEN);
    if (statIf(mark)) {
      const others = Object.keys(plan.other ?? {}).filter((rel) => fresh || isXml(rel));
      if (others.some((rel) => !same(printOf(fileIn(dir, rel)), plan.other[rel]))) {
        if (fresh) throw changed();
        return cancel(root, plan, maxMs);
      }
      rmSync(mark, { maxMs });
      s.placed += 1;
    }
    const todo = [...steps.filter((x) => x.open).sort((a, b) => isXml(b.rel) - isXml(a.rel) || isRaw(b.rel) - isRaw(a.rel)), ...plan.removes.map((rel) => ({ rel, to: fileIn(dir, rel), from: null }))].filter((x) => fresh || !othersOwn(plan, x));
    const left = new Map(todo.map((x) => [under(x.rel), x.from]));
    s.waiting = left;
    const folders = new Set([dir]);
    for (const x of todo) {
      try {
        if (x.from) {
          if (!statIf(path.dirname(x.to))) fs.mkdirSync(path.dirname(x.to), { recursive: true });
          renameSync(x.from, x.to, { maxMs });
          placed.add(x.key);
        } else {
          rmSync(x.to, { maxMs });
          dropEmpty(dir, path.dirname(x.to));
        }
        for (let d = path.dirname(x.to); d !== dir && d.startsWith(dir); d = path.dirname(d)) folders.add(d);
        left.delete(under(x.rel));
      } catch (e) {
        if (!RETRY_CODES.has(e?.code) && s.blocked !== codeOf(e)) console.warn(`Produktdaten: ${x.rel} ließ sich nicht einräumen (${codeOf(e)}) – gelesen wird weiter aus dem Arbeitsordner (${dir}).`);
        s.blocked = codeOf(e);
        s.where = x.rel;
      }
    }
    if (left.size) return false;
    s.waiting = null;
    s.blocked = null;
    s.where = null;
    try {
      for (const d of folders) if (statIf(d)) syncDir(d);
    } catch (e) { s.blocked = codeOf(e); return false; }
    if (!dropPlan(root, maxMs)) return false;
    for (const x of steps) placed.delete(x.key);
    return true;
  }
  const keyOf = (e) => (e.broken ? `fehlt ${e.params.detail}` : codeOf(e) === 'EIO' ? `EIO ${e.path ?? ''}` : null);
  function certain(s, e) {
    const key = keyOf(e);
    if (!key) return false;
    if (s.doubt?.key !== key) s.doubt = { key, at: performance.now(), sure: false };
    else if (!e.broken && performance.now() - s.doubt.at >= EIO_MS) s.doubt.sure = true;
    return s.doubt.sure;
  }
  function settle(dir, maxMs) {
    const s = stateOf(dir);
    for (let left = 2; ; left--) {
      try {
        const done = settleOnce(dir, maxMs);
        s.doubt = null;
        return done;
      } catch (e) {
        if (certain(s, e)) throw Object.assign(e, { damage: e.params?.detail ?? codeOf(e) });
        if (!e.broken || !left) throw e;
        pause(retryMs);
        s.doubt.sure = true;
      }
    }
  }
  const listed = (root) => { try { return fs.readdirSync(root); } catch (e) { if (e?.code === 'ENOENT') return []; throw e; } };
  function settleOnce(dir, maxMs) {
    const root = rootOf(dir);
    const plan = readPlan(root);
    if (plan) return isCancelled(root, plan) ? dropPlan(root, maxMs) : apply(dir, plan, maxMs);
    if (listed(root).includes(PLAN)) throw Object.assign(busy(PLAN), { broken: true });
    try { clearWork(root); } catch { }
    return true;
  }
  function locked(dir, fn) {
    let held;
    const parent = path.dirname(rootOf(dir));
    try { held = acquireLock(parent, token, 'products'); } catch {
      overlay(dir);
      return lockState(parent, token).state === 'mine' && !readPlan(rootOf(dir));
    }
    try { return fn(); } finally { held.release(); }
  }

  function holdOn(s) {
    if (s.hold) return;
    s.hold = true;
    setImmediate(() => { s.hold = false; }).unref?.();
  }
  function ready(dir) {
    const s = stateOf(dir);
    if (!readOnly && (s.steady || open.has(dir) || Date.now() < s.again)) return;
    const root = rootOf(dir);
    let done = false;
    try {
      if (!workThere(root)) { s.waiting = null; done = true; } else if (readOnly) overlay(dir); else if (s.hold && planStaged(root)) s.waiting = null; else done = locked(dir, () => settle(dir, 0));
    } catch (e) {
      if (!s.waiting && !indexStaged(root)) throw e.damage ? damagedPlan(e.damage) : e instanceof StoreError ? e : busy(codeOf(e));
    }
    if (done) s.steady = !readOnly; else s.again = Date.now() + AGAIN_MS;
  }

  function planHasXml(root) {
    try { const plan = readPlan(root); return !!plan && ([...plan.moves.map((m) => m.to), ...plan.removes].some(isRaw)); } catch { return true; }
  }
  function planStamp(dir) {
    const s = stateOf(dir);
    if (s.plan === undefined) {
      const st = statIf(path.join(rootOf(dir), PLAN));
      s.plan = st ? `${st.size}/${st.mtimeMs}/${st.ctimeMs}` : '-';
      setImmediate(() => { s.plan = undefined; }).unref?.();
    }
    return s.plan;
  }
  function overtaken(dir, s, root) {
    if (!s.steady || s.looked) return false;
    s.looked = true;
    setImmediate(() => { s.looked = false; s.late = false; }).unref?.();
    try { if (planStamp(dir) === '-') return false; } catch { }
    s.late = planHasXml(root);
    return true;
  }
  function xmlReady(dir, { look = false } = {}) {
    if (open.has(dir)) return;
    let late = false;
    const s = stateOf(dir);
    const root = rootOf(dir);
    if (look && s.late) throw changed();
    if (look ? s.steady && planHasXml(root) : overtaken(dir, s, root)) { late = look; reset(s); }
    const waits = () => !!s.waiting && [...s.waiting.keys()].some((k) => k.startsWith('../') && isRaw(k.slice(3)));
    if (waits()) s.again = 0;
    const neutral = (e) => (e.extra?.code === 'productsBusy' && !e.extra.damaged ? pendingXml(e.params?.detail) : e);
    try { ready(dir); } catch (e) { if (planHasXml(root)) throw neutral(e); return; }
    if (waits()) throw neutral(reasonOf(dir));
    if (late) throw changed();
  }

  function trySettle(dir, maxMs = retryMs) {
    const s = stateOf(dir);
    s.damaged = null;
    if (open.has(dir)) return false;
    const there = workThere(rootOf(dir));
    let done = false;
    try { done = !there || locked(dir, () => settle(dir, maxMs)); } catch (e) { s.damaged = e.damage ?? null; s.blocked = codeOf(e); s.where = null; }
    if (done) Object.assign(s, { waiting: null, steady: true, blocked: null, where: null });
    return done;
  }
  const settled = (dir) => { try { return trySettle(dir); } catch { return false; } };
  function reasonOf(dir) {
    const { blocked, damaged, where } = stateOf(dir);
    return damaged ? damagedPlan(damaged) : busy([where, blocked ?? 'EBUSY'].filter(Boolean).join(', '));
  }
  function guard(dir, { read = false } = {}) {
    const before = stateOf(dir).placed;
    if (!trySettle(dir)) throw reasonOf(dir);
    if (read && stateOf(dir).placed !== before) throw changed();
  }
  function problem(dir) {
    try { return trySettle(dir, 0) ? null : reasonOf(dir); } catch (e) { return e; }
  }
  const state = (dir) => { const e = problem(dir); return !e ? 'ok' : e.extra?.damaged ? 'damaged' : 'busy'; };
  function rescue(dir) {
    try { guard(dir); return false; } catch (e) { if (e.extra?.damaged) return true; throw e; }
  }
  function drop(dir) {
    const root = rootOf(dir);
    rmSync(path.join(root, PLAN), { maxMs: retryMs });
    try { clearWork(root); } catch { }
  }
  function tidy(dir) {
    const top = path.join(dir, FOLDER);
    let folders = [];
    try { folders = fs.readdirSync(top, { recursive: true, withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => path.join(e.parentPath, e.name)); } catch { }
    for (const d of [...folders.sort((a, b) => b.length - a.length), top]) { try { fs.rmdirSync(d); } catch { } }
    states.delete(dir);
  }

  function begin(dir, { convert = false } = {}) {
    if (open.has(dir)) throw new Error('Produktdaten: im Projekt läuft schon ein Vorgang');
    if (!statIf(dir)) throw new StoreError(404, 'Projekt nicht gefunden.');
    let held;
    try { held = acquireLock(path.dirname(rootOf(dir)), token, 'products'); } catch (e) { throw isWorkBusy(e) ? workBusy() : e; }
    const s = stateOf(dir);
    const root = rootOf(dir);
    const op = held.nonce;
    const work = path.join(root, op);
    try {
      const rest = workThere(root);
      const before = s.placed;
      let done = !rest;
      let what = null;
      try { done ||= settle(dir, retryMs); } catch (e) { s.blocked = codeOf(e); what = e.damage; }
      if (!done) throw what ? damagedPlan(what) : busy(s.blocked ?? 'EBUSY');
      s.steady = true;
      if (s.placed !== before) throw changed();
      if (!convert && isLegacy(dir)) throw new Error('Produktdaten: das Projekt liegt in der bisherigen Ablage');
    } catch (e) { held.release(); throw e; }
    const moves = [];
    const removes = new Set();
    const makers = new Set();
    const signed = new Set();
    const names = new Set();
    const other = {};
    const made = new Set();
    let checked = 0;
    let state = 'open';
    const ended = () => { if (state !== 'open') throw new Error('Produktdaten: der Vorgang ist beendet'); };
    const claim = (rel) => {
      ended();
      if (names.has(rel.toLowerCase())) throw new Error(`Produktdaten: ${rel} doppelt im Vorgang`);
      names.add(rel.toLowerCase());
    };
    const add = (rel, data) => {
      const from = String(moves.length);
      fs.mkdirSync(work, { recursive: true });
      writeFileDurable(path.join(work, from), data, isRaw(rel) ? { mode: SECRET } : undefined);
      moves.push({ from, to: rel, size: data.length, sha1: sha1(data) });
    };
    const place = (name) => {
      const rel = diskName(name);
      if (!rel) throw new Error(`Produktdaten: unzulässiger Name ${name}`);
      const maker = String(name).slice(0, 6);
      if (MAKER.test(maker)) makers.add(maker);
      return `${FOLDER}/${rel}`;
    };
    const mine = () => { try { held.check(); return true; } catch { return false; } };
    const end = (to) => { state = to; open.delete(dir); };
    const discard = () => {
      if (state !== 'open') return;
      end('discarded');
      for (const d of made) dropEmpty(dir, d);
      try { if (mine()) clearWork(root); else fs.rmSync(work, { recursive: true, force: true }); } catch { reset(s); }
      held.release();
    };
    open.set(dir, discard);
    return {
      put(name, { raw, data, cp437 = false }) { const rel = place(name); claim(rel); add(rel, writeZip([{ name, ...(raw ? { raw } : { data }), ...(cp437 && { cp437 }) }])); },
      remove(name) { const rel = place(name); claim(rel); removes.add(rel); },
      signature(maker, bytes, files = null) {
        if (!MAKER.test(maker)) throw new Error(`Produktdaten: ${maker} ist kein Hersteller`);
        const rel = `${FOLDER}/${maker}.signature`;
        claim(rel);
        signed.add(maker);
        add(rel, bytes);
        const list = `${FOLDER}/${signedName(maker)}`;
        if (files) add(list, signedList(bytes, files)); else if (statIf(fileIn(dir, list))) removes.add(list);
      },
      restore(rel, bytes) {
        ended();
        if (!inside(rel)) throw new Error(`Produktdaten: unzulässiger Pfad ${rel}`);
        if (names.has(rel)) throw new Error(`Produktdaten: ${rel} doppelt im Vorgang`);
        names.add(rel);
        const maker = isProductRel(rel) ? rel.slice(FOLDER.length + 1, FOLDER.length + 7) : null;
        if (maker === null) other[rel] = printOf(fileIn(dir, rel));
        else if (MAKER.test(maker)) signed.add(maker);
        if (bytes) add(rel, bytes); else removes.add(rel);
      },
      check() {
        for (; checked < moves.length; checked++) {
          const m = moves[checked];
          if (!same(printOf(path.join(work, m.from)), m)) throw Object.assign(new Error(`Produktdaten: ${m.to} wurde nicht richtig geschrieben`), { code: 'EIO' });
        }
      },
      places() {
        const signatures = [...new Set([...makers, ...signed])].flatMap((m) => [`${m}.signature`, signedName(m)]);
        return [...new Set([...moves.map((m) => m.to), ...removes].map(under).concat(signatures))];
      },
      commit() {
        ended();
        const file = path.join(root, PLAN);
        let plan;
        try {
          if (!mine()) throw workBusy();
          fs.mkdirSync(work, { recursive: true });
          for (const m of makers) if (!signed.has(m)) for (const n of [`${m}.signature`, signedName(m)]) if (statIf(path.join(dir, FOLDER, n))) removes.add(`${FOLDER}/${n}`);
          writeFileDurable(path.join(work, OPEN), '');
          for (const m of moves) if (statIf(path.join(work, m.from))?.size !== m.size) throw busy(m.to);
          if (Object.keys(other).some((rel) => !same(printOf(fileIn(dir, rel)), other[rel]))) throw changed();
          for (const m of moves) { const folder = path.dirname(fileIn(dir, m.to)); if (!statIf(folder)) { made.add(folder); fs.mkdirSync(folder, { recursive: true }); } }
          syncDir(work);
          syncDir(root);
          plan = { op, moves, removes: [...removes], ...(Object.keys(other).length && { other }) };
          writeFileDurable(`${file}.tmp`, JSON.stringify(plan));
          for (const rel of [...moves.map((m) => m.to), ...removes]) if (isRaw(rel) && statIf(fileIn(dir, rel))) renameSync(fileIn(dir, rel), fileIn(dir, rel), { maxMs: retryMs });
          if (!mine()) throw workBusy();
          renameSync(`${file}.tmp`, file, { maxMs: retryMs });
        } catch (e) { discard(); throw e; }
        end('committed');
        reset(s);
        try {
          try { syncDir(root); } catch { }
          s.steady = apply(dir, plan, retryMs, { fresh: true });
        } catch (e) {
          s.steady = cancel(root, plan, retryMs);
          for (const d of made) dropEmpty(dir, d);
          throw e;
        } finally { held.release(); }
      },
      discard,
    };
  }

  function fill(dir) {
    if (!path.basename(path.resolve(dir)).startsWith('import.')) throw new Error(`Produktdaten: ${path.basename(dir)} ist kein Zwischenordner`);
    const root = path.join(dir, FOLDER);
    const made = new Set();
    const write = (rel, data) => {
      const file = path.join(root, rel);
      const folder = path.dirname(file);
      if (!made.has(folder)) { fs.mkdirSync(folder, { recursive: true }); made.add(folder); }
      fs.writeFileSync(file, data, { flag: 'wx' });
    };
    return {
      fits: (name) => !!diskName(name),
      put(name, { raw, data, cp437 = false }) {
        const rel = diskName(name);
        if (!rel) throw new Error(`Produktdaten: unzulässiger Name ${name}`);
        write(rel, writeZip([{ name, ...(raw ? { raw } : { data }), ...(cp437 && { cp437 }) }]));
      },
      remove(name) {
        const rel = diskName(name);
        if (!rel) return;
        const file = path.join(root, rel);
        rmSync(file, { maxMs: retryMs });
        dropEmpty(dir, path.dirname(file));
        made.clear();
      },
      signature(maker, bytes, files) {
        if (!MAKER.test(maker)) throw new Error(`Produktdaten: ${maker} ist kein Hersteller`);
        write(`${maker}.signature`, bytes);
        write(signedName(maker), signedList(bytes, files));
      },
      async sync({ tick } = {}) {
        try { await fsyncTree(dir, { tick, skip: ['cache'] }); } catch (e) {
          throw new StoreError(500, N_('Die Dateien konnten nicht dauerhaft gespeichert werden – es wurde kein Projekt angelegt: {detail}'), { code: 'syncFailed' }, { detail: e?.code ?? String(e?.message ?? e) });
        }
      },
    };
  }

  return {
    ready, xmlReady, planStamp, begin, settled, guard, state, problem, rescue, drop, tidy, fill,
    running: (dir) => open.has(dir),
    indexSeen(dir, key) { const s = stateOf(dir); if (s.index === key) { if (!readOnly) holdOn(s); return false; } reset(s); s.index = key; return true; },
    epoch: (dir) => { const s = states.get(dir); return s?.steady ? s.epoch : null; },
    recheck: (dir) => { reset(stateOf(dir)); },
    locate(dir, rel) {
      const from = states.get(dir)?.waiting?.get(rel);
      if (from === null) return null;
      return from && statIf(from) ? from : path.join(dir, FOLDER, rel);
    },
    pending: (dir) => !!states.get(dir)?.waiting,
    waiting: (dir) => states.get(dir)?.waiting ?? new Map(),
    forget(dir) { open.get(dir)?.(); states.delete(dir); },
  };
}
