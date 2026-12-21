import { el, NO_AUTOFILL } from './dom.js';
import { t } from './i18n.js';

export function renderLogCard({ sectionHead, section, cls, id, action, title, hint, checkLabel, checked = false, loadStatus, onToggle, onDownload }) {
  const box = el('input', 'project-check', { id, type: 'checkbox', ...NO_AUTOFILL });
  box.checked = checked;
  const fileBtn = el('button', 'btn', { type: 'button', 'data-action': action, disabled: true }, el('span', 'mdi mdi-download'), el('span', '', { text: t('Herunterladen …') }));
  const apply = (s) => { if (typeof s?.on === 'boolean') box.checked = s.on; fileBtn.disabled = !s?.exists; };
  const root = el('section', `settings-section ${cls}`, { 'data-section': section },
    sectionHead('text-box-search-outline', title),
    el('div', 'project-setting is-check', {},
      el('p', 'settings-hint', { text: hint }),
      el('label', 'project-check-row', { for: id }, box, el('span', '', { text: checkLabel }))),
    el('div', 'project-setting', {}, el('div', '', {}, fileBtn)));
  root.box = box;
  root.downloadBtn = fileBtn;
  root.refresh = async (status) => {
    if (status) { apply(status); return; }
    try { apply(await loadStatus()); } catch { fileBtn.disabled = true; }
  };
  box.addEventListener('change', () => { onToggle(box, root); });
  fileBtn.addEventListener('click', () => { onDownload(); });
  root.refresh();
  return root;
}
