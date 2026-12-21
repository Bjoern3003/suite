import { mod, inField } from './keys.js';
import { regionKeyTarget } from './region-keys.js';
import { deviceLabel } from '../core/device-label.js';
import { subtreeIds, canHoldDevices, canContain } from '../core/buildings.js';
import { canHoldFunctions } from '../core/functions.js';
import { findLine, deviceLine, deviceSegment } from '../core/topology.js';
import { tunnelsOf } from '../core/tunnels.js';
import { t, tn } from './i18n.js';
import { isDevSel, rootOf, topoLabel } from './project-kit.js';
import { projectOp, beginOp, stepLabel as L, stepSel, created } from './project-step.js';
import { N_ } from '../core/i18n.js';
import { gaSubMax } from '../core/group-addresses.js';
import { askAdd } from './add-dialog.js';

const STEP_PASTE_DEVICE = N_('Gerät „{name}“ eingefügt');
const STEP_PASTE_DEVICE_LINKS = N_('Gerät „{name}“ mit Verknüpfungen eingefügt');
const STEP_PASTE_DEVICES = N_('{n} Geräte eingefügt');
const STEP_PASTE_DEVICES_LINKS = N_('{n} Geräte mit Verknüpfungen eingefügt');
const STEP_PASTE_GA = N_('„{name}“ eingefügt');
const STEP_PASTE_GAS = N_('{n} Elemente eingefügt');
const STEP_PASTE_GA_MOVED = N_('„{name}“ verschoben');
const STEP_PASTE_GAS_MOVED = N_('{n} Elemente verschoben');
const STEP_PASTE_SPACE = N_('Ort „{name}“ eingefügt');
const STEP_PASTE_SPACE_LINKS = N_('Ort „{name}“ mit Verknüpfungen eingefügt');
const STEP_PASTE_FUNC = N_('Funktion „{name}“ eingefügt');
const STEP_PASTE_FUNC_LINKS = N_('Funktion „{name}“ mit Verknüpfungen eingefügt');
const STEP_PASTE_TRADE = N_('Gewerk „{name}“ eingefügt');
const STEP_PASTE_TRADE_MOVED = N_('Gewerk „{name}“ verschoben');

