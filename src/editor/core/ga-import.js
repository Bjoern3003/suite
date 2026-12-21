import { N_ } from '../../shared/core/i18n.js';
import { parseXml } from '../../shared/core/xml.js';
import { decodeText, bomCharset, isFileCharset } from '../../shared/core/text-file.js';
import { GA_XML_NS, CSV_SEPARATORS, CSV_NAMES, CSV_ADDRESS, CSV_PATH_SEPARATOR, CSV_LEVEL_HEADER, csvLayoutToOptions } from '../../shared/core/ga-export.js';
import { gaStyleOf, walkGa, gaNumber, associationIndex, associationRows } from '../../shared/core/group-addresses.js';
import { freeRoots } from '../../shared/core/group-free.js';
import { gaBitsOf, firstDpt } from '../../shared/core/link-rules.js';
import { objectSizeBits } from '../../shared/core/dpt.js';

export const GA_IMPORT_FORMATS = ['xml', 'csv'];
export const GA_IMPORT_LIMITS = { name: 200, text: 10_000 };

export const GA_IMPORT_TEXTS = {
  xml: N_('Die Datei ist keine lesbare XML-Datei.'),
  xmlEncoding: N_('Die XML-Datei verwendet die Kodierung „{encoding}“, die nicht unterstützt wird (UTF-8, Windows-1252 und ISO 8859-1 sind möglich).'),
  xmlRoot: N_('Die Datei ist kein Gruppenadress-Export der ETS (Namespace {ns}).'),
  address: N_('Ungültige Adresse „{address}“.'),
  range: N_('Ungültiger Adressbereich „{range}“.'),
  zero3: N_('Die Gruppenadresse 0/0/0 ist nicht erlaubt.'),
  zero2: N_('Die Gruppenadresse 0/0 ist nicht erlaubt.'),
  zero: N_('Die Gruppenadresse 0 ist nicht erlaubt.'),
  duplicate: N_('Die Adresse {address} steht mehrfach in der Datei (zuerst in Zeile {first}).'),
  noRange: N_('Kein Gruppenbereich des Projekts enthält die Adresse {address} – in der freien Ansicht werden keine Gruppen angelegt.'),
  columns: N_('Die Zeile hat {count} Spalten, erwartet werden {min} bis {max}.'),
  layout: N_('Die Zeile passt nicht zu den gewählten Einstellungen für Namen und Adresse.'),
  unreadable: N_('Die Zeile ist nicht lesbar (Anführungszeichen nicht geschlossen).'),
  field: N_('Ungültiger Wert „{value}“ in {field}.'),
  nameTooLong: N_('Der Name ist zu lang (höchstens {max} Zeichen).'),
  textTooLong: N_('Die Beschreibung ist zu lang (höchstens {max} Zeichen).'),
  undecodable: N_('Die Zeile enthält Zeichen, die im Zeichensatz {charset} nicht lesbar sind.'),
  dpt: N_('Unbekannter Datentyp „{value}“ – der Datentyp wird nicht übernommen.'),
  noMatch: N_('Keine Zeile der Datei passt zu den gewählten Einstellungen für Namen und Adresse – bitte Einstellungen, Trennzeichen und Kopfzeile prüfen.'),
  deviceSecurity: N_('Das Projekt enthält Geräte mit aktivierter Gerätesicherheit. Der Import kann die Sicherheitskonfiguration ändern.'),
  nameElsewhere: N_('Den Namen „{name}“ gibt es schon unter {addresses}.'),
  dptBlocked: N_('Der Datentyp {dpt} ({bits} Bit) passt nicht zur Größe der verknüpften Kommunikationsobjekte ({linked} Bit) und wird nicht übernommen.'),
  security: N_('Die Sicherheit ändert sich – die verknüpften Geräte brauchen danach einen Download.'),
  groupIgnored: N_('Die Gruppe {group} wird nicht angelegt – ihre neuen Gruppenadressen werden ebenfalls ignoriert.'),
  empty: N_('Keine Änderungen'),
};
const T = GA_IMPORT_TEXTS;

const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const BAD_CHAR = /[\uFFFD\u0080-\u009F]/g;

function lineFinder(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 10) starts.push(i + 1);
    else if (c === 13 && text.charCodeAt(i + 1) !== 10) starts.push(i + 1);
  }
  return (at) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= at) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  };
}

function undecodable(text, lineOf, charset) {
  const out = [];
  let last = 0;
  BAD_CHAR.lastIndex = 0;
  for (let m = BAD_CHAR.exec(text); m; m = BAD_CHAR.exec(text)) {
    const line = lineOf(m.index);
    if (line !== last) out.push({ line, reason: 'undecodable', message: T.undecodable, params: { charset: charset ?? '' } });
    last = line;
  }
  return out;
}

