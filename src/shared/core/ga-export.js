import { N_ } from './i18n.js';
import { gaStyleOf } from './group-addresses.js';
import { freeRoots } from './group-free.js';
import { encodeText } from './text-file.js';

export const GA_EXPORT_FORMATS = ['xml', 'csv', 'tsv'];
export const GA_EXPORT_CHARSET = { xml: 'utf-8-bom', csv: 'utf-8-bom', tsv: 'utf-8' };
export const TSV_FILE_NAME = 'openknx_ga.tsv';

export class GaExportError extends Error {
  constructor(code, text) {
    super(text);
    this.code = code;
  }
}
export const GA_EXPORT_TEXTS = {
  csvFree: N_('In der freien Gruppenadressansicht ist CSV nur mit „Nur Name“ oder „Kombiniert“ und der Adresse als Zahl möglich.'),
};

const byStart = (a, b) => a.start - b.start;
const byNumber = (a, b) => a.number - b.number;

function viewOf(tree) {
  const style = gaStyleOf(tree);
  if (style === 'Free') {
    const range = (r, chain) => {
      const R = { kind: 'range', node: r, start: Number(r.start), end: Number(r.end), parts: null, chain };
      const inner = [...chain, R];
      R.ranges = (r.ranges ?? []).filter(Boolean).map((c) => range(c, inner)).sort(byStart);
      R.gas = (r.addresses ?? []).filter(Boolean).map((g) => ({ kind: 'ga', node: g, number: g.address, parts: null, chain: inner })).sort(byNumber);
      return R;
    };
    return { style, levels: 0, roots: freeRoots(tree).map((r) => range(r, [])).sort(byStart) };
  }
  const two = style === 'TwoLevel';
  const roots = (tree?.mains ?? []).map((m) => {
    const base = m.address << 11;
    const M = { kind: 'range', node: m, start: base, end: base + 2047, parts: [m.address], chain: [] };
    const inner = [M];
    M.ranges = two ? [] : (m.middles ?? []).map((mi) => {
      const start = base | (mi.address << 8);
      const I = { kind: 'range', node: mi, start, end: start + 255, parts: [m.address, mi.address], chain: inner };
      I.gas = (mi.addresses ?? []).map((g) => ({ kind: 'ga', node: g, number: start | g.address, parts: [m.address, mi.address, g.address], chain: [M, I] })).sort(byNumber);
      I.ranges = [];
      return I;
    }).sort(byStart);
    M.gas = two ? (m.addresses ?? []).map((g) => ({ kind: 'ga', node: g, number: base | g.address, parts: [m.address, g.address], chain: inner })).sort(byNumber) : [];
    return M;
  }).sort(byStart);
  return { style, levels: two ? 2 : 3, roots };
}

function selected(view, selection) {
  if (selection == null) return view.roots;
  const ids = new Set(selection);
  const out = [];
  const rec = (R) => {
    if (ids.has(R.node.id)) { out.push(R); return; }
    for (const c of R.ranges) rec(c);
    for (const g of R.gas) if (ids.has(g.node.id)) out.push(g);
  };
  view.roots.forEach(rec);
  return out;
}

function gasOf(items) {
  const out = [];
  const rec = (x) => {
    if (x.kind === 'ga') { out.push(x); return; }
    x.ranges.forEach(rec);
    out.push(...x.gas);
  };
  items.forEach(rec);
  return out;
}

function dptsOf(g) {
  const own = typeof g.node.dpt === 'string' ? g.node.dpt.trim() : '';
  return own ? own.split(/\s+/).join(',') : '';
}

const SEC = { auto: 'Auto', on: 'On', off: 'Off' };
const securityOf = (node) => SEC[node.security] ?? 'Auto';

export const GA_XML_NS = 'http://knx.org/xml/ga-export/01';

