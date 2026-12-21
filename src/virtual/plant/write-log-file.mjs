import fs from 'node:fs';
import { N_ } from '../bridge/editor-core.mjs';
import { writeFileAtomic, writeFileAtomicSync, readFileSync, moveFileSync, freeAsideName } from './fs-atomic.mjs';
import { jsonText } from './json-text.mjs';

export const WRITE_LOG_FORMAT = 'openknx-virtual-writes';
export const WRITE_LOG_VERSION = 1;

export const writeLogFileFor = (statePath) => String(statePath).replace(/(\.state)?\.(json|xml)$/i, '') + '.writes.json';

export function createWriteLogFile(file, { collect, delayMs = 500, retryMs = 3000, fsImpl = fs, log = null } = {}) {
  let timer = null;
  let written = null;
  let chain = Promise.resolve();
  let failed = false;
  let readOnly = false;
  const text = () => {
    const devices = collect();
    return Object.keys(devices).length ? jsonText({ format: WRITE_LOG_FORMAT, formatVersion: WRITE_LOG_VERSION, devices }, { width: 400 }) : null;
  };
  function aside(reason, params = {}) {
    let alt;
    try { alt = freeAsideName(file.replace(/\.json$/i, '.alt.json'), { fsImpl }); moveFileSync(file, alt, { fsImpl }); } catch (e) {
      readOnly = true;
      log?.(N_('Das Schreibprotokoll „{file}“ lässt sich nicht beiseitelegen: {reason}'), { file, reason: e?.message ?? String(e) });
      return;
    }
    log?.(reason, { file, alt, ...params });
  }
  function read() {
    readOnly = false;
    let content;
    try { content = String(readFileSync(file, { fsImpl })); } catch (e) {
      if (e?.code === 'ENOENT') { written = null; return new Map(); }
      readOnly = true;
      log?.(N_('Das Schreibprotokoll „{file}“ lässt sich nicht lesen: {reason}. Es wird in dieser Sitzung nicht gespeichert, damit das gespeicherte erhalten bleibt'), { file, reason: e?.message ?? String(e) });
      return new Map();
    }
    let raw;
    try { raw = JSON.parse(content); } catch (e) { aside(N_('Das Schreibprotokoll „{file}“ ist kein gültiges JSON ({reason}) und wurde als „{alt}“ beiseitegelegt'), { reason: e.message }); return new Map(); }
    if (raw?.format !== WRITE_LOG_FORMAT || !Number.isInteger(raw.formatVersion) || raw.formatVersion > WRITE_LOG_VERSION || raw.devices === null || typeof raw.devices !== 'object') {
      aside(N_('Die Datei „{file}“ ist kein (oder ein neueres) Schreibprotokoll von OpenKNX Virtual und wurde als „{alt}“ beiseitegelegt'));
      return new Map();
    }
    written = content;
    return new Map(Object.entries(raw.devices).filter(([, v]) => Array.isArray(v?.entries)).map(([k, v]) => [k, v.entries]));
  }
  function fail(e) {
    if (!failed) log?.(N_('Das Schreibprotokoll „{file}“ lässt sich nicht schreiben: {reason}'), { file, reason: e?.message ?? String(e) });
    failed = true;
  }
  function retryLater() {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void run(false); }, retryMs);
    timer.unref?.();
  }
  const run = (sync) => {
    clearTimeout(timer); timer = null;
    if (readOnly) return Promise.resolve();
    const out = text();
    if (out === null || out === written) return Promise.resolve();
    if (sync) {
      try { writeFileAtomicSync(file, out, { fsImpl }); written = out; failed = false; } catch (e) { fail(e); }
      return Promise.resolve();
    }
    chain = chain.then(async () => {
      try { await writeFileAtomic(file, out, { fsImpl }); written = out; failed = false; } catch (e) { fail(e); retryLater(); }
    });
    return chain;
  };
  return {
    read,
    get readOnly() { return readOnly; },
    touch() { if (timer === null) { timer = setTimeout(() => { run(false); }, delayMs); timer.unref?.(); } },
    flush: () => run(false).then(() => chain),
    flushSync: () => run(true),
    dispose() { clearTimeout(timer); timer = null; },
  };
}
