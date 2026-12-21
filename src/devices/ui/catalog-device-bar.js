import { el } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { createSearchBox } from '../../shared/ui/search-box.js';
import { createToolbarFit } from '../../shared/ui/toolbar-fit.js';
import { createDropButton } from '../../shared/ui/drop-button.js';
import { createViewPair } from './view-pair.js';
import { createUiMultiSelect } from '../../shared/ui/ui-multiselect.js';
import { deviceQuery, deviceHit, statusText, formFactorText, listWords } from './catalog-device.js';
import { NATURAL_BASE } from '../../shared/ui/collator.js';

const ALL = '*';
const STATUS_COLOR = { stable: 'var(--color-openknx-green-dark)', beta: 'var(--color-info-border)', alpha: 'var(--color-warning-border)', deprecated: 'var(--color-error-border)' };
const FILTERS = () => [
  { key: 'vendor', icon: 'factory', label: t('Hersteller'), get: (d) => [d.vendor], text: (v) => v },
  { key: 'formFactor', icon: 'view-dashboard-outline', label: t('Bauform'), get: (d) => [formFactorText(d.formFactor)], text: (v) => v },
  { key: 'network', icon: 'lan', label: t('Netzwerk'), get: (d) => d.network ?? [], text: (v) => listWords('network', [v])[0] ?? v },
  { key: 'status', multiselect: true, label: t('Status'), get: (d) => [d.status], text: (v) => statusText(v) ?? v, color: (v) => STATUS_COLOR[v] ?? '', order: Object.keys(STATUS_COLOR) },
];

export function createDeviceBar({ viewKey, onChange = () => {} }) {
  let alive = true;
  let query = deviceQuery('');
  let text = '';
  const chosen = {};
  let offered = {};
  const filters = FILTERS();
  for (const f of filters) { chosen[f.key] = new Set(); offered[f.key] = []; }
  const shownFilter = (f) => offered[f.key].length > 1;
  const effective = (f) => new Set(shownFilter(f) ? [...chosen[f.key]].filter((v) => offered[f.key].some((o) => o.value === v)) : []);
  const isActive = () => Boolean(text.trim()) || filters.some((f) => effective(f).size);
  const changed = () => { if (alive) { paint(); onChange(); } };

  const viewPair = createViewPair({ key: viewKey, onChange: () => changed() });
  const selectOf = (f) => {
    const sel = createUiMultiSelect(null, {
      cls: 'tool-select home-tags-select', attrs: { 'aria-label': f.label, 'data-action': `filter-${f.key}` },
      summary: (vals, all) => (!vals.length ? t('Alle') : vals.length === 1 ? all.find((o) => o.value === vals[0]).label : t('{n} gewählt', { n: String(vals.length) })),
      onChange: (vals) => { chosen[f.key] = new Set(vals); changed(); },
    });
    const box = el('span', 'home-sort home-tags', {}, el('span', 'home-sort-label', { text: f.label }), sel.element);
    return { f, sel, element: box };
  };
  const btns = filters.map((f) => {
    if (f.multiselect) return selectOf(f);
    const b = createDropButton({
      icon: f.icon, action: `filter-${f.key}`, multi: true, text: f.label, title: f.label,
      items: () => {
        const on = effective(f);
        return [{ kind: ALL, label: t('Alle'), icon: f.icon, checked: !on.size }, { separator: true },
          ...offered[f.key].map((o) => ({ kind: o.value, label: o.label, icon: f.icon, checked: on.has(o.value) }))];
      },
      onPick: (kind) => {
        if (kind === ALL) chosen[f.key] = new Set();
        else { const set = new Set(effective(f)); if (set.has(kind)) set.delete(kind); else set.add(kind); chosen[f.key] = set; }
        changed();
      },
    });
    b.element.dataset.fitPrio = '1';
    return { f, b, element: b.element };
  });
  const reset = el('button', 'tool-btn filter-reset', { type: 'button', 'data-action': 'reset', title: t('Filter und Suchtext zurücksetzen (die Sortierung bleibt)'), hidden: '' },
    el('span', 'mdi mdi-filter-off-outline', { 'aria-hidden': 'true' }), el('span', 'tool-btn-text', { text: t('Filter zurücksetzen') }));
  const searchBox = el('div', 'search-box', { 'data-history': 'devices-catalog-devices' },
    el('input', '', { type: 'text', placeholder: t('Suchen'), 'aria-label': t('Suchen'), autocomplete: 'off', spellcheck: 'false' }));
  const search = createSearchBox(searchBox, { theme: 'devices-catalog-devices', builder: false, named: false, onChange: (v) => { text = String(v ?? ''); query = deviceQuery(text); changed(); } });
  const toolbar = el('div', 'cat-toolbar home-toolbar devices-filter-bar', {}, el('span', 'spacer'), reset, ...btns.map((x) => x.element), searchBox);
  const element = el('div', 'cat-top home-top devices-filter catalog-device-bar', {}, toolbar);
  const toolFit = createToolbarFit(toolbar);

  const shown = new WeakMap();
  function paint() {
    viewPair.paint();
    for (const { f, b, sel, element: box } of btns) {
      const on = effective(f);
      if (sel) {
        const opts = offered[f.key].map((o) => ({ value: o.value, label: o.label, color: f.color(o.value) }));
        const sig = JSON.stringify(opts);
        if (shown.get(sel) !== sig) { shown.set(sel, sig); sel.setOptions(opts); }
        sel.setValues([...on]);
        box.hidden = !shownFilter(f);
        continue;
      }
      const label = on.size === 1 ? offered[f.key].find((o) => on.has(o.value))?.label ?? null : on.size > 1 ? t('{n} gewählt', { n: String(on.size) }) : null;
      const next = { text: label ?? f.label, title: label ? `${f.label}: ${label}` : f.label };
      const sig = JSON.stringify(next);
      if (shown.get(b) !== sig) { shown.set(b, sig); b.update(next); }
      b.element.classList.toggle('is-set', Boolean(label));
      b.element.hidden = !shownFilter(f);
    }
    reset.hidden = !isActive();
  }
  reset.addEventListener('click', () => { for (const f of filters) chosen[f.key] = new Set(); search.set(''); text = ''; query = deviceQuery(''); changed(); });
  paint();

  return {
    element, viewButton: viewPair.element, view: viewPair.view, active: isActive,
    setChoices(devs) {
      offered = {};
      for (const f of filters) {
        const map = new Map();
        for (const d of devs) for (const v of f.get(d)) if (v) map.set(v, f.text(v));
        offered[f.key] = [...map].map(([value, label]) => ({ value, label })).sort((a, b) => (f.order ? f.order.indexOf(a.value) - f.order.indexOf(b.value) : 0) || NATURAL_BASE.compare(a.label, b.label));
      }
      paint();
      toolFit.remeasure();
    },
    match(dev) { return deviceHit(dev, query) && filters.every((f) => { const on = effective(f); return !on.size || f.get(dev).some((v) => on.has(v)); }); },
    remeasure: () => toolFit.remeasure(),
    destroy() { if (!alive) return; alive = false; toolFit.destroy(); search.destroy(); for (const x of btns) (x.b ?? x.sel).destroy(); viewPair.element.remove(); element.remove(); },
  };
}
