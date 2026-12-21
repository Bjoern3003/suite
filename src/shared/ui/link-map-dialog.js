import { el } from './dom.js';
import { t } from './i18n.js';
import { LINK_ALLOWED, linkEffect } from './drag-effect.js';
import { createDialogFrame } from './dialog-frame.js';
import { numberSpinner, parseNumber } from './number-spinner.js';
import { dptNumbers } from './link-next.js';
import { columnState, wireColumns } from './column-table.js';
import { createContextMenu } from './context-menu.js';
import { OVERLAY_SCROLLBAR_LEFT, NO_DRAG_AUTOSCROLL } from './overlay-scrollbar.js';
import { scrollDir, DRAG_EDGE, DRAG_STEP } from './scroll-edge.js';
import { setTip } from './tooltip.js';
import { deviceIconEl } from './device-icon.js';
import { mapFit, suggestMapping, offsetMapping } from '../core/link-map.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const fitClass = (f) => (f === 'same' ? 'ok' : f === 'bad' ? 'bad' : 'warn');
const COLS_KEY = { com: 'openknx.cols.linkmap.com', ga: 'openknx.cols.linkmap.ga' };
const MOVE_OPTION = false;
const MAX_SHOWN = 3;

export const viewOf = (scrollTop, clientTop, clientHeight, headHeight) => ({ top: scrollTop + clientTop + headHeight, bottom: scrollTop + clientTop + clientHeight });
export const clampY = (y, v) => Math.min(Math.max(y, v.top), Math.max(v.top, v.bottom));
export { scrollDir };

export function splitText(text) {
  const s = String(text ?? '');
  if (s.length < 14) return [s, ''];
  const from = Math.round((s.length * 2) / 3);
  let i = s.lastIndexOf(' ', from);
  if (i <= 0 || s.length - i > s.length / 2) i = s.indexOf(' ', from);
  if (i <= 0 || s.length - i > s.length / 2) return [s, ''];
  return [s.slice(0, i), s.slice(i)];
}

export function headInfo(title, listKind) {
  const h = typeof title === 'string' ? { text: title } : title && typeof title === 'object' ? title : {};
  const kind = h.kind ?? (listKind === 'com' ? 'device' : 'group');
  const own = (h.text ?? [h.address, h.name].filter(Boolean).join(' ')).trim();
  return { kind, level: h.level, own, text: own || (kind === 'device' ? t('Kommunikationsobjekte') : t('Gruppenadressen')), note: h.note ?? '' };
}