function guessCharset(bytes) {
  if (bomCharset(bytes)) return 'utf-8-bom';
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return 'utf-8';
  } catch {
    return 'windows-1252';
  }
}
const XML_ENCODINGS = { 'utf-8': 'utf-8', utf8: 'utf-8', 'windows-1252': 'windows-1252', cp1252: 'windows-1252', 'iso-8859-1': 'iso-8859-1', latin1: 'iso-8859-1', 'iso_8859-1': 'iso-8859-1', 'iso-latin-1': 'iso-8859-1' };
function xmlCharset(bytes) {
  if (bomCharset(bytes)) return { charset: 'utf-8-bom' };
  let head = '';
  for (let i = 0; i < Math.min(bytes.length, 200); i++) head += String.fromCharCode(bytes[i]);
  const raw = /^<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i.exec(head)?.[1];
  if (!raw) return { charset: 'utf-8' };
  const cs = XML_ENCODINGS[raw.toLowerCase()];
  return cs && isFileCharset(cs) ? { charset: cs } : { unknown: raw };
}
const asBytes = (input) => (input instanceof Uint8Array ? input : ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : input instanceof ArrayBuffer ? new Uint8Array(input) : null);
function decodeInput(input, charset, guess) {
  if (typeof input === 'string') return { text: input.charCodeAt(0) === 0xfeff ? input.slice(1) : input, charset: charset ?? null };
  const bytes = asBytes(input);
  if (!bytes) throw new Error('ga-import: Eingabe muss Text oder Bytes sein');
  if (charset !== undefined && charset !== null && !isFileCharset(charset)) throw new Error(`ga-import: Zeichensatz ${charset} nicht unterstützt`);
  const cs = charset ?? guess(bytes);
  return { text: decodeText(bytes, cs), charset: cs };
}

export function parseGaAddress(text) {
  const s = String(text ?? '').trim();
  if (!/^\d{1,5}(\/\d{1,5}){0,2}$/.test(s)) return null;
  const p = s.split('/').map(Number);
  if (p.length === 3) return p[0] <= 31 && p[1] <= 7 && p[2] <= 255 ? { number: (p[0] << 11) | (p[1] << 8) | p[2], levels: 3 } : null;
  if (p.length === 2) return p[0] <= 31 && p[1] <= 2047 ? { number: (p[0] << 11) | p[1], levels: 2 } : null;
  return p[0] <= 65535 ? { number: p[0], levels: 0 } : null;
}

export function parseGaDpt(text) {
  for (const part of String(text ?? '').split(',')) {
    const s = part.trim();
    let m = /^dpst-(\d{1,5})-(\d{1,5})$/i.exec(s);
    if (m) return `DPST-${Number(m[1])}-${Number(m[2])}`;
    m = /^dpt-(\d{1,5})$/i.exec(s);
    if (m) return `DPT-${Number(m[1])}`;
  }
  return null;
}
const BOOL = { true: true, false: false, 1: true, 0: false };
const SEC = { auto: 'auto', on: 'on', off: 'off' };

function readFields(raw, line) {
  const fields = {};
  const warnings = [];
  const clean = (v) => String(v).replace(XML_INVALID, '');
  if (raw.name !== undefined && raw.name !== '') {
    const name = clean(raw.name);
    if (name.length > GA_IMPORT_LIMITS.name) return { error: { reason: 'nameTooLong', message: T.nameTooLong, params: { max: GA_IMPORT_LIMITS.name } } };
    if (name !== '') fields.name = name;
  }
  if (raw.description !== undefined && raw.description !== '') {
    const d = clean(raw.description);
    if (d.length > GA_IMPORT_LIMITS.text) return { error: { reason: 'textTooLong', message: T.textTooLong, params: { max: GA_IMPORT_LIMITS.text } } };
    if (d !== '') fields.description = d;
  }
  if (raw.dpt !== undefined && raw.dpt.trim() !== '') {
    const dpt = parseGaDpt(raw.dpt);
    if (dpt) fields.dpt = dpt;
    else warnings.push({ line, reason: 'dpt', message: T.dpt, params: { value: raw.dpt } });
  }
  for (const [key, label] of [['central', 'Central'], ['unfiltered', 'Unfiltered']]) {
    const v = raw[key]?.trim();
    if (v === undefined || v === '') continue;
    const b = BOOL[v.toLowerCase()];
    if (b === undefined) return { error: { reason: 'field', message: T.field, params: { value: v, field: label } } };
    fields[key] = b;
  }
  const sec = raw.security?.trim();
  if (sec !== undefined && sec !== '') {
    const s = SEC[sec.toLowerCase()];
    if (!s) return { error: { reason: 'field', message: T.field, params: { value: sec, field: 'Security' } } };
    fields.security = s;
  }
  return { fields, warnings };
}

const emptyResult = (format, charset) => ({ format, charset, groups: [], addresses: [], skipped: [], warnings: [] });
function take(out, list, base, raw, skipInfo) {
  const r = readFields(raw, base.line);
  if (r.error) { out.skipped.push({ ...skipInfo, line: base.line, ...r.error }); return null; }
  out.warnings.push(...r.warnings);
  const item = { ...base, ...r.fields };
  list.push(item);
  return item;
}

const local = (name) => name.slice(name.indexOf(':') + 1);
const nsOf = (el) => Object.entries(el.attrs).find(([k]) => k === 'xmlns' || k.startsWith('xmlns:'))?.[1];

