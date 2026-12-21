import { el } from './dom.js';
import { t, tn } from './i18n.js';
import { createColumnTable } from './column-table.js';
import { highlightText } from './search-highlight.js';
import { createSearchBox } from './search-box.js';
import { deviceLabel, deviceAddressText, deviceName, deviceDescriptionText } from '../core/device-label.js';
import { singleLine } from '../core/format.js';
import { N_ } from '../core/i18n.js';
import { tunnelsOf } from '../core/tunnels.js';
import { slotName } from './tunnel-slot.js';
import { compileQuery } from '../core/search-query.js';

const FILTER_COLUMNS = [
  { key: 'address', title: N_('Gruppenadresse'), sample: '31/7/255' },
  { key: 'name', title: N_('Name'), grow: 1 },
  { key: 'main', title: N_('Hauptgruppe'), hidden: true },
  { key: 'middle', title: N_('Mittelgruppe'), hidden: true },
  { key: 'reason', title: N_('Grund') },
  { key: 'devices', title: N_('Geräte'), grow: 2 },
  { key: 'parked', title: N_('Geparkt'), tip: N_('Steht nur wegen eines geparkten Geräts in der Tabelle (wie in der ETS5)') },
];

const FILTER_FIELDS = [
  { key: 'ga', aliases: ['adresse', 'address', 'gruppenadresse', 'group'], kind: 'ga', label: N_('Gruppenadresse'), desc: N_('Gruppenadresse (4/1/2; 4/ = Hauptgruppe, 4/1/ = Mittelgruppe)') },
  { key: 'name', kind: 'text', label: N_('Name'), desc: N_('Name der Gruppenadresse') },
  { key: 'hg', aliases: ['hauptgruppe', 'main'], kind: 'text', label: N_('Hauptgruppe'), desc: N_('Name der Hauptgruppe') },
  { key: 'mg', aliases: ['mittelgruppe', 'middle'], kind: 'text', label: N_('Mittelgruppe'), desc: N_('Name der Mittelgruppe') },
  { key: 'pa', aliases: ['phys', 'ia'], kind: 'pa', label: N_('Physikalische Adresse'), desc: N_('Physikalische Adresse der Geräte, die die Gruppenadresse nutzen (1.1.5; 1.1. = Linie; geparkt 1.1.-)') },
  { key: 'geraete', aliases: ['devices', 'geraet', 'device'], kind: 'text', label: N_('Geräte'), desc: N_('Namen der Geräte, die die Gruppenadresse nutzen') },
];
const COLUMN_FIELD = { address: 'ga', name: 'name', main: 'hg', middle: 'mg' };
const some = (v) => (v === '' || v === undefined || v === null ? undefined : v);
const rowGet = (r, k) => {
  switch (k) {
    case 'ga': return some(r.address);
    case 'name': return some(r.name);
    case 'hg': return some(r.mainName);
    case 'mg': return some(r.middleName);
    case 'pa': return r.deviceItems?.length ? r.deviceItems.map((x) => x.addr) : undefined;
    case 'geraete': return r.deviceItems?.some((x) => x.name) ? r.deviceItems.map((x) => x.name).filter(Boolean) : undefined;
    default: return undefined;
  }
};

const KINDS = { line: N_('Linienkoppler (Unterlinie {scope})'), area: N_('Bereichskoppler (Unterbereich {scope})') };
const REASONS = { linked: N_('Verknüpft'), unfiltered: N_('Weiterleiten'), additional: N_('Zusatzadresse') };

function deviceText(dv, parked) {
  return dv ? (parked ? t('{device} (geparkt)', { device: deviceLabel({ ...dv, line: dv.parkedOn }) }) : deviceLabel(dv)) : '';
}

