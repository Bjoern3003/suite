
export const MDNS_PORT = 5353;
export const MDNS_GROUP = '224.0.0.251';
export const SERVICE_NAME = '_openknx._tcp.local';
export const TYPE = Object.freeze({ A: 1, PTR: 12, TXT: 16, AAAA: 28, SRV: 33, ANY: 255 });
export const CLASS_IN = 1;
const CACHE_FLUSH = 0x8000;
const MAX_JUMPS = 64;
const MAX_NAME = 255;
export const MAX_MESSAGE = 9000;

export class MdnsParseError extends Error {
  constructor(message) { super(message); this.name = 'MdnsParseError'; }
}

export const sameName = (a, b) => String(a).replace(/\.$/, '').toLowerCase() === String(b).replace(/\.$/, '').toLowerCase();

function splitName(name) {
  const text = String(name);
  const labels = [];
  let cur = '';
  let pending = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && i + 1 < text.length) { cur += text[++i]; pending = true; } else if (c === '.') { labels.push(cur); cur = ''; pending = false; } else { cur += c; pending = true; }
  }
  if (pending) labels.push(cur);
  return labels;
}

function encodeName(name) {
  const labels = splitName(name);
  if (!labels.length) return Buffer.from([0]);
  const parts = [];
  let total = 1;
  for (const label of labels) {
    const bytes = Buffer.from(label, 'utf8');
    if (!bytes.length || bytes.length > 63) throw new RangeError(`Ungültiger DNS-Name: ${name}`);
    total += 1 + bytes.length;
    parts.push(Buffer.from([bytes.length]), bytes);
  }
  if (total > MAX_NAME) throw new RangeError(`DNS-Name zu lang: ${name}`);
  parts.push(Buffer.from([0]));
  return Buffer.concat(parts);
}

export function isEncodableName(name) {
  try { encodeName(name); return true; } catch { return false; }
}

const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };

function question(q) {
  return Buffer.concat([encodeName(q.name), u16(q.type ?? TYPE.PTR), u16((q.class ?? CLASS_IN) | (q.unicast ? CACHE_FLUSH : 0))]);
}

function encodeData(rec) {
  const d = rec.data ?? {};
  switch (rec.type) {
    case TYPE.PTR: return encodeName(d.target);
    case TYPE.SRV: return Buffer.concat([u16(d.priority ?? 0), u16(d.weight ?? 0), u16(d.port ?? 0), encodeName(d.target)]);
    case TYPE.TXT: {
      const strings = d.strings ?? Object.entries(d.entries ?? {}).map(([k, v]) => (v === true ? k : `${k}=${v}`));
      if (!strings.length) return Buffer.from([0]);
      return Buffer.concat(strings.flatMap((s) => { const b = Buffer.from(s, 'utf8'); return [Buffer.from([b.length]), b]; }));
    }
    case TYPE.A: return Buffer.from(String(d.address).split('.').map(Number));
    case TYPE.AAAA: return aaaaBytes(d.address);
    default: return Buffer.from(d.raw ?? []);
  }
}

function aaaaBytes(address) {
  const [head, tail = null] = String(address).split('::');
  const left = head ? head.split(':') : [];
  const right = tail === null ? [] : tail ? tail.split(':') : [];
  const fill = tail === null ? [] : Array(8 - left.length - right.length).fill('0');
  const out = Buffer.alloc(16);
  [...left, ...fill, ...right].forEach((g, i) => out.writeUInt16BE(parseInt(g || '0', 16), i * 2));
  return out;
}

function record(rec) {
  const data = encodeData(rec);
  return Buffer.concat([encodeName(rec.name), u16(rec.type), u16((rec.class ?? CLASS_IN) | (rec.cacheFlush ? CACHE_FLUSH : 0)), u32(rec.ttl ?? 120), u16(data.length), data]);
}

export function buildQuery(name = SERVICE_NAME, { type = TYPE.PTR, unicast = false } = {}) {
  return buildMessage({ response: false, questions: [{ name, type, unicast }] });
}

export function buildMessage({ response = true, questions = [], answers = [], additionals = [] } = {}) {
  const head = Buffer.alloc(12);
  head.writeUInt16BE(response ? 0x8400 : 0, 2);
  head.writeUInt16BE(questions.length, 4);
  head.writeUInt16BE(answers.length, 6);
  head.writeUInt16BE(additionals.length, 10);
  return Buffer.concat([head, ...questions.map(question), ...answers.map(record), ...additionals.map(record)]);
}

function readName(buf, offset) {
  const labels = [];
  let pos = offset;
  let end = -1;
  let jumps = 0;
  let total = 1;
  for (;;) {
    if (pos >= buf.length) throw new MdnsParseError('Name reicht über das Ende der Nachricht');
    const len = buf[pos];
    if (len === 0) { pos += 1; break; }
    if ((len & 0xc0) === 0xc0) {
      if (pos + 1 >= buf.length) throw new MdnsParseError('Zeiger reicht über das Ende der Nachricht');
      const target = ((len & 0x3f) << 8) | buf[pos + 1];
      if (end < 0) end = pos + 2;
      if (++jumps > MAX_JUMPS || target >= buf.length) throw new MdnsParseError('Ungültiger Namenszeiger');
      pos = target;
      continue;
    }
    if ((len & 0xc0) !== 0) throw new MdnsParseError('Ungültige Namenslänge');
    if (pos + 1 + len > buf.length) throw new MdnsParseError('Namensteil reicht über das Ende der Nachricht');
    total += 1 + len;
    if (total > MAX_NAME) throw new MdnsParseError('Name ist länger als 255 Byte');
    labels.push(buf.toString('utf8', pos + 1, pos + 1 + len).replace(/[\\.]/g, '\\$&'));
    pos += 1 + len;
  }
  return { name: labels.join('.'), next: end >= 0 ? end : pos };
}

