import { ESP_IMAGE_MAGIC, ESP_CHIP_IDS, UF2_MAGIC_START0, UF2_MAGIC_START1 } from './esp-image.mjs';
import { FAMILIES } from './uf2.mjs';

const EXTRA_FAMILIES = Object.freeze({
  0x68ED2B88: 'SAMD21', 0x55114460: 'SAMD51', 0xADA52840: 'nRF52840', 0x621E937A: 'nRF52833',
  0x1C5F21B0: 'ESP32', 0xBFDD4EEE: 'ESP32-S2', 0xC47E5767: 'ESP32-S3', 0xD42BA06C: 'ESP32-C3', 0x2B88D29C: 'ESP32-C2',
  0x540DDF62: 'ESP32-C6', 0x16573617: 'ESP32-H2', 0x3D308E94: 'ESP32-P4', 0xF71C0343: 'ESP32-C5', 0x77D850C4: 'ESP32-C61',
  0x57755A57: 'STM32F4', 0x70D16653: 'STM32WB', 0x647824B6: 'STM32F0', 0x5A18069B: 'STM32F1',
});
const RP_NAME = { rp2040: 'RP2040', rp2350: 'RP2350' };
const espName = (chip) => (chip === 'esp32' ? 'ESP32' : `ESP32-${chip.slice(5).toUpperCase()}`);

function espChipAt(buf, offset) {
  if (buf.length < offset + 24 || buf[offset] !== ESP_IMAGE_MAGIC) return null;
  const segments = buf[offset + 1];
  if (segments === 0 || segments > 16) return null;
  const chip = ESP_CHIP_IDS[buf.readUInt16LE(offset + 12)];
  return chip ? espName(chip) : null;
}

export function archOfHead(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? []);
  if (buf.length >= 32 && buf.readUInt32LE(0) === UF2_MAGIC_START0 && buf.readUInt32LE(4) === UF2_MAGIC_START1) {
    if (!(buf.readUInt32LE(8) & 0x2000)) return null;
    const id = buf.readUInt32LE(28);
    const rp = FAMILIES[id];
    if (rp) return RP_NAME[rp.chip] ?? rp.family;
    return EXTRA_FAMILIES[id] ?? null;
  }
  for (const off of [0, 0x1000, 0x2000]) {
    const name = espChipAt(buf, off);
    if (name) return name;
  }
  return null;
}

export function archOfName(variantName) {
  const s = String(variantName ?? '');
  let m = /esp32(?:[-_ ]?(s2|s3|c2|c3|c5|c6|c61|h2|p4))?/i.exec(s);
  if (m) return m[1] ? `ESP32-${m[1].toUpperCase()}` : 'ESP32';
  m = /rp(2040|2350)/i.exec(s);
  if (m) return `RP${m[1]}`;
  m = /samd(21|51)?/i.exec(s);
  if (m) return `SAMD${m[1] ?? ''}`;
  return null;
}

export const archOf = (head, variantName) => archOfHead(head) ?? archOfName(variantName);
