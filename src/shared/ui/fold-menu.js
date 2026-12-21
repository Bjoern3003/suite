import { t } from './i18n.js';

export const FOLD_TOGGLE = 'fold-toggle';
export const FOLD_EXPAND_ALL = 'fold-expand-all';
export const FOLD_COLLAPSE_ALL = 'fold-collapse-all';
export const FOLD_COLLAPSE_OTHERS = 'fold-collapse-others';
export const isFoldAction = (action) => typeof action === 'string' && action.startsWith('fold-');

export function foldMenuItems({ foldable = true, open = false, expandAll = true, collapseAll = true, others = true } = {}) {
  const items = [];
  if (foldable) {
    items.push({ action: FOLD_TOGGLE, icon: open ? 'chevron-up' : 'chevron-down', label: open ? t('Zuklappen') : t('Aufklappen') });
    items.push({ action: FOLD_EXPAND_ALL, icon: 'unfold-more-horizontal', label: t('Alle aufklappen'), disabled: !expandAll });
    items.push({ action: FOLD_COLLAPSE_ALL, icon: 'unfold-less-horizontal', label: t('Alle zuklappen'), disabled: !collapseAll });
  }
  items.push({ action: FOLD_COLLAPSE_OTHERS, icon: 'collapse-all-outline', label: t('Alle anderen zuklappen'), disabled: !others });
  return items;
}

export function foldChanges(foldables, action, key, path = null) {
  const self = foldables.find((f) => f.key === key);
  const keep = new Set(path ?? self?.path ?? [key]);
  const seen = new Set();
  const out = [];
  for (const f of foldables) {
    if (seen.has(f.key)) continue;
    seen.add(f.key);
    if (action === FOLD_TOGGLE && f.key !== key) continue;
    const want = action === FOLD_TOGGLE ? !f.open : action === FOLD_EXPAND_ALL ? true : action === FOLD_COLLAPSE_ALL ? false : keep.has(f.key);
    if (f.open !== want) out.push(f.key);
  }
  return out;
}

export function foldMenu(foldables, key, path = null) {
  if (!foldables.length) return [];
  const self = foldables.find((f) => f.key === key);
  const has = (a) => foldChanges(foldables, a, key, path).length > 0;
  return foldMenuItems({ foldable: !!self, open: !!self?.open, expandAll: has(FOLD_EXPAND_ALL), collapseAll: has(FOLD_COLLAPSE_ALL), others: has(FOLD_COLLAPSE_OTHERS) });
}
