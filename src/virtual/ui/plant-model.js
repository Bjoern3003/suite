import { t, DEVICE_ICON } from './bridge/editor-ui.mjs';
import { busLabel, externStateText, entryLabel, couplerKindText, typeText, serialLabel, productVersionText } from './labels.js';
import { virtualLabel } from './coupling-status.js';
import { importedByKey, reconstructHint } from './own-products.js';

const BACKBONE = '0.0';

const byIa = (a, b) => (a.ia - b.ia) || a.key.localeCompare(b.key);

export function iaParts(entry) {
  const own = /^(\d{1,2}\.\d{1,2})\.(\d{1,3})$/.exec(String(entry.iaText ?? ''));
  if (entry.kind === 'coupler') return { prefix: own ? own[1] : String(entry.lines?.secondary ?? entry.line ?? '').split('#')[0], number: own ? own[2] : '', locked: true };
  const line = String(entry.bus ?? entry.line ?? '').split('#')[0];
  return { prefix: /^\d{1,2}\.\d{1,2}$/.test(line) ? line : (own ? own[1] : line), number: entry.factory || !own ? '' : own[2], locked: false };
}

export const busMedium = (bus) => bus?.medium ?? (bus?.kind === 'backbone' ? 'IP' : 'TP');

export const mediumCls = (medium) => (medium === 'RF' ? 'is-rf' : medium === 'IP' ? 'is-ip' : 'is-tp');

export function entryIcon(entry, state = null) {
  const mode = entry.progMode ? 'is-prog' : !entry.powered ? 'is-off' : '';
  if (entry.kind === 'coupler') {
    const under = (state?.lines ?? []).find((b) => b.id === entry.lines?.secondary);
    return entry.couplerKind === 'ipRouter' ? { icon: 'router', iconCls: mode || 'is-router' } : { icon: 'transit-connection-horizontal', iconCls: mode || (busMedium(under) === 'RF' ? 'is-rf' : 'is-tp') };
  }
  return { icon: DEVICE_ICON, iconCls: mode || 'is-device' };
}

export const PLACE_CODES = new Set(['mediumMismatch', 'routerBelowBackbone', 'routerAboveLine']);

export function entryWarnings(state, entry) {
  const list = (state?.warnings ?? []).filter((w) => w.key === entry.key).map((w) => ({ code: w.code, path: w.path, text: w.text ? t(w.text, w.params ?? undefined) : String(w.msg ?? '') }));
  if (entry.reconstructWarning) list.push({ code: 'reconstruct', path: null, text: reconstructHint(importedByKey(state?.products, entry.productKey ?? entry.product)?.reconstruct) });
  return list;
}

function entryTitle(entry, warns = []) {
  const kind = entry.kind === 'coupler' ? couplerKindText(entry.couplerKind) : typeText(entry.type);
  const firmware = productVersionText(entry) ? `
${t('Firmware')} ${productVersionText(entry)}` : '';
  const missing = entry.product && entry.productMissing ? `\n${t('Produkt fehlt: {product}', { product: entry.product })}` : '';
  return `${entryLabel(entry)}\n${kind} · ${t('Seriennummer')} ${serialLabel(entry)}${firmware}${missing}${warns.map((w) => `\n${w.text}`).join('')}`;
}

