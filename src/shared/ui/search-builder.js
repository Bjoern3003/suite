import { N_ } from '../core/i18n.js';
import { parseQuery, compileQuery } from '../core/search-query.js';
import { t } from './i18n.js';
import { el, NO_AUTOFILL } from './dom.js';
import { createUiSelect } from './ui-select.js';

export const OPS = {
  contains: N_('enthält'),
  not: N_('enthält nicht'),
  begins: N_('beginnt mit'),
  notbegins: N_('beginnt nicht mit'),
  exact: N_('ist genau'),
  notexact: N_('ist nicht genau'),
  regex: N_('regulärer Ausdruck'),
  notregex: N_('entspricht nicht dem regulären Ausdruck'),
  range: N_('Teilbereich'),
  notrange: N_('nicht im Teilbereich'),
};

const NEG = { not: 'contains', notbegins: 'begins', notexact: 'exact', notregex: 'regex', notrange: 'range' };
const baseOp = (op) => NEG[op] ?? op;
const isNegOp = (op) => NEG[op] !== undefined;
const negOf = (op) => Object.keys(NEG).find((k) => NEG[k] === op);

const OP_HINTS = {
  contains: N_('Der Wert kommt irgendwo im Feld vor.'),
  not: N_('Treffer dürfen den Wert nicht enthalten.'),
  begins: N_('Das Feld beginnt mit dem Wert.'),
  notbegins: N_('Das Feld beginnt nicht mit dem Wert.'),
  exact: N_('Das Feld entspricht genau dem Wert.'),
  notexact: N_('Das Feld entspricht nicht genau dem Wert.'),
  regex: N_('Regulärer Ausdruck (JavaScript), Groß- und Kleinschreibung ist egal.'),
  notregex: N_('Das Feld passt nicht auf den regulären Ausdruck (JavaScript, Groß- und Kleinschreibung ist egal).'),
};

export const kindOf = (fields, key) => (key ? (fields.find((f) => f.key === key)?.kind ?? 'text') : 'all');
const levelsOf = (fields, key) => { const f = key ? fields.find((x) => x.key === key) : null; return f?.kind === 'pa' && f.levels > 0 ? f.levels : 0; };
const sepOf = (kind) => (kind === 'ga' ? '/' : kind === 'pa' ? '.' : '');
const isFree = (kind, gaStyle) => kind === 'ga' && gaStyle === 'Free';

export function opsFor(kind, gaStyle = 'ThreeLevel', lv = 0) {
  const pairs = (...bases) => bases.flatMap((b) => [b, negOf(b)]);
  if (kind === 'pa' && lv === 2) return pairs('range', 'exact', 'contains', 'regex');
  if (kind === 'ga' && gaStyle === 'Free') return pairs('exact', 'contains', 'regex');
  if (kind === 'ga' && gaStyle === 'TwoLevel') return pairs('range', 'exact', 'contains', 'regex');
  if (kind === 'ga' || kind === 'pa') return pairs('range', 'begins', 'exact', 'contains', 'regex');
  if (kind === 'mem') return pairs('begins', 'contains', 'regex');
  return pairs('contains', 'begins', 'exact', 'regex');
}

function adaptOp(op, ops) {
  if (ops.includes(op)) return op;
  const neg = isNegOp(op);
  const want = neg ? negOf(baseOp(op)) : baseOp(op);
  if (want && ops.includes(want)) return want;
  return neg ? 'not' : ops[0];
}

export function addressExample(kind, op, gaStyle = 'ThreeLevel', lv = 0) {
  const b = baseOp(op);
  if (kind === 'pa' && lv === 2) return b === 'range' ? '1.' : '1.1';
  if (kind === 'pa') return b === 'range' ? '1.1.' : b === 'begins' ? '1.1' : '1.1.5';
  if (kind === 'ga') {
    if (b === 'range') return gaStyle === 'TwoLevel' ? '4/' : '4/1/';
    if (b === 'begins') return '4/1';
    return gaStyle === 'TwoLevel' ? '4/12' : gaStyle === 'Free' ? '4' : '4/1/2';
  }
  return '';
}

