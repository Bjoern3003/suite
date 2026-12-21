import { isMac, typing } from './keys.js';

const macStep = (e) => {
  if (!isMac() || !e.metaKey || e.ctrlKey || e.shiftKey) return 0;
  if (e.key === '[') return -1;
  if (e.key === ']') return 1;
  if (e.altKey || !/^\p{L}$/u.test(e.key ?? '') || /^\p{Script=Latin}$/u.test(e.key)) return 0;
  return e.code === 'BracketLeft' ? -1 : e.code === 'BracketRight' ? 1 : 0;
};

export function bindNavKeys({ go, signal, win = window }) {
  win.addEventListener('keydown', (e) => {
    const m = macStep(e);
    if (m) {
      e.preventDefault();
      if (!typing(e.target)) go(m);
      return;
    }
    if (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || (typing(e.target) && isMac())) return;
    e.preventDefault();
    go(e.key === 'ArrowLeft' ? -1 : 1);
  }, { signal, capture: true });
  const sideButton = (e) => e.button === 3 || e.button === 4;
  win.addEventListener('mouseup', (e) => {
    if (!sideButton(e)) return;
    e.preventDefault();
    go(e.button === 3 ? -1 : 1);
  }, { signal, capture: true });
  for (const type of ['mousedown', 'auxclick']) win.addEventListener(type, (e) => { if (sideButton(e)) e.preventDefault(); }, { signal, capture: true });
}
