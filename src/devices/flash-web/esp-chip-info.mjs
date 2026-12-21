
const FLASH_RDID = 0x9F;
class Missing extends Error {}
const MISSING = new Missing('missing register');

const KB = 1024; const MB = 1024 * KB;
const SIZE_BY_ID = Object.freeze({
  0x12: 256 * KB, 0x13: 512 * KB, 0x14: MB, 0x15: 2 * MB, 0x16: 4 * MB, 0x17: 8 * MB, 0x18: 16 * MB, 0x19: 32 * MB, 0x1A: 64 * MB, 0x1B: 128 * MB, 0x1C: 256 * MB,
  0x20: 64 * MB, 0x21: 128 * MB, 0x22: 256 * MB,
  0x32: 256 * KB, 0x33: 512 * KB, 0x34: MB, 0x35: 2 * MB, 0x36: 4 * MB, 0x37: 8 * MB, 0x38: 16 * MB, 0x39: 32 * MB, 0x3A: 64 * MB,
});
const SIZE_BY_ID_ADESTO = Object.freeze({ 0x04: 512 * KB, 0x05: MB, 0x06: 2 * MB, 0x07: 4 * MB, 0x08: 8 * MB, 0x09: 16 * MB });
const ADESTO_VENDOR_ID = 0x1F;

export function decodeFlashId(raw) {
  if (raw === null || raw === undefined || !Number.isFinite(raw)) return { manufacturerId: null, deviceId: null, sizeBytes: null };
  const id = raw & 0xFFFFFF;
  const manufacturerId = id & 0xFF;
  const deviceId = ((id >>> 16) & 0xFF) | (((id >>> 8) & 0xFF) << 8);
  const sizeBytes = manufacturerId === ADESTO_VENDOR_ID ? (SIZE_BY_ID_ADESTO[(id >>> 8) & 0x1F] ?? null) : (SIZE_BY_ID[id >>> 16] ?? null);
  return { manufacturerId, deviceId, sizeBytes };
}

const u = (n) => n >>> 0;
const bit = (w, n) => (u(w) >>> n) & 1;
const field = (w, shift, mask) => (u(w) >>> shift) & mask;
const popcount = (n) => { let c = 0; for (let x = u(n); x; x >>>= 1) c += x & 1; return c; };
const hex2 = (b) => b.toString(16).toUpperCase().padStart(2, '0');
const macText = (bytes) => bytes.map(hex2).join(':');

const SPI_LAYOUT_ESP32 = Object.freeze({ cmd: 0x00, usr: 0x1C, usr1: 0x20, usr2: 0x24, mosiDlen: 0x28, misoDlen: 0x2C, w0: 0x80 });
const SPI_LAYOUT_NEW = Object.freeze({ cmd: 0x00, usr: 0x18, usr1: 0x1C, usr2: 0x20, mosiDlen: 0x24, misoDlen: 0x28, w0: 0x58 });
const UART_CLKDIV_MASK = 0xFFFFF;

const sec = (base, crypt, cryptMask, boot, bootMask) => ({ cryptReg: base + crypt, cryptMask, bootReg: base + boot, bootMask });

const macFromWords = (mac0, mac1) => [(mac1 >>> 8) & 0xFF, mac1 & 0xFF, (mac0 >>> 24) & 0xFF, (mac0 >>> 16) & 0xFF, (mac0 >>> 8) & 0xFF, mac0 & 0xFF];

const ESP32_EFUSE = 0x3FF5A000;
const efuse32 = (n) => ESP32_EFUSE + 4 * n;
const ESP32_APB_CTL_DATE = 0x3FF66000 + 0x7C;
const ESP32_UART_CLKDIV = 0x3FF40014;

const S2_BLOCK1 = 0x3F41A044; const S2_BLOCK2 = 0x3F41A05C;
const S3_BLOCK1 = 0x60007044; const S3_BLOCK2 = 0x6000705C;
const C3_BLOCK1 = 0x60008844;

const FLASH_VENDOR_S3 = { 1: 'XMC', 2: 'GD', 3: 'FM', 4: 'TT', 5: 'BY' };
const FLASH_VENDOR_C3 = { 1: 'XMC', 2: 'GD', 3: 'FM', 4: 'TT', 5: 'ZBIT' };