function need(buf, pos, n) {
  if (pos + n > buf.length) throw new MdnsParseError('Nachricht ist zu kurz');
}

function readQuestion(buf, offset) {
  const { name, next } = readName(buf, offset);
  need(buf, next, 4);
  const cls = buf.readUInt16BE(next + 2);
  return { q: { name, type: buf.readUInt16BE(next), class: cls & 0x7fff, unicast: (cls & CACHE_FLUSH) !== 0 }, next: next + 4 };
}

function readData(buf, type, start, length) {
  const end = start + length;
  switch (type) {
    case TYPE.PTR: return { target: readName(buf, start).name };
    case TYPE.SRV: {
      if (length < 7) throw new MdnsParseError('SRV-Eintrag ist zu kurz');
      return { priority: buf.readUInt16BE(start), weight: buf.readUInt16BE(start + 2), port: buf.readUInt16BE(start + 4), target: readName(buf, start + 6).name };
    }
    case TYPE.TXT: {
      const strings = [];
      let p = start;
      while (p < end) {
        const n = buf[p];
        if (p + 1 + n > end) throw new MdnsParseError('TXT-Eintrag ist abgeschnitten');
        strings.push(buf.toString('utf8', p + 1, p + 1 + n));
        p += 1 + n;
      }
      const real = strings.filter((s) => s !== '');
      return { strings: real, entries: parseTxtEntries(real) };
    }
    case TYPE.A:
      if (length !== 4) throw new MdnsParseError('A-Eintrag hat nicht 4 Byte');
      return { address: [...buf.subarray(start, end)].join('.') };
    case TYPE.AAAA: {
      if (length !== 16) throw new MdnsParseError('AAAA-Eintrag hat nicht 16 Byte');
      const groups = [];
      for (let i = 0; i < 8; i++) groups.push(buf.readUInt16BE(start + i * 2).toString(16));
      return { address: groups.join(':') };
    }
    default: return { raw: Buffer.from(buf.subarray(start, end)) };
  }
}

function readRecord(buf, offset) {
  const { name, next } = readName(buf, offset);
  need(buf, next, 10);
  const type = buf.readUInt16BE(next);
  const cls = buf.readUInt16BE(next + 2);
  const ttl = buf.readUInt32BE(next + 4);
  const length = buf.readUInt16BE(next + 8);
  const start = next + 10;
  need(buf, start, length);
  return { rec: { name, type, class: cls & 0x7fff, cacheFlush: (cls & CACHE_FLUSH) !== 0, ttl, data: readData(buf, type, start, length) }, next: start + length };
}

export function parseMessage(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length < 12) throw new MdnsParseError('Nachricht ist kürzer als der Kopf');
  if (buf.length > MAX_MESSAGE) throw new MdnsParseError('Nachricht ist zu groß');
  const flags = buf.readUInt16BE(2);
  const counts = [buf.readUInt16BE(4), buf.readUInt16BE(6), buf.readUInt16BE(8), buf.readUInt16BE(10)];
  let pos = 12;
  const questions = [];
  for (let i = 0; i < counts[0]; i++) { const r = readQuestion(buf, pos); questions.push(r.q); pos = r.next; }
  const sections = [[], [], []];
  for (let s = 0; s < 3; s++) {
    for (let i = 0; i < counts[s + 1]; i++) { const r = readRecord(buf, pos); sections[s].push(r.rec); pos = r.next; }
  }
  return { id: buf.readUInt16BE(0), flags, response: (flags & 0x8000) !== 0, opcode: (flags >> 11) & 0xf, rcode: flags & 0xf, questions, answers: sections[0], authorities: sections[1], additionals: sections[2] };
}

export function parseTxtEntries(strings) {
  const out = {};
  for (const s of strings) {
    const i = s.indexOf('=');
    const key = (i < 0 ? s : s.slice(0, i)).toLowerCase();
    if (!key || key in out) continue;
    out[key] = i < 0 ? true : s.slice(i + 1);
  }
  return out;
}

const toPort = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n <= 65535 ? n : null; };
const toFlag = (v) => (v === undefined || v === true ? null : /^(1|true|yes)$/i.test(String(v)) ? true : /^(0|false|no)$/i.test(String(v)) ? false : null);
const text = (v) => (typeof v === 'string' && v !== '' ? v : null);

export function txtToDevice(entries = {}) {
  return {
    serial: text(entries.serial), firmware: text(entries.firmware), version: text(entries.version), address: text(entries.address),
    otaPort: toPort(entries.ota), configured: toFlag(entries.configured),
  };
}
