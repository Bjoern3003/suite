import { foldText, foldKeep, foldQuery, hasUmlaut, expandText, expandMap, isAscii } from './fold.js';
import { GA_STYLES } from './group-addresses.js';

export { foldText, expandText, queryTerms, matchesQuery, matchRanges } from './fold.js';

const isSpace = (c) => c === ' ' || /\s/.test(c);
const collapse = (s) => s.replace(/\s+/g, ' ');
const isAnd = (s, i) => s[i] === '&' && s[i + 1] === '&';
const isOr = (s, i) => s[i] === '|' && s[i + 1] === '|';
const isOp = (s, i) => isAnd(s, i) || isOr(s, i);

function isRegexToken(tok) {
  if (tok.length < 2 || !tok.endsWith('/')) return false;
  let k = tok.length - 2;
  let back = 0;
  while (k >= 0 && tok[k] === '\\') { back++; k--; }
  return back % 2 === 0;
}

export function parseQuery(text, fields = []) {
  const names = new Map();
  for (const f of fields) {
    names.set(String(f.key).toLowerCase(), f.key);
    for (const a of f.aliases ?? []) names.set(String(a).toLowerCase(), f.key);
  }
  const s = String(text ?? '');
  const n = s.length;
  const terms = [];
  const errors = [];
  const unknown = [];
  const clauses = [];
  let joinOr = false;
  const add = (term) => {
    terms.push(term);
    if (joinOr && clauses.length) clauses[clauses.length - 1].push(term); else clauses.push([term]);
    joinOr = false;
  };
  let i = 0;
  while (i < n) {
    if (isSpace(s[i])) { i++; continue; }
    if (isAnd(s, i)) { i += 2; continue; }
    if (isOr(s, i)) { i += 2; if (clauses.length) joinOr = true; continue; }
    const start = i;
    let neg = false;
    if (s[i] === '-') { neg = true; i++; }
    if (i >= n || isSpace(s[i]) || isOp(s, i)) continue;
    let field = null;
    const m = /^([^\s:"/&|]+):/.exec(s.slice(i, i + 64));
    if (m && names.has(m[1].toLowerCase())) { field = names.get(m[1].toLowerCase()); i += m[0].length; }
    else if (m && /^\p{L}/u.test(m[1])) unknown.push(m[1].toLowerCase());
    if (i >= n || isSpace(s[i]) || isOp(s, i)) continue;
    let value;
    let regex = false;
    if (s[i] === '"') {
      const end = s.indexOf('"', i + 1);
      value = s.slice(i + 1, end < 0 ? n : end);
      i = end < 0 ? n : end + 1;
    } else {
      const from = i;
      while (i < n && !isSpace(s[i]) && !isOp(s, i)) i++;
      value = s.slice(from, i);
      if (value[0] === '/' && isRegexToken(value)) { regex = true; value = value.slice(1, -1); }
    }
    const raw = s.slice(start, i);
    if (regex) {
      if (!value) continue;
      let re = null;
      try { re = new RegExp(value, 'i'); } catch (e) { errors.push({ term: raw, code: 'regex', message: String(e?.message ?? e) }); }
      const term = { field, neg, kind: 'regex', value, re, raw };
      add(term);
      continue;
    }
    value = collapse(value).trim();
    if (!value) continue;
    const term = { field, neg, kind: /[/.]/.test(value) ? 'addr' : 'text', value, re: null, raw };
    add(term);
  }
  return { terms, clauses, errors, unknown };
}

const isDigit = (code) => code >= 48 && code <= 57;

export function compileAddress(kind, value, style = 'ThreeLevel', levelsOpt = 0) {
  if (kind === 'mem') {
    const v = foldText(value);
    if (!v.startsWith('0x')) return contains(v);
    return (text) => {
      const off = text.length - text.trimStart().length;
      return foldText(text.slice(off)).startsWith(v) ? [off, off + v.length] : null;
    };
  }
  const sep = kind === 'pa' ? '.' : '/';
  const sepCode = sep.charCodeAt(0);
  const levels = kind === 'pa' ? (levelsOpt || 3) : (style === 'TwoLevel' ? 2 : 3);
  const lenient = kind === 'pa' && levelsOpt > 0;
  if (!value.includes(sep) || (kind === 'ga' && style === 'Free')) return contains(foldText(value));
  const parts = value.split(sep);
  const last = parts[parts.length - 1];
  const head = parts.slice(0, -1);
  const closed = lenient && parts.length === levels + 1 && last === '';
  if ((parts.length > levels && !closed) || !head.every((x) => /^\d+$/.test(x)) || !/^\d*$/.test(last)) return contains(foldText(value));
  const nums = head.map(Number);
  const exact = closed || (parts.length === levels && last !== '');
  if (exact && !closed) nums.push(Number(last));
  let num = 0;
  let at = 0;
  const readNum = (text, pos) => {
    num = 0;
    at = pos;
    while (at < text.length && isDigit(text.charCodeAt(at))) { num = num * 10 + (text.charCodeAt(at) - 48); at++; }
  };
  return (text) => {
    const off = text.length - text.trimStart().length;
    let pos = off;
    const n = nums.length;
    for (let k = 0; k < n; k++) {
      readNum(text, pos);
      if (at === pos || num !== nums[k]) return null;
      pos = at;
      if (k < n - 1 || !exact) {
        if (text.charCodeAt(pos) !== sepCode) return lenient && !exact && text.slice(pos).trim() === '' ? [off, pos] : null;
        pos++;
      }
    }
    if (exact) return text.slice(pos).trim() === '' ? [off, pos] : null;
    if (last !== '') {
      if (!text.startsWith(last, pos)) return null;
      pos += last.length;
    }
    return [off, pos];
  };
}
function contains(low) {
  return (text) => {
    const i = foldText(text).indexOf(low);
    return i < 0 ? null : [i, i + low.length];
  };
}

function merge(ranges) {
  ranges.sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const r of ranges) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else out.push([r[0], r[1]]);
  }
  return out;
}

