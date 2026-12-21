import { isUtf8 } from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import { decodeText } from '../../../../shared/core/knxproj-container.js';
import { isNormal } from '../../../../shared/core/knxproj-write.js';
import { parseXml } from '../../../../shared/core/xml.js';
import { reparseEdits } from '../../../../shared/core/xml-splice.js';
import { applyEditsToBytes } from '../../../../shared/server/xml-journal.js';
import { diffBytes } from './history-diff.js';
import { corruptXmlError, StoreError } from './base.js';
import { runBarrier } from './deferred.js';
import { NO_PROJECT, projectFolder } from '../../../../shared/server/product-places.js';
import { rawPath } from './io.js';
import { journalGen } from './journal.js';
import { readXmlFiles } from './derive.js';

export const XML_DOC_MAX = 2;
export const TREE_IDLE_MS = 5 * 60_000;
export const DOC_IDLE_MS = 30 * 60_000;

let backgroundDepth = 0;
export function background(fn) { backgroundDepth++; try { return fn(); } finally { backgroundDepth--; } }
export const inBackground = () => backgroundDepth > 0;

export const isFrozenWrite = (e) => e instanceof TypeError && /read only|not extensible|frozen|Cannot (assign|add|delete|define)/i.test(e.message);
export function rethrowFrozen(e) { if (isFrozenWrite(e)) throw e; }

const MAX_INSTALLATIONS = 32;
const CANDIDATES = ['project.xml', ...Array.from({ length: MAX_INSTALLATIONS }, (_, i) => `${i}.xml`)];
const isXmlName = (name) => /^(project|\d+)\.xml$/.test(name);

