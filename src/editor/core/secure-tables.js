import { iaNumber } from './device-tables.js';

const KEY_BYTES = 16;
const hex = (bytes) => [...bytes].map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join('');

export function keyBytes(key) {
  let b = null;
  if (key instanceof Uint8Array || Array.isArray(key)) b = Uint8Array.from(key);
  else if (typeof key === 'string' && /^[0-9a-fA-F]{32}$/.test(key)) b = Uint8Array.from(key.match(/../g).map((x) => parseInt(x, 16)));
  else if (typeof key === 'string' && /^[A-Za-z0-9+/]{22}==$/.test(key)) b = Uint8Array.from(atob(key), (c) => c.charCodeAt(0));
  return b && b.length === KEY_BYTES ? b : null;
}

const u16 = (n) => [(n >> 8) & 0xff, n & 0xff];
const u48 = (n) => { const out = []; let v = Number.isInteger(n) && n > 0 ? n : 0; for (let i = 0; i < 6; i++) { out.unshift(v % 256); v = Math.floor(v / 256); } return out; };

function table(elements) {
  const bytes = new Uint8Array(elements.reduce((n, e) => n + e.length, 0));
  let at = 0;
  for (const e of elements) { bytes.set(e, at); at += e.length; }
  return { elements, bytes, count: elements.length };
}

export function secureTablesOfDevice({ links = [], gas = [], groupObjectCount = 0, secureIn = () => false, keyOf, sendersOf = () => [], proxyGas = [] } = {}) {
  const issues = [];
  const flags = new Uint8Array(Math.max(0, groupObjectCount));
  const secureGas = new Set();
  for (const l of links) {
    const keyed = l.gas.filter((g) => secureIn(g));
    if (!keyed.length) continue;
    if (!Number.isInteger(l.asap) || l.asap < 1 || l.asap > flags.length) { issues.push({ code: 'asapRange', com: l.com ?? null, asap: l.asap }); continue; }
    flags[l.asap - 1] = 0x03;
    for (const g of keyed) secureGas.add(g);
  }
  const keys = [];
  for (const g of [...secureGas].sort((a, b) => a - b)) {
    const tsap = gas.indexOf(g) + 1;
    if (!tsap) { issues.push({ code: 'gaNotInTable', ga: g }); continue; }
    const raw = keyOf(g);
    if (raw === null || raw === undefined) { issues.push({ code: 'keyMissing', ga: g }); continue; }
    const key = keyBytes(raw);
    if (!key) { issues.push({ code: 'keyInvalid', ga: g }); continue; }
    keys.push({ tsap, element: Uint8Array.from([...u16(tsap), ...key]) });
  }
  keys.sort((a, b) => a.tsap - b.tsap);
  const senders = new Set();
  for (const k of keys) {
    const ga = gas[k.tsap - 1];
    for (const s of sendersOf(ga) ?? []) {
      const ia = iaNumber(s);
      if (ia === null) issues.push({ code: 'senderInvalid', ga }); else senders.add(ia);
    }
  }
  for (const g of proxyGas) {
    for (const sd of sendersOf(g) ?? []) {
      const ia = iaNumber(sd);
      if (ia === null) issues.push({ code: 'senderInvalid', ga: g }); else senders.add(ia);
    }
  }
  const individualAddresses = table([...senders].sort((a, b) => a - b).map((ia) => Uint8Array.from([...u16(ia), ...u48(0)])));
  const goFlags = { bytes: flags, count: flags.length };
  const groupKeys = table(keys.map((k) => k.element));
  return { active: keys.length > 0, groupKeys, individualAddresses, goFlags, issues };
}

export function mayTransmit(f) {
  const noFlags = f && f.t === undefined && f.r === undefined && f.i === undefined;
  return !f || (f.c !== false && (f.t === true || f.r === true || f.i === true || noFlags));
}

export function groupSendRank(rows = []) {
  for (const r of rows) {
    if (!r?.send) continue;
    const f = r.flags;
    if (f && f.c !== false && f.t === true) return 0;
  }
  return 1;
}

export function sendersOfProject({ devices = [], ga, security = 'auto', exceptDevice = null, inDomain = () => true } = {}) {
  if (security === 'off') return [];
  const out = new Set();
  for (const d of devices) {
    const base = iaNumber(d.address);
    if (base === null || !inDomain(d.address)) continue;
    if (d.secure !== false && d.id !== exceptDevice && Object.entries(d.links ?? {}).some(([com, list]) => Array.isArray(list) && list[0] === ga && mayTransmit(d.flags?.[com]))) out.add(base);
    for (const t of d.tunnels ?? []) {
      if (t.secureGroups !== false && (t.groups ?? []).includes(ga)) out.add(Number.isInteger(t.address) ? (base & 0xff00) | t.address : base);
    }
  }
  return [...out].sort((a, b) => a - b);
}

const origin = { kind: 'secure' };
const SECURITY_OBJECT = 17;
const lsm = (op) => ({ op, ObjType: SECURITY_OBJECT, origin, target: { objectType: SECURITY_OBJECT, occurrence: 0 } });
const prop = (PropId, extra) => ({ op: 'WriteProp', ObjType: SECURITY_OBJECT, PropId, Verify: true, ...extra, origin, object: { type: SECURITY_OBJECT, occurrence: 0 }, dataFrom: 'inline' });

export function secureLoadSteps(tables) {
  const load = [lsm('Load'), prop(54, { StartElement: 0, InlineData: '0000' })];
  const ia = tables.individualAddresses;
  if (ia.count) load.push(prop(54, { StartElement: 1, Count: ia.count, InlineData: hex(ia.bytes) }));
  if (tables.groupKeys.count) load.push(prop(53, { StartElement: 1, Count: tables.groupKeys.count, InlineData: hex(tables.groupKeys.bytes) }));
  if (tables.goFlags.count) load.push(prop(61, { StartElement: 1, Count: tables.goFlags.count, InlineData: hex(tables.goFlags.bytes) }));
  load.push(lsm('LoadCompleted'));
  return { unload: lsm('Unload'), load };
}

export function withSecureSteps(steps, tables) {
  const list = [...steps];
  if (list.some((s) => s.ObjType === SECURITY_OBJECT && ['Unload', 'Load', 'LoadCompleted'].includes(s.op))) return list;
  const firstLoad = list.findIndex((s) => s.op === 'Load');
  if (firstLoad < 0) return list;
  let lastUnload = -1;
  for (let i = 0; i < firstLoad; i++) if (list[i].op === 'Unload') lastUnload = i;
  const end = list.findIndex((s, i) => i > firstLoad && (s.op === 'LoadCompleted' || (s.op === 'WriteProp' && s.PropId === 13)));
  if (lastUnload < 0 || end < 0) return list;
  const { unload, load } = secureLoadSteps(tables);
  return [...list.slice(0, lastUnload + 1), unload, ...list.slice(lastUnload + 1, end), ...load, ...list.slice(end)];
}
