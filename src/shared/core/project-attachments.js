
import { child, kids } from './xml.js';

export const ATTACHMENT_DIR = 'UserFiles/';
const DIR = ATTACHMENT_DIR;
export const isEtsAppAttachment = (name) => /\.etsapp$/i.test(String(name ?? ''));
const isEtsApp = isEtsAppAttachment;
export const ETSAPP_COMMENT = 'DCA';
const commentOf = (name, comment) => {
  const c = String(comment ?? '').trim();
  return isEtsApp(name) && c === ETSAPP_COMMENT ? '' : c;
};
const low = (s) => String(s ?? '').toLowerCase();

export function projectAttachments({ userFiles = [], files = [], sizeOf = () => null } = {}, { raw = false } = {}) {
  const byLower = new Map();
  for (const f of files) if (typeof f === 'string' && f.toLowerCase().startsWith(DIR.toLowerCase()) && f.length > DIR.length) byLower.set(f.slice(DIR.length).toLowerCase(), f);
  const out = [];
  const seen = new Set();
  const add = (name, comment, path) => {
    const key = name.toLowerCase();
    if (!name || seen.has(key)) return;
    seen.add(key);
    const size = path ? sizeOf(path) : null;
    out.push({
      name, kind: isEtsApp(name) ? 'etsApp' : 'file', comment: commentOf(name, comment), size: Number.isFinite(size) ? size : null,
      ...(raw && { path, xmlComment: comment == null ? '' : String(comment) }),
    });
  };
  for (const a of Array.isArray(userFiles) ? userFiles : []) {
    const name = String(a?.Filename ?? '').trim();
    add(name, a?.Comment, byLower.get(name.toLowerCase()) ?? null);
  }
  const rest = [...byLower.values()].filter((p) => !seen.has(p.slice(DIR.length).toLowerCase())).sort((a, b) => a.localeCompare(b));
  for (const p of rest) add(p.slice(DIR.length), null, p);
  return out;
}

export function userFilesOfXml(root) {
  return kids(child(child(child(root, 'KNX'), 'Project'), 'UserFiles'), 'UserFile').map((e) => ({ ...e.attrs }));
}

export function attachmentPath(files, name) {
  const want = low(DIR + name);
  if (!name) return null;
  return (files ?? []).find((f) => typeof f === 'string' && low(f) === want) ?? null;
}

export const ATTACHMENT_NAME_MAX = 255;
export const ATTACHMENT_COMMENT_MAX = 4000;
export function attachmentNameError(name) {
  const s = String(name ?? '');
  if (!s.trim()) return 'empty';
  if (s.length > ATTACHMENT_NAME_MAX) return 'long';
  if (/[\0-\x1f<>:"/\\|?*]/.test(s) || s === '.' || s === '..' || /[. ]$/.test(s)) return 'invalid';
  return null;
}

const str = (v) => (typeof v === 'string' ? v : '');
export function normalizeEdits(v) {
  const o = v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  const added = [];
  const seen = new Set();
  for (const a of Array.isArray(o.added) ? o.added : []) {
    if (!a || attachmentNameError(a.name) || seen.has(low(a.name))) continue;
    seen.add(low(a.name));
    added.push({ name: a.name, comment: str(a.comment), ...(typeof a.file === 'string' && { file: a.file }) });
  }
  const removed = [...new Set((Array.isArray(o.removed) ? o.removed : []).filter((x) => typeof x === 'string' && x).map(low))];
  const comments = [];
  const cseen = new Set();
  for (const c of Array.isArray(o.comments) ? o.comments : []) {
    if (!c || typeof c.name !== 'string' || !c.name || cseen.has(low(c.name))) continue;
    cseen.add(low(c.name));
    comments.push({ name: c.name, comment: str(c.comment) });
  }
  return { added, removed, comments };
}
export const hasEdits = (e) => !!e && (e.added?.length > 0 || e.removed?.length > 0 || e.comments?.length > 0);

export const publicAttachment = (a) => ({ name: a.name, kind: a.kind, comment: a.comment, size: a.size });

function userFilesEl(projectEl, create) {
  let uf = child(projectEl, 'UserFiles');
  if (uf || !create) return uf ?? null;
  uf = { name: 'UserFiles', attrs: {}, children: [] };
  const after = ['Installations', 'ProjectInformation'].map((n) => projectEl.children.findIndex((c) => c.name === n)).find((i) => i >= 0);
  projectEl.children.splice(after === undefined ? 0 : after + 1, 0, uf);
  return uf;
}
const setComment = (e, text) => {
  const before = e.attrs.Comment;
  if (text) e.attrs = { ...e.attrs, Comment: text };
  else if ('Comment' in e.attrs) { const { Comment: _c, ...rest } = e.attrs; e.attrs = rest; }
  return before !== e.attrs.Comment;
};

export function applyUserFileEdits(projectEl, edits) {
  const e = normalizeEdits(edits);
  if (!projectEl || !hasEdits(e)) return false;
  let changed = false;
  const addedBy = new Map(e.added.map((a) => [low(a.name), a]));
  const find = (uf, k) => uf?.children.find((c) => c.name === 'UserFile' && low(c.attrs.Filename) === k) ?? null;
  const ensure = (name) => {
    const uf = userFilesEl(projectEl, true);
    let x = find(uf, low(name));
    if (!x) { x = { name: 'UserFile', attrs: { Filename: name }, children: [] }; uf.children.push(x); changed = true; }
    return x;
  };
  for (const k of e.removed) {
    if (addedBy.has(k)) continue;
    const uf = userFilesEl(projectEl, false);
    if (!uf) continue;
    const n = uf.children.length;
    uf.children = uf.children.filter((c) => !(c.name === 'UserFile' && low(c.attrs.Filename) === k));
    if (uf.children.length !== n) changed = true;
  }
  for (const c of e.comments) if (!addedBy.has(low(c.name))) changed = setComment(ensure(c.name), c.comment) || changed;
  for (const a of e.added) changed = setComment(ensure(a.name), a.comment) || changed;
  const uf = userFilesEl(projectEl, false);
  if (uf && !uf.children.some((c) => c.name === 'UserFile')) { projectEl.children = projectEl.children.filter((c) => c !== uf); changed = true; }
  return changed;
}
