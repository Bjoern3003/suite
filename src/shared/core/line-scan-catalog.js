import { parseAppProgramId, appProgramKey } from './etsapp-match.js';
import { etsVersion } from './format.js';
import { N_ } from './i18n.js';
import { hex } from './hex.js';
import { appName } from './app-name.js';

const isApp = (a) => !!a && Number.isInteger(a.manufacturer) && Number.isInteger(a.number) && Number.isInteger(a.version);

export function applicationKey(app) {
  return isApp(app) ? `M-${hex(app.manufacturer, 4)}_${hex(app.number, 4)}_${hex(app.version, 2)}` : null;
}
export function applicationId(app) {
  return isApp(app) ? `M-${hex(app.manufacturer, 4)}_A-${hex(app.number, 4)}-${hex(app.version, 2)}` : '';
}
export function applicationText(app) {
  return isApp(app) ? `M-${hex(app.manufacturer, 4)}_A-${hex(app.number, 4)} v${etsVersion(app.version)}` : '';
}

export function applicationBase(app) {
  return isApp(app) ? `M-${hex(app.manufacturer, 4)}_${hex(app.number, 4)}` : null;
}
export function onlineAppMatch(app, items) {
  const key = applicationKey(app);
  const none = { exact: [], others: [] };
  if (!key || app.empty) return none;
  const exact = [];
  const others = new Map();
  for (const it of items ?? []) {
    const id = String(it?.app ?? '').toUpperCase();
    if (!id.startsWith(`${applicationBase(app)}_`)) continue;
    if (id === key) exact.push(it);
    else if (Number.isInteger(it.versionNum)) others.set(it.versionNum, etsVersion(it.versionNum));
  }
  return { exact, others: [...others.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v) };
}

const keyOfId = (id) => appProgramKey(id);
const baseOf = (key) => key.slice(0, key.lastIndexOf('_'));

export function appCatalogIndex({ project = [], global = [] } = {}) {
  const byKey = new Map();
  const byBase = new Map();
  const all = [];
  for (const [source, list] of [['project', project], ['global', global]]) {
    for (const entry of list ?? []) {
      for (const app of entry?.apps ?? []) {
        const key = keyOfId(app?.id);
        if (!key) continue;
        all.push({ source, entry, app });
        if (!byKey.has(key)) byKey.set(key, []);
        byKey.get(key).push({ source, entry, app });
        const base = baseOf(key);
        const version = key.slice(base.length + 1);
        const versions = byBase.get(base) ?? new Map();
        versions.set(version, (versions.get(version) ?? new Set()).add(source));
        byBase.set(base, versions);
      }
    }
  }
  return { byKey, byBase, all };
}

const appLabel = (app, lang) => (lang ? appName(app, lang) : app?.name ?? '');

function productsOf({ source, entry, app }, lang = null) {
  const items = (entry.items ?? []).filter((it) => it && it.appId === app.id);
  const bare = items.length ? [] : (entry.hardwareItems ?? []).filter((it) => it?.appId === app.id);
  if (bare.length) {
    return bare.map((it) => ({ source, pid: entry.id, appId: app.id, item: null, productRef: it.productRefId, name: it.product?.text || it.name || it.product?.orderNumber || appLabel(app, lang), orderNumber: it.product?.orderNumber ?? '',
      key: `${source}|${entry.id}|hw:${it.productRefId}` }));
  }
  if (!items.length) return [{ source, pid: entry.id, appId: app.id, item: null, name: appLabel(app, lang), orderNumber: '', key: `${source}|${entry.id}|${app.id}` }];
  return items.map((it) => ({
    source, pid: entry.id, appId: app.id, item: it.id, name: it.product?.text || it.name || appLabel(app, lang), orderNumber: it.product?.orderNumber ?? '',
    key: `${source}|${entry.id}|${it.id}`,
  }));
}

export function matchApplication(app, index, { lang = null } = {}) {
  const key = applicationKey(app);
  if (!key || app.empty || !index) return { status: 'none', name: '', versions: [], products: [], reconstructable: null };
  const hits = index.byKey.get(key) ?? [];
  const project = hits.filter((h) => h.source === 'project');
  const global = hits.filter((h) => h.source === 'global');
  const use = project.length ? project : global;
  if (use.length) {
    const mode = use[0].app.reconstructable;
    return { status: project.length ? 'project' : 'global', name: appLabel(use[0].app, lang), versions: [], products: use.flatMap((h) => productsOf(h, lang)), reconstructable: mode === 'yes' || mode === 'no' || mode === 'unset' ? mode : null };
  }
  const base = index.byBase.get(baseOf(key));
  const versions = base ? [...base.keys()].map((v) => Number.parseInt(v, 16)).sort((a, b) => a - b).map((v) => etsVersion(v)) : [];
  return { status: versions.length ? 'other' : 'none', name: '', versions, products: [], reconstructable: null };
}

