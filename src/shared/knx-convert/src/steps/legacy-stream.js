import { emptyReport, setRoot } from './step20to21.js';
import { headOf } from './legacy.js';
import { streamRewrite, StreamUnsupported } from '../stream.js';

export { StreamUnsupported };
const SEP = '\u0000';
const blank = (s) => !/[^ \t\r\n]/.test(s);

export function repCollector() {
  const dropped = new Map();
  const renamed = new Map();
  const notes = [];
  const rep = {
    drop: (element, attribute = '', n = 1) => { const k = `${element}${SEP}${attribute}`; dropped.set(k, (dropped.get(k) ?? 0) + n); },
    renamed: (a, b, n = 1) => { const k = `${a}${SEP}${b}`; renamed.set(k, (renamed.get(k) ?? 0) + n); },
    note: (code, params) => notes.push({ code, params }),
  };
  return {
    rep,
    report() {
      const report = emptyReport();
      report.notes.push(...notes);
      for (const [k, count] of dropped) { const [element, attribute] = k.split(SEP); report.dropped.push({ element, attribute, count }); }
      for (const [k, count] of renamed) { const [a, b] = k.split(SEP); report.notes.push({ code: 'elementRenamed', params: { from: a, to: b, count } }); }
      return report;
    },
  };
}

export function legacyHandler({ to, nsFrom, nsTo, ctx, refuse, own, ownLeaf, ownWindow, end }) {
  const ns = (s) => (s.includes(nsFrom) ? s.replaceAll(nsFrom, nsTo) : s);
  return {
    start(el, path) {
      if (!path.length) setRoot(el, to, headOf(ctx));
      else if (refuse.has(el.name)) throw new StreamUnsupported(el.name);
      for (const k of Object.keys(el.attrs)) { const v = el.attrs[k]; if (v.includes(nsFrom)) el.attrs[k] = v.replaceAll(nsFrom, nsTo); }
      return own ? own(el, path) : undefined;
    },
    leaf(el, t, path) {
      t = ns(t.replace(/\r\n/g, '\n'));
      if (blank(t)) return '';
      return ownLeaf ? ownLeaf(el, t, path) : t;
    },
    window: ownWindow,
    end,
  };
}

export function normalizeTree(tree, nsFrom, nsTo) {
  const walk = (e) => {
    if (e.texts) throw new StreamUnsupported('gemischter Inhalt');
    if (e.text) e.text = e.text.replace(/\r\n/g, '\n');
    for (const k of Object.keys(e.attrs)) { const v = e.attrs[k]; if (v.includes(nsFrom)) e.attrs[k] = v.replaceAll(nsFrom, nsTo); }
    if (typeof e.text === 'string' && e.text.includes(nsFrom)) e.text = e.text.replaceAll(nsFrom, nsTo);
    if (!e.children.length && typeof e.text === 'string' && blank(e.text)) delete e.text;
    e.children.forEach(walk);
  };
  walk(tree);
  return tree;
}

export const writeLegacy = (input, handler, opts = {}) => streamRewrite(input, handler, { crlf: true, ...opts });
export const streamResult = (out, report) => (typeof out === 'string' ? { text: out, changed: true, report } : { chunks: out, changed: true, report });
