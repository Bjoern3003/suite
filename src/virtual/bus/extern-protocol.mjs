import { TP1_MAX_FRAME } from './tp1-frame.mjs';

export const MSG = Object.freeze({ HELLO: 0x00, TELEGRAM: 0x01, ACK: 0x02, BUS_VOLTAGE: 0x03 });

export const EXTERN_MAX_LEN = 1 + TP1_MAX_FRAME;
export const HELLO_MAX_BYTES = 32;

const HEADER_SIZE = 2;

export function encode(type, payload = []) {
  if (!Number.isInteger(type) || type < 0 || type > 0xff) throw new RangeError('message type out of range');
  const len = 1 + payload.length;
  if (len > 0xffff) throw new RangeError('message too long');
  const out = new Uint8Array(HEADER_SIZE + len);
  out[0] = len >> 8;
  out[1] = len & 0xff;
  out[2] = type;
  out.set(payload, HEADER_SIZE + 1);
  return out;
}

export function createExternReader({ maxLen = EXTERN_MAX_LEN, onMessage, onMalformed } = {}) {
  let buf = new Uint8Array(0);
  let dead = false;
  const fail = (reason) => { dead = true; buf = new Uint8Array(0); onMalformed?.(reason); };
  return {
    get dead() { return dead; },
    push(chunk) {
      if (dead) return;
      if (buf.length === 0) buf = Uint8Array.from(chunk);
      else { const n = new Uint8Array(buf.length + chunk.length); n.set(buf); n.set(chunk, buf.length); buf = n; }
      let pos = 0;
      while (!dead && buf.length - pos >= HEADER_SIZE) {
        const len = (buf[pos] << 8) | buf[pos + 1];
        if (len === 0) { fail('zero length'); return; }
        if (len > maxLen) { fail('message too long'); return; }
        if (buf.length - pos - HEADER_SIZE < len) break;
        const type = buf[pos + HEADER_SIZE];
        const payload = buf.slice(pos + HEADER_SIZE + 1, pos + HEADER_SIZE + len);
        pos += HEADER_SIZE + len;
        onMessage?.(type, payload);
      }
      if (!dead) buf = buf.slice(pos);
    },
  };
}

export function encodeHello(id) {
  const bytes = new TextEncoder().encode(String(id));
  if (bytes.length < 1 || bytes.length > HELLO_MAX_BYTES) throw new RangeError(`hello id must be 1 to ${HELLO_MAX_BYTES} bytes`);
  return encode(MSG.HELLO, bytes);
}

export function decodeHello(payload) {
  if (!payload || payload.length < 1 || payload.length > HELLO_MAX_BYTES) return null;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(payload)); } catch { return null; }
}

export const encodeBusVoltage = (on) => encode(MSG.BUS_VOLTAGE, [on ? 0x01 : 0x00]);
