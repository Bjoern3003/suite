import { el, NO_AUTOFILL } from './dom.js';
import { t, tn } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { compileQuery } from '../core/search-query.js';
import { createSearchBox } from './search-box.js';
import { guardDialogEsc } from './dialog-search.js';
import { deviceLabel, deviceAddressText, deviceName } from '../core/device-label.js';
import { lineOf, lineLabel } from '../core/topology.js';
import { shareProject, shareFullName, SHARE_NAME, SHARE_NAME_MAX } from '../core/project-share.js';
import { deviceIconEl } from './device-icon.js';
import { createDialogFrame } from './dialog-frame.js';
import { viewStorage } from '../platform/view-storage.js';

const ids = { n: 0 };
const NO_LINE = '';
const lineSort = (a, b) => {
  if (a === NO_LINE || b === NO_LINE) return a === NO_LINE ? 1 : -1;
  const [x1, y1] = a.split('.').map(Number);
  const [x2, y2] = b.split('.').map(Number);
  return x1 - x2 || y1 - y2;
};
const addrSort = (a, b) => {
  const n = (d) => Number(String(d.address ?? '').split('.')[2] ?? Infinity);
  return n(a) - n(b) || deviceLabel(a).localeCompare(deviceLabel(b));
};
const SHARE_FIELDS = [
  { key: 'pa', aliases: ['adresse', 'address', 'phys', 'ia'], kind: 'pa', label: N_('Physikalische Adresse'), desc: N_('Physikalische Adresse des Geräts (1.1.5; 1.1. = Linie; ohne Teilnehmer 1.1.-)') },
  { key: 'name', kind: 'text', label: N_('Name'), desc: N_('Name des Geräts (ohne Adresse)') },
  { key: 'produkt', aliases: ['product'], kind: 'text', label: N_('Produkt'), desc: N_('Produkttext des Geräts') },
  { key: 'bestellnr', aliases: ['bestellnummer', 'order'], kind: 'text', label: N_('Bestellnummer'), desc: N_('Bestellnummer des Produkts') },
];
const shareGet = (d, k) => {
  switch (k) {
    case 'pa': return deviceAddressText(d);
    case 'name': return deviceName(d) || undefined;
    case 'produkt': return d.product?.text || undefined;
    case 'bestellnr': return d.product?.orderNumber || undefined;
    default: return undefined;
  }
};
const OPTIONS_KEY = 'openknx.share.options';
function savedOptions() {
  try { const o = JSON.parse(viewStorage().getItem(OPTIONS_KEY) || 'null'); return { omitNames: o?.omitNames === true, renumber: o?.renumber === true }; } catch { return { omitNames: false, renumber: false }; }
}
const shareable = (d) => !!d?.pid;

