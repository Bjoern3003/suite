import { el } from './dom.js';
import { t } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { statusTextKey, autoNoneText, uniqueErrorText } from '../core/bus-status-text.js';
import { saveBlob } from './catalog-view.js';
import { columnState, wireColumns } from './column-table.js';
import { writeClipboard } from './app-context-menu.js';
import { createReconstructDialog } from './reconstruct-dialog.js';
import { reconstructOnline } from './reconstruct-online.js';
import { messageBox } from './dialog.js';
import { handleSecureError } from './secure-access-prompt.js';
import { createDialogFrame } from './dialog-frame.js';
import { rowProgress } from './row-progress.js';
import { createRun, reconstructDevices, deviceReport, withPresets, readHints, readReason, PARAMS_TEXT, ADOPT_BLOCK, bytesText, readMain, undoEnv, stateEnv, applicationCell } from './reconstruct-run.js';
import { conflictText, progModeNotes } from './diag-notes.js';
import { projectOp, stepLabel as L } from './project-step.js';
import { apduRows } from './apdu-view.js';
import { APDU_STD } from '../core/apdu.js';
import { deviceName } from '../core/device-label.js';
import { parseAddress, lineScanRows } from '../core/line-scan.js';
import { CLOUD_ERROR_TEXT } from '../core/cloud-connect.js';
import { USB_ERROR_TEXT } from '../core/usb-connect.js';
import { versionText, LOAD_STATE_TEXT, loadStateKey } from '../core/device-info.js';
import { expectedApp, sameApp, appLabel } from '../core/device-app.js';
import { etsVersion } from '../core/format.js';
import { loadingBox } from './loading-box.js';
import { displayManufacturer, openKnxMaker } from '../core/meta.js';

const POLL_MS = 300;
const STOP_WAIT_MS = 5000;

const RUN_TEXT = { halted: N_('Angehalten'), running: N_('Läuft'), ready: N_('Bereit'), terminated: N_('Beendet'), starting: N_('Startet'), shuttingDown: N_('Fährt herunter') };
const RUN_KEYS = ['halted', 'running', 'ready', 'terminated', 'starting', 'shuttingDown'];
const GROUP_STATE = { same: N_('gleich'), missing: N_('fehlt im Gerät'), extra: N_('nur im Gerät') };
const STEP_TEXT = { state: N_('Lese das Gerät …'), extras: N_('Lese Firmware und Tabellenobjekte …') };
const GROUPS_STEP_TEXT = N_('Lese die Gruppenadressen …');
const ERROR_TEXT = {
  none: N_('Keine Verbindung gewählt oder gefunden – siehe die Verbindungsauswahl.'),
  connect: N_('Verbindung fehlgeschlagen: {detail}'), status: N_('Das Gerät lehnt die Verbindung ab ({detail}).'), timeout: N_('Das Gerät antwortet nicht.'),
  closed: N_('Die Verbindung wurde getrennt.'), noReply: N_('Das Gerät antwortet nicht.'), bind: N_('Netzwerkkarte nicht nutzbar: {detail}'),
  targetInUse: N_('Mit diesem Gerät besteht über dieselbe Schnittstelle schon eine Verbindung eines anderen Auftrags.'),
  routingKeyMissing: N_('Das Routing ist gesichert (KNX IP Secure), es fehlt der Backbone Key.'),
  ...CLOUD_ERROR_TEXT,
  ...USB_ERROR_TEXT,
  secureNoSync: N_('Das Gerät antwortet nicht auf den gesicherten Zugriff – der Tool Key des Projekts passt nicht. Bitte das Gerät in den Werkszustand zurücksetzen oder das Projekt prüfen.'),
  secureApduTooSmall: N_('Der Weg zum Gerät erlaubt zu wenige Oktette je Telegramm; für KNX Secure sind mindestens 34 nötig.'),
  secureUnsupported: N_('Das Gerät arbeitet im sicheren Modus (KNX Secure), im Projekt ist die sichere Inbetriebnahme aber nicht aktiviert – bitte im Eigenschaften-Panel des Geräts aktivieren (mit dem Gerätezertifikat) oder das Gerät zurücksetzen.'),
};

export const errorText = (code, detail = '', params = null) => uniqueErrorText({ code, detail, params }, t) ?? autoNoneText({ code, params }, t) ?? t(statusTextKey(code, detail, ERROR_TEXT[code] ?? ERROR_TEXT.connect), { detail });
const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');
const dollar = (h) => (h ? `$${String(h).toUpperCase()}` : '');
const na = () => t('nicht verfügbar');
const pick = (v, text) => (v === null || v === undefined ? na() : text);

export const infoTitle = (address) => t('Geräteinfo von Gerät {address}', { address });

function projectMaker(project) {
  return displayManufacturer(project?.manufacturerId, project?.manufacturer, project?.appId ? expectedApp(project.appId)?.number : undefined);
}

const deviceApp = (info) => {
  const a = info?.application;
  return a && !a.empty && Number.isInteger(a.manufacturer) && Number.isInteger(a.number) ? a : null;
};

