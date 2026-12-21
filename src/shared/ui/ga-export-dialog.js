import { el, NO_AUTOFILL } from './dom.js';
import { t, tn } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { createDialogFrame } from './dialog-frame.js';
import { uiSelect, labelSelect } from './ui-select.js';
import { ask } from './dialog.js';
import { saveBlob } from './save-blob.js';
import { namesOptions, addressOptions, radioGroup } from './ga-transfer-ui.js';
import { GaExportError, exportGaXml, exportGaCsvDetailed, exportOpenKnxTsv, gaExportBytes, GA_EXPORT_CHARSET, GA_EXPORT_FORMATS, CSV_NAMES, CSV_ADDRESS, CSV_SEPARATORS, TSV_FILE_NAME, csvOptionsOf, csvLevelsOf } from '../core/ga-export.js';
import { gaStyleOf } from '../core/group-addresses.js';
import { FILE_CHARSETS } from '../core/text-file.js';
import { viewStorage } from '../platform/view-storage.js';

export const GA_EXPORT_KEY = 'openknx.gaExport';
const ids = { n: 0 };
const EXT = { xml: 'xml', csv: 'csv', tsv: 'tsv' };
const MIME = { xml: 'application/xml', csv: 'text/csv', tsv: 'text/tab-separated-values' };
const FORMAT_LABEL = { xml: 'ETS-XML', csv: 'CSV', tsv: 'OpenKNX TSV' };
const CHARSET_LABEL = { 'utf-8': N_('UTF-8'), 'utf-8-bom': N_('UTF-8 mit BOM'), 'windows-1252': N_('Windows-1252 (ANSI)'), 'iso-8859-1': N_('ISO 8859-1') };
const SEPARATOR_LABEL = { '\t': N_('Tabulator'), ',': N_('Komma'), ';': N_('Semikolon') };
const DEFAULTS = { format: 'xml', charset: GA_EXPORT_CHARSET.xml, header: true, separator: '\t', names: undefined, address: undefined };

export function loadGaExportPrefs(storage = viewStorage()) {
  let v = null;
  try { v = JSON.parse(storage?.getItem(GA_EXPORT_KEY) || 'null'); } catch { }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ...DEFAULTS };
  return {
    format: GA_EXPORT_FORMATS.includes(v.format) ? v.format : DEFAULTS.format,
    charset: FILE_CHARSETS.includes(v.charset) ? v.charset : DEFAULTS.charset,
    header: typeof v.header === 'boolean' ? v.header : DEFAULTS.header,
    separator: CSV_SEPARATORS.includes(v.separator) ? v.separator : DEFAULTS.separator,
    names: CSV_NAMES.includes(v.names) ? v.names : undefined,
    address: CSV_ADDRESS.includes(v.address) ? v.address : undefined,
  };
}
export function saveGaExportPrefs(prefs, storage = viewStorage()) {
  try { storage?.setItem(GA_EXPORT_KEY, JSON.stringify(prefs)); } catch { }
}

