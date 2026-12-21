import { decodeAddressTable, decodeAssociationTable } from '../bridge/editor-core.mjs';
import { LSM_STATE } from './lsm.mjs';

const MAX_ENTRIES = 0xffff;
const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');
const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');
const u16 = (b, i) => (b[i] << 8) | b[i + 1];

export const gaText = (ga) => `${ga >> 11}/${(ga >> 8) & 7}/${ga & 0xff}`;
const iaOf = (n) => `${n >> 12}.${(n >> 8) & 0x0f}.${n & 0xff}`;

const PRIORITY = ['system', 'urgent', 'normal', 'low'];
const SIZES = ['1 bit', '2 bit', '3 bit', '4 bit', '5 bit', '6 bit', '7 bit', '1 byte', '2 byte', '3 byte', '4 byte', '6 byte', '8 byte', '10 byte', '14 byte'];

const emptyTable = (reason) => ({ present: false, reason, ia: null, entries: [] });

function addressOf(bytes, style) {
  const a = decodeAddressTable(bytes, style);
  return { present: true, reason: null, ia: a.ia === null ? null : iaOf(a.ia), entries: a.gas.map((ga, i) => ({ tsap: i + 1, ga, text: ga && ga !== 0xffff ? gaText(ga) : null })) };
}

const unusedOf = (tsap, style) => tsap === 0 || (style === 'mapped' ? tsap >= 0xfd : tsap >= 0xfffd);
function associationsOf(bytes, style, gas, format = 1) {
  return decodeAssociationTable(bytes, style, format).map((e) => {
    const ga = e.tsap >= 1 && e.tsap <= gas.length ? gas[e.tsap - 1] : null;
    const valid = ga !== null && ga !== 0 && ga !== 0xffff;
    return { index: e.index, tsap: e.tsap, asap: e.asap, ga: valid ? ga : null, text: valid ? gaText(ga) : null, unused: unusedOf(e.tsap, style) };
  });
}

function mappedAddress(dev, base) {
  const len = dev.readMemory(base, 1)[0];
  return addressOf(dev.readMemory(base, 1 + 2 * Math.max(len, 1)), 'mapped');
}
function mappedAssociations(dev, base, gas) {
  const n = dev.readMemory(base, 1)[0];
  return associationsOf(dev.readMemory(base, 1 + 2 * n), 'mapped', gas);
}
function mappedComObjects(dev, base) {
  const n = dev.readMemory(base, 1)[0];
  const b = dev.readMemory(base, 2 + 3 * n);
  return Array.from({ length: n }, (_, i) => {
    const config = b[2 + 3 * i + 1];
    const type = b[2 + 3 * i + 2] & 0x3f;
    return { number: i, config: hex2(config), priority: PRIORITY[config & 3], type, size: SIZES[type] ?? null };
  });
}

function objectsRegion(dev, id) {
  const l = dev.lsm.get(id);
  const base = dev.lsm.ptr(id);
  return base && l?.alloc ? { base, size: l.alloc.size } : null;
}
function objectsAddress(dev, id) {
  const r = objectsRegion(dev, id);
  if (!r || r.size < 2) return emptyTable('empty');
  const n = Math.min(u16(dev.readMemory(r.base, 2), 0), Math.floor((r.size - 2) / 2), MAX_ENTRIES);
  return addressOf(dev.readMemory(r.base, 2 + 2 * n), 'objects');
}
function assocFormatOf(dev, id) {
  const p = dev.objects?.[id]?.props?.get(23);
  return (p?.pdt ?? p?.spec?.pdt) === 'GENERIC_04' ? 1 : 0;
}
function objectsAssociations(dev, id, gas) {
  const r = objectsRegion(dev, id);
  if (!r || r.size < 2) return [];
  const n = u16(dev.readMemory(r.base, 2), 0);
  const format = assocFormatOf(dev, id);
  const w = format === 1 ? 4 : 2;
  const count = Math.min(n, Math.floor((r.size - 2) / w));
  return associationsOf(dev.readMemory(r.base, 2 + w * count), 'objects', gas, format);
}
function objectsComObjects(dev, id) {
  const r = objectsRegion(dev, id);
  if (!r || r.size < 2) return [];
  const n = Math.min(u16(dev.readMemory(r.base, 2), 0), Math.floor((r.size - 2) / 2));
  const b = dev.readMemory(r.base + 2, 2 * n);
  return Array.from({ length: n }, (_, i) => ({ number: i + 1, config: hex4(u16(b, 2 * i)), priority: null, type: null, size: null }));
}

export function filterGroups(gas) {
  const groups = [];
  let cur = null;
  let range = null;
  for (const ga of gas) {
    const main = ga >> 11;
    if (!cur || cur.main !== main) { cur = { main, count: 0, ranges: [] }; groups.push(cur); range = null; }
    cur.count++;
    if (range && ga === range.to + 1) { range.to = ga; range.count++; } else { range = { from: ga, to: ga, count: 1 }; cur.ranges.push(range); }
  }
  for (const g of groups) for (const r of g.ranges) { r.fromText = gaText(r.from); r.toText = gaText(r.to); }
  return groups;
}

