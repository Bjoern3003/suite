import { el } from './dom.js';
import { t } from './i18n.js';

export function createStatusNotify({ statusEl, ask }) {
  const openErrors = new Set();
  let toast = null;
  let toastTimer = null;
  let alive = true;

  const httpError = (k) => k instanceof Error && Number.isInteger(k.status);
  const unreachable = (k) => k instanceof TypeError || (httpError(k) && [502, 503, 504].includes(k.status));
  const kindOf = (k) => (k === 'hint' || k === 'offline' || k === 'note' ? k : unreachable(k) ? 'offline'
    : httpError(k) && k.status === 423 ? 'quiet'
    : httpError(k) && k.status >= 400 && k.status < 500 ? 'hint' : 'error');

  function setStatus(msg, err) {
    if (!alive) return;
    if (statusEl) {
      statusEl.textContent = msg;
      statusEl.classList.toggle('error', !!err);
    }
    if (!err || !msg) return;
    const kind = kindOf(err);
    if (kind === 'quiet') return;
    if (kind === 'offline' || kind === 'note') { showToast(msg, kind); return; }
    if (openErrors.has(msg)) return;
    openErrors.add(msg);
    ask(msg, { icon: kind === 'hint' ? 'information-outline' : 'alert-circle-outline', buttons: [{ label: t('OK'), value: true, primary: true }] }).finally(() => openErrors.delete(msg));
  }

  function showToast(msg, kind) {
    if (!alive) return;
    if (!toast) {
      const close = el('button', 'shell-toast-close', { type: 'button', title: t('Schließen') }, el('span', 'mdi mdi-close'));
      toast = el('div', 'shell-toast', { role: 'alert' }, el('span', 'shell-toast-icon mdi', { 'aria-hidden': 'true' }), el('span', 'shell-toast-text'), close);
      close.addEventListener('click', () => { toast.hidden = true; });
      document.body.append(toast);
    }
    toast.classList.toggle('is-offline', kind === 'offline');
    toast.querySelector('.shell-toast-icon').className = `shell-toast-icon mdi mdi-${kind === 'offline' ? 'cloud-off-outline' : 'information-outline'}`;
    toast.querySelector('.shell-toast-text').textContent = msg;
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { if (toast) toast.hidden = true; }, kind === 'offline' ? 10000 : 6000);
  }

  function destroy() {
    if (!alive) return;
    alive = false;
    clearTimeout(toastTimer);
    toast?.remove();
    toast = null;
  }

  return { setStatus, showToast, destroy };
}
