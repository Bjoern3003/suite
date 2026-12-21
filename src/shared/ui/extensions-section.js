import { el } from './dom.js';
import { t } from './i18n.js';
import { createColumnTable, PIN_W } from './column-table.js';
import { createContextMenu } from './context-menu.js';
import { createTableSelection } from './table-select.js';
import { createToolbarFit } from './toolbar-fit.js';

export function renderExtensionsSection(ctx, { sectionHead, saveSettings, loadSettings }) {
  const root = el('section', 'settings-section settings-extensions', { 'data-section': 'extensions' });
  const box = el('div', 'settings-master-table');
  const state = { list: null, makers: new Map() };
  const ctxMenu = createContextMenu();
  let tbl = null;
  let sel = null;
  let onBtn = null;
  let offBtn = null;
  let barFit = null;
  let destroyed = false;

  const disabled = () => new Set(Array.isArray(loadSettings().extensionsDisabled) ? loadSettings().extensionsDisabled : []);
  const makerHex = (maker) => String(maker).replace(/^M-/i, '').toUpperCase();
  const makerName = (ext) => ext.makerName ?? state.makers.get(makerHex(ext.maker)) ?? ext.maker;
  const deviceGroups = (ext) => {
    const by = new Map();
    for (const d of ext.devices) {
      const k = t(d.text);
      if (!by.has(k)) by.set(k, new Set());
      by.get(k).add(d.application);
    }
    return [...by].map(([text, apps]) => ({ text, apps: [...apps] }));
  };
  const devicesText = (ext) => deviceGroups(ext).map((g) => `${g.text} (${g.apps.join(', ')})`).join(', ');
  const devicesTip = (ext) => deviceGroups(ext).flatMap((g) => g.apps.map((a) => `${a}: ${g.text}`)).join('\n');
  const devicesSort = (ext) => deviceGroups(ext).map((g) => g.text).join(', ');

  function setActive(ids, active) {
    const off = disabled();
    for (const id of ids) { if (active) off.delete(id); else off.add(id); }
    saveSettings({ extensionsDisabled: off.size ? [...off] : null }, (ok, failText) => {
      const redraw = () => { tbl?.update(config()); sel?.sync(); syncActions(); };
      if (!ok) { ctx.setStatus?.(failText, true); redraw(); return; }
      redraw();
      ctx.memo?.extensions?.host?.applyDisabled();
    });
  }
  const selectedIds = () => (sel?.ids() ?? []).filter((id) => byId(id));
  const syncActions = () => {
    const ids = selectedIds();
    const off = disabled();
    if (onBtn) onBtn.disabled = !ids.some((id) => off.has(id));
    if (offBtn) offBtn.disabled = !ids.some((id) => !off.has(id));
  };
  const button = (action, icon, label, onClick) => {
    const b = el('button', 'tool-btn', { type: 'button', 'data-action': action }, el('span', `mdi mdi-${icon}`), el('span', 'tool-btn-text', { text: label }));
    b.addEventListener('click', onClick);
    return b;
  };
  const byId = (id) => (state.list ?? []).find((e) => e.id === id);

  const config = () => ({
    simple: true, cls: 'data-table project-devices-table settings-extension-cols', fit: true, lead: true,
    columns: [
      { key: 'on', title: t('Status'), headIcon: 'check-circle-outline', fixedWidth: true, width: PIN_W },
      { key: 'name', title: t('Name'), sample: 'MDT Bedienzentrale-Symbole', shrink: 'end', grow: 0, minWidth: 80 },
      { key: 'maker', title: t('Hersteller'), sample: 'Beispiel GmbH' },
      { key: 'addin', title: t('Addin-Id'), sample: 'M0083-A0041' },
      { key: 'devices', title: t('Geräte'), grow: 1, minWidth: 60, shrink: 'end', tipOnly: true },
    ],
    items: state.list ?? [], emptyText: state.list ? t('Keine Erweiterungen vorhanden.') : t('Erweiterungen werden gelesen …'),
    onChange: () => { tbl?.update(config()); sel?.sync(); }, defaultSort: { key: 'name', dir: 1 },
    value: (e, k) => ({ on: disabled().has(e.id) ? 1 : 0, name: t(e.name).toLowerCase(), maker: makerName(e).toLowerCase(), devices: devicesSort(e).toLowerCase(), addin: e.addinId ?? '' })[k],
    row: (e) => {
      const isOn = !disabled().has(e.id);
      return {
        tr: el('tr', sel?.has(e.id) ? 'selected' : '', { 'data-extension': e.id, tabindex: '-1' }),
        lead: el('span', 'mdi mdi-puzzle-outline', { 'aria-hidden': 'true' }),
        cells: { on: el('span', `ext-state ${isOn ? 'is-on' : 'is-off'}`, { role: 'img', 'aria-label': isOn ? t('Aktiv') : t('Inaktiv') }, el('span', `mdi mdi-${isOn ? 'check-circle' : 'close-circle-outline'}`, { 'aria-hidden': 'true' })), name: t(e.name), maker: makerName(e), devices: devicesText(e), addin: e.addinId ?? '' },
        titles: { on: isOn ? t('Aktiv') : t('Inaktiv'), devices: devicesTip(e) },
      };
    },
  });
  function draw() {
    if (destroyed) return;
    if (!tbl) {
      tbl = createColumnTable(box, config());
      const openMenu = (e) => ctxMenu.open([
        { action: 'on', icon: 'check-circle-outline', label: t('Aktivieren') },
        { action: 'off', icon: 'close-circle-outline', label: t('Deaktivieren') },
      ], e.clientX, e.clientY, (action) => setActive(selectedIds(), action === 'on'), { target: e.target });
      sel = createTableSelection(box, {
        attr: 'data-extension', parseId: (v) => v,
        onChange: () => syncActions(),
        onContextMenu: (id, e) => { e.preventDefault(); openMenu(e); },
      });
    } else tbl.update(config());
    sel.sync();
    syncActions();
  }

  async function load() {
    try { state.list = [...(await ctx.config.modules.extensions()).list]; } catch (e) { state.list = []; ctx.setStatus?.(e?.message ?? String(e), true); }
    draw();
    try {
      const r = await ctx.config.api?.productSearch?.manufacturers?.();
      for (const m of r?.items ?? []) state.makers.set(String(m.id).toUpperCase(), String(m.name));
      draw();
    } catch { }
  }

  const toolbar = el('div', 'cat-toolbar', {},
    onBtn = button('extension-activate', 'check-circle-outline', t('Aktivieren'), () => setActive(selectedIds(), true)),
    offBtn = button('extension-deactivate', 'close-circle-outline', t('Deaktivieren'), () => setActive(selectedIds(), false)));
  const bar = el('div', 'cat-top settings-keyring-bar', {}, toolbar);
  barFit = createToolbarFit(toolbar, { room: () => bar.clientWidth });
  draw();
  load();
  root.append(
    sectionHead('puzzle-outline', t('Erweiterungen')),
    el('p', 'settings-hint', { text: t('Gerätespezifische Oberflächen, die als zusätzlicher Reiter direkt am Gerät erscheinen. Sie gehören zum Stand des Editors; hier lassen sie sich einzeln ein- und ausschalten.') }),
    el('div', 'settings-master-list', {}, bar, box));
  return Object.assign(root, { destroy() { destroyed = true; sel?.destroy(); tbl?.destroy?.(); barFit?.destroy(); ctxMenu.destroy?.(); sel = null; tbl = null; barFit = null; } });
}
