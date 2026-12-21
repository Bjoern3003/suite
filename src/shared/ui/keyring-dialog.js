import { el, NO_AUTOFILL } from './dom.js';
import { t } from './i18n.js';
import { createDialogFrame } from './dialog-frame.js';

export const keyringPasswordOk = (pw) => typeof pw === 'string' && pw.length >= 1;

const ids = { n: 0 };

export function createKeyringDialog(host, { withCertificates = false, withCurrent = false, password: passwordStart = '', error: errorStart = '', onClose } = {}) {
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  const id = `keyring-${++ids.n}`;
  const frame = createDialogFrame({ kind: 'info', size: 'm', title: t('Schlüsselbund mit Passwort schützen'), icon: 'lock-outline', className: 'keyring-dialog', enterSubmits: false, onCancel: () => done(null) });
  const dlg = frame.dialog;
  const makeField = (fieldId, name, value) => {
    const inp = el('input', 'keyring-input', { id: fieldId, type: 'password', 'data-field': name, spellcheck: 'false', ...NO_AUTOFILL });
    inp.value = value;
    const eyeBtn = el('button', 'keyring-eye', { type: 'button', tabindex: '-1', title: t('Passwort anzeigen'), 'aria-label': t('Passwort anzeigen'), 'aria-pressed': 'false' }, el('span', 'mdi mdi-eye-outline'));
    eyeBtn.addEventListener('click', () => {
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      eyeBtn.setAttribute('aria-pressed', String(show));
      const label = show ? t('Passwort verbergen') : t('Passwort anzeigen');
      eyeBtn.title = label;
      eyeBtn.setAttribute('aria-label', label);
      eyeBtn.firstChild.className = `mdi ${show ? 'mdi-eye-off-outline' : 'mdi-eye-outline'}`;
      inp.focus();
    });
    return { inp, box: el('div', 'keyring-field', {}, el('span', 'keyring-field-icon mdi mdi-lock-outline', { 'aria-hidden': 'true' }), inp, eyeBtn) };
  };
  const main = makeField(id, 'password', passwordStart);
  const input = main.inp;
  const errorEl = el('div', 'form-error', { role: 'alert', text: errorStart });
  const certId = `${id}-cert`;
  const cert = withCertificates ? el('input', 'form-check', { id: certId, type: 'checkbox' }) : null;
  frame.body.append(
    el('p', 'keyring-note', { text: t('Die exportierte Datei wird mit diesem Passwort verschlüsselt.') }),
    el('label', 'keyring-label', { for: id, text: withCurrent ? t('Passwort des Schlüsselbunds') : t('Passwort') }),
    main.box,
    ...(withCurrent ? [errorEl] : []),
    ...(cert ? [el('label', 'keyring-cert', { for: certId }, cert, el('span', '', { text: t('Gerätezertifikate (FDSK) mitexportieren') }))] : []));
  const ok = el('button', 'msg-btn is-primary', { type: 'button', text: t('OK') });
  const cancel = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Abbrechen') });
  frame.setButtons([ok, cancel]);

  const check = () => { ok.disabled = !keyringPasswordOk(input.value); };
  const done = (v) => {
    if (closed) return;
    closed = true;
    frame.close();
    onClose?.(v);
    resolve(v);
  };
  const submit = () => { if (!ok.disabled) done({ password: input.value, withCertificates: !!cert?.checked}); };

  input.addEventListener('input', () => { errorEl.textContent = ''; check(); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  ok.addEventListener('click', submit);
  cancel.addEventListener('click', () => done(null));
  check();
  frame.open(host);
  input.focus();

  return { result, element: dlg, destroy() { done(null); } };
}
