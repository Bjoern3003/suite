import { el } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { createSearchBox } from '../../shared/ui/search-box.js';
import { createToolbarFit } from '../../shared/ui/toolbar-fit.js';
import { compileQuery } from '../../shared/core/search-query.js';
import { createViewPair } from './view-pair.js';
import { DEVICE_SEARCH_FIELDS, DEVICE_SEARCH_OPTIONS } from './devices-model.js';
import { GROUPS, GROUP_DEFAULT, isGroup, FILTERS, noFilters, anyFilter } from './devices-arrange.js';
import { createDropButton } from '../../shared/ui/drop-button.js';

export const VIEW_KEY = 'openknx.devices.listView';
const ALL = '*';

export function createDevicesFilter({ lead = [], onChange = () => {} } = {}) {
  let alive = true;
  let mode = 'found';
  let groupWanted = GROUP_DEFAULT;
  const stateOf = new Map();
  let offered = { apps: [], rooms: [] };
  let query = compileQuery('', DEVICE_SEARCH_FIELDS, DEVICE_SEARCH_OPTIONS);
  const changed = () => { if (alive) { paint(); onChange(); } };
  const cur = () => { if (!stateOf.has(mode)) stateOf.set(mode, noFilters()); return stateOf.get(mode); };
  const groupNow = () => (isGroup(mode, groupWanted) ? groupWanted : GROUP_DEFAULT);
  const effective = (key) => { const f = cur(); return key === 'apps' || key === 'rooms' ? new Set([...f[key]].filter((v) => offered[key].includes(v))) : f[key]; };
  const filters = () => ({ ...cur(), apps: effective('apps'), rooms: effective('rooms') });

  const groupItems = () => [{ heading: t('Gruppieren nach') }, ...GROUPS(mode).map((s) => ({ label: s.label, on: s.value === groupNow(), onClick: () => { if (groupWanted === s.value) return; groupWanted = s.value; changed(); } }))];

  const viewPair = createViewPair({ key: VIEW_KEY, onChange: () => changed() });

  let filterBtns = [];
  const optionsOf = (f) => (f.dynamic ? offered[f.key].map((v) => ({ value: v, label: v, icon: f.icon })) : f.options);
  function filterButton(f) {
    const b = createDropButton({
      icon: f.icon, action: `filter-${f.key}`, check: !f.multi, multi: Boolean(f.multi),
      selected: () => (f.multi ? null : cur()[f.key] ?? ALL),
      items: () => {
        const opts = optionsOf(f);
        if (f.multi) {
          const on = effective(f.key);
          return [{ kind: ALL, label: t('Alle'), icon: f.icon, checked: !on.size }, { separator: true },
            ...opts.map((o) => ({ kind: o.value, label: o.label, icon: o.icon ?? f.icon, checked: on.has(o.value) }))];
        }
        return [{ kind: ALL, label: t('Alle'), icon: f.icon }, { separator: true }, ...opts.map((o) => ({ kind: o.value, label: o.label, icon: o.icon }))];
      },
      onPick: (kind) => {
        const s = cur();
        if (!f.multi) s[f.key] = kind === ALL ? null : kind;
        else if (kind === ALL) s[f.key] = new Set();
        else { const set = new Set(effective(f.key)); if (set.has(kind)) set.delete(kind); else set.add(kind); s[f.key] = set; }
        changed();
      },
    });
    return { f, b };
  }

  const reset = el('button', 'tool-btn filter-reset', { type: 'button', 'data-action': 'reset', title: t('Filter und Suchtext zurücksetzen (die Sortierung bleibt)'), hidden: '' },
    el('span', 'mdi mdi-filter-off-outline', { 'aria-hidden': 'true' }), el('span', 'tool-btn-text', { text: t('Filter zurücksetzen') }));

  const searchBox = el('div', 'search-box', { 'data-history': 'devices' },
    el('input', '', { id: 'devices-search', type: 'text', placeholder: t('Suchen'), 'aria-label': t('Suchen'), autocomplete: 'off', spellcheck: 'false' }));
  const spacer = el('span', 'spacer');
  const toolbar = el('div', 'cat-toolbar home-toolbar devices-filter-bar');
  const element = el('div', 'cat-top home-top devices-filter', {}, toolbar);
  const search = createSearchBox(searchBox, { theme: 'devices', fields: DEVICE_SEARCH_FIELDS, builder: false, named: false, onChange: (v, q) => { query = q ?? compileQuery(v, DEVICE_SEARCH_FIELDS, DEVICE_SEARCH_OPTIONS); changed(); } });
  let toolFit = null;

  const isActive = () => anyFilter(filters()) || !query.empty;
  const shown = new WeakMap();
  const put = (btn, next) => { const key = JSON.stringify(next); if (shown.get(btn) === key) return; shown.set(btn, key); btn.update(next); };
  function paint() {
    viewPair.paint();
    for (const { f, b } of filterBtns) {
      const val = effective(f.key);
      const opts = optionsOf(f);
      const label = f.multi ? (val.size === 1 ? opts.find((o) => val.has(o.value))?.label ?? [...val][0] : val.size > 1 ? t('{n} gewählt', { n: String(val.size) }) : null) : (val ? opts.find((o) => o.value === val)?.label ?? null : null);
      put(b, { text: label ?? f.label, title: label ? `${f.label}: ${label}` : f.label });
      b.element.classList.toggle('is-set', Boolean(label));
    }
    reset.hidden = !isActive();
  }

  function setMode(next) {
    mode = next;
    for (const { b } of filterBtns) b.destroy();
    filterBtns = FILTERS(mode).map(filterButton);
    for (const { b } of filterBtns) b.element.dataset.fitPrio = '1';
    toolbar.replaceChildren(...lead, spacer, reset, ...filterBtns.map((x) => x.b.element), searchBox);
    paint();
    toolFit?.remeasure();
  }

  reset.addEventListener('click', () => {
    stateOf.set(mode, noFilters());
    search.set('');
    query = compileQuery('', DEVICE_SEARCH_FIELDS, DEVICE_SEARCH_OPTIONS);
    changed();
  });

  setMode(mode);
  toolFit = createToolbarFit(toolbar);

  return {
    element, toolbar, viewButton: viewPair.element,
    remeasure: () => toolFit?.remeasure(),
    setLead(nodes) { lead = [...nodes]; setMode(mode); },
    setMode: (m) => { if (m !== mode) setMode(m); },
    setChoices({ apps = [], rooms = [] } = {}) {
      const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
      if (same(apps, offered.apps) && same(rooms, offered.rooms)) return;
      offered = { apps, rooms };
      paint();
    },
    group: groupNow,
    groupItems,
    view: viewPair.view,
    filters,
    query: () => query,
    active: isActive,
    destroy() { if (!alive) return; alive = false; toolFit.destroy(); search.destroy(); for (const { b } of filterBtns) b.destroy(); element.remove(); },
  };
}
