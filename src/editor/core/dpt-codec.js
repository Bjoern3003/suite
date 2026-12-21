import { dptInfo, dptRange, F16_MIN, F16_MAX } from '../../shared/core/dpt-spec.js';
import { encodeF16 } from '../../shared/core/float16.js';

const ok = (bytes, bits, text) => ({ bytes, bits, text });
const err = (error) => ({ error });
const isInt = (v) => typeof v === 'number' && Number.isInteger(v);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const bit = (v) => (v === true ? 1 : v === false ? 0 : v);
const num = (v, res) => {
  const d = res && res < 1 ? Math.min(10, Math.ceil(-Math.log10(res) - 1e-9)) : 0;
  return String(+v.toFixed(d));
};
const withUnit = (text, unit) => (unit ? `${text} ${unit}` : text);
const pad = (n, w = 2) => String(n).padStart(w, '0');
const inRange = (v, lo, hi) => isInt(v) && v >= lo && v <= hi;
const lenCheck = (bytes, n) => (bytes && bytes.length === n ? null : err('length'));

const B1 = {
  enc: (i, v) => { v = bit(v); return v === 0 || v === 1 ? ok([v], 1, String(v)) : err(typeof v === 'number' ? 'range' : 'type'); },
  dec: (i, b) => lenCheck(b, 1) ?? (b[0] > 1 ? err('invalid') : { value: b[0], text: String(b[0]), unit: '' }),
};

const B2 = {
  enc: (i, x) => {
    if (!isObj(x)) return err('type');
    const c = bit(x.control), v = bit(x.value);
    if (![0, 1].includes(c) || ![0, 1].includes(v)) return err('range');
    return ok([(c << 1) | v], 2, `${c}${v}`);
  },
  dec: (i, b) => lenCheck(b, 1) ?? (b[0] > 3 ? err('invalid') : { value: { control: b[0] >> 1, value: b[0] & 1 }, text: pad(b[0].toString(2)), unit: '' }),
};

const B1U3 = {
  enc: (i, x) => {
    if (!isObj(x)) return err('type');
    const c = bit(x.control);
    if (![0, 1].includes(c) || !inRange(x.step, 0, 7)) return err('range');
    return ok([(c << 3) | x.step], 4, `${c}/${x.step ? 2 ** (x.step - 1) : 0}`);
  },
  dec: (i, b) => {
    const e = lenCheck(b, 1);
    if (e) return e;
    if (b[0] > 15) return err('invalid');
    const step = b[0] & 7;
    return { value: { control: b[0] >> 3, step }, text: `${b[0] >> 3}/${step ? 2 ** (step - 1) : 0}`, unit: '' };
  },
};

const A8 = {
  enc: (i, v) => {
    if (typeof v !== 'string' || [...v].length !== 1) return err('type');
    const c = v.charCodeAt(0);
    return c > (i.sub === 1 ? 127 : 255) || v.length !== 1 ? err('range') : ok([c], 8, v);
  },
  dec: (i, b) => lenCheck(b, 1) ?? (b[0] > (i.sub === 1 ? 127 : 255) ? err('invalid') : { value: String.fromCharCode(b[0]), text: String.fromCharCode(b[0]), unit: '' }),
};

