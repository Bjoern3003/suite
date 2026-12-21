import { el } from './dom.js';
import { t } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { createToolMenu } from './tool-menu.js';

export const splitDirOf = (v) => (v === 'v' ? 'v' : 'h');
export const SPLIT_ICONS = { h: 'view-agenda-outline', v: 'view-agenda-outline' };
export const SPLIT_ICON_CLS = { h: '', v: 'is-rot90' };
export const SPLIT_MODES = [
  { kind: 'off', label: N_('Aus'), icon: 'rectangle-outline' },
  { kind: 'h', label: N_('Horizontal (untereinander)'), icon: SPLIT_ICONS.h },
  { kind: 'v', label: N_('Vertikal (nebeneinander)'), icon: SPLIT_ICONS.v, iconCls: SPLIT_ICON_CLS.v },
];
const OFF_TITLES = { h: N_('Geteilte Ansicht ausschalten (horizontal: untereinander)'), v: N_('Geteilte Ansicht ausschalten (vertikal: nebeneinander)') };

export function createSplitButton(props = {}) {
  let p = { on: false, dir: 'h', titles: {}, modes: SPLIT_MODES, commands: [], offTitles: OFF_TITLES, dirOf: splitDirOf, ...props };
  let alive = true;
  const ac = new AbortController();
  const menu = createToolMenu();
  const own = !p.element;
  const element = p.element ?? el('span', 'tool-split has-menu', {},
    el('button', 'tool-btn', { type: 'button', 'data-split-main': '' }, el('span', 'mdi'), el('span', 'tool-btn-text', { text: p.text ?? t('Geteilte Ansicht') })),
    el('button', 'tool-btn tool-btn-drop', { type: 'button', 'aria-haspopup': 'menu' }, el('span', 'mdi mdi-chevron-down')));
  const button = element.querySelector('[data-split-main]');
  const drop = element.querySelector('.tool-btn-drop');
  const icon = button.querySelector('.mdi');
  const label = button.querySelector('span:not(.mdi)');
  drop.title = p.dropTitle ?? t('Teilung wählen');
  drop.setAttribute('aria-label', drop.title);
  drop.setAttribute('aria-expanded', 'false');

  const { signal } = ac;
  button.addEventListener('click', () => { if (alive) p.onToggle?.(); }, { signal });
  drop.addEventListener('click', (e) => {
    if (!alive) return;
    if (menu.isOpen(drop)) { menu.close(); return; }
    const mode = p.on ? p.dirOf(p.dir) : 'off';
    menu.open({
      items: [
        ...p.modes.map((m) => ({ ...m, label: t(m.label) })),
        ...(p.commands.length ? [{ separator: true }, ...p.commands.map((c) => ({ ...c, command: true, label: t(c.label), ...(c.title && { title: t(c.title) }) }))] : []),
      ],
      anchor: button, owner: drop, selected: mode, check: true,
      cls: 'tool-menu-split', focus: e.detail === 0, onPick: (kind) => { if (alive) p.onPick?.(kind); },
    });
  }, { signal });

  function apply() {
    const dir = p.dirOf(p.dir);
    const m = p.modes.find((x) => x.kind === dir);
    button.dataset.dir = dir;
    button.classList.toggle('is-pressed', !!p.on);
    icon.className = `mdi mdi-${m?.icon ?? SPLIT_ICONS[dir]} ${m?.iconCls ?? ''}`.trim();
    button.title = p.on ? t(p.offTitles[dir] ?? '') : (p.titles?.[dir] ?? '');
    if (p.modeText && m) label.textContent = t(m.label);
  }
  apply();

  return {
    element, button, drop,
    update(next = {}) { if (!alive) return; p = { ...p, ...next }; apply(); },
    destroy() {
      if (!alive) return;
      alive = false;
      menu.destroy();
      ac.abort();
      if (own) element.remove();
    },
  };
}
