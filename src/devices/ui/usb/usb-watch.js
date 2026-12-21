import { classifyUsb, isCandidate, isAutoAsk, resetRisk, REQUEST_FILTERS } from '../../usb/usb-ids.mjs';
import { readInfo } from '../../usb/usb-session.mjs';

export const RETRY_DELAYS_MS = Object.freeze([2500, 6000]);
const RETRY_STATES = new Set(['no-answer', 'busy-or-denied', 'open-failed']);
const INFO_FIELDS = ['serial', 'firmwareName', 'firmwareVersion', 'firmwareNumber', 'mask', 'knxType', 'individualAddress', 'configured', 'applicationVersion', 'applicationNumber', 'deviceId', 'deviceName'];
const blankInfo = () => Object.fromEntries(INFO_FIELDS.map((k) => [k, null]));
const hex4 = (n) => (n ?? 0).toString(16).padStart(4, '0');
const autoOf = (cls) => isAutoAsk(cls) && !resetRisk(cls);

export function createUsbWatch({
  serial = globalThis.navigator?.serial, canAutoAsk = () => true, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, session = readInfo,
  retryDelaysMs = RETRY_DELAYS_MS,
} = {}) {
  const available = !!serial && typeof serial.getPorts === 'function';
  const entries = new Map();
  const listeners = new Set();
  let counter = 0;
  let running = false;
  const asked = new Set();
  const askedKey = (v, p) => `${hex4(v)}:${hex4(p)}`;

  const emit = (type, device) => { for (const fn of [...listeners]) { try { fn({ type, device: { ...device, usb: { ...device.usb } } }); } catch { } } };
  const isLive = (entry) => [...entries.values()].includes(entry);

  function addPort(port) {
    if (entries.has(port)) return entries.get(port).device;
    let usb = {};
    try { usb = port.getInfo?.() ?? {}; } catch { }
    const vendorId = usb.usbVendorId;
    const productId = usb.usbProductId;
    const cls = classifyUsb(vendorId, productId);
    if (!isCandidate(cls)) return null;
    counter += 1;
    const auto = autoOf(cls) || (resetRisk(cls) && isAutoAsk(cls) && asked.has(askedKey(vendorId, productId)));
    const device = {
      id: `usb:${hex4(vendorId)}:${hex4(productId)}:${counter}`, source: 'usb', path: null,
      usb: { vendorId, productId: productId ?? null }, chip: cls.chip, kind: cls.kind, label: cls.label, certain: cls.certain,
      state: auto ? 'asking' : 'found', auto, ...blankInfo(), since: now(),
    };
    const entry = { device, port, retry: 0, timer: null, token: 0 };
    entries.set(port, entry);
    if (device.auto && !canAutoAsk(device)) { device.state = 'found'; device.auto = false; }
    emit('added', device);
    if (device.auto) run(entry);
    return device;
  }

  function remove(port) {
    const entry = entries.get(port);
    if (!entry) return;
    entries.delete(port);
    entry.token += 1;
    if (entry.timer !== null) clearTimer(entry.timer);
    emit('removed', entry.device);
  }

  async function run(entry) {
    const token = ++entry.token;
    if (entry.device.state !== 'asking') { entry.device.state = 'asking'; emit('updated', entry.device); }
    let res;
    try {
      res = await session({ port: entry.port, ident: classifyUsb(entry.device.usb.vendorId, entry.device.usb.productId), setTimer, clearTimer });
    } catch (e) {
      res = { status: 'open-failed', info: null, reason: String(e?.message ?? e) };
    }
    if (entry.token !== token || !isLive(entry)) return;
    Object.assign(entry.device, blankInfo(), res.info ? Object.fromEntries(INFO_FIELDS.map((k) => [k, res.info[k] ?? null])) : {});
    entry.device.state = res.status;
    emit('updated', entry.device);
    if (entry.device.auto && RETRY_STATES.has(res.status) && entry.retry < retryDelaysMs.length) {
      const delay = retryDelaysMs[entry.retry];
      entry.retry += 1;
      entry.timer = setTimer(() => { entry.timer = null; if (running && isLive(entry)) run(entry); }, delay);
    }
  }

  const onConnect = (e) => { const p = e?.port ?? e?.target; if (running && p) addPort(p); };
  const onDisconnect = (e) => { const p = e?.port ?? e?.target; if (p) remove(p); };

  async function start() {
    if (!available) return { available: false };
    if (running) return { available: true };
    running = true;
    serial.addEventListener?.('connect', onConnect);
    serial.addEventListener?.('disconnect', onDisconnect);
    let ports = [];
    try { ports = await serial.getPorts(); } catch { }
    if (running) for (const p of ports) addPort(p);
    return { available: true };
  }

  function stop() {
    if (!running) return;
    running = false;
    serial.removeEventListener?.('connect', onConnect);
    serial.removeEventListener?.('disconnect', onDisconnect);
    for (const p of [...entries.keys()]) remove(p);
  }

  async function requestPort() {
    if (!available || typeof serial.requestPort !== 'function') return null;
    let port;
    try { port = await serial.requestPort({ filters: REQUEST_FILTERS.map((f) => ({ ...f })) }); } catch { return null; }
    if (!port) return null;
    let usb = {};
    try { usb = port.getInfo?.() ?? {}; } catch { }
    const device = addPort(port);
    if (resetRisk(classifyUsb(usb.usbVendorId, usb.usbProductId))) asked.add(askedKey(usb.usbVendorId, usb.usbProductId));
    return device;
  }

  function ask(id) {
    for (const entry of entries.values()) {
      if (entry.device.id !== id) continue;
      if (entry.device.state === 'asking') return false;
      if (resetRisk(classifyUsb(entry.device.usb.vendorId, entry.device.usb.productId))) asked.add(askedKey(entry.device.usb.vendorId, entry.device.usb.productId));
      entry.retry = 0;
      if (entry.timer !== null) { clearTimer(entry.timer); entry.timer = null; }
      run(entry);
      return true;
    }
    return false;
  }

  return {
    available, start, stop, requestPort, ask,
    portOf(id) { for (const e of entries.values()) if (e.device.id === id) return e.port; return null; },
    list: () => [...entries.values()].map((e) => ({ ...e.device, usb: { ...e.device.usb } })),
    on(event, fn) { if (event !== 'change') return () => {}; listeners.add(fn); return () => listeners.delete(fn); },
  };
}
