import { deviceSegment, lineOf } from '../../shared/core/topology.js';
import { tunnelsOf } from '../../shared/core/tunnels.js';

export const DA_FILTER_LENGTH = 32;

export function daFilterTable(numbers) {
  const out = new Uint8Array(DA_FILTER_LENGTH);
  for (const n of numbers ?? []) {
    if (Number.isInteger(n) && n >= 1 && n <= 255) out[n >> 3] |= 1 << (n & 7);
  }
  return out;
}

const numberOfAddress = (a) => { const m = /^\d+\.\d+\.(\d+)$/.exec(String(a ?? '')); return m ? Number(m[1]) : null; };
const tunnelNumbers = (d) => tunnelsOf(d).map((t) => t?.address).filter((n) => Number.isInteger(n));

export function segmentDeviceNumbers(project, coupler) {
  const segment = deviceSegment(coupler);
  const line = coupler?.address ? lineOf(coupler.address) : null;
  const out = new Set(tunnelNumbers(coupler));
  if (segment !== null && line) {
    for (const d of project?.devices ?? []) {
      if (d.id === coupler.id || !d.address || lineOf(d.address) !== line || deviceSegment(d) !== segment) continue;
      const n = numberOfAddress(d.address);
      if (n) out.add(n);
      for (const t of tunnelNumbers(d)) out.add(t);
    }
  }
  return [...out].filter((n) => n >= 1 && n <= 255).sort((a, b) => a - b);
}

export const daFilterTableOf = (project, coupler) => daFilterTable(segmentDeviceNumbers(project, coupler));
