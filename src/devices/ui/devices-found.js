import { t } from '../../shared/ui/i18n.js';
import { compareVersion } from '../../shared/core/openknx-catalog-model.js';
import { knxSerialFromHardware, normalizeKnxSerial, reportedName } from '../core/identity.mjs';

export const UPDATE_ICON = 'arrow-up-circle-outline';
export function updateFor(catalog, firmware, version) {
  if (!catalog || !firmware || !version) return null;
  const hit = catalog.appOf(firmware);
  const latest = hit ? catalog.latestFor(firmware) : null;
  if (!hit || !latest || compareVersion(version, latest.parts) !== -1) return null;
  return { version: latest.version, tag: latest.tag, label: hit.label, prerelease: latest.prerelease, url: latest.url, key: hit.app.key, supersededBy: hit.app.supersededBy ?? null };
}
export function successorFor(catalog, firmware) {
  const hit = catalog && firmware ? catalog.appOf(firmware) : null;
  const key = hit?.app.supersededBy ?? null;
  return key ? { key, name: catalog.labelOf?.(key) ?? key, from: hit.app.key, known: Boolean(catalog.appOfKey(key)) } : null;
}
export const updateRow = (u) => (u ? [t('Neuere Firmware verfügbar'), { text: `${u.version} (${u.label})`, href: u.url }] : null);
export const successorRow = (s) => (s ? [t('Abgelöst durch'), s.known ? { text: s.name ?? s.key, open: s.key } : s.name ?? s.key] : null);
export const updateTitle = (u) => (u ? t('Neuere Firmware verfügbar: {version} ({label})', { version: u.version, label: u.label }) : null);
export const successorTitle = (s) => (s ? t('Abgelöst durch {key}', { key: s.name ?? s.key }) : null);

export const USB_ICON = 'usb-port';
export const NET_ICON = 'lan-connect';
export const MANUAL_ICON = 'bookmark-outline';
export const MANUAL_REMOVE_ICON = 'bookmark-remove';
export const MANUAL_ADD_ICON = 'bookmark-plus';
const isBootPort = (p) => p?.kind === 'bootloader';
const isBootDrive = (d) => d?.kind === 'bootloader';
const ORDER = ['mdns', 'port', 'usb', 'drive', 'project'];
const PROJECT_ICON = 'home-city-outline';
export { PROJECT_ICON };
export const mergeAddress = (a) => { const m = /^(\d{1,2})\.(\d{1,2})\.(\d{1,3})$/.exec(String(a ?? '').trim()); if (!m) return null; const [x, y, z] = m.slice(1).map(Number); if (x > 15 || y > 15 || z > 255 || (x === 0 && y === 0 && z === 0) || (x === 15 && y === 15 && z === 255)) return null; return `${x}.${y}.${z}`; };
const INFO_FIELDS = ['serial', 'firmwareName', 'firmwareVersion', 'firmwareNumber', 'mask', 'knxType', 'individualAddress', 'configured', 'applicationVersion', 'applicationNumber', 'deviceId', 'deviceName'];

const REPLACEMENT_SERIAL = '00FA:01020304';
export const serialKey = (s) => (typeof s === 'string' && s ? s.toUpperCase() : null);
export const deviceKey = (id) => `dev:${id}`;
export const deviceLabel = (d) => d.hostname || d.serial || d.instance;

export function enrichPorts(ports = new Map(), info = new Map()) {
  const out = new Map();
  for (const p of ports.values()) {
    if (isBootPort(p)) { out.set(p.id, { ...p, ...Object.fromEntries(INFO_FIELDS.map((k) => [k, null])), state: 'bootloader', askedAt: null }); continue; }
    const entry = info.get(p.path) ?? null;
    const entryFields = Object.fromEntries(INFO_FIELDS.map((k) => [k, entry?.info?.[k] ?? null]));
    const derived = entryFields.serial ? null : p.usbSerialOf === 'chip' ? knxSerialFromHardware(p.chip, p.manufacturerSerialCandidate) : null;
    out.set(p.id, { ...p, ...entryFields, ...(derived ? { serial: derived, serialDerived: true } : {}), state: entry?.status ?? 'found', hint: entry?.hint ?? null, askedAt: entry?.at ?? null });
  }
  return out;
}

const idOf = (d) => `${d.vendorId ?? d.usb?.vendorId}:${d.productId ?? d.usb?.productId}`;

export function pairedPorts(usb = new Map(), ports = new Map(), { sameHost = false } = {}) {
  const byUsb = new Map();
  const web = new Set();
  if (!sameHost) return { byUsb, web };
  const list = [...ports.values()].filter((p) => p.path && !isBootPort(p));
  for (const d of usb.values()) {
    const hits = list.filter((p) => idOf(p) === idOf(d));
    if (!hits.length) continue;
    byUsb.set(d.id, hits.map((p) => p.path));
    for (const p of hits) web.add(p.id);
  }
  return { byUsb, web };
}

