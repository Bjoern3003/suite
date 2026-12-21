import { el, NO_AUTOFILL } from './dom.js';
import { t, pt } from './i18n.js';
import { numberSpinner } from './number-spinner.js';
import { createDialogFrame } from './dialog-frame.js';

const DEFAULT_TUNNEL_USER = 2;
export const secureUserOk = (v) => /^\d{1,3}$/.test(String(v).trim()) && Number(v) >= 1 && Number(v) <= 127;

const ids = { n: 0 };

export function createSecureAccessDialog(host, { interfaceText = '', purpose = 'tunnel', wrong = false, keyring = null, keyringWrong = false, keyringNotice = null, onClose } = {}) {
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  const id = `secure-access-${++ids.n}`;
  const management = purpose === 'management';
  const frame = createDialogFrame({ kind: 'info', size: 'm', title: t('Zugang zur Secure-Schnittstelle'), icon: 'shield-lock-outline', className: 'keyring-dialog secure-access-dialog', enterSubmits: false, onCancel: () => done(null) });
  const dlg = frame.dialog;

  const userSpin = numberSpinner({ id: `${id}-user`, min: 1, max: 127, value: String(management ? 1 : DEFAULT_TUNNEL_USER), disabled: management, boxClass: 'secure-access-user', attrs: NO_AUTOFILL });
  const user = userSpin.input;
  const input = el('input', 'keyring-input secure-access-password', { id: `${id}-pw`, type: 'password', spellcheck: 'false', ...NO_AUTOFILL });
  const eye = el('button', 'keyring-eye', { type: 'button', tabindex: '-1', title: t('Passwort anzeigen'), 'aria-label': t('Passwort anzeigen'), 'aria-pressed': 'false' }, el('span', 'mdi mdi-eye-outline'));
  const field = el('div', 'keyring-field', {}, el('span', 'keyring-field-icon mdi mdi-lock-outline', { 'aria-hidden': 'true' }), input, eye);
  const code = el('input', 'form-input secure-access-code', { id: `${id}-code`, type: 'password', spellcheck: 'false', ...NO_AUTOFILL });

  const remember = keyring ? el('input', 'form-check', { id: `${id}-remember`, type: 'checkbox' }) : null;
  const damaged = !!(keyring && keyring.damaged);
  if (remember && damaged) remember.disabled = true;
  else if (remember && (keyringWrong || keyringNotice)) remember.checked = true;
  const kInput = keyring ? el('input', 'keyring-input secure-access-keyring-password', { id: `${id}-kpw`, type: 'password', spellcheck: 'false', ...NO_AUTOFILL }) : null;
  const kField = keyring ? el('div', 'secure-access-keyring-block', {}, el('label', 'keyring-label', { for: kInput.id, text: t('Passwort des Schlüsselbunds') }), el('div', 'keyring-field', {}, el('span', 'keyring-field-icon mdi mdi-lock-outline', { 'aria-hidden': 'true' }), kInput)) : null;
  const plainNote = keyring ? el('p', 'keyring-note secure-access-plain', { role: 'note', hidden: '', text: t('Ohne Passwort liegt der Schlüsselbund praktisch im Klartext auf der Platte.') }) : null;
  const showKeyringPassword = () => {
    if (kField) kField.hidden = !(remember.checked && keyring.locked);
    if (plainNote) plainNote.hidden = !(remember.checked && !keyring.protected && !damaged);
  };

  frame.body.append(
    ...(keyringNotice ? [el('p', 'keyring-note secure-access-wrong', { role: 'alert', text: keyringNotice })] : keyringWrong ? [el('p', 'keyring-note secure-access-wrong', { role: 'alert', text: t('Das Passwort des Schlüsselbunds ist falsch.') })] : []),
    ...(wrong ? [el('p', 'keyring-note secure-access-wrong', { role: 'alert', text: t('Passwort falsch – bitte Benutzer und Passwort prüfen.') })] : []),
    el('p', 'keyring-note', { text: t('Die Schnittstelle {interface} ist gesichert (KNX IP Secure), für sie ist kein Zugang bekannt. Die Angaben bleiben nur im Arbeitsspeicher und sind nach dem Neustart weg.', { interface: interfaceText }) }),
    ...(management ? [el('p', 'keyring-note', { text: t('Für die Geräteverwaltung der Schnittstelle gilt immer der Benutzer 1.') })] : []),
    el('label', 'keyring-label', { for: user.id, text: t('Benutzer') }),
    userSpin.element,
    el('label', 'keyring-label', { for: input.id, text: t('Passwort'), style: 'margin-top:12px' }),
    field,
    el('label', 'keyring-label', { for: code.id, text: t('Authentifizierungscode (optional)'), style: 'margin-top:12px' }),
    code,
    ...(remember ? [el('label', 'keyring-cert', { for: remember.id }, remember, el('span', '', { text: t('Im Schlüsselbund merken') })),
      ...(damaged ? [el('p', 'keyring-note', { text: t('Der Schlüsselbund ist beschädigt – in den Einstellungen neu beginnen.') })] : []), plainNote, kField] : []));
  showKeyringPassword();
  const ok = el('button', 'msg-btn is-primary', { type: 'button', text: pt('Zugang', 'Verbinden') });
  const cancel = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Abbrechen') });
  frame.setButtons([ok, cancel]);

  const check = () => { ok.disabled = !secureUserOk(user.value); };
  const done = (v) => {
    if (closed) return;
    closed = true;
    frame.close();
    onClose?.(v);
    resolve(v);
  };
  const submit = () => {
    if (ok.disabled) return;
    const mem = !!remember?.checked;
    done({ user: Number(user.value), password: input.value, authCode: code.value, remember: mem, ...(mem && keyring?.locked && { keyringPassword: kInput.value }) });
  };
  const enter = (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };

  user.addEventListener('input', check);
  for (const f of [user, input, code, kInput]) f?.addEventListener('keydown', enter);
  remember?.addEventListener('change', () => { showKeyringPassword(); if (!kField.hidden) kInput.focus(); });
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
  (keyringWrong && kField && !kField.hidden ? kInput : input).focus();

  return { result, element: dlg, destroy() { done(null); } };
}
