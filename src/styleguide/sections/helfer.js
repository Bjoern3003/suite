import { el } from '../../shared/ui/dom.js';
import { DEVICE_ICON_PROPS } from '../../shared/ui/device-icon.js';
import { createDeviceTabBar } from '../../shared/ui/device-tab-bar.js';
import { createSearchBox } from '../../shared/ui/search-box.js';
import { createShellTab } from '../../shared/ui/shell-tab.js';
import { createAccordion } from '../../shared/ui/accordion.js';
import { createTodoPanel } from '../../shared/ui/todo-panel.js';
import { createLoginScreen } from '../../shared/ui/login-screen.js';
import { createCertificateDialog } from '../../shared/ui/certificate-dialog.js';
import { createSecurityNotice } from '../../shared/ui/security-notice-dialog.js';
import { createKeyringDialog } from '../../shared/ui/keyring-dialog.js';
import { createSecureAccessDialog } from '../../shared/ui/secure-access-dialog.js';
import { createBackboneKeyDialog } from '../../shared/ui/backbone-key-dialog.js';
import { createProjectBuildings } from '../../shared/ui/project-buildings.js';
import { createSplitButton } from '../../shared/ui/split-button.js';
import { openWriteValueDialog } from '../../editor/ui/write-value-dialog.js';
import { allObjs } from '../../shared/core/model.js';
import { flatPages, multiOf, commonPath } from '../../shared/core/multi-page.js';
import { createUpdateStatus } from '../../shared/ui/update-status.js';
import { createDemoCtx } from '../demo.js';

export function html(text) {
  const t = document.createElement('template');
  t.innerHTML = text.trim();
  return t.content.firstElementChild;
}
export function adoptCss(text) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(text);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  return sheet;
}
export const force = (node, state) => { if (node) node.dataset.force = state; return node; };
export const sample = (caption, ...nodes) => el('figure', 'sg-sample', {}, ...nodes, el('figcaption', '', { text: caption }));
export const frame = (cls = '', style = '', ...kids) => el('div', `sg-frame ${cls}`.trim(), { style: style || false }, ...kids);
export function loginShot(value = '', mark) {
  const d = createLoginScreen(document.body, {});
  const copy = d.element.cloneNode(true);
  d.destroy();
  copy.setAttribute('open', '');
  copy.style.cssText = 'position: relative; height: 560px;';
  if (value) { copy.querySelector('.login-input').setAttribute('value', value); copy.querySelector('.login-submit').removeAttribute('disabled'); }
  mark?.(copy);
  return frame('', '', copy);
}
export const CERT_SAMPLE = 'AD5A4A-AAAELR-M4SZIO-722TN7-IKLOAP-L2ZX6H';
export function certificateShot(opts, text = '') {
  const d = createCertificateDialog(document.body, opts);
  const inputs = [...d.element.querySelectorAll('.certificate-part')];
  const groups = text ? text.split('-') : [];
  inputs.forEach((x, i) => { x.value = groups[i] ?? ''; });
  if (groups.length) inputs.at(-1).dispatchEvent(new Event('input'));
  const copy = d.element.cloneNode(true);
  d.destroy();
  copy.querySelectorAll('.certificate-part').forEach((x, i) => { if (groups[i]) x.setAttribute('value', groups[i]); });
  copy.setAttribute('open', '');
  return frame('sg-scrim', '', copy);
}
export function noticeShot(opts) {
  const d = createSecurityNotice(document.body, opts);
  const copy = d.element.cloneNode(true);
  d.destroy();
  copy.setAttribute('open', '');
  return frame('sg-scrim', '', copy);
}
export function keyringShot(password = '', opts = {}) {
  const d = createKeyringDialog(document.body, opts);
  const input = d.element.querySelector('.keyring-input');
  if (password) { input.value = password; input.dispatchEvent(new Event('input')); }
  const copy = d.element.cloneNode(true);
  d.destroy();
  if (password) { copy.querySelector('.keyring-input').setAttribute('value', password); copy.querySelector('.dlg-foot .is-primary').removeAttribute('disabled'); }
  copy.setAttribute('open', '');
  return frame('sg-scrim', '', copy);
}
export function secureAccessShot({ remember = false, ...opts } = {}) {
  const d = createSecureAccessDialog(document.body, { interfaceText: 'KNX IP Secure Router (192.168.1.20:3671)', ...opts });
  if (remember) { const c = d.element.querySelector('.keyring-cert .form-check'); c.checked = true; c.dispatchEvent(new Event('change')); }
  const checked = !!d.element.querySelector('.keyring-cert .form-check')?.checked;
  const copy = d.element.cloneNode(true);
  d.destroy();
  if (checked) copy.querySelector('.keyring-cert .form-check').setAttribute('checked', '');
  copy.setAttribute('open', '');
  return frame('sg-scrim', '', copy);
}
export function backboneKeyShot({ key = '', file = '', remember = false, problem = '', ...opts } = {}) {
  const d = createBackboneKeyDialog(document.body, { cardText: 'Ethernet (192.168.1.50)', ...opts });
  const q = (s) => d.element.querySelector(s);
  if (file) {
    q('.backbone-key-file-name').textContent = file;
    q('.backbone-key-file .msg-btn:nth-of-type(2)').hidden = false;
    q('.backbone-key-file-password').closest('.secure-access-keyring-block').hidden = false;
    q('.backbone-key-input').disabled = true;
    d.element.querySelector('.dlg-foot .is-primary').disabled = false;
  }
  if (key) { const i = q('.backbone-key-input'); i.value = key; i.dispatchEvent(new Event('input')); }
  if (remember) { const c = q('.keyring-cert .form-check'); c.checked = true; c.dispatchEvent(new Event('change')); }
  if (problem) { const n = q('.secure-access-wrong'); n.textContent = problem; n.hidden = false; }
  const copy = d.element.cloneNode(true);
  d.destroy();
  const input = copy.querySelector('.backbone-key-input');
  if (key) input.setAttribute('value', key);
  if (key) copy.querySelector('.dlg-foot .is-primary').removeAttribute('disabled');
  if (file) { input.setAttribute('disabled', ''); copy.querySelector('.dlg-foot .is-primary').removeAttribute('disabled'); }
  if (remember) copy.querySelector('.keyring-cert .form-check').setAttribute('checked', '');
  copy.setAttribute('open', '');
  return frame('sg-scrim', '', copy);
}
export const certCamera = { supported: () => true, start: async () => () => {}, detect: async () => [] };
export const certNoCamera = { supported: () => false };
export const row = (...kids) => el('div', 'sg-row', {}, ...kids);
export function pageOf(ctx, items) {
  const body = el('div', 'page-body');
  ctx.appendItems(body, ctx.visible(items));
  return el('article', 'page', {}, body);
}
export const node = (ctx, id) => (function find(list) {
  for (const n of list) { if (n.id === id) return n; const f = n.children && find(n.children); if (f) return f; }
  return null;
})(ctx.S.model.dynamic);

