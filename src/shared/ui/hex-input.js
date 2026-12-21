import { el, NO_AUTOFILL } from './dom.js';
import { t, tn } from './i18n.js';
import { hexDigits, hexGroup, hexEdit, hexBackspace, hexDelete, hexState, hexText } from '../core/hex.js';

export function createHexInput({ length = null, min = null, max = null, value = null, inputClass = 'ui-input', ariaLabel = '', onChange = null, onEnter = null } = {}) {
  const hi = length ?? max;
  const lo = length ?? min ?? 1;
  const ac = new AbortController();
  const { signal } = ac;
  const input = el('input', `${inputClass} hex-input`.trim(), {
    type: 'text', spellcheck: 'false', ...NO_AUTOFILL,
    placeholder: length ? hexGroup('00'.repeat(length)) : t('z. B. 0C 1A'),
    ...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
  });
  if (hi) input.style.width = `calc(${Math.max(1, hi * 3 - 1)} * (1ch + .02em) + 14px)`;
  let cutNote = false;

  const state = () => hexState(hexDigits(input.value), { min: lo });
  function message() {
    const s = state();
    let text;
    if (s.odd) text = tn(s.count, 'Unvollständiges Oktett am Ende – 1 Oktett vollständig', 'Unvollständiges Oktett am Ende – {n} Oktette vollständig');
    else if (s.status === 'short' && (length || min)) text = tn(lo, '{have} von 1 Oktett', '{have} von {n} Oktetten', { have: s.count });
    else text = tn(s.count, '1 Oktett', '{n} Oktette');
    if (cutNote && hi) text += ` – ${tn(hi, 'auf 1 Oktett gekürzt', 'auf {n} Oktette gekürzt')}`;
    return text;
  }
  function refresh() {
    const bad = state().status !== 'ok' && input.value !== '';
    input.classList.toggle('is-invalid', bad);
    input.setAttribute('aria-invalid', bad ? 'true' : 'false');
    input.title = message();
  }
  function apply(text, caret) {
    input.value = text;
    input.setSelectionRange(caret, caret);
    refresh();
    onChange?.(state());
  }
  input.addEventListener('input', (e) => {
    const r = hexEdit(input.value, input.selectionStart ?? input.value.length, hi ?? Infinity);
    cutNote = r.cut && e.inputType !== 'insertText';
    apply(r.text, r.caret);
  }, { signal });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { onEnter?.(); return; }
    if ((e.key !== 'Backspace' && e.key !== 'Delete') || e.ctrlKey || e.metaKey || e.altKey || input.selectionStart !== input.selectionEnd) return;
    const r = (e.key === 'Backspace' ? hexBackspace : hexDelete)(input.value, input.selectionStart);
    if (!r) return;
    e.preventDefault();
    cutNote = false;
    apply(r.text, r.caret);
  }, { signal });

  function setValue(bytes) {
    const d = hexText(bytes ?? []).slice(0, (hi ?? Infinity) * 2);
    cutNote = false;
    input.value = hexGroup(d);
    refresh();
  }
  setValue(value);

  return {
    element: input,
    value: () => state().bytes,
    state,
    message: () => input.title,
    setValue(bytes) { setValue(bytes); onChange?.(state()); },
    focus: () => input.focus(),
    destroy() { ac.abort(); },
  };
}
