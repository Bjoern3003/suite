import { el } from '../../../ui/dom.js';
import { t } from '../../../ui/i18n.js';

export function createHitBar(status, { onStep }) {
  const count = el('span', 'logic-hits-count');
  const btn = (icon, label, dir) => {
    const b = el('button', 'tool-btn', { type: 'button', title: label, 'aria-label': label }, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }));
    b.addEventListener('click', () => onStep(dir));
    return b;
  };
  const prev = btn('chevron-up', t('Voriger Treffer (Umschalt+Enter)'), -1);
  const next = btn('chevron-down', t('Nächster Treffer (Enter)'), 1);
  const bar = el('span', 'logic-hits', {}, count, prev, next);
  bar.hidden = true;
  status.append(bar);
  return {
    update({ active, at, total }) {
      bar.hidden = !active;
      count.textContent = `${total ? at + 1 : 0} / ${total}`;
      prev.disabled = next.disabled = !total;
    },
    destroy() { bar.remove(); },
  };
}
