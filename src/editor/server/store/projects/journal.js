import fs from 'node:fs';
import path from 'node:path';
import { unseal } from '../../../../shared/server/vault.js';
import { applyEdits, crc32, decodeFrames, encodeFrame, padPayload, parseRecords, planReplay, sha1 } from '../../../../shared/server/xml-journal.js';
import { renameSync, rmSync, writeFileDurable } from '../../fs-retry.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { StoreError } from './base.js';
import { asMerge, clearBarrier, clearOverlays, hasBarrier, setBarrier, setOverlay } from './deferred.js';
import { rawPath, recoverRawFiles, replaceRawFiles, SECRET, sealFor, syncDir } from './io.js';

export { applyEdits, crc32, decodeFrames, encodeFrame };

export const limits = { entries: 300, bytes: 2 * 1024 * 1024 };
export const setJournalLimits = (l) => Object.assign(limits, { entries: 300, bytes: 2 * 1024 * 1024 }, l);
export const JOURNAL_IDLE_MS = 30000;

export function journalIdleMs() {
  const env = process.env.OPENKNX_JOURNAL_MS;
  return env !== undefined && env !== '' && Number.isFinite(Number(env)) ? Number(env) : JOURNAL_IDLE_MS;
}

export const journalCounts = { appended: 0, mergedFromDoc: 0, replayed: 0, conflicts: 0 };

export const journalFile = (box) => path.join(box.dir, 'knxproj', 'journal');
export const CONFLICT_FILE = /^journal\.konflikt-.+\.json$/;
export function journalConflictFiles(dir) {
  try { return fs.readdirSync(path.join(dir, 'knxproj')).filter((n) => CONFLICT_FILE.test(n)).sort(); } catch { return []; }
}

const states = new Map();
const gens = new Map();
const bump = (dir) => gens.set(dir, (gens.get(dir) ?? 0) + 1);
export const journalGen = (dir) => gens.get(dir) ?? 0;
const live = (dir) => { const st = states.get(dir); if (st && hasBarrier(dir)) return st; states.delete(dir); return null; };
const SYNC_IGNORED = ['EINVAL', 'ENOTSUP', 'EPERM', 'ENOSYS'];

export const journalConflictError = (file) => new StoreError(409, 'Das Änderungsprotokoll passt nicht zum Stand der Projektdatei – es wurde zur Untersuchung beiseitegelegt ({file}). Das Projekt zeigt den Stand der Projektdatei.', { code: 'journalConflict' }, { file });
const foreignError = () => new StoreError(409, 'Das Änderungsprotokoll wurde von außen verändert – bitte das Projekt neu öffnen. Es wird beim nächsten Zugriff nachgespielt.', { code: 'journalForeign' });

function forget(st) {
  clearTimeout(st.timer);
  clearOverlays(st.box.dir);
  states.delete(st.box.dir);
  clearBarrier(st.box.dir);
  bump(st.box.dir);
}

function writeFrame(st, record) {
  const json = Buffer.from(JSON.stringify(record), 'utf8');
  const frame = encodeFrame(sealFor(st.box, st.box.cipher ? padPayload(json) : json));
  const fresh = st.size === 0;
  fs.mkdirSync(path.dirname(st.file), { recursive: true });
  const fd = fs.openSync(st.file, fresh ? 'w' : 'r+', SECRET);
  try {
    if (!fresh) {
      const cur = fs.fstatSync(fd);
      if (cur.size !== (st.fileSize ?? st.size) || (st.ino && cur.ino !== st.ino)) throw Object.assign(foreignError(), { journalForeign: true });
    }
    fs.writeSync(fd, frame, 0, frame.length, st.size);
    try { fs.fsyncSync(fd); } catch (e) { if (!SYNC_IGNORED.includes(e?.code)) throw e; }
    if (fresh) st.ino = fs.fstatSync(fd).ino;
  } catch (e) {
    if (!e?.journalForeign) {
      try { fs.ftruncateSync(fd, st.size); st.fileSize = st.size; } catch {
        try { st.fileSize = fs.fstatSync(fd).size; } catch { st.fileSize = undefined; }
        try { fs.writeSync(fd, Buffer.alloc(4), 0, 4, st.size); fs.fsyncSync(fd); } catch { }
      }
    }
    throw e;
  } finally { fs.closeSync(fd); }
  if (fresh) syncDir(path.dirname(st.file));
  st.size += frame.length;
  st.fileSize = Math.max(st.fileSize ?? 0, st.size);
}

