export const SENT_UNKNOWN = 0xffff;

export function parseSent(bytes, count) {
  const out = new Uint16Array(count).fill(SENT_UNKNOWN);
  if (!(bytes instanceof Uint8Array) || bytes.length !== count * 2) return out;
  for (let n = 0; n < count; n++) out[n] = (bytes[n * 2] << 8) | bytes[n * 2 + 1];
  return out;
}

export function serializeSent(sent) {
  const out = new Uint8Array(sent.length * 2);
  sent.forEach((v, n) => { out[n * 2] = (v >> 8) & 0xff; out[n * 2 + 1] = v & 0xff; });
  return out;
}
