
import { isAppUrl, isExternalUrl } from '../../shared/desktop-kit/runtime.mjs';

export const TOOL_WINDOWS = Object.freeze(['editor', 'devices', 'virtual']);
export const WINDOW_NAMES = Object.freeze(['start', ...TOOL_WINDOWS]);
export const TOOL_PREFIX = Object.freeze({ editor: '/editor', devices: '/devices', virtual: '/virtual' });

export function windowUrl(name, origin) {
  if (name === 'start') return `${origin}/`;
  if (!TOOL_PREFIX[name]) throw new Error(`Unbekanntes Fenster: ${name}`);
  return `${origin}${TOOL_PREFIX[name]}/`;
}

export function windowOfUrl(url, origin) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.origin !== origin) return null;
  if (u.pathname === '/') return 'start';
  for (const [name, prefix] of Object.entries(TOOL_PREFIX)) if (u.pathname === prefix || u.pathname.startsWith(`${prefix}/`)) return name;
  return null;
}

export function decideNavigation({ url, origin, own, popup = false }) {
  if (!isAppUrl(url, origin)) return isExternalUrl(url) ? { action: 'external' } : { action: 'deny' };
  const target = windowOfUrl(url, origin);
  if (!target) return { action: 'deny' };
  if (target !== own) return { action: 'show', window: target };
  if (popup) return own === 'start' ? { action: 'show', window: 'start' } : { action: 'popup' };
  return { action: 'allow' };
}
