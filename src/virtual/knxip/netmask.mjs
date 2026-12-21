import os from 'node:os';

export function netmaskOf(address, { networkInterfaces = () => os.networkInterfaces() } = {}) {
  for (const list of Object.values(networkInterfaces() ?? {})) {
    for (const a of list ?? []) {
      if ((a.family !== 'IPv4' && a.family !== 4) || a.address !== address) continue;
      const parts = String(a.netmask ?? '').split('.').map(Number);
      if (parts.length === 4 && parts.every((x) => Number.isInteger(x) && x >= 0 && x <= 255)) return parts;
    }
  }
  return null;
}
