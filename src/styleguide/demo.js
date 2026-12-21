import { createStructure } from '../shared/device/structure.js';
import { createIcons } from '../shared/ui/icons.js';
import { createTree } from '../shared/ui/tree.js';
import { createParamPage } from '../shared/ui/param-page.js';
import { createKoTable } from '../shared/ui/ko-table.js';
import { createChannelsTable } from '../shared/ui/channels-table.js';
import { createPropsPanel } from '../shared/ui/props-panel.js';
import { createHighlightLayer } from '../shared/ui/highlight-layer.js';

export const PICTURE = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="64" viewBox="0 0 200 64">'
  + '<rect x="0.5" y="0.5" width="199" height="63" fill="#fbfbfb" stroke="#a0a0a0"/>'
  + '<rect x="12" y="16" width="40" height="32" fill="#449841"/><rect x="64" y="16" width="40" height="32" fill="#5fae59"/>'
  + '<rect x="116" y="16" width="72" height="32" fill="none" stroke="#333" stroke-dasharray="4 2"/>'
  + '<text x="152" y="37" font-family="Segoe UI" font-size="12" text-anchor="middle" fill="#333">Bild</text></svg>');

export const COVER = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">'
  + '<defs><linearGradient id="h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b8fd0"/><stop offset="1" stop-color="#d4e4f4"/></linearGradient></defs>'
  + '<rect width="400" height="300" fill="url(#h)"/><circle cx="318" cy="72" r="24" fill="#fff6d0"/>'
  + '<rect y="214" width="400" height="86" fill="#5f8a45"/>'
  + '<polygon points="88,150 200,92 312,150" fill="#8c4a3a"/><rect x="104" y="148" width="192" height="84" fill="#f2f2ef"/>'
  + '<rect x="124" y="166" width="30" height="26" fill="#3c4a5c"/><rect x="246" y="166" width="30" height="26" fill="#3c4a5c"/>'
  + '<rect x="186" y="180" width="28" height="52" fill="#4a3a30"/><rect y="232" width="400" height="34" fill="#2b2f36"/>'
  + '<rect width="400" height="18" fill="#c03030"/><rect y="282" width="400" height="18" fill="#c03030"/></svg>');

const ONOFF = [{ v: '0', text: 'Aus' }, { v: '1', text: 'Ein' }];

export const TYPES = {
  T_ONOFF: { name: 'Ein/Aus', kind: 'enum', size: 8, enums: ONOFF },
  T_DD: { name: 'Ein/Aus (DropDown)', kind: 'enum', size: 8, ui: 'DropDown', enums: ONOFF },
  T_MODE: { name: 'Betriebsart', kind: 'enum', size: 8, enums: [{ v: '0', text: 'Schalten' }, { v: '1', text: 'Dimmen' }, { v: '2', text: 'Jalousie' }] },
  T_PCT: { name: 'Prozent', kind: 'number', size: 8, min: 0, max: 100 },
  T_U16: { name: 'Sekunden', kind: 'number', size: 16, min: 0, max: 65535 },
  T_NIB: { name: 'Halbbyte', kind: 'number', size: 4, min: 0, max: 15 },
  T_FLOAT: { name: 'Korrektur', kind: 'float', size: 16, min: -50, max: 50 },
  T_TEXT: { name: 'Text 8', kind: 'text', size: 64 },
  T_TEXT_L: { name: 'Text 40', kind: 'text', size: 320 },
  T_TIME: { name: 'Dauer', kind: 'time', ui: 'Time_hhmmss', unit: 'Seconds', size: 16, min: 0, max: 86399 },
  T_SLIDER: { name: 'Schieber', kind: 'number', ui: 'Slider', size: 8, min: 0, max: 100, step: 5 },
  T_CHECK: { name: 'Schalter', kind: 'checkbox', size: 1 },
  T_COLOR: { name: 'Farbe', kind: 'color', size: 24 },
  T_DATE: { name: 'Datum', kind: 'date', size: 24 },
  T_IP: { name: 'IP-Adresse', kind: 'ip', size: 32 },
  T_PIC: { name: 'Bild', kind: 'picture', ref: 'BG_PIC', align: 'Left' },
  T_KEY: { name: 'Taste', kind: 'enum', size: 8, enums: [{ v: '0', text: 'einfach     (Drücken, Loslassen)' }, { v: '1', text: 'erweitert   (+ kurz und lang)' }] },
  T_STEP: { name: 'Stufe', kind: 'enum', size: 8, enums: [{ v: '0', text: '1 s       (kurz)' }, { v: '1', text: '10 s      (mittel)' }, { v: '2', text: ' 100 s    (lang)' }] },
};

