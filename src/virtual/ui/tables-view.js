import { el, t, createColumnTable, VIRTUAL_MIN } from './bridge/editor-ui.mjs';
import { errorText, loadStateText } from './labels.js';
import { wireRowSelect } from './row-select.js';

const cellNode = (c) => {
  const x = c !== null && typeof c === 'object' ? c : { text: c };
  const text = x.text ?? '–';
  return x.title || x.cls ? el('span', x.cls ?? '', { text, title: x.title }) : text;
};
const sortText = (c) => (c !== null && typeof c === 'object' ? c.text : c);
const COLS_PREFIX = 'openknx.cols.virtual.';
function makeTable(tables, name, cols, rows, cls = '') {
  const columns = cols.map((c, i) => ({ key: c.key ?? `c${i}`, title: c.title, grow: c.grow, sample: c.sample, minWidth: c.minWidth }));
  const keyOf = (i) => columns[i].key;
  const items = rows.map((cells) => ({ cells }));
  const host = el('div', `virtual-table-scroll${rows.length >= VIRTUAL_MIN ? ' is-long' : ''} ${cls}`.trim());
  let chosen = null;
  const itemOf = new WeakMap();
  const ct = createColumnTable(host, {
    storeKey: `${COLS_PREFIX}${name}`, cls: 'data-table virtual-table project-devices-table diag-table', columns, items, fitCells: true, virtual: true,
    value: (it, key) => { const v = sortText(it.cells[columns.findIndex((c) => c.key === key)]); const n = Number(v); return v !== '' && v !== null && v !== undefined && !Number.isNaN(n) ? n : String(v ?? ''); },
    onChange: () => ct.update({ items }),
    row: (it) => { const tr = el('tr', it === chosen ? 'selected' : ''); itemOf.set(tr, it); return { tr, cells: Object.fromEntries(it.cells.map((c, i) => [keyOf(i), cellNode(c)])) }; },
  });
  const sel = wireRowSelect(host, { virtual: () => ct.virt, onSelect: (tr) => { chosen = itemOf.get(tr) ?? null; } });
  tables.push({ destroy() { sel.destroy(); ct.destroy(); } });
  return host;
}
const head = (icon, text, count = null) => el('div', 'virtual-subhead', {}, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('span', '', { text: count === null ? text : `${text} (${count})` }));
const hint = (text, cls = '') => el('p', `diag-empty ${cls}`.trim(), { text });

const passText = (n, byTable) => (n === 1 ? t('alle durchlassen') : n === 2 ? t('alle sperren') : byTable);

const sizeText = (size) => (size ? size.replace(' bit', ` ${t('Bit')}`).replace(' byte', ` ${t('Byte')}`) : null);
const PRIORITIES = () => ({ system: t('System'), urgent: t('Dringend'), normal: t('Normal'), low: t('Niedrig') });

function stateLine(data) {
  const names = data.kind === 'coupler'
    ? [[t('Router'), data.lsm.router], [t('Gerät'), data.lsm.device]]
    : [[t('Adresstabelle'), data.lsm.address], [t('Assoziationstabelle'), data.lsm.association], [t('Objekttabelle'), data.lsm.comObject], [t('Applikation'), data.lsm.application]];
  const known = names.filter(([, s]) => s !== null && s !== undefined);
  const parts = known.length ? known.map(([n, s]) => `${n}: ${loadStateText(s)}`) : [`${t('Applikation')}: ${data.loaded ? t('geladen') : t('nicht geladen')}`];
  return el('p', 'diag-empty', { 'data-tables-state': '', text: `${t('Ladezustand')} – ${parts.join(' · ')}` });
}

