import { iaText } from '../../../shared/core/knxip.js';

const CLOSE_REASONS = { stop: 'Stopp', job: 'Auftrag beendet', exit: 'Programm beendet', switch: 'Wechsel der Verbindung', idle: 'Leerlauf beendet', done: 'beendet' };

export const closeReason = (reason) => CLOSE_REASONS[reason] ?? String(reason);

export function lostReason(c, code, detail) {
  const why = detail || (c?.closedByPeer ? 'Trennung durch die Schnittstelle' : code);
  return `Verlust: ${why}`;
}

export const failReason = (code, detail) => (code === 'status' ? `status ${detail}` : detail ? `${code} (${detail})` : String(code));

export function targetText(c) {
  if (c?.kind === 'routing') return `Routing ${c.name || c.address || ''} (${c.group || '224.0.23.12'})`.replace('  ', ' ');
  const endpoint = c?.ip ? `${c.ip}:${c.port}` : '';
  return [c?.name && c.name !== c.ip ? c.name : '', endpoint].filter(Boolean).join(' ');
}

export function openedDetail(c) {
  if (c?.kind === 'routing') return c.secure ? 'gesichert' : '';
  if (c?.kind === 'usb') return ['USB', Number.isInteger(c.ia) ? iaText(c.ia) : null].filter(Boolean).join(', ');
  const how = c?.secureSession ? 'gesichert' : c?.tcp ? 'TCP' : 'UDP';
  return [`Tunnel ${how}`, Number.isInteger(c?.channel) ? `Kanal ${c.channel}` : null, Number.isInteger(c?.ia) ? iaText(c.ia) : null].filter(Boolean).join(', ');
}

export function connectionText(event, { user, target, detail = '', channel = null, reason = '' }) {
  const head = { opened: 'geöffnet', closed: 'geschlossen', failed: 'fehlgeschlagen' }[event];
  const base = `KNX-Verbindung ${head}: ${user} → ${target}`;
  if (event === 'opened') return detail ? `${base} (${detail})` : base;
  const tail = reason ? ` – ${reason}` : '';
  return event === 'closed' && Number.isInteger(channel) ? `${base} (Kanal ${channel})${tail}` : `${base}${tail}`;
}

export function sharedEventLog(log, user, what) {
  return (e) => {
    if (!log) return;
    try {
      const how = e.secure ? 'gesichert' : e.tcp ? 'TCP' : 'UDP';
      const target = `${e.ip}:${e.port}`;
      if (e.event === 'opened') log(connectionText('opened', { user, target, detail: `${what} ${how}, Kanal ${e.channel}` }));
      else if (e.event === 'closed') log(connectionText('closed', { user, target, channel: e.channel, reason: e.reason === 'peer' ? 'Verlust: Trennung durch die Schnittstelle' : closeReason(e.reason ?? 'done') }));
      else if (e.event === 'failed') log(connectionText('failed', { user, target, reason: failReason(e.code, e.detail) }));
    } catch { }
  };
}