export const SG_TODOS = [
  { id: '1', description: 'Taster Flur Ost: Wippe 3 auf Szene „Gäste“ umprogrammieren', status: 'Open' },
  { id: '2', description: 'Schaltobjekt Deckenlicht prüfen, reagiert verzögert', status: 'Open' },
  { id: '3', description: 'Beim Abnahmetermin klären, ob die Beschattung der Südfassade nach Sonnenstand oder nur nach Helligkeit gefahren werden soll, und ob die Windwarnung die Raffstores zusätzlich einfahren darf – danach die Logik im Wetter-Modul anpassen', status: 'Open' },
  { id: '4', description: 'Beschriftungsschilder im Verteiler ergänzen', status: 'Open' },
  { id: '5', description: 'Heizungsaktor: Ventil-Kennlinie mit Installateur abstimmen', status: 'Open' },
  { id: '6', description: 'Bewegungsmelder Gäste-WC einlernen', status: 'Accomplished' },
  { id: '7', description: 'Projekt an Elektriker übergeben', status: 'Accomplished' },
];
export const SG_REFS = { 1: { label: '1.1.12 Taster Flur Ost', kind: 'device' }, 2: { label: 'Schalten – Licht Decke', kind: 'comObject' }, 3: { label: '4 Beschattung Süd', kind: 'gaRange' }, 6: { label: 'Erdgeschoss › Gäste-WC', kind: 'space' } };
export const sgNoop = async () => null;
export function todoList(todos = SG_TODOS) {
  const host = el('div', 'sg-todo-host');
  const panel = createTodoPanel(host, { todos, refOf: (x) => SG_REFS[x.id] ?? null, onCreate: sgNoop, onUpdate: sgNoop, onRemove: sgNoop });
  return { host, panel };
}
export function sidebar(sections, style = 'height:560px') {
  const aside = el('aside', 'props', { style });
  for (const x of sections) {
    aside.append(html(`<section class="acc-section" data-section="${x.id}"${x.open ? ' data-open' : ''}><header class="props-head acc-head"><button class="acc-toggle" type="button"><span class="mdi mdi-${x.icon}"></span><span class="props-title">${x.title}</span>${x.badge !== undefined ? `<span class="tab-badge">${x.badge}</span>` : ''}</button>${x.plus ? '<span class="head-tools"><button class="tool-btn icon-only" type="button" title="Aufgabe hinzufügen"><span class="mdi mdi-plus"></span></button></span>' : ''}${x.tools ?? ''}${x.close ? '<button class="props-collapse" type="button" title="Ausblenden"><span class="mdi mdi-chevron-right"></span></button>' : ''}</header><div class="acc-body"></div></section>`));
    x.fill?.(aside.lastElementChild.querySelector('.acc-body'));
  }
  const acc = createAccordion(aside);
  return { aside, acc };
}

