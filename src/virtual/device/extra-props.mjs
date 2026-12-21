import { PDT } from './profiles.mjs';

const pdtOf = (size) => (size === 1 ? 'UNSIGNED_CHAR' : size === 2 ? 'UNSIGNED_INT' : size === 4 ? 'UNSIGNED_LONG' : `GENERIC_${String(size).padStart(2, '0')}`);

export function createExtraProps({ objects, touch }) {
  const store = new Map();
  const resets = new Map();
  const typeProp = (type) => ({ spec: { pid: 1, kind: 'const', pdt: 'UNSIGNED_INT', read: 3, write: null }, pid: 1, size: 2, max: 1, count: () => 1, get: () => Uint8Array.from([type >> 8, type & 0xff]), set: null, control: null });
  function objectOf(x) {
    if (x.objIdx !== undefined) return (objects[x.objIdx] ??= { index: x.objIdx, type: 0xffff, props: new Map([[1, typeProp(0xffff)]]) });
    const same = objects.filter((o) => o && o.type === x.objType);
    const want = x.occurrence ?? 0;
    while (same.length <= want) {
      const index = Math.max(objects.length, 1);
      same.push(objects[index] = { index, type: x.objType, props: new Map([[1, typeProp(x.objType)]]) });
    }
    return same[want];
  }
  function lsmProp(key) {
    const bytes = new Uint8Array(1);
    store.set(key, bytes);
    resets.set(key, () => { bytes[0] = 0; });
    const control = (b) => {
      const ev = b[0];
      if (ev === 0x01) bytes[0] = 2;
      else if (ev === 0x02 && bytes[0] === 2) bytes[0] = 1;
      else if (ev === 0x04) bytes[0] = 0;
      touch();
      return bytes[0];
    };
    return { spec: { pid: 5, kind: 'extra', pdt: 'CONTROL', size: 1, max: 1, read: 3, write: 2 }, pid: 5, size: 1, max: 1, count: () => 1, get: () => bytes, set: null, control };
  }
  function apply(list) {
    for (const x of list ?? []) if (x.objIdx !== undefined && x.op !== 'userMem' && (x.op === 'function' || x.size)) objectOf(x);
    for (const x of list ?? []) {
      if (x.op === 'userMem') continue;
      if (x.op === 'loadImage' && x.pid === 27) continue;
      if (x.op !== 'lsm' && !x.size && x.op !== 'loadImage') continue;
      const o = objectOf(x);
      if (o.props.has(x.pid)) continue;
      const key = `${o.index}:${x.pid}`;
      if (x.op === 'lsm') { o.props.set(5, lsmProp(key)); continue; }
      const size = x.size || 1;
      const max = Math.max(1, x.count);
      const fresh = () => { const b = new Uint8Array(size * max); if (x.data) { for (let i = 0; i < max; i++) b.set(x.data.subarray(0, size), i * size); const at = (x.dataStart ?? 0) * size; if (x.data.length > size && at + x.data.length <= b.length) b.set(x.data, at); } return b; };
      const bytes = fresh();
      store.set(key, bytes);
      resets.set(key, () => bytes.set(fresh()));
      const d = x.desc;
      const level = (v, std) => (Number.isInteger(v) && v >= 0 && v <= 3 ? v : std);
      const pdt = d?.pdt && PDT[d.pdt] !== undefined ? d.pdt : PDT[pdtOf(size)] !== undefined ? pdtOf(size) : 'UNSIGNED_CHAR';
      const spec = { pid: x.pid, kind: 'extra', pdt, size, max, read: d ? level(d.readAccess, 3) : 3, write: d?.writable === false ? null : d ? level(d.writeAccess, 2) : 2 };
      o.props.set(x.pid, { spec, pid: x.pid, size, max, count: () => max, get: () => bytes, set: spec.write === null ? null : (b, start) => { bytes.set(b, (start - 1) * size); touch(); return true; }, control: null });
    }
  }
  const hex = (b) => Array.from(b, (v) => v.toString(16).toUpperCase().padStart(2, '0')).join('');
  const unhex = (t) => Uint8Array.from({ length: t.length >> 1 }, (_, i) => parseInt(t.slice(i * 2, i * 2 + 2), 16));
  function register(key, bytes, reset) { store.set(key, bytes); resets.set(key, reset); }
  return {
    apply, register,
    get size() { return store.size; },
    exportState: () => Object.fromEntries([...store].map(([k, v]) => [k, hex(v)])),
    restoreState(d, { dryRun = false } = {}) {
      if (d === null || typeof d !== 'object' || Array.isArray(d)) throw new TypeError('Zustand der Zusatzeigenschaften: ungültige Werte');
      for (const [k, v] of Object.entries(d)) if (store.has(k) && (typeof v !== 'string' || /[^0-9a-f]/i.test(v) || v.length !== store.get(k).length * 2)) throw new RangeError(`Zustand der Zusatzeigenschaft ${k} passt nicht`);
      if (dryRun) return;
      for (const [k, v] of Object.entries(d)) if (store.has(k)) store.get(k).set(unhex(v));
    },
    factoryNew() { for (const r of resets.values()) r(); },
  };
}
