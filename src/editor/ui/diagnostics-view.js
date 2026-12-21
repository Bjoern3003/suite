import { el, NO_AUTOFILL } from '../../shared/ui/dom.js';
import { diagKeyOf, viewHash } from '../../shared/ui/routes.js';
import { AREAS, areaOf, isMonitorArea } from './diagnostics-tabs.js';
import { acquireDiag } from './diagnostics-shared.js';
import { secureHidden } from './diagnostics-core.js';
import { createDiagTabBar } from './diagnostics-tab-bar.js';
import { createDiagSplitLayout, loadDiagSplit, saveDiagSplit, saveDiagActive, seedSecondColumns, SECOND_SUFFIX } from './diagnostics-split.js';
import { createSplitButton, splitDirOf } from '../../shared/ui/split-button.js';
import { viewStorage } from '../../shared/platform/view-storage.js';
import { isNoMoreConnections } from '../../shared/core/bus-status-text.js';
import { t, locale, uiLang } from '../../shared/ui/i18n.js';
import { N_ } from '../../shared/core/i18n.js';
import { CLOUD_ERROR_TEXT, cloudSerialOf } from '../../shared/core/cloud-connect.js';
import { statusTextKey, autoNoneText, uniqueErrorText } from '../../shared/core/bus-status-text.js';
import { createColumnTable, columnState } from '../../shared/ui/column-table.js';
import { dsec, emptyNote } from '../../shared/ui/props-panel.js';
import { createViewFrame, createNavList } from '../../shared/ui/side-nav.js';
import { uiSelect, createUiSelect } from '../../shared/ui/ui-select.js';
import { setTip, requestTip } from '../../shared/ui/tooltip.js';
import { createGaInput } from '../../shared/ui/ga-input.js';
import { createSearchBox } from '../../shared/ui/search-box.js';
import { createContextMenu } from '../../shared/ui/context-menu.js';
import { suggestFilter, SUGGEST_GA_FIELDS } from '../../shared/ui/dialog-search.js';
import { compileQuery } from '../../shared/core/search-query.js';
import { GROUP_FIELDS, BUS_FIELDS } from '../../shared/ui/monitor-search-fields.js';
import { createMonitorConnectionSelect } from './monitor-connection-select.js';
import { createToolMenu } from '../../shared/ui/tool-menu.js';
import { createDptInput, dptValueChars, weekdayOf } from './dpt-input.js';
import { createDimKeys, dimKind } from './dim-keys.js';
import { directValues } from '../../shared/ui/dpt-direct-values.js';
import { dptCodable } from '../core/dpt-codec.js';
import { openWriteValueDialog } from './write-value-dialog.js';
import { isLocked } from '../../shared/ui/project-transfer.js';
import { iaText } from '../../shared/core/knxip.js';
import { parseGroupAddress } from '../../shared/core/cemi.js';
import { encodeDpt } from '../core/dpt-codec.js';
import { normalizeDpt, specDpts, dptInfo, koSizeOf, dptFitsBits, gaSizeBits } from '../../shared/core/dpt-spec.js';
import { addressName } from '../../shared/core/line-scan.js';
import { monitorNames, gaAddressText, telegramValue, telegramInfo, dptLabel, rawText, dateTimeFlags } from '../core/group-monitor.js';
import { recentGas, rememberGa, suggestItems } from './recent-gas.js';
import { createLastValues } from './last-values.js';
import { createRing } from '../core/ring-buffer.js';
import { monitorNavIndex, pageRows, scrollTopFor } from './monitor-nav.js';
import { NAV_IDLE_MS } from '../../shared/ui/table-keys.js';
import { createTableSelection } from '../../shared/ui/table-select.js';
import { inField, isSelectAll } from '../../shared/ui/keys.js';
import { saveBlob } from '../../shared/ui/catalog-view.js';
import { toCsv, toEtsXml, exportFileName } from '../core/monitor-export.js';
import { createLiveOrder } from '../core/live-order.js';
import { busmonFlags, serviceLabel, apciName, serviceInfo, serviceDetail, syncDetail, transportSeq } from '../core/busmonitor.js';
import { timestampText } from '../../shared/core/format.js';
import { ask } from '../../shared/ui/dialog.js';
import { createRunToggle } from './run-toggle.js';
import { createLineScanView } from './line-scan-view.js';
import { createDevicePage } from './device-page.js';
import { createProgModeView } from './progmode-view.js';
import { createBlinkControl } from './blink-control.js';
import { handleSecureError, isSecureAccessCode } from '../../shared/ui/secure-access-prompt.js';
import { isCloudTokenCode } from '../../shared/ui/cloud-token-prompt.js';
import { USB_ERROR_TEXT, USB_BUSMONITOR_BUSY_TEXT, usbIdOf } from '../../shared/core/usb-connect.js';
import { usbNotes, usbRows } from '../../shared/ui/usb-info.js';
import { projectDevice } from '../../shared/ui/usb-context.js';
import { createNotes } from '../../shared/ui/diag-notes.js';
import { askBackboneKey, backboneProblemText, closeBackboneKeyPrompt } from '../../shared/ui/backbone-key-prompt.js';

const rowSeq = { n: 0 };
const SEARCH_BUDGET_MS = 1500;
const SEARCH_CHECK_EVERY = 64;
const SEARCH_ABORT = { abort: 'search' };
const VIRTUAL_MIN = 300;
const OVERSCAN = 20;
const WINDOW_MARGIN = 6;
const ROW_H = 20;
const HEAD_H = 24;
const VIEW_H = 600;
const DEFAULT_SORT = { key: 'id', dir: -1 };
const COLLATOR = new Intl.Collator('de', { numeric: true });
const PROJECT_ICON = 'home-city-outline';
const NO_PROJECT_ICON = 'file-hidden';
const DEFAULT_DPT = 'DPST-1-1';
const SERVICE_TEXT = { write: 'GroupValue_Write', read: 'GroupValue_Read', response: 'GroupValue_Response' };
const PRIO_TEXT = { system: N_('System'), normal: N_('Normal'), urgent: N_('Hoch'), low: N_('Niedrig') };
const DIR_TEXT = { in: N_('vom Bus'), out: N_('zum Bus') };
const EVENT_TEXT = { stop: { dir: N_('Stopp'), info: N_('Aufzeichnung wurde beendet') } };
const BUSMON_REFUSED_TEXT = N_('Die Schnittstelle lehnt eine weitere Verbindung ab – sie ist vermutlich im Busmonitor-Modus.');
const NO_FREE_MONITOR_TEXT = N_('Kein Gruppenmonitor frei: es laufen bereits {max} Gruppenmonitore.');
const NO_CONNECTION_TEXT = N_('Keine Verbindung frei oder verfügbar.');
const TOO_MANY_TEXT = { groupmonitor: N_('Höchstens {max} Gruppenmonitore gleichzeitig.'), busmonitor: N_('Höchstens {max} Busmonitore gleichzeitig.') };
const ADD_TEXT = { groupmonitor: N_('Neuer Gruppenmonitor'), busmonitor: N_('Neuer Busmonitor') };
const BUSMON_SERVICE = 'L_Busmon.ind';
const ROUTING_SERVICE = 'L_Data.ind';
const ACK_TEXT = { ack: 'ACK', nak: 'NAK', busy: 'BUSY' };
const ACK_TIMEOUT_TEXT = N_('Die Schnittstelle hat ein Telegramm nicht bestätigt – die Verbindung wurde beendet.');
const errorMsg = (code, detail, params = null) => (code === 'timeout' && detail === 'ack' ? t(ACK_TIMEOUT_TEXT)
    : uniqueErrorText({ code, detail, params }, t) ?? autoNoneText({ code, params }, t) ?? t(statusTextKey(code, detail, ERROR_TEXT[code] ?? ERROR_TEXT.connect), { detail, address: detail }));
const ERROR_TEXT = {
  none: N_('Keine Verbindung gewählt oder gefunden – siehe die Verbindungsauswahl.'),
  bind: N_('Netzwerkkarte nicht nutzbar: {detail}'), connect: N_('Verbindung fehlgeschlagen: {detail}'),
  status: N_('Das Gerät lehnt die Verbindung ab ({detail}).'), timeout: N_('Das Gerät antwortet nicht.'), closed: N_('Die Verbindung wurde getrennt.'),
  busmonitorActive: N_('Die Schnittstelle ist im Busmonitor-Modus.'),
  busmonitorUnsupported: N_('Diese Schnittstelle unterstützt keinen Busmonitor.'),
  busmonitorBusy: N_('Der Busmonitor braucht die Schnittstelle allein – bitte andere Verbindungen zu dieser Schnittstelle schließen.'),
  addressInUse: N_('Die Absenderadresse {address} wird von einem anderen Gerät oder Programm genutzt – bitte erneut starten, der Editor nimmt dann die nächste freie.'),
  noFreeAddress: N_('Im Backbone 0.0.x ist keine freie Absenderadresse zu finden.'),
  ownAddress: N_('Die Absenderadresse im Backbone 0.0.x konnte nicht ermittelt werden.'),
  frameNotAllowed: N_('Dieser Rahmen darf nicht gesendet werden.'),
  targetInUse: N_('Mit diesem Gerät besteht über dieselbe Schnittstelle schon eine Verbindung eines anderen Auftrags.'),
  busmonitorRouter: N_('Ein Router unterstützt keinen Busmonitor – bitte ein Interface oder Routing wählen.'),
  secureNoAccess: N_('Die Schnittstelle ist gesichert (KNX IP Secure) – für sie sind keine Zugangsdaten hinterlegt.'),
  secureNeedsTcp: N_('Der Tunnel ist gesichert (KNX IP Secure) und geht nur über TCP – Protokoll auf TCP oder Automatisch stellen.'),
  secureLogin: N_('Anmeldung an der gesicherten Schnittstelle fehlgeschlagen – Benutzer oder Passwort stimmen nicht.'),
  secureServer: N_('Die Schnittstelle weist sich nicht mit dem hinterlegten Authentifizierungscode aus – der Code oder das Gerät stimmt nicht.'),
  secureSession: N_('Die gesicherte Sitzung mit der Schnittstelle konnte nicht aufgebaut werden ({detail}).'),
  routingKeyMissing: N_('Das Routing ist gesichert (KNX IP Secure), es fehlt der Backbone Key.'),
  ...CLOUD_ERROR_TEXT,
  ...USB_ERROR_TEXT,
  unsupported: N_('Dieses Gerät unterstützt das Schalten des Programmiermodus nicht.'), noReply: N_('Das Gerät antwortet nicht.'),
  refused: N_('Das Gerät hat den Programmiermodus nicht übernommen.'), verify: N_('Das Gerät hat den Programmiermodus nicht übernommen.'),
  lost: N_('Der Server wurde neu gestartet – das Blinken wurde beendet.'),
  secureNoSync: N_('Das Gerät antwortet nicht auf den gesicherten Zugriff – der Tool Key des Projekts passt nicht. Bitte das Gerät in den Werkszustand zurücksetzen oder das Projekt prüfen.'),
  secureApduTooSmall: N_('Der Weg zum Gerät erlaubt zu wenige Oktette je Telegramm; für KNX Secure sind mindestens 34 nötig.'),
  secureUnsupported: N_('Das Gerät arbeitet im sicheren Modus (KNX Secure), im Projekt ist die sichere Inbetriebnahme aber nicht aktiviert – bitte im Eigenschaften-Panel des Geräts aktivieren (mit dem Gerätezertifikat) oder das Gerät zurücksetzen.'),
};
const ENCODE_ERROR = {
  type: N_('Der Wert passt nicht zum Datentyp.'), range: N_('Der Wert liegt außerhalb des Bereichs des Datentyps.'),
  length: N_('Falsche Länge für den Datentyp.'), invalid: N_('Ungültiger Wert für den Datentyp.'),
};

const groupColumns = () => [
  { key: 'id', title: t('#'), sample: '99999' }, { key: 'time', title: t('Zeit'), sample: timeText('2026-10-22T13:45:12.345') },
  { key: 'dir', title: t('Dienst'), sample: t(DIR_TEXT.out) }, { key: 'flags', title: t('Flags') },
  { key: 'prio', title: t('Prio'), sample: t(PRIO_TEXT.low) }, { key: 'src', title: t('Quelladresse'), sample: '15.15.255' },
  { key: 'srcName', title: t('Quellname'), grow: 1, sample: 'OpenKNX: Zaehlermodul XX' },
  { key: 'dst', title: t('Zieladresse'), sample: '31/7/255' }, { key: 'dstName', title: t('Zielname'), grow: 1, sample: 'VNB Zaehler Wirkleistung L2' },
  { key: 'func', title: t('Gebäudefunktion'), grow: 0, hidden: true, minWidth: 120 }, { key: 'part', title: t('Gebäudeteil'), grow: 0, hidden: true, minWidth: 120 },
  { key: 'hops', title: t('Hop') }, { key: 'type', title: t('Typ'), sample: SERVICE_TEXT.response },
  { key: 'dpt', title: t('DPT'), sample: '14.056 Leistung (W)', grow: 1 }, { key: 'info', title: t('Info'), sample: '43 77 00 00 | 247 W', grow: 2 },
];
const busColumns = () => [
  { key: 'id', title: t('#'), sample: '99999' }, { key: 'time', title: t('Zeit'), sample: timeText('2026-10-22T13:45:12.345') },
  { key: 'dir', title: t('Dienst'), sample: BUSMON_SERVICE }, { key: 'flags', title: t('Flags'), sample: 'WFBPOLCN' },
  { key: 'prio', title: t('Prio'), sample: t(PRIO_TEXT.low) }, { key: 'src', title: t('Quelladresse'), sample: '15.15.255' },
  { key: 'srcName', title: t('Quellname'), grow: 1, sample: 'OpenKNX: Zaehlermodul XX' },
  { key: 'dst', title: t('Zieladresse'), sample: '31/7/255' }, { key: 'dstName', title: t('Zielname'), grow: 1, sample: 'VNB Zaehler Wirkleistung L2' },
  { key: 'func', title: t('Gebäudefunktion'), grow: 0, hidden: true, minWidth: 120 }, { key: 'part', title: t('Gebäudeteil'), grow: 0, hidden: true, minWidth: 120 },
  { key: 'hops', title: t('Hop') }, { key: 'type', title: t('Typ'), sample: 'PropertyValue_Response' },
  { key: 'dpt', title: t('DPT'), sample: '14.056 Leistung (W)', grow: 1 }, { key: 'info', title: t('Info'), sample: '43 77 00 00 | 247 W', grow: 2 },
  { key: 'ack', title: t('Iack'), tip: t('Bestätigung des Busses (ACK, NAK, BUSY)'), sample: 'BUSY' },
  { key: 'ts', title: t('Zeitstempel'), hidden: true, sample: '65535' }, { key: 'frame', title: t('Rahmen'), hidden: true, grow: 1, sample: 'bc 11 fc 0e 07 e1 00 80 0c' },
];

const monitorSearchColumns = () => ({
  id: 'nr', time: 'zeit', dir: 'richtung', flags: 'flags', prio: 'prio', src: ['pa', 'quelle'], srcName: 'name', dst: (r) => (r?.tg?.group ? 'ga' : 'pa'), dstName: 'name',
  func: 'funktion', part: 'teil', hops: 'hops', type: 'typ', dpt: 'dpt', info: 'wert', ack: 'ack', ts: 'ts', frame: 'rahmen',
});
const nonEmpty = (...a) => { const o = a.filter((x) => x !== '' && x !== undefined && x !== null); return o.length ? o : undefined; };
function fieldValue(key, c, tg) {
  switch (key) {
    case 'nr': return c.id;
    case 'zeit': return c.time;
    case 'richtung': return c.dir;
    case 'flags': return c.flags;
    case 'prio': return c.prio;
    case 'pa': return nonEmpty(c.src, tg.group ? '' : c.dst);
    case 'ga': return tg.group && c.dst ? c.dst : undefined;
    case 'quelle': return c.src || undefined;
    case 'name': return nonEmpty(c.srcName, c.dstName);
    case 'typ': return c.type;
    case 'dpt': return c.dpt;
    case 'wert': return c.info;
    case 'hops': return c.hops;
    case 'teil': return nonEmpty(c.srcPart, c.part);
    case 'funktion': return c.func;
    case 'ack': return c.ack;
    case 'ts': return c.ts;
    case 'rahmen': return c.frame;
    default: return undefined;
  }
}

export const timeText = (iso) => timestampText(iso, uiLang());