export function appendEntry(box, files, { source = null, version = 0, settled = new Map(), idleMs = journalIdleMs(), onMerged = null, onDrop = null } = {}) {
  let st = live(box.dir);
  if (st && (st.box.cipher !== box.cipher || st.degraded)) { mergeJournal(st); st = null; }
  if (!st) {
    const file = journalFile(box);
    if (fs.existsSync(file)) return false;
    st = { box, file, size: 0, ino: 0, n: 0, files: new Map(), source, version, settled, idleMs, timer: null, onMerged, onDrop };
  }
  const rec = { v: 1, t: 'e', n: st.n + 1, files: files.map((f) => {
    const known = st.files.get(f.name);
    return { f: f.name, bl: known ? known.len : f.baseBytes.length, tl: f.length, ...(f.crc !== undefined && { c: f.crc }), e: f.edits.map((e) => [e.at, e.del, e.ins]), ...(!known && { s: sha1(f.baseBytes) }) };
  }) };
  try { writeFrame(st, rec); } catch (e) {
    if (e?.journalForeign) { st.onDrop?.(); forget(st); st.settled?.delete(box.dir); } else if (st.size === 0) { try { fs.rmSync(st.file, { force: true }); } catch { } }
    throw ioError(e);
  }
  st.n++;
  st.lastMark = undefined;
  bump(box.dir);
  journalCounts.appended++;
  st.source = source;
  st.version = version;
  st.settled = settled;
  st.idleMs = idleMs;
  st.onMerged = onMerged;
  st.onDrop = onDrop;
  for (const f of files) st.files.set(f.name, { len: f.length, abs: rawPath(box, `project/${f.name}`) });
  states.set(box.dir, st);
  setBarrier(box.dir, barrierRun(st), [...st.files.values()].map((f) => f.abs));
  arm(st, st.n >= limits.entries || st.size >= limits.bytes ? 0 : st.idleMs);
  return true;
}

const IO_CODES = new Set(['ENOSPC', 'EIO', 'EBUSY', 'EPERM', 'EACCES', 'EROFS', 'EDQUOT', 'EMFILE', 'ENFILE']);
const isIo = (e) => IO_CODES.has(e?.code) && !(e instanceof StoreError);
const isIoLike = (e) => isIo(e) || e?.extra?.code === 'journalIo';
function ioError(e) {
  if (!isIo(e)) return e;
  const err = new StoreError(500, N_('Die Projektdatei bzw. das Änderungsprotokoll lässt sich nicht schreiben ({detail}) – bitte Speicherplatz und Zugriffsrechte prüfen. Bestätigte Änderungen bleiben im Protokoll erhalten.'), { code: 'journalIo' }, { detail: String(e?.message ?? e) });
  err.cause = e;
  return err;
}

function barrierRun(st) {
  return (opts) => {
    if (states.get(st.box.dir) !== st) return;
    try { mergeJournal(st); } catch (e) {
      if (opts?.soft && isIoLike(e) && states.get(st.box.dir) === st) { degrade(st, e); return; }
      throw e;
    }
  };
}