export const HOLD_MS = 3000;

export function mergeFound({ discovered = new Map(), drives = new Map(), ports = new Map(), usb = new Map(), project = [], sameHost = false, driveSeen = null, now = Date.now() } = {}) {
  const out = [];
  const bySerial = new Map();
  const mergeable = (k) => Boolean(k) && k !== REPLACEMENT_SERIAL;
  const slot = (serial, { fresh = false } = {}) => {
    const k = serialKey(serial);
    let f = mergeable(k) && !fresh ? bySerial.get(k) : null;
    if (!f) {
      f = { key: '', id: '', serial: k, mergeable: mergeable(k), mdns: null, drive: null, port: null, usb: null, project: null, sources: [] };
      out.push(f);
      if (mergeable(k) && !bySerial.has(k)) bySerial.set(k, f);
    }
    return f;
  };
  const put = (source, device) => { const f = slot(device.serial); if (!f[source]) f[source] = device; return f; };
  const paired = pairedPorts(usb, ports, { sameHost });
  const portSerials = new Set([...ports.values()].map((p) => serialKey(p.serial)).filter(Boolean));
  const age = (d) => now - (driveSeen?.get?.(d.id) ?? -Infinity);
  const lonelyDrive = Boolean(driveSeen) && [...drives.values()].some((d) => !isBootDrive(d) && age(d) < HOLD_MS && age(d) >= -1000 && !portSerials.has(serialKey(d.serial)));
  const driveSerials = new Set([...drives.values()].map((d) => serialKey(d.serial)).filter(Boolean));
  const held = (p) => lonelyDrive && !isBootPort(p) && (p.state === 'found' || p.state === 'asking') && !driveSerials.has(serialKey(p.serial));
  const bootPorts = [...ports.values()].filter(isBootPort);
  const bootDrives = [...drives.values()].filter(isBootDrive);
  const skipPorts = new Set();
  const skipDrives = new Set();
  let pair = null;
  if (bootPorts.length === 1 && bootDrives.length === 1) { pair = [bootPorts[0], bootDrives[0]]; skipPorts.add(bootPorts[0].id); skipDrives.add(bootDrives[0].id); }
  else if (bootPorts.length && bootDrives.length) { for (const d of (bootPorts.length >= bootDrives.length ? bootDrives : bootPorts)) (bootPorts.length >= bootDrives.length ? skipDrives : skipPorts).add(d.id); }
  for (const d of discovered.values()) put('mdns', d);
  for (const d of drives.values()) if (!skipDrives.has(d.id)) put('drive', d);
  for (const p of ports.values()) if (!skipPorts.has(p.id) && !held(p)) put('port', paired.web.has(p.id) ? { ...p, pairedWeb: true } : p);
  if (pair) { const f = slot(null); f.port = pair[0]; f.drive = pair[1]; }
  for (const d of usb.values()) {
    const k = serialKey(d.serial);
    const f = { key: '', id: '', serial: k, mergeable: false, webOwn: true, mdns: null, drive: null, port: null, usb: paired.byUsb.has(d.id) ? { ...d, pairedPaths: paired.byUsb.get(d.id) } : d, project: null, sources: [] };
    out.push(f);
    if (mergeable(k) && !bySerial.has(k)) bySerial.set(k, f);
  }
  const projectSn = new Map();
  for (const p of project) { const k = normalizeKnxSerial(p.serial); if (k) projectSn.set(k, (projectSn.get(k) ?? 0) + 1); }
  for (const p of project) {
    const sn = normalizeKnxSerial(p.serial);
    if (sn && projectSn.get(sn) > 1) {
      const f = slot(null);
      f.serial = sn;
      f.project = p;
      continue;
    }
    const bySn = sn ? bySerial.get(sn) : null;
    if (bySn && !bySn.project) { bySn.project = p; continue; }
    const pa = mergeAddress(p.address);
    const host = pa ? out.find((f) => !f.project && mergeAddress(foundFields(f).address) === pa && (!sn || !normalizeKnxSerial(f.serial) || normalizeKnxSerial(f.serial) === sn)) : null;
    if (host) host.project = p;
    else { const f = slot(sn, { fresh: Boolean(bySn) }); f.project = p; }
  }
  for (const f of out) {
    f.sources = ORDER.filter((s) => f[s]);
    f.id = f[f.sources[0]].id;
    f.key = deviceKey(f.mergeable ? f.serial : f.id);
  }
  return out;
}

const first = (...values) => values.find((v) => v !== null && v !== undefined) ?? null;

