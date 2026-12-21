import { openParamPageByNames, openParamPageOfGroup, openDeviceTabIn } from './param-page-open.js';
import { deviceLabel } from '../core/device-label.js';
import { ApiError } from '../platform/api-client.js';
import { createLinkDrag } from './link-drag.js';
import { lineOf, nextFreeAddress } from '../core/topology.js';
import { productSchemaLock } from './schema-lock.js';
import { createProgramOps } from './program-ops.js';
import { deviceBusyText } from './device-busy-note.js';
import { openDialogCount } from './dialog-frame.js';
import { isDevSel } from './project-kit.js';
import { createProjectTreeData } from './project-tree-data.js';
import { createProjectHash } from './project-hash.js';
import { createProjectOpen } from './project-open.js';
import { createProjectPanes } from './project-panes.js';
import { createTableMarks, withTableMarks } from './table-marks.js';
import { createProjectMenu } from './project-menu.js';
import { createProjectRender } from './project-render.js';
import { createProjectCatalog } from './project-catalog.js';
import { createProjectCatalogAdd } from './project-catalog-add.js';
import { createProjectManage } from './project-manage.js';
import { createProjectDeviceAreas } from './project-device-areas.js';
import { createProjectGaData } from './project-ga-data.js';
import { createProjectLinks } from './project-links.js';
import { createProjectTreeActions } from './project-tree-actions.js';
import { createProjectClipboard } from './project-clipboard.js';
import { createProjectTopologyEdit } from './project-topology-edit.js';
import { createProjectPropsTabs } from './project-props-tabs.js';
import { createProjectAdvanced } from './project-advanced.js';
import { createProjectDeviceProps } from './project-device-props.js';
import { createProjectComProps } from './project-com-props.js';
import { createProjectAppChange } from './project-app-change.js';
import { createProjectHistory } from './project-history.js';
import { createProjectPlace } from './project-place.js';
import { createProjectRouting } from './project-routing.js';
import { createProjectViews } from './project-views.js';
import { createProjectSwap } from './project-swap.js';
import { createSettingsForms } from './project-props.js';
export { lineKind, lineIcon, tabLabels } from './project-kit.js';
export { lineOf, nextFreeAddress };
export { deviceLabel };

