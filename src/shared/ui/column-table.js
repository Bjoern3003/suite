import { singleLine } from '../core/format.js';
import { el, syncChildren } from './dom.js';
import { t } from './i18n.js';
import { setTip } from './tooltip.js';
import { NATURAL } from './collator.js';
import { viewStorage } from '../platform/view-storage.js';
import { fitColumns, truncateText } from './column-fit.js';
import { appendOperation } from './key-chips.js';
import { markedText, markTextNodes, markable } from './search-highlight.js';

const MIN_W = 12;

export const VIRTUAL_MIN = 200;
export const VIRTUAL_OVERSCAN = 20;
const VIRTUAL_MARGIN = 6;
const VIRTUAL_ROW_H = 20;
const VIRTUAL_HEAD_H = 24;
const VIRTUAL_VIEW_H = 600;
const DETACH_ROWS = 50;

const SHEETS = Symbol.for('columnTable.widthSheets');
function createWidthRules() {
  const ok = typeof CSSStyleSheet === 'function' && typeof CSSStyleSheet.prototype.replaceSync === 'function' && 'adoptedStyleSheets' in document;
  if (!ok) {
    const style = el('style');
    return { set: (css) => { style.textContent = css; }, attach: (table) => table.append(style), dispose() {}, text: () => style.textContent };
  }
  const sheet = new CSSStyleSheet();
  let css = '';
  let entry = null;
  const live = (doc) => (doc[SHEETS] ?? []).filter((e) => {
    const tb = e.ref.deref();
    if (!tb) return false;
    if (tb.isConnected) e.seen = true;
    return tb.isConnected || !e.seen;
  });
  const publish = (doc, entries) => {
    const ours = new Set((doc[SHEETS] ?? []).map((e) => e.sheet));
    doc[SHEETS] = entries;
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets.filter((x) => !ours.has(x)), ...entries.map((e) => e.sheet)];
  };
  return {
    set(text) {
      css = text;
      sheet.replaceSync(text);
      if (entry?.ref.deref()?.isConnected) entry.seen = true;
    },
    attach(table) {
      entry = { sheet, ref: new WeakRef(table), seen: false };
      publish(document, [...live(document), entry]);
    },
    dispose() { if (entry) publish(document, live(document).filter((e) => e !== entry)); entry = null; },
    text: () => css,
  };
}

export const columnWidthCss = (table) => table.widthRules?.text() ?? table.querySelector('style')?.textContent ?? '';
export const PIN_W = 23;
const ICON_PAD = 3 + 4;
const scrollReserve = (node) => { const v = parseFloat(getComputedStyle(node).getPropertyValue('--space-col-scrollbar-reserve')); return Number.isFinite(v) ? v : 6; };
const SLIVER_W = 24;
const minDragOf = (c) => Math.max(MIN_W, c?.minDrag ?? 0);

const availOf = (box) => { const cs = getComputedStyle(box); return Math.floor(box.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0)); };
const fitAvailOf = (box) => {
  const cs = getComputedStyle(box);
  const n = (v) => parseFloat(v) || 0;
  const borders = n(cs.borderLeftWidth) + n(cs.borderRightWidth);
  const gap = Math.round((box.offsetWidth || 0) - borders - box.clientWidth);
  const bar = gap > 1 ? gap : 0;
  return Math.floor(box.getBoundingClientRect().width - borders - n(cs.paddingLeft) - n(cs.paddingRight) - bar);
};

const SESSION_SORTS = Symbol.for('columnTable.sessionSorts');
const sessionSorts = () => (globalThis[SESSION_SORTS] ??= new Map());

export function columnState(storeKey, columns, defaultSort = null, legacyKey = null, sessionSort = false, store = null) {
  const vs = () => store ?? viewStorage();
  let saved = null;
  try {
    const vsNow = vs();
    saved = JSON.parse(vsNow.getItem(storeKey) || (legacyKey && vsNow.getItem(legacyKey)) || 'null');
  } catch { }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) saved = null;
  else saved = { ...saved, order: Array.isArray(saved.order) ? saved.order : undefined, hidden: Array.isArray(saved.hidden) ? saved.hidden : undefined,
    widths: saved.widths && typeof saved.widths === 'object' && !Array.isArray(saved.widths) ? saved.widths : undefined };
  const known = new Set(columns.map((c) => c.key));
  const ownCols = columns.filter((c) => !c.pinned);
  const own = new Set(ownCols.map((c) => c.key));
  let order = (saved?.order ?? []).filter((k) => own.has(k));
  const fresh = saved ? ownCols.filter((c) => (c.hidden || c.hiddenForSaved) && !order.includes(c.key)).map((c) => c.key) : [];
  ownCols.forEach((c, i) => {
    if (order.includes(c.key)) return;
    const prev = ownCols.slice(0, i).reverse().find((p) => order.includes(p.key));
    order.splice(prev ? order.indexOf(prev.key) + 1 : 0, 0, c.key);
  });
  const defHidden = ownCols.filter((c) => c.hidden).map((c) => c.key);
  const hidden = new Set([...(saved?.hidden ?? defHidden), ...fresh]);
  const widths = {};
  for (const [k, w] of Object.entries(saved?.widths ?? {})) if (own.has(k) && w >= MIN_W) widths[k] = Math.round(Math.max(w, minDragOf(columns.find((c) => c.key === k))));
  const strKeys = (list) => (Array.isArray(list) ? list.filter((k) => typeof k === 'string') : []);
  const unknownOrder = strKeys(saved?.order).filter((k) => !own.has(k));
  const unknownHidden = strKeys(saved?.hidden).filter((k) => !own.has(k));
  const unknownWidths = Object.fromEntries(Object.entries(saved?.widths ?? {}).filter(([k]) => !own.has(k)));
  const live = sessionSort ? sessionSorts().get(storeKey) : null;
  const initialSort = sessionSort ? (live && known.has(live.key) ? live : defaultSort) : saved?.sort && known.has(saved.sort.key) ? saved.sort : defaultSort;
  let keptSort = !sessionSort && saved?.sort && typeof saved.sort === 'object' && !known.has(saved.sort.key) ? saved.sort : null;
  const mergedOrder = () => {
    const out = [...st.order];
    const savedOrder = strKeys(saved?.order);
    savedOrder.forEach((k, i) => {
      if (own.has(k) || out.includes(k)) return;
      const prev = savedOrder.slice(0, i).reverse().find((p) => out.includes(p));
      out.splice(prev ? out.indexOf(prev) + 1 : 0, 0, k);
    });
    return out;
  };
  const defOrder = ownCols.map((c) => c.key);
  const sameSort = (a, b) => (a?.key ?? null) === (b?.key ?? null) && (a?.dir ?? 1) === (b?.dir ?? 1);
  const st = {
    order, hidden, widths,
    storeKey,
    sort: initialSort,
    fitted: saved?.fitted === true,
    isDefault: () => st.order.join('|') === defOrder.join('|') && hidden.size === defHidden.length && defHidden.every((k) => hidden.has(k))
      && (Object.keys(widths).length === 0 || st.fitted) && sameSort(st.sort, defaultSort) && st.grouped === true,
    reset() {
      order.splice(0, order.length, ...defOrder);
      hidden.clear();
      defHidden.forEach((k) => hidden.add(k));
      for (const k of Object.keys(widths)) delete widths[k];
      unknownOrder.length = 0; unknownHidden.length = 0;
      for (const k of Object.keys(unknownWidths)) delete unknownWidths[k];
      keptSort = null; saved = null;
      st.fitted = false;
      st.sort = defaultSort;
      st.grouped = true;
      sessionSorts().delete(storeKey);
      try { vs().removeItem(storeKey); if (legacyKey) vs().removeItem(legacyKey); } catch { }
    },
    grouped: saved?.grouped ?? true,
    save() {
      const sort = keptSort && st.sort === initialSort ? keptSort : st.sort;
      if (sessionSort) sessionSorts().set(storeKey, st.sort);
      try {
        vs().setItem(storeKey, JSON.stringify({ order: unknownOrder.length ? mergedOrder() : st.order,
          hidden: [...hidden, ...unknownHidden.filter((k) => !hidden.has(k))], widths: { ...unknownWidths, ...widths }, ...(sessionSort ? {} : { sort }), grouped: st.grouped, ...(st.fitted ? { fitted: true } : {}) }));
        if (legacyKey) vs().removeItem(legacyKey);
      } catch { }
    },
  };
  return st;
}

