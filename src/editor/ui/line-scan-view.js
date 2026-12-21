import { el, NO_AUTOFILL } from '../../shared/ui/dom.js';
import { uiSelect, labelSelect } from '../../shared/ui/ui-select.js';
import { t, tn, locale } from '../../shared/ui/i18n.js';
import { N_ } from '../../shared/core/i18n.js';
import { createColumnTable } from '../../shared/ui/column-table.js';
import { ask } from '../../shared/ui/dialog.js';
import { handleSecureError } from '../../shared/ui/secure-access-prompt.js';
import { createRunToggle } from './run-toggle.js';
import { createReconstructDialog } from '../../shared/ui/reconstruct-dialog.js';
import { reconstructOnline } from '../../shared/ui/reconstruct-online.js';
import { DEVICE_ICON, DEVICE_ICON_CLS } from '../../shared/ui/device-icon.js';
import { dsec, emptyNote } from '../../shared/ui/props-panel.js';
import { apduRows, apduWayText } from '../../shared/ui/apdu-view.js';
import { createNotes, conflictNotes, tunnelNotes, progModeNotes } from '../../shared/ui/diag-notes.js';
import { tunnelCheck } from '../core/tunnel-check.js';
import { sourceText } from './tool-source.js';
import { lineScanRows, mergeFound, parseLine, maskInfo, IN_USE_TEXT, addressTunnel } from '../../shared/core/line-scan.js';
import { appStateText, appStateDetail } from '../../shared/ui/app-state.js';
import { createRun, reconstructDevices, deviceReport, withPresets, undoEnv, stateEnv, applicationCell, catalogCell } from '../../shared/ui/reconstruct-run.js';
import { iaText } from '../../shared/core/knxip.js';
import { APDU_STD } from '../../shared/core/apdu.js';
import { createContextMenu } from '../../shared/ui/context-menu.js';
import { createTableSelection } from '../../shared/ui/table-select.js';

const TARGET_POLL_MS = 2000;
const POLL_MS = 300;
const PENDING = '…';
const STATUS_TEXT = { project: N_('im Projekt'), foreign: N_('nicht im Projekt'), missing: N_('im Projekt, nicht gefunden'), differs: N_('andere Applikation') };
const STATE_TEXT = { reading: N_('Gerät antwortet, lese Angaben …'), read: N_('Gerät antwortet'), heard: N_('Gerät gefunden'), noreply: N_('Gerät gefunden, keine Antwort auf die Maskenabfrage'), missing: N_('nicht gefunden') };
const HOW_TEXT = { disconnect: N_('T_Disconnect'), ack: N_('T_ACK'), data: N_('Daten'), other: N_('Telegramm') };
const TX = {
  title: N_('Linien-Scan'), startTitle: N_('Linien-Scan starten – es werden lesende Telegramme auf den Bus gesendet'), stopTitle: N_('Linien-Scan abbrechen'),
  busy: N_('Es läuft bereits ein Linien-Scan.'),
  hint: N_('Linie wählen und „Start“ drücken – der Scan sendet lesende Telegramme auf den Bus.'),
};
const REFUSAL = { invalid: N_('Ungültige Linie – erwartet wird „Bereich.Linie“, z. B. 1.1.'), busmonitorActive: N_('Der Busmonitor läuft – bitte erst anhalten.') };

const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');
export const manufacturerText = (m) => (Number.isInteger(m) ? `M-${hex4(m)}` : '');
export function maskText(mask) {
  const m = maskInfo(mask);
  return m.profile ? `${m.text} (${t(m.profile)})` : m.text;
}

export { applicationCell, catalogCell };

export const progModeText = (v) => (v === true ? t('an') : v === false ? t('aus') : '');
export { appStateText, appStateDetail };

export const deviceStateText = (r) => (r.conflict ? t('Adresskonflikt') : r.tunnel ? t('Tunnel-Adresse') : r.inUse ? t('in Benutzung') : appStateText(r));
export function deviceStateDetail(r) {
  return [...(r.conflict ? [t('Adresskonflikt')] : []), ...(r.tunnel ? [t('Tunnel-Adresse')] : []), ...(r.inUse ? [t(r.inUseText || IN_USE_TEXT)] : []), appStateDetail(r)].filter(Boolean).join(' · ');
}

