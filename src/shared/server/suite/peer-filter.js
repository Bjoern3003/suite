import net from 'node:net';

export const DEFAULT_PEERS = '0.0.0.0/0,::/0';

const v4ToBig = (s) => s.split('.').reduce((a, p) => (a << 8n) | BigInt(p), 0n);

function v6ToBig(s) {
  let t = s.replace(/%.*$/, '');
  const dot = t.lastIndexOf('.');
  if (dot >= 0) {
    const cut = t.lastIndexOf(':');
    const v = v4ToBig(t.slice(cut + 1));
    t = `${t.slice(0, cut + 1)}${((v >> 16n) & 0xffffn).toString(16)}:${(v & 0xffffn).toString(16)}`;
  }
  const [head, tail] = t.split('::');
  const h = head ? head.split(':') : [];
  const l = tail === undefined ? [] : tail ? tail.split(':') : [];
  const fill = tail === undefined ? [] : Array(8 - h.length - l.length).fill('0');
  return [...h, ...fill, ...l].reduce((a, p) => (a << 16n) | BigInt(parseInt(p, 16)), 0n);
}

function v6Text(v) {
  const g = Array.from({ length: 8 }, (_, i) => Number((v >> BigInt((7 - i) * 16)) & 0xffffn).toString(16));
  let bs = -1; let bl = 0;
  for (let i = 0; i < 8;) { if (g[i] !== '0') { i++; continue; } let j = i; while (j < 8 && g[j] === '0') j++; if (j - i > bl) { bs = i; bl = j - i; } i = j; }
  if (bl < 2) return g.join(':');
  return `${g.slice(0, bs).join(':')}::${g.slice(bs + bl).join(':')}`;
}

function addrOf(text) {
  const s = String(text ?? '').trim().replace(/^\[|\]$/g, '');
  const bare = s.replace(/%.*$/, '');
  const f = net.isIP(bare);
  if (f === 4) return bare === s ? { family: 4, value: v4ToBig(bare) } : null;
  if (f === 6) {
    const v = v6ToBig(bare);
    return v >> 32n === 0xffffn ? { family: 4, value: v & 0xffffffffn } : { family: 6, value: v };
  }
  return null;
}

export function parsePeers(value, name = 'OPENKNX_ALLOWED_PEERS') {
  const raw = typeof value === 'string' && value.trim() !== '' ? value : DEFAULT_PEERS;
  const nets = [];
  const errors = [];
  for (const part of raw.split(',')) {
    const item = part.trim();
    if (item === '') { errors.push(`Invalid ${name} entry "" (empty entry)`); continue; }
    const m = /^([^/]+)(?:\/([^/]*))?$/.exec(item);
    const bad = (why) => errors.push(`Invalid ${name} entry "${item}" (${why})`);
    if (!m) { bad('a network like 192.168.1.0/24 expected'); continue; }
    const rawHost = m[1].trim();
    if (rawHost.includes('%')) { bad('a zone id is not allowed'); continue; }
    if (rawHost.startsWith('[') !== rawHost.endsWith(']')) { bad('unpaired bracket'); continue; }
    const host = rawHost.replace(/^\[|\]$/g, '');
    const f = net.isIP(host);
    if (!f) { bad('not an IP address'); continue; }
    if (host !== rawHost && f !== 6) { bad('brackets are only allowed around an IPv6 address'); continue; }
    if (m[2] !== undefined && !/^\d{1,3}$/.test(m[2])) { bad('invalid prefix length'); continue; }
    const max = f === 4 ? 32 : 128;
    const prefix = m[2] === undefined ? max : Number(m[2]);
    if (prefix > max) { bad(`prefix length 0 to ${max} expected`); continue; }
    let family = f;
    let bitsTotal = max;
    let pfx = prefix;
    let value128 = f === 4 ? v4ToBig(host) : v6ToBig(host);
    if (f === 6 && prefix >= 96 && value128 >> 32n === 0xffffn) { family = 4; bitsTotal = 32; pfx = prefix - 96; value128 &= 0xffffffffn; }
    const shift = BigInt(bitsTotal - pfx);
    if (((value128 >> shift) << shift) !== value128) {
      const base = (value128 >> shift) << shift;
      bad(`host bits set, use ${family === 4 ? `${[24n, 16n, 8n, 0n].map((k) => (base >> k) & 255n).join('.')}/${pfx}` : `${v6Text(base)}/${prefix}`}`);
      continue;
    }
    nets.push({ text: item, family, base: (value128 >> shift) << shift, shift, prefix: pfx });
  }
  return { nets, errors };
}

export function peerAllowed(address, nets) {
  const a = addrOf(address);
  if (!a) return false;
  return nets.some((n) => n.family === a.family && (a.value >> n.shift) << n.shift === n.base);
}

export function addressText(address) {
  const a = addrOf(address);
  if (!a) return null;
  return a.family === 4 ? [24n, 16n, 8n, 0n].map((k) => (a.value >> k) & 255n).join('.') : v6Text(a.value);
}

export function forwardedAddressText(entry) {
  let s = String(entry ?? '').trim();
  if (s === '' || s.includes('%')) return null;
  const port = (p) => p === undefined || (/^\d{1,5}$/.test(p) && Number(p) <= 65535);
  let m = /^\[([^[\]]+)\](?::(\d+))?$/.exec(s);
  if (m) { if (net.isIP(m[1]) !== 6 || !port(m[2])) return null; s = m[1]; }
  else if ((m = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d+)$/.exec(s))) { if (!port(m[2])) return null; s = m[1]; }
  else if (/[[\]]/.test(s)) return null;
  return net.isIP(s) ? addressText(s) : null;
}

export function isLoopbackPeer(address) {
  const a = addrOf(address);
  if (!a) return false;
  return a.family === 4 ? a.value >> 24n === 127n : a.value === 1n;
}

export const isDefaultPeers = (nets) => nets.some((n) => n.family === 4 && n.prefix === 0) && nets.some((n) => n.family === 6 && n.prefix === 0);
