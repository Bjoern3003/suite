import { iaText } from '../bridge/editor-core.mjs';
import { createClock } from '../device/device.mjs';
import { createDummyLine } from './line.mjs';
import { RECORD_MAX } from '../device/log.mjs';
import { createBridge } from './coupler-bus.mjs';
import { parseIa, parseLine } from './addresses.mjs';

const normalizeLine = (v) => String(v);

export const lineOfIa = (ia) => `${ia >> 12}.${(ia >> 8) & 15}`;
export const segmentName = (line, i) => (i === 0 ? line : `${line}#${i}`);
export const BACKBONE = '0.0';
export const kindOfIa = (ia) => ((ia & 0x0fff) === 0 ? 'area' : (ia & 0xff) === 0 ? 'line' : 'segment');

export const defaultTunnelIas = (lineBase, n) => Array.from({ length: n }, (_, i) => lineBase | (i < 4 ? 251 + i : 249 - (i - 4)));
export const routerTunnelIas = (ia, n) => Array.from({ length: n }, (_, i) => (ia & 0xff00) | (241 + i));

export function couplerLines({ kind, ia, ipSide = false, segments = [0, 1] }) {
  if (kind === 'segment') return { primary: segmentName(lineOfIa(ia), segments[0]), secondary: segmentName(lineOfIa(ia), segments[1]) };
  const zone = kind === 'area' || (ia & 0x0fff) === 0 ? ['0.0', `${ia >> 12}.0`] : [`${ia >> 12}.0`, lineOfIa(ia)];
  return { primary: ipSide ? BACKBONE : zone[0], secondary: zone[1] };
}

export function createLineForest() {
  const parent = new Map();
  const find = (x) => { let r = x; while (parent.has(r) && parent.get(r) !== r) r = parent.get(r); return r; };
  return {
    connect(a, b) {
      const [x, y] = [String(a), String(b)];
      const [ra, rb] = [find(x), find(y)];
      if (x === y || ra === rb) return false;
      parent.set(x, ra); parent.set(y, ra); parent.set(rb, ra);
      return true;
    },
  };
}