export const apduDeviceText = (r) => (Number.isInteger(r.apduDevice) && !r.apduFixed ? String(r.apduDevice) : r.apduFixed || r.apdu ? String(APDU_STD) : '');
export function apduDeviceTitle(r) {
  if (!apduDeviceText(r)) return '';
  return Number.isInteger(r.apduDevice) && !r.apduFixed ? t('Gemeldet') : t('Standard');
}

export const scanCells = (r, pending = false) => {
  const wait = pending && (r.state === 'heard' || r.state === 'reading');
  const or = (v, text) => (v === null || v === undefined ? (wait ? PENDING : '') : text);
  const app = applicationCell(r);
  const status = r.status === 'project' && r.appDiffers ? STATUS_TEXT.differs : STATUS_TEXT[r.status];
  const statusText = r.status ? t(status) : '';
  const deviceState = deviceStateText(r);
  const apduDevice = apduDeviceText(r);
  const apduWay = apduWayText(r.apdu);
  return { address: r.address, name: r.name, status: statusText, mask: or(r.mask, maskText(r.mask)),
    apduDevice: or(apduDevice || null, apduDevice), apduWay: or(apduWay || null, apduWay),
    manufacturer: or(r.manufacturer, manufacturerText(r.manufacturer)), serial: or(r.serial, r.serial),
    appState: or(deviceState || null, deviceState), progMode: or(r.progMode, progModeText(r.progMode)),
    application: or(app, app), catalog: or(catalogCell(r), catalogCell(r)) };
};