function deviceBlocks(data, mk) {
  const out = [];
  const at = data.addressTable;
  const gaCount = at.entries.length;
  out.push(head('format-list-numbered', t('Gruppenadresstabelle'), at.present ? gaCount : null));
  if (!at.present) out.push(hint(t('Die Tabellen sind nicht geladen – das Gerät ist ungeladen oder wurde entladen.'), 'is-unloaded'));
  else {
    const rows = [];
    if (at.ia) rows.push([{ text: '0', title: t('Physikalische Adresse des Geräts') }, { text: `${at.ia} (${t('Physikalische Adresse')})`, title: t('Der erste Eintrag der Tabelle ist die Physikalische Adresse des Geräts, keine Gruppenadresse') }]);
    for (const e of at.entries) rows.push([String(e.tsap), e.text ?? t('ungültig')]);
    out.push(rows.length ? mk('groupAddresses', [{ title: t('Nr.'), grow: 0, sample: '00000' }, { title: t('Gruppenadresse'), grow: 1, sample: '31/7/255' }], rows) : hint(t('Die Gruppenadresstabelle ist leer.')));
  }
  out.push(head('link-variant', t('Assoziationen'), at.present ? data.associations.length : null));
  if (!at.present) out.push(hint(t('Ohne geladene Adresstabelle gibt es keine Assoziationen.'), 'is-unloaded'));
  else if (!data.associations.length) out.push(hint(t('Keine Assoziationen programmiert.')));
  else out.push(mk('associations', [{ title: t('Nr.'), grow: 0, sample: '00000' }, { title: t('Gruppenadresse'), grow: 1, sample: '31/7/255' }, { title: t('Objekt (KO-Nr.)'), grow: 0, sample: '00000' }],
    data.associations.map((a) => [String(a.index + 1), a.unused ? t('unbenutzt') : (a.text ?? t('ungültig')), String(a.asap)])));
  if (data.comObjects) {
    const prio = PRIORITIES();
    out.push(head('format-list-bulleted', t('Kommunikationsobjekte'), data.comObjects.length));
    out.push(data.comObjects.length
      ? mk('objects', [{ title: t('KO-Nr.'), grow: 0, sample: '00000' }, { title: t('Priorität'), grow: 0, sample: 'Dringend' }, { title: t('Größe'), grow: 0, sample: '14 Byte' }, { title: t('Konfiguration (roh)'), grow: 1 }],
        data.comObjects.map((c) => [String(c.number), c.priority ? prio[c.priority] : null, sizeText(c.size), { text: c.config, title: t('Konfigurationsoktett bzw. -wort, wie im Gerät gespeichert (die Flags werden nicht gedeutet)') }]))
      : hint(t('Die Objekttabelle ist leer.')));
  }
  return out;
}

const MODE = () => ({ router: t('Router'), repeater: t('Repeater') });

function configBlock(f, mk) {
  const c = f.config;
  const row = (title, main, sub) => [title, main, sub];
  const rows = [
    row(t('Physikalische Adressen'), passText(c.main.phys, t('nach Adresse')), passText(c.sub.phys, t('nach Adresse'))),
    row(t('Gruppen bis 6FFF'), passText(c.main.g6fff, t('nach Filtertabelle')), passText(c.sub.g6fff, t('nach Filtertabelle'))),
    row(t('Gruppen ab 7000'), passText(c.main.g7000, t('nach Filtertabelle')), passText(c.sub.g7000, t('nach Filtertabelle'))),
    row(t('Broadcast'), c.main.bcastLock ? t('gesperrt') : t('durchlassen'), c.sub.bcastLock ? t('gesperrt') : t('durchlassen')),
  ];
  const raw = [];
  const R = { lkdef: 'LKdef (0x011B)', lkgrpconf: 'LKgrpconf (0x011C)', mainCfg: 'Main Cfg', subCfg: 'Sub Cfg', mainGrp: 'Main Grp', subGrp: 'Sub Grp' };
  for (const [k, v] of Object.entries(c.raw)) raw.push(`${R[k] ?? k} ${v}`);
  if (c.lcMode !== null) raw.push(`LcMode (0x0119) ${c.lcMode}`);
  raw.push(`${t('Routerstatus')} ${c.routerStatus}`);
  if (c.filterUse !== null) raw.push(`${t('Filtertabelle benutzen')}: ${c.filterUse ? t('ja') : t('nein')}`);
  return [
    head('router', t('Routing-Konfiguration')),
    mk('routing', [{ title: `${t('Betriebsart')}: ${MODE()[c.mode]}`, grow: 1, minWidth: 160 }, { title: t('Hauptlinie → Linie'), grow: 1, minWidth: 160 }, { title: t('Linie → Hauptlinie'), grow: 1, minWidth: 160 }], rows),
    el('p', 'diag-empty', { 'data-config-raw': '', text: raw.join(' · '), title: t('Rohwerte der Konfiguration, wie im Koppler gespeichert') }),
  ];
}

