import dgram from 'node:dgram';
import os from 'node:os';
import {
  KNXIP_PORT, KNXIP_MULTICAST, SERVICE, FAMILY, hasRouting, parseResponse, mergeDevice, parseTargets, buildDescriptionRequestNat,
  buildSearchRequest, buildSearchRequestExtended, buildDescriptionRequest,
} from '../../core/knxip.js';
import { openTcpSocket } from './tcp-socket.js';
import { askFrame, extendedSearchBytes, SEARCH_DIBS } from './extended-search.js';

export const DEFAULT_TIMEOUT_MS = 3000;
export const MIN_TIMEOUT_MS = 500;
export const MAX_TIMEOUT_MS = 15000;
const DESCRIBE_TIMEOUT_MS = 1500;
const WANTED_DIBS = SEARCH_DIBS;

export class DiscoveryBusy extends Error {}
export class DiscoveryAborted extends Error {}
export class InvalidTargets extends Error {
  constructor(r) { super(r.code); this.code = r.code; this.detail = r.detail; this.max = r.max; }
}
export const UNICAST_VIA = 'unicast';
const UNICAST_BATCH = 50;
const UNICAST_PAUSE_MS = 100;

export const clampTimeout = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.round(Number(v)))) : DEFAULT_TIMEOUT_MS);

const prefixOf = (mask) => String(mask ?? '').split('.').reduce((n, p) => n + (Number(p) >>> 0).toString(2).replace(/0/g, '').length, 0);

export function listInterfaces({ networkInterfaces = () => os.networkInterfaces(), includeInternal = false } = {}) {
  const out = [];
  for (const [name, list] of Object.entries(networkInterfaces() ?? {})) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      const usable = includeInternal || !a.internal;
      out.push({
        name, address: a.address, netmask: a.netmask, prefix: prefixOf(a.netmask), mac: a.mac && a.mac !== '00:00:00:00:00:00' ? a.mac.toUpperCase() : null,
        internal: !!a.internal, usable, ...(usable ? {} : { reason: 'loopback' }),
      });
    }
  }
  return out;
}

function openSocket(address, createSocket) {
  return new Promise((resolve, reject) => {
    const socket = createSocket({ type: 'udp4' });
    const fail = (e) => { try { socket.close(); } catch { } reject(e); };
    socket.once('error', fail);
    socket.bind(0, address, () => { socket.removeListener('error', fail); resolve({ socket, port: socket.address().port }); });
  });
}

const closeQuietly = (s) => { try { s.close(); } catch { } };
const wait = (ms, signal = null) => new Promise((r) => {
  if (signal?.aborted) { r(); return; }
  const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); r(); };
  const timer = setTimeout(done, ms);
  signal?.addEventListener('abort', done, { once: true });
});
const send = (socket, buf, port, address) => new Promise((resolve, reject) => { socket.send(buf, port, address, (e) => (e ? reject(e) : resolve())); });

function errorOf(e, code) {
  return { code, errno: e?.code ?? null, detail: String(e?.message ?? e) };
}

