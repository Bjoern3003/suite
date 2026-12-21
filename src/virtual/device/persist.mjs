import { N_, format, iaText } from '../bridge/editor-core.mjs';

export const PERSIST_VERSION = 1;
const GAP = 16;

export class StateMismatch extends Error {
  constructor(text, params = null) {
    super(format(text, params));
    this.name = 'StateMismatch';
    this.text = text;
    this.params = params;
  }
}

export const toHex = (bytes) => Array.from(bytes, (x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');
export function fromHex(text) {
  if (typeof text !== 'string' || text.length % 2 || /[^0-9a-f]/i.test(text)) throw new StateMismatch(N_('Ungültige Hexdaten im Zustand'));
  return Uint8Array.from({ length: text.length / 2 }, (_, i) => parseInt(text.slice(i * 2, i * 2 + 2), 16));
}
const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function memoryRuns(mem, ramRanges, fill) {
  const ram = new Uint8Array(mem.length);
  for (const [from, to] of ramRanges) ram.fill(1, from, Math.min(to, mem.length));
  const runs = [];
  let start = -1;
  let last = -1;
  for (let i = 0; i < mem.length; i++) {
    if (ram[i] || mem[i] === fill) continue;
    if (start >= 0 && i - last <= GAP + 1) { last = i; continue; }
    if (start >= 0) runs.push([start, last + 1]);
    start = i;
    last = i;
  }
  if (start >= 0) runs.push([start, last + 1]);
  const out = [];
  for (const [a, b] of runs) {
    let from = a;
    for (let i = a; i < b; i++) {
      if (ram[i]) { if (i > from) out.push({ at: from, bytes: mem.slice(from, i) }); from = i + 1; }
    }
    if (b > from) out.push({ at: from, bytes: mem.slice(from, b) });
  }
  return out;
}

export function persist(dev) {
  const { nv, mem, fill, ramRanges, KEY_FREE } = dev.internals;
  const data = {
    version: PERSIST_VERSION,
    serial: dev.profile.features.serial === false ? null : dev.serial,
    mask: hex4(dev.mask),
    ia: iaText(dev.ia),
    memory: { fill, runs: memoryRuns(mem, ramRanges(), fill).map((r) => ({ at: `0x${r.at.toString(16).toUpperCase().padStart(4, '0')}`, hex: toHex(r.bytes) })) },
    lsm: dev.lsm.exportState(),
    ids: Object.fromEntries(Object.entries(nv.ids).map(([id, b]) => [id, toHex(b)])),
    keys: { count: nv.keys.length, set: Object.fromEntries(nv.keys.map((k, i) => [i, k]).filter(([, k]) => k !== KEY_FREE).map(([i, k]) => [i, k.toString(16).toUpperCase().padStart(8, '0')])) },
    identity: { manufacturer: nv.manufacturer, orderInfo: toHex(nv.orderInfo) },
    serviceControl: nv.serviceControl,
  };
  if (dev.couplerCore) {
    const c = dev.couplerCore.exportState();
    data.coupler = {
      state: c.state, router: c.router, slave: c.slave ? toHex(c.slave) : null,
      props: Object.fromEntries(Object.entries(c.props).map(([k, v]) => [k, { ...(v.n !== undefined ? { n: v.n } : {}), hex: toHex(v.bytes) }])),
    };
  }
  if (dev.ipCore?.hasState()) {
    const c = dev.ipCore.exportState();
    data.ip = { props: Object.fromEntries(Object.entries(c.props).map(([k, v]) => [k, { ...(v.n !== undefined ? { n: v.n } : {}), hex: toHex(v.bytes) }])) };
  }
  if (dev.extraCore?.size) data.extra = dev.extraCore.exportState();
  if (dev.rfCore) data.rf = dev.rfCore.exportState();
  if (dev.rfTranslate) data.rfTranslation = dev.rfTranslate.exportState();
  if (dev.secureCore) data.secure = dev.secureCore.exportState();
  if (dev.ipSecure) (data.ip ??= { props: {} }).secure = dev.ipSecure.toJSON();
  return data;
}

function parseRecord(dev, data) {
  const { nv, mem, KEY_FREE } = dev.internals;
  if (!isObj(data)) throw new StateMismatch(N_('Der Zustand ist kein Objekt'));
  if (!Number.isInteger(data.version) || data.version < 1) throw new StateMismatch(N_('Der Zustand hat keine gültige Version'));
  if (data.version > PERSIST_VERSION) throw new StateMismatch(N_('Der Zustand hat die neuere Version {version} (unterstützt: {supported})'), { version: data.version, supported: PERSIST_VERSION });
  if (data.mask !== hex4(dev.mask)) throw new StateMismatch(N_('Die Maske des Zustands ({found}) passt nicht zum Gerät ({mask})'), { found: String(data.mask), mask: hex4(dev.mask) });
  if (dev.profile.features.serial !== false && data.serial !== null && data.serial !== dev.serial) throw new StateMismatch(N_('Die Seriennummer des Zustands ({found}) passt nicht zum Gerät ({serial})'), { found: String(data.serial), serial: dev.serial });
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{1,3})$/.exec(String(data.ia));
  if (!m || +m[1] > 15 || +m[2] > 15 || +m[3] > 255) throw new StateMismatch(N_('Die Adresse im Zustand ist ungültig'));
  const ia = (+m[1] << 12) | (+m[2] << 8) | +m[3];
  if (!isObj(data.memory) || !Number.isInteger(data.memory.fill) || !Array.isArray(data.memory.runs)) throw new StateMismatch(N_('Der Speicher im Zustand ist ungültig'));
  const runs = data.memory.runs.map((r) => {
    const at = /^0x[0-9a-f]+$/i.test(String(r?.at)) ? parseInt(r.at, 16) : NaN;
    const bytes = fromHex(r?.hex);
    if (!Number.isInteger(at) || at + bytes.length > mem.length) throw new StateMismatch(N_('Ein Speicherabschnitt im Zustand liegt außerhalb des Speichers des Geräts'));
    return { at, bytes };
  });
  if (!isObj(data.ids) || !isObj(data.keys) || data.keys.count !== nv.keys.length || !isObj(data.keys.set) || !isObj(data.identity)) throw new StateMismatch(N_('Schlüssel oder Kennungen im Zustand passen nicht zum Gerät'));
  const keys = Array.from({ length: nv.keys.length }, () => KEY_FREE);
  for (const [i, k] of Object.entries(data.keys.set)) {
    if (!Number.isInteger(+i) || +i < 0 || +i >= keys.length || !/^[0-9a-f]{8}$/i.test(String(k))) throw new StateMismatch(N_('Ein Schlüssel im Zustand ist ungültig'));
    keys[+i] = parseInt(k, 16) >>> 0;
  }
  const ids = Object.fromEntries(Object.entries(data.ids).map(([id, h]) => [id, fromHex(h)]));
  const order = fromHex(data.identity.orderInfo);
  if (!Number.isInteger(data.identity.manufacturer) || order.length !== nv.orderInfo.length) throw new StateMismatch(N_('Die Kennung im Zustand passt nicht zum Gerät'));
  const serviceControl = data.serviceControl ?? 0;
  if (!Number.isInteger(serviceControl) || serviceControl < 0 || serviceControl > 0xffff) throw new StateMismatch(N_('Die Kennung im Zustand passt nicht zum Gerät'));
  if (Boolean(data.coupler) !== Boolean(dev.couplerCore)) throw new StateMismatch(N_('Der Zustand passt nicht zur Art des Geräts (Koppler oder Endgerät)'));
  let coupler = null;
  if (data.coupler) {
    const c = data.coupler;
    if (!isObj(c) || !isObj(c.props)) throw new StateMismatch(N_('Der Koppler-Zustand ist ungültig'));
    coupler = { state: c.state, router: c.router, slave: c.slave === null || c.slave === undefined ? null : fromHex(c.slave), props: Object.fromEntries(Object.entries(c.props).map(([k, v]) => [k, { ...(v?.n !== undefined ? { n: v.n } : {}), bytes: fromHex(v?.hex) }])) };
  }
  if (data.ip !== undefined && !dev.ipCore) throw new StateMismatch(N_('Der Zustand passt nicht zur Art des Geräts (IP-Gerät oder nicht)'));
  let ip = null;
  if (data.ip !== undefined) {
    if (!isObj(data.ip) || !isObj(data.ip.props)) throw new StateMismatch(N_('Der IP-Zustand ist ungültig'));
    ip = { props: Object.fromEntries(Object.entries(data.ip.props).map(([k, v]) => [k, { ...(v?.n !== undefined ? { n: v.n } : {}), bytes: fromHex(v?.hex) }])) };
  }
  if (data.extra !== undefined && !isObj(data.extra)) throw new StateMismatch(N_('Der Zustand der Zusatzeigenschaften ist ungültig'));
  if (data.rf !== undefined && !dev.rfCore) throw new StateMismatch(N_('Der Zustand passt nicht zur Art des Geräts (RF-Gerät oder nicht)'));
  if (data.secure !== undefined && !dev.secureCore) throw new StateMismatch(N_('Der Zustand passt nicht zur Art des Geräts (Secure-Gerät oder nicht)'));
  if (data.ip?.secure !== undefined && !dev.ipSecure) throw new StateMismatch(N_('Der Zustand passt nicht zur Art des Geräts (Secure-Gerät oder nicht)'));
  return { ia, fill: data.memory.fill, runs, keys, ids, manufacturer: data.identity.manufacturer, order, serviceControl, coupler, ip, extra: data.extra ?? null, rf: data.rf ?? null, rfTranslation: data.rfTranslation ?? null, lsm: data.lsm, secure: data.secure ?? null, ipSecure: data.ip?.secure ?? null };
}

export function restore(dev, data, { ia: pinIa } = {}) {
  const r = parseRecord(dev, data);
  const { nv, mem, ramRanges, setIa } = dev.internals;
  const wrap = (fn) => { try { return fn(); } catch (e) { throw new StateMismatch(N_('Der Zustand passt nicht zum Gerät: {reason}'), { reason: e.message }); } };
  wrap(() => dev.lsm.restoreState(r.lsm, { dryRun: true }));
  if (r.coupler) wrap(() => dev.couplerCore.restoreState(r.coupler, { dryRun: true }));
  if (r.ip) wrap(() => dev.ipCore.restoreState(r.ip, { dryRun: true }));
  if (r.extra && dev.extraCore) wrap(() => dev.extraCore.restoreState(r.extra, { dryRun: true }));
  if (r.rf) wrap(() => dev.rfCore.restoreState(r.rf, { dryRun: true }));
  if (r.rfTranslation && dev.rfTranslate) wrap(() => dev.rfTranslate.restoreState(r.rfTranslation, { dryRun: true }));
  if (r.secure) wrap(() => dev.secureCore.restoreState(r.secure, { dryRun: true }));
  if (r.ipSecure) wrap(() => dev.ipSecure.fromJSON(r.ipSecure, { dryRun: true }));
  const ram = new Uint8Array(mem.length);
  for (const [from, to] of ramRanges()) ram.fill(1, from, Math.min(to, mem.length));
  for (let i = 0; i < mem.length; i++) if (!ram[i]) mem[i] = r.fill & 0xff;
  for (const run of r.runs) for (let i = 0; i < run.bytes.length; i++) if (!ram[run.at + i]) mem[run.at + i] = run.bytes[i];
  nv.keys.splice(0, nv.keys.length, ...r.keys);
  nv.ids = r.ids;
  nv.manufacturer = r.manufacturer;
  nv.orderInfo = r.order;
  nv.serviceControl = r.serviceControl;
  wrap(() => dev.lsm.restoreState(r.lsm));
  if (r.coupler) wrap(() => dev.couplerCore.restoreState(r.coupler));
  if (r.ip) wrap(() => dev.ipCore.restoreState(r.ip));
  if (r.extra && dev.extraCore) wrap(() => dev.extraCore.restoreState(r.extra));
  if (r.rf) wrap(() => dev.rfCore.restoreState(r.rf));
  if (r.rfTranslation && dev.rfTranslate) wrap(() => dev.rfTranslate.restoreState(r.rfTranslation));
  if (r.secure) wrap(() => dev.secureCore.restoreState(r.secure));
  if (r.ipSecure) wrap(() => dev.ipSecure.fromJSON(r.ipSecure));
  setIa(pinIa ?? r.ia);
  dev.internals.finishRestore();
  return dev;
}
