import { t } from './i18n.js';
import { N_ } from '../core/i18n.js';
import { appStateKey, LOAD_STATES, RUN_STATES } from '../core/line-scan.js';

export { appStateKey };

export const LOAD_TEXT = { unloaded: N_('nicht geladen'), loaded: N_('geladen'), loading: N_('wird geladen'), error: N_('Ladefehler'), unloading: N_('wird entladen'), completing: N_('wird abgeschlossen') };
export const RUN_TEXT = { halted: N_('angehalten'), running: N_('läuft'), ready: N_('bereit'), terminated: N_('beendet'), starting: N_('startet'), shuttingDown: N_('fährt herunter') };
export const APPSTATE_TEXT = { programmed: N_('programmiert'), unprogrammed: N_('nicht programmiert'), halted: N_('angehalten'), error: N_('Fehler'), programming: N_('wird programmiert') };

export const APPSTATE_ORDER = ['error', 'programming', 'unprogrammed', 'halted', 'programmed'];

export const loadText = (n) => (LOAD_STATES[n] ? t(LOAD_TEXT[LOAD_STATES[n]]) : String(n));
export const runText = (n) => (RUN_STATES[n] ? t(RUN_TEXT[RUN_STATES[n]]) : String(n));

export function appStateText(r) {
  const key = appStateKey(r);
  return key ? t(APPSTATE_TEXT[key]) : '';
}

export function appStateDetail(r) {
  const load = Number.isInteger(r.loadState) ? LOAD_STATES[r.loadState] : null;
  const run = Number.isInteger(r.runState) ? RUN_STATES[r.runState] : null;
  const parts = [];
  const loadLabel = r.loadSource === 'router' ? t(N_('Filtertabelle')) : r.loadSource === 'device' ? t('Koppler') : t('Load State');
  if (load) parts.push(`${loadLabel}: ${t(LOAD_TEXT[load])}`);
  if (run && (!load || load === 'loaded')) parts.push(`${t('Run State')}: ${t(RUN_TEXT[run])}`);
  if (Number.isInteger(r.systemState)) parts.push(`${t('Systemzustand')}: ${r.systemState.toString(16).toUpperCase().padStart(2, '0')}h`);
  if (r.error === true) parts.push(`${t('RunError')}: ${t('Fehler')}`);
  else if (r.error === false) parts.push(`${t('RunError')}: ${t('kein Fehler')}`);
  return parts.join(' · ');
}
