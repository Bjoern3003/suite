import { el } from './dom.js';
import { t } from './i18n.js';

export function createProgramButton(props = {}) {
  let p = { disabled: false, ...props };
  let alive = true;
  const ac = new AbortController();
  const label = t('Programmieren');
  const button = el('button', 'tool-btn', { type: 'button', 'data-action': 'program', 'aria-label': label },
    el('span', 'mdi mdi-download-outline'), el('span', 'tool-btn-text program-button-text', { text: label }));
  const element = el('span', 'program-button', {}, button);

  button.addEventListener('click', () => { if (alive && !p.disabled) p.onProgram?.(); }, { signal: ac.signal });

  function apply() {
    button.disabled = !!p.disabled;
    button.title = p.title ?? '';
  }
  apply();

  return {
    element, button,
    update(next = {}) { if (!alive) return; p = { ...p, ...next }; apply(); },
    destroy() {
      if (!alive) return;
      alive = false;
      ac.abort();
      element.remove();
    },
  };
}
