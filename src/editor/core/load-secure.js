import { ProgModeError } from '../../shared/core/prog-mode.js';
import { APDU_STD, SECURE_APDU_OVERHEAD, SECURE_APDU_MIN, normalizeApdu } from '../../shared/core/apdu.js';
import { withSecureSteps } from './secure-tables.js';
import { fillIpSecureSteps, hasIpSecureSteps } from './ip-secure-steps.js';
import { fillProxyKeys, hasProxyTable } from './security-proxy-steps.js';

const SECURITY_OBJECT_TYPE = 17;
const PID_SECURITY_MODE = 51;
const PID_TOOL_KEY = 56;
const PID_SEQUENCE_SENDING = 59;
const PID_SERIAL = 11;
const PID_MAX_APDU = 56;
const SYNC_MS = 6000;
const SYNC_GAP_MS = 1000;
const lastSync = new Map();
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
export function noteSync(ia, at = Date.now()) { if (Number.isInteger(ia)) lastSync.set(ia, at); }
export async function secureGap(run) {
  const wait = (lastSync.get(run.ia) ?? 0) + (run.syncGapMs ?? SYNC_GAP_MS) - Date.now();
  if (wait > 0) await pause(wait);
}
export { SECURE_APDU_MIN };
const TOOL_KEY_APDU = 9 + 16 + SECURE_APDU_OVERHEAD;
const ELEMENT_SIZE = { 54: 8, 53: 18, 61: 1 };
const TABLE_ISSUES = new Set(['keyMissing', 'keyInvalid', 'gaNotInTable', 'asapRange']);

export function secureTablesApdu(entries) {
  let need = 0;
  for (const e of entries ?? []) {
    if (!e?.secureStep || e.skip || e.op !== 'WriteProp' || !e.data?.length) continue;
    const each = (e.step?.StartElement ?? 1) === 0 ? 2 : ELEMENT_SIZE[e.step?.PropId];
    if (each) need = Math.max(need, 9 + each + SECURE_APDU_OVERHEAD);
  }
  return need;
}

const u48 = (n) => { const out = []; let v = Number.isInteger(n) && n > 0 ? n : 0; for (let i = 0; i < 6; i++) { out.unshift(v % 256); v = Math.floor(v / 256); } return out; };
const isLinkLoss = (e) => !!e && !(e instanceof ProgModeError) && e.name !== 'AbortError' && ['closed', 'timeout', 'status'].includes(e.code);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

export function withRealSecureSteps(steps, run, fail, limits = null) {
  let list = steps;
  if (hasIpSecureSteps(list)) {
    const filled = fillIpSecureSteps(list, run.ipSecure?.() ?? null);
    if (!filled.steps) fail('secureTables', { reason: 'ipSecureMissing', what: filled.missing });
    list = filled.steps;
  }
  if (hasProxyTable(list)) {
    const filled = fillProxyKeys(list, run.proxyKeys?.() ?? new Map());
    if (!filled.steps) fail('secureTables', { reason: 'keyMissing', ga: filled.missing });
    list = filled.steps;
  }
  if (!list.some((s) => s.origin?.kind === 'secure')) return list;
  const t = run.tables();
  const bad = (t.issues ?? []).find((i) => TABLE_ISSUES.has(i.code));
  if (bad) fail('secureTables', { reason: bad.code, ...(Number.isInteger(bad.ga) ? { ga: bad.ga } : {}) });
  for (const [key, table] of [['groupKeys', t.groupKeys], ['individualAddresses', t.individualAddresses]]) {
    const max = limits?.[key];
    if (max > 0 && (table?.count ?? 0) > max) fail('secureTables', { reason: 'tableTooBig', table: key, count: table.count, max });
  }
  const rebuilt = withSecureSteps(list.filter((s) => s.origin?.kind !== 'secure'), t);
  const proxy = rebuilt.filter((s) => s.origin?.what === 'securityProxy');
  const at = rebuilt.findIndex((s) => s.op === 'LoadCompleted' && s.ObjType === SECURITY_OBJECT_TYPE);
  if (!proxy.length || at < 0) return rebuilt;
  const rest = rebuilt.filter((s) => s.origin?.what !== 'securityProxy');
  const to = rest.findIndex((s) => s.op === 'LoadCompleted' && s.ObjType === SECURITY_OBJECT_TYPE);
  return [...rest.slice(0, to), ...proxy, ...rest.slice(to)];
}

