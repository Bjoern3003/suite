import { el, NO_AUTOFILL, keepDefaultEditable } from './dom.js';
import { setImageSrc } from '../platform/api-client.js';
import { createRichText } from './rich-text.js';
import { uiSelect, labelSelect } from './ui-select.js';
import { createDatePicker, localDate } from './date-picker.js';
import { t } from './i18n.js';
import { createTagField } from './project-tags.js';
import { wheelStep } from './wheel-step.js';
import { holdRepeat, holdKeys, createHolder, deferredCommit } from './hold-repeat.js';
import { addressField } from './address-field.js';
import { createSerialInput } from './serial-input.js';
import { N_ } from '../core/i18n.js';
import { assocSecureCell } from './secure-shield.js';
import { createStrengthBar } from './password-strength-bar.js';

export const LINE_LABELS = {
  backbone: { name: N_('Backbone-Name'), medium: N_('Backbone-Medium') },
  area: { name: N_('Hauptlinien-Name'), medium: N_('Hauptlinien-Medientyp') },
  line: { name: N_('Name'), medium: N_('Medium') },
};

export function createSettingsForms({ frozen = () => false } = {}) {
  const focus = { next: null };
  return (fields, onCommit, opts = {}) => renderSettings(fields, onCommit, { ...opts, frozen: !!opts.frozen || !!frozen(), focus });
}
export function renderSettings(fields, onCommit, { frozen = false, focus: radioFocus = { next: null } } = {}) {
  if (frozen) {
    fields = fields.map((f) => ({ ...f, readonly: true, onClear: undefined }));
    onCommit = () => null;
  }
  const form = el('div', `project-settings${frozen ? ' is-frozen' : ''}`);
  if (fields.some((f) => f.kind === 'rich' && !f.compact)) form.classList.add('has-rich');
  for (const f of fields) {
    const id = `project-setting-${f.key}`;
    if (f.kind === 'readonly') {
      const last = form.lastElementChild;
      const block = last?.classList.contains('project-values') ? last : form.appendChild(el('div', 'project-values'));
      block.append(el('div', 'project-setting-row', { 'data-key': f.key }, el('span', 'project-setting-label', { text: f.label }), el('span', 'project-setting-value', { text: f.value || '-' })));
      continue;
    }
    if (f.kind === 'radios') {
      const group = el('div', 'ui-radio-group project-radios', { role: 'radiogroup', 'aria-label': f.label, 'data-key': f.key });
      for (const it of f.items ?? []) {
        const rid = `${id}-${it.value}`;
        const r = el('input', '', { id: rid, type: 'radio', name: id, value: it.value, ...NO_AUTOFILL });
        r.checked = it.value === f.value;
        r.disabled = !!f.readonly;
        r.addEventListener('change', () => {
          if (!r.checked || it.value === f.value) return;
          radioFocus.next = { id, value: it.value, at: Date.now() };
          onCommit(f.key, it.value);
        });
        const want = radioFocus.next;
        if (want?.id === id && want.value === it.value && r.checked) {
          if (Date.now() - want.at < 5000) queueMicrotask(() => { if (r.isConnected) r.focus({ preventScroll: true }); });
          radioFocus.next = null;
        }
        group.append(el('label', 'ui-radio', { for: rid }, r, el('span', '', { text: it.text })));
      }
      form.append(group);
      continue;
    }
    if (f.kind === 'rich') {
      const label = el('span', 'project-setting-label', { id: `${id}-label`, text: f.label });
      const box = el('div', `project-setting is-rich${f.compact ? ' is-compact' : ''}`, { 'data-key': f.key }, label);
      const rich = createRichText(box, { id, labelledBy: `${id}-label`, value: f.value, size: f.size, tools: f.tools, readonly: !!f.readonly, onCommit: (v) => onCommit(f.key, v) });
      label.addEventListener('click', () => rich.focus());
      form.append(box);
      continue;
    }
    if (f.kind === 'checks') {
      const list = el('div', 'project-check-list', {}, ...(f.items ?? []).map((it) => {
        const cid = `${id}-${it.key}`;
        const cb = el('input', 'project-check', { id: cid, type: 'checkbox', 'data-flag': it.key, ...NO_AUTOFILL });
        cb.checked = !!it.value;
        cb.indeterminate = !!it.mixed;
        cb.disabled = !!it.disabled;
        if (f.readonly) { cb.setAttribute('aria-readonly', 'true'); cb.addEventListener('click', (e) => e.preventDefault()); }
        else cb.addEventListener('change', () => onCommit(f.key, { [it.key]: cb.checked }));
        return el('label', `project-check-row${it.disabled ? ' is-disabled' : ''}`, { for: cid }, cb, el('span', '', { text: it.text }));
      }));
      const head = el('div', 'project-setting-title', {}, el('span', 'project-setting-label', { text: f.label }), clearButton(f));
      form.append(el('div', 'project-setting is-check is-checks', { 'data-key': f.key }, head, list));
      continue;
    }
    if (f.kind === 'list') {
      form.classList.add('has-list');
      form.append(listField(f, id, onCommit));
      continue;
    }
    if (f.kind === 'tags') {
      const field = createTagField(form, { tags: f.value ?? [], offer: f.offer, readonly: !!f.readonly, id, recent: f.recent, restore: f.restore, hint: f.hint, onChange: (tags, hint) => (f.onChange ? f.onChange(tags, hint) : onCommit(f.key, tags)) });
      f.onCreate?.(field);
      continue;
    }
    if (f.kind === 'image') {
      form.append(imageField(f, id));
      continue;
    }
    if (f.kind === 'button') {
      if (f.readonly) continue;
      const b = el('button', `project-action${f.icon ? ' has-icon' : ''}`, { id, type: 'button', 'data-action': f.key, ...(f.title && { title: f.title }) },
        ...(f.icon ? [el('span', `mdi mdi-${f.icon}`, { 'aria-hidden': 'true' })] : []), el('span', '', { text: f.text }));
      b.disabled = !!f.disabled;
      b.addEventListener('click', () => f.onClick?.());
      form.append(b);
      wholeWidth(b);
      continue;
    }
    const box = el('div', `project-setting${f.labelIcon ? ' has-label-icon' : ''}`, { 'data-key': f.key }, f.labelIcon ? iconLabel(id, f) : el('label', 'project-setting-label', { for: id, text: f.label }));
    if (f.kind === 'area' || f.kind === 'lineaddr') {
      const [b = '', l = '0'] = String(f.value ?? '').split('.');
      const area = f.kind === 'area';
      const [lo, hi] = [area && b === '0' ? 0 : 1, 15];
      const af = addressField({ id, value: area ? b : l, min: lo, max: hi, prefix: area ? '' : `${b}.`, suffix: area ? '.0' : '', commitDelay: 0, ariaLabel: f.label, attrs: NO_AUTOFILL });
      const input = af.input;
      if (f.readonly) { input.readOnly = true; af.sync(); }
      const asValue = (n) => (area ? `${n}.0` : `${b}.${n}`);
      let last = String(f.value ?? '');
      let good = last;
      let busy = false;
      const show = (v) => { const [vb = '', vl = '0'] = v.split('.'); af.set(area ? vb : vl); };
      input.addEventListener('change', () => {
        const tv = input.value.trim();
        if (busy || !(/^\d{1,2}$/.test(tv) && Number(tv) <= hi && Number(tv) >= lo)) { show(good); return; }
        const v = asValue(Number(tv));
        if (v === last) return;
        last = v;
        const saved = good;
        good = v;
        const r = onCommit(f.key, v);
        if (r && typeof r.then === 'function') {
          busy = true;
          input.readOnly = true; af.sync();
          const free = () => { busy = false; input.readOnly = !!f.readonly; af.sync(); };
          settleCommit(r, () => { last = v; good = v; free(); }, () => { last = null; good = saved; show(saved); free(); });
        }
      });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
      box.append(af.element);
      form.append(box);
      continue;
    }
    if (f.kind === 'spin') {
      form.append(spinField(f, id, box, onCommit));
      continue;
    }
    if (f.kind === 'check') {
      const cb = el('input', 'project-check', { id, type: 'checkbox', ...NO_AUTOFILL });
      cb.checked = !!f.value;
      cb.indeterminate = !!f.mixed;
      cb.disabled = !!f.disabled;
      cb.addEventListener('change', () => onCommit(f.key, cb.checked));
      if (f.readonly) { cb.setAttribute('aria-readonly', 'true'); cb.addEventListener('click', (e) => e.preventDefault()); }
      const row = el('label', `project-check-row${f.disabled ? ' is-disabled' : ''}`, { for: id }, cb, el('span', '', { text: f.text ?? f.label }));
      form.append(el('div', 'project-setting is-check', { 'data-key': f.key },
        f.heading ? el('span', 'project-setting-label', { text: f.heading }) : null, row,
        f.hint ? el('span', 'project-check-hint', { text: f.hint }) : null));
      continue;
    }
    if (f.kind === 'date') {
      let sent = null;
      createDatePicker(box, { id, value: localDate(f.value), readonly: !!f.readonly, inputClass: 'project-date',
        onChange: (day) => { if (day === sent) return; sent = day; const r = onCommit(f.key, day); if (r && typeof r.then === 'function') { const again = () => { sent = null; }; r.then(again, again); } } });
      form.append(box);
      continue;
    }
    if (f.kind === 'select') {
      const sel = uiSelect('project-input project-select', { id }, f.options ?? [], { search: f.search, ...(f.mixed && { placeholder: f.placeholder ?? '' }) });
      sel.value = f.mixed ? '\u0000mixed' : f.value ?? '';
      sel.disabled = !!f.readonly || !!f.disabled;
      if (f.title) sel.title = f.title;
      sel.addEventListener('change', () => { if (f.mixed ? sel.value !== '\u0000mixed' : sel.value !== (f.value ?? '')) onCommit(f.key, sel.value); });
      const clear = clearButton(f);
      if (clear) sel.classList.add('has-clear');
      const icon = f.icon ? el('span', `project-select-icon${f.iconCls ? ` ${f.iconCls}` : ''} mdi mdi-${f.icon}`, { 'aria-hidden': 'true' }) : null;
      if (icon) sel.classList.add('has-icon');
      box.append(el('div', `project-select-box${clear ? ' has-clear' : ''}`, {}, sel, icon, clear, el('span', 'project-select-chevron mdi mdi-chevron-down')));
      labelSelect(box.firstChild, sel);
      form.append(box);
      continue;
    }
    if (f.kind === 'address' || f.kind === 'line') {
      const [b = '', l = '', dev = ''] = String(f.value ?? '').split('.');
      const lined = f.kind === 'address' && Array.isArray(f.lines);
      let bl;
      if (lined) {
        bl = uiSelect('project-input project-select project-address-select', { id, 'aria-label': t('{label}: Bereich.Linie', { label: f.label }) }, f.lines);
        bl.value = b !== '' ? `${b}.${l}` : '';
        bl.disabled = !!f.readonly || !!f.lineLocked;
      } else bl = el('input', 'project-input project-address-bl', { id, type: 'text', value: b !== '' ? `${b}.${l}` : '', placeholder: 'B.L', spellcheck: 'false', ...NO_AUTOFILL, 'aria-label': t('{label}: Bereich.Linie', { label: f.label }) });
      const row = el('div', `project-address${f.fill ? ' is-fill' : ''}`, {}, lined ? el('div', 'project-select-box project-address-select-box', {}, bl, el('span', 'project-select-chevron mdi mdi-chevron-down')) : bl);
      if (lined) labelSelect(box.firstChild, bl);
      if (f.kind === 'line') { bl.readOnly = true; box.append(row); form.append(box); continue; }
      const tn = el('input', 'ui-input ui-number project-address-num', { type: 'text', inputmode: 'numeric', value: dev, ...(lined && { placeholder: '–' }), ...NO_AUTOFILL, 'aria-label': t('{label}: Teilnehmer', { label: f.label }) });
      const locked = !!f.readonly || !!f.tnLocked;
      if (locked) tn.readOnly = true;
      const [lo, hi] = [f.tnMin ?? 0, 255];
      let busy = false;
      let last = f.value ?? '';
      const sync = () => {
        const n = parseInt(tn.value, 10);
        up.disabled = locked || n >= hi;
        down.disabled = locked || n <= lo;
        if (park) {
          const empty = tn.value.trim() === '';
          const noLine = empty && !!f.autoNeedsLine && !bl.value;
          park.disabled = locked || busy || noLine;
          park.classList.toggle('is-auto', empty);
          park.firstChild.className = `mdi ${empty ? 'mdi-auto-fix' : 'mdi-close-circle-outline'}`;
          const label = empty ? t('Automatisch vergeben') : t('Parken');
          park.title = noLine ? t('Zum automatischen Vergeben zuerst eine Linie wählen.') : label;
          park.setAttribute('aria-label', `${f.label}: ${label}`);
        }
        spin.classList.toggle('is-busy', busy);
        spin.classList.toggle('is-disabled', locked);
      };
      const step = (d, how = 'now') => {
        if (locked || busy) return false;
        const n = Math.min(hi, Math.max(lo, (parseInt(tn.value, 10) || 0) + d));
        if (String(n) === tn.value) return false;
        tn.value = String(n);
        sync();
        later.touch(how);
        return true;
      };
      const holder = createHolder();
      const spinBtn = (dir, title) => {
        const s = el('button', `ui-updown-btn ui-updown-${dir}`, { type: 'button', tabindex: '-1', 'aria-label': title });
        holdRepeat(s, (held) => step(dir === 'up' ? 1 : -1, held ? 'hold' : 'now'), { onEnd: () => { if (later.pending) later.touch('soon'); }, holder });
        return s;
      };
      const up = spinBtn('up', t('Erhöhen'));
      const down = spinBtn('down', t('Verringern'));
      const spin = el('div', 'ui-updown', {}, tn, el('span', 'ui-updown-btns', {}, up, down));
      const park = f.park ? el('button', 'project-park-btn', { type: 'button' }, el('span', 'mdi')) : null;
      if (park) park.addEventListener('click', () => {
        if (park.disabled || busy) return;
        if (tn.value.trim() === '') {
          if (!f.onAuto) return;
          busy = true; sync();
          const done = () => { busy = false; sync(); };
          Promise.resolve(f.onAuto()).then(done, done);
          return;
        }
        later.cancel(); tn.value = ''; sync(); commit();
      });
      tn.addEventListener('input', sync);
      tn.addEventListener('blur', () => later.flush());
      wheelStep(tn, { step: (d) => step(d, 'soon'), enabled: () => !locked });
      row.append(el('span', 'project-address-dot', { text: '.' }), spin, ...(park ? [park] : []));
      const bad = (v) => !!f.validate && !f.validate(v);
      const later = deferredCommit(() => commit());
      const commit = () => {
        later.cancel();
        const a = bl.value.trim();
        const n = tn.value.trim();
        const v = lined ? (a ? `${a}.${n}` : n ? `.${n}` : '') : !a && !n ? '' : `${a}.${n}`;
        const invalid = (n !== '' && !(/^\d{1,3}$/.test(n) && Number(n) <= hi && Number(n) >= lo)) || (lined && !!a && (n !== '' || !!f.validateEmpty) && bad(v));
        sync();
        tn.classList.toggle('is-invalid', invalid);
        spin.classList.toggle('is-invalid', invalid);
        if (invalid) { tn.setAttribute('aria-invalid', 'true'); tn.title = f.invalidTitle?.(v) ?? ''; return; }
        tn.removeAttribute('aria-invalid'); tn.removeAttribute('title');
        if (v !== last) {
          last = v;
          const r = onCommit(f.key, v);
          if (r && typeof r.then === 'function') {
            busy = true;
            sync();
            const done = () => { last = null; busy = false; sync(); };
            r.then(done, done);
          }
        }
      };
      sync();
      if (lined && f.markInitial && f.validate && bl.value && tn.value.trim() !== '' && bad(f.value)) {
        tn.classList.add('is-invalid'); spin.classList.add('is-invalid');
        tn.setAttribute('aria-invalid', 'true'); tn.title = f.invalidTitle?.(f.value) ?? '';
      }
      bl.addEventListener('change', commit);
      tn.addEventListener('change', commit);
      holdKeys(tn, (dir, held) => step(dir, held ? 'hold' : 'now'), { onEnd: () => { if (later.pending) later.touch('soon'); }, holder });
      for (const inp of [bl, tn]) inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
      box.append(row);
    } else {
      const sn = f.serial && !f.readonly && !f.disabled ? createSerialInput({ inputClass: 'project-input', fitWidth: false }) : null;
      if (sn) sn.element.id = id;
      const inp = sn ? sn.element : f.kind === 'textarea'
        ? el('textarea', `project-input is-multiline${f.tall ? ' is-tall' : ''}`, { id, rows: f.tall ? '10' : '4', spellcheck: 'false', ...NO_AUTOFILL })
        : el('input', 'project-input', { id, type: 'text', spellcheck: 'false', ...NO_AUTOFILL });
      inp.value = f.value ?? '';
      if (f.maxLength) inp.maxLength = f.maxLength;
      if (f.placeholder) inp.placeholder = f.placeholder;
      inp.readOnly = !!f.readonly;
      inp.disabled = !!f.disabled;
      if (f.title && f.disabled) { inp.title = f.title; box.title = f.title; }
      const bad = () => !!f.validate && inp.value !== '' && !f.validate(inp.value);
      const mark = () => {
        inp.classList.toggle('is-invalid', bad());
        if (bad()) { inp.setAttribute('aria-invalid', 'true'); if (f.invalidTitle) inp.title = f.invalidTitle(inp.value); } else { inp.removeAttribute('aria-invalid'); if (f.invalidTitle) inp.removeAttribute('title'); }
      };
      if (f.mask && !f.readonly && !f.disabled) maskInput(inp, f.mask);
      if (f.validate) inp.addEventListener('input', mark);
      const keep = f.editDefault && f.kind !== 'textarea' && f.placeholder && !f.readonly && !f.disabled;
      if (keep) keepDefaultEditable(inp, f.placeholder);
      inp.addEventListener('change', () => { mark(); if (!bad() && inp.value !== (f.value ?? '') && !(keep && !f.value && inp.value === f.placeholder && document.activeElement === inp)) onCommit(f.key, inp.value); });
      if (f.kind !== 'textarea') inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
      const clear = clearButton(f);
      if (clear) {
        inp.classList.add('has-clear');
        box.append(el('div', `project-field has-clear${f.kind === 'textarea' ? ' is-multiline' : ''}`, {}, inp, clear));
      } else if (f.action && !f.readonly) {
        const a = f.action;
        const b = el('button', `project-action${a.icon ? ' has-icon' : ''}`, { type: 'button', 'data-action': a.key, ...(a.title && { title: a.title }) },
          ...(a.icon ? [el('span', `mdi mdi-${a.icon}`, { 'aria-hidden': 'true' })] : []), el('span', '', { text: a.text }));
        b.disabled = !!a.disabled;
        b.addEventListener('click', () => a.onClick?.());
        box.append(el('div', 'project-field-action', {}, inp, b));
      } else box.append(inp);
      if (f.strength) box.append(createStrengthBar(inp));
    }
    form.append(box);
  }
  return form;
}

