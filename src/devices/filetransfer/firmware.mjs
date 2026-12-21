import { prepareOtaImage } from '../flash/esp-ota.mjs';
import { inspectFirmware } from '../flash/inspect.mjs';

export const FIRMWARE_PATH = '/firmware.bin';
export const PID_HARDWARE_TYPE = 78;
export const PID_FIRMWARE_REVISION = 25;

export function prepareFirmware({ file, name = '' }) {
  const buf = Buffer.isBuffer(file) ? file : Buffer.from(file ?? []);
  const info = inspectFirmware(buf, name);
  if (info.kind === 'uf2' && info.chip !== 'rp2040') return { ok: false, error: 'not-rp2040', message: `The update over the bus only exists for the RP2040 (file is for ${info.chip}).` };
  if (info.kind === 'invalid') return { ok: false, error: `uf2-${info.error}`, message: `Invalid UF2 file (${info.error}).` };
  const r = prepareOtaImage({ firmware: buf, name, chip: 'rp2040' });
  if (!r.ok) return { ok: false, error: r.error, message: r.message };
  return { ok: true, payload: r.payload, imageKind: r.imageKind, knx: info.kind === 'uf2' ? info.knx : null, name: String(name ?? '') };
}

async function readFirmwareProps(readProperty) {
  try {
    const hw = await readProperty(PID_HARDWARE_TYPE);
    if (!hw || hw.length !== 6) return null;
    const rev = await readProperty(PID_FIRMWARE_REVISION);
    if (!rev || rev.length !== 2) return null;
    return { hw, rev };
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    return null;
  }
}
const deviceOf = ({ hw, rev }) => ({ openKnxId: hw[2], appNumber: hw[3], appVersion: hw[4], appRevision: rev[0] >> 3 });

export async function readDeviceFirmware(readProperty) {
  const p = await readFirmwareProps(readProperty);
  return p ? deviceOf(p) : null;
}

export const firmwareNumberText = ({ openKnxId, appNumber }) => `$${(((openKnxId << 8) | appNumber) & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;
export const firmwareVersionText = ({ appVersion, appRevision }) => `${(appVersion & 0xf0) >> 4}.${appVersion & 0x0f}.${appRevision & 0x1f}`;

export async function readOpenKnxFirmware(readProperty) {
  const p = await readFirmwareProps(readProperty);
  if (!p) return null;
  if (p.hw[0] !== 0 || p.hw[1] !== 0 || p.hw[5] !== 0) return 'foreign';
  const d = deviceOf(p);
  return { firmware: firmwareNumberText(d), version: firmwareVersionText(d) };
}

export function compareFirmware(knx, device) {
  if (!knx || !device) return [];
  if (knx.openKnxId !== device.openKnxId) return ['openKnxId'];
  if (knx.applicationNumber !== device.appNumber) return ['appNumber'];
  if (knx.applicationVersion === device.appVersion) {
    if (knx.firmwareRevision === device.appRevision) return ['same'];
    return knx.firmwareRevision < device.appRevision ? ['older'] : [];
  }
  return knx.applicationVersion < device.appVersion ? ['older'] : [];
}
