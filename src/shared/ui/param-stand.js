import { el, sameData, syncChildren } from './dom.js';
import { activeWhens, stateMemo } from '../core/logic.js';
import { whenIdle } from './param-apply.js';

const DRAWN = new Set(['p', 'sep', 'btn', 'pb']);
const SLICE_MS = 8;

function places(list) {
  const out = [];
  (function walk(nodes, path) {
    const seen = new Map();
    for (const n of nodes) {
      if (n.t !== 'choose' && !DRAWN.has(n.t)) continue;
      const base = `${path}/${n.t}:${n.id ?? n.ref}`;
      const k = (seen.get(base) ?? 0) + 1;
      seen.set(base, k);
      const key = `${base}#${k}`;
      if (n.t === 'choose') n.whens.forEach((w, i) => walk(w.children, `${key}.${i}`));
      else out.push([key, n]);
    }
  })(list, '');
  return out;
}

export function firstInactive(nodes, values, memo) {
  const out = [];
  (function walk(list) {
    for (const n of list) {
      if (n.t !== 'choose') continue;
      const on = activeWhens(n, values, memo);
      for (const w of n.whens) { if (on.includes(w)) walk(w.children); else out.push(...w.children.filter((c) => DRAWN.has(c.t))); }
    }
  })(nodes);
  return out;
}

