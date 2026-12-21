
export const APDU_STD = 15;
export const APDU_FALLBACK = 55;
export const APDU_MAX = 254;
const FIXED_STD = new Set(['noExtended']);
export const SECURE_APDU_OVERHEAD = 13;
export const SECURE_APDU_MIN = 34;
export const MEM_READ_MAX = 63;
export const MEMX_READ_MAX = 250;

export function normalizeApdu(v) {
  return Number.isInteger(v) && v >= APDU_STD && v <= APDU_MAX ? v : null;
}

export function readLimits(apdu) {
  const a = normalizeApdu(apdu) ?? APDU_STD;
  return { mem: Math.min(MEM_READ_MAX, a - 3), memx: Math.min(MEMX_READ_MAX, a - 5) };
}

export const USERMEM_MAX = 15;
export const COUPLER_MEM_MAX = 254;

export function writeLimits(apdu) {
  const a = normalizeApdu(apdu) ?? APDU_STD;
  return { mem: Math.min(MEM_READ_MAX, a - 3), memx: Math.min(MEMX_READ_MAX, a - 5), user: Math.min(USERMEM_MAX, a - 4), filter: Math.min(COUPLER_MEM_MAX, a - 4), router: Math.min(COUPLER_MEM_MAX, a - 4) };
}

export const apduOfBytes = (b) => (b && b.length >= 2 ? normalizeApdu((b[0] << 8) | b[1]) : null);

export function couplersOnPath(source, target, { skip = null, routers = null, segmentCouplers = null } = {}) {
  if (!Number.isInteger(source) || !Number.isInteger(target) || source < 0 || target < 0 || source > 0xffff || target > 0xffff) return null;
  const a = source >> 12;
  const l = (source >> 8) & 15;
  const A = target >> 12;
  const L = (target >> 8) & 15;
  const sameLine = a === A && l === L;
  if (sameLine && !(Array.isArray(segmentCouplers) && segmentCouplers.length)) return [];
  const coupler = (area, line) => (area << 12) | (line << 8);
  const out = [];
  const backbone = a === 0 && l === 0;
  if (backbone) {
    const list = [...(Array.isArray(routers) ? routers : []), ...(Number.isInteger(skip) && skip > 0 && (skip & 255) === 0 ? [skip] : [])];
    const own = list.find((r) => Number.isInteger(r) && (r >> 12) === A && ((r >> 8) & 15) === L && (r & 255) === 0);
    if (own !== undefined) out.push(own);
    else {
      if (A !== 0) out.push(coupler(A, 0));
      if (L !== 0) out.push(coupler(A, L));
    }
  } else if (sameLine) {
  } else if (a === A) {
    if (l !== 0) out.push(coupler(a, l));
    if (L !== 0) out.push(coupler(A, L));
  } else {
    if (l !== 0) out.push(coupler(a, l));
    out.push(coupler(a, 0));
    out.push(coupler(A, 0));
    if (L !== 0) out.push(coupler(A, L));
  }
  for (const c of Array.isArray(segmentCouplers) ? segmentCouplers : []) {
    if (Number.isInteger(c?.ia) && c.ia !== target && c.ia !== source && Array.isArray(c.members) && c.members.includes(target) !== c.members.includes(source) && !out.includes(c.ia)) {
      if (c.members.includes(source)) out.unshift(c.ia); else out.push(c.ia);
    }
  }
  return out.filter((x) => x !== 0 && (backbone || x !== skip) && x !== target);
}

export function effectiveApdu({ interface: iface = null, device = null, couplers = [], pathKnown = true, deviceFixed = false, maxWay = ETS_MAX_COMMUNICATION_APDU } = {}) {
  maxWay = wayCap(maxWay);
  const unknown = [];
  const way = [];
  const parts = [];
  const take = (name, v, fixed = false, address = null) => {
    const n = normalizeApdu(v);
    const value = n !== null ? n : fixed ? APDU_STD : null;
    if (value !== null) { way.push(value); parts.push({ value, kind: name, ...(address && { address }) }); }
    else if (!unknown.includes(name)) unknown.push(name);
  };
  take('interface', iface);
  if (pathKnown) for (const c of couplers) take('coupler', c.apdu, FIXED_STD.has(c.reason), c.address ?? null);
  else unknown.push('path');
  const wayMax = Math.min(maxWay, ...way);
  const dev = normalizeApdu(device);
  if (dev === null && !deviceFixed) unknown.push('device');
  if (deviceFixed) parts.push({ value: APDU_STD, kind: 'device' });
  else if (dev !== null) parts.push({ value: dev, kind: 'device' });
  const limit = deviceFixed ? APDU_STD : Math.min(dev ?? maxWay, wayMax);
  const wayKnown = !unknown.some((x) => x !== 'device');
  const hit = parts.length ? parts.find((p) => p.value === Math.min(...parts.map((q) => q.value))) : null;
  const limiter = hit && hit.value <= limit && hit.value < maxWay ? { kind: hit.kind, ...(hit.address && { address: hit.address }) } : null;
  return { device: dev, interface: normalizeApdu(iface), way: wayMax, wayKnown, limit, probe: unknown.length > 0 && limit > APDU_STD, unknown, limiter };
}

