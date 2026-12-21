import fs from 'node:fs';
import { N_, parseXml } from '../bridge/editor-core.mjs';
import { readFileSync as readFileRetry } from './fs-atomic.mjs';
import { normalizeSerial } from './schema.mjs';

export const XML_ROOT = 'openknx-virtual';
export const XML_VERSION = 1;
const HEADER_COMMENT = 'OpenKNX Virtual: Anlage und Zustand in einer Datei (Format 1). Von Hand lesbar; Programmiermodus, Tunnel und RAM stehen nicht darin. Beschreibung: docs/virtual/spec/xml-datei.md';
const NAME = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const ENDPOINT_NUMBERS = new Set(['port', 'core', 'tunnelling', 'maxApdu']);
const HEX_LINE = 128;

export class XmlFileError extends Error {
  constructor(kind, text, params = null) {
    super(Object.entries(params ?? {}).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), text));
    this.name = 'XmlFileError';
    this.kind = kind;
    this.text = text;
    this.params = params;
  }
}

export const isXmlText = (s) => typeof s === 'string' && /^﻿?\s*</.test(s);
export const isXmlPath = (s) => typeof s === 'string' && !isXmlText(s) && /\.xml$/i.test(s.trim());

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const keyOf = (serial, id) => normalizeSerial(String(serial ?? '')) ?? (id === undefined || id === null || id === '' ? null : String(id));
const el = (name, attrs = {}, children = [], text) => ({ name, attrs, children, text });

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#13;');
const escAttr = (s) => esc(s).replace(/"/g, '&quot;').replace(/\n/g, '&#10;').replace(/\t/g, '&#9;');

function render(node, ind, out) {
  const attrs = Object.entries(node.attrs).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => ` ${k}="${escAttr(v)}"`).join('');
  if (node.children.length) {
    out.push(`${ind}<${node.name}${attrs}>`);
    for (const c of node.children) render(c, `${ind}  `, out);
    out.push(`${ind}</${node.name}>`);
  } else if (node.block) {
    out.push(`${ind}<${node.name}${attrs}>`, ...node.block.map((l) => `${ind}  ${l}`), `${ind}</${node.name}>`);
  } else if (node.text !== undefined && node.text !== null) out.push(`${ind}<${node.name}${attrs}>${esc(node.text)}</${node.name}>`);
  else out.push(`${ind}<${node.name}${attrs} />`);
}

const sc = (v) => (v === undefined || v === null ? undefined : String(v));
const maskText = (m) => (typeof m === 'number' ? m.toString(16).toUpperCase().padStart(4, '0') : m);

function commentEl(o) {
  return typeof o?.comment === 'string' ? [el('comment', {}, [], o.comment)] : [];
}
function tunnelsOf(v) {
  return Array.isArray(v) ? { attr: undefined, children: v.map((t) => el('tunnel', {}, [], String(t))) } : { attr: sc(v), children: [] };
}

function enc(name, v, extra = {}) {
  if (v === null || v === undefined) return el(name, { ...extra, nil: '1' });
  if (typeof v === 'string') return el(name, extra, [], v);
  if (typeof v === 'number') return el(name, { ...extra, t: 'n' }, [], String(v));
  if (typeof v === 'boolean') return el(name, { ...extra, t: 'b' }, [], String(v));
  if (Array.isArray(v)) return el(name, { ...extra, t: 'a' }, v.map((x) => enc('i', x)));
  if (!Object.keys(v).length) return el(name, { ...extra, t: 'o' });
  return el(name, extra, encProps(v));
}
const isMemory = (v) => isObj(v) && Object.keys(v).length === 2 && Number.isInteger(v.fill) && Array.isArray(v.runs)
  && v.runs.every((r) => isObj(r) && Object.keys(r).length === 2 && /^0x[0-9a-f]+$/i.test(String(r.at)) && typeof r.hex === 'string' && /^([0-9a-f]{2})*$/i.test(r.hex));
