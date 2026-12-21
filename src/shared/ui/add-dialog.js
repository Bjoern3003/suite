import { el, NO_AUTOFILL } from './dom.js';
import { holdRepeat, holdKeys, createHolder } from './hold-repeat.js';
import { t } from './i18n.js';
import { wheelStep } from './wheel-step.js';
import { uiSelect, boxedSelect } from './ui-select.js';
import { createDialogFrame } from './dialog-frame.js';
import { addressField } from './address-field.js';
import { parseNumber, numberSpinner } from './number-spinner.js';
import { assignNumbers } from '../core/topology.js';

const ids = { n: 0 };

export function addNumberField(value, { min, max, label, disabled = false, cls = '', onChange }) {
  const fb = Math.min(max, Math.max(min, 0));
  const inp = el('input', `ui-input ui-number add-dialog-num ${cls}`.trim(), { type: 'text', inputmode: 'numeric', value: String(value), spellcheck: 'false', 'aria-label': label, ...NO_AUTOFILL });
  inp.disabled = disabled;
  const sync = () => {
    const n = parseInt(inp.value, 10);
    up.disabled = disabled || !(n < max);
    down.disabled = disabled || !(n > min);
  };
  const set = (n) => { const v = Math.min(max, Math.max(min, n)); const same = String(v) === inp.value; inp.value = String(v); sync(); onChange(v); return !same; };
  const holder = createHolder();
  const spinBtn = (dir, title) => {
    const b = el('button', `ui-updown-btn ui-updown-${dir}`, { type: 'button', tabindex: '-1', title, 'aria-label': title });
    holdRepeat(b, () => set((parseInt(inp.value, 10) || fb) + (dir === 'up' ? 1 : -1)), { holder });
    return b;
  };
  const up = spinBtn('up', t('Erhöhen'));
  const down = spinBtn('down', t('Verringern'));
  inp.addEventListener('input', () => { const n = parseInt(inp.value, 10); if (Number.isInteger(n)) onChange(Math.min(max, Math.max(min, n))); sync(); });
  inp.addEventListener('change', () => set(parseInt(inp.value, 10) || fb));
  holdKeys(inp, (dir) => set((parseInt(inp.value, 10) || fb) + dir), { holder });
  wheelStep(inp, { step: (d) => set((parseInt(inp.value, 10) || fb) + d), enabled: () => !disabled });
  sync();
  return { box: el('div', `ui-updown ui-updown-std add-dialog-spin${disabled ? ' is-disabled' : ''}`, {}, inp, el('span', 'ui-updown-btns', {}, up, down)), input: inp };
}

