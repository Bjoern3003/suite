import nodeFs from 'node:fs';
import { classifyUsb, isCandidate, posixResetRisk } from '../usb/usb-ids.mjs';
import { runCommand, REG_EXE, IOREG_PATH } from '../system/run-command.mjs';
import { parseRegQuery } from '../system/reg-query.mjs';

export const REG_SERIALCOMM = 'HKLM\\HARDWARE\\DEVICEMAP\\SERIALCOMM';
export const REG_ENUM_USB = 'HKLM\\SYSTEM\\CurrentControlSet\\Enum\\USB';
export const REG_ENUM_FTDI = 'HKLM\\SYSTEM\\CurrentControlSet\\Enum\\FTDIBUS';
export const REG_COMPORT_CLASS = 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\DeviceClasses\\{86E0D1E0-8089-11D0-9CE4-08003E301F73}';

const COM = /^COM\d+$/i;
const INSTANCE_KEY = /\\Enum\\USB\\VID_([0-9A-F]{4})&PID_([0-9A-F]{4})((?:&[A-Z]+_[0-9A-F]+)*)\\([^\\]+?)(\\Device Parameters)?$/i;
const FTDI_KEY = /\\Enum\\FTDIBUS\\VID_([0-9A-F]{4})\+PID_([0-9A-F]{4})\+([^\\]*)\\([^\\]+?)\\Device Parameters$/i;
const generated = (instance) => instance.includes('&');

export function windowsPorts({ serialcomm, enumPortName, enumParent, classes, enumFtdi = '' }) {
  const present = new Set(parseRegQuery(serialcomm).flatMap((k) => Object.values(k.values)).map((v) => v.data.trim().toUpperCase()).filter((d) => COM.test(d)));
  if (!present.size) return [];
  const parents = new Map();
  for (const k of parseRegQuery(enumParent)) {
    const m = INSTANCE_KEY.exec(k.key);
    const prefix = k.values.ParentIdPrefix?.data?.trim();
    if (m && prefix) parents.set(prefix.toUpperCase(), { vid: m[1], pid: m[2], instance: m[4] });
  }
  const linked = new Set();
  let lastInstance = null;
  for (const k of parseRegQuery(classes)) {
    if (k.values.DeviceInstance) lastInstance = k.values.DeviceInstance.data.trim().toUpperCase();
    if (/\\Control$/i.test(k.key) && lastInstance && /^0x0*1$/i.test(k.values.Linked?.data?.trim() ?? '')) linked.add(lastInstance);
    if (/\\Control$/i.test(k.key)) lastInstance = null;
  }
  const byCom = new Map();
  for (const k of parseRegQuery(enumPortName)) {
    const m = INSTANCE_KEY.exec(k.key);
    const com = k.values.PortName?.data?.trim().toUpperCase();
    if (!m || !com || !present.has(com)) continue;
    const [, vid, pid, mi, instance] = m;
    let usbSerial = null;
    if (mi) {
      const parent = parents.get(instance.replace(/&[0-9A-F]{4}$/i, '').toUpperCase());
      if (parent && !generated(parent.instance)) usbSerial = parent.instance;
    } else if (!generated(instance)) usbSerial = instance;
    const deviceInstance = `USB\\VID_${vid}&PID_${pid}${mi}\\${instance}`.toUpperCase();
    const entry = { path: com, vendorId: parseInt(vid, 16), productId: parseInt(pid, 16), usbSerial, product: null, manufacturer: null, _linked: linked.has(deviceInstance) };
    byCom.set(com, [...(byCom.get(com) ?? []), entry]);
  }
  for (const k of parseRegQuery(enumFtdi)) {
    const m = FTDI_KEY.exec(k.key);
    const com = k.values.PortName?.data?.trim().toUpperCase();
    if (!m || !com || !present.has(com)) continue;
    const [, vid, pid, rest, sub] = m;
    const usbSerial = rest.length > 1 ? rest.slice(0, -1) : null;
    const entry = {
      path: com, vendorId: parseInt(vid, 16), productId: parseInt(pid, 16), usbSerial, product: null, manufacturer: null,
      _linked: linked.has(`FTDIBUS\\VID_${vid}+PID_${pid}+${rest}\\${sub}`.toUpperCase()),
    };
    byCom.set(com, [...(byCom.get(com) ?? []), entry]);
  }
  const out = [];
  for (const [, list] of byCom) {
    const pick = list.length === 1 ? list[0] : list.find((e) => e._linked);
    if (pick) { const { _linked, ...rest } = pick; out.push(rest); }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }));
}