function memoryEl(v) {
  return el('memory', { fill: String(v.fill) }, v.runs.map((r) => {
    const n = el('segment', { at: r.at }, [], r.hex);
    if (r.hex.length > HEX_LINE) { n.block = r.hex.match(new RegExp(`.{1,${HEX_LINE}}`, 'g')); n.text = undefined; }
    return n;
  }));
}
function encProps(o) {
  return Object.entries(o).map(([k, v]) => {
    if (k === 'memory' && isMemory(v)) return memoryEl(v);
    return NAME.test(k) && k !== 'i' && k !== 'k' ? enc(k, v) : enc('k', v, { n: k });
  });
}
const stateEl = (record) => el('state', {}, encProps(record));

function productParts(product) {
  if (typeof product === 'string') return { attr: product, children: [] };
  if (isObj(product)) return { attr: undefined, children: [el('product', { file: sc(product.file), appId: sc(product.appId), productId: sc(product.productId) }, commentEl(product))] };
  return { attr: undefined, children: [] };
}

const endpointEls = (ep) => (isObj(ep) ? [el('endpoint', Object.fromEntries(Object.entries(ep).filter(([k, v]) => k !== 'comment' && v !== null && typeof v !== 'object').map(([k, v]) => [k, String(v)])), commentEl(ep))] : []);

function cellParts(cell) {
  if (Array.isArray(cell)) return { attr: undefined, children: cell.map((c) => el('cell', {}, [], String(c))) };
  return { attr: sc(cell), children: [] };
}
const serialTableEls = (v) => (Array.isArray(v) ? [el('serialTable', {}, v.map((x) => el('sn', {}, [], String(x))))] : []);
function serialTableRaw(e) {
  const t = kid(e, 'serialTable');
  return t ? kids(t, 'sn').map((x) => (x.text ?? '').trim()) : undefined;
}
const octetsText = (v) => (Array.isArray(v) ? v.map((b) => (Number.isInteger(b) && b >= 0 && b <= 255 ? b.toString(16).toUpperCase().padStart(2, '0') : String(b))).join(' ') : sc(v));
const octetsRaw = (t) => (t === undefined ? undefined : /^\s*([0-9a-fA-F]{2}[\s,]*)*$/.test(t) ? (t.match(/[0-9a-fA-F]{2}/g) ?? []).map((h) => parseInt(h, 16)) : t);
function switchesEls(v) {
  if (!isObj(v)) return [];
  const kidsOf = (key, make) => (isObj(v[key]) ? Object.entries(v[key]).flatMap(([lsm, x]) => make(lsm, x)) : []);
  return [el('switches', { heapBase: sc(v.heapBase), mcbCtlValid: sc(v.mcbCtlValid), mcbCrcInvalid: sc(v.mcbCrcInvalid), mcbWrite: sc(v.mcbWrite) }, [
    ...(Array.isArray(v.absentObjects) ? v.absentObjects.map((i) => el('absentObject', { index: sc(i) })) : []),
    ...kidsOf('mcbRegion', (lsm, x) => [el('mcbRegion', { lsm, size: sc(x?.size), tail: octetsText(x?.tail) })]),
    ...kidsOf('allocBase', (lsm, x) => [el('allocBase', { lsm, address: sc(x) })]),
    ...kidsOf('mcbAccess', (lsm, x) => [el('mcbAccess', { lsm, access: sc(x) })]),
    ...kidsOf('mcbExtra', (lsm, x) => (Array.isArray(x) ? x : []).map((y) => el('mcbExtra', { lsm, size: sc(y?.size), data: octetsText(y?.data), access: sc(y?.access), crcCtl: sc(y?.crcCtl), at: sc(y?.at) }))),
  ])];
}
function switchesRaw(e) {
  const t = kid(e, 'switches');
  if (!t) return undefined;
  const o = {};
  for (const k of ['heapBase', 'mcbCtlValid', 'mcbCrcInvalid']) put(o, k, t.attrs[k] !== undefined ? int(t.attrs[k]) : undefined);
  if (t.attrs.mcbWrite !== undefined) o.mcbWrite = t.attrs.mcbWrite === 'true' ? true : t.attrs.mcbWrite === 'false' ? false : t.attrs.mcbWrite;
  const absent = kids(t, 'absentObject');
  if (absent.length) o.absentObjects = absent.map((x) => (x.attrs.index !== undefined ? int(x.attrs.index) : undefined));
  const map = (name, make) => { const list = kids(t, name); if (list.length) { o[name] = {}; for (const x of list) make(o[name], x.attrs.lsm ?? '', x); } };
  map('mcbRegion', (m, lsm, x) => { m[lsm] = {}; put(m[lsm], 'size', x.attrs.size !== undefined ? int(x.attrs.size) : undefined); put(m[lsm], 'tail', octetsRaw(x.attrs.tail)); });
  map('allocBase', (m, lsm, x) => { m[lsm] = x.attrs.address !== undefined ? int(x.attrs.address) : undefined; });
  map('mcbAccess', (m, lsm, x) => { m[lsm] = x.attrs.access !== undefined ? int(x.attrs.access) : undefined; });
  map('mcbExtra', (m, lsm, x) => {
    const y = {};
    put(y, 'size', x.attrs.size !== undefined ? int(x.attrs.size) : undefined); put(y, 'data', octetsRaw(x.attrs.data));
    for (const k of ['access', 'crcCtl', 'at']) put(y, k, x.attrs[k] !== undefined ? int(x.attrs[k]) : undefined);
    (m[lsm] ??= []).push(y);
  });
  return o;
}
function faultsEls(v) {
  if (!isObj(v) || !Object.keys(v).length) return [];
  const sw = isObj(v.swallow) ? [el('swallow', { from: sc(v.swallow.from), count: sc(v.swallow.count) })] : [];
  return [el('faults', { disconnectAfter: sc(v.disconnectAfter), replyDelayMs: sc(v.replyDelayMs) }, sw)];
}
function faultsRaw(e) {
  const t = kid(e, 'faults');
  if (!t) return undefined;
  const o = {};
  for (const k of ['disconnectAfter', 'replyDelayMs']) put(o, k, t.attrs[k] !== undefined ? int(t.attrs[k]) : undefined);
  const sw = kid(t, 'swallow');
  if (sw) { o.swallow = {}; for (const k of ['from', 'count']) put(o.swallow, k, sw.attrs[k] !== undefined ? int(sw.attrs[k]) : undefined); }
  return o;
}
function rfTranslationEls(v) {
  if (!isObj(v)) return [];
  const entries = Array.isArray(v.entries) ? v.entries.map((x) => (isObj(x) ? el('entry', { serial: sc(x.serial), bank: sc(x.bank), index: sc(x.index) }, commentEl(x)) : el('entry'))) : [];
  return [el('rfTranslation', { number: sc(v.number) }, [...commentEl(v), ...entries])];
}
function rfTranslationRaw(e) {
  const t = kid(e, 'rfTranslation');
  if (!t) return undefined;
  const o = {};
  put(o, 'number', t.attrs.number !== undefined ? int(t.attrs.number) : undefined);
  const list = kids(t, 'entry');
  if (list.length) {
    o.entries = list.map((x) => {
      const y = {};
      put(y, 'serial', x.attrs.serial);
      put(y, 'bank', x.attrs.bank !== undefined ? int(x.attrs.bank) : undefined);
      put(y, 'index', x.attrs.index !== undefined ? int(x.attrs.index) : undefined);
      put(y, 'comment', textOf(x, 'comment'));
      return y;
    });
  }
  put(o, 'comment', textOf(t, 'comment'));
  return o;
}

