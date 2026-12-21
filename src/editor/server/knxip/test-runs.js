import { normalizeTest, STEPS_MAX } from '../../core/testsuite.js';
import { createTestRun } from './test-run.js';

export class TestRunError extends Error {
  constructor(status, code, message, params = {}) { super(message); this.status = status; this.code = code; this.params = params; }
}

const WAIT_MAX_MS = 25000;
const WAITERS_MAX = 8;
const WATCH_MS = 500;
const CLOSE_WAIT_MS = 3000;
const KEEP_RUNS = 20;
const REAL_TIMERS = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h) };
const IS_SECURE = (t) => t?.apci === 0x3f1;

function outcomeOf({ status, body }) {
  if (status >= 200 && status < 300) {
    return { ok: true, ...(body?.value && { value: { data: [...body.value.data], small: !!body.value.small } }), ...(typeof body?.answered === 'boolean' && { answered: body.answered }) };
  }
  const { error, code, ...rest } = body ?? {};
  return { ok: false, code: typeof code === 'string' ? code : `http${status}`, status, ...(typeof error === 'string' && { message: error }),
    ...(rest.detail !== undefined && { detail: rest.detail }), ...(rest.device !== undefined && { device: rest.device }), ...(rest.returnCode !== undefined && { returnCode: rest.returnCode }) };
}

export function createTestRuns({ createRunBus, sendVia, open = null, projectExists = null, onValue = null, describeError = null, timers = REAL_TIMERS, now = Date.now, newId = defaultId, log = null }) {
  const runs = new Map();
  const byProject = new Map();

  function prune() {
    if (runs.size <= KEEP_RUNS) return;
    const keep = new Set(byProject.values());
    for (const [id, e] of runs) { if (runs.size <= KEEP_RUNS) break; if (!keep.has(id) && !e.run.running()) runs.delete(id); }
  }

  const failure = (code, x, t) => {
    const busCode = String(x?.code ?? 'error');
    let message = '';
    try { message = describeError?.({ code: busCode, detail: x?.detail ?? '' }, t) ?? ''; } catch { message = ''; }
    return { code, busCode, message: message || String(x?.detail || x?.message || busCode) };
  };

  async function drive(e) {
    const { run, inst } = e;
    let watch = null;
    try {
      let cause = null;
      await Promise.race([Promise.resolve().then(() => inst.start({ project: e.project })).catch((err) => { cause = err; log?.(`Testlauf ${run.id}: Verbindung nicht aufgebaut (${err?.code ?? err?.message ?? err})`); }), e.aborted]);
      const st = run.running() ? inst.status?.() : null;
      if (run.running() && (cause || st?.error || (st && !st.connected && !st.waiting))) run.fail(failure('connect', cause ?? st?.error ?? { code: 'notConnected' }, e.t));
      const tick = () => {
        watch = null;
        if (!run.running()) return;
        if (inst.active && !inst.active()) { run.fail(failure('connectionLost', inst.status?.().error ?? { code: 'closed' }, e.t)); return; }
        watch = timers.set(tick, WATCH_MS);
      };
      if (run.running()) watch = timers.set(tick, WATCH_MS);
      await run.run();
    } finally {
      if (watch !== null) timers.clear(watch);
      try { inst.dispose?.('stop'); } catch { }
    }
  }

  return {
    start({ project, steps, t = (s) => s }) {
      if (typeof project !== 'string' || !project || project.length > 200) throw new TestRunError(400, 'invalid', t('Ungültige Angabe „project“.'));
      if (projectExists && !projectExists(project)) throw new TestRunError(404, 'notFound', t('Projekt nicht gefunden.'));
      if (!Array.isArray(steps)) throw new TestRunError(400, 'invalid', t('Ungültige Angabe „steps“.'));
      if (steps.length > STEPS_MAX) throw new TestRunError(400, 'tooMany', t('Ein Test hat höchstens {max} Elemente.', { max: STEPS_MAX }), { max: STEPS_MAX });
      const prev = byProject.get(project);
      if (prev && runs.get(prev)?.run.running()) throw new TestRunError(409, 'busy', t('Im Projekt läuft bereits ein Test.'));
      const test = normalizeTest({ steps });
      const id = newId();
      const e = { project, t, inst: null, listeners: new Set(), run: null, aborted: null, abortNow: null, driven: null };
      e.aborted = new Promise((r) => { e.abortNow = r; });
      e.run = createTestRun({
        id, project, steps: test.steps,
        send: async (request) => outcomeOf(await sendVia(e.inst, { ...request, project, ...(request.service === 'read' ? { readFor: project } : { writeFor: project }) }, t)),
        timers, now,
        onChange: (v) => { for (const fn of [...e.listeners]) { try { fn(v); } catch { } } },
      });
      e.inst = createRunBus({
        project,
        onGroupValue: (tg, dir) => {
          if (dir === 'out') return;
          if (onValue) { try { onValue(project, tg, dir); } catch { } }
          let plain = tg;
          if (IS_SECURE(tg)) { try { plain = open?.(project, tg) ?? null; } catch { plain = null; } }
          if (plain) e.run.receive(plain);
        },
      });
      runs.set(id, e);
      byProject.set(project, id);
      prune();
      e.driven = drive(e).catch((err) => { log?.(`Testlauf ${id}: ${err?.message ?? err}`); });
      return e.run.view();
    },
    get: (id) => runs.get(id)?.run.view() ?? null,
    latest: (project) => { const id = byProject.get(project); return id ? runs.get(id)?.run.view() ?? null : null; },
    cancel(id) {
      const e = runs.get(id);
      if (!e) return null;
      e.run.abort();
      e.abortNow();
      return e.run.view();
    },
    waitChange(id, since, ms) {
      const e = runs.get(id);
      if (!e) return Promise.resolve(null);
      const v = e.run.view();
      const wait = Math.min(WAIT_MAX_MS, Math.max(0, Number(ms) || 0));
      if (!(Number(since) >= v.rev) || !e.run.running() || wait === 0) return Promise.resolve(v);
      return new Promise((resolve) => {
        let h = null;
        const end = (out) => { clearTimeout(h); e.listeners.delete(fn); resolve(out); };
        const fn = (view) => end(view);
        h = setTimeout(() => end(e.run.view()), wait);
        h.unref?.();
        e.listeners.add(fn);
        while (e.listeners.size > WAITERS_MAX) [...e.listeners][0](e.run.view());
      });
    },
    stopProject(project) { const id = byProject.get(project); if (id) this.cancel(id); },
    async closeAll() {
      const all = [...runs.values()];
      for (const x of all) { x.run.abort(); x.abortNow(); }
      let h;
      const cap = new Promise((r) => { h = setTimeout(r, CLOSE_WAIT_MS); h.unref?.(); });
      await Promise.race([Promise.all(all.map((x) => Promise.all([x.run.finished(), x.driven]).catch(() => {}))), cap]);
      clearTimeout(h);
    },
    runningProjects: () => [...byProject].filter(([, id]) => runs.get(id)?.run.running()).map(([prj]) => prj),
    buses: () => [...runs.values()].filter((x) => x.run.running() && x.inst).map((x) => x.inst),
  };
}

function defaultId() { return Math.random().toString(36).slice(2, 10).padEnd(8, '0'); }