const INT = {
  U8: { n: 1, lo: 0, hi: 255 }, V8: { n: 1, lo: -128, hi: 127 }, U16: { n: 2, lo: 0, hi: 65535 }, V16: { n: 2, lo: -32768, hi: 32767 },
  U32: { n: 4, lo: 0, hi: 4294967295 }, V32: { n: 4, lo: -2147483648, hi: 2147483647 },
};
const SCALE = { '5.1': 100 / 255, '5.3': 360 / 255 };
const INVALID_7FFF = new Set(['8.10']);
const intCodec = (f) => {
  const { n, lo, hi } = INT[f];
  const scale = (i) => SCALE[`${i.main}.${i.sub}`] ?? (i.resolution ?? 1);
  return {
    enc: (i, v) => {
      if (typeof v !== 'number' || !Number.isFinite(v)) return err('type');
      const r = dptRange(i.id);
      if (r && ((r.min !== null && v < r.min - 1e-9) || (r.max !== null && v > r.max + 1e-9))) return err('range');
      const raw = Math.round(v / scale(i) + 1e-9);
      if (raw < lo || raw > hi || (INVALID_7FFF.has(`${i.main}.${i.sub}`) && raw === 32767)) return err('range');
      const u = raw < 0 ? raw + 2 ** (8 * n) : raw;
      const bytes = [];
      for (let k = n - 1; k >= 0; k--) bytes.push(Math.floor(u / 2 ** (8 * k)) % 256);
      return ok(bytes, 8 * n, withUnit(num(raw * scale(i), SCALE[`${i.main}.${i.sub}`] ? 0.1 : i.resolution), i.unit));
    },
    dec: (i, b) => {
      const e = lenCheck(b, n);
      if (e) return e;
      let u = 0;
      for (const x of b) u = u * 256 + x;
      const raw = lo < 0 && u > hi ? u - 2 ** (8 * n) : u;
      if (INVALID_7FFF.has(`${i.main}.${i.sub}`) && raw === 32767) return err('invalid');
      const s = scale(i);
      const value = SCALE[`${i.main}.${i.sub}`] ? Math.round(raw * s * 10) / 10 : +(raw * s).toPrecision(12);
      return { value, text: withUnit(num(value, SCALE[`${i.main}.${i.sub}`] ? 0.1 : i.resolution), i.unit), unit: i.unit };
    },
  };
};

const F16 = {
  enc: (i, v) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return err('type');
    const r = dptRange(i.id) ?? { min: F16_MIN, max: F16_MAX };
    if (v < r.min - 1e-9 || v > r.max + 1e-9) return err('range');
    const w = encodeF16(v);
    if (w === 0x7fff) return err('range');
    const m = (w & 0x7ff) - (w & 0x8000 ? 2048 : 0);
    return ok([w >> 8, w & 255], 16, withUnit(num(0.01 * m * 2 ** ((w >> 11) & 15), 0.01), i.unit));
  },
  dec: (i, b) => {
    const x = lenCheck(b, 2);
    if (x) return x;
    const w = (b[0] << 8) | b[1];
    if (w === 0x7fff) return err('invalid');
    const m = (w & 0x7ff) - (w & 0x8000 ? 2048 : 0);
    const value = +(0.01 * m * 2 ** ((w >> 11) & 15)).toFixed(2);
    return { value, text: withUnit(num(value, 0.01), i.unit), unit: i.unit };
  },
};

const F32 = {
  enc: (i, v) => {
    if (typeof v !== 'number' || Number.isNaN(v)) return err('type');
    if (!Number.isFinite(v) || !Number.isFinite(Math.fround(v))) return err('range');
    const dv = new DataView(new ArrayBuffer(4));
    dv.setFloat32(0, v);
    return ok([...new Uint8Array(dv.buffer)], 32, withUnit(String(+Math.fround(v).toPrecision(7)), i.unit));
  },
  dec: (i, b) => {
    const x = lenCheck(b, 4);
    if (x) return x;
    const value = new DataView(Uint8Array.from(b).buffer).getFloat32(0);
    return { value, text: withUnit(Number.isFinite(value) ? String(+value.toPrecision(7)) : String(value), i.unit), unit: i.unit };
  },
};

