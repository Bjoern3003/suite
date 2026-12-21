import dgram from 'node:dgram';
import { N_ } from '../../shared/core/i18n.js';
import { iaText } from '../../shared/core/knxip.js';
import { openInterfaceMgmt } from '../../shared/server/knxip/interface-mgmt.js';
import { createInterfaceSecure } from '../../shared/server/knx-secure/interface-secure.js';
import { InterfaceAddressError, asAddressError, readTunnelState, writeTunnelState, changeAddresses, tunnelFromResult, viewOf, addressOf, READ_MGMT_TIMING } from '../../shared/server/knxip/interface-address.js';
import { ManagedError } from '../store/managed-store.mjs';

const err = (status, code, text, params, extra) => new InterfaceAddressError(status, code, text, params, extra);
const KEY_RE = /^(tunnel:[\d.]{7,15}:\d{1,5}|routing:[^\0\r\n]{1,200})$/;
const SECURE_READ = ['secureNoAccess', 'secureLogin', 'secureNoManagement', 'secureServer'];

export function createInterfaceAddress({ knx, files, secureAccess = null, keyring = null, log = null, openMgmt = null, createSocket = (o) => dgram.createSocket(o), refresh = null } = {}) {
  const say = (name, fields) => { try { log?.(name, fields); } catch { } };
  const secureOf = secureAccess?.resolve ? createInterfaceSecure({ access: secureAccess.resolve }) : null;

  function target(key) {
    if (typeof key !== 'string' || !KEY_RE.test(key)) throw err(400, 'invalid', N_('Ungültige Angabe „{field}“.'), { field: 'key' }, { field: 'key' });
    if (key.startsWith('routing:')) return { kind: 'routing', key, name: key.slice(8) };
    return { kind: 'tunnel', ...tunnelFromResult(knx.monitor.state().result, key) };
  }
  const mgmt = (tg, timing = READ_MGMT_TIMING) => () => {
    const secure = secureOf ? secureOf({ key: tg.key, ip: tg.ip, port: tg.port, serial: tg.serial, hostIa: tg.hostIa, securedMgmt: tg.securedMgmt }) : null;
    return openMgmt ? openMgmt(tg, { timing, secure }) : openInterfaceMgmt({ ip: tg.ip, port: tg.port, local: tg.local ?? null, nat: !!tg.nat, createSocket, timing, secure });
  };

  async function read({ key }) {
    const tg = target(key);
    const base = { kind: tg.kind, key, name: tg.name, projectDevice: null };
    if (tg.kind === 'routing') {
      const stored = knx.connections.routingOwn('devices', key);
      return { ...base, own: stored === null ? null : iaText(stored), slots: [], auto: null, writable: true, source: 'setting', serial: null };
    }
    let view; let writable = true; let reason; let source = 'device';
    const fromSearch = () => ({ own: tg.hostIa, slots: tg.searchSlots.map((x) => ({ index: x.index, address: x.address })) });
    try { view = viewOf(await readTunnelState({ openMgmt: mgmt(tg) })); } catch (e) {
      if (!(e instanceof InterfaceAddressError) || !SECURE_READ.includes(e.code)) throw e;
      view = fromSearch(); writable = false; reason = e.code; source = 'search';
    }
    if (writable && files?.usesKey?.(key)) { writable = false; reason = 'inUse'; }
    return { ...base, ...view, writable, ...(reason && { reason }), source, serial: tg.serial ?? null };
  }

  async function write(body) {
    const b = body && typeof body === 'object' ? body : {};
    const tg = target(b.key);
    const force = b.force === true;
    if (tg.kind === 'routing') return writeRouting(tg, b);
    if (files?.usesKey?.(tg.key)) throw err(409, 'inUse', N_('Die Schnittstelle wird gerade vom Gerätemanager benutzt (Dateitransfer oder Anpingen) – bitte zuerst beenden.'));
    await files?.closeIdle?.(tg.key);
    const check = files?.checkAddresses ? (addresses) => files.checkAddresses(tg.key, addresses) : null;
    const settle = (changed) => {
      say('interface-address', { key: tg.key, kind: tg.kind, changed: changed.map((c) => `${c.field}${c.index ?? ''}:${c.from}>${c.to}`).join(',') });
      if (changed.length) { try { Promise.resolve(refresh?.()).catch(() => {}); } catch { } }
      if (!keyring?.moveAddresses || !changed.length) return null;
      const own = changed.find((c) => c.field === 'own');
      const host = own?.from ?? tg.hostIa;
      if (!host) return null;
      try { return keyring.moveAddresses({ serial: tg.serial ?? null, host, ...(own && { own: own.to }), tunnels: changed.filter((c) => c.field === 'slot' && c.from).map((c) => ({ from: c.from, to: c.to })) }); } catch (e) { return { skipped: e?.code === 'locked' ? 'locked' : 'error' }; }
    };
    let r;
    try { r = await changeAddresses({ read: () => readTunnelState({ openMgmt: mgmt(tg) }), write: (changes) => writeTunnelState({ openMgmt: mgmt(tg, {}) }, changes), check, request: b, force }); } catch (e0) {
      const e = asAddressError(e0);
      if (Array.isArray(e.extra?.changed) && e.extra.changed.length) settle(e.extra.changed);
      throw e;
    }
    const keyringResult = settle(r.changed);
    const { raw: _raw, ...out } = r;
    return { ok: true, kind: tg.kind, key: tg.key, ...out, project: null, ...(keyringResult && { keyring: keyringResult }) };
  }

  function writeRouting(tg, b) {
    const stored = knx.connections.routingOwn('devices', tg.key);
    const old = b.old && typeof b.old === 'object' ? b.old : {};
    if (!('own' in old)) throw err(400, 'oldMissing', N_('Der beim Lesen gesehene Wert fehlt ({field}).'), { field: 'own' }, { field: 'own' });
    if ((old.own ?? null) !== (stored === null ? null : iaText(stored))) throw err(409, 'changed', N_('Die Adressen der Schnittstelle haben sich seit dem Lesen geändert – bitte neu lesen.'), {}, { current: { own: stored === null ? null : iaText(stored), slots: [] } });
    const next = b.own === null || b.own === '' ? null : addressOf(b.own, 'own');
    const text = (x) => (x === null ? null : iaText(x));
    if (next !== stored) knx.connections.setRoutingOwn('devices', tg.key, next);
    say('interface-address', { key: tg.key, kind: 'routing', changed: `own:${text(stored) ?? 'auto'}>${text(next) ?? 'auto'}`, check: 'skipped' });
    return { ok: true, kind: 'routing', key: tg.key, changed: next === stored ? [] : [{ field: 'own', from: text(stored), to: text(next) }], state: { own: text(next), slots: [] }, check: 'skipped', project: null };
  }

  return { read, write };
}

export function createInterfaceAddressRoutes({ service, json, readBody, fail }) {
  const reply = (res, e) => {
    if (e instanceof InterfaceAddressError) {
      const { code, field, ...extra } = e.extra ?? {};
      return json(res, e.status, { error: { code: e.code, text: e.text, params: e.params, msg: e.message, ...(field && { field }) }, ...extra });
    }
    return fail(res, e);
  };
  return function route(req, res, path, url) {
    if (path !== '/api/diagnostics/interface-address' || !service) return false;
    const run = async () => {
      if (req.method === 'GET') return json(res, 200, await service.read({ key: url.searchParams.get('key') }));
      if (req.method === 'PUT') return json(res, 200, await service.write(await readBody(req)));
      throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
    };
    run().catch((e) => reply(res, e));
    return true;
  };
}
