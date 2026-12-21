import { schemaOfXml, bumpNamespace, setToolHead } from '../schema.js';
import { emptyReport } from './step20to21.js';
import { collapseBlankElements } from './bump21to22.js';

export function bump22to23(text, ctx = {}) {
  if (schemaOfXml(text) !== 22) return { text, changed: false, report: emptyReport() };
  let out = bumpNamespace(ctx.kind === 'product' ? collapseBlankElements(text) : text, 23);
  if (ctx.options?.head) out = setToolHead(out, ctx.options.head);
  return { text: out, changed: true, report: emptyReport() };
}
