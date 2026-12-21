import { N_ } from './i18n.js';
import { dptParse, gaBitsOf } from './dpt-spec.js';

export const LINK_TEXTS = {
  objectSize: N_('Die Gruppenadresse „{ga}“ konnte nicht mit dem Kommunikationsobjekt „{com}“ verbunden werden. Objektgröße ist unterschiedlich.'),
  divergentSizes: N_('Eine oder mehrere Gruppenadressen haben vom Kommunikationsobjekt abweichende Objektgrößen. Klicken Sie auf OK, um den Datentyp des Kommunikationsobjekts für die Gruppenadressen zu übernehmen. Andernfalls klicken Sie auf Abbrechen.'),
  mixedMainTypes: N_('Sollen Datentypen aus verschiedenen Hauptdatentypen zugewiesen werden?'),
  dpTypes: N_('Die Operation konnte nicht ausgeführt werden, weil die Datenpunkttypen der Gruppenadresse „{ga}“ und des Kommunikationsobjekts „{com}“ unterschiedlich sind.'),
};

export const firstDpt = (dpt) => (typeof dpt === 'string' && dpt.trim() ? dpt.trim().split(/\s+/)[0] : null);

export { gaBitsOf };

const dptList = (dpt) => (typeof dpt === 'string' ? dpt.trim().split(/\s+/) : []).map((raw) => ({ raw, p: dptParse(raw) })).filter((x) => x.p);

export function assignDpt(dpt) {
  const list = dptList(dpt);
  const subs = list.filter((x) => x.p.length === 2);
  const pool = subs.length ? subs : list;
  const key = (x) => (subs.length ? x.p[1] : x.p[0]);
  let best = null;
  for (const x of pool) if (!best || key(x) < key(best)) best = x;
  return best ? best.raw : null;
}

export function mainTypeDiffers(gaDpt, comDpts) {
  const main = dptParse(firstDpt(gaDpt))?.[0] ?? null;
  if (main === null) return false;
  return (Array.isArray(comDpts) ? comDpts : [comDpts]).some((c) => dptList(c).some((x) => x.p[0] !== main));
}

const known = (b) => Number.isFinite(b) && b > 0;
export const knownBits = known;

export function checkLink({ coms = [], ga = {}, gaBits = null, others = [] } = {}) {
  const linked = others.map((o) => o.bits).find(known) ?? null;
  const bits = linked ?? coms.map((c) => c.bits).find(known) ?? null;
  if (known(bits)) {
    const odd = coms.find((c) => known(c.bits) && c.bits !== bits);
    if (odd) return { error: { code: 'objectSize', text: LINK_TEXTS.objectSize, params: { ga: ga.text ?? '', com: odd.label ?? '' } } };
  }
  const dpt = coms.map((c) => assignDpt(c.dpt)).find(Boolean) ?? null;
  if (ga.dpt) {
    if (known(bits) && known(gaBits) && gaBits !== bits) {
      if (others.length) return { error: { code: 'dpTypes', text: LINK_TEXTS.dpTypes, params: { ga: ga.text ?? '', com: (coms.find((c) => known(c.bits)) ?? coms[0])?.label ?? '' } } };
      return { confirm: true, dpt };
    }
    if (known(bits) && gaBits === bits && mainTypeDiffers(ga.dpt, coms.map((c) => c.dpt))) return { mixed: true };
    return {};
  }
  return dpt ? { dpt } : {};
}

export function combineChecks(checks) {
  const err = checks.find((c) => c.result.error);
  if (err) return { error: err.result.error };
  const dpts = {};
  for (const c of checks) if (c.result.confirm || 'dpt' in c.result) dpts[c.id] = c.result.dpt ?? null;
  const ask = checks.filter((c) => c.result.confirm).map((c) => c.id);
  const mixed = checks.filter((c) => c.result.mixed).map((c) => c.id);
  return {
    ...(ask.length && { confirm: { text: LINK_TEXTS.divergentSizes, ids: ask } }),
    ...(mixed.length && { mixed: { text: LINK_TEXTS.mixedMainTypes, ids: mixed } }),
    dpts,
  };
}

export const comLabel = ({ number, text, fn }) => `${number}: ${[text, fn].filter(Boolean).join(' - ')}`;
export const gaLabel = (address, name) => `${address} ${name ?? ''}`.trim();
