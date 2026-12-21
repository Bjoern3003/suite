import { N_ } from '../core/i18n.js';
import { singleLine } from '../core/format.js';
import { setAll, resolveAll } from '../core/multi-page.js';
import { runCalculations, validationsOf, validateChange, CalcRejected } from '../platform/sandbox.js';
import { calcSnapshot, calcIndex, changedSince } from '../core/calc/plan.js';
import { overlayValues, putValue } from '../core/value-overlay.js';
import { setValue, atStandard, assignHistory, setAssignHistory, assignsUnstable } from '../core/logic.js';
import { plainRef, textRefsOf, effectRefsOf } from '../core/model.js';
import { holdCalc } from '../device/calc-hold.js';
import * as i18n from './i18n.js';
import { tabDirection, isModifierKey } from './keys.js';

const FOCUSABLE = 'input:not([type=hidden]), select, textarea, button, [tabindex], a[href]';

export function createFocusTarget(doc) {
  const ac = new AbortController();
  const opts = { capture: true, signal: ac.signal };
  let record = null;
  const inDialog = (el) => !!el?.closest?.('dialog');

  const watched = new WeakSet();
  const onKey = (e) => {
    if (inDialog(e.target)) return;
    const dir = tabDirection(e);
    if (dir) {
      const a = doc.activeElement;
      record = a?.id ? { from: a.id, step: dir } : null;
    } else if (!isModifierKey(e)) record = null;
  };
  const onDown = (e) => {
    if (inDialog(e.target)) return;
    const t = e.target?.closest?.(FOCUSABLE);
    record = t?.id ? { to: t.id } : null;
  };
  function watch(host) {
    if (!host || watched.has(host)) return;
    watched.add(host);
    host.addEventListener('keydown', onKey, opts);
    host.addEventListener('mousedown', onDown, opts);
  }

  const byId = (id) => doc.getElementById(id);
  const tabbables = () => [...doc.querySelectorAll(FOCUSABLE)].filter((n) => !n.disabled && n.getAttribute('tabindex') !== '-1' && !n.closest('[hidden], dialog'));

  function apply() {
    const r = record;
    record = null;
    if (!r) return;
    let target = null;
    if (r.to) target = byId(r.to);
    else {
      const from = byId(r.from);
      const list = tabbables();
      const i = from ? list.indexOf(from) : -1;
      if (i >= 0) target = list[i + r.step] ?? null;
    }
    if (target && !target.disabled) target.focus({ preventScroll: true });
  }
  return { watch, apply, destroy: () => ac.abort() };
}

const CLICKABLE = 'button, input[type=checkbox], input[type=radio], label.ui-radio';

function clickTarget(target) {
  const t = target?.closest?.(CLICKABLE);
  return t?.matches('label.ui-radio') ? t.querySelector('input[type=radio]') : t;
}

export function clickKey(target) {
  const t = clickTarget(target);
  if (!t) return null;
  if (t.matches('.ui-updown-btn')) {
    const id = t.closest('.ui-updown')?.querySelector('input')?.id;
    return id ? `${t.classList.contains('ui-updown-up') ? 'up' : 'down'}:${id}` : null;
  }
  if (t.type === 'radio') {
    const g = t.closest('.ui-radio-group')?.id;
    return g ? `radio:${g}:${t.value}` : null;
  }
  if (t.dataset?.id && t.tagName === 'BUTTON') return `btn:${t.dataset.id}`;
  return t.id ? `id:${t.id}` : null;
}

const gesperrt = (el) => !!(el.disabled || el.closest('[disabled], .is-disabled, dialog'));

