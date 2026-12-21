import { mod, inField, formatShortcut } from './keys.js';
import { multiSelectTip } from './key-chips.js';
import { setTip } from './tooltip.js';
import { deviceLabel } from '../core/device-label.js';
import { $, el } from './dom.js';
import { createProjectWindow, PRODUCTS_PANEL, ADVANCED_PANEL } from './project-window.js';
import { createProjectBar } from './project-bar.js';
import { onRegionChange } from './region-mark.js';
import { isDeviceDrag, deviceDragIds, isComDrag, isGaDrag, isRangeDrag } from './topology-tree.js';
import { gaStyleOf } from '../core/group-addresses.js';
import { holdsProduct } from '../core/meta.js';
import { tunnelsOf } from '../core/tunnels.js';
import { secureLock } from './schema-lock.js';
import { addText as spaceAddText } from './project-buildings.js';
import { isFolderSel, isFolderKey, FOLDER_LOAD_KEY } from './project-search-folders.js';
import { canHoldDevices } from '../core/buildings.js';
import { lineDefaultName, ownLineName, findLine, findArea, findSegment, devicesInArea, deviceLine, deviceSegment, segmentLabel, segmentsOf, ownSegmentName, segmentDefaultName } from '../core/topology.js';
import { etsCaps } from '../core/schema-caps.js';
import { createSplitter, SPLITTER_PLACE } from './splitter.js';
import { t, tn } from './i18n.js';
import { DEVICE_ICON } from './device-icon.js';
import { slotName, slotIconProps } from './tunnel-slot.js';
import { tunnelSecure } from '../core/tunnel-security.js';
import { projectBackboneSecure } from '../core/backbone-security.js';
import { BUILDING_SELS, groupHead, extViewOf, panelsOf, isDevSel, lineIcon, lineIconFor, deviceIconFor, lineKind, rootOf, segmentIcon, topoLabel } from './project-kit.js';

const EDIT_CALLBACKS = ['onDeviceDelete', 'onDevicesDelete', 'onTableDrop', 'onGaDrop', 'onGaMapDrop', 'onGaDpt', 'onAssocUnlink', 'onAssocSend', 'onAssocCut', 'onAssocCopy', 'onBusifDrop', 'onBusifUnlink', 'onCatalogDrop', 'onRemoveEntry', 'onRemoveEntries', 'onCleanup'];
const stripEdit = (nodes) => nodes.map(({ drop: _a, drag: _b, dragSpace: _c, dropSpace: _d, dragGa: _e, dropCom: _f, refuse: _g, dragFunc: _h, dropFunc: _i, dropGa: _j, dropDevice: _k, dropKo: _l, dragCom: _m, dragRange: _n, dropRange: _o, dragTunnel: _p, mapGroup: _q, ...n }) => ({ ...n, ...(n.kids && { kids: stripEdit(n.kids) }) }));