function destinationPlace(tg, names) {
  if (tg.group) return tg.broadcast || tg.dst === 0 ? { func: '', part: '' } : { func: names.gaFuncs?.get(tg.dst) ?? '', part: names.gaParts?.get(tg.dst) ?? '' };
  return { func: '', part: names.parts?.get(tg.dst) ?? '' };
}
export function telegramCells(tg, names, dpts = null) {
  const lang = uiLang();
  if (tg.event) {
    const ev = EVENT_TEXT[tg.event] ?? { dir: tg.event, info: '' };
    return { id: String(tg.id), time: timeText(tg.time), dir: t(ev.dir), flags: '', prio: '', src: '', srcName: '', dst: '', dstName: '', srcPart: '', func: '', part: '',
      hops: '', type: '', dpt: '', info: t(ev.info) };
  }
  const ga = tg.group ? names.gas.get(tg.dst) : null;
  const values = ga?.dpt ? valuesOf(dpts, ga.dpt) : null;
  return {
    id: String(tg.id), time: timeText(tg.time), dir: t(DIR_TEXT[tg.dir] ?? DIR_TEXT.in), flags: [tg.repeat && 'W', tg.secure && 'E'].filter(Boolean).join(''), prio: t(PRIO_TEXT[tg.prio] ?? PRIO_TEXT.low),
    src: iaText(tg.src), srcName: addressName(names.devices.get(tg.src)), dst: tg.group ? gaAddressText(tg.dst, names.style) : iaText(tg.dst), dstName: (tg.group ? ga?.name : addressName(names.devices.get(tg.dst))) ?? '',
    srcPart: names.parts?.get(tg.src) ?? '', ...destinationPlace(tg, names),
    hops: String(tg.hops ?? ''), type: withSeq(tg, secureType(tg, SERVICE_TEXT[tg.service] ?? serviceLabel(tg.tpci, tg.apci) ?? t('Sonstiges'))), dpt: dptLabel(ga?.dpt, dpts),
    info: infoOf(tg, ga?.dpt, values, lang),
  };
}
const secureOpen = (tg) => tg.secure?.status === 'ok';
const secureType = (tg, base) => (!tg.secure ? base : secureOpen(tg) && tg.secure.kind === 'data' && base ? `${base}(Sec)` : 'Sec');
const withSeq = (tg, text) => { const s = transportSeq(tg.tpci, tg.group); return s === null || !text ? text : `${text} (S=${s})`; };
const infoOf = (tg, dpt, values, lang) => {
  if (tg.secure && tg.secure.kind !== 'data') return syncDetail(tg.secure)?.info ?? t('(encrypted)');
  return secureHidden(tg) ? t('(encrypted)') : tg.service === 'other' ? serviceInfo(tg) ?? rawText(tg.data) : telegramInfo(tg, dpt, values, lang);
};
export function busmonCells(tg, names, dpts = null, ack = '') {
  const empty = { flags: '', prio: '', src: '', srcName: '', dst: '', dstName: '', srcPart: '', func: '', part: '', hops: '', type: '', ack: '', dpt: '', info: '', ts: '', frame: '' };
  if (tg.event) {
    const ev = EVENT_TEXT[tg.event] ?? { dir: tg.event, info: '' };
    return { ...empty, id: String(tg.id), time: timeText(tg.time), dir: t(ev.dir), info: t(ev.info) };
  }
  const lang = uiLang();
  const base = { ...empty, id: String(tg.id), time: timeText(tg.time), dir: tg.via === 'routing' ? ROUTING_SERVICE : BUSMON_SERVICE, flags: busmonFlags(tg), ts: tg.timestamp === null || tg.timestamp === undefined ? '' : String(tg.timestamp), frame: tg.frame ?? '' };
  const hexFrame = (tg.frame ?? '').toUpperCase();
  if (tg.frameKind === 'ack') return { ...base, type: ACK_TEXT[tg.ack] ?? '', info: hexFrame };
  if (tg.frameKind === 'unknown') return { ...base, type: t('Unbekannter Rahmen'), info: hexFrame };
  const ga = tg.group && !tg.broadcast ? names.gas.get(tg.dst) : null;
  const values = ga?.dpt ? valuesOf(dpts, ga.dpt) : null;
  const common = {
    ...base, src: iaText(tg.src), srcName: addressName(names.devices.get(tg.src)), dst: tg.group ? gaAddressText(tg.dst, names.style) : iaText(tg.dst),
    dstName: (tg.group ? ga?.name : addressName(names.devices.get(tg.dst))) ?? '', srcPart: names.parts?.get(tg.src) ?? '', ...destinationPlace(tg, names),
  };
  if (tg.frameKind === 'poll') return { ...common, type: 'L_Poll_Data', info: String(tg.expected ?? '') };
  const type = tg.serviceName ?? (tg.apci === null || tg.apci === undefined ? t('Sonstiges') : t('APCI {apci}', { apci: `0x${tg.apci.toString(16).padStart(3, '0')}` }));
  return {
    ...common, prio: t(PRIO_TEXT[tg.prio] ?? PRIO_TEXT.low), hops: String(tg.hops ?? ''), type: withSeq(tg, secureType(tg, type)), ack: ack ? ACK_TEXT[ack] : '', dpt: dptLabel(ga?.dpt, dpts),
    info: infoOf(tg, ga?.dpt, values, lang),
  };
}
export const isAckOf = (a, b) => a?.frameKind === 'frame' && b?.frameKind === 'ack' && !b.status?.lost;
export function busmonAcks(list) {
  const out = new Map();
  for (let i = 0; i + 1 < list.length; i++) {
    if (isAckOf(list[i], list[i + 1])) out.set(list[i].id, list[i + 1].ack);
  }
  return out;
}

const valuesOf = (dpts, id) => (dpts ?? []).find((d) => d.id === id)?.values ?? null;

export function dptChoices(projectDpts = null) {
  const text = new Map((projectDpts ?? []).map((d) => [d.id, d.text && d.text !== d.number ? d.text : '']));
  const out = [];
  let main = null;
  for (const d of specDpts()) {
    const m = d.number.split('.')[0];
    if (m !== main) {
      main = m;
      const info = dptInfo(`DPT-${m}`);
      out.push({ id: `DPT-${m}`, label: `${m}.* ${text.get(`DPT-${m}`) || koSizeOf(info?.bits) || ''}`.trim() });
    }
    out.push({ id: d.id, label: `${d.number} ${text.get(d.id) || d.text}` });
  }
  return out;
}

export function writeData(dpt, input) {
  if (!input || input.error) return { error: input?.error ?? t('Bitte einen Wert eingeben.') };
  const bits = dptInfo(dpt)?.bits ?? null;
  if (input.hex) {
    const bytes = input.hex;
    const small = bits !== null ? bits <= 6 : bytes.length === 1 && bytes[0] <= 0x3f;
    if (small && (bytes.length !== 1 || bytes[0] > 0x3f)) return { error: t(ENCODE_ERROR.range) };
    return { data: bytes, small };
  }
  const r = encodeDpt(dpt, input.value);
  if (!r) return { error: t('Für diesen Datentyp gibt es noch keine Umwandlung – bitte „Hexadecimal“ nutzen.') };
  if (r.error) return { error: t(ENCODE_ERROR[r.error] ?? ENCODE_ERROR.invalid) };
  return { data: [...r.bytes], small: r.bits <= 6 };
}

