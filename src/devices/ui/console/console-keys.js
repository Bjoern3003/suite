export function keyData(e) {
  if (!e || e.isComposing || e.metaKey) return null;
  const { key } = e;
  const plain = !e.ctrlKey && !e.altKey;
  if (key === 'Enter') return plain ? '\r\n' : null;
  if (key === 'Backspace') return plain ? '\b' : null;
  if (typeof key !== 'string' || key.length !== 1 || key < ' ' || key > '~') return null;
  if (plain) return key;
  if (e.ctrlKey && e.altKey && !/[A-Za-z0-9]/.test(key)) return key;
  return null;
}
