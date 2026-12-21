import * as model from '../core/model.js';
import { findPage, findPath, hasCoTreeFlag, allObjs } from '../core/model.js';
import { singleLine } from '../core/format.js';
import { stateMemo } from '../core/logic.js';
import { createDeviceQuery } from './device-search-fields.js';
import { pageMatcher, prunePages } from './page-search.js';
import { deviceSearchText } from './device-search-state.js';
import { $, el, syncChildren } from './dom.js';
import { highlightOn } from './highlight-layer.js';
import { markedText } from './search-highlight.js';
import { t, locale, uiLang } from './i18n.js';
import { createContextMenu } from './context-menu.js';
import { clippedTip } from './clipped-tip.js';
import { koJumpItems, isKoOpen, KO_OPEN_SECOND } from './ko-jump.js';
import { revealMenuItems, isRevealAction, runReveal } from './extension-reveal.js';
import { foldMenu, foldChanges, isFoldAction, FOLD_TOGGLE } from './fold-menu.js';
import { revealOpenedSubtree } from './reveal-row.js';
import { appTitle } from '../device/app-title.js';
import { normalizeMulti, nextTreeSelection, keepPage, settlePage } from '../core/multi-page.js';

export function findPageByName(pages, text) {
  const norm = (s) => singleLine(s).trim().toLowerCase();
  const whole = norm(text);
  if (!whole) return null;
  const parts = String(text).split('/').map(norm);
  const walk = (list, trail, match) => {
    for (const p of list) {
      const here = [...trail, p];
      if (match(here)) return { id: p.id, path: here.map((x) => x.id) };
      const f = walk(p.children, here, match);
      if (f) return f;
    }
    return null;
  };
  const single = walk(pages, [], (here) => norm(here[here.length - 1].title) === whole);
  if (single || parts.length < 2 || parts.some((x) => !x)) return single;
  return walk(pages, [], (here) => {
    if (norm(here[here.length - 1].title) !== parts[parts.length - 1]) return false;
    let i = 0;
    for (const a of here.slice(0, -1)) if (i < parts.length - 1 && norm(a.title) === parts[i]) i++;
    return i === parts.length - 1;
  });
}

export function pagePathFor(pages, id) {
  const trail = (function find(list, up) {
    for (const p of list) {
      const here = [...up, p];
      if (p.id === id) return here;
      const f = find(p.children, here);
      if (f) return f;
    }
    return null;
  })(pages, []);
  if (!trail) return null;
  const names = trail.map((p) => singleLine(p.title).trim());
  for (let k = 0; k < names.length; k++) {
    const cand = names.slice(names.length - 1 - k).join('/');
    if (findPageByName(pages, cand)?.id === id) return cand;
  }
  return null;
}

