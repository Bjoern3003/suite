import { el, t, tn, pt, locale, uiSelect, labelSelect, createColumnTable, createSearchBox, wireTableKeys, createToolbarFit } from './bridge/editor-ui.mjs';
import { searchFields, searchValue } from './telegram-search.js';
import { busLabel, busShort, timeText, hexText, prioText, dstTypeText, transportText, flagsText, rfText, errorText, plainView, secureCell } from './labels.js';

export const LIMITS = [200, 500, 1000, 5000];
const DEFAULT_LIMIT = 500;
const SAMPLE_TIME = new Date(2026, 9, 28, 20, 8, 8, 888).getTime();
const PAGE = 5000;
const REDRAW_MS = 120;

export function createTelegramFeed({ api, kind = 'all', lines = [], limit = DEFAULT_LIMIT, filter = null, onChange = () => {} } = {}) {
  let notify = onChange;
  const st = { items: [], lines, limit, paused: false, status: 'connecting', gap: false, total: 0, error: null };
  let base = 0;
  let last = 0;
  let events = null;
  let run = 0;
  let pending = [];
  let loading = false;
  let catching = false;
  let hellos = 0;
  let destroyed = false;

  function add(list) {
    for (const e of list) {
      if (e.seq <= last) continue;
      last = e.seq;
      st.total++;
      if (!filter || filter(e)) st.items.push(e);
    }
    if (st.items.length > st.limit) st.items.splice(0, st.items.length - st.limit);
  }

  async function readFrom(since, myRun) {
    let cursor = since;
    for (;;) {
      const r = await api.telegrams({ line: st.lines, since: cursor, limit: PAGE, kind });
      if (myRun !== run || destroyed) return false;
      if (r.gap) st.gap = true;
      add(r.items);
      if (!r.more) return true;
      cursor = r.next;
    }
  }

  function flushPending() {
    const queued = pending;
    pending = [];
    if (!st.paused) add(queued);
  }

  async function catchUp() {
    if (catching || loading || st.paused || destroyed) return;
    catching = true;
    const myRun = run;
    pending = [];
    try {
      if (await readFrom(last, myRun)) { flushPending(); notify(); }
    } catch (e) { if (myRun === run && !destroyed) { flushPending(); st.error = e; notify(); } } finally { if (myRun === run) catching = false; }
  }

  function onBatch(packet, myRun) {
    if (myRun !== run || destroyed) return;
    const list = [];
    for (const ev of packet.events) {
      if (ev.type === 'hello') { if (++hellos > 1) catchUp(); } else if (ev.type === 'telegram') list.push(ev);
    }
    if (packet.dropped) catchUp();
    if (st.paused) return;
    if (loading || catching) { pending.push(...list); return; }
    if (list.length) { add(list); notify(); }
  }

  function open(myRun, since) {
    pending = [];
    loading = true;
    catching = false;
    hellos = 0;
    events = api.openEvents({ line: st.lines, kind }, { onBatch: (p) => onBatch(p, myRun), onState: (s) => { if (myRun === run && !destroyed) { st.status = s; notify(); } } });
    readFrom(since, myRun).then((ok) => {
      if (!ok) return;
      loading = false;
      const queued = pending;
      pending = [];
      if (!st.paused) add(queued);
      notify();
    }).catch((e) => { if (myRun !== run) return; loading = false; st.error = e; st.status = 'closed'; notify(); });
  }

  function connect() {
    const myRun = ++run;
    events?.close();
    st.items = [];
    st.total = 0;
    st.gap = false;
    st.error = null;
    st.status = 'connecting';
    last = base;
    notify();
    open(myRun, base);
  }

  function suspend() {
    if (!events) return;
    run++;
    events.close();
    events = null;
    loading = false;
    catching = false;
    pending = [];
  }

  function wake() {
    if (events || destroyed) return;
    st.status = 'connecting';
    notify();
    open(++run, last);
  }

  return {
    st,
    connect,
    suspend,
    wake,
    setLines(next) { st.lines = next; base = 0; connect(); },
    setLimit(n) { const more = n > st.limit; st.limit = n; if (more) connect(); else { st.items.splice(0, Math.max(0, st.items.length - n)); notify(); } },
    pause() { st.paused = true; notify(); },
    resume() { st.paused = false; notify(); catchUp(); },
    clear() { base = last; st.items = []; st.gap = false; notify(); },
    setOnChange(fn) { notify = fn; },
    destroy() { destroyed = true; run++; events?.close(); events = null; },
  };
}

function infoText(tg) {
  const rf = rfText(tg);
  const rest = infoRest(tg);
  return rf && rest ? `${rest} · ${rf}` : rf || rest;
}

