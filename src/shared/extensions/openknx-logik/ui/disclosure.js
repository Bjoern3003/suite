import { el } from '../../../ui/dom.js';
import { setTip } from '../../../ui/tooltip.js';
import { isActivateKey } from '../../../ui/keys.js';
import { clippedTip } from '../../../ui/clipped-tip.js';

const mdi = (name, cls = '') => el('span', `mdi mdi-${name}${cls ? ` ${cls}` : ''}`, { 'aria-hidden': 'true' });

export function createDisclosure({ title, icons = [], rows = [], open = false, tip = null, onToggle }) {
  const head = el('div', 'logic-box-head', { role: 'button', tabindex: '0', 'aria-expanded': String(open), 'aria-label': title },
    mdi(open ? 'chevron-down' : 'chevron-right', 'logic-box-chevron'), el('span', 'logic-box-title', { text: title }),
    ...(open ? [] : [el('span', 'logic-box-icons', {}, ...icons.map((i) => mdi(i)))]));
  if (tip) setTip(head, tip, { label: title });
  const fire = (e) => { e.preventDefault(); e.stopPropagation(); onToggle(!!e.altKey); };
  head.addEventListener('click', fire);
  head.addEventListener('keydown', (e) => { if (isActivateKey(e)) fire(e); });
  head.addEventListener('pointerdown', (e) => e.stopPropagation());
  const box = el('div', `logic-box${open ? ' is-open' : ''}`, {}, head);
  if (open) {
    for (const r of rows) {
      const text = el('span', 'logic-step-text', { text: r.text });
      const row = el('div', 'logic-step', {}, mdi(r.icon, 'logic-step-icon'), text);
      clippedTip(row, text);
      box.append(row);
    }
  }
  return box;
}
