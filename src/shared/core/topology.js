
import { N_, DICTS } from './i18n.js';

export const MEDIA = ['TP', 'IP', 'RF'];
export const MEDIUM_LABELS = { TP: 'TP', IP: 'IP', RF: 'RF' };
const DEFAULT_WITH_MEDIUM = {
  backbone: N_('{medium} Backbone'), area: N_('{medium} Hauptlinie'), line: N_('{medium} Linie'), segment: N_('{medium} Segment {n}'),
};
const DEFAULT_PLAIN = { backbone: N_('Backbone'), area: N_('Hauptlinie'), line: N_('Linie'), segment: N_('Segment {n}') };
export const BACKBONE_NAME = N_('Backbone-Linie');
export const AREA_NAME = N_('Hauptlinie');
export const LINE_NAME = N_('Linie');
export const SEGMENT_NAME = N_('Segment');
const LEGACY = { backbone: [BACKBONE_NAME], area: [AREA_NAME], line: [LINE_NAME], segment: [] };
const ETS5_DEFAULTS = { backbone: ['Bereichslinie'], area: [], line: [], segment: [] };
const KNOWN_MEDIA = ['TP', 'IP', 'RF', 'PL'];

const parseAddr = (a) => (typeof a === 'string' && a ? a.split('.').map(Number) : null);
export const lineOf = (address) => { const a = parseAddr(address); return a ? `${a[0]}.${a[1]}` : null; };

const KEEP = (s) => s;
const fill = (text, params) => text.replace(/\{(\w+)\}/g, (m, k) => (params[k] == null ? m : String(params[k])));
export function lineKindOf(line) {
  const [b, l] = String(line).split('.').map(Number);
  return l === 0 ? (b === 0 ? 'backbone' : 'area') : 'line';
}
export function defaultName(kind, medium = '', tr = KEEP, number = '') {
  const m = String(medium ?? '').trim();
  return fill(tr(m ? DEFAULT_WITH_MEDIUM[kind] : DEFAULT_PLAIN[kind]), { medium: m, n: number }).trim();
}
export const lineDefaultName = (line, medium = '', tr = KEEP) => defaultName(lineKindOf(line), medium, tr);
export const segmentDefaultName = (number, medium = '', tr = KEEP) => defaultName('segment', medium, tr, number);

const enName = (std) => DICTS.en[std] ?? std;
function defaultForms(kind, number, tr) {
  const forms = new Set();
  const add = (text, params) => { forms.add(fill(text, params)); forms.add(fill(enName(text), params)); forms.add(fill(tr(text), params)); };
  for (const medium of ['', ...KNOWN_MEDIA]) add(medium ? DEFAULT_WITH_MEDIUM[kind] : DEFAULT_PLAIN[kind], { medium, n: number });
  for (const old of LEGACY[kind]) add(old, {});
  for (const old of ETS5_DEFAULTS[kind]) forms.add(old);
  return forms;
}
export function ownLineName(name, line, tr = KEEP) {
  const n = String(name ?? '').trim();
  return !n || defaultForms(lineKindOf(line), '', tr).has(n) ? '' : name;
}
export function ownSegmentName(name, number, tr = KEEP) {
  const n = String(name ?? '').trim();
  return !n || defaultForms('segment', number, tr).has(n) ? '' : name;
}

export const newArea = (address, extra = {}) => ({
  address, name: '', description: '', medium: address === 0 ? 'IP' : 'TP', lines: [], ...extra,
});
export const newLine = (address, extra = {}) => ({ address, name: '', description: '', medium: 'TP', ...extra });

export function defaultTopology() {
  return { areas: [newArea(0), newArea(1)] };
}

export function legacyTopology() {
  return { areas: [newArea(0), newArea(1, { lines: [newLine(1)] })] };
}

const sortBy = (list) => list.sort((x, y) => x.address - y.address);

export function ensureLine(topology, line) {
  const [b, l] = line.split('.').map(Number);
  let area = topology.areas.find((a) => a.address === b);
  if (!area) { area = newArea(b); topology.areas.push(area); sortBy(topology.areas); }
  if (l === 0) return area;
  let ln = area.lines.find((x) => x.address === l);
  if (!ln) { ln = newLine(l); area.lines.push(ln); sortBy(area.lines); }
  return ln;
}

export function normalizeTopology(topology, devices = []) {
  const t = topology && Array.isArray(topology.areas)
    ? { areas: topology.areas.map((a) => ({ ...newArea(a.address), ...a, lines: (a.lines ?? []).map((l) => ({ ...newLine(l.address), ...l })) })) }
    : legacyTopology();
  if (!t.areas.some((a) => a.address === 0)) t.areas.push(newArea(0));
  for (const d of devices) { const ln = lineOf(d.address); if (ln) ensureLine(t, ln); }
  sortBy(t.areas);
  for (const a of t.areas) sortBy(a.lines);
  return t;
}

export const findArea = (topology, b) => topology.areas.find((a) => a.address === b) ?? null;
export function findLine(topology, line) {
  const [b, l] = String(line).split('.').map(Number);
  const area = findArea(topology, b);
  if (!area) return null;
  return l === 0 ? area : area.lines.find((x) => x.address === l) ?? null;
}

