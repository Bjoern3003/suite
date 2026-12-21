import { el } from './dom.js';
import { fmtBytes } from '../core/format.js';
import { N_ } from '../core/i18n.js';
import { t, locale } from './i18n.js';
import { createDialogFrame } from './dialog-frame.js';

const STATES = {
  waiting: { icon: 'clock-outline', text: N_('Wartet') },
  running: { icon: 'loading mdi-spin', text: N_('Wird verarbeitet …') },
  ok: { icon: 'check-circle-outline', text: N_('Importiert') },
  same: { icon: 'information-outline', text: N_('Übersprungen – bereits identisch vorhanden') },
  conflict: { icon: 'alert-outline', text: N_('Konflikt') },
  warning: { icon: 'alert-outline', text: N_('Hinweis') },
  error: { icon: 'alert-circle-outline', text: N_('Fehler') },
  cancelled: { icon: 'cancel', text: N_('Abgebrochen') },
  skipped: { icon: 'minus-circle-outline', text: N_('Übersprungen') },
};
const DONE = new Set(['ok', 'same', 'conflict', 'warning', 'error', 'cancelled', 'skipped']);
const STEP_TEXT = { waiting: N_('Ausstehend'), running: N_('Läuft …'), ok: N_('Erledigt') };
const STEP_DONE = new Set(['ok', 'skipped']);

export const fmtSize = (b, opts) => fmtBytes(b, locale(), opts);

