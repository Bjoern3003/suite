import { buildKeyring, tunnelKeyringData, readKeyring, KeyringReadError, BACKBONE_MULTICAST } from '../../../shared/server/knx-secure/keyring.js';
import { checkKeyringPassword, keyringSource, keyringFileName, keyringCreated } from './export.js';
import { StoreError } from '../store/projects.js';
import { N_ } from '../../../shared/core/i18n.js';
import { parseXml, child } from '../../../shared/core/xml.js';

const fitsBlock = (s) => typeof s === 'string' && /^[\x20-\x7E]{1,23}$/.test(s);
const key16 = (b64) => (typeof b64 === 'string' && Buffer.from(b64, 'base64').length === 16 ? b64 : undefined);
const byAddress = (a, b) => a.split('.').reduce((n, x) => n * 256 + Number(x), 0) - b.split('.').reduce((n, x) => n * 256 + Number(x), 0);

export function projectKeyringData(installationXml, { owners, canSend, certificates = null, serialOf = () => null } = {}) {
  const root = parseXml(installationXml);
  const walkInstall = (e) => (e.name === 'Installation' ? e : (e.children ?? []).map(walkInstall).find(Boolean));
  const inst = walkInstall(root);
  const bbKey = key16(inst?.attrs.IPRoutingBackboneKey);
  const tolerance = /^[1-9][0-9]*$/.test(inst?.attrs.IPRoutingLatencyTolerance ?? '') ? Number(inst.attrs.IPRoutingLatencyTolerance) : null;
  const devices = [];
  const gas = [];
  const walk = (e, area, line) => {
    if (e.name === 'Area') { for (const c of e.children) walk(c, e.attrs.Address, null); return; }
    if (e.name === 'Line') { for (const c of e.children) walk(c, area, e.attrs.Address); return; }
    if (e.name === 'DeviceInstance') { devices.push({ el: e, ia: area !== null && line !== null && e.attrs.Address !== undefined ? `${area}.${line}.${e.attrs.Address}` : null }); return; }
    if (e.name === 'GroupAddress' && e.attrs.Key && e.attrs.Address !== undefined) gas.push(e);
    for (const c of e.children) walk(c, area, line);
  };
  walk(root, null, null);

  const interfaces = [];
  for (const o of owners) {
    const part = tunnelKeyringData(installationXml, { target: { etsId: o.etsId, ia: o.ia, bus: o.bus, index: o.index }, owners, canSend });
    const i = part.interfaces?.[0];
    if (!i?.password || !fitsBlock(i.password)) continue;
    interfaces.push({ ...i, ...(!fitsBlock(i.authentication) && { authentication: undefined }) });
  }
  interfaces.sort((a, b) => byAddress(a.individualAddress, b.individualAddress));

  const groups = [...new Map(gas.filter((g) => key16(g.attrs.Key)).map((g) => [Number(g.attrs.Address), { address: Number(g.attrs.Address), key: g.attrs.Key }])).values()].sort((a, b) => a.address - b.address);

  const entries = [];
  const bySerial = new Map();
  for (const d of devices) {
    if (d.ia === null || !d.el.attrs.Id) continue;
    const sec = child(d.el, 'Security')?.attrs ?? {};
    const serial = serialOf(d.el.attrs.Id);
    const cert = serial ? certificates?.find((c) => c.serialNumber === serial) : null;
    const mp = fitsBlock(sec.DeviceManagementPassword) ? sec.DeviceManagementPassword : undefined;
    const auth = fitsBlock(sec.DeviceAuthenticationCode) ? sec.DeviceAuthenticationCode : undefined;
    const toolKey = key16(sec.ToolKey);
    if (!toolKey && !mp && !auth && !cert) continue;
    const entry = {
      individualAddress: d.ia, ...(serial && cert && { serialNumber: serial }), ...(toolKey && { toolKey }), ...(mp && { managementPassword: mp }), ...(auth && { authentication: auth }),
      ...(toolKey && { sequenceNumber: sec.SequenceNumber ?? '0' }), ...(cert && { fdsk: cert.fdsk }),
    };
    entries.push(entry);
    if (serial) bySerial.set(serial, entry);
  }
  entries.sort((a, b) => byAddress(a.individualAddress, b.individualAddress));
  const loose = (certificates ?? []).filter((c) => !bySerial.has(c.serialNumber) && key16(c.fdsk)).sort((a, b) => (a.serialNumber < b.serialNumber ? -1 : 1)).map((c) => ({ serialNumber: c.serialNumber, fdsk: c.fdsk }));
  return { backbone: { multicast: BACKBONE_MULTICAST, ...(bbKey && { ...(tolerance !== null && { latency: tolerance }), key: bbKey }) }, interfaces, groups, devices: [...entries, ...loose] };
}

export async function exportProjectKeyring({ projects, catalog = null, prj, password, withCertificates = false, t = (s) => s, now = new Date(), random } = {}) {
  checkKeyringPassword(password);
  const { project, installation, owners, canSend } = await keyringSource({ projects, catalog, prj, t });
  const serials = new Map(project.devices.filter((d) => d.ets?.id && d.serialNumber).map((d) => [d.ets.id, String(d.serialNumber).toUpperCase()]));
  const certificates = withCertificates === true ? projects.certificateList(prj).filter((c) => key16(c.fdsk)).map(({ serialNumber, fdsk }) => ({ serialNumber, fdsk })) : null;
  const data = projectKeyringData(installation.text, { owners, canSend, certificates, serialOf: (etsId) => serials.get(etsId) ?? null });
  const buffer = buildKeyring({ project: String(project.name ?? '').slice(0, 50), createdBy: 'OpenKNX Editor', ...data }, { password, created: keyringCreated(now), ...(random && { random }) });
  return { buffer, fileName: keyringFileName(project, '') };
}

export function readProjectKeyring(data, password) {
  checkKeyringPassword(password);
  try { return readKeyring(data, password); } catch (e) {
    if (!(e instanceof KeyringReadError)) throw e;
    if (e.code === 'password') throw new StoreError(400, N_('Das Passwort des Schlüsselbunds ist falsch.'), { code: 'keyringPassword' });
    throw new StoreError(400, N_('Das ist kein Schlüsselbund (.knxkeys).'), { code: 'keyringFormat' });
  }
}
