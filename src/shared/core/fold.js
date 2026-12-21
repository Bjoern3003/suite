
const NON_ASCII = /[^\u0000-\u007f]/;
export const isAscii = (s) => !NON_ASCII.test(s);

export function foldText(s) {
  const str = String(s ?? '');
  if (isAscii(str)) return str.toLowerCase();
  let r = '';
  for (const ch of str) {
    const low = ch === 'ß' ? 's' : ch.toLowerCase();
    const b = low.normalize('NFD')[0];
    r += b.length === ch.length ? b : ch;
  }
  return r;
}
export const hasUmlaut = (s) => /[äöüß]/i.test(String(s ?? ''));
export function foldKeep(s) {
  const str = String(s ?? '');
  if (isAscii(str)) return str.toLowerCase();
  let r = '';
  for (const ch of str) {
    const low = ch.toLowerCase();
    if ('äöüß'.includes(low)) { r += low; continue; }
    const b = low.normalize('NFD')[0];
    r += b.length === ch.length ? b : ch;
  }
  return r;
}
export const foldQuery = (w) => (hasUmlaut(w) ? foldKeep(w) : foldText(w));
export const expandText = (s) => foldText(String(s ?? '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss'));
export const queryTerms = (q) => String(q ?? '').trim().split(/\s+/).filter(Boolean);

export function matchesQuery(text, terms) {
  if (!terms.length) return true;
  const a = foldText(text);
  const k = terms.some(hasUmlaut) ? foldKeep(text) : a;
  const b = expandText(text);
  return terms.every((w) => hasUmlaut(w) ? k.includes(foldKeep(w)) : (a.includes(foldText(w)) || b.includes(expandText(w))));
}

export function expandMap(s) {
  let out = '';
  const at = [];
  let i = 0;
  for (const ch of String(s ?? '')) {
    const part = expandText(ch);
    for (let k = 0; k < part.length; k++) at.push(i);
    out += part;
    i += ch.length;
  }
  return { out, at };
}

export function matchRanges(text, terms) {
  const a = foldText(text);
  const k = terms.some(hasUmlaut) ? foldKeep(text) : a;
  const x = expandMap(text);
  const ranges = [];
  for (const w of terms) {
    const f = foldQuery(w);
    const i = f ? (hasUmlaut(w) ? k : a).indexOf(f) : -1;
    if (i >= 0) { ranges.push([i, i + f.length]); continue; }
    if (hasUmlaut(w)) continue;
    const e = expandText(w);
    const j = e ? x.out.indexOf(e) : -1;
    if (j >= 0) ranges.push([x.at[j], x.at[j + e.length - 1] + 1]);
  }
  ranges.sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else merged.push([...r]);
  }
  return merged;
}
