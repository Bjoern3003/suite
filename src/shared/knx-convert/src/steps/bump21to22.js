import { parseXml, child, writeXml } from '../xml.js';
import { schemaOfXml, bumpNamespace, setToolHead } from '../schema.js';
import { emptyReport } from './step20to21.js';
import { collapseBlankElements } from './collapse.js';

const walk = (e, fn) => { fn(e); for (const c of e.children) walk(c, fn); };

export { collapseBlankElements };

export function bump21to22(text, ctx = {}) {
  if (schemaOfXml(text) !== 21) return { text, changed: false, report: emptyReport() };
  const report = emptyReport();
  let out = text;
  let collapsed = false;
  if (ctx.kind === 'product' && /\bRFTxCapabilities="ReadyFast"/.test(text)) {
    const knx = child(parseXml(text), 'KNX');
    let n = 0;
    walk(knx, (e) => { if (e.name === 'Hardware2Program' && e.attrs.RFTxCapabilities === 'ReadyFast') { delete e.attrs.RFTxCapabilities; n++; } });
    if (n) {
      report.dropped.push({ element: 'Hardware2Program', attribute: 'RFTxCapabilities', count: n });
      report.notes.push({ code: 'rfTxReadyFastUnmapped', params: { count: n } });
      out = writeXml(knx, { crlf: true, collapse: true });
      collapsed = true;
    }
  }
  if (ctx.kind === 'product' && !collapsed) out = collapseBlankElements(out);
  out = bumpNamespace(out, 22);
  if (ctx.options?.head) out = setToolHead(out, ctx.options.head);
  return { text: out, changed: true, report };
}
