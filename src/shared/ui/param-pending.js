
export const TYPE_COMMIT_MS = 250;
export const STEP_END_MS = 800;
export const HOLD_END_MS = 2500;

export function createParamPending(ctx, sessions) {
  const open = new Set();
  const running = new Set();
  let count = 0;
  let flushing = null;
  const sentFields = new WeakSet();
  const shownText = new WeakMap();
  const submitted = new WeakMap();
  const closing = new WeakMap();
  let draws = 0;
  const moving = [];
  let held = null;

  const hit = (states, sel) => sel === null || sel === undefined || states.some((s) => (typeof sel === 'function' ? sel(s) : s === sel));
  const jobsOf = (sel, upTo = Infinity) => [...running].filter((r) => r.no <= upTo && hit(r.states, sel)).map((r) => r.job);
  const sameParam = (f, g) => f.st === g.st && f.id === g.id && f.key === g.key;
  const entryOf = (f) => [...open].find((e) => sameParam(e.field, f) && (e.field === f || !e.field.input.isConnected)) ?? null;
  const typedAt = (input) => [...open].find((e) => e.typed && e.field.input === input) ?? null;
  const stop = (e) => { clearTimeout(e.timer); clearTimeout(e.end); e.timer = e.end = null; };

  function note(states, p) {
    if (!p?.then) return;
    const run = { states, job: null, no: flushing ?? ++count };
    run.job = (async () => {
      try { await p; } catch { }
      for (const s of states) await ctx.deviceUndo?.settled?.(s);
    })().catch(() => {}).then(() => { running.delete(run); });
    running.add(run);
  }
  const prior = (states) => { const jobs = jobsOf((s) => states.includes(s)); return jobs.length ? Promise.all(jobs) : null; };

  function drawWith(e, fn) {
    const was = held;
    held = e.keep ? e : null;
    try { return fn(); } finally { held = was; }
  }
  function offer(e, v) {
    e.session ??= sessions.open(e.field, (fn) => drawWith(e, fn));
    e.session.offer(v);
  }
  function offerTyped(e) {
    e.timer = null;
    if (!open.has(e) || !e.typed || e.field.popup?.()) return;
    const f = e.session?.field ?? e.field;
    const r = f.read?.(e.field.input.value, e.session?.values() ?? f.st.values);
    if (r?.draft) offer(e, r.v);
  }
  const armTyped = (e) => { clearTimeout(e.timer); e.timer = setTimeout(() => offerTyped(e), ctx.paramTypeMs ?? TYPE_COMMIT_MS); };
  const armEnd = (e, ms = STEP_END_MS) => { clearTimeout(e.end); e.end = setTimeout(() => { if (!e.field.unit.contains(e.field.input.ownerDocument.activeElement)) flush(e); }, ms); };

  function finish(e, v, bad = false) {
    const { field: f, session } = e;
    stop(e);
    open.delete(e);
    e.keep = bad;
    const { input } = f;
    submitted.set(input, input.value);
    closing.set(input, { text: input.value, v });
    sentFields.add(input);
    const p = session.finish(v);
    const done = () => { closing.delete(input); };
    if (p?.then) {
      p.then(done, done);
      for (const st of f.states) ctx.deviceUndo?.input?.(st, p);
      note(f.states, p);
    } else {
      queueMicrotask(done);
      if (!bad) f.settle();
    }
    return p;
  }
  function flush(e) {
    if (!open.has(e)) return;
    const was = flushing;
    flushing = e.no;
    try { flushNow(e); } finally { flushing = was; }
  }
  function flushNow(e) {
    stop(e);
    const f = e.field;
    if (e.session?.changed()) {
      const r = e.typed ? e.session.field.read(f.input.value, e.session.values()) : { v: e.value };
      finish(e, r?.v, !!r?.bad);
      return;
    }
    e.session?.cancel();
    e.session = null;
    if (e.typed) {
      open.delete(e);
      if (f.input.value !== shownText.get(f.input)) f.input.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    const before = prior(f.states);
    if (before) {
      if (!e.due) { e.due = true; before.then(() => { if (e.due) { e.due = false; flush(e); } }); }
      return;
    }
    open.delete(e);
    if (!f.mixed && e.value === String(f.st.values[f.ref] ?? '')) { f.show(e.value); return; }
    submitted.set(f.input, f.input.value);
    f.set(e.value);
  }
  function drop(e) {
    stop(e);
    open.delete(e);
    const { session } = e;
    if (session) queueMicrotask(() => session.cancel());
  }

  function begin(f) {
    let e = entryOf(f);
    if (e) e.field = f;
    else { e = { field: f, typed: false, value: null, timer: null, end: null, due: false, session: null, keep: true, late: null }; open.add(e); }
    e.due = false;
    e.no = ++count;
    ctx.noteInput?.(f.states);
    sentFields.delete(f.input);
    submitted.delete(f.input);
    closing.delete(f.input);
    return e;
  }
  function leaveOthers(e) {
    e.late = true;
    for (const o of [...open]) if (o !== e) flush(o);
    const p = e.late = prior(e.field.states);
    p?.then(() => { if (e.late === p) e.late = null; });
  }
  function typed(f) {
    const e = begin(f);
    stop(e);
    Object.assign(e, { typed: true, value: null });
    leaveOthers(e);
    armTyped(e);
  }

  function step(f, value, held = false) {
    const e = begin(f);
    stop(e);
    Object.assign(e, { typed: false, value });
    leaveOthers(e);
    offer(e, value);
    if (open.has(e)) armEnd(e, held ? HOLD_END_MS : STEP_END_MS);
  }

  function release(f) {
    const e = entryOf(f);
    if (e && open.has(e) && !e.typed) armEnd(e);
  }

  function adopt(f) {
    for (const m of moving.at(-1) ?? []) if (m.e.field !== f && sameParam(m.e.field, f)) m.to.push(f);
    const e = [...open].find((x) => x.field === f);
    if (e && !e.typed) own(e, f);
  }
  function own(e, f) {
    if (e.session?.foreign()) { drop(e); return; }
    e.field = f;
    if (!e.typed) f.show(e.value);
  }
  const holds = (input) => (!!held?.typed && held.field.input === input) || !!typedAt(input)?.late;
  const keeps = (input, text) => {
    if (holds(input)) { shownText.set(input, text); return true; }
    return shownText.get(input) === text && input.value !== text && !sentFields.has(input) && (input === input.ownerDocument.activeElement || !!typedAt(input));
  };

  function attach(f, row) {
    const { input, unit } = f;
    shownText.set(input, input.value);
    let onArrow = false;
    row.addEventListener('mousedown', (ev) => { onArrow = ev.button === 0 && !!ev.target.closest?.('.ui-updown-btn') && unit.contains(ev.target); }, true);
    for (const type of ['mouseup', 'click']) row.addEventListener(type, () => { onArrow = false; }, true);
    row.addEventListener('input', (ev) => {
      if (ev.target !== input) return;
      onArrow = false;
      typed(f);
    }, true);
    row.addEventListener('change', (ev) => {
      if (ev.target !== input) return;
      const e = entryOf(f);
      if (draws || (onArrow && e) || submitted.get(input) === input.value) { ev.stopImmediatePropagation(); return; }
      if (!e) return;
      if (e.session?.changed()) { ev.stopImmediatePropagation(); flush(e); return; }
      stop(e);
      open.delete(e);
      e.session?.cancel();
    }, true);
    row.addEventListener('keydown', (ev) => {
      const e = ev.key === 'Enter' && !ev.isComposing ? entryOf(f) : null;
      if (!e) return;
      if (e.typed) {
        if (ev.target !== input || input.tagName !== 'INPUT' || input.getAttribute('aria-expanded') === 'true') return;
        flush(e);
        submitted.set(input, input.value);
        return;
      }
      if (ev.target !== input) ev.preventDefault();
      flush(e);
    }, true);
    row.addEventListener('focusout', (ev) => {
      const e = draws || !unit.contains(ev.target) ? null : entryOf(f);
      if (!e) return;
      const inside = ev.relatedTarget ? unit.contains(ev.relatedTarget) : onArrow;
      if (inside) armEnd(e); else flush(e);
    });
  }

  function drawing(host, fn, after) {
    const mine = [...open].filter((e) => host.contains(e.field.input));
    const twins = (e) => [...host.querySelectorAll(`[id="${CSS.escape(e.field.input.id)}"]`)];
    const moves = mine.map((e) => ({ e, nth: twins(e).indexOf(e.field.input), to: [] }));
    moving.push(moves);
    draws++;
    try {
      try { return fn(); } finally {
        moving.pop();
        for (const { e, nth, to } of moves) {
          if (!open.has(e) || host.contains(e.field.input)) continue;
          const now = twins(e);
          const f = to.find((x) => x.input === now[nth]) ?? to.find((x) => host.contains(x.input));
          if (f) own(e, f);
        }
        after();
      }
    } finally {
      draws--;
      const lost = mine.filter((e) => !host.contains(e.field.input));
      if (lost.length) queueMicrotask(() => { for (const e of lost) if (!e.field.input.isConnected) flush(e); });
    }
  }

  const hasPending = (sel = null, nurOffen = false) => [...open].some((e) => hit(e.field.states, sel)) || (!nurOffen && jobsOf(sel).length > 0);
  async function commitPending(sel = null, nurJetzige = false) {
    const upTo = nurJetzige ? count : Infinity;
    for (;;) {
      for (const e of [...open]) if (e.no <= upTo && hit(e.field.states, sel)) flush(e);
      const jobs = jobsOf(sel, upTo);
      if (!jobs.length) return;
      await Promise.all(jobs);
    }
  }

  return {
    attach, adopt, keeps, step, release, note, prior, drawing, hasPending, commitPending,
    typing: (input) => holds(input) || !!typedAt(input),
    holds,
    closed: (f) => { if (f.input?.isConnected && !draws && (typedAt(f.input) || f.input.value !== shownText.get(f.input))) typed(f); },
    take(f, v) {
      const end = f.input ? closing.get(f.input) : null;
      if (end && (end.text === f.input.value || end.v === v)) return { p: undefined };
      const e = [...open].find((x) => sameParam(x.field, f)) ?? null;
      return e?.session?.changed() ? { p: finish(e, v) } : null;
    },
    redrawn: (input) => {
      const e = shownText.get(input) !== input.value ? typedAt(input) : null;
      if (e) drop(e);
      shownText.set(input, input.value);
      sentFields.delete(input);
    },
    sent: (input) => {
      if (!input) return;
      sentFields.add(input);
      for (const e of [...open]) if (e.field.input === input) { stop(e); open.delete(e); e.session?.cancel(); }
    },
    wasSent: (input) => sentFields.has(input),
    shown: (input) => shownText.get(input) ?? input.defaultValue,
    destroy: () => { for (const e of open) { stop(e); e.session?.cancel({ quiet: true }); } open.clear(); },
  };
}
