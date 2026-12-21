import { el } from './dom.js';
import { t, tn } from './i18n.js';
import { createDialogFrame } from './dialog-frame.js';
import { createColumnTable } from './column-table.js';
import { createTableState } from './loading-box.js';
import { createStepBar } from './step-bar.js';

export function resultNote(result) {
  if (result?.ways?.migrate === 'impossible') return t('Zwischen diesen Versionen ist kein Migrationsweg vorgesehen.');
  if (result?.compat === 'revert') return t('Diese Version ist eine Vorgängerversion der bisherigen – ein Downgrade ist generell nicht vorgesehen.');
  return t('Diese Version ist als Nachfolger der bisherigen vorgesehen – die Einstellungen können übernommen werden (Migration).');
}

const pathText = (path) => (path ?? []).map((p) => p.text).join(' › ');
const effect = (icon, text, cls = '', hint = '') => el('li', cls, {}, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }),
  hint ? el('span', 'awd-effect-text', {}, el('span', '', { text }), el('span', 'awd-effect-hint', { text: hint })) : el('span', '', { text }));
const tip = (text) => el('span', '', { text, title: text });

const VISIBLE_ROWS = 10;
function listTable({ columns, items, row, value }) {
  const state = createTableState({});
  const host = el('div', 'awd-table-wrap');
  const table = createColumnTable(host, {
    simple: true, cls: 'data-table awd-col-table', fit: true, columns, items, value, row,
    onChange: () => { table.update({}); fit(); },
  });
  host.append(state.node);
  state.sync({ empty: items.length ? null : t('Keine Einträge') });
  function fit() {
    const rows = [...host.querySelectorAll('tbody > tr')];
    const head = host.querySelector('thead')?.getBoundingClientRect().height ?? 0;
    if (rows.length <= VISIBLE_ROWS || !head) { host.style.maxHeight = ''; return; }
    const h = rows.slice(0, VISIBLE_ROWS).reduce((sum, r) => sum + r.getBoundingClientRect().height, 0);
    if (h > 0) host.style.maxHeight = `${Math.ceil(head + h)}px`;
  }
  return { node: host, fit, destroy() { table.destroy(); state.destroy(); } };
}

function droppedTable(variant, doc = document) {
  const items = [...(variant.dropped ?? []).map((r) => ({ r, warn: false })), ...(variant.warnings ?? []).map((r) => ({ r, warn: true }))];
  const values = (it, k) => ({ name: it.r.text ?? '', path: pathText(it.r.path), val: it.r.display ?? '', why: it.r.reason ?? '' })[k];
  return listTable({
    items, value: values,
    columns: [
      { key: 'name', title: t('Einstellung'), grow: 2, minWidth: 100, shrink: 'end' },
      { key: 'path', title: t('Pfad'), grow: 2, minWidth: 100, shrink: 'end' },
      { key: 'val', title: t('Alter Wert'), grow: 1, minWidth: 80, shrink: 'end' },
      { key: 'why', title: t('Grund'), grow: 2, minWidth: 100, shrink: 'end' },
    ],
    row: (it) => {
      const name = it.warn ? el('span', '', { title: it.r.text ?? '' }, el('span', 'mdi mdi-alert-outline awd-row-warn', { 'aria-hidden': 'true' }), doc.createTextNode(it.r.text ?? '')) : tip(it.r.text ?? '');
      return { tr: el('tr', it.warn ? 'awd-warning' : ''), cells: { name, path: tip(values(it, 'path')), val: tip(values(it, 'val')), why: tip(values(it, 'why')) } };
    },
  });
}