function cellRaw(e) {
  const list = kids(e, 'cell');
  if (list.length) return list.map((c) => (c.text ?? '').trim());
  return e.attrs.cell;
}

export { keyOf };

export function plantXml({ raw, records = new Map() }) {
  const taken = new Set();
  const stateOf = (entry) => {
    const key = keyOf(entry.serial, entry.id);
    const rec = key ? records.get(key) : undefined;
    if (!rec) return [];
    taken.add(key);
    return [stateEl(rec)];
  };
  const root = el(XML_ROOT, { version: String(XML_VERSION), name: sc(raw.name), area: sc(raw.area), sendLimit: typeof raw.sendLimit === 'boolean' ? String(raw.sendLimit) : sc(raw.sendLimit), backboneKey: sc(raw.backboneKey) });
  root.children.push(...commentEl(raw));
  if (isObj(raw.products)) root.children.push(el('products', { manifest: sc(raw.products.manifest) }, commentEl(raw.products)));
  if (isObj(raw.interface)) {
    const i = raw.interface;
    const t = tunnelsOf(i.tunnels);
    root.children.push(el('interface', { host: sc(i.host), port: sc(i.port), line: sc(i.line), ia: sc(i.ia), tunnels: t.attr, maxApdu: sc(i.maxApdu), name: sc(i.name) }, [...t.children, ...commentEl(i)]));
  }
  const domainAttr = (d) => (Array.isArray(d) ? d.map((x) => (x === null || x === undefined ? '' : String(x))).join(',') : sc(d));
  root.children.push(el('lines', {}, (raw.lines ?? []).map((l) => el('line', { id: sc(l.id), segments: sc(l.segments), medium: sc(l.medium), media: Array.isArray(l.media) ? l.media.join(',') : undefined, domain: domainAttr(l.domain) }, commentEl(l)))));
  root.children.push(el('couplers', {}, (raw.couplers ?? []).map((c) => {
    const t = tunnelsOf(c.tunnels);
    const p = productParts(c.product);
    const e = endpointEls(c.endpoint);
    const cl = cellParts(c.cell);
    return el('coupler', {
      id: sc(c.id), kind: sc(c.kind), mask: sc(maskText(c.mask)), product: p.attr, ia: sc(c.ia), serial: sc(c.serial), fdsk: sc(c.fdsk), tunnels: t.attr, preload: sc(c.preload), style: sc(c.style), couplerType: sc(c.couplerType), line: sc(c.line), maxApdu: sc(c.maxApdu),
      segments: Array.isArray(c.segments) ? c.segments.join(',') : undefined, cell: cl.attr,
    }, [...commentEl(c), ...p.children, ...e, ...t.children, ...(c.gas ?? []).map((g) => el('ga', {}, [], String(g))), ...cl.children, ...rfTranslationEls(c.rfTranslation), ...faultsEls(c.faults), ...stateOf(c)]);
  })));
  root.children.push(el('devices', {}, (raw.devices ?? []).map((d) => {
    const p = productParts(d.product);
    const t = tunnelsOf(d.tunnels);
    const cl = cellParts(d.cell);
    return el('device', { id: sc(d.id), line: sc(d.line), segment: sc(d.segment), mask: sc(maskText(d.mask)), product: p.attr, serial: sc(d.serial), fdsk: sc(d.fdsk), ia: sc(d.ia), projectIa: sc(d.projectIa), tunnels: t.attr, preload: sc(d.preload), maxApdu: sc(d.maxApdu), unidirectional: sc(d.unidirectional), functionTest: sc(d.functionTest), symbolStore: sc(d.symbolStore), retransmitter: sc(d.retransmitter), cell: cl.attr, groupAddressing: sc(d.groupAddressing) },
      [...commentEl(d), ...p.children, ...endpointEls(d.endpoint), ...t.children, ...cl.children, ...serialTableEls(d.serialTable), ...switchesEls(d.switches), ...faultsEls(d.faults), ...stateOf(d)]);
  })));
  if (Array.isArray(raw.interfaces) && raw.interfaces.length) {
    root.children.push(el('interfaces', {}, raw.interfaces.map((x) => {
      const t = tunnelsOf(x.tunnels);
      const cl = cellParts(x.cell);
      return el('interface', { id: sc(x.id), kind: sc(x.kind), line: sc(x.line), segment: sc(x.segment), ia: sc(x.ia), serial: sc(x.serial), tunnels: t.attr, maxApdu: sc(x.maxApdu), name: sc(x.name), cell: cl.attr },
        [...commentEl(x), ...endpointEls(x.endpoint), ...t.children, ...cl.children, ...stateOf(x)]);
    })));
  }
  if (Array.isArray(raw.externPorts) && raw.externPorts.length) {
    root.children.push(el('externPorts', {}, raw.externPorts.map((x) => el('externPort', { line: sc(x.line), segment: sc(x.segment), port: sc(x.port), active: typeof x.active === 'boolean' ? String(x.active) : sc(x.active) }, commentEl(x)))));
  }
  const rest = [...records].filter(([serial]) => !taken.has(serial));
  if (rest.length) root.children.push(el('states', {}, rest.map(([key, rec]) => el('state', { key }, encProps(rec)))));
  const out = [`<?xml version="1.0" encoding="UTF-8"?>`, `<!-- ${HEADER_COMMENT} -->`];
  render(root, '', out);
  return `${out.join('\n')}\n`;
}

