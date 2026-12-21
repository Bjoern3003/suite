import { el, NO_AUTOFILL, keepDefaultEditable } from './dom.js';
import { t } from './i18n.js';
import { uiSelect, labelSelect } from './ui-select.js';
import { createDialogFrame, kindFromIcon } from './dialog-frame.js';
import { createStrengthBar } from './password-strength-bar.js';
import { createSerialInput } from './serial-input.js';
import { createHexInput } from './hex-input.js';
import { hexDigits, hexGroup } from '../core/hex.js';

const ids = { n: 0 };

export function createFormDialog(host, { title = '', icon, kind = null, size = 'm', fields = [], okLabel = t('OK'), cancelLabel = t('Abbrechen'), validate, note, error: initialError = '', test = null, dismissable = true, onClose, text = '', choices = null, safeCancel = false, onSubmit = null } = {}) {
  const symbol = icon ?? (choices ? '' : 'pencil-outline');
  let props = { title, icon: symbol, fields, okLabel, cancelLabel, validate, note, dismissable, onClose, text, choices, onSubmit };
  let busy = false;
  let startError = initialError;
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;

  const fallbackKind = choices ? (choices.some((c) => c.danger) ? 'danger' : 'question') : 'info';
  const dangerous = !!choices?.some((c) => c.danger);
  const frame = createDialogFrame({
    kind: kind ?? (dangerous ? 'danger' : symbol ? kindFromIcon(symbol, fallbackKind) : fallbackKind), size, title, icon: symbol, text: !!choices, closable: dismissable,
    className: 'form-dialog' + (choices ? ' is-choice' : ''), enterSubmits: false,
    onCancel: () => { if (props.dismissable && !busy) done(null); },
  });
  const dlg = frame.dialog;
  const list = el('div', 'form-fields');
  const error = el('div', 'form-error', { role: 'alert' });
  const noteEl = el('div', 'form-note');
  const textEl = el('p', 'form-text', { text });
  textEl.hidden = !text;
  const testBtn = test ? el('button', 'msg-btn form-test-btn', { type: 'button', 'data-action': 'form-test', text: test.label }) : null;
  const testOut = test ? el('span', 'form-test-result', { role: 'status', 'data-state': '' }) : null;
  const testRow = test ? el('div', 'form-test', {}, testBtn, testOut) : null;
  let testing = false;
  const setTest = (state, text) => { testOut.textContent = text; testOut.dataset.state = state; };
  frame.body.append(el('div', 'form-main', {}, textEl, list, noteEl, ...(testRow ? [testRow] : []), error));
  const ok = el('button', 'msg-btn' + (safeCancel ? '' : ' is-primary'), { type: 'button', text: okLabel });
  const cancel = el('button', 'msg-btn is-cancel' + (safeCancel ? ' is-primary' : ''), { type: 'button', text: cancelLabel });
  const choiceButtons = choices ? choices.map((c, i) => el('button', 'msg-btn' + (c.primary ? ' is-primary' : '') + (c.danger ? ' is-danger' : '') + (i === choices.length - 1 && choices.length > 1 && (c.value === null || c.value === false) ? ' is-cancel' : ''), { type: 'button', text: c.label, 'data-choice': String(c.value) })) : null;
  frame.setButtons(choiceButtons ?? (dismissable ? [ok, cancel] : [ok]));
  const inputs = new Map();

  const values = () => Object.fromEntries([...inputs].map(([k, inp]) => [k, inp.type === 'checkbox' ? inp.checked : inp.value]));
  function check() {
    const v = values();
    const missing = props.fields.find((f) => f.required && f.type !== 'checkbox' && f.type !== 'select' && !String(v[f.key] ?? '').trim());
    const msg = missing ? t('{label} fehlt.', { label: missing.label }) : (props.validate?.(v) || '');
    error.textContent = msg && !missing ? msg : startError;
    const n = typeof props.note === 'function' ? props.note(v) : props.note;
    const nt = typeof n === 'string' ? n : n?.text ?? '';
    noteEl.textContent = nt;
    noteEl.hidden = !nt;
    noteEl.classList.toggle('is-warning', !!n?.warn);
    for (const f of props.fields) if (typeof f.placeholder === 'function') { const inp = inputs.get(f.key); if (inp) inp.placeholder = f.placeholder(v) ?? ''; }
    ok.disabled = !!msg;
    if (testBtn) testBtn.disabled = !!msg || testing;
    return !msg;
  }
  const done = (v) => {
    if (closed) return;
    closed = true;
    frame.close();
    props.onClose?.(v);
    resolve(v);
  };
  function setBusy(on) {
    busy = on;
    for (const inp of inputs.values()) inp.disabled = on || !!props.fields.find((f) => inp.dataset.key === f.key)?.disabled;
    ok.disabled = on; cancel.disabled = on;
    ok.classList.toggle('is-busy', on);
    if (on) { ok.setAttribute('aria-busy', 'true'); ok.append(el('span', 'msg-btn-spin mdi mdi-loading mdi-spin', { 'aria-hidden': 'true' })); } else { ok.removeAttribute('aria-busy'); ok.querySelector('.msg-btn-spin')?.remove(); }
  }
  async function submit() {
    if (busy || !check()) return;
    if (!props.onSubmit) { done(values()); return; }
    setBusy(true);
    let r;
    try { r = await props.onSubmit(values()); } catch (e) { r = String(e?.message ?? e) || t('Fehler'); }
    if (closed) return;
    if (r === false) { setBusy(false); check(); return; }
    if (!r) { done(values()); return; }
    setBusy(false);
    startError = String(r);
    check();
    inputs.values().next().value?.focus?.();
  }
  testBtn?.addEventListener('click', async () => {
    if (testing || !check()) return;
    testing = true;
    testBtn.disabled = true;
    setTest('busy', t('Teste …'));
    try { const r = await test.run(values()); if (!closed) setTest(r?.ok ? 'ok' : r?.neutral ? '' : 'error', r?.text ?? ''); } catch (e) { if (!closed) setTest('error', String(e?.message ?? e)); }
    testing = false;
    if (!closed) check();
  });

  const row = (f, cls, ...kids) => el('div', cls + (f.disabled ? ' is-disabled' : ''), f.title ? { title: f.title } : {}, ...kids);
  function renderFields() {
    inputs.clear();
    list.replaceChildren(...props.fields.map((f) => {
      const id = `form-field-${++ids.n}`;
      if (f.type === 'checkbox') {
        const box = el('input', 'form-check', { id, type: 'checkbox' });
        box.checked = !!f.value;
        box.disabled = !!f.disabled;
        box.dataset.key = f.key;
        box.addEventListener('change', () => { startError = ''; if (testOut) setTest('', ''); check(); });
        box.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (!safeCancel) submit(); } });
        inputs.set(f.key, box);
        return row(f, 'form-field form-field--check', box, el('label', 'form-label', { for: id, text: f.label }));
      }
      if (f.type === 'select') {
        const sel = uiSelect('ui-select form-select', { id }, f.options ?? [], { search: f.search });
        sel.value = f.value ?? f.options?.[0]?.value ?? '';
        sel.dataset.key = f.key;
        sel.addEventListener('change', () => { startError = ''; if (testOut) setTest('', ''); check(); });
        inputs.set(f.key, sel);
        const lab = el('label', 'form-label', { for: id, text: f.label });
        sel.disabled = !!f.disabled;
        labelSelect(lab, sel);
        return row(f, 'form-field', lab, sel);
      }
      const sn = f.serial && !f.multiline ? createSerialInput({ inputClass: 'form-input', fitWidth: false }) : null;
      if (sn) sn.element.id = id;
      const hx = !sn && f.hex && !f.multiline ? createHexInput({ length: f.hex, inputClass: 'form-input' }) : null;
      if (hx) hx.element.id = id;
      const inp = sn ? sn.element : hx ? hx.element : f.multiline
        ? el('textarea', 'form-input is-multiline', { id, rows: '4', spellcheck: 'false', ...NO_AUTOFILL })
        : el('input', 'form-input', { id, type: f.type === 'password' ? 'password' : 'text', spellcheck: 'false', ...NO_AUTOFILL });
      inp.value = hx ? hexGroup(hexDigits(f.value ?? '').slice(0, f.hex * 2)) : f.value ?? '';
      if (f.maxLength) inp.maxLength = f.maxLength;
      if (!hx && typeof f.placeholder === 'string' && f.placeholder) inp.placeholder = f.placeholder;
      if (f.editDefault && !hx && !f.multiline && typeof f.placeholder === 'string' && f.placeholder) keepDefaultEditable(inp, f.placeholder);
      inp.dataset.key = f.key;
      if (f.disabled) inp.disabled = true;
      if (f.readOnly) { inp.readOnly = true; inp.classList.add('is-readonly'); }
      inp.addEventListener('input', () => { startError = ''; if (testOut) setTest('', ''); check(); });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !f.multiline) { e.preventDefault(); if (!safeCancel) submit(); }
      });
      inputs.set(f.key, inp);
      const field = row(f, 'form-field', el('label', 'form-label', { for: id, text: f.label }), inp);
      if (f.strength && f.type === 'password') field.append(createStrengthBar(inp, { label: false }));
      return field;
    }));
    check();
  }

  renderFields();
  choiceButtons?.forEach((b, i) => b.addEventListener('click', () => done(choices[i].value)));
  ok.addEventListener('click', submit);
  cancel.addEventListener('click', () => { if (props.dismissable) done(null); });
  frame.open(host);
  const first = (safeCancel && dismissable && !choices ? cancel : null) ?? inputs.values().next().value ?? choiceButtons?.find((b) => b.classList.contains('is-primary')) ?? choiceButtons?.[0];
  first?.focus();
  first?.select?.();

  return {
    result,
    element: dlg,
    update(next = {}) {
      if (closed) return;
      props = { ...props, ...next };
      if ('title' in next) frame.setTitle(props.title);
      if ('text' in next) { textEl.textContent = props.text; textEl.hidden = !props.text; }
      if ('okLabel' in next) ok.textContent = props.okLabel;
      if ('cancelLabel' in next) cancel.textContent = props.cancelLabel;
      if ('fields' in next) renderFields(); else check();
    },
    destroy() { done(null); },
  };
}

export function askForm(opts) {
  return createFormDialog(document.body, opts).result;
}
