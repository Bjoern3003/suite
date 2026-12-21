import nodeFs from 'node:fs';
import { createNativeCollector } from './hid-list-native.mjs';
import { createLinuxCollector } from './hid-list-linux.mjs';
import { withIds } from './hid-id.mjs';
import { timingOf } from './knx-hid.mjs';
import { NATIVE_PLATFORMS, nodeHid } from './node-hid.mjs';
import { failureReason } from './usb-error.mjs';

const order = (a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }) || (a.id < b.id ? -1 : 1);

export function createHidList({
  platform = process.platform, load = nodeHid, fs = nodeFs, setTimer = setTimeout, clearTimer = clearTimeout, intervalMs = 3000, queryTimeoutMs,
} = {}) {
  const collect = NATIVE_PLATFORMS.includes(platform) ? createNativeCollector({ platform, load, queryTimeoutMs }) : platform === 'linux' ? createLinuxCollector({ fs }) : null;
  let supported = collect !== null;
  const listeners = { change: new Set(), status: new Set() };
  let devices = new Map();
  let running = false;
  let timer = null;
  let generation = 0;
  let inflight = null;
  let error = supported ? null : { code: 'usbUnsupported', message: platform };

  const emit = (type, payload) => { for (const l of [...listeners[type]]) { try { l.fn(payload); } catch { } } };
  const status = () => ({ running, ok: error === null, supported, error: error ? { ...error } : null });
  let reported = JSON.stringify(status());
  const reportStatus = () => { const s = JSON.stringify(status()); if (s !== reported) { reported = s; emit('status', status()); } };

  function apply(found) {
    const old = devices;
    devices = new Map(withIds(found).sort(order).map((d) => [d.id, { ...d, timing: timingOf(d) }]));
    for (const [id, device] of old) if (!devices.has(id)) emit('change', { type: 'removed', device: { ...device } });
    for (const [id, device] of devices) {
      if (!old.has(id)) emit('change', { type: 'added', device: { ...device } });
      else if (JSON.stringify(old.get(id)) !== JSON.stringify(device)) emit('change', { type: 'updated', device: { ...device } });
    }
  }

  async function round() {
    const mine = generation;
    let found = null;
    let failed = null;
    try { found = await collect(() => mine !== generation); } catch (e) { failed = e; }
    if (failed?.code === 'usbUnsupported') {
      supported = false;
      running = false;
      error = { code: failed.code, message: failed.detail };
      reportStatus();
      return;
    }
    if (mine !== generation) return;
    error = failed ? { code: String(failed.code ?? 'error'), message: failureReason(failed) } : found.error;
    if (found?.devices) apply(found.devices);
    reportStatus();
  }

  async function scan() {
    if (!supported) return status();
    inflight ??= round().finally(() => { inflight = null; });
    await inflight;
    return status();
  }

  function schedule() {
    const mine = generation;
    timer = setTimer(async () => { await scan(); if (running && mine === generation) schedule(); }, intervalMs);
    timer?.unref?.();
  }

  return {
    async start() {
      if (running || !supported) return status();
      running = true;
      const mine = generation;
      if (inflight) await inflight;
      if (mine === generation) await scan();
      if (running && mine === generation) schedule();
      return status();
    },
    stop() {
      if (!running) return;
      running = false;
      generation += 1;
      clearTimer(timer);
      timer = null;
      reportStatus();
    },
    list: () => [...devices.values()].map((d) => ({ ...d })),
    status,
    scan,
    on(event, fn) {
      const entry = { fn };
      listeners[event].add(entry);
      return () => { listeners[event].delete(entry); };
    },
  };
}
