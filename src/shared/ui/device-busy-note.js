import { N_ } from '../core/i18n.js';
import { t } from './i18n.js';

const BUSY_TEXT = {
  running: N_('Wird programmiert – Bearbeiten nach dem Ende möglich.'),
  queued: N_('Wartet auf Programmierung – Bearbeiten nach dem Ende möglich.'),
};

export const deviceBusyText = (kind) => (BUSY_TEXT[kind] ? t(BUSY_TEXT[kind]) : '');
