import { newState, fetchState, useTemplate, pickLang } from '../device/state.js';
import { etsVersion } from '../core/format.js';
import { isProjectBusy } from '../core/busy-codes.js';
import { secureState } from '../core/device-security.js';
import { projectBackboneSecure } from '../core/backbone-security.js';
import { compareDevicesByAddress, deviceLabel, deviceName } from '../core/device-label.js';
import { treeDeviceLabel } from '../platform/description-in-name.js';
import { ask, YES_NO_SAFE } from './dialog.js';
import { askForm } from './form-dialog.js';
import { openLinkDialog } from './link-dialog.js';
import { gaLabel as gaLabelOf, comLabel } from '../core/link-rules.js';
import { koEntriesOf as gemeinsameKoEntries, unpackKoEntries } from '../core/ko-tree.js';
import { walkGa, gaStyleOf } from '../core/group-addresses.js';
import { createProjectBuildings, tunnelNodes } from './project-buildings.js';
import { createLimiter } from './load-queue.js';
import { createProjectGroups, gaIcon } from './project-groups.js';
import { createProjectFunctions } from './project-functions.js';
import { stampText } from './project-search-fields.js';
import { createProjectSearchFolders, FOLDER_LOAD_KEY } from './project-search-folders.js';
import { askAdd } from './add-dialog.js';
import { walk as walkSpaces } from '../core/buildings.js';
import { walkTrades } from '../core/functions.js';
import { lineDefaultName, ownLineName, findLine, findArea, findSegment, deviceLine, devicesInArea, deviceSegment, segmentLabel, segmentsOf } from '../core/topology.js';
import { COMPLETION_STATUS, COMPLETION_DEFAULT, downloadRequired, isDummyApp, serialText } from '../core/project-info.js';
import { t } from './i18n.js';
import { deviceProduct, displayManufacturer, displayManufacturerOf } from '../core/meta.js';
import { parseAppProgramId } from '../core/etsapp-match.js';
import { withModuleInstance } from '../core/knxproj-write.js';
import { busCurrentOf } from '../core/bus-current.js';
import { BUILDING_SELS, GROUP_SELS, deviceTreeIconFor, deviceTreeTitle, lineIconFor, rootOf, segmentIcon, topoLabel } from './project-kit.js';
import { extensionsAccess } from './extensions-access.js';