export function createShareDialog(host, props = {}) {
  let p = { project: { devices: [] }, selected: [], name: '', ...props };
  const chosen = new Set((p.selected ?? []).filter((id) => shareable((p.project.devices ?? []).find((d) => d.id === id))));
  let query = compileQuery('', SHARE_FIELDS);
  let closed = false;
  let resolve;
  const result = new Promise((r) => { resolve = r; });

  const frame = createDialogFrame({ kind: 'info', size: 'l', title: t('Projekt teilen'), icon: 'share-variant-outline', className: 'share-dialog', enterSubmits: false, escape: false, onCancel: () => done(null) });
  const dlg = frame.dialog;
  const nameId = `share-name-${++ids.n}`;
  const nameInput = el('input', 'form-input', { id: nameId, type: 'text', spellcheck: 'false', ...NO_AUTOFILL, maxlength: String(SHARE_NAME_MAX), 'data-key': 'name' });
  nameInput.value = shareFullName(p.name, t(SHARE_NAME));
  const searchInput = el('input', '', { type: 'text', spellcheck: 'false', ...NO_AUTOFILL, placeholder: t('Geräte suchen'), 'aria-label': t('Geräte suchen') });
  const search = el('div', 'search-box share-search', {}, searchInput);
  const allBtn = el('button', 'msg-btn share-pick', { type: 'button', 'data-action': 'all', text: t('Alle') });
  const noneBtn = el('button', 'msg-btn share-pick', { type: 'button', 'data-action': 'none', text: t('Keine') });
  const list = el('div', 'share-list', { role: 'group', 'aria-label': t('Geräte') });
  const empty = el('div', 'share-empty');
  const summary = el('span', 'share-summary', { 'aria-live': 'polite' });
  frame.setStatus(summary);
  const opts = savedOptions();
  const optionBox = (key, label) => {
    const id = `share-opt-${key}-${++ids.n}`;
    const box = el('input', 'form-check', { id, type: 'checkbox', 'data-key': key });
    box.checked = opts[key];
    box.addEventListener('change', () => {
      opts[key] = box.checked;
      try { viewStorage().setItem(OPTIONS_KEY, JSON.stringify(opts)); } catch { }
    });
    return el('div', 'form-field form-field--check', {}, box, el('label', 'form-label', { for: id, text: label }));
  };
  const options = el('div', 'share-options', { role: 'group', 'aria-label': t('Gruppenstruktur verbergen') },
    optionBox('omitNames', t('Gruppenadressnamen weglassen')),
    optionBox('renumber', t('Gruppenadressen neu vergeben (aufsteigend)')));
  const ok = el('button', 'msg-btn is-primary', { type: 'button', 'data-action': 'share', text: t('Teilen') });
  const cancel = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Abbrechen') });
  frame.body.append(
    el('div', 'share-main', {},
      el('p', 'share-intro', { text: t('Exportiert nur die gewählten Geräte mit ihrer Topologie und ihren Gruppenadressen – ohne Projektdaten, Namen, Datum, Projektbild, Kommentare und Schlüssel. Die Datei ist nicht verschlüsselt; Datum und Uhrzeit stehen im Dateinamen.') }),
      el('div', 'form-field', {}, el('label', 'form-label', { for: nameId, text: t('Name') }), nameInput),
      el('div', 'share-tools', {}, search, allBtn, noneBtn),
      list, empty, options));
  frame.setButtons([ok, cancel]);

  const devices = () => p.project.devices ?? [];
  const matches = (d) => query.empty || query.match((k) => shareGet(d, k));
  const visible = () => devices().filter((d) => shareable(d) && matches(d));

  function render() {
    const groups = new Map();
    for (const d of devices()) {
      if (!matches(d)) continue;
      const line = lineOf(d.address) ?? NO_LINE;
      (groups.get(line) ?? groups.set(line, []).get(line)).push(d);
    }
    const rows = [];
    for (const line of [...groups.keys()].sort(lineSort)) {
      const devs = groups.get(line).sort(addrSort);
      const pickable = devs.filter(shareable);
      const n = pickable.filter((d) => chosen.has(d.id)).length;
      const box = el('input', 'form-check', { type: 'checkbox', 'aria-label': t('Alle Geräte der Linie') });
      box.checked = n > 0 && n === pickable.length;
      box.indeterminate = n > 0 && n < pickable.length;
      box.disabled = !pickable.length;
      box.addEventListener('change', () => { for (const d of pickable) { if (box.checked) chosen.add(d.id); else chosen.delete(d.id); } render(); });
      const text = line === NO_LINE ? t('Geräte ohne Linie') : lineLabel(p.project.topology ?? { areas: [] }, line, t);
      rows.push(el('label', 'share-line', { 'data-line': line }, box,
        el('span', `share-icon mdi mdi-${line.endsWith('.0') ? 'lan' : 'transit-connection-variant'}`, { 'aria-hidden': 'true' }),
        el('span', 'share-text', { text }),
        el('span', 'share-count', { text: `${n}/${pickable.length}` })));
      for (const d of devs) {
        const can = shareable(d);
        const cb = el('input', 'form-check', { type: 'checkbox' });
        cb.checked = chosen.has(d.id);
        cb.disabled = !can;
        cb.addEventListener('change', () => { if (cb.checked) chosen.add(d.id); else chosen.delete(d.id); render(); });
        rows.push(el('label', `share-device${can ? '' : ' is-disabled'}`, { 'data-id': d.id, title: can ? '' : t('Ohne Produktdaten im Projekt – nicht teilbar') }, cb,
          deviceIconEl('share-icon'),
          el('span', 'share-text', { text: deviceLabel(d) }),
          el('span', 'share-product', { text: can ? d.product?.text ?? '' : t('ohne Produktdaten') })));
      }
    }
    list.replaceChildren(...rows);
    empty.textContent = devices().length ? t('Keine Geräte gefunden.') : t('Das Projekt hat keine Geräte.');
    empty.hidden = rows.length > 0;
    list.hidden = !rows.length;
    sync();
  }

  function sync() {
    const { counts } = shareProject(p.project, [...chosen]);
    summary.textContent = counts.devices
      ? [tn(counts.devices, '1 Gerät', '{n} Geräte'), tn(counts.lines, '1 Linie', '{n} Linien'), tn(counts.groupAddresses, '1 Gruppenadresse', '{n} Gruppenadressen')].join(' · ')
      : t('Keine Geräte gewählt');
    ok.disabled = !counts.devices;
  }

  const done = (v) => {
    if (closed) return;
    closed = true;
    searchBox.destroy();
    frame.close();
    p.onClose?.(v);
    resolve(v);
  };
  const submit = () => {
    const ids = devices().filter((d) => chosen.has(d.id)).map((d) => d.id);
    if (ids.length) done({ devices: ids, name: nameInput.value.trim() || t(SHARE_NAME), omitNames: opts.omitNames, renumber: opts.renumber });
  };

  const searchBox = createSearchBox(search, { history: false, fields: SHARE_FIELDS,
    onChange: (v, q) => { query = q ?? compileQuery(v, SHARE_FIELDS); render(); } });
  allBtn.addEventListener('click', () => { for (const d of visible()) chosen.add(d.id); render(); });
  noneBtn.addEventListener('click', () => { for (const d of visible()) chosen.delete(d.id); render(); });
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  ok.addEventListener('click', submit);
  cancel.addEventListener('click', () => done(null));
  guardDialogEsc(dlg, search, () => done(null));

  render();
  frame.open(host);
  searchInput.focus();

  return {
    result,
    element: dlg,
    update(next = {}) {
      if (closed) return;
      p = { ...p, ...next };
      if ('name' in next) nameInput.value = shareFullName(p.name, t(SHARE_NAME));
      render();
    },
    destroy() { done(null); },
  };
}

export function askShare(opts) {
  return createShareDialog(document.body, opts).result;
}
