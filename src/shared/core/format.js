import { LOCALES } from './i18n.js';
import { hex } from './hex.js';

export const decimalSep = (lang = 'de') => (lang === 'en' ? '.' : ',');

export const etsVersion = (v) => { const n = Number(v); return Number.isFinite(n) ? `${n >> 4}.${n & 15}` : String(v ?? ''); };

export function fmtBytes(b, locale = 'de-DE', { bytes = false } = {}) {
  const n = Number(b);
  const dec = (v, d) => v.toLocaleString(locale, { minimumFractionDigits: d, maximumFractionDigits: d });
  if (n >= 1073741824) return `${dec(n / 1073741824, 2)} GiB`;
  if (n >= 10 * 1048576) return `${dec(n / 1048576, 1)} MiB`;
  if (n === 0) return `${(0).toLocaleString(locale)} ${bytes ? 'B' : 'KiB'}`;
  if (bytes && n < 1024) return `${Math.max(0, Math.round(n)).toLocaleString(locale)} B`;
  return `${Math.max(1, Math.round(n / 1024)).toLocaleString(locale)} KiB`;
}

export function sizeBits(size) {
  const m = /^(\d+)\s*(bit|byte)/i.exec(String(size ?? ''));
  return m ? Number(m[1]) * (/byte/i.test(m[2]) ? 8 : 1) : 0;
}

export const TIME_UNIT_MS = {
  Hours: 3600000, Minutes: 60000, Seconds: 1000, HundredMilliseconds: 100, TenMilliseconds: 10, Milliseconds: 1,
  PackedSecondsAndMilliseconds: 1, PackedDaysHoursMinutesAndSeconds: 1000, PackedMinutesSecondsAndMilliseconds: 1,
};
const TIME_UNIT_HINT = {
  Hours: 'Duration_hhmm', Minutes: 'Duration_hhmm', Seconds: 'Duration_hhmmss', HundredMilliseconds: 'Duration_hhmmssf',
  TenMilliseconds: 'Duration_hhmmssff', Milliseconds: 'Duration_hhmmssfff', PackedSecondsAndMilliseconds: 'Duration_hhmmssfff',
  PackedDaysHoursMinutesAndSeconds: 'Duration_hhmmss', PackedMinutesSecondsAndMilliseconds: 'Duration_hhmmssfff',
};
const TIME_PARTS = ['d', 'h', 'm', 's'];
const PART_MS = { d: 86400000, h: 3600000, m: 60000, s: 1000 };
const PART_TEXT = { d: 'd', h: 'hh', m: 'mm', s: 'ss' };

function hintParts(hint) {
  const m = /^(?:Time|Duration)_(d?)((?:hh)?)((?:mm)?)((?:ss)?)(f{0,3})$/.exec(hint ?? '');
  if (!m) return null;
  const parts = TIME_PARTS.filter((_, i) => m[i + 1]);
  const first = TIME_PARTS.indexOf(parts[0]);
  if (!parts.some((p) => p !== 'd') || parts.some((p, i) => TIME_PARTS[first + i] !== p) || (m[5] && parts.at(-1) !== 's')) return null;
  return { parts, frac: m[5].length };
}

export function timeFormat(type, sep = ',') {
  const hint = hintParts(type?.ui) ? type.ui : TIME_UNIT_HINT[type?.unit] ?? 'Duration_hhmmss';
  const { parts, frac } = hintParts(hint);
  const head = parts[0] === 'd' ? 'd ' : '';
  const suffix = head + parts.filter((p) => p !== 'd').map((p) => PART_TEXT[p]).join(':') + (frac ? sep + 'f'.repeat(frac) : '');
  return { hint, unitMs: TIME_UNIT_MS[type?.unit] ?? 1000, parts, frac, suffix };
}

export function timeText(type, val, sep = ',') {
  const n = Number(val);
  if (val === '' || val === null || val === undefined || !Number.isFinite(n)) return String(val ?? '');
  const { parts, frac, unitMs } = timeFormat(type, sep);
  const smallest = frac ? 10 ** (3 - frac) : PART_MS[parts.at(-1)];
  let rest = Math.floor(Math.round(Math.abs(n) * unitMs) / smallest) * smallest;
  const nums = parts.map((p) => { const v = Math.floor(rest / PART_MS[p]); rest -= v * PART_MS[p]; return v; });
  const out = parts.map((p, i) => (p === 'd' ? String(nums[i]) : String(nums[i]).padStart(2, '0')));
  const day = parts[0] === 'd' ? `${out.shift()} ` : '';
  const fraction = frac ? sep + String(Math.floor(rest / smallest)).padStart(frac, '0') : '';
  return (n < 0 && (rest || nums.some(Boolean)) ? '-' : '') + day + out.join(':') + fraction;
}