export function createProjectRender(sh) {
  const { ctx, linkDrag, P, RO, setStatus } = sh;
  const { appSecureOf, B, deviceRow, devicesOf, F, G, inGroups, pageNodes, redrawLeadDevice, refFor, refNodes, SF, tradeNames, treeNodes, warmKos, withKoMemo } = sh;
  const { hashOf, selKey, selOfHash, stampFor, writeHash } = sh;
  const { act, applySel, settleTreePick, revealSel, devShown, hasDeviceTree, hasNodeKey, koOf, nav, panesOf, savePanes, selValid, setPanel, setSplitMode, toggleSplit } = sh;
  const { menuOf, onMenu } = sh;
  const addToProjectCatalog = (...a) => sh.addToProjectCatalog(...a);
  const advancedCrumbs = (...a) => sh.advancedCrumbs(...a);
  const advancedProps = (...a) => sh.advancedProps(...a);
  const assocRows = (...a) => sh.assocRows(...a);
  const busifRows = (...a) => sh.busifRows(...a);
  const catalogNow = (...a) => sh.catalogNow(...a);
  const catalogWhere = (...a) => sh.catalogWhere(...a);
  const cleanup = (...a) => sh.cleanup(...a);
  const deleteComNode = (...a) => sh.deleteComNode(...a);
  const dropComOnCom = (...a) => sh.dropComOnCom(...a);
  const dropComOnGa = (...a) => sh.dropComOnGa(...a);
  const mapDrop = (...a) => sh.mapDrop(...a);
  const dropGaOnCom = (...a) => sh.dropGaOnCom(...a);
  const dropLowerArea = (...a) => sh.dropLowerArea(...a);
  const dropOn = (...a) => sh.dropOn(...a);
  const dropOnCatalog = (...a) => sh.dropOnCatalog(...a);
  const dropOnSpaceNode = (...a) => sh.dropOnSpaceNode(...a);
  const editingProps = (...a) => sh.editingProps(...a);
  const ensureTransfer = (...a) => sh.ensureTransfer(...a);
  const linkCom = (...a) => sh.linkCom(...a);
  const loadDpts = (...a) => sh.loadDpts(...a);
  const loadGaLengths = (...a) => sh.loadGaLengths(...a);
  const lowerDevOf = (...a) => sh.lowerDevOf(...a);
  const lowerNoApp = (...a) => sh.lowerNoApp(...a);
  const markDevices = (...a) => sh.markDevices(...a);
  const markTunnels = (...a) => sh.markTunnels(...a);
  const treeMarkedTunnels = (...a) => sh.treeMarkedTunnels(...a);
  const markGaTree = (...a) => sh.markGaTree(...a);
  const treeMarkedGaTree = (...a) => sh.treeMarkedGaTree(...a);
  const moveDevice = (...a) => sh.moveDevice(...a);
  const moveFree = (...a) => sh.moveFree(...a);
  const onClipKey = (...a) => sh.onClipKey(...a);
  const onProgramKey = (...a) => sh.onProgramKey(...a);
  const onFunctionMenu = (...a) => sh.onFunctionMenu(...a);
  const openLowerDevice = (...a) => sh.openLowerDevice(...a);
  const parkCatalog = (...a) => sh.parkCatalog(...a);
  const pcatCrumbs = (...a) => sh.pcatCrumbs(...a);
  const pcatCur = (...a) => sh.pcatCur(...a);
  const pcatRows = (...a) => sh.pcatRows(...a);
  const placeCatalog = (...a) => sh.placeCatalog(...a);
  const pollLastValues = (...a) => sh.pollLastValues(...a);
  const refuseDrop = (...a) => sh.refuseDrop(...a);
  const removeDevice = (...a) => sh.removeDevice(...a);
  const removeDevices = (...a) => sh.removeDevices(...a);
  const removeEntries = (...a) => sh.removeEntries(...a);
  const removeEntry = (...a) => sh.removeEntry(...a);
  const removeGasHere = (...a) => sh.removeGasHere(...a);
  const renderLowerDevice = (...a) => sh.renderLowerDevice(...a);
  const selectCom = (...a) => sh.selectCom(...a);
  const openAssocDevice = (...a) => sh.openAssocDevice(...a);
  const showNoApp = (...a) => sh.showNoApp(...a);
  const syncLayout = (...a) => sh.syncLayout(...a);
  const toGlobal = (...a) => sh.toGlobal(...a);
  const treeMarkedIds = (...a) => sh.treeMarkedIds(...a);

  function lineCrumbs(d, line) {
    const id = d.id;
    const topo = d.project.topology;
    const [b, l] = line.split('.').map(Number);
    const seg = (x) => ({ label: topoLabel(topo, x), short: x, ...lineIconFor(x, topo, projectBackboneSecure(d.project)), hash: hashOf(id, { kind: 'line', line: x }) });
    const out = [seg('0.0')];
    if (b > 0) out.push(seg(`${b}.0`));
    if (l > 0) out.push(seg(line));
    return out;
  }

  function segmentCrumb(d, line, no) {
    const sg = findSegment(findLine(d.project.topology, line), no) ?? { number: no };
    return { label: segmentLabel(line, sg, t), short: `${line} #${no}`, ...segmentIcon(sg.medium), hash: hashOf(d.id, { kind: 'segment', line, segment: no }) };
  }

  const tunnelCrumb = (d, dv, i) => ({ label: slotName(tunnelsOf(dv)[i], i), ...slotIconProps(tunnelsOf(dv)[i], tunnelSecure(dv, tunnelsOf(dv)[i], appSecureOf(d, dv))) });

  function crumbs(d) {
    const id = d.id;
    if (d.panel === 'advanced') return [{ label: t(ADVANCED_PANEL.text), icon: ADVANCED_PANEL.icon }, ...advancedCrumbs(d)];
    if (extViewOf(ctx, d.panel)) { const ext = extViewOf(ctx, d.panel); return [{ label: t(ext.text), icon: ext.icon }]; }
    if (d.panel === 'catalog') return [{ label: t('Projektkatalog'), icon: 'package-variant-closed' }, ...(pcatCur(d) ? pcatCrumbs(pcatCur(d).split('/')) : [])];
    if (isFolderSel(d.sel)) return SF.crumbs(d, hashOf);
    if (inGroups(d)) return G.crumbs(d);
    if (d.panel === 'buildings') {
      if (F.owns(d.sel)) return F.crumbs(d, (x) => B.crumbs(x), hashOf);
      const s = d.sel;
      const dv = (s.kind === 'dev' || s.kind === 'page') ? d.project.devices.find((x) => x.id === s.dev) : null;
      if (!dv) return B.crumbs(d);
      const out = [...B.crumbs(d, dv), { label: deviceLabel(dv), ...deviceIconFor(dv, appSecureOf(d, dv)), hash: hashOf(id, { kind: 'dev', dev: dv.id }) }];
      if (s.kind === 'dev' && s.tunnel !== undefined) out.push({ ...tunnelCrumb(d, dv, s.tunnel) });
      if (s.kind === 'page') { const pg = pageNodes(dv).find((n) => n.key === `page:${dv.id}:${s.page}`); if (pg) out.push({ label: pg.label, icon: 'file-outline' }); }
      return out;
    }
    const out = d.sel.kind === 'root' ? [{ label: d.project.name, icon: 'home-city-outline', hash: hashOf(id, { kind: 'root' }) }] : [];
    const none = { label: t('Keiner Linie zugewiesen'), icon: 'folder', iconCls: 'is-folder', hash: hashOf(id, { kind: 'none' }) };
    const s = d.sel;
    if (s.kind === 'none') out.push(none);
    else if (s.kind === 'dlreq') out.push({ label: t('Programmieren notwendig'), icon: 'folder', iconCls: 'is-folder', hash: hashOf(id, { kind: 'dlreq' }) });
    else if (s.kind === 'line') out.push(...lineCrumbs(d, s.line));
    else if (s.kind === 'segment') out.push(...lineCrumbs(d, s.line), segmentCrumb(d, s.line, s.segment));
    else if (s.kind === 'dev' || s.kind === 'page') {
      const dv = d.project.devices.find((x) => x.id === s.dev);
      if (dv) {
        out.push(...(deviceLine(dv) ? lineCrumbs(d, deviceLine(dv)) : [none]));
        if (deviceLine(dv) && deviceSegment(dv) && findSegment(findLine(d.project.topology, deviceLine(dv)), deviceSegment(dv))) out.push(segmentCrumb(d, deviceLine(dv), deviceSegment(dv)));
        out.push({ label: deviceLabel(dv), ...deviceIconFor(dv, appSecureOf(d, dv)), hash: hashOf(id, { kind: 'dev', dev: dv.id }) });
        if (s.kind === 'dev' && s.tunnel !== undefined) out.push({ ...tunnelCrumb(d, dv, s.tunnel) });
        if (s.kind === 'page') {
          const pg = pageNodes(dv).find((n) => n.key === `page:${dv.id}:${s.page}`);
          if (pg) out.push({ label: pg.label, icon: 'file-outline' });
        }
      }
    }
    return out;
  }

  function paneCallbacks(which) {
    const cur = () => P.data.get(P.active);
    const X = () => (which === 'lower' ? cur().lower : cur());
    const cbs = {
      onPanel: (v0) => {
        const x = X();
        const v = v0 === 'catalog' && x.panel !== 'products' && x.panel !== 'catalog' && rootOf(x).catTab === 'products' ? 'products' : v0;
        const pane = which === 'lower' ? P.win?.lower : P.win?.upper;
        if (x.panel === 'catalog' && v === 'products' && pane?.catTreeState) ctx.catalog?.adoptTree?.(pane.catTreeState());
        if (x.panel === 'products' && v === 'catalog' && pane?.adoptCatTree && ctx.catalog?.treeState) {
          const node = pane.adoptCatTree(ctx.catalog.treeState());
          if (node != null) x.pcatSel = node === 'all' ? null : node.slice('all/'.length);
        }
        let upper = x.isLower ? null : { sel: sh.upperSel(x) };
        if (setPanel(x, v)) { applySel(x, { kind: 'root' }); settleTreePick(x); x.panel = v; upper = upper && { sel: x.sel }; }
        savePanes(x);
        renderWindow(x, v === 'products' || v === 'catalog' ? null : paneOf(x));
        syncLayout();
        ctx.renderProps();
        writeHash(rootOf(x), { upper });
      },
      onDeviceSelect: (id) => {
        const x = X();
        if (!x.isLower && x.routePending && x.routePending === location.hash) x.pendingTableSel = id;
        x.tableSel = id; chosenRow(x); savePanes(x); renderPane(x); ctx.renderProps(); },
      onDeviceOpen: (id) => nav(X(), { kind: 'dev', dev: id }),
      onDeviceDelete: (id) => removeDevice(X(), id),
      onDevicesDelete: (ids) => removeDevices(X(), ids),
      onTableDrop: (dt) => {
        const x = X();
        const to = deviceDrop(x);
        if (to.kind === 'take') dropOn(x, to.line ?? null, dt, to.space ?? null, to.trade ?? null, to.segment ?? null);
        else refuseDrop(x, dt, to.kind === 'folder' && x.panel !== 'buildings' ? t('Suchordner nehmen keine Geräte auf – Produkte auf eine Linie ziehen oder in die Geräteliste einer gewählten Linie.') : REFUSE_TEXT);
      },
      onSpaceSelect: (id) => { const x = X(); x.spaceSel = id; chosenRow(x); savePanes(x); renderPane(x); ctx.renderProps(); },
      onSpaceOpen: (id) => nav(X(), { kind: 'space', space: id }),
      onFuncSelect: (id) => { const x = X(); x.funcSel = id; chosenRow(x); savePanes(x); renderPane(x); ctx.renderProps(); },
      onFuncOpen: (id) => nav(X(), { kind: 'func', func: id }),
      onTradeSelect: (id) => { const x = X(); x.tradeSel = id; chosenRow(x); savePanes(x); renderPane(x); ctx.renderProps(); },
      onTradeOpen: (id) => nav(X(), { kind: 'trade', trade: id }),
      onToGlobal: (ids) => toGlobal(X(), ids),
      onAllToGlobal: () => toGlobal(X(), rootOf(X()).catalog.map((e) => e.id)),
      onGaSelect: (id) => { const x = X(); x.gaSel = id; chosenRow(x); savePanes(x); renderPane(x); ctx.renderProps(); },
      onGaMarks: (ids) => { const x = X(); x.gaMarks = ids; if (!sh.editingProps?.()) ctx.renderProps(); },
      onGaOpen: (id) => { const x = X(); nav(x, x.panel === 'buildings' && x.sel.kind === 'func' ? { kind: 'fga', func: x.sel.func, ga: id } : { kind: 'ga', ga: id }); },
      onGaDrop: (id, dt, more) => dropComOnGa(X(), id, dt, more && { ...more, title: gaHeadOf(X()) }),
      onGaMapDrop: (ids, dt) => { const x = X(); mapDrop(rootOf(x), { dt, targetGas: ids, targetTitle: gaHeadOf(x) }); },
      onAssocOpen: (dev) => nav(X(), { kind: 'dev', dev }),
      onAssocDevice: (r, opt) => openAssocDevice(X(), r, opt),
      onAssocUnlink: (r) => sh.unlinkAssocs(X(), r),
      onAssocCut: (r) => sh.cutAssoc(X(), r),
      onAssocCopy: (r) => sh.copyAssoc(X(), r),
      onAssocSend: (r) => linkCom(X(), r.dev, { com: r.com, number: r.number, ga: r.ga, send: true, assoc: true }),
      onBusifDrop: (items) => { const x = X(); const ga = sh.assocGa(x); if (ga) sh.gaTunnels(rootOf(x), ga, items, 'add'); },
      onBusifUnlink: (r) => { const x = X(); const ga = sh.assocGa(x); if (ga) sh.gaTunnels(rootOf(x), ga, [{ dev: r.dev, index: r.index }], 'remove'); },
      onBusifOpen: (r) => nav(X(), { kind: 'dev', dev: r.dev, tunnel: r.index }),
      onCatalogDrop: (dt) => dropOnCatalog(X(), dt),
      onEntrySelect: (id) => { const x = X(); x.entrySel = id; chosenRow(x); savePanes(x); ctx.renderProps(); },
      onCenterTab: (key) => {
        const x = X();
        x.center = key;
        savePanes(x); renderPane(x); ctx.renderProps();
        if (!x.isLower && ctx.view === 'project') setTabHash(x); else if (x.isLower) writeHash(rootOf(x)); },
      onLineSelect: (key) => { const x = X(); x.lineSel = key; chosenRow(x); savePanes(x); renderPane(x); ctx.renderProps(); },
      onLineOpen: (key) => nav(X(), { kind: 'line', line: key }),
      onSegmentOpen: (key) => { const [line, no] = key.split(':'); nav(X(), { kind: 'segment', line, segment: +no }); },
      onRemoveEntry: (pid) => removeEntry(X(), pid),
      onRemoveEntries: (pids) => removeEntries(X(), pids),
      onCleanup: () => cleanup(X()),
    };
    if (RO) for (const k of EDIT_CALLBACKS) delete cbs[k];
    else for (const k of EDIT_CALLBACKS) { const f = cbs[k]; if (f) cbs[k] = (...a) => (sh.frozen(X()) ? undefined : f(...a)); }
    return cbs;
  }

  function focusPane(which, inDevice = false, region = null) {
    activatePane(which, inDevice);
    followRegion(which, region);
  }
  const chosenRow = (x) => sh.noteRegion?.(x, 'center');
  function followRegion(which, region) {
    const d = P.data.get(P.active);
    if (!d || !region) return;
    P.win?.[which]?.extInstance?.()?.region?.(region);
    if (!sh.noteRegion(which === 'lower' ? d.lower : d, region)) return;
    if (editingProps()) document.activeElement.blur();
    ctx.renderProps();
  }
  function activatePane(which, inDevice) {
    const d = P.data.get(P.active);
    if (!d) return;
    const st = which === 'lower' ? (lowerDevOf(d) ? P.lowerState : null) : (ctx.view === 'device' ? P.upperState : null);
    if (st && ctx.S !== st) { ctx.S = st; if (ctx.view === 'device') ctx.syncDeviceTools?.(); }
    let shown = false;
    if (st && !!st.panelFocus === inDevice) { st.panelFocus = !inDevice; shown = ctx.S === st && !!ctx.syncFocus?.(); }
    if (!d.lowerOpen || d.focus === which) { if (shown) ctx.renderProps(); return; }
    d.focus = which;
    savePanes(d);
    P.win.update({ focus: which });
    renderBar(d);
    if (editingProps()) document.activeElement.blur();
    ctx.renderProps();
  }

  function ensureWindow() {
    if (P.win) return;
    if (!RO) P.lastValuesTimer = setInterval(() => { pollLastValues().catch(() => {}); }, 1500);
    P.winHost = el('section', 'project-window-host', { id: 'project', hidden: '' });
    $('.shell-main').append(P.winHost);
    const cur = () => P.data.get(P.active);
    const cbs = paneCallbacks('upper');
    P.win = createProjectWindow(P.winHost, {
      ...cbs,
      ...(RO && { readonly: true }),
      onFocus: focusPane,
      onTreeResize: (which, px, prev) => { const d = cur(); if (!d) return; d[which === 'upper' ? 'treeUpperW' : 'treeLowerW'] = px; sh.views?.fillSize?.(d.id, which === 'upper' ? 'treeUpper' : 'treeLower', prev); savePanes(d); },
      onLowerResize: (px, dir, prev, ratio) => { const d = cur(); if (!d) return; if (dir === 'v') { d.lowerWidth = px; d.lowerRatioV = ratio ?? null; } else { d.lowerHeight = px; d.lowerRatioH = ratio ?? null; } sh.views?.fillSize?.(d.id, dir === 'v' ? 'width' : 'height', prev); savePanes(d); },
    });
    if (!RO) P.winHost.addEventListener('keydown', onClipKey);
    if (!RO) {
      P.winHost.addEventListener('keydown', (e) => {
        if (!mod(e) || !e.shiftKey || e.key.toLowerCase() !== 'a' || inField(e.target)) return;
        const d = cur();
        const x = d && (e.target.closest?.('.project-pane.is-lower') && d.lowerOpen ? d.lower : d);
        if (x?.panel !== 'buildings') return;
        const tr = e.target.closest?.('.project-pane tr');
        const fn = tr ? tr.dataset.func : x.sel.kind === 'func' ? x.sel.func : null;
        if (!fn) return;
        e.preventDefault();
        onFunctionMenu(x, { kind: 'func', func: fn }, 'add:fga');
      });
    }
    P.win.setUpperSplitter(createSplitter(P.win.upper.panel, { key: 'prj-panel', edge: 'right', min: 200, max: () => P.win.upper.element.clientWidth - 300 - SPLITTER_PLACE,
      snap: () => P.win.panelSnap('upper'), snapStandard: true, followHint: () => P.win.canFollow(), follow: (px, end) => P.win.panelFollow('upper', px, end), followReset: () => P.win.panelReset('upper'), onEnd: (px) => P.win.treeEnd('upper', px) }));
    P.bar = createProjectBar(document.querySelector('.shell-toolbar'), {
      hidden: true,
      readonly: RO,
      onNavigate: (h) => {
        const x = act(cur());
        const sel = x.isLower ? selOfHash(h) : null;
        if (sel) nav(x, sel); else location.hash = stampFor(h);
      },
      onSplit: () => toggleSplit(cur()),
      onSplitMode: (mode) => setSplitMode(cur(), mode),
      onSwap: () => { sh.swapPanes(cur()).catch((e) => setStatus(e?.message ?? String(e), e)); },
      onProgram: () => { const d = cur(); if (d) sh.programFromBar(rootOf(d)); },
      onTakeOver: () => { if (P.active) sh.takeOverEdit?.(P.active); },
      onShare: () => {
        const o = P.open.find((x) => x.id === P.active) ?? P.projects.find((x) => x.id === P.active);
        if (!o) { setStatus(t('Kein Projekt geöffnet, das geteilt werden kann.'), 'hint'); return; }
        ensureTransfer().shareProject({ id: o.id, name: o.name }, { isOpen: (id) => P.open.some((x) => x.id === id) });
      },
    });
    P.progKeys?.abort();
    P.progKeys = null;
    if (!RO) {
      const ac = new AbortController();
      P.progKeys = ac;
      document.addEventListener('keydown', (e) => { if (!P.winHost?.isConnected) { ac.abort(); return; } onProgramKey(e); }, { signal: ac.signal });
    }
    P.offRegion?.();
    P.offRegion = onRegionChange(() => {
      if (!P.winHost?.isConnected) { P.offRegion?.(); P.offRegion = null; return; }
      refreshProgram();
    });
  }

  function addTextOf(d) {
    if (inGroups(d)) { const a = G.addFor(d); return a.disabled ? null : a.text; }
    if (d.panel === 'buildings' && d.sel.kind === 'func') return t('Gruppenadressen hinzufügen');
    if (d.panel === 'buildings' && (d.sel.kind === 'trades' || d.sel.kind === 'trade')) return t('Gewerke hinzufügen');
    if (d.panel === 'buildings' && d.sel.kind === 'fga') return null;
    if (d.panel !== 'buildings' || !(d.sel.kind === 'root' || BUILDING_SELS.includes(d.sel.kind))) return null;
    const k = B.addFor(d).menu.find((m) => m.kind !== 'device')?.kind;
    return k ? spaceAddText(k) : null;
  }

  function selectedLine(d) {
    if (d.sel.kind !== 'line') return null;
    if (isLineTab(centerOf(d)) && d.lineSel && lineRows(d).some((r) => r.key === d.lineSel) && findLine(d.project.topology, d.lineSel)) return d.lineSel;
    return d.sel.line;
  }

  function centerTabsOf(d) {
    if (d.panel === 'buildings' && F.owns(d.sel)) return F.centerTabs(d);
    if (d.panel === 'buildings' && (d.sel.kind === 'root' || BUILDING_SELS.includes(d.sel.kind))) return B.centerTabs(d);
    if (inGroups(d)) return G.centerTabs(d);
    const devices = { key: 'devices', label: t('Geräte'), icon: DEVICE_ICON };
    if (d.sel.kind !== 'line') return [devices];
    const k = lineKind(d.sel.line);
    const segTab = etsCaps(d.project.etsSchema).segments ? [{ key: 'segments', label: t('Segmente'), icon: 'lan-connect' }] : [];
    if (k === 'line') return [devices, ...segTab];
    const linesTab = { key: 'lines', label: t('Linien'), icon: 'transit-connection-variant' };
    return [devices, ...(k === 'backbone' ? [{ key: 'areas', label: t('Bereiche'), icon: 'lan' }] : []), linesTab, ...segTab];
  }
  const tabArgOf = (d) => { const k = centerOf(d); return k !== centerTabsOf(d)[0].key ? k : undefined; };
  function setTabHash(d) { writeHash(d, { upper: { sel: sh.upperSel(d), tab: tabArgOf(d) } }); }
  const centerIn = (d, tabs) => (tabs.some((x) => x.key === d.center) ? d.center : tabs[0].key);
  const centerOf = (d) => centerIn(d, centerTabsOf(d));
  const isLineTab = (c) => c === 'lines' || c === 'areas';

  function lineRows(d, c = centerOf(d), lineData = () => lineRowsOf(d)) {
    if (d.sel.kind !== 'line' || lineKind(d.sel.line) === 'line') return [];
    if (c !== 'lines' && c !== 'areas') return [];
    return lineData()[c === 'areas' ? 'areas' : 'lines'];
  }
  function lineRowsOf(d) {
    const topo = d.project.topology;
    const devs = d.project.devices;
    const b = +d.sel.line.split('.')[0];
    const row = (line, x, count) => ({ key: line, address: line, name: ownLineName(x.name, line, t) || lineDefaultName(line, x.medium, t), description: x.description ?? '', medium: x.medium, devices: count, ...lineIcon(line, topo) });
    const perLine = new Map();
    for (const x of devs) { const l = deviceLine(x); perLine.set(l, (perLine.get(l) ?? 0) + 1); }
    const lines = findArea(topo, b)?.lines.map((l) => row(`${b}.${l.address}`, l, perLine.get(`${b}.${l.address}`) ?? 0)) ?? [];
    const areas = b > 0 ? [] : topo.areas.filter((a) => a.address > 0).map((a) => row(`${a.address}.0`, a, devicesInArea(devs, a.address).length));
    return { areas, lines };
  }
  function segmentRows(d) {
    if (d.sel.kind !== 'line') return [];
    const topo = d.project.topology;
    const lines = [d.sel.line];
    return lines.flatMap((line) => segmentsOf(findLine(topo, line)).map((s) => ({
      key: `${line}:${s.number}`, name: ownSegmentName(s.name, s.number, t) || segmentDefaultName(s.number, s.medium, t), description: s.description ?? '', medium: s.medium ?? '',
      domain: s.domain === '' || s.domain == null ? '-' : String(s.domain), ...segmentIcon(s.medium),
    })));
  }
  function tabCountsOf(d, lineData = () => lineRowsOf(d)) {
    if (d.sel.kind !== 'line') return {};
    const out = { segments: segmentRows(d).length };
    if (lineKind(d.sel.line) !== 'line') { const r = lineData(); out.lines = r.lines.length; if (lineKind(d.sel.line) === 'backbone') out.areas = r.areas.length; }
    return out;
  }

  function selectedDevice(d) {
    const id = d.sel.kind === 'dev' || d.sel.kind === 'page' ? d.sel.dev : centerOf(d) === 'devices' ? d.tableSel : null;
    return d.project.devices.find((x) => x.id === id) ?? null;
  }

  function deviceDrop(x) {
    const { sel } = x;
    if (sel.kind === 'dlreq' || sel.kind === 'bdlreq' || isFolderSel(sel)) return { kind: 'folder' };
    if (x.panel !== 'buildings') {
      if (sel.kind === 'segment') return { kind: 'take', line: sel.line, segment: sel.segment };
      return { kind: 'take', line: sel.kind === 'line' ? sel.line : null };
    }
    if (sel.kind === 'noroom') return { kind: 'take' };
    if (sel.kind === 'trade') return { kind: 'take', trade: sel.trade };
    const sp = sel.kind === 'space' ? B.spaceOf(x, sel.space) : null;
    return sp && canHoldDevices(sp.type) ? { kind: 'take', space: sp.id } : { kind: 'noplace' };
  }

  const REFUSE_TEXT = t('Geräte liegen in Räumen, Treppenhäusern, Fluren oder Schaltschränken – dort ablegen oder auf „Keinem Raum zugewiesen“.');
  function markRefuse(x, nodes) {
    const walk = (list) => list.map((n) => {
      const sp = n.key.startsWith('space:') ? B.spaceOf(x, n.key.slice('space:'.length)) : null;
      const refuse = n.key === 'broot' || (sp && !canHoldDevices(sp.type));
      return { ...n, ...(refuse && { refuse: REFUSE_TEXT }), ...(n.kids && { kids: walk(n.kids) }) };
    });
    return walk(nodes);
  }

  const panelMeta = () => ({ panels: panelsOf(ctx, RO) });
  function selOfNodeKey(x, key) {
    const [kind, a, b] = key.split(':');
    return SF.selOf(key, x.panel) || (x.panel === 'buildings' && (B.selOf(key) ?? F.selOf(key))) || (x.panel === 'groups' && G.selOf(key))
      || (kind === 'none' ? { kind: 'none' } : kind === 'dlreq' ? { kind: 'dlreq' } : kind === 'line' ? { kind: 'line', line: a } : kind === 'segment' ? { kind: 'segment', line: a, segment: +b } : kind === 'dev' ? { kind: 'dev', dev: a } : kind === 'tunnel' ? { kind: 'dev', dev: a, tunnel: +b } : { kind: 'page', dev: a, page: key.slice(`page:${a}:`.length) });
  }
  function gaTitleOf(x) {
    const f = x.sel?.kind === 'ga' ? G.find(rootOf(x), x.sel.ga) : null;
    return f ? `${f.text} ${f.node.name ?? ''}`.trim() : '';
  }
  function gaHeadOf(x) {
    const f = x.sel?.kind === 'ga' ? G.find(rootOf(x), x.sel.ga) : null;
    return groupHead(f);
  }
  function gaMapInfo(x, ids, groupKey) {
    if (sh.frozen(x)) return null;
    const d = rootOf(x);
    let f = groupKey ? G.find(d, groupKey.slice(3)) : null;
    if (!groupKey) {
      const chains = ids.map((id) => { const g = G.find(d, id); return !g ? [] : g.main ? [g.main, g.middle].filter(Boolean) : [...(g.chain ?? [])]; });
      let common = null;
      for (let i = 0; chains.length && chains.every((c) => c[i] && c[i] === chains[0][i]); i++) common = chains[0][i];
      f = common ? G.find(d, common.id) : null;
    }
    return f ? { title: `${f.text} ${f.node.name ?? ''}`.trim(), head: groupHead(f) } : { title: '', head: null };
  }
  function treeProps(x, { nodes, pcat, koSel, ro }) {
    return {
      linkDrag,
      stepped: x.panel === 'buildings' || x.panel === 'groups',
      nodes, expanded: x.expanded,
      centerOnce: Object.hasOwn(x, 'centerSel') && !!x.centerSel, centerSoft: x.centerSel === 'soft', onCentered: () => { x.centerSel = false; },
      ...(hasDeviceTree(x) && { multiKey: (n) => n.key.startsWith('dev:') || n.key.startsWith('tunnel:'), anchorKey: () => (x.lastDev ? `dev:${x.lastDev}` : null), leadKey: () => (isDevSel(x.sel) && x.sel.tunnel === undefined ? `dev:${x.sel.dev}` : null), onMark: (keys) => (keys.some((k) => k.startsWith('tunnel:')) ? markTunnels(x, keys) : markDevices(x, keys)),
        marked: new Set([...(treeMarkedIds(x) ?? []).map((id) => `dev:${id}`), ...(treeMarkedTunnels(x) ?? []).map((m) => `tunnel:${m.dev}:${m.index}`)]) }),
      ...(x.panel === 'groups' && { multiKey: (n) => !!n.gaLeaf, onMark: (keys) => markGaTree(x, keys), marked: new Set((treeMarkedGaTree(x) ?? []).map((id) => `ga:${id}`)) }),
      ...(x.panel === 'groups' && !ro && { gaMapInfo: (ids, groupKey) => gaMapInfo(x, ids, groupKey) }),
      revealNonce: Object.hasOwn(x, 'revealNonce') ? x.revealNonce : null,
      selNonce: Object.hasOwn(x, 'selNonce') ? x.selNonce : null,
      leaving: () => sh.routeAway(x),
      pickTrade: Object.hasOwn(x, 'tradeFocus') && x.tradeFocus && isDevSel(x.sel) && x.sel.tunnel === undefined && x.sel.dev === x.tradeFocus.dev ? x.tradeFocus.trade : null,
      selected: pcat ? '' : x.panel === 'buildings' && x.sel.kind === 'root' ? 'broot' : x.panel === 'groups' && x.sel.kind === 'root' ? 'groot' : koSel ?? selKey(x.sel),
      onSelect: (n, o) => {
        if (Object.hasOwn(x, 'centerSel')) x.centerSel = false;
        P.keyNavHash = null;
        P.keySel = !!o?.key;
        if (P.keySel) queueMicrotask(() => { P.keySel = false; });
        if (n.key === 'search') { if (!o?.key && !o?.menu) toggle(x, n); return false; }
        if (n.key.startsWith('coload:') || n.key.startsWith(FOLDER_LOAD_KEY)) return false;
        if (n.key.startsWith('cch:')) { if (!o?.key && !o?.menu) toggle(x, n); return false; }
        if (n.key.startsWith('co:')) { selectCom(x, n); return; }
        if (n.key.startsWith('coga:')) { selectCom(x, n); return; }
        const hadMulti = !!x.treeMulti || !!x.tunnelMulti || !!x.gaTreeMulti;
        x.treeMulti = null;
        x.tunnelMulti = null;
        x.gaTreeMulti = null;
        const hadKo = koOf(x);
        x.treeKo = null;
        if (isFolderKey(n.key) && !SF.selOf(n.key, x.panel)) return false;
        const sel = selOfNodeKey(x, n.key);
        if (selKey(sel) === selKey(x.sel) && hashOf(x.id, sel) === hashOf(x.id, x.sel) && !(isDevSel(sel) && !devShown(x, sel)) && !sh.routeAway(x)) {
          if (hadKo || x.tableSel || x.lineSel || x.spaceSel || x.funcSel || x.tradeSel || x.gaSel) { x.tableSel = null; x.lineSel = null; x.spaceSel = null; x.funcSel = null; x.tradeSel = null; x.gaSel = null; x.gaMarks = null; savePanes(x); renderPane(x); ctx.renderProps(); }
          if (hadMulti) { renderPane(x); redrawLeadDevice(); }
          return;
        }
        if (sh.routeAway(x) && selKey(sel) === selKey(x.sel)) for (const k of ['tableSel', 'lineSel', 'spaceSel', 'funcSel', 'tradeSel', 'gaSel', 'gaMarks']) x[k] = null;
        nav(x, sel);
      },
      onToggle: (n) => toggle(x, n),
      onFold: (list) => toggle(x, list),
      altTarget: !ro && x.panel === 'groups' && x.sel.kind === 'ga',
      onDrop: (n, dt, opts) => {
        if (sh.frozen(x)) return;
        if (n.dropKo && isGaDrag(dt)) { dropGaOnCom(x, n, dt); return; }
        if (n.dropKo && isComDrag(dt)) { dropComOnCom(x, n, dt); return; }
        if (x.panel === 'buildings') { dropOnSpaceNode(x, n, dt); return; }
        if (x.panel === 'groups') {
          if (n.dropRange && (isRangeDrag(dt) || isGaDrag(dt))) { moveFree(x, n.key === 'groot' ? null : n.key.slice(3), dt); return; }
          if (!isComDrag(dt)) return;
          if (opts?.selected) { if (x.sel.kind === 'ga') dropComOnGa(x, x.sel.ga, dt); return; }
          const g = G.selOf(n.key);
          if (g?.kind === 'ga') dropComOnGa(x, g.ga, dt);
          return;
        }
        const sm = /^segment:(\d+\.\d+):(\d+)$/.exec(n.key);
        if (sm) { if (isDeviceDrag(dt)) moveDevice(x, deviceDragIds(dt), sm[1], { segment: +sm[2] }); else dropOn(x, sm[1], dt, null, null, +sm[2]); return; }
        const line = n.key === 'none' ? null : n.key.slice('line:'.length);
        if (isDeviceDrag(dt)) moveDevice(x, deviceDragIds(dt), line, line ? { segment: null } : {});
        else dropOn(x, line, dt);
      },
      menu: (n) => menuOf(x, n).filter((it) => it.action !== 'open'),
      onMenu: (n, action, o) => onMenu(x, n, action, o),
      onDelete: ro ? undefined : (n, parent) => deleteComNode(x, n, parent),
      onRefuse: () => {},
    };
  }
  function catTreeProps(x) {
    const rows = sh.entryRows(x);
    return {
      createCatalogTree: ctx.catalog?.createProjectTree ? (host, o) => ctx.catalog.createProjectTree(host, o) : null,
      catPaths: rows.flatMap((r) => r.paths), catMakerIds: new Map(rows.flatMap((r) => r.paths.map((path) => [path[0], r.makerId]))),
      catNode: pcatCur(x), onCatNode: (path) => { x.pcatSel = path; savePanes(x); renderPane(x); ctx.renderProps(); },
    };
  }
  function paneData(x) {
    const which = x.isLower ? 'lower' : 'upper';
    const cbs = which === 'lower' ? paneCallbacks('lower') : {};
    const meta = panelMeta();
    const ro = RO || sh.frozen(x);
    if (x.panel === 'products') {
      return { panel: 'products', ...(x.isLower && { mode: 'table' }), ...meta, tree: { nodes: [] }, devices: [], entries: [], lines: [], spaces: [], gas: [], assocs: [], centerTabs: [{ key: 'devices', label: t('Geräte'), icon: DEVICE_ICON }], ...catTreeProps(x), ...cbs };
    }
    if (x.panel === 'advanced') {
      return { panel: 'advanced', ...(x.isLower && { mode: 'table' }), readonly: ro, ...meta, tree: { nodes: [] }, devices: [], entries: [], lines: [], spaces: [], gas: [], assocs: [],
        centerTabs: [{ key: 'devices', label: t('Geräte'), icon: DEVICE_ICON }], ...cbs, ...advancedProps(x) };
    }
    const ext = RO ? null : extViewOf(ctx, x.panel);
    if (ext) {
      return { panel: x.panel, ...(x.isLower && { mode: 'table' }), readonly: ro, ...meta, tree: { nodes: [] }, devices: [], entries: [], lines: [], spaces: [], gas: [], assocs: [],
        centerTabs: [{ key: 'devices', label: t('Geräte'), icon: DEVICE_ICON }], ...cbs, ext, extProps: { project: rootOf(x).id, slot: which, view: sh.views?.current?.(rootOf(x)) ?? '', readonly: ro } };
    }
    const pcat = x.panel === 'catalog';
    warmKos(x);
    if (inGroups(x)) { const r = rootOf(x); if (!r.dpts) loadDpts(r); }
    const rows = pcat ? [] : (() => { const trades = tradeNames(x); return devicesOf(x).map((dv) => deviceRow(x, dv, trades)); })();
    const treeNodesNow = pcat ? [] : refNodes(x, ro ? stripEdit(treeNodes(x)) : x.panel === 'buildings' ? markRefuse(x, treeNodes(x)) : treeNodes(x));
    if (hasDeviceTree(x) && isDevSel(x.sel) && x.sel.tunnel === undefined) x.lastDev = x.sel.dev;
    const tabs = centerTabsOf(x);
    const center = centerIn(x, tabs);
    let lineMemo = null;
    const lineData = () => (lineMemo ??= lineRowsOf(x));
    const koSel = hasDeviceTree(x) && koOf(x) && hasNodeKey(treeNodesNow, koOf(x)) ? koOf(x) : null;
    if (x.tableSel && !pcat && !rows.some((r) => r.id === x.tableSel)) x.tableSel = null;
    return {
      panel: x.panel, ...(x.isLower && { mode: lowerDevOf(rootOf(x)) || lowerNoApp(rootOf(x)) ? 'device' : 'table' }),
      readonly: ro, ...meta,
      linkDrag,
      onNavClick: () => centerNavTree(rootOf(x), paneOf(x)),
      navText: String(crumbs(x).at(-1)?.label ?? '').replace(/\s+/g, ' ').trim(),
      dragRef: (kind, id) => refFor(x, kind, id),
      tree: treeProps(x, { nodes: treeNodesNow, pcat, koSel, ro }),
      gaStyle: gaStyleOf(x.project.groupAddresses),
      centerMid: Object.hasOwn(x, 'centerMid') && !!x.centerMid, centerMidSoft: x.centerMid === 'soft', onMidCentered: () => { x.centerMid = false; },
      assocSel: Object.hasOwn(x, 'assocSel') ? x.assocSel : null,
      onAssocSel: (key) => { x.assocSel = key; chosenRow(x); },
      onAssocMarks: (keys) => { x.assocMarks = keys; if (!sh.editingProps?.()) ctx.renderProps(); },
      assocWant: Object.hasOwn(x, 'assocWant') && x.assocWant?.ga === x.assocs?.ga && !x.assocsBusy ? x.assocWant.key : null, onAssocWanted: () => { x.assocWant = null; },
      devices: rows, deviceSel: x.tableSel, devicesDrop: deviceDrop(x).kind,
      centerTabs: tabs, center, lines: lineRows(x, center, lineData), segments: segmentRows(x), tabCounts: tabCountsOf(x, lineData), lineSel: x.lineSel,
      spaces: x.panel === 'buildings' && tabs.some((c) => c.key === 'spaces') ? B.spaceRows(x) : [], spaceSel: x.spaceSel,
      spacesAddText: x.panel === 'buildings' && !ro ? addTextOf(x) : null,
      funcs: x.panel === 'buildings' && x.sel.kind === 'space' && tabs.some((c) => c.key === 'funcs') ? F.funcRows(x, B.spaceOf(x, x.sel.space)) : [], funcSel: x.funcSel,
      funcsAddText: x.panel === 'buildings' && !ro ? t('Funktionen hinzufügen') : null,
      trades: x.panel === 'buildings' && (x.sel.kind === 'trades' || x.sel.kind === 'trade') ? F.tradeRows(x) : [], tradeSel: x.tradeSel,
      tradesAddText: x.panel === 'buildings' && !ro ? t('Gewerke hinzufügen') : null,
      gas: inGroups(x) && tabs.some((c) => c.key === 'gas') ? loadGaLengths(x, G.gaRows(x)) : x.panel === 'buildings' && x.sel.kind === 'func' ? F.gaRows(x) : [], gaSel: x.gaSel,
      gasAddText: (inGroups(x) || (x.panel === 'buildings' && x.sel.kind === 'func')) && !ro ? addTextOf(x) : null,
      gaTitle: inGroups(x) ? gaTitleOf(x) : '', gaHead: inGroups(x) ? gaHeadOf(x) : null,
      gaTip: { assocs: (ga, opt) => sh.gaTipAssocs(rootOf(x), ga, opt), dpt: (id) => sh.gaTipDpt(rootOf(x), id) },
      gaLastTip: (id) => G.lastTipOf(rootOf(x), id),
      ...(inGroups(x) && {
        gaDptOptions: ro ? undefined : (id) => G.dptOptions(rootOf(x), G.find(rootOf(x), id)?.node.dpt, id),
        onGaDpt: ro ? undefined : (id, dpt) => G.patch(x, id, { dpt }),
        onGasDelete: ro ? undefined : (ids) => removeGasHere(x, ids),
      }),
      assocs: assocRows(x), assocsLoading: !!x.assocsBusy && !!sh.assocGa(x) && !(x.assocs?.ga === sh.assocGa(x) && x.assocs.loaded), assocsFailed: !!sh.assocGa(x) && x.assocs?.ga === sh.assocGa(x) && !!x.assocs.failed,
      busifLock: secureLock(rootOf(x).project, 'busInterfaces'),
      busif: busifRows(x), busifLabel: ((ga) => (ga ? sh.gaAddressText?.(rootOf(x), ga) ?? '' : ''))(sh.assocGa(x)),
      entries: pcat ? pcatRows(x) : [], entrySel: x.entrySel,
      ...(pcat && catTreeProps(x)),
      editFrozen: !RO && sh.frozen(x),
      tableMenu: (kind, id) => (ro && kind !== 'gas' ? [] : tableMenuOf(x, kind, id)), onTableMenu: (kind, id, action) => { if (!ro || kind === 'gas') onMenu(x, tableNode(x, kind, id), action); },
      ...cbs,
    };
  }

  const TABLE_KEYS = { devices: (id) => `dev:${id}`, lines: (id) => `line:${id}`, spaces: (id) => `space:${id}`, gas: (id) => `ga:${id}`, funcs: (id) => `func:${id}`, trades: (id) => `trade:${id}` };
  function tableNode(x, kind, id) {
    if (id != null && kind === 'gas' && x.panel === 'buildings' && x.sel.kind === 'func') return { key: `fga:${x.sel.func}:${id}` };
    if (id != null && kind === 'devices' && x.panel === 'buildings' && x.sel.kind === 'trade') { const tr = F.deviceTrade(x, id); return { key: `dev:${id}`, ...(tr && { trade: tr.id }) }; }
    if (id != null) return { key: TABLE_KEYS[kind]?.(id) ?? '' };
    if (x.panel === 'catalog') return { key: 'pcat' };
    if (x.sel.kind === 'root') return { key: x.panel === 'buildings' ? 'broot' : inGroups(x) ? 'groot' : 'line:0.0' };
    if (x.sel.kind === 'page') return { key: `dev:${x.sel.dev}` };
    return { key: selKey(x.sel) ?? '' };
  }
  function tableMenuOf(x, kind, id) {
    const n = tableNode(x, kind, id);
    if (!n.key) return [];
    const items = menuOf(x, n);
    const adds = (it) => it.action?.startsWith('add') || it.items?.some(adds);
    return id != null ? items : items.filter(adds);
  }

  function renderWindow(x, only = null) {
    const d = rootOf(x);
    if (!P.win || !d?.project) return;
    if (P.active !== d.id) return;
    sh.syncLockBar?.();
    if (P.shownPrj !== d.id) { only = null; P.shownPrj = d.id; }
    const lowerToo = only !== 'upper';
    if (lowerToo && !selValid(d, d.lower.sel)) applySel(d.lower, { kind: 'root' });
    const where = catalogWhere(d);
    if (where !== catalogNow()) parkCatalog();
    const lowDev = lowerDevOf(d);
    if (P.lowerState && (P.lowerState.prj !== d.id || P.lowerState.dev !== lowDev)) {
      if (ctx.S === P.lowerState && P.upperState) ctx.S = P.upperState;
      P.lowerState = null;
      dropLowerArea();
    } else if (!lowDev) dropLowerArea();
    P.win.update(withKoMemo(() => ({
      ...(only !== 'lower' && paneData(d)),
      ...(lowerToo && { lower: d.lowerOpen ? paneData(d.lower) : null }),
      focus: d.focus, lowerDir: d.lowerDir, lowerHeight: d.lowerHeight, lowerWidth: d.lowerWidth, lowerRatioH: d.lowerRatioH ?? null, lowerRatioV: d.lowerRatioV ?? null, upperTreeW: d.treeUpperW || 0, lowerTreeW: d.treeLowerW || 0,
    })));
    const shown = P.winHost && !P.winHost.hidden && P.data.get(P.active) === d;
    if (shown) placeCatalog(d);
    if (shown && lowerToo) showNoApp(lowerNoApp(d), 'lower');
    if (shown && lowerToo && lowDev) {
      if (!P.lowerState) P.lowerLoad = openLowerDevice(d);
      else if (P.lowerState.model && !P.lowerArea?.owner) renderLowerDevice(d);
    }
    renderBar(d);
  }
  const paneOf = (x) => (x?.isLower ? 'lower' : 'upper');
  const renderPane = (x) => renderWindow(x, paneOf(x));
  function centerNavTree(d, which) {
    const x = which === 'lower' ? (d?.lowerOpen ? d.lower : null) : d;
    if (!x?.project || !x.expanded || P.active !== d.id) return false;
    if (x.panel === 'catalog' || x.panel === 'products' || x.panel === 'advanced' || extViewOf(ctx, x.panel)) return false;
    const before = [...x.expanded].join('|');
    revealSel(x, x.sel);
    const dev = koOf(x) ? koOf(x).split(':')[1] : x.sel.kind === 'page' ? x.sel.dev : null;
    if (dev) x.expanded.add(`dev:${dev}`);
    if ([...x.expanded].join('|') !== before) renderPane(x);
    return !!P.win?.centerTree(which);
  }
  function renderPanes(d, pred) {
    const hit = panesOf(d).filter(pred);
    if (hit.length) renderWindow(d, hit.length > 1 ? null : paneOf(hit[0]));
  }

  function renderBar(d) {
    const x = act(d);
    const program = programStateOf(d);
    P.bar.update({
      crumbs: x.panel === 'products' ? [{ label: t(PRODUCTS_PANEL.text), icon: PRODUCTS_PANEL.icon }, ...pcatCrumbs(ctx.catalog?.nodePath?.() ?? [])] : crumbs(x),
      split: !!d.lowerOpen, splitDir: d.lowerDir,
      ...(program?.pending ? (P.bar.programButton.element.isConnected ? {} : { program: PROGRAM_PENDING }) : { program }),
    });
    if (program?.pending) scheduleProgram();
  }
  const PROGRAM_PENDING = { disabled: true, title: '' };
  const programStateOf = (d) => (P.winHost && !P.winHost.hidden ? sh.programBarState?.(rootOf(d), { defer: true }) : undefined);
  function scheduleProgram() {
    if (P.programTimer) return;
    P.programTimer = requestAnimationFrame(() => {
      P.programTimer = setTimeout(() => {
        P.programTimer = 0;
        const d = P.data.get(P.active);
        if (d && P.bar && P.winHost && !P.winHost.hidden) P.bar.setProgram(sh.programBarState?.(rootOf(d)));
      }, 0);
    });
  }
  function refreshProgram() {
    const d = P.data.get(P.active);
    if (!d || !P.bar) return;
    const s = programStateOf(d);
    if (s?.pending) { if (!P.bar.programButton.element.isConnected) P.bar.setProgram(PROGRAM_PENDING); scheduleProgram(); } else P.bar.setProgram(s);
  }

  function toggle(x, n) {
    for (const m of Array.isArray(n) ? n : [n]) {
      const k = m.collapsible ? `${m.key}:closed` : m.key;
      if (x.expanded.has(k)) x.expanded.delete(k); else x.expanded.add(k);
    }
    savePanes(x);
    renderPane(x);
  }

  function takeButton() {
    if (P.takeBtn) return P.takeBtn;
    const b = el('button', 'tool-btn', { type: 'button', id: 'catalog-take', 'data-action': 'take' },
      el('span', 'mdi mdi-package-variant-closed-plus'), el('span', 'tool-btn-text', { text: t('In den Projektkatalog übernehmen') }));
    b.dataset.fitPrio = '2';
    b.addEventListener('click', async () => {
      const d = P.data.get(P.active);
      const items = ctx.catalog.selection?.({ unlocked: true }) ?? [];
      if (!d || !items.length || b.disabled) return;
      b.disabled = true;
      try { await addToProjectCatalog(d, items); } finally { syncTakeButton(); }
    });
    P.takeBtn = b;
    return b;
  }
  function syncTakeButton() {
    sh.syncAddButton?.();
    sh.syncTabButton?.();
    const b = P.takeBtn;
    const d = P.data.get(P.active);
    if (!b || !b.isConnected || !d) return;
    const marked = ctx.catalog.selection?.() ?? [];
    const items = ctx.catalog.selection?.({ unlocked: true, fassungen: true }) ?? [];
    const fresh = [...new Set(items.filter((it) => !d.catalog.some((e) => holdsProduct(e, it))).map((it) => it.pid))];
    b.disabled = !fresh.length || sh.frozen(d);
    const addText = sh.frozen(d) ? t('Das Projekt wird in einem anderen Fenster bearbeitet – hier nur lesen.')
      : marked.length && !items.length ? (marked.find((m) => m.lockTitle)?.lockTitle ?? '')
      : !items.length ? t('Produkte im Katalog markieren (Mehrfachauswahl mit {mod}/{shift})', { mod: formatShortcut('mod'), shift: formatShortcut('shift') })
      : !fresh.length ? (items.length === 1 ? t('Das markierte Produkt liegt schon im Projektkatalog.') : t('Alle markierten Produkte liegen schon im Projektkatalog.'))
        : tn(fresh.length, '1 markiertes Produkt in den Projektkatalog übernehmen (ohne Gerät)', '{n} markierte Produkte in den Projektkatalog übernehmen (ohne Gerät)');
    const askMark = !sh.frozen(d) && !(marked.length && !items.length) && !items.length;
    b.title = addText;
    setTip(b, () => (askMark ? multiSelectTip(t('Produkte im Katalog markieren')) : addText), { label: addText });
  }

  return { centerNavTree, pathCrumbs: crumbs, focusPane, ensureWindow, selectedLine, centerTabsOf, tabArgOf, setTabHash, centerOf, selectedDevice, REFUSE_TEXT, TABLE_KEYS, renderWindow, renderPane, renderPanes, renderBar, refreshProgram, takeButton, syncTakeButton };
}
