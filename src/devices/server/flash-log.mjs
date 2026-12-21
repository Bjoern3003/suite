import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { describeCemi } from '../../shared/core/cemi-describe.js';
import { createLogFile, NO_ACTION, fieldCols, errorFields, keyValues } from '../../shared/server/action-log.js';

export const FLASH_LOG_NAME = 'flash.log';
export const ACTION_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const SECRET = /pass(word|wort)?|secret|key|token|schl[uü]ssel/i;
const safe = (fields = {}) => Object.fromEntries(Object.entries(fields ?? {}).filter(([k]) => !SECRET.test(k)));

export const sha256Of = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

export function createFlashLog({ file, telegrams = () => false, info = () => ({}), now = () => new Date(), io, maxBytes, flushMs, warn = () => {}, newId = () => `f${crypto.randomBytes(6).toString('base64url')}` } = {}) {
  const log = createLogFile({ file, enabled: () => true, info, headKey: 'devices', label: FLASH_LOG_NAME, now, ...(io && { io }), ...(maxBytes && { maxBytes }), ...(flushMs !== undefined && { flushMs }), warn });
  const { put, stamp } = log;
  const telegramsOn = () => { try { return telegrams() === true; } catch { return false; } };

  function begin(meta = {}) {
    const id = newId();
    let last = null;
    let ended = false;
    try { put([stamp(), id, 'OP', 'begin', ...fieldCols(safe(meta))]); } catch { }
    return {
      id,
      step(phase, fields) { try { if (ended || !phase || phase === last) return; last = phase; put([stamp(), id, 'STEP', phase, ...fieldCols(safe(fields))]); } catch { } },
      note(event, fields) { try { if (!ended) put([stamp(), id, 'NOTE', event, ...fieldCols(safe(fields))]); } catch { } },
      frame(dir, cemi) { try { if (!ended && telegramsOn()) { const d = describeCemi(cemi); put([stamp(), id, 'FRAME', dir === 'out' ? '→' : '←', d.msg, d.src, d.dst, d.service, d.transport, d.hex]); } } catch { } },
      end(outcome = {}) {
        if (ended) return;
        ended = true;
        try {
          const { error, ...rest } = outcome;
          const e = errorFields(error);
          put([stamp(), id, 'OP', 'end', ...fieldCols({ ...safe(rest), ...(e && { code: e.code ?? rest.code, error: e.message ?? e.detail ?? JSON.stringify(e) }) })]);
        } catch { }
      },
    };
  }

  function record(meta, { steps = [], notes = [] } = {}, outcome = {}) {
    const a = begin(meta);
    for (const s of steps) { const { phase, ...f } = s ?? {}; a.step(String(phase ?? ''), f); }
    for (const n of notes) { const { event, ...f } = n ?? {}; a.note(String(event ?? 'note'), f); }
    a.end(outcome);
    return a.id;
  }

  async function actions() {
    const byId = new Map();
    for await (const line of log.linesOf(await log.files())) {
      const c = line.split('\t');
      if (c[2] === 'HEAD') continue;
      const id = c[1];
      if (!id || id === NO_ACTION) continue;
      let a = byId.get(id);
      if (!a) { a = { id, way: null, mode: null, device: null, sn: null, file: null, version: null, startedAt: c[0], finishedAt: null, result: null, code: null, error: null, verify: null, lines: 0, open: false }; byId.set(id, a); }
      a.lines += 1;
      if (c[2] === 'OP') {
        const kv = keyValues(c.slice(4));
        if (c[3] === 'begin') { a.startedAt = c[0]; for (const k of ['way', 'mode', 'device', 'sn', 'file', 'version', 'prev', 'apdu']) a[k] = kv[k] ?? null; }
        else if (c[3] === 'end') { a.finishedAt = c[0]; a.result = kv.result ?? null; a.code = kv.code ?? null; a.error = kv.error ?? null; a.verify = kv.verify ?? a.verify; for (const k of ['pkg', 'rate', 'restartSeen', 'defaultIa']) a[k] = kv[k] ?? null; }
      }
    }
    for (const a of byId.values()) a.open = a.finishedAt === null && openIds.has(a.id);
    return [...byId.values()].reverse();
  }
  const openIds = new Set();
  const beginTracked = (meta) => { const a = begin(meta); openIds.add(a.id); const end = a.end; a.end = (o) => { openIds.delete(a.id); end(o); }; return a; };

  async function writeAction(id, out) {
    if (!ACTION_ID_RE.test(String(id))) return null;
    const entry = (await actions()).find((a) => a.id === id);
    if (!entry) return null;
    try {
      await log.pushTo(out, log.headerLine());
      for await (const line of log.linesOf(await log.files())) if (line.split('\t', 3)[1] === id) await log.pushTo(out, `${line}\n`);
    } catch (e) { if (e?.name !== 'AbortError') throw e; }
    return entry;
  }

  function actionFileName(entry) {
    const when = String(entry.startedAt ?? '').slice(0, 19).replace(/[-:]/g, '').replace('T', '-') || 'unbekannt';
    const part = (v, fallback) => String(v ?? '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 40) || fallback;
    return `flash-${when}-${part(entry.device ?? entry.sn, 'geraet')}-${part(entry.way, 'weg')}.log`;
  }

  return {
    file, telegrams: telegramsOn, begin: beginTracked, record, actions, writeAction, writeAll: log.writeAll, actionFileName, flush: log.flush,
    async status() { const { enabled, ...st } = await log.status(); return { ...st, telegrams: telegramsOn() }; },
  };
}

export function createFlashSettings({ file = null, bakFile = null, fsImpl = fs, rename = (a, b) => fs.renameSync(a, b), log = () => {} } = {}) {
  const read = () => { try { const j = JSON.parse(fsImpl.readFileSync(file, 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : null; } catch { return null; } };
  let on = file ? read()?.flashTelegrams === true : false;
  return {
    get: () => on,
    set(v) {
      on = v === true;
      if (!file) return on;
      try {
        const current = read();
        if (current === null && fsImpl.existsSync(file)) { log('Note: unreadable settings file, the telegram switch is not saved'); return on; }
        fsImpl.mkdirSync(path.dirname(file), { recursive: true });
        if (bakFile && current !== null) fsImpl.copyFileSync(file, bakFile);
        fsImpl.writeFileSync(`${file}.tmp`, JSON.stringify({ ...(current ?? {}), flashTelegrams: on }, null, 2), { mode: 0o600 });
        rename(`${file}.tmp`, file);
      } catch (e) { log(`Note: telegram switch could not be saved: ${e?.message ?? e}`); }
      return on;
    },
  };
}