const XML_INVALID = /[\x00-\x08\x0B\x0C\x0E-\x1F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
function xmlAttr(v) {
  return String(v ?? '').replace(XML_INVALID, '').replace(/[&<>"\r\n\t]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\r': '&#xD;', '\n': '&#xA;', '\t': '&#x9;' }[c]));
}
const attrs = (list) => list.filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => ` ${k}="${xmlAttr(v)}"`).join('');

const addressText = (g) => (g.parts ? g.parts.join('/') : String(g.number));
const rangeStart = (R) => (R.parts && R.start === 0 ? 1 : R.start);

export function exportGaXml(tree, { selection = null } = {}) {
  const view = viewOf(tree);
  const items = selected(view, selection);
  const lines = ['<?xml version="1.0" encoding="utf-8" standalone="yes"?>'];
  const ind = (n) => '  '.repeat(n);
  const writeGa = (g, depth) => {
    const n = g.node;
    lines.push(`${ind(depth)}<GroupAddress${attrs([
      ['Name', n.name ?? ''], ['Address', addressText(g)],
      ['Central', n.central ? 'true' : null], ['Unfiltered', n.unfiltered ? 'true' : null],
      ['Description', n.description || null], ['DPTs', dptsOf(g) || null],
      ['Security', n.security === 'on' || n.security === 'off' ? SEC[n.security] : null],
    ])} />`);
  };
  const writeRange = (R, depth) => {
    const n = R.node;
    const head = `${ind(depth)}<GroupRange${attrs([
      ['Name', n.name ?? ''], ['RangeStart', rangeStart(R)], ['RangeEnd', R.end],
      ['Description', n.description || null], ['Unfiltered', n.unfiltered ? 'true' : null],
      ['Security', n.security === 'on' || n.security === 'off' ? SEC[n.security] : null],
    ])}`;
    if (!R.ranges.length && !R.gas.length) { lines.push(`${head} />`); return; }
    lines.push(`${head}>`);
    for (const c of R.ranges) writeRange(c, depth + 1);
    for (const g of R.gas) writeGa(g, depth + 1);
    lines.push(`${ind(depth)}</GroupRange>`);
  };
  if (!items.length) lines.push(`<GroupAddress-Export xmlns="${GA_XML_NS}" />`);
  else {
    lines.push(`<GroupAddress-Export xmlns="${GA_XML_NS}">`);
    for (const x of items) (x.kind === 'ga' ? writeGa(x, 1) : writeRange(x, 1));
    lines.push('</GroupAddress-Export>');
  }
  return lines.join('\r\n');
}

export const CSV_NAMES = ['levels', 'leaf', 'path'];
export const CSV_ADDRESS = ['text', 'parts', 'number'];
export const CSV_PATH_SEPARATOR = ' > ';
export const CSV_LAYOUTS = { ThreeLevel: ['3/1', '1/3', '1/1', '3/3'], TwoLevel: ['2/1', '1/2', '1/1', '2/2'] };
const LAYOUT_OPTIONS = {
  '3/1': { names: 'levels', address: 'text', levels: 3 }, '2/1': { names: 'levels', address: 'text', levels: 2 }, '1/1': { names: 'leaf', address: 'text', levels: null },
  '1/3': { names: 'leaf', address: 'parts', levels: 3 }, '1/2': { names: 'leaf', address: 'parts', levels: 2 },
  '3/3': { names: 'levels', address: 'parts', levels: 3 }, '2/2': { names: 'levels', address: 'parts', levels: 2 },
};
export const csvLayoutToOptions = (layout) => (Object.hasOwn(LAYOUT_OPTIONS, layout) ? { ...LAYOUT_OPTIONS[layout] } : null);
export const csvOptionsOf = (style) => (style === 'Free'
  ? { names: ['leaf', 'path'], address: ['number'] }
  : { names: [...CSV_NAMES], address: [...CSV_ADDRESS] });
export const csvLevelsOf = (style) => (style === 'Free' ? 'free' : style === 'TwoLevel' ? 2 : 3);
export const CSV_SEPARATORS = ['\t', ',', ';'];
export const CSV_RANGE_PLACEHOLDER = '-';
export const CSV_TRUE = 'True';
export const CSV_LEVEL_HEADER = { 3: ['Main', 'Middle', 'Sub'], 2: ['Main', 'Sub'] };
const CSV_EXTRA_HEADER = ['Central', 'Unfiltered', 'Description', 'DatapointType', 'Security'];

const csvField = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const csvBool = (b) => (b ? CSV_TRUE : '');

export function exportGaCsvDetailed(tree, { names, address, layout, header = true, separator = '\t', selection = null } = {}) {
  const view = viewOf(tree);
  const free = view.style === 'Free';
  if (layout != null) {
    if (free) throw new GaExportError('csvFree', GA_EXPORT_TEXTS.csvFree);
    if (!CSV_LAYOUTS[view.style].includes(layout)) throw new Error(`exportGaCsv: Layout ${layout} passt nicht zur Ansicht ${view.style}`);
    ({ names, address } = LAYOUT_OPTIONS[layout]);
  }
  const allowed = csvOptionsOf(view.style);
  names ??= allowed.names[0];
  address ??= allowed.address[0];
  if (!allowed.names.includes(names) || !allowed.address.includes(address)) {
    if (free && CSV_NAMES.includes(names) && CSV_ADDRESS.includes(address)) throw new GaExportError('csvFree', GA_EXPORT_TEXTS.csvFree);
    throw new Error(`exportGaCsv: Namen ${names} / Adresse ${address} nicht erlaubt`);
  }
  if (!CSV_SEPARATORS.includes(separator)) throw new Error(`exportGaCsv: Trennzeichen ${JSON.stringify(separator)} nicht erlaubt`);
  const L = view.levels;
  const ambiguous = new Set();
  const rows = [];
  if (header) {
    const H = CSV_LEVEL_HEADER[L];
    rows.push([...(names === 'levels' ? H : [names === 'leaf' ? 'Group name' : 'Group path']), ...(address === 'parts' ? H : ['Address']), ...CSV_EXTRA_HEADER]);
  }
  const pad = (list, fill) => [...list, ...Array(L - list.length).fill(fill)];
  const chainNames = (x) => [...x.chain.map((c) => c.node.name ?? ''), x.node.name ?? ''];
  const nameCols = (x) => {
    if (names === 'leaf') return [x.node.name ?? ''];
    const all = chainNames(x);
    if (names === 'levels') return pad(all, '');
    const back = all.join(CSV_PATH_SEPARATOR).split(CSV_PATH_SEPARATOR);
    if (back.length !== all.length || back.some((n, i) => n !== all[i])) for (const n of all) if (n.includes(CSV_PATH_SEPARATOR) || n.startsWith('>') || n.endsWith('>')) ambiguous.add(n);
    return [all.join(CSV_PATH_SEPARATOR)];
  };
  const addrCols = (x) => {
    if (address === 'number') return [x.kind === 'ga' ? String(x.number) : ''];
    const parts = x.kind === 'ga' ? x.parts.map(String) : pad(x.parts.map(String), CSV_RANGE_PLACEHOLDER);
    return address === 'text' ? [parts.join('/')] : parts;
  };
  const writeRange = (R) => {
    const n = R.node;
    rows.push([...nameCols(R), ...addrCols(R), '', csvBool(n.unfiltered), n.description ?? '', '', securityOf(n)]);
    R.ranges.forEach(writeRange);
    R.gas.forEach(writeGa);
  };
  const writeGa = (g) => {
    const n = g.node;
    rows.push([...nameCols(g), ...addrCols(g), csvBool(n.central), csvBool(n.unfiltered), n.description ?? '', dptsOf(g), securityOf(n)]);
  };
  for (const x of selected(view, selection)) (x.kind === 'ga' ? writeGa(x) : writeRange(x));
  return { text: rows.map((r) => `${r.map(csvField).join(separator)}\r\n`).join(''), ambiguous: [...ambiguous] };
}

export const exportGaCsv = (tree, options) => exportGaCsvDetailed(tree, options).text;

export const TSV_HEADER = 'ga\tdpt\tsubset\thauptgruppe\tmittelgruppe\tname';

const uniqueTexts = (arr) => [...new Set(arr.filter((x) => x != null && String(x).trim() !== '').map((x) => String(x).trim()))];

export function extractorDpts(text) {
  if (!text) return [];
  const s = String(text);
  const res = [];
  const patterns = [/\bDPST[-_]?(\d{1,3})[-_.](\d{1,3})\b/gi, /\bDPT[-_]?(\d{1,3})(?:[-_.](\d{1,3}))?\b/gi, /\b(\d{1,3})\.(\d{1,3})\b/g];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(s))) {
      const main = String(Number(m[1]));
      const sub = m[2] != null ? String(Number(m[2])).padStart(3, '0') : '';
      res.push(sub ? `${main}.${sub}` : `${main}`);
    }
  }
  return uniqueTexts(res);
}