export function createLineScanView(ctx, deps) {
  const st = { host: null, table: null, job: null, sel: null, line: '', timer: null, cleared: null, kept: [], error: '', shownErr: '', toggle: null, target: null, busy: false, destroyed: false, bar: null,
    adoptToggle: null, recheck: new Set(), selection: null, run: null, lastProject: null };
  const menu = createContextMenu();
  const api = () => ctx.config.api.diagnostics.lineScan;
  const running = () => st.job?.state === 'running';
  const runActive = () => !!st.run?.active;
  const pend = () => running() || st.recheck.size > 0;
  const q = (sel) => st.host?.querySelector(sel);
  const lines = () => deps.names().lines ?? [];
  const merged = () => mergeFound(st.kept, st.job?.found ?? []);
  const shown = () => {
    const list = merged();
    if (!st.recheck.size) return list;
    const out = list.map((d) => (st.recheck.has(d.ia) ? { address: d.address, ia: d.ia, how: d.how, state: 'reading' } : d));
    for (const ia of st.recheck) if (!out.some((d) => d.ia === ia)) out.push({ address: iaText(ia), ia, how: 'direct', state: 'reading' });
    return out;
  };
  const rowsWith = (index) => {
    const names = deps.names();
    return lineScanRows(shown(), names.devices, { line: st.job?.line ?? st.line, compare: !!deps.project(), done: st.job?.state === 'done', projectApps: names.deviceApps ?? new Map(), projectProducts: names.deviceProducts ?? new Map(), index, tunnel: tunnelStatus().addresses, lang: ctx.config.lang?.() });
  };
  const rows = () => rowsWith(null);
  const RF_MODE_TEXT = { ready: 'Ready', fast: 'Fast', slow: 'Slow' };
  function progressLine() {
    const j = st.job;
    if (!j || j.state === 'idle') return '';
    const s = j.steps ?? {};
    if (j.state === 'running') {
      const withMode = (text) => (j.rfMode ? t('{text} – RF-Modus {mode}', { text, mode: RF_MODE_TEXT[j.rfMode] ?? j.rfMode }) : text);
      if (j.step === 'scan') return withMode(t('Suche in Linie {line}: Adresse {done}/{total}', { line: j.line, done: s.scan?.done ?? 0, total: s.scan?.total ?? 256 }));
      if (j.step === 'collect') return withMode(t('Linie {line}: warte auf Antworten …', { line: j.line }));
      return withMode(t('Linie {line}: lese Geräte {done}/{total}', { line: j.line, done: s.read?.done ?? 0, total: s.read?.total ?? 0 }));
    }
    const n = (j.found ?? []).length;
    if (j.state === 'done') return tn(n, 'Linie {line}: Scan beendet, 1 Gerät gefunden.', 'Linie {line}: Scan beendet, {n} Geräte gefunden.', { line: j.line });
    if (j.state === 'cancelled') return tn(n, 'Linie {line}: Scan abgebrochen, bisher 1 Gerät gefunden.', 'Linie {line}: Scan abgebrochen, bisher {n} Geräte gefunden.', { line: j.line });
    return tn(n, 'Linie {line}: Scan fehlgeschlagen, bisher 1 Gerät gefunden.', 'Linie {line}: Scan fehlgeschlagen, bisher {n} Geräte gefunden.', { line: j.line });
  }
  function progressValue() {
    const j = st.job;
    const s = j?.steps ?? {};
    if (!j || j.state === 'idle') return { value: 0, max: 1 };
    if (j.state !== 'running') return { value: 1, max: 1 };
    const part = (x) => (x?.total ? Math.min(1, (x.done ?? 0) / x.total) : 0);
    return { value: Math.round((part(s.scan) * 70 + part(s.collect) * 20 + part(s.read) * 10)), max: 100 };
  }
  function fail(key, text, code = '') {
    if (st.shownErr === key) return;
    st.shownErr = key;
    const show = () => ask(text, { title: t('Linien-Scan'), icon: 'alert-circle-outline', buttons: [{ label: t('OK'), value: true, primary: true }] });
    if (!code) { show(); return; }
    handleSecureError({ api: ctx.config.api, unlockProject: ctx.unlockProjectFor, project: deps.project() || '', code, retry: () => start() }).then((handled) => { if (!handled) show(); });
  }

  function pickWhy(r) {
    return r.status === 'missing' || r.state === 'missing' ? t('Das Gerät wurde nicht gefunden.') : r.state === 'noreply' ? t('Das Gerät hat nicht auf die Maskenabfrage geantwortet.')
      : r.inUse ? t(r.inUseText || IN_USE_TEXT) : '';
  }
  const isMarked = (ia) => !!st.selection?.has(ia);
  const markedRows = () => rows().filter((r) => isMarked(r.ia) && !pickWhy(r));
  function selectionChanged({ active }) {
    st.sel = active;
    syncAdopt();
    ctx.renderProps?.();
  }

  const adoptWhy = () => (running() ? t('Die Suche läuft – erst abbrechen oder abwarten.') : markedRows().length ? '' : t('Geräte markieren, die rekonstruiert werden sollen.'));
  function syncAdopt() {
    if (!st.adoptToggle) return;
    const why = adoptWhy();
    st.adoptToggle.update({ disabled: !!why || runActive(), title: why });
  }

  function startWhy() {
    if (st.targetKnown && st.target === null) return deps.errorText('none', '');
    return '';
  }

  function redrawBar() {
    if (!st.host?.isConnected) return;
    const r = running();
    const why = startWhy();
    st.toggle.update({ running: r, disabled: !!why || st.busy || runActive() || st.recheck.size > 0, title: why });
    q('[data-action="scan-clear"]').disabled = r || runActive() || (!st.job && !st.run);
    const sel = q('#diag-line');
    if (sel) sel.disabled = r || runActive();
    if (st.job?.state === 'error' && st.job.error) fail(`job:${st.job.id}`, deps.errorText(st.job.error.code, st.job.error.detail, st.job.error.params ?? null), st.job.error.code);
    const pv = progressValue();
    const prog = q('.diag-progress');
    prog.max = pv.max;
    prog.value = pv.value;
    const text = progressLine();
    const from = st.job && st.job.state !== 'idle' ? sourceText(st.job.source) : '';
    const line = q('.diag-scan-text');
    line.textContent = from && text ? `${text} · ${from}` : text;
    line.title = from;
    st.bar.hidden = !(st.job && st.job.state !== 'idle');
    q('.diag-count').textContent = t('Geräte {n}', { n: merged().filter((d) => d.state !== 'missing').length });
    syncAdopt();
  }
  const columns = () => [
    { key: 'address', title: t('Adresse'), sample: '15.15.255' }, { key: 'name', title: t('Name'), grow: 1, sample: 'OpenKNX: Zaehlermodul XX' },
    { key: 'status', title: t('Projektstatus'), sample: t(STATUS_TEXT.missing) },
    { key: 'appState', title: t('Gerätestatus'), sample: t('Tunnel-Adresse') }, { key: 'progMode', title: t('Programmiermodus'), sample: t('aus') },
    { key: 'application', title: t('Applikation'), sample: 'OpenKNX: Zaehlermodul XX v1.2' },
    { key: 'mask', title: t('Maskenversion'), sample: '0705 (BIM M112)' },
    { key: 'manufacturer', title: t('Hersteller'), sample: 'M-00C5' }, { key: 'serial', title: t('Seriennummer'), grow: 1, sample: '00C5:01020304' },
    { key: 'apduDevice', title: t('APDU Gerät'), sample: '254' }, { key: 'apduWay', title: t('APDU Weg'), grow: 1, sample: t('{m} ({limiter}), Rest nicht gemeldet', { m: 254, limiter: t('Koppler {address}', { address: '15.15.0' }) }) },
  ];
  function redrawTable(force = false) {
    const box = q('.diag-telegrams');
    if (!box) return;
    if (document.querySelector('.col-menu')) { if (!st.later) { st.later = true; const wait = () => { if (document.querySelector('.col-menu')) requestAnimationFrame(wait); else { st.later = false; redrawTable(force); } }; requestAnimationFrame(wait); } return; }
    const list = rows();
    st.selection?.prune(list.map((r) => r.ia));
    const sig = JSON.stringify([locale(), running(), st.job?.state ?? '', st.job?.id ?? '', list.map((r) => [r.ia, r.status, r.state, scanCells(r, pend())])]);
    if (!force && st.table && sig === st.sig && box.firstChild) return;
    st.sig = sig;
    const { scrollTop, scrollLeft } = box;
    st.table?.destroy();
    st.table = null;
    box.replaceChildren();
    const sortValue = (r, k) => {
      if (k === 'address') return r.ia;
      return String(scanCells(r, pend())[k] ?? '').toLocaleLowerCase(locale());
    };
    st.table = createColumnTable(box, {
      storeKey: 'openknx.cols.diaglinescan', cls: 'data-table project-devices-table diag-table',
      columns: columns(), items: list, lead: true, fitCells: true, value: sortValue, defaultSort: { key: 'address', dir: 1 }, onChange: () => redrawTable(true),
      row: (r) => {
        const tr = el('tr', `${isMarked(r.ia) ? 'selected ' : ''}${r.status === 'missing' || r.conflict ? 'diag-bad ' : r.tunnel ? 'diag-warn ' : ''}`.trim(), { 'data-device': String(r.ia) });
        const cells = { ...scanCells(r, pend()), ...(deviceStateDetail(r) && { appState: el('span', '', { text: deviceStateText(r), title: deviceStateDetail(r) }) }),
          ...(apduDeviceTitle(r) && apduDeviceText(r) && { apduDevice: el('span', '', { text: apduDeviceText(r), title: apduDeviceTitle(r) }) }) };
        const icon = el('span', `mdi mdi-${r.status === 'missing' ? 'help-network-outline' : DEVICE_ICON} ${r.status === 'missing' ? '' : DEVICE_ICON_CLS}`.trim(), { 'aria-hidden': 'true' });
        return { tr, cells, lead: icon };
      },
    });
    if (!list.length) box.append(el('p', 'diag-empty', { text: running() ? t('Noch kein Gerät gefunden.') : st.job?.state === 'done' ? t('In dieser Linie wurde kein Gerät gefunden.') : t(TX.hint) }));
    box.scrollLeft = scrollLeft;
    box.scrollTop = scrollTop;
    st.selection?.sync();
    syncAdopt();
  }
  const tunnelStatus = () => (deps.project() && st.target?.kind === 'tunnel' ? tunnelCheck(st.target, deps.names().devices ?? new Map(), deps.names().deviceLabels) : { addresses: [], duplicates: [], projectDevices: [] });
  function redrawNotes() {
    if (!st.notes) return;
    const list = rows();
    const prog = [...list.filter((r) => r.progMode === true).map((r) => r.address), ...(st.job?.progModeDevices ?? [])];
    const why = startWhy();
    const usb = deps.usbNotes?.(st.target) ?? [];
    const sig = JSON.stringify([locale(), list.map((r) => [r.address, r.conflict]), tunnelStatus(), prog, why, usb]);
    if (sig === st.notesSig) return;
    st.notesSig = sig;
    st.notes.set([...(why ? [{ level: 'warning', id: 'start-blocked', text: why }] : []), ...conflictNotes(list), ...tunnelNotes(tunnelStatus()), ...usb, ...progModeNotes(prog)]);
  }
  const redraw = () => { redrawBar(); redrawNotes(); redrawTable(); };

  function schedule() {
    clearTimeout(st.timer);
    st.timer = null;
    if (st.destroyed || !st.host?.isConnected || st.host.hidden || !running()) return;
    st.timer = setTimeout(refresh, POLL_MS);
  }
  async function refresh() {
    clearTimeout(st.timer);
    st.timer = null;
    try {
      const v = await api().latest();
      const lost = running() && v && v.id !== st.job.id;
      if (lost) {
        st.job = { ...st.job, state: 'cancelled' };
        ask(t('Der Scan wurde abgebrochen, weil der Server neu gestartet wurde. Die bis dahin gefundenen Geräte bleiben stehen.'),
          { title: t('Linien-Scan'), icon: 'information-outline', buttons: [{ label: t('OK'), value: true, primary: true }] });
      }
      else {
        if (!st.destroyed && v && v.id !== st.cleared) st.job = v.state === 'idle' ? null : v;
        st.shownErr = st.shownErr.startsWith('net:') ? '' : st.shownErr;
      }
    } catch (e) { fail(`net:${e?.message ?? e}`, e?.message ?? String(e)); }
    if (st.destroyed) return;
    if ((st.job?.state ?? '') !== st.lastJobState) { st.lastJobState = st.job?.state ?? ''; refreshTarget(); deps.onState?.(); }
    redraw();
    if (running()) ctx.renderProps?.();
    schedule();
  }
  async function refreshTarget() {
    clearTimeout(st.targetTimer);
    st.targetTimer = null;
    const before = JSON.stringify([st.target, st.targetKnown]);
    try { const s = await deps.groupStatus(); st.target = s?.target ?? null; st.targetKnown = !!s; } catch { st.target = undefined; }
    if (st.destroyed) return;
    if (JSON.stringify([st.target, st.targetKnown]) !== before) {
      redrawBar();
      redrawNotes();
      redrawTable();
    }
    if (st.host?.isConnected) st.targetTimer = setTimeout(refreshTarget, TARGET_POLL_MS);
  }

  async function start() {
    const line = (q('#diag-line')?.value ?? st.line).trim();
    const ln = parseLine(line);
    if (!ln) { ask(t(REFUSAL.invalid), { title: t('Linien-Scan'), icon: 'alert-circle-outline', buttons: [{ label: t('OK'), value: true, primary: true }] }); return; }
    st.line = `${ln.b}.${ln.l}`;
    st.kept = merged();
    st.busy = true;
    redrawBar();
    try {
      const expect = deps.project() ? [...(deps.names().devices ?? new Map())].filter(([ia, e]) => (ia >> 8) === ln.id && !addressTunnel(e)).map(([ia]) => ia).map((ia) => `${ia >> 12}.${(ia >> 8) & 15}.${ia & 255}`) : [];
      st.job = await api().start(st.line, { application: true, page: 'scan', status: true, apdu: true, ...(deps.project() && { project: deps.project() }), ...(expect.length && { expect }) });
      st.cleared = null;
      st.selection?.set({ active: null });
      if (!runActive()) st.run = null;
    } catch (e) {
      const code = e?.data?.code;
      ask(code === 'busy' ? t(TX.busy) : REFUSAL[code] ? t(REFUSAL[code]) : e?.message ?? String(e), { title: t('Linien-Scan'), icon: 'alert-circle-outline', buttons: [{ label: t('OK'), value: true, primary: true }] });
    }
    st.busy = false;
    redraw();
    ctx.renderProps?.();
    schedule();
  }
  async function stop() {
    if (!st.job?.id) return;
    try { st.job = await api().cancel(st.job.id); } catch (e) { ask(e?.message ?? String(e), { title: t('Linien-Scan'), icon: 'alert-circle-outline', buttons: [{ label: t('OK'), value: true, primary: true }] }); }
    redraw();
    refresh();
  }
  function clear() {
    st.cleared = st.job?.id ?? null;
    st.job = null;
    st.kept = [];
    st.selection?.clear();
    st.sel = null;
    if (!runActive()) st.run = null;
    redraw();
    ctx.renderProps?.();
  }
  const entriesOf = (plans, run, project) => plans.map(({ r, plan }) => ({ id: String(r.ia), name: `${r.address} ${r.name || plan.product?.name || ''}`.trim(), item: run.items.get(r.ia),
    report: () => deviceReport(run, r.ia, { errorText: deps.errorText, project }) }));
  async function executeRun(dlg, plans, run, { project, choice, applyChoice: pick, onOk }) {
    const draw = () => { redraw(); dlg.update(); };
    draw();
    ctx.renderProps?.();
    try {
      await reconstructDevices({ api: ctx.config.api, project, errorText: deps.errorText, choice, applyChoice: pick, undo: undoEnv(ctx), ...stateEnv(ctx), redraw: draw, renderProps: () => ctx.renderProps?.(), onOk, wantDevice: true, from: 'linescan' }, plans, run);
      run.active = false;
      try { await deps.projectChanged?.(); } catch (e) { fail(`reload:${e?.message ?? e}`, e?.message ?? String(e)); }
      redraw();
      ctx.renderProps?.();
    } catch (e) {
      fail(`run:${e?.message ?? e}`, e?.message ?? String(e));
    } finally {
      run.active = false;
      dlg.finish();
    }
  }
  function openReconstruct(targets) {
    if (runActive() || !targets.length) return;
    const ias = new Set(targets.map((r) => r.ia));
    const project = deps.project();
    const dlg = createReconstructDialog(document.body, {
      subtitle: tn(targets.length, '1 Gerät', '{n} Geräte', { n: targets.length }),
      onCancel: () => { if (st.run) st.run.cancelled = true; dlg.update(); },
      prepare: {
        api: ctx.config.api, online: reconstructOnline(ctx), project, canAdd: !!ctx.config.api.projects?.devices?.add, readOnly: !!ctx.projectArchived?.(project), catalogs: deps.catalogs,
        rowsFor: (index) => rowsWith(index).filter((r) => ias.has(r.ia)),
        onStart: async (sel) => {
          if (deps.project() !== project) throw new Error(t('Das Projekt wurde gewechselt – die Rekonstruktion wurde nicht gestartet. Bitte den Dialog schließen und neu öffnen.'));
          const plans = sel.plans.map(({ r, plan }) => ({ r, plan: withPresets(plan, { connect: t(STATE_TEXT[r.state] ?? STATE_TEXT.heard), detect: applicationCell(r) ?? '' }) }));
          const run = createRun(plans, { choice: sel.choice });
          st.run = run;
          dlg.begin(entriesOf(plans, run, project));
          await executeRun(dlg, plans, run, { project, choice: sel.choice, applyChoice: sel.applyChoice, onOk: () => {} });
        },
      },
    });
    return dlg;
  }
  async function recheckRow(r) {
    if (running() || runActive() || st.recheck.size) return;
    st.recheck.add(r.ia);
    redraw();
    try {
      const d = await ctx.config.api.diagnostics.lineScan.recheck(r.address, { ...(deps.project() && { project: deps.project() }) });
      const { source, ...dev } = d;
      const put = (list) => [...(list ?? []).filter((x) => x.ia !== r.ia), dev];
      st.kept = st.kept.filter((x) => x.ia !== r.ia);
      if (st.job) st.job = { ...st.job, found: put(st.job.found) }; else st.kept = put(st.kept);
    } catch (e) {
      const code = e?.data?.code;
      st.recheck.delete(r.ia);
      if (await handleSecureError({ api: ctx.config.api, unlockProject: ctx.unlockProjectFor, project: deps.project() || '', code, retry: () => recheckRow(r) })) { if (!st.destroyed) redraw(); return; }
      ask(code === 'busy' ? t('Es läuft bereits ein Linien-Scan.') : deps.errorText(code, e?.data?.detail ?? e?.message ?? '', e?.data?.params ?? null), { title: t('Linien-Scan'), icon: 'alert-circle-outline', buttons: [{ label: t('OK'), value: true, primary: true }] });
    }
    st.recheck.delete(r.ia);
    if (st.destroyed) return;
    redraw();
    ctx.renderProps?.();
  }
  function openMenu(r, e) {
    const items = [];
    const reWhy = running() ? t('Der Scan läuft – erst abbrechen oder abwarten.') : runActive() ? t('Die Rekonstruktion läuft.') : st.recheck.size ? t('Es wird bereits ein Gerät neu gelesen.') : '';
    items.push({ action: 'recheck', icon: 'refresh', label: t('Neu lesen'), ...(reWhy && { disabled: true, title: reWhy }) });
    const targets = () => (isMarked(r.ia) ? markedRows() : [r].filter((x) => !pickWhy(x)));
    const why = (targets().length ? '' : pickWhy(r)) || reWhy;
    items.push({ action: 'reconstruct', icon: 'playlist-plus', label: t('Rekonstruieren …'), ...(why && { disabled: true, title: why }) });
    if (deps.openDevice) items.push({ action: 'device', icon: 'open-in-new', label: t('Im Bereich Gerät öffnen') });
    menu.open(items, e.clientX, e.clientY, (action) => {
      if (action === 'device') { deps.openDevice(r.address); return; }
      if (action === 'recheck') { recheckRow(r); return; }
      if (action === 'reconstruct') openReconstruct(targets());
    }, { target: e.target });
  }

  const linesSig = () => JSON.stringify(lines().map((l) => [l.address, l.name]));
  const lineOptions = (field, list, last) => {
    field.setOptions(list.map((l) => ({ value: l.address, label: `${l.address} ${l.name}`.trim() })));
    field.value = list.some((l) => l.address === last) ? last : (list.find((l) => l.address !== '0.0' && l.address.endsWith('.1'))?.address ?? list[0].address);
    field.dataset.sig = linesSig();
  };
  function syncLines() {
    const field = q('#diag-line');
    const list = lines();
    if (!field) return;
    if (field.classList.contains('ui-sel') !== (list.length > 0)) { q('.diag-line-box')?.replaceWith(lineChooser()); redrawBar(); return; }
    if (!list.length || field.dataset.sig === linesSig()) return;
    lineOptions(field, list, st.line);
    st.line = field.value.trim();
  }
  function lineChooser() {
    const list = lines();
    const last = st.line;
    let field;
    if (list.length) {
      field = uiSelect('tool-select diag-line', { id: 'diag-line', title: t('Linie des Projekts wählen') }, [], { onOpen: () => { deps.reloadProject?.(); } });
      lineOptions(field, list, last);
    } else {
      field = el('input', 'diag-input diag-line', { type: 'text', id: 'diag-line', value: last, placeholder: t('z. B. 1.1'), spellcheck: 'false', title: t('Linie als Bereich.Linie eingeben'), ...NO_AUTOFILL });
    }
    field.addEventListener('input', () => { st.line = field.value.trim(); });
    field.addEventListener('change', () => { st.line = field.value.trim(); });
    st.line = field.value.trim();
    const lab = el('label', 'diag-field-label', { for: field.classList.contains('ui-sel') ? false : 'diag-line', text: t('Linie') });
    labelSelect(lab, field);
    return el('span', 'diag-line-box', {}, lab, field);
  }
  function tools() {
    const btn = (action, icon, text, title) => el('button', 'tool-btn', { type: 'button', 'data-action': action, title }, el('span', `mdi mdi-${icon}`), el('span', 'tool-btn-text', { text }));
    st.toggle = createRunToggle({ action: 'scan-toggle', startText: t('Start'), stopText: t('Stopp'), onStart: start, onStop: stop, startTitle: t(TX.startTitle), stopTitle: t(TX.stopTitle) });
    const clr = btn('scan-clear', 'delete-outline', t('Leeren'), t('Ergebnisse aus der Liste entfernen'));
    clr.addEventListener('click', clear);
    const rec = btn('scan-reconstruct', 'playlist-plus', t('Rekonstruktion'), t('Markierte Geräte rekonstruieren'));
    rec.dataset.tip = rec.title;
    rec.addEventListener('click', () => { if (!adoptWhy()) openReconstruct(markedRows()); });
    st.toggle.element.dataset.fitPrio = '2';
    clr.dataset.fitPrio = '1';
    st.adoptToggle = { element: rec, update({ disabled = false, title = '' } = {}) { rec.disabled = disabled; rec.title = disabled && title ? title : rec.dataset.tip; } };
    return [st.toggle.element, st.adoptToggle.element, clr, lineChooser(), el('span', 'spacer')];
  }
  function main() {
    st.bar = el('span', 'diag-scan-bar', { hidden: true }, el('progress', 'diag-progress', { max: 1, value: 0 }), el('span', 'diag-scan-text', { role: 'status', 'aria-live': 'polite' }));
    st.notes = createNotes();
    st.notesSig = null;
    return [st.notes.element, el('div', 'diag-telegrams diag-scroll'), el('div', 'cat-bottom diag-bottom', {}, st.bar, el('span', 'diag-count diag-scan-count'))];
  }
  function mount(host) {
    st.host = host;
    st.destroyed = false;
    st.table?.destroy();
    st.table = null;
    st.sig = null;
    resetForProject();
    const prev = st.selection?.state();
    st.selection?.destroy();
    const box = q('.diag-telegrams');
    st.selection = box ? createTableSelection(box, { attr: 'data-device', parseId: Number, onChange: selectionChanged, onContextMenu: (ia, e) => { e.preventDefault(); const r = rows().find((x) => x.ia === ia); if (r) openMenu(r, e); } }) : null;
    if (prev) st.selection?.set({ ids: prev.ids, anchor: prev.anchor, active: prev.active });
    redraw();
    refreshTarget();
    refresh();
  }
  function resetForProject() {
    const prj = deps.project() || '';
    if (st.lastProject !== null && st.lastProject !== prj && !runActive()) { st.selection?.clear(); st.run = null; }
    st.lastProject = prj;
  }

  function props(tab) {
    const j = st.job;
    if (tab === 'stats') {
      const list = rows();
      const count = (s) => list.filter((r) => r.status === s).length;
      return el('div', 'details', {},
        el('header', 'details-head', {}, el('h2', '', { text: t(TX.title) }), el('div', 'muted', { text: t('Statistik') })),
        dsec(t('Scan'), [[t('Linie'), j?.line ?? ''], [t('Zustand'), j ? progressLine() : ''], [t('Dauer'), j?.durationMs ? t('{s} s', { s: Math.round(j.durationMs / 1000) }) : ''], ...(sourceText(j?.source) ? [[t('Absender'), sourceText(j.source)]] : [])]),
        dsec(t('Geräte'), [[t('Gefunden'), merged().length], [t('im Projekt'), count('project')], [t('nicht im Projekt'), count('foreign')], [t('fehlt'), count('missing')]]));
    }
    const r = rows().find((x) => x.ia === st.sel);
    if (!r) return emptyNote(t('Kein Gerät gewählt'));
    const c = scanCells(r, pend());
    const m = maskInfo(r.mask);
    const found = (j?.found ?? []).find((x) => x.ia === r.ia);
    if (tab === 'info') {
      return el('div', 'details', {},
        el('header', 'details-head', {}, el('h2', '', { text: r.address }), el('div', 'muted', { text: t(TX.title) })),
        dsec(t('Antwort'), [[t('Zustand'), t(STATE_TEXT[r.state] ?? STATE_TEXT.heard)], [t('Gefunden durch'), found ? t(HOW_TEXT[found.how] ?? HOW_TEXT.other) : ''],
          [t('Maskenversion'), r.mask === null ? '' : `0x${m.text}`], [t('Hersteller-ID'), r.manufacturer === null ? '' : `0x${hex4(r.manufacturer)}`]]));
    }
    return el('div', 'details', {},
      el('header', 'details-head', {}, el('h2', '', { text: `${r.address}${r.name ? ` ${r.name}` : ''}` }), el('div', 'muted', { text: c.status })),
      dsec(t('Gerät'), [[t('Adresse'), c.address], [t('Name'), c.name], [t('Projektstatus'), c.status], [t('Zustand'), t(STATE_TEXT[r.state] ?? STATE_TEXT.heard)]]),
      dsec(t('Angaben aus dem Gerät'), [[t('Maskenversion'), c.mask], [t('Hersteller'), c.manufacturer], [t('Seriennummer'), c.serial],
        [t('Gerätestatus'), c.appState], ...(deviceStateDetail(r) ? [[t('Details zum Gerätestatus'), deviceStateDetail(r)]] : []), [t('Programmiermodus'), c.progMode],
        ...(r.conflict ? [[t('Adresskonflikt'), t('Ja')], [t('Maskenversionen'), r.conflict.masks.map((x) => maskInfo(x).text).join(', ')], [t('Seriennummern'), r.conflict.serials.join(', ')]] : [])]),
      ...(r.apdu ? [dsec(t('Maximale APDU-Länge'), apduRows(r.apdu))] : []));
  }

  return { tools, main, mount, props, refreshTarget, syncLines, stop, rerender: () => { resetForProject(); syncLines(); redrawBar(); redrawNotes(); redrawTable(true); },
    destroy() { st.destroyed = true; clearTimeout(st.timer); clearTimeout(st.targetTimer); if (st.run) st.run.cancelled = true; st.selection?.destroy(); st.selection = null; st.table?.destroy(); menu.destroy(); }, state: st };
}