const TIME = {
  enc: (i, x) => {
    if (!isObj(x)) return err('type');
    const { day = 0, hour, minute, second } = x;
    if (![day, hour, minute, second].every(isInt)) return err('type');
    if (!inRange(day, 0, 7) || !inRange(hour, 0, 23) || !inRange(minute, 0, 59) || !inRange(second, 0, 59)) return err('range');
    return ok([(day << 5) | hour, minute, second], 24, `${pad(hour)}:${pad(minute)}:${pad(second)}`);
  },
  dec: (i, b) => {
    const e = lenCheck(b, 3);
    if (e) return e;
    const v = { day: b[0] >> 5, hour: b[0] & 31, minute: b[1], second: b[2] };
    if (b[1] > 59 || b[2] > 59 || v.hour > 23) return err('invalid');
    return { value: v, text: `${pad(v.hour)}:${pad(v.minute)}:${pad(v.second)}`, unit: '' };
  },
};

const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const monthDays = (y, m) => [31, leap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];

const DATE = {
  enc: (i, x) => {
    if (!isObj(x)) return err('type');
    const { year, month, day } = x;
    if (![year, month, day].every(isInt)) return err('type');
    if (!inRange(year, 1990, 2089) || !inRange(month, 1, 12) || !inRange(day, 1, monthDays(year, month))) return err('range');
    return ok([day, month, year % 100], 24, `${year}-${pad(month)}-${pad(day)}`);
  },
  dec: (i, b) => {
    const e = lenCheck(b, 3);
    if (e) return e;
    if ((b[0] & 0xe0) || (b[1] & 0xf0) || (b[2] & 0x80)) return err('invalid');
    const year = b[2] >= 90 ? 1900 + b[2] : 2000 + b[2];
    const v = { year, month: b[1], day: b[0] };
    if (!inRange(v.month, 1, 12) || !inRange(v.day, 1, monthDays(year, v.month))) return err('invalid');
    return { value: v, text: `${year}-${pad(v.month)}-${pad(v.day)}`, unit: '' };
  },
};

const STR14 = {
  enc: (i, v) => {
    if (typeof v !== 'string') return err('type');
    const max = i.sub === 0 ? 127 : 255;
    if (v.length > 14 || [...v].some((c) => c.charCodeAt(0) > max || c.length !== 1)) return err('range');
    const bytes = Array.from({ length: 14 }, (_, k) => (k < v.length ? v.charCodeAt(k) : 0));
    return ok(bytes, 112, v);
  },
  dec: (i, b) => {
    if (!b || b.length < 1) return err('length');
    const head = b.slice(0, 14);
    const end = head.indexOf(0);
    const used = Array.from(end < 0 ? head : head.slice(0, end));
    const s = String.fromCharCode(...used);
    return { value: s, text: s, unit: '' };
  },
};

const SCENE = {
  enc: (i, v) => (isInt(v) ? (v >= 0 && v <= 63 ? ok([v], 8, String(v + 1)) : err('range')) : err('type')),
  dec: (i, b) => lenCheck(b, 1) ?? (b[0] > 63 ? err('invalid') : { value: b[0], text: String(b[0] + 1), unit: '' }),
};

const sceneFlag = (name, shift, other) => ({
  enc: (i, x) => {
    if (!isObj(x)) return err('type');
    const f = bit(x[name]);
    if (![0, 1].includes(f) || !inRange(x.scene, 0, 63)) return err('range');
    return ok([(f << shift) | x.scene], 8, `${f}/${x.scene + 1}`);
  },
  dec: (i, b) => {
    const e = lenCheck(b, 1);
    if (e) return e;
    if (b[0] & other) return err('invalid');
    return { value: { [name]: (b[0] >> shift) & 1, scene: b[0] & 63 }, text: `${(b[0] >> shift) & 1}/${(b[0] & 63) + 1}`, unit: '' };
  },
});

