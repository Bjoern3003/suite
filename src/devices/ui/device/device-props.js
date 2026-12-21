import { el } from '../../../shared/ui/dom.js';
import { t, locale } from '../../../shared/ui/i18n.js';
import { propsSections, tileInfo } from '../devices-model.js';
import { reachState } from '../reachability.js';
import { createPropsShell, propsList } from '../props-shell.js';

const OPEN_KEY = 'openknx.devices.props';
const TABS = [['general', 'information-outline', 'Allgemein'], ['hardware', 'chip', 'Hardware'], ['firmware', 'package-variant-closed', 'Firmware']];
const TAB_ACTION = { hardware: ['chipinfo', 'chip', 'Gerätedaten lesen …'], firmware: ['ask', 'comment-question-outline', 'Firmware abfragen'] };

export function createDeviceProps({ store, onAction = () => {}, toolState = () => ({}), onOpenCatalog = null }) {
  let node = null;
  const shell = createPropsShell({ openKey: OPEN_KEY, tabs: TABS, onTab: () => show(node) });
  const { element, rail, body } = shell;
  const tab = () => shell.tab();

  const toolButton = (action, icon, label) => {
    const b = el('button', 'btn props-action', { type: 'button', 'data-action': action }, el('span', `mdi mdi-${icon}`, { 'aria-hidden': 'true' }), el('span', '', { text: t(label) }));
    b.addEventListener('click', () => { if (node) onAction(action, node); });
    return b;
  };
  const syncTools = () => {
    for (const b of body.querySelectorAll('button.props-action')) {
      const st = toolState(node)?.[b.dataset.action] ?? {};
      b.disabled = st.disabled ?? true;
      if (st.title) b.title = st.title; else b.removeAttribute('title');
    }
  };

  const formatTime = (v) => new Date(v).toLocaleString(locale());

  const list = (rows) => propsList(rows, { onOpen: onOpenCatalog });

  function show(n) {
    node = n;
    if (!node) {
      body.replaceChildren(el('div', 'props-empty', { text: t('Wähle links ein Gerät, um seine Eigenschaften zu sehen.') }));
      return;
    }
    const p = propsSections(node, formatTime, store.state.catalogModel, reachState(node, store.state, tileInfo(node, store.state).reachable), store.state);
    const act = TAB_ACTION[tab()];
    body.replaceChildren(
      el('div', 'details-head', {},
        el('h2', '', { text: p.title }),
        ...(p.sub ? [el('div', 'muted', { text: p.sub })] : []),
        ...(p.chipWarning && tab() === 'hardware' ? [el('div', 'details-warning', { 'data-role': 'chip-warning' }, el('span', 'mdi mdi-alert-outline', { 'aria-hidden': 'true' }), el('span', 'details-warning-text', { text: p.chipWarning }))] : [])),
      ...(act ? [el('div', 'props-actions', {}, toolButton(...act))] : []),
      ...p.sections.filter((s) => s.tab === tab()).map((s) => el('section', 'details-section', { 'data-section': s.id }, el('h3', '', { text: s.title }), ...(s.rows.length ? [list(s.rows)] : []), ...(s.empty ? [el('p', 'empty-hint', { text: s.empty })] : []))));
    syncTools();
  }

  show(null);
  return { element, rail, show, syncTools, destroy() { shell.destroy(); } };
}