export function createParamStand(deps) {
  const stands = new WeakMap();
  let warm = false;
  const jobs = new Set();
  let stop = null;

  function createItems(inCell) {
    let entries = new Map();
    let list = null;

    function rebase(next) {
      const to = new Map(places(next));
      const moved = new Map();
      const nth = new Map();
      for (const [key, node] of places(list)) {
        const k = nth.get(node) ?? 0;
        nth.set(node, k + 1);
        const part = entries.get(node)?.[k];
        const target = to.get(key);
        if (part && target) moved.set(target, [...(moved.get(target) ?? []), part]);
      }
      entries = moved;
    }
    function patch(nodes) {
      if (list && list !== nodes) rebase(nodes);
      list = nodes;
      const nth = new Map();
      const out = [];
      for (const it of deps.visible(nodes)) {
        const k = nth.get(it) ?? 0;
        nth.set(it, k + 1);
        let parts = entries.get(it);
        if (!parts) entries.set(it, parts = []);
        if (parts[k] === undefined || (parts[k] && !parts[k].refresh(it))) parts[k] = deps.make(it, inCell);
        if (!parts[k]) continue;
        if (!warm) parts[k].enter?.();
        out.push([it, parts[k]]);
      }
      return out;
    }
    function pending(model, values, memo, out = []) {
      for (const n of firstInactive(list, values, memo)) if (!entries.has(n) && !deps.isPicture(n)) out.push({
        build: () => { entries.set(n, []); try { entries.set(n, [deps.make(n, inCell)]); } catch { } }, table: null,
      });
      for (const n of deps.visible(list)) for (const part of entries.get(n) ?? []) {
        if (!part?.items) continue;
        const at = out.length;
        part.items.pending(model, values, memo, out);
        for (let i = at; i < out.length; i++) out[i].table ??= part.table;
      }
      return out;
    }
    return { patch, pending };
  }

  function createGrid(layout) {
    const isTable = layout === 'Table';
    const grid = el('div', `grid grid--${layout.toLowerCase()}`);
    const cellOf = new WeakMap();
    let fixed = new Map();
    let columns = null;

    function arrange(n, built) {
      const showColHead = isTable && n.cols.some((c) => c.text);
      const showRowHead = isTable && n.rows.some((r) => r.text);
      const byCell = new Map();
      let auto = 0;
      for (const [it, part] of built) {
        let r, c;
        if (it.cell) {
          const [rv, cv] = it.cell.split(',').map((v) => Math.trunc(Number(v)));
          r = Number.isNaN(rv) || rv < 0 ? 1 : rv;
          c = Math.max(1, cv || 1);
          if (n.rows.length) r = Math.min(r, n.rows.length);
          if (n.cols.length) c = Math.min(c, n.cols.length);
        } else {
          r = Math.floor(auto / Math.max(1, n.cols.length)) + 1; c = (auto % Math.max(1, n.cols.length)) + 1; auto++;
        }
        const k = `${r},${c}`;
        const g = byCell.get(k) ?? byCell.set(k, { r, c }).get(k);
        g[deps.isPicture(it) ? 'bg' : 'node'] = part;
      }
      const cells = [...byCell.values()];
      const used = new Set(cells.map((x) => x.r));
      const rowCount = Math.max(n.rows.length, ...cells.map((x) => x.r), 0);
      const rowMap = {};
      let gr = showColHead ? 2 : 1;
      if (used.has(0)) rowMap[0] = gr++;
      for (let r = 1; r <= rowCount; r++) {
        const def = n.rows[r - 1];
        if (def?.collapse && !used.has(r)) continue;
        rowMap[r] = gr++;
      }

      const colOff = showRowHead ? 1 : 0;
      const widths = n.cols.map((c) => {
        const w = parseFloat(c.width);
        if (!Number.isFinite(w)) return 'auto';
        return /px$/i.test(c.width) ? `${w}px` : `calc(var(${isTable && showRowHead ? '--size-table-base-w' : '--size-grid-base-w'}) * ${w / 100})`;
      });
      if (!widths.length) widths.push('auto');
      const pct = n.cols.map((c) => (/px$/i.test(c.width) ? NaN : parseFloat(c.width)));
      const fitsWidth = isTable && showRowHead && n.cols.length && pct.every(Number.isFinite) && Math.abs(pct.reduce((a, b) => a + b, 0) - 100) < 0.5;
      if (fitsWidth) widths.splice(0, widths.length, ...pct.map((w) => `minmax(0, ${w}fr)`));
      const template = [showRowHead ? 'auto' : null, ...widths].filter(Boolean).join(' ');
      const frame = `${template}|${fitsWidth}|${showColHead}`;
      if (frame !== columns) {
        columns = frame;
        grid.style.width = fitsWidth ? 'var(--size-grid-base-w)' : '';
        grid.style.gridTemplateColumns = template;
        grid.style.gridTemplateRows = isTable && showColHead ? 'minmax(var(--size-table-head-h), auto)' : '';
      }

      const want = [];
      const next = new Map();
      const head = (at, cls, x, style) => {
        const key = `${at}|${x.text}`;
        const fresh = deps.head(cls, x, style);
        const old = fixed.get(key);
        const e = old?.isEqualNode(fresh) ? old : fresh;
        next.set(key, e);
        want.push(e);
      };
      if (showColHead) n.cols.forEach((c, i) => head(`c${i}`, 'grid-colhead', c, `grid-row:1;grid-column:${i + 1 + colOff}`));
      if (showRowHead) n.rows.forEach((r, i) => { if (rowMap[i + 1]) head(`r${i}`, 'grid-rowhead', r, `grid-row:${rowMap[i + 1]};grid-column:1`); });
      if (isTable && showColHead && showRowHead) head('ecke', 'grid-colhead grid-corner', { text: n.text ?? '', tpr: n.tpr }, 'grid-row:1;grid-column:1');
      const filled = new Set();
      for (const { r, c, node, bg } of cells) {
        if (!rowMap[r]) continue;
        const cls = node && bg ? 'grid-cell grid-cell--bg' : 'grid-cell';
        const style = `grid-row:${rowMap[r]};grid-column:${c + colOff}`;
        const owner = node ?? bg;
        let cell = cellOf.get(owner);
        if (!cell) cellOf.set(owner, cell = { e: el('div', cls, { style }), cls, style });
        if (cell.cls !== cls) cell.e.className = cell.cls = cls;
        if (cell.style !== style) cell.e.style.cssText = cell.style = style;
        bg?.el.classList.add('grid-cell-bg');
        syncChildren(cell.e, [bg?.el, node?.el].filter(Boolean));
        want.push(cell.e);
        filled.add(`${r},${c}`);
      }
      if (isTable) {
        const nCols = Math.max(1, n.cols.length);
        for (const [rs, gRow] of Object.entries(rowMap)) {
          for (let c = 1; c <= nCols; c++) {
            if (filled.has(`${rs},${c}`)) continue;
            const key = `leer|${gRow}|${c + colOff}`;
            const e = fixed.get(key) ?? el('div', 'grid-cell grid-cell--empty', { style: `grid-row:${gRow};grid-column:${c + colOff}` });
            next.set(key, e);
            want.push(e);
          }
        }
      }
      fixed = next;
      syncChildren(grid, want);
    }
    return { grid, arrange };
  }

  const layoutOf = (n) => (n.layout === 'Table' || n.layout === 'Grid' ? n.layout : null);
  function block(first) {
    const layout = layoutOf(first);
    const wrap = el('section', `block block--${(layout || 'list').toLowerCase()}`, { 'data-id': first.id, 'data-name': first.name });
    if (first.help) wrap.dataset.help = first.help;
    const items = createItems(!!layout);
    const g = layout ? createGrid(layout) : null;
    if (g) wrap.append(g.grid);
    const table = layout ? layout === 'Table' : deps.table();
    function refresh(n) {
      if (n !== first && (layoutOf(n) !== layout || n.id !== first.id || n.name !== first.name || n.help !== first.help)) return false;
      first = n;
      deps.table(table, () => {
        const built = items.patch(n.children);
        if (g) g.arrange(n, built); else syncChildren(wrap, built.map(([, part]) => part.el));
      });
      return true;
    }
    refresh(first);
    return { el: wrap, refresh, items, table };
  }

  function list(host, nodes) { host.append(...createItems(false).patch(nodes).map(([, part]) => part.el)); }

  const fill = (s) => { s.page.within(() => syncChildren(s.body, s.items.patch(s.page.nodes).map(([, part]) => part.el))); };

  function show(host, page) {
    const old = [...host.children].find((x) => stands.has(x));
    const s = old && stands.get(old);
    if (s && sameKey(s.key, page.key)) {
      s.page = page;
      try { fill(s); } catch (e) { stands.delete(old); throw e; }
      syncChildren(host, [old]);
      plan(old);
      return true;
    }
    const art = page.article();
    const fresh = { key: page.key, items: createItems(false), body: art.querySelector('.page-body'), page };
    fill(fresh);
    stands.set(art, fresh);
    host.replaceChildren(art);
    plan(art);
    return false;
  }
  const sameKey = (a, b) => Object.keys(b).every((k) => a[k] === b[k]);

  function plan(art) {
    if (stands.get(art)?.page.st.readonly) return;
    for (const x of jobs) if (!x.isConnected) jobs.delete(x);
    jobs.add(art);
    arm();
  }
  function arm() { if (!stop && jobs.size) stop = whenIdle(run); }
  function run() {
    stop = null;
    if (!globalThis.document) { jobs.clear(); return; }
    const until = performance.now() + SLICE_MS;
    for (const art of jobs) {
      const s = stands.get(art);
      if (s && art.isConnected) {
        const left = s.page.within(() => {
          const { model, values } = s.page.st;
          if (model !== s.page.model) return [];
          const todo = s.items.pending(model, values, stateMemo(model, values));
          warm = true;
          try {
            while (todo.length) {
              const { build, table } = todo.shift();
              deps.table(!!table, build);
              if (performance.now() > until) break;
            }
          } finally { warm = false; }
          return todo;
        });
        if (left.length) break;
      }
      jobs.delete(art);
      if (performance.now() > until) break;
    }
    arm();
  }

  return { show, list, block, holds: (art) => stands.has(art), destroy() { stop?.(); stop = null; jobs.clear(); } };
}

export const sameNode = (a, b) => a === b || sameData(a, b);
