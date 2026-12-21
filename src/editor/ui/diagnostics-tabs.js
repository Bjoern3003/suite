import { N_ } from '../../shared/core/i18n.js';

export const TABS_KEY = 'openknx.diag.tabs';
export const VIEWS_KEY = 'openknx.diag.views';
const VERSION = 1;
export const AREAS = [
  { id: 'groupmonitor', icon: 'format-list-text', title: N_('Gruppenmonitor'), numbered: N_('Gruppenmonitor {n}'), mode: 'group', fixed: 'group', max: 4, prefix: 'g' },
  { id: 'busmonitor', icon: 'lan-pending', title: N_('Busmonitor'), numbered: N_('Busmonitor {n}'), mode: 'busmon', fixed: 'busmon', max: 2, prefix: 'b' },
  { id: 'linescan', icon: 'radar', title: N_('Linien-Scan'), single: true },
  { id: 'progmode', icon: 'gesture-tap-button', title: N_('Programmiermodus'), single: true },
  { id: 'device', icon: 'developer-board', title: N_('Gerät'), single: true },
];
export const areaOf = (id) => AREAS.find((a) => a.id === id) ?? null;
export const isMonitorArea = (id) => !!areaOf(id)?.mode;
const ID_RE = /^[a-z0-9-]{1,24}$/;
const RESERVED = new Set(['linescan', 'progmode', 'device']);
const DEFAULT_TABS = () => [{ id: 'group', area: 'groupmonitor', n: 1 }];
export function validTabId(area, id) {
  const a = areaOf(area);
  if (!a || typeof id !== 'string') return false;
  if (a.single) return id === a.id;
  if (!ID_RE.test(id) || RESERVED.has(id) || id in Object.prototype) return false;
  return id !== AREAS.find((x) => x.mode && x !== a).fixed;
}
const freeNumber = (nums) => { let n = 1; while (nums.has(n)) n++; return n; };
const parse = (text) => { try { return JSON.parse(text ?? 'null'); } catch { return null; } };

function readTabs(text) {
  const data = parse(text);
  const version = Number.isInteger(data?.v) ? data.v : VERSION;
  const seen = new Set();
  const used = new Map();
  const list = [];
  for (const x of Array.isArray(data?.tabs) ? data.tabs : []) {
    if (!x || typeof x !== 'object' || !validTabId(x.area, x.id) || seen.has(x.id)) continue;
    const a = areaOf(x.area);
    if (list.filter((t) => t.area === a.id).length >= (a.single ? 1 : a.max)) continue;
    const nums = used.get(a.id) ?? new Set();
    const n = Number.isInteger(x.n) && x.n > 0 && !nums.has(x.n) ? x.n : freeNumber(nums);
    nums.add(n);
    used.set(a.id, nums);
    seen.add(x.id);
    list.push({ id: x.id, area: a.id, n });
  }
  return { tabs: list.length ? list : null, version, present: text !== null && text !== undefined };
}

