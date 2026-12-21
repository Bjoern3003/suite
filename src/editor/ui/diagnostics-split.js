import { el } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { createSplitter, SPLITTER_PLACE } from '../../shared/ui/splitter.js';
import { splitDirOf } from '../../shared/ui/split-button.js';

export const SPLIT_KEY = 'openknx.diag.split';
export const SPLIT_DIR_KEY = 'openknx.diag.split.dir';
export const SPLIT_ACTIVE_KEY = 'openknx.diag.split.active';
export const SECOND_SUFFIX = '-2';
const SPLIT_MIN_H = 90;
const KEEP_H = 200;
const SPLIT_MIN_W = 300;
const COLUMN_KEYS = [['openknx.cols.diagmonitor', 'openknx.cols.diagmonitor-2'], ['openknx.cols.diagbusmon', 'openknx.cols.diagbusmon-2']];

const getItem = (s, k) => { try { return s?.getItem(k) ?? null; } catch { return null; } };
const setItem = (s, k, v) => { try { s?.setItem(k, v); } catch { } };

export function loadDiagSplit(storage) {
  return { on: getItem(storage, SPLIT_KEY) === '1', dir: splitDirOf(getItem(storage, SPLIT_DIR_KEY)), active: getItem(storage, SPLIT_ACTIVE_KEY) === 'second' ? 'second' : 'main' };
}
export function saveDiagActive(storage, which) {
  setItem(storage, SPLIT_ACTIVE_KEY, which === 'second' ? 'second' : 'main');
}
export function saveDiagSplit(storage, { on, dir }) {
  setItem(storage, SPLIT_KEY, on ? '1' : '0');
  setItem(storage, SPLIT_DIR_KEY, splitDirOf(dir));
}
export function seedSecondColumns(storage) {
  for (const [k, k2] of COLUMN_KEYS) {
    const own = getItem(storage, k2);
    const first = getItem(storage, k);
    if (own === null && first !== null) setItem(storage, k2, first);
  }
}

export function createDiagSplitLayout({ dir = 'h', onUse = () => {} } = {}) {
  const ac = new AbortController();
  const main = el('div', 'diag-splitview-main');
  const second = el('section', 'split-pane diag-pane', { 'aria-label': t('Zweiter Bereich') });
  const element = el('div', 'diag-splitview', {}, main, second);
  const use = (which) => (e) => { if (!e.target?.closest?.('.view-nav')) onUse(which); };
  for (const [node, which] of [[main, 'main'], [second, 'second']]) {
    node.addEventListener('pointerdown', use(which), { capture: true, signal: ac.signal });
    node.addEventListener('focusin', use(which), { signal: ac.signal });
  }
  let cur = null;
  let splitter = null;
  function setDir(next) {
    const d = splitDirOf(next);
    if (d === cur) return;
    cur = d;
    element.classList.toggle('is-vertical', d === 'v');
    second.classList.toggle('is-vertical', d === 'v');
    splitter?.destroy();
    second.style.height = second.style.width = '';
    splitter = d === 'v'
      ? createSplitter(second, { key: 'diag-split-w', edge: 'left', min: SPLIT_MIN_W, max: () => element.clientWidth - SPLIT_MIN_W - SPLITTER_PLACE, standard: () => Math.floor(element.clientWidth / 2) })
      : createSplitter(second, { key: 'diag-split', edge: 'top', min: SPLIT_MIN_H, max: () => element.clientHeight - KEEP_H });
  }
  setDir(dir);
  let lastBox = '';
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => {
      const box = `${element.clientWidth}x${element.clientHeight}`;
      if (box === lastBox || !element.isConnected || document.body.classList.contains('is-splitting')) return;
      lastBox = box;
      splitter?.restore();
    });
    ro.observe(element);
    ac.signal.addEventListener('abort', () => ro.disconnect());
  }
  return {
    element, main, second,
    dir: () => cur,
    setDir,
    restore: () => splitter?.restore(),
    destroy() { ac.abort(); splitter?.destroy(); splitter = null; element.remove(); },
  };
}
