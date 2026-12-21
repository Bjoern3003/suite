import { singleLine } from '../core/format.js';
import { ONLINE_FIELDS, compileOnline } from '../core/online-search.js';
import { appProgramKey } from '../core/etsapp-match.js';
import { ETS5_SCHEMA, etsClassOf } from '../core/schema-caps.js';
import { el } from './dom.js';
import { columnState, sortHeader } from './column-table.js';
import { buildTableHead, highlightText } from './catalog-table.js';
import { ask, messageBlocks } from './dialog.js';
import { downloadOnline } from './online-download.js';
import { createSearchBox } from './search-box.js';
import { uiSelect } from './ui-select.js';
import { t, tn, locale } from './i18n.js';
import { OPENKNX_COLS_KEY, OPENKNX_COLUMNS, versionText, cellText, filterItems, sortItems, filterByCategory, categoryOptions, applicationOptions, categoryText, nameTitle, isDeprecated } from './online-openknx.js';
import { PRODUCT_SEARCH_COLS_KEY, PRODUCT_SEARCH_COLS_LEGACY_KEY, PRODUCT_SEARCH_COLUMNS, PRODUCT_SEARCH_FIELD, PRODUCT_SEARCH_MIN, PRODUCT_SEARCH_PAGE, PRODUCT_SEARCH_DEBOUNCE_MS, cellText as productSearchCell, cellTitle as productSearchTitle } from './online-product-search.js';
import { formatShortcut } from './keys.js';
import { multiSelectTip } from './key-chips.js';
import { setTip } from './tooltip.js';
import { createTableSelection } from './table-select.js';
import { N_ } from '../core/i18n.js';
import { guardDialogEsc } from './dialog-search.js';
import { createDialogFrame } from './dialog-frame.js';

const LIMIT = 500;
const DEBOUNCE_MS = 200;
const PRODUCT_SEARCH_CONFIRM_FROM = 10;
const COLS_KEY = 'openknx.cols.onlineCatalog';
const COLUMNS = [
  { key: 'manufacturer', title: N_('Hersteller'), w: 140 },
  { key: 'name', title: N_('Name'), w: 200 },
  { key: 'order', title: N_('Bestellnummer'), w: 130 },
  { key: 'medium', title: N_('Medientyp'), w: 70 },
  { key: 'application', title: N_('Applikation'), w: 170 },
  { key: 'version', title: N_('Version'), w: 96 },
  { key: 'catalog', title: N_('Status'), w: 96 },
];

const COLUMN_FIELD = { manufacturer: 'hersteller', name: 'name', order: 'bestellnr', medium: 'medium', application: 'applikation' };
const OPENKNX_FIELD = { name: 'name', version: 'bestellnr', description: 'applikation', file: 'bestellnr' };

const fmtN = (n) => Number(n ?? 0).toLocaleString(locale());