export function foundFields(found) {
  const { mdns, port, usb, drive } = found;
  return {
    serial: first(mdns?.serial, port?.serial, usb?.serial, drive?.serial, found.project?.serial),
    hostname: mdns?.hostname ?? null,
    addresses: mdns?.addresses ?? [],
    firmware: first(mdns?.firmware, port?.firmwareNumber, usb?.firmwareNumber, drive?.firmwareNumber),
    version: first(mdns?.version, port?.firmwareVersion, usb?.firmwareVersion, drive?.firmwareVersion),
    address: first(mdns?.address, port?.individualAddress, usb?.individualAddress, drive?.individualAddress),
    projectAddress: found.project?.address ?? null,
    configured: first(mdns?.configured, port?.configured, usb?.configured, drive?.configured),
  };
}

export function foundSeen(found) {
  const f = foundFields(found);
  return { name: foundLabel(found), firmware: f.firmware, version: f.version, address: f.address };
}

export const noNameText = () => t('Ohne Name');
export const nodeTitle = (node) => node?.label || node?.standardName || noNameText();

export const firmwareOfProject = (project) => { const m = /_A-([0-9A-F]{4})(?![0-9A-F])/i.exec(project?.appId ?? project?.app ?? ''); return m ? `$${m[1].toUpperCase()}` : null; };

export function foundOwnName(found) {
  const { mdns, port, usb } = found;
  if (mdns) return deviceLabel(mdns);
  return reportedName(port?.deviceName ?? usb?.deviceName ?? null) ?? '';
}

export function foundLabel(found) {
  const { mdns, port, usb, drive, project } = found;
  if (project) return project.name || foundOwnName(found);
  if (mdns) return deviceLabel(mdns);
  if (isBootPort(port)) return t('{chip} (Bootloader)', { chip: chipName(port) });
  if (port) return `${port.deviceName || (port.serialDerived ? null : port.serial) || chipName(port)} (${port.path})`;
  if (usb) return usb.deviceName || usb.serial || chipName(usb);
  if (isBootDrive(drive)) return t('{chip} (Bootloader)', { chip: drive.chip ?? 'RP2040' });
  return drive.firmwareName || drive.board || drive.chip || t('OpenKNX-Gerät');
}

const SOURCE_TEXT = { mdns: () => t('Netzwerk (mDNS)'), port: () => t('USB (Liste des Systems)'), usb: () => t('USB (Web Serial)'), drive: () => t('USB'), project: () => t('Projekt') };

export const chipName = (d) => (d.chip === 'esp32' ? 'ESP32' : d.chip === 'rp2040' ? (d.model ?? 'RP2040') : d.label ?? '?');
export const sourcesText = (found) => found.sources.filter((s) => s !== 'drive' || !(found.port || found.usb)).map((s) => (s === 'port' && isBootPort(found.port) ? t('USB (Bootloader)') : s === 'drive' && isBootDrive(found.drive) ? t('USB (Bootloader)') : SOURCE_TEXT[s]())).join(', ');

export function usbStateText(state, extra = null) {
  const more = extra && typeof extra === 'object' ? extra : {};
  const noPermission = t('Kein Zugriff auf die Schnittstelle – unter Linux den Benutzer in die Gruppe „dialout“ (bei manchen Systemen „uucp“) aufnehmen und neu anmelden');
  switch (state) {
    case 'bootloader': return t('Im Bootloader – keine Firmware, nichts abzufragen');
    case 'found':
      if (more.access === 'denied') return noPermission;
      if (more.manualAsk) return t('Erkannt, wird nicht von selbst gefragt (das Öffnen kann den ESP32 neu starten) – „Firmware abfragen“ fragt auf Wunsch');
      return t('Erkannt, noch nicht gefragt – „Firmware abfragen“ in der Werkzeugleiste fragt das Gerät');
    case 'asking': return t('Wird gefragt …');
    case 'ok': return t('OpenKNX-Firmware antwortet');
    case 'no-answer': return t('Keine Antwort der Firmware');
    case 'not-openknx': return t('Keine OpenKNX-Firmware');
    case 'busy-or-denied':
      if (more.hint === 'no-permission') return noPermission;
      if (more.pairedPaths?.length) return busyText({ paths: more.pairedPaths });
      if (more.pairedWeb) return busyText({ web: true });
      if (more.hint === 'in-use') return t('Schnittstelle belegt – ein anderes Programm benutzt sie');
      return t('Schnittstelle belegt oder kein Zugriff');
    case 'open-failed': return t('Schnittstelle lässt sich nicht öffnen');
    case 'lost': return t('Verbindung verloren');
    default: return String(state ?? '');
  }
}

