import { FEATURE, FEATURE_SERVICE, featureGet, featureSet, parseFeature, supportedEmis, connectedOf } from '../../core/usb/device-feature.js';
import { PROTOCOL, CEMI_ID } from '../../core/usb/hid-frame.js';
import { M_RESET_IND } from '../../core/usb/local-cemi.js';
import { rfLinkFrame } from '../../core/cemi-rf.js';
import { parseLData } from '../../../shared/core/line-scan.js';
import { hexText } from '../../../shared/core/hex.js';
import { createUsbLink, within } from './usb-link.mjs';
import { setupCemi, setCemiMode, readFeature, featureResponse, knxMessage, readProperty, writeProperty } from './usb-setup.mjs';
import { usbError } from './usb-error.mjs';

export const USB_TIMING = Object.freeze({
  featureMs: [1000, 2000],
  gapMs: 200,
  emiMs: 400,
  modeMs: [1000, 1000],
  readMs: 500,
  conMs: 3000,
  writeMs: 5000,
  flushMs: 1000,
  closeMs: 3000,
});
const RESTORES = 3;

const L_DATA_IND = 0x29;
const L_DATA_CON = 0x2e;
const L_BUSMON_IND = 0x2b;

function confirmKey(cemi) {
  const at = 2 + cemi[1];
  return `${cemi[at + 1] & 0x80}/${hexText(cemi.subarray(at + 4, at + 6))}/${hexText(cemi.subarray(at + 7))}`;
}

