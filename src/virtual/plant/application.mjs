import { sameApp, appLabel } from '../bridge/editor-core.mjs';

const hex = (n, w) => n.toString(16).toUpperCase().padStart(w, '0');

export function hardwareOf(product) {
  if (!product) return null;
  const base = { id: null, version: null, name: null, type: product.hardwareType ?? null, serial: null, order: product.orderNumber ?? null, mask: hex(product.mask, 4), known: false, ...(product.hasIndividualAddress === false ? { hasIndividualAddress: false } : {}), ...(product.hardwareFlags?.length ? { flags: [...product.hardwareFlags] } : {}) };
  try {
    const c = (product.hardwareCatalog ?? product.catalog)();
    if (c?.hardwareId) return { ...base, id: c.hardwareId, version: c.hardwareVersion ?? null, name: c.hardware || null, serial: c.hardwareSerial || null, order: c.orderNumber || base.order, known: true };
  } catch { }
  return base;
}

export function sameHardware(a, b) {
  if (!a || !b) return false;
  if (a === b) return true;
  const ha = hardwareOf(a);
  const hb = hardwareOf(b);
  if (ha.known && hb.known) return ha.id === hb.id && ha.version === hb.version;
  return ha.mask === hb.mask && !!ha.type && ha.type === hb.type;
}

export function firmwareOf(product) {
  const h = hardwareOf(product);
  if (!h?.known || !Number.isInteger(h.version) || h.version < 0) return null;
  const v = Math.min(h.version, 0x3f);
  return [0, v];
}

export const versionTextOf = (v) => (Number.isInteger(v) ? `${v >> 4}.${v & 15}` : null);

const loadedOf = (app) => ({ manufacturer: app.manufacturer, number: app.number, version: app.version, text: appLabel(app), versionText: versionTextOf(app.version) });

const ownApp = (p) => ({ manufacturer: p.manufacturer, number: p.number, version: p.version });

export function resolveApplication({ app, loaded, product, registry, short = false }) {
  const none = { view: { state: 'none', fits: false, loaded: null, key: null, appId: null, product: null }, product: null };
  if (!loaded) return product?.noApplication ? { view: { ...none.view, state: 'noApplication' }, product: null } : none;
  if (app?.unchecked) {
    return { view: { state: 'unchecked', fits: false, loaded: null, key: product?.key ?? null, appId: product?.appId ?? null, product: product?.key ?? null }, product: product ?? null };
  }
  if (!app || app.empty) return none;
  const found = { manufacturer: app.manufacturer, number: app.number, version: app.version };
  const probe = short ? { ...found, short: true } : found;
  const view = (state, hit) => ({ state, fits: state === 'ok', loaded: loadedOf(found), key: state === 'ok' ? hit.key : null, appId: hit?.appId ?? null, product: state === 'ok' ? hit.key : null });
  const has = (p) => p.number !== null && p.number !== undefined && sameApp(probe, ownApp(p));
  if (product && has(product)) return { view: view('ok', product), product };
  const all = registry?.all?.() ?? registry?.list?.() ?? [];
  const mine = all.filter(has);
  if (product) {
    const same = mine.find((p) => p.mask === product.mask && sameHardware(p, product));
    if (same) return { view: view('ok', same), product: same };
  }
  if (mine.length) return { view: view(product ? 'foreign' : 'unknown', mine[0]), product: null };
  return { view: view('unknown', null), product: null };
}
