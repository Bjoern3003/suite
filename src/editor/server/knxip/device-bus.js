import crypto from 'node:crypto';
import { N_ } from '../../../shared/core/i18n.js';
import { ProgModeError } from '../../../shared/core/prog-mode.js';

export const IDLE_MS = 60000;
export const REOPEN_MS = 1000;
export const MAX_MS = 10 * 60 * 1000;
export const RESTART_GAP_MS = 10000;
export const READY_MS = 5000;
const MAX_BYTES = 4096;
const MAX_MEMORY_END = 0x1000000;
const SYSTEM_PIDS = [5, 7, 14, 54];
const SYSTEM_MEMORY = [[0x0000, 0x01ff], [0xb6e0, 0xb6ff]];
const MIN_APP_OBJECT_TYPE = 100;

export class DeviceBusError extends Error {
  constructor(status, code, text, params = {}) { super(text.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? ''))); this.status = status; this.code = code; this.text = text; this.params = params; this.extra = { code }; }
  translate(t) { return t(this.text, this.params); }
}
const NO_SESSION = () => new DeviceBusError(404, 'noSession', N_('Die Bus-Sitzung ist abgelaufen oder unbekannt.'));
const invalid = (field) => new DeviceBusError(400, 'invalid', N_('Ungültige Angabe „{field}“.'), { field });
const int = (v, min, max, field) => { if (!Number.isInteger(v) || v < min || v > max) throw invalid(field); return v; };
const memoryBlocked = (address, length) => SYSTEM_MEMORY.some(([from, to]) => address <= to && address + length - 1 >= from);