export function createClickRescue() {
  const ac = new AbortController();
  const opts = { capture: true, signal: ac.signal };
  const watched = new WeakSet();
  let down = null;

  const onDown = (host) => (e) => {
    down = null;
    if (e.button !== 0) return;
    const el = clickTarget(e.target);
    if (el?.matches('.ui-updown-btn')) return;
    const key = clickKey(el);
    if (key && !gesperrt(el)) down = { el, key, host };
  };
  const onUp = (host) => (e) => {
    const d = down;
    down = null;
    if (!d || e.button !== 0 || d.host !== host || d.el.isConnected) return;
    const el = clickTarget(e.target);
    if (!el || el === d.el || gesperrt(el) || clickKey(el) !== d.key) return;
    el.click();
  };
  function watch(host) {
    if (!host || watched.has(host)) return;
    watched.add(host);
    host.addEventListener('mousedown', onDown(host), opts);
    host.addEventListener('mouseup', onUp(host), opts);
    const weg = () => { down = null; };
    host.addEventListener('mouseleave', weg, { signal: ac.signal });
    host.addEventListener('mouseenter', weg, { signal: ac.signal });
  }
  return { watch, destroy: () => ac.abort() };
}

export const CALC_REJECTED = N_('Nicht übernommen: Die Berechnung „{name}“ ist fehlgeschlagen. {reason}');
const REASON_MAX = 200;
const rejection = (e) => ({ name: String(e.calc ?? ''), reason: e.reason?.key ? e.reason : String(e.reason ?? '').replace(/\s+/g, ' ').trim().slice(0, REASON_MAX) });
export const rejectionText = (t, { name, reason }) => t(CALC_REJECTED, { name, reason: reason?.key ? t(reason.key, reason.params) : reason });

export const DEVICE_LOCKED = N_('Das Gerät ist inzwischen gesperrt, es wurde nichts geändert.');
export const inputLocked = (st) => !!(st.readonly || st.busy || (st.onlineRun && !st.onlineRun.waiting));

