import { portOf, usbOf, canAsk, managedKey } from './devices-model.js';
import { askDeviceFields, askRemove } from './devices-dialogs.js';
import { foundSeen, foundFields } from './devices-found.js';
import { normalizeKnxSerial } from '../core/identity.mjs';
import { t } from '../../shared/ui/i18n.js';
import { flashWays, flashJobFor, runningFirmware, presetFirmware, reportedChipsOf, runningVersion, placeOf, deviceIdOf, deviceSnOf } from './flash/flash-model.js';
import { createFlashDialog } from './flash/flash-dialog.js';
import { projectOfNode } from './flash/editor-handoff.js';
import { readChipInfo } from './flash/chip-read.js';
import { chipReadChoice } from './chip-info-model.js';
import { consoleBusy } from './console/console-model.js';
import { filesChoice } from './files/files-model.js';
import { pingChoice, pingTargets, pingKeys, ipOf } from './reachability.js';
import { ApiError } from './api.js';

export { managedKey };

export function createBusyKeys() {
  const counts = new Map();
  return {
    add(key) { counts.set(key, (counts.get(key) ?? 0) + 1); },
    delete(key) { const n = (counts.get(key) ?? 0) - 1; if (n > 0) counts.set(key, n); else counts.delete(key); },
    has: (key) => counts.has(key),
  };
}

export function createDeviceActions({ store, onError, onNote = () => {}, onBeforeFlash = async () => {}, onOpenFiles = () => {}, alive = () => true, hooks = {}, editor = null }) {
  let afterTimer = null;

  const flashEnv = () => ({ webSerial: Boolean(globalThis.navigator?.serial), bridge: typeof globalThis.window?.openknxFlash?.allowPort === 'function' });

  async function guard(fn) {
    try { return await fn(); } catch (e) { if (alive()) onError(e); return null; }
  }

  async function run(action, node, way = null) {
    if (!alive()) return undefined;
    if (action === 'usb') {
      await guard(() => store.requestUsb());
    } else if (action === 'create') {
      const v = await askDeviceFields();
      if (!v || !alive()) return null;
      return guard(() => store.create(v));
    }
    if (!node) return undefined;
    if (action === 'ping') {
      const c = pingChoice(node, store.state, way);
      if (c.enabled) {
        const keys = pingKeys(c);
        keys.forEach((k) => hooks.busy?.add(k));
        hooks.redraw?.();
        try { await guard(() => store.ping({ address: c.address, ip: c.ip })); } finally { keys.forEach((k) => hooks.busy?.delete(k)); hooks.redraw?.(); }
      }
      return undefined;
    }
    if (action === 'ask') {
      const port = portOf(node);
      const usb = usbOf(node);
      if (!canAsk(node, store.state)) return undefined;
      if (port?.path) await guard(() => store.askSerial(port.path));
      else if (usb) await guard(async () => store.askUsb(usb.id));
    } else if (action === 'flash') {
      const ways = flashWays(node, store.state, flashEnv());
      const job = flashJobFor(node, store.state, store.jobVisible);
      if (!ways.length && !job) return undefined;
      const r = await guard(() => createFlashDialog({ store, beforeFlash: onBeforeFlash, deviceName: node.label, ways, job, tile: node.key ?? null, firmware: runningFirmware(node), presetFirmware: presetFirmware(node), reportedChips: reportedChipsOf(node), runningVersion: runningVersion(node), place: placeOf(node), deviceId: deviceIdOf(node), deviceSn: deviceSnOf(node), ip: ipOf(node), editor, setStatus: onNote, project: projectOfNode(node) }).result);
      if (r?.ok && r.mode === 'esp' && alive()) {
        const port = portOf(node);
        const usb = usbOf(node);
        clearTimeout(afterTimer);
        afterTimer = setTimeout(() => { if (alive()) guard(async () => (port?.path ? store.askSerial(port.path) : usb ? store.askUsb(usb.id) : null)); }, 3000);
      }
    } else if (action === 'chipinfo') {
      const c = chipReadChoice(node, store.state, { ...flashEnv(), consoleOpen: consoleBusy(node, store) });
      if (!c.way) return undefined;
      await guard(() => readChipInfo({ store, way: c.way, beforeRead: onBeforeFlash }));
    } else if (action === 'files') {
      const c = filesChoice(node, store.state);
      if (c.target && alive()) onOpenFiles(node, c.target);
    } else if (action === 'adopt' && node.found?.serial) {
      const f = node.found;
      const webOnly = f.usb && !f.port && !f.mdns && !f.drive;
      try {
        return await (webOnly ? store.adopt(f.serial, { source: 'webserial', seen: foundSeen(f) }) : store.adopt(f.serial));
      } catch (e) {
        if (!alive()) return null;
        if (e?.code === 'alreadyManaged') {
          const list = await Promise.resolve(store.reloadManaged?.()).catch(() => null);
          if (!alive()) return null;
          const sn = normalizeKnxSerial(f.serial);
          const known = [...(list ?? store.state.managed ?? new Map()).values()].find((m) => sn && normalizeKnxSerial(m.serial) === sn) ?? null;
          onNote(t('Das Gerät steht schon in der manuellen Liste.'));
          return known;
        }
        onError(e);
        return null;
      }
    } else if (action === 'edit' && node.managed) {
      const v = await askDeviceFields(node.managed, { suggest: node.live ? foundFields(node.live).address : null });
      if (!v || !alive()) return null;
      await guard(() => store.update(node.managed.id, v));
    } else if (action === 'remove' && node.managed) {
      if (!(await askRemove(node.label || node.managed.name)) || !alive()) return null;
      return (await guard(() => store.remove(node.managed.id))) ? true : null;
    }
    return undefined;
  }

  async function pingAll(nodes, way = null, { skip } = {}) {
    const requests = pingTargets(nodes, store.state, way).requests.filter((r) => !skip?.(r));
    if (!requests.length) return;
    watching.add(way);
    try { await store.pingAll(way, requests); } catch (e) {
      if (e?.code === 'busy') { watching.delete(way); return; }
      watching.delete(way);
      if (alive()) onError(e);
    }
  }

  const watching = new Set();
  const follow = () => { for (const [way, r] of store.state.pingRuns) if (r.running && store.windowId && r.owner === store.windowId) watching.add(way); };
  follow();
  const offRuns = store.on((ev) => {
    if (ev.kind === 'loaded') { follow(); return; }
    if (ev.kind !== 'pingrun') return;
    const r = ev.event;
    if (!store.windowId || r.owner !== store.windowId) { watching.delete(r.way); return; }
    if (r.running) { watching.add(r.way); return; }
    if (watching.delete(r.way) && r.error && alive()) onError(new ApiError(500, r.error));
  });

  return { run, pingAll, flashEnv, destroy() { clearTimeout(afterTimer); offRuns(); } };
}