async function searchOn(ifc, res, { timeoutMs, target, createSocket, describe, describeTimeoutMs, signal, onChange }) {
  let opened;
  try { opened = await openSocket(ifc.address, createSocket); } catch (e) { res.error = errorOf(e, 'bind'); return res; }
  const { socket, port } = opened;
  const pending = new Map();
  socket.on('error', () => { });
  socket.on('message', (msg, rinfo) => {
    const r = parseResponse(new Uint8Array(msg));
    if (!r) return;
    const src = `${rinfo.address}:${rinfo.port}`;
    if (r.service === SERVICE.DESCRIPTION_RESPONSE) {
      const same = [...pending.keys()].filter((k) => k.split(':')[0] === rinfo.address);
      const key = pending.has(src) ? src : same.length === 1 ? same[0] : null;
      const dev = key && res.devices.get(key);
      if (dev) { mergeDevice(dev, r, ifc.address); dev.described = true; pending.get(key)?.(); onChange(); }
      return;
    }
    const c = r.control && r.control.ip !== '0.0.0.0' && !r.control.routeBack ? r.control : { ip: rinfo.address, port: r.control?.port || rinfo.port };
    const key = `${c.ip}:${c.port}`;
    const dev = mergeDevice(res.devices.get(key), { ...r, control: { ip: c.ip, port: c.port } }, ifc.address);
    dev.sourceIp = rinfo.address;
    res.devices.set(key, dev);
    describeSoon(key, dev);
    onChange();
  });
  const described = new Map();
  let sent = false;
  function describeSoon(key, dev) {
    if (!describe || !sent || described.has(key) || !dev.control || dev.control.ip === '0.0.0.0' || signal?.aborted) return;
    described.set(key, (async () => {
      const answered = new Promise((resolve) => { pending.set(key, resolve); });
      try {
        await send(socket, buildDescriptionRequest(ifc.address, port), dev.control.port, dev.control.ip);
      } catch { pending.delete(key); return; }
      await Promise.race([answered, wait(describeTimeoutMs, signal)]);
      pending.delete(key);
    })());
  }
  try {
    try {
      socket.setMulticastInterface(ifc.address);
      socket.setMulticastTTL(16);
    } catch (e) { res.error = errorOf(e, 'multicast'); return res; }
    try {
      await send(socket, buildSearchRequest(ifc.address, port), target.port, target.address);
      await send(socket, buildSearchRequestExtended(ifc.address, port, { dibs: WANTED_DIBS }), target.port, target.address);
    } catch (e) {
      res.error = errorOf(e, target.address === KNXIP_MULTICAST ? 'multicast' : 'send');
      return res;
    }
    sent = true;
    for (const [key, dev] of res.devices) describeSoon(key, dev);
    await wait(timeoutMs, signal);
    await Promise.all(described.values());
  } finally {
    closeQuietly(socket);
  }
  return res;
}

async function searchUnicast(addresses, res, { timeoutMs, createSocket, port, batch, pauseMs, signal, onChange, openTcp, describeTimeoutMs }) {
  let opened;
  try { opened = await openSocket('0.0.0.0', createSocket); } catch (e) { res.error = errorOf(e, 'bind'); return res; }
  const { socket } = opened;
  const asked = new Set(addresses);
  const extSeen = new Set();
  socket.on('error', () => { });
  socket.on('message', (msg, rinfo) => {
    if (!asked.has(rinfo.address)) return;
    const r = parseResponse(new Uint8Array(msg));
    if (!r) return;
    const key = `${rinfo.address}:${rinfo.port}`;
    if (r.service === SERVICE.SEARCH_RESPONSE_EXTENDED) extSeen.add(key);
    const dev = mergeDevice(res.devices.get(key), { ...r, control: { ip: rinfo.address, port: rinfo.port } }, UNICAST_VIA);
    dev.sourceIp = rinfo.address; dev.described = true;
    res.devices.set(key, dev);
    onChange();
  });
  try {
    const req = Buffer.from(buildDescriptionRequestNat());
    const ext = Buffer.from(extendedSearchBytes().udp);
    let firstError = null;
    for (let i = 0; i < addresses.length && !signal?.aborted; i++) {
      try { await send(socket, req, port, addresses[i]); } catch (e) { firstError ??= e; }
      try { await send(socket, ext, port, addresses[i]); } catch { }
      if ((i + 1) % batch === 0 && i + 1 < addresses.length) await wait(pauseMs, signal);
    }
    if (firstError && res.devices.size === 0 && addresses.length === 1) res.error = errorOf(firstError, 'send');
    await wait(timeoutMs, signal);
    if (!signal?.aborted) {
      await Promise.all([...res.devices].filter(([key, dev]) => !extSeen.has(key) && (dev.families ?? []).some((f) => f.id === FAMILY.CORE && f.version >= 2)).map(async ([, dev]) => {
        const r = await askFrame({ open: () => openTcp({ ip: dev.control.ip, port: dev.control.port, timing: { connectMs: describeTimeoutMs } }), bytes: extendedSearchBytes().tcp,
          wanted: SERVICE.SEARCH_RESPONSE_EXTENDED, ip: dev.control.ip, port: dev.control.port, timeoutMs: describeTimeoutMs });
        if (!r || signal?.aborted) return;
        mergeDevice(dev, { ...r, control: dev.control }, UNICAST_VIA);
        onChange();
      }));
    }
  } finally {
    closeQuietly(socket);
  }
  res.answered = res.devices.size;
  return res;
}