const PARAMS = [
  ['DEV_NAME', 'T_TEXT', 'Gerätename', 'Wohnraum'],
  ['STARTUP', 'T_U16', 'Anlaufzeit', '5', { suffix: 's' }],
  ['HB', 'T_ONOFF', 'Heartbeat senden', '1'],
  ['FW', 'T_TEXT_L', 'Firmware-Version', '1.4.2', { access: 'Read' }],
  ['A_MODE', 'T_MODE', 'Betriebsart', '0'],
  ['A_RETURN', 'T_ONOFF', 'Verhalten bei Busspannungswiederkehr', '0'],
  ['A_DIM', 'T_PCT', 'Einschalthelligkeit', '100', { suffix: '%' }],
  ['A_SOFT', 'T_ONOFF', 'Soft-Ein', '0'],
  ['A_SOFT_T', 'T_TIME', 'Dauer', '3'],
  ['A_CORR', 'T_FLOAT', 'Korrekturwert', '0'],
  ['A_NIB', 'T_NIB', 'Kurvenform', '3'],
  ['A_SC1', 'T_PCT', 'Helligkeit Szene 1', '50', { suffix: '%' }],
  ['B_MODE', 'T_MODE', 'Betriebsart', '0'],
  ['B_LOCK', 'T_CHECK', 'Sperrobjekt', '0'],
  ['U1', 'T_PCT', 'Wert (Union aktiv)', '7'],
  ['U2', 'T_PCT', 'Wert (Union inaktiv)', '9'],
  ['OVL', 'T_PCT', 'Überlappender Wert', '1'],
  ['OUT', 'T_PCT', 'Wert außerhalb', '2'],
  ['C_SEL', 'T_MODE', 'Auswahl (> 2 Werte)', '1'],
  ['C_DD', 'T_DD', 'Auswahl (UIHint DropDown)', '0'],
  ['C_RADIO', 'T_ONOFF', 'Radio (≤ 2 Werte)', '1'],
  ['C_NUM', 'T_PCT', 'Zahl mit Spinner', '42', { suffix: '%' }],
  ['C_FLOAT', 'T_FLOAT', 'Kommazahl', '-1.5'],
  ['C_TEXT', 'T_TEXT_L', 'Textfeld', 'Flur oben'],
  ['C_AREA', 'T_TEXT_L', 'Text mit Zeilenumbruch', 'Zeile 1\nZeile 2'],
  ['C_TIME', 'T_TIME', 'Zeit (hh:mm:ss)', '3725'],
  ['C_SLIDER', 'T_SLIDER', 'Schieber', '60'],
  ['C_CHECK', 'T_CHECK', 'Kontrollkästchen', '1'],
  ['C_COLOR', 'T_COLOR', 'Farbe', '68 152 65'],
  ['C_DATE', 'T_DATE', 'Datum', '2026-10-18'],
  ['C_IP', 'T_IP', 'IP-Adresse', '192.168.1.20'],
  ['C_IP_BAD', 'T_IP', 'IP-Adresse (ungültig)', '192.168.1'],
  ['C_PIC', 'T_PIC', 'Bild', ''],
  ['C_RO_NUM', 'T_PCT', 'Zahl (schreibgeschützt)', '42', { access: 'Read', suffix: '%' }],
  ['C_RO_ENUM', 'T_MODE', 'Auswahl (schreibgeschützt)', '2', { access: 'Read' }],
  ['C_RO_FLOAT', 'T_FLOAT', 'Kommazahl (schreibgeschützt)', '2.25', { access: 'Read' }],
  ['C_RO_CHECK', 'T_CHECK', 'Kontrollkästchen (schreibgeschützt, bleibt leer)', '1', { access: 'Read' }],
  ['C_SP_RADIO', 'T_KEY', 'Radio  mit  Leerzeichen', '0'],
  ['C_SP_SEL', 'T_STEP', 'Auswahl  mit  Leerzeichen', '1', { suffix: 'x  10 ms' }],
  ...[1, 2, 3].flatMap((n) => [
    [`G${n}_MODE`, 'T_MODE', `Modus ${n}`, String(n - 1)],
    [`G${n}_VAL`, 'T_PCT', `Wert ${n}`, String(n * 10)],
    [`G${n}_ON`, 'T_CHECK', `Aktiv ${n}`, n === 2 ? '1' : '0'],
  ]),
  ...[1, 2].flatMap((n) => [[`TB${n}_MODE`, 'T_MODE', `Modus ${n}`, '0'], [`TB${n}_VAL`, 'T_PCT', `Wert ${n}`, String(n * 5)]]),
];

