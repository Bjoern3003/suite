
import { JSCRIPT_RELAX_SOURCE } from './jscript.js';
import { N_ } from '../i18n.js';
import { colorParts, colorToArgb, colorHexText, argbToHex } from '../format.js';

export const calcLanguage = (attr) => (/vb/i.test(attr ?? '') ? 'vbs' : 'js');

export function commentOnly(code, lang) {
  const s = String(code ?? '');
  const rest = lang === 'vbs'
    ? s.replace(/^[ \t]*(?:'|rem(?:[ \t]|$)).*$/gim, '')
    : s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  return !rest.trim();
}

export function scriptValue(model, ref, values) {
  const p = model.params[ref];
  const v = values[ref] ?? p?.value ?? '';
  const t = model.types[p?.type];
  const k = t?.kind;
  if (k === 'color') { const a = colorToArgb(v); if (a !== null) return a; }
  if (['enum', 'number', 'checkbox', 'float', 'time'].includes(k)) { const n = Number(v); return Number.isFinite(n) ? n : v; }
  return String(v);
}

export const MAX_TEXT_LENGTH = 131072;

export function acceptValue(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : null;
  if (typeof v === 'string') return v.length <= MAX_TEXT_LENGTH ? v : null;
  return null;
}

export function acceptParamValue(model, ref, v) {
  if (model?.types?.[model?.params?.[ref]?.type]?.kind !== 'color' || v === null || v === undefined) return acceptValue(v);
  if (typeof v === 'number') return argbToHex(v);
  return typeof v === 'string' ? colorHexText(v) : null;
}

const OUT_OF_RANGE = N_('Der Wert {value} liegt außerhalb des Bereichs {min}…{max}.');
export function outputRangeProblem(model, ref, nv) {
  const t = model.types?.[model.params?.[ref]?.type];
  if (t?.kind !== 'number' || nv === '') return null;
  const n = Number(nv);
  if (!Number.isFinite(n)) return null;
  if ((Number.isFinite(t.min) && n < t.min) || (Number.isFinite(t.max) && n > t.max)) return { key: OUT_OF_RANGE, params: { value: String(nv).slice(0, 40), min: t.min ?? '', max: t.max ?? '' } };
  return null;
}

export const calcName = (model, r) => r.alias || model.params[r.ref]?.name || r.ref;

export function inlineJob(model, calc, dir, values) {
  const t = calc[dir];
  if (!t || typeof t.code !== 'string') return null;
  const to = (dir === 'lr' ? calc.R : calc.L) ?? [];
  const all = [...(calc.L ?? []), ...(calc.R ?? [])].filter((r) => model.params[r.ref]);
  const outRefs = to.filter((r) => model.params[r.ref]);
  return {
    id: calc.id, dir, code: t.code, lang: t.lang ?? 'js',
    names: all.map((r) => calcName(model, r)), vals: all.map((r) => scriptValue(model, r.ref, values)),
    outs: outRefs.map((r) => calcName(model, r)), outRefs: outRefs.map((r) => r.ref),
  };
}

export function funcJob(model, calc, dir, values) {
  const t = calc[dir];
  if (typeof t?.fn !== 'string' || !/^[A-Za-z_$][\w$]*$/.test(t.fn) || typeof model.script !== 'string' || !model.script) return null;
  const known = (r) => model.params[r.ref];
  const from = ((dir === 'lr' ? calc.L : calc.R) ?? []).filter(known);
  const to = ((dir === 'lr' ? calc.R : calc.L) ?? []).filter(known);
  const alias = (r) => r.alias || calcName(model, r);
  const input = {}, output = {};
  for (const r of from) Object.defineProperty(input, alias(r), { value: scriptValue(model, r.ref, values), enumerable: true, writable: true, configurable: true });
  for (const r of to) Object.defineProperty(output, alias(r), { value: scriptValue(model, r.ref, values), enumerable: true, writable: true, configurable: true });
  const ctx = JSON.stringify(t.params && typeof t.params === 'object' ? t.params : {});
  const code = `var $okxR = ${t.fn}($okxIn, $okxOut, ${ctx});\n${to.map((r, i) => `$okxO${i} = $okxOut[${JSON.stringify(alias(r))}];`).join('\n')}`;
  return {
    id: calc.id, dir, code, lang: 'js', func: true,
    names: ['$okxIn', '$okxOut'], vals: [input, output],
    outs: to.map((_, i) => `$okxO${i}`), outRefs: to.map((r) => r.ref),
  };
}

export const calcJob = (model, calc, dir, values) => inlineJob(model, calc, dir, values) ?? funcJob(model, calc, dir, values);

export function compileInline(job, vbs, options = {}) {
  if (job.lang !== 'vbs') return { code: job.code, names: job.names, outs: job.outs };
  if (typeof vbs?.vbsToJs !== 'function') return { error: 'VBScript-Übersetzer fehlt' };
  try {
    const r = vbs.vbsToJs(job.code, { names: job.names, lang: options.lang });
    if (!r?.ok || typeof r.js !== 'string') return { error: `${String(r?.error ?? 'VBScript nicht übersetzbar').slice(0, 500)}${r?.line ? ` (Zeile ${r.line})` : ''}` };
    const jsName = (n) => (typeof r.vars?.[n] === 'string' ? r.vars[n] : `${typeof vbs.VBS_VAR_PREFIX === 'string' ? vbs.VBS_VAR_PREFIX : 'v_'}${n}`);
    return { code: `${typeof vbs.VBS_RUNTIME === 'string' ? vbs.VBS_RUNTIME : ''}\n${r.js}`, names: job.names.map(jsName), outs: (job.outs ?? []).map(jsName) };
  } catch (e) { return { error: String(e?.message ?? e).slice(0, 500) }; }
}

export const jobKey = (job) => `${job.id}|${job.dir}|${job.lang}|${JSON.stringify(job.vals)}|${job.code}`;

export function parseOutputs(text, n) {
  if (typeof text !== 'string' || text.length > MAX_OUTPUT_LENGTH) return null;
  let a;
  try { a = JSON.parse(text); } catch { return null; }
  return Array.isArray(a) && a.length === n ? a : null;
}

export function sameOutput(model, ref, cur, nv) {
  if (String(cur ?? '') === nv) return true;
  const k = model.types[model.params[ref]?.type]?.kind;
  if (k === 'color') { const a = colorParts(cur), b = colorParts(nv); return a.length > 0 && a.length === b.length && a.every((x, i) => x === b[i]); }
  if (!['enum', 'number', 'checkbox', 'float', 'time'].includes(k) || cur === '' || nv === '') return false;
  return Number(cur) === Number(nv) && Number.isFinite(Number(nv));
}

export function outputError(text) {
  if (typeof text !== 'string' || text[0] !== '!') return null;
  return text[1] === '!' ? { text: text.slice(2, 302), poisoned: true } : { text: text.slice(1, 301), poisoned: false };
}

export const INLINE_GLOBALS = [
  'Object', 'Function', 'Array', 'Number', 'Boolean', 'String', 'Math', 'JSON', 'Date', 'RegExp',
  'Error', 'EvalError', 'RangeError', 'ReferenceError', 'SyntaxError', 'TypeError', 'URIError',
  'isFinite', 'isNaN', 'parseFloat', 'parseInt', 'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'escape', 'unescape', 'Infinity', 'NaN', 'undefined',
];

export const INLINE_LOG_NAMES = ['info', 'warn', 'warning', 'error', 'debug', 'trace', 'log', 'print'];

export const MAX_OUTPUT_LENGTH = 1048576;

export const INLINE_RUNNER_SOURCE = `(function (G) {
  'use strict';
  var F = G.Function, P = G.Proxy, O = G.Object, R = G.Reflect, Str = G.String, quote = G.JSON.stringify, uns = G.Symbol.unscopables, iter = G.Symbol.iterator;
  var create = O.create, freeze = O.freeze, getProto = O.getPrototypeOf, setProto = O.setPrototypeOf, gopd = O.getOwnPropertyDescriptor, defProp = O.defineProperty, apply = R.apply, ownKeys = R.ownKeys,
      del = R.deleteProperty, hasOwn = O.prototype.hasOwnProperty, sSlice = G.String.prototype.slice, SetC = G.Set, setHas = G.Set.prototype.has, setAdd = G.Set.prototype.add;
  var NAMES = ${JSON.stringify(INLINE_GLOBALS)};
  var LOGS = ${JSON.stringify(INLINE_LOG_NAMES)};
  var relax = ${JSCRIPT_RELAX_SOURCE};
  var SNAP = create(null);
  for (var n = 0; n < NAMES.length; n++) if (apply(hasOwn, G, [NAMES[n]])) SNAP[NAMES[n]] = G[NAMES[n]];
  var KEEP = create(null);
  for (var q = 0; q < NAMES.length; q++) KEEP[NAMES[q]] = 1;
  var PRE = [], PRE_NAMES = ['Iterator', 'Symbol', 'BigInt', 'AggregateError', 'SuppressedError', 'Promise', 'Map', 'Set', 'WeakMap', 'WeakSet', 'WeakRef', 'FinalizationRegistry', 'Proxy', 'Reflect',
    'ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'Atomics', 'Intl', 'WebAssembly', 'DisposableStack', 'AsyncDisposableStack', 'Temporal', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array',
    'Uint16Array', 'Int32Array', 'Uint32Array', 'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'Error'];
  for (var pn = 0; pn < PRE_NAMES.length; pn++) { try { if (apply(hasOwn, G, [PRE_NAMES[pn]])) PRE[PRE.length] = G[PRE_NAMES[pn]]; } catch (e) { } }
  var GKEYS = null, GDESC = create(null), GPROTO = null, ready = false;
  function harden() {
    var seen = new SetC(), stack = [];
    var hidden = [function* () {}, async function () {}, async function* () {}];
    for (var h = 0; h < hidden.length; h++) { stack[stack.length] = hidden[h]; stack[stack.length] = hidden[h](); }
    for (var pi = 0; pi < PRE.length; pi++) stack[stack.length] = PRE[pi];
    var ai = [][iter](), ip = getProto(getProto(ai));
    stack[stack.length] = ai; stack[stack.length] = ''[iter](); stack[stack.length] = /x/[G.Symbol.matchAll]('x');
    var more = [function () { return ip.constructor; }, function () { return ai.map(function () {}); }, function () { return ai.flatMap(function () {}); }, function () { return ip.constructor.from({ next: function () {} }); },
      function () { return F('return Object(1n)')(); }, function () { return F('return Object(Symbol())')(); }, function () { return (async function () {})(); }, function () { return new G.Map()[iter](); },
      function () { return new G.Set()[iter](); }, function () { return F('return Promise.resolve()')(); }, function () { return F('return new WeakRef({})')(); }, function () { return F('return new Intl.Segmenter().segment("a")')(); }];
    for (var mi = 0; mi < more.length; mi++) { try { var mv = more[mi](); stack[stack.length] = mv; stack[stack.length] = getProto(mv); } catch (e) { } }
    if (G.Int8Array) stack[stack.length] = getProto(G.Int8Array);
    var gk = ownKeys(G);
    for (var d0 = 0; d0 < gk.length; d0++) if (typeof gk[d0] !== 'string' || !KEEP[gk[d0]]) { try { del(G, gk[d0]); } catch (e) { } }
    gk = ownKeys(G);
    for (var g = 0; g < gk.length; g++) { var gd = gopd(G, gk[g]); if (gd) { if ('value' in gd) stack[stack.length] = gd.value; else { stack[stack.length] = gd.get; stack[stack.length] = gd.set; } } }
    for (var pp = getProto(G); pp; pp = getProto(pp)) stack[stack.length] = pp;
    while (stack.length) {
      var o = stack.pop();
      if ((typeof o !== 'object' && typeof o !== 'function') || o === null || o === G || apply(setHas, seen, [o])) continue;
      apply(setAdd, seen, [o]);
      var keys = ownKeys(o);
      for (var i = 0; i < keys.length; i++) {
        var d = gopd(o, keys[i]);
        if (!d) continue;
        if ('value' in d) stack[stack.length] = d.value; else { stack[stack.length] = d.get; stack[stack.length] = d.set; }
      }
      stack[stack.length] = getProto(o);
      try { freeze(o); } catch (e) { }
    }
    GKEYS = new SetC();
    gk = ownKeys(G);
    for (var j = 0; j < gk.length; j++) { apply(setAdd, GKEYS, [gk[j]]); if (typeof gk[j] === 'string') GDESC['s' + gk[j]] = gopd(G, gk[j]); }
    GPROTO = getProto(G);
    ready = true;
  }
  function restore() {
    var ok = true, cur = ownKeys(G);
    if (getProto(G) !== GPROTO) { try { setProto(G, GPROTO); } catch (e) { } ok = false; }
    for (var i = 0; i < cur.length; i++) {
      var k = cur[i];
      if (!apply(setHas, GKEYS, [k])) { if (!del(G, k)) ok = false; continue; }
      if (typeof k !== 'string') continue;
      var was = GDESC['s' + k], now = gopd(G, k);
      if (!now || now.value !== was.value || now.get !== was.get || now.set !== was.set || now.writable !== was.writable) {
        try { defProp(G, k, was); } catch (e) { ok = false; }
      }
    }
    return ok;
  }
  function text(e) {
    var m;
    try { m = Str(e !== null && typeof e === 'object' && 'message' in e ? e.message : e); } catch (x) { m = '?'; }
    return typeof m === 'string' ? apply(sSlice, m, [0, 300]) : '?';
  }
  return function run(code, names, vals, outs) {
    'use strict';
    if (code === null) return restore() ? '' : '!!globaler Bereich verändert';
    if (!ready) harden();
    var clean0;
    try { clean0 = restore(); } catch (e) { clean0 = false; }
    if (!clean0) return '!!~globaler Bereich verändert';
    var out;
    try {
      var src = code;
      try { F(src); } catch (e0) { var rx = relax(code); if (rx === code) throw e0; F(rx); src = rx; }
      var fn = F('$okxScope', 'with ($okxScope) {\\n' + src + '\\n}');
      var t = create(null);
      var noop = function () {}, lg = create(null);
      for (var li = 0; li < LOGS.length; li++) { lg[LOGS[li]] = noop; t[LOGS[li]] = noop; }
      t.Log = lg;
      for (var i = 0; i < names.length; i++) t[names[i]] = vals[i];
      var hd = create(null);
      hd.has = function (o, k) { return typeof k === 'string'; };
      hd.get = function (o, k) { return k === uns ? undefined : k in o ? o[k] : SNAP[k]; };
      hd.set = function (o, k, v) { o[k] = v; return true; };
      var s = new P(t, hd);
      apply(fn, s, [s]);
      out = '[';
      for (var j = 0; j < outs.length; j++) {
        var v = t[outs[j]], ty = typeof v;
        if (ty === 'string' && v.length > ${MAX_OUTPUT_LENGTH}) { out = '!Ausgabe zu groß'; break; }
        out += (j ? ',' : '') + (ty === 'number' ? (v === v && v !== Infinity && v !== -Infinity ? quote(v) : '{}') : ty === 'string' ? quote(v) : ty === 'boolean' ? (v ? 'true' : 'false') : v === null ? 'null' : '{}');
      }
      if (out[0] !== '!') { out += ']'; if (out.length > ${MAX_OUTPUT_LENGTH}) out = '!Ausgabe zu groß'; }
    } catch (e) { out = '!' + text(e); }
    var clean;
    try { clean = restore(); } catch (e) { clean = false; }
    return clean ? out : '!!' + (out[0] === '!' ? apply(sSlice, out, [1]) : 'globaler Bereich verändert');
  };
})`;