export function buildTree(state) {
  const entries = [...state.entries.values()];
  const byKey = new Map();
  const parent = new Map();

  const busNode = (bus) => {
    const placed = entries.filter((e) => (e.kind === 'coupler' ? e.lines?.secondary === bus.id : e.bus === bus.id)).sort((a, b) => (a.kind === b.kind ? byIa(a, b) : a.kind === 'coupler' ? -1 : 1));
    const ep = (state.externPorts ?? []).find((x) => x.bus === bus.id);
    const st = ep ? externStateText(ep) : null;
    return {
      key: `bus:${bus.id}`, kind: 'bus', bus, dropDevice: true, label: busLabel(bus), icon: 'lan', iconCls: mediumCls(busMedium(bus)),
      title: ep ? `${busLabel(bus)}
${t('Externer Zugang')}: ${st.text} (${t('Port')} ${ep.port})` : busLabel(bus),
      ...(ep ? { badge: st.ok ? 'lan-connect' : 'lan-disconnect', ...(ep.connections?.length ? { count: ep.connections.length } : {}) } : {}),
      kids: placed.map((e) => { const warns = entryWarnings(state, e); return { key: `dev:${e.key}`, kind: 'entry', serial: e.key, ...(e.kind === 'coupler' ? {} : { drag: e.key }), label: entryLabel(e), ...entryIcon(e, state), title: entryTitle(e, warns), warns, kids: [], serials: new Set([e.key]) }; }),
      serials: new Set(placed.map((e) => e.key)),
    };
  };

  const nodes = state.lines.map(busNode);
  const mainNodes = new Map(nodes.filter((n) => n.bus.kind === 'main').map((n) => [n.bus.line, n]));
  const lineNodes = new Map(nodes.filter((n) => n.bus.kind !== 'segment').map((n) => [n.bus.line, n]));
  const backbone = nodes.find((n) => n.bus.kind === 'backbone') ?? null;
  const top = [];
  for (const n of nodes) {
    if (n === backbone) continue;
    const host = n.bus.kind === 'segment' ? lineNodes.get(n.bus.line) : n.bus.kind === 'line' ? mainNodes.get(`${String(n.bus.line).split('.')[0]}.0`) : null;
    if (host) host.kids.push(n); else (backbone ?? { kids: top }).kids.push(n);
  }
  if (backbone) top.unshift(backbone);
  for (const n of nodes) for (const k of n.kids) if (k.kind === 'bus' && k.bus.kind === 'segment') for (const s of k.serials) n.serials.add(s);
  if (backbone) for (const e of entries) if (e.kind === 'coupler' && e.couplerKind === 'ipRouter') backbone.serials.add(e.key);

  const root = {
    key: 'plant', kind: 'plant', label: virtualLabel(state.coupling), icon: 'home-city-outline', iconCls: '', title: null,
    kids: top, serials: new Set(entries.map((e) => e.key)),
  };
  const walk = (n, up) => { byKey.set(n.key, n); if (up) parent.set(n.key, up.key); for (const k of n.kids) walk(k, n); };
  walk(root, null);
  return { nodes: [root], byKey, parent };
}

export function scopeEntries(state, tree, key) {
  let node = tree.byKey.get(key) ?? tree.byKey.get('plant');
  while (node.kind === 'entry') node = tree.byKey.get(tree.parent.get(node.key));
  const list = [...node.serials].map((s) => state.entries.get(s)).filter(Boolean);
  return { node, list: list.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'coupler' ? -1 : 1) || a.line.localeCompare(b.line, 'de', { numeric: true }) || byIa(a, b)) };
}

export function nextFreeIa(state, line) {
  const used = new Set([...state.entries.values()].filter((e) => !e.factory).map((e) => e.iaText));
  const top = line === BACKBONE ? 230 : 241;
  for (let n = 1; n < top; n++) if (!used.has(`${line}.${n}`)) return `${line}.${n}`;
  return null;
}

export const entryBusId = (entry) => (entry.kind === 'coupler' ? entry.lines?.secondary : entry.bus) ?? null;

export function moveTargets(state, entry) {
  if (entry.kind === 'coupler') return [];
  return state.lines.filter((b) => (entry.line === BACKBONE ? b.kind === 'backbone' : b.kind !== 'backbone'));
}

export function moveProblem(state, entry, bus) {
  if (entry.kind === 'coupler') return t('Koppler und Router liegen fest: sie lassen sich nicht verschieben.');
  if (entry.line === BACKBONE && bus.kind !== 'backbone') return t('Ein IP-Gerät gehört auf 0.0 IP-Backbone; es lässt sich nicht auf eine TP-Linie verschieben.');
  if (entry.line !== BACKBONE && bus.kind === 'backbone') return t('Auf 0.0 IP-Backbone gehören nur IP-Geräte; ein TP-Gerät braucht eine TP-Linie.');
  return null;
}

export function moveSuggestion(state, entry, bus) {
  if (entry.factory) return '';
  if (entryBusId(entry) === bus.id) return entry.iaText;
  return nextFreeIa(state, bus.line) ?? '';
}