export function createDiagnosticsView(ctx, { viewId = 'main', key = viewId, storage = null, pane = null, inProject = null, shellTools = !pane && !inProject } = {}) {
  const st = {
    host: null, table: null, errSeen: undefined, toggle: null, sel: null, marks: null, anchor: null, filter: '', compiled: null, costly: null, costlyShown: false,
    project: undefined, projectChosen: false, locked: false, choice: undefined, pickSeq: 0, projectName: '', names: monitorNames(null), projectDpts: null, area: 'groupmonitor', tab: 'group', tabBar: null,
    busy: false, search: null, prjTools: null, prjMenu: null, sendRows: null, sendFocus: null, recv: new Map(), gaLen: null,
    noneHand: new Set(),
    frame: null, saved: {}, savedGen: {}, namesVer: 0, rows: null, win: null, match: null, filtering: false, hits: null, shown: 0, rowH: null, headH: null, scrollFrame: 0, filterTimer: null, order: createLiveOrder(),
  };
  const TAB_PROJECTS_KEY = 'openknx.diag.tabProjects';
  const tpStore = () => storage ?? viewStorage();
  const readTabProjects = () => { try { const all = JSON.parse(tpStore().getItem(TAB_PROJECTS_KEY) ?? '{}'); return all && typeof all === 'object' && !Array.isArray(all) ? all : {}; } catch { return {}; } };
  st.tabProject = inProject ? {} : { ...(readTabProjects()[key] ?? {}) };
  function saveTabProjects() {
    if (inProject) return;
    try { const all = readTabProjects(); all[key] = st.tabProject; tpStore().setItem(TAB_PROJECTS_KEY, JSON.stringify(all)); } catch { }
  }
  const idOf = (id) => (key === 'main' ? id : key === `main${SECOND_SUFFIX}` ? id + SECOND_SUFFIX : `${id}-${key}`);
  const allowed = (area) => !inProject || isMonitorArea(area);
  const visibleTabs = () => tabs.list().filter((x) => allowed(x.area));
  const windowTabs = () => (st.tab ? tabs.ofArea(st.area) : []);
  const noTab = () => !!inProject && !st.tab;
  const exportMenu = createToolMenu();
  const directMenu = createToolMenu();
  const isBus = () => st.area === 'busmonitor';
  let destroyed = false;
  const shared = acquireDiag(ctx, { storage });
  const { tabs, core } = shared;
  const vt = tabs.view(viewId);
  const viewProject = () => st.project ?? '';
  const detach = core.attach(key, { shown: () => shown(), project: viewProject });
  const offPoll = core.subscribe((id, r) => polled(id, r));
  const offTabs = tabs.onChange((info) => tabsChanged(info));
  const offClosed = shared.onProjectClosed(projectClosed);
  const offReady = shared.onProjectReady((id) => {
    const w = st.waitReady;
    if (destroyed || !w || (id && id !== w) || st.project !== w || ctx.projectPending?.(w)) return;
    st.waitReady = null;
    useProject(w, { keep: true });
  });
  const reports = shared.reports;
  const watching = (id) => shown() && st.tab === id;
  const offWatch = reports.watch(watching);
  let forceReport = false;
  const claimReport = (id, text) => reports.claim(id, text, { force: forceReport, watching });
  const noRing = createRing(1);
  const modeOfArea = (area) => areaOf(area)?.mode ?? null;
  const mon = () => (isMonitorArea(st.area) && st.tab ? core.get(st.tab, modeOfArea(st.area), viewProject()) : null);
  Object.defineProperties(st, {
    telegrams: { get: () => mon()?.telegrams ?? noRing, enumerable: true },
    lastId: { get: () => mon()?.lastId ?? 0, enumerable: true },
    status: { get: () => mon()?.status ?? null, set: (v) => { const m = mon(); if (m) m.status = v; }, enumerable: true },
    recv: { get: () => mon()?.recv ?? new Map(), enumerable: true },
    polling: { get: () => !!mon()?.polling, enumerable: true },
    timer: { get: () => mon()?.timer ?? null, enumerable: true },
  });
  {
    let first = vt.active();
    if (!allowed(first.area)) {
      const v = visibleTabs()[0] ?? vt.open('groupmonitor');
      first = v && allowed(v.area) ? v : null;
      if (first) { vt.activate(first.id); core.ensure(first.id, modeOfArea(first.area)).catch(() => {}); }
    }
    st.tab = first?.id ?? null;
    st.area = first?.area ?? 'groupmonitor';
  }
  if (inProject) { st.project = inProject.project ?? ''; st.choice = st.project; st.projectChosen = true; }
  const isScan = () => !inProject && (st.area === 'linescan' || st.area === 'progmode' || st.area === 'device');
  const alertBox = (text) => ask(text, { title: t('Gerät'), icon: 'alert-circle-outline', buttons: [{ label: t('OK'), value: true, primary: true }] });
  const stateText = (v) => (v === true ? t('an') : v === false ? t('aus') : '');
  const blink = pane?.share.blink ?? (inProject ? null : createBlinkControl({
    api: () => ctx.config.api.diagnostics.device,
    shown: () => shown(),
    onError: (e) => alertBox(e?.message ?? String(e)),
    onFinish: (job) => {
      syncTabBadges();
      if (job.restored === false) {
        alertBox(t('Der Programmiermodus von {address} konnte nicht wiederhergestellt werden – bitte am Gerät prüfen (vorher: {state}).', { address: job.address, state: stateText(job.original) })
          + (job.error ? `\n${errorMsg(job.error.code, job.error.detail, job.error.params)}` : ''));
      } else if (job.error) {
        handleSecureError({ api: ctx.config.api, unlockProject: ctx.unlockProjectFor, project: viewProject(), code: job.error.code }).then((handled) => { if (!handled) alertBox(errorMsg(job.error.code, job.error.detail, job.error.params)); });
      }
    },
  }));
  const lastValues = pane?.primary.lastValues ?? createLastValues({ api: ctx.config.api, lang: uiLang });
  const pageLife = new AbortController();
  if (!pane && blink) window.addEventListener('pagehide', () => { blink.leave(); }, { signal: pageLife.signal });
  const diagState = () => (st.project ? ctx.config.api.diagnostics.state(st.project) : ctx.config.api.diagnostics.state());
  const usbUse = () => ({ deviceAt: (ia) => { const d = st.names.deviceModels?.get(ia); return d ? projectDevice(d) : null; } });
  async function toolStatus(id) {
    const s = ctx.config.api.diagnostics.state ? await diagState().catch(() => null) : null;
    const m = s?.monitors?.[id];
    if (m) {
      const key = m.bound ?? m.active ?? null;
      if (!key) return { target: null };
      const full = s.tools?.target?.key === key ? s.tools.target : null;
      const usbId = usbIdOf(key);
      if (usbId) {
        const usb = s.usb?.devices?.find((d) => d.id === usbId)?.info ?? null;
        return { target: { ...(full ?? { key, kind: 'usb' }), usb, live: s.links?.[key] === 'open' || s.links?.[key] === 'busy' } };
      }
      return { target: full ?? { key, kind: String(key).startsWith('routing:') ? 'routing' : 'tunnel' } };
    }
    if (s?.tools) return { target: s.tools.target ?? null };
    return ctx.config.api.diagnostics.monitor.status(Number.MAX_SAFE_INTEGER);
  }
  const toolUsbNotes = (target, { last = false } = {}) => usbNotes(target?.usb, usbUse(), { live: !!target?.live || last });
  const scanDeps = {
    usbNotes: toolUsbNotes,
    names: () => st.names, project: () => st.project ?? '',
    groupStatus: () => toolStatus('linescan'),
    errorText: (code, detail, params = null) => errorMsg(code, detail, params),
    openDevice: (address) => openDevice(address),
    onState: () => syncTabBadges(),
    reloadProject: () => { if (st.project && !st.reloading) { st.reloading = true; useProject(st.project, { keep: true }).finally(() => { st.reloading = false; }); } },
  };
  const catalogs = async () => {
    const prj = st.project;
    if (!prj) return null;
    const [project, global] = await Promise.all([ctx.config.api.projects.catalog.list(prj), ctx.config.api.catalog.list().catch(() => [])]);
    return { project, global };
  };
  const projectChanged = async () => { const prj = st.project; if (prj) { await useProject(prj, { keep: true }); await ctx.reloadProject?.(prj); } };
  const scan = pane?.share.scan ?? (inProject ? null : createLineScanView(ctx, { ...scanDeps, catalogs, projectChanged }));
  const page = pane?.share.page ?? (inProject ? null : createDevicePage(ctx, { names: () => st.names, project: () => st.project ?? '', blink, errorText: scanDeps.errorText, usbNotes: toolUsbNotes, groupStatus: () => toolStatus('device'), catalogs, projectChanged }));
  const progmode = pane?.share.progmode ?? (inProject ? null : createProgModeView(ctx, { names: () => st.names, project: () => st.project ?? '', groupStatus: () => toolStatus('progmode'), errorText: scanDeps.errorText, usbNotes: toolUsbNotes,
    openDevice: (address) => openDevice(address), shown: () => shown(), onState: () => syncTabBadges() }));
  const scanView = () => (st.area === 'device' ? page : st.area === 'progmode' ? progmode : scan);
  const offBlink = blink?.on(() => syncTabBadges());
  const VIEW_KEYS = ['sel', 'marks', 'anchor', 'filter', 'sendRows', 'sendFocus'];
  const VIEW_FRESH = { sel: null, marks: null, anchor: null, filter: '', sendRows: null, sendFocus: null };
  const allSendRows = () => [...(st.sendRows ?? []), ...Object.values(st.saved).flatMap((v) => v?.sendRows ?? [])];
  function switchTab(id) {
    const tab = tabs.get(id);
    if (!tab || id === st.tab) { if (tab) vt.activate(id); return; }
    if (!pane && (st.area === 'device' || tab.area === 'device')) blink?.leave();
    st.saved[st.tab] = Object.fromEntries(VIEW_KEYS.map((k) => [k, st[k]]));
    if (inProject) st.savedGen[st.tab] = stampOf(st.tab, viewProject());
    st.selection?.destroy();
    st.selection = null;
    vt.activate(id);
    st.tab = id;
    st.area = tab.area;
    Object.assign(st, VIEW_FRESH, st.saved[id]);
    if (inProject && stampStale(id, st.savedGen[id])) { st.sel = null; st.marks = null; st.anchor = null; }
    const bound = isMonitorArea(tab.area) ? core.bound(id) : null;
    if (bound) { st.locked = true; if ((st.project ?? '') !== bound.project) useProject(bound.project, { bound: true }); }
    else {
      st.locked = false;
      let want = st.tabProject[id] ?? (inProject ? inProject.project ?? '' : undefined);
      if (!inProject && want === '' && !st.noneHand.has(id)) { const first = projects()[0]?.id; if (first) { want = first; st.tabProject[id] = first; saveTabProjects(); } }
      if (inProject && want && ctx.monitorProjects && !projects().some((p) => p.id === want)) want = inProject.project ?? '';
      const keep = st.choice;
      if (want !== undefined) st.projectChosen = true;
      if (want === undefined) { if (keep !== undefined) { st.tabProject[id] = keep; saveTabProjects(); if (keep !== st.project) useProject(keep); } }
      else if (want !== st.project) useProject(want);
      else { st.choice = want; if (!inProject && isActive()) reportProject(); }
    }
    st.rows = null;
    st.match = null;
    st.compiled = null;
    st.costly = null;
    st.costlyShown = false;
    st.search?.setError(null);
    st.search?.update({ fields: fieldsNow() });
    st.shown = 0;
    st.errSeen = undefined;
    if (isScan()) clearBackboneStatus();
  }
  const stampOf = (id, project) => { const tab = id ? tabs.get(id) : null; if (!tab || !isMonitorArea(tab.area)) return null; const m = core.peek(id, project); return { project, gen: m ? m.gen : null }; };
  function stampStale(id, s) {
    if (!s || s.gen === null) return false;
    const m = core.peek(id, s.project);
    return m ? m.gen !== s.gen : s.gen !== 0;
  }
  function rowData(r) {
    return { ga: r.ga ?? '', gaKey: r.gaKey ?? '', dpt: r.dpt, snap: r.held ? r.held.snap : (r.dptInput?.snapshot() ?? null), step: r.dim?.select?.value ?? null };
  }
  function holdValue(r) {
    if (!r.held) return;
    if (r.held.dpt !== r.dpt) { releaseHeld(r); return; }
    r.restoring = true;
    let ok = false;
    try { ok = !!r.dptInput?.restore(r.held.snap); } finally { r.restoring = false; }
    if (r.pending ? ok && !st.gaLenWait : !ok) { r.pending = !r.pending; redrawSend(); }
  }
  function releaseHeld(r) {
    r.held = null;
    if (r.pending) { r.pending = false; redrawSend(); }
  }
  function restoreRow(d) {
    const r = newSendRow();
    if (d.ga) { r.ga = d.ga; r.gaInput?.setValue(d.ga); }
    r.gaKey = d.gaKey ?? gaEntry(r)?.id ?? '';
    r.dpt = d.dpt ?? DEFAULT_DPT;
    r.held = d.snap ? { dpt: r.dpt, snap: d.snap } : null;
    r.pending = !!r.held;
    renderDptSelect(r);
    if (d.step && r.dim?.select) r.dim.select.value = d.step;
    return r;
  }
  function exportState() {
    if (!inProject) return null;
    const all = { ...st.saved };
    if (st.tab) all[st.tab] = Object.fromEntries(VIEW_KEYS.map((k) => [k, st[k]]));
    const out = { tab: st.tab, tabs: {} };
    for (const [id, v] of Object.entries(all)) {
      if (!v || !tabs.get(id)) continue;
      const rows = v.sendRows ?? null;
      out.tabs[id] = { sel: v.sel ?? null, marks: v.marks ? [...v.marks] : null, anchor: v.anchor ?? null, filter: v.filter ?? '', stamp: id === st.tab ? stampOf(id, viewProject()) : (st.savedGen[id] ?? null),
        rows: rows ? rows.map(rowData) : null, focus: rows && v.sendFocus ? rows.indexOf(v.sendFocus) : -1 };
    }
    return out;
  }
  function loadTab(tab, v) {
    const want = core.bound(tab.id)?.project ?? st.tabProject[tab.id] ?? inProject.project ?? '';
    const stamp = v.stamp ?? null;
    const m = stamp ? core.peek(tab.id, stamp.project) : null;
    const same = !!stamp && stamp.project === want && !stampStale(tab.id, stamp);
    const exists = (id) => Number.isFinite(id) && (!m || id > m.lastId || m.telegrams.at(m.telegrams.indexWhere((x) => x.id >= id))?.id === id);
    const sel = same && v.sel !== null && exists(v.sel) ? v.sel : null;
    let marks = same && v.marks ? new Set(v.marks.filter(exists)) : null;
    if (sel === null && !marks?.size) marks = null;
    const anchor = same && (sel !== null || marks) && v.anchor !== null && exists(v.anchor) ? v.anchor : null;
    st.savedGen[tab.id] = stamp ? { project: stamp.project, gen: m ? m.gen : stamp.gen } : null;
    const rows = v.rows ? v.rows.map(restoreRow) : null;
    return { sel, marks, anchor, filter: v.filter ?? '', sendRows: rows, sendFocus: rows?.[v.focus] ?? null };
  }
  function importState(rec) {
    if (!inProject || destroyed) return;
    for (const r of allSendRows()) destroySendRow(r);
    st.selection?.destroy();
    st.selection = null;
    clearTimeout(st.navTimer);
    st.navTimer = 0;
    st.savedGen = {};
    Object.assign(st, VIEW_FRESH);
    if (st.project && !st.gasReady) st.gaLenWait = true;
    const saved = {};
    for (const [id, v] of Object.entries(rec?.tabs ?? {})) {
      const tab = tabs.get(id);
      if (tab && allowed(tab.area)) saved[id] = loadTab(tab, v);
    }
    const goal = rec?.tab ? tabs.get(rec.tab) : null;
    const target = goal && allowed(goal.area) ? goal.id : st.tab;
    const own = st.tab ? saved[st.tab] : null;
    if (own) { Object.assign(st, VIEW_FRESH, own); delete saved[st.tab]; }
    st.saved = saved;
    st.rows = null;
    st.match = null;
    st.compiled = null;
    st.costly = null;
    st.costlyShown = false;
    st.search?.setError(null);
    st.shown = 0;
    if (target !== st.tab) switchTab(target);
    st.dirty = true;
    if (st.host) ctx.renderProps?.();
  }
  function showRoute(area, param) {
    if (!areaOf(area)) return false;
    const was = st.tab;
    const a = areaOf(area);
    const id = a.mode ? param || a.fixed : a.id;
    if (tabs.get(id)?.area === area) switchTab(id);
    else if (area !== st.area || (a.mode && param)) switchArea(area);
    return st.tab !== was;
  }
  function ensureTab(tab) {
    if (!isMonitorArea(tab.area)) return;
    core.ensure(tab.id, modeOfArea(tab.area)).catch((e) => failNow(createErrorText(e, tab.area)));
  }
  const createErrorText = (e, area) => (e?.data?.code === 'tooMany' ? t(TOO_MANY_TEXT[area] ?? TOO_MANY_TEXT.groupmonitor, { max: e.data.max ?? tabs.maxOf(area) }) : e?.message ?? String(e));
  function blockedText() {
    const b = core.blocked(st.tab);
    if (!b) return '';
    const reason = b.code === 'tooMany' ? t(TOO_MANY_TEXT[st.area] ?? TOO_MANY_TEXT.groupmonitor, { max: b.max ?? tabs.maxOf(st.area) }) : t('Der Server lehnt die Kennung „{id}“ ab.', { id: st.tab });
    return t('Dieser Monitor konnte beim Server nicht angelegt werden. {reason} „Start“ versucht es erneut.', { reason });
  }
  function switchArea(area, param) {
    if (!areaOf(area)) return;
    const byId = param && tabs.get(param)?.area === area ? tabs.get(param) : null;
    if (byId) { switchTab(byId.id); return; }
    if (area === st.area && !param) return;
    const target = vt.lastOf(area);
    if (target) { switchTab(target.id); return; }
    const tab = vt.open(area);
    if (!tab) { failNow(t(TOO_MANY_TEXT[area] ?? TOO_MANY_TEXT.groupmonitor, { max: tabs.maxOf(area) })); return; }
    ensureTab(tab);
    switchTab(tab.id);
  }
  const searchStyle = () => st.search?.update({ gaStyle: st.names.style });
  function shown() { return !!st.host?.isConnected && !st.host.closest('[hidden]'); }
  const projects = () => ctx.monitorProjects?.() ?? [];
  const q = (sel) => (st.root ?? st.host)?.querySelector(sel);

  function tellLoadFailed() { const f = st.loadFailed; if (f && !f.told && f.prj === st.project && shown()) { f.told = true; ctx.setStatus?.(f.text, true); } }
  async function useProject(id, { keep = false, bound = false, auto = false } = {}) {
    const prj = id || '';
    if (!inProject && isActive()) lastValues.report(prj);
    const req = (st.projectReq = (st.projectReq ?? 0) + 1);
    const changedProject = (st.project ?? '') !== prj;
    st.project = prj;
    if (!bound) {
      if (!(auto && !prj)) st.choice = prj;
      if (st.tab && !keep && st.tabProject[st.tab] !== prj && !(auto && !prj)) { st.tabProject[st.tab] = prj; saveTabProjects(); }
    }
    if (changedProject) st.connSel?.refresh();
    if (changedProject && !keep && shown()) { poll(); split?.view?.poll(); }
    if (!keep) {
      st.names = monitorNames(null);
      st.gasReady = false;
      st.modelRef = null;
      st.projectDpts = null;
      st.gaLen = null;
      st.gaLenWait = !!prj;
      st.namesVer++;
      searchStyle();
      for (const r of st.sendRows ?? []) r.gaPick?.close();
      renderDptSelect();
      refreshView(true);
      if (!st.building) ctx.renderProps?.();
    }
    if (prj) {
      const load = async () => {
        const model0 = ctx.projectModel?.(prj) ?? null;
        const project = await ctx.config.api.projects.get(prj);
        let dpts = null;
        try { dpts = await ctx.config.api.projects.dpts(prj); } catch { dpts = null; }
        if (st.projectReq !== req) return;
        st.names = monitorNames(project, t);
        st.gasReady = true;
        st.modelRef = model0;
        st.projectName = project?.name ?? '';
        st.projectDpts = dpts;
        st.loadFailed = null;
        st.namesVer++;
        searchStyle();
        loadGaLengths(prj, req);
      };
      st.waitReady = ctx.projectPending?.(prj) ? prj : null;
      try { if (!st.waitReady) await load(); } catch (e) {
        let err = e;
        if (isLocked(e) && !bound && await ctx.unlockProjectFor?.(prj, e.data)) {
          try { if (await (ctx.ensurePrepared?.(prj) ?? true)) await load(); else st.waitReady = prj; err = null; } catch (e2) { err = e2; }
        }
        if (err?.status === 404 && st.projectReq === req) {
          projectClosed(prj);
          return;
        }
        if (err && st.projectReq === req) {
          st.names = monitorNames(null);
          st.gasReady = false;
          st.projectDpts = null;
          st.gaLenWait = false;
          renderDptSelect();
          st.namesVer++;
          searchStyle();
          const text = isLocked(err) ? t('Projekt nicht geöffnet – ohne Projektpasswort zeigt der Gruppenmonitor nur Rohdaten.')
            : t('Projekt nicht lesbar – Rohdaten: {detail}', { detail: err?.message ?? String(err) });
          if (!(st.loadFailed?.prj === prj && st.loadFailed.text === text)) st.loadFailed = { prj, text, told: false };
          if (shown() && !st.loadFailed.told) { st.loadFailed.told = true; ctx.setStatus?.(text, true); }
        }
      }
    }
    if (st.projectReq !== req) return;
    for (const r of st.sendRows ?? []) { r.gaPick?.close(); followGa(r); }
    updateGaColors();
    renderDptSelect();
    refreshView(!keep);
    if (!st.building) ctx.renderProps?.();
  }
  function syncBound() {
    if (destroyed) return;
    const b = st.tab && isMonitorArea(st.area) ? core.bound(st.tab) : null;
    if (b) {
      st.locked = true;
      if ((st.project ?? '') !== b.project) useProject(b.project, { bound: true });
    } else if (st.locked) {
      st.locked = false;
      const want = inProject ? inProject.project ?? '' : st.tabProject[st.tab] ?? st.choice;
      if (want !== undefined && want !== st.project) useProject(want);
    }
    redrawProjects();
  }
  let pickChain = Promise.resolve();
  function pickProject(id) {
    const tab = st.tab;
    const prj = id || '';
    if (tab) { if (prj) st.noneHand.delete(tab); else st.noneHand.add(tab); }
    st.pickSeq++;
    if (!tab || !isMonitorArea(st.area) || !core.running(tab)) { useProject(prj); return; }
    pickChain = pickChain.then(async () => {
      try { await core.setProject(tab, prj); } catch (e) { failNow(e?.message ?? String(e)); syncBound(); return; }
      if (!inProject) {
        st.choice = prj;
        if (st.tabProject[tab] !== prj) { st.tabProject[tab] = prj; saveTabProjects(); }
      }
      syncBound();
    });
  }
  function projectClosed(id) {
    if (!id || destroyed) return;
    let any = false;
    const next = projects().find((p) => p.id !== id)?.id ?? '';
    for (const k of Object.keys(st.tabProject)) if (st.tabProject[k] === id) { st.tabProject[k] = next; any = true; }
    if (any) saveTabProjects();
    if (st.choice === id) st.choice = next;
    if (any || st.choice === '') st.projectChosen = true;
    core.projectClosed(id);
    if (st.project === id) { st.projectChosen = true; useProject(st.locked ? '' : next, { bound: st.locked }); }
  }
  function setWindowProject(next) {
    if (!inProject) return;
    inProject.project = next ?? '';
    st.tabProject = {};
    st.choice = undefined;
    useProject(inProject.project);
    syncBound();
  }
  function reportProject() { if (!inProject && st.project !== undefined) lastValues.report(st.project); }
  function loadGaLengths(prj, req) {
    st.gaLenWait = true;
    Promise.resolve().then(() => ctx.config.api.projects.groupAddresses?.lengths?.(prj)).then((res) => res ?? null, () => null).then((lengths) => {
      if (st.projectReq !== req) return;
      st.gaLen = lengths;
      st.gaLenWait = false;
      renderDptSelect();
      split?.view?.renderDptSelect();
    });
  }
  function refreshView(rebuild) {
    if (pane && isScan()) return;
    if (isScan() && rebuild && st.host?.isConnected) render(st.host, { refresh: false });
    else if (isScan()) { scanView().syncLines?.(); redraw(); }
    else redraw();
  }
  function defaultProject() {
    const list = projects();
    if (st.project) return null;
    if (st.project === '' && (!list.length || st.noneHand.has(st.tab))) return null;
    if (st.project === undefined) { const stored = st.tabProject[st.tab]; if (stored && list.some((p) => p.id === stored)) return stored; }
    return list[0]?.id ?? '';
  }

  const poll = () => (mon() ? core.poll(st.tab, viewProject()) : Promise.resolve());
  function polled(id, { changed, error, blocked, removed, connection, reset, bound, project = '' }) {
    if (removed) return;
    if (bound) { if (id === st.tab) syncBound(); return; }
    if (project !== viewProject() || id !== st.tab || !mon()) { syncTabBadges(); return; }
    if (connection) { st.connSel?.refresh?.(); return; }
    if (blocked) { redraw(); syncTabBadges(); return; }
    if (error) { noteError(error?.message ?? String(error)); return; }
    if (st.starting !== id && !reports.starting(id)) noteStatus(st.status?.error);
    if (reset) { st.match = null; resetSelection(); if (isActive()) ctx.renderProps?.(); }
    if (changed) { redraw(reset ? 'rebuild' : 'live'); syncTabBadges(); }
  }

  const errorOf = (e) => (!e ? '' : e.code === 'busmonitorBusy' && st.status?.target?.kind === 'usb' ? t(USB_BUSMONITOR_BUSY_TEXT) : !isBus() && isNoMoreConnections(e.code, e.detail) && core.anyRunning('busmon') ? t(BUSMON_REFUSED_TEXT) : errorMsg(e.code, e.detail, e.params));
  const failNow = (text) => ask(text, { title: t('Diagnose'), icon: 'alert-circle-outline', buttons: [{ label: t('OK'), value: true, primary: true }] });
  function noteError(text) {
    const first = st.errSeen === undefined;
    const changed = text !== (st.errSeen ?? '');
    st.errSeen = text;
    if (!text) reports.release(st.tab);
    if (text && changed && !first && claimReport(st.tab, text)) failNow(text);
  }

  function noteStatus(e) {
    if (!(e && isSecureAccessCode(e.code))) { noteError(errorOf(e)); return; }
    const first = st.errSeen === undefined;
    const text = errorOf(e);
    const changed = text !== (st.errSeen ?? '');
    st.errSeen = text;
    if (!changed || first || !claimReport(st.tab, text)) return;
    handleSecureError({ api: ctx.config.api, unlockProject: ctx.unlockProjectFor, project: viewProject(), code: e.code, retry: async () => { st.errSeen = ''; reports.release(st.tab); await start(); } }).then((handled) => { if (!handled) failNow(text); });
  }

  const backbone = { id: null, open: false, declined: null, text: '' };
  const statusEl = () => document.getElementById('status');
  function clearBackboneStatus() {
    const el = statusEl();
    if (backbone.text && (!el || el.textContent === backbone.text)) ctx.setStatus?.('');
    backbone.text = '';
  }
  function offerBackboneKey(s) {
    const missing = s?.routingKeyMissing ?? null;
    const unconfirmed = s?.routingKeyUnconfirmed ?? null;
    const text = unconfirmed ? backboneProblemText()
      : missing ? t('Gesichertes Routing ohne Backbone Key – der Monitor sieht nur verschlüsselte Rahmen.')
        : s?.routingKeyRememberFailed ? t('Der Backbone Key konnte nicht im Schlüsselbund gemerkt werden.') : '';
    if (!text) { backbone.id = backbone.declined = null; clearBackboneStatus(); return; }
    if (text !== backbone.text) { backbone.text = text; ctx.setStatus?.(text); }
    const id = unconfirmed ? `u:${unconfirmed.card}` : missing ? `m:${missing.card}:${missing.reason ?? ''}` : null;
    if (id !== backbone.id) { backbone.id = id; backbone.declined = null; }
    if (!id || backbone.open || backbone.declined === id || !ctx.config.api.diagnostics.routingSecureSession) return;
    backbone.open = true;
    askBackboneKey({ api: ctx.config.api, missing, unconfirmed, unlockProject: ctx.unlockProjectFor }).then((outcome) => {
      backbone.open = false;
      if (outcome === 'cancelled') backbone.declined = id;
      else if (outcome === 'saved') clearBackboneStatus();
    });
  }

  async function act(fn) {
    const tab = st.tab;
    try { const s = await fn(tab); if (s && st.tab === tab) { forceReport = true; try { noteStatus(st.status?.error); } finally { forceReport = false; } } } catch (e) {
      if (st.tab === tab) failNow(createErrorText(e, st.area));
    }
    if (st.tab === tab) redraw();
    syncTabBadges();
  }
  const start = () => { const id = st.tab; reports.begin(id); return act(startRun).finally(() => reports.end(id)); };
  const startRun = async (id) => {
    st.starting = id;
    try {
      if (core.blocked(id)) await core.retry(id);
      dropGone();
      const seq = st.pickSeq;
      const r = await core.start(id, st.project ?? '');
      if (st.pickSeq !== seq && st.tab === id && st.choice !== undefined && (core.bound(id)?.project ?? st.choice) !== st.choice) await core.setProject(id, st.choice);
      if (st.tab === id) st.errSeen = '';
      return r;
    } finally { if (st.starting === id) st.starting = null; }
  };
  const stop = () => act((id) => core.stop(id));
  const clear = () => act(async (id) => { const s = await core.clear(id); st.match = null; resetSelection(); ctx.renderProps?.(); return s; });

  function refuse(text) { ctx.setStatus?.(text, 'hint'); }
  function fail(e) { const text = e?.message ?? String(e); ctx.setStatus?.(text, e instanceof Error ? e : true); }
  function gaOf(text) {
    const v = String(text ?? '').trim();
    const style = st.project ? st.names.style : 'ThreeLevel';
    const ok = style === 'TwoLevel' ? /^\d+\/\d+$/.test(v) : style === 'Free' ? /^\d+$/.test(v) : /^\d+\/\d+\/\d+$/.test(v);
    return ok ? parseGroupAddress(v) : null;
  }
  function gaProblem(r) {
    const v = String(r.ga ?? '').trim();
    const style = st.project ? st.names.style : 'ThreeLevel';
    const full = style === 'TwoLevel' ? /^\d+\/\d+$/.test(v) : style === 'Free' ? /^\d+$/.test(v) : /^\d+\/\d+\/\d+$/.test(v);
    if (!full) return '';
    const n = parseGroupAddress(v);
    if (!n) return 'invalid';
    return st.project && st.gasReady && !st.names.gas.has(n) ? 'warning' : '';
  }
  function updateGaColors() {
    for (const r of st.sendRows ?? []) {
      const p = gaProblem(r);
      r.gaInput?.setInvalid(p === 'invalid');
      r.gaInput?.setWarning(p === 'warning');
    }
  }
  function syncModel() {
    const prj = st.project;
    const m = prj ? ctx.projectModel?.(prj) : null;
    if (!m || m === st.modelRef) return false;
    st.modelRef = m;
    st.names = monitorNames(m, t);
    st.gasReady = true;
    st.namesVer++;
    searchStyle();
    for (const r of st.sendRows ?? []) { r.gaPick?.close(); followGa(r); }
    renderDptSelect();
    refreshView(false);
    updateGaColors();
    loadGaLengths(prj, st.projectReq);
    return true;
  }
  const refuseGa = () => refuse(t('Bitte eine gültige Gruppenadresse eingeben (z. B. 1/2/3).'));
  const sendTarget = () => (st.sendFocus && ensureSendRows().includes(st.sendFocus) ? st.sendFocus : ensureSendRows()[0]);
  async function send(service, r = sendTarget()) {
    const ga = gaOf(r.ga);
    if (!ga) return refuseGa();
    let body = { ga, service, ...(st.project && { project: st.project }) };
    if (service === 'write') {
      if (r.pending) return null;
      const w = writeData(r.dpt, r.dptInput?.read());
      if (w.error) return refuse(w.error);
      body = { ...body, data: w.data, small: w.small };
    }
    return transmit(body, ga);
  }
  async function transmit(body, ga) {
    st.busy = true;
    redrawSend();
    try {
      await core.send(st.tab, body);
      rememberGa(st.project, ga);
    } catch (e) { fail(e); }
    st.busy = false;
    redrawSend();
    poll();
    return undefined;
  }
  async function sendDirect(r, e) {
    const ga = gaOf(r.ga);
    if (!ga) return refuseGa();
    const w = Number.isInteger(e.raw) ? { data: [e.raw], small: true } : quickData(r.dpt, e);
    if (w.error) return refuse(w.error);
    return transmit({ ga, service: 'write', data: w.data, small: w.small, ...(st.project && { project: st.project }) }, ga);
  }

  async function dimSend(raw, ga, op) {
    try {
      await core.send(st.tab, { ga, service: 'write', data: [raw], small: true, op, ...(st.project && { project: st.project }) });
      rememberGa(st.project, ga);
      return true;
    } catch (e) { fail(e); return false; } finally { poll(); }
  }
  function dimPress(raw, r) {
    const ga = gaOf(r.ga);
    if (!ga) { refuseGa(); return false; }
    r.dimGa = ga;
    r.dimOp = newOp();
    return dimSend(raw, ga, r.dimOp);
  }

  async function readValues(prj, gas) {
    const conn = await connectFor(prj, () => readValues(prj, gas));
    if (conn.again !== undefined) return conn.again;
    const req = st.projectReq ?? 0;
    let sent = 0;
    const op = newOp();
    for (const ga of gas) {
      if ((st.projectReq ?? 0) !== req) break;
      try { if ((await sendAskingToken(prj, { ga, service: 'read', readFor: prj, project: prj, op, ...(conn.direct && { direct: true }) }, false, conn.id)) === false) break; sent++; } catch (e) { failMonitor(e); break; }
    }
    return sent;
  }

  async function startMonitorFor(prj) {
    const conn = await connectFor(prj, async () => ((await startMonitorFor(prj)) ? 1 : 0));
    if (conn === true || conn.direct) return 'cloud';
    if (conn.again !== undefined) return conn.again ? 'started' : null;
    return conn.started ? 'started' : 'running';
  }

  function systemClockNow(now = new Date()) {
    const y = now.getFullYear();
    const standard = Math.max(new Date(y, 0, 1).getTimezoneOffset(), new Date(y, 6, 1).getTimezoneOffset());
    const dayOfWeek = weekdayOf(y, now.getMonth() + 1, now.getDate());
    return { year: y, month: now.getMonth() + 1, day: now.getDate(), dayOfWeek, hour: now.getHours(), minute: now.getMinutes(), second: now.getSeconds(),
      flags: { fault: false, noYear: false, noDate: false, noDayOfWeek: false, noTime: false, summerTime: now.getTimezoneOffset() < standard, noWorkingDay: false, workingDay: dayOfWeek <= 5, clockQuality: false } };
  }
  function quickData(dptId, quick) {
    const dpt = normalizeDpt(dptId);
    let input = { value: quick.value };
    if (quick.now && normalizeDpt(dpt, 'number')?.startsWith('19.')) input = { value: systemClockNow() };
    else if (quick.now) {
      const probe = createDptInput({ dpt });
      input = probe.read();
      probe.destroy();
    }
    return writeData(dpt, input);
  }
  async function writeValues(prj, gas, opts = {}) {
    let w;
    if (opts.data) w = { data: [...opts.data.data], small: !!opts.data.small };
    else if (Number.isInteger(opts.raw) && opts.raw >= 0 && opts.raw <= 0x3f) w = { data: [opts.raw], small: true };
    else if (opts.quick) {
      w = quickData(opts.dpt, opts.quick);
      if (w.error) { refuse(w.error); return 0; }
    }
    else {
      const dpts = opts.dpts ?? await projectDptsOf(prj);
      const values = (id) => (dpts ?? []).find((d) => d.id === id)?.values ?? null;
      const dpt = opts.dpt ? normalizeDpt(opts.dpt) : null;
      if (!dpt) return 0;
      await openWriteValueDialog(document.body, { label: opts.label ?? '', dpt, choices: dptChoices(dpts), values, convert: writeData, refuse, send: (v) => sendWrites(prj, gas, v, !!v.hold) }).result;
      return 0;
    }
    return sendWrites(prj, gas, w, !!opts.hold);
  }
  async function projectDptsOf(prj) {
    if (prj === st.project && st.projectDpts) return st.projectDpts;
    if (ctx.projectPending?.(prj)) return null;
    try { return await ctx.config.api.projects.dpts(prj); } catch { return null; }
  }
  let opSeq = 0;
  let holdOp = null;
  const newOp = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}-${++opSeq}`;
  async function sendWrites(prj, gas, w, hold = false) {
    const conn = await connectFor(prj, () => sendWrites(prj, gas, w, hold), { hold });
    if (conn.again !== undefined) return conn.again;
    let sent = 0;
    const op = hold ? (holdOp = (w.data[0] & 7) || !holdOp ? newOp() : holdOp) : newOp();
    for (const ga of gas) {
      try { if ((await sendAskingToken(prj, { ga, service: 'write', data: w.data, small: w.small, project: prj, writeFor: prj, op, ...(conn.direct && { direct: true }) }, hold, conn.id)) === false) break; sent++; } catch (e) { failMonitor(e); break; }
    }
    return sent;
  }

  async function sendAskingToken(prj, body, hold = false, id = 'group') {
    try { return await core.send(id || 'group', body); } catch (e) {
      const code = e?.data?.code;
      if (!isCloudTokenCode(code)) throw e;
      let saved = false;
      await handleSecureError({ api: ctx.config.api, project: prj, code, retry: async () => { saved = true; } });
      if (!saved) throw e;
      if (hold) { ctx.setStatus?.(t('Zugang gespeichert – bitte die Taste erneut drücken.'), 'hint'); return false; }
      return core.send(id || 'group', body);
    }
  }
  const failMonitor = (e) => failNow(e?.message ?? String(e));
  async function connectFor(prj, retry, opts) {
    try {
      if (cloudSerialOf((await ctx.config.api.diagnostics.projectConnection?.get(prj))?.active)) return true;
    } catch (e) { failMonitor(e); return { again: 0 }; }
    return connectMonitor(retry, { ...opts, project: prj });
  }
  async function connectMonitor(retry, opts) {
    reports.begin('group');
    try { return await connectMonitorRun(retry, opts); } finally { reports.end('group'); }
  }
  async function pickGroupMonitor(prj) {
    const list = tabs.ofArea('groupmonitor');
    const ordered = [...list.filter((x) => st.tabProject[x.id] === prj), ...list.filter((x) => st.tabProject[x.id] !== prj)];
    const states = [];
    let mine = null;
    for (const tab of ordered) {
      let s = null;
      let err = null;
      try { await core.ensure(tab.id, 'group'); s = await core.serverState(tab.id); } catch (e) { err = e; }
      states.push({ tab, s, err });
      if (s?.running && s.projectBound && (s.project ?? '') === prj) { mine = states.at(-1); break; }
    }
    let tab = null;
    let created = false;
    if (mine) tab = mine.tab;
    else {
      const free = states.filter((x) => x.s && !x.s.running);
      tab = (free.find((x) => st.tabProject[x.tab.id] === prj) ?? free.find((x) => !st.tabProject[x.tab.id]))?.tab ?? null;
      if (!tab && tabs.canAdd('groupmonitor')) {
        tab = tabs.add('groupmonitor');
        if (tab) {
          created = true;
          try { await core.ensure(tab.id, 'group'); } catch (e) { tabs.remove(tab.id); failNow(createErrorText(e, 'groupmonitor')); return null; }
        }
      }
      if (!tab) tab = (free.filter((x) => !reports.shownAnywhere(x.tab.id))[0] ?? free[0])?.tab ?? null;
      if (!tab) {
        const bad = states.find((x) => !x.s);
        if (bad) failNow(createErrorText(bad.err ?? new Error(errorMsg('connect', '')), 'groupmonitor'));
        else failNow(t(NO_FREE_MONITOR_TEXT, { max: tabs.maxOf('groupmonitor') }));
        return null;
      }
    }
    try {
      const api = ctx.config.api.diagnostics;
      const cs = api.state ? await (prj ? api.state(prj) : api.state()) : null;
      if (cloudSerialOf(cs?.monitors?.[tab.id]?.active)) {
        if (created) { tabs.remove(tab.id); core.remove(tab.id).catch(() => {}); }
        return { id: tab.id, direct: true };
      }
    } catch (e) { failMonitor(e); return null; }
    if (!inProject && st.tabProject[tab.id] !== prj) { st.tabProject[tab.id] = prj; saveTabProjects(); }
    return mine ? { id: tab.id, run: true, s: mine.s } : { id: tab.id, run: false, created };
  }
  function acquireMonitor(prj) {
    return reports.serial(async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const picked = await pickGroupMonitor(prj);
        if (!picked) return null;
        if (picked.direct || picked.run) return picked;
        if (picked.id !== 'group') reports.begin(picked.id);
        try {
          const s = await core.start(picked.id, prj);
          if (!s?.running || s.error || (s.projectBound && (s.project ?? '') === prj)) return { ...picked, s };
        } catch (e) { failMonitor(e); return null; } finally { if (picked.id !== 'group') reports.end(picked.id); }
      }
      failNow(t(NO_FREE_MONITOR_TEXT, { max: tabs.maxOf('groupmonitor') }));
      return null;
    });
  }
  async function connectMonitorRun(retry, { hold = false, project = '' } = {}) {
    const prj = project || (st.tabProject.group ?? st.project) || '';
    const picked = await acquireMonitor(prj);
    if (!picked) return { again: 0 };
    const id = picked.id;
    if (picked.direct) return { direct: true, id };
    if (id !== 'group') reports.begin(id);
    try {
      const state = () => core.serverState(id);
      let s = picked.s;
      const started = !picked.run;
      for (let i = 0; i < 10 && s?.running && !s.connected && !s.error; i++) { await new Promise((r) => setTimeout(r, 300)); s = await state(); }
      if (!s?.running || !s.connected) {
        const text = s?.error ? errorMsg(s.error.code, s.error.detail, s.error.params) : t(NO_CONNECTION_TEXT);
        if (!isBus()) { if (id === 'group') st.errSeen = text; reports.claim(id, text, { force: true }); }
        if (s?.error && isSecureAccessCode(s.error.code)) {
          let again = 0;
          const handled = await handleSecureError({ api: ctx.config.api, unlockProject: ctx.unlockProjectFor, project: prj, code: s.error.code, ...(!hold && { retry: async () => { if (!isBus()) { if (id === 'group') st.errSeen = ''; reports.release(id); } again = (await retry()) || 0; } }) });
          if (handled) {
            if (hold && !isBus()) { if (id === 'group') st.errSeen = ''; reports.release(id); }
            if (hold) ctx.setStatus?.(t('Zugang gespeichert – bitte die Taste erneut drücken.'), 'hint');
            return { again };
          }
        }
        failNow(text);
        if (st.host?.isConnected) core.kick(id, viewProject());
        return { again: 0 };
      }
      if (started) core.kick(id, viewProject());
    } catch (e) { failMonitor(e); return { again: 0 }; } finally { if (id !== 'group') reports.end(id); }
    return { id, started: !picked.run };
  }

  function gaEntry(r) {
    const n = gaOf(r.ga);
    return n === null ? undefined : st.names.gas.get(n);
  }
  function takeGa(text, r = sendTarget()) {
    r.ga = text;
    r.gaInput?.setValue(text);
    const g = gaEntry(r);
    r.gaKey = g?.id ?? '';
    if (g?.dpt) r.dpt = normalizeDpt(g.dpt) ?? DEFAULT_DPT;
    renderDptSelect(r);
    redrawSend();
    askGaTip(r);
  }
  function onGaInput(r, value) {
    r.ga = value;
    if (followGa(r)) renderDptSelect(r);
    redrawSend();
    askGaTip(r);
  }
  function askGaTip(r) {
    const field = r.gaInput?.element;
    if (field?.isConnected) requestTip(field);
  }
  function followGa(r) {
    const g = gaEntry(r);
    if ((g?.id ?? '') === r.gaKey) return false;
    r.gaKey = g?.id ?? '';
    if (g?.dpt) r.dpt = normalizeDpt(g.dpt) ?? DEFAULT_DPT;
    return true;
  }

  const indexOfId = (id) => st.telegrams.indexWhere((x) => x.id >= id);
  const ackRecAt = (i) => { const b = st.telegrams.at(i + 1); return isAckOf(st.telegrams.at(i), b) ? b : null; };
  const ackAt = (i) => ackRecAt(i)?.ack ?? '';
  const hiddenAck = (i) => {
    if (!isBus()) return false;
    const a = st.telegrams.at(i);
    if (a?.frameKind !== 'ack' || a.status?.lost) return false;
    if (i > 0) return st.telegrams.at(i - 1)?.frameKind === 'frame';
    return st.telegrams.dropped > 0 || ((mon()?.numBase ?? 0) > 0 && a.id === mon().numBase + 1);
  };
  function visList() {
    const m = mon();
    const ring = st.telegrams;
    if (!m || !ring.length) { if (m) m.vis = null; return null; }
    const first = ring.at(0).id;
    const last = ring.at(ring.length - 1).id;
    let v = m.vis;
    if (v && (v.ring !== ring || v.done > last || ring.dropped < v.dropped)) v = null;
    if (!v) v = { ring, ids: [], head: 0, base: 0, done: first - 1, hidden: 0, dropped: ring.dropped };
    while (v.head < v.ids.length && v.ids[v.head] < first) v.head++;
    if (v.head > 4096 && v.head * 2 > v.ids.length) { v.base += v.head; v.ids = v.ids.slice(v.head); v.head = 0; }
    for (let id = Math.max(first, v.done + 1); id <= last; id++) { if (hiddenAck(id - first)) v.hidden++; else v.ids.push(id); }
    v.done = last;
    v.dropped = ring.dropped;
    m.vis = v;
    return v;
  }
  function rowNumber(id) {
    if (!isBus()) { const b = mon()?.numBase ?? 0; return String(id > b ? id - b : id); }
    const v = mon()?.vis;
    if (!v) return String(id);
    let lo = v.head;
    let hi = v.ids.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (v.ids[mid] < id) lo = mid + 1; else hi = mid; }
    return lo < v.ids.length && v.ids[lo] === id ? String(v.base + lo + 1) : String(id);
  }
  const busCells = (tg, i) => { const c = busmonCells(tg, st.names, st.projectDpts, ackAt(i)); c.id = rowNumber(tg.id); return c; };
  const groupCells = (tg) => { const c = telegramCells(tg, st.names, st.projectDpts); c.id = rowNumber(tg.id); return c; };
  const cellsAt = (i) => (isBus() ? busCells(st.telegrams.at(i), i) : groupCells(st.telegrams.at(i)));
  const columnsNow = () => (isBus() ? busColumns() : groupColumns());
  const storeKey = () => (pane ? (isBus() ? 'openknx.cols.diagbusmon-2' : 'openknx.cols.diagmonitor-2') : isBus() ? 'openknx.cols.diagbusmon' : 'openknx.cols.diagmonitor');
  const sortNow = () => columnState(storeKey(), columnsNow(), DEFAULT_SORT).sort;
  const colScope = inProject ? `[data-diag-key="${key}"]` : '';
  const fieldsNow = () => (isBus() ? BUS_FIELDS : GROUP_FIELDS);
  const normText = () => st.filter.trim().replace(/\s+/g, ' ');
  function queryNow() {
    const text = normText();
    const style = st.names.style;
    const c = st.compiled;
    if (c && c.text === text && c.area === st.area && c.style === style) return c;
    return (st.compiled = { text, area: st.area, style, query: compileQuery(st.filter, fieldsNow(), { gaStyle: style }) });
  }
  let curCells = null;
  let curTg = null;
  const getField = (key) => fieldValue(key, curCells, curTg);
  let memoIdx = -1;
  let memoCells = null;
  const cellsOnce = (i) => { if (memoIdx !== i) { memoCells = cellsAt(i); memoIdx = i; } return memoCells; };
  let deadline = Infinity;
  let evals = 0;
  const startBudget = () => { deadline = performance.now() + (ctx.searchBudgetMs ?? SEARCH_BUDGET_MS); evals = 0; memoIdx = -1; };
  const matches = (i, query) => {
    if ((++evals % SEARCH_CHECK_EVERY) === 0 && performance.now() > deadline) throw SEARCH_ABORT;
    if (hiddenAck(i)) return false;
    if (!query) return true;
    curTg = st.telegrams.at(i);
    curCells = cellsOnce(i);
    return query.match(getField);
  };

  function matchList(query, text) {
    const ring = st.telegrams;
    const first = ring.at(0).id;
    const last = ring.at(ring.length - 1).id;
    const base = `${st.area}|${st.namesVer}`;
    let m = st.match;
    if (m && (m.ring !== ring || m.base !== base || m.done > last)) m = null;
    if (m && m.text !== text) {
      if (!query.refines(m.query)) m = null;
      else {
        const keep = [];
        for (let k = m.head; k < m.ids.length; k++) if (m.ids[k] >= first && matches(m.ids[k] - first, query)) keep.push(m.ids[k]);
        m = { ...m, text, query, ids: keep, head: 0 };
      }
    }
    if (!m) m = { ring, base, text, query, ids: [], head: 0, done: first - 1 };
    while (m.head < m.ids.length && m.ids[m.head] < first) m.head++;
    if (m.head > 4096 && m.head * 2 > m.ids.length) { m.ids = m.ids.slice(m.head); m.head = 0; }
    const from = Math.max(first, m.done);
    if (m.ids.length > m.head && m.ids[m.ids.length - 1] === from) m.ids.pop();
    for (let id = from; id <= last; id++) if (matches(id - first, query)) m.ids.push(id);
    m.done = last;
    st.match = m;
    return m;
  }

  function rowIndex() {
    const ring = st.telegrams;
    memoIdx = -1;
    const { text, query } = queryNow();
    const key = `${st.area}|${text}|${query.sig}`;
    if (st.costly && st.costly !== key) st.costly = null;
    const costly = st.costly === key;
    if (costly !== st.costlyShown) { st.costlyShown = costly; st.search?.setError(costly ? t('Suche zu aufwendig – bitte den Ausdruck vereinfachen') : null); }
    const f = !query.empty && !costly;
    st.filtering = f;
    const sort = sortNow();
    let n = ring.length;
    if (!f) st.match = null;
    if (!sort || sort.key === 'id') st.order = createLiveOrder();
    const hide = isBus();
    if (!n) { if (hide) visList(); return { n: 0, at: () => 0 }; }
    const first = ring.at(0).id;
    const vis = hide ? visList() : null;
    if (f && query.terms.some((x) => x.kind === 'regex' && x.re)) startBudget(); else deadline = Infinity;
    try {
      if (sort && sort.key !== 'id') {
        const o = st.order.update({
          sig: `${st.area}|${st.namesVer}|${text}|${query.sig}|${f}|${hide}|${sort.key}|${sort.dir}`, first, last: ring.at(n - 1).id, dir: sort.dir, cmp: (a, b) => COLLATOR.compare(a, b),
          accept: f || hide ? (id) => matches(id - first, f ? query : null) : () => true, recheckLast: isBus(),
          keyOf: (id) => String(cellsOnce(id - first)[sort.key] ?? '').toLocaleLowerCase(locale()),
        });
        return { n: o.n, at: (i) => o.id(i) - first };
      }
      let at = (i) => i;
      if (f) {
        const m = matchList(query, text);
        n = m.ids.length - m.head;
        at = (i) => m.ids[m.head + i] - first;
      } else if (vis) {
        n = vis.ids.length - vis.head;
        at = (i) => vis.ids[vis.head + i] - first;
      }
      if (sort?.key === 'id' && sort.dir < 0) { const base = at; return { n, at: (i) => base(n - 1 - i) }; }
      return { n, at };
    } catch (e) {
      if (e !== SEARCH_ABORT) throw e;
      st.costly = key;
      st.match = null;
      st.order = createLiveOrder();
      return rowIndex();
    }
  }

  const idAt = (rows, i) => st.telegrams.at(rows.at(i)).id;
  function newerRows(rows, id) {
    let lo = 0, hi = rows.n;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (idAt(rows, mid) > id) lo = mid + 1; else hi = mid; }
    return lo;
  }

  function windowOf(n, scrollTop, viewH, rowH) {
    if (n <= VIRTUAL_MIN) return { top: 0, count: n };
    let top = Math.max(0, Math.floor(scrollTop / rowH) - OVERSCAN);
    if (top > 0 && top % 2 === 0) top -= 1;
    const count = Math.min(n - top, Math.ceil(viewH / rowH) + 2 * OVERSCAN);
    return { top, count };
  }
  function bodyItems(rows, win, rowH) {
    const items = [];
    if (win.top > 0) items.push({ spacer: win.top * rowH });
    for (let i = win.top; i < win.top + win.count; i++) { const ix = rows.at(i); items.push({ tg: st.telegrams.at(ix), cells: cellsAt(ix), ack: isBus() ? ackRecAt(ix) : null }); }
    const rest = rows.n - win.top - win.count;
    if (rest > 0) items.push({ spacer: rest * rowH });
    return items;
  }

  const newestOnTop = () => { const s = sortNow(); return s?.key === 'id' && s.dir < 0; };
  const atListEnd = (box) => !newestOnTop() && box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
  function redrawUsbNotes() {
    const box = st.frame && isMonitorArea(st.area) && !noTab() ? q('.diag-telegrams') : null;
    if (!box) return;
    const s = st.status;
    const list = s?.running && s.connection?.usb ? usbNotes(s.connection.usb, usbUse(), { live: !!s.connected }) : [];
    const sig = list.length ? JSON.stringify(list) : '';
    const mounted = box.previousElementSibling === st.usbNotes?.element;
    if (list.length ? mounted && sig === st.usbNotesSig : !mounted) return;
    const end = atListEnd(box);
    st.usbNotesSig = sig;
    if (list.length) {
      st.usbNotes ??= createNotes();
      st.usbNotes.set(list);
      if (!mounted) box.before(st.usbNotes.element);
    } else st.usbNotes.element.remove();
    if (end) box.scrollTop = box.scrollHeight;
  }
  function redrawBar() {
    if (!st.host?.isConnected) return;
    const running = !!st.status?.running;
    const noConnection = !!st.status && !st.status.target;
    st.toggle.update({ running, disabled: noConnection, title: noConnection ? t(ERROR_TEXT.none) : '' });
    q('[data-action="clear"]').disabled = !st.telegrams.length;
    st.connSel?.setLocked?.(running && isMonitorArea(st.area));
    const exp = q('[data-action="export"]');
    if (exp) exp.disabled = !st.telegrams.length;
    redrawCount();
  }

  function redrawCount() {
    const out = q('.diag-count');
    if (!out) return;
    const all = st.telegrams.length;
    const v = isBus() && all ? visList() : null;
    const buffer = v ? v.ids.length - v.head : all;
    const n = Math.max(st.status?.received ?? all, all) - (v?.hidden ?? 0);
    const hits = buffer && st.hits != null ? st.hits : null;
    const over = n > buffer;
    if (hits != null) {
      const shown = hits, filtered = buffer - hits;
      out.textContent = over
        ? t('Nachrichtenzähler: {n} ({buffer} im Puffer, {shown} angezeigt, {filtered} gefiltert)', { n, buffer, shown, filtered })
        : t('Nachrichtenzähler: {n} ({shown} angezeigt, {filtered} gefiltert)', { n, shown, filtered });
    } else {
      out.textContent = over ? t('Nachrichtenzähler: {n} ({buffer} im Puffer)', { n, buffer }) : t('Nachrichtenzähler: {n}', { n });
    }
  }

  function recvText(r) {
    if (!st.status?.running) return '';
    const n = gaOf(r.ga);
    const tg = n === null ? null : st.recv.get(n);
    return tg ? telegramValue(tg, r.dpt, dptValues(r.dpt), uiLang()).text : '';
  }
  const sendOff = (r) => st.busy || !st.status?.connected || gaOf(r.ga) === null;
  function redrawSend() {
    if (!st.host?.isConnected || !q('.diag-sendlist')) return;
    const listed = gaListItems().length;
    for (const r of st.sendRows ?? []) {
      syncGaStyle(r);
      r.gaInput?.setDropDisabled(!listed);
      const off = sendOff(r);
      r.write.disabled = off || !!r.pending;
      r.read.disabled = off;
      r.drop.disabled = off;
      for (const b of r.bits.querySelectorAll('button')) b.disabled = off;
      for (const b of r.dim?.keys.querySelectorAll('button') ?? []) b.disabled = !st.status?.connected;
      const text = recvText(r);
      if (r.recv.value !== text) r.recv.value = text;
    }
    updateGaColors();
  }

  function redrawTable(mode = 'rebuild') {
    const box = q('.diag-telegrams');
    if (!box) return;
    if (document.querySelector('.col-menu')) {
      if (!st.redrawLater) {
        st.redrawLater = true;
        const wait = () => { if (document.querySelector('.col-menu')) requestAnimationFrame(wait); else { st.redrawLater = false; redrawTable(); } };
        requestAnimationFrame(wait);
      }
      return;
    }
    if (mode === 'scroll' && !st.rows) mode = 'live';
    if (mode !== 'scroll') st.rows = rowIndex();
    const rows = st.rows;
    const n = rows.n;
    if (mode !== 'scroll') { st.hits = st.filtering ? n : null; redrawCount(); }
    const rowH = st.rowH ?? ROW_H;
    const headH = st.headH ?? HEAD_H;
    const viewH = box.clientHeight || VIEW_H;
    const newestTop = newestOnTop();
    const atEnd = atListEnd(box);
    const { scrollLeft } = box;
    let scrollTop = box.scrollTop;
    if (newestTop && mode === 'live' && st.topId != null && scrollTop > 4) scrollTop += newerRows(rows, st.topId) * rowH;
    else if (newestTop && mode !== 'scroll' && scrollTop <= 4) scrollTop = 0;
    if (mode !== 'scroll') st.topId = n ? idAt(rows, 0) : null;
    const win = windowOf(n, atEnd ? Math.max(0, headH + n * rowH - viewH) : scrollTop, viewH, rowH);
    const items = bodyItems(rows, win, rowH);
    st.win = win;
    if (mode !== 'rebuild' && n > 0 && st.shown > 0 && st.table && box.contains(st.table.table)) {
      st.table.setItems(items);
    } else {
      st.table?.destroy();
      st.table = null;
      box.replaceChildren();
      st.table = createColumnTable(box, {
        storeKey: storeKey(), cls: 'data-table project-devices-table diag-table', columns: columnsNow(), items, lead: true, fitCells: true, presorted: true, scope: colScope,
        search: st.filtering ? { query: queryNow().query, fields: monitorSearchColumns() } : null,
        value: () => '',
        defaultSort: DEFAULT_SORT, onChange: () => redrawTable(),
        row: (r) => {
          const bad = isBus() && (r.tg.ack === 'nak' || r.tg.ack === 'busy' || r.ack?.ack === 'nak' || r.ack?.ack === 'busy' || r.tg.fcsOk === false || r.tg.lengthOk === false || Object.values(r.tg.status ?? {}).some((v) => v === true));
          const tr = el('tr', `${isMarked(r.tg.id) ? 'selected ' : ''}diag-${r.tg.dir}${bad ? ' diag-bad' : ''}${r.tg.secure ? ' diag-secure' : ''}`.trim(), { 'data-telegram': String(r.tg.id) });
          const lead = r.tg.event ? el('span', '', { 'aria-hidden': 'true' }) : el('span', `mdi mdi-${r.tg.dir === 'out' ? 'arrow-left-bold-outline' : 'arrow-right-bold-outline'}`, { 'aria-hidden': 'true' });
          return { tr, cells: r.cells, lead };
        },
      });
      if (!n) {
        box.append(el('p', 'diag-empty', { text: blockedText() || (st.telegrams.length ? t('Kein Telegramm passt zur Suche.') : isBus() ? (st.status?.running ? t('Noch keine Rahmen empfangen.') : t('Der Busmonitor ist angehalten – „Start“ verbindet über die gewählte Verbindung.'))
          : st.status?.running ? t('Noch keine Telegramme empfangen.')
            : t('Mitlesen ist angehalten – „Start“ verbindet über die gewählte Verbindung.')) }));
      }
    }
    st.shown = n;
    st.selection?.sync();
    if (mode !== 'scroll' || atEnd) {
      box.scrollLeft = scrollLeft;
      box.scrollTop = atEnd ? box.scrollHeight : scrollTop;
    }
    if (mode !== 'scroll') {
      const rowRect = box.querySelector('tbody tr[data-telegram]')?.getBoundingClientRect().height;
      const headRect = box.querySelector('thead')?.getBoundingClientRect().height;
      if (rowRect > 0 && headRect > 0 && (rowRect !== st.rowH || headRect !== st.headH)) {
        st.rowH = rowRect;
        st.headH = headRect;
        if (n > VIRTUAL_MIN) redrawTable('scroll');
      }
    }
  }

  function rowOfId(id) {
    if (id === null || id === undefined || !st.rows) return -1;
    const ix = indexOfId(id);
    if (ix < 0 || st.telegrams.at(ix)?.id !== id) return -1;
    for (let i = 0; i < st.rows.n; i++) if (st.rows.at(i) === ix) return i;
    return -1;
  }
  const selectedRow = () => rowOfId(st.sel);

  const isMarked = (id) => (st.marks ? st.marks.has(id) : id === st.sel);
  function shownIds() {
    const out = [];
    const n = st.rows?.n ?? 0;
    for (let i = 0; i < n; i++) { const id = st.telegrams.at(st.rows.at(i))?.id; if (id !== undefined) out.push(id); }
    return out;
  }
  function selectionChanged({ ids, active, anchor, source }) {
    if (st.muteSel) return;
    if (active !== null) st.sel = active;
    st.anchor = anchor;
    st.marks = source === 'context' && ids.length === 1 ? null : new Set(ids);
    clearTimeout(st.navTimer);
    st.navTimer = 0;
    if (st.navSoon) st.navTimer = setTimeout(() => { st.navTimer = 0; ctx.renderProps?.(); }, NAV_IDLE_MS);
    else ctx.renderProps?.();
  }
  function plainChosen(id) {
    st.marks = null;
    const tg = st.telegrams.at(indexOfId(id));
    if (tg?.id === id && tg.group && !isBus()) takeGa(gaAddressText(tg.dst, st.names.style));
  }
  function rowMenu(id, e) {
    const tg = st.telegrams.at(indexOfId(id));
    if (tg?.id !== id || !tg.group || isBus()) return;
    e.preventDefault();
    st.rowMenu ??= createContextMenu();
    st.rowMenu.open([{ action: 'take-ga', icon: 'arrow-down-bold-outline', label: t('Ins Sendefeld übernehmen'), gesture: 'click' }], e.clientX, e.clientY,
      (a) => { if (a === 'take-ga') takeGa(gaAddressText(tg.dst, st.names.style)); }, { target: e.target });
  }
  function resetSelection() {
    st.muteSel = true;
    try { st.selection?.clear(); } finally { st.muteSel = false; }
    st.sel = null; st.marks = null; st.anchor = null;
  }
  function createSelection(box) {
    st.selection?.destroy();
    st.selection = createTableSelection(box, { attr: 'data-telegram', parseId: Number, order: shownIds, keys: false, onChange: selectionChanged, onActivate: (id) => plainChosen(id), onContextMenu: rowMenu });
    const ids = st.marks ? [...st.marks] : st.sel !== null ? [st.sel] : [];
    st.muteSel = true;
    try { st.selection.set({ ids, anchor: st.anchor, active: ids.length ? st.sel : null }); } finally { st.muteSel = false; }
    box.addEventListener('click', (e) => { if (e.target?.closest?.('tr[data-telegram]')) box.focus({ preventScroll: true }); });
  }

  function onTableKey(e) {
    const box = e.currentTarget;
    if (e.defaultPrevented || inField(e.target) || !st.rows || !st.selection) return;
    const rowH = st.rowH ?? ROW_H;
    const headH = st.headH ?? HEAD_H;
    const viewH = box.clientHeight || VIEW_H;
    if (isSelectAll(e)) { e.preventDefault(); st.navSoon = false; st.selection.selectAll(); return; }
    const to = monitorNavIndex(e, selectedRow(), st.rows.n, pageRows(viewH, headH, rowH), true);
    if (to === null) return;
    e.preventDefault();
    const tgt = st.telegrams.at(st.rows.at(to));
    if (!tgt) return;
    st.navSoon = e.repeat;
    st.selection.moveTo(tgt.id, { shift: e.shiftKey });
    st.navSoon = false;
    const top = scrollTopFor(to, box.scrollTop, viewH, rowH, headH);
    if (top !== box.scrollTop) box.scrollTop = top;
    if (st.rows.n > VIRTUAL_MIN) redrawTable('scroll');
    if (box.scrollTop !== top) box.scrollTop = top;
    if (!e.shiftKey) plainChosen(tgt.id);
  }

  function exportIndexes() {
    const out = [];
    const n = st.rows?.n ?? 0;
    for (let i = 0; i < n; i++) {
      const ix = st.rows.at(i);
      if (!st.marks?.size || st.marks.has(st.telegrams.at(ix)?.id)) out.push(ix);
    }
    return out;
  }
  function etsTelegrams(ixs) {
    const out = [];
    for (const ix of ixs) { out.push(st.telegrams.at(ix)); const a = isBus() ? ackRecAt(ix) : null; if (a) out.push(a); }
    return out;
  }
  function exportAs(kind) {
    if (!st.rows) return;
    const ixs = exportIndexes();
    const mode = isBus() ? 'bus' : 'group';
    let blob;
    let name;
    if (kind === 'ets') {
      const connectionName = st.status?.connection?.name || '';
      const { startedAt, stoppedAt, host, link } = st.status ?? {};
      blob = new Blob([toEtsXml({ telegrams: etsTelegrams(ixs), connectionName, mode, start: startedAt, stop: stoppedAt, host, link })], { type: 'application/xml;charset=utf-8' });
      name = exportFileName(mode, 'xml');
    } else {
      const cs = columnState(storeKey(), columnsNow(), DEFAULT_SORT);
      const byKey = new Map(columnsNow().map((c) => [c.key, c]));
      const columns = cs.order.filter((k) => !cs.hidden.has(k) && byKey.has(k)).map((k) => byKey.get(k));
      blob = new Blob([toCsv(columns, ixs.map((ix) => cellsAt(ix)))], { type: 'text/csv;charset=utf-8' });
      name = exportFileName(mode, 'csv');
    }
    saveBlob(blob, name);
  }

  function onScroll() {
    if (st.scrollFrame) return;
    st.scrollFrame = requestAnimationFrame(() => {
      st.scrollFrame = 0;
      const box = q('.diag-telegrams');
      const win = st.win;
      if (!box || !win || !st.rows || st.rows.n <= VIRTUAL_MIN) return;
      const rowH = st.rowH ?? ROW_H;
      const first = Math.floor(box.scrollTop / rowH);
      const last = Math.ceil((box.scrollTop + (box.clientHeight || VIEW_H)) / rowH);
      const end = win.top + win.count;
      if ((first < win.top + WINDOW_MARGIN && win.top > 0) || (last > end - WINDOW_MARGIN && end < st.rows.n)) redrawTable('scroll');
    });
  }

  const listKnown = () => !ctx.monitorProjectsLoaded || !!ctx.monitorProjectsLoaded('');
  const isGone = (id) => !!id && !!ctx.monitorProjectsLoaded?.(id) && !projects().some((p) => p.id === id);
  function dropGone() {
    if (destroyed) return false;
    let any = false;
    const next = projects()[0]?.id ?? '';
    for (const k of Object.keys(st.tabProject)) if (isGone(st.tabProject[k])) { st.tabProject[k] = next; any = true; }
    if (any) saveTabProjects();
    if (isGone(st.choice)) { st.choice = next; any = true; }
    if (any) st.projectChosen = true;
    if (!st.locked && isGone(st.project)) { st.projectChosen = true; useProject(next); any = true; }
    return any;
  }
  function redrawProjects() {
    const btn = q(`#${idOf("diag-project")}`);
    if (!btn || !st.host?.isConnected) return;
    dropGone();
    const list = projects();
    const open = (id) => list.some((p) => p.id === id);
    const gone = !st.locked && !!st.project && !open(st.project) && (st.openIds ?? []).includes(st.project);
    const want = gone ? (list[0]?.id ?? '') : inProject || st.locked ? null : defaultProject();
    if (want !== null && want !== st.project) {
      if (gone) st.projectChosen = true;
      else if (want && st.projectChosen && st.project === '') st.projectChosen = false;
      useProject(want, { auto: !gone });
      if (listKnown()) st.openIds = list.map((p) => p.id);
      redrawProjects();
      return;
    }
    if (listKnown()) st.openIds = list.map((p) => p.id);
    const cur = projectChoices().find((c) => c.id === (st.project ?? '')) ?? projectChoices()[0];
    btn.querySelector('.diag-project-icon').className = `mdi mdi-${cur.icon} diag-project-icon`;
    btn.querySelector('.diag-project-label').textContent = cur.name;
    btn.disabled = !list.length && !foreignBound();
    btn.title = list.length ? t('Projekt für Namen und Datentypen der Diagnose') : t('Kein Projekt geöffnet');
  }
  function syncProjects() {
    split?.view?.syncProjects();
    dropGone();
    if (!st.host?.isConnected) { const want = defaultProject(); const id = want !== null ? want : st.project; if (id !== undefined) lastValues.report(id); }
    redrawProjects();
  }

  const dptValues = (id) => (st.projectDpts ?? []).find((d) => d.id === id)?.values ?? null;

  function renderDptSelect(r) {
    if (!r) { for (const x of allSendRows()) renderDptSelect(x); return; }
    const sel = r.dptSel;
    if (!sel) return;
    const g = gaEntry(r);
    const bitsById = new Map((st.projectDpts ?? []).map((d) => [d.id, d.bits]));
    const bits = g && !(r.pending && st.gaLenWait) ? gaSizeBits(st.gaLen?.[g.id], g.dpt, bitsById) : null;
    const choices = dptChoices(st.projectDpts).filter((c) => dptFitsBits(c.id, bits, bitsById));
    if (!choices.some((c) => c.id === r.dpt)) r.dpt = choices.find((c) => c.id === DEFAULT_DPT)?.id ?? choices[0]?.id ?? DEFAULT_DPT;
    r.dptLabels = new Map(choices.map((c) => [c.id, c.label]));
    sel.setOptions(choices.map((c) => ({ value: c.id, label: c.label })));
    sel.value = r.dpt;
    r.dptInput?.update({ dpt: r.dpt, values: dptValues(r.dpt) });
    holdValue(r);
    layoutSend(r);
  }
  function layoutSend(r) {
    const kind = r.dim?.update(r.dpt) ?? null;
    r.node?.classList.toggle('is-dim', !!kind);
    layoutDirect(r, kind);
    if (r.dptSel) r.dptSel.title = r.dptLabels?.get(r.dpt) ?? '';
    const chars = dptValueChars(r.dpt, dptValues(r.dpt));
    if (chars === null) r.node?.style.removeProperty('--diag-value-w'); else r.node?.style.setProperty('--diag-value-w', `calc(${chars}ch + 16px)`);
  }

  function layoutDirect(r, dim) {
    const values = dptValues(r.dpt);
    const texts = [0, 1].map((n) => (values ?? []).find((x) => Number(x.value) === n)?.text || String(n));
    let list = dim ? null : directValues(r.dpt, texts, values, { codable: dptCodable(r.dpt) });
    if (list?.some((v) => v.hold)) list = null;
    const bit = list?.length === 2 && list[0].raw === 0 && list[1].raw === 1;
    r.direct = list && !bit ? list : null;
    r.node?.classList.toggle('is-bit', !!bit);
    r.sendBtn?.classList.toggle('diag-split', !!r.direct);
    if (r.drop) r.drop.hidden = !r.direct;
    if (!r.bits) return;
    const sig = bit ? list.map((v) => v.label).join('') : '';
    if (r.bitsSig === sig) return;
    r.bitsSig = sig;
    const off = sendOff(r);
    r.bits.replaceChildren(...(bit ? list.map((v) => {
      const b = el('button', 'msg-btn', { type: 'button', 'data-raw': String(v.raw), title: t('Senden: {wert}', { wert: v.label }), text: v.label });
      b.disabled = off;
      b.addEventListener('click', () => sendDirect(r, v));
      return b;
    }) : []));
  }

  function redraw(mode = 'rebuild') {
    if (noTab()) return;
    if (isScan()) { redrawProjects(); scanView().rerender(); return; }
    redrawProjects();
    redrawBar();
    redrawUsbNotes();
    redrawTable(mode);
    redrawSend();
  }

  const foreignBound = () => (st.locked && st.project && !projects().some((p) => p.id === st.project) ? { id: st.project, name: st.projectName || st.project } : null);
  function projectChoices() {
    const list = projects();
    const extra = foreignBound();
    return [{ id: '', icon: NO_PROJECT_ICON, name: list.length ? t('Kein Projekt (Rohdaten)') : t('Kein Projekt geöffnet (Rohdaten)') },
      ...list.map((p) => ({ id: p.id, icon: PROJECT_ICON, name: p.name })), ...(extra ? [{ id: extra.id, icon: PROJECT_ICON, name: extra.name }] : [])];
  }
  function projectButton() {
    st.prjMenu?.destroy();
    st.prjMenu = createToolMenu();
    const prj = el('button', 'tool-btn diag-project', { type: 'button', id: idOf('diag-project'), title: t('Projekt für Namen und Datentypen der Diagnose'),
      'aria-label': t('Projekt'), 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-fit-last': '' },
    el('span', 'mdi diag-project-icon', { 'aria-hidden': 'true' }), el('span', 'diag-project-label tool-btn-text'),
    el('span', 'mdi mdi-chevron-down diag-project-chevron', { 'aria-hidden': 'true' }));
    prj.addEventListener('click', (e) => {
      if (st.prjMenu.isOpen(prj)) { st.prjMenu.close(); return; }
      used();
      const items = projectChoices().map((c) => ({ kind: `p:${c.id}`, label: c.name, icon: c.icon }));
      st.prjMenu.open({ items, anchor: prj, owner: prj, selected: `p:${st.project ?? ''}`, check: true, cls: 'tool-menu-split connection-menu',
        minWidth: prj.getBoundingClientRect().width, focus: e.detail === 0,
        onPick: (kind) => { st.projectChosen = true; pickProject(kind.slice(2)); } });
    });
    return prj;
  }
  function splitTools() {
    if (split.tools?.isConnected) return split.tools;
    split.tools?.remove();
    split.button?.destroy();
    split.button = createSplitButton({ on: split.on, dir: split.dir, titles: { h: t('Unten einen zweiten Bereich mit eigener Reiterleiste zeigen'), v: t('Rechts einen zweiten Bereich mit eigener Reiterleiste zeigen') },
      onToggle: () => setSplit(!split.on), onPick: (mode) => (mode === 'off' ? setSplit(false) : setSplit(true, mode)) });
    split.tools = el('span', 'diag-split-tools', { id: 'diag-split-tools', hidden: true }, split.button.element);
    const bar = document.querySelector('.shell-toolbar');
    const conn = bar?.querySelector('#connection-tools');
    if (conn) conn.before(split.tools); else bar?.append(split.tools);
    return split.tools;
  }
  function showTools(on) {
    if (!shellTools || (!on && !split.tools)) return;
    splitTools().hidden = !on;
  }

  function buildTools() {
    const btn = (action, icon, text, title) => el('button', 'tool-btn', { type: 'button', 'data-action': action, ...(title && { title }) }, el('span', `mdi mdi-${icon}`), el('span', 'tool-btn-text', { text }));
    st.toggle = createRunToggle({ action: 'toggle', startText: t('Start'), stopText: t('Stopp'), onStart: start, onStop: stop,
      startTitle: isBus() ? t('Busmonitor starten') : t('Mitlesen starten'), stopTitle: isBus() ? t('Busmonitor beenden') : t('Mitlesen beenden') });
    const clr = btn('clear', 'delete-outline', t('Leeren'), t('Alle Telegramme aus der Liste entfernen'));
    st.toggle.element.dataset.fitPrio = '2';
    clr.dataset.fitPrio = '1';
    clr.addEventListener('click', clear);
    const exp = el('button', 'tool-btn tool-btn-menu', { type: 'button', 'data-action': 'export', 'aria-haspopup': 'menu', 'aria-expanded': 'false', title: t('Markierte Telegramme exportieren, ohne Markierung alle angezeigten') },
      el('span', 'mdi mdi-file-export-outline'), el('span', 'tool-btn-text', { text: t('Export') }), el('span', 'mdi mdi-chevron-down tool-btn-menu-chevron', { 'aria-hidden': 'true' }));
    exp.disabled = !st.telegrams.length;
    exp.addEventListener('click', (e) => {
      if (exportMenu.isOpen(exp)) { exportMenu.close(); return; }
      exportMenu.open({ items: [{ kind: 'csv', label: t('CSV'), icon: 'file-delimited-outline' }, { kind: 'ets', label: t('ETS6-XML'), icon: 'file-code-outline' }],
        anchor: exp, owner: exp, focus: e.detail === 0, onPick: exportAs });
    });
    const search = el('div', 'search-box', {}, el('input', '', { type: 'text', id: idOf('diag-filter'), placeholder: t('Suchen'), spellcheck: 'false', ...NO_AUTOFILL }));
    st.search?.destroy();
    st.costlyShown = false;
    st.search = createSearchBox(search, { theme: 'diagnose', themeFields: [...BUS_FIELDS, ...GROUP_FIELDS.filter((g) => !BUS_FIELDS.some((b) => b.key === g.key))], value: st.filter, fields: fieldsNow(), gaStyle: st.names.style, onChange: (v, query) => {
      st.filter = v;
      if (query) st.compiled = { text: normText(), area: st.area, style: st.names.style, query };
      clearTimeout(st.filterTimer);
      if (st.telegrams.length > 20000) st.filterTimer = setTimeout(() => redrawTable(), 200); else redrawTable();
    } });
    st.connSel?.destroy();
    const connHost = el('span', 'diag-conn-host', { 'data-fit-conn': '' });
    st.connSel = createMonitorConnectionSelect(connHost, {
      mode: isBus() ? 'busmon' : 'group', id: st.tab, getState: async () => {
        const s = await diagState();
        if (!pane && !inProject) offerBackboneKey(s);
        return s;
      },
      setConnection: (key) => core.setConnection(st.tab, key, st.project ?? ''),
      onError: (msg) => failNow(msg), shown: () => shown(), usbContext: usbUse, onAddress: ctx.interfaceAddressFor?.(() => st.project) ?? null,
      onManage: () => { ctx.settingsArea = 'connections'; if (location.hash === '#/settings/connections') ctx.route(); else location.hash = '#/settings/connections'; },
    });
    st.connSel.setLocked(!!st.status?.running);
    return [projectButton(), st.toggle.element, clr, exp,
      el('span', 'spacer'), search, connHost];
  }

  function scanConnectionTools() {
    st.connSel?.destroy();
    const id = st.area === 'device' ? 'device' : st.area === 'progmode' ? 'progmode' : 'linescan';
    const view = scanView();
    const connHost = el('span', 'diag-conn-host', { 'data-fit-conn': '' });
    st.connSel = createMonitorConnectionSelect(connHost, {
      mode: id, getState: async () => {
        const s = await diagState();
        offerBackboneKey(s);
        return s;
      },
      setConnection: async (key) => {
        const own = ctx.config.api.diagnostics;
        const r = await (id === 'device' ? own.device : id === 'progmode' ? own.progmode : own.lineScan).setConnection(...(st.project ? [key, st.project] : [key]));
        view.refreshTarget();
        return r;
      },
      onError: (msg) => failNow(msg), shown: () => shown(), usbContext: usbUse, onAddress: ctx.interfaceAddressFor?.(() => st.project) ?? null,
      onManage: () => { ctx.settingsArea = 'connections'; if (location.hash === '#/settings/connections') ctx.route(); else location.hash = '#/settings/connections'; },
    });
    return [connHost];
  }

  const gaListItems = () => suggestItems({ gas: st.names.gas, recent: recentGas(st.project) });
  function openGaList(r) {
    if (!r.gaPick) return;
    const items = gaListItems();
    if (!items.length) return;
    const split = items.some((x) => x.separator);
    let recent = true;
    const options = [];
    for (const x of items) {
      if (x.separator) { recent = false; continue; }
      const addr = gaAddressText(x.ga, st.names.style);
      options.push({ value: addr, label: `${addr} ${st.names.gas.get(x.ga)?.name ?? ''}`.trim(), ...(split && { group: recent ? t('Zuletzt benutzt') : t('Alle Gruppenadressen') }) });
    }
    r.gaRecent = new Set(items.filter((x) => x.recent).map((x) => gaAddressText(x.ga, st.names.style)));
    r.gaPick.setOptions(options);
    r.gaPick.open();
  }
  const gaFilter = (r) => (query) => {
    if (query.trim() === '') return (o) => r.gaRecent?.has(o.value) ?? false;
    const hit = suggestFilter(query, SUGGEST_GA_FIELDS, st.names.style);
    return (o) => hit((k) => (k === 'ga' ? o.value : st.names.gas.get(parseGroupAddress(o.value))?.name || undefined));
  };
  const submitGa = (r) => (query) => {
    const n = gaOf(query);
    if (n === null) return false;
    takeGa(gaAddressText(n, st.project ? st.names.style : 'ThreeLevel'), r);
    return true;
  };
  function makeGaField(r, style, text) {
    r.gaPick?.destroy();
    const ga = createGaInput({ style, value: text, onInput: (v) => onGaInput(r, v), drop: { title: t('Liste öffnen'), onClick: () => { if (r.gaPick.isOpen()) r.gaPick.close(); else openGaList(r); } },
      gaDrop: { resolve: (id) => { for (const [n, x] of st.names.gas) if (x.id === id) return n; return null; }, onDrop: (n) => takeGa(gaAddressText(n, style), r) } });
    r.gaInput = ga;
    r.gaStyle = style;
    setTip(ga.element, () => (r.gaPick?.isOpen() ? null : gaEntry(r)?.name?.trim() || null), { at: 'element' });
    r.ga = ga.getValue();
    ga.element.id = `diag-ga-${r.id}`;
    ga.element.classList.add('diag-ga');
    ga.element.setAttribute('aria-labelledby', idOf('diag-head-ga'));
    r.gaPick = createUiSelect(null, { anchor: ga.element, attrs: { 'aria-label': t('Gruppenadresse') }, filter: gaFilter(r), popCls: 'diag-ga-pop', popMinWidth: 280,
      onSubmit: submitGa(r), emptyText: (q) => (q.trim() === '' ? t('Suchbegriff eingeben') : t('Keine Treffer')), onChange: (addr) => takeGa(addr, r), onRefocus: () => ga.focusEdge(),
      onOpen: () => ga.setDropOpen(true), onClose: () => ga.setDropOpen(false) });
    ga.setDropDisabled(!gaListItems().length);
    ga.element.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' && !e.defaultPrevented && !r.gaPick.isOpen()) { e.preventDefault(); openGaList(r); } });
    return ga.element;
  }
  function syncGaStyle(r) {
    const style = st.project ? st.names.style : 'ThreeLevel';
    const field = r.gaInput?.element;
    if (!field || r.gaStyle === style) return;
    const n = parseGroupAddress(r.ga);
    field.replaceWith(makeGaField(r, style, n !== null ? gaAddressText(n, style) : ''));
    r.gaKey = gaEntry(r)?.id ?? '';
    renderDptSelect(r);
  }

  const iconButton = (action, icon, title) => el('button', 'msg-btn diag-icon-btn', { type: 'button', 'data-action': action, title, 'aria-label': title }, el('span', `mdi ${icon}`, { 'aria-hidden': 'true' }));
  const ensureSendRows = () => (st.sendRows ??= [newSendRow()]);
  function newSendRow() {
    const r = { id: ++rowSeq.n, ga: '', dpt: DEFAULT_DPT, gaKey: '', gaRecent: null, gaStyle: null, gaInput: null, gaPick: null, dimGa: 0 };
    const ga = makeGaField(r, st.project ? st.names.style : 'ThreeLevel', '');
    r.dptSel = uiSelect('tool-select diag-dpt', { id: `diag-dpt-${r.id}`, 'aria-labelledby': idOf('diag-head-dpt') });
    r.dptSel.addEventListener('change', () => { releaseHeld(r); r.dpt = r.dptSel.value; r.dptInput?.update({ dpt: r.dpt, values: dptValues(r.dpt) }); layoutSend(r); redrawSend(); });
    r.dptInput = createDptInput({ dpt: r.dpt, values: dptValues(r.dpt), onEnter: () => send('write', r), unitInside: true });
    r.dim = createDimKeys({ dpt: r.dpt, id: `diag-${r.id}`, press: (raw) => dimPress(raw, r), release: (raw) => dimSend(raw, r.dimGa, r.dimOp) });
    for (const ev of ['input', 'change', 'pointerdown', 'keydown']) r.dptInput.element.addEventListener(ev, (e) => { if (!r.restoring && !(ev === 'keydown' && (e.key === 'Enter' || e.key === 'Tab'))) releaseHeld(r); });
    r.write = iconButton('write', 'mdi-transfer-right', t('Senden (Enter): GroupValue_Write mit dem Wert'));
    r.write.addEventListener('click', () => send('write', r));
    r.read = iconButton('read', 'mdi-eye-outline', t('Lesen: GroupValue_Read an die Gruppenadresse'));
    r.read.addEventListener('click', () => send('read', r));
    r.recv = el('input', 'dpt-field diag-recv', { type: 'text', readonly: true, 'aria-labelledby': idOf('diag-head-recv'), title: t('Zuletzt empfangener Wert dieser Gruppenadresse'), ...NO_AUTOFILL });
    const add = el('button', 'add-dialog-rowbtn', { type: 'button', title: t('Zeile darunter einfügen'), 'aria-label': t('Zeile darunter einfügen'), 'data-row': 'add' }, el('span', 'mdi mdi-plus', { 'aria-hidden': 'true' }));
    add.addEventListener('click', () => insertSendRow(r));
    r.remove = el('button', 'add-dialog-rowbtn', { type: 'button', title: t('Zeile entfernen'), 'aria-label': t('Zeile entfernen'), 'data-row': 'remove' }, el('span', 'mdi mdi-minus', { 'aria-hidden': 'true' }));
    r.remove.addEventListener('click', () => removeSendRow(r));
    r.bits = el('span', 'diag-direct', { 'data-send-kind': 'bit' });
    r.drop = el('button', 'msg-btn diag-drop-btn', { type: 'button', title: t('Wert direkt senden'), 'aria-label': t('Wert direkt senden'), 'aria-haspopup': 'menu', 'aria-expanded': 'false', hidden: true }, el('span', 'mdi mdi-chevron-down', { 'aria-hidden': 'true' }));
    r.drop.addEventListener('click', (e) => {
      if (directMenu.isOpen(r.drop)) { directMenu.close(); return; }
      const items = r.direct.map((v, i) => ({ kind: String(i), label: v.label, icon: 'transfer-right' }));
      directMenu.open({ items, anchor: r.sendBtn, owner: r.drop, focus: e.detail === 0, onPick: (kind) => { sendDirect(r, r.direct[Number(kind)]); } });
    });
    r.sendBtn = el('span', 'diag-sendbtn', {}, r.write, r.drop);
    r.node = el('div', `diag-sendrow${dimKind(r.dpt) ? ' is-dim' : ''}`, {},
      el('span', 'add-dialog-rowbtns', {}, add, r.remove),
      el('span', '', {}, ga), el('span', 'diag-dpt-box', {}, r.dptSel),
      el('span', 'diag-cell', {}, el('span', 'diag-value-box', { 'data-send-kind': 'plain' }, r.dptInput.element), el('span', 'diag-dim-box', { 'data-send-kind': 'dim' }, r.dim.select, r.dim.keys), r.bits, r.sendBtn),
      el('span', 'diag-cell', {}, r.recv, r.read),
      el('span'));
    r.node.addEventListener('focusin', () => { st.sendFocus = r; });
    renderDptSelect(r);
    return r;
  }
  function syncRowButtons() {
    const rows = st.sendRows ?? [];
    for (const r of rows) r.remove.style.visibility = rows.length < 2 ? 'hidden' : '';
  }
  function insertSendRow(after) {
    const rows = ensureSendRows();
    const r = newSendRow();
    rows.splice(rows.indexOf(after) + 1, 0, r);
    after.node.after(r.node);
    syncRowButtons();
    redrawSend();
    r.gaInput?.focusEdge();
  }
  function removeSendRow(r) {
    const rows = ensureSendRows();
    if (rows.length < 2) return;
    const i = rows.indexOf(r);
    if (i < 0) return;
    rows.splice(i, 1);
    if (st.sendFocus === r) st.sendFocus = null;
    r.node.remove();
    destroySendRow(r);
    syncRowButtons();
    (rows[Math.min(i, rows.length - 1)].gaInput)?.focusEdge();
  }
  function destroySendRow(r) { if (directMenu?.isOpen(r.drop)) directMenu.close(); r.dim?.destroy(); r.gaPick?.destroy(); }

  function buildSendBox() {
    const rows = ensureSendRows();
    const head = el('div', 'diag-sendrow diag-sendhead', {}, ...[['', ''], ['ga', t('Gruppenadresse')], ['dpt', t('Datenpunkttyp')], ['val', t('Senden')], ['recv', t('Empfangen')], ['', '']]
      .map(([k, text]) => el('span', '', { ...(k && { id: idOf(`diag-head-${k}`) }), text })));
    const box = el('div', 'diag-sendlist', {}, head, ...rows.map((r) => r.node));
    syncRowButtons();
    return box;
  }

  function navSplitOptions() {
    if (inProject) return {};
    const other = () => {
      const s = pane ? pane.primary.splitState() : split && { on: split.on, dir: split.dir };
      if (!s?.on || s.dir !== 'h') return null;
      const v = pane ? pane.primary : split.view;
      const f = v?.navFrame();
      return f?.element.isConnected && f.navWidth() ? f : null;
    };
    return {
      ...(pane && { key: 'view-nav-2', standard: () => pane.primary.navFrame()?.navWidth() || 0 }),
      snap: () => { const w = other()?.navWidth(); return w ? [w] : []; },
      followHint: () => !!other(),
      follow: (px, end) => { other()?.setNavWidth(px, end); },
    };
  }

  function gaFocusSpot() {
    for (const r of st.sendRows ?? []) {
      const state = r.gaInput?.saveFocus();
      if (state) return { r, state };
    }
    return null;
  }
  function restoreGaFocus(spot) { spot?.r.gaInput?.restoreFocus(spot.state); }
  function render(host, { refresh = true } = {}) {
    const gaSpot = gaFocusSpot();
    st.host = host;
    if (!pane && progmode && st.area !== 'progmode') progmode.resume();
    st.table = null;
    const prevFrame = st.frame;
    prevFrame?.destroy();
    st.tabBar?.destroy();
    st.tabBar = null;
    const hint = !!pane && isScan();
    if (hint) { st.connSel?.destroy(); st.connSel = null; }
    const frame = createViewFrame({ icon: 'stethoscope', title: t('Diagnose'), tabbed: true, ownTabs: true, nav: !inProject, navSplit: navSplitOptions(),
      cls: `diag-frame${isBus() ? ' is-busmon' : ''}${isScan() ? ' is-scan' : ''}${st.area === 'groupmonitor' || isBus() ? ' is-monitor' : ''}${st.area === 'device' ? ' is-device' : ''}${hint ? ' is-hint' : ''}`,
      selected: st.area, tools: hint || noTab() ? [] : isScan() ? [projectButton(), ...scanView().tools(), ...scanConnectionTools()] : buildTools(),
      items: inProject ? [] : AREAS.map((a) => ({ id: a.id, icon: a.icon, title: t(a.title) })), onSelect: (id) => {
        if (id === st.area) { frame.select(st.area); return; }
        used();
        const was = st.tab;
        switchArea(id);
        if (st.tab === was) { frame.select(st.area); return; }
        shownAgain();
      } });
    st.frame = frame;
    if (inProject) { frame.element.dataset.diagKey = key; projectMenu(); }
    frame.tabs.classList.toggle('is-inactive-area', !!st.inactive);
    mountTabBar();
    if (hint) frame.main.append(paneHint());
    else if (noTab()) frame.main.append(el('div', 'diag-pane-hint', {}, el('p', '', { text: t('Kein Gruppen- oder Busmonitor offen.') })));
    else if (isScan()) frame.main.append(...scanView().main());
    else frame.main.append(...(isBus() ? [] : [buildSendBox()]), el('div', 'diag-telegrams diag-scroll'), el('div', 'cat-bottom diag-bottom', {}, el('span', 'diag-count')));
    st.root = place(host, frame.element);
    restoreGaFocus(gaSpot);
    frame.restoreNavFocus(prevFrame);
    const telegrams = q('.diag-telegrams');
    telegrams?.addEventListener('scroll', onScroll, { passive: true });
    st.selection?.destroy();
    st.selection = null;
    if (telegrams) telegrams.tabIndex = isScan() ? -1 : 0;
    if (telegrams && !isScan()) {
      telegrams.addEventListener('keydown', onTableKey);
      createSelection(telegrams);
    }
    showTools(true);
    restoreOnce();
    tellLoadFailed();
    if (hint || noTab()) { core.watch(key, []); return; }
    if (isScan()) { core.watch(key, []); scanView().mount(frame.element); redrawProjects(); if (refresh && st.project) useProject(st.project, { keep: true }); return; }
    redraw();
    if (refresh && st.project && st.gasReady && !st.reloading) {
      st.reloading = true;
      useProject(st.project, { keep: true }).finally(() => { st.reloading = false; });
    }
    core.watch(key, [st.tab]);
    poll();
    if (!pane) for (const x of tabs.list()) if (x.id !== st.tab && isMonitorArea(x.area) && core.has(x.id)) core.kick(x.id, viewProject());
  }
  function projectMenu() {
    const prev = st.navList;
    st.navList = createNavList({ title: t('Diagnose'), items: AREAS.filter((a) => allowed(a.id)).map((a) => ({ id: a.id, icon: a.icon, title: t(a.title) })), selected: st.area, onSelect: (id) => {
      if (id === st.area) return;
      const was = st.tab;
      switchArea(id);
      if (st.tab === was) { st.navList.select(st.area); return; }
      shownAgain();
    } });
    inProject.menu.replaceChildren(st.navList.element);
    if (prev?.picked && st.navList.element.isConnected) st.navList.element.focus({ preventScroll: true });
  }
  function restoreOnce() {
    if (st.restoring) return;
    st.restoring = shared.restore().then((fails) => {
      if (!fails.length || destroyed) return;
      const texts = [...new Set(fails.map(({ tab, error }) => createErrorText(error, tab.area)))];
      failNow(texts.join('\n'));
      syncTabBadges();
      if (fails.some(({ tab }) => tab.id === st.tab)) redraw();
    });
  }

  function tabLabel(x) {
    const a = areaOf(x.area);
    return a.numbered && tabs.count(x.area) > 1 ? t(a.numbered, { n: x.n }) : t(a.title);
  }
  const tabRunning = (x) => (isMonitorArea(x.area) ? core.running(x.id) : x.area === 'linescan' ? scan?.state?.job?.state === 'running' : x.area === 'progmode' ? progmode?.state?.job?.state === 'running' : x.area === 'device' ? !!blink?.running() : false);
  const tabItems = () => windowTabs().map((x) => ({ id: x.id, area: x.area, icon: areaOf(x.area).icon, label: tabLabel(x), running: tabRunning(x) }));
  const addProps = () => {
    if (!isMonitorArea(st.area)) return null;
    const full = !tabs.canAdd(st.area);
    return { title: full ? t(TOO_MANY_TEXT[st.area], { max: tabs.maxOf(st.area) }) : t(ADD_TEXT[st.area]), disabled: full };
  };
  function mountTabBar() {
    st.tabBar?.destroy();
    st.tabBar = st.frame ? createDiagTabBar(st.frame.tabs, { tabs: tabItems(), active: st.tab, add: addProps(), onActivate: activateTab, onClose: (id) => { closeTab(id); },
      onAdd: () => openTab(st.area), onMove: moveTab }) : null;
  }
  function moveTab(id, targetId, before) {
    used();
    const focused = st.frame?.tabs.contains(document.activeElement);
    if (tabs.move(id, targetId, before) && focused) st.tabBar?.focusTab(id);
  }
  function tabsChanged(info) {
    if (destroyed) return;
    for (const id of info.removed ?? []) if (!tabs.get(id)) { if (st.tabProject[id] !== undefined) { delete st.tabProject[id]; saveTabProjects(); } for (const r of st.saved[id]?.sendRows ?? []) destroySendRow(r); delete st.saved[id]; delete st.savedGen[id]; }
    if (!tabs.get(st.tab)) {
      const i = info.index ?? (info.before ?? []).findIndex((x) => x.id === st.tab);
      const next = inProject ? visibleNeighbour(Math.max(0, i)) : vt.neighbour(Math.max(0, i), st.area);
      if (next) {
        const gone = st.tab;
        switchTab(next.id);
        for (const r of st.saved[gone]?.sendRows ?? []) destroySendRow(r);
        delete st.saved[gone];
        if (st.host) { if (hiddenInProject()) st.dirty = true; else shownAgain({ focusTab: st.closing }); }
        return;
      }
      if (inProject && st.tab !== null) {
        st.tab = null;
        st.area = 'groupmonitor';
        if (st.host) { if (hiddenInProject()) st.dirty = true; else render(st.host); }
        return;
      }
    }
    if (st.host && st.frame) { if (hiddenInProject()) st.dirty = true; else mountTabBar(); }
  }
  function hiddenInProject() { return !!inProject && !shown(); }
  function visibleNeighbour(i) {
    const list = tabs.list();
    const near = vt.neighbour(i, st.area);
    const hit = (near && allowed(near.area) ? near : null) ?? list.slice(i).find((x) => allowed(x.area)) ?? list.slice(0, i).reverse().find((x) => allowed(x.area));
    if (hit) return hit;
    const tab = tabs.add('groupmonitor');
    if (tab) ensureTab(tab);
    return tab;
  }
  function syncTabBadges() {
    const nav = st.tabBar?.element;
    if (!nav) return;
    for (const x of tabs.list()) {
      const b = nav.querySelector(`[data-tab="${x.id}"] .diag-tab-running`);
      if (!b) continue;
      const text = tabRunning(x) ? t('läuft') : '';
      if (b.textContent !== text) { b.textContent = text; b.title = text ? t('Läuft') : ''; }
    }
    split?.view?.syncTabBadges();
  }
  function shownAgain({ focusTab = false } = {}) {
    const active = isActive() && !inProject && shown();
    if (active) ctx.renderDiagnosticsContext?.();
    if (st.host) render(st.host);
    pane?.changed?.();
    if (active) {
      ctx.renderProps?.();
      const addr = pane && isScan() ? pane.primary : null;
      ctx.navigateArea?.('diagnostics', diagKeyOf((addr ?? self).state.area), (addr ?? self).routeParam() || undefined);
    }
    if (focusTab) st.tabBar?.focusActive();
  }
  function activateTab(id) {
    used();
    if (!tabs.get(id) || id === st.tab) return;
    switchTab(id);
    shownAgain({ focusTab: true });
  }
  function openTab(area) {
    used();
    const tab = vt.open(area);
    if (!tab) { failNow(t(TOO_MANY_TEXT[area] ?? TOO_MANY_TEXT.groupmonitor, { max: tabs.maxOf(area) })); return null; }
    ensureTab(tab);
    switchTab(tab.id);
    shownAgain({ focusTab: true });
    return tab;
  }
  async function closeTab(id) {
    const tab = tabs.get(id);
    if (!tab || tabs.count(tab.area) < 2 || st.closingIds?.has(id)) return false;
    (st.closingIds ??= new Set()).add(id);
    try {
      if (isMonitorArea(tab.area)) await core.remove(id);
      else if (tab.area === 'linescan') { if (scan?.state?.job?.state === 'running') await scan.stop?.(); }
      else if (tab.area === 'progmode') { if (progmode?.state?.job?.state === 'running') await progmode.stop(); }
      else if (tab.area === 'device') blink?.leave();
    } catch (e) {
      failNow(t('Der Reiter „{name}“ bleibt offen: {error}', { name: tabLabel(tab), error: e?.message ?? String(e) }));
      return false;
    } finally { st.closingIds.delete(id); }
    if (destroyed || !tabs.get(id)) return true;
    st.closing = true;
    try { vt.close(id); } finally { st.closing = false; }
    if (st.host && st.frame) st.tabBar?.focusActive();
    return true;
  }
  function routeParam() {
    if (st.area === 'device') return page?.address() ?? '';
    const a = areaOf(st.area);
    return a?.mode && st.tab !== a.fixed ? st.tab : '';
  }

  const store = storage ?? viewStorage();
  const split = pane || !shellTools ? null : { ...loadDiagSplit(store), view: null, layout: null, button: null, tools: null };
  if (split && !split.on) split.active = 'main';
  if (split?.active === 'second') st.inactive = true;
  function ensureSecond() {
    if (!split.view) {
      seedSecondColumns(viewStorage());
      split.view = createDiagnosticsView(ctx, { viewId: viewId + SECOND_SUFFIX, storage, pane: {
        primary: self, share: { scan, page, blink, progmode },
        isActive: () => !!(split.on && split.active === 'second'), used: () => setActive('second'),
        showInFirst: (id) => { setActive('main'); activateTab(id); },
      } });
      split.view.setInactive(split.active !== 'second');
    }
    return split.view;
  }
  const activeSecond = () => (split?.on && split.active === 'second' ? ensureSecond() : null);
  const addressSecond = () => { const s2 = activeSecond(); return s2 && !s2.isHint() ? s2 : null; };
  const isActive = () => (pane ? pane.isActive() : !activeSecond());
  const used = () => (pane ? pane.used() : setActive('main'));
  function place(host, node) {
    if (!split?.on) {
      if (split?.layout) dropSecond();
      host.replaceChildren(node);
      return host;
    }
    if (!split.layout) split.layout = createDiagSplitLayout({ dir: split.dir, onUse: (which) => setActive(which) });
    if (split.layout.element.parentNode !== host) { host.replaceChildren(split.layout.element); split.layout.restore(); }
    split.layout.main.replaceChildren(node);
    const second = ensureSecond();
    if (!split.layout.second.firstChild) second.render(split.layout.second);
    return split.layout.main;
  }
  function dropSecond() {
    split.view?.destroy();
    split.view = null;
    split.layout?.destroy();
    split.layout = null;
    split.active = 'main';
    st.inactive = false;
  }
  function setSplit(on, dir = split.dir) {
    const d = splitDirOf(dir);
    if (on === split.on && d === split.dir) return;
    const was = split.on;
    split.dir = d;
    if (!on) setActive('main');
    split.on = !!on;
    saveDiagSplit(store, split);
    split.button?.update({ on: split.on, dir: d });
    if (split.on && was && split.layout) { split.layout.setDir(d); return; }
    if (st.host) render(st.host);
  }
  function setActive(which, { hash = true } = {}) {
    if (!split) return;
    const w = split.on && which === 'second' ? 'second' : 'main';
    if (w === split.active) return;
    split.active = w;
    if (split.on) saveDiagActive(store, w);
    setInactive(w === 'second');
    if (split.on) ensureSecond().setInactive(w !== 'second');
    const v = activeSecond() ?? self;
    v.reportProject();
    ctx.renderDiagnosticsContext?.();
    ctx.renderProps?.();
    if (hash && /^#\/diagnostics(\/|$)/.test(globalThis.location?.hash ?? '')) { const a = addressSecond() ?? self; ctx.replaceHash?.(viewHash('diagnostics', diagKeyOf(a.state.area), a.routeParam() || undefined)); }
  }
  function setInactive(on) {
    st.inactive = !!on;
    st.frame?.tabs?.classList.toggle('is-inactive-area', st.inactive);
  }
  function selectArea(area) {
    if (area === st.area) return;
    const was = st.tab;
    switchArea(area);
    if (st.tab !== was) shownAgain();
  }
  function paneHint() {
    const name = t(areaOf(st.area)?.title ?? '');
    const btn = el('button', 'msg-btn', { type: 'button', text: t('Im ersten Bereich zeigen') });
    btn.addEventListener('click', () => pane.showInFirst(st.tab));
    return el('div', 'diag-pane-hint', {}, el('p', '', { text: t('„{name}“ gibt es nur einmal und wird im ersten Bereich angezeigt.', { name }) }), btn);
  }

  function details(tg) {
    const c = groupCells(tg);
    const ga = tg.group ? st.names.gas.get(tg.dst) : null;
    return el('div', 'details', {},
      el('header', 'details-head', {}, el('h2', '', { text: `${c.dst}${c.dstName ? ` ${c.dstName}` : ''}` }), el('div', 'muted', { text: c.type })),
      dsec(t('Telegramm'), [[t('Nummer'), c.id], [t('Zeit'), c.time], [t('Dienst'), c.dir], [t('Nachrichtentyp'), MESSAGE_TEXT[tg.kind] ?? null], [t('Typ'), c.type], [t('Priorität'), c.prio],
        [t('Wiederholung'), tg.repeat ? t('Ja') : t('Nein')], [t('Rahmenformat'), tg.extended === undefined ? null : t(FORMAT_TEXT[tg.extended ? 'extended' : 'standard'])], [t('Routing-Zähler'), c.hops]]),
      dsec(t('Adressen'), [[t('Quelladresse'), c.src], [t('Quellname'), c.srcName], [t('Zieladresse'), c.dst], [t('Zielname'), c.dstName],
        [t('Gebäudefunktion'), c.func], [t('Gebäudeteil'), c.part], [t('Gebäudeteil Quelle'), c.srcPart]]),
      dsec(t('Wert'), [[t('Datentyp'), c.dpt], [t('Wert'), secureHidden(tg) ? '' : telegramValue(tg, ga?.dpt, valuesOf(st.projectDpts, ga?.dpt), uiLang()).text], [t('Rohdaten'), rawText(tg.data)], ...flagRows(tg, ga?.dpt)]),
      dsec(t('Gesicherte Daten'), secureRows(tg)),
      dsec(t('Dienstdaten'), serviceRows(tg)));
  }
  function info(tg) {
    return el('div', 'details', {},
      el('header', 'details-head', {}, el('h2', '', { text: t('Telegramm {n}', { n: rowNumber(tg.id) }) }), el('div', 'muted', { text: t('cEMI-Rahmen') })),
      dsec(t('cEMI'), [[t('Rahmen'), tg.raw], [t('Art'), tg.kind], [t('APCI'), tg.apci === null ? '' : `0x${tg.apci.toString(16).padStart(3, '0')}`],
        [t('Kurze Daten (≤ 6 Bit)'), tg.small ? t('Ja') : t('Nein')]]));
  }
  const connState = (s) => (!s?.running ? t('Angehalten') : s.connected ? t('Verbunden') : s.waiting ? t('Wartet auf die Schnittstelle …') : t('Verbinde …'));
  const kindOf = (s) => (!s?.connection ? '' : s.connection.kind === 'routing' ? t('Routing') : s.connection.kind === 'usb' ? t('USB') : t('Tunnel'));
  const connName = (s) => (s?.connection?.kind === 'usb' && st.connSel?.nameOf?.(s.connection.key)) || (s?.connection?.name ?? '');
  const usbInfoRows = (s) => usbRows(s?.connection?.usb, usbUse(), { live: !!s?.connected });
  function stats() {
    const s = st.status;
    const count = (f) => st.telegrams.count(f);
    return el('div', 'details', {},
      el('header', 'details-head', {}, el('h2', '', { text: t('Gruppenmonitor') }), el('div', 'muted', { text: t('Statistik') })),
      dsec(t('Verbindung'), [[t('Zustand'), connState(s)], [t('Name'), connName(s)],
        [t('Art'), kindOf(s)], [t('Individualadresse'), s?.connection?.ia ?? ''], ...usbInfoRows(s).slice(s?.connection?.ia ? 1 : 0)]),
      dsec(t('Telegramme'), [[t('Gesamt'), st.telegrams.length], [t('vom Bus'), count((x) => x.dir === 'in')], [t('zum Bus'), count((x) => x.dir === 'out')],
        ['GroupValue_Write', count((x) => x.service === 'write')], ['GroupValue_Read', count((x) => x.service === 'read')], ['GroupValue_Response', count((x) => x.service === 'response')]]));
  }

  const yesNo = (v) => (v ? t('Ja') : t('Nein'));
  const MESSAGE_TEXT = { ind: 'L_Data.ind', con: 'L_Data.con', req: 'L_Data.req' };
  const FORMAT_TEXT = { standard: N_('Standardrahmen'), extended: N_('Erweiterter Rahmen'), poll: N_('Abfrage (Poll)') };
  const ROW_LABELS = {
    Address: N_('Adresse'), Count: N_('Anzahl'), MemoryData: N_('Speicherdaten'), ObjectIndex: N_('Objektindex'), PropertyId: N_('Eigenschafts-ID'), PropertyName: N_('Eigenschaftsname'),
    NumberOfElements: N_('Anzahl Elemente'), StartIndex: N_('Startindex'), PropertyData: N_('Eigenschaftsdaten'), PropertyIndex: N_('Eigenschaftsindex'), ObjectType: N_('Objekttyp'),
    ObjectName: N_('Objektname'), ObjectTypeName: N_('Objekttypname'), Instance: N_('Instanz'), ResultCode: N_('Ergebniscode'), Command: N_('Befehl'), CommandData: N_('Befehlsdaten'),
    EraseCode: N_('Löschcode'), ChannelNumber: N_('Kanalnummer'), Error: N_('Fehler'), ProcessTime: N_('Prozesszeit'), DescriptorType: N_('Deskriptortyp'), DescriptorData: N_('Deskriptordaten'),
    Key: N_('Zugangsschlüssel'), Level: N_('Zugriffsstufe'), DataType: N_('Property-Datentyp'), MaxSize: N_('Maximale Größe'), SerialNumber: N_('Geräte-Seriennummer'), TestInfo: N_('Prüfinformation'),
    SourceSeqNr: N_('Quell-Sequenznummer'), TargetSeqNr: N_('Ziel-Sequenznummer'), TargetSerialNumber: N_('Zielseriennummer'), Challenge: N_('Challenge'),
  };
  const SECURE_STATUS = { ok: N_('erfolgreich'), noKey: N_('kein Schlüssel'), error: N_('Fehler'), unverified: N_('nicht prüfbar') };
  const isPropertyService = (tg) => /^Property(Value|Description)_/.test(tg.serviceName ?? apciName(tg.apci)?.name ?? '');
  const rowOf = ([k, v]) => [t(ROW_LABELS[k] ?? k), v];
  function objectTypeOf(tg) {
    const idx = tg.fields?.objectIndex ?? (isPropertyService(tg) ? tg.data?.[0] : undefined);
    if (idx === 0) return 0;
    if (idx === undefined) return null;
    const pair = (a) => (a.src === tg.src && a.dst === tg.dst) || (a.src === tg.dst && a.dst === tg.src);
    for (let i = indexOfId(tg.id) - 1, n = 0; i >= 0 && n < 20000; i--, n++) {
      const x = st.telegrams.at(i);
      if (x?.apci === 0x3d6 && x.data?.length >= 6 && x.data[0] === idx && x.data[1] === 1 && pair(x)) return (x.data[4] << 8) | x.data[5];
    }
    return null;
  }
  const FLAG_LABEL = { fault: N_('Fehler (F)'), workingDay: N_('Arbeitstag (WD)'), noWorkingDay: N_('Arbeitstag-Feld ungültig (NWD)'), noYear: N_('Jahr ungültig (NY)'),
    noDate: N_('Monat und Tag ungültig (ND)'), noDayOfWeek: N_('Wochentag ungültig (NDoW)'), noTime: N_('Uhrzeit ungültig (NT)'), summerTime: N_('Sommerzeit (SUTI)'),
    clockQuality: N_('Uhr mit externem Sync-Signal (CLQ)') };
  const flagRows = (tg, dpt) => (secureHidden(tg) ? [] : dateTimeFlags(dpt, tg.data) ?? []).map((f) => [t(FLAG_LABEL[f.key]), yesNo(f.set)]);
  function secureRows(tg) {
    const s = tg.secure;
    if (!s) return [];
    const status = [t('Entschlüsselungsstatus'), t(SECURE_STATUS[s.status] ?? SECURE_STATUS.error)];
    if (s.kind !== 'data') return [[t('Sind Daten gesichert'), t('Ja')], ...(s.status === 'ok' ? [] : [status])];
    const rows = [[t('Sind Daten gesichert'), t('Ja')], [t('SecureSequenceNumber'), s.seq ?? ''], status];
    if (s.status === 'ok') rows.push([t('Entschlüsselter Dienst'), tg.serviceName ?? '']);
    return rows;
  }
  function serviceRows(tg) {
    if (tg.secure && tg.secure.kind !== 'data') return (syncDetail(tg.secure)?.rows ?? []).map(rowOf);
    if (secureHidden(tg)) return [];
    const d = serviceDetail(tg, { objectType: isPropertyService(tg) ? objectTypeOf(tg) : null });
    if (d) return d.rows.map(rowOf);
    return tg.fields?.newAddress !== undefined ? [[t('Neue Individualadresse'), iaText(tg.fields.newAddress)]] : [];
  }
  function busDetails(tg) {
    const ix = indexOfId(tg.id);
    const c = busCells(tg, ix);
    const ackRec = ackRecAt(ix);
    const ackText = ackRec ? `${c.ack} (${ackRec.frame.toUpperCase()}, ${timeText(ackRec.time)})` : c.ack;
    const ga = tg.group && !tg.broadcast ? st.names.gas.get(tg.dst) : null;
    const head = tg.frameKind === 'ack' ? c.type : `${c.dst}${c.dstName ? ` ${c.dstName}` : ''}`;
    const frame = tg.frameKind === 'frame' || tg.frameKind === 'poll';
    return el('div', 'details', {},
      el('header', 'details-head', {}, el('h2', '', { text: head }), el('div', 'muted', { text: c.type })),
      dsec(t('Rahmen'), [[t('Nummer'), c.id], [t('Zeit'), c.time], [t('Dienst'), c.dir], [t('Nachrichtentyp'), tg.frameKind === 'frame' ? (tg.via === 'routing' ? 'L_Data.ind' : 'L_Busmon.ind') : null], [t('Typ'), c.type], [t('Bestätigung'), ackText], [t('Priorität'), c.prio],
        [t('Wiederholung'), frame ? yesNo(tg.repeat) : null], [t('Routing-Zähler'), c.hops], [t('Rahmenformat'), tg.format ? t(FORMAT_TEXT[tg.format]) : null],
        [t('Transportdienst'), tg.transport], [t('Folgenummer'), tg.seq]]),
      frame ? dsec(t('Adressen'), [[t('Quelladresse'), c.src], [t('Quellname'), c.srcName], [t('Zieladresse'), c.dst], [t('Zielname'), c.dstName],
        [t('Gebäudefunktion'), c.func], [t('Gebäudeteil'), c.part], [t('Gebäudeteil Quelle'), c.srcPart]]) : null,
      frame ? dsec(t('Wert'), [[t('Datentyp'), c.dpt], [t('Wert'), tg.service === 'other' || secureHidden(tg) ? '' : telegramValue(tg, ga?.dpt, valuesOf(st.projectDpts, ga?.dpt), uiLang()).text],
        [t('Rohdaten'), rawText(tg.data)], ...(tg.service === 'other' ? [] : flagRows(tg, ga?.dpt))]) : null,
      dsec(t('Gesicherte Daten'), secureRows(tg)),
      dsec(t('Dienstdaten'), serviceRows(tg)));
  }
  function busInfo(tg) {
    const s = tg.status;
    return el('div', 'details', {},
      el('header', 'details-head', {}, el('h2', '', { text: t('Rahmen {n}', { n: rowNumber(tg.id) }) }), el('div', 'muted', { text: tg.via === 'routing' ? ROUTING_SERVICE : BUSMON_SERVICE })),
      dsec(t('Rohdaten'), [[t('Rahmen'), tg.frame], [t('cEMI'), tg.raw], [t('APCI'), tg.apci === null || tg.apci === undefined ? '' : `0x${tg.apci.toString(16).padStart(3, '0')}`],
        [t('Prüfoktett'), tg.fcsOk === null || tg.fcsOk === undefined ? null : tg.fcsOk ? t('korrekt') : t('falsch')],
        [t('Länge'), tg.lengthOk === null || tg.lengthOk === undefined ? null : tg.lengthOk ? t('korrekt') : t('falsch')]]),
      dsec(t('Status der Schnittstelle'), s ? [[t('Rahmenfehler'), yesNo(s.frameError)], [t('Bitfehler'), yesNo(s.bitError)], [t('Paritätsfehler'), yesNo(s.parityError)],
        [t('Überlauf'), yesNo(s.overflow)], [t('Verloren'), yesNo(s.lost)], [t('Sequenznummer'), s.seq]] : []),
      dsec(t('Zeitstempel'), [[t('Zeitstempel (Ticks)'), tg.timestamp], [t('Erweiterter Zeitstempel'), tg.timestamp32]]));
  }
  function busStats() {
    const s = st.status;
    const count = (f) => st.telegrams.count(f);
    const bad = (x) => x.fcsOk === false || x.lengthOk === false || Object.values(x.status ?? {}).some((v) => v === true);
    return el('div', 'details', {},
      el('header', 'details-head', {}, el('h2', '', { text: t('Busmonitor') }), el('div', 'muted', { text: t('Statistik') })),
      dsec(t('Verbindung'), [[t('Zustand'), connState(s)], [t('Name'), connName(s)], [t('Art'), kindOf(s)], ...usbInfoRows(s)]),
      dsec(t('Rahmen'), [[t('Gesamt'), st.telegrams.length], [t('Rahmen'), count((x) => x.frameKind === 'frame' || x.frameKind === 'poll')], ['ACK', count((x) => x.ack === 'ack')],
        ['NAK', count((x) => x.ack === 'nak')], ['BUSY', count((x) => x.ack === 'busy')], [t('Fehlerhaft'), count(bad)]]));
  }
  function props(tab) {
    if (isScan()) return scanView().props(tab);
    if (tab === 'stats') return isBus() ? busStats() : stats();
    const tg = st.sel === null ? null : st.telegrams.at(indexOfId(st.sel));
    if (tg && tg.id !== st.sel) return emptyNote(isBus() ? t('Kein Rahmen gewählt') : t('Kein Telegramm gewählt'));
    if (!tg) return emptyNote(isBus() ? t('Kein Rahmen gewählt') : t('Kein Telegramm gewählt'));
    if (isBus()) return tab === 'info' ? busInfo(tg) : busDetails(tg);
    return tab === 'info' ? info(tg) : details(tg);
  }

  const areaTitle = () => { const x = tabs.get(st.tab); return x ? tabLabel(x) : t((AREAS.find((a) => a.id === st.area) ?? AREAS[0]).title); };

  function openDevice(address) {
    if (st.area !== 'device') switchArea('device');
    page?.setAddress(address);
    ctx.renderDiagnosticsContext?.();
    if (st.host) render(st.host);
    ctx.renderProps?.();
    ctx.navigateArea?.('diagnostics', 'device', address);
  }
  function resume() {
    tellLoadFailed();
    if (!st.host?.isConnected || !st.frame || st.dirty) { st.dirty = false; if (st.host) render(st.host); return; }
    syncModel();
    syncTabBadges();
    if (isScan() || noTab()) return;
    core.watch(key, [st.tab]);
    poll();
    redraw('live');
  }
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    st.frame?.destroy();
    st.navList = null;
    st.search?.destroy();
    if (split) { dropSecond(); split.button?.destroy(); split.tools?.remove(); }
    offTabs(); offClosed(); offReady(); offWatch(); offPoll(); detach(); offBlink?.(); shared.release(); st.tabBar?.destroy(); st.tabBar = null; clearTimeout(st.navTimer); st.selection?.destroy(); st.selection = null; st.rowMenu?.destroy(); st.rowMenu = null; exportMenu.destroy(); directMenu.destroy(); st.connSel?.destroy(); pageLife.abort(); for (const r of allSendRows()) destroySendRow(r);
    if (!pane && !inProject) { blink.leave(); blink.destroy(); page.destroy(); scan.destroy(); progmode.destroy(); closeBackboneKeyPrompt(); clearBackboneStatus(); }
    if (inProject) clearBackboneStatus();
  }

  const self = { render: (host, opts) => { const had = !!split?.layout?.second.firstChild; render(host, opts); if (had && split.view) split.view.resume(); },
    props: (tab) => (activeSecond() ? activeSecond().props(tab) : props(tab)),
    noProps: () => (activeSecond() ?? self).state.area === 'device',
    areaTitle: () => (activeSecond() ? activeSecond().areaTitle() : areaTitle()),
    routeParam: () => (addressSecond() ? addressSecond().routeParam() : routeParam()),
    showRoute(area, param) {
      const sec = addressSecond();
      if (sec && (isMonitorArea(area) || sec.state.area === area)) return sec.showRoute(area, param);
      if (activeSecond()) setActive('main', { hash: false });
      return showRoute(area, param);
    },
    showTools, switchArea, tabs, core, openTab, closeTab, activateTab, state: st, poll, start, stop, clear, send, readValues, startMonitorFor, writeValues, dptCodable, setProject: (id, o) => { const r = useProject(id, o); syncBound(); return r; }, projectClosed: (id) => shared.projectClosed(id), projectReady: (id) => shared.projectReady(id), windowProject: () => inProject?.project ?? '', setWindowProject, syncBound, syncProjects, lastValues, scan, device: page, blink,
    exportState, importState, openDevice, setDeviceAddress: (pa) => page?.setAddress(pa), deviceAddress: () => page?.address() ?? '', destroy, isShown: () => shown(),
    setSplit: (on, dir) => split && setSplit(on, dir), splitState: () => (split ? { on: split.on, dir: split.dir, active: split.active } : null), secondView: () => split?.view ?? null, navFrame: () => st.frame,
    activeView: () => addressSecond() ?? self, isHint: () => !!pane && isScan(), setActive: (which) => setActive(which),
    setInactive, selectArea, reportProject, renderDptSelect: () => renderDptSelect(), syncTabBadges, resume, syncModel };
  if (!inProject) {
    let init = st.tabProject[st.tab] ?? (pane ? pane.primary.state.project : undefined);
    if (init === '' && !inProject && !st.noneHand.has(st.tab)) init = projects()[0]?.id ?? init;
    st.building = true;
    try { if (init !== undefined) { st.projectChosen = true; useProject(init); } } finally { st.building = false; }
  }
  if (st.tab && isMonitorArea(st.area) && core.bound(st.tab)) syncBound();
  return self;
}