const FLAGS7 = ['fault', 'workingDay', 'noWorkingDay', 'noYear', 'noDate', 'noDayOfWeek', 'noTime', 'summerTime'];
const DATETIME = {
  enc: (i, x) => {
    if (!isObj(x)) return err('type');
    const f = isObj(x.flags) ? x.flags : {};
    const { year, month, day, hour, minute, second } = x;
    const dow = x.dayOfWeek ?? 0;
    if (![year, month, day, dow, hour, minute, second].every(isInt)) return err('type');
    if (!inRange(year, 1900, 2155) || !inRange(dow, 0, 7) || !inRange(minute, 0, 59) || !inRange(second, 0, 59) || !inRange(hour, 0, 24)) return err('range');
    if (hour === 24 && (minute || second)) return err('range');
    if (!f.noDate && (!inRange(month, 1, 12) || !inRange(day, 1, f.noYear ? monthDays(2000, month) : monthDays(year, month)))) return err('range');
    const b7 = FLAGS7.reduce((a, k, n) => a | ((f[k] ? 1 : 0) << (7 - n)), 0);
    const b8 = ((f.clockQuality ? 1 : 0) << 7) | ((f.syncSource ? 1 : 0) << 6);
    return ok([year - 1900, month & 15, day & 31, (dow << 5) | hour, minute, second, b7, b8], 64, `${year}-${pad(month)}-${pad(day)} ${pad(hour)}:${pad(minute)}:${pad(second)}`);
  },
  dec: (i, b) => {
    const e = lenCheck(b, 8);
    if (e) return e;
    if ((b[1] & 0xf0) || (b[2] & 0xe0) || (b[4] & 0xc0) || (b[5] & 0xc0) || (b[7] & 0x3f)) return err('invalid');
    const flags = Object.fromEntries(FLAGS7.map((k, n) => [k, !!((b[6] >> (7 - n)) & 1)]));
    flags.clockQuality = !!(b[7] & 0x80);
    flags.syncSource = !!(b[7] & 0x40);
    const v = { year: 1900 + b[0], month: b[1], day: b[2], dayOfWeek: b[3] >> 5, hour: b[3] & 31, minute: b[4], second: b[5], flags };
    if (v.hour > 24 || (v.hour === 24 && (v.minute || v.second))) return err('invalid');
    return { value: v, text: `${v.year}-${pad(v.month)}-${pad(v.day)} ${pad(v.hour)}:${pad(v.minute)}:${pad(v.second)}`, unit: '' };
  },
};

const ENUM = (n, bits) => ({
  enc: (i, v) => {
    if (!isInt(v)) return err('type');
    if (v < 0 || v > n || (i.min !== null && i.max !== null && (v < i.min || v > i.max))) return err('range');
    return ok([v], bits, String(v));
  },
  dec: (i, b) => lenCheck(b, 1) ?? (b[0] > n ? err('invalid') : { value: b[0], text: String(b[0]), unit: '' }),
});

const bitset = (bits) => ({
  enc: (i, v) => {
    if (!isInt(v)) return err('type');
    if (v < 0 || v > 2 ** bits - 1) return err('range');
    const bytes = [];
    for (let k = bits / 8 - 1; k >= 0; k--) bytes.push(Math.floor(v / 2 ** (8 * k)) % 256);
    return ok(bytes, bits, v.toString(2).padStart(bits, '0'));
  },
  dec: (i, b) => {
    const e = lenCheck(b, bits / 8);
    if (e) return e;
    const v = b.reduce((a, x) => a * 256 + x, 0);
    return { value: v, text: v.toString(2).padStart(bits, '0'), unit: '' };
  },
});

const VARSTR = {
  enc: (i, v) => {
    if (typeof v !== 'string') return err('type');
    if (v.includes('\0')) return err('range');
    let bytes;
    if (i.main === 24) {
      if ([...v].some((c) => c.codePointAt(0) > 255)) return err('range');
      bytes = Array.from(v, (c) => c.charCodeAt(0));
    } else bytes = [...new TextEncoder().encode(v)];
    return ok([...bytes, 0], null, v);
  },
  dec: (i, b) => {
    if (!b || !b.length) return err('length');
    const end = b.indexOf(0);
    const used = Uint8Array.from(end < 0 ? b : b.slice(0, end));
    const s = i.main === 24 ? String.fromCharCode(...used) : new TextDecoder('utf-8', { fatal: false }).decode(used);
    return { value: s, text: s, unit: '' };
  },
};

