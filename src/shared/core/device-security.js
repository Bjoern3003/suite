import { pbkdf2 } from './zip-crypto.js';
import { N_ } from './i18n.js';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const CERTIFICATE_LENGTH = 36;
export const CERTIFICATE_GROUPS = 6;
const GROUP = CERTIFICATE_LENGTH / CERTIFICATE_GROUPS;

export const SECURITY_PASSWORD_ATTRS = ['DeviceAuthenticationCode', 'DeviceAuthenticationCodeHash', 'DeviceManagementPassword', 'DeviceManagementPasswordHash'];

const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (b64) => { try { return Uint8Array.from(atob(String(b64 ?? '')), (c) => c.charCodeAt(0)); } catch { return null; } };
const hexOf = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();

export function serialToBase64(hex) {
  if (!/^[0-9A-Fa-f]{12}$/.test(hex ?? '')) return null;
  return toBase64(hex.match(/../g).map((x) => parseInt(x, 16)));
}
export function serialFromBase64(b64) {
  const b = fromBase64(b64);
  return b && b.length === 6 ? hexOf(b) : null;
}

const hexDigits = (v) => String(v ?? '').replace(/[\s:-]/g, '');
export function certificateSerialText(v) {
  const h = hexDigits(v);
  const hex = /^[0-9A-Fa-f]{12}$/.test(h) ? h.toUpperCase() : serialFromBase64(String(v ?? '').trim());
  return hex ? `${hex.slice(0, 4)}:${hex.slice(4)}` : String(v ?? '');
}
export function fdskText(v) {
  const h = hexDigits(v);
  if (/^[0-9A-Fa-f]{32}$/.test(h)) return h.toUpperCase();
  const b = fromBase64(String(v ?? '').trim());
  return b && b.length === 16 ? hexOf(b) : String(v ?? '');
}

export function crc4(bytes) {
  const n = bytes.length * 8;
  const bits = new Uint8Array(n + 4);
  for (let i = 0; i < bytes.length; i++) for (let b = 0; b < 8; b++) bits[i * 8 + b] = (bytes[i] >> (7 - b)) & 1;
  for (let i = 0; i < n; i++) if (bits[i]) for (let j = 0; j < 5; j++) bits[i + j] ^= (0x13 >> (4 - j)) & 1;
  return (bits[n] << 3) | (bits[n + 1] << 2) | (bits[n + 2] << 1) | bits[n + 3];
}

function base32Encode(bytes) {
  let out = '';
  let acc = 0;
  let n = 0;
  for (const b of bytes) {
    acc = ((acc << 8) | b) & 0xffff;
    n += 8;
    while (n >= 5) { out += ALPHABET[(acc >> (n - 5)) & 31]; n -= 5; }
  }
  if (n > 0) out += ALPHABET[(acc << (5 - n)) & 31];
  return out;
}

function base32Decode(text) {
  const out = [];
  let acc = 0;
  let n = 0;
  for (const ch of text) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) return null;
    acc = ((acc << 5) | v) & 0xffff;
    n += 5;
    if (n >= 8) { out.push((acc >> (n - 8)) & 0xff); n -= 8; }
  }
  return { bytes: Uint8Array.from(out), rest: acc & ((1 << n) - 1), restBits: n };
}

export function parseCertificate(text) {
  const clean = String(text ?? '').replace(/[\s-]/g, '').toUpperCase();
  if (clean.length !== CERTIFICATE_LENGTH) return { ok: false, reason: 'length' };
  const dec = base32Decode(clean);
  if (!dec) return { ok: false, reason: 'charset' };
  if (dec.bytes.length !== 22 || dec.restBits !== 4) return { ok: false, reason: 'length' };
  const data = dec.bytes;
  if (dec.rest !== crc4(data)) return { ok: false, reason: 'crc' };
  return { ok: true, serial: hexOf(data.subarray(0, 6)), fdsk: toBase64(data.subarray(6, 22)) };
}

export function certificateText(serial, fdsk, { grouped = true } = {}) {
  const key = fromBase64(fdsk);
  if (!/^[0-9A-Fa-f]{12}$/.test(serial ?? '') || !key || key.length !== 16) return null;
  const a = new Uint8Array(23);
  a.set(serial.match(/../g).map((x) => parseInt(x, 16)), 0);
  a.set(key, 6);
  a[22] = crc4(a.subarray(0, 22)) << 4;
  const text = base32Encode(a).slice(0, CERTIFICATE_LENGTH);
  return grouped ? text.match(new RegExp(`.{${GROUP}}`, 'g')).join('-') : text;
}

export function certificateGroups(text) {
  const clean = [...String(text ?? '').toUpperCase()].filter((c) => ALPHABET.includes(c)).join('').slice(0, CERTIFICATE_LENGTH);
  return Array.from({ length: CERTIFICATE_GROUPS }, (_, i) => clean.slice(i * GROUP, (i + 1) * GROUP));
}

export function certificateFromQrText(text) {
  if (typeof text !== 'string' || !text.trim() || text.length < CERTIFICATE_LENGTH) return null;
  return /[A-Z2-7]{36,}/.test(text) ? text.slice(0, CERTIFICATE_LENGTH) : null;
}

export function secureCommissioningLocked(device) {
  return device?.secureLoaded === true;
}

export function secureState(device, secureApp) {
  if (!secureApp) return 'none';
  return device?.secureCommissioning === true ? 'on' : 'off';
}
export const SECURE_SORT = Object.freeze({ none: 0, off: 1, on: 2 });

