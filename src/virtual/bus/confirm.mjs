import { parseLData } from '../bridge/editor-core.mjs';

export function confirm(req, ok = true, { src = null } = {}) {
  const b = Uint8Array.from(req);
  const f = parseLData(b);
  if (!f || f.kind !== 'req') throw new Error('confirm: L_Data.req erwartet');
  const out = Uint8Array.from(b);
  const o = 2 + b[1];
  out[0] = 0x2e;
  out[o] = (b[o] & 0xfe) | (ok ? 0 : 1);
  if (src !== null) { out[o + 2] = src >> 8; out[o + 3] = src & 0xff; }
  return out;
}
