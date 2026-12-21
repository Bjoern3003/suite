import { el } from '../../shared/ui/dom.js';
import { t, locale } from '../../shared/ui/i18n.js';
import { N_ } from '../../shared/core/i18n.js';
import { createColumnTable } from '../../shared/ui/column-table.js';
import { ask } from '../../shared/ui/dialog.js';
import { handleSecureError } from '../../shared/ui/secure-access-prompt.js';
import { createRunToggle } from './run-toggle.js';
import { DEVICE_ICON, DEVICE_ICON_CLS } from '../../shared/ui/device-icon.js';
import { dsec, emptyNote } from '../../shared/ui/props-panel.js';
import { createNotes, progModeNotes } from '../../shared/ui/diag-notes.js';
import { createContextMenu } from '../../shared/ui/context-menu.js';
import { createTableSelection } from '../../shared/ui/table-select.js';
import { writeClipboard } from '../../shared/ui/app-context-menu.js';
import { parseAddress, addressName, addressTunnel } from '../../shared/core/line-scan.js';
import { sourceText } from './tool-source.js';

const POLL_MS = 1000;
const STOP_POLL_MS = 300;
const IDLE_POLL_MS = 2000;
const TARGET_POLL_MS = 2000;
const NOTE_MS = 5000;
const TX = {
  title: N_('Programmiermodus'),
  startTitle: N_('Suche nach Geräten im Programmiermodus starten'),
  stopTitle: N_('Suche anhalten'),
  hint: N_('„Start“ drücken, um nach Geräten im Programmiermodus zu suchen.'),
  waiting: N_('Noch kein Gerät im Programmiermodus – die Programmiertaste am Gerät drücken.'),
  stopping: N_('Die Suche wird angehalten …'),
  ended: N_('Die Suche ist angehalten – es wurde kein Gerät im Programmiermodus gemeldet.'),
  expired: N_('Die Suche wurde nach {n} Minuten ohne geöffnete Ansicht automatisch beendet.'),
};
const REFUSAL = {
  busy: N_('Es läuft bereits eine Suche nach Geräten im Programmiermodus.'),
  invalid: N_('Die Anfrage der Suche ist ungültig.'),
  notFound: N_('Die Suche gibt es nicht mehr.'),
};
export const COLUMNS = () => [
  { key: 'address', title: t('Adresse') }, { key: 'name', title: t('Name'), grow: 1, shrink: 'end', minWidth: 50 },
  { key: 'product', title: t('Produkt'), grow: 1, shrink: 'end', minWidth: 50 }, { key: 'since', title: t('Seit') },
];