function collapseMap(s) {
  if (!/\s\s|[^\S ]/.test(s)) return null;
  let norm = '';
  const from = [];
  const to = [];
  for (let i = 0; i < s.length;) {
    const ws = /\s/.test(s[i]);
    let j = i + 1;
    if (ws) while (j < s.length && /\s/.test(s[j])) j++;
    norm += ws ? ' ' : s[i];
    from.push(i);
    to.push(j);
    i = j;
  }
  return { norm, from, to };
}

function textRanges(s, t) {
  const map = collapseMap(s);
  const norm = map ? map.norm : s;
  const found = [];
  const a = t.um ? foldKeep(norm) : foldText(norm);
  for (let p = a.indexOf(t.fa); t.fa && p >= 0; p = a.indexOf(t.fa, p + t.fa.length)) found.push([p, p + t.fa.length]);
  if (!t.um && t.fb && (t.fb !== t.fa || !isAscii(norm))) {
    const x = expandMap(norm);
    for (let p = x.out.indexOf(t.fb); p >= 0; p = x.out.indexOf(t.fb, p + t.fb.length)) found.push([x.at[p], x.at[p + t.fb.length - 1] + 1]);
  }
  return map ? found.map(([a2, b2]) => [map.from[a2], map.to[b2 - 1]]) : found;
}

