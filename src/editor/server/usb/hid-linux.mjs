import nodeFs from 'node:fs';
import { createReportPort } from './report-port.mjs';
import { parseUevent, hidIds } from './hid-list-linux.mjs';
import { usbError } from './usb-error.mjs';

const OPEN_CODES = { EACCES: 'usbAccess', EPERM: 'usbAccess', EBUSY: 'usbBusy', ENOENT: 'usbGone', ENODEV: 'usbGone', ENXIO: 'usbGone' };
const GONE = new Set(['ENODEV', 'ENXIO']);
const codeOf = (e) => String(e?.code ?? e?.message ?? e);

export async function openLinuxHid(device, {
  fs = nodeFs, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now, activeMs = 2, idleMs = 8, activeForMs = 2000, writeTimeoutMs = 1500,
} = {}) {
  const node = /^\/dev\/(hidraw\d+)$/.exec(String(device?.path ?? ''))?.[1];
  if (!node) throw usbError('usbOpen', 'bad-path');

  const sameDevice = async () => {
    try {
      const ids = hidIds(parseUevent(await fs.promises.readFile(`/sys/class/hidraw/${node}/device/uevent`, 'utf8')));
      return ids?.vendorId === device.vendorId && ids?.productId === device.productId;
    } catch { return false; }
  };
  if (!await sameDevice()) throw usbError('usbGone', 'device changed');
  let fh;
  try { fh = await fs.promises.open(device.path, fs.constants.O_RDWR | (fs.constants.O_NONBLOCK ?? 0)); } catch (e) { throw usbError(OPEN_CODES[codeOf(e)] ?? 'usbOpen', codeOf(e)); }

  if (!await sameDevice()) {
    await fh.close().catch(() => {});
    throw usbError('usbGone', 'device changed');
  }

  let stop = false;
  let wake = null;
  let activeUntil = 0;
  let writing = Promise.resolve();
  const touch = () => { activeUntil = now() + activeForMs; };
  const pause = () => new Promise((resolve) => {
    const t = setTimer(() => wake?.(), now() < activeUntil ? activeMs : idleMs);
    t?.unref?.();
    wake = () => { wake = null; clearTimer(t); resolve(); };
  });

  const { port, deliver, lost } = createReportPort({
    transmit: (report) => new Promise((resolve, reject) => {
      let expired = false;
      const t = setTimer(() => { expired = true; reject(usbError('usbWrite', 'timeout')); }, writeTimeoutMs);
      t?.unref?.();
      writing = writing.then(async () => {
        if (expired || stop) return;
        touch();
        wake?.();
        const { bytesWritten } = await fh.write(report, 0, report.length, null);
        if (bytesWritten === report.length) resolve();
        else reject(usbError('usbWrite', `${bytesWritten}/${report.length}`));
      }).catch((e) => {
        if (GONE.has(codeOf(e))) lost(codeOf(e));
        reject(usbError('usbWrite', codeOf(e)));
      }).finally(() => clearTimer(t));
    }),
    async shutdown() {
      stop = true;
      wake?.();
      await fh.close();
    },
  });

  (async () => {
    const buffer = Buffer.alloc(4096);
    while (!stop) {
      let n = 0;
      try { n = (await fh.read(buffer, 0, buffer.length, null)).bytesRead; } catch (e) {
        if (codeOf(e) === 'EINTR') continue;
        if (codeOf(e) !== 'EAGAIN') { lost(codeOf(e)); return; }
      }
      if (n > 0) { touch(); deliver(Uint8Array.from(buffer.subarray(0, n))); } else if (!stop) await pause();
    }
  })();
  return port;
}
