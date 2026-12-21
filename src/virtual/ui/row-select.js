import { wireTableKeys } from './bridge/editor-ui.mjs';

export const ROW_SEL = 'tbody tr:not(.group-row):not(.spacer)';

export function wireRowSelect(host, { rowSel = ROW_SEL, virtual = null, onSelect = null } = {}) {
  const ac = new AbortController();
  host.addEventListener('click', (ev) => {
    const tr = ev.target?.closest?.('tr');
    if (!tr || !host.contains(tr) || !tr.matches(rowSel)) return;
    for (const x of host.querySelectorAll('tbody tr.selected')) if (x !== tr) x.classList.remove('selected');
    tr.classList.add('selected');
    onSelect?.(tr);
  }, { signal: ac.signal });
  const keys = wireTableKeys(host, { rowSel, readonly: true, virtual });
  return { destroy() { ac.abort(); keys.destroy(); } };
}
