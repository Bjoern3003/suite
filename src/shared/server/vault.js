import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { N_ } from '../core/i18n.js';

export const MAGIC = Buffer.from('OKNXENC1', 'latin1');
const HEAD = 40;
const SALT = 16;
const IV = 12;
const TAG = 16;
export const KDF = Object.freeze({ name: 'scrypt', N: 2 ** 17, r: 8, p: 1 });
const CHECK_TEXT = 'openknx-vault-check-1';

export class VaultError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export const SEAL_OVERHEAD = HEAD + TAG;
export const isSealed = (buf) => Buffer.isBuffer(buf) && buf.length >= HEAD + TAG && buf.subarray(0, MAGIC.length).equals(MAGIC);

function checkKdf(kdf) {
  const N = Number(kdf?.N);
  const r = Number(kdf?.r);
  const p = Number(kdf?.p);
  const log = Math.log2(N);
  if (kdf?.name !== 'scrypt' || !Number.isInteger(log) || log < 10 || log > 22 || !Number.isInteger(r) || r < 1 || r > 32 || !Number.isInteger(p) || p < 1 || p > 16) {
    throw new VaultError('format', N_('Unbekanntes Verschlüsselungsverfahren.'));
  }
  return { name: 'scrypt', N, r, p };
}

const scryptAsync = promisify(crypto.scrypt);
export const MAX_PARALLEL = 2;
export const WARM_MS = 15_000;
const WARM_MAX = 8;
const warm = new Map();
let running = 0;
const waiting = [];

const scryptOpts = (k) => ({ N: k.N, r: k.r, p: k.p, maxmem: 256 * k.N * k.r + 1024 * 1024 });
const warmId = (password, salt, k) => crypto.createHash('sha256').update(JSON.stringify([String(password), Buffer.from(salt).toString('base64'), k.N, k.r, k.p])).digest('hex');
function rememberKey(id, key) {
  const t = Date.now();
  for (const [k, v] of warm) if (v.until <= t) warm.delete(k);
  while (warm.size >= WARM_MAX) warm.delete(warm.keys().next().value);
  warm.set(id, { key: Buffer.from(key), until: t + WARM_MS });
}
function takeKey(id) {
  const hit = warm.get(id);
  if (!hit) return null;
  warm.delete(id);
  return hit.until > Date.now() ? hit.key : null;
}
async function slot() {
  if (running >= MAX_PARALLEL) await new Promise((resolve) => waiting.push(resolve));
  else running++;
}
function release() {
  const next = waiting.shift();
  if (next) next(); else running--;
}

export function deriveKey(password, salt, kdf = KDF) {
  const k = checkKdf(kdf);
  const hit = takeKey(warmId(password, salt, k));
  if (hit) return hit;
  return crypto.scryptSync(Buffer.from(String(password), 'utf8'), salt, 32, scryptOpts(k));
}

export async function deriveKeyAsync(password, salt, kdf = KDF) {
  const k = checkKdf(kdf);
  await slot();
  try {
    return await scryptAsync(Buffer.from(String(password), 'utf8'), salt, 32, scryptOpts(k));
  } finally { release(); }
}

const cipherOf = (key, salt, kdf) => ({ key, salt: Buffer.from(salt), kdf: checkKdf(kdf) });

export function seal(cipher, data) {
  const head = Buffer.alloc(HEAD);
  MAGIC.copy(head, 0);
  head[8] = Math.log2(cipher.kdf.N);
  head[9] = cipher.kdf.r;
  head[10] = cipher.kdf.p;
  cipher.salt.copy(head, 12);
  const iv = crypto.randomBytes(IV);
  iv.copy(head, 12 + SALT);
  const c = crypto.createCipheriv('aes-256-gcm', cipher.key, iv);
  c.setAAD(head);
  const body = Buffer.concat([c.update(Buffer.isBuffer(data) ? data : Buffer.from(data, 'utf8')), c.final()]);
  return Buffer.concat([head, body, c.getAuthTag()]);
}

export function headerOf(buf) {
  if (!isSealed(buf)) throw new VaultError('format', N_('Keine verschlüsselte Projektdatei.'));
  return { kdf: checkKdf({ name: 'scrypt', N: 2 ** buf[8], r: buf[9], p: buf[10] }), salt: Buffer.from(buf.subarray(12, 12 + SALT)) };
}

export function unseal(cipher, buf) {
  const { salt } = headerOf(buf);
  if (!salt.equals(cipher.salt)) throw new VaultError('foreignKey', N_('Die Datei gehört zu einem anderen Projektschlüssel.'));
  const head = buf.subarray(0, HEAD);
  const d = crypto.createDecipheriv('aes-256-gcm', cipher.key, head.subarray(12 + SALT, HEAD));
  d.setAAD(head);
  d.setAuthTag(buf.subarray(buf.length - TAG));
  try {
    return Buffer.concat([d.update(buf.subarray(HEAD, buf.length - TAG)), d.final()]);
  } catch {
    throw new VaultError('tampered', N_('Die verschlüsselte Datei ist beschädigt oder wurde verändert.'));
  }
}

export function createVault(password, { kdf = KDF, now = new Date().toISOString() } = {}) {
  const salt = crypto.randomBytes(SALT);
  const cipher = cipherOf(deriveKey(password, salt, kdf), salt, kdf);
  const meta = { version: 1, kdf: { ...cipher.kdf }, salt: salt.toString('base64'), check: seal(cipher, CHECK_TEXT).toString('base64'), created: now };
  return { cipher, meta };
}

export function openVault(meta, password) {
  if (!meta || meta.version !== 1 || typeof meta.salt !== 'string' || typeof meta.check !== 'string') throw new VaultError('format', N_('vault.json ist nicht lesbar.'));
  const salt = Buffer.from(meta.salt, 'base64');
  if (salt.length !== SALT) throw new VaultError('format', N_('vault.json ist nicht lesbar.'));
  const cipher = cipherOf(deriveKey(password, salt, meta.kdf), salt, meta.kdf);
  try {
    return unseal(cipher, Buffer.from(meta.check, 'base64')).toString('utf8') === CHECK_TEXT ? cipher : null;
  } catch (e) {
    if (e instanceof VaultError && e.code === 'tampered') return null;
    throw e;
  }
}

export async function openVaultAsync(meta, password) {
  if (!meta || meta.version !== 1 || typeof meta.salt !== 'string' || typeof meta.check !== 'string') throw new VaultError('format', N_('vault.json ist nicht lesbar.'));
  const salt = Buffer.from(meta.salt, 'base64');
  if (salt.length !== SALT) throw new VaultError('format', N_('vault.json ist nicht lesbar.'));
  const kdf = checkKdf(meta.kdf);
  const key = await deriveKeyAsync(password, salt, kdf);
  const cipher = cipherOf(key, salt, kdf);
  try {
    if (unseal(cipher, Buffer.from(meta.check, 'base64')).toString('utf8') !== CHECK_TEXT) return null;
  } catch (e) {
    if (e instanceof VaultError && e.code === 'tampered') return null;
    throw e;
  }
  rememberKey(warmId(password, salt, kdf), key);
  return cipher;
}

export function unsealWithPassword(buf, password) {
  const { kdf, salt } = headerOf(buf);
  return unseal(cipherOf(deriveKey(password, salt, kdf), salt, kdf), buf);
}

export const sealedRawName = (cipher, name) => crypto.createHmac('sha256', cipher.key).update(`openknx-raw:${name}`).digest('hex').slice(0, 40);
