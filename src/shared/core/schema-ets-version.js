import { format, N_ } from './i18n.js';

const ETS_VERSIONS = Object.freeze({ 12: { v: '5.4', upTo: true }, 13: { v: '5.5' }, 14: { v: '5.6' }, 20: { v: '5.7' }, 21: { v: '6.0' }, 22: { v: '6.1' }, 23: { v: '6.2', from: true } });
export function etsVersionText(schema, tr = format) {
  const e = ETS_VERSIONS[Number(schema)];
  if (!e) return null;
  if (e.upTo) return tr(N_('bis {version}'), { version: e.v });
  if (e.from) return tr(N_('ab {version}'), { version: e.v });
  return e.v;
}
