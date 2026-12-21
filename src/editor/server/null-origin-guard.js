import { createI18n, uiLangOfHeaders, N_ } from '../../shared/core/i18n.js';
import { isOnlineCapCall } from './online-cap-path.js';
import { isApiTarget } from './request-target.js';

export const NULL_ORIGIN_EXCEPTIONS = [isOnlineCapCall];

export const isNullOrigin = (origin) => typeof origin === 'string' && origin.trim().toLowerCase() === 'null';
export const isCrossSite = (site) => typeof site === 'string' && site.trim().toLowerCase() === 'cross-site';

export function createNullOriginGuard({ exceptions = NULL_ORIGIN_EXCEPTIONS } = {}) {
  return (req, res, next) => {
    if (!(isNullOrigin(req.headers.origin) || isCrossSite(req.headers['sec-fetch-site'])) || !isApiTarget(req) || exceptions.some((e) => (typeof e === 'function' ? e(req) : e.test(req.originalUrl)))) return next();
    const { t } = createI18n(uiLangOfHeaders((h) => req.get(h)));
    res.status(403).json({ error: t(N_('Anfragen mit Origin „null“ oder fremder Herkunft (z. B. aus der Skript-Sandbox) sind an der API nicht zulässig.')), code: 'forbiddenOrigin' });
  };
}