const deviceMaker = (info) => { const a = deviceApp(info); return a ? openKnxMaker(`M-${hex4(a.manufacturer)}`, a.number) : null; };

function manufacturerOf(info, project) {
  const id = info.manufacturer;
  if (!Number.isInteger(id)) return na();
  const fromDevice = deviceMaker(info);
  if (fromDevice) return fromDevice;
  const key = `M-${hex4(id)}`;
  const a = deviceApp(info);
  return project?.manufacturerId === key && project.manufacturer
    ? (a ? displayManufacturer(project.manufacturerId, project.manufacturer, a.number) : projectMaker(project))
    : key;
}

export function progModeCell(progMode) {
  const on = progMode === true, off = progMode === false;
  const k = on ? 'on' : off ? 'off' : 'unknown';
  return el('span', `diag-prog-state is-${k}`, {}, ...(on || off ? [el('span', 'mdi mdi-circle', { 'aria-hidden': 'true' })] : []),
    el('span', '', { text: on ? t('Ein') : off ? t('Aus') : t('Unbekannt') }));
}

export function appCheck(info, project) {
  const found = info?.application;
  if (found?.empty) return 'empty';
  const want = project?.appId ? expectedApp(project.appId) : null;
  if (!found || !want) return 'unknown';
  return sameApp(found, want) ? 'same' : 'differs';
}

export function infoSections(view, { progDot = false } = {}) {
  let info = view?.info;
  const project = view?.project ?? null;
  if (!info) return [];
  const dash = () => na();
  const state = (text) => text;
  const out = [];
  const sec = (id, title, rows, head = [t('Element'), t('Wert')]) => { if (rows.length) out.push({ id, title, head, rows }); };
  const projectRows = [
    [t('Name im Projekt'), project?.name],
    [t('Rekonstruierbar'), project?.reconstructable ? t(PARAMS_TEXT[project.reconstructable]) : ''],
  ].filter((r) => r[1]);
  function groupsSection() {
    if (!info.groupsError && !info.groups) return;
    if (info.groupsError) sec('groups', t('Gruppenadressen'), [[t('Hinweis'), groupsErrorText(info.groupsError)]]);
    else {
      const g = info.groups;
      const rows = g.rows.map((r) => [r.text, r.name, r.ko, t(GROUP_STATE[r.state])]);
      sec('groups', t('Gruppenadressen'), [
        ...(g.issues?.includes('assocUnprogrammed') ? [[t('Hinweis'), '', t('Verknüpfungstabelle im Gerät nicht programmiert (Grundabbild)'), '']] : []),
        ...rows,
      ], [t('Gruppenadresse'), t('Name'), t('Kommunikationsobjekt'), t('Vergleich')]);
      if (!g.hasProject) out[out.length - 1].note = t('Das Gerät hat keine Applikation im Projekt – nur die Tabellen im Gerät.');
      out[out.length - 1].summary = t('{n} Gruppenadressen und {m} Verknüpfungen im Gerät', { n: g.gas, m: g.links });
    }
  }
  if (info.groupsOnly) { groupsSection(); return out; }
  if (!info.reachable) { sec('project', t('Projekt'), projectRows); return out; }
  const run = Number.isInteger(info.runState) ? RUN_KEYS[info.runState] : null;
  const load = loadStateKey(info.loadState);
  const app = info.application;
  const check = appCheck(info, project);
  const want = project?.appId ? expectedApp(project.appId) : null;
  const projectApp = project?.appId ? `${[projectMaker(project), project.appName].filter(Boolean).join(' ')}${want ? ` (${appLabel(want)})` : ''}`.trim() : '';
  const progRow = [t('Programmiermodus'), progDot ? progModeCell(info.progMode) : pick(info.progMode, info.progMode ? t('Ein') : t('Aus'))];
  sec('general', t('Allgemein'), [
    ...(progDot ? [progRow] : []),
    [t('Maskenversion'), Number.isInteger(info.mask) ? hex4(info.mask) : dash()],
    [t('Physikalische Adresse'), info.address],
    [t('Gerätehersteller'), manufacturerOf(info, project)],
    [t('Bestellnummer'), info.orderInfo ? dollar(info.orderInfo) : dash()],
    [t('Seriennummer'), info.serial || dash()],
    [t('Hardware-Typ'), info.hardwareType ? dollar(info.hardwareType) : dash()],
    [t('Firmware-Version'), info.firmware ? versionText(info.firmware) : dash()],
    ...(progDot ? [] : [progRow]),
  ]);
  const appText = !app ? dash() : app.empty ? t('Keine Applikation geladen')
    : check === 'same' && (project.appName || project.manufacturer) ? [projectMaker(project), project.appName].filter(Boolean).join(' ')
      : `${appLabel(app)}`;
  sec('application', t('Applikationsprogramm'), [
    [t('Applikationsprogramm'), appText],
    [t('Ladezustand'), load ? t(LOAD_STATE_TEXT[load]) : state(t('Nicht ermittelbar'))],
    ...(run && (!load || load === 'loaded') ? [[t('Laufzustand'), t(RUN_TEXT[run])]] : []),
    ...(project?.appId ? [[t('Applikation im Projekt'), projectApp]] : []),
    ...(check === 'same' ? [[t('Abgleich mit dem Projekt'), t('Die Applikation im Gerät ist die des Projekts ({version}).', { version: `v${etsVersion(app.version)}` })]] : []),
    ...(check === 'differs' ? [[t('Abgleich mit dem Projekt'), t('Abweichung: Im Gerät ist Applikation {found} geladen, im Projekt {expected}.', { found: appLabel(app), expected: appLabel(want) })]] : []),
    ...(check === 'empty' && project?.appId ? [[t('Abgleich mit dem Projekt'), t('Im Gerät ist keine Applikation geladen.')]] : []),
  ]);
  const tbl = (key) => { const k = loadStateKey(info.tables?.[key]); return k ? t(LOAD_STATE_TEXT[k]) : state(t('Nicht ermittelbar')); };
  sec('group', t('Gruppenkommunikation'), [
    [t('Ladezustand Adresstabelle'), tbl('address')], [t('Ladezustand Assoziationstabelle'), tbl('association')], [t('Ladezustand Objekttabelle'), tbl('groupObject')],
  ]);
  const notes = [];
  if (info.conflict) notes.push([t('Adresskonflikt'), conflictText(info.address, info.conflict)]);
  for (const n of progModeNotes(info.progModeDevices ?? [])) notes.push([t('Programmiermodus'), n.text]);
  sec('notes', t('Hinweise'), notes);
  const apdu = info.imageApdu ?? info.apdu;
  sec('apdu', t('Maximale APDU-Länge'), apdu ? apduRows(apdu)
    : [[t('Gerät'), Number.isInteger(info.apduDevice) ? String(info.apduDevice) : (info.reachable !== false && info.mask ? String(APDU_STD) : '–')]]);
  sec('project', t('Projekt'), projectRows);
  groupsSection();
  return out;
}

