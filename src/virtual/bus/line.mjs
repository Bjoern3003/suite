import { parseLData } from '../bridge/editor-core.mjs';
import { confirm } from './confirm.mjs';
import { createClock } from '../device/device.mjs';
import { createRecorder } from '../device/log.mjs';
import { rfOf, rfStamp, rfAccepts, doaBytes, rfServerRequest, rfServerSees, rfFromClient, sameAddr, DOA_VOID } from './rf-frame.mjs';
import { isSystemBroadcastCemi, hopsOf } from '../device/routing.mjs';
import { createLfnTable, createHistoryList, retransmitDecision, senderKey } from '../device/rf-link.mjs';

export const IA = (b, l, d) => (b << 12) | (l << 8) | d;
export const OWN = IA(1, 0, 201);

export function createDummyLine({ devices = [], ia = OWN, confirms = true, ackAll = false, clock = createClock(), recordMax = Infinity, medium = 'TP', doa = null } = {}) {
  const list = [];
  const rf = medium === 'RF';
  const lineDoa = doaBytes(doa);
  const lfnByKey = new Map();
  const nextLfn = (key) => { const n = lfnByKey.get(key) ?? 0; lfnByKey.set(key, (n + 1) & 7); return n; };
  const stamp = (cemi, who) => {
    if (!rf || rfOf(cemi)) return cemi;
    const out = rfStamp(cemi, { sender: who?.rf ?? null, lfn: 0, fallbackDoa: lineDoa });
    const info = rfOf(out);
    const f = parseLData(out);
    if (info && f) out[2 + 2 + 7] = nextLfn(senderKey(info, f.src));
    return out;
  };
  const reaches = (d, cemi, f, hears) => !rf || (d.gateway ? hears?.(d.root ?? d) ?? true : rfAccepts(rfOf(cemi), f, (d.root ?? d).rf) && (hears?.(d.root ?? d) ?? true));
  const tpCtrl = (cemi) => {
    if (rf) return cemi;
    const o = 2 + cemi[1];
    if (!(cemi[o] & 0x03)) return cemi;
    const b = Uint8Array.from(cemi);
    b[o] &= 0xfc;
    return b;
  };
  const tools = new Map();
  const sent = [];
  const externals = [];
  const toExternals = (cemi, except = null) => { for (const e of [...externals]) { if (e === except) continue; try { e.deliver(cemi); } catch { } } };
  const externalUp = () => externals.some((e) => e.online && e.attached);
  const cellOf = (st) => { const c = val(st?.rf?.cell); return c === null || c === undefined ? null : Array.isArray(c) ? c : [c]; };
  const inRange = (a, b) => { const ca = cellOf(a); const cb = cellOf(b); return !ca || !cb || ca.some((x) => cb.includes(x)); };
  const ram = (map, st, make) => { const r = st?.restarts ?? 0; let e = map.get(st); if (!e || e.r !== r) { e = { r, v: make() }; map.set(st, e); } return e.v; };
  const lfnTables = new WeakMap();
  const histories = new WeakMap();
  const listening = (st, kind) => kind === 'tool' || (st.powered !== false && !st.faults?.silent && (kind === 'gateway' || !st.offline));
  const dllAccepts = (st, kind, cemi, info, f) => (kind === 'tool' ? rfSees(st, cemi) : kind === 'gateway' ? (info.aet === 0 ? f.group : sameAddr(info.addr, st.rf?.doa() ?? DOA_VOID)) : rfAccepts(info, f, st.rf));
  const hearing = (cemi, f, tx, origin) => {
    if (!rf) return () => true;
    const info = rfOf(cemi);
    const judge = (st, kind) => {
      if (st === tx || st === origin || !inRange(tx, st)) return false;
      if (!info) return true;
      if (!dllAccepts(st, kind, cemi, info, f)) return false;
      if (!listening(st, kind)) return true;
      return ram(lfnTables, st, () => createLfnTable({ now: clock.now })).accept(senderKey(info, f.src), info.lfn);
    };
    const memo = new Map();
    for (const d of list) { const st = d.root ?? d; if (!memo.has(st)) memo.set(st, judge(st, d.gateway ? 'gateway' : 'device')); }
    for (const t of tools.values()) if (!memo.has(t)) memo.set(t, judge(t, 'tool'));
    return (st) => memo.get(st) ?? false;
  };
  const repeating = (st) => !!st?.rf?.retransmitter?.() && st.powered !== false && !st.faults?.silent && (!!st.couplerCore || !st.offline) && !st.rf.unidir;
  function retransmit(cemi, f, { tx, origin, cls }) {
    if (!rf || !f) return;
    const info = rfOf(cemi);
    if (!info) return;
    for (const st of unique()) {
      if (st === tx || st === origin || !repeating(st) || !inRange(tx, st)) continue;
      if (info.aet === 1 && !sameAddr(info.addr, st.rf.doa())) continue;
      if (!ram(histories, st, () => createHistoryList({ now: clock.now })).check(senderKey(info, f.src), info.lfn)) continue;
      const d = retransmitDecision(hopsOf(cemi), st.rf.repeatLimit?.() ?? 0);
      if (!d.repeat) continue;
      const out = Uint8Array.from(cemi);
      const o = 2 + out[1];
      out[o + 1] = (out[o + 1] & 0x8f) | (d.rc << 4);
      setImmediate(() => air(out, { tx: st, origin, cls }));
    }
  }
  function air(cemi, { tx, origin, cls }) {
    const f = parseLData(cemi);
    if (!f) return;
    log.add('bus', cemi);
    const hears = hearing(cemi, f, tx, origin);
    const ind = Uint8Array.from(cemi);
    ind[0] = 0x29;
    notify(ind, { domain: null, hears, tx });
    if (cls !== 'tool') for (const t of tools.values()) if (t.ia !== f.src && (f.group || f.dst === t.ia) && rfSees(t, cemi) && hears(t)) t.deliver(ind);
    if (cls === 'device') { for (const d of [...list]) if (d.gateway && hears(d.root ?? d)) safeReceive(d, cemi, { emitted: true, domain: null }); toPeers(cemi, f, { origin, hears, domain: null }); }
    else for (const d of f.group ? [...list] : list.filter((x) => x.ia === f.dst || x.gateway)) if ((d.root ?? d) !== origin && reaches(d, cemi, f, hears)) safeReceive(d, cemi, { domain: null });
    retransmit(cemi, f, { tx, origin, cls });
  }
  const log = createRecorder({ now: clock.now, max: recordMax });
  const observers = new Set();
  const errors = [];
  const safeReceive = (d, cemi, meta) => {
    try { return d.receive(cemi, meta); } catch (e) {
      errors.push({ device: (d.root ?? d).label?.() ?? String(d.ia), error: e });
      if (errors.length > 50) errors.shift();
      log.error = e;
      return false;
    }
  };
  let buffer = null;

  const domainOf = (who) => { const d = who?.root ?? who; return typeof d?.routingDomain === 'function' ? d.routingDomain() : null; };
  const toolSees = (t, dom, system) => !t.domainFn || system || dom === undefined || t.domainFn() === dom;
  const val = (v) => (typeof v === 'function' ? v() : v);
  const rfSees = (t, cemi) => !rf || !t.rf || rfServerSees(cemi, val(t.rf.doa), { passAllDoa: val(t.rf.filter) === false });
  const toPeers = (cemi, f, { origin, hears, domain }) => {
    const system = typeof origin?.routingDomain === 'function' && isSystemBroadcastCemi(cemi);
    let req = null;
    for (const d of f.group ? [...list] : list.filter((x) => x.ia === f.dst)) {
      if (d.gateway || (d.root ?? d) === origin || !reaches(d, cemi, f, hears)) continue;
      if (!system && typeof d.routingDomain === 'function' && d.routingDomain() !== domain) continue;
      if (!req) { req = Uint8Array.from(cemi); req[0] = 0x11; }
      safeReceive(d, req, system ? { domain: undefined, system: true } : { domain });
    }
  };
  const dispatch = (cemi, who = null) => {
    const f = parseLData(cemi);
    if (!f) return;
    log.add('bus', cemi);
    const domain = domainOf(who);
    const origin = who?.root ?? who;
    const hears = hearing(cemi, f, origin, origin);
    notify(cemi, rf ? { domain, hears, tx: origin } : { domain });
    for (const t of tools.values()) if ((f.group || f.dst === t.ia) && toolSees(t, domain, false) && rfSees(t, cemi) && hears(t)) t.deliver(cemi);
    for (const d of [...list]) if (d.gateway && (!rf || hears(d.root ?? d))) safeReceive(d, cemi, { emitted: true, domain });
    toPeers(cemi, f, { origin, hears, domain });
    toExternals(cemi, origin);
    retransmit(cemi, f, { tx: origin, origin, cls: 'device' });
  };
  const notify = (cemi, meta = {}) => { for (const fn of [...observers]) { try { fn(cemi, meta); } catch { } } };
  const port = { emit: (cemi, who = null) => { cemi = tpCtrl(cemi); if (buffer) buffer.push([cemi, who]); else setImmediate(() => dispatch(cemi, who)); } };
  let burst = null;
  const endBurst = () => { const b = burst; burst = null; if (b) for (const fn of b.held) fn(); };
  const portOf = (dev) => {
    const p = {
      emit: (cemi) => { if (burst && burst.who !== dev) { burst.held.push(() => p.emit(cemi)); return; } port.emit(rf ? stamp(cemi, dev.root ?? dev) : cemi, dev); },
    };
    if (!rf) p.acquire = (go) => { const start = () => { burst = { who: dev, held: [] }; go(endBurst); }; if (burst) burst.held.push(start); else start(); };
    return p;
  };

  function makeTool(toolIa) {
    const listeners = new Set();
    const lfns = new Map();
    const tool = {
      domainFn: null,
      rf: null,
      ia: toolIa, confirms, sent,
      listen: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
      deliver: (cemi) => { for (const fn of [...listeners]) fn(cemi); },
      observe: (fn) => link.observe((cemi, meta) => { if (rfSees(tool, cemi) && (meta?.hears?.(tool) ?? true)) fn(cemi, meta); }),
      async send(cemi) {
        while (burst) await new Promise((resolve) => { burst.held.push(resolve); });
        const rfServer = rf && !!tool.rf;
        const b = rfServer ? rfFromClient(cemi) : Uint8Array.from(cemi);
        sent.push(b);
        if (sent.length > recordMax) sent.splice(0, sent.length - recordMax);
        const f = parseLData(b);
        if (!f || f.kind !== 'req') throw new Error('Gerätedummy-Linie: L_Data.req erwartet');
        let onBus = Uint8Array.from(b);
        const o = 2 + onBus[1];
        const srcOnBus = f.src === 0 ? toolIa : f.src;
        onBus[o + 2] = srcOnBus >> 8; onBus[o + 3] = srcOnBus & 0xff;
        if (rfServer) {
          onBus = rfServerRequest(onBus, { serial: val(tool.rf.serial), doa: val(tool.rf.doa), nextLfn: tool.rf.nextLfn ?? ((key) => { const n = lfns.get(key) ?? 0; lfns.set(key, (n + 1) & 7); return n; }) });
          if (!onBus) return;
        } else onBus = tpCtrl(stamp(onBus, null));
        log.add('bus', onBus);
        let accepted = f.group || rfServer || externalUp();
        buffer = [];
        let out;
        let toolDom;
        let hears = null;
        try {
          const system = !!tool.domainFn && isSystemBroadcastCemi(onBus);
          const dom = tool.domainFn && !system ? tool.domainFn() : undefined;
          const meta = system ? { system: true } : dom === undefined ? undefined : { domain: dom };
          hears = hearing(onBus, parseLData(onBus), tool, tool);
          const targets = (f.group ? [...list] : list.filter((d) => d.ia === f.dst || d.gateway)).filter((d) => reaches(d, onBus, f, hears) && (d.gateway || dom === undefined || typeof d.routingDomain !== 'function' || d.routingDomain() === dom));
          for (const d of targets) if (safeReceive(d, onBus, meta)) accepted = true;
          toolDom = dom;
        } finally {
          out = buffer;
          buffer = null;
        }
        const con = confirm(rfServer ? onBus : b, accepted || ackAll, { src: srcOnBus });
        if (confirms) setImmediate(() => tool.deliver(con));
        else { const echo = Uint8Array.from(con); echo[0] = 0x29; setImmediate(() => tool.deliver(echo)); }
        if (observers.size) { const ind = Uint8Array.from(onBus); ind[0] = 0x29; setImmediate(() => notify(ind, rf ? { domain: toolDom, hears, tx: tool } : { domain: toolDom })); }
        if (externals.length) { const ind = Uint8Array.from(onBus); ind[0] = 0x29; setImmediate(() => toExternals(ind)); }
        for (const [c, who] of out) setImmediate(() => dispatch(c, who));
        if (rf) { const bus = onBus; setImmediate(() => retransmit(bus, parseLData(bus), { tx: tool, origin: tool, cls: 'tool' })); }
      },
    };
    tools.set(toolIa, tool);
    return tool;
  }

  const unique = () => [...new Set(list.map((d) => d.root ?? d))];
  const link = makeTool(ia);
  Object.assign(link, {
    log, clock, errors, medium: rf ? 'RF' : 'TP', doa: rf ? lineDoa : null,
    add(dev) {
      list.push(dev);
      if (recordMax !== Infinity) (dev.root ?? dev).log?.setMax(recordMax);
      dev.attach(portOf(dev));
      return dev;
    },
    remove(dev) {
      const i = list.findIndex((d) => d === dev || (!dev.gateway && (d.root ?? d) === dev));
      if (i >= 0) { const d = list[i]; list.splice(i, 1); d.attach(null); if (burst && burst.who === d) endBurst(); }
    },
    inject(cemi, { by = null, only = null, domain, system } = {}) {
      const dom = system === true ? undefined : by === null ? domain ?? null : domain;
      const sameDomain = (d) => d.gateway || dom === undefined || typeof d.routingDomain !== 'function' || d.routingDomain() === dom;
      const b = tpCtrl(stamp(Uint8Array.from(cemi), by));
      const f = parseLData(b);
      if (!f) return;
      log.add('bus', b);
      const ind = Uint8Array.from(b);
      ind[0] = 0x29;
      const hears = hearing(b, f, by, by);
      notify(ind, { by, domain: dom, system: system === true, ...(rf ? { hears, tx: by } : {}) });
      if (only === null) toExternals(ind);
      if (only === null) for (const t of tools.values()) if (t.ia !== f.src && (f.group || f.dst === t.ia) && toolSees(t, dom, system === true) && rfSees(t, b) && hears(t)) t.deliver(ind);
      for (const d of f.group ? [...list] : list.filter((x) => x.ia === f.dst || x.gateway)) if ((d.root ?? d) !== by && (only === null || (d.root ?? d) === only) && reaches(d, b, f, hears) && sameDomain(d)) safeReceive(d, b, system === undefined ? { domain: dom } : { domain: dom, system });
      if (rf && only === null) retransmit(b, f, { tx: by, origin: by, cls: 'inject' });
    },
    wants(cemi, { domain, system } = {}) {
      const f = parseLData(cemi);
      if (!f) return false;
      if (f.group && f.dst === 0) return true;
      const dom = system === true ? undefined : domain ?? null;
      const sameDomain = (d) => d.gateway || dom === undefined || typeof d.routingDomain !== 'function' || d.routingDomain() === dom;
      if (!f.group) for (const t of tools.values()) if (t.ia === f.dst && toolSees(t, dom, system === true)) return true;
      for (const d of list) {
        if (!sameDomain(d)) continue;
        try {
          if (d.gateway ? d.wants?.(cemi, { domain: dom, system }) : f.group ? d.wantsGroup?.(f.dst) : d.ia === f.dst) return true;
        } catch { }
      }
      return false;
    },
    attachExternal(ext) {
      if (rf) throw new Error('Externes Gerät: nur an einer TP-Linie (VIR-63)');
      if (externals.includes(ext)) return ext;
      externals.push(ext);
      ext.attach((cemi) => link.fromExternal(ext, cemi));
      return ext;
    },
    detachExternal(ext) {
      const i = externals.indexOf(ext);
      if (i >= 0) { externals.splice(i, 1); ext.attach(null); }
    },
    fromExternal(ext, cemi) {
      if (burst) { burst.held.push(() => link.fromExternal(ext, cemi)); return; }
      port.emit(cemi, ext);
    },
    observe(fn) { observers.add(fn); return () => observers.delete(fn); },
    byIa: (x) => unique().filter((d) => d.ia === x),
    progModeDevices: () => unique().filter((d) => d.snapshot().progMode),
    duplicates() {
      const by = new Map();
      for (const d of unique()) by.set(d.ia, [...(by.get(d.ia) ?? []), d]);
      return [...by].filter(([, v]) => v.length > 1).map(([addr, v]) => ({ ia: addr, devices: v }));
    },
    nextLfn,
    tool(toolIa, { domain, rf: rfOpt } = {}) { const t = tools.get(toolIa) ?? makeTool(toolIa); if (typeof domain === 'function') t.domainFn = domain; if (rfOpt) t.rf = rfOpt; return t; },
    stop() { for (const d of list) d.stop(); clock.stop(); },
  });
  Object.defineProperty(link, 'externals', { get: () => [...externals], enumerable: true });
  Object.defineProperty(link, 'devices', { get: () => unique(), enumerable: true });
  for (const d of Array.isArray(devices) ? devices : Object.values(devices)) link.add(d);
  return link;
}
