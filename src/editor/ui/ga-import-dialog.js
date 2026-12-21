import { el } from '../../shared/ui/dom.js';
import { t, tn } from '../../shared/ui/i18n.js';
import { N_ } from '../../shared/core/i18n.js';
import { createDialogFrame } from '../../shared/ui/dialog-frame.js';
import { uiSelect, labelSelect } from '../../shared/ui/ui-select.js';
import { namesOptions, addressOptions, radioGroup } from '../../shared/ui/ga-transfer-ui.js';
import { createColumnTable } from '../../shared/ui/column-table.js';
import { FILE_CHARSETS } from '../../shared/core/text-file.js';
import { CSV_SEPARATORS, csvOptionsOf, csvLevelsOf } from '../../shared/core/ga-export.js';
import { GA_IMPORT_KINDS, GA_IMPORT_TEXTS, detectGaFormat, detectCsvOptions, parseGaXml, parseGaCsv, resolveChoices, chooseKind, selectionToOps } from '../core/ga-import.js';

const ids = { n: 0 };
const FORMAT_LABEL = { xml: 'ETS-XML', csv: 'CSV' };
const CHARSET_LABEL = { 'utf-8': N_('UTF-8'), 'utf-8-bom': N_('UTF-8 mit BOM'), 'windows-1252': N_('Windows-1252 (ANSI)'), 'iso-8859-1': N_('ISO 8859-1') };
const SEPARATOR_LABEL = { '\t': N_('Tabulator'), ',': N_('Komma'), ';': N_('Semikolon') };
const KIND_LABEL = {
  groupMissing: N_('Neue Gruppe'), groupName: N_('Gruppenname abweichend'), new: N_('Neu'), changed: N_('Abweichend'),
  dptBlocked: N_('Datentyp nicht übernehmbar'), skipped: N_('Übersprungen'),
};
const KIND_ALL = { groupMissing: N_('Neue Gruppen anlegen'), groupName: N_('Gruppennamen übernehmen'), new: N_('Neue Gruppenadressen anlegen'), changed: N_('Abweichungen übernehmen') };
const FIELD_LABEL = { name: N_('Name'), description: N_('Beschreibung'), dpt: N_('Datentyp'), central: N_('Zentral'), unfiltered: N_('Durchgang'), security: N_('Sicherheit') };
const SECURITY_LABEL = { auto: N_('Auto'), on: N_('An'), off: N_('Aus') };
const COLUMNS = [
  { key: 'kind', title: N_('Fall'), minWidth: 150 },
  { key: 'address', title: N_('Adresse'), sample: '31/7/255' },
  { key: 'name', title: N_('Name'), grow: 1, minWidth: 120 },
  { key: 'change', title: N_('Änderung'), grow: 2, minWidth: 160 },
  { key: 'note', title: N_('Hinweis'), grow: 2, minWidth: 160 },
];

const valueText = (field, v) => {
  if (field === 'central' || field === 'unfiltered') return v ? t('Ja') : t('Nein');
  if (field === 'security') return SECURITY_LABEL[v] ? t(SECURITY_LABEL[v]) : String(v ?? '');
  return v === '' || v === null || v === undefined ? '–' : String(v);
};
const charsetOptions = () => FILE_CHARSETS.map((c) => ({ value: c, label: t(CHARSET_LABEL[c]) }));