export function matchByMask(device, index, { lang = null } = {}) {
  const none = { status: 'none', name: '', versions: [], products: [], reconstructable: null };
  if (!index?.all || !Number.isInteger(device?.mask) || !Number.isInteger(device?.manufacturer)) return none;
  const maskId = `MV-${hex(device.mask, 4)}`;
  const manu = `M-${hex(device.manufacturer, 4)}`;
  const ofManu = index.all.filter((h) => String(h.entry.manufacturerId ?? '').toUpperCase() === manu || String(h.app.id ?? '').toUpperCase().startsWith(`${manu}_`));
  const tier = (list) => {
    const newest = new Map();
    for (const h of list) {
      const key = keyOfId(h.app.id);
      const base = baseOf(key);
      const ver = Number.parseInt(key.slice(base.length + 1), 16);
      const cur = newest.get(base);
      if (!cur || ver > cur.ver || (ver === cur.ver && h.source === 'project' && cur.h.source !== 'project')) newest.set(base, { ver, h });
    }
    const seen = new Set();
    const products = [];
    for (const { h } of [...newest.values()].sort((a, b) => a.h.app.id.localeCompare(b.h.app.id))) {
      for (const p of productsOf(h, lang)) {
        const id = p.orderNumber || p.name;
        if (seen.has(id)) continue;
        seen.add(id);
        products.push(p);
      }
    }
    return products;
  };
  const byMask = tier(ofManu.filter((h) => String(h.app.mask ?? '').toUpperCase() === maskId));
  if (byMask.length) return { ...none, status: 'mask', products: byMask };
  const byManu = tier(ofManu);
  return byManu.length ? { ...none, status: 'manufacturer', products: byManu } : none;
}

export const rowHasApp = (row) => (isApp(row?.application) ? !row.application.empty : !row?.application && (!!row?.appFromProject || ['mask', 'manufacturer'].includes(row?.match?.status)));

export function mergeHardware(match, lookup) {
  if (!match?.products?.length || typeof lookup !== 'function') return match;
  const groups = new Map();
  for (const p of match.products) groups.set(`${p.source}|${p.pid}|${p.appId}`, p);
  let products = [...match.products];
  let changed = false;
  for (const g of groups.values()) {
    const list = lookup(g.source, g.pid, g.appId);
    if (!Array.isArray(list) || !list.length) continue;
    const same = (p) => p.source === g.source && p.pid === g.pid && p.appId === g.appId;
    const real = products.filter((p) => same(p) && (p.item || p.productRef || p.orderNumber));
    const known = new Set(real.map((p) => p.orderNumber).filter(Boolean));
    const refs = new Set(real.map((p) => p.productRef).filter(Boolean));
    const extra = list.filter((h) => !known.has(h.orderNumber) && !refs.has(h.productRefId)).map((h) => ({ source: g.source, pid: g.pid, appId: g.appId, item: null, productRef: h.productRefId, name: h.text || h.orderNumber || '',
      orderNumber: h.orderNumber ?? '', key: `${g.source}|${g.pid}|hw:${h.productRefId}` }));
    products = [...products.filter((p) => !same(p)), ...real, ...extra];
    changed = true;
  }
  return changed ? { ...match, products } : match;
}

export const projectAppKey = (appId) => keyOfId(appId);
export const parseProjectApp = (appId) => {
  const p = parseAppProgramId(appId);
  return p ? { manufacturer: Number.parseInt(p.manufacturer.slice(2), 16), number: Number.parseInt(p.number, 16), version: Number.parseInt(p.version, 16) } : null;
};

export function adoptBlock(row) {
  if (!row || row.status !== 'foreign') return 'notForeign';
  if (!rowHasApp(row)) return 'noApplication';
  if (!row.match?.products?.length) return 'noProducts';
  return null;
}

