import { el } from './dom.js';
import { isFolderSel } from './project-search-folders.js';
import { hasChildren, mediaOptionsFor, mediumOf, parentOfLine } from '../core/topology-media.js';
import { lineDefaultName, ownLineName, findArea, findLine, findSegment, devicesInArea, deviceLine, segmentLabel, ownSegmentName, segmentDefaultName } from '../core/topology.js';
import { LINE_LABELS, withLocalDate, coverPreview } from './project-props.js';
import { tagChips } from './project-tags.js';
import { COMPLETION_STATUS, COMPLETION_DEFAULT, PROJECT_TYPES, PROJECT_TYPE_DEFAULT, countsOfRow, projectCounts, serialMask } from '../core/project-info.js';
import { formatDoa, isValidDoa, newDoa, newUniqueDoa, parseDoa, secureRng, takenDoas } from '../core/rf-domain.js';
import { ets6Only, secureLock } from './schema-lock.js';
import { PROJECT_NAME_MAX } from '../core/schema-caps.js';
import { dlist, dsec, emptyNote } from './props-panel.js';
import { catalogInfo, detailSection } from './catalog-details.js';
import { etsVersion } from '../core/format.js';
import { ipTabVisible, IP_MULTICAST_DEFAULT } from '../core/ip-config.js';
import { backboneSecurityOf } from '../core/backbone-security.js';
import { LATENCY_CHOICES, latencyChoiceOfProject } from '../core/backbone-latency.js';
import { createBackboneConnection } from './backbone-connection.js';
import { N_ } from '../core/i18n.js';
import { busCurrentSum } from '../core/bus-current.js';
import { shownItem } from '../core/meta.js';
import { t, tn, pt, locale } from './i18n.js';
import { resolveObjectPath, objectPathFor } from '../core/todo-path.js';
import { insertTodos, moveAccomplishedTodo } from '../core/todo-edit.js';
import { BUILDING_SELS, fmtDate, lineKind, rootOf, topoLabel } from './project-kit.js';
import { projectOp, stepLabel as L, created } from './project-step.js';

const fmtDay = (iso) => (iso ? new Date(iso).toLocaleDateString(locale()) : '');
const devicesText = (n) => tn(n, '1 Gerät', '{n} Geräten');
const kindText = (k) => (k === 'backbone' ? t('Backbone') : k !== 'area' ? t('Linie') : pt('Topologie', 'Bereich'));
const mediumOptions = (kind, parent, x) => mediaOptionsFor(kind, parent, mediumOf(x), { withChildren: hasChildren(x) }).map((m) => ({ value: m, label: m === 'PL' ? 'PL110' : m }));
const isLegacyMedium = (x) => !['TP', 'IP', 'RF'].includes(String(mediumOf(x) ?? 'TP').toUpperCase());
const BACKBONE_SECURITY_OPTIONS = [{ value: 'auto', label: N_('Automatisch') }, { value: 'on', label: N_('Erzwungen an') }, { value: 'off', label: N_('Erzwungen aus') }];

const STEP_TODO_CREATED = N_('Aufgabe angelegt');
const STEP_TODO_DUPLICATED = N_('Aufgabe dupliziert');
const STEP_TODO_CHANGED = N_('Aufgabe geändert');
const STEP_TODO_STATUS = N_('Status der Aufgabe geändert');
const STEP_TODO_REF = N_('Objektverweis der Aufgabe geändert');
const STEP_TODO_DELETED = N_('Aufgabe gelöscht');
const STEP_TODO_DONE_REMOVED = N_('Erledigte Aufgaben entfernt');
const STEP_TODOS_DELETED = N_('Aufgaben gelöscht');
const STEP_TODOS_STATUS = N_('Status der Aufgaben geändert');

