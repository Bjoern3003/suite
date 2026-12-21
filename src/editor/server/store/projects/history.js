
import { AsyncLocalStorage } from 'node:async_hooks';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { N_ } from '../../../../shared/core/i18n.js';
import { nextAt, StoreError } from './base.js';
import { isMissing, readOrMissing, unreadableError } from '../read-safe.js';
import { dropSteps, onDropMemory } from './derive.js';
import { late } from './ctx.js';
import { cancelDeferred, overlayOf } from './deferred.js';
import { journalFile, journalPending, journalVersion } from './journal.js';
import { commitStaged, discardStaged, PLAIN, rawPath, readBytes, SECRET, sealFor, stageAtomic, writeAtomic } from './io.js';
import { resetLoaded } from './checks.js';
import { carryAddinData, carryRuntime, changedInstances, detachIds, instancesOf, isInstallationFile, makeMemo, normText, sameNorm, toBytes, toText } from './history-xml.js';
import { applyHunks, diffBytes } from './history-diff.js';
import { TESTSUITE_ADDIN_ID } from '../../../core/testsuite.js';
import { hashValues, setTodoIds, todoIdsOf } from './xml-read.js';
import { linksChangeOf, valuesChangeOf } from './links-undo.js';
import { isProductRel } from '../../../../shared/server/product-places.js';

export const HISTORY_LIMITS = { steps: 200, bytes: 64 * 1024 * 1024, total: 256 * 1024 * 1024, staged: 64 * 1024 * 1024 };
const DROP_REASONS = new Set(['lock', 'delete', 'close', 'takeover']);

class Blob {
  constructor(raw, z = null) { this.raw = raw; this.z = z; this.len = raw ? raw.length : 0; this.sha = null; this.dead = false; this.failed = false; this.packing = false; this.keep = false; }
  get size() { return this.raw ? this.raw.length : this.z.length; }
}
const sha = (buf) => (buf ? crypto.createHash('sha1').update(buf).digest('base64') : '');
const shaOf = (b) => b.sha ?? (b.raw ? (b.sha = sha(b.raw)) : null);
function compact(buf) {
  if (!buf) return null;
  const b = new Blob(null, zlib.deflateSync(buf, { level: 1 }));
  b.len = buf.length;
  b.sha = sha(buf);
  return b;
}
const rawBlob = (buf) => (buf ? new Blob(buf) : null);
const inflate = (b) => (!b ? null : b.raw ?? zlib.inflateSync(b.z));
function sameBlob(a, b) {
  if (a === null || b === null) return a === b;
  if (a === b) return true;
  if (a.len !== b.len) return false;
  if (a.raw && b.raw) return a.raw.equals(b.raw);
  return shaOf(a) === shaOf(b);
}
const blobIs = (a, buf) => (!a ? !buf : !!buf && a.len === buf.length && (a.raw ? a.raw.equals(buf) : a.sha === sha(buf)));
const readRaw = readOrMissing;
const PACK_RATIO = 10;
const HUNK_COST = 24;
function bytesOf(H) {
  const seen = new Set();
  let n = 0;
  const add = (b) => { if (b && !seen.has(b)) { seen.add(b); n += b.raw && !b.failed && !b.keep ? Math.ceil(b.raw.length / PACK_RATIO) : b.size; } };
  for (const s of H.steps) {
    for (const e of s.files.values()) {
      if (e.kind === 'xml') { for (const d of [e.gap, e.fwd]) if (d) { add(d.blob); n += HUNK_COST * (d.list?.length ?? 0); } } else { add(e.before); add(e.after); if (e.delta) { add(e.delta.blob); n += HUNK_COST * e.delta.list.length; } }
    }
  }
  for (const ch of H.chains.values()) add(ch.shadow);
  return n;
}
const dead = (b) => { if (b) { b.dead = true; if (!b.packing) { b.raw = null; b.z = null; } } };
function kill(H) {
  if (!H) return;
  for (const s of H.steps) for (const e of s.files.values()) { if (e.kind === 'xml') { dead(e.gap?.blob); dead(e.fwd?.blob); } else { dead(e.before); dead(e.after); dead(e.delta?.blob); } }
  for (const ch of H.chains.values()) dead(ch.shadow);
}

const SMALL = 1024;
function dataBlob(buf) { const b = new Blob(buf); if (buf.length < SMALL) b.keep = true; return b; }
function makeDelta(oldBuf, newBuf) {
  if (oldBuf && newBuf) {
    let d = null;
    try { d = diffBytes(oldBuf, newBuf); } catch { d = null; }
    if (d) return { full: false, list: d.list, oldLen: oldBuf.length, newLen: newBuf.length, oldSha: sha(oldBuf), newSha: sha(newBuf), blob: dataBlob(d.data) };
  }
  const o = oldBuf ?? Buffer.alloc(0);
  const n = newBuf ?? Buffer.alloc(0);
  return { full: true, oldNull: !oldBuf, newNull: !newBuf, oldLen: o.length, newLen: n.length, oldSha: sha(oldBuf), newSha: sha(newBuf), blob: dataBlob(Buffer.concat([o, n])) };
}
export { makeDelta as _makeDelta, applyDelta as _applyDelta };
export const historyCounts = { xmlStates: 0, stagedHits: 0, heldReads: 0, diskReads: 0 };
function applyDelta(base, d, forward) {
  const data = inflate(d.blob);
  let out;
  if (d.full) out = (forward ? d.newNull : d.oldNull) ? null : forward ? data.subarray(d.oldLen, d.oldLen + d.newLen) : data.subarray(0, d.oldLen);
  else {
    if (!base) throw new Error('Kein Stand für die Hunks');
    if (base.length !== (forward ? d.oldLen : d.newLen)) throw new Error('Grundstand passt nicht zum Delta');
    out = applyHunks(base, d.list, data, forward);
  }
  if ((out ? out.length : 0) !== (forward ? d.newLen : d.oldLen) || sha(out) !== (forward ? d.newSha : d.oldSha)) throw new Error('Ergebnis passt nicht zum Delta');
  return out;
}

function applyFileDelta(cur, d, forward) {
  if (!cur || cur.length !== (forward ? d.oldLen : d.newLen) || sha(cur) !== (forward ? d.oldSha : d.newSha)) throw new Error('Grundstand passt nicht zum Delta');
  return applyDelta(cur, d, forward);
}