const SIMPLE_SEQ = Symbol.for('columnTable.simpleSeq');
const SIMPLE_KEY = 'simple';
export const memoryColumnStore = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } }; };
export const simpleState = (store, columns, defaultSort = null) => columnState(SIMPLE_KEY, columns, defaultSort, null, false, store);
export function createColumnTable(host, props) {
  if (props.simple) props = { ...props, storeKey: `simple.${(globalThis[SIMPLE_SEQ] = (globalThis[SIMPLE_SEQ] ?? 0) + 1)}`, store: props.simple === true ? memoryColumnStore() : props.simple };
  if (props.simple && !props.onChange) props = { ...props, onChange: () => api.update({}) };
  const fitMemo = new WeakMap();
  let cur = buildColumnTable({ ...props, host, fitMemo });
  host.append(cur.table);
  cur.bind();
  const api = {
    get table() { return cur.table; },
    get windowed() { return cur.virt.windowed(); },
    get virt() { return cur.virt.windowed() ? cur.virt : null; },
    displayItems: () => cur.virt.items(),
    mapItems: (fn) => cur.virt.mapItems(fn),
    get measured() { return cur.isMeasured(); },
    replaceItem: (item) => cur.replaceItem(item),
    syncItems: (list) => cur.syncItems(list),
    get sort() { return cur.sort(); },
    setItems(list) {
      const mem = rememberRow(cur.table);
      cur.setItems(list);
      restoreRow(cur.table, mem, host);
    },
    update(next) {
      const old = cur;
      const mem = rememberRow(old.table);
      cur = buildColumnTable({ ...props, ...next, host, fitMemo });
      props = { ...props, ...next };
      if (old.table.parentNode) old.table.replaceWith(cur.table); else host.append(cur.table);
      old.destroy();
      cur.bind();
      restoreRow(cur.table, mem, host);
    },
    destroy() { cur.destroy(); cur.table.remove(); },
  };
  return api;
}

const bodyRows = (table) => [...table.querySelectorAll('tbody > tr:not(.group-row):not(.spacer):not(.empty-row)')];
function rememberRow(table) {
  const act = globalThis.document?.activeElement;
  if (!act || act.tagName !== 'TR' || act.parentElement?.tagName !== 'TBODY' || !table.contains(act)) return null;
  const attrs = [...act.attributes].filter((a) => a.name.startsWith('data-')).map((a) => [a.name, a.value]);
  return { attrs, index: bodyRows(table).indexOf(act) };
}
function restoreRow(table, mem, host) {
  if (!mem) return;
  const rows = bodyRows(table);
  const same = mem.attrs.length ? rows.find((r) => mem.attrs.every(([k, v]) => r.getAttribute(k) === v)) : null;
  const target = same ?? table.querySelector('tbody > tr.selected') ?? rows[Math.min(Math.max(mem.index, 0), rows.length - 1)];
  if (target) { target.focus({ preventScroll: true }); return; }
  if (!host.hasAttribute('tabindex')) host.tabIndex = -1;
  host.classList.add('col-table-host');
  host.focus({ preventScroll: true });
}