const V64 = {
  enc: (i, v) => {
    if (typeof v === 'number' && Number.isInteger(v)) v = BigInt(v);
    if (typeof v !== 'bigint') return err('type');
    if (v < -(2n ** 63n) || v > 2n ** 63n - 1n) return err('range');
    let u = v < 0n ? v + 2n ** 64n : v;
    const bytes = Array.from({ length: 8 }, () => { const x = Number(u & 255n); u >>= 8n; return x; }).reverse();
    return ok(bytes, 64, withUnit(String(v), i.unit));
  },
  dec: (i, b) => {
    const e = lenCheck(b, 8);
    if (e) return e;
    let u = 0n;
    for (const x of b) u = (u << 8n) | BigInt(x);
    const v = u >= 2n ** 63n ? u - 2n ** 64n : u;
    return { value: v, text: withUnit(String(v), i.unit), unit: i.unit };
  },
};

const VERSION = {
  enc: (i, x) => {
    if (!isObj(x)) return err('type');
    if (!inRange(x.magic, 0, 31) || !inRange(x.version, 0, 31) || !inRange(x.revision, 0, 63)) return err('range');
    const w = (x.magic << 11) | (x.version << 6) | x.revision;
    return ok([w >> 8, w & 255], 16, `${x.magic}.${x.version}.${x.revision}`);
  },
  dec: (i, b) => {
    const e = lenCheck(b, 2);
    if (e) return e;
    const w = (b[0] << 8) | b[1];
    const v = { magic: w >> 11, version: (w >> 6) & 31, revision: w & 63 };
    return { value: v, text: `${v.magic}.${v.version}.${v.revision}`, unit: '' };
  },
};

const RGB = {
  enc: (i, x) => {
    if (!isObj(x)) return err('type');
    if (![x.r, x.g, x.b].every(isInt)) return err('type');
    if (![x.r, x.g, x.b].every((c) => c >= 0 && c <= 255)) return err('range');
    return ok([x.r, x.g, x.b], 24, `${x.r},${x.g},${x.b}`);
  },
  dec: (i, b) => lenCheck(b, 3) ?? { value: { r: b[0], g: b[1], b: b[2] }, text: `${b[0]},${b[1]},${b[2]}`, unit: '' },
};

const GEO = {
  enc: (i, x) => {
    if (!isObj(x)) return err('type');
    const a = F32.enc(i, x.longitude), b = F32.enc(i, x.latitude);
    if (a.error || b.error) return err((a.error ?? b.error));
    return ok([...a.bytes, ...b.bytes], 64, `${a.text}, ${b.text}`);
  },
  dec: (i, b) => {
    const e = lenCheck(b, 8);
    if (e) return e;
    const lon = F32.dec(i, b.slice(0, 4)), lat = F32.dec(i, b.slice(4));
    return { value: { longitude: lon.value, latitude: lat.value }, text: `${lon.text}, ${lat.text}`, unit: i.unit };
  },
};