export function apduSource(a) {
  if (!a) return 'reported';
  if (a.probe) return 'probed';
  const lim = a.limiter?.kind === 'coupler' ? (Array.isArray(a.couplers) ? a.couplers : []).find((c) => String(c?.address) === String(a.limiter.address)) : null;
  if (lim?.source === 'knxprod' || (a.limiter?.kind === 'interface' && a.interfaceVia === 'knxprod')) return 'knxprod';
  if (lim && normalizeApdu(lim.apdu) === null && FIXED_STD.has(lim.reason) && a.used === APDU_STD) return 'standard';
  return normalizeApdu(a.device) === null && a.used === APDU_STD ? 'standard' : 'reported';
}

export function apduRecord(a, at = null) {
  const n = (v) => normalizeApdu(v);
  if (!a || (a.used != null && n(a.used) === null)) return null;
  if ((n(a.used) === null && n(a.device) === null && n(a.interface) === null && !(a.wayKnown === true && n(a.way) !== null))) return null;
  const kind = a.limiter?.kind;
  const limiter = kind === 'interface' || kind === 'device' || (kind === 'coupler' && /^\d{1,2}\.\d{1,2}\.\d{1,3}$/.test(String(a.limiter.address))) ? { kind, ...(kind === 'coupler' && { address: String(a.limiter.address) }) } : null;
  const source = apduSource(a);
  const via = a.interfaceVia === 'mgmt' || a.interfaceVia === 'feature' || a.interfaceVia === 'dib' || a.interfaceVia === 'ip' || a.interfaceVia === 'usb' || a.interfaceVia === 'knxprod' ? a.interfaceVia : null;
  const couplers = (Array.isArray(a.couplers) ? a.couplers : []).filter((c) => /^\d{1,2}\.\d{1,2}\.\d{1,3}$/.test(String(c?.address))).slice(0, 8)
    .map((c) => ({ address: String(c.address), apdu: n(c.apdu), source: c.source === 'knxprod' ? 'knxprod' : c.source === 'standard' ? 'standard' : n(c.apdu) === null ? null : 'reported', ...(c.ignored === true && { ignored: true }) }));
  const interfaceAddress = /^\d{1,2}\.\d{1,2}\.\d{1,3}$/.test(String(a.interfaceAddress)) ? String(a.interfaceAddress) : null;
  const cap = n(a.cap);
  return { device: n(a.device), ...(a.deviceVia === 'coupler' && n(a.device) !== null && { deviceVia: 'coupler' }), interface: n(a.interface), interfaceVia: via, ...(interfaceAddress && { interfaceAddress }), ...(cap && { cap }), couplers, way: n(a.way) ?? APDU_STD, wayKnown: a.wayKnown !== false, limiter, used: n(a.used), source, ...(at && { at }) };
}

export function etsApduFields(rec, { anySource = false } = {}) {
  if (!rec || (!anySource && rec.source !== 'reported' && rec.source !== 'probed')) return {};
  const out = {};
  const device = normalizeApdu(rec.device);
  const used = normalizeApdu(rec.used);
  if (device !== null) out.ReadMaxAPDULength = String(device);
  if (rec.wayKnown === true && normalizeApdu(rec.way) !== null && rec.limiter?.kind !== 'interface' && rec.interfaceVia !== 'knxprod') out.ReadMaxRoutingAPDULength = String(rec.way);
  if (used !== null) out.LastUsedAPDULength = String(used);
  return out;
}

export function apduOfAttrs(attrs) {
  const num = (k) => { const v = attrs?.[k]; return typeof v === 'string' && /^\d{1,3}$/.test(v) ? normalizeApdu(Number(v)) : null; };
  const device = num('ReadMaxAPDULength');
  const way = num('ReadMaxRoutingAPDULength');
  const used = num('LastUsedAPDULength');
  if (device === null && way === null && used === null) return null;
  return { device, interface: null, interfaceVia: null, couplers: [], way: way ?? APDU_STD, wayKnown: way !== null, limiter: null, used, source: 'file' };
}

