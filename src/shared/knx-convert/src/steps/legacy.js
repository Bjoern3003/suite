import { parseXml, child, writeXml } from '../xml.js';
import { schemaOfXml, ETS6_HEAD } from '../schema.js';
import { setRoot, emptyReport } from './step20to21.js';

export const walk = (e, fn) => { fn(e); for (const c of e.children) walk(c, fn); };
export const headOf = (ctx) => (ctx.options?.head === undefined ? ETS6_HEAD : ctx.options.head);
export const unchanged = (text) => ({ text, changed: false, report: emptyReport() });
const counter = () => { const m = new Map(); return { add: (k, n = 1) => m.set(k, (m.get(k) ?? 0) + n), entries: () => [...m] }; };
const SEP = '\u0000';

export function rewriteProduct(text, ctx, { from, to, edit }) {
  if (schemaOfXml(text) !== from) return unchanged(text);
  const knx = child(parseXml(text), 'KNX');
  const report = emptyReport();
  const dropped = counter();
  const renamed = counter();
  const rep = {
    drop: (element, attribute = '', n = 1) => dropped.add(`${element}${SEP}${attribute}`, n),
    renamed: (a, b, n = 1) => renamed.add(`${a}${SEP}${b}`, n),
    note: (code, params) => report.notes.push({ code, params }),
  };
  setRoot(knx, to, headOf(ctx));
  walk(knx, (e) => {
    if (e.text) e.text = e.text.replace(/\r\n/g, '\n');
    for (const t of e.texts ?? []) t.text = t.text.replace(/\r\n/g, '\n');
  });
  edit(knx, rep);
  for (const [k, count] of dropped.entries()) { const [element, attribute] = k.split(SEP); report.dropped.push({ element, attribute, count }); }
  for (const [k, count] of renamed.entries()) { const [a, b] = k.split(SEP); report.notes.push({ code: 'elementRenamed', params: { from: a, to: b, count } }); }
  return { text: writeXml(knx, { crlf: true }), changed: true, report };
}

export function dropAttr(knx, rep, element, attr) {
  walk(knx, (e) => {
    if (e.name === element && e.attrs[attr] !== undefined) { delete e.attrs[attr]; rep.drop(element, attr); }
  });
}
