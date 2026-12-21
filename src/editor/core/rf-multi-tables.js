import { prepareFilter, couplerOf, insideCoupler, placeOf } from '../../shared/core/filter-table.js';
import { deviceSegment } from '../../shared/core/topology.js';

export const RF_MODE_FAST = 0x01;
export const RF_MODE_SLE = 0x02;
export const RF_MODE_READY = 0x04;
function rxClassOf({ rxOf, isSlow }, d) {
  const rx = typeof rxOf === 'function' ? rxOf(d) : null;
  if (Array.isArray(rx)) return rx.includes('Slow') ? 'slow' : rx.includes('ReadyFast') ? 'fast' : rx.includes('Ready') ? 'ready' : null;
  return typeof isSlow === 'function' && isSlow(d) ? 'slow' : 'fast';
}
function txClassOf({ txOf, isSlow }, d) {
  const tx = typeof txOf === 'function' ? txOf(d) : null;
  if (Array.isArray(tx)) return tx.includes('ReadyFastSlow') ? 'fastslow' : tx.includes('ReadyFast') ? 'fast' : tx.includes('Ready') ? 'ready' : null;
  return typeof isSlow === 'function' && isSlow(d) ? 'fastslow' : 'fast';
}
const isReadyReceiver = (cls, d) => rxClassOf(cls, d) === 'ready' && !['fast', 'fastslow'].includes(txClassOf(cls, d));
function modeEntries(fast, slow, ready, allowReadyOnly) {
  const b3 = ready ? RF_MODE_READY : 0;
  const uniq = (l) => [...new Set(l)].sort((x, y) => x - y);
  const out = [];
  if (fast.length) out.push({ mode: RF_MODE_FAST | b3, slots: uniq(fast) });
  if (slow.length) out.push({ mode: RF_MODE_SLE | b3, slots: uniq(slow) });
  if (!out.length && ready && allowReadyOnly) out.push({ mode: RF_MODE_READY, slots: [] });
  return out;
}
const GA_MAX = 0x10000;

const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');
const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');
const slotOf = (dev, gaId) => {
  const n = (dev?.rfFastAckSlots ?? []).find((s) => s.ga === gaId)?.number;
  return Number.isInteger(n) && n >= 1 && n < 64 ? n : null;
};
const slotsHex = (slots) => {
  const o = new Uint8Array(8);
  for (const s of slots ?? []) if (Number.isInteger(s) && s >= 0 && s < 64) o[s >> 3] |= 1 << (s & 7);
  return [...o].map(hex2).join('');
};

export function rfTpTableEntries({ project, coupler, isMulti, sendKeys = null, isSlow = null, rxOf = null, txOf = null } = {}) {
  const c = couplerOf(coupler);
  if (!c || typeof isMulti !== 'function') return [];
  const cls = { isSlow, rxOf, txOf };
  const { places, links, gas } = prepareFilter(project);
  const devices = new Map((project?.devices ?? []).map((d) => [d.id, d]));
  const senders = new Map();
  for (const d of project?.devices ?? []) {
    const p = places.get(d.id);
    if (!p || !insideCoupler(c, p) || !isMulti(d)) continue;
    const tx = txClassOf(cls, d);
    if (tx === 'ready') continue;
    const keys = typeof sendKeys === 'function' ? sendKeys(d) : null;
    for (const [ko, ids] of Object.entries(d.links ?? {})) {
      if (!Array.isArray(ids) || !ids.length || (keys && !keys.has(ko))) continue;
      let bits = RF_MODE_FAST;
      if (tx === 'fastslow') {
        const slowHere = rxClassOf(cls, d) === 'slow' || (links.get(ids[0]) ?? []).some((l) => l.device !== d.id && places.has(l.device) && insideCoupler(c, places.get(l.device)) && isMulti(devices.get(l.device)) && rxClassOf(cls, devices.get(l.device)) === 'slow');
        if (slowHere) bits |= RF_MODE_SLE;
      }
      senders.set(ids[0], (senders.get(ids[0]) ?? 0) | bits);
    }
  }
  const out = [];
  for (const g of gas) {
    if (!(g.number >= 0 && g.number < GA_MAX) || !senders.has(g.node.id)) continue;
    const leaves = (links.get(g.node.id) ?? []).some((l) => places.has(l.device) && !insideCoupler(c, places.get(l.device)));
    if (leaves) out.push({ ga: g.number, mode: senders.get(g.node.id) });
  }
  return out.sort((x, y) => x.ga - y.ga);
}

export function rfTpTableHex(entries) {
  return entries?.length ? entries.map((e) => `${hex4(e.ga)}${hex2(e.mode)}`).join('') : null;
}

