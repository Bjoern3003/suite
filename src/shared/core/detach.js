import { flat } from './xml.js';

export const flatString = (s) => (s.length < 13 ? s : flat(s));

export function detachStrings(value, { pool = null, done = null } = {}) {
  const copy = (s) => {
    if (s.length < 13) return s;
    if (!pool) return flat(s);
    let c = pool.get(s);
    if (c === undefined) { c = flat(s); pool.set(c, c); }
    return c;
  };
  const visit = (v) => {
    if (typeof v === 'string') return copy(v);
    if (v === null || typeof v !== 'object') return v;
    if (done?.has(v)) return v;
    done?.add(v);
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) { const x = v[i]; if (typeof x === 'string') { if (x.length >= 13) v[i] = copy(x); } else if (x !== null && typeof x === 'object') visit(x); }
    } else if (v instanceof Set) {
      const old = [...v];
      v.clear();
      for (const x of old) v.add(typeof x === 'string' ? copy(x) : visit(x));
    } else if (v instanceof Map) {
      const old = [...v];
      v.clear();
      for (const [k, x] of old) v.set(typeof k === 'string' ? copy(k) : visit(k), typeof x === 'string' ? copy(x) : visit(x));
    } else {
      const proto = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) return v;
      if (Object.isFrozen(v)) return v;
      for (const k of Object.keys(v)) { const x = v[k]; if (typeof x === 'string') { if (x.length >= 13) v[k] = copy(x); } else if (x !== null && typeof x === 'object') visit(x); }
    }
    return v;
  };
  return visit(value);
}