export function parseGaXml(input, { charset } = {}) {
  if (charset == null) {
    const bytes = typeof input === 'string' ? null : asBytes(input);
    const found = bytes ? xmlCharset(bytes) : null;
    if (found?.unknown) return { ...emptyResult('xml', null), error: { reason: 'xmlEncoding', message: T.xmlEncoding, params: { encoding: found.unknown } } };
    charset = found?.charset;
  }
  const { text, charset: cs } = decodeInput(input, charset, () => 'utf-8');
  const out = emptyResult('xml', cs);
  const lineOf = lineFinder(text);
  out.warnings.push(...undecodable(text, lineOf, cs));
  let root;
  try { root = parseXml(text, { spans: true }); } catch { out.error = { reason: 'xml', message: T.xml, params: null }; return out; }
  const top = root.children[0];
  if (!top || local(top.name) !== 'GroupAddress-Export' || nsOf(top) !== GA_XML_NS) {
    out.error = { reason: 'xmlRoot', message: T.xmlRoot, params: { ns: GA_XML_NS } };
    return out;
  }
  const walk = (el) => {
    for (const c of el.children) {
      const name = local(c.name);
      const line = lineOf(c.span.start);
      const a = c.attrs;
      if (name === 'GroupRange') {
        const s = a.RangeStart?.trim();
        const e = a.RangeEnd?.trim();
        const start = /^\d{1,5}$/.test(s ?? '') ? Number(s) : NaN;
        const end = /^\d{1,5}$/.test(e ?? '') ? Number(e) : NaN;
        if (!(start <= end && end <= 65535)) {
          out.skipped.push({ line, text: `${s ?? ''}–${e ?? ''}`, name: a.Name, reason: 'range', message: T.range, params: { range: `${s ?? ''}–${e ?? ''}` } });
        } else {
          take(out, out.groups, { line, start, end }, { name: a.Name, description: a.Description, unfiltered: a.Unfiltered, security: a.Security }, { text: `${start}–${end}`, name: a.Name });
        }
        walk(c);
      } else if (name === 'GroupAddress') {
        const addr = parseGaAddress(a.Address);
        if (!addr) { out.skipped.push({ line, text: a.Address ?? '', name: a.Name, reason: 'address', message: T.address, params: { address: a.Address ?? '' } }); continue; }
        take(out, out.addresses, { line, number: addr.number, text: a.Address.trim() },
          { name: a.Name, description: a.Description, dpt: a.DPTs, central: a.Central, unfiltered: a.Unfiltered, security: a.Security }, { text: a.Address.trim(), name: a.Name });
      }
    }
  };
  walk(top);
  return out;
}

function csvRecords(text, sep, limit = Infinity) {
  const out = [];
  let i = 0;
  let line = 1;
  const n = text.length;
  while (i < n && out.length < limit) {
    const startLine = line;
    const fields = [];
    let bad = false;
    for (;;) {
      let value = '';
      if (text[i] === '"') {
        i++;
        let closed = false;
        let from = i;
        while (i < n) {
          const c = text[i];
          if (c === '"') {
            value += text.slice(from, i);
            if (text[i + 1] === '"') { value += '"'; i += 2; from = i; continue; }
            i++;
            closed = true;
            break;
          }
          if (c === '\n' || (c === '\r' && text[i + 1] !== '\n')) line++;
          i++;
        }
        if (!closed) { value += text.slice(from, i); bad = true; }
        const rest = i;
        while (i < n && text[i] !== sep && text[i] !== '\n' && text[i] !== '\r') i++;
        value += text.slice(rest, i);
      } else {
        const from = i;
        while (i < n && text[i] !== sep && text[i] !== '\n' && text[i] !== '\r') i++;
        value = text.slice(from, i);
      }
      fields.push(value);
      if (i < n && text[i] === sep) { i++; continue; }
      break;
    }
    if (text[i] === '\r') i++;
    if (text[i] === '\n') i++;
    line++;
    if (fields.length === 1 && fields[0] === '' && !bad) continue;
    out.push(bad ? { line: startLine, fields, bad: 'unreadable' } : { line: startLine, fields });
  }
  return out;
}

function layoutOf(names, address, levels = null) {
  if (!CSV_NAMES.includes(names)) throw new Error(`parseGaCsv: Namen ${names} unbekannt`);
  if (!CSV_ADDRESS.includes(address)) throw new Error(`parseGaCsv: Adresse ${address} unbekannt`);
  const lv = levels === 3 || levels === 2 || levels === 'free' ? levels : null;
  if (lv === 'free' && (names === 'levels' || address !== 'number')) throw new Error(`parseGaCsv: Namen ${names} / Adresse ${address} sind in der freien Ansicht nicht möglich`);
  const L = lv === 2 ? 2 : 3;
  return { names, address, levels: lv, nameCols: names === 'levels' ? L : 1, addrCols: address === 'parts' ? L : 1, L };
}
const LEVEL_HEADER = { 3: CSV_LEVEL_HEADER[3].map((x) => x.toLowerCase()), 2: CSV_LEVEL_HEADER[2].map((x) => x.toLowerCase()) };
const EXTRA = [['central', 'central'], ['unfiltered', 'unfiltered'], ['description', 'description'], ['datapointtype', 'dpt'], ['security', 'security']];
const headerOf = (lay) => [
  ...(lay.names === 'levels' ? LEVEL_HEADER[lay.L] : [lay.names === 'leaf' ? 'group name' : 'group path']),
  ...(lay.address === 'parts' ? LEVEL_HEADER[lay.L] : ['address']),
];
const norm = (v) => String(v ?? '').trim().toLowerCase();
const isHeader = (fields, lay) => { const h = headerOf(lay); return fields.length >= h.length && h.every((x, k) => norm(fields[k]) === x); };