export const escRegex = (v) => String(v).replace(/[.*+?^${}()|[\]\\/&]/g, '\\$&').replace(/\s+/g, '\\s+');
const PLAIN_ESCAPED = /^(?:[^.*+?^${}()|[\]\\/&\s]|\\[.*+?^${}()|[\]\\/&]|\\s\+?)*$/;
const unescRegex = (v) => v.replace(/\\s\+?|\\(.)/g, (m, c) => (c === undefined ? ' ' : c));
export const emptyRow = () => ({ field: '', op: 'contains', value: '' });
const rowKey = (r) => `${r.field}\u0000${r.op}\u0000${r.value}`;

const limitsOf = (kind, gaStyle, lv = 0) => (kind === 'pa' ? (lv === 2 ? [15, 15] : [15, 15, 255]) : gaStyle === 'TwoLevel' ? [31, 2047] : gaStyle === 'Free' ? [65535] : [31, 7, 255]);
function validAddress(kind, v, gaStyle, mode, lv = 0) {
  const lim = limitsOf(kind, gaStyle, lv);
  const sep = sepOf(kind);
  if (mode === 'range' && !v.endsWith(sep)) return false;
  if (mode === 'begins' && v.endsWith(sep)) return false;
  const parts = (mode === 'range' ? v.slice(0, -1) : v).split(sep);
  const okCount = mode === 'exact' ? parts.length === lim.length : mode === 'range' ? parts.length >= 1 && parts.length < lim.length : parts.length >= 2 && parts.length < lim.length;
  return okCount && parts.every((x, i) => /^\d+$/.test(x) && Number(x) <= lim[i]);
}
const addrError = (kind) => (kind === 'ga' ? t('Keine gültige Gruppenadresse') : t('Keine gültige physikalische Adresse'));

function classifyAddress(kind, v, gaStyle, lv = 0) {
  const sep = sepOf(kind);
  const levels = limitsOf(kind, gaStyle, lv).length;
  if (!v.includes(sep) || isFree(kind, gaStyle)) return 'contains';
  const parts = v.split(sep);
  const last = parts[parts.length - 1];
  if (parts.length > levels || !parts.slice(0, -1).every((x) => /^\d+$/.test(x)) || !/^\d*$/.test(last)) return 'contains';
  if (last === '') return 'range';
  return parts.length === levels ? 'exact' : 'begins';
}

function plain(v, hasField) {
  const quote = /\s/.test(v) || /&&|\|\|/.test(v) || v.startsWith('/') || (!hasField && (v.startsWith('-') || v.includes(':')));
  return quote ? `"${v}"` : v;
}

const compileError = (text, fields, gaStyle) => {
  const bad = compileQuery(text, fields, { gaStyle }).errors?.[0];
  return bad ? t('Ungültiger regulärer Ausdruck: {term}', { term: bad.term }) : '';
};

