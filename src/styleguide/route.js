import { BEREICH_KEYS } from './bereiche.js';

export const DPT_SEITE = 'dpt-alle';

export function parseRoute(hash = '') {
  const h = String(hash).replace(/^#/, '');
  const [, first, second] = /^\/([^/]*)(?:\/([^/]*))?/.exec(h) ?? [];
  if (first === DPT_SEITE) return { page: DPT_SEITE };
  if (BEREICH_KEYS.includes(first)) return { page: 'bereich', bereich: first, abschnitt: second ? decodeURIComponent(second) : null };
  return { page: 'start' };
}

export const hashOf = (bereich, abschnitt) => `#/${bereich}${abschnitt ? `/${abschnitt}` : ''}`;
export const gleicheSeite = (a, b) => a.page === b.page && (a.bereich ?? '') === (b.bereich ?? '');
