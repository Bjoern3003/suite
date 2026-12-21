import { openSecureSocket } from './ip-secure-tunnel.js';

export function createInterfaceSecure({ access, timing = {}, open = openSecureSocket } = {}) {
  return (endpoint) => ({
    known: endpoint.securedMgmt === true,
    open: async () => {
      const a = (await access?.({ key: endpoint.key, serial: endpoint.serial ?? null, hostIa: endpoint.hostIa ?? null, purpose: 'management' })) ?? null;
      if (!a) throw Object.assign(new Error('secureNoAccess'), { code: 'secureNoAccess' });
      const socket = await open({ ip: endpoint.ip, port: endpoint.port, user: a.user, password: a.password, authCode: a.authCode, timing }).catch((e) => { if (e?.code === 'secureLogin') a.discard?.(); throw e; });
      if (a.confirm) setImmediate(() => { try { a.confirm({ tunnelIa: null }); } catch { } });
      return socket;
    },
  });
}
