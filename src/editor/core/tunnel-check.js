import { parseAddress, addressName, addressTunnel } from '../../shared/core/line-scan.js';
import { iaText } from '../../shared/core/knxip.js';

const num = (v) => (Number.isInteger(v) ? v : parseAddress(v));

export function tunnelCheck(target, devices = new Map(), labels = new Map()) {
  const t = target ?? {};
  const skip = num(t.interfaceIa);
  const assigned = num(t.ia);
  const all = new Set([...(t.addresses ?? []), ...(t.tunnels ?? []), ...(t.ia ? [t.ia] : [])].map(num).filter((x) => Number.isInteger(x) && x !== 0 && x !== skip));
  const counts = new Map();
  for (const a of (t.tunnels ?? []).map(num).filter((x) => Number.isInteger(x) && x !== skip)) counts.set(a, (counts.get(a) ?? 0) + 1);
  const total = (t.tunnels ?? []).length;
  const router = Number.isInteger(skip) ? (labels.get(skip) || iaText(skip)) : undefined;
  const duplicates = [...counts].filter(([, n]) => n > 1).sort((a, b) => a[0] - b[0]).map(([a, n]) => ({ address: iaText(a), count: n, total, router }));
  const warns = (a) => { const tn = addressTunnel(devices.get(a)); return !tn || (Number.isInteger(skip) && tn.deviceIa !== skip); };
  const projectDevices = [...all].sort((a, b) => a - b).filter((a) => devices.has(a) && warns(a)).map((a) => {
    const tn = addressTunnel(devices.get(a));
    return { address: iaText(a), ia: a, name: addressName(devices.get(a)), label: labels.get(a), assigned: a === assigned, ...(tn && { tunnel: { name: addressName(devices.get(a)), device: tn.deviceName } }) };
  });
  return { addresses: [...all].sort((a, b) => a - b), duplicates, projectDevices };
}
