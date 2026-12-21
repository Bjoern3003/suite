
import { blockingFromEts, blockingToEts } from '../../shared/core/knxproj-rules.js';

export const ROUTER_OBJECT = 6;
export const PROXY_ENTRY_BYTES = 19;
export const KEY_BYTES = 16;
export const BLOCKING_MODES = ['auto', 'on', 'off'];
const FLAGS_AUTH_CONF = 0x03;
const SIDE_PRIMARY = 0x80;
const SIDE_SECONDARY = 0x40;
const LC_FORCE = { 52: '77', 53: '77', 54: '1F', 55: '1F' };

const origin = { kind: 'ets', what: 'securityProxy' };
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
const routerStep = (s) => (s.target?.objectType ?? s.object?.type ?? s.ObjType) === ROUTER_OBJECT;
const u16 = (n) => [(n >> 8) & 0xff, n & 0xff];

export { blockingFromEts, blockingToEts };

export function proxyEntriesOf(gas) {
  const out = new Map();
  for (const g of gas ?? []) {
    if (!Number.isInteger(g?.ga) || g.ga < 0 || g.ga > 0xffff || !!g.primary === !!g.secondary) continue;
    out.set(g.ga, { ga: g.ga, settings: (g.primary ? SIDE_PRIMARY : SIDE_SECONDARY) | FLAGS_AUTH_CONF });
  }
  return [...out.values()].sort((a, b) => a.ga - b.ga);
}

export function isolationBlocks(mode, entryCount) {
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return entryCount > 0;
}

export function proxyTableBytes(entries) {
  const sorted = [...entries].sort((a, b) => a.ga - b.ga);
  const out = new Uint8Array(sorted.length * PROXY_ENTRY_BYTES);
  sorted.forEach((e, i) => {
    out.set(u16(e.ga), i * PROXY_ENTRY_BYTES);
    if (e.key) out.set(e.key.subarray(0, KEY_BYTES), i * PROXY_ENTRY_BYTES + 2);
    out[i * PROXY_ENTRY_BYTES + 2 + KEY_BYTES] = e.settings;
  });
  return out;
}

const write = (occurrence, pid, data, { start = 1, count = 1, extra = {} } = {}) => ({
  op: 'WriteProp', ObjType: ROUTER_OBJECT, Occurrence: occurrence, PropId: pid, StartElement: start, Count: count, InlineData: hex(data), Verify: true, secureOnly: true,
  object: { type: ROUTER_OBJECT, occurrence }, dataFrom: 'inline', origin: { ...origin }, ...extra,
});

export function proxySteps({ entries, block, table = true, firewall = true }) {
  const steps = table ? [write(0, 81, Uint8Array.of(0, 0), { start: 0, count: 1 })] : [];
  if (table && entries.length) steps.push(write(0, 81, proxyTableBytes(entries), { count: entries.length, extra: { proxyTable: entries.map((e) => ({ ga: e.ga, settings: e.settings })) } }));
  const value = Uint8Array.of(block ? 0x00 : 0x01);
  if (firewall) for (const occ of [0, 1]) for (const pid of [80, 82]) steps.push(write(occ, pid, value));
  return steps;
}

export function forceProxyRouting(steps) {
  return steps.map((s) => (s.op === 'WriteProp' && routerStep(s) && s.InlineData !== undefined && LC_FORCE[s.PropId] && s.origin?.kind !== 'ets' ? { ...s, InlineData: LC_FORCE[s.PropId] } : s));
}

export function withSecurityProxySteps(steps, { entries, block, max, table = true }) {
  const list = Array.isArray(steps) ? steps : [];
  if (!(max > 0)) return { steps: list };
  if (table && entries.length > max) return { steps: list, overflow: { count: entries.length, max } };
  const firewall = !list.some((s) => s.op === 'WriteProp' && routerStep(s) && s.PropId === 80);
  const forced = table && (entries.length > 0 || block) ? forceProxyRouting(list) : list;
  const at = (() => {
    const lc = forced.findIndex((s) => s.op === 'LoadCompleted');
    if (lc >= 0) return lc;
    const last = (pred) => forced.map(pred).lastIndexOf(true);
    for (const pred of [(s) => s.op === 'Restart', (s) => s.op === 'MasterReset' && Number(s.EraseCode) === 1, (s) => s.op === 'Disconnect']) { const i = last(pred); if (i >= 0) return i; }
    return forced.length;
  })();
  return { steps: [...forced.slice(0, at), ...proxySteps({ entries, block, table, firewall }), ...forced.slice(at)] };
}

export const hasProxyTable = (steps) => (steps ?? []).some((s) => s.proxyTable);

export function fillProxyKeys(steps, keys) {
  const out = [];
  for (const s of steps) {
    if (!s.proxyTable) { out.push(s); continue; }
    const entries = [];
    for (const e of s.proxyTable) {
      const key = keys.get(e.ga);
      if (!(key instanceof Uint8Array) || key.length !== KEY_BYTES) return { missing: e.ga };
      entries.push({ ...e, key });
    }
    out.push({ ...s, InlineData: hex(proxyTableBytes(entries)) });
  }
  return { steps: out };
}