function compareDpt(a, b) {
  const [am, as = '0'] = String(a).split('.').map(Number);
  const [bm, bs = '0'] = String(b).split('.').map(Number);
  return (am - bm) || (as - bs);
}

function uintOrZero(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

function splitDptToUint(value) {
  const s = String(value || '').trim();
  let m = s.match(/^(\d+)(?:\.(\d+))?$/);
  if (!m) m = s.match(/(?:DPST?|DPT)[-_]?(\d+)(?:[-_.](\d+))?/i);
  if (!m) return { dpt: 0, subset: 0 };
  return { dpt: uintOrZero(m[1]), subset: m[2] == null || m[2] === '' ? 0 : uintOrZero(m[2]) };
}

export function safeMappingText(value) {
  return String(value ?? '')
    .replace(/[\r\n\t]/g, ' ')
    .replace(/[\x00-\x1F\x7F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const rangeName = (R) => R.node.name || R.node.ets?.id || '';

export function exportOpenKnxTsv(tree, { selection = null } = {}) {
  const view = viewOf(tree);
  const rows = gasOf(selected(view, selection)).map((g) => ({
    number: g.number, name: g.node.name ?? '',
    main: g.chain[0] ? rangeName(g.chain[0]) : '', middle: g.chain[1] ? rangeName(g.chain[1]) : '',
    dpts: extractorDpts(g.node.dpt).sort(compareDpt),
  }));
  rows.sort((a, b) => (a.number - b.number) || a.name.localeCompare(b.name));
  const lines = [TSV_HEADER];
  for (const r of rows) {
    for (const d of r.dpts.length ? r.dpts : ['0']) {
      const { dpt, subset } = splitDptToUint(d);
      lines.push([uintOrZero(r.number), dpt, subset, safeMappingText(r.main), safeMappingText(r.middle), safeMappingText(r.name)].join('\t'));
    }
  }
  return `${lines.join('\n')}\n`;
}

export function gaExportBytes(text, format, charset = GA_EXPORT_CHARSET[format]) {
  if (!GA_EXPORT_FORMATS.includes(format)) throw new Error(`gaExportBytes: Format ${format} unbekannt`);
  return encodeText(text, format === 'csv' ? charset : GA_EXPORT_CHARSET[format]);
}
