
import { tunnelSlotOwners } from './ip-router-steps.js';
import { LATENCY_DEFAULT_MS, ipSecureLatencyPids } from '../../shared/core/backbone-latency.js';

export const IP_OBJECT_TYPE = 11;
export const IP_SECURE_FAMILY = Object.freeze({ deviceManagement: 0x03, tunnelling: 0x04, routing: 0x05 });
export const IP_SECURE_LATENCY_MS = LATENCY_DEFAULT_MS;
export const IP_SECURE_FRACTION = ipSecureLatencyPids().fraction;

const origin = (secret) => ({ kind: 'ets', what: 'ipSecure', ...(secret ? { secret } : {}) });
const object = { type: IP_OBJECT_TYPE, occurrence: 0 };
const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).toUpperCase().padStart(2, '0')).join('');
const u16 = (n) => [(n >> 8) & 0xff, n & 0xff];

const writeStep = (pid, start, count, data, secret) => ({
  op: 'WriteProp', ObjType: IP_OBJECT_TYPE, Occurrence: 0, PropId: pid, StartElement: start, Count: count, InlineData: hex(data), Verify: true,
  object: { ...object }, dataFrom: 'inline', origin: origin(secret),
});
const familyStep = (family, secured = true) => ({
  op: 'InvokeFunctionProp', ObjType: IP_OBJECT_TYPE, Occurrence: 0, PropId: 94, InlineData: hex([0x00, 0x00, family, secured ? 0x01 : 0x00]), object: { ...object }, origin: origin(),
});

export function ipSecureLayout({ managementPassword = '', tunnels = [] } = {}) {
  const users = [String(managementPassword ?? '')];
  const tunnelUsers = [];
  const slotUsers = {};
  const owners = tunnelSlotOwners(tunnels.map((t) => ({ own: t?.tunneling === true && Number.isInteger(t?.address), tunneling: t?.tunneling === true })));
  const pwOf = (o) => String(tunnels[o]?.password ?? '');
  let anyPassword = false;
  owners.forEach((o, i) => {
    if (o === null) return;
    const pw = pwOf(o);
    if (pw) anyPassword = true;
    let at = users.indexOf(pw);
    if (at < 0) { users.push(pw); at = users.length - 1; }
    slotUsers[tunnels[i].index] = at + 1;
    if (at >= 1) tunnelUsers.push([at + 1, tunnels[i].index]);
  });
  if (!anyPassword) { tunnelUsers.length = 0; for (const k of Object.keys(slotUsers)) delete slotUsers[k]; }
  tunnelUsers.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  return { users, tunnelUsers, slotUsers };
}

export const tunnelUserId = (input, index) => ipSecureLayout(input).slotUsers[index] ?? null;

export function ipSecureSteps(facts = {}) {
  const steps = [];
  if (facts.routing) {
    steps.push(writeStep(91, 1, 1, new Uint8Array(16), 'backbone'));
    steps.push(writeStep(95, 1, 1, u16(facts.latency ?? IP_SECURE_LATENCY_MS)));
    steps.push(writeStep(96, 1, 1, [facts.fraction ?? IP_SECURE_FRACTION]));
    steps.push(familyStep(IP_SECURE_FAMILY.routing));
  }
  if (facts.deviceManagement) {
    if (facts.authCode) steps.push(writeStep(92, 1, 1, new Uint8Array(16), 'authCode'));
    const n = Math.max(1, facts.userCount ?? 1);
    steps.push(writeStep(93, 0, 1, u16(n)));
    steps.push(writeStep(93, 1, n, new Uint8Array(16 * n), 'hashes'));
    steps.push(familyStep(IP_SECURE_FAMILY.deviceManagement));
  }
  const pairs = Array.isArray(facts.tunnelUsers) ? facts.tunnelUsers : [];
  if (facts.tunnelling && pairs.length) {
    steps.push(writeStep(97, 0, 1, u16(pairs.length)));
    steps.push(writeStep(97, 1, pairs.length, pairs.flatMap(([user, index]) => [user & 0xff, index & 0xff])));
    steps.push(familyStep(IP_SECURE_FAMILY.tunnelling));
  } else if (facts.tunnellingOpen === true && facts.deviceManagement) {
    steps.push(familyStep(IP_SECURE_FAMILY.tunnelling, false));
  }
  return steps;
}

export const hasIpSecureSteps = (steps) => (steps ?? []).some((s) => s?.origin?.what === 'ipSecure');

export function fillIpSecureSteps(steps, secrets) {
  const out = [];
  for (const s of steps) {
    const secret = s?.origin?.what === 'ipSecure' ? s.origin.secret : undefined;
    if (!secret) { out.push(s); continue; }
    let bytes = null;
    if (secret === 'backbone') bytes = secrets?.backbone;
    else if (secret === 'authCode') bytes = secrets?.authCode;
    else if (secret === 'hashes') bytes = Array.isArray(secrets?.hashes) && secrets.hashes.length === s.Count && secrets.hashes.every((h) => h?.length === 16) ? Uint8Array.from(secrets.hashes.flatMap((h) => [...h])) : null;
    if (!bytes || (secret !== 'hashes' && bytes.length !== 16)) return { missing: secret };
    out.push({ ...s, InlineData: hex(bytes) });
  }
  return { steps: out };
}
