import { fallbackName } from './hid-id.mjs';
import { isKnxHid } from './knx-hid.mjs';

const BUS_USB = 3;

export function parseUevent(text) {
  return Object.fromEntries(String(text ?? '').split('\n').map((l) => /^([A-Z_]+)=(.*)$/.exec(l.trim())).filter(Boolean).map((m) => [m[1], m[2].trim()]));
}

export function hidIds(uevent) {
  const m = /^([0-9A-F]+):([0-9A-F]+):([0-9A-F]+)$/i.exec(uevent.HID_ID ?? '');
  return m ? { bus: parseInt(m[1], 16), vendorId: parseInt(m[2], 16), productId: parseInt(m[3], 16) } : null;
}

export function createLinuxCollector({ fs }) {
  const fsp = fs.promises;
  let cache = new Map();
  const text = async (file) => { try { return String(await fsp.readFile(file, 'utf8')).trim() || null; } catch { return null; } };

  async function describe(node, dir) {
    const uevent = parseUevent(await text(`${dir}/uevent`));
    const ids = hidIds(uevent);
    if (ids?.bus !== BUS_USB || !isKnxHid(ids)) return null;
    const { vendorId, productId } = ids;
    let usbDir = dir;
    let interfaceNumber = null;
    while (usbDir && await text(`${usbDir}/idVendor`) === null) {
      interfaceNumber ??= await text(`${usbDir}/bInterfaceNumber`);
      usbDir = usbDir.slice(0, usbDir.lastIndexOf('/'));
    }
    const of = async (name) => (usbDir ? text(`${usbDir}/${name}`) : null);
    const several = Number(await of('bNumInterfaces')) > 1;
    return {
      vendorId, productId, serial: uevent.HID_UNIQ || await of('serial'),
      name: uevent.HID_NAME || fallbackName(vendorId, productId), manufacturer: await of('manufacturer'),
      path: `/dev/${node}`,
      port: uevent.HID_PHYS?.replace(/\/input\d+$/, '') || usbDir.split('/').pop() || node,
      interfaceNumber: several && interfaceNumber !== null ? parseInt(interfaceNumber, 16) : null, collection: null,
    };
  }

  return async () => {
    let nodes;
    try { nodes = (await fsp.readdir('/sys/class/hidraw')).filter((n) => /^hidraw\d+$/.test(n)); } catch (e) { if (e?.code === 'ENOENT') return { devices: [], error: null }; throw e; }
    nodes.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    const next = new Map();
    const out = [];
    for (const node of nodes) {
      try {
        const dir = await fsp.realpath(`/sys/class/hidraw/${node}/device`);
        const key = `${node} ${dir}`;
        const device = cache.has(key) ? cache.get(key) : await describe(node, dir);
        next.set(key, device);
        if (!device) continue;
        await fsp.access(device.path);
        out.push(device);
      } catch { }
    }
    cache = next;
    return { devices: out, error: null };
  };
}
