import { dptInfo, dptRange } from '../../shared/core/dpt-spec.js';
import { encodeDpt, decodeDpt } from './dpt-codec.js';

export const TESTSUITE_ADDIN_ID = 'OpenKNX-Testsuite';
export const TESTS_ENTRY = 'tests';
export const LEGACY_SUITE_ENTRY = 'suite';
export const TEST_ENTRY_PREFIX = 'test-';
export const FORMAT_VERSION = 1;

export const KIND = Object.freeze({ send: 'send', check: 'check', read: 'read', pause: 'pause' });
export const KINDS = Object.freeze(Object.values(KIND));
export const COND = Object.freeze({ eq: 'eq', range: 'range', any: 'any' });
export const CONDS = Object.freeze(Object.values(COND));

export const DEFAULT_READ_TIMEOUT_MS = 3000;
export const DEFAULT_PAUSE_MS = 500;
export const PAUSE_SEC_MAX = 99999;
export const PAUSE_MS_MAX = 999;
export const READ_TIMEOUT_SEC_MIN = 1;
export const READ_TIMEOUT_SEC_MAX = 600;
export const STEPS_MAX = 500;
export const GA_MAX = 65535;
export const HEX_MAX = 14;
export const ENTRY_MAX_BYTES = 1024 * 1024;

export const STEP_STATE = Object.freeze({ pending: 'pending', active: 'active', done: 'done', failed: 'failed', suspended: 'suspended' });
export const RUN_STATE = Object.freeze({ running: 'running', done: 'done', failed: 'failed', stopped: 'stopped' });
export const RUN_REASON = Object.freeze({ noAnswer: 'noAnswer', send: 'send', invalid: 'invalid', unknownKind: 'unknownKind', undecodable: 'undecodable' });

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isInt = (v) => Number.isInteger(v);
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

export function newId(rand = Math.random) {
  let s = '';
  for (let i = 0; i < 8; i++) s += ALPHABET[Math.min(ALPHABET.length - 1, Math.floor(rand() * ALPHABET.length))];
  return s;
}

export const testEntryName = (id) => `${TEST_ENTRY_PREFIX}${id}`;

function freshId(used, rand) {
  let id;
  do id = newId(rand); while (used.has(id));
  used.add(id);
  return id;
}

export const emptySuite = () => ({ version: FORMAT_VERSION, folders: [] });
export const newFolder = (name = '', id = newId()) => ({ id, name, tests: [] });
export const newTest = (name = '', id = newId()) => ({ id, name });

export const emptyTest = (id = newId()) => ({ version: FORMAT_VERSION, id, steps: [] });

export function newStep(kind, id = newId()) {
  switch (kind) {
    case KIND.send: return { id, kind, ga: null, dpt: '', input: null };
    case KIND.check: return { id, kind, ga: null, dpt: '', cond: COND.eq, input: null, from: 0, to: 0, wait: false, timeoutMs: DEFAULT_READ_TIMEOUT_MS, mayFail: false };
    case KIND.read: return { id, kind, ga: null, wait: true, timeoutMs: DEFAULT_READ_TIMEOUT_MS, mayFail: false };
    case KIND.pause: return { id, kind, sec: 0, ms: DEFAULT_PAUSE_MS };
    default: return null;
  }
}

function normStep(raw, id) {
  const base = { ...raw, id };
  if (typeof raw.name !== 'string') delete base.name;
  const d = newStep(raw.kind, id);
  if (!d) return base;
  const out = { ...base };
  for (const k of Object.keys(d)) if (raw[k] === undefined) out[k] = d[k];
  if (raw.kind === KIND.pause && raw.ms === undefined && isNum(raw.sec)) out.ms = 0;
  return out;
}

const versionOf = (raw) => (isNum(raw.version) && raw.version >= 1 ? raw.version : FORMAT_VERSION);

