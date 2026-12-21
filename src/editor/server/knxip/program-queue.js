import { PROGRAM_JOBS, QUEUE_TASKS, isProgramAction, isQueueTask, isCouplerDevice, ACCESS_QUESTION_CODES } from '../../../shared/core/program-jobs.js';

export const HISTORY_MAX = 500;
const TEXT_MAX = 200;
const cut = (s) => String(s ?? '').slice(0, TEXT_MAX);
const iso = (ms) => new Date(ms).toISOString();
const PROG_BUTTON_PHASES = new Set(['waitProgMode', 'multipleProgMode', 'foreignProgMode']);
const isAccessQuestion = (error) => ACCESS_QUESTION_CODES.includes(error?.code);

function errorOf(e) {
  const code = e?.extra?.code ?? e?.code ?? null;
  const detail = e?.detail ?? (code ? undefined : String(e?.message ?? e));
  return { code: code ?? 'connect', ...(e?.params !== undefined && e?.params !== null && { params: e.params }), ...(detail !== undefined && detail !== null && { detail }) };
}

export function createProgramQueue({ program, targets, onDevice, closeFor = null, newId, now = () => Date.now(), onChange = null, historyMax = HISTORY_MAX, tasks = {} }) {
  if (typeof newId !== 'function') throw new Error('createProgramQueue: newId fehlt');
  let active = null;
  const waiting = [];
  const failed = [];
  const history = [];
  let historyRev = 0;
  let closed = false;

  const changed = (...projects) => {
    for (const p of new Set(projects.filter((x) => x !== null && x !== undefined))) {
      try { onChange?.(p); } catch { }
    }
  };

  const toHistory = (rec) => {
    history.unshift(rec);
    if (history.length > historyMax) history.length = historyMax;
    historyRev++;
  };

  function sweep() {
    const moved = [];
    for (let i = failed.length - 1; i >= 0; i--) {
      const f = failed[i];
      const open = active?.project === f.project || waiting.some((w) => w.project === f.project);
      if (!open) { failed.splice(i, 1); toHistory(f); moved.push(f.project); }
    }
    return moved;
  }

  const itemOf = (rec, view) => { const items = view?.items ?? []; return items.find((x) => x.id === rec.device.id) ?? items[0] ?? null; };

  function askOf(rec, view) {
    const x = itemOf(rec, view);
    if (x?.state !== 'running') return null;
    if (x.ask?.kind === 'fullDownload') return { kind: 'fullDownload' };
    if (rec.steps[rec.i]?.kind === 'ia' && rec.mode !== 'overwrite' && PROG_BUTTON_PHASES.has(x.phase)) {
      const serialOffer = rec.mode !== 'serial' && rec.dev?.offer?.usable === true;
      const others = waiting.some((w) => w.batch === rec.batch);
      return { kind: 'progButton', serialOffer, serialAll: serialOffer && others };
    }
    return null;
  }

  const entryOf = (rec) => {
    const view = rec.job ? program.view(rec.job) : rec.view;
    const ask = rec.ask ?? (rec.job && rec.state === 'running' ? askOf(rec, view) : null);
    return {
      id: rec.id, project: rec.project, projectName: rec.projectName, batch: rec.batch.id, action: rec.action,
      device: { ...rec.device }, steps: rec.steps.map((s) => ({ ...s })), i: rec.i, mode: rec.mode,
      state: ask ? 'ask' : rec.state, reason: rec.reason, ask: ask && { ...ask }, error: rec.error && structuredClone(rec.error),
      startedAt: rec.startedAt, finishedAt: rec.finishedAt,
      view,
    };
  };

  const all = () => [...failed, ...(active ? [active] : []), ...waiting, ...history];
  const find = (id) => all().find((r) => r.id === id) ?? null;

  function activateNext() {
    active = closed ? null : waiting.shift() ?? null;
    if (active) { active.state = 'preparing'; active.startedAt = now(); }
    return active;
  }

  function end(rec, state, error = null) {
    if (active !== rec) return;
    rec.state = state;
    rec.error = error;
    rec.ask = null;
    rec.askError = null;
    rec.job = null;
    rec.abort = null;
    rec.planning?.abort();
    rec.planning = null;
    rec.data = null;
    rec.finishedAt = now();
    if (rec.dropped) { } else if (state === 'error') failed.push(rec); else toHistory(rec);
    const next = activateNext();
    const moved = sweep();
    changed(rec.project, next?.project, ...moved);
    if (next) run(next);
  }

  function fail(rec, error) {
    if (active !== rec) return;
    if (!rec.cancelled && !rec.dropped && isAccessQuestion(error)) {
      rec.secureN += 1;
      rec.askError = error;
      rec.ask = { kind: 'secureAccess', code: error.code, n: rec.secureN };
      rec.state = 'ask';
      rec.job = null;
      changed(rec.project);
      return;
    }
    end(rec, 'error', error);
  }

  function conclude(rec, view) {
    const items = view.items ?? [];
    const item = itemOf(rec, view);
    let state;
    let error = null;
    if (item?.state === 'done') state = 'done';
    else if (item?.state === 'error') { state = 'error'; error = item.error ? structuredClone(item.error) : { code: 'connect' }; } else if (item?.state === 'cancelled') state = 'cancelled';
    else state = view.state === 'cancelled' ? 'cancelled' : 'skipped';
    if (view.state === 'error' && view.error && !items.some((x) => x.state === 'error')) { state = 'error'; error = structuredClone(view.error); }
    if (state === 'done' && rec.i + 1 < rec.steps.length) state = 'cancelled';
    if (state === 'error') fail(rec, error); else end(rec, state, error);
  }

  async function drive(rec) {
    while (active === rec) {
      const step = rec.steps[rec.i];
      const serial = step.kind === 'ia' && !step.mode && (rec.serialNow || (rec.batch.serialAll && rec.dev?.offer?.usable === true));
      rec.mode = step.mode ?? (serial ? 'serial' : 'button');
      rec.state = 'preparing';
      let job;
      try {
        if (closeFor) await closeFor({ project: rec.project });
        if (active !== rec) return;
        const oldIas = rec.mode === 'overwrite' ? { [rec.device.id]: rec.oldIas?.[rec.device.id] } : null;
        const planning = new AbortController();
        rec.planning = planning;
        const items = await targets({ project: rec.project, kind: step.kind, devices: [rec.device.id], mode: rec.mode, oldIas, batch: rec.batch.id, signal: planning.signal });
        if (active !== rec) return;
        rec.planning = null;
        if (rec.dropped) { end(rec, 'cancelled'); return; }
        const keepIa = step.keepIa === true;
        job = program.start({ kind: step.kind, project: rec.project, items, mode: rec.mode, keepIa, batch: rec.batch.id, startedAt: iso(rec.startedAt), receivedAt: now(), onDevice: onDevice({ project: rec.project, keepIa }) });
      } catch (e) {
        if (active === rec) fail(rec, errorOf(e));
        return;
      }
      rec.job = job;
      rec.state = 'running';
      changed(rec.project);
      try { await job.settled; } catch { }
      if (active !== rec) return;
      const view = program.view(job);
      rec.view = structuredClone(view);
      rec.job = null;
      const again = rec.again;
      rec.again = false;
      if (again && !rec.cancelled && view.state === 'cancelled' && !(view.items ?? []).some((x) => x.state === 'done')) {
        rec.state = 'preparing';
        changed(rec.project);
        continue;
      }
      if (!rec.cancelled && (view.state === 'done' || (again && view.state === 'cancelled')) && rec.i + 1 < rec.steps.length && (view.items ?? []).some((x) => x.state === 'done')) {
        rec.i += 1;
        rec.state = 'preparing';
        changed(rec.project);
        continue;
      }
      conclude(rec, view);
      return;
    }
  }

  async function driveTask(rec) {
    rec.mode = null;
    rec.state = 'preparing';
    rec.view = null;
    const view = (over, item) => { rec.view = { ...rec.view, ...over, items: [{ ...rec.view.items[0], ...item }] }; };
    let state = 'done';
    let error = null;
    let item = null;
    try {
      if (closeFor) await closeFor({ project: rec.project });
      if (active !== rec) return;
      if (rec.dropped) { end(rec, 'cancelled'); return; }
      const ctl = new AbortController();
      rec.abort = ctl;
      rec.view = { state: 'running', startedAt: iso(rec.startedAt), finishedAt: null, source: null, items: [{ id: rec.device.id, address: rec.device.address, name: rec.device.name, state: 'running', work: null }] };
      rec.state = 'running';
      changed(rec.project);
      const r = await tasks[rec.action]({ project: rec.project, device: rec.device.id, data: rec.data, signal: ctl.signal, onSource: (source) => view({ source }), onProgress: (fields) => view({}, fields) });
      item = r?.item ?? null;
      if (r?.error) { state = 'error'; error = r.error; }
    } catch (e) {
      if (e?.code === 'canceled') state = 'cancelled'; else { state = 'error'; error = errorOf(e); }
    }
    if (active !== rec) return;
    rec.abort = null;
    if (rec.view) view({ state, finishedAt: iso(now()) }, { ...item, state, ...(error && { error }) });
    if (state === 'error') fail(rec, error); else end(rec, state);
  }
  const run = (rec) => { rec.ended = (isQueueTask(rec.action) ? driveTask : drive)(rec).catch((e) => { if (active === rec) { try { fail(rec, errorOf(e)); } catch { } } }); };

  const knownBatch = (batch) => (typeof batch === 'string' && batch ? all().filter((r) => r.batch.id === batch || r.batch.prev.includes(batch)) : []);
  const stackOf = (batch) => ({ id: typeof batch === 'string' && batch ? batch : newId(), serialAll: false, prev: [] });
  const recordOf = ({ project, projectName, stack, action, device: d, steps, oldIas = null, data = null }) => ({
    id: newId(), project, projectName: cut(projectName), batch: stack, action,
    device: { id: String(d.id), label: cut(d.label), address: cut(d.address), name: cut(d.name) },
    dev: d, oldIas, data,
    steps, i: 0, mode: steps[0].mode ?? 'button', state: 'queued', reason: null, ask: null, error: null,
    startedAt: null, finishedAt: null, view: null, job: null, abort: null, planning: null, ended: null, cancelled: false,
    serialNow: false, again: false, secureN: 0, askError: null, dropped: false,
  });
  function enqueue(project, created) {
    waiting.push(...created);
    const next = active ? null : activateNext();
    changed(project);
    if (next) run(next);
    return created.map(entryOf);
  }

  function startTask({ project, projectName = '', action, device, data = null, batch = null } = {}) {
    const known = knownBatch(batch);
    if (known.length) return known.map(entryOf);
    if (closed || !isQueueTask(action) || typeof tasks[action] !== 'function' || !device?.id) return [];
    const prj = String(project ?? '');
    return enqueue(prj, [recordOf({ project: prj, projectName, stack: stackOf(batch), action, device, steps: QUEUE_TASKS[action].map((s) => ({ ...s })), data })]);
  }

  function start({ project, projectName = '', action, devices, oldIas = null, batch = null } = {}) {
    const known = knownBatch(batch);
    if (known.length) return known.map(entryOf);
    if (closed || !isProgramAction(action) || !Array.isArray(devices) || !devices.length) return [];
    const prj = String(project ?? '');
    const order = [...devices.filter(isCouplerDevice), ...devices.filter((d) => !isCouplerDevice(d))];
    const stack = stackOf(batch);
    const created = order.map((d) => {
      const act = action === 'prog-partial' && d.adr === false ? 'prog-ia-full' : action;
      const steps = PROGRAM_JOBS[act].map((s) => ({ ...s }));
      return recordOf({ project: prj, projectName, stack, action: act, device: d, steps, oldIas: oldIas && typeof oldIas === 'object' ? oldIas : null });
    });
    return enqueue(prj, created);
  }

  function cancel(id) {
    if (active?.id === id) {
      const rec = active;
      rec.cancelled = true;
      if (rec.ask?.kind === 'secureAccess') end(rec, 'error', rec.askError);
      else if (rec.job) program.cancel(rec.job.id);
      else if (rec.abort) rec.abort.abort();
      else end(rec, 'cancelled');
      return true;
    }
    const i = waiting.findIndex((w) => w.id === id);
    if (i < 0) return false;
    const [rec] = waiting.splice(i, 1);
    changed(rec.project, ...sweep());
    return true;
  }

  function cancelProject(project) {
    let n = 0;
    for (let i = waiting.length - 1; i >= 0; i--) if (waiting[i].project === project) { waiting.splice(i, 1); n++; }
    const hit = active?.project === project;
    if (hit) { n++; cancel(active.id); }
    if (n) changed(project, ...sweep());
    return n;
  }

  function dismiss(id) {
    const i = failed.findIndex((f) => f.id === id);
    if (i < 0) return false;
    const [rec] = failed.splice(i, 1);
    toHistory(rec);
    changed(rec.project);
    return true;
  }

  function clearHistory({ project, state = null, entry = null } = {}) {
    const hit = (r) => (project === undefined || project === null || r.project === project) && (state === null || r.state === state) && (entry === null || r.id === entry);
    const removed = history.filter(hit);
    if (!removed.length) return 0;
    for (let i = history.length - 1; i >= 0; i--) if (hit(history[i])) history.splice(i, 1);
    historyRev++;
    changed(...removed.map((r) => r.project));
    return removed.length;
  }

  function useSerial(id, { all = false } = {}) {
    const rec = active;
    const step = rec?.steps[rec.i];
    if (rec?.id !== id || !rec.job || rec.cancelled || step?.kind !== 'ia' || step.mode || rec.mode === 'serial' || rec.dev?.offer?.usable !== true) return false;
    rec.serialNow = true;
    if (all) rec.batch.serialAll = true;
    rec.again = true;
    program.cancel(rec.job.id);
    return true;
  }

  function answer(id, yes) {
    const rec = active;
    if (rec?.id !== id) return false;
    if (rec.ask?.kind === 'secureAccess') {
      if (yes !== true) { end(rec, 'error', rec.askError); return true; }
      const old = rec.batch;
      const stack = { id: newId(), serialAll: old.serialAll, prev: [...old.prev, old.id] };
      rec.batch = stack;
      for (const w of waiting) if (w.batch === old) w.batch = stack;
      rec.ask = null;
      rec.askError = null;
      rec.state = 'preparing';
      changed(rec.project);
      run(rec);
      return true;
    }
    if (!rec.job || askOf(rec, program.view(rec.job))?.kind !== 'fullDownload') return false;
    return program.answer(rec.job.id, yes === true) === true;
  }

  function takeover(project) {
    const hit = waiting.filter((w) => w.project === project);
    if (!hit.length) return 0;
    for (const rec of hit) {
      waiting.splice(waiting.indexOf(rec), 1);
      rec.state = 'cancelled';
      rec.reason = 'takeover';
      rec.data = null;
      rec.finishedAt = now();
      toHistory(rec);
    }
    changed(project, ...sweep());
    return hit.length;
  }

  function dropProject(project) {
    let n = 0;
    for (let i = waiting.length - 1; i >= 0; i--) if (waiting[i].project === project) { waiting.splice(i, 1); n++; }
    for (let i = failed.length - 1; i >= 0; i--) if (failed[i].project === project) { failed.splice(i, 1); n++; }
    const before = history.length;
    for (let i = history.length - 1; i >= 0; i--) if (history[i].project === project) history.splice(i, 1);
    if (history.length !== before) { historyRev++; n++; }
    if (active?.project === project) {
      active.dropped = true;
      if (active.ask?.kind === 'secureAccess') { end(active, 'error', active.askError); return; }
      if (active.job) {
        const view = program.view(active.job);
        const x = itemOf(active, view);
        if (askOf(active, view)?.kind === 'progButton' || (x?.state === 'running' && x.phase === 'pressButton')) cancel(active.id);
      } else active.planning?.abort();
    }
    if (n) changed(project);
  }

  const busy = (project = null) => (project === null ? !!active || waiting.length > 0 : active?.project === project || waiting.some((w) => w.project === project));
  const deviceBusy = (project, ids) => !!active && active.project === project && Array.isArray(ids) && ids.includes(active.device.id);

  const taskActive = () => !!active && isQueueTask(active.action);

  const deviceOpen = (project, id) => [active, ...waiting].some((r) => r?.project === project && r.device.id === id);

  function cancelAll() {
    closed = true;
    const projects = waiting.map((w) => w.project);
    waiting.length = 0;
    const rec = active;
    if (rec) {
      rec.cancelled = true;
      if (rec.ask?.kind === 'secureAccess') end(rec, 'error', rec.askError);
      else if (rec.abort) rec.abort.abort();
      else if (!rec.job) end(rec, 'cancelled');
    }
    changed(...projects);
    const task = rec?.abort ? rec.ended : null;
    return Promise.all([Promise.resolve(program.cancelAll?.()).catch(() => {}), task]).then(() => {});
  }

  return {
    start, startTask, hasBatch: (batch) => knownBatch(batch).length > 0,
    useSerial, answer,
    takeover, dropProject, busy, taskActive, deviceBusy, deviceOpen, cancelAll,
    state: () => ({ entries: [...failed, ...(active ? [active] : []), ...waiting].map(entryOf), historyRev }),
    history: () => ({ historyRev, history: history.map(entryOf) }),
    projectOf: (id) => find(id)?.project ?? null,
    cancel, cancelProject, dismiss, clearHistory,
  };
}
