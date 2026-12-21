import { el } from './dom.js';
import { t } from './i18n.js';

export const SERVER_STATUS_MIN_MS = 250;

export function createServerStatus(host, busy) {
  host.replaceChildren(el('span', 'mdi mdi-server', { 'aria-hidden': 'true' }), ...['down', 'up'].map((d) => el('span', `mdi dir ${d} mdi-arrow-${d}-bold`, { 'aria-hidden': 'true' })));
  host.hidden = false;
  let timer = null;
  let shown = '';
  const titles = () => ({
    '': t('Server: keine Anfrage'),
    'is-read': t('Server: Daten werden gelesen …'),
    'is-write': busy.label || t('Server: wird gespeichert …'),
    'is-off': t('Server nicht erreichbar.'),
  });
  const paint = (st) => {
    shown = st;
    host.classList.remove('is-read', 'is-write', 'is-off');
    if (st) host.classList.add(st);
    const text = titles()[st];
    host.title = text;
    host.setAttribute('aria-label', text);
  };
  const wanted = () => {
    if (busy.count > 0) return busy.kinds.write ? 'is-write' : 'is-read';
    return busy.kinds.offline ? 'is-off' : '';
  };
  paint('');
  let since = 0;
  const off = busy.subscribe((n) => {
    clearTimeout(timer);
    timer = null;
    if (n > 0) {
      if (shown !== 'is-read' && shown !== 'is-write') since = Date.now();
      paint(wanted());
      return;
    }
    if (shown !== 'is-read' && shown !== 'is-write') { paint(wanted()); return; }
    timer = setTimeout(() => { timer = null; if (!busy.count) paint(wanted()); }, Math.max(0, SERVER_STATUS_MIN_MS - (Date.now() - since)));
  });
  return { destroy() { clearTimeout(timer); timer = null; off?.(); } };
}