function mergeUnicast(merged, uni) {
  for (const [key, dev] of uni.devices) {
    const prevKey = [...merged].find(([k, d]) => (dev.serial && d.serial === dev.serial) || k === key)?.[0];
    if (prevKey === undefined) { merged.set(key, { ...dev, found: [...dev.found] }); continue; }
    const prev = merged.get(prevKey);
    mergeDevice(prev, { device: deviceInfoOf(dev), control: prev.control, families: dev.families, secured: dev.secured, tunnelling: dev.tunnelling, extended: dev.extended,
      ipConfig: dev.ipConfig, ipCurConfig: dev.ipCurConfig, addresses: dev.addresses, manufacturer: dev.manufacturer });
    if (!prev.found.includes(UNICAST_VIA)) prev.found.push(UNICAST_VIA);
    prev.described ||= dev.described;
  }
}

function annotateConnections(merged, connections) {
  for (const c of connections) {
    const key = `${c.ip}:${c.port}`;
    const connection = { id: c.id, name: c.name, nat: c.nat === true, protocol: c.protocol ?? 'auto' };
    const dev = merged.get(key);
    if (dev) { dev.connection = connection; continue; }
    merged.set(key, { name: c.name, kind: 'interface', control: { ip: c.ip, port: c.port }, found: [], via: [], manual: true, unreachable: true, connection });
  }
}

export function withConnections(result, connections = []) {
  if (!result) return result;
  const merged = new Map();
  for (const d of result.devices ?? []) {
    if (d.manual) continue;
    const { connection: _old, ...dev } = d;
    merged.set(`${dev.control?.ip}:${dev.control?.port}`, dev);
  }
  annotateConnections(merged, connections);
  const devices = [...merged.values()].sort((a, b) => ipNum(a.control?.ip) - ipNum(b.control?.ip) || (a.control?.port ?? 0) - (b.control?.port ?? 0));
  return { ...result, devices };
}

const keyOfDevice = (d) => `${d.control?.ip}:${d.control?.port}`;
const unionBy = (a = [], b = [], key = (x) => x) => [...a, ...b.filter((x) => !a.some((y) => key(y) === key(x)))];

export function overlayResult(base, partial) {
  if (!partial) return base;
  if (!base) { const { partial: _p, ...rest } = partial; return rest; }
  const merged = new Map((base.devices ?? []).map((d) => [keyOfDevice(d), d]));
  for (const d of partial.devices ?? []) {
    if (d.manual) continue;
    const key = keyOfDevice(d);
    const prev = merged.get(key);
    if (!prev || prev.manual) { merged.set(key, d); continue; }
    const fresh = Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0)));
    const next = { ...prev, ...fresh, found: unionBy(prev.found, d.found), via: unionBy(prev.via, d.via, (v) => v.address), ...((prev.described || d.described) && { described: true }) };
    if ('secure' in next) next.secure = (next.families ?? []).some((f) => f.id === FAMILY.SECURITY) || (next.secured ?? []).length > 0;
    merged.set(key, next);
  }
  const ifs = new Map((base.interfaces ?? []).map((i) => [i.address, i]));
  for (const i of partial.interfaces ?? []) {
    const prev = ifs.get(i.address);
    ifs.set(i.address, prev ? { ...prev, count: Math.max(prev.count ?? 0, i.count ?? 0), routers: Math.max(prev.routers ?? 0, i.routers ?? 0) } : i);
  }
  const devices = [...merged.values()].sort((a, b) => ipNum(a.control?.ip) - ipNum(b.control?.ip) || (a.control?.port ?? 0) - (b.control?.port ?? 0));
  return { ...base, interfaces: [...ifs.values()], devices };
}