const CONTAINER_END = new Set(['dict', 'array', 'plist']);
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
const unescapeXml = (s) => s.replace(/&(?:amp|lt|gt|quot|apos);/g, (e) => ENTITIES[e]);

export function parsePlist(xml) {
  const tokens = [...String(xml ?? '').matchAll(/<(\/?)([a-zA-Z]+)(?:\s[^<>]*?)?(\s*\/)?>([^<]*)/g)];
  let i = 0;
  function value() {
    const t = tokens[i++];
    if (!t) return undefined;
    const [, closing, name, selfClose, text] = t;
    if (closing) { i -= 1; return undefined; }
    switch (name) {
      case 'dict': {
        const obj = {};
        if (selfClose) return obj;
        for (;;) {
          const k = tokens[i];
          if (!k) return obj;
          if (k[1]) { i += 1; if (CONTAINER_END.has(k[2])) return obj; continue; }
          if (k[2] !== 'key') { i += 1; continue; }
          i += 1;
          const key = unescapeXml(k[4]);
          if (tokens[i]?.[1] && tokens[i][2] === 'key') i += 1;
          obj[key] = value();
        }
      }
      case 'array': {
        const arr = [];
        if (selfClose) return arr;
        for (;;) {
          const k = tokens[i];
          if (!k) return arr;
          if (k[1]) { i += 1; if (CONTAINER_END.has(k[2])) return arr; continue; }
          arr.push(value());
        }
      }
      case 'integer': case 'real': { i += 1; return Number(text.trim()); }
      case 'true': return true;
      case 'false': return false;
      case 'string': case 'data': case 'date': if (selfClose) return ''; i += 1; return unescapeXml(text);
      default: return undefined;
    }
  }
  while (tokens[i] && tokens[i][2] !== 'array' && tokens[i][2] !== 'dict') i += 1;
  return value();
}

const isUsbInterface = (node) => node.bInterfaceNumber !== undefined || node.IOObjectClass === 'IOUSBHostInterface' || node.IOClass === 'IOUSBHostInterface';

export function macPorts(xml) {
  const root = parsePlist(xml);
  const out = [];
  const seenPaths = new Set();
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  function walk(node, usb) {
    if (Array.isArray(node)) { for (const n of node) walk(n, usb); return; }
    if (!node || typeof node !== 'object') return;
    let cur = usb;
    if (Number.isInteger(node.idVendor) && Number.isInteger(node.idProduct) && !isUsbInterface(node)) {
      cur = {
        vendorId: node.idVendor, productId: node.idProduct, usbSerial: str(node['USB Serial Number'] ?? node.kUSBSerialNumberString),
        product: str(node['USB Product Name'] ?? node.kUSBProductString), manufacturer: str(node['USB Vendor Name'] ?? node.kUSBVendorString),
      };
    }
    if (cur && typeof node.IOCalloutDevice === 'string' && node.IOCalloutDevice) {
      const path = node.IOCalloutDevice.replace(/^\/dev\/tty\./, '/dev/cu.');
      if (!seenPaths.has(path)) { seenPaths.add(path); out.push({ path, ...cur }); }
    }
    walk(node.IORegistryEntryChildren, cur);
  }
  walk(root, null);
  return out;
}

