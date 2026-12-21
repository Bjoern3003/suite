import { N_ } from '../../shared/core/i18n.js';
import { etsVersion } from '../../shared/core/format.js';
import { appProgramKey } from '../../shared/core/etsapp-match.js';
import { parseXml, child, kids } from '../../shared/core/xml.js';

import { PRODUCT_SEARCH_URL } from '../../shared/core/product-search-token.js';
export { PRODUCT_SEARCH_URL };
export const PRODUCT_SEARCH_LOADABLE_TYPES = ['knxprod'];
export const PRODUCT_SEARCH_SHOWN_TYPES = ['knxprod'];
export const PRODUCT_SEARCH_FILE_FILTER = 'Datei:knxprod';
export const PRODUCT_SEARCH_OLD_BELOW_ETS = 5;
export const PRODUCT_SEARCH_SEARCH_MIN = 2;
export const PRODUCT_SEARCH_PAGE = 100;
export const PRODUCT_SEARCH_PAGE_MAX = 200;
const MAX_NAMES = 30;

export class ProductSearchError extends Error {
  constructor(code, text, params = null) {
    super(params ? text.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? '')) : text);
    this.name = 'ProductSearchError';
    this.code = code;
    this.text = text;
    this.params = params;
  }
}
export const productSearchError = (code, text, params) => new ProductSearchError(code, text, params);
export const NO_TOKEN_TEXT = N_('Für KNX Product Search Database ist kein Token hinterlegt – bitte unter Einstellungen › Drittanbieter eintragen.');
export const FORMAT_TEXT = N_('Unerwartete Antwort von KNX Product Search Database.');

const uniq = (a) => [...new Set((a ?? []).filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()))];

export function fileTypeOf(f) {
  const m = /\.([a-z0-9]+)$/i.exec(String(f?.fileName ?? ''));
  return m ? m[1].toLowerCase() : String(f?.extension ?? '').toLowerCase();
}
export const isLoadableType = (t) => PRODUCT_SEARCH_LOADABLE_TYPES.includes(t);

export function isProductSearchPath(p) {
  return typeof p === 'string' && p.length > 0 && p.length <= 600 && !p.startsWith('/') && !/(^|\/)\.\.(\/|$)/.test(p) && !/[\\\u0000-\u001f]/.test(p);
}

const versionText = (hex) => (/^[0-9a-f]{1,2}$/i.test(String(hex)) ? etsVersion(Number.parseInt(hex, 16)) : String(hex ?? ''));
const more = (list, n) => (list.length > n ? `${list.slice(0, n).join(', ')} …` : list.join(', '));

export function fileItem(f) {
  if (!f || typeof f !== 'object') return null;
  const type = fileTypeOf(f);
  const sha = String(f.sha256 ?? '').toLowerCase();
  if (!PRODUCT_SEARCH_SHOWN_TYPES.includes(type) || !isProductSearchPath(f.relativePath) || !/^[0-9a-f]{64}$/.test(sha)) return null;
  const programs = Array.isArray(f.applicationPrograms) ? f.applicationPrograms.filter((p) => p && typeof p === 'object') : [];
  const products = uniq(f.productNames?.length ? f.productNames : programs.flatMap((p) => p.productNames ?? [])).slice(0, MAX_NAMES);
  const orders = uniq(f.orderNumbers?.length ? f.orderNumbers : programs.flatMap((p) => p.orderNumbers ?? [])).slice(0, MAX_NAMES);
  const size = Number(f.size);
  return {
    id: f.relativePath, manufacturer: String(f.manufacturerName ?? f.manufacturerNameFromPath ?? ''), manufacturerId: String(f.manufacturerDir ?? '').toUpperCase(),
    name: more(products, 3), order: more(orders, 3), application: more(uniq(programs.map((p) => p.name)), 2),
    version: more(uniq(programs.map((p) => versionText(p.applicationVersion ?? p.version))), 3), mask: more(uniq(programs.map((p) => p.maskVersion)), 2),
    type, etsMin: String(f.etsMin ?? ''), old: Number.parseFloat(f.etsMin) < PRODUCT_SEARCH_OLD_BELOW_ETS, size: Number.isFinite(size) && size >= 0 ? size : 0, updated: String(f.mtime ?? '').slice(0, 10), file: String(f.fileName ?? ''),
    programs: programs.length, apps: uniq(programs.map((p) => appProgramKey(p.key))), sha256: sha,
  };
}

export function publicItem(item) {
  return Object.fromEntries(Object.entries(item).filter(([k]) => k !== 'sha256'));
}

export function manufacturersOfMaster(xml) {
  let root;
  try { root = parseXml(String(xml).replace(/^\uFEFF/, ''), { detach: true }); } catch { return []; }
  const seen = new Map();
  for (const m of kids(child(child(child(root, 'KNX'), 'MasterData'), 'Manufacturers'), 'Manufacturer')) {
    const id = /^M-([0-9A-Fa-f]{4})$/.exec(String(m.attrs?.Id ?? ''))?.[1]?.toUpperCase();
    const name = String(m.attrs?.Name ?? '').trim();
    if (id && name && !seen.has(id)) seen.set(id, { id, name });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
