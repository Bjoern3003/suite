
import { child, kids } from './xml.js';

export const ADDIN_DIR = 'AddinData/';
export const ADDIN_NAME_MAX = 50;
export const ADDIN_ID_MAX = 64;
export const ADDIN_ENTRY_MAX_BYTES = 1024 * 1024;
export const ADDIN_APP_MAX_BYTES = 16 * 1024 * 1024;
export const ADDIN_APP_MAX_ENTRIES = 1024;

const NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const ID_RE = /^[A-Za-z_][A-Za-z0-9._-]*$/;

export function addinNameError(name) {
  if (typeof name !== 'string' || !name) return 'empty';
  if (name.length > ADDIN_NAME_MAX) return 'long';
  if (!NAME_RE.test(name) || name.endsWith('.')) return 'invalid';
  return null;
}

export const addinIdValid = (id) => typeof id === 'string' && id.length > 0 && id.length <= ADDIN_ID_MAX && ID_RE.test(id);

export function addinDataOfXml(root) {
  return kids(child(child(child(root, 'KNX'), 'Project'), 'AddinData'), 'AddinData').map((e) => ({ ...e.attrs }));
}

const low = (s) => String(s ?? '').toLowerCase();

export function applyAddinDataEdits(projectEl, { set = [], removed = [] } = {}) {
  if (!projectEl || (!set.length && !removed.length)) return false;
  let changed = false;
  let removedAny = false;
  const wrapper = (create) => {
    let w = child(projectEl, 'AddinData');
    if (w || !create) return w ?? null;
    w = { name: 'AddinData', attrs: {}, children: [] };
    projectEl.children.push(w);
    return w;
  };
  const same = (c, a) => c.name === 'AddinData' && c.attrs.AddinId === a.addinId && low(c.attrs.Name) === low(a.name);
  for (const a of removed) {
    const w = wrapper(false);
    if (!w) continue;
    const n = w.children.length;
    w.children = w.children.filter((c) => !same(c, a));
    if (w.children.length !== n) { changed = true; removedAny = true; }
  }
  for (const a of set) {
    const w = wrapper(true);
    if (w.children.some((c) => same(c, a))) continue;
    w.children.push({ name: 'AddinData', attrs: { Name: a.name, AddinId: a.addinId }, children: [] });
    changed = true;
  }
  const w = wrapper(false);
  if (w && removedAny && !w.children.some((c) => c.name === 'AddinData')) { projectEl.children = projectEl.children.filter((c) => c !== w); changed = true; }
  return changed;
}
