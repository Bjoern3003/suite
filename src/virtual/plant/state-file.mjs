import fs from 'node:fs';
import { N_ } from '../bridge/editor-core.mjs';
import { writeFileAtomic, writeFileAtomicSync, removeFile, removeFileSync, moveFileSync, readFileSync, freeAsideName } from './fs-atomic.mjs';
import { jsonText } from './json-text.mjs';

export const STATE_FORMAT = 'openknx-virtual-state';
export const STATE_VERSION = 1;
export const STATE_WRITE_DELAY_MS = 500;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export const stateFileFor = (configFile) => String(configFile).replace(/(\.json)?$/i, '.state.json');
export const asideFileFor = (file) => String(file).replace(/\.state\.json$/i, '.alt.state.json');

export const EXTERNAL_CHANGE = 'EXTERNAL_CHANGE';

export function createStateFile(file, { collect = () => null, render = null, keepEmpty = false, checkDisk = false, log = null, delayMs = STATE_WRITE_DELAY_MS, maxWaitMs = 5000, retryMs = 3000, maxMs, fsImpl = fs, sleep, now = Date.now } = {}) {
  const records = new Map();
  const touched = new Set();
  let timer = null;
  let firstAt = 0;
  let written = null;
  let changed = false;
  let chain = Promise.resolve();
  let failed = false;
  let readOnly = false;
  let external = false;
  const io = { fsImpl, now, log, ...(sleep ? { sleep } : {}), ...(maxMs !== undefined ? { maxMs } : {}) };

  const text = () => (render ? render(records) : jsonText({ format: STATE_FORMAT, formatVersion: STATE_VERSION, devices: Object.fromEntries([...records].sort(([a], [b]) => (a < b ? -1 : 1))) }));

  function aside(reason) {
    const alt = freeAsideName(asideFileFor(file), io);
    try { moveFileSync(file, alt, io); } catch (e) { log?.(N_('Die Zustandsdatei „{file}“ lässt sich nicht beiseitelegen: {reason}'), { file, reason: e.message }); return; }
    log?.(reason.text, { file, alt, ...reason.params });
  }

  function read() {
    records.clear();
    let raw;
    let content;
    readOnly = false;
    try { content = String(readFileSync(file, io)); } catch (e) {
      if (e?.code === 'ENOENT') { written = null; return records; }
      readOnly = true;
      log?.(N_('Die Zustandsdatei „{file}“ lässt sich nicht lesen: {reason}. Der Zustand wird in dieser Sitzung nicht gespeichert, damit der gespeicherte erhalten bleibt'), { file, reason: e?.message ?? String(e) });
      return records;
    }
    try { raw = JSON.parse(content); } catch (e) {
      aside({ text: N_('Die Zustandsdatei „{file}“ ist kein gültiges JSON ({reason}) und wurde als „{alt}“ beiseitegelegt'), params: { reason: e.message } });
      return records;
    }
    if (!isObj(raw) || raw.format !== STATE_FORMAT || !isObj(raw.devices) || !Number.isInteger(raw.formatVersion)) {
      aside({ text: N_('Die Datei „{file}“ ist keine Zustandsdatei von OpenKNX Virtual und wurde als „{alt}“ beiseitegelegt'), params: {} });
      return records;
    }
    if (raw.formatVersion > STATE_VERSION) {
      aside({ text: N_('Die Zustandsdatei „{file}“ hat die neuere Version {version} (unterstützt: {supported}) und wurde als „{alt}“ beiseitegelegt'), params: { version: raw.formatVersion, supported: STATE_VERSION } });
      return records;
    }
    for (const [serial, rec] of Object.entries(raw.devices)) records.set(serial, rec);
    written = text();
    changed = false;
    return records;
  }

  function arm(ms) {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void flush(); }, ms);
    timer.unref?.();
  }
  function schedule() {
    changed = true;
    const t = now();
    if (!firstAt) firstAt = t;
    arm(Math.max(0, Math.min(delayMs, firstAt + maxWaitMs - t)));
  }
  function gather() {
    for (const serial of touched) {
      const rec = collect(serial);
      if (rec === null || rec === undefined) records.delete(serial); else records.set(serial, rec);
    }
    touched.clear();
  }

  function diskUnchanged() {
    if (!checkDisk) return true;
    let current = null;
    try { current = String(readFileSync(file, io)); } catch (e) { if (e?.code !== 'ENOENT') throw e; }
    if (current === written) return true;
    external = true;
    readOnly = true;
    log?.(N_('Die Anlagendatei „{file}“ wurde seit dem Start außerhalb geändert; sie wird in dieser Sitzung nicht überschrieben, Änderungen an der Anlage werden nicht gespeichert'), { file });
    return false;
  }

  async function writeNow() {
    if (readOnly) return !external;
    if (!diskUnchanged()) return false;
    const out = text();
    if (!records.size && !keepEmpty) { if (written !== null) await removeFile(file, io); written = null; } else if (out !== written) { await writeFileAtomic(file, out, io); written = out; }
    return true;
  }
  function flush() {
    clearTimeout(timer);
    timer = null;
    chain = chain.then(async () => {
      gather();
      firstAt = 0;
      if (!changed) return;
      try {
        await writeNow();
        changed = false;
        failed = false;
      } catch (e) {
        if (!failed) log?.(N_('Die Zustandsdatei „{file}“ lässt sich nicht schreiben: {reason}'), { file, reason: e?.message ?? String(e) });
        failed = true;
        arm(retryMs);
      }
    });
    return chain;
  }
  function flushSync() {
    clearTimeout(timer);
    timer = null;
    gather();
    firstAt = 0;
    if (!changed || readOnly) return;
    try {
      if (!diskUnchanged()) { changed = false; return; }
      if (!records.size && !keepEmpty) { if (written !== null) removeFileSync(file, io); written = null; } else { const out = text(); if (out !== written) { writeFileAtomicSync(file, out, io); written = out; } }
      changed = false;
    } catch (e) { log?.(N_('Die Zustandsdatei „{file}“ lässt sich nicht schreiben: {reason}'), { file, reason: e?.message ?? String(e) }); }
  }

  function adopt(initial, fileText = null) {
    records.clear();
    for (const [k, v] of initial) records.set(k, v);
    written = fileText;
    changed = fileText === null;
  }
  function save() {
    clearTimeout(timer);
    timer = null;
    const run = chain.then(async () => {
      gather();
      firstAt = 0;
      const done = await writeNow();
      changed = false;
      failed = false;
      if (!done) throw Object.assign(new Error(`${EXTERNAL_CHANGE}: ${file}`), { code: EXTERNAL_CHANGE });
    });
    chain = run.catch(() => {});
    return run;
  }

  return {
    file, records, read, flush, flushSync, adopt, save,
    get dirty() { return !readOnly && (changed || touched.size > 0); },
    get readOnly() { return readOnly; },
    get external() { return external; },
    set(serial, record) { records.set(serial, record); touched.delete(serial); schedule(); },
    delete(serial) { records.delete(serial); touched.delete(serial); schedule(); },
    clear() { records.clear(); touched.clear(); schedule(); },
    touch(serial) { touched.add(serial); schedule(); },
    dispose() { clearTimeout(timer); timer = null; },
  };
}
