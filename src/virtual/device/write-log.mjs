import { describeService } from './log.mjs';

export const WRITE_APCI = new Set([0x3d7, 0x1ce, 0x1d0, 0x2c7, 0x1d4, 0x1fb, 0x2c2, 0x3d0]);
export const isWriteApci = (apci) => WRITE_APCI.has(apci) || (apci & 0x3c0) === 0x280 || (apci & 0x3c0) === 0x380;
export const WRITE_LOG_MAX = 5000;

const hx = (b) => [...b].map((x) => x.toString(16).toUpperCase().padStart(2, '0')).join('');

function instanceOf(objects, index) {
  const t = objects?.[index]?.type;
  if (t === undefined) return null;
  let n = 0;
  for (let i = 0; i <= index; i++) if (objects[i] && objects[i].type === t) n++;
  return n;
}

export function describeWrite(apci, a, objects = []) {
  if (!isWriteApci(apci)) return null;
  const base = { service: describeService(apci, a).service, object: null, objectType: null, instance: null, pid: null, start: null, count: null, data: '' };
  const d = describeService(apci, a);
  if (apci === 0x3d7) {
    return { ...base, object: d.object, objectType: objects[d.object]?.type ?? null, instance: instanceOf(objects, d.object), pid: d.pid, start: d.start, count: d.count, data: hx(d.data ?? []) };
  }
  if (apci === 0x1ce || apci === 0x1d0) {
    return { ...base, objectType: d.objectType, instance: d.instance, pid: d.pid, count: a[6] ?? null, start: a.length >= 9 ? (a[7] << 8) | a[8] : null, data: hx(a.subarray(9)) };
  }
  if (apci === 0x2c7) return { ...base, object: d.object, objectType: objects[d.object]?.type ?? null, instance: instanceOf(objects, d.object), pid: d.pid, data: hx(d.data ?? []) };
  if (apci === 0x1d4) return { ...base, objectType: d.objectType, instance: d.instance, pid: d.pid, data: hx(a.subarray(6)) };
  if ((apci & 0x3c0) === 0x380) return { ...base, restartType: d.restartType ?? null, ...(d.eraseCode !== undefined ? { eraseCode: d.eraseCode, channel: d.channel } : {}) };
  return { ...base, start: d.address ?? null, count: d.n ?? (d.data ? d.data.length : null), data: hx(d.data ?? []) };
}

export function createWriteLog({ max = WRITE_LOG_MAX, now = () => Date.now() } = {}) {
  const entries = [];
  const hooks = new Set();
  let total = 0;
  const trim = () => { if (entries.length > max) entries.splice(0, entries.length - max); };
  return {
    entries,
    get total() { return total; },
    add(e) {
      const t = now();
      const entry = { nr: ++total, time: new Date(t).toISOString(), ...e };
      entries.push(entry);
      trim();
      for (const fn of [...hooks]) { try { fn(entry); } catch { } }
      return entry;
    },
    load(list) {
      entries.length = 0;
      for (const e of Array.isArray(list) ? list : []) if (e && typeof e === 'object') entries.push(e);
      total = entries.reduce((m, e) => Math.max(m, Number(e.nr) || 0), 0);
      trim();
    },
    clear() { entries.length = 0; total = 0; },
    onAdd(fn) { hooks.add(fn); return () => hooks.delete(fn); },
  };
}