export function createProjectShell(ctx) {
  const sh = { ctx };
  const refreshAfterProgram = (...a) => sh.refreshAfterProgram(...a);

  ctx.tableMarks = createTableMarks();
  const api = withTableMarks(ctx.config.api, ctx.tableMarks);
  ctx.panesSwapped = (prj) => !!P.data.get(prj)?.swapped;
  const RO = !!ctx.config.features?.singleProject;
  if (!RO && api.diagnostics?.device?.program) {
    ctx.programOps = createProgramOps(ctx, { onFinished: (prj) => refreshAfterProgram(prj), readOnly: (prj) => !!sh.editSession && !sh.editSession.isHolder(prj) });
    ctx.programOps.subscribe(() => sh.syncDeviceBusy?.());
    ctx.deviceBusyText = (prj, dev) => deviceBusyText(sh.deviceBusy?.(prj, dev));
    ctx.onProgramQueue = () => ctx.programOps.refresh();
    ctx.programOps.refresh();
  }
  const P = {
    clip: new Map(),
    open: [],
    data: new Map(),
    gone: new Map(),
    projects: [],
    enc: new Map(),
    coverTags: new Map(),
    coverBusy: null,
    homeSel: null,
    restoredLocked: null,
    active: null,
    global: [],
    infoTab: 'catalog',
    appBusy: null,
    home: null, homeHost: null, win: null, winHost: null, bar: null,
    transfer: null,
    noAppEls: null,
  };
  let statusSeq = 0;
  let lastMsg = '';
  const setStatus = (m, err) => { statusSeq++; lastMsg = err ? '' : m; return ctx.setStatus(m, err); };
  const statusMark = () => statusSeq;
  const fieldRefusal = (e, own) => (own && e instanceof ApiError && e.status === 409 ? undefined : e);
  const routeHint = () => (ctx.isStarted?.() === false ? undefined : 'hint');
  const quiet4xx = (e) => (e instanceof ApiError && e.status >= 400 && e.status < 500 ? undefined : e);
  const restoreStatus = (mark) => {
    if (mark === undefined || mark === statusSeq || !lastMsg) return false;
    ctx.setStatus(lastMsg);
    return true;
  };
  const linkDrag = RO ? null : createLinkDrag();
  const roHome = () => (ctx.config.features?.start ? '#/start' : '#/');
  const tabKey = (prj, dev) => `prj:${prj}/${dev}`;

  const renderSettings = createSettingsForms({ frozen: () => !!sh.frozen?.(P.active) });
  Object.assign(sh, { renderSettings, api, RO, P, setStatus, statusMark, fieldRefusal, routeHint, quiet4xx, restoreStatus, linkDrag, roHome, tabKey });
  Object.assign(sh, createProjectTreeData(sh));
  Object.assign(sh, createProjectHash(sh));
  Object.assign(sh, createProjectOpen(sh));
  Object.assign(sh, createProjectPanes(sh));
  Object.assign(sh, createProjectMenu(sh));
  Object.assign(sh, createProjectRender(sh));
  Object.assign(sh, createProjectCatalog(sh));
  Object.assign(sh, createProjectCatalogAdd(sh));
  Object.assign(sh, createProjectManage(sh));
  Object.assign(sh, createProjectDeviceAreas(sh));
  Object.assign(sh, createProjectGaData(sh));
  Object.assign(sh, createProjectLinks(sh));
  Object.assign(sh, createProjectTreeActions(sh));
  Object.assign(sh, createProjectClipboard(sh));
  Object.assign(sh, createProjectTopologyEdit(sh));
  Object.assign(sh, createProjectPropsTabs(sh));
  Object.assign(sh, createProjectAdvanced(sh));
  Object.assign(sh, createProjectDeviceProps(sh));
  Object.assign(sh, createProjectComProps(sh));
  Object.assign(sh, createProjectAppChange(sh));
  Object.assign(sh, createProjectRouting(sh));
  Object.assign(sh, createProjectPlace(sh));
  Object.assign(sh, createProjectHistory(sh));
  sh.views = createProjectViews(sh);
  Object.assign(sh, createProjectSwap(sh));

  const { projectShown, restoreProjectTabs, projectTabs, moveProjectTab, act, fullHash, openProjectFiles, openProjectDeviceAt, pageLinkFor, extensionLinkFor, pickInput, unlockFor, focusPane, centerOf, renderWindow, syncTakeButton, catalogWhere, syncLayout, lowerDevOf, deviceAreas, tunnelOf, renderTunnelAssocs, routeProjects, addDevices, projectChannelFunctions, projectLinks, jumpServer, afterServerUndo, adoptLoaded, linkGuard, markedDeviceIds, projectTodos, todoUndoApi, projectPropsTabs, extPropsView, projectProps } = sh;

  return {
    navKeyStep: () => { const k = !!P.keyNavHash && location.hash === P.keyNavHash; P.keyNavHash = null; return k; },
    navFocus: () => { const d = projectShown(); return d?.lowerOpen && d.focus === 'lower' ? 'lower' : undefined; },
    navTakeLeave: () => sh.navTakeLeave(), navSnapshot: () => sh.navSnapshot(), navPlace: (place, hash) => sh.navPlace(place, hash, undefined, { soft: true }), navPlaceDone: () => sh.navPlaceDone(), navMarks: (place) => sh.navMarks(place),
    navPageAreas: () => [[ctx.view === 'device' ? P.upperState : null, 'main'], [P.lowerState, 'split']],
    navFocusPane: (focus) => { const d = projectShown(); if (d?.lowerOpen) focusPane(focus === 'lower' ? 'lower' : 'upper'); },
    navViewOf: (hash) => { const id = typeof hash === 'string' ? sh.routeId(hash) : null; const d = id ? P.data.get(id) : null; return d?.project ? sh.views.viewId(d) : undefined; },
    upperState: () => (ctx.view === 'device' ? P.upperState : null),
    centerNavTree: (st, area = 'main') => sh.centerNavTree(P.data.get(st?.prj), area === 'split' ? 'lower' : 'upper'),
    tabScrollPanel: (st, area = 'main') => { const d = P.data.get(st?.prj); return d?.lower ? (area === 'split' ? d.lower : d) : null; },
    notePanelTab: (st, area = 'main') => sh.notePanelTab(st, area),
    setLowerTab: (st, key) => { if (P.lowerState === st) P.lowerArea?.setTab?.(key); },
    beforeShowLoaded: (st) => sh.beforeShowLoaded(st),
    noteProjectHash: (id, h) => { const d = P.data.get(id); if (d) { d.lastHash = h; if (d.project && !d.fresh) sh.savePanes(d); } },
    noteUpperSel: (st) => { const d = P.data.get(st?.prj); if (d?.project && !d.fresh) sh.savePanes(d); },
    projectDeviceHash: (st, area = 'main') => {
      const d = P.data.get(st?.prj);
      if (!st?.model || !d || P.active !== d.id) return null;
      if (area === 'main') return P.upperState === st && ctx.view === 'device' && d.sel.tunnel === undefined ? fullHash(d) : null;
      return d.lowerOpen && P.lowerState === st && lowerDevOf(d) === st.dev && d.lower.sel.tunnel === undefined ? sh.lowerHash(d) : null;
    },
    redrawMakerIcons: () => { const d = projectShown(); if (d) renderWindow(d); },
    projectViews: () => sh.views, projectData: (id) => P.data.get(id) ?? null, projectInfoTab: () => P.infoTab,
    projectModel: (id) => P.data.get(id)?.project ?? null,
    onProjectReady: (fn) => sh.onProjectReady?.(fn),
    ensurePrepared: (id) => sh.ensurePrepared?.(id) ?? Promise.resolve(true),
    projectPending: (id) => sh.projectPending?.(id) ?? false,
    onEditLock: (data) => sh.editSession?.handleEvent({ type: 'editLock', data }),
    onProjectClosed: (data) => sh.onProjectClosed?.(data),
    onProjectUpgrade: (data) => sh.onProjectUpgrade?.(data),
    onProjectIdleLock: (data) => sh.onProjectIdleLock?.(data),
    onProjectPrepare: (data) => sh.onProjectPrepare?.(data),
    preparingFront: () => sh.prepFront?.() ?? null,
    busy: () => openDialogCount() > 0 || !!sh.preparing?.() || !!P.transfer?.busy?.() || !!P.snapshots?.busy?.(),
    routeProjects: (hash) => { if (ctx.navStep?.own) ctx.projectUndo?.noteChoice?.(); return routeProjects(hash); }, restoreProjectTabs, projectTabs, moveProjectTab, layoutProject: syncLayout, projectPropsTabs, extPropsView, projectTodos, todoUndo: todoUndoApi, projectProps, projectSettings: (d) => sh.projectSettings(d ?? P.data.get(P.active)), projectSettingsInfo: (d) => sh.projectSettingsInfo(d ?? P.data.get(P.active)), projectLinks, projectChannelFunctions, linkGuard,
    projectCharset: (id) => P.data.get(id)?.project?.charset,
    monitorProjects: () => P.open.map((o) => ({ id: o.id, name: o.name })),
    monitorProjectsLoaded: (id) => P.listLoaded === true && !(P.unrestored ?? []).includes(id),
    activeProjectId: () => P.active ?? null,
    shownProjectId: () => (projectShown() ? P.active : null),
    unlockProjectFor: (id, info) => unlockFor(id, info),
    reloadProject: (id) => { sh.dropData(id); },
    deviceStateOf: (prj, dev) => ctx.tabs.find((x) => x.key === tabKey(prj, dev))?.state ?? null,
    adoptLoaded: (st, loaded) => adoptLoaded(st, loaded),
    valuesSaved: (st) => { const d = st?.prj ? P.data.get(st.prj) : null; if (d) sh.markGaLengthsStale?.(d); },
    projectArchived: (prj) => !RO && (!!P.data.get(prj)?.project?.archived || sh.editReadOnly(prj)),
    projectDeviceTarget: () => {
      const d = projectShown();
      const x = d && act(d);
      let id = null;
      if (x && isDevSel(x.sel)) id = x.sel.dev;
      else if (x && centerOf(x) === 'devices') {
        const m = markedDeviceIds(x);
        id = m.length > 1 ? null : m[0] ?? x.tableSel;
      }
      const dv = id ? d.project?.devices.find((v) => v.id === id) : null;
      return dv ? { prj: d.id, dev: dv.id, title: deviceLabel(dv), readonly: !!d.project.archived || sh.editReadOnly(d.id) || !!sh.deviceBusy(d.id, dv.id) } : null;
    },
    restoreStatus,
    projectOf: (prj) => P.data.get(prj)?.project,
    projectDevice: (prj, dev) => P.data.get(prj)?.project?.devices.find((x) => x.id === dev),
    projectDeviceTitle: (prj, dev) => { const dv = P.data.get(prj)?.project?.devices.find((x) => x.id === dev); return dv ? deviceLabel(dv) : undefined; },
    undoReadonly: (prj, viewerOk = false) => (RO && !viewerOk) || !!P.data.get(prj)?.project?.archived || sh.editReadOnly(prj),
    undoProjectOpen: (prj) => P.open.some((o) => o.id === prj) && !!P.data.get(prj)?.project,
    afterServerUndo, jumpToServer: jumpServer,
    adoptServerValues: (prj, dev) => sh.adoptServerValues(prj, dev),
    afterProjectHistory: (prj, resp) => sh.afterProjectHistory(prj, resp), jumpToStep: (prj, jump, step, opts) => sh.jumpToStep(prj, jump, step, opts),
    projectName: (prj) => P.data.get(prj)?.project?.name ?? P.open.find((o) => o.id === prj)?.name ?? '',
    onCatalogSelect: () => syncTakeButton(),
    catalogContextItems: () => sh.catalogMenuItems(),
    catalogContextPick: (action) => sh.catalogMenuPick(action),
    catalogLock: (entry, opts) => {
      const d = P.data.get(P.active);
      if (!d?.project || ctx.view === 'projects' || P.winHost?.hidden || !catalogWhere(d)) return null;
      return productSchemaLock(d.project, entry, { viewer: RO, fassungen: opts?.fassungen, item: opts?.item });
    },
    openParamPage: (st, area, names) => {
      const d = P.data.get(st?.prj);
      const x = d?.project ? (area === 'split' ? (d.lowerOpen ? d.lower : null) : d) : null;
      if (!x) return false;
      const h0 = location.hash;
      sh.noteLeave(x);
      const ok = openParamPageByNames(ctx, st, area, names);
      if (!ok || location.hash === h0) P.leave = null;
      return ok;
    },
    openParamGroup: (st, area, key) => {
      const d = P.data.get(st?.prj);
      const x = d?.project ? (area === 'split' ? (d.lowerOpen ? d.lower : null) : d) : null;
      if (!x) return false;
      const h0 = location.hash;
      sh.noteLeave(x);
      const ok = openParamPageOfGroup(ctx, st, area, key);
      if (!ok || location.hash === h0) P.leave = null;
      return ok;
    },
    openExtensionTab: (st, area, key) => {
      const d = P.data.get(st?.prj);
      const x = d?.project ? (area === 'split' ? (d.lowerOpen ? d.lower : null) : d) : null;
      if (!x) return false;
      const h0 = location.hash;
      sh.noteLeave(x);
      const ok = openDeviceTabIn(ctx, st, area, key);
      if (!ok || location.hash === h0) P.leave = null;
      return ok;
    },
    jumpToComs: (st, area, coId, opt) => { const d = P.data.get(st?.prj); return d ? sh.jumpToKos(area === 'split' ? d.lower : d, st.dev, coId, opt) : false; },
    deviceAreas, tunnelOf, renderTunnelAssocs,
    projectSplitArea: (st) => (deviceAreas(st).split ? P.lowerArea : null),
    renderCatalogBar: () => { const d = P.data.get(P.active); if (d && ctx.catalogInProject?.()) sh.renderBar(d); },
    catalogInProject: () => { const d = P.data.get(P.active); return !!d && ctx.view !== 'projects' && !P.winHost?.hidden && act(d).panel === 'products'; },
    catalogExtra: () => {
      const d = P.data.get(P.active);
      if (!d || ctx.view === 'projects' || P.winHost?.hidden) return null;
      const rows = sh.entryRows(d);
      return { paths: rows.flatMap((r) => r.paths), makerIds: new Map(rows.flatMap((r) => r.paths.map((path) => [path[0], r.makerId]))) };
    },
    addProjectDevices: (id, opts) => addDevices(P.data.get(id), opts),
    ...(RO && { openProjectFiles, openProjectDeviceAt, openProjectPicker: () => pickInput.click(), pageLinkFor, extensionLinkFor }),
  };
}