export function buildTerm(r, fields = [], gaStyle = 'ThreeLevel') {
  const v = String(r.value ?? '').trim();
  if (!v) return { text: '', error: '' };
  if (r.raw != null && r.rawKey === rowKey(r)) return { text: r.raw, error: compileError(r.raw, fields, gaStyle) };
  const kind = kindOf(fields, r.field);
  const lv = levelsOf(fields, r.field);
  const sep = sepOf(kind);
  const free = isFree(kind, gaStyle);
  const neg = isNegOp(r.op);
  const hasField = !!r.field;
  let body;
  let wantRegex = false;
  let wantValue;
  let error = '';
  const asRegex = (inner) => { body = `/${inner}/`; wantRegex = true; wantValue = inner; };
  const asPlain = (val) => { body = plain(val, hasField); wantValue = val.replace(/\s+/g, ' '); };
  switch (baseOp(r.op)) {
    case 'contains':
      if ((sep && !free && v.includes(sep)) || (kind === 'mem' && /^0x/i.test(v)) || v.includes('"')) asRegex(escRegex(v)); else asPlain(v);
      break;
    case 'begins':
      if (kind === 'mem') {
        const hex = v.replace(/^0x/i, '');
        if (!/^[0-9a-f]+$/i.test(hex)) error = t('Keine gültige Speicheradresse (hexadezimal)');
        asPlain(`0x${hex}`);
      } else if (sep) {
        asPlain(v);
        if (!validAddress(kind, v, gaStyle, 'begins', lv)) error = addrError(kind);
      } else asRegex(`^${escRegex(v)}`);
      break;
    case 'exact':
      if (sep && !free) {
        asPlain(v);
        if (!validAddress(kind, v, gaStyle, 'exact', lv)) error = addrError(kind);
      } else {
        asRegex(`^${escRegex(v)}$`);
        if (free && !(/^\d+$/.test(v) && Number(v) <= 65535)) error = addrError(kind);
      }
      break;
    case 'range': {
      const w = sep && !v.endsWith(sep) ? v + sep : v;
      asPlain(w);
      if (sep && !validAddress(kind, w, gaStyle, 'range', lv)) error = addrError(kind);
      break;
    }
    default:
      if (/&&|\|\|/.test(v)) error = t('&& und || sind im regulären Ausdruck nicht möglich');
      asRegex(v.replace(/\s+/g, '\\s').replace(/(?<!\\)\//g, '\\/'));
  }
  const text = `${neg ? '-' : ''}${r.field ? `${r.field}:` : ''}${body}`;
  if (!error) {
    const p = parseQuery(text, fields);
    const t0 = p.terms[0];
    const ok = p.terms.length === 1 && p.clauses.length === 1 && p.clauses[0].length === 1 && t0.field === (r.field || null) && !!t0.neg === neg
      && (wantRegex ? t0.kind === 'regex' : t0.kind !== 'regex') && t0.value === wantValue;
    if (!ok) error = t('Dieser Wert lässt sich so nicht suchen');
  }
  if (!error) error = compileError(text, fields, gaStyle);
  return { text, error };
}

export function groupsToText(groups, fields = [], gaStyle = 'ThreeLevel') {
  return groups
    .map((g) => g.map((r) => buildTerm(r, fields, gaStyle).text).filter(Boolean).join(' || '))
    .filter(Boolean)
    .join(' ');
}

function rowOf(term, fields, gaStyle) {
  const field = term.field ?? '';
  const kind = kindOf(fields, field);
  const lv = levelsOf(fields, field);
  const ops = opsFor(kind, gaStyle, lv);
  const sep = sepOf(kind);
  const free = isFree(kind, gaStyle);
  const make = (op, value) => {
    let o = term.neg ? negOf(op) : op;
    let val = value;
    if (!ops.includes(o)) { o = term.neg ? 'notregex' : 'regex'; val = term.kind === 'regex' ? term.value : escRegex(term.value); }
    const row = { field, op: o, value: val };
    return { ...row, raw: term.raw, rawKey: rowKey(row) };
  };
  const v = term.value;
  if (term.kind === 'regex') {
    const exact = /^\^(.*)\$$/.exec(v);
    if (exact && PLAIN_ESCAPED.test(exact[1])) {
      const val = unescRegex(exact[1]);
      const good = !sep || (free ? /^\d+$/.test(val) && Number(val) <= 65535 : validAddress(kind, val, gaStyle, 'exact', lv));
      if (good) return make('exact', val);
    }
    const begin = /^\^(.*)$/.exec(v);
    if (!sep && begin && PLAIN_ESCAPED.test(begin[1])) return make('begins', unescRegex(begin[1]));
    if (sep && !free && PLAIN_ESCAPED.test(v)) return make('contains', unescRegex(v));
    return make('regex', v);
  }
  if (sep && !free) return make(classifyAddress(kind, v, gaStyle, lv), v);
  if (kind === 'mem' && /^0x[0-9a-f]+$/i.test(v)) return make('begins', v);
  return make('contains', v);
}

export function groupsFromText(text, fields = [], gaStyle = 'ThreeLevel') {
  const parsed = parseQuery(text, fields);
  const groups = parsed.clauses.map((g) => g.map((term) => rowOf(term, fields, gaStyle))).filter((g) => g.length);
  return groups.length ? groups : [[emptyRow()]];
}

export function syntaxExamples(fields = [], gaStyle = 'ThreeLevel') {
  const first = fields.find((f) => (f.kind ?? 'text') === 'text') ?? fields[0];
  const ga = fields.find((f) => f.kind === 'ga');
  const pa = fields.find((f) => f.kind === 'pa');
  const mem = fields.find((f) => f.kind === 'mem');
  const rows = [[t('Licht'), t('Freitext: sucht in allen Feldern')]];
  if (first) {
    const k = first.key;
    rows.push(
      [`${k}:${t('Licht')}`, t('Nur im Feld „{feld}“ suchen', { feld: k })],
      [`${k}:"${t('Licht Flur')}"`, t('Mehrere Wörter als Ganzes suchen')],
      [`-${k}:${t('Licht')}`, t('Ausschließen: Treffer dürfen den Wert nicht enthalten')],
      [`${k}:/^regex$/`, t('Regulärer Ausdruck')],
    );
  }
  if (ga) {
    const k = ga.key;
    if (gaStyle === 'Free') rows.push([`${k}:4`, t('Gruppenadresse enthält 4')]);
    else if (gaStyle === 'TwoLevel') rows.push([`${k}:4/`, t('Hauptgruppe 4')], [`${k}:4/12`, t('genau diese Gruppenadresse')], [`${k}:4`, t('Gruppenadresse enthält 4')]);
    else rows.push([`${k}:4/`, t('Hauptgruppe 4')], [`${k}:4/1/`, t('Mittelgruppe 4/1')], [`${k}:4/1/2`, t('genau diese Gruppenadresse')], [`${k}:4`, t('Gruppenadresse enthält 4')]);
  }
  if (pa) {
    const k = pa.key;
    if (pa.levels === 2) rows.push([`${k}:1.`, t('Bereich 1')], [`${k}:1.1`, t('genau diese Linie 1.1')]);
    else rows.push([`${k}:1.`, t('Bereich 1')], [`${k}:1.1.`, t('Linie 1.1')], [`${k}:1.1.5`, t('genau dieses Gerät')]);
  }
  if (mem) rows.push([`${mem.key}:0x0012`, t('Speicheradresse (hexadezimal)')]);
  rows.push(
    ['a && b', t('UND: beide Begriffe müssen zutreffen (wie ein Leerzeichen)')],
    ['a || b', t('ODER: einer der Begriffe muss zutreffen (ODER wird zuerst ausgewertet)')],
  );
  return rows;
}

const ONLY_NAMED = N_('nur mit Feldname');

export function createQueryEditor({ fields: initialFields = [], gaStyle = 'ThreeLevel', text = '', onChange, onSubmit, onLayout } = {}) {
  let fields = initialFields;
  let groups = groupsFromText(text, fields, gaStyle);
  let selects = [];
  let updaters = [];
  let valid = true;
  let alive = true;
  const fieldOf = (key) => fields.find((f) => f.key === key);

  const groupsHost = el('div', 'sb-groups');
  const previewLabel = el('div', 'sb-preview-label', { text: t('Suchtext') });
  const preview = el('div', 'sb-preview', { 'aria-live': 'polite' });
  const more = el('div', 'sb-more', { hidden: true });
  const toggles = {};

  const allHint = () => (fields.some((f) => f.freetext === false) ? t('Sucht in allen unten aufgeführten Feldern außer denen, die nur mit Feldname durchsucht werden') : t('Sucht in allen unten aufgeführten Feldern'));

  const fieldOptions = () => [
    { value: '', label: t('Alle Felder'), title: allHint(), search: '' },
    ...fields.map((f) => ({
      value: f.key,
      label: `${f.label ? t(f.label) : f.key} (${f.key})`,
      short: f.label ? t(f.label) : f.key,
      title: [f.desc ? t(f.desc) : '', f.freetext === false ? t(ONLY_NAMED) : '', (f.aliases ?? []).length ? t('Auch: {liste}', { liste: f.aliases.join(', ') }) : ''].filter(Boolean).join('\n'),
      search: [f.key, ...(f.aliases ?? [])].join(' '),
    })),
  ];
  const opOptions = (r) => opsFor(kindOf(fields, r.field), gaStyle, levelsOf(fields, r.field)).map((op) => ({ value: op, label: t(OPS[op]) }));

  const hintOf = (r) => {
    const kind = kindOf(fields, r.field);
    const f = fieldOf(r.field);
    const desc = r.field ? (f?.desc ? t(f.desc) : '') : allHint();
    const addr = kind === 'ga' || kind === 'pa';
    const ex = addressExample(kind, r.op, gaStyle, levelsOf(fields, r.field));
    const b = baseOp(r.op);
    let what;
    if (addr && b === 'range') {
      what = isNegOp(r.op) ? t('Adressen außerhalb des Teilbereichs, z. B. {beispiel}', { beispiel: ex }) : t('{beispiel} = alle Adressen dieses Teilbereichs', { beispiel: ex });
    } else if (addr && b === 'begins') {
      what = isNegOp(r.op) ? t('Adressen, die nicht so beginnen, z. B. {beispiel}', { beispiel: ex }) : t('Unvollständige Adresse ab dem Anfang, z. B. {beispiel}', { beispiel: ex });
    } else if (addr && b === 'exact' && !isFree(kind, gaStyle)) {
      what = isNegOp(r.op) ? t('Alle Adressen außer dieser, z. B. {beispiel}', { beispiel: ex }) : t('Vollständige Adresse, z. B. {beispiel}', { beispiel: ex });
    } else if (kind === 'mem' && b === 'begins') {
      what = isNegOp(r.op) ? t('Adresse beginnt nicht mit dem Wert, z. B. 0x0012') : t('Adresse beginnt mit dem Wert, z. B. 0x0012');
    } else what = t(OP_HINTS[r.op] ?? OP_HINTS.contains);
    const note = kind === 'all' && b === 'contains' && /[/.]/.test(r.value) ? t('In Adressfeldern gilt die Adressregel (z. B. 4/1/ = Teilbereich).') : '';
    return [desc, what, note].filter(Boolean).join(' – ');
  };

  function refresh() {
    const errors = updaters.map((u) => u()).filter(Boolean);
    const out = groupsToText(groups, fields, gaStyle);
    preview.textContent = out || t('(leer – zeigt alles)');
    preview.classList.toggle('is-empty', !out);
    valid = errors.length === 0;
    onChange?.(out, valid);
  }

  function rowEl(r, gi, ri) {
    const wrap = el('div', 'sb-cond');
    const line = el('div', 'sb-row');
    const hint = el('div', 'sb-hint');
    const fieldSel = createUiSelect(null, { cls: 'sb-select sb-field', attrs: { 'aria-label': t('Feld') }, options: fieldOptions(), value: r.field });
    const opSel = createUiSelect(null, { cls: 'sb-select sb-op', attrs: { 'aria-label': t('Vergleich') }, options: opOptions(r), value: r.op });
    selects.push(fieldSel, opSel);
    const input = el('input', 'ui-input sb-value', { type: 'text', spellcheck: 'false', 'aria-label': t('Wert'), ...NO_AUTOFILL });
    input.value = r.value;
    const remove = el('button', 'sb-remove', { type: 'button', title: t('Bedingung entfernen'), 'aria-label': t('Bedingung entfernen') }, el('span', 'mdi mdi-close'));

    const sync = () => {
      const { error } = buildTerm(r, fields, gaStyle);
      line.classList.toggle('is-invalid', !!error);
      hint.textContent = error || hintOf(r);
      hint.classList.toggle('is-error', !!error);
      input.placeholder = addressExample(kindOf(fields, r.field), r.op, gaStyle, levelsOf(fields, r.field));
      return error;
    };
    updaters.push(sync);
    fieldSel.update({ onChange: (v) => {
      r.field = v;
      r.op = adaptOp(r.op, opsFor(kindOf(fields, v), gaStyle, levelsOf(fields, v)));
      opSel.setOptions(opOptions(r));
      opSel.element.value = r.op;
      refresh();
    } });
    opSel.update({ onChange: (v) => { r.op = v; refresh(); } });
    input.addEventListener('input', () => { r.value = input.value; refresh(); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); onSubmit?.(); } });
    remove.addEventListener('click', () => {
      groups[gi].splice(ri, 1);
      if (!groups[gi].length) { if (groups.length > 1) groups.splice(gi, 1); else groups = [[emptyRow()]]; }
      build([Math.min(gi, groups.length - 1), 0]);
    });
    line.append(fieldSel.element, opSel.element, input, remove);
    wrap.append(line, hint);
    return wrap;
  }

  function build(focusAt) {
    for (const s of selects) s.destroy();
    selects = []; updaters = [];
    const nodes = [];
    groups.forEach((g, gi) => {
      if (gi) nodes.push(el('div', 'sb-and', { role: 'separator' }, el('span', '', { text: t('UND') })));
      const box = el('div', 'sb-group');
      g.forEach((r, ri) => {
        if (ri) box.append(el('div', 'sb-or', { role: 'separator' }, el('span', '', { text: t('ODER') })));
        box.append(rowEl(r, gi, ri));
      });
      const adds = el('div', 'sb-adds');
      const addAlt = el('button', 'sb-add', { type: 'button', text: t('+ ODER') });
      addAlt.addEventListener('click', () => { g.push(emptyRow()); build([gi, g.length - 1]); });
      adds.append(addAlt);
      box.append(adds);
      nodes.push(box);
    });
    const addGroup = el('button', 'sb-add sb-add-group', { type: 'button', text: t('+ Bedingung') });
    addGroup.addEventListener('click', () => { groups.push([emptyRow()]); build([groups.length - 1, 0]); });
    nodes.push(el('div', 'sb-adds', {}, addGroup));
    groupsHost.replaceChildren(...nodes);
    refresh();
    onLayout?.();
    if (focusAt) {
      const inp = groupsHost.querySelectorAll('.sb-group')[focusAt[0]]?.querySelectorAll('.sb-value')[focusAt[1]];
      const cond = inp?.closest('.sb-cond');
      if (cond) {
        const box = cond.parentElement;
        const lastRow = cond === [...box.querySelectorAll('.sb-cond')].at(-1);
        const below = lastRow ? (focusAt[0] === groups.length - 1 ? groupsHost.lastElementChild : box.querySelector('.sb-adds')) : cond;
        const host = groupsHost.getBoundingClientRect();
        const top = cond.getBoundingClientRect().top - host.top;
        if (top < 0) groupsHost.scrollTop += top;
        const over = below.getBoundingClientRect().bottom - host.bottom;
        if (over > 0) groupsHost.scrollTop += Math.min(over, Math.max(0, top));
      }
      inp?.focus({ preventScroll: true });
    }
  }

  const moreBuilders = {
    syntax() {
      const box = el('div', 'sb-syntax');
      for (const [code, explain] of syntaxExamples(fields, gaStyle)) box.append(el('code', 'sb-code', { text: code }), el('span', '', { text: explain }));
      return box;
    },
    fields() {
      const box = el('div', 'sb-fields');
      for (const f of fields) {
        const alias = (f.aliases ?? []).length ? ` (${f.aliases.join(', ')})` : '';
        box.append(el('code', 'sb-code', { text: f.key + alias }),
          el('span', '', { text: [f.label ? t(f.label) : '', f.desc ? t(f.desc) : '', f.freetext === false ? `(${t(ONLY_NAMED)})` : ''].filter(Boolean).join(' – ') }));
      }
      return box;
    },
  };
  function collapse() {
    for (const b of Object.values(toggles)) {
      b.setAttribute('aria-expanded', 'false');
      b.firstChild.className = 'mdi mdi-chevron-right';
    }
    more.hidden = true;
    more.replaceChildren();
  }
  function showMore(which) {
    const same = toggles[which].getAttribute('aria-expanded') === 'true';
    for (const [k, b] of Object.entries(toggles)) {
      const on = !same && k === which;
      b.setAttribute('aria-expanded', String(on));
      b.firstChild.className = `mdi ${on ? 'mdi-chevron-down' : 'mdi-chevron-right'}`;
    }
    more.hidden = same;
    more.replaceChildren(...(same ? [] : [moreBuilders[which]()]));
    onLayout?.();
  }
  for (const [which, label] of [['syntax', t('Syntax')], ['fields', t('Felder')]]) {
    if (which === 'fields' && !fields.length) continue;
    const b = el('button', 'sb-toggle', { type: 'button', 'aria-expanded': 'false' }, el('span', 'mdi mdi-chevron-right'), el('span', '', { text: label }));
    b.addEventListener('click', () => showMore(which));
    toggles[which] = b;
  }

  const parts = { groups: groupsHost, previewLabel, preview, more };
  const element = el('div', 'sb-editor', {}, groupsHost, previewLabel, preview, more);
  build();

  return {
    element, parts, toggles: Object.values(toggles),
    getText: () => groupsToText(groups, fields, gaStyle),
    isValid: () => valid,
    setFields(next, nextText = '') {
      if (!alive) return;
      fields = next;
      groups = groupsFromText(nextText, fields, gaStyle);
      if (toggles.fields) toggles.fields.hidden = !fields.length;
      collapse();
      build();
    },
    clear() { groups = [[emptyRow()]]; build([0, 0]); },
    focusFirst() { groupsHost.querySelector('.sb-value')?.focus(); },
    hasOpenSelect: () => selects.some((s) => s.isOpen()),
    destroy() {
      if (!alive) return;
      alive = false;
      for (const s of selects) s.destroy();
      selects = [];
    },
  };
}

