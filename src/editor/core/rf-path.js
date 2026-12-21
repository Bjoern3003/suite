import { deviceProduct } from '../../shared/core/meta.js';
import { findLine, findSegment, deviceSegment, lineOf } from '../../shared/core/topology.js';
import { isDoaTooSmall, isValidDoa, parseDoa } from '../../shared/core/rf-domain.js';
import { ProgramError } from './program-error.js';
import { hasDeviceNumber, isSegmentCoupler } from './coupler-role.js';

export const RF_MASKS = Object.freeze([0x2705, 0x27b0]);
export const isRfMask = (mask) => RF_MASKS.includes(mask);

export const isRfMultiPath = (r) => r?.rf === true && r.deviceMulti === true && r.coupler?.multi === true && r.direct !== true;

const isRfMedium = (m) => String(m ?? '').toUpperCase() === 'RF';

export function sameRfTool(planned, used) {
  const a = isRfMedium(planned?.medium);
  const b = isRfMedium(used?.medium);
  if (a !== b) return false;
  if (!a) return true;
  const la = planned?.address ? lineOf(planned.address) : null;
  const lb = used?.address ? lineOf(used.address) : null;
  return !la || !lb || la === lb;
}

export function catalogItemOf(catalog, device) {
  if (!device) return null;
  if (typeof catalog === 'function') return catalog(device) ?? null;
  const entries = Array.isArray(catalog) ? catalog : catalog?.items ?? [];
  for (const e of entries) { const hit = Array.isArray(e?.items) && (!device.pid || e.id === device.pid) ? deviceProduct(e, device, { exact: true }) : null; if (hit) return hit; }
  const items = entries.filter((e) => !Array.isArray(e?.items));
  const p = device.product;
  if (p?.itemId) return items.find((i) => i?.id === p.itemId) ?? null;
  if (p?.orderNumber) return items.find((i) => i?.appId === device.appId && i?.product?.orderNumber === p.orderNumber) ?? null;
  return null;
}

const rfCouplerCaps = (item) => { const c = item?.rf?.coupler; return c ? { ...c, ready: true } : null; };

function mediumOf(line, segment) {
  if (segment === null) return { medium: line?.medium ?? null, doa: line?.domainAddress ?? null };
  const s = findSegment(line, segment);
  return { medium: s?.medium ?? null, doa: s?.domainAddress ?? null };
}

export function rfDomainOf(topology, device) {
  const lineId = device?.address ? lineOf(device.address) : null;
  const line = lineId && topology ? findLine(topology, lineId) : null;
  if (!line) return null;
  const { medium, doa } = mediumOf(line, deviceSegment(device));
  if (!isRfMedium(medium)) return null;
  return parseDoa(String(doa ?? '')) ?? `ohne:${lineId}#${deviceSegment(device) ?? 0}`;
}

export function rfContextOf({ address, segment, topology, devices = [], catalog = [], local = null, mask = null, device = null, requireDoa = true } = {}) {
  const lineId = lineOf(address);
  const line = lineId && topology ? findLine(topology, lineId) : null;
  const seg = segment !== undefined && segment !== null ? deviceSegment({ segment }) : deviceSegment(device);
  const { medium, doa } = mediumOf(line, seg);
  const rf = isRfMedium(medium);
  const base = { rf: false, doa: null, coupler: null, self: false, selfMulti: false, selfMultiFast: false, deviceMulti: false, slow: false, semi: false, retransmitter: false, retransmitterCapable: false, direct: false, rfInterface: false };
  if (!rf) {
    if (isRfMask(mask)) throw new ProgramError('rfNoDomain', { address: address ?? null });
    return base;
  }
  const addr = device?.address || address || null;
  const projDev = (device?.id ? devices.find((d) => d.id === device.id) : null) ?? (addr ? devices.find((d) => d.address === addr) : null) ?? null;
  const dev = device ? { ...(projDev ?? {}), ...device } : projDev;
  const caps = catalogItemOf(catalog, dev)?.rf ?? null;
  const selfCaps = caps?.coupler ?? null;
  const valid = parseDoa(String(doa ?? ''));
  const doaOk = !!valid && isValidDoa(valid);
  if (!doaOk && requireDoa && isDoaTooSmall(valid)) throw new ProgramError('rfDoaTooSmall', { address: address ?? null, line: lineId, doa: valid });
  if (!doaOk && requireDoa) throw new ProgramError('rfNoDomainAddress', { address: address ?? null, line: lineId });

  const rfInterface = isRfMedium(local?.medium);
  const sameSegment = rfInterface && !!local?.address && lineOf(local.address) === lineId && deviceSegment({ segment: local.segment }) === seg;
  const sameDomain = rfInterface && doaOk && parseDoa(String(local?.doa ?? '')) === valid;
  const direct = sameSegment || sameDomain;

  let coupler = null;
  let self = false;
  if (!direct) {
    const pool = dev ? [...devices.filter((d) => (dev.id && d.id ? d.id !== dev.id : d.address !== dev.address)), dev] : devices;
    const segmentCouplerOf = (d) => isSegmentCoupler(d) || (hasDeviceNumber(d) && catalogItemOf(catalog, d)?.segmentCoupler === true);
    const k = seg !== null
      ? pool.find((d) => segmentCouplerOf(d) && lineOf(d.address) === lineId && deviceSegment(d) === seg)
      : pool.find((d) => d.address === `${lineId}.0` && !hasDeviceNumber(d));
    const kc = k ? rfCouplerCaps(catalogItemOf(catalog, k)) : null;
    if (!kc) throw new ProgramError('rfNoCoupler', { address: address ?? null, line: lineId });
    if (k.address === address) self = true;
    else coupler = { ia: k.address, id: k.id ?? null, multi: !!(kc.multiFast || kc.multiSlow), fast: !!kc.multiFast };
  }
  return {
    rf: true, doa: doaOk ? valid : null, coupler, self, selfMulti: !!(selfCaps?.multiFast || selfCaps?.multiSlow), selfMultiFast: !!selfCaps?.multiFast,
    deviceMulti: caps?.multi === true,
    slow: Array.isArray(caps?.rx) && caps.rx.includes('Slow'),
    semi: caps?.semi === true,
    retransmitter: caps?.retransmitter === true && dev?.rfRetransmitter === true,
    retransmitterCapable: caps?.retransmitter === true,
    direct, rfInterface,
  };
}
