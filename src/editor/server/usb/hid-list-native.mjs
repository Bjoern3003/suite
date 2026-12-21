import { fallbackName } from './hid-id.mjs';
import { KNX_PAIRS, isKnxHid } from './knx-hid.mjs';
import { failureReason } from './usb-error.mjs';

const WINDOWS_PATH = /^\\\\\?\\hid#vid_([0-9a-f]{4})&pid_([0-9a-f]{4})(?:&mi_([0-9a-f]{2}))?(?:&col([0-9a-f]{2}))?#([^#\s"]+)#\{[0-9a-f-]+\}$/i;
const MAC_PATH = /^DevSrvsID:(\d+)$/;
const VENDOR_PAGE = 0xFF00;

export const openDevices = new Set();

export function parsePath(platform, path) {
  const text = String(path ?? '');
  if (platform === 'darwin') {
    const id = MAC_PATH.exec(text)?.[1];
    return id ? { interfaceNumber: null, collection: null, port: id } : null;
  }
  const m = WINDOWS_PATH.exec(text);
  if (!m) return null;
  const hex = (s) => (s ? parseInt(s, 16) : null);
  return { vendorId: hex(m[1]), productId: hex(m[2]), interfaceNumber: hex(m[3]), collection: hex(m[4]), port: m[5].replace(/&[0-9a-f]{4}$/i, '') };
}

function choose(entries) {
  const vendor = (d) => d.usagePage >= VENDOR_PAGE;
  const same = (a, b) => a.vendorId === b.vendorId && a.productId === b.productId && a.serial === b.serial;
  const paths = new Set();
  return entries.filter((d) => vendor(d) || !entries.some((o) => same(d, o) && vendor(o))).filter((d) => !paths.has(d.path) && paths.add(d.path));
}

export function createNativeCollector({ platform, load, queryTimeoutMs = 5000 }) {
  let known = new Map();
  let pending = null;

  function describe(entry, before) {
    const { path, vendorId, productId } = entry;
    const at = parsePath(platform, path);
    if (!at || !isKnxHid(entry)) return null;
    const old = before.find((o) => o.path === path) ?? {};
    const text = (value, last) => String(value ?? '').replaceAll('\0', '').trim() || last || null;
    const manufacturer = text(entry.manufacturer, old.manufacturer);
    const interfaceNumber = platform === 'darwin' && entry.interface > 0 ? entry.interface : at.interfaceNumber;
    return {
      vendorId, productId, serial: text(entry.serialNumber, old.serial), name: text(entry.product, old.name),
      manufacturer: /^\(.*\)$/.test(manufacturer ?? '') ? null : manufacturer,
      path, usagePage: entry.usagePage ?? 0, port: at.port, interfaceNumber, collection: at.collection,
    };
  }

  async function query(hid, vendorId, productId) {
    if (pending) throw new Error('timeout');
    const answer = hid.devicesAsync(vendorId, productId);
    const back = () => { pending = null; };
    pending = answer;
    answer.then(back, back);
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), queryTimeoutMs); });
    timer.unref?.();
    try { return await Promise.race([answer, late]); } finally { clearTimeout(timer); }
  }

  function carry(before, now) {
    const replaced = (old) => now.some((d) => d.serial === old.serial && !before.some((o) => o.path === d.path));
    return before.filter((o) => !o.missed && !now.some((d) => d.path === o.path) && !replaced(o)).map((o) => ({ ...o, missed: true }));
  }

  return async (stopped = () => false) => {
    const hid = load();
    const next = new Map();
    for (const [vendorId, productId] of KNX_PAIRS) {
      if (stopped()) return null;
      const pair = `${vendorId}:${productId}`;
      const same = (d) => d?.vendorId === vendorId && d.productId === productId;
      const before = known.get(pair) ?? [];
      if (before.length && [...openDevices].some(same)) { next.set(pair, before.map((d) => ({ ...d, missed: false }))); continue; }
      let entries;
      try { entries = await query(hid, vendorId, productId); } catch (e) { return { devices: null, error: { code: 'usbQuery', message: failureReason(e) } }; }
      const now = entries.map((d) => describe(d, before)).filter(same);
      next.set(pair, [...now, ...carry(before, now)]);
    }
    known = next;
    const chosen = choose([...known.values()].flat());
    const twins = (d) => chosen.filter((o) => ['vendorId', 'productId', 'serial', 'interfaceNumber'].every((k) => o[k] === d[k])).length;
    return {
      devices: chosen.map((d) => ({ ...d, name: d.name ?? fallbackName(d.vendorId, d.productId), port: platform === 'darwin' && twins(d) === 1 ? 'any' : d.port })),
      error: null,
    };
  };
}