const p = (ref, extra = {}) => ({ t: 'p', ref, ...extra });
const sep = (id, text, hint, extra = {}) => ({ t: 'sep', id, text, hint, ...extra });
const btn = (id, text, extra = {}) => ({ t: 'btn', id, text, ...extra });
const co = (ref) => ({ t: 'co', ref });

export const GRID_BLOCK = {
  t: 'pb', id: 'GRID', inline: true, layout: 'Grid', text: '', name: 'Grid',
  rows: [{}, {}, { collapse: true }, {}], cols: [{ width: '22%' }, { width: '26%' }, { width: '20%' }, { width: '10%' }, { width: '24%' }],
  children: [
    sep('GH1', 'Kanal', 'Headline', { cell: '0,1' }), sep('GH2', 'Modus', 'Headline', { cell: '0,2' }),
    sep('GH3', 'Wert', 'Headline', { cell: '0,3' }), sep('GH4', 'Aktiv', 'Headline', { cell: '0,4' }),
    sep('GR1', 'Kanal 1', 'Text', { cell: '1,1' }), p('G1_MODE', { cell: '1,2' }), p('G1_VAL', { cell: '1,3' }), p('G1_ON', { cell: '1,4' }),
    btn('GB1', 'Zurücksetzen', { cell: '1,5', handler: 'reset', online: 'None' }),
    sep('GR2', 'Kanal 2 mit einem\nzweizeiligen Text', 'Text', { cell: '2,1' }), p('G2_MODE', { cell: '2,2' }), p('G2_VAL', { cell: '2,3' }), p('G2_ON', { cell: '2,4' }),
    btn('GB2', 'Gerät lesen', { cell: '2,5', handler: 'read', online: 'Read' }),
    sep('GR3', 'Kanal 3 (Cell 9,1)', 'Text', { cell: '9,1' }), p('G3_MODE', { cell: '9,2' }), p('G3_VAL', { cell: '9,3' }), p('G3_ON', { cell: '9,4' }),
    btn('GB3', '', { cell: '9,5', icon: 'refresh', handler: 'refresh', online: 'None' }),
  ],
};

export const TABLE_BLOCK = {
  t: 'pb', id: 'TABLE', inline: true, layout: 'Table', text: '', name: 'Table',
  rows: [{ text: 'Zeile 1' }, { text: 'Zeile 2' }], cols: [{ width: '30%', text: 'Modus' }, { width: '20%', text: 'Wert' }],
  children: [p('TB1_MODE', { cell: '1,1' }), p('TB1_VAL', { cell: '1,2' }), p('TB2_MODE', { cell: '2,1' }), p('TB2_VAL', { cell: '2,2' })],
};

