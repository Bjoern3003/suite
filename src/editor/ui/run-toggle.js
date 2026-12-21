import { el } from '../../shared/ui/dom.js';

export function createRunToggle({ action, startText, stopText, startTitle, stopTitle, startIcon = 'play', onStart, onStop }) {
  const icon = el('span', `mdi mdi-${startIcon}`);
  const btn = el('button', 'tool-btn run-toggle', { type: 'button', 'data-action': action, 'data-state': 'start', title: startTitle }, icon,
    el('span', 'tool-btn-text run-toggle-text', {}, el('span', 'run-toggle-start', { text: startText }), el('span', 'run-toggle-stop', { text: stopText })));
  btn.addEventListener('click', () => (btn.dataset.state === 'stop' ? onStop() : onStart()));
  return {
    element: btn,
    update({ running = false, disabled = false, title = '' } = {}) {
      btn.dataset.state = running ? 'stop' : 'start';
      icon.className = `mdi mdi-${running ? 'stop' : startIcon}`;
      btn.disabled = running ? false : disabled;
      btn.title = running ? stopTitle : (disabled && title ? title : startTitle);
    },
  };
}
