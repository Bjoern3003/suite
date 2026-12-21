import { el } from './dom.js';
import { createDialogFrame } from './dialog-frame.js';
import { createColumnTable } from './column-table.js';
import { createTableSelection } from './table-select.js';
import { createSplitter } from './splitter.js';
import { t, tn, locale } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { fmt } from '../core/logic.js';
import { singleLine } from '../core/format.js';
import { CHECK_TITEL, CHECK_GRUND, numbersText } from '../core/reconstruct-check.js';
import { READ_ERRORS } from '../core/reconstruct-memory.js';

const COLS_KEY = 'openknx.cols.reconCheck';
const DETAIL_COLS_KEY = 'openknx.cols.reconCheckDetail';
const CHECK_CLASS = { garantiert: 'is-ok', nichtGarantiert: 'is-warning', nicht: 'is-bad' };
const CHECK_ICON = { garantiert: 'mdi-check-circle-outline', nichtGarantiert: 'mdi-alert-outline', nicht: 'mdi-alert-circle-outline' };
const HERSTELLER_TITEL = { yes: N_('Rekonstruktion vorgesehen'), no: N_('Nicht vorgesehen'), unset: N_('Keine Angabe') };
const HERSTELLER_ICON = { yes: 'mdi-check-circle-outline', no: 'mdi-minus-circle-outline', unset: 'mdi-help-circle-outline' };
const COLUMNS = [
  { key: 'param', title: N_('Parameter'), minWidth: 200, grow: 3, cls: 'mem-check-crumbcol' },
  { key: 'instanzen', title: N_('Instanzen'), headIcon: 'layers-outline', sample: '000', grow: 0, cls: 'mem-check-num' },
  { key: 'parameter', title: N_('Ein-/ausgeblendete Parameter'), headIcon: 'playlist-edit', sample: '000', grow: 0, cls: 'mem-check-num' },
  { key: 'kos', title: N_('Ein-/ausgeblendete Kommunikationsobjekte'), headIcon: 'swap-horizontal-bold', sample: '000', grow: 0, cls: 'mem-check-num' },
];

const num = (n) => n.toLocaleString(locale());
const SEP = ' > ';

export function fitCrumbs(node) {
  const path = node.querySelector('.mem-check-path');
  const segs = node.segments ?? [];
  if (!path || !segs.length) return;
  const text = (k) => (k === 0 ? segs : [segs[0], '…', ...segs.slice(1 + k)]).join(SEP) + SEP;
  path.textContent = text(0);
  for (let k = 1; k < segs.length && path.scrollWidth > path.clientWidth + 0.5; k++) path.textContent = text(k);
}

export const checkTitle = (name) => (name ? t('Rekonstruierbarkeit von {app}', { app: name }) : t('Rekonstruierbarkeit'));

function verdictText(r) {
  if (r.ergebnis === 'nicht') return t('Der Speicher dieser Applikation wird nicht gelesen.');
  if (r.ergebnis === 'garantiert') return t('Kein Parameter, der nicht im Gerät gespeichert wird, blendet gespeicherte Parameter oder Kommunikationsobjekte ein oder aus.');
  const lost = r.zahlen.nichtLesbar ? tn(r.zahlen.nichtLesbar, '1 Parameter wird im Gerät gespeichert, ist dort nach dem Laden aber nicht lesbar.',
    '{n} Parameter werden im Gerät gespeichert, sind dort nach dem Laden aber nicht lesbar.') : '';
  if (!r.zahlen.schalterFrei && lost) return lost;
  const free = tn(r.zahlen.schalterFrei, '1 Parameter wird nicht im Gerät gespeichert, blendet aber gespeicherte Parameter oder Kommunikationsobjekte ein oder aus.',
    '{n} Parameter werden nicht im Gerät gespeichert, blenden aber gespeicherte Parameter oder Kommunikationsobjekte ein oder aus.');
  return lost ? `${free} ${lost}` : free;
}