const DEFS = {
  esp32: {
    name: 'ESP32', spiBase: 0x3FF42000, spi: SPI_LAYOUT_ESP32,
    regs: [...[0, 1, 2, 3, 4, 5, 6].map(efuse32), ESP32_APB_CTL_DATE, ESP32_UART_CLKDIV],
    decode(rd, { baud }) {
      const e = (n) => rd(efuse32(n));
      const combine = (bit(rd(ESP32_APB_CTL_DATE), 31) << 2) | (bit(e(5), 20) << 1) | bit(e(3), 15);
      const major = { 0: 0, 1: 1, 3: 2, 7: 3 }[combine] ?? 0;
      const minor = field(e(5), 24, 0x3);
      const w3 = e(3);
      const pkg = field(w3, 9, 0x7) + (bit(w3, 2) << 3);
      const singleCore = bit(w3, 0) === 1;
      const rev3 = major === 3;
      const chipName = {
        0: singleCore ? 'ESP32-S0WDQ6' : rev3 ? 'ESP32-D0WDQ6-V3' : 'ESP32-D0WDQ6',
        1: singleCore ? 'ESP32-S0WD' : rev3 ? 'ESP32-D0WD-V3' : 'ESP32-D0WD',
        2: 'ESP32-D2WD',
        3: singleCore ? 'ESP32-S0WD-OEM' : 'ESP32-D0WD-OEM',
        4: 'ESP32-U4WDH',
        5: rev3 ? 'ESP32-PICO-V3' : 'ESP32-PICO-D4',
        6: 'ESP32-PICO-V3-02',
        7: 'ESP32-D0WDR2-V3',
      }[pkg] ?? 'Unknown ESP32';
      const features = ['Wi-Fi'];
      if (bit(w3, 1) === 0) features.push('BT');
      features.push(singleCore ? 'Single Core + LP Core' : 'Dual Core + LP Core');
      if (bit(w3, 13)) features.push(bit(w3, 12) ? '160MHz' : '240MHz');
      if ([2, 4, 5, 6].includes(pkg)) features.push('Embedded Flash');
      if (pkg === 6) features.push('Embedded PSRAM');
      if (field(e(4), 8, 0x1F)) features.push('Vref calibration in eFuse');
      if (bit(w3, 14)) features.push('BLK3 partially reserved');
      features.push(`Coding Scheme ${{ 0: 'None', 1: '3/4', 2: 'Repeat (UNSUPPORTED)', 3: 'None (may contain encoding data)' }[e(6) & 0x3]}`);
      const est = (baud * (rd(ESP32_UART_CLKDIV) & UART_CLKDIV_MASK)) / 1e6;
      const crystalMHz = est > 45 ? 48 : est > 33 ? 40 : 26;
      const w2 = e(2); const w1 = e(1);
      const mac = macText([(w2 >>> 8) & 0xFF, w2 & 0xFF, (w1 >>> 24) & 0xFF, (w1 >>> 16) & 0xFF, (w1 >>> 8) & 0xFF, w1 & 0xFF]);
      const abs = e(6);
      const secureBoot = (abs & (1 << 4)) !== 0 || (major * 100 + minor >= 300 && (abs & (1 << 5)) !== 0);
      const flashEncryption = (popcount(e(0) & (0x7F << 20)) & 1) === 1;
      return { description: `${chipName} (revision v${major}.${minor})`, revision: { major, minor }, mac, features, crystalMHz, secureBoot, flashEncryption };
    },
  },
  esp32s2: {
    name: 'ESP32-S2', spiBase: 0x3F402000, spi: SPI_LAYOUT_NEW,
    regs: [S2_BLOCK1, S2_BLOCK1 + 4, S2_BLOCK1 + 12, S2_BLOCK1 + 16, S2_BLOCK2 + 16, 0x3F41A034, 0x3F41A038],
    decode(rd) {
      const w3 = rd(S2_BLOCK1 + 12); const w4 = rd(S2_BLOCK1 + 16);
      const major = field(w3, 18, 0x3);
      const minor = (bit(w3, 20) << 3) + field(w4, 4, 0x7);
      const flashCap = field(w3, 21, 0xF); const psramCap = field(w3, 28, 0xF);
      const chipName = { 0: 'ESP32-S2', 1: 'ESP32-S2FH2', 2: 'ESP32-S2FH4', 102: 'ESP32-S2FNR2', 100: 'ESP32-S2R2' }[flashCap + psramCap * 100] ?? 'Unknown ESP32-S2';
      const flashText = { 0: 'No Embedded Flash', 1: 'Embedded Flash 2MB', 2: 'Embedded Flash 4MB' }[flashCap] ?? 'Unknown Embedded Flash';
      const psramText = { 0: 'No Embedded PSRAM', 1: 'Embedded PSRAM 2MB', 2: 'Embedded PSRAM 4MB' }[psramCap] ?? 'Unknown Embedded PSRAM';
      const blk2 = { 0: 'No calibration in BLK2 of efuse', 1: 'ADC and temperature sensor calibration in BLK2 of eFuse V1', 2: 'ADC and temperature sensor calibration in BLK2 of eFuse V2' }[field(rd(S2_BLOCK2 + 16), 4, 0x7)] ?? 'Unknown calibration in BLK2';
      return {
        description: `${chipName} (revision v${major}.${minor})`, revision: { major, minor }, mac: macText(macFromWords(rd(S2_BLOCK1), rd(S2_BLOCK1 + 4))),
        features: ['Wi-Fi', 'Single Core', '240MHz', flashText, psramText, blk2], crystalMHz: 40,
        secureBoot: (rd(0x3F41A038) & (1 << 20)) !== 0, flashEncryption: (popcount(rd(0x3F41A034) & (0x7 << 18)) & 1) === 1,
      };
    },
  },
  esp32s3: {
    name: 'ESP32-S3', spiBase: 0x60002000, spi: SPI_LAYOUT_NEW,
    regs: [S3_BLOCK1, S3_BLOCK1 + 4, S3_BLOCK1 + 12, S3_BLOCK1 + 16, S3_BLOCK1 + 20, S3_BLOCK2 + 16, 0x60007034, 0x60007038],
    decode(rd) {
      const w3 = rd(S3_BLOCK1 + 12); const w4 = rd(S3_BLOCK1 + 16); const w5 = rd(S3_BLOCK1 + 20);
      const minorRaw = (bit(w5, 23) << 3) + field(w3, 18, 0x7);
      const eco0 = (minorRaw & 0x7) === 0 && field(rd(S3_BLOCK2 + 16), 0, 0x3) === 1 && field(w3, 24, 0x7) === 1;
      const major = eco0 ? 0 : field(w5, 24, 0x3);
      const minor = eco0 ? 0 : minorRaw;
      const chipName = { 0: 'ESP32-S3 (QFN56)', 1: 'ESP32-S3-PICO-1 (LGA56)' }[field(w3, 21, 0x7)] ?? 'Unknown ESP32-S3';
      const features = ['Wi-Fi', 'BT 5 (LE)', 'Dual Core + LP Core', '240MHz'];
      const flash = { 0: null, 1: 'Embedded Flash 8MB', 2: 'Embedded Flash 4MB' }[field(w3, 27, 0x7)];
      if (flash !== null) features.push(`${flash ?? 'Unknown Embedded Flash'} (${FLASH_VENDOR_S3[field(w4, 0, 0x7)] ?? ''})`);
      const psramCap = (bit(w5, 19) << 2) | field(w4, 3, 0x3);
      const psram = { 0: null, 1: 'Embedded PSRAM 8MB', 2: 'Embedded PSRAM 2MB', 3: 'Embedded PSRAM 16MB', 4: 'Embedded PSRAM 4MB' }[psramCap];
      if (psram !== null) features.push(`${psram ?? 'Unknown Embedded PSRAM'} (${{ 1: 'AP_3v3', 2: 'AP_1v8' }[field(w4, 7, 0x3)] ?? ''})`);
      return {
        description: `${chipName} (revision v${major}.${minor})`, revision: { major, minor }, mac: macText(macFromWords(rd(S3_BLOCK1), rd(S3_BLOCK1 + 4))),
        features, crystalMHz: 40,
        secureBoot: (rd(0x60007038) & (1 << 20)) !== 0, flashEncryption: (popcount(rd(0x60007034) & (0x7 << 18)) & 1) === 1,
      };
    },
  },
  esp32c3: {
    name: 'ESP32-C3', spiBase: 0x60002000, spi: SPI_LAYOUT_NEW,
    regs: [C3_BLOCK1, C3_BLOCK1 + 4, C3_BLOCK1 + 12, C3_BLOCK1 + 16, C3_BLOCK1 + 20, 0x60008834, 0x60008838],
    decode(rd) {
      const w3 = rd(C3_BLOCK1 + 12); const w4 = rd(C3_BLOCK1 + 16); const w5 = rd(C3_BLOCK1 + 20);
      const major = field(w5, 24, 0x3);
      const minor = (bit(w5, 23) << 3) + field(w3, 18, 0x7);
      const chipName = { 0: 'ESP32-C3 (QFN32)', 1: 'ESP8685 (QFN28)', 2: 'ESP32-C3 AZ (QFN32)', 3: 'ESP8686 (QFN24)' }[field(w3, 21, 0x7)] ?? 'Unknown ESP32-C3';
      const features = ['Wi-Fi', 'BT 5 (LE)', 'Single Core', '160MHz'];
      const flash = { 0: null, 1: 'Embedded Flash 4MB', 2: 'Embedded Flash 2MB', 3: 'Embedded Flash 1MB', 4: 'Embedded Flash 8MB' }[field(w3, 27, 0x7)];
      if (flash !== null) features.push(`${flash ?? 'Unknown Embedded Flash'} (${FLASH_VENDOR_C3[field(w4, 0, 0x7)] ?? ''})`);
      return {
        description: `${chipName} (revision v${major}.${minor})`, revision: { major, minor }, mac: macText(macFromWords(rd(C3_BLOCK1), rd(C3_BLOCK1 + 4))),
        features, crystalMHz: 40,
        secureBoot: (rd(0x60008838) & (1 << 20)) !== 0, flashEncryption: (popcount(rd(0x60008834) & (0x7 << 18)) & 1) === 1,
      };
    },
  },
};