const flagOf = (x, k) => { const v = x[k] === undefined ? 1 : bit(x[k]); return v === 0 || v === 1 ? v : null; };
const flagsOf = (x, keys) => { const f = keys.map((k) => flagOf(x, k)); return f.includes(null) ? err('type') : { f }; };
const intRaw = (v, max) => (typeof v !== 'number' || !Number.isFinite(v) ? err('type') : !Number.isInteger(v) || v < 0 || v > max ? err('range') : { raw: v });
const msRaw = (v) => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return err('type');
  return v < 0 || v > 6553500 || v % 100 !== 0 ? err('range') : { raw: v / 100 };
};
const pctRaw = (v) => (typeof v !== 'number' || !Number.isFinite(v) ? err('type') : v < 0 || v > 100 ? err('range') : { raw: Math.round((v * 255) / 100 + 1e-9) });
const pctVal = (raw) => Math.round((raw * 1000) / 255) / 10;
const fracRaw = (v) => (typeof v !== 'number' || !Number.isFinite(v) ? err('type') : v < 0 || v > 1 ? err('range') : { raw: Math.round(v * 65535) });
const fracVal = (raw) => +(raw / 65535).toFixed(5);
const stepRaw = (x) => {
  if (!isObj(x)) return err('type');
  const c = bit(x.control);
  return ![0, 1].includes(c) || !inRange(x.step, 0, 7) ? err('range') : { raw: (c << 3) | x.step };
};
const stepVal = (n) => ({ control: n >> 3, step: n & 7 });
const stepText = (s) => `${s.control}/${s.step ? 2 ** (s.step - 1) : 0}`;
const u16 = (n) => [n >> 8, n & 255];
const firstError = (list) => list.find((p) => p.error);
const shown = (valid, text) => (valid ? text : '–');

const XYY = {
  enc: (i, v) => {
    if (!isObj(v)) return err('type');
    const p = [fracRaw(v.x), fracRaw(v.y), pctRaw(v.brightness), flagsOf(v, ['validXy', 'validBrightness'])];
    const bad = firstError(p);
    if (bad) return bad;
    const [x, y, br, { f }] = p;
    return ok([...u16(x.raw), ...u16(y.raw), br.raw, (f[0] << 1) | f[1]], 48,
      `${shown(f[0], `${fracVal(x.raw)}, ${fracVal(y.raw)}`)}, ${shown(f[1], withUnit(String(pctVal(br.raw)), '%'))}`);
  },
  dec: (i, b) => {
    const e = lenCheck(b, 6);
    if (e) return e;
    if (b[5] & 0xfc) return err('invalid');
    const value = { x: fracVal((b[0] << 8) | b[1]), y: fracVal((b[2] << 8) | b[3]), brightness: pctVal(b[4]), validXy: !!(b[5] & 2), validBrightness: !!(b[5] & 1) };
    return { value, text: `${shown(value.validXy, `${value.x}, ${value.y}`)}, ${shown(value.validBrightness, withUnit(String(value.brightness), '%'))}`, unit: '' };
  },
};

const XYY_TRANS = {
  enc: (i, v) => {
    if (!isObj(v)) return err('type');
    const p = [msRaw(v.time), fracRaw(v.y), fracRaw(v.x), pctRaw(v.brightness), flagsOf(v, ['validXy', 'validBrightness'])];
    const bad = firstError(p);
    if (bad) return bad;
    const [t, y, x, br, { f }] = p;
    return ok([...u16(t.raw), ...u16(y.raw), ...u16(x.raw), br.raw, (f[0] << 1) | f[1]], 64,
      `${t.raw * 100} ms, ${shown(f[0], `${fracVal(x.raw)}, ${fracVal(y.raw)}`)}, ${shown(f[1], withUnit(String(pctVal(br.raw)), '%'))}`);
  },
  dec: (i, b) => {
    const e = lenCheck(b, 8);
    if (e) return e;
    if (b[7] & 0xfc) return err('invalid');
    const value = { time: ((b[0] << 8) | b[1]) * 100, x: fracVal((b[4] << 8) | b[5]), y: fracVal((b[2] << 8) | b[3]), brightness: pctVal(b[6]),
      validXy: !!(b[7] & 2), validBrightness: !!(b[7] & 1) };
    return { value, text: `${value.time} ms, ${shown(value.validXy, `${value.x}, ${value.y}`)}, ${shown(value.validBrightness, withUnit(String(value.brightness), '%'))}`, unit: '' };
  },
};