export function createFilterTableView(host, props) {
  const root = el('div', 'filter-table');
  const box = el('div', 'search-box filter-table-search', {}, el('input', '', { type: 'text', placeholder: t('Suchen'), autocomplete: 'off', spellcheck: 'false', 'aria-label': t('In der Filtertabelle suchen') }));
  const tools = el('div', 'filter-table-tools', {}, box);
  const head = el('div', 'filter-table-head');
  const body = el('div', 'filter-table-body');
  const empty = el('p', 'filter-table-empty', { text: t('Keine Gruppenadresse in der Filtertabelle.') });
  const foot = el('div', 'filter-table-foot');
  root.append(tools, head, body, empty);
  const footOut = () => (cur.footHost ?? root);
  host.append(root);
  let table = null;
  let cur = props;
  let text = '';
  let filter = compileQuery('', FILTER_FIELDS, { gaStyle: props.gaStyle });
  const search = createSearchBox(box, { history: false, fields: FILTER_FIELDS, gaStyle: props.gaStyle, onChange: (v, query) => { text = v; filter = query ?? compileQuery(v, FILTER_FIELDS, { gaStyle: cur.gaStyle }); render(); } });

  const rows = (result, devices) => {
    const byId = new Map((devices ?? []).map((d) => [d.id, d]));
    return result.entries.map((e) => {
      const seen = new Map();
      for (const q of e.quelle) { const k = q.tunnel !== undefined ? `${q.device}#${q.tunnel}` : q.device; if (!seen.has(k)) seen.set(k, { id: q.device, parked: q.parked, tunnel: q.tunnel }); }
      const deviceItems = [...seen.values()].map(({ id, parked, tunnel }) => {
        const dv = byId.get(id);
        if (!dv) return null;
        const tunnelText = tunnel === undefined ? '' : ` – ${slotName(tunnelsOf(dv)[tunnel], tunnel)}`;
        const full = deviceText(dv, parked) + tunnelText;
        const label = deviceLabel(parked ? { ...dv, line: dv.parkedOn } : dv);
        return { addr: deviceAddressText(parked ? { ...dv, line: dv.parkedOn } : dv), desc: deviceDescriptionText(dv), name: deviceName(dv), suffix: full.startsWith(label) ? full.slice(label.length) : '', full };
      }).filter(Boolean);
      const list = deviceItems.map((x) => x.full);
      return {
        id: e.ga.id, number: e.ga.number, address: e.ga.text, name: e.ga.name,
        mainName: e.ga.main?.name ?? '', middleName: e.ga.middle?.name ?? '', deviceItems,
        mainPrefix: e.ga.main ? `${e.ga.main.address}${e.ga.main.name ? ' ' : ''}` : '',
        middlePrefix: e.ga.middle ? `${e.ga.main?.address}/${e.ga.middle.address}${e.ga.middle.name ? ' ' : ''}` : '',
        main: e.ga.main ? `${e.ga.main.address} ${e.ga.main.name}`.trim() : '', middle: e.ga.middle ? `${e.ga.main?.address}/${e.ga.middle.address} ${e.ga.middle.name}`.trim() : '',
        reason: t(REASONS[e.grund]), devices: list.join(', '), parked: e.parked ? t('Geparkt') : '', isParked: e.parked,
      };
    });
  };

  function pieces(text, field) {
    const s = singleLine(text);
    if (filter.empty || !field) return [s];
    return [highlightText(s, { query: filter, field })];
  }
  function mark(text, column, prefix = '') {
    if (filter.empty) return prefix + singleLine(text);
    const frag = document.createDocumentFragment();
    frag.append(prefix, ...pieces(text, COLUMN_FIELD[column]));
    return frag;
  }
  function devicesCell(items) {
    if (filter.empty) return items.map((x) => x.full).join(', ');
    const frag = document.createDocumentFragment();
    items.forEach((x, i) => {
      if (i) frag.append(', ');
      frag.append(...pieces(x.addr, 'pa'), ...(x.desc ? [' ', x.desc] : []), ...(x.name ? [' ', ...pieces(x.name, 'geraete')] : []), x.suffix);
    });
    return frag;
  }
  const matches = (r) => filter.empty || filter.match((k) => rowGet(r, k));

  function render() {
    const { result, devices } = cur;
    table?.destroy();
    table = null;
    body.replaceChildren();
    foot.replaceChildren();
    footOut().append(foot);
    root.hidden = false;
    if (!result) { root.hidden = true; foot.remove(); return; }
    head.textContent = t(KINDS[result.kind], { scope: result.scope });
    const all = rows(result, devices);
    const items = all.filter(matches);
    table = createColumnTable(body, {
      storeKey: 'openknx.cols.filtertable', cls: 'data-table project-devices-table filter-table-grid', columns: FILTER_COLUMNS.filter((c) => !(c.key === 'parked' && result.ets6)).map((c) => ({ ...c, title: t(c.title), ...(c.tip && { tip: t(c.tip) }) })),
      items, fitCells: true, defaultSort: { key: 'address', dir: 1 }, onChange: render,
      search: filter.empty ? null : { query: filter, fields: {} },
      value: (r, k) => (k === 'address' ? r.number : String(r[k] ?? '').toLocaleLowerCase('de')),
      row: (r) => ({ tr: el('tr', r.isParked ? 'is-parked' : '', { 'data-ga': r.id ?? `#${r.number}` }), cells: { address: mark(r.address, 'address'), name: mark(r.name, 'name'), main: mark(r.mainName, 'main', r.mainPrefix), middle: mark(r.middleName, 'middle', r.middlePrefix), reason: r.reason, devices: devicesCell(r.deviceItems), parked: r.parked } }),
    });
    empty.hidden = items.length > 0;
    empty.textContent = all.length ? t('Keine Treffer.') : t('Keine Gruppenadresse in der Filtertabelle.');
    body.hidden = !items.length;
    foot.append(el('span', 'filter-table-count', { text: !filter.empty ? t('{n} von {gesamt} Gruppenadressen', { n: items.length, gesamt: all.length }) : tn(items.length, '1 Gruppenadresse', '{n} Gruppenadressen') }));
    if (result.high) foot.append(el('span', 'filter-table-note', { text: tn(result.high, '1 Gruppenadresse der Hauptgruppen ab 14 steht nicht in der Tabelle (die Weiterleitung steuert ein Parameter des Kopplers).', '{n} Gruppenadressen der Hauptgruppen ab 14 stehen nicht in der Tabelle (die Weiterleitung steuert ein Parameter des Kopplers).') }));
    const parked = all.filter((r) => r.isParked).length;
    if (parked) foot.append(el('span', 'filter-table-note', { text: tn(parked, '1 Eintrag steht nur wegen eines geparkten Geräts in der Tabelle (wie in der ETS5).', '{n} Einträge stehen nur wegen geparkter Geräte in der Tabelle (wie in der ETS5).') }));
  }

  render();
  return {
    update(next) {
      const style = cur.gaStyle;
      cur = { ...cur, ...next };
      if (cur.gaStyle !== style) { search.update({ gaStyle: cur.gaStyle }); filter = compileQuery(text, FILTER_FIELDS, { gaStyle: cur.gaStyle }); }
      render();
    },
    query: () => text,
    destroy() { table?.destroy(); search.destroy(); foot.remove(); root.remove(); },
  };
}
