import { expand } from './logic.js';
import { buildChannels } from './model.js';
import { visibleComs } from './upgrade.js';
import { dptParse } from './dpt-spec.js';

export function channelRef(model, id) {
  const pre = `${model.id}_`;
  return typeof id === 'string' && id.startsWith(pre) ? id.slice(pre.length) : id;
}

function findChannelNode(model, values, id, nodes = model.dynamic) {
  for (const n of expand(nodes, values)) {
    if (n.t === 'ch' && n.id === id) return n;
    if (n.children) { const f = findChannelNode(model, values, id, n.children); if (f) return f; }
  }
  return null;
}

export function modelChannels(model, values) {
  return buildChannels(model, values).map((c) => {
    const node = findChannelNode(model, values, c.id);
    const coms = node ? [...visibleComs(model, values, node.children)].map(([key, v]) => ({ com: key.replace(/^_/, ''), object: v.com })) : [];
    return { channel: channelRef(model, c.id), id: c.id, number: c.number, title: c.title, coms };
  });
}

export function dptMain(dpt) {
  return dptParse(String(dpt ?? '').trim().split(/\s+/)[0])?.[0] ?? null;
}

export function sizeFits(ga, com) {
  return !Number.isFinite(ga?.bits) || !Number.isFinite(com?.bits) || ga.bits === com.bits;
}

export function proposeLinks(gas, coms, linked = new Map()) {
  const used = new Set();
  const free = (c) => !used.has(c.com);
  const pick = (ga) => {
    const have = linked.get(ga.ga) ?? new Set();
    const ok = (c) => free(c) && !have.has(c.com) && sizeFits(ga, c);
    const same = coms.find((c) => ok(c) && ga.dpt && c.dpt && c.dpt === ga.dpt);
    const main = same ?? coms.find((c) => ok(c) && dptMain(ga.dpt) !== null && dptMain(c.dpt) === dptMain(ga.dpt));
    return main ?? null;
  };
  return gas.map((g) => {
    const c = pick(g);
    if (c) used.add(c.com);
    return { ga: g.ga, com: c?.com ?? null };
  });
}