export function busyText({ paths = [], web = false } = {}) {
  if (paths.length) return t('Der Anschluss ist gerade belegt (Konsole über {path} offen?)', { path: paths.join(', ') });
  if (web) return t('Der Anschluss ist gerade belegt (Konsole über Web Serial offen?)');
  return t('Der Anschluss ist belegt (von einem anderen Programm?)');
}

export function usbChipText(usb) {
  const chip = usb.chip === 'esp32' ? 'ESP32' : usb.chip === 'rp2040' ? 'RP2040/RP2350' : null;
  if (!chip) return usb.label ?? null;
  return usb.certain ? `${usb.label} (${chip})` : `${usb.label} (${t('{chip} wahrscheinlich', { chip })})`;
}

const hex4 = (n) => (Number.isInteger(n) ? n.toString(16).toUpperCase().padStart(4, '0') : null);

export function kindText(kind) {
  if (kind === 'native') return t('nativ (der Chip spricht selbst USB)');
  if (kind === 'usb-jtag-serial') return t('nativ (eingebautes USB-Serial/JTAG)');
  if (kind === 'uart-bridge') return t('über USB-UART-Wandler');
  if (kind === 'bootloader') return t('Bootloader (BOOTSEL, ohne seriellen Anschluss)');
  return kind ?? null;
}

export function usbRows(usb, { identity = true } = {}) {
  const rows = [
    ...(identity ? [[t('USB-Kennung'), `${hex4(usb.usb?.vendorId)}:${hex4(usb.usb?.productId) ?? '–'}`], [t('Chip'), usbChipText(usb)]] : []),
    [t('Zustand der USB-Abfrage'), usbStateText(usb.state, usb)],
  ];
  if (usb.state === 'ok') {
    rows.push([t('Firmware-Name'), usb.firmwareName], [t('Gerätename'), usb.deviceName], [t('Maske'), usb.mask], [t('KNX-Typ'), usb.knxType],
      [t('Applikationsnummer'), usb.applicationNumber], [t('Applikationsversion'), usb.applicationVersion]);
  }
  return rows;
}

export function portRows(port) {
  const rows = [
    [t('USB-Kennung'), `${hex4(port.vendorId)}:${hex4(port.productId) ?? '–'}`],
    [t('Chip'), usbChipText(port)],
    [t('Anbindung'), kindText(port.kind)],
    [t('Anschluss'), port.path],
    [t('Produkt'), port.product],
    [t('USB-Hersteller'), port.manufacturer],
  ];
  if (isBootPort(port)) rows.push([t('USB-Seriennummer (Bootloader)'), port.usbSerial]);
  else if (port.usbSerialOf === 'chip') rows.push([t('Hersteller-Seriennummer (vom USB)'), port.manufacturerSerialCandidate]);
  else if (port.usbSerialOf === 'bridge') rows.push([t('USB-Seriennummer des Wandlers'), port.usbSerial]);
  rows.push([t('Zustand der USB-Abfrage'), usbStateText(port.state, port)]);
  if (port.state === 'ok') {
    rows.push([t('Firmware-Name'), port.firmwareName], [t('Gerätename'), port.deviceName], [t('Maske'), port.mask], [t('KNX-Typ'), port.knxType],
      [t('Applikationsnummer'), port.applicationNumber], [t('Applikationsversion'), port.applicationVersion]);
  }
  return rows;
}

export function serialErrorText(error, platform = null) {
  if (!error) return null;
  if (error.code === 'timeout' || error.code === 'ETIMEDOUT') return t('Zeitlimit überschritten');
  if (error.code === 'ENOENT') {
    if (platform === 'linux') return t('Verzeichnis /sys/class/tty nicht gefunden');
    if (platform === 'win32') return t('reg.exe nicht gefunden');
    if (platform === 'darwin') return t('ioreg nicht gefunden');
    return t('Systemprogramm nicht gefunden');
  }
  if (/^\d+$/.test(String(error.code))) return t('Systemprogramm endete mit Fehlercode {code}', { code: error.code });
  return error.message || String(error.code);
}

export function driveRows(drive) {
  const rows = [];
  if (drive.kind === 'bootloader') {
    rows.push([t('Zustand'), t('Bootloader')], [t('Chip'), drive.chip], [t('Bootloader-Version'), drive.bootloader?.version], [t('Modell'), drive.bootloader?.model], [t('Board-ID'), drive.bootloader?.boardId]);
  } else {
    rows.push([t('Firmware-Name'), drive.firmwareName], [t('Board'), drive.board], [t('Applikationsnummer'), drive.applicationNumber], [t('Applikationsversion'), drive.applicationVersion], [t('Prozessormodus'), drive.cpuMode]);
  }
  return rows;
}