function buildColumnTable({ storeKey, columns, items, row, cls = '', lead = false, value = null, defaultSort = null, grouping = null, menuItems = null, onChange, scope = '', fitCells = false, presorted = false, emptyKeys = null, emptyText = '', virtual = false, host = null, orderRuns = null, sessionSort = false, fit = false, fitMemo = null, search = null, simple = false, store = null, rowKey = null, rowSig = null }) {
  const st = columnState(simple ? SIMPLE_KEY : storeKey, columns, defaultSort, null, simple ? false : sessionSort, simple ? store : null);
  if (simple) { delete st.reset; st.storeKey = storeKey; }
  let headStale = false;
  const redraw = () => { headStale = true; onChange?.(); };
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const pinned = columns.filter((c) => c.pinned);
  const visible = [...pinned, ...st.order.filter((k) => !st.hidden.has(k) && !emptyKeys?.has(k)).map((k) => byKey.get(k))];
  const pinW = Object.fromEntries(columns.filter((c) => c.pinned || c.fixedWidth).map((c) => [c.key, (c.width ?? PIN_W) - ICON_PAD]));

  const searching = !!search && !!search.query && !search.query.empty;
  const table = el('table', `${cls} col-table${searching ? ' is-filtered' : ''}`.trim(), { 'data-cols': storeKey });
  const rules = createWidthRules();
  table.widthRules = rules;
  const sel = `${scope ? `${scope} ` : ''}table[data-cols="${storeKey}"]`;
  const base = {};
  let extra = {};
  let measured = false;
  let lastAvail = -1;
  const isShrink = (c) => fit && (c?.shrink === 'end' || c?.shrink === 'middle');
  let fitW = null;
  let drop = [];
  const pad = {};
  let resKey = null;
  let resW = 0;
  const padFull = (k) => (pad[k] ?? 0) + (k === resKey ? resW : 0);
  let outside = 0;
  const fullMax = {};
  const fulls = new WeakMap();
  const known = fitMemo ?? new WeakMap();
  let gen = 0;
  let stale = false;
  let dead = false;
  let pen = null;
  let penFont = '';
  const applyWidths = () => {
    if (fit && fitW) {
      const cvW = Object.fromEntries(Object.entries(fitW).map(([k, w]) => [k, Math.max(0, w - padFull(k))]));
      const resRule = resKey && resW > 0 && resKey in fitW ? [`${sel} .c-${resKey} { padding-right: calc(var(--space-col-cell-pad-r) + ${resW}px); }`] : [];
      rules.set([...Object.entries({ ...cvW, ...pinW }).map(([k, w]) => `${sel} .c-${k} > .cv { width: ${w}px; }`), ...resRule, ...drop.map((k) => `${sel} .c-${k} { display: none; }`)].join('\n'));
      return;
    }
    const auto = Object.fromEntries(Object.entries(base).map(([k, w]) => [k, w + (extra[k] ?? 0)]));
    const kept = Object.fromEntries(Object.entries(fit ? {} : st.widths).map(([k, w]) => [k, w + (extra[k] ?? 0)]));
    rules.set(Object.entries({ ...auto, ...kept, ...pinW }).map(([k, w]) => `${sel} .c-${k} > .cv { width: ${w}px; }`).join('\n'));
  };
  const distribute = () => {
    if (fit) { fitLayout(); return; }
    extra = {};
    applyWidths();
    const box = table.parentElement;
    if (!box || !table.getClientRects().length) return;
    const avail = availOf(box);
    lastAvail = avail;
    const used = [...table.querySelectorAll('thead th:not(.fill)')].reduce((sum, th) => sum + th.getBoundingClientRect().width, 0);
    const spare = Math.floor(avail - used);
    if (!(spare > 0)) return;
    const growOf = (c) => c.grow ?? ((c.cls ?? '').split(' ').includes('flag') ? 0 : undefined);
    const cand = visible.filter((c) => !c.pinned && !(c.key in st.widths) && c.key in base && growOf(c) !== 0);
    const pref = cand.filter((c) => growOf(c) > 0);
    let pool = pref.length ? pref : cand;
    let byGrow = pref.length > 0;
    if (!pool.length) {
      if (spare >= SLIVER_W) return;
      const own = visible.filter((c) => !c.pinned && !c.fixedWidth && c.key in st.widths && growOf(c) !== 0);
      const grow = own.filter((c) => growOf(c) > 0);
      pool = grow.length ? grow : own.slice(-1);
      byGrow = grow.length > 0;
      if (!pool.length) return;
    }
    const weight = (c) => (byGrow ? growOf(c) : Math.max(1, base[c.key] ?? st.widths[c.key]));
    const total = pool.reduce((sum, c) => sum + weight(c), 0);
    let left = spare;
    for (const c of pool) { extra[c.key] = Math.floor(spare * weight(c) / total); left -= extra[c.key]; }
    extra[pool.at(-1).key] += left;
    applyWidths();
  };
  const fontOf = (node) => { const cs = getComputedStyle(node); return `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; };
  const penOf = () => (pen ??= globalThis.document?.createElement('canvas').getContext?.('2d') ?? null);
  const measureIn = (p, font, s) => { if (penFont !== font) { p.font = font; penFont = font; } return p.measureText(s).width; };
  const probe = globalThis.document?.createRange?.();
  const rangeW = (node) => { if (!probe?.getBoundingClientRect) return null; probe.selectNodeContents(node); return probe.getBoundingClientRect().width; };
  const rendered = () => table.isConnected && table.getClientRects().length > 0;
  const fitCols = () => visible.filter((c) => !c.pinned);
  const shrinkCells = (c) => [...tb.querySelectorAll(`td.c-${c.key} > .cv`)].filter((cv) => fulls.has(cv));
  const prep = (p, cv, f) => {
    if (f.gen === gen) return;
    const font = fontOf(f.node?.parentElement ?? cv);
    const whole = rangeW(cv);
    if (f.node) {
      const text = rangeW(f.node);
      f.extra = whole !== null && text !== null ? Math.max(0, whole - text) : 0;
      f.w = Math.ceil(measureIn(p, font, f.rec.full) + f.extra);
    } else {
      f.extra = 0;
      f.w = Math.ceil(whole ?? measureIn(p, font, f.rec.full));
    }
    f.font = font;
    f.gen = gen;
    f.room = null;
  };
  const scanFull = () => {
    const p = penOf();
    if (!p) return false;
    let grew = false;
    for (const c of fitCols().filter(isShrink)) {
      for (const cv of shrinkCells(c)) {
        const f = fulls.get(cv);
        prep(p, cv, f);
        if (f.w > (fullMax[c.key] ?? 0)) { fullMax[c.key] = f.w; grew = true; }
      }
    }
    return grew;
  };
  const setText = (f, s) => { if (f.node.nodeValue !== s) f.node.nodeValue = s; f.rec.shown = s; };
  const setTip = (f, tip) => {
    if (tip === null) { if (f.target.hasAttribute('title')) f.target.removeAttribute('title'); } else if (f.target.getAttribute('title') !== tip) f.target.setAttribute('title', tip);
    f.rec.tip = tip;
  };
  const shrinkTexts = () => {
    const p = penOf();
    if (!p || !fitW) return;
    for (const c of fitCols().filter(isShrink)) {
      if (!(c.key in fitW)) continue;
      const room = fitW[c.key] - padFull(c.key);
      for (const cv of shrinkCells(c)) {
        const f = fulls.get(cv);
        prep(p, cv, f);
        if (f.room === room) continue;
        f.room = room;
        const { full, title } = f.rec;
        const cut = f.w > room;
        if (c.shrink === 'middle' && f.node) setText(f, cut ? truncateText(full, room - f.extra, (s) => measureIn(p, f.font, s), 'middle') : full);
        setTip(f, cut ? (title && c.tipOnly ? title : title && title !== full ? `${full}\n${title}` : full) : title);
      }
    }
  };
  const restoreTexts = () => {
    for (const cv of tb.querySelectorAll('td.is-shrink > .cv')) {
      const f = fulls.get(cv);
      if (!f || (f.node && !cv.contains(f.node)) || (f.target !== cv.parentElement && !cv.contains(f.target))) continue;
      if (f.node) setText(f, f.rec.full);
      setTip(f, f.rec.title);
      f.room = null;
    }
  };
  const pinRules = () => rules.set(Object.entries(pinW).map(([k, w]) => `${sel} .c-${k} > .cv { width: ${w}px; }`).join('\n'));
  const remeasureFit = () => {
    stale = false;
    fitW = null;
    drop = [];
    pinRules();
    measureBase();
    for (const k of Object.keys(fullMax)) delete fullMax[k];
    scanFull();
  };
  function fitLayout() {
    const box = table.parentElement;
    if (!box || !rendered()) { lastAvail = -1; return; }
    if (stale) remeasureFit();
    const avail = fitAvailOf(box);
    lastAvail = avail;
    const all = fitCols();
    resW = scrollReserve(table);
    const build = (rk) => all.map((c) => {
      const p = (pad[c.key] ?? 0) + (c.key === rk ? resW : 0);
      if (isShrink(c)) return { key: c.key, natural: Math.max(base[c.key] ?? 0, fullMax[c.key] ?? 0) + p, min: (c.minWidth ?? 0) + p, grow: c.grow ?? 1, optional: c.optional ?? null, shrink: c.shrink, fixed: !!c.fixedWidth };
      const w = (c.key in pinW ? pinW[c.key] : base[c.key] ?? 0) + p;
      return { key: c.key, natural: w, min: w, grow: 0, optional: c.optional ?? null, shrink: null, fixed: !!c.fixedWidth };
    });
    resKey = all.at(-1)?.key ?? null;
    let res = fitColumns({ avail: avail - outside, cols: build(resKey) });
    if (resKey && res.drop.includes(resKey)) {
      resKey = all.map((c) => c.key).filter((k) => !res.drop.includes(k)).at(-1) ?? null;
      res = fitColumns({ avail: avail - outside, cols: build(resKey) });
    }
    fitW = res.widths;
    drop = res.drop;
    applyWidths();
    shrinkTexts();
  }
  const refit = () => { stale = true; lastAvail = -1; fitLayout(); };
  const fitDrawn = () => {
    if (!rendered()) { lastAvail = -1; return; }
    if (stale) fitLayout();
    else if (scanFull()) fitLayout();
    else shrinkTexts();
  };
  const relayout = () => (measured ? distribute() : applyWidths());
  applyWidths();
  let observer = null;
  let waiter = null;
  const measure = () => {
    if (!table.isConnected) return;
    if (!table.getClientRects().length) {
      if (!waiter && table.parentElement && typeof ResizeObserver === 'function') {
        waiter = new ResizeObserver(() => { if (table.isConnected && table.getClientRects().length) { waiter.disconnect(); waiter = null; measure(); } });
        waiter.observe(table.parentElement);
      }
      return;
    }
    measureBase();
    if (fit) { for (const k of Object.keys(fullMax)) delete fullMax[k]; scanFull(); }
    measured = true;
    distribute();
    virt.calibrate();
    if (typeof ResizeObserver === 'function' && table.parentElement) {
      const availNow = fit ? fitAvailOf : availOf;
      observer = new ResizeObserver(() => { if (table.isConnected && table.getClientRects().length && availNow(table.parentElement) !== lastAvail) distribute(); });
      observer.observe(table.parentElement);
    }
  };
  function measureBase() {
    const range = fitCells ? document.createRange?.() : null;
    const swap = fitCells || fit ? virt.swapIn(300) : null;
    const rows = [...table.querySelectorAll('tbody tr:not(.group-row):not(.spacer):not(.empty-row)')].slice(0, 300);
    const probes = new Map();
    for (const th of table.querySelectorAll('thead th[data-key]')) {
      const k = th.dataset.key;
      if ((!fit && k in st.widths) || k in pinW || !byKey.get(k)?.sample) continue;
      const probe = el('span', '', { style: 'position:absolute;visibility:hidden;white-space:pre', text: byKey.get(k).sample });
      th.querySelector('.cv').append(probe);
      probes.set(k, probe);
    }
    for (const th of table.querySelectorAll('thead th[data-key]')) {
      const k = th.dataset.key;
      if ((!fit && k in st.widths) || k in pinW) continue;
      const cv = th.querySelector('.cv');
      let w = Math.max(cv.getBoundingClientRect().width, byKey.get(k)?.minWidth ?? 0);
      if (probes.has(k)) w = Math.max(w, probes.get(k).getBoundingClientRect().width);
      if (range?.getBoundingClientRect) {
        for (const tr of rows) {
          const tcv = tr.querySelector(`td.c-${k} > .cv`);
          if (!tcv?.firstChild) continue;
          range.selectNodeContents(tcv);
          w = Math.max(w, range.getBoundingClientRect().width);
        }
      }
      base[k] = Math.ceil(w);
    }
    for (const probe of probes.values()) probe.remove();
    if (fit) {
      const padOf = (node) => { if (!node) return 0; const cs = getComputedStyle(node); return (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0); };
      const hr = document.createRange?.();
      const contentOf = (cv) => { if (!hr?.getBoundingClientRect) return cv.getBoundingClientRect().width; hr.selectNodeContents(cv); return hr.getBoundingClientRect().width; };
      for (const th of table.querySelectorAll('thead th[data-key]')) {
        const k = th.dataset.key;
        pad[k] = Math.round(Math.max(padOf(th), padOf(tb.querySelector(`td.c-${k}`))));
        if (k in pinW) continue;
        const shrink = isShrink(byKey.get(k));
        if (!shrink && !rows.length) continue;
        let w = contentOf(th.querySelector('.cv'));
        if (!shrink) {
          for (const tr of rows) {
            const tcv = tr.querySelector(`td.c-${k} > .cv`);
            if (tcv?.firstChild) w = Math.max(w, contentOf(tcv));
          }
        }
        base[k] = Math.ceil(w);
      }
      outside = Math.ceil([...table.querySelectorAll('thead th.lead, thead th.pin')].reduce((sum, th) => sum + th.getBoundingClientRect().width, 0));
    }
    swap?.();
  }
  const raf = requestAnimationFrame(measure);
  if (fit) globalThis.document?.fonts?.ready?.then?.(() => { if (dead || !measured) return; gen++; refit(); });

  const markOf = (c, item) => {
    if (!searching) return null;
    let f = search.fields?.[c.key];
    if (typeof f === 'function') f = f(item);
    if (f && typeof f === 'object' && !Array.isArray(f)) return markable(search.query, f.field) ? { query: search.query, field: f.field, sep: f.sep ?? null } : null;
    return markable(search.query, f) ? { query: search.query, field: f, sep: null } : null;
  };
  const cell = (tag, c, content, attrs = {}, item = undefined) => {
    const v = el('div', 'cv');
    const mark = tag === 'td' ? markOf(c, item) : null;
    if (content instanceof Node) { v.append(content); if (mark) markTextNodes(v, mark); }
    else if (content !== undefined && content !== null) {
      const frag = mark ? markedText(content, mark) : null;
      if (frag) v.append(frag); else v.textContent = singleLine(content);
    }
    const shrink = isShrink(c);
    const td = el(tag, `c-${c.key} ${c.cls ?? ''}${c.pinned ? ' pin' : c.fixedWidth ? ' fixed' : ''}${shrink ? ' is-shrink' : ''}`.trim(), attrs, v);
    if (shrink && tag === 'td') remember(v, td, content);
    return td;
  };
  function remember(v, td, content) {
    const target = content instanceof Element ? content : td;
    const texts = [];
    const walker = document.createTreeWalker(v, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue) texts.push(n);
    const node = texts.length === 1 ? texts[0] : null;
    const now = node ? node.nodeValue : v.textContent;
    const tip = target.getAttribute('title');
    let rec = target === td ? null : known.get(target);
    if (!rec || (now !== rec.shown && now !== rec.full) || tip !== rec.tip) {
      rec = { full: now, title: tip, shown: now, tip };
      if (target !== td) known.set(target, rec);
    }
    rec.shown = now;
    fulls.set(v, { node, target, rec, gen: -1, font: '', w: 0, extra: 0, room: null });
  }

  const head = el('tr');
  if (lead) head.append(el('th', 'lead'));
  for (const c of visible) {
    if (c.pinned) {
      const th = cell('th', c, c.icon ? el('span', `mdi mdi-${c.icon} ${c.iconCls ?? ''}`.trim(), { 'aria-hidden': 'true' }) : c.title,
        { title: c.title, 'aria-label': c.title, 'data-key': c.key });
      if (value && st.sort?.key === c.key) th.classList.add('sorted');
      head.append(th);
      continue;
    }
    const th = c.headIcon
      ? cell('th', c, el('span', `mdi mdi-${c.headIcon} head-icon`, { 'aria-hidden': 'true' }), { title: c.tip || c.title, 'aria-label': c.title, 'data-key': c.key })
      : cell('th', c, c.title, { title: c.tip || (value ? t('Nach {column} sortieren', { column: c.title }) : false), 'data-key': c.key });
    if (value && st.sort?.key === c.key) { th.classList.add('sorted'); th.firstChild.append(el('span', `sort-arrow mdi mdi-menu-${st.sort.dir > 0 ? 'up' : 'down'}`)); }
    head.append(th);
  }
  head.append(el('th', 'fill'));
  const thead = el('thead', '', {}, head);
  const wiring = wireColumns(thead, st, columns, {
    width: (th) => th.querySelector('.cv').getBoundingClientRect().width,
    setWidth: relayout,
    resetWidth: redraw,
    onChange: redraw,
    onSort: value && ((c, dir) => { st.sort = { key: c.key, dir: dir ?? (st.sort?.key === c.key ? -st.sort.dir : 1) }; st.save(); redraw(); }),
    gripless: fit ? () => true : null,
    fitContent: { cell: (th) => th.querySelector('.cv') ?? th, prepare: () => virt.swapIn(300) },
    dropped: fit ? () => new Set(drop) : null,
    extras: (grouping || menuItems) && (() => [...(grouping ? [{ label: grouping, on: st.grouped, onClick: () => { st.grouped = !st.grouped; st.save(); redraw(); } }] : []), ...(menuItems?.() ?? [])]),
  });

  const tb = el('tbody', '', { 'data-tooltip-at': 'mouse' });
  const span = visible.length + (lead ? 2 : 1);
  let all = [];
  let win = null;
  let rowH = VIRTUAL_ROW_H;
  let headH = VIRTUAL_HEAD_H;
  let calibrated = false;
  let lostFocus = null;
  const rowIdx = new WeakMap();
  const viewH = () => host?.clientHeight || VIRTUAL_VIEW_H;
  const fill = (list) => {
    all = presorted ? list : sortRuns(list, value, st.sort, orderRuns);
    lostFocus = null;
    win = null;
    if (virtual && !presorted && all.length > VIRTUAL_MIN && !all.some((it) => it?.group || it?.spacer !== undefined)) {
      win = windowAt(host?.scrollTop ?? 0);
      drawWindow();
    } else draw(all);
    if (fit && measured) refit();
  };
  const windowAt = (scrollTop) => {
    let top = Math.max(0, Math.floor((scrollTop - headH) / rowH) - VIRTUAL_OVERSCAN);
    top = Math.min(top, Math.max(0, all.length - 1));
    if (top > 0 && top % 2 === 0) top -= 1;
    return { top, count: Math.min(all.length - top, Math.ceil(viewH() / rowH) + 2 * VIRTUAL_OVERSCAN) };
  };
  const drawWindow = () => {
    const items = [];
    if (win.top > 0) items.push({ spacer: win.top * rowH });
    for (let i = win.top; i < win.top + win.count; i++) items.push(all[i]);
    const rest = all.length - win.top - win.count;
    if (rest > 0) items.push({ spacer: rest * rowH });
    draw(items, win.top);
  };
  const fillRow = (it, res, idx) => {
    const { tr, cells, lead: icon, changed, titles } = res;
    rowIdx.set(tr, idx);
    if (lead) tr.append(el('td', 'lead', {}, icon));
    for (const c of visible) {
      const td = cell('td', c, cells[c.key], titles?.[c.key] ? { title: titles[c.key] } : {}, it);
      if (changed?.has(c.key)) td.classList.add('is-changed');
      tr.append(td);
    }
    tr.append(el('td', 'fill'));
    return tr;
  };
  const trOfItem = new Map();
  let drawn = new Map();
  const groupSig = (g) => JSON.stringify([g.title, g.count ?? null, g.depth ?? 0, !!g.collapsed, !!g.onContext]);
  const noteRow = (it, tr, ref = null) => { if (rowKey) drawn.set(rowKey(it), { tr, ref, sig: it.group ? groupSig(it.group) : rowSig(it) }); };
  const draw = (list, base = 0) => {
    const trs = [];
    let k = 0;
    trOfItem.clear();
    drawn.clear();
    if (emptyText && !list.length) trs.push(el('tr', 'empty-row', {}, el('td', '', { colspan: span }, emptyText)));
    for (const it of list) {
      if (it?.spacer !== undefined) { trs.push(spacerRow(it.spacer, span)); continue; }
      const res = row(it);
      if (res.group) { const ref = { g: res.group }; const tr = groupRow(ref, span); noteRow(it, tr, ref); trs.push(tr); continue; }
      const tr = fillRow(it, res, base + k++);
      trOfItem.set(it, tr);
      noteRow(it, tr);
      trs.push(tr);
    }
    tb.replaceChildren(...trs);
  };
  const replaceItem = (it) => {
    const old = trOfItem.get(it);
    if (fit || !old || old.parentNode !== tb) return null;
    const res = row(it);
    if (res.group) return null;
    const tr = fillRow(it, res, rowIdx.get(old) ?? 0);
    old.replaceWith(tr);
    trOfItem.set(it, tr);
    noteRow(it, tr);
    return tr;
  };
  const columnsCurrent = () => {
    if (headStale) return false;
    const now = columnState(simple ? SIMPLE_KEY : storeKey, columns, defaultSort, null, simple ? false : sessionSort, simple ? store : null);
    const sig = (s) => JSON.stringify([s.order, [...s.hidden].sort(), Object.entries(s.widths).sort(([a], [b]) => (a < b ? -1 : 1)), s.sort?.key ?? null, s.sort?.dir ?? null, s.grouped]);
    return sig(now) === sig(st);
  };
  const withBodyDetached = (fn) => {
    const act = tb.ownerDocument.activeElement;
    const focused = tb.contains(act) ? act : null;
    if (tb.parentNode !== table || tb.childNodes.length < DETACH_ROWS || tb.matches(':active') || focused?.matches('input, textarea, select, [contenteditable]')) return fn();
    const next = tb.nextSibling;
    tb.remove();
    try { return fn(); } finally {
      table.insertBefore(tb, next);
      if (focused?.isConnected) focused.focus({ preventScroll: true });
    }
  };
  const syncItems = (list) => {
    if (!rowKey || !rowSig || fit || virtual || presorted || emptyText || !columnsCurrent()) return null;
    const next = sortRuns(list, value, st.sort, orderRuns);
    const keys = next.map(rowKey);
    if (new Set(keys).size !== keys.length || drawn.size !== all.length) return null;
    const was = drawn;
    drawn = new Map();
    trOfItem.clear();
    let changed = false;
    const trs = next.map((it, i) => {
      const old = was.get(keys[i]);
      const sig = it.group ? groupSig(it.group) : rowSig(it);
      if (old && old.sig === sig && !it.group?.icon) {
        if (it.group) old.ref.g = it.group; else { trOfItem.set(it, old.tr); rowIdx.set(old.tr, i); }
        drawn.set(keys[i], old);
        return old.tr;
      }
      changed = true;
      const ref = it.group ? { g: it.group } : null;
      const tr = ref ? groupRow(ref, span) : fillRow(it, row(it), i);
      if (!ref) trOfItem.set(it, tr);
      drawn.set(keys[i], { tr, ref, sig });
      return tr;
    });
    all = next;
    const before = [...was.keys()];
    const moved = keys.length !== before.length || keys.some((k, i) => k !== before[i]);
    if (moved ? withBodyDetached(() => syncChildren(tb, trs)) : syncChildren(tb, trs)) changed = true;
    return { changed };
  };
  fill(items);
  table.append(thead, tb);
  rules.attach(table);

  const rowAt = (i) => (win && i >= win.top && i < win.top + win.count ? tb.children[(win.top > 0 ? 1 : 0) + i - win.top] ?? null : null);
  const shiftTo = (scrollTop, must = null) => {
    const act = globalThis.document?.activeElement;
    const had = act && act.parentElement === tb && rowIdx.has(act) ? rowIdx.get(act) : (act === host ? lostFocus : null);
    win = windowAt(scrollTop);
    if (must !== null && (must < win.top || must >= win.top + win.count)) {
      win.top = Math.max(0, Math.min(must - VIRTUAL_OVERSCAN, all.length - win.count));
      if (win.top > 0 && win.top % 2 === 0) win.top -= 1;
      win.count = Math.min(all.length - win.top, win.count);
    }
    drawWindow();
    if (fit && measured) fitDrawn();
    lostFocus = null;
    if (had === null) return;
    const tr = rowAt(had);
    if (tr) { tr.focus({ preventScroll: true }); return; }
    lostFocus = had;
    if (host) { if (!host.hasAttribute('tabindex')) host.tabIndex = -1; host.focus({ preventScroll: true }); }
  };
  const onScroll = () => {
    if (!win || !host) return;
    if (!calibrated) calibrate();
    const first = Math.floor((host.scrollTop - headH) / rowH);
    const last = Math.ceil((host.scrollTop + viewH() - headH) / rowH);
    const end = win.top + win.count;
    if ((first < win.top + VIRTUAL_MARGIN && win.top > 0) || (last > end - VIRTUAL_MARGIN && end < all.length)) shiftTo(host.scrollTop);
  };
  function calibrate() {
    if (!win || calibrated || !table.isConnected) return;
    const h = tb.querySelector('tr:not(.spacer)')?.getBoundingClientRect().height;
    if (!(h > 0)) return;
    calibrated = true;
    const hh = table.tHead?.getBoundingClientRect().height;
    if (Math.abs(h - rowH) > 0.01 || (hh > 0 && Math.abs(hh - headH) > 0.01)) { rowH = h; if (hh > 0) headH = hh; shiftTo(host?.scrollTop ?? 0); }
  }
  let scrollAc = null;
  let scrollFrame = 0;
  const virt = {
    windowed: () => !!win,
    items: () => all,
    mapItems(fn) {
      const was = new Map(trOfItem);
      all = all.map((it) => { const nw = fn(it); const tr = was.get(it); if (tr && nw !== it) { trOfItem.delete(it); trOfItem.set(nw, tr); } return nw; });
    },
    count: () => all.length,
    indexOf: (tr) => rowIdx.get(tr) ?? -1,
    pageRows: () => Math.max(1, Math.floor((viewH() - headH) / rowH)),
    focusIndex() {
      const act = globalThis.document?.activeElement;
      if (act && act.parentElement === tb && rowIdx.has(act)) return rowIdx.get(act);
      return act === host ? lostFocus : null;
    },
    reveal(i, block = 'nearest') {
      if (!win) return null;
      i = Math.max(0, Math.min(all.length - 1, i));
      let s = host?.scrollTop ?? 0;
      const view = viewH();
      if (block === 'center') s = Math.max(0, i * rowH + rowH / 2 - (view - headH) / 2);
      else if (i * rowH < s) s = i * rowH;
      else if (headH + (i + 1) * rowH > s + view) s = headH + (i + 1) * rowH - view;
      if (host && s !== host.scrollTop) host.scrollTop = s;
      const nearTop = i < win.top + VIRTUAL_MARGIN && win.top > 0;
      const nearEnd = i >= win.top + win.count - VIRTUAL_MARGIN && win.top + win.count < all.length;
      if (nearTop || nearEnd || !rowAt(i)) shiftTo(s, i);
      return rowAt(i);
    },
    swapIn(n) {
      if (!win) return null;
      const keep = [...tb.children];
      const keepTr = new Map(trOfItem);
      const act = globalThis.document?.activeElement;
      const had = act && tb.contains(act) ? act : null;
      const left = all.length - Math.min(n, all.length);
      draw(all.slice(0, n).concat(left > 0 ? [{ spacer: left * rowH }] : []), 0);
      return () => { tb.replaceChildren(...keep); trOfItem.clear(); for (const [k, v] of keepTr) trOfItem.set(k, v); if (had?.isConnected && globalThis.document.activeElement !== had) had.focus({ preventScroll: true }); };
    },
    calibrate,
  };
  return {
    table, setItems: fill, replaceItem, syncItems, isMeasured: () => measured, virt, sort: () => st.sort ?? null,
    bind() {
      if (!virtual || !host || scrollAc) return;
      scrollAc = new AbortController();
      host.addEventListener('scroll', () => {
        if (scrollFrame) return;
        scrollFrame = requestAnimationFrame(() => { scrollFrame = 0; onScroll(); });
      }, { signal: scrollAc.signal, passive: true });
      calibrate();
    },
    destroy() {
      cancelAnimationFrame(raf); cancelAnimationFrame(scrollFrame); scrollAc?.abort(); observer?.disconnect(); waiter?.disconnect(); wiring.destroy(); rules.dispose();
      if (fit && !dead) restoreTexts();
      dead = true;
      pen = null;
    },
  };
}

const keyOf = (v) => (typeof v === 'number' ? v : String(v ?? ''));

const compareKeys = (ka, kb) => (typeof ka === 'number' && typeof kb === 'number' ? ka - kb : NATURAL.compare(String(ka), String(kb)));

const sortedBy = (list, value, sort) => list
  .map((it) => ({ it, k: keyOf(value(it, sort.key)) }))
  .sort((a, b) => compareKeys(a.k, b.k) * sort.dir)
  .map((x) => x.it);

export function sortList(list, sort, value) {
  return sort ? sortedBy(list, value, sort) : list;
}

export function sortState(storeKey, defaultSort = null) {
  let sort = defaultSort;
  try { sort = JSON.parse(viewStorage().getItem(storeKey) || 'null') ?? defaultSort; } catch { }
  return {
    get sort() { return sort; },
    toggle(key) {
      sort = { key, dir: sort?.key === key ? -sort.dir : 1 };
      try { viewStorage().setItem(storeKey, JSON.stringify(sort)); } catch { }
    },
  };
}

export function sortHeader(th, key, ss, onChange) {
  th.classList.add('sortable');
  th.title ||= t('Nach {column} sortieren', { column: th.textContent });
  if (ss.sort?.key === key) { th.classList.add('sorted'); th.append(el('span', `sort-arrow mdi mdi-menu-${ss.sort.dir > 0 ? 'up' : 'down'}`)); }
  th.addEventListener('click', () => { ss.toggle(key); onChange(); });
}

function sortRuns(items, value, sort, orderRuns) {
  if (!value || !sort) return items;
  let runs = [{ head: null, items: [] }];
  for (const it of items) { if (it?.group) runs.push({ head: it, items: [] }); else runs.at(-1).items.push(it); }
  for (const r of runs) r.items = sortedBy(r.items, value, sort);
  if (orderRuns) runs = orderRuns(runs, sort);
  return runs.flatMap((r) => (r.head ? [r.head, ...r.items] : r.items));
}

function spacerRow(px, span) {
  return el('tr', 'spacer', { 'aria-hidden': 'true' }, el('td', '', { colspan: span, style: `height:${px}px;padding:0;border:0` }));
}

function groupRow(ref, span) {
  const { g } = ref;
  const head = el('div', 'group-head', { style: g.depth ? `margin-left:${g.depth * 16}px` : false },
    el('span', `group-toggle mdi ${g.collapsed ? 'mdi-chevron-down-circle-outline' : 'mdi-chevron-up-circle-outline'}`),
    g.icon ?? null,
    el('span', 'group-title', { text: singleLine(g.title) }),
    g.count == null ? null : el('span', 'group-count', { text: `(${g.count})` }));
  const tr = el('tr', 'group-row', {}, el('td', '', { colspan: span }, head));
  tr.addEventListener('click', (e) => ref.g.onToggle?.(e));
  if (g.onContext) tr.addEventListener('contextmenu', (e) => { e.preventDefault(); ref.g.onContext(e); });
  return tr;
}

const VARIABLE_KEYS = new Set(['name', 'description', 'comment', 'text', 'title']);
const VAR_MIN = 120;
const isVariableCol = (c) => !!c && (c.variable === true || c.shrink === 'end' || c.shrink === 'middle' || VARIABLE_KEYS.has(c.key));
export function wireColumns(thead, st, columns, { width, setWidth, resetWidth, onChange, onSort, extras, gripless = null, dropped = null, fitContent = {} }) {
  const ac = new AbortController();
  const on = (target, type, fn) => target.addEventListener(type, fn, { signal: ac.signal });
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const visibleCount = st.order.filter((k) => !st.hidden.has(k)).length;
  let dragKey = null;
  let resizing = false;
  let menu = null;
  let endResize = null;
  for (const th of thead.querySelectorAll('th[data-key]')) {
    const c = byKey.get(th.dataset.key);
    if (c.pinned) { if (onSort) on(th, 'click', () => onSort(c)); continue; }
    th.draggable = true;
    const grip = el('span', 'col-grip');
    setTip(grip, () => ({ title: t('Spaltenbreite'), actions: [{ text: t('Breite ändern'), gesture: 'drag' }, { text: t('Standardbreite'), gesture: 'dblclick' }] }),
      { label: t('Breite ändern (Doppelklick: Standard)') });
    on(grip, 'pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      resizing = true;
      const startX = e.clientX;
      const startW = width(th, c);
      try { grip.setPointerCapture(e.pointerId); } catch { }
      const move = (ev) => { st.widths[c.key] = Math.max(minDragOf(c), Math.round(startW + ev.clientX - startX)); st.fitted = false; setWidth(c); };
      const up = () => {
        grip.removeEventListener('pointermove', move);
        grip.removeEventListener('pointerup', up);
        grip.removeEventListener('pointercancel', up);
        resizing = false;
        endResize = null;
        st.save();
      };
      endResize = up;
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up);
      grip.addEventListener('pointercancel', up);
    });
    on(grip, 'dblclick', (e) => { e.stopPropagation(); delete st.widths[c.key]; st.fitted = false; st.save(); resetWidth(c); });
    on(grip, 'click', (e) => e.stopPropagation());
    if (!c.fixedWidth && !gripless?.(c)) th.append(grip);

    if (onSort) on(th, 'click', () => onSort(c));
    on(th, 'dragstart', (e) => {
      if (resizing) { e.preventDefault(); return; }
      dragKey = c.key;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', c.title);
      th.classList.add('is-dragging');
    });
    on(th, 'dragend', () => {
      dragKey = null;
      thead.querySelectorAll('th').forEach((x) => x.classList.remove('is-dragging', 'drop-before', 'drop-after'));
    });
    on(th, 'dragover', (e) => {
      if (!dragKey || dragKey === c.key) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const r = th.getBoundingClientRect();
      const before = e.clientX < r.left + r.width / 2;
      th.classList.toggle('drop-before', before);
      th.classList.toggle('drop-after', !before);
    });
    on(th, 'dragleave', () => th.classList.remove('drop-before', 'drop-after'));
    on(th, 'drop', (e) => {
      if (!dragKey || dragKey === c.key) return;
      e.preventDefault();
      const r = th.getBoundingClientRect();
      const before = e.clientX < r.left + r.width / 2;
      st.order.splice(st.order.indexOf(dragKey), 1);
      st.order.splice(st.order.indexOf(c.key) + (before ? 0 : 1), 0, dragKey);
      dragKey = null;
      st.save();
      onChange();
    });
  }
  on(thead, 'contextmenu', (e) => {
    e.preventDefault();
    menu?.destroy();
    menu = openColumnMenu(e.clientX, e.clientY, st.order.map((k) => byKey.get(k)), st.hidden, (key) => {
      if (st.hidden.has(key)) st.hidden.delete(key);
      else if (visibleCount > 1) st.hidden.add(key);
      else return;
      st.save();
      onChange();
    }, extras?.() ?? [], () => { menu = null; }, e.target?.closest?.('dialog[open]') ?? document.body,
    typeof st.reset === 'function' ? { disabled: st.isDefault(), onClick: resetAndFit } : null, dropped?.() ?? null, fitKeys().length ? { onClick: fitNow } : null,
    headItems(byKey.get(e.target?.closest?.('th[data-key]')?.dataset.key)));
  });
  function headItems(c) {
    if (!c) return [];
    const out = [];
    if (onSort) {
      const cur = st.sort?.key === c.key ? st.sort.dir : 0;
      out.push({ label: t('Aufsteigend sortieren'), on: cur > 0, gesture: 'click', onClick: () => onSort(c, 1) },
        { label: t('Absteigend sortieren'), on: cur < 0, gesture: 'click', onClick: () => onSort(c, -1) });
    }
    if (!c.pinned && !c.fixedWidth && !gripless?.(c)) {
      out.push({ label: t('Spaltenbreite zurücksetzen'), gesture: 'dblclick', onClick: () => { delete st.widths[c.key]; st.fitted = false; st.save(); resetWidth(c); } });
    }
    return out;
  }
  function fitKeys() {
    if (fitContent === false) return [];
    return [...thead.querySelectorAll('th[data-key]')].map((th) => byKey.get(th.dataset.key))
      .filter((c) => c && !c.pinned && !c.fixedWidth && !gripless?.(c)).map((c) => c.key);
  }
  function fillArea(keys) {
    const table = thead.closest('table');
    let box = table?.parentElement;
    for (let n = box; n && n !== document.body; n = n.parentElement) { if (/^(auto|scroll)$/.test(getComputedStyle(n).overflowX)) { box = n; break; } }
    const avail = Math.floor(box?.clientWidth ?? 0);
    if (!table?.isConnected || avail <= 0) return;
    const cellOf = fitContent?.cell ?? ((th) => th);
    let outside = 0;
    const pad = {};
    for (const th of thead.querySelectorAll('th')) {
      if (th.classList.contains('fill')) continue;
      const w = th.getBoundingClientRect().width;
      const k = th.dataset.key;
      if (k && keys.includes(k)) pad[k] = Math.max(0, Math.round(w - ((cellOf(th) ?? th).getBoundingClientRect().width || w)));
      else outside += w;
    }
    const total = Math.ceil(outside) + keys.reduce((sum, k) => sum + st.widths[k] + (pad[k] || 0), 0);
    const vars = keys.filter((k) => isVariableCol(byKey.get(k)));
    if (total < avail) {
      let targets = vars;
      if (!targets.length) targets = [keys.reduce((best, k) => (st.widths[k] > st.widths[best] ? k : best), keys[0])];
      const weights = targets.map((k) => (Number.isFinite(byKey.get(k).grow) && byKey.get(k).grow > 0 ? byKey.get(k).grow : 1));
      const sum = weights.reduce((a, b) => a + b, 0);
      const add = avail - total;
      let given = 0;
      targets.forEach((k, i) => { const part = i === targets.length - 1 ? add - given : Math.floor((add * weights[i]) / sum); given += part; st.widths[k] += part; });
    } else if (total > avail && vars.length) {
      let over = total - avail;
      for (const k of [...vars].sort((a, b) => st.widths[b] - st.widths[a])) {
        const room = Math.max(0, st.widths[k] - Math.max(VAR_MIN, minDragOf(byKey.get(k))));
        const cut = Math.min(room, over);
        st.widths[k] -= cut;
        over -= cut;
        if (over <= 0) break;
      }
    }
  }
  function fitNow() {
    const keys = fitKeys();
    const got = keys.length ? contentWidths(thead, keys, fitContent || {}) : null;
    if (!got) return false;
    for (const k of keys) if (k in got) st.widths[k] = Math.max(minDragOf(byKey.get(k)), got[k]);
    const last = [...thead.querySelectorAll('th[data-key]')].at(-1)?.dataset.key;
    if (last && last in got) st.widths[last] += scrollReserve(thead);
    fillArea(keys.filter((k) => k in got));
    st.fitted = true;
    st.save();
    for (const k of keys) if (k in got) setWidth(byKey.get(k));
    return true;
  }
  const reg = fitRegistry();
  const self = { thead, fit: fitNow, seq: ++reg.seq };
  const regKey = st.storeKey ?? st;
  const ref = new WeakRef(self);
  if (!reg.map.has(regKey)) reg.map.set(regKey, new Set());
  for (const r of reg.map.get(regKey)) if (!r.deref()) reg.map.get(regKey).delete(r);
  reg.map.get(regKey).add(ref);
  function resetAndFit() {
    st.reset();
    onChange();
    if (fitContent === false) return;
    const next = () => [...(reg.map.get(regKey) ?? [])].map((r) => r.deref()).filter((x) => x && x.seq > self.seq && x.thead.isConnected).at(-1) ?? null;
    const now = next();
    if (now) now.fit();
    else if (thead.isConnected && !ac.signal.aborted) { if (fitKeys().length) fitNow(); }
    else requestAnimationFrame(() => next()?.fit());
  }
  return {
    destroy() {
      endResize?.();
      menu?.destroy();
      ac.abort();
      const set = reg.map.get(regKey);
      set?.delete(ref);
      if (set && !set.size) reg.map.delete(regKey);
    },
  };
}

const FIT_REGISTRY = Symbol.for('columnTable.contentFit');
const fitRegistry = () => (globalThis[FIT_REGISTRY] ??= { seq: 0, map: new Map() });

function contentWidths(thead, keys, { cell = (th) => th, prepare = null } = {}) {
  const table = thead.closest('table');
  if (!table?.isConnected || !table.getClientRects().length) return null;
  const undo = prepare?.() ?? null;
  const copy = table.cloneNode(false);
  copy.removeAttribute('data-cols');
  copy.append(thead.cloneNode(true));
  let left = 300;
  for (const body of table.tBodies) {
    const b = body.cloneNode(false);
    for (const tr of body.rows) {
      if (left <= 0) break;
      if (tr.classList.contains('group-row') || tr.classList.contains('spacer')) continue;
      b.append(tr.cloneNode(true));
      left--;
    }
    copy.append(b);
  }
  undo?.();
  copy.removeAttribute('id');
  for (const n of copy.querySelectorAll('[id]')) n.removeAttribute('id');
  for (const n of copy.querySelectorAll('th, td')) { n.style.setProperty('width', 'auto', 'important'); n.style.setProperty('min-width', '0', 'important'); n.style.setProperty('max-width', 'none', 'important'); }
  const imp = (k, v) => copy.style.setProperty(k, v, 'important');
  imp('position', 'absolute'); imp('left', '0'); imp('top', '0'); imp('visibility', 'hidden'); imp('pointer-events', 'none');
  imp('table-layout', 'auto'); imp('width', 'max-content'); imp('min-width', '0'); imp('max-width', 'none');
  copy.setAttribute('aria-hidden', 'true');
  table.after(copy);
  const out = {};
  try {
    for (const th of copy.tHead?.querySelectorAll('th[data-key]') ?? []) {
      if (!keys.includes(th.dataset.key)) continue;
      const w = (cell(th) ?? th).getBoundingClientRect().width;
      if (w > 0) out[th.dataset.key] = Math.ceil(w);
    }
  } finally {
    copy.remove();
  }
  return out;
}

const MENU_OPEN_EVENT = 'openknx:col-menu-open';

function openColumnMenu(x, y, cols, hidden, onToggle, extras = [], onClose, host = document.body, reset = null, dropped = null, fit = null, headItems = []) {
  document.dispatchEvent(new CustomEvent(MENU_OPEN_EVENT));
  const back = document.activeElement;
  const ac = new AbortController();
  const opts = (capture) => ({ signal: ac.signal, capture });
  const menu = el('div', 'col-menu', { role: 'menu' });
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    ac.abort();
    menu.remove();
    onClose?.();
  };
  const entry = (label, on, onClick, away = false) => {
    const item = el('div', 'col-menu-item', { role: 'menuitemcheckbox', 'aria-checked': String(on) },
      el('span', `col-menu-check${on ? ' is-on' : ''}`, {}, on ? el('span', 'mdi mdi-check') : null),
      el('span', 'col-menu-text', { text: label }),
      away ? el('span', 'col-menu-virtual mdi mdi-eye-off-outline', { title: t('Ausgeblendet, weil der Platz nicht reicht'), 'aria-label': t('Ausgeblendet, weil der Platz nicht reicht') }) : null);
    item.addEventListener('click', () => { close(); onClick(); });
    menu.append(item);
  };
  for (const hi of headItems) {
    const item = el('div', 'col-menu-item', { role: 'menuitem' },
      el('span', `col-menu-check${hi.on ? ' is-on' : ''}`, {}, hi.on ? el('span', 'mdi mdi-check') : null),
      el('span', 'col-menu-text', { text: hi.label }),
      appendOperation(document, el('span', 'col-menu-key'), { gesture: hi.gesture, icon: false }));
    item.addEventListener('click', () => { close(); hi.onClick(); });
    menu.append(item);
  }
  if (headItems.length) menu.append(el('div', 'col-menu-sep', { role: 'separator' }));
  for (const ex of extras) {
    if (ex.heading != null) menu.append(el('div', 'col-menu-head', { role: 'presentation' }, el('span', 'col-menu-check'), el('span', 'col-menu-text', { text: ex.heading })));
    else entry(ex.label, ex.on, ex.onClick);
  }
  if (extras.length) menu.append(el('div', 'col-menu-sep', { role: 'separator' }));
  for (const c of cols) entry(c.title, !hidden.has(c.key), () => onToggle(c.key), !hidden.has(c.key) && !!dropped?.has(c.key));
  if (fit || reset) menu.append(el('div', 'col-menu-sep', { role: 'separator' }));
  if (fit) {
    const item = el('div', 'col-menu-item col-menu-fit', { role: 'menuitem' },
      el('span', 'col-menu-check'),
      el('span', 'col-menu-text', { text: t('Spaltenbreiten an Inhalt anpassen') }));
    item.addEventListener('click', () => { close(); fit.onClick(); });
    menu.append(item);
  }
  if (reset) {
    const item = el('div', `col-menu-item col-menu-reset${reset.disabled ? ' is-disabled' : ''}`, { role: 'menuitem', 'aria-disabled': reset.disabled ? 'true' : false },
      el('span', 'col-menu-check'),
      el('span', 'col-menu-text', { text: t('Standardeinstellung') }));
    item.addEventListener('click', () => { if (reset.disabled) return; close(); reset.onClick(); });
    menu.append(item);
  }
  host.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.round(Math.max(0, Math.min(x, innerWidth - r.width - 2)))}px`;
  menu.style.top = `${Math.round(Math.max(0, Math.min(y, innerHeight - r.height - 2)))}px`;
  document.addEventListener('pointerdown', (e) => { if (!menu.contains(e.target)) close(); }, opts(true));
  let active = -1;
  const picks = () => [...menu.querySelectorAll('.col-menu-item:not(.is-disabled)')];
  const mark = (i) => { const list = picks(); if (!list.length) return; active = (i + list.length) % list.length; list.forEach((x, j) => x.classList.toggle('is-active', j === active)); };
  for (const [i, x] of picks().entries()) x.addEventListener('pointermove', () => mark(i));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); if (back?.isConnected) back.focus?.(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); mark(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); mark(active < 0 ? -1 : active - 1); }
    else if (e.key === 'Home') { e.preventDefault(); mark(0); }
    else if (e.key === 'End') { e.preventDefault(); mark(-1); }
    else if ((e.key === 'Enter' || e.key === ' ') && active >= 0) { e.preventDefault(); e.stopPropagation(); const it = picks()[active]; it?.click(); if (back?.isConnected) back.focus?.(); }
    else if (e.key === 'Tab') close();
  }, opts(true));
  window.addEventListener('blur', close, opts(false));
  window.addEventListener('resize', close, opts(false));
  document.addEventListener('wheel', close, opts(true));
  document.addEventListener(MENU_OPEN_EVENT, close, opts(false));
  return { element: menu, destroy: close };
}
