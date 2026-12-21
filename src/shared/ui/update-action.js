import { el } from './dom.js';
import { updateAction, hasUpdate } from './update-status.js';

export function createUpdateAction(status, { onOpen } = {}) {
  const root = el('span', 'update-action-slot', { 'data-key': 'update-action', hidden: true });
  const spinner = el('span', 'mdi mdi-loading mdi-spin', { 'aria-hidden': 'true' });
  let shown = '';
  function render() {
    const a = updateAction(status.state, status.phase);
    const key = a ? `${a.kind}|${a.label}|${a.title}` : '';
    if (key === shown) return;
    shown = key;
    root.hidden = !a;
    if (!a) { root.replaceChildren(); return; }
    const icon = a.kind === 'checking' ? spinner : (a.icon ? el('span', `mdi mdi-${a.icon}`, { 'aria-hidden': 'true' }) : null);
    const label = el('span', '', { text: a.label });
    if (a.kind === 'checking' || a.kind === 'current') {
      root.replaceChildren(el('span', `update-state is-${a.kind}`, {}, ...(icon ? [icon] : []), label));
      return;
    }
    const btn = el('button', `update-action is-${a.kind}`, { type: 'button', 'data-action': a.kind === 'update' ? 'update-open' : 'update-check', ...(a.title ? { title: a.title } : {}) }, ...(icon ? [icon] : []), label);
    btn.addEventListener('click', () => {
      if (a.kind === 'update') { onOpen?.(); return; }
      status.check().then((st) => { if (hasUpdate(st)) onOpen?.(); }, () => {});
    });
    root.replaceChildren(btn);
  }
  const unsub = status.subscribe(render);
  render();
  return { el: root, destroy() { unsub(); } };
}