export const describePage = (ctx) => (pg) => ({
  key: pg.id, label: pg.title, icon: pg.icon, kids: pg.children, selected: pg.id === ctx.S.selected.params, kind: pg.kind,
  changed: ctx.ownChanged(pg.node), changedDeep: ctx.isChanged(pg.node), onSelect: () => {},
});
export function comTree(ctx) {
  const root = { key: 'root', title: ctx.S.model.name, icon: null, ...ctx.buildComTree(ctx.S.model.dynamic, false) };
  return ctx.treeList([root], (g) => ({
    key: g.key, label: g.title, icon: g.icon, count: allObjs(g).length, kids: g.groups, kind: g.key === 'root' ? 'root' : 'group',
    selected: g.key === 'CH_A', onSelect: () => {},
  }));
}

export function multiDemo() {
  const ctx = createDemoCtx();
  const m = ctx.S.model;
  const ROWS = [
    ['NAME', 'T_TEXT_L', 'Bezeichnung', 'Flur', 'Bad'],
    ['NUM', 'T_PCT', 'Helligkeit', '30', '60', { suffix: '%' }],
    ['FLOAT', 'T_FLOAT', 'Korrekturwert', '1.5', '-2'],
    ['TIME', 'T_TIME', 'Dauer', '60', '3725'],
    ['IP', 'T_IP', 'Zieladresse', '192.168.1.20', '10.0.0.7'],
    ['DATE', 'T_DATE', 'Stichtag', '2026-10-18', '2026-12-24'],
    ['SEL', 'T_MODE', 'Betriebsart', '0', '1'],
    ['CHECK', 'T_CHECK', 'Sperre', '1', '0'],
    ['RADIO', 'T_ONOFF', 'Rückfall', '0', '1', {}, 'own'],
    ['COLOR', 'T_COLOR', 'Farbe', '68 152 65', '200 30 30'],
    ['SLIDER', 'T_SLIDER', 'Dimmstufe', '60', '20'],
    ['SAME', 'T_U16', 'Anlaufzeit', '5', '5', { suffix: 's' }, 'own'],
  ];
  const nodes = (n) => [
    { t: 'sep', id: `S_L${n}`, text: 'Allgemein', hint: 'Headline' },
    ...ROWS.map(([k]) => ({ t: 'p', ref: `L${n}_${k}` })),
    { t: 'btn', id: `BT_L${n}`, text: 'Übernehmen', handler: 'apply', online: 'None' },
  ];
  for (const n of [2, 3]) {
    for (const [k, type, text, v2, v3, extra = {}, std] of ROWS) {
      const ref = `L${n}_${k}`;
      const value = n === 2 ? v2 : v3;
      m.params[ref] = { id: ref, pid: `P_${ref}`, name: ref, text, type, access: 'ReadWrite', value, ...extra };
      ctx.S.values[ref] = value;
      ctx.S.defaults[ref] = std === 'own' ? value : v3;
    }
  }
  m.dynamic = [...m.dynamic, { t: 'pb', id: 'PG_LOG', text: 'Logiken', name: 'Logs', children: [
    { t: 'pb', id: 'PG_L2', text: 'Logik 2', name: 'L2', children: nodes(2) },
    { t: 'pb', id: 'PG_L3', text: 'Logik 3', name: 'L3', children: nodes(3) },
  ] }];
  ctx.S.pages = ctx.buildPages(m.dynamic);
  ctx.S.expanded = new Set(['PG_LOG']);
  ctx.S.selected.params = 'PG_L3';
  ctx.S.multi = { ids: ['PG_L2', 'PG_L3'], anchor: 'PG_L2', active: 'PG_L3' };
  ctx.S.split.tab = 'params';
  ctx.S.split.selected.params = 'PG_L3';
  ctx.S.split.multi = ctx.S.multi;
  const lead = multiOf(ctx.S, flatPages(ctx.S.pages));
  return {
    path: [m.name, ...commonPath(ctx.S.pages, lead).map((p) => p.title), '...'].join(' > '),
    tree: () => el('div', 'tree', { role: 'tree' }, ctx.treeList(ctx.S.pages, (pg) => ({
      key: pg.id, label: pg.title, icon: pg.icon, kids: pg.children, selected: lead.some((x) => x.id === pg.id), active: pg.id === ctx.S.selected.params,
      kind: pg.kind, changed: false, changedDeep: false, onSelect: () => {} }))),
    page(host) {
      ctx.splitBody = () => host; ctx.splitShown = () => true; ctx.mainShown = () => false;
      ctx.renderParamsContent(host, 'split');
      return () => ctx.paintHighlights('split');
    },
  };
}