const verdict = (cls, kicker, icon, title, ...texts) => el('section', `mem-check-verdict ${cls}`, {},
  el('div', 'mem-check-kicker', { text: kicker }),
  el('div', 'mem-check-title', {}, el('span', `mdi ${icon}`), el('span', '', { text: title })),
  ...texts.filter(Boolean).map((x) => el('p', 'mem-check-desc', { text: x })));
const statNode = (k, value, cls = '') => el('div', `mem-stat ${cls}`.trim(), {}, value, el('span', 'mem-stat-k', { text: k }));
const stat = (k, v, cls = '', title = '') => el('div', `mem-stat ${cls}`.trim(), { title: title || false }, el('span', 'mem-stat-v', { text: v }), el('span', 'mem-stat-k', { text: k }));

export function checkHead({ result: r, error }) {
  if (error) return el('div', 'mem-check-top', {}, el('div', 'mem-check-verdicts', {}, verdict('is-bad', t('Laut Analyse'), 'mdi-alert-circle-outline', t('Prüfung gescheitert: {msg}', { msg: error }))));
  const analysis = verdict(CHECK_CLASS[r.ergebnis], t('Laut Analyse'), CHECK_ICON[r.ergebnis], t(CHECK_TITEL[r.ergebnis]), verdictText(r),
    r.lesen ? t(READ_ERRORS[r.lesen.code] ?? READ_ERRORS.noApplication, r.lesen.params) : '');
  analysis.dataset.ergebnis = r.ergebnis;
  const maker = verdict('is-neutral', t('Laut Hersteller'), HERSTELLER_ICON[r.hersteller], t(HERSTELLER_TITEL[r.hersteller]),
    t('Angabe „Reconstructable“ der Applikation – sagt nichts darüber, ob die Werte eindeutig aus dem Gerät folgen.'));
  maker.dataset.hersteller = r.hersteller;
  const top = el('div', 'mem-check-top', {}, el('div', 'mem-check-verdicts', {}, analysis, maker));
  if (r.ergebnis === 'nicht') return top;
  const z = r.zahlen;
  const of = (n, all) => t('{n} von {gesamt}', { n: num(n), gesamt: num(all) });
  const rows = z.zeilen - (z.zeilenNichtLesbar ?? 0);
  top.append(el('div', 'mem-check-figures mem-stats', {},
    statNode(t('Nicht gespeicherte Parameter mit Einfluss'), el('span', 'mem-stat-v', {}, document.createTextNode(num(z.schalterFrei)),
      rows !== z.schalterFrei ? el('span', 'mem-check-rows', { text: ` ${tn(rows, 'in 1 Zeile', 'in {n} Zeilen')}` }) : null), z.schalterFrei ? 'is-warning' : ''),
    stat(t('Betroffene Parameter'), of(z.parameterBetroffen, z.parameterGespeichert)),
    stat(t('Betroffene Kommunikationsobjekte'), of(z.kosBetroffen, z.kos)),
    stat(t('Eindeutig bestimmt'), num(z.schalterBestimmt), 'is-muted',
      t('Nicht gespeicherte Parameter mit Einfluss, deren Wert trotzdem feststeht (fest, berechnet oder zugewiesen) – sie zählen nicht als Ursache.'))));
  return top;
}