const ROUTE_LABELS = [
  ['PUT', /^\/devices\/([^/]+)\/state$/, N_('Parameter geändert'), 'device'],
  ['POST', /^\/devices\/([^/]+)\/duplicate$/, N_('Gerät dupliziert'), 'device'],
  ['POST', /^\/devices\/([^/]+)\/reconstruct$/, N_('Gerät aus dem Gerät übernommen'), 'device'],
  ['POST', /^\/devices\/([^/]+)\/application\/jobs$/, N_('Applikation gewechselt'), 'device'],
  ['POST', /^\/devices\/([^/]+)\/links/, N_('Verknüpfung geändert'), 'device'],
  ['DELETE', /^\/devices\/([^/]+)\/links/, N_('Verknüpfung entfernt'), 'device'],
  ['PATCH', /^\/devices\/([^/]+)\/links/, N_('Verknüpfung geändert'), 'device'],
  ['PATCH', /^\/devices\/([^/]+)\/coms/, N_('Kommunikationsobjekt geändert'), 'device'],
  ['PATCH', /^\/devices\/([^/]+)\/tunnels/, N_('Tunnel geändert'), 'device'],
  ['POST', /^\/devices\/([^/]+)\/certificate$/, N_('Gerätezertifikat geändert'), 'device'],
  ['POST', /^\/devices$/, N_('Gerät hinzugefügt'), 'device'],
  ['DELETE', /^\/devices\/([^/]+)$/, N_('Gerät gelöscht'), 'device'],
  ['PATCH', /^\/devices\/([^/]+)$/, N_('Gerät geändert'), 'device'],
  ['POST', /^\/keyring\/import$/, N_('Schlüsselbund importiert'), 'project'],
  ['POST', /^\/certificates$/, N_('Gerätezertifikat hinzugefügt'), 'project'],
  ['DELETE', /^\/certificates\//, N_('Gerätezertifikat entfernt'), 'project'],
  ['POST', /^\/group-addresses\/import$/, N_('Gruppenadressen importiert'), 'project'],
  ['POST', /^\/group-addresses/, N_('Gruppenadresse geändert'), 'groupAddress'],
  ['PATCH', /^\/group-addresses/, N_('Gruppenadresse geändert'), 'groupAddress'],
  ['PUT', /^\/group-addresses/, N_('Gruppenadressen geändert'), 'project'],
  ['DELETE', /^\/group-addresses/, N_('Gruppenadresse gelöscht'), 'groupAddress'],
  ['POST', /^\/topology/, N_('Topologie geändert'), 'topology'],
  ['PATCH', /^\/topology/, N_('Topologie geändert'), 'topology'],
  ['DELETE', /^\/topology/, N_('Topologie geändert'), 'topology'],
  ['POST', /^\/buildings/, N_('Gebäude geändert'), 'space'],
  ['PATCH', /^\/buildings/, N_('Gebäude geändert'), 'space'],
  ['DELETE', /^\/buildings/, N_('Gebäude geändert'), 'space'],
  ['POST', /^\/functions/, N_('Funktion geändert'), 'function'],
  ['PATCH', /^\/functions/, N_('Funktion geändert'), 'function'],
  ['DELETE', /^\/functions/, N_('Funktion geändert'), 'function'],
  ['POST', /^\/trades/, N_('Gewerk geändert'), 'trade'],
  ['PATCH', /^\/trades/, N_('Gewerk geändert'), 'trade'],
  ['PUT', /^\/trades/, N_('Gewerk geändert'), 'trade'],
  ['DELETE', /^\/trades/, N_('Gewerk geändert'), 'trade'],
  ['POST', /^\/todos/, N_('Aufgabe geändert'), 'todo'],
  ['PATCH', /^\/todos/, N_('Aufgabe geändert'), 'todo'],
  ['DELETE', /^\/todos/, N_('Aufgabe geändert'), 'todo'],
  ['PUT', /^\/cover$/, N_('Projektbild geändert'), 'project'],
  ['DELETE', /^\/cover$/, N_('Projektbild entfernt'), 'project'],
  ['POST', /^\/catalog/, N_('Projektkatalog geändert'), 'catalog'],
  ['DELETE', /^\/catalog/, N_('Projektkatalog geändert'), 'catalog'],
  ['PATCH', /^\/?$/, N_('Projekteigenschaften geändert'), 'project'],
  ['POST', /^\/addin-data\//, N_('Testtool geändert'), 'testtool'],
  ['PUT', /^\/addin-data\//, N_('Testtool geändert'), 'testtool'],
  ['DELETE', /^\/addin-data\//, N_('Testtool geändert'), 'testtool'],
];
const DEFAULT_LABEL = N_('Änderung');
const UNRECORDED = /^\/(attachments|addin-data)(\/|$)/;
const isTesttool = (sub) => { const m = /^\/addin-data\/([^/]+)/i.exec(sub); return !!m && m[1] === TESTSUITE_ADDIN_ID; };

function clean(v, depth = 0) {
  if (typeof v === 'string') return v.slice(0, 300);
  if (typeof v === 'number' || typeof v === 'boolean' || v === null) return v;
  if (depth >= 4) return null;
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => clean(x, depth + 1));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).slice(0, 20).map(([k, x]) => [k.slice(0, 40), clean(x, depth + 1)]));
  return null;
}
export function parseStepHeader(value) {
  if (typeof value !== 'string' || !value || value.length > 2800) return {};
  try {
    const j = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (!j || typeof j !== 'object') return {};
    const out = {};
    if (j.label && typeof j.label.key === 'string') out.label = { key: j.label.key.slice(0, 300), params: clean(j.label.params && typeof j.label.params === 'object' ? j.label.params : {}) };
    if (j.object && typeof j.object === 'object') out.object = clean(j.object);
    if (j.jump && typeof j.jump === 'object') out.jump = clean(j.jump);
    return out;
  } catch { return {}; }
}

function createdIds(body) {
  if (!body || typeof body !== 'object') return [];
  if (Array.isArray(body)) return body.flatMap(createdIds);
  const id = body.id ?? body.attachment?.id ?? body.attachment?.name;
  return typeof id === 'string' || typeof id === 'number' ? [String(id)] : [];
}

export function createHistory(ctx) {
  const { histories } = ctx;
  const limits = { ...HISTORY_LIMITS, ...(ctx.historyLimits ?? {}) };
  const { beginProducts, boxOf, dirOf, productsXmlReady, readXmlProject, xmlDeviceState, writeView, refreshSummary, restoreRawFiles, dropRawCaches, readAddinStrict, batchAddinData, xmlFilesEntry } = late(ctx, 'beginProducts', 'boxOf', 'dirOf', 'productsXmlReady', 'readXmlProject', 'xmlDeviceState', 'writeView', 'refreshSummary', 'restoreRawFiles', 'dropRawCaches', 'readAddinStrict', 'batchAddinData', 'xmlFilesEntry');
  const als = new AsyncLocalStorage();
  let seq = 0;
  const pending = new Set();

  const holderIs = (prj, win) => !!win && ctx.editHolder?.(prj)?.win === win;
  const histOf = (prj, win) => { const H = histories.get(prj); return H && H.win === win ? H : null; };
  const newHist = (win) => ({ win, era: 0, rev: 0, steps: [], chains: new Map(), cursor: -1, cleared: null, dropped: 0, bytes: 0, seq: 0, used: Date.now() });

  function scope(info, res, next) {
    const { prj, win } = info;
    const addin = isTesttool(info.sub);
    if (!holderIs(prj, win) || (!addin && UNRECORDED.test(info.sub))) return next();
    const route = ROUTE_LABELS.find(([m, re]) => m === info.method && re.test(info.sub));
    const [, , label, kind] = route ?? [];
    const id = route ? route[1].exec(info.sub)?.[1] : undefined;
    const sc = {
      prj, win, addin, op: info.op ?? `r${++seq}`, done: false, step: null, merging: false, touched: new Set(), loadedReset: new Set(), cleared: null, dropped: 0, ownLabel: !!info.step?.label,
      routeLabel: { key: label ?? DEFAULT_LABEL, params: {} },
      meta: {
        label: info.step?.label ?? { key: label ?? DEFAULT_LABEL, params: {} },
        object: info.step?.object ?? (kind ? { kind, ...(id && { id }) } : null),
        jump: info.step?.jump ?? null,
      },
    };
    if (sc.meta.jump?.selectCreated) {
      const json = res.json;
      res.json = function captured(body) { if (this.statusCode < 400) sc.created = createdIds(body); return json.call(this, body); };
    }
    const writeHead = res.writeHead;
    res.writeHead = function patched(...args) {
      try {
        finish(sc);
        const h = headerOf(sc);
        if (h && !this.headersSent) this.setHeader('X-OpenKNX-History', JSON.stringify(h));
      } catch { }
      return writeHead.apply(this, args);
    };
    res.once('close', () => { try { finish(sc); } catch { } });
    return als.run(sc, next);
  }
  const loadedReset = (prj, ids) => { const sc = als.getStore(); if (sc && !sc.done && sc.prj === prj) for (const id of ids) sc.loadedReset.add(id); };
  const exit = (fn) => als.exit(fn);
  const active = (prj) => { const sc = als.getStore(); return sc && !sc.done && sc.prj === prj && holderIs(prj, sc.win) ? sc : null; };
  const setLabel = (prj, label) => {
    const sc = active(prj);
    if (!sc || sc.ownLabel || sc.merging) return;
    sc.meta.label = label;
    if (sc.step) sc.step.label = label;
  };

  const newStep = (sc) => ({ id: null, op: sc.op, era: sc.era, at: new Date().toISOString(), label: sc.meta.label, object: sc.meta.object, jump: sc.meta.jump, addin: sc.addin, files: new Map(), bytes: 0, todos: null });
  const xmlEntry = (name, key, before, after) => ({ kind: 'xml', name, key, pb: before, pa: after, gap: null, fwd: null, reopen: false });
  function stepOf(sc) {
    if (sc.step) return sc.step;
    let H = histories.get(sc.prj);
    if (H && H.win !== sc.win) { forget(sc.prj); H = null; }
    sc.era = H?.era ?? 0;
    const last = H?.steps[H.cursor];
    if (last && H.cursor === H.steps.length - 1 && last.op === sc.op && !!last.addin === sc.addin) {
      sc.step = last;
      sc.merging = true;
      if (!last.todos && !sc.addin) last.todos = { before: todoIdsOf(sc.prj), after: null };
    } else {
      sc.step = newStep(sc);
      if (!sc.addin) sc.step.todos = { before: todoIdsOf(sc.prj), after: null };
    }
    return sc.step;
  }
  function recordXml(prj, items) {
    const sc = active(prj);
    if (!sc || sc.addin) return;
    const step = stepOf(sc);
    for (const it of items) {
      const key = `project/${it.name}`;
      const e = step.files.get(key);
      if (e) { e.pa = it.after; if (e.fwd) e.reopen = true; continue; }
      step.files.set(key, xmlEntry(it.name, key, it.before, it.after));
    }
    step.changedIds = null;
  }
  const split = (prj) => {
    const sc = active(prj);
    if (!sc || sc.addin || sc.step) return null;
    const files = new Map();
    let n = 0;
    return {
      stage(states) {
        n++;
        for (const [name, buf] of states) {
          const x = files.get(name);
          if (!x) files.set(name, { first: buf, last: buf, mids: [] });
          else { x.mids.push(buf.equals(x.last) ? null : makeDelta(x.last, buf)); x.last = buf; }
        }
      },
      done(metas) {
        if (n !== metas.length || [...files.values()].some((x) => x.mids.length !== n - 1)) throw new Error('Zwischenstände unvollständig');
        sc.split = { metas, files };
      },
    };
  };
  const plain = (prj) => {
    const sc = active(prj);
    if (!sc || sc.addin || sc.step) return;
    sc.op = `r${++seq}`;
    sc.meta = { ...sc.meta, label: sc.routeLabel, jump: null };
  };
  const recording = (prj) => { const sc = active(prj); return !!sc && !sc.addin; };
  const continues = (prj) => {
    const sc = active(prj);
    const H = sc && !sc.addin ? histories.get(prj) : null;
    const step = H?.steps[H.cursor];
    if (!step || H.cursor !== H.steps.length - 1 || step.op !== sc.op || step.addin) return null;
    const texts = new Map();
    const beforeText = (e) => {
      if (!texts.has(e)) {
        let b = null;
        try { b = e.keepBefore ?? applyDelta(inflate(H.chains.get(e.key).shadow), e.fwd, false); } catch { b = null; }
        texts.set(e, b ? toText(b) : null);
      }
      return texts.get(e);
    };
    return (devId, refId) => {
      for (const e of step.files.values()) {
        if (e.kind !== 'xml' || !e.fwd || !isInstallationFile(e.name)) continue;
        const text = beforeText(e);
        const inst = text ? instancesOf(text).get(devId) : null;
        if (!inst) continue;
        const dev = text.slice(inst.tagStart, inst.end);
        const had = dev.includes(`RefId="${refId}"`) || dev.includes(`RefId='${refId}'`);
        return !had;
      }
      return false;
    };
  };
  const addinRecording = (prj, addinId) => addinId === TESTSUITE_ADDIN_ID && !!active(prj)?.addin;
  function recordAddin(prj, addinId, changes) {
    const sc = active(prj);
    if (!sc?.addin || !changes.length) return;
    const step = stepOf(sc);
    for (const c of changes) {
      const key = `addin/${addinId}/${c.name.toLowerCase()}`;
      const e = step.files.get(key);
      if (e) e.after = compact(c.after);
      else step.files.set(key, { kind: 'addin', addinId, name: c.name, key, before: compact(c.before), after: compact(c.after) });
    }
  }
  function readRawOrAbort(abs) {
    try { return readRaw(abs); } catch (e) {
      throw unreadableError('historyUnreadable', N_('Eine Projektdatei ist gerade nicht lesbar ({detail}) – die Änderung wurde nicht ausgeführt, bitte erneut versuchen.'), { detail: String(e?.code ?? e?.message ?? e) });
    }
  }
  function touchFile(prj, abs, { loose = false } = {}) {
    const sc = active(prj);
    if (!sc || sc.addin) return;
    const rel = path.relative(dirOf(prj), abs).split(path.sep).join('/');
    const key = `file/${rel}`;
    const step = stepOf(sc);
    const old = step.files.get(key);
    if (!old) step.files.set(key, { kind: 'file', rel, abs, loose, before: rawBlob(readRawOrAbort(abs)), after: null, delta: null });
    else if (old.delta) {
      const cur = readRawOrAbort(abs);
      try { old.before = rawBlob(applyFileDelta(cur, old.delta, false)); } catch { clear(prj, 'replaced', sc); sc.done = true; return; }
      dead(old.delta.blob);
      old.delta = null;
    }
    sc.touched.add(key);
  }

  function finish(sc) {
    if (sc.done) return;
    sc.done = true;
    if (!sc.split || !sc.step) { finishStep(sc); return; }
    const { metas, files } = sc.split;
    const first = sc.step;
    const states = [];
    for (const [key, e] of first.files) {
      const x = e.kind === 'xml' && e.pa ? files.get(e.name) : null;
      if (!x) continue;
      states.push({ key, name: e.name, ...x, end: e.pa });
      e.pa = x.first;
    }
    finishStep(sc, { limits: false });
    const H = histories.get(sc.prj) ?? newHist(sc.win);
    histories.set(sc.prj, H);
    const added = [];
    metas.forEach((m, i) => {
      const step = { ...newStep({ ...sc, op: m.op, meta: { label: m.label ?? sc.routeLabel, object: m.object ?? sc.meta.object, jump: m.jump ?? null } }), at: first.at };
      for (const x of states) {
        const fwd = i < metas.length - 1 ? x.mids[i] : x.end.equals(x.last) ? null : makeDelta(x.last, x.end);
        if (fwd) step.files.set(x.key, { ...xmlEntry(x.name, x.key, null, null), fwd });
      }
      if (!step.files.size) return;
      pushStep(H, step);
      for (const x of states) {
        const e = step.files.get(x.key);
        if (!e || x.linked) continue;
        x.linked = true;
        e.gap = gapTo(H, x.key, x.first, e);
      }
      added.push(step);
    });
    if (added.length) {
      for (const x of states) if (x.linked) { const ch = H.chains.get(x.key); if (ch) dead(ch.shadow); H.chains.set(x.key, { shadow: rawBlob(x.end) }); }
      sc.step = added.at(-1);
    }
    closeList(sc, H, sc.step ? [first, ...added] : added);
  }
  function finishStep(sc, { limits: limited = true } = {}) {
    const step = sc.step;
    if (!step) return;
    if (sc.created?.length && step.jump && typeof step.jump === 'object') {
      const all = [...(step.createdIds ?? []), ...sc.created];
      step.createdIds = all;
      step.jump = { ...step.jump, created: all.length === 1 ? all[0] : all };
    }
    if (step.todos) {
      step.todos.after = todoIdsOf(sc.prj);
      if (JSON.stringify(step.todos.before) === JSON.stringify(step.todos.after)) step.todos = null;
    }
    try {
      for (const key of sc.touched) {
        const e = step.files.get(key);
        if (e) e.after = rawBlob(readRaw(e.abs));
      }
    } catch {
      clear(sc.prj, 'replaced', sc);
      return;
    }
    let H = histories.get(sc.prj);
    if (sc.merging && !(H && H.win === sc.win && H.steps.includes(step))) { sc.step = null; return; }
    try {
      for (const [key, e] of [...step.files]) {
        if (e.kind === 'xml') {
          if (!e.pa) continue;
          if (e.reopen) e.pb = reconstructBefore(H, key, e);
          if (e.pb && (e.pb.equals(e.pa) || ((e.reopen || sc.merging) && normText(toText(e.pb), isInstallationFile(e.name)) === normText(toText(e.pa), isInstallationFile(e.name))))) { if (e.reopen) unchain(H, key, e); step.files.delete(key); }
        } else if (e.delta) continue;
        else if (e.loose ? (e.before === null) === (e.after === null) : sameBlob(e.before, e.after)) step.files.delete(key);
        else if (e.kind === 'file' && sc.touched.has(key)) settleFile(e);
      }
    } catch {
      clear(sc.prj, 'replaced', sc);
      return;
    }
    if (!step.files.size) {
      if (sc.merging) {
        sc.step = null;
        const i = H?.steps.indexOf(step) ?? -1;
        if (i >= 0 && i === H.steps.length - 1) {
          H.steps.pop();
          H.cursor = H.steps.length - 1;
          H.rev++;
          H.used = Date.now();
        }
      }
      if (H) { H.bytes = bytesOf(H); for (const ch of H.chains.values()) schedulePack(sc.prj, ch.shadow); }
      return;
    }
    if (!H) { H = newHist(sc.win); histories.set(sc.prj, H); }
    if (!sc.merging) pushStep(H, step);
    for (const [key, e] of step.files) if (e.kind === 'xml' && e.pa) seal(H, key, e);
    step.changedIds = null;
    if (limited) closeList(sc, H, [step]);
  }
  function settleFile(e) {
    const [before, after] = [inflate(e.before), inflate(e.after)];
    const d = before && after && !e.loose ? makeDelta(before, after) : null;
    if (d && !d.full) { e.before = null; e.after = null; e.delta = d; return; }
    e.before = compact(before);
    e.after = compact(after);
  }
  function pushStep(H, step) {
    H.steps.length = H.cursor + 1;
    for (const [key] of H.chains) if (!chainOf(H, key).list.length) { dead(H.chains.get(key).shadow); H.chains.delete(key); }
    releaseKeep(H);
    step.id = `s${++H.seq}`;
    H.steps.push(step);
    H.cursor = H.steps.length - 1;
  }
  function closeList(sc, H, steps) {
    H.bytes = bytesOf(H);
    if (!H.steps.length) return;
    H.cleared = null;
    H.rev++;
    H.used = Date.now();
    enforce(sc.prj, H, sc);
    if (histories.get(sc.prj) === H) for (const step of steps) if (H.steps.includes(step)) schedule(sc.prj, H, step);
  }

  function chainOf(H, key, cursor = H.cursor) {
    const list = [];
    let pos = 0;
    H.steps.forEach((s, i) => {
      const e = s.files.get(key);
      if (e && e.kind === 'xml' && e.fwd) { list.push(e); if (i <= cursor) pos++; }
    });
    return { list, pos };
  }
  function gapTo(H, key, before, except = null) {
    const ch = H.chains.get(key);
    if (!ch || !chainOf(H, key).list.some((x) => x !== except) || (ch.shadow ? blobIs(ch.shadow, before) : !before)) return null;
    return makeDelta(inflate(ch.shadow), before);
  }
  function seal(H, key, e) {
    const ch = H.chains.get(key);
    if (e.reopen) {
      e.fwd = makeDelta(e.pb, e.pa);
    } else {
      e.gap = gapTo(H, key, e.pb);
      e.fwd = makeDelta(e.pb, e.pa);
    }
    if (ch) dead(ch.shadow);
    H.chains.set(key, { shadow: rawBlob(e.pa) });
    e.keepBefore = e.pb;
    e.pb = null;
    e.pa = null;
    e.reopen = false;
  }
  function releaseKeep(H, except = null) { for (const s of H.steps) if (s !== except) for (const e of s.files.values()) if (e.kind === 'xml') e.keepBefore = null; }
  function reconstructBefore(H, key, e) {
    const ch = H.chains.get(key);
    const { list, pos } = chainOf(H, key);
    if (!ch || list[list.length - 1] !== e || pos !== list.length) throw new Error('Kette passt nicht');
    if (e.keepBefore) return e.keepBefore;
    return applyDelta(inflate(ch.shadow), e.fwd, false);
  }
  function unchain(H, key, e) {
    const { list } = chainOf(H, key);
    const ch = H.chains.get(key);
    if (ch) dead(ch.shadow);
    if (list.length <= 1) { H.chains.delete(key); return; }
    const state = e.gap ? applyDelta(e.pb, e.gap, false) : e.pb;
    H.chains.set(key, { shadow: rawBlob(state) });
  }
  function dropStep(prj, H) {
    const s = H.steps[0];
    if (!s) return;
    for (const e of s.files.values()) {
      if (e.kind !== 'xml' || !e.fwd) continue;
      const { list, pos } = chainOf(H, e.key);
      const ch = H.chains.get(e.key);
      if (!ch || list[0] !== e) continue;
      if (list.length === 1) { dead(ch.shadow); H.chains.delete(e.key); continue; }
      const next = list[1];
      if (pos <= 1) {
        let t = inflate(ch.shadow);
        if (pos === 0) t = applyDelta(t, e.fwd, true);
        if (next.gap) t = applyDelta(t, next.gap, true);
        dead(ch.shadow);
        ch.shadow = rawBlob(t);
        schedulePack(prj, ch.shadow);
      }
      next.gap = null;
    }
  }

  function schedule(prj, H, step) {
    for (const e of step.files.values()) {
      if (e.kind === 'xml') { schedulePack(prj, e.gap?.blob); schedulePack(prj, e.fwd?.blob); } else { schedulePack(prj, e.before); schedulePack(prj, e.after); schedulePack(prj, e.delta?.blob); }
    }
    for (const ch of H.chains.values()) schedulePack(prj, ch.shadow);
  }
  function schedulePack(prj, b) { if (b && b.raw && !b.packing && !b.failed && !b.keep && !b.dead) pack(prj, b); }
  function pack(prj, b) {
    b.packing = true;
    const raw = b.raw;
    const settled = new Promise((resolve) => {
      zlib.deflate(raw, { level: 1, chunkSize: 1024 * 1024 }, (err, z) => {
        try { exit(() => packed(prj, b, raw, err, z)); } catch { } finally { resolve(); }
      });
    });
    const done = settled.then(() => { pending.delete(done); });
    pending.add(done);
  }
  function packed(prj, b, raw, err, z) {
    b.packing = false;
    if (b.dead) { b.raw = null; b.z = null; return; }
    if (err || !z) b.failed = true;
    else { shaOf(b); b.z = z; b.raw = null; }
    const H = histories.get(prj);
    if (H) { H.bytes = bytesOf(H); enforce(prj, H, null); }
  }
  function stats(prj) {
    const H = histories.get(prj);
    if (!H) return { steps: 0, bytes: 0, full: 0, fullFiles: [] };
    const fullFiles = [];
    for (const s of H.steps) for (const e of s.files.values()) if (e.kind === 'xml' && (e.fwd?.full || e.gap?.full)) fullFiles.push(e.name);
    return { steps: H.steps.length, bytes: bytesOf(H), full: fullFiles.length, fullFiles };
  }
  async function idle() { while (pending.size) await Promise.all([...pending]); }
  const ABORT = Symbol('abbruch');
  function enforce(prj, H, sc) { try { enforceLimits(prj, H, sc); } catch (e) { if (e !== ABORT) throw e; } }
  function enforceLimits(prj, H, sc) {
    let dropped = 0;
    const dropOldest = () => {
      if (H.cursor < 0) { clear(prj, 'limit', sc); throw ABORT; }
      try { dropStep(prj, H); } catch { clear(prj, 'limit', sc); throw ABORT; }
      H.steps.shift(); H.cursor = Math.max(-1, H.cursor - 1); H.bytes = bytesOf(H); dropped++;
    };
    while (H.steps.length > limits.steps || (H.bytes > limits.bytes && H.steps.length > 1)) dropOldest();
    if (H.bytes > limits.bytes) { clear(prj, 'limit', sc); return; }
    let total = [...histories.values()].reduce((n, x) => n + x.bytes, 0);
    while (total > limits.total) {
      const [other] = [...histories.entries()].filter(([k, x]) => k !== prj && x.steps.length).sort((a, b) => a[1].used - b[1].used);
      if (other) { total -= other[1].bytes; clear(other[0], 'limit', null); } else if (H.steps.length > 1) { dropOldest(); total = [...histories.values()].reduce((n, x) => n + x.bytes, 0); } else { clear(prj, 'limit', sc); break; }
    }
    if (dropped) { H.dropped += dropped; if (sc) sc.dropped += dropped; else H.noticeDropped = (H.noticeDropped ?? 0) + dropped; H.rev++; }
  }
  function headerOf(sc) {
    const H = histories.get(sc.prj);
    const reset = sc.loadedReset?.size ? { loadedReset: [...sc.loadedReset] } : {};
    if (!H || H.win !== sc.win) return { rev: 0, ...(sc.cleared && { cleared: sc.cleared }), ...reset };
    const cleared = sc.cleared ?? H.noticeCleared;
    const dropped = (sc.dropped || 0) + (H.noticeDropped ?? 0);
    H.noticeCleared = null;
    H.noticeDropped = 0;
    const inList = sc.step?.id && H.steps.includes(sc.step);
    return { rev: H.rev, ...(inList && { step: sc.step.id }), ...(cleared && { cleared }), ...(dropped && { dropped }), ...reset };
  }

  function clear(prj, reason, sc = als.getStore()) {
    const open = sc && sc.prj === prj && sc.step ? sc : null;
    if (open) { open.step = null; open.touched.clear(); }
    let H = histories.get(prj);
    if (DROP_REASONS.has(reason)) { forget(prj); return; }
    dropSteps(dirOf(prj));
    if (!H && open) { H = newHist(open.win); histories.set(prj, H); }
    if (!H || (!H.steps.length && !open)) return;
    kill(H);
    H.steps = [];
    H.chains = new Map();
    H.cursor = -1;
    H.bytes = 0;
    H.cleared = reason;
    H.rev++;
    if (sc && sc.prj === prj) sc.cleared = reason;
    else if (reason === 'limit') H.noticeCleared = reason;
  }
  function clearRepaired(prj) {
    if (!histories.get(prj)?.steps.length) return;
    const sc = als.getStore();
    const own = sc && !sc.done && sc.prj === prj ? sc : null;
    const open = !!own?.step;
    clear(prj, 'repaired', own);
    if (open) own.done = true;
    if (!own) histories.get(prj).noticeCleared = 'repaired';
  }
  function forget(prj) { kill(histories.get(prj)); histories.delete(prj); dropSteps(dirOf(prj)); }
  function ownerChanged(prj, win) { const H = histories.get(prj); if (H && H.win !== win) forget(prj); }
  const drop = (prj) => forget(prj);
  const programmed = (prj) => { const H = histories.get(prj); if (H) H.era++; };
  onDropMemory((prj, reason) => clear(prj, reason ?? 'replaced'));

  function keepRetry(H, next) {
    const older = H.retry;
    let olderDone = !older;
    H.retry = () => { if (!olderDone) { older(); olderDone = true; } next(); };
  }
  function catchUp(prj, H) {
    const retry = H.retry;
    if (!retry) return;
    try { retry(); H.retry = null; } catch (err) { if (!(err instanceof StoreError)) H.retry = null; }
  }
  function list(prj, win) {
    const H = histOf(prj, win);
    if (!H) return { rev: 0, steps: [], cursor: -1 };
    catchUp(prj, H);
    H.used = Date.now();
    return { rev: H.rev, steps: H.steps.map((s) => ({ id: s.id, at: s.at, label: s.label, object: s.object, jump: s.jump })), cursor: H.cursor, ...(H.cleared && { cleared: H.cleared }), ...(H.dropped && { dropped: H.dropped }) };
  }

  const moved = () => new StoreError(409, 'Der Verlauf hat sich geändert – bitte neu laden.', { code: 'historyMoved' });
  const stale = () => new StoreError(409, 'Der Stand des Projekts passt nicht mehr zu diesem Schritt – er wurde nicht zurückgenommen.', { code: 'historyStale' });
  const busyErr = () => new StoreError(409, 'An einem betroffenen Gerät läuft gerade eine Programmierung.', { code: 'historyBusy' });

  function xmlStates(H, key, e, dir, run, cursor) {
    historyCounts.xmlStates++;
    if (!e.fwd) throw stale();
    const { list, pos } = chainOf(H, key, cursor);
    if (list[dir === 'undo' ? pos - 1 : pos] !== e) throw stale();
    let cur;
    if (run.has(key)) cur = run.get(key);
    else { const ch = H.chains.get(key); if (!ch) throw stale(); cur = inflate(ch.shadow); }
    try {
      if (dir === 'undo') {
        const before = applyDelta(cur, e.fwd, false);
        return { before, after: cur, exp: cur, tgt: before, next: e.gap ? applyDelta(before, e.gap, false) : before };
      }
      const before = e.gap ? applyDelta(cur, e.gap, true) : cur;
      const after = applyDelta(before, e.fwd, true);
      return { before, after, exp: before, tgt: after, next: after };
    } catch { throw stale(); }
  }
  function idsFrom(pairs) {
    const ids = new Set();
    const params = new Set();
    for (const { e, st } of pairs) {
      if (!isInstallationFile(e.name)) continue;
      const memo = st.memo ?? makeMemo();
      for (const id of changedInstances(memo.text(st.before) ?? '', memo.text(st.after) ?? '', params, memo)) ids.add(id);
    }
    return detachIds(ids, params);
  }
  function xmlPairs(H, step, dir, run, cursor, vorab = null) {
    const hit = vorab?.get(step);
    if (hit) {
      vorab.delete(step);
      vorab.bytes -= hit.bytes;
      if (hit.dir === dir && hit.cursor === cursor) { historyCounts.stagedHits++; return hit.states.map(({ e, st }) => ({ e, st: { ...st, memo: makeMemo() } })); }
    }
    return [...step.files.values()].filter((e) => e.kind === 'xml').map((e) => ({ e, st: { ...xmlStates(H, e.key, e, dir, run, cursor), memo: makeMemo() } }));
  }
  const newStaged = () => Object.assign(new Map(), { bytes: 0 });
  function stage(vorab, step, dir, cursor, pairs) {
    const seen = new Set();
    let bytes = 0;
    for (const { st } of pairs) for (const b of [st.before, st.after, st.next]) if (b && !seen.has(b)) { seen.add(b); bytes += b.length; }
    if (vorab.bytes + bytes > limits.staged) return;
    vorab.set(step, { dir, cursor, bytes, states: pairs.map(({ e, st: { before, after, exp, tgt, next } }) => ({ e, st: { before, after, exp, tgt, next } })) });
    vorab.bytes += bytes;
  }
  function planIds(H, plan, vorab = null) {
    const run = new Map();
    let cursor = H.cursor;
    const last = plan.findLastIndex((x) => !x.step.changedIds);
    for (let n = 0; n <= last; n++) {
      const { step, dir } = plan[n];
      const pairs = xmlPairs(H, step, dir, run, cursor);
      if (vorab) stage(vorab, step, dir, cursor, pairs);
      cursor += dir === 'undo' ? -1 : 1;
      if (!step.changedIds) step.changedIds = idsFrom(pairs);
      for (const { e, st } of pairs) run.set(e.key, st.next);
    }
    return new Set(plan.flatMap((x) => [...x.step.changedIds]));
  }
  const paramIdsOf = (plan) => new Set(plan.flatMap((x) => [...(x.step.changedIds?.params ?? [])]));

  function rollBackFiles(prj, box, files, xmlWrites) {
    try {
      for (const w of xmlWrites) {
        let now = null;
        try { now = readBytes(box, rawPath(box, `project/${w.name}`)); } catch (e) { if (!isMissing(e)) return; }
        if ((now === null) !== (w.prev === null) || (now !== null && Buffer.compare(now, w.prev) !== 0)) return;
      }
    } catch { return; }
    for (const f of files.slice().reverse()) {
      try {
        if (f.prev === null) fs.rmSync(f.abs, { force: true });
        else { fs.mkdirSync(path.dirname(f.abs), { recursive: true }); writeAtomic(f.abs, f.prev, PLAIN, SECRET); }
      } catch (e) { console.warn(`Rückgängig: ${path.basename(f.abs)} ließ sich nach einem Fehler nicht auf den Stand davor zurücksetzen (${e?.code ?? e?.message}).`); }
    }
    try { dropRawCaches(prj); } catch { }
  }

  function xmlTarget(H, step, e, st, cur, quietParams, track = null) {
    const inst = isInstallationFile(e.name);
    const { exp, tgt } = st;
    if ((cur === null) !== (exp === null)) throw stale();
    const memo = st.memo ?? makeMemo();
    if (cur !== null && cur !== exp && !cur.equals(exp) && !sameNorm(memo.text(cur), memo.text(exp), inst)) throw stale();
    let bytes = tgt;
    if (inst && tgt && cur) {
      const r = carryRuntime({ target: memo.text(tgt), current: memo.text(cur), expected: memo.text(exp), before: memo.text(st.before), after: memo.text(st.after), restoreFlags: step.era === H.era, quietParams, track, memo });
      if (r.stale) throw stale();
      bytes = toBytes(r.text);
    } else if (e.name === 'project.xml' && tgt && cur) bytes = toBytes(carryAddinData(toText(tgt), toText(cur)));
    if (bytes === null) throw stale();
    return bytes;
  }
  function heldXml(prj, box, name) {
    try {
      const doc = xmlFilesEntry(prj, box);
      if (!doc) return null;
      const jv = journalVersion(box.dir);
      if (jv !== null ? jv !== doc.version : (journalPending(box.dir) || fs.existsSync(journalFile(box)))) return null;
      if (overlayOf(rawPath(box, `project/${name}`))) return null;
      const bytes = doc.bytesOf(name);
      return Buffer.isBuffer(bytes) ? bytes : null;
    } catch { return null; }
  }
  const readXmlNow = (prj, box, name) => {
    const held = heldXml(prj, box, name);
    if (held) { historyCounts.heldReads++; return held; }
    historyCounts.diskReads++;
    try { return readBytes(box, rawPath(box, `project/${name}`)); } catch { return null; }
  };
  function noteProjectXml(prime, writes) {
    for (const w of writes) {
      if (prime?.nonParam && !isInstallationFile(w.name) && (w.prev === null || (!w.bytes.equals(w.prev) && !sameNorm(toText(w.bytes), toText(w.prev), false)))) prime.nonParam.add(w.name);
    }
  }

  function applySeries(prj, H, plan, prime, vorab = null) {
    const box = boxOf(prj);
    const now1 = new Map();
    const nexts = new Map();
    const ets = new Set();
    let todos = null;
    let cursor = H.cursor;
    let count = 0;
    let error = null;
    for (const { step, dir } of plan) {
      try {
        prime.track?.discard();
        const pairs = xmlPairs(H, step, dir, nexts, cursor, vorab);
        if (!step.changedIds) step.changedIds = idsFrom(pairs);
        const out = [];
        for (const { e, st } of pairs) {
          const f = now1.get(e.name) ?? { name: e.name, prev: readXmlNow(prj, box, e.name) };
          out.push({ e, st, f, bytes: xmlTarget(H, step, e, st, f.bytes ?? f.prev, prime.quietParams, prime.track) });
        }
        for (const { e, st, f, bytes } of out) { f.bytes = bytes; now1.set(e.name, f); nexts.set(e.key, st.next); }
        prime.track?.commit();
      } catch (err) {
        if (!count) throw err;
        error = err;
        break;
      }
      for (const id of step.changedIds) ets.add(id);
      if (step.todos) todos = dir === 'undo' ? step.todos.before : step.todos.after;
      cursor += dir === 'undo' ? -1 : 1;
      count++;
    }
    for (const id of ets) prime.changedEts.add(id);
    const writes = [...now1.values()];
    noteProjectXml(prime, writes);
    const todosPrev = todos ? todoIdsOf(prj) : null;
    try {
      if (todos) setTodoIds(prj, todos);
      restoreRawFiles(prj, writes, { ...prime, stepEts: ets });
    } catch (err) {
      if (todosPrev) setTodoIds(prj, todosPrev);
      throw err;
    }
    ctx.openProjects?.add(prj); ctx.writtenProjects?.add(prj);
    return { count, nexts, error };
  }

  function applyOne(prj, H, step, dir, prime = null, run = new Map(), vorab = null) {
    if (step.addin) { applyAddin(prj, step, dir); return []; }
    const box = boxOf(prj);
    const own = [...step.files.values()].filter((e) => e.kind === 'file');
    const batch = own.some((e) => isProductRel(e.rel)) ? beginProducts(prj, { convert: true }) : null;
    try { return applyFiles(prj, H, step, dir, prime, run, box, batch, vorab); } catch (e) { batch?.discard(); throw e; }
  }
  function applyFiles(prj, H, step, dir, prime, run, box, batch, vorab = null) {
    const before = dir === 'undo';
    const writes = [];
    const filePlans = [];
    const nexts = [];
    prime?.track?.discard();
    const pairs = xmlPairs(H, step, dir, run, H.cursor, vorab);
    if (!step.changedIds) step.changedIds = idsFrom(pairs);
    if (prime?.changedEts) { prime.earlierEts = new Set(prime.changedEts); for (const id of step.changedIds) prime.changedEts.add(id); }
    if (prime) prime.stepEts = step.changedIds;
    for (const e of step.files.values()) {
      if (e.kind === 'xml') {
        const st = pairs.find((x) => x.e === e).st;
        const cur = readXmlNow(prj, box, e.name);
        writes.push({ name: e.name, bytes: xmlTarget(H, step, e, st, cur, prime?.quietParams, prime?.track), prev: cur });
        nexts.push([e.key, st.next]);
      } else {
        const tgtZ = before ? e.before : e.after;
        const expZ = before ? e.after : e.before;
        let cur;
        try { cur = readRaw(e.abs); } catch { throw stale(); }
        if (e.delta) {
          let bytes;
          try { bytes = applyFileDelta(cur, e.delta, !before); } catch { throw stale(); }
          filePlans.push({ rel: e.rel, abs: e.abs, bytes, prev: cur });
          continue;
        }
        const exp = inflate(expZ);
        let bytes = inflate(tgtZ);
        if (batch && cur && exp === null && !sameCase(e)) cur = null;
        if (!(e.loose ? (cur === null) === (exp === null) : cur === null || exp === null ? cur === exp : Buffer.compare(cur, exp) === 0)) throw stale();
        filePlans.push({ rel: e.rel, abs: e.abs, bytes, prev: cur });
      }
    }
    noteProjectXml(prime, writes);
    if (batch) { applyBatch(prj, step, before, { box, batch, writes, filePlans, prime }); return nexts; }
    const written = [];
    const todosPrev = step.todos ? todoIdsOf(prj) : null;
    const staged = [];
    let staging = null;
    try {
      for (const f of filePlans) {
        if (f.bytes === null) continue;
        staging = f;
        fs.mkdirSync(path.dirname(f.abs), { recursive: true });
        stageAtomic(f.abs, f.bytes, PLAIN, SECRET);
        staged.push(f);
      }
    } catch (err) {
      for (const f of [...staged, staging]) if (f) discardStaged(f.abs);
      throw err;
    }
    try {
      for (const f of filePlans) {
        written.push(f);
        if (f.bytes === null) fs.rmSync(f.abs, { force: true });
        else commitStaged(f.abs);
      }
      if (step.todos) setTodoIds(prj, before ? step.todos.before : step.todos.after);
      if (writes.length) restoreRawFiles(prj, writes, prime ?? {});
      if (!writes.length) { dropRawCaches(prj); refreshSummary(prj); }
    } catch (err) {
      for (const f of filePlans) if (f.bytes !== null) discardStaged(f.abs);
      if (written.length) rollBackFiles(prj, box, written, writes);
      if (todosPrev) setTodoIds(prj, todosPrev);
      if (filePlans.length) dropModels(prj);
      throw err;
    }
    if (filePlans.length) dropModels(prj);
    ctx.openProjects?.add(prj); ctx.writtenProjects?.add(prj);
    prime?.track?.commit();
    return nexts;
  }

  const sameCase = (e) => { try { return fs.realpathSync.native(e.abs).split(path.sep).join('/').endsWith(`/${e.rel}`); } catch { return true; } };
  function applyBatch(prj, step, before, { box, batch, writes, filePlans, prime }) {
    const todosPrev = step.todos ? todoIdsOf(prj) : null;
    let valid = false;
    const commit = () => { batch.commit(); valid = true; productsXmlReady(prj); };
    try {
      for (const f of filePlans) { if (!isProductRel(f.rel)) cancelDeferred(f.abs); batch.restore(f.rel, f.bytes); }
      if (step.todos) setTodoIds(prj, before ? step.todos.before : step.todos.after);
      if (writes.length) {
        const replace = (files) => { for (const f of files) batch.restore(path.relative(box.dir, rawPath(box, `project/${f.name}`)).split(path.sep).join('/'), sealFor(box, f.bytes)); commit(); };
        restoreRawFiles(prj, writes, { ...prime, replace });
      } else { commit(); dropRawCaches(prj); refreshSummary(prj); }
    } catch (err) {
      if (!valid) { if (todosPrev) setTodoIds(prj, todosPrev); dropModels(prj); throw err; }
      console.warn(`Rückgängig: der Schritt gilt, danach scheiterte das Nachführen abgeleiteter Daten (${err?.code ?? err?.message}).`);
      dropRawCaches(prj);
    }
    dropModels(prj);
    ctx.openProjects?.add(prj); ctx.writtenProjects?.add(prj);
    prime?.track?.commit();
  }

  function dropModels(prj) {
    for (const k of [...(ctx.cache?.keys() ?? [])]) if (k.startsWith(`${prj}/`)) ctx.cache.delete(k);
  }

  function applyAddin(prj, step, dir) {
    boxOf(prj);
    const undo = dir === 'undo';
    const ops = new Map();
    for (const e of step.files.values()) {
      const exp = inflate(undo ? e.after : e.before);
      const target = inflate(undo ? e.before : e.after);
      let cur;
      try { cur = readAddinStrict(prj, e.addinId, e.name); } catch { throw stale(); }
      if (cur === null ? exp !== null : exp === null || !cur.equals(exp)) throw stale();
      if (!ops.has(e.addinId)) ops.set(e.addinId, []);
      ops.get(e.addinId).push(target === null ? { name: e.name, delete: true } : { name: e.name, data: target });
    }
    for (const [addinId, list] of ops) batchAddinData(prj, addinId, list);
    ctx.openProjects?.add(prj); ctx.writtenProjects?.add(prj);
  }

  const backboneOf = (prj) => { try { return !!ctx.backboneKeyOf?.(prj); } catch { return null; } };
  const modelIdOfEts = (p) => new Map(p.devices.filter((d) => d.ets?.id).map((d) => [d.ets.id, d]));
  const koStale = (prj, koPre, etsId, d) => {
    const t = koPre?.track?.get(etsId);
    if (!t?.open) return false;
    if (t.unknown) return true;
    if (!t.refs.length) return false;
    try { return ctx.koRefsRelevant(prj, d, t.refs) !== false; } catch { return true; }
  };
  const koTracker = (koPre, preDevices) => {
    let pending = [];
    const track = (etsId, before, after, refsOf) => { pending.push({ etsId, before, after, refsOf }); };
    track.discard = () => { pending = []; };
    track.commit = () => {
      for (const { etsId, before, after, refsOf } of pending) {
        const t = koPre.track.get(etsId) ?? { open: !preDevices.has(etsId), refs: [], unknown: false };
        koPre.track.set(etsId, t);
        if (!after) { t.open = false; t.refs = []; t.unknown = false; continue; }
        if (!before) { t.open = true; t.refs = []; t.unknown = false; continue; }
        if (!t.open) continue;
        let r = null;
        try { r = refsOf(); } catch { }
        if (r === null) t.unknown = true; else t.refs.push(...r);
      }
      pending = [];
    };
    return track;
  };
  function settle(prj, etsIds, preDevices, koPre = null, koReset = null, keep = null, nonLink = null, noValues = null) {
    const koSt = (etsId, d) => koStale(prj, koPre, etsId, d);
    const postProject = readXmlProject(prj, { shared: true });
    const postDevices = modelIdOfEts(postProject);
    if (keep) { keep.project = postProject; keep.post = postDevices; keep.states = new Map(); }
    const devices = new Map();
    for (const etsId of etsIds) {
      const now1 = postDevices.get(etsId);
      if (!now1) { const was = preDevices.get(etsId); if (was) devices.set(was.id, { id: was.id, changedAt: null, removed: true }); continue; }
      let changedAt = null;
      if (now1.appId) {
        try {
          const skipped = !!nonLink && !nonLink.has(etsId) && !!noValues?.has(etsId);
          const st = skipped ? null : xmlDeviceState(prj, now1);
          if (st && nonLink && !nonLink.has(etsId) && st.changedAt) changedAt = st.changedAt;
          else if (st) {
            const at = nextAt(st.savedAt, st.changedAt);
            writeView(prj, now1.id, undefined, { stamp: { at, hash: hashValues(st.values) } });
            const pre = koPre?.get(etsId);
            if (now1.loaded?.groups && ((pre && hashValues(pre.values) !== hashValues(st.values) && ctx.activeComsChanged(prj, now1, pre.values, st.values)) || (!pre && koPre?.unknown) || koSt(etsId, now1))) koReset?.push(now1.id);
            changedAt = at;
          } else if (!skipped) {
            const pre = koPre?.get(etsId);
            if (now1.loaded?.groups && ((pre && hashValues(pre.values) !== hashValues({}) && ctx.activeComsChanged(prj, now1, pre.values, {})) || (!pre && koPre?.unknown) || koSt(etsId, now1))) koReset?.push(now1.id);
          }
          if (st && keep) keep.states.set(etsId, { changedAt, savedAt: st.savedAt });
        } catch {
          if (now1.loaded?.groups && (koPre?.get(etsId) || koPre?.unknown || koPre?.track?.has(etsId))) koReset?.push(now1.id);
        }
      }
      devices.set(now1.id, { id: now1.id, changedAt });
    }
    return devices;
  }

  function planTo(H, target) {
    const out = [];
    let c = H.cursor;
    while (c > target) out.push({ step: H.steps[c--], dir: 'undo' });
    while (c < target) out.push({ step: H.steps[++c], dir: 'redo' });
    return out;
  }
  function move(prj, win, target, { busy } = {}) {
    const H = histOf(prj, win);
    if (!H) throw moved();
    catchUp(prj, H);
    releaseKeep(H);
    const plan = planTo(H, target);
    const vorab = newStaged();
    if (!plan.length) return { rev: H.rev, cursor: H.cursor, jump: null, changed: { project: false, devices: [] } };
    const testtoolOnly = plan.every((x) => x.step.addin);
    const addin = plan.flatMap((x) => (x.step.addin ? [...x.step.files.values()].map((e) => ({ addinId: e.addinId, name: e.name })) : []));
    const pre = testtoolOnly ? null : readXmlProject(prj, { shared: true });
    const preDevices = pre ? modelIdOfEts(pre) : new Map();
    if (busy && pre) {
      const modelIds = new Map(pre.devices.filter((d) => d.ets?.id).map((d) => [d.ets.id, d.id]));
      const ids = new Set();
      for (const etsId of planIds(H, plan, vorab)) ids.add(modelIds.get(etsId) ?? etsId);
      if (ids.size && busy(prj, [...ids])) throw busyErr();
    }
    let jump = null;
    let applied = 0;
    const etsApplied = new Set();
    const koPre = new Map();
    koPre.track = new Map();
    const committed = (err, all) => {
      if (!(err instanceof StoreError)) return err;
      const devices = [...etsApplied].map((id) => preDevices.get(id)?.id).filter(Boolean).map((id) => ({ id }));
      const extra = { code: 'historyCommitted', committed: true, rev: H.rev, cursor: H.cursor, changed: { project: !testtoolOnly, devices, ...(addin.length && { addin }) } };
      const detail = String(err.params?.detail ?? err.extra?.code ?? err.status);
      return all ? new StoreError(409, N_('Der Schritt wurde ausgeführt. Das Projekt lässt sich aber erst wieder lesen, wenn eine gesperrte Datei frei ist ({detail}); dann steht der neue Stand da. Bitte den Schritt nicht wiederholen.'), extra, { detail })
        : new StoreError(409, N_('Ein Teil der Schritte wurde ausgeführt. Die übrigen gehen erst, wenn eine gesperrte Datei wieder frei ist ({detail}).'), extra, { detail });
    };
    const deferred = {};
    const backbonePre = backboneOf(prj);
    const nonParam = new Set();
    const nonLink = new Set();
    try {
      planIds(H, plan, vorab);
      for (const etsId of paramIdsOf(plan)) {
        const dev = preDevices.get(etsId);
        if (dev?.appId && dev.loaded?.groups) { const st = xmlDeviceState(prj, dev); koPre.set(etsId, { values: st?.values ?? {} }); }
      }
    } catch { koPre.unknown = true; }
    const xmlOnly = plan.every((x) => !x.step.addin && [...x.step.files.values()].every((e) => e.kind === 'xml'));
    const result = () => {
      H.used = Date.now();
      const koReset = [];
      const keep = {};
      const devices = testtoolOnly ? [] : [...settle(prj, etsApplied, preDevices, koPre, koReset, keep, nonLink, deferred.noValues).values()];
      if (koReset.length) {
        const p = ctx.readProject(prj);
        let any = false;
        for (const id of koReset) { const d = p.devices.find((x) => x.id === id); if (d?.loaded?.groups) { d.loaded = { ...d.loaded }; resetLoaded(d, 'groups'); any = true; } }
        if (any) ctx.saveProject(p, { touch: false });
      }
      for (const x of devices) if (x.removed) { try { ctx.dropFactsFiles?.(prj, x.id); } catch { } }
      const linkOnly = new Set();
      if (!testtoolOnly) for (const etsId of etsApplied) if (!nonLink.has(etsId) && keep.post?.has(etsId)) linkOnly.add(keep.post.get(etsId).id);
      ctx.refreshFacts?.(prj, devices.filter((x) => !x.removed && !linkOnly.has(x.id)).map((x) => x.id));
      let links = null;
      let values = null;
      if (xmlOnly && applied === plan.length && !koReset.length && pre && keep.project && backboneOf(prj) === backbonePre) {
        try {
          if (!nonLink.size) links = linksChangeOf(pre, keep.project, etsApplied);
          else if (!nonParam.size) values = valuesChangeOf(pre, keep.project, etsApplied, keep.states);
        } catch { links = null; values = null; }
      }
      return { rev: H.rev, cursor: H.cursor, jump, changed: { project: !testtoolOnly, devices, ...(addin.length && { addin }), ...(links && { links }), ...(values && { values }) } };
    };
    const run = new Map();
    try {
      const quietParams = (etsId, refs) => { const d = preDevices.get(etsId); return !!d?.appId && !ctx.parAffected(prj, d, refs); };
      const prime = { prior: pre, changedEts: etsApplied, nonLink, nonParam, deferred, quietParams, track: koTracker(koPre, preDevices) };
      const advance = (steps, nexts) => {
        for (const [key, buf] of nexts) run.set(key, buf);
        for (const { step, dir } of steps) {
          applied++;
          H.cursor += dir === 'undo' ? -1 : 1;
          H.rev++;
          jump = step.jump ?? null;
        }
      };
      if (xmlOnly && plan.length > 1) {
        const r = applySeries(prj, H, plan, prime, vorab);
        advance(plan.slice(0, r.count), r.nexts);
        if (r.error) throw r.error;
      } else for (const x of plan) advance([x], applyOne(prj, H, x.step, x.dir, { ...prime }, run, vorab));
    } catch (e) {
      if (!applied || !(e instanceof StoreError)) throw e;
      let partial = {};
      try { partial = result(); } catch (err) { if (err instanceof StoreError && e.extra?.code === 'productsBusy') { keepRetry(H, result); throw committed(err, false); } }
      throw new StoreError(e.status, e.text, { ...e.extra, ...partial }, e.params);
    } finally {
      for (const [key, buf] of run) {
        const ch = H.chains.get(key);
        if (!ch) continue;
        dead(ch.shadow);
        ch.shadow = rawBlob(buf);
        schedulePack(prj, ch.shadow);
      }
      H.bytes = bytesOf(H);
      vorab.clear();
      vorab.bytes = 0;
    }
    if (deferred.error) throw deferred.error;
    try { return result(); } catch (err) { if (err instanceof StoreError) keepRetry(H, result); throw committed(err, true); }
  }
  const indexOf = (H, id) => H.steps.findIndex((s) => s.id === id);
  function undo(prj, win, id, opts) {
    const H = histOf(prj, win);
    if (!H || H.cursor < 0 || H.steps[H.cursor].id !== id) throw moved();
    return move(prj, win, H.cursor - 1, opts);
  }
  function redo(prj, win, id, opts) {
    const H = histOf(prj, win);
    if (!H || H.cursor + 1 >= H.steps.length || H.steps[H.cursor + 1].id !== id) throw moved();
    return move(prj, win, H.cursor + 1, opts);
  }
  function goto(prj, win, id, opts) {
    const H = histOf(prj, win);
    if (!H) throw moved();
    const target = id === null || id === undefined ? -1 : indexOf(H, id);
    if (target < -1 || (id !== null && id !== undefined && target < 0)) throw moved();
    return move(prj, win, target, opts);
  }

  return {
    historyScope: scope, historyExit: exit, historyLabel: setLabel, historyRecording: recording, historyContinues: continues, historyRecordXml: recordXml, historySplit: split, historyPlain: plain, historyAddinRecording: addinRecording, historyRecordAddin: recordAddin, historyTouchFile: touchFile, historyClear: clear, historyClearRepaired: clearRepaired,
    historyOwner: ownerChanged, historyDrop: drop, historyProgrammed: programmed, historyLoadedReset: loadedReset, historyIdle: idle, historyStats: stats, historyState: (prj) => histories.get(prj), historyKoTracker: koTracker, historyList: list, historyUndo: undo, historyRedo: redo, historyGoto: goto,
  };
}