const GENERIC = {
  esp32c2: { name: 'ESP32-C2', spiBase: 0x60002000, mac: 0x60008840, rev: { reg: 0x60008844, minor: [16, 0xF], major: [20, 0x3] }, features: ['Wi-Fi', 'BT 5 (LE)', 'Single Core', '120MHz'], crystal: null, s: sec(0x60008800, 0x30, 0x7 << 18, 0x30, 1 << 21) },
  esp32c6: { name: 'ESP32-C6', spiBase: 0x60003000, mac: 0x600B0844, rev: { reg: 0x600B0850, minor: [18, 0xF], major: [22, 0x3] }, features: ['Wi-Fi 6', 'BT 5 (LE)', 'IEEE802.15.4', 'Single Core + LP Core', '160MHz'], crystal: 40, s: sec(0x600B0800, 0x34, 0x7 << 18, 0x38, 1 << 20), pkg: { reg: 0x600B0850, shift: 24, names: { 0: 'ESP32-C6 (QFN40)', 1: 'ESP32-C6FH4 (QFN32)' } } },
  esp32h2: { name: 'ESP32-H2', spiBase: 0x60003000, mac: 0x600B0844, rev: { reg: 0x600B0850, minor: [18, 0x7], major: [21, 0x3] }, features: ['BT 5 (LE)', 'IEEE802.15.4', 'Single Core', '96MHz'], crystal: 32, s: sec(0x600B0800, 0x34, 0x7 << 18, 0x38, 1 << 20) },
  esp32p4: { name: 'ESP32-P4', spiBase: 0x5008D000, mac: 0x5012D044, rev: { reg: 0x5012D04C, minor: [0, 0xF], majorP4: true }, features: ['Dual Core + LP Core', '400MHz'], crystal: 40, s: sec(0x5012D000, 0x34, 0x7 << 18, 0x38, 1 << 20) },
  esp32c61: { name: 'ESP32-C61', spiBase: 0x60003000, mac: 0x600B4844, rev: { reg: 0x600B484C, minor: [0, 0xF], major: [4, 0x3] }, features: ['Wi-Fi 6', 'BT 5 (LE)', 'Single Core', '160MHz'], crystal: 40, s: sec(0x600B4800, 0x30, 0x7 << 23, 0x34, 1 << 26) },
  esp32c5: { name: 'ESP32-C5', spiBase: 0x60003000, mac: 0x600B4844, rev: { reg: 0x600B484C, minor: [0, 0xF], major: [4, 0x3] }, features: ['Wi-Fi 6 (dual-band)', 'BT 5 (LE)', 'IEEE802.15.4', 'Single Core + LP Core', '240MHz'], crystal: null, s: sec(0x600B4800, 0x34, 0x7 << 18, 0x38, 1 << 20) },
  esp32h21: { name: 'ESP32-H21', spiBase: 0x60003000, mac: 0x600B4044, rev: { fixed: true }, features: ['BT 5 (LE)', 'IEEE802.15.4', 'Single Core', '96MHz'], crystal: 32, s: sec(0x600B4000, 0x34, 0x7 << 18, 0x38, 1 << 20) },
  esp32h4: { name: 'ESP32-H4', spiBase: 0x60099000, mac: 0x600B1844, rev: { fixed: true }, features: ['BT 5 (LE)', 'IEEE802.15.4', 'Dual Core', '96MHz'], crystal: 32, s: sec(0x600B1800, 0x30, 0x7 << 23, 0x38, 1 << 5) },
};

