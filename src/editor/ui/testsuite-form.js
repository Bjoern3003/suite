import { el, NO_AUTOFILL } from '../../shared/ui/dom.js';
import { t, tn } from '../../shared/ui/i18n.js';
import { setTip } from '../../shared/ui/tooltip.js';
import { numberSpinner } from '../../shared/ui/number-spinner.js';
import { uiSelect } from '../../shared/ui/ui-select.js';
import { createDptInput, dptInputWritable } from './dpt-input.js';
import { dptText } from '../../shared/core/group-addresses.js';
import { decodeDpt } from '../core/dpt-codec.js';
import { createTestsuiteGaField, gaPatch } from './testsuite-ga-field.js';
import { COND, KIND, GA_STEP_KINDS, PAUSE_SEC_MAX, PAUSE_MS_MAX, READ_TIMEOUT_SEC_MIN, READ_TIMEOUT_SEC_MAX, DEFAULT_READ_TIMEOUT_MS, dataOf, fitsDpt, isRangeDpt, validateStep } from '../core/testsuite.js';

export function defaultInput(names, dpt) {
  if (!dpt) return null;
  const values = names.valuesOf(dpt);
  if (!dptInputWritable(dpt, values)) return null;
  const inp = createDptInput({ dpt, values });
  const r = inp.read();
  inp.destroy?.();
  return r.error ? null : r;
}

const setting = (label, control, forId, cls = '') => el('div', `project-setting ${cls}`.trim(), {}, forId ? el('label', 'project-setting-label', { for: forId, text: label }) : el('span', 'project-setting-label', { text: label }), control);

const MIXED_VALUE = '\u0000mixed';

