import { createDeviceSession, ProgModeError, isSecureError } from './prog-mode.js';
import { NO_PROPERTIES, LOAD_STATES } from './line-scan.js';
import { OBJECT_TYPES } from './reconstruct-memory.js';
import { N_ } from './i18n.js';
import { abortError } from './abort.js';

export const PID_VERSION = 25;
const PID_OBJECT_TYPE = 1;
const PID_LOAD_STATE_CONTROL = 5;
const MAX_OBJECTS = 16;
const STOP_AFTER_EMPTY = 3;
const BY_TYPE = new Map([[OBJECT_TYPES.address, 'address'], [OBJECT_TYPES.association, 'association'], [OBJECT_TYPES.groupObject, 'groupObject']]);
const BY_INDEX = new Map([[1, 'address'], [2, 'association'], [3, 'groupObject']]);

export function parseVersion(bytes) {
  if (!bytes || bytes.length < 2) return null;
  const w = (bytes[0] << 8) | bytes[1];
  return { magic: w >> 11, version: (w >> 6) & 0x1f, revision: w & 0x3f };
}
export const versionText = (v) => (v ? `[${v.magic}] ${v.version}.${v.revision}` : '');

export const LOAD_STATE_TEXT = {
  unloaded: N_('Nicht geladen'), loaded: N_('Geladen'), loading: N_('Wird geladen'), error: N_('Ladefehler'), unloading: N_('Wird entladen'), completing: N_('Wird abgeschlossen'),
};
export const loadStateKey = (n) => (Number.isInteger(n) ? LOAD_STATES[n] ?? null : null);

export async function collectDeviceExtras(prop) {
  const out = { firmware: null, tables: null };
  const v = await prop(PID_VERSION, 0);
  out.firmware = parseVersion(v.data);
  if (v.closed) return out;
  const tables = { address: null, association: null, groupObject: null };
  let empty = 0;
  for (let o = 1; o < MAX_OBJECTS && empty < STOP_AFTER_EMPTY; o++) {
    const ty = await prop(PID_OBJECT_TYPE, o);
    if (ty.closed) break;
    const type = ty.data && ty.data.length >= 2 ? (ty.data[0] << 8) | ty.data[1] : null;
    let key = BY_TYPE.get(type) ?? null;
    if (type === null && BY_INDEX.has(o)) key = BY_INDEX.get(o);
    if (!key || tables[key] !== null) { empty = type === null ? empty + 1 : 0; continue; }
    const ls = await prop(PID_LOAD_STATE_CONTROL, o);
    if (ls.closed) break;
    if (ls.data?.length && ls.data[0] < LOAD_STATES.length) { tables[key] = ls.data[0]; empty = 0; } else empty = type === null ? empty + 1 : 0;
  }
  out.tables = tables;
  return out;
}

export function extrasOnScanConnection() {
  const result = { firmware: null, tables: null };
  const hook = async ({ mask, prop, closed }) => {
    if (NO_PROPERTIES.has(mask)) return;
    const r = await collectDeviceExtras(async (pid, object) => { const x = await prop(pid, object); return { data: x.data, closed: x.gone || closed() }; });
    result.firmware = r.firmware;
    result.tables = r.tables;
  };
  return { result, hook };
}

export async function readDeviceExtras({ ia, link, mask, timing = {}, signal = null, maxApdu = 15 }) {
  const empty = { firmware: null, tables: null };
  if (NO_PROPERTIES.has(mask)) return empty;
  const check = () => { if (signal?.aborted) throw abortError(); };
  let session = createDeviceSession({ link, ia, timing, maxApdu, repeats: 1 });
  const reconnect = async () => {
    await session.close().catch(() => {});
    session = createDeviceSession({ link, ia, timing, maxApdu, repeats: 1 });
    await session.open();
  };
  const prop = async (pid, object) => {
    check();
    try { return { data: await session.readProp(pid, object), closed: false }; } catch (e) {
      if (!(e instanceof ProgModeError) || isSecureError(e)) throw e;
      if (e.code === 'closed') return { data: null, closed: true };
      try { await reconnect(); } catch (r) { if (r instanceof ProgModeError && !isSecureError(r)) return { data: null, closed: true }; throw r; }
      return { data: null, closed: false };
    }
  };
  try {
    try { await session.open(); } catch (e) { if (e instanceof ProgModeError && !isSecureError(e)) return empty; throw e; }
    return await collectDeviceExtras(prop);
  } finally {
    await session.close().catch(() => {});
  }
}

export function compareGroupLinks(device, project) {
  const keys = (list) => new Set((list ?? []).flatMap((l) => (l.gas ?? []).map((g) => `${g}|${l.asap}`)));
  const d = keys(device);
  const p = keys(project);
  const rows = [];
  for (const k of new Set([...d, ...p])) {
    const [ga, asap] = k.split('|').map(Number);
    rows.push({ ga, asap, state: d.has(k) && p.has(k) ? 'same' : p.has(k) ? 'missing' : 'extra' });
  }
  return rows.sort((a, b) => a.ga - b.ga || a.asap - b.asap);
}
