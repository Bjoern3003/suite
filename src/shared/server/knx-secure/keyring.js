import crypto from 'node:crypto';
import { parseXml, child, kids } from '../../core/xml.js';
import { devicePrefixOf, fullGaId } from '../../core/knxproj-rules.js';

export const KEYRING_NS = 'http://knx.org/xml/keyring/1';
export const KEYRING_SALT = '1.keyring.ets.knx.org';
export const KEYRING_ROUNDS = 65536;
export const KEYRING_PASSWORD_MAX = 23;
export const KEYRING_FILE_PASSWORD_MAX = 1024;
export const BACKBONE_MULTICAST = '224.0.23.12';

export const keyringPasswordHash = (password) => crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), Buffer.from(KEYRING_SALT, 'utf8'), KEYRING_ROUNDS, 16, 'sha256');
export const createdHash = (created) => crypto.createHash('sha256').update(Buffer.from(created, 'ascii')).digest().subarray(0, 16);

const aes = (mode, data, key, iv) => {
  const c = (mode === 'enc' ? crypto.createCipheriv : crypto.createDecipheriv)('aes-128-cbc', key, iv);
  c.setAutoPadding(false);
  return Buffer.concat([c.update(data), c.final()]);
};
export const encryptKeyring = (data, key, iv) => aes('enc', data, key, iv);
export const decryptKeyring = (data, key, iv) => aes('dec', data, key, iv);

export function passwordBlock(text, random = crypto.randomBytes) {
  if (!/^[\x20-\x7E]{0,23}$/.test(text)) throw new RangeError('Passwort: höchstens 23 druckbare ASCII-Zeichen');
  const out = Buffer.alloc(32);
  random(8).copy(out, 0);
  Buffer.from(text, 'latin1').copy(out, 8);
  out.fill(24 - text.length, 8 + text.length);
  return out;
}
export const passwordOfBlock = (block) => block.subarray(8, 8 + 24 - block[block.length - 1]).toString('latin1');

export function keyringSignature(root, pwdHash) {
  const w7 = (n) => { const o = []; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; o.push(b); } while (n); return Buffer.from(o); };
  const ws = (s) => { const b = Buffer.from(s, 'utf8'); return Buffer.concat([w7(b.length), b]); };
  const out = [];
  const walk = (e) => {
    out.push(Buffer.from([1]), ws(e.name));
    for (const [n, v] of e.attrs.filter(([n]) => n !== 'Signature' && n !== 'xmlns').sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) out.push(ws(n), ws(v));
    for (const c of e.children ?? []) walk(c);
    out.push(Buffer.from([2]));
  };
  walk(root);
  out.push(ws(pwdHash.toString('base64')));
  return crypto.createHash('sha256').update(Buffer.concat(out)).digest().subarray(0, 16).toString('base64');
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const line = (depth, e) => {
  const at = e.attrs.map(([n, v]) => ` ${n}="${esc(v)}"`).join('');
  if (!e.children?.length) return `${'  '.repeat(depth)}<${e.name}${at} />`;
  return [`${'  '.repeat(depth)}<${e.name}${at}>`, ...e.children.map((c) => line(depth + 1, c)), `${'  '.repeat(depth)}</${e.name}>`].join('\r\n');
};