export function createDeviceBus({ device, isProgramming = () => false, valid = null, idleMs = IDLE_MS, reopenMs = REOPEN_MS, restartReadyMs = READY_MS, retryMs = 250, maxMs = MAX_MS, restartGapMs = RESTART_GAP_MS, now = () => Date.now(), newId = () => crypto.randomBytes(16).toString('base64url'),
  setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (t) => clearTimeout(t), sleep = (ms) => new Promise((r) => { setTimeout(r, ms); }) } = {}) {
  const sessions = new Map();
  const restarts = new Map();

  const find = (id, { project, deviceId }) => {
    const s = sessions.get(id);
    if (!s || s.project !== project || s.deviceId !== deviceId) throw NO_SESSION();
    return s;
  };
  const arm = (s) => {
    if (s.timer) clearTimer(s.timer);
    s.timer = setTimer(() => { s.timer = null; void drop(s); }, idleMs);
    s.timer?.unref?.();
  };
  async function drop(s) {
    sessions.delete(s.id);
    if (s.timer) { clearTimer(s.timer); s.timer = null; }
    if (s.maxTimer) { clearTimer(s.maxTimer); s.maxTimer = null; }
    s.dead = true;
    const h = s.handle;
    s.handle = null;
    await s.queue.catch(() => {});
    await h?.close().catch(() => {});
  }
  async function connection(s) {
    if (s.handle && s.handle.failure()) { const h = s.handle; s.handle = null; await h.close().catch(() => {}); }
    if (s.handle) return s.handle;
    const wait = s.reopenAt - now();
    if (wait > 0) await sleep(wait);
    const until = s.reopenAt > 0 ? s.reopenAt - reopenMs + restartReadyMs : 0;
    for (;;) {
      try { s.handle = await device.openSession(s.address, { project: s.project }); break; } catch (e) {
        if (!(until > now() && e instanceof ProgModeError && ['noReply', 'closed'].includes(e.code))) throw e;
        await sleep(retryMs);
      }
    }
    s.reopenAt = 0;
    return s.handle;
  }
  function run(s, fn) {
    const job = s.queue.catch(() => {}).then(async () => {
      if (s.dead) throw NO_SESSION();
      if (!s.task && valid && !valid(s.project, s.deviceId, s.address)) { void drop(s); throw NO_SESSION(); }
      if (isProgramming(s.project, s.deviceId, s.task)) throw new DeviceBusError(409, 'deviceBusy', N_('Das Gerät wird gerade programmiert.'));
      const h = await connection(s);
      try { return await fn(h.session); } catch (e) {
        if (h.failure() || (e instanceof ProgModeError && e.code === 'closed')) { s.handle = null; await h.close().catch(() => {}); }
        throw e;
      }
    });
    s.queue = job.catch(() => {});
    if (s.timer) { clearTimer(s.timer); s.timer = null; }
    return job.finally(() => { if (!s.dead) arm(s); });
  }
  const systemDenied = () => new DeviceBusError(403, 'systemArea', N_('Schreiben in einen Systembereich des Geräts ist nicht erlaubt.'));
  async function propWriteAllowed(s, session, obj, pid) {
    if (!SYSTEM_PIDS.includes(pid)) return;
    if (obj === 0) throw systemDenied();
    if (!s.types.has(obj)) {
      let type = -1;
      try { const b = await session.readPropBlock(obj, 1, 1, 1, 2); type = (b[0] << 8) | b[1]; } catch (e) { if (!(e instanceof ProgModeError && e.code === 'refused')) throw e; }
      s.types.set(obj, type >= MIN_APP_OBJECT_TYPE);
    }
    if (!s.types.get(obj)) throw systemDenied();
  }
  const checkBlock = (o, count, write) => {
    int(o.obj, 0, 255, 'obj'); int(o.pid, 0, 255, 'pid'); int(o.start, write ? 1 : 0, 4095, 'start'); int(o.elemSize, 1, 250, 'elemSize');
    if (o.start === 0 && count !== 1) throw invalid('start');
    if (o.start + count - 1 > 4095) throw invalid('count');
    if (count * o.elemSize > MAX_BYTES) throw new DeviceBusError(400, 'tooLarge', N_('Die Anfrage ist zu groß.'));
  };
  const propError = (e, o) => {
    if (e instanceof ProgModeError && e.code === 'refused') return new DeviceBusError(409, 'propRefused', N_('Das Gerät hat den Zugriff auf Objekt {obj}, Eigenschaft {pid} abgelehnt.'), { obj: o.obj, pid: o.pid });
    if (e instanceof ProgModeError && e.code === 'verify') return new DeviceBusError(409, 'propVerify', N_('Das Gerät hat einen anderen Wert zurückgemeldet.'));
    if (e instanceof RangeError) return invalid('elemSize');
    return e;
  };
  const memCheck = (o, length, write) => {
    int(o.address, 0, MAX_MEMORY_END - 1, 'address');
    if (Number.isInteger(length) && length > MAX_BYTES) throw new DeviceBusError(400, 'tooLarge', N_('Die Anfrage ist zu groß.'));
    int(length, 1, MAX_BYTES, 'length');
    if (o.address + length > MAX_MEMORY_END) throw invalid('length');
    if (write && o.system !== true && memoryBlocked(o.address, length)) throw systemDenied();
  };
  const memSegments = (address, length) => (address < 0x10000 && address + length > 0x10000
    ? [{ ext: false, address, length: 0x10000 - address }, { ext: true, address: 0x10000, length: address + length - 0x10000 }]
    : [{ ext: address >= 0x10000, address, length }]);
  const memError = (e) => {
    if (e instanceof ProgModeError && e.code === 'refused') return new DeviceBusError(409, 'memRefused', N_('Das Gerät hat den Speicherzugriff abgelehnt.'));
    if (e instanceof ProgModeError && e.code === 'verify') return new DeviceBusError(409, 'propVerify', N_('Das Gerät hat einen anderen Wert zurückgemeldet.'));
    if (e instanceof ProgModeError && e.code === 'blockTooLong') return new DeviceBusError(400, 'tooLarge', N_('Die Anfrage ist zu groß.'));
    if (e instanceof RangeError) return invalid('length');
    return e;
  };
  const bytesOf = (v) => { if (!(v instanceof Uint8Array) || !v.length) throw invalid('bytes'); if (v.length > MAX_BYTES) throw new DeviceBusError(400, 'tooLarge', N_('Die Anfrage ist zu groß.')); return v; };
  async function func(id, o, state) {
    const s = find(id, o);
    int(o.obj, 0, 255, 'obj'); int(o.pid, 0, 255, 'pid'); int(o.service, 0, 255, 'service');
    const bytes = o.bytes === undefined ? new Uint8Array(0) : o.bytes instanceof Uint8Array ? o.bytes : null;
    if (!bytes || bytes.length > 240) throw invalid('bytes');
    try {
      return await run(s, async (session) => {
        const r = await session.functionProperty(o.obj, o.pid, o.service, [...bytes], { state });
        return { returnCode: r.returnCode, service: r.service, data: r.info ?? new Uint8Array(0) };
      });
    } catch (e) { throw memError(e instanceof ProgModeError && e.code === 'refused' ? new ProgModeError('noReply') : e); }
  }

  return {
    async open({ project, deviceId, address, task = false }) {
      if (isProgramming(project, deviceId, task)) throw new DeviceBusError(409, 'deviceBusy', N_('Das Gerät wird gerade programmiert.'));
      await Promise.all([...sessions.values()].filter((x) => x.project === project && x.deviceId === deviceId).map(drop));
      const s = { id: newId(), project, deviceId, address, task, handle: null, queue: Promise.resolve(), timer: null, maxTimer: null, reopenAt: 0, dead: false, types: new Map() };
      sessions.set(s.id, s);
      try { s.handle = await device.openSession(address, { project }); } catch (e) { sessions.delete(s.id); throw e; }
      arm(s);
      s.maxTimer = setTimer(() => { s.maxTimer = null; void drop(s); }, maxMs);
      s.maxTimer?.unref?.();
      return { sessionId: s.id, idleMs, source: s.handle?.source ?? null };
    },
    async propRead(id, o) {
      const s = find(id, o);
      checkBlock(o, int(o.count, 1, MAX_BYTES, 'count'), false);
      try { return await run(s, (session) => session.readPropBlock(o.obj, o.pid, o.start, o.count, o.elemSize)); } catch (e) { throw propError(e, o); }
    },
    async propWrite(id, o) {
      const s = find(id, o);
      const bytes = bytesOf(o.bytes);
      int(o.elemSize, 1, 250, 'elemSize');
      if (bytes.length % o.elemSize) throw invalid('bytes');
      checkBlock(o, bytes.length / o.elemSize, true);
      try {
        return await run(s, async (session) => {
          if (o.system !== true) await propWriteAllowed(s, session, o.obj, o.pid);
          return { frames: await session.writePropBlock(o.obj, o.pid, o.start, bytes, o.elemSize) };
        });
      } catch (e) { throw propError(e, o); }
    },
    async memRead(id, o) {
      const s = find(id, o);
      memCheck(o, o.length, false);
      try {
        return await run(s, async (session) => {
          const lim = session.limits().read;
          const out = new Uint8Array(o.length);
          let pos = 0;
          for (const seg of memSegments(o.address, o.length)) {
            for (let at = 0; at < seg.length;) {
              const n = Math.min(seg.length - at, seg.ext ? lim.memx : lim.mem);
              const b = seg.ext ? await session.readMemExt(seg.address + at, n) : await session.readMem(seg.address + at, n);
              if (!b) throw new ProgModeError('refused', 'memory');
              out.set(b.subarray(0, n), pos);
              pos += n; at += n;
            }
          }
          return out;
        });
      } catch (e) { throw memError(e); }
    },
    async memWrite(id, o) {
      const s = find(id, o);
      const bytes = bytesOf(o.bytes);
      memCheck(o, bytes.length, true);
      try {
        return await run(s, async (session) => {
          let frames = 0;
          let at = 0;
          for (const seg of memSegments(o.address, bytes.length)) { frames += await session.writeRange({ space: seg.ext ? 'memx' : 'mem', address: seg.address, data: bytes.subarray(at, at + seg.length), verify: true }); at += seg.length; }
          return { frames };
        });
      } catch (e) { throw memError(e); }
    },
    funcCommand: (id, o) => func(id, o, false),
    funcState: (id, o) => func(id, o, true),
    async authorize(id, o) {
      const s = find(id, o);
      int(o.key, 0, 0xffffffff, 'key');
      return run(s, async (session) => ({ level: await session.authorize(o.key) }));
    },
    async deviceDescriptor(id, o) {
      const s = find(id, o);
      return run(s, async (session) => ({ mask: await session.deviceDescriptor() }));
    },
    async restart(id, o) {
      const s = find(id, o);
      const key = `${s.project}\0${s.deviceId}`;
      const t = now();
      for (const [k, at] of restarts) if (t - at >= restartGapMs) restarts.delete(k);
      if (restarts.has(key)) throw new DeviceBusError(429, 'restartTooSoon', N_('Das Gerät wurde gerade erst neu gestartet – bitte kurz warten.'));
      restarts.set(key, t);
      return run(s, async (session) => {
        await session.restart({ wait: false });
        const h = s.handle;
        s.handle = null;
        s.reopenAt = now() + reopenMs;
        s.types.clear();
        await h?.close().catch(() => {});
        return { ok: true };
      });
    },
    async close(id, o) {
      const s = sessions.get(id);
      if (s && s.project === o.project && s.deviceId === o.deviceId) await drop(s);
      return { ok: true };
    },
    async closeFor({ project, deviceId = null }) {
      await Promise.all([...sessions.values()].filter((s) => !s.task && s.project === project && (deviceId === null || s.deviceId === deviceId)).map(drop));
    },
    async closeAll(project = null) { await Promise.all([...sessions.values()].filter((s) => project === null || (!s.task && s.project === project)).map(drop)); },
    size: () => sessions.size,
  };
}
