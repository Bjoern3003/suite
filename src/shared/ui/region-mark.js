const MARK = 'is-last-region';
const MARK_STATIC = 'is-last-region--static';

const visible = (el) => el.getClientRects().length > 0;
const INNER_SPLITTERS = '.workspace > .splitter, .device-main > .splitter, .split-main > .splitter, .split-content > .splitter, .logic-body > .splitter';
const isBorder = (c) => c.classList.contains('splitter') && !c.matches(INNER_SPLITTERS);
const isSplitter = (c) => isBorder(c) && visible(c);
const isState = (c) => /^(is-|has-)/.test(c) || c === 'selected' || c === 'active' || c === 'hidden';
const stable = (el) => Array.from(el.classList).filter((c) => !isState(c));
const sameKind = (a, b) => a.tagName === b.tagName && stable(a).join(' ') === stable(b).join(' ');

function isRegion(el) {
  if (!el || Array.from(el.querySelectorAll('.splitter')).some((c) => isSplitter(c))) return false;
  if (el.matches('.shell-main, .props, .props-rail') || el.parentElement?.classList.contains('shell-body')) return false;
  return true;
}
const isMarkable = (el) => !!el?.parentElement && visible(el) && Array.from(el.parentElement.children).some(isSplitter) && isRegion(el);

function topRegion(start) {
  const top = start.closest('.cat-top');
  if (!top) return null;
  const body = top.parentElement && Array.from(top.parentElement.children).find((c) => c !== top && c.classList.contains('cat-body'));
  if (!body) return null;
  if (start.closest('.cat-pane-head')) return body.querySelector(':scope > .cat-tree-pane');
  if (start.closest('.cat-toolbar')) return body.querySelector(':scope > .cat-main');
  return null;
}

function findRegion(start) {
  const top = topRegion(start);
  if (top && isMarkable(top)) return top;
  for (let el = start; el; el = el.parentElement) {
    if (el.classList.contains('splitter')) return null;
    const parent = el.parentElement;
    if (parent && Array.from(parent.children).some(isSplitter)) return isRegion(el) ? el : null;
  }
  return null;
}

const STATE = new WeakMap();
const state = () => { let st = STATE.get(document); if (!st) STATE.set(document, st = { lastDesc: null, wins: new WeakMap(), last: new WeakMap(), raf: 0, subs: new Set() }); return st; };

function windowOf(el) {
  for (let cur = el; cur?.parentElement; cur = cur.parentElement) if (cur.parentElement.classList.contains('shell-main')) return cur;
  return document.body;
}
function visibleWindows() {
  const main = document.querySelector('.shell-main');
  const wins = main ? Array.from(main.children) : [document.body];
  return wins.filter(visible);
}
const marksIn = (win) => Array.from(document.querySelectorAll('.' + MARK)).filter((m) => windowOf(m) === win && visible(m));

function describe(el) {
  const path = [];
  for (let cur = el; cur && cur !== document.body; cur = cur.parentElement) {
    const parent = cur.parentElement;
    if (!parent) return null;
    const same = Array.from(parent.children).filter((c) => sameKind(c, cur));
    path.unshift({ tag: cur.tagName, cls: stable(cur), idx: same.indexOf(cur), ...(cur.id && { id: cur.id }) });
  }
  return path;
}

function resolve(desc) {
  if (!Array.isArray(desc) || !desc.length) return null;
  let cur = document.body;
  for (const s of desc) {
    let next = null;
    if (s.id) next = document.getElementById(s.id);
    if (!next) {
      const same = Array.from(cur.children).filter((c) => c.tagName === s.tag && stable(c).join(' ') === s.cls.join(' '));
      next = same[s.idx] ?? null;
    }
    if (!next) return null;
    cur = next;
  }
  return cur !== document.body && isMarkable(cur) ? cur : null;
}

function setMark(region) {
  const win = windowOf(region), st = state();
  for (const el of document.querySelectorAll('.' + MARK)) {
    if (el === region || windowOf(el) !== win) continue;
    el.classList.remove(MARK, MARK_STATIC);
  }
  region.classList.add(MARK);
  if (!region.classList.contains(MARK_STATIC) && getComputedStyle(region).position === 'static') region.classList.add(MARK_STATIC);
  st.last.set(win, region);
  const d = describe(region);
  if (d) st.lastDesc = d, st.wins.set(win, d);
}

export function reapplyRegion() {
  const st = state();
  for (const win of visibleWindows()) {
    const marks = [];
    for (const m of marksIn(win)) if (isMarkable(m)) marks.push(m); else m.classList.remove(MARK, MARK_STATIC);
    if (marks.length) {
      const keep = marks.includes(st.last.get(win)) ? st.last.get(win) : marks[marks.length - 1];
      for (const m of marks) if (m !== keep) m.classList.remove(MARK, MARK_STATIC);
      continue;
    }
    const el = resolve(st.wins.get(win));
    if (el && windowOf(el) === win) setMark(el);
  }
}

function track(e) {
  const t = e.target;
  if (!(t instanceof Element)) return;
  if (t.closest('dialog')) return;
  const region = findRegion(t);
  if (!region) return;
  const changed = !region.classList.contains(MARK);
  setMark(region);
  if (changed) for (const cb of [...state().subs]) cb();
}

export function onRegionChange(cb) {
  const subs = state().subs;
  subs.add(cb);
  return () => subs.delete(cb);
}

export function installRegionMark() {
  if (document.documentElement.dataset.regionMark) return;
  document.documentElement.dataset.regionMark = '1';
  document.addEventListener('pointerdown', track, true);
  document.addEventListener('focusin', track, true);
  const st = state();
  new MutationObserver(() => {
    if (st.raf) return;
    st.raf = requestAnimationFrame(() => { st.raf = 0; reapplyRegion(); });
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
}

export function markRegionAt(el) {
  const region = el ? findRegion(el) : null;
  if (region && isMarkable(region)) setMark(region);
}

export function regionSnapshot() {
  const st = state();
  for (const win of visibleWindows()) {
    const el = marksIn(win).find(isMarkable);
    if (el) return describe(el);
  }
  for (const win of visibleWindows()) if (st.wins.get(win)) return st.wins.get(win);
  return st.lastDesc;
}

export function activeRegion(from = document.activeElement) {
  const at = from instanceof Element && from !== document.body && from !== document.documentElement ? from : null;
  if (at) {
    if (at.closest('dialog')) return null;
    const own = findRegion(at);
    return own && isMarkable(own) ? own : null;
  }
  const st = state();
  const marks = visibleWindows().map((win) => {
    const m = marksIn(win).filter(isMarkable);
    return m.includes(st.last.get(win)) ? st.last.get(win) : m.at(-1) ?? null;
  }).filter(Boolean);
  return marks.length === 1 ? marks[0] : null;
}

export function restoreRegion(desc) {
  if (!Array.isArray(desc) || !desc.length) return;
  state().lastDesc = desc;
  const el = resolve(desc);
  if (el) setMark(el);
}