export function createProjectClipboard(sh) {
  const { ctx, api, P, RO, setStatus } = sh;
  const { B, F, G, redrawLeadDevice } = sh;
  const { copyKo, copyKoGa, koClipReason, koNodeOf, pasteKo, selectCom } = sh;
  const { selKey } = sh;
  const { refresh } = sh;
  const { koOf, nav, savePanes } = sh;
  const { renderPane, renderWindow, TABLE_KEYS } = sh;
  const { collectTrades, moveFunctionHere } = sh;
  const moveDevice = (...a) => sh.moveDevice(...a);
  const askCertificates = (...a) => sh.askCertificates(...a);
  const showDevice = (...a) => sh.showDevice(...a);

  function copyableOf(d, key) {
    if (d.panel === 'groups') { const gs = G.selOf(key); return gs?.kind === 'ga' && G.find(rootOf(d), gs.ga) ? { kind: 'ga', id: gs.ga } : null; }
    const fs = F.selOf(key);
    if (fs?.kind === 'func') return { kind: 'func', id: fs.func };
    if (fs?.kind === 'trade') return { kind: 'trade', id: fs.trade };
    const bs = B.selOf(key);
    return bs?.kind === 'space' ? { kind: 'space', id: bs.space } : null;
  }
  const clipItems = (kind = 'device', off = '') => [
    { action: `copy-${kind}`, icon: 'content-copy', label: t('Kopieren'), shortcut: 'mod+c', disabled: !!off, title: off },
    { action: `cut-${kind}`, icon: 'content-cut', label: t('Ausschneiden'), shortcut: 'mod+x', disabled: !!off, title: off }];
  function devicePlace(d, key, trade) {
    const m = /^dev:([^:]+)$/.exec(key ?? '');
    if (!m || clipOf(d)?.kind !== 'device') return null;
    const root = rootOf(d);
    const dv = root.project.devices.find((v) => v.id === m[1]);
    if (!dv) return null;
    if (trade && d.panel === 'buildings' && F.tradeOf(root, trade)) return { node: 'trade', id: trade };
    if (d.panel === 'topology') { const line = deviceLine(dv); return line && findLine(root.project.topology, line) ? { node: 'line', id: line, segment: deviceSegment(dv) ?? null } : null; }
    if (d.panel !== 'buildings') return null;
    return dv.space ? { node: 'space', id: dv.space } : { node: 'noroom' };
  }
  function pasteNode(d, key, trade = null) {
    if (RO || sh.frozen(d)) return null;
    { const dp = devicePlace(d, key, trade); if (dp) return dp; }
    if (d.panel === 'groups') {
      if (key === 'groot') return { node: 'groot' };
      const gs = G.selOf(key);
      return gs?.kind === 'ga' ? { node: 'ga', id: gs.ga } : null;
    }
    if (d.panel === 'topology') {
      const m = /^line:(\d+\.\d+)$/.exec(key);
      return m && findLine(rootOf(d).project.topology, m[1]) ? { node: 'line', id: m[1] } : null;
    }
    if (d.panel !== 'buildings') return null;
    if (key === 'troot') return { node: 'troot' };
    const fs = F.selOf(key);
    if (fs?.kind === 'trade') return { node: 'trade', id: fs.trade };
    const bs = B.selOf(key);
    if (bs?.kind === 'root') return { node: 'root' };
    if (bs?.kind === 'noroom') return { node: 'noroom' };
    return bs?.kind === 'space' ? { node: 'space', id: bs.space } : null;
  }
  function clipItemsOf(d) {
    const clip = clipOf(d);
    if (!clip) return { clip: null, items: [] };
    const root = rootOf(d);
    const items = clip.ids.filter((id) => ({
      device: () => root.project.devices.some((v) => v.id === id),
      space: () => !!B.spaceOf(root, id),
      func: () => !!F.funcOf(root, id),
      trade: () => !!F.tradeOf(root, id),
      ga: () => !!G.find(root, id),
      link: () => G.find(root, id)?.level === 'ga' && clip.items?.length > 0 && clip.items.every((it) => root.project.devices.some((v) => v.id === it.dev)),
    })[clip.kind]());
    return { clip, items };
  }
  function pasteReason(d, nodeInfo) {
    const { clip, items } = clipItemsOf(d);
    if (!items.length) return t('Die Zwischenablage ist leer.');
    const root = rootOf(d);
    const here = nodeInfo.node;
    if (clip.kind === 'link') {
      if (here !== 'ga' || G.find(root, nodeInfo.id)?.level !== 'ga') return t('Eine Verknüpfung lässt sich nur an einer Gruppenadresse einfügen.');
      if (!clip.cut) {
        const linked = (it) => (root.project.devices.find((v) => v.id === it.dev)?.links?.[it.com] ?? []).includes(nodeInfo.id);
        return clip.items.every(linked) ? t('Die Kommunikationsobjekte sind mit dieser Gruppenadresse schon verknüpft.') : '';
      }
      return nodeInfo.id === items[0] ? t('Das Kommunikationsobjekt ist mit dieser Gruppenadresse schon verknüpft.') : '';
    }
    if ((clip.kind === 'ga') !== (here === 'ga' || here === 'groot')) return t('Hier kann nichts eingefügt werden.');
    if (clip.kind === 'ga') {
      if (G.isFree(root)) return GA_FREE_HINT();
      return items.every((id) => gaParentFor(root, id, nodeInfo) !== undefined) ? '' : t('Hier kann dieses Element nicht eingefügt werden.');
    }
    if (clip.kind === 'device') {
      if (here === 'trade' || here === 'noroom' || here === 'root' || here === 'line') return '';
      const sp = here === 'space' ? B.spaceOf(root, nodeInfo.id) : null;
      return sp && canHoldDevices(sp.type) ? '' : t('Hier können keine Geräte eingefügt werden.');
    }
    if (clip.kind === 'space') {
      if (here !== 'space' && here !== 'root') return t('Hier kann kein Ort eingefügt werden.');
      const src = B.spaceOf(root, items[0]);
      const par = here === 'space' ? B.spaceOf(root, nodeInfo.id) : null;
      if (clip.cut && par && subtreeIds(src).includes(par.id)) return t('Ein Ort kann nicht in sich selbst oder einen seiner Unterorte eingefügt werden.');
      return canContain(par?.type ?? null, src.type) ? '' : t('Dieser Ort kann hier nicht eingefügt werden.');
    }
    if (clip.kind === 'func') {
      const sp = here === 'space' ? B.spaceOf(root, nodeInfo.id) : null;
      return sp && canHoldFunctions(sp.type) ? '' : t('Hier können keine Funktionen eingefügt werden.');
    }
    if (here !== 'trade' && here !== 'troot') return t('Hier kann kein Gewerk eingefügt werden.');
    const tr = F.tradeOf(root, items[0])?.trade;
    if (clip.cut && here === 'trade' && tr && [tr.id, ...collectTrades(tr)].includes(nodeInfo.id)) return t('Ein Gewerk kann nicht in sich selbst oder eines seiner Unter-Gewerke eingefügt werden.');
    return '';
  }
  function gaParentFor(root, srcId, nodeInfo) {
    const src = G.find(root, srcId);
    if (!src) return undefined;
    if (src.level === 'main') return null;
    const h = nodeInfo.node === 'ga' ? G.find(root, nodeInfo.id) : null;
    if (!h) return undefined;
    const two = G.twoLevel(root);
    if (src.level === 'middle') return !two && h.main ? h.main.id : undefined;
    if (two) return h.main?.id;
    return h.level === 'middle' ? h.node.id : h.level === 'ga' ? h.middle?.id : undefined;
  }
  const GA_FREE_HINT = () => t('In der freien Gruppenadressansicht sind Kopieren, Ausschneiden und Einfügen nicht möglich.');
  function withPaste(d, n, items) {
    const cp = copyableOf(d, n.key);
    const pn = pasteNode(d, n.key, n.trade);
    if (RO || (!cp && !pn)) return items;
    const freeOff = d.panel === 'groups' && G.isFree(rootOf(d)) ? GA_FREE_HINT() : '';
    const extra = [...(cp ? clipItems(cp.kind, freeOff) : [])];
    if (pn) {
      const off = d.panel === 'groups' && freeOff ? freeOff : pasteReason(d, pn);
      const noLinks = clipOf(d)?.kind === 'trade' && !clipOf(d).cut ? t('Ein Gewerk wird nur als Struktur kopiert, es gibt nichts zu verknüpfen.')
        : '';
      extra.push({ action: 'paste-clip', icon: 'content-paste', label: t('Einfügen'), shortcut: 'mod+v', disabled: !!off, title: off });
      if (!['ga', 'link'].includes(clipOf(d)?.kind)) extra.push({ action: 'paste-clip-links', icon: 'content-paste', label: t('Einfügen mit Verknüpfungen'), shortcut: 'mod+shift+v', disabled: !!(off || noLinks), title: off || noLinks });
    }
    const at = items.findIndex((it) => it.action === 'rename');
    return at < 0 ? [...items, ...extra] : [...items.slice(0, at), ...extra, ...items.slice(at)];
  }
  function devicePasteItems(d, n) {
    if (RO || sh.frozen(d) || (d.panel !== 'topology' && d.panel !== 'buildings') || !/^dev:[^:]+$/.test(n.key)) return [];
    const pn = pasteNode(d, n.key, n.trade);
    const off = pn ? pasteReason(d, pn) : clipItemsOf(d).items.length ? t('Hier kann nichts eingefügt werden.') : t('Die Zwischenablage ist leer.');
    return [{ action: 'paste-clip', icon: 'content-paste', label: t('Einfügen'), shortcut: 'mod+v', disabled: !!off, title: off },
      { action: 'paste-clip-links', icon: 'content-paste', label: t('Einfügen mit Verknüpfungen'), shortcut: 'mod+shift+v', disabled: !!off, title: off }];
  }
  const gaClipItems = (d, off = '') => clipItems('ga', off || (G.isFree(rootOf(d)) ? GA_FREE_HINT() : ''));
  const clipOf = (d) => P.clip.get(rootOf(d).id);
  function treeMarkedIds(x) {
    const ids = x.treeMulti;
    if (!ids || !isDevSel(x.sel) || x.sel.tunnel !== undefined || !ids.includes(x.sel.dev)) return null;
    const live = ids.filter((id) => rootOf(x).project.devices.some((v) => v.id === id));
    return live.length > 1 ? live : null;
  }
  function treeMarkedTunnels(x) {
    const l = x.tunnelMulti;
    if (!l || !isDevSel(x.sel) || x.sel.tunnel === undefined || !l.some((m) => m.dev === x.sel.dev && m.index === x.sel.tunnel)) return null;
    const live = l.filter((m) => rootOf(x).project.devices.some((v) => v.id === m.dev && m.index < tunnelsOf(v).length));
    return live.length > 1 ? live : null;
  }
  function treeMarkedGaTree(x) {
    const ids = x.gaTreeMulti;
    if (!ids || x.sel.kind !== 'ga' || !ids.includes(x.sel.ga)) return null;
    const live = ids.filter((id) => G.find(rootOf(x), id));
    return live.length > 1 ? live : null;
  }
  function markGaTree(x, keys) {
    const ids = keys.filter((k) => k.startsWith('ga:')).map((k) => k.slice(3));
    if (!ids.length) return;
    x.treeMulti = null; x.tunnelMulti = null;
    if (ids.length === 1) { x.gaTreeMulti = null; nav(x, { kind: 'ga', ga: ids[0] }); return; }
    const lead = x.sel.kind === 'ga' && ids.includes(x.sel.ga) ? x.sel.ga : ids[0];
    x.gaTreeMulti = [lead, ...ids.filter((id) => id !== lead)];
    if (x.sel.kind !== 'ga' || x.sel.ga !== lead) { x.multiKeepFor = selKey({ kind: 'ga', ga: lead }); nav(x, { kind: 'ga', ga: lead }); }
    renderPane(x);
    ctx.renderProps();
  }
  function markTunnels(x, keys) {
    const items = keys.filter((k) => k.startsWith('tunnel:')).map((k) => ({ dev: k.slice(7, k.lastIndexOf(':')), index: Number(k.slice(k.lastIndexOf(':') + 1)) }));
    if (!items.length) return;
    x.treeMulti = null;
    if (items.length === 1) { x.tunnelMulti = null; nav(x, { kind: 'dev', dev: items[0].dev, tunnel: items[0].index }); return; }
    const lead = (isDevSel(x.sel) && x.sel.tunnel !== undefined && items.find((m) => m.dev === x.sel.dev && m.index === x.sel.tunnel)) || items[0];
    x.tunnelMulti = [lead, ...items.filter((m) => m !== lead)];
    if (!(isDevSel(x.sel) && x.sel.dev === lead.dev && x.sel.tunnel === lead.index)) { x.multiKeepFor = selKey({ kind: 'dev', dev: lead.dev, tunnel: lead.index }); nav(x, { kind: 'dev', dev: lead.dev, tunnel: lead.index }); }
    renderPane(x);
    ctx.renderProps();
  }
  function markDevices(x, keys) {
    const ids = keys.filter((k) => k.startsWith('dev:')).map((k) => k.slice(4));
    if (!ids.length) return;
    const hadTunnels = !!x.tunnelMulti;
    x.tunnelMulti = null;
    if (ids.length === 1) { x.treeMulti = null; nav(x, { kind: 'dev', dev: ids[0] }); if (hadTunnels) renderPane(x); redrawLeadDevice(); return; }
    const lead = isDevSel(x.sel) && x.sel.tunnel === undefined && ids.includes(x.sel.dev) ? x.sel.dev : ids[0];
    x.treeMulti = [lead, ...ids.filter((id) => id !== lead)];
    x.treeKo = null;
    if (!isDevSel(x.sel) || x.sel.tunnel !== undefined || x.sel.dev !== lead) { x.multiKeepFor = selKey({ kind: 'dev', dev: lead }); nav(x, { kind: 'dev', dev: lead }); }
    renderPane(x);
    ctx.renderProps();
    redrawLeadDevice();
  }
  function markedDeviceIds(x, devId = null) {
    const tm = treeMarkedIds(x);
    if (tm && (!devId || tm.includes(devId))) return tm;
    const ids = [...(P.winHost?.querySelectorAll(`.project-pane.is-${x.isLower ? 'lower' : 'upper'} tr.selected[data-dev]`) ?? [])].map((r) => r.dataset.dev);
    return devId ? (ids.includes(devId) ? ids : [devId]) : ids;
  }
  function copyDevices(x, ids, cut) {
    const d = rootOf(x);
    const devs = ids.map((id) => d.project.devices.find((v) => v.id === id)).filter(Boolean);
    if (!devs.length) { setStatus(t('Kein Gerät ausgewählt.'), 'hint'); return; }
    P.clip.set(d.id, { kind: 'device', ids: devs.map((v) => v.id), cut });
    setStatus(devs.length === 1
      ? (cut ? t('Gerät „{name}“ ausgeschnitten.', { name: deviceLabel(devs[0]) }) : t('Gerät „{name}“ kopiert.', { name: deviceLabel(devs[0]) }))
      : (cut ? t('{n} Geräte ausgeschnitten.', { n: devs.length }) : t('{n} Geräte kopiert.', { n: devs.length })));
  }
  function copyObject(x, kind, id, cut) {
    const d = rootOf(x);
    const obj = kind === 'space' ? B.spaceOf(d, id) : kind === 'func' ? F.funcOf(d, id)?.func : F.tradeOf(d, id)?.trade;
    if (!obj) { setStatus(t('Nichts ausgewählt.'), 'hint'); return; }
    P.clip.set(d.id, { kind, ids: [id], cut });
    const name = obj.name || (kind === 'space' ? B.spaceNameOf(d, id) : '');
    setStatus({
      space: cut ? t('Ort „{name}“ ausgeschnitten.', { name }) : t('Ort „{name}“ kopiert.', { name }),
      func: cut ? t('Funktion „{name}“ ausgeschnitten.', { name }) : t('Funktion „{name}“ kopiert.', { name }),
      trade: cut ? t('Gewerk „{name}“ ausgeschnitten.', { name }) : t('Gewerk „{name}“ kopiert.', { name }),
    }[kind]);
  }
  function markedGaIds(x, id = null) {
    const tm = treeMarkedGaTree(x);
    if (tm && (!id || tm.includes(id))) { const pos = new Map(G.allRows(rootOf(x)).map((r, i) => [r.id, i])); return [...tm].sort((a, b) => (pos.get(a) ?? -1) - (pos.get(b) ?? -1)); }
    const ids = [...(P.winHost?.querySelectorAll(`.project-pane.is-${x.isLower ? 'lower' : 'upper'} tr.selected[data-ga]`) ?? [])].map((r) => r.dataset.ga);
    return id ? (ids.includes(id) ? ids : [id]) : ids;
  }
  function takeAssoc(x, row, cut) {
    const d = rootOf(x);
    if (!row || row.bus || !row.com || !G.find(d, row.ga)) { setStatus(t('Nichts ausgewählt.'), 'hint'); return false; }
    const marks = x.assocMarks ?? [];
    const rows = marks.length > 1 && marks.includes(row.key) ? sh.assocRows(x).filter((r) => marks.includes(r.key) && !r.bus && r.com && r.ga === row.ga) : [row];
    P.clip.set(d.id, { kind: 'link', ids: [row.ga], cut, items: rows.map((r) => ({ dev: r.dev, com: r.com, number: r.number, label: r.object })) });
    const nr = row.number ?? row.com;
    setStatus(cut ? tn(rows.length, 'Verknüpfung von Kommunikationsobjekt {nr} ausgeschnitten.', '{n} Verknüpfungen ausgeschnitten.', { nr })
      : tn(rows.length, 'Verknüpfung von Kommunikationsobjekt {nr} kopiert.', '{n} Verknüpfungen kopiert.', { nr }));
    return true;
  }
  const cutAssoc = (x, row) => takeAssoc(x, row, true);
  const copyAssoc = (x, row) => takeAssoc(x, row, false);
  async function pasteLink(x, nodeInfo, clip) {
    const d = rootOf(x);
    const from = clip.ids[0];
    if (!clip.cut) { await sh.linkLinksCom(d, clip.items, nodeInfo.id); return; }
    const [one] = clip.items;
    const ok = clip.items.length > 1 ? await sh.moveLinksCom(d, clip.items, from, nodeInfo.id)
      : await sh.moveLinkCom(d, one.dev, { com: one.com, number: one.number, label: one.label, name: one.label }, from, nodeInfo.id);
    if (ok && P.clip.get(d.id) === clip) P.clip.delete(d.id);
  }
  function copyGas(x, ids, cut) {
    const d = rootOf(x);
    const nodes = ids.map((id) => G.find(d, id)).filter(Boolean);
    if (!nodes.length) { setStatus(t('Nichts ausgewählt.'), 'hint'); return; }
    P.clip.set(d.id, { kind: 'ga', ids: nodes.map((f) => f.node.id), cut });
    setStatus(nodes.length === 1
      ? (cut ? t('„{name}“ ausgeschnitten.', { name: nodes[0].node.name }) : t('„{name}“ kopiert.', { name: nodes[0].node.name }))
      : (cut ? t('{n} Elemente ausgeschnitten.', { n: nodes.length }) : t('{n} Elemente kopiert.', { n: nodes.length })));
  }
  async function saveOpenStates(d, devId) {
    for (const tb of ctx.tabs.filter((y) => y.prj === d.id && y.dev === devId && y.state.model)) {
      await ctx.commitPending?.(tb.state);
      const wasBlocked = tb.state.saveBlocked;
      if (wasBlocked || !(await ctx.saveState(tb.state))) {
        setStatus(t('Nicht dupliziert: Die letzten Änderungen dieses Geräts konnten nicht gespeichert werden. Bitte später erneut versuchen bzw. neu laden.'), wasBlocked ? true : 'note');
        return false;
      }
    }
    return true;
  }
  async function pasteDevices(x, target, links) {
    const d = rootOf(x);
    const clip = P.clip.get(d.id);
    const devs = (clip?.kind === 'device' ? clip.ids : []).map((id) => d.project.devices.find((v) => v.id === id)).filter(Boolean);
    if (RO || sh.frozen(d) || !devs.length) { setStatus(t('Die Zwischenablage enthält keine Geräte.'), 'hint'); return; }
    const ids = devs.map((v) => v.id);
    if (clip.cut) {
      if (target.line) {
        const inSeg = (v) => target.segment === undefined || (deviceSegment(v) ?? null) === target.segment;
        if (devs.every((v) => deviceLine(v) === target.line && inSeg(v))) { P.clip.delete(d.id); setStatus(t('Die Geräte stehen bereits in dieser Linie.'), 'hint'); return; }
        if (await moveDevice(x, ids, target.line, { parkIfFull: true, ...(target.segment !== undefined && { segment: target.segment }) })) P.clip.delete(d.id);
        return;
      }
      const ok = target.trade ? await F.setDeviceTrade(x, target.trade, ids) : await B.moveDevice(x, ids, target.space);
      if (ok) P.clip.delete(d.id);
      renderWindow(x); ctx.renderProps();
      return;
    }
    for (const id of ids) if (!(await saveOpenStates(d, id))) return;
    const made = [];
    let failure = null;
    let parked = 0;
    let lastCopy = null;
    const parent = target.line ? stepSel.line(target.line) : target.trade ? stepSel.trade(target.trade) : target.space ? stepSel.space(target.space) : { kind: 'dev', dev: ids[0] };
    const op = beginOp(api, {
      label: ids.length === 1 ? L(links ? STEP_PASTE_DEVICE_LINKS : STEP_PASTE_DEVICE, { name: deviceLabel(devs[0]) }) : L(links ? STEP_PASTE_DEVICES_LINKS : STEP_PASTE_DEVICES, { n: ids.length }),
      jump: created('dev', { view: target.line ? 'topology' : 'buildings', parent }),
    });
    const inOp = (fn) => (op ? op.run(fn) : fn());
    try {
      for (const id of ids) {
        const c = await inOp(() => api.projects.devices.duplicate(d.id, id, { ...(target.space !== undefined && { space: target.space }), ...(target.line && { line: target.line }), ...(target.segment !== undefined && { segment: target.segment }), ...(links && { links: true }) }));
        made.push(c.id);
        if (target.line && !c.address) parked++;
        lastCopy = c;
      }
    } catch (e) { failure = e; }
    try { await refresh(d); } catch (e) { failure = failure ?? e; }
    if (target.trade && made.length) await inOp(() => F.setDeviceTrade(x, target.trade, made, { joined: true }));
    if (made.length && target.line) {
      for (const q of [d, d.lower]) for (const k of ['line:0.0', `line:${target.line.split('.')[0]}.0`, `line:${target.line}`]) q?.expanded?.add(k);
    }
    if (made.length && target.space) { B.reveal(x, target.space); x.expanded.add(`space:${target.space}`); }
    if (made.length) showDevice(x, made[0], { trade: target.trade ?? null });
    if (failure) setStatus(made.length ? t('{n} von {total} Geräten eingefügt, dann abgebrochen: {error}', { n: made.length, total: ids.length, error: failure.message }) : failure.message, failure);
    else if (target.line && parked) {
      const line = topoLabel(d.project.topology, target.line);
      setStatus(made.length === 1 ? t('Gerät „{name}“ in „{line}“ eingefügt – die Linie ist voll, das Gerät steht ohne Adresse geparkt.', { name: deviceLabel(lastCopy), line })
        : t('{n} Geräte in „{line}“ eingefügt, davon {parked} ohne Adresse geparkt (Linie voll).', { n: made.length, line, parked }));
    } else if (target.line && made.length === 1) {
      const args = { name: deviceLabel(lastCopy), line: topoLabel(d.project.topology, target.line), address: lastCopy.address };
      setStatus(links ? t('Gerät „{name}“ mit Verknüpfungen in „{line}“ eingefügt (neue Adresse {address}).', args) : t('Gerät „{name}“ in „{line}“ eingefügt (neue Adresse {address}).', args));
    } else if (!target.trade) {
      setStatus(made.length === 1 ? (links ? t('Gerät „{name}“ mit Verknüpfungen eingefügt.', { name: deviceLabel(devs[0]) }) : t('Gerät „{name}“ eingefügt.', { name: deviceLabel(devs[0]) }))
        : (links ? t('{n} Geräte mit Verknüpfungen eingefügt.', { n: made.length }) : t('{n} Geräte eingefügt.', { n: made.length })));
    }
    savePanes(x);
    renderWindow(x);
    ctx.renderProps();
    await askCertificates(d, made.map((id) => ({ id })));
  }
  async function askPasteGas(d, ids, pn) {
    const nodes = ids.map((id) => G.find(d, id));
    const parent = gaParentFor(d, ids[0], pn);
    const target = parent ? G.find(d, parent) : null;
    if (!target || nodes.some((f) => f?.level !== 'ga')) return undefined;
    const tree = d.project.groupAddresses;
    const max = gaSubMax(tree);
    const targetText = target.text ?? '';
    const brief = nodes.map((f) => `${f.text} ${f.node.name ?? ''}`.trim()).join(', ');
    const used = new Set((target.node.addresses ?? []).map((g) => g.address));
    const zero = target.level === 'middle' ? target.main?.address === 0 && target.node.address === 0 : target.node.address === 0;
    const prefix = targetText ? `${targetText}/` : '';
    const v = await askAdd({
      paste: true, title: t('Inhalte einfügen'), under: targetText ? t('unter „{target}“', { target: `${targetText} ${target.node.name ?? ''}`.trim() }) : '', brief: brief.length > 90 ? `${brief.slice(0, 90)} …` : brief, max: 99,
      numbers: { min: zero ? 1 : 0, max, taken: used, prefix, label: (n) => `${prefix}${n}`, wide: true, sources: nodes.map((f) => f.node.address) },
    });
    if (!v) return null;
    const addrs = v.numbers;
    const jobs = [];
    for (let k = 0; k < v.count; k++) for (const id of ids) jobs.push({ id });
    return jobs.map((j, i) => ({ ...j, address: addrs[i] }));
  }
  async function pasteGas(x, pn, clip) {
    const d = rootOf(x);
    const ids = clipItemsOf(x).items;
    if (clip.cut && sh.refuseBusyGroup(d, ids)) return;
    let jobs = ids.map((id) => ({ id }));
    if (!clip.cut) {
      const asked = await askPasteGas(d, ids, pn);
      if (asked === null) return;
      if (asked) jobs = asked;
    }
    const total = jobs.length;
    let done = 0;
    let failure = null;
    let last = null;
    let parentKey = null;
    try {
      const firstNode = G.find(d, ids[0]);
      const firstParent = gaParentFor(d, ids[0], pn);
      const name = firstNode?.node.name ?? '';
      await projectOp(api, {
        label: total === 1 ? L(clip.cut ? STEP_PASTE_GA_MOVED : STEP_PASTE_GA, { name }) : L(clip.cut ? STEP_PASTE_GAS_MOVED : STEP_PASTE_GAS, { n: total }),
        ...(clip.cut ? { object: { kind: 'groupAddress', id: ids[0], text: name } } : { jump: created('ga', { view: 'groups', ...(firstParent && { parent: stepSel.ga(firstParent) }) }) }),
      }, async () => {
        for (const { id, address } of jobs) {
          const parent = gaParentFor(d, id, pn);
          const body = { ...(parent && { parent }), ...(address !== undefined && { address }) };
          if (parent) parentKey = `ga:${parent}`;
          last = clip.cut ? await api.projects.groupAddresses.move(d.id, id, body) : await api.projects.groupAddresses.copy(d.id, id, body);
          done++;
        }
      });
    } catch (e) { failure = e; }
    try { await refresh(d); } catch (e) { failure = failure ?? e; }
    if (clip.cut && !failure) P.clip.delete(d.id);
    if (failure) setStatus(done ? t('{n} von {total} Elementen eingefügt, dann abgebrochen: {error}', { n: done, total, error: failure.message }) : failure.message, failure);
    else {
      const at = last ? G.find(d, last.id)?.text : '';
      const name = last?.name ?? '';
      setStatus(total === 1 ? (clip.cut ? t('„{name}“ nach {address} verschoben.', { name, address: at }) : t('„{name}“ als {address} eingefügt.', { name, address: at }))
        : (clip.cut ? t('{n} Elemente verschoben.', { n: total }) : t('{n} Elemente eingefügt.', { n: total })));
    }
    if (done && parentKey) { for (const q of [d, d.lower]) q?.expanded?.add(parentKey); G.reveal(x, parentKey.slice(3)); }
    savePanes(x); renderWindow(x); ctx.renderProps();
  }
  async function pasteObject(x, pn, links, clip, id) {
    const d = rootOf(x);
    const done = (parentKey) => {
      if (parentKey) for (const q of [d, d.lower]) q?.expanded?.add(parentKey);
      savePanes(x); renderWindow(x); ctx.renderProps();
    };
    if (clip.kind === 'ga') { await pasteGas(x, pn, clip); return; }
    if (clip.kind === 'space') {
      const parent = pn.node === 'space' ? pn.id : null;
      if (clip.cut) { if (await B.moveSpace(x, id, parent)) P.clip.delete(d.id); done(parent && `space:${parent}`); return; }
      const src = B.spaceOf(d, id);
      try {
        const res = await projectOp(api, {
          label: L(links ? STEP_PASTE_SPACE_LINKS : STEP_PASTE_SPACE, { name: src.name }),
          jump: created('space', { view: 'buildings', ...(parent && { parent: stepSel.space(parent) }) }),
        }, () => api.projects.buildings.copySpace(d.id, id, { parent, ...(links && { links: true }) }));
        try { await refresh(d); } catch { }
        if (parent) B.reveal(x, parent);
        setStatus(links ? t('Ort „{name}“ mit Verknüpfungen eingefügt.', { name: src.name }) : t('Ort „{name}“ eingefügt.', { name: src.name }));
        if (res?.space?.id) for (const q of [d, d.lower]) q?.expanded?.add(`space:${res.space.id}`);
      } catch (e) { setStatus(e.message, e); }
      done(parent && `space:${parent}`);
      return;
    }
    if (clip.kind === 'func') {
      if (clip.cut) {
        const already = F.funcOf(d, id)?.space?.id === pn.id;
        if ((await moveFunctionHere(x, id, pn.id)) || already) P.clip.delete(d.id);
        done();
        return;
      }
      const fn = F.funcOf(d, id)?.func;
      try {
        await projectOp(api, {
          label: L(links ? STEP_PASTE_FUNC_LINKS : STEP_PASTE_FUNC, { name: fn?.name ?? '' }),
          jump: created('func', { view: 'buildings', parent: stepSel.space(pn.id) }),
        }, () => api.projects.functions.copy(d.id, id, { space: pn.id, ...(links && { links: true }) }));
        try { await refresh(d); } catch { }
        setStatus(links ? t('Funktion „{name}“ mit Verknüpfungen eingefügt.', { name: fn?.name ?? '' }) : t('Funktion „{name}“ eingefügt.', { name: fn?.name ?? '' }));
      } catch (e) { setStatus(e.message, e); }
      done(`space:${pn.id}`);
      return;
    }
    const parent = pn.node === 'trade' ? pn.id : null;
    const tr = F.tradeOf(d, id)?.trade;
    try {
      if (clip.cut) {
        await projectOp(api, {
          label: L(STEP_PASTE_TRADE_MOVED, { name: tr?.name ?? '' }),
          object: { kind: 'trade', id, text: tr?.name ?? '' },
        }, () => api.projects.trades.update(d.id, id, { parent }));
        P.clip.delete(d.id);
        setStatus(t('Gewerk „{name}“ verschoben.', { name: tr?.name ?? '' }));
      } else {
        await projectOp(api, {
          label: L(STEP_PASTE_TRADE, { name: tr?.name ?? '' }),
          jump: created('trade', { view: 'buildings', parent: parent ? stepSel.trade(parent) : { kind: 'trades' } }),
        }, () => api.projects.trades.copy(d.id, id, { parent }));
        setStatus(t('Gewerk „{name}“ eingefügt.', { name: tr?.name ?? '' }));
      }
      try { await refresh(d); } catch { }
    } catch (e) { setStatus(e.message, e); }
    done(parent && `trade:${parent}`);
  }
  async function pasteClip(x, key, links, trade = null) {
    const pn = pasteNode(x, key, trade);
    if (!pn) { setStatus(t('Hier kann nichts eingefügt werden.'), 'hint'); return; }
    const off = pasteReason(x, pn);
    if (off) { setStatus(off, 'hint'); return; }
    const { clip, items } = clipItemsOf(x);
    if (clip.kind === 'ga') links = false;
    if (clip.kind === 'link') { await pasteLink(x, pn, clip); return; }
    if (clip.kind !== 'device') { await pasteObject(x, pn, links, clip, items[0]); return; }
    await pasteDevices(x, pn.node === 'trade' ? { trade: pn.id } : pn.node === 'line' ? { line: pn.id, ...(pn.segment !== undefined && { segment: pn.segment }) } : { space: pn.node === 'space' ? pn.id : null }, links);
  }
  function devicesInPlace(x, key) {
    const clip = clipOf(x);
    const pn = pasteNode(x, key);
    if (!clip || clip.kind !== 'device' || clip.cut || pn?.node !== 'space') return false;
    const sp = B.spaceOf(rootOf(x), pn.id);
    return !!sp && !canHoldDevices(sp.type) && clipItemsOf(x).items.length > 0;
  }
  function treeMarkKey(e) {
    const k = e.target.closest?.('.topology-tree')?.dataset.picked;
    return k || null;
  }
  function focusedRow(e, x) {
    const tr = e.target.closest?.('tr');
    if (!tr || !tr.closest('.project-pane')) return null;
    for (const [attr, kind] of [['data-dev', 'dev'], ['data-space', 'space'], ['data-func', 'func'], ['data-trade', 'trade'], ['data-ga', 'ga']]) {
      if (tr.hasAttribute(attr)) return kind === 'ga' && x?.panel !== 'groups' ? { kind: 'other' } : { kind, id: tr.getAttribute(attr) };
    }
    return { kind: 'other' };
  }
  function onKoKey(e, x, k) {
    if (e.shiftKey || (k !== 'c' && k !== 'v' && k !== 'x') || !e.target.closest?.('.topology-tree')) return false;
    const key = treeMarkKey(e) ?? koOf(x);
    const node = key ? koNodeOf(x, key) : null;
    if (!node) return false;
    if (k === 'v' && koClipReason(x)) return false;
    e.preventDefault();
    if (k === 'x') return true;
    if (k === 'v') pasteKo(x, node.dev, node.info, () => selectCom(x, { key: node.key }));
    else if (node.ga) copyKoGa(x, node.dev, node.info, node.ga);
    else copyKo(x, node.dev, node.info);
    return true;
  }
  function onClipKey(e) {
    if (RO || !mod(e) || inField(e.target)) return;
    const k = e.key.toLowerCase();
    if (!['c', 'x', 'v'].includes(k) || (e.shiftKey && k !== 'v')) return;
    if (k !== 'c' && sh.frozen(P.active)) return;
    const r = P.data.get(P.active);
    const x = r && (e.target.closest?.('.project-pane.is-lower') && r.lowerOpen ? r.lower : r);
    if (!x?.project && !r?.project) return;
    const row = focusedRow(e, x);
    const sel = window.getSelection?.();
    if (sel && sel.toString() && !(row && sel.anchorNode && !e.target.closest('table')?.contains(sel.anchorNode))) return;
    if (!row && !e.target.closest?.('.topology-tree') && regionKeyTarget(e)) return;
    if (onKoKey(e, x, k)) return;
    if (k === 'v') {
      const lineTr = row?.kind === 'other' ? e.target.closest?.('tr[data-line]') : null;
      const rowKey = row && ['space', 'trade', 'ga'].includes(row.kind) ? TABLE_KEYS[row.kind === 'ga' ? 'gas' : `${row.kind}s`](row.id) : row?.kind === 'dev' && clipOf(x)?.kind === 'device' ? `dev:${row.id}` : lineTr ? TABLE_KEYS.lines(lineTr.getAttribute('data-line')) : null;
      const treeKeyIsDev = !rowKey && /^dev:/.test(treeMarkKey(e) ?? selKey(x.sel) ?? '');
      const rowTrade = row?.kind === 'dev' && x.panel === 'buildings' && x.sel.kind === 'trade' ? x.sel.trade : treeKeyIsDev && x.panel === 'buildings' ? e.target.closest?.('.topology-tree')?.dataset.pickedTrade || null : null;
      const key = rowKey ?? treeMarkKey(e) ?? selKey(x.sel) ?? (x.sel.kind === 'root' ? (x.panel === 'groups' ? 'groot' : x.panel === 'buildings' ? 'broot' : null) : null);
      e.preventDefault();
      if (!key || !pasteNode(x, key, rowTrade)) { setStatus(t('Hier kann nichts eingefügt werden.'), 'hint'); return; }
      if (!treeMarkKey(e) && !e.target.closest?.('.topology-tree') && devicesInPlace(x, key)) { pasteDevices(x, {}, e.shiftKey); return; }
      pasteClip(x, key, e.shiftKey, rowTrade);
      return;
    }
    if (row && row.kind !== 'other') {
      e.preventDefault();
      if (row.kind === 'dev') copyDevices(x, markedDeviceIds(x, row.id), k === 'x');
      else if (row.kind === 'ga') { if (G.isFree(rootOf(x))) setStatus(GA_FREE_HINT(), 'hint'); else copyGas(x, markedGaIds(x, row.id), k === 'x'); }
      else copyObject(x, row.kind, row.id, k === 'x');
      return;
    }
    const assocTr = row?.kind === 'other' ? e.target.closest?.('tr[data-assoc]') : null;
    if (assocTr) {
      e.preventDefault();
      const ar = sh.assocRows(x).find((r) => r.key === assocTr.dataset.assoc);
      if (k === 'x') cutAssoc(x, ar); else copyAssoc(x, ar);
      return;
    }
    if (row) return;
    const inTree = !!e.target.closest?.('.topology-tree');
    const tk = treeMarkKey(e);
    if (tk && tk !== selKey(x.sel)) {
      const g = x.panel === 'groups' ? G.selOf(tk) : null;
      const cp = x.panel === 'buildings' ? copyableOf(x, tk) : null;
      e.preventDefault();
      if (g?.kind === 'ga') { if (G.isFree(rootOf(x))) setStatus(GA_FREE_HINT(), 'hint'); else copyGas(x, markedGaIds(x, g.ga), k === 'x'); return; }
      if (tk.startsWith('dev:')) { copyDevices(x, [tk.split(':')[1]], k === 'x'); return; }
      if (cp) copyObject(x, cp.kind, cp.id, k === 'x');
      return;
    }
    if (x.panel === 'groups') {
      const gids = markedGaIds(x);
      const own = inTree ? (x.sel.kind === 'ga' ? markedGaIds(x, x.sel.ga) : []) : gids.length ? gids : x.gaSel ? [x.gaSel] : x.sel.kind === 'ga' ? [x.sel.ga] : [];
      if (!own.length) return;
      e.preventDefault();
      if (G.isFree(rootOf(x))) { setStatus(GA_FREE_HINT(), 'hint'); return; }
      copyGas(x, own, k === 'x');
      return;
    }
    const marked = inTree ? (treeMarkedIds(x) ?? []) : markedDeviceIds(x);
    const ids = marked.length > 1 ? marked : x.sel.kind === 'dev' || x.sel.kind === 'page' ? [x.sel.dev] : marked.length ? marked : !inTree && x.tableSel ? [x.tableSel] : [];
    if (ids.length) { e.preventDefault(); copyDevices(x, ids, k === 'x'); return; }
    const obj = !inTree && x.spaceSel ? { kind: 'space', id: x.spaceSel } : !inTree && x.funcSel ? { kind: 'func', id: x.funcSel } : !inTree && x.tradeSel ? { kind: 'trade', id: x.tradeSel }
      : x.panel === 'buildings' && selKey(x.sel) ? copyableOf(x, selKey(x.sel)) : null;
    if (!obj) return;
    e.preventDefault();
    copyObject(x, obj.kind, obj.id, k === 'x');
  }

  return { copyableOf, clipItems, gaClipItems, withPaste, devicePasteItems, treeMarkedIds, treeMarkedTunnels, markTunnels, treeMarkedGaTree, markGaTree, markDevices, markedDeviceIds, copyDevices, copyObject, markedGaIds, copyGas, cutAssoc, copyAssoc, pasteClip, onClipKey };
}