export function gaExportFileName(projectName, format) {
  if (format === 'tsv') return TSV_FILE_NAME;
  const base = String(projectName ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'Gruppenadressen';
  return `${base}.${EXT[format]}`;
}

export function buildGaExport(tree, { format, charset, names, address, header, separator, selection = null }) {
  const cs = format === 'csv' ? charset : GA_EXPORT_CHARSET[format];
  let ambiguous = [];
  let text;
  if (format === 'xml') text = exportGaXml(tree, { selection });
  else if (format === 'csv') ({ text, ambiguous } = exportGaCsvDetailed(tree, { names, address, header, separator, selection }));
  else text = exportOpenKnxTsv(tree, { selection });
  return { ...gaExportBytes(text, format, cs), mime: MIME[format], ambiguous };
}

export function createGaExportDialog(host, { tree, selection = null, projectName = '', storage = viewStorage() } = {}) {
  const style = gaStyleOf(tree);
  const levels = csvLevelsOf(style);
  const allowed = csvOptionsOf(style);
  const prefs = loadGaExportPrefs(storage);
  const format = prefs.format;
  const pick = (list, v) => (list.includes(v) ? v : list[0]);
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  let busy = false;

  const frame = createDialogFrame({ kind: 'info', size: 'm', title: t('Gruppenadressen exportieren'), icon: 'file-export-outline', className: 'ga-export-dialog', enterSubmits: false, onCancel: () => done(false) });
  const done = (ok) => { if (closed) return; closed = true; frame.close(); resolve(ok); };

  const field = (label, control, cls = '') => {
    const id = `ga-export-${++ids.n}`;
    control.id = id;
    const lab = el('label', 'form-label', { for: id, text: label });
    if (control.classList.contains('ui-select')) labelSelect(lab, control);
    return el('div', `form-field ${cls}`.trim(), {}, lab, control);
  };
  const select = (key, options, value) => { const s = uiSelect('ui-select form-select', { 'data-key': key }, options); s.value = value; return s; };

  const formatSel = radioGroup({ key: 'format', legend: t('Format'), name: `ga-export-format-${++ids.n}`, value: format,
    options: GA_EXPORT_FORMATS.map((f) => ({ value: f, label: FORMAT_LABEL[f], })) });
  const namesSel = select('names', namesOptions(levels, allowed.names), pick(allowed.names, prefs.names));
  const addressSel = select('address', addressOptions(levels, allowed.address), pick(allowed.address, prefs.address));
  addressSel.disabled = allowed.address.length < 2;
  const headerBox = el('input', 'form-check', { type: 'checkbox', 'data-key': 'header' });
  headerBox.checked = prefs.header;
  const headerId = `ga-export-${++ids.n}`;
  headerBox.id = headerId;
  const sepSel = select('separator', CSV_SEPARATORS.map((s) => ({ value: s, label: t(SEPARATOR_LABEL[s]) })), prefs.separator);
  const charsetSel = select('charset', FILE_CHARSETS.map((c) => ({ value: c, label: t(CHARSET_LABEL[c]) })), prefs.charset);
  const nameInput = el('input', 'form-input', { type: 'text', spellcheck: 'false', maxlength: '200', 'data-key': 'name', ...NO_AUTOFILL });
  nameInput.value = gaExportFileName(projectName, format);
  let nameEdited = false;

  const scopeText = selection ? tn(selection.length, 'Umfang: 1 ausgewähltes Element', 'Umfang: {n} ausgewählte Elemente') : t('Umfang: alle Gruppenadressen');
  const csvBox = el('div', 'ga-export-csv', {},
    field(t('Namen'), namesSel),
    field(t('Adresse'), addressSel),
    field(t('Trennzeichen'), sepSel),
    el('div', 'form-field form-field--check', {}, headerBox, el('label', 'form-label', { for: headerId, text: t('Export mit Kopfzeilen') })));
  const errorEl = el('div', 'form-error', { role: 'alert' });
  frame.body.append(el('div', 'form-main', {},
    el('div', 'form-note ga-export-scope', { text: scopeText }),
    el('div', 'form-fields', {}, formatSel, csvBox, field(t('Zeichensatz'), charsetSel), field(t('Dateiname'), nameInput)),
    errorEl));

  const ok = el('button', 'msg-btn is-primary', { type: 'button', 'data-action': 'export', text: t('Exportieren') });
  const cancel = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Abbrechen') });
  frame.setButtons([ok, cancel]);

  const current = () => ({ format: formatSel.value, charset: charsetSel.value, names: namesSel.value, address: addressSel.value, header: headerBox.checked, separator: sepSel.value });
  function sync() {
    const f = formatSel.value;
    csvBox.hidden = f !== 'csv';
    charsetSel.disabled = f !== 'csv';
    if (f !== 'csv') charsetSel.value = GA_EXPORT_CHARSET[f];
    if (!nameEdited) nameInput.value = gaExportFileName(projectName, f);
    else if (f === 'tsv') nameInput.value = TSV_FILE_NAME;
    errorEl.textContent = '';
  }
  let lastFormat = format;
  formatSel.addEventListener('change', () => {
    if (lastFormat !== 'csv' && formatSel.value === 'csv') charsetSel.value = prefs.charset;
    lastFormat = formatSel.value;
    sync();
  });
  nameInput.addEventListener('input', () => { nameEdited = true; });
  nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok.click(); } });
  cancel.addEventListener('click', () => done(false));

  ok.addEventListener('click', async () => {
    if (busy || closed) return;
    const o = current();
    const name = nameInput.value.trim() || gaExportFileName(projectName, o.format);
    busy = true;
    ok.disabled = true;
    try {
      let built;
      try { built = buildGaExport(tree, { ...o, selection }); } catch (e) { errorEl.textContent = e instanceof GaExportError ? t(e.message) : String(e?.message ?? e); return; }
      if (o.format === 'csv' && built.ambiguous.length) {
        const list = built.ambiguous.slice(0, 10).map((n) => `„${n}“`).join(', ') + (built.ambiguous.length > 10 ? ' …' : '');
        const yes = await ask(`${t('Diese Namen enthalten selbst „ > “ und lassen sich beim Import nicht eindeutig trennen: {names}', { names: list })}

${t('Trotzdem speichern?')}`, { kind: 'warning', icon: 'alert-outline', title: t('Namen nicht eindeutig') });
        if (!yes) return;
      }
      if (built.unmappable.length) {
        const chars = built.unmappable.slice(0, 30).join(' ') + (built.unmappable.length > 30 ? ' …' : '');
        const yes = await ask(`${t('Diese Zeichen gibt es im Zeichensatz {charset} nicht und sie werden als „?“ gespeichert: {chars}', { charset: t(CHARSET_LABEL[o.charset]), chars })}\n\n${t('Trotzdem speichern?')}`, { kind: 'warning', icon: 'alert-outline', title: t('Zeichen nicht darstellbar') });
        if (!yes) return;
      }
      saveBlob(new Blob([built.bytes], { type: built.mime }), name);
      const keepCharset = o.format === 'csv' ? o.charset : prefs.charset;
      const csv = o.format === 'csv';
      saveGaExportPrefs({ format: o.format, charset: keepCharset, header: o.header, separator: o.separator, names: csv ? o.names : prefs.names, address: csv ? o.address : prefs.address }, storage);
      done(true);
    } finally {
      busy = false;
      ok.disabled = false;
    }
  });

  sync();
  frame.open(host);
  (formatSel.querySelector('input:checked') ?? formatSel).focus?.();
  return { result, element: frame.dialog, destroy: () => done(false) };
}

export const askGaExport = (opts) => createGaExportDialog(document.body, opts).result;
