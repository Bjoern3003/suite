
export const FLASH_PORT_CHANNEL = 'openknx-devices:flash-port';
export const FLASH_PORT_CANCEL_CHANNEL = 'openknx-devices:flash-port-cancel';
export const FLASH_PORT_TTL_MS = 5_000;

const NAME_OK = /^[^\u0000-\u001f\u007f]{1,128}$/;
const baseName = (n) => String(n).split(/[\\/]/).pop().trim().toLowerCase();
const num = (v) => (v === undefined || v === null || v === '' ? null : Number(v));

function cleanIdent(ident) {
  if (!ident || typeof ident !== 'object') return null;
  const out = {};
  for (const k of ['vendorId', 'productId']) { const n = num(ident[k]); if (Number.isInteger(n) && n >= 0 && n <= 0xFFFF) out[k] = n; }
  if (typeof ident.serialNumber === 'string' && ident.serialNumber && ident.serialNumber.length <= 128 && NAME_OK.test(ident.serialNumber)) out.serialNumber = ident.serialNumber;
  return Object.keys(out).length ? out : null;
}

export function createFlashPortGate({ now = () => Date.now(), ttlMs = FLASH_PORT_TTL_MS } = {}) {
  let wanted = null;
  const live = () => {
    if (wanted && now() > wanted.until) wanted = null;
    return wanted;
  };
  return {
    allow(portName, ident = null) {
      if (typeof portName !== 'string' || !NAME_OK.test(portName) || !portName.trim()) return false;
      wanted = { name: baseName(portName), ident: cleanIdent(ident), until: now() + ttlMs };
      return true;
    },
    isOpen: () => !!live(),
    select(portList) {
      const w = live();
      wanted = null;
      if (!w || !Array.isArray(portList)) return '';
      const identOk = (p) => (w.ident?.vendorId === undefined || num(p.vendorId) === w.ident.vendorId)
        && (w.ident?.productId === undefined || num(p.productId) === w.ident.productId)
        && (w.ident?.serialNumber === undefined || p.serialNumber === w.ident.serialNumber);
      const named = (p) => typeof p?.portName === 'string' && identOk(p);
      const exact = portList.find((p) => named(p) && baseName(p.portName) === w.name);
      if (exact) return exact.portId ?? '';
      const twin = /^cu\./.test(w.name) ? `tty.${w.name.slice(3)}` : /^tty\./.test(w.name) ? `cu.${w.name.slice(4)}` : null;
      const alt = twin ? portList.filter((p) => named(p) && baseName(p.portName) === twin) : [];
      return alt.length === 1 ? (alt[0].portId ?? '') : '';
    },
    cancel() { wanted = null; },
  };
}
