import { buildChannelComTree } from './model.js';
import { comKey } from './group-addresses.js';
import { comRef, comName, comFunctionText } from './com-settings.js';
import { objectSizeBits } from './dpt-spec.js';

export function koEntriesOf(model, values, appId) {
  const root = buildChannelComTree(model, values, model.dynamic);
  const out = [];
  const levels = [];
  const levelOrd = [];
  let ord = 0;
  const add = (g, path) => {
    for (const it of g.items) {
      if (it.obj) {
        const o = it.obj;
        out.push({
          id: o.id, number: o.number, com: comKey(appId, o.oid) ?? o.oid, ref: comRef(appId, o.id),
          name: comName(model, values, o), fn: comFunctionText(model, values, o), bits: objectSizeBits(o.size), path, ord: ord++,
        });
      } else {
        const sub = it.group;
        const p = [...path, { key: sub.key, title: sub.title, kind: sub.kind, ...(sub.name ? { name: sub.name } : {}) }];
        levels.push(p); levelOrd.push(ord++); add(sub, p);
      }
    }
  };
  add(root, []);
  out.levels = levels;
  out.levelOrd = levelOrd;
  return out;
}

export function packKoEntries(entries) {
  const levels = entries.levels ?? [];
  const at = new Map(levels.map((p, i) => [p, i]));
  return {
    levels, levelOrd: entries.levelOrd ?? [],
    items: entries.map((e) => [e.id, e.number, e.com, e.ref, e.name, e.fn, e.bits, e.path?.length ? (at.get(e.path) ?? levels.findIndex((p) => p.length === e.path.length && p.every((x, i) => x.key === e.path[i].key))) : -1, e.ord]),
  };
}

export function unpackKoEntries(p) {
  const levels = p?.levels ?? [];
  const out = (p?.items ?? []).map(([id, number, com, ref, name, fn, bits, level, ord]) => ({ id, number, com, ref, name, fn, bits, path: level >= 0 ? levels[level] ?? [] : [], ord }));
  out.levels = levels;
  out.levelOrd = p?.levelOrd ?? [];
  return out;
}

export function firstEntryOfLevel(entries, levelKey, path = []) {
  const keys = path.length ? path.map((x) => x.key) : [levelKey];
  const at = keys.lastIndexOf(levelKey);
  const chain = at >= 0 ? keys.slice(0, at + 1) : keys;
  for (let i = chain.length - 1; i >= 0; i--) {
    const k = chain[i];
    let best = null;
    for (const e of entries ?? []) if (e.path?.some((x) => x.key === k) && (!best || e.number < best.number)) best = e;
    if (best) return best;
  }
  return null;
}
