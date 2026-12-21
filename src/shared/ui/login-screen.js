import { el, NO_AUTOFILL } from './dom.js';
import { t } from './i18n.js';

const ids = { n: 0 };
const FADE_MS = 150;

export function createLoginScreen(host, { verify = async () => '', logo = '', onClose, productName = 'Editor', hint = '' } = {}) {
  let closed = false;
  let busy = false;
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  const id = `login-field-${++ids.n}`;

  const dlg = el('dialog', 'login-screen', { 'aria-labelledby': `${id}-title` });
  const title = el('h1', 'login-title', { id: `${id}-title`, text: t('Anmeldung') });
  const input = el('input', 'login-input', { id, 'aria-describedby': `${id}-error`, type: 'password', spellcheck: 'false', ...NO_AUTOFILL });
  const eye = el('button', 'login-eye', { type: 'button', 'aria-pressed': 'false' }, el('span', 'mdi mdi-eye', { 'aria-hidden': 'true' }));
  const errText = el('span', 'login-error-text');
  const error = el('div', 'login-error', { id: `${id}-error`, role: 'alert' }, el('span', 'mdi mdi-alert-circle-outline', { 'aria-hidden': 'true' }), errText);
  const ok = el('button', 'login-submit', { type: 'button', text: t('Anmelden') });
  const card = el('form', 'login-card', { novalidate: '' }, title,
    el('p', 'login-sub', { text: hint || t('Bitte Passwort eingeben, um den Editor zu öffnen.') }),
    el('label', 'login-label', { for: id, text: t('Passwort') }), el('div', 'login-field', {}, input, eye), el('div', 'login-action', {}, ok, error));
  const brand = el('div', 'login-brand', {},
    el('div', 'login-logo', {}, ...(logo ? [el('img', '', { src: logo, alt: '', 'aria-hidden': 'true' })] : [])),
    el('div', 'login-name', {}, el('strong', '', { text: 'OpenKNX' }), ` ${productName}`));

  const sync = () => { ok.disabled = busy || !input.value.trim(); };
  const showError = (msg) => {
    errText.textContent = msg;
    error.classList.toggle('has-error', !!msg);
    if (msg) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    input.classList.toggle('is-invalid', !!msg);
  };
  const setBusy = (on) => { busy = on; input.readOnly = on; card.toggleAttribute('aria-busy', on); sync(); };

  function done(v, fade) {
    if (closed) return;
    closed = true;
    const remove = () => { if (dlg.open) dlg.close(); dlg.remove(); };
    const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (fade && !calm && typeof dlg.animate === 'function') {
      const a = dlg.animate({ opacity: [1, 0] }, { duration: FADE_MS, easing: 'ease' });
      a.finished.then(remove, remove);
    } else remove();
    onClose?.(v);
    resolve(v);
  }

  async function submit() {
    if (busy || closed || !input.value.trim()) return;
    setBusy(true);
    let msg;
    try { msg = await verify(input.value); } catch (e) { msg = e?.message || t('Anmeldung fehlgeschlagen.'); }
    if (closed) return;
    if (!msg) { done(true, true); return; }
    setBusy(false);
    showError(msg);
    input.focus();
    input.select();
  }

  const setEye = (show) => {
    input.type = show ? 'text' : 'password';
    eye.setAttribute('aria-pressed', String(show));
    eye.setAttribute('aria-label', show ? t('Passwort verbergen') : t('Passwort anzeigen'));
    eye.firstChild.className = show ? 'mdi mdi-eye-off' : 'mdi mdi-eye';
  };
  setEye(false);
  eye.addEventListener('click', () => { setEye(input.type === 'password'); input.focus(); });
  input.addEventListener('input', () => { showError(''); sync(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  card.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
  ok.addEventListener('click', submit);
  dlg.addEventListener('cancel', (e) => e.preventDefault());
  dlg.addEventListener('close', () => {
    if (closed || dlg.open) return;
    try { dlg.showModal(); } catch { }
  });
  dlg.append(brand, card);
  host.append(dlg);
  sync();
  dlg.showModal();
  input.focus();

  return {
    result,
    element: dlg,
    destroy() { done(null, false); },
  };
}

export function askLogin(opts) {
  return createLoginScreen(document.body, opts).result;
}