export const toolBtn = (icon, text, cls = '') => html(`<button class="tool-btn ${cls}" type="button"><span class="mdi mdi-${icon}"></span><span class="tool-btn-text">${text}</span></button>`);
export const SPLIT_TITLES = { h: 'Unten einen zweiten Bereich mit eigenem Reiter zeigen (Kanäle, Kommunikationsobjekte, Parameter, Speicher)',
  v: 'Rechts einen zweiten Bereich mit eigenem Reiter zeigen (Kanäle, Kommunikationsobjekte, Parameter, Speicher)' };
export const splitBtn = (props = {}) => createSplitButton({ on: false, dir: 'h', titles: SPLIT_TITLES, ...props });
export const dropBtn = (cls = '', disabled = false) => html(`<button class="tool-btn tool-btn-menu ${cls}" type="button" aria-haspopup="menu" aria-expanded="${cls === 'is-open'}"${disabled ? ' disabled' : ''}><span class="mdi mdi-console"></span><span class="tool-btn-text">Konsole öffnen</span><span class="mdi mdi-chevron-down tool-btn-menu-chevron" aria-hidden="true"></span></button>`);
export const splitForce = (sb, state) => { force(sb.drop, state); return sb.element; };
export const splitOpen = (sb) => { sb.drop.classList.add('is-open'); sb.drop.setAttribute('aria-expanded', 'true'); return sb.element; };
export const tabSeq = (() => { let n = 0; return () => `sg-tab-${++n}`; })();
export function shellTab(active, icon, title, closable, extra = {}) {
  return createShellTab({ key: tabSeq(), icon, title, active, onClose: closable ? () => {} : undefined, ...extra });
}
export function deviceTabs(active = 'params', { inactiveArea = false, hover = null, search = null, attr = 'data-tab', cls = 'device-tabs', badges = { channels: '3', coms: '7' } } = {}) {
  const nav = el('nav', cls + (inactiveArea ? ' is-inactive-area' : ''), { role: 'tablist' }, el('span', 'spacer'));
  const bar = createDeviceTabBar(nav, { attr, tab: active, developer: true, badge: (k) => badges[k] ?? '' });
  if (hover) force(bar.buttons().find((b) => b.getAttribute(attr) === hover), 'hover');
  if (search) nav.append(search);
  return nav;
}
export const searchSeq = { n: 0 };
export function searchBox(history, value) {
  const id = `sg-search-${++searchSeq.n}`;
  const box = el('div', 'search-box', { 'data-history': history }, el('input', '', { id, type: 'text', placeholder: 'Suchen', autocomplete: 'off', spellcheck: 'false' }));
  createSearchBox(box, { value, onChange: () => {} });
  return box;
}
export const SEARCH_FIELDS = [
  { key: 'nr', label: 'Nummer des Telegramms', kind: 'num', desc: 'Laufende Nummer in der Aufzeichnung' },
  { key: 'zeit', aliases: ['time'], label: 'Zeitstempel', kind: 'text', desc: 'Zeitpunkt des Telegramms als angezeigter Text' },
  { key: 'pa', aliases: ['quelle'], label: 'Absender', kind: 'pa', desc: 'Absender und Ziel bei Einzeladressierung' },
  { key: 'ga', aliases: ['ziel'], label: 'Gruppenadresse', kind: 'ga', desc: 'Zieladresse von Gruppentelegrammen' },
  { key: 'name', label: 'Name der Gruppenadresse', kind: 'text', desc: 'Name der Gruppenadresse aus dem Projekt' },
  { key: 'dpt', label: 'Datenpunkttyp', kind: 'text', desc: 'Datenpunkttyp der Gruppenadresse' },
  { key: 'wert', aliases: ['value'], label: 'Wert', kind: 'text', desc: 'Dekodierter Wert des Telegramms' },
];
export function helpBox(value, extra = {}) {
  const id = `sg-search-${++searchSeq.n}`;
  const box = el('div', 'search-box', { 'data-history': 'help' }, el('input', '', { id, type: 'text', placeholder: 'Suchen', autocomplete: 'off', spellcheck: 'false' }));
  createSearchBox(box, { value, fields: SEARCH_FIELDS, gaStyle: 'ThreeLevel', ...extra });
  return box;
}