const markInvalid = (node, text) => {
  node?.classList.toggle('is-invalid', !!text);
  if (node) { if (text) node.setAttribute('aria-invalid', 'true'); else node.removeAttribute('aria-invalid'); setTip(node, text ? () => text : null, { at: 'element' }); }
};
const selectBox = (id, options, value, onPick, label, mixed = null) => {
  const sel = uiSelect('project-input project-select', { id, ...(label && { 'aria-label': label }) }, options.map(([v, l]) => ({ value: v, label: l })), mixed ? { placeholder: mixed } : {});
  sel.value = mixed ? MIXED_VALUE : value;
  sel.addEventListener('change', () => onPick(sel.value));
  return el('div', 'project-select-box', {}, sel, el('span', 'project-select-chevron mdi mdi-chevron-down', { 'aria-hidden': 'true' }));
};
const checkRow = (id, text, on, onPick, disabled = false, mixed = false) => {
  const cb = el('input', 'project-check', { id, type: 'checkbox', ...NO_AUTOFILL, disabled });
  cb.checked = !!on;
  cb.indeterminate = mixed;
  cb.addEventListener('change', () => onPick(cb.checked));
  const label = el('label', `project-check-row${disabled ? ' is-disabled' : ''}`, { for: id }, cb, el('span', '', { text }));
  return { cb, label, node: label };
};
const intField = (id, label, value, { min, max, step: by = 1 }, onPick) => {
  const sp = numberSpinner({ id, value, min, max, step: by, ariaLabel: label });
  if (value === undefined) { sp.input.placeholder = t('Mehrfachauswahl'); sp.input.classList.add('is-multi'); }
  let good = value;
  sp.input.addEventListener('change', () => {
    const text = sp.input.value.trim();
    const n = Number(text);
    if (!/^\d+$/.test(text) || n < min || n > max) { if (good === undefined) sp.input.value = ''; else sp.set(good); markInvalid(sp.input, ''); return; }
    good = n;
    onPick(n);
  });
  return sp;
};
function blankValue(element, text) {
  const selects = element.querySelectorAll('.ui-sel');
  for (const sel of selects) { sel.uiSelect?.update({ placeholder: text }); sel.value = MIXED_VALUE; }
  element.querySelectorAll('input').forEach((input, i) => {
    input.value = '';
    if (!selects.length && i === 0) { input.placeholder = text; input.classList.add('is-multi'); }
  });
}
function createValueControl({ names, parts, dpt, input, label, onRead, blank = null }) {
  const values = dpt ? names.valuesOf(dpt) : null;
  const typed = dptInputWritable(dpt, values);
  let inp = createDptInput({ dpt: typed ? dpt : '', values });
  let unshown = false;
  const decoded = dpt && Array.isArray(input?.hex) ? decodeDpt(dpt, Array.from(input.hex)) : null;
  const wanted = decoded && !decoded.error && 'value' in decoded ? { value: decoded.value } : input;
  if (!blank && wanted && !inp.write(wanted)) {
    if (typed && !Array.isArray(input?.hex)) {
      blankValue(inp.element, t('(kein Wert)'));
      unshown = true;
    } else {
      inp.destroy();
      inp = createDptInput({ dpt: '', values: null });
      const coded = Array.isArray(input.hex) ? null : dataOf(dpt, input);
      const shown = coded ? (coded.error ? null : { hex: coded.data }) : input;
      if (!shown || !inp.write(shown)) unshown = true;
    }
  }
  parts.push(inp);
  if (blank) blankValue(inp.element, blank);
  const field = inp.element.querySelector('input, .ui-sel');
  if (unshown) markInvalid(field, dpt ? t('Der Wert passt nicht zum Datenpunkttyp.') : t('Kein Datenpunkttyp gewählt.'));
  if (dpt && input && Array.isArray(input.hex) && decodeDpt(dpt, input.hex)?.error) markInvalid(field, t('Der Wert passt nicht zum Datenpunkttyp.'));
  field?.setAttribute('aria-label', label ?? '');
  const fire = () => {
    const r = inp.read();
    markInvalid(field, r.error ?? '');
    if (!r.error) onRead(r);
  };
  inp.element.addEventListener('change', fire);
  return { element: inp.element, read: () => inp.read(), field };
}
const optionsGroup = (prefix, nodes) => {
  const head = el('span', 'project-setting-label', { id: `${prefix}-options`, text: t('Optionen') });
  return el('div', 'project-setting test-options', { role: 'group', 'aria-labelledby': head.id }, head, el('div', 'project-check-list', {}, ...nodes));
};
const durationSetting = (prefix, sec, ms) => {
  const head = el('span', 'project-setting-label', { id: `${prefix}-duration`, text: t('Dauer') });
  return el('div', 'project-setting', { role: 'group', 'aria-labelledby': head.id }, head,
    el('div', 'test-inline test-duration', {}, sec.element, el('span', '', { text: t('s') }), ms.element, el('span', '', { text: t('ms') })));
};
const maxRow = (prefix, max) => el('div', 'test-inline', {}, el('label', '', { for: `${prefix}-max`, text: t('Höchstens') }), max.element, el('span', '', { text: t('s') }));
const secondsOf = (step) => Math.round((Number.isFinite(step.timeoutMs) ? step.timeoutMs : DEFAULT_READ_TIMEOUT_MS) / 1000);
function lockForm(form) {
  form.classList.add('is-readonly');
  for (const n of form.querySelectorAll('input, button, textarea')) { n.disabled = true; }
  for (const n of form.querySelectorAll('.ui-sel')) { n.disabled = true; n.setAttribute('aria-disabled', 'true'); }
}

