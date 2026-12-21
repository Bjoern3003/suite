import { el } from './dom.js';
import { createDialogFrame } from './dialog-frame.js';
import { t } from './i18n.js';
import { couplerOf, filterTable } from '../core/filter-table.js';
import { createFilterTableView } from './filter-table-view.js';
import { guardDialogEsc } from './dialog-search.js';
import { deviceLabel } from '../core/device-label.js';
import { gaStyleOf } from '../core/group-addresses.js';

const filterDialogTitle = (device) => t('Filtertabelle von {device}', { device: deviceLabel(device) });

export function createFilterTableDialog() {
  let win = null;

  function open({ project, device }) {
    if (!couplerOf(device)) return null;
    win?.close();
    const title = filterDialogTitle(device);
    const frame = createDialogFrame({ kind: 'info', size: 'xl', title, icon: 'table-filter', className: 'devinfo filter-dialog', enterSubmits: false, escape: false, onCancel: () => end() });
    const dlg = frame.dialog;
    dlg.dataset.device = device.id;
    const host = el('div', 'filter-table-host');
    frame.body.append(host);
    const close = el('button', 'msg-btn is-primary', { type: 'button', 'data-action': 'filter-close', title: t('Das Fenster schließen'), text: t('Schließen') });
    const info = frame.statusEl;
    info.classList.add('filter-table-info');
    frame.setButtons([close]);
    document.body.append(dlg);
    const view = createFilterTableView(host, { result: filterTable(project, device), devices: project.devices, gaStyle: gaStyleOf(project.groupAddresses), footHost: info });
    frame.open(document.body);
    frame.focusDefault();
    let closed = false;
    function end() {
      if (closed) return;
      closed = true;
      view.destroy();
      frame.close();
      if (win?.element === dlg) win = null;
    }
    close.addEventListener('click', end);
    guardDialogEsc(dlg, host.querySelector('.search-box'), end);
    win = { element: dlg, close: end };
    return win;
  }

  return { open, close: () => win?.close(), get element() { return win?.element ?? null; } };
}
