import { el } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { viewStorage } from '../../shared/platform/view-storage.js';

const VIEWS = () => [{ kind: 'tiles', label: t('Kachelansicht'), icon: 'view-grid-outline' }, { kind: 'table', label: t('Tabellenansicht'), icon: 'view-list-outline' }];

export function createViewPair({ key, onChange = () => {} }) {
  let view = (() => { try { return viewStorage().getItem(key) === 'table' ? 'table' : 'tiles'; } catch { return 'tiles'; } })();
  const buttons = VIEWS().map((v) => {
    const b = el('button', 'tool-btn', { type: 'button', 'data-action': 'view', 'data-kind': v.kind, title: v.label, 'aria-label': v.label }, el('span', `mdi mdi-${v.icon}`));
    b.addEventListener('click', () => {
      if (v.kind === view) return;
      view = v.kind;
      try { viewStorage().setItem(key, view); } catch { }
      paint();
      onChange(view);
    });
    return b;
  });
  const element = el('span', 'devices-view-pair', { role: 'group', 'aria-label': t('Ansicht') }, ...buttons);
  function paint() { for (const b of buttons) { const on = b.dataset.kind === view; b.classList.toggle('is-pressed', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); } }
  paint();
  return { element, view: () => view, paint };
}
