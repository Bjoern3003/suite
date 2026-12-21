import { el } from './dom.js';
import { createDialogFrame } from './dialog-frame.js';
import { t, tn, locale } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { columnState, wireColumns } from './column-table.js';
import { saveBlob } from './save-blob.js';
import { kindText } from './program-kind-text.js';

const COLS_KEY = 'openknx.cols.telegramLog';
const COLUMNS = [
  { key: 'date', title: N_('Datum') },
  { key: 'action', title: N_('Aktion') },
  { key: 'status', title: N_('Status') },
  { key: 'lines', title: N_('Zeilen') },
  { key: 'download', title: N_('Download') },
];

const ACTION_KIND_TEXT = {
  check: N_('Gerät prüfen'), 'check-app': N_('Gerät prüfen'), 'progmode-on': N_('Programmiermodus'), 'progmode-off': N_('Programmiermodus'), blink: N_('Blinken'),
  'read-memory': N_('Speicher lesen'), info: N_('Geräteinfo'), 'info-groups': N_('Gruppenadressen lesen'), 'line-scan': N_('Linien-Scan'), 'line-recheck': N_('Zeile neu lesen'),
};
const ACTION_RESULT_TEXT = { ok: N_('Erfolgreich'), cancelled: N_('Abgebrochen'), error: N_('Fehler') };

function actionKindText(kind) {
  if (ACTION_KIND_TEXT[kind]) return t(ACTION_KIND_TEXT[kind]);
  return ['ia', 'full', 'partial', 'unloadApp', 'unloadIa', 'unloadAll', 'factoryReset', 'restart'].includes(kind) ? kindText(kind) : String(kind ?? '?');
}
const actionStatusText = (a) => (a.result ? t(ACTION_RESULT_TEXT[a.result] ?? a.result) : (a.open ? t('Läuft') : t('Ohne Ende')));

const when = (iso) => (iso ? new Date(iso).toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'medium' }) : '');

export function openTelegramLogDialog(host, { api, setStatus = () => {}, labels = {} }) {
  const colsKey = labels.colsKey ?? COLS_KEY;
  const actionText = labels.actionText ?? ((a) => `${actionKindText(a.kind)}${a.device ? ` ${a.device}` : ''}`);
  const statusText = labels.statusText ?? actionStatusText;
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  let columns = null;
  const state = { actions: [], status: null, loaded: false, error: '' };

  const frame = createDialogFrame({ kind: 'info', size: 'l', title: labels.title ?? t('Telegramm-Protokoll'), icon: 'text-box-search-outline', className: 'telegram-log-dialog', onCancel: () => done() });
  const dlg = frame.dialog;
  const list = el('div', 'link-dialog-list', { 'data-role': 'telegram-log-table' });
  const full = el('button', 'msg-btn is-primary', { type: 'button', 'data-action': 'telegram-log-full', text: t('Vollständiger Download'), disabled: true });
  const close = el('button', 'msg-btn', { type: 'button', 'data-action': 'telegram-log-close', text: t('Schließen') });
  frame.body.append(list);
  frame.setButtons([full, close]);

  const done = () => {
    if (closed) return;
    closed = true;
    columns?.destroy();
    frame.close();
    resolve();
  };

  async function download(getter) {
    try {
      const { blob, name } = await getter();
      saveBlob(blob, name);
    } catch (e) { setStatus(e?.message ?? labels.loadFail ?? t('Das Telegramm-Protokoll konnte nicht geladen werden.'), true); }
  }

  function cellOf(a, key) {
    if (key === 'download') {
      const dl = el('button', 'tool-btn icon-only', { type: 'button', 'data-action': 'telegram-action-download', title: t('Diese Aktion herunterladen'), 'aria-label': t('Diese Aktion herunterladen') }, el('span', 'mdi mdi-download'));
      dl.addEventListener('click', () => download(() => api.actionFile(a.id)));
      return el('td', '', {}, dl);
    }
    if (key === 'date') return el('td', '', { text: when(a.startedAt) });
    if (key === 'action') return el('td', '', { text: actionText(a), title: [a.product, a.app].filter(Boolean).join(' · ') });
    if (key === 'status') return el('td', '', { text: statusText(a), title: a.error || '', 'data-result': a.result || '' });
    return el('td', '', { text: String(a.lines ?? 0), title: tn(a.lines ?? 0, '1 Zeile', '{n} Zeilen') });
  }

  function draw() {
    columns?.destroy();
    columns = null;
    full.disabled = !state.status?.exists;
    const st = columnState(colsKey, COLUMNS);
    const allCols = COLUMNS.map((c) => ({ ...c, title: t(c.title) }));
    const byKey = new Map(allCols.map((c) => [c.key, c]));
    const cols = st.order.filter((k) => !st.hidden.has(k)).map((k) => byKey.get(k));
    const body = el('tbody');
    for (const a of state.actions) body.append(el('tr', '', { 'data-action-id': a.id }, ...cols.map((c) => cellOf(a, c.key))));
    const table = el('table');
    const colEls = new Map(cols.map((c) => [c.key, el('col', '', st.widths[c.key] ? { style: `width:${st.widths[c.key]}px` } : {})]));
    const thead = el('thead', '', {}, el('tr', '', {}, ...cols.map((c) => el('th', '', { 'data-key': c.key }, el('span', '', { text: c.title })))));
    let fixed = false;
    const pin = () => {
      if (fixed) return;
      fixed = true;
      thead.querySelectorAll('th[data-key]').forEach((th) => { const col = colEls.get(th.dataset.key); if (!col.style.width && th.offsetWidth) col.style.width = `${th.offsetWidth}px`; });
      table.style.tableLayout = 'fixed';
    };
    columns = wireColumns(thead, st, allCols, {
      width: (th) => th.offsetWidth,
      setWidth: (c) => { pin(); colEls.get(c.key).style.width = `${st.widths[c.key]}px`; },
      resetWidth: (c) => {
        colEls.get(c.key).style.width = '';
        if (!Object.keys(st.widths).length) { fixed = false; table.style.tableLayout = ''; colEls.forEach((col) => { col.style.width = ''; }); }
      },
      onChange: draw,
    });
    if (cols.some((c) => st.widths[c.key])) { table.style.tableLayout = 'fixed'; fixed = true; }
    table.append(el('colgroup', '', {}, ...colEls.values()), thead, body);
    const hint = state.error ? el('div', 'link-dialog-empty', { text: state.error, 'data-empty': 'error' })
      : (!state.actions.length ? el('div', 'link-dialog-empty', { 'data-empty': 'telegram-actions', text: state.loaded ? labels.empty ?? t('Noch keine Aktionen im Telegramm-Protokoll.') : t('Aktionen werden gelesen …') }) : null);
    list.replaceChildren(table, ...(hint ? [hint] : []));
  }

  close.addEventListener('click', done);
  full.addEventListener('click', () => download(() => api.file()));

  draw();
  frame.open(host);
  close.focus();

  const ready = (async () => {
    try {
      const [status, actions] = await Promise.all([api.status(), api.actions()]);
      Object.assign(state, { status, actions, error: '' });
    } catch (e) { state.error = e?.message ?? String(e); }
    state.loaded = true;
    if (!closed) draw();
  })();

  return { result, element: dlg, ready, destroy: done };
}