export async function openUsbSession({ port, busmon = false, timing = {}, device = null, signal = null, onFrame = () => {}, onLoss = () => {}, onStatus = () => {}, onEvent = () => {} }) {
  const T = { ...USB_TIMING, ...timing };
  const info = { ia: null, maxApdu: 15, medium: null, serial: null, manufacturer: null, mask: null, busConnected: null };
  let state = 'opening';
  let several = false;
  let live = false;
  let resets = 0;
  let restoring = null;
  let pending = null;
  let queue = Promise.resolve();
  let writing = Promise.resolve();
  let closing = null;

  const call = (fn, ...args) => { try { fn(...args); } catch { } };
  const event = (name, fields = {}) => call(onEvent, name, fields);

  const link = createUsbLink({ port, writeMs: T.writeMs, onMessage, onDrop: (reason) => event('report-dropped', { reason }), onLost: lose });
  const ctx = { link, T, busmon, onEvent: event, live: () => { live = true; } };

  function onMessage(message) {
    if (message.protocol === PROTOCOL.FEATURE) { onFeature(parseFeature(message)); return; }
    if (isReset(message)) { onReset(); return; }
    if (message.sub !== CEMI_ID) { event('frame-dropped', { reason: 'emi' }); return; }
    const { body } = message;
    if (live && (busmon ? body[0] === L_BUSMON_IND : body[0] === L_DATA_IND || body[0] === L_DATA_CON)) deliver(body);
  }
  const isReset = ({ sub, body }) => sub === CEMI_ID && body[0] === M_RESET_IND;
  function deliver(cemi) {
    if (pending && cemi[0] === L_DATA_CON && confirmKey(cemi) === pending.key) pending.settle();
    call(onFrame, cemi);
  }
  function onFeature(feature) {
    if (feature?.id !== FEATURE.BUS_STATUS || feature.service !== FEATURE_SERVICE.INFO) return;
    const connected = connectedOf(feature.data);
    if (connected === null || connected === info.busConnected) return;
    info.busConnected = connected;
    if (state === 'open') call(onStatus, { ...info });
  }

  async function selectFormat() {
    if (!several) return;
    await link.send(featureSet(FEATURE.ACTIVE_EMI, [CEMI_ID]));
    await link.pause(device?.timing?.[1] ?? T.emiMs);
  }
  async function restore() {
    for (let i = 0; resets > 0; i++) {
      if (i === RESTORES) throw usbError('usbInit', 'interface keeps restarting');
      resets = 0;
      try {
        await selectFormat();
        await setCemiMode(ctx);
      } catch (e) { if (!resets) throw e; }
    }
  }
  function onReset() {
    if (state !== 'open' && state !== 'opening') return;
    resets++;
    live = false;
    event('reset');
    if (state !== 'open' || restoring) return;
    pending?.settle();
    restoring = restore().catch(lose).finally(() => { restoring = null; });
  }

  function send(cemi, { onStart } = {}) {
    if (busmon) return Promise.reject(usbError('passive'));
    let frame = Uint8Array.from(cemi ?? []);
    if (parseLData(frame)?.kind !== 'req') return Promise.reject(usbError('frameNotAllowed'));
    if (info.medium === 'RF') frame = rfLinkFrame(frame);
    const job = queue.then(() => sendNow(frame, onStart));
    queue = job.then((confirmed) => confirmed.promise, () => {});
    return job.then(() => {});
  }
  async function sendNow(frame, onStart) {
    while (restoring) await restoring;
    if (state !== 'open') throw usbError('usbGone', 'closed');
    onStart?.(frame);
    const confirmed = {};
    confirmed.promise = new Promise((resolve) => {
      confirmed.settle = () => { clearTimeout(confirmed.timer); if (pending === confirmed) pending = null; resolve(); };
    });
    confirmed.key = confirmKey(frame);
    pending = confirmed;
    const sent = link.send(knxMessage(frame));
    writing = sent.catch(() => {});
    try { await sent; } catch (e) { confirmed.settle(); throw e; }
    if (pending === confirmed) confirmed.timer = setTimeout(() => { event('no-confirm'); confirmed.settle(); }, T.conMs);
    return confirmed;
  }

  const closePort = () => within(Promise.resolve(port.close()).then(() => true, () => true), T.closeMs);
  function lose(error) {
    if (state !== 'open') return;
    state = 'lost';
    link.stop(error);
    pending?.settle();
    closePort();
    call(onLoss, error.code, error.detail ?? '');
  }
  async function shut() {
    state = 'closed';
    pending?.settle();
    await within(writing, T.flushMs);
    link.stop(usbError('usbGone', 'closed'));
    await closePort();
    event('closed');
  }
  const close = () => (closing ??= shut());

  async function setup() {
    if (device?.timing?.[0]) await link.pause(device.timing[0]);
    const supported = await link.request(featureGet(FEATURE.SUPPORTED_EMI), featureResponse(FEATURE.SUPPORTED_EMI, 2), { waits: T.featureMs, gapMs: T.gapMs });
    if (!supported) throw usbError('usbNoKnx');
    const emis = supportedEmis(supported);
    if (!emis.cemi) throw usbError('usbNoEmi', hexText(supported));
    several = emis.several;
    resets = 0;
    await selectFormat();
    const word = (data) => data && ((data[0] << 8) | data[1]);
    info.mask = word(await readFeature(ctx, FEATURE.DEVICE_DESCRIPTOR, 2));
    info.manufacturer = word(await readFeature(ctx, FEATURE.MANUFACTURER, 2));
    Object.assign(info, await setupCemi(ctx));
    const connected = await readFeature(ctx, FEATURE.BUS_STATUS, 1);
    if (connected) info.busConnected = connectedOf(connected);
    if (resets) await restore();
    if (link.ended) throw link.ended;
    if (state === 'opening') state = 'open';
  }
  let onAbort = null;
  const aborted = new Promise((_, reject) => { onAbort = () => reject(usbError('closed')); });
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    if (signal?.aborted) throw usbError('closed');
    const ready = setup();
    ready.catch(() => {});
    await Promise.race([ready, aborted]);
  } catch (e) {
    await shut();
    throw e;
  } finally { signal?.removeEventListener('abort', onAbort); }
  event('opened', { ...info });
  const property = { read: (prop) => readProperty(ctx, prop), write: (prop, data) => writeProperty(ctx, prop, data) };
  return { get info() { return { ...info }; }, send, close, property };
}
