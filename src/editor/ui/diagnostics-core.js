import { createRing } from '../core/ring-buffer.js';
import { DEFAULT_MAX_TELEGRAMS } from '../../shared/core/diagnostics-settings.js';

export const POLL_MS = 1000;
const HIDDEN_EVERY = 3;
export const FIXED_IDS = { group: 'group', busmon: 'busmon' };
const isFixed = (id) => id === FIXED_IDS.group || id === FIXED_IDS.busmon;
const BLOCKING = new Set(['tooMany', 'invalidId', 'invalidMode', 'modeMismatch']);

export const statusOf = (r) => ({ running: !!r.running, connected: !!r.connected, waiting: !!r.waiting, connection: r.connection ?? null, target: r.target ?? null, error: r.error ?? null, received: r.received ?? null, dropped: r.dropped ?? 0,
  bindSeq: r.bindSeq ?? null, startedAt: r.startedAt ?? null, stoppedAt: r.stoppedAt ?? null, host: r.host ?? '', link: r.link ?? null,
  ...(r.running && r.projectBound && { projectBound: true, project: r.project ?? null }) });

export const secureHidden = (tg) => !!tg.secure && !(tg.secure.status === 'ok' && tg.secure.kind === 'data');
export const receivable = (x) => x.group && !x.broadcast && (x.service === 'write' || x.service === 'response') && !secureHidden(x);

