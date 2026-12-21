import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { renameAsync } from '../fs-retry.js';
import { describeCemi } from '../../../shared/core/cemi-describe.js';
import { CEMI } from '../../../shared/core/cemi.js';
import { createLogFile, defaultIo as sharedIo, LOG_MAX_BYTES, NO_ACTION, fieldCols, errorFields, keyValues } from '../../../shared/server/action-log.js';

export { fieldCols, errorFields, NO_ACTION };
export const TELEGRAM_LOG_NAME = 'telegram.log';
export const TELEGRAM_LOG_MAX_BYTES = LOG_MAX_BYTES;
export const ACTION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const STALL_MS = 1000;
const STALL_TICK_MS = 250;
const text = (v) => { try { return String(v ?? ''); } catch { return '?'; } };

export { describeCemi };

const defaultIo = () => ({ ...sharedIo(), rename: (from, to) => renameAsync(from, to, { maxMs: 2000, log: () => {} }) });

export function createTelegramLog({ file, enabled = () => false, info = () => ({}), now = () => new Date(), io = defaultIo(), maxBytes = TELEGRAM_LOG_MAX_BYTES, flushMs = 250, readWaitMs = 1000, warn = () => {}, newId = () => crypto.randomBytes(6).toString('base64url'), stallMs = STALL_MS, stallTickMs = STALL_TICK_MS, clock = () => performance.now() } = {}) {
  if (!file) throw new Error('createTelegramLog: file fehlt');
  const log = createLogFile({ file, enabled, info, headKey: 'editor', label: 'telegram.log', now, io, maxBytes, flushMs, readWaitMs, warn });
  const { on, stamp, put, flush } = log;
  const open = [];
  const context = new AsyncLocalStorage();
  const peers = new Map();

  let stallTimer = null;
  let lastTick = 0;
  function watchStalls() {
    if (stallTimer || !(stallMs > 0)) return;
    lastTick = clock();
    stallTimer = setInterval(() => {
      try {
        const t = clock();
        const gap = t - lastTick;
        lastTick = t;
        if (gap - stallTickMs >= stallMs) for (const a of open) put([stamp(), a.id, 'NOTE', 'stall', `ms=${Math.round(gap)}`]);
      } catch { }
    }, stallTickMs);
    stallTimer.unref?.();
  }
  const stopStalls = () => { if (stallTimer && !open.length) { clearInterval(stallTimer); stallTimer = null; } };
  const currentId = () => open.at(-1)?.id ?? NO_ACTION;
  const live = (a) => (a && !a.ended && open.includes(a) ? a : null);
  const contextId = () => live(context.getStore())?.id ?? currentId();
  const peerOf = (cemi, out) => {
    try {
      const b = cemi;
      if (!b || b.length < 2) return null;
      const o = 2 + b[1];
      if (b.length < o + 6) return null;
      const group = !!(b[o + 1] & 0x80);
      const dst = (b[o + 4] << 8) | b[o + 5];
      const src = (b[o + 2] << 8) | b[o + 3];
      if (group) return `g:${dst}`;
      return out || b[0] === CEMI.L_DATA_CON ? `i:${dst}` : `i:${src}`;
    } catch { return null; }
  };
  const frameId = (cemi, out) => { const k = peerOf(cemi, out); const a = k ? live(peers.get(k)) : null; return a ? a.id : contextId(); };

  function op(id, event, fields) { try { put([stamp(), id, 'OP', event, ...fieldCols(fields)]); } catch { } }

  function begin(meta = {}) {
    let id;
    let fields = {};
    try { ({ id = newId(), ...fields } = meta ?? {}); } catch { id = text(Math.random()); }
    const a = { id, ended: false, outcome: null };
    open.push(a);
    const within = (fn) => context.run(a, fn);
    op(id, 'begin', fields);
    watchStalls();
    return {
      id,
      device: (event, f) => op(id, event, f),
      note: (event, f) => { try { put([stamp(), id, 'NOTE', event, ...fieldCols(f)]); } catch { } },
      result: (outcome) => { a.outcome = outcome; },
      within,
      end(outcome = a.outcome ?? { result: 'ok' }) {
        if (a.ended) return;
        a.ended = true;
        const i = open.indexOf(a);
        if (i >= 0) open.splice(i, 1);
        for (const [k, v] of [...peers]) if (v === a) peers.delete(k);
        stopStalls();
        try {
          const { error, ...rest } = outcome ?? {};
          const e = errorFields(error);
          op(id, 'end', { ...rest, ...(e && { code: e.code, error: e }) });
        } catch { }
      },
    };
  }

  async function run(meta, fn) {
    const action = begin(meta);
    return action.within(async () => {
      try {
        const r = await fn(action);
        action.end();
        return r;
      } catch (e) {
        action.end(e?.name === 'AbortError' ? { result: 'cancelled' } : { result: 'error', error: e });
        throw e;
      }
    });
  }

  async function actions() {
    const byId = new Map();
    let head = null;
    for await (const line of log.linesOf(await log.files())) {
      const c = line.split('\t');
      if (c[2] === 'HEAD') { head = line; continue; }
      const id = c[1];
      if (!id || id === NO_ACTION) continue;
      let a = byId.get(id);
      if (!a) { a = { id, kind: null, device: null, product: null, app: null, project: null, startedAt: c[0], finishedAt: null, result: null, code: null, error: null, lines: 0, open: false, head }; byId.set(id, a); }
      a.lines++;
      if (c[2] !== 'OP') continue;
      const kv = keyValues(c.slice(4));
      if (c[3] === 'begin') { a.startedAt = c[0]; a.head = head; for (const k of ['kind', 'device', 'product', 'app', 'project']) a[k] = kv[k] ?? null; }
      else if (c[3] === 'end') { a.finishedAt = c[0]; a.result = kv.result ?? null; a.code = kv.code ?? null; a.error = kv.error ?? null; }
    }
    for (const a of open) byId.get(a.id) && (byId.get(a.id).open = true);
    return [...byId.values()].reverse();
  }

  async function writeAction(idOrEntry, out) {
    const id = typeof idOrEntry === 'object' && idOrEntry ? idOrEntry.id : String(idOrEntry);
    if (!ACTION_ID_RE.test(id)) return null;
    const entry = typeof idOrEntry === 'object' && idOrEntry ? idOrEntry : (await actions()).find((a) => a.id === id);
    if (!entry) return null;
    try {
      await log.pushTo(out, `${entry.head ?? log.headerLine({ note: 'header-missing' }).trimEnd()}\n`);
      for await (const line of log.linesOf(await log.files())) {
        if (line.split('\t', 3)[1] === id) await log.pushTo(out, `${line}\n`);
      }
    } catch (e) { if (e?.name !== 'AbortError') throw e; }
    return entry;
  }

  function actionFileName(entry) {
    const when = String(entry.startedAt ?? '').slice(0, 19).replace(/[-:]/g, '').replace('T', '-') || 'unbekannt';
    const part = (v, fallback) => (String(v ?? '').split(',')[0].replace(/[^A-Za-z0-9._-]/g, '_') || fallback);
    return `telegram-${when}-${part(entry.device, 'bus')}-${part(entry.kind, 'aktion')}.log`;
  }

  return {
    enabled: on,
    file,
    frame({ dir, cemi, conn = '', own = '' }) {
      try {
        if (!on()) { log.resetHeader(); return; }
        const d = describeCemi(cemi);
        put([stamp(), frameId(cemi, dir === 'out'), 'FRAME', dir === 'out' ? '→' : '←', d.msg, conn, own || '-', d.src, d.dst, d.service, d.transport, d.hex]);
      } catch { }
    },
    conn(event, conn = '', fields = {}) { try { put([stamp(), contextId(), 'CONN', event, conn, ...fieldCols(fields)]); } catch { } },
    note(cemi) {
      try {
        const a = live(context.getStore());
        const k = a ? peerOf(cemi, true) : null;
        if (k) peers.set(k, a);
      } catch { }
    },
    begin, run,
    flush,
    status: log.status,
    actions, writeAll: log.writeAll, writeAction, actionFileName,
  };
}
