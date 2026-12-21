import { parseUf2, checkUf2ForDevice, parseFirmwareNumber, formatFirmwareNumber } from './uf2.mjs';
import { classifyEspImage } from './esp-image.mjs';
import { isGzip } from './uf2-bin.mjs';

export function inspectFirmware(buffer, name = '', deviceFirmware = null) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer ?? []);
  const base = { size: buf.length, name: String(name ?? ''), chip: null, knx: null, error: null, check: null };
  if (isGzip(buf)) return { ...base, kind: 'gzip' };
  const uf2 = parseUf2(buf);
  if (uf2.ok) {
    const knx = uf2.knx ? { ...uf2.knx, firmwareNumberText: formatFirmwareNumber(uf2.knx.firmwareNumber) } : null;
    const check = deviceFirmware ? checkUf2ForDevice(uf2, { firmwareNumber: deviceFirmware }) : null;
    return { ...base, kind: 'uf2', chip: uf2.chip, family: uf2.family, blocks: uf2.blocks, knx, check: check ? { ...check, expectedText: check.expected === null ? null : formatFirmwareNumber(check.expected), actualText: check.actual === null ? null : formatFirmwareNumber(check.actual) } : null };
  }
  const cls = classifyEspImage(buf, name);
  if (cls.kind === 'app') return { ...base, kind: 'esp-app', chip: cls.chip };
  if (cls.kind === 'complete') return { ...base, kind: 'esp-complete', chip: cls.chip, otaApp: cls.otaApp ?? null };
  if (uf2.error === 'empty') return { ...base, kind: 'invalid', error: 'empty' };
  if (cls.kind === 'uf2' || (uf2.error !== 'not-uf2' && uf2.error !== 'esp-image')) return { ...base, kind: 'invalid', error: uf2.error };
  if (/\.bin$/i.test(base.name)) return { ...base, kind: 'bin' };
  return { ...base, kind: 'unknown' };
}

export { parseFirmwareNumber };
