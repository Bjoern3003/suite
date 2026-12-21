import { createHash } from 'node:crypto';
import { KNXIP_MULTICAST } from '../bridge/editor-core.mjs';
import { buildWrapper, parseWrapper, openWrapper, SEQ_MAX } from './secure-crypto.mjs';

const ROUTING_SYSTEM_BROADCAST = 0x0533;
const DOMAIN_LABEL = 'openknx-virtual-backbone-domain';

export function routingDomain(cfg, multicast = KNXIP_MULTICAST) {
  if (!cfg?.routingSecured?.()) return null;
  return createHash('sha256').update(DOMAIN_LABEL).update(Buffer.from(cfg.backboneKey())).update(String(multicast)).digest('hex').slice(0, 16);
}
export function acceptsRouting(cfg, meta, multicast) {
  const own = routingDomain(cfg, multicast);
  const theirs = meta?.domain ?? null;
  return own === theirs;
}
export function stampRouting(cfg, meta = {}, multicast) {
  const domain = routingDomain(cfg, multicast);
  const rest = { ...(meta ?? {}) };
  delete rest.domain;
  return domain ? { ...rest, domain } : rest;
}
export const wrapsRoutingService = (service) => (service >> 8) === 0x05 && service !== ROUTING_SYSTEM_BROADCAST;

export const wrapRouting = ({ backboneKey, timer, serial, tag, frame }) => buildWrapper({ key: backboneKey, sessionId: 0, seq: timer, serial, tag, inner: frame });
export function unwrapRouting(buf, backboneKey) {
  const p = parseWrapper(buf);
  if (!p || p.sessionId !== 0) return null;
  const frame = openWrapper(p, backboneKey);
  if (!frame || frame[2] !== 0x05) return null;
  return { frame, timer: p.seq, serial: p.serial, tag: p.tag };
}

export function createMcTimer({ now = Date.now, marginMs = 60000 } = {}) {
  let base = 0;
  let t0 = now();
  const value = () => Math.min(SEQ_MAX, base + Math.max(0, now() - t0));
  return {
    value,
    update(received) { if (!(received > value())) return false; base = Math.min(SEQ_MAX, received); t0 = now(); return true; },
    reset() { base = 0; t0 = now(); },
    toJSON: () => ({ mcTimer: value() }),
    fromJSON(o) { const v = Number(o?.mcTimer); if (!Number.isFinite(v) || v < 0) throw new Error('mc_timer: Zahl ≥ 0 erwartet'); base = Math.min(SEQ_MAX, v + marginMs); t0 = now(); },
  };
}