function partsOf(parts, levels) {
  if (parts.length !== levels) return null;
  const nums = [];
  let placeholder = false;
  for (const p of parts.map((x) => x.trim())) {
    if (p === '-' || p === '') { placeholder = true; continue; }
    if (placeholder || !/^\d{1,4}$/.test(p)) return null;
    nums.push(Number(p));
  }
  const max = levels === 3 ? [31, 7, 255] : [31, 2047];
  if (!nums.length || nums.some((x, k) => x > max[k])) return null;
  if (nums.length === levels) {
    const number = levels === 3 ? (nums[0] << 11) | (nums[1] << 8) | nums[2] : (nums[0] << 11) | nums[1];
    return { kind: 'ga', number, levels };
  }
  return { kind: 'group', depth: nums.length, parts: nums, levels };
}

function splitPath(text, depth) {
  const segs = String(text).split(CSV_PATH_SEPARATOR);
  const chain = segs.slice(0, Math.max(0, Math.min(depth - 1, segs.length - 1)));
  return { chain, own: segs.slice(chain.length).join(CSV_PATH_SEPARATOR) };
}

function matchRow(fields, lay, { extraAt = null } = {}) {
  const base = lay.nameCols + lay.addrCols;
  if (fields.length < base || (!extraAt && fields.length > base + EXTRA.length)) return { error: 'columns', expected: base, max: base + EXTRA.length };
  let a;
  if (lay.address === 'number') {
    const s = fields[lay.nameCols].trim();
    if (s === '') a = { kind: 'empty' };
    else if (/^\d{1,5}$/.test(s) && Number(s) <= 65535) a = { kind: 'ga', number: Number(s), levels: lay.levels ?? 3 };
    else return { error: 'address', expected: base, value: s };
  } else if (lay.address === 'text') {
    const parts = fields[lay.nameCols].split('/');
    a = partsOf(parts, lay.levels ?? (parts.length === 2 || parts.length === 3 ? parts.length : 3));
  } else a = partsOf(fields.slice(lay.nameCols, base), lay.levels ?? 3);
  if (!a) return { error: 'layout', expected: base };
  const extras = {};
  if (extraAt) for (const [k, at] of Object.entries(extraAt)) { if (at < fields.length) extras[k] = fields[at]; }
  else EXTRA.forEach(([, k], j) => { if (base + j < fields.length) extras[k] = fields[base + j]; });
  if (a.kind === 'empty') return { ...a, extras };
  const free = a.levels === 'free';
  const depth = a.kind === 'ga' ? (free ? 1 : a.levels) : a.depth;
  let names = null;
  let own;
  if (lay.names === 'levels') { names = fields.slice(0, lay.nameCols); own = names[depth - 1] ?? ''; }
  else if (lay.names === 'leaf') own = fields[0];
  else if (free) {
    own = fields[0].split(CSV_PATH_SEPARATOR).at(-1);
    return { ...a, names, own, path: fields[0], extras };
  } else { const p = splitPath(fields[0], depth); names = p.chain; own = p.own; }
  return { ...a, names, own, extras };
}

const mainBounds = (h) => ({ start: h << 11, end: (h << 11) + 2047 });
const middleBounds = (h, m) => ({ start: (h << 11) | (m << 8), end: ((h << 11) | (m << 8)) + 255 });
const boundsKey = (start, end) => `${Math.max(start, 1)}-${end}`;

export function parseGaCsv(input, options = {}) {
  const defined = Object.fromEntries(Object.entries(options).filter(([, v]) => v !== undefined && v !== null));
  let legacy = null;
  if (defined.layout !== undefined) {
    legacy = csvLayoutToOptions(defined.layout);
    if (!legacy) throw new Error(`parseGaCsv: Layout ${defined.layout} unbekannt`);
  }
  const { text, charset } = decodeInput(input, options.charset, guessCharset);
  const given = { ...(legacy ?? {}), ...defined };
  const guess = !given.names || !given.address || !given.separator || given.header === undefined ? detectCsvOptions(text, { levels: given.levels ?? null }) : {};
  const o = { ...guess, ...given, charset };
  const lay = layoutOf(o.names, o.address, o.levels ?? null);
  if (!CSV_SEPARATORS.includes(o.separator)) throw new Error(`parseGaCsv: Trennzeichen ${JSON.stringify(o.separator)} nicht erlaubt`);
  const out = { ...emptyResult('csv', charset), names: o.names, address: o.address, separator: o.separator, header: !!o.header };
  const lineOf = lineFinder(text);
  out.warnings.push(...undecodable(text, lineOf, charset));
  const records = csvRecords(text, o.separator);
  let extraAt = null;
  let rows = records;
  if (o.header && records.length) {
    const head = records[0].fields.map(norm);
    const base = lay.nameCols + lay.addrCols;
    const map = {};
    head.forEach((h, k) => { if (k >= base) { const e = EXTRA.find(([name]) => name === h); if (e && !(e[1] in map)) map[e[1]] = k; } });
    if (Object.keys(map).length) extraAt = map;
    rows = records.slice(1);
  }
  const implied = new Map();
  const explicit = new Set();
  let matched = 0;
  for (const r of rows) {
    if (r.bad) { out.skipped.push({ line: r.line, text: r.fields.join(o.separator), reason: 'unreadable', message: T.unreadable, params: null }); continue; }
    const m = matchRow(r.fields, lay, { extraAt });
    if (m.error) {
      const address = m.error === 'address';
      out.skipped.push({ line: r.line, text: r.fields.join(o.separator), reason: m.error, message: address ? T.address : m.error === 'columns' ? T.columns : T.layout,
        params: address ? { address: m.value } : { count: r.fields.length, min: m.expected, max: m.max } });
      continue;
    }
    matched++;
    if (m.kind === 'empty') continue;
    const x = m.extras;
    if (m.kind === 'ga') {
      const free = m.levels === 'free';
      const h = m.number >> 11;
      const text = free ? String(m.number) : m.levels === 3 ? `${h}/${(m.number >> 8) & 7}/${m.number & 255}` : `${h}/${m.number & 2047}`;
      take(out, out.addresses, { line: r.line, number: m.number, text, ...(m.path !== undefined && { path: m.path }) },
        { name: m.own, description: x.description, dpt: x.dpt, central: x.central, unfiltered: x.unfiltered, security: x.security }, { text, name: m.own });
      if (m.names && !free) {
        const add = (b, name) => { const k = boundsKey(b.start, b.end); if (name && !implied.has(k)) implied.set(k, { line: r.line, ...b, name }); };
        add(mainBounds(h), m.names[0]);
        if (m.levels === 3) add(middleBounds(h, (m.number >> 8) & 7), m.names[1]);
      }
    } else {
      const b = m.depth === 1 ? mainBounds(m.parts[0]) : middleBounds(m.parts[0], m.parts[1]);
      const text = [...m.parts, ...Array(m.levels - m.depth).fill('-')].join('/');
      const g = take(out, out.groups, { line: r.line, ...b }, { name: m.own, description: x.description, unfiltered: x.unfiltered, security: x.security }, { text, name: m.own });
      if (g) explicit.add(boundsKey(b.start, b.end));
      if (m.names && m.depth === 2) {
        const mb = mainBounds(m.parts[0]);
        const k = boundsKey(mb.start, mb.end);
        if (m.names[0] && !implied.has(k)) implied.set(k, { line: r.line, ...mb, name: m.names[0] });
      }
    }
  }
  for (const [k, g] of implied) if (!explicit.has(k)) out.groups.push(g);
  if (rows.length && !matched) out.noMatch = true;
  return out;
}

