import { N_ } from '../core/i18n.js';
import { t, tn } from './i18n.js';
import { isIdleKey, mod, typing } from './keys.js';
import { valuesOpen } from '../device/state.js';

const CHOICE = 'a, button, input, select, textarea, label, tr, li, [role="treeitem"], [role="tab"], [role="option"], [role^="menuitem"], [draggable="true"]';
const NO_CHOICE = '.topology-toggle, .tree-toggle, .cat-tree-chevron, .acc-toggle, .hist-panel, #props-history-undo, #props-history-redo';

const DONE_UNDO = N_('Rückgängig: „{step}“');
const DONE_REDO = N_('Wiederholen: „{step}“');
const FAILED_UNDO = N_('Rückgängig fehlgeschlagen: {error}');
const FAILED_REDO = N_('Wiederholen fehlgeschlagen: {error}');
const MOVED = N_('Die Liste der Schritte hat sich inzwischen geändert. Sie wurde neu geladen – bitte erneut versuchen.');
const BUSY = N_('Nicht möglich: Für ein betroffenes Gerät läuft gerade ein Programmierauftrag.');
const NOT_NOW = N_('Der Schritt „{step}“ wird nicht ausgeführt: {reason}');
const STALE = N_('Nicht möglich: Der Stand des Projekts passt nicht mehr zu diesem Schritt, er wurde inzwischen anders geändert.');
const SAVE_FAILED = N_('Speichern nicht möglich.');
const REOPEN = N_('Der Schritt wurde ausgeführt, das Projekt lässt sich aber noch nicht wieder lesen. Bitte das Projekt schließen und neu öffnen.');
const CLEARED = N_('Die Liste der Schritte wurde geleert: {reason}');
const REASONS = {
  schema: N_('Das Projektschema wurde angehoben.'),
  restore: N_('Eine Sicherung wurde wiederhergestellt.'),
  password: N_('Das Projektpasswort wurde geändert.'),
  overwrite: N_('Das Projekt wurde durch einen Import ersetzt.'),
  archive: N_('Das Projekt wurde archiviert.'),
  limit: N_('Die Grenze für gemerkte Schritte wurde erreicht.'),
  repaired: N_('Die Produktdaten des Projekts wurden repariert.'),
};
const REASON_FALLBACK = N_('Das Projekt wurde als Ganzes ersetzt.');

export const projectKey = (prj) => `project:${prj}`;
const prjOfKey = (key) => (typeof key === 'string' && key.startsWith('project:') ? key.slice(8) : null);

