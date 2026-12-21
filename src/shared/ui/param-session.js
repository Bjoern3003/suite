import { assignHistory, setAssignHistory, atStandard } from '../core/logic.js';
import { overlayValues, stillValid, valueAt, putValue, ABSENT } from '../core/value-overlay.js';
import { flatPages, dropAway } from '../core/multi-page.js';
import { inputLocked } from './param-apply.js';

const sameHistory = (a, b) => a === b || (!!a && !!b && a.size === b.size && [...a].every((r) => b.has(r)));

export function createParamSessions(ctx, { redrawOf, showValues, prior }) {
  function open(f, draw) {
    const { apply, states, refs } = f;
    const lead = f.st;
    let wrote = false;
    let base = null;
    let last = null;
    const moved = new Set();
    let want = null;
    let busy = false;
    let dead = false;
    let drafting = false;
    const holds = new Map();
    const multi = states.length > 1;

    const keyOf = (v) => JSON.stringify(refs.map((r) => String(typeof v === 'function' ? v(r) : v)));
    const isBase = (v) => !f.mixed && keyOf(v) === keyOf(ownAt(base.get(lead), f.ref) ?? '');
    const ownAt = (b, r) => { const v = b.own.get(r); return v === ABSENT ? undefined : v; };
    const locked = () => states.some(inputLocked);
    const save = (st) => ctx.scheduleSave?.(st, { changed: moved.delete(st) });

    function capture() {
      base = new Map(apply.perState().map(([st, rs]) => {
        const before = new Map();
        const history = assignHistory(st.values);
        return [st, { of: st.values, model: st.model, template: st.template ?? null, history, shown: history, before, now: new Map(),
          own: new Map(rs.map((r) => [r, valueAt(st.values, r)])), values: overlayValues(st.values, { start: before, history }).values }];
      }));
      last = null;
      wrote = false;
    }
    const same = (st) => st.values === base.get(st).of;
    const ownMoved = (st) => { const b = base.get(st); return [...b.own].some(([r, v]) => valueAt(st.values, r) !== (b.now.has(r) ? b.now.get(r) : v)); };
    const holdsStill = (st) => {
      const b = base.get(st);
      return same(st) && (st.template ?? null) === b.template && (st.template || st.model === b.model) && !ownMoved(st) && sameHistory(assignHistory(st.values), b.shown)
        && [...b.now].every(([r, v]) => valueAt(st.values, r) === v) && (last?.out.get(st).seen ?? []).every((seen) => stillValid(st.values, seen, b.now));
    };
    const intact = () => states.every(holdsStill);
    const atBase = (st) => !base.get(st).now.size && holdsStill(st);
    const release = (st) => { holds.get(st)?.(); holds.delete(st); };

    function write(st, list, history, touch = null) {
      const changed = list.filter(([r, v]) => valueAt(st.values, r) !== v);
      if (changed.length) { touch?.(changed.map(([r]) => r)); moved.add(st); }
      for (const [r, v] of changed) putValue(st.values, r, v);
      setAssignHistory(st.values, history);
      base.get(st).shown = history;
      ctx.syncModel?.(st);
    }
    function show(st, out, touch = null) {
      const { before, now, history } = base.get(st);
      const start = new Map(before);
      for (const r of out?.set.keys() ?? []) if (!start.has(r)) start.set(r, valueAt(st.values, r));
      const next = new Map([...start].map(([r, v]) => [r, out?.set.has(r) ? out.set.get(r) : v]));
      write(st, [...next], out ? out.history : history, touch);
      before.clear();
      now.clear();
      for (const [r, v] of next) if (v !== start.get(r)) { before.set(r, start.get(r)); now.set(r, v); }
    }
    function put(st, fn) {
      const rs = apply.perState().find(([s]) => s === st)[1];
      const h = ctx.deviceUndo?.begin(st, apply.undoInfo(st, rs, wrote));
      try { fn(h?.touch); } finally { h?.end(null); }
    }
    function unwind(st) {
      if (same(st) || !holds.has(st)) {
        const { before, now, history } = base.get(st);
        put(st, (touch) => write(st, [...now].filter(([r, v]) => valueAt(st.values, r) === v).map(([r]) => [r, before.get(r)]), history, touch));
        if (same(st)) { before.clear(); now.clear(); }
      }
      release(st);
    }
    const back = (list = states) => { for (const st of list) unwind(st); wrote = true; };

    function draftOn() {
      if (drafting) return;
      drafting = true;
      for (const st of states) st.drafts = (st.drafts ?? 0) + 1;
    }
    function over({ quiet = false } = {}) {
      for (const st of [...holds.keys()]) release(st);
      if (!drafting) return;
      drafting = false;
      for (const st of states) {
        if (--st.drafts > 0) continue;
        const flat = flatPages(st.pages ?? []);
        const done = [st, st.split].filter(Boolean).map((V) => dropAway(V, flat));
        if (done.includes('back') && !quiet) redrawOf(st);
        if (done.some(Boolean)) ctx.scheduleSave?.(st, { changed: false });
      }
    }

    function redraw(plain, marks) {
      draw(() => {
        if (plain) { showValues(apply.perState().map(([st, rs]) => ({ st, rs })), marks); return; }
        redrawOf(lead, false, false);
        for (const st of states) if (st !== lead) ctx.onDeviceValuesChanged?.(st);
      });
    }

    function adopt(next) {
      if (next) draftOn();
      const plain = next ? next.plain && (!last || last.plain) : last.plain;
      const std = (st, rs) => rs.map((r) => atStandard(st.model, st.defaults, r, st.values[r])).join();
      const before = new Map(apply.perState().map(([st, rs]) => [st, std(st, rs)]));
      for (const st of states) {
        const hit = !!next?.hits.get(st)?.length;
        if ((hit || multi) && !holds.has(st) && ctx.holdSave) holds.set(st, ctx.holdSave(st, base.get(st).values));
        put(st, (touch) => show(st, next?.out.get(st) ?? null, touch));
        if (!hit && !(multi && next)) release(st);
        if (!plain) st.calcRejected = null;
      }
      last = next;
      wrote = true;
      const marks = new Set(apply.perState().filter(([st, rs]) => std(st, rs) !== before.get(st)).map(([st]) => st));
      for (const st of states) save(st);
      if (next) apply.markValid();
      redraw(plain, marks);
    }

    function settleForeign() {
      let reverted = false;
      for (const [st, hidden] of last?.hits ?? []) {
        if (!hidden.length) continue;
        reverted = true;
        unwind(st);
        ctx.scheduleSave?.(st);
      }
      for (const st of [...holds.keys()]) release(st);
      return reverted;
    }

    function compute(v) {
      if (locked()) return undefined;
      if (base && !intact()) { settleForeign(); base = null; }
      if (!base) capture();
      const key = keyOf(v);
      if (last?.key === key) return undefined;
      if (isBase(v)) { if (last) adopt(null); return undefined; }
      const start = (st) => { const b = base.get(st); return overlayValues(b.of, { start: b.before, history: b.history }); };
      const drafts = new Map(states.map((st) => [st, start(st)]));
      const copies = new Map(states.map((st) => [st, { ...st, model: base.get(st).model, values: drafts.get(st).values }]));
      const done = (res) => {
        if (dead || !res || want) return;
        if (locked()) return;
        if (!intact() || !states.every((st) => stillValid(st.values, drafts.get(st).seen, base.get(st).now))) { want = { v }; return; }
        const g = ctx.linkGuard;
        const hits = new Map();
        const out = new Map(states.map((st) => {
          const { values, set, seen } = drafts.get(st);
          const from = start(st);
          hits.set(st, !res.plain && g?.has(st) ? g.hidden(st, values, from.values) : []);
          return [st, { set, seen: [seen, from.seen], history: assignHistory(values) }];
        }));
        adopt({ key, out, hits, plain: res.plain });
      };
      const res = apply.draft(v, (st) => copies.get(st));
      if (!res?.then) { done(res); return undefined; }
      return res.then(done);
    }
    function pump() {
      while (want && !busy && !dead) {
        let job = prior(states);
        if (!job) { const { v } = want; want = null; job = compute(v); }
        if (!job) continue;
        busy = true;
        job.catch((e) => { console.error(e); }).then(() => { busy = false; pump(); });
      }
    }

    async function confirmLinks(v) {
      const hits = [...last.hits].filter(([, hidden]) => hidden.length);
      let ok = false;
      try { ok = await ctx.linkGuard.confirm(hits.map(([st, hidden]) => ({ st, hidden }))); } catch (e) { ctx.setStatus?.(e?.message ?? String(e), true); }
      if (!ok || locked()) {
        back();
        for (const st of states) save(st);
        if (ok) apply.refuse(); else redrawOf(lead, true);
        for (const st of states) if (st !== lead) ctx.onDeviceValuesChanged?.(st);
        return false;
      }
      if (!intact()) { back(); return apply.confirmed(v, new Map(hits), true); }
      back(hits.map(([st]) => st));
      for (const st of states) if (holds.has(st)) { release(st); save(st); }
      const rsOf = new Map(apply.perState());
      const res = await Promise.all(hits.map(([st, hidden]) => apply.linked(st, rsOf.get(st), v, hidden, () => {
        if (!atBase(st)) return false;
        show(st, last.out.get(st));
        return true;
      })));
      return res.every(Boolean);
    }

    function finish(v) {
      dead = true;
      want = null;
      let p;
      try { p = end(v); } finally { if (!p?.then) over(); }
      if (p?.then) p.catch(() => {}).then(async () => { for (const st of states) await ctx.deviceUndo?.settled?.(st); }).then(() => over(), () => over());
      return p;
    }
    function end(v) {
      if (!intact()) {
        settleForeign();
        capture();
        if (v !== undefined && !isBase(v)) return apply.commit(v);
        draw(() => redrawOf(lead));
        return undefined;
      }
      const hit = [...last.hits.values()].some((l) => l.length);
      const free = () => { for (const st of states) if (holds.has(st)) { release(st); save(st); } };
      if (v !== undefined && keyOf(v) === last.key) { if (hit) return confirmLinks(v); free(); return undefined; }
      if (locked() && !hit) { free(); apply.refuse(); return undefined; }
      const drop = v === undefined || isBase(v);
      back();
      if (drop) {
        for (const st of states) save(st);
        redraw(last.plain, new Set(states));
        return undefined;
      }
      const after = (ok) => { if (ok === false) for (const st of states) { ctx.scheduleSave?.(st); if (st !== lead) ctx.onDeviceValuesChanged?.(st); } return ok; };
      const p = apply.commit(v, true);
      return p?.then ? p.then(after) : after(p);
    }

    return {
      field: f,
      offer(v) { want = { v }; pump(); },
      changed: () => !!last,
      values: () => (base?.get(lead) ?? lead).values,
      foreign: () => !!base && states.some(ownMoved),
      finish,
      cancel({ quiet = false } = {}) {
        if (dead) return;
        dead = true;
        want = null;
        try { if (last && settleForeign() && !quiet) redrawOf(lead); } finally { over({ quiet }); }
      },
    };
  }
  return { open };
}
