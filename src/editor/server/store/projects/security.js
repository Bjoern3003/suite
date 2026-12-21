
import fs from 'node:fs';
import path from 'node:path';
import { deviceLabel, deviceName } from '../../../../shared/core/device-label.js';
import { cloudKey } from '../../../../shared/core/cloud-connect.js';
import { certificatesOfAttrs, IP_SECURITY_KEYS, ipSecureHash, parseCertificate, secureCommissioningLocked } from '../../../../shared/core/device-security.js';
import { createDomains, gaSecureIn, gaSecureOrNull, gaStateAfter, lineOfAddress, placeOf, plainAfterDeactivation, proxySendersOf } from '../../../core/device-security-impact.js';
import { groupSendRank, keyBytes, secureTablesOfDevice, sendersOfProject } from '../../../core/secure-tables.js';
import { ipSecureLayout, tunnelUserId } from '../../../core/ip-secure-steps.js';
import { isolationBlocks, proxyEntriesOf as proxyEntriesFromSides } from '../../../core/security-proxy-steps.js';
import { filterTable } from '../../../../shared/core/filter-table.js';
import { ipSecureLatencyPids } from '../../../../shared/core/backbone-latency.js';
import { gaSecure } from '../../../../shared/core/group-security.js';
import { gaNumberMap, iaNumber, linksOfDevice } from '../../../core/device-tables.js';
import { gaIndex } from '../../../core/reconstruct-groups.js';
import { gaAddressText } from '../../../core/group-monitor.js';
import { associationRows, gaOf, gaSecurity, gaStyleOf, walkGa } from '../../../../shared/core/group-addresses.js';
import { ipTabVisible } from '../../../../shared/core/ip-config.js';
import { deviceLine, deviceSegment, findLine } from '../../../../shared/core/topology.js';
import { backboneSecure, backboneSecurityFromEts, backboneSecurityOf, backboneWantsKey } from '../../../../shared/core/backbone-security.js';
import { child, kids } from '../../../../shared/core/xml.js';
import { serialText } from '../../../../shared/core/project-info.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { secureTunnelSlots, tunnelPasswordShown } from '../../../../shared/core/tunnel-security.js';
import { tunnelsOf } from '../../../../shared/core/tunnels.js';
import { now, StoreError } from './base.js';
import { resetMediumConfig } from './checks.js';
import { randomKey } from '../../../../shared/core/knxproj-write.js';
import { late } from './ctx.js';
import { securedOf } from './xml-write.js';
import { background, rethrowFrozen } from './xml-doc.js';
import { journalStats } from './journal.js';
import { projectRoot } from '../../../../shared/server/product-places.js';
import { META_VERSION, deviceProduct } from '../../../../shared/core/meta.js';
import { derivedFresh } from './derive.js';

