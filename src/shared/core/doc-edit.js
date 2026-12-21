
const FMT = ['b', 'i', 'u', 'size', 'color'];
const WORD = /[\p{L}\p{N}_]/u;

function explode(doc) {
  const size = doc?.size ?? 16;
  return {
    size,
    paras: (doc?.paras ?? []).map((p) => {
      const chars = [];
      for (const r of p.runs ?? []) {
        const f = {};
        if (r.b) f.b = true;
        if (r.i) f.i = true;
        if (r.u) f.u = true;
        if (r.size && r.size !== size) f.size = r.size;
        if (r.color && r.color !== '#000000') f.color = r.color;
        for (const c of String(r.text ?? '')) for (let k = 0; k < c.length; k++) chars.push({ c: c[k], f });
      }
      return { list: p.list === 'bullet' ? 'bullet' : undefined, align: p.align, chars };
    }),
  };
}

const sameF = (a, b) => FMT.every((k) => (a[k] ?? null) === (b[k] ?? null));

function implode(x) {
  return {
    size: x.size,
    paras: x.paras.map((p) => {
      const runs = [];
      for (const ch of p.chars) {
        const last = runs[runs.length - 1];
        if (last && sameF(last, ch.f)) last.text += ch.c;
        else runs.push({ text: ch.c, ...ch.f });
      }
      const q = { runs };
      if (p.list) q.list = p.list;
      if (p.align) q.align = p.align;
      return q;
    }),
  };
}

export function docLength(doc) {
  const paras = doc?.paras ?? [];
  if (!paras.length) return 0;
  return paras.reduce((n, p) => n + (p.runs ?? []).reduce((m, r) => m + String(r.text ?? '').length, 0), 0) + paras.length - 1;
}

function locate(x, pos) {
  let rest = Math.max(0, pos);
  for (let k = 0; k < x.paras.length; k++) {
    const n = x.paras[k].chars.length;
    if (rest <= n) return [k, rest];
    rest -= n + 1;
  }
  const last = x.paras.length - 1;
  return last < 0 ? [0, 0] : [last, x.paras[last].chars.length];
}

function eachChar(x, start, end, fn) {
  let pos = 0;
  x.paras.forEach((p, k) => {
    if (k > 0) pos += 1;
    p.chars.forEach((ch, i) => { if (pos + i >= start && pos + i < end) fn(ch, p); });
    pos += p.chars.length;
  });
}

export function formatRange(doc, start, end, patch) {
  const x = explode(doc);
  eachChar(x, Math.min(start, end), Math.max(start, end), (ch) => {
    const f = { ...ch.f };
    for (const [k, v] of Object.entries(patch)) {
      if (!FMT.includes(k)) continue;
      if (v === null || v === false || v === undefined || (k === 'size' && v === x.size) || (k === 'color' && v === '#000000')) delete f[k];
      else f[k] = k === 'color' ? String(v).toLowerCase() : v;
    }
    ch.f = f;
  });
  return implode(x);
}

export function rangeFormat(doc, start, end) {
  const x = explode(doc);
  const [a, b] = [Math.min(start, end), Math.max(start, end)];
  const fs = [];
  if (a === b) {
    const [k, off] = locate(x, a);
    const p = x.paras[k];
    const ch = p && (off > 0 ? p.chars[off - 1] : p.chars[0]);
    if (ch) fs.push(ch.f);
  } else eachChar(x, a, b, (ch) => fs.push(ch.f));
  const out = {};
  for (const key of FMT) {
    const vals = new Set(fs.map((f) => f[key] ?? (key === 'size' ? x.size : key === 'color' ? null : false)));
    out[key] = vals.size === 1 ? [...vals][0] : vals.size === 0 ? (key === 'size' ? x.size : key === 'color' ? null : false) : undefined;
  }
  return out;
}

function touched(x, start, end) {
  const [a] = locate(x, Math.min(start, end));
  const [b] = locate(x, Math.max(start, end));
  return x.paras.slice(a, b + 1);
}

export function rangeList(doc, start, end) {
  const ps = touched(explode(doc), start, end);
  return ps.length > 0 && ps.every((p) => p.list === 'bullet');
}

export function toggleList(doc, start, end) {
  const x = explode(doc);
  if (!x.paras.length) x.paras.push({ chars: [] });
  const ps = touched(x, start, end);
  const on = !ps.every((p) => p.list === 'bullet');
  for (const p of ps) p.list = on ? 'bullet' : undefined;
  return implode(x);
}

export function replaceRange(doc, start, end, frag) {
  const x = explode(doc);
  if (!x.paras.length) x.paras.push({ chars: [] });
  const [a, b] = [Math.min(start, end), Math.max(start, end)];
  const [ka, oa] = locate(x, a);
  const [kb, ob] = locate(x, b);
  const head = x.paras[ka];
  const tail = x.paras[kb];
  const before = head.chars.slice(0, oa);
  const after = tail.chars.slice(ob);
  const fx = explode(frag ?? { paras: [] });
  for (const p of fx.paras) for (const ch of p.chars) {
    const size = ch.f.size ?? fx.size;
    ch.f = { ...ch.f };
    if (size === x.size) delete ch.f.size; else ch.f.size = size;
  }
  const ins = fx.paras.length ? fx.paras : [{ chars: [] }];
  const out = ins.map((p, k) => ({
    list: k === 0 ? head.list : p.list,
    align: k === 0 ? head.align : p.align,
    chars: [...(k === 0 ? before : []), ...p.chars],
  }));
  const lastIns = out[out.length - 1];
  const len = (ins.reduce((n, p) => n + p.chars.length, 0)) + ins.length - 1;
  lastIns.chars.push(...after);
  x.paras.splice(ka, kb - ka + 1, ...out);
  return { doc: implode(x), pos: a + len };
}

export function wordAt(doc, pos) {
  const x = explode(doc);
  const [k, off] = locate(x, pos);
  const p = x.paras[k];
  if (!p) return [pos, pos];
  const isWord = (i) => i >= 0 && i < p.chars.length && WORD.test(p.chars[i].c);
  if (!isWord(off - 1) || !isWord(off)) return [pos, pos];
  let s = off;
  let e = off;
  while (isWord(s - 1)) s--;
  while (isWord(e)) e++;
  return [pos - (off - s), pos + (e - off)];
}

export function limitFormats(doc, allowed) {
  const size = doc?.size ?? 16;
  return {
    size,
    paras: (doc?.paras ?? []).map((p) => {
      const q = {
        runs: (p.runs ?? []).map((r) => {
          const out = { text: String(r.text ?? '') };
          for (const k of ['b', 'i', 'u']) if (r[k] && allowed.has(k)) out[k] = true;
          if (allowed.has('size') && r.size && r.size !== size) out.size = r.size;
          if (allowed.has('color') && r.color) out.color = r.color;
          return out;
        }),
      };
      if (allowed.has('list') && p.list === 'bullet') q.list = 'bullet';
      if (allowed.has('align') && p.align) q.align = p.align;
      return q;
    }),
  };
}
