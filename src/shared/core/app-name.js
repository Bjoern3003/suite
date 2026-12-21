
export function pickText(raw, t, want = 'de-DE') {
  const tr = { ...t?.tr };
  if (raw && t?.lang && !tr[t.lang]) tr[t.lang] = raw;
  const w = String(want || 'de-DE').toLowerCase();
  const base = w.split('-')[0];
  const langs = Object.keys(tr).filter((l) => tr[l]);
  const hit = langs.find((l) => l.toLowerCase() === w)
    ?? langs.find((l) => l.toLowerCase() === `${base}-${base}`)
    ?? langs.find((l) => l.split('-')[0].toLowerCase() === base);
  if (hit) return tr[hit];
  if (raw) return raw;
  return langs.length ? tr[langs[0]] : raw ?? '';
}

export const appName = (a, want) => pickText(a?.name ?? '', { lang: a?.defaultLanguage, tr: a?.tr }, want);