export function createProjectTreeData(sh) {
  const { ctx, api, P, RO, setStatus, tabKey } = sh;
  const appLabel = (...a) => sh.appLabel(...a);
  const deviceState = (...a) => sh.deviceState(...a);
  const foldersChanged = (...a) => sh.foldersChanged(...a);
  const hasDeviceTree = (...a) => sh.hasDeviceTree(...a);
  const hashOf = (...a) => sh.hashOf(...a);
  const loadDpts = (...a) => sh.loadDpts(...a);
  const nav = (...a) => sh.nav(...a);
  const optionLabel = (...a) => sh.optionLabel(...a);
  const panesOf = (...a) => sh.panesOf(...a);
  const redrawDevice = (...a) => sh.redrawDevice(...a);
  const refresh = (...a) => sh.refresh(...a);
  const renderPanes = (...a) => sh.renderPanes(...a);
  const renderWindow = (...a) => sh.renderWindow(...a);
  const treeMarkedIds = (...a) => sh.treeMarkedIds(...a);
  const undoWrap = (...a) => sh.undoWrap(...a);
  const withState = (...a) => sh.withState(...a);

  const entryOf = (d, dv) => d.catalog.find((e) => e.id === dv.pid);
  const appSecureOf = (d, dv) => !!d && !!entryOf(d, dv)?.apps?.find((a) => a.id === dv.appId)?.secure;
  const itemOf = deviceProduct;
  const makerOfDevice = (e, app, dv) => {
    if (e) return displayManufacturerOf(e, app) ?? dv.product?.manufacturer;
    const no = parseAppProgramId(dv.appId)?.number;
    return displayManufacturer(dv.product?.manufacturerId, dv.product?.manufacturer, no ? Number.parseInt(no, 16) : undefined);
  };
  function tradeNames(d) {
    const m = new Map();
    walkTrades(d.project.trades, (tr) => { for (const id of tr.devices ?? []) if (!m.has(id)) m.set(id, tr.name); });
    return m;
  }
  function deviceRow(d, dv, trades = null) {
    const e = entryOf(d, dv);
    const app = e?.apps?.find((a) => a.id === dv.appId);
    const item = itemOf(e, dv);
    const modified = [dv.modified ?? dv.created, ctx.tabs.find((x) => x.key === tabKey(d.id, dv.id))?.state?.changedAt].filter(Boolean).sort().pop() ?? '';
    return {
      id: dv.id, address: dv.address ?? '', line: deviceLine(dv) ?? '', lineName: deviceLine(dv) ? ownLineName(findLine(d.project.topology, deviceLine(dv))?.name, deviceLine(dv), t) || lineDefaultName(deviceLine(dv), findLine(d.project.topology, deviceLine(dv))?.medium, t) : '', room: B.spaceNameOf(d, dv.space), description: dv.description ?? '', name: deviceName(dv),
      app: app ? `${appLabel(app)} ${etsVersion(app.version)}` : dv.appId, manufacturer: makerOfDevice(e, app, dv) ?? '',
      order: item?.product?.orderNumber ?? dv.product?.orderNumber ?? '', product: item?.name ?? dv.product?.text ?? '',
      loaded: dv.loaded ?? {}, serial: serialText(dv.serialNumber),
      secureCommissioning: dv.secureCommissioning === true && !!app?.secure,
      secureState: secureState(dv, !!app?.secure),
      modified,
      lastDownload: dv.lastDownload ?? '',
      trade: (trades ?? tradeNames(d)).get(dv.id) ?? '', completion: optionLabel(COMPLETION_STATUS, dv.status || COMPLETION_DEFAULT), completionKey: dv.status || COMPLETION_DEFAULT,
      spaceType: (dv.space && B.spaceOf(d, dv.space)?.type) || '',
      programmed: stampText(dv.lastDownload), changed: stampText(modified), linked: Object.values(dv.links ?? {}).some((l) => Array.isArray(l) && l.length > 0),
      busCurrent: busCurrentOf(item?.product?.busCurrent) || null, productKnown: !!item, powerSupply: item?.product?.powerSupply === true,
    };
  }

  function devicesOf(d) {
    if (d.sel.kind === 'tfolder' || d.sel.kind === 'bfolder') return folderDevices(d);
    if (d.sel.kind === 'dlreq') return downloadDevices(d);
    if (d.sel.kind === 'trades' || d.sel.kind === 'trade') return F.devices(d);
    if (BUILDING_SELS.includes(d.sel.kind)) return B.devices(d);
    const all = d.project.devices;
    if (d.sel.kind === 'none') return all.filter((x) => !deviceLine(x));
    if (d.sel.kind === 'line') return d.sel.line.endsWith('.0') && d.sel.line !== '0.0' ? devicesInArea(all, +d.sel.line.split('.')[0]) : all.filter((x) => deviceLine(x) === d.sel.line);
    if (d.sel.kind === 'segment') return all.filter((x) => deviceLine(x) === d.sel.line && deviceSegment(x) === d.sel.segment);
    return all;
  }

  function folderDevices(d) {
    const f = SF.folderOfSel(d.sel);
    if (!f) return [];
    const ids = new Set(SF.matches(d, f).rows.map((r) => r.id));
    return d.project.devices.filter((dv) => ids.has(dv.id));
  }

  function pageNodes(dv) {
    const st = ctx.tabs.find((x) => x.key === tabKey(P.active, dv.id))?.state;
    if (!st?.model) return [];
    const pages = st === ctx.S ? (st.pages ?? ctx.buildPages(st.model.dynamic)) : (st.pages ?? []);
    return pages.map((pg) => ({
      key: `page:${dv.id}:${pg.id}`, label: pg.title, icon: 'file-outline', iconCls: 'is-page',
      iconNode: st === ctx.S && pg.icon ? ctx.iconEl(pg.icon, 'topology-icon') : null,
    }));
  }
  const koEntriesFrom = (st) => gemeinsameKoEntries(st.model, st.values, st.appId);
  const koSignature = (entries) => {
    if (!entries) return '';
    const lv = (entries.levels ?? []).map((l, i) => `${entries.levelOrd?.[i] ?? ''}#${l.map((p) => `${p.key}:${p.title}`).join('/')}`);
    const ko = entries.map((e) => `${e.ord ?? ''}#${(e.path ?? []).map((p) => p.key).join('/')}|${e.id}|${e.number}|${e.name}|${e.fn}`);
    return [...lv, ...ko].join('\n');
  };
  let koMemo = null;
  function withKoMemo(fn) {
    if (koMemo) return fn();
    koMemo = new Map();
    try { return fn(); } finally { koMemo = null; }
  }
  function koLoaded(d, dv) {
    const st = ctx.tabs.find((x) => x.key === tabKey(d.id, dv.id))?.state;
    if (st?.model) { d.koCache?.delete(dv.id); return true; }
    const c = d.koCache?.get(dv.id);
    return !!c && c.appId === dv.appId;
  }
  function koEntriesOf(d, dv) {
    const st = ctx.tabs.find((x) => x.key === tabKey(d.id, dv.id))?.state;
    if (st?.model) {
      d.koCache?.delete(dv.id);
      const key = `${d.id}/${dv.id}`;
      if (koMemo?.has(key)) return koMemo.get(key);
      const entries = koEntriesFrom(st);
      koMemo?.set(key, entries);
      return entries;
    }
    const c = d.koCache?.get(dv.id);
    return c && c.appId === dv.appId ? c.entries : null;
  }
  const KO_LOADS = 2;
  const KO_RETRY_MS = 30_000;
  const opening = (d, dv) => ctx.tabs.some((x) => x.key === tabKey(d.id, dv.id)) || location.hash.includes(`/dev/${dv.id}`);
  function loadKoEntries(d, dv) {
    d.koQueued ??= new Set();
    d.koCache ??= new Map();
    if (d.koQueued.has(dv.id) || !dv.appId || koLoaded(d, dv) || opening(d, dv)) return Promise.resolve();
    if (Date.now() - (d.koFailed?.get(dv.id) ?? 0) < KO_RETRY_MS) return Promise.resolve();
    d.koQueued.add(dv.id);
    d.koLimit ??= createLimiter(KO_LOADS);
    return d.koLimit(() => loadKoEntriesNow(d, dv)).finally(() => d.koQueued.delete(dv.id));
  }
  async function loadKoEntriesNow(d, dv) {
    d.koPending ??= new Set();
    d.koCache ??= new Map();
    if (d.koPending.has(dv.id) || !dv.appId || koLoaded(d, dv) || opening(d, dv)) return;
    const entry = entryOf(d, dv);
    const app = entry?.apps?.find((a) => a.id === dv.appId) ?? entry?.apps?.[0];
    if (!entry || !app) { d.koCache.set(dv.id, { appId: dv.appId, entries: [] }); return; }
    d.koPending.add(dv.id);
    const appId = dv.appId;
    let entries = [];
    let transient = false;
    try {
      if (!RO) {
        const lang = pickLang({ defaultLanguage: app.defaultLanguage, languages: app.languages ?? [] }, ctx.config?.settings?.get());
        for (let i = 0; ; i++) {
          try { entries = unpackKoEntries(await api.projects.devices.koTree(d.id, dv.id, lang)); break; } catch (e) {
            const busy = isProjectBusy(e);
            const permanent = e?.status >= 400 && e.status < 500 && !busy;
            if (permanent) break;
            if (i >= 5) { transient = true; break; }
            await new Promise((res) => setTimeout(res, 400 * (i + 1)));
          }
        }
      } else {
        const source = api.projects.source(d.id, dv.id);
        const st = newState(dv.pid, appId, entry, { source, prj: d.id, dev: dv.id });
        const saved = await fetchState(source, dv.pid, app.id);
        const langs = [app.defaultLanguage, ...(app.languages ?? [])];
        const lang = saved?.lang && langs.includes(saved.lang) ? saved.lang : pickLang(app, ctx.config?.settings?.get());
        let r = await source.model.get(dv.pid, app.id, lang);
        if (r?.ok && !app.languages?.length && r.data.languages?.length) {
          const better = pickLang({ defaultLanguage: r.data.defaultLanguage ?? app.defaultLanguage, languages: r.data.languages }, ctx.config?.settings?.get());
          if (better && better !== r.data.lang) { const again = await source.model.get(dv.pid, app.id, better); if (again?.ok) r = again; }
        }
        if (r?.ok) {
          st.appId = app.id; st.lang = r.data.lang;
          useTemplate(st, r.data, saved && Object.keys(saved).length ? saved : null);
          entries = koEntriesFrom(st);
        }
      }
    } catch { entries = []; }
    d.koPending.delete(dv.id);
    if (transient) { (d.koFailed ??= new Map()).set(dv.id, Date.now()); return; }
    d.koFailed?.delete(dv.id);
    d.koCache.set(dv.id, { appId, entries });
    if (P.data.get(P.active) === d && panesOf(d).some((x) => hasDeviceTree(x) && x.expanded.has(`dev:${dv.id}`))) renderPanes(d, (x) => hasDeviceTree(x));
  }
  function warmKos(x) {
    if (!hasDeviceTree(x)) return;
    const d = rootOf(x);
    for (const key of x.expanded) {
      if (!key.startsWith('dev:')) continue;
      const dv = d.project.devices.find((v) => v.id === key.slice(4));
      if (dv?.appId && !koLoaded(d, dv)) loadKoEntries(d, dv);
    }
  }
  ctx.onDeviceValuesChanged = (st) => {
    const d = P.data.get(P.active);
    if (!st?.prj || !d || d.id !== st.prj) return;
    const dv = d.project?.devices?.find((v) => v.id === st.dev);
    if (!dv) return;
    const key = `dev:${dv.id}`;
    if (!panesOf(d).some((x) => hasDeviceTree(x) && x.expanded.has(key))) return;
    withKoMemo(() => {
      if (d.koSigs?.get(dv.id) === koSignature(koEntriesOf(d, dv))) return;
      renderPanes(d, (x) => hasDeviceTree(x) && x.expanded.has(key));
    });
  };
  ctx.multiDevices = () => {
    const st = ctx.S;
    const d = st?.prj ? P.data.get(st.prj) : null;
    if (!d || P.active !== d.id || P.upperState !== st) return null;
    const ids = treeMarkedIds(d);
    if (!ids || ids[0] !== st.dev) return null;
    const states = [];
    for (const id of ids) {
      const dv = d.project.devices.find((v) => v.id === id);
      const entry = dv?.appId ? entryOf(d, dv) : null;
      if (entry) states.push(id === st.dev ? st : deviceState(d, dv, entry));
    }
    if (states.length < 2) return null;
    const unloaded = states.filter((v) => !v.model);
    if (unloaded.length) { loadMultiStates(d, unloaded); return null; }
    return { states, ...(states.some((v) => v.appId !== st.appId) && { mismatch: true }), comRows: () => multiComRows(d, states) };
  };
  function loadMultiStates(d, list) {
    const runs = list.map((v) => (v.loading ??= withState(v, () => ctx.loadApp(v.appId)).finally(() => { v.loading = null; })));
    Promise.all(runs).then(() => { if (ctx.S?.prj === d.id && P.upperState === ctx.S && ctx.multiDevices()) ctx.render?.(true); });
  }
  function multiComRows(d, states) {
    return states.flatMap((v) => {
      const dv = d.project.devices.find((x) => x.id === v.dev);
      return koEntriesFrom(v).map((e) => {
        const gas = (dv?.links?.[e.com] ?? []).map((id) => G.find(d, id)).filter((g) => g?.level === 'ga').map((g) => ({ text: g.text, name: g.node.name ?? '' }));
        return { id: `${v.dev}:${e.id}`, dev: dv ? deviceLabel(dv) : v.dev, devNr: dv?.address ?? '', number: e.number, name: e.name, fn: e.fn, gas };
      });
    });
  }
  function redrawLeadDevice() {
    if (P.upperState && ctx.S === P.upperState && ctx.view === 'device') ctx.render?.(true);
  }
  function comNodes(dv) {
    const d = P.data.get(P.active);
    if (!d || !dv.appId) return [];
    const entries = koEntriesOf(d, dv);
    if (!entries && opening(d, dv)) return [];
    if (!entries) return d.koCache?.get(dv.id)?.appId === dv.appId ? [] : [{ key: `coload:${dv.id}`, label: '…', icon: 'dots-horizontal', iconCls: 'is-page' }];
    const koNode = (e) => {
      const name = e.name;
      const fn = e.fn;
      const label = comLabel({ number: e.number, text: name, fn });
      const gas = (dv.links?.[e.com] ?? []).map((id) => ({ id, f: G.find(d, id) })).filter((g) => g.f?.level === 'ga');
      const info = { com: e.com, number: e.number, label, name, fn, bits: e.bits, gas: gas.length };
      return {
        key: `co:${dv.id}:${e.id}`, label, icon: 'swap-horizontal-bold', iconCls: 'is-com', dropKo: true,
        dragCom: { prj: d.id, dev: dv.id, com: e.com, number: e.number, coms: [info] },
        sendGa: gas[0]?.id ?? null,
        ...(koRef(dv, e.ref) && { dragRef: koRef(dv, e.ref) }),
        kids: gas.map((g) => ({ key: `coga:${dv.id}:${e.id}:${g.id}`, label: gaLabelOf(g.f.text, g.f.node.name), ...gaIcon('ga'), dragGa: g.id, comGa: { dev: dv.id, com: e.com, number: e.number, name, ga: g.id, text: g.f.text, first: (dv.links?.[e.com] ?? [])[0] === g.id } })),
      };
    };
    const root = { items: [], sub: new Map() };
    const descend = (path, ord) => {
      let cur = root;
      for (const lv of path) {
        let nx = cur.sub.get(lv.key);
        if (!nx) {
          nx = { items: [], sub: new Map() };
          cur.sub.set(lv.key, nx);
          const asNode = () => ({
            key: `cch:${dv.id}:${lv.key}`, label: lv.title, kids: kidsOf(nx),
            ...(lv.kind === 'pb' ? { icon: 'folder', iconCls: 'is-folder' } : { icon: 'view-week-outline' }),
          });
          cur.items.push({ ord: lv === path[path.length - 1] ? ord : -1, build: asNode });
        }
        cur = nx;
      }
      return cur;
    };
    const kidsOf = (lvl) => lvl.items.map((x, i) => ({ x, i })).sort((a, b) => (a.x.ord - b.x.ord) || (a.i - b.i)).map((e) => e.x.build());
    if (entries.levels?.length) extensionsAccess(ctx);
    (entries.levels ?? []).forEach((p, i) => descend(p, entries.levelOrd?.[i] ?? 1e9 + i));
    for (const e of entries) descend(e.path ?? (e.ch ? [{ ...e.ch, kind: 'ch' }] : []), 0).items.push({ ord: e.ord ?? -1, build: () => koNode(e) });
    return kidsOf(root);
  }

  const refOf1 = (kind, ets) => (ets?.id ? { kind, id: ets.id } : { none: true });
  function refIndex(project) {
    const dev = new Map((project.devices ?? []).map((v) => [v.id, refOf1('device', v.ets)]));
    const space = new Map();
    walkSpaces(project.buildings, (sp) => space.set(sp.id, refOf1('space', sp.ets)));
    const ga = new Map();
    walkGa(project.groupAddresses, (n, level) => ga.set(n.id, refOf1(level === 'ga' ? 'ga' : 'gaRange', n.ets)));
    return { dev, space, ga };
  }
  function koRef(dv, ref) {
    if (!dv?.appId || !ref) return null;
    if (!dv.ets?.id) return { none: true };
    if (/(^|_)MD-/.test(ref)) return null;
    return { kind: 'comObject', id: `${dv.ets.id}_${dv.appId}_${withModuleInstance(ref)}`, deviceId: dv.ets.id };
  }
  const refFor = (x, kind, id) => refIndex(rootOf(x).project)[kind]?.get(id) ?? null;
  function refNodes(x, nodes) {
    const idx = refIndex(rootOf(x).project);
    const pick = (key) => {
      if (key.startsWith('dev:')) return idx.dev.get(key.slice(4));
      if (key.startsWith('space:')) return idx.space.get(key.slice(6));
      if (key.startsWith('ga:')) return idx.ga.get(key.slice(3));
      if (key.startsWith('fga:') || key.startsWith('coga:')) return idx.ga.get(key.slice(key.lastIndexOf(':') + 1));
      return undefined;
    };
    const walk = (list) => list.map((n) => {
      const ref = n.dragRef ?? pick(n.key);
      return { ...n, ...(ref && { dragRef: ref }), ...(n.kids && { kids: walk(n.kids) }) };
    });
    return walk(nodes);
  }

  const treeLabel = (dv) => treeDeviceLabel(dv);
  const deviceNode = (dv) => {
    const d = P.data.get(P.active);
    if (d) (d.koSigs ??= new Map()).set(dv.id, koSignature(koEntriesOf(d, dv)));
    const label = treeLabel(dv), title = deviceTreeTitle(dv, label);
    return { key: `dev:${dv.id}`, label, ...(title && { title }), ...deviceTreeIconFor(dv, appSecureOf(d, dv)), drag: dv.id, kids: [...tunnelNodes(dv, appSecureOf(d, dv)), ...comNodes(dv)] };
  };

  let downloadMemo = new WeakMap();
  function downloadDevices(d) {
    let list = downloadMemo.get(d.project);
    if (!list) { list = d.project.devices.filter((dv) => downloadRequired(dv) && !isDummyApp(entryOf(d, dv)?.apps?.find((a) => a.id === dv.appId))); downloadMemo.set(d.project, list); queueMicrotask(() => { downloadMemo = new WeakMap(); }); }
    return list;
  }
  function downloadNode(d, key) {
    const devs = downloadDevices(d);
    const byName = (a, b) => treeLabel(a).localeCompare(treeLabel(b), 'de', { numeric: true, sensitivity: 'base' });
    const open = !d.expanded?.has('search:closed') && d.expanded?.has(key);
    return {
      key, label: t('Programmieren notwendig'), title: t('Geräte, die noch nicht vollständig programmiert sind'), icon: 'folder', iconCls: 'is-folder', count: devs.length,
      mirror: true,
      kids: !devs.length ? [] : open ? [...devs].sort(byName).map(deviceNode) : [{ key: `${FOLDER_LOAD_KEY}${key}`, label: '…', icon: 'dots-horizontal', iconCls: 'is-page' }],
    };
  }

  const B = createProjectBuildings({
    renderSettings: sh.renderSettings,
    api, setStatus, ask, askForm, askAdd, YES_NO_SAFE: YES_NO_SAFE(), deviceNode, deviceLabel, readonly: RO,
    downloadDevices: (d) => downloadDevices(d),
    hashOf: (id, sel) => hashOf(id, sel),
    refresh: (d) => refresh(d),
    render: (d) => { renderWindow(d); if (!sh.editingProps()) ctx.renderProps(); },
    functions: () => F,
    undoWrap: (...a) => undoWrap(...a),
  });

  const SF = createProjectSearchFolders({
    api, setStatus, ask, YES_NO_SAFE: YES_NO_SAFE(), readonly: RO,
    rowsOf: (d, kind) => (kind === 'gas' ? (loadDpts(d), G.allRows(d)) : (() => { const trades = tradeNames(d); return d.project.devices.map((dv) => deviceRow(d, dv, trades)); })()),
    kidsOf: (d, kind, rows) => {
      const ids = new Set(rows.map((r) => r.id));
      if (kind === 'gas') return G.nodesOf(d, ids);
      return d.project.devices.filter((dv) => ids.has(dv.id)).sort(compareDevicesByAddress).map(deviceNode);
    },
    gaStyle: (d) => gaStyleOf(d.project.groupAddresses),
    nav: (d, sel) => nav(d, sel),
    changed: (d) => foldersChanged(d),
  });

  if (SF.enabled) {
    const current = () => { const d = P.data.get(P.active); return d?.project ? d : null; };
    ctx.searchFolderCount = (kind, query) => SF.countIn(current(), kind, query);
    ctx.searchFolderGaStyle = () => { const d = current(); return d ? gaStyleOf(d.project.groupAddresses) : 'ThreeLevel'; };
    ctx.refreshSearchFolders = async () => { await SF.reload(); foldersChanged(current()); };
  }

  const G = createProjectGroups({
    renderSettings: sh.renderSettings,
    api, setStatus, ask, askForm, askAdd, YES_NO_SAFE: YES_NO_SAFE(), readonly: RO,
    lastValue: (d, ga, dpt) => ctx.diagnostics?.lastValues?.text(d.id, ga, dpt, d.dpts) ?? '',
    lastValueTime: (d, ga) => ctx.diagnostics?.lastValues?.entry?.(d.id, ga),
    writePress: (d, ids, raw) => sh.writeGaPress(d, ids, raw), writeRelease: (d, ids, raw) => sh.writeGaRelease(d, ids, raw),
    codable: (dpt) => !!ctx.diagnostics?.dptCodable?.(dpt),
    canWrite: () => !RO && !!ctx.diagnostics?.writeValues,
    canRead: () => !RO && !!ctx.diagnostics?.readValues,
    folderRows: (d) => { const f = SF.folderOfSel(d.sel); return f ? SF.matches(d, f).rows : []; },
    hashOf: (id, sel) => hashOf(id, sel),
    refuseBusy: (d, ids) => sh.refuseBusyGroup?.(d, ids),
    refresh: (d) => refresh(d),
    ensureGaLengths: (d) => sh.loadGaLengths(d, [{ count: '1' }]),
    render: (d) => { renderWindow(d); redrawDevice(d); if (!sh.editingProps()) ctx.renderProps(); },
  });
  const inGroups = (d) => d.panel === 'groups' && (d.sel.kind === 'root' || GROUP_SELS.includes(d.sel.kind));

  const F = createProjectFunctions({
    renderSettings: sh.renderSettings,
    api, setStatus, ask, askForm, askAdd, openLinkDialog, YES_NO_SAFE: YES_NO_SAFE(), readonly: RO,
    deviceNode, deviceLabel, treeLabel,
    gaFind: (d, id) => G.find(d, id), gaTarget: (d, id) => { const h = (id ? G.holderOf(d, id) : null) ?? G.firstHolder(d); return h ? G.targetOf(d, h) : null; }, gaRow: (d, id) => G.rowOf(d, id), gaChoices: (d, accept) => G.choices(d, accept), gaRefused: (d, info) => G.refused(d, info), gaChain: (d, create) => G.addChain(d, create), gaTwoLevel: (d) => G.twoLevel(d),
    refresh: (d) => refresh(d),
  });
  const assocGa = (d) => (d.sel.kind === 'ga' && inGroups(d) ? d.sel.ga : d.sel.kind === 'fga' && d.panel === 'buildings' ? d.sel.ga : null);

  function treeNodes(d) {
    const nodes = baseTreeNodes(d);
    if (RO) return nodes.filter((n) => n.key !== 'search');
    const own = SF.nodes(d, d.panel);
    const fixed = d.panel === 'topology' ? [downloadNode(d, 'dlreq')] : d.panel === 'buildings' ? [downloadNode(d, 'bdlreq')] : [];
    return nodes.map((n) => (n.key === 'search' ? { ...n, collapsible: true, kids: [...(n.kids ?? []), ...fixed, ...own] } : n));
  }
  function baseTreeNodes(d) {
    if (d.panel === 'buildings') return B.treeNodes(d);
    if (d.panel === 'groups') return G.treeNodes(d);
    const devs = d.project.devices;
    const topo = d.project.topology;
    const byT = compareDevicesByAddress;
    const none = devs.filter((x) => !deviceLine(x));
    const nodes = [{
      key: 'search', label: t('Suchordner'), icon: 'folder', iconCls: 'is-folder',
      kids: [{ key: 'none', label: t('Keiner Linie zugewiesen'), icon: 'folder', iconCls: 'is-folder', count: none.length, drop: true, kids: [...none].sort(compareDevicesByAddress).map(deviceNode) }],
    }];
    const byLine = new Map();
    for (const x of devs) { const ln = deviceLine(x); if (ln) { if (!byLine.has(ln)) byLine.set(ln, []); byLine.get(ln).push(x); } }
    const onLine = (b, l) => (byLine.get(`${b}.${l}`) ?? []).filter((x) => !(deviceSegment(x) && findSegment(findLine(topo, `${b}.${l}`), deviceSegment(x)))).sort(byT).map(deviceNode);
    const segNodes = (b, l) => segmentsOf(findLine(topo, `${b}.${l}`)).map((sg) => ({
      key: `segment:${b}.${l}:${sg.number}`, label: segmentLabel(`${b}.${l}`, sg, t), ...segmentIcon(sg.medium), drop: true,
      kids: (byLine.get(`${b}.${l}`) ?? []).filter((x) => deviceSegment(x) === sg.number).sort(byT).map(deviceNode),
    }));
    const bbSecure = projectBackboneSecure(d.project);
    const lineIconOf = (b, l) => lineIconFor(`${b}.${l}`, topo, bbSecure);
    const lineNode = (b, l) => ({ key: `line:${b}.${l}`, label: topoLabel(topo, `${b}.${l}`), ...lineIconOf(b, l), drop: true, kids: [...segNodes(b, l), ...onLine(b, l)] });
    const backbone = findArea(topo, 0);
    nodes.push({
      key: 'line:0.0', label: topoLabel(topo, '0.0'), ...lineIconOf(0, 0), drop: true,
      kids: [
        ...segNodes(0, 0),
        ...topo.areas.filter((a) => a.address > 0).map((a) => ({ ...lineNode(a.address, 0),
          kids: [...segNodes(a.address, 0), ...a.lines.map((l) => lineNode(a.address, l.address)), ...onLine(a.address, 0)] })),
        ...(backbone?.lines ?? []).map((l) => lineNode(0, l.address)),
        ...onLine(0, 0),
      ],
    });
    return nodes;
  }

  return { appSecureOf, entryOf, itemOf, makerOfDevice, tradeNames, deviceRow, devicesOf, pageNodes, koEntriesOf, withKoMemo, warmKos, redrawLeadDevice, koRef, refFor, refNodes, B, SF, G, inGroups, F, assocGa, treeNodes };
}
