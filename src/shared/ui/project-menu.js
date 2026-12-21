import { deviceLabel, deviceName } from '../core/device-label.js';
import { couplerOf } from '../core/filter-table.js';
import { isDummyApp } from '../core/project-info.js';
import { ask, YES_NO_SAFE } from './dialog.js';
import { askForm } from './form-dialog.js';
import { linkMenu } from './ko-table.js';
import { koJumpItems, isKoOpen, KO_OPEN_SECOND } from './ko-jump.js';
import { revealMenuItems, isRevealAction } from './extension-reveal.js';
import { extensionsAccess } from './extensions-access.js';
import { firstEntryOfLevel } from '../core/ko-tree.js';
import { isFolderKey } from './project-search-folders.js';
import { devicesInArea, deviceLine } from '../core/topology.js';
import { etsCaps } from '../core/schema-caps.js';
import { canAddChild, parentOfLine } from '../core/topology-media.js';
import { createDeviceInfo } from './device-info.js';
import { createFilterTableDialog } from './filter-table-dialog.js';
import { t, tn } from './i18n.js';
import { deviceBusyText } from './device-busy-note.js';
import { listNames } from './name-list.js';
import { programItems, programOnlyItem, maskNumber, isProgramAction, APP_PROGRAM_ACTIONS, DOWNLOAD_PLUGIN_TEXT } from './program-menu.js';
import { programSelection, programGas, gasMayHaveDevices } from './program-selection.js';
import { programKey, programShortcut } from './keys.js';
import { serialOffer } from '../core/ia-program.js';
import { parseAddress } from '../core/line-scan.js';
import { isDevSel, lineKind, rootOf } from './project-kit.js';
import { withSel } from './with-sel.js';
import { askGaExport } from './ga-export-dialog.js';
import { DEVICE_ICON } from './device-icon.js';