const bad = (text, params) => new XmlFileError('corrupt', text, params);
const kid = (e, name) => e.children.find((c) => c.name === name);
const kids = (e, name) => e.children.filter((c) => c.name === name);
const int = (v) => { const n = Number(v); return Number.isInteger(n) && String(v).trim() !== '' ? n : v; };

function endpointRaw(parent) {
  const ep = kid(parent, 'endpoint');
  if (!ep) return undefined;
  const e = {};
  for (const [k, v] of Object.entries(ep.attrs)) e[k] = ENDPOINT_NUMBERS.has(k) ? int(v) : v;
  put(e, 'comment', textOf(ep, 'comment'));
  return e;
}

function dec(e) {
  if (e.attrs.nil !== undefined) return null;
  switch (e.attrs.t) {
    case 'n': return Number(e.text ?? '');
    case 'b': return e.text === 'true';
    case 'a': return e.children.map(dec);
    case 'o': return {};
    default: return e.children.length ? decProps(e) : e.text ?? '';
  }
}
function decMemory(e) {
  return { fill: Number(e.attrs.fill), runs: kids(e, 'segment').map((s) => ({ at: s.attrs.at, hex: (s.text ?? '').replace(/\s+/g, '') })) };
}
function decProps(e) {
  const o = {};
  for (const c of e.children) {
    const key = c.name === 'k' ? c.attrs.n : c.name;
    if (key === undefined || key === '__proto__') continue;
    o[key] = c.name === 'memory' && c.attrs.fill !== undefined ? decMemory(c) : dec(c);
  }
  return o;
}

