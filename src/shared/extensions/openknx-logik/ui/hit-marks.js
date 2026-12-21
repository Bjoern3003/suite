import { markTextNodes } from '../../../ui/search-highlight.js';

export function clearHitMarks(layer) {
  for (const m of [...layer.querySelectorAll('mark')]) {
    const parent = m.parentNode;
    m.replaceWith(...m.childNodes);
    parent.normalize();
  }
  for (const x of layer.querySelectorAll('.is-hit, .is-hit-now, .is-hit-icon, .has-hit')) x.classList.remove('is-hit', 'is-hit-now', 'is-hit-icon', 'has-hit');
}

export function paintHitMarks(layer, nodes, { query, hitIds, nowId, stepTexts }) {
  clearHitMarks(layer);
  if (!query || query.empty || !hitIds.size) return;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const has = (field, text) => !!text && query.ranges(field, String(text)).length > 0;
  for (const e of layer.querySelectorAll('.logic-node')) {
    const n = byId.get(e.dataset.id);
    if (!n || !hitIds.has(n.id)) continue;
    e.classList.add('is-hit');
    e.classList.toggle('is-hit-now', n.id === nowId);
    const mark = (sel, field) => { for (const x of e.querySelectorAll(sel)) markTextNodes(x, { query, field }); };
    if (n.kind === 'ch') {
      mark('.logic-no', 'nr');
      if (n.name) mark('.logic-name', 'name');
      mark('.logic-row:not(.logic-row-out) .logic-row-name', 'name');
      if (n.outName) mark('.logic-row-out .logic-row-name', 'name');
      mark('.logic-step-text', 'schritt');
      if (has('funktion', n.fn)) e.querySelector('.logic-head-fn')?.classList.add('is-hit-icon');
      if ((stepTexts(n) ?? []).some((s) => has('schritt', s))) e.querySelector('.logic-box:not(.is-open) > .logic-box-head')?.classList.add('has-hit');
    } else if (n.kind === 'ga') {
      mark('.logic-ga-addr', 'ga');
      mark('.logic-ga-name-text', 'name');
    } else {
      mark('.logic-small-no', 'nr');
      mark('.logic-ko-func', 'funktion');
      mark('.logic-small-sub', 'name');
    }
  }
}
