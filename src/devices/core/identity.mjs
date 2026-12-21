
const KNX_SERIAL = /^00FA:[0-9A-F]{8}$/;
const REPLACEMENT_SERIAL = '00FA:01020304';

function hexOnly(value, length) {
  if (typeof value !== 'string') return null;
  const hex = value.replace(/[:\-\s]/g, '').toUpperCase();
  return hex.length === length && /^[0-9A-F]+$/.test(hex) ? hex : null;
}

export function knxSerialFromHardware(chip, hardwareSerial) {
  let id = null;
  if (chip === 'rp2040' || chip === 'rp2350') {
    const hex = hexOnly(hardwareSerial, 16);
    if (hex) id = hex.slice(8);
  } else if (chip === 'esp32') {
    const hex = hexOnly(hardwareSerial, 12);
    if (hex) {
      const b = hex.match(/../g).map((x) => parseInt(x, 16));
      const low = ((b[3] << 24) | (b[2] << 16) | (b[1] << 8) | b[0]) >>> 0;
      const high = ((b[5] << 8) | b[4]) >>> 0;
      id = ((low ^ high) >>> 0).toString(16).toUpperCase().padStart(8, '0');
    }
  }
  return id ? normalizeKnxSerial(`00FA:${id}`) : null;
}

export function normalizeKnxSerial(value) {
  if (typeof value !== 'string') return null;
  const s = value.trim().toUpperCase();
  return KNX_SERIAL.test(s) && s !== REPLACEMENT_SERIAL ? s : null;
}

export function isKeySerial(value) {
  return normalizeKnxSerial(value) !== null;
}

export function reportedName(name) {
  if (typeof name !== 'string') return null;
  const s = name.replace(/^\s*openknx:\s*/i, '').trim();
  return s || null;
}

export function displayName({ manual, project, reported } = {}, first = 'project') {
  const by = { project: reportedName(project), manual, reported };
  for (const k of [first, ...['project', 'manual', 'reported'].filter((x) => x !== first)]) {
    const v = by[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}
