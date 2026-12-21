import { isFree } from '../core/group-free.js';
import { gaOf } from '../core/group-addresses.js';

const THROTTLE_MS = 200;

export function comSignature({ links, coms, tree }) {
  const keys = Object.keys(links ?? {}).filter((k) => (links[k] ?? []).length).sort();
  const want = new Set();
  for (const k of keys) for (const id of links[k]) want.add(id);
  const info = new Map();
  const put = (g, text, path) => { if (want.has(g.id) && !info.has(g.id)) info.set(g.id, `${text}|${g.name ?? ''}|${g.dpt ?? ''}|${path}`); };
  if (isFree(tree)) {
    for (const id of want) { const g = gaOf(tree, id); if (g?.level === 'ga') info.set(id, `${g.text}|${g.node?.name ?? ''}|${g.node?.dpt ?? ''}|${(g.chain ?? []).map((r) => r.name ?? '').join('/')}`); }
  } else {
    for (const m of tree?.mains ?? []) {
      for (const mi of m.middles ?? []) for (const g of mi.addresses ?? []) put(g, `${m.address}/${mi.address}/${g.address}`, `${m.name ?? ''}/${mi.name ?? ''}`);
      for (const g of m.addresses ?? []) put(g, `${m.address}/${g.address}`, `${m.name ?? ''}/`);
    }
  }
  return JSON.stringify([keys.map((k) => [k, links[k].map((id) => [id, info.get(id) ?? null])]), coms ?? null]);
}

export function createComWatch({ signature, hidden = () => false, throttleMs = THROTTLE_MS }) {
  const subs = new Set();
  let base = null;
  let timer = null;
  function compare() {
    timer = null;
    if (!subs.size || hidden()) return;
    let now;
    try { now = signature(); } catch { return; }
    if (now === null) return;
    if (base === null) { base = now; return; }
    if (now === base) return;
    base = now;
    for (const fn of [...subs]) { try { fn(); } catch (e) { console.error(e); } }
  }
  return {
    onChange(fn) {
      if (typeof fn !== 'function') return () => {};
      if (!subs.size) { try { base = signature(); } catch { base = null; } }
      subs.add(fn);
      return () => { subs.delete(fn); if (!subs.size && timer) { clearTimeout(timer); timer = null; } };
    },
    notify() {
      if (!subs.size || timer || hidden()) return;
      timer = setTimeout(compare, throttleMs);
    },
  };
}
