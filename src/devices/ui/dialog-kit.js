import { createFormDialog } from '../../shared/ui/form-dialog.js';
import { t } from '../../shared/ui/i18n.js';

const isCancel = (b) => b.value === null || b.value === false || b.value === undefined;

export function orderChoices(buttons) {
  const actions = buttons.filter((b) => !isCancel(b));
  const cancel = buttons.filter(isCancel);
  return [...actions, ...cancel].map((b) => ({ label: b.label, value: isCancel(b) ? null : b.value, primary: Boolean(b.primary), danger: Boolean(b.danger) }));
}

export function askChoice(text, { title = '', kind = null, icon, buttons = [{ label: t('Ja'), value: true, primary: true }, { label: t('Nein'), value: false }] } = {}) {
  return createFormDialog(document.body, { title, text, kind, icon, choices: orderChoices(buttons) }).result;
}

export function askText({ title, label, value = '', validate, okLabel }) {
  return createFormDialog(document.body, {
    title, icon: 'pencil-outline',
    ...(okLabel ? { okLabel } : {}),
    fields: [{ key: 'name', label, value, required: true }],
    validate: (v) => validate?.(v.name) ?? '',
  }).result.then((v) => (v ? v.name.trim() : null));
}

export function notify(text, { title = t('Hinweis'), kind = null, icon } = {}) {
  return createFormDialog(document.body, { title, text, kind: kind ?? (title === t('Fehler') ? 'error' : 'info'), icon, choices: [{ label: t('OK'), value: true, primary: true }] }).result;
}
