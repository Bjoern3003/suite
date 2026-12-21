import { el } from './dom.js';
import { t } from './i18n.js';
import { createDialogFrame } from './dialog-frame.js';
import { createColumnTable } from './column-table.js';
import { commonNamePrefix, renameName, nameHits, renameChanges } from '../core/ga-rename.js';

const ids = { n: 0 };

export function openGaRenameDialog({ items, host = document.body }) {
  return new Promise((resolve) => {
    let closed = false;
    let table = null;
    const done = (result) => { if (closed) return; closed = true; table?.destroy(); frame.close(); resolve(result); };
    const frame = createDialogFrame({ kind: 'info', size: 'm', title: t('Mehrfach umbenennen'), icon: 'find-replace', className: 'form-dialog ga-replace-dialog', enterSubmits: true, onCancel: () => done(null) });
    const prefix = commonNamePrefix(items.map((g) => g.name));

    const field = (label, value) => {
      const id = `ga-replace-${++ids.n}`;
      const input = el('input', 'form-input', { id, type: 'text', spellcheck: 'false', autocomplete: 'off' });
      input.value = value;
      return { input, node: el('div', 'form-field', {}, el('label', 'form-label', { for: id, text: label }), input) };
    };
    const search = field(t('Suchen'), prefix);
    const repl = field(t('Ersetzen durch'), prefix);
    const tableHost = el('div', 'ga-replace-table');
    frame.body.append(el('div', 'form-main', {}, el('div', 'form-fields', {}, search.node, repl.node), tableHost));

    const ok = el('button', 'msg-btn is-primary', { type: 'button', text: t('Ersetzen') });
    const cancel = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Abbrechen') });
    frame.setButtons([ok, cancel]);
    ok.addEventListener('click', () => { if (!ok.disabled) done(renameChanges(items, search.input.value, repl.input.value)); });
    cancel.addEventListener('click', () => done(null));

    const newName = (name, s, r) => {
      if (!nameHits(name, s)) return name;
      const out = [];
      name.split(s).forEach((p, i) => {
        if (i && r !== '') out.push(el('span', 'ga-replace-hit', { text: r }));
        if (p !== '') out.push(p);
      });
      return el('span', '', {}, ...out);
    };
    const props = () => {
      const s = search.input.value;
      const r = repl.input.value;
      ok.disabled = !items.some((g) => nameHits(g.name, s));
      return {
        storeKey: 'openknx.cols.gareplace', cls: 'data-table project-devices-table ga-replace-grid', fitCells: true, items,
        columns: [
          { key: 'address', title: t('Adresse'), sample: '31/7/255' },
          { key: 'name', title: t('Name (alt)'), grow: 1, minWidth: 120 },
          { key: 'new', title: t('Neuer Name'), grow: 1, minWidth: 120 },
        ],
        value: (g, k) => (k === 'new' ? renameName(g.name, s, r) : k === 'name' ? g.name : g.address),
        row: (g) => {
          const tr = el('tr', nameHits(g.name, s) ? 'ga-replace-row' : 'ga-replace-row is-ignored', { 'data-ga-replace': g.id });
          return { tr, cells: { address: g.address, name: g.name, new: newName(g.name, s, r) } };
        },
      };
    };

    frame.open(host);
    table = createColumnTable(tableHost, props());
    const refresh = () => table.update(props());
    search.input.addEventListener('input', refresh);
    repl.input.addEventListener('input', refresh);
    search.input.focus();
    search.input.select();
  });
}
