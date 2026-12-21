import { ETS5_SCHEMA } from '../knx-convert/src/schema.js';
import { backboneSecurityToEts } from './backbone-security.js';
import { latencyMsFromEts, syncFractionFromEts } from './backbone-latency.js';
import { SECURITY_PASSWORD_ATTRS, IP_SECURITY_KEYS, IP_SECURITY_ATTRS, ipSecureHash } from './device-security.js';
import { ipConfigAttrs, isIPv4, IP_MULTICAST_DEFAULT } from './ip-config.js';
import { secureCommissioningOf } from './knxproj-read.js';
import { blockingToEts } from './knxproj-rules.js';
import { tunnelAttrs, writeComment } from './knxproj-write-helpers.js';
import { setOrdered } from './knxproj-write-maps.js';
import { tunnelOfBus, tunnelsOfAttrs, TUNNEL_COMMENT_SIZE } from './tunnels.js';
import { el } from './xml-write.js';
import { child, kids } from './xml.js';

const IP_ATTRS = ['Assign', 'IPAddress', 'SubnetMask', 'DefaultGateway', 'MACAddress'];
export function writeIpConfig(ctx, dEl, cfg) {
  const { insertChild, detach } = ctx;
  const want = ipConfigAttrs(cfg);
  const cur = child(dEl, 'IPConfig');
  const norm = (a) => ({ Assign: a?.Assign === 'Fixed' ? 'Fixed' : 'Auto', IPAddress: a?.IPAddress ?? '', SubnetMask: a?.SubnetMask ?? '', DefaultGateway: a?.DefaultGateway ?? '' });
  if (JSON.stringify(norm(want)) === JSON.stringify(norm(cur?.attrs))) return false;
  const attrs = { ...want };
  const mac = cur?.attrs.MACAddress ?? want.MACAddress;
  if (mac) attrs.MACAddress = mac;
  const rest = Object.fromEntries(Object.entries(cur?.attrs ?? {}).filter(([k]) => !IP_ATTRS.includes(k)));
  const next = Object.fromEntries([...IP_ATTRS.filter((k) => attrs[k] !== undefined).map((k) => [k, attrs[k]]), ...Object.entries(rest)]);
  if (!Object.keys(next).length && !cur?.children.length) { if (cur) detach(cur); return true; }
  if (cur) cur.attrs = next; else insertChild(dEl, el('IPConfig', next));
  return true;
}
const STORED_SECURITY_ATTRS = [['loadedToolKey', 'LoadedToolKey'], ['loadedIpRoutingBackboneKey', 'LoadedIPRoutingBackboneKey'], ['loadedDeviceManagementPasswordHash', 'LoadedDeviceManagementPasswordHash'],
  ['loadedDeviceAuthenticationCodeHash', 'LoadedDeviceAuthenticationCodeHash'], ['sequenceNumber', 'SequenceNumber'], ['sequenceNumberTimestamp', 'SequenceNumberTimestamp']];
