import { PANELS } from './project-window.js';
import { FUNCTION_SELS } from './project-functions.js';
import { lineLabel, findLine } from '../core/topology.js';
import { t, tn, locale } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { secureState } from '../core/device-security.js';
import { DEVICE_ICON_PROPS } from './device-icon.js';
import { secureBadgeProps } from './secure-shield.js';
import { extraAddressSummary } from '../core/tunnels.js';

export function addressTakenText(notices) {
  const list = (notices ?? []).filter(Boolean);
  if (!list.length) return '';
  if (list.length === 1) return t('Keine physikalische Adresse vergeben: {address} ist bereits vergeben (Gerät „{name}“). Das Gerät ist in Linie {line} geparkt.', { address: list[0].address, name: list[0].name ?? '', line: list[0].line });
  return t('Für {n} Geräte wurde keine physikalische Adresse vergeben, weil sie bereits vergeben ist. Die Geräte sind in ihrer Linie geparkt.', { n: list.length });
}

export const PA_MARK_CLS = 'has-pa-mark';

const ID = '[A-Za-z0-9_-]{6,32}';
export const ROUTE = new RegExp(`^#/prj(?:/(${ID})(?:/(none|noroom|dlreq|bdlreq|cabinets|gunassigned|trades|[tbg]folder/${ID}|line/(\\d{1,2}\\.\\d{1,2}(?:/seg/\\d{1,3})?)|space/(${ID})|ga/(${ID})|dev/(${ID})(?:/page/(.+)|/tunnel/(\\d{1,3})|/(coms|channels|memory|app|ext)(?:/([^/]+))?)?|func/(${ID})(?:/ga/(${ID}))?|trade/(${ID})))?(?:/tab/([^/]+))?)?$`);
export const BUILDING_SELS = ['space', 'noroom', 'bdlreq', 'bfolder', ...FUNCTION_SELS];
export const TOPOLOGY_SELS = ['line', 'segment', 'none', 'dlreq', 'tfolder'];
export const FIXED_SELS = ['none', 'noroom', 'gunassigned', 'dlreq', 'bdlreq'];
export const GROUP_SELS = ['ga', 'gunassigned', 'gfolder'];
export const PANEL_SELS = { buildings: BUILDING_SELS, topology: TOPOLOGY_SELS, groups: GROUP_SELS };
export const RO_PANELS = PANELS.filter((x) => ['buildings', 'topology', 'groups', 'catalog', 'advanced'].includes(x.value));
export const extViewsOf = (ctx) => (Array.isArray(ctx?.extraPanels) ? ctx.extraPanels : []);
export const extViewOf = (ctx, v) => extViewsOf(ctx).find((x) => x.value === v) ?? null;
export function panelsOf(ctx, ro = false) {
  if (ro) return RO_PANELS;
  const list = [...PANELS];
  const last = new Map();
  for (const { value, text, icon, after } of extViewsOf(ctx)) {
    const anchor = after ? (last.get(after) ?? after) : null;
    const i = anchor ? list.findIndex((x) => x.value === anchor) : -1;
    list.splice(i < 0 ? list.length : i + 1, 0, { value, text, icon });
    if (after && i >= 0) last.set(after, value);
  }
  return list;
}
export const hostsCatalog = (v) => v === 'products' || v === 'catalog';
export const isDevSel = (s) => s?.kind === 'dev' || s?.kind === 'page';
export const rootOf = (x) => (x?.isLower ? Object.getPrototypeOf(x) : x);
export const PRIORITY = { Low: N_('Niedrig'), High: N_('Hoch'), Alert: N_('Alarm'), System: N_('System') };
export const OK = () => [{ label: t('OK'), value: true, primary: true }];
export const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString(locale()) : '');
export const parseAddr = (a) => (a ? a.split('.').map(Number) : null);
export const lineKind = (line) => (line === '0.0' ? 'backbone' : line.endsWith('.0') ? 'area' : 'line');
export const topoLabel = (topology, line) => lineLabel(topology, line, t);

export function lineIcon(line, topology) {
  const medium = (topology ? findLine(topology, line)?.medium : null) ?? (line === '0.0' ? 'IP' : 'TP');
  return { icon: 'lan', iconCls: medium === 'IP' ? 'is-ip' : medium === 'RF' ? 'is-rf' : 'is-tp' };
}

export const segmentIcon = (medium) => ({ icon: 'ray-vertex', iconCls: medium === 'IP' ? 'is-ip' : medium === 'RF' ? 'is-rf' : 'is-tp' });

export const groupHead = (f) => (f ? { kind: 'group', level: f.level, address: f.text, name: f.node?.name ?? '' } : null);
export const deviceIconFor = (dv, appSecure) => (secureState(dv, appSecure) === 'on' ? secureBadgeProps(DEVICE_ICON_PROPS) : DEVICE_ICON_PROPS);

export function deviceTreeIconFor(dv, appSecure) {
  const props = deviceIconFor(dv, appSecure);
  return extraAddressSummary(dv) ? { ...props, iconCls: `${props.iconCls} ${PA_MARK_CLS}`.trim() } : props;
}
export function deviceTreeTitle(dv, label) {
  const s = extraAddressSummary(dv);
  return s ? `${label}\n${tn(s.count, 'belegt zusätzlich 1 Adresse: {list}', 'belegt zusätzlich {n} Adressen: {list}', { list: s.text })}` : undefined;
}

export function lineIconFor(line, topology, backboneSecure = false) {
  const icon = lineIcon(line, topology);
  return lineKind(line) === 'backbone' && backboneSecure ? secureBadgeProps(icon) : icon;
}

export function tabLabels(open) {
  const seen = new Map();
  return new Map(open.map((o) => {
    const n = (seen.get(o.name) ?? 0) + 1;
    seen.set(o.name, n);
    return [o.id, n > 1 ? `${o.name} (${n})` : o.name];
  }));
}
