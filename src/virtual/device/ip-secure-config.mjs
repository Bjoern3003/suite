
import { createHash } from 'node:crypto';
import { KNXIP_MULTICAST } from '../bridge/editor-core.mjs';

const DOMAIN_LABEL = 'openknx-virtual-backbone-domain';
export const PID_IP_SECURE = Object.freeze({ BACKBONE_KEY: 91, DEVICE_AUTHENTICATION_CODE: 92, PASSWORD_HASHES: 93, SECURED_SERVICE_FAMILIES: 94, MULTICAST_LATENCY_TOLERANCE: 95, SYNC_LATENCY_FRACTION: 96, TUNNELLING_USERS: 97 });
export const EMPTY_PASSWORD_HASH = Object.freeze([0xe9, 0xc3, 0x04, 0xb9, 0x14, 0xa3, 0x51, 0x75, 0xfd, 0x7d, 0x1c, 0x67, 0x3a, 0xb5, 0x2f, 0xe1]);
export const SECURABLE_FAMILIES = Object.freeze([0x03, 0x04, 0x05]);
export const FP_RETURN = Object.freeze({ SUCCESS: 0x00, COMMAND_INVALID: 0xf2, DATA_VOID: 0xf8, ERROR: 0xff });
export const FACTORY_LATENCY_MS = 2000;
export const FACTORY_SYNC_FRACTION = 0x1a;
export const MC_PERSIST_INTERVAL_MS = 3_600_000;

const PDT = { UNSIGNED_INT: 0x04, GENERIC_02: 0x12, GENERIC_16: 0x20, SCALING: 0x36, FUNCTION: 0x3e };
const SPEC = {
  91: { pdt: PDT.GENERIC_16, size: 16, readLevel: 3, writeLevel: 2, plainRead: false, securedRead: true },
  92: { pdt: PDT.GENERIC_16, size: 16, readLevel: 3, writeLevel: 2, plainRead: false, securedRead: true },
  93: { pdt: PDT.GENERIC_16, size: 16, readLevel: 3, writeLevel: 2, plainRead: false, securedRead: true, array: true },
  94: { pdt: PDT.FUNCTION, size: 1, readLevel: 3, writeLevel: 2, plainRead: false, securedRead: true, func: true },
  95: { pdt: PDT.UNSIGNED_INT, size: 2, readLevel: 3, writeLevel: 2, plainRead: true, securedRead: true },
  96: { pdt: PDT.SCALING, size: 1, readLevel: 3, writeLevel: 2, plainRead: true, securedRead: true },
  97: { pdt: PDT.GENERIC_02, size: 2, readLevel: 2, writeLevel: 2, plainRead: false, securedRead: true, array: true },
};

const hex = (b) => Buffer.from(b).toString('hex');
const unhex = (s, n, name) => {
  if (typeof s !== 'string' || !/^[0-9a-f]*$/i.test(s) || s.length !== n * 2) throw new Error(`IP-Secure-Zustand: ${name} muss ${n} Oktette als Hex haben`);
  return Uint8Array.from(Buffer.from(s, 'hex'));
};
const DENIED = Object.freeze({ ok: false, count: 0, data: [] });

