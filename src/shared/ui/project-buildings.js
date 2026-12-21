import { el } from './dom.js';import { NATURAL_BASE } from './collator.js';

import { t, tn, pt } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { COMPLETION_STATUS, COMPLETION_DEFAULT } from '../core/project-info.js';
import { renderSettings as renderSettingsPlain } from './project-props.js';
import { usageLock } from './schema-lock.js';
import { dsec, emptyNote } from './props-panel.js';
import { spaceIcon } from './space-icons.js';
import { DEVICE_ICON } from './device-icon.js';
import { slotName, slotIconProps, slotHasBus } from './tunnel-slot.js';
import { tunnelSecure } from '../core/tunnel-security.js';
import {
  SPACE_TYPES, CHILD_TYPES, USAGES, spaceType, hasUsage, canHoldDevices, findSpace, subtreeIds, spaceLabel, usageLabel, effectiveLine,
} from '../core/buildings.js';
import { lineLabel } from '../core/topology.js';
import { tunnelsOf, tunnelAddressText } from '../core/tunnels.js';
import { compareDevicesByAddress } from '../core/device-label.js';
import { canHoldFunctions } from '../core/functions.js';
import { FUNCTIONS_TAB_ICON } from './project-functions.js';
import { projectOp, beginOp, stepLabel as L, stepSel, created } from './project-step.js';

const usageOptions = (project, { viewer = false, current = '' } = {}) => USAGES.map((u) => ({ value: u.key, label: u.key ? t(u.label) : u.label, ...usageLock(project, u.key, { viewer, current }) }));
const statusOptions = () => COMPLETION_STATUS.map((o) => ({ value: o.value, label: t(o.label) }));
const plural = (type) => (spaceType(type) ? t(spaceType(type).plural) : type);
const typeLabel = (type) => t(spaceType(type)?.label ?? N_('Ort'));
const typeNoun = (type) => (spaceType(type) ? t(spaceType(type).noun) : pt('im Satz', 'Ort'));
const ADD_TEXTS = {
  building: N_('Gebäude hinzufügen'), buildingPart: N_('Gebäudeteile hinzufügen'), floor: N_('Etagen hinzufügen'), room: N_('Räume hinzufügen'),
  stairway: N_('Treppenhäuser hinzufügen'), corridor: N_('Flure hinzufügen'), cabinet: N_('Schaltschränke hinzufügen'),
};
const CREATED_TEXTS = {
  building: N_('{n} Gebäude angelegt.'), buildingPart: N_('{n} Gebäudeteile angelegt.'), floor: N_('{n} Etagen angelegt.'), room: N_('{n} Räume angelegt.'),
  stairway: N_('{n} Treppenhäuser angelegt.'), corridor: N_('{n} Flure angelegt.'), cabinet: N_('{n} Schaltschränke angelegt.'),
};
const createdText = (type, n) => t(CREATED_TEXTS[type] ?? N_('{n} Orte angelegt.'), { n });
export const addText = (type) => (ADD_TEXTS[type] ? t(ADD_TEXTS[type]) : t('{types} hinzufügen', { types: plural(type) }));

export const childTypesOf = (type) => CHILD_TYPES[type ?? ''] ?? [];

export function tunnelNodes(dv, appSecure = false) {
  const slots = tunnelsOf(dv);
  if (!slots.length) return [];
  return slots.map((slot, i) => {
    const name = slotName(slot, i);
    const addr = tunnelAddressText(dv, slot);
    const label = `${addr} ${name}`;
    return { key: `tunnel:${dv.id}:${i}`, label, ...(slotHasBus(slot) && { dragTunnel: { dev: dv.id, index: i } }), ...slotIconProps(slot, tunnelSecure(dv, slot, appSecure)) };
  });
}

export function addOf(type) {
  const kids = childTypesOf(type);
  const devices = type != null && canHoldDevices(type);
  const menu = [...kids, ...(devices ? ['device'] : [])];
  return { kind: devices ? 'device' : kids[0] ?? 'device', menu };
}