function rangeText(r) { return r.from === r.to ? r.fromText : `${r.fromText}–${r.toText}`; }

function filterBlocks(data, mk) {
  const f = data.filter;
  const out = configBlock(f, mk);
  out.push(head('filter-outline', t('Filtertabelle'), f.present ? f.count : null));
  if (!f.present) { out.push(hint(t('Die Filtertabelle ist nicht geladen.'), 'is-unloaded')); return out; }
  if (!f.effective) out.push(hint(t('Die Filtertabelle gilt derzeit nicht (Router nicht geladen oder Tabelle abgeschaltet): der Koppler lässt keine Gruppentelegramme nach Tabelle durch.'), 'is-warning'));
  if (!f.count) { out.push(hint(t('Die Filtertabelle ist leer – nach Tabelle werden keine Gruppentelegramme durchgelassen.'))); return out; }
  out.push(mk('filter', [{ title: t('Hauptgruppe'), grow: 0, sample: '00000' }, { title: t('Gruppenadressen'), grow: 1, minWidth: 200 }, { title: t('Anzahl'), grow: 0, sample: '00000' }],
    f.groups.map((g) => [String(g.main), { text: g.ranges.map(rangeText).join(', '), cls: 'wrap' }, String(g.count)])));
  if (f.type === 1) out.push(hint(t('Typ 1: die Tabelle gilt nur für Gruppenadressen bis 6FFF.')));
  return out;
}

export function createTablesView({ api, store, serial, onCount = () => {} }) {
  let alive = true;
  let run = 0;
  let tables = [];
  const content = el('div', 'virtual-tables-content', { 'data-tables': '' });
  const element = el('section', 'virtual-section virtual-tables', { 'data-tables-view': '' }, content);

  function draw(data) {
    const coupler = data.kind === 'coupler';
    onCount(coupler ? (data.filter?.present ? data.filter.count : null) : (data.addressTable?.present ? data.addressTable.entries.length : null));
    for (const x of tables) x.destroy();
    tables = [];
    const mk = (name, cols, rows, cls) => makeTable(tables, name, cols, rows, cls);
    const title = coupler ? t('Filtertabelle und Routing') : t('Gruppenadressen');
    content.replaceChildren(head(coupler ? 'filter-outline' : 'table-network', title), stateLine(data), ...(coupler ? filterBlocks(data, mk) : deviceBlocks(data, mk)));
  }

  async function refresh() {
    const mine = ++run;
    try {
      const data = await api.tables(serial);
      if (alive && mine === run) draw(data);
    } catch (e) {
      if (alive && mine === run) content.replaceChildren(head('table-network', t('Gruppenadressen')), hint(errorText(e), 'is-error'));
    }
  }

  const off = store.on((ev) => { if (alive && (ev.kind === 'tables' || ev.kind === 'load' || ev.kind === 'restarted') && (!ev.key || ev.key === serial)) refresh(); });
  refresh();

  return { element, refresh, destroy() { alive = false; off(); for (const x of tables) x.destroy(); tables = []; element.remove(); } };
}
