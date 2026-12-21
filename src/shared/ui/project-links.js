import { fetchState, sourceOf, valuesOpen, takeStored } from '../device/state.js';
import { atStandard, assignHistory, assignsUnstable } from '../core/logic.js';
import { deviceLabel, deviceName, deviceAddressText } from '../core/device-label.js';
import { COM_DRAG_TYPE, gaDragIds, gaSourceIds, multiDragInfo } from './topology-tree.js';
import { openLinkMapDialog } from './link-map-dialog.js';
import { mapBits } from '../core/link-map-fit.js';
import { mapOps, windowTargets, mapComKey, mapGaKey, BATCH_MAX, MAP_ROWS_MAX } from '../core/link-map-ops.js';
import { createLinkGuard } from './link-guard.js';
import { openLinkDialog, linkMessage, linkAsking, linkNameSource } from './link-dialog.js';
import { createFor, noteCreated, planSeries } from './link-series.js';
import { bitsText, dptNumbers } from './link-next.js';
import { gaLabel as gaLabelOf, firstDpt } from '../core/link-rules.js';
import { findPageOfRef, plainRef } from '../core/model.js';
import { comKey, gaStyleOf, dptText, gaNumber } from '../core/group-addresses.js';
import { channelRef } from '../core/function-channels.js';
import { t, tn } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { comRef } from '../core/com-settings.js';
import { hostsCatalog, rootOf } from './project-kit.js';
import { setPanelTab, panelTabOf } from './panel-tab.js';
import { planReveal, isRevealAction, REVEAL_ACTION } from './extension-reveal.js';
import { extensionTabKey } from './device-tabs.js';
import { selectedComs } from './ko-table.js';

const UNDO_LINK = N_('KO {num} „{name}“ mit {ga} verknüpft');
const UNDO_LINK_NONAME = N_('KO {num} mit {ga} verknüpft');
const UNDO_LINK_MANY_COS = N_('{n} KOs mit {ga} verknüpft');
const UNDO_LINK_MANY_GAS = N_('KO {num} mit {n} Gruppenadressen verknüpft');
const UNDO_RENAMED = N_('{level} „{name}“ umbenannt');
const UNDO_SEND = N_('Sendende Gruppenadresse geändert');
const UNDO_MOVE = N_('Verknüpfung von KO {num} nach {ga} verschoben');
const UNDO_MOVE_MANY = N_('Verknüpfungen von {n} KOs nach {ga} verschoben');
const UNDO_UNLINK = N_('KO {num} „{name}“ von {ga} getrennt');
const UNDO_UNLINK_NONAME = N_('KO {num} von {ga} getrennt');
const UNDO_UNLINK_ALL = N_('Verknüpfungen von KO {num} getrennt');
const UNDO_UNLINK_MANY = N_('Verknüpfungen von {n} KOs getrennt');
const UNDO_MAP_ONE = N_('1 Verknüpfung zugeordnet');
const UNDO_MAP = N_('{n} Verknüpfungen zugeordnet');
const UNDO_VALUES_PENDING = N_('Das Gerät hat noch ungespeicherte Änderungen – die Werte des Servers wurden nicht übernommen. Bitte die Ansicht neu laden.');

