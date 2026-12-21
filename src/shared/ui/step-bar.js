import { el } from './dom.js';

export function createStepBar(doc, labels) {
  const steps = labels.map((label) => {
    const icon = el('span', 'mdi mdi-circle-outline', { 'aria-hidden': 'true' });
    return { icon, node: el('span', 'stepbar-step', {}, icon, doc.createTextNode(label)) };
  });
  const links = labels.slice(1).map(() => el('span', 'stepbar-link'));
  const node = el('div', 'stepbar');
  node.append(...steps.flatMap((s, i) => (i ? [links[i - 1], s.node] : [s.node])));

  function set(n, { busy = false, error = false } = {}) {
    steps.forEach((s, i) => {
      const state = i + 1 < n ? 'done' : (i + 1 === n ? 'active' : 'todo');
      const failed = state === 'active' && error;
      s.node.className = `stepbar-step${state === 'done' ? ' is-done' : (state === 'active' ? ' is-active' : '')}${failed ? ' is-error' : ''}`;
      const spin = state === 'active' && busy && !failed;
      const cls = `mdi ${state === 'done' ? 'mdi-check-circle' : (failed ? 'mdi-alert-circle' : (spin ? 'mdi-loading mdi-spin' : (state === 'active' ? 'mdi-arrow-right-circle' : 'mdi-circle-outline')))}`;
      if (s.icon.className !== cls) s.icon.className = cls;
    });
    links.forEach((l, i) => l.classList.toggle('is-done', i + 1 < n));
  }
  return { node, set };
}