export function createProjectUndo(ctx) {
  const api = () => ctx.config?.api;
  const histApi = () => api()?.projects?.history;
  const states = new Map();
  const listeners = new Set();
  const ac = new AbortController();
  let running = 0;
  let chosen = 0;
  let gen = 0;
  const emit = (prj, type) => { for (const f of [...listeners]) { try { f({ key: projectKey(prj), type }); } catch { } } };

  const read = (prj) => states.get(prj) ?? null;
  function store(prj, data) {
    const steps = Array.isArray(data?.steps) ? data.steps : [];
    const cursor = Number.isInteger(data?.cursor) ? Math.max(-1, Math.min(steps.length - 1, data.cursor)) : steps.length - 1;
    states.set(prj, { rev: data?.rev ?? null, steps, cursor, cleared: data?.cleared ?? null, dropped: data?.dropped ?? 0 });
    emit(prj, 'load');
  }
  const loads = new Map();
  const again = new Set();
  const failed = new Set();
  const broken = new Set();
  function load(prj) {
    const h = histApi();
    if (!h?.list || !prj) return Promise.resolve(false);
    if (loads.has(prj)) { again.add(prj); return loads.get(prj); }
    const run = (async () => {
      try {
        const data = await h.list(prj);
        const before = read(prj);
        failed.delete(prj); broken.delete(prj);
        store(prj, data);
        if (before && data?.cleared && data.cleared !== before.cleared) noteCleared(data.cleared);
        if (before && (data?.dropped ?? 0) > (before.dropped ?? 0)) noteDropped(data.dropped - (before.dropped ?? 0));
        return true;
      } catch (e) { failed.add(prj); if (!(e?.status >= 400 && e.status < 500)) broken.add(prj); return false; } finally {
        loads.delete(prj);
        if (failed.has(prj)) emit(prj, 'error');
        if (again.delete(prj)) load(prj);
      }
    })();
    loads.set(prj, run);
    return run;
  }

  const holds = new Map();
  function hold(prj) {
    const h = holds.get(prj) ?? { n: 0, stale: false };
    h.n++;
    holds.set(prj, h);
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      if (--h.n > 0) return;
      holds.delete(prj);
      if (h.stale) load(prj);
    };
  }

  const offHistory = api()?.onHistory?.((prj, info) => {
    const targets = prj ? [prj] : [...states.keys()];
    if (info.cleared) { for (const p of targets) { const s = read(p); if (s) states.set(p, { ...s, cleared: info.cleared }); } noteCleared(info.cleared); }
    if (info.dropped) {
      for (const p of targets) { const s = read(p); if (s) states.set(p, { ...s, dropped: (s.dropped ?? 0) + info.dropped }); }
      noteDropped(info.dropped);
    }
    for (const p of targets) {
      const s = read(p);
      if (holds.has(p)) { if (!s || info.rev === undefined || info.rev !== s.rev) holds.get(p).stale = true; continue; }
      if (!s) { if (prj && ctx.undoProjectOpen?.(p)) load(p); continue; }
      if (info.rev === undefined || info.rev !== s.rev) load(p);
    }
  });
  function noteDropped(n) {
    ctx.setStatus?.(tn(n, '1 ältester Schritt wurde verworfen, weil die Grenze für gemerkte Schritte erreicht ist.', '{n} älteste Schritte wurden verworfen, weil die Grenze für gemerkte Schritte erreicht ist.'), 'note');
  }
  function noteCleared(reason) {
    const text = REASONS[reason] ? t(REASONS[reason]) : t(REASON_FALLBACK);
    ctx.setStatus?.(t(CLEARED, { reason: text }), 'note');
  }
  const reasonText = (reason) => (REASONS[reason] ? t(REASONS[reason]) : t(REASON_FALLBACK));

  const atMs = (at) => { const v = typeof at === 'string' ? Date.parse(at) : at; return Number.isFinite(v) ? v : undefined; };
  function list(prj) {
    const s = read(prj);
    if (!s) return { steps: [], current: 0, open: false, rev: null, cleared: null, loading: loads.has(prj), failed: broken.has(prj) };
    return {
      steps: s.steps.map((x, i) => ({ label: x.label, object: x.object, jump: x.jump, time: atMs(x.at), done: i <= s.cursor, locked: false, parts: [], server: true, step: x })),
      current: s.cursor + 1, open: false, rev: s.rev, cleared: s.cleared,
    };
  }
  const canUndo = (key) => { const s = read(prjOfKey(key)); return !!s && s.cursor >= 0; };
  const canRedo = (key) => { const s = read(prjOfKey(key)); return !!s && s.cursor < s.steps.length - 1; };
  const busy = () => running > 0;
  const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };

  function target() {
    if (!histApi()) return null;
    let prj = null;
    if (ctx.view === 'device') prj = ctx.S?.prj ?? null;
    else if (ctx.view === 'project') prj = ctx.activeProjectId?.() ?? null;
    if (!prj || !ctx.undoProjectOpen?.(prj)) return null;
    const readonly = !!ctx.projectArchived?.(prj);
    if (!read(prj) && !loads.has(prj) && !readonly && !failed.has(prj)) load(prj);
    return { key: projectKey(prj), prj, title: ctx.projectName?.(prj) ?? '', readonly };
  }

  const labelOf = (step) => (step?.label?.key ? t(step.label.key, step.label.params) : '');
  function fail(e, undoing) {
    const code = e?.data?.code;
    if (e?.status === 409 && code === 'historyMoved') { ctx.setStatus?.(t(MOVED), 'hint'); return; }
    if (e?.status === 409 && code === 'historyBusy') { ctx.setStatus?.(t(BUSY), 'hint'); return; }
    if (e?.status === 409 && code === 'historyStale') { ctx.setStatus?.(t(STALE), 'hint'); return; }
    if (e?.status === 409 && code === 'editLocked') return;
    if (e?.status === 423) return;
    if (e?.data?.committed === true) { ctx.setStatus?.(String(e.message), 'hint'); return; }
    ctx.setStatus?.(t(undoing ? FAILED_UNDO : FAILED_REDO, { error: String(e?.message ?? e ?? '') }), e?.status >= 400 && e.status < 500 ? 'hint' : e);
  }

  async function settle(prj) {
    try {
      for (const x of ctx.projectSavers ?? []) if ((await x.settle(prj)) === false) return false;
      if (ctx.deviceUndo?.settleProject) return (await ctx.deviceUndo.settleProject(prj)) !== false;
      return (await ctx.flushSaves?.((st) => st.prj === prj)) !== false;
    } catch { return false; }
  }

  const queue = [];
  const QUEUE_MAX = 50;
  function drain() {
    if (running > 0) return;
    const first = queue[0];
    if (!first) return;
    const tg = target();
    const s = tg && !tg.readonly && tg.prj === first.prj ? read(first.prj) : null;
    if (!s) { queue.length = 0; return; }
    let cur = s.cursor;
    let since = first.since;
    while (queue.length && queue[0].prj === first.prj) {
      const next = queue[0].dir === 'undo' ? cur - 1 : cur + 1;
      if (next < -1 || next > s.steps.length - 1) { queue.length = 0; break; }
      cur = next;
      since = queue.shift().since;
    }
    if (cur === s.cursor) { drain(); return; }
    if (Math.abs(cur - s.cursor) === 1) (cur < s.cursor ? undo : redo)(first.prj, since);
    else goto(first.prj, cur, since);
  }

  function unsettled(prj) {
    if (loads.has(prj) || holds.has(prj)) return true;
    if (ctx.projectSavers?.some((x) => x.pending(prj))) return true;
    if (!read(prj) && !failed.has(prj)) return true;
    if ((api()?.busy?.kinds?.write ?? 0) > 0) return true;
    if (ctx.tabs?.some((tb) => tb.state?.prj === prj && valuesOpen(tb.state))) return true;
    return !!ctx.deviceUndo?.pendingProject?.(prj);
  }
  const PREPARE_MAX_MS = 15000;
  const preparing = new Set();
  async function prepare(prj) {
    if (preparing.has(prj) || running > 0) return false;
    preparing.add(prj);
    running++;
    emit(prj, 'busy');
    let good = false;
    try {
      const end = Date.now() + PREPARE_MAX_MS;
      do {
        if (!(await settle(prj))) { ctx.setStatus?.(t(FAILED_UNDO, { error: t(SAVE_FAILED) }), 'hint'); return false; }
        if (loads.has(prj)) await loads.get(prj);
        else if (!read(prj) && !failed.has(prj)) await load(prj);
        else if (unsettled(prj)) await new Promise((r) => setTimeout(r, 20));
      } while (unsettled(prj) && Date.now() < end);
      good = true;
    } finally {
      preparing.delete(prj);
      running--;
      if (!good) queue.length = 0;
      emit(prj, 'busy');
      drain();
    }
    return good;
  }
  const fresh = (prj, fn) => (running === 0 && (ctx.tabs?.some((tb) => tb.state?.prj === prj && valuesOpen(tb.state)) || ctx.deviceUndo?.pendingProject?.(prj))
    ? prepare(prj).then((good) => (good ? fn() : { failed: true }))
    : fn());

  const CATCH_UP_MS = [1000, 3000, 8000, 20000, 60000];
  const catching = new Map();
  const stopCatching = (prj) => { clearTimeout(catching.get(prj)); catching.delete(prj); };
  const transient = (e) => e?.data?.code === 'productsBusy' || e?.data?.code === 'rawUnreadable' || !Number.isInteger(e?.status) || e.status >= 500;
  function catchUp(prj, part, n = 0) {
    stopCatching(prj);
    if (n >= CATCH_UP_MS.length) { ctx.setStatus?.(t(REOPEN), 'hint'); return; }
    const timer = setTimeout(async () => {
      let error = null;
      try { await ctx.config?.api?.projects?.get?.(prj); } catch (e) { error = e; }
      if (catching.get(prj) !== timer) return;
      if (error && transient(error)) { catchUp(prj, part, n + 1); return; }
      catching.delete(prj);
      if (error) { ctx.setStatus?.(t(REOPEN), 'hint'); return; }
      await load(prj);
      try { await ctx.afterProjectHistory?.(prj, part); } catch (e) { ctx.setStatus?.(String(e?.message ?? e), e); }
    }, CATCH_UP_MS[n]);
    catching.set(prj, timer);
  }

  async function action(prj, undoing, fn, { stepOf, since }) {
    if (running > 0) return { busy: true };
    running++;
    gen++;
    emit(prj, 'busy');
    let good = false;
    let follow = null;
    try {
      if (!(await settle(prj))) { ctx.setStatus?.(t(FAILED_UNDO, { error: t(SAVE_FAILED) }), 'hint'); return { failed: true }; }
      let resp;
      try { resp = await fn(); } catch (e) {
        fail(e, undoing);
        const part = e?.status === 409 && Number.isInteger(e.data?.cursor) ? e.data : null;
        if (part) {
          const s0 = read(prj);
          if (s0) states.set(prj, { ...s0, cursor: part.cursor, rev: part.rev ?? s0.rev });
          if (part.committed) catchUp(prj, part); else try { await ctx.afterProjectHistory?.(prj, part); } catch (e2) { ctx.setStatus?.(String(e2?.message ?? e2), e2); }
        }
        await load(prj);
        return { failed: true, error: e, ...(part && { partial: true }) };
      }
      const s = read(prj);
      if (s && Number.isInteger(resp?.cursor)) states.set(prj, { ...s, cursor: resp.cursor, rev: resp.rev ?? s.rev });
      try { await ctx.afterProjectHistory?.(prj, resp); } catch (e) { ctx.setStatus?.(String(e?.message ?? e), e); }
      await load(prj);
      const step = stepOf?.(resp);
      follow = { resp, step, since };
      good = true;
      return { ok: true, step };
    } finally {
      running--;
      if (!good) queue.length = 0;
      emit(prj, 'busy');
      drain();
      if (follow && running === 0) followUp(prj, undoing, follow);
    }
  }

  function followUp(prj, undoing, { resp, step, since }) {
    const my = ++gen;
    const alive = () => gen === my;
    const note = () => ctx.setStatus?.(t(undoing ? DONE_UNDO : DONE_REDO, { step: labelOf(step) }), 'note');
    if (chosen !== since || !ctx.jumpToStep) { note(); return; }
    const out = {};
    let run;
    try { run = Promise.resolve(ctx.jumpToStep(prj, resp?.jump ?? step?.jump ?? null, step, { dir: undoing ? 'undo' : 'redo', out, alive, ...(resp?.changed?.links && { light: true }) })); }
    catch (e) { run = Promise.reject(e); }
    run.then((jumped) => !!jumped, () => false).then((jumped) => {
      if (!alive()) return;
      if (!jumped || !out.ringed) note();
    });
  }

  function refusedBy(prj, steps) {
    for (const x of steps) {
      const dev = x?.object?.kind === 'device' ? x.object.id : x?.jump?.dev ?? null;
      const reason = (dev ? ctx.deviceBusyText?.(prj, dev) : '') || ctx.historyBlocks?.map((f) => f(prj, x)).find(Boolean);
      if (reason) {
        queue.length = 0;
        ctx.setStatus?.(t(NOT_NOW, { step: labelOf(x), reason }), 'hint');
        return Promise.resolve({ blocked: true });
      }
    }
    return null;
  }
  function undo(prj, since = chosen) {
    const s = read(prj);
    const step = s && s.cursor >= 0 ? s.steps[s.cursor] : null;
    if (!step) return Promise.resolve({ empty: true });
    const refused = refusedBy(prj, [step]);
    if (refused) return refused;
    return action(prj, true, () => histApi().undo(prj, step.id), { stepOf: () => step, since });
  }
  function redo(prj, since = chosen) {
    const s = read(prj);
    const step = s && s.cursor < s.steps.length - 1 ? s.steps[s.cursor + 1] : null;
    if (!step) return Promise.resolve({ empty: true });
    const refused = refusedBy(prj, [step]);
    if (refused) return refused;
    return action(prj, false, () => histApi().redo(prj, step.id), { stepOf: () => step, since });
  }
  function goto(prj, index, since = chosen) {
    const s = read(prj);
    if (!s || index < -1 || index > s.steps.length - 1) return Promise.resolve({ invalid: true });
    if (index === s.cursor) return Promise.resolve({ noop: true });
    const undoing = index < s.cursor;
    const refused = refusedBy(prj, undoing ? s.steps.slice(index + 1, s.cursor + 1) : s.steps.slice(s.cursor + 1, index + 1));
    if (refused) return refused;
    const moved = undoing ? s.steps[s.cursor] : s.steps[index];
    return action(prj, undoing, () => histApi().goto(prj, index < 0 ? null : s.steps[index].id), { stepOf: () => (undoing ? s.steps[index + 1] ?? moved : moved), since });
  }
  async function jumpTo(prj, index) {
    const step = read(prj)?.steps[index];
    if (!step) return false;
    const done = index <= (read(prj)?.cursor ?? -1);
    const my = ++gen;
    try { return !!(await ctx.jumpToStep?.(prj, step.jump ?? null, step, { dir: done ? 'redo' : 'undo', alive: () => gen === my })); } catch { return false; }
  }

  let mark = null;
  for (const type of ['input', 'change']) window.addEventListener(type, (e) => { if (mark && e.target === mark.el) mark.edited = true; }, { signal: ac.signal, capture: true });
  const dirOf = (e) => {
    if (e.altKey || !mod(e)) return null;
    const k = String(e.key).toLowerCase();
    return k === 'z' ? (e.shiftKey ? 'redo' : 'undo') : k === 'y' && !e.shiftKey ? 'redo' : null;
  };
  window.addEventListener('pointerdown', (e) => { if (e.target?.closest?.(CHOICE) && !e.target.closest(NO_CHOICE)) chosen++; }, { signal: ac.signal, capture: true });
  window.addEventListener('keydown', (e) => { if (!dirOf(e) && e.key !== 'Escape' && !isIdleKey(e) && !e.target?.closest?.(NO_CHOICE)) chosen++; }, { signal: ac.signal, capture: true });
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    const dir = dirOf(e);
    if (!dir) return;
    const untouched = mark && e.target === mark.el && !mark.edited;
    if ((typing(e.target) && !untouched) || document.querySelector('dialog[open]')) return;
    const tg = target();
    if (!tg || tg.readonly) return;
    if (running > 0) {
      e.preventDefault();
      if (queue.length < QUEUE_MAX) queue.push({ prj: tg.prj, dir, since: chosen });
      return;
    }
    if (unsettled(tg.prj)) {
      e.preventDefault();
      queue.push({ prj: tg.prj, dir, since: chosen });
      prepare(tg.prj);
      return;
    }
    const can = dir === 'undo' ? canUndo(tg.key) : canRedo(tg.key);
    if (!can) return;
    e.preventDefault();
    (dir === 'undo' ? undo : redo)(tg.prj);
  }, { signal: ac.signal, capture: true });

  function withDevice(dev) {
    return {
      list: (key) => (prjOfKey(key) != null ? list(prjOfKey(key)) : dev.list(key)),
      canUndo: (key) => (prjOfKey(key) != null ? canUndo(key) : dev.canUndo(key)),
      canRedo: (key) => (prjOfKey(key) != null ? canRedo(key) : dev.canRedo(key)),
      busy: () => busy() || dev.busy(),
      subscribe: (fn) => { const a = dev.subscribe(fn); const b = subscribe(fn); return () => { a(); b(); }; },
    };
  }
  const clearedText = (reason) => t(CLEARED, { reason: reasonText(reason) });

  return {
    list, load, hold, jumpTo,
    undo: (prj, since = chosen) => fresh(prj, () => undo(prj, since)),
    redo: (prj, since = chosen) => fresh(prj, () => redo(prj, since)),
    goto: (prj, index, since = chosen) => {
      const id = read(prj)?.steps[index]?.id;
      return fresh(prj, () => {
        const at = id === undefined ? index : read(prj)?.steps.findIndex((s) => s.id === id) ?? -1;
        return id !== undefined && at < 0 ? Promise.resolve({ invalid: true }) : goto(prj, at, since);
      });
    },
    target, canUndo, canRedo, busy, subscribe, reasonText, clearedText, withDevice,
    choices: () => chosen,
    noteChoice() { chosen++; },
    has: (prj) => states.has(prj),
    markFocus(el) { mark = el ? { el, edited: false } : null; },
    forget(prj) { gen++; stopCatching(prj); queue.length = 0; states.delete(prj); loads.delete(prj); failed.delete(prj); broken.delete(prj); emit(prj, 'clear'); },
    destroy() { gen++; for (const prj of [...catching.keys()]) stopCatching(prj); ac.abort(); offHistory?.(); listeners.clear(); states.clear(); },
  };
}