export function createAddDialog(host, initial = {}) {
  let props = { title: '', under: '', rows: [{ name: '' }], max: 99, usages: null, medias: null, defaultMedium: '', placeholder: '', numbers: null, paste: false, brief: '', onClose: null, ...initial };
  const uid = ++ids.n;
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  const makeRows = () => (props.rows?.length ? props.rows : [{ name: '' }]).map((r) => ({ name: r.name ?? '', usage: r.usage ?? '', medium: r.medium ?? props.defaultMedium }));
  let rows = makeRows();
  let mode = 'fill';
  let offset = 1;
  let pasteCount = 1;
  let start = firstFree();
  let field = null;
  let offsetField = null;
  let startRadio = null;
  let offsetRadio = null;

  const frame = createDialogFrame({ kind: 'info', size: 'm', title: props.title, icon: props.paste ? 'content-paste' : 'plus-circle-outline', className: 'add-dialog topology-add', enterSubmits: false, onCancel: () => done(null) });
  const dlg = frame.dialog;
  const briefEl = el('p', 'add-dialog-brief');
  const grid = el('div', 'add-dialog-rows', { role: 'group' });
  const group = el('fieldset', 'add-dialog-group');
  const ok = el('button', 'msg-btn is-primary', { type: 'button', text: t('OK') });
  const cancel = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Abbrechen') });
  frame.body.append(briefEl, grid);
  frame.setButtons([ok, cancel]);

  function firstFree() {
    const nm = props.numbers;
    if (!nm) return 0;
    for (let n = nm.min; n <= nm.max; n++) if (!nm.taken?.has(n) && !nm.skip?.(n)) return n;
    return nm.min;
  }

  const done = (v) => {
    if (closed) return;
    closed = true;
    frame.close();
    props.onClose?.(v);
    resolve(v);
  };

  function plan() {
    const nm = props.numbers;
    if (!nm) return { numbers: null, message: '', where: '' };
    const base = { min: nm.min, max: nm.max, taken: nm.taken ?? new Set(), skip: nm.skip ?? null };
    let r;
    if (props.paste && mode === 'offset') {
      const out = [];
      const used = new Set(base.taken);
      let bad = Number.isInteger(offset) ? null : { error: 'range' };
      for (let k = 1; k <= pasteCount && !bad; k++) {
        for (const src of nm.sources ?? []) {
          const n = src + offset * k;
          if (n < nm.min || n > nm.max) { bad = { error: 'range' }; break; }
          if (used.has(n) || base.skip?.(n)) { bad = { error: 'taken', n }; break; }
          used.add(n);
          out.push(n);
        }
      }
      r = bad ?? { numbers: out };
    } else {
      r = assignNumbers({ count: props.paste ? pasteCount * (nm.sources?.length ?? 1) : rows.length, mode, start, ...base });
    }
    if (r.numbers) return { numbers: r.numbers, message: '', where: '' };
    const label = nm.label ?? ((n) => String(n));
    const message = r.error === 'taken' ? t('{label} ist schon vergeben.', { label: label(r.n) })
      : r.error === 'range' ? t('Die Nummer muss zwischen {min} und {max} liegen.', { min: nm.min, max: nm.max })
        : t('Es sind nicht genug freie Nummern vorhanden.');
    return { numbers: null, message, where: mode === 'offset' ? 'offset' : r.error === 'full' && mode !== 'start' ? 'option' : 'field' };
  }
  function check() {
    const { message, where } = plan();
    field?.setInvalid(where === 'field' ? message : '');
    if (offsetField) { offsetField.element.classList.toggle('is-invalid', where === 'offset'); if (where === 'offset') offsetField.element.title = message; else offsetField.element.removeAttribute('title'); }
    group.querySelectorAll('.add-dialog-choice').forEach((c) => c.classList.toggle('is-invalid', where === 'option' && c.dataset.mode === mode));
    ok.disabled = !!message;
    if (message) ok.title = message; else ok.removeAttribute('title');
    const ph = props.placeholder;
    grid.querySelectorAll('.add-dialog-name').forEach((inp, i) => { inp.placeholder = typeof ph === 'function' ? ph(rows[i], i, rows.length) : ph; });
    return !message;
  }
  const values = () => {
    const { numbers } = plan();
    if (props.paste) return { count: pasteCount, mode, start, offset, numbers };
    return { rows: rows.map((r, i) => ({ name: r.name.trim(), ...(props.usages && { usage: r.usage }), ...(props.medias && { medium: r.medium }), ...(numbers && { number: numbers[i] }) })), ...(props.numbers && { mode, start }) };
  };
  const submit = () => { if (check()) done(values()); };

  function renderRows(focus = null) {
    if (props.paste) {
      const num = numberSpinner({ id: `add-${uid}-count-0`, value: pasteCount, min: 1, max: props.max, commitDelay: 0, ariaLabel: t('Anzahl der Kopien') });
      for (const ev of ['input', 'change']) num.element.addEventListener(ev, () => { const n = parseNumber(num.input.value); pasteCount = n === null || n < 1 ? 1 : Math.min(n, props.max); check(); });
      grid.replaceChildren(el('div', 'add-dialog-row is-paste', {}, el('label', 'add-dialog-label is-count', { for: num.input.id, text: t('Anzahl der Kopien') }), num.element));
      check();
      return;
    }
    const cls = props.usages ? ' has-usage' : props.medias ? ' has-medium' : '';
    const head = el('div', `add-dialog-row is-head${cls}`, {},
      el('label', 'add-dialog-label is-name', { for: `add-${uid}-name-0`, text: t('Name') }),
      ...(props.usages ? [el('label', 'add-dialog-label is-usage', { for: `add-${uid}-usage-0`, text: t('Nutzung') })] : []),
      ...(props.medias ? [el('span', 'add-dialog-label', { text: t('Medientyp') })] : []),
      el('span', 'add-dialog-label is-rows', { 'aria-hidden': 'true' }));
    const lines = rows.map((r, i) => {
      const name = el('input', 'add-dialog-name', { id: `add-${uid}-name-${i}`, type: 'text', value: r.name, spellcheck: 'false', 'aria-label': t('Name'), ...NO_AUTOFILL });
      name.addEventListener('input', () => { r.name = name.value; });
      let usage = null;
      if (props.usages) {
        usage = uiSelect('project-input project-select add-dialog-usage', { id: `add-${uid}-usage-${i}`, 'aria-label': t('Nutzung') }, props.usages);
        usage.value = r.usage;
        usage.addEventListener('change', () => { r.usage = usage.value; });
      }
      let sel = null;
      if (props.medias) {
        sel = uiSelect('ui-select form-select', { 'aria-label': t('Medientyp') }, props.medias.map((m) => ({ value: m, label: m })));
        sel.value = r.medium;
        sel.addEventListener('change', () => { r.medium = sel.value; check(); });
      }
      const remove = el('button', 'add-dialog-rowbtn', { type: 'button', title: t('Zeile entfernen'), 'aria-label': t('Zeile entfernen'), 'data-row': 'remove' }, el('span', 'mdi mdi-minus'));
      if (rows.length < 2) remove.style.visibility = 'hidden';
      remove.addEventListener('click', () => { if (rows.length > 1) { rows.splice(i, 1); renderRows(Math.min(i, rows.length - 1)); } });
      const add = el('button', 'add-dialog-rowbtn', { type: 'button', title: t('Zeile darunter einfügen'), 'aria-label': t('Zeile darunter einfügen'), 'data-row': 'add' }, el('span', 'mdi mdi-plus'));
      add.addEventListener('click', () => { rows.splice(i + 1, 0, { name: r.name, usage: r.usage, medium: r.medium }); renderRows(i + 1); });
      return el('div', `add-dialog-row${cls}`, { 'data-index': String(i) }, name, ...(usage ? [boxedSelect(usage)] : []), ...(sel ? [sel] : []), el('span', 'add-dialog-rowbtns', {}, add, remove));
    });
    grid.replaceChildren(head, ...lines);
    if (focus !== null) { const n = grid.querySelectorAll('.add-dialog-name')[focus]; n?.focus(); n?.select(); }
    check();
  }

  function renderGroup() {
    const nm = props.numbers;
    if (!nm) { group.remove(); group.replaceChildren(); field = null; return; }
    if (!group.isConnected) frame.body.append(group);
    const name = `add-${uid}-mode`;
    field = addressField({ value: start, min: nm.min, max: nm.max, prefix: nm.prefix ?? '', suffix: nm.suffix ?? '', boxClass: nm.wide ? 'is-wide' : '', commitDelay: 0, ariaLabel: t('Starte mit') });
    const pick = () => { if (mode !== 'start') { mode = 'start'; startRadio.checked = true; } const n = parseNumber(field.input.value); start = n === null ? NaN : n; check(); };
    for (const ev of ['input', 'change']) field.element.addEventListener(ev, pick);
    const radio = (value, text, extra = null) => {
      const r = el('input', 'add-dialog-radio', { type: 'radio', name, value, id: `${name}-${value}` });
      r.checked = mode === value;
      r.addEventListener('change', () => { if (r.checked) { mode = value; check(); } });
      return { r, node: el('div', 'add-dialog-choice', { 'data-mode': value }, r, el('label', '', { for: `${name}-${value}`, text }), extra) };
    };
    const fill = radio('fill', t('Auffüllen (erste freie)'));
    const append = radio('append', t('Anhängen'));
    const starting = radio('start', t('Starte mit'), field.element);
    startRadio = starting.r;
    const nodes = [fill.node, append.node, starting.node];
    if (props.paste) {
      offsetField = numberSpinner({ value: offset, min: -nm.max, max: nm.max, integer: false, commitDelay: 0, ariaLabel: t('Versatz') });
      const pickOffset = () => { if (mode !== 'offset') { mode = 'offset'; offsetRadio.checked = true; } const n = parseNumber(offsetField.input.value, false); offset = n === null || !Number.isInteger(n) ? NaN : n; check(); };
      for (const ev of ['input', 'change']) offsetField.element.addEventListener(ev, pickOffset);
      const off = radio('offset', t('Versatz'), offsetField.element);
      offsetRadio = off.r;
      nodes.push(off.node);
    }
    group.classList.toggle('is-2x2', !!props.paste);
    group.replaceChildren(el('legend', 'add-dialog-legend', { text: t('Adresse erzeugen') }), ...nodes);
  }

  function renderHead() {
    frame.setTitle(props.title);
    if (props.under) frame.titleEl.append(' ', el('span', 'add-dialog-under', { text: props.under }));
    dlg.setAttribute('aria-label', [props.title, props.under].filter(Boolean).join(' '));
    briefEl.textContent = props.brief ?? '';
    briefEl.title = props.brief ?? '';
    briefEl.hidden = !props.brief;
  }

  ok.addEventListener('click', submit);
  cancel.addEventListener('click', () => done(null));
  dlg.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches?.('input[type="text"]')) { e.preventDefault(); e.target.dispatchEvent(new Event('change')); if (!ok.disabled) submit(); } });

  renderHead();
  renderGroup();
  renderRows();
  frame.open(host);
  const first = grid.querySelector('.add-dialog-name') ?? grid.querySelector('input');
  first?.focus();
  first?.select();

  return {
    result,
    element: dlg,
    update(next = {}) {
      if (closed) return;
      props = { ...props, ...next };
      if ('rows' in next) rows = makeRows();
      if ('numbers' in next) { start = firstFree(); mode = 'fill'; }
      renderHead();
      renderGroup();
      renderRows();
    },
    destroy() { done(null); },
  };
}

export const askAdd = (props) => createAddDialog(document.body, props).result;
