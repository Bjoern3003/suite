
export function usbError(code, detail = '') {
  return Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code, detail });
}

export function failureReason(e) {
  if (typeof e?.code === 'string' && e.code) return e.code;
  return (String(e?.message ?? e ?? '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? 'error').slice(0, 200);
}
