const ATTRS = ['aria-expanded', 'aria-controls', 'aria-disabled', 'tabindex'];

export function createAccordion(root, { onOpen = () => {} } = {}) {
  const ac = new AbortController();
  const { signal } = ac;
  const sections = () => [...root.children].filter((s) => s.dataset?.section);
  const sectionOf = (id) => sections().find((s) => s.dataset.section === id) ?? null;
  const headOf = (s) => [...s.children].find((c) => c.classList.contains('acc-head')) ?? null;
  const toggleOf = (s) => headOf(s)?.querySelector(':scope > .acc-toggle') ?? null;
  const bodyOf = (s) => [...s.children].find((c) => c.classList.contains('acc-body')) ?? null;

  const saved = new Map();
  for (const s of sections()) {
    const toggle = toggleOf(s);
    const body = bodyOf(s);
    saved.set(s, {
      open: s.hasAttribute('data-open'), bodyId: body?.getAttribute('id') ?? null,
      attrs: toggle ? Object.fromEntries(ATTRS.map((a) => [a, toggle.getAttribute(a)])) : null,
    });
  }
  const first = sections().find((s) => s.hasAttribute('data-open') && !s.hidden);
  let shown = first?.dataset.section ?? null;

  function sync() {
    const visible = sections().filter((s) => !s.hidden);
    for (const s of sections()) {
      const on = s.dataset.section === shown;
      if (on) s.setAttribute('data-open', ''); else s.removeAttribute('data-open');
      const toggle = toggleOf(s);
      if (!toggle) continue;
      const body = bodyOf(s);
      if (body && !body.id) body.id = `acc-body-${s.dataset.section}`;
      toggle.setAttribute('aria-expanded', on ? 'true' : 'false');
      if (body) toggle.setAttribute('aria-controls', body.id);
      if (on) toggle.setAttribute('aria-disabled', 'true'); else toggle.removeAttribute('aria-disabled');
      if (visible.length <= 1) toggle.tabIndex = -1; else toggle.removeAttribute('tabindex');
    }
  }

  function open(id) {
    const target = sectionOf(id);
    if (!target || target.hidden) return false;
    shown = id;
    sync();
    return true;
  }

  function pick(s) {
    if (s.hidden || s.dataset.section === shown) return;
    if (open(s.dataset.section)) onOpen(s.dataset.section);
  }

  for (const s of sections()) toggleOf(s)?.addEventListener('click', () => pick(s), { signal });
  sync();

  return {
    open,
    current: () => shown,
    sections: () => sections().map((s) => s.dataset.section),
    setHidden(id, hidden) {
      const s = sectionOf(id);
      if (!s) return;
      s.hidden = !!hidden;
      sync();
    },
    destroy() {
      if (ac.signal.aborted) return;
      ac.abort();
      for (const [s, was] of saved) {
        if (was.open) s.setAttribute('data-open', ''); else s.removeAttribute('data-open');
        const body = bodyOf(s);
        if (body) { if (was.bodyId === null) body.removeAttribute('id'); else body.id = was.bodyId; }
        const toggle = toggleOf(s);
        if (toggle && was.attrs) for (const a of ATTRS) { if (was.attrs[a] === null) toggle.removeAttribute(a); else toggle.setAttribute(a, was.attrs[a]); }
      }
    },
  };
}