export function createSecurity(ctx) {
  const { cloudConnectOf, associationModels, updateDevice, updateDeviceTunnel, xmlStageSecure, snapshotRawFiles, rollbackRawFiles, dirOf, findDevice, couplerCapabilitiesOf, listProjects, rawExtras, rawInfo, rawTree, xmlTree, readIndexShared, readProject, readProjectShared, requireSchemaFeature, saveProject, boxOf, warmProducts, xmlDevices, xmlProjectBare } = late(ctx, 'cloudConnectOf', 'associationModels', 'updateDevice', 'updateDeviceTunnel', 'xmlStageSecure', 'snapshotRawFiles', 'rollbackRawFiles', 'dirOf', 'findDevice', 'couplerCapabilitiesOf', 'listProjects', 'rawExtras', 'rawInfo', 'rawTree', 'xmlTree', 'readIndexShared', 'readProject', 'readProjectShared', 'requireSchemaFeature', 'saveProject', 'boxOf', 'warmProducts', 'xmlDevices', 'xmlProjectBare');

  const stage = (p, patch) => xmlStageSecure(p, patch);
  function saveSecureXml(prj, patch) {
    const q = readProject(prj);
    stage(q, patch);
    saveProject(q, { touch: false });
    return q;
  }
  function currentPasswords(prj, d, p = null) {
    const raw = d.ets?.id ? rawInfo(prj)?.devices.get(d.ets.id)?.ipSecurity : undefined;
    const out = { ...(raw ?? {}) };
    if (p) for (const [k, v] of Object.entries(securedOf(p).devicePasswords?.[d.id] ?? {})) { if (typeof v === 'string' && v !== '') out[k] = v; else delete out[k]; }
    return out;
  }
  function writePasswordOverrides(prj, d, next, p = null) {
    const raw = (d.ets?.id ? rawInfo(prj)?.devices.get(d.ets.id)?.ipSecurity : undefined) ?? {};
    const entry = {};
    for (const k of IP_SECURITY_KEYS) if ((next[k] ?? undefined) !== (raw[k] ?? undefined)) entry[k] = next[k] ?? null;
    if (p) stage(p, { devicePasswords: { [d.id]: entry } }); else if (Object.keys(entry).length) saveSecureXml(prj, { devicePasswords: { [d.id]: entry } });
  }
  function getDevicePasswords(prj, dev) {
    const p = readProjectShared(prj);
    const d = findDevice(p, dev);
    return d.secureCommissioning === true ? currentPasswords(prj, d) : {};
  }

  const accessCache = new Map();
  function accessStamp(info) {
    const dir = dirOf(info.id);
    const parts = [info.locked ? 'locked' : 'open'];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!e.isFile()) continue;
      try { const st = fs.statSync(path.join(dir, e.name)); parts.push(`${e.name}:${st.size}:${st.mtimeMs}`); } catch { }
    }
    try {
      const raw = projectRoot(dir);
      for (const e of fs.readdirSync(raw, { withFileTypes: true })) {
        if (!e.isFile()) continue;
        try { const st = fs.statSync(path.join(raw, e.name)); parts.push(`raw/${e.name}:${st.size}:${st.mtimeMs}`); } catch { }
      }
    } catch { }
    const j = journalStats(dir);
    if (j.entries) parts.push(`journal:${j.entries}:${j.bytes}`);
    return parts.sort().join('|');
  }
  function accessEntries(prj) {
    const had = ctx.openProjects?.has(prj);
    let p;
    try { p = background(() => xmlProjectBare(prj)); } finally { if (!had) ctx.openProjects?.delete(prj); }
    const out = [];
    for (const d of p.devices) {
      if (!d.serialNumber) continue;
      const list = tunnelsOf(d);
      const slots = list.map((t, i) => ({ t, i })).filter(({ t }) => t.bus !== undefined && t.host !== true && t.busType === 'Tunneling');
      if (!slots.length && d.ipSecurity === undefined) continue;
      const pw = currentPasswords(prj, d);
      let tunnel = null;
      for (const { t, i } of slots) {
        if (tunnel) break;
        const password = tunnelPasswordOf(prj, p, d, t);
        const login = password ? tunnelLoginOf(prj, p, d, i, pw) : null;
        if (login) tunnel = { user: login.user, password: login.password, authCode: pw.authenticationCode ?? null };
      }
      const management = pw.managementPassword || pw.authenticationCode ? { user: 1, password: pw.managementPassword ?? '', authCode: pw.authenticationCode ?? null } : null;
      if (!tunnel && !management) continue;
      out.push({ serial: String(d.serialNumber).toUpperCase(), tunnel, management });
    }
    return out;
  }
  function cachedAccess(info, stamp = accessStamp(info)) {
    if (info.locked) { accessCache.delete(info.id); return null; }
    const hit = accessCache.get(info.id);
    if (hit?.stamp === stamp) return hit.entries;
    if (ctx.preparing?.has(info.id)) return [];
    let entries = [];
    try { entries = accessEntries(info.id); } catch { return []; }
    accessCache.set(info.id, { stamp, entries });
    return entries;
  }
  const pickAccess = (entries, want, purpose) => {
    for (const e of entries ?? []) {
      if (e.serial !== want) continue;
      const a = purpose !== 'management' ? (e.tunnel ?? e.management) : e.management;
      if (a) return { ...a };
    }
    return null;
  };
  const wantedSerial = (serial) => { const w = String(serial ?? '').replace(/[^0-9a-f]/gi, '').toUpperCase(); return w.length === 12 ? w : null; };
  const projectInfos = () => { try { return listProjects(); } catch { return []; } };
  const idle = () => new Promise((r) => { setImmediate(r); });
  async function accessOfAsync(info, stamp) {
    const id = info.id;
    if (!info.locked && !ctx.preparing?.has(id) && accessCache.get(id)?.stamp !== stamp) {
      try { await warmProducts(id, { stop: () => !!ctx.preparing?.has(id) }); } catch { }
    }
    return cachedAccess(info, stamp);
  }
  function derivedCurrent(info) {
    const box = boxOf(info.id);
    return derivedFresh(box, 'structure.json') && derivedFresh(box, 'device-app.json') && derivedFresh({ dir: box.dir, cipher: null }, 'catalog.json', { meta: META_VERSION });
  }
  async function interfaceAccessOfAsync(serial, { purpose = null } = {}) {
    const want = wantedSerial(serial);
    if (!want) return null;
    for (const info of projectInfos()) {
      let found = null;
      try {
        const stamp = accessStamp(info);
        const hit = !info.locked && accessCache.get(info.id)?.stamp === stamp;
        if (!hit) await idle();
        found = pickAccess(await accessOfAsync(info, stamp), want, purpose);
        if (!hit) await idle();
      } catch { }
      if (found) return found;
    }
    return null;
  }
  async function warmInterfaceAccess() {
    for (const info of projectInfos()) {
      await idle();
      try { if (!info.locked && !ctx.preparing?.has(info.id) && derivedCurrent(info)) await accessOfAsync(info, accessStamp(info)); } catch { }
    }
  }

  function setBackboneKey(prj, p, want) {
    const cur = backboneKeyOf(prj, p);
    if (!!cur === !!want) return false;
    stage(p, { installationKeys: want ? { backboneKey: randomKey() } : { backboneKeyRemoved: true } });
    resetSecureIpConfig(prj, p);
    return true;
  }
  function renewBackboneKey(prj, p) {
    const cur = backboneKeyOf(prj, p);
    if (!cur) return false;
    stage(p, { installationKeys: { backboneKey: randomKey() } });
    resetSecureIpConfig(prj, p);
    return true;
  }
  function resetSecureIpConfig(prj, p) {
    for (const d of p.devices) if (d.secureCommissioning === true && ipCapable(prj, d)) resetMediumConfig(d, 'backboneKey');
  }
  const backboneIpDevices = (prj, p) => p.devices.filter((d) => deviceLine(d) && ipCapable(prj, d))
    .map((d) => ({ secureApp: appSecure(prj, d), secureCommissioning: d.secureCommissioning }));
  function backboneModeOf(prj, p = null) {
    const own = (p ?? readProject(prj)).backboneSecurity;
    if (own !== undefined) return backboneSecurityOf({ backboneSecurity: own });
    return backboneSecurityFromEts(rawSecrets(prj).installation?.backboneSecurity) ?? 'auto';
  }
  function applyBackboneSecurity(prj, p) {
    return setBackboneKey(prj, p, backboneWantsKey(backboneModeOf(prj, p), backboneIpDevices(prj, p)));
  }
  function backboneAfterDeviceSecurity(prj, p, d) {
    if (!ipCapable(prj, d) || !deviceLine(d)) return false;
    const mode = backboneModeOf(prj, p);
    if (mode === 'off') return false;
    if (mode === 'on') return setBackboneKey(prj, p, true);
    return applyBackboneSecurity(prj, p);
  }
  function backboneKeyOf(prj, p = null) {
    const own = (p && securedOf(p).installationKeys) || {};
    if (own.backboneKeyRemoved === true) return null;
    let text = own.backboneKey;
    if (!text) {
      try {
        const find = (e) => (e?.name === 'Installation' ? e : (e?.children ?? []).map(find).find(Boolean));
        text = find(rawTree(prj))?.attrs?.IPRoutingBackboneKey;
      } catch (e) { rethrowFrozen(e); }
    }
    const b = Buffer.from(String(text ?? ''), 'base64');
    return b.length === 16 ? Uint8Array.from(b) : null;
  }
  function backboneSecureOf(prj, p = null) {
    return backboneSecure({ mode: backboneModeOf(prj, p), hasKey: !!backboneKeyOf(prj) });
  }
  function proxyCandidate(x) {
    const m = /\.(\d+)$/.exec(x?.address ?? '');
    return !!m && !!x.pid && !!x.appId && (m[1] === '0' || deviceSegment(x) !== null);
  }
  function securityFacts(prj, p) {
    const proxyOf = (x) => {
      if (!proxyCandidate(x)) return false;
      const m = /\.(\d+)$/.exec(x.address ?? '');
      try {
        const caps = couplerCapabilitiesOf(prj, x.pid, x.appId) ?? [];
        return caps.includes('SecurityProxy') && (m[1] === '0' || caps.includes('SegmentCoupler'));
      } catch { return false; }
    };
    const devices = p.devices.map((x) => ({ id: x.id, address: x.address ?? null, segment: deviceSegment(x), secure: x.secureCommissioning === true && appSecure(prj, x), proxy: proxyOf(x) }));
    const gas = [];
    walkGa(p.groupAddresses, (n, level, main, middle) => {
      if (level !== 'ga') return;
      gas.push({ id: n.id, node: n, security: gaSecurity(n, [middle, main].filter(Boolean)), keyed: n.keyed === true, devices: [] });
    });
    const byId = new Map(gas.map((g) => [g.id, g]));
    for (const x of p.devices) for (const list of Object.values(x.links ?? {})) for (const id of Array.isArray(list) ? list : []) { const g = byId.get(id); if (g && !g.devices.includes(x.id)) g.devices.push(x.id); }
    const isIp = (line) => line === '0.0' || findLine(p.topology, line)?.medium === 'IP';
    return { devices, gas, byId, isIp };
  }
  function autoGroupKeys(prj, p, ids) {
    const keys = { add: [], drop: [] };
    const want = ids instanceof Set ? ids : new Set(ids);
    if (!want.size) return keys;
    const f = securityFacts(prj, p);
    const domains = createDomains(f.devices, f.isIp);
    for (const g of f.gas) {
      if (!want.has(g.id)) continue;
      const state = gaStateAfter(g, f.devices, domains);
      if ((state === 'none' || state === 'plain') && g.node.keyed) { delete g.node.keyed; keys.drop.push(g.id); }
      else if ((state === 'secure' || state === 'mixed') && !g.node.keyed) { g.node.keyed = true; keys.add.push(g.id); }
    }
    if (keys.add.length) stage(p, { groupKeys: Object.fromEntries(keys.add.map((id) => [id, randomKey()])) });
    if (keys.drop.length) stage(p, { groupKeysRetired: keys.drop });
    return keys;
  }
  const gasOfDevice = (d) => new Set(Object.values(d?.links ?? {}).flatMap((l) => (Array.isArray(l) ? l : [])));
  function gasAffected(prj, p, d) {
    const own = gasOfDevice(d);
    const f = securityFacts(prj, p);
    if (!f.devices.find((x) => x.id === d.id)?.proxy) return own;
    return new Set([...own, ...f.gas.filter((g) => g.devices.length).map((g) => g.id)]);
  }
  function ipCapable(prj, d) {
    const raw = d.pid ? readIndexShared(prj).find((e) => e.id === d.pid) : null;
    return ipTabVisible(d, deviceProduct(raw, d)?.product ?? null);
  }
  function appSecure(prj, d) {
    if (!d.pid || !d.appId) return false;
    const raw = readIndexShared(prj).find((e) => e.id === d.pid);
    return !!raw && !!raw.apps?.find((a) => a.id === d.appId)?.secure;
  }
  const rawCertificates = (prj) => rawCertificateList(prj).map(({ serialNumber }) => ({ serialNumber }));
  function rawCertificateList(prj, p = null) {
    try {
      const list = kids(child(child(child(child(xmlTree(prj, 'project.xml'), 'KNX'), 'Project'), 'ProjectInformation'), 'DeviceCertificates'), 'DeviceCertificate').map((e) => e.attrs);
      const gone = new Set((p ?? readProjectShared(prj)).removedCertificates ?? []);
      return certificatesOfAttrs(list).filter((c) => !gone.has(c.serialNumber));
    } catch (e) {
      if (e instanceof StoreError) throw e;
      rethrowFrozen(e);
      return [];
    }
  }
  function withCertificates(prj, p) {
    if (!Array.isArray(p.deviceCertificates) && p.imported?.kind === 'knxproj') p.deviceCertificates = rawCertificates(prj);
    return p;
  }
  function addDeviceCertificate(prj, dev, { certificate, takeOver } = {}) {
    let p = withCertificates(prj, readProject(prj));
    let d = findDevice(p, dev);
    requireSchemaFeature(p, 'secure');
    if (!appSecure(prj, d)) throw new StoreError(400, 'Die Applikation des Geräts unterstützt keine sichere Inbetriebnahme.');
    if (secureCommissioningLocked(d)) throw new StoreError(409, 'Das Gerät wurde sicher programmiert – ein Gerätezertifikat lässt sich nicht mehr hinzufügen.', { code: 'secureLocked' });
    const c = checkedCertificate(certificate);
    if (d.serialNumber && d.serialNumber !== c.serial) {
      throw new StoreError(409, 'Das Gerätezertifikat gehört zur Seriennummer {serial}, das Gerät hat {device}.', { code: 'certificateSerial' }, { serial: serialText(c.serial), device: serialText(d.serialNumber) });
    }
    const other = p.devices.find((x) => x.id !== d.id && String(x.serialNumber ?? '').toUpperCase() === c.serial);
    if (other && takeOver !== true) {
      throw new StoreError(409, 'Dieses Gerätezertifikat ist bereits {device} zugeordnet.', { code: 'certificateAssigned', device: other.id }, { device: deviceLabel(other) });
    }
    if (other && secureCommissioningLocked(other)) {
      throw new StoreError(409, 'Das Gerätezertifikat wurde für eine sichere Inbetriebnahme verwendet – es lässt sich nicht entfernen.', { code: 'secureLocked' });
    }
    if (other) {
      updateDevice(prj, other.id, { serialNumber: null });
      p = withCertificates(prj, readProject(prj));
      d = findDevice(p, dev);
    }
    if (!d.serialNumber) { d.serialNumber = c.serial; d.modified = now(); }
    const replaced = storeCertificate(prj, p, c);
    return { serialNumber: c.serial, replaced, ...(other && { tookOver: other.id }) };
  }
  function addProjectCertificate(prj, { certificate } = {}) {
    const p = withCertificates(prj, readProject(prj));
    requireSchemaFeature(p, 'secure');
    const c = checkedCertificate(certificate);
    return { serialNumber: c.serial, replaced: storeCertificate(prj, p, c) };
  }
  function checkedCertificate(certificate) {
    const c = parseCertificate(typeof certificate === 'string' ? certificate.slice(0, 200) : '');
    if (!c.ok && c.reason === 'crc') throw new StoreError(400, 'Das Gerätezertifikat ist ungültig (Prüfsumme falsch).', { code: 'certificateInvalid' });
    if (!c.ok) throw new StoreError(400, 'Das Gerätezertifikat ist ungültig (36 Zeichen A–Z und 2–7 erwartet).', { code: 'certificateInvalid' });
    return c;
  }
  function storeCertificate(prj, p, c) {
    p.deviceCertificates ??= [];
    const replaced = p.deviceCertificates.some((x) => x.serialNumber === c.serial);
    stage(p, { deviceCertificates: [{ serialNumber: c.serial, fdsk: c.fdsk }] });
    if (!replaced) p.deviceCertificates.push({ serialNumber: c.serial });
    if (p.removedCertificates) { p.removedCertificates = p.removedCertificates.filter((x) => x !== c.serial); if (!p.removedCertificates.length) delete p.removedCertificates; }
    saveProject(p);
    return replaced;
  }
  function removeDeviceCertificate(prj, serialNumber) {
    const p = withCertificates(prj, readProject(prj));
    const sn = String(serialNumber ?? '').toUpperCase();
    if (!/^[0-9A-F]{12}$/.test(sn) || !certificateList(prj).some((c) => c.serialNumber === sn)) throw new StoreError(404, 'Gerätezertifikat nicht gefunden.');
    if (p.devices.some((d) => String(d.serialNumber ?? '').toUpperCase() === sn && secureCommissioningLocked(d))) {
      throw new StoreError(409, 'Das Gerätezertifikat wurde für eine sichere Inbetriebnahme verwendet – es lässt sich nicht entfernen.', { code: 'secureLocked' });
    }
    const raw = rawCertificateList(prj).some((c) => c.serialNumber === sn);
    p.deviceCertificates = (p.deviceCertificates ?? []).filter((x) => x.serialNumber !== sn);
    if (raw) p.removedCertificates = [...new Set([...(p.removedCertificates ?? []), sn])];
    saveProject(p);
    return { serialNumber: sn };
  }
  function secureImpact(prj, dev) {
    const p = readProject(prj);
    const d = findDevice(p, dev);
    if (!appSecure(prj, d)) throw new StoreError(400, 'Die Applikation des Geräts unterstützt keine sichere Inbetriebnahme.');
    if (d.secureCommissioning !== true) return { active: false, groupAddresses: [] };
    const { devices, gas, isIp } = securityFacts(prj, p);
    const ids = plainAfterDeactivation({ deviceId: d.id, devices, gas, isIp });
    return { active: true, groupAddresses: ids.map((id) => { const f = gaOf(p.groupAddresses, id); return { id, address: f.text, name: f.node.name ?? '' }; }) };
  }

  function tunnelPasswordOf(prj, p, d, tunnel) {
    const staged = p ? securedOf(p).tunnelPasswords?.[d.id]?.[tunnel.bus] : undefined;
    if (typeof staged === 'string') return staged;
    return rawExtras(prj).get(d.ets?.id)?.busInterfaces.find((b) => b.refId === tunnel.bus)?.password ?? '';
  }
  function writeTunnelPassword(prj, d, tunnel, password, p = null) {
    const patch = { tunnelPasswords: { [d.id]: { [tunnel.bus]: password } } };
    if (p) stage(p, patch); else saveSecureXml(prj, patch);
  }
  function getTunnelPassword(prj, dev, index) {
    const p = readProject(prj);
    const d = findDevice(p, dev);
    const list = tunnelsOf(d);
    const i = /^\d{1,3}$/.test(String(index)) ? +index : -1;
    if (i < 0 || i >= list.length) throw new StoreError(404, 'Tunnel nicht gefunden.');
    requireSchemaFeature(p, 'secure');
    if (!tunnelPasswordShown({ ...d, tunnels: list }, list[i], appSecure(prj, d))) {
      throw new StoreError(409, N_('Dieser Tunnel hat kein Passwort – Secure Tunneling ist am Gerät nicht aktiv.'), { code: 'tunnelPassword' });
    }
    return { password: tunnelPasswordOf(prj, p, d, list[i]) };
  }

  const b64 = (bytes) => Buffer.from(bytes).toString('base64');
  const etsTimestamp = () => now().replace(/Z$/, '0000Z');
  function rawSecrets(prj) {
    const out = { tool: new Map(), groups: new Map() };
    try {
      const walk = (e) => {
        if (e.name === 'DeviceInstance' && e.attrs?.Id) {
          const a = child(e, 'Security')?.attrs;
          if (a?.ToolKey || a?.LoadedToolKey || a?.LoadedIPRoutingBackboneKey || a?.LoadedDeviceManagementPasswordHash || a?.LoadedDeviceAuthenticationCodeHash) out.tool.set(e.attrs.Id, { toolKey: a.ToolKey || null, loadedToolKey: a.LoadedToolKey || null, hasLoadedIp: !!(a.LoadedIPRoutingBackboneKey || a.LoadedDeviceManagementPasswordHash || a.LoadedDeviceAuthenticationCodeHash), loadedIp: { loadedIpRoutingBackboneKey: a.LoadedIPRoutingBackboneKey, loadedDeviceManagementPasswordHash: a.LoadedDeviceManagementPasswordHash, loadedDeviceAuthenticationCodeHash: a.LoadedDeviceAuthenticationCodeHash }, sequenceNumber: a.SequenceNumber ?? null });
        } else if (e.name === 'GroupAddress' && e.attrs?.Id && e.attrs.Key) out.groups.set(e.attrs.Id, e.attrs.Key);
        else if (e.name === 'Installation' && !out.installation) out.installation = { backboneKey: e.attrs?.IPRoutingBackboneKey || null, backboneSecurity: e.attrs?.IPRoutingBackboneSecurity || null, latency: e.attrs?.IPRoutingLatencyTolerance, fraction: e.attrs?.IPSyncLatencyFraction };
        for (const c of e.children ?? []) walk(c);
      };
      walk(rawTree(prj));
    } catch (e) { rethrowFrozen(e); }
    return out;
  }
  function fdskOfSerial(prj, serial) {
    if (!serial) return null;
    return rawCertificateList(prj).find((c) => c.serialNumber === serial)?.fdsk ?? null;
  }
  function layoutInput(prj, p, d, pw = currentPasswords(prj, d), { stored = false } = {}) {
    return {
      managementPassword: pw.managementPassword ?? '',
      tunnels: tunnelsOf(d).filter((t) => t.host !== true).map((t, i) => {
        const tunneling = t.bus !== undefined && t.busType === 'Tunneling';
        return { index: i + 1, address: t.address, tunneling, password: tunneling && (stored || t.hasPassword === true) ? tunnelPasswordOf(prj, p, d, t) : '' };
      }),
    };
  }
  const tunnelUserIdOf = (prj, p, d, i, pw) => tunnelUserId(layoutInput(prj, p, d, pw, { stored: true }), i + 1);
  function tunnelLoginOf(prj, p, d, i, pw) {
    const input = layoutInput(prj, p, d, pw, { stored: true });
    const user = tunnelUserId(input, i + 1);
    return user === null ? null : { user, password: ipSecureLayout(input).users[user - 1] };
  }
  function tunnelUserOfSlot(prj, dev, index) {
    const p = readProject(prj);
    return tunnelUserIdOf(prj, p, findDevice(p, dev), +index);
  }
  function ipSecureData(prj, p, d, { withSecrets = false } = {}) {
    if (d.secureCommissioning !== true || !appSecure(prj, d) || !ipCapable(prj, d)) return null;
    const inst = rawSecrets(prj).installation ?? {};
    const pw = currentPasswords(prj, d);
    const layout = ipSecureLayout(layoutInput(prj, p, d, pw));
    const backbone = backboneKeyOf(prj);
    const { latency, fraction } = ipSecureLatencyPids({ tolerance: inst.latency, fraction: inst.fraction });
    const facts = {
      routing: backboneSecureOf(prj, p), latency, fraction,
      deviceManagement: !!pw.authenticationCode || layout.users.some((x) => x !== ''), authCode: !!pw.authenticationCode, userCount: layout.users.length,
      tunnelling: layout.tunnelUsers.length > 0, tunnelUsers: layout.tunnelUsers,
      tunnellingOpen: layout.tunnelUsers.length === 0 && secureTunnelSlots(tunnelsOf(d)).length > 0,
    };
    if (!withSecrets) return { facts };
    const hash = (kind, text) => Uint8Array.from(Buffer.from(ipSecureHash(kind, text), 'base64'));
    return { facts, backbone, authCode: pw.authenticationCode ? hash('authenticationCode', pw.authenticationCode) : null, hashes: layout.users.map((x) => hash('managementPassword', x)) };
  }
  const ipSecureFacts = (prj, p, d) => ipSecureData(prj, p, d)?.facts ?? null;
  function proxyFacts(prj, p, d) {
    const none = { proxy: false, entries: [] };
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(d?.address ?? '');
    if (!m) return none;
    const f = securityFacts(prj, p);
    const me = f.devices.find((x) => x.id === d.id);
    if (!me?.proxy) return none;
    if (me.secure !== true) return { proxy: true, entries: [] };
    const segmentCoupler = m[3] !== '0';
    const secLine = segmentCoupler ? placeOf(d) : `${m[1]}.${m[2]}`;
    const primLine = segmentCoupler ? `${m[1]}.${m[2]}` : m[2] !== '0' ? `${m[1]}.0` : '0.0';
    const domains = createDomains(f.devices, f.isIp);
    const table = filterTable({ devices: p.devices, groupAddresses: p.groupAddresses, topology: p.topology, etsSchema: p.etsSchema }, { id: d.id, address: d.address, segment: d.segment, segmentCoupler: segmentCoupler || d.segmentCoupler }, { limit: 0x10000 });
    const sides = [];
    for (const e of table?.entries ?? []) {
      const fact = e.ga?.id ? f.byId.get(e.ga.id) : null;
      if (!fact || !Number.isInteger(e.ga.number)) continue;
      const prim = gaSecureOrNull(fact, primLine, f.devices, domains);
      const sec = gaSecureOrNull(fact, secLine, f.devices, domains);
      if (prim === null || sec === null) continue;
      sides.push({ ga: e.ga.number, id: fact.id, primary: prim, secondary: sec });
    }
    const byGa = new Map(sides.map((x) => [x.ga, x.id]));
    return { proxy: true, entries: proxyEntriesFromSides(sides).map((e) => ({ ...e, id: byGa.get(e.ga) })) };
  }

  function blockingProxies(prj) {
    const p = readProject(prj);
    const out = [];
    for (const d of p.devices) {
      if (!/^\d+\.\d+\.\d+$/.test(d.address ?? '') || d.secureCommissioning !== true) continue;
      const facts = proxyFacts(prj, p, d);
      if (!facts.proxy || !isolationBlocks(d.unicastBroadcastBlocking ?? 'auto', facts.entries.length)) continue;
      out.push({ id: d.id, address: d.address, ia: iaNumber(d.address), access: secureAccess(prj, d.id), known: d.secureLoaded === true, sbc: sideMedia(p, d).map((m) => OPEN_MEDIA.has(m)) });
    }
    return out;
  }

  function secureCouplerAccess(prj, devId) {
    const d = readProject(prj).devices.find((x) => x.id === devId);
    return d && d.secureCommissioning === true && d.secureLoaded === true ? { access: secureAccess(prj, devId) } : null;
  }

  const OPEN_MEDIA = new Set(['RF', 'IP', 'PL110']);
  function sideMedia(p, d) {
    const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(d.address ?? '');
    if (!m) return ['TP', 'TP'];
    const mediumOfLine = (name, segment = 0) => { const ln = findLine(p.topology, name); return (segment ? ln?.segments?.find((x) => x.number === segment)?.medium : null) ?? ln?.medium ?? 'TP'; };
    if (m[3] !== '0') return [mediumOfLine(`${m[1]}.${m[2]}`), mediumOfLine(`${m[1]}.${m[2]}`, Number(d.segment) || 0)];
    return [mediumOfLine(m[2] !== '0' ? `${m[1]}.0` : '0.0'), mediumOfLine(`${m[1]}.${m[2]}`)];
  }

  function secureAccess(prj, devId) {
    const device = () => findDevice(readProjectShared(prj), devId);
    let ipCache = null;
    const ipSecure = () => (ipCache ??= (() => { const p = readProject(prj); return ipSecureData(prj, p, findDevice(p, devId), { withSecrets: true }); })());
    const rawTool = () => { const d = device(); return d.ets?.id ? rawSecrets(prj).tool.get(d.ets.id) ?? {} : {}; };
    const keys = () => {
      const d = device();
      const raw = rawTool();
      return { fdsk: keyBytes(fdskOfSerial(prj, d.serialNumber)), toolKey: keyBytes(raw.toolKey), loaded: keyBytes(raw.loadedToolKey), writing: keyBytes(raw.toolKey) };
    };
    const sequence = () => {
      const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
      return num(rawTool().sequenceNumber);
    };
    function tables({ model, values, gas, groupObjectCount, visible }) {
      const p = readProject(prj);
      const d = findDevice(p, devId);
      const f = securityFacts(prj, p);
      const domains = createDomains(f.devices, f.isIp);
      const line = placeOf(d);
      const idOf = new Map([...gaIndex(p.groupAddresses)].map(([number, { id }]) => [number, id]));
      const fact = (num) => f.byId.get(idOf.get(num));
      const me = f.devices.find((x) => x.id === d.id);
      const { links } = linksOfDevice({ device: d, model, values, gaNumbers: gaNumberMap(p.groupAddresses), visible });
      const raw = rawSecrets(prj).groups;
      const devices = p.devices.map((x) => ({ id: x.id, address: x.address ?? null, secure: f.devices.find((y) => y.id === x.id)?.secure === true, links: x.links ?? {}, tunnels: x.tunnels ?? [] }));
      const proxyGas = proxyFacts(prj, p, d).entries.map((e) => e.ga);
      const placeByAddress = new Map(p.devices.filter((x) => x.address).map((x) => [x.address, placeOf(x)]));
      return secureTablesOfDevice({
        links, gas, groupObjectCount, proxyGas,
        secureIn: (num) => me?.secure === true && !!fact(num) && gaSecureIn(fact(num), line, f.devices, domains),
        keyOf: (num) => { const x = fact(num); return x ? (x.node.ets?.id ? raw.get(x.node.ets.id) : null) ?? null : null; },
        sendersOf: (num) => {
          const x = fact(num);
          if (!x) return [];
          const base = sendersOfProject({ devices, ga: x.id, security: x.security, exceptDevice: d.id, inDomain: (address) => gaSecureIn(x, placeByAddress.get(address) ?? lineOfAddress(address), f.devices, domains) });
          const sendIds = p.devices.filter((y) => y.address && Object.values(y.links ?? {}).some((l) => Array.isArray(l) && l[0] === x.id)).map((y) => y.id);
          const px = proxySendersOf({ ga: x, place: placeOf(d), devices: f.devices, domains, sendIds }).filter((e) => e.id !== d.id).map((e) => iaNumber(e.address));
          return [...base, ...px];
        },
      });
    }
    function persistXml(event) {
      const cur = {};
      const seq = Number(event.sequence);
      if (Number.isFinite(seq) && seq > sequence()) { cur.sequenceNumber = seq; cur.sequenceNumberTimestamp = etsTimestamp(); }
      if (event.kind === 'factory') {
        if (rawTool().loadedToolKey) cur.loadedToolKey = null;
        if (event.renewToolKey === true && rawTool().toolKey && device().secureCommissioning === true) cur.toolKey = randomKey();
        if (event.eraseCode === 2 || event.clearLoadedIp === true) {
          const ipRaw = rawTool().loadedIp ?? {};
          for (const k of ['loadedIpRoutingBackboneKey', 'loadedDeviceManagementPasswordHash', 'loadedDeviceAuthenticationCodeHash']) if (ipRaw[k]) cur[k] = null;
        }
      } else if (event.kind === 'loaded') {
        const k = keys();
        const key = event.source === 'writing' ? k.writing : event.source === 'loaded' ? k.loaded : k.toolKey;
        if (key && b64(key) !== rawTool().loadedToolKey) cur.loadedToolKey = b64(key);
      } else if (event.kind === 'ipSecure') {
        const ip = ipSecure();
        if (!ip) return;
        if (ip.facts.routing && ip.backbone) cur.loadedIpRoutingBackboneKey = b64(ip.backbone);
        if (ip.hashes?.length) cur.loadedDeviceManagementPasswordHash = b64(ip.hashes[0]);
        if (ip.authCode) cur.loadedDeviceAuthenticationCodeHash = b64(ip.authCode);
        ipCache = null;
      } else if (event.kind !== 'sequence' && event.kind !== 'writing') return;
      if (Object.keys(cur).length) saveSecureXml(prj, { deviceKeys: { [devId]: cur } });
    }
    const persist = persistXml;
    const proxyKeys = () => {
      const p = readProject(prj);
      const raw = rawSecrets(prj).groups;
      const nodes = new Map([...gaIndex(p.groupAddresses)].map(([number, { node }]) => [number, node]));
      const out = new Map();
      for (const e of proxyFacts(prj, p, findDevice(p, devId)).entries) {
        const id = nodes.get(e.ga)?.ets?.id;
        const key = id ? keyBytes(raw.get(id)) : null;
        if (key) out.set(e.ga, key);
      }
      return out;
    };
    return { keys, sequence, tables, persist, ipSecure, proxyKeys };
  }

  function groupSendTargets(prj, ga) {
    const none = { secure: false, targets: [] };
    const p = readProjectShared(prj);
    const entry = gaIndex(p.groupAddresses).get(ga);
    if (!entry) return none;
    const f = securityFacts(prj, p);
    const fact = f.byId.get(entry.id);
    if (!fact || !gaSecure({ security: fact.security, keyed: fact.keyed })) return none;
    const domains = createDomains(f.devices, f.isIp);
    const keyed = !!(entry.node.ets?.id ? rawSecrets(prj).groups.get(entry.node.ets.id) : null);
    const modelOf = associationModels(prj);
    const targets = [];
    for (const d of p.devices) {
      const ia = iaNumber(d.address);
      const me = f.devices.find((x) => x.id === d.id);
      const coms = Object.entries(d.links ?? {}).filter(([, list]) => Array.isArray(list) && list.includes(entry.id));
      if (ia === null || d.secureLoaded !== true || me?.secure !== true || !coms.length || !keyed) continue;
      if (!gaSecureIn(fact, placeOf(d), f.devices, domains)) continue;
      const access = secureAccess(prj, d.id);
      if (!access.keys().loaded) continue;
      const rank = groupSendRank(associationRows(p, entry.id, modelOf, coms.map(([com]) => ({ device: d.id, com }))));
      targets.push({ id: d.id, name: deviceLabel(d), address: d.address, ia, sender: rank === 0, rank, access });
    }
    targets.sort((a, b) => a.rank - b.rank || a.ia - b.ia);
    return { secure: true, text: gaAddressText(ga, gaStyleOf(p.groupAddresses)), targets: targets.map(({ rank: _r, ...t }) => t) };
  }

  function monitorKeys(prj) {
    const p = readProjectShared(prj);
    const groups = new Map();
    const secrets = rawSecrets(prj);
    for (const [num, { node }] of gaIndex(p.groupAddresses)) {
      const k = keyBytes(node.ets?.id ? secrets.groups.get(node.ets.id) : null);
      if (k) groups.set(num, k);
    }
    const fdsks = new Map(rawCertificateList(prj, p).map((c) => [c.serialNumber, c.fdsk ?? null]));
    const tools = new Map();
    for (const d of p.devices) {
      const ia = iaNumber(d.address);
      if (ia === null) continue;
      const t = (d.ets?.id ? secrets.tool.get(d.ets.id) : null) ?? {};
      const list = [keyBytes(t.loadedToolKey), keyBytes(t.toolKey), keyBytes(t.toolKey), keyBytes(d.serialNumber ? fdsks.get(d.serialNumber) : null)].filter(Boolean);
      if (list.length) tools.set(ia, list);
    }
    return { groups, tools };
  }

  function cloudEntries(prj) {
    const list = xmlDevices(prj).filter((d) => /^[0-9a-f]{12}$/i.test(d.serialNumber ?? '') && d.ets?.id && d.pid && cloudConnectOf(prj, d.pid, d.appId));
    if (!list.length) return [];
    const { tool } = rawSecrets(prj);
    return list.map((d) => { const s = tool.get(d.ets.id); return { d, key: keyBytes(s?.loadedToolKey) ?? keyBytes(s?.toolKey) }; }).filter((x) => x.key);
  }
  function cloudDevices(prj) {
    return cloudEntries(prj).map(({ d }) => ({ key: cloudKey(d.serialNumber), serial: d.serialNumber.toUpperCase(), name: deviceName(d), individualAddress: d.address ?? null }));
  }
  function deviceSerials(prj) {
    return new Set(xmlDevices(prj).map((d) => String(d.serialNumber ?? '').toUpperCase()).filter((s) => /^[0-9A-F]{12}$/.test(s) && !/^0+$/.test(s)));
  }
  function cloudTunnelAccess(prj, serial) {
    const info = projectInfos().find((p) => p.id === prj);
    const e = info && cachedAccess(info)?.find((x) => x.serial === serial && x.tunnel);
    return e ? { ...e.tunnel } : null;
  }
  const cloudToolKey = (prj, serial) => cloudEntries(prj).find(({ d }) => d.serialNumber.toUpperCase() === serial)?.key ?? null;

  function certificateList(prj) {
    const p = readProjectShared(prj);
    const map = new Map();
    for (const c of rawCertificateList(prj, p)) map.set(c.serialNumber, c.fdsk ?? null);
    for (const c of p.deviceCertificates ?? []) if (!map.has(c.serialNumber)) map.set(c.serialNumber, null);
    return [...map].sort(([a], [b]) => (a < b ? -1 : 1)).map(([serialNumber, fdsk]) => ({
      serialNumber, fdsk,
      devices: p.devices.filter((d) => String(d.serialNumber ?? '').toUpperCase() === serialNumber).map((d) => ({ id: d.id, address: d.address ?? '', name: d.name ?? '' })),
    }));
  }
  function importKeyring(prj, k) {
    const snapshot = snapshotRawFiles(prj);
    try { return importKeyringSteps(prj, k); } catch (e) {
      try { rollbackRawFiles(prj, snapshot); } catch (e2) { console.warn(`Schlüsselbund-Import: Rückbau nach einem Fehler gescheitert (${e2?.message ?? e2}).`); }
      throw e;
    }
  }
  function importKeyringSteps(prj, k) {
    const p = withCertificates(prj, readProject(prj));
    const keyedBefore = new Set();
    walkGa(p.groupAddresses, (n, level) => { if (level === 'ga' && n.keyed === true) keyedBefore.add(n.id); });
    const applied = { certificates: 0, backbone: 0, toolKeys: 0, groupKeys: 0, passwords: 0, tunnelPasswords: 0 };
    const conflicts = [];
    const skipped = [];
    const conflict = (kind, target) => conflicts.push({ kind, target });
    const skip = (kind, target) => skipped.push({ kind, target });
    const deviceOf = (ia) => p.devices.find((d) => d.address === ia);
    const label = (d) => `${d.address ?? ''} ${d.name ?? ''}`.trim();
    if (k.backbone?.key) {
      const cur = backboneKeyOf(prj);
      if (!cur) {
        saveSecureXml(prj, { installationKeys: { backboneKey: k.backbone.key } });
        applied.backbone++;
      }
      else if (Buffer.from(cur).toString('base64') !== k.backbone.key) conflict('backbone', '');
    }
    const have = new Map(certificateList(prj).map((c) => [c.serialNumber, c.fdsk]));
    const fresh = [];
    for (const d of k.devices) {
      if (!d.serialNumber || !d.fdsk) continue;
      if (have.get(d.serialNumber) && have.get(d.serialNumber) !== d.fdsk) conflict('certificate', serialText(d.serialNumber));
      else if (!have.get(d.serialNumber)) { have.set(d.serialNumber, d.fdsk); fresh.push({ serialNumber: d.serialNumber, fdsk: d.fdsk }); }
    }
    if (fresh.length) {
      try {
        requireSchemaFeature(p, 'secure');
        const q = readProject(prj);
        q.deviceCertificates ??= [];
        for (const f of fresh) if (!q.deviceCertificates.some((x) => x.serialNumber === f.serialNumber)) q.deviceCertificates.push({ serialNumber: f.serialNumber });
        stage(q, { deviceCertificates: fresh });
        saveProject(q, { touch: false });
        applied.certificates += fresh.length;
      } catch (e) { if (!(e instanceof StoreError)) throw e; for (const f of fresh) skip('certificate', serialText(f.serialNumber)); }
    }
    const activated = new Set();
    const fillPasswords = (d, want) => {
      const cur = currentPasswords(prj, d);
      const patch = {};
      for (const name of ['managementPassword', 'authenticationCode']) {
        if (!want[name]) continue;
        if (!cur[name] || (activated.has(d.id) && cur[name] !== want[name])) patch[name] = want[name];
        else if (cur[name] !== want[name]) conflict(name, label(d));
      }
      if (!Object.keys(patch).length) return;
      try { updateDevice(prj, d.id, { ipSecurity: patch }); applied.passwords += Object.keys(patch).length; } catch (e) { if (!(e instanceof StoreError)) throw e; skip('password', label(d)); }
    };
    const toolKeyOf = (d) => (d.ets?.id ? rawSecrets(prj).tool.get(d.ets.id)?.toolKey : null) || null;
    for (const e of k.devices) {
      if (!e.individualAddress || (!e.toolKey && !e.managementPassword && !e.authentication)) continue;
      let d = deviceOf(e.individualAddress);
      if (!d) { skip('device', e.individualAddress); continue; }
      if (d.secureCommissioning !== true) {
        if (!e.toolKey || !appSecure(prj, d)) { skip('device', label(d)); continue; }
        try { updateDevice(prj, d.id, { secureCommissioning: true }); } catch (err) { if (!(err instanceof StoreError)) throw err; skip('device', label(d)); continue; }
        activated.add(d.id);
        d = readProject(prj).devices.find((x) => x.id === d.id);
        saveSecureXml(prj, { deviceKeys: { [d.id]: { toolKey: e.toolKey } } });
        applied.toolKeys++;
        fillPasswords(d, { managementPassword: e.managementPassword, authenticationCode: e.authentication });
        continue;
      }
      if (e.toolKey) {
        const cur = toolKeyOf(d);
        if (!cur) {
          saveSecureXml(prj, { deviceKeys: { [d.id]: { toolKey: e.toolKey } } });
          applied.toolKeys++;
        }
        else if (cur !== e.toolKey) conflict('toolKey', label(d));
      }
      fillPasswords(d, { managementPassword: e.managementPassword, authenticationCode: e.authentication });
    }
    if (k.groups.length) {
      const g = readProject(prj).groupAddresses;
      const index = gaIndex(g);
      const raw = rawSecrets(prj).groups;
      const added = {};
      for (const x of k.groups) {
        if (!x.key) continue;
        const hit = index.get(x.address);
        const text = gaAddressText(x.address, gaStyleOf(g));
        if (!hit || hit.node.keyed !== true) { skip('groupKey', text); continue; }
        const cur = (hit.node.ets?.id ? raw.get(hit.node.ets.id) : null) ?? null;
        if (!cur || (cur !== x.key && !keyedBefore.has(hit.id))) { added[hit.id] = x.key; applied.groupKeys++; }
        else if (cur !== x.key) conflict('groupKey', text);
      }
      if (Object.keys(added).length) saveSecureXml(prj, { groupKeys: added });
    }
    const q = readProject(prj);
    for (const i of k.interfaces) {
      const host = i.host ? q.devices.find((d) => d.address === i.host) : null;
      const tunnels = host ? tunnelsOf(host) : [];
      const line = host ? /^(\d+\.\d+)\.\d+$/.exec(host.address ?? '')?.[1] : null;
      const slot = tunnels.findIndex((s) => line && Number.isInteger(s.address) && `${line}.${s.address}` === i.individualAddress);
      if (!host || slot < 0) { skip('tunnel', i.individualAddress); continue; }
      if (i.authentication && host.secureCommissioning === true) fillPasswords(host, { authenticationCode: i.authentication });
      if (!i.password) continue;
      if (!tunnelPasswordShown({ ...host, tunnels }, tunnels[slot], appSecure(prj, host))) { skip('tunnel', i.individualAddress); continue; }
      const cur = tunnelPasswordOf(prj, q, host, tunnels[slot]);
      if (!cur || (activated.has(host.id) && cur !== i.password)) {
        try { updateDeviceTunnel(prj, host.id, slot, { password: i.password }); applied.tunnelPasswords++; } catch (e) { if (!(e instanceof StoreError)) throw e; skip('tunnel', i.individualAddress); }
      } else if (cur !== i.password) conflict('tunnelPassword', i.individualAddress);
    }
    return { applied, conflicts, skipped };
  }

  return { cloudDevices, deviceSerials, cloudToolKey, cloudTunnelAccess, proxyCandidate, monitorKeys, certificateList, addProjectCertificate, removeDeviceCertificate, importKeyring, ipSecureFacts, proxyFacts, blockingProxies, secureCouplerAccess, groupSendTargets, secureAccess, interfaceAccessOfAsync, warmInterfaceAccess, autoGroupKeys, gasOfDevice, gasAffected, setBackboneKey, renewBackboneKey, applyBackboneSecurity, backboneAfterDeviceSecurity, backboneModeOf, addDeviceCertificate, appSecure, currentPasswords, getDevicePasswords, ipCapable, writePasswordOverrides, getTunnelPassword, tunnelUserOfSlot, secureImpact, tunnelPasswordOf, withCertificates, writeTunnelPassword, backboneKeyOf, backboneSecureOf };
}
