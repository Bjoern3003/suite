import { openDevices, parsePath } from './hid-list-native.mjs';
import { nodeHid } from './node-hid.mjs';
import { createReportPort } from './report-port.mjs';
import { failureReason, usbError } from './usb-error.mjs';

const NO_RIGHTS = 5;
const OPEN_CODES = {
  win32: { [NO_RIGHTS]: 'usbAccess', 32: 'usbBusy', 2: 'usbGone', 3: 'usbGone', 433: 'usbGone', 1167: 'usbGone' },
  darwin: { 0xE00002C1: 'usbAccess', 0xE00002E2: 'usbAccess', 0xE00002C5: 'usbBusy', 0xE00002D5: 'usbBusy', 0xE00002C0: 'usbGone', 0xE00002D9: 'usbGone' },
};

export function readFailure(platform, e) {
  const text = String(e?.message ?? e);
  if (/WaitForSingleObject/.test(text)) return { number: null, detail: 'timeout', timeout: true, gone: false, noRights: false };
  const found = /\(0x([0-9A-F]{8})\)/i.exec(text)?.[1];
  const number = found ? parseInt(found, 16) : null;
  return {
    number,
    detail: number === null ? failureReason(text) : platform === 'win32' ? `win32 ${number}` : `IOReturn ${found.toUpperCase()}`,
    timeout: false,
    gone: OPEN_CODES[platform][number] === 'usbGone' || /mach entry not found|is disconnected/.test(text),
    noRights: platform === 'win32' && number === NO_RIGHTS,
  };
}

export async function openNativeHid(device, {
  platform = process.platform, load = nodeHid, setTimer = setTimeout, clearTimer = clearTimeout, openTimeoutMs = 20000, settleMs = platform === 'win32' ? 100 : 0, writeTimeoutMs = 1500,
} = {}) {
  const at = parsePath(platform, device?.path);
  if (!at || (platform === 'win32' && (at.vendorId !== device.vendorId || at.productId !== device.productId))) throw usbError('usbOpen', 'bad-path');
  const { HIDAsync } = load();
  const failure = (e) => readFailure(platform, e);
  const lostCode = (f) => (f.noRights ? 'usbBusy' : 'usbGone');
  const openError = (e) => { const f = failure(e); return usbError(f.gone ? 'usbGone' : OPEN_CODES[platform][f.number] ?? 'usbOpen', f.detail); };

  const limited = (promise, ms, onTimeout) => new Promise((resolve, reject) => {
    const t = setTimer(() => onTimeout(resolve, reject), ms);
    t?.unref?.();
    promise.then(resolve, reject).finally(() => clearTimer(t));
  });

  const opening = HIDAsync.open(device.path, { nonExclusive: false });
  let expired = false;
  opening.then((late) => { if (expired) { late.on('error', () => {}); late.close().catch(() => {}); } }, () => {});
  let hid;
  try {
    hid = await limited(opening, openTimeoutMs, (_, reject) => { expired = true; reject(usbError('usbOpen', 'timeout')); });
  } catch (e) { throw e?.code === 'usbOpen' ? e : openError(e); }
  let onError = () => {};
  hid.on('error', (e) => onError(e));
  const entry = { vendorId: device.vendorId, productId: device.productId };
  openDevices.add(entry);
  const release = () => hid.close().catch(() => {}).finally(() => openDevices.delete(entry));

  let info;
  try { info = await hid.getDeviceInfo(); } catch (e) { await release(); throw openError(e); }
  if (info?.vendorId !== device.vendorId || info.productId !== device.productId) {
    await release();
    throw usbError('usbGone', 'device changed');
  }

  let writing = Promise.resolve();
  const { port, deliver, lost } = createReportPort({
    async transmit(report) {
      const t = setTimer(() => lost('timeout', 'usbWrite'), writeTimeoutMs);
      t?.unref?.();
      const write = hid.write(Buffer.from(report));
      writing = write.catch(() => {});
      let written;
      try { written = await write; } catch (e) {
        const f = failure(e);
        if (f.timeout) lost(f.detail, 'usbWrite');
        else if (f.gone || f.noRights) lost(f.detail, lostCode(f));
        throw usbError('usbWrite', f.detail);
      } finally { clearTimer(t); }
      if (written < report.length) throw usbError('usbWrite', `${written}/${report.length}`);
    },
    async shutdown() {
      hid.removeAllListeners('data');
      await writing;
      await release();
    },
  });

  let refuse = null;
  onError = (e) => {
    const f = failure(e);
    if (refuse) refuse(usbError(lostCode(f), f.detail));
    else lost(f.detail, lostCode(f));
  };
  const refused = new Promise((_, reject) => { refuse = reject; });
  hid.on('data', (data) => deliver(Uint8Array.from(data)));
  try {
    if (settleMs > 0) await limited(refused, settleMs, (resolve) => resolve());
  } catch (e) {
    await port.close();
    throw e;
  }
  refuse = null;
  return port;
}
