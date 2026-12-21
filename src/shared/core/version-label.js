export function versionLabel(t, { version = null, hash = null } = {}) {
  if (version) return String(version);
  return hash ? `${t('Entwicklerversion')} (${hash})` : t('Entwicklerversion');
}

export const productTitle = (t, name, about) => `${name} – ${versionLabel(t, about ?? {})}`;
