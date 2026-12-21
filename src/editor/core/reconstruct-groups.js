import { GA_LEVELS, gaStyleOf, gaNumber, walkGa, allGaIds } from '../../shared/core/group-addresses.js';
import { isFree, insertGa, FREE_NAMES } from '../../shared/core/group-free.js';

const KEEP = (s) => s;
const byAddress = (list) => list.sort((x, y) => x.address - y.address);

export function gaIndex(tree) {
  const out = new Map();
  walkGa(tree, (node, level, main, middle) => {
    if (level !== 'ga') return;
    out.set(isFree(tree) ? node.address : gaNumber(main, middle, node), { id: node.id, node });
  });
  return out;
}

function freeHolder(tree, n) {
  let holder = null;
  let list = tree.ranges ?? [];
  for (;;) {
    const hit = list.find((r) => n >= r.start && n <= r.end);
    if (!hit) return holder;
    holder = hit;
    list = hit.ranges ?? [];
  }
}

export function ensureGroupAddresses(tree, numbers, { newId, t = KEEP } = {}) {
  const have = gaIndex(tree);
  const used = allGaIds(tree);
  const fresh = () => { let id; do id = newId(); while (used.has(id)); used.add(id); return id; };
  const ids = new Map();
  const created = [];
  const createdIds = [];
  const skipped = [];
  const style = gaStyleOf(tree);
  for (const n of [...new Set(numbers)].sort((a, b) => a - b)) {
    if (!Number.isInteger(n) || n < 0 || n > 0xffff) { skipped.push({ address: n, code: 'invalid' }); continue; }
    if (have.has(n)) { ids.set(n, have.get(n).id); continue; }
    if (n === 0) { skipped.push({ address: n, code: 'zero' }); continue; }
    let node;
    if (style === 'Free') {
      const holder = freeHolder(tree, n);
      if (!holder) { skipped.push({ address: n, code: 'noRange' }); continue; }
      node = { id: fresh(), name: t(FREE_NAMES.ga), address: n };
      try { insertGa(tree, holder, node); } catch { used.delete(node.id); skipped.push({ address: n, code: 'noRange' }); continue; }
    } else {
      const mainAddr = n >> 11;
      let main = tree.mains.find((m) => m.address === mainAddr);
      if (!main) {
        main = { id: fresh(), address: mainAddr, name: t(GA_LEVELS.main.defaultName), middles: [], ...(style === 'TwoLevel' ? { addresses: [] } : {}) };
        tree.mains.push(main);
        createdIds.push(main.id);
        byAddress(tree.mains);
      }
      let list;
      let sub;
      if (style === 'TwoLevel') {
        list = main.addresses ??= [];
        sub = n & 0x7ff;
      } else {
        const midAddr = (n >> 8) & 7;
        let mid = main.middles.find((m) => m.address === midAddr);
        if (!mid) {
          mid = { id: fresh(), address: midAddr, name: t(GA_LEVELS.middle.defaultName), addresses: [] };
          main.middles.push(mid);
          createdIds.push(mid.id);
          byAddress(main.middles);
        }
        list = mid.addresses;
        sub = n & 0xff;
      }
      node = { id: fresh(), address: sub, name: t(GA_LEVELS.ga.defaultName) };
      list.push(node);
      byAddress(list);
    }
    ids.set(n, node.id);
    created.push(n);
    createdIds.push(node.id);
  }
  return { ids, created, createdIds, skipped };
}

export function linkPlan(links, ids, comKeyOf) {
  const entries = [];
  const unknown = [];
  for (const l of links ?? []) {
    const com = comKeyOf(l.asap);
    if (!com) { unknown.push(l.asap); continue; }
    const gas = l.gas.map((g) => ids.get(g)).filter(Boolean);
    if (!gas.length) continue;
    entries.push({ com, asap: l.asap, gas, send: l.send !== null && ids.has(l.send) ? ids.get(l.send) : null });
  }
  return { entries, unknown };
}