const groupsErrorText = (err) => t('Die Tabellen sind nicht lesbar: {grund}', { grund: readReason(err, errorText) });

export { loadingBox };

const COLS_KEYS = {
  general: 'openknx.cols.devinfo.general', application: 'openknx.cols.devinfo.application', group: 'openknx.cols.devinfo.group', notes: 'openknx.cols.devinfo.notes',
  apdu: 'openknx.cols.devinfo.apdu', project: 'openknx.cols.devinfo.project', groups: 'openknx.cols.devinfo.groups', reconstruction: 'openknx.cols.devinfo.reconstruction',
};
const COLS_KEY_OTHER = 'openknx.cols.devinfo.other';

export function infoTable(s) {
  const allCols = s.head.map((h, i) => ({ key: `c${i}`, title: h }));
  const st = columnState(COLS_KEYS[s.id] ?? COLS_KEY_OTHER, allCols);
  const cols = st.order.filter((k) => !st.hidden.has(k)).map((k) => allCols.find((c) => c.key === k));
  const thead = el('thead', '', {}, el('tr', '', {}, ...cols.map((c) => el('th', '', { 'data-key': c.key, text: c.title, ...(st.widths[c.key] && { style: `width:${st.widths[c.key]}px` }) }))));
  const section = el('section', 'devinfo-section', { 'data-section': s.id }, el('h2', '', { text: s.title }),
    ...(s.summary ? [el('p', 'devinfo-summary', { text: s.summary })] : []),
    ...(s.note ? [el('p', 'devinfo-summary', { text: s.note })] : []),
    el('table', `data-table devinfo-table${s.id === 'notes' ? ' is-note' : ''}`, {}, thead,
      el('tbody', '', {}, ...s.rows.map((r) => el('tr', '', {}, ...cols.map((c) => { const v = r[Number(c.key.slice(1))]; return el('td', '', { 'data-key': c.key }, v instanceof Node ? v : document.createTextNode(String(v ?? ''))); }))))));
  const th = (c) => thead.querySelector(`th[data-key="${c.key}"]`);
  const wiring = wireColumns(thead, st, allCols, {
    width: (el0) => el0.offsetWidth,
    setWidth: (c) => { th(c).style.width = `${st.widths[c.key]}px`; },
    resetWidth: (c) => { th(c).style.width = ''; },
    onChange: () => { const fresh = infoTable(s); section.destroyColumns(); section.replaceWith(fresh); },
  });
  section.destroyColumns = () => wiring.destroy();
  return section;
}

const destroyColumnsIn = (box) => { for (const n of box.children) n.destroyColumns?.(); };

const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cellText = (c) => (c instanceof Node ? c.textContent : String(c ?? ''));

export function infoText(title, sections) {
  return [title, '', ...sections.flatMap((s) => [s.title, ...(s.summary ? [s.summary] : []), s.head.join('\t'), ...s.rows.map((r) => r.map(cellText).join('\t')), ''])].join('\n').trimEnd();
}

