import { createDeviceHistory, matches } from '../core/device-history.js';
import { restoreValues, setValue, assignHistory, setAssignHistory } from '../core/logic.js';
import { planRecalcValues } from '../platform/sandbox.js';
import { findPageOfRef } from '../core/model.js';
import { changedValues, valuesDirty, valuesOpen, appTitle, solveValues, syncModel } from '../device/state.js';
import { cutOp, isWaiting, lateValues, MAX_OPS } from '../device/op-cuts.js';
import { N_ } from '../core/i18n.js';
import { comKey } from '../core/group-addresses.js';
import { t, tn } from './i18n.js';
import { centerIn } from './memory-view.js';
import { mod, typing } from './keys.js';
import { createUndoFlash } from './undo-flash.js';

const LOCKED_UNDO = N_('Rückgängig nicht möglich: „{step}“ wurde inzwischen anders geändert. Erneut Rückgängig verwirft den Schritt.');
const LOCKED_REDO = N_('Wiederholen nicht möglich: „{step}“ wurde inzwischen anders geändert. Erneut Wiederholen verwirft den Schritt.');
const FAILED_UNDO = N_('Rückgängig fehlgeschlagen: {error}');
const FAILED_REDO = N_('Wiederholen fehlgeschlagen: {error}');
const STALE_UNDO = N_('Rückgängig nicht möglich: Das Gerät wurde währenddessen geändert, der Schritt wurde nicht zurückgenommen.');
const STALE_REDO = N_('Wiederholen nicht möglich: Das Gerät wurde währenddessen geändert, der Schritt wurde nicht wiederholt.');
const BLOCKED_UNDO = N_('Rückgängig nicht möglich: Das Speichern dieses Geräts ist gesperrt.');
const BLOCKED_REDO = N_('Wiederholen nicht möglich: Das Speichern dieses Geräts ist gesperrt.');
const SAVE_IMPOSSIBLE = N_('Speichern nicht möglich.');
const PENDING = N_('Ein früherer Speichervorgang dieses Geräts ist noch nicht abgeschlossen. Bitte später erneut versuchen.');
const UNKNOWN_UNDO = N_('Rückgängig: Das Ergebnis ist unbekannt, das Projekt wurde neu geladen. Bitte den Stand prüfen.');
const UNKNOWN_REDO = N_('Wiederholen: Das Ergebnis ist unbekannt, das Projekt wurde neu geladen. Bitte den Stand prüfen.');
const UNKNOWN_UNDO_OFFLINE = N_('Rückgängig: Das Ergebnis ist unbekannt, das Projekt konnte nicht neu geladen werden. Bitte den Stand prüfen.');
const UNKNOWN_REDO_OFFLINE = N_('Wiederholen: Das Ergebnis ist unbekannt, das Projekt konnte nicht neu geladen werden. Bitte den Stand prüfen.');
const APP_MISSING = N_('Die Applikation des Schritts ist im Projekt nicht mehr vorhanden.');
const NEEDS_OPEN = N_('Das Gerät muss dafür geöffnet sein.');
const DONE_UNDO = N_('Rückgängig: „{step}“');
const DONE_REDO = N_('Wiederholen: „{step}“');
const RECALC_ONE = N_('Neu berechnen: ein Wert konnte nicht berechnet werden und blieb unverändert (Einzelheiten in der Konsole).');
const RECALC_STALE = N_('Neu berechnen abgebrochen: Das Gerät wurde währenddessen geändert. Bitte erneut ausführen.');
const RECALC_MANY = N_('Neu berechnen: {n} Werte konnten nicht berechnet werden und blieben unverändert (Einzelheiten in der Konsole).');
const KEPT_NODES = N_('{n} angelegte Gruppenadressen bzw. Gruppen blieben bestehen, weil sie noch verwendet werden.');

export function deviceKey(st) {
  if (!st) return null;
  if (st.prj != null && st.dev != null) return `prj:${st.prj}/dev:${st.dev}`;
  if (st.pid != null && st.appId != null) return `cat:${st.pid}/${st.appId}`;
  return null;
}

const has = (o, k) => !!o && Object.hasOwn(o, k);

const CTRL = ':is(.ui-input, .ui-sel, .ui-select, .ui-updown, .ui-radio-group, .ui-checkbox, .ui-slider, .ui-color-rgbw, .ui-readonly)';
export function controlOf(row) {
  const box = row.querySelector(':scope > .param-value') ?? row.querySelector('.param-value') ?? row;
  const group = box.querySelector(':scope > .ui-radio-group');
  if (group) return [...group.querySelectorAll('.ui-radio')].find((l) => l.querySelector('input')?.checked) ?? group;
  return box.querySelector(`:scope > ${CTRL}`) ?? box.querySelector(`:scope > :not(.param-suffix, .param-icon, .param-warning, .param-invalid)`) ?? box;
}
const COM_FIELD_COLS = [['description', 'desc'], ['dpt', 'dpt'], ['priority', 'prio'], ['flags.c', 'c'], ['flags.r', 'r'], ['flags.w', 'w'], ['flags.t', 't'], ['flags.u', 'u'], ['flags.i', 'i']];
export function comCells(step) {
  const keys = step?.keys ?? {};
  if (keys.coms?.length) {
    const ref = keys.coms[0];
    const b = step.before?.coms?.[ref] ?? {};
    const a = step.after?.coms?.[ref] ?? {};
    const get = (o, path) => path.split('.').reduce((x, k) => x?.[k], o);
    const hit = COM_FIELD_COLS.find(([path]) => JSON.stringify(get(b, path) ?? null) !== JSON.stringify(get(a, path) ?? null));
    return [hit ? hit[1] : 'name'];
  }
  return ['ga', 'linked', 'links'];
}
export function propsKey(step, keys = step?.keys ?? {}) {
  if (step?.jump?.kind === 'tunnel') return 'address';
  if (keys.fields?.length) return keys.fields[0];
  const place = keys.place ?? [];
  if (place.includes('ipConfig')) return 'assign';
  if (place.includes('space')) return 'space';
  if (place.length || keys.tunnels?.length) return 'address';
  return null;
}
export function settingOf(form, key) {
  const box = form?.querySelector(`.project-setting[data-key="${key}"], .project-setting-row[data-key="${key}"]`);
  return box ? box.querySelector(':scope > :not(label, .project-setting-label)') ?? box : null;
}

