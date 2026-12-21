import { randomUUID } from 'node:crypto';
import { N_ } from '../../../shared/core/i18n.js';
import { findSpace, canContain, typeOne, typeIn } from '../../../shared/core/buildings.js';
import { ETS5_SCHEMA } from '../../../shared/core/schema-caps.js';
import { functionTypeMinSchema } from '../../../shared/core/schema-need.js';
import {
  isFunctionType, functionTypeInSchema, functionType, newFunction, findFunction, listFunctions, functionView, canHoldFunctions, findTrade, walkTrades,
  tradeSubtreeIds, ROLE_MAX, DATAPOINT_ROLES,
} from '../../../shared/core/functions.js';
import { allocateGroupAddresses, ALLOCATE_MODES, GA_LEVELS, gaStyleOf, gaSubMax } from '../../../shared/core/group-addresses.js';

export const CREATE_MAX = 255;
const roleNumber = (role) => Number(/^DR-(\d+)$/.exec(role)?.[1] ?? Infinity);

export function createFunctionStore({ readProject, saveProject, newId, isId, gaOf, StoreError, check, deviceChannels = () => null, duplicateDevice = null, discardDeviceFiles = null }) {
  const KEEP = (s) => s;

  function findFunctionOr404(p, id) {
    if (!isId(id)) throw new StoreError(400, 'Ungültige Kennung der Funktion.');
    const found = findFunction(p.buildings, id);
    if (!found) throw new StoreError(404, 'Funktion nicht gefunden.');
    return found;
  }
  function functionSpaceOr4xx(p, id) {
    if (!isId(id)) throw new StoreError(400, 'Ungültige Ortskennung.');
    const found = findSpace(p.buildings, id);
    if (!found) throw new StoreError(404, 'Ort nicht gefunden.');
    if (!canHoldFunctions(found.space.type)) throw new StoreError(400, 'In einem Schaltschrank können keine Funktionen liegen.');
    return found.space;
  }
  function usedIds(p) {
    const ids = new Set();
    const rec = (list) => { for (const s of list ?? []) { ids.add(s.id); for (const f of s.functions ?? []) ids.add(f.id); rec(s.spaces); } };
    rec(p.buildings.spaces);
    return ids;
  }
  const freshId = (ids) => { let id; do id = newId(); while (ids.has(id)); ids.add(id); return id; };

  function titled(prj, p, v) {
    if (!v?.channels?.some((c) => !c.title)) return v;
    const cache = new Map();
    const infoOf = (c) => {
      if (!cache.has(c.device)) { let l = null; try { l = deviceChannels(prj, p, c.device); } catch { } cache.set(c.device, l); }
      return cache.get(c.device)?.find((x) => x.channel === c.channel);
    };
    return { ...v, channels: v.channels.map((c) => { const t = c.title ? null : infoOf(c)?.title; return t ? { ...c, title: t } : c; }) };
  }
  const view = (prj, p, id) => titled(prj, p, functionView(p.buildings, id));

  function listProjectFunctions(prj) { const p = readProject(prj); return listFunctions(p.buildings).map((v) => titled(prj, p, v)); }
  function getFunction(prj, id) {
    const p = readProject(prj);
    findFunctionOr404(p, id);
    return view(prj, p, id);
  }

  function allocate(p, count, opts, t) {
    if (gaStyleOf(p.groupAddresses) === 'Free') throw new StoreError(409, 'In der freien Gruppenadressansicht werden Gruppenadressen nicht automatisch angelegt.');
    const r = allocateGroupAddresses(p.groupAddresses, count, { ...opts, newId, t });
    if (r.error) throw new StoreError(r.error.code === 'full' ? 409 : 404, r.error.text, {}, r.error.params ?? undefined);
    return r.created;
  }

  function addFunction(prj, space, { type, name, number, description, comment, status, groupAddresses } = {}, { t = KEEP } = {}) {
    const p = readProject(prj);
    const sp = functionSpaceOr4xx(p, space);
    if (!isFunctionType(type)) throw new StoreError(400, 'Ungültiger Funktionstyp.');
    if (p.etsSchema !== undefined && !functionTypeInSchema(type, p.etsSchema)) {
      const need = functionTypeMinSchema(type);
      if (p.etsSchema <= ETS5_SCHEMA || need === null) throw new StoreError(409, N_('Diesen Funktionstyp gibt es nur in ETS6-Projekten. Projekt auf ETS6 anheben, um ihn zu verwenden.'), { code: 'functionTypeSchema' });
      throw new StoreError(409, N_('Diesen Funktionstyp gibt es erst ab Schema {schema}. Projekt mit „Schema anheben …“ anheben, um ihn zu verwenden.'), { code: 'functionTypeSchema' }, { schema: need });
    }
    if (groupAddresses !== undefined && typeof groupAddresses !== 'boolean') throw new StoreError(400, 'groupAddresses muss ja oder nein sein.');
    const n = typeof name === 'string' && !name.trim() ? undefined : check.name(name, false);
    const f = { number: check.number(number), description: check.text(description), comment: check.comment(comment), status: check.status(status) };
    const func = newFunction(freshId(usedIds(p)), type, { name: n ?? t(functionType(type).label) });
    for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== '') func[k] = v;
    let created = null;
    if (groupAddresses) {
      const points = [...functionType(type).points].sort((a, b) => roleNumber(a.role) - roleNumber(b.role));
      created = allocate(p, points.length, { names: points.map((x) => t(x.label)), dpts: points.map((x) => x.dpt) }, t);
      func.groupAddresses = created.map((c, i) => ({ ga: c.node.id, role: DATAPOINT_ROLES[points[i].role][0] }));
    }
    (sp.functions ??= []).push(func);
    saveProject(p);
    const fv = view(prj, p, func.id);
    return created ? { ...fv, createdGroupAddresses: created.map((c) => c.node.id) } : fv;
  }

  function updateFunction(prj, id, { type, name, number, description, comment, status, space, index } = {}) {
    const p = readProject(prj);
    const found = findFunctionOr404(p, id);
    const { func } = found;
    if (type !== undefined && type !== func.type) throw new StoreError(400, 'Der Typ einer Funktion kann nicht geändert werden.');
    const f = { name: check.name(name, false), number: check.number(number), description: check.text(description), comment: check.comment(comment), status: check.status(status) };
    const target = space === undefined ? found.space : functionSpaceOr4xx(p, space);
    const from = found.space.functions;
    const to = (target.functions ??= []);
    const at = check.index(index, to === from ? to.length - 1 : to.length);
    if (to !== from || at !== undefined) {
      from.splice(from.indexOf(func), 1);
      to.splice(at ?? to.length, 0, func);
    }
    for (const [k, v] of Object.entries(f)) if (v !== undefined) func[k] = v;
    saveProject(p);
    return view(prj, p, id);
  }

  function removeFunction(prj, id) {
    const p = readProject(prj);
    const { space, index } = findFunctionOr404(p, id);
    space.functions.splice(index, 1);
    saveProject(p);
    return { removed: id };
  }

  function addFunctionGroupAddress(prj, id, { ga, role, name, create } = {}, { t = KEEP } = {}) {
    if (create !== undefined) {
      if (ga !== undefined || role !== undefined || name !== undefined) throw new StoreError(400, 'Entweder eine vorhandene Gruppenadresse zuordnen oder neue anlegen.');
      return createGroupAddresses(prj, id, create, { t });
    }
    const p = readProject(prj);
    const { func } = findFunctionOr404(p, id);
    if (!isId(ga)) throw new StoreError(400, 'Ungültige Kennung der Gruppenadresse.');
    const g = gaOf(p.groupAddresses, ga);
    if (!g) throw new StoreError(404, 'Gruppenadresse nicht gefunden.');
    if (g.level !== 'ga') throw new StoreError(400, 'Nur Gruppenadressen (nicht Haupt- oder Mittelgruppen) können einer Funktion zugeordnet werden.');
    const r = { ga };
    if (role !== undefined && role !== null && role !== '') r.role = checkRefText(role, N_('Ungültige Rolle.'));
    if (name !== undefined && name !== null && name !== '') r.name = checkRefText(name, N_('Ungültiger Name.'));
    if (func.groupAddresses.some((x) => x.ga === ga)) throw new StoreError(409, 'Die Gruppenadresse ist der Funktion schon zugeordnet.');
    func.groupAddresses.push(r);
    saveProject(p);
    return view(prj, p, id);
  }
  function checkRefText(v, text) {
    if (typeof v !== 'string' || v.length > ROLE_MAX || /[\u0000-\u001F]/.test(v)) throw new StoreError(400, text);
    return v;
  }

  function createGroupAddresses(prj, id, create, { t = KEEP } = {}) {
    const p = readProject(prj);
    const { func } = findFunctionOr404(p, id);
    if (!create || typeof create !== 'object' || Array.isArray(create)) throw new StoreError(400, 'Ungültige Angaben zum Anlegen der Gruppenadressen.');
    const { names, mode = 'fill', start } = create;
    if (!Array.isArray(names) || !names.length || names.length > CREATE_MAX || names.some((x) => typeof x !== 'string')) {
      throw new StoreError(400, 'Es werden 1 bis {max} Namen für die neuen Gruppenadressen erwartet.', {}, { max: CREATE_MAX });
    }
    const list = names.map((x) => (x.trim() ? check.name(x, false) : t(GA_LEVELS.ga.defaultName)));
    if (!ALLOCATE_MODES.includes(mode)) throw new StoreError(400, 'Ungültige Art der Adressvergabe (erlaubt: {allowed}).', {}, { allowed: ALLOCATE_MODES.join(', ') });
    if (start !== undefined && (!Number.isInteger(start) || start < 0 || start > gaSubMax(p.groupAddresses))) {
      throw new StoreError(400, 'Ungültige Startadresse (0–{max}).', {}, { max: gaSubMax(p.groupAddresses) });
    }
    const first = func.groupAddresses.map((r) => gaOf(p.groupAddresses, r.ga)).find((g) => g?.level === 'ga');
    const created = allocate(p, list.length, { middle: first ? (first.middle ?? first.main).id : null, mode, start: start ?? 0, names: list }, t);
    for (const c of created) func.groupAddresses.push({ ga: c.node.id, role: randomUUID() });
    saveProject(p);
    return { ...view(prj, p, id), createdGroupAddresses: created.map((c) => c.node.id) };
  }

  function removeFunctionGroupAddress(prj, id, ga) {
    const p = readProject(prj);
    const { func } = findFunctionOr404(p, id);
    if (!isId(ga)) throw new StoreError(400, 'Ungültige Kennung der Gruppenadresse.');
    const i = func.groupAddresses.findIndex((x) => x.ga === ga);
    if (i < 0) throw new StoreError(404, 'Die Gruppenadresse ist der Funktion nicht zugeordnet.');
    func.groupAddresses.splice(i, 1);
    saveProject(p);
    return view(prj, p, id);
  }

  function addFunctionChannel(prj, id, { device, channel } = {}) {
    const p = readProject(prj);
    const { func } = findFunctionOr404(p, id);
    findDeviceOr404(p, device);
    if (typeof channel !== 'string' || !channel || channel.length > ROLE_MAX || /[\u0000-\u001F]/.test(channel)) throw new StoreError(400, 'Ungültiger Kanal.');
    const list = deviceChannels(prj, p, device);
    if (!list) throw new StoreError(409, 'Die Applikation des Geräts ist nicht lesbar.');
    const info = list.find((c) => c.channel === channel);
    if (!info) throw new StoreError(404, 'Kanal nicht gefunden.');
    if ((func.channels ?? []).some((c) => c.device === device && c.channel === channel)) throw new StoreError(409, 'Die Funktion ist mit diesem Kanal schon verbunden.');
    (func.channels ??= []).push({ device, channel, ...(info.title && { title: info.title }) });
    saveProject(p);
    return view(prj, p, id);
  }
  function removeFunctionChannel(prj, id, device, channel) {
    const p = readProject(prj);
    const { func } = findFunctionOr404(p, id);
    if (!isId(device)) throw new StoreError(400, 'Ungültige Gerätekennung.');
    const i = (func.channels ?? []).findIndex((c) => c.device === device && c.channel === channel);
    if (i < 0) throw new StoreError(404, 'Die Funktion ist mit diesem Kanal nicht verbunden.');
    func.channels.splice(i, 1);
    saveProject(p);
    return view(prj, p, id);
  }

  function findTradeOr404(p, id) {
    if (!isId(id)) throw new StoreError(400, 'Ungültige Kennung des Gewerks.');
    const found = findTrade(p.trades, id);
    if (!found) throw new StoreError(404, 'Gewerk nicht gefunden.');
    return found;
  }
  const tradeChildren = (p, parent) => (parent ? parent.trades : p.trades.trades);
  function findDeviceOr404(p, dev) {
    if (!isId(dev)) throw new StoreError(400, 'Ungültige Gerätekennung.');
    const d = p.devices.find((x) => x.id === dev);
    if (!d) throw new StoreError(404, 'Gerät nicht gefunden.');
    return d;
  }

  function getTrades(prj) { return readProject(prj).trades; }
  function getTrade(prj, id) { return findTradeOr404(readProject(prj), id).trade; }

  function addTrade(prj, { parent = null, name, number, description, comment, status } = {}, { t = KEEP } = {}) {
    const p = readProject(prj);
    const par = parent === null || parent === '' ? null : findTradeOr404(p, parent).trade;
    const n = typeof name === 'string' && !name.trim() ? undefined : check.name(name, false);
    const f = { number: check.number(number), description: check.text(description), comment: check.comment(comment), status: check.status(status) };
    const ids = new Set();
    walkTrades(p.trades, (x) => ids.add(x.id));
    const trade = { id: freshId(ids), name: n ?? t(N_('Neues Gewerk')), number: '', description: '', trades: [], devices: [] };
    for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== '') trade[k] = v;
    tradeChildren(p, par).push(trade);
    saveProject(p);
    return trade;
  }

  function updateTrade(prj, id, { name, number, description, comment, status, parent, index } = {}) {
    const p = readProject(prj);
    const found = findTradeOr404(p, id);
    const { trade } = found;
    const f = { name: check.name(name, false), number: check.number(number), description: check.text(description), comment: check.comment(comment), status: check.status(status) };
    let target = found.parent;
    if (parent !== undefined) {
      target = parent === null || parent === '' ? null : findTradeOr404(p, parent).trade;
      if (target && tradeSubtreeIds(trade).includes(target.id)) throw new StoreError(400, 'Ein Gewerk kann nicht in sich selbst oder eines seiner Unter-Gewerke verschoben werden.');
    }
    const from = tradeChildren(p, found.parent);
    const to = tradeChildren(p, target);
    const at = check.index(index, to === from ? to.length - 1 : to.length);
    if (to !== from || at !== undefined) {
      from.splice(from.indexOf(trade), 1);
      to.splice(at ?? to.length, 0, trade);
    }
    for (const [k, v] of Object.entries(f)) if (v !== undefined) trade[k] = v;
    saveProject(p);
    return trade;
  }

  function removeTrade(prj, id) {
    const p = readProject(prj);
    const { trade, parent } = findTradeOr404(p, id);
    const list = tradeChildren(p, parent);
    const removed = tradeSubtreeIds(trade);
    const devices = [];
    walkTrades({ trades: [trade] }, (x) => devices.push(...x.devices));
    list.splice(list.indexOf(trade), 1);
    saveProject(p);
    return { removed, devices };
  }

  function setDeviceTrade(prj, id, dev) {
    const p = readProject(prj);
    const { trade } = findTradeOr404(p, id);
    findDeviceOr404(p, dev);
    if (!trade.devices.includes(dev)) {
      walkTrades(p.trades, (x) => { if (x.devices.includes(dev)) x.devices = x.devices.filter((d) => d !== dev); });
      trade.devices.push(dev);
      saveProject(p);
    }
    return trade;
  }
  function removeDeviceTrade(prj, id, dev) {
    const p = readProject(prj);
    const { trade } = findTradeOr404(p, id);
    if (!isId(dev)) throw new StoreError(400, 'Ungültige Gerätekennung.');
    if (!trade.devices.includes(dev)) throw new StoreError(404, 'Das Gerät liegt nicht in diesem Gewerk.');
    trade.devices = trade.devices.filter((d) => d !== dev);
    saveProject(p);
    return trade;
  }

  function cloneFunction(f, { links, devMap, fresh }) {
    const { ets: _e, groupAddresses, channels, ...rest } = f;
    const c = structuredClone(rest);
    c.id = fresh();
    c.groupAddresses = links ? (groupAddresses ?? []).map(({ ets: _x, ...g }) => structuredClone(g)) : [];
    if (links && channels?.length) c.channels = channels.map(({ ets: _x, ...ch }) => ({ ...structuredClone(ch), device: devMap?.get(ch.device) ?? ch.device }));
    return c;
  }
  const flag = (v) => { if (v !== undefined && typeof v !== 'boolean') throw new StoreError(400, 'links muss ja oder nein sein.'); return v === true; };
  const spaceHit = (p, id) => {
    if (!isId(id)) throw new StoreError(400, 'Ungültige Ortskennung.');
    const f = findSpace(p.buildings, id);
    if (!f) throw new StoreError(404, 'Ort nicht gefunden.');
    return f;
  };

  function copyFunction(prj, id, { space, links } = {}) {
    const lk = flag(links);
    const p = readProject(prj);
    const found = findFunctionOr404(p, id);
    const sp = functionSpaceOr4xx(p, space === undefined ? found.space.id : space);
    const used = usedIds(p);
    const copy = cloneFunction(found.func, { links: lk, devMap: null, fresh: () => freshId(used) });
    sp.functions ??= [];
    const at = sp === found.space ? sp.functions.indexOf(found.func) : -1;
    if (at >= 0) sp.functions.splice(at + 1, 0, copy); else sp.functions.push(copy);
    saveProject(p);
    return view(prj, p, copy.id);
  }

  function copySpace(prj, id, { parent, links } = {}) {
    const lk = flag(links);
    const p = readProject(prj);
    const found = spaceHit(p, id);
    const par = parent === undefined ? found.parent : parent === null || parent === '' ? null : spaceHit(p, parent).space;
    if (!canContain(par?.type ?? null, found.space.type)) throw new StoreError(400, '{what} kann nicht in {where} liegen.', {}, { what: (t) => typeOne(found.space.type, t), where: (t) => typeIn(par?.type ?? null, t) });
    const used = usedIds(p);
    const map = new Map();
    const build = (s) => {
      const { spaces, functions: _f, ets: _e, ...rest } = s;
      const c = structuredClone(rest);
      c.id = freshId(used);
      c.spaces = (spaces ?? []).map(build);
      map.set(s.id, c);
      return c;
    };
    const idsBefore = new Set(used);
    const root = build(found.space);
    (par ? par.spaces : p.buildings.spaces).push(root);
    saveProject(p);
    const q0 = readProject(prj);
    if (!findSpace(q0.buildings, root.id)) {
      const dropNew = (list) => { for (let i = list.length - 1; i >= 0; i--) { if (idsBefore.has(list[i].id)) dropNew(list[i].spaces ?? []); else list.splice(i, 1); } };
      dropNew(q0.buildings.spaces);
      saveProject(q0);
      throw new StoreError(409, 'Der Ort konnte nicht kopiert werden: das Speichern der Kopie wurde nicht vollständig abgeschlossen. Die Kopie wurde entfernt.', { code: 'copyIncomplete' });
    }
    const made = [];
    try {
      const devMap = new Map();
      const q = readProject(prj);
      for (const d of q.devices.filter((x) => x.space !== undefined && map.has(x.space))) {
        const c = duplicateDevice(prj, d.id, { space: map.get(d.space).id, links: lk, project: q });
        made.push(c.id); devMap.set(d.id, c.id);
      }
      const used2 = usedIds(q);
      for (const [oldId, c] of map) {
        const src = findSpace(p.buildings, oldId).space;
        const dst = findSpace(q.buildings, c.id).space;
        if (src.functions) dst.functions = src.functions.map((f) => cloneFunction(f, { links: lk, devMap, fresh: () => freshId(used2) }));
      }
      saveProject(q);
      return { space: findSpace(q.buildings, root.id).space, devices: made.map((id) => q[Symbol.for('openknx.renamedIds')]?.get(id) ?? id) };
    } catch (e) {
      for (const dev of made.reverse()) { try { discardDeviceFiles(prj, dev); } catch { } }
      const q = readProject(prj);
      const hit = findSpace(q.buildings, root.id);
      if (hit) { const list = hit.parent ? hit.parent.spaces : q.buildings.spaces; list.splice(list.indexOf(hit.space), 1); saveProject(q); }
      throw e;
    }
  }

  function copyTrade(prj, id, { parent, links } = {}) {
    flag(links);
    const p = readProject(prj);
    const found = findTradeOr404(p, id);
    const par = parent === undefined ? found.parent : parent === null || parent === '' ? null : findTradeOr404(p, parent).trade;
    const ids = new Set();
    walkTrades(p.trades, (x) => ids.add(x.id));
    const build = (tr) => {
      const { trades, devices: _d, ets: _e, ...rest } = tr;
      const c = structuredClone(rest);
      c.id = freshId(ids);
      c.devices = [];
      c.trades = (trades ?? []).map(build);
      return c;
    };
    const root = build(found.trade);
    tradeChildren(p, par).push(root);
    saveProject(p);
    return { trade: root, devices: [] };
  }

  return {
    copyFunction, copySpace, copyTrade,
    listFunctions: listProjectFunctions, getFunction, addFunction, updateFunction, removeFunction, addFunctionGroupAddress, removeFunctionGroupAddress,
    addFunctionChannel, removeFunctionChannel,
    getTrades, getTrade, addTrade, updateTrade, removeTrade, setDeviceTrade, removeDeviceTrade,
  };
}