const put = (o, key, v) => { if (v !== undefined) o[key] = v; };
const textOf = (e, name) => { const c = kid(e, name); return c ? c.text ?? '' : undefined; };
function tunnelsRaw(e) {
  const list = kids(e, 'tunnel');
  if (list.length) return list.map((t) => (t.text ?? '').trim());
  return e.attrs.tunnels !== undefined ? int(e.attrs.tunnels) : undefined;
}
function productRaw(e) {
  if (e.attrs.product !== undefined) return e.attrs.product;
  const p = kid(e, 'product');
  if (!p) return undefined;
  const o = {};
  put(o, 'file', p.attrs.file);
  put(o, 'appId', p.attrs.appId);
  put(o, 'productId', p.attrs.productId);
  put(o, 'comment', textOf(p, 'comment'));
  return o;
}

export function parsePlantXml(text) {
  const s = String(text);
  let doc;
  try { doc = parseXml(s); } catch (e) {
    if (e?.truncated) throw bad(N_('Die Anlagendatei ist unvollständig (das Abschlusselement fehlt)'));
    throw bad(N_('Die Anlagendatei ist kein gültiges XML ({reason})'), { reason: e?.message ?? String(e) });
  }
  const root = doc.children[0];
  if (!root) throw bad(N_('Die Anlagendatei ist kein gültiges XML ({reason})'), { reason: 'kein Element' });
  if (root.name !== XML_ROOT) throw new XmlFileError('foreign', N_('Die Datei ist keine Anlagendatei von OpenKNX Virtual (Wurzelelement „{root}“ statt „{expected}“)'), { root: root.name, expected: XML_ROOT });
  if (!new RegExp(`</${XML_ROOT}>\\s*$`).test(s)) throw bad(N_('Die Anlagendatei ist unvollständig (das Abschlusselement fehlt)'));
  const version = Number(root.attrs.version);
  if (!Number.isInteger(version) || version < 1) throw bad(N_('Die Anlagendatei hat keine gültige Version'));
  if (version > XML_VERSION) throw new XmlFileError('newer', N_('Die Anlagendatei hat die neuere Version {version} (unterstützt: {supported})'), { version, supported: XML_VERSION });

  const records = new Map();
  const state = (serial, id, e) => {
    const key = keyOf(serial, id);
    if (key && e) records.set(key, decProps(e));
  };
  const raw = { format: 'openknx-virtual', formatVersion: 1 };
  put(raw, 'name', root.attrs.name);
  put(raw, 'area', root.attrs.area !== undefined ? int(root.attrs.area) : undefined);
  put(raw, 'sendLimit', root.attrs.sendLimit === 'true' ? true : root.attrs.sendLimit === 'false' ? false : root.attrs.sendLimit);
  put(raw, 'backboneKey', root.attrs.backboneKey);
  const products = kid(root, 'products');
  if (products) { raw.products = {}; put(raw.products, 'manifest', products.attrs.manifest); put(raw.products, 'comment', textOf(products, 'comment')); }
  const iface = kid(root, 'interface');
  if (iface) {
    raw.interface = {};
    put(raw.interface, 'host', iface.attrs.host);
    put(raw.interface, 'port', iface.attrs.port !== undefined ? int(iface.attrs.port) : undefined);
    put(raw.interface, 'line', iface.attrs.line);
    put(raw.interface, 'ia', iface.attrs.ia);
    put(raw.interface, 'tunnels', tunnelsRaw(iface));
    put(raw.interface, 'maxApdu', iface.attrs.maxApdu !== undefined ? int(iface.attrs.maxApdu) : undefined);
    put(raw.interface, 'name', iface.attrs.name);
    put(raw.interface, 'comment', textOf(iface, 'comment'));
  }
  raw.lines = kids(kid(root, 'lines') ?? el('lines'), 'line').map((l) => {
    const o = {};
    put(o, 'id', l.attrs.id);
    put(o, 'segments', l.attrs.segments !== undefined ? int(l.attrs.segments) : undefined);
    put(o, 'medium', l.attrs.medium);
    if (l.attrs.media !== undefined) o.media = l.attrs.media.trim() === '' ? [] : l.attrs.media.split(',').map((x) => x.trim());
    if (l.attrs.domain !== undefined) o.domain = l.attrs.domain.includes(',') ? l.attrs.domain.split(',').map((x) => x.trim() || null) : l.attrs.domain;
    put(o, 'comment', textOf(l, 'comment'));
    return o;
  });
  raw.couplers = kids(kid(root, 'couplers') ?? el('couplers'), 'coupler').map((c) => {
    const o = {};
    for (const k of ['id', 'kind', 'mask']) put(o, k, c.attrs[k]);
    put(o, 'product', productRaw(c));
    for (const k of ['ia', 'serial', 'fdsk']) put(o, k, c.attrs[k]);
    put(o, 'tunnels', tunnelsRaw(c));
    put(o, 'endpoint', endpointRaw(c));
    put(o, 'preload', c.attrs.preload);
    const gas = kids(c, 'ga');
    if (gas.length) o.gas = gas.map((g) => (g.text ?? '').trim());
    if (c.attrs.segments !== undefined) o.segments = c.attrs.segments.split(',').map((x) => int(x.trim()));
    put(o, 'line', c.attrs.line);
    put(o, 'style', c.attrs.style);
    put(o, 'couplerType', c.attrs.couplerType);
    put(o, 'maxApdu', c.attrs.maxApdu !== undefined ? int(c.attrs.maxApdu) : undefined);
    put(o, 'cell', cellRaw(c));
    put(o, 'rfTranslation', rfTranslationRaw(c));
    put(o, 'faults', faultsRaw(c));
    put(o, 'comment', textOf(c, 'comment'));
    state(c.attrs.serial, c.attrs.id, kid(c, 'state'));
    return o;
  });
  raw.devices = kids(kid(root, 'devices') ?? el('devices'), 'device').map((d) => {
    const o = {};
    put(o, 'id', d.attrs.id);
    put(o, 'line', d.attrs.line);
    put(o, 'segment', d.attrs.segment !== undefined ? int(d.attrs.segment) : undefined);
    put(o, 'mask', d.attrs.mask);
    put(o, 'product', productRaw(d));
    put(o, 'serial', d.attrs.serial);
    put(o, 'fdsk', d.attrs.fdsk);
    o.ia = d.attrs.ia !== undefined ? d.attrs.ia : null;
    put(o, 'projectIa', d.attrs.projectIa);
    put(o, 'tunnels', tunnelsRaw(d));
    put(o, 'endpoint', endpointRaw(d));
    put(o, 'preload', d.attrs.preload);
    put(o, 'maxApdu', d.attrs.maxApdu !== undefined ? int(d.attrs.maxApdu) : undefined);
    if (d.attrs.unidirectional !== undefined) o.unidirectional = d.attrs.unidirectional === 'true' ? true : d.attrs.unidirectional === 'false' ? false : d.attrs.unidirectional;
    if (d.attrs.symbolStore !== undefined) o.symbolStore = d.attrs.symbolStore === 'true' ? true : d.attrs.symbolStore === 'false' ? false : d.attrs.symbolStore;
    if (d.attrs.functionTest !== undefined) o.functionTest = d.attrs.functionTest === 'true' ? true : d.attrs.functionTest === 'false' ? false : d.attrs.functionTest;
    if (d.attrs.retransmitter !== undefined) o.retransmitter = d.attrs.retransmitter === 'true' ? true : d.attrs.retransmitter === 'false' ? false : d.attrs.retransmitter;
    put(o, 'cell', cellRaw(d));
    put(o, 'serialTable', serialTableRaw(d));
    put(o, 'switches', switchesRaw(d));
    put(o, 'faults', faultsRaw(d));
    put(o, 'groupAddressing', d.attrs.groupAddressing);
    put(o, 'comment', textOf(d, 'comment'));
    state(d.attrs.serial, d.attrs.id, kid(d, 'state'));
    return o;
  });
  const ifaces = kid(root, 'interfaces');
  if (ifaces) {
    raw.interfaces = kids(ifaces, 'interface').map((x) => {
      const o = {};
      for (const k of ['id', 'kind', 'line']) put(o, k, x.attrs[k]);
      put(o, 'segment', x.attrs.segment !== undefined ? int(x.attrs.segment) : undefined);
      for (const k of ['ia', 'serial']) put(o, k, x.attrs[k]);
      put(o, 'tunnels', tunnelsRaw(x));
      put(o, 'endpoint', endpointRaw(x));
      put(o, 'maxApdu', x.attrs.maxApdu !== undefined ? int(x.attrs.maxApdu) : undefined);
      put(o, 'name', x.attrs.name);
      put(o, 'cell', cellRaw(x));
      put(o, 'comment', textOf(x, 'comment'));
      state(x.attrs.serial, x.attrs.id, kid(x, 'state'));
      return o;
    });
  }
  const exts = kid(root, 'externPorts');
  if (exts) {
    raw.externPorts = kids(exts, 'externPort').map((x) => {
      const o = {};
      put(o, 'line', x.attrs.line);
      put(o, 'segment', x.attrs.segment !== undefined ? int(x.attrs.segment) : undefined);
      put(o, 'port', x.attrs.port !== undefined ? int(x.attrs.port) : undefined);
      if (x.attrs.active !== undefined) o.active = x.attrs.active === 'true' ? true : x.attrs.active === 'false' ? false : x.attrs.active;
      put(o, 'comment', textOf(x, 'comment'));
      return o;
    });
  }
  for (const e of kids(kid(root, 'states') ?? el('states'), 'state')) state(e.attrs.key ?? e.attrs.serial, undefined, e);
  put(raw, 'comment', textOf(root, 'comment'));
  const order = ['format', 'formatVersion', 'name', 'area', 'sendLimit', 'backboneKey', 'products', 'interface', 'lines', 'couplers', 'devices', 'interfaces', 'externPorts', 'comment'];
  return { raw: Object.fromEntries(order.filter((k) => k in raw).map((k) => [k, raw[k]])), records };
}

export function readXmlFile(file, { fsImpl = fs, ...retry } = {}) {
  let text;
  try { text = String(readFileRetry(file, { ...retry, fsImpl })); } catch (e) { if (e?.code === 'ENOENT') return null; throw e; }
  return { ...parsePlantXml(text), text };
}

export function asideXmlFile(file, { fsImpl = fs } = {}) {
  const base = String(file).replace(/\.xml$/i, '');
  let alt = `${base}.alt.xml`;
  for (let n = 2; fsImpl.existsSync(alt); n++) alt = `${base}.alt-${n}.xml`;
  fsImpl.renameSync(file, alt);
  return alt;
}

export const xmlFileFor = (configFile) => String(configFile).replace(/(\.json)?$/i, '.xml');
export const DEFAULT_STATE_NAME = 'default';
