import { t } from '../../../shared/ui/i18n.js';

export function isChromium(nav = globalThis.navigator) {
  if (!nav) return true;
  const brands = nav.userAgentData?.brands;
  if (Array.isArray(brands) && brands.length) return brands.some((b) => /chromium/i.test(b?.brand ?? ''));
  const ua = String(nav.userAgent ?? '');
  return /\b(Chrome|Chromium|CriOS|Edg|EdgA|EdgiOS)\//.test(ua) && !/\bFirefox\//.test(ua);
}

export const WEB_SERIAL_HINT = () => t('Das Firmware-Update über Web Serial klappt nur mit Chrome zuverlässig.');
