const BLOCK = 512;
const MAGIC0 = 0x0A324655;
const MAGIC1 = 0x9E5D5157;
const MAGIC_END = 0x0AB16F30;
const FLAG_FAMILY = 0x2000;
const FLAG_TAGS = 0x8000;

export const FAMILIES = Object.freeze({
  0xE48BFF56: { family: 'RP2040', chip: 'rp2040' },
  0xE48BFF59: { family: 'RP2350 ARM Secure', chip: 'rp2350' },
  0xE48BFF5A: { family: 'RP2350 RISC-V', chip: 'rp2350' },
  0xE48BFF5B: { family: 'RP2350 ARM Non-secure', chip: 'rp2350' },
});

export const formatFirmwareNumber = (n) => `$${n.toString(16).toUpperCase().padStart(4, '0')}`;

function readTags(buf, payloadBytes) {
  let off = 32 + payloadBytes;
  while (off + 4 <= 508) {
    const size = buf[off];
    if (size < 4 || off + size > 508) break;
    if (buf[off + 1] === 0x4B && buf[off + 2] === 0x4E && buf[off + 3] === 0x58 && size >= 8) {
      const openKnxId = buf[off + 4];
      const applicationNumber = buf[off + 5];
      return { openKnxId, applicationNumber, applicationVersion: buf[off + 6], firmwareRevision: buf[off + 7], firmwareNumber: openKnxId * 256 + applicationNumber };
    }
    off += Math.ceil(size / 4) * 4;
  }
  return null;
}

export function parseUf2(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? []);
  if (buf.length === 0) return { ok: false, error: 'empty' };
  if (buf[0] === 0xE9 && buf.length >= 16 && buf.readUInt32LE(0) !== MAGIC0) return { ok: false, error: 'esp-image' };
  if (buf.length < BLOCK || buf.readUInt32LE(0) !== MAGIC0 || buf.readUInt32LE(4) !== MAGIC1) return { ok: false, error: 'not-uf2' };
  if (buf.length % BLOCK !== 0) return { ok: false, error: 'bad-size' };
  const blocks = buf.length / BLOCK;
  let familyId = null;
  for (let i = 0; i < blocks; i += 1) {
    const o = i * BLOCK;
    if (buf.readUInt32LE(o) !== MAGIC0 || buf.readUInt32LE(o + 4) !== MAGIC1 || buf.readUInt32LE(o + 508) !== MAGIC_END) return { ok: false, error: 'bad-block', block: i };
    if (buf.readUInt32LE(o + 20) !== i || buf.readUInt32LE(o + 24) !== blocks) return { ok: false, error: 'bad-block', block: i };
    if (buf.readUInt32LE(o + 16) > 476) return { ok: false, error: 'bad-block', block: i };
    const flags = buf.readUInt32LE(o + 8);
    if (!(flags & FLAG_FAMILY)) return { ok: false, error: 'no-family' };
    const id = buf.readUInt32LE(o + 28);
    if (familyId === null) familyId = id;
    else if (id !== familyId) return { ok: false, error: 'mixed-family' };
  }
  const fam = FAMILIES[familyId];
  if (!fam) return { ok: false, error: 'wrong-family', familyId };
  const flags0 = buf.readUInt32LE(8);
  const payloadBytes = buf.readUInt32LE(16);
  return {
    ok: true, chip: fam.chip, family: fam.family, familyId, blocks, payloadBytes: blocks * payloadBytes, fileBytes: buf.length,
    knx: flags0 & FLAG_TAGS ? readTags(buf.subarray(0, BLOCK), payloadBytes) : null,
  };
}

export function parseFirmwareNumber(v) {
  if (typeof v === 'number') return Number.isInteger(v) && v >= 0 && v <= 0xFFFF ? v : null;
  const s = String(v ?? '').trim();
  const m = /^(?:\$|0x)([0-9a-f]{1,4})$/i.exec(s);
  if (m) return parseInt(m[1], 16);
  return /^\d{1,5}$/.test(s) && Number(s) <= 0xFFFF ? Number(s) : null;
}

export function checkUf2ForDevice(info, device) {
  if (!info?.ok) return { result: 'unknown', expected: null, actual: null, reason: 'no-uf2' };
  const expected = info.knx ? info.knx.firmwareNumber : null;
  const actual = parseFirmwareNumber(device?.firmwareNumber);
  if (expected === null) return { result: 'unknown', expected, actual, reason: 'no-knx-tag' };
  if (actual === null) return { result: 'unknown', expected, actual, reason: 'no-device-number' };
  return { result: expected === actual ? 'ok' : 'mismatch', expected, actual, reason: null };
}
