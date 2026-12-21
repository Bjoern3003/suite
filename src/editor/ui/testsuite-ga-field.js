import { t } from '../../shared/ui/i18n.js';
import { setTip } from '../../shared/ui/tooltip.js';
import { createGaInput } from '../../shared/ui/ga-input.js';
import { createUiSelect } from '../../shared/ui/ui-select.js';
import { suggestFilter, SUGGEST_GA_FIELDS } from '../../shared/ui/dialog-search.js';
import { parseGroupAddress } from '../../shared/core/cemi.js';
import { gaAddressText } from '../core/group-monitor.js';
import { recentGas, rememberGa, suggestItems } from './recent-gas.js';

export function gaPatch(names, step, ga) {
  const proj = names.dptOf(ga) || '';
  return { ga, ...(proj && proj !== (step.dpt ?? '') && { dpt: proj }) };
}

export function createTestsuiteGaField({ names, project, ga = null, onCommit, label }) {
  let current = Number.isInteger(ga) ? ga : null;
  let recentSet = new Set();
  const style = () => names.style;
  const textOf = (n) => (Number.isInteger(n) ? gaAddressText(n, style()) : '');
  function parse(text) {
    const v = String(text ?? '').trim();
    const full = style() === 'TwoLevel' ? /^\d+\/\d+$/.test(v) : style() === 'Free' ? /^\d+$/.test(v) : /^\d+\/\d+\/\d+$/.test(v);
    const n = full ? parseGroupAddress(v) : null;
    return n ? n : null;
  }
  const items = () => suggestItems({ gas: names.gas, recent: recentGas(project) });

  const input = createGaInput({ style: style(), value: textOf(current), onInput: () => paint(), drop: { title: t('Liste öffnen'), onClick: () => { if (pick.isOpen()) pick.close(); else openList(); } },
    gaDrop: { resolve: (id) => { for (const [n, x] of names.gas) if (x.id === id) return n; return null; }, onDrop: () => { paint(); commit(); } } });
  input.element.classList.add('test-ga');
  if (label) input.element.setAttribute('aria-label', label);

  function paint() {
    const text = input.getValue();
    const v = String(text ?? '').trim();
    const full = style() === 'TwoLevel' ? /^\d+\/\d+$/.test(v) : style() === 'Free' ? /^\d+$/.test(v) : /^\d+\/\d+\/\d+$/.test(v);
    const n = parse(text);
    input.setInvalid(full && n === null);
    input.setWarning(n !== null && names.ready && !names.has(n));
  }
  setTip(input.element, () => {
    const n = parse(input.getValue());
    if (n === null) return null;
    if (names.ready && !names.has(n)) return t('Diese Gruppenadresse steht nicht (mehr) im Projekt.');
    return names.gas.get(n)?.name?.trim() || null;
  }, { at: 'element' });

  function openList() {
    const list = items();
    if (!list.length) return;
    const split = list.some((x) => x.separator);
    let recent = true;
    const options = [];
    for (const x of list) {
      if (x.separator) { recent = false; continue; }
      const addr = textOf(x.ga);
      options.push({ value: addr, label: `${addr} ${names.gas.get(x.ga)?.name ?? ''}`.trim(), ...(split && { group: recent ? t('Zuletzt benutzt') : t('Alle Gruppenadressen') }) });
    }
    recentSet = new Set(list.filter((x) => x.recent).map((x) => textOf(x.ga)));
    pick.setOptions(options);
    pick.open();
  }
  const filter = (query) => {
    if (query.trim() === '') return (o) => recentSet.has(o.value);
    const hit = suggestFilter(query, SUGGEST_GA_FIELDS, style());
    return (o) => hit((k) => (k === 'ga' ? o.value : names.gas.get(parseGroupAddress(o.value))?.name || undefined));
  };
  function commit() {
    const n = parse(input.getValue());
    if (n === null) { if (input.getValue() !== textOf(current)) input.setValue(textOf(current)); paint(); onCommit(null); return; }
    if (n === current) return;
    current = n;
    rememberGa(project, n);
    onCommit(n);
  }
  const pick = createUiSelect(null, { anchor: input.element, attrs: { 'aria-label': label || t('Gruppenadresse') }, filter, popCls: 'diag-ga-pop', popMinWidth: 280,
    onSubmit: (query) => { const n = parse(query); if (n === null) return false; input.setValue(textOf(n)); paint(); commit(); return true; },
    emptyText: (q) => (q.trim() === '' ? t('Suchbegriff eingeben') : t('Keine Treffer')),
    onChange: (addr) => { input.setValue(addr); paint(); commit(); }, onRefocus: () => input.focus(),
    onLeave: (query) => { const n = parse(query); if (n === null) return; input.setValue(textOf(n)); paint(); commit(); },
    onOpen: () => input.setDropOpen(true), onClose: () => input.setDropOpen(false) });
  input.setDropDisabled(!items().length);
  input.element.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && !e.defaultPrevented && !pick.isOpen()) { e.preventDefault(); openList(); }
    if (e.key === 'Enter' && !pick.isOpen()) commit();
  });
  input.element.addEventListener('focusout', (e) => { if (!input.element.contains(e.relatedTarget) && !pick.isOpen()) commit(); });
  paint();

  return {
    element: input.element,
    setGa(n) { current = Number.isInteger(n) ? n : null; input.setValue(textOf(current)); paint(); },
    sync() { paint(); input.setDropDisabled(!items().length); },
    focus: () => input.focus(),
    destroy() { pick.destroy(); input.destroy?.(); },
  };
}