function iconLabel(id, f) {
  const icon = assocSecureCell();
  icon.classList.add('project-label-icon');
  icon.removeAttribute('aria-label');
  icon.setAttribute('aria-hidden', 'true');
  return el('label', 'project-setting-label', { for: id }, icon, el('span', 'project-label-text', { text: f.label }));
}

function maskInput(inp, mask) {
  const apply = (text, caret) => {
    const r = mask(text, caret);
    inp.value = r.text;
    try { inp.setSelectionRange(r.caret, r.caret); } catch { }
  };
  inp.addEventListener('input', () => apply(inp.value, inp.selectionStart ?? inp.value.length));
  inp.addEventListener('keydown', (e) => {
    if ((e.key !== 'Backspace' && e.key !== 'Delete') || inp.selectionStart !== inp.selectionEnd) return;
    const v = inp.value;
    const p = inp.selectionStart ?? 0;
    const sep = (i) => v[i] !== undefined && !/[0-9A-Za-z]/.test(v[i]);
    const at = e.key === 'Backspace' ? p - 1 : p;
    if (!sep(at)) return;
    const del = e.key === 'Backspace' ? at - 1 : at + 1;
    if (del < 0 || del >= v.length) return;
    e.preventDefault();
    apply(v.slice(0, del) + v.slice(del + 1), del);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function wholeWidth(b) {
  queueMicrotask(() => {
    const w = b.isConnected ? b.getBoundingClientRect().width : 0;
    if (w % 1) b.style.width = `${Math.ceil(w)}px`;
  });
}

export function coverPreview(src, { id, alt = '', labelledBy } = {}) {
  const none = el('span', 'project-image-none', { text: t('Kein Bild') });
  const img = el('img', 'project-image-img', { alt, hidden: '' });
  img.addEventListener('load', () => { img.hidden = false; none.hidden = true; });
  img.addEventListener('error', () => { img.hidden = true; none.hidden = false; });
  if (src) setImageSrc(img, src);
  return el('div', 'project-image', { ...(id && { id }), role: 'img', ...(labelledBy ? { 'aria-labelledby': labelledBy } : { 'aria-label': alt }) }, img, none);
}

function imageField(f, id) {
  const label = el('span', 'project-setting-label', { id: `${id}-label`, text: f.label });
  const frame = coverPreview(f.src, { id, alt: f.label, labelledBy: `${id}-label` });
  const body = el('div', 'project-image-body', {}, frame);
  const box = el('div', 'project-setting is-image', { 'data-key': f.key }, label, body);
  if (f.readonly) return box;
  const input = el('input', '', { type: 'file', accept: f.accept ?? 'image/*', hidden: '', 'data-action': `${f.key}-file` });
  input.addEventListener('change', () => { const file = input.files?.[0]; input.value = ''; if (file) f.onPick?.(file); });
  const pick = el('button', 'project-action', { type: 'button', text: t('Bild wählen…'), 'data-action': `${f.key}-pick`, title: t('Bild für die Projektübersicht wählen (JPEG, PNG, GIF oder BMP)') });
  pick.addEventListener('click', () => input.click());
  const remove = el('button', 'project-action', { type: 'button', text: t('Entfernen'), 'data-action': `${f.key}-remove`, title: t('Projektbild entfernen') });
  remove.disabled = !f.src || !!f.busy;
  pick.disabled = !!f.busy;
  remove.addEventListener('click', () => f.onRemove?.());
  wholeWidth(pick);
  wholeWidth(remove);
  body.append(el('div', 'project-image-actions', {}, pick, remove, input));
  return box;
}

export { MIN_YEAR, MAX_YEAR, localDate, dayText, parseDay, withLocalDate } from './date-picker.js';

function clearButton(f) {
  if (!f.onClear || f.readonly) return null;
  const title = f.clearTitle ?? t('Auf Standard zurücksetzen');
  const b = el('button', 'project-clear', { type: 'button', tabindex: '-1', title, 'aria-label': title, 'data-clear': f.key }, el('span', 'mdi mdi-close', { 'aria-hidden': 'true' }));
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', () => f.onClear());
  return b;
}

function listField(f, id, onCommit) {
  const label = el('span', 'project-setting-label', { id: `${id}-label`, text: f.label });
  const list = el('div', 'project-list', { id, role: 'listbox', tabindex: '0', 'aria-labelledby': `${id}-label`, ...(f.readonly && { 'aria-readonly': 'true' }) });
  const rows = (f.items ?? []).map((it, i) => {
    const pick = it.value !== null && it.value !== undefined;
    const row = el('div', `project-list-row is-level-${it.level ? 1 : 0}${pick ? '' : ' is-heading'}`,
      { id: `${id}-o${i}`, role: pick ? 'option' : 'presentation', ...(pick && { 'data-value': it.value }) }, el('span', 'project-list-text', { text: it.label }));
    if (pick) {
      row.setAttribute('aria-selected', String(it.value === (f.value ?? '')));
      row.addEventListener('click', () => choose(row));
    }
    return row;
  });
  list.append(...rows);
  const options = rows.filter((r) => r.dataset.value !== undefined);
  let current = options.find((r) => r.getAttribute('aria-selected') === 'true') ?? null;
  const mark = (row) => {
    for (const r of options) {
      const on = r === row;
      r.classList.toggle('is-selected', on);
      r.setAttribute('aria-selected', String(on));
    }
    if (row) list.setAttribute('aria-activedescendant', row.id); else list.removeAttribute('aria-activedescendant');
  };
  mark(current);
  const reveal = (row) => {
    if (!row) return;
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  };
  let saved = f.value ?? '';
  function choose(row) {
    if (f.readonly || !row) return;
    current = row;
    mark(row);
    reveal(row);
    if (row.dataset.value === saved) return;
    saved = row.dataset.value;
    onCommit(f.key, saved);
  }
  list.addEventListener('keydown', (e) => {
    if (!options.length) return;
    const i = current ? options.indexOf(current) : -1;
    const page = Math.max(1, Math.floor(list.clientHeight / (current?.offsetHeight || 18)) - 1);
    const to = { ArrowDown: i + 1, ArrowUp: i < 0 ? 0 : i - 1, Home: 0, End: options.length - 1, PageDown: i + page, PageUp: i - page }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = options[Math.min(options.length - 1, Math.max(0, to))];
    if (next !== current) choose(next); else reveal(next);
  });
  const old = document.getElementById(id);
  const keep = old?.classList.contains('project-list') ? { focus: document.activeElement === old, top: old.scrollTop } : null;
  queueMicrotask(() => {
    if (!list.isConnected) return;
    if (keep) list.scrollTop = keep.top;
    reveal(current);
    if (keep?.focus) list.focus({ preventScroll: true });
  });
  const clear = clearButton(f);
  const head = clear ? el('div', 'project-setting-title', {}, label, clear) : label;
  label.addEventListener('click', () => list.focus());
  return el('div', 'project-setting is-list', { 'data-key': f.key }, head, list);
}

function settleCommit(r, ok, fail) {
  r.then((res) => (res === false ? fail() : ok()), fail);
}

function spinField(f, id, box, onCommit) {
  const lo = f.min ?? 0;
  const hi = f.max ?? 255;
  const num = el('input', 'ui-input ui-number project-spin-value', { id, type: 'text', value: String(f.value ?? ''), inputmode: 'numeric', spellcheck: 'false', ...NO_AUTOFILL, 'aria-label': f.label });
  let last = String(f.value ?? '');
  let good = last;
  let busy = false;
  const commit = () => {
    later.cancel();
    const v = num.value.trim();
    if (v === last) return;
    const n = Number(v);
    if (v === '' || !Number.isInteger(n) || n < lo || n > hi) { num.value = good; sync(); return; }
    last = v;
    const saved = good;
    good = v;
    const r = onCommit(f.key, n);
    if (r && typeof r.then === 'function') {
      busy = true;
      sync();
      settleCommit(r, () => { last = v; good = v; busy = false; sync(); }, () => { last = null; good = saved; busy = false; sync(); });
    }
  };
  const sync = () => {
    const n = parseInt(num.value, 10);
    up.disabled = !!f.readonly || n >= hi;
    down.disabled = !!f.readonly || n <= lo;
    spin.classList.toggle('is-busy', busy);
    spin.classList.toggle('is-disabled', !!f.readonly);
  };
  const later = deferredCommit(() => commit());
  const step = (d, how = 'now') => {
    if (f.readonly || busy) return false;
    const n = Math.min(hi, Math.max(lo, (parseInt(num.value, 10) || 0) + d));
    if (String(n) === num.value) return false;
    num.value = String(n);
    sync();
    later.touch(how);
    return true;
  };
  num.readOnly = !!f.readonly;
  wheelStep(num, { step: (d) => step(d, 'soon'), enabled: () => !f.readonly });
  num.addEventListener('change', commit);
  num.addEventListener('blur', () => later.flush());
  num.addEventListener('input', sync);
  num.addEventListener('keydown', (e) => { if (e.key === 'Enter') num.blur(); });
  const holder = createHolder();
  holdKeys(num, (dir, held) => step(dir, held ? 'hold' : 'now'), { onEnd: () => { if (later.pending) later.touch('soon'); }, holder });
  const spinBtn = (dir, title) => {
    const s = el('button', `ui-updown-btn ui-updown-${dir}`, { type: 'button', tabindex: '-1', title, 'aria-label': title });
    holdRepeat(s, (held) => step(dir === 'up' ? 1 : -1, held ? 'hold' : 'now'), { onEnd: () => { if (later.pending) later.touch('soon'); }, holder });
    return s;
  };
  const up = spinBtn('up', t('Erhöhen'));
  const down = spinBtn('down', t('Verringern'));
  const spin = el('div', 'ui-updown ui-updown-std project-spin-box', {}, num, el('span', 'ui-updown-btns', {}, up, down));
  sync();
  const pre = f.prefix != null
    ? [el('input', 'project-input project-spin-prefix', { type: 'text', value: f.prefix, readonly: true, tabindex: '-1', ...NO_AUTOFILL, 'aria-label': t('{label}: Gruppe', { label: f.label }) }),
      el('span', 'project-spin-sep', { text: f.sep ?? '/' })]
    : [];
  box.append(el('div', 'project-spinaddr', {}, ...pre, spin));
  return box;
}

export function renderInfo(tabs, active, onTab) {
  const cur = tabs.find((x) => x.key === active) ?? tabs[0];
  const bar = el('div', 'project-subtabs', { role: 'tablist' }, ...tabs.map((tab) => {
    const b = el('button', 'project-subtab' + (tab === cur ? ' active' : ''), { type: 'button', role: 'tab', 'data-subtab': tab.key, text: tab.label });
    b.addEventListener('click', () => onTab(tab.key));
    return b;
  }));
  return el('div', 'project-info', {}, bar, el('div', 'project-info-body', {}, cur?.content ?? null));
}