export function createIpSecureConfig({ fdsk, maxUsers = 5, maxTunnelUsers = 4, families = SECURABLE_FAMILIES, onChange } = {}) {
  if (!Number.isInteger(maxUsers) || maxUsers < 1 || maxUsers > 127) throw new RangeError(`maxUsers ${maxUsers}: erlaubt 1 bis 127 (IPS 2.3.1.4.1)`);
  if (!Number.isInteger(maxTunnelUsers) || maxTunnelUsers < 0 || maxTunnelUsers > 255) throw new RangeError(`maxTunnelUsers ${maxTunnelUsers}: erlaubt 0 bis 255`);
  const supported = new Set(families.filter((f) => SECURABLE_FAMILIES.includes(f)));
  const fdskNow = () => Uint8Array.from((typeof fdsk === 'function' ? fdsk() : fdsk) ?? new Uint8Array(16));
  const s = {};
  const changed = (pid) => { try { onChange?.(pid); } catch { } };
  function factory() {
    s.backboneKey = new Uint8Array(16);
    s.authCode = null;
    s.hashes = Array.from({ length: maxUsers }, () => Uint8Array.from(EMPTY_PASSWORD_HASH));
    s.families = new Map([...supported].map((f) => [f, 0]));
    s.latency = FACTORY_LATENCY_MS;
    s.fraction = FACTORY_SYNC_FRACTION;
    s.tunnelUsers = [];
    s.mcTimer = null;
  }
  factory();

  const elements = (pid) => (pid === 93 ? s.hashes.length : pid === 97 ? s.tunnelUsers.length : 1);
  const maxOf = (pid) => (pid === 93 ? maxUsers : pid === 97 ? maxTunnelUsers : 1);
  function valueOf(pid, i) {
    switch (pid) {
      case 91: return s.backboneKey;
      case 92: return s.authCode ?? fdskNow();
      case 93: return s.hashes[i - 1];
      case 95: return Uint8Array.from([(s.latency >> 8) & 0xff, s.latency & 0xff]);
      case 96: return Uint8Array.from([s.fraction]);
      case 97: return Uint8Array.from(s.tunnelUsers[i - 1]);
      default: return null;
    }
  }
  const be16 = (n) => [(n >> 8) & 0xff, n & 0xff];
  function read(pid, start, count, { secured = false } = {}) {
    const d = SPEC[pid];
    if (!d || d.func) return DENIED;
    if (!(secured ? d.securedRead : d.plainRead)) return DENIED;
    if (start === 0) return { ok: true, count: 1, data: be16(elements(pid)) };
    const n = count || 1;
    if (start < 1 || start - 1 + n > elements(pid)) return DENIED;
    const data = [];
    for (let i = start; i < start + n; i++) data.push(...valueOf(pid, i));
    return { ok: true, count: n, data };
  }
  function write(pid, start, count, data, { secured = false } = {}) {
    const d = SPEC[pid];
    if (!d || d.func || !secured) return DENIED;
    const b = Uint8Array.from(data ?? []);
    const n = count || 1;
    if (start === 0) {
      if (!d.array || b.length !== 2) return DENIED;
      const len = (b[0] << 8) | b[1];
      if (len > maxOf(pid) || (pid === 93 && len < 1)) return DENIED;
      if (pid === 93) { s.hashes.length = Math.min(s.hashes.length, len); while (s.hashes.length < len) s.hashes.push(Uint8Array.from(EMPTY_PASSWORD_HASH)); } else { s.tunnelUsers.length = Math.min(s.tunnelUsers.length, len); while (s.tunnelUsers.length < len) s.tunnelUsers.push([0, 0]); }
      changed(pid);
      return { ok: true, count: 1, data: [...b] };
    }
    if (b.length !== n * d.size || start < 1 || start - 1 + n > maxOf(pid)) return DENIED;
    for (let k = 0; k < n; k++) {
      const v = b.subarray(k * d.size, (k + 1) * d.size);
      const i = start + k;
      switch (pid) {
        case 91: if (v.some((x, j) => x !== s.backboneKey[j])) s.mcTimer = null; s.backboneKey = Uint8Array.from(v); break;
        case 92: s.authCode = Uint8Array.from(v); break;
        case 93: while (s.hashes.length < i) s.hashes.push(Uint8Array.from(EMPTY_PASSWORD_HASH)); s.hashes[i - 1] = Uint8Array.from(v); break;
        case 95: s.latency = (v[0] << 8) | v[1]; break;
        case 96: s.fraction = v[0]; break;
        case 97: while (s.tunnelUsers.length < i) s.tunnelUsers.push([0, 0]); s.tunnelUsers[i - 1] = [v[0], v[1]]; break;
        default: return DENIED;
      }
    }
    changed(pid);
    return { ok: true, count: n, data: [...b] };
  }
  function functionCommand(pid, data, { secured = false } = {}) {
    const b = Uint8Array.from(data ?? []);
    const sid = b[1] ?? 0;
    if (pid !== 94 || !secured) return null;
    if (b.length < 2 || b[0] !== 0x00) return Uint8Array.from([FP_RETURN.DATA_VOID, sid]);
    if (sid !== 0x00) return Uint8Array.from([FP_RETURN.COMMAND_INVALID, sid]);
    if (b.length !== 4 || !supported.has(b[2]) || b[3] > 0x01) return Uint8Array.from([FP_RETURN.DATA_VOID, sid]);
    if (s.families.get(b[2]) !== b[3]) { s.families.set(b[2], b[3]); changed(94); }
    return Uint8Array.from([FP_RETURN.SUCCESS, 0x00]);
  }
  function functionState(pid, data, { secured = false } = {}) {
    const b = Uint8Array.from(data ?? []);
    const sid = b[1] ?? 0;
    if (pid !== 94 || !secured) return null;
    if (b.length < 2 || b[0] !== 0x00) return Uint8Array.from([FP_RETURN.DATA_VOID, sid]);
    if (sid !== 0x00) return Uint8Array.from([FP_RETURN.COMMAND_INVALID, sid]);
    if (b.length !== 3 || !supported.has(b[2])) return Uint8Array.from([FP_RETURN.DATA_VOID, sid]);
    return Uint8Array.from([FP_RETURN.SUCCESS, 0x00, b[2], s.families.get(b[2]) ?? 0]);
  }
  function describe(pid) {
    const d = SPEC[pid];
    if (!d) return null;
    return { pid, pdt: d.pdt, size: d.size, max: maxOf(pid), readLevel: d.readLevel, writeLevel: d.writeLevel, writable: true, func: !!d.func };
  }

  function toJSON() {
    return {
      v: 1, backboneKey: hex(s.backboneKey), authCode: s.authCode ? hex(s.authCode) : 'fdsk', hashes: s.hashes.map(hex),
      families: Object.fromEntries([...s.families].map(([f, v]) => [String(f), v])), latency: s.latency, fraction: s.fraction, tunnelUsers: s.tunnelUsers.map((x) => [...x]),
      ...(s.mcTimer !== null ? { mcTimer: s.mcTimer } : {}),
    };
  }
  function fromJSON(o, { dryRun = false } = {}) {
    if (!o || typeof o !== 'object' || o.v !== 1) throw new Error('IP-Secure-Zustand: Version 1 erwartet');
    const next = {
      backboneKey: unhex(o.backboneKey, 16, 'backboneKey'),
      authCode: o.authCode === 'fdsk' ? null : unhex(o.authCode, 16, 'authCode'),
      hashes: Array.isArray(o.hashes) && o.hashes.length >= 1 && o.hashes.length <= maxUsers ? o.hashes.map((h, i) => unhex(h, 16, `hashes[${i}]`)) : null,
      families: new Map(s.families),
      latency: o.latency, fraction: o.fraction,
      tunnelUsers: Array.isArray(o.tunnelUsers) && o.tunnelUsers.length <= maxTunnelUsers ? o.tunnelUsers.map((x) => [x?.[0], x?.[1]]) : null,
      mcTimer: o.mcTimer === undefined || o.mcTimer === null ? null : o.mcTimer,
    };
    if (next.mcTimer !== null && (!Number.isInteger(next.mcTimer) || next.mcTimer < 0 || next.mcTimer > 0xffffffffffff)) throw new Error('IP-Secure-Zustand: mcTimer 0…2^48-1');
    if (!next.hashes) throw new Error(`IP-Secure-Zustand: hashes muss 1 bis ${maxUsers} Einträge haben`);
    if (!next.tunnelUsers || next.tunnelUsers.flat().some((x) => !Number.isInteger(x) || x < 0 || x > 255)) throw new Error(`IP-Secure-Zustand: tunnelUsers höchstens ${maxTunnelUsers} Paare aus Oktetten`);
    if (!Number.isInteger(next.latency) || next.latency < 0 || next.latency > 0xffff) throw new Error('IP-Secure-Zustand: latency 0…65535');
    if (!Number.isInteger(next.fraction) || next.fraction < 0 || next.fraction > 0xff) throw new Error('IP-Secure-Zustand: fraction 0…255');
    for (const [k, v] of Object.entries(o.families ?? {})) {
      const f = Number(k);
      if (!supported.has(f) || (v !== 0 && v !== 1)) throw new Error(`IP-Secure-Zustand: Familie ${k} = ${v} nicht erlaubt`);
      next.families.set(f, v);
    }
    if (!dryRun) Object.assign(s, next);
  }

  return {
    describe, read, write, functionCommand, functionState, toJSON, fromJSON,
    factoryReset() { factory(); changed(null); },
    storedMcTimer: () => s.mcTimer,
    storeMcTimer(value) { if (Number.isInteger(value) && value >= 0 && (s.mcTimer === null || value > s.mcTimer)) { s.mcTimer = Math.min(value, 0xffffffffffff); changed('mcTimer'); } },
    resumeMcTimer: () => (s.mcTimer === null ? 0 : Math.min(s.mcTimer + MC_PERSIST_INTERVAL_MS, 0xffffffffffff)),
    mustPersistMcTimer: (value) => value > (s.mcTimer ?? 0) + MC_PERSIST_INTERVAL_MS,
    get factoryNew() { const f = toJSON(); return f.authCode === 'fdsk' && /^0+$/.test(f.backboneKey) && f.hashes.length === maxUsers && f.hashes.every((h) => h === hex(EMPTY_PASSWORD_HASH)) && Object.values(f.families).every((v) => v === 0) && f.latency === FACTORY_LATENCY_MS && f.fraction === FACTORY_SYNC_FRACTION && !f.tunnelUsers.length; },
    supportedFamilies: () => [...supported],
    familyVersion: (f) => s.families.get(f) ?? 0,
    securedFamilies: () => [...s.families].filter(([, v]) => v > 0).sort((a, b) => a[0] - b[0]),
    routingSecured: () => (s.families.get(0x05) ?? 0) > 0,
    routingDomain: (multicast = KNXIP_MULTICAST) => ((s.families.get(0x05) ?? 0) > 0 ? createHash('sha256').update(DOMAIN_LABEL).update(Buffer.from(s.backboneKey)).update(String(multicast)).digest('hex').slice(0, 16) : null),
    deviceAuthCode: () => Uint8Array.from(s.authCode ?? fdskNow()),
    userCount: () => s.hashes.length,
    passwordHash: (user) => (Number.isInteger(user) && user >= 1 && user <= 0x7f && user <= s.hashes.length ? Uint8Array.from(s.hashes[user - 1]) : null),
    tunnelAddressIndices: (user) => new Set(s.tunnelUsers.filter(([u]) => u === user).map(([, i]) => i)),
    tunnelUsers: () => s.tunnelUsers.map((x) => [...x]),
    backboneKey: () => Uint8Array.from(s.backboneKey),
    latencyTolerance: () => s.latency,
    syncLatencyFraction: () => s.fraction,
  };
}