export function createMonitorCore({ api, shown = null, capacity = DEFAULT_MAX_TELEGRAMS } = {}) {
  const map = new Map();
  const views = new Map();
  const fns = new Set();
  let alive = true;
  let seq = 0;
  const seqSeen = new Map();
  const boundSeen = new Map();
  const boundOf = (id) => {
    let best = null;
    for (const m of map.values()) if (m.id === id && m.status && (!best || m.statusAt > best.statusAt)) best = m;
    return best?.status?.projectBound ? { project: best.status.project ?? '' } : null;
  };
  function resecureRings(id) {
    for (const m of ringsOf(id)) {
      if (!(m.telegrams.count((x) => x.secure) > 0)) continue;
      m.telegrams.clear(); m.recv.clear(); m.lastId = 0; m.gen++;
      emit(id, { changed: true, status: m.status, reset: true }, m.project);
      if (!m.removed) { m.again = true; kick(id, m.project); }
    }
  }
  function noteBound(id) {
    const b = boundOf(id);
    const key = b ? 'b:' + b.project : '';
    if ((boundSeen.get(id) ?? '') === key) return;
    boundSeen.set(id, key);
    resecureRings(id);
    emit(id, { bound: true });
  }
  function projectClosed(prj) {
    if (!prj) return;
    const ids = new Set();
    for (const m of map.values()) if (m.status?.projectBound && m.status.project === prj) { m.status = { ...m.status, project: null }; ids.add(m.id); }
    for (const id of ids) noteBound(id);
  }
  const setStatus = (m, status) => { m.status = status; m.statusAt = ++seq; };

  const anyShown = () => (views.size ? [...views.values()].some((v) => v.shown()) : !!shown?.());
  const isWatched = (m) => [...views.values()].some((v) => v.shown() && v.project() === m.project && v.ids.has(m.id));
  const emit = (id, info, project = '') => { for (const fn of [...fns]) fn(id, project ? { ...info, project } : info); };
  const ringsOf = (id) => [...map.values()].filter((m) => m.id === id);
  const keyOf = (id, project) => (project ? `${id}\u0001${project}` : id);
  const make = (id, mode, project = '') => ({ id, mode, project, telegrams: createRing(capacity), lastId: 0, status: null, statusAt: 0, recv: new Map(), gen: 0, inflight: null, again: false, timer: null, polling: false, ensured: null, removed: false, blocked: null, skip: 0 });
  function get(id, mode = id === FIXED_IDS.busmon ? 'busmon' : 'group', project = '') {
    let m = map.get(keyOf(id, project));
    if (!m) { m = make(id, mode, project); map.set(keyOf(id, project), m); }
    return m;
  }
  function routeOf(m) {
    const d = api();
    if (m.id === FIXED_IDS.group) return d.monitor;
    if (m.id === FIXED_IDS.busmon) return d.busmonitor;
    return d.monitors?.(m.id) ?? null;
  }
  function ensure(id, mode) {
    const m = get(id, mode);
    if (isFixed(id)) return Promise.resolve(true);
    if (m.blocked) return Promise.reject(Object.assign(new Error(m.blocked.code), { status: 409, data: m.blocked }));
    m.ensured ??= Promise.resolve().then(() => routeOf(m)?.create?.(m.mode)).then(() => true, (e) => {
      m.ensured = null;
      if (BLOCKING.has(e?.data?.code)) { m.blocked = { code: e.data.code, ...(e.data.max !== undefined && { max: e.data.max }) }; emit(id, { blocked: m.blocked }); }
      throw e;
    });
    return m.ensured;
  }
  async function call(m, fn) {
    const b = m.project ? get(m.id, m.mode) : m;
    if (b.ensured) await b.ensured;
    if (b.blocked) throw Object.assign(new Error(b.blocked.code), { status: 409, data: b.blocked });
    const r = routeOf(m);
    if (!r) throw new Error('monitor api missing');
    try { return await fn(r); } catch (e) {
      if (isFixed(m.id) || e?.status !== 404 || m.removed) throw e;
      b.ensured = null;
      await ensure(m.id, m.mode);
      return fn(routeOf(m));
    }
  }

  function schedule(m, ms = POLL_MS) {
    clearTimeout(m.timer);
    m.timer = null;
    if (!alive || m.removed || m.blocked || !anyShown() || !(isWatched(m) || (!m.project && m.status?.running))) { m.polling = false; return; }
    m.polling = true;
    m.timer = setTimeout(() => {
      m.timer = null;
      if (!isWatched(m) && (++m.skip % HIDDEN_EVERY)) { schedule(m); return; }
      poll(m.id, m.project);
    }, ms);
  }
  function poll(id, project = '') {
    const m = get(id, undefined, project);
    clearTimeout(m.timer);
    m.timer = null;
    if (m.inflight) { m.again = true; return m.inflight; }
    m.inflight = (async () => {
      try {
        do { m.again = false; await pollOnce(m); } while (m.again && anyShown() && !m.removed);
      } finally { m.inflight = null; }
    })();
    return m.inflight;
  }
  function kick(id, project = '') {
    const m = get(id, undefined, project);
    if (m.inflight || m.timer) return m.inflight ?? undefined;
    return poll(id, project);
  }
  const noteBase = (m, r) => { if (r && Number.isFinite(r.lastId) && Number.isFinite(r.received)) m.numBase = Math.max(0, r.lastId - r.received); };
  async function pollOnce(m) {
    if (!anyShown() || m.removed || m.blocked) { m.polling = false; return; }
    m.polling = true;
    const gen = m.gen;
    const at = m.statusAt;
    let more = false;
    try {
      const r = await call(m, (x) => (m.project ? x.status(m.lastId, m.project) : x.status(m.lastId)));
      if (m.removed) return;
      if (m.statusAt !== at) { m.again = true; return; }
      if (m.gen !== gen) { m.again = true; return; }
      if (Number.isFinite(r.bindSeq)) {
        const top = seqSeen.get(m.id) ?? 0;
        if (r.bindSeq < top) { m.again = true; return; }
        seqSeen.set(m.id, r.bindSeq);
        if (m.bindSeq !== undefined && m.bindSeq !== r.bindSeq && m.telegrams.count((x) => x.secure) > 0) {
          m.bindSeq = r.bindSeq;
          m.telegrams.clear(); m.recv.clear(); m.lastId = 0; m.gen++; m.again = true;
          emit(m.id, { changed: true, status: m.status, reset: true }, m.project);
          return;
        }
        m.bindSeq = r.bindSeq;
      }
      const reset = r.lastId < m.lastId;
      noteBase(m, r);
      const fresh = (r.telegrams ?? []).filter((x) => reset || x.id > m.lastId);
      const last = r.telegrams?.length ? r.telegrams[r.telegrams.length - 1].id : null;
      const status = statusOf(r);
      const changed = !!(fresh.length || JSON.stringify(status) !== JSON.stringify(m.status) || reset);
      if (reset) { m.telegrams.clear(); m.recv.clear(); m.vis = null; m.gen++; }
      if (Number.isInteger(r.capacity) && r.capacity !== m.telegrams.capacity) m.telegrams.resize(r.capacity);
      setStatus(m, status);
      m.lastId = r.more && last !== null ? last : r.lastId;
      const group = m.mode === 'group';
      for (const x of fresh) { m.telegrams.push(x); if (group && receivable(x)) m.recv.set(x.dst, x); }
      if (group && !status.running) m.recv.clear();
      more = !!r.more;
      noteBound(m.id);
      emit(m.id, { changed, status, reset }, m.project);
    } catch (e) {
      if (m.removed) return;
      if (!m.blocked) emit(m.id, { error: e }, m.project);
    }
    if (more) schedule(m, 0); else schedule(m);
  }

  async function act(id, fn) {
    const m = get(id);
    const r = await call(m, fn);
    for (const x of ringsOf(id)) {
      if (r && typeof r === 'object' && 'running' in r) setStatus(x, statusOf(r));
      schedule(x);
      emit(id, { changed: true, status: x.status }, x.project);
    }
    noteBound(id);
    return r;
  }
  async function clear(id) {
    const m = get(id);
    const r = await call(m, (x) => x.clear());
    for (const x of ringsOf(id)) {
      x.telegrams.clear();
      x.recv.clear();
      x.vis = null;
      noteBase(x, r);
      x.gen++;
      if (r && typeof r === 'object' && 'running' in r) setStatus(x, statusOf(r));
      emit(id, { changed: true, status: x.status, reset: true }, x.project);
    }
    noteBound(id);
    return r;
  }
  async function remove(id) {
    const m = map.get(id);
    const d = api();
    if (d.monitors) {
      try { await d.monitors(id).remove(); } catch (e) { if (e?.status !== 404) throw e; }
    } else if (m?.status?.running) await routeOf(m)?.stop?.();
    forget(id);
  }
  function forget(id) {
    boundSeen.delete(id);
    seqSeen.delete(id);
    const all = ringsOf(id);
    if (!all.length) return;
    for (const m of all) { m.removed = true; clearTimeout(m.timer); map.delete(keyOf(id, m.project)); }
    emit(id, { removed: true });
  }
  function retry(id) {
    const m = map.get(id);
    if (!m?.blocked) return ensure(id, m?.mode);
    m.blocked = null;
    return ensure(id, m.mode);
  }
  function resecure() {
    const out = [];
    for (const m of map.values()) {
      if (m.project) continue;
      if (!(m.telegrams.count((x) => x.secure) > 0)) continue;
      m.telegrams.clear();
      m.lastId = 0;
      m.gen++;
      out.push(m.id);
    }
    return out;
  }
  return {
    get, peek: (id, project = '') => map.get(keyOf(id, project)) ?? null, has: (id) => map.has(id), ensure, poll, kick, ids: () => [...new Set([...map.values()].map((m) => m.id))],
    attach(viewId, { shown: isShown, project = '' }) { views.set(viewId, { shown: isShown, project: typeof project === 'function' ? () => project() || '' : () => project || '', ids: new Set() }); return () => views.delete(viewId); },
    watch(viewId, ids) { const v = views.get(viewId); if (v) v.ids = new Set(ids); },
    subscribe(fn) { fns.add(fn); return () => fns.delete(fn); },
    start: (id, project) => act(id, (x) => x.start(project)),
    setProject: (id, project) => act(id, (x) => x.setProject(project)),
    bound: boundOf, projectClosed, stop: (id) => act(id, (x) => x.stop()), clear,
    send: (id, body) => call(get(id), (x) => x.send(body)),
    serverState: (id) => call(get(id), (x) => x.status(Number.MAX_SAFE_INTEGER)),
    setConnection: (id, key, project = '') => call(get(id), (x) => (project ? x.setConnection(key, project) : x.setConnection(key))).then((r) => { for (const m of ringsOf(id)) emit(id, { connection: true }, m.project); return r; }),
    remove, forget, retry, resecure,
    running: (id) => ringsOf(id).some((m) => m.status?.running),
    blocked: (id) => map.get(id)?.blocked ?? null,
    anyRunning: (mode, except = null) => [...map.values()].some((m) => m.mode === mode && m.id !== except && m.status?.running),
    destroy() { alive = false; for (const m of map.values()) clearTimeout(m.timer); fns.clear(); views.clear(); },
  };
}