function candidates(levels, anyPath) {
  const pairs = levels === 'free' ? [['leaf', 'number'], ['path', 'number']]
    : [['levels', 'text'], ['leaf', 'text'], ['levels', 'parts'], ['leaf', 'parts'], ['path', 'text'], ['path', 'parts'], ['levels', 'number'], ['leaf', 'number'], ['path', 'number']];
  const all = pairs.map(([n, a]) => layoutOf(n, a, levels));
  if (!anyPath) return all;
  const rank = (l) => (l.names === 'path' ? 0 : 1);
  return all.map((l, i) => [l, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([l]) => l);
}

export function detectCsvOptions(input, { levels = null } = {}) {
  const { text, charset } = decodeInput(input, undefined, guessCharset);
  const SAMPLE = 200;
  let best = { separator: '\t', score: -1, records: [] };
  for (const sep of ['\t', ';', ',']) {
    const recs = csvRecords(text, sep, SAMPLE);
    const counts = new Map();
    for (const r of recs) counts.set(r.fields.length, (counts.get(r.fields.length) ?? 0) + 1);
    let score = 0;
    for (const [n, c] of counts) if (n >= 2 && c > score) score = c;
    if (score > best.score) best = { separator: sep, score, records: recs };
  }
  const recs = best.records;
  const lv = levels === 3 || levels === 2 || levels === 'free' ? levels : null;
  const anyPath = recs.some((r) => r.fields[0]?.includes(CSV_PATH_SEPARATOR));
  let list = candidates(lv, anyPath);
  let header = false;
  if (recs.length) {
    const byHeader = list.filter((l) => isHeader(recs[0].fields, l));
    if (byHeader.length) { header = true; list = byHeader; }
  }
  const data = header ? recs.slice(1) : recs;
  let pick = list[0];
  let top = -1;
  for (const l of list) {
    const hits = data.filter((r) => { if (r.bad) return false; const m = matchRow(r.fields, l); return !m.error && m.kind !== 'empty'; }).length;
    if (hits > top) { top = hits; pick = l; }
  }
  return { charset, separator: best.separator, header, names: pick.names, address: pick.address };
}

export function detectGaFormat(input, fileName = '') {
  const ext = /\.([a-z]+)$/i.exec(String(fileName))?.[1]?.toLowerCase();
  if (ext === 'xml') return 'xml';
  if (ext === 'csv' || ext === 'txt' || ext === 'tsv') return 'csv';
  const bytes = asBytes(input);
  const head = bytes ? String.fromCharCode(...bytes.subarray(bomCharset(bytes) ? 3 : 0, 64)) : String(input ?? '').slice(0, 64);
  return /^\s*</.test(head.replace(/^\uFEFF/, '')) ? 'xml' : 'csv';
}

const plainParams = (p) => (p && typeof p === 'object' && !Array.isArray(p)
  ? Object.fromEntries(Object.entries(p).slice(0, 20).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => [k.slice(0, 40), typeof v === 'string' ? v.slice(0, 500) : v]))
  : null);
