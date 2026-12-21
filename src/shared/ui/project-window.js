import { el } from './dom.js';
import { createProjectPane } from './project-pane.js';
import { createSplitter, SPLITTER_PLACE } from './splitter.js';
import { splitDirOf } from './split-button.js';
import { ratioSizes, ratioPointAt, ratioNext, ratioOf } from './split-ratio.js';
import { t } from './i18n.js';

export { LINE_COLUMNS, SPACE_COLUMNS, GA_COLUMNS, ASSOC_COLUMNS, DEVICE_COLUMNS, PANELS, PRODUCTS_PANEL, ADVANCED_PANEL, ENTRY_COLUMNS, assocMenu } from './project-pane.js';

const OWN = ['lower', 'lowerDir', 'focus', 'onFocus', 'lowerHeight', 'lowerWidth', 'lowerRatioH', 'lowerRatioV', 'onLowerResize', 'upperTreeW', 'lowerTreeW', 'onTreeResize'];
const PANE_MIN_W = 400;
const DIVIDER_FALLBACK = 12;
const ratioText = (i) => (i === 0 ? t('Größe 2:1') : i === 1 ? t('Größe 1:1') : t('Größe 1:2'));

export function createProjectWindow(host, props) {
  const split = (o) => {
    const own = {};
    const pane = {};
    for (const [k, v] of Object.entries(o)) (OWN.includes(k) ? own : pane)[k] = v;
    return { own, pane };
  };
  const first = split(props);
  let w = { lower: null, lowerDir: 'h', focus: 'upper', ...first.own };
  let alive = true;
  const root = el('div', 'project-window');
  host.append(root);
  const upper = createProjectPane(root, { searchId: 'prjdevices-search', tableScope: '.project-pane.is-upper', ...first.pane, onFocus: (inDevice, region) => { if (alive) w.onFocus?.('upper', inDevice, region); } });
  upper.element.classList.add('is-upper');
  let lower = null;
  let lowerGrip = null;
  let gripDir = null;
  let lowerWidth = null;
  const panelSplit = { upper: null, lower: null };
  let applied = null;
  const last = {};
  const treeApplied = { upper: null, lower: null };

  const measure = (node, prop) => {
    if (!node) return 0;
    const v = parseFloat(node.style[prop]) || parseFloat(getComputedStyle(node)[prop]) || 0;
    return v > 0 ? Math.round(v) : 0;
  };
  function sizes() {
    const dir = splitDirOf(w.lowerDir);
    return {
      treeUpper: measure(upper.panel, 'width'),
      treeLower: lower ? measure(lower.panel, 'width') : 0,
      height: lower && dir !== 'v' ? measure(lower.element, 'height') : 0,
      width: lower && dir === 'v' ? measure(lower.element, 'width') : 0,
    };
  }
  const ratioState = { h: null, v: null };
  let pendingStd = false;
  const ac = new AbortController();
  const note = () => { for (const [k, v] of Object.entries(sizes())) if (v) last[k] = v; };

  const dividerW = () => lowerGrip?.grip.getBoundingClientRect().width || DIVIDER_FALLBACK;
  const dividerH = () => lowerGrip?.grip.getBoundingClientRect().height || DIVIDER_FALLBACK;
  const ratioTotal = (dir) => { const v = dir === 'v' ? root.clientWidth - dividerW() : root.clientHeight - dividerH(); return v > 0 ? v : 0; };
  function buildGrip(dir) {
    lowerGrip?.destroy();
    lower.element.style.height = lower.element.style.width = '';
    const prop = dir === 'v' ? 'width' : 'height';
    const onEnd = (px) => {
      const prev = last[prop] || 0;
      if (!px) px = sizes()[prop];
      const at = ratioPointAt(px, ratioTotal(dir));
      const old = ratioState[dir];
      ratioState[dir] = at < 0 ? null : { i: at, dir: prev && px !== prev ? (px > prev ? 1 : -1) : old?.i === at ? old.dir : 0 };
      applied = `${dir}:${px}:${ratioState[dir]?.i ?? ''}`;
      w[dir === 'v' ? 'lowerWidth' : 'lowerHeight'] = px;
      w[dir === 'v' ? 'lowerRatioV' : 'lowerRatioH'] = ratioState[dir];
      w.onLowerResize?.(px, dir, prev, ratioState[dir]);
      if (px) last[prop] = px;
    };
    const snap = () => { const total = ratioTotal(dir); return total ? ratioSizes(total) : []; };
    const dblTarget = () => {
      const total = ratioTotal(dir);
      if (!total || !lower) return null;
      const next = ratioNext(measure(lower.element, prop), total, ratioState[dir]);
      return { size: next.size, text: ratioText(next.i) };
    };
    lowerGrip = dir === 'v'
      ? createSplitter(lower.element, { key: 'prj-lower-w', edge: 'left', min: PANE_MIN_W, max: () => root.clientWidth - dividerW() - PANE_MIN_W,
        standard: () => { const total = ratioTotal('v'); return total ? ratioSizes(total)[1] : 0; }, snap, dblTarget, onEnd })
      : createSplitter(lower.element, { key: 'prj-catalog', edge: 'top', min: 120, max: () => root.clientHeight - 120,
        standard: () => { const total = ratioTotal('h'); return total ? ratioSizes(total)[0] : 0; }, snap, dblTarget, onEnd });
    gripDir = dir;
    applied = null;
  }

  function syncLower(lowerChanged = true) {
    const lp = w.lower ? { ...w.lower, tableScope: '.project-pane.is-lower', onFocus: (inDevice, region) => { if (alive) w.onFocus?.('lower', inDevice, region); } } : null;
    const dir = splitDirOf(w.lowerDir);
    if (lp && !lower) {
      lower = createProjectPane(root, lp);
      lower.element.classList.add('is-lower');
      gripDir = null;
      lowerWidth = createSplitter(lower.panel, { key: 'prj-lower-panel', edge: 'right', min: 200, max: () => (lower?.element.clientWidth ?? root.clientWidth) - 300 - SPLITTER_PLACE,
        snap: () => panelSnap('lower'), snapStandard: true, followHint: canFollow, follow: (px, end) => panelFollow('lower', px, end), followReset: () => panelReset('lower'), onEnd: (px) => treeEnd('lower', px) });
      panelSplit.lower = lowerWidth;
      treeApplied.lower = null;
    } else if (lp) { if (lowerChanged) lower.update(lp); }
    else if (lower) {
      lowerWidth.destroy();
      lowerGrip.destroy();
      lower.destroy();
      lower = lowerGrip = lowerWidth = gripDir = null;
      ratioState.h = ratioState.v = null;
      pendingStd = false;
      panelSplit.lower = null;
      treeApplied.lower = null;
    }
    if (lower && gripDir !== dir) buildGrip(dir);
    const px = Math.round((dir === 'v' ? w.lowerWidth : w.lowerHeight) || 0);
    const given = px ? ratioOf(dir === 'v' ? w.lowerRatioV : w.lowerRatioH) : null;
    if (lower && `${dir}:${px}:${given?.i ?? ''}` !== applied) {
      const total = ratioTotal(dir);
      if (px && given && dir === 'h' && total) lowerGrip.setSize(ratioSizes(total)[given.i], false);
      else if (px) lower.element.style[dir === 'v' ? 'width' : 'height'] = `${px}px`;
      else lowerGrip.restore();
      applied = `${dir}:${px}:${given?.i ?? ''}`;
      if (px) ratioState[dir] = given;
      else {
        const cur = parseFloat(lower.element.style[dir === 'v' ? 'width' : 'height']) || 0;
        const at = cur ? ratioPointAt(cur, total, 0) : -1;
        ratioState[dir] = at < 0 ? null : { i: at, dir: 0 };
        pendingStd = dir === 'h' && !cur;
      }
    }
    applyTree('upper');
    applyTree('lower');
    note();
    root.classList.toggle('is-split', !!lower);
    root.classList.toggle('is-split-v', !!lower && dir === 'v');
    upper.element.classList.toggle('is-active', !!lower && w.focus !== 'lower');
    lower?.element.classList.toggle('is-active', w.focus === 'lower');
  }
  function applyTree(which) {
    const v = w[`${which}TreeW`];
    const sp = panelSplit[which];
    if (!sp || !Number.isFinite(v) || v < 0 || Math.round(v) === treeApplied[which]) return;
    treeApplied[which] = Math.round(v);
    if (treeApplied[which]) sp.setSize(treeApplied[which], false); else sp.restore();
  }
  syncLower();

  function canFollow() { return !!lower && splitDirOf(w.lowerDir) === 'h'; }
  function panelFollow(which, px, end) {
    if (!lower || splitDirOf(w.lowerDir) !== 'h') return;
    const other = which === 'upper' ? 'lower' : 'upper';
    const c = panelSplit[other]?.setSize(px, end);
    if (end && c) treeEnd(other, c);
  }
  function treeEnd(which, px) {
    const key = which === 'upper' ? 'treeUpper' : 'treeLower';
    const prev = last[key] || 0;
    if (!px) px = sizes()[key];
    treeApplied[which] = px; w[`${which}TreeW`] = px; w.onTreeResize?.(which, px, prev);
    if (px) last[key] = px;
  }
  function panelReset(which) {
    if (!lower || splitDirOf(w.lowerDir) !== 'h') return;
    const other = which === 'upper' ? 'lower' : 'upper';
    const sp = panelSplit[other];
    if (!sp) return;
    sp.reset();
    treeEnd(other, 0);
  }
  function holdRatio() {
    if (!alive || !lower || !lowerGrip || splitDirOf(w.lowerDir) !== 'h') return;
    const total = ratioTotal('h');
    if (!total) return;
    if (pendingStd) {
      pendingStd = false;
      lowerGrip.restore();
      const cur = parseFloat(lower.element.style.height) || 0;
      const at = cur ? ratioPointAt(cur, total, 0) : -1;
      ratioState.h = at < 0 ? null : { i: at, dir: 0 };
      note();
    }
    const st = ratioState.h;
    if (!st) return;
    const target = ratioSizes(total)[st.i];
    if (measure(lower.element, 'height') !== target) { lowerGrip.setSize(target, false); note(); }
  }
  window.addEventListener('resize', holdRatio, { signal: ac.signal });
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(holdRatio);
    ro.observe(root);
    ac.signal.addEventListener('abort', () => ro.disconnect());
  }
  function panelSnap(which) {
    const other = which === 'upper' ? lower?.panel : upper.panel;
    if (!lower || splitDirOf(w.lowerDir) !== 'h' || !other) return [];
    const v = parseFloat(getComputedStyle(other).width);
    return v > 0 ? [Math.round(v)] : [];
  }

  return {
    element: root, panelSnap, panelFollow, panelReset, canFollow, holdRatio, setUpperSplitter(s) { panelSplit.upper = s; treeApplied.upper = null; applyTree('upper'); note(); }, sizes, treeEnd, upper, tree: upper.tree, deviceSlot: upper.deviceSlot,
    get lower() { return lower; },
    update(next = {}) {
      if (!alive) return;
      const { own, pane } = split(next);
      w = { ...w, ...own };
      if (Object.keys(pane).length || !Object.keys(own).length) upper.update(pane);
      syncLower('lower' in next);
    },
    clearSearch(which) { (which === 'lower' ? lower : upper)?.clearSearch(); },
    centerTree(which) { return (which === 'lower' ? lower : upper)?.centerTree() ?? false; },
    destroy() {
      if (!alive) return;
      alive = false;
      ac.abort();
      lowerWidth?.destroy();
      lowerGrip?.destroy();
      lower?.destroy();
      upper.destroy();
      root.remove();
    },
  };
}
