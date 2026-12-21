import { N_ } from '../core/i18n.js';
import { t } from './i18n.js';
import { masterResetSupport } from '../core/device-reset.js';
import { programShortcut } from './keys.js';

import { PROGRAM_JOBS, isProgramAction } from '../core/program-jobs.js';
export { PROGRAM_JOBS, isProgramAction };

export function maskNumber(text) {
  const m = /^(?:MV-)?([0-9A-F]{4})/i.exec(String(text ?? ''));
  return m ? Number.parseInt(m[1], 16) : null;
}

export const APP_PROGRAM_ACTIONS = ['prog-ia-full', 'prog-partial', 'prog-app'];
export const DOWNLOAD_PLUGIN_TEXT = N_('Die Applikation verlangt ein ETS-Plug-in zum Programmieren. Der OpenKNX Editor unterstützt keine Plug-ins – die Applikation wird nicht programmiert (die physikalische Adresse lässt sich weiterhin programmieren).');

const LABELS = {
  'prog-ia-full': N_('Physikalische Adresse & Applikationsprogramm'),
  'prog-partial': N_('Programmieren'),
  'prog-ia': N_('Physikalische Adresse'),
  'prog-overwrite': N_('Überschreibe physikalische Adresse'),
  'prog-app': N_('Applikationsprogramm'),
  'unload-app': N_('Applikationsprogramm'),
  'unload-all': N_('Physikalische Adresse und Applikationsprogramm'),
  factory: N_('Werksreset'),
};
const ICONS = {
  'prog-ia-full': 'download-multiple', 'prog-partial': 'download-outline', 'prog-ia': 'identifier', 'prog-overwrite': 'file-replace-outline', 'prog-app': 'download',
  'unload-app': 'delete-outline', 'unload-all': 'delete-sweep-outline', factory: 'factory',
};

export function programItems({ disabled = '', mask = null, plugin = false } = {}) {
  const off = disabled ? { disabled: true, title: disabled } : {};
  const item = (action) => {
    const shortcut = programShortcut(action);
    const lock = plugin && APP_PROGRAM_ACTIONS.includes(action) ? { disabled: true, title: disabled ? `${disabled} – ${t(DOWNLOAD_PLUGIN_TEXT)}` : t(DOWNLOAD_PLUGIN_TEXT) } : {};
    return { action, icon: ICONS[action], label: t(LABELS[action]), ...off, ...lock, ...(shortcut && { shortcut }) };
  };
  const unload = ['unload-app', 'unload-all'].map(item);
  const support = mask === null ? 'no' : masterResetSupport(mask);
  const optional = support === 'unknown' ? t('optional laut Spezifikation') : '';
  const factory = support === 'no' ? [] : [{ ...item('factory'), ...(optional && { title: off.title ? `${off.title} – ${optional}` : optional }) }];
  if (factory.length) unload.push({ separator: true }, ...factory);
  return [
    { icon: 'download-network-outline', label: t('Programmieren'), items: [item('prog-partial'), { separator: true }, ...['prog-ia-full', 'prog-ia', 'prog-overwrite', 'prog-app'].map(item)] },
    { icon: 'delete-sweep-outline', label: t('Entladen'), items: unload },
    { action: 'restart', icon: 'restart', label: t('Gerät neu starten'), ...off, ...(programShortcut('restart') && { shortcut: programShortcut('restart') }) },
  ];
}

export function programOnlyItem({ disabled = '' } = {}) {
  const shortcut = programShortcut('prog-partial');
  return { action: 'prog-partial', icon: ICONS['prog-partial'], label: t(LABELS['prog-partial']), ...(disabled && { disabled: true, title: disabled }), ...(shortcut && { shortcut }) };
}
