import { el } from '../../shared/ui/dom.js';
import { t } from '../../shared/ui/i18n.js';
import { createDialogFrame } from '../../shared/ui/dialog-frame.js';
import { createDimKeys, dimKind } from './dim-keys.js';
import { createDptInput } from './dpt-input.js';

const ids = { n: 0 };

export function openWriteValueDialog(host, { label = '', dpt, choices = [], values = () => null, convert, refuse = () => {}, send = async () => 0 } = {}) {
  let resolve;
  const result = new Promise((r) => { resolve = r; });
  let closed = false;
  let busy = false;
  let total = 0;
  let timer = null;
  const id = `write-value-${++ids.n}`;
  const cur = dpt;
  const sendBtn = el('button', 'msg-btn write-value-send', { type: 'button', title: t('Senden'), 'aria-label': t('Senden') }, el('span', 'mdi mdi-send-outline', { 'aria-hidden': 'true' }), el('span', '', { text: t('Senden') }));
  const frame = createDialogFrame({ kind: 'info', size: 'm', title: t('Wert schreiben'), icon: 'send-outline', className: 'write-value-dialog', enterSubmits: false, onCancel: () => done() });
  const done = () => { if (closed) return; dim.destroy(); closed = true; clearTimeout(timer); input.destroy(); frame.close(); resolve(total); };
  async function submit() {
    if (busy || closed || dimKind(cur)) return;
    const w = convert(cur, input.read());
    if (w.error) { refuse(w.error); return; }
    busy = true;
    sendBtn.disabled = true;
    frame.setStatus('');
    let n = 0;
    try { n = (await send({ dpt: cur, data: w.data, small: w.small })) || 0; } catch { n = 0; }
    busy = false;
    if (closed) return;
    sendBtn.disabled = false;
    total += n;
  }
  const input = createDptInput({ dpt: cur, values: values(cur), onEnter: submit, unitInside: true });

  const sendRaw = async (raw) => {
    let n = 0;
    try { n = (await send({ dpt: cur, data: [raw], small: true, hold: true })) || 0; } catch { n = 0; }
    total += n;
    return n > 0;
  };
  const dim = createDimKeys({ dpt: cur, id, press: (raw) => (closed ? false : sendRaw(raw)), release: sendRaw });
  const stepSel = dim.select;
  const keys = dim.keys;
  const stepRow = [el('label', 'write-value-label', { for: stepSel.id, text: t('Schrittweite') }), stepSel];
  const valueCell = el('span', 'write-value-box');
  function layoutValue() {
    const kind = dim.update(cur);
    for (const n of stepRow) n.hidden = !kind;
    if (kind) {
      valueCell.replaceChildren(keys);
    } else valueCell.replaceChildren(input.element, sendBtn);
  }

  const typeField = el('input', 'dpt-field write-value-type', { id: `${id}-dpt`, type: 'text', value: choices.find((c) => c.id === dpt)?.label ?? dpt, disabled: '', readonly: '' });
  frame.body.append(
    el('p', 'write-value-sub', { text: label }),
    el('div', 'write-value-grid', {},
      el('label', 'write-value-label', { for: typeField.id, text: t('Datentyp') }), typeField,
      ...stepRow,
      el('span', 'write-value-label', { text: t('Wert') }), valueCell));
  layoutValue();
  const close = el('button', 'msg-btn is-cancel', { type: 'button', text: t('Schließen') });
  sendBtn.addEventListener('click', submit);
  close.addEventListener('click', () => done());
  frame.setButtons([close]);
  frame.open(host);
  if (dimKind(cur)) keys.firstElementChild?.focus?.(); else input.focus?.();
  return { result, element: frame.dialog, destroy: () => done() };
}
