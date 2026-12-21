
export const IP_OBJECT_TYPE = 11;
const ROUTER_MASK = 0x091a;
const ROUTER_OBJECT_TYPE = 6;
const FRIENDLY_NAME_LENGTH = 30;
const TTL = 0x20;
const ASSIGN_FIXED = 0x01;
const ASSIGN_DHCP = 0x04;
const MULTICAST_DEFAULT = [224, 0, 23, 12];

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join('');
const ipv4Bytes = (text) => {
  const p = String(text ?? '').split('.');
  return p.length === 4 && p.every((x) => /^(0|[1-9]\d{0,2})$/.test(x) && +x <= 255) ? p.map(Number) : null;
};

function multicastBytes(text) {
  return ipv4Bytes(text) ?? MULTICAST_DEFAULT;
}

const TRANSLIT = { ß: 'ss', Æ: 'AE', æ: 'ae', Œ: 'OE', œ: 'oe', Ø: 'O', ø: 'o', Đ: 'D', đ: 'd', Ł: 'L', ł: 'l', '€': 'EUR', '£': 'PS', '–': '-', '—': '-', '‘': "'", '’': "'", '“': '"', '”': '"', '…': '...' };
const transliterate = (s) => [...s.normalize('NFKD').replace(/[̀-ͯ]/g, '')].map((ch) => TRANSLIT[ch] ?? ch).join('');

export function friendlyNameBytes(text) {
  let s = String(text ?? '').trim();
  if ([...s].some((ch) => ch.codePointAt(0) > 0xff)) s = transliterate(s).trim();
  const out = new Uint8Array(FRIENDLY_NAME_LENGTH);
  [...s].slice(0, FRIENDLY_NAME_LENGTH).forEach((ch, i) => { const c = ch.codePointAt(0); out[i] = c <= 0xff ? c : 0x3f; });
  return out;
}

const origin = { kind: 'ets', what: 'ipConfig' };
const object = { type: IP_OBJECT_TYPE, occurrence: 0 };
const writeStep = (pid, data, count = 1) => ({
  op: 'WriteProp', ObjType: IP_OBJECT_TYPE, Occurrence: 0, PropId: pid, StartElement: 1, Count: count, InlineData: hex(data), Verify: true,
  object: { ...object }, dataFrom: 'inline', origin: { ...origin },
});

export function tunnelSlotOwners(slots) {
  const first = slots.findIndex((t) => t.own);
  return slots.map((t, i) => (t.own ? i : (first >= 0 && t.tunneling ? first : null)));
}

function additionalAddressSlots(device, count) {
  const valid = (n) => Number.isInteger(n) && n >= 1 && n <= 255;
  const raw = Array.isArray(device?.tunnels) ? device.tunnels.filter((t) => t?.host !== true) : (device?.additionalAddresses ?? []).map((address) => ({ address }));
  if (!raw.length) return null;
  const noInfo = !raw.some((t) => t?.bus !== undefined);
  const slots = raw.map((t) => {
    const hasBus = noInfo || t?.bus !== undefined;
    return { address: valid(t?.address) ? t.address : null, hasBus, tunneling: hasBus && (!t?.busType || t.busType === 'Tunneling') };
  });
  const out = Array.from({ length: count }, () => null);
  tunnelSlotOwners(slots.map((t) => ({ own: t.hasBus && t.address !== null, tunneling: t.tunneling }))).forEach((o, i) => { if (i < count && o !== null) out[i] = slots[o].address; });
  const extras = [...new Set(slots.filter((t) => !t.hasBus && t.address !== null).map((t) => t.address))].sort((x, y) => x - y).filter((n) => !out.includes(n));
  for (const n of extras) { const i = out.indexOf(null); if (i < 0) break; out[i] = n; }
  return out;
}

function highOctet(address) {
  const m = /^(\d{1,2})\.(\d{1,2})\./.exec(String(address ?? ''));
  return m ? ((+m[1] & 0x0f) << 4) | (+m[2] & 0x0f) : 0;
}