export function openLinkMapDialog(host, { sources = [], targets = [], sourceTitle = '', targetTitle = '', oneToOne = false, offsetStart = null, canMove = false, dpts, onApply } = {}) {
  return new Promise((resolve) => {
    let closed = false;
    let busy = false;
    let swapped = false;
    const isLeft = (side) => (side === 'src') !== swapped;
    let observer = null;
    const wirings = { src: null, dst: null };
    let ghostEl = null;
    const rowMenu = createContextMenu();
    const done = (result) => {
      if (closed) return;
      closed = true;
      observer?.disconnect();
      if (frameId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frameId);
      endDrag();
      ghostEl?.remove();
      wirings.src?.destroy();
      wirings.dst?.destroy();
      rowMenu.destroy();
      frame.close();
      resolve(result);
    };
    const frame = createDialogFrame({ kind: 'info', size: 'xl', title: t('Kommunikationsobjekte zuordnen'), icon: 'swap-horizontal', bar: true, className: 'link-map-dialog', enterSubmits: false, onCancel: () => done(null) });

    const srcItems = new Map(sources.map((s) => [s.key, s]));
    const dstItems = new Map(targets.map((x) => [x.key, x]));
    let links = [];
    const srcIndex = new Map(sources.map((x, i) => [x.key, i]));
    const dstIndex = new Map(targets.map((x, i) => [x.key, i]));
    const limited = (it) => oneToOne || it.kind === 'com';
    const conflicts = (sKey, dKey) => links.filter((l) => (l.s === sKey && limited(srcItems.get(sKey))) || (l.d === dKey && limited(dstItems.get(dKey))));
    const WEAK = ['rest', 'dpt', 'reihenfolge'];
    let mode = offsetStart != null ? 'offset' : 'type';
    let start = Number.isFinite(offsetStart) ? offsetStart : 0;
    const fitText = { ok: t('gleicher Datentyp'), warn: t('gleiche Größe, anderer oder unbekannter Datentyp'), bad: t('andere Größe – nicht zuordenbar') };

    const setPairs = (pairs) => {
      links = [];
      const ranked = pairs.map((p, i) => ({ p, i })).sort((x, y) => (y.p.score ?? 0) - (x.p.score ?? 0) || x.i - y.i);
      for (const { p } of ranked) {
        const a = srcItems.get(p.source);
        const b = dstItems.get(p.target);
        if (!a || !b || a.empty || b.empty || mapFit(a, b) === 'bad') continue;
        if (conflicts(p.source, p.target).length || links.some((l) => l.s === p.source && l.d === p.target)) continue;
        links.push({ s: p.source, d: p.target, weak: WEAK.includes(p.basis) });
      }
    };
    const byType = () => setPairs(suggestMapping(sources.filter((s) => !s.empty), targets, { oneToOne, bestand: true }));
    const byOffset = () => setPairs(offsetMapping(sources, targets, start));
    const connect = (s, d) => {
      const gone = new Set(conflicts(s.key, d.key));
      links = links.filter((l) => !gone.has(l) && !(l.s === s.key && l.d === d.key));
      links.push({ s: s.key, d: d.key, weak: false });
    };
    const unlink = (side, key) => { links = links.filter((l) => l[side === 'src' ? 's' : 'd'] !== key); };

    const dptText = (it) => {
      if (!it.dpt) return '';
      if (Array.isArray(dpts) && dpts.length) return dptNumbers(dpts, it.dpt);
      return String(it.dpt).trim().split(/\s+/).map((id) => {
        const m = /^DPS?T-(\d+)(?:-(\d+))?$/.exec(id);
        return m ? (m[2] ? `${m[1]}.${m[2].padStart(3, '0')}` : `${m[1]}.*`) : id;
      }).join(', ');
    };
    const added = (self, other, side) => {
      if (other.kind === 'ga') return [{ text: other.address ?? '', key: other.key }];
      if (self.kind === 'ga') return [{ text: t('KO {n}', { n: other.number }), key: other.key }];
      return side === 'dst' ? (other.linked ?? []).map((text, i) => ({ text, key: other.linkedKeys?.[i] ?? text })) : [];
    };
    const plain = (cls, text) => el('td', cls, { title: text || undefined }, text);
    const fitted = (text) => {
      const [head, tail] = splitText(text);
      return el('td', 'link-map-fit', { title: text || undefined }, tail
        ? el('span', 'link-map-text', {}, el('span', 'link-map-text-head', { text: head }), el('span', 'link-map-text-tail', { text: tail }))
        : text);
    };
    const columns = (kind) => (kind === 'com'
      ? [{ key: 'nr', col: 'link-map-col-nr', title: t('Nr.'), cell: (it) => el('td', 'nr', {}, el('span', 'mdi mdi-swap-horizontal-bold'), String(it.number ?? '')) },
        { key: 'name', col: '', title: t('Name'), cell: (it) => fitted(it.texts?.[0] ?? '') },
        { key: 'function', col: '', title: t('Funktion'), cell: (it) => fitted(it.texts?.[1] ?? '') },
        { key: 'dpt', col: 'link-map-col-dpt', title: t('DPT'), cell: (it) => plain('link-map-dpt', dptText(it)) },
        { key: 'linked', col: 'link-map-col-linked', title: t('Gruppenadressen'), linked: 'link-map-ga' }]
      : [{ key: 'addr', col: 'link-map-col-addr', title: t('Adresse'), addr: true, cell: (it) => el('td', 'link-map-ga', { title: it.address || undefined }, el('span', 'mdi mdi-view-grid-outline is-ga link-map-addr-icon'), it.address ?? '') },
        { key: 'name', col: '', title: t('Name'), cell: (it) => fitted(it.texts?.[0] ?? '') },
        { key: 'dpt', col: 'link-map-col-dpt', title: t('DPT'), cell: (it) => plain('link-map-dpt', dptText(it)) }]);

    const heads = { src: headInfo(sourceTitle, sources[0]?.kind ?? 'com'), dst: headInfo(targetTitle, targets[0]?.kind ?? 'ga') };
    const refs = { src: new Map(), dst: new Map() };
    const refOf = new WeakMap();
    const buildTable = (side, items, label) => {
      const kind = items[0]?.kind ?? (side === 'src' ? 'com' : 'ga');
      const table = el('table', `data-table col-table link-map-table is-${side} is-${isLeft(side) ? 'left' : 'right'} link-map-kind-${kind}`, { 'aria-label': label });
      const all = columns(kind);
      const st = columnState(COLS_KEY[kind], all);
      const cols = st.order.filter((k) => !st.hidden.has(k)).map((k) => all.find((c) => c.key === k));
      refs[side].clear();
      const colgroup = el('colgroup', '', {}, ...cols.map((c) => el('col', c.col)));
      table.append(colgroup, el('thead', '', {}, el('tr', '', {}, ...cols.map((c) => el('th', '', { 'data-key': c.key, text: c.title })))));
      wirings[side]?.destroy();
      wirings[side] = wireColumns(table.tHead, st, all, { width: (th) => th.offsetWidth, setWidth: () => {}, resetWidth: () => {}, onChange: rebuild, gripless: () => true, fitContent: false });
      for (const th of table.tHead.querySelectorAll('th')) th.draggable = false;
      const tbody = el('tbody');
      const edge = isLeft(side) ? cols.length - 1 : 0;
      for (const item of items) {
        const empty = !!item.empty;
        const tr = el('tr', empty ? 'is-empty' : 'is-unmapped');
        if (!empty) tr.draggable = true;
        const anchor = empty ? null : el('span', 'link-map-anchor');
        const linkedCol = cols.find((c) => c.linked !== undefined);
        const linkedBox = linkedCol ? el('span', 'cv') : null;
        const linkedTd = linkedCol ? el('td', linkedCol.linked, {}, linkedBox) : null;
        const tds = cols.map((c) => (c.linked !== undefined ? linkedTd : c.cell(item)));
        const edgeTd = tds[edge];
        edgeTd.classList.add('link-map-edge');
        if (edgeTd !== linkedTd) edgeTd.replaceChildren(el('span', 'cv', {}, ...edgeTd.childNodes));
        if (anchor) edgeTd.append(anchor);
        tr.append(...tds);
        const ref = { side, item, tr, anchor, linkedTd, linkedBox, addrTd: tds[cols.findIndex((c) => c.addr)] ?? null };
        refOf.set(tr, ref);
        refs[side].set(item.key, ref);
        tbody.append(tr);
      }
      table.append(tbody);
      return table;
    };

    const setState = (ref, cls, addedList) => {
      if (ref.anchor) {
        ref.anchor.className = `link-map-anchor${cls ? ` is-${cls}` : ''}`;
        if (cls) { ref.anchor.setAttribute('title', `${fitText[cls]}\n${t('Doppelklick löst die Zuordnung')}`); ref.anchor.setAttribute('aria-label', fitText[cls]); }
        else { ref.anchor.removeAttribute('title'); ref.anchor.removeAttribute('aria-label'); }
      }
      ref.tr.classList.toggle('is-mapped', !!cls);
      ref.tr.classList.toggle('is-unmapped', !cls && !ref.item.empty);
      const base = ref.item.linked ?? [];
      const keyAt = (i) => ref.item.linkedKeys?.[i] ?? base[i];
      const keys = new Set(addedList.filter((x) => x.text !== '').map((x) => x.key));
      const texts = new Set(addedList.map((x) => x.text));
      const entries = base.map((text, i) => ({ text, bold: keys.has(keyAt(i)) || (!ref.item.linkedKeys && texts.has(text)) }));
      const known = new Set(base.map((_, i) => keyAt(i)));
      for (const x of addedList) {
        if (x.text === '' || known.has(x.key) || (!ref.item.linkedKeys && base.includes(x.text))) continue;
        known.add(x.key);
        entries.push({ text: x.text, bold: true });
      }
      const groups = new Map();
      for (const e of entries) {
        const g = groups.get(e.text) ?? { text: e.text, n: 0, bold: false };
        g.n += 1;
        g.bold = g.bold || e.bold;
        groups.set(e.text, g);
      }
      const merged = [...groups.values()].map((g) => ({ text: g.n > 1 ? t('{text} ×{n}', { text: g.text, n: g.n }) : g.text, bold: g.bold }));
      const bold = merged.filter((e) => e.bold);
      const rest = merged.filter((e) => !e.bold);
      const shown = [...bold, ...rest.slice(0, MAX_SHOWN)];
      const nodes = [];
      for (const e of shown) {
        if (nodes.length) nodes.push(', ');
        nodes.push(e.bold ? el('span', 'link-map-new', { text: e.text }) : e.text);
      }
      if (rest.length > MAX_SHOWN) nodes.push(nodes.length ? ', ' : '', t('+{n}', { n: rest.length - MAX_SHOWN }));
      const all = merged.map((e) => e.text).join(', ');
      if (ref.linkedTd) { ref.linkedBox.replaceChildren(...nodes); ref.linkedTd.title = all; }
      else if (ref.addrTd) ref.addrTd.title = [ref.item.address, all && `${t('Verbunden mit')}: ${all}`].filter(Boolean).join('\n');
    };
    const stateOf = (ref, partners) => (!partners.length ? null : partners.some(([x, y]) => fitClass(mapFit(x, y)) !== 'ok') ? 'warn' : 'ok');
    const refreshRows = (srcKeys, dstKeys) => {
      const bySrc = new Map();
      const byDst = new Map();
      for (const l of links) {
        if (!bySrc.has(l.s)) bySrc.set(l.s, []);
        if (!byDst.has(l.d)) byDst.set(l.d, []);
        bySrc.get(l.s).push(l.d);
        byDst.get(l.d).push(l.s);
      }
      for (const k of srcKeys ?? refs.src.keys()) {
        const ref = refs.src.get(k);
        if (!ref) continue;
        const others = (bySrc.get(k) ?? []).sort((x, y) => dstIndex.get(x) - dstIndex.get(y)).map((dk) => dstItems.get(dk));
        setState(ref, stateOf(ref, others.map((o) => [ref.item, o])), others.flatMap((o) => added(ref.item, o, 'src')));
      }
      for (const k of dstKeys ?? refs.dst.keys()) {
        const ref = refs.dst.get(k);
        if (!ref) continue;
        const others = (byDst.get(k) ?? []).sort((x, y) => srcIndex.get(x) - srcIndex.get(y)).map((sk) => srcItems.get(sk));
        setState(ref, stateOf(ref, others.map((o) => [o, ref.item])), others.flatMap((o) => added(ref.item, o, 'dst')));
      }
    };
    const syncOk = () => { ok.disabled = busy || links.length === 0; };
    const update = (old) => {
      if (!old) refreshRows(null, null);
      else {
        const id = (l) => JSON.stringify([l.s, l.d]);
        const was = new Set(old.map(id));
        const now = new Set(links.map(id));
        const ds = new Set();
        const dd = new Set();
        for (const l of [...old, ...links]) {
          if (was.has(id(l)) && now.has(id(l))) continue;
          ds.add(l.s);
          dd.add(l.d);
        }
        refreshRows(ds, dd);
      }
      syncOk();
      syncAuto();
      lines();
    };
    function rebuild() {
      scrollOf.src.replaceChildren(buildTable('src', sources, heads.src.text));
      scrollOf.dst.replaceChildren(buildTable('dst', targets, heads.dst.text));
      update(null);
    }
    const applySides = () => {
      for (const side of ['src', 'dst']) {
        const left = isLeft(side);
        scrollOf[side].classList.toggle('is-left', left);
        scrollOf[side].classList.toggle('is-right', !left);
        if (left) scrollOf[side].setAttribute(OVERLAY_SCROLLBAR_LEFT, ''); else scrollOf[side].removeAttribute(OVERLAY_SCROLLBAR_LEFT);
      }
      const [l, r] = swapped ? ['dst', 'src'] : ['src', 'dst'];
      grid.prepend(scrollOf[l], midCol, scrollOf[r]);
      head.replaceChildren(headOf[l], el('span'), headOf[r]);
    };
    const swapSides = () => {
      if (busy || drag || closed) return;
      swapped = !swapped;
      const tops = { src: scrollOf.src.scrollTop, dst: scrollOf.dst.scrollTop };
      applySides();
      rebuild();
      scrollOf.src.scrollTop = tops.src;
      scrollOf.dst.scrollTop = tops.dst;
      lines();
    };
    const change = (fn) => { const old = links.map((l) => ({ ...l })); fn(); update(old); };

    const barControls = [];
    let spin = null;
    let swapBtn = null;
    const syncBar = () => {
      for (const c of barControls) c.disabled = busy;
      if (swapBtn) swapBtn.disabled = busy;
      if (spin) { spin.input.disabled = busy || mode !== 'offset'; spin.sync(); }
      syncAuto();
    };
    let autoBtn = null;
    let autoKeys;
    const linkKeys = (list) => list.map((l) => `${l.s}|${l.d}|${l.weak ? 1 : 0}`).sort().join(';');
    const autoResult = () => {
      if (autoKeys === undefined) {
        const keep = links;
        byType();
        autoKeys = links.length ? linkKeys(links) : null;
        links = keep;
      }
      return autoKeys;
    };
    const syncAuto = () => {
      if (!autoBtn) return;
      let why = '';
      if (!busy) {
        const res = autoResult();
        if (res === null) why = t('Keine eindeutige Zuordnung gefunden – Linien bitte von Hand ziehen');
        else if (res === linkKeys(links)) why = t('Die Vorschläge der Automatik sind schon gesetzt');
      }
      if (why) autoBtn.setAttribute('aria-disabled', 'true'); else autoBtn.removeAttribute('aria-disabled');
      autoBtn.title = why;
    };
    const focusBar = () => (barControls.find((c) => !c.disabled && c.getAttribute('aria-disabled') !== 'true') ?? cancel).focus();
    const btn = (icon, text, fn) => {
      const b = el('button', 'tool-btn', { type: 'button' }, el('span', `mdi mdi-${icon}`), el('span', '', { text }));
      b.addEventListener('click', fn);
      barControls.push(b);
      return b;
    };
    if (offsetStart != null) {
      spin = numberSpinner({ value: start, min: 0, commitDelay: 0, boxClass: 'link-map-start', ariaLabel: t('Ziel-KO, auf das die erste Quelle fällt') });
      const radio = (value, text) => {
        const r = el('input', '', { type: 'radio', name: 'link-map-mode', value });
        r.checked = mode === value;
        r.addEventListener('change', () => {
          mode = value;
          syncBar();
          change(() => { if (mode === 'offset') byOffset(); else byType(); });
          reveal();
        });
        barControls.push(r);
        return el('label', 'link-map-radio', {}, r, el('span', '', { text }));
      };
      const rOffset = radio('offset', t('Gleicher Abstand ab KO'));
      const rType = radio('type', t('Nach Datentyp und Funktion'));
      spin.input.addEventListener('input', () => {
        const n = parseNumber(spin.input.value);
        if (n === null || mode !== 'offset') return;
        start = n;
        change(byOffset);
        reveal();
      });
      const clear = btn('link-variant-off', t('Alle Zuordnungen lösen'), () => change(() => { links = []; }));
      frame.bar?.append(el('span', 'link-map-bar-label', { text: t('Zuordnen:') }), rOffset, spin.element, rType, el('span', 'link-map-bar-sep'), clear);
    } else {
      const auto = btn('auto-fix', t('Automatisch zuordnen'), () => { if (auto.getAttribute('aria-disabled') === 'true') return; change(byType); reveal(); });
      autoBtn = auto;
      const clear = btn('link-variant-off', t('Alle Zuordnungen lösen'), () => change(() => { links = []; }));
      frame.bar?.append(auto, el('span', 'link-map-bar-sep'), clear);
    }
    syncBar();

    const GROUP_CLS = { main: 'is-ga-main', range: 'is-ga-main', middle: 'is-ga-middle', ga: 'is-ga' };
    const headEl = (h) => el('h3', '', {},
      h.kind === 'device' ? deviceIconEl() : el('span', `mdi mdi-view-grid-outline ${GROUP_CLS[h.level] ?? 'is-ga-root'}`, { 'aria-hidden': 'true' }),
      el('span', 'link-map-head-text', { text: h.text, title: h.text }),
      ...(h.note ? [el('small', '', { text: h.note, title: h.note })] : []));
    const headOf = { src: headEl(heads.src), dst: headEl(heads.dst) };
    const head = el('div', 'link-map-head', {}, headOf.src, el('span'), headOf.dst);
    const scrollOf = { src: el('div', 'link-map-scroll is-src is-left'), dst: el('div', 'link-map-scroll is-dst is-right') };
    for (const sc of Object.values(scrollOf)) sc.setAttribute(NO_DRAG_AUTOSCROLL, '');
    const grid = el('div', 'link-map-grid');
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'link-map-lines');
    svg.setAttribute('aria-hidden', 'true');
    const lineGroup = document.createElementNS(SVG_NS, 'g');
    const clipId = `link-map-clip-${Math.random().toString(36).slice(2)}`;
    const clipPath = document.createElementNS(SVG_NS, 'clipPath');
    clipPath.setAttribute('id', clipId);
    const clipRect = document.createElementNS(SVG_NS, 'rect');
    clipPath.append(clipRect);
    const defs = document.createElementNS(SVG_NS, 'defs');
    defs.append(clipPath);
    lineGroup.setAttribute('clip-path', `url(#${clipId})`);
    svg.append(defs, lineGroup);
    const hitSvg = document.createElementNS(SVG_NS, 'svg');
    hitSvg.setAttribute('class', 'link-map-hits');
    hitSvg.setAttribute('aria-hidden', 'true');
    const hitGroup = document.createElementNS(SVG_NS, 'g');
    hitGroup.setAttribute('clip-path', `url(#${clipId})`);
    hitSvg.append(hitGroup);
    scrollOf.src.setAttribute(OVERLAY_SCROLLBAR_LEFT, '');
    scrollOf.src.append(buildTable('src', sources, heads.src.text));
    scrollOf.dst.append(buildTable('dst', targets, heads.dst.text));
    swapBtn = el('button', 'icon-btn link-map-swap', { type: 'button' }, el('span', 'mdi mdi-swap-horizontal'));
    setTip(swapBtn, () => ({ title: t('Seiten tauschen') }), { label: t('Seiten tauschen') });
    swapBtn.addEventListener('click', swapSides);
    const midCol = el('div', 'link-map-swap-col', {}, swapBtn);
    grid.append(scrollOf.src, midCol, scrollOf.dst, svg, hitSvg);
    const legend = el('div', 'link-map-legend', {},
      el('span', '', {}, el('i', 'link-map-sw'), fitText.ok),
      el('span', '', {}, el('i', 'link-map-sw is-warn'), fitText.warn),
      el('span', '', {}, el('i', 'link-map-sw is-unsure'), t('unsicherer Vorschlag')),
      el('span', '', {}, el('span', 'mdi mdi-close-circle-outline'), fitText.bad));
    let moveBox = null;
    const opts = MOVE_OPTION && canMove ? (() => {
      moveBox = el('input', 'form-check', { type: 'checkbox' });
      return el('div', 'link-map-opts', {}, el('label', 'link-map-check', {}, moveBox, el('span', '', { text: t('Gruppenadressen an der Quelle entfernen (verschieben statt kopieren)') })));
    })() : null;
    frame.body.append(head, grid, legend, ...(opts ? [opts] : []));

    const ok = el('button', 'msg-btn is-primary', { type: 'button', text: t('Übernehmen') });
    const cancel = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Abbrechen') });
    frame.setButtons([ok, cancel]);
    const result = () => ({
      pairs: [...links].sort((x, y) => srcIndex.get(x.s) - srcIndex.get(y.s) || dstIndex.get(x.d) - dstIndex.get(y.d)).map((l) => ({ source: l.s, target: l.d })),
      move: !!moveBox?.checked,
    });
    const setBusy = (on) => {
      busy = on;
      frame.setLocked(on);
      cancel.disabled = on;
      if (moveBox) moveBox.disabled = on;
      syncOk();
      syncBar();
    };
    ok.addEventListener('click', async () => {
      if (ok.disabled || busy || closed) return;
      const res = result();
      if (!onApply) { done(res); return; }
      setBusy(true);
      let accepted = false;
      try {
        accepted = (await onApply(res)) === true;
      } catch (err) {
        if (typeof reportError === 'function') reportError(err);
      }
      if (closed) return;
      if (accepted) { done(res); return; }
      setBusy(false);
      focusBar();
    });
    cancel.addEventListener('click', () => { if (!busy) done(null); });

    const curve = (x1, y1, x2, y2) => {
      const h = Math.abs(x2 - x1) / 2;
      const sx = x2 >= x1 ? 1 : -1;
      return `M${x1},${y1} C${x1 + sx * h},${y1} ${x2 - sx * h},${y2} ${x2},${y2}`;
    };
    const view = (side) => {
      const sc = scrollOf[side];
      const r = sc.getBoundingClientRect();
      const th = sc.querySelector('th');
      return viewOf(r.top, sc.clientTop, sc.clientHeight, th ? th.getBoundingClientRect().height : 0);
    };
    const endpoint = (ref, g, views) => {
      const r = ref.anchor.getBoundingClientRect();
      const v = views[ref.side];
      const y = r.top + r.height / 2;
      const cy = clampY(y, v);
      return { x: Math.round((isLeft(ref.side) ? r.right : r.left) - g.left), y: Math.round(cy - g.top), realY: Math.round(y - g.top), dir: cy === y ? null : y < cy ? 'up' : 'down', side: ref.side };
    };
    const linkId = (l) => `${srcIndex.get(l.s)}-${dstIndex.get(l.d)}`;
    const hot = new Set();
    let hoverState = null;
    function applyHot(afterRedraw = false) {
      const live = new Set(links.map(linkId));
      for (const id of [...hot]) if (!live.has(id)) hot.delete(id);
      if (afterRedraw && hot.size && hoverState && typeof document.elementFromPoint === 'function') {
        const at = document.elementFromPoint(hoverState.x, hoverState.y);
        const still = hoverState.kind === 'line' ? at?.classList?.contains('link-map-hit') && hot.has(at.dataset.link) : !!at?.closest?.('tr') && at.closest('tr') === hoverState.tr;
        if (!still) { hot.clear(); hoverState = null; }
      }
      if (!hot.size) hoverState = null;
      for (const p of [...lineGroup.children]) {
        const on = hot.has(p.dataset.link);
        p.classList.toggle('is-hot', on);
        if (on) lineGroup.append(p);
      }
      for (const side of ['src', 'dst']) for (const r of refs[side].values()) { r.tr.classList.remove('is-hot'); r.anchor?.classList.remove('is-hot'); }
      for (const l of links) {
        if (!hot.has(linkId(l))) continue;
        for (const r of [refs.src.get(l.s), refs.dst.get(l.d)]) { r?.tr.classList.add('is-hot'); r?.anchor?.classList.add('is-hot'); }
      }
    }
    const setHot = (ids, state) => {
      if (drag || busy) return;
      hot.clear();
      for (const id of ids) hot.add(id);
      hoverState = state;
      applyHot();
    };
    const clearHot = () => { if (!hot.size && !hoverState) return; hot.clear(); hoverState = null; applyHot(); };
    const confirmLinks = (pred) => { if (!busy) change(() => { for (const l of links) if (pred(l)) l.weak = false; }); };
    const removeLink = (id) => { if (!busy) change(() => { links = links.filter((l) => linkId(l) !== id); }); };
    function lines() {
      if (closed) return;
      const g = grid.getBoundingClientRect();
      const views = { src: view('src'), dst: view('dst') };
      const out = [];
      const hits = [];
      for (const { s: sk, d: dk, weak } of links) {
        const ra = refs.src.get(sk);
        const rb = refs.dst.get(dk);
        if (!ra?.anchor || !rb?.anchor) continue;
        const e = [endpoint(ra, g, views), endpoint(rb, g, views)];
        if (e[0].dir && e[0].dir === e[1].dir) continue;
        const cls = `is-${fitClass(mapFit(srcItems.get(sk), dstItems.get(dk)))}${weak ? ' is-unsure' : ''}`;
        const id = linkId({ s: sk, d: dk });
        const d = curve(e[0].x, e[0].realY, e[1].x, e[1].realY);
        out.push([d, `${cls}${e[0].dir || e[1].dir ? ' is-clipped' : ''}`, id]);
        hits.push([d, id]);
      }
      const clipTop = Math.round(Math.max(views.src.top, views.dst.top) - g.top);
      const clipBottom = Math.round(Math.min(views.src.bottom, views.dst.bottom) - g.top);
      clipRect.setAttribute('x', '0');
      clipRect.setAttribute('y', String(clipTop));
      clipRect.setAttribute('width', String(Math.max(0, g.width)));
      clipRect.setAttribute('height', String(Math.max(0, clipBottom - clipTop)));
      const paths = lineGroup.children;
      while (paths.length > out.length) lineGroup.lastChild.remove();
      out.forEach(([d, cls, id], i) => {
        let p = paths[i];
        if (!p) { p = document.createElementNS(SVG_NS, 'path'); lineGroup.append(p); }
        p.setAttribute('d', d);
        p.setAttribute('class', cls);
        p.dataset.link = id;
      });
      const hp = hitGroup.children;
      while (hp.length > hits.length) hitGroup.lastChild.remove();
      hits.forEach(([d, id], i) => {
        let p = hp[i];
        if (!p) { p = document.createElementNS(SVG_NS, 'path'); p.setAttribute('class', 'link-map-hit'); hitGroup.append(p); }
        p.setAttribute('d', d);
        p.dataset.link = id;
      });
      applyHot(true);
      drawDrag();
    }
    let frameId = 0;
    const schedule = () => {
      if (closed || frameId) return;
      if (typeof requestAnimationFrame !== 'function') { lines(); return; }
      frameId = requestAnimationFrame(() => { frameId = 0; lines(); });
    };
    for (const sc of Object.values(scrollOf)) sc.addEventListener('scroll', schedule, { passive: true });
    const reveal = () => {
      const used = new Set(links.map((l) => l.d));
      const first = [...refs.dst.values()].find((r) => used.has(r.item.key));
      if (!first) return;
      const r = first.tr.getBoundingClientRect();
      const v = view('dst');
      if (r.top >= v.top && r.bottom <= v.bottom) return;
      scrollOf.dst.scrollTop += r.top - v.top - 2 * r.height;
      lines();
    };

    const ghost = el('div', 'link-map-ghost');
    frame.body.append(ghost);
    ghostEl = ghost;
    let drag = null;
    let hover = null;
    const pairOf = (ref) => (drag.ref.side === 'src' ? [drag.ref.item, ref.item] : [ref.item, drag.ref.item]);
    const rowOf = (e) => { const tr = e.target?.closest?.('tr'); return tr ? refOf.get(tr) : undefined; };
    const unhover = () => { hover?.classList.remove('is-drop-target'); hover = null; };
    const mark = (on) => {
      grid.classList.toggle('is-dragging', on);
      for (const side of ['src', 'dst']) {
        for (const ref of refs[side].values()) {
          ref.tr.classList.remove('is-ok', 'is-warn', 'is-bad', 'is-drop-target');
          if (on && drag && ref.side !== drag.ref.side && !ref.item.empty) ref.tr.classList.add(`is-${fitClass(mapFit(...pairOf(ref)))}`);
        }
      }
    };
    function drawDrag() {
      if (!drag?.pointer) return;
      const g = grid.getBoundingClientRect();
      const a = endpoint(drag.ref, g, { src: view('src'), dst: view('dst') });
      const px = Math.round(drag.pointer.x - g.left);
      const py = Math.round(drag.pointer.y - g.top);
      drag.path.setAttribute('d', curve(a.x, a.y, px, py));
      if (!drag.end) { drag.end = document.createElementNS(SVG_NS, 'rect'); drag.end.setAttribute('class', 'is-drag-end'); drag.end.setAttribute('width', '9'); drag.end.setAttribute('height', '9'); svg.append(drag.end); }
      drag.end.setAttribute('x', String(px - 4.5));
      drag.end.setAttribute('y', String(py - 4.5));
    }
    const EDGE = DRAG_EDGE;
    const STEP = DRAG_STEP;
    const autoScroll = () => {
      if (!drag) return;
      const p = drag.pointer;
      if (p) {
        let scrolled = false;
        for (const side of ['src', 'dst']) {
          const sc = scrollOf[side];
          const r = sc.getBoundingClientRect();
          if (p.x < r.left || p.x > r.right || p.y < r.top || p.y > r.bottom) continue;
          const dir = scrollDir(p.y, view(side), EDGE);
          if (dir) { sc.scrollTop += Math.sign(dir) * Math.ceil(Math.abs(dir) * STEP); scrolled = true; }
        }
        if (scrolled) drawDrag();
      }
      if (typeof requestAnimationFrame === 'function') drag.raf = requestAnimationFrame(autoScroll);
    };
    function endDrag() {
      if (!drag) return;
      if (drag.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(drag.raf);
      drag.path.remove();
      drag.end?.remove();
      drag.ref.anchor?.classList.remove('is-grabbed');
      mark(false);
      hover = null;
      drag = null;
    }
    grid.addEventListener('dragstart', (e) => {
      endDrag();
      clearHot();
      const ref = rowOf(e);
      if (busy || !ref || ref.item.empty || !e.dataTransfer) { e.preventDefault(); return; }
      e.dataTransfer.effectAllowed = LINK_ALLOWED;
      e.dataTransfer.setData('text/plain', String(ref.item.key));
      e.dataTransfer.setDragImage?.(ghost, 0, 0);
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('class', 'is-drag');
      svg.append(path);
      drag = { ref, path, end: null, pointer: null, raf: 0 };
      ref.anchor?.classList.add('is-grabbed');
      mark(true);
      autoScroll();
    });
    grid.addEventListener('dragend', endDrag);
    grid.addEventListener('dragover', (e) => {
      if (!drag) return;
      drag.pointer = { x: e.clientX, y: e.clientY };
      drawDrag();
      const ref = rowOf(e);
      const valid = ref && ref.side !== drag.ref.side && !ref.item.empty && mapFit(...pairOf(ref)) !== 'bad';
      if (hover && hover !== ref?.tr) unhover();
      if (!valid) { if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'; return; }
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = linkEffect();
      ref.tr.classList.add('is-drop-target');
      hover = ref.tr;
    });
    grid.addEventListener('drop', (e) => {
      if (!drag) return;
      const ref = rowOf(e);
      if (!ref || ref.side === drag.ref.side || ref.item.empty) return;
      const [s, d] = pairOf(ref);
      if (mapFit(s, d) === 'bad') return;
      e.preventDefault();
      endDrag();
      change(() => connect(s, d));
    });
    grid.addEventListener('contextmenu', (e) => {
      const hit = e.target?.closest?.('.link-map-hit');
      if (hit) {
        e.preventDefault();
        const id = hit.dataset.link;
        const weak = links.some((l) => linkId(l) === id && l.weak);
        rowMenu.open([{ action: 'confirm', icon: 'check', label: t('Vorschlag bestätigen'), disabled: busy || !weak }, { action: 'unlink', icon: 'link-off', label: t('Zuordnung lösen'), disabled: busy, gesture: 'dblclick' }], e.clientX, e.clientY,
          (a) => (a === 'confirm' ? confirmLinks((l) => linkId(l) === id) : removeLink(id)), { target: e.target });
        return;
      }
      const tr = e.target?.closest?.('tbody tr');
      const ref = tr ? refOf.get(tr) : undefined;
      if (!e.target?.closest?.('thead')) e.preventDefault();
      if (!ref) return;
      const mapped = links.some((l) => l[ref.side === 'src' ? 's' : 'd'] === ref.item.key);
      const mine = (l) => l[ref.side === 'src' ? 's' : 'd'] === ref.item.key;
      const weak = links.some((l) => mine(l) && l.weak);
      rowMenu.open([{ action: 'confirm', icon: 'check', label: t('Vorschlag bestätigen'), disabled: busy || !weak }, { action: 'unlink', icon: 'link-off', label: t('Zuordnung lösen'), disabled: busy || !mapped, gesture: 'dblclick' }], e.clientX, e.clientY,
        (a) => { if (a === 'confirm') confirmLinks(mine); else if (!busy) change(() => unlink(ref.side, ref.item.key)); }, { target: e.target });
    });
    grid.addEventListener('dblclick', (e) => {
      const ref = rowOf(e);
      if (busy || !ref) return;
      if (links.some((l) => l[ref.side === 'src' ? 's' : 'd'] === ref.item.key)) change(() => unlink(ref.side, ref.item.key));
    });

    hitSvg.addEventListener('pointerover', (e) => {
      const p = e.target?.closest?.('.link-map-hit');
      if (p) setHot([p.dataset.link], { kind: 'line', x: e.clientX, y: e.clientY });
    });
    hitSvg.addEventListener('pointerout', (e) => {
      if (e.target?.closest?.('.link-map-hit') && !e.relatedTarget?.closest?.('.link-map-hit')) clearHot();
    });
    hitSvg.addEventListener('dblclick', (e) => {
      const p = e.target?.closest?.('.link-map-hit');
      if (p) removeLink(p.dataset.link);
    });
    grid.addEventListener('pointerover', (e) => {
      const tr = e.target?.closest?.('tbody tr');
      if (!tr) return;
      const ref = refOf.get(tr);
      const ids = ref ? links.filter((l) => l[ref.side === 'src' ? 's' : 'd'] === ref.item.key).map(linkId) : [];
      if (ids.length) setHot(ids, { kind: 'row', tr, x: e.clientX, y: e.clientY }); else clearHot();
    });
    grid.addEventListener('pointerout', (e) => {
      const tr = e.target?.closest?.('tbody tr');
      if (tr && hoverState?.kind === 'row' && hoverState.tr === tr && !tr.contains(e.relatedTarget)) clearHot();
    });
    grid.addEventListener('pointermove', (e) => { if (hoverState) { hoverState.x = e.clientX; hoverState.y = e.clientY; } });
    grid.addEventListener('pointerleave', clearHot);

    if (mode === 'offset') byOffset(); else byType();
    frame.open(host ?? document.body);
    update(null);
    reveal();
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(lines);
      observer.observe(grid);
    }
    focusBar();
  });
}