async function linuxPorts(fsp) {
  const names = (await fsp.readdir('/sys/class/tty')).filter((n) => /^tty(?:ACM|USB)\d+$/.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const text = async (file) => { try { const t = String(await fsp.readFile(file, 'utf8')).trim(); return t || null; } catch { return null; } };
  const out = [];
  for (const name of names) {
    let dir;
    try { dir = await fsp.realpath(`/sys/class/tty/${name}/device`); } catch { continue; }
    for (let up = 0; up < 6 && dir && dir !== '/'; up += 1) {
      const vid = await text(`${dir}/idVendor`);
      if (vid !== null) {
        const pid = await text(`${dir}/idProduct`);
        if (/^[0-9a-f]{4}$/i.test(vid) && /^[0-9a-f]{4}$/i.test(pid ?? '')) {
          out.push({ path: `/dev/${name}`, vendorId: parseInt(vid, 16), productId: parseInt(pid, 16), usbSerial: await text(`${dir}/serial`), product: await text(`${dir}/product`), manufacturer: await text(`${dir}/manufacturer`) });
        }
        break;
      }
      dir = dir.slice(0, dir.lastIndexOf('/'));
    }
  }
  return out;
}

export const BOOT_PIDS = Object.freeze({ 0x0003: 'RP2040', 0x000F: 'RP2350' });
const isBoot = (vid, pid) => vid === 0x2E8A && Object.hasOwn(BOOT_PIDS, pid);
const bootEntry = (vendorId, productId, usbSerial, product = null, manufacturer = null) => ({ path: null, boot: true, vendorId, productId, usbSerial, product, manufacturer });

export const REG_USBCCGP_ENUM = 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\usbccgp\\Enum';
export function windowsBootloaders(text) {
  const out = [];
  for (const k of parseRegQuery(text)) {
    for (const [name, v] of Object.entries(k.values)) {
      if (!/^\d+$/.test(name)) continue;
      const m = /^USB\\VID_([0-9A-F]{4})&PID_([0-9A-F]{4})\\(.+)$/i.exec(v.data.trim());
      if (!m) continue;
      const vid = parseInt(m[1], 16);
      const pid = parseInt(m[2], 16);
      if (isBoot(vid, pid)) out.push(bootEntry(vid, pid, generated(m[3]) ? null : m[3]));
    }
  }
  return out;
}

async function linuxBootloaders(fsp) {
  let names;
  try { names = (await fsp.readdir('/sys/bus/usb/devices')).filter((n) => /^\d+-\d+(?:\.\d+)*$/.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })); } catch { return []; }
  const text = async (file) => { try { const t = String(await fsp.readFile(file, 'utf8')).trim(); return t || null; } catch { return null; } };
  const out = [];
  for (const n of names) {
    const dir = `/sys/bus/usb/devices/${n}`;
    const vid = parseInt(await text(`${dir}/idVendor`) ?? '', 16);
    const pid = parseInt(await text(`${dir}/idProduct`) ?? '', 16);
    if (isBoot(vid, pid)) out.push(bootEntry(vid, pid, await text(`${dir}/serial`), await text(`${dir}/product`), await text(`${dir}/manufacturer`)));
  }
  return out;
}

export function macBootloaders(xml) {
  const out = [];
  const seen = new Set();
  const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  (function walk(node) {
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (!node || typeof node !== 'object') return;
    const key = node.IORegistryEntryID ?? node.locationID ?? null;
    const sig = `${node.idVendor}:${node.idProduct}:${node.locationID ?? ""}:${node["USB Serial Number"] ?? ""}`;
    if (!isUsbInterface(node) && isBoot(node.idVendor, node.idProduct) && !(key !== null && seen.has(key)) && !(node.locationID != null && seen.has(sig))) {
      if (key !== null) seen.add(key);
      if (node.locationID != null) seen.add(sig);
      out.push(bootEntry(node.idVendor, node.idProduct, str(node['USB Serial Number'] ?? node.kUSBSerialNumberString), str(node['USB Product Name'] ?? node.kUSBProductString), str(node['USB Vendor Name'] ?? node.kUSBVendorString)));
    }
    walk(node.IORegistryEntryChildren);
  }(parsePlist(xml)));
  return out;
}