function degrade(st, cause) {
  const names = [...st.files.keys()];
  const held = st.source?.(st);
  const bytes = held ? names.map((n) => held(n)) : null;
  let map;
  if (bytes && bytes.every(Boolean)) map = new Map(names.map((n, i) => [n, bytes[i]]));
  else {
    let raw;
    let fileLen;
    let parsed;
    let plan;
    try {
      raw = fs.readFileSync(st.file);
      fileLen = raw.length;
      raw = raw.subarray(0, st.size);
      parsed = parseRecords(raw, st.box.cipher);
      if (!parsed.damaged) plan = planReplay(parsed.records, (name) => { const b = fs.readFileSync(rawPath(st.box, `project/${name}`)); return st.box.cipher ? unseal(st.box.cipher, b) : b; });
    } catch (e) { throw ioError(e); }
    if (parsed.damaged) return conflict(st.box, st.file, 'frame in the middle damaged', st, raw, parsed.records);
    if (!plan.ok) return conflict(st.box, st.file, plan.why, st, raw, parsed.records);
    map = new Map(plan.writes.map((w) => [w.name, w.data]));
    st.size = parsed.end;
    st.fileSize = Math.max(fileLen, raw.length);
    st.n = plan.entries;
    st.source = null;
    st.onDrop?.();
    bump(st.box.dir);
  }
  for (const [name, data] of map) setOverlay(st.files.get(name)?.abs ?? rawPath(st.box, `project/${name}`), st.box.dir, data);
  st.degraded = true;
  console.warn(`Projektordner ${st.box.dir}: Zusammenschreiben des Änderungsprotokolls scheitert (${cause?.message ?? cause}) – das Projekt bleibt über das Protokoll lesbar, das Zusammenschreiben wird wiederholt.`);
  arm(st, 5000);
}

function stateFromFile(box, file, settled) {
  const raw = fs.readFileSync(file);
  const parsed = parseRecords(raw, box.cipher);
  const entries = parsed.records.filter((r) => r && r.t === 'e');
  const names = [...new Set(entries.flatMap((e) => e.files.map((f) => f.f)))];
  const st = { box, file, size: parsed.end, fileSize: raw.length, ino: 0, n: entries.length, files: new Map(), source: null, version: 0, settled, idleMs: journalIdleMs(), timer: null, onMerged: null, onDrop: null };
  for (const n of names) {
    const last = entries.flatMap((e) => e.files.filter((f) => f.f === n)).pop();
    st.files.set(n, { len: last.tl, abs: rawPath(box, `project/${n}`) });
  }
  states.set(box.dir, st);
  setBarrier(box.dir, barrierRun(st), [...st.files.values()].map((f) => f.abs));
  return st;
}

function arm(st, ms) {
  clearTimeout(st.timer);
  st.timer = setTimeout(() => {
    st.timer = null;
    if (states.get(st.box.dir) !== st || !hasBarrier(st.box.dir)) return;
    try { mergeJournal(st); } catch (e) {
      if (e?.extra?.code === 'journalConflict') return;
      console.warn(`Projektordner ${st.box.dir}: Zusammenschreiben des Änderungsprotokolls fehlgeschlagen (${e?.message ?? e}) – es bleibt erhalten und wird später erneut versucht.`);
      arm(st, st.degraded ? 5000 : Math.max(st.idleMs, 5000));
    }
  }, ms);
  st.timer.unref?.();
}

export const journalPending = (dir) => !!live(dir);
export const journalVersion = (dir) => live(dir)?.version ?? null;
export function journalStats(dir) { const st = live(dir); return st ? { entries: st.n, bytes: st.size, files: [...st.files.keys()] } : { entries: 0, bytes: 0, files: [] }; }

function commit(st, files, n) {
  if (files.length) {
    const mark = { v: 1, t: 'm', n, files: files.map((f) => ({ f: f.name, tl: f.data.length, s: sha1(f.data) })) };
    const key = JSON.stringify(mark);
    if (st.lastMark !== key) { writeFrame(st, mark); st.lastMark = key; }
    asMerge(() => replaceRawFiles(st.box, files.map((f) => ({ rel: `project/${f.name}`, data: f.data })), { settled: st.settled }));
  }
  rmSync(st.file);
  forget(st);
  syncDir(path.dirname(st.file));
}

function touchSummary(dir) {
  try { const f = path.join(dir, 'summary.json'); if (fs.existsSync(f)) { const now = new Date(); fs.utimesSync(f, now, now); } } catch { }
}