export function candidates(run, order = run.commissioning) {
  const k = run.keys();
  const tool = [['loaded', k.loaded], ['toolKey', k.toolKey], ['writing', k.writing]];
  const all = order === 'toolKey' ? [...tool, ['fdsk', k.fdsk]] : [['fdsk', k.fdsk], ...tool];
  const out = [];
  for (const [source, key] of all) if (key && !out.some((o) => same(o.key, key))) out.push({ source, key: Uint8Array.from(key) });
  return out;
}

export async function attachSecure(c, { fail, negotiate, order, apduUnknown = () => null }) {
  const { session, sec: run } = c;
  const hook = run.hook;
  const need = Math.max(SECURE_APDU_MIN, secureTablesApdu(c.plan?.entries));
  const way = normalizeApdu(c.wayApdu) ?? APDU_STD;
  if (way < need) fail('secureApduTooSmall', { apdu: way, minimum: need });
  hook.enable(false);
  try { await session.deviceDescriptor(); } catch (err) { if (!(err instanceof ProgModeError && err.code === 'noReply') || session.isClosed()) throw err; } finally { hook.enable(true); }
  session.resetConflict?.();
  const list = candidates(run, order);
  let hit = null;
  for (const cand of list) {
    await secureGap(run);
    const got = await run.ss.syncP2P(session.conn, { own: run.own, dst: run.ia, key: cand.key, replyMs: run.syncMs ?? SYNC_MS });
    if (got) { lastSync.set(run.ia, Date.now()); hit = { ...cand, got }; break; }
    if (session.isClosed()) break;
  }
  if (!hit) fail('secureNoSync', { tried: list.map((x) => x.source), commissioning: order });
  hook.setKey(hit.key);
  hook.setRemote(hit.got.remote);
  const found = await session.deviceDescriptor();
  if (found === null || found === undefined) fail('noReply', { what: 'deviceDescriptor' });
  await negotiate(found);
  const apdu = session.maxApdu();
  if (apdu < need) {
    const unknown = apduUnknown(need);
    if (unknown) throw unknown;
    fail('secureApduTooSmall', { apdu, minimum: need });
  }
  return { found, hit };
}

export async function attachSecureCl(c, { fail, order }) {
  const { session, sec: run } = c;
  const hook = run.hook;
  const way = normalizeApdu(c.wayApdu) ?? APDU_STD;
  if (way < SECURE_APDU_MIN) fail('secureApduTooSmall', { apdu: way, minimum: SECURE_APDU_MIN });
  session.openConnectionless();
  await session.clDeviceDescriptor({ secured: false });
  const pid56 = await session.clReadProp(PID_MAX_APDU, 0, { secured: false });
  const device = pid56 && pid56.length >= 2 ? normalizeApdu((pid56[0] << 8) | pid56[1]) : null;
  const list = candidates(run, order);
  let hit = null;
  for (const cand of list) {
    await secureGap(run);
    const got = await run.ss.syncP2P(session.clConn, { own: run.own, dst: run.ia, key: cand.key, replyMs: run.syncMs ?? SYNC_MS });
    if (got) { lastSync.set(run.ia, Date.now()); hit = { ...cand, got }; break; }
    if (session.isClosed()) break;
  }
  if (!hit) fail('secureNoSync', { tried: list.map((x) => x.source), commissioning: order });
  hook.setKey(hit.key);
  hook.setRemote(hit.got.remote);
  const found = await session.clDeviceDescriptor({ secured: true });
  if (found === null || found === undefined) fail('noReply', { what: 'deviceDescriptor' });
  const apdu = device !== null ? Math.min(device, way) : way;
  if (apdu < SECURE_APDU_MIN) fail('secureApduTooSmall', { apdu, minimum: SECURE_APDU_MIN });
  return { found, hit };
}