export function createTree(ctx) {
  let treeMenu = null;
  let reveal = null;
  let revealTimer = 0;
  function markReveal(area, key, on = true) {
    reveal = on ? { area, key } : null;
    clearTimeout(revealTimer);
    revealTimer = setTimeout(() => { reveal = null; }, 0);
  }
  const deviceQuery = createDeviceQuery();
  const isChanged = (node, ev) => model.isChanged(ctx.S.model, ctx.S.values, ctx.S.defaults, node, ctx.memo.changed, ev);

  const ownChanged = (node, ev) => model.ownChanged(ctx.S.model, ctx.S.values, ctx.S.defaults, node, ev);

  const isShown = (n) => model.isShown(ctx.S.model, ctx.S.values, n);

  const hasOwnContent = (page) => model.hasOwnContent(ctx.S.model, ctx.S.values, page);

  const hostOf = (area) => (area === 'split' ? ctx.splitTree?.() : (ctx.treeHost?.() ?? $('#tree')));
  const drawn = new WeakMap();
  const standing = new WeakMap();
  function markTree(area = 'main') {
    const d = drawn.get(hostOf(area));
    if (!d || d.st !== ctx.S || !highlightOn(ctx, area)) return;
    const ev = stateMemo(ctx.S.model, ctx.S.values);
    for (const { row, node, deep } of d.rows) row.classList.toggle('is-changed', deep ? isChanged(node, ev) : ownChanged(node, ev));
  }

  function renderTree(area = 'main') {
    const host = hostOf(area);
    if (!host) return;
    ctx.scheduleSave?.(ctx.S, { changed: false });
    const top = host.scrollTop;
    drawn.delete(host);
    const V = area === 'split' ? ctx.S.split : ctx.S;
    if (V.tab !== 'params') host.classList.remove('tree--flat');
    if (!V.expanded) { V.expanded = new Set(ctx.S.expanded); V.expandedInit = !!ctx.S.expandedInit; }
    let autoSel = false;
    const choice0 = [V.selected.params, V.selected.coms, V.mem?.seg].join('\u0000');
    const tree = { expanded: V.expanded, rerender: () => renderTree(area), area, tab: V.tab, multi: V.tab === 'params', rows: [] };
    const select = (sync = true) => { ctx.commitPending?.(ctx.S); ctx.setActiveArea?.(area); ctx.render(false, area); if (sync) ctx.syncDeviceHash?.(ctx.S, area); };
    if (V.tab === 'params') {
      const pages = pagesOnce();
      ctx.S.pages = pages;
      const flat = [];
      (function walk(list) { for (const p of list) { flat.push(p); walk(p.children); } })(pages);
      if (!V.expandedInit && pages[0]) { if (!V.expanded.size) V.expanded.add(pages[0].id); V.expandedInit = true; }
      if (area === 'split') V.selected.params ??= ctx.S.selected.params;
      keepPage(V, flat, !!ctx.S.drafts);
      if (area === 'split') {
        if (V.selected.params && !V.away && V.revealed !== V.selected.params) {
          for (const p of (findPath(pages, V.selected.params) ?? []).slice(0, -1)) V.expanded.add(p.id);
          V.revealed = V.selected.params;
        }
      }
      const multi = normalizeMulti(V, flat);
      const cur = flat.find((p) => p.id === V.selected.params);
      if (multi) { } else if (!cur) V.selected.params = (flat.find(hasOwnContent) ?? flat[0])?.id ?? null;
      else if (cur.kind === 'ch' && cur.children.length) V.selected.params = (cur.children.find(hasOwnContent) ?? cur.children[0]).id;
      const q = deviceQuery('pages', deviceSearchText(ctx, area, 'params'), {}, area);
      const matchSelf = pageMatcher(q);
      const shown = q ? prunePages(pages, matchSelf) : pages;
      V.searchNoPage = false;
      if (q && !multi) {
        const kept = new Set();
        (function ids(list) { for (const p of list) { kept.add(p.id); ids(p.children); } })(shown);
        const cur2 = flat.find((p) => p.id === V.selected.params);
        const shownPage = cur2?.kind === 'ch' && cur2.children.length ? (cur2.children.find(hasOwnContent) ?? cur2.children[0]) : cur2;
        if (!shownPage || !kept.has(shownPage.id)) {
          const matched = new Set();
          (function walk(list, inherited) { for (const p of list) { const m = inherited || matchSelf(p); if (m) matched.add(p.id); walk(p.children, m); } })(pages, false);
          const hit = flat.find((p) => kept.has(p.id) && matched.has(p.id) && hasOwnContent(p));
          if (hit) { V.selected.params = hit.id; V.revealed = undefined; autoSel = true; } else V.searchNoPage = true;
        }
      }
      settlePage(V);
      if (q) (function open(list) { for (const p of list) if (p.forceOpen) { V.expanded.add(p.id); open(p.children); } })(shown);
      host.classList.toggle('tree--flat', pages.length > 0 && !pages.some((p) => p.children.length));
      const ev = stateMemo(ctx.S.model, ctx.S.values);
      const owner = ctx.S;
      const placeOf = (id) => ({ names: (findPath(pages, id) ?? []).map((x) => x.node?.name).filter((x) => typeof x === 'string' && x) });
      drawTree(host, shown, (p) => ({
        key: p.id, label: p.title, mark: q ? { query: q, field: 'name' } : null, icon: p.icon, kids: p.children, selected: p.id === V.selected.params || !!multi?.some((m) => m.id === p.id), active: p.id === V.selected.params, inMulti: !!multi, kind: p.kind, changed: ownChanged(p.node, ev), changedDeep: isChanged(p.node, ev), node: p.node,
        comJump: ctx.jumpToComs && ctx.S.prj ? () => model.firstComOfPage(ctx.S.model, ctx.S.values, p.id, pages) : null,
        reveal: owner.prj ? { items: () => revealMenuItems(ctx, owner, area, placeOf(p.id)), run: (action) => runReveal(ctx, owner, area, action, placeOf(p.id)) } : null,
        openOnMenu: true,
        shownOnMenu: () => !hasOwnContent(p) && p.children.length > 0 && !!findPage(p.children, V.selected.params),
        onSelect: (e) => {
          if (e && (e.ctrlKey || e.metaKey || e.shiftKey)) {
            const rowIds = [];
            (function rows(list) { for (const x of list) { rowIds.push(x.id); if (x.children.length && V.expanded.has(x.id)) rows(x.children); } })(shown);
            const ids = multi ? multi.map((m) => m.id) : [V.selected.params];
            const rep = (x) => (!hasOwnContent(x) && x.children.length ? (x.children.find(hasOwnContent) ?? x.children[0]) : x);
            const byId = new Map(flat.map((x) => [x.id, x]));
            const ctrl = e.ctrlKey || e.metaKey;
            const next = nextTreeSelection({ ids, anchor: V.multi?.anchor ?? V.selected.params, base: V.multi?.base ?? [] }, ctrl && !e.shiftKey ? rep(p).id : p.id, { ctrl, shift: e.shiftKey }, rowIds, { lead: true });
            if (!next.ids.length) { next.ids = [rep(p).id]; next.anchor = next.active = rep(p).id; next.base = []; }
            const mapOf = (list) => [...new Set(list.map((id) => rep(byId.get(id) ?? p).id))];
            const mapped = mapOf(next.ids);
            const active = rep(byId.get(next.active) ?? p).id;
            V.multi = { ids: mapped, anchor: next.anchor, active, base: mapOf(next.base) };
            V.selected.params = active;
            select(false);
            return;
          }
          V.multi = null;
          if (!hasOwnContent(p) && p.children.length) {
            if (!findPage(p.children, V.selected.params)) V.selected.params = (p.children.find(hasOwnContent) ?? p.children[0]).id;
          } else V.selected.params = p.id;
          select();
        },
      }), tree, q ? deviceSearchText(ctx, area, 'params') : '');
      drawn.set(host, { st: ctx.S, rows: tree.rows });
    } else if (V.tab === 'coms') {
      ctx.S.useCoFlag ??= hasCoTreeFlag(ctx.S.model.dynamic);
      const root = { key: 'root', title: appTitle(ctx.S), icon: null, ...ctx.buildComTree(ctx.S.model.dynamic, ctx.S.useCoFlag) };
      ctx.S.comRoot = root;
      const flat = [root];
      (function walk(g) { for (const c of g.groups) { flat.push(c); walk(c); } })(root);
      if (!flat.find((g) => g.key === V.selected.coms)) V.selected.coms = 'root';
      ctx.S.comFlat = flat;
      drawTree(host, [root], (g) => ({
        key: g.key, label: g.title, icon: g.icon, count: allObjs(g).length, kids: g.groups, kind: g.key === 'root' ? 'root' : 'group',
        selected: g.key === V.selected.coms,
        onSelect: () => { V.selected.coms = g.key; V.highlightCo = null; select(); },
      }), tree);
    } else if (V.tab === 'memory') {
      const segs = ctx.S.model.segments ?? [];
      if (!segs.some((s) => s.id === V.mem.seg)) V.mem.seg = (segs.find((s) => s.name === 'Parameters') ?? segs[0])?.id ?? null;
      drawTree(host, segs, (s) => ({
        key: 'seg' + s.id, label: t('{name} ({size} Byte)', { name: s.name, size: s.size.toLocaleString(locale()) }), icon: 'memory', kind: 'seg',
        selected: s.id === V.mem.seg,
        onSelect: () => { V.mem.seg = s.id; V.mem.byte = null; V.mem.sel = null; select(); },
      }), tree);
    } else {
      const chans = ctx.buildChannels();
      drawTree(host, chans, (c) => ({
        key: 'c' + c.id, label: c.title, icon: c.icon, kind: 'ch', selected: false, onSelect: () => {},
      }), tree);
    }
    if (top) host.scrollTop = top;
    if (reveal?.area === area) {
      const li = [...host.querySelectorAll('li.tree-node')].find((x) => x.dataset.key === reveal.key);
      if (li) revealOpenedSubtree(host, li);
    }
    if ([V.selected.params, V.selected.coms, V.mem?.seg].join('\u0000') !== choice0) {
      if (autoSel) { const st = ctx.S; queueMicrotask(() => ctx.syncDeviceHash?.(st, area)); }
      else ctx.pullDeviceHash?.(ctx.S, area);
    }
  }

  function pagesOnce() {
    const m = ctx.memo.pagesOf;
    if (m && ctx.memo.changed && m.changed === ctx.memo.changed && m.st === ctx.S && m.model === ctx.S.model) return m.pages;
    const pages = ctx.buildPages(ctx.S.model.dynamic);
    ctx.memo.pagesOf = { changed: ctx.memo.changed, st: ctx.S, model: ctx.S.model, pages };
    return pages;
  }

  function drawTree(host, items, describe, tree, search = '') {
    const of = [ctx.S, ctx.S.template ?? ctx.S.model, tree.area, tree.tab, uiLang(), search];
    const was = standing.get(host);
    const same = !!was && host.childNodes.length === 1 && host.firstChild === was.ul && was.of.every((x, i) => x === of[i]);
    tree.nodes = new Map();
    tree.keep = same ? was.nodes : null;
    tree.top = same ? was.ul : null;
    const ul = treeList(items, describe, 0, tree);
    tree.keep = tree.top = null;
    if (host.firstChild !== ul || host.childNodes.length !== 1) host.replaceChildren(ul);
    if (tree.double) standing.delete(host); else standing.set(host, { of, ul, nodes: tree.nodes });
  }

  function treeList(items, describe, depth = 0, tree = { expanded: ctx.S.expanded, rerender: () => renderTree(), area: 'main' }, parent = null) {
    if (depth === 0) {
      const foldables = [];
      const paths = new Map();
      tree.described = new Map();
      (function walk(list, up) {
        for (const it of list) {
          const d = describe(it);
          tree.described.set(it, d);
          const path = [...up, d.key];
          if (paths.has(d.key)) tree.double = true;
          paths.set(d.key, path);
          if (d.kids?.length && d.kind !== 'root') foldables.push({ key: d.key, path, open: tree.expanded.has(d.key) });
          if (d.kids?.length) walk(d.kids, path);
        }
      })(items, []);
      tree.folds = { foldables, paths };
      if (tree.double) tree.keep = tree.top = null;
    }
    const ul = (depth === 0 ? tree.top : parent?.sub?.firstElementChild) ?? el('ul', `tree-list tree-list--depth${Math.min(depth, 3)}`, { role: 'group' });
    syncChildren(ul, items.map((it) => treeNode(tree.described.get(it), describe, depth, tree)));
    return ul;
  }

  function treeNode(d, describe, depth, tree) {
    const hasKids = !!d.kids?.length;
    const open = tree.expanded.has(d.key) || d.key === 'root';
    const old = tree.keep?.get(d.key);
    const n = old?.depth === depth ? old : { li: el('li'), row: null, sub: null, depth };
    Object.assign(n, { d, tree });
    tree.nodes?.set(d.key, n);
    const set = (node, name, v) => { if (node.getAttribute(name) !== v) node.setAttribute(name, v); };
    set(n.li, 'class', `tree-node tree-node--${d.kind}` + (depth === 0 ? ' tree-node--top' : '') + (open ? ' open' : '') + (hasKids ? ' has-children' : ''));
    set(n.li, 'role', 'treeitem');
    if (hasKids) set(n.li, 'aria-expanded', String(open)); else n.li.removeAttribute('aria-expanded');
    set(n.li, 'data-key', String(d.key));
    const sig = JSON.stringify([d.label, d.icon ?? null, d.count ?? null, d.kind]);
    if (n.sig !== sig) {
      const row = treeRow(n);
      if (n.row) n.row.replaceWith(row); else n.li.append(row);
      Object.assign(n, { row, sig });
    }
    set(n.row.firstElementChild, 'class', 'tree-toggle mdi ' + (hasKids && d.kind !== 'root' ? (open ? 'mdi-minus' : 'mdi-plus') : ''));
    set(n.row, 'class', 'tree-item' + (d.selected ? ' selected' : '') + (highlightOn(ctx, tree.area) && (depth === 0 ? d.changedDeep : d.changed) ? ' is-changed' : ''));
    if (d.node) tree.rows?.push({ row: n.row, node: d.node, deep: depth === 0 });
    if (hasKids && open) {
      const list = treeList(d.kids, describe, depth + 1, tree, n);
      if (!n.sub) { n.sub = el('div', 'tree-children', {}, list); n.li.append(n.sub); }
    } else if (n.sub) { n.sub.remove(); n.sub = null; }
    return n.li;
  }

  function treeRow(n) {
    const { d } = n;
    const kidsOf = (x) => !!x.kids?.length;
    const tog = el('span', 'tree-toggle mdi ');
    const marked = d.mark ? markedText(d.label, d.mark) : null;
    const label = marked ? el('span', 'tree-label', {}, marked) : el('span', 'tree-label', { text: singleLine(d.label) || (d.kind === 'ch' ? '' : t('(ohne Namen)')) });
    const row = el('div', 'tree-item');
    const toggle = () => { const { tree, d: { key } } = n; if (tree.expanded.has(key)) tree.expanded.delete(key); else tree.expanded.add(key); };
    tog.addEventListener('click', (e) => { e.stopPropagation(); const { tree, d: now } = n; const was = tree.expanded.has(now.key); toggle(); markReveal(tree.area, now.key, kidsOf(now) && !was); tree.rerender(); });
    clippedTip(row, label);
    row.append(tog, ctx.iconEl(d.icon, 'tree-icon') ?? el('span', 'tree-icon tree-icon--empty'), label);
    if (d.count !== undefined) row.append(el('span', 'tree-count', { text: d.count }));
    row.addEventListener('mousedown', (e) => { if (n.tree.multi && e.shiftKey) e.preventDefault(); });
    row.addEventListener('click', (e) => {
      const { tree, d: now } = n;
      if (tree.multi && (e.ctrlKey || e.metaKey || e.shiftKey)) { now.onSelect(e); return; }
      const hasKids = kidsOf(now);
      const was = tree.expanded.has(now.key);
      if (hasKids && n.depth === 0 && !(now.active ?? now.selected)) toggle(); else if (hasKids) tree.expanded.add(now.key);
      markReveal(tree.area, now.key, hasKids && !was && tree.expanded.has(now.key));
      now.onSelect();
    });
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      let target = e.target;
      const { tree, d: now } = n;
      const shown = !!now.shownOnMenu?.();
      if (now.openOnMenu && (now.inMulti || (!now.selected && !shown))) {
        const host = row.closest('.tree, [role="tree"]') ?? row.parentElement;
        const onLabel = !!e.target?.closest?.('.tree-label');
        const was = tree.expanded.has(now.key);
        const expand = kidsOf(now) && !shown;
        if (expand) tree.expanded.add(now.key);
        markReveal(tree.area, now.key, expand && !was);
        now.onSelect();
        const fresh = [...(host?.querySelectorAll('li.tree-node') ?? [])].find((x) => x.dataset.key === String(now.key))?.querySelector(':scope > .tree-item');
        if (fresh) target = (onLabel && fresh.querySelector('.tree-label')) || fresh;
      }
      const foldsNow = () => { const f0 = n.tree.folds ?? { foldables: [], paths: new Map() }; return { ...f0, foldables: f0.foldables.map((f) => ({ ...f, open: n.tree.expanded.has(f.key) })) }; };
      const folds = foldsNow();
      const { key } = n.d;
      const jumpTarget = n.d.comJump ? (n.d.comJump() ?? null) : undefined;
      const items = [
        ...(n.d.openOnMenu ? [] : [{ action: 'open', icon: 'folder-open-outline', label: t('Öffnen'), gesture: 'click' }]),
        ...(jumpTarget !== undefined ? koJumpItems(jumpTarget) : []),
        ...(n.d.reveal ? n.d.reveal.items() : []),
        ...(folds.foldables.length ? [{ separator: true }, ...foldMenu(folds.foldables, key, folds.paths.get(key))] : []),
      ];
      treeMenu ??= createContextMenu();
      treeMenu.open(items, e.clientX, e.clientY, (action) => {
        const { tree: nowTree, d: nowD } = n;
        if (isRevealAction(action)) { nowD.reveal?.run(action); return; }
        if (isKoOpen(action)) { const goal = nowD.comJump?.(); if (goal) ctx.jumpToComs(ctx.S, nowTree.area, goal.id, { second: action === KO_OPEN_SECOND }); return; }
        if (action === 'open') { const was = nowTree.expanded.has(key); const hasKids = kidsOf(nowD); if (hasKids) nowTree.expanded.add(key); markReveal(nowTree.area, key, hasKids && !was); nowD.onSelect(); return; }
        if (!isFoldAction(action)) return;
        const { foldables, paths } = foldsNow();
        const changes = foldChanges(foldables, action, key, paths.get(key));
        const opening = action === FOLD_TOGGLE && changes.length === 1 && !nowTree.expanded.has(changes[0]);
        for (const k of changes) if (nowTree.expanded.has(k)) nowTree.expanded.delete(k); else nowTree.expanded.add(k);
        markReveal(nowTree.area, changes[0], opening);
        nowTree.rerender();
      }, { target });
    });
    return row;
  }

  return { isChanged, ownChanged, isShown, hasOwnContent, renderTree, markTree, treeList };
}
