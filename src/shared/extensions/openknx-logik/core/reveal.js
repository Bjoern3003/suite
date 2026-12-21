import { N_ } from '../../../core/i18n.js';
import { channelInOperation } from './present.js';

export const NOT_IN_OPERATION = N_('Kanal ist nicht in Betrieb');
const NAME_RE = /^LOG_f(\d{1,3})[A-Z]/;
const MAX_CHANNEL = 99;

export function channelOfNames(names) {
  if (!Array.isArray(names)) return null;
  for (let i = names.length - 1; i >= 0; i--) {
    const m = NAME_RE.exec(typeof names[i] === 'string' ? names[i] : '');
    if (!m) continue;
    const c = Number(m[1]);
    return c >= 1 && c <= MAX_CHANNEL ? c : null;
  }
  return null;
}

export function revealTarget(model, values, place) {
  const c = channelOfNames(place?.names);
  if (c === null) return null;
  if (!model) return { target: { channel: c } };
  return channelInOperation(model, values ?? {}, c) ? { target: { channel: c } } : { blocked: NOT_IN_OPERATION };
}