export async function secureConnect(c, { fail, negotiate, apduUnknown = () => null }) {
  const { session, sec: run } = c;
  const order = run.commissioning === 'fdsk' && run.keys().loaded ? 'toolKey' : run.commissioning;
  let r = await attachSecure(c, { fail, negotiate, order, apduUnknown });
  if (r.hit.source === 'fdsk') {
    if (run.commissioning === 'toolKey') c.issues.push({ code: 'secureFactoryState' });
    await initDevice(c, run, fail, apduUnknown);
    try { await session.readProp(PID_SERIAL, 0); } catch (err) { if (!(err instanceof ProgModeError && err.code === 'noReply') || session.isClosed()) throw err; }
    const m = await session.masterReset(1, 0, { wait: true });
    if (m && m.errorCode !== 0) fail('secureInit', { step: 'reset', returnCode: m.errorCode });
    c.restarted = false;
    c.lsmSeen.clear();
    try {
      if (!session.conn.opened || session.isClosed()) {
        if (session.linkLost?.() === true) fail('secureRestartLinkLost', {});
        await secureGap(run);
        await session.open();
      }
      r = await attachSecure(c, { fail, negotiate, order: 'toolKey', apduUnknown });
    } catch (err) {
      if (isLinkLoss(err)) fail('secureRestartLinkLost', {});
      throw err;
    }
    if (r.hit.source === 'fdsk') fail('secureInit', { step: 'afterReset' });
  } else {
    if (run.commissioning === 'fdsk') c.issues.push({ code: 'secureResumed' });
    run.onSecure({ kind: 'loaded', source: r.hit.source, sequence: Math.max(run.ss.seq, r.hit.got.remote - 1) });
  }
  return r.found;
}

async function initDevice(c, run, fail, apduUnknown = () => null) {
  const { session } = c;
  const hook = run.hook;
  const toolKey = run.keys().toolKey;
  if (!toolKey) fail('secureInit', { step: 'noToolKey' });
  if (c.session.maxApdu() < TOOL_KEY_APDU) {
    const unknown = apduUnknown(TOOL_KEY_APDU);
    if (unknown) throw unknown;
    fail('secureApduTooSmall', { apdu: c.session.maxApdu(), minimum: TOOL_KEY_APDU });
  }
  c.wrote = true;
  const mode = await session.functionPropertyExt(SECURITY_OBJECT_TYPE, 1, PID_SECURITY_MODE, [0, 0, 1]);
  if (mode.returnCode !== 0) fail('secureInit', { step: 'mode', returnCode: mode.returnCode });
  run.onSecure({ kind: 'writing' });
  hook.pendingKey(toolKey);
  let w;
  try { w = await session.writePropExt(SECURITY_OBJECT_TYPE, 1, PID_TOOL_KEY, [...toolKey]); } finally { hook.pendingKey(null); }
  if (!w.count || w.returnCode) fail('secureInit', { step: 'toolKey', returnCode: w.returnCode });
  hook.setKey(toolKey);
  run.onSecure({ kind: 'loaded', source: 'toolKey', sequence: run.ss.seq });
  const t = await session.writePropExt(SECURITY_OBJECT_TYPE, 1, PID_SEQUENCE_SENDING, u48(run.stamp()));
  if (!t.count || t.returnCode) fail('secureInit', { step: 'sequence', returnCode: t.returnCode });
}

export async function writeSecureTable(c, e, fail) {
  const s = e.step;
  const start0 = s.StartElement ?? 1;
  const each = start0 === 0 ? 2 : ELEMENT_SIZE[s.PropId];
  if (!each || e.data.length % each) fail('badStep', { index: e.index, op: s.op, reason: 'secureTable', pid: s.PropId });
  const total = e.data.length / each;
  c.wrote = true;
  const perRequest = Math.max(1, Math.min(255, Math.floor((c.session.maxApdu() - SECURE_APDU_OVERHEAD - 9) / each)));
  for (let from = 0; from < total; from += perRequest) {
    const n = Math.min(perRequest, total - from);
    const r = await c.session.writePropExt(SECURITY_OBJECT_TYPE, 1, s.PropId, e.data.subarray(from * each, (from + n) * each), { count: n, start: start0 + from, confirmed: true });
    if (!r.count) fail('resourceNotFound', { objectType: SECURITY_OBJECT_TYPE, instance: 1, pid: s.PropId, returnCode: r.returnCode });
  }
}
