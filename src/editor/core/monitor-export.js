
export const ETS_LOG_NS = 'http://knx.org/xml/telegrams/01';
const BOM = '﻿';
const EOL = '\r\n';

const SERVICE_OF_CODE = { 0x29: 'L_Data.ind', 0x2e: 'L_Data.con', 0x11: 'L_Data.req', 0x2b: 'L_Busmon.ind' };

export function csvField(value) {
  const s = value === null || value === undefined ? '' : String(value);
  return /[;"\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(columns, rows) {
  const line = (cells) => cells.map(csvField).join(';') + EOL;
  return BOM + line(columns.map((c) => c.title)) + rows.map((r) => line(columns.map((c) => r?.[c.key]))).join('');
}

export function etsTimestamp(iso) {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})?$/.exec(String(iso ?? ''));
  if (!m) return String(iso ?? '');
  const frac = (m[2] ?? '').slice(0, 7).replace(/0+$/, '');
  return `${m[1]}${frac ? `.${frac}` : ''}${m[3] ?? 'Z'}`;
}

const compactHex = (hex) => String(hex ?? '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();

const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\r/g, '&#xD;').replace(/\n/g, '&#xA;');
const attrs = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}="${esc(v)}"`).join(' ');

export function etsTelegramAttrs(tg, connectionName = '') {
  if (!tg || tg.event || tg.dir === 'event') return null;
  const raw = compactHex(tg.raw);
  if (!raw) return null;
  const code = parseInt(raw.slice(0, 2), 16);
  const service = SERVICE_OF_CODE[code] ?? (tg.kind === 'con' ? 'L_Data.con' : 'L_Data.ind');
  const plain = tg.secure?.status === 'ok' ? compactHex(tg.secure.plain) : '';
  return {
    Timestamp: etsTimestamp(tg.time), ConnectionName: connectionName, Service: service, FrameFormat: 'CommonEmi', RawData: raw,
    ...(plain && { DecryptionStatus: 'Success', DecryptedData: plain }),
    ...(tg.secure && { TransportSecurity: 'true' }),
  };
}

const noSep = (v) => String(v ?? '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();

function telegramConnectionName(link, fallback) {
  const name = link?.name || fallback || '';
  if (!link?.ip || !link?.port) return name;
  return `${name} (${link.ip}:${link.port} ${link.transport === 'tcp' ? 'Tcp' : 'Udp'})`;
}

export function etsConnectionAttrs(link) {
  if (!link) return {};
  if (link.kind === 'routing') return { ConnectorType: 'IpRouting', MediumType: 'Tp' };
  if (link.kind === 'usb') return { ConnectorType: 'Usb', MediumType: 'Tp' };
  if (link.kind !== 'tunnel') return {};
  const tcp = link.transport === 'tcp';
  const serial = /^[0-9a-fA-F]{4}:[0-9a-fA-F]{8}$/.test(link.serial ?? '') ? link.serial.toUpperCase() : null;
  const mac = noSep(link.mac).length === 12 ? noSep(link.mac) : null;
  const opts = [['Type', 'IpTunneling'], ...(tcp ? [['Secure', 'True']] : []), ...(link.ip ? [['HostAddress', link.ip]] : []), ...(serial ? [['SerialNumber', serial]] : []),
    ...(mac ? [['MacAddress', mac]] : []), ...(link.port && link.port !== 3671 ? [['IpPort', link.port]] : []), ['ProtocolType', tcp ? 'Tcp' : 'Udp'], ...(link.nat ? [['UseNat', 'True']] : []),
    ...(link.name ? [['Name', `"${link.name}"`]] : []), ['AutoReconnect', 'True']];
  return { ConnectionOptions: opts.map(([k, v]) => `${k}=${v}`).join(';'), ConnectorType: 'IpTunneling', MediumType: 'Tp' };
}

export function toEtsXml({ telegrams = [], connectionName = '', mode = 'group', now = null, start = null, stop = null, host = '', link = null } = {}) {
  const name = telegramConnectionName(link, connectionName);
  const items = telegrams.map((tg) => [tg, etsTelegramAttrs(tg, name)]).filter(([, a]) => a)
    .sort(([a], [b]) => (Date.parse(a.time) - Date.parse(b.time)) || ((a.id ?? 0) - (b.id ?? 0))).map(([, a]) => a);
  const exportTime = now ?? new Date().toISOString();
  const conn = etsConnectionAttrs(link);
  const startAttrs = attrs({ Timestamp: start ? etsTimestamp(start) : items[0]?.Timestamp ?? etsTimestamp(exportTime), ConnectionName: link?.name || connectionName, Mode: mode === 'bus' ? 'Busmonitor' : 'LinkLayer',
    Host: host, ConnectionOptions: conn.ConnectionOptions, ConnectorType: conn.ConnectorType, MediumType: conn.MediumType });
  return ['<?xml version="1.0" encoding="utf-8"?>', `<CommunicationLog xmlns="${ETS_LOG_NS}">`, `  <RecordStart ${startAttrs} />`,
    ...items.map((a) => `  <Telegram ${attrs(a)} />`), `  <RecordStop ${attrs({ Timestamp: etsTimestamp(stop ?? exportTime) })} />`, '</CommunicationLog>'].join(EOL);
}

export function exportFileName(mode, ext, date = new Date()) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  const day = `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
  return `${mode === 'bus' ? 'busmonitor' : 'gruppenmonitor'}-${day}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}.${ext}`;
}

const unesc = (s) => s.replace(/&#xD;/g, '\r').replace(/&#xA;/g, '\n').replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');

export function etsTelegramsFromXml(xml) {
  const out = [];
  for (const m of String(xml).matchAll(/<Telegram\s([^>]*?)\/>/g)) {
    out.push(Object.fromEntries([...m[1].matchAll(/([A-Za-z]+)="([^"]*)"/g)].map((a) => [a[1], unesc(a[2])])));
  }
  return out;
}

export function monitorTelegramOfEts(a, id = 0) {
  const spaced = (h) => (h.match(/../g) ?? []).join(' ').toLowerCase();
  const m = /^(.*?)(?:\.(\d*))?(Z|[+-]\d{2}:\d{2})$/.exec(a.Timestamp ?? '');
  return {
    id, time: m ? `${m[1]}.${(m[2] ?? '').padEnd(3, '0').slice(0, 3)}${m[3]}` : a.Timestamp, dir: a.Service === 'L_Data.con' ? 'out' : 'in', kind: a.Service === 'L_Data.con' ? 'con' : 'ind', raw: spaced(a.RawData ?? ''),
    ...(a.DecryptedData && { secure: { status: 'ok', plain: spaced(a.DecryptedData) } }),
  };
}
