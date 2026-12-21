export function decodeWarnings(header) {
  if (!header) return [];
  try {
    const bin = atob(String(header).replace(/-/g, '+').replace(/_/g, '/'));
    const list = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    return Array.isArray(list) ? list.map(String) : [];
  } catch { return []; }
}