const DYNAMIC = [
  co('K1'),
  { t: 'pb', id: 'PG_ALLG', text: 'Allgemein', name: 'General', icon: 'cog-outline', help: 'H_ALLG', children: [
    sep('S_DEV', 'Gerät', 'Headline'),
    p('DEV_NAME', { help: 'H_NAME' }), p('STARTUP'), p('HB'), p('FW'),
    sep('S_INFO', 'Die Anlaufzeit verzögert das Senden nach einem Neustart.', 'Information'),
  ] },
  { t: 'ch', id: 'CH_A', number: '1', name: 'A', text: 'Kanal A: Dimmer', icon: 'lightbulb-outline', children: [
    co('K10'),
    { t: 'pb', id: 'PG_A_SET', text: 'Einstellungen', name: 'A_Settings', children: [
      co('K11'), co('K12'),
      sep('S_A1', 'Grundfunktion', 'Headline'),
      p('A_MODE'), p('A_RETURN'), p('A_DIM'),
      p('A_SOFT', { indent: 1 }), p('A_SOFT_T', { indent: 2 }),
      sep('S_A_HR', '', 'HorizontalRuler'),
      p('A_CORR', { icon: 'tune-variant' }),
      { t: 'pb', id: 'PB_A_ADV', inline: true, text: 'Erweitert', name: 'Advanced', children: [p('A_NIB'), btn('BT_A', 'Kurve übernehmen', { handler: 'apply', online: 'None' })] },
    ] },
    { t: 'pb', id: 'PG_A_SZ', text: 'Szenen', name: 'A_Scenes', children: [
      sep('S_SZ', 'Bis zu 8 Szenen je Kanal.', 'Text'),
      { t: 'pb', id: 'PG_A_SZ1', text: 'Szene 1', name: 'A_Scene1', children: [p('A_SC1')] },
    ] },
  ] },
  { t: 'ch', id: 'CH_B', number: '2', name: 'B', text: 'Kanal B: Schalten', icon: 'toggle-switch-outline', children: [
    co('K20'), co('K21'),
    { t: 'pb', id: 'PG_B_SET', text: 'Einstellungen', name: 'B_Settings', children: [p('B_MODE'), p('B_LOCK'), p('U1')] },
  ] },
  { t: 'ch', id: 'CH_C', number: '3', name: 'C', text: 'Kanal C ⛔ (suspendiert)', icon: 'pause-circle-outline', children: [
    co('K30'),
    { t: 'pb', id: 'PG_C_SET', text: 'Einstellungen', name: 'C_Settings', children: [sep('S_C', 'Kanal ist suspendiert.', 'Error')] },
  ] },
];

const KO = (id, number, text, fn, dpt, size, flags, prio = 'Low') => ({
  id, oid: `O${number}`, number, name: `KO_${number}`, text, fn, desc: '', dpt, size,
  flags: { c: false, r: false, w: false, t: false, u: false, i: false, ...Object.fromEntries([...flags].map((f) => [f, true])) }, prio,
});
const COMS = [
  KO('K1', 1, 'Heartbeat', 'Senden', 'DPST-1-2', '1 Bit', 'ct'),
  KO('K10', 10, 'Kanal A: Schalten', 'Ein/Aus', 'DPST-1-1', '1 Bit', 'cw'),
  KO('K11', 11, 'Kanal A: Dimmen relativ', 'Heller/Dunkler', 'DPST-3-7', '4 Bit', 'cw'),
  KO('K12', 12, 'Kanal A: Helligkeit', 'Status', 'DPST-5-1', '1 Byte', 'crt'),
  KO('K20', 20, 'Kanal B: Schalten', 'Ein/Aus', 'DPST-1-1', '1 Bit', 'cwu'),
  KO('K21', 21, 'Kanal B: Sperren', 'Sperre', 'DPST-1-3', '1 Bit', 'cw'),
  KO('K30', 30, 'Kanal C: Alarm', 'Status', 'DPST-1-5', '1 Bit', 'crti', 'Alert'),
];

