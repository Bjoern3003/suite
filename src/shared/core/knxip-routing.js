import { CEMI } from './cemi.js';

export const SVC_ROUTING_LOST = 0x0531;
export const SVC_ROUTING_BUSY = 0x0532;
export const BUSY_MAX_MS = 1000;
export const LOST_BUSY_MS = 100;
export const SLOW_GAP_MS = 5;
export const OWN_TTL_MS = 15 * 60 * 1000;
export const ECHO_MS = 10000;
export const ECHO_MAX = 256;
export const BUSY_N_MAX = 10;
export const CTL_DEDUP_MS = 5;

export function toIndication(cemi, src) {
  const b = Uint8Array.from(cemi);
  b[0] = CEMI.L_DATA_IND;
  const o = 2 + b[1];
  b[o] &= ~0x03;
  b[o + 2] = (src >> 8) & 0xff;
  b[o + 3] = src & 0xff;
  return b;
}
export function indSource(cemi) {
  if (!cemi || cemi.length < 10 || cemi[0] !== CEMI.L_DATA_IND) return null;
  const o = 2 + cemi[1];
  return cemi.length >= o + 8 ? (cemi[o + 2] << 8) | cemi[o + 3] : null;
}

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
const toHex = (b) => { let s = ''; for (const x of b) s += HEX[x]; return s; };

export function createRoutingSeen({ random = Math.random, ownTtlMs = OWN_TTL_MS, echoMs = ECHO_MS, fixed = null } = {}) {
  const cards = new Map();
  const card = (key) => {
    let c = cards.get(key);
    if (!c) {
      c = {
        key, random, ownTtlMs, echoMs,
        fixed: () => { try { const v = fixed?.(key); return Number.isInteger(v) ? v : null; } catch { return null; } },
        seen: new Map(),
        conflicts: new Map(),
        own: null,
        sent: [],
        pending: null,
        reserved: new Map(),
        lastCtl: { hash: '', ts: 0 },
        chain: Promise.resolve(),
        gate: { n: 0, lastBusy: -Infinity, pauseUntil: 0, resumeAt: 0, slowUntil: 0, lastTx: 0 },
      };
      cards.set(key, c);
    }
    return c;
  };
  return { card };
}

export const liveSeen = (card, t = Date.now()) => [...card.seen].filter(([, ts]) => t - ts <= card.ownTtlMs).map(([ia]) => ia);
export const ownOf = (card, t = Date.now()) => (card?.own && t - card.own.ts <= card.ownTtlMs ? card.own.ia : null);

export function noteSent(card, hash, t = Date.now()) {
  card.sent.push({ hash, ts: t });
  if (card.sent.length > ECHO_MAX) card.sent.splice(0, card.sent.length - ECHO_MAX);
}
export function echoHash(raw) {
  const b = Uint8Array.from(raw);
  if (b.length > 8 && (((b[2] << 8) | b[3]) === 0x0530 || ((b[2] << 8) | b[3]) === 0x0533) && b[6] === CEMI.L_DATA_IND) {
    const o = 6 + 2 + b[7];
    if (b.length > o + 1) { b[o] &= ~0x23; b[o + 1] &= 0x8f; }
  }
  return toHex(b);
}
export const isEcho = (card, hash, t = Date.now()) => card.sent.some((x) => x.hash === hash && t - x.ts <= card.echoMs);

function gateDecay(g, t) {
  if (g.n > 0 && t > g.slowUntil) {
    const dec = Math.floor((t - g.slowUntil) / 5);
    if (dec > 0) { g.n = Math.max(0, g.n - dec); g.slowUntil += dec * 5; }
  }
}
export function gateBusy(card, tw, t = Date.now()) {
  const g = card.gate;
  gateDecay(g, t);
  if (t - g.lastBusy >= 10) g.n = Math.min(g.n + 1, BUSY_N_MAX);
  g.lastBusy = t;
  g.pauseUntil = Math.max(g.pauseUntil, t + Math.min(tw, BUSY_MAX_MS));
  g.resumeAt = g.pauseUntil + card.random() * g.n * 50;
  g.slowUntil = g.resumeAt + g.n * 100;
}
export function gateDelay(card, gapMs, t = Date.now()) {
  const g = card.gate;
  gateDecay(g, t);
  return Math.max(0, g.resumeAt - t, g.lastTx + gapMs - t, g.n > 0 ? g.lastTx + SLOW_GAP_MS - t : 0);
}

export function routingControl(card, f, raw, t = Date.now()) {
  if (!f || (f.service !== SVC_ROUTING_BUSY && f.service !== SVC_ROUTING_LOST) || f.body.length < 4) return null;
  const lost = f.service === SVC_ROUTING_LOST ? (f.body[2] << 8) | f.body[3] : 0;
  const h = toHex(raw);
  if (card.lastCtl.hash === h && t - card.lastCtl.ts < CTL_DEDUP_MS) return { lost, applied: false };
  card.lastCtl = { hash: h, ts: t };
  gateBusy(card, f.service === SVC_ROUTING_LOST ? LOST_BUSY_MS : (f.body[2] << 8) | f.body[3], t);
  return { lost, applied: true };
}