const isInt = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const lineNo = (v) => (isInt(v, 0, 1e9) ? v : 0);
function checkFields(a, keys) {
  const f = {};
  for (const k of keys) {
    const v = a[k];
    if (v === undefined) continue;
    if (k === 'name' || k === 'description') {
      if (typeof v !== 'string' || v.length > (k === 'name' ? GA_IMPORT_LIMITS.name : GA_IMPORT_LIMITS.text)) return null;
      const s = v.replace(XML_INVALID, '');
      if (s !== '') f[k] = s;
    } else if (k === 'dpt') {
      if (typeof v !== 'string' || parseGaDpt(v) !== v) return null;
      f.dpt = v;
    } else if (k === 'central' || k === 'unfiltered') {
      if (typeof v !== 'boolean') return null;
      f[k] = v;
    } else if (k === 'security') {
      if (typeof v !== 'string' || !Object.hasOwn(SEC, v)) return null;
      f.security = v;
    }
  }
  return f;
}
export function cleanParsed(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const lists = ['groups', 'addresses', 'skipped', 'warnings'];
  if (lists.some((k) => x[k] !== undefined && !Array.isArray(x[k]))) return null;
  if (lists.reduce((n, k) => n + (x[k]?.length ?? 0), 0) > 300_000) return null;
  const out = { format: GA_IMPORT_FORMATS.includes(x.format) ? x.format : 'csv', groups: [], addresses: [], skipped: [], warnings: [] };
  if (CSV_NAMES.includes(x.names)) out.names = x.names;
  if (CSV_ADDRESS.includes(x.address)) out.address = x.address;
  if (x.noMatch === true) out.noMatch = true;
  if (x.error && typeof x.error === 'object') out.error = { reason: String(x.error.reason ?? '').slice(0, 40), message: String(x.error.message ?? '').slice(0, 500), params: plainParams(x.error.params) };
  for (const a of x.addresses ?? []) {
    if (!a || typeof a !== 'object' || !isInt(a.number, 0, 65535)) return null;
    const f = checkFields(a, ['name', 'description', 'dpt', 'central', 'unfiltered', 'security']);
    if (!f) return null;
    out.addresses.push({ line: lineNo(a.line), number: a.number, text: typeof a.text === 'string' && a.text.length <= 20 ? a.text : String(a.number),
      ...(typeof a.path === 'string' && a.path.length <= 2000 && { path: a.path }), ...f });
  }
  for (const g of x.groups ?? []) {
    if (!g || typeof g !== 'object' || !isInt(g.start, 0, 65535) || !isInt(g.end, g.start, 65535)) return null;
    const f = checkFields(g, ['name', 'description', 'unfiltered', 'security']);
    if (!f) return null;
    out.groups.push({ line: lineNo(g.line), start: g.start, end: g.end, ...f });
  }
  const note = (s) => (s && typeof s === 'object' ? {
    line: lineNo(s.line), reason: String(s.reason ?? '').slice(0, 40), message: String(s.message ?? '').slice(0, 500), params: plainParams(s.params),
    ...(typeof s.text === 'string' && { text: s.text.slice(0, 500) }), ...(typeof s.name === 'string' && { name: s.name.slice(0, GA_IMPORT_LIMITS.name) }),
  } : null);
  for (const s of x.skipped ?? []) { const n = note(s); if (n) out.skipped.push(n); }
  for (const w of x.warnings ?? []) { const n = note(w); if (n) out.warnings.push(n); }
  return out;
}

export const GA_IMPORT_KINDS = ['groupMissing', 'groupName', 'new', 'changed', 'dptBlocked', 'skipped'];
const FIELDS = ['name', 'description', 'dpt', 'central', 'unfiltered', 'security'];
const known = (b) => Number.isFinite(b) && b > 0;

export function gaAddressText(number, style) {
  if (style === 'Free') return String(number);
  if (style === 'TwoLevel') return `${number >> 11}/${number & 2047}`;
  return `${number >> 11}/${(number >> 8) & 7}/${number & 255}`;
}