function genericRegs(g) {
  return [g.mac, g.mac + 4, ...(g.rev.fixed ? [] : [g.rev.reg]), ...(g.pkg ? [g.pkg.reg] : []), g.s.cryptReg, g.s.bootReg];
}

function genericDecode(g, rd) {
  let revision;
  if (g.rev.fixed) revision = { major: 0, minor: 0 };
  else {
    const w = rd(g.rev.reg);
    const major = g.rev.majorP4 ? (bit(w, 23) << 2) | field(w, 4, 0x3) : field(w, g.rev.major[0], g.rev.major[1]);
    revision = { major, minor: field(w, g.rev.minor[0], g.rev.minor[1]) };
  }
  const base = g.pkg ? (g.pkg.names[field(rd(g.pkg.reg), g.pkg.shift, 0x7)] ?? `Unknown ${g.name}`) : g.name;
  return {
    description: `${base} (revision v${revision.major}.${revision.minor})`, revision, mac: macText(macFromWords(rd(g.mac), rd(g.mac + 4))),
    features: [...g.features], crystalMHz: g.crystal, secureBoot: (rd(g.s.bootReg) & g.s.bootMask) !== 0, flashEncryption: (popcount(rd(g.s.cryptReg) & g.s.cryptMask) & 1) === 1,
  };
}