export function describePorts(ports, platform = process.platform) {
  const out = [];
  const bootSeen = new Map();
  for (const p of ports) {
    if (p.boot) {
      const model = BOOT_PIDS[p.productId];
      const usbSerial = p.usbSerial ?? null;
      const base = `usbboot:${p.vendorId.toString(16).padStart(4, '0')}:${p.productId.toString(16).padStart(4, '0')}`;
      const n = (bootSeen.get(base) ?? 0) + 1;
      bootSeen.set(base, n);
      out.push({
        id: `${base}:${usbSerial ?? `ohne-seriennummer-${n}`}`, source: 'usb-list', path: null, vendorId: p.vendorId, productId: p.productId, usbSerial, product: p.product ?? null, manufacturer: p.manufacturer ?? null,
        chip: 'rp2040', kind: 'bootloader', label: `Raspberry Pi ${model} Bootloader`, certain: true, model,
        usbSerialOf: usbSerial === null ? null : 'bootloader', manufacturerSerialCandidate: null,
      });
      continue;
    }
    const cls = classifyUsb(p.vendorId, p.productId);
    if (!isCandidate(cls)) continue;
    const bridge = cls.kind === 'uart-bridge';
    const usbSerial = p.usbSerial ?? null;
    out.push({
      id: `serialport:${p.path}`, source: 'usb-list', path: p.path, vendorId: p.vendorId, productId: p.productId, usbSerial, product: p.product ?? null, manufacturer: p.manufacturer ?? null,
      chip: cls.chip, kind: cls.kind, label: cls.label, certain: cls.certain,
      usbSerialOf: usbSerial === null ? null : (bridge ? 'bridge' : 'chip'),
      manufacturerSerialCandidate: usbSerial !== null && !bridge ? usbSerial : null,
      ...(p.access === 'denied' ? { access: 'denied' } : {}),
      ...(posixResetRisk(cls, platform) ? { manualAsk: true } : {}),
    });
  }
  return out;
}

