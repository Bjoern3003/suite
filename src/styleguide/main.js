import { el } from '../shared/ui/dom.js';
import { installOverlayScrollbars } from '../shared/ui/overlay-scrollbar.js';
import { createTooltips } from '../shared/ui/tooltip.js';
import { createDemoCtx } from './demo.js';
import { createShellTab, renderShellTabs } from '../shared/ui/shell-tab.js';
import { createTabScroller } from '../shared/ui/tab-scroller.js';
import { createToolbarFit } from '../shared/ui/toolbar-fit.js';
import { createNavList } from '../shared/ui/side-nav.js';
import { SECTIONS, sectionsOf } from './sections.js';
import { GRUPPEN, bereichOf, gruppeOf, dokuPfad } from './bereiche.js';
import { parseRoute, hashOf, gleicheSeite, DPT_SEITE } from './route.js';
import { buildDptAll } from './dpt-all.js';

function memoryStorage() {
  const m = new Map();
  return {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => (m.has(String(k)) ? m.get(String(k)) : null),
    setItem: (k, v) => { m.set(String(k), String(v)); },
    removeItem: (k) => { m.delete(String(k)); },
    clear: () => m.clear(),
  };
}
Object.defineProperty(window, 'localStorage', { value: memoryStorage(), configurable: true });
installOverlayScrollbars();
createTooltips();

const FORCE = [
  [/:hover(?![\w-])/g, '[data-force~="hover"]'],
  [/:focus-visible(?![\w-])/g, '[data-force~="focus-visible"]'],
  [/:focus-within(?![\w-])/g, '[data-force~="focus-within"]'],
  [/:focus(?![\w-])/g, '[data-force~="focus"]'],
];
export function forceStates(sheets = [...document.styleSheets, ...document.adoptedStyleSheets]) {
  let n = 0;
  const visit = (sheet) => {
    let rules;
    try { rules = sheet.cssRules; } catch { return; }
    for (let i = rules.length - 1; i >= 0; i--) {
      const r = rules[i];
      if (r.styleSheet) visit(r.styleSheet);
      else if (r.cssRules && !r.selectorText) visit(r);
      else if (r.selectorText && /:(hover|focus)/.test(r.selectorText)) {
        const sel = FORCE.reduce((s, [re, rep]) => s.replace(re, rep), r.selectorText);
        sheet.insertRule(`${sel} { ${r.style.cssText} }`, i + 1);
        n++;
      }
    }
  };
  for (const s of sheets) visit(s);
  return n;
}

function snapButtons() {
  document.querySelectorAll('#sg-main .tool-btn:not(.icon-only)').forEach((b) => {
    b.style.minWidth = '';
    const w = b.getBoundingClientRect().width;
    if (w) b.style.minWidth = `${Math.ceil(w)}px`;
  });
}

const readRoute = () => parseRoute(location.hash);
const navigiere = (hash) => { if (location.hash === hash) onHash(); else location.hash = hash; };
let route = null;
let navList = null;

function buildMenu() {
  document.getElementById('sg-logo-box').append(document.getElementById('sg-logo-img').content.firstElementChild.cloneNode(true));
  const gruppe = route.page === 'bereich' ? gruppeOf(route.bereich) : GRUPPEN.find((g) => g.key === route.page);
  const gruppenHash = (g) => (g.key === 'start' ? '#/' : g.key === DPT_SEITE ? `#/${DPT_SEITE}` : hashOf(g.bereiche[0]));
  const tab = (g, cls = '') => createShellTab({ key: g.key, icon: g.icon, title: g.title, active: g.key === gruppe?.key, cls, drag: null, onClick: () => navigiere(gruppenHash(g)) });
  const sc = createTabScroller(document.getElementById('sg-tabs'));
  const [start, ...rest] = GRUPPEN;
  renderShellTabs(sc, rest.slice(0, -1).map((g) => tab(g)), [tab(rest.at(-1))], { fixedLeft: [tab(start, 'is-home')] });
  const bar = document.getElementById('sg-bereiche');
  const tools = document.getElementById('sg-knoepfe');
  bar.hidden = !gruppe?.bereiche.length;
  if (!bar.hidden) document.documentElement.dataset.leiste = '1';
  for (const key of gruppe?.bereiche ?? []) {
    const bb = bereichOf(key);
    const on = key === route.bereich;
    const node = el('button', `tool-btn${on ? ' is-pressed' : ''}`, { type: 'button', 'aria-pressed': String(on), 'data-bereich': key, 'data-fit-prio': on ? '1' : '0' },
      el('span', `mdi mdi-${bb.icon}`, { 'aria-hidden': 'true' }), el('span', '', { text: bb.title }));
    node.addEventListener('click', () => navigiere(hashOf(key)));
    tools.append(node);
  }
  if (!bar.hidden) createToolbarFit(tools);
}

