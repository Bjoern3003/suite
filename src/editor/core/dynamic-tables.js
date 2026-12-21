
export const DTM_MASKS_BIM = new Set([0x0700, 0x0701, 0x0705, 0x2705, 0x5705]);
export const DTM_MASKS_BCU1 = new Set([0x0010, 0x0011, 0x0012, 0x0013]);
export const DTM_MASKS_BCU2 = new Set([0x0020, 0x0021, 0x0025]);
export const DTM_MASKS = new Set([...DTM_MASKS_BIM, ...DTM_MASKS_BCU1, ...DTM_MASKS_BCU2]);

export const usesDynamicTables = (model, mask) => model?.dynamicTableManagement === true && DTM_MASKS.has(mask);

const addressSize = (n) => 3 + 2 * n;
const associationSize = (n) => 1 + 2 * n;

export function dynamicCaps(placement) {
  const a = placement?.address;
  const s = placement?.association;
  if (!a || !s || !Number.isInteger(a.max) || !Number.isInteger(s.max)) return placement;
  const total = addressSize(a.max) + associationSize(s.max);
  const cap = Math.max(0, Math.floor((total - 4) / 2));
  return { ...placement, address: { ...a, max: cap }, association: { ...s, max: cap } };
}

export function dynamicSpot(addressBase, addressSize, nominalAssociation, { crc = false } = {}) {
  const start = addressBase + addressSize + (crc ? 1 : 0);
  const nominalEnd = nominalAssociation.base + associationSize(nominalAssociation.max);
  const free = nominalEnd - start;
  return { start, free, nominalEnd, max: Math.floor((free - 1) / 2) };
}

export function dynamicReadSpot(model, mask, nominalAssociation, addressBase, addressSize) {
  if (!usesDynamicTables(model, mask) || !DTM_MASKS_BIM.has(mask) || !Number.isInteger(nominalAssociation?.base) || !Number.isInteger(nominalAssociation?.max) || !Number.isInteger(addressBase)) return null;
  const d = dynamicSpot(addressBase, addressSize, nominalAssociation);
  return d.free < 1 ? null : { start: d.start, max: d.max };
}

export function dynamicLayout(tables, nominal, opts = {}) {
  const a = tables?.address;
  const s = tables?.association;
  const na = nominal?.address;
  const ns = nominal?.association;
  if (!a || !s || !Number.isInteger(a.base) || !Number.isInteger(ns?.base) || !Number.isInteger(ns?.max) || !Number.isInteger(na?.max)) return { tables };
  const crc = opts.crc === true;
  const { start, free, nominalEnd } = dynamicSpot(a.base, a.size, ns, { crc });
  const room = opts.sum ? addressSize(na.max) + associationSize(ns.max) - a.size : free;
  if (room < s.size) return { overflow: { count: s.count, max: Math.max(0, Math.floor((room - 1) / 2)) } };
  return {
    tables: {
      ...tables,
      address: { ...a, max: a.count },
      association: { ...s, base: start, max: Math.floor((free - 1) / 2) },
      dynamic: { start, free, nominalEnd, ...(crc ? { crc: true } : {}) },
    },
  };
}

export function dynamicSteps(steps, tables) {
  const d = tables?.dynamic;
  if (!d) return { steps, changed: false };
  const abs1 = steps.findIndex((x) => x.op === 'AbsSegment' && x.LsmIdx === 1);
  const abs2 = steps.findIndex((x) => x.op === 'AbsSegment' && x.LsmIdx === 2);
  const task2 = steps.findIndex((x) => x.op === 'TaskSegment' && x.LsmIdx === 2);
  const out = [...steps];
  if (abs1 >= 0) out[abs1] = { ...steps[abs1], Size: tables.address.size + (d.crc ? 1 : 0) };
  if (abs2 >= 0) {
    const end = steps[abs2].Address + steps[abs2].Size;
    out[abs2] = { ...steps[abs2], Address: d.start, Size: end - d.start };
  }
  if (task2 >= 0) out[task2] = { ...steps[task2], Address: d.start };
  return { steps: out, changed: abs1 >= 0 || abs2 >= 0 || task2 >= 0 };
}

export function hasInlineCrc(features, steps) {
  if (!(Number(features?.AllocExtraByte ?? 0) !== 0)) return false;
  const abs1 = (steps ?? []).find((x) => x.op === 'AbsSegment' && x.LsmIdx === 1);
  return !!abs1 && ((abs1.SegFlags ?? 0) & 0x80) !== 0;
}
