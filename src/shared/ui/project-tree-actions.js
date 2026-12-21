import { deviceLabel } from '../core/device-label.js';
import { ask, YES_NO_SAFE } from './dialog.js';
import { isDeviceDrag, deviceDragIds, SPACE_DRAG_TYPE, isSpaceDrag, isComDrag, FUNC_DRAG_TYPE, isFuncDrag, isGaDrag, gaDragIds, RANGE_DRAG_TYPE, isRangeDrag } from './topology-tree.js';
import { findSpace, subtreeIds } from '../core/buildings.js';
import { deviceLine, findLine } from '../core/topology.js';
import { t, tn } from './i18n.js';
import { listNames } from './name-list.js';
import { createImportDialog } from './import-dialog.js';
import { isDevSel, rootOf } from './project-kit.js';
import { N_ } from '../core/i18n.js';
import { gaStyleOf } from '../core/group-addresses.js';
import { entryName } from '../core/meta.js';
import { projectOp, stepLabel as L } from './project-step.js';
import { writeOptions, createHoldWriter } from './ga-write-menu.js';

const STEP_DEVICE_DELETED = N_('Gerät „{name}“ gelöscht');
const STEP_DEVICES_DELETED = N_('{n} Geräte gelöscht');

export function parentSelOf(panel, { space, line }, project, { checkLine = true } = {}) {
  if (panel === 'buildings') return space && findSpace(project?.buildings ?? { spaces: [] }, space) ? { kind: 'space', space } : { kind: 'noroom' };
  if (panel === 'topology') return line && (!checkLine || (project?.topology && findLine(project.topology, line))) ? { kind: 'line', line } : { kind: 'none' };
  return { kind: 'root' };
}

