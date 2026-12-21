
const APP_RE = /^(M-[0-9A-F]{4})_A-([0-9A-F]{4})-([0-9A-F]{2})-([0-9A-F]{4})(?:-O[0-9A-F]{4})?$/i;
export function parseAppProgramId(id) {
  const m = APP_RE.exec(String(id ?? '').trim());
  return m ? { manufacturer: m[1].toUpperCase(), number: m[2].toUpperCase(), version: m[3].toUpperCase(), hash: m[4].toUpperCase() } : null;
}
export function appProgramKey(id) {
  const p = parseAppProgramId(id);
  return p ? `${p.manufacturer}_${p.number}_${p.version}` : null;
}

const HELP_TYPES = { chm: 'application/vnd.ms-htmlhelp', pdf: 'application/pdf' };
export const helpType = (name) => HELP_TYPES[/\.([a-z0-9]+)$/i.exec(String(name ?? ''))?.[1]?.toLowerCase()] ?? 'application/octet-stream';

export function etsAppMatches(meta, appId) {
  const key = appProgramKey(appId);
  return !!key && (meta?.applications ?? []).some((a) => `${a.manufacturer}_${a.number}_${a.version}` === key);
}

function pickLang(keys, lang) {
  const want = String(lang ?? '').toLowerCase();
  const base = want.split('-')[0];
  return keys.find((k) => k.toLowerCase() === want) ?? keys.find((k) => k.toLowerCase().split('-')[0] === base)
    ?? keys.find((k) => k.toLowerCase() === 'en-us') ?? keys.find((k) => k.toLowerCase().startsWith('en')) ?? keys[0] ?? null;
}
export function etsAppName(meta, lang) {
  const names = meta?.names ?? {};
  const k = pickLang(Object.keys(names), lang);
  return k ? names[k] : meta?.appId ?? '';
}
export function etsAppPublic(entry) {
  if (!entry || typeof entry !== 'object') return entry;
  const { iconData: _icon, raw: _raw, stored: _stored, ...rest } = entry;
  return rest;
}
