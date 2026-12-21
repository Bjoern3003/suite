import { el } from './dom.js';
import { numberSpinner } from './number-spinner.js';

export function addressField({ prefix = '', suffix = '', boxClass = '', ...opts } = {}) {
  const spin = numberSpinner({ ...opts, boxClass: `ui-address ${boxClass}`.trim() });
  const { element: box, input } = spin;
  input.maxLength = Math.max(2, String(opts.max ?? 15).length);
  const fixed = (text, cls) => {
    const part = el('span', `ui-address-fixed ${cls}`, { text, 'aria-hidden': 'true' });
    part.addEventListener('mousedown', (e) => { e.preventDefault(); if (!input.disabled) input.focus(); });
    return part;
  };
  const pre = prefix ? fixed(prefix, 'is-prefix') : null;
  const post = suffix ? fixed(suffix, 'is-suffix') : null;
  if (pre) input.before(pre);
  if (post) input.after(post);
  box.classList.add(suffix ? 'has-suffix' : 'has-prefix');
  const btns = box.querySelector('.ui-updown-btns');
  let ctx = null;
  function layout() {
    if (!box.isConnected || !box.clientWidth) return;
    const cs = getComputedStyle(input);
    ctx ??= document.createElement('canvas').getContext('2d');
    if (!ctx) return;
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const w = (text) => Math.ceil(ctx.measureText(text).width);
    const widths = { pre: pre ? w(prefix) : 0, num: Math.max(w('0'), w(input.value || '0')), post: post ? w(suffix) : 0 };
    if (pre) pre.style.width = `${widths.pre}px`;
    if (post) post.style.width = `${widths.post}px`;
    input.style.width = `${widths.num}px`;
    const total = widths.pre + widths.num + widths.post;
    const room = box.clientWidth - (btns?.offsetWidth ?? 0);
    const first = pre ?? input;
    for (const x of [pre, input, post]) if (x) { x.style.marginLeft = ''; x.style.marginRight = ''; }
    first.style.marginLeft = `${Math.max(0, Math.floor((room - total) / 2))}px`;
    box.classList.add('is-measured');
  }
  const refresh = () => {
    input.setAttribute('aria-valuetext', `${prefix}${input.value}${suffix}`);
    if (!box.classList.contains('is-measured')) input.style.width = `${Math.max(1, input.value.length)}ch`;
    layout();
  };
  input.addEventListener('input', refresh);
  input.addEventListener('change', refresh);
  const desc = Object.getOwnPropertyDescriptor(input, 'value');
  Object.defineProperty(input, 'value', { configurable: true, get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v); refresh(); } });
  if (typeof ResizeObserver === 'function') new ResizeObserver(layout).observe(box);
  refresh();
  return {
    ...spin,
    setInvalid(message) {
      box.classList.toggle('is-invalid', !!message);
      if (message) box.title = String(message === true ? '' : message); else box.removeAttribute('title');
      input.setAttribute('aria-invalid', message ? 'true' : 'false');
    },
  };
}