export function openReconstructCheckDialog({ result, error = '', model = null, values = null, title = '', details = null }) {
  let resolve;
  const done = new Promise((r) => { resolve = r; });
  let closed = false;
  const frame = createDialogFrame({ kind: 'info', size: 'xl', title: title || t('Rekonstruierbarkeit'), icon: 'clipboard-check-outline', className: 'devinfo mem-check-dialog', enterSubmits: false, onCancel: () => end() });
  frame.body.append(checkHead({ result, error }));
  let table = null;
  let detailTable = null;
  let sel = null;
  let splitter = null;
  let fitObserver = null;
  let timer = 0;
  if (!error && result.ursachen.length) {
    const shown = (x) => (model ? singleLine(fmt(model, values ?? {}, x.text, x.tpr)) : x.text);
    const label = (x) => shown(x.bezeichnung ?? x) || shown(x) || x.name;
    const koText = (b) => `${b.number}: ${shown(b) || b.name}`;
    const split = el('div', 'mem-check-split');
    const upper = el('section', 'mem-check-upper');
    const list = el('div', 'mem-check-list');
    upper.append(list);
    const detail = el('section', 'mem-check-detail');
    const dheading = el('h2', 'mem-check-heading');
    const dlist = el('div', 'mem-check-list mem-check-dlist');
    detail.append(dheading, dlist);
    split.append(upper, detail);
    frame.body.append(split);
    const count = (n, tip) => el('span', n ? '' : 'is-zero', { text: num(n), title: tip });
    const perElement = (u, n, one, many) => (u.reihe ? t('{je} je Element, zusammen {summe}', { je: tn(n, one, many), summe: num(n * u.instanzen) }) : tn(n, one, many));
    const withRange = (u, text, mark = true) => {
      const runs = [...text.matchAll(/\d+/g)].filter((m) => Number(m[0]) === Number(u.reihe.erste));
      if (runs.length === 1) return text.slice(0, runs[0].index) + numbersText(u.reihe.nummern) + text.slice(runs[0].index + runs[0][0].length);
      return mark ? `${text} …` : text;
    };
    const rowName = (u) => { const s = label(u.parameter); return !u.reihe || u.reihe.gleicheBezeichnung ? s : withRange(u, s, u.reihe.bereich < 0); };
    const pathTexts = (u) => (u.parameter.pfad ?? []).map((x, i) => { const s = shown(x); return u.reihe && i === u.reihe.bereich ? withRange(u, s) : s; });
    const value = (u, k) => ({ param: [...pathTexts(u), rowName(u)].join(SEP), instanzen: u.instanzen, parameter: u.steuert.parameter, kos: u.steuert.kos })[k];
    const wert = (x, art) => {
      if ('von' in x) {
        if (art === 'checkbox') return x.von === 1 && x.bis === 1 ? t('angehakt') : x.von === 0 && x.bis === 0 ? t('nicht angehakt') : `${x.von}–${x.bis}`;
        if (x.von === null && x.bis === null) return t('jeder Wert');
        if (x.von === null) return `≤ ${num(x.bis)}`;
        if (x.bis === null) return `≥ ${num(x.von)}`;
        return x.von === x.bis ? num(x.von) : `${num(x.von)}–${num(x.bis)}`;
      }
      if (x.v === '\u0001') return t('jeder andere Wert');
      if (x.text !== undefined) return x.text || x.v;
      return x.v === '' ? t('leer') : x.v;
    };
    const typText = (ty) => {
      if (!ty) return '';
      if (ty.art === 'enum') return ty.eintraege.length <= 4 ? t('Auswahl: {liste}', { liste: ty.eintraege.map((e) => e.text || e.v).join(' / ') }) : t('Auswahl mit {n} Einträgen', { n: ty.eintraege.length });
      if (ty.art === 'checkbox') return t('Kontrollkästchen');
      if (ty.art === 'number' || ty.art === 'float' || ty.art === 'time') {
        const kind = ty.art === 'float' ? t('Kommazahl') : ty.art === 'time' ? t('Zeit') : t('Zahl');
        return ty.min !== undefined && ty.max !== undefined ? `${kind} ${num(ty.min)}–${num(ty.max)}` : kind;
      }
      if (ty.art === 'text') return t('Text');
      return ty.art;
    };
    const stdText = (p) => (!p.standard ? '' : p.typ?.art === 'checkbox' ? (Number(p.standard.v) ? t('angehakt') : t('nicht angehakt'))
      : p.standard.text ?? (p.standard.v === '' ? t('leer') : p.standard.v));
    const rowTitle = (u) => {
      const p = u.parameter;
      const raw = shown(p);
      return [[...pathTexts(u), rowName(u)].join(SEP), u.grund && CHECK_GRUND[u.grund.code] ? t(CHECK_GRUND[u.grund.code]) : '',
        p.unsichtbar ? t('Im Menü unsichtbar') : '', p.stellen ? t('Steht an {n} Stellen im Menü, gezeigt die erste sichtbare', { n: p.stellen }) : '',
        raw && raw !== label(p) ? `${p.name} · ${raw}` : p.name, `ParameterRef: ${p.id}`,
        p.typ ? t('Werte: {werte}', { werte: typText(p.typ) }) : '', p.standard ? t('Standard: {wert}', { wert: stdText(p) }) : '',
        ...(u.reihe ? [u.reihe.muster, t('Nummern: {liste}', { liste: numbersText(u.reihe.nummern) }), ...[...new Set(u.reihe.orte.map((o) => shown(o) || o.name).filter(Boolean))]] : [])]
        .filter(Boolean).join('\n');
    };
    const crumbsOf = (path, name, { tip, id = false, hidden = false }) => {
      const node = el('span', 'mem-check-crumbs', { title: tip },
        path.length ? el('span', 'mem-check-path', { text: `${path.join(SEP)}${SEP}` }) : null,
        el('span', id ? 'mem-check-name mem-check-id' : 'mem-check-name', { text: name }),
        hidden ? el('span', 'mdi mdi-eye-off-outline mem-check-hidden', { role: 'img', title: t('Im Menü unsichtbar'), 'aria-label': t('Im Menü unsichtbar') }) : null);
      node.segments = path;
      return node;
    };
    const crumbs = (u) => crumbsOf(pathTexts(u), rowName(u), { tip: rowTitle(u), id: label(u.parameter) === u.parameter.name && !shown(u.parameter), hidden: u.parameter.unsichtbar });
    const byId = new Map(result.ursachen.map((u) => [u.parameter.id, u]));
    table = createColumnTable(list, {
      storeKey: COLS_KEY, cls: 'data-table mem-check-table', value,
      columns: COLUMNS.map((c) => ({ ...c, title: t(c.title) })), items: result.ursachen,
      onChange: () => { table.update({}); sel?.sync(); fitAll(); },
      row: (u) => ({
        tr: el('tr', '', { 'data-ref': u.parameter.id }),
        cells: {
          param: crumbs(u),
          instanzen: count(u.instanzen, tn(u.instanzen, '1 Instanz', '{n} Instanzen')),
          parameter: count(u.steuert.parameter, perElement(u, u.steuert.parameter, '1 ein-/ausgeblendeter Parameter', '{n} ein-/ausgeblendete Parameter')),
          kos: count(u.steuert.kos, perElement(u, u.steuert.kos, '1 ein-/ausgeblendetes Kommunikationsobjekt', '{n} ein-/ausgeblendete Kommunikationsobjekte')),
        },
      }),
    });
    if (result.zahlen.zeilen > result.ursachen.length) list.append(el('p', 'mem-more', { text: `… ${t('{n} weitere', { n: num(result.zahlen.zeilen - result.ursachen.length) })}` }));

    const ziel = (z) => (z.art === 'ko' ? koText(z) : label(z));
    const zielPath = (z) => (z.art === 'ko' ? [] : (z.pfad ?? []).map(shown));
    const zielTitle = (z) => [[...zielPath(z), ziel(z)].join(SEP), z.unsichtbar ? t('Im Menü unsichtbar') : '', z.name,
      z.art === 'ko' ? `ComObjectRef: ${z.id}` : `ParameterRef: ${z.id}`].filter(Boolean).join('\n');
    const DCOLUMNS = [
      { key: 'ziel', title: N_('Ein-/ausgeblendet'), minWidth: 200, grow: 3, cls: 'mem-check-crumbcol' },
      { key: 'bei', title: N_('Sichtbar bei'), minWidth: 90, grow: 1, cls: 'mem-check-clip' },
    ];
    let art = null;
    const beiText = (z) => z.bei.map((x) => wert(x, art)).join(', ');
    const dvalue = (z, k) => ({ ziel: z.art === 'ko' ? `\uffff${String(z.number).padStart(6, '0')}` : [...zielPath(z), ziel(z)].join(SEP), bei: beiText(z) })[k];
    const drow = (z) => ({
      tr: el('tr', '', { 'data-ref': z.id, 'data-art': z.art }),
      lead: el('span', `mdi ${z.art === 'ko' ? 'mdi-swap-horizontal-bold' : 'mdi-playlist-edit'}`, { role: 'img', title: z.art === 'ko' ? t('Kommunikationsobjekt') : t('Gespeicherter Parameter'), 'aria-label': z.art === 'ko' ? t('Kommunikationsobjekt') : t('Gespeicherter Parameter') }),
      cells: {
        ziel: crumbsOf(zielPath(z), ziel(z), { tip: zielTitle(z), hidden: z.unsichtbar }),
        bei: el('span', 'mem-check-clipbox', { text: beiText(z), title: beiText(z) }),
      },
    });
    function renderDetail(u, d) {
      const meta = [];
      if (d) meta.push([d.zahlen.parameter ? tn(d.zahlen.parameter, '1 Parameter', '{n} Parameter') : '', d.zahlen.kos ? tn(d.zahlen.kos, '1 Kommunikationsobjekt', '{n} Kommunikationsobjekte') : ''].filter(Boolean).join(', '));
      if (u.reihe) meta.push(t('für {erste}, gilt entsprechend für {rest}', { erste: u.reihe.erste, rest: numbersText(u.reihe.nummern.filter((n) => n !== u.reihe.erste)) }));
      if (!d) meta.push(t('Keine Details verfügbar.'));
      dheading.replaceChildren(el('span', 'mem-check-hname', { text: t('Blendet ein/aus: {name}', { name: rowName(u) }) }),
        ...meta.filter(Boolean).map((x) => el('span', 'mem-check-hmeta', { text: x })));
      dheading.title = rowTitle(u);
      art = u.parameter.typ?.art ?? null;
      const items = d?.ziele ?? [];
      if (!detailTable) {
        detailTable = createColumnTable(dlist, {
          storeKey: DETAIL_COLS_KEY, cls: 'data-table mem-check-table mem-check-dtable', value: dvalue, lead: true,
          columns: DCOLUMNS.map((c) => ({ ...c, title: t(c.title) })), items, row: drow,
          onChange: () => { detailTable.update({}); fitAll(); },
        });
      } else detailTable.update({ items });
      dlist.scrollTop = 0;
      requestAnimationFrame(() => fitAll());
    }
    const cache = new Map();
    let initial = true;
    const render = (id, u) => {
      if (closed) return;
      if (!cache.has(id)) { let d = null; try { d = details?.(u) ?? null; } catch { d = null; } cache.set(id, d); }
      renderDetail(u, cache.get(id));
    };
    const show = (id) => {
      const u = byId.get(id);
      if (!u) return;
      clearTimeout(timer);
      if (initial) { render(id, u); return; }
      timer = setTimeout(() => render(id, u), 0);
    };
    sel = createTableSelection(list, { attr: 'data-ref', multi: false, onChange: ({ active }) => { if (active !== null) show(active); } });
    sel.only(result.ursachen[0].parameter.id);
    initial = false;
    sel.sync();
    splitter = createSplitter(detail, { key: 'reconCheck', edge: 'top', min: 120, max: () => split.clientHeight - 90, standard: () => Math.round(split.clientHeight * 0.55) });
    const fitAll = () => { for (const c of split.querySelectorAll('.mem-check-crumbs')) fitCrumbs(c); };
    requestAnimationFrame(() => requestAnimationFrame(fitAll));
    if (typeof ResizeObserver === 'function') { fitObserver = new ResizeObserver(() => fitAll()); fitObserver.observe(list); fitObserver.observe(dlist); }
  }
  const close = el('button', 'msg-btn is-primary', { type: 'button', 'data-action': 'check-close', text: t('Schließen') });
  close.addEventListener('click', () => end());
  frame.setButtons([close]);
  function end() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    fitObserver?.disconnect();
    sel?.destroy();
    splitter?.destroy();
    table?.destroy();
    detailTable?.destroy();
    frame.close();
    resolve();
  }
  document.body.append(frame.dialog);
  frame.open(document.body);
  frame.focusDefault();
  return { result: done, element: frame.dialog, destroy: end };
}
