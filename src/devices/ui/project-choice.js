import { t } from '../../shared/ui/i18n.js';
import { createFormDialog } from '../../shared/ui/form-dialog.js';
import { errorText } from './labels.js';

export const LOCK_ICON = 'lock-outline';

export const defaultAsk = ({ name, error }) => createFormDialog(document.body, {
  title: t('Projekt „{name}“ öffnen', { name }), icon: LOCK_ICON, okLabel: t('Öffnen'),
  fields: [{ key: 'password', label: t('Projektpasswort'), type: 'password', required: true }],
  note: t('Das Projekt ist verschlüsselt. Es wird nur gelesen, um die OpenKNX-Geräte zu finden; das Passwort bleibt im Arbeitsspeicher und wird nicht gespeichert.'),
  error,
}).result;

export async function chooseProject({ store, id, askPassword = defaultAsk, showNote = () => {} }) {
  const p = store.state.project;
  if (id === (p.selected?.id ?? null)) return true;
  const info = p.projects.find((x) => x.id === id);
  if (!info) return false;
  try {
    if (!info.encrypted) { await store.selectProject(id); return true; }
    let error = '';
    for (;;) {
      const v = await askPassword({ name: info.name, error });
      if (!v) return false;
      try { await store.selectProject(id, v.password); return true; } catch (e) {
        if (e?.code === 'wrongPassword') { error = t('Falsches Passwort.'); continue; }
        if (e?.code === 'throttle') { error = errorText(e); continue; }
        throw e;
      }
    }
  } catch (e) {
    showNote(t('Das Projekt konnte nicht gewählt werden: {error}', { error: errorText(e) }));
    return false;
  }
}