export function buildKeyring(data, { password, created = new Date().toISOString().replace(/\.\d+Z$/, ''), random = crypto.randomBytes, passwordHash = keyringPasswordHash } = {}) {
  const key = passwordHash(password);
  const iv = createdHash(created);
  const enc = (b) => encryptKeyring(b, key, iv).toString('base64');
  const backbone = data.backbone ? [{ name: 'Backbone', attrs: [['MulticastAddress', data.backbone.multicast ?? BACKBONE_MULTICAST], ...(data.backbone.latency !== undefined ? [['Latency', String(data.backbone.latency)]] : []),
    ...(data.backbone.key ? [['Key', enc(Buffer.from(data.backbone.key, 'base64'))]] : [])], children: [] }] : [];
  const interfaces = (data.interfaces ?? []).map((i) => ({
    name: 'Interface',
    attrs: [['IndividualAddress', i.individualAddress], ['Type', i.type], ...(i.host ? [['Host', i.host]] : []), ...(i.userId !== undefined ? [['UserID', String(i.userId)]] : []),
      ...(i.password ? [['Password', enc(passwordBlock(i.password, random))]] : []), ...(i.authentication ? [['Authentication', enc(passwordBlock(i.authentication, random))]] : [])],
    children: (i.groups ?? []).map((g) => ({ name: 'Group', attrs: [['Address', String(g.address)], ...(g.senders?.length ? [['Senders', g.senders.join(' ')]] : [])], children: [] })),
  }));
  const groups = data.groups?.length ? [{ name: 'GroupAddresses', attrs: [], children: data.groups.map((g) => ({ name: 'Group', attrs: [['Address', String(g.address)], ['Key', enc(Buffer.from(g.key, 'base64'))]], children: [] })) }] : [];
  const devices = data.devices?.length ? [{ name: 'Devices', attrs: [], children: data.devices.map((d) => ({ name: 'Device', attrs: [
    ...(d.individualAddress ? [['IndividualAddress', d.individualAddress]] : []),
    ...(d.toolKey ? [['ToolKey', enc(Buffer.from(d.toolKey, 'base64'))]] : []),
    ...(d.managementPassword ? [['ManagementPassword', enc(passwordBlock(d.managementPassword, random))]] : []), ...(d.authentication ? [['Authentication', enc(passwordBlock(d.authentication, random))]] : []),
    ...(d.sequenceNumber !== undefined ? [['SequenceNumber', String(d.sequenceNumber)]] : []), ...(d.fdsk ? [['FDSK', enc(Buffer.from(d.fdsk, 'base64'))]] : []),
    ...(d.serialNumber ? [['SerialNumber', d.serialNumber]] : [])], children: [] })) }] : [];
  const root = { name: 'Keyring', attrs: [['Project', data.project], ['CreatedBy', data.createdBy], ['Created', created]], children: [...backbone, ...interfaces, ...groups, ...devices] };
  const signature = keyringSignature(root, key);
  const withSig = { ...root, attrs: [...root.attrs, ['Signature', signature], ['xmlns', KEYRING_NS]] };
  return Buffer.from(`﻿<?xml version="1.0" encoding="utf-8"?>\r\n${line(0, withSig)}`, 'utf8');
}

const addr = (area, line, n) => `${area}.${line}.${n}`;
const byAddress = (a, b) => a.split('.').reduce((n, x) => n * 256 + Number(x), 0) - b.split('.').reduce((n, x) => n * 256 + Number(x), 0);

