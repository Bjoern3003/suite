import { connectionOptions } from '../../shared/ui/connection-select.js';

export function liveChoices(result, multicast = null) {
  const seen = new Set();
  const out = [];
  for (const o of connectionOptions(result, { multicast })) {
    if (seen.has(o.key)) continue;
    seen.add(o.key);
    if (o.key.startsWith('routing:')) { out.push({ key: o.key, label: o.full, name: o.name, routing: true }); continue; }
    const dv = (result?.devices ?? []).find((d) => d.control && `tunnel:${d.control.ip}:${d.control.port}` === o.key);
    if (!dv) continue;
    out.push({ key: o.key, label: o.full, name: o.name, routing: false, ip: dv.control.ip, port: dv.control.port, serial: dv.serial, mac: dv.mac, secure: o.secure === 'tunnel', unreachable: !!dv.unreachable });
  }
  return out;
}