export function parseTime(type, text) {
  const { parts, unitMs } = timeFormat(type);
  let s = String(text ?? '').trim();
  let sign = 1;
  if (s.startsWith('-')) { sign = -1; s = s.slice(1).trim(); }
  let ms = 0;
  if (parts[0] === 'd') {
    const m = /^(\d+)\s+(\S.*)$/.exec(s);
    if (m) { ms += Number(m[1]) * PART_MS.d; s = m[2]; }
  }
  const fields = parts.filter((p) => p !== 'd');
  const fm = /^(.*?)[.,](\d+)$/.exec(s);
  if (fm) s = fm[1];
  const nums = s === '' ? [] : s.split(':').map((x) => x.trim());
  if ((!nums.length && !fm) || nums.length > fields.length || nums.some((x) => !/^\d+$/.test(x))) return null;
  const used = fields.slice(fields.length - nums.length);
  used.forEach((p, i) => { ms += Number(nums[i]) * PART_MS[p]; });
  if (fm) ms += Number(`0.${fm[2]}`) * PART_MS[fields.at(-1)];
  const v = Math.round((sign * ms) / unitMs);
  return v === 0 ? 0 : v;
}

export const checkboxChecked = (val) => String(val ?? '').trim() !== '' && Number.isFinite(Number(val)) && Number(val) !== 0;
export const checkboxOn = (type) => (type?.signed && !(type.min > -1) ? '-1' : '1');

const HEX_COLOR = /^#?[0-9a-f]{6}(?:[0-9a-f]{2})?$/i;
const ETS_COLOR = /^[0-9A-F]{6}$/;
const DEC_COLOR = /^\d{1,3}(?:[ ,;]+\d{1,3}){2,3}$/;

const INT_COLOR = /^[+-]?\d{1,10}$/;

const argbParts = (s) => {
  if (!INT_COLOR.test(s)) return [];
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n < -2147483648 || n > 4294967295) return [];
  const u = n >>> 0;
  return [(u >>> 16) & 255, (u >>> 8) & 255, u & 255];
};

export function colorParts(val) {
  const s = String(val ?? '').trim();
  if (HEX_COLOR.test(s)) return s.replace('#', '').match(/../g).map((h) => parseInt(h, 16));
  return DEC_COLOR.test(s) ? s.split(/[ ,;]+/).map((x) => Math.min(255, Number(x))) : argbParts(s);
}

export const colorHexText = (val) => { const s = typeof val === 'string' ? val.trim() : ''; return HEX_COLOR.test(s) ? s.replace('#', '').toUpperCase() : null; };

export function colorToArgb(val) {
  const p = colorParts(val);
  return p.length >= 3 ? (0xFF000000 | (p[0] << 16) | (p[1] << 8) | p[2]) | 0 : null;
}

export function argbToHex(n) {
  if (typeof n !== 'number' || !Number.isInteger(n) || n < -2147483648 || n > 4294967295) return null;
  return (n >>> 0 & 0xFFFFFF).toString(16).padStart(6, '0').toUpperCase();
}

export function colorRepair(val) {
  const s = String(val ?? '').trim();
  if (ETS_COLOR.test(s)) return null;
  const p = colorParts(s);
  return p.length >= 3 ? hex2(p.slice(0, 3)).toUpperCase() : null;
}

export const colorRepairCandidate = (v) => /^\s*(?:-\d{1,10}|#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?|[0-9A-Fa-f]{8}|(?=[0-9A-F]*[a-f])[0-9A-Fa-f]{6})\s*$/.test(String(v ?? ''));
const hex2 = (nums) => nums.map((x) => x.toString(16).padStart(2, '0')).join('');

export const isHsv = (space) => /^hsv$/i.test(String(space ?? '').trim());

export function rgbToHsv(r, g, b) {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d + 6) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  return [Math.round((h / 6) * 255), max ? Math.round((d / max) * 255) : 0, max];
}

export function parseColor(val) {
  const [r = 0, g = 0, b = 0, w = null] = colorParts(val);
  return { rgb: `#${hex2([r, g, b])}`, w };
}

