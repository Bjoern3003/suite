
export function parseRegQuery(text) {
  const out = [];
  let cur = null;
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    if (/^HKEY_|^HK[A-Z]{1,3}\\/.test(raw)) { cur = { key: raw.trim(), values: {} }; out.push(cur); continue; }
    const m = /^ {4}(.+?) {4}(REG_[A-Z_]+)(?: {4}(.*))?$/.exec(raw);
    if (m && cur) cur.values[m[1]] = { type: m[2], data: m[3] ?? '' };
  }
  return out;
}