export function createOnlineCatalogDialog(host, props = {}) {
  let p = { ...props };
  const ac = new AbortController();
  const on = (target, type, fn, capture = false) => target.addEventListener(type, fn, { signal: ac.signal, capture });
  const O = {
    market: '', markets: [], status: null,
    manufacturer: '', manufacturers: [],
    switching: false,
    query: '', q: compileOnline(''), shownQ: compileOnline(''), items: [], total: 0,
    have: new Map(),
    busy: null,
    progress: null,
    job: null,
    cancelled: false,
  };
  const sources = !!p.openknx;
  let src = sources ? '' : 'knx';
  const OK = { state: null, items: [], query: '', q: compileOnline(''), shown: [], started: false, sort: null, category: '', application: '' };
  const productSearchOn = sources && !!p.productSearch;
  const RK = { items: [], total: 0, next: 0, manufacturer: '', manufacturers: [], query: '', q: compileOnline(''), shownQ: compileOnline(''), started: false, searching: false, noList: false };
  const mem = { knx: null, openknx: null, productSearch: null };
  let knxStarted = false;
  let closed = false;
  let searchGen = 0;
  let timer = null;
  let marketGen = 0;
  let prompt = null;
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  const api = () => p.api.onlineCatalog;

  const frame = createDialogFrame({ kind: 'info', size: 'xl', title: t('Online-Katalog'), icon: 'cloud-search-outline', bar: true, className: 'online-dialog', enterSubmits: false, escape: false, onCancel: () => done() });
  const dlg = frame.dialog;
  const select = uiSelect('tool-select online-market', { 'aria-label': t('Markt'), disabled: true }, [{ value: '', label: t('Deutschland') }]);
  const mfrSelect = uiSelect('tool-select online-manufacturer', { 'aria-label': t('Hersteller'), disabled: true }, [{ value: '', label: t('Alle Hersteller') }], { search: true });
  select.title = t('Markt');
  mfrSelect.title = t('Hersteller');
  const catSelect = uiSelect('tool-select online-category', { 'aria-label': t('Kategorie'), disabled: true }, [{ value: '', label: t('Alle Kategorien') }]);
  const appSelect = uiSelect('tool-select online-application', { 'aria-label': t('Anwendung'), disabled: true }, [{ value: '', label: t('Alle Anwendungen') }], { search: true });
  catSelect.title = t('Kategorie');
  appSelect.title = t('Anwendung');
  const sourceSelect = sources ? uiSelect('tool-select online-source', { 'aria-label': t('Quelle') }, [
    { value: 'openknx', label: t('OpenKNX'), icon: () => el('span', 'mdi mdi-cloud-outline', { 'aria-hidden': 'true' }) },
    { value: 'knx', label: t('KNX Association'), icon: () => el('span', 'mdi mdi-earth', { 'aria-hidden': 'true' }) },
    ...(productSearchOn ? [{ value: 'productSearch', label: t('KNX Product Search Database'), icon: () => el('span', 'mdi mdi-magnify', { 'aria-hidden': 'true' }) }] : []),
  ], { placeholder: t('Bitte wählen …') }) : null;
  if (sourceSelect) { sourceSelect.value = ''; sourceSelect.title = t('Quelle'); }
  const box = el('div', 'search-box online-search', {},
    el('input', '', { id: 'online-catalog-search', type: 'text', placeholder: t('Suchen'), autocomplete: 'off', spellcheck: 'false' }));
  const refreshBtn = el('button', 'tool-btn is-framed online-refresh', { type: 'button', title: t('Index des gewählten Markts neu laden') },
    el('span', 'mdi mdi-refresh', { 'aria-hidden': 'true' }), el('span', '', { text: t('Aktualisieren') }));
  frame.bar.classList.add('online-tools');
  frame.bar.append(...(sourceSelect ? [el('label', 'online-source-label', {}, sourceSelect), el('label', 'online-category-label', {}, catSelect), el('label', 'online-application-label', {}, appSelect)] : []),
    el('label', 'online-market-label', {}, select), el('label', 'online-manufacturer-label', {}, mfrSelect), box, refreshBtn);
  const list = el('div', 'online-list', { tabindex: '0' });
  const pick = el('div', 'online-pick', { text: t('Quelle oben wählen – Suche, Filter und Liste erscheinen danach.') });
  frame.body.append(list, ...(sources ? [pick] : []));
  const info = frame.statusEl;
  const loadBtn = el('button', 'msg-btn is-primary online-load', { type: 'button', text: t('In den Katalog laden') });
  const closeBtn = el('button', 'msg-btn', { type: 'button', text: t('Schließen') });
  frame.setButtons([loadBtn, closeBtn]);
  let columns = null;
  let idMap = new Map();
  const sel = createTableSelection(list, {
    attr: 'data-id', rowSel: 'tbody tr.data-row', parseId: (v) => idMap.get(v) ?? v,
    onChange: () => syncButtons(),
    onOpen: () => { loadSelected(); },
    keyHandlers: { onOpen: () => { loadSelected(); } },
  });
  const search = createSearchBox(box, { history: false, fields: ONLINE_FIELDS, onChange: (v, query) => {
    if (src === 'openknx') { OK.query = v; OK.q = query ?? compileOnline(v); schedule(); return; }
    if (src === 'productSearch') { RK.query = v; RK.q = query ?? compileOnline(v); schedule(); return; }
    O.query = v; O.q = query ?? compileOnline(v); schedule();
  } });

  const marketName = (m) => {
    const lang = String(p.lang?.() ?? '').toLowerCase();
    const names = m.names ?? {};
    const key = Object.keys(names).find((k) => k.toLowerCase() === lang) ?? Object.keys(names).find((k) => k.toLowerCase().split('-')[0] === lang.split('-')[0]);
    return (key && names[key]) || m.name || m.id;
  };
  function drawMarkets() {
    const ms = O.markets.length ? O.markets : [{ id: O.market, name: t('Deutschland') }];
    select.setOptions(ms.map((m) => ({ value: m.id, label: marketName(m) })));
    select.value = O.market;
    select.disabled = !O.markets.length || !!O.busy || O.switching;
  }
  const mfrList = () => (src === 'productSearch' ? RK.manufacturers : O.manufacturers);
  const mfrValue = () => (src === 'productSearch' ? RK.manufacturer : O.manufacturer);
  function drawManufacturers() {
    mfrSelect.setOptions([{ value: '', label: t('Alle Hersteller') },
      ...mfrList().map((m) => ({ value: String(m.id), label: m.count === undefined ? `${m.name} (${m.id})` : `${m.name} (${fmtN(m.count)})` }))]);
    mfrSelect.value = mfrValue();
    mfrSelect.disabled = !mfrList().length || !!O.busy || O.switching;
  }

  function isHave(it) { return !!it.app && O.have.has(it.app); }
  function versionCell(it) {
    const v = singleLine(it.version ?? '');
    const haveSchema = isHave(it) ? O.have.get(it.app) : null;
    const old = haveSchema == null && Number(it.schema) > 0 && Number(it.schema) < ETS5_SCHEMA;
    const schema = haveSchema ?? (old ? ETS5_SCHEMA : it.schema) ?? null;
    const cls = etsClassOf(schema);
    if (!cls) return { text: v, title: [v, t('Schema der Produktdaten unbekannt – Index aktualisieren')].filter(Boolean).join('\n') };
    const hint = t('Produktdaten im Schema {schema} ({ets})', { schema, ets: cls });
    return { text: v ? `${v} · ${cls}` : cls, title: [v, hint, old ? t('Einträge mit älteren Produktdaten liefert der KNX-Server als Schema 20.') : ''].filter(Boolean).join('\n') };
  }
  const rowsNow = () => (src === 'openknx' ? OK.shown : src === 'productSearch' ? RK.items : O.items);
  const picked = () => rowsNow().filter((x) => sel.has(x.id));

  let prog = null;
  function drawInfo() {
    if (O.busy) {
      const pr = O.progress ?? { text: '', fraction: null };
      if (!prog) {
        prog = { text: el('span', 'online-progress-text'), fill: el('div', 'online-bar-fill') };
        const cancel = el('button', 'msg-btn online-cancel', { type: 'button', text: t('Abbrechen') });
        on(cancel, 'click', cancelJob);
        info.replaceChildren(el('div', 'online-progress', {}, prog.text, el('div', 'online-bar', {}, prog.fill), cancel));
      }
      prog.text.textContent = pr.text;
      prog.fill.style.width = `${Math.round((pr.fraction ?? 0) * 100)}%`;
      return;
    }
    prog = null;
    if (!src) { info.replaceChildren(); return; }
    if (src === 'openknx') { info.replaceChildren(el('span', 'online-status', { text: openInfoParts().join(' · ') })); return; }
    if (src === 'productSearch') { info.replaceChildren(el('span', 'online-status', { text: productSearchInfoParts().join(' · ') })); return; }
    const parts = [];
    const st = O.status;
    if (st?.fetchedAt) {
      parts.push(t('Stand: {datum}', { datum: new Date(st.fetchedAt).toLocaleDateString(locale()) }));
      parts.push(tn(st.count, '1 Produkt', '{n} Produkte', { n: fmtN(st.count) }));
    }
    if (O.query.trim() || O.manufacturer) {
      parts.push(O.total > O.items.length
        ? t('{n} von {gesamt} Treffern – Suche eingrenzen', { n: fmtN(O.items.length), gesamt: fmtN(O.total) })
        : tn(O.total, '1 Treffer', '{n} Treffer', { n: fmtN(O.total) }));
    }
    info.replaceChildren(el('span', 'online-status', { text: parts.join(' · ') }));
  }

  function highlight(text, field) {
    return highlightText(text, { query: O.shownQ, field, sep: field === 'medium' ? ',' : null });
  }

  function drawList() {
    columns?.destroy();
    columns = null;
    if (src === 'openknx') { drawOpenList(); return; }
    if (src === 'productSearch') { drawProductSearchList(); return; }
    idMap = new Map(O.items.map((x) => [String(x.id), x.id]));
    if (!O.items.length) {
      list.replaceChildren(el('div', 'online-empty', { text: O.query.trim() || O.manufacturer ? t('Keine Treffer.') : t('Suchbegriff eingeben oder einen Hersteller wählen (Bestellnummer, Produkt- oder Applikationsname)') }));
      return;
    }
    const st = columnState(COLS_KEY, COLUMNS);
    const allCols = COLUMNS.map((c) => ({ ...c, title: t(c.title) }));
    const byKey = new Map(allCols.map((c) => [c.key, c]));
    const cols = st.order.filter((k) => !st.hidden.has(k)).map((k) => byKey.get(k));
    const table = el('table', `cat-table online-table${!O.shownQ.empty ? ' is-filtered' : ''}`);
    columns = buildTableHead(table, {
      cols, allCols, st, onChange: drawList,
      makeTh: (c) => el('th', '', { 'data-key': c.key }, el('span', '', { text: c.title })),
    }).columns;
    const tb = el('tbody');
    O.items.forEach((it, i) => {
      const tr = el('tr', `data-row${i % 2 ? ' odd' : ''}${sel.has(it.id) ? ' selected' : ''}`, { 'data-id': it.id, tabindex: '0' },
        el('td', 'icon-col', {}, el('span', `secure-icon mdi mdi-shield-lock${it.secure ? '' : ' is-off'}`, { title: it.secure ? 'KNX Secure' : t('kein KNX Secure') })));
      for (const c of cols) {
        if (c.key === 'catalog') {
          tr.append(el('td', 'online-state', {}, ...(isHave(it) ? [el('span', 'mdi mdi-check', { 'aria-hidden': 'true' }), el('span', '', { text: t('Im Katalog') })] : [])));
          continue;
        }
        if (c.key === 'version') {
          const vc = versionCell(it);
          tr.append(el('td', 'online-version', { title: vc.title }, document.createTextNode(vc.text)));
          continue;
        }
        const v = c.key === 'order' ? it.order : it[c.key];
        tr.append(el('td', '', { title: singleLine(v ?? '') }, COLUMN_FIELD[c.key] ? highlight(v ?? '', COLUMN_FIELD[c.key]) : document.createTextNode(singleLine(v ?? ''))));
      }
      tr.append(el('td', 'fill'));
      tb.append(tr);
    });
    table.append(tb);
    list.replaceChildren(table);
    sel.sync();
  }

  function syncButtons() {
    const n = sel.count();
    loadBtn.disabled = !!O.busy || !n;
    const loadText = O.busy ? t('Bitte warten, bis der laufende Vorgang beendet ist.')
      : !n ? t('Produkte in der Liste markieren (Mehrfachauswahl mit {mod}/{shift})', { mod: formatShortcut('mod'), shift: formatShortcut('shift') })
        : tn(n, '1 markiertes Produkt in den Katalog laden', '{n} markierte Produkte in den Katalog laden');
    loadBtn.title = loadText;
    setTip(loadBtn, () => (!O.busy && !n ? multiSelectTip(t('Produkte in der Liste markieren')) : loadText), { label: loadText });
    refreshBtn.disabled = !!O.busy || O.switching;
    if (sourceSelect) sourceSelect.disabled = !!O.busy || O.switching;
    catSelect.disabled = catSelect.options.length < 2 || !!O.busy || O.switching;
    appSelect.disabled = appSelect.options.length < 2 || !!O.busy || O.switching;
    select.disabled = !O.markets.length || !!O.busy || O.switching;
    mfrSelect.disabled = !mfrList().length || !!O.busy || O.switching;
  }
  const fail = (e) => ask(String(e?.message ?? e), { title: t('Online-Katalog'), kind: 'error', icon: 'alert-outline', buttons: [{ label: t('OK'), value: true, primary: true }] });

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(runSearch, src === 'productSearch' ? PRODUCT_SEARCH_DEBOUNCE_MS : DEBOUNCE_MS);
  }
  async function runSearch() {
    clearTimeout(timer);
    if (src === 'openknx') { filterOpen(); drawList(); drawInfo(); syncButtons(); return; }
    if (src === 'productSearch') { await runProductSearchSearch(false); return; }
    const gen = ++searchGen;
    const q = O.q;
    search.setError(null);
    if (q.empty && !O.manufacturer) { O.items = []; O.total = 0; O.shownQ = q; sel.clear(); finishSearch(); return; }
    let r;
    try {
      r = await api().search(O.market, O.query, { lang: p.lang?.(), limit: LIMIT, ...(O.manufacturer && { manufacturer: /^\d+$/.test(O.manufacturer) ? Number(O.manufacturer) : O.manufacturer }) });
    } catch (e) {
      if (gen !== searchGen || closed) return;
      if (e?.data?.code === 'onlineCatalog.tooCostly') search.setError(t('Suche zu aufwendig – bitte den Ausdruck vereinfachen'));
      else if (!O.busy) await fail(e);
      r = { total: 0, items: [] };
    }
    if (gen !== searchGen || closed) return;
    O.shownQ = q;
    O.items = r.items ?? [];
    O.total = r.total ?? O.items.length;
    sel.prune(O.items.map((x) => x.id));
    finishSearch();
  }
  function finishSearch() {
    drawList();
    drawInfo();
    syncButtons();
  }

  async function loadHave() {
    try {
      const entries = (await p.catalogList?.()) ?? [];
      const have = new Map();
      for (const e of entries) {
        const schema = Number.isFinite(Number(e.schema)) && e.schema !== null && e.schema !== '' ? Number(e.schema) : null;
        for (const a of e.apps ?? []) {
          const key = appProgramKey(a.id);
          if (key) have.set(key, Math.max(have.get(key) ?? 0, schema ?? 0) || null);
        }
      }
      O.have = have;
    } catch { O.have = new Map(); }
  }
  function takeStatus(st) {
    O.status = st;
    O.market = st.market ?? O.market;
    O.markets = st.markets ?? O.markets;
    O.manufacturers = st.manufacturerList ?? [];
    if (O.manufacturer && !O.manufacturers.some((m) => String(m.id) === O.manufacturer)) O.manufacturer = '';
    drawMarkets();
    drawManufacturers();
  }
  function cancelJob() {
    O.cancelled = true;
    O.job?.abort();
  }
  const stepText = (pr) => {
    const x = pr?.steps?.index;
    if (pr?.step === 'markets') return { text: t('Märkte werden geladen …'), fraction: null };
    if (pr?.step === 'save') return { text: t('Index wird gespeichert …'), fraction: 1 };
    if (x?.total) return { text: t('Index wird geladen: {i} von {n} Herstellern', { i: fmtN(x.done), n: fmtN(x.total) }), fraction: x.done / x.total };
    return { text: t('Index wird geladen …'), fraction: null };
  };
  async function refreshIndex() {
    if (O.busy || O.switching) return;
    marketGen++;
    O.busy = 'refresh';
    O.cancelled = false;
    O.job = new AbortController();
    O.progress = { text: t('Index wird geladen …'), fraction: null };
    drawInfo();
    syncButtons();
    const market = O.market;
    try {
      const st = await api().refresh(market, {
        signal: O.job.signal,
        onProgress: (pr) => { if (closed) return; O.progress = stepText(pr); drawInfo(); },
      });
      if (!closed) takeStatus(st);
    } catch (e) {
      if (!closed && !O.job.signal.aborted && !O.cancelled) { O.busy = null; await fail(e); }
    } finally {
      O.job = null;
      O.busy = null;
      O.progress = null;
    }
    if (closed) return;
    drawInfo();
    syncButtons();
    await runSearch();
  }
  async function useMarket(id) {
    if (O.busy || O.switching) { select.value = O.market; return; }
    const gen = ++marketGen;
    O.switching = true;
    syncButtons();
    let st;
    try {
      st = await api().status(id);
    } catch (e) {
      O.switching = false;
      if (closed || gen !== marketGen) return;
      select.value = O.market;
      syncButtons();
      await fail(e);
      return;
    }
    O.switching = false;
    if (closed || gen !== marketGen) return;
    O.manufacturer = '';
    takeStatus(st);
    sel.clear();
    O.items = [];
    O.total = 0;
    drawList();
    if (!O.status.fetchedAt) { await refreshIndex(); return; }
    drawInfo();
    syncButtons();
    await runSearch();
  }

  async function loadSelected() {
    if (O.busy || O.switching || !sel.count() || closed) return;
    if (src === 'openknx') { await loadOpenknx(); return; }
    if (src === 'productSearch') { await loadProductSearch(); return; }
    const chosen = picked();
    if (!chosen.length) return;
    O.busy = 'download';
    O.cancelled = false;
    O.job = new AbortController();
    O.progress = { text: '', fraction: 0 };
    drawInfo();
    syncButtons();
    let files = [];
    let bad = [];
    try {
      ({ files, bad } = await downloadOnline({
        api: api(), market: O.market, items: chosen, lang: () => p.lang?.(), signal: O.job.signal, stopped: () => closed || O.cancelled,
        onProgress: (i, n) => { O.progress = { text: t('Lade {i} von {n} …', { i: i + 1, n }), fraction: i / n }; drawInfo(); },
        onPrompt: (d) => { prompt = d; },
      }));
    } finally {
      O.job = null;
      O.busy = null;
      O.progress = null;
    }
    if (closed) return;
    drawInfo();
    syncButtons();
    if (bad.length) {
      await ask(tn(bad.length, 'Ein Produkt konnte nicht geladen werden.', '{n} Produkte konnten nicht geladen werden.'), {
        title: t('Online-Katalog'), kind: 'error', icon: 'alert-outline', content: messageBlocks([{ items: bad }]), buttons: [{ label: t('OK'), value: true, primary: true }],
      });
    }
    if (closed || !files.length) return;
    await p.importFiles?.(files);
    if (closed) return;
    await loadHave();
    if (closed) return;
    drawList();
    syncButtons();
  }

  const openInfoParts = () => {
    const parts = [];
    const st = OK.state;
    if (st?.updatedAt) parts.push(t('Stand: {datum}', { datum: new Date(st.updatedAt).toLocaleDateString(locale()) }));
    if (st) parts.push(tn(OK.shown.length, '1 Release', '{n} Releases', { n: fmtN(OK.shown.length) }));
    if (st?.error) parts.push(t('Quelle nicht erreichbar – gespeicherter Stand'));
    return parts;
  };
  const openSort = {
    get sort() { return OK.sort; },
    toggle(key) { OK.sort = OK.sort?.key !== key ? { key, dir: 1 } : OK.sort.dir > 0 ? { key, dir: -1 } : null; },
  };
  function drawOpenFilters() {
    const cats = categoryOptions(OK.items);
    if (OK.category && !cats.includes(OK.category)) OK.category = '';
    const apps = applicationOptions(OK.items, OK.category);
    if (OK.application && !apps.some((a) => a.value === OK.application)) OK.application = '';
    catSelect.setOptions([{ value: '', label: t('Alle Kategorien') }, ...cats.map((v) => ({ value: v, label: categoryText(v) }))]);
    catSelect.value = OK.category;
    appSelect.setOptions([{ value: '', label: t('Alle Anwendungen') }, ...apps]);
    appSelect.value = OK.application;
    catSelect.disabled = !cats.length || !!O.busy || O.switching;
    appSelect.disabled = !apps.length || !!O.busy || O.switching;
  }
  function filterOpen() {
    OK.shown = sortItems(filterItems(filterByCategory(OK.items, OK.category, OK.application), OK.q), OK.sort);
    sel.prune(OK.shown.map((x) => x.id));
  }
  function onFilterChange() {
    filterOpen();
    drawList();
    drawInfo();
    syncButtons();
  }
  function takeOpen(st) {
    OK.state = st;
    OK.items = st?.items ?? [];
    drawOpenFilters();
    filterOpen();
  }
  function drawOpenList() {
    idMap = new Map(OK.shown.map((x) => [String(x.id), x.id]));
    if (!OK.shown.length) {
      list.replaceChildren(el('div', 'online-empty', { text: !OK.items.length ? t('Der OpenKNX-Katalog enthält noch keine Releases – „Aktualisieren“ lädt ihn aus dem Netz.') : t('Keine Treffer.') }));
      return;
    }
    const st = columnState(OPENKNX_COLS_KEY, OPENKNX_COLUMNS);
    const allCols = OPENKNX_COLUMNS.map((c) => ({ ...c, title: t(c.title) }));
    const byKey = new Map(allCols.map((c) => [c.key, c]));
    const cols = st.order.filter((k) => !st.hidden.has(k)).map((k) => byKey.get(k));
    const table = el('table', `cat-table online-table${!OK.q.empty ? ' is-filtered' : ''}`);
    columns = buildTableHead(table, {
      cols, allCols, st, onChange: drawList,
      makeTh: (c) => {
        const th = el('th', '', { 'data-key': c.key, ...(OK.sort?.key === c.key ? { 'aria-sort': OK.sort.dir > 0 ? 'ascending' : 'descending' } : {}) }, el('span', '', { text: c.title }));
        sortHeader(th, c.key, openSort, () => { filterOpen(); drawList(); });
        return th;
      },
    }).columns;
    const tb = el('tbody');
    OK.shown.forEach((it, i) => {
      const tr = el('tr', `data-row${i % 2 ? ' odd' : ''}${sel.has(it.id) ? ' selected' : ''}`, { 'data-id': it.id, tabindex: '0' },
        el('td', 'icon-col', {}, el('span', `mdi ${it.cached ? 'mdi-download-circle-outline' : 'mdi-cloud-outline'}`, { title: it.cached ? t('Release schon geladen') : t('Release wird beim Laden aus dem Netz geholt') })));
      for (const c of cols) {
        const v = cellText(it, c.key);
        const old = c.key === 'name' && (isDeprecated(it) || it.archived);
        tr.append(el('td', c.key === 'version' ? 'online-version' : '', { title: c.key === 'name' ? nameTitle(it) : singleLine(v) }, ...(old ? [el('span', 'mdi mdi-archive-outline online-deprecated', { 'aria-hidden': 'true' })] : []), OPENKNX_FIELD[c.key] ? highlightText(v, { query: OK.q, field: OPENKNX_FIELD[c.key] }) : document.createTextNode(singleLine(v))));
      }
      tr.append(el('td', 'fill'));
      tb.append(tr);
    });
    table.append(tb);
    list.replaceChildren(table);
    sel.sync();
  }
  async function refreshOpenknx(force) {
    if (O.busy || O.switching || closed) return;
    O.busy = 'refresh';
    O.cancelled = false;
    O.job = new AbortController();
    O.progress = { text: force ? t('OpenKNX-Katalog wird geladen …') : t('OpenKNX-Katalog wird gelesen …'), fraction: null };
    drawInfo();
    syncButtons();
    try {
      let st;
      if (force) st = await p.api.openknxCatalog.refresh({ force: true });
      else {
        st = await p.api.openknxCatalog.list();
        if (!closed && !st?.updatedAt) {
          O.progress = { text: t('OpenKNX-Katalog wird geladen …'), fraction: null };
          drawInfo();
          st = await p.api.openknxCatalog.refresh({ force: false });
        }
      }
      if (!closed) takeOpen(st);
    } catch (e) {
      if (!closed) { O.busy = null; await fail(e); }
    } finally {
      O.job = null;
      O.busy = null;
      O.progress = null;
    }
    if (closed) return;
    drawList();
    drawInfo();
    syncButtons();
  }
  async function loadOpenknx() {
    const chosen = picked();
    if (!chosen.length) return;
    O.busy = 'download';
    O.cancelled = false;
    O.job = new AbortController();
    O.progress = { text: '', fraction: 0 };
    drawInfo();
    syncButtons();
    const files = []; const bad = []; const warnings = [];
    try {
      for (let i = 0; i < chosen.length; i++) {
        if (closed || O.cancelled) break;
        const it = chosen[i];
        O.progress = { text: t('Lade {i} von {n}: {name} {version} …', { i: i + 1, n: chosen.length, name: it.name ?? it.key, version: versionText(it) }), fraction: i / chosen.length };
        drawInfo();
        try {
          const r = await p.api.openknxCatalog.download({ key: it.key, tag: it.tag, asset: it.asset?.name }, { signal: O.job.signal });
          files.push(new File([r.blob], r.name));
          for (const w of r.warnings ?? []) if (!warnings.includes(w)) warnings.push(w);
          it.cached = true;
        } catch (e) {
          if (O.job.signal.aborted || closed) break;
          bad.push(`${it.name ?? it.key} ${versionText(it)}: ${e?.message ?? e}`);
        }
      }
    } finally {
      O.job = null;
      O.busy = null;
      O.progress = null;
    }
    if (closed) return;
    drawInfo();
    syncButtons();
    if (bad.length) {
      await ask(tn(bad.length, 'Ein Produkt konnte nicht geladen werden.', '{n} Produkte konnten nicht geladen werden.'), {
        title: t('Online-Katalog'), kind: 'error', icon: 'alert-outline', content: messageBlocks([{ items: bad }]), buttons: [{ label: t('OK'), value: true, primary: true }],
      });
    }
    if (closed || !files.length) return;
    await p.importFiles?.(files);
    if (closed) return;
    if (warnings.length) {
      await ask(t('Hinweise zum Bau der knxprod aus dem Release'), {
        title: t('Online-Katalog'), kind: 'warning', icon: 'alert-outline', content: messageBlocks([{ items: warnings }]), buttons: [{ label: t('OK'), value: true, primary: true }],
      });
    }
    if (closed) return;
    drawList();
    syncButtons();
  }

  const productSearchCode = (e) => String(e?.data?.code ?? '');
  const productSearchReady = () => RK.query.trim().length >= PRODUCT_SEARCH_MIN || !!RK.manufacturer;
  const productSearchInfoParts = () => {
    const parts = [];
    if (RK.noList) parts.push(t('Keine Herstellerliste verfügbar – Filter per „Hersteller:0008“ in der Suche'));
    if (productSearchReady()) {
      parts.push(RK.total > RK.items.length
        ? t('{n} von {gesamt} Treffern', { n: fmtN(RK.items.length), gesamt: fmtN(RK.total) })
        : tn(RK.total, '1 Treffer', '{n} Treffer', { n: fmtN(RK.total) }));
    }
    return parts;
  };
  const productSearchMoreLeft = () => RK.next < RK.total;
  function drawProductSearchList() {
    const scroll = list.scrollTop;
    idMap = new Map(RK.items.map((x) => [String(x.id), x.id]));
    if (!RK.items.length) {
      list.replaceChildren(el('div', 'online-empty', { text: !productSearchReady() ? t('Suchbegriff eingeben (mindestens {n} Zeichen) oder einen Hersteller wählen – Bestellnummer, Produkt- oder Applikationsname', { n: PRODUCT_SEARCH_MIN }) : RK.searching ? '' : t('Keine Treffer.') }));
      return;
    }
    const st = columnState(PRODUCT_SEARCH_COLS_KEY, PRODUCT_SEARCH_COLUMNS, null, PRODUCT_SEARCH_COLS_LEGACY_KEY);
    const allCols = PRODUCT_SEARCH_COLUMNS.map((c) => ({ ...c, title: t(c.title) }));
    const byKey = new Map(allCols.map((c) => [c.key, c]));
    const cols = st.order.filter((k) => !st.hidden.has(k)).map((k) => byKey.get(k));
    const table = el('table', `cat-table online-table${!RK.shownQ.empty ? ' is-filtered' : ''}`);
    columns = buildTableHead(table, {
      cols, allCols, st, onChange: drawList,
      makeTh: (c) => el('th', '', { 'data-key': c.key }, el('span', '', { text: c.title })),
    }).columns;
    const tb = el('tbody');
    RK.items.forEach((it, i) => {
      const have = (it.apps ?? []).some((a) => O.have.has(a));
      const tr = el('tr', `data-row${i % 2 ? ' odd' : ''}${sel.has(it.id) ? ' selected' : ''}`, { 'data-id': it.id, tabindex: '0' },
        el('td', 'icon-col', {}, el('span', 'mdi mdi-magnify', { 'aria-hidden': 'true', title: t('Wird beim Laden von KNX Product Search Database geholt') })));
      for (const c of cols) {
        if (c.key === 'catalog') {
          if (have) tr.append(el('td', 'online-state', {}, el('span', 'mdi mdi-check', { 'aria-hidden': 'true' }), el('span', '', { text: t('Im Katalog') })));
          else if (it.old) tr.append(el('td', 'online-state', { title: t('Alte Produktdaten (ETS {ets}): die ETS konvertiert sie beim Import. Der Editor kann sie laden und hebt sie beim Übernehmen in ein Projekt selbst an.', { ets: it.etsMin }) }, el('span', 'mdi mdi-alert-circle-outline', { 'aria-hidden': 'true' }), el('span', '', { text: t('Alte Produktdaten (ETS 4)') })));
          else tr.append(el('td', 'online-state'));
          continue;
        }
        const v = productSearchCell(it, c.key);
        tr.append(el('td', c.key === 'version' ? 'online-version' : '', { title: singleLine(productSearchTitle(it, c.key)) },
          PRODUCT_SEARCH_FIELD[c.key] ? highlightText(v, { query: RK.shownQ, field: PRODUCT_SEARCH_FIELD[c.key] }) : document.createTextNode(singleLine(v))));
      }
      tr.append(el('td', 'fill'));
      tb.append(tr);
    });
    table.append(tb);
    const nodes = [table];
    if (productSearchMoreLeft()) {
      const moreBtn = el('button', 'tool-btn online-more', { type: 'button', disabled: RK.searching ? '' : undefined }, el('span', '', { text: t('Mehr laden') }));
      on(moreBtn, 'click', loadMoreProductSearch);
      nodes.push(el('div', 'online-more-row', {}, moreBtn));
    }
    list.replaceChildren(...nodes);
    list.scrollTop = scroll;
    sel.sync();
  }
  async function runProductSearchSearch(more = false) {
    const gen = ++searchGen;
    const q = RK.q;
    search.setError(null);
    if (!more && !productSearchReady()) { RK.items = []; RK.total = 0; RK.next = 0; RK.shownQ = q; RK.searching = false; sel.clear(); finishSearch(); return; }
    RK.searching = true;
    if (more) drawList();
    let r;
    try {
      r = await p.api.productSearch.search(RK.query, { limit: PRODUCT_SEARCH_PAGE, ...(RK.manufacturer && { manufacturer: RK.manufacturer }), ...(more && { offset: RK.next }) });
    } catch (e) {
      if (gen !== searchGen || closed) return;
      RK.searching = false;
      if (!O.busy) await fail(e);
      if (!more) { RK.items = []; RK.total = 0; RK.next = 0; }
      finishSearch();
      return;
    }
    if (gen !== searchGen || closed) return;
    RK.searching = false;
    RK.shownQ = q;
    const got = r.items ?? [];
    if (more) { const have = new Set(RK.items.map((x) => x.id)); RK.items = [...RK.items, ...got.filter((x) => !have.has(x.id))]; } else RK.items = got;
    RK.total = r.total ?? RK.items.length;
    RK.next = r.next ?? (more ? RK.next : 0) + got.length;
    if (!more) sel.prune(RK.items.map((x) => x.id));
    finishSearch();
  }
  const loadMoreProductSearch = () => { if (!RK.searching && !closed && productSearchMoreLeft()) runProductSearchSearch(true); };
  async function startProductSearch() {
    await loadHave();
    RK.manufacturers = await productSearchManufacturers();
    RK.noList = !RK.manufacturers.length;
    drawManufacturers();
    drawInfo();
    try {
      const st = await p.api.productSearch.status();
      if (!closed && !st?.tokenSet) await fail(new Error(t('Für KNX Product Search Database ist kein Token hinterlegt – bitte unter Einstellungen › Drittanbieter eintragen.')));
    } catch (e) { if (!closed) await fail(e); }
  }
  async function productSearchManufacturers() {
    try {
      const r = await p.api.productSearch.manufacturers();
      if (r?.items?.length) return r.items.map((m) => ({ id: String(m.id), name: String(m.name) }));
    } catch { }
    try {
      const st = await api().status('');
      return (st?.manufacturerList ?? []).filter((m) => Number.isInteger(m.id)).map((m) => ({ id: m.id.toString(16).toUpperCase().padStart(4, '0'), name: m.name }));
    } catch { return []; }
  }
  async function loadProductSearch() {
    const chosen = picked();
    if (!chosen.length) return;
    if (chosen.length > PRODUCT_SEARCH_CONFIRM_FROM) {
      const ok = await ask(t('{n} Dateien von KNX Product Search Database laden? Jeder Download zählt zum Tageskontingent deines Kontos.', { n: chosen.length }), {
        title: t('Online-Katalog'), kind: 'warning', icon: 'alert-outline', buttons: [{ label: t('Laden'), value: true, primary: true }, { label: t('Abbrechen'), value: false }],
      });
      if (!ok || closed) return;
    }
    O.busy = 'download';
    O.cancelled = false;
    O.job = new AbortController();
    O.progress = { text: '', fraction: 0 };
    drawInfo();
    syncButtons();
    const files = []; const bad = [];
    try {
      for (let i = 0; i < chosen.length; i++) {
        if (closed || O.cancelled) break;
        const it = chosen[i];
        O.progress = { text: t('Lade {i} von {n} …', { i: i + 1, n: chosen.length }), fraction: i / chosen.length };
        drawInfo();
        try {
          const r = await p.api.productSearch.download({ id: it.id }, { signal: O.job.signal });
          files.push(new File([r.blob], r.name));
        } catch (e) {
          if (O.job.signal.aborted || closed) break;
          bad.push(`${it.name || it.application || it.file}: ${e?.message ?? e}`);
          if (['productSearch.unauthorized', 'productSearch.bearerNotAllowed', 'productSearch.dailyLimit', 'productSearch.rateLimit', 'productSearch.noToken'].includes(productSearchCode(e))) break;
        }
      }
    } finally {
      O.job = null;
      O.busy = null;
      O.progress = null;
    }
    if (closed) return;
    drawInfo();
    syncButtons();
    if (bad.length) {
      await ask(tn(bad.length, 'Ein Produkt konnte nicht geladen werden.', '{n} Produkte konnten nicht geladen werden.'), {
        title: t('Online-Katalog'), kind: 'error', icon: 'alert-outline', content: messageBlocks([{ items: bad }]), buttons: [{ label: t('OK'), value: true, primary: true }],
      });
    }
    if (closed || !files.length) return;
    await p.importFiles?.(files);
    if (closed) return;
    await loadHave();
    if (closed) return;
    drawList();
    syncButtons();
  }

  function applySourceUi() {
    if (!sources) return;
    const chosen = !!src;
    frame.bar.querySelector('.online-market-label').hidden = src !== 'knx';
    frame.bar.querySelector('.online-manufacturer-label').hidden = src !== 'knx' && src !== 'productSearch';
    box.hidden = !chosen;
    refreshBtn.hidden = !chosen || src === 'productSearch';
    list.hidden = !chosen;
    pick.hidden = chosen;
    loadBtn.hidden = !chosen;
    frame.bar.querySelector('.online-category-label').hidden = src !== 'openknx';
    frame.bar.querySelector('.online-application-label').hidden = src !== 'openknx';
    refreshBtn.title = src === 'openknx' ? t('Anwendungen und Releases des OpenKNX-Katalogs neu laden') : t('Index des gewählten Markts neu laden');
  }
  async function chooseSource(next) {
    if (!sources || next === src || !['knx', 'openknx', ...(productSearchOn ? ['productSearch'] : [])].includes(next) || O.busy || O.switching) { if (sourceSelect) sourceSelect.value = src; return; }
    if (src) mem[src] = sel.state();
    src = next;
    sel.clear();
    applySourceUi();
    drawManufacturers();
    search.set(src === 'openknx' ? OK.query : src === 'productSearch' ? RK.query : O.query);
    search.setError(null);
    if (src === 'openknx') {
      if (!OK.started) { OK.started = true; await refreshOpenknx(false); }
    } else if (src === 'productSearch') {
      if (!RK.started) { RK.started = true; await startProductSearch(); }
    } else if (!knxStarted) { knxStarted = true; await startKnx(); }
    if (closed || src !== next) return;
    if (src === 'openknx') filterOpen();
    if (src === 'productSearch') await runProductSearchSearch(false);
    drawList();
    if (mem[src]) sel.set(mem[src]);
    drawInfo();
    syncButtons();
    box.querySelector('input').focus();
  }

  function done() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    O.job?.abort();
    columns?.destroy();
    prompt?.destroy();
    ac.abort();
    sel.destroy();
    search.destroy();
    frame.close();
    p.onClose?.();
    resolve();
  }
  on(select, 'change', () => useMarket(select.value));
  on(mfrSelect, 'change', () => { if (src === 'productSearch') RK.manufacturer = mfrSelect.value; else O.manufacturer = mfrSelect.value; sel.clear(); runSearch(); });
  on(refreshBtn, 'click', () => (src === 'openknx' ? refreshOpenknx(true) : refreshIndex()));
  if (sourceSelect) on(sourceSelect, 'change', () => { chooseSource(sourceSelect.value); });
  on(loadBtn, 'click', loadSelected);
  on(catSelect, 'change', () => { OK.category = catSelect.value; drawOpenFilters(); onFilterChange(); });
  on(appSelect, 'change', () => { OK.application = appSelect.value; onFilterChange(); });
  on(closeBtn, 'click', done);
  guardDialogEsc(dlg, box, done, { signal: ac.signal });

  drawMarkets();
  drawManufacturers();
  drawList();
  drawInfo();
  syncButtons();
  applySourceUi();
  frame.open(host);
  if (sourceSelect) sourceSelect.focus(); else box.querySelector('input').focus();

  async function startKnx() {
    await loadHave();
    try { takeStatus(await api().status('')); } catch (e) { if (!closed) await fail(e); return; }
    if (closed) return;
    if (!O.status.fetchedAt) await refreshIndex();
    else { drawInfo(); syncButtons(); }
  }
  let ready = Promise.resolve();
  if (!sources) { knxStarted = true; ready = startKnx(); }

  return {
    result,
    element: dlg,
    ready,
    selected: () => rowsNow().filter((x) => sel.has(x.id)),
    update(next = {}) { if (!closed) p = { ...p, ...next }; },
    destroy: done,
  };
}