export function planGaImport(project, parsed, { modelOf = null, dptBits = new Map(), secureApp = null } = {}) {
  const tree = project?.groupAddresses ?? { mains: [] };
  const style = gaStyleOf(tree);
  const free = style === 'Free';
  const textOf = (n) => gaAddressText(n, style);

  const gas = new Map();
  const names = new Map();
  const groups = new Map();
  walkGa(tree, (n, level, main, middle) => {
    if (level === 'ga') {
      const number = free ? Number(n.address) : gaNumber(main, middle, n);
      if (!gas.has(number)) gas.set(number, n);
      if (n.name) { if (!names.has(n.name)) names.set(n.name, []); names.get(n.name).push(number); }
    } else if (level === 'main') {
      const b = mainBounds(n.address);
      groups.set(boundsKey(b.start, b.end), { node: n, level, text: `${n.address}` });
    } else if (level === 'middle') {
      const b = middleBounds(main.address, n.address);
      groups.set(boundsKey(b.start, b.end), { node: n, level, text: `${main.address}/${n.address}` });
    } else if (level === 'range') {
      const k = boundsKey(Number(n.start), Number(n.end));
      if (!groups.has(k)) groups.set(k, { node: n, level, text: `${n.start}–${n.end}` });
    }
  });
  const fileGroups = new Map();
  for (const g of parsed?.groups ?? []) { const k = boundsKey(g.start, g.end); if (!fileGroups.has(k)) fileGroups.set(k, g); }

  let index = null;
  const linksOf = (id) => { index ??= associationIndex(project); return index.get(id) ?? null; };
  const linkedBits = (id) => {
    const links = modelOf ? linksOf(id) : null;
    if (!links) return null;
    return associationRows(project, id, modelOf, links).map((r) => objectSizeBits(r.size)).find(known) ?? null;
  };
  const chainOf = (n) => {
    const out = [];
    let list = freeRoots(tree);
    for (;;) {
      const r = list.find((x) => n >= Number(x.start) && n <= Number(x.end));
      if (!r) return out;
      out.push(r);
      list = (r.ranges ?? []).filter(Boolean);
    }
  };
  const rangeFor = (n) => chainOf(n).at(-1) ?? null;
  const freeName = (a) => {
    if (!free || typeof a.path !== 'string') return a.name;
    const chain = chainOf(a.number);
    if (!chain.length) return a.name;
    const lead = `${chain.map((r) => r.name ?? '').join(CSV_PATH_SEPARATOR)}${CSV_PATH_SEPARATOR}`;
    const rest = a.path.startsWith(lead) ? a.path.slice(lead.length).replace(XML_INVALID, '') : '';
    return rest !== '' && rest.length <= GA_IMPORT_LIMITS.name ? rest : a.name;
  };

  const groupRows = new Map();
  const needMain = (h) => {
    const b = mainBounds(h);
    const k = boundsKey(b.start, b.end);
    if (groups.has(k)) return null;
    const id = `g:${h}`;
    if (!groupRows.has(id)) {
      const f = fileGroups.get(k);
      groupRows.set(id, { id, kind: 'groupMissing', ...(f && { line: f.line }), level: 'main', main: h, text: `${h}`, name: f?.name ?? '', requires: [], gas: 0, choice: true, start: Math.max(b.start, 1) });
    }
    return id;
  };
  const needMiddle = (h, m) => {
    const b = middleBounds(h, m);
    const k = boundsKey(b.start, b.end);
    if (groups.has(k)) return null;
    const id = `g:${h}/${m}`;
    if (!groupRows.has(id)) {
      const parent = needMain(h);
      const f = fileGroups.get(k);
      groupRows.set(id, { id, kind: 'groupMissing', ...(f && { line: f.line }), level: 'middle', main: h, middle: m, text: `${h}/${m}`, name: f?.name ?? '', requires: parent ? [parent] : [], gas: 0, choice: true, start: Math.max(b.start, 1) });
    }
    return id;
  };
  const groupFor = (n) => {
    const id = style === 'TwoLevel' ? needMain(n >> 11) : needMiddle(n >> 11, (n >> 8) & 7);
    return id ? [id] : [];
  };

  const gaRows = [];
  const skipped = (parsed?.skipped ?? []).map((s) => ({ ...s, kind: 'skipped' }));
  const skip = (a, reason, message, params) => skipped.push({ kind: 'skipped', line: a.line, text: a.text ?? String(a.number), ...(a.name !== undefined && { name: a.name }), reason, message, params });
  const elsewhere = (name, number) => {
    const list = (names.get(name) ?? []).filter((x) => x !== number);
    if (!list.length) return null;
    const shown = list.slice(0, 3).map(textOf);
    return { addresses: shown, more: list.length - shown.length, message: T.nameElsewhere, params: { name, addresses: shown.join(', ') } };
  };
  const seen = new Map();
  let same = 0;
  for (const a0 of parsed?.addresses ?? []) {
    const a = free && a0.path !== undefined ? { ...a0, name: freeName(a0) } : a0;
    if (a.number === 0) {
      const parts = String(a.text ?? '').split('/').length;
      skip(a, 'zero', parts === 3 ? T.zero3 : parts === 2 ? T.zero2 : T.zero, null);
      continue;
    }
    if (seen.has(a.number)) { skip(a, 'duplicate', T.duplicate, { address: a.text ?? String(a.number), first: seen.get(a.number) }); continue; }
    seen.set(a.number, a.line);
    const text = textOf(a.number);
    const node = gas.get(a.number);
    if (!node) {
      let range = null;
      if (free) {
        range = rangeFor(a.number);
        if (!range) { skip(a, 'noRange', T.noRange, { address: text }); continue; }
      }
      const fields = Object.fromEntries(FIELDS.filter((f) => f !== 'name' && a[f] !== undefined).map((f) => [f, a[f]]));
      const row = { id: `a:${a.number}`, kind: 'new', line: a.line, address: a.number, text, name: a.name ?? '', fields, requires: free ? [] : groupFor(a.number), choice: true };
      if (range) row.range = { id: range.id, text: `${range.start}–${range.end}`, name: range.name ?? '' };
      const e = a.name ? elsewhere(a.name, a.number) : null;
      if (e) row.nameElsewhere = e;
      if (a.security === 'on') row.security = { from: null, to: 'on', download: false, message: T.security };
      gaRows.push(row);
      continue;
    }
    const cur = { name: node.name ?? '', description: node.description ?? '', dpt: firstDpt(node.dpt) ?? '', central: !!node.central, unfiltered: !!node.unfiltered, security: node.security ?? 'auto' };
    const diffs = [];
    let blocked = null;
    for (const f of FIELDS) {
      if (a[f] === undefined || a[f] === cur[f]) continue;
      if (f === 'dpt') {
        const bits = gaBitsOf(a.dpt, dptBits);
        const linked = known(bits) ? linkedBits(node.id) : null;
        if (known(linked) && bits !== linked) {
          blocked = { from: cur.dpt, to: a.dpt, bits, linked, message: T.dptBlocked, params: { dpt: a.dpt, bits, linked } };
          continue;
        }
      }
      diffs.push({ field: f, from: cur[f], to: a[f] });
    }
    if (!diffs.length && !blocked) { same++; continue; }
    const row = { id: `a:${a.number}`, kind: diffs.length ? 'changed' : 'dptBlocked', line: a.line, address: a.number, text, gaId: node.id, name: cur.name, diffs, requires: [] };
    if (diffs.length) row.choice = true;
    if (blocked) row.dptBlocked = blocked;
    const sec = diffs.find((d) => d.field === 'security');
    if (sec) row.security = { from: sec.from, to: sec.to, download: !!linksOf(node.id), message: T.security };
    const nd = diffs.find((d) => d.field === 'name');
    const e = nd ? elsewhere(nd.to, a.number) : null;
    if (e) row.nameElsewhere = e;
    gaRows.push(row);
  }

  const nameRows = [];
  for (const [k, g] of fileGroups) {
    const p = groups.get(k);
    if (p) {
      if (g.name && g.name !== (p.node.name ?? '')) {
        nameRows.push({ id: `n:${k}`, kind: 'groupName', line: g.line, groupId: p.node.id, level: p.level, text: p.text, from: p.node.name ?? '', to: g.name, requires: [], choice: true, start: Math.max(g.start, 1) });
      }
      continue;
    }
    if (free) continue;
    const h = g.end >> 11;
    const mb = mainBounds(h);
    if (boundsKey(mb.start, mb.end) === k) { needMain(h); continue; }
    if (style === 'ThreeLevel') {
      const m = (g.end >> 8) & 7;
      const b = middleBounds(h, m);
      if (boundsKey(b.start, b.end) === k) needMiddle(h, m);
    }
  }
  for (const r of gaRows) {
    const stack = [...r.requires];
    while (stack.length) { const g = groupRows.get(stack.pop()); if (g) { g.gas++; stack.push(...g.requires); } }
  }

  const byStart = (a, b) => a.start - b.start || (a.level === 'main' ? -1 : 1);
  const rows = [
    ...[...groupRows.values()].sort(byStart),
    ...nameRows.sort((a, b) => a.start - b.start),
    ...gaRows.sort((a, b) => a.address - b.address),
    ...skipped.sort((a, b) => (a.line ?? 0) - (b.line ?? 0)).map((s, i) => ({ id: `s:${i}`, ...s, requires: [] })),
  ];
  const counts = Object.fromEntries(GA_IMPORT_KINDS.map((k) => [k, 0]));
  for (const r of rows) counts[r.kind]++;
  counts.same = same;
  const changes = rows.filter((r) => r.choice).length;
  const hints = [];
  if (parsed?.error) hints.push({ code: parsed.error.reason, message: parsed.error.message, params: parsed.error.params ?? null });
  if (parsed?.noMatch) hints.push({ code: 'noMatch', message: T.noMatch, params: null });
  const secure = (project?.devices ?? []).filter((d) => d?.secureCommissioning === true && (!secureApp || secureApp(d)));
  if (secure.length) hints.push({ code: 'deviceSecurity', message: T.deviceSecurity, params: { count: secure.length } });
  if (!changes) hints.push({ code: 'empty', message: T.empty, params: null });
  return { style, format: parsed?.format ?? null, rows, same, counts, changes, empty: !changes, hints, warnings: [...(parsed?.warnings ?? [])] };
}