export function createProjectLinks(sh) {
  const { ctx, api, linkDrag, P, RO, setStatus, statusMark, tabKey } = sh;
  const { appSecureOf, deviceRow, entryOf, F, G, koEntriesOf, koRef } = sh;
  const { forgetDevicePart } = sh;
  const { dropDeviceTabs, isActive, refresh } = sh;
  const { devShown, koOf, nav, savePanes } = sh;
  const { renderPane, renderWindow } = sh;
  const { reloadProject } = sh;
  const { deviceAreas, deviceState, lowerDevOf, renderLowerDevice, withState } = sh;
  const { dropAssocRows, loadAssocs, loadDpts, resetGaLengths } = sh;
  const comDptItems = (...a) => sh.comDptItems(...a);
  const koLine = (...a) => sh.koLine(...a);
  const reopenAfterApplication = (...a) => sh.reopenAfterApplication(...a);
  const saveComSettings = (...a) => sh.saveComSettings(...a);
  const syncDeviceTabs = (...a) => sh.syncDeviceTabs(...a);

  function projectChannelFunctions(channelId) {
    const st = ctx.S;
    const d = st?.prj ? P.data.get(st.prj) : null;
    if (!d?.project || !st.model) return [];
    return F.channelFunctionNames(d, st.dev, channelRef(st.model, channelId));
  }

  function projectLinks(area = null) {
    const st = ctx.S;
    const d = st?.prj ? P.data.get(st.prj) : null;
    const dv = d?.project?.devices.find((x) => x.id === st.dev);
    if (!dv) return null;
    return {
      prj: d.id, dev: dv.id, links: dv.links ?? {}, gaStyle: gaStyleOf(d.project.groupAddresses), readonly: RO || sh.editReadOnly(d.id) || !!sh.deviceBusy(d.id, dv.id),
      secure: { parked: dv.address == null, device: !!deviceRow(d, dv).secureCommissioning }, gaSecure: (id) => G.secureOf(d, id),
      coms: dv.coms ?? {},
      gaText: (id) => { const f = G.find(d, id); return f?.level === 'ga' ? f.text : null; },
      gaName: (id) => G.find(d, id)?.node.name ?? '',
      gaDpt: (id) => gaTipDpt(d, id),
      koValueItems: (ids, many) => { if (!d.dpts) loadDpts(d); return G.koValueItems(d, ids, many); },
      readGas: (ids) => sh.readGaValues(d, ids),
      writeGas: (ids, mode) => sh.writeGaValues(d, ids, mode),
      drag: linkDrag,
      dragRef: (o) => koRef(dv, comRef(dv.appId, o.id)),
      dptText: (dpt, opts) => { if (!d.dpts) loadDpts(d, area ? (area === 'split' ? P.lowerState : P.upperState) : null); return dptText(d.dpts, dpt, opts); },
      dptItems: (o) => {
        if (!d.dpts) loadDpts(d);
        const base = st.model.coms[o.id];
        return comDptItems(d, base, base.dpt ?? '', o.own?.dpt ? o.dpt : undefined);
      },
      setDpt: (o, dpt) => {
        const base = st.model.coms[o.id];
        const ref = comRef(dv.appId, o.id);
        return ref ? saveComSettings(d, dv, ref, { dpt: dpt === '' || dpt === (base.dpt ?? '') ? null : dpt }) : false;
      },
      link: (o) => linkCom(d, dv.id, { ...o, ...(area && { area }), remember: true, onDone: () => showLinkedCom(d, dv.id, (o.coms?.[0] ?? o).com, area) }),
      unlink: (o) => unlinkCom(d, dv.id, { ...o, ...(area && { area }) }),
      unlinkAll: (coms) => unlinkAll(d, dv.id, coms, area),
      dropCom: (dt, target) => copyFromDrag(d, dt, dv.id, target, () => showLinkedCom(d, dv.id, target.com, area), area),
      koClip: () => koClipReason(d),
      copyKo: (c) => copyKo(d, dv.id, c),
      pasteKo: (c) => pasteKo(d, dv.id, c, () => showLinkedCom(d, dv.id, c.com, area), area),
      sendGa: (c, ga) => linkCom(d, dv.id, { com: c.com, number: c.number, ga, send: true, ...(area && { area }) }),
      unlinkGa: (c, ga) => unlinkCom(d, dv.id, { com: c.com, number: c.number, ga, name: c.name, ...(area && { area }) }),
      copyGa: (c, ga) => copyKoGa(d, dv.id, c, ga),
      openGa: (ga, opt = {}) => {
        const own = paneOf(d, dv.id, area);
        sh.noteLeave(own);
        if (!opt.split) { clearSearchOf(own); nav(own, { kind: 'ga', ga }); return; }
        if (own !== d) { clearSearchOf(d); nav(d, { kind: 'ga', ga }); return; }
        if (d.lowerOpen) { clearSearchOf(d.lower); nav(d.lower, { kind: 'ga', ga }); return; }
        const lo = d.lower;
        clearSearchOf(lo);
        const prev = lo.panel;
        sh.applySel(lo, { kind: 'ga', ga });
        if (prev !== 'groups' && !hostsCatalog(prev)) lo.prevPanel = prev;
        d.focus = 'lower';
        sh.setLower(d, 'groups');
      },
      openLinkDialog: (coms) => linkDialog(d, dv, coms, area),
      devTitle: [deviceAddressText(dv), deviceName(dv)].filter(Boolean).join(' '), devName: deviceName(dv),
      devHead: { kind: 'device', address: deviceAddressText(dv), name: deviceName(dv) },
      mapDrop: (o) => mapDrop(d, o),
      gasFit: (ids, ko) => mapFitsAll(d, [ko], ids),
      gaAssocs: (ga, opt) => tipAssocs(d, ga, opt),
    };
  }

  function gaTipDpt(d, id) { const dpt = G.find(d, id)?.node.dpt; return dpt ? (dptText(d.dpts, dpt, { withNumber: true }) || '') : ''; }

  function tipAssocs(d, ga, { onLoad, retry = false } = {}) {
    const gen = api.writeGeneration?.();
    const memo = (d.tipAssocs ??= new Map());
    let e = memo.get(ga);
    if (e && (e.gen !== gen || (retry && e.failed))) e = null;
    if (!e) {
      e = { gen, rows: null, failed: false, waiters: new Set() };
      memo.set(ga, e);
      const entry = e;
      const done = () => { const w = [...entry.waiters]; entry.waiters.clear(); for (const fn of w) fn(); };
      Promise.resolve().then(() => api.projects.groupAddresses.associations(d.id, ga))
        .then((rows) => { entry.rows = Array.isArray(rows) ? rows : []; }, () => { entry.failed = true; })
        .then(done);
    }
    if (e.failed) return { failed: true };
    if (!e.rows) { if (typeof onLoad === 'function') e.waiters.add(onLoad); return null; }
    return { rows: tipRows(d, ga, e.rows) };
  }
  function tipRows(d, ga, rows) {
    const out = [];
    for (const a of rows) {
      const dv = d.project.devices.find((x) => x.id === a.device);
      if (a.busInterface !== undefined) { out.push({ dev: a.device, com: null, device: dv ? deviceLabel(dv) : a.device, object: t('Busschnittstelle „{name}“', { name: a.busInterface }), send: false }); continue; }
      const own = dv?.links?.[a.com];
      if (dv && !(Array.isArray(own) && own.includes(ga))) continue;
      out.push({ dev: a.device, com: a.com, device: dv ? deviceLabel(dv) : a.device,
        object: a.number != null ? `${a.number}: ${[a.text, a.fn].filter(Boolean).join(' - ')}` : a.com, fn: a.fn ?? '', send: Array.isArray(own) ? own[0] === ga : !!a.send });
    }
    return out;
  }

  const withArea = ({ area, ...info }) => (area && info.jump?.kind === 'com' && !info.jump.area ? { ...info, jump: { ...info.jump, area } } : info);
  const undoWrap = (d, devId, info, fn) => (ctx.deviceUndo ? ctx.deviceUndo.wrap(d.id, devId, comMarks(d, devId, withArea(info)), fn) : fn({ gas() {}, created() {} }));
  const areaOfPanel = (x) => (x?.isLower ? 'split' : 'main');
  function comMarks(d, devId, info) {
    const j = info?.jump;
    if (j?.kind !== 'com' || j.marks) return info;
    const st = ctx.tabs.find((x) => x.key === tabKey(d.id, j.dev ?? devId))?.state;
    if (!st?.model) return info;
    const V = ctx.activeArea?.() === 'split' && (ctx.deviceAreas ?? deviceAreas)(st).split ? st.split : st;
    const ids = V?.tab === 'coms' ? selectedComs(V) : [];
    const target = Object.values(st.model.coms ?? {}).find((c) => (j.ref ? c.id === st.appId + '_' + j.ref : comKey(st.appId, c.oid) === j.com));
    if (ids.length < 2 || !target || !ids.includes(target.id)) return info;
    const marks = ctx.tableMarks?.remember({ table: 'ko', dev: st.dev, ids, active: V.highlightCo?.split('@')[0] ?? target.id, anchor: V.comAnchor ?? null });
    return marks ? { ...info, jump: { ...j, marks } } : info;
  }
  const undoLabel = (key, params) => ({ key, ...(params && { params }) });
  const comNr = (c) => c.number ?? c.com;
  const gaText = (d, id) => { const f = G.find(d, id); return f ? gaLabelOf(f.text, f.node.name) : ''; };
  const renameObject = (d, id) => ({ kind: 'groupAddress', id, text: gaText(d, id) });
  const renameLabel = (d, id) => undoLabel(UNDO_RENAMED, { level: t('Gruppenadresse'), name: gaText(d, id) });
  const renamedText = (d, id) => t(UNDO_RENAMED, { level: t('Gruppenadresse'), name: gaText(d, id) });
  function assocJump(x, ga, devId, com) {
    if (!ga) return null;
    const s = x?.sel;
    const fga = x?.panel === 'buildings' && s?.kind === 'fga' && s.ga === ga;
    return { view: fga ? 'buildings' : 'groups', select: fga ? { kind: 'fga', func: s.func, ga } : { kind: 'ga', ga }, pane: x?.isLower ? 'lower' : 'upper',
      focus: { kind: 'row', attr: 'assoc', id: `${devId}:${com}` } };
  }
  const comName = (c) => c.name || c.label || '';
  function linkLabel(coms, ids, ga, send) {
    if (send) return undoLabel(UNDO_SEND);
    if (coms.length > 1) return undoLabel(UNDO_LINK_MANY_COS, { n: coms.length, ga });
    if (ids.length > 1) return undoLabel(UNDO_LINK_MANY_GAS, { num: comNr(coms[0]), n: ids.length });
    return comName(coms[0]) ? undoLabel(UNDO_LINK, { num: comNr(coms[0]), name: comName(coms[0]), ga }) : undoLabel(UNDO_LINK_NONAME, { num: comNr(coms[0]), ga });
  }
  function jumpServer(st, jump, { light = false } = {}) {
    const d = P.data.get(st?.prj);
    if (!d?.project || !st.model || !d.project.devices.some((x) => x.id === st.dev)) return false;
    const want = jump.kind === 'com' && jump.area ? jump.area : ctx.activeArea?.();
    const area = want === 'split' && (ctx.deviceAreas ?? deviceAreas)(st).split ? 'split' : 'main';
    const V = area === 'split' ? st.split : st;
    if (!V) return false;
    if (jump.kind === 'com') {
      const o = Object.values(st.model.coms ?? {}).find((c) => (jump.ref ? c.id === `${st.appId}_${jump.ref}` : comKey(st.appId, c.oid) === jump.com));
      V.tab = 'coms';
      if (o) {
        const m = ctx.tableMarks?.recall(jump.marks);
        const valid = new Set(Object.values(st.model.coms ?? {}).map((c) => c.id));
        const ids = m?.table === 'ko' && m.dev === st.dev ? m.ids.filter((x) => valid.has(x)) : [];
        const multi = ids.length > 1 && ids.includes(o.id);
        V.highlightCo = o.id; V.comSel = multi ? ids : [o.id]; V.areaFocus = { kind: 'com', id: o.id };
        if (multi) V.comAnchor = ids.includes(m.anchor) ? m.anchor : o.id;
      } else { V.highlightCo = null; V.comSel = []; V.areaFocus = null; }
    } else if (jump.kind === 'params') {
      const first = (jump.ref && findPageOfRef(st.model, st.values, jump.ref, undefined, jump.paramPage)?.id) || (st.pages ?? ctx.buildPages?.(st.model.dynamic) ?? [])[0]?.id;
      V.tab = 'params'; delete V.hiddenTab;
      if (first) V.selected.params = first;
      V.highlightCo = null; V.comSel = []; V.areaFocus = null;
    } else if (jump.kind === 'tunnel') {
      V.highlightCo = null; V.comSel = []; V.areaFocus = null; st.focus = null;
      nav(d, { kind: 'dev', dev: st.dev, tunnel: jump.tunnel });
    } else {
      V.highlightCo = null; V.comSel = []; V.areaFocus = null;
    }
    st.panelFocus = false;
    ctx.setActiveArea?.(area);
    if (jump.kind === 'com' || jump.kind === 'params') ctx.notePanelTab?.(st, area);
    if (jump.kind === 'com' || jump.kind === 'params') ctx.syncDeviceHash?.(st, area);
    const lightRows = light && jump.kind === 'com' && !d.linkRows;
    if (lightRows) d.linkRows = { dev: st.dev, keys: new Set() };
    try { redrawDevice(d); } finally { if (lightRows) d.linkRows = null; }
    ctx.syncFocus?.();
    if (ctx.P && (jump.kind === 'device' || jump.kind === 'tunnel') && jump.tab) ctx.P.prjTab = jump.tab === 'details' ? 'info' : jump.tab;
    ctx.renderProps();
    return true;
  }
  async function afterServerUndo(prj, dev, res, keys) {
    const d = P.data.get(prj);
    if (!d?.project) return;
    if (res?.unknown) { await reloadProject(prj); return !!P.data.get(prj)?.project; }
    if (keys?.app) {
      const showing = ctx.view === 'device' && ctx.S?.prj === d.id && ctx.S.dev === dev;
      await dropDeviceTabs(d.id, dev, { forget: false });
      try { await refresh(d); } catch { }
      forgetDevicePart(d.id, dev);
      resetGaLengths(d);
      loadAssocs(d);
      if (d.lowerOpen) loadAssocs(d.lower);
      await reopenAfterApplication(d, dev, showing, '', false);
      return true;
    }
    await afterLinks(d);
    if (keys?.place || keys?.tunnels) syncDeviceTabs(d);
    if (keys?.values) await adoptServerValues(prj, dev);
    const dv = d.project?.devices.find((x) => x.id === dev);
    const tb = ctx.tabs.find((x) => x.key === tabKey(prj, dev));
    if (dv && tb && ctx.view === 'device' && ctx.S === tb.state) document.title = `${ctx.config.name} – ${deviceLabel(dv)}`;
  }

  function adoptLoaded(st, loaded) {
    if (!st?.prj || !loaded || typeof loaded !== 'object') return;
    const d = P.data.get(st.prj);
    const dv = d?.project?.devices.find((x) => x.id === st.dev);
    if (!dv?.loaded) return;
    const gone = Object.keys(dv.loaded).filter((k) => !(k in loaded));
    if (!gone.length) return;
    dv.loaded = Object.fromEntries(Object.entries(dv.loaded).filter(([k]) => !gone.includes(k)));
    if (!isActive(d.id)) return;
    renderWindow(d);
    ctx.renderProps();
  }

  const loadedPending = new Map();
  function syncLoadedSoon(prj, ids) {
    const p = loadedPending.get(prj) ?? { ids: new Set(), timer: null };
    for (const id of ids) p.ids.add(id);
    loadedPending.set(prj, p);
    p.timer ??= setTimeout(() => { loadedPending.delete(prj); syncLoaded(prj, p.ids); }, 50);
  }
  async function syncLoaded(prj, ids) {
    const d = P.data.get(prj);
    const proj = d?.project;
    if (!proj || !api.projects?.devices?.list) return;
    let list;
    try { list = await api.projects.devices.list(prj); } catch { return; }
    if (!Array.isArray(list) || P.data.get(prj) !== d || d.project !== proj || (d.refreshPending ?? 0) > 0) return;
    let changed = false;
    for (const sv of list) {
      if (!ids.has(sv?.id)) continue;
      const dv = proj.devices.find((x) => x.id === sv.id);
      if (!dv?.loaded) continue;
      const gone = Object.keys(dv.loaded).filter((k) => !(k in (sv.loaded ?? {})));
      if (!gone.length) continue;
      dv.loaded = Object.fromEntries(Object.entries(dv.loaded).filter(([k]) => !gone.includes(k)));
      changed = true;
    }
    if (!changed || !isActive(d.id)) return;
    renderWindow(d);
    ctx.renderProps();
  }
  api.onHistory?.((prj, info) => { if (prj && Array.isArray(info?.loadedReset) && info.loadedReset.length) syncLoadedSoon(prj, info.loadedReset); });

  const inputPending = (st) => valuesOpen(st) || !!ctx.hasPending?.(st, true);

  async function adoptServerValues(prj, dev) {
    const st = ctx.tabs.find((x) => x.key === tabKey(prj, dev))?.state;
    if (!st?.model) return;
    const pendingValues = () => valuesOpen(st);
    if (pendingValues()) { setStatus(t(UNDO_VALUES_PENDING), 'hint'); return; }
    const stored = await fetchState(sourceOf(api, st), st.pid, st.appId);
    if (!stored) return;
    if (pendingValues()) { setStatus(t(UNDO_VALUES_PENDING), 'hint'); return; }
    takeStored(st, stored);
    { const d = P.data.get(prj); if (d) sh.markGaLengthsStale?.(d); }
    if (ctx.repaintDevice) ctx.repaintDevice(st); else ctx.render?.(true);
    ctx.renderProps();
  }

  async function afterLinks(x, onFresh = null) {
    const d = rootOf(x);
    resetGaLengths(d);
    try { await refresh(d); onFresh?.(); } catch (e) { setStatus(e.message, e); }
    loadAssocs(d);
    if (d.lowerOpen) loadAssocs(d.lower);
    if (!isActive(d.id)) return;
    renderWindow(d);
    redrawDevice(d);
    ctx.renderProps();
  }
  function adoptLinkResult(d, devId, res, gas, keyed = {}) {
    const dv = d.project?.devices.find((x) => x.id === devId);
    if (!dv || !res?.links || typeof res.links !== 'object') return false;
    const add = res.keyedAdd ?? keyed.keyedAdd;
    const drop = res.keyedDrop ?? keyed.keyedDrop;
    if (!Array.isArray(add) || !Array.isArray(drop)) {
      if (appSecureOf(d, dv) || deviceRow(d, dv).secureCommissioning) return false;
      for (const id of gas) {
        const sec = G.secureOf(d, id);
        if (!sec || sec.keyed || sec.security === 'on') return false;
      }
    } else {
      for (const id of add) { const n = G.find(d, id)?.node; if (n) n.keyed = true; }
      for (const id of drop) { const n = G.find(d, id)?.node; if (n) delete n.keyed; }
    }
    dv.links = res.links;
    for (const [id, dpt] of Object.entries(res.dpts ?? {})) {
      const node = G.find(d, id)?.node;
      if (!node) continue;
      if (dpt) node.dpt = dpt; else delete node.dpt;
    }
    if (typeof res.modified === 'string') dv.modified = res.modified;
    const pm = res.projectModified ?? keyed.projectModified;
    if (typeof pm === 'string') d.project.modified = pm;
    if (res.loaded && typeof res.loaded === 'object') dv.loaded = res.loaded;
    else if (dv.loaded?.groups) { const { groups: _g, ...rest } = dv.loaded; dv.loaded = rest; }
    return true;
  }
  async function afterLinkChange(x, devId, res, gas, { reload = false, keyed, onDone, renamed = false } = {}) {
    const d = rootOf(x);
    for (let i = 0; i < 5 && (d.refreshPending ?? 0) > 0; i++) { try { await d.refreshing; } catch { } }
    const dv0 = d.project?.devices.find((v) => v.id === devId);
    const before = dv0 ? dv0.links ?? {} : undefined;
    if (!adoptLinkResult(d, devId, res, gas, keyed)) { const r = await afterLinks(d); onDone?.(); return r; }
    if (sh.refreshGaLengths) sh.refreshGaLengths(d, gas); else resetGaLengths(d);
    if (reload) { loadAssocs(d); if (d.lowerOpen) loadAssocs(d.lower); }
    if (!isActive(d.id)) { onDone?.(); return undefined; }
    renderWindow(d);
    d.linkRows = changedLinkRows(d, devId, before, res, keyed, renamed);
    try {
      const drawn = deviceDraws;
      onDone?.();
      if (deviceDraws === drawn) redrawDevice(d);
    } finally { d.linkRows = null; }
    ctx.renderProps();
    return undefined;
  }
  async function adoptHistoryLinks(x, lk) {
    const d = rootOf(x);
    const devs = lk?.devices;
    if (!d?.project || !Array.isArray(devs) || !devs.length || !Array.isArray(lk.gas) || !Array.isArray(lk.keyedAdd) || !Array.isArray(lk.keyedDrop)) return false;
    for (let i = 0; i < 5 && (d.refreshPending ?? 0) > 0; i++) { try { await d.refreshing; } catch { } }
    if (P.data.get(d.id) !== d || !d.project) return false;
    if (!devs.every((e) => e && typeof e.id === 'string' && e.links && typeof e.links === 'object' && d.project.devices.some((v) => v.id === e.id))) return false;
    const keyed = { keyedAdd: lk.keyedAdd, keyedDrop: lk.keyedDrop, projectModified: lk.projectModified };
    const before = new Map(devs.map((e) => [e.id, d.project.devices.find((v) => v.id === e.id).links ?? {}]));
    for (const e of devs) {
      const cur = d.project.devices.find((v) => v.id === e.id).loaded;
      const res = e.loaded && typeof e.loaded === 'object' ? e : { ...e, ...(cur && { loaded: cur }) };
      adoptLinkResult(d, e.id, res, lk.gas, keyed);
    }
    if (sh.refreshGaLengths) sh.refreshGaLengths(d, lk.gas); else resetGaLengths(d);
    loadAssocs(d);
    if (d.lowerOpen) loadAssocs(d.lower);
    if (!isActive(d.id)) return true;
    renderWindow(d);
    const specs = devs.map((e) => changedLinkRows(d, e.id, before.get(e.id), e, keyed));
    d.linkRows = specs.every(Boolean) ? { list: specs } : null;
    try { redrawDevice(d); } finally { d.linkRows = null; }
    ctx.renderProps();
    return true;
  }
  async function adoptHistoryValues(x, vl) {
    const d = rootOf(x);
    const devs = vl?.devices;
    if (!d?.project || !Array.isArray(devs) || !devs.length) return false;
    const known = (e) => e && typeof e.id === 'string' && e.loaded && typeof e.loaded === 'object' && d.project.devices.some((v) => v.id === e.id);
    if (!devs.every(known)) return false;
    for (let i = 0; i < 5 && (d.refreshPending ?? 0) > 0; i++) { try { await d.refreshing; } catch { } }
    if (P.data.get(d.id) !== d || !d.project) return false;
    const stateOf = (id) => ctx.tabs.find((tb) => tb.key === tabKey(d.id, id))?.state;
    const read = async (st) => {
      for (let i = 0; i < 3; i++) {
        if (inputPending(st)) return { pending: true };
        const was = [st.changedAt, st.lastSaved];
        const stored = await fetchState(sourceOf(api, st), st.pid, st.appId);
        if (!stored) return null;
        if (inputPending(st)) return { pending: true };
        if (st.changedAt === was[0] && st.lastSaved === was[1]) return { stored };
      }
      return null;
    };
    const open = devs.map((e) => [e, stateOf(e.id)]).filter(([, st]) => st?.model);
    const got = await Promise.all(open.map(([, st]) => read(st)));
    if (got.some((r) => !r) || P.data.get(d.id) !== d || !d.project || !devs.every(known)) return false;
    for (const e of devs) {
      const dv = d.project.devices.find((v) => v.id === e.id);
      dv.loaded = e.loaded;
      if (typeof e.modified === 'string') dv.modified = e.modified;
    }
    if (typeof vl.projectModified === 'string') d.project.modified = vl.projectModified;
    sh.markGaLengthsStale?.(d);
    const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
    const rows = [];
    const marks = new Set();
    const whole = [];
    open.forEach(([e, st], i) => {
      const r = got[i];
      if (r.pending) { st.changedAt = e.changedAt ?? st.changedAt; setStatus(t(UNDO_VALUES_PENDING), 'hint'); return; }
      const before = st.values;
      const model = st.model;
      takeStored(st, r.stored);
      const rs = [...new Set([...Object.keys(before), ...Object.keys(st.values)])].filter((k) => !same(before[k], st.values[k]));
      if (!rs.length) return;
      const plain = !!ctx.showValues && !!ctx.patchDevice && st.model === model && !st.calcOpen && !st.calcRejected && assignHistory(st.values) !== undefined && !assignsUnstable(st.values)
        && rs.every((k) => plainRef(st.model, k, st.template ?? null));
      if (!plain) { whole.push(st); return; }
      rows.push({ st, rs });
      if (rs.some((k) => atStandard(st.model, st.defaults, k, before[k]) !== atStandard(st.model, st.defaults, k, st.values[k]))) marks.add(st);
    });
    if (!isActive(d.id)) return true;
    renderWindow(d);
    if (rows.length) ctx.showValues(rows, marks, { props: false });
    for (const st of whole) { if (ctx.repaintDevice) ctx.repaintDevice(st); else ctx.render?.(true); }
    ctx.renderProps();
    return true;
  }
  function changedLinkRows(d, devId, before, res, keyed, renamed = false) {
    const after = d.project?.devices.find((v) => v.id === devId)?.links;
    if (!before || !after) return null;
    const add = res?.keyedAdd ?? keyed?.keyedAdd;
    const drop = res?.keyedDrop ?? keyed?.keyedDrop;
    if (add?.length || drop?.length) return null;
    const keys = new Set();
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if ((before[k] ?? []).join('\u0000') !== (after[k] ?? []).join('\u0000')) keys.add(k);
    }
    return { dev: devId, keys, ...(renamed && { names: true }) };
  }
  const linksOfState = (st) => {
    const dv = st?.prj ? P.data.get(st.prj)?.project?.devices.find((x) => x.id === st.dev) : null;
    return dv?.links ?? null;
  };
  const linkGuard = createLinkGuard(ctx, {
    linksOf: linksOfState,
    koText: (k) => koLine(k),
    gaText: (st, id) => { const f = G.find(P.data.get(st.prj), id); return f ? `${f.level === 'ga' ? f.text : ''} ${f.node?.name ?? ''}`.trim() : id; },
    deviceName: (st) => { const dv = P.data.get(st.prj)?.project?.devices.find((x) => x.id === st.dev); return dv ? deviceLabel(dv) : ''; },
    wrap: (st, info, fn) => undoWrap(P.data.get(st.prj), st.dev, info, fn),
    after: (st) => afterLinks(P.data.get(st.prj)),
  });

  let deviceDraws = 0;
  const updateRowsAt = (slot, lr, st) => (lr.list ?? [lr]).every((sp) => ctx.updateLinkRows?.(slot, { dev: sp.dev, keys: sp.keys, st, names: sp.names }));
  function drawState(d, st, only = null) {
    const lr = d.linkRows;
    if (!lr) { if (only) ctx.render(true, only, only); else ctx.render(true); return; }
    const shown = { main: only !== 'split' && (ctx.mainShown?.() ?? true), split: only !== 'main' && (ctx.splitShown?.() ?? true) };
    const todo = Object.keys(shown).filter((a) => shown[a]);
    const open = todo.filter((a) => !updateRowsAt(a, lr, st));
    if (open.length === 0 && todo.length) return;
    if (open.length === 2 || !todo.length) { if (only) ctx.render(true, only, only); else ctx.render(true); return; }
    ctx.render(true, open[0], open[0]);
  }
  function redrawDevice(d) {
    deviceDraws++;
    syncDeviceTabs(d);
    if (!isActive(d.id)) return;
    const up = ctx.view === 'device' && P.upperState?.prj === d.id && P.upperState.model ? P.upperState : null;
    if (up) withState(up, () => drawState(d, up));
    const lo = P.lowerState;
    if (lo && lo !== up && lowerDevOf(d) === lo.dev && !(d.linkRows && lo.model && withState(lo, () => updateRowsAt('split', d.linkRows, lo)))) renderLowerDevice(d);
  }

  function redrawAfterRename(d, devId) {
    if (!isActive(d.id)) return;
    renderWindow(d);
    d.linkRows = { dev: devId, keys: new Set(), names: true };
    try { redrawDevice(d); } finally { d.linkRows = null; }
    ctx.renderProps();
  }

  function redrawDeviceOf(d, st) {
    if (!isActive(d.id) || !st?.model) return;
    if (st === P.upperState && ctx.view === 'device') withState(st, () => ctx.render(true));
    else if (st === P.lowerState && lowerDevOf(d) === st.dev) renderLowerDevice(d);
  }

  async function linkRequest(d, found, coms, call) {
    const r = await linkAsking(call);
    if (r.ok) return true;
    if (r.cancelled) { setStatus(t('Die Verknüpfung wird nicht durchgeführt.')); return false; }
    const e = r.error;
    if (e.status === 409 && e.data?.code === 'objectSize') {
      const what = coms.map((c) => (c.name ? (c.fn ? `${c.name} (${c.fn})` : c.name) : c.label ?? String(c.number ?? c.com))).join(', ');
      await linkMessage({ kind: 'error', title: t('Validierung fehlgeschlagen'), sub: t('Gruppenadresse „{ga}“ mit „{coms}“ verbunden.', { ga: found.map((g) => gaLabelOf(g.text, g.node.name)).join(', '), coms: what }), text: e.message });
      setStatus(t('Nicht verknüpft: {error}', { error: e.message }));
      return false;
    }
    setStatus(t('Nicht verknüpft: {error}', { error: e.message }), e);
    return false;
  }

  async function linkCom(d, devId, o) {
    if (sh.refuseBusy(d, devId)) return false;
    const coms = o.coms ?? [{ com: o.com, number: o.number, label: o.label, name: o.name, fn: o.fn }];
    const ids = o.gas ?? [o.ga];
    const send = !!o.send;
    const found = ids.map((id) => G.find(d, id));
    if (!coms.length || found.some((f) => f?.level !== 'ga')) { setStatus(t('Nur Gruppenadressen können mit Kommunikationsobjekten verknüpft werden.'), 'hint'); return false; }
    const links = d.project.devices.find((x) => x.id === devId)?.links ?? {};
    const nr = coms[0].number ?? coms[0].com;
    const f = found[0];
    const fresh = coms.some((c) => ids.some((id) => !(links[c.com] ?? []).includes(id)));
    if (!fresh && (!send || (links[coms[0].com] ?? [])[0] === ids[0])) {
      setStatus(send ? t('{ga} ist bereits die sendende Gruppenadresse von Kommunikationsobjekt {nr}.', { ga: f.text, nr })
        : coms.length === 1 && ids.length === 1 ? t('Kommunikationsobjekt {nr} ist bereits mit {ga} verknüpft.', { ga: f.text, nr }) : t('Bereits verknüpft.'));
      return false;
    }
    const body = { ...(coms.length > 1 ? { coms: coms.map((c) => c.com) } : { com: coms[0].com }), ...(ids.length > 1 ? { gas: ids } : { ga: ids[0] }), ...(send && { send: true }) };
    let res = null;
    const call = async (adoptDpt, mixedDpt) => { res = await api.projects.devices.link(d.id, devId, { ...body, ...(adoptDpt && { adoptDpt: true }), ...(mixedDpt && { mixedDpt: true }) }); };
    const done = o.inStep ? await linkRequest(d, found, coms, call)
      : await undoWrap(d, devId, { label: linkLabel(coms, ids, f.text, send), parts: ['links', 'gaDpts'], gas: ids, jump: (o.assoc && assocJump(d, ids[0], devId, coms[0].com)) || comJump(d, devId, ids[0], coms[0].com), area: o.area }, () => linkRequest(d, found, coms, call));
    if (!done) return false;
    if (o.remember && !send) {
      const num = (x) => (x.main ? gaNumber(x.main, x.middle, x.node) : Number(x.node.address));
      const top = found.reduce((a, b) => (num(b) > num(a) ? b : a));
      rootOf(d).lastLinkGa = top.node.id;
      delete rootOf(d).lastLinkAddr;
    }
    await afterLinkChange(d, devId, res, ids, { reload: true, onDone: o.onDone, renamed: o.renamed });
    if (send) setStatus(t('{ga} ist jetzt die sendende Gruppenadresse von Kommunikationsobjekt {nr}.', { ga: f.text, nr }));
    else if (coms.length > 1) setStatus(t('{n} Kommunikationsobjekte mit {ga} verknüpft.', { n: coms.length, ga: f.text }));
    else if (ids.length > 1) setStatus(t('Kommunikationsobjekt {nr} mit {n} Gruppenadressen verknüpft.', { nr, n: ids.length }));
    else setStatus(t('Kommunikationsobjekt {nr} mit {ga} verknüpft.', { ga: f.text, nr }));
    return true;
  }

  function comJump(d, devId, ga, com) {
    const root = rootOf(d);
    const shown = [root, root.lowerOpen ? root.lower : null].some((p) => p && devShown(p, { dev: devId }));
    return (!sh.hasDeviceTree(root) && !shown && assocJump(root, ga, devId, com)) || { kind: 'com', com };
  }
  function doneAfterDrop(d, devId, com, ga) {
    return () => {
      const root = rootOf(d);
      const shown = [root, root.lowerOpen ? root.lower : null].some((p) => p && devShown(p, { dev: devId }));
      if (!sh.hasDeviceTree(d) && !shown) { nav(d, { kind: 'ga', ga }); return; }
      showLinkedCom(d, devId, com);
    };
  }

  async function moveLinkCom(d, devId, c, from, to, onDone = doneAfterDrop(d, devId, c.com, to)) {
    if (sh.refuseBusy(d, devId)) return false;
    const f = G.find(d, to);
    if (f?.level !== 'ga') { setStatus(t('Nur Gruppenadressen können mit Kommunikationsobjekten verknüpft werden.'), 'hint'); return false; }
    const nr = c.number ?? c.com;
    const links = d.project.devices.find((x) => x.id === devId)?.links ?? {};
    if (to === from) return false;
    if ((links[c.com] ?? []).includes(to)) { setStatus(t('Kommunikationsobjekt {nr} ist bereits mit {ga} verknüpft.', { ga: f.text, nr })); return false; }
    let res = null;
    const moved = await undoWrap(d, devId, { label: undoLabel(UNDO_MOVE, { num: nr, ga: f.text }), parts: ['links', 'gaDpts'], gas: [from, to], jump: assocJump(d, from, devId, c.com) ?? { kind: 'com', com: c.com } },
      () => linkRequest(d, [f], [c], async (adoptDpt, mixedDpt) => { res = await api.projects.devices.moveLink(d.id, devId, c.com, from, { to, adoptDpt, mixedDpt }); }));
    if (!moved) return false;
    await afterLinkChange(d, devId, res, [from, to], { reload: true, onDone });
    setStatus(t('Verknüpfung von Kommunikationsobjekt {nr} mit {from} nach {ga} verschoben.', { nr, from: G.find(d, from)?.text ?? from, ga: f.text }));
    return true;
  }

  async function moveLinksCom(d, entries, from, to) {
    const f = G.find(d, to);
    if (f?.level !== 'ga') { setStatus(t('Nur Gruppenadressen können mit Kommunikationsobjekten verknüpft werden.'), 'hint'); return false; }
    if (to === from) return false;
    if (entries.some((e) => sh.refuseBusy(d, e.dev))) return false;
    const linksOf = (dev) => d.project.devices.find((x) => x.id === dev)?.links ?? {};
    const rest = entries.filter((e) => !(linksOf(e.dev)[e.com] ?? []).includes(to));
    if (!rest.length) { setStatus(t('Bereits verknüpft.')); return false; }
    const ops = rest.map((e) => ({ op: 'move', device: e.dev, com: e.com, from, to }));
    const coms = rest.map((e) => ({ com: e.com, number: e.number, label: e.label, name: e.label }));
    const devId = rest[0].dev;
    let res = null;
    const moved = await undoWrap(d, devId, { label: undoLabel(UNDO_MOVE_MANY, { n: rest.length, ga: f.text }), parts: ['links', 'gaDpts'], gas: [from, to], jump: assocJump(d, from, devId, rest[0].com) ?? { kind: 'com', com: rest[0].com } },
      () => linkRequest(d, [f], coms, async (adoptDpt, mixedDpt) => { res = await api.projects.devices.batchLinks(d.id, ops, { adoptDpt, mixedDpt }); }));
    if (!moved) return false;
    const results = res?.results ?? [];
    const keyed = { keyedAdd: res?.keyedAdd, keyedDrop: res?.keyedDrop, projectModified: res?.projectModified };
    for (const dev of new Set(rest.map((e) => e.dev))) {
      const mine = results.filter((r) => r.device === dev);
      const last = mine.at(-1);
      await afterLinkChange(d, dev, last && { ...last, dpts: Object.assign({}, ...mine.map((r) => r.dpts ?? {})) }, [from, to], { reload: dev === devId, keyed });
    }
    doneAfterDrop(d, devId, rest[0].com, to)();
    if (rest.length < entries.length) setStatus(t('Nach {ga} verschoben: {n} von {total} Verknüpfungen, die übrigen bestanden dort schon.', { ga: f.text, n: rest.length, total: entries.length }));
    else setStatus(tn(rest.length, 'Verknüpfung von Kommunikationsobjekt {nr} mit {from} nach {ga} verschoben.', '{n} Verknüpfungen nach {ga} verschoben.', { nr: rest[0].number ?? rest[0].com, from: G.find(d, from)?.text ?? from, ga: f.text }));
    return true;
  }

  async function linkLinksCom(d, entries, to) {
    const f = G.find(d, to);
    if (f?.level !== 'ga') { setStatus(t('Nur Gruppenadressen können mit Kommunikationsobjekten verknüpft werden.'), 'hint'); return false; }
    if (entries.some((e) => sh.refuseBusy(d, e.dev))) return false;
    const linksOf = (dev) => d.project.devices.find((x) => x.id === dev)?.links ?? {};
    const rest = entries.filter((e) => !(linksOf(e.dev)[e.com] ?? []).includes(to));
    if (!rest.length) { setStatus(entries.length === 1 ? t('Kommunikationsobjekt {nr} ist bereits mit {ga} verknüpft.', { nr: entries[0].number ?? entries[0].com, ga: f.text }) : t('Bereits verknüpft.')); return false; }
    if (entries.length === 1) {
      const [e] = rest;
      return linkCom(d, e.dev, { com: e.com, number: e.number, label: e.label, name: e.label, ga: to, onDone: doneAfterDrop(d, e.dev, e.com, to) });
    }
    const ops = rest.map((e) => ({ op: 'link', device: e.dev, com: e.com, ga: to }));
    const coms = rest.map((e) => ({ com: e.com, number: e.number, label: e.label, name: e.label }));
    const devId = rest[0].dev;
    let res = null;
    const done = await undoWrap(d, devId, { label: undoLabel(UNDO_LINK_MANY_COS, { n: rest.length, ga: f.text }), parts: ['links', 'gaDpts'], gas: [to], jump: comJump(d, rest[0].dev, to, rest[0].com) },
      () => linkRequest(d, [f], coms, async (adoptDpt, mixedDpt) => { res = await api.projects.devices.batchLinks(d.id, ops, { adoptDpt, mixedDpt }); }));
    if (!done) return false;
    const results = res?.results ?? [];
    const keyed = { keyedAdd: res?.keyedAdd, keyedDrop: res?.keyedDrop, projectModified: res?.projectModified };
    for (const dev of new Set(rest.map((e) => e.dev))) {
      const mine = results.filter((r) => r.device === dev);
      const last = mine.at(-1);
      await afterLinkChange(d, dev, last && { ...last, dpts: Object.assign({}, ...mine.map((r) => r.dpts ?? {})) }, [to], { reload: dev === devId, keyed });
    }
    doneAfterDrop(d, devId, rest[0].com, to)();
    if (rest.length < entries.length) setStatus(t('Mit {ga} verknüpft: {n} von {total} Verknüpfungen, die übrigen bestanden dort schon.', { ga: f.text, n: rest.length, total: entries.length }));
    else setStatus(t('{n} Kommunikationsobjekte mit {ga} verknüpft.', { n: rest.length, ga: f.text }));
    return true;
  }

  async function unlinkCom(d, devId, { com, number, ga, name, label: cl, assoc, area }) {
    if (sh.refuseBusy(d, devId)) return false;
    const text = G.find(d, ga)?.text ?? ga;
    const nr = number ?? com;
    const co = { com, number, name, label: cl };
    const label = comName(co) ? undoLabel(UNDO_UNLINK, { num: nr, name: comName(co), ga: text }) : undoLabel(UNDO_UNLINK_NONAME, { num: nr, ga: text });
    const assocs = dropAssocRows(d, (a, g) => a.device === devId && a.com === com && g === ga);
    let res = null;
    let ok = false;
    try {
      ok = await undoWrap(d, devId, { label, parts: ['links'], jump: (assoc && assocJump(d, ga, devId, com)) || { kind: 'com', com }, area }, async () => {
        try { res = await api.projects.devices.unlink(d.id, devId, com, ga); return true; } catch (e) {
          setStatus(t('Verknüpfung nicht gelöst: {error}', { error: e.message }), e);
          return false;
        }
      });
    } catch (e) { assocs?.(false); throw e; }
    if (!ok) { assocs?.(false); return false; }
    assocs?.(true);
    await afterLinkChange(d, devId, res, [ga]);
    setStatus(t('Verknüpfung von Kommunikationsobjekt {nr} mit {ga} gelöst.', { nr, ga: text }));
    return true;
  }

  async function unlinkMany(d, devId, coms) {
    const out = { res: null, gas: new Set(), done: 0, keyed: {} };
    if (coms.length > 1 && api.projects.devices.batchLinks) {
      try {
        const r = await api.projects.devices.batchLinks(d.id, coms.map((c) => ({ op: 'unlink', device: devId, com: c.com })));
        const results = r?.results ?? [];
        out.keyed = { keyedAdd: r?.keyedAdd, keyedDrop: r?.keyedDrop, projectModified: r?.projectModified };
        for (const x of results) for (const g of x.removed ?? []) out.gas.add(g);
        out.res = results.findLast?.((x) => x.device === devId) ?? results.at(-1) ?? null;
        out.done = coms.length;
        return out;
      } catch (e) {
        if (!(e?.status === 404 && e.data?.index === undefined)) throw Object.assign(e, { partial: { res: null, gas: new Set(), done: 0 } });
      }
    }
    for (const c of coms) {
      try {
        out.res = await api.projects.devices.unlink(d.id, devId, c.com);
        for (const g of out.res?.removed ?? []) out.gas.add(g);
        out.done++;
      } catch (e) { throw Object.assign(e, { partial: out }); }
    }
    return out;
  }

  async function unlinkLinks(d, entries) {
    const linksOf = (dev) => d.project.devices.find((x) => x.id === dev)?.links ?? {};
    const rest = entries.filter((e) => (linksOf(e.dev)[e.com] ?? []).includes(e.ga));
    if (!rest.length) return false;
    if (rest.length === 1) { const [e] = rest; return unlinkCom(d, e.dev, { com: e.com, number: e.number, ga: e.ga, name: e.name, label: e.label, assoc: e.assoc }); }
    if ([...new Set(rest.map((e) => e.dev))].some((dev) => sh.refuseBusy(d, dev))) return false;
    const mark = (e) => `${e.dev}\n${e.com}\n${e.ga}`;
    const gone = new Set(rest.map(mark));
    const assocs = dropAssocRows(d, (a, g) => gone.has(`${a.device}\n${a.com}\n${g}`));
    const [first] = rest;
    const ops = rest.map((e) => ({ op: 'unlink', device: e.dev, com: e.com, ga: e.ga }));
    let res = null;
    let ok = false;
    try {
      ok = await undoWrap(d, first.dev, { label: undoLabel(UNDO_UNLINK_MANY, { n: rest.length }), parts: ['links'], jump: (first.assoc && assocJump(d, first.ga, first.dev, first.com)) || { kind: 'com', com: first.com } }, async () => {
        try { res = await api.projects.devices.batchLinks(d.id, ops); return true; } catch (e) {
          setStatus(t('Verknüpfung nicht gelöst: {error}', { error: e.message }), e);
          return false;
        }
      });
    } catch (e) { assocs?.(false); throw e; }
    if (!ok) { assocs?.(false); return false; }
    assocs?.(true);
    const results = res?.results ?? [];
    const keyed = { keyedAdd: res?.keyedAdd, keyedDrop: res?.keyedDrop, projectModified: res?.projectModified };
    const gas = [...new Set(rest.map((e) => e.ga))];
    for (const dev of new Set(rest.map((e) => e.dev))) await afterLinkChange(d, dev, results.findLast((r) => r.device === dev), gas, { keyed });
    setStatus(t('Verknüpfungen von {n} Kommunikationsobjekten getrennt.', { n: rest.length }));
    return true;
  }

  async function unlinkAssocs(x, row) {
    const d = rootOf(x);
    if (!row) return false;
    const marks = x.assocMarks ?? [];
    const rows = marks.length > 1 && marks.includes(row.key) ? sh.assocRows(x).filter((r) => marks.includes(r.key) && !r.bus && r.com && r.ga === row.ga)
      : row.bus || !row.com ? [] : [row];
    return unlinkLinks(d, rows.map((r) => ({ dev: r.dev, com: r.com, number: r.number, ga: r.ga, assoc: true })));
  }

  async function unlinkAll(d, devId, coms, area = null) {
    if (!coms.length) return false;
    if (sh.refuseBusy(d, devId)) return false;
    const keys = new Set(coms.map((c) => c.com));
    const assocs = dropAssocRows(d, (a) => a.device === devId && keys.has(a.com));
    const label = coms.length === 1 ? undoLabel(UNDO_UNLINK_ALL, { num: comNr(coms[0]) }) : undoLabel(UNDO_UNLINK_MANY, { n: coms.length });
    const release = ctx.projectUndo?.hold?.(d.id);
    let out = null;
    let failed = null;
    try {
      failed = await undoWrap(d, devId, { label, parts: ['links'], jump: { kind: 'com', com: coms[0].com }, area }, async () => {
        try { out = await unlinkMany(d, devId, coms); return null; } catch (e) {
          setStatus(t('Verknüpfung nicht gelöst: {error}', { error: e.message }), e);
          return e.partial ?? { done: 0 };
        }
      });
    } catch (e) { assocs?.(false); throw e; } finally { release?.(); }
    if (failed) {
      assocs?.(false);
      if (failed.done) await afterLinks(d);
      return false;
    }
    assocs?.(true);
    await afterLinkChange(d, devId, out.res, [...out.gas], { keyed: out.keyed });
    setStatus(coms.length === 1 ? t('Verknüpfungen von Kommunikationsobjekt {nr} getrennt.', { nr: coms[0].number ?? coms[0].com })
      : t('Verknüpfungen von {n} Kommunikationsobjekten getrennt.', { n: coms.length }));
    return true;
  }

  function plannedGaText(d, create) {
    if (G.isFree(d)) return String(create.address);
    let base = create.parent ? G.find(d, create.parent)?.text ?? '' : '';
    for (const g of create.groups ?? []) {
      const prev = g.parent ? G.find(d, g.parent)?.text : base;
      base = prev ? `${prev}/${g.address}` : String(g.address);
    }
    return base ? `${base}/${create.address}` : String(create.address);
  }

  async function linkDialog(d, dv, coms, area = null) {
    if (sh.refuseBusy(d, dv.id)) return false;
    if (!d.dpts) { try { d.dpts = await api.projects.dpts(d.id); } catch { } }
    const bits = new Map((d.dpts ?? []).map((x) => [x.id, x.bits]));
    if (coms.length > 1) coms = [...coms].sort((a, b) => (Number.isFinite(a.number) && Number.isFinite(b.number) ? a.number - b.number : 0));
    const size = coms.length > 1 ? (Number.isFinite(coms[0].bits) ? coms[0].bits : null) : coms.map((c) => c.bits).find((b) => Number.isFinite(b)) ?? null;
    const sizeOf = (g) => (g.dpt ? bits.get(g.dpt) ?? null : null);
    const gas = G.choices(d, (g) => { const b = sizeOf(g); return !(size !== null && b !== null && b !== size); });
    const refused = size === null ? [] : G.refused(d, (g) => {
      const b = sizeOf(g);
      return b !== null && b !== size ? { dpt: dptNumbers(d.dpts, g.dpt), size: bitsText(b), reason: t('passt nicht zu den Kommunikationsobjekten ({size})', { size: bitsText(size) }) } : null;
    });
    const isFreeView = G.isFree(d);
    const fromSel = [d, d.lower].map((x) => (x?.panel === 'groups' && x.sel?.kind === 'ga' ? G.holderOf(d, x.sel.ga) : null)).find(Boolean);
    const holder = isFreeView ? null : fromSel ?? G.holderOf(d, (dv.links?.[coms[0]?.com] ?? [])[0]) ?? G.firstHolder(d);
    const next = G.nextLinkStart(d, rootOf(d).lastLinkGa, rootOf(d).lastLinkAddrBase === rootOf(d).lastLinkGa ? rootOf(d).lastLinkAddr : null);
    const layout = G.linkLayout(d, next?.holder ?? holder);
    if (next?.first) layout.first = next.first;
    const r = await openLinkDialog({ onRemember: (addr) => { rootOf(d).lastLinkAddr = addr; rootOf(d).lastLinkAddrBase = rootOf(d).lastLinkGa; }, device: deviceLabel(dv), coms, gas, refused, tip: { assocs: (ga, opt) => tipAssocs(d, ga, opt), dpt: (id) => gaTipDpt(d, id) }, size: size === null ? '' : bitsText(size), layout, twoLevel: G.twoLevel(d), gaStyle: gaStyleOf(d.project.groupAddresses), placeholder: coms.length ? coms[0].fn || coms[0].name || '' : '', suggestions: coms.length ? { fn: coms[0].fn || '', name: coms[0].name || '' } : null,
      series: { byAddr: G.addressMap(d, (dpt) => bits.get(dpt) ?? null), step: (a) => G.nextLinkStart(d, null, a)?.first ?? null } });
    if (!r) return false;
    if (coms.length > 1) return linkSeries(d, dv, coms, r, bits, area);
    if (!r.create && !r.name) return linkCom(d, dv.id, { coms, gas: [r.ga], remember: true, ...(area && { area }) });
    if (!r.create) {
      const allLinked = () => { const links = d.project.devices.find((x) => x.id === dv.id)?.links ?? {}; return coms.every((c) => (links[c.com] ?? []).includes(r.ga)); };
      const renameLabelOnly = allLinked();
      const object = renameLabelOnly ? renameObject(d, r.ga) : null;
      const label = () => (renameLabelOnly ? renameLabel(d, r.ga) : linkLabel(coms, [r.ga], G.find(d, r.ga)?.text ?? '', false));
      return undoWrap(d, dv.id, { label, ...(object && { object }), parts: ['links', 'gaDpts'], gas: [r.ga], jump: { kind: 'com', com: coms[0].com }, area }, async (h) => {
        const renameOnly = allLinked();
        try { await api.projects.groupAddresses.update(d.id, r.ga, { name: r.name }); } catch (e) {
          try { await refresh(d); } catch { }
          setStatus(renameOnly ? e.message : t('Nicht verknüpft: {error}', { error: e.message }), e);
          return false;
        }
        for (let i = 0; i < 5 && (rootOf(d).refreshPending ?? 0) > 0; i++) { try { await rootOf(d).refreshing; } catch { } }
        const node = G.find(rootOf(d), r.ga)?.node;
        if (node) node.name = r.name;
        if (allLinked()) { redrawAfterRename(d, dv.id); setStatus(renamedText(d, r.ga)); return true; }
        const ok = await linkCom(d, dv.id, { coms, gas: [r.ga], inStep: true, remember: true, renamed: true });
        if (!ok) { redrawAfterRename(d, dv.id); h.cancel(); }
        return ok;
      });
    }
    let ga = null;
    const label = () => linkLabel(coms, [ga], (ga ? G.find(d, ga)?.text : null) ?? plannedGaText(d, r.create), false);
    return undoWrap(d, dv.id, { label, parts: ['links', 'gaDpts', 'nodes'], jump: { kind: 'com', com: coms[0].com }, area }, async (h) => {
      try { ga = await G.addChain(d, r.create, (id) => h.created([id])); } catch (e) {
        try { await refresh(d); } catch { }
        redrawAfterRename(d, dv.id);
        setStatus(t('Nicht verknüpft: {error}', { error: e.message }), e);
        return false;
      }
      try { await refresh(d); } catch { }
      const ok = await linkCom(d, dv.id, { coms, gas: [ga], inStep: true, remember: true });
      if (!ok) { redrawAfterRename(d, dv.id); h.cancel(); }
      return ok;
    });
  }

  async function linkSeries(d, dv, coms, r, bits, area = null) {
    const devId = dv.id;
    const linksNow = () => d.project.devices.find((x) => x.id === devId)?.links ?? {};
    const state = { created: 0, linked: 0, lastGa: null, found: [] };
    let firstText = r.ga ? G.find(d, r.ga)?.text ?? '' : plannedGaText(d, r.create);
    const planOf = (first, startText) => {
      const layout = G.linkLayout(d);
      const byAddr = G.addressMap(d, (dpt) => bits.get(dpt) ?? null);
      return { layout, byAddr, plan: planSeries({ coms, layout, byAddr: new Map(byAddr), step: (a) => G.nextLinkStart(d, null, a)?.first ?? null, start: startText, firstGa: first, source: linkNameSource(), pattern: r.pattern }) };
    };
    const renameLabelOnly = (() => {
      if (!r.ga || !r.name || !firstText) return false;
      const { plan } = planOf(r.ga, firstText);
      return !plan.error && (linksNow()[coms[0].com] ?? []).includes(r.ga) && plan.slots.slice(1).every((s) => s.ga && (linksNow()[s.c.com] ?? []).includes(s.ga));
    })();
    const label = () => (renameLabelOnly ? renameLabel(d, r.ga) : linkLabel(coms, [], firstText, false));
    const object = renameLabelOnly ? renameObject(d, r.ga) : null;
    let res = null;
    let touched = false;
    const drawTouched = () => { if (touched) redrawAfterRename(d, devId); };
    const ok = await undoWrap(d, devId, { label, ...(object && { object }), parts: ['links', 'gaDpts', 'nodes'], jump: { kind: 'com', com: coms[0].com }, area }, async (h) => {
      const fail = async (e, plain = false) => {
        try { await refresh(d); } catch { }
        drawTouched();
        setStatus(plain ? e.message : t('Nicht verknüpft: {error}', { error: e.message }), e);
        return false;
      };
      let first = r.ga;
      if (r.ga && r.name) { try { await api.projects.groupAddresses.update(d.id, r.ga, { name: r.name }); touched = true; } catch (e) { return fail(e, renameLabelOnly); } }
      if (r.create) {
        try { first = await G.addChain(d, r.create, (id) => h.created([id])); } catch (e) { touched = true; return fail(e); }
        state.created++;
        touched = true;
      }
      if (r.create || r.name) { try { await refresh(d); } catch { } }
      if (r.ga && r.name) { const node = G.find(rootOf(d), r.ga)?.node; if (node) node.name = r.name; }
      const startText = G.find(d, first)?.text;
      if (!startText) return fail(new Error(t('Gruppenadresse nicht gefunden.')));
      firstText = startText;
      const { layout, byAddr, plan } = planOf(first, startText);
      const ops = [];
      const targets = [];
      const push = (c, ga) => { targets.push({ c, ga }); if (!(linksNow()[c.com] ?? []).includes(ga)) ops.push({ op: 'link', device: devId, com: c.com, ga }); };
      push(coms[0], first);
      let stop = null;
      for (const slot of plan.slots.slice(1)) {
        if (slot.ga) { push(slot.c, slot.ga); continue; }
        const create = createFor(layout, slot.address);
        if (!create) { stop = t('Keine passende Gruppenadresse mehr frei.'); break; }
        const ids = [];
        try { await G.addChain(d, { ...create, ...(slot.name && { name: slot.name }) }, (id) => { ids.push(id); h.created([id]); }); } catch (e) { touched = true; stop = e.message; break; }
        noteCreated(layout, byAddr, slot.address, ids);
        state.created++;
        touched = true;
        push(slot.c, ids.at(-1));
      }
      if (!stop && plan.error) stop = t('Keine passende Gruppenadresse mehr frei.');
      if (state.created) { try { await refresh(d); } catch { } }
      if (!ops.length && r.ga && r.name && !stop) { state.renamedOnly = true; return true; }
      if (!ops.length) { drawTouched(); setStatus(stop ?? t('Bereits verknüpft.')); h.cancel(); return false; }
      if (ops.length > BATCH_MAX) { drawTouched(); setStatus(t('Nicht verknüpft: {error}', { error: t('Zu viele Verknüpfungen auf einmal.') })); h.cancel(); return false; }
      state.found = [...new Set(ops.map((o) => o.ga))].map((id) => G.find(d, id)).filter(Boolean);
      state.lastGa = targets.at(-1).ga;
      state.linked = ops.length;
      state.ids = [...new Set(ops.map((o) => o.ga))];
      const done = await linkRequest(d, state.found, ops.map((o) => coms.find((c) => c.com === o.com)), async (adoptDpt, mixedDpt) => {
        if (api.projects.devices.batchLinks) res = await api.projects.devices.batchLinks(d.id, ops, { adoptDpt, mixedDpt });
        else for (const o of ops) res = await api.projects.devices.link(d.id, devId, { com: o.com, ga: o.ga, ...(adoptDpt && { adoptDpt: true }), ...(mixedDpt && { mixedDpt: true }) });
      });
      if (!done) { drawTouched(); h.cancel(); return false; }
      if (stop) state.stop = stop;
      return true;
    });
    if (!ok) return false;
    if (state.renamedOnly) { redrawAfterRename(d, devId); setStatus(renamedText(d, r.ga)); return true; }
    rootOf(d).lastLinkGa = state.lastGa;
    delete rootOf(d).lastLinkAddr;
    const results = res?.results ?? null;
    const last = results ? (() => { const mine = results.filter((x) => x.device === devId); const l = mine.at(-1); return l && { ...l, dpts: Object.assign({}, ...mine.map((x) => x.dpts ?? {})) }; })() : res;
    await afterLinkChange(d, devId, last, state.ids, { reload: true, keyed: results ? { keyedAdd: res?.keyedAdd, keyedDrop: res?.keyedDrop, projectModified: res?.projectModified } : undefined, renamed: !!r.name });
    setStatus(state.stop ? t('{n} Kommunikationsobjekte verknüpft, {m} Gruppenadressen neu angelegt. Abbruch: {error}', { n: state.linked, m: state.created, error: state.stop })
      : t('{n} Kommunikationsobjekte verknüpft, {m} Gruppenadressen neu angelegt.', { n: state.linked, m: state.created }));
    return true;
  }

  function deleteComNode(x, n, parent) {
    const d = rootOf(x);
    if (n.key.startsWith('co:') && n.dragCom) {
      if (!n.dragCom.coms[0]?.gas) return true;
      unlinkAll(d, n.dragCom.dev, n.dragCom.coms.filter((c) => c.gas), areaOfPanel(x)).catch((e) => setStatus(e.message, e));
      return true;
    }
    if (n.key.startsWith('coga:')) {
      const [, devId, , ga] = n.key.split(':');
      const c = parent?.dragCom?.coms[0];
      if (koOf(x) === n.key && parent) x.treeKo = parent.key;
      if (c) unlinkCom(d, devId, { com: c.com, number: c.number, ga, name: c.name, label: c.label, area: areaOfPanel(x) }).catch((e) => setStatus(e.message, e));
      return true;
    }
    return false;
  }

  function dropGaOnCom(x, n, dt) {
    const d = rootOf(x);
    const gas = gaDragIds(dt);
    const c = n.dragCom;
    if (!gas.length || !c?.dev) return null;
    return linkCom(d, c.dev, { coms: c.coms, gas, remember: true, area: areaOfPanel(x), onDone: () => selectCom(x, n) });
  }
  const paneOf = (d, devId, area, fallback = d) => (area === 'split' && d.lowerOpen ? d.lower : area === 'main' ? d
    : [d, d.lowerOpen ? d.lower : null].find((p) => p && devShown(p, { dev: devId })) ?? fallback);
  function showLinkedCom(x, devId, com, area = null) {
    const d = rootOf(x);
    const dv = d.project.devices.find((v) => v.id === devId);
    if (!dv) return;
    const at = paneOf(d, devId, area, x);
    showDeviceCom(at, devId, koEntriesOf(d, dv)?.find((e) => e.com === com)?.id ?? null, devShown(at, { dev: devId }));
  }
  function selectCom(x, n) {
    const [, devId, coId] = n.key.split(':');
    x.treeKo = n.key;
    renderPane(x);
    showDeviceCom(x, devId, coId);
  }
  function prepDeviceCom(x, devId, coId, com = null, tab = 'coms') {
    const d = rootOf(x);
    let st = ctx.tabs.find((v) => v.key === tabKey(d.id, devId))?.state;
    if (!st) {
      const dv = d.project.devices.find((v) => v.id === devId);
      const entry = dv && entryOf(d, dv);
      if (!entry) return null;
      st = deviceState(d, dv, entry);
    }
    const area = x.isLower ? (st.split ??= {}) : st;
    area.tab = tab;
    if (coId || com) ctx.deviceSearchText?.clear(x.isLower ? 'split' : 'main', 'coms');
    setPanelTab(x, tab);
    if (coId && !(area.comSel ?? []).includes(coId)) { area.highlightCo = coId; area.comSel = [coId]; }
    if (coId) area.revealCo = coId;
    if (com && !st.model) area.jumpCom = com; else delete area.jumpCom;
    if (x.isLower) { delete area.hiddenTab; ctx.setLowerTab?.(st, tab); }
    return st;
  }
  const clearSearchOf = (x) => { if (x) P.win?.clearSearch(x.isLower ? 'lower' : 'upper'); };
  function openAssocDevice(x, r, opt = {}) {
    const d = rootOf(x);
    const dv = d.project.devices.find((v) => v.id === r.dev);
    if (!dv) return;
    sh.noteLeave(x);
    const coId = koEntriesOf(d, dv)?.find((e) => e.com === r.com)?.id ?? null;
    const target = !opt.split ? x : x !== d ? d : d.lowerOpen ? d.lower : null;
    clearSearchOf(target ?? d.lower);
    if (target) {
      if (target.isLower && !sh.hasDeviceTree(target)) sh.setPanel(target, sh.deviceViewOf(target));
      showDeviceCom(target, r.dev, coId, devShown(target, { dev: r.dev }) && !sh.routeAway(target), r.com);
      return;
    }
    const lo = d.lower;
    const st = prepDeviceCom(lo, r.dev, coId, r.com);
    if (!st) return;
    st.openMark = statusMark();
    if (!sh.hasDeviceTree(lo)) sh.setPanel(lo, sh.deviceViewOf(lo));
    sh.applySel(lo, { kind: 'dev', dev: r.dev });
    d.focus = 'lower';
    sh.setLower(d, lo.panel);
  }
  function jumpToKos(x, devId, coId, opt = {}) {
    const d = rootOf(x);
    const dv = d.project?.devices.find((v) => v.id === devId);
    if (!dv || !coId) return false;
    const target = !opt.second ? x : x !== d ? d : d.lowerOpen ? d.lower : null;
    const shown = !!target && devShown(target, { dev: devId });
    const st0 = shown ? ctx.tabs.find((v) => v.key === tabKey(d.id, devId))?.state : null;
    sh.noteLeave(shown && (target.isLower ? st0?.split : st0)?.tab === 'coms' ? target : x);
    if (target) { showDeviceCom(target, devId, coId, shown, null, true); return true; }
    const lo = d.lower;
    const st = prepDeviceCom(lo, devId, coId);
    if (!st) return false;
    st.openMark = statusMark();
    if (!sh.hasDeviceTree(lo)) sh.setPanel(lo, sh.deviceViewOf(lo));
    sh.applySel(lo, { kind: 'dev', dev: devId });
    d.focus = 'lower';
    sh.setLower(d, lo.panel);
    return true;
  }
  function jumpToReveal(x, devId, action, place) {
    const d = rootOf(x);
    const dv = d.project?.devices.find((v) => v.id === devId);
    if (!dv || !isRevealAction(action)) return false;
    const live = ctx.tabs.find((v) => v.key === tabKey(d.id, devId))?.state;
    if (!live && !entryOf(d, dv)) return false;
    const area = x.isLower ? 'split' : 'main';
    const shown = devShown(x, { dev: devId });
    const tab = extensionTabKey(action.slice(REVEAL_ACTION.length));
    const still = () => { const sel = (x.isLower ? d.lower : d).sel; return rootOf(x) === d && sel?.dev === devId && panelTabOf(x.isLower ? d.lower : d) === tab && (!x.isLower || d.lowerOpen); };
    if (!planReveal(ctx, live ?? { prj: d.id, dev: devId, appId: dv.appId }, area, action, place, still)) return false;
    sh.noteLeave(x);
    showDeviceCom(x, devId, null, shown, null, true, tab);
    return true;
  }
  function showDeviceCom(x, devId, coId, shown = false, com = null, step = false, tab = 'coms') {
    const d = rootOf(x);
    const st = prepDeviceCom(x, devId, coId, com, tab);
    if (!st) return;
    if (shown) { if (!step) ctx.pullDeviceHash?.(st, x.isLower ? 'split' : 'main'); } else { st.openMark = statusMark(); nav(x, { kind: 'dev', dev: devId }); }
    redrawDevice(d);
    const h0 = location.hash;
    if (shown && step) ctx.syncDeviceHash?.(st, x.isLower ? 'split' : 'main');
    const f = x.isLower ? 'lower' : 'upper';
    if (d.focus !== f) { d.focus = f; savePanes(d); P.win?.update({ focus: f }); }
    if (shown && step && location.hash === h0) ctx.navStepHere?.();
  }

  const koClips = new Map();
  const gasOfKo = (d, devId, com) => (d.project.devices.find((v) => v.id === devId)?.links?.[com] ?? []).filter((id) => G.find(d, id)?.level === 'ga');
  const koClipReason = (x) => (koClips.has(rootOf(x).id) ? '' : t('Es wurde kein Kommunikationsobjekt und keine Gruppenadresse kopiert.'));
  function appendGas(d, devId, target, ids, onDone, area = null) {
    const have = d.project.devices.find((v) => v.id === devId)?.links?.[target.com] ?? [];
    const fresh = ids.filter((id) => !have.includes(id));
    return linkCom(d, devId, { coms: [target], gas: fresh.length ? fresh : ids, onDone, ...(area && { area }) });
  }
  function copyFromDrag(x, dt, devId, target, onDone, area = null) {
    const d = rootOf(x);
    let c = null;
    try { c = JSON.parse(dt.getData(COM_DRAG_TYPE) || 'null'); } catch { c = null; }
    if (!c?.dev || !c.com || c.fromGa || !target?.com) return null;
    if (c.prj && c.prj !== d.id) { setStatus(t('Gruppenadressen lassen sich nur innerhalb eines Projekts kopieren.'), 'hint'); return null; }
    if (c.dev === devId && c.com === target.com) { setStatus(t('Ein Kommunikationsobjekt lässt sich nicht auf sich selbst kopieren.'), 'hint'); return null; }
    const gas = gasOfKo(d, c.dev, c.com);
    if (!gas.length) { setStatus(t('Kommunikationsobjekt {nr} hat keine Gruppenadressen.', { nr: c.number ?? c.com }), 'hint'); return null; }
    return appendGas(d, devId, target, gas, onDone, area);
  }
  function dropComOnCom(x, n, dt) {
    const c = n.dragCom;
    if (!c?.dev) return null;
    return copyFromDrag(x, dt, c.dev, c.coms[0], () => selectCom(x, n), areaOfPanel(x));
  }
  function copyKo(x, devId, c) {
    const d = rootOf(x);
    const gas = gasOfKo(d, devId, c.com);
    const nr = c.number ?? c.com;
    if (!gas.length) { setStatus(t('Kommunikationsobjekt {nr} hat keine Gruppenadressen.', { nr }), 'hint'); return false; }
    koClips.set(d.id, { kind: 'ko', dev: devId, com: c.com, number: nr, gas });
    setStatus(tn(gas.length, 'Kommunikationsobjekt {nr} mit 1 Gruppenadresse kopiert.', 'Kommunikationsobjekt {nr} mit {n} Gruppenadressen kopiert.', { nr }));
    return true;
  }
  function copyKoGa(x, devId, c, ga) {
    const d = rootOf(x);
    const f = G.find(d, ga);
    if (f?.level !== 'ga') { setStatus(t('Nichts ausgewählt.'), 'hint'); return false; }
    koClips.set(d.id, { kind: 'ga', dev: devId, com: c.com, number: c.number ?? c.com, gas: [ga] });
    setStatus(t('Gruppenadresse {ga} kopiert.', { ga: f.text }));
    return true;
  }
  function pasteKo(x, devId, c, onDone, area = null) {
    if (sh.frozen(x)) return null;
    if (sh.refuseBusy(x, devId)) return null;
    const d = rootOf(x);
    const clip = koClips.get(d.id);
    if (!clip) { setStatus(t('Es wurde kein Kommunikationsobjekt und keine Gruppenadresse kopiert.'), 'hint'); return null; }
    if (clip.kind === 'ko' && clip.dev === devId && clip.com === c.com) { setStatus(t('Ein Kommunikationsobjekt lässt sich nicht auf sich selbst kopieren.'), 'hint'); return null; }
    const ids = clip.gas.filter((id) => G.find(d, id)?.level === 'ga');
    if (!ids.length) { setStatus(t('Die kopierten Gruppenadressen gibt es nicht mehr.'), 'hint'); return null; }
    return appendGas(d, devId, c, ids, onDone, area);
  }
  function koNodeOf(x, key) {
    const [kind, devId, coId, ga] = key.split(':');
    if (kind !== 'co' && kind !== 'coga') return null;
    const d = rootOf(x);
    const dv = d.project.devices.find((v) => v.id === devId);
    const e = dv && koEntriesOf(d, dv)?.find((v) => v.id === coId);
    if (!e) return null;
    return { dev: devId, key: `co:${devId}:${coId}`, ga: kind === 'coga' ? ga : null,
      info: { com: e.com, number: e.number, name: e.name, fn: e.fn } };
  }
  const sendKoGa = (x, n) => (n.comGa ? linkCom(rootOf(x), n.comGa.dev, { com: n.comGa.com, number: n.comGa.number, ga: n.comGa.ga, send: true, area: areaOfPanel(x) }) : null);
  function unlinkKoGa(x, n) {
    const g = n.comGa;
    if (!g) return null;
    if (koOf(x) === n.key) x.treeKo = `co:${g.dev}:${n.key.split(':')[2]}`;
    return unlinkCom(rootOf(x), g.dev, { com: g.com, number: g.number, ga: g.ga, name: g.name, area: areaOfPanel(x) });
  }

  function dropComOnGa(d, ga, dt, more = null) {
    let c = null;
    try { c = JSON.parse(dt.getData(COM_DRAG_TYPE) || 'null'); } catch { c = null; }
    const gas = (Array.isArray(ga) ? ga : [ga]).filter(Boolean);
    if (!gas.length || !c?.dev || !c.com || (c.prj && c.prj !== d.id)) return null;
    if (more && !Array.isArray(ga) && !c.fromGa && Array.isArray(c.map) && c.map.length >= 2 && !mapFitsAll(d, c.map, gas)) {
      return mapDrop(d, { dt, targetGas: more.all(), targetTitle: more.title ?? null, focusGa: gas[0] });
    }
    const onDone = doneAfterDrop(d, c.dev, c.com, gas[0]);
    return linkCom(d, c.dev, { coms: Array.isArray(c.coms) && c.coms.length ? c.coms : [{ com: c.com, number: c.number }], gas, remember: true, onDone });
  }

  function mapFitsAll(d, kos, gaIds) {
    const sizes = new Set();
    for (const k of kos) { const b = mapBits(k); if (b) sizes.add(b); }
    for (const id of gaIds) { const b = mapBits({ dpt: G.find(d, id)?.node.dpt }) ?? d.gaLen?.get(id) ?? null; if (b) sizes.add(b); }
    return sizes.size <= 1;
  }

  function mapGaItem(d, id, bitsOf, usedBy) {
    const f = G.find(d, id);
    if (f?.level !== 'ga') return null;
    const dpt = f.node.dpt ?? '';
    const names = f.main ? [f.middle?.name, f.main.name] : [...(f.chain ?? [])].reverse().map((c) => c.name);
    const used = usedBy?.get(id) ?? [];
    return { key: mapGaKey(id), kind: 'ga', address: f.text, texts: [f.node.name ?? ''], context: names.filter(Boolean), dpt, bits: (dpt ? bitsOf.get(firstDpt(dpt)) : null) ?? d.gaLen?.get(id) ?? null,
      linked: used.map((x) => x.text), linkedKeys: used.map((x) => x.key), ref: { kind: 'ga', ga: id } };
  }
  function mapUsedBy(d) {
    const out = new Map();
    (sh.withKoMemo ?? ((fn) => fn()))(() => {
      for (const dv of d.project.devices) {
        const links = Object.entries(dv.links ?? {});
        if (!links.length) continue;
        const nums = new Map((koEntriesOf(d, dv) ?? []).map((e) => [e.com, e.number]));
        const addr = deviceAddressText(dv);
        for (const [com, list] of links) {
          const text = nums.has(com) ? t('{dev} KO {nr}', { dev: addr, nr: nums.get(com) }) : addr;
          for (const ga of list) { const a = out.get(ga) ?? []; a.push({ key: mapComKey(dv.id, com), text }); out.set(ga, a); }
        }
      }
    });
    return out;
  }
  function mapDrop(d, o) {
    const dt = o.dt;
    let c = null;
    try { c = JSON.parse(dt.getData(COM_DRAG_TYPE) || 'null'); } catch { c = null; }
    const read = { c, gaIds: gaSourceIds(dt), title: multiDragInfo(dt)?.head ?? multiDragInfo(dt)?.title ?? '' };
    return mapDropRun(d, o, read).catch((e) => { setStatus(t('Nicht verknüpft: {error}', { error: e?.message ?? String(e) }), e); return false; });
  }
  function tooManyTargets(total, page) {
    setStatus(t('Zu viele Ziele ({m}) – höchstens {n}: auf die erste gewünschte Zeile ziehen, die Liste filtern oder weniger markieren.', { n: page, m: total }), 'hint');
    return false;
  }
  async function mapDropRun(d, { targets = null, targetGas = null, targetTitle = '', offsetStart = null, focusGa = null }, { c, gaIds, title }) {
    if (c?.prj && c.prj !== d.id) { setStatus(t('Gruppenadressen lassen sich nur innerhalb eines Projekts kopieren.'), 'hint'); return false; }
    const kos = Array.isArray(c?.map) && c.map.length >= 2 && !c.fromGa ? c.map : null;
    const gaSource = !c && gaIds.length >= 2;
    if (!kos && !gaSource) return false;
    if (!kos && !targets) return false;
    const page = MAP_ROWS_MAX;
    const srcCount = kos ? kos.length : gaIds.length;
    if (srcCount > page) { setStatus(t('Es lassen sich höchstens {n} Einträge auf einmal zuordnen ({m} gewählt).', { n: page, m: srcCount }), 'hint'); return false; }
    if (!d.dpts) { try { loadDpts(d); await d.dptsReady; } catch { } }
    if (!d.dpts) { setStatus(t('Nicht verknüpft: {error}', { error: t('Die Datentypen des Projekts konnten nicht geladen werden.') }), 'hint'); return false; }
    const bitsOf = new Map(d.dpts.map((x) => [x.id, x.bits]));
    const usedBy = gaSource || targetGas ? mapUsedBy(d) : null;
    const sources = kos ?? gaIds.map((id) => mapGaItem(d, id, bitsOf, usedBy)).filter(Boolean);
    let tgts;
    let total;
    if (targets) {
      const own = new Set(sources.map((s) => s.key));
      const all = targets.filter((x) => !own.has(x.key));
      total = all.length;
      if (offsetStart == null && total > page) return tooManyTargets(total, page);
      tgts = windowTargets(all, offsetStart, page);
    } else {
      const ids = targetGas ?? [];
      total = ids.length;
      if (focusGa == null && total > page) return tooManyTargets(total, page);
      const start = total > page ? Math.min(Math.max(0, ids.indexOf(focusGa)), total - page) : 0;
      tgts = ids.slice(start, start + page).map((id) => mapGaItem(d, id, bitsOf, usedBy)).filter(Boolean);
    }
    if (sources.length < 2 || !tgts.length) return false;
    const oneToOne = sources[0].kind === 'com' && tgts[0].kind === 'com';
    const srcItems = oneToOne ? sources.map((x) => ({ ...x, empty: !x.linked?.length })) : sources;
    let lastOwn = null;
    if (total > tgts.length) { setStatus(t('Die Zielliste zeigt nur {n} von {m} Einträgen.', { n: tgts.length, m: total }), 'hint'); lastOwn = statusMark(); }
    const refs = new Map([...srcItems, ...tgts].map((x) => [x.key, x.ref]));
    const itemOf = new Map([...srcItems, ...tgts].map((x) => [x.key, x]));
    const plain = ({ ref: _ref, ...rest }) => rest;
    const linksOf = (dev) => d.project.devices.find((x) => x.id === dev)?.links ?? {};
    let applied = false;
    const apply = async ({ pairs, move }) => {
      try {
        const plan = mapOps(pairs, refs, { linksOf, move: !!move });
        if (!plan.ops.length) { setStatus(t('Bereits verknüpft.')); return false; }
        if (plan.tooMany) { setStatus(t('Es lassen sich höchstens {n} Verknüpfungen auf einmal ändern.', { n: BATCH_MAX }), 'hint'); return false; }
        if ([...plan.devices].some((dev) => sh.refuseBusy(d, dev))) return false;
        const found = [...plan.gas].map((id) => G.find(d, id)).filter((f) => f?.level === 'ga');
        const comOf = new Map();
        for (const op of plan.ops) {
          const x = itemOf.get(mapComKey(op.device, op.com));
          if (x && !comOf.has(x.key)) comOf.set(x.key, { com: op.com, number: x.number, name: x.texts?.[0] ?? '', fn: x.texts?.[1] ?? '' });
        }
        const coms = [...comOf.values()];
        const first = plan.ops[0];
        const devId = first.device;
        let res = null;
        const n = plan.added || plan.removed;
        const label = n === 1 ? undoLabel(UNDO_MAP_ONE) : undoLabel(UNDO_MAP, { n });
        const done = await undoWrap(d, devId, { label, parts: ['links', 'gaDpts'], gas: [...plan.gas], jump: first.op === 'link' ? comJump(d, devId, first.ga ?? first.gas[0], first.com) : { kind: 'com', com: first.com } },
          () => linkRequest(d, found, coms, async (adoptDpt, mixedDpt) => { res = await api.projects.devices.batchLinks(d.id, plan.ops, { adoptDpt, mixedDpt }); }));
        if (!done) return false;
        const results = res?.results ?? [];
        const keyed = { keyedAdd: res?.keyedAdd, keyedDrop: res?.keyedDrop, projectModified: res?.projectModified };
        for (const dev of plan.devices) {
          const mine = results.filter((x) => x.device === dev);
          const last = mine.at(-1);
          await afterLinkChange(d, dev, last && { ...last, dpts: Object.assign({}, ...mine.map((x) => x.dpts ?? {})) }, [...plan.gas], { reload: dev === devId, keyed });
        }
        applied = true;
        return true;
      } catch (e) {
        setStatus(t('Nicht verknüpft: {error}', { error: e?.message ?? String(e) }), e);
        return false;
      }
    };
    const onApply = async (r) => {
      const before = statusMark();
      const stale = lastOwn !== null && lastOwn === before;
      const ok = await apply(r);
      if (ok) { if (stale && statusMark() === before) setStatus(''); } else if (statusMark() !== before) lastOwn = statusMark();
      return ok;
    };
    await openLinkMapDialog(document.body, { sources: srcItems.map(plain), targets: tgts.map(plain), sourceTitle: title, targetTitle,
      oneToOne, offsetStart: oneToOne ? offsetStart : null, canMove: oneToOne, dpts: d.dpts, onApply });
    return applied;
  }

  return { mapDrop, projectChannelFunctions, projectLinks, gaTipAssocs: tipAssocs, gaTipDpt, undoWrap, undoLabel, jumpServer, afterServerUndo, adoptLoaded, adoptServerValues, afterLinks, adoptHistoryLinks, adoptHistoryValues, linkGuard, redrawDevice, redrawDeviceOf, linkCom, unlinkCom, unlinkLinks, unlinkAssocs, unlinkAll, linkDialog, deleteComNode, dropGaOnCom, selectCom, openAssocDevice, jumpToKos, jumpToReveal, dropComOnGa, moveLinkCom, moveLinksCom, linkLinksCom, dropComOnCom, copyKo, copyKoGa, pasteKo, koClipReason, koNodeOf, sendKoGa, unlinkKoGa };
}
