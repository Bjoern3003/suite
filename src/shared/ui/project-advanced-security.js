import { createTableState, LOAD_DELAY_MS } from './loading-box.js';
import { el } from './dom.js';
import { t } from './i18n.js';
import { createColumnTable } from './column-table.js';
import { createCertificateDialog } from './certificate-dialog.js';
import { createKeyringDialog } from './keyring-dialog.js';
import { isDeleteKey } from './keys.js';
import { createContextMenu } from './context-menu.js';
import { createTableSelection } from './table-select.js';
import { createFormDialog } from './form-dialog.js';
import { createDialog, messageBlocks } from './dialog.js';
import { saveBlob } from './catalog-view.js';
import { certificateSerialText, fdskText, parseCertificate } from '../core/device-security.js';
import { N_ } from '../core/i18n.js';
import { projectOp, stepLabel as L } from './project-step.js';
import { createToolbarFit } from './toolbar-fit.js';

const STEP_CERT_ADDED = N_('Gerätezertifikat hinzugefügt');
const STEP_CERT_REPLACED = N_('Gerätezertifikat ersetzt');
const STEP_CERT_REMOVED = N_('Gerätezertifikat entfernt');
const STEP_KEYRING = N_('Schlüsselbund importiert');

const KIND_TEXT = () => ({
  backbone: t('Backbone Key'), certificate: t('Gerätezertifikat'), toolKey: t('Tool Key'), groupKey: t('Gruppenschlüssel'), tunnelPassword: t('Tunnel-Passwort'),
  managementPassword: t('Inbetriebnahmepasswort'), authenticationCode: t('Authentifizierungscode'), device: t('Gerät'), tunnel: t('Tunnel'),
});

