import { associationIndex, walkGa } from '../core/group-addresses.js';
import { couplerOf, filterTable, prepareFilter } from '../core/filter-table.js';
import { tunnelsOf, tunnelHasBus, tunnelIsHost } from '../core/tunnels.js';
import { needsDownload, downloadRequired } from '../core/project-info.js';
import { devicesInArea, deviceLine, deviceSegment } from '../core/topology.js';
import { devicesIn } from '../core/buildings.js';
import { walkTrades, findTrade, findFunction, channelsOfFunction } from '../core/functions.js';

const SHELL_SELS = ['tfolder', 'bfolder', 'gfolder', 'gunassigned'];

function gaIdsUnder(project, id) {
  const out = [];
  walkGa(project?.groupAddresses, (node, level, main, middle, chain) => {
    if (level !== 'ga') return;
    if (node.id === id || main?.id === id || middle?.id === id || chain?.some((c) => c.id === id)) out.push(node.id);
  });
  return out;
}

function gaIdsUnderAny(project, ids) {
  const want = new Set(ids);
  const out = [];
  walkGa(project?.groupAddresses, (node, level, main, middle, chain) => {
    if (level !== 'ga') return;
    if (want.has(node.id) || want.has(main?.id) || want.has(middle?.id) || chain?.some((c) => want.has(c.id))) out.push(node.id);
  });
  return out;
}

function devicesOfGas(project, gaIds) {
  const ids = new Set();
  const want = new Set(gaIds);
  if (!want.size) return ids;
  const index = associationIndex(project);
  for (const ga of want) for (const l of index.get(ga) ?? []) ids.add(l.device);
  let prepared = null;
  for (const dv of project?.devices ?? []) {
    if (tunnelsOf(dv).some((tn) => tunnelHasBus(tn) && (tn.address !== undefined || tunnelIsHost(tn)) && Array.isArray(tn.groups) && tn.groups.some((g) => want.has(g)))) ids.add(dv.id);
    if (ids.has(dv.id) || dv.loaded?.groups || !couplerOf(dv)) continue;
    const table = filterTable(project, dv, { prepared: prepared ??= prepareFilter(project) });
    if (table?.entries.some((e) => e.ga.id !== null && want.has(e.ga.id))) ids.add(dv.id);
  }
  return ids;
}

function ofSel(project, sel, selDevices, selGas, isDummy = () => false) {
  const devs = project?.devices ?? [];
  const byIds = (ids) => new Set(ids);
  if (!sel || typeof sel !== 'object') return { devices: new Set(), gas: [] };
  if (SHELL_SELS.includes(sel.kind) && (Array.isArray(selDevices) || Array.isArray(selGas))) return { devices: byIds(selDevices ?? []), gas: selGas ?? [] };
  switch (sel.kind) {
    case 'dev': case 'page': return { devices: byIds(devs.some((d) => d.id === sel.dev) ? [sel.dev] : []), gas: [] };
    case 'root': return { devices: byIds(devs.map((d) => d.id)), gas: [] };
    case 'dlreq': case 'bdlreq': return { devices: byIds(devs.filter((d) => downloadRequired(d) && !isDummy(d)).map((d) => d.id)), gas: [] };
    case 'none': return { devices: byIds(devs.filter((d) => !deviceLine(d)).map((d) => d.id)), gas: [] };
    case 'line': {
      const area = typeof sel.line === 'string' && sel.line.endsWith('.0') && sel.line !== '0.0';
      return { devices: byIds((area ? devicesInArea(devs, +sel.line.split('.')[0]) : devs.filter((d) => deviceLine(d) === sel.line)).map((d) => d.id)), gas: [] };
    }
    case 'segment': return { devices: byIds(devs.filter((d) => deviceLine(d) === sel.line && deviceSegment(d) === sel.segment).map((d) => d.id)), gas: [] };
    case 'space': return { devices: byIds(devicesIn(project?.buildings, devs, sel.space, { deep: true }).map((d) => d.id)), gas: [] };
    case 'noroom': return { devices: byIds(devs.filter((d) => !d.space).map((d) => d.id)), gas: [] };
    case 'trades': case 'trade': {
      const ids = new Set();
      const root = sel.kind === 'trade' ? findTrade(project?.trades, sel.trade)?.trade : null;
      if (sel.kind === 'trade' && !root) return { devices: ids, gas: [] };
      walkTrades(root ? { trades: [root] } : project?.trades, (tr) => { for (const x of tr.devices ?? []) ids.add(x); });
      return { devices: ids, gas: [] };
    }
    case 'func': {
      const f = findFunction(project?.buildings, sel.func)?.func;
      const ids = new Set(channelsOfFunction(f).map((c) => c.device));
      return { devices: ids, gas: (f?.groupAddresses ?? []).map((r) => r.ga) };
    }
    case 'fga': return { devices: new Set(), gas: [sel.ga] };
    case 'ga': return { devices: new Set(), gas: Array.isArray(selGas) && selGas.length ? gaIdsUnderAny(project, selGas) : gaIdsUnder(project, sel.ga) };
    default: return { devices: new Set(), gas: [] };
  }
}