const MEM = {
  P_A_MODE: { seg: 'M1', bit: 0 }, P_A_DIM: { seg: 'M1', bit: 8 }, P_STARTUP: { seg: 'M1', bit: 16 },
  P_A_NIB: { seg: 'M1', bit: 32 }, P_DEV_NAME: { seg: 'M1', bit: 40 }, P_OVL: { seg: 'M1', bit: 24 },
  P_OUT: { seg: 'M1', bit: 400 }, P_U1: { seg: 'M1', bit: 128, union: 'UN1' }, P_U2: { seg: 'M1', bit: 128, union: 'UN1' },
  P_HB: { seg: 'M1', bit: 136 }, P_A_SC1: { seg: 'M1', bit: 144 },
};
DYNAMIC.push({ t: 'pb', id: 'PG_HIDDEN', inline: true, access: 'None', text: '', children: [p('OVL'), p('OUT')] });

export function demoModel() {
  const params = {};
  for (const [ref, type, text, value, extra] of PARAMS) {
    params[ref] = { id: ref, pid: `P_${ref}`, name: ref, text, type, access: 'ReadWrite', value, ...extra };
  }
  return {
    id: 'M-00FA_A-DEMO-10-0000', name: 'Musterseite', number: 1, version: 0x10, mask: 'MV-07B0', lang: 'de-DE', warnings: [],
    params, types: TYPES, dynamic: DYNAMIC, calcs: [], iconNames: [], helpContexts: ['H_ALLG', 'H_NAME'], helpLang: 'de-DE',
    coms: Object.fromEntries(COMS.map((c) => [c.id, c])),
    segments: [{ id: 'M1', name: 'Parameters', size: 40, fill: 0, lsm: null }],
    memParams: MEM,
  };
}

export const FLAT_PAGES = ['Allgemein', 'Taste 1', '    Taste 1 Schalten', 'Taste 2', '    Taste 2 Dimmen'].map((title, i) => ({ id: `FL${i}`, title }));

export const CHANGED = { A_MODE: '1', A_DIM: '80', A_SOFT: '1' };

export function createDemoCtx({ render = () => {} } = {}) {
  const model = demoModel();
  const defaults = Object.fromEntries(Object.entries(model.params).map(([r, x]) => [r, x.value ?? '']));
  const ctx = {
    S: {
      model, defaults, values: { ...defaults, ...CHANGED }, pid: 'demo', appId: model.id, lang: 'de-DE',
      tab: 'params', selected: { params: 'PG_A_SET', coms: 'root' }, expanded: new Set(['CH_A', 'PG_A_SZ']), search: '',
      mem: { seg: 'M1', byte: null, sel: 'P_STARTUP', filter: '', onlyWritten: false },
      highlightCo: 'K11', comCollapsed: new Set(['CH_B']), selChannel: 'CH_B',
      split: { tab: 'memory', selected: { params: 'PG_ALLG', coms: 'root' }, mem: { seg: 'M1', byte: 5, sel: null, filter: '', onlyWritten: false }, comCollapsed: new Set() },
      helpSet: new Set(model.helpContexts), help: 'H_ALLG',
      meta: { manufacturer: 'OpenKNX', file: 'Musterseite.knxprod', apps: [{ id: model.id, defaultLanguage: 'de-DE', languages: [] }], items: [] },
    },
    P: { open: true, tab: 'info', helpPane: true },
    view: 'device',
    highlight: true,
    memo: { tprRaw: new WeakMap(), changed: new Map(), mdiKnown: new Map(), help: new Map(), helpPaneSeq: 0 },
    config: { name: 'Musterseite', api: { baggage: () => PICTURE, icon: () => '' }, features: {} },
    scheduleSave() {}, renderTitle() {}, renderTabs() {}, setStatus() {},
    render: () => render(),
  };
  Object.assign(ctx, createStructure(ctx), createIcons(ctx), createTree(ctx), createParamPage(ctx), createKoTable(ctx),
    createChannelsTable(ctx), createPropsPanel(ctx), createHighlightLayer(ctx));
  ctx.S.pages = ctx.buildPages(model.dynamic);
  return ctx;
}