const CT_TRANS = {
  enc: (i, v) => {
    if (!isObj(v)) return err('type');
    const p = [msRaw(v.time), intRaw(v.colourTemperature, 65535), pctRaw(v.brightness), flagsOf(v, ['validTime', 'validColourTemperature', 'validBrightness'])];
    const bad = firstError(p);
    if (bad) return bad;
    const [t, ct, br, { f }] = p;
    return ok([...u16(t.raw), ...u16(ct.raw), br.raw, (f[0] << 2) | (f[1] << 1) | f[2]], 48,
      [shown(f[0], `${t.raw * 100} ms`), shown(f[1], `${ct.raw} K`), shown(f[2], withUnit(String(pctVal(br.raw)), '%'))].join(', '));
  },
  dec: (i, b) => {
    const e = lenCheck(b, 6);
    if (e) return e;
    if (b[5] & 0xf8) return err('invalid');
    const value = { time: ((b[0] << 8) | b[1]) * 100, colourTemperature: (b[2] << 8) | b[3], brightness: pctVal(b[4]),
      validTime: !!(b[5] & 4), validColourTemperature: !!(b[5] & 2), validBrightness: !!(b[5] & 1) };
    return { value, text: [shown(value.validTime, `${value.time} ms`), shown(value.validColourTemperature, `${value.colourTemperature} K`),
      shown(value.validBrightness, withUnit(String(value.brightness), '%'))].join(', '), unit: '' };
  },
};

const CT_CONTROL = {
  enc: (i, v) => {
    if (!isObj(v)) return err('type');
    const p = [stepRaw(v.ct), stepRaw(v.brightness), flagsOf(v, ['validCt', 'validBrightness'])];
    const bad = firstError(p);
    if (bad) return bad;
    const [ct, br, { f }] = p;
    return ok([ct.raw, br.raw, (f[0] << 1) | f[1]], 24, `${shown(f[0], stepText(stepVal(ct.raw)))} ${shown(f[1], stepText(stepVal(br.raw)))}`);
  },
  dec: (i, b) => {
    const e = lenCheck(b, 3);
    if (e) return e;
    if ((b[0] & 0xf0) || (b[1] & 0xf0) || (b[2] & 0xfc)) return err('invalid');
    const value = { ct: stepVal(b[0]), brightness: stepVal(b[1]), validCt: !!(b[2] & 2), validBrightness: !!(b[2] & 1) };
    return { value, text: `${shown(value.validCt, stepText(value.ct))} ${shown(value.validBrightness, stepText(value.brightness))}`, unit: '' };
  },
};

const RGBW = {
  enc: (i, v) => {
    if (!isObj(v)) return err('type');
    const p = ['r', 'g', 'b', 'w'].map((k) => pctRaw(v[k]));
    p.push(flagsOf(v, ['validR', 'validG', 'validB', 'validW']));
    const bad = firstError(p);
    if (bad) return bad;
    const { f } = p[4];
    return ok([p[0].raw, p[1].raw, p[2].raw, p[3].raw, 0, (f[0] << 3) | (f[1] << 2) | (f[2] << 1) | f[3]], 48,
      p.slice(0, 4).map((c, n) => shown(f[n], pctVal(c.raw))).join(', ') + ' %');
  },
  dec: (i, b) => {
    const e = lenCheck(b, 6);
    if (e) return e;
    if (b[4] || (b[5] & 0xf0)) return err('invalid');
    const value = { r: pctVal(b[0]), g: pctVal(b[1]), b: pctVal(b[2]), w: pctVal(b[3]), validR: !!(b[5] & 8), validG: !!(b[5] & 4), validB: !!(b[5] & 2), validW: !!(b[5] & 1) };
    const valid = [value.validR, value.validG, value.validB, value.validW];
    return { value, text: [value.r, value.g, value.b, value.w].map((c, n) => shown(valid[n], c)).join(', ') + ' %', unit: '' };
  },
};

