export function revealRow(row, block = 'nearest') {
  if (typeof row?.scrollIntoView !== 'function') return;
  const keep = [];
  for (let x = row.parentElement; x; x = x.parentElement) if (x.scrollWidth > x.clientWidth) keep.push([x, x.scrollLeft]);
  const head = block === 'nearest' ? stickyHeadHeight(row) : 0;
  if (head) row.style.scrollMarginTop = `${head}px`;
  try { row.scrollIntoView({ block }); } finally { if (head) row.style.scrollMarginTop = ''; }
  for (const [x, left] of keep) x.scrollLeft = left;
}
export function stickyHeadHeight(row) {
  const head = row?.closest?.('table')?.tHead;
  const th = head?.rows?.[0]?.cells?.[0];
  if (!th || globalThis.getComputedStyle?.(th).position !== 'sticky') return 0;
  return Math.round(head.getBoundingClientRect().height);
}
export const centerRow = (row) => revealRow(row, 'center');
export function revealRowIfHidden(row) {
  if (typeof row?.scrollIntoView !== 'function') return false;
  let box = null;
  for (let x = row.parentElement; x; x = x.parentElement) if (x.scrollHeight > x.clientHeight && x.clientHeight > 0) { box = x; break; }
  const view = box ? box.getBoundingClientRect() : { top: 0, height: globalThis.innerHeight || 0 };
  const r = row.getBoundingClientRect();
  if (view.height > 0 && r.top >= view.top + stickyHeadHeight(row) && r.bottom <= view.top + view.height) return false;
  revealRow(row, 'center');
  return true;
}
export function revealRowCentered(row) {
  if (typeof row?.scrollIntoView !== 'function') return;
  let box = null;
  for (let x = row.parentElement; x; x = x.parentElement) if (x.scrollHeight > x.clientHeight && x.clientHeight > 0) { box = x; break; }
  const view = box ? box.getBoundingClientRect() : { top: 0, height: globalThis.innerHeight || 0 };
  const r = row.getBoundingClientRect();
  if (view.height > 0 && r.height >= 0 && (r.top + r.bottom) / 2 >= view.top + view.height / 4 && (r.top + r.bottom) / 2 <= view.top + view.height * 3 / 4
    && r.top >= view.top && r.bottom <= view.top + view.height) return;
  revealRow(row, 'center');
}
export function revealGapCentered(before, after, always = false) {
  const one = after ?? before;
  if (!one) return;
  let box = null;
  for (let x = one.parentElement; x; x = x.parentElement) if (x.scrollHeight > x.clientHeight && x.clientHeight > 0) { box = x; break; }
  if (!box) { if (always) centerRow(one); else revealRowCentered(one); return; }
  const view = box.getBoundingClientRect();
  const y = before && after ? Math.round((before.getBoundingClientRect().bottom + after.getBoundingClientRect().top) / 2)
    : after ? after.getBoundingClientRect().top : before.getBoundingClientRect().bottom;
  if (!always && y >= view.top + view.height / 4 && y <= view.top + view.height * 3 / 4) return;
  box.scrollTop += Math.round(y - (view.top + view.height / 2));
}
export function subtreeScroll({ top, bottom, rel, h }) {
  if (bottom - top > h) return top;
  if (top < rel) return top;
  if (bottom > rel + h) return bottom - h;
  return rel;
}
export function revealOpenedSubtree(host, li) {
  const base = host.getBoundingClientRect().top + (host.clientTop || 0);
  const r = li.getBoundingClientRect();
  const rel = host.scrollTop;
  const want = Math.round(subtreeScroll({ top: r.top - base + rel, bottom: r.bottom - base + rel, rel, h: host.clientHeight }));
  if (want !== Math.round(rel)) host.scrollTop = want;
}
