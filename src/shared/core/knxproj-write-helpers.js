import { unpadIds } from './id-zeros.js';
import { activeWhens } from './logic.js';
import { commentText, isRtf, rtfToText, textToRtf, sameDoc, rtfToDoc, commentDoc } from './rtf.js';
import { TUNNEL_COMMENT_SIZE } from './tunnels.js';
import { kids, child, parseXml } from './xml.js';

export function hardwareRefs(text) {
  const list = [];
  const hws = kids(child(child(child(child(parseXml(text), 'KNX'), 'ManufacturerData'), 'Manufacturer'), 'Hardware'), 'Hardware');
  for (const hw of hws) {
    const products = kids(child(hw, 'Products'), 'Product').map((p) => ({ id: p.attrs.Id, orderNumber: p.attrs.OrderNumber }));
    const hps = kids(child(hw, 'Hardware2Programs'), 'Hardware2Program');
    for (const hp of hps) {
      const refs = kids(hp, 'ApplicationProgramRef');
      for (const r of refs) list.push({ appId: r.attrs.RefId, hp: hp.attrs.Id, products });
      if (!refs.length) list.push({ appId: null, hp: hp.attrs.Id, products });
    }
    if (!hps.length && products.length) list.push({ appId: null, hp: null, products });
  }
  return list;
}

export function chooseProductRef(list, dev) {
  const hits = (list ?? []).filter((x) => (x.appId ?? null) === (dev?.appId ?? null) && x.products?.length);
  if (!hits.length) return null;
  const want = dev.product ?? {};
  const ordered = want.hardware2ProgramRefId
    ? [...hits.filter((x) => x.hp === want.hardware2ProgramRefId), ...hits.filter((x) => x.hp !== want.hardware2ProgramRefId)] : hits;
  const find = (pred) => {
    for (const x of ordered) { const p = x.products.find(pred); if (p) return { productRefId: p.id, hardware2ProgramRefId: x.hp ?? undefined }; }
    return null;
  };
  return (want.productRefId && find((p) => p.id === want.productRefId))
    || (want.orderNumber && find((p) => p.orderNumber === want.orderNumber))
    || { productRefId: hits[0].products[0].id, hardware2ProgramRefId: hits[0].hp ?? undefined };
}

export function withModuleInstance(id) {
  const parts = String(id).split('_');
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    out.push(parts[i]);
    if (/^M-\d+$/.test(parts[i]) && /^MD-\d+$/.test(parts[i - 1] ?? '') && !/^MI-\d+$/.test(parts[i + 1] ?? '')) out.push('MI-1');
  }
  return out.join('_');
}

export function serialBase64(hex) {
  if (!/^[0-9A-Fa-f]{12}$/.test(hex ?? '')) return null;
  return btoa(String.fromCharCode(...hex.match(/../g).map((x) => parseInt(x, 16))));
}

export function randomKey() {
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b));
}
export function withKey(attrs, key) {
  if (!('Puid' in attrs)) return { ...attrs, Key: key };
  const out = {};
  for (const [k, v] of Object.entries(attrs)) { if (k === 'Puid') out.Key = key; out[k] = v; }
  return out;
}

export function tunnelAttrs(x) {
  const a = {};
  if (Number.isInteger(x?.address)) a.Address = String(x.address);
  if (x?.name) a.Name = x.name;
  if (x?.description) a.Description = x.description;
  if (x?.comment && commentText(isRtf(x.comment) ? rtfToText(x.comment) : x.comment)) a.Comment = isRtf(x.comment) ? x.comment : textToRtf(x.comment, { size: TUNNEL_COMMENT_SIZE });
  return a;
}
export const etsTime = (iso) => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toISOString().replace('.000Z', 'Z') : null; };
export const sameTime = (a, b) => Date.parse(a) === Date.parse(b);
export function writeComment(e, attr, value, size, set) {
  if (value === undefined || value === null) return false;
  const have = e.attrs[attr];
  if (value === have) return false;
  if (isRtf(value)) {
    if (sameDoc(rtfToDoc(value), commentDoc(have ?? '', { size }))) return false;
    set(e, attr, value);
    return true;
  }
  if (commentText(value) === commentText(rtfToText(have ?? ''))) return false;
  if (!commentText(value) && have === undefined) return false;
  set(e, attr, textToRtf(value, { size }));
  return true;
}

