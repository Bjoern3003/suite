import { el } from '../../../../../shared/ui/dom.js';
import { N_ } from '../../../../../shared/core/i18n.js';
import { t } from '../../../../../shared/ui/i18n.js';
import { deviceBusyText } from '../../../../../shared/ui/device-busy-note.js';
import { createPixelImage } from '../../../../../shared/ui/pixel-image.js';
import { createSegmentSwitch } from '../../../../../shared/ui/segment-switch.js';
import { createContextMenu } from '../../../../../shared/ui/context-menu.js';
import { createToolbarFit } from '../../../../../shared/ui/toolbar-fit.js';
import { createToolMenu } from '../../../../../shared/ui/tool-menu.js';
import { createTableSelection } from '../../../../../shared/ui/table-select.js';
import { isDeleteKey, mod } from '../../../../../shared/ui/keys.js';
import { SIZE, toGray } from '../../../../core/symbol-format.js';
import { loadLibrary } from '../library.js';
import { loadState } from '../store.js';
import { paOfDevice } from '../../../../core/symbol-names.js';
import { createController, errorText } from './controller.js';
import { openSymbolDialog, openZipDialog } from './dialog.js';
import { createUsedView } from './used.js';

const BADGE_ICONS = { 1: 'alpha-a-circle-outline', 2: 'alpha-b-circle-outline', standard: 'alpha-v-circle-outline', user: 'account-circle-outline' };
const TILE_BADGES = { 1: 'A', 2: 'B', standard: 'V', user: '' };
const SPECIAL_HINT = N_('Sondersymbol: Vorlage A oder B, invertieren möglich (vom Hersteller nicht vorgesehen, Anzeige am Gerät ungeprüft). Ein eigenes Bild kommt nur aus dem Gerät.');
const TILE_MIN = 116;