export function createSerialList({
  platform = process.platform, run = runCommand, fs = nodeFs, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, intervalMs = 1500, timeoutMs = 4000,
} = {}) {
  const devices = new Map();
  const listeners = { change: new Set(), status: new Set() };
  let running = false;
  let timer = null;
  let gen = 0;
  let inflight = null;
  let scans = 0;
  let lastScanAt = null;
  let lastDurationMs = null;
  let error = null;
  let lastStatus = '';
  let winCache = { signature: null, ports: [] };

  const emit = (type, payload) => { for (const fn of [...listeners[type]]) { try { fn(payload); } catch { } } };
  const status = () => ({ running, platform, ok: error === null, error: error ? { ...error } : null, scans, lastScanAt, lastDurationMs });
  const reg = (args) => run(REG_EXE, args).catch((e) => { if (e?.code === 1) return String(e.stdout ?? ''); throw e; });

  async function withAccess(ports, { dropMissing = false } = {}) {
    const mode = (fs.constants ?? nodeFs.constants);
    if (typeof fs.promises?.access !== 'function') return ports;
    const checked = await Promise.all(ports.map(async (p) => {
      try { await fs.promises.access(p.path, mode.R_OK | mode.W_OK); return p; } catch (e) {
        if (dropMissing && (e?.code === 'ENOENT' || e?.code === 'ENOTDIR')) return null;
        return e?.code === 'EACCES' || e?.code === 'EPERM' ? { ...p, access: 'denied' } : p;
      }
    }));
    return checked.filter(Boolean);
  }

  async function collect() {
    if (platform === 'linux') return [...await withAccess(await linuxPorts(fs.promises), { dropMissing: true }), ...await linuxBootloaders(fs.promises)];
    if (platform === 'darwin') {
      const xml = await run(IOREG_PATH, ['-r', '-c', 'IOUSBHostDevice', '-l', '-a']);
      return [...await withAccess(macPorts(xml)), ...macBootloaders(xml)];
    }
    if (platform === 'win32') {
      const [serialcomm, ccgp] = await Promise.all([reg(['query', REG_SERIALCOMM]), reg(['query', REG_USBCCGP_ENUM])]);
      const boots = windowsBootloaders(ccgp);
      const signature = serialcomm.trim();
      if (!/COM\d+/i.test(serialcomm)) { winCache = { signature, ports: [] }; return boots; }
      if (winCache.signature !== signature) {
        const [enumPortName, enumParent, classes, enumFtdi] = await Promise.all([
          reg(['query', REG_ENUM_USB, '/s', '/v', 'PortName']), reg(['query', REG_ENUM_USB, '/s', '/v', 'ParentIdPrefix']), reg(['query', REG_COMPORT_CLASS, '/s']),
          reg(['query', REG_ENUM_FTDI, '/s', '/v', 'PortName']),
        ]);
        winCache = { signature, ports: windowsPorts({ serialcomm, enumPortName, enumParent, classes, enumFtdi }) };
      }
      return [...winCache.ports, ...boots];
    }
    return [];
  }

  const same = (a, b) => JSON.stringify({ ...a, since: 0 }) === JSON.stringify({ ...b, since: 0 });

  const identity = (d) => `${d.vendorId}:${d.productId}:${d.usbSerial ?? ''}`;

  function apply(ports) {
    const next = new Map(describePorts(ports, platform).map((d) => [d.id, d]));
    for (const [id, d] of next) {
      let old = devices.get(id);
      if (old && identity(old) !== identity(d)) {
        devices.delete(id);
        emit('change', { type: 'removed', device: { ...old } });
        old = undefined;
      }
      const device = { ...d, since: old?.since ?? now() };
      devices.set(id, device);
      if (!old) emit('change', { type: 'added', device: { ...device } });
      else if (!same(old, device)) emit('change', { type: 'updated', device: { ...device } });
    }
    for (const [id, device] of [...devices]) {
      if (next.has(id)) continue;
      devices.delete(id);
      emit('change', { type: 'removed', device: { ...device } });
    }
  }

  function scan() {
    if (inflight) return inflight.result;
    const myGen = gen;
    const started = now();
    const op = collect();
    const result = new Promise((resolve) => {
      let done = false;
      const finish = (fn) => {
        if (done) return;
        done = true;
        clearTimer(t);
        if (myGen === gen) {
          fn();
          scans += 1;
          lastScanAt = now();
          lastDurationMs = lastScanAt - started;
          const st = status();
          const text = JSON.stringify({ ...st, scans: 0, lastScanAt: 0, lastDurationMs: 0 });
          if (text !== lastStatus) { lastStatus = text; emit('status', st); }
        }
        resolve(status());
      };
      const t = setTimer(() => finish(() => { error = { code: 'timeout', message: `Zeitlimit ${timeoutMs} ms` }; }), timeoutMs);
      t?.unref?.();
      op.then(
        (ports) => { release(); finish(() => { error = null; apply(ports); }); },
        (e) => { release(); finish(() => { error = { code: e?.code === 'ETIMEDOUT' ? 'timeout' : String(e?.code ?? 'error'), message: String(e?.message ?? e) }; }); },
      );
    });
    const entry = { result };
    const release = () => { if (inflight === entry) inflight = null; };
    inflight = entry;
    return result;
  }

  function schedule() {
    if (!running) return;
    const myGen = gen;
    timer = setTimer(() => { (inflight ? Promise.resolve() : scan()).catch(() => {}).finally(() => { if (myGen === gen && running) schedule(); }); }, intervalMs);
    timer?.unref?.();
  }

  return {
    async start() {
      if (running) return status();
      running = true;
      const myGen = gen;
      await scan().catch(() => {});
      if (myGen === gen && running) schedule();
      return status();
    },
    stop() {
      running = false;
      gen += 1;
      if (timer) clearTimer(timer);
      timer = null;
      for (const [, device] of [...devices]) emit('change', { type: 'removed', device: { ...device } });
      devices.clear();
    },
    list: () => [...devices.values()].map((d) => ({ ...d })),
    status, scan,
    on: (type, fn) => { listeners[type]?.add(fn); return () => listeners[type]?.delete(fn); },
  };
}
