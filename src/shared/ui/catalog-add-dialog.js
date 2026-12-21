import { el } from './dom.js';
import { t, tn } from './i18n.js';
import { uiSelect, boxedSelect } from './ui-select.js';
import { addNumberField } from './add-dialog.js';
import { createDialogFrame } from './dialog-frame.js';
import { ADD_MAX, clampAddCount } from './catalog-add-targets.js';

const ids = { n: 0 };

export function createCatalogAddDialog(host, initial = {}) {
  let props = { products: [], views: [], view: '', value: null, count: 1, targetsOf: () => [], onViewChange: null, onClose: null, ...initial };
  let view = props.view || props.views[0]?.value || '';
  let value = props.value;
  let closed = false;
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  const uid = ++ids.n;

  const frame = createDialogFrame({ kind: 'info', size: 'l', title: t('Geräte hinzufügen'), icon: 'plus-circle-outline', className: 'add-dialog catalog-add-dialog', enterSubmits: false, onCancel: () => done(null) });
  const dlg = frame.dialog;
  const ok = el('button', 'msg-btn is-primary', { type: 'button', text: t('Hinzufügen') });
  const cancel = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Abbrechen') });
  frame.setButtons([ok, cancel]);

  const num = addNumberField(clampAddCount(props.count), { min: 1, max: ADD_MAX, label: t('Anzahl'), onChange: () => {} });
  num.input.id = `cat-add-${uid}-count`;
  const viewSel = uiSelect('project-input project-select catalog-add-select', { id: `cat-add-${uid}-view`, 'aria-label': t('Sicht') }, props.views.map((v) => ({ value: v.value, label: v.label })));
  const targetSel = uiSelect('project-input project-select catalog-add-select', { id: `cat-add-${uid}-target`, 'aria-label': t('Ziel') }, []);
  const head = el('div', 'add-dialog-row is-head is-catalog', {},
    el('label', 'add-dialog-label is-count', { for: num.input.id, text: t('Anzahl') }),
    el('label', 'add-dialog-label', { for: viewSel.id, text: t('Sicht') }),
    el('label', 'add-dialog-label', { for: targetSel.id, text: t('Ziel') }));
  const boxed = boxedSelect;
  const row = el('div', 'add-dialog-row is-catalog', {}, num.box, boxed(viewSel), boxed(targetSel));
  const productEl = el('div', 'catalog-add-products');
  const hint = el('div', 'form-note', { role: 'status' });
  frame.body.append(productEl, el('div', 'add-dialog-rows', { role: 'group' }, head, row), hint);

  function renderProducts() {
    const lines = props.products.map((p) => (p.order ? t('{name} ({order})', { name: p.name, order: p.order }) : p.name));
    productEl.hidden = !lines.length;
    productEl.replaceChildren(...(lines.length ? [el('span', 'add-dialog-label', { text: tn(lines.length, 'Produkt', 'Produkte') }), ...lines.map((l) => el('div', 'catalog-add-product', { text: l, title: l }))] : []));
  }
  const list = () => props.targetsOf(view) ?? [];
  function renderTargets() {
    const items = list();
    targetSel.setOptions(items.map((x) => ({ value: x.value, label: x.label, ...(x.disabled && { disabled: true }), ...(x.title && { title: x.title }) })));
    const usable = items.filter((x) => !x.disabled);
    if (!usable.some((x) => x.value === value)) value = usable[0]?.value ?? null;
    targetSel.value = value ?? '';
    targetSel.disabled = !usable.length;
    hint.textContent = usable.length ? '' : items.length ? t('Kein Ziel dieser Sicht passt zu allen markierten Produkten.') : t('Diese Sicht hat im Projekt kein Ziel für Geräte.');
    hint.hidden = !!usable.length;
    ok.disabled = !usable.length || value === null;
  }
  viewSel.value = view;
  viewSel.addEventListener('change', () => { view = viewSel.value; props.onViewChange?.(view); renderTargets(); });
  targetSel.addEventListener('change', () => { value = targetSel.value; ok.disabled = !value; });

  const done = (v) => {
    if (closed) return;
    closed = true;
    frame.close();
    props.onClose?.(v);
    resolve(v);
  };
  const submit = () => {
    if (ok.disabled) return;
    done({ count: clampAddCount(num.input.value), view, value });
  };
  ok.addEventListener('click', submit);
  cancel.addEventListener('click', () => done(null));
  dlg.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === num.input) { e.preventDefault(); submit(); } });

  renderProducts();
  renderTargets();
  frame.open(host);
  num.input.focus();
  num.input.select();

  return {
    result,
    element: dlg,
    update(next = {}) {
      if (closed) return;
      props = { ...props, ...next };
      if ('products' in next) renderProducts();
      if ('view' in next) { view = props.view; viewSel.value = view; }
      if ('value' in next) value = props.value;
      renderTargets();
    },
    destroy() { done(null); },
  };
}

export const askCatalogAdd = (props) => createCatalogAddDialog(document.body, props).result;
