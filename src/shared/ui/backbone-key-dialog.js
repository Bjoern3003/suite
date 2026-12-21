import { el, NO_AUTOFILL } from './dom.js';
import { t } from './i18n.js';
import { createDialogFrame } from './dialog-frame.js';
import { createHexInput } from './hex-input.js';

export function parseBackboneKey(text) {
  const s = String(text ?? '').replace(/[\s:-]/g, '');
  return /^[0-9a-f]{32}$/i.test(s) ? s.toLowerCase() : null;
}

export function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const ids = { n: 0 };

export function createBackboneKeyDialog(host, { cardText = '', keyring = null, problem = null, onSubmit, onClose } = {}) {
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  let busy = false;
  let picked = null;
  const id = `backbone-key-${++ids.n}`;
  const frame = createDialogFrame({ kind: 'info', size: 'm', title: t('Backbone Key'), icon: 'shield-lock-outline', className: 'keyring-dialog backbone-key-dialog', enterSubmits: false, onCancel: () => done(null) });
  const dlg = frame.dialog;

  const note = el('p', 'keyring-note secure-access-wrong', { role: 'alert', hidden: '' });
  const hex = createHexInput({ length: 16, inputClass: 'form-input backbone-key-input' });
  const key = hex.element;
  key.id = `${id}-key`;
  const fileInput = el('input', '', { type: 'file', accept: '.knxkeys', hidden: '' });
  const fileBtn = el('button', 'msg-btn', { type: 'button', text: t('.knxkeys laden …') });
  const fileName = el('span', 'backbone-key-file-name');
  const fileClear = el('button', 'msg-btn', { type: 'button', hidden: '', title: t('Datei entfernen'), 'aria-label': t('Datei entfernen') }, el('span', 'mdi mdi-close'));
  const fileRow = el('div', 'backbone-key-file', {}, fileBtn, fileName, fileClear, fileInput);
  const filePw = el('input', 'keyring-input backbone-key-file-password', { id: `${id}-fpw`, type: 'password', spellcheck: 'false', ...NO_AUTOFILL });
  const filePwBlock = el('div', 'secure-access-keyring-block', { hidden: '' }, el('label', 'keyring-label', { for: filePw.id, text: t('Passwort der Datei') }),
    el('div', 'keyring-field', {}, el('span', 'keyring-field-icon mdi mdi-lock-outline', { 'aria-hidden': 'true' }), filePw));

  const remember = keyring ? el('input', 'form-check', { id: `${id}-remember`, type: 'checkbox' }) : null;
  const damaged = !!(keyring && keyring.damaged);
  if (remember && damaged) remember.disabled = true;
  const kInput = keyring ? el('input', 'keyring-input secure-access-keyring-password', { id: `${id}-kpw`, type: 'password', spellcheck: 'false', ...NO_AUTOFILL }) : null;
  const kField = keyring ? el('div', 'secure-access-keyring-block', {}, el('label', 'keyring-label', { for: kInput.id, text: t('Passwort des Schlüsselbunds') }), el('div', 'keyring-field', {}, el('span', 'keyring-field-icon mdi mdi-lock-outline', { 'aria-hidden': 'true' }), kInput)) : null;
  const plainNote = keyring ? el('p', 'keyring-note secure-access-plain', { role: 'note', hidden: '', text: t('Ohne Passwort liegt der Schlüsselbund praktisch im Klartext auf der Platte.') }) : null;
  const showKeyringPassword = () => {
    if (kField) kField.hidden = !(remember.checked && keyring.locked);
    if (plainNote) plainNote.hidden = !(remember.checked && !keyring.protected && !damaged);
  };

  frame.body.append(
    note,
    el('p', 'keyring-note', { text: t('Die Suche meldet gesichertes Routing (KNX IP Secure) an der Netzwerkkarte {card}, der Editor hat aber keinen Backbone Key. Er steht im Projekt, in einer .knxkeys der ETS6 oder wird von Hand eingegeben. Die Angabe bleibt nur im Arbeitsspeicher und ist nach dem Neustart weg.', { card: cardText }) }),
    el('label', 'keyring-label', { for: key.id, text: t('Backbone Key (32 Hex-Zeichen)') }),
    key,
    el('p', 'keyring-note', { text: t('oder'), style: 'margin:12px 0 0' }),
    fileRow,
    filePwBlock,
    ...(remember ? [el('label', 'keyring-cert', { for: remember.id }, remember, el('span', '', { text: t('Im Schlüsselbund merken') })),
      ...(damaged ? [el('p', 'keyring-note', { text: t('Der Schlüsselbund ist beschädigt – in den Einstellungen neu beginnen.') })] : []), plainNote, kField] : []));
  showKeyringPassword();
  const ok = el('button', 'msg-btn is-primary', { type: 'button', text: t('Übernehmen') });
  const cancel = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Abbrechen') });
  frame.setButtons([ok, cancel]);

  const showNote = (text) => { note.textContent = text ?? ''; note.hidden = !text; };
  showNote(problem);
  const check = () => { ok.disabled = busy || !(picked || parseBackboneKey(key.value)); };
  const done = (v) => {
    if (closed) return;
    closed = true;
    hex.destroy();
    frame.close();
    onClose?.(v);
    resolve(v);
  };
  const setPicked = (p) => {
    picked = p;
    fileName.textContent = p ? p.name : '';
    fileClear.hidden = !p;
    filePwBlock.hidden = !p;
    key.disabled = !!p;
    if (p) hex.setValue([]);
    check();
  };
  const submit = async () => {
    if (ok.disabled) return;
    const mem = !!remember?.checked && !damaged;
    const values = { ...(picked ? { knxkeys: picked.base64, password: filePw.value } : { key: parseBackboneKey(key.value) }), remember: mem, ...(mem && keyring?.locked && { keyringPassword: kInput.value }) };
    busy = true;
    check();
    showNote('');
    let failure = null;
    try { failure = await onSubmit?.(values) ?? null; } catch (e) { failure = String(e?.message ?? e); }
    busy = false;
    if (closed) return;
    if (failure) { showNote(failure); check(); return; }
    done(true);
  };
  const enter = (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } };

  key.addEventListener('input', check);
  for (const f of [key, filePw, kInput]) f?.addEventListener('keydown', enter);
  remember?.addEventListener('change', () => { showKeyringPassword(); if (!kField.hidden) kInput.focus(); });
  fileBtn.addEventListener('click', () => fileInput.click());
  fileClear.addEventListener('click', () => { setPicked(null); key.focus(); });
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (!f) return;
    try { setPicked({ name: f.name, base64: toBase64(await f.arrayBuffer()) }); filePw.focus(); } catch { showNote(t('Die Datei konnte nicht gelesen werden.')); }
  });
  ok.addEventListener('click', submit);
  cancel.addEventListener('click', () => done(null));
  check();
  frame.open(host);
  key.focus();

  return { result, element: dlg, destroy() { done(null); } };
}
