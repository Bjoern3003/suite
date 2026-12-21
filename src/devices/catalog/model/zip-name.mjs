const VERSION_END = /^(.*?)[-_ ]v?(\d+(?:\.\d+)+(?:[-+][A-Za-z0-9.]+)?)$/;

function isBaseName(prefix, base) {
  const b = String(base ?? '');
  if (!b) return false;
  const dash = b.indexOf('-');
  return prefix === b || prefix.endsWith('-' + b) || (dash > 0 && prefix === b.slice(dash + 1));
}

export function zipParts(name, base = null) {
  const stem = String(name ?? '').replace(/\.zip$/i, '');
  const m = VERSION_END.exec(stem);
  if (!m || !m[1]) return null;
  const prefix = m[1];
  const version = m[2];
  if (isBaseName(prefix, base)) return { app: prefix, variant: null, version };
  const i = prefix.lastIndexOf('-');
  if (i > 0 && i < prefix.length - 1) return { app: prefix.slice(0, i), variant: prefix.slice(i + 1), version };
  return { app: prefix, variant: null, version };
}

export const zipVariant = (name, base = null) => zipParts(name, base)?.variant ?? null;

export function zipTitle(parts) {
  if (!parts) return '';
  return `${parts.app} ${parts.version}${parts.variant && parts.variant.toLowerCase() !== 'release' ? ` (${parts.variant})` : ''}`;
}