export const programGas = (project, sel, selGas) => ofSel(project, sel, undefined, selGas).gas;

export function gasMayHaveDevices(project, gaIds) {
  const want = new Set(gaIds);
  if (!want.size) return false;
  for (const dv of project?.devices ?? []) {
    for (const list of Object.values(dv.links ?? {})) if (Array.isArray(list) && list.some((id) => want.has(id))) return true;
    if (tunnelsOf(dv).some((tn) => tunnelHasBus(tn) && Array.isArray(tn.groups) && tn.groups.some((g) => want.has(g)))) return true;
    if (!dv.loaded?.groups && couplerOf(dv)) return true;
  }
  return false;
}

export function programSelection({ project, region, sel, marked, tableMarked, openDevice, selDevices, selGas, deferGas = false, needsPlugin = () => false, isDummy = () => false } = {}) {
  const wanted = new Set();
  let gas = [];
  if (region === 'table') {
    for (const id of tableMarked?.devices ?? []) wanted.add(id);
    gas = [...(tableMarked?.gas ?? [])];
    for (const sel of tableMarked?.sels ?? []) {
      const r = ofSel(project, sel, undefined, undefined, isDummy);
      for (const id of r.devices) wanted.add(id);
      gas.push(...r.gas);
    }
  } else if (region === 'device') {
    if (openDevice != null) wanted.add(openDevice);
  } else if (marked?.length) {
    for (const id of marked) wanted.add(id);
  } else {
    const r = ofSel(project, sel, selDevices, selGas, isDummy);
    for (const id of r.devices) wanted.add(id);
    gas = r.gas;
  }
  if (deferGas && gas.length) return { all: [], devices: [], skipped: [], pluginIds: [], gas, changed: { devices: [], skipped: [] }, pending: true };
  for (const id of devicesOfGas(project, gas)) wanted.add(id);
  const all = (project?.devices ?? []).filter((d) => wanted.has(d.id));
  const pluginIds = all.filter((d) => needsPlugin(d)).map((d) => d.id);
  const split = (list) => {
    const skipped = [];
    const devices = [];
    for (const dv of list) {
      if (isDummy(dv)) continue;
      if (!dv.address) skipped.push({ device: dv, reason: 'noAddress' });
      else if (pluginIds.includes(dv.id)) skipped.push({ device: dv, reason: 'plugin' });
      else devices.push(dv);
    }
    return { skipped, devices };
  };
  const changed = split(all.filter(needsDownload));
  let { skipped, devices } = changed;
  if (!devices.length) ({ skipped, devices } = split(all));
  return { all, devices, skipped, pluginIds, gas, changed };
}