export function normalizeSuite(raw, rand = Math.random) {
  if (!isObj(raw)) return null;
  const usedFolders = new Set();
  const usedTests = new Set();
  const folders = (Array.isArray(raw.folders) ? raw.folders : []).filter(isObj).map((f) => {
    const id = typeof f.id === 'string' && f.id && !usedFolders.has(f.id) ? (usedFolders.add(f.id), f.id) : freshId(usedFolders, rand);
    const tests = (Array.isArray(f.tests) ? f.tests : []).filter(isObj).map((x) => {
      const tid = typeof x.id === 'string' && x.id && !usedTests.has(x.id) ? (usedTests.add(x.id), x.id) : freshId(usedTests, rand);
      return { ...x, id: tid, name: typeof x.name === 'string' ? x.name : '' };
    });
    return { ...f, id, name: typeof f.name === 'string' ? f.name : '', tests };
  });
  return { ...raw, version: versionOf(raw), folders };
}

export function normalizeTest(raw, fallbackId = '', rand = Math.random) {
  if (!isObj(raw)) return null;
  const used = new Set();
  const steps = (Array.isArray(raw.steps) ? raw.steps : []).filter(isObj).map((s) => {
    const id = typeof s.id === 'string' && s.id && !used.has(s.id) ? (used.add(s.id), s.id) : freshId(used, rand);
    return normStep(s, id);
  });
  const id = typeof raw.id === 'string' && raw.id ? raw.id : (fallbackId || newId(rand));
  return { ...raw, version: versionOf(raw), id, steps };
}

export function parseEntry(bytes) {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
}
export const parseSuite = (bytes, rand) => normalizeSuite(parseEntry(bytes), rand);
export const parseTest = (bytes, id = '', rand) => normalizeTest(parseEntry(bytes), id, rand);
export const serializeEntry = (obj) => new TextEncoder().encode(JSON.stringify(obj));
export const entryFits = (bytes) => bytes.length <= ENTRY_MAX_BYTES;

const mapFolders = (suite, fn) => ({ ...suite, folders: suite.folders.map(fn) });

export const addFolder = (suite, name, id = newId()) => ({ ...suite, folders: [...suite.folders, newFolder(name, id)] });
export const renameFolder = (suite, id, name) => mapFolders(suite, (f) => (f.id === id ? { ...f, name } : f));
export const removeFolder = (suite, id) => ({ ...suite, folders: suite.folders.filter((f) => f.id !== id) });
export const testIdsOfFolder = (suite, id) => (suite.folders.find((f) => f.id === id)?.tests ?? []).map((x) => x.id);
export const addTest = (suite, folderId, name, id = newId()) => mapFolders(suite, (f) => (f.id === folderId ? { ...f, tests: [...f.tests, newTest(name, id)] } : f));
export const renameTest = (suite, id, name) => mapFolders(suite, (f) => ({ ...f, tests: f.tests.map((x) => (x.id === id ? { ...x, name } : x)) }));
export const removeTest = (suite, id) => mapFolders(suite, (f) => ({ ...f, tests: f.tests.filter((x) => x.id !== id) }));
export function findTest(suite, id) {
  for (const folder of suite.folders) { const test = folder.tests.find((x) => x.id === id); if (test) return { folder, test }; }
  return null;
}

export function insertInList(list, items, target = null) {
  if (!items.length) return list;
  const refId = target?.before ?? target?.after;
  let at = refId === undefined ? -1 : list.findIndex((x) => x.id === refId);
  if (at < 0) at = list.length; else if (target.after !== undefined) at += 1;
  return [...list.slice(0, at), ...items, ...list.slice(at)];
}
export function removeFromList(list, ids) {
  const set = new Set(ids);
  return list.some((x) => set.has(x.id)) ? list.filter((x) => !set.has(x.id)) : list;
}
export function moveInList(list, ids, target = null) {
  const set = new Set(ids);
  const picked = list.filter((x) => set.has(x.id));
  if (!picked.length) return list;
  const refId = target?.before ?? target?.after;
  if (refId !== undefined && (set.has(refId) || !list.some((x) => x.id === refId))) return list;
  const rest = list.filter((x) => !set.has(x.id));
  const out = insertInList(rest, picked, target);
  return out.every((x, i) => x === list[i]) ? list : out;
}
export function moveByInList(list, ids, delta) {
  const set = new Set(ids);
  const out = [...list];
  const sel = (i) => set.has(out[i].id);
  if (delta < 0) { for (let i = 1; i < out.length; i++) if (sel(i) && !sel(i - 1)) [out[i - 1], out[i]] = [out[i], out[i - 1]]; }
  else { for (let i = out.length - 2; i >= 0; i--) if (sel(i) && !sel(i + 1)) [out[i + 1], out[i]] = [out[i], out[i + 1]]; }
  return out.every((x, i) => x === list[i]) ? list : out;
}