export function createDeviceUndo(ctx, opts = {}) {
  const states = new Map();
  const inflight = new Map();
  const ops = new Map();
  const valuesOf = (st) => ({ values: changedValues(st) });
  const history = createDeviceHistory(opts);
  const ac = new AbortController();
  let lastArea = 'main';
  const pu = () => ctx.projectUndo ?? null;
  const editorPrj = (prj) => prj != null && !!pu();
  const mergeMs = opts.mergeMs ?? 1000;
  const nowMs = opts.now ?? Date.now;

  function keyFor(st) {
    const key = deviceKey(st);
    if (!key || !st.model || st.readonly || st.busy) return null;
    states.set(key, st);
    return key;
  }

  function startOp(key, st, refs) {
    const o = ops.get(key) ?? { seq: 0, list: [] };
    ops.set(key, o);
    const op = { start: ++o.seq, end: null, touched: new Set(refs ?? []), before: valuesOf(st) };
    o.list.push(op);
    return op;
  }
  function closeOp(key, op, st) {
    const after = valuesOf(st);
    const o = ops.get(key);
    if (!o) return after;
    op.end = ++o.seq;
    for (const x of o.list) {
      if (x === op || !(x.start < op.end && (x.end === null || x.end > op.start))) continue;
      for (const r of x.touched) {
        if (op.touched.has(r)) continue;
        if (has(op.before.values, r)) after.values[r] = op.before.values[r]; else delete after.values[r];
      }
    }
    if (!o.list.some((x) => x.end === null)) ops.delete(key);
    return after;
  }

  const snap = (st) => {
    if (editorPrj(st?.prj)) return null;
    return valuesOf(st);
  };

  function record(st, { label, before, mergeKey, jump, meta }) {
    if (editorPrj(st?.prj)) return null;
    const key = keyFor(st);
    if (!key || !before) return null;
    return history.record(key, { label, before, after: valuesOf(st), mergeKey, jump, meta: { ...meta, appId: st.appId } });
  }

  function begin(st, { label, mergeKey, jump, meta, refs, ambient, keep } = {}) {
    if (editorPrj(st?.prj)) return editorBegin(st, { label, mergeKey, jump, ambient, keep });
    const key = keyFor(st);
    if (!key) return { touch() {}, end() {} };
    const op = startOp(key, st, refs);
    jump = withSide(st.prj, { jump }).jump;
    let done = false;
    const fin = () => {
      if (done) return;
      done = true;
      const to = jump && !jump.ref && op.first ? { ...jump, ref: op.first } : jump;
      history.record(key, { label, before: op.before, after: closeOp(key, op, st), mergeKey, keep, jump: to, meta: { ...meta, appId: st.appId } });
    };
    return {
      touch(list) { for (const r of list ?? []) { op.first ??= r; op.touched.add(r); } },
      end(wait) {
        if (wait && typeof wait.then === 'function') { track(st, wait); wait.then(fin, fin); } else fin();
      },
    };
  }

  function track(st, promise) { return trackKey(deviceKey(st), promise); }
  function trackKey(key, promise) {
    if (!key || !promise?.then) return promise;
    const set = inflight.get(key) ?? new Set();
    inflight.set(key, set);
    set.add(promise);
    const drop = () => { set.delete(promise); if (!set.size && inflight.get(key) === set) inflight.delete(key); };
    promise.then(drop, drop);
    return promise;
  }
  async function settleWork(key) {
    while (inflight.get(key)?.size) await Promise.allSettled([...inflight.get(key)]);
  }
  const inputs = new WeakMap();
  function input(st, promise) {
    const set = inputs.get(st) ?? new Set();
    inputs.set(st, set);
    set.add(promise);
    const drop = () => set.delete(promise);
    promise.then(drop, drop);
  }
  const openWork = (st) => [...(inputs.get(st) ?? []), ...(inflight.get(deviceKey(st)) ?? [])];
  const unsettled = (st) => openWork(st).length > 0;
  async function settled(st) { while (unsettled(st)) await Promise.allSettled(openWork(st)); }

  async function resetValues(st, confirm) {
    if (!st?.model || st.readonly || st.busy) return;
    if (ctx.hasPending?.(st)) await ctx.commitPending(st);
    if (held(keyFor(st))) { ctx.setStatus?.(t(RUN_ACTIVE), 'hint'); return; }
    const reset = () => solveValues(st, {}, (m) => restoreValues(m, {}, { base: st.defaults })).values;
    const lost = ctx.linkGuard?.has(st) ? ctx.linkGuard.hidden(st, reset()) : [];
    if (!(await confirm(lost))) return;
    if (lost.length) {
      await ctx.linkGuard.commit(st, lost, { label: { key: N_('Standardwerte gesetzt') }, jump: { kind: 'params' } }, () => { st.values = reset(); repaint(st); });
      return;
    }
    if (editorPrj(st.prj)) {
      const h = editorBegin(st, { label: { key: N_('Standardwerte gesetzt') }, mergeKey: `reset:${nowMs()}`, jump: { kind: 'params' } });
      st.values = reset();
      repaint(st);
      ctx.scheduleSave?.(st);
      h.end();
      return;
    }
    const before = snap(st);
    st.values = reset();
    repaint(st);
    ctx.scheduleSave?.(st);
    record(st, { label: { key: N_('Standardwerte gesetzt') }, before });
  }

  async function recalcValues(st, confirm = async () => true) {
    const usable = () => !!st?.model?.calcs?.some((c) => c.rl || c.lr) && !st.readonly && !st.busy;
    const blocked = () => {
      if (!usable()) return true;
      if (held(keyFor(st))) { ctx.setStatus?.(t(RUN_ACTIVE), 'hint'); return true; }
      return false;
    };
    if (blocked()) return null;
    if (ctx.hasPending?.(st)) { await ctx.commitPending(st); if (blocked()) return null; }
    const label = { key: N_('Berechnungen neu ausgeführt') };
    const { model } = st;
    const stale = () => { ctx.setStatus?.(t(RECALC_STALE), 'hint'); return null; };
    const same = (seen) => st.model === model && Object.keys(model.params).every((r) => seen[r] === st.values[r]);
    let plan = null;
    let seen = null;
    const planned = (async () => {
      await settleWork(deviceKey(st));
      for (let i = 0; i < 3 && st.model === model; i++) {
        seen = { ...st.values };
        const p = await planRecalcValues(model, seen);
        if (same(seen)) { plan = p; return; }
      }
    })();
    track(st, planned);
    await planned;
    if (blocked()) return null;
    if (!plan || !same(seen)) return stale();
    const { changes, failed, skipped } = plan;
    if (failed.length) console.warn('Neu berechnen: Berechnung fehlgeschlagen, Wert unverändert:', failed.join(', '));
    if (skipped.length) console.warn('Neu berechnen: Berechnungen nicht ausgeführt für', skipped.map((x) => x.ref).join(', '));
    const changed = new Set(changes.map(([r]) => r));
    const kept = new Set([...failed, ...skipped.map((x) => x.ref)].filter((r) => !changed.has(r)));
    const report = () => { if (kept.size) ctx.setStatus?.(tn(kept.size, RECALC_ONE, RECALC_MANY, { n: kept.size }), 'hint'); };
    if (!changes.length) { report(); return 0; }
    const apply = (vals, touch) => { for (const [r, nv] of changes) { touch?.([r]); setValue(model, vals, r, nv); } };
    const g = ctx.linkGuard;
    if (g?.has(st)) {
      const copy = { ...st.values };
      setAssignHistory(copy, assignHistory(st.values));
      apply(copy);
      const lost = g.hidden(st, copy);
      if (lost.length) {
        if (!(await confirm(lost))) return null;
        if (blocked()) return null;
        if (!same(seen)) return stale();
        await g.commit(st, lost, { label, jump: { kind: 'params' } }, async () => { apply(st.values); repaint(st); });
        report();
        return changes.length;
      }
    }
    const h = begin(st, { label, mergeKey: `recalc:${nowMs()}`, jump: { kind: 'params' } });
    apply(st.values, h.touch);
    repaint(st);
    ctx.scheduleSave?.(st);
    h.end();
    report();
    return changes.length;
  }

  const stepObject = (prj, dev) => ({ kind: 'device', id: dev, text: ctx.projectDeviceTitle?.(prj, dev) ?? '' });
  const jumpFor = (dev, jump, first) => (jump?.view && jump.view !== 'device' ? { ...jump } : { view: 'device', dev, ...(jump ?? {}), ...(first && !jump?.ref && !jump?.kind ? { ref: first } : {}) });
  const withSide = (prj, info) => ((info.jump?.pane || info.jump?.area) && ctx.panesSwapped?.(prj) ? { ...info, jump: { ...info.jump, swapped: true } } : info);
  const sideNow = (prj, jump) => (jump.area && !!jump.swapped !== !!ctx.panesSwapped?.(prj) ? { ...jump, area: jump.area === 'split' ? 'main' : 'split' } : jump);
  function closeCurrent(st, now = false) {
    const cur = st.histOp;
    if (cur?.dirty) cutOp(st, cur, changedValues(st));
    if (st.histCuts?.length && (now || st.histCuts.length >= MAX_OPS) && (st.saveTimer || st.saveRun)) ctx.saveState?.(st);
  }
  function lateTouch(st, op) {
    if (st.histOp === op) { op.dirty = true; return; }
    if (!isWaiting(st, op)) { closeCurrent(st); st.histOp = op; op.dirty = true; return; }
    if (op.late) return;
    op.late = true;
    const before = changedValues(st);
    queueMicrotask(() => { op.late = false; lateValues(st, op, before, changedValues(st)); });
  }
  function useOp(st, info0) {
    const info = withSide(st.prj, info0);
    const cur = st.histOp ?? null;
    const t0 = nowMs();
    if (cur && info.mergeKey && cur.mergeKey === info.mergeKey && (info.keep || t0 - cur.at < mergeMs)) { cur.at = t0; cur.dirty = true; return cur; }
    closeCurrent(st, !!info.ambient);
    const op = ctx.config.api.op(() => ({
      label: typeof info.label === 'function' ? info.label() : info.label,
      object: stepObject(st.prj, st.dev),
      jump: jumpFor(st.dev, info.jump, op.first),
    }));
    Object.assign(op, { mergeKey: info.mergeKey, at: t0, dirty: true, first: info.jump?.ref ?? null });
    st.histOp = op;
    return op;
  }
  function editorBegin(st, info) {
    if (st.readonly || st.busy || !st.model) return { touch() {}, end() {} };
    const op = useOp(st, info);
    let release = null;
    if (info.ambient) {
      const prefix = `projects/${encodeURIComponent(st.prj)}/devices/${encodeURIComponent(st.dev)}`;
      op.dirty = false;
      op.run(() => new Promise((resolve) => { release = resolve; }), { match: (path) => String(path).replace(/^\/?(?:api\/)?/, '').startsWith(prefix) });
    }
    return {
      op,
      touch(list) { for (const r of list ?? []) op.first ??= r; if (!info.ambient && list?.length) lateTouch(st, op); },
      end(wait) {
        const fin = () => { release?.(); };
        if (wait && typeof wait.then === 'function') { track(st, wait); wait.then(fin, fin); } else fin();
      },
    };
  }
  async function settleProject(prj) {
    const prefix = `prj:${prj}/`;
    const mine = (s) => s.prj === prj;
    if (ctx.hasPending?.(mine)) await ctx.commitPending(mine);
    for (const k of [...inflight.keys()]) if (k.startsWith(prefix)) await settleWork(k);
    for (const [k, tail] of [...chains]) if (k.startsWith(prefix)) await tail;
    return (await ctx.flushSaves?.((s) => s.prj === prj)) !== false;
  }
  function pendingProject(prj) {
    if (ctx.hasPending?.((s) => s.prj === prj)) return true;
    const prefix = `prj:${prj}/`;
    for (const [k, set] of inflight) if (k.startsWith(prefix) && set.size) return true;
    for (const k of chains.keys()) if (k.startsWith(prefix)) return true;
    return false;
  }
  const opFor = (st, info) => (editorPrj(st?.prj) && !st.readonly && !st.busy ? editorBegin(st, info) : null);
  async function opWrap(prj, dev, info0, fn) {
    const info = withSide(prj, info0);
    const key = keyOfDev(prj, dev);
    const hooks = { gas() {}, created() {}, cancel() {}, recorded: true, dptBefore() {}, outside: (f) => f() };
    if (ctx.undoReadonly?.(prj, true)) return fn({ ...hooks, recorded: false });
    let release = await acquire(key);
    const run = (async () => {
      try {
        if (info.joinOp) {
          hooks.outside = async (f) => { release(); try { return await (info.joinOp.pause ? info.joinOp.pause(f) : f()); } finally { release = await acquire(key); } };
          return await info.joinOp.run(() => fn(hooks));
        }
        await settleSaves(prj, dev);
        const live = ctx.deviceStateOf?.(prj, dev);
        if (live) { live.histOp = null; live.histCuts = null; }
        const op = ctx.config.api.op(() => ({
          label: typeof info.label === 'function' ? info.label() : info.label,
          object: info.object ?? stepObject(prj, dev),
          jump: jumpFor(dev, info.jump),
        }));
        hooks.outside = async (f) => { release(); try { return await op.pause(f); } finally { release = await acquire(key); } };
        return await op.run(() => fn(hooks));
      } finally { release(); }
    })();
    trackKey(key, run.catch(() => {}));
    return run;
  }

  function repaint(st) {
    syncModel(st);
    if (ctx.memo) ctx.memo.changed = new Map();
    if (ctx.repaintDevice) ctx.repaintDevice(st); else ctx.render?.(true);
    ctx.renderProps?.();
  }

  async function applyStep(st, key, step, dir) {
    if (!st.model || st.readonly || st.busy) return { failed: true, error: { code: 'readonly', reported: true } };
    if (st.saveBlocked || st.saveConflict) return { failed: true, error: { code: 'blocked' } };
    if (step.meta?.appId && st.appId && step.meta.appId !== st.appId) return { locked: true };
    const expected = dir === 'undo' ? step.after : step.before;
    const target = dir === 'undo' ? step.before : step.after;
    const cur = changedValues(st);
    if (!matches({ values: cur }, expected, step.keys)) return { locked: true };
    const next = { ...cur };
    for (const k of step.keys.values ?? []) { if (has(target.values, k)) next[k] = target.values[k]; else delete next[k]; }
    const prev = st.values;
    const mine = solveValues(st, next, (m) => restoreValues(m, next, { base: st.defaults }), { keep: true }).values;
    st.values = mine;
    syncModel(st);
    const snap = { ...mine };
    repaint(st);
    let saved = true;
    let thrown = null;
    const fails = st.failCount ?? 0;
    if (ctx.saveState) { try { saved = await ctx.saveState(st); } catch (e) { saved = false; thrown = e; } }
    else ctx.scheduleSave?.(st);
    if (saved === false) {
      const reported = (st.failCount ?? 0) !== fails || st.values !== mine || !!st.saveConflict || !!st.saveBlocked;
      if (!reported) {
        const own = Object.keys(st.values).length === Object.keys(snap).length && Object.keys(snap).every((k) => st.values[k] === snap[k]);
        if (own) st.values = prev;
        else {
          const back = prev;
          const mineNow = st.values;
          for (const k of new Set([...Object.keys(mineNow), ...Object.keys(snap)])) {
            if (mineNow[k] === snap[k] && has(mineNow, k) === has(snap, k)) continue;
            if (has(mineNow, k)) back[k] = mineNow[k]; else delete back[k];
          }
          st.values = back;
        }
        repaint(st);
      }
      return { failed: true, error: { code: thrown ? 'error' : 'save', reported, message: thrown?.message } };
    }
    return { ok: true };
  }

  const busyListeners = new Set();
  const notifyBusy = () => { for (const fn of [...busyListeners]) { try { fn(); } catch { } } };
  let scopes = 0;
  async function busyScope(fn) {
    scopes++;
    notifyBusy();
    try { return await fn(); } finally { scopes--; notifyBusy(); }
  }

  const applyFor = (tg) => (s, d) => queued(tg.key, () => {
    if (isTodoStep(s)) return applyTodoStep(tg.prj, s, d);
    if (isServerStep(s)) return applyServer(tg.prj, tg.dev, s, d);
    const live = tg.st ?? (tg.prj != null ? ctx.deviceStateOf?.(tg.prj, tg.dev) : null);
    if (!live?.model) return { failed: true, error: { code: 'needsOpen' } };
    return applyStep(live, tg.key, s, d);
  });
  function jumpAfter(tg, r, undoing) {
    if (!r?.ok || !r.step) return;
    if (r.step.keys?.app) return;
    let shown = false;
    if (r.step.jump && tg.st && jumpTo(tg.st, sideNow(tg.st.prj, r.step.jump))) shown = ring(tg.st, r.step);
    if (!shown) ctx.setStatus?.(t(undoing ? DONE_UNDO : DONE_REDO, { step: r.step.label ? t(r.step.label.key, r.step.label.params) : '' }), 'note');
  }
  const RUN_ACTIVE = N_('Eine Online-Funktion läuft gerade');
  const holds = new Map();
  const handles = new Map();
  const held = (key) => (holds.get(key) ?? 0) > 0;
  function hold(st) {
    const key = st?.model ? deviceKey(st) : null;
    if (!key) return () => {};
    holds.set(key, (holds.get(key) ?? 0) + 1);
    let done = false;
    const release = () => { if (done) return; done = true; handles.delete(release); const n = (holds.get(key) ?? 1) - 1; if (n > 0) holds.set(key, n); else holds.delete(key); };
    handles.set(release, key);
    return release;
  }
  const commitOpen = async (st) => { if (ctx.hasPending?.(st, true)) await ctx.commitPending(st); };
  async function stepTarget(tg, dir) {
    if (!tg?.key) return { noop: true };
    if (held(tg.key)) return { noop: true, held: true };
    return busyScope(async () => {
      if (tg.st) await commitOpen(tg.st);
      await settleWork(tg.key);
      const apply = applyFor(tg);
      const r = await (dir === 'undo' ? history.undo(tg.key, apply) : history.redo(tg.key, apply));
      jumpAfter(tg, r, dir === 'undo');
      return r;
    });
  }
  async function step(st, dir) {
    const key = keyFor(st);
    return key ? stepTarget({ key, st, prj: st.prj, dev: st.dev }, dir) : { noop: true };
  }
  const undo = (st) => step(st, 'undo');
  const redo = (st) => step(st, 'redo');
  async function gotoTarget(tg, index) {
    if (!tg?.key) return { noop: true };
    if (held(tg.key)) return { noop: true, held: true };
    return busyScope(async () => {
      if (tg.st && ctx.hasPending?.(tg.st, true)) { await commitOpen(tg.st); return { noop: true }; }
      await settleWork(tg.key);
      const undoing = index + 1 < history.list(tg.key).current;
      const r = await history.goto(tg.key, index, applyFor(tg));
      jumpAfter(tg, r, undoing);
      return r;
    });
  }

  function jumpTo(st, jump) {
    if (jump?.kind) return !!ctx.jumpToServer?.(st, jump);
    if (!jump?.ref || ctx.S !== st || !st.model) return false;
    const shown = (a) => (a === 'split' ? !!ctx.splitShown?.() : ctx.mainShown?.() !== false);
    const want = jump.area === 'split' ? 'split' : 'main';
    const other = want === 'split' ? 'main' : 'split';
    const area = shown(want) ? want : shown(other) ? other : null;
    if (!area) return false;
    const V = area === 'split' ? st.split : st;
    if (!V) return false;
    lastArea = area;
    const hit = findPageOfRef(st.model, st.values, jump.ref, undefined, jump.paramPage);
    if (!hit) return false;
    if (!V.expanded) { V.expanded = new Set(st.expanded); V.expandedInit = !!st.expandedInit; }
    for (const id of hit.path.slice(0, -1)) V.expanded.add(id);
    const same = V.tab === 'params' && (V.selected.params === hit.id || !!V.multi?.ids?.includes(hit.id));
    if (!same) {
      V.tab = 'params'; delete V.hiddenTab;
      if (area === 'split') ctx.setLowerTab?.(st, 'params');
      V.selected.params = hit.id;
      V.multi = null;
      ctx.setActiveArea?.(area);
      ctx.notePanelTab?.(st, area);
      ctx.render?.(false, area);
      ctx.syncDeviceHash?.(st, area);
    } else ctx.setActiveArea?.(area);
    if (hit.visible) {
      st.panelFocus = false;
      V.areaFocus = { kind: 'param', ref: jump.ref };
      if (ctx.syncFocus?.()) ctx.renderProps?.();
      reveal(area, jump.ref);
    }
    return true;
  }

  function reveal(area, ref) {
    const host = area === 'split' ? ctx.splitBody?.() : document.querySelector('#content');
    if (!host) return;
    const row = [...host.querySelectorAll('.param[data-ref]')].find((r) => (r.dataset.refs ?? r.dataset.ref).split(' ').includes(ref));
    if (!row) return;
    const b = host.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.top + host.clientHeight) centerIn(host, row);
  }

  const flash = createUndoFlash(opts.flash);
  const areaHost = (area) => (area === 'split' ? ctx.splitBody?.() : document.querySelector('#content'));
  const areaFor = (st) => (ctx.activeArea?.() === 'split' && (ctx.deviceAreas?.(st)?.split ?? true) ? 'split' : 'main');
  const refsOf = (row) => (row.dataset.refs ?? row.dataset.ref ?? '').split(' ');

  function ringTarget(st, step) {
    const jump = step.jump ?? {};
    const keys = step.keys ?? {};
    if (!jump.kind) {
      const host = areaHost(lastArea);
      const row = host && [...host.querySelectorAll('.param[data-ref]')].find((r) => refsOf(r).includes(jump.ref));
      return row ? { el: () => controlOf(row), container: host, lead: row } : null;
    }
    if (jump.kind === 'com') {
      const host = areaHost(areaFor(st));
      const o = Object.values(st.model?.coms ?? {}).find((c) => (jump.ref ? c.id === `${st.appId}_${jump.ref}` : comKey(st.appId, c.oid) === jump.com));
      if (!host || !o) return null;
      const cls = comCells(step);
      const find = () => {
        const tr = [...host.querySelectorAll('tr[data-ref]')].find((r) => r.dataset.ref === o.id);
        return cls.map((c) => tr?.querySelector(`td.c-${c}`)).find(Boolean) ?? null;
      };
      return { el: find, container: host };
    }
    if (jump.kind === 'device' || jump.kind === 'tunnel') {
      const key = propsKey(step, keys);
      const form = document.querySelector('#props-body');
      if (!key || !form || form.closest('[hidden], .acc-section:not([data-open])')) return null;
      return { el: () => settingOf(document.querySelector('#props-body'), key), container: form };
    }
    return null;
  }
  function ring(st, step) {
    const tg = ringTarget(st, step);
    if (!tg || !tg.el()) return false;
    return flash.show(tg.el, { container: tg.container, lead: tg.lead });
  }

  const todoKey = (prj) => `prj:${prj}/todos`;
  const isTodoStep = (step) => !!step?.meta?.todos;
  const todoFields = ({ description, status, objectPath }) => ({ description, status, ...(objectPath !== undefined && { objectPath }) });
  function recordTodos(prj, { label, items }) {
    if (editorPrj(prj)) return null;
    if (!items?.length || ctx.undoReadonly?.(prj, true)) return null;
    const before = { todos: Object.fromEntries(items.map(({ todo, index }) => [todo.id, { ...todoFields(todo), index }])) };
    return history.record(todoKey(prj), { label, before, after: { todos: {} }, meta: { todos: true } });
  }
  const sameTodo = (a, b) => canonicalTodo(a) === canonicalTodo(b);
  const canonicalTodo = (x) => JSON.stringify([x?.description, x?.status, x?.objectPath ?? null]);
  async function applyTodoStep(prj, step, dir) {
    const api = ctx.todoUndo?.(prj);
    if (!api || ctx.undoReadonly?.(prj, true)) return { failed: true, error: { code: 'readonly', reported: true } };
    const saved = step.before.todos;
    const ids = Object.keys(saved);
    const cur = api.list();
    if (dir === 'undo') {
      if (ids.some((id) => cur.some((x) => x.id === id))) return { locked: true };
      const items = ids.map((id) => { const { index, ...rest } = saved[id]; return { todo: { id, ...rest }, index }; }).sort((a, b) => a.index - b.index);
      return (await api.restore(items)) ? { ok: true } : { failed: true, error: { code: 'error', reported: true } };
    }
    for (const id of ids) {
      const now = cur.find((x) => x.id === id);
      if (!now || !sameTodo(now, saved[id])) return { locked: true };
    }
    return (await api.removeIds(ids)) ? { ok: true } : { failed: true, error: { code: 'error', reported: true } };
  }
  function todoTarget() {
    const info = ctx.projectTodos?.();
    if (!info) return null;
    return { key: todoKey(info.id), prj: info.id, todos: true, title: '', readonly: !!ctx.undoReadonly?.(info.id, true) };
  }
  let inTodos = false;
  const markTodos = (e) => { inTodos = !!e.target?.closest?.('[data-section="todos"]'); };
  window.addEventListener('pointerdown', markTodos, { signal: ac.signal, capture: true });
  window.addEventListener('focusin', markTodos, { signal: ac.signal, capture: true });

  function targetState() {
    const st = ctx.S;
    if (!st?.model || !deviceKey(st)) return null;
    if (st.prj != null && ctx.projectArchived?.(st.prj)) return null;
    if (st.prj == null) return ctx.view === 'device' ? st : null;
    const a = ctx.deviceAreas?.(st);
    if (!a) return ctx.view === 'device' || ctx.view === 'project' ? st : null;
    if (ctx.navFocus?.() === 'lower') return a.split ? st : null;
    return ctx.view === 'device' && a.main ? st : null;
  }

  function titleOf(st) {
    if (st.prj != null) return ctx.projectDeviceTitle?.(st.prj, st.dev) ?? st.label ?? '';
    return st.label || appTitle(st);
  }
  function target() {
    const st = targetState();
    if (st) { const key = keyFor(st); return key ? { key, st, prj: st.prj, dev: st.dev, title: titleOf(st), readonly: !!st.readonly || !!st.busy } : null; }
    const pd = ctx.projectDeviceTarget?.();
    if (!pd) return null;
    const live = ctx.deviceStateOf?.(pd.prj, pd.dev);
    const open = live?.model && deviceKey(live) ? live : null;
    if (open) keyFor(open);
    return { key: keyOfDev(pd.prj, pd.dev), st: open, prj: pd.prj, dev: pd.dev, title: pd.title ?? ctx.projectDeviceTitle?.(pd.prj, pd.dev) ?? '',
      readonly: !!pd.readonly || !!open?.readonly || !!ctx.projectArchived?.(pd.prj) };
  }

  const run = async (tg, dir) => report(await stepTarget(tg, dir), dir === 'undo');
  async function runGoto(tg, index) {
    const undoing = index + 1 < history.list(tg.key).current;
    return report(await gotoTarget(tg, index), undoing);
  }
  function report(r, undoing) {
    if (r.locked) {
      const text = r.step?.label ? t(r.step.label.key, r.step.label.params) : '';
      const why = r.step ? lockReasons.get(r.step) : null;
      ctx.setStatus?.(t(undoing ? LOCKED_UNDO : LOCKED_REDO, { step: text }) + (why ? ` ${why}` : ''), 'hint');
    } else if (r.failed) {
      const e = r.error;
      if (e === 'stale') ctx.setStatus?.(t(undoing ? STALE_UNDO : STALE_REDO), 'hint');
      else if (e?.code === 'pending') ctx.setStatus?.(t(PENDING), 'hint');
      else if (e?.code === 'locked') { }
      else if (e?.code === 'needsOpen') ctx.setStatus?.(t(undoing ? FAILED_UNDO : FAILED_REDO, { error: t(NEEDS_OPEN) }), 'hint');
      else if (e?.code === 'appMissing') ctx.setStatus?.(t(undoing ? FAILED_UNDO : FAILED_REDO, { error: t(APP_MISSING) }), 'hint');
      else if (e?.code === 'unknown' && !e.unchanged) ctx.setStatus?.(t(undoing ? (e.reloaded === false ? UNKNOWN_UNDO_OFFLINE : UNKNOWN_UNDO) : (e.reloaded === false ? UNKNOWN_REDO_OFFLINE : UNKNOWN_REDO)), e.cause ?? true);
      else if (e?.cause) ctx.setStatus?.(t(undoing ? FAILED_UNDO : FAILED_REDO, { error: String(e.message ?? e.cause.message ?? '') }), e.cause);
      else if (e?.code === 'blocked') ctx.setStatus?.(t(undoing ? BLOCKED_UNDO : BLOCKED_REDO), 'hint');
      else if (e?.reported) { }
      else ctx.setStatus?.(t(undoing ? FAILED_UNDO : FAILED_REDO, { error: e?.code === 'save' ? t(SAVE_IMPOSSIBLE) : String(e?.message ?? e ?? '') }), true);
    }
    return r;
  }

  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.isComposing) return;
    if (!mod(e)) return;
    const k = String(e.key).toLowerCase();
    const dir = k === 'z' && !e.shiftKey ? 'undo' : (k === 'z' && e.shiftKey) || (k === 'y' && !e.shiftKey) ? 'redo' : null;
    if (!dir) return;
    if (typing(e.target) || document.querySelector('dialog[open]')) return;
    if (pu()?.target?.()) return;
    const todo = inTodos ? todoTarget() : null;
    const tg = todo ?? target();
    if (!tg || tg.readonly || history.busy() || held(tg.key)) return;
    const key = tg.key;
    const waiting = dir === 'undo' && ((inflight.get(key)?.size ?? 0) > 0 || !!(tg.st && ctx.hasPending?.(tg.st, true)));
    if (!waiting && !(dir === 'undo' ? history.canUndo(key) : history.canRedo(key))) return;
    e.preventDefault();
    run(tg, dir);
  }, { signal: ac.signal, capture: true });

  const devApi = () => ctx.config?.api?.projects?.devices;
  const keyOfDev = (prj, dev) => `prj:${prj}/dev:${dev}`;
  const lockReasons = new WeakMap();
  const chains = new Map();
  let allGen = 0;
  const prjGen = new Map();
  const devGen = new Map();
  const stampOf = (prj, dev) => `${allGen}/${prjGen.get(prj) ?? 0}/${devGen.get(keyOfDev(prj, dev)) ?? 0}`;
  function acquire(key) {
    const prev = chains.get(key) ?? Promise.resolve();
    let release;
    const tail = new Promise((r) => { release = r; });
    chains.set(key, tail);
    tail.then(() => { if (chains.get(key) === tail) chains.delete(key); });
    return prev.then(() => release);
  }
  async function queued(key, fn) {
    const release = await acquire(key);
    try { return await fn(); } finally { release(); }
  }
  const watchers = new Map();
  history.subscribe((e) => {
    if (!e.step?.keys || !['record', 'merge', 'undo', 'redo'].includes(e.type)) return;
    const result = e.type === 'undo' ? e.step.before : e.step.after;
    for (const w of watchers.get(e.key) ?? []) for (const [part, list] of Object.entries(e.step.keys)) { w[part] ??= new Map(); for (const k of list) w[part].set(k, result?.[part]?.[k]); }
  });
  const isServerStep = (step) => !!step?.meta?.server || Object.keys(step?.keys ?? {}).some((p) => p !== 'values');
  const pick = (img, keys) => {
    const out = {};
    for (const [part, list] of Object.entries(keys ?? {})) {
      out[part] = {};
      for (const k of list) if (has(img?.[part], k) && img[part][k] !== undefined) out[part][k] = img[part][k];
    }
    return out;
  };

  async function settleSaves(prj, dev) {
    const st = ctx.deviceStateOf?.(prj, dev);
    if (!st || !valuesOpen(st) || !ctx.saveState) return true;
    try {
      for (let i = 0; i < 5; i++) {
        if ((await ctx.saveState(st)) === false) return false;
        if (!st.saveTimer || !valuesDirty(st)) break;
      }
      return true;
    } catch { return false; }
  }

  const VALUE_PARTS = new Set(['values', 'app', 'params']);
  function wrap(prj, dev, info, fn) {
    const key = keyOfDev(prj, dev);
    if (held(key) && handles.get(info.hold) !== key && (info.parts ?? []).some((x) => VALUE_PARTS.has(x))) return Promise.reject(Object.assign(new Error(t(RUN_ACTIVE)), { status: 409, data: { code: 'onlineRun' } }));
    if (editorPrj(prj)) return opWrap(prj, dev, info, fn);
    const api = devApi();
    const touch = { gas: new Set(info.gas ?? []), created: new Set(), cancelled: false };
    const add = (set) => (ids) => { for (const i of [].concat(ids ?? [])) if (i) set.add(i); };
    const dptBefore = {};
    const hooks = {
      gas: add(touch.gas), created: add(touch.created), cancel: () => { touch.cancelled = true; }, recorded: false,
      outside: (f) => f(),
      dptBefore: (map) => { for (const [id, v] of Object.entries(map ?? {})) { if (!(id in dptBefore)) dptBefore[id] = v; touch.gas.add(id); } },
    };
    if (!api?.undoState || !api?.restoreUndo || ctx.undoReadonly?.(prj, !!info.viewer)) return Promise.resolve().then(() => fn(hooks));
    const stamp = stampOf(prj, dev);
    const foreign = {};
    const watch = () => watchers.set(key, (watchers.get(key) ?? new Set()).add(foreign));
    const unwatch = () => { const set = watchers.get(key); set?.delete(foreign); if (!set?.size) watchers.delete(key); };
    const run = (async () => {
      let release = await acquire(key);
      hooks.outside = async (f) => { release(); try { return await f(); } finally { release = await acquire(key); } };
      try { return await inner(); } finally { release(); unwatch(); }
    })();
    trackKey(key, run.catch(() => {}));
    return run;

    async function inner() {
      const parts = [...new Set(info.parts)];
      const wantDpt = parts.includes('gaDpts');
      const read = async (ids, nodeIds) => {
        const ps = parts.filter((p) => p !== 'nodes' && (p !== 'gaDpts' || ids.length));
        if (nodeIds.length) ps.push('nodes');
        const img = ps.length ? (await api.undoState(prj, dev, ps, { gas: ids, nodes: nodeIds })).image ?? {} : {};
        if (wantDpt) img.gaDpts ??= {};
        return img;
      };
      const ids0 = [...new Set(info.gas ?? [])];
      let before = null;
      try { if (await settleSaves(prj, dev)) before = await read(ids0, []); } catch { before = null; }
      watch();
      let value;
      let thrown = null;
      try { value = await fn(hooks); } catch (e) { thrown = e; }
      if (before && !touch.cancelled && stampOf(prj, dev) === stamp) {
        try {
          const ids1 = [...new Set([...ids0, ...touch.gas, ...touch.created])];
          const nodeIds = [...touch.created];
          const after = await read(ids1, nodeIds);
          if (wantDpt) for (const id of ids1) if (!ids0.includes(id) && !touch.created.has(id) && has(after.gaDpts, id)) before.gaDpts[id] = after.gaDpts[id];
          if (wantDpt) for (const [id, v] of Object.entries(dptBefore)) { if (v === null || v === undefined) delete before.gaDpts[id]; else before.gaDpts[id] = v; }
          if (parts.includes('nodes') || nodeIds.length) { before.nodes = {}; after.nodes ??= {}; }
          for (const [part, map] of Object.entries(foreign)) {
            for (const [k, v] of map) {
              let into = null;
              if (after[part]) into = before[part] ??= {};
              else if (part === 'values' && after.app) {
                if (before.app?.state && typeof before.app.state === 'object') into = before.app.state.values ??= {};
                else if (v !== undefined && before.app) { before.app.state = { values: {} }; into = before.app.state.values; }
              }
              if (!into) continue;
              if (v === undefined) delete into[k]; else into[k] = v;
            }
          }
          unwatch();
          if (stampOf(prj, dev) === stamp) {
            const r = history.record(key, { label: typeof info.label === 'function' ? info.label() : info.label, before, after, jump: info.jump,
              meta: { ...info.meta, server: true, ...(info.viewer && { viewer: true }), ...(info.appId && { appId: info.appId }) } });
            hooks.recorded = r.type === 'record' || r.type === 'merge';
          }
        } catch { }
      }
      if (thrown) throw thrown;
      return value;
    }
  }

  const noIndex = (img) => (img?.nodes ? { ...img, nodes: Object.fromEntries(Object.entries(img.nodes).map(([k, v]) => [k, v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([f]) => f !== 'index')) : v])) } : img);
  async function readKeys(prj, dev, keys) {
    const o = {};
    if (keys.gaDpts?.length) o.gas = keys.gaDpts;
    if (keys.nodes?.length) o.nodes = keys.nodes;
    return (await devApi().undoState(prj, dev, Object.keys(keys), o)).image ?? {};
  }

  async function applyServer(prj, dev, step, dir) {
    const api = devApi();
    if (!api?.restoreUndo || ctx.undoReadonly?.(prj, !!step.meta?.viewer)) return { failed: true, error: { code: 'readonly', reported: true } };
    if (!(await settleSaves(prj, dev))) return { failed: true, error: { code: 'save', reported: true } };
    const live = ctx.deviceStateOf?.(prj, dev);
    if (step.meta?.appId && step.keys.values && live?.appId && live.appId !== step.meta.appId) return { locked: true };
    const [from, to] = dir === 'undo' ? [step.after, step.before] : [step.before, step.after];
    let res;
    const keys = step.keys.app?.includes('id') && !step.keys.app.includes('state') ? { ...step.keys, app: [...step.keys.app, 'state'] } : step.keys;
    try { res = await api.restoreUndo(prj, dev, { expect: pick(from, keys), target: pick(to, keys) }); } catch (e) {
      const code = e?.data?.code;
      if (e?.status === 409 && code === 'undoStale') {
        if (e.data?.reason && e.message) lockReasons.set(step, e.message);
        return { locked: true };
      }
      if (e?.status === 409 && code === 'pendingState') return { failed: true, error: { code: 'pending', cause: e } };
      if (e?.status === 409 && code === 'undoAppMissing') return { failed: true, error: { code: 'appMissing', cause: e } };
      if (e?.status === 423) return { failed: true, error: { code: 'locked', reported: true, cause: e } };
      if (e?.status >= 400 && e.status < 500) return { failed: true, error: { code: 'error', message: e.message, cause: e } };
      let cur = null;
      try { cur = noIndex(await readKeys(prj, dev, step.keys)); } catch { cur = null; }
      const toKeys = dir === 'undo' && step.keys.nodes
        ? { ...step.keys, nodes: step.keys.nodes.filter((k) => !(cur && to.nodes?.[k] === undefined && cur.nodes?.[k] !== undefined)) } : step.keys;
      if (cur && matches(cur, noIndex(to), toKeys)) { await ctx.afterServerUndo?.(prj, dev, {}, step.keys); return { ok: true }; }
      let reloaded = false;
      try { reloaded = (await ctx.afterServerUndo?.(prj, dev, { unknown: true })) !== false; } catch { reloaded = false; }
      if (cur && matches(cur, noIndex(from), step.keys)) return { failed: true, error: { code: 'unknown', unchanged: true, reloaded, message: e?.message, cause: e } };
      if (cur) return { locked: true };
      return { failed: true, error: { code: 'unknown', reloaded, message: e?.message, cause: e } };
    }
    if (res?.kept?.length) ctx.setStatus?.(t(KEPT_NODES, { n: res.kept.length }), 'note');
    await ctx.afterServerUndo?.(prj, dev, res, step.keys);
    return { ok: true };
  }

  const drop = (match) => { for (const m of [states, inflight, ops]) for (const k of [...m.keys()]) if (match(k)) m.delete(k); };
  function forgetProject(prjId) {
    const prefix = `prj:${prjId}/`;
    prjGen.set(prjId, (prjGen.get(prjId) ?? 0) + 1);
    history.clearPrefix(prefix);
    drop((k) => k.startsWith(prefix));
    pu()?.forget(prjId);
  }
  function forgetDevice(keyOrState) {
    const key = typeof keyOrState === 'string' ? keyOrState : deviceKey(keyOrState);
    if (!key) return;
    devGen.set(key, (devGen.get(key) ?? 0) + 1);
    history.clear(key);
    drop((k) => k === key);
  }

  function forgetCatalog(pid) {
    const prefix = `cat:${pid}/`;
    history.clearPrefix(prefix);
    drop((k) => k.startsWith(prefix));
  }
  function forgetAll() {
    allGen++;
    for (const prefix of ['prj:', 'cat:']) { history.clearPrefix(prefix); drop((k) => k.startsWith(prefix)); }
  }

  const panel = {
    target,
    undo: (tg) => run(tg, 'undo'),
    redo: (tg) => run(tg, 'redo'),
    goto: runGoto,
    lockReason: (s) => lockReasons.get(s),
    onBusy: (fn) => { busyListeners.add(fn); return () => busyListeners.delete(fn); },
    busy: () => scopes > 0 || history.busy(),
  };
  return { history, keyOf: deviceKey, hold, snap, record, recordTodos, resetValues, recalcValues, begin, track, input, unsettled, settled, undo, redo, step, jumpTo, wrap, opFor, settleProject, pendingProject, panel, flash, forgetProject, forgetDevice, forgetCatalog, forgetAll,
    destroy: () => { ac.abort(); flash.destroy(); busyListeners.clear(); } };
}