export function infoHtml(title, sections, { lang = 'de' } = {}) {
  const table = (s) => `<h2>${escapeHtml(s.title)}</h2>${s.summary ? `<p>${escapeHtml(s.summary)}</p>` : ''}<table><thead><tr>${s.head.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${
    s.rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(cellText(c))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>`
    + 'body{font-family:"Segoe UI",Arial,sans-serif;font-size:10pt;margin:24px}h1{font-size:16pt;font-weight:normal}h2{font-size:12pt;font-weight:600;margin-top:24px}'
    + 'table{border-collapse:collapse;width:100%}th,td{border:1px solid #d9d9d9;padding:3px 8px;text-align:left}th{font-weight:600}tbody tr:nth-child(even){background:#f7f7f7}'
    + `</style></head><body><h1>${escapeHtml(title)}</h1>${sections.map(table).join('')}</body></html>`;
}

export function createDeviceInfo(ctx, deps = {}) {
  let win = null;
  const api = () => ctx.config.api.diagnostics.device;
  const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
  const results = new Map();
  const resultKey = (project, device) => `${project}|${device}`;
  const trackRow = (st, title, onCancel) => {
    const row = ctx.programOps?.track?.({ project: st.project, device: { id: st.device, label: ctx.projectDeviceTitle?.(st.project, st.device) ?? st.address }, title, type: 'info', onCancel }) ?? null;
    if (row) ctx.showOps?.();
    return row;
  };
  const finishRow = (st, row, state, text, res) => {
    if (!row) return;
    const key = row.finish({ state, text, ...(res && { open: () => open({ project: st.project, device: st.device, address: res.address, snapshot: res }) }) });
    if (!res || !key) return;
    const id = resultKey(st.project, st.device);
    const prev = results.get(id);
    if (prev && prev.key !== key) ctx.programOps.setOpener?.(prev.key, null);
    results.set(id, { res, key });
  };

  const ackInfo = (id) => { Promise.resolve(ctx.config.api.operations?.ack('deviceInfo', id)).catch(() => {}); };
  async function stopId(id) {
    if (!id) return;
    try {
      let v = await api().info.cancel(id);
      const until = Date.now() + STOP_WAIT_MS;
      while (v.state === 'running' && Date.now() < until) { await wait(deps.pollMs ?? POLL_MS); v = await api().info.get(id); }
      if (v.state !== 'running') ackInfo(id);
    } catch { }
  }
  async function runJob(start, still, onStep) {
    let v = await start();
    onStep(v, true);
    while (v.state === 'running') {
      if (!still()) return null;
      onStep(v);
      await wait(deps.pollMs ?? POLL_MS);
      if (!still()) return null;
      v = await api().info.get(v.id);
    }
    return v;
  }
  async function readDevice(st, { groups, still, onUpdate, attach = null, shown = false }) {
    st.view = null;
    if (attach) st.job = attach;
    let ended = null;
    st.error = '';
    st.pendingCancel = false;
    let secureCode = '';
    const row = trackRow(st, groups ? t('Geräteinfo mit Gruppenadressen') : t('Geräteinfo'), () => { if (st.job) api().info.cancel(st.job).catch(() => {}); else st.pendingCancel = true; });
    st.row = row;
    onUpdate();
    try {
      const v = await runJob(() => (attach ? api().info.get(attach) : api().info.start(st.project, st.device, { groups, meta: { shown } })), still, (jv, first) => {
        if (first && !still()) { if (!attach) stopId(jv.id); return; }
        if (first) { st.job = jv.id; if (st.pendingCancel) api().info.cancel(jv.id).catch(() => {}); }
        st.view = jv;
        onUpdate();
      });
      if (!v) { finishRow(st, row, 'cancelled', t('Abgebrochen')); return null; }
      ended = v.id;
      st.view = v;
      st.job = null;
      await localizeName(st, still);
      await syncSerial(st, v, still);
    } catch (e) { if (still()) { st.error = e?.message ?? String(e); secureCode = e?.data?.code ?? ''; } }
    if (!still()) { finishRow(st, row, 'cancelled', t('Abgebrochen')); if (ended) ackInfo(ended); return null; }
    st.busy = false;
    st.row = null;
    const vv = st.view;
    const text = st.error || (vv?.state === 'error' && vv.error ? errorText(vv.error.code, vv.error.detail, vv.error.params) : '') || (vv?.state === 'done' && vv.info && !vv.info.reachable ? t('{address}: nicht erreichbar', { address: st.address }) : '');
    if (st.error || vv?.state === 'error') finishRow(st, row, 'error', text);
    else if (vv?.state === 'cancelled') finishRow(st, row, 'cancelled', t('Abgebrochen'));
    else if (vv?.state === 'done' && vv.info) {
      const gdata = groups ? { groups: vv.info.groups ?? null, groupsError: vv.info.groupsError ?? null, ...(vv.info.imageApdu && { imageApdu: vv.info.imageApdu }) } : null;
      st.result = { address: st.address, view: vv, gdata, at: Date.now() };
      finishRow(st, row, vv.info.reachable ? 'done' : 'error', vv.info.reachable ? t('Abgeschlossen') : text, st.result);
    } else finishRow(st, row, 'error', text || t('Fehler'));
    if (ended) ackInfo(ended);
    return vv?.state === 'error' ? (vv.error?.code ?? '') : secureCode;
  }
  async function localizeName(st, still) {
    if (!st.view?.project || !st.project || !st.device || !still()) return;
    try {
      const cur = (await ctx.config.api.projects.get(st.project))?.devices?.find((x) => x.id === st.device);
      const name = cur ? deviceName(cur) : '';
      if (name && name !== st.view.project.name && still()) st.view = { ...st.view, project: { ...st.view.project, name } };
    } catch { }
  }
  async function syncSerial(st, v, still) {
    const sn = String(v?.info?.serial ?? '').replace(':', '').toUpperCase();
    if (!v?.info?.reachable || !/^[0-9A-F]{12}$/.test(sn) || !st.project || !st.device || !still()) return;
    try {
      const cur = (await ctx.config.api.projects.get(st.project))?.devices?.find((x) => x.id === st.device);
      if (!cur || String(cur.serialNumber ?? '').toUpperCase() === sn) return;
      const dv = await projectOp(ctx.config.api, { label: L(N_('Seriennummer vom Gerät übernommen')), object: { kind: 'device', id: st.device, text: '' }, jump: { view: 'device', dev: st.device, kind: 'device', focus: { kind: 'prop', key: 'serialNumber' } } }, () => ctx.config.api.projects.devices.update(st.project, st.device, { serialNumber: sn }));
      if (dv) await deps.onChanged?.(st.project);
    } catch {
    }
  }
  async function start({ project, device, address, groups = false, attach = null }) {
    if (!ctx.programOps?.track) { open({ project, device, address, ...(attach && { attach: { job: attach } }) }); return; }
    const st = { project, device, address, view: null, job: null, error: '', busy: true, row: null, result: null, pendingCancel: false };
    const code = await readDevice(st, { groups, still: () => true, onUpdate: () => {}, attach });
    if (code === null) return;
    handleSecureError({ api: ctx.config.api, unlockProject: ctx.unlockProjectFor, project, code, retry: () => start({ project, device, address, groups }) });
  }

  function resume(entry) {
    const { id, project, device, state, meta = {} } = entry;
    const address = meta.address ?? '';
    const groupsOnly = meta.groupsOnly === true;
    if (!groupsOnly && meta.shown !== true) return start({ project, device, address, groups: meta.groups === true, attach: id });
    if (state === 'cancelled') ackInfo(id);
    else open({ project, device, address, attach: groupsOnly ? { gjob: id } : { job: id } });
    return undefined;
  }

  function open({ project, device, address, snapshot = null, attach = null }) {
    win?.close();
    const st = { project, device, address, view: null, job: null, gjob: null, gdata: null, gview: null, error: '', gerror: '', busy: true, gbusy: false, gen: 0, ggen: 0, closed: false, run: null, reconRow: null, note: '', row: null, grow: null, result: null, pendingCancel: false, tablesOnly: false };
    if (attach?.gjob || (snapshot && !snapshot.view)) { st.tablesOnly = true; st.busy = false; }
    if (snapshot) { st.view = snapshot.view; st.gdata = snapshot.gdata ?? null; st.busy = false; st.result = snapshot; st.note = t('Gespeicherter Stand von {time}', { time: new Date(snapshot.at).toLocaleTimeString(document.documentElement.lang || 'de') }); }
    const title = infoTitle(address);
    const frame = createDialogFrame({ kind: 'info', size: 'xl', title, icon: 'information-outline', bar: true, className: 'devinfo', enterSubmits: false, onCancel: () => end() });
    const dlg = frame.dialog;
    dlg.dataset.address = address;
    const mkBtn = (action, icon, text, tip) => el('button', 'tool-btn', { type: 'button', 'data-action': action, title: tip }, el('span', `mdi mdi-${icon}`), el('span', '', { text }));
    const save = mkBtn('devinfo-save', 'content-save-outline', t('Speichern'), t('Die Geräteinfo als HTML-Datei speichern'));
    const copy = mkBtn('devinfo-copy', 'content-copy', t('Kopieren'), t('Geräteinfo in die Zwischenablage kopieren'));
    const groupsTip = t('Nur die Adress- und Assoziationstabelle aus dem Gerät lesen und mit den Verknüpfungen des Projekts vergleichen');
    const reconTip = t('Die Programmierung aus dem Gerät lesen und ins Projektgerät übernehmen (nur lesende Telegramme) – der Fortschritt steht im Dialog „Rekonstruktion“');
    const groupsBtn = mkBtn('devinfo-groups', 'table-search', t('Gruppenadressen lesen'), groupsTip);
    const reconBtn = mkBtn('devinfo-reconstruct', 'hammer-wrench', t('Rekonstruieren …'), reconTip);
    const reloadBtn = mkBtn('devinfo-reload', 'refresh', t('Aktualisieren'), t('Die Geräteinfo erneut aus dem Gerät lesen'));
    frame.bar.append(save, copy, el('span', 'tool-sep'), reloadBtn, groupsBtn, reconBtn);
    const content = el('div', 'devinfo-content');
    frame.body.append(content);
    const status = el('span', 'devinfo-status', { role: 'status', 'aria-live': 'polite' });
    const meterFill = el('span', 'devinfo-meter-fill');
    const meter = el('span', 'devinfo-meter', { hidden: true }, meterFill);
    frame.statusEl.append(status, meter);
    const close = el('button', 'msg-btn is-primary', { type: 'button', 'data-action': 'devinfo-close', title: t('Das Fenster schließen'), text: t('Schließen') });
    frame.setButtons([close]);
    frame.open(document.body);
    frame.focusDefault();

    let loadBox = null;
    let groupsBox = null;
    const reconRunning = () => !!st.run?.active;
    const merged = () => (st.tablesOnly && st.gdata ? { info: { groupsOnly: true, ...st.gdata } } : st.view?.info && st.gdata ? { ...st.view, info: { ...st.view.info, ...st.gdata } } : st.view);
    const sections = () => infoSections(merged());
    function reconSection() {
      if (!st.run) return null;
      const run = st.run;
      const rows = [];
      const item = run.items.get(st.reconRow.ia);
      const got = run.results?.get(st.reconRow.ia)?.got;
      rows.push([t('Zustand'), run.active ? t('Läuft im Dialog „Rekonstruktion“ …') : rowProgress(item)]);
      if (!run.active && got?.image) {
        if (got.only !== 'groups') rows.push([t('Parameter'), String(got.params)]);
        if (got.only !== 'params' && !got.image.tablesSkipped) rows.push([t('Gruppenadressen'), String(got.groups)], [t('Verknüpfungen'), String(got.links)]);
        const hints = readHints(got, errorText);
        if (hints.length) rows.push([t('Hinweise'), el('ul', 'devinfo-hints', {}, ...hints.map((h) => el('li', '', { text: h })))]);
      }
      return infoTable({ id: 'reconstruction', title: t('Rekonstruktion'), head: [t('Element'), t('Wert')], rows });
    }
    function gate() {
      const v = st.view;
      if (st.busy || st.error || v?.state !== 'done' || !v.info) return { ok: false, why: t('Erst nach der erfolgreichen Abfrage der Geräteinfo möglich.') };
      if (!v.info.reachable) return { ok: false, why: t('Das Gerät ist nicht erreichbar.') };
      if (!v.project?.appId) return { ok: false, why: t('Das Projektgerät hat keine Applikation.') };
      if (reconRunning() || st.gbusy) return { ok: false, why: t('Es läuft bereits ein Lesevorgang.') };
      return { ok: true, why: '' };
    }
    function statusLine() {
      const v = st.view;
      const readText = (jobView, fallback) => {
        const s = jobView?.steps?.read;
        return jobView?.step === 'read' && s?.total ? t('{done} von {total} Byte', { done: bytesText(s.done ?? 0), total: bytesText(s.total) }) : t(fallback);
      };
      const bytes = (jobView) => { const s = jobView?.steps?.read; return jobView?.step === 'read' && s?.total ? Math.min(1, (s.done ?? 0) / s.total) : null; };
      if (st.error) return { text: st.error, level: 'error' };
      if (v?.state === 'error' && v.error) return { text: errorText(v.error.code, v.error.detail, v.error.params), level: 'error' };
      if (v?.state === 'cancelled') return { text: t('Abgebrochen') };
      if (v?.state === 'done' && v.info && !v.info.reachable) return { text: t('{address}: nicht erreichbar', { address: st.address }), level: 'error' };
      if (st.busy && v?.waitPress === true) return { text: t(N_('Programmiertaste am Gerät drücken')), level: 'busy' };
      if (st.busy) return { text: readText(v, STEP_TEXT[v?.step] ?? STEP_TEXT.state), level: 'busy', fraction: bytes(v) };
      if (st.gbusy) return { text: readText(st.gview, GROUPS_STEP_TEXT), level: 'busy', fraction: bytes(st.gview) };
      if (st.gerror) return { text: st.gerror, level: 'error' };
      if (reconRunning()) return { text: t('Rekonstruktion läuft …'), level: 'busy' };
      return { text: st.note };
    }
    function render() {
      if (st.closed) return;
      const line = statusLine();
      status.textContent = line.text ?? '';
      (st.busy ? st.row : st.gbusy ? st.grow : null)?.progress({ text: line.text ?? '', ...(line.fraction != null && { fraction: line.fraction }), ...(st.view?.source && { connection: st.view.source }) });
      status.className = `devinfo-status${line.level ? ` is-${line.level}` : ''}`;
      meter.hidden = line.fraction == null;
      meterFill.style.width = `${Math.round((line.fraction ?? 0) * 100)}%`;
      const nodes = sections().map(infoTable);
      if (st.busy && !st.error && !nodes.length) {
        content.classList.add('is-loading');
        destroyColumnsIn(content);
        loadBox ??= loadingBox(t('Geräteinfo wird abgefragt …'));
        syncChildren(content, [loadBox]);
        updateButtons();
        return;
      }
      loadBox = null;
      content.classList.remove('is-loading');
      if (st.gbusy) {
        groupsBox ??= el('section', 'devinfo-section', { 'data-section': 'groups' }, el('h2', '', { text: t('Gruppenadressen') }), loadingBox(t('Gruppenadressen werden gelesen …'), true));
        const at = nodes.findIndex((n) => n.dataset.section === 'groups');
        if (at >= 0) nodes[at] = groupsBox; else nodes.push(groupsBox);
      } else groupsBox = null;
      destroyColumnsIn(content);
      syncChildren(content, [...nodes, ...[reconSection()].filter(Boolean)]);
      updateButtons();
    }
    function syncChildren(parent, nodes) {
      const keep = new Set(nodes);
      for (const c of [...parent.childNodes]) if (!keep.has(c)) c.remove();
      nodes.forEach((n, i) => { if (parent.childNodes[i] !== n) parent.insertBefore(n, parent.childNodes[i] ?? null); });
    }
    function updateButtons() {
      const g = gate();
      groupsBtn.disabled = !g.ok;
      reloadBtn.disabled = st.busy || st.gbusy || reconRunning();
      reconBtn.disabled = !g.ok || !!st.view?.info?.conflict || !!deps.readonly?.(st.project, st.device);
      groupsBtn.title = g.ok ? groupsTip : g.why;
      const busyWhy = deps.busyText?.(st.project, st.device) ?? '';
      const open = g.ok ? (st.view?.info?.conflict ? t(ADOPT_BLOCK.conflict) : reconTip) : g.why;
      reconBtn.title = busyWhy || (deps.readonly?.(st.project, st.device) ? t('Das Projekt wird in einem anderen Fenster bearbeitet – die Rekonstruktion ins Projekt ist hier gesperrt.') : open);
    }

    async function load({ attach: id = null } = {}) {
      const gen = ++st.gen;
      const old = st.job;
      st.job = null;
      await stopId(old);
      if (st.closed || gen !== st.gen) return;
      st.note = '';
      st.busy = true;
      st.tablesOnly = false;
      const code = await readDevice(st, { groups: false, still: () => !st.closed && gen === st.gen, onUpdate: render, attach: id, shown: true });
      if (code === null) return;
      render();
      handleSecureError({ api: ctx.config.api, unlockProject: ctx.unlockProjectFor, project: st.project, code, retry: () => load() });
    }
    async function loadGroups({ attach: id = null, free = !!id } = {}) {
      if (!free && !gate().ok) return;
      if (id) st.gjob = id;
      let ended = null;
      const gen = ++st.ggen;
      st.gbusy = true;
      let secureCode = '';
      st.gerror = '';
      st.note = '';
      st.gview = null;
      st.pendingCancel = false;
      const row = trackRow(st, t('Gruppenadressen lesen'), () => { if (st.gjob) api().info.cancel(st.gjob).catch(() => {}); else st.pendingCancel = true; });
      st.grow = row;
      render();
      try {
        const v = await runJob(() => (id ? api().info.get(id) : api().info.start(st.project, st.device, { groupsOnly: true, meta: { shown: true } })), () => !st.closed && gen === st.ggen, (jv, first) => {
          if (first && st.closed) { if (!id) stopId(jv.id); return; }
          if (first) { st.gjob = jv.id; if (st.pendingCancel) api().info.cancel(jv.id).catch(() => {}); }
          st.gview = jv;
          render();
        });
        if (!v) { finishRow(st, row, 'cancelled', t('Abgebrochen')); return; }
        st.gjob = null;
        ended = v.id;
        if (v.state === 'done' && v.info) st.gdata = { groups: v.info.groups ?? null, groupsError: v.info.groupsError ?? null, ...(v.info.imageApdu && { imageApdu: v.info.imageApdu }) };
        else if (v.state === 'error' && v.error) { st.gerror = errorText(v.error.code, v.error.detail, v.error.params); secureCode = v.error.code; }
        else if (v.state === 'cancelled') st.gerror = t('Abgebrochen');
      } catch (e) { if (gen === st.ggen) { st.gerror = e?.message ?? String(e); secureCode = e?.data?.code ?? ''; } }
      if (st.closed || gen !== st.ggen) { finishRow(st, row, 'cancelled', t('Abgebrochen')); if (ended) ackInfo(ended); return; }
      st.gbusy = false;
      st.grow = null;
      st.gview = null;
      if (st.gerror) finishRow(st, row, st.gerror === t('Abgebrochen') ? 'cancelled' : 'error', st.gerror);
      else {
        if (st.result) st.result.gdata = st.gdata;
        else if (st.tablesOnly) st.result = { address: st.address, view: null, gdata: st.gdata, at: Date.now() };
        finishRow(st, row, 'done', t('Abgeschlossen'), st.result ?? undefined);
      }
      if (ended) ackInfo(ended);
      render();
      handleSecureError({ api: ctx.config.api, unlockProject: ctx.unlockProjectFor, project: st.project, code: secureCode, retry: () => loadGroups({ free }) });
    }

    function reconstruct() {
      if (reconRunning() || !gate().ok) return;
      const info = st.view.info;
      const ia = parseAddress(st.address);
      const name = st.view?.project?.name ?? '';
      const appId = st.view?.project?.appId ?? '';
      const orderNumber = st.view?.project?.orderNumber ?? '';
      const project = st.project;
      const found = { address: st.address, ia, how: 'disconnect', state: 'read', mask: info.mask ?? null, manufacturer: info.manufacturer ?? null, serial: info.serial ?? null, application: info.application ?? null,
        orderInfo: info.orderInfo ?? null, hardwareType: info.hardwareType ?? null, conflict: info.conflict ?? null };
      st.note = '';
      const rd = createReconstructDialog(document.body, {
        onOpen: () => end(), subtitle: `${st.address}${name ? ` ${name}` : ''}`,
        onCancel: () => { if (st.run) st.run.cancelled = true; rd.update(); },
        prepare: {
          api: ctx.config.api, online: reconstructOnline(ctx), project, canAdd: !!ctx.config.api.projects?.devices?.add, readOnly: !!deps.readonly?.(project, st.device),
          rowsFor: (index) => lineScanRows([found], new Map([[ia, name]]), { compare: true, projectApps: new Map([[ia, appId]]), projectProducts: new Map(orderNumber ? [[ia, { text: '', orderNumber }]] : []), index, lang: ctx.config.lang?.() }),
          onStart: async (sel) => {
            const plans = sel.plans.map(({ r, plan }) => ({ r, plan: withPresets(plan, { connect: t('Gerät erreichbar'), detect: applicationCell(r) ?? '' }) }));
            const run = createRun(plans, { choice: sel.choice });
            st.reconRow = plans[0].r;
            st.run = run;
            rd.begin(plans.map(({ r, plan }) => ({ id: String(ia), name: `${st.address} ${name || plan.product?.name || ''}`.trim(), item: run.items.get(r.ia),
              report: () => deviceReport(run, r.ia, { errorText, project, device: { id: st.device } }) })));
            const draw = () => { render(); rd.update(); };
            draw();
            let failure = '';
            try {
              try {
                await reconstructDevices({ api: ctx.config.api, project, errorText, choice: sel.choice, applyChoice: sel.applyChoice, undo: undoEnv(ctx), ...stateEnv(ctx), redraw: draw, renderProps: () => ctx.renderProps?.(), wantDevice: false }, plans, run);
              } catch (e) { failure = e?.message ?? String(e); }
              run.active = false;
              if (st.closed) return;
              try { await deps.onChanged?.(st.project); } catch { }
              const got = run.results?.get(ia)?.got;
              st.note = got?.image ? readMain(got) : '';
              render();
            } finally {
              run.active = false;
              if (st.closed) rd.destroy(); else rd.finish();
            }
            if (failure && !st.closed) await messageBox(failure, { title: t('Rekonstruktion') });
          },
        },
      });
    }

    const fileName = () => `${t('Geräteinfo')} ${st.address}.html`;
    const htmlNow = () => infoHtml(title, sections(), { lang: document.documentElement.lang || 'de' });
    save.addEventListener('click', () => saveBlob(new Blob([htmlNow()], { type: 'text/html;charset=utf-8' }), fileName()));
    copy.addEventListener('click', async () => {
      const html = htmlNow();
      const text = infoText(title, sections());
      try {
        if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) throw new Error('kein HTML in der Zwischenablage');
        await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
      } catch { await writeClipboard(text); }
    });
    groupsBtn.addEventListener('click', () => loadGroups());
    reloadBtn.addEventListener('click', () => { if (!reloadBtn.disabled) load(); });
    reconBtn.addEventListener('click', () => reconstruct());
    close.addEventListener('click', () => end());

    function end() {
      if (st.closed) return;
      st.closed = true;
      if (st.run?.active) st.run.cancelled = true;
      for (const id of [st.job, st.gjob]) stopId(id);
      st.job = null;
      st.gjob = null;
      destroyColumnsIn(content);
      frame.close();
      if (win?.element === dlg) win = null;
    }
    win = { element: dlg, close: end };
    render();
    if (attach?.gjob) loadGroups({ attach: attach.gjob });
    else if (!snapshot) load({ attach: attach?.job });
    return win;
  }

  return { open, start, resume, close: () => win?.close(), get element() { return win?.element ?? null; } };
}
