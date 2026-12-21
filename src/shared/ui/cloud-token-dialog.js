import { el, NO_AUTOFILL } from './dom.js';
import { t } from './i18n.js';
import { createDialogFrame } from './dialog-frame.js';

const ids = { n: 0 };

export function createCloudTokenDialog(host, { deviceText = '', rejected = false, onSubmit, onClose } = {}) {
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  let busy = false;
  const id = `cloud-token-${++ids.n}`;
  const frame = createDialogFrame({ kind: 'info', size: 'm', title: t('Zugangs-Token für {device} (KNX Cloud Connect)', { device: deviceText }), icon: 'cloud-lock-outline', className: 'keyring-dialog cloud-token-dialog', enterSubmits: false, onCancel: () => done(null) });
  const dlg = frame.dialog;

  const note = el('p', 'keyring-note secure-access-wrong', { role: 'alert', hidden: '' });
  const input = el('input', 'keyring-input cloud-token-input', { id: `${id}-token`, type: 'password', spellcheck: 'false', ...NO_AUTOFILL });
  const eye = el('button', 'keyring-eye', { type: 'button', tabindex: '-1', title: t('Passwort anzeigen'), 'aria-label': t('Passwort anzeigen'), 'aria-pressed': 'false' }, el('span', 'mdi mdi-eye-outline'));
  const field = el('div', 'keyring-field', {}, el('span', 'keyring-field-icon mdi mdi-lock-outline', { 'aria-hidden': 'true' }), input, eye);
  frame.body.append(
    note,
    ...(rejected ? [el('p', 'keyring-note secure-access-wrong cloud-token-rejected', { role: 'alert', text: t('Das bisherige Token wurde abgelehnt – abgelaufen, falsch oder das Gerät ist nicht mit der KNX Cloud verbunden.') })] : []),
    el('p', 'keyring-note', { text: t('Das Gerät verlangt für den Zugriff über die KNX Cloud ein Zugangs-Token. Das Token wird nur bis zum Neustart des Editors im Arbeitsspeicher gehalten, nie gespeichert.') }),
    el('label', 'keyring-label', { for: input.id, text: t('Zugangs-Token') }),
    field);
  const ok = el('button', 'msg-btn is-primary', { type: 'button', text: t('OK') });
  const cancel = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Abbrechen') });
  frame.setButtons([ok, cancel]);

  const showNote = (text) => { note.textContent = text ?? ''; note.hidden = !text; };
  const check = () => { ok.disabled = busy || input.value.trim() === ''; };
  const done = (v) => {
    if (closed) return;
    closed = true;
    input.value = '';
    frame.close();
    onClose?.(v);
    resolve(v);
  };
  const submit = async () => {
    if (ok.disabled) return;
    busy = true;
    check();
    showNote('');
    let failure = null;
    try { failure = await onSubmit?.(input.value.trim()) ?? null; } catch (e) { failure = String(e?.message ?? e); }
    busy = false;
    if (closed) return;
    if (failure) { showNote(failure); check(); input.focus(); return; }
    done(true);
  };

  input.addEventListener('input', check);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  eye.addEventListener('click', () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    eye.setAttribute('aria-pressed', String(show));
    const label = show ? t('Passwort verbergen') : t('Passwort anzeigen');
    eye.title = label;
    eye.setAttribute('aria-label', label);
    eye.firstChild.className = `mdi ${show ? 'mdi-eye-off-outline' : 'mdi-eye-outline'}`;
    input.focus();
  });
  ok.addEventListener('click', submit);
  cancel.addEventListener('click', () => done(null));
  check();
  frame.open(host);
  input.focus();

  return { result, element: dlg, destroy() { done(null); } };
}