export function createProgModeView(ctx, deps) {
  const st = { host: null, table: null, job: null, sel: null, timer: null, targetTimer: null, target: null, targetKnown: false, busy: false, stopping: false, paused: false, destroyed: false, toggle: null,
    notes: null, notesSig: null, sig: null, selection: null, shownErr: '', note: '', noteTimer: null, restored: false, propsSig: null, tab: 'info', epoch: 0 };
  const menu = createContextMenu();
  const api = () => ctx.config.api.diagnostics.progmode;
  const running = () => st.job?.state === 'running';
  const q = (sel) => st.host?.querySelector(sel);
  const dialog = (text) => ask(text, { title: t(TX.title), icon: 'alert-circle-outline', buttons: [{ label: t('OK'), value: true, primary: true }] });
  const codeOf = (e) => e?.data?.code ?? e?.code ?? '';
  const failText = (e) => { const c = codeOf(e); return REFUSAL[c] ? t(REFUSAL[c]) : c ? deps.errorText(c, e?.data?.detail ?? '') : e?.message ?? String(e); };

  function rows() {
    const names = deps.names();
    const project = deps.project();
    return (st.job?.devices ?? []).map((d) => {
      const ia = Number.isInteger(d.ia) ? d.ia : parseAddress(d.address);
      const inProject = !!project && names.devices?.has(ia);
      const prod = names.deviceProducts?.get(ia);
      const tunnel = inProject ? addressTunnel(names.devices.get(ia)) : null;
      return { ia, address: d.address, since: d.since, count: d.count ?? 1, inProject, deviceId: inProject ? (tunnel ? tunnel.deviceId : names.deviceIds?.get(ia)) || null : null, tunnelIndex: tunnel ? tunnel.index : null,
        name: inProject ? addressName(names.devices.get(ia)) : '',
        product: !project ? '' : !inProject ? t('nicht im Projekt') : tunnel ? t('Tunnel von {name}', { name: tunnel.deviceName }) : prod ? prod.text || prod.orderNumber : '' };
    });
  }
  const sinceText = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString(locale(), { timeStyle: 'medium' }); };
  const cellsOf = (r) => ({ address: r.count > 1 ? `${r.address} ×${r.count}` : r.address, name: r.name, product: r.product, since: sinceText(r.since) });

  function startWhy() { return st.targetKnown && st.target === null ? deps.errorText('none', '') : ''; }
  const expired = () => st.job?.reason === 'expired';
  const expiredText = () => t(TX.expired, { n: Math.max(1, Math.round((st.job?.idleMs ?? 1800000) / 60000)) });
  function statusText() {
    const j = st.job;
    if (!j || j.state === 'idle') return '';
    if (j.state === 'running') {
      if (st.stopping) return t(TX.stopping);
      const from = sourceText(j.source);
      return `${t('Suche läuft – Runde {n}', { n: j.rounds ?? 0 })}${from ? ` · ${from}` : ''}`;
    }
    if (j.state === 'error') return j.error ? deps.errorText(j.error.code, j.error.detail, j.error.params ?? null) : '';
    return expired() ? expiredText() : t('Die Suche ist angehalten.');
  }
  function redrawBar() {
    if (!st.host?.isConnected) return;
    const why = startWhy();
    st.toggle.update({ running: running() && !st.stopping, disabled: !!why || st.busy || st.stopping, title: st.stopping ? t(TX.stopping) : why });
    const j = st.job;
    if (j?.state === 'error' && j.error) fail(`job:${j.id}`, deps.errorText(j.error.code, j.error.detail, j.error.params ?? null), j.error.code);
    const line = q('.diag-scan-text');
    if (line) { const base = statusText(); line.textContent = st.note ? `${st.note}${base ? ` · ${base}` : ''}` : base; }
    const count = q('.diag-count');
    if (count) count.textContent = t('Geräte {n}', { n: rows().length });
  }
  function fail(key, text, code = '') {
    if (st.shownErr === key) return;
    st.shownErr = key;
    if (!code) { dialog(text); return; }
    handleSecureError({ api: ctx.config.api, unlockProject: ctx.unlockProjectFor, project: deps.project() || '', code, retry: () => start() }).then((handled) => { if (!handled) dialog(text); });
  }
  function redrawNotes() {
    if (!st.notes) return;
    const list = rows();
    const addresses = list.map((r) => r.address);
    const many = addresses.length < 2 && !!st.job?.multiple;
    const why = startWhy();
    const usb = deps.usbNotes?.(st.target) ?? [];
    const sig = JSON.stringify([locale(), addresses, many, why, usb]);
    if (sig === st.notesSig) return;
    st.notesSig = sig;
    st.notes.set([...(why ? [{ level: 'warning', id: 'start-blocked', text: why }] : []), ...usb, ...progModeNotes(addresses),
      ...(many ? [{ level: 'warning', id: 'progmode-same', text: t('Mehrere Geräte mit derselben Adresse {address} sind im Programmiermodus.', { address: addresses[0] ?? '' }) }] : [])]);
  }
  function redrawTable(force = false) {
    const box = q('.diag-telegrams');
    if (!box) return;
    if (document.querySelector('.col-menu')) { if (!st.later) { st.later = true; const wait = () => { if (document.querySelector('.col-menu')) requestAnimationFrame(wait); else { st.later = false; redrawTable(force); } }; requestAnimationFrame(wait); } return; }
    const list = rows();
    st.selection?.prune(list.map((r) => r.ia));
    const sig = JSON.stringify([locale(), running(), st.job?.id ?? '', expired(), list.map((r) => [r.ia, cellsOf(r)])]);
    if (!force && st.table && sig === st.sig && box.firstChild) return;
    st.sig = sig;
    const { scrollTop, scrollLeft } = box;
    const sortValue = (r, k) => (k === 'address' ? r.ia : k === 'since' ? Date.parse(r.since) || 0 : String(cellsOf(r)[k] ?? '').toLocaleLowerCase(locale()));
    box.querySelector('.diag-empty')?.remove();
    if (st.table && st.table.table.parentNode === box) st.table.update({ columns: COLUMNS(), items: list });
    else {
      st.table?.destroy();
      box.replaceChildren();
      st.table = createColumnTable(box, {
        storeKey: 'openknx.cols.diagprogmode', cls: 'data-table project-devices-table diag-table',
        columns: COLUMNS(), items: list, lead: true, fit: true, value: sortValue, defaultSort: { key: 'address', dir: 1 }, onChange: () => redrawTable(true),
        row: (r) => ({ tr: el('tr', r.count > 1 ? 'diag-warn' : '', { 'data-device': String(r.ia) }), cells: cellsOf(r),
          lead: el('span', `mdi mdi-${DEVICE_ICON} ${DEVICE_ICON_CLS}`, { 'aria-hidden': 'true' }) }),
      });
    }
    if (!list.length) box.append(el('p', 'diag-empty', { text: running() ? t(TX.waiting) : expired() ? expiredText() : st.job && st.job.state !== 'idle' ? t(TX.ended) : t(TX.hint) }));
    box.scrollLeft = scrollLeft;
    box.scrollTop = scrollTop;
    st.selection?.sync();
  }
  const redraw = () => { redrawBar(); redrawNotes(); redrawTable(); };

  function adopt(job) {
    const was = running();
    st.job = job;
    if (!running()) st.stopping = false;
    redraw();
    if (was !== running()) { deps.onState?.(); ctx.renderProps?.(); }
    else if (propsSig() !== st.propsSig) ctx.renderProps?.();
    schedule();
  }
  function propsSig() {
    const rs = rows();
    const r = rs.find((x) => x.ia === st.sel);
    return JSON.stringify([locale(), st.tab, st.sel, r ? [r, sinceText(r.since)] : null, rs.length, rs.filter((x) => x.inProject).length,
      ...(st.tab === 'stats' ? [statusText(), st.job?.rounds ?? '', sourceText(st.job?.source)] : [])]);
  }
  function schedule() {
    clearTimeout(st.timer);
    st.timer = null;
    if (st.destroyed || st.paused) return;
    if (running()) st.timer = setTimeout(poll, st.stopping ? STOP_POLL_MS : POLL_MS);
    else if (st.host?.isConnected) st.timer = setTimeout(poll, IDLE_POLL_MS);
  }
  async function poll(force = false) {
    clearTimeout(st.timer);
    st.timer = null;
    if (st.destroyed) return;
    if (force !== true && !deps.shown()) { st.paused = true; return; }
    st.paused = false;
    const mine = st.epoch;
    try {
      if (running()) {
        const v = await api().get(st.job.id);
        if (st.destroyed) return;
        if (mine !== st.epoch) { schedule(); return; }
        adopt(v);
        return;
      }
      const v = await api().latest();
      if (st.destroyed) return;
      if (mine !== st.epoch) { schedule(); return; }
      if (v && v.state !== 'idle' && v.id !== undefined && (v.id !== st.job?.id || v.state !== st.job?.state)) { adopt(v); return; }
    } catch (e) {
      if (st.destroyed) return;
      if (mine !== st.epoch) { schedule(); return; }
      if (running() && codeOf(e) === 'notFound') { adopt({ ...st.job, state: 'cancelled', cancellable: false }); return; }
    }
    schedule();
  }
  function resume() { poll(true); }
  async function refreshTarget() {
    clearTimeout(st.targetTimer);
    st.targetTimer = null;
    const before = JSON.stringify([st.target, st.targetKnown]);
    try { const s = await deps.groupStatus(); st.target = s?.target ?? null; st.targetKnown = !!s; } catch { st.target = undefined; }
    if (st.destroyed) return;
    if (JSON.stringify([st.target, st.targetKnown]) !== before) { redrawBar(); redrawNotes(); }
    if (st.host?.isConnected) st.targetTimer = setTimeout(refreshTarget, TARGET_POLL_MS);
  }

  async function start() {
    if (running() || st.busy) return;
    st.busy = true;
    st.note = '';
    redrawBar();
    st.epoch++;
    try {
      const v = await api().start({ project: deps.project() || null });
      st.epoch++;
      if (!st.destroyed) adopt(v);
    } catch (e) {
      if (st.destroyed) return;
      if (codeOf(e) === 'busy') await poll(true);
      else dialog(failText(e));
    }
    st.busy = false;
    redraw();
  }
  async function stop() {
    if (!running() || st.stopping) return;
    st.stopping = true;
    redrawBar();
    st.epoch++;
    try {
      const v = await api().cancel(st.job.id);
      st.epoch++;
      if (!st.destroyed) adopt(v);
    } catch (e) {
      st.stopping = false;
      if (st.destroyed) return;
      redrawBar();
      dialog(failText(e));
    }
  }
  function sayNote(text) {
    st.note = text;
    clearTimeout(st.noteTimer);
    st.noteTimer = setTimeout(() => { st.note = ''; redrawBar(); }, NOTE_MS);
    redrawBar();
  }
  async function switchOff(r) {
    try {
      await ctx.config.api.diagnostics.device.setProgMode(r.address, false, { ...(deps.project() && { project: deps.project() }), from: 'progmode' });
      sayNote(t('Programmiermodus von {address} ausgeschaltet', { address: r.address }));
    } catch (e) { dialog(e?.message ?? String(e)); }
  }
  const showInProject = (r) => { if (r.deviceId) globalThis.location.hash = `#/prj/${deps.project()}/dev/${r.deviceId}${r.tunnelIndex !== null ? `/tunnel/${r.tunnelIndex}` : ''}`; };
  const actionsOf = (r) => [
    { action: 'off', icon: 'toggle-switch-off-outline', label: t('Programmiermodus aus') },
    { action: 'device', icon: 'open-in-new', label: t('Im Bereich Gerät öffnen'), shortcut: 'enter', gesture: 'dblclick' },
    ...(r.deviceId ? [{ action: 'project', icon: 'folder-open-outline', label: t('Im Projekt zeigen') }] : []),
    { action: 'copy', icon: 'content-copy', label: t('Adresse kopieren') },
  ];
  function runAction(action, r) {
    if (action === 'off') switchOff(r);
    else if (action === 'device') deps.openDevice(r.address);
    else if (action === 'project') showInProject(r);
    else if (action === 'copy') writeClipboard(r.address);
  }
  function openMenu(r, e) { menu.open(actionsOf(r), e.clientX, e.clientY, (action) => runAction(action, r), { target: e.target }); }
  const rowOf = (ia) => rows().find((x) => x.ia === ia);

  function tools() {
    st.toggle = createRunToggle({ action: 'progmode-toggle', startText: t('Start'), stopText: t('Stopp'), onStart: start, onStop: stop, startTitle: t(TX.startTitle), stopTitle: t(TX.stopTitle) });
    st.toggle.element.dataset.fitPrio = '2';
    return [st.toggle.element, el('span', 'spacer')];
  }
  function main() {
    st.notes = createNotes();
    st.notesSig = null;
    return [st.notes.element, el('div', 'diag-telegrams diag-scroll'),
      el('div', 'cat-bottom diag-bottom', {}, el('span', 'diag-scan-text', { role: 'status', 'aria-live': 'polite' }), el('span', 'diag-count diag-scan-count'))];
  }
  function mount(host) {
    st.host = host;
    st.destroyed = false;
    st.table?.destroy();
    st.table = null;
    st.sig = null;
    const prev = st.selection?.state();
    st.selection?.destroy();
    const box = q('.diag-telegrams');
    st.selection = box ? createTableSelection(box, {
      attr: 'data-device', parseId: Number, multi: false,
      onChange: ({ active }) => { st.sel = active; ctx.renderProps?.(); },
      onOpen: (ia) => { const r = rowOf(ia); if (r) deps.openDevice(r.address); },
      keyHandlers: { onOpen: (tr) => { const r = rowOf(Number(tr.dataset.device)); if (r) deps.openDevice(r.address); } },
      onContextMenu: (ia, e) => { e.preventDefault(); const r = rowOf(ia); if (r) openMenu(r, e); },
    }) : null;
    if (prev) st.selection?.set({ ids: prev.ids, anchor: prev.anchor, active: prev.active });
    redraw();
    refreshTarget();
    st.paused = false;
    resume();
  }
  function props(tab) {
    st.tab = tab === 'stats' ? 'stats' : 'info';
    st.propsSig = propsSig();
    const rs = rows();
    if (tab === 'stats') {
      const j = st.job;
      return el('div', 'details', {},
        el('header', 'details-head', {}, el('h2', '', { text: t(TX.title) }), el('div', 'muted', { text: t('Statistik') })),
        dsec(t('Suche'), [[t('Zustand'), statusText()], [t('Runden'), j?.rounds ?? ''], ...(sourceText(j?.source) ? [[t('Absender'), sourceText(j.source)]] : [])]),
        dsec(t('Geräte'), [[t('Gefunden'), rs.length], [t('im Projekt'), rs.filter((r) => r.inProject).length]]));
    }
    const r = rs.find((x) => x.ia === st.sel);
    if (!r) return emptyNote(t('Kein Gerät gewählt'));
    const buttons = actionsOf(r).map((a) => {
      const b = el('button', 'btn', { type: 'button', 'data-action': `progmode-${a.action}` }, el('span', `mdi mdi-${a.icon}`), el('span', '', { text: a.label }));
      b.addEventListener('click', () => runAction(a.action, r));
      return b;
    });
    return el('div', 'details', {},
      el('header', 'details-head', {}, el('h2', '', { text: `${r.address}${r.name ? ` ${r.name}` : ''}` }), el('div', 'muted', { text: t(TX.title) })),
      dsec(t('Gerät'), [[t('Adresse'), r.address], [t('Name'), r.name], [t('Produkt'), r.product], [t('Seit'), sinceText(r.since)],
        ...(r.count > 1 ? [[t('Antworten je Runde'), String(r.count)]] : [])]),
      el('section', 'details-section', {}, el('h3', '', { text: t('Aktionen') }), el('div', 'props-actions', {}, ...buttons)));
  }

  return { tools, main, mount, props, refreshTarget, stop, resume, rerender: () => { redrawBar(); redrawNotes(); redrawTable(true); },
    destroy() { st.destroyed = true; clearTimeout(st.timer); clearTimeout(st.targetTimer); clearTimeout(st.noteTimer); st.selection?.destroy(); st.selection = null; st.table?.destroy(); menu.destroy(); }, state: st };
}