const UNDO_SPACE = N_('Ort geändert: {to}');
const UNDO_SPACE_NONE = N_('Ort entfernt');
const UNDO_ADDED = N_('{type} „{name}“ angelegt');
const UNDO_ADDED_MANY = N_('{n} Orte angelegt');
const UNDO_RENAMED = N_('{type} „{name}“ umbenannt');
const UNDO_CHANGED = N_('{type} „{name}“ geändert');
const UNDO_DELETED = N_('{type} „{name}“ gelöscht');
const UNDO_SPACE_MOVED = N_('„{name}“ verschoben');
const UNDO_DEVICES_MOVED = N_('{n} Geräte nach „{space}“ verschoben');
const UNDO_DEVICES_UNASSIGNED = N_('{n} Geräte keinem Raum zugewiesen');

export function createProjectBuildings(deps) {
  const { api, setStatus, ask, askForm, hashOf, deviceNode, deviceLabel, refresh, render, YES_NO_SAFE, readonly = false } = deps;
  const renderSettings = deps.renderSettings ?? renderSettingsPlain;
  const F = () => deps.functions?.() ?? null;
  const wrapUndo = (d, devId, info, fn) => (deps.undoWrap ? deps.undoWrap(d, devId, info, fn) : fn());

  const tree = (d) => d.project.buildings ?? { spaces: [] };
  const spaceOf = (d, id) => findSpace(tree(d), id)?.space ?? null;
  const selSpace = (d) => (d.sel.kind === 'space' ? spaceOf(d, d.sel.space) : null);
  const name = (s) => spaceLabel(s, t);
  const spaceNameOf = (d, id) => { const s = id && spaceOf(d, id); return s ? name(s) : ''; };

  function devices(d) {
    const all = d.project.devices;
    if (d.sel.kind === 'noroom') return all.filter((x) => !x.space);
    if (d.sel.kind === 'bdlreq') return deps.downloadDevices?.(d) ?? [];
    if (d.sel.kind === 'space') {
      const s = selSpace(d);
      if (!s) return [];
      const ids = new Set(subtreeIds(s));
      return all.filter((x) => x.space && ids.has(x.space));
    }
    return all;
  }

  const byLabel = NATURAL_BASE.compare;
  const sortSpaces = (list) => [...(list ?? [])].sort((a, b) => byLabel(name(a), name(b)));
  const sortDevices = (list) => [...list].sort(compareDevicesByAddress);
  function spaceNode(d, s) {
    const devs = sortDevices(d.project.devices.filter((x) => x.space === s.id));
    return {
      key: `space:${s.id}`, label: name(s), ...spaceIcon(s), drop: canHoldDevices(s.type), dragSpace: s.id, dropSpace: childTypesOf(s.type).length > 0,
      ...(canHoldFunctions(s.type) && { dropFunc: true }),
      kids: [...sortSpaces(s.spaces).map((c) => spaceNode(d, c)), ...devs.map(deviceNode), ...(F()?.functionNodes(d, s) ?? [])],
    };
  }
  function treeNodes(d) {
    const devs = d.project.devices;
    const none = sortDevices(devs.filter((x) => !x.space));
    return [
      { key: 'search', label: t('Suchordner'), icon: 'folder', iconCls: 'is-folder', kids: [
        { key: 'noroom', label: t('Keinem Raum zugewiesen'), icon: 'folder', iconCls: 'is-folder', count: none.length, drop: true, kids: none.map(deviceNode) },
      ] },
      { key: 'broot', label: d.project.name ?? '', ...spaceIcon(null), dropSpace: true, kids: sortSpaces(tree(d).spaces).map((s) => spaceNode(d, s)) },
      ...(F() ? [F().tradeRoot(d)] : []),
    ];
  }

  function selOf(key) {
    const [kind, a] = key.split(':');
    if (key === 'broot') return { kind: 'root' };
    if (key === 'noroom' || key === 'bdlreq') return { kind: key };
    if (kind === 'space') return { kind: 'space', space: a };
    return null;
  }
  function keyOf(sel) {
    if (sel.kind === 'root') return 'broot';
    if (sel.kind === 'noroom' || sel.kind === 'bdlreq') return sel.kind;
    if (sel.kind === 'space') return `space:${sel.space}`;
    return null;
  }
  function reveal(d, id) {
    const f = findSpace(tree(d), id);
    for (const s of f?.path ?? []) if (s.id !== id) d.expanded.add(`space:${s.id}`);
  }

  function crumbs(d, dv) {
    const root = { label: d.project.name ?? '', ...spaceIcon(null), hash: hashOf(d.id, { kind: 'root' }) };
    const pathTo = (id) => (findSpace(tree(d), id)?.path ?? []).map((s) => ({ label: name(s), ...spaceIcon(s), hash: hashOf(d.id, { kind: 'space', space: s.id }) }));
    if (dv) return dv.space && spaceOf(d, dv.space) ? [root, ...pathTo(dv.space)]
      : [{ label: t('Keinem Raum zugewiesen'), icon: 'folder', iconCls: 'is-folder', hash: hashOf(d.id, { kind: 'noroom' }) }];
    if (d.sel.kind === 'noroom') return [{ label: t('Keinem Raum zugewiesen'), icon: 'folder', iconCls: 'is-folder', hash: hashOf(d.id, { kind: 'noroom' }) }];
    if (d.sel.kind === 'bdlreq') return [{ label: t('Programmieren notwendig'), icon: 'folder', iconCls: 'is-folder', hash: hashOf(d.id, { kind: 'bdlreq' }) }];
    if (d.sel.kind === 'space') return [root, ...pathTo(d.sel.space)];
    return [root];
  }

  function centerTabs(d) {
    const tabs = [{ key: 'devices', label: t('Geräte'), icon: DEVICE_ICON }];
    const type = d.sel.kind === 'root' ? null : selSpace(d)?.type;
    if (type && canHoldFunctions(type) && F()) tabs.push({ key: 'funcs', label: t('Funktionen'), icon: FUNCTIONS_TAB_ICON });
    if (d.sel.kind === 'root' || (type && childTypesOf(type).some((k) => k !== 'cabinet'))) tabs.push({ key: 'spaces', label: t('Gebäudeteile'), icon: 'office-building-outline' });
    return tabs;
  }
  function spaceRows(d) {
    const list = d.sel.kind === 'root' ? tree(d).spaces : selSpace(d)?.spaces ?? [];
    return list.map((s) => ({ id: s.id, name: name(s), description: s.description ?? '', number: s.number ?? '', ...spaceIcon(s) }));
  }

  function addFor(d) {
    const type = d.sel.kind === 'root' ? null : selSpace(d)?.type;
    if (d.sel.kind !== 'root' && !type) return { kind: 'device', menu: [] };
    const a = addOf(type);
    return {
      kind: a.kind,
      menu: a.menu.map((k) => (k === 'device' ? { kind: 'device', label: t('Geräte'), icon: DEVICE_ICON } : { kind: k, label: plural(k), ...spaceIcon({ type: k }) })),
    };
  }

  function menu(d, n) {
    const rename = { action: 'rename', icon: 'pencil-outline', label: t('Umbenennen') };
    const sel = selOf(n.key);
    if (!sel) return null;
    if (sel.kind === 'bdlreq') return [];
    if (sel.kind === 'noroom') return [{ action: 'add:device', icon: DEVICE_ICON, label: t('Geräte hinzufügen') }];
    const type = sel.kind === 'root' ? null : spaceOf(d, sel.space)?.type;
    if (sel.kind === 'space' && !type) return [];
    const a = addOf(type);
    const adds = a.menu.map((k) => ({ action: `add:${k}`, icon: k === 'device' ? DEVICE_ICON : spaceIcon({ type: k }).icon, label: k === 'device' ? t('Geräte hinzufügen') : addText(k), ...(k === 'room' && { badge: 'menu' }) }));
    if (sel.kind === 'root') return adds;
    const funcs = F()?.addFunctionsItem(type, d);
    return [...adds, ...(funcs ? [funcs] : []), rename, { action: 'remove', icon: 'close', label: t('Löschen') },
      ...(F() ? [{ action: 'props', icon: 'card-text-outline', label: t('Eigenschaften') }] : [])];
  }

  function props(d, tab, onCommit, id = null) {
    if (id) { const s = spaceOf(d, id); return s ? spaceProps(d, s, tab, onCommit) : emptyNote(); }
    if (d.sel.kind === 'noroom') {
      return el('div', 'details', {}, head(t('Keinem Raum zugewiesen'), t('Suchordner')), dsec(t('Geräte ohne Raum'), [[t('Anzahl'), String(devices(d).length)]]));
    }
    if (d.sel.kind === 'bdlreq') {
      return el('div', 'details', {}, head(t('Programmieren notwendig'), t('Suchordner')), dsec(t('Geräte, die noch nicht vollständig programmiert sind'), [[t('Anzahl'), String(devices(d).length)]]));
    }
    if (d.sel.kind === 'root') return emptyNote();
    const s = selSpace(d);
    if (!s) return emptyNote();
    return spaceProps(d, s, tab, onCommit);
  }
  function spaceProps(d, s, tab, onCommit) {
    const st = spaceType(s.type);
    if (tab === 'info') {
      const ids = new Set(subtreeIds(s));
      const deep = d.project.devices.filter((x) => x.space && ids.has(x.space)).length;
      const kind = st ? t(st.label) : s.type;
      const usage = usageLabel(s.usage ?? '');
      return el('div', 'details', {}, head(name(s), kind),
        dsec(st ? kind : t('Ort'), [
          [t('Art'), kind],
          ...(hasUsage(s.type) ? [[t('Nutzung'), s.usage && usage ? t(usage) : usage || '-']] : []),
          [t('Unterorte'), String((s.spaces ?? []).length)],
          [t('Geräte'), String(deep)],
        ]));
    }
    if (tab === 'comment') return renderSettings([{ key: 'comment', label: t('Kommentar'), kind: 'rich', value: s.comment ?? '', readonly }], (key, v) => (readonly ? null : onCommit(s.id, { [key]: v })));
    return renderSettings([
      { key: 'name', label: t('Name'), kind: 'text', value: s.name ?? '' },
      ...(hasUsage(s.type) ? [{ key: 'usage', label: t('Nutzung'), kind: 'select', value: s.usage ?? '', options: usageOptions(d.project, { viewer: readonly, current: s.usage ?? '' }),
        ...usageLock(d.project, s.usage ?? '', { viewer: readonly, current: s.usage ?? '' }) }] : []),
      { key: 'description', label: t('Beschreibung'), kind: 'textarea', value: s.description ?? '' },
      { key: 'number', label: t('Nummer'), kind: 'text', value: s.number ?? '' },
      { key: 'status', label: t('Status'), kind: 'select', value: s.status || COMPLETION_DEFAULT, options: statusOptions() },
      { key: 'line', label: t('Aktuelle Linie'), kind: 'select', value: s.line ?? '', options: lineOptions(d, s) },
    ], (key, v) => onCommit(s.id, { [key]: key === 'line' && !v ? null : v }));
  }

  function lineOptions(d, s) {
    const topo = d.project.topology ?? { areas: [] };
    const label = (ln) => lineLabel(topo, ln, t);
    const parent = findSpace(tree(d), s.id)?.parent;
    const inh = parent ? effectiveLine(tree(d), parent.id) : { line: null };
    const first = inh.line ? t('erbt von „{space}“ ({line})', { space: spaceNameOf(d, inh.from), line: label(inh.line) }) : t('Keine');
    const lines = [];
    for (const a of topo.areas ?? []) {
      lines.push(`${a.address}.0`);
      for (const l of a.lines ?? []) lines.push(`${a.address}.${l.address}`);
    }
    if (s.line && !lines.includes(s.line)) lines.push(s.line);
    return [{ value: '', label: first }, ...lines.map((ln) => ({ value: ln, label: label(ln) }))];
  }
  const head = (title, sub) => el('header', 'details-head', {}, el('h2', '', { text: title }), el('div', 'muted', { text: sub }));

  async function addSpaces(d, type, parent = null) {
    const room = type === 'room';
    const v = await deps.askAdd({ title: addText(type), under: t('unter „{target}“', { target: parent ? spaceNameOf(d, parent) : d.project.name ?? '' }), placeholder: t(spaceType(type)?.defaultName ?? N_('Ort')),
      ...(room && { usages: usageOptions(d.project, { viewer: readonly }) }), rows: [{ name: '', ...(room && { usage: '' }) }] });
    if (!v) return null;
    let last = null;
    let made = 0;
    const total = v.rows.length;
    const first = v.rows[0];
    try {
      await projectOp(api, {
        label: total === 1 && first?.name ? L(UNDO_ADDED, { type: typeLabel(type), name: first.name }) : total === 1 ? L(N_('{type} angelegt'), { type: typeLabel(type) }) : L(UNDO_ADDED_MANY, { n: total }),
        jump: created('space', { view: 'buildings', ...(parent && { parent: stepSel.space(parent) }) }),
      }, async () => {
        for (const r of v.rows) {
          last = await api.projects.buildings.addSpace(d.id, { parent, type, ...(r.name && { name: r.name }), ...(room && r.usage && { usage: r.usage }) });
          made++;
        }
      });
    } catch (e) { setStatus(e.message, e); }
    if (made) {
      try { await refresh(d); } catch (e) { setStatus(e.message, e); }
      if (parent) d.expanded.add(`space:${parent}`);
      if (last) reveal(d, last.id);
      setStatus(made === 1 ? t('{type} „{name}“ angelegt.', { type: typeNoun(type), name: name(last) }) : createdText(type, made));
    }
    return last;
  }

  async function patchSpace(d, id, body) {
    try {
      const s = spaceOf(d, id);
      const key = Object.keys(body)[0];
      const p = { type: s ? typeLabel(s.type) : '', name: s ? name(s) : '' };
      await projectOp(api, {
        label: L(key === 'name' ? UNDO_RENAMED : UNDO_CHANGED, p),
        object: { kind: 'space', id, text: p.name },
        jump: { view: 'buildings', select: stepSel.space(id), focus: { kind: 'prop', key } },
      }, () => api.projects.buildings.updateSpace(d.id, id, body));
      await refresh(d);
      setStatus(t('Gespeichert.'));
    } catch (e) { setStatus(e.message, e); }
    render(d);
  }

  async function renameSpace(d, id) {
    const s = spaceOf(d, id);
    if (!s) return;
    const v = await askForm({ title: t('{type} umbenennen', { type: typeLabel(s.type) }), okLabel: t('Speichern'),
      fields: [{ key: 'name', label: t('Name'), value: name(s), required: true }] });
    if (v) await patchSpace(d, id, { name: v.name });
  }

  async function removeSpace(d, id) {
    const f = findSpace(tree(d), id);
    if (!f) return false;
    const s = f.space;
    const ids = new Set(subtreeIds(s));
    const devs = d.project.devices.filter((x) => x.space && ids.has(x.space)).length;
    const subs = ids.size - 1;
    const p = { type: typeNoun(s.type), name: name(s) };
    const question = subs ? tn(subs, '{type} „{name}“ mit 1 Unterort endgültig löschen?', '{type} „{name}“ mit {n} Unterorten endgültig löschen?', p) : t('{type} „{name}“ endgültig löschen?', p);
    const devText = devs ? tn(devs, '1 Gerät wird keinem Raum mehr zugewiesen (es bleibt im Projekt).', '{n} Geräte werden keinem Raum mehr zugewiesen (sie bleiben im Projekt).') : '';
    const text = devText ? `${question}\n\n${devText}` : question;
    if (!(await ask(text, { title: t('Ort löschen'), kind: 'danger', icon: 'alert-outline', buttons: YES_NO_SAFE }))) return false;
    try {
      await projectOp(api, {
        label: L(UNDO_DELETED, { type: typeLabel(s.type), name: p.name }),
        object: { kind: 'space', id, text: p.name },
        jump: { view: 'buildings', select: stepSel.space(id), ...(f.parent && { parent: stepSel.space(f.parent.id) }) },
      }, () => api.projects.buildings.removeSpace(d.id, id));
      setStatus(t('{type} „{name}“ gelöscht.', p));
    } catch (e) { setStatus(e.message, e); return false; }
    try { await refresh(d); } catch (e) { setStatus(e.message, e); }
    return f.parent ? { kind: 'space', space: f.parent.id } : { kind: 'root' };
  }

  async function moveDevice(d, devIds, spaceId) {
    const devs = [devIds].flat().map((id) => d.project.devices.find((x) => x.id === id))
      .filter((dv) => dv && (dv.space ?? null) !== (spaceId ?? null));
    if (!devs.length) return true;
    let moved = 0;
    let failure = null;
    const joint = devs.length > 1 ? beginOp(api, {
      label: spaceId ? L(UNDO_DEVICES_MOVED, { n: devs.length, space: spaceNameOf(d, spaceId) }) : L(UNDO_DEVICES_UNASSIGNED, { n: devs.length }),
      object: { kind: 'device', id: devs[0].id, text: deviceLabel(devs[0]) },
      jump: { view: 'device', dev: devs[0].id, kind: 'device', tab: 'settings' },
    }) : null;
    try {
      for (const dv of devs) {
        const label = spaceId ? { key: UNDO_SPACE, params: { to: spaceNameOf(d, spaceId) } } : { key: UNDO_SPACE_NONE };
        await wrapUndo(d, dv.id, { label, parts: ['place', 'tunnels'], jump: { kind: 'device', tab: 'settings' }, ...(joint && { joinOp: joint }) }, () => api.projects.devices.update(d.id, dv.id, { space: spaceId ?? null }));
        moved++;
      }
    } catch (e) { failure = e; }
    try { await refresh(d); } catch (e) { failure = failure ?? e; }
    if (failure) {
      setStatus(moved ? t('{n} von {total} Geräten verschoben, dann abgebrochen: {error}', { n: moved, total: devs.length, error: failure.message }) : failure.message, failure);
    } else {
      if (spaceId) { reveal(d, spaceId); d.expanded.add(`space:${spaceId}`); }
      const one = devs.length === 1;
      setStatus(spaceId
        ? (one ? t('Gerät „{device}“ nach „{space}“ verschoben.', { device: deviceLabel(devs[0]), space: spaceNameOf(d, spaceId) })
          : t('{n} Geräte nach „{space}“ verschoben.', { n: devs.length, space: spaceNameOf(d, spaceId) }))
        : (one ? t('Gerät „{device}“ ist keinem Raum mehr zugewiesen.', { device: deviceLabel(devs[0]) })
          : t('{n} Geräte sind keinem Raum mehr zugewiesen.', { n: devs.length })));
    }
    render(d);
    return moved > 0;
  }

  async function moveSpace(d, id, parentId) {
    const f = findSpace(tree(d), id);
    if (!f) return false;
    if ((f.parent?.id ?? null) === (parentId ?? null) || id === parentId) return true;
    let ok = false;
    try {
      await projectOp(api, {
        label: L(UNDO_SPACE_MOVED, { name: name(f.space) }),
        object: { kind: 'space', id, text: name(f.space) },
        jump: { view: 'buildings', select: stepSel.space(id) },
      }, () => api.projects.buildings.updateSpace(d.id, id, { parent: parentId ?? null }));
      await refresh(d);
      if (parentId) { d.expanded.add(`space:${parentId}`); reveal(d, parentId); }
      setStatus(t('„{name}“ verschoben.', { name: name(f.space) }));
      ok = true;
    } catch (e) { setStatus(e.message, e); }
    render(d);
    return ok;
  }

  return {
    devices, treeNodes, selOf, keyOf, reveal, crumbs, centerTabs, spaceRows, addFor, menu, props,
    addSpaces, patchSpace, renameSpace, removeSpace, moveDevice, moveSpace, spaceOf, spaceNameOf,
  };
}

export { SPACE_TYPES };
