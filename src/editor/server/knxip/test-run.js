import {
  KIND, STEP_STATE, RUN_STATE, RUN_REASON, validateStep, stepData, pauseMs, continuesAfterFailure, evaluateCheck, isSuspended,
} from '../../core/testsuite.js';

const REAL_TIMERS = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h) };
const RESPONSES_KEEP = 16;

const bytesOf = (v) => ({ data: Array.from(v.data ?? []), small: v.small === true });

export function createTestRun({ id, project, steps, send, timers = REAL_TIMERS, now = Date.now, onChange = null }) {
  const items = steps.map((step) => ({ step, state: isSuspended(step) ? STEP_STATE.suspended : STEP_STATE.pending, reason: null, value: null }));
  const skipped = items.filter((it) => it.state === STEP_STATE.suspended).length;
  let state = RUN_STATE.running;
  let rev = 1;
  const startedAt = now();
  let error = null;
  let endedAt = null;
  let aborted = false;
  let started = false;
  const abortHooks = new Set();
  let seq = 0;
  let sendMark = 0;
  const last = new Map();
  const responses = new Map();
  const waiters = new Set();
  let finish;
  const done = new Promise((r) => { finish = r; });

  const view = () => ({
    id, project, state, rev, startedAt: new Date(startedAt).toISOString(), endedAt: endedAt === null ? null : new Date(endedAt).toISOString(), ...(error && { error }), ...(skipped && { suspended: skipped }),
    steps: items.map((it) => ({ id: it.step.id, state: it.state, ...(it.reason && { reason: it.reason }), ...(it.value && { value: it.value }) })),
  });
  const changed = () => { rev++; if (onChange) { try { onChange(view()); } catch { } } };

  function receive(t) {
    if (!t || !Number.isInteger(t.dst) || (t.service !== 'write' && t.service !== 'response') || !Array.isArray(t.data ?? [])) return;
    const at = Number.isFinite(t.time) ? t.time : now();
    if (at < startedAt) return;
    const entry = { seq: ++seq, at, ...bytesOf(t) };
    last.set(t.dst, { ...entry, service: t.service });
    const response = t.service === 'response';
    if (response) {
      const list = responses.get(t.dst) ?? [];
      list.push(entry);
      if (list.length > RESPONSES_KEEP) list.shift();
      responses.set(t.dst, list);
    }
    for (const w of [...waiters]) if (w.ga === t.dst && entry.seq > w.mark && (response || w.anyService)) w.wake(entry);
  }

  function delay(ms) {
    if (!(ms > 0)) return Promise.resolve(true);
    return new Promise((resolve) => {
      let h = null;
      const hook = () => { timers.clear(h); abortHooks.delete(hook); resolve(false); };
      h = timers.set(() => { abortHooks.delete(hook); resolve(true); }, ms);
      abortHooks.add(hook);
    });
  }
  function awaitEntry({ ga, mark, anyService, accept = () => true }, ms) {
    return new Promise((resolve) => {
      let h = null;
      const end = (out) => { timers.clear(h); waiters.delete(w); abortHooks.delete(hook); resolve(out); };
      const w = { ga, mark, anyService, wake: (entry) => { if (accept(entry)) end({ entry }); } };
      const hook = () => end({ aborted: true });
      h = timers.set(() => end({ timeout: true }), ms);
      waiters.add(w);
      abortHooks.add(hook);
    });
  }
  function awaitResponse(ga, mark, ms) {
    const early = (responses.get(ga) ?? []).find((e) => e.seq > mark);
    return early ? Promise.resolve({ entry: early }) : awaitEntry({ ga, mark, anyService: false }, ms);
  }
  const valueOf = (entry) => ({ ...bytesOf(entry), time: new Date(entry.at).toISOString() });
  const checkedValue = (entry) => ({ ...valueOf(entry), ...(entry.seq <= sendMark && { beforeSend: true }) });
  async function check(step) {
    const evaluate = () => evaluateCheck(step, last.get(step.ga) ?? null);
    const result = (ok, reason, entry) => ({ ok, ...(!ok && { reason }), ...(entry && { value: checkedValue(entry) }) });
    const first = evaluate();
    if (first.ok || step.wait !== true) return result(first.ok, first.reason, last.get(step.ga));
    const w = await awaitEntry({ ga: step.ga, mark: seq, anyService: true, accept: (entry) => evaluateCheck(step, entry).ok }, step.timeoutMs);
    if (w.aborted) return w;
    return w.entry ? result(true, null, w.entry) : result(false, { ...evaluate().reason, timeoutMs: step.timeoutMs }, last.get(step.ga));
  }
  function sending(request) {
    return new Promise((resolve) => {
      const hook = () => resolve({ aborted: true });
      abortHooks.add(hook);
      Promise.resolve().then(() => send(request)).then(
        (out) => { abortHooks.delete(hook); resolve({ out }); },
        (e) => { abortHooks.delete(hook); resolve({ out: { ok: false, code: 'internal', message: String(e?.message ?? e) } }); },
      );
    });
  }
  const sendReason = (out) => {
    const { ok, code, ...rest } = out;
    return { code: RUN_REASON.send, sendCode: code ?? 'error', ...rest };
  };

  async function execute(step) {
    const errors = validateStep(step);
    if (errors.length) return { ok: false, reason: errors[0] === 'unknownKind' ? { code: RUN_REASON.unknownKind } : { code: RUN_REASON.invalid, errors } };
    switch (step.kind) {
      case KIND.send: {
        const d = stepData(step);
        sendMark = seq;
        const r = await sending({ ga: step.ga, service: 'write', data: d.data, small: d.small });
        if (r.aborted) return r;
        return r.out.ok ? { ok: true } : { ok: false, reason: sendReason(r.out) };
      }
      case KIND.check:
        return check(step);
      case KIND.read: {
        const mark = seq;
        const r = await sending({ ga: step.ga, service: 'read', data: [], small: false });
        if (r.aborted) return r;
        if (!r.out.ok) return { ok: false, reason: sendReason(r.out) };
        if (r.out.value) receive({ dst: step.ga, service: 'response', ...r.out.value });
        if (!step.wait) return { ok: true };
        const fail = { ok: false, reason: { code: RUN_REASON.noAnswer, timeoutMs: step.timeoutMs } };
        const w = await awaitResponse(step.ga, mark, step.timeoutMs);
        if (w.aborted) return w;
        return w.entry ? { ok: true, value: valueOf(w.entry) } : fail;
      }
      default: {
        return (await delay(pauseMs(step))) ? { ok: true } : { aborted: true };
      }
    }
  }

  async function run() {
    if (started) return done;
    started = true;
    try {
      for (const it of items) {
        if (aborted) break;
        if (it.state === STEP_STATE.suspended) continue;
        it.state = STEP_STATE.active;
        changed();
        let r;
        try { r = await execute(it.step); } catch (e) { r = { ok: false, reason: { code: RUN_REASON.send, sendCode: 'internal', message: String(e?.message ?? e) } }; }
        if (aborted || r.aborted) { it.state = STEP_STATE.pending; break; }
        if (r.value) it.value = r.value;
        if (r.ok) { it.state = STEP_STATE.done; changed(); continue; }
        it.state = STEP_STATE.failed;
        it.reason = r.reason;
        changed();
        if (!continuesAfterFailure(it.step)) { state = RUN_STATE.failed; break; }
      }
      if (!aborted && state === RUN_STATE.running) state = RUN_STATE.done;
    } finally {
      for (const it of items) if (it.state === STEP_STATE.active) it.state = STEP_STATE.pending;
      endedAt ??= Math.max(now(), startedAt);
      changed();
      finish();
    }
    return done;
  }

  function terminate(next, err = null) {
    if (aborted || state !== RUN_STATE.running) return false;
    aborted = true;
    state = next;
    if (err) error = err;
    endedAt = Math.max(now(), startedAt);
    for (const it of items) if (it.state === STEP_STATE.active) it.state = STEP_STATE.pending;
    changed();
    for (const hook of [...abortHooks]) hook();
    if (!started) finish();
    return true;
  }
  const abort = () => { terminate(RUN_STATE.stopped); };
  const fail = (err) => terminate(RUN_STATE.failed, { code: String(err?.code ?? 'error'), ...(err && typeof err === 'object' ? err : {}) });

  return { id, project, receive, run, abort, fail, view, finished: () => done, running: () => state === RUN_STATE.running };
}
