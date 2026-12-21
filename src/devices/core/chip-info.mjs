import { knxSerialFromHardware } from './identity.mjs';

const MAC = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/;
const MAX_FEATURES = 32;

const text = (v, max) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const int = (v) => (Number.isInteger(v) && v >= 0 && v <= 0xFFFFFFFF ? v : null);
const flag = (v) => (v === true || v === false ? v : null);

export function sanitizeChipInfo(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const chip = text(raw.chip, 40);
  const description = text(raw.description, 120);
  if (!chip || !description) return null;
  const mac = typeof raw.mac === 'string' && MAC.test(raw.mac.trim().toUpperCase()) ? raw.mac.trim().toUpperCase() : null;
  const rev = raw.revision && int(raw.revision.major) !== null && int(raw.revision.minor) !== null ? { major: raw.revision.major, minor: raw.revision.minor } : null;
  const features = Array.isArray(raw.features) ? raw.features.map((f) => text(f, 80)).filter(Boolean).slice(0, MAX_FEATURES) : null;
  const f = raw.flash && typeof raw.flash === 'object' ? raw.flash : {};
  const flash = { manufacturerId: int(f.manufacturerId), deviceId: int(f.deviceId), sizeBytes: int(f.sizeBytes) };
  if (f.pads && typeof f.pads === 'object') {
    const pads = {};
    for (const k of Object.keys(f.pads).slice(0, 8)) { const v = int(f.pads[k]); if (v !== null && /^[a-z]{1,4}$/.test(k)) pads[k] = v; }
    flash.pads = pads;
  }
  const s = raw.security && typeof raw.security === 'object' ? raw.security : {};
  const crystal = Number.isFinite(raw.crystalMHz) && raw.crystalMHz > 0 && raw.crystalMHz < 1000 ? raw.crystalMHz : null;
  return {
    chip, chipKey: text(raw.chipKey, 20), description, revision: rev, mac, features: features?.length ? features : null, crystalMHz: crystal,
    flash, security: { secureBoot: flag(s.secureBoot), flashEncryption: flag(s.flashEncryption) },
  };
}

export const chipKnxSerial = (info) => (info?.mac ? knxSerialFromHardware('esp32', info.mac) : null);