export function readTokens() {
  const out = [];
  const visit = (sheet) => {
    let rules;
    try { rules = sheet.cssRules; } catch { return; }
    for (const r of rules) {
      if (r.styleSheet) visit(r.styleSheet);
      else if (r.selectorText === ':root') {
        for (let i = 0; i < r.style.length; i++) {
          const name = r.style[i];
          if (name.startsWith('--')) out.push({ name, value: r.style.getPropertyValue(name).trim() });
        }
      }
    }
  };
  for (const s of [...document.styleSheets, ...document.adoptedStyleSheets]) visit(s);
  return out;
}
export const tokenGroup = (name) => (name.startsWith('--color-') ? 'tokens-farben' : /^--(font-|line-height)/.test(name) ? 'tokens-schrift' : 'tokens-masse');

export function tokenTable(group) {
  const list = readTokens().filter((t) => tokenGroup(t.name) === group);
  const box = el('div', `sg-tokens sg-tokens--${group}`);
  for (const t of list) {
    let swatch;
    if (group === 'tokens-farben') swatch = el('span', 'sg-swatch', { style: `background:var(${t.name})` });
    else if (group === 'tokens-schrift') {
      const prop = t.name.startsWith('--font-size') ? 'font-size' : t.name.startsWith('--font-weight') ? 'font-weight' : t.name.startsWith('--font-family') ? 'font-family' : 'line-height';
      swatch = el('span', 'sg-font', { style: `${prop}:var(${t.name})`, text: prop === 'line-height' ? 'Zeile 1\nZeile 2' : 'Schriftprobe Äg 123' });
    } else swatch = el('span', 'sg-bar-track', {}, el('span', 'sg-bar', { style: `width:var(${t.name})` }));
    box.append(el('div', 'sg-token', { 'data-token': t.name },
      el('code', 'sg-token-name', { text: t.name }), swatch, el('span', 'sg-token-value', { text: t.value })));
  }
  return box;
}