export function mountSymbols(host, context, spec) {
  let alive = true;
  let state = null;
  let lib = null;
  let ctl = null;
  let offShared = null;
  let offContext = null;
  let sentStale = false;
  const offTask = context.serverTask?.onEnd('symbols-write', () => { if (ctl) ctl.reloadSent(); else sentStale = true; }) ?? null;
  let used = null;
  let tab = 'all';
  const tiles = [];
  const images = [];
  const ctxMenu = createContextMenu();
  const toolMenu = createToolMenu();
  const generations = spec.generations ?? null;
  const showUsed = !!spec.usedTab?.available(context.device.application);
  const functional = spec.functional?.length ?? 0;

  const deviceBusy = () => context.device.busy?.() ?? null;
  const locked = () => !!ctl?.state.busy || !!deviceBusy();
  const busyNote = (node, note) => { if (note) { node.title = note; node.dataset.busyNote = '1'; } else if (node.dataset.busyNote) { node.removeAttribute('title'); delete node.dataset.busyNote; } };
  const root = el('div', 'sym-view');
  host.append(root);

  const tool = (icon, label, { menu = false, separated = false, drop = false, prio = 0 } = {}) => {
    const text = drop ? null : el('span', 'tool-btn-text', { text: label });
    const b = el('button', `tool-btn sym-tool${menu ? ' tool-btn-menu' : ''}${drop ? ' sym-drop' : ''}${separated ? ' is-separated' : ''}`, { type: 'button', 'aria-label': label, 'data-fit-prio': String(prio), ...(drop ? { title: label } : {}), ...(menu || drop ? { 'aria-haspopup': 'menu', 'aria-expanded': 'false' } : {}) },
      ...(icon ? [el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' })] : []), ...(text ? [text] : []), ...(menu || drop ? [el('span', 'mdi mdi-chevron-down tool-btn-menu-chevron', { 'aria-hidden': 'true' })] : []));
    return b;
  };
  const relabel = (b, label, count) => {
    b.setAttribute('aria-label', label);
    const tx = b.querySelector('.tool-btn-text'); if (tx) tx.textContent = label;
    let bd = b.querySelector('.tab-badge');
    if (count) { if (!bd) { bd = el('span', 'tab-badge', { 'aria-hidden': 'true' }); b.append(bd); } bd.textContent = String(count); } else bd?.remove();
  };
  const bar = el('div', 'sym-bar');
  const tabs = showUsed ? createSegmentSwitch(null, {
    ariaLabel: t('Ansicht'), value: 'all',
    segments: [{ value: 'all', label: t('Symbole'), icon: 'image-multiple-outline' }, { value: 'used', label: t('Verwendete Symbole'), icon: 'playlist-check' }],
    onChange: (v) => showTab(v),
  }) : null;
  const defaultsBtn = tool('restore', generations ? t('Vorlage laden') : t('Standard laden'), { menu: !!generations, separated: showUsed, prio: 1 });
  const libraryBtn = tool('folder-zip-outline', t('Bibliothek'), { menu: true, prio: 2 });
  const downloadText = (n) => (n === 1 ? t('Symbol herunterladen') : t('Symbole herunterladen'));
  const uploadText = (n) => (n === 1 ? t('Symbol hochladen') : t('Symbole hochladen'));
  const loadBtn = tool('download', downloadText(0), { prio: 3 });
  const writeBtn = tool('upload', uploadText(0), { prio: 4 });
  const allBtn = tool(null, t('Weitere Übertragungsarten'), { drop: true });
  bar.append(...(tabs ? [tabs.element] : []), defaultsBtn, libraryBtn, loadBtn, writeBtn, allBtn);

  const scroll = el('div', 'sym-scroll');
  const pageAll = el('div', 'sym-page');
  const message = el('p', 'settings-hint sym-message');
  const grids = [];
  const section = (label, from, to) => {
    const grid = el('div', 'sym-grid', { role: 'group', 'aria-label': label });
    grids.push(grid);
    return el('section', 'sym-sec', {}, el('div', 'sym-sec-head', {}, el('span', '', { text: label }), el('small', '', { text: t('Plätze {from}–{to}', { from, to }) })), grid);
  };
  const groups = [];
  if (functional) groups.push({ label: t('Funktionsgebunden'), from: 0, to: functional - 1 });
  groups.push({ label: t('Normale Symbole'), from: functional, to: spec.count - 1 });
  const sections = groups.map((g) => section(g.label, g.from + 1, g.to + 1));
  pageAll.append(...sections);
  const pageUsed = el('div', 'sym-page', { hidden: '' });
  scroll.append(message, pageAll, pageUsed);
  root.append(bar, scroll);
  const barFit = createToolbarFit(bar, { room: () => bar.clientWidth });

  function buildTiles() {
    groups.forEach((g, gi) => {
      for (let n = g.from; n <= g.to; n++) {
        const head = el('span', 'sym-tile-head', { text: t('{n}. Symbol', { n: n + 1 }) });
        const dot = el('span', 'sym-tile-dot', { 'aria-hidden': 'true', hidden: '' });
        const badge = el('span', 'sym-tile-badge', { role: 'img' });
        const marks = el('span', 'sym-tile-marks', {}, dot, badge);
        const img = createPixelImage(null, { width: SIZE, height: SIZE, gray: null, mode: 'grow', size: 64, label: '' });
        images.push(img);
        const pic = el('span', 'sym-tile-pic', {}, img.element);
        const caption = n < functional ? t(spec.functional[n]) : '';
        const name = caption ? el('span', 'sym-tile-name', { text: caption }) : null;
        const node = el('div', 'sym-tile', { role: 'button', tabindex: '-1', 'data-slot': String(n), 'aria-pressed': 'false', 'aria-label': [caption, String(n + 1)].filter(Boolean).join(' ') },
          el('span', 'sym-tile-bar', {}, head, marks), pic, ...(name ? [name] : []));
        grids[gi].append(node);
        tiles.push({ slot: n, node, img, dot, badge, shown: '' });
      }
    });
  }
  function measure() {
    if (!alive) return;
    const w = (n) => n?.getBoundingClientRect().width ?? 0;
    let need = TILE_MIN;
    for (const { node } of tiles) {
      const head = node.querySelector('.sym-tile-head');
      const marks = node.querySelector('.sym-tile-marks');
      const name = node.querySelector('.sym-tile-name');
      const pic = node.querySelector('.sym-tile-pic');
      need = Math.max(need, Math.ceil(Math.max(w(head) + (w(marks) ? w(marks) + 8 : 0) + 12, w(name) + 16, 82, w(pic) + 16)) + 2);
    }
    for (const g of root.querySelectorAll('.sym-grid')) g.style.gridTemplateColumns = `repeat(auto-fill, ${need}px)`;
  }
  let measureQueued = false;
  const queueMeasure = () => { if (measureQueued) return; measureQueued = true; queueMicrotask(() => { measureQueued = false; measure(); }); };

  const badgeOf = (kind) => (kind === 'user' ? 'user' : generations ? kind : 'standard');
  const badgeText = (b) => ({ 1: t('Vorlage A'), 2: t('Vorlage B'), standard: t('Vorlage'), user: t('Eigenes Symbol') })[b];
  function drawTiles() {
    for (const c of tiles) {
      const n = c.slot;
      const data = ctl.dataOf(n);
      const key = `${data[512]}:${data[513]}`;
      if (c.shown !== key) { c.shown = key; c.img.update({ gray: toGray(data) }); }
      const badge = badgeOf(ctl.kindOf(n));
      c.badge.textContent = TILE_BADGES[badge];
      c.badge.classList.toggle('mdi', badge === 'user');
      c.badge.classList.toggle('mdi-account-circle-outline', badge === 'user');
      c.badge.setAttribute('aria-label', badgeText(badge));
      const dirty = ctl.isDirty(n);
      c.dot.hidden = !dirty;
      c.node.dataset.state = dirty ? 'differs' : 'standard';
      if (locked()) c.node.setAttribute('aria-disabled', 'true'); else c.node.removeAttribute('aria-disabled');
      busyNote(c.node, deviceBusyText(deviceBusy()));
    }
    queueMeasure();
  }

  const slotsAll = () => tiles.map((c) => c.slot);
  const nodeOf = (n) => tiles[n]?.node;
  const selection = createTableSelection(scroll, {
    attr: 'data-slot', parseId: Number, rowSel: '.sym-tile', keys: false, order: slotsAll,
    paint: (set) => { for (const c of tiles) { const on = set.has(c.slot); c.node.classList.toggle('is-selected', on); c.node.setAttribute('aria-pressed', on ? 'true' : 'false'); } },
    onChange: () => { syncTabStop(); syncBar(); },
    onOpen: (n) => { selection.only(n); openFor(n); },
    onContextMenu: (n, e) => {
      e.preventDefault();
      if (e.clientX || e.clientY) { openMenu(n, e.clientX, e.clientY); return; }
      const r = nodeOf(n).getBoundingClientRect();
      openMenu(n, Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
    },
  });
  let focusSlot = 0;
  function syncTabStop() {
    for (const c of tiles) c.node.tabIndex = c.slot === focusSlot ? 0 : -1;
  }
  scroll.addEventListener('focusin', (e) => { const n = e.target?.closest?.('.sym-tile'); if (n) { focusSlot = Number(n.dataset.slot); syncTabStop(); } });
  scroll.addEventListener('click', (e) => { if (!e.target.closest?.('.sym-tile, .sym-used')) selection.clear(); });
  const focusTile = (n) => { focusSlot = n; syncTabStop(); nodeOf(n)?.focus({ preventScroll: false }); };

  function neighbour(from, key) {
    const list = tiles;
    const i = list.findIndex((c) => c.slot === from);
    if (key === 'Home') return list[0].slot;
    if (key === 'End') return list.at(-1).slot;
    if (key === 'ArrowLeft') return list[Math.max(0, i - 1)].slot;
    if (key === 'ArrowRight') return list[Math.min(list.length - 1, i + 1)].slot;
    const r = list[i].node.getBoundingClientRect();
    const down = key === 'ArrowDown';
    let best = null;
    let rowY = null;
    for (const c of down ? list.slice(i + 1) : list.slice(0, i).reverse()) {
      const q = c.node.getBoundingClientRect();
      if (Math.abs(q.top - r.top) < 2) continue;
      if (rowY === null) rowY = q.top; else if (Math.abs(q.top - rowY) > 2) break;
      const d = Math.abs(q.left - r.left);
      if (!best || d < best.d) best = { d, slot: c.slot };
    }
    return best ? best.slot : from;
  }
  scroll.addEventListener('keydown', (e) => {
    const node = e.target?.closest?.('.sym-tile');
    if (!node || e.altKey) return;
    const n = Number(node.dataset.slot);
    const k = e.key;
    if (mod(e) && !e.shiftKey && k.toLowerCase() === 'a') { e.preventDefault(); selection.selectAll(node); return; }
    if (k === 'Escape') { if (selection.count()) { e.preventDefault(); e.stopPropagation(); selection.clear(); } return; }
    if (k === 'Enter' && !e.shiftKey && !mod(e)) { e.preventDefault(); if (selection.count() === 1) openFor(selection.ids()[0]); return; }
    if (k === ' ') { e.preventDefault(); selection.click(n, e); return; }
    if (isDeleteKey(e)) { e.preventDefault(); const t0 = targetsFor(n); resetTargets(t0); return; }
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(k)) {
      e.preventDefault();
      const to = neighbour(n, k);
      const onlyFocus = mod(e);
      if (onlyFocus) { focusTile(to); return; }
      selection.moveTo(to, { shift: e.shiftKey });
      focusTile(to);
    }
  });

  const sourcesFor = () => (generations ? [1, 2].map((g) => ({ value: String(g), label: g === 1 ? t('Vorlage A') : t('Vorlage B'), icon: BADGE_ICONS[g] })) : [{ value: 'standard', label: t('Vorlage'), icon: BADGE_ICONS.standard }]);
  async function openFor(n, { source = null, inverted = false } = {}) {
    if (!ctl || locked()) return;
    const sp = ctl.isSpecial(n);
    const kind = ctl.kindOf(n);
    const k = kind;
    const val = (v) => (generations ? String(v) : 'standard');
    const initial = k === 'user' ? 'file' : val(k);
    const r = await openSymbolDialog({
      title: t('Symbol {n} ändern', { n: ctl.number(n) }), sources: sourcesFor(), withFile: !sp || kind === 'user', initial, source: source ? val(source) : initial, preset: !!source, inverted,
      hint: sp ? t(SPECIAL_HINT) : '', symbolOf: (v) => ctl.standard(n, generations ? Number(v) : 1), current: ctl.dataOf(n),
    });
    if (!r || !alive) return;
    if (r.source !== 'file' && !r.inverted) await ctl.useStandard(n, generations ? Number(r.source) : 1);
    else await ctl.changeSymbol(n, r.data);
    afterAction(n);
  }

  const targetsFor = (n) => { const ids = selection.ids(); return ids.includes(n) ? ids : [n]; };
  function resetTargets(list) {
    if (!ctl || locked() || !list.length) return;
    if (list.length === 1) { if (ctl.isOwn(list[0])) openFor(list[0], { source: ctl.generation }); } else ctl.resetMany(list).then(() => afterAction());
  }
  function openMenu(n, x, y) {
    if (!ctl) return;
    const targets = targetsFor(n);
    const free = !locked() && targets.length > 0;
    const one = targets.length === 1;
    const items = [
      { action: 'open', icon: 'image-edit-outline', label: t('Öffnen…'), disabled: !(free && one) },
      { action: 'invert', icon: 'invert-colors', label: t('Invertieren'), disabled: !free },
      { action: 'reset', icon: 'restore', label: t('Auf Standard zurücksetzen'), disabled: !free || !targets.some((x0) => ctl.kindOf(x0) !== ctl.generation), shortcut: 'delete' },
      { separator: true },
      { action: 'export', icon: 'file-export-outline', label: t('Bild exportieren…'), disabled: locked() || !one },
      ...(generations ? [{ icon: 'restore', label: t('Aus Vorlage laden'), items: [1, 2].map((g) => ({ action: `set${g}`, icon: BADGE_ICONS[g], label: g === 1 ? t('Vorlage A') : t('Vorlage B'), disabled: !free })) }] : []),
      { separator: true },
      { action: 'writeSel', icon: 'upload', label: uploadText(targets.length), disabled: !free },
      { action: 'loadSel', icon: 'download', label: downloadText(targets.length), disabled: !free },
    ];
    ctxMenu.open(items, x, y, async (a) => {
      if (a === 'open') openFor(targets[0]);
      else if (a === 'invert') { if (one) await openFor(targets[0], { inverted: true }); else await ctl.invertMany(targets); }
      else if (a === 'reset') await resetTargets(targets);
      else if (a === 'export') await ctl.exportSymbol(targets[0]);
      else if (a === 'set1' || a === 'set2') { const g = a === 'set1' ? 1 : 2; if (one) await openFor(targets[0], { source: g }); else await ctl.setStandardMany(targets, g); }
      else if (a === 'writeSel') await ctl.writeToDevice(targets);
      else if (a === 'loadSel') await ctl.loadFromDevice(targets);
      afterAction();
    }, { target: nodeOf(n) });
  }
  const picked = () => selection.ids();
  function syncBar() {
    if (!ctl) { for (const b of [defaultsBtn, libraryBtn, loadBtn, writeBtn, allBtn]) b.disabled = true; return; }
    const lock = locked();
    const note = deviceBusyText(deviceBusy());
    for (const b of [defaultsBtn, libraryBtn, loadBtn, writeBtn, allBtn]) busyNote(b, note);
    const sel = picked();
    defaultsBtn.disabled = lock;
    libraryBtn.disabled = lock;
    loadBtn.disabled = lock;
    relabel(loadBtn, downloadText(sel.length), sel.length);
    const dirty = ctl.dirtyList().length;
    writeBtn.disabled = lock || (!sel.length && !dirty);
    relabel(writeBtn, uploadText(sel.length), sel.length);
    allBtn.disabled = lock;
    tabs?.update({ disabled: lock });
  }
  function redraw() {
    if (!alive || !ctl) return;
    drawTiles();
    syncBar();
    used?.refresh();
  }
  function afterAction() {
    redraw();
    if (ctl) context.shared?.changed();
  }
  const openToolMenu = (btn, items, onPick) => {
    if (toolMenu.isOpen(btn)) { toolMenu.close(); return; }
    toolMenu.open({ items, anchor: btn, owner: btn, onPick });
  };
  defaultsBtn.addEventListener('click', async () => {
    if (!ctl) return;
    if (!generations) { await ctl.loadDefaults(); afterAction(); return; }
    openToolMenu(defaultsBtn, [1, 2].map((g) => ({ kind: String(g), label: g === 1 ? t('Vorlage A') : t('Vorlage B'), icon: BADGE_ICONS[g] })), async (kind) => { await ctl.loadDefaults(Number(kind)); afterAction(); });
  });
  libraryBtn.addEventListener('click', () => {
    if (!ctl) return;
    openToolMenu(libraryBtn, [{ kind: 'import', label: t('Importieren (Zip)'), icon: 'file-import-outline' }, { kind: 'export', label: t('Exportieren (Zip)'), icon: 'file-export-outline' }], async (kind) => {
      if (kind === 'export') { await ctl.exportZip(); return; }
      const bytes = await openZipDialog({ title: t('Symbolbibliothek') });
      if (bytes && alive) { await ctl.loadZip(bytes); afterAction(); }
    });
  });
  loadBtn.addEventListener('click', async () => { if (ctl) { await ctl.loadFromDevice(picked().length ? picked() : null); afterAction(); } });
  writeBtn.addEventListener('click', async () => { if (ctl) { await ctl.writeToDevice(picked().length ? picked() : ctl.dirtyList()); afterAction(); } });
  allBtn.addEventListener('click', () => {
    if (!ctl) return;
    openToolMenu(allBtn, [{ kind: 'all', label: t('Alle übertragen'), icon: 'upload' }], async () => { await ctl.writeToDevice(ctl.slots()); afterAction(); });
  });

  function showTab(next) {
    tab = next === 'used' && showUsed ? 'used' : 'all';
    pageAll.hidden = tab !== 'all';
    pageUsed.hidden = tab !== 'used';
    tabs?.update({ value: tab });
  }

  buildTiles();
  syncBar();
  message.textContent = t('Symbole werden gelesen …');
  (async () => {
    try {
      if (paOfDevice(context) === null) {
        if (alive) { message.textContent = t('Das Gerät hat keine physikalische Adresse. Symbole werden je Adresse im Projekt gespeichert.'); pageAll.hidden = true; pageUsed.hidden = true; }
        return;
      }
      state = await (context.shared?.state ? context.shared.state(() => loadState(context, spec)) : loadState(context, spec));
      lib = await loadLibrary(spec, context.device.application);
    } catch (e) {
      if (alive) { message.classList.add('is-error'); message.textContent = `${t('Die Symbole konnten nicht gelesen werden.')} ${errorText(e)}`; pageAll.hidden = true; }
      return;
    }
    if (!alive) return;
    message.hidden = true;
    ctl = createController({ context, spec, lib, state, onChange: afterAction });
    offShared = context.shared?.onChange(redraw) ?? null;
    offContext = context.onContextChange?.(() => redraw()) ?? null;
    if (sentStale) ctl.reloadSent();
    drawTiles();
    syncTabStop();
    syncBar();
    if (showUsed) {
      used = createUsedView({ context, spec, ctl });
      pageUsed.append(used.element);
      used.load();
    }
  })();

  const offNavState = context.nav?.state?.(() => { const s = selection.state(); return { tab, sel: { ids: s.ids, active: s.active, anchor: s.anchor } }; }) ?? null;
  const offNavRestore = context.nav?.onRestore?.((s) => {
    if (!alive || !s || typeof s !== 'object') return;
    showTab(s.tab);
    const own = new Set(slotsAll());
    const num = (x) => (Number.isInteger(x) && own.has(x) ? x : null);
    const ids = Array.isArray(s.sel?.ids) ? s.sel.ids.filter((x) => num(x) !== null) : [];
    selection.set({ ids, active: num(s.sel?.active), anchor: num(s.sel?.anchor) });
  }) ?? null;

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(queueMeasure) : null;
  ro?.observe(root);
  return {
    destroy() {
      barFit.destroy();
      alive = false;
      offShared?.();
      offContext?.();
      offTask?.();
      offNavState?.();
      offNavRestore?.();
      ro?.disconnect();
      selection.destroy();
      ctxMenu.destroy();
      toolMenu.destroy();
      used?.destroy();
      tabs?.destroy?.();
      for (const i of images.splice(0)) i.destroy();
      root.remove();
    },
  };
}