export function lineLabel(topology, line, tr = (s) => s) {
  const ln = findLine(topology, line);
  const [b, l] = String(line).split('.').map(Number);
  return `${b}.${l} ${ownLineName(ln?.name, line, tr) || lineDefaultName(line, ln?.medium, tr)}`;
}

export const deviceLine = (d) => (d?.address ? lineOf(d.address) : d?.parkedOn || null);
export const devicesOnLine = (devices, line) => devices.filter((d) => deviceLine(d) === line);
export const devicesInArea = (devices, b) => devices.filter((d) => Number(deviceLine(d)?.split('.')[0]) === b);

export function firstLine(topology) {
  const areas = [...(topology?.areas ?? [])].sort((x, y) => x.address - y.address);
  for (const a of areas) {
    const l = [...(a.lines ?? [])].map((x) => x.address).filter((n) => n >= 1).sort((x, y) => x - y)[0];
    if (l !== undefined) return `${a.address}.${l}`;
  }
  const main = areas.find((a) => a.address > 0);
  return main ? `${main.address}.0` : '0.0';
}

export function usedAddresses(devices, line, exceptId = null) {
  const out = new Map();
  for (const d of devices.filter((x) => x.address && (!exceptId || x.id !== exceptId) && lineOf(x.address) === line)) {
    out.set(parseAddr(d.address)[2], { device: d, extra: false });
    for (const n of d.additionalAddresses ?? []) if (!out.has(n)) out.set(n, { device: d, extra: true });
  }
  return out;
}

export const RESERVED_ADDRESSES = Object.freeze(['0.0.1']);
export const isReservedAddress = (address) => RESERVED_ADDRESSES.includes(String(address ?? ''));

export function addressOwner(devices, address, exceptId = null) {
  const line = lineOf(address);
  return line ? usedAddresses(devices, line, exceptId).get(parseAddr(address)[2]) ?? null : null;
}

export function nextFreeAddress(devices, line, exceptId = null, keepOwn = true) {
  const used = usedAddresses(devices, line, exceptId);
  const own = new Set(exceptId && keepOwn ? devices.find((d) => d.id === exceptId)?.additionalAddresses ?? [] : []);
  for (let t = 1; t <= 255; t++) if (!used.has(t) && !own.has(t) && !isReservedAddress(`${line}.${t}`)) return `${line}.${t}`;
  return null;
}

const COPY_FIELDS = ['name', 'pid', 'appId', 'product', 'description', 'comment', 'installationHints', 'space', 'secureCommissioning'];
export function deviceCopy(device, { id, created, coms, line } = {}) {
  const out = { id };
  for (const k of COPY_FIELDS) if (device?.[k] !== undefined) out[k] = structuredClone(device[k]);
  out.created = created;
  if (coms && Object.keys(coms).length) out.coms = structuredClone(coms);
  if (line) out.parkedOn = line;
  return out;
}

export function nextFreeArea(topology) {
  for (let b = 1; b <= 15; b++) if (!findArea(topology, b)) return b;
  return null;
}
export function nextFreeLine(area) {
  for (let l = 1; l <= 15; l++) if (!area.lines.some((x) => x.address === l)) return l;
  return null;
}

export const MAX_SEGMENTS = 128;
export const MAX_SEGMENT_NUMBER = 127;

export const newSegment = (number, extra = {}) => ({ number, name: '', description: '', medium: 'TP', ...extra });
export const segmentsOf = (line) => (Array.isArray(line?.segments) ? line.segments : []);
export const findSegment = (line, number) => segmentsOf(line).find((s) => s.number === number) ?? null;
export function nextFreeSegment(line) {
  const used = new Set(segmentsOf(line).map((s) => s.number));
  if (Number.isInteger(line?.mainNumber)) used.add(line.mainNumber);
  if (used.size + 1 >= MAX_SEGMENTS) return null;
  for (let n = 1; n <= MAX_SEGMENT_NUMBER; n++) if (!used.has(n)) return n;
  return null;
}
export const deviceSegment = (d) => (Number.isInteger(d?.segment) && d.segment >= 1 ? d.segment : null);
export const devicesOnSegment = (devices, line, number) => devicesOnLine(devices, line).filter((d) => deviceSegment(d) === (number ?? null));
export const segmentLabel = (line, segment, tr = (s) => s) => {
  const own = ownSegmentName(segment?.name, segment?.number ?? '', tr);
  return `${line} ${own ? String(own).trim() : segmentDefaultName(segment?.number ?? '', segment?.medium, tr)}`;
};

export function assignNumbers({ count, mode = 'fill', start = null, taken = new Set(), min, max, skip = null }) {
  const used = new Set(taken);
  let from = min;
  if (mode === 'append') from = Math.max(min, used.size ? Math.max(...used) + 1 : min);
  if (mode === 'start') {
    if (!Number.isInteger(start) || start < min || start > max) return { error: 'range' };
    if (used.has(start) || skip?.(start)) return { error: 'taken', n: start };
    from = start;
  }
  const numbers = [];
  for (let n = from; n <= max && numbers.length < count; n++) if (!used.has(n) && !skip?.(n)) numbers.push(n);
  return numbers.length < count ? { error: 'full' } : { numbers };
}