export function routerApduOfAttrs(attrs) {
  const v = attrs?.ReadMaxRoutingAPDULength;
  const n = typeof v === 'string' && /^\d{1,3}$/.test(v) ? normalizeApdu(Number(v)) : null;
  return n === null ? null : { value: n, source: 'file' };
}

export function routerApduField(rec) {
  return rec?.source === 'reported' && normalizeApdu(rec.value) !== null ? String(rec.value) : null;
}

export const ETS_MAX_COMMUNICATION_APDU = 239;
export const wayCap = (v) => normalizeApdu(v) ?? ETS_MAX_COMMUNICATION_APDU;
export const ETS_FALLBACK_APDU = 40;

export function etsFallbackApdu(used, { secure = false } = {}) {
  if (!Number.isInteger(used) || used <= APDU_STD) return null;
  const fb = used > ETS_FALLBACK_APDU ? ETS_FALLBACK_APDU : APDU_STD;
  return secure && fb < SECURE_APDU_MIN ? null : fb;
}

export const etsInterfaceApdu = (iface, routing) => (routing === true ? (normalizeApdu(iface) ?? APDU_MAX) : normalizeApdu(iface));

export function etsNegotiate({ interface: iface = null, routing = false, device = null, couplers = [], pathKnown = true, maxWay = ETS_MAX_COMMUNICATION_APDU } = {}) {
  const ifc = etsInterfaceApdu(iface, routing);
  const dev = normalizeApdu(device) ?? APDU_STD;
  const parts = pathKnown ? couplers.filter((c) => c?.ignored !== true).map((c) => normalizeApdu(c.apdu) ?? (FIXED_STD.has(c.reason) ? APDU_STD : null)) : [null];
  const wayKnown = ifc !== null && parts.every((v) => v !== null);
  if (!wayKnown) return { used: APDU_STD, restrictedBy: 'ByCommunicationPath', wayKnown: false };
  const start = Math.min(ifc, dev);
  const path = Math.min(wayCap(maxWay), ...parts);
  if (path < start) return { used: Math.max(APDU_STD, path), restrictedBy: 'ByCommunicationPath', wayKnown };
  return { used: start, restrictedBy: dev < ifc ? 'ByTargetDevice' : 'ByInterface', wayKnown };
}

export function createApduCache({ ttlMs = 15 * 60 * 1000, now = () => Date.now() } = {}) {
  const map = new Map();
  return {
    get(key) {
      const e = map.get(key);
      if (!e) return undefined;
      if (now() - e.at > ttlMs) { map.delete(key); return undefined; }
      return e.value;
    },
    set(key, value) { map.set(key, { value, at: now() }); return value; },
    forget(key) { map.delete(key); },
    get size() { return map.size; },
  };
}

export function createBlockSizer({ apdu = APDU_STD, ext = false } = {}) {
  let cur = normalizeApdu(apdu) ?? APDU_STD;
  let extLow = !!ext;
  let reduced = false;
  let good = false;
  const std = readLimits(APDU_STD);
  return {
    apdu: () => cur,
    shrunk: () => reduced,
    confirmed: () => reduced && good,
    proven: () => good,
    next(address, want) {
      const lim = readLimits(cur);
      if (address > 0xffff) return { ext: true, n: Math.max(1, Math.min(want, lim.memx)) };
      if (extLow && lim.memx > lim.mem) return { ext: true, n: Math.max(1, Math.min(want, lim.memx)) };
      return { ext: false, n: Math.max(1, Math.min(want, lim.mem, 0x10000 - address)) };
    },
    ok() { good = true; },
    fail({ ext: wasExt, n, address }) {
      if (wasExt && address <= 0xffff && extLow) { extLow = false; return true; }
      const base = wasExt ? std.memx : std.mem;
      if (n <= base || cur <= APDU_STD) return false;
      cur = cur > APDU_FALLBACK ? APDU_FALLBACK : APDU_STD;
      reduced = true;
      good = false;
      return true;
    },
  };
}

export function apduInfo({ eff, couplers = [], used, adapted = false }) {
  return { device: eff.device, interface: eff.interface, way: eff.way, wayKnown: eff.wayKnown, limit: eff.limit, probe: eff.probe, used, adapted, couplers };
}
