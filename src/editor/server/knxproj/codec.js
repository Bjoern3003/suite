import crypto from 'node:crypto';
import zlib from 'node:zlib';

const buf = (u8) => (Buffer.isBuffer(u8) ? u8 : Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength));

export const nodeCodec = {
  pbkdf2: (password, salt, iterations, length, kind) => crypto.pbkdf2Sync(buf(password), buf(salt), iterations, length, kind),
  hmacSha1: (key, data) => crypto.createHmac('sha1', buf(key)).update(buf(data)).digest(),
  aesEcb(key) {
    const ecb = crypto.createCipheriv(`aes-${key.length * 8}-ecb`, buf(key), null);
    ecb.setAutoPadding(false);
    return (blocks) => ecb.update(buf(blocks));
  },
  crc32: (data) => zlib.crc32(buf(data)) >>> 0,
  inflateRaw: (data, size) => zlib.inflateRawSync(buf(data), size === undefined ? {} : { maxOutputLength: Math.max(1, size) }),
  deflateRaw: (data) => zlib.deflateRawSync(buf(data), { level: 6 }),
  randomBytes: (n) => crypto.randomBytes(n),
};