export const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ETS_PROJECT_ID_RE = /^P-[0-9A-F]{4}$/;

export function rewriteProjectId(text, from, to) {
  if (!text || from === to || !ETS_PROJECT_ID_RE.test(from) || !ETS_PROJECT_ID_RE.test(to)) return text;
  const lead = String.raw`(?<![A-Za-z0-9_\-])`;
  return text
    .replace(new RegExp(String.raw`(<Project\s[^>]*?\bId=")${from}(")`, 'g'), `$1${to}$2`)
    .replace(new RegExp(String.raw`${lead}${from}(?=-\d+[_/"])`, 'g'), to)
    .replace(new RegExp(String.raw`${lead}${from}(?=/Is/)`, 'g'), to);
}

export function activeWhenIds(model, values) {
  const out = new Set();
  const walk = (list) => {
    for (const n of list ?? []) {
      if (n.t === 'choose') for (const w of activeWhens(n, values)) { out.add(w.wid); walk(w.children); }
      else if (n.children) walk(n.children);
    }
  };
  walk(model.dynamic);
  return out;
}
export function moduleOrder(id) {
  const m = /^MD-(\d+)_M-(\d+)_MI-(\d+(?:-\d+)*)(_SM-.+)?$/.exec(id ?? '');
  return m ? [Number(m[1]), Number(m[2]), m[4] ? 0 : 1, m[4] ? `${m[3]}${m[4]}` : m[3]] : [Infinity, Infinity, 1, String(id ?? '')];
}

export function moduleOrderPrefix(id) {
  const m = /^MD-(\d+)_M-(\d+)_MI-(\d+(?:-\d+)*)(?:_(.*))?$/.exec(id ?? '');
  if (!m) return null;
  const sub = m[4]?.startsWith('SM-');
  return [Number(m[1]), Number(m[2]), sub ? 0 : 1, sub ? `${m[3]}_${m[4]}` : m[3]];
}

export function cmpModuleOrder(x, y) {
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || (x[3] < y[3] ? -1 : x[3] > y[3] ? 1 : 0);
}

export function refInInstances(refId, ids) {
  if (!ids?.size) return false;
  const s = `_${unpadIds(refId)}_`;
  for (const id of ids) {
    if (!id.startsWith('~')) { if (s.includes(`_${id}_`)) return true; continue; }
    const p = `_${id.slice(1)}_`;
    for (let i = s.indexOf(p); i >= 0; i = s.indexOf(p, i + 1)) if (/^(P|UP|O)-/.test(s.slice(i + p.length))) return true;
  }
  return false;
}

export function subInstanceState(fileIds, known) {
  const subs = fileIds.filter((id) => id.includes('_SM-'));
  return { has: subs.length > 0, unknown: subs.some((id) => !known.has(id)), top: subs.length < fileIds.length };
}

export function sameList(a, b) { return a.length === b.length && a.every((x, i) => x === b[i]); }
export function sameValues(a, b) {
  const ka = Object.keys(a ?? {});
  return ka.length === Object.keys(b ?? {}).length && ka.every((k) => String(a[k]) === String(b[k]));
}
export function sameLinks(desired, base) {
  const keys = new Set([...desired.keys(), ...base.keys()]);
  return [...keys].every((k) => sameList(desired.get(k) ?? [], base.get(k) ?? []));
}
export function usesLine(buildings, line) {
  let hit = false;
  const rec = (list) => { for (const s of list ?? []) { if (s.line === line) hit = true; rec(s.spaces); } };
  rec(buildings?.spaces);
  return hit;
}
export function collectIds(e, names) {
  const out = [];
  const rec = (x) => { if (names.includes(x.name) && x.attrs.Id) out.push(x.attrs.Id); x.children.forEach(rec); };
  rec(e);
  return out;
}