export function mergeJournal(st) {
  try { return asMerge(() => mergeNow(st)); } catch (e) { throw ioError(e); }
}
function recoverForeign(st) {
  const { box, file, settled } = st;
  st.onDrop?.();
  forget(st);
  settled?.delete(box.dir);
  return replayFile(box, file, settled);
}
function mergeNow(st) {
  try { return mergeCore(st); } catch (e) { if (e?.journalForeign) return recoverForeign(st); throw e; }
}
function mergeCore(st) {
  const names = [...st.files.keys()];
  const held = st.source?.(st);
  const bytes = held ? names.map((n) => held(n)) : null;
  if (bytes && bytes.every(Boolean)) {
    commit(st, names.map((name, i) => ({ name, data: bytes[i] })), st.n);
    journalCounts.mergedFromDoc++;
    touchSummary(st.box.dir);
    st.onMerged?.();
    return { source: 'dokument' };
  }
  return replayFile(st.box, st.file, st.settled, st);
}

function replayFile(box0, file, settled, st = null) {
  const box = st ? st.box : box0;
  const state = st ?? { box, file, size: 0, ino: 0, n: 0, files: new Map(), settled, timer: null };
  let raw;
  let fileLen = 0;
  try {
    raw = fs.readFileSync(file);
    fileLen = raw.length;
    if (st) raw = raw.subarray(0, st.size);
  } catch (e) {
    if (e?.code === 'ENOENT') { forget(state); return { source: 'leer' }; }
    throw e;
  }
  const parsed = parseRecords(raw, box.cipher);
  if (parsed.damaged) return conflict(box, file, 'frame in the middle damaged', st, raw, parsed.records);
  if (st && parsed.end < st.size) return conflict(box, file, 'confirmed frame damaged', st, raw, parsed.records);
  state.size = parsed.end;
  state.fileSize = Math.max(fileLen, raw.length);
  const readDisk = (name) => {
    const b = fs.readFileSync(rawPath(box, `project/${name}`));
    return box.cipher ? unseal(box.cipher, b) : b;
  };
  const plan = planReplay(parsed.records, readDisk);
  if (!plan.ok) return conflict(box, file, plan.why, st, raw, parsed.records);
  if (!plan.entries) {
    rmSync(file);
    forget(state);
    syncDir(path.dirname(file));
    return { source: 'leer' };
  }
  commit(state, plan.writes, plan.entries);
  journalCounts.replayed++;
  st?.onDrop?.();
  return { source: 'platte', entries: plan.entries, torn: parsed.torn };
}

function conflict(box, file, why, st = null, raw = null, records = []) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const aside = path.join(path.dirname(file), `journal.konflikt-${stamp}.json`);
  journalCounts.conflicts++;
  console.error(`Änderungsprotokoll ${file}: ${why} – beiseitegelegt als ${path.basename(aside)}, die Projekt-XML bleibt unverändert.`);
  const doc = { reason: why, at: new Date().toISOString(), records: records.filter(Boolean), ...(records.some((r) => !r) && raw && { raw: raw.toString('base64') }) };
  try {
    writeFileDurable(aside, sealFor(box, Buffer.from(JSON.stringify(doc, null, 2), 'utf8')), { mode: SECRET });
    rmSync(file);
  } catch { renameSync(file, `${aside}.raw`); }
  forget(st ?? { box, timer: null });
  syncDir(path.dirname(file));
  st?.onDrop?.();
  throw journalConflictError(path.basename(aside));
}

export function settleJournal(box, settled) {
  const st = live(box.dir);
  if (st) return mergeJournal(st).source;
  const file = journalFile(box);
  if (!fs.existsSync(file)) return false;
  try { return asMerge(() => replayFile(box, file, settled)).source; } catch (e) { throw ioError(e); }
}

export function recoverRaw(box, settled) {
  if (!box?.dir) return;
  const first = settled.get(box.dir) !== box.cipher;
  recoverRawFiles(box, settled);
  if (!first) return;
  try { settleJournal(box, settled); } catch (e) {
    if (isIoLike(e)) { try { degrade(stateFromFile(box, journalFile(box), settled), e); return; } catch (e2) { if (e2?.extra) throw e2; } }
    settled.delete(box.dir);
    throw e;
  }
}

export function discardJournalState(dir) {
  const st = states.get(dir);
  if (st) { st.onDrop?.(); forget(st); } else { clearOverlays(dir); clearBarrier(dir); }
}
