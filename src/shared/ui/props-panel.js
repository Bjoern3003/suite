import { fmt, dptLabel, atStandard, standardOf } from '../core/logic.js';
import { activeParamRefs } from '../core/memory.js';
import { snapshot, appTitle, deviceItem, productName } from '../device/state.js';
import { realCount } from '../core/model.js';
import { sizeText, valueText, checkboxChecked } from '../core/format.js';
import { textBytes, textFit, textWarning, charsetText, paramStored, zeroTerminated } from '../core/charset.js';
import { deviceCharset } from './settings-view.js';
import { effectiveCom, comRef, comName, comFunctionText } from '../core/com-settings.js';
import { comKey } from '../core/group-addresses.js';
import { dptFacts } from '../core/dpt-spec.js';
import { linkedGas, linkedNames } from './ko-table.js';
import { el, $ } from './dom.js';
import { createAccordion } from './accordion.js';
import { assignNote } from './model-notes.js';
import { createTodoPanel, todoPanelProps } from './todo-panel.js';
import { createHistoryPanel } from './history-panel.js';
import { createOpsPanel } from './ops-panel.js';
import { t, tn, locale, decSep } from './i18n.js';
import { displayManufacturer } from '../core/meta.js';

export const emptyNote = (txt = t('Keine Details')) => el('div', 'props-empty', { text: txt });

export function dlist(pairs) {
  const dl = el('dl', 'details-list');
  for (const [k, v, tip] of pairs) {
    if (v === undefined || v === null || v === '') continue;
    dl.append(el('dt', '', { text: k, ...(tip && { title: tip }) }), el('dd', '', {}, v instanceof Node ? v : document.createTextNode(String(v))));
  }
  return dl;
}

const specNum = (n) => (+n.toPrecision(12)).toLocaleString(locale(), { maximumFractionDigits: 12 });
export const dptRows = (dpt) => {
  const f = dptFacts(dpt);
  if (!f) return [];
  const u = (x) => (x.unit ? ` ${x.unit}` : '');
  return [[t('Datenformat'), f.format], [t('Wertebereich'), f.range ? `${specNum(f.range.min)} … ${specNum(f.range.max)}${u(f.range)}` : null],
    [t('Auflösung'), f.resolution ? `${specNum(f.resolution.value)}${u(f.resolution)}` : null]];
};
export const dsec = (title, pairs) => { const dl = dlist(pairs); return dl.children.length ? el('section', 'details-section', {}, el('h3', '', { text: title }), dl) : null; };

function displayOf(p, ty, v) {
  if (ty?.kind === 'enum') { const e = ty.enums.find((x) => x.v === v); return e ? `${e.text} (${v})` : v; }
  if (ty?.kind === 'checkbox') return checkboxChecked(v) ? t('aktiv ({v})', { v }) : t('inaktiv ({v})', { v: v ?? '' });
  if (v === '' || v === undefined || v === null) return t('(leer)');
  const text = valueText(ty, v, decSep()) + (p.suffix ? ' ' + p.suffix : '');
  return ty?.kind === 'time' && text !== String(v) ? `${text} (${v})` : text;
}