export function withDefaultValue(names, step) {
  if (step.input != null || !(step.kind === KIND.send || (step.kind === KIND.check && step.cond === COND.eq))) return step;
  const input = defaultInput(names, step.dpt);
  return input ? { ...step, input } : step;
}
export function fitStep(names, before, after) {
  const next = { ...after };
  if ((before.dpt ?? '') !== (next.dpt ?? '')) {
    if (next.kind === KIND.check && next.cond === COND.range && !isRangeDpt(next.dpt)) next.cond = COND.eq;
    if (next.input != null && !fitsDpt(next.dpt, next.input)) next.input = null;
  }
  return withDefaultValue(names, next);
}
export function stepChanges(names, base, to) {
  const next = fitStep(names, base, { ...base, ...to });
  return Object.fromEntries(Object.keys(next).filter((k) => next[k] !== base[k]).map((k) => [k, next[k]]));
}
export function stepWithGa(names, step, ga) {
  return fitStep(names, step, { ...step, ...gaPatch(names, step, ga) });
}

export function createStepForm({ step, names, project = '', readonly = false, onPatch }) {
  let cur = step;
  const ac = new AbortController();
  const parts = [];
  const p = `test-f-${step.id}`;
  const form = el('div', 'project-settings test-form', { 'data-step': step.id, 'data-kind': step.kind });

  const patch = (changes) => {
    cur = { ...cur, ...changes };
    nameIn.placeholder = names.nameOf(cur);
    onPatch(changes);
  };

  let valueCtl = null;
  const adoptValue = () => {
    if (readonly || !valueCtl || cur.input != null) return;
    const r = valueCtl.read();
    if (!r.error) patch({ input: r });
  };

  const valueControl = (dpt, input, label, onRead) => createValueControl({ names, parts, dpt, input, label, onRead });
  const gaSetting = (onTypeChanged = null) => {
    let sel = null;
    let syncBtn = null;
    let shownLabel = '';
    const typeOf = () => (cur.ga == null ? '' : names.dptOf(cur.ga) || '');
    const changesOf = (to) => stepChanges(names, cur, to);
    const setType = (dpt) => { if (dpt === (cur.dpt ?? '')) return; patch(changesOf({ dpt })); onTypeChanged?.(); refreshType(); };
    function refreshType() {
      if (!sel) return;
      const dpts = names.dpts ?? [];
      const have = cur.dpt ?? '';
      const list = dpts.map((x) => ({ value: x.id, label: dptText(dpts, x.id, { withNumber: true }) }));
      if (have && !list.some((o) => o.value === have)) list.unshift({ value: have, label: dptText(dpts, have, { withNumber: true }) });
      sel.setOptions([{ value: '', label: t('Nicht definiert') }, ...list]);
      sel.value = have;
      shownLabel = list.find((o) => o.value === have)?.label ?? t('Nicht definiert');
      const proj = typeOf();
      syncBtn.hidden = !(proj && proj !== have);
    }
    const field = createTestsuiteGaField({ names, project, ga: cur.ga, label: t('Gruppenadresse'), onCommit: (ga) => {
      if (ga === null) return;
      const changes = gaPatch(names, cur, ga);
      patch(changesOf(changes));
      if ('dpt' in changes) onTypeChanged?.(); else adoptValue();
      refreshType();
    } });
    parts.push(field);
    const rows = [setting(t('Gruppenadresse'), field.element)];
    if (cur.kind === KIND.send || cur.kind === KIND.check) {
      sel = uiSelect('project-input project-select', { id: `${p}-dpt`, 'aria-label': t('Datentyp') }, []);
      sel.addEventListener('change', () => setType(sel.value));
      setTip(sel, () => shownLabel, { at: 'element' });
      syncBtn = el('button', 'msg-btn diag-icon-btn test-dpt-sync', { type: 'button', 'aria-label': t('Aus Projekt übernehmen'), hidden: true }, el('span', 'mdi mdi-arrow-u-left-top', { 'aria-hidden': 'true' }));
      setTip(syncBtn, () => t('Aus Projekt übernehmen'), { at: 'element' });
      syncBtn.addEventListener('click', () => { const proj = typeOf(); if (proj) setType(proj); });
      rows.push(setting(t('Datentyp'), el('div', 'test-inline test-dpt', {}, el('div', 'project-select-box', {}, sel, el('span', 'project-select-chevron mdi mdi-chevron-down', { 'aria-hidden': 'true' })), syncBtn)));
      refreshType();
      parts.push({ destroy: names.subscribe?.(() => refreshType()) });
    }
    return rows;
  };

  const waitControls = (onToggle = null) => {
    const max = intField(`${p}-max`, t('Höchstens'), secondsOf(cur), { min: READ_TIMEOUT_SEC_MIN, max: READ_TIMEOUT_SEC_MAX }, (n) => patch({ timeoutMs: n * 1000 }));
    const enable = (on) => { max.input.disabled = !on; max.sync(); };
    enable(cur.wait === true);
    const wait = checkRow(`${p}-wait`, t('Auf Antwort warten'), cur.wait === true, (on) => {
      enable(on);
      patch({ wait: on, ...onToggle?.(on) });
    });
    return [wait.node, maxRow(p, max)];
  };

  const nameIn = el('input', 'project-input test-form-name', { id: `${p}-name`, type: 'text', value: cur.name ?? '', placeholder: names.nameOf(cur), spellcheck: 'false', 'aria-label': t('Name'), ...NO_AUTOFILL });
  nameIn.addEventListener('change', () => { const name = nameIn.value.trim(); if (name !== (cur.name ?? '')) patch({ name }); });
  form.append(setting(t('Name'), nameIn, nameIn.id));

  const suspendRow = () => checkRow(`${p}-suspend`, t('Suspendieren'), cur.suspended === true, (on) => patch({ suspended: on || undefined })).node;
  let options = [];

  if (cur.kind === KIND.send) {
    const valueBox = el('div', 'test-dyn');
    const draw = () => {
      const c = valueControl(cur.dpt, cur.input, t('Wert'), (r) => patch({ input: r }));
      valueCtl = c;
      valueBox.replaceChildren(setting(t('Wert'), c.element));
      adoptValue();
    };
    form.append(...gaSetting(draw), valueBox);
    draw();
  } else if (cur.kind === KIND.check) {
    const dyn = el('div', 'test-dyn');
    const condBox = el('div', 'test-dyn');
    const rangeNote = () => {
      const bad = cur.cond === COND.range && validateStep(cur).includes('badRange');
      for (const f of dyn.querySelectorAll('.dpt-field, .ui-sel')) if (f.dataset.range) markInvalid(f, bad ? t('Von darf nicht größer als Bis sein.') : '');
    };
    const numberOnly = (key) => (r) => { if (typeof r.value === 'number') { patch({ [key]: r.value }); rangeNote(); } };
    const drawDyn = () => {
      valueCtl = null;
      if (cur.cond === COND.eq) {
        const c = valueControl(cur.dpt, cur.input, t('Wert'), (r) => patch({ input: r }));
        valueCtl = c;
        dyn.replaceChildren(setting(t('Wert'), c.element));
        adoptValue();
      } else if (cur.cond === COND.range) {
        const from = valueControl(cur.dpt, { value: cur.from }, t('Von'), numberOnly('from'));
        const to = valueControl(cur.dpt, { value: cur.to }, t('Bis'), numberOnly('to'));
        if (from.field) from.field.dataset.range = '1';
        if (to.field) to.field.dataset.range = '1';
        dyn.replaceChildren(setting(t('Bereich'), el('div', 'test-range', {}, from.element, el('span', 'test-range-sep', { text: t('bis') }), to.element)));
        rangeNote();
      } else dyn.replaceChildren();
    };
    const drawCond = () => {
      const options = [[COND.eq, t('Wert ist gleich')], ...(isRangeDpt(cur.dpt) || cur.cond === COND.range ? [[COND.range, t('Wert im Bereich')]] : []), [COND.any, t('Wert eingetroffen')]];
      condBox.replaceChildren(setting(t('Bedingung'), selectBox(`${p}-cond`, options, cur.cond, (v) => { patch({ cond: v }); drawDyn(); }, t('Bedingung')), `${p}-cond`));
    };
    const fail = checkRow(`${p}-fail`, t('Darf fehlschlagen'), cur.mayFail, (v) => patch({ mayFail: v }));
    form.append(...gaSetting(() => {
      drawCond();
      drawDyn();
    }), condBox, dyn);
    options = [...waitControls(), fail.node];
    drawCond();
    drawDyn();
  } else if (cur.kind === KIND.read) {
    const fail = checkRow(`${p}-fail`, t('Darf fehlschlagen'), cur.mayFail, (v) => patch({ mayFail: v }), !cur.wait);
    const onToggle = (on) => {
      fail.cb.disabled = !on;
      fail.label.classList.toggle('is-disabled', !on);
      if (!on) fail.cb.checked = false;
      return on ? {} : { mayFail: false };
    };
    form.append(...gaSetting());
    options = [...waitControls(onToggle), fail.node];
  } else if (cur.kind === KIND.pause) {
    const sec = intField(`${p}-sec`, t('Sekunden'), cur.sec, { min: 0, max: PAUSE_SEC_MAX, step: 1 }, (n) => patch({ sec: n }));
    const ms = intField(`${p}-ms`, t('Millisekunden'), cur.ms, { min: 0, max: PAUSE_MS_MAX, step: 100 }, (n) => patch({ ms: n }));
    form.append(durationSetting(p, sec, ms));
  } else {
    form.append(el('div', 'props-empty', { text: t('Dieses Element kennt diese Version nicht.') }));
  }
  const group = optionsGroup(p, [...options, suspendRow()]);
  form.append(group);

  if (readonly) lockForm(form);

  return {
    element: form,
    destroy() { ac.abort(); for (const x of parts) x.destroy?.(); parts.length = 0; form.remove(); },
  };
}