export function tunnelKeyringData(installationXml, { target, owners, canSend = () => true }) {
  const root = parseXml(installationXml);
  const devices = [];
  const walk = (e, area, line) => {
    if (e.name === 'Area') { for (const c of e.children) walk(c, e.attrs.Address, null); return; }
    if (e.name === 'Line') { for (const c of e.children) walk(c, area, e.attrs.Address); return; }
    if (e.name === 'DeviceInstance') { devices.push({ el: e, ia: area !== null && line !== null && e.attrs.Address !== undefined ? addr(area, line, e.attrs.Address) : null }); return; }
    for (const c of e.children) walk(c, area, line);
  };
  walk(root, null, null);
  const host = devices.find((d) => d.el.attrs.Id === target.etsId);
  if (!host || host.ia === null) return { error: 'noHost' };
  const gaEls = new Map();
  const collect = (e) => { if (e.name === 'GroupAddress' && e.attrs.Id) gaEls.set(e.attrs.Id, e); for (const c of e.children) collect(c); };
  collect(root);
  const prefix = devicePrefixOf(host.el.attrs.Id);
  const full = (id) => fullGaId(id, prefix);
  const busOf = (etsId, ref) => kids(child(devices.find((d) => d.el.attrs.Id === etsId)?.el ?? { children: [] }, 'BusInterfaces'), 'BusInterface').find((b) => b.attrs.RefId === ref);
  const connectorsOf = (bi) => (bi ? kids(child(bi, 'Connectors'), 'Connector').map((c) => full(c.attrs.GroupAddressRefId)) : []);
  const mine = busOf(target.etsId, target.bus);
  const secure = [...new Set(connectorsOf(mine))].map((id) => gaEls.get(id)).filter((g) => g?.attrs.Key && g.attrs.Address !== undefined).sort((a, b) => Number(a.attrs.Address) - Number(b.attrs.Address));
  const senders = new Map(secure.map((g) => [g.attrs.Id, new Set()]));
  for (const d of devices) {
    if (d.ia === null) continue;
    for (const c of kids(child(d.el, 'ComObjectInstanceRefs'), 'ComObjectInstanceRef')) {
      const links = [...(c.attrs.Links ?? '').split(/\s+/).filter(Boolean), ...['Send', 'Receive'].flatMap((n) => kids(child(c, 'Connectors'), n).map((x) => x.attrs.GroupAddressRefId))];
      if (!canSend(d.el.attrs.Id, c.attrs)) continue;
      for (const l of links) senders.get(full(l))?.add(d.ia);
    }
  }
  for (const o of owners) {
    if (o.etsId === target.etsId && o.bus === target.bus) continue;
    for (const id of connectorsOf(busOf(o.etsId, o.bus))) senders.get(id)?.add(o.ia);
  }
  const secureDevices = devices.filter((d) => d !== host && d.ia !== null && d.el.attrs.Id && child(d.el, 'Security')?.attrs.ToolKey).sort((a, b) => byAddress(a.ia, b.ia));
  return {
    interfaces: [{
      individualAddress: target.ia, type: 'Tunneling', host: host.ia, userId: target.userId ?? target.index + 2,
      ...(mine?.attrs.Password && { password: mine.attrs.Password }), ...(child(host.el, 'Security')?.attrs.DeviceAuthenticationCode && { authentication: child(host.el, 'Security').attrs.DeviceAuthenticationCode }),
      groups: secure.map((g) => ({ address: Number(g.attrs.Address), senders: [...senders.get(g.attrs.Id)].filter((s) => s !== target.ia).sort(byAddress) })),
    }],
    groups: secure.map((g) => ({ address: Number(g.attrs.Address), key: g.attrs.Key })),
    devices: secureDevices.map((d) => ({ individualAddress: d.ia, ...(child(d.el, 'Security').attrs.SequenceNumber !== undefined && { sequenceNumber: child(d.el, 'Security').attrs.SequenceNumber }) })),
  };
}

export class KeyringReadError extends Error {
  constructor(code) { super(code); this.name = 'KeyringReadError'; this.code = code; }
}
function readPasswordBlock(block) {
  if (block.length !== 32) return null;
  const pad = block[31];
  if (pad < 1 || pad > 24) return null;
  const len = 24 - pad;
  for (let i = 8 + len; i < 32; i++) if (block[i] !== pad) return null;
  const text = block.subarray(8, 8 + len).toString('latin1');
  return /^[\x20-\x7E]*$/.test(text) ? text : null;
}
export function readKeyringInterfaces(data, keyringPassword) {
  let root;
  try { root = parseXml(Buffer.from(data).toString('utf8')).children.find((e) => e.name === 'Keyring'); } catch { root = null; }
  if (!root?.attrs.Created) throw new KeyringReadError('format');
  const key = keyringPasswordHash(String(keyringPassword ?? ''));
  const iv = createdHash(root.attrs.Created);
  const out = [];
  for (const e of kids(root, 'Interface')) {
    const dec = (b64) => { if (!b64) return null; try { return readPasswordBlock(decryptKeyring(Buffer.from(b64, 'base64'), key, iv)); } catch { return null; } };
    const password = dec(e.attrs.Password);
    const authentication = dec(e.attrs.Authentication);
    if ((e.attrs.Password && password === null) || (e.attrs.Authentication && authentication === null)) throw new KeyringReadError('password');
    out.push({ individualAddress: e.attrs.IndividualAddress ?? '', type: e.attrs.Type ?? '', host: e.attrs.Host ?? '', userId: Number(e.attrs.UserID) || null, password, authentication });
  }
  return out;
}