export function ipRouterSteps({ device = {}, multicast = null, application = {} } = {}) {
  if (application?.ipConfig === 'Custom') return { steps: [], issues: [], skipped: 'custom' };
  const issues = [];
  const steps = [];
  steps.push({ op: 'LoadImageProp', ObjType: IP_OBJECT_TYPE, Occurrence: 0, PropId: 64, StartElement: 1, Count: 1, object: { ...object }, origin: { ...origin } });
  steps.push(writeStep(51, [0, 0]));
  steps.push(writeStep(66, multicastBytes(multicast)));
  steps.push(writeStep(67, [TTL]));
  steps.push(writeStep(76, friendlyNameBytes(device.name || device.productText || device.product?.text || ''), FRIENDLY_NAME_LENGTH));
  const cfg = device.ipConfig ?? {};
  const fixed = cfg.assign === 'Fixed';
  steps.push(writeStep(55, [fixed ? ASSIGN_FIXED : ASSIGN_DHCP]));
  if (fixed) {
    for (const [pid, text] of [[60, cfg.ip], [61, cfg.mask], [62, cfg.gateway]]) {
      const b = ipv4Bytes(text);
      if (b) steps.push(writeStep(pid, b));
    }
  }
  const tunnelCount = Array.isArray(device.tunnels) ? device.tunnels.filter((t) => t?.host !== true).length : (device.additionalAddresses ?? []).length;
  const count = Number.isInteger(application?.additionalAddressesCount) ? application.additionalAddressesCount : tunnelCount;
  if (count > 0) {
    const data = new Uint8Array(2 * count).fill(0xff);
    const slots = additionalAddressSlots(device, count);
    if (slots) {
      const hi = highOctet(device.address);
      const emptyHi = /^\d{1,2}\.\d{1,2}\./.test(String(device.address ?? '')) ? hi : 0xff;
      slots.forEach((n, i) => {
        data[2 * i] = n !== null ? hi : emptyHi;
        if (n !== null) data[2 * i + 1] = n;
      });
    }
    steps.push(writeStep(53, data, count));
  }
  return { steps, issues };
}

const isRouterProp = (s) => s.op === 'WriteProp' && (s.ObjType ?? s.object?.type) === ROUTER_OBJECT_TYPE && s.PropId >= 52 && s.PropId <= 55;
const isRouterLoad = (s) => s.op === 'Load' && (s.ObjType ?? s.object?.type ?? s.target?.objectType) === ROUTER_OBJECT_TYPE;

export function ipInsertionPoint(steps, { router = false } = {}) {
  const list = Array.isArray(steps) ? steps : [];
  const last = (fn) => { for (let i = list.length - 1; i >= 0; i--) if (fn(list[i])) return i; return -1; };
  let at = last((s) => s.op === 'Restart');
  if (at < 0) at = last((s) => s.op === 'MasterReset' && s.EraseCode === 1);
  const hasRestart = at >= 0;
  if (at < 0) at = last((s) => s.op === 'Disconnect');
  if (at < 0) at = list.length;
  if (router) {
    const load = last(isRouterLoad);
    if (load >= 0) {
      let j = load + 1;
      while (j < list.length && isRouterProp(list[j])) j++;
      return { at: j, needsRestart: false };
    }
  }
  return { at, needsRestart: !hasRestart && list.some((s) => s.op === 'Disconnect') };
}

export function withIpRouterSteps(steps, options = {}) {
  const list = Array.isArray(steps) ? steps : [];
  const router = (options.mask ?? ROUTER_MASK) === ROUTER_MASK;
  const point = ipInsertionPoint(list, { router });
  const ip = ipRouterSteps(options);
  if (ip.skipped) return { steps: list, issues: ip.issues, inserted: false, skipped: ip.skipped };
  const all = Array.isArray(options.secureSteps) && options.secureSteps.length ? [...ip.steps, ...options.secureSteps] : ip.steps;
  const add = point.needsRestart ? [...all, { op: 'Restart', origin: { ...origin } }] : all;
  const out = [...list.slice(0, point.at), ...add, ...list.slice(point.at)];
  return { steps: out, issues: ip.issues, inserted: true };
}
