import { createHash, createHmac } from 'node:crypto';

const PERIOD_MS = 30_000;

export function cloudCredentials(toolKey, now = Date.now()) {
  const key = createHash('sha256').update(toolKey).digest();
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / PERIOD_MS)));
  const mac = createHmac('sha256', key.subarray(16)).update(counter).digest();
  const code = (mac.readUInt32BE(mac.at(-1) & 0x0f) & 0x7fffffff) % 1e8;
  return `client:${key.subarray(0, 16).toString('base64').replace(/=+$/, '')}:${String(code).padStart(8, '0')}`;
}

export const cloudAuthorization = (toolKey, now) => `Basic ${Buffer.from(cloudCredentials(toolKey, now)).toString('base64')}`;

export const cloudBearer = (token) => `Bearer ${token}`;
