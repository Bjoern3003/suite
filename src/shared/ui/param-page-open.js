import { searchKeepsPage } from './page-search.js';
import { buildPages, findPageByNames, findPath, hasOwnContent, locateComGroup } from '../core/model.js';

export function openParamPageByNames(ctx, st, area, names) {
  if (!st?.model || (area !== 'main' && area !== 'split')) return false;
  const hit = findPageByNames(buildPages(st.model, st.values), names);
  if (!hit) return false;
  return showParamPage(ctx, st, area, hit.id, hit.path);
}

export function paramTargetOfGroup(st, key) {
  if (!st?.model) return null;
  const pages = buildPages(st.model, st.values);
  const loc = locateComGroup(st.model, st.values, key, pages);
  let page = loc.page;
  if (!page) return null;
  if (!hasOwnContent(st.model, st.values, page) && page.children.length) page = page.children.find((c) => hasOwnContent(st.model, st.values, c)) ?? page.children[0];
  const path = findPath(pages, page.id)?.map((p) => p.id);
  return path ? { id: page.id, path } : null;
}

export function openParamPageOfGroup(ctx, st, area, key) {
  if (!st?.model || (area !== 'main' && area !== 'split')) return false;
  const hit = paramTargetOfGroup(st, key);
  return hit ? showParamPage(ctx, st, area, hit.id, hit.path) : false;
}

function showParamPage(ctx, st, area, id, path) {
  const V = area === 'split' ? st.split : st;
  if (!V) return false;
  const prev = ctx.S;
  ctx.S = st;
  try {
    const shown = area === 'split' ? !!ctx.splitShown?.() : ctx.mainShown?.() !== false;
    if (!shown) return false;
    ctx.commitPending?.(st);
    if (!V.expanded) { V.expanded = new Set(st.expanded); V.expandedInit = !!st.expandedInit; }
    for (const pid of path.slice(0, -1)) V.expanded.add(pid);
    const same = V.tab === 'params' && (V.selected.params === id || !!V.multi?.ids?.includes(id));
    if (same) { ctx.setActiveArea?.(area); return true; }
    if (!searchKeepsPage(buildPages(st.model, st.values), ctx.deviceSearchText?.get(area, 'params') ?? '', id)) ctx.deviceSearchText?.clear(area, 'params');
    V.tab = 'params'; delete V.hiddenTab;
    if (area === 'split') ctx.setLowerTab?.(st, 'params');
    V.selected.params = id;
    V.multi = null;
    ctx.setActiveArea?.(area);
    ctx.notePanelTab?.(st, area);
    ctx.render?.(false, area);
    ctx.syncDeviceHash?.(st, area);
    ctx.centerChannelIn?.(st, area, null, true);
    return true;
  } finally { ctx.S = prev; }
}

export function openDeviceTabIn(ctx, st, area, key) {
  if (!st?.model || typeof key !== 'string' || !key || (area !== 'main' && area !== 'split')) return false;
  const V = area === 'split' ? st.split : st;
  if (!V) return false;
  const prev = ctx.S;
  ctx.S = st;
  try {
    const shown = area === 'split' ? !!ctx.splitShown?.() : ctx.mainShown?.() !== false;
    if (!shown) return false;
    ctx.commitPending?.(st);
    V.tab = key; delete V.hiddenTab;
    if (area === 'split') ctx.setLowerTab?.(st, key);
    ctx.setActiveArea?.(area);
    ctx.notePanelTab?.(st, area);
    ctx.render?.(false, area);
    ctx.syncDeviceHash?.(st, area);
    return true;
  } finally { ctx.S = prev; }
}
