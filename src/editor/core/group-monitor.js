import { gaNumber, gaStyleOf, walkGa } from '../../shared/core/group-addresses.js';
import { functionsOfGa, functionTypeLabel } from '../../shared/core/functions.js';
import { normalizeTopology, lineLabel, lineOf } from '../../shared/core/topology.js';
import { findSpace, spaceLabel } from '../../shared/core/buildings.js';
import { decimalText } from '../../shared/core/format.js';
import { decodeDpt } from './dpt-codec.js';
import { normalizeDpt, dptInfo } from '../../shared/core/dpt-spec.js';
import { createI18n, NP_, format } from '../../shared/core/i18n.js';
import { deviceLabel } from '../../shared/core/device-label.js';
import { tunnelsOf, tunnelIsHost, tunnelName } from '../../shared/core/tunnels.js';

export function gaAddressText(n, style = 'ThreeLevel') {
  if (!Number.isInteger(n)) return '';
  if (style === 'Free') return String(n);
  if (style === 'TwoLevel') return `${(n >> 11) & 0x1f}/${n & 0x7ff}`;
  return `${(n >> 11) & 0x1f}/${(n >> 8) & 0x7}/${n & 0xff}`;
}

export function iaFromText(text) {
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{1,3})$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const [a, l, d] = m.slice(1).map(Number);
  return a <= 15 && l <= 15 && d <= 255 ? (a << 12) | (l << 8) | d : null;
}

export function monitorNames(project, tr = format) {
  const gas = new Map();
  const devices = new Map();
  const deviceLabels = new Map();
  const deviceApps = new Map();
  const deviceProducts = new Map();
  const deviceIds = new Map();
  const deviceModels = new Map();
  const parts = new Map();
  const gaParts = new Map();
  const gaFuncs = new Map();
  const tree = project?.groupAddresses ?? null;
  if (tree) {
    walkGa(tree, (node, level, main, middle) => {
      if (level !== 'ga') return;
      const n = main ? gaNumber(main, middle, node) : node.address;
      if (!Number.isInteger(n)) return;
      gas.set(n, { name: node.name ?? '', dpt: node.dpt ?? null, id: node.id });
      const uses = project?.buildings ? functionsOfGa(project.buildings, node.id) : [];
      const places = [...new Set(uses.map((u) => spaceLabel(u.space, tr)).filter(Boolean))];
      if (places.length) gaParts.set(n, places.join(', '));
      const funcs = [...new Set(uses.map((u) => u.func.name || functionTypeLabel(u.func.type, tr)).filter(Boolean))];
      if (funcs.length) gaFuncs.set(n, funcs.join(', '));
    });
  }
  for (const d of project?.devices ?? []) {
    const n = iaFromText(d.address);
    if (n === null) continue;
    devices.set(n, { name: String(d.name || d.product?.text || '').trim() });
    deviceLabels.set(n, deviceLabel(d));
    if (d.id) deviceIds.set(n, d.id);
    deviceModels.set(n, d);
    if (d.appId) deviceApps.set(n, d.appId);
    if (d.product && (d.product.text || d.product.orderNumber)) deviceProducts.set(n, { text: d.product.text ?? '', orderNumber: d.product.orderNumber ?? '' });
    const place = d.space && project?.buildings ? spaceLabel(findSpace(project.buildings, d.space)?.space, tr) : '';
    if (place) parts.set(n, place);
  }
  for (const d of project?.devices ?? []) {
    const line = d.address ? lineOf(d.address) : null;
    if (!line) continue;
    const place = d.space && project?.buildings ? spaceLabel(findSpace(project.buildings, d.space)?.space, tr) : '';
    tunnelsOf(d).forEach((slot, index) => {
      if (tunnelIsHost(slot) || !Number.isInteger(slot?.address)) return;
      const n = iaFromText(`${line}.${slot.address}`);
      if (n === null || devices.has(n)) return;
      devices.set(n, { name: tunnelName(slot, index, tr), tunnel: { deviceId: d.id ?? '', deviceIa: iaFromText(d.address), deviceName: deviceLabel(d), index } });
      if (place) parts.set(n, place);
    });
  }
  const lines = [];
  if (project?.topology || project?.devices?.length) {
    const topo = normalizeTopology(project.topology, project.devices ?? []);
    const add = (address, medium) => lines.push({ address, name: lineLabel(topo, address, tr).replace(/^\S+ /, ''), medium: medium ?? '' });
    for (const area of topo.areas) {
      add(`${area.address}.0`, area.medium);
      for (const l of area.lines) add(`${area.address}.${l.address}`, l.medium);
    }
  }
  return { style: tree ? gaStyleOf(tree) : 'ThreeLevel', gas, devices, deviceLabels, deviceApps, deviceProducts, deviceIds, deviceModels, parts, gaParts, gaFuncs, lines };
}

const hex2 = (x) => x.toString(16).toUpperCase().padStart(2, '0');
export const rawText = (data) => ((data ?? []).length === 1 ? `$${hex2(data[0])}` : (data ?? []).map(hex2).join(' '));

