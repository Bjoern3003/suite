import { FAMILY, isRouterTunnel, iaText, classify as classifyFamilies } from '../../../shared/core/knxip.js';
import { parseAddress } from '../../../shared/core/line-scan.js';
import { CLOUD_UNKNOWN, cloudSerialOf } from '../../../shared/core/cloud-connect.js';
import { usbIdOf } from '../../../shared/core/usb-connect.js';

export const mediumOfDevice = (dev) => { const m = dev?.medium ?? dev?.device?.medium ?? null; return typeof m === 'string' && m ? m.toUpperCase() : null; };

function cloudTarget(st, key, serial, known, project) {
  const prj = project ?? Object.keys(st.projects ?? {}).find((p) => st.projects[p].cloud?.some((c) => c.key === key)) ?? null;
  const entry = st.projects?.[prj];
  const dev = entry?.cloud?.find((c) => c.key === key);
  const last = known.get(key);
  if (!entry && last && (!prj || last.project === prj)) return last;
  const out = { key, kind: 'tunnel', cloud: true, ...(!dev && { missing: true }), project: prj, manual: false, name: `${dev?.name || serial} (Cloud)`, ip: null, port: 0, nat: false, protocol: null, local: null, router: false, secured: true, securedMgmt: false,
    serial, mac: null, hostIa: null, apdu: null, deviceIa: dev?.individualAddress ? parseAddress(dev.individualAddress) : null, medium: null, tunnelVersion: 2, tunnels: [], addresses: [] };
  if (dev) known.set(key, out);
  return out;
}

function usbTarget(st, key, id, known) {
  const device = st.usb?.devices?.find((d) => d.id === id) ?? null;
  const out = { key, kind: 'usb', ...(!device && { missing: true }), device, manual: false, name: device?.name || known.get(key)?.name || id, ip: null, port: 0, router: false, secured: false, securedMgmt: false, serial: null, mac: null, hostIa: null,
    apdu: null, deviceIa: null, medium: null, tunnelVersion: null, tunnels: [], addresses: [] };
  if (device) known.set(key, out);
  return out;
}

export function targetFromSearch(st, key, known, project = null) {
  if (!key) return null;
  const serial = cloudSerialOf(key);
  if (serial || key === CLOUD_UNKNOWN) return cloudTarget(st, key, serial, known, project);
  const usbId = usbIdOf(key);
  if (usbId) return usbTarget(st, key, usbId, known);
  const result = st.result ?? {};
  if (key.startsWith('routing:')) {
    const name = key.slice(8);
    const i = (result.interfaces ?? []).find((x) => x.name === name);
    if (!i) return null;
    const routers = (result.devices ?? []).filter((d) => ['router', 'both'].includes(classifyFamilies(d.families ?? [])) && (d.found ?? []).includes(i.address) && typeof d.individualAddress === 'string')
      .map((d) => parseAddress(d.individualAddress)).filter(Number.isInteger);
    return { key, kind: 'routing', name, address: i.address, routers };
  }
  const m = /^tunnel:([\d.]+):(\d+)$/.exec(key);
  if (!m) return null;
  const entry = (result.devices ?? []).find((d) => d.control?.ip === m[1] && d.control?.port === Number(m[2]));
  const dev = entry?.unreachable ? undefined : entry;
  if (!dev && known.has(key)) {
    const last = known.get(key);
    const c = entry?.connection;
    return c ? { ...last, manual: true, nat: !!c.nat, protocol: c.protocol ?? null } : last;
  }
  const local = (dev?.found ?? []).find((a) => /^\d+\.\d+\.\d+\.\d+$/.test(a)) ?? null;
  const ifaceIa = typeof dev?.individualAddress === 'string' ? parseAddress(dev.individualAddress) : null;
  const router = isRouterTunnel(result, key);
  const secured = (dev?.secured ?? []).some((f) => f.id === FAMILY.TUNNELLING && f.version > 0);
  const securedMgmt = (dev?.secured ?? []).some((f) => f.id === FAMILY.DEVICE_MGMT && f.version > 0);
  const out = { key, kind: 'tunnel', manual: !!entry?.connection, name: entry?.connection?.name || dev?.name || m[1], ip: m[1], port: Number(m[2]), nat: !!entry?.connection?.nat, protocol: entry?.connection?.protocol ?? null, local, router, secured, securedMgmt, serial: dev?.serial ?? null, mac: dev?.mac ?? null,
    hostIa: ifaceIa !== null ? iaText(ifaceIa) : null,
    apdu: Number.isInteger(dev?.tunnelling?.maxApdu) ? dev.tunnelling.maxApdu : null, deviceIa: ifaceIa,
    medium: mediumOfDevice(dev),
    tunnelVersion: (dev?.families ?? []).find((f) => f.id === FAMILY.TUNNELLING)?.version ?? null,
    tunnels: (dev?.tunnelling?.slots ?? []).map((x) => x.individualAddress).filter((x) => typeof x === 'string'),
    addresses: [...new Set([...(dev?.tunnelling?.slots ?? []).map((x) => x.individualAddress), ...(Array.isArray(dev?.addresses) ? dev.addresses : [])].filter((x) => typeof x === 'string'))] };
  if (dev) { known.delete(key); known.set(key, out); while (known.size > 32) known.delete(known.keys().next().value); }
  return out;
}
