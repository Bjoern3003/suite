import { setAssignHistory } from './logic.js';

export const ABSENT = Symbol('kein Wert');
export const valueAt = (values, ref) => (Object.hasOwn(values, ref) ? values[ref] : ABSENT);
export const putValue = (values, ref, v) => { if (v === ABSENT) delete values[ref]; else values[ref] = v; };

export function overlayValues(values, { start = new Map(), history } = {}) {
  const set = new Map();
  const seen = new Map();
  const at = (ref) => {
    if (set.has(ref)) return set.get(ref);
    if (start.has(ref)) { const w = start.get(ref); if (!seen.has(ref)) seen.set(ref, w); return w; }
    const v = valueAt(values, ref);
    if (!seen.has(ref)) seen.set(ref, v);
    return v;
  };
  const isRef = (k) => typeof k === 'string';
  const proxy = new Proxy({}, {
    get(own, k) {
      if (!isRef(k)) return own[k];
      const v = at(k);
      return v === ABSENT ? Object.prototype[k] : v;
    },
    set(own, k, v) { if (isRef(k)) set.set(k, v); else own[k] = v; return true; },
    has: (own, k) => (isRef(k) ? at(k) !== ABSENT : k in own),
    deleteProperty(own, k) { if (isRef(k)) set.set(k, ABSENT); else delete own[k]; return true; },
    ownKeys: (own) => [...new Set([...Object.keys(values), ...start.keys(), ...set.keys()])].filter((r) => at(r) !== ABSENT).concat(Reflect.ownKeys(own)),
    getOwnPropertyDescriptor(own, k) {
      if (!isRef(k)) return Reflect.getOwnPropertyDescriptor(own, k);
      const v = at(k);
      return v === ABSENT ? undefined : { value: v, writable: true, enumerable: true, configurable: true };
    },
  });
  setAssignHistory(proxy, history);
  return { values: proxy, set, seen };
}

export function stillValid(values, seen, except = null) {
  for (const [ref, v] of seen) if (!except?.has(ref) && valueAt(values, ref) !== v) return false;
  return true;
}