export function createParamApply(ctx, deps) {
  const { redrawOf, showValues, recalc, orphaned, rejectValue, rejectOverflow, paintValidity, validityKey, inputSeq } = deps;
  const put = (st, rs, v) => { const ok = setAll(st.model, st.values, rs, v); ctx.syncModel?.(st); return ok; };
  const discard = (lead) => { redrawOf(lead, true, false); ctx.setStatus?.(i18n.t(DEVICE_LOCKED), 'hint'); };
  const refuse = (states, lead) => {
    if (!states.some(inputLocked)) return false;
    discard(lead);
    return true;
  };
  const beforeCalc = (st) => (st.model.calcs?.length ? calcSnapshot(st.model, st.values) : null);

  function tryOut({ st, rs, v }, own = false) {
    const { model } = st;
    const before = beforeCalc(st);
    const { values, set } = overlayValues(st.values);
    setAll(model, values, rs, v);
    const calc = !!before && (rs.some((r) => calcIndex(model).has(r)) || changedSince(before, values).length > 0);
    if (!calc || own) return { values, before };
    const copy = { ...st.values };
    for (const [r, x] of set) putValue(copy, r, x);
    setAssignHistory(copy, assignHistory(values));
    return { values: copy, before };
  }
  const tryCalc = (model, { values, before }, rs, opts) => runCalculations(model, values, new Set(rs.filter((r) => model.params[r])), (r, nv) => setValue(model, values, r, nv), { before, ...opts });

  function previewHidden(c) {
    const g = ctx.linkGuard;
    if (!g?.has(c.st)) return [];
    const t = tryOut(c);
    const done = () => g.hidden(c.st, t.values);
    return c.st.model.calcs?.length ? tryCalc(c.st.model, t, c.rs).then(done, done) : done();
  }

  const overflowOf = (groups) => groups.find(({ st, rs, v }) => {
    if (!st.template || st.model.calcs?.length) return false;
    return (ctx.newAllocatorErrors?.(st, tryOut({ st, rs, v }).values).length ?? 0) > 0;
  })?.st ?? null;

  async function calcError(groups, own = false) {
    for (const { st, rs, v } of groups) {
      const { model } = st;
      if (!model.calcs?.length) continue;
      const t = tryOut({ st, rs, v }, own);
      try { await tryCalc(model, t, rs, { strict: true }); }
      catch (e) { if (e instanceof CalcRejected) { return e; } }
      if (st.template && ctx.newAllocatorErrors?.(st, t.values).length) return { overflow: st };
    }
    return null;
  }

  const isPlain = ({ st, rs }) => !!ctx.patchDevice && !st.calcOpen && !st.calcRejected && assignHistory(st.values) !== undefined && !assignsUnstable(st.values)
    && rs.every((r) => plainRef(st.model, r, st.template ?? null));

  function guardLinks(changes, go, st) {
    const g = ctx.linkGuard;
    if (!g || !changes.some((c) => g.has(c.st))) return go(null);
    const decide = (lists) => {
      const hits = new Map();
      changes.forEach((c, i) => { if (lists[i].length) hits.set(c.st, lists[i]); });
      if (!hits.size) return go(null);
      return g.confirm([...hits].map(([s, hidden]) => ({ st: s, hidden }))).then((ok) => {
        if (!ok) { redrawOf(st, true, false); return false; }
        return go(hits);
      });
    };
    const pre = changes.map(previewHidden);
    return pre.some((p) => p?.then) ? Promise.all(pre).then(decide) : decide(pre);
  }

  function forParam(c) {
    const { st: stR, ref, refs, area: areaR, page: pageR, pageList, valuesNow, stateList, cross, validated } = c;
    const jumpOf = (st = stR, rs = refs) => {
      const i = stateList ? refs.findIndex((r, k) => stateList[k] === st && rs.includes(r)) : 0;
      const pg = (pageList && i >= 0 ? pageList[i] : null) ?? pageR;
      return { ref: i >= 0 ? refs[i] : rs[0], area: areaR, ...(pg && { paramPage: pg }) };
    };
    const labelOf = (rs) => (rs.length > 1 ? { key: N_('{n} Parameter geändert'), params: { n: rs.length } } : { key: N_('Parameter „{name}“ geändert'), params: { name: singleLine(c.label()) } });
    const undoInfo = (st = stR, rs = refs, keep = false) => ({ label: labelOf(rs), mergeKey: `p:${rs.join(' ')}`, jump: jumpOf(st, rs), refs: rs, ...(keep && { keep: true }) });
    const applyShort = (groups, v, keep) => {
      if (refuse(groups.map((g) => g.st), stR)) return false;
      const steps = [];
      try {
        const marks = new Set();
        const moved = new Map();
        for (const { st, rs } of groups) {
          const was = rs.map((r) => st.values[r]);
          steps.push(ctx.deviceUndo?.begin(st, undoInfo(st, rs, keep)));
          const std = () => rs.map((r) => atStandard(st.model, st.defaults, r, st.values[r])).join();
          const before = std();
          setAll(st.model, st.values, rs, v, { assign: false });
          if (std() !== before) marks.add(st);
          moved.set(st, rs.some((r, i) => st.values[r] !== was[i]));
        }
        for (const { st } of groups) ctx.scheduleSave?.(st, { changed: moved.get(st) });
        if (groups.filter(({ st }) => ctx.syncModel?.(st)).length) {
          redrawOf(stR, false, false);
          for (const { st } of groups) if (st !== stR) ctx.onDeviceValuesChanged?.(st);
        } else showValues(groups, marks);
      } finally { for (const h of steps) h?.end(null); }
    };
    const applyPlain = (st, v, keep) => {
      if (refuse([st], st)) return false;
      const h = ctx.deviceUndo?.begin(st, undoInfo(st, refs, keep));
      const calcDone = holdCalc(st);
      let calc = null;
      try {
        const before = beforeCalc(st);
        put(st, refs, v);
        redrawOf(st, false, true);
        calc = recalc(refs, () => redrawOf(st, false, true), (r) => h?.touch([r]), st, before);
      } finally {
        if (calc) calc.then(calcDone, calcDone); else calcDone();
        h?.end(calc && st.model.calcs?.length ? calc : null);
      }
    };
    const applyLinked = (st, rs, v, hidden, lead, write = null) => ctx.linkGuard.commit(st, hidden, { label: labelOf(rs), hold: st.onlineRun?.hold, jump: { kind: 'params', ...jumpOf(st, rs) } }, async () => {
      if (inputLocked(st)) throw Object.assign(new Error(i18n.t(DEVICE_LOCKED)), { locked: true });
      if (write?.()) { if (st === lead) redrawOf(st); else ctx.onDeviceValuesChanged?.(st); return; }
      const before = beforeCalc(st);
      const calcDone = holdCalc(st);
      try {
        put(st, rs, v);
        if (st === lead) redrawOf(st); else ctx.onDeviceValuesChanged?.(st);
        await recalc(rs, st === lead ? () => redrawOf(st) : () => ctx.onDeviceValuesChanged?.(st), undefined, st, before);
      } finally { calcDone(); }
    }).catch((e) => {
      if (e?.locked || e?.data?.code === 'onlineRun') discard(lead);
      else { redrawOf(lead, true); ctx.setStatus?.(e?.message ?? String(e), true); }
      return false;
    });
    const byStates = () => {
      const byState = new Map();
      refs.forEach((r, i) => { const s = stateList[i]; byState.set(s, [...(byState.get(s) ?? []), r]); });
      return byState;
    };
    const applyCross = (v, hits, keep) => {
      const lead = stR;
      if (refuse([...byStates().keys()], lead)) return false;
      const runs = [];
      const linked = [];
      try {
        for (const [s, rs] of byStates()) {
          if (hits?.has(s)) { linked.push([s, rs]); continue; }
          const run = { s, rs, h: ctx.deviceUndo?.begin(s, undoInfo(s, rs, keep)), before: null, calcDone: null };
          runs.push(run);
          run.before = beforeCalc(s);
          run.calcDone = holdCalc(s);
          put(s, rs, v);
        }
        redrawOf(lead, false, runs.some(({ s }) => s === lead));
        for (const run of runs) {
          const { s, rs, h, before, calcDone } = run;
          const calc = recalc(rs, s === lead ? () => redrawOf(lead, false, true) : () => ctx.onDeviceValuesChanged?.(s), (r) => h?.touch([r]), s, before);
          run.calcDone = null;
          calc.then(calcDone, calcDone);
          run.h = null;
          h?.end(calc && s.model.calcs?.length ? calc : null);
          if (s !== lead) { ctx.onDeviceValuesChanged?.(s); ctx.scheduleSave?.(s, { changed: true }); }
        }
      } finally {
        for (const run of runs) { run.calcDone?.(); run.h?.end(null); }
      }
      if (linked.length) return Promise.all(linked.map(([s, rs]) => applyLinked(s, rs, v, hits.get(s), lead))).then((r) => r.every(Boolean));
    };
    const apply = (v, keep) => {
      const lead = stR;
      const groups = cross ? [...byStates()].map(([st, rs]) => ({ st, rs, v })) : [{ st: lead, rs: refs, v }];
      if (groups.every(isPlain)) return applyShort(groups, v, keep);
      for (const g of groups) g.st.calcRejected = null;
      const over = overflowOf(groups);
      if (over) return rejectOverflow(over).then(() => false);
      const go = () => guardLinks(groups, (hits) => (cross ? applyCross(v, hits, keep) : hits ? applyLinked(lead, refs, v, hits.get(lead), lead) : applyPlain(lead, v, keep)), lead);
      if (!groups.some((g) => g.st.model.calcs?.length)) return go();
      return calcError(groups).then((err) => {
        if (err?.overflow) return rejectOverflow(err.overflow).then(() => false);
        if (!err) return go();
        for (const g of groups) { g.st.calcRejected = new Map(g.rs.map((r) => [r, rejection(err)])); redrawOf(g.st, false, false); }
        return false;
      });
    };
    const fitsAll = (v, st = stR, list = valuesNow()) => refs.length < 2 || !!resolveAll(st.model, st.values, refs, v, list);
    const misfit = () => i18n.t('Der Wert ist für mindestens eine der markierten Seiten ungültig.');
    const applyChecked = (v, keep) => { if (!fitsAll(v)) { rejectValue(misfit(), stR); return false; } return apply(v, keep); };
    const check = async (v, st, list) => {
      let res = { ok: true };
      const out = refs.length === 1 ? [typeof v === 'function' ? v(ref) : v] : resolveAll(st.model, st.values, refs, v, list) ?? refs.map((r) => (typeof v === 'function' ? v(r) : v));
      for (const [k, r] of refs.entries()) {
        if (!validationsOf(st.model, r).length) continue;
        res = await validateChange(st.model, list?.[k] ?? st.values, r, out[k]);
        if (!res.ok) break;
      }
      return res;
    };
    const markValid = () => {
      if (!validated) return;
      const st = stR;
      st.validity ??= new Map();
      for (const r of refs) for (const x of validationsOf(st.model, r)) st.validity.set(validityKey(st, x), '');
      if (st === ctx.S) { paintValidity(); ctx.refreshProps?.(); }
    };
    const set = !validated ? applyChecked : async (v, keep) => {
      const st = stR;
      const seqs = inputSeq.get(st) ?? inputSeq.set(st, new Map()).get(st);
      const seqKey = refs.join(' ');
      const mySeq = (seqs.get(seqKey) ?? 0) + 1;
      seqs.set(seqKey, mySeq);
      if (!fitsAll(v)) { await rejectValue(misfit(), st); return false; }
      const res = await check(v, st, valuesNow());
      if (orphaned(c.ctrl(), st)) return;
      if (seqs.get(seqKey) !== mySeq) return;
      if (!res.ok) { await rejectValue(res.message, st); return false; }
      const applied = apply(v, keep);
      if ((applied?.then ? await applied : applied) === false) return false;
      markValid();
    };

    const tracked = (v) => {
      const p = set(v);
      if (p?.then) for (const s of new Set(cross ? stateList : [stR])) ctx.deviceUndo?.input?.(s, p);
      return p;
    };
    const perState = () => (cross ? [...byStates()] : [[stR, refs]]);
    const draft = (v, copyOf) => {
      const lead = copyOf(stR);
      const list = stateList?.map((s) => copyOf(s).values) ?? null;
      if (!fitsAll(v, lead, list)) return null;
      const groups = perState().map(([s, rs]) => ({ st: copyOf(s), rs, v }));
      const write = () => {
        const jobs = [];
        for (const { st, rs } of groups) {
          const before = beforeCalc(st);
          put(st, rs, v);
          if (st.model.calcs?.length) jobs.push(recalc(rs, () => ctx.syncModel?.(st), undefined, st, before));
        }
        return jobs.length ? Promise.all(jobs).then(() => ({ plain: false })) : { plain: false };
      };
      const run = () => {
        if (groups.every(isPlain)) { for (const { st, rs } of groups) setAll(st.model, st.values, rs, v, { assign: false }); return { plain: true }; }
        for (const g of groups) g.st.calcRejected = null;
        if (overflowOf(groups)) return null;
        if (!groups.some((g) => g.st.model.calcs?.length)) return write();
        return calcError(groups, true).then((err) => (err ? null : write()));
      };
      return validated ? check(v, lead, list).then((res) => (res.ok ? run() : null)) : run();
    };
    return { set: tracked, commit: set, draft, undoInfo, perState, markValid, linked: (st, rs, v, hidden, write) => applyLinked(st, rs, v, hidden, stR, write),
      confirmed: (v, hits, keep) => (cross ? applyCross(v, hits, keep) : applyLinked(stR, refs, v, hits.get(stR), stR)), refuse: () => discard(stR) };
  }

  return { forParam };
}

const IDLE_MS = 200;
const IDLE_MAX_MS = 2000;

export function whenIdle(fn) {
  if (globalThis.requestIdleCallback) {
    const id = requestIdleCallback(fn, { timeout: IDLE_MAX_MS });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(fn, IDLE_MS);
  return () => clearTimeout(id);
}

export function createEffectPrep(gilt) {
  const done = new WeakSet();
  const queue = new Map();
  let stop = null;

  function arm() {
    if (!stop && queue.size) stop = whenIdle(run);
  }
  function run() {
    stop = null;
    for (const [st, { model, steps }] of queue) {
      if (st.model !== model || !gilt(st)) { queue.delete(st); continue; }
      steps.shift()();
      if (!steps.length) { done.add(model); queue.delete(st); }
      break;
    }
    arm();
  }
  return {
    plan(st) {
      const { model, template = null } = st;
      if (!model || st.readonly || done.has(model) || queue.get(st)?.model === model) return;
      queue.set(st, { model, steps: [() => textRefsOf(model), () => effectRefsOf(model, template)] });
      arm();
    },
    destroy() { stop?.(); stop = null; queue.clear(); },
  };
}