function buildOverview(main) {
  main.className += ' sg-main--start';
  main.append(el('header', 'sg-title', {}, el('h1', '', { text: 'OpenKNX Suite – Designsystem' }),
    el('p', '', { text: 'Lebende Musterseite: jede Komponente aus src/shared/design/components mit den echten Modulen aus src/shared/ui in ihren Zuständen. Die Bereiche entsprechen den Ordnern der Doku unter src/shared/design/komponenten/ (Index: src/shared/design/DESIGN.md). Anlehnung an die ETS6.' })));
  const kachel = (href, key, icon, title, intro, zahl) => el('a', 'sg-bereich', { href, 'data-bereich': key },
    el('span', 'sg-bereich-kopf', {}, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('strong', '', { text: title })),
    el('span', 'sg-bereich-intro', { text: intro }), el('span', 'sg-bereich-zahl', { text: zahl }));
  for (const g of GRUPPEN.filter((x) => x.bereiche.length)) {
    const grid = el('div', 'sg-bereiche');
    for (const key of g.bereiche) {
      const b = bereichOf(key);
      const n = sectionsOf(key).length;
      grid.append(kachel(hashOf(key), key, b.icon, b.title, b.intro, n ? `${n} ${n === 1 ? 'Abschnitt' : 'Abschnitte'}` : 'noch keine Abschnitte (nur Doku)'));
    }
    main.append(el('h2', 'sg-gruppe', { text: g.title }), grid);
  }
  main.append(el('h2', 'sg-gruppe', { text: 'Datenpunkttypen' }), el('div', 'sg-bereiche', {},
    kachel(`#/${DPT_SEITE}`, DPT_SEITE, 'format-list-numbered', 'Alle Datenpunkttypen', 'Jeder Datenpunkttyp der Spezifikation mit der echten Eingabe, dem gelesenen Wert und den Oktetten.', 'eigene Seite')));
  const tokens = ['tokens-farben', 'tokens-schrift', 'tokens-masse'];
  main.append(el('p', 'sg-start-hinweis', {}, el('span', '', { text: 'Token-Tafeln (Farben, Schrift, Maße) stehen im Bereich Grundlagen: ' }),
    ...tokens.flatMap((n, i) => [i ? el('span', '', { text: ' · ' }) : null, el('a', 'sg-start-link', { href: hashOf('grundlagen', n), text: SECTIONS.find((s) => s.name === n).title })].filter(Boolean))));
  main.append(el('p', 'sg-start-hinweis', { text: 'Adressen: #/<bereich> und #/<bereich>/<abschnitt>.' }));
}

function buildBereich(main, nav, env) {
  const b = bereichOf(route.bereich);
  main.className += ' sg-main--bereich';
  nav.hidden = false;
  main.append(el('header', 'sg-title', {}, el('h1', '', { text: b.title }), el('p', '', { text: b.intro })));
  const list = sectionsOf(b.key);
  if (!list.length) main.append(el('p', 'sg-leer', { text: `Dieser Bereich hat noch keine Muster auf der Musterseite; die Beschreibung steht in der Doku unter ${dokuPfad(b.key)}/.` }));
  navList = createNavList({ title: b.title, items: list.map((s) => ({ id: s.name, icon: b.icon, title: s.title })), selected: null, onSelect: (id) => navigiere(hashOf(b.key, id)) });
  navList.element.querySelectorAll('.view-nav-item').forEach((r) => { r.title = r.textContent; });
  nav.append(navList.element);
  for (const s of list) {
    const body = el('div', 'sg-body');
    const section = el('section', 'sg-section', { id: `sg-${s.name}`, 'data-section': s.name },
      el('header', 'sg-head', {}, el('h2', '', { text: s.title }), el('code', 'sg-file', { text: s.css })),
      el('p', 'sg-doku', {}, el('span', '', { text: 'Doku: ' }), el('code', '', { text: dokuPfad(s.doku) })),
      el('p', 'sg-intro', { text: s.intro }),
      el('p', 'sg-api', {}, el('span', '', { text: 'API: ' }), el('code', '', { text: s.api })),
      body);
    main.append(section);
    const after = s.build(body, env);
    if (typeof after === 'function') env.after.push(after);
  }
}

function springe(name) {
  navList?.select(name);
  const target = name && document.getElementById(`sg-${name}`);
  if (target) target.scrollIntoView(); else if (!name) window.scrollTo(0, 0);
}

function onHash() {
  const next = readRoute();
  if (!gleicheSeite(next, route)) { location.reload(); return; }
  route = next;
  if (route.page === 'bereich') springe(route.abschnitt);
  else window.scrollTo(0, 0);
}

async function start() {
  document.documentElement.dataset.building = '1';
  if (document.readyState !== 'complete') await new Promise((r) => addEventListener('load', r, { once: true }));
  forceStates();

  route = readRoute();
  document.documentElement.dataset.page = route.page;
  if (route.bereich) document.documentElement.dataset.bereich = route.bereich;
  buildMenu();
  addEventListener('hashchange', onHash);

  const main = document.getElementById('sg-main');
  const nav = document.getElementById('sg-nav');
  main.replaceChildren();
  if (route.page === DPT_SEITE) {
    main.className += ' sg-main--wide';
    const info = buildDptAll(main);
    main.dataset.page = DPT_SEITE;
    main.dataset.count = String(info.count);
    delete document.documentElement.dataset.building;
    document.documentElement.dataset.ready = '1';
    return;
  }
  if (route.page === 'start') {
    buildOverview(main);
    delete document.documentElement.dataset.building;
    document.documentElement.dataset.ready = '1';
    return;
  }
  const env = { ctx: null, after: [] };
  env.ctx = createDemoCtx({ render: () => {} });
  buildBereich(main, nav, env);

  void document.body.offsetHeight;
  await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(() => r()));
  for (const fn of env.after) await fn();
  snapButtons();
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  document.activeElement?.blur?.();
  delete document.documentElement.dataset.building;
  route = readRoute();
  springe(route.abschnitt);
  document.documentElement.dataset.ready = '1';
}

start();