function comsTable(variant) {
  const nameOf = (c) => (c.fn ? `${c.text} – ${c.fn}` : (c.text ?? ''));
  const values = (c, k) => ({ nr: Number(c.number ?? 0), name: nameOf(c), path: pathText(c.path), links: Number(c.links ?? 0) })[k];
  return listTable({
    items: variant.coms ?? [], value: values,
    columns: [
      { key: 'nr', title: t('Nr.'), sample: '0000', grow: 0 },
      { key: 'name', title: t('Name'), grow: 2, minWidth: 120, shrink: 'end' },
      { key: 'path', title: t('Pfad'), grow: 2, minWidth: 100, shrink: 'end' },
      { key: 'links', title: t('Verknüpfungen'), sample: '000', grow: 0 },
    ],
    row: (c) => ({ tr: el('tr'), cells: { nr: tip(String(c.number ?? '')), name: tip(nameOf(c)), path: tip(pathText(c.path)), links: tip(String(c.links ?? 0)) } }),
  });
}

export function createAppChangeDialog(doc = document, { deviceLabel = '', fromName = '', toName = '', onCancel } = {}) {
  const frame = createDialogFrame({ kind: 'info', size: 'l', title: t('Applikationsprogramm ändern'), icon: 'swap-horizontal', className: 'app-change-dialog', enterSubmits: false, onCancel: (source) => cancel(source) });
  const radioName = `awd-${Math.random().toString(36).slice(2, 8)}`;
  let current = 1;
  let destroyed = false;
  let pending = null;
  let shown = null;
  let lists = [];
  const dropLists = () => { for (const l of lists) l.destroy(); lists = []; };

  const stepBar = createStepBar(doc, [t('Vorabprüfung'), t('Ergebnis'), t('Übernehmen')]);
  const stepsBar = stepBar.node;

  const runTitle = el('div', 'awd-run-title');
  const fill = el('div', 'import-bar-fill');
  const count = el('span', 'import-count', { text: '0 %' });
  const bar = el('div', 'import-bar', { role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': '0' }, fill);
  const runSub = el('div', 'awd-run-sub');
  const run = el('div', 'awd-run', {}, runTitle, el('div', 'import-progress', {}, bar, count), runSub);
  const content = el('div', 'awd-content');
  frame.body.append(stepsBar, content);

  const cancelBtn = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Abbrechen') });
  const goBtn = el('button', 'msg-btn is-primary', { type: 'button', text: t('Fortfahren') });

  const setStepBar = (n) => stepBar.set(n, { busy: n !== 2 });

  const cancel = (source) => {
    if (destroyed || current > 2) return;
    settle(null);
    onCancel?.(source);
  };
  cancelBtn.addEventListener('click', () => cancel('button'));
  const settle = (value) => { const p = pending; pending = null; p?.resolve(value); };

  const setLockedUi = (locked) => {
    frame.setLocked(locked);
    frame.dialog.classList.toggle('is-fixed', locked);
    cancelBtn.disabled = locked;
  };
  const setKind = (kind, icon) => { frame.setKind(kind); frame.setIcon(icon); };

  const api = {
    step(n) {
      if (destroyed) return;
      current = Math.min(3, Math.max(1, n | 0));
      setStepBar(current);
      if (current === 2 && shown) {
        content.replaceChildren(...shown.nodes);
        setKind('warning', 'alert-outline');
        frame.setButtons([goBtn, cancelBtn]);
      } else {
        if (current !== 2 && content.firstChild !== run) {
          content.replaceChildren(run);
        }
        if (current !== 2) api.progress({ pct: 0, title: '', sub: '' });
        setKind('info', 'swap-horizontal');
        frame.setButtons([cancelBtn]);
        cancelBtn.classList.toggle('is-primary', current === 1);
      }
      if (current === 2) cancelBtn.classList.remove('is-primary');
      setLockedUi(current > 2);
      frame.focusDefault();
    },
    progress({ pct = 0, title = '', sub = '' } = {}) {
      if (destroyed) return;
      const p = Math.min(100, Math.max(0, Math.round(pct)));
      runTitle.textContent = title;
      runSub.textContent = sub;
      fill.style.width = `${p}%`;
      count.textContent = `${p} %`;
      bar.setAttribute('aria-valuenow', String(p));
    },
    showResult(result, { note = '' } = {}) {
      if (destroyed) return Promise.resolve(null);
      settle(null);
      dropLists();
      const ways = result?.ways ?? {};
      const variants = result?.variants ?? {};
      const impossible = ways.migrate === 'impossible' || !variants.migrate;
      const risky = ways.migrate === 'risky';
      const mig = variants.migrate ?? {};
      let choice = impossible ? 'reset' : (ways.preselect === 'reset' ? 'reset' : 'migrate');

      const head = el('div', 'awd-head', {}, el('div', 'awd-versions', {}, el('span', '', { text: fromName }), el('span', 'mdi mdi-arrow-right', { 'aria-hidden': 'true' }), el('span', '', { text: toName })),
        el('div', 'awd-device', { text: deviceLabel }), el('div', 'awd-note', { text: resultNote(result) }), ...(note ? [el('div', 'awd-note', { text: note })] : []));

      const card = (key, title, { badge, warnBadge, disabled, effects }) => {
        const input = el('input', '', { type: 'radio', name: radioName, value: key, ...(disabled && { disabled: '' }) });
        const headEl = el('span', 'ui-radio awd-choice-head', {}, input, el('span', 'awd-choice-title', { text: title }));
        if (badge) headEl.append(el('span', 'awd-badge', { text: t('empfohlen') }));
        if (warnBadge) headEl.append(el('span', 'awd-badge is-warn', {}, el('span', 'mdi mdi-alert-outline', { 'aria-hidden': 'true' }), doc.createTextNode(` ${t('nicht vorgesehen')}`)));
        const node = el('label', `awd-choice${disabled ? ' is-disabled' : ''}${warnBadge ? ' is-risk' : ''}`, { 'data-v': key }, headEl, el('ul', 'awd-effects', {}, ...effects));
        input.addEventListener('change', () => { if (input.checked) { choice = key; sync(); } });
        return { node, input };
      };

      let migEffects;
      if (impossible) migEffects = [effect('block-helper', t('Kein vorgesehener Migrationsweg vorhanden.'))];
      else {
        const nDropped = (mig.dropped ?? []).length;
        const nComs = (mig.coms ?? []).length;
        const nSettings = (mig.comSettings ?? []).length;
        migEffects = [
          ...(risky ? [effect('alert-outline', t('Möglicherweise wird auch nicht Aufgeführtes nicht übernommen – Applikation auf Funktion prüfen.'), 'is-warn')] : []),
          effect(nComs ? 'information-outline' : 'check-circle-outline', tn(nComs, '1 Kommunikationsobjekt fällt weg', '{n} Kommunikationsobjekte fallen weg'), nComs ? '' : 'is-ok'),
          effect(nDropped ? 'information-outline' : 'check-circle-outline', tn(nDropped, '1 Einstellung wird nicht übernommen', '{n} Einstellungen werden nicht übernommen'), nDropped ? '' : 'is-ok', nDropped ? t('Bei einem Versionswechsel ist das durchaus üblich.') : ''),
          ...(nSettings > 0 ? [effect('information-outline', tn(nSettings, '1 KO-Einstellung wird nicht übernommen', '{n} KO-Einstellungen werden nicht übernommen'))] : []),
        ];
      }
      const migTitle = impossible ? t('Datenübernahme') : (result?.compat === 'revert' ? t('Datenübernahme (Downgrade)') : t('Datenübernahme (Upgrade)'));
      const migCard = card('migrate', migTitle, { disabled: impossible, badge: !impossible && ways.migrate === 'recommended', warnBadge: risky, effects: migEffects });
      const nLinks = Math.max(0, Number(variants.reset?.links) || 0);
      const resetEffects = [
        effect('alert-outline', t('Parameter werden auf Standard gesetzt.'), 'is-warn'),
        nLinks > 0
          ? effect('alert-outline', tn(nLinks, 'Die Verknüpfung wird entfernt.', 'Alle {n} Verknüpfungen werden entfernt.'), 'is-warn')
          : effect('check-circle-outline', t('Keine Verknüpfungen vorhanden.'), 'is-ok'),
        effect('check-circle-outline', t('Alles andere am Gerät bleibt erhalten.'), 'is-ok'),
      ];
      const resetCard = card('reset', t('Standardeinstellung'), { badge: !impossible && ways.reset === 'recommended',
        effects: resetEffects });
      const choices = el('div', 'awd-choices', { role: 'radiogroup' }, migCard.node, resetCard.node);

      let tabbox = null;
      if (!impossible) {
        const dl = droppedTable(mig, doc);
        const cl = comsTable(mig);
        lists = [cl, dl];
        const fits = { dropped: dl.fit, coms: cl.fit };
        const panels = { coms: el('div', 'awd-tabpanel', { role: 'tabpanel' }, cl.node), dropped: el('div', 'awd-tabpanel', { role: 'tabpanel', hidden: '' }, dl.node) };
        const tabs = {
          coms: el('button', 'awd-tab is-active', { type: 'button', role: 'tab', 'aria-selected': 'true' }, t('Wegfallende Kommunikationsobjekte'), el('span', 'tab-badge', { text: String((mig.coms ?? []).length) })),
          dropped: el('button', 'awd-tab', { type: 'button', role: 'tab', 'aria-selected': 'false' }, t('Nicht übernommene Einstellungen'), el('span', 'tab-badge', { text: String((mig.dropped ?? []).length) })),
        };
        const show = (k) => {
          for (const key of Object.keys(tabs)) {
            tabs[key].classList.toggle('is-active', key === k);
            tabs[key].setAttribute('aria-selected', String(key === k));
            panels[key].hidden = key !== k;
          }
          requestAnimationFrame(() => fits[k]());
        };
        for (const [k, b] of Object.entries(tabs)) {
          b.addEventListener('click', () => show(k));
          b.addEventListener('keydown', (e) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
            e.preventDefault();
            const other = k === 'coms' ? 'dropped' : 'coms';
            show(other); tabs[other].focus();
          });
        }
        tabbox = el('div', 'awd-tabbox', {}, el('div', 'awd-tabs', { role: 'tablist' }, tabs.coms, tabs.dropped), panels.coms, panels.dropped);
      }

      const sync = () => {
        migCard.node.classList.toggle('is-selected', choice === 'migrate');
        resetCard.node.classList.toggle('is-selected', choice === 'reset');
        migCard.input.checked = choice === 'migrate';
        resetCard.input.checked = choice === 'reset';
        if (tabbox) { tabbox.hidden = choice !== 'migrate'; if (!tabbox.hidden) requestAnimationFrame(() => lists.forEach((l, i) => { if (!tabbox.querySelectorAll('.awd-tabpanel')[i].hidden) l.fit(); })); }
      };
      sync();

      shown = { nodes: [head, choices, ...(tabbox ? [tabbox] : [])] };
      const promise = new Promise((resolve) => { pending = { resolve }; });
      goBtn.onclick = () => settle(choice);
      api.step(2);
      return promise;
    },
    stale(note) {
      if (destroyed) return;
      settle(null);
      shown = null;
      api.step(1);
      api.progress({ pct: 0, title: note ?? '', sub: '' });
    },
    error(text) {
      if (destroyed) return;
      settle(null);
      current = 2;
      setLockedUi(false);
      setKind('error', 'alert-circle-outline');
      content.replaceChildren(el('div', 'awd-error', { role: 'alert', text: text ?? '' }));
      const closeBtn = el('button', 'msg-btn is-cancel is-primary', { type: 'button', text: t('Schließen') });
      closeBtn.addEventListener('click', () => cancel('button'));
      frame.setButtons([closeBtn]);
      frame.focusDefault();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      settle(null);
      dropLists();
      frame.close();
    },
  };

  frame.open(doc.body);
  api.step(1);
  return api;
}