export function createMultiStepForm({ steps, names, readonly = false, onPatch }) {
  let cur = steps;
  const parts = [];
  const p = 'test-f-multi';
  const MIXED = t('Mehrfachauswahl');
  const form = el('div', 'project-settings test-form is-multi');
  const common = (get) => { const key = (x) => JSON.stringify(get(x) ?? null); const first = key(cur[0]); return cur.every((x) => key(x) === first) ? get(cur[0]) : undefined; };
  const patch = (changes) => { cur = cur.map((x) => ({ ...x, ...changes })); onPatch(changes); };
  const flag = (id, text, get, onPick, disabled = false) => { const v = common((x) => get(x) === true); return checkRow(id, text, v === true, onPick, disabled, v === undefined); };
  const kind = common((x) => x.kind);
  const dpt = GA_STEP_KINDS.includes(kind) ? common((x) => x.dpt ?? '') : undefined;
  const valueControl = (get, label, onRead) => {
    const input = common(get);
    const blank = input === undefined ? MIXED : input == null ? t('(kein Wert)') : null;
    return createValueControl({ names, parts, dpt, input: blank ? null : input, blank, label, onRead });
  };
  const valueSetting = () => setting(t('Wert'), valueControl((x) => x.input, t('Wert'), (r) => patch({ input: r })).element);

  form.append(el('header', 'details-head', {}, el('h2', '', { text: MIXED }), el('div', 'muted', { text: tn(cur.length, '1 Element gewählt', '{n} Elemente gewählt') })));
  const options = [];

  const waitControls = (onToggle = null) => {
    const max = intField(`${p}-max`, t('Höchstens'), common(secondsOf), { min: READ_TIMEOUT_SEC_MIN, max: READ_TIMEOUT_SEC_MAX }, (n) => patch({ timeoutMs: n * 1000 }));
    const enable = (on) => { max.input.disabled = !on; max.sync(); };
    enable(cur.some((x) => x.wait === true));
    const wait = flag(`${p}-wait`, t('Auf Antwort warten'), (x) => x.wait, (on) => { enable(on); patch({ wait: on, ...onToggle?.(on) }); });
    return [wait.node, maxRow(p, max)];
  };

  if (kind === KIND.send && dpt !== undefined) {
    form.append(valueSetting());
  } else if (kind === KIND.check) {
    if (dpt !== undefined) {
      const condBox = el('div', 'test-dyn');
      const dyn = el('div', 'test-dyn');
      const note = () => {
        const bad = cur.some((x) => x.cond === COND.range && validateStep(x).includes('badRange'));
        for (const f of dyn.querySelectorAll('[data-range]')) markInvalid(f, bad ? t('Von darf nicht größer als Bis sein.') : '');
      };
      const bound = (key, label) => {
        const v = common((x) => x[key]);
        const c = createValueControl({ names, parts, dpt, input: v === undefined ? null : { value: v }, blank: v === undefined ? MIXED : null, label,
          onRead: (r) => { if (typeof r.value === 'number') { patch({ [key]: r.value }); note(); } } });
        if (c.field) c.field.dataset.range = '1';
        return c;
      };
      const drawDyn = () => {
        const cond = common((x) => x.cond);
        if (cond === COND.eq) dyn.replaceChildren(valueSetting());
        else if (cond === COND.range) {
          const from = bound('from', t('Von'));
          const to = bound('to', t('Bis'));
          dyn.replaceChildren(setting(t('Bereich'), el('div', 'test-range', {}, from.element, el('span', 'test-range-sep', { text: t('bis') }), to.element)));
          note();
        } else dyn.replaceChildren();
      };
      const range = isRangeDpt(dpt) || cur.some((x) => x.cond === COND.range);
      const conds = [[COND.eq, t('Wert ist gleich')], ...(range ? [[COND.range, t('Wert im Bereich')]] : []), [COND.any, t('Wert eingetroffen')]];
      const cond = common((x) => x.cond);
      condBox.append(setting(t('Bedingung'), selectBox(`${p}-cond`, conds, cond, (v) => { patch({ cond: v }); drawDyn(); }, t('Bedingung'), cond === undefined ? MIXED : null), `${p}-cond`));
      form.append(condBox, dyn);
      drawDyn();
    }
    options.push(...waitControls(), flag(`${p}-fail`, t('Darf fehlschlagen'), (x) => x.mayFail, (v) => patch({ mayFail: v })).node);
  } else if (kind === KIND.read) {
    const fail = flag(`${p}-fail`, t('Darf fehlschlagen'), (x) => x.mayFail, (v) => patch({ mayFail: v }), !cur.every((x) => x.wait === true));
    const onToggle = (on) => {
      fail.cb.disabled = !on;
      fail.label.classList.toggle('is-disabled', !on);
      if (!on) { fail.cb.checked = false; fail.cb.indeterminate = false; }
      return on ? {} : { mayFail: false };
    };
    options.push(...waitControls(onToggle), fail.node);
  } else if (kind === KIND.pause) {
    const sec = intField(`${p}-sec`, t('Sekunden'), common((x) => x.sec), { min: 0, max: PAUSE_SEC_MAX, step: 1 }, (n) => patch({ sec: n }));
    const ms = intField(`${p}-ms`, t('Millisekunden'), common((x) => x.ms), { min: 0, max: PAUSE_MS_MAX, step: 100 }, (n) => patch({ ms: n }));
    form.append(durationSetting(p, sec, ms));
  }
  options.push(flag(`${p}-suspend`, t('Suspendieren'), (x) => x.suspended, (on) => patch({ suspended: on || undefined })).node);
  form.append(optionsGroup(p, options));
  if (readonly) lockForm(form);

  return {
    element: form,
    destroy() { for (const x of parts) x.destroy?.(); parts.length = 0; form.remove(); },
  };
}
