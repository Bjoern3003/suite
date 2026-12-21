import { assignsUnstable } from '../core/logic.js';
import { N_ } from '../core/i18n.js';
import { t } from './i18n.js';

const ASSIGN_UNSTABLE = N_('Die Zuweisungen (Assign) der Applikation widersprechen sich – es stellt sich kein stabiler Zustand ein, die Werte können vom Erwarteten abweichen.');

export const assignNote = (st) => (assignsUnstable(st?.values) ? t(ASSIGN_UNSTABLE) : '');

export function modelStatusNote(st) {
  const warnings = st?.model?.warnings ?? [];
  return [warnings.length ? t('nicht unterstützt: {list}', { list: warnings.join(', ') }) : '', assignNote(st)].filter(Boolean).join(' ');
}

const MEMORY_ONLY_MSG = N_('Nur im Speicher – Änderungen werden nicht gespeichert (Neuladen oder Schließen des Projekts verwirft sie).');

export const idleNote = (st) => modelStatusNote(st) || (st?.memoryOnly ? t(MEMORY_ONLY_MSG) : '');

export const markAssignNote = (st) => { if (st) st.assignNoteShown = assignsUnstable(st.values); };

export function syncAssignStatus(st, setStatus) {
  if (!st?.values) return;
  const now = assignsUnstable(st.values);
  if (now === !!st.assignNoteShown) return;
  st.assignNoteShown = now;
  if (st.saveBlocked) return;
  setStatus(idleNote(st));
}