const withSteps = (test, steps) => (steps === test.steps ? test : { ...test, steps });
export const canAddSteps = (test, n = 1) => test.steps.length + n <= STEPS_MAX;
export const insertSteps = (test, items, target = null) => withSteps(test, insertInList(test.steps, items, target));
export const removeSteps = (test, ids) => withSteps(test, removeFromList(test.steps, ids));
export const moveSteps = (test, ids, target = null) => withSteps(test, moveInList(test.steps, ids, target));
export const moveStepsBy = (test, ids, delta) => withSteps(test, moveByInList(test.steps, ids, delta));
export function copySteps(steps, taken = [], rand = Math.random) {
  const used = new Set(taken.map((x) => x.id));
  return steps.map((s) => ({ ...structuredClone(s), id: freshId(used, rand) }));
}
export const addTestAfter = (suite, afterId, name, id = newId()) => mapFolders(suite, (f) => {
  const at = f.tests.findIndex((x) => x.id === afterId);
  return at < 0 ? f : { ...f, tests: [...f.tests.slice(0, at + 1), newTest(name, id), ...f.tests.slice(at + 1)] };
});
export const isSuspended = (step) => step?.suspended === true;
function patched(step, patch) {
  const next = { ...step, ...patch };
  if ('suspended' in patch && patch.suspended !== true) delete next.suspended;
  return next;
}
export const updateStep = (test, id, patch) => ({ ...test, steps: test.steps.map((s) => (s.id === id ? patched(s, patch) : s)) });

export const GA_STEP_KINDS = Object.freeze([KIND.send, KIND.check, KIND.read]);
export function convertStep(step, kind) {
  if (!GA_STEP_KINDS.includes(step?.kind) || !GA_STEP_KINDS.includes(kind) || step.kind === kind) return step;
  const std = newStep(kind, step.id);
  const out = { ...step, kind };
  for (const k of ['input', 'cond', 'from', 'to', 'wait', 'timeoutMs', 'mayFail']) if (!(k in std)) delete out[k];
  for (const k of Object.keys(std)) if (out[k] === undefined) out[k] = std[k];
  return out;
}

export function dataOf(dpt, input) {
  if (!isObj(input)) return { error: 'noValue' };
  const bits = dptInfo(dpt)?.bits ?? null;
  if (Array.isArray(input.hex) || ArrayBuffer.isView(input.hex)) {
    const bytes = Array.from(input.hex);
    if (!bytes.length || bytes.length > HEX_MAX || bytes.some((b) => !isInt(b) || b < 0 || b > 255)) return { error: 'badHex' };
    const small = bits !== null ? bits <= 6 : bytes.length === 1 && bytes[0] <= 0x3f;
    if (small && (bytes.length !== 1 || bytes[0] > 0x3f)) return { error: 'range' };
    return { data: bytes, small };
  }
  if (!('value' in input)) return { error: 'noValue' };
  const r = encodeDpt(dpt, input.value);
  if (!r) return { error: 'noCodec' };
  if (r.error) return { error: r.error };
  return { data: [...r.bytes], small: r.bits <= 6 };
}
export const stepData = (step) => (step && (step.kind === KIND.send || step.kind === KIND.check) ? dataOf(step.dpt, step.input) : { error: 'noValue' });

export function fitsDpt(dpt, input) {
  if (!dpt || !isObj(input)) return true;
  if (hasHex(input)) return !decodeDpt(dpt, Array.from(input.hex))?.error;
  return !dataOf(dpt, input).error;
}

export const isRangeDpt = (dpt) => dptRange(dpt) !== null;

export const effectiveDpt = (step) => (isObj(step) && typeof step.dpt === 'string' ? step.dpt : '');

