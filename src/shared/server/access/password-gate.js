import crypto from 'node:crypto';
import { N_ } from '../../core/i18n.js';

export const AUTH_HEADER = 'Authorization';
export const ALT_HEADER = 'X-Authorization';
export const MAX_DELAY_MS = 15_000;
export const MAX_ENTRIES = 5000;
const FORGET_MS = 60 * 60 * 1000;
const BEARER = /^bearer[ \t]+(.+)$/i;

export function givenOf(headers) {
  const out = [];
  const h = headers[AUTH_HEADER.toLowerCase()];
  const m = typeof h === 'string' ? BEARER.exec(h.trim()) : null;
  if (m) out.push(m[1]);
  const x = headers[ALT_HEADER.toLowerCase()];
  if (typeof x === 'string' && x.trim() !== '') out.push(x.trim());
  return out;
}

const sha = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest();

export function passwordMatches(given, password) {
  if (typeof given !== 'string') return false;
  const want = sha(password);
  let decoded = given;
  try { decoded = decodeURIComponent(given); } catch { }
  const a = crypto.timingSafeEqual(sha(given), want);
  const b = crypto.timingSafeEqual(sha(decoded), want);
  return a || b;
}

export function refusal(r) {
  if (r.state === 'blocked') {
    const s = Math.max(1, Math.ceil(r.retryMs / 1000));
    const text = s === 1 ? N_('Zu viele Fehlversuche. Bitte in 1 Sekunde erneut versuchen.') : N_('Zu viele Fehlversuche. Bitte in {s} Sekunden erneut versuchen.');
    return { status: 429, code: 'throttle', text, params: { s }, retryAfter: s };
  }
  return { status: 401, code: 'auth', text: N_('Anmeldung erforderlich oder Passwort falsch.') };
}

export function createPasswordGate({ password = '', now = () => Date.now(), maxEntries = MAX_ENTRIES, throttle = true } = {}) {
  const required = password !== '';
  const fails = new Map();

  function prune(t, room = 1) {
    for (const [k, v] of fails) { if (t - v.seen > FORGET_MS) fails.delete(k); else break; }
    while (fails.size > maxEntries - room) fails.delete(fails.keys().next().value);
  }
  const delayOf = (count) => Math.min(1000 * count, MAX_DELAY_MS);

  function state(ip, headers) {
    if (!required) return { state: 'open' };
    const t = now();
    const given = givenOf(headers);
    if (!given.length) return { state: 'missing' };
    if (!throttle) return given.map((g) => passwordMatches(g, password)).includes(true) ? { state: 'ok' } : { state: 'wrong' };
    const entry = fails.get(ip);
    if (entry && entry.blockedUntil > t) return { state: 'blocked', retryMs: entry.blockedUntil - t };
    if (given.map((g) => passwordMatches(g, password)).includes(true)) { fails.delete(ip); return { state: 'ok' }; }
    fails.delete(ip);
    prune(t);
    const count = (entry?.count ?? 0) + new Set(given).size;
    fails.set(ip, { count, blockedUntil: t + delayOf(count), seen: t });
    return { state: 'wrong' };
  }

  return { required, state };
}
