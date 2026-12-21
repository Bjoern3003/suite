import { el } from './dom.js';
import { t } from './i18n.js';
import { createDialogFrame } from './dialog-frame.js';

const ids = { n: 0 };

export function askDeleteProject({ name, onSave = null, host = document.body } = {}) {
  return new Promise((resolve) => {
    let closed = false;
    const n = ++ids.n;
    const frame = createDialogFrame({ kind: 'danger', size: 'm', title: t('Projekt löschen'), icon: 'alert-outline', text: true, className: 'project-delete', onCancel: () => done(false) });
    const dlg = frame.dialog;
    dlg.setAttribute('role', 'alertdialog');
    const textEl = el('div', 'msg-text', { text: t('Das Projekt „{name}“ wird mit allen Geräten, Einstellungen und Sicherungskopien endgültig gelöscht.', { name }), id: `project-delete-text-${n}` });
    dlg.setAttribute('aria-describedby', textEl.id);
    const box = el('input', 'project-check', { type: 'checkbox', id: `project-delete-check-${n}` });
    const [before, after] = t('Ich weiß, dass {what} gelöscht werden', { what: '\u0000' }).split('\u0000');
    const row = el('label', 'project-check-row', { for: box.id }, box, el('span', '', {}, before, el('b', '', { text: t('auch alle Sicherungskopien') }), after ?? ''));
    frame.body.append(textEl, row);

    const del = el('button', 'msg-btn is-danger', { type: 'button', text: t('Unwiederbringlich löschen'), disabled: '' });
    const cancel = el('button', 'msg-btn is-primary is-cancel', { type: 'button', text: t('Abbrechen') });
    const save = onSave ? el('button', 'msg-btn', { type: 'button' }, el('span', 'mdi mdi-content-save-outline', { 'aria-hidden': 'true' }), el('span', '', { text: t('Letzten Stand speichern') })) : null;
    if (save) frame.setStatus(save);
    frame.setButtons([del, cancel]);

    let busy = false;
    const sync = () => {
      del.disabled = busy || !box.checked;
      cancel.disabled = busy;
      box.disabled = busy;
      if (save) save.disabled = busy;
      frame.setLocked(busy);
    };
    function done(v) {
      if (closed || busy) return;
      closed = true;
      frame.close();
      resolve(v);
    }
    box.addEventListener('change', sync);
    del.addEventListener('click', () => { if (box.checked) done(true); });
    cancel.addEventListener('click', () => done(false));
    save?.addEventListener('click', async () => {
      if (busy) return;
      busy = true; sync();
      try { await onSave(); } catch { } finally {
        busy = false; sync();
        if (!closed) cancel.focus();
      }
    });
    sync();
    frame.open(host);
    cancel.focus();
  });
}