function statKey(box, name, file = rawPath(box, `project/${name}`)) {
  try {
    const s = fs.statSync(file, { throwIfNoEntry: false });
    return s ? `${s.size}/${s.mtimeMs}/${s.ino}/${s.ctimeMs}` : '-';
  } catch { return '-'; }
}
export function statKeys(box) {
  const at = box.project ? box : { ...box, project: projectFolder(box.dir) ?? NO_PROJECT };
  let present = null;
  try { present = new Set(fs.readdirSync(path.dirname(rawPath(at, `project/${CANDIDATES[0]}`))).map((n) => n.toLowerCase())); } catch (e) { if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') present = new Set(); }
  return new Map(CANDIDATES.map((n) => {
    const file = rawPath(at, `project/${n}`);
    return [n, present && !present.has(path.basename(file).toLowerCase()) ? '-' : statKey(box, n, file)];
  }));
}
export const joinKeys = (keys) => [...keys.values()].join('|');

const DAMAGE_CODES = new Set(['rawCorrupt', 'rawMissing', 'noXml']);
export const isDamage = (e) => e instanceof StoreError && DAMAGE_CODES.has(e.extra?.code);
const damageMarks = new Map();
const DAMAGE_MAX = 64;
export function markDamaged(box, error, key = joinKeys(statKeys(box))) {
  damageMarks.delete(box.dir);
  damageMarks.set(box.dir, { error, key });
  while (damageMarks.size > DAMAGE_MAX) damageMarks.delete(damageMarks.keys().next().value);
}
export function damageOf(box) {
  const m = damageMarks.get(box.dir);
  if (!m) return null;
  if (m.key === joinKeys(statKeys(box))) return m.error;
  damageMarks.delete(box.dir);
  return null;
}
export const noXmlError = () => new StoreError(409, 'Das Projekt enthält keine Projekt-XML.', { code: 'noXml' });

function deepFreeze(el) {
  Object.freeze(el);
  Object.freeze(el.attrs);
  Object.freeze(el.children);
  if (el.span) Object.freeze(el.span);
  if (el.texts) { for (const t of el.texts) Object.freeze(t); Object.freeze(el.texts); }
  for (const c of el.children) deepFreeze(c);
}

const BOM = Buffer.from([0xEF, 0xBB, 0xBF]);
const hasBom = (b) => b.length >= 3 && b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF;
const isCont = (b) => (b & 0xC0) === 0x80;
const KEEP_BOM = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function charEditsOf(oldBytes, oldText, newBytes) {
  if (!hasBom(oldBytes) || !hasBom(newBytes) || !isUtf8(oldBytes) || !isUtf8(newBytes)) return null;
  const d = diffBytes(oldBytes, newBytes);
  if (!d) return null;
  const hunks = [];
  let shift = 0;
  for (const [at, del, ins] of d.list) {
    let os = at;
    let oe = at + del;
    let ns = at + shift;
    let ne = ns + ins;
    shift += ins - del;
    while (os > 0 && (isCont(oldBytes[os]) || isCont(newBytes[ns]))) { os--; ns--; }
    while (oe < oldBytes.length && (isCont(oldBytes[oe]) || isCont(newBytes[ne]))) { oe++; ne++; }
    if (os < 3) return null;
    const last = hunks[hunks.length - 1];
    if (last && os <= last.oe) { last.oe = Math.max(last.oe, oe); last.ne = ne + (last.oe - oe); }
    else hunks.push({ os, oe, ns, ne });
  }
  const edits = [];
  let pos = 3;
  let chars = 0;
  for (const h of hunks) {
    chars += pos < h.os ? oldBytes.toString('utf8', pos, h.os).length : 0;
    const del = oldBytes.toString('utf8', h.os, h.oe).length;
    edits.push({ at: chars, del, ins: KEEP_BOM.decode(newBytes.subarray(h.ns, h.ne)) });
    chars += del;
    pos = h.oe;
  }
  if (chars > oldText.length) return null;
  return edits;
}

let docSeq = 0;

export class XmlFile {
  constructor(name, text, bytes, version, key) {
    this.name = name;
    this.text = text;
    this.bytes = bytes;
    this.version = version;
    this.statKey = key;
    this._tree = null;
    this._normal = null;
    this.box = null;
    this.doc = null;
    this.viaPatch = false;
  }
  get tree() {
    if (!this._tree) this._tree = this._parse();
    return this._tree;
  }
  get spanTree() { return this.tree; }
  _parse() {
    let t;
    try { t = parseXml(this.text, { spans: true, detach: true }); } catch (e) {
      const err = corruptXmlError(e);
      if (this.box && this.doc && isDamage(err) && statKey(this.box, this.name) === this.statKey) markDamaged(this.box, err, this.doc.key);
      throw err;
    }
    deepFreeze(t);
    return t;
  }
  dropTree() { this._tree = null; }
  get normal() {
    if (this._normal === null) {
      try { this._normal = !!this.bytes && isNormal(this.text, this.tree) && this.bytes.equals(Buffer.concat([BOM, Buffer.from(this.text, 'utf8')])); } catch { this._normal = false; }
    }
    return this._normal;
  }
  patched(newBytes, version) {
    try {
      if (!this.bytes || !this._tree || !Buffer.isBuffer(newBytes) || !hasBom(this.bytes) || !hasBom(newBytes)) return null;
      if (hasBom(this.bytes.subarray(3)) || hasBom(newBytes.subarray(3))) return null;
      const edits = charEditsOf(this.bytes, this.text, newBytes);
      if (!edits) return null;
      if (!applyEditsToBytes(this.bytes, this.text, edits).equals(newBytes)) return null;
      const r = reparseEdits({ text: this.text, root: this._tree, edits });
      if (!r) return null;
      const f = new XmlFile(this.name, r.text, newBytes, version, null);
      f._tree = r.root;
      f.viaPatch = true;
      return f;
    } catch { return null; }
  }
  get bom() { return this.bytes ? this.bytes[0] === 0xEF && this.bytes[1] === 0xBB && this.bytes[2] === 0xBF : null; }
}

export class XmlDoc {
  constructor({ cipher, files, keys, version = 1, id = ++docSeq, gen = 0 }) {
    this.id = id;
    this.cipher = cipher;
    this.gen = gen;
    this.files = files;
    this.keys = keys;
    this.key = joinKeys(keys);
    this.version = version;
    for (const f of files.values()) if (f.box) f.doc = this;
    this.used = Date.now();
    const installations = [...files.values()].filter((f) => f.name !== 'project.xml').sort((a, b) => parseInt(a.name, 10) - parseInt(b.name, 10));
    const doc = this;
    this.view = {
      docKey: `d${this.id}:${version}`,
      projectXml: files.get('project.xml')?.text ?? null,
      installations: installations.map((f) => ({ file: f.name, text: f.text })),
      tree: (name) => { const f = doc.files.get(name); return f?.text ? f.tree : null; },
      held: (name) => { const f = doc.files.get(name); return f?.text ? { root: f.tree, text: f.text, get normal() { return f.normal; } } : null; },
    };
  }

  static load(box) {
    runBarrier(box.dir, { soft: true });
    const keys = statKeys(box);
    const bytes = new Map();
    let read;
    try { read = readXmlFiles(box, bytes); } catch (e) { if (isDamage(e) && !box.cipher) markDamaged(box, e, joinKeys(keys)); throw e; }
    if (!read) { if (!box.cipher) markDamaged(box, noXmlError(), joinKeys(keys)); return null; }
    const files = new Map();
    const add = (name, text) => { const f = new XmlFile(name, text, bytes.get(name) ?? null, 1, keys.get(name)); f.box = box; files.set(name, f); };
    add('project.xml', read.projectXml);
    for (const f of read.installations) add(f.file, f.text);
    return new XmlDoc({ cipher: box.cipher, files, keys, gen: journalGen(box.dir) });
  }

  next(box, written) {
    const version = this.version + 1;
    const files = new Map(this.files);
    for (const w of written) {
      if (w.patch && isXmlName(w.name)) {
        const pf = this.files.get(w.name)?.patched(w.data, version);
        if (pf) { files.set(w.name, pf); continue; }
      }
      if (typeof w.plain === 'string' && w.tree && isXmlName(w.name)) {
        const f = new XmlFile(w.name, w.plain, w.data, version, null);
        f._tree = w.tree;
        f._normal = true;
        files.set(w.name, f);
        continue;
      }
      if (typeof w.text !== 'string' || !isXmlName(w.name) || !w.text.isWellFormed()) return null;
      const text = w.text.charCodeAt(0) === 0xFEFF ? decodeText(w.data) : w.text;
      files.set(w.name, new XmlFile(w.name, text, w.data, version, null));
    }
    const keys = statKeys(box);
    for (const f of files.values()) if (f.statKey === null) f.statKey = keys.get(f.name);
    return new XmlDoc({ cipher: box.cipher, files, keys, version, id: this.id, gen: journalGen(box.dir) });
  }

  rekey(box) {
    const keys = statKeys(box);
    this.keys = keys;
    this.key = joinKeys(keys);
    this.gen = journalGen(box.dir);
    for (const f of this.files.values()) f.statKey = keys.get(f.name);
  }

  dropTrees() { for (const f of this.files.values()) f.dropTree(); }

  bytesOf(name) { return this.files.get(name)?.bytes ?? null; }
}

export class XmlDocs extends Map {
  constructor(max = XML_DOC_MAX, { treeMs = TREE_IDLE_MS, docMs = DOC_IDLE_MS, now = Date.now } = {}) {
    super();
    this.max = max;
    this.treeMs = treeMs;
    this.docMs = docMs;
    this.now = now;
    this.spare = null;
    this.timer = null;
  }
  get(prj) { return super.get(prj) ?? (this.spare?.prj === prj ? this.spare.doc : undefined); }
  onDrop(fn) { (this.dropHooks ??= new Set()).add(fn); return () => this.dropHooks.delete(fn); }
  fire(prj) { if (this.dropHooks) for (const fn of this.dropHooks) { try { fn(prj); } catch { } } }
  evictOldest() { const prj = this.keys().next().value; super.delete(prj); this.fire(prj); }
  set(prj, doc) {
    doc.used = this.now();
    if (this.spare?.prj === prj) { const old = this.spare.doc; this.spare = null; if (old !== doc) this.fire(prj); }
    if (inBackground() && !super.has(prj)) {
      if (this.spare && this.spare.prj !== prj) this.fire(this.spare.prj);
      this.spare = { prj, doc }; this.arm(); return this;
    }
    const prev = super.get(prj);
    super.delete(prj);
    super.set(prj, doc);
    if (prev && prev !== doc) this.fire(prj);
    while (this.size > this.max) this.evictOldest();
    this.arm();
    return this;
  }
  delete(prj) {
    let had = false;
    if (this.spare?.prj === prj) { this.spare = null; had = true; }
    if (super.delete(prj)) had = true;
    if (had) this.fire(prj);
    return had;
  }
  clear() {
    const prjs = [...this.keys(), ...(this.spare ? [this.spare.prj] : [])];
    this.spare = null;
    super.clear();
    for (const prj of prjs) this.fire(prj);
  }
  touch(prj) {
    const d = this.get(prj);
    if (!d) return;
    d.used = this.now();
    if (inBackground()) return;
    this.spare = this.spare?.prj === prj ? null : this.spare;
    super.delete(prj);
    super.set(prj, d);
    while (this.size > this.max) this.evictOldest();
  }
  sweep() {
    const t = this.now();
    for (const [prj, d] of [...this.entries(), ...(this.spare ? [[this.spare.prj, this.spare.doc]] : [])]) {
      if (t - d.used >= this.docMs) this.delete(prj);
      else if (t - d.used >= this.treeMs) d.dropTrees();
    }
  }
  arm() {
    if (this.timer) return;
    const ref = new WeakRef(this);
    this.timer = setInterval(() => {
      const me = ref.deref();
      if (!me) return;
      me.sweep();
      if (!me.size && !me.spare) { clearInterval(me.timer); me.timer = null; }
    }, 60_000);
    this.timer.unref?.();
  }
}
