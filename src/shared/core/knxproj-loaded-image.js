
export const MCB_CRC_INIT = 0x1d0f;

function fromBase64(text) {
  const bin = atob(String(text ?? '').trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function reader(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  const need = (n) => { if (p + n > bytes.length) throw new Error('CheckSums/LoadedImage ungültig: Daten enden zu früh'); };
  return {
    get pos() { return p; },
    u8() { need(1); return v.getUint8(p++); },
    u16() { need(2); const x = v.getUint16(p, true); p += 2; return x; },
    u32() { need(4); const x = v.getUint32(p, true); p += 4; return x; },
    take(n) { need(n); const x = bytes.subarray(p, p + n); p += n; return x; },
    skip(n) { need(n); p += n; },
  };
}

export function parseCheckSums(base64) {
  const r = reader(fromBase64(base64));
  r.skip(4);
  r.u32();
  const objects = [];
  for (let k = r.u32(); k > 0; k--) {
    const obj = r.u8();
    const entries = [];
    for (let n = r.u32(); n > 0; n--) entries.push({ ctl: r.u8(), crc: r.u16() });
    objects.push({ obj, entries });
  }
  return objects;
}

export function parseLoadedImage(base64, inflateRaw) {
  const r = reader(inflateRaw(fromBase64(base64)));
  r.skip(4);
  const blocks = [];
  for (let k = r.u32(); k > 0; k--) {
    const code = r.u32();
    const obj = r.u16();
    r.u16();
    const offset = r.u32();
    const len = r.u32();
    const ctl = r.u8();
    const space = code === 12 ? 'rel' : code === 1 || code === 2 ? 'mem' : 'other';
    const data = ctl & 1 ? r.take(len) : new Uint8Array(len);
    const mask = ctl & 2 ? r.take(len) : new Uint8Array(len).fill(0xff);
    blocks.push({ obj, offset, space, code, len, data, mask });
  }
  return blocks;
}

export function mcbFromProperty(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes ?? []);
  if (b.length % 8 !== 0) throw new Error('MCB ungültig: Länge ist kein Vielfaches von 8');
  const entries = [];
  for (let p = 0; p < b.length; p += 8) {
    entries.push({ size: ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0, ctl: b[p + 4], access: b[p + 5], crc: (b[p + 6] << 8) | b[p + 7] });
  }
  return entries;
}

export function blockIsComplete(block) {
  return block.mask.every((m) => m === 0xff);
}

export function crc16Mcb(bytes) {
  let crc = MCB_CRC_INIT;
  for (let k = 0; k < bytes.length; k++) {
    crc ^= (bytes[k] & 0xff) << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

function toBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function writer() {
  const out = [];
  return {
    u8(x) { out.push(x & 0xff); },
    u16(x) { out.push(x & 0xff, (x >> 8) & 0xff); },
    u32(x) { out.push(x & 0xff, (x >>> 8) & 0xff, (x >>> 16) & 0xff, (x >>> 24) & 0xff); },
    bytes(b) { for (let i = 0; i < b.length; i++) out.push(b[i] & 0xff); },
    done() { return Uint8Array.from(out); },
  };
}

export function buildCheckSums(objects) {
  const w = writer();
  w.bytes([0x01, 0x00, 0x01, 0x00]);
  w.u32(1);
  w.u32(objects.length);
  for (const o of objects) {
    w.u8(o.obj);
    w.u32(o.entries.length);
    for (const e of o.entries) { w.u8(e.ctl); w.u16(e.crc); }
  }
  return toBase64(w.done());
}

export function buildLoadedImage(blocks, deflateRaw) {
  const w = writer();
  w.bytes([0x01, 0x00, 0x01, 0x00]);
  w.u32(blocks.length);
  for (const b of blocks) {
    const data = Uint8Array.from(b.data);
    const mask = b.mask ? Uint8Array.from(b.mask) : new Uint8Array(data.length).fill(0xff);
    if (mask.length !== data.length) throw new Error('LoadedImage ungültig: Maske und Daten verschieden lang');
    const mem = b.space === 'mem';
    w.u32(mem ? 1 : 12);
    w.u16(mem ? 0 : b.obj);
    w.u16(mem ? 0 : 7);
    w.u32(Number.isInteger(b.offset) && b.offset > 0 ? b.offset : 0);
    w.u32(data.length);
    w.u8(3);
    w.bytes(data);
    w.bytes(mask);
  }
  return toBase64(deflateRaw(w.done()));
}