const attrList = (e) => Object.entries(e.attrs);
const treeOf = (e) => ({ name: e.name, attrs: attrList(e), children: (e.children ?? []).filter((c) => c.name).map(treeOf) });
export function readKeyring(data, keyringPassword, { passwordHash = keyringPasswordHash, strict = false } = {}) {
  let root;
  try { root = parseXml(Buffer.from(data).toString('utf8')).children.find((e) => e.name === 'Keyring'); } catch { root = null; }
  if (!root?.attrs.Created) throw new KeyringReadError('format');
  const key = passwordHash(String(keyringPassword ?? ''));
  const iv = createdHash(root.attrs.Created);
  const signed = root.attrs.Signature && keyringSignature(treeOf(root), key) === root.attrs.Signature;
  let blocks = 0;
  let badBlocks = 0;
  const raw = (b64) => { if (!b64) return null; try { const b = decryptKeyring(Buffer.from(b64, 'base64'), key, iv); return b.length === 16 || b.length === 32 ? b : null; } catch { return null; } };
  const secretKey = (b64) => { const b = raw(b64); return b?.length === 16 ? b.toString('base64') : null; };
  const secretText = (b64) => {
    if (!b64) return null;
    blocks++;
    const b = raw(b64);
    const text = b ? readPasswordBlock(b) : null;
    if (text === null) badBlocks++;
    return text;
  };
  const num = (v) => (v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
  const bb = child(root, 'Backbone');
  const out = {
    project: root.attrs.Project ?? '', createdBy: root.attrs.CreatedBy ?? '', created: root.attrs.Created,
    backbone: bb ? { multicast: bb.attrs.MulticastAddress ?? null, latency: num(bb.attrs.Latency), key: secretKey(bb.attrs.Key) } : null,
    interfaces: kids(root, 'Interface').map((e) => ({ individualAddress: e.attrs.IndividualAddress ?? '', type: e.attrs.Type ?? '', host: e.attrs.Host ?? '', userId: num(e.attrs.UserID), password: secretText(e.attrs.Password), authentication: secretText(e.attrs.Authentication),
      groups: kids(e, 'Group').map((g) => ({ address: Number(g.attrs.Address), senders: (g.attrs.Senders ?? '').split(/\s+/).filter(Boolean) })).filter((g) => Number.isInteger(g.address)) })),
    groups: kids(child(root, 'GroupAddresses'), 'Group').map((e) => ({ address: Number(e.attrs.Address), key: secretKey(e.attrs.Key) })).filter((g) => Number.isInteger(g.address)),
    devices: kids(child(root, 'Devices'), 'Device').map((e) => ({
      individualAddress: e.attrs.IndividualAddress ?? '', serialNumberRaw: e.attrs.SerialNumber ?? null, serialNumber: (e.attrs.SerialNumber ?? '').replace(/[^0-9a-f]/gi, '').toUpperCase() || null, toolKey: secretKey(e.attrs.ToolKey),
      managementPassword: secretText(e.attrs.ManagementPassword), authentication: secretText(e.attrs.Authentication), sequenceNumber: e.attrs.SequenceNumber ?? null, fdsk: secretKey(e.attrs.FDSK),
    })),
  };
  if (!signed && (!blocks || badBlocks)) throw new KeyringReadError('password');
  if (!signed && strict) throw new KeyringReadError('format');
  return out;
}