export function createPropsPanel(ctx) {
  function paramDetails(ref) {
    const p = ctx.S.model.params[ref];
    if (!p) return emptyNote();
    const ty = ctx.S.model.types[p.type];
    const range = ty && Number.isFinite(ty.min) && Number.isFinite(ty.max) ? `${ty.min} … ${ty.max}` + (ty.step ? ` ${t('(Schritt {step})', { step: ty.step })}` : '') : null;
    let enums = null;
    if (ty?.kind === 'enum') {
      const setter = ctx.sideSetter?.(ref);
      enums = el('ul', 'enum-list' + (setter ? ' is-pickable' : ''), setter ? { role: 'listbox' } : {});
      for (const e of ty.enums) {
        const cur = e.v === ctx.S.values[ref];
        const li = el('li', cur ? 'current' : '', setter ? { role: 'option', tabindex: '0', 'aria-selected': cur ? 'true' : 'false' } : {}, el('code', '', { text: e.v }), el('span', '', { text: ' ' + e.text }));
        if (setter) {
          const pick = () => setter(e.v);
          li.addEventListener('click', pick);
          li.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(); } });
        }
        enums.append(li);
      }
    }
    let text = [];
    let warning = null;
    if (ty?.kind === 'text') {
      const cs = deviceCharset(ctx);
      const max = ty.size ? Math.max(0, Math.floor(ty.size / 8) - (zeroTerminated(ctx.S.model) ? 1 : 0)) : null;
      const stored = paramStored(ctx.S.model, ref);
      const used = stored ? textBytes(ctx.S.values[ref], cs.charset).bytes : textFit(ctx.S.values[ref], max ?? undefined, cs.charset, { stored }).bytes;
      const w = textWarning(ctx.S.values[ref], max ?? undefined, cs.charset, { t, label: charsetText(cs, t), stored });
      if (w) warning = el('span', 'details-warning', {}, el('span', 'ui-icon mdi mdi-alert', { 'aria-hidden': 'true' }), el('span', 'details-warning-text', { text: w }));
      text = stored ? [
        [t('Länge'), max !== null ? tn(max, '1 Byte', '{n} Byte') : null],
        [t('Belegt'), max !== null ? tn(max, '{used} von 1 Byte', '{used} von {max} Byte', { used, max }) : tn(used, '1 Byte', '{n} Byte')],
        [t('Zeichensatz'), charsetText(cs, t)],
      ] : [
        [t('Länge'), max !== null ? tn(max, '1 Zeichen', '{n} Zeichen') : null],
        [t('Belegt'), max !== null ? tn(max, '{used} von 1 Zeichen', '{used} von {max} Zeichen', { used, max }) : tn(used, '1 Zeichen', '{n} Zeichen')],
      ];
    }
    const invalidMsg = ctx.validityMessage?.(ref);
    const invalid = invalidMsg ? el('span', 'details-warning is-error', {}, el('span', 'ui-icon mdi mdi-alert-circle', { 'aria-hidden': 'true' }),
      el('span', 'details-warning-text', { text: t('ungültig: {message}', { message: invalidMsg }) })) : null;
    const shown = fmt(ctx.S.model, ctx.S.values, p.text, p.tpr);
    return el('div', 'details', {},
      el('header', 'details-head', {}, el('h2', '', { text: shown.trim() ? shown : p.name }), el('div', 'muted', { text: 'Parameter' })),
      dsec(t('Wert'), [[t('Aktuell'), displayOf(p, ty, ctx.S.values[ref])], [t('Warnung'), warning], [t('Prüfung'), invalid], [t('Standard'), displayOf(p, ty, standardOf(ctx.S.model, ctx.S.defaults, ref))], [t('Zugriff'), p.access]]),
      dsec(t('Typ'), [[t('Name'), ty?.name], [t('Art'), ty ? ty.kind + (ty.ui ? ' · ' + ty.ui : '') + (ty.kind === 'color' && ty.space ? ' · ' + ty.space : '') : null], [t('Größe'), ty?.size ? sizeText(ty.size) : null], ...text, [t('Bereich'), range], [t('Einheit'), p.suffix], [t('Muster'), ty?.pattern], [t('Werte'), enums]]),
      dsec(t('Kennungen'), [[t('Name'), p.name], ['ParameterRef', p.id], ['Parameter', p.pid], ['ParameterType', p.type]]),
    );
  }

  const prioText = (p, project) => (project ? ({ Low: t('Niedrig'), High: t('Hoch'), Alert: t('Alarm') })[p || 'Low'] ?? p : p);

  function comDetails(id) {
    const base = ctx.S.model.coms[id];
    if (!base) return emptyNote();
    const own = ctx.projectLinks?.()?.coms?.[comRef(ctx.S.appId, id)];
    const c = own ? effectiveCom(base, own) : base;
    const f = c.flags;
    const flags = [[t('K'), f.c], [t('L'), f.r], [t('S'), f.w], [t('Ü'), f.t], [t('A'), f.u], [t('I'), f.i]].map(([k, on]) => (on ? k : '-')).join(' ');
    const name = comName(ctx.S.model, ctx.S.values, c);
    const pl = ctx.projectLinks?.();
    return el('div', 'details', {},
      el('header', 'details-head', {}, el('h2', '', { text: c.number + ': ' + name }), el('div', 'muted', { text: t('Kommunikationsobjekt') })),
      dsec(t('Objekt'), [[t('Nummer'), c.number], [t('Name'), name], [t('Funktion'), comFunctionText(ctx.S.model, ctx.S.values, c)], [t('Beschreibung'), c.desc], [t('Länge'), c.size], [t('Datenpunkttyp'), c.dpt ? `${pl?.dptText ? pl.dptText(c.dpt, { withNumber: true }) : dptLabel(c.dpt)} (${c.dpt})` : null], ...dptRows(c.dpt), [t('Flags'), flags], [t('Priorität'), prioText(c.prio, !!ctx.projectLinks?.())]]),
      linkSection(id),
      dsec(t('Kennungen'), [[t('Name'), c.name], ['ComObjectRef', c.id], ['ComObject', c.oid]]),
    );
  }

  function linkSection(id) {
    const pl = ctx.projectLinks?.();
    const key = pl ? comKey(ctx.S.appId, ctx.S.model.coms[id]?.oid) : null;
    if (!pl || !key) return null;
    const gas = linkedGas(pl, key);
    return dsec(t('Verknüpfungen'), [[t('Verbunden mit'), linkedNames(gas)], [t('Gruppenadressen'), gas.map((g) => g.text).join(', ')], [t('Anzahl der Verknüpfungen'), String(gas.length)]]);
  }

  function appInfo() {
    const m = ctx.S.model;
    const it = deviceItem(ctx.S);
    return el('div', 'details', {},
      el('header', 'details-head', {}, el('h2', '', { text: appTitle(ctx.S) }), el('div', 'muted', { text: displayManufacturer(ctx.S.meta.manufacturerId, ctx.S.meta.manufacturer, ctx.S.model?.number) ?? '' })),
      dsec(t('Applikation'), [[t('Nummer'), m.number], [t('Version'), `${m.version >> 4}.${m.version & 15} (${m.version})`], [t('Maskenversion'), m.mask], [t('Sprache'), m.lang], [t('Kennung'), m.id]]),
      dsec(t('Produkt'), [[t('Name'), productName(ctx.S, it)], [t('Bestellnummer'), it?.product?.orderNumber], [t('Medientyp'), it?.medium?.join(',')], [t('Datei'), ctx.S.meta.file]]),
      dsec(t('Einstellungen'), [[t('Geänderte Parameter'), Object.keys(snapshot(ctx.S).values).length], [t('Zuletzt gespeichert'), ctx.S.savedAt ? new Date(ctx.S.savedAt).toLocaleString(locale()) : t('noch nicht')]]),
      m.warnings.length || assignNote(ctx.S) ? dsec(t('Hinweise'), [...(m.warnings.length ? [[t('Nicht unterstützt'), m.warnings.join(', ')]] : []), ...(assignNote(ctx.S) ? [[t('Zuweisungen'), assignNote(ctx.S)]] : [])]) : null,
    );
  }

  function appStats() {
    const m = ctx.S.model;
    const n = (x) => (x ?? 0).toLocaleString(locale());
    const P = Object.values(m.params);
    const K = Object.values(m.coms);
    const active = activeParamRefs(m, ctx.S.values);
    const pids = (list) => new Set(list.map((p) => p.pid)).size;
    const countPages = (pages) => pages.reduce((s, p) => s + 1 + countPages(p.children), 0);
    const app = ctx.S.meta.apps.find((x) => x.id === ctx.S.appId);
    return el('div', 'details', {},
      el('header', 'details-head', {}, el('h2', '', { text: appTitle(ctx.S) }), el('div', 'muted', { text: t('Statistik') })),
      dsec(t('Parameter'), [
        [t('Anzahl'), n(realCount(m.params, 'pid'))], [t('ParameterRefs (Varianten)'), n(P.length)],
        [t('davon in Modul-Instanzen'), n(P.filter((p) => p.tid).length)],
        [t('Aktiv (aktuelle Einstellung)'), n(pids(P.filter((p) => active.has(p.id) && p.access !== 'None')))],
        [t('Geändert'), n(pids(P.filter((p) => !atStandard(ctx.S.model, ctx.S.defaults, p.id, ctx.S.values[p.id]))))],
        [t('Parametertypen'), n(Object.keys(m.types).length)],
      ]),
      dsec(t('Kommunikationsobjekte'), [
        [t('Anzahl'), n(realCount(m.coms, 'oid'))], [t('ComObjectRefs (Varianten)'), n(K.length)],
        [t('Aktiv (aktuelle Einstellung)'), n(ctx.countComs(m.dynamic))],
      ]),
      dsec(t('Struktur (aktuelle Einstellung)'), [
        [t('Kanäle'), n(ctx.buildChannels().length)], [t('Parameterseiten'), n(countPages(ctx.buildPages(m.dynamic)))],
        [t('Berechnungen (ParameterCalculations)'), n(m.calcs?.length)],
      ]),
      dsec(t('Speicher'), (m.segments ?? []).map((s) => [s.name, tn(s.size, '1 Byte', '{n} Byte', { n: n(s.size) })])),
      dsec(t('Inhalte'), [
        [t('Sprachen'), n(new Set([app?.defaultLanguage, ...(app?.languages ?? [])].filter(Boolean)).size)],
        [t('Hilfetexte'), n(m.helpContexts?.length)], [t('Icons'), n(m.iconNames?.length)],
      ]),
    );
  }

  let savedTabs = null;
  function effectivePrjTab(custom) {
    if (!custom?.length) return ctx.P.prjTab;
    if (ctx.P.prjTab === 'details') ctx.P.prjTab = 'info';
    if (custom.some(([k, , , o]) => k === ctx.P.prjTab && !o?.disabled)) return ctx.P.prjTab;
    return (custom.find(([, , , o]) => !o?.disabled) ?? custom[0])[0];
  }
  function fullTextTip(b) {
    const label = b.querySelector('span:not(.mdi)');
    if (!label) return;
    const sync = () => { if (label.scrollWidth > label.clientWidth) b.title = label.textContent; else b.removeAttribute('title'); };
    b.addEventListener('pointerenter', sync);
  }
  function syncTabs(custom) {
    const nav = document.querySelector('.props-tabs');
    if (!custom) {
      nav.hidden = false;
      if (savedTabs) { nav.replaceChildren(...savedTabs); savedTabs = null; }
      return;
    }
    savedTabs ??= [...nav.children];
    nav.hidden = !custom.length;
    if (!custom.length) { nav.replaceChildren(); return; }
    const shown = effectivePrjTab(custom);
    nav.replaceChildren(...custom.map(([k, icon, label, o]) => {
      const b = el('button', k === shown ? 'active' : '', { 'data-prjtab': k }, el('span', `mdi mdi-${icon}`), el('span', '', { text: label }));
      b.disabled = !!o?.disabled;
      fullTextTip(b);
      b.addEventListener('click', () => { if (b.disabled) return; ctx.P.prjTab = k; renderProps(); });
      return b;
    }));
  }

  let acc = null;
  let accRoot = null;
  function accordionOf(panel) {
    if (accRoot !== panel) { acc?.destroy(); acc = null; accRoot = panel; }
    if (!acc && [...panel.children].some((c) => c.dataset?.section)) {
      acc = createAccordion(panel, { onOpen: (id) => { if (!ctx.preparingFront?.()) { ctx.P.section = id; ctx.P.opsShown = false; } renderProps(); } });
    }
    return acc;
  }
  let todoPanel = null;
  let todoHost = null;
  let todoKey = null;
  function dropTodoPanel() { todoPanel?.destroy(); todoPanel = null; todoHost = null; todoKey = null; }
  let historyPanel = null;
  let historyHost = null;
  function dropHistoryPanel() { historyPanel?.destroy(); historyPanel = null; historyHost = null; }
  let opsPanel = null;
  let opsHost = null;
  function dropOpsPanel() { opsPanel?.destroy(); opsPanel = null; opsHost = null; }
  const SECTIONS = {
    ops: {
      render() {
        const host = $('#props-ops');
        if (!ctx.programOps || !host) return;
        if (opsPanel && (opsHost !== host || !host.isConnected)) dropOpsPanel();
        const pr = { ops: ctx.programOps, project: () => ctx.projectTodos?.()?.id ?? null, badges: $('#props-ops-badges') };
        if (opsPanel) opsPanel.update(pr);
        else { opsPanel = createOpsPanel(host, pr); opsHost = host; }
      },
    },
    history: {
      render() {
        const du = ctx.deviceUndo;
        const host = $('#props-history');
        if (!du || !host) return;
        if (historyPanel && (historyHost !== host || !host.isConnected)) dropHistoryPanel();
        const pu = ctx.projectUndo ?? null;
        const ptg = () => pu?.target() ?? null;
        const pr = {
          history: pu ? pu.withDevice(du.history) : du.history,
          target: () => { const g = ptg(); return g ? { ...g, project: true } : du.panel.target(); },
          onUndo: () => { const g = ptg(); if (g) return pu.undo(g.prj); const tg = du.panel.target(); return tg ? du.panel.undo(tg) : undefined; },
          onRedo: () => { const g = ptg(); if (g) return pu.redo(g.prj); const tg = du.panel.target(); return tg ? du.panel.redo(tg) : undefined; },
          onGoto: (i, since) => { const g = ptg(); if (g) return pu.goto(g.prj, i, since); const tg = du.panel.target(); return tg ? du.panel.goto(tg, i) : undefined; },
          ...(pu && { choices: () => pu.choices?.(), onJump: (i) => { const g = ptg(); return g ? pu.jumpTo(g.prj, i) : undefined; }, clearedText: pu.clearedText }),
          lockReason: du.panel.lockReason,
          onBusy: (fn) => { const a = du.panel.onBusy?.(fn); const b = pu?.subscribe((e) => { if (e.type === 'busy') fn(); }); return () => { a?.(); b?.(); }; },
          busy: du.panel.busy || pu ? () => !!(du.panel.busy?.() || pu?.busy()) : undefined,
        };
        if (historyPanel) historyPanel.update(pr);
        else { historyPanel = createHistoryPanel(host, { ...pr, undoBtn: $('#props-history-undo'), redoBtn: $('#props-history-redo') }); historyHost = host; }
      },
    },
    todos: {
      render(info) {
        const host = $('#props-todos');
        const key = `${info.id}`;
        if (todoPanel && (todoKey !== key || todoHost !== host || !host.isConnected)) dropTodoPanel();
        const pr = todoPanelProps(info);
        const addBtn = $('#props-todos-add');
        if (addBtn) addBtn.disabled = !!info.readonly;
        if (todoPanel) todoPanel.update(pr);
        else { todoPanel = createTodoPanel(host, pr); todoHost = host; todoKey = key; }
      },
    },
  };
  const activeSection = (todoInfo) => {
    if (ctx.preparingFront?.()) return 'props';
    if (ctx.P.opsShown && ctx.programOps && todoInfo) return 'ops';
    const want = ctx.P.section ?? 'props';
    if (want === 'ops') return ctx.programOps && todoInfo ? 'ops' : 'props';
    if (want === 'history') return ctx.deviceUndo ? 'history' : 'props';
    return want === 'todos' && !todoInfo ? 'props' : want;
  };

  function renderProps({ keepScroll = false } = {}) {
    const panel = $('#props');
    if (ctx.view === 'start') { dropTodoPanel(); dropHistoryPanel(); dropOpsPanel(); panel.hidden = true; $('#props-rail').hidden = true; return; }
    if (ctx.view === 'settings' && !ctx.preparingFront?.()) { dropTodoPanel(); dropHistoryPanel(); dropOpsPanel(); panel.hidden = true; $('#props-rail').hidden = true; return; }
    if (ctx.view === 'diagnostics' && ctx.diagnostics?.noProps?.() && !ctx.preparingFront?.() && !ctx.projectTodos?.()) { dropTodoPanel(); dropHistoryPanel(); dropOpsPanel(); panel.hidden = true; $('#props-rail').hidden = true; return; }
    const prep = !!ctx.preparingFront?.();
    const todoInfo = prep ? null : ctx.projectTodos?.() ?? null;
    if (!todoInfo) dropTodoPanel();
    const railTodos = document.querySelector('#props-rail-todos');
    if (railTodos) railTodos.hidden = !todoInfo;
    const railHistory = document.querySelector('#props-rail-history');
    if (railHistory) railHistory.hidden = !ctx.deviceUndo || prep;
    const railOps = document.querySelector('#props-rail-ops');
    if (railOps) railOps.hidden = !(ctx.programOps && todoInfo);
    if (!todoInfo) dropOpsPanel();
    const wanted = activeSection(todoInfo);
    for (const id of ['props', 'todos', 'history', 'ops']) document.querySelector(`#props-rail-${id}`)?.classList.toggle('is-active', wanted === id);
    const count = document.querySelector('#props-todos-count');
    if (count) {
      const n = todoInfo ? todoInfo.openCount() : 0;
      count.textContent = todoInfo ? String(n) : '';
      count.classList.toggle('is-run', n > 0);
    }
    panel.hidden = !ctx.P.open;
    $('#props-rail').hidden = ctx.P.open;
    if (!ctx.P.open) return;
    const accordion = accordionOf(panel);
    const section = activeSection(todoInfo);
    if (accordion) { accordion.setHidden('todos', !todoInfo); accordion.setHidden('history', !ctx.deviceUndo || prep); accordion.setHidden('ops', !(ctx.programOps && todoInfo)); accordion.open(section); }
    if (accordion && ctx.programOps && todoInfo && section !== 'ops') SECTIONS.ops.render();
    if (accordion && section !== 'props') { SECTIONS[section]?.render(todoInfo); return; }
    ctx.syncFocus?.();
    const custom = ctx.projectPropsTabs?.() ?? null;
    syncTabs(custom);
    const body = $('#props-body');
    const top = body.scrollTop;
    const inList = !!document.activeElement?.closest?.('.enum-list') && body.contains(document.activeElement);
    const keepListFocus = () => { if (inList) body.querySelector('.enum-list.is-pickable li.current')?.focus(); };
    if (custom) {
      body.replaceChildren(ctx.projectProps(effectivePrjTab(custom)) ?? emptyNote());
      body.scrollTop = keepScroll ? top : 0;
      keepListFocus();
      return;
    }
    const ext = ctx.extPropsView?.() ?? null;
    const diag = ctx.view === 'diagnostics' || !!ext;
    const tab = ctx.P.tab === 'details' && !diag ? 'info' : ctx.P.tab;
    document.querySelectorAll('.props-tabs button').forEach((b) => {
      b.hidden = b.dataset.ptab === 'details' && !diag;
      b.classList.toggle('active', b.dataset.ptab === tab);
    });
    let node;
    if (diag) {
      node = ext ? ext.props(ctx.P.tab) : ctx.diagnostics.props(ctx.P.tab);
    } else if (ctx.view === 'catalog') {
      if (tab === 'stats') node = el('div', 'details', {}, ...ctx.catalog.stats().map(([title, pairs]) => dsec(title, pairs)));
      else node = ctx.catalog.details() ?? emptyNote(t('Produkt öffnen, um Applikationsinfos zu sehen'));
    } else if (ctx.S.model) {
      if (tab === 'stats') node = appStats();
      else node = ctx.S.focus?.kind === 'param' ? paramDetails(ctx.S.focus.ref) : ctx.S.focus?.kind === 'com' ? comDetails(ctx.S.focus.id) : appInfo();
    } else node = emptyNote();
    body.replaceChildren(node);
    body.scrollTop = keepScroll ? top : 0;
    keepListFocus();
  }

  function refreshProps() {
    if (!ctx.P.open || ctx.view === 'start' || ctx.view === 'settings') return;
    if (activeSection(ctx.projectTodos?.() ?? null) !== 'props') return;
    const custom = ctx.projectPropsTabs?.() ?? null;
    if (custom && effectivePrjTab(custom) !== 'info') return;
    renderProps({ keepScroll: true });
  }

  function wirePropsToggles() {
    const show = (section) => { ctx.P.open = true; if (section && !ctx.preparingFront?.()) { ctx.P.section = section; ctx.P.opsShown = false; } renderProps(); };
    $('#props-open')?.addEventListener('click', () => show());
    $('#props-rail-props')?.addEventListener('click', () => show('props'));
    $('#props-rail-todos')?.addEventListener('click', () => show('todos'));
    $('#props-rail-history')?.addEventListener('click', () => show('history'));
    $('#props-rail-ops')?.addEventListener('click', () => show('ops'));
    $('#props-todos-add')?.addEventListener('click', () => todoPanel?.add());
    $('#props-close')?.addEventListener('click', () => { ctx.P.open = false; renderProps(); });
  }

  ctx.showOps = () => { ctx.P.opsShown = true; ctx.P.open = true; renderProps(); };
  return { paramDetails, comDetails, appInfo, appStats, renderProps, refreshProps, wirePropsToggles };
}