export function projectPanels(ctx) {
  const keys = new Set();
  const stands = new Map();
  const gone = new Set();
  const closedGen = new Map();
  const live = new Set();
  const SEP = '\u0000';
  const viewKey = (prj, view) => `${prj}${SEP}${view}`;
  const standKey = (prj, view, slot) => `${viewKey(prj, view)}${SEP}${slot}`;
  const genOf = (prj) => closedGen.get(prj) ?? 0;
  const flush = (own) => {
    if (!own.prj || gone.has(viewKey(own.prj, own.view)) || own.gen !== genOf(own.prj)) return;
    stands.set(standKey(own.prj, own.view, own.slot), own.inst.exportState());
  };
  const claim = (own) => {
    const k = standKey(own.prj, own.view, own.slot);
    const rec = stands.get(k) ?? null;
    stands.delete(k);
    return rec;
  };
  return [{
    value: 'diagnostics', text: N_('Diagnose'), icon: 'stethoscope', after: 'groups',
    views: {
      copy(prj, from, to) {
        for (const o of live) if (o.prj === prj && o.view === from) flush(o);
        for (const slot of ['upper', 'lower']) { const s = stands.get(standKey(prj, from, slot)); if (s) stands.set(standKey(prj, to, slot), structuredClone(s)); }
      },
      swap(prj, view) {
        for (const o of live) if (o.prj === prj && o.view === view) o.slot = o.slot === 'upper' ? 'lower' : 'upper';
        const a = standKey(prj, view, 'upper');
        const b = standKey(prj, view, 'lower');
        const [sa, sb] = [stands.get(a), stands.get(b)];
        stands.delete(a); stands.delete(b);
        if (sb) stands.set(a, sb);
        if (sa) stands.set(b, sa);
      },
      drop(prj, view = null) {
        const prefix = view === null ? `${prj}${SEP}` : `${viewKey(prj, view)}${SEP}`;
        for (const k of [...stands.keys()]) if (k.startsWith(prefix)) stands.delete(k);
        if (view !== null) { gone.add(viewKey(prj, view)); return; }
        closedGen.set(prj, genOf(prj) + 1);
        for (const g of [...gone]) if (g.startsWith(`${prj}${SEP}`)) gone.delete(g);
      },
    },
    mount({ menu, main, project = '', slot = 'upper', view: viewId = '' } = {}) {
      const want = slot === 'lower' ? ['project-lower', 'project-upper'] : ['project-upper', 'project-lower'];
      const key = want.find((k) => !keys.has(k)) ?? want[0];
      keys.add(key);
      const view = createDiagnosticsView(ctx, { viewId: 'project', key, inProject: { menu, project } });
      const own = { prj: project, view: viewId, slot, gen: genOf(project), inst: view };
      const rec = claim(own);
      if (rec) view.importState(rec);
      live.add(own);
      view.render(main);
      view.setProject(project);
      let seen = view.isShown();
      return {
        view,
        props: (tab) => view.props(tab),
        update({ project: next = '', slot: nextSlot = own.slot, view: nextView = own.view } = {}) {
          const same = next === own.prj && nextView === own.view;
          if (same) own.slot = nextSlot;
          else { flush(own); Object.assign(own, { prj: next, view: nextView, slot: nextSlot, gen: genOf(next) }); }
          const changed = next !== view.windowProject();
          if (changed) view.setWindowProject(next);
          if (!same) view.importState(claim(own));
          if (changed || !same || !seen || view.state.dirty || !view.state.polling) view.resume(); else view.syncModel();
          seen = view.isShown();
        },
        destroy: () => { flush(own); live.delete(own); keys.delete(key); view.destroy(); menu.replaceChildren(); main.replaceChildren(); },
      };
    },
  }];
}