export function resolveChoices(plan, choices = {}) {
  const byId = new Map(plan.rows.map((r) => [r.id, r]));
  const memo = new Map();
  const visit = (r) => {
    if (memo.has(r.id)) return memo.get(r.id);
    const own = r.choice === true && (typeof choices?.[r.id] === 'boolean' ? choices[r.id] : true);
    let res = { apply: own, ignoredBy: null };
    memo.set(r.id, res);
    if (own) {
      for (const id of r.requires ?? []) {
        const q = byId.get(id);
        const d = q ? visit(q) : { apply: false, ignoredBy: null };
        if (!d.apply) { res = { apply: false, ignoredBy: d.ignoredBy ?? id }; break; }
      }
    }
    memo.set(r.id, res);
    return res;
  };
  for (const r of plan.rows) visit(r);
  return memo;
}

export function chooseKind(plan, kind, value, choices = {}) {
  const out = { ...choices };
  for (const r of plan.rows) if (r.kind === kind && r.choice) out[r.id] = !!value;
  return out;
}

export function selectionToOps(plan, choices = {}) {
  const res = resolveChoices(plan, choices);
  const on = (r) => res.get(r.id)?.apply === true;
  const ops = [];
  for (const r of plan.rows) if (r.kind === 'groupMissing' && r.level === 'main' && on(r)) ops.push({ op: 'addGroup', main: r.main, name: r.name });
  for (const r of plan.rows) if (r.kind === 'groupMissing' && r.level === 'middle' && on(r)) ops.push({ op: 'addGroup', main: r.main, middle: r.middle, name: r.name });
  for (const r of plan.rows) if (r.kind === 'groupName' && on(r)) ops.push({ op: 'renameGroup', id: r.groupId, name: r.to });
  for (const r of plan.rows) if (r.kind === 'new' && on(r)) ops.push({ op: 'addGa', address: r.address, name: r.name, ...r.fields });
  for (const r of plan.rows) if (r.kind === 'changed' && on(r)) ops.push({ op: 'updateGa', id: r.gaId, address: r.address, set: Object.fromEntries(r.diffs.map((d) => [d.field, d.to])) });
  return ops;
}