export function compileQuery(text, fields = [], { gaStyle = 'ThreeLevel', named = true } = {}) {
  const style = GA_STYLES.includes(gaStyle) ? gaStyle : 'ThreeLevel';
  const { terms, clauses, errors } = parseQuery(text, named ? fields : []);
  const lvlOf = (f) => (f.kind === 'pa' && Number.isInteger(f.levels) && f.levels > 0 ? `@${f.levels}` : '');
  const kindOf = new Map(fields.map((f) => [f.key, f.kind ?? 'text']));
  const keys = fields.map((f) => f.key);
  const index = new Map(keys.map((k, i) => [k, i]));
  const freeIdx = fields.map((f, i) => (f.freetext === false ? -1 : i)).filter((i) => i >= 0);
  const freeKeys = new Set(freeIdx.map((i) => keys[i]));
  const sig = `${fields.map((f) => `${f.key}:${f.kind ?? 'text'}${f.freetext === false ? '!' : ''}${lvlOf(f)}`).join('|')}#${style}${named ? '' : '~'}`;
  const activate = (t) => ({
    ...t,
    um: hasUmlaut(t.value),
    fa: foldQuery(t.value),
    fb: hasUmlaut(t.value) ? '' : expandText(t.value),
    addr: {},
    reG: t.re ? new RegExp(t.re.source, 'gi') : null,
    index: t.field === null ? -1 : index.get(t.field),
  });
  const activeClauses = clauses.map((c) => c.filter((t) => t.kind !== 'regex' || t.re).map(activate)).filter((c) => c.length);
  const active = activeClauses.flat();
  const addrOf = (t, kind, lv = 0) => { const k = `${kind}${lv}`; return t.addr[k] ?? (t.addr[k] = compileAddress(kind, t.value, style, lv)); };

  const nKeys = keys.length;
  const kinds = keys.map((k) => kindOf.get(k));
  const lvls = fields.map((f) => (f.kind === 'pa' && Number.isInteger(f.levels) && f.levels > 0 ? f.levels : 0));
  const isAddr = kinds.map((k) => k === 'ga' || k === 'pa' || k === 'mem');
  const spaced = active.some((t) => t.kind !== 'regex' && t.value.includes(' '));

  let call = 0;
  const vals = new Array(nKeys).fill(undefined);
  const valGen = new Array(nKeys).fill(0);
  const lows = new Array(nKeys).fill('');
  const cols = new Array(nKeys).fill('');
  const ascs = new Array(nKeys).fill(true);
  const lowGen = new Array(nKeys).fill(0);

  function textHitRaw(t, s) {
    const c = spaced ? collapse(s) : s;
    const ascii = isAscii(c);
    const a = ascii ? c.toLowerCase() : t.um ? foldKeep(c) : foldText(c);
    if (a.includes(t.fa)) return true;
    if (t.um) return false;
    if (ascii) return t.fb !== t.fa && a.includes(t.fb);
    return expandText(c).includes(t.fb);
  }
  function hitField(t, fi, v) {
    if (typeof v === 'string') {
      if (t.re) return t.re.test(v);
      if (isAddr[fi]) return addrOf(t, kinds[fi], lvls[fi])(v) !== null;
      if (lowGen[fi] !== call) {
        lowGen[fi] = call;
        const c = spaced ? collapse(v) : v;
        const ascii = isAscii(c);
        ascs[fi] = ascii;
        cols[fi] = c;
        lows[fi] = ascii ? c.toLowerCase() : foldText(c);
      }
      const l = lows[fi];
      if (ascs[fi]) return !t.um && (l.includes(t.fa) || (t.fb !== t.fa && l.includes(t.fb)));
      if (t.um) return foldKeep(cols[fi]).includes(t.fa);
      if (l.includes(t.fa)) return true;
      return expandText(cols[fi]).includes(t.fb);
    }
    if (v === undefined || v === null) return false;
    const list = Array.isArray(v) ? v : [v];
    for (let k = 0; k < list.length; k++) {
      const s = String(list[k] ?? '');
      if (t.re ? t.re.test(s) : isAddr[fi] ? addrOf(t, kinds[fi], lvls[fi])(s) !== null : textHitRaw(t, s)) return true;
    }
    return false;
  }

  const empty = active.length === 0;

  function matchTerm(t, get) {
    let any = false;
    if (t.index >= 0) {
      const fi = t.index;
      if (valGen[fi] !== call) { valGen[fi] = call; vals[fi] = get(keys[fi]); }
      any = hitField(t, fi, vals[fi]);
    } else {
      for (let k = 0; k < freeIdx.length; k++) {
        const fi = freeIdx[k];
        if (valGen[fi] !== call) { valGen[fi] = call; vals[fi] = get(keys[fi]); }
        if (hitField(t, fi, vals[fi])) { any = true; break; }
      }
    }
    return any !== t.neg;
  }

  function match(get) {
    if (empty) return true;
    call++;
    for (let ci = 0; ci < activeClauses.length; ci++) {
      const c = activeClauses[ci];
      if (c.length === 1) { if (!matchTerm(c[0], get)) return false; continue; }
      let ok = false;
      for (let ti = 0; ti < c.length; ti++) if (matchTerm(c[ti], get)) { ok = true; break; }
      if (!ok) return false;
    }
    return true;
  }

  function ranges(key, text) {
    const s = String(text ?? '');
    const kind = kindOf.get(key) ?? 'text';
    const out = [];
    for (const t of active) {
      if (t.neg || (t.field !== null && t.field !== key) || (t.field === null && !freeKeys.has(key))) continue;
      if (t.reG) {
        t.reG.lastIndex = 0;
        for (let m = t.reG.exec(s); m; m = t.reG.exec(s)) {
          if (m[0] === '') { t.reG.lastIndex++; continue; }
          out.push([m.index, m.index + m[0].length]);
        }
      } else if (kind === 'ga' || kind === 'pa' || kind === 'mem') {
        const r = addrOf(t, kind, lvls[index.get(key)] ?? 0)(s);
        if (r && r[1] > r[0]) out.push(r);
      } else {
        out.push(...textRanges(s, t));
      }
    }
    return merge(out);
  }

  function refines(prev) {
    if (!prev || !Array.isArray(prev.terms) || prev.sig !== sig) return false;
    if (clauses.some((c) => c.length > 1) || (prev.clauses ?? []).some((c) => c.length > 1)) return false;
    const plain = (t) => !t.neg && t.field === null && t.kind === 'text';
    if (!terms.every(plain) || !prev.terms.every(plain)) return false;
    if (prev.terms.length > terms.length) return false;
    return prev.terms.every((p, i) => {
      const q = terms[i];
      return foldQuery(q.value).startsWith(foldQuery(p.value)) && expandText(q.value).startsWith(expandText(p.value));
    });
  }

  return { empty, errors, terms, clauses, sig, match, ranges, refines };
}
