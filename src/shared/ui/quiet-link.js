
const focusVisible = (a) => { try { return a.matches(':focus-visible'); } catch { return false; } };

export function quietLink(a) {
  let saved = null;
  const take = (e) => {
    if (saved !== null || e.pointerType !== 'mouse' || !a.hasAttribute('href') || focusVisible(a)) return;
    saved = a.getAttribute('href');
    a.removeAttribute('href');
  };
  const restore = () => {
    if (saved === null) return;
    if (!a.hasAttribute('href')) a.setAttribute('href', saved);
    saved = null;
  };
  const move = (e) => { if (e.buttons === 0) take(e); };
  const on = [['pointerover', take], ['pointermove', move], ['pointerdown', restore], ['click', restore], ['pointerleave', restore], ['pointercancel', restore]];
  for (const [type, fn] of on) a.addEventListener(type, fn);
  return () => { restore(); for (const [type, fn] of on) a.removeEventListener(type, fn); };
}

export function quietLinks(container, selector = 'a[href]') {
  const offs = [...container.querySelectorAll(selector)].map(quietLink);
  return () => { for (const off of offs) off(); };
}
