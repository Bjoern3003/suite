export const MAX_KEYS = 256;
const ALLOWED = /^[\r\n\b\x20-\x7e]+$/;

export function checkKeys(data) {
  if (typeof data !== 'string' || data.length > MAX_KEYS || !ALLOWED.test(data)) return { ok: false };
  return { ok: true, data };
}

export function pasteKeys(text) {
  if (typeof text !== 'string') return '';
  const out = text.replace(/\r\n|\r|\n/g, '\n').replace(/[^\n\x20-\x7e]/g, '').replace(/\n/g, '\r\n');
  return out.slice(0, MAX_KEYS).replace(/\r$/, '');
}