function distinctProducts(row) {
  const seen = new Set();
  const out = [];
  for (const p of row?.match?.products ?? []) {
    const id = `${p.orderNumber || p.name}|${keyOfId(p.appId) ?? p.appId}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(p);
  }
  return out;
}

export function adoptProducts(row) {
  return adoptBlock(row) ? [] : distinctProducts(row);
}

export function orderInfoText(hexText) {
  const s = String(hexText ?? '');
  const bytes = /^([0-9a-f]{2})+$/i.test(s) ? s.match(/../g).map((x) => Number.parseInt(x, 16)) : [];
  let i = 0;
  while (i < bytes.length && !(bytes[i] >= 0x20 && bytes[i] < 0x7f)) i++;
  let text = '';
  for (; i < bytes.length && bytes[i] >= 0x20 && bytes[i] < 0x7f; i++) text += String.fromCharCode(bytes[i]);
  return text.trimEnd().toUpperCase();
}

function orderVariants(orderNumber) {
  const n = String(orderNumber ?? '').trim().toUpperCase().replace(/\.[^.]*$/, '');
  const dash = n.indexOf('-');
  return [...new Set([dash >= 0 ? n.slice(dash + 1) : n, n])].filter(Boolean);
}
const MAX_LEAD = 2;
const MIN_TEXT = 3;
const WILD = 'X';

function orderScore(text, orderNumber) {
  let best = -1;
  for (const variant of orderVariants(orderNumber)) {
    for (let lead = 0; lead <= MAX_LEAD && lead < text.length; lead++) {
      const d = text.slice(lead);
      if (d.length < MIN_TEXT || [...d].filter((c) => c !== WILD).length < 2) continue;
      let at = 0;
      let exact = 0;
      for (const ch of d) {
        while (at < variant.length && !(variant[at] === ch || variant[at] === WILD || ch === WILD)) at++;
        if (at >= variant.length) { at = -1; break; }
        if (variant[at] === ch) exact++;
        at++;
      }
      if (at < 0) continue;
      best = Math.max(best, d.length * 100 + exact * 10 - lead * 30 - (variant.length - d.length));
    }
  }
  return best;
}

export function chooseByOrderInfo(orderInfo, products) {
  const list = products ?? [];
  if (list.length <= 1) return { product: list[0] ?? null, selected: list[0] ?? null, matches: [] };
  const text = orderInfoText(orderInfo);
  const matches = list.map((p) => ({ p, score: text ? orderScore(text, p.orderNumber) : -1 })).filter((x) => x.score >= 0).sort((a, b) => b.score - a.score).map((x) => x.p);
  const truncated = text.length >= 10;
  return { product: matches.length === 1 && !truncated ? matches[0] : null, selected: matches[0] ?? list[0], matches };
}

export const adoptChoice = (row) => chooseByOrderInfo(row?.orderInfo, adoptProducts(row));

export function adoptRequest(row, product, { serial = row?.serial } = {}) {
  const sn = String(serial ?? '').replace(':', '').toUpperCase();
  return {
    global: product.source === 'global' ? product.pid : null,
    device: { pid: product.pid, appId: product.appId, ...(product.item && { item: product.item }), ...(!product.item && product.productRef && { productRef: product.productRef }), address: row.address, name: '', ...(/^[0-9A-F]{12}$/.test(sn) && { serialNumber: sn }) },
  };
}

export const RECONSTRUCT_STEPS = {
  catalog: { id: 'catalog', label: N_('Produktdaten übernehmen') },
  device: { id: 'device', label: N_('Gerät anlegen') },
  complete: { id: 'complete', label: N_('Angaben ergänzen') },
  memory: { id: 'memory', label: N_('Speicher lesen') },
  params: { id: 'params', label: N_('Parameter') },
  groups: { id: 'groups', label: N_('Gruppenadressen und Verknüpfungen') },
};
const READ_STEPS = [RECONSTRUCT_STEPS.memory, RECONSTRUCT_STEPS.params, RECONSTRUCT_STEPS.groups];

export function reconstructPlan(row, { productKey = null, memory = true } = {}) {
  const more = memory ? READ_STEPS : [];
  const blocked = (reason) => ({ kind: 'blocked', reason, steps: [], products: [], ambiguous: false });
  if (!row || row.status === 'missing') return blocked('notFound');
  if (!row.status) return blocked('noProject');
  if (row.projectTunnel) return blocked('tunnel');
  if (row.conflict) return blocked('conflict');
  if (!rowHasApp(row)) return blocked('noApplication');
  if (row.appDiffers) return blocked('appDiffers');
  const products = distinctProducts(row);
  const foreign = row.status === 'foreign';
  if (foreign && !products.length) return blocked('noProducts');
  const choice = chooseByOrderInfo(row.orderInfo, products);
  const picked = productKey ? products.find((p) => p.key === productKey) : null;
  const guess = ['mask', 'manufacturer'].includes(row.match?.status) && !row.appFromProject;
  const keepsProduct = !foreign && !!row.projectProduct;
  const ambiguous = !keepsProduct && ((products.length > 1 && !choice.product) || (guess && products.length > 0));
  const product = picked ?? choice.product ?? (ambiguous ? choice.selected : (products[0] ?? null));
  const toCatalog = product?.source === 'global' ? [RECONSTRUCT_STEPS.catalog] : [];
  if (foreign) return { kind: 'add', steps: [...toCatalog, RECONSTRUCT_STEPS.device, ...more], product, products, ambiguous, selected: choice.selected, req: adoptRequest(row, product) };
  return { kind: 'complete', steps: [RECONSTRUCT_STEPS.complete, ...more], product, products, ambiguous, selected: choice.selected, ...(keepsProduct && { projectProduct: row.projectProduct }) };
}
