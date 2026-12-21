import { singleLine } from '../core/format.js';
import { el } from './dom.js';

function rangesOf(query, field, text) {
  if (!Array.isArray(field)) return query.ranges(field, text);
  const all = field.flatMap((f) => query.ranges(f, text)).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  for (const r of all) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]); else out.push([...r]);
  }
  return out;
}

export const markable = (query, field) => !!field && !!query && !query.empty && (!Array.isArray(field) || field.length > 0);

function markedFragment(s, { query, field, sep = null }) {
  let any = false;
  const frag = document.createDocumentFragment();
  (sep ? s.split(sep) : [s]).forEach((part, n) => {
    if (n) frag.append(sep);
    let i = 0;
    for (const [a, b] of rangesOf(query, field, part)) {
      any = true;
      frag.append(part.slice(i, a), el('mark', '', { text: part.slice(a, b) }));
      i = b;
    }
    frag.append(part.slice(i));
  });
  return any ? frag : null;
}

export function highlightText(text, { query, field, sep = null }) {
  const s = singleLine(text);
  if (!markable(query, field)) { const frag = document.createDocumentFragment(); frag.append(s); return frag; }
  const marked = markedFragment(s, { query, field, sep });
  if (marked) return marked;
  const frag = document.createDocumentFragment();
  frag.append(s);
  return frag;
}

export const markedText = (text, opts) => (markable(opts.query, opts.field) ? markedFragment(singleLine(text), opts) : null);

export function markTextNodes(root, opts) {
  if (!markable(opts.query, opts.field)) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue && !n.parentElement?.closest('mark')) nodes.push(n);
  for (const n of nodes) {
    const frag = markedFragment(n.nodeValue, opts);
    if (frag) n.replaceWith(frag);
  }
}
