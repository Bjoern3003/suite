import { initialValues } from '../core/logic.js';
import { createStructure } from '../device/structure.js';
import { setImageSrc } from '../platform/image-src.js';
import { createTree } from './tree.js';
import { createParamPage } from './param-page.js';
import { el } from './dom.js';

export function createReadonlyParams(host, { model, values = {}, defaults = null, charsetOf = null, source = null, onPage = () => {} } = {}) {
  const treeEl = el('div', 'tree', { role: 'tree', 'data-tooltip-at': 'mouse' });
  const contentEl = el('section', 'content');
  const element = el('div', 'workspace virtual-readonly-params', {}, el('aside', 'sidebar', {}, treeEl), el('div', 'device-main', {}, contentEl));
  host.append(element);
  let alive = true;

  const stateOf = (m, v, d, src) => ({
    pid: 'virtual', appId: m.id, meta: null, lang: m.lang ?? null, model: m, values: { ...(d ?? initialValues(m)), ...v }, defaults: d ?? initialValues(m),
    readonly: true, source: src, tab: 'params', selected: { params: null, coms: null }, expanded: new Set(), highlightCo: null, help: null,
    mem: { seg: null, byte: null, sel: null, filter: '', onlyWritten: true, changes: false },
  });
  const mdiKnown = new Map();
  const hasMdi = (name) => {
    if (!/^[a-z0-9-]+$/.test(name)) return false;
    if (!mdiKnown.has(name)) {
      const probe = el('span', `mdi mdi-${name}`);
      probe.style.cssText = 'position:absolute;visibility:hidden';
      document.body.append(probe);
      const c = getComputedStyle(probe, '::before').content;
      probe.remove();
      mdiKnown.set(name, !!c && c !== 'none' && c !== 'normal' && c !== '""');
    }
    return mdiKnown.get(name);
  };

  const ctx = {
    S: stateOf(model, values, defaults, source),
    memo: { changed: new Map(), tprRaw: new WeakMap(), help: new Map(), mdiKnown },
    highlight: false,
    treeHost: () => treeEl,
    iconEl(name, cls = '') {
      if (!name) return null;
      if (ctx.S.model?.iconNames?.includes(name)) {
        if (!ctx.S.source?.icon) return null;
        const img = el('img', `ui-icon ui-icon-img ${cls}`, { alt: '', 'aria-hidden': 'true', draggable: 'false' });
        setImageSrc(img, ctx.S.source.icon(ctx.S.pid, ctx.S.appId, name, ctx.S.model?.lang));
        return img;
      }
      return hasMdi(name) ? el('span', `ui-icon mdi mdi-${name} ${cls}`, { 'aria-hidden': 'true' }) : null;
    },
    setStatus: () => {},
    render() {
      ctx.memo.changed = new Map();
      ctx.renderTree('main');
      if (alive) ctx.renderParamsContent(contentEl, 'main');
    },
  };
  if (charsetOf) ctx.charsetOf = charsetOf;
  Object.assign(ctx, createStructure(ctx), createTree(ctx), createParamPage(ctx));
  const render = ctx.render;
  let reported = null;
  ctx.render = (...args) => {
    render(...args);
    const now = ctx.S.selected.params;
    if (now && now !== reported) { reported = now; onPage(now); }
  };

  ctx.render();

  return {
    element,
    update(next = {}) {
      if (!alive) return;
      const old = ctx.S;
      const m = next.model ?? old.model;
      const d = next.defaults ?? (next.model ? null : old.defaults);
      const fresh = stateOf(m, next.values ?? (next.model ? {} : old.values), d, 'source' in next ? next.source : old.source);
      fresh.selected = old.selected;
      fresh.expanded = old.expanded; fresh.expandedInit = old.expandedInit;
      ctx.S = fresh;
      ctx.memo.pagesOf = null;
      const top = contentEl.scrollTop;
      ctx.render();
      contentEl.scrollTop = top;
    },
    selectPage(id) {
      if (!alive) return;
      if (!(ctx.S.pages ?? []).length) ctx.render();
      const hit = (function find(list) { for (const p of list) { if (p.id === id) return p; const f = find(p.children); if (f) return f; } return null; })(ctx.S.pages ?? []);
      if (!hit) return;
      ctx.S.selected.params = hit.id;
      ctx.render();
    },
    page: () => ctx.S.selected.params,
    destroy() {
      if (!alive) return;
      alive = false;
      element.remove();
    },
  };
}