const relative = (channels, masked) => ({
  enc: (i, v) => {
    if (!isObj(v)) return err('type');
    const p = channels.map(([k]) => stepRaw(v[k]));
    const m = flagsOf(v, channels.map(([, f]) => f).filter(Boolean));
    const bad = firstError([...p, ...(masked ? [m] : [])]);
    if (bad) return bad;
    const f = masked ? m.f : [];
    const bytes = p.map((c) => c.raw);
    if (masked) bytes.push(f.reduce((a, x) => (a << 1) | x, 0));
    const text = p.map((c, n) => shown(!masked || f[n], stepText(stepVal(c.raw)))).join(' ');
    return ok(bytes, 8 * bytes.length, text);
  },
  dec: (i, b) => {
    const n = channels.length;
    const e = lenCheck(b, n + (masked ? 1 : 0));
    if (e) return e;
    if (b.slice(0, n).some((x) => x & 0xf0) || (masked && b[n] >> n)) return err('invalid');
    const value = {};
    channels.forEach(([k, flag], c) => { value[k] = stepVal(b[c]); if (masked) value[flag] = !!((b[n] >> (n - 1 - c)) & 1); });
    return { value, text: channels.map(([k, flag]) => shown(!masked || value[flag], stepText(value[k]))).join(' '), unit: '' };
  },
});

const BY_FORMAT = new Map([
  ['B1', B1], ['B2', B2], ['B1U3', B1U3], ['A8', A8], ['U8', intCodec('U8')], ['V8', intCodec('V8')], ['U16', intCodec('U16')],
  ['V16', intCodec('V16')], ['F16', F16], ['N3U5r2U6r2U6', TIME], ['r3U5r4U4r1U7', DATE], ['U32', intCodec('U32')], ['V32', intCodec('V32')],
  ['F32', F32], ['A112', STR14], ['r2U6', SCENE], ['B1r1U6', sceneFlag('learn', 7, 0x40)], ['U8[r4U4][r3U5][U3U5][r2U6][r2U6]B16', DATETIME],
  ['N8', ENUM(255, 8)], ['B8', bitset(8)], ['B16', bitset(16)], ['N2', ENUM(3, 2)], ['A[n]', VARSTR], ['r1B1U6', sceneFlag('inactive', 6, 0x80)],
  ['B32', bitset(32)], ['V64', V64], ['B24', bitset(24)], ['U5U5U6', VERSION], ['U8U8U8', RGB], ['F32F32', GEO],
  ['U16U16U8r6B2', XYY], ['U16U16U16U8r6B2', XYY_TRANS], ['r4B1U3r4B1U3B8', CT_CONTROL], ['U8U8U8U8r8r4B4', RGBW],
  ['5octets:(r4B1U3)x4B8', relative([['r', 'validR'], ['g', 'validG'], ['b', 'validB'], ['w', 'validW']], true)],
  ['4octets:(r4B1U3)x3B8', relative([['saturation', 'validSaturation'], ['colour', 'validColour'], ['brightness', 'validBrightness']], true)],
  ['3octets:(r4B1U3)x3', relative([['r'], ['g'], ['b']], false)],
]);
const BY_NUMBER = new Map([['249.600', CT_TRANS]]);

const codecOf = (id) => {
  const i = dptInfo(id);
  return i ? { i, c: BY_NUMBER.get(i.number) ?? BY_FORMAT.get(i.format) ?? null } : { i: null, c: null };
};

export function encodeDpt(id, value) {
  const { i, c } = codecOf(id);
  return c ? c.enc(i, value) : null;
}

export function decodeDpt(id, bytes) {
  const { i, c } = codecOf(id);
  if (!c) return null;
  if (!bytes || typeof bytes.length !== 'number') return err('type');
  return c.dec(i, Array.from(bytes));
}

export const dptCodable = (id) => codecOf(id).c !== null;
