import { N_ } from './i18n.js';

export const LATENCY_DEFAULT_MS = 1000;
export const SYNC_FRACTION_DEFAULT = 0.1;
export const LATENCY_NEW_MS = 2000;

export const LATENCY_CHOICES = Object.freeze([
  { id: 'lan', ms: 400, fraction: 0.5, label: N_('LAN (< 400ms)') },
  { id: 'wlan', ms: 1000, fraction: 0.2, label: N_('WLAN (< 1s)') },
  { id: 'wan', ms: 2000, fraction: 0.1, label: N_('WAN (< 2s)') },
  { id: 'mobile', ms: 4000, fraction: 0.1, label: N_('Mobiltelefon (< 4s)') },
  { id: 'satellite', ms: 8000, fraction: 0.1, label: N_('Satellit (< 8s)') },
].map((c) => Object.freeze(c)));
export const LATENCY_IDS = Object.freeze(LATENCY_CHOICES.map((c) => c.id));

export function latencyMsFromEts(attr) {
  const s = String(attr ?? '').trim();
  return /^\d{1,5}$/.test(s) && +s <= 0xffff ? +s : null;
}
export function syncFractionFromEts(attr) {
  const s = String(attr ?? '').trim();
  if (!/^\d*\.?\d+(e[+-]?\d+)?$/i.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
}

export function latencyValues({ tolerance, fraction } = {}) {
  return { tolerance: latencyMsFromEts(tolerance) ?? LATENCY_DEFAULT_MS, fraction: syncFractionFromEts(fraction) ?? SYNC_FRACTION_DEFAULT };
}
export const latencyOf = (project) => latencyValues({ tolerance: project?.routingLatency, fraction: project?.syncLatencyFraction });

export function latencyChoiceOf(tolerance) {
  const ms = latencyMsFromEts(tolerance) ?? LATENCY_DEFAULT_MS;
  return (LATENCY_CHOICES.find((c) => c.ms >= ms) ?? LATENCY_CHOICES[LATENCY_CHOICES.length - 1]).id;
}
export const latencyChoiceOfProject = (project) => latencyChoiceOf(latencyOf(project).tolerance);
export function latencySettingsOfChoice(id) {
  const c = LATENCY_CHOICES.find((x) => x.id === id);
  return c ? { routingLatency: c.ms, syncLatencyFraction: c.fraction } : null;
}

export function ipSecureLatencyPids({ tolerance, fraction } = {}) {
  const v = latencyValues({ tolerance, fraction });
  return { latency: v.tolerance, fraction: Math.min(255, Math.max(0, Math.round(255 * v.fraction))) };
}