export function createDiagTabs({ storage = null, random = Math.random } = {}) {
  let tabs = DEFAULT_TABS();
  let readOnly = false;
  let viewsReadOnly = false;
  const views = new Map();
  const fns = new Set();

  const get = (id) => tabs.find((t) => t.id === id) ?? null;
  const ofArea = (area) => tabs.filter((t) => t.area === area);
  const count = (area) => ofArea(area).length;
  const maxOf = (area) => { const a = areaOf(area); return a?.single ? 1 : a?.max ?? 0; };
  const canAdd = (area) => count(area) < maxOf(area);
  const getItem = (k) => { try { return storage?.getItem(k) ?? null; } catch { return null; } };
  const setItem = (k, v) => { try { storage?.setItem(k, v); } catch { } };

  function pull() {
    const r = readTabs(getItem(TABS_KEY));
    readOnly = r.version > VERSION;
    const next = r.tabs ?? (r.present ? DEFAULT_TABS() : tabs);
    const before = JSON.stringify(tabs);
    const removed = tabs.filter((t) => !next.some((x) => x.id === t.id)).map((t) => t.id);
    tabs = next;
    return JSON.stringify(tabs) !== before ? removed : null;
  }
  function readView(data, viewId) {
    const raw = data?.views?.[viewId];
    const out = { active: typeof raw?.active === 'string' ? raw.active : null, last: {} };
    for (const a of AREAS) if (typeof raw?.last?.[a.id] === 'string') out.last[a.id] = raw.last[a.id];
    return out;
  }
  const emit = (info) => { for (const fn of [...fns]) fn(info); };
  function mutate(fn) {
    const before = tabs;
    const removed = pull();
    if (removed !== null) emit({ removed, external: true, before });
    const queued = [];
    const result = fn((info) => queued.push(info));
    if (!readOnly) setItem(TABS_KEY, JSON.stringify({ v: VERSION, tabs: tabs.map(({ id, area, n }) => ({ id, area, n })) }));
    for (const info of queued) emit(info);
    return result;
  }
  function saveView(viewId) {
    const data = parse(getItem(VIEWS_KEY));
    viewsReadOnly = Number.isInteger(data?.v) && data.v > VERSION;
    if (viewsReadOnly) return;
    const all = data && typeof data.views === 'object' && data.views ? { ...data.views } : {};
    const v = views.get(viewId);
    all[viewId] = { active: v.active, last: v.last };
    setItem(VIEWS_KEY, JSON.stringify({ v: VERSION, views: all }));
  }

  function newId(area) {
    const a = areaOf(area);
    if (!a) return null;
    if (a.single) return a.id;
    if (!get(a.fixed)) return a.fixed;
    for (;;) {
      const id = `${a.prefix}-${Math.floor(random() * 36 ** 4).toString(36).padStart(4, '0')}`;
      if (!get(id)) return id;
    }
  }
  function add(area, { id = null } = {}) {
    const a = areaOf(area);
    if (!a) return null;
    return mutate((note) => {
      const have = get(a.single ? a.id : id);
      if (have) return have.area === area ? have : null;
      if (!canAdd(area)) return null;
      const want = id && validTabId(area, id) ? id : newId(area);
      const nums = new Set(ofArea(area).map((t) => t.n));
      const t = { id: want, area, n: a.single ? 1 : freeNumber(nums) };
      tabs.push(t);
      note({ added: [t.id] });
      return t;
    });
  }
  function remove(id) {
    return mutate((note) => {
      const i = tabs.findIndex((t) => t.id === id);
      if (i < 0) return null;
      const [gone] = tabs.splice(i, 1);
      note({ removed: [id], index: i });
      return gone;
    });
  }

  function move(id, targetId, before = true) {
    return mutate((note) => {
      const from = get(id);
      const to = get(targetId);
      if (!from || !to || from === to || from.area !== to.area) return false;
      const was = tabs.map((t) => t.id).join('|');
      tabs.splice(tabs.indexOf(from), 1);
      tabs.splice(tabs.indexOf(to) + (before ? 0 : 1), 0, from);
      if (tabs.map((t) => t.id).join('|') === was) return false;
      note({ moved: [id] });
      return true;
    });
  }
  const neighbourOf = (i, area) => (area && (tabs.slice(i).find((t) => t.area === area) ?? tabs.slice(0, i).reverse().find((t) => t.area === area)))
    || (tabs[i] ?? tabs[i - 1] ?? tabs[0] ?? null);

  function view(viewId) {
    if (!views.has(viewId)) views.set(viewId, readView(parse(getItem(VIEWS_KEY)), viewId));
    const v = views.get(viewId);
    const self = {
      active() {
        if (!get(v.active)) v.active = tabs[0]?.id ?? null;
        return get(v.active);
      },
      activate(id) {
        const t = get(id);
        if (!t) return null;
        if (v.active === id && v.last[t.area] === id) return t;
        v.active = id;
        v.last[t.area] = id;
        saveView(viewId);
        return t;
      },
      lastOf: (area) => (get(v.last[area])?.area === area ? get(v.last[area]) : null) ?? ofArea(area).at(-1) ?? null,
      open(area, opts) { const t = add(area, opts); return t ? self.activate(t.id) : null; },
      close(id) {
        const i = tabs.findIndex((t) => t.id === id);
        const area = get(id)?.area;
        const gone = remove(id);
        if (gone && v.active === id) { const next = neighbourOf(i, area); if (next) self.activate(next.id); else v.active = null; }
        return self.active();
      },
      neighbour: (i, area) => neighbourOf(i, area),
    };
    return self;
  }
  pull();
  return {
    list: () => [...tabs], get, ofArea, count, canAdd, maxOf, newId, add, remove, move, view,
    readOnly: () => readOnly,
    reload() {
      const before = tabs;
      const removed = pull();
      if (removed === null) return false;
      emit({ removed, external: true, before });
      return true;
    },
    onChange(fn) { fns.add(fn); return () => fns.delete(fn); },
  };
}