export function createProjectTreeActions(sh) {
  const { ctx, api, P, setStatus } = sh;
  const { B, F, G } = sh;
  const { forgetDevice, fullHash, hashOf, replaceHash, selKey, stamp } = sh;
  const { dropDeviceTabs, forgetHistory, isActive, refresh } = sh;
  const { applySel, dropGoneSteps, nav, nearest, nodeGone, retarget, savePanes } = sh;
  const { renderPanes, renderWindow } = sh;
  const { addDevices, dropOn, droppedProducts, loadGlobal, refuseDrop } = sh;
  const { loadAssocs, resetGaLengths } = sh;
  const { dropComOnGa, redrawDevice } = sh;
  const markedGaIds = (...a) => sh.markedGaIds(...a);
  const openCatalog = (...a) => sh.openCatalog(...a);

  async function moveFree(x, target, dt) {
    const d = rootOf(x);
    const ids = isRangeDrag(dt) ? [dt.getData(RANGE_DRAG_TYPE)].filter(Boolean) : gaDragIds(dt);
    if (!ids.length || (target && ids.includes(target))) return;
    if (await G.move(d, ids, target)) {
      resetGaLengths(d);
      redrawDevice(d);
      loadAssocs(d);
      if (d.lowerOpen) loadAssocs(d.lower);
    }
  }

  const keysInside = (d, inside) => new Set([d.sel, d.lower.sel, sh.pendingSel(d)].filter((s) => s && inside(s)).map(selKey));
  function leaveGone(d, lay, to) {
    const hashed = retarget(d, (s) => nodeGone(d, s) || lay(s), (s) => (nodeGone(d, s) ? nearest(d, s) : to));
    dropGoneSteps(d);
    if (!hashed) { renderWindow(d); ctx.renderProps(); } else sh.drawLower(d);
  }
  async function removeGaHere(x, id) {
    const d = rootOf(x);
    const f = G.find(x, id);
    const inside = (s) => { const g = s.kind === 'ga' ? G.find(d, s.ga) : null; return !!f && !!g && (g.node.id === id || g.main?.id === id || g.middle?.id === id || !!g.chain?.some((c) => c.id === id)); };
    const was = keysInside(d, inside);
    const to = await G.remove(x, id);
    if (!to) { renderWindow(d); ctx.renderProps(); return; }
    for (const p of [d, d.lower]) if (p.gaSel && !G.find(d, p.gaSel)) p.gaSel = null;
    redrawDevice(d);
    leaveGone(d, (s) => was.has(selKey(s)), to);
  }

  async function removeGasHere(x, ids) {
    const d = rootOf(x);
    const gone = (s) => { const g = s.kind === 'ga' ? G.find(d, s.ga) : null; return !!g && ids.includes(g.node.id); };
    const was = keysInside(d, gone);
    if (P.removeBusy) return;
    P.removeBusy = true;
    let res;
    try { res = await G.removeMany(x, ids); } finally { P.removeBusy = false; }
    if (!res) { renderWindow(d); ctx.renderProps(); return; }
    for (const p of [d, d.lower]) if (p.gaSel && !G.find(d, p.gaSel)) p.gaSel = null;
    redrawDevice(d);
    leaveGone(d, (s) => was.has(selKey(s)), res.to);
  }

  async function renameGasHere(x, ids) {
    const d = rootOf(x);
    await G.renameMany(x, ids);
    renderWindow(d);
    ctx.renderProps();
  }

  async function changeGaStyle(x, style) {
    const d = rootOf(x);
    const changed = await G.changeStyle(d, style);
    if (!changed) {
      sh.advancedInvalidate?.();
      renderWindow(d);
      ctx.renderProps();
      return;
    }
    for (const p of [d, d.lower]) { if (p.gaSel && !G.find(d, p.gaSel)) p.gaSel = null; }
    const lost = (s) => s.kind === 'ga' && !G.find(d, s.ga);
    const hashed = retarget(d, lost, () => ({ kind: 'root' }));
    dropGoneSteps(d);
    if (!hashed) { renderWindow(d); ctx.renderProps(); }
    ctx.renderTabs();
  }

  async function readGaValues(d, ids) {
    const nums = G.readNumbers(d, ids);
    if (nums.length) await ctx.diagnostics?.readValues?.(rootOf(d).id, nums);
  }
  async function writeGaValues(d, ids, mode) {
    const w = G.writeTargets(d, ids);
    if (!w.nums.length || w.mixed || !w.dpt) return;
    const root = rootOf(d);
    const opts = writeOptions(mode, w, { dpts: d.dpts, codable: (dpt) => !!ctx.diagnostics?.dptCodable?.(dpt) });
    if (!opts) return;
    await ctx.diagnostics?.writeValues?.(root.id, w.nums, opts);
  }
  const holdWriter = createHoldWriter((...a) => ctx.diagnostics?.writeValues?.(...a));
  function writeGaPress(d, ids, raw) {
    const w = G.writeTargets(d, ids);
    if (w.mixed || !w.dpt) return;
    holdWriter.press(rootOf(d).id, w.nums, w.dpt, raw);
  }
  const writeGaRelease = (d, ids, raw) => holdWriter.release(raw);
  async function importGas(x) {
    const d = rootOf(x);
    const root = d;
    const mod = await ctx.config.modules?.gaImport?.();
    if (!mod) return;
    const res = await mod.openGaImport({ api: api.projects.groupAddresses, project: root.id, style: gaStyleOf(root.project?.groupAddresses) });
    if (!res) return;
    try { await refresh(d); } catch (e) { setStatus(e.message, e); }
    resetGaLengths(d);
    redrawDevice(d);
    loadAssocs(d);
    if (d.lowerOpen) loadAssocs(d.lower);
    for (const p of [d, d.lower]) if (p.gaSel && !G.find(d, p.gaSel)) p.gaSel = null;
    renderWindow(d);
    ctx.renderProps();
    setStatus(t('Gruppenadressen importiert: {added} neu, {updated} geändert, {groups} Gruppen angelegt, {renamed} Gruppen umbenannt.', { added: res.added ?? 0, updated: res.updated ?? 0, groups: res.groups ?? 0, renamed: res.renamed ?? 0 }));
  }
  async function onGaMenu(d, sel, action, o) {
    const id = sel.kind === 'ga' ? sel.ga : null;
    if (action.startsWith('add:ga-')) {
      const level = action.slice('add:ga-'.length);
      const n = await G.addAsk(d, level, level === 'main' ? null : id);
      if (n) nav(d, { kind: 'ga', ga: n.id }); else renderWindow(d);
      return;
    }
    if (action === 'readvalue' && id) {
      await readGaValues(d, d.panel === 'groups' ? markedGaIds(d, id) : [id]);
      return;
    }
    if (action.startsWith('writevalue:') && id) {
      await writeGaValues(d, d.panel === 'groups' ? markedGaIds(d, id) : [id], action.slice('writevalue:'.length));
      return;
    }
    if (action === 'rename' && id) await G.rename(d, id);
    if (action === 'remove' && id) {
      const treeWahl = o?.key ? !!sh.treeMarkedGaTree(d)?.includes(id) : true;
      const ids = d.panel === 'groups' && treeWahl ? markedGaIds(d, id) : [id];
      if (ids.length > 1) await removeGasHere(d, ids); else await removeGaHere(d, id);
    }
  }

  async function addSpaceHere(d, type, parent) {
    const s = await B.addSpaces(d, type, parent);
    if (!s) { renderWindow(d); return; }
    nav(d, { kind: 'space', space: s.id });
  }

  async function removeSpaceHere(x, id) {
    const d = rootOf(x);
    const f = findSpace(d.project.buildings, id);
    const ids = f ? subtreeIds(f.space) : [];
    const inside = (s) => s.kind === 'space' && ids.includes(s.space);
    const was = keysInside(d, inside);
    const to = await B.removeSpace(x, id);
    if (!to) { renderWindow(d); ctx.renderProps(); return; }
    for (const p of [d, d.lower]) if (ids.includes(p.spaceSel)) p.spaceSel = null;
    leaveGone(d, (s) => was.has(selKey(s)), to);
  }

  async function onSpaceMenu(d, sel, action) {
    const id = sel.kind === 'space' ? sel.space : null;
    if (action === 'props') { showPropsOf(d, sel); return; }
    if (action.startsWith('add:func:') && id) {
      const fn = await F.addFunctions(rootOf(d), id, action.slice('add:func:'.length));
      if (fn) nav(d, { kind: 'func', func: fn }); else { renderWindow(d); ctx.renderProps(); }
      return;
    }
    if (action.startsWith('add:')) {
      const kind = action.slice(4);
      if (kind === 'device') {
        if (selKey(d.sel) !== selKey(sel)) nav(d, sel);
        openCatalog(d);
      } else await addSpaceHere(d, kind, id);
      return;
    }
    if (action === 'rename' && id) await B.renameSpace(d, id);
    if (action === 'remove' && id) await removeSpaceHere(d, id);
  }

  function showPropsOf(d, sel) {
    if (selKey(sel) !== selKey(d.sel)) nav(d, sel);
    ctx.P.open = true;
    ctx.renderProps();
    setTimeout(() => document.querySelector('#props-body input:not([readonly]):not([disabled]), #props-body textarea:not([readonly])')?.focus(), 0);
  }

  async function onFunctionMenu(x, sel, action) {
    const d = rootOf(x);
    const redraw = () => { renderWindow(d); ctx.renderProps(); };
    if (action === 'props') { showPropsOf(x, sel); return; }
    if (sel.kind === 'func') {
      if (action === 'add:fga') { if (await F.addGroupAddresses(d, sel.func)) redraw(); return; }
      if (action === 'link') { if (await F.linkChannel(d, sel.func)) redraw(); return; }
      if (action === 'link:ga') { if (await F.linkDialog(d, sel.func, functionTarget)) redraw(); return; }
      if (action.startsWith('unchannel:')) { if (await F.unlinkChannel(d, sel.func, Number(action.slice('unchannel:'.length)))) redraw(); return; }
      if (action === 'rename') { await F.renameFunction(d, sel.func); redraw(); return; }
      if (action === 'remove') { const to = await F.removeFunction(d, sel.func); afterRemove(x, to, (s) => (s.kind === 'func' || s.kind === 'fga') && s.func === sel.func); return; }
    }
    if (sel.kind === 'fga') {
      if (action === 'rename') { await G.rename(d, sel.ga); return; }
      if (action === 'remove') { const to = await F.removeRef(d, sel.func, sel.ga); afterRemove(x, to, (s) => s.kind === 'fga' && s.func === sel.func && s.ga === sel.ga); return; }
    }
    if (action === 'add:trade') {
      const tr = await F.addTrades(d, sel.kind === 'trade' ? sel.trade : null);
      if (tr) nav(x, { kind: 'trade', trade: tr }); else redraw();
      return;
    }
    if (sel.kind === 'trade') {
      if (action === 'rename') { await F.renameTrade(d, sel.trade); redraw(); return; }
      if (action === 'remove') {
        const ids = new Set(F.tradeOf(d, sel.trade) ? [sel.trade, ...collectTrades(F.tradeOf(d, sel.trade).trade)] : []);
        const to = await F.removeTrade(d, sel.trade);
        afterRemove(x, to, (s) => s.kind === 'trade' && ids.has(s.trade));
      }
    }
  }
  const collectTrades = (tr) => (tr.trades ?? []).flatMap((c) => [c.id, ...collectTrades(c)]);
  function afterRemove(x, to, inside) {
    const d = rootOf(x);
    if (!to) { renderWindow(d); ctx.renderProps(); return; }
    for (const p of [d, d.lower]) { if (p.funcSel && !F.funcOf(d, p.funcSel)) p.funcSel = null; if (p.tradeSel && !F.tradeOf(d, p.tradeSel)) p.tradeSel = null; }
    leaveGone(d, inside, to);
  }
  function functionTarget(d, func) {
    const first = (func.groupAddresses ?? []).map((r) => G.find(d, r.ga)).find((g) => g?.level === 'ga');
    return G.linkLayout(d, (first ? G.holderOf(d, first.node.id) : null) ?? G.firstHolder(d));
  }
  async function dropOnFunctionNode(x, sel, dt) {
    const d = rootOf(x);
    if (sel.kind === 'func' && isGaDrag(dt)) { if (await F.assignGroupAddresses(d, sel.func, gaDragIds(dt))) { renderWindow(d); ctx.renderProps(); } return; }
    if (sel.kind === 'fga' && isComDrag(dt)) { dropComOnGa(d, sel.ga, dt); return; }
    if (sel.kind === 'trade' && isDeviceDrag(dt)) { if (await F.setDeviceTrade(d, sel.trade, deviceDragIds(dt))) { renderWindow(d); ctx.renderProps(); } return; }
    if (sel.kind === 'trade') {
      const { items, files } = droppedProducts(dt);
      if (items.length || files.length) await addDevices(d, { items, files, trade: sel.trade });
      else if (dt.files?.length) setStatus(t('Nur .knxprod-Dateien können hinzugefügt werden.'), 'hint');
    }
  }
  async function moveFunctionHere(x, fnId, spaceId) {
    const d = rootOf(x);
    if (await F.moveFunction(d, fnId, spaceId)) {
      for (const p of [d, d.lower]) p.expanded.add(`space:${spaceId}`);
      renderWindow(d);
      ctx.renderProps();
      return true;
    }
    return false;
  }

  async function toGlobal(x, ids) {
    const d = rootOf(x);
    if (!ids.length) { setStatus(t('Nichts übernommen.')); return; }
    if (!(await ask(t('Produkte im Projekt sind in der Regel gegenüber dem Original verändert, z. B. durch Schema-Upgrades der ETS. Für den globalen Katalog besser immer die Original-Datei des Herstellers (.knxprod) importieren.'),
      { title: t('In den globalen Katalog übernehmen?'), kind: 'warning', icon: 'alert-outline', buttons: [{ label: t('Trotzdem übernehmen'), value: true }, { label: t('Abbrechen'), value: false, primary: true }] }))) { setStatus(t('Nichts übernommen.')); return; }
    const entries = ids.map((pid) => d.catalog.find((c) => c.id === pid));
    const labels = entries.map((e, i) => entryName(e, d.project.devices) || ids[i]);
    const dlg = createImportDialog(document.body, {
      title: t('In den globalen Katalog übernehmen'),
      files: labels.map((name) => ({ name })),
    });
    let added = 0;
    let present = 0;
    let failed = 0;
    let cancelled = 0;
    for (const [i, pid] of ids.entries()) {
      if (dlg.cancelled) { dlg.set(i, { state: 'cancelled', text: t('Abgebrochen – nicht übernommen') }); cancelled++; continue; }
      setStatus(t('Übernehme {i} von {n} in den globalen Katalog …', { i: i + 1, n: ids.length }));
      dlg.set(i, { state: 'running' });
      try {
        const r = await api.projects.catalog.toGlobal(d.id, pid);
        if (r.status === 'added') { added++; dlg.set(i, { state: 'ok', text: t('Übernommen: {name}', { name: labels[i] }) }); }
        else { present++; dlg.set(i, { state: 'same', text: t('Übersprungen – bereits im globalen Katalog') }); }
      } catch (err) { failed++; dlg.set(i, { state: 'error', text: t('Fehler: {fehler}', { fehler: err.message }) }); }
    }
    if (added) await ctx.refreshCatalog?.();
    await loadGlobal(d);
    let msg;
    if (ids.length === 1 && (added || present) && !failed && !cancelled) {
      msg = added ? t('„{name}“ in den globalen Katalog übernommen', { name: labels[0] }) : t('„{name}“ liegt bereits im globalen Katalog – nicht übernommen', { name: labels[0] });
    } else {
      msg = [
        present && ids.length > 1 ? tn(present, 'Nicht alle übernommen – 1 bereits im globalen Katalog vorhanden', 'Nicht alle übernommen – {n} bereits im globalen Katalog vorhanden') : '',
        added ? tn(added, '1 Eintrag in den globalen Katalog übernommen', '{n} Einträge in den globalen Katalog übernommen') : '',
        failed ? tn(failed, '1 Fehler', '{n} Fehler') : '',
        cancelled ? tn(cancelled, '1 abgebrochen', '{n} abgebrochen') : '',
      ].filter(Boolean).join(' · ') || t('Nichts übernommen.');
    }
    dlg.finish(msg);
    setStatus(msg, failed ? true : undefined);
    renderPanes(d, (p) => p.panel === 'catalog');
    ctx.renderProps();
  }

  function dropOnSpaceNode(d, n, dt) {
    const fsel = F.selOf(n.key);
    if (fsel) { dropOnFunctionNode(d, fsel, dt); return; }
    const sel = B.selOf(n.key);
    if (!sel) return;
    if (isFuncDrag(dt)) { if (sel.kind === 'space') moveFunctionHere(d, dt.getData(FUNC_DRAG_TYPE), sel.space); return; }
    const target = sel.kind === 'space' ? sel.space : null;
    if (isSpaceDrag(dt)) { if (sel.kind === 'space' || sel.kind === 'root') B.moveSpace(d, dt.getData(SPACE_DRAG_TYPE), target); return; }
    if (isDeviceDrag(dt)) { if (sel.kind === 'space' || sel.kind === 'noroom') B.moveDevice(d, deviceDragIds(dt), target); return; }
    if (n.refuse) refuseDrop(d, dt);
    else if (sel.kind === 'space' || sel.kind === 'noroom') dropOn(d, null, dt, target);
  }

  async function removeDevice(x, devId) {
    const d = rootOf(x);
    const dv = d.project.devices.find((v) => v.id === devId);
    if (!dv || P.removeBusy) return;
    if (ctx.onlineRunning?.(d.id, devId)) { setStatus(t('Eine Online-Funktion läuft gerade'), 'hint'); return; }
    if (sh.refuseBusy(d, devId)) return;
    if (!(await ask(`${t('Gerät „{name}“ aus dem Projekt löschen?', { name: deviceLabel(dv) })}\n\n${t('Gerät und Einstellungen werden endgültig gelöscht.')}`, { title: t('Gerät löschen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE() }))) return;
    P.removeBusy = true;
    try {
      const info = await projectOp(api, { label: L(STEP_DEVICE_DELETED, { name: deviceLabel(dv) }), object: { kind: 'device', id: devId, text: deviceLabel(dv) }, jump: deleteJump(d, dv) }, () => dropDevice(d, devId));
      await afterDeviceRemoval(d, [info]);
    } finally { P.removeBusy = false; }
  }
  async function removeDevices(x, ids) {
    const d = rootOf(x);
    const devs = [...new Set(ids)].map((id) => d.project.devices.find((v) => v.id === id)).filter(Boolean);
    if (devs.length < 2) { if (devs.length) await removeDevice(x, devs[0].id); return; }
    if (P.removeBusy) return;
    if (sh.refuseBusyDevices(d, devs)) return;
    if (!(await ask(`${t('{n} Geräte aus dem Projekt löschen?', { n: devs.length })}\n\n${listNames(devs.map(deviceLabel))}\n\n${t('Geräte und Einstellungen werden endgültig gelöscht.')}`, { title: t('Geräte löschen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE() }))) return;
    P.removeBusy = true;
    try {
      const infos = [];
      const batch = globalThis.crypto.randomUUID();
      await projectOp(api, { label: L(STEP_DEVICES_DELETED, { n: devs.length }), object: { kind: 'device', id: devs[0].id, text: deviceLabel(devs[0]) }, jump: deleteJump(d, devs[0]) }, async () => {
        for (const dv of devs) infos.push(await dropDevice(d, dv.id, { quiet: true, batch }));
      });
      await afterDeviceRemoval(d, infos);
      const failed = infos.filter((i) => !i.ok);
      if (failed.length) setStatus(tn(failed.length, '{n} von {total} Geräten konnte nicht gelöscht werden ({error}).', '{n} von {total} Geräten konnten nicht gelöscht werden ({error}).', { total: devs.length, error: failed[0].error }), 'hint');
      else setStatus(t('{n} Geräte wurden gelöscht.', { n: devs.length }));
    } finally { P.removeBusy = false; }
  }
  function deleteJump(d, dv) {
    const parent = parentSelOf(d.panel === 'buildings' ? 'buildings' : 'topology', { space: dv.space, line: deviceLine(dv) }, d.project, { checkLine: false });
    return { view: 'device', dev: dv.id, parent };
  }
  async function dropDevice(d, devId, { quiet = false, batch } = {}) {
    const dv = d.project.devices.find((v) => v.id === devId);
    const info = { id: devId, dv, ok: false, error: '', showing: ctx.view === 'device' && P.upperState?.prj === d.id && P.upperState.dev === devId,
      lowerShows: d.lowerOpen && isDevSel(d.lower.sel) && d.lower.sel.dev === devId };
    if (ctx.onlineRunning?.(d.id, devId)) { info.error = t('Eine Online-Funktion läuft gerade'); setStatus(info.error, quiet ? undefined : 'hint'); return info; }
    await dropDeviceTabs(d.id, devId, { forget: false });
    try {
      if (batch) await api.projects.devices.remove(d.id, devId, { batch }); else await api.projects.devices.remove(d.id, devId);
      info.ok = true;
      forgetHistory(d.id, devId);
      setStatus(t('Gerät „{name}“ wurde gelöscht.', { name: deviceLabel(dv) }));
      forgetDevice(d.id, devId);
    } catch (e) { info.error = e.message; setStatus(e.message, quiet ? undefined : e); }
    return info;
  }
  async function afterDeviceRemoval(d, infos) {
    sh.markGaLengthsStale?.(d);
    try { await refresh(d); } catch { }
    for (const { id } of infos) for (const p of [d, d.lower]) if (p.tableSel === id) p.tableSel = null;
    savePanes(d);
    const lowerInfo = infos.find((i) => i.lowerShows);
    const jump = infos.find((i) => i.showing || ((d.sel.kind === 'dev' || d.sel.kind === 'page') && d.sel.dev === i.id));
    const parentOf = (x, dv) => parentSelOf(x.panel, { space: dv.space, line: deviceLine(dv) }, d.project, { checkLine: false });
    if (lowerInfo) {
      const to = parentOf(d.lower, lowerInfo.dv);
      applySel(d.lower, to.kind === 'none' ? { kind: 'root' } : to);
      d.pendingLowerPart = null;
    }
    if (jump && isActive(d.id)) {
      const to = d.panel === 'buildings' || d.panel === 'topology' ? parentOf(d, jump.dv) : (deviceLine(jump.dv) ? { kind: 'line', line: deviceLine(jump.dv) } : { kind: 'none' });
      location.hash = stamp(d, hashOf(d.id, to));
      if (d.lowerOpen) renderWindow(d, 'lower');
    } else {
      renderWindow(d);
      ctx.renderProps();
    }
    if (lowerInfo) { savePanes(d); if (!jump && isActive(d.id)) { const h = fullHash(d); if (location.hash !== h) replaceHash(h); d.lastHash = h; } }
  }

  return { moveFree, removeGasHere, renameGasHere, removeGaHere, readGaValues, writeGaValues, writeGaPress, writeGaRelease, changeGaStyle, importGas, onGaMenu, onSpaceMenu, onFunctionMenu, collectTrades, moveFunctionHere, toGlobal, dropOnSpaceNode, removeDevice, removeDevices };
}
