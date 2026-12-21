
export function attachmentHeader(name) {
  const ascii = String(name).replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const utf8 = encodeURIComponent(String(name)).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

export function fileNameFromHeader(value) {
  if (!value) return null;
  const ext = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(value);
  if (ext) {
    try { return decodeURIComponent(ext[1].trim()); } catch { }
  }
  const plain = /filename\s*=\s*"((?:[^"\\]|\\.)*)"|filename\s*=\s*([^;]+)/i.exec(value);
  return plain ? (plain[1] ?? plain[2]).replace(/\\(.)/g, '$1').trim() : null;
}
