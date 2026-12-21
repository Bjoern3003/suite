export const hex = (n, w) => n.toString(16).toUpperCase().padStart(w, '0');
export const hexText = (b) => [...b].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');

export const hexDigits = (text) => String(text ?? '').replace(/^\s*\$/, '').replace(/0x/gi, '').replace(/[^0-9a-fA-F]/g, '').toUpperCase();

export const hexGroup = (digits) => digits.replace(/(..)(?=.)/g, '$1 ');

export const hexCaretAt = (n) => n + Math.floor(Math.max(0, n - 1) / 2);

export function hexEdit(value, caret, max = Infinity) {
  const all = hexDigits(value);
  const limit = max * 2;
  const before = Math.min(hexDigits(String(value ?? '').slice(0, caret)).length, limit);
  const digits = all.slice(0, limit);
  return { text: hexGroup(digits), caret: hexCaretAt(Math.min(before, digits.length)), cut: all.length > digits.length };
}

export function hexBackspace(value, caret) {
  if (caret <= 0 || value[caret - 1] !== ' ') return null;
  const k = hexDigits(value.slice(0, caret)).length;
  const d = hexDigits(value);
  return { text: hexGroup(d.slice(0, k - 1) + d.slice(k)), caret: hexCaretAt(k - 1) };
}

export function hexDelete(value, caret) {
  if (value[caret] !== ' ') return null;
  const k = hexDigits(value.slice(0, caret)).length;
  const d = hexDigits(value);
  return { text: hexGroup(d.slice(0, k) + d.slice(k + 1)), caret: hexCaretAt(k) };
}

export const SERIAL_DIGITS = 12;

export const serialGroup = (digits) => (digits.length > 4 ? `${digits.slice(0, 4)}:${digits.slice(4)}` : digits);

export const serialCaretAt = (n) => (n > 4 ? n + 1 : n);

export function serialEdit(value, caret) {
  const all = hexDigits(value);
  const before = Math.min(hexDigits(String(value ?? '').slice(0, caret)).length, SERIAL_DIGITS);
  const digits = all.slice(0, SERIAL_DIGITS);
  return { text: serialGroup(digits), caret: serialCaretAt(Math.min(before, digits.length)), cut: all.length > digits.length };
}

export function serialBackspace(value, caret) {
  if (caret <= 0 || value[caret - 1] !== ':') return null;
  const k = hexDigits(value.slice(0, caret)).length;
  const d = hexDigits(value);
  return { text: serialGroup(d.slice(0, k - 1) + d.slice(k)), caret: serialCaretAt(k - 1) };
}

export function serialDelete(value, caret) {
  if (value[caret] !== ':') return null;
  const k = hexDigits(value.slice(0, caret)).length;
  const d = hexDigits(value);
  return { text: serialGroup(d.slice(0, k) + d.slice(k + 1)), caret: serialCaretAt(k) };
}

export function serialState(digits) {
  const count = digits.length;
  const status = count === 0 ? 'empty' : count < SERIAL_DIGITS ? 'short' : 'ok';
  const bytes = status === 'ok' ? Uint8Array.from({ length: 6 }, (_, i) => parseInt(digits.slice(i * 2, i * 2 + 2), 16)) : null;
  return { count, hex: status === 'ok' ? digits : null, bytes, status };
}

export function hexState(digits, { min = 1 } = {}) {
  const count = digits.length >> 1;
  const odd = (digits.length & 1) === 1;
  const status = odd ? 'odd' : count < min ? 'short' : 'ok';
  const bytes = status === 'ok' ? Uint8Array.from({ length: count }, (_, i) => parseInt(digits.slice(i * 2, i * 2 + 2), 16)) : null;
  return { count, odd, bytes, status };
}
