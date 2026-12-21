import { fitMiddle } from '../core/text-fit.js';

const fontOf = (cs) => `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;

const BOX = (tab) => tab.querySelector(':scope > .shell-tab-text');
const TITLE = (box) => box?.querySelector('.shell-tab-title');
const ICON = (tab) => tab.querySelector(':scope > .shell-tab-icon');

export function fitTabTitles(tabs, { box: boxOf = BOX, title: titleOf = TITLE, icon: iconOf = ICON, extra = () => 0, placeholder = true } = {}) {
  const jobs = [];
  for (const tab of tabs) {
    const box = boxOf(tab);
    const title = titleOf(box);
    if (!title || !tab.isConnected) continue;
    const cs = getComputedStyle(tab);
    const max = parseFloat(cs.maxWidth);
    if (!(max > 0)) continue;
    const icon = iconOf(tab)?.getBoundingClientRect().width ?? 0;
    const avail = Math.floor(max - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - icon - (parseFloat(cs.columnGap) || 0) - extra(tab, cs)) - 1;
    if (!(avail > 0)) continue;
    jobs.push({ tab, box, title, avail, full: tab.dataset.fullTitle ?? title.textContent, fonts: placeholder ? [fontOf(getComputedStyle(title)), fontOf(getComputedStyle(box, '::after'))] : [fontOf(getComputedStyle(title))] });
  }
  if (!jobs.length) return;
  const ctx2d = document.createElement('canvas').getContext?.('2d') ?? null;
  if (!ctx2d) return;
  for (const { tab, box, title, avail, full, fonts } of jobs) {
    tab.dataset.fullTitle = full;
    const measure = (s) => Math.max(...fonts.map((f) => { ctx2d.font = f; return ctx2d.measureText(s).width; }));
    const suffix = tab.dataset.titleSuffix ?? '';
    const name = suffix && full.endsWith(suffix) ? full.slice(0, full.length - suffix.length) : full;
    const text = fitMiddle(name, suffix, avail, measure);
    if (title.textContent !== text) title.textContent = text;
    if (placeholder && box.dataset.title !== text) box.dataset.title = text;
  }
}