export function rfRfTableEntries({ project, coupler, isMulti, isSlow = null, rxOf = null, txOf = null } = {}) {
  const c = couplerOf(coupler);
  if (!c || typeof isMulti !== 'function') return [];
  const cls = { isSlow, rxOf, txOf };
  const { places, links, gas } = prepareFilter(project);
  const devices = new Map((project?.devices ?? []).map((d) => [d.id, d]));
  const out = [];
  for (const g of gas) {
    if (!(g.number >= 0 && g.number < GA_MAX)) continue;
    const linked = (links.get(g.node.id) ?? []).filter((l) => places.has(l.device));
    const down = linked.filter((l) => insideCoupler(c, places.get(l.device)));
    if (!down.length || down.length === linked.length) continue;
    const fast = []; const slow = []; let ready = false;
    for (const l of down) {
      const d = devices.get(l.device);
      if (!d) continue;
      const n = slotOf(d, g.node.id);
      const rx = rxClassOf(cls, d);
      if (isMulti(d) && rx === 'fast' && n !== null) fast.push(n);
      else if (isMulti(d) && rx === 'slow' && n !== null) slow.push(n);
      else if (isReadyReceiver(cls, d)) ready = true;
    }
    for (const e of modeEntries(fast, slow, ready, true)) out.push({ ga: g.number, ...e });
  }
  return out.sort((x, y) => x.ga - y.ga || x.mode - y.mode);
}

export function rfRfTableHex(entries) {
  return entries?.length ? entries.map((e) => `${hex4(e.ga)}${hex2(e.mode)}${slotsHex(e.slots)}`).join('') : null;
}

export function rfTxInfoEntries({ project, device, gaNumbers, tsapOf, sendKeys = null, viaCoupler = true, isSlow = null, rxOf = null, txOf = null } = {}) {
  if (!device || !(tsapOf instanceof Map)) return [];
  const cls = { isSlow, rxOf, txOf };
  const own = placeOf(device);
  const ownSegment = deviceSegment(device);
  const { places, links, gas } = prepareFilter(project);
  const idOf = new Map(gas.map((g) => [g.number, g.node.id]));
  const devices = new Map((project?.devices ?? []).map((d) => [d.id, d]));
  const toNumber = typeof gaNumbers === 'function' ? gaNumbers : (id) => gaNumbers?.get(id);
  const sent = new Set();
  for (const [ko, ids] of Object.entries(device.links ?? {})) {
    if (!Array.isArray(ids) || !ids.length || (sendKeys && !sendKeys.has(ko))) continue;
    const n = toNumber(ids[0]);
    if (Number.isInteger(n)) sent.add(n);
  }
  const out = [];
  for (const n of sent) {
    const index = tsapOf.get(n);
    if (!Number.isInteger(index)) continue;
    const others = (links.get(idOf.get(n)) ?? []).filter((l) => l.device !== device.id && places.has(l.device));
    const fast = []; const slow = []; let ready = false; let outside = false;
    for (const l of others) {
      const p = places.get(l.device);
      if (own && (p.area !== own.area || p.line !== own.line || p.segment !== ownSegment)) { outside = true; continue; }
      const d = devices.get(l.device);
      const rx = d ? rxClassOf(cls, d) : null;
      const s = slotOf(d, idOf.get(n));
      if (rx === 'fast' && s !== null) fast.push(s);
      else if (rx === 'slow' && s !== null) slow.push(s);
      else if (isReadyReceiver(cls, d)) ready = true;
    }
    if (viaCoupler && outside) fast.push(0);
    for (const e of modeEntries(fast, slow, ready, false)) out.push({ index, ga: n, ...e });
  }
  return out.sort((x, y) => x.index - y.index || x.mode - y.mode);
}

export function rfTxInfoHex(entries) {
  return entries?.length ? entries.map((e) => `${hex4(e.index)}${hex2(e.mode)}${slotsHex(e.slots)}`).join('') : null;
}

export function rfRxInfoEntries({ device, gaNumbers, tsapOf } = {}) {
  if (!device || !(tsapOf instanceof Map)) return [];
  const toNumber = typeof gaNumbers === 'function' ? gaNumbers : (id) => gaNumbers?.get(id);
  const out = [];
  for (const s of device.rfFastAckSlots ?? []) {
    const index = tsapOf.get(toNumber(s.ga));
    if (Number.isInteger(index) && Number.isInteger(s.number) && s.number >= 1 && s.number < 64) out.push({ index, slot: s.number });
  }
  return out.sort((a, b) => a.index - b.index);
}

export function rfRxInfoHex(entries) {
  return entries?.length ? entries.map((e) => `${hex4(e.index)}${hex2(0x40 | e.slot)}`).join('') : null;
}