export function renderSecurityPage({ d, api, setStatus, renderProps, onProjectChanged, readonly = false } = {}) {
  let list = [];
  let selected = null;
  let table = null;
  let alive = true;
  const menu = createContextMenu();

  const btn = (action, icon, text, extra = {}) => el('button', 'tool-btn', { type: 'button', 'data-action': action, title: text, 'aria-label': text, ...extra }, el('span', `mdi mdi-${icon}`), el('span', 'tool-btn-text', { text }));
  const add = btn('cert-add', 'plus', t('Gerätezertifikat hinzufügen'));
  const remove = btn('cert-remove', 'delete-outline', t('Gerätezertifikat entfernen'));
  const exportBtn = btn('keyring-export', 'export', t('Schlüsselbund exportieren'));
  const importBtn = btn('keyring-import', 'import', t('Schlüsselbund importieren'));
  const file = el('input', '', { type: 'file', accept: '.knxkeys', hidden: '', 'data-action': 'keyring-file' });
  const toolbar = el('div', 'cat-toolbar', {}, add, remove, el('span', 'tool-sep'), exportBtn, importBtn, file);
  const bar = el('div', 'cat-top project-adv-bar', {}, toolbar);
  [add.dataset.fitPrio, remove.dataset.fitPrio, importBtn.dataset.fitPrio, exportBtn.dataset.fitPrio] = ['3', '2', '1', '0'];
  const toolFit = createToolbarFit(toolbar);
  const box = el('div', 'project-adv-table');
  const sel = createTableSelection(box, {
    attr: 'data-serial', multi: false,
    onChange: ({ active }) => { selected = active; syncButtons(); },
    onContextMenu: (id, e) => { e.preventDefault(); openMenu(e); },
  });
  const state = createTableState({ emptyCls: 'project-adv-empty', delay: LOAD_DELAY_MS });
  let settled = false;
  let failed = false;
  const element = el('div', 'project-adv-view project-adv-security-view', { 'data-project': d?.id ?? '' }, bar, box, state.node);

  const current = () => list.find((c) => c.serialNumber === selected) ?? null;
  const lockedBy = (c) => (c?.devices ?? []).map((x) => d.project.devices.find((dv) => dv.id === x.id)).filter((dv) => dv?.secureLoaded === true);
  const whyLocked = (c) => (c && lockedBy(c).length ? t('Das Gerätezertifikat wurde für eine sichere Inbetriebnahme verwendet – es lässt sich nicht entfernen.') : '');
  const canRemove = () => !!current() && !whyLocked(current()) && !readonly;
  function syncButtons() {
    const c = current();
    add.disabled = !!readonly;
    importBtn.disabled = !!readonly;
    remove.disabled = !canRemove();
    remove.title = whyLocked(c) || t('Gerätezertifikat entfernen');
    exportBtn.disabled = false;
    state.sync({ loading: !settled, failed, empty: list.length ? null : t('Keine Gerätezertifikate im Projekt.') });
  }
  function openMenu(e) {
    const c = current();
    const items = [
      { action: 'add', icon: 'plus', label: t('Gerätezertifikat hinzufügen'), disabled: !!readonly },
      { separator: true },
      { action: 'remove', icon: 'delete-outline', label: t('Gerätezertifikat entfernen'), shortcut: 'delete', disabled: !canRemove(), title: whyLocked(c) || undefined },
      { separator: true },
      { action: 'export', icon: 'export', label: t('Schlüsselbund exportieren') },
      { action: 'import', icon: 'import', label: t('Schlüsselbund importieren'), disabled: !!readonly },
    ];
    menu.open(items, e.clientX, e.clientY, run, { target: e.target });
  }
  function run(action) {
    if (action === 'add' && !readonly) certificate();
    else if (action === 'remove') removeCertificate();
    else if (action === 'export') exportKeyring();
    else if (action === 'import' && !readonly) file.click();
  }
  function draw() {
    const config = {
      storeKey: 'openknx.cols.advsecurity', cls: 'data-table project-devices-table project-adv-security-table', fitCells: true, lead: true,
      columns: [{ key: 'serial', title: t('Seriennummer'), sample: '00FA:0E000001' }, { key: 'fdsk', title: t('Fabrikschlüssel (FDSK)'), grow: 2, sample: '631DED9CAEE187BE552A45E356899C54' }, { key: 'devices', title: t('Geräte'), grow: 3, sample: '1.1.1 Taster' }],
      items: list, onChange: draw,
      row: (c) => {
        const tr = el('tr', c.serialNumber === selected ? 'selected' : '', { 'data-serial': c.serialNumber, tabindex: '-1' });
        const lead = el('span', 'mdi mdi-certificate-outline', { 'aria-hidden': 'true' });
        const devices = (c.devices ?? []).map((x) => `${x.address} ${x.name}`.trim()).join(', ');
        return { tr, lead, cells: { serial: certificateSerialText(c.serialNumber), fdsk: c.fdsk ? fdskText(c.fdsk) : '', devices: devices || t('Kein Gerät vorhanden') } };
      },
    };
    if (!table) table = createColumnTable(box, config); else table.update(config);
    sel.sync();
    syncButtons();
  }
  async function load() {
    try {
      const got = await api.projects.certificates(d.id);
      if (!alive) return;
      list = got;
      settled = true; failed = false;
      d.project.deviceCertificates = got.map((c) => ({ serialNumber: c.serialNumber }));
      sel.prune(list.map((c) => c.serialNumber));
      draw();
      renderProps?.();
    } catch (e) { setStatus?.(e.message, e); if (alive) { settled = true; failed = true; syncButtons(); } }
  }

  async function certificate() {
    const dlg = createCertificateDialog(document.body, { device: '', serial: null, known: (sn) => list.some((c) => c.serialNumber === sn) });
    const value = await dlg.result;
    if (!value) return;
    const sn = parseCertificate(value.replace(/-/g, '')).serial;
    const replacing = !!sn && list.some((c) => c.serialNumber === sn);
    try {
      const r = await projectOp(api, {
        label: L(replacing ? STEP_CERT_REPLACED : STEP_CERT_ADDED),
        object: { kind: 'certificate', id: replacing ? sn : '', text: replacing ? sn : '' },
        jump: { view: 'advanced', page: 'security', ...(replacing && { focus: { kind: 'row', attr: 'serial', id: sn } }) },
      }, () => api.projects.addCertificate(d.id, value));
      setStatus?.(r.replaced ? t('Gerätezertifikat ersetzt.') : t('Gerätezertifikat gespeichert.'));
      sel.only(r.serialNumber);
    } catch (e) { setStatus?.(e.message, e); return; }
    await load();
  }
  async function removeCertificate() {
    const c = current();
    if (!c || !canRemove()) return;
    try {
      await projectOp(api, { label: L(STEP_CERT_REMOVED), object: { kind: 'certificate', id: c.serialNumber, text: c.serialNumber } }, () => api.projects.removeCertificate(d.id, c.serialNumber));
      setStatus?.(t('Gerätezertifikat entfernt.'));
      sel.clear();
    } catch (e) { setStatus?.(e.message, e); }
    await load();
  }
  async function exportKeyring() {
    const answer = await createKeyringDialog(document.body, { withCertificates: true }).result;
    if (!answer) return;
    try {
      const { blob, name } = await api.projects.exportKeyring(d.id, { password: answer.password, withCertificates: answer.withCertificates });
      saveBlob(blob, name);
      setStatus?.(t('Schlüsselbund exportiert.'));
    } catch (e) { setStatus?.(e.message, e); }
  }
  async function importKeyring(f) {
    let error = '';
    for (;;) {
      const answer = await createFormDialog(document.body, { title: t('Schlüsselbund importieren'), icon: 'lock-outline', error, fields: [{ key: 'password', label: t('Passwort'), type: 'password', required: true }] }).result;
      if (!answer) return;
      try {
        const r = await projectOp(api, { label: L(STEP_KEYRING), object: { kind: 'keyring', id: '', text: f.name ?? '' } }, () => api.projects.importKeyring(d.id, f, answer.password));
        await load();
        await syncBackboneKey();
        await report(r);
        return;
      } catch (e) {
        if (e.data?.code !== 'keyringPassword') { setStatus?.(e.message, e); return; }
        error = e.message;
      }
    }
  }
  async function syncBackboneKey() {
    try {
      const keyed = !!(await api.projects.get(d.id)).backboneKeyed;
      if (!!d.project.backboneKeyed !== keyed) { d.project.backboneKeyed = keyed; onProjectChanged?.(); }
    } catch { }
  }
  async function report(r) {
    const kinds = KIND_TEXT();
    const n = Object.values(r.applied ?? {}).reduce((s, v) => s + (Number(v) || 0), 0);
    const line = (x) => `${kinds[x.kind] ?? x.kind}${x.target ? `: ${x.target}` : ''}`;
    setStatus?.(t('Schlüsselbund importiert ({n} Einträge übernommen).', { n }));
    if (!r.conflicts?.length && !r.skipped?.length) return;
    await createDialog(document.body, {
      title: t('Schlüsselbund importiert'), icon: null, text: t('{n} Einträge wurden übernommen. Vorhandene Werte des Projekts bleiben unverändert.', { n }),
      content: messageBlocks([
        r.conflicts?.length ? { head: t('Abweichende Werte (nicht übernommen):'), items: r.conflicts.map(line) } : null,
        r.skipped?.length ? { head: t('Nicht zuordenbar (übersprungen):'), items: r.skipped.map(line) } : null,
      ]),
      buttons: [{ label: t('OK'), value: true, primary: true }],
    }).result;
  }

  add.addEventListener('click', () => certificate());
  remove.addEventListener('click', removeCertificate);
  exportBtn.addEventListener('click', exportKeyring);
  importBtn.addEventListener('click', () => file.click());
  file.addEventListener('change', () => { const f = file.files?.[0]; file.value = ''; if (f) importKeyring(f); });
  element.addEventListener('keydown', (e) => { if (isDeleteKey(e)) { e.preventDefault(); removeCertificate(); } });
  element.addEventListener('contextmenu', (e) => {
    if (e.defaultPrevented || e.target.closest?.('thead, tbody tr, .project-adv-bar')) return;
    e.preventDefault();
    sel.clear();
    openMenu(e);
  });
  draw();
  load();
  return { element, destroy() { alive = false; toolFit.destroy(); sel.destroy(); menu.destroy(); state.destroy(); table?.destroy(); table = null; element.remove(); } };
}