export function buildTopology(options = {}, { buildDevice } = {}) {
  if (typeof buildDevice !== 'function') throw new TypeError('buildTopology: buildDevice erwartet');
  const topology = options.topology ?? {};
  const linesOpt = { ...(options.lines ?? {}), ...(topology.lines ?? {}) };
  const couplersOpt = [...(options.couplers ?? []), ...(topology.couplers ?? [])];
  const tunnelLine = normalizeLine(options.line ?? topology.line ?? Object.keys(linesOpt)[0] ?? '1.1');
  const lineBase = parseLine(tunnelLine.split('#')[0]);
  const ifaceIa = options.ia !== undefined ? parseIa(options.ia) : lineBase | 250;
  const tunnelIas = Array.isArray(options.tunnels) ? options.tunnels.map(parseIa) : defaultTunnelIas(lineBase, options.tunnels ?? 4);
  const clock = options.clock ?? createClock();
  const recordMax = options.recordMax ?? RECORD_MAX;
  const buses = new Map();
  const stop = () => { for (const l of buses.values()) l.stop(); clock.stop(); };
  const toolIaOf = (k) => (k === tunnelLine || !/^\d{1,2}\.\d{1,2}(#\d+)?$/.test(k) ? ifaceIa : parseLine(k.split('#')[0]) | 250);
  const mediumOf = (k) => {
    const [line, seg = '0'] = k.split('#');
    const e = linesOpt[line];
    if (!e || Array.isArray(e)) return { medium: 'TP', doa: null };
    const n = Number(seg);
    const medium = (Array.isArray(e.media) ? e.media[n] : null) ?? e.medium ?? 'TP';
    const doa = (Array.isArray(e.domains) ? e.domains[n] : null) ?? (typeof e.domain === 'string' ? e.domain : null);
    return { medium: medium === 'RF' ? 'RF' : 'TP', doa: medium === 'RF' ? doa : null };
  };
  const busOf = (n) => { const k = normalizeLine(n); if (!buses.has(k)) buses.set(k, createDummyLine({ ia: toolIaOf(k), clock, recordMax, ...mediumOf(k) })); return buses.get(k); };
  if (options.bus) buses.set(tunnelLine, options.bus);
  const line = options.noCentral ? null : busOf(tunnelLine);
  if (line) for (const d of options.devices ?? []) line.add(buildDevice(d, { clock }));
  for (const [name, entry] of Object.entries(linesOpt)) {
    const spec = Array.isArray(entry) ? { devices: entry } : entry ?? {};
    for (const d of spec.devices ?? []) busOf(name).add(buildDevice(d, { clock }));
    (spec.segments ?? []).forEach((devs, i) => { const bus = busOf(segmentName(name, i)); for (const d of devs ?? []) bus.add(buildDevice(d, { clock })); });
  }

  const KINDS = new Set(['line', 'area', 'segment', 'ipRouter']);
  let forest = createLineForest();
  const segmentCouplers = new Map();
  const couplers = [];
  const addCoupler = (c) => {
    for (const [n, m] of Object.entries(c.lineMedia ?? {})) linesOpt[n] = { ...(linesOpt[n] && !Array.isArray(linesOpt[n]) ? linesOpt[n] : {}), ...m };
    if (c.kind !== undefined && !KINDS.has(c.kind)) throw new RangeError(`couplers: unbekannte Art „${c.kind}“ (line, area, segment, ipRouter)`);
    const described = c.kind && c.mask === undefined && !c.dummy && typeof c.attach !== 'function';
    const dev = buildDevice(described ? { ...c, mask: c.kind === 'ipRouter' ? 0x091a : 0x0912 } : c, { clock });
    if (!dev.couplerCore) throw new RangeError('couplers: Koppler-Maske erwartet (0900, 0910, 0911, 0912, 091A, 2920)');
    const ia = dev.ia;
    const isArea = (ia & 0x0fff) === 0;
    const isLine = !isArea && (ia & 0xff) === 0;
    const kind = c.kind ?? kindOfIa(ia);
    if (kind === 'area' && !isArea) throw new RangeError(`couplers: Bereichskoppler braucht eine Adresse x.0.0, nicht ${iaText(ia)}`);
    if (kind === 'line' && !isLine) throw new RangeError(`couplers: Linienkoppler braucht eine Adresse x.y.0, nicht ${iaText(ia)}`);
    if (kind === 'segment' && (ia & 0xff) === 0) throw new RangeError(`couplers: Segmentkoppler braucht eine Gerätenummer ≠ 0 (z. B. 1.1.64), nicht ${iaText(ia)}`);
    if (kind === 'ipRouter' && dev.mask !== 0x091a) throw new RangeError('couplers: ein IP-Router hat die Maske 091A');
    let ends;
    if (kind === 'segment') {
      const n = (segmentCouplers.get(lineOfIa(ia)) ?? 0) + (c.segments ? 0 : 1);
      if (!c.segments) segmentCouplers.set(lineOfIa(ia), n);
      ends = couplerLines({ kind, ia, segments: c.segments ?? [0, n] });
    } else {
      ends = couplerLines({ kind: isArea ? 'area' : 'line', ia, ipSide: dev.mask === 0x091a && dev.switches.primary === 'ip' });
    }
    const primary = c.primary ?? ends.primary;
    const secondary = c.secondary ?? ends.secondary;
    if (!forest.connect(primary, secondary)) throw new RangeError(`couplers: Schleife – die Linien ${primary} und ${secondary} sind schon verbunden (Koppler ${iaText(ia)}); zwei Koppler zwischen denselben Linien würden Rahmen endlos weiterreichen`);
    const bridge = createBridge(dev, { primary: busOf(primary), secondary: busOf(secondary), recordMax });
    const entry = { dev, kind, bridge, primary: String(primary), secondary: String(secondary), spec: c, router: null };
    couplers.push(entry);
    return entry;
  };
  const removeCoupler = (entry) => {
    const i = couplers.indexOf(entry);
    if (i < 0) return false;
    couplers.splice(i, 1);
    entry.bridge.primary.remove(entry.bridge.adapters.main);
    entry.bridge.secondary.remove(entry.bridge.adapters.sub);
    forest = createLineForest();
    for (const c of couplers) forest.connect(c.primary, c.secondary);
    return true;
  };
  const removeBus = (name) => {
    const k = normalizeLine(name);
    const bus = buses.get(k);
    if (!bus) return false;
    if (couplers.some((c) => c.primary === k || c.secondary === k)) throw new RangeError(`removeBus: an ${k} hängt noch ein Koppler`);
    if (bus.devices.length) throw new RangeError(`removeBus: auf ${k} liegen noch Geräte`);
    buses.delete(k);
    if (!k.includes('#')) delete linesOpt[k];
    return true;
  };
  try { for (const c of couplersOpt) addCoupler(c); } catch (e) { stop(); throw e; }

  return { clock, buses, busOf, line, tunnelLine, lineBase, ifaceIa, tunnelIas, couplers, addCoupler, removeCoupler, removeBus, stop };
}
