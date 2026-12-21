import { t } from './i18n.js';
export function bindLinkItemClick(sp, open, select) {
  sp.addEventListener('click', (e) => {
    if (e.shiftKey) return;
    e.stopPropagation();
    select?.();
    open(e.ctrlKey || e.metaKey ? { split: true } : undefined);
  });
  sp.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
  sp.addEventListener('auxclick', (e) => {
    if (e.button !== 1) return;
    e.preventDefault();
    e.stopPropagation();
    select?.();
    open({ split: true });
  });
}

export const linkOpenItems = (label) => [
  { action: 'open-link', icon: 'folder-open-outline', label, gesture: 'click' },
  { action: 'open-link-split', icon: 'dock-right', label: t('Im zweiten Panel öffnen'), gesture: 'mod+click' },
  { separator: true },
];
export function runLinkOpen(action, open) {
  if (action === 'open-link') open();
  else if (action === 'open-link-split') open({ split: true });
  else return false;
  return true;
}
