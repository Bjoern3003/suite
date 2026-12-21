
export const BUS_ACCESS_MIN_SCHEMA = 20;
export const busAccessSchemaOk = (schema) => !Number.isFinite(Number(schema)) || schema === null || schema === '' || Number(schema) >= BUS_ACCESS_MIN_SCHEMA;

export const BUS_ACCESS_PORT = 3671;

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const SERIAL = /^[0-9A-F]{4}:[0-9A-F]{8}$/;
const MAC = /^[0-9A-F]{12}$/;

export function parseBusAccessParameter(text) {
  const s = String(text ?? '');
  const out = [];
  let i = 0;
  while (i < s.length) {
    const eq = s.indexOf('=', i);
    const semi = s.indexOf(';', i);
    if (eq < 0 || (semi >= 0 && semi < eq)) { i = semi < 0 ? s.length : semi + 1; continue; }
    const key = s.slice(i, eq).trim();
    let value;
    if (s[eq + 1] === '"') {
      let end = eq + 2;
      for (;;) {
        const q = s.indexOf('"', end);
        if (q < 0) { value = s.slice(eq + 2); i = s.length; break; }
        if (q + 1 >= s.length || s[q + 1] === ';') { value = s.slice(eq + 2, q); i = q + 2; break; }
        end = q + 1;
      }
    } else {
      const stop = s.indexOf(';', eq + 1);
      value = s.slice(eq + 1, stop < 0 ? s.length : stop);
      i = stop < 0 ? s.length : stop + 1;
    }
    if (key) out.push([key, value]);
  }
  return out;
}

export function busAccessValue(parameter, key) {
  const k = String(key).toLowerCase();
  return parseBusAccessParameter(parameter).find(([n]) => n.toLowerCase() === k)?.[1];
}

export function busAccessOf(attrs) {
  if (!attrs) return null;
  return { name: String(attrs.Name ?? ''), parameter: String(attrs.Parameter ?? '') };
}

export const isBusAccess = (v) => !!v && typeof v === 'object' && typeof v.name === 'string' && typeof v.parameter === 'string'
  && v.parameter.length > 0 && v.name.length <= 255 && v.parameter.length <= 1024 && !/[\u0000-\u001f]/.test(v.name + v.parameter);

export function busAccessKey(ba) {
  if (!ba || typeof ba.parameter !== 'string') return null;
  if (String(busAccessValue(ba.parameter, 'Type') ?? '').toLowerCase() !== 'iptunneling') return null;
  const host = busAccessValue(ba.parameter, 'HostAddress');
  if (!IPV4.test(host ?? '')) return null;
  const port = busAccessValue(ba.parameter, 'Port');
  if (port !== undefined && Number(port) !== BUS_ACCESS_PORT) return null;
  const proto = busAccessValue(ba.parameter, 'ProtocolType');
  if (proto !== undefined && !['udp', 'tcp'].includes(proto.toLowerCase())) return null;
  return `tunnel:${host}:${BUS_ACCESS_PORT}`;
}

export const busAccessSerial = (serial) => (SERIAL.test(String(serial ?? '').toUpperCase()) ? String(serial).toUpperCase() : null);
export const busAccessMac = (mac) => { const m = String(mac ?? '').replace(/[:-]/g, '').toUpperCase(); return MAC.test(m) ? m : null; };

export function busAccessWritable({ ip, port, serial, mac, name, secure = false } = {}) {
  if (!IPV4.test(ip ?? '')) return { ok: false, reason: 'serial' };
  if (Number(port) !== BUS_ACCESS_PORT) return { ok: false, reason: 'port' };
  if (secure) return { ok: false, reason: 'secure' };
  if (!busAccessSerial(serial) || !busAccessMac(mac)) return { ok: false, reason: 'serial' };
  if (typeof name !== 'string' || !name.trim() || name.length > 255 || /[\u0000-\u001f";]/.test(name)) return { ok: false, reason: 'name' };
  return { ok: true };
}

export function tunnelBusAccess({ ip, port = BUS_ACCESS_PORT, serial, mac, name, secure = false } = {}) {
  if (!busAccessWritable({ ip, port, serial, mac, name, secure }).ok) return null;
  return { name, parameter: `Type=IpTunneling;HostAddress=${ip};SerialNumber=${busAccessSerial(serial)};MacAddress=${busAccessMac(mac)};ProtocolType=Udp;Name="${name}";AutoReconnect=True` };
}

export const busAccessLabel = (ba) => (ba?.name || busAccessValue(ba?.parameter, 'Name') || busAccessValue(ba?.parameter, 'HostAddress') || '');
