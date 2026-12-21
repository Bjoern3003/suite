import { el } from './dom.js';
import { t } from './i18n.js';
import { createDialogFrame } from './dialog-frame.js';
import { markdown } from '../core/markdown.js';

export const LICENSES_URL = 'LICENSES.md';

export async function loadLicenses() {
  const res = await globalThis.fetch(LICENSES_URL, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

export function licensesHtml(src) {
  const box = el('div');
  box.innerHTML = markdown(String(src));
  const first = box.firstElementChild;
  if (first && first.tagName === 'H1') first.remove();
  for (const a of box.querySelectorAll('a[href]')) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  return box.innerHTML;
}

export function openLicensesDialog({ host = document.body, load = loadLicenses, onClose, opener = document.activeElement } = {}) {
  let closed = false;
  let run = 0;
  const frame = createDialogFrame({ kind: 'info', size: 'l', title: t('Lizenzen'), icon: 'scale-balance', className: 'licenses-dialog', onCancel: () => close() });
  const btn = (text, cls, onClick) => {
    const b = el('button', `msg-btn ${cls}`.trim(), { type: 'button', text });
    b.addEventListener('click', onClick);
    return b;
  };
  const closeBtn = () => btn(t('Schließen'), 'is-cancel', () => close());

  function showLoading() {
    frame.body.removeAttribute('tabindex');
    frame.body.replaceChildren(el('p', 'licenses-state', { 'data-key': 'licenses-loading', text: t('Lizenzen werden geladen …') }));
    frame.setButtons([closeBtn()]);
  }
  function showError() {
    frame.body.removeAttribute('tabindex');
    frame.body.replaceChildren(el('p', 'licenses-state licenses-error', { 'data-key': 'licenses-error' },
      el('span', 'mdi mdi-alert-outline', { 'aria-hidden': 'true' }), el('span', '', { text: t('Die Lizenzen konnten nicht geladen werden.') })));
    const retry = btn(t('Erneut versuchen'), 'is-primary', () => start());
    frame.setButtons([retry, closeBtn()]);
    retry.focus();
  }
  function showText(text) {
    const box = el('div', 'help-body licenses-body', { 'data-key': 'licenses-text' });
    box.innerHTML = licensesHtml(text);
    frame.body.replaceChildren(box);
    frame.body.tabIndex = 0;
    frame.setButtons([closeBtn()]);
    frame.body.scrollTop = 0;
  }
  function start() {
    const mine = ++run;
    showLoading();
    frame.focusDefault();
    Promise.resolve().then(load).then(
      (text) => { if (!closed && mine === run) { showText(text); frame.focusDefault(); } },
      () => { if (!closed && mine === run) showError(); });
  }

  function close() {
    if (closed) return;
    closed = true;
    run++;
    frame.close();
    if (opener?.isConnected && typeof opener.focus === 'function') opener.focus();
    onClose?.();
  }
  frame.open(host);
  start();
  return { dialog: frame.dialog, close, destroy: close };
}
