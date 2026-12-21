import { el } from './dom.js';
import { t, tn, locale } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { listNames } from './name-list.js';
import { renderSettings as renderSettingsPlain } from './project-props.js';
import { secureLock } from './schema-lock.js';
import { dsec, emptyNote, dptRows } from './props-panel.js';
import { gaSecure } from '../core/group-security.js';
import { secureBadgeProps } from './secure-shield.js';
import { gaText, gaOf, dptById, dptText as dptTextOf, gaNumber, walkGa, gaStyleOf, gaSubMax, inheritedUnfiltered, gaSecurity, canSetSecurity, GA_LEVELS as CORE_LEVELS } from '../core/group-addresses.js';
import { normalizeDpt, dptFitsBits } from '../core/dpt-spec.js';
import { writeDirectList, writeMenuItems } from './ga-write-menu.js';
import { dptChangeAsking, dptChangeAskingMany } from './link-dialog.js';
import { FREE_LEVELS, FREE_NAMES, FREE_MAX, freeRangeText, suggestRange, freeWalk, freeAddresses } from '../core/group-free.js';
import { functionsOfGa, functionsByGa, functionTypeLabel } from '../core/functions.js';
import { spaceLabel } from '../core/buildings.js';
import { openGaRenameDialog } from './ga-rename-dialog.js';
import { projectOp, stepLabel as L, stepSel, created } from './project-step.js';

const GA_ROOT_LABEL = N_('Gruppenadressen');
const GA_UNASSIGNED_LABEL = N_('Nicht zugeordnete Adressen');
const UI_LEVELS = {
  main: { plural: N_('Hauptgruppen'), add: N_('Hauptgruppen hinzufügen'), min: 0, cls: 'is-ga-main' },
  middle: { plural: N_('Mittelgruppen'), add: N_('Mittelgruppen hinzufügen'), min: 0, cls: 'is-ga-middle' },
  ga: { plural: N_('Gruppenadressen'), add: N_('Gruppenadressen hinzufügen'), min: 0, cls: 'is-ga' },
  range: { plural: N_('Gruppenbereiche'), add: N_('Gruppenbereiche hinzufügen'), min: 0, cls: 'is-ga-main' },
};
export const GA_LEVELS = Object.fromEntries(Object.entries(UI_LEVELS).map(([k, v]) => { const c = CORE_LEVELS[k] ?? FREE_LEVELS[k]; return [k, { label: c.label, noun: c.noun, max: c.max, ...v }]; }));
const CHILD = { root: 'main', main: 'middle', middle: 'ga' };
const CHILD_TWO = { root: 'main', main: 'ga' };
export const gaIcon = (level) => ({ icon: 'view-grid-outline', iconCls: level ? GA_LEVELS[level].cls : 'is-ga-root' });
const SECURITY = [{ value: 'auto', label: N_('Automatisch') }, { value: 'on', label: N_('Erzwungen an') }, { value: 'off', label: N_('Erzwungen aus') }];
const securityOptions = () => SECURITY.map((o) => ({ ...o, label: t(o.label) }));
const levelText = (level) => t(GA_LEVELS[level].label);
const levelNoun = (level) => t(GA_LEVELS[level].noun);

const STEP_ADDED = N_('{level} angelegt');
const STEP_ADDED_NAMED = N_('{level} „{name}“ angelegt');
const STEP_ADDED_MANY = N_('{n} {level} angelegt');
const STEP_RENAMED = N_('{level} „{name}“ umbenannt');
const STEP_DPT = N_('Datentyp von {level} „{name}“ geändert');
const STEP_CHANGED = N_('{level} „{name}“ geändert');
const STEP_DPT_MANY = N_('Datentyp von {n} Gruppenadressen geändert');
const STEP_CHANGED_MANY = N_('{n} Gruppenadressen geändert');
const STEP_RENAMED_MANY = N_('{n} Gruppenadressen umbenannt');
const STEP_MOVED = N_('„{name}“ nach „{target}“ verschoben');
const STEP_MOVED_MANY = N_('{n} Elemente nach „{target}“ verschoben');
const STEP_DELETED = N_('{level} „{name}“ gelöscht');
const STEP_DELETED_MANY = N_('{n} Gruppenadressen gelöscht');
const STEP_STYLE = N_('Gruppenadressansicht geändert');

export function dptLength(bits) {
  if (!bits) return '';
  if (bits < 8) return `${bits} bit`;
  const b = Math.ceil(bits / 8);
  return b === 1 ? '1 byte' : `${b} bytes`;
}

export function assocSortKey(address, number) {
  return `${address || '\uFFFF'}|${String(number ?? '').padStart(6, '0')}`;
}

