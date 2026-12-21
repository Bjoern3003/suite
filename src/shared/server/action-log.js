import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

export const LOG_MAX_BYTES = 10 * 1024 * 1024;
export const NO_ACTION = '-';
const MAX_PENDING_BYTES = 4 * 1024 * 1024;
const ROTATE_RETRY_MS = 60 * 1000;
const READ_WAIT_MS = 1000;
const RENAME_RETRY = new Set(['EPERM', 'EACCES', 'EBUSY']);

export const upTo = (p, ms) => new Promise((resolve) => { const t = setTimeout(resolve, ms); t.unref?.(); Promise.resolve(p).then(() => { clearTimeout(t); resolve(); }, () => { clearTimeout(t); resolve(); }); });

export const text = (v) => { try { return String(v ?? ''); } catch { return '?'; } };
export const json = (v) => { try { return JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() : x)) ?? text(v); } catch { return text(v); } };
export const clean = (v) => text(v).replace(/[\t\r\n]+/g, ' ');
export const tabs = (cols) => cols.map(clean).join('\t');

export function fieldCols(fields = {}) {
  return Object.entries(fields).filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${typeof v === 'object' ? json(v) : text(v)}`);
}

export function errorFields(e) {
  if (!e) return null;
  if (e instanceof Error) {
    const out = { name: e.name !== 'Error' ? e.name : undefined, code: e.code, message: e.message, detail: e.detail, params: e.params, status: e.status };
    return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined && v !== ''));
  }
  return typeof e === 'object' ? { ...e } : { message: text(e) };
}

export const keyValues = (cols) => Object.fromEntries(cols.map((x) => { const i = x.indexOf('='); return i < 0 ? [x, ''] : [x.slice(0, i), x.slice(i + 1)]; }));

export const defaultIo = () => ({
  async size(file) { try { return (await fs.promises.stat(file)).size; } catch { return 0; } },
  async append(file, data) {
    try { await fs.promises.appendFile(file, data); } catch (e) {
      if (e?.code !== 'ENOENT') throw e;
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.appendFile(file, data);
    }
  },
  async rename(from, to) {
    for (let i = 0; ; i += 1) {
      try { return await fs.promises.rename(from, to); } catch (e) {
        if (!RENAME_RETRY.has(e?.code) || i >= 4) throw e;
        await new Promise((r) => { setTimeout(r, 50 * (i + 1)); });
      }
    }
  },
});

const exists = async (file) => { try { await fs.promises.access(file); return true; } catch { return false; } };

export function createLogFile({ file, enabled = () => false, info = () => ({}), headKey = 'editor', label = 'telegram.log', now = () => new Date(), io = defaultIo(), maxBytes = LOG_MAX_BYTES, flushMs = 250, readWaitMs = READ_WAIT_MS, warn = () => {} } = {}) {
  if (!file) throw new Error('createLogFile: file fehlt');
  let buffer = [];
  let bufferBytes = 0;
  let pending = 0;
  let dropped = 0;
  let timer = null;
  let chain = Promise.resolve();
  let size = null;
  let headerDone = false;
  let warned = false;
  let rotateAfter = 0;
  let wasOn = false;

  const on = () => {
    let v = false;
    try { v = enabled() === true; } catch { v = false; }
    if (v && !wasOn) headerDone = false;
    wasOn = v;
    return v;
  };
  const stamp = () => now().toISOString();

  function headerLine(extra = {}, at = stamp()) {
    let i = {};
    try { i = info() ?? {}; } catch { }
    return `${tabs([at, NO_ACTION, 'HEAD', 'HEAD', ...fieldCols({ [headKey]: i.version || 'Entwicklerversion', build: i.buildTime, platform: i.platform, node: i.node, ...extra })])}\n`;
  }

  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!buffer.length) return chain;
    const data = buffer.join('');
    const bytes = bufferBytes;
    buffer = [];
    bufferBytes = 0;
    pending += bytes;
    chain = chain.then(() => writeChunk(data)).catch(() => {}).then(() => { pending -= bytes; });
    return chain;
  }

  async function writeChunk(data) {
    try {
      if (size === null) size = await io.size(file);
      let out = data;
      if (size >= maxBytes && now().getTime() >= rotateAfter) {
        try {
          await io.rename(file, `${file}.1`);
          size = 0;
          out = headerLine({ rotated: 1 }) + data;
        } catch (e) {
          rotateAfter = now().getTime() + ROTATE_RETRY_MS;
          if (!warned) { warned = true; try { warn(`${label}: ${e?.message ?? e}`); } catch { } }
        }
      }
      if (size >= 3 * maxBytes) return;
      if (dropped > 0) { out += `${tabs([stamp(), NO_ACTION, 'NOTE', 'dropped', `lines=${dropped}`])}\n`; dropped = 0; }
      await io.append(file, out);
      size += Buffer.byteLength(out);
      warned = false;
    } catch (e) {
      size = null;
      if (!warned) { warned = true; try { warn(`${label}: ${e?.message ?? e}`); } catch { } }
    }
  }

  function put(cols) {
    try {
      if (!on()) { headerDone = false; return; }
      if (pending + bufferBytes > MAX_PENDING_BYTES) { dropped += 1; return; }
      let line = '';
      if (!headerDone) { headerDone = true; line += headerLine({}, cols[0]); }
      line += `${tabs(cols)}\n`;
      buffer.push(line);
      bufferBytes += line.length;
      if (bufferBytes >= 64 * 1024) flush();
      else if (!timer) { timer = setTimeout(flush, flushMs); timer.unref?.(); }
    } catch { }
  }
  const resetHeader = () => { headerDone = false; };

  async function files() {
    await upTo(flush(), readWaitMs);
    const list = [];
    for (const f of [`${file}.1`, file]) if (await exists(f)) list.push(f);
    return list;
  }

  async function* linesOf(list) {
    for (const f of list) {
      const input = fs.createReadStream(f, { encoding: 'utf8' });
      const rl = readline.createInterface({ input, crlfDelay: Infinity });
      try { for await (const line of rl) if (line) yield line; } finally { rl.close(); input.destroy(); }
    }
  }

  async function pushTo(out, data) {
    if (out.destroyed || out.writableEnded) throw Object.assign(new Error('Empfänger beendet'), { name: 'AbortError' });
    if (out.write(data)) return;
    await new Promise((resolve) => { const done = () => { out.off('drain', done); out.off('close', done); resolve(); }; out.on('drain', done); out.on('close', done); });
  }

  async function writeAll(out) {
    let total = 0;
    for (const f of await files()) {
      if (out.destroyed) break;
      await new Promise((resolve, reject) => {
        const rs = fs.createReadStream(f);
        const stop = () => { rs.destroy(); resolve(); };
        out.once('close', stop);
        rs.on('data', (chunk) => { total += chunk.length; if (!out.write(chunk)) { rs.pause(); out.once('drain', () => rs.resume()); } });
        rs.on('end', () => { out.off('close', stop); resolve(); });
        rs.on('error', (e) => { out.off('close', stop); rs.destroy(); reject(e); });
      });
    }
    return total;
  }

  return {
    file, on, stamp, put, flush, files, linesOf, headerLine, pushTo, writeAll, resetHeader,
    async status() {
      const list = await files();
      let bytes = 0;
      for (const f of list) { try { bytes += (await fs.promises.stat(f)).size; } catch { } }
      return { enabled: on(), path: file, exists: list.length > 0, size: bytes, files: list.length };
    },
  };
}
