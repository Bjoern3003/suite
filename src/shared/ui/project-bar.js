import { el } from './dom.js';
import { createCrumbPath } from './crumb-path.js';
import { t } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { createSplitButton } from './split-button.js';
import { createProgramButton } from './program-button.js';
import { createToolbarFit } from './toolbar-fit.js';

const PRIO = { program: 0, share: 1, split: 2, takeover: 3 };

export function createProjectBar(toolbar, props) {
  let p = { crumbs: [], ...props };
  let alive = true;
  const crumbs = el('span', 'project-crumbs', { role: 'navigation', 'aria-label': t('Pfad') });
  const path = createCrumbPath(crumbs, { alwaysShort: true, onNavigate: (c) => { if (alive && c.hash) p.onNavigate?.(c.hash); } });
  const program = el('span', 'project-bar-program');
  const programButton = createProgramButton({ onProgram: () => { if (alive) p.onProgram?.(); } });
  const readOnlyMark = el('span', 'project-readonly-mark', { title: t('Dieses Projekt wird in einem anderen Fenster bearbeitet – hier nur lesen.') },
    el('span', 'mdi mdi-eye-outline', { 'aria-hidden': 'true' }), el('span', '', { text: t('Lesemodus') }));
  const takeOverBtn = el('button', 'tool-btn project-takeover', { type: 'button', 'data-action': 'edit-takeover', title: t('Dieses Projekt hier bearbeiten; das andere Fenster wechselt auf „nur lesen“') },
    el('span', 'mdi mdi-pencil-outline'), el('span', 'tool-btn-text', { text: t('Bearbeitung übernehmen') }));
  takeOverBtn.dataset.fitPrio = String(PRIO.takeover);
  takeOverBtn.addEventListener('click', () => { if (alive) p.onTakeOver?.(); });
  const nav = el('span', 'project-bar', {}, crumbs);
  const split = createSplitButton({
    onToggle: () => { if (alive) p.onSplit?.(); },
    onPick: (mode) => { if (!alive) return; if (mode === 'swap') p.onSwap?.(); else p.onSplitMode?.(mode); },
  });
  const splitBtn = split.button;
  splitBtn.dataset.action = 'split';
  splitBtn.dataset.fitPrio = String(PRIO.split);
  programButton.button.dataset.fitPrio = String(PRIO.program);
  const shareBtn = el('button', 'tool-btn', { type: 'button', 'data-action': 'share', title: t('Ausgewählte Geräte ohne Projektdaten teilen (z. B. für den Support)') },
    el('span', 'mdi mdi-share-variant-outline'), el('span', 'tool-btn-text', { text: t('Projekt teilen') }));
  shareBtn.dataset.fitPrio = String(PRIO.share);
  shareBtn.addEventListener('click', () => { if (alive) p.onShare?.(); });
  const fixed = el('span', 'project-actions project-actions--fixed', {}, program, shareBtn, split.element);
  const place = () => { const tail = toolbar.querySelector('#connection-tools'); if (fixed.nextElementSibling !== tail || fixed.parentElement !== toolbar) toolbar.insertBefore(fixed, tail); };
  const tools = toolbar.querySelector('#nav-tools');
  if (tools) tools.after(nav); else toolbar.prepend(nav);
  place();

  function applyProgram() {
    if (p.program) { if (!programButton.element.isConnected) program.append(programButton.element); programButton.update(p.program); } else programButton.element.remove();
  }

  function apply() {
    nav.hidden = fixed.hidden = !!p.hidden;
    split.element.hidden = p.split === undefined;
    shareBtn.hidden = !p.onShare;
    if (p.readOnly) { if (!readOnlyMark.isConnected) { crumbs.after(readOnlyMark); fixed.prepend(takeOverBtn); } } else { readOnlyMark.remove(); takeOverBtn.remove(); }
    place();
    const titles = p.readonly
      ? { h: t('Unten ein zweites Panel mit eigener Auswahl zeigen (Gebäude, Topologie, Gruppenadressen)'),
        v: t('Rechts ein zweites Panel mit eigener Auswahl zeigen (Gebäude, Topologie, Gruppenadressen)') }
      : { h: t('Unten ein zweites Panel mit eigener Auswahl zeigen (Katalog, Gebäude, Gruppenadressen, Topologie, Projektkatalog)'),
        v: t('Rechts ein zweites Panel mit eigener Auswahl zeigen (Katalog, Gebäude, Gruppenadressen, Topologie, Projektkatalog)') };
    const side = p.splitDir === 'v';
    const commands = p.onSwap ? [{ kind: 'swap', label: N_('Ansichten vertauschen'), icon: side ? 'swap-horizontal' : 'swap-vertical', title: side ? N_('links ↔ rechts') : N_('oben ↔ unten'), disabled: !p.split }] : [];
    split.update({ on: !!p.split, dir: p.splitDir, titles, commands });
    applyProgram();
    path.update(p.crumbs);
    fit();
  }

  const pathShort = () => {
    if (nav.hidden) return false;
    const short = path.fit();
    const cur = crumbs.querySelector('.is-current > span:not(.project-crumb-icon)');
    return short || !!(cur && cur.scrollWidth > cur.clientWidth);
  };
  const toolFit = createToolbarFit(fixed, { after: pathShort });
  function fit() { if (!toolFit.update()) pathShort(); }
  apply();

  return {
    nav, fixed, split, shareBtn, programButton, fit,
    update(next = {}) { if (!alive) return; p = { ...p, ...next }; apply(); },
    setProgram(next) { if (!alive) return; p = { ...p, program: next }; applyProgram(); },
    destroy() {
      if (!alive) return;
      alive = false;
      toolFit.destroy();
      path.destroy();
      split.destroy();
      programButton.destroy();
      nav.remove();
      fixed.remove();
    },
  };
}