export const CHIP_NAMES = Object.freeze({
  ...Object.fromEntries(Object.entries(DEFS).map(([k, d]) => [k, d.name])),
  ...Object.fromEntries(Object.entries(GENERIC).map(([k, g]) => [k, g.name])),
});

export function spiPadRegisters(chipKey) {
  return chipKey === 'esp32' ? [efuse32(3), efuse32(5)] : [];
}

export function spiPads(chipKey, regs) {
  if (chipKey !== 'esp32') return null;
  const get = regs instanceof Map ? (a) => regs.get(a) : (a) => regs?.[a];
  const w3 = get(efuse32(3)); const w5 = get(efuse32(5));
  if (w3 === undefined || w3 === null || w5 === undefined || w5 === null) return null;
  return { clk: field(w5, 0, 0x1F), q: field(w5, 5, 0x1F), d: field(w5, 10, 0x1F), hd: field(w3, 4, 0x1F), cs: field(w5, 15, 0x1F) };
}

export function spiAttachValue(chipKey, regs) {
  const p = spiPads(chipKey, regs);
  if (!p) return 0;
  return ((p.hd << 24) | (p.cs << 18) | (p.d << 12) | (p.q << 6) | p.clk) >>> 0;
}

export function infoRegisters(chipKey) {
  const list = DEFS[chipKey] ? DEFS[chipKey].regs : GENERIC[chipKey] ? genericRegs(GENERIC[chipKey]) : null;
  return list ? [...new Set(list)] : null;
}

export function spiFlashRegs(chipKey) {
  const base = DEFS[chipKey]?.spiBase ?? GENERIC[chipKey]?.spiBase;
  if (base === undefined) return null;
  const l = chipKey === 'esp32' ? SPI_LAYOUT_ESP32 : SPI_LAYOUT_NEW;
  return { base, cmd: base + l.cmd, usr: base + l.usr, usr1: base + l.usr1, usr2: base + l.usr2, w0: base + l.w0, mosiDlen: base + l.mosiDlen, misoDlen: base + l.misoDlen, rdid: FLASH_RDID };
}

export function decodeChipInfo(chipKey, regs, { baud = 115200, flashId = null } = {}) {
  const name = CHIP_NAMES[chipKey];
  if (!name) return null;
  const get = regs instanceof Map ? (a) => regs.get(a) : (a) => regs?.[a];
  const rd = (a) => { const v = get(a); if (v === undefined || v === null) throw MISSING; return u(v); };
  let part = null;
  try { part = DEFS[chipKey] ? DEFS[chipKey].decode(rd, { baud }) : genericDecode(GENERIC[chipKey], rd); } catch (e) { if (!(e instanceof Missing)) throw e; }
  const info = { chip: name, chipKey, description: null, revision: null, mac: null, features: null, crystalMHz: null, flash: decodeFlashId(flashId), security: { secureBoot: null, flashEncryption: null } };
  if (part) Object.assign(info, { description: part.description, revision: part.revision, mac: part.mac, features: part.features, crystalMHz: part.crystalMHz, security: { secureBoot: part.secureBoot, flashEncryption: part.flashEncryption } });
  const pads = spiPads(chipKey, regs);
  if (pads) info.flash.pads = pads;
  return info;
}