export function resolveStep(step) {
  if (!isObj(step) || (step.kind !== KIND.send && step.kind !== KIND.check)) return step;
  const dpt = effectiveDpt(step);
  if (dpt && hasHex(step.input)) {
    const d = decodeDpt(dpt, Array.from(step.input.hex));
    if (d && !d.error && 'value' in d) return { ...step, input: { value: d.value } };
  }
  return step;
}

const secMs = (s) => (isNum(s.sec) ? s.sec : 0) * 1000 + (isNum(s.ms) ? s.ms : 0);
export const pauseMs = (step) => (step?.kind === KIND.pause ? secMs(step) : 0);
export const canFail = (step) => step?.kind === KIND.check || (step?.kind === KIND.read && step.wait === true);
export const continuesAfterFailure = (step) => canFail(step) && step.mayFail === true;

const hasHex = (input) => isObj(input) && (Array.isArray(input.hex) || ArrayBuffer.isView(input.hex));

export function validateStep(step) {
  const errors = [];
  if (!isObj(step) || !KINDS.includes(step.kind)) return ['unknownKind'];
  const needGa = () => { if (!(isInt(step.ga) && step.ga >= 0 && step.ga <= GA_MAX)) errors.push('noGa'); };
  const needTimeout = () => {
    if (step.wait === true && !(isInt(step.timeoutMs) && step.timeoutMs >= READ_TIMEOUT_SEC_MIN * 1000 && step.timeoutMs <= READ_TIMEOUT_SEC_MAX * 1000)) errors.push('badTimeout');
  };
  const needValue = () => {
    if (!isObj(step.input)) { errors.push('noValue'); return; }
    if (stepData(step).error) { errors.push('badValue'); return; }
    if (hasHex(step.input) && step.dpt && decodeDpt(step.dpt, Array.from(step.input.hex))?.error) errors.push('badValue');
  };
  const needDpt = () => { if (!step.dpt) errors.push('noDpt'); };
  switch (step.kind) {
    case KIND.send:
      needGa();
      if (!hasHex(step.input)) needDpt();
      needValue();
      break;
    case KIND.check:
      needGa();
      if (!CONDS.includes(step.cond)) errors.push('badCond');
      else if (step.cond === COND.eq) {
        if (!hasHex(step.input)) needDpt();
        needValue();
      } else if (step.cond === COND.range) {
        needDpt();
        if (step.dpt && !isRangeDpt(step.dpt)) errors.push('noRangeDpt');
        if (!isNum(step.from) || !isNum(step.to) || step.from > step.to) errors.push('badRange');
      }
      needTimeout();
      break;
    case KIND.read:
      needGa();
      needTimeout();
      break;
    case KIND.pause:
      if (!(isInt(step.sec) && step.sec >= 0 && step.sec <= PAUSE_SEC_MAX && isInt(step.ms) && step.ms >= 0 && step.ms <= PAUSE_MS_MAX)) errors.push('badPause');
      break;
  }
  return errors;
}

const norm = (r) => ({ data: Array.from(r.data ?? []), small: r.small === true });
const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

export function evaluateCheck(step, received) {
  const errors = step?.kind === KIND.check ? validateStep(step) : ['unknownKind'];
  if (errors.length) return { ok: false, reason: { code: 'invalid', errors } };
  if (!received || !received.data) return { ok: false, reason: { code: 'noValue' } };
  const got = norm(received);
  if (step.cond === COND.any) return { ok: true };
  const undecodable = { ok: false, reason: { code: RUN_REASON.undecodable, received: got } };
  if (step.cond === COND.eq) {
    if (step.dpt) { const d = decodeDpt(step.dpt, got.data); if (d?.error) return undecodable; }
    const expected = norm(stepData(step));
    return sameBytes(expected.data, got.data) ? { ok: true } : { ok: false, reason: { code: 'mismatch', expected, received: got } };
  }
  const dec = decodeDpt(step.dpt, got.data);
  if (!dec || dec.error || typeof dec.value !== 'number') return undecodable;
  const r = (x) => (dptInfo(step.dpt)?.format?.replace(/ ?Z8$/, '') === 'F32' ? Math.fround(x) : x);
  return r(dec.value) >= r(step.from) && r(dec.value) <= r(step.to) ? { ok: true } : { ok: false, reason: { code: 'outOfRange', from: step.from, to: step.to, received: got, value: dec.value } };
}
