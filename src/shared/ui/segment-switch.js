import { el } from './dom.js';

export function createSegmentSwitch(host, props = {}) {
  let p = { segments: [], value: null, ...props };
  let alive = true;
  const ac = new AbortController();
  const { signal } = ac;
  const element = el('div', 'segment-switch', { role: 'radiogroup' });
  let buttons = [];

  const enabled = (s) => !s.disabled && !p.disabled;

  function select(value, fromUser) {
    if (!alive || value === p.value) return;
    p = { ...p, value };
    mark();
    if (fromUser) {
      p.onChange?.(value);
      element.dispatchEvent(new CustomEvent('change', { bubbles: true, detail: { value } }));
    }
  }

  function mark() {
    const has = p.segments.some((s) => s.value === p.value);
    const stop = has ? p.value : p.segments.find(enabled)?.value;
    buttons.forEach((b, i) => {
      const s = p.segments[i];
      const on = s.value === p.value;
      b.classList.toggle('is-pressed', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.tabIndex = s.value === stop ? 0 : -1;
      b.disabled = !enabled(s);
    });
  }

  function build() {
    element.replaceChildren();
    element.setAttribute('aria-label', p.ariaLabel ?? '');
    if (!p.ariaLabel) element.removeAttribute('aria-label');
    element.classList.toggle('is-disabled', !!p.disabled);
    buttons = p.segments.map((s) => {
      const b = el('button', 'segment-btn', { type: 'button', role: 'radio', 'aria-checked': 'false', 'data-value': s.value });
      if (s.icon) b.append(el('span', `mdi mdi-${s.icon}`));
      if (s.label && !p.iconOnly) b.append(el('span', 'segment-text', { text: s.label }));
      const tip = s.title ?? s.label;
      if (tip) b.title = tip;
      if (p.iconOnly && s.label) b.setAttribute('aria-label', s.label);
      return b;
    });
    element.append(...buttons);
    mark();
  }

  element.addEventListener('click', (e) => {
    const b = e.target.closest?.('.segment-btn');
    if (!b || b.disabled) return;
    select(p.segments[buttons.indexOf(b)].value, true);
  }, { signal });

  element.addEventListener('keydown', (e) => {
    const i = buttons.indexOf(e.target.closest?.('.segment-btn'));
    if (i < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    const ok = p.segments.map((s, k) => (enabled(s) ? k : -1)).filter((k) => k >= 0);
    if (!ok.length) return;
    let to = null;
    if (e.key === 'Home') to = ok[0];
    else if (e.key === 'End') to = ok[ok.length - 1];
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') to = [...ok].reverse().find((k) => k < i) ?? ok[ok.length - 1];
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') to = ok.find((k) => k > i) ?? ok[0];
    if (to === null) return;
    e.preventDefault();
    select(p.segments[to].value, true);
    buttons[to].focus();
  }, { signal });

  build();
  host?.append(element);

  return {
    element,
    value: () => p.value,
    focus: () => (buttons.find((b) => b.tabIndex === 0) ?? buttons[0])?.focus(),
    update(next = {}) {
      if (!alive) return;
      const structural = 'segments' in next || 'iconOnly' in next || 'ariaLabel' in next;
      p = { ...p, ...next };
      if (structural) build(); else { element.classList.toggle('is-disabled', !!p.disabled); mark(); }
    },
    destroy() {
      if (!alive) return;
      alive = false;
      ac.abort();
      element.remove();
    },
  };
}
