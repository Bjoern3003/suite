import { randomBytes } from 'node:crypto';

export const OP = { CONTINUATION: 0, TEXT: 1, BINARY: 2, CLOSE: 8, PING: 9, PONG: 10 };
export const MAX_MESSAGE = 8192;

export function buildFrame(op, data = Buffer.alloc(0)) {
  const mask = randomBytes(4);
  const n = data.length;
  if (n > 0xffff) throw new RangeError('frame too long');
  const head = n < 126 ? [0x80 | op, 0x80 | n] : [0x80 | op, 0x80 | 126, n >> 8, n & 0xff];
  const out = Buffer.concat([Buffer.from(head), mask, data]);
  for (let i = head.length + 4, k = 0; i < out.length; i++, k++) out[i] ^= mask[k & 3];
  return out;
}

export const buildClose = (code = 1000) => buildFrame(OP.CLOSE, Buffer.from([code >> 8, code & 0xff]));

export function createFrameReader({ onMessage, onPing = () => {}, onClose = () => {} }) {
  let buf = Buffer.alloc(0);
  let parts = null;
  let size = 0;
  let over = false;
  return (chunk) => {
    if (over) return null;
    const stop = (code) => { over = true; buf = Buffer.alloc(0); parts = null; return code; };
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 2) {
      const fin = (buf[0] & 0x80) !== 0;
      const op = buf[0] & 0x0f;
      const control = op >= 8;
      let n = buf[1] & 0x7f;
      if ((buf[0] & 0x70) || (buf[1] & 0x80) || (control && (!fin || n > 125))) return stop(1002);
      let head = 2;
      if (n === 126) { if (buf.length < 4) return null; n = buf.readUInt16BE(2); head = 4; } else if (n === 127) return stop(1009);
      if (!control && (parts ? size : 0) + n > MAX_MESSAGE) return stop(1009);
      if (buf.length < head + n) return null;
      const data = Buffer.from(buf.subarray(head, head + n));
      buf = buf.subarray(head + n);
      if (op === OP.CLOSE) { stop(null); onClose(); return null; }
      if (op === OP.PING) { onPing(data); continue; }
      if (op === OP.PONG) continue;
      if (op === OP.TEXT) return stop(1003);
      if (op === OP.BINARY ? parts : op !== OP.CONTINUATION || !parts) return stop(1002);
      if (op === OP.BINARY) { parts = []; size = 0; }
      parts.push(data);
      size += n;
      if (fin) { const message = parts.length === 1 ? parts[0] : Buffer.concat(parts); parts = null; onMessage(message); }
    }
    return null;
  };
}
