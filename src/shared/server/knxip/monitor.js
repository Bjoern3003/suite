import { DiscoveryBusy, DiscoveryAborted, withConnections, overlayResult } from './discovery.js';
import { pickConnection, rankConnections, pickCloud, pickOwn, foundSerial, isTunnel, hasRouting, routingInterfaces, connectionAvailable, isRouterTunnel, CONNECTION_AUTO } from '../../core/knxip.js';
import { CLOUD_UNKNOWN } from '../../core/cloud-connect.js';
import { usbIdOf } from '../../core/usb-connect.js';
import { validId } from './connections.js';

export const BACKGROUND_PAUSE_MS = 5000;
export const CHOICE_DEAD_MS = 60_000;
export const USB_IDLE_MS = 30_000;

const sortedKeys = (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v);

export function createMonitor({ discovery, connections, pauseMs = BACKGROUND_PAUSE_MS, deadMs = CHOICE_DEAD_MS, usbIdleMs = USB_IDLE_MS, now = Date.now, ignoreSavedChoice = false }) {
  let projectChoices = () => ({});
  let fixedKey = () => null;
  let cloudOf = () => [];
  let serialsOf = () => null;
  let jobsOf = () => [];
  let monitorCloud = () => null;
  const seenAt = new Map();
  const keyOfTunnel = (d) => (d?.control ? `tunnel:${d.control.ip}:${d.control.port}` : null);
  const noteSeen = (r) => { for (const d of r?.devices ?? []) { const k = keyOfTunnel(d); if (k && !d.unreachable) seenAt.set(k, { serial: foundSerial(d), at: now(), device: d }); } };
  let usb;
  let usbTimer = null;
  let usbSig = '';
  let multicastOf = () => null;
  let avoidKeys = () => [];
  const opts = { timeoutMs: undefined, addresses: null, interfaces: null };
  let latest = null;
  let view = null;
  let revision = 0;
  let sig = '';
  let error = null;
  let running = false;
  let manual = false;
  let current = null;
  let queue = Promise.resolve();
  let timer = null;
  let stopped = true;
  let boundKeys = () => [];
  let monitorList = () => [];
  const instances = () => {
    const out = new Map([['group', { mode: 'group' }], ['busmon', { mode: 'busmon' }]]);
    let more = [];
    try { more = monitorList() ?? []; } catch { more = []; }
    for (const x of more) if (x && validId(x.id) && (x.mode === 'group' || x.mode === 'busmon') && (!out.has(x.id) || x.project !== undefined)) out.set(x.id, { mode: out.get(x.id)?.mode ?? x.mode, project: x.project, tool: x.tool === true });
    return [...out].map(([id, x]) => ({ id, ...x }));
  };
  const modeOf = (id) => instances().find((x) => x.id === id)?.mode ?? (id === 'busmon' ? 'busmon' : 'group');
  const seen = new Set();
  const lastAuto = new Map();
  const lostSince = new Map();

  function show(v) {
    view = v;
    const next = v ? JSON.stringify([v.devices, v.interfaces], sortedKeys) : '';
    if (next !== sig) { sig = next; revision++; }
  }
  const keyOf = (o) => JSON.stringify([o.timeoutMs ?? null, o.addresses ?? null, o.interfaces ?? null]);

  async function execute(o, background) {
    running = true;
    const ac = new AbortController();
    let partial = null;
    const self = { background, key: keyOf(o), ac };
    current = self;
    try {
      const r = await discovery.search({ ...o, connections: connections?.list() ?? [], signal: ac.signal, onResult: (p) => { partial = p; noteSeen(p); show(overlayResult(latest, p)); } });
      latest = r; error = null;
      noteSeen(r);
      show(r);
      return r;
    } catch (e) {
      if (partial) { latest = overlayResult(latest, partial); show(latest); }
      if (!(e instanceof DiscoveryAborted)) error = String(e?.message ?? e);
      throw e;
    } finally {
      running = false;
      if (current === self) current = null;
    }
  }

  function run(o = {}, { manual: isManual = false } = {}) {
    if (isManual) {
      if (manual) return Promise.reject(new DiscoveryBusy('busy'));
      manual = true;
    } else if (manual) {
      return Promise.resolve(latest);
    }
    const eff = { ...opts, ...o };
    const bg = isManual && current?.background ? current : null;
    if (bg && bg.key === keyOf(eff)) {
      return bg.promise.then((r) => {
        opts.timeoutMs = o.timeoutMs; opts.addresses = o.addresses ?? null; opts.interfaces = o.interfaces ?? null;
        return r;
      }).finally(() => { manual = false; });
    }
    bg?.ac.abort();
    const p = queue.then(() => {
      const pr = execute(eff, !isManual);
      if (current) current.promise = pr;
      return pr;
    }).then((r) => {
      if (isManual) { opts.timeoutMs = o.timeoutMs; opts.addresses = o.addresses ?? null; opts.interfaces = o.interfaces ?? null; }
      return r;
    }).finally(() => { if (isManual) manual = false; });
    queue = p.catch(() => {});
    return p;
  }

  function schedule(delay) {
    if (stopped) return;
    timer = setTimeout(async () => {
      try { await run(); } catch { }
      schedule(pauseMs);
    }, delay);
    timer.unref?.();
  }

  const usbSignature = () => { const { running: _r, ...status } = usb.status(); return JSON.stringify([usb.list(), status]); };
  const usbChanged = () => { const next = usbSignature(); if (next !== usbSig) { usbSig = next; revision++; } };
  const needUsb = () => {
    if (!usb || stopped) return;
    Promise.resolve(usb.start()).catch(() => {});
    clearTimeout(usbTimer);
    usbTimer = setTimeout(() => usb.stop(), usbIdleMs);
    usbTimer.unref?.();
  };
  const setUsb = (list) => {
    usb = list ?? null;
    if (!usb) return;
    usbSig = usbSignature();
    for (const event of ['change', 'status']) usb.on(event, usbChanged);
  };

  const start = () => { if (!stopped) return; stopped = false; schedule(0); needUsb(); };
  const stop = () => { stopped = true; clearTimeout(timer); timer = null; clearTimeout(usbTimer); usb?.stop(); };
  function automaticOpts(mode, result, id = mode) {
    let av = [];
    try { av = result ? [...new Set(avoidKeys(result, id, mode) ?? [])] : []; } catch { av = []; }
    let fx = null;
    try { fx = result ? fixedKey(result) ?? null : null; } catch { fx = null; }
    const exclude = mode === 'busmon' ? (result?.devices ?? []).filter((d) => d.control).map((d) => `tunnel:${d.control.ip}:${d.control.port}`).filter((k) => isRouterTunnel(result, k)) : [];
    return { avoid: av, fixed: fx, exclude };
  }
  const automaticFor = (mode, result, id = mode) => pickConnection(result, automaticOpts(mode, result, id));
  const automaticKey = (id) => {
    const snap = connections?.snapshot?.() ?? (connections ? { connections: connections.list() } : null);
    return automaticFor(modeOf(id), view && snap ? withConnections(view, snap.connections) : view, id);
  };
  const effectiveKey = (id, key) => {
    if (!key) return automaticKey(id);
    if (usbIdOf(key)) return key;
    const snap = connections?.snapshot?.() ?? (connections ? { connections: connections.list() } : null);
    const result = view && snap ? withConnections(view, snap.connections) : view;
    let bound;
    try { bound = new Set(boundKeys() ?? []); } catch { bound = new Set(); }
    return connectionAvailable(result, key) || seen.has(key) || bound.has(key) ? key : automaticFor(modeOf(id), result, id);
  };
  const state = (askProject = null) => {
    const snap = connections?.snapshot?.() ?? (connections ? { connections: connections.list(), active: connections.getActive() ?? null,
      monitors: Object.fromEntries(instances().map((x) => [x.id, connections.getMonitorChoice?.(x.id) ?? null])) } : null);
    const chosen = !ignoreSavedChoice && snap?.active && snap.active !== CONNECTION_AUTO ? snap.active : null;
    const result = view && snap ? withConnections(view, snap.connections) : view;
    let bound;
    try { bound = new Set(boundKeys() ?? []); } catch { bound = new Set(); }
    const t = now();
    const usbState = usb ? { devices: usb.list(), status: usb.status() } : null;
    const available = (key) => connectionAvailable(usbState ? { ...result, usb: usbState.devices } : result, key);
    const list = instances();
    const usable = (key) => (usb === undefined && usbIdOf(key) ? null : key ?? null);
    const own = Object.fromEntries(list.map((x) => [x.id, snap?.monitors && Object.hasOwn(snap.monitors, x.id) ? usable(snap.monitors[x.id]) : null]));
    const lastKeys = new Set(lastAuto.values());
    let pc = {};
    try { pc = projectChoices() ?? {}; } catch { pc = {}; }
    const projOwn = Object.fromEntries(Object.entries(pc).filter(([, v]) => typeof v === 'string' && v));
    const ownKeys = new Set([...Object.values(own), ...Object.values(projOwn)]);
    for (const k of lostSince.keys()) if (k !== chosen && !ownKeys.has(k) && !lastKeys.has(k)) lostSince.delete(k);
    for (const scope of lastAuto.keys()) if (scope !== 'global' && !scope.startsWith('prj:') && !Object.hasOwn(own, scope)) lastAuto.delete(scope);
    const hold = (key) => {
      if (available(key)) { seen.add(key); lostSince.delete(key); return 'ok'; }
      if (bound.has(key) || !lostSince.has(key)) lostSince.set(key, t);
      return t - lostSince.get(key) < deadMs ? 'held' : 'gone';
    };
    let avoid = [];
    try { avoid = result ? [...new Set(avoidKeys(result) ?? [])] : []; } catch { avoid = []; }
    let fixed = null;
    try { fixed = !chosen && result ? fixedKey(result) ?? null : null; } catch { fixed = null; }
    const g = chosen ? hold(chosen) : 'gone';
    const stable = (scope, fresh, fx) => {
      const last = lastAuto.get(scope);
      if (last && last !== fresh && !connectionAvailable(result, last) && !(fx && fresh === fx) && hold(last) === 'held') return { key: last, held: true };
      if (fresh) lastAuto.set(scope, fresh);
      return { key: fresh, held: false };
    };
    const freshGlobal = g === 'gone' ? pickConnection(result, { avoid, fixed }) : null;
    const sg = !chosen && g === 'gone' ? stable('global', freshGlobal, fixed) : { key: freshGlobal, held: false };
    const global = g === 'ok' ? { active: chosen, auto: false } : g === 'held' ? { active: chosen, auto: false, unreachable: true } : { active: sg.key, auto: true, ...(!chosen && { automatic: true }), ...(sg.held && { unreachable: true }) };
    const autoOf = (id, mode) => {
      const fx = (() => { try { return result ? fixedKey(result) ?? null : null; } catch { return null; } })();
      return stable(id, automaticFor(mode, result, id), fx);
    };
    const ofLocal = (id, mode) => {
      const k = own[id];
      if (!k) {
        const a = autoOf(id, mode);
        const rank = () => { const o = automaticOpts(mode, result, id); return !a.key || (o.fixed && a.key === o.fixed) ? null : [...new Set([a.key, ...rankConnections(result, o)])]; };
        return Object.defineProperty({ chosen: null, active: a.key, auto: false, ...(a.held && { unreachable: true }) }, 'rank', { value: rank });
      }
      if (usbIdOf(k)) return fixedChoice(k);
      const h = k === chosen ? g : (seen.has(k) || bound.has(k) || connectionAvailable(result, k)) ? hold(k) : 'gone';
      return h === 'ok' ? { chosen: k, active: k, auto: false } : h === 'held' ? { chosen: k, active: k, auto: false, unreachable: true }
        : { chosen: k, active: autoOf(id, mode).key, auto: true };
    };
    const cloudPicker = (prj, list, fx, { avoid: skip = avoid, exclude = [], shared = false } = {}) => {
      let serials = null;
      try { serials = serialsOf(prj); } catch { serials = null; }
      let jobs = [];
      try { jobs = jobsOf(prj) ?? []; } catch { jobs = []; }
      const cards = (d) => routingInterfaces({ devices: [d], interfaces: (result?.interfaces ?? []).map(({ routers: _r, ...i }) => i) }).map((i) => `routing:${i.name}`);
      const own = [...seenAt].filter(([, e]) => serials?.has(e.serial) && (isTunnel(e.device) || hasRouting(e.device)));
      if (jobs.length) for (const [key, e] of seenAt) if (jobs.includes(key) || (own.some(([k]) => k === key) && cards(e.device).some((k) => jobs.includes(k)))) e.at = t;
      const fresh = (e) => !!e && t - e.at < deadMs;
      const here = (key) => (result?.devices ?? []).some((d) => !d.unreachable && keyOfTunnel(d) === key);
      const present = own.filter(([k, e]) => fresh(e) && here(k)).map(([, e]) => e.device);
      const lost = own.filter(([k, e]) => fresh(e) && !here(k)).map(([, e]) => e.device);
      const fixedUse = !!fx && !exclude.includes(fx) && fresh(seenAt.get(fx));
      const fixedOk = fixedUse && !skip.includes(fx);
      const fixedHere = fixedOk && connectionAvailable(result, fx);
      const taken = routingInterfaces(result).map((i) => `routing:${i.name}`);
      return (target = null) => (fixedHere ? fx : null) ?? pickOwn(present, result?.interfaces, { target, avoid: skip, exclude }) ?? ((shared ? fixedUse : fixedOk) ? fx : null) ?? pickOwn(lost, result?.interfaces, { target, avoid: skip, exclude: [...taken, ...exclude] }) ?? pickCloud(list, target);
    };
    const infos = new Map();
    const cloudInfo = (prj) => {
      if (infos.has(prj)) return infos.get(prj);
      let cl = null;
      try { cl = cloudOf(prj); } catch { cl = null; }
      const info = { list: Array.isArray(cl) ? cl : null, fx: () => { try { return result ? fixedKey(result, prj) ?? null : null; } catch { return null; } } };
      infos.set(prj, info);
      return info;
    };
    const fixedChoice = (k, cl = null) => ({ chosen: k, active: k, auto: false, ...(hold(k) !== 'ok' && { unreachable: true }), ...(cl?.length && { cloud: cl }) });
    const of = ({ id, mode, project, tool }) => {
      const prj = project === undefined ? askProject : project;
      if (typeof prj !== 'string' || !prj) return ofLocal(id, mode);
      const { list: cl, fx } = cloudInfo(prj);
      const c = monitorCloud(id);
      if (c?.project === prj) return { chosen: c.key, active: c.key, auto: false, ...(!cl?.some((x) => x.key === c.key) && { unreachable: true }), ...(cl?.length && { cloud: cl }) };
      if (!cl) return tool ? Object.defineProperty({ ...ofLocal(id, mode) }, 'pick', { value: () => CLOUD_UNKNOWN }) : ofLocal(id, mode);
      if (!cl.length) return ofLocal(id, mode);
      const k = own[id];
      if (k) return fixedChoice(k, cl);
      let skip = [];
      try { skip = result ? [...new Set(avoidKeys(result, id, mode) ?? [])] : []; } catch { skip = []; }
      const exclude = mode === 'busmon' ? (result?.devices ?? []).map(keyOfTunnel).filter((x) => x && isRouterTunnel(result, x)) : [];
      const pick = cloudPicker(prj, cl, fx(), { avoid: skip, exclude, shared: true });
      const active = pick();
      return Object.defineProperty({ chosen: null, active, auto: false, ...(!active.startsWith('cloud:') && !connectionAvailable(result, active) && { unreachable: true }), cloud: cl }, 'pick', { value: pick });
    };
    const ofProject = (prj) => {
      const k = projOwn[prj] ?? null;
      const { list, fx: fixedOf } = cloudInfo(prj);
      const unknown = !list;
      const cloud = !unknown && list.length ? { cloud: list } : {};
      if (k?.startsWith('cloud:')) return { chosen: k, active: k, auto: false, ...(!list?.some((c) => c.key === k) && { unreachable: true }), ...cloud };
      if (k && (list?.length || usbIdOf(k))) return fixedChoice(k, list);
      const h = k ? hold(k) : 'gone';
      if (h === 'ok') return { chosen: k, active: k, auto: false, ...cloud };
      if (h === 'held') return { chosen: k, active: k, auto: false, unreachable: true, ...cloud };
      const fx = fixedOf();
      if (unknown || list.length) {
        const pick = unknown ? () => CLOUD_UNKNOWN : cloudPicker(prj, list, fx);
        const active = unknown ? null : pick();
        const entry = { chosen: k, active, auto: true, ...(!k && { automatic: true }), ...(active && !active.startsWith('cloud:') && !connectionAvailable(result, active) && { unreachable: true }), ...cloud };
        return Object.defineProperty(entry, 'pick', { value: pick });
      }
      const a = stable(`prj:${prj}`, pickConnection(result, { avoid, fixed: fx }), fx);
      return { chosen: k, active: a.key, auto: true, ...(!k && { automatic: true }), ...(a.held && { unreachable: true }) };
    };
    const prjList = [...new Set([...Object.keys(projOwn), ...(typeof askProject === 'string' && askProject ? [askProject] : [])])];
    let multicast = null;
    try { multicast = multicastOf() || null; } catch { multicast = null; }
    return { result, ...(usbState && { usb: usbState }), revision, running, error, ...global, ...(avoid.length && { avoid }), ...(multicast && { multicast }), chosen, monitors: Object.fromEntries(list.map((x) => [x.id, of(x)])), ...(prjList.length && { projects: Object.fromEntries(prjList.map((p) => [p, cloudInfo(p).list ? ofProject(p) : Object.defineProperty(ofProject(p), 'cloudUnknown', { value: true })])) }) };
  };
  const setAvoid = (fn) => { avoidKeys = typeof fn === 'function' ? fn : () => []; };
  const setFixed = (fn) => { fixedKey = typeof fn === 'function' ? fn : () => null; };
  const setCloud = (fn, serials = null, jobs = null) => { cloudOf = typeof fn === 'function' ? fn : () => []; serialsOf = typeof serials === 'function' ? serials : () => null; jobsOf = typeof jobs === 'function' ? jobs : () => []; };
  const setMonitorCloud = (fn) => { monitorCloud = typeof fn === 'function' ? fn : () => null; };
  const setMulticast = (fn) => { multicastOf = typeof fn === 'function' ? fn : () => null; };
  const setBound = (fn) => { boundKeys = typeof fn === 'function' ? fn : () => []; };
  const forgetProject = (prj) => { lastAuto.delete(`prj:${prj}`); };
  const setProjectChoices = (fn) => { projectChoices = typeof fn === 'function' ? fn : () => ({}); };
  const setMonitors = (fn) => { monitorList = typeof fn === 'function' ? fn : () => []; };

  return { start, stop, run, state, automaticKey, effectiveKey, setBound, setAvoid, setFixed, setCloud, setMonitorCloud, setUsb, needUsb, setMulticast, setMonitors, setProjectChoices, forgetProject };
}
