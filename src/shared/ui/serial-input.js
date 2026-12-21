import { el, NO_AUTOFILL } from './dom.js';
import { t } from './i18n.js';
import { hexDigits, hexText, serialGroup, serialEdit, serialBackspace, serialDelete, serialState, SERIAL_DIGITS } from '../core/hex.js';

export function createSerialInput({ value = null, inputClass = 'ui-input', ariaLabel = '', fitWidth = true, onChange = null, onEnter = null } = {}) {
  const ac = new AbortController();
  const { signal } = ac;
  const input = el('input', `${inputClass} serial-input`.trim(), {
    type: 'text', spellcheck: 'false', ...NO_AUTOFILL, placeholder: '0000:00000000',
    ...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
  });
  if (fitWidth) input.style.width = 'calc(13 * (1ch + .02em) + 14px)';

  const state = () => serialState(hexDigits(input.value));
  const message = () => {
    const s = state();
    return s.status === 'short' ? t('Die Seriennummer ist unvollständig: {have} von 12 Ziffern (4 Ziffern Hersteller, Doppelpunkt, 8 Ziffern Nummer).', { have: s.count }) : '';
  };
  function refresh() {
    const bad = state().status === 'short';
    input.classList.toggle('is-invalid', bad);
    if (bad) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    const m = message();
    if (m) input.title = m; else input.removeAttribute('title');
  }
  function apply(text, caret) {
    input.value = text;
    input.setSelectionRange(caret, caret);
    refresh();
    onChange?.(state());
  }
  input.addEventListener('input', () => { const r = serialEdit(input.value, input.selectionStart ?? input.value.length); apply(r.text, r.caret); }, { signal });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { onEnter?.(); return; }
    if ((e.key !== 'Backspace' && e.key !== 'Delete') || e.ctrlKey || e.metaKey || e.altKey || input.selectionStart !== input.selectionEnd) return;
    const r = (e.key === 'Backspace' ? serialBackspace : serialDelete)(input.value, input.selectionStart);
    if (!r) return;
    e.preventDefault();
    apply(r.text, r.caret);
  }, { signal });

  function setValue(v) {
    const d = (typeof v === 'string' ? hexDigits(v) : hexText(v ?? [])).slice(0, SERIAL_DIGITS);
    input.value = serialGroup(d);
    refresh();
  }
  setValue(value);

  return {
    element: input,
    value: () => state().bytes,
    hex: () => { const s = state(); return s.status === 'empty' ? '' : s.hex; },
    state,
    message,
    setValue(v) { setValue(v); onChange?.(state()); },
    focus: () => input.focus(),
    destroy() { ac.abort(); },
  };
}