const EDGE = 8;

export function createSearchBuilder() {
  let cur = null;
  let alive = true;

  function close() { cur?.close(); }

  function open({ anchor, owner = anchor, fields = [], gaStyle = 'ThreeLevel', text = '', onApply, restoreFocus = owner } = {}) {
    close();
    if (!alive || !anchor) return;
    const ac = new AbortController();
    const pop = el('div', 'search-builder-popup', { role: 'dialog', 'aria-label': t('Suche zusammenstellen') });
    const apply = el('button', 'msg-btn is-primary', { type: 'button', text: t('Übernehmen') });
    const editor = createQueryEditor({
      fields, gaStyle, text,
      onChange: (_out, valid) => {
        apply.disabled = !valid;
        apply.title = valid ? '' : t('Bitte zuerst die rot markierten Bedingungen korrigieren');
      },
      onSubmit: () => doApply(),
      onLayout: () => place(),
    });

    const foot = el('div', 'sb-foot');
    const clear = el('button', 'msg-btn', { type: 'button', text: t('Leeren') });
    const cancel = el('button', 'msg-btn', { type: 'button', text: t('Abbrechen') });
    foot.append(...editor.toggles, el('span', 'sb-spacer'), clear, cancel, apply);
    clear.addEventListener('click', () => editor.clear());
    cancel.addEventListener('click', () => doClose(true));
    apply.addEventListener('click', () => doApply());

    const { groups: groupsHost, previewLabel, preview, more } = editor.parts;
    pop.append(el('h3', 'sb-title', { text: t('Suche zusammenstellen') }), groupsHost, previewLabel, preview, more, foot);

    function doApply() {
      if (apply.disabled) return;
      const out = editor.getText();
      doClose(false);
      if (alive) onApply?.(out);
    }

    function doClose(refocus = false) {
      ac.abort();
      if (frame) globalThis.cancelAnimationFrame?.(frame);
      editor.destroy();
      pop.remove();
      owner?.classList?.remove('is-open');
      owner?.setAttribute?.('aria-expanded', 'false');
      if (cur?.element === pop) cur = null;
      if (refocus) restoreFocus?.focus?.();
    }

    function place() {
      if (!pop.isConnected) return;
      const r = anchor.getBoundingClientRect();
      pop.style.maxHeight = '';
      const full = pop.getBoundingClientRect();
      const below = innerHeight - r.bottom - EDGE;
      const above = r.top - EDGE;
      const down = full.height <= below || below >= above;
      pop.style.maxHeight = `${Math.max(160, Math.floor(down ? below : above))}px`;
      const h = pop.getBoundingClientRect().height;
      pop.style.left = `${Math.round(Math.max(0, Math.min(r.right - full.width, innerWidth - full.width - 2)))}px`;
      pop.style.top = `${Math.round(down ? r.bottom : Math.max(EDGE, r.top - h))}px`;
    }

    pop.findAnchor = anchor;
    (anchor.closest?.('dialog[open]') ?? document.body).append(pop);
    place();
    owner?.classList?.add('is-open');
    owner?.setAttribute?.('aria-expanded', 'true');
    editor.focusFirst();

    const o = { signal: ac.signal, capture: true };
    document.addEventListener('pointerdown', (e) => {
      if (pop.contains(e.target) || owner?.contains(e.target) || e.target.closest?.('.ui-sel-pop')) return;
      doClose();
    }, o);
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || editor.hasOpenSelect()) return;
      e.preventDefault();
      doClose(true);
    }, o);
    window.addEventListener('blur', () => { if (!editor.hasOpenSelect()) doClose(); }, { signal: ac.signal });
    window.addEventListener('resize', place, { signal: ac.signal });
    document.addEventListener('scroll', (e) => { if (!pop.contains(e.target)) place(); }, o);
    pop.addEventListener('focusout', (e) => {
      const to = e.relatedTarget;
      if (to && !pop.contains(to) && !owner?.contains(to) && !to.closest?.('.ui-sel-pop')) doClose();
    });
    let frame = 0;
    const follow = () => {
      if (!pop.isConnected) return;
      if (!anchor.isConnected) { doClose(); return; }
      frame = globalThis.requestAnimationFrame?.(follow) ?? 0;
    };
    frame = globalThis.requestAnimationFrame?.(follow) ?? 0;
    cur = { element: pop, owner, close: () => doClose() };
  }

  return {
    open, close,
    isOpen: () => !!cur,
    get element() { return cur?.element ?? null; },
    destroy() { if (!alive) return; close(); alive = false; },
  };
}