export function createProjectGroups(deps) {
  const { api, setStatus, ask, askForm, hashOf, refresh, render, YES_NO_SAFE, readonly = false } = deps;
  const renderSettings = deps.renderSettings ?? renderSettingsPlain;
  const refuseBusy = (d, ids) => !!deps.refuseBusy?.(d, ids);

  const tree = (d) => d.project.groupAddresses ?? { mains: [] };
  const twoLevel = (d) => gaStyleOf(tree(d)) === 'TwoLevel';
  const isFree = (d) => gaStyleOf(tree(d)) === 'Free';
  const legacyFree = (d) => isFree(d) && !!tree(d).unmapped;
  const REIMPORT = N_('Projekt neu importieren, um die freie Gruppenadressansicht zu bearbeiten.');
  const childOf = (d, lv) => (twoLevel(d) ? CHILD_TWO : CHILD)[lv];
  const find = (d, id) => (id ? gaOf(tree(d), id) : null);
  function eachGa(d, fn) {
    if (isFree(d)) { walkGa(tree(d), (node, level, _m, _mi, chain) => fn({ level, node, main: null, middle: null, chain, text: level === 'range' ? freeRangeText(node) : String(node.address) })); return; }
    walkGa(tree(d), (node, level, main, middle) => fn({
      level, node, main, middle: level === 'main' ? null : middle,
      text: level === 'main' ? gaText(main.address) : level === 'middle' ? gaText(main.address, middle.address) : gaText(main.address, middle?.address, node.address),
    }));
  }
  const selected = (d) => (d.sel.kind === 'ga' ? find(d, d.sel.ga) : null);
  const levelOf = (d) => (d.sel.kind === 'root' ? 'root' : selected(d)?.level ?? null);
  function allRows(d) {
    const counts = linkCounts(d);
    const uses = functionsByGa(d.project.buildings);
    const rows = [];
    eachGa(d, (g) => { if (g.level === 'ga') rows.push(rowOfGa(d, g, counts, uses)); });
    return rows;
  }
  function linkCounts(d) {
    const out = new Map();
    for (const dv of d.project.devices) for (const list of Object.values(dv.links ?? {})) for (const g of list) out.set(g, (out.get(g) ?? 0) + 1);
    return out;
  }
  const dptOf = (d, id) => dptById(d.dpts, id);
  const dptText = (d, id) => dptTextOf(d.dpts, id, { withNumber: true });

  const label = (f) => `${f.text} ${f.node.name ?? ''}`.trim();
  const linkable = (id) => ({ dragGa: id, dropCom: true, gaLeaf: true });
  const leafCount = (kids) => kids.reduce((n, k) => n + (k.dragGa ? 1 : leafCount(k.kids ?? [])), 0);
  const mapGroup = (kids) => (leafCount(kids) >= 2 ? { mapGroup: true } : {});
  const gaLeafIcon = (node, anc) => (gaSecure({ security: gaSecurity(node, anc), keyed: !!node.keyed }) ? secureBadgeProps(gaIcon('ga')) : gaIcon('ga'));
  const gaGroupIcon = (node, anc, level) => (gaSecurity(node, anc) === 'on' ? secureBadgeProps(gaIcon(level)) : gaIcon(level));
  function freeNodes(d, ranges, anc = []) {
    return [...ranges].sort((a, b) => a.start - b.start).map((r) => {
      const kids = [...freeNodes(d, r.ranges ?? [], [r, ...anc]), ...[...(r.addresses ?? [])].sort((a, b) => a.address - b.address).map((g) => ({
        key: `ga:${g.id}`, label: label({ node: g, text: String(g.address) }), ...gaLeafIcon(g, [r, ...anc]), ...linkable(g.id),
      }))];
      return { key: `ga:${r.id}`, label: label({ node: r, text: freeRangeText(r) }), ...gaGroupIcon(r, anc, 'range'), dropRange: true, dragRange: r.id, ...mapGroup(kids), kids };
    });
  }
  function gaNodes(d, list, level, parents, anc = []) {
    const two = twoLevel(d);
    return list.map((n) => {
      const f = { node: n, level, text: gaText(...parents, n.address) };
      const list2 = level === 'main' ? (two ? n.addresses : n.middles) ?? [] : level === 'middle' ? n.addresses ?? [] : [];
      const kids = list2.length ? gaNodes(d, list2, (two ? CHILD_TWO : CHILD)[level], [...parents, n.address], [n, ...anc]) : [];
      return {
        key: `ga:${n.id}`, label: label(f), ...(level === 'ga' ? gaLeafIcon(n, anc) : gaGroupIcon(n, anc, level)), ...(level === 'ga' ? linkable(n.id) : mapGroup(kids)),
        kids,
      };
    });
  }
  function unassigned(d) {
    const counts = linkCounts(d);
    const out = [];
    eachGa(d, (f) => { if (f.level === 'ga' && !counts.get(f.node.id)) out.push(f); });
    return out;
  }
  function nodesOf(d, ids) {
    const out = [];
    eachGa(d, (f) => { if (f.level === 'ga' && ids.has(f.node.id)) out.push({ key: `ga:${f.node.id}`, label: label(f), ...gaLeafIcon(f.node, ancestors(f)), ...linkable(f.node.id) }); });
    return out;
  }
  function treeNodes(d) {
    const free = unassigned(d);
    return [
      { key: 'search', label: t('Suchordner'), icon: 'folder', iconCls: 'is-folder', kids: [
        { key: 'gunassigned', label: t(GA_UNASSIGNED_LABEL), icon: 'folder', iconCls: 'is-folder', count: free.length,
          kids: free.map((f) => ({ key: `ga:${f.node.id}`, label: label(f), ...gaLeafIcon(f.node, ancestors(f)), ...linkable(f.node.id) })) },
      ] },
      { key: 'groot', label: t(GA_ROOT_LABEL), ...gaIcon(null), ...(isFree(d) && { dropRange: 'ranges' }), kids: isFree(d) ? freeNodes(d, tree(d).ranges ?? []) : gaNodes(d, tree(d).mains, 'main', []) },
    ];
  }

  function selOf(key) {
    if (key === 'groot') return { kind: 'root' };
    if (key === 'gunassigned') return { kind: 'gunassigned' };
    if (key.startsWith('ga:')) return { kind: 'ga', ga: key.slice(3) };
    return null;
  }
  function keyOf(sel) {
    if (sel.kind === 'root') return 'groot';
    if (sel.kind === 'gunassigned') return 'gunassigned';
    if (sel.kind === 'ga') return `ga:${sel.ga}`;
    return null;
  }
  function reveal(d, id) {
    const f = find(d, id);
    if (f?.main && f.main.id !== id) d.expanded.add(`ga:${f.main.id}`);
    if (f?.middle && f.middle.id !== id) d.expanded.add(`ga:${f.middle.id}`);
    for (const c of f?.chain ?? []) if (c.id !== id) d.expanded.add(`ga:${c.id}`);
  }

  const crumbIcon = (d, n, lv) => {
    const f = find(d, n.id);
    const anc = ancestors(f);
    return lv === 'ga' ? gaLeafIcon(n, anc) : gaGroupIcon(n, anc, lv);
  };

  function crumbs(d) {
    const root = { label: t(GA_ROOT_LABEL), ...gaIcon(null), hash: hashOf(d.id, { kind: 'root' }) };
    if (d.sel.kind === 'gunassigned') return [{ label: t(GA_UNASSIGNED_LABEL), icon: 'folder', iconCls: 'is-folder', hash: hashOf(d.id, { kind: 'gunassigned' }) }];
    const f = selected(d);
    if (!f) return [root];
    const chain = isFree(d) ? [...(f.chain ?? []).map((c) => ['range', c]), [f.level, f.node]]
      : [f.main && ['main', f.main], f.middle && ['middle', f.middle], f.level === 'ga' && ['ga', f.node]].filter(Boolean);
    return [root, ...chain.map(([lv, n]) => {
      const g = find(d, n.id);
      return { label: label(g), ...crumbIcon(d, n, lv), hash: hashOf(d.id, { kind: 'ga', ga: n.id }) };
    })];
  }

  function centerTabs(d) {
    if (levelOf(d) === 'ga') {
      return [{ key: 'assocs', label: t('Assoziationen'), icon: 'link-variant' }, { key: 'busif', label: t('Busschnittstellen'), icon: 'lan-connect' }];
    }
    return [{ key: 'gas', label: t('Gruppenadressen'), icon: 'view-grid-outline' }];
  }
  function rowOfGa(d, g, counts, uses = null) {
    const x = dptOf(d, g.node.dpt);
    const use = uses ? uses.get(g.node.id) ?? [] : functionsOfGa(d.project.buildings, g.node.id);
    const secure = gaSecure({ security: gaSecurity(g.node, ancestors(g)), keyed: !!g.node.keyed });
    return {
      secure,
      id: g.node.id, address: g.text, name: g.node.name ?? '', description: g.node.description ?? '', central: g.node.central ? t('Ja') : t('Nein'), centralOn: !!g.node.central,
      dpt: g.node.dpt ? dptTextOf(d.dpts, g.node.dpt) : '', dptId: g.node.dpt ?? '', length: dptLength(x?.bits ?? (g.node.dpt ? undefined : d.gaLen?.get(g.node.id))), count: String(counts.get(g.node.id) ?? 0),
      last: deps.lastValue ? deps.lastValue(d, g.main ? gaNumber(g.main, g.middle, g.node) : g.node.address, g.node.dpt ?? null) : '',
      func: use.map((u) => u.func.name || functionTypeLabel(u.func.type, t)).join(', '),
      part: [...new Set(use.map((u) => spaceLabel(u.space, t)))].join(', '),
      ...gaIcon('ga'),
    };
  }
  function lastTipOf(d, id) {
    const g = find(d, id);
    if (g?.level !== 'ga') return '';
    const e = deps.lastValueTime?.(d, g.main ? gaNumber(g.main, g.middle, g.node) : g.node.address);
    const at = e?.time ? new Date(e.time) : null;
    if (!at || Number.isNaN(at.getTime())) return '';
    const time = at.toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'medium' });
    return e.dir === 'out' ? t('Gesendet: {time}', { time }) : t('Empfangen: {time}', { time });
  }
  function rowOf(d, id) {
    const g = find(d, id);
    return g?.level === 'ga' ? rowOfGa(d, g, linkCounts(d)) : null;
  }
  function gaRows(d) {
    const counts = linkCounts(d);
    const f = selected(d);
    const lv = levelOf(d);
    const rows = [];
    const uses = functionsByGa(d.project.buildings);
    const take = (g) => rows.push(rowOfGa(d, g, counts, uses));
    if (d.sel.kind === 'gunassigned') { for (const g of unassigned(d)) take(g); return rows; }
    if (d.sel.kind === 'gfolder') return deps.folderRows?.(d) ?? [];
    eachGa(d, (g) => {
      if (g.level !== 'ga') return;
      if (lv === 'root' || (lv === 'main' && g.main?.id === f.node.id) || (lv === 'middle' && g.middle?.id === f.node.id) || (lv === 'range' && g.chain?.some((c) => c.id === f.node.id))) take(g);
    });
    return rows;
  }

  function addFor(d) {
    if (legacyFree(d)) return { kind: 'ga-none', text: t('Hinzufügen'), disabled: true };
    if (isFree(d)) {
      const lv = levelOf(d);
      const kind = lv === 'root' ? 'range' : lv === 'range' ? 'ga' : null;
      return kind ? { kind: `ga-${kind}`, text: t(GA_LEVELS[kind].add), disabled: false } : { kind: 'ga-none', text: t('Hinzufügen'), disabled: true };
    }
    const child = childOf(d, levelOf(d));
    return child ? { kind: `ga-${child}`, text: t(GA_LEVELS[child].add), disabled: false } : { kind: 'ga-none', text: t('Hinzufügen'), disabled: true };
  }

  const readValueItem = () => ({ action: 'readvalue', icon: 'eye-outline', label: t('Wert lesen'), title: t('Fragt den aktuellen Wert über den Bus ab; die Antwort steht in der Spalte „Letzter Wert“.') });
  function menu(d, n) {
    const items = menuItems(d, n);
    if (!items || !deps.canRead?.() || legacyFree(d)) return items;
    const sel = selOf(n.key);
    if (sel?.kind !== 'ga' || find(d, sel.ga)?.level !== 'ga') return items;
    const last = items[items.length - 1];
    return [...items, ...(items.length && !last?.separator ? [{ separator: true }] : []), readValueItem(), ...writeItems(d, [sel.ga])];
  }
  const readItems = (d) => (deps.canRead?.() && !legacyFree(d) ? [readValueItem()] : []);

  function koValueItems(d, ids, many = false) {
    const read = !!deps.canRead?.() && !legacyFree(d);
    const write = !!deps.canWrite?.() && !legacyFree(d);
    if (ids.length) return [...(read ? [readValueItem()] : []), ...(write ? writeItems(d, ids) : [])];
    const title = many ? t('Keines der markierten Kommunikationsobjekte hat eine Gruppenadresse.') : t('Das Kommunikationsobjekt hat keine Gruppenadresse.');
    return [...(read ? [{ ...readValueItem(), disabled: true, title }] : []), ...(write ? [{ action: 'writevalue:dialog', icon: 'send-outline', label: t('Wert schreiben …'), disabled: true, title }] : [])];
  }
  const directList = (d, dpt) => writeDirectList(dpt, d.dpts, deps.codable);
  function writeTargets(d, ids) {
    const gas = [];
    for (const id of ids) { const g = find(d, id); if (g?.level === 'ga' && !gas.includes(g)) gas.push(g); }
    const nums = readNumbers(d, gas.map((g) => g.node.id));
    const kinds = new Set(gas.map((g) => normalizeDpt(g.node.dpt) ?? ''));
    const first = gas[0];
    const label = gas.length === 1 ? [first.text, first.node.name].filter(Boolean).join(' ') : tn(gas.length, '{n} Gruppenadresse', '{n} Gruppenadressen');
    return { nums, dpt: kinds.size === 1 ? first?.node.dpt || null : null, mixed: kinds.size > 1, label };
  }
  function writeItems(d, ids) {
    if (!deps.canWrite?.() || legacyFree(d)) return [];
    return writeMenuItems(writeTargets(d, ids), { dpts: d.dpts, codable: deps.codable, press: (raw) => deps.writePress?.(d, ids, raw), release: (raw) => deps.writeRelease?.(d, ids, raw) });
  }
  function readNumbers(d, ids) {
    const out = [];
    for (const id of ids) {
      const g = find(d, id);
      if (g?.level !== 'ga') continue;
      const num = g.main ? gaNumber(g.main, g.middle, g.node) : g.node.address;
      if (Number.isInteger(num) && num > 0 && !out.includes(num)) out.push(num);
    }
    return out;
  }
  function menuItems(d, n) {
    const sel = selOf(n.key);
    if (!sel) return null;
    if (sel.kind === 'gunassigned' || legacyFree(d)) return [];
    const lv = sel.kind === 'root' ? 'root' : find(d, sel.ga)?.level;
    if (!lv) return [];
    if (isFree(d)) {
      const adds = [...(lv === 'root' || lv === 'range' ? [{ action: 'add:ga-range', icon: gaIcon('range').icon, label: t(GA_LEVELS.range.add) }] : []),
        ...(lv === 'range' ? [{ action: 'add:ga-ga', icon: gaIcon('ga').icon, label: t(GA_LEVELS.ga.add) }] : [])];
      return lv === 'root' ? adds : [...adds, { action: 'rename', icon: 'pencil-outline', label: t('Umbenennen') }, { action: 'remove', icon: 'close', label: t('Löschen') }];
    }
    const child = childOf(d, lv);
    const adds = child ? [{ action: `add:ga-${child}`, icon: gaIcon(child).icon, label: t(GA_LEVELS[child].add) }] : [];
    if (lv === 'root') return adds;
    return [...adds, { action: 'rename', icon: 'pencil-outline', label: t('Umbenennen') }, { action: 'remove', icon: 'close', label: t('Löschen') }];
  }

  function props(d, tab, onCommit, id = null) {
    if (legacyFree(d)) return emptyNote(t(REIMPORT));
    if (Array.isArray(id)) return propsMulti(d, tab, onCommit, id);
    const f = id ? find(d, id) : selected(d);
    if (d.sel.kind === 'gunassigned' && !id) {
      return el('div', 'details', {}, head(t(GA_UNASSIGNED_LABEL), t('Suchordner')), dsec(t('Gruppenadressen ohne Verknüpfung'), [[t('Anzahl'), String(unassigned(d).length)]]));
    }
    if (!f) return emptyNote();
    const n = f.node;
    const lv = GA_LEVELS[f.level];
    if (tab === 'comment') {
      return renderSettings([{ key: 'comment', label: t('Kommentar'), kind: 'rich', value: n.comment ?? '', readonly }], (key, v) => (readonly ? null : onCommit(n.id, { [key]: v })));
    }
    if (tab === 'info') {
      const counts = linkCounts(d);
      return el('div', 'details', {}, head(label(f), levelText(f.level)), dsec(levelText(f.level), [
        [t('Adresse'), f.text],
        ...(f.level === 'ga' ? [[t('Verknüpfungen'), String(counts.get(n.id) ?? 0)], [t('Datentyp'), n.dpt ? dptText(d, n.dpt) : '-'], ...dptRows(n.dpt)] : []),
      ]));
    }
    const free = isFree(d);
    const prefix = f.level === 'ga' && !free ? gaText(f.main.address, f.middle?.address) : null;
    const fields = [
      { key: 'name', label: t('Name'), kind: 'text', value: n.name ?? '' },
      ...(free && f.level === 'range'
        ? [{ key: 'start', label: t('Start'), kind: 'spin', value: n.start, min: 0, max: FREE_MAX }, { key: 'end', label: t('Ende'), kind: 'spin', value: n.end, min: 0, max: FREE_MAX }]
        : [{ key: 'address', label: t('Adresse'), kind: 'spin', value: n.address, min: free ? 1 : lv.min, max: free ? FREE_MAX : f.level === 'ga' ? gaSubMax(tree(d)) : lv.max, prefix, sep: '/' }]),
      { key: 'description', label: t('Beschreibung'), kind: 'textarea', value: n.description ?? '' },
    ];
    if (f.level === 'ga') {
      fields.push(
        { key: 'central', label: t('Zentralfunktion'), kind: 'check', heading: t('Gruppenadress-Einstellungen'), text: t('Zentralfunktion'), value: !!n.central },
        ...unfilteredFields(d, f),
        securityField(d, n, ancestors(f)),
        { key: 'dpt', label: t('Datentyp'), kind: 'select', value: n.dpt ?? '', options: dptOptions(d, n.dpt, n.id) },
      );
    } else {
      fields.push(...unfilteredFields(d, f));
      if ((f.level === 'middle' || f.level === 'main') && !free) fields.push(securityField(d, n, ancestors(f)));
    }
    return renderSettings(fields, (key, v) => onCommit(n.id, { [key]: v }));
  }
  function propsMulti(d, tab, onCommit, ids) {
    const fs = [...new Set(ids)].map((x) => find(d, x)).filter((f) => f?.level === 'ga');
    if (fs.length < 2) return fs.length ? props(d, tab, (id, body) => onCommit([id], body), fs[0].node.id) : emptyNote();
    const all = fs.map((f) => f.node.id);
    const MIXED = t('Mehrfachauswahl');
    const common = (get) => { const v = get(fs[0]); return fs.every((f) => get(f) === v) ? v : undefined; };
    if (tab === 'comment') {
      return renderSettings([{ key: 'comment', label: t('Kommentar'), kind: 'rich', value: common((f) => f.node.comment ?? '') ?? '', readonly }], (key, v) => (readonly ? null : onCommit(all, { [key]: v })));
    }
    if (tab === 'info') {
      const n = fs.length;
      return el('div', 'details', {}, head(tn(n, '1 Gruppenadresse markiert', '{n} Gruppenadressen markiert'), t(GA_LEVELS.ga.plural)), dsec(t(GA_LEVELS.ga.plural), [[t('Anzahl'), String(n)]]));
    }
    const text = (key, label, kind) => { const v = common((f) => f.node[key] ?? ''); return { key, label, kind, value: v ?? '', ...(v === undefined && { placeholder: MIXED }), readonly }; };
    const flag = (get) => { const v = common((f) => !!get(f)); return { value: v === true, mixed: v === undefined, readonly }; };
    const eff = (f) => !!f.node.unfiltered || !!inheritedUnfiltered(tree(d), f.node.id);
    const allInherit = fs.every((f) => !f.node.unfiltered && inheritedUnfiltered(tree(d), f.node.id));
    const uf = t('Weiterleiten (Veraltet)');
    const sec = common((f) => gaSecurity(f.node, ancestors(f)));
    const lock = secureLock(d.project, 'groupSecurity', { viewer: readonly });
    const secLocked = fs.some((f) => !canSetSecurity(ancestors(f)));
    const dptCur = common((f) => f.node.dpt ?? '');
    const dptLens = dptLengths(d, fs);
    const fields = [
      text('name', t('Name'), 'text'),
      { key: 'address', label: t('Adresse'), kind: 'text', value: '', disabled: true },
      text('description', t('Beschreibung'), 'textarea'),
      { key: 'central', label: t('Zentralfunktion'), kind: 'check', heading: t('Gruppenadress-Einstellungen'), text: t('Zentralfunktion'), ...flag((f) => f.node.central) },
      { key: 'unfiltered', label: uf, kind: 'check', text: uf, ...flag(eff), disabled: allInherit },
      { key: 'security', label: t('Sicherheit'), kind: 'select', value: sec ?? '', options: securityOptions(), mixed: sec === undefined, placeholder: MIXED, readonly, disabled: secLocked || lock.disabled,
        ...(lock.disabled ? { title: lock.title } : secLocked && { title: t('Die Sicherheit ist von einer übergeordneten Gruppe vorgegeben.') }) },
      { key: 'dpt', label: t('Datentyp'), kind: 'select', value: dptCur ?? '', options: dptOptionsMulti(d, dptLens, dptCur), mixed: dptCur === undefined, placeholder: MIXED, readonly: readonly || dptLens.size > 1 },
    ];
    return renderSettings(fields, (key, v) => (readonly ? null : onCommit(all, { [key]: v })));
  }
  const ancestors = (f) => (isFreeNode(f) ? [...(f.chain ?? [])].reverse() : f.level === 'main' ? [] : f.level === 'middle' ? [f.main] : [f.middle, f.main]).filter(Boolean);
  const isFreeNode = (f) => !f.main;
  function secureOf(d, id) {
    const f = find(d, id);
    return f?.level === 'ga' ? { security: gaSecurity(f.node, ancestors(f)), keyed: !!f.node.keyed } : null;
  }
  function securityField(d, n, anc) {
    const locked = !canSetSecurity(anc);
    const lock = secureLock(d.project, 'groupSecurity', { viewer: readonly });
    return { key: 'security', label: t('Sicherheit'), kind: 'select', value: gaSecurity(n, anc), options: securityOptions(), disabled: locked || lock.disabled,
      ...(lock.disabled ? { title: lock.title } : locked && { title: t('Die Sicherheit ist von einer übergeordneten Gruppe vorgegeben.') }) };
  }
  function unfilteredFields(d, f) {
    const own = !!f.node.unfiltered;
    const src = own ? null : inheritedUnfiltered(tree(d), f.node.id);
    const label = t('Weiterleiten (Veraltet)');
    const hint = src ? t('Geerbt von {level} {text} „{name}“', { level: levelText(src.level), text: src.text, name: src.node.name ?? '' }) : undefined;
    return [{ key: 'unfiltered', label, kind: 'check', text: label, value: own || !!src, disabled: !!src, hint }];
  }
  function dptOptions(d, cur, id = null) {
    const bits = id ? d.gaLen?.get(id) : null;
    if (id && !d.gaLenDone) deps.ensureGaLengths?.(d);
    const bitsById = new Map((d.dpts ?? []).map((x) => [x.id, x.bits]));
    const list = (d.dpts ?? []).filter((x) => x.id === cur || dptFitsBits(x.id, bits, bitsById)).map((x) => ({ value: x.id, label: dptTextOf(d.dpts, x.id, { withNumber: true }) }));
    if (cur && !list.some((o) => o.value === cur)) list.unshift({ value: cur, label: dptTextOf(d.dpts, cur, { withNumber: true }) });
    return [{ value: '', label: t('Nicht definiert') }, ...list];
  }
  function dptLengths(d, fs) {
    if (!d.gaLenDone) deps.ensureGaLengths?.(d);
    const set = new Set();
    for (const f of fs) {
      const b = d.gaLen?.get(f.node.id);
      if (Number.isFinite(b) && b > 0) set.add(b);
    }
    return set;
  }

  function dptOptionsMulti(d, lengths, cur) {
    const bitsById = new Map((d.dpts ?? []).map((x) => [x.id, x.bits]));
    const len = lengths.size === 1 ? [...lengths][0] : null;
    const list = (d.dpts ?? []).filter((x) => x.id === cur || dptFitsBits(x.id, len, bitsById)).map((x) => ({ value: x.id, label: dptTextOf(d.dpts, x.id, { withNumber: true }) }));
    if (cur && !list.some((o) => o.value === cur)) list.unshift({ value: cur, label: dptTextOf(d.dpts, cur, { withNumber: true }) });
    return [{ value: '', label: t('Nicht definiert') }, ...list];
  }
  const head = (title, sub) => el('header', 'details-head', {}, el('h2', '', { text: title }), el('div', 'muted', { text: sub }));

  async function add(d, level, parent = null) {
    const free = isFree(d);
    let body = { parent };
    if (free) {
      body = { parent, kind: level };
      if (level === 'range') {
        const sug = suggestRange(tree(d), parent ? find(d, parent)?.node : null);
        const bad = (v) => {
          const a = Number(v.start);
          const b = Number(v.end);
          return !/^\d{1,5}$/.test(v.start) || !/^\d{1,5}$/.test(v.end) || a > b || b > FREE_MAX
            ? t('Ungültiger Adressbereich (Start und Ende 0–{max}, Start höchstens gleich Ende).', { max: FREE_MAX }) : '';
        };
        const v = await askForm({ title: t(GA_LEVELS.range.add), okLabel: t('Hinzufügen'), validate: bad,
          fields: [{ key: 'name', label: t('Name'), value: t(FREE_NAMES.range) }, { key: 'start', label: t('Start'), value: sug ? String(sug.start) : '' },
            { key: 'end', label: t('Ende'), value: sug ? String(sug.end) : '' }] });
        if (!v) return null;
        body = { parent, kind: 'range', name: v.name, start: Number(v.start), end: Number(v.end) };
      }
    }
    try {
      const named = body.name ? L(STEP_ADDED_NAMED, { level: levelText(level), name: body.name }) : L(STEP_ADDED, { level: levelText(level) });
      const n = await projectOp(api, { label: named, jump: created('ga', { view: 'groups', ...(parent && { parent: stepSel.ga(parent) }) }) }, () => api.projects.groupAddresses.add(d.id, body));
      await refresh(d);
      if (parent) d.expanded.add(`ga:${parent}`);
      reveal(d, n.id);
      const f = find(d, n.id);
      setStatus(f ? t('{level} {name} angelegt.', { level: levelNoun(level), name: label(f) }) : t('{level} angelegt.', { level: levelNoun(level) }));
      return n;
    } catch (e) { setStatus(e.message, e); return null; }
  }

  async function addAsk(d, level, parent = null) {
    const free = isFree(d);
    if (!deps.askAdd || (free && level !== 'ga')) return add(d, level, parent);
    const f = parent ? find(d, parent) : null;
    if (level !== 'main' && !f) return null;
    const two = twoLevel(d);
    let numbers, defName;
    if (free) {
      const used = new Set(freeAddresses(tree(d)).map((x) => x.node.address));
      const r = f.node;
      const ranges = r.ranges ?? [];
      numbers = { min: Math.max(1, r.start), max: Math.min(r.end, FREE_MAX), taken: used, skip: (a) => ranges.some((c) => a >= c.start && a <= c.end), label: (n) => String(n), wide: true };
      defName = t(FREE_NAMES.ga);
    } else {
      const list = level === 'main' ? tree(d).mains ?? [] : level === 'middle' ? f.node.middles ?? [] : f.node.addresses ?? [];
      const prefix = level === 'main' ? [] : level === 'middle' || f.level === 'main' ? [f.node.address] : [f.main.address, f.node.address];
      const zero = level === 'ga' && prefix[0] === 0 && (two || prefix[1] === 0);
      const text = prefix.length ? `${gaText(...prefix)}/` : '';
      numbers = { min: zero ? 1 : 0, max: level === 'ga' ? gaSubMax(tree(d)) : CORE_LEVELS[level].max, taken: new Set(list.map((x) => x.address)), prefix: text, label: (n) => `${text}${n}`, wide: level === 'ga' };
      defName = t(CORE_LEVELS[level].defaultName);
    }
    const target = f ? label(f) : d.project.name ?? t(GA_ROOT_LABEL);
    const v = await deps.askAdd({ title: t(GA_LEVELS[level].add), under: t('unter „{target}“', { target }), rows: [{ name: '' }], placeholder: defName, numbers });
    if (!v) return null;
    const names = v.rows.map((r) => r.name || defName);
    const addrs = v.rows.map((r) => r.number);
    const total = names.length;
    const lvlPlural = t(GA_LEVELS[level].plural);
    const step = total === 1 ? (names[0] ? L(STEP_ADDED_NAMED, { level: levelText(level), name: names[0] }) : L(STEP_ADDED, { level: levelText(level) })) : L(STEP_ADDED_MANY, { n: total, level: lvlPlural });
    let first = null;
    let last = null;
    let count = 0;
    try {
      await projectOp(api, { label: step, jump: created('ga', { view: 'groups', ...(parent && { parent: stepSel.ga(parent) }) }) }, async () => {
        try {
          for (let i = 0; i < total; i++) {
            const n = await api.projects.groupAddresses.add(d.id, { parent, ...(free && { kind: 'ga' }), name: names[i], address: addrs[i] });
            first ??= n;
            last = n;
            count++;
          }
        } catch (e) { setStatus(e.message, e); }
      });
    } catch (e) { setStatus(e.message, e); return null; }
    if (!count) return null;
    try { await refresh(d); } catch (e) { setStatus(e.message, e); }
    if (parent) d.expanded.add(`ga:${parent}`);
    reveal(d, first.id);
    const g = find(d, last.id);
    if (count === total) {
      setStatus(total === 1 ? (g ? t('{level} {name} angelegt.', { level: levelNoun(level), name: label(g) }) : t('{level} angelegt.', { level: levelNoun(level) })) : t('{n} {level} angelegt.', { n: total, level: lvlPlural }));
    }
    return first;
  }

  async function move(d, ids, target = null) {
    if (refuseBusy(d, ids)) return false;
    const to = target ? find(d, target) : null;
    let moved = 0;
    let last = null;
    const todo = ids.filter((id) => find(d, id));
    const first = todo.length ? find(d, todo[0]) : null;
    const where = to ? label(to) : t(GA_ROOT_LABEL);
    await projectOp(api, () => ({
      label: todo.length === 1 ? L(STEP_MOVED, { name: label(first), target: where }) : L(STEP_MOVED_MANY, { n: todo.length, target: where }),
      object: { kind: 'groupAddress', id: todo[0], text: first ? label(first) : '' },
    }), async () => {
      for (const id of todo) {
        const f = find(d, id);
        if (!f) continue;
        try { await api.projects.groupAddresses.update(d.id, id, { parent: target }); moved++; last = f; } catch (e) { setStatus(e.message, e); break; }
      }
    });
    if (!moved) return 0;
    try { await refresh(d); } catch (e) { setStatus(e.message, e); }
    if (target) d.expanded.add(`ga:${target}`);
    const p = { name: label(find(d, last.node.id) ?? last), target: to ? label(to) : t(GA_ROOT_LABEL) };
    setStatus(moved === 1 ? t('„{name}“ nach „{target}“ verschoben.', p) : tn(moved, '1 Element nach „{target}“ verschoben.', '{n} Elemente nach „{target}“ verschoben.', p));
    render(d);
    return moved;
  }

  async function patch(d, id, body) {
    let cancelled = false;
    try {
      const f = find(d, id);
      const key = Object.keys(body)[0];
      const p = { level: f ? levelText(f.level) : '', name: f ? label(f) : '' };
      await projectOp(api, {
        label: L(key === 'name' ? STEP_RENAMED : key === 'dpt' ? STEP_DPT : STEP_CHANGED, p),
        object: { kind: 'groupAddress', id, text: p.name },
        jump: { view: 'groups', select: stepSel.ga(id), focus: { kind: 'prop', key } },
      }, async () => {
        if (key !== 'dpt' || !body.dpt) { await api.projects.groupAddresses.update(d.id, id, body); return; }
        const r = await dptChangeAsking((mixedDpt) => api.projects.groupAddresses.update(d.id, id, mixedDpt ? { ...body, mixedDpt: true } : body));
        if (r.cancelled) cancelled = true;
      });
      await refresh(d);
      setStatus(cancelled ? t('Der Datentyp wird nicht geändert.') : t('Gespeichert.'));
    } catch (e) { setStatus(e.message, e); }
    render(d);
  }

  async function patchMany(d, ids, body) {
    const list = [...new Set(ids)].filter((id) => find(d, id)?.level === 'ga');
    if (list.length === 1) return patch(d, list[0], body);
    if (!list.length) return;
    let cancelled = false;
    try {
      const key = Object.keys(body)[0];
      const first = find(d, list[0]);
      await projectOp(api, {
        label: L(key === 'dpt' ? STEP_DPT_MANY : STEP_CHANGED_MANY, { n: list.length }),
        object: { kind: 'groupAddress', id: list[0], text: label(first) },
        jump: { view: 'groups', select: stepSel.ga(list[0]), focus: { kind: 'prop', key } },
      }, async () => {
        if (key !== 'dpt' || !body.dpt) { for (const id of list) await api.projects.groupAddresses.update(d.id, id, body); return; }
        const before = new Map(list.map((id) => [id, find(d, id).node.dpt ?? '']));
        const r = await dptChangeAskingMany(list,
          (id, mixedDpt) => api.projects.groupAddresses.update(d.id, id, mixedDpt ? { ...body, mixedDpt: true } : body),
          (id) => api.projects.groupAddresses.update(d.id, id, { dpt: before.get(id), mixedDpt: true }));
        if (r.cancelled) cancelled = true;
      });
      await refresh(d);
      setStatus(cancelled ? t('Der Datentyp wird nicht geändert.') : t('Gespeichert.'));
    } catch (e) { setStatus(e.message, e); }
    render(d);
  }

  async function renameMany(d, ids) {
    const list = [...new Set(ids)].map((id) => find(d, id)).filter((f) => f && f.level === 'ga');
    if (list.length < 2) return false;
    const changes = await openGaRenameDialog({ items: list.map((f) => ({ id: f.node.id, address: f.text, name: f.node.name ?? '' })) });
    if (!changes?.length) return false;
    let done = 0;
    let firstError = '';
    const first = find(d, changes[0].id);
    try {
      await projectOp(api, {
        label: L(STEP_RENAMED_MANY, { n: changes.length }),
        object: { kind: 'groupAddress', id: changes[0].id, text: label(first) },
        jump: { view: 'groups', select: stepSel.ga(changes[0].id), focus: { kind: 'prop', key: 'name' } },
      }, async () => {
        for (const c of changes) {
          try { await api.projects.groupAddresses.update(d.id, c.id, { name: c.name }); done++; } catch (e) { firstError ||= e.message; setStatus(e.message); }
        }
      });
    } catch (e) { firstError ||= e.message; }
    try { await refresh(d); } catch (e) { setStatus(e.message, e); }
    if (done < changes.length) setStatus(tn(changes.length - done, '{n} von {total} Gruppenadressen konnte nicht umbenannt werden ({error}).', '{n} von {total} Gruppenadressen konnten nicht umbenannt werden ({error}).', { total: changes.length, error: firstError }), 'hint');
    return done > 0;
  }

  async function rename(d, id) {
    const f = find(d, id);
    if (!f) return;
    const v = await askForm({ title: t('{level} umbenennen', { level: levelText(f.level) }), okLabel: t('Speichern'),
      fields: [{ key: 'name', label: t('Name'), value: f.node.name ?? '', required: true }] });
    if (v) await patch(d, id, { name: v.name });
  }

  async function remove(d, id) {
    const f = find(d, id);
    if (!f) return false;
    if (refuseBusy(d, [id])) return false;
    const counts = linkCounts(d);
    let gas = 0;
    let links = 0;
    eachGa(d, (g) => {
      if (g.level !== 'ga') return;
      if (g.node.id === id || g.main?.id === id || g.middle?.id === id || g.chain?.some((c) => c.id === id)) { gas++; links += counts.get(g.node.id) ?? 0; }
    });
    const p = { level: levelNoun(f.level), name: label(f) };
    const question = f.level !== 'ga' && gas
      ? tn(gas, '{level} „{name}“ mit 1 Gruppenadresse endgültig löschen?', '{level} „{name}“ mit {n} Gruppenadressen endgültig löschen?', p)
      : t('{level} „{name}“ endgültig löschen?', p);
    const linkText = links ? tn(links, '1 Verknüpfung zu Kommunikationsobjekten wird entfernt.', '{n} Verknüpfungen zu Kommunikationsobjekten werden entfernt.') : '';
    const refs = await Promise.resolve(api.projects.groupAddresses.references?.(d.id, id)).catch(() => null);
    const bus = refs?.busInterfaces?.length ?? 0;
    const busText = bus ? tn(bus, '1 Verweis einer Busschnittstelle wird entfernt.', '{n} Verweise von Busschnittstellen werden entfernt.') : '';
    const extra = [linkText, busText].filter(Boolean).join('\n');
    if (!(await ask(extra ? `${question}\n\n${extra}` : question, { title: t('Gruppenadressen löschen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE }))) return false;
    const upSel = isFree(d) ? f.parent : f.level === 'ga' ? f.middle ?? f.main : f.level === 'middle' ? f.main : null;
    try {
      await projectOp(api, {
        label: L(STEP_DELETED, { level: levelText(f.level), name: p.name }),
        object: { kind: 'groupAddress', id, text: p.name },
        jump: { view: 'groups', select: stepSel.ga(id), ...(upSel && { parent: stepSel.ga(upSel.id) }) },
      }, () => api.projects.groupAddresses.remove(d.id, id));
      setStatus(t('{level} „{name}“ gelöscht.', p));
    } catch (e) { setStatus(e.message, e); return false; }
    try { await refresh(d); } catch (e) { setStatus(e.message, e); }
    const up = isFree(d) ? f.parent : f.level === 'ga' ? f.middle ?? f.main : f.level === 'middle' ? f.main : null;
    return up ? { kind: 'ga', ga: up.id } : { kind: 'root' };
  }

  async function removeMany(d, ids) {
    const list = [...new Set(ids)].map((id) => find(d, id)).filter((f) => f && f.level === 'ga');
    if (list.length < 2) {
      const to = list.length ? await remove(d, list[0].node.id) : false;
      return to ? { removed: [list[0].node.id], to } : false;
    }
    if (refuseBusy(d, list.map((f) => f.node.id))) return false;
    const counts = linkCounts(d);
    const links = list.reduce((sum, f) => sum + (counts.get(f.node.id) ?? 0), 0);
    const question = t('{n} Gruppenadressen endgültig löschen?', { n: list.length });
    const linkText = links ? tn(links, '1 Verknüpfung zu Kommunikationsobjekten wird entfernt.', '{n} Verknüpfungen zu Kommunikationsobjekten werden entfernt.') : '';
    const bus = (await Promise.resolve(api.projects.groupAddresses.referencesMany?.(d.id, list.map((f) => f.node.id))).catch(() => null))?.busInterfaces?.length ?? 0;
    const busText = bus ? tn(bus, '1 Verweis einer Busschnittstelle wird entfernt.', '{n} Verweise von Busschnittstellen werden entfernt.') : '';
    const extra = [linkText, busText].filter(Boolean).join('\n');
    const head = `${question}\n\n${listNames(list.map(label))}`;
    if (!(await ask(extra ? `${head}\n\n${extra}` : head, { title: t('Gruppenadressen löschen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE }))) return false;
    const removed = [];
    let firstError = '';
    const batch = globalThis.crypto.randomUUID();
    const upFirst = isFree(d) ? list[0].parent : list[0].middle ?? list[0].main;
    await projectOp(api, {
      label: L(STEP_DELETED_MANY, { n: list.length }),
      object: { kind: 'groupAddress', id: list[0].node.id, text: label(list[0]) },
      jump: { view: 'groups', select: stepSel.ga(list[0].node.id), ...(upFirst && { parent: stepSel.ga(upFirst.id) }) },
    }, async () => {
      for (const f of list) {
        try { await api.projects.groupAddresses.remove(d.id, f.node.id, { batch }); removed.push(f.node.id); } catch (e) { firstError ||= e.message; setStatus(e.message); }
      }
    });
    try { await refresh(d); } catch (e) { setStatus(e.message, e); }
    if (removed.length < list.length) setStatus(tn(list.length - removed.length, '{n} von {total} Gruppenadressen konnte nicht gelöscht werden ({error}).', '{n} von {total} Gruppenadressen konnten nicht gelöscht werden ({error}).', { total: list.length, error: firstError }), 'hint');
    else setStatus(t('{n} Gruppenadressen gelöscht.', { n: removed.length }));
    if (!removed.length) return false;
    const f = list[0];
    const up = isFree(d) ? f.parent : f.middle ?? f.main;
    return { removed, to: up ? { kind: 'ga', ga: up.id } : { kind: 'root' } };
  }

  const pathOf = (main, middle) => [main, middle].filter(Boolean).map((n, i) => ({ text: `${n.address} ${n.name ?? ''}`.trim(), icon: 'view-grid-outline', iconCls: i ? 'is-ga-middle' : 'is-ga-main' }));
  function holderOf(d, id) {
    const f = id ? find(d, id) : null;
    if (!f || isFree(d)) return null;
    if (twoLevel(d)) return { main: f.main, middle: null };
    return f.level === 'main' ? null : { main: f.main, middle: f.middle ?? f.node };
  }
  function firstHolder(d) {
    if (isFree(d)) return null;
    for (const m of tree(d).mains) {
      if (twoLevel(d)) return { main: m, middle: null };
      if (m.middles?.[0]) return { main: m, middle: m.middles[0] };
    }
    return null;
  }
  function targetOf(d, h) {
    if (!h) return null;
    const node = h.middle ?? h.main;
    const used = new Set((node.addresses ?? []).map((x) => x.address));
    const zero = h.main.address === 0 && (!h.middle || h.middle.address === 0);
    const max = gaSubMax(tree(d));
    let free = null;
    for (let a = 0; a <= max && free === null; a++) if (!used.has(a) && !(zero && a === 0)) free = a;
    return { parent: node.id, prefix: gaText(h.main.address, h.middle?.address), used, max, free, zero, path: pathOf(h.main, h.middle) };
  }
  function linkLayout(d, h = null) {
    const tr = tree(d);
    if (isFree(d)) {
      const ranges = [];
      const used = new Set();
      freeWalk(tr, (n, kind, chain) => { if (kind === 'range') ranges.push({ id: n.id, start: n.start, end: n.end, depth: chain.length }); else used.add(n.address); });
      let first = '';
      const r0 = (h?.range && ranges.find((r) => r.id === h.range.id)) || ranges[0];
      for (let a = Math.max(1, r0?.start ?? 1); r0 && a <= r0.end && first === ''; a++) if (!used.has(a)) first = String(a);
      return { style: 'Free', ranges, used, first };
    }
    const two = twoLevel(d);
    const addrs = (list) => new Set((list ?? []).map((x) => x.address));
    const mains = (tr.mains ?? []).map((m) => ({ id: m.id, address: m.address, name: m.name, used: addrs(m.addresses),
      middles: (m.middles ?? []).map((mi) => ({ id: mi.id, address: mi.address, name: mi.name, used: addrs(mi.addresses) })) }));
    const max = gaSubMax(tr);
    const taken = (n) => {
      const m = mains.find((x) => x.address === n >> 11);
      if (!m) return false;
      if (two) return m.used.has(n & 2047);
      return !!m.middles.find((x) => x.address === ((n >> 8) & 7))?.used.has(n & 255);
    };
    const text = (n) => (two ? `${n >> 11}/${n & 2047}` : `${n >> 11}/${(n >> 8) & 7}/${n & 255}`);
    let first = two ? '0/1' : '0/0/1';
    for (let n = 1; n < 0x10000; n++) if (!taken(n)) { first = text(n); break; }
    const tg = h ? targetOf(d, h) : null;
    const start = tg && tg.free !== null ? `${tg.prefix}/${tg.free}` : first;
    return { style: two ? 'TwoLevel' : 'ThreeLevel', max, mains, first: start };
  }
  function nextAfterAddress(d, addr) {
    const p = String(addr).split('/').map(Number);
    if (p.some((n) => !Number.isInteger(n) || n < 0)) return null;
    if (isFree(d)) return p.length === 1 && p[0] < 65535 ? { first: String(p[0] + 1) } : null;
    const two = twoLevel(d);
    if (p.length !== (two ? 2 : 3)) return null;
    const max = gaSubMax(tree(d));
    let [h, m, u] = two ? [p[0], 0, p[1] + 1] : [p[0], p[1], p[2] + 1];
    if (u > max) { u = 0; m += 1; if (two || m > 7) { m = 0; h += 1; } }
    return h <= 31 ? { first: two ? gaText(h, undefined, u) : gaText(h, m, u) } : null;
  }
  function nextLinkStart(d, lastId, lastAddr = null) {
    if (lastAddr) return nextAfterAddress(d, lastAddr);
    const f = lastId ? find(d, lastId) : null;
    if (f?.level !== 'ga') return null;
    const free = isFree(d);
    const two = twoLevel(d);
    const max = gaSubMax(tree(d));
    if (free) {
      if (f.node.address < 65535) return { first: String(f.node.address + 1) };
      return { holder: { range: f.parent } };
    }
    let [h, m, u] = [f.main.address, two ? 0 : f.middle?.address ?? 0, f.node.address + 1];
    if (u > max) { u = 0; m += 1; if (two || m > 7) { m = 0; h += 1; } }
    if (h <= 31) return { first: two ? gaText(h, undefined, u) : gaText(h, m, u) };
    return { holder: two ? { main: f.main, middle: null } : f.middle ? { main: f.main, middle: f.middle } : null };
  }
  async function addChain(d, create, onCreated = () => {}) {
    let parent = create.parent ?? null;
    for (const g of create.groups ?? []) {
      parent = (await api.projects.groupAddresses.add(d.id, { parent: g.level === 'main' ? null : g.parent ?? parent, address: g.address })).id;
      onCreated(parent);
    }
    const ga = (await api.projects.groupAddresses.add(d.id, { parent, address: create.address, ...(create.name && { name: create.name }) })).id;
    onCreated(ga);
    return ga;
  }
  function choices(d, accept = () => true) {
    const out = [];
    const counts = linkCounts(d);
    eachGa(d, (f) => {
      if (f.level !== 'ga' || !accept(f.node)) return;
      const path = isFree(d) ? (f.chain ?? []).map((r) => ({ text: label({ node: r, text: freeRangeText(r) }), icon: 'view-grid-outline', iconCls: 'is-ga-main' })) : pathOf(f.main, f.middle);
      out.push({ id: f.node.id, address: f.text, name: f.node.name ?? '', description: f.node.description ?? '', secure: f.node.security === 'on', count: counts.get(f.node.id) ?? 0, path });
    });
    return out;
  }

  function addressMap(d, bitsOf = () => null) {
    const out = new Map();
    const counts = linkCounts(d);
    eachGa(d, (f) => {
      if (f.level !== 'ga') return;
      const key = String(f.text).split('/').map((x) => Number(x)).join('/');
      out.set(key, { id: f.node.id, name: f.node.name ?? '', count: counts.get(f.node.id) ?? 0, bits: f.node.dpt ? bitsOf(f.node.dpt) ?? null : null });
    });
    return out;
  }

  function refused(d, info) {
    const out = [];
    const counts = linkCounts(d);
    eachGa(d, (f) => {
      if (f.level !== 'ga') return;
      const x = info(f.node);
      if (x) out.push({ id: f.node.id, address: f.text, name: f.node.name ?? '', count: counts.get(f.node.id) ?? 0, ...x });
    });
    return out;
  }

  const STYLE_OPTIONS = [{ value: 'ThreeLevel', label: N_('Dreistufig') }, { value: 'TwoLevel', label: N_('Zweistufig') }, { value: 'Free', label: N_('Frei') }];
  function styleField(d) {
    const cur = gaStyleOf(tree(d));
    return { key: 'groupAddressStyle', label: t('Gruppenadressansicht'), kind: 'select', value: cur, readonly: readonly || cur === 'Free',
      options: STYLE_OPTIONS.filter((o) => o.value !== 'Free' || cur === 'Free').map((o) => ({ value: o.value, label: t(o.label) })) };
  }
  async function changeStyle(d, style) {
    const cur = gaStyleOf(tree(d));
    if (readonly || style === cur || (style !== 'TwoLevel' && style !== 'ThreeLevel') || cur === 'Free') return false;
    const text = cur === 'ThreeLevel' ? t('Wenn Sie von der dreistufigen zur zweistufigen Ansicht wechseln, werden die Namen, Eigenschaften und Sicherheitseinstellungen aller Mittelgruppen verworfen. Wollen Sie diese Einstellung wirklich ändern?')
      : t('Wollen Sie diese Einstellung wirklich ändern?');
    if (!(await ask(text, { title: t('Ansicht wechseln'), kind: 'warning', icon: 'alert-outline', buttons: YES_NO_SAFE }))) return false;
    try {
      await projectOp(api, { label: L(STEP_STYLE), jump: { view: 'advanced', page: 'settings', focus: { kind: 'prop', key: 'groupAddressStyle' } } }, () => api.projects.groupAddresses.setStyle(d.id, style));
      await refresh(d);
      setStatus(t('Gruppenadressansicht geändert.'));
    } catch (e) { setStatus(e.message, e); return false; }
    return true;
  }

  return { treeNodes, nodesOf, selOf, readNumbers, keyOf, reveal, crumbs, holderOf, firstHolder, targetOf, linkLayout, nextLinkStart, addChain, addressMap, choices, refused, styleField, changeStyle, twoLevel, isFree, move, centerTabs, gaRows, rowOf, lastTipOf, addFor, menu, props, add, patch, patchMany, rename, renameMany, remove, find, secureOf, levelOf, allRows, dptText, dptOptions, removeMany, readItems, writeItems, koValueItems, writeTargets, directList, legacyFree, addAsk };
}