export function createGaImportDialog(host, { api, project, style = 'ThreeLevel' } = {}) {
  const levels = csvLevelsOf(style);
  const allowed = csvOptionsOf(style);
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  let busy = false;
  const frame = createDialogFrame({ kind: 'info', size: 'm', title: t('Gruppenadressen importieren'), icon: 'file-import-outline', className: 'ga-import-dialog', bar: true, enterSubmits: false, onCancel: () => done(null) });
  const done = (v) => { if (closed) return; closed = true; table?.destroy(); frame.close(); resolve(v); };

  let file = null;
  let parsed = null;
  let plan = null;
  let choices = {};
  let filter = '';
  let table = null;
  let page = 'file';

  const field = (label, control, cls = '') => {
    const id = `ga-import-${++ids.n}`;
    control.id = id;
    const lab = el('label', 'form-label', { for: id, text: label });
    if (control.classList.contains('ui-select')) labelSelect(lab, control);
    return el('div', `form-field ${cls}`.trim(), {}, lab, control);
  };
  const select = (key, options, value) => { const s = uiSelect('ui-select form-select', { 'data-key': key }, options); if (value !== undefined) s.value = value; return s; };
  const input = el('input', '', { type: 'file', accept: '.xml,.csv,.txt,.tsv,text/xml,text/csv', hidden: true, 'data-action': 'file-input' });
  const pick = el('button', 'msg-btn', { type: 'button', 'data-action': 'pick', text: t('Datei wählen …') });
  const fileName = el('span', 'ga-import-file', { text: t('Keine Datei gewählt') });
  const formatSel = radioGroup({ key: 'format', legend: t('Format'), name: `ga-import-format-${++ids.n}`, value: 'xml', options: Object.entries(FORMAT_LABEL).map(([value, label]) => ({ value, label })) });
  const namesSel = select('names', namesOptions(levels, allowed.names), allowed.names[0]);
  const addressSel = select('address', addressOptions(levels, allowed.address), allowed.address[0]);
  addressSel.disabled = allowed.address.length < 2;
  const sepSel = select('separator', CSV_SEPARATORS.map((s) => ({ value: s, label: t(SEPARATOR_LABEL[s]) })), '\t');
  const headerBox = el('input', 'form-check', { type: 'checkbox', 'data-key': 'header' });
  const headerId = `ga-import-${++ids.n}`;
  headerBox.id = headerId;
  const charsetSel = select('charset', charsetOptions(), 'utf-8');
  const csvBox = el('div', 'ga-import-csv', {},
    field(t('Namen'), namesSel),
    field(t('Adresse'), addressSel),
    field(t('Trennzeichen'), sepSel),
    el('div', 'form-field form-field--check', {}, headerBox, el('label', 'form-label', { for: headerId, text: t('Die Datei hat eine Kopfzeile') })));
  const info = el('div', 'form-note ga-import-info');
  const warn = el('div', 'form-note is-warning ga-import-warn');
  const errorEl = el('div', 'form-error', { role: 'alert' });
  const filePage = el('div', 'form-main ga-import-page', {},
    el('div', 'ga-import-pick', {}, pick, fileName, input),
    el('div', 'form-fields', {}, formatSel, csvBox, field(t('Zeichensatz'), charsetSel)),
    info, warn, errorEl);

  const summary = el('div', 'ga-import-summary');
  const hintsEl = el('div', 'ga-import-hints');
  const tableHost = el('div', 'ga-import-table');
  const emptyEl = el('div', 'ga-import-empty', { role: 'status' });
  const reportPage = el('div', 'form-main ga-import-page ga-import-report', {}, summary, hintsEl, tableHost, emptyEl);
  frame.body.append(filePage, reportPage);
  const filterSel = select('filter', [{ value: '', label: t('Alle Fälle') }], '');
  const allBoxes = el('div', 'ga-import-alls');
  frame.bar.append(el('label', 'ga-import-bar-label', { text: t('Anzeigen') }), filterSel, allBoxes);

  const next = el('button', 'msg-btn is-primary', { type: 'button', 'data-action': 'next', text: t('Weiter'), disabled: true });
  const back = el('button', 'msg-btn', { type: 'button', 'data-action': 'back', text: t('Zurück') });
  const apply = el('button', 'msg-btn is-primary', { type: 'button', 'data-action': 'apply', text: t('Übernehmen') });
  const cancel = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Abbrechen') });
  const close = el('button', 'msg-btn is-primary', { type: 'button', text: t('Schließen') });

  const csvOptions = () => ({ names: namesSel.value, address: addressSel.value, levels, header: headerBox.checked, separator: sepSel.value, charset: charsetSel.value });
  function reparse() {
    parsed = null;
    errorEl.textContent = '';
    if (!file) { renderInfo(); return; }
    try {
      parsed = formatSel.value === 'xml' ? parseGaXml(file.bytes) : parseGaCsv(file.bytes, csvOptions());
      if (formatSel.value === 'xml' && parsed.charset) charsetSel.value = parsed.charset;
    } catch (e) { errorEl.textContent = String(e?.message ?? e); }
    renderInfo();
  }
  function load(name, bytes) {
    file = { name, bytes };
    fileName.textContent = name;
    plan = null;
    choices = {};
    filter = '';
    errorEl.textContent = '';
    const format = detectGaFormat(bytes, name);
    formatSel.value = format;
    if (format === 'csv') applyDetected(bytes);
    reparse();
  }
  function applyDetected(bytes) {
    const o = detectCsvOptions(bytes, { levels });
    if (allowed.names.includes(o.names)) namesSel.value = o.names;
    if (allowed.address.includes(o.address)) addressSel.value = o.address;
    headerBox.checked = !!o.header;
    sepSel.value = o.separator;
    charsetSel.value = o.charset ?? 'utf-8';
  }

  const warnLine = (w) => t(w.message, w.params ?? undefined);
  function renderInfo() {
    csvBox.hidden = formatSel.value !== 'csv';
    charsetSel.disabled = formatSel.value === 'xml';
    info.textContent = '';
    warn.textContent = '';
    warn.hidden = true;
    info.hidden = true;
    let ok = false;
    if (parsed?.error) errorEl.textContent = warnLine(parsed.error);
    else if (parsed) {
      const n = parsed.addresses.length;
      const parts = [tn(n, '1 Gruppenadresse gelesen', '{n} Gruppenadressen gelesen')];
      if (parsed.groups.length) parts.push(tn(parsed.groups.length, '1 Gruppe', '{n} Gruppen'));
      if (parsed.skipped.length) parts.push(tn(parsed.skipped.length, '1 Zeile nicht lesbar', '{n} Zeilen nicht lesbar'));
      info.textContent = parts.join(' · ');
      info.hidden = false;
      const notes = [];
      if (parsed.noMatch) notes.push(t(GA_IMPORT_TEXTS.noMatch));
      const bad = parsed.warnings.filter((w) => w.reason === 'undecodable');
      if (bad.length) notes.push(tn(bad.length, 'Zeile {line} enthält Zeichen, die der Zeichensatz {charset} nicht kennt – bitte den Zeichensatz prüfen.', 'In {n} Zeilen (erste: Zeile {line}) gibt es Zeichen, die der Zeichensatz {charset} nicht kennt – bitte den Zeichensatz prüfen.', { line: bad[0].line, charset: t(CHARSET_LABEL[parsed.charset] ?? parsed.charset ?? '') }));
      if (!parsed.noMatch && !n && !parsed.groups.length) notes.push(t('In der Datei wurden keine Gruppenadressen gefunden.'));
      warn.textContent = notes.join('\n');
      warn.hidden = !notes.length;
      ok = !parsed.noMatch && (n > 0 || parsed.groups.length > 0);
    }
    next.disabled = !ok || busy;
  }

  const rowsOf = () => plan.rows.filter((r) => !filter || r.kind === filter);
  const selected = () => resolveChoices(plan, choices);
  function changeText(r) {
    if (r.kind === 'changed') return r.diffs.map((d) => `${t(FIELD_LABEL[d.field])}: ${valueText(d.field, d.from)} → ${valueText(d.field, d.to)}`).join('; ');
    if (r.kind === 'groupName') return `${valueText('name', r.from)} → ${valueText('name', r.to)}`;
    if (r.kind === 'dptBlocked') return `${t(FIELD_LABEL.dpt)}: ${valueText('dpt', r.dptBlocked.from)} → ${valueText('dpt', r.dptBlocked.to)}`;
    if (r.kind === 'groupMissing') return tn(r.gas, '1 neue Gruppenadresse darunter', '{n} neue Gruppenadressen darunter');
    if (r.kind === 'new') return Object.entries(r.fields ?? {}).map(([f, v]) => `${t(FIELD_LABEL[f])}: ${valueText(f, v)}`).join('; ');
    return '';
  }
  function noteText(r, ignoredBy) {
    const out = [];
    if (r.kind === 'skipped') out.push(`${r.line ? `${t('Zeile {line}', { line: r.line })}: ` : ''}${t(r.message, r.params ?? undefined)}`);
    if (r.dptBlocked) out.push(t(r.dptBlocked.message, r.dptBlocked.params));
    if (r.nameElsewhere) out.push(t(r.nameElsewhere.message, r.nameElsewhere.params));
    if (r.security) out.push(r.security.message ? t(r.security.message) : '');
    if (ignoredBy) { const g = plan.rows.find((x) => x.id === ignoredBy); out.push(t(GA_IMPORT_TEXTS.groupIgnored, { group: g?.text ?? '' })); }
    return out.filter(Boolean).join(' ');
  }
  const kindCounts = () => Object.fromEntries(GA_IMPORT_KINDS.map((k) => [k, plan.counts[k] ?? 0]));
  function tableRow(r, res) {
    const st = res.get(r.id);
    const tr = el('tr', `ga-import-row is-${r.kind}${r.choice && !st.apply ? ' is-ignored' : ''}`, { 'data-ga-import': r.id });
    let lead = el('span', 'ga-import-none', { text: '' });
    if (r.choice) {
      const box = el('input', 'form-check', { type: 'checkbox', 'aria-label': r.kind === 'new' || r.kind === 'groupMissing' ? t('Anlegen') : t('Übernehmen'), title: r.kind === 'new' || r.kind === 'groupMissing' ? t('Anlegen') : t('Übernehmen') });
      box.checked = st.apply;
      box.disabled = !!st.ignoredBy;
      box.addEventListener('change', () => { choices = { ...choices, [r.id]: box.checked }; refresh(); });
      lead = box;
    }
    const name = r.kind === 'groupName' ? r.to : r.name ?? '';
    const note = noteText(r, st.ignoredBy);
    const cells = { kind: t(KIND_LABEL[r.kind]), address: r.text ?? '', name, change: changeText(r), note };
    return { tr, lead, cells };
  }
  const sortValue = (r, k) => (k === 'address' ? r.address ?? r.start ?? 0 : k === 'kind' ? GA_IMPORT_KINDS.indexOf(r.kind) : k === 'name' ? String(r.kind === 'groupName' ? r.to : r.name ?? '').toLocaleLowerCase('de') : 0);
  function drawTable() {
    const res = selected();
    const items = rowsOf();
    const props = {
      storeKey: 'openknx.cols.gaimport', cls: 'data-table project-devices-table ga-import-grid', columns: COLUMNS.map((c) => ({ ...c, title: t(c.title) })), items, lead: true, virtual: true, fitCells: true,
      value: sortValue, row: (r) => tableRow(r, res),
    };
    if (table) table.update(props); else table = createColumnTable(tableHost, props);
    tableHost.hidden = !items.length;
  }
  function renderBar() {
    const counts = kindCounts();
    const shown = GA_IMPORT_KINDS.filter((k) => counts[k]);
    filterSel.setOptions?.([{ value: '', label: t('Alle Fälle') }, ...shown.map((k) => ({ value: k, label: `${t(KIND_LABEL[k])} (${counts[k]})` }))]);
    filterSel.value = filter;
    const res = selected();
    allBoxes.replaceChildren(...['groupMissing', 'groupName', 'new', 'changed'].filter((k) => plan.rows.some((r) => r.kind === k && r.choice)).map((k) => {
      const rows = plan.rows.filter((r) => r.kind === k && r.choice);
      const on = rows.filter((r) => res.get(r.id).apply).length;
      const box = el('input', 'form-check', { type: 'checkbox', 'data-all': k });
      box.checked = on === rows.length;
      box.indeterminate = on > 0 && on < rows.length;
      box.addEventListener('change', () => { choices = chooseKind(plan, k, box.checked, choices); refresh(); });
      const id = `ga-import-${++ids.n}`;
      box.id = id;
      return el('span', 'ga-import-all', {}, box, el('label', 'form-label', { for: id, text: `${t(KIND_ALL[k])} (${rows.length})` }));
    }));
  }
  function renderSummary() {
    const ops = selectionToOps(plan, choices);
    const parts = [plan.empty ? t(GA_IMPORT_TEXTS.empty) : tn(ops.length, '1 Änderung ausgewählt', '{n} Änderungen ausgewählt')];
    parts.push(tn(plan.same, '1 Gruppenadresse unverändert', '{n} Gruppenadressen unverändert'));
    summary.textContent = parts.join(' · ');
    summary.classList.toggle('is-empty', plan.empty);
    frame.setStatus(plan.empty ? '' : tn(ops.length, '1 Änderung', '{n} Änderungen'));
    apply.disabled = !ops.length || busy;
    hintsEl.replaceChildren(...plan.hints.filter((h) => h.code !== 'empty').map((h) => el('div', 'form-note is-warning', { text: t(h.message, h.params ?? undefined) })),
      ...warningLines());
    emptyEl.hidden = !plan.empty;
    emptyEl.textContent = plan.empty ? t(GA_IMPORT_TEXTS.empty) : '';
    return ops;
  }
  function warningLines() {
    const w = plan.warnings ?? [];
    if (!w.length) return [];
    const shown = w.slice(0, 5).map((x) => el('div', 'form-note', { text: `${t('Zeile {line}', { line: x.line })}: ${t(x.message, x.params ?? undefined)}` }));
    if (w.length > shown.length) shown.push(el('div', 'form-note', { text: tn(w.length - shown.length, '… und 1 weiterer Hinweis zu einer Zeile', '… und {n} weitere Hinweise zu Zeilen') }));
    return shown;
  }
  function refresh() {
    renderSummary();
    renderBar();
    drawTable();
  }

  function show(p) {
    page = p;
    filePage.hidden = p !== 'file';
    reportPage.hidden = p !== 'report';
    frame.bar.hidden = p !== 'report';
    frame.dialog.classList.toggle('is-report', p === 'report');
    frame.dialog.classList.toggle('dlg--m', p !== 'report');
    frame.dialog.classList.toggle('dlg--xl', p === 'report');
    frame.setStatus('');
    if (p === 'file') { frame.setButtons([next, cancel]); renderInfo(); }
    else { frame.setButtons(plan.empty ? [back, close] : [apply, back, cancel]); refresh(); }
    frame.focusDefault();
  }

  pick.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const f = input.files?.[0];
    if (!f) return;
    try { load(f.name, new Uint8Array(await f.arrayBuffer())); } catch (e) { errorEl.textContent = String(e?.message ?? e); }
    input.value = '';
  });
  formatSel.addEventListener('change', () => {
    if (file && formatSel.value === 'csv') applyDetected(file.bytes);
    reparse();
  });
  for (const c of [namesSel, addressSel, sepSel, charsetSel]) c.addEventListener('change', reparse);
  headerBox.addEventListener('change', reparse);
  filterSel.addEventListener('change', () => { filter = filterSel.value; drawTable(); });
  next.addEventListener('click', async () => {
    if (busy || !parsed) return;
    busy = true;
    next.disabled = true;
    errorEl.textContent = '';
    try {
      plan = await api.importPlan(project, parsed);
      choices = {};
      filter = '';
      busy = false;
      show('report');
    } catch (e) { errorEl.textContent = String(e?.message ?? e); } finally { busy = false; renderInfo(); }
  });
  back.addEventListener('click', () => { table?.destroy(); table = null; show('file'); });
  cancel.addEventListener('click', () => done(null));
  close.addEventListener('click', () => done(null));
  apply.addEventListener('click', async () => {
    if (busy || !plan) return;
    const ops = selectionToOps(plan, choices);
    if (!ops.length) return;
    busy = true;
    apply.disabled = true;
    try {
      const res = await api.import(project, ops, { fileName: file?.name });
      done(res ?? {});
    } catch (e) {
      const at = Number.isInteger(e?.data?.index) ? ` (${t('Änderung {n}', { n: e.data.index + 1 })})` : '';
      hintsEl.prepend(el('div', 'form-error', { role: 'alert', text: `${String(e?.message ?? e)}${at}` }));
      busy = false;
      apply.disabled = false;
    }
  });

  frame.open(host);
  show('file');
  return { result, element: frame.dialog, destroy: () => done(null), get page() { return page; } };
}

export const openGaImport = (opts) => createGaImportDialog(document.body, opts).result;
