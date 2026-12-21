import { randomBytes } from 'node:crypto';
import { KNXIP_MULTICAST, KNXIP_PORT } from '../../../shared/core/knxip.js';
import { TUNNEL_SERVICE as S } from '../../../shared/core/knxip-tunnel.js';
import { isSystemBroadcast } from '../../../shared/core/mgmt-frames.js';
import { createSecureRouting, parseWrapper, SERVICE as SECURE_SERVICE } from '../../../shared/server/knx-secure/ip-secure-routing.js';
import { keyIdOf } from './routing-secure.js';
import { sendTo } from './bus-util.js';

const OWN_SERIALS = new Set();
const OWN_SERIALS_MAX = 1024;
const rememberSerial = (hex) => { OWN_SERIALS.add(hex); while (OWN_SERIALS.size > OWN_SERIALS_MAX) OWN_SERIALS.delete(OWN_SERIALS.values().next().value); };
const OWN_SENT = new Set();
const rememberSent = (d) => { OWN_SENT.add(Buffer.from(d).toString('hex')); while (OWN_SENT.size > 512) OWN_SENT.delete(OWN_SENT.values().next().value); };
const senderSerialOf = (raw) => { const w = parseWrapper(raw); return w ? Buffer.from(w.serial).toString('hex') : null; };

export function attachSecureRouting(c, key, { socket, busmon, group = KNXIP_MULTICAST }) {
  c.keyId = keyIdOf(key);
  c.secureStats = { rejected: 0, outdated: 0, plain: 0, notify: 0 };
  c.synced = false;
  c.syncWait = new Promise((resolve) => { c.syncDone = () => { c.synced = true; resolve(); }; });
  c.serialHex = null;
  const serial = randomBytes(6);
  c.serialHex = Buffer.from(serial).toString('hex');
  rememberSerial(c.serialHex);
  const passive = typeof busmon === 'function' ? busmon : () => busmon;
  c.secure = createSecureRouting({ key, serial, send: (d) => { rememberSent(d); if (!passive()) sendTo(socket, d, KNXIP_PORT, group).catch(() => {}); }, params: () => ({}), timers: { setTimeout: (...a) => setTimeout(...a), clearTimeout: (h) => clearTimeout(h) } });
}

const ownSender = (raw, svc) => {
  if (OWN_SENT.has(Buffer.from(raw).toString('hex'))) return true;
  if (svc !== SECURE_SERVICE.WRAPPER) return false;
  const h = senderSerialOf(raw);
  return h === null || OWN_SERIALS.has(h);
};

export function openSecure(c, raw, { logConn, routingConfirmed }) {
  const svc = raw.length >= 4 ? (raw[2] << 8) | raw[3] : 0;
  const st = c.secureStats;
  if (svc === SECURE_SERVICE.WRAPPER || svc === SECURE_SERVICE.TIMER_NOTIFY) {
    if (c.secure.isOwn(raw)) return null;
    const r = c.secure.receive(raw);
    if (r.kind === 'drop') {
      if (r.reason === 'outdated') st.outdated += 1; else st.rejected += 1;
      if (r.reason === 'outdated' && !c.confirmed && !ownSender(raw, svc)) { c.confirmed = true; routingConfirmed?.(c.keyId); }
      logConn('secure-dropped', c, { reason: r.reason });
      return null;
    }
    if (r.kind === 'notify') st.notify += 1;
    if (!c.confirmed && !ownSender(raw, svc)) { c.confirmed = true; routingConfirmed?.(c.keyId); }
    if (r.event !== 'E04') c.syncDone?.();
    return r.kind === 'frame' ? r.frame : null;
  }
  if (svc === S.ROUTING_INDICATION) { st.plain += 1; logConn('secure-dropped', c, { reason: 'plain' }); return null; }
  if (svc === S.ROUTING_SYSTEM_BROADCAST && !isSystemBroadcast(raw.subarray(6))) { st.plain += 1; logConn('secure-dropped', c, { reason: 'plain' }); return null; }
  return raw;
}