export function createProjectPropsTabs(sh) {
  const { ctx, api, linkDrag, P, RO, setStatus } = sh;
  const { B, devicesOf, entryOf, F, G, inGroups, itemOf, SF } = sh;
  const { act, nav } = sh;
  const { centerOf, renderWindow, selectedDevice, selectedLine } = sh;
  const { entryRows } = sh;
  const { charsetField, coverField, coverTagOf, hasTags, patchProject, schemaLine, tagsField } = sh;
  const { lowerDevOf, withState } = sh;
  const { changeGaStyle } = sh;
  const { commitLine, commitBackbone, commitSegment } = sh;
  const comForm = (...a) => sh.comForm(...a);
  const comSelected = (...a) => sh.comSelected(...a);
  const deviceComments = (...a) => sh.deviceComments(...a);
  const deviceInfo = (...a) => sh.deviceInfo(...a);
  const deviceIp = (...a) => sh.deviceIp(...a);
  const deviceSettings = (...a) => sh.deviceSettings(...a);
  const tunnelComment = (...a) => sh.tunnelComment(...a);
  const tunnelSettings = (...a) => sh.tunnelSettings(...a);
  const tunnelTarget = (...a) => sh.tunnelTarget(...a);

  const TAB_SETTINGS = () => ['settings', 'cog-outline', t('Einstellungen')];
  const TAB_INFO = () => ['info', 'information-outline', t('Info')];
  const TAB_IP = () => ['ip', 'ip-network-outline', t('IP')];
  const TAB_COMMENT = () => ['comment', 'comment-outline', t('Kommentar')];
  const withComment = (tabs) => [...tabs.slice(0, -1), TAB_COMMENT(), tabs[tabs.length - 1]];

  function propsDevice() {
    const root = P.data.get(P.active);
    if (!root?.project) return null;
    const d = act(root);
    if (d !== root) {
      const id = lowerDevOf(root);
      const dv = id ? root.project.devices.find((x) => x.id === id) : null;
      return dv ? { d: root, dv } : null;
    }
    if (ctx.view === 'device') {
      const dv = ctx.S?.prj ? d.project.devices.find((x) => x.id === ctx.S.dev) : null;
      return dv ? { d, dv } : null;
    }
    if (d.panel === 'products' || (d.panel === 'catalog' && d.entrySel)) return null;
    const dv = selectedDevice(d);
    return dv ? { d, dv } : null;
  }
  function withIp(tabs) {
    if (!tabs) return tabs;
    const x = propsDevice();
    if (!x || !ipTabVisible(x.dv, itemOf(entryOf(x.d, x.dv), x.dv)?.product)) return tabs;
    const settings = tabs.findIndex(([k]) => k === 'settings');
    const at = settings + 1;
    return [...tabs.slice(0, at), TAB_IP(), ...tabs.slice(at)];
  }
  function projectTodos() {
    const d = P.data.get(P.active);
    const inPrj = !!d && (ctx.view === 'project' || (ctx.view === 'device' && !!ctx.S?.prj));
    if (!inPrj || !Array.isArray(d.project?.todos)) return null;
    return todoApiOf(d);
  }
  function openTodoTarget(d, todo, from) {
    const r = todo?.objectPath ? resolveObjectPath(todo.objectPath, d.project) : null;
    if (!r?.ok) { setStatus(t('Objekt nicht gefunden.'), 'hint'); return false; }
    const sel = r.kind === 'space' ? { kind: 'space', space: r.target.space.id }
      : r.kind === 'ga' || r.kind === 'gaRange' ? { kind: 'ga', ga: r.target.node.id }
        : { kind: 'dev', dev: r.target.device.id };
    const panes = d.lowerOpen ? [d, d.lower] : [d];
    nav(from && panes.includes(from) ? from : d, sel);
    return true;
  }
  function todoApiOf(d) {
    const id = d.id;
    const fail = (e, quiet = false) => {
      if (quiet && P.data.get(id) !== d) { console.warn(e); return null; }
      setStatus(e.message, e);
      return null;
    };
    const changed = () => { ctx.renderProps(); sh.advancedChanged?.(id); };
    const drafts = (d.todoDrafts ??= new Set());
    const upd = async (todoId, patch, { quiet = false } = {}) => {
      try {
        const i0 = d.project.todos.findIndex((x) => x.id === todoId);
        const wasOpen = i0 >= 0 && d.project.todos[i0].status !== 'Accomplished';
        const key = Object.keys(patch)[0];
        const todo = await projectOp(api, {
          label: L(key === 'status' ? STEP_TODO_STATUS : key === 'objectPath' ? STEP_TODO_REF : STEP_TODO_CHANGED),
          object: { kind: 'todo', id: todoId, text: d.project.todos[i0]?.description ?? '' },
        }, () => api.projects.todos.update(id, todoId, patch));
        const i = d.project.todos.findIndex((x) => x.id === todoId);
        if (i >= 0) d.project.todos[i] = todo;
        if (wasOpen && todo.status === 'Accomplished') moveAccomplishedTodo(d.project.todos, todoId);
        changed();
        return todo;
      } catch (e) { return fail(e, quiet); }
    };
    const out = {
      id,
      ...(sh.frozen(d) && { readonly: true }),
      todos: d.project.todos,
      openCount: () => d.project.todos.filter((x) => x.status !== 'Accomplished' && !drafts.has(x.id)).length,
      draft: (todoId, on) => {
        if (on === drafts.has(todoId)) return;
        if (on) drafts.add(todoId); else drafts.delete(todoId);
        queueMicrotask(changed);
      },
      refOf: (todo) => {
        if (!todo.objectPath) return null;
        const r = resolveObjectPath(todo.objectPath, d.project);
        return r.ok ? { label: r.label, kind: r.kind } : { label: t('Unbekannt verknüpft'), kind: 'unknown', raw: todo.objectPath };
      },
      open: (todo, from) => openTodoTarget(d, todo, from),
      linkDrag,
      canRef: objectPathFor(d.project, { kind: 'space', id: 'x' }) !== null,
      setRef: (todoId, ref) => {
        const path = objectPathFor(d.project, ref);
        if (!path) { setStatus(t('Dieses Objekt ist noch nicht im ETS-Projekt (keine ETS-Kennung).'), 'hint'); return null; }
        return upd(todoId, { objectPath: path });
      },
      clearRef: (todoId) => upd(todoId, { objectPath: null }),
      noRef: () => setStatus(t('Dieses Objekt ist noch nicht im ETS-Projekt (keine ETS-Kennung).'), 'hint'),
      create: async (description) => {
        try {
          const todo = await projectOp(api, { label: L(STEP_TODO_CREATED), jump: created('todo', { view: 'advanced', page: 'tasks' }) }, () => api.projects.todos.create(id, { description }));
          d.project.todos.push(todo);
          changed();
          return todo;
        } catch (e) { return fail(e); }
      },
      duplicate: async (todoId) => {
        const src = d.project.todos.find((x) => x.id === todoId);
        if (!src) return null;
        try {
          const todo = await projectOp(api, { label: L(STEP_TODO_DUPLICATED), jump: created('todo', { view: 'advanced', page: 'tasks' }) }, () => api.projects.todos.create(id, { description: src.description, after: todoId }));
          const i = d.project.todos.findIndex((x) => x.id === todoId);
          d.project.todos.splice(i < 0 ? d.project.todos.length : i + 1, 0, todo);
          changed();
          return todo;
        } catch (e) { return fail(e); }
      },
      update: upd,
      remove: async (todoId, { draft = false, quiet = false } = {}) => {
        const index = d.project.todos.findIndex((x) => x.id === todoId);
        const old = index >= 0 ? { ...d.project.todos[index] } : null;
        try {
          await projectOp(api, { label: L(STEP_TODO_DELETED), object: { kind: 'todo', id: todoId, text: old?.description ?? '' } }, () => api.projects.todos.remove(id, todoId));
          d.project.todos.splice(0, d.project.todos.length, ...d.project.todos.filter((x) => x.id !== todoId));
          changed();
          if (old && !draft) ctx.deviceUndo?.recordTodos?.(id, { label: { key: N_('Aufgabe gelöscht') }, items: [{ todo: old, index }] });
          return true;
        } catch (e) { return fail(e, quiet); }
      },
      removeDone: async () => {
        const items = [];
        d.project.todos.forEach((x, index) => { if (x.status === 'Accomplished') items.push({ todo: { ...x }, index }); });
        const gone = [];
        let error = null;
        try {
          await projectOp(api, { label: L(STEP_TODO_DONE_REMOVED), object: items[0] && { kind: 'todo', id: items[0].todo.id, text: items[0].todo.description ?? '' } }, async () => { for (const it of items) { await api.projects.todos.remove(id, it.todo.id); gone.push(it); } });
        } catch (e) { error = e; }
        if (gone.length) {
          const ids = new Set(gone.map((it) => it.todo.id));
          d.project.todos.splice(0, d.project.todos.length, ...d.project.todos.filter((x) => !ids.has(x.id)));
          changed();
          ctx.deviceUndo?.recordTodos?.(id, { label: { key: N_('Erledigte Aufgaben entfernt') }, items: gone });
        }
        if (error) return fail(error);
        return gone.length ? true : null;
      },
      removeSet: async (ids) => {
        if (ids.length === 1) return (await out.remove(ids[0])) ? true : null;
        const items = [];
        d.project.todos.forEach((x, index) => { if (ids.includes(x.id)) items.push({ todo: { ...x }, index }); });
        if (!items.length) return null;
        const gone = [];
        let error = null;
        try {
          await projectOp(api, { label: L(STEP_TODOS_DELETED), object: { kind: 'todo', id: items[0].todo.id, text: items[0].todo.description ?? '' } }, async () => { for (const it of items) { await api.projects.todos.remove(id, it.todo.id); gone.push(it); } });
        } catch (e) { error = e; }
        if (gone.length) {
          const goneIds = new Set(gone.map((it) => it.todo.id));
          d.project.todos.splice(0, d.project.todos.length, ...d.project.todos.filter((x) => !goneIds.has(x.id)));
          changed();
          ctx.deviceUndo?.recordTodos?.(id, { label: { key: N_('Aufgaben gelöscht') }, items: gone });
        }
        if (error) return fail(error);
        return true;
      },
      setStatusSet: async (ids, status) => {
        const list = ids.map((x) => d.project.todos.find((y) => y.id === x)).filter((x) => x && x.status !== status);
        if (list.length < 2) return list.length ? upd(list[0].id, { status }) : null;
        const done = [];
        let error = null;
        try {
          await projectOp(api, { label: L(STEP_TODOS_STATUS), object: { kind: 'todo', id: list[0].id, text: list[0].description ?? '' } }, async () => {
            for (const todo of list) done.push({ wasOpen: todo.status !== 'Accomplished', todo: await api.projects.todos.update(id, todo.id, { status }) });
          });
        } catch (e) { error = e; }
        for (const { wasOpen, todo } of done) {
          const i = d.project.todos.findIndex((x) => x.id === todo.id);
          if (i >= 0) d.project.todos[i] = todo;
          if (wasOpen && todo.status === 'Accomplished') moveAccomplishedTodo(d.project.todos, todo.id);
        }
        if (done.length) changed();
        if (error) return fail(error);
        return true;
      },
      tab: () => d.todoTab ?? 'open',
      setTab: (tab) => { d.todoTab = tab; },
      restore: async (items) => {
        try {
          await api.projects.todos.restore(id, items);
          insertTodos(d.project.todos, items.map((it) => ({ ...it, todo: { ...it.todo } })));
          changed();
          return true;
        } catch (e) { return fail(e); }
      },
      removeMany: async (ids) => {
        const gone = [];
        let error = null;
        try {
          for (const todoId of ids) {
            const index = d.project.todos.findIndex((x) => x.id === todoId);
            const old = index >= 0 ? { ...d.project.todos[index] } : null;
            await api.projects.todos.remove(id, todoId);
            if (old) gone.push({ todo: old, index });
          }
        } catch (e) { error = e; }
        const goneIds = new Set(gone.map((it) => it.todo.id));
        if (goneIds.size) { d.project.todos.splice(0, d.project.todos.length, ...d.project.todos.filter((x) => !goneIds.has(x.id))); changed(); }
        if (!error) return true;
        if (gone.length) {
          const back = [...gone].sort((x, y) => x.index - y.index);
          try {
            await api.projects.todos.restore(id, back);
            insertTodos(d.project.todos, back);
            changed();
          } catch { }
        }
        return fail(error);
      },
    };
    return out;
  }
  function todoUndoApi(prj) {
    const d = P.data.get(prj);
    if (!d || !Array.isArray(d.project?.todos)) return null;
    const a = todoApiOf(d);
    return { list: () => d.project.todos, restore: a.restore, removeIds: a.removeMany };
  }
  function rootSelected() {
    const cur = P.data.get(P.active);
    if (!cur?.project || !activeShowsView(cur) || tunnelTarget()) return false;
    const d = act(cur);
    if (!['buildings', 'topology', 'groups', 'advanced'].includes(d.panel) || d.sel.kind !== 'root') return false;
    if (selectedDevice(d) || selectedLine(d) || functionTarget2(d)) return false;
    if (centerOf(d) === 'spaces' && d.spaceSel) return false;
    if (inGroups(d) && centerOf(d) === 'gas' && d.gaSel) return false;
    return d.panel;
  }
  function gaMultiIds(d) {
    if (!inGroups(d)) return null;
    if (centerOf(d) === 'gas' && d.gaSel) {
      const m = Object.hasOwn(d, 'gaMarks') && Array.isArray(d.gaMarks) ? d.gaMarks.filter((id) => G.find(d, id)) : [];
      return m.length > 1 && m.includes(d.gaSel) ? m : null;
    }
    const tm = d.sel.kind === 'ga' ? sh.treeMarkedGaTree?.(d) : null;
    return tm?.length > 1 ? tm : null;
  }
  function attachmentPane() {
    const cur = P.data.get(P.active);
    if (!cur?.project || !activeShowsView(cur)) return null;
    const d = act(cur);
    return sh.advancedAttachment?.(d) ? d : null;
  }
  const rootTabs = () => { const panel = rootSelected(); return panel ? (panel === 'buildings' ? [TAB_INFO()] : []) : null; };
  function extPropsView() {
    const cur = P.data.get(P.active);
    if (!cur?.project || !activeShowsView(cur)) return null;
    const pane = act(cur) === cur ? P.win?.upper : P.win?.lower;
    const inst = pane?.extInstance?.() ?? null;
    return typeof inst?.props === 'function' ? inst : null;
  }
  const extTabs = () => extPropsView()?.propsTabs?.() ?? null;
  const ROW_KEYS = ['tableSel', 'lineSel', 'spaceSel', 'funcSel', 'tradeSel', 'gaSel', 'gaMarks', 'entrySel', 'attachSel', 'assocSel', 'assocMarks'];
  const inTree = new WeakMap();
  function noteRegion(x, region) {
    const before = inTree.get(x);
    if ((region === 'tree') === !!before) return false;
    const rows = before ?? Object.fromEntries(ROW_KEYS.filter((k) => x[k] != null).map((k) => [k, x[k]]));
    if (before) inTree.delete(x); else inTree.set(x, rows);
    return Object.keys(rows).length > 0 || x.panel === 'products';
  }
  function byRegion(fn) {
    const root = P.data.get(P.active);
    const x = root ? act(root) : null;
    const rows = x ? inTree.get(x) : null;
    if (!rows) return fn();
    const own = Object.keys(rows).filter((k) => x[k] === rows[k]).map((k) => [k, Object.getOwnPropertyDescriptor(x, k)]);
    for (const [k] of own) x[k] = null;
    try { return fn(); } finally {
      for (const [k, d] of own) if (d) Object.defineProperty(x, k, d); else delete x[k];
    }
  }
  const projectPropsTabs = () => byRegion(tabsOfSelection);
  const tabsOfSelection = () => (sh.prepFront?.() ? [TAB_INFO()] : extPropsView() ? extTabs() : attachmentPane() ? sh.advancedAttachmentTabs() : tunnelTarget() ? [TAB_SETTINGS(), TAB_COMMENT(), TAB_INFO()] : rootTabs() ?? withIp(projectPropsTabsBase()));
  function projectPropsTabsBase() {
    if (RO) {
      const d = P.data.get(P.active);
      const inPrj = !!d && (ctx.view === 'project' || (ctx.view === 'device' && !!ctx.S?.prj));
      if (!inPrj) return null;
      if (lowerActive() ? lowerDevOf(d) : ctx.view === 'device') return withComment([TAB_INFO()]);
      return commentKind(d) ? withComment([TAB_INFO()]) : [TAB_INFO()];
    }
    const cur = P.data.get(P.active);
    if (cur && (ctx.view === 'project' || ctx.view === 'device') && ['products', 'catalog'].includes(act(cur).panel)) return [TAB_INFO()];
    if (ctx.view === 'projects') return [TAB_INFO()];
    if (ctx.view === 'project' || (cur && activeShowsView(cur))) {
      const ck = cur ? commentKind(cur) : null;
      if (ck === 'function' || ck === 'trade') return [TAB_SETTINGS(), TAB_COMMENT(), [...TAB_INFO(), { disabled: true }]];
      return ck ? withComment([TAB_SETTINGS(), TAB_INFO()]) : [TAB_SETTINGS(), TAB_INFO()];
    }
    if (cur && lowerActive() && lowerDevOf(cur)) return withComment([TAB_SETTINGS(), TAB_INFO()]);
    if (ctx.view === 'device' && ctx.S?.prj) return withComment([TAB_SETTINGS(), TAB_INFO()]);
    return null;
  }
  function commentKind(root) {
    if (!root?.project) return null;
    const d = act(root);
    if (d !== root && lowerDevOf(root)) return 'device';
    if (d.panel === 'products' || (d.panel === 'catalog' && d.entrySel)) return null;
    if (selectedDevice(d)) return 'device';
    if (d.sel.kind === 'segment') return 'segment';
    if (selectedLine(d)) return 'line';
    if (inGroups(d) && (d.sel.kind === 'ga' || (centerOf(d) === 'gas' && d.gaSel))) return 'group';
    const ft = functionTarget2(d)?.kind;
    if (ft) return ft;
    const sp = spaceTarget(d);
    return sp && B.spaceOf(d, sp) ? 'space' : null;
  }
  const spaceTarget = (d) => (d.panel !== 'buildings' ? null : centerOf(d) === 'spaces' && d.spaceSel ? d.spaceSel : d.sel.kind === 'space' ? d.sel.space : null);
  function functionTarget2(d) {
    if (d.panel !== 'buildings') return null;
    const c = centerOf(d);
    const s = d.sel;
    if (s.kind === 'fga') return { kind: 'group', id: s.ga };
    if (s.kind === 'func') return c === 'gas' && d.gaSel && G.find(d, d.gaSel) ? { kind: 'group', id: d.gaSel } : { kind: 'function', id: s.func };
    if (s.kind === 'space' && c === 'funcs' && d.funcSel && F.funcOf(d, d.funcSel)) return { kind: 'function', id: d.funcSel };
    if ((s.kind === 'trades' || s.kind === 'trade') && c === 'trades' && d.tradeSel && F.tradeOf(d, d.tradeSel)) return { kind: 'trade', id: d.tradeSel };
    if (s.kind === 'trade') return { kind: 'trade', id: s.trade };
    return null;
  }
  const activeShowsView = (root) => {
    const inPrj = ctx.view === 'project' || (ctx.view === 'device' && !!ctx.S?.prj);
    return inPrj && (act(root) !== root ? !lowerDevOf(root) : ctx.view === 'project');
  };
  function lowerActive() {
    const d = P.data.get(P.active);
    return !!d && act(d) !== d;
  }

  const head = (title, sub) => el('header', 'details-head', {}, el('h2', '', { text: title }), el('div', 'muted', { text: sub }));

  function projectInfo(p, devices, { counts = null, withCover = true } = {}) {
    const tag = withCover ? coverTagOf(p.id) : null;
    const cover = tag ? el('section', 'details-section', { 'data-section': 'cover' }, el('h3', '', { text: t('Bild') }), coverPreview(api.projects.cover(p.id, tag), { alt: t('Bild') })) : null;
    const n = (v) => new Intl.NumberFormat(locale()).format(v);
    return el('div', 'details', {}, head(p.name, t('Projekt')),
      dsec(t('Projekt'), [[t('Geräte'), String(devices)], [t('Erstellt'), fmtDate(p.projectStart || p.created)], [t('Geändert'), fmtDate(p.modified)], [t('Kennung'), p.id]]),
      counts ? dsec(t('Statistik'), [[t('Gruppenadressen'), n(counts.groupAddresses)], [t('Verknüpfungen'), n(counts.links)], [t('Orte'), n(counts.spaces)]]) : null,
      dsec(t('Projektdetails'), [[t('Projektnummer'), p.projectNumber || null], [t('Vertragsnummer'), p.contractNumber || null],
        [t('Projektstart'), p.projectStart ? fmtDay(p.projectStart) : null], [t('Projektende'), p.projectEnd ? fmtDay(p.projectEnd) : null],
        [t('Projekt-Typ'), optionLabel(PROJECT_TYPES, p.projectType || PROJECT_TYPE_DEFAULT)],
        [t('Status'), optionLabel(COMPLETION_STATUS, p.status || COMPLETION_DEFAULT)], [t('Schema'), schemaLine(p)],
        [t('Archiviert am'), p.archivedVersion ? fmtDate(p.archivedVersion) : null]]),
      hasTags(p) && p.tags?.length ? el('section', 'details-section', { 'data-section': 'tags' }, el('h3', '', { text: t('Tags') }), tagChips(p.tags)) : null, cover);
  }
  const optionLabel = (list, v) => { const o = list.find((x) => x.value === v); return o ? t(o.label) : v; };
  const options = (list) => list.map((o) => ({ value: o.value, label: t(o.label) }));
  function projectDetailFields(p) {
    return [
      { key: 'projectNumber', label: t('Projektnummer'), kind: 'text', value: p.projectNumber ?? '' },
      { key: 'contractNumber', label: t('Vertragsnummer'), kind: 'text', value: p.contractNumber ?? '' },
      { key: 'projectStart', label: t('Projektstart'), kind: 'date', value: p.projectStart ?? '' },
      { key: 'projectEnd', label: t('Projektende'), kind: 'date', value: p.projectEnd ?? '' },
      { key: 'projectType', label: t('Projekt-Typ'), kind: 'select', value: p.projectType || PROJECT_TYPE_DEFAULT, options: options(PROJECT_TYPES), readonly: RO,
        ...ets6Only(p, { feature: 'projectType', viewer: RO }) },
      { key: 'status', label: t('Status'), kind: 'select', value: p.status || COMPLETION_DEFAULT, options: options(COMPLETION_STATUS) },
      ...(p.archivedVersion ? [{ key: 'archivedVersion', label: t('Archiviert am'), kind: 'readonly', value: fmtDate(p.archivedVersion) }] : []),
    ];
  }
  const projectCommentField = (p) => ({ key: 'description', label: t('Beschreibung'), kind: 'rich', value: p.description ?? '', size: 18,
    compact: true, readonly: RO });
  const projectValue = (p, k, v) => (k === 'projectStart' ? withLocalDate(v, p.projectStart) : k === 'projectEnd' ? withLocalDate(v, p.projectEnd) : v);

  function entryInfo(d, pid) {
    const e = d.catalog.find((x) => x.id === pid);
    if (!e) return emptyNote();
    const row = entryRows(d).find((r) => r.id === pid);
    const it = shownItem(e, d.project.devices);
    const app = (it ? e.apps?.find((a) => a.id === it.appId) : e.apps?.[0]) ?? null;
    const r = { name: row.name, manufacturer: row.manufacturer, order: row.order, medium: row.medium, it, app, appName: app ? sh.appLabel(app) : '',
      version: app ? etsVersion(app.version) : '', p: e };
    return catalogInfo(r, { withFile: false, extra: [detailSection(t('Im Projekt'), [
      [t('Verwendet von'), devicesText(row.usedBy)], [t('Entfernen'), row.busy]])] });
  }

  function doaFields(x, RO, onNew, fromArea = false) {
    if (x.medium !== 'RF') return [];
    return [
      { key: 'domainAddress', label: t('Domänenadresse'), kind: 'text', value: formatDoa(x.domainAddress), readonly: RO || fromArea, ...(fromArea && { disabled: true, title: t('Die Domänenadresse dieser RF-Linie kommt von der Hauptlinie des RF-Bereichs und wird dort geändert.') }), placeholder: RO ? undefined : 'XXXX:XXXXXXXX', mask: serialMask,
        validate: (v) => isValidDoa(v), invalidTitle: () => t('Die Domänenadresse braucht 12 Hexadezimalziffern (4 Ziffern Hersteller, Doppelpunkt, 8 Ziffern), muss mindestens 0001:00000000 betragen und darf nicht nur aus F bestehen.'),
        action: RO || fromArea ? undefined : { key: 'newDomainAddress', text: t('Neue erzeugen'), icon: 'dice-multiple-outline', title: t('Eine neue zufällige Domänenadresse erzeugen'), onClick: onNew } },
    ];
  }
  const freshDoa = (d) => newUniqueDoa(takenDoas(d.project.topology), secureRng) ?? newDoa(secureRng);
  const doaCommit = (v) => (isValidDoa(v) ? parseDoa(v) : null);
  function lineProps(d, line, tab) {
    const topo = d.project.topology;
    const x = findLine(topo, line);
    if (!x) return emptyNote();
    const k = lineKind(line);
    if (tab === 'info') {
      const trades = sh.tradeNames(d);
      const rows = d.project.devices.filter((dv) => deviceLine(dv) === line).map((dv) => sh.deviceRow(d, dv, trades));
      const { mA, supply, estimated } = busCurrentSum(rows);
      const num = new Intl.NumberFormat(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(mA);
      const supplyRow = supply > 0 ? [[t('Lieferbarer Strom der Netzteile'), t('{n} mA', { n: new Intl.NumberFormat(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(supply) })]] : [];
      return el('div', 'details', {}, head(topoLabel(topo, line), kindText(k)),
        dsec(kindText(k), [
          ...(k === 'line' ? [[t('Anzahl Geräte'), String(rows.length)]]
            : [[t('Geräte auf dieser Linie'), String(rows.length)], [t('Geräte insgesamt'), String(k === 'backbone' ? d.project.devices.length : devicesInArea(d.project.devices, +line.split('.')[0]).length)]]),
          [k === 'line' ? t('Busstrom') : t('Busstrom dieser Linie'), estimated ? t('{n} mA (geschätzt)', { n: num }) : t('{n} mA', { n: num })], ...supplyRow]));
    }
    if (tab === 'comment') return sh.renderSettings([{ key: 'comment', label: t('Kommentar'), kind: 'rich', value: x.comment ?? '', readonly: RO }], (key, v) => (RO ? null : commitLine(d, line, key, v)));
    const L = LINE_LABELS[k];
    const own = ownLineName(x.name, line, t);
    return sh.renderSettings([
      { key: 'name', label: t(L.name), kind: 'text', value: own, placeholder: lineDefaultName(line, x.medium, t), editDefault: true, readonly: RO, onClear: !RO && own ? () => commitLine(d, line, 'name', '') : undefined },
      { key: 'address', label: t('Adresse'), kind: k === 'line' ? 'lineaddr' : 'area', value: line, readonly: k === 'backbone' || RO },
      { key: 'description', label: t('Beschreibung'), kind: 'textarea', value: x.description ?? '', readonly: RO },
      { key: 'medium', label: t(L.medium), kind: 'select', value: mediumOf(x), options: mediumOptions(k === 'line' ? 'line' : k, k === 'line' ? parentOfLine(topo, `${line.split('.')[0]}.0`) : null, x), readonly: RO || isLegacyMedium(x) },
      ...doaFields(x, RO, () => commitLine(d, line, 'domainAddress', freshDoa(d)), k === 'line' && findArea(topo, +line.split('.')[0])?.medium === 'RF'),
      { key: 'status', label: t('Status'), kind: 'select', value: x.status || COMPLETION_DEFAULT, options: options(COMPLETION_STATUS), readonly: RO },
      ...(k === 'area' ? [{ key: 'areaName', label: t('Bereichsname'), kind: 'text', value: x.areaName ?? '', readonly: RO }] : []),
      ...(k === 'backbone' ? backboneFields(d) : []),
    ], (key, v) => {
      if (key === 'domainAddress') { const doa = doaCommit(v); if (doa === null || doa === x.domainAddress) { ctx.renderProps(); return null; } return commitLine(d, line, key, doa); }
      return BACKBONE_KEYS.has(key) ? commitBackboneValue(d, key, v) : commitLine(d, line, key, v);
    });
  }
  function segmentProps(d, line, no, tab) {
    const sg = findSegment(findLine(d.project.topology, line), no);
    if (!sg) return emptyNote();
    const label = segmentLabel(line, sg, t);
    if (tab === 'info') {
      const trades = sh.tradeNames(d);
      const rows = devicesOf({ ...d, sel: { kind: 'segment', line, segment: no } }).map((dv) => sh.deviceRow(d, dv, trades));
      const { mA, supply, estimated } = busCurrentSum(rows);
      const num = new Intl.NumberFormat(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(mA);
      const supplyRow = supply > 0 ? [[t('Lieferbarer Strom der Netzteile'), t('{n} mA', { n: new Intl.NumberFormat(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(supply) })]] : [];
      return el('div', 'details', {}, head(label, t('Segment')), dsec(t('Segment'), [[t('Anzahl Geräte'), String(rows.length)], [t('Busstrom'), estimated ? t('{n} mA (geschätzt)', { n: num }) : t('{n} mA', { n: num })], ...supplyRow]));
    }
    if (tab === 'comment') return sh.renderSettings([{ key: 'comment', label: t('Kommentar'), kind: 'rich', value: sg.comment ?? '', readonly: RO }], (key, v) => commitSegment(d, line, no, key, v));
    return sh.renderSettings([
      { key: 'name', label: t('Name'), kind: 'text', value: ownSegmentName(sg.name, no, t), placeholder: segmentDefaultName(no, sg.medium, t), editDefault: true, readonly: RO, onClear: !RO && ownSegmentName(sg.name, no, t) ? () => commitSegment(d, line, no, 'name', '') : undefined },
      { key: 'description', label: t('Beschreibung'), kind: 'textarea', value: sg.description ?? '', readonly: RO },
      { key: 'status', label: t('Status'), kind: 'select', value: sg.status || COMPLETION_DEFAULT, options: options(COMPLETION_STATUS), readonly: RO },
      { key: 'medium', label: t('Medientyp'), kind: 'select', value: mediumOf(sg), options: mediumOptions('segment', parentOfLine(d.project.topology, line), sg), readonly: RO || isLegacyMedium(sg) },
      ...doaFields(sg, RO, () => commitSegment(d, line, no, 'domainAddress', freshDoa(d))),
    ], (key, v) => {
      if (key === 'domainAddress') { const doa = doaCommit(v); if (doa === null || doa === sg.domainAddress) { ctx.renderProps(); return null; } return commitSegment(d, line, no, key, doa); }
      return commitSegment(d, line, no, key, v);
    });
  }
  const BACKBONE_KEYS = new Set(['networkLatency', 'ipMulticast', 'backboneSecurity', 'busAccess']);
  const busConn = createBackboneConnection({ ctx, RO, editingProps: () => sh.editingProps?.() });
  function backboneFields(d) {
    const lock = secureLock(d.project, 'secure', { viewer: RO });
    const latLock = secureLock(d.project, 'routingLatency', { viewer: RO });
    return [
      { key: 'networkLatency', label: t('Netzwerklatenz'), kind: 'select', value: latencyChoiceOfProject(d.project), readonly: RO,
        options: LATENCY_CHOICES.map((c) => ({ value: c.id, label: t(c.label) })), disabled: latLock.disabled, ...(latLock.disabled && { title: latLock.title }) },
      { key: 'ipMulticast', label: t('Multicast Adresse'), kind: 'text', value: d.project.ipMulticast || IP_MULTICAST_DEFAULT, readonly: RO },
      { key: 'backboneSecurity', label: t('Sicherheit'), kind: 'select', value: backboneSecurityOf(d.project), readonly: RO,
        options: BACKBONE_SECURITY_OPTIONS.map((o) => ({ value: o.value, label: t(o.label) })), disabled: lock.disabled, ...(lock.disabled && { title: lock.title }) },
      busConn.field(d),
    ];
  }
  function commitBackboneValue(d, key, v) {
    if (key !== 'busAccess') return commitBackbone(d, key, v);
    const value = busConn.payload(v);
    if (value === undefined) { setStatus(t('Diese Verbindung ist nicht mehr verfügbar oder lässt sich nicht speichern – bitte neu wählen.'), 'hint'); ctx.renderProps(); return null; }
    return commitBackbone(d, 'backboneBusAccess', value);
  }

  const focusKind = (st) => (st?.focus?.kind === 'param' || st?.focus?.kind === 'com' ? st.focus.kind : null);
  const focusInfo = (st) => (st.focus.kind === 'param' ? ctx.paramDetails(st.focus.ref) : ctx.comDetails(st.focus.id));

  const assocProps = (d, tab) => (tab === 'info' || tab === 'comment' || centerOf(d) !== 'assocs' ? null : sh.assocComForm?.(d) ?? null);

  function homeProjectInfo(p) {
    if (!p) return emptyNote(t('Projekt wählen'));
    const node = projectInfo(p, p.devices, { counts: p.locked ? null : countsOfRow(p), withCover: false });
    if (p.locked && !p.archived) node.append(el('p', 'muted', { text: t('Das Projekt ist verschlüsselt – zum Anzeigen und Bearbeiten bitte öffnen.') }));
    return node;
  }

  const projectProps = (tab) => byRegion(() => propsOfSelection(tab));
  function propsOfSelection(tab) {
    if (tab === 'details') tab = 'info';
    const prep = sh.prepFront?.() ?? null;
    if (prep) return homeProjectInfo(P.projects?.find((x) => x.id === prep));
    if (ctx.view === 'projects') return homeProjectInfo(P.projects.find((x) => x.id === P.homeSel));
    const root = P.data.get(P.active);
    if (!root?.project) return emptyNote();
    const d = act(root);
    if (extTabs()) return extPropsView().props(tab) ?? emptyNote();
    if (activeShowsView(root) && sh.advancedAttachment?.(d)) return sh.advancedAttachmentProps(d);
    const tt = tunnelTarget();
    if (tt) return tab === 'info' ? deviceInfo(tt.d, tt.dv) : tab === 'comment' ? tunnelComment(tt) : tunnelSettings(tt);
    const lowDev = d !== root ? lowerDevOf(root) : null;
    if (lowDev) {
      const dv = root.project.devices.find((x) => x.id === lowDev);
      const st = P.lowerState;
      if (tab === 'info') return st && focusKind(st) ? withState(st, () => focusInfo(st)) : deviceInfo(root, dv);
      if (tab === 'ip') return dv ? deviceIp(root, dv) : emptyNote();
      if (tab === 'comment') return dv ? deviceComments(root, dv) : emptyNote();
      return comSelected(st) && dv ? comForm(root, dv, st) : deviceSettings(root, dv);
    }
    if (ctx.view === 'device' && d === root) {
      const dv = d.project.devices.find((x) => x.id === ctx.S.dev);
      if (!dv) return emptyNote();
      if (tab === 'info') return focusKind(ctx.S) ? focusInfo(ctx.S) : deviceInfo(d, dv);
      if (tab === 'ip') return deviceIp(d, dv);
      if (tab === 'comment') return deviceComments(d, dv);
      return comSelected(ctx.S) ? comForm(d, dv, ctx.S) : deviceSettings(d, dv);
    }
    if (d.panel === 'products' && inTree.has(d)) return emptyNote();
    if (d.panel === 'products') return ctx.catalog.details?.() ?? emptyNote(t('Produkt wählen – per Drag & Drop auf eine Linie, einen Raum oder in die Geräte-Tabelle ziehen'));
    if (d.panel === 'catalog' && d.entrySel) return entryInfo(d, d.entrySel);
    const dv = selectedDevice(d);
    if (dv) return tab === 'info' ? deviceInfo(d, dv) : tab === 'comment' ? deviceComments(d, dv) : tab === 'ip' ? deviceIp(d, dv) : deviceSettings(d, dv);
    if (d.sel.kind === 'segment') return segmentProps(d, d.sel.line, d.sel.segment, tab);
    const line = selectedLine(d);
    if (line) return lineProps(d, line, tab);
    if (isFolderSel(d.sel) && !(inGroups(d) && centerOf(d) === 'gas' && d.gaSel)) return SF.props(d);
    if (inGroups(d)) return assocProps(d, tab) ?? G.props(d, tab, (id, body) => (Array.isArray(id) ? G.patchMany(d, id, body) : G.patch(d, id, body)), gaMultiIds(d) ?? (centerOf(d) === 'gas' && d.gaSel ? d.gaSel : null));
    const ft = functionTarget2(d);
    if (ft?.kind === 'group') return (d.sel.kind === 'fga' && assocProps(d, tab)) || G.props(d, tab, (id, body) => G.patch(d, id, body), ft.id);
    if (ft?.kind === 'function') return F.funcProps(d, ft.id, tab, async (id, body) => { await F.patchFunction(rootOf(d), id, body); renderWindow(d); if (!sh.editingProps()) ctx.renderProps(); });
    if (ft?.kind === 'trade') return F.tradeProps(d, ft.id, tab, async (id, body) => { await F.patchTrade(rootOf(d), id, body); renderWindow(d); if (!sh.editingProps()) ctx.renderProps(); });
    if (d.panel === 'buildings' && (d.sel.kind === 'trades' || d.sel.kind === 'func')) return emptyNote();
    const rowSpace = centerOf(d) === 'spaces' && d.spaceSel ? d.spaceSel : null;
    if (d.panel === 'buildings' && (BUILDING_SELS.includes(d.sel.kind) || (d.sel.kind === 'root' && rowSpace))) {
      const commit = (id, body) => B.patchSpace(d, id, body);
      return B.props(d, tab, commit, rowSpace);
    }
    if (d.sel.kind === 'none') return el('div', 'details', {}, head(t('Keiner Linie zugewiesen'), t('Suchordner')), dsec(t('Geräte ohne physikalische Adresse'), [[t('Anzahl'), String(devicesOf(d).length)]]));
    if (d.sel.kind === 'dlreq') return el('div', 'details', {}, head(t('Programmieren notwendig'), t('Suchordner')), dsec(t('Geräte, die noch nicht vollständig programmiert sind'), [[t('Anzahl'), String(devicesOf(d).length)]]));
    if (d.panel === 'buildings' && d.sel.kind === 'root') return projectInfo(d.project, d.project.devices.length, { counts: projectCounts(d.project), withCover: false });
    return emptyNote();
  }

  const settingsFields = (d) => [
    { key: 'name', label: t('Name'), kind: 'text', value: d.project.name, maxLength: PROJECT_NAME_MAX },
    projectCommentField(d.project),
    ...projectDetailFields(d.project),
    ...[tagsField(d.project, true)].filter(Boolean),
    { key: 'modified', label: t('Zuletzt geändert'), kind: 'readonly', value: fmtDate(d.project.modified) },
    charsetField(d.project),
    G.styleField(rootOf(d)),
    coverField(d.id),
  ];
  const settingsCommit = (d) => (k, v) => (k === 'groupAddressStyle' ? changeGaStyle(d, v) : patchProject(d.id, { [k]: projectValue(d.project, k, v) }));
  function projectSettings(root) {
    const d = root;
    if (RO) return projectInfo(d.project, d.project.devices.length);
    return sh.renderSettings(settingsFields(d), settingsCommit(d));
  }
  const GROUP_OF = { name: 'general', description: 'general', tags: 'general', projectNumber: 'order', contractNumber: 'order', projectStart: 'order', projectEnd: 'order',
    projectType: 'order', status: 'order', charset: 'view', groupAddressStyle: 'view', cover: 'view', modified: 'info', archivedVersion: 'info' };
  const ORDER_BOX = ['status', 'projectType', 'projectNumber', 'contractNumber', 'projectStart', 'projectEnd'];
  const ORDER_PAIRS = [['projectNumber', 'contractNumber'], ['projectStart', 'projectEnd']];
  const settingsGroupDefs = () => [
    { id: 'general', icon: 'text-box-outline', title: t('Allgemein') },
    { id: 'order', icon: 'briefcase-outline', title: t('Auftrag') },
    { id: 'view', icon: 'palette-outline', title: t('Darstellung') },
    { id: 'info', icon: 'information-outline', title: t('Projektinfo') },
  ];
  function projectSettingsGroups(root) {
    const d = root;
    const p = d.project;
    if (RO) {
      const tag = coverTagOf(d.id);
      const tags = hasTags(p) && p.tags?.length ? el('section', 'details-section', { 'data-section': 'tags' }, el('h3', '', { text: t('Tags') }), tagChips(p.tags)) : null;
      const cover = tag ? el('section', 'details-section', { 'data-section': 'cover' }, el('h3', '', { text: t('Bild') }), coverPreview(api.projects.cover(d.id, tag), { alt: t('Bild') })) : null;
      const body = {
        general: [dlist([[t('Name'), p.name]]), tags],
        order: [dlist([[t('Status'), optionLabel(COMPLETION_STATUS, p.status || COMPLETION_DEFAULT)], [t('Projekt-Typ'), optionLabel(PROJECT_TYPES, p.projectType || PROJECT_TYPE_DEFAULT)]]),
          el('div', 'project-adv-pair', {}, dlist([[t('Projektnummer'), p.projectNumber || null]]), dlist([[t('Vertragsnummer'), p.contractNumber || null]])),
          el('div', 'project-adv-pair', {}, dlist([[t('Projektstart'), p.projectStart ? fmtDay(p.projectStart) : null]]), dlist([[t('Projektende'), p.projectEnd ? fmtDay(p.projectEnd) : null]]))],
        view: [cover],
        info: [dlist([[t('Geräte'), String(p.devices.length)], [t('Erstellt'), fmtDate(p.projectStart || p.created)], [t('Geändert'), fmtDate(p.modified)], [t('Kennung'), p.id],
          [t('Schema'), schemaLine(p)], [t('Archiviert am'), p.archivedVersion ? fmtDate(p.archivedVersion) : null]])],
      };
      return settingsGroupDefs().map((g) => ({ ...g, node: el('div', 'details project-adv-info', {}, ...body[g.id].filter(Boolean)) })).filter((g) => g.node.querySelector('dl, section'));
    }
    const fields = settingsFields(d);
    const commit = settingsCommit(d);
    const out = [];
    for (const g of settingsGroupDefs()) {
      const own = fields.filter((f) => GROUP_OF[f.key] === g.id);
      if (g.id === 'order') own.sort((x, y) => ORDER_BOX.indexOf(x.key) - ORDER_BOX.indexOf(y.key));
      if (!own.length) continue;
      const form = sh.renderSettings(own, commit);
      if (g.id === 'order') {
        for (const [ka, kb] of ORDER_PAIRS) {
          const a = form.querySelector(`:scope > [data-key="${ka}"]`);
          const b = form.querySelector(`:scope > [data-key="${kb}"]`);
          if (a && b) { const pair = el('div', 'project-setting-pair'); pair.append(a, b); form.append(pair); }
        }
      }
      out.push({ ...g, node: g.id === 'info' ? el('div', 'project-adv-settings-body', {}, form, projectSettingsInfo(d)) : form });
    }
    return out;
  }
  function projectSettingsInfo(root) {
    const p = root.project;
    return el('div', 'details project-adv-info', {}, dsec(t('Projekt'), [[t('Geräte'), String(p.devices.length)], [t('Erstellt'), fmtDate(p.projectStart || p.created)], [t('Kennung'), p.id], [t('Schema'), schemaLine(p)]]));
  }

  return { noteRegion, projectTodos, todoApiOf, todoUndoApi, projectPropsTabs, extPropsView, head, optionLabel, options, projectProps, projectSettings, projectSettingsGroups, projectSettingsInfo };
}
