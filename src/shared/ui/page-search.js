import { createDeviceQuery } from './device-search-fields.js';

export const pageMatcher = (q) => (p) => q.match((k) => (k === 'name' ? p.title : undefined));

export function prunePages(pages, matchSelf) {
  const whole = (list) => list.map((p) => ({ ...p, children: whole(p.children), forceOpen: p.children.length > 0 }));
  const prune = (list) => list.map((p) => {
    if (matchSelf(p)) return { ...p, children: whole(p.children), forceOpen: p.children.length > 0 };
    const kids = prune(p.children);
    return kids.length ? { ...p, children: kids, forceOpen: true } : null;
  }).filter(Boolean);
  return prune(pages);
}

export function searchKeepsPage(pages, text, id) {
  if (!text) return true;
  const q = createDeviceQuery()('pages', text, {});
  if (!q) return true;
  const kept = new Set();
  (function ids(list) { for (const p of list) { kept.add(p.id); ids(p.children); } })(prunePages(pages, pageMatcher(q)));
  return kept.has(id);
}
