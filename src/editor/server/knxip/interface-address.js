import { iaText } from '../../../shared/core/knxip.js';
import { parseAddress } from '../../../shared/core/line-scan.js';
import { usbIdOf } from '../../../shared/core/usb-connect.js';
import { N_ } from '../../../shared/core/i18n.js';
import { tunnelsOf, tunnelConflict } from '../../../shared/core/tunnels.js';
import { InterfaceAddressError, orderChanges, asAddressError, readTunnelState, writeTunnelState, changeAddresses, tunnelFromResult, viewOf, addressOf, NONE, READ_MGMT_TIMING } from '../../../shared/server/knxip/interface-address.js';
import { PROP } from '../../core/usb/local-cemi.js';

const err = (status, code, text, params, extra) => new InterfaceAddressError(status, code, text, params, extra);
const normSerial = (s) => String(s ?? '').replace(/[^0-9a-f]/gi, '').toUpperCase();
const KEY_RE = /^(tunnel:[\d.]{7,15}:\d{1,5}|routing:[^\0\r\n]{1,200}|usb:.{1,200})$/;

export function createInterfaceAddress({ hub, state, usbOpen = null, connections, routingSeen, checkOverInterface = null, projects = null, editGuard = null, refresh = null, log = null, secureFor = null, keyring = null }) {
  const say = (name, fields) => { try { log?.(name, fields); } catch { } };

  function target(key) {
    if (typeof key !== 'string' || !KEY_RE.test(key)) throw err(400, 'invalid', N_('Ungültige Angabe „{field}“.'), { field: 'key' }, { field: 'key' });
    const result = state().result;
    if (key.startsWith('tunnel:')) return { kind: 'tunnel', ...tunnelFromResult(result, key) };
    if (key.startsWith('routing:')) return { kind: 'routing', key, name: key.slice(8) };
    const id = usbIdOf(key);
    const device = (state().usb?.devices ?? []).find((d) => d.id === id) ?? null;
    return { kind: 'usb', key, id, device, name: device?.name ?? id };
  }

  const mgmt = (tg, timing = READ_MGMT_TIMING) => () => hub.openMgmt({ ip: tg.ip, port: tg.port, local: tg.local, nat: tg.nat }, { timing, ...(secureFor && { secure: secureFor(tg) }) });
  const readTunnel = (tg) => readTunnelState({ openMgmt: mgmt(tg) });

  async function withUsb(tg, fn) {
    if (!usbOpen || !tg.device) throw err(409, 'usbGone', N_('Die KNX-USB-Schnittstelle ist nicht (mehr) in der Geräteliste.'));
    let session;
    try { session = await usbOpen({ device: tg.device, busmon: false }); } catch (e) {
      throw err(409, 'usbOpen', N_('Die KNX-USB-Schnittstelle lässt sich nicht öffnen ({detail}).'), { detail: e?.code ?? String(e?.message ?? e) });
    }
    try { return await fn(session); } catch (e) {
      if (e instanceof InterfaceAddressError) throw e;
      throw err(502, 'usbError', N_('Die KNX-USB-Schnittstelle antwortet nicht ({detail}).'), { detail: e?.code ?? String(e?.message ?? e) });
    } finally { await session.close().catch(() => {}); }
  }
  async function usbState(session) {
    const sub = await session.property.read(PROP.SUBNET_ADDR);
    const dev = await session.property.read(PROP.DEVICE_ADDR);
    const ok = sub.data?.length === 1 && dev.data?.length === 1;
    if (!ok) throw err(502, 'unreadable', N_('Die Adressen der Schnittstelle sind nicht lesbar.'));
    return { own: (sub.data[0] << 8) | dev.data[0], slots: [] };
  }
  const readUsb = (tg) => withUsb(tg, usbState);
  const writeUsb = (tg, changes, before) => withUsb(tg, async (session) => {
    const ia = changes.find((c) => c.field === 'own').to;
    const hex = (n) => `0x${n.toString(16).padStart(2, '0')}`;
    const w1 = await session.property.write(PROP.SUBNET_ADDR, [ia >> 8]);
    if (w1.error !== undefined) throw err(409, 'writeRefused', N_('Die Schnittstelle hat das Schreiben abgelehnt (Fehlercode {code}).'), { code: hex(w1.error) }, { written: [] });
    let w2;
    try { w2 = await session.property.write(PROP.DEVICE_ADDR, [ia & 0xff]); } catch (e) { w2 = { error: e?.code ?? 0xff, thrown: e }; }
    if (w2.error !== undefined) {
      let restored = false;
      try { restored = (await session.property.write(PROP.SUBNET_ADDR, [before.own >> 8])).error === undefined; } catch { }
      throw err(502, 'usbSecondWrite', restored
        ? N_('Das Schreiben der zweiten Hälfte der Adresse ist gescheitert (Fehlercode {code}); die erste wurde zurückgestellt.')
        : N_('Das Schreiben der zweiten Hälfte der Adresse ist gescheitert (Fehlercode {code}); die erste konnte nicht zurückgestellt werden – bitte die Adresse neu lesen.'),
      { code: typeof w2.error === 'number' ? hex(w2.error) : String(w2.error) }, { restored, written: restored ? [] : [{ field: 'own' }] });
    }
  });

  function projectDeviceOf(prj, serial, { edit = false, window = null } = {}) {
    if (!projects || !prj) return { ok: false, code: 'noProject' };
    if (!normSerial(serial)) return { ok: false, code: 'noSerial' };
    let list;
    try {
      if (!projects.exists(prj)) return { ok: false, code: 'noProject' };
      list = projects.listDevices(prj);
    } catch { return { ok: false, code: 'unreadable' }; }
    const hits = list.filter((d) => normSerial(d.serialNumber) === normSerial(serial));
    if (!hits.length) return { ok: false, code: 'notFound' };
    if (hits.length > 1) return { ok: false, code: 'ambiguous' };
    if (edit) { try { editGuard?.(prj, window); } catch { return { ok: false, code: 'notEditable' }; } }
    return { ok: true, device: hits[0] };
  }
  function dataSecureIn(prj) {
    try { return Boolean(prj && projects?.exists(prj) && projects.listDevices(prj).some((d) => d.secureCommissioning === true)); } catch { return false; }
  }
  const projectView = (r) => (r.ok ? { id: r.device.id, name: r.device.name ?? '', address: r.device.address ?? null } : null);

  const lineOfAddr = (text) => String(text ?? '').split('.').slice(0, 2).join('.');
  function projectSteps(changes) {
    const { ordered, cyclic } = orderChanges(changes);
    return [...cyclic.filter((c) => c.field === 'slot').map((c) => ({ op: 'park', c })), ...ordered.map((c) => ({ op: 'set', c }))];
  }
  const conflict = (reason, name, address, extra = {}) => ({ reason, name, address, ...extra });
  function projectPrecheck(prj, d, kind, changes) {
    let devs;
    try { devs = JSON.parse(JSON.stringify(projects.listDevices(prj))); } catch { return conflict('unreadable', d.name ?? '', ''); }
    const dv = devs.find((x) => x.id === d.id);
    if (!dv) return conflict('notFound', d.name ?? '', '');
    const name = dv.name ?? d.name ?? '';
    dv.tunnels = tunnelsOf(dv).map((x) => ({ ...x }));
    const lacking = changes.find((c) => c.field === 'slot' && !dv.tunnels[c.index - 1]);
    if (lacking) return conflict('noTunnel', name, iaText(lacking.to));
    if (orderChanges(changes).cyclic.some((c) => c.field === 'own')) return conflict('cycle', name, iaText(changes.find((c) => c.field === 'own').to));
    for (const { op, c } of projectSteps(changes)) {
      if (op === 'park') { dv.tunnels[c.index - 1] = { ...dv.tunnels[c.index - 1], address: null }; continue; }
      const to = iaText(c.to);
      if (!dv.address || lineOfAddr(dv.address) !== lineOfAddr(to) || (c.field === 'slot' && kind !== 'tunnel')) return conflict('otherLine', name, to);
      if (c.field === 'own') {
        const n = c.to & 0xff;
        const other = devs.find((x) => x.id !== dv.id && (x.address === to || (lineOfAddr(x.address) === lineOfAddr(to) && tunnelsOf(x).some((t) => t.address === n))));
        if (other || dv.tunnels.some((t) => t.address === n)) return conflict('taken', name, to, { other: other?.name ?? name });
        dv.address = to;
      } else {
        const hit = tunnelConflict(devs, dv, c.index - 1, c.to & 0xff);
        if (hit) return conflict('taken', name, to, { other: hit.params?.name ?? '' });
        dv.tunnels[c.index - 1] = { ...dv.tunnels[c.index - 1], address: c.to & 0xff };
      }
    }
    return null;
  }
  const PROJECT_TEXT = {
    noTunnel: N_('Das Gerät „{name}“ hat im Projekt diesen Tunnel nicht. Es wurde nichts geändert; ohne „Auch im Projekt ändern“ lässt sich die Adresse {address} trotzdem ins Gerät schreiben.'),
    otherLine: N_('Die Adresse {address} liegt in einer anderen Linie als das Gerät „{name}“ im Projekt. Es wurde nichts geändert; ohne „Auch im Projekt ändern“ lässt sie sich trotzdem ins Gerät schreiben.'),
    taken: N_('Die Adresse {address} ist im Projekt schon vergeben (Gerät „{name}“). Es wurde nichts geändert; ohne „Auch im Projekt ändern“ lässt sie sich trotzdem ins Gerät schreiben.'),
    cycle: N_('Ein Tausch mit der eigenen Adresse {address} lässt sich im Projekt (Gerät „{name}“) nicht abbilden. Es wurde nichts geändert; ohne „Auch im Projekt ändern“ lässt er sich trotzdem ins Gerät schreiben.'),
    notFound: N_('Das Gerät „{name}“ steht im Projekt nicht mehr. Es wurde nichts geändert.'),
    unreadable: N_('Das Projekt ist nicht lesbar. Es wurde nichts geändert.'),
  };

  function applyToProject(prj, serial, kind, changes, window) {
    const r = projectDeviceOf(prj, serial, { edit: true, window });
    if (!r.ok) return { ok: false, code: r.code };
    const d = r.device;
    const done = [];
    try {
      for (const { op, c } of projectSteps(changes)) {
        if (op === 'park') { projects.updateDeviceTunnel(prj, d.id, c.index - 1, { address: null }); continue; }
        const to = iaText(c.to);
        if (c.field === 'own') {
          if (!d.address || lineOfAddr(d.address) !== lineOfAddr(to)) return { ok: false, code: 'otherLine', done };
          projects.updateDevice(prj, d.id, { address: to });
        } else {
          if (kind !== 'tunnel' || !d.address || lineOfAddr(d.address) !== lineOfAddr(to)) return { ok: false, code: 'otherLine', done };
          projects.updateDeviceTunnel(prj, d.id, c.index - 1, { address: c.to & 0xff });
        }
        done.push(c.field === 'own' ? 'own' : `slot ${c.index}`);
      }
    } catch (e) {
      return { ok: false, code: e?.extra?.code ?? 'rejected', text: e?.message ?? String(e), ...(e?.status && { status: e.status }), done };
    }
    return { ok: true, done };
  }

  async function read({ key, project = null, window = null }) {
    const tg = target(key);
    const base = { kind: tg.kind, key, name: tg.name };
    if (tg.kind === 'routing') {
      const stored = connections.routingOwn('editor', key);
      const auto = (() => { try { const c = routingSeen.card(key); return c.own && Date.now() - c.own.ts <= c.ownTtlMs ? c.own.ia : null; } catch { return null; } })();
      return { ...base, own: stored === null ? null : iaText(stored), slots: [], auto: auto === null ? null : iaText(auto), writable: true, source: 'setting', serial: null, projectDevice: null, projectReason: 'notApplicable' };
    }
    if (tg.kind === 'tunnel') {
      const busy = hub.holds(key);
      let view; let writable = true; let reason; let source = 'device';
      const fromSearch = () => ({ own: tg.hostIa, slots: tg.searchSlots.map((x) => ({ index: x.index, address: x.address })) });
      if (tg.secured && !secureFor) {
        view = fromSearch(); writable = false; reason = 'secureNoAccess'; source = 'search';
      } else {
        try { view = viewOf(await readTunnel(tg)); } catch (e) {
          if (!(e instanceof InterfaceAddressError) || !['secureNoAccess', 'secureLogin', 'secureNoManagement', 'secureServer'].includes(e.code)) throw e;
          view = fromSearch(); writable = false; reason = e.code; source = 'search';
        }
        if (busy && writable) { writable = false; reason = 'inUse'; }
      }
      const pr = projectDeviceOf(project, tg.serial, { edit: true, window });
      return { ...base, ...view, writable, ...(reason && { reason }), source, serial: tg.serial ?? null, ...(dataSecureIn(project) && { dataSecureHint: true }), projectDevice: projectView(pr), ...(!pr.ok && { projectReason: pr.code }) };
    }
    const busy = hub.holds(key);
    let view; let serial = null; let writable = true; let reason; let source = 'device';
    if (busy || !usbOpen || !tg.device) {
      const info = hub.usbInfo(key);
      view = { own: Number.isInteger(info?.ia) ? iaText(info.ia) : null, slots: [] };
      serial = info?.serial ?? null; writable = false; reason = busy ? 'inUse' : 'usbGone'; source = 'last';
    } else {
      const got = await withUsb(tg, async (session) => ({ s: await usbState(session), serial: session.info.serial ?? null }));
      view = viewOf(got.s); serial = got.serial ?? hub.usbInfo(key)?.serial ?? null;
    }
    const pr = projectDeviceOf(project, serial, { edit: true, window });
    return { ...base, ...view, writable, ...(reason && { reason }), source, serial, ...(dataSecureIn(project) && { dataSecureHint: true }), projectDevice: projectView(pr), ...(!pr.ok && { projectReason: pr.code }) };
  }

  function moveKeyring(tg, changed) {
    if (tg.kind !== 'tunnel' || !keyring?.moveAddresses || !changed.length) return null;
    const own = changed.find((c) => c.field === 'own');
    const host = own?.from ?? tg.hostIa;
    if (!host) return null;
    try { return keyring.moveAddresses({ serial: tg.serial ?? null, host, ...(own && { own: own.to }), tunnels: changed.filter((c) => c.field === 'slot' && c.from).map((c) => ({ from: c.from, to: c.to })) }); } catch (e) { return { skipped: e?.code === 'locked' ? 'locked' : 'error' }; }
  }

  async function write(body, { window = null } = {}) {
    const b = body && typeof body === 'object' ? body : {};
    const tg = target(b.key);
    const force = b.force === true;
    if (b.toProject === true && !(typeof b.project === 'string' && b.project.length <= 200)) throw err(400, 'invalid', N_('Ungültige Angabe „{field}“.'), { field: 'project' }, { field: 'project' });

    if (tg.kind === 'routing') return writeRouting(tg, b, force);

    if (hub.holds(tg.key)) throw err(409, 'inUse', N_('Die Schnittstelle wird gerade vom Editor benutzt (Monitor, Busmonitor, Linien-Scan oder ein Auftrag) – bitte zuerst beenden.'));
    if (tg.kind === 'usb' && Array.isArray(b.slots) && b.slots.length) throw err(400, 'invalid', N_('Ungültige Angabe „{field}“.'), { field: 'slots' }, { field: 'slots' });
    await hub.settled?.();

    let serialOfUsb = null;
    const io = tg.kind === 'tunnel'
      ? { read: () => readTunnel(tg), write: (changes) => writeTunnelState({ openMgmt: mgmt(tg, {}) }, changes) }
      : { read: () => readUsb(tg), write: (changes, before) => writeUsb(tg, changes, before) };
    const check = checkOverInterface ? (addresses) => checkOverInterface(tg.key, addresses) : null;
    if (tg.kind === 'usb' && b.toProject === true) serialOfUsb = hub.usbInfo(tg.key)?.serial ?? (await withUsb(tg, async (s) => s.info.serial ?? null));
    const serial = tg.kind === 'tunnel' ? tg.serial : serialOfUsb;
    if (b.toProject === true) {
      const pr = projectDeviceOf(b.project, serial, { edit: true, window });
      if (!pr.ok) throw err(409, 'projectMismatch', N_('Das ausgewählte Projekt passt nicht zu dieser Schnittstelle ({reason}); es wurde nichts geändert.'), { reason: pr.code }, { reason: pr.code });
    }
    const prDevice = b.toProject === true ? projectDeviceOf(b.project, serial, { edit: true, window }).device : null;
    const guarded = async (changes, before) => {
      if (prDevice) {
        const hit = projectPrecheck(b.project, prDevice, tg.kind, changes);
        if (hit) throw err(409, 'projectConflict', PROJECT_TEXT[hit.reason] ?? PROJECT_TEXT.unreadable, { address: hit.address, name: hit.name }, { reason: hit.reason, device: hit.name, address: hit.address });
      }
      return io.write(changes, before);
    };
    const settle = (changed, raw) => {
      say('interface-address', { key: tg.key, kind: tg.kind, changed: changed.map((c) => `${c.field}${c.index ?? ''}:${c.from}>${c.to}`).join(',') });
      if (tg.kind === 'usb' && raw?.own !== null && raw?.own !== undefined) hub.usbInfoUpdate?.(tg.key, { ia: raw.own, deviceIa: raw.own });
      if (tg.kind === 'tunnel' && changed.length) { try { Promise.resolve(refresh?.()).catch(() => {}); } catch { } }
      return moveKeyring(tg, changed);
    };
    let r;
    try { r = await changeAddresses({ read: io.read, write: guarded, check, request: b, force }); } catch (e0) {
      const e = asAddressError(e0);
      if (Array.isArray(e.extra?.changed) && e.extra.changed.length) settle(e.extra.changed, null);
      throw e;
    }
    const keyringResult = settle(r.changed, r.raw);
    let project = null;
    if (b.toProject === true && r.changed.length) {
      const changes = r.changed.map((c) => ({ field: c.field, index: c.index, from: c.from === null ? null : parseAddress(c.from), to: parseAddress(c.to) }));
      project = { requested: true, ...applyToProject(b.project, serial, tg.kind, changes, window) };
      say('interface-address-project', { key: tg.key, ok: project.ok, code: project.code ?? '-' });
    } else if (b.toProject === true) project = { requested: true, ok: true, done: [] };
    const { raw: _raw, ...out } = r;
    return { ok: true, kind: tg.kind, key: tg.key, ...out, project, ...(keyringResult && { keyring: keyringResult }) };
  }

  function writeRouting(tg, b, force) {
    const stored = connections.routingOwn('editor', tg.key);
    const old = b.old && typeof b.old === 'object' ? b.old : {};
    if (!('own' in old)) throw err(400, 'oldMissing', N_('Der beim Lesen gesehene Wert fehlt ({field}).'), { field: 'own' }, { field: 'own' });
    if ((old.own ?? null) !== (stored === null ? null : iaText(stored))) throw err(409, 'changed', N_('Die Adressen der Schnittstelle haben sich seit dem Lesen geändert – bitte neu lesen.'), {}, { current: { own: stored === null ? null : iaText(stored), slots: [] } });
    const next = b.own === null || b.own === '' ? null : addressOf(b.own, 'own');
    if (next === stored) return { ok: true, kind: 'routing', key: tg.key, changed: [], state: { own: next === null ? null : iaText(next), slots: [] }, check: 'skipped', project: null };
    if (next !== null && !force) {
      let seen = false;
      try { const c = routingSeen.card(tg.key); seen = [...c.seen].some(([ia, ts]) => ia === next && Date.now() - ts <= c.ownTtlMs); } catch { }
      if (seen) throw err(409, 'addressInUse', N_('Die Adresse {address} ist am Bus schon belegt.'), { address: iaText(next) }, { address: iaText(next), addresses: [iaText(next)] });
    }
    connections.setRoutingOwn('editor', tg.key, next);
    try { const c = routingSeen.card(tg.key); c.own = null; } catch { }
    say('interface-address', { key: tg.key, kind: 'routing', changed: `own:${stored === null ? 'auto' : iaText(stored)}>${next === null ? 'auto' : iaText(next)}`, check: 'skipped' });
    return { ok: true, kind: 'routing', key: tg.key, changed: [{ field: 'own', from: stored === null ? null : iaText(stored), to: next === null ? null : iaText(next) }], state: { own: next === null ? null : iaText(next), slots: [] }, check: 'skipped', project: null };
  }

  return { read, write, NONE };
}