const upperFirst = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const NUMBER = /^-?[0-9]+(?:[.][0-9]+)?$/;

function numberValue(r, dpt, lang) {
  const info = dptInfo(dpt);
  const unit = r.unit ?? '';
  const plain = unit && r.text.endsWith(unit) ? r.text.slice(0, -unit.length).trim() : r.text;
  if (typeof r.value !== 'number' || !NUMBER.test(plain)) return r.text;
  const decimals = info?.format === 'F32' ? 3 : (plain.split('.')[1]?.length ?? 0);
  const text = decimalText(r.value, { lang, decimals, group: (info?.bits ?? 0) >= 32 });
  return unit ? `${text}${unit === '%' ? '' : ' '}${unit}` : text;
}

export function telegramValue(t, dpt, values = null, lang = 'de') {
  if (!t || t.service === 'read') return { text: '' };
  const raw = rawText(t.data);
  if (!dpt) return { text: raw };
  const r = decodeDpt(dpt, t.data);
  if (!r || r.error) return { text: raw, ...(r?.error && { error: r.error }) };
  const named = typeof r.value === 'number' ? values?.find((v) => v.value === r.value && v.text) : null;
  if (named) {
    const name = upperFirst(named.text);
    const hasValue = new RegExp(`\\(\\s*${r.value}\\s*\\)\\s*$`).test(name);
    return { text: normalizeDpt(dpt) === 'DPST-1-17' && !hasValue ? `${name} (${r.value})` : name, value: r.value };
  }
  if (dptInfo(dpt)?.main === 10 && r.value?.day >= 1 && r.value.day <= 7) return { text: `${weekdayShort(r.value.day, lang)} ${r.text}`, value: r.value };
  if (dptInfo(dpt)?.main === 19) {
    const d = r.value?.dayOfWeek;
    if (d >= 1 && d <= 7 && !r.value.flags?.noDayOfWeek) return { text: `${weekdayShort(d, lang)} ${r.text}`, value: r.value };
  }
  return { text: numberValue(r, dpt, lang), value: r.value };
}

const WEEKDAYS = [NP_('Wochentag', 'Mo'), NP_('Wochentag', 'Di'), NP_('Wochentag', 'Mi'), NP_('Wochentag', 'Do'), NP_('Wochentag', 'Fr'), NP_('Wochentag', 'Sa'), NP_('Wochentag', 'So')];
function weekdayShort(day, lang) {
  return createI18n(lang).t(WEEKDAYS[day - 1]);
}

const DATETIME_FLAG_KEYS = [['fault', 'F'], ['workingDay', 'WD'], ['noWorkingDay', 'NWD'], ['noYear', 'NY'], ['noDate', 'ND'], ['noDayOfWeek', 'NDoW'], ['noTime', 'NT'],
  ['summerTime', 'SUTI'], ['clockQuality', 'CLQ']];

export function dateTimeFlags(dpt, data) {
  if (!dpt || normalizeDpt(dpt) !== 'DPST-19-1') return null;
  const r = decodeDpt(dpt, data);
  if (!r || r.error || !r.value?.flags) return null;
  return DATETIME_FLAG_KEYS.map(([key, short]) => ({ key, short, set: !!r.value.flags[key] }));
}

export function telegramInfo(t, dpt, values = null, lang = 'de') {
  if (!t || t.service === 'read') return '';
  const raw = rawText(t.data);
  const v = telegramValue(t, dpt, values, lang);
  const flags = dateTimeFlags(dpt, t.data)?.filter((f) => f.set).map((f) => f.short).join(', ');
  const text = !dpt || v.text === raw ? raw : `${raw} | ${v.text}`;
  return flags ? `${text} | ${flags}` : text;
}

const mainStar = (n) => (/^\d+$/.test(n) ? `${n}.*` : n);

export function dptLabel(dpt, dpts = null) {
  if (!dpt) return '';
  const id = normalizeDpt(dpt);
  const info = dptInfo(dpt);
  const hit = (dpts ?? []).find((d) => d.id === id);
  const text = hit?.text && hit.text !== hit.number ? hit.text : '';
  const number = info ? (info.sub === null ? `${info.main}.*` : info.number) : mainStar(String(normalizeDpt(dpt, 'number') ?? dpt));
  return `${number}${text ? ` ${text}` : ''}`;
}

export function hexBytes(text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  let parts;
  if (/[\s,;]/.test(t)) parts = t.split(/[\s,;]+/).filter(Boolean);
  else {
    const digits = t.replace(/^(\$|0x)/i, '');
    if (digits.length > 1 && digits.length % 2) return null;
    parts = digits.match(/.{1,2}/g);
  }
  const out = [];
  for (const p of parts ?? []) {
    const m = /^(?:\$|0x)?([0-9a-f]{1,2})$/i.exec(p);
    if (!m) return null;
    out.push(parseInt(m[1], 16));
  }
  return out.length ? out : null;
}
