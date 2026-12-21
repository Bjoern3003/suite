
const u16 = (n) => [(n >> 8) & 0xff, n & 0xff];

export function createIpObject({ getIa, setIa, touch, services = {}, storedByte = null }) {
  const store = new Map();
  const resets = new Map();
  const cur = { ip: [0, 0, 0, 0], mask: [0, 0, 0, 0], gateway: [0, 0, 0, 0], mac: [0, 0, 0, 0, 0, 0] };

  let secure = false;
  const capabilities = () => (services.deviceManagement ? 1 : 0) | (services.tunnelling ? 2 : 0) | (services.routing ? 4 : 0) | (secure ? 0x40 : 0);
  const methodBits = () => storedByte?.(55) ?? store.get([...store.keys()].find((k) => k.endsWith(':55')))?.[0] ?? 4;

  const counters = { overflowToIp: 0, overflowToKnx: 0, transmitToIp: 0 };
  const COUNTER_MAX = { 2: 0xffff, 4: 0xffffffff };
  const be = (n, size) => Uint8Array.from({ length: size }, (_, i) => Math.floor(n / 2 ** (8 * (size - 1 - i))) & 0xff);

  function bindProp(o, spec, p) {
    const key = `${o.index}:${spec.pid}`;
    if (spec.counter) {
      p.get = () => be(Math.min(counters[spec.counter] ?? 0, COUNTER_MAX[spec.size]), spec.size);
      p.count = () => 1;
      return p;
    }
    switch (spec.kind) {
      case 'ipConst': { const v = () => Uint8Array.from(typeof spec.value === 'function' ? spec.value({ capabilities }) : spec.value); p.get = v; p.count = () => 1; return p; }
      case 'ipBytes': {
        const fresh = () => Uint8Array.from({ length: spec.size * spec.max }, (_, i) => spec.init?.[i % spec.size] ?? 0);
        const bytes = store.get(key) ?? fresh();
        store.set(key, bytes);
        resets.set(key, () => bytes.set(fresh()));
        p.count = () => spec.max;
        p.get = () => bytes;
        p.set = (b, start) => { bytes.set(b, (start - 1) * spec.size); touch(); return true; };
        return p;
      }
      case 'ipArray': {
        const arr = store.get(key) ?? { n: 0, bytes: new Uint8Array(spec.size * spec.max) };
        store.set(key, arr);
        resets.set(key, () => { arr.n = 0; arr.bytes.fill(0); });
        p.count = () => arr.n;
        p.get = () => arr.bytes;
        p.set = (b, start) => { arr.bytes.set(b, (start - 1) * spec.size); arr.n = Math.max(arr.n, start - 1 + b.length / spec.size); touch(); return true; };
        p.setLength = (n) => { if (n > spec.max) return false; arr.n = n; arr.bytes.fill(0, n * spec.size); touch(); return true; };
        return p;
      }
      case 'ipIa':
        p.get = () => Uint8Array.from(u16(getIa()));
        p.set = (b) => setIa((b[0] << 8) | b[1]) !== false;
        return p;
      case 'ipMethod': {
        p.get = () => { const m = methodBits(); return Uint8Array.from([m ? m & -m : 1]); };
        return p;
      }
      case 'ipCurrent': p.get = () => Uint8Array.from(cur[spec.field]); return p;
      case 'ipMac': p.get = () => Uint8Array.from(cur.mac); return p;
      default: return null;
    }
  }

  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  function exportState() {
    const props = {};
    for (const [k, v] of store) props[k] = v instanceof Uint8Array ? { bytes: Uint8Array.from(v) } : { n: v.n, bytes: Uint8Array.from(v.bytes) };
    return { props };
  }
  function restoreState(d, { dryRun = false } = {}) {
    if (!isObj(d) || !isObj(d.props)) throw new TypeError('IP-Objekt-Zustand: ungültige Werte');
    const got = Object.keys(d.props).sort();
    if (got.some((k) => !store.has(k))) throw new RangeError(`IP-Objekt-Zustand: Eigenschaften ${got.join(',')} statt ${[...store.keys()].sort().join(',')}`);
    for (const [k, v] of store) {
      const e = d.props[k];
      if (e === undefined) continue;
      const bytes = v instanceof Uint8Array ? v : v.bytes;
      if (!(e?.bytes instanceof Uint8Array) || e.bytes.length !== bytes.length || (!(v instanceof Uint8Array) && !Number.isInteger(e.n))) throw new RangeError(`IP-Objekt-Zustand: Eigenschaft ${k} passt nicht`);
    }
    if (dryRun) return;
    for (const [k, v] of store) {
      const e = d.props[k];
      if (e === undefined) continue;
      if (v instanceof Uint8Array) v.set(e.bytes); else { v.bytes.set(e.bytes); v.n = e.n; }
    }
  }
  function factoryNew() { for (const reset of resets.values()) reset(); for (const k of Object.keys(counters)) counters[k] = 0; }

  const find = (pid, pred) => [...store].find(([k, v]) => k.endsWith(`:${pid}`) && pred(v))?.[1];
  const helpers = {
    counters: () => ({ ...counters }),
    count: (name) => { if (name in counters) counters[name]++; },
    friendlyName: () => {
      const e = find(76, (v) => v instanceof Uint8Array);
      if (!e) return null;
      const end = e.indexOf(0);
      return String.fromCharCode(...e.subarray(0, end < 0 ? e.length : end)).trim() || null;
    },
    additionalAddresses: () => { const e = find(53, (v) => !(v instanceof Uint8Array)); return e ? Array.from({ length: e.n }, (_, i) => (e.bytes[2 * i] << 8) | e.bytes[2 * i + 1]) : []; },
    stored: (pid) => { const e = find(pid, (v) => v instanceof Uint8Array); return e ? Uint8Array.from(e) : undefined; },
    current: () => { const m = methodBits(); return { method: m ? m & -m : 1, ip: [...cur.ip], mask: [...cur.mask], gateway: [...cur.gateway] }; },
    setCurrent({ ip, mask, gateway } = {}) { if (ip) cur.ip = [...ip]; if (mask) cur.mask = [...mask]; if (gateway) cur.gateway = [...gateway]; },
    setMac(bytes) { cur.mac = [...bytes]; },
    state() {
      const addr = (pid) => { const b = find(pid, (v) => v instanceof Uint8Array); return b ? [...b.subarray(0, 4)].join('.') : null; };
      return { method: methodBits(), ip: addr(60), mask: addr(61), gateway: addr(62), multicast: addr(66), ttl: find(67, (v) => v instanceof Uint8Array)?.[0] ?? null, friendlyName: helpers.friendlyName(), additional: helpers.additionalAddresses() };
    },
  };
  return { bindProp, exportState, restoreState, factoryNew, helpers, hasState: () => store.size > 0, setSecure: (on) => { secure = !!on; } };
}
