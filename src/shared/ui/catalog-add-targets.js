import { lineLabel, segmentLabel, segmentsOf, findLine, deviceLine, deviceSegment } from '../core/topology.js';
import { walk, canHoldDevices, spaceLabel, findSpace } from '../core/buildings.js';
import { t as tDefault } from './i18n.js';
import { N_, NP_ } from '../core/i18n.js';
import { mediumMismatch } from '../core/device-medium.js';
import { NATURAL_BASE } from './collator.js';

export const ADD_VIEWS = ['topology', 'buildings', 'trades'];
export const ADD_MAX = 255;
const SEP = ' › ';
const NO_LINE = N_('Keiner Linie zugewiesen');
const NO_ROOM = N_('Keinem Raum zugewiesen');
const NEW_TRADE = N_('Neues Gewerk');
const MEDIUM_MISMATCH = N_("Das Gerät '{name}' ist nicht kompatibel zu dem Medientyp der Linie.");
const WORLD_COUPLER = N_('Ein Weltenkoppler kann nur benutzt werden, wenn der Medientyp des Backbones TP ist.');

const VIEW_LABELS = { topology: N_('Topologie'), buildings: NP_('Ansicht', 'Gebäude'), trades: N_('Gewerke') };
export const viewLabel = (view, tr = tDefault) => (VIEW_LABELS[view] ? tr(VIEW_LABELS[view]) : view);

export function clampAddCount(v) {
  const n = parseInt(v, 10);
  return Number.isInteger(n) ? Math.min(ADD_MAX, Math.max(1, n)) : 1;
}

export function addTargets(project, view, tr = tDefault, products = []) {
  if (view === 'topology') return topologyTargets(project, tr, products);
  if (view === 'buildings') return buildingTargets(project, tr);
  if (view === 'trades') return tradeTargets(project, tr);
  return [];
}

function mediumLock(topo, target, products, tr) {
  const reasons = new Set();
  for (const p of products) {
    const bad = mediumMismatch({ topology: topo, line: target.line, segment: target.segment ?? null, productMedia: p.medium ?? null, coupler: !!p.coupler, ipCapable: !!p.ipEnabled });
    if (bad) reasons.add(bad.kind === 'worldCoupler' ? tr(WORLD_COUPLER) : tr(MEDIUM_MISMATCH, { name: p.name ?? '' }));
  }
  return reasons.size ? [...reasons].join('\n') : null;
}

function topologyTargets(project, tr, products) {
  const topo = project?.topology ?? { areas: [] };
  const out = [];
  const push = (value, label, target) => {
    const title = mediumLock(topo, target, products, tr);
    out.push({ value, label, target, ...(title && { disabled: true, title }) });
  };
  const lineEntry = (line) => {
    push(`line:${line}`, lineLabel(topo, line, tr), { line });
    for (const sg of segmentsOf(findLine(topo, line))) push(`seg:${line}/${sg.number}`, segmentLabel(line, sg, tr), { line, segment: sg.number });
  };
  const areas = [...(topo.areas ?? [])].sort((a, b) => a.address - b.address);
  lineEntry('0.0');
  for (const a of areas.filter((x) => x.address > 0)) {
    lineEntry(`${a.address}.0`);
    for (const l of [...(a.lines ?? [])].sort((x, y) => x.address - y.address)) lineEntry(`${a.address}.${l.address}`);
  }
  for (const l of [...(areas.find((x) => x.address === 0)?.lines ?? [])].sort((x, y) => x.address - y.address)) lineEntry(`0.${l.address}`);
  out.push({ value: 'none', label: tr(NO_LINE), target: { unassigned: 'line' } });
  return out;
}

const spacePath = (b, id, tr) => (findSpace(b, id)?.path ?? []).map((s) => spaceLabel(s, tr)).join(SEP);

function buildingTargets(project, tr) {
  const b = project?.buildings ?? { spaces: [] };
  const sorted = { spaces: sortSpaces(b.spaces ?? [], tr) };
  const out = [];
  walk(sorted, (s) => { if (canHoldDevices(s.type)) out.push({ value: `space:${s.id}`, label: spacePath(b, s.id, tr), target: { space: s.id } }); });
  out.push({ value: 'noroom', label: tr(NO_ROOM), target: { unassigned: 'room' } });
  return out;
}
function sortSpaces(list, tr) {
  return [...list].sort((a, b) => NATURAL_BASE.compare(spaceLabel(a, tr), spaceLabel(b, tr))).map((s) => ({ ...s, spaces: sortSpaces(s.spaces ?? [], tr) }));
}

function tradeTargets(project, tr) {
  const trades = project?.trades ?? { trades: [] };
  const name = (x) => x.name || tr(NEW_TRADE);
  const out = [];
  const visit = (list, prefix) => {
    for (const x of [...list].sort((a, b) => NATURAL_BASE.compare(name(a), name(b)))) {
      const label = prefix ? `${prefix}${SEP}${name(x)}` : name(x);
      out.push({ value: `trade:${x.id}`, label, target: { trade: x.id } });
      visit(x.trades ?? [], label);
    }
  };
  visit(trades.trades ?? [], '');
  return out;
}

export function targetOfSel(project, sel) {
  if (!sel) return null;
  if (sel.kind === 'line') return { view: 'topology', value: `line:${sel.line}` };
  if (sel.kind === 'segment') return { view: 'topology', value: `seg:${sel.line}/${sel.segment}` };
  if (sel.kind === 'none') return { view: 'topology', value: 'none' };
  if (sel.kind === 'space') return { view: 'buildings', value: `space:${sel.space}` };
  if (sel.kind === 'noroom') return { view: 'buildings', value: 'noroom' };
  if (sel.kind === 'trade') return { view: 'trades', value: `trade:${sel.trade}` };
  if (sel.kind === 'dev') {
    const dv = (project?.devices ?? []).find((x) => x.id === sel.dev);
    if (!dv) return null;
    const line = deviceLine(dv);
    if (line) return { view: 'topology', value: deviceSegment(dv) ? `seg:${line}/${deviceSegment(dv)}` : `line:${line}` };
  }
  return null;
}

export function pickTarget(all, value) {
  const list = all.filter((x) => !x.disabled);
  const hit = list.find((x) => x.value === value) ?? list.find((x) => x.value !== 'none' && x.value !== 'noroom') ?? list[0];
  return hit ? { value: hit.value, target: hit.target } : null;
}

export function parseAddState(raw) {
  try {
    const o = JSON.parse(raw ?? 'null');
    const view = ADD_VIEWS.includes(o?.view) ? o.view : null;
    const targets = {};
    for (const v of ADD_VIEWS) if (typeof o?.targets?.[v] === 'string') targets[v] = o.targets[v];
    return { view, targets };
  } catch { return { view: null, targets: {} }; }
}

export function initialChoice(project, { sel = null, saved = { view: null, targets: {} }, products = [] } = {}) {
  const fromSel = targetOfSel(project, sel);
  if (fromSel && addTargets(project, fromSel.view, tDefault, products).some((x) => x.value === fromSel.value && !x.disabled)) return fromSel;
  const view = saved.view ?? 'topology';
  const list = addTargets(project, view, tDefault, products);
  return { view, value: pickTarget(list, saved.targets?.[view])?.value ?? null };
}
