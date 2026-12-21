import { el } from './dom.js';
import { t } from './i18n.js';
import { passwordStrengthValue, passwordStrengthLevel, passwordStrengthWidth } from '../core/password-strength.js';

export function createStrengthBar(input, { label = true } = {}) {
  const track = el('div', 'project-strength-track');
  const bar = el('div', 'project-strength-bar');
  track.append(bar);
  const text = label ? el('span', 'project-strength-text') : null;
  const base = label ? 'project-strength' : 'project-strength is-bare';
  const box = el('div', `${base} is-initial`, { 'data-strength': '' }, track, ...(text ? [text] : []));
  const LEVELS = label ? { weak: t('Schwach'), okay: t('Okay'), good: t('Gut'), verygood: t('Sehr gut') } : null;
  let value = -Infinity;
  const width = () => {
    const w = track.clientWidth;
    bar.style.width = !input.value ? '0' : w ? `${passwordStrengthWidth(value, w)}px` : `${Math.min(Math.max(value / 4, 0), 1) * 100}%`;
  };
  const update = () => {
    const pw = input.value;
    value = pw ? passwordStrengthValue(pw) : -Infinity;
    const level = pw ? passwordStrengthLevel(value) : 'initial';
    box.className = `${base} is-${level}`;
    box.dataset.strength = level;
    if (text) text.textContent = pw ? LEVELS[level] : t('Passwortstärke');
    width();
  };
  input.addEventListener('input', update);
  update();
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(width).observe(track);
  return box;
}