function filterOf(dev) {
  const spec = dev.profile.coupler;
  const c = dev.coupler;
  const range = c.tableRange();
  const gas = range ? c.gas() : [];
  const cfg = c.config();
  const st = c.state();
  const memBased = spec.lcFromMemory && !spec.syncProps;
  const raw = memBased
    ? { lkdef: hex2(dev.readMemory(0x011b, 1)[0]), lkgrpconf: hex2(dev.readMemory(0x011c, 1)[0]) }
    : { mainCfg: hex2(st.mainCfg), subCfg: hex2(st.subCfg), mainGrp: hex2(st.mainGrp), subGrp: hex2(st.subGrp) };
  const lsmState = (id) => (id === null || id === undefined ? null : dev.lsm.state(id));
  const lsm = { router: lsmState(spec.routerLsm), device: lsmState(spec.deviceLsm) };
  const present = !!range && (lsm.router === null || lsm.router !== LSM_STATE.UNLOADED);
  return {
    present, reason: present ? null : 'unloaded', effective: c.effective(), type: spec.filter.type, style: spec.style, size: range?.size ?? 0,
    count: gas.length, groups: present ? filterGroups(gas) : [],
    config: { main: cfg.main, sub: cfg.sub, raw, lcMode: spec.lcFromMemory ? hex2(dev.readMemory(0x0119, 1)[0]) : null, routerStatus: hex2(st.routerStatus), filterUse: spec.filter.base === 'alloc' ? !!st.filterUse : null, mode: (dev.ia & 0xff) === 0 ? 'router' : 'repeater' },
    lsm,
  };
}

function ids(dev) {
  const by = (name) => dev.profile.lsm?.ids.find((x) => x.name === name)?.id ?? null;
  return { address: by('addressTable'), association: by('associationTable'), comObject: by('groupObjectTable'), application: by('application') };
}

function deviceTables(dev) {
  const family = dev.family;
  const id = ids(dev);
  const state = (n) => (n === null ? null : dev.lsm.state(n));
  const lsm = { address: state(id.address), association: state(id.association), comObject: state(id.comObject), application: state(id.application) };
  const loaded = dev.snapshot().loaded;
  const readable = (s) => s !== null && s !== LSM_STATE.UNLOADED && s !== LSM_STATE.UNLOADING;
  const out = { addressTable: emptyTable('unloaded'), associations: [], comObjects: null };

  if (family === 'bcu1') {
    if (loaded) {
      out.addressTable = mappedAddress(dev, 0x0116);
      const aptr = dev.readMemory(0x0111, 1)[0];
      const optr = dev.readMemory(0x0112, 1)[0];
      if (aptr >= 0x16) out.associations = mappedAssociations(dev, 0x0100 + aptr, out.addressTable.entries.map((e) => e.ga));
      if (optr >= 0x16) out.comObjects = mappedComObjects(dev, 0x0100 + optr);
    }
    return { ...out, lsm };
  }
  if (family === 'bcu2') {
    const ptr = (index) => { const p = dev.objects[index]?.props.get(7); return p ? u16(p.get(), 0) : 0; };
    const memWay = loaded && dev.mask !== 0x0025;
    const addrBase = readable(lsm.address) && ptr(1) ? ptr(1) : memWay ? 0x0116 : 0;
    if (addrBase) out.addressTable = mappedAddress(dev, addrBase);
    const aptr = dev.readMemory(0x0111, 1)[0];
    const assocBase = readable(lsm.association) && ptr(2) >= 0x0100 ? ptr(2) : memWay && aptr >= 0x16 ? 0x0100 + aptr : 0;
    if (assocBase) out.associations = mappedAssociations(dev, assocBase, out.addressTable.entries.map((e) => e.ga));
    if (loaded && readable(lsm.application) && ptr(3) >= 0x0100) out.comObjects = mappedComObjects(dev, ptr(3));
    return { ...out, lsm };
  }
  if (family === 'bim') {
    const base = (n) => dev.lsm.ptr(n);
    if (readable(lsm.address) && base(id.address)) out.addressTable = mappedAddress(dev, base(id.address));
    if (readable(lsm.association) && base(id.association)) out.associations = mappedAssociations(dev, base(id.association), out.addressTable.entries.map((e) => e.ga));
    return { ...out, lsm };
  }
  if (readable(lsm.address)) out.addressTable = objectsAddress(dev, id.address);
  if (readable(lsm.association)) out.associations = objectsAssociations(dev, id.association, out.addressTable.entries.map((e) => e.ga));
  if (readable(lsm.comObject)) out.comObjects = objectsComObjects(dev, id.comObject);
  return { ...out, lsm };
}

export function readTables(dev) {
  const base = { mask: dev.mask, family: dev.family };
  if (dev.family === 'coupler') {
    const filter = filterOf(dev);
    return { kind: 'coupler', ...base, loaded: dev.snapshot().loaded, lsm: filter.lsm, addressTable: null, associations: null, comObjects: null, filter };
  }
  const t = deviceTables(dev);
  return { kind: 'device', ...base, loaded: dev.snapshot().loaded, lsm: t.lsm, addressTable: t.addressTable, associations: t.associations, comObjects: t.comObjects, filter: null };
}