export function needsCertificateOnAdd(device, { secureApp = false, certificates = [] } = {}) {
  if (!device || !secureApp || device.secureCommissioning !== true) return false;
  return !certificateOf(certificates, device.serialNumber);
}

export function certificatesOfAttrs(list) {
  const out = [];
  for (const a of Array.isArray(list) ? list : []) {
    const serialNumber = serialFromBase64(a?.SerialNumber);
    const key = fromBase64(a?.FDSK);
    if (!serialNumber || !key || key.length !== 16 || out.some((c) => c.serialNumber === serialNumber)) continue;
    out.push({ serialNumber, fdsk: toBase64(key) });
  }
  return out;
}

export function certificateOf(certificates, serial) {
  const sn = String(serial ?? '').toUpperCase();
  if (!sn) return null;
  return (Array.isArray(certificates) ? certificates : []).find((c) => String(c?.serialNumber ?? '').toUpperCase() === sn) ?? null;
}

export const DEVICE_PASSWORD_MAX = 20;
export const IP_SECURITY_KEYS = Object.freeze(['managementPassword', 'authenticationCode']);
export const IP_SECURITY_ATTRS = Object.freeze({
  managementPassword: ['DeviceManagementPassword', 'DeviceManagementPasswordHash'],
  authenticationCode: ['DeviceAuthenticationCode', 'DeviceAuthenticationCodeHash'],
});
const IP_SECURE_SALT = Object.freeze({
  managementPassword: 'user-password.1.secure.ip.knx.org',
  authenticationCode: 'device-authentication-code.1.secure.ip.knx.org',
});
const FIELD_NAMES = { managementPassword: N_('Inbetriebnahmepasswort'), authenticationCode: N_('Authentifizierungscode') };
const allowedChar = (c) => c >= 0x20 && c <= 0x7f;

export function ipSecureHash(kind, text) {
  const salt = IP_SECURE_SALT[kind];
  if (!salt) throw new Error(`Unbekannte Passwortart: ${kind}`);
  return toBase64(pbkdf2('sha256', new TextEncoder().encode(String(text ?? '')), new TextEncoder().encode(salt), 65536, 16));
}

export function passwordsOfAttrs(attrs) {
  const out = {};
  for (const k of IP_SECURITY_KEYS) {
    const v = attrs?.[IP_SECURITY_ATTRS[k][0]];
    if (typeof v === 'string' && v !== '') out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

export function passwordFlags(plain) {
  const out = {};
  for (const k of IP_SECURITY_KEYS) if (typeof plain?.[k] === 'string' && plain[k] !== '') out[k] = true;
  return Object.keys(out).length ? out : undefined;
}

export function checkDevicePassword(text) {
  const s = String(text ?? '');
  if (![...s].every((c) => allowedChar(c.charCodeAt(0)))) return 'ascii';
  return s.length > DEVICE_PASSWORD_MAX ? 'length' : null;
}

export function devicePasswordMask(text, caret) {
  const s = String(text ?? '');
  const at = Math.min(Math.max(caret ?? s.length, 0), s.length);
  let out = '';
  let pos = 0;
  [...s].forEach((c, i) => {
    if (!allowedChar(c.charCodeAt(0)) || out.length >= DEVICE_PASSWORD_MAX) return;
    out += c;
    if (i < at) pos = out.length;
  });
  return { text: out, caret: Math.min(pos, out.length) };
}

export const GENERATED_PASSWORD_LENGTH = 8;
const GENERATED_FIRST = 0x21;
const GENERATED_COUNT = 0x7e - 0x21 + 1;
function systemRandom(n) {
  const limit = Math.floor(0x100000000 / n) * n;
  const b = new Uint32Array(1);
  do globalThis.crypto.getRandomValues(b); while (b[0] >= limit);
  return b[0] % n;
}
export function newDevicePassword(random = systemRandom) {
  return Array.from({ length: GENERATED_PASSWORD_LENGTH }, () => String.fromCharCode(GENERATED_FIRST + random(GENERATED_COUNT))).join('');
}
export function withNewPasswords(cur, random) {
  const next = { ...(cur && typeof cur === 'object' ? cur : {}) };
  for (const k of IP_SECURITY_KEYS) if (!next[k]) next[k] = newDevicePassword(random);
  return next;
}

export function applyIpSecurity(cur, patch) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return { error: { text: N_('Ungültige Passwörter.'), params: {} } };
  const next = { ...(cur && typeof cur === 'object' ? cur : {}) };
  for (const k of Object.keys(patch)) {
    if (!IP_SECURITY_KEYS.includes(k)) return { error: { text: N_('Unbekanntes Feld „{field}“ der Passwörter.'), params: { field: k } } };
    const v = patch[k];
    if (v === null || v === '') { delete next[k]; continue; }
    if (typeof v !== 'string') return { error: { text: N_('Ungültige Passwörter.'), params: {} } };
    const bad = checkDevicePassword(v);
    if (bad === 'length') return { error: { text: N_('„{field}“ darf höchstens {max} Zeichen haben.'), params: { field: FIELD_NAMES[k], max: DEVICE_PASSWORD_MAX } } };
    if (bad) return { error: { text: N_('„{field}“ darf nur ASCII-Zeichen enthalten.'), params: { field: FIELD_NAMES[k] } } };
    next[k] = v;
  }
  return { value: next };
}