export function createImportDialog(host, { title = t('Import'), files = [], steps = null, file = null, cancelNote = '', log = false, total = null, body = null, onCancel, onClose } = {}) {
  let props = { title, onCancel, onClose, cancelNote, cancellable: true };
  const stepMode = Array.isArray(steps);
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  let finished = false;
  let busy = false;
  const api = { cancelled: false, closed: false };
  const items = stepMode
    ? steps.map((s) => ({ id: s.id, name: s.label, state: 'waiting', text: '', progress: null, action: null, detail: false }))
    : files.map((f) => ({ name: f.name, size: f.size, state: 'waiting', text: '', progress: null, action: null }));

  const frame = createDialogFrame({ kind: 'info', size: 'l', title, icon: 'tray-arrow-down', className: 'import-dialog', enterSubmits: false, onCancel: () => press() });
  const dlg = frame.dialog;
  const countEl = el('div', 'import-count');
  const bar = el('div', 'import-bar-fill');
  const barEl = el('div', 'import-bar', { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(items.length) }, bar);
  const list = body ?? el('div', stepMode ? 'import-list is-steps' : 'import-list', { role: 'list' });
  const note = el('div', 'import-note', { role: 'status' });
  const fileEl = stepMode && file ? el('div', 'import-file', { text: file.size != null ? `${file.name} · ${fmtSize(file.size)}` : file.name, title: file.name }) : null;
  if (stepMode) barEl.setAttribute('aria-valuemax', '100');
  const progressEl = el('div', 'import-progress', {}, countEl, barEl);
  frame.body.append(...(fileEl ? [fileEl] : []), progressEl, list, note);
  const makeRow = (it) => {
    const icon = el('span', 'import-icon mdi');
    const text = el('span', 'import-text');
    const state = el('span', 'import-state', {}, text);
    const row = stepMode
      ? el('div', 'import-row', { role: 'listitem', 'data-step': it.id }, icon, el('span', 'import-name', { text: it.name, title: it.name }), state)
      : el('div', 'import-row', { role: 'listitem' }, icon,
        el('span', 'import-name', { text: it.name, title: it.name }),
        el('span', 'import-size', { text: it.size != null ? fmtSize(it.size) : '' }), state);
    list.append(row);
    return { row, icon, state, text, btn: null };
  };
  const rows = items.map(makeRow);
  let stick = true;
  const atEnd = () => list.scrollTop + list.clientHeight >= list.scrollHeight - 4;
  if (log) list.addEventListener('scroll', () => { stick = atEnd(); });
  const follow = () => { if (log && stick) list.scrollTop = list.scrollHeight; };

  const done = () => {
    if (closed) return;
    closed = true;
    api.closed = true;
    if (!finished) api.cancelled = true;
    frame.close();
    props.onClose?.();
    resolve();
  };
  function cancel() {
    if (api.cancelled || finished || !props.cancellable) return;
    api.cancelled = true;
    note.textContent = props.cancelNote || t('Wird abgebrochen – die laufende Datei wird noch fertig verarbeitet …');
    renderButtons();
    props.onCancel?.();
  }

  function renderRow(i) {
    const it = items[i];
    const r = rows[i];
    const st = STATES[it.state] ?? STATES.waiting;
    r.row.className = `import-row is-${it.state}${it.detail ? ' is-detail' : ''}`;
    r.icon.className = `import-icon mdi mdi-${st.icon}`;
    let text = it.text || t(stepMode ? STEP_TEXT[it.state] ?? st.text : st.text);
    if (it.state === 'running' && !it.text) {
      if (stepMode) text = it.progress != null ? t('{prozent} %', { prozent: Math.floor(it.progress * 100) }) : text;
      else text = it.progress != null && it.progress < 1 ? t('Wird hochgeladen … {prozent} %', { prozent: Math.floor(it.progress * 100) }) : t('Wird verarbeitet …');
    }
    r.text.textContent = text;
    r.text.title = text;
    if (it.action && !r.btn) {
      r.btn = el('button', 'msg-btn import-action', { type: 'button' });
      r.btn.addEventListener('click', () => { if (!busy) items[i].action?.onClick(i); });
      r.state.append(r.btn);
    }
    if (r.btn) {
      r.btn.hidden = !it.action;
      r.btn.textContent = it.action?.label ?? '';
      r.btn.disabled = busy;
    }
  }
  function renderProgress() {
    if (body) return;
    if (stepMode) {
      const main = items.filter((x) => !x.detail);
      const all = log ? Math.max(total ?? main.length, main.length) : items.length;
      const sum = log && finished ? all : main.reduce((a, x) => a + (STEP_DONE.has(x.state) ? 1 : x.state === 'running' ? Math.min(1, Math.max(0, x.progress ?? 0)) : 0), 0);
      const pct = all ? Math.floor((sum / all) * 100) : 100;
      countEl.textContent = t('{prozent} %', { prozent: pct });
      bar.style.width = `${all ? (sum / all) * 100 : 100}%`;
      barEl.setAttribute('aria-valuenow', String(pct));
      return;
    }
    const n = items.filter((x) => DONE.has(x.state)).length;
    const run = items.find((x) => x.state === 'running');
    const part = run?.share != null ? Math.min(1, Math.max(0, run.share)) : run?.progress != null ? run.progress / 2 : 0;
    countEl.textContent = t('{n} von {gesamt}', { n, gesamt: items.length });
    bar.style.width = `${items.length ? ((n + part) / items.length) * 100 : 100}%`;
    barEl.setAttribute('aria-valuenow', String(n));
  }
  function renderButtons(focus = false) {
    const had = frame.foot.contains(document.activeElement);
    const buttons = finished ? [{ label: t('Schließen'), primary: true, disabled: busy }]
      : props.buttons ?? [{ label: t('Abbrechen'), cancel: true, disabled: api.cancelled || !props.cancellable }];
    const nodes = buttons.map((b) => {
      const btn = el('button', 'msg-btn' + (b.primary ? ' is-primary' : '') + (b.cancel ? ' is-cancel' : ''), { type: 'button', text: b.label, ...(b.action && { 'data-action': b.action }), ...(b.title && { title: b.title }) });
      btn.disabled = !!b.disabled;
      btn.addEventListener('click', b.onClick ? () => b.onClick() : press);
      return btn;
    });
    frame.setButtons(nodes);
    frame.setLocked(finished ? busy : !!props.buttons ? false : (api.cancelled || !props.cancellable));
    if (focus || had) frame.focusDefault();
  }
  function press() {
    if (!finished && props.buttons) props.buttons.find((b) => b.cancel)?.onClick?.();
    else if (!finished) cancel();
    else if (!busy) done();
  }

  items.forEach((_, i) => renderRow(i));
  renderProgress();
  frame.open(host);
  renderButtons(true);

  return Object.assign(api, {
    result,
    element: dlg,
    add(row = {}) {
      if (closed || !stepMode) return null;
      const { id = `row-${items.length}`, label = '', state = 'running', text = '', progress = null, detail = false } = row;
      items.push({ id, name: label, state, text, progress, action: null, detail });
      rows.push(makeRow(items[items.length - 1]));
      renderRow(items.length - 1);
      renderProgress();
      follow();
      return id;
    },
    set(key, next) {
      const i = typeof key === 'string' ? items.findIndex((x) => x.id === key) : key;
      if (closed || !items[i]) return;
      const started = next.state === 'running' && items[i].state !== 'running';
      items[i] = { ...items[i], text: '', progress: null, share: null, action: null, ...next };
      renderRow(i);
      renderProgress();
      if (started && !log) rows[i].row.scrollIntoView?.({ block: 'nearest' });
      else follow();
    },
    finish(summary = '') {
      if (closed) return;
      finished = true;
      if (summary instanceof Node) note.replaceChildren(summary); else note.textContent = summary;
      renderProgress();
      renderButtons(true);
      follow();
    },
    setBusy(on) {
      if (closed) return;
      busy = !!on;
      items.forEach((_, i) => renderRow(i));
      renderButtons();
    },
    update(next = {}) {
      if (closed) return;
      const was = props.cancellable;
      props = { ...props, ...next, cancellable: 'cancellable' in next ? next.cancellable !== false : props.cancellable };
      if ('title' in next) frame.setTitle(props.title);
      if ('progress' in next) progressEl.hidden = next.progress === false;
      if (body && 'count' in next) countEl.textContent = next.count;
      if (body && 'fraction' in next) {
        const f = Math.min(1, Math.max(0, next.fraction));
        bar.style.width = `${f * 100}%`;
        barEl.setAttribute('aria-valuenow', String(Math.round(f * 100)));
      }
      if ((props.cancellable !== was || 'buttons' in next) && !finished) renderButtons();
    },
    destroy() { done(); },
  });
}