export function createProjectMenu(sh) {
  const { ctx, P, RO, setStatus, tabKey } = sh;
  const flushFailedText = (...a) => sh.flushFailedText(...a);
  const { B, entryOf, F, G, SF } = sh;
  const { selKey } = sh;
  const { nav } = sh;
  const addArea = (...a) => sh.addArea(...a);
  const addLine = (...a) => sh.addLine(...a);
  const clipItems = (...a) => sh.clipItems(...a);
  const copyDevices = (...a) => sh.copyDevices(...a);
  const copyGas = (...a) => sh.copyGas(...a);
  const importGas = (...a) => sh.importGas(...a);
  const copyKo = (...a) => sh.copyKo(...a);
  const copyKoGa = (...a) => sh.copyKoGa(...a);
  const koClipReason = (...a) => sh.koClipReason(...a);
  const pasteKo = (...a) => sh.pasteKo(...a);
  const selectCom = (...a) => sh.selectCom(...a);
  const sendKoGa = (...a) => sh.sendKoGa(...a);
  const unlinkKoGa = (...a) => sh.unlinkKoGa(...a);
  const copyObject = (...a) => sh.copyObject(...a);
  const copyableOf = (...a) => sh.copyableOf(...a);
  const duplicateDevice = (...a) => sh.duplicateDevice(...a);
  const linkDialog = (...a) => sh.linkDialog(...a);
  const markedDeviceIds = (...a) => sh.markedDeviceIds(...a);
  const markedGaIds = (...a) => sh.markedGaIds(...a);
  const onFunctionMenu = (...a) => sh.onFunctionMenu(...a);
  const onGaMenu = (...a) => sh.onGaMenu(...a);
  const onSpaceMenu = (...a) => sh.onSpaceMenu(...a);
  const openCatalog = (...a) => sh.openCatalog(...a);
  const pasteClip = (...a) => sh.pasteClip(...a);
  const refreshAfterProgram = (...a) => sh.refreshAfterProgram(...a);
  const removeDevices = (...a) => sh.removeDevices(...a);
  const gaClipItems = (...a) => sh.gaClipItems(...a);
  const readGaValues = (...a) => sh.readGaValues(...a);
  const writeGaValues = (...a) => sh.writeGaValues(...a);
  const removeGasHere = (...a) => sh.removeGasHere(...a);
  const renameGasHere = (...a) => sh.renameGasHere(...a);
  const removeGaHere = (...a) => sh.removeGaHere(...a);
  const removeLine = (...a) => sh.removeLine(...a);
  const addSegment = (...a) => sh.addSegment(...a);
  const removeSegment = (...a) => sh.removeSegment(...a);
  const renameSegment = (...a) => sh.renameSegment(...a);
  const renameDevice = (...a) => sh.renameDevice(...a);
  const renameLine = (...a) => sh.renameLine(...a);
  const renderWindow = (...a) => sh.renderWindow(...a);
  const treeMarkedIds = (...a) => sh.treeMarkedIds(...a);
  const unlinkAll = (...a) => sh.unlinkAll(...a);
  const withPaste = (...a) => sh.withPaste(...a);
  const devicePasteItems = (...a) => sh.devicePasteItems(...a);

  const MENU_KEYS = { rename: 'rename', remove: 'delete', open: 'open' };
  const keyed = (items) => items.map((it) => (it.action && MENU_KEYS[it.action] && !it.shortcut ? { ...it, shortcut: MENU_KEYS[it.action] } : it));
  const openItem = () => ({ action: 'open', icon: 'folder-open-outline', label: t('Öffnen') });
  const duplicateItem = () => ({ action: 'duplicate', icon: 'content-duplicate', label: t('Duplizieren'), title: t('Kopie mit allen Einstellungen, ohne physikalische Adresse und ohne Gruppenadressen') });
  const renameItem = () => ({ action: 'rename', icon: 'pencil-outline', label: t('Umbenennen') });
  const noShortcut = (items) => items.map(({ shortcut, ...it }) => (it.items ? { ...it, items: noShortcut(it.items) } : isProgramAction(it.action) && shortcut ? { ...it, shortcut } : it));
  function devicesMenu(d, devs, { node = null, removeAction = 'remove', keys = true } = {}) {
    const one = node && devs.length === 1 ? devs[0] : null;
    const off = devs.length ? '' : t('Kein Gerät in der Auswahl');
    const lead = (node && devs.find((v) => node.key === `dev:${v.id}`)) || devs[0];
    const remove = { action: removeAction, icon: 'close', label: one ? t('Löschen') : t('Geräte löschen'), ...(off && { disabled: true, title: off }) };
    const items = [...(one ? [openItem()] : []), ...programMenu(d, devs, lead), ...(one && !RO ? [duplicateItem()] : []), ...clipItems('device', off), ...(one && node ? devicePasteItems(d, node) : []),
      ...(one ? [...infoItem(d, one.id), ...filterItem(d, one.id), renameItem()] : []), remove,
      ...(one && node.trade ? [{ action: 'untrade', icon: 'tools', label: t('Aus Gewerk entfernen') }] : [])];
    return keys ? items : noShortcut(items);
  }
  const gaExportItem = (off = '') => ({ action: 'ga-export', icon: 'file-export-outline', label: t('Gruppenadressen exportieren …'), ...(off && { disabled: true, title: off }) });
  const gaImportItem = () => ({ action: 'ga-import', icon: 'file-import-outline', label: t('Gruppenadressen importieren …'), title: t('ETS-XML oder CSV einlesen; vor dem Übernehmen zeigt ein Bericht die Änderungen') });
  const canImportGas = (d) => !RO && !sh.frozen(d) && !!ctx.config.modules?.gaImport && !!ctx.config.api?.projects?.groupAddresses?.importPlan;
  const gaTransferItems = (d, { off = '', imp = false } = {}) => (G.legacyFree(d) ? [] : [{ separator: true }, gaExportItem(off), ...(imp && canImportGas(d) ? [gaImportItem()] : [])]);
  function gaExportOnly(d, n) {
    if (d.panel !== 'groups' || G.legacyFree(d)) return [];
    const ft = folderTargets(d, n);
    if (ft) return ft.kind === 'ga' ? [gaExportItem(ft.ids.length ? '' : t('Keine Gruppenadresse in der Auswahl'))] : [];
    return G.selOf(n.key)?.kind === 'ga' || n.key === 'groot' ? [gaExportItem()] : [];
  }
  function gaExportScope(d, n) {
    const ft = folderTargets(d, n);
    if (ft?.kind === 'ga') return ft.ids;
    if (n.key === 'groot') return null;
    const gs = G.selOf(n.key);
    if (gs?.kind !== 'ga') return undefined;
    const marked = markedGaIds(d, gs.ga);
    return marked.length ? marked : [gs.ga];
  }
  async function exportGas(d, n) {
    const selection = gaExportScope(d, n);
    if (selection === undefined || (selection && !selection.length)) return;
    const root = rootOf(d);
    await askGaExport({ tree: root.project.groupAddresses ?? { mains: [] }, selection, projectName: root.project?.name ?? '' });
  }
  function gasMenu(d, ids, { node = null, removeAction = 'remove', keys = true } = {}) {
    if (node && ids.length === 1) {
      const m = G.menu(d, node);
      const range = G.find(d, G.selOf(node.key)?.ga)?.level !== 'ga';
      return m ? [...gaProgramItems(d, ids, node), ...withPaste(d, node, m), ...gaTransferItems(d, { imp: range })] : [];
    }
    if (G.legacyFree(d)) return [];
    const off = ids.length ? '' : t('Keine Gruppenadresse in der Auswahl');
    const lock = (it) => (off ? { ...it, disabled: true, title: off } : it);
    const items = [...gaProgramItems(d, ids, node), ...gaClipItems(d, off), ...(ids.length > 1 ? [lock({ action: 'ga-rename-many', icon: 'find-replace', label: t('Mehrfach umbenennen …') })] : []), lock({ action: removeAction, icon: 'close', label: t('Gruppenadressen löschen') }), ...(G.readItems(d).length ? [{ separator: true }] : []), ...G.readItems(d).map(lock), ...G.writeItems(d, ids).map(lock), ...gaTransferItems(d, { off })];
    return keys ? items : noShortcut(items);
  }
  function gaProgramSelection(d, ids, node = null) {
    const root = rootOf(d);
    const gs = node ? G.selOf(node.key) : null;
    const sel = gs?.kind === 'ga' ? { kind: 'ga', ga: gs.ga } : { kind: 'gfolder' };
    return programSelection({ project: root.project, region: 'tree', sel, selGas: ids, needsPlugin: (dv) => pluginApp(root, dv), isDummy: (dv) => dummyApp(root, dv) });
  }
  function gaProgramItems(d, ids, node = null) {
    if (!ctx.programOps) return [];
    const root = rootOf(d);
    const gs = node ? G.selOf(node.key) : null;
    const gas = ids.length ? programGas(root.project, gs?.kind === 'ga' ? { kind: 'ga', ga: gs.ga } : { kind: 'gfolder' }, ids) : [];
    return [programOnlyItem({ disabled: gasMayHaveDevices(root.project, gas) ? '' : t('Kein Gerät in der Auswahl') }), { separator: true }];
  }
  function cchTarget(d, n) {
    const [, devId, ...rest] = n.key.split(':');
    const levelKey = rest.join(':');
    const root = rootOf(d);
    const dv = root.project.devices.find((v) => v.id === devId);
    const entries = dv ? sh.koEntriesOf(root, dv) : null;
    const path = entries?.levels?.find((p) => p.at(-1)?.key === levelKey) ?? [];
    return { dev: devId, e: entries ? firstEntryOfLevel(entries, levelKey, path) : null, dv, place: { names: path.map((x) => x.name).filter((x) => typeof x === 'string' && x) } };
  }
  function cchRevealItems(d, tg) {
    if (!tg.dv) return [];
    const root = rootOf(d);
    extensionsAccess(ctx);
    const live = ctx.tabs.find((v) => v.key === tabKey(root.id, tg.dev))?.state;
    return revealMenuItems(ctx, live?.model ? live : { prj: root.id, dev: tg.dev, appId: tg.dv.appId }, d.isLower ? 'split' : 'main', tg.place);
  }
  function menuOf(d, n) {
    if (n.key.startsWith('cch:')) { const tg = cchTarget(d, n); return [...koJumpItems(tg.e), ...cchRevealItems(d, tg)]; }
    if (sh.frozen(d)) {
      if (!n.key.startsWith('dev:')) return gaExportOnly(d, n);
      const a = n.key.slice(4);
      return [{ action: 'open', icon: 'folder-open-outline', label: t('Öffnen') }, ...infoItem(d, a), ...filterItem(d, a)];
    }
    return keyed(menuBase(d, n));
  }
  function koValues(d, ids) {
    const root = rootOf(d);
    if (!root.dpts && (ctx.diagnostics?.writeValues || ctx.diagnostics?.readValues)) sh.loadDpts?.(root);
    return G.koValueItems(root, ids);
  }
  function menuBase(d, n, own = false) {
    if (RO) return n.key.startsWith('dev:') ? [openItem(), ...filterItem(d, n.key.slice(4))] : gaExportOnly(d, n);
    if (!own) {
      const ft = folderTargets(d, n);
      if (ft) { const tm = targetMenu(d, ft, n); const rest = menuBase(d, n, true); return [...tm, ...(tm.length && rest.length ? [{ separator: true }] : []), ...rest]; }
    }
    { const sm = SF.menu(n); if (sm) return sm; }
    if (n.key === 'dlreq' || n.key === 'bdlreq') return [];
    if (d.panel === 'buildings') { const m = B.menu(d, n) ?? F.menu(d, n); if (m) return withPaste(d, n, m); }
    if (d.panel === 'groups') { const gs = G.selOf(n.key); if (gs?.kind === 'ga') return gasMenu(d, markedGaIds(d, gs.ga), { node: n }); const m = G.menu(d, n); if (m) return [...withPaste(d, n, m), ...(n.key === 'groot' ? gaTransferItems(d, { imp: true }) : [])]; }
    const add = (kind) => ({ 'add-area': { action: 'add-area', icon: 'lan', label: t('Bereiche hinzufügen') },
      'add-line': { action: 'add-line', icon: 'lan', label: t('Linien hinzufügen') },
      'add-segment': { action: 'add-segment', icon: 'ray-vertex', label: t('Segmente hinzufügen') },
      add: { action: 'add', icon: DEVICE_ICON, label: t('Geräte hinzufügen') } })[kind];
    const rename = renameItem();
    const remove = (title) => ({ action: 'remove', icon: 'close', label: t('Löschen'), title });
    if (n.key === 'none') return [add('add')];
    if (n.key === 'pcat') return [add('add')];
    const [kind, a] = n.key.split(':');
    if (kind === 'dev') return devicesMenu(d, programTargets(d, a), { node: n });
    if (kind === 'co' && n.dragCom) {
      const gas = n.dragCom.coms[0].gas;
      return linkMenu(gas, { copyOff: gas ? '' : t('Kommunikationsobjekt {nr} hat keine Gruppenadressen.', { nr: n.dragCom.number }), pasteOff: koClipReason(d) }, { value: koValues(d, n.sendGa ? [n.sendGa] : []) });
    }
    if (kind === 'coga' && n.comGa) {
      const value = koValues(d, [n.comGa.ga]);
      return [...(value.length ? [...value, { separator: true }] : []), { action: 'send', icon: 'send-outline', label: t('Sendend setzen'), disabled: n.comGa.first },
        { action: 'unlink', icon: 'link-variant-off', label: t('Trennen'), shortcut: 'delete' },
        { action: 'copy-koga', icon: 'content-copy', label: t('Kopieren'), shortcut: 'mod+c' }];
    }
    if (kind === 'segment') return [add('add'), rename, remove()];
    if (kind !== 'line') return [];
    const k = lineKind(a);
    const parent = parentOfLine(d.project.topology, a);
    const segments = etsCaps(d.project.etsSchema).segments && canAddChild(parent, 'segment') ? [add('add-segment')] : [];
    if (k === 'backbone') return withPaste(d, n, [...(canAddChild(parent, 'area') ? [add('add-area')] : []), ...segments, rename]);
    const count = k === 'area' ? devicesInArea(d.project.devices, +a.split('.')[0]).length : d.project.devices.filter((x) => deviceLine(x) === a).length;
    const hint = !count ? '' : k === 'area' ? tn(count, 'Enthält 1 Gerät – nur leere Bereiche können gelöscht werden.', 'Enthält {n} Geräte – nur leere Bereiche können gelöscht werden.')
      : tn(count, 'Enthält 1 Gerät – nur leere Linien können gelöscht werden.', 'Enthält {n} Geräte – nur leere Linien können gelöscht werden.');
    return withPaste(d, n, [...(k === 'area' && canAddChild(parent, 'line') ? [add('add-line')] : []), ...segments, add('add'), rename, { ...remove(hint), disabled: count > 0 }]);
  }

  function programMenu(d, devs, lead = devs[0]) {
    if (!ctx.programOps) return [];
    const root = rootOf(d);
    const real = devs.filter((x) => !dummyApp(root, x));
    if (lead && dummyApp(root, lead)) lead = real[0] ?? lead;
    const app = lead ? entryOf(root, lead)?.apps?.find((a) => a.id === lead.appId) : null;
    const plugin = real.some((x) => pluginApp(root, x));
    const off = !devs.length ? t('Kein Gerät in der Auswahl') : !real.length ? t('Nichts zu programmieren') : real.some((x) => x.address) ? '' : real.length > 1 ? t('Kein Gerät hat eine physikalische Adresse.') : t('Das Gerät hat keine physikalische Adresse.');
    return [...programItems({ disabled: off, mask: maskNumber(app?.mask), plugin }), { separator: true }];
  }
  const FIXED_FOLDERS = { topology: ['none', 'dlreq'], buildings: ['noroom', 'bdlreq'], groups: ['gunassigned'] };
  function topoSel(key) {
    const [kind, a, seg] = key.split(':');
    return kind === 'line' && a ? { kind: 'line', line: a } : kind === 'segment' && a ? { kind: 'segment', line: a, segment: +seg } : null;
  }
  function buildingSel(key) {
    const sel = B.selOf(key) ?? F.selOf(key);
    return sel && (sel.kind === 'space' || sel.kind === 'trade') ? sel : null;
  }
  function folderTargets(d, n) {
    const sel = FIXED_FOLDERS[d.panel]?.includes(n.key) ? { kind: n.key } : isFolderKey(n.key) ? SF.selOf(n.key, d.panel) : d.panel === 'topology' ? topoSel(n.key) : d.panel === 'buildings' ? buildingSel(n.key) : null;
    if (!sel) return null;
    const x = withSel(d, sel);
    return d.panel === 'groups' ? { kind: 'ga', ids: G.gaRows(x).map((r) => r.id) } : { kind: 'dev', devs: sh.devicesOf(x) };
  }
  function targetMenu(d, ft, n = null) {
    const o = { removeAction: 'remove-targets', keys: false };
    if (ft.kind !== 'dev') return gasMenu(d, ft.ids, o);
    const items = devicesMenu(d, ft.devs, o);
    if (!n || !sh.copyableOf(d, n.key)) return items;
    const own = { 'copy-device': t('Geräte kopieren'), 'cut-device': t('Geräte ausschneiden') };
    return items.map((it) => (own[it.action] ? { ...it, label: own[it.action] } : it));
  }
  async function onFolderTargets(d, ft, action, o) {
    if (ft.kind === 'dev') {
      if (isProgramAction(action)) await runProgram(d, null, action, o, ft.devs);
      else if (action === 'copy-device' || action === 'cut-device') copyDevices(d, ft.devs.map((v) => v.id), action === 'cut-device');
      else if (action === 'remove-targets') await removeDevices(d, ft.devs.map((v) => v.id));
      else return false;
      return true;
    }
    if (isProgramAction(action)) await runGaProgram(d, action, () => gaProgramSelection(d, ft.ids));
    else if (action === 'copy-ga' || action === 'cut-ga') copyGas(d, ft.ids, action === 'cut-ga');
    else if (action === 'ga-rename-many') await renameGasHere(d, ft.ids);
    else if (action === 'readvalue') await readGaValues(d, ft.ids);
    else if (action.startsWith('writevalue:')) await writeGaValues(d, ft.ids, action.slice('writevalue:'.length));
    else if (action === 'remove-targets') { if (ft.ids.length > 1) await removeGasHere(d, ft.ids); else if (ft.ids.length) await removeGaHere(d, ft.ids[0]); }
    else return false;
    return true;
  }
  const pluginApp = (root, dv) => !!dv && entryOf(root, dv)?.apps?.find((a) => a.id === dv.appId)?.downloadPlugin === true;
  const dummyApp = (root, dv) => !!dv && isDummyApp(entryOf(root, dv)?.apps?.find((a) => a.id === dv.appId));
  function programTargets(d, devId, key = false) {
    const root = rootOf(d);
    const tm = treeMarkedIds(d);
    const ids = tm?.includes(devId) ? tm : key ? [devId] : markedDeviceIds(d, devId);
    return ids.map((id) => root.project.devices.find((v) => v.id === id)).filter(Boolean);
  }
  async function runProgram(d, devId, action, o, devs = null) {
    const root = rootOf(d);
    const ops = ctx.programOps;
    if (!ops) return;
    devs ??= programTargets(d, devId, !!o?.key);
    if (!devs.length) return;
    const skipped = [];
    const todo = devs.filter((dv) => {
      if (dummyApp(root, dv)) return false;
      if (!dv.address) skipped.push({ device: dv, reason: 'noAddress' });
      else if (APP_PROGRAM_ACTIONS.includes(action) && pluginApp(root, dv)) skipped.push({ device: dv, reason: 'plugin' });
      else return true;
      return false;
    });
    if (!todo.length) { setStatus(!skipped.length ? t('Nichts zu programmieren') : skipped.every((x) => x.reason === 'plugin') ? t(DOWNLOAD_PLUGIN_TEXT) : t('Nichts zu programmieren: {reasons}', { reasons: skippedReasons(skipped) }), 'hint'); return; }
    if (skipped.length) setStatus(skippedNote(skipped), 'note');
    await startProgram(d, todo, action);
  }
  async function startProgram(d, devs, action, note = '') {
    const root = rootOf(d);
    const ops = ctx.programOps;
    if (!ops || !devs?.length) return;
    const all = root.project.devices.map((x) => ({ id: x.id, serial: x.serialNumber }));
    const specs = devs.map((dv) => ({ id: dv.id, label: deviceLabel(dv), address: dv.address ?? '', name: deviceName(dv), offer: serialOffer({ id: dv.id, serial: dv.serialNumber }, all), adr: !!dv.loaded?.address, mask: maskNumber(entryOf(root, dv)?.apps?.find((a) => a.id === dv.appId)?.mask) }));
    let oldIas;
    if (action === 'prog-overwrite') {
      const bad = (v) => { const ia = parseAddress(v); return ia === null || ia === 0; };
      const got = await askForm({
        title: t('Überschreibe physikalische Adresse'), okLabel: t('OK'),
        fields: specs.map((sp) => ({ key: sp.id, label: t('Alte physikalische Adresse von {name}', { name: sp.label }), value: '', required: true, placeholder: '1.1.20' })),
        note: t('Das Gerät am Bus mit dieser Adresse bekommt die physikalische Adresse des Projektgeräts, ohne dass die Programmiertaste gedrückt wird.'),
        validate: (v) => (specs.some((sp) => v[sp.id]?.trim() && bad(v[sp.id])) ? t('Ungültige physikalische Adresse – erwartet wird Bereich.Linie.Teilnehmer, z. B. 1.1.20.') : ''),
      });
      if (!got) return;
      oldIas = Object.fromEntries(specs.map((sp) => [sp.id, got[sp.id].trim()]));
    }
    if (action === 'factory') {
      const text = devs.length === 1 ? t('Gerät „{name}“ auf den Werkszustand zurücksetzen?', { name: deviceLabel(devs[0]) })
        : `${t('{n} Geräte auf den Werkszustand zurücksetzen?', { n: devs.length })}\n\n${listNames(devs.map(deviceLabel))}`;
      if (!(await ask(`${text}\n\n${t('Applikation, Parameter und physikalische Adresse gehen im Gerät verloren.')}${note ? `\n\n${note}` : ''}`, { title: t('Werkszustand'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE() }))) return;
    }
    const ids2 = new Set(specs.map((sp) => sp.id));
    if ((await ctx.flushSaves?.((st) => st.prj === root.id && ids2.has(st.dev))) === false) { setStatus(flushFailedText(), 'hint'); return; }
    const r = ops.start({ project: root.id, projectName: root.project?.name, devices: specs, action, oldIas });
    if (r.error) { setStatus(t('Programmieren ist hier nicht möglich.'), 'hint'); return; }
    ctx.showOps?.();
  }
  function panelRegionOf(root, mark) {
    const pane = mark?.closest('.project-pane');
    if (!pane || !P.winHost?.contains(pane)) return null;
    const slot = pane.querySelector('.project-device-slot');
    const inPanel = !!mark.closest('.project-panel');
    const deviceShown = !!slot && !slot.hidden;
    if (!inPanel && !(deviceShown && slot.contains(mark)) && !mark.classList.contains('project-center')) return null;
    return { lower: pane.classList.contains('is-lower') && !!root.lowerOpen, region: inPanel ? 'tree' : deviceShown ? 'device' : 'table' };
  }
  function programRegionOf(d, mark = null) {
    const root = rootOf(d);
    const here = mark ? panelRegionOf(root, mark.closest?.('.project-center') ?? mark) : null;
    if (here) { root.lastPanelRegion = here; return { x: here.lower ? root.lower : root, region: here.region, pane: mark.closest('.project-pane') }; }
    const found = [...(P.winHost?.querySelectorAll('.is-last-region') ?? [])].map((m) => panelRegionOf(root, m)).find(Boolean);
    if (found) root.lastPanelRegion = found;
    const last = found ?? root.lastPanelRegion;
    const paneOf = (lower) => P.winHost?.querySelector(`.project-pane.is-${lower ? 'lower' : 'upper'}`) ?? null;
    if (last && (!last.lower || root.lowerOpen) && paneOf(last.lower)) return { x: last.lower ? root.lower : root, region: last.region, pane: paneOf(last.lower) };
    const x = sh.act(root);
    return { x, region: 'tree', pane: paneOf(x.isLower) };
  }
  const ROW_SELS = [['data-line', 'line'], ['data-space', 'space'], ['data-func', 'func'], ['data-trade', 'trade']];
  function assocDevices(x, pane) {
    if (!pane?.querySelector('.project-assocs-list:not([hidden])') || !Object.hasOwn(x, 'assocMarks') || !x.assocMarks?.length) return [];
    const marks = new Set(x.assocMarks);
    return sh.assocRows(x).filter((r) => marks.has(r.key) && r.dev && !r.bus).map((r) => r.dev);
  }
  function programSelectionOf(d, o = {}) {
    const root = rootOf(d);
    const { x, region, pane } = programRegionOf(d, o.mark);
    const rows = (attr) => [...(pane?.querySelectorAll(`.project-devices-list:not([hidden]) tr.selected[${attr}]`) ?? [])].map((r) => r.getAttribute(attr));
    const kind = x.sel?.kind;
    const tree = region === 'tree';
    return programSelection({
      project: root.project, region, sel: x.sel, marked: tree ? treeMarkedIds(x) ?? undefined : undefined,
      tableMarked: region === 'table' ? { devices: [...rows('data-dev'), ...assocDevices(x, pane)], gas: rows('data-ga'), sels: ROW_SELS.flatMap(([attr, key]) => rows(attr).map((v) => ({ kind: key, [key]: v }))) } : undefined,
      openDevice: isDevSel(x.sel) ? x.sel.dev : null,
      selDevices: tree && (kind === 'tfolder' || kind === 'bfolder') ? sh.devicesOf(x).map((v) => v.id) : undefined,
      selGas: tree && kind === 'ga' ? sh.treeMarkedGaTree?.(x) ?? undefined : tree && (kind === 'gfolder' || kind === 'gunassigned') ? G.gaRows(x).map((r) => r.id) : undefined,
      deferGas: !!o.defer,
      needsPlugin: (dv) => pluginApp(root, dv),
      isDummy: (dv) => dummyApp(root, dv),
    });
  }
  function skippedReasons(skipped) {
    const n = (reason) => skipped.filter((x) => x.reason === reason).length;
    return [
      [n('noAddress'), tn(n('noAddress'), '1 Gerät ohne physikalische Adresse', '{n} Geräte ohne physikalische Adresse')],
      [n('plugin'), tn(n('plugin'), '1 Gerät verlangt ein ETS-Plug-in', '{n} Geräte verlangen ein ETS-Plug-in')],
    ].filter(([c]) => c).map(([, text]) => text).join(', ');
  }
  const skippedNote = (skipped) => (skipped.length ? t('{n} übersprungen: {reasons}', { n: skipped.length, reasons: skippedReasons(skipped) }) : '');
  const FROZEN_TEXT = () => t('Das Projekt wird in einem anderen Fenster bearbeitet – hier nur lesen.');
  function programBarState(d, o = {}) {
    if (!ctx.programOps) return undefined;
    if (sh.frozen(d)) return { disabled: true, title: FROZEN_TEXT() };
    const r = programSelectionOf(d, o);
    if (r.pending) return { pending: true };
    if (!r.all.length) return { disabled: true, title: t('Kein Gerät in der Auswahl') };
    if (!r.devices.length) return { disabled: true, title: r.skipped.length ? t('Nichts zu programmieren: {reasons}', { reasons: skippedReasons(r.skipped) }) : t('Nichts zu programmieren') };
    const n = idleDevices(d, r.devices).length;
    return n ? { disabled: false, title: tn(n, '1 Gerät programmieren', '{n} Geräte programmieren') } : { disabled: true, title: t('Programmierung läuft') };
  }
  const idleDevices = (d, devices) => devices.filter((dv) => !sh.deviceBusy(d, dv.id));
  async function programFromBar(d) {
    if (!ctx.programOps) return;
    if (sh.frozen(d)) { setStatus(FROZEN_TEXT(), 'hint'); return; }
    await programResult(d, programSelectionOf(d));
  }
  async function programResult(d, r, { askSkipped = true } = {}) {
    const { skipped } = r;
    const devices = idleDevices(d, r.devices);
    if (!devices.length) {
      setStatus(!r.all.length ? t('Kein Gerät in der Auswahl') : r.devices.length ? t('Programmierung läuft') : skipped.length ? t('Nichts zu programmieren: {reasons}', { reasons: skippedReasons(skipped) }) : t('Nichts zu programmieren'), 'hint');
      return;
    }
    const note = skippedNote(skipped);
    if (devices.length > 1 || (askSkipped && skipped.length)) {
      const q = tn(devices.length, '1 Gerät programmieren?', '{n} Geräte programmieren?');
      if (!(await ask(note ? `${q}\n\n${note}` : q, { title: t('Programmieren'), icon: 'download-outline' }))) return;
    } else if (note) setStatus(note, 'note');
    await startProgram(d, devices, 'prog-partial', '');
  }
  async function runGaProgram(d, action, select) {
    if (!ctx.programOps) return;
    if (action !== 'prog-partial') { setStatus(t('An Gruppenadressen gibt es nur „Programmieren“.'), 'hint'); return; }
    if (sh.frozen(d)) { setStatus(FROZEN_TEXT(), 'hint'); return; }
    const root = rootOf(d);
    if ((await ctx.flushSaves?.((st) => st.prj === root.id)) === false) { setStatus(flushFailedText(), 'hint'); return; }
    const r = select();
    await programResult(d, { all: r.all, devices: r.changed.devices, skipped: r.changed.skipped }, { askSkipped: false });
  }
  async function onProgramKey(e) {
    if (RO || e.defaultPrevented || !P.winHost || P.winHost.hidden || document.querySelector('dialog[open]')) return;
    const action = programKey(e);
    if (!action) return;
    e.preventDefault();
    if (action === 'devinfo') {
      if (!ctx.config.api.diagnostics?.device?.info) return;
      const dr = P.data.get(P.active);
      if (!dr?.project) return;
      const { all } = programSelectionOf(dr, { mark: e.target });
      if (all.length !== 1) { setStatus(all.length ? t('Geräteinfo: bitte genau ein Gerät auswählen') : t('Kein Gerät in der Auswahl'), 'hint'); return; }
      if (!all[0].address) { setStatus(t('Das Gerät hat keine physikalische Adresse.'), 'hint'); return; }
      openDeviceInfo(dr, all[0].id, false);
      return;
    }
    if (!ctx.programOps) { setStatus(t('Programmieren ist hier nicht möglich.'), 'hint'); return; }
    const root = P.data.get(P.active);
    if (!root?.project) return;
    if (sh.frozen(root)) { setStatus(FROZEN_TEXT(), 'hint'); return; }
    const r = programSelectionOf(root, { mark: e.target });
    if (r.gas.length) { const mark = e.target; await runGaProgram(root, action, () => programSelectionOf(root, { mark })); return; }
    if (!r.all.length) { setStatus(t('Kein Gerät in der Auswahl'), 'hint'); return; }
    await runProgram(root, null, action, { key: true }, r.all);
  }
  function infoItem(d, devId) {
    if (!ctx.config.api.diagnostics?.device?.info) return [];
    const dv = rootOf(d).project.devices.find((x) => x.id === devId);
    const off = !dv?.address ? t('Das Gerät hat keine physikalische Adresse.') : '';
    return [{ icon: 'information-outline', label: t('Geräteinfo abfragen'), items: [
      { action: 'devinfo', icon: 'information-outline', label: t('Geräteinfo'), shortcut: programShortcut('devinfo'), disabled: !!off, title: off || t('Das Gerät lesen (nur lesende Telegramme); das Ergebnis steht im Panel „Operationen“') },
      { action: 'devinfo-groups', icon: 'table-search', label: t('Geräteinfo mit Gruppenadressen'), disabled: !!off, title: off || t('Das Gerät samt Adress- und Assoziationstabelle lesen (nur lesende Telegramme); das Ergebnis steht im Panel „Operationen“') },
    ] }];
  }
  function filterItem(d, devId) {
    const dv = rootOf(d).project.devices.find((x) => x.id === devId);
    return couplerOf(dv) ? [{ action: 'filtertable', icon: 'table-filter', label: t('Filtertabelle anzeigen'), title: t('Die Gruppenadressen zeigen, die der Koppler weiterleitet') }] : [];
  }
  function openFilterTable(d, devId) {
    const root = rootOf(d);
    const dv = root.project.devices.find((x) => x.id === devId);
    if (!couplerOf(dv)) return;
    P.filterDialog ??= createFilterTableDialog();
    P.filterDialog.open({ project: root.project, device: dv });
  }
  const ensureDevInfo = () => (P.devInfo ??= createDeviceInfo(ctx, { onChanged: (prj) => refreshAfterProgram(prj), readonly: (prj, dev) => sh.deviceFrozen(prj, dev), busyText: (prj, dev) => deviceBusyText(sh.deviceBusy(prj, dev)) }));
  ctx.operationsResume?.register('deviceInfo', (entry) => ensureDevInfo().resume(entry));
  function openDeviceInfo(d, devId, groups = false) {
    const root = rootOf(d);
    const dv = root.project.devices.find((x) => x.id === devId);
    if (!dv?.address) return;
    ensureDevInfo().start({ project: root.id, device: dv.id, address: dv.address, groups });
  }

  async function onMenu(d, n, action, o) {
    if (isRevealAction(action) && n.key.startsWith('cch:')) { const { dev, place } = cchTarget(d, n); sh.jumpToReveal(d, dev, action, place); return; }
    if (isKoOpen(action) && n.key.startsWith('cch:')) { const { dev, e } = cchTarget(d, n); if (e) sh.jumpToKos(d, dev, e.id, { second: action === KO_OPEN_SECOND }); return; }
    const frozen = sh.frozen(d);
    if (action === 'ga-export' && d.panel === 'groups') { await exportGas(d, n); return; }
    if (action === 'ga-import' && d.panel === 'groups') { if (canImportGas(d)) await importGas(d); return; }
    if (frozen && action !== 'open' && action !== 'filtertable' && action !== 'devinfo' && action !== 'devinfo-groups') return;
    if (action === 'filtertable' && n.key.startsWith('dev:')) { openFilterTable(d, n.key.slice(4)); return; }
    if ((action === 'devinfo' || action === 'devinfo-groups') && n.key.startsWith('dev:')) { openDeviceInfo(d, n.key.slice(4), action === 'devinfo-groups'); return; }
    if (isProgramAction(action) && n.key.startsWith('dev:')) { await runProgram(d, n.key.slice(4), action, o); return; }
    if (action === 'duplicate' && !RO && n.key.startsWith('dev:')) { await duplicateDevice(d, n.key.slice(4)); return; }
    if (RO || frozen) { if (action === 'open' && n.key.startsWith('dev:')) nav(d, { kind: 'dev', dev: n.key.slice(4) }); return; }
    if (action === 'ga-rename-many' && d.panel === 'groups' && G.selOf(n.key)?.kind === 'ga') { await renameGasHere(d, markedGaIds(d, G.selOf(n.key).ga)); return; }
    if (isProgramAction(action) && d.panel === 'groups' && G.selOf(n.key)?.kind === 'ga') { const ids = markedGaIds(d, G.selOf(n.key).ga); await runGaProgram(d, action, () => gaProgramSelection(d, ids, n)); return; }
    { const ft = folderTargets(d, n); if (ft && (await onFolderTargets(d, ft, action, o))) return; }
    if (n.key === 'search' || isFolderKey(n.key)) { await SF.onMenu(d, n, action, d.panel); return; }
    if ((action === 'copy-device' || action === 'cut-device') && n.key.startsWith('dev:')) { copyDevices(d, markedDeviceIds(d, n.key.slice(4)), action === 'cut-device'); return; }
    if (action === 'paste-clip' || action === 'paste-clip-links') { await pasteClip(d, n.key, action === 'paste-clip-links', n.trade); return; }
    const co = /^(copy|cut)-(space|func|trade|ga)$/.exec(action);
    if (co) {
      const cp = copyableOf(d, n.key);
      if (cp?.kind === 'ga' && co[2] === 'ga') copyGas(d, markedGaIds(d, cp.id), co[1] === 'cut');
      else if (cp?.kind === co[2]) copyObject(d, cp.kind, cp.id, co[1] === 'cut');
      return;
    }
    const bsel = d.panel === 'buildings' ? B.selOf(n.key) : null;
    if (bsel) { await onSpaceMenu(d, bsel, action); return; }
    const fsel = d.panel === 'buildings' ? F.selOf(n.key) : null;
    if (fsel) { await onFunctionMenu(d, fsel, action); return; }
    if (action === 'untrade' && n.trade && n.key.startsWith('dev:')) { if (await F.removeDeviceTrade(rootOf(d), n.trade, n.key.slice(4))) { renderWindow(d); ctx.renderProps(); } return; }
    const gsel = d.panel === 'groups' ? G.selOf(n.key) : null;
    if (gsel) { await onGaMenu(d, gsel, action, o); return; }
    if (n.key === 'pcat') { if (action === 'add') openCatalog(d); return; }
    if (action === 'readvalue' || action.startsWith('writevalue:')) {
      const ids = n.key.startsWith('co:') && n.sendGa ? [n.sendGa] : n.key.startsWith('coga:') && n.comGa ? [n.comGa.ga] : [];
      if (ids.length) { if (action === 'readvalue') await readGaValues(d, ids); else await writeGaValues(d, ids, action.slice('writevalue:'.length)); }
      return;
    }
    if (n.key.startsWith('co:') && n.dragCom) {
      const root = rootOf(d);
      const dv = root.project.devices.find((v) => v.id === n.dragCom.dev);
      if (dv && action === 'link') linkDialog(root, dv, n.dragCom.coms, d?.isLower ? 'split' : 'main');
      else if (dv && action === 'unlink') unlinkAll(root, dv.id, n.dragCom.coms.filter((c) => c.gas), d?.isLower ? 'split' : 'main');
      else if (dv && action === 'copy-ko') copyKo(root, dv.id, n.dragCom.coms[0]);
      else if (dv && action === 'paste-ko') pasteKo(root, dv.id, n.dragCom.coms[0], () => selectCom(d, n), d?.isLower ? 'split' : 'main');
      return;
    }
    if (n.key.startsWith('coga:') && n.comGa) {
      if (action === 'send') sendKoGa(d, n);
      else if (action === 'unlink') unlinkKoGa(d, n);
      else if (action === 'copy-koga') copyKoGa(rootOf(d), n.comGa.dev, { com: n.comGa.com, number: n.comGa.number }, n.comGa.ga);
      return;
    }
    const [kind, a] = n.key === 'none' ? ['none', null] : n.key.split(':');
    if (action === 'open') { nav(d, { kind: 'dev', dev: a }); return; }
    if (action === 'add-area') { await addArea(d); return; }
    if (action === 'add-line') { await addLine(d, +a.split('.')[0]); return; }
    if (action === 'add-segment') { await addSegment(d, a); return; }
    const segNo = kind === 'segment' ? +n.key.split(':')[2] : null;
    if (action === 'add') {
      const sel = kind === 'none' ? { kind: 'none' } : kind === 'segment' ? { kind: 'segment', line: a, segment: segNo } : { kind: 'line', line: a };
      if (selKey(d.sel) !== selKey(sel)) nav(d, sel);
      openCatalog(d);
      return;
    }
    if (action === 'rename') {
      if (kind === 'dev') await renameDevice(d, a); else if (kind === 'segment') await renameSegment(d, a, segNo); else await renameLine(d, a);
      return;
    }
    if (action === 'remove') {
      if (kind === 'dev') await removeDevices(d, o?.key ? [a] : markedDeviceIds(d, a)); else if (kind === 'segment') await removeSegment(d, a, segNo); else await removeLine(d, a);
    }
  }

  return { menuOf, onMenu, startProgram, programSelectionOf, programBarState, programFromBar, onProgramKey };
}