export const sgSpace = (id, type, name, extra = {}) => ({ id, type, name, number: '', description: '', usage: '', spaces: [], ...extra });
export const SG_SPACES = [
  sgSpace('haus', 'building', 'Haus', { description: 'Einfamilienhaus', spaces: [
    sgSpace('eg', 'floor', 'Erdgeschoss', { number: '0', spaces: [
      sgSpace('wohnen', 'room', 'Wohnzimmer', { usage: 'livingroom', number: '0.01', description: 'mit Terrassentür' }),
      sgSpace('kueche', 'room', 'Küche', { usage: 'kitchen', number: '0.02', description: 'Kochinsel' }),
      sgSpace('flur', 'corridor', 'Flur', { usage: 'corridor', number: '0.03' }),
      sgSpace('technik', 'room', 'Haustechnik', { usage: 'technical', number: '0.04', spaces: [sgSpace('vt', 'cabinet', 'Verteiler EG', { number: 'UV1' })] }),
      sgSpace('garage', 'room', 'Garage', { usage: 'garage', number: '0.05' }),
    ] }),
    sgSpace('og', 'floor', 'Obergeschoss', { number: '1', spaces: [
      sgSpace('schlaf', 'room', 'Schlafzimmer', { usage: 'bedroom', number: '1.01' }),
      sgSpace('kinder', 'room', 'Kinderzimmer', { usage: 'nursery', number: '1.02' }),
      sgSpace('bad', 'room', 'Bad', { usage: 'bathroom', number: '1.03' }),
    ] }),
    sgSpace('garten', 'room', 'Garten', { usage: 'garden' }),
  ] }),
];
export const SG_DEVICES = [
  { id: 'd1', name: 'Präsenzmelder Bad', address: '1.1.7', space: null },
  { id: 'd2', name: 'Schaltaktor 8fach', address: '1.1.2', space: 'vt' },
];
export function buildingsDemo(sel) {
  const B = createProjectBuildings({
    hashOf: () => '#', deviceLabel: (x) => `${x.address} ${x.name}`,
    deviceNode: (x) => ({ key: `dev:${x.id}`, label: `${x.address} ${x.name}`, ...DEVICE_ICON_PROPS, drag: x.id }),
  });
  return { B, d: { id: 'p', project: { name: 'Wohnhaus', buildings: { spaces: SG_SPACES }, devices: SG_DEVICES }, sel } };
}
export function menuImage(tree, hostEl, key, frameEl, at, hoverIdx) {
  hostEl.querySelector(`[data-key="${key}"]`).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 0, clientY: 0 }));
  const m = document.querySelector('body > .topology-menu');
  if (!m) return;
  const copy = m.cloneNode(true);
  tree.closeMenu();
  copy.style.left = `${at[0]}px`;
  copy.style.top = `${at[1]}px`;
  if (hoverIdx != null) force(copy.querySelectorAll('.topology-menu-item')[hoverIdx], 'hover');
  frameEl.append(copy);
}

export function writeValueShot(opts, pressed) {
  const d = openWriteValueDialog(document.body, { label: '1/0/2 Licht Flur schalten', choices: [{ id: 'DPST-9-1', label: '9.001 Temperatur (°C)' }, { id: 'DPST-3-7', label: '3.007 Dimmen' }], values: () => null, convert: () => ({ error: 'x' }), ...opts });
  const copy = d.element.cloneNode(true);
  d.destroy();
  copy.setAttribute('open', '');
  copy.style.position = 'static';
  copy.style.margin = '0';
  if (pressed != null) copy.querySelectorAll('.write-value-key')[pressed]?.classList.add('is-pressed');
  return frame('sg-scrim', 'width:592px', copy);
}

export const KO_DEMO_COLUMNS = [{ key: 'nr', title: 'Nummer', cls: 'nr' }, { key: 'name', title: 'Name' }, { key: 'k', title: 'K', cls: 'flag' }, { key: 'l', title: 'L', cls: 'flag' }, { key: 'dpt', title: 'Datentyp' }];
export const koDemoRow = (r) => ({
  tr: el('tr', [r.selected && 'selected', r.cls].filter(Boolean).join(' '), r.hover ? { 'data-force': 'hover' } : {}),
  cells: { nr: el('span', '', {}, el('span', 'mdi mdi-swap-horizontal-bold'), r.nr), name: r.name, k: r.k ?? '', l: r.l ?? '', dpt: r.dpt },
  changed: new Set(r.changed ?? []),
});

export const updateDemoState = (over = {}) => ({ enabled: true, channel: 'release', distribution: 'installer', current: '2026.12.01-1200', latest: { version: '2026.12.14-0930', tag: '2026.12.14-0930', url: 'https://github.com/OpenKNX/suite/releases/tag/2026.12.14-0930' },
  newer: 1, listUrl: 'https://github.com/OpenKNX/suite/releases', checkedAt: Date.UTC(2026, 11, 15, 8, 30), checking: false, error: null, install: { possible: true, state: 'idle', percent: 0, error: '', installing: false }, ...over });
export function updateDemoStatus(state, { check = false } = {}) {
  const none = async () => state;
  const client = { state: async () => state, check: async () => ({ ...state, newer: 0, latest: null }), download: none, cancel: none, install: none };
  const status = createUpdateStatus(client, { delay: () => 0, cancelDelay() {}, doc: null });
  status.load().then(() => (check ? status.check() : null)).catch(() => {});
  return status;
}
export const updateDemoFixed = (state) => ({ state, phase: 'idle', subscribe: () => () => {}, load: async () => state, check: async () => state, download: async () => state, cancel: async () => state, install: async () => state });