export function colorValue(prev, rgb) {
  const nums = String(rgb).replace('#', '').match(/../g).map((h) => parseInt(h, 16));
  const old = colorParts(prev);
  if (ETS_COLOR.test(String(prev ?? '')) && old.length === 3 && old.every((x, i) => x === nums[i])) return prev;
  return hex2(nums).toUpperCase();
}

export function colorText(val) {
  const nums = colorParts(val);
  return nums.length ? `#${hex2(nums).toUpperCase()}` : String(val ?? '');
}

export function ipv4Value(text) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const b = m.slice(1).map(Number);
  return b.every((x) => x <= 255) ? b.join('.') : null;
}

export function ipv6Groups(text) {
  let s = String(text ?? '').trim();
  if (!s || /[^0-9a-f:.]/i.test(s)) return null;
  const v4 = /^(.*:)(\d+\.[\d.]*)$/.exec(s);
  if (v4) {
    const b = ipv4Value(v4[2])?.split('.').map(Number);
    if (!b) return null;
    s = `${v4[1]}${((b[0] << 8) | b[1]).toString(16)}:${((b[2] << 8) | b[3]).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const groups = (x) => (x === '' ? [] : x.split(':'));
  const head = groups(halves[0]);
  const tail = halves.length === 2 ? groups(halves[1]) : [];
  const gap = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (halves.length === 2 ? gap < 1 : head.length !== 8) return null;
  const all = [...head, ...Array(gap).fill('0'), ...tail];
  return all.every((g) => /^[0-9a-f]{1,4}$/i.test(g)) ? all.map((g) => parseInt(g, 16)) : null;
}

export const ipv6Value = (text) => ipv6Groups(text)?.map((g) => hex(g, 4)).join(':') ?? null;

export function ipv6Text(val) {
  const g = ipv6Groups(val);
  if (!g) return String(val ?? '');
  let best = [-1, 0];
  for (let i = 0; i < 8;) {
    let j = i;
    while (j < 8 && g[j] === 0) j++;
    if (j - i > best[1]) best = [i, j - i];
    i = j > i ? j : i + 1;
  }
  const txt = g.map((x) => x.toString(16));
  if (best[1] < 2) return txt.join(':');
  return `${txt.slice(0, best[0]).join(':')}::${txt.slice(best[0] + best[1]).join(':')}`;
}

export const ipValue = (type, text) => (type?.version === 'IPv6' ? ipv6Value(text) : ipv4Value(text));
export const ipText = (type, val) => (type?.version === 'IPv6' ? ipv6Text(val) : String(val ?? ''));

export const decimalComma = (text, sep = ',') => text.replace('.', sep);

export function floatText(val, sep = ',') {
  const num = Number(val);
  return val === '' || !Number.isFinite(num) ? String(val) : String(+num.toPrecision(15)).replace('.', sep);
}

export function floatFormatParse(fmt) {
  const m = /^([#,]*[0,]+)(?:\.(0*))?(?:([eE])([+-]?)(0+))?$/.exec(String(fmt ?? ''));
  if (!m) return null;
  const intPart = m[1];
  const trailing = /,*$/.exec(intPart)[0].length;
  const body = intPart.slice(0, intPart.length - trailing);
  return {
    group: body.includes(','), scale: trailing, intMin: (body.match(/0/g) ?? []).length, frac: (m[2] ?? '').length,
    exp: m[3] ? { ch: m[3], sign: m[4], digits: m[5].length } : null,
  };
}

export const floatPrecision = (fmt) => floatFormatParse(fmt)?.frac ?? null;

const roundAway = (n, f) => {
  const p = 10 ** f;
  return Math.sign(n) * Math.round(Number((Math.abs(n) * p).toPrecision(15))) / p;
};

export function floatRound(n, fmt, standard) {
  const f = floatPrecision(fmt);
  if (f === null || !Number.isFinite(n)) return n;
  if (standard !== undefined && Math.abs(n - Number(standard)) <= Number.EPSILON) return n;
  return roundAway(n, f);
}

export function floatFormatText(fmt, val, sep = ',') {
  const p = floatFormatParse(fmt);
  const n = Number(val);
  if (!p || val === '' || val === null || val === undefined || !Number.isFinite(n)) return floatText(val, sep);
  const grp = sep === ',' ? '.' : ',';
  let v = n / 1000 ** p.scale;
  let tail = '';
  if (p.exp) {
    let e = v === 0 ? 0 : Math.floor(Math.log10(Math.abs(v))) - (p.intMin - 1);
    let mant = roundAway(v / 10 ** e, p.frac);
    if (Math.abs(mant) >= 10 ** p.intMin) { e += 1; mant = roundAway(v / 10 ** e, p.frac); }
    v = mant;
    const sg = e < 0 ? '-' : p.exp.sign === '+' ? '+' : '';
    tail = p.exp.ch + sg + String(Math.abs(e)).padStart(p.exp.digits, '0');
  } else v = roundAway(v, p.frac);
  const [ip, fp = ''] = Math.abs(v).toFixed(p.frac).split('.');
  let int = ip.padStart(p.intMin, '0');
  if (p.group) int = int.replace(/\B(?=(\d{3})+(?!\d))/g, grp);
  return (v < 0 ? '-' : '') + int + (p.frac ? sep + fp : '') + tail;
}

export const floatDisplay = (t, val, sep = ',') => (t?.fmt ? floatFormatText(t.fmt, val, sep) : floatText(val, sep));

export const sliderStep = (t) => {
  const s = (t.max - t.min) / 100;
  const f = floatPrecision(t.fmt);
  return f === null ? s : Math.round(s * 10 ** f) / 10 ** f;
};

export function floatStep(v, dir, step, { min, max, standard = 0 } = {}) {
  const st = Math.abs(step);
  const eps = st * 1e-9;
  const k = (v - standard) / st;
  const kn = dir > 0 ? Math.floor(k + eps) + 1 : Math.ceil(k - eps) - 1;
  let to = Number((standard + kn * st).toPrecision(15));
  if (Number.isFinite(max) && to > max) to = max;
  if (Number.isFinite(min) && to < min) to = min;
  return to;
}

export function valueText(type, val, sep = ',') {
  if (val === undefined || val === null) return '';
  switch (type?.kind) {
    case 'time': return timeText(type, val, sep);
    case 'ip': return ipText(type, val);
    case 'float': return floatDisplay(type, val, sep);
    case 'color': return colorText(val);
    default: return String(val);
  }
}

export function sizeText(bits) {
  const n = Number(bits);
  if (!Number.isFinite(n) || n <= 0) return '';
  const bytes = Math.floor(n / 8);
  const rest = n % 8;
  if (!bytes) return `${rest} Bit`;
  return rest ? `${bytes} Byte ${rest} Bit` : `${bytes} Byte`;
}

export { hex };
export const bitAddr = (bit) => `0x${hex(bit >> 3, 4)}.${bit & 7}`;

export const singleLine = (text) => String(text ?? '').replace(/[ \t]*(?:\r\n|[\r\n])[ \t]*/g, ' ');

export const keepSpaces = (text) => singleLine(text).replace(/^ +| +$| {2,}/g, (m) => ' '.repeat(m.length));

export const searchText = (text) => String(text ?? '').replace(/\s+/g, ' ').toLowerCase();
export const searchQuery = (search) => searchText(search).trim();

export function searchRanges(text, query) {
  const s = String(text ?? '');
  if (!query) return [];
  let norm = '';
  const from = [];
  const to = [];
  for (let i = 0; i < s.length;) {
    const ws = /\s/.test(s[i]);
    let j = i + 1;
    if (ws) while (j < s.length && /\s/.test(s[j])) j++;
    const part = ws ? ' ' : s[i].toLowerCase();
    for (let k = 0; k < part.length; k++) { from.push(i); to.push(j); }
    norm += part;
    i = j;
  }
  const out = [];
  for (let at = norm.indexOf(query); at >= 0; at = norm.indexOf(query, at + query.length)) out.push([from[at], to[at + query.length - 1]]);
  return out;
}

const NUM_LOCALE = LOCALES;
const pad = (n, w = 2) => String(n).padStart(w, '0');

export function timestampText(iso, lang = 'de') {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  const ms = pad(d.getMilliseconds(), 3);
  return lang === 'en'
    ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${time}.${ms}`
    : `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${time},${ms}`;
}

export function decimalText(value, { lang = 'de', decimals = 0, group = false } = {}) {
  if (!Number.isFinite(value)) return String(value);
  return value.toLocaleString(NUM_LOCALE[lang] ?? NUM_LOCALE.de, { minimumFractionDigits: 0, maximumFractionDigits: decimals, useGrouping: group });
}
