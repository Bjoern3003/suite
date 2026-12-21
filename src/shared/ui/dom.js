
export const $ = (sel) => document.querySelector(sel);

export const NO_AUTOFILL = { autocomplete: 'off', 'data-1p-ignore': 'true', 'data-lpignore': 'true', 'data-bwignore': 'true', 'data-form-type': 'other' };

const plain = (x) => { const o = Object.getPrototypeOf(x); return o === Object.prototype || o === null; };
function same(a, b, path) {
  if (Object.is(a, b) && (typeof a !== 'object' || a === null)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (path.has(a) || path.has(b)) return false;
  path.add(a);
  try {
    if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i], path));
    if (a instanceof Set) return b instanceof Set && a.size === b.size && [...a].every((x) => b.has(x) && (typeof x !== 'object' || x === null));
    if (!plain(a) || !plain(b)) return false;
    const ka = Object.keys(a);
    return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && same(a[k], b[k], path));
  } finally { path.delete(a); }
}
export function sameData(a, b) {
  try { return same(a, b, new Set()); } catch { return false; }
}

class Unvergleichbar {}

function clone(a, path) {
  if (typeof a !== 'object' || a === null) return a;
  if (path.has(a)) return new Unvergleichbar();
  path.add(a);
  try {
    if (Array.isArray(a)) return a.map((x) => clone(x, path));
    if (a instanceof Set) return new Set([...a].map((x) => clone(x, path)));
    if (!plain(a)) return new Unvergleichbar();
    return Object.fromEntries(Object.entries(a).map(([k, v]) => [k, clone(v, path)]));
  } finally { path.delete(a); }
}
export function cloneData(a) {
  try { return clone(a, new Set()); } catch { return new Unvergleichbar(); }
}

const SPIN_MS = 2000;
const TEXT_TYPES = new Set(['text', 'search', 'number', 'tel', 'url', 'email']);
const wantsNoAutofill = (tag, attrs) => (tag === 'textarea' || (tag === 'input' && TEXT_TYPES.has(String(attrs.type ?? 'text').toLowerCase()))) && !('autocomplete' in attrs);
export const el = (tag, cls, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (cls && /(^|\s)mdi-spin(\s|$)/.test(cls)) e.style.setProperty('--spin-phase', `-${Math.round(performance.now() % SPIN_MS)}ms`);
  if (wantsNoAutofill(tag, attrs)) attrs = { ...NO_AUTOFILL, ...attrs };
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'text') e.textContent = v;
    else if (k === 'style') e.style.cssText = v === true ? '' : String(v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids) if (k) e.append(k);
  return e;
};

export function showDeviceTools(on) {
  for (const s of ['#device-tools', '#view-tools']) { const e = $(s); if (e) e.hidden = !on; }
}
export function syncChildren(parent, nodes) {
  const keep = new Set(nodes);
  let changed = false;
  for (const c of [...parent.childNodes]) if (!keep.has(c)) { c.remove(); changed = true; }
  const active = parent.ownerDocument.activeElement;
  let cur = parent.firstChild;
  for (const n of nodes) {
    if (n !== cur && n.parentNode === parent && n.contains(active)) {
      while (cur !== n) { const next = cur.nextSibling; parent.append(cur); cur = next; }
      changed = true;
    }
    if (n === cur) cur = cur.nextSibling;
    else { parent.insertBefore(n, cur); changed = true; }
  }
  return changed;
}

export const onDoubleClick = (node, fn) => node.addEventListener('click', (e) => { if (e.detail === 2) fn(e); });

export function keepDefaultEditable(inp, std) {
  if (!std || inp.readOnly || inp.disabled) return;
  let mouseDown = false;
  inp.addEventListener('mousedown', () => { mouseDown = true; });
  inp.addEventListener('mouseup', () => { mouseDown = false; });
  inp.addEventListener('focus', () => {
    if (inp.value !== '') return;
    inp.value = std;
    inp.select?.();
    if (inp.matches?.(':active') || mouseDown) inp.addEventListener('mouseup', (e) => e.preventDefault(), { once: true });
  });
  inp.addEventListener('blur', () => { if (inp.value === std) inp.value = ''; });
}
