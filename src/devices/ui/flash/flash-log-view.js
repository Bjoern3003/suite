import { el } from '../../../shared/ui/dom.js';
import { createDialogFrame } from '../../../shared/ui/dialog-frame.js';
import { t } from '../../../shared/ui/i18n.js';
import { errorText } from '../labels.js';

export function openFlashLog({ store, id, host = document.body }) {
  let closed = false;
  const frame = createDialogFrame({ kind: 'info', size: 'l', title: t('Log vom Aufspielen'), icon: 'text-box-search-outline', className: 'flash-log-dialog', onCancel: () => close() });
  const pre = el('pre', 'flash-log-text', { 'data-role': 'flash-log-text', text: t('Log wird gelesen …') });
  const closeBtn = el('button', 'msg-btn is-primary', { type: 'button', 'data-action': 'flash-log-close', text: t('Schließen') });
  closeBtn.addEventListener('click', () => close());
  frame.body.append(pre);
  frame.setButtons([closeBtn]);
  function close() { if (closed) return; closed = true; frame.close(); }
  frame.open(host);
  closeBtn.focus();
  const ready = (async () => {
    try { pre.textContent = await store.flashLog.actionText(id); } catch (e) { pre.textContent = errorText(e); pre.classList.add('is-error'); }
  })();
  return { element: frame.dialog, ready, close };
}