function infoRest(tg) {
  if (tg.secure && !(tg.secure.known && tg.secure.plain)) return t('gesichert (Schlüssel unbekannt)');
  if (tg.dstType === 'group' && tg.service?.startsWith('GroupValue_')) return valueText(tg);
  if (!tg.service) return '';
  let s = String(tg.summary ?? '').replace(/^\S+\s+\S+→\S+\s*/, '');
  if (s.startsWith(tg.service)) s = s.slice(tg.service.length).trim();
  return s.replace(/^#\d+\s*/, '');
}

function infoCell(tg) {
  const text = infoText(tg);
  return tg.rf ? el('span', '', { text, title: text }) : text;
}

const valueText = (tg) => (tg.value === null || tg.value === undefined ? '' : tg.size === 'small' ? `$${tg.value}` : hexText(tg.value));

const SECURE_COLUMN = () => ({ key: 'secure', title: t('Sicherheit'), sample: 'Sicherheit', tip: t('KNX Secure: Schild = gesichertes Telegramm, gefüllt = mit einem Schlüssel der Anlage entschlüsselt, Umriss = Schlüssel unbekannt') });

function columnsFor(kind, hidden) {
  const all = kind === 'group'
    ? [
      { key: 'seq', title: '#', sample: '000000', cls: 'num', tip: t('Nummer in der Reihenfolge der Beobachtung') },
      { key: 'time', title: t('Zeit'), sample: `${timeText(SAMPLE_TIME)} ` },
      { key: 'line', title: t('Linie'), sample: 'IP-Uplink', tip: t('Bus, auf dem das Telegramm gesehen wurde') },
      { key: 'prio', title: t('Prio'), sample: 'Normal', hidden: true },
      { key: 'src', title: t('Quelle'), sample: '15.15.255 ' },
      { key: 'dst', title: t('Gruppenadresse'), sample: '31/7/255' },
      SECURE_COLUMN(),
      { key: 'service', title: t('Dienst'), sample: 'GroupValue_Response' },
      { key: 'value', title: t('Wert'), minWidth: 120, grow: 1, tip: t('Rohwert; nach Datenpunkttyp erst, wenn das Produkt ihn kennt') },
      { key: 'hops', title: t('Hop'), sample: '7', hidden: true },
      { key: 'hex', title: t('Rohdaten'), minWidth: 180, grow: 1, hidden: true },
    ]
    : [
      { key: 'seq', title: '#', sample: '000000', cls: 'num', tip: t('Nummer in der Reihenfolge der Beobachtung') },
      { key: 'time', title: t('Zeit'), sample: `${timeText(SAMPLE_TIME)} ` },
      { key: 'line', title: t('Linie'), sample: 'IP-Uplink', tip: t('Bus, auf dem das Telegramm gesehen wurde') },
      { key: 'frame', title: t('Rahmen'), sample: 'L_Data.ind', hidden: true },
      { key: 'prio', title: t('Prio'), sample: 'Normal' },
      { key: 'src', title: t('Quelle'), sample: '15.15.255 ' },
      { key: 'dst', title: t('Ziel'), sample: '15.15.255 ' },
      { key: 'dstType', title: t('Zieltyp'), sample: 'Einzeladresse', hidden: true },
      { key: 'hops', title: t('Hop'), sample: '7', tip: t('Hop Count der Linie (Weiterleitung durch einen Koppler zählt ihn herunter); bei RF: Wiederholzähler RC') },
      { key: 'flags', title: t('Flags'), sample: 'Flags', tip: t('W = wiederholt, A = Quittung angefordert') },
      { key: 'transport', title: pt('Telegramm', 'Transport'), sample: 'T_Data_Individual 15' },
      SECURE_COLUMN(),
      { key: 'service', title: t('Dienst'), sample: 'A_DeviceDescriptor_Response' },
      { key: 'info', title: t('Info'), minWidth: 160, grow: 2 },
      { key: 'hex', title: t('Rohdaten'), minWidth: 200, grow: 2, tip: t('Rohbytes des cEMI-Rahmens') },
    ];
  return hidden.length ? all.map((c) => (hidden.includes(c.key) ? { ...c, hidden: true } : c)) : all;
}

const TELEGRAM_SEARCH_COLUMNS = {
  seq: 'nr', time: 'zeit', line: 'linie', prio: 'prio', src: ['pa', 'quelle'], dst: (raw) => (raw?.dstType === 'group' ? 'ga' : 'pa'),
  hops: 'hops', flags: 'flags', transport: 'wert', service: 'typ', info: 'wert', value: 'wert', hex: 'rahmen',
};

const cellsOf = (raw, buses) => { const tg = plainView(raw); return {
  secure: secureCell(raw), seq: String(tg.seq), time: timeText(tg.time), line: buses.get(tg.line) ?? tg.line, frame: `L_Data.${tg.frame}`, prio: prioText(tg.prio), src: tg.src, dst: tg.dst, dstType: dstTypeText(tg.dstType),
  hops: String(tg.hops), flags: flagsText(tg), transport: transportText(tg), service: tg.service ?? '', info: infoCell(tg), value: valueText(tg), hex: hexText(tg.hex),
}; };

const STATUS = () => ({ connecting: t('Verbinde …'), open: '', retry: t('Verbindung unterbrochen, verbinde erneut …'), closed: t('Getrennt') });

export function createTelegramView({ host, api, store, kind = 'all', storeKey, embed = false, lines = null, filter = null, hiddenColumns = [], emptyText = null, feed: given = null }) {
  const memory = `openknx.virtual.${storeKey}`;
  const read = (k, fallback) => { try { return localStorage.getItem(`${memory}.${k}`) ?? fallback; } catch { return fallback; } };
  const write = (k, v) => { try { localStorage.setItem(`${memory}.${k}`, String(v)); } catch { } };
  const ac = new AbortController();
  let timer = 0;
  let destroyed = false;
  let followEnd = true;

  const savedLimit = Number(read('limit', DEFAULT_LIMIT));
  const feed = given ?? createTelegramFeed({ api, kind, lines: lines ?? [], limit: LIMITS.includes(savedLimit) ? savedLimit : DEFAULT_LIMIT, filter, onChange: schedule });
  if (given) given.setOnChange(schedule);

  const scroll = el('div', 'diag-telegrams virtual-scroll');
  const emptyHint = el('p', 'diag-empty');
  const count = el('span', 'virtual-count');
  const status = el('span', 'virtual-status', { role: 'status', 'aria-live': 'polite' });

  const pauseBtn = el('button', 'tool-btn', { type: 'button', 'data-action': 'pause' }, el('span', 'mdi mdi-pause', { 'aria-hidden': 'true' }), el('span', 'tool-btn-text', { text: t('Pause') }));
  const clearBtn = el('button', 'tool-btn', { type: 'button', 'data-action': 'clear', title: t('Alle gezeigten Telegramme löschen') }, el('span', 'mdi mdi-eraser', { 'aria-hidden': 'true' }), el('span', 'tool-btn-text', { text: t('Löschen') }));
  pauseBtn.addEventListener('click', () => { if (feed.st.paused) feed.resume(); else feed.pause(); }, { signal: ac.signal });
  clearBtn.addEventListener('click', () => feed.clear(), { signal: ac.signal });

  let lineSelect = null;
  const limitSelect = uiSelect('tool-select virtual-limit-select', { id: `virtual-limit-${storeKey}`, title: t('Höchstzahl der gezeigten Telegramme; die ältesten fallen heraus') },
    LIMITS.map((n) => ({ value: String(n), label: n.toLocaleString(locale()) })), { search: false });
  limitSelect.value = String(feed.st.limit);
  const limitLabel = el('label', 'diag-label', { text: pt('Telegramm', 'Zeilen') });
  labelSelect(limitLabel, limitSelect);
  limitSelect.addEventListener('change', () => { write('limit', limitSelect.value); feed.setLimit(Number(limitSelect.value)); }, { signal: ac.signal });

  let query = null;
  let names = new Map();
  const fields = searchFields(kind);
  const searchHost = el('div', 'search-box', {}, el('input', '', { type: 'text', id: `virtual-filter-${storeKey}`, placeholder: t('Suchen'), spellcheck: 'false', autocomplete: 'off' }));
  const search = createSearchBox(searchHost, { value: '', history: false, fields, onChange: (v, q) => {
    query = v.trim() && q && !q.error ? q : null;
    table?.update({ search: tableSearch(), items: query ? feed.st.items.filter(matches) : feed.st.items });
    schedule();
  } });
  const tableSearch = () => (query ? { query, fields: TELEGRAM_SEARCH_COLUMNS } : null);
  const matches = (tg) => !query || query.match((key) => searchValue(key, tg, names.get(tg.line)));

  const tools = [];
  if (!embed) {
    lineSelect = uiSelect('tool-select virtual-line-select', { id: `virtual-line-${storeKey}`, title: t('Linie wählen, deren Telegramme gezeigt werden') }, [], { search: false });
    const lineLabel = el('label', 'diag-label', { text: t('Linie') });
    labelSelect(lineLabel, lineSelect);
    lineSelect.addEventListener('change', () => { write('line', lineSelect.value); feed.setLines(lineSelect.value ? [lineSelect.value] : []); }, { signal: ac.signal });
    tools.push(el('span', 'diag-line-box', {}, lineLabel, lineSelect));
  }
  tools.push(pauseBtn, clearBtn, el('span', 'tool-sep'), el('span', 'diag-line-box', {}, limitLabel, limitSelect), el('span', 'spacer'), searchHost);

  const sep = el('span', 'tool-sep');

  let element;
  if (embed) {
    element = el('section', 'virtual-embed', {}, el('div', 'cat-top', {}, el('div', 'cat-toolbar view-toolbar', {}, ...tools)), scroll);
  } else {
    element = el('div', 'view-frame virtual-frame is-monitor', {}, el('div', 'cat-top', {}, el('div', 'cat-toolbar view-toolbar', {}, ...tools)),
      el('div', 'cat-body', {}, el('section', 'cat-main view-main', {}, scroll, el('div', 'cat-bottom diag-bottom', {}, count, sep, status))));
  }
  host.append(element);
  const toolFit = createToolbarFit(element.querySelector('.cat-toolbar'));

  const busNames = () => new Map(store.state.lines.map((b) => [b.id, busShort(b)]));
  names = busNames();

  let table = null;
  table = createColumnTable(scroll, {
    storeKey: `openknx.cols.virtual.${storeKey}`, cls: 'data-table project-devices-table diag-table', columns: columnsFor(kind, hiddenColumns), items: [], fitCells: true,
    onChange: () => table.update({ search: tableSearch(), items: query ? feed.st.items.filter(matches) : feed.st.items }),
    row: (tg) => {
      const tr = el('tr', '', { 'data-seq': String(tg.seq) });
      tr.addEventListener('click', () => { for (const x of scroll.querySelectorAll('tr.selected')) x.classList.remove('selected'); tr.classList.add('selected'); });
      return { tr, cells: cellsOf(tg, names) };
    },
  });
  scroll.append(emptyHint);
  const keys = wireTableKeys(scroll, { rowSel: 'tbody tr[data-seq]', readonly: true });

  function schedule() { if (!timer && !destroyed) timer = setTimeout(draw, REDRAW_MS); }

  function drawLines() {
    if (!lineSelect) return;
    const options = [{ value: '', label: t('Alle Linien') }, ...store.state.lines.map((b) => ({ value: b.id, label: busLabel(b) }))];
    lineSelect.setOptions(options);
    const want = feed.st.lines[0] ?? '';
    const known = options.some((o) => o.value === want);
    lineSelect.value = known ? want : '';
    if (!known && store.state.loaded) { write('line', ''); feed.setLines([]); }
  }

  function draw() {
    timer = 0;
    if (destroyed) return;
    const s = feed.st;
    const visible = scroll.clientHeight > 0;
    const atEnd = visible ? scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 4 : followEnd;
    followEnd = atEnd;
    const left = scroll.scrollLeft;
    const shown = query ? s.items.filter(matches) : s.items;
    table.setItems(shown);
    scroll.scrollLeft = left;
    if (atEnd) scroll.scrollTop = scroll.scrollHeight;
    emptyHint.hidden = shown.length > 0;
    emptyHint.textContent = s.error ? errorText(s.error) : s.status === 'connecting' ? t('Telegramme werden geladen …') : (emptyText ?? t('Noch keine Telegramme auf dieser Linie.'));
    pauseBtn.querySelector('.mdi').className = `mdi mdi-${s.paused ? 'play' : 'pause'}`;
    pauseBtn.querySelector('.tool-btn-text').textContent = s.paused ? t('Fortsetzen') : t('Pause');
    pauseBtn.title = s.paused ? t('Weiter mitlesen (verpasste Telegramme werden aus dem Puffer nachgeladen)') : t('Die Anzeige anhalten');
    if (!embed) {
      count.textContent = tn(shown.length, '1 Telegramm', '{n} Telegramme');
      count.title = t('{n} Telegramme seit dem Start der Ansicht beobachtet', { n: s.total });
      status.textContent = [s.paused ? t('Pausiert') : '', STATUS()[s.status], s.gap ? t('Ältere Telegramme sind aus dem Puffer der Anlage gefallen.') : ''].filter(Boolean).join(' · ');
      sep.hidden = !status.textContent;
    }
  }

  const off = store.on((ev) => { if (ev.kind === 'load' || ev.kind === 'plant') { names = busNames(); drawLines(); schedule(); } });

  const start = () => {
    const saved = read('line', '');
    if (!given && !lines && saved && store.state.lines.some((b) => b.id === saved)) feed.st.lines = [saved];
    drawLines();
    if (!given) feed.connect();
    draw();
  };
  if (store.state.loaded) start(); else { const once = store.on((ev) => { if (ev.kind === 'load') { once(); if (!destroyed) start(); } }); }

  return {
    element,
    feed,
    show() { if (embed) feed.wake(); if (followEnd) scroll.scrollTop = scroll.scrollHeight; },
    hide() { if (embed) feed.suspend(); },
    destroy({ keepFeed = false } = {}) {
      destroyed = true;
      clearTimeout(timer);
      off();
      ac.abort();
      if (!keepFeed) feed.destroy();
      toolFit.destroy();
      keys.destroy();
      table.destroy();
      search.destroy();
      element.remove();
    },
  };
}