function resultOf({ list, runs, uni, connections, started, ms, partial }) {
  const merged = new Map();
  for (const run of runs) {
    for (const [key, dev] of run.devices) {
      const prev = merged.get(key);
      if (!prev) { merged.set(key, { ...dev, found: [...dev.found] }); continue; }
      mergeDevice(prev, { device: deviceInfoOf(dev), control: dev.control, families: dev.families, secured: dev.secured, tunnelling: dev.tunnelling, extended: dev.extended,
        ipConfig: dev.ipConfig, ipCurConfig: dev.ipCurConfig, addresses: dev.addresses, manufacturer: dev.manufacturer });
      for (const f of dev.found) if (!prev.found.includes(f)) prev.found.push(f);
      prev.described ||= dev.described;
    }
  }
  if (uni) mergeUnicast(merged, uni);
  annotateConnections(merged, connections);
  const nameOf = new Map([...list.map((i) => [i.address, i.name]), [UNICAST_VIA, 'Unicast']]);
  const devices = [...merged.values()].map((d) => ({ ...d, via: d.found.map((a) => ({ address: a, name: nameOf.get(a) ?? a })) }))
    .sort((a, b) => ipNum(a.control?.ip) - ipNum(b.control?.ip) || (a.control?.port ?? 0) - (b.control?.port ?? 0));
  const perIf = list.map((i) => {
    const run = runs.find((r) => r.interface === i);
    return { ...i, searched: !!run, ...(run?.error && { error: run.error }), count: run ? [...run.devices.values()].length : 0,
      routers: devices.filter((d) => hasRouting(d) && d.found.includes(i.address)).length };
  });
  return { startedAt: new Date(started).toISOString(), durationMs: Date.now() - started, timeoutMs: ms, interfaces: perIf, devices,
    ...(uni && { unicast: { requested: uni.requested, answered: partial ? uni.devices.size : uni.answered, ...(uni.error && { error: uni.error }) } }),
    ...(partial && { partial: true }) };
}

export function createDiscovery(options = {}) {
  const {
    networkInterfaces, createSocket = (o) => dgram.createSocket(o), includeInternal = false,
    target = { address: KNXIP_MULTICAST, port: KNXIP_PORT }, describe = true, describeTimeoutMs = DESCRIBE_TIMEOUT_MS,
    unicastPort = KNXIP_PORT, unicastBatch = UNICAST_BATCH, unicastPauseMs = UNICAST_PAUSE_MS, openTcp = openTcpSocket,
  } = options;
  let busy = false;
  const interfaces = () => listInterfaces({ networkInterfaces, includeInternal });

  async function search({ timeoutMs, interfaces: only = null, addresses = null, connections = [], onResult = null, signal = null } = {}) {
    let targets = null;
    if (addresses != null && String(addresses).trim() !== '') {
      const p = parseTargets(addresses, { allowLoopback: includeInternal });
      if (!p.ok) throw new InvalidTargets(p);
      targets = p.addresses;
    }
    const manualIps = connections.filter((c) => c.port === unicastPort).map((c) => c.ip);
    if (manualIps.length) targets = [...new Set([...(targets ?? []), ...manualIps])];
    if (busy) throw new DiscoveryBusy('busy')
    busy = true;
    let finished = false;
    try {
      const started = Date.now();
      const ms = clampTimeout(timeoutMs);
      let list = interfaces();
      if (Array.isArray(only)) { const want = new Set(only.map(String)); list = list.filter((i) => want.has(i.name) || want.has(i.address)); }
      const usable = list.filter((i) => i.usable);
      const runs = usable.map((i) => ({ interface: i, devices: new Map() }));
      const uni = targets ? { requested: targets.length, answered: 0, devices: new Map() } : null;
      const assemble = (final) => resultOf({ list, runs, uni, connections: final ? connections : [], started, ms, partial: !final });
      let queued = false;
      const onChange = () => {
        if (!onResult || queued || finished) return;
        queued = true;
        setImmediate(() => { queued = false; if (!finished && !signal?.aborted) { try { onResult(assemble(false)); } catch { } } });
      };
      await Promise.all([
        Promise.all(runs.map((run) => searchOn(run.interface, run, { timeoutMs: ms, target, createSocket, describe, describeTimeoutMs, signal, onChange }))),
        uni ? searchUnicast(targets, uni, { timeoutMs: ms, createSocket, port: unicastPort, batch: unicastBatch, pauseMs: unicastPauseMs, signal, onChange, openTcp, describeTimeoutMs }) : null,
      ]);
      if (signal?.aborted) throw new DiscoveryAborted('aborted');
      if (uni) uni.answered = uni.devices.size;
      return assemble(true);
    } finally {
      finished = true;
      busy = false;
    }
  }
  return { interfaces, search };
}

const INFO_KEYS = ['mediumCode', 'medium', 'programmingMode', 'individualAddress', 'project', 'installation', 'serial', 'multicast', 'mac', 'name'];
const deviceInfoOf = (dev) => (dev.mac ? Object.fromEntries(INFO_KEYS.map((k) => [k, dev[k]])) : undefined);

const ipNum = (ip) => String(ip ?? '0.0.0.0').split('.').reduce((n, p) => n * 256 + Number(p), 0);