const LOADED_IP_KEYS = new Set(['loadedIpRoutingBackboneKey', 'loadedDeviceManagementPasswordHash', 'loadedDeviceAuthenticationCodeHash']);
export function writeSecurity(ctx, dEl, dev, bd = null) {
  const { project, toolKey, caps, insertChild, detach, skipSecure } = ctx;
  const cur = child(dEl, 'Security');
  if (!caps.secure) { if (dev.secureCommissioning === true && !secureCommissioningOf(cur?.attrs)) skipSecure(dEl); return false; }
  if (dev.secureCommissioning === true) {
    const stored = project.deviceKeys?.[dev.id];
    let changed = false;
    if (stored?.loadedToolKey === null && cur?.attrs.LoadedToolKey) {
      if (!cur.attrs.ToolKey) setOrdered(cur, 'ToolKey', stored.toolKey || cur.attrs.LoadedToolKey);
      delete cur.attrs.LoadedToolKey;
    }
    if (!secureCommissioningOf(cur?.attrs)) {
      const key = stored?.toolKey || toolKey(dev);
      if (cur) setOrdered(cur, 'ToolKey', key); else insertChild(dEl, el('Security', { ToolKey: key }));
      changed = true;
    } else if (stored?.toolKey && cur.attrs.ToolKey !== stored.toolKey && (!cur.attrs.LoadedToolKey || !cur.attrs.ToolKey)) {
      setOrdered(cur, 'ToolKey', stored.toolKey);
      changed = true;
    }
    const sec = child(dEl, 'Security');
    if (caps.subnetIsolation && sec && blockingToEts(dev.unicastBroadcastBlocking) !== blockingToEts(bd?.unicastBroadcastBlocking)) {
      const want = blockingToEts(dev.unicastBroadcastBlocking);
      if (want !== (sec.attrs.UnicastBroadcastBlocking ?? 'Auto')) { setOrdered(sec, 'UnicastBroadcastBlocking', want === 'Auto' ? null : want); changed = true; }
    }
    for (const [k, attr] of STORED_SECURITY_ATTRS) {
      if (stored?.[k] === null && LOADED_IP_KEYS.has(k)) { delete sec.attrs[attr]; continue; }
      if (stored?.[k] === undefined || stored[k] === null || String(stored[k]) === sec.attrs[attr] || (!caps.secureHashes && /Hash$/.test(attr))) continue;
      setOrdered(sec, attr, attr === 'SequenceNumberTimestamp' ? String(stored[k]).replace(/\.(\d{1,6})Z$/, (_, f) => `.${f.padEnd(7, '0')}Z`) : String(stored[k]));
    }
    return changed;
  }
  const storedOff = project.deviceKeys?.[dev.id];
  const dropIp = cur && storedOff ? [...LOADED_IP_KEYS].filter((k) => storedOff[k] === null && cur.attrs[STORED_SECURITY_ATTRS.find((x) => x[0] === k)[1]] !== undefined) : [];
  if (dev.secureCommissioning !== true && cur && ((storedOff?.loadedToolKey === null && cur.attrs.LoadedToolKey) || dropIp.length)) {
    delete cur.attrs.LoadedToolKey;
    for (const k of dropIp) delete cur.attrs[STORED_SECURITY_ATTRS.find((x) => x[0] === k)[1]];
    if (!cur.attrs.ToolKey && !Object.keys(cur.attrs).length && !cur.children.length) detach(cur);
  }
  if (dev.secureCommissioning !== false || !cur?.attrs.ToolKey) return false;
  for (const k of ['ToolKey', ...SECURITY_PASSWORD_ATTRS]) delete cur.attrs[k];
  if (!Object.keys(cur.attrs).length && !cur.children.length) detach(cur);
  return true;
}
export function writeRetransmitter(ctx, dEl, dev, bd = null) {
  if (!ctx.caps.rfRetransmitter || dev.rfRetransmitter === undefined) return false;
  const want = dev.rfRetransmitter === true;
  if (want === (bd?.rfRetransmitter === true)) return false;
  setOrdered(dEl, 'IsRFRetransmitter', want ? 'true' : null);
  return true;
}
export function writeFastAckSlots(ctx, dEl, dev, bd = null) {
  if (ctx.caps.schema < ETS5_SCHEMA) return false;
  const now = new Map((dev.rfFastAckSlots ?? []).map((s) => [s.ga, s.number]));
  const was = new Map((bd?.rfFastAckSlots ?? []).map((s) => [s.ga, s.number]));
  if (dev.rfFastAckSlots === undefined && !was.size) return false;
  let any = false;
  const holder = () => child(dEl, 'RfFastAckSlots');
  const slotOf = (ga) => { const id = ctx.gaElId.get(ga); return id ? kids(holder(), 'Slot').find((x) => x.attrs.GroupAddressRefId === id || x.attrs.GroupAddressRefId === ctx.rel(id)) : undefined; };
  for (const [ga] of was) {
    if (now.has(ga)) continue;
    const e = holder() ? slotOf(ga) : undefined;
    if (e) { holder().children = holder().children.filter((c) => c !== e); any = true; }
  }
  for (const [ga, number] of now) {
    if (was.get(ga) === number) continue;
    const id = ctx.gaElId.get(ga);
    if (!id) continue;
    const e = holder() ? slotOf(ga) : undefined;
    if (e) { if (e.attrs.Number !== String(number)) { e.attrs.Number = String(number); any = true; } continue; }
    ctx.insertChild(ctx.ensureChild(dEl, 'RfFastAckSlots'), el('Slot', { GroupAddressRefId: id, Number: String(number) }));
    any = true;
  }
  const h = holder();
  if (h && !h.children.length && any) ctx.detach(h);
  return any;
}
export function writeBackbone(ctx) {
  const { project, inst, caps } = ctx;
  const mc = project.ipMulticast;
  if (isIPv4(mc) && mc !== (inst.attrs.IPRoutingMulticastAddress ?? IP_MULTICAST_DEFAULT)) setOrdered(inst, 'IPRoutingMulticastAddress', mc === IP_MULTICAST_DEFAULT ? null : mc);
  if (caps.routingLatency) {
    const tol = latencyMsFromEts(project.routingLatency);
    if (tol !== null && tol !== latencyMsFromEts(inst.attrs.IPRoutingLatencyTolerance)) setOrdered(inst, 'IPRoutingLatencyTolerance', tol === 0 ? null : String(tol));
    const frac = syncFractionFromEts(project.syncLatencyFraction);
    if (frac !== null && frac !== syncFractionFromEts(inst.attrs.IPSyncLatencyFraction)) setOrdered(inst, 'IPSyncLatencyFraction', String(frac));
  }
  if (!caps.secure) return;
  const keys = project.installationKeys ?? {};
  if (keys.backboneKeyRemoved === true) delete inst.attrs.IPRoutingBackboneKey;
  else if (keys.backboneKey && keys.backboneKey !== inst.attrs.IPRoutingBackboneKey) setOrdered(inst, 'IPRoutingBackboneKey', keys.backboneKey);
  const want = backboneSecurityToEts(project.backboneSecurity);
  if (want && want !== (inst.attrs.IPRoutingBackboneSecurity ?? 'Auto')) setOrdered(inst, 'IPRoutingBackboneSecurity', want === 'Auto' ? null : want);
}
export function writePasswords(ctx, dEl, dev) {
  const { project, caps, insertChild, detach, skipSecure } = ctx;
  const o = project.devicePasswords?.[dev.id];
  if (!o || typeof o !== 'object' || dev.secureCommissioning === false) return false;
  if (skipSecure(dEl)) return false;
  let cur = child(dEl, 'Security');
  let any = false;
  for (const k of IP_SECURITY_KEYS) {
    if (!(k in o)) continue;
    const [plain, hash] = IP_SECURITY_ATTRS[k];
    const want = typeof o[k] === 'string' && o[k] !== '' ? o[k] : undefined;
    if (want === (cur?.attrs[plain] || undefined)) continue;
    if (want === undefined) { delete cur.attrs[plain]; delete cur.attrs[hash]; any = true; continue; }
    if (!cur) cur = insertChild(dEl, el('Security', {}));
    setOrdered(cur, plain, want);
    if (caps.secureHashes) setOrdered(cur, hash, ipSecureHash(k, want));
    any = true;
  }
  if (cur && !Object.keys(cur.attrs).length && !cur.children.length) detach(cur);
  return any;
}
export function writeTunnels(ctx, dEl, tunnels, secrets = {}, { appChanged = false } = {}) {
  const { B, passwordHash, caps, full, insertChild, detach, ensureChild, skipSecure, gaElId } = ctx;
  let box = child(dEl, 'AdditionalAddresses');
  const real = tunnels.filter((x) => x?.host !== true);
  const els = (box?.children ?? []).filter((c) => c.name === 'Address');
  const elOf = new Map();
  let any = false;
  const addBox = () => (box ??= insertChild(dEl, el('AdditionalAddresses', {})));
  if (!caps.tunnelAddressOptional) {
    const want = real.map((x, i) => (Number.isInteger(x?.address) ? i : -1)).filter((i) => i >= 0);
    const fileHas = (i) => i < els.length && tunnelsOfAttrs([els[i].attrs])[0].address !== undefined;
    if (els.length <= real.length && real.every((x, i) => Number.isInteger(x?.address) === fileHas(i))) els.forEach((e, i) => elOf.set(i, e));
    else {
      const next = want.map((i) => els[i] ?? el('Address', {}));
      for (const e of els) detach(e);
      if (next.length) { addBox(); for (const e of next) insertChild(box, e); } else if (box) detach(box);
      want.forEach((i, j) => elOf.set(i, next[j]));
      any = true;
    }
  } else {
    if (appChanged && els.length > real.length) {
      for (const e of els.splice(real.length)) detach(e);
      if (!els.length && !box.children.length) detach(box);
      any = true;
    }
    const carries = real.some((x, i) => i >= els.length && Object.keys(tunnelAttrs(x)).length > 0);
    if (carries) { addBox(); while (els.length < real.length) els.push(insertChild(box, el('Address', {}))); any = true; }
    real.forEach((x, i) => { if (els[i]) elOf.set(i, els[i]); });
  }
  const biEls = new Map(kids(child(dEl, 'BusInterfaces'), 'BusInterface').map((e) => [e.attrs.RefId, e]));
  const busOf = (x) => (caps.busInterfaces ? x.bus : undefined);
  const baseOf = (x, e) => (busOf(x) !== undefined ? tunnelOfBus(e?.attrs, biEls.get(x.bus)?.attrs, { id: x.bus, accessType: x.busType }) : tunnelsOfAttrs([e?.attrs ?? {}])[0]);
  const busEl = (ref) => {
    let bi = biEls.get(ref);
    if (!bi) { bi = el('BusInterface', { RefId: ref }); insertChild(ensureChild(dEl, 'BusInterfaces'), bi); biEls.set(ref, bi); }
    return bi;
  };
  const same = (a, b) => ['address', 'name', 'description', 'comment', 'hasPassword'].every((k) => (a?.[k] ?? null) === (b?.[k] ?? null));
  const newPassword = (x) => { const w = busOf(x) !== undefined && x.hasPassword === true ? secrets?.[x.bus] : undefined; return typeof w === 'string' && w !== (biEls.get(x.bus)?.attrs.Password ?? '') ? w : undefined; };
  const syncConnectors = (x) => {
    if (busOf(x) === undefined) return false;
    const want = [...new Set((x.groups ?? []).map((g) => gaElId.get(g)).filter(Boolean))];
    const cs0 = biEls.get(x.bus) ? child(biEls.get(x.bus), 'Connectors') : undefined;
    const have = cs0 ? kids(cs0, 'Connector') : [];
    const haveIds = new Set(have.map((c) => full(c.attrs.GroupAddressRefId ?? '')));
    const drop = have.filter((c) => { const id = full(c.attrs.GroupAddressRefId ?? ''); return B.mapped.has(id) && !want.includes(id); });
    const add = want.filter((id) => !haveIds.has(id));
    if (!drop.length && !add.length) return false;
    const cs = cs0 ?? ensureChild(busEl(x.bus), 'Connectors');
    cs.children = cs.children.filter((c) => !drop.includes(c));
    for (const id of add) insertChild(cs, el('Connector', { GroupAddressRefId: id }));
    if (!cs.children.length) detach(cs);
    return true;
  };
  tunnels.forEach((x, i) => {
    if (syncConnectors(x)) any = true;
    const host = x.host === true;
    const e = host ? undefined : elOf.get(i);
    if (host ? busOf(x) === undefined : !e && busOf(x) === undefined) return;
    if (same(x, baseOf(x, e)) && newPassword(x) === undefined) return;
    const hasBus = busOf(x) !== undefined;
    const want = tunnelAttrs(x);
    for (const k of host || !e ? [] : hasBus ? ['Address'] : ['Address', 'Name', 'Description']) {
      if ((want[k] ?? '') === (e.attrs[k] ?? '')) continue;
      setOrdered(e, k, want[k]);
      any = true;
    }
    if (!hasBus) { if (writeComment(e, 'Comment', x.comment, TUNNEL_COMMENT_SIZE, setOrdered)) any = true; return; }
    const cur = baseOf(x, e);
    const pw = newPassword(x);
    if (pw === undefined && !['name', 'description', 'comment', 'hasPassword'].some((k) => (x[k] ?? null) !== (cur[k] ?? null))) return;
    const bi = busEl(x.bus);
    for (const k of ['Name', 'Description']) {
      if ((want[k] ?? '') === (bi.attrs[k] ?? '')) continue;
      setOrdered(bi, k, want[k]);
      any = true;
    }
    if (writeComment(bi, 'Comment', x.comment, TUNNEL_COMMENT_SIZE, setOrdered)) any = true;
    if (pw !== undefined && skipSecure(dEl)) { }
    else if (pw !== undefined) {
      if (caps.secureHashes && typeof passwordHash !== 'function') throw new Error('writeKnxprojXml: passwordHash fehlt (Tunnel-Passwort geändert)');
      setOrdered(bi, 'Password', pw);
      if (caps.secureHashes) setOrdered(bi, 'PasswordHash', passwordHash(pw));
      any = true;
    }
    else if (x.hasPassword !== true && cur.hasPassword === true && caps.secure) {
      for (const k of ['Password', 'PasswordHash']) if (bi.attrs[k] !== undefined) { delete bi.attrs[k]; any = true; }
    }
  });
  return any;
}
