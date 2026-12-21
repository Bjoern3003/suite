import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { N_ } from '../../shared/core/i18n.js';
import { writeFileAtomicDurable } from '../../shared/server/durable-write.js';
import { sleepSync, renameRetrySync } from '../../shared/server/rename-retry.mjs';
import { parseAddress } from '../../shared/core/line-scan.js';
import { iaText } from '../../shared/core/knxip.js';
import { normalizeKnxSerial, reportedName } from '../core/identity.mjs';
import { sanitizeChipInfo } from '../core/chip-info.mjs';

export const FILE_NAME = 'devices.json';
export const BACKUP_NAME = 'devices.bak.json';
export const ASIDE_NAME = 'devices.defekt.json';
export const ASIDE_BAK_NAME = 'devices.bak.defekt.json';
export const FORMAT = 1;
export const ORIGINS = Object.freeze(['manual', 'mdns', 'usb', 'webserial']);
export const SERIAL_PATTERN = /^00FA:[0-9A-F]{8}$/;
const LIMITS = { name: 120, vendorSerial: 64, note: 4000 };
const SEEN = ['firmware', 'version', 'address', 'hostname'];
const REPLACEMENT_SERIAL = '00FA:01020304';
const NO_PA = new Set(['15.15.255']);

export class ManagedError extends Error {
  constructor(status, code, text, params = null) {
    super(params ? text.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? '')) : text);
    this.name = 'ManagedError';
    this.status = status;
    this.code = code;
    this.text = text;
    this.params = params;
  }
}

const str = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : null);
const invalid = (field) => new ManagedError(400, 'invalid', N_('Ungültige Angabe: {field}'), { field });
const tooLong = (field) => new ManagedError(400, 'tooLong', N_('Der Text ist zu lang: {field} (höchstens {max} Zeichen)'), { field, max: LIMITS[field] });

export function canonicalIp(v) {
  if (typeof v !== 'string') return null;
  const parts = v.trim().split('.');
  if (parts.length !== 4 || !parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255)) return null;
  return parts.map(Number).join('.');
}

export function checkFields(input, { required = false } = {}) {
  const v = {};
  const src = input && typeof input === 'object' ? input : {};
  if ('name' in src) {
    const s = str(src.name);
    if (s === null) throw invalid('name');
    if (s.length > LIMITS.name) throw tooLong('name');
    v.name = s;
  }
  if ('serial' in src) {
    const s = str(src.serial);
    if (s === null) throw invalid('serial');
    const up = s.toUpperCase();
    if (up === REPLACEMENT_SERIAL) throw new ManagedError(400, 'serialReplacement', N_('Die OpenKNX-SN 00FA:01020304 ist die Ersatz-SN der Standard-Plattform und taugt nicht als Kennung'));
    if (up && !SERIAL_PATTERN.test(up)) throw new ManagedError(400, 'serialFormat', N_('Die OpenKNX-SN passt nicht zur Form 00FA:XXXXXXXX (acht Hexadezimalstellen)'));
    v.serial = up || null;
  }
  if ('pa' in src) {
    const s = str(src.pa);
    if (s === null) throw invalid('pa');
    if (s) {
      const ia = parseAddress(s);
      if (ia === null || ia === 0) throw new ManagedError(400, 'addressFormat', N_('Die Physikalische Adresse passt nicht zur Form Bereich.Linie.Gerät (0–15.0–15.0–255, nicht 0.0.0)'));
      v.pa = iaText(ia);
    } else v.pa = null;
  }
  if ('ip' in src) {
    const s = str(src.ip);
    if (s === null) throw invalid('ip');
    if (s) {
      const ip = canonicalIp(s);
      if (!ip) throw new ManagedError(400, 'ipFormat', N_('Die IP-Adresse passt nicht zur Form 192.168.1.20 (IPv4)'));
      v.ip = ip;
    } else v.ip = null;
  }
  if (required && !v.serial && !v.pa && !v.ip) throw new ManagedError(400, 'identityRequired', N_('Gib mindestens OpenKNX-SN, Physikalische Adresse oder IP-Adresse an'));
  for (const key of ['vendorSerial', 'note']) {
    if (!(key in src)) continue;
    const s = str(src[key]);
    if (s === null) throw invalid(key);
    if (s.length > LIMITS[key]) throw tooLong(key);
    v[key] = s || null;
  }
  return v;
}

const validPa = (v) => { const ia = typeof v === 'string' ? parseAddress(v) : null; return ia ? iaText(ia) : null; };

const readChipInfo = (v) => {
  const info = sanitizeChipInfo(v);
  return info ? { ...info, at: Number.isFinite(v?.at) ? v.at : null } : null;
};

function readDevice(d) {
  if (!d || typeof d !== 'object' || typeof d.id !== 'string' || !d.id) return null;
  const text = (v) => (typeof v === 'string' && v ? v : null);
  return {
    id: d.id, name: typeof d.name === 'string' ? d.name : '', origin: typeof d.origin === 'string' && d.origin !== '' ? d.origin : 'manual',
    serial: text(d.serial), vendorSerial: text(d.vendorSerial), note: text(d.note), pa: validPa(d.pa), ip: canonicalIp(d.ip), chip: text(d.chip), reported: text(d.reported), chipInfo: readChipInfo(d.chipInfo),
    created: text(d.created), modified: text(d.modified),
    firmware: text(d.firmware), version: text(d.version), address: text(d.address), hostname: text(d.hostname),
    addresses: Array.isArray(d.addresses) ? d.addresses.filter((a) => typeof a === 'string') : [],
  };
}

function parse(text) {
  let data;
  try { data = JSON.parse(text); } catch { return { corrupt: true }; }
  if (data && typeof data === 'object' && Number.isInteger(data.format) && data.format > FORMAT) return { future: data.format, devices: Array.isArray(data.devices) ? data.devices.map(readDevice).filter(Boolean) : [] };
  if (!data || typeof data !== 'object' || !Array.isArray(data.devices) || !Number.isInteger(data.format) || data.format < 1) return { corrupt: true };
  const devices = data.devices.map(readDevice);
  const ids = new Set();
  if (devices.some((d) => !d || ids.has(d.id) || !ids.add(d.id))) return { corrupt: true };
  return { devices };
}

export { sleepSync, renameRetrySync };

export function createManagedStore({ dir, fsImpl = fs, rename = null, sleep = sleepSync, now = Date.now, newId = randomUUID, log = () => {} } = {}) {
  if (!dir) throw new TypeError('createManagedStore: dir fehlt');
  const file = path.join(dir, FILE_NAME);
  const backup = path.join(dir, BACKUP_NAME);
  const move = rename ?? renameRetrySync((from, to) => fsImpl.renameSync(from, to), sleep);
  let devices = [];
  let source = 'new';
  let notice = null;
  let locked = null;
  let backedUp = false;
  const listeners = new Set();
  const emit = (ev) => { for (const fn of [...listeners]) fn(ev); };

  const read = (f) => {
    let text;
    try { text = fsImpl.readFileSync(f, 'utf8'); } catch (e) { return e?.code === 'ENOENT' ? { absent: true } : { error: e }; }
    return parse(text);
  };
  const asideName = (aside) => {
    for (let i = 0; ; i++) {
      const name = path.join(dir, i ? aside.replace('.json', `-${i + 1}.json`) : aside);
      if (!fsImpl.existsSync(name)) return name;
    }
  };

  function write() {
    const saveBackup = !backedUp && fsImpl.existsSync(file);
    writeFileAtomicDurable(file, JSON.stringify({ format: FORMAT, devices }, null, 2), { fsImpl, rename: move, backup: saveBackup ? backup : null });
    if (saveBackup) backedUp = true;
  }

  const lock = (text, params, logText) => { locked = { text, params }; log(logText); };
  const setAside = (from, base) => { const to = asideName(base); move(from, to); log(`${from} is damaged – set aside as ${to}`); return to; };

  function load() {
    const first = read(file);
    if (first.devices && !first.future) { devices = first.devices; source = 'file'; return; }
    if (first.future) {
      devices = first.devices;
      source = 'file';
      lock(N_('Die Gerätedatei {file} stammt von einer neueren Version des OpenKNX Gerätemanagers (Format {format}); sie wird nur gelesen und nicht verändert'), { file, format: first.future },
        `Device file ${file} has the newer format ${first.future} – read only, nothing will be written`);
      return;
    }
    if (first.error) {
      lock(N_('Die Gerätedatei {file} ist nicht lesbar ({reason}); sie bleibt unangetastet'), { file, reason: first.error?.message ?? String(first.error) },
        `Device file ${file} is not readable (${first.error?.message ?? first.error}) – left untouched, nothing will be written`);
      return;
    }
    let aside = null;
    if (first.corrupt) {
      try { aside = setAside(file, ASIDE_NAME); } catch (e) {
        lock(N_('Die Gerätedatei {file} ist beschädigt und konnte nicht beiseitegelegt werden ({reason}); sie bleibt unangetastet'), { file, reason: e?.message ?? String(e) },
          `Device file ${file} is damaged and could not be set aside (${e?.message ?? e}) – left untouched`);
        return;
      }
    }
    const bak = read(backup);
    if (bak.devices && !bak.future) {
      devices = bak.devices;
      source = 'bak';
      notice = aside
        ? { text: N_('Die Gerätedatei war beschädigt; der Stand der Sicherung wurde geladen. Die beschädigte Datei liegt unter {aside}'), params: { aside } }
        : { text: N_('Die Gerätedatei fehlte; der Stand der Sicherung wurde geladen'), params: null };
      log(`Devices restored from the backup ${backup}`);
      try { write(); } catch (e) { log(`Restored devices could not be written: ${e?.message ?? e}`); }
      return;
    }
    if (bak.future || bak.error) {
      const reason = bak.error ? (bak.error?.message ?? String(bak.error)) : null;
      lock(bak.future ? N_('Die Sicherung {file} stammt von einer neueren Version des OpenKNX Gerätemanagers (Format {format}); sie wird nicht verändert') : N_('Die Sicherung {file} ist nicht lesbar ({reason}); sie bleibt unangetastet'),
        { file: backup, format: bak.future ?? null, reason },
        `Backup ${backup} cannot be used (${bak.future ? `format ${bak.future}` : reason}) – left untouched, nothing will be written`);
      return;
    }
    let asideBak = null;
    if (bak.corrupt) {
      try { asideBak = setAside(backup, ASIDE_BAK_NAME); } catch (e) {
        lock(N_('Die Sicherung {file} ist beschädigt und konnte nicht beiseitegelegt werden ({reason}); sie bleibt unangetastet'), { file: backup, reason: e?.message ?? String(e) },
          `Backup ${backup} is damaged and could not be set aside (${e?.message ?? e}) – left untouched`);
        return;
      }
    }
    if (aside || asideBak) {
      source = 'empty';
      if (aside && asideBak) notice = { text: N_('Die Gerätedatei und ihre Sicherung waren beschädigt; sie liegen unter {aside} und {asideBak}, die Liste ist leer'), params: { aside, asideBak } };
      else if (aside) notice = { text: N_('Die Gerätedatei war beschädigt und es gibt keine brauchbare Sicherung; sie liegt unter {aside}, die Liste ist leer'), params: { aside } };
      else notice = { text: N_('Die Sicherung der Gerätedatei war beschädigt und liegt unter {aside}; die Liste ist leer'), params: { aside: asideBak } };
    }
  }
  load();

  function commit(next, event) {
    if (locked) throw new ManagedError(503, 'locked', locked.text, locked.params);
    const before = devices;
    devices = next;
    try { write(); } catch (e) {
      devices = before;
      log(`Devices could not be written: ${e?.message ?? e}`);
      throw new ManagedError(500, 'saveFailed', N_('Die Geräte konnten nicht gespeichert werden: {reason}'), { reason: e?.message ?? String(e) });
    }
    source = 'file';
    emit(event);
    return event.device;
  }

  const clone = (d) => ({ ...d, addresses: [...d.addresses] });
  const taken = (serial, exceptId) => (serial ? devices.find((d) => d.serial === serial && d.id !== exceptId) : null);
  const stamp = () => new Date(now()).toISOString();
  const serialInUse = () => new ManagedError(409, 'serialInUse', N_('Ein Gerät mit dieser OpenKNX-SN ist schon angelegt'));
  const missing = () => new ManagedError(404, 'notFound', N_('Das Gerät gibt es nicht (mehr)'));

  function create(input, { origin = 'manual', seen = null } = {}) {
    const values = checkFields(input, { required: true });
    if (taken(values.serial, null)) throw serialInUse();
    const at = stamp();
    const device = {
      id: newId(), name: values.name ?? '', origin, serial: values.serial ?? null, vendorSerial: values.vendorSerial ?? null, note: values.note ?? null, pa: values.pa ?? null, ip: values.ip ?? null, chip: seen?.chip ?? null, reported: reportedName(seen?.reportedName ?? seen?.name), chipInfo: null, created: at, modified: at,
      firmware: seen?.firmware ?? null, version: seen?.version ?? null, address: seen?.address ?? null, hostname: seen?.hostname ?? null, addresses: [...(seen?.addresses ?? [])],
    };
    return clone(commit([...devices, device], { type: 'added', device }));
  }

  function update(id, patch) {
    const old = devices.find((d) => d.id === id);
    if (!old) throw missing();
    const values = checkFields(patch);
    if (taken(values.serial, id)) throw serialInUse();
    const device = { ...old, ...values, modified: stamp() };
    return clone(commit(devices.map((d) => (d.id === id ? device : d)), { type: 'updated', device }));
  }

  function remove(id) {
    const old = devices.find((d) => d.id === id);
    if (!old) throw missing();
    commit(devices.filter((d) => d.id !== id), { type: 'removed', device: old });
    return clone(old);
  }

  const foundIp = (f) => {
    for (const a of Array.isArray(f?.addresses) ? f.addresses : []) { const ip = canonicalIp(a); if (ip) return ip; }
    return canonicalIp(f?.ip);
  };
  const foundPa = (f) => { const pa = validPa(f?.address ?? f?.pa); return pa && !NO_PA.has(pa) ? pa : null; };

  function adopt(found) {
    const serial = normalizeKnxSerial(found?.serial);
    if (!serial) throw new ManagedError(422, 'noSerial', N_('Das Gerät hat keine OpenKNX-SN und kann nicht übernommen werden'));
    if (taken(serial, null)) throw new ManagedError(409, 'alreadyManaged', N_('Das Gerät ist schon übernommen'));
    const pa = foundPa(found);
    const ip = foundIp(found);
    return create({ name: found.hostname || found.name || serial, serial, ...(found.vendorSerial ? { vendorSerial: found.vendorSerial } : {}), ...(pa ? { pa } : {}), ...(ip ? { ip } : {}) },
      { origin: found.origin === 'usb' || found.origin === 'webserial' ? found.origin : 'mdns', seen: found });
  }

  function observe(found) {
    if (locked) return false;
    const serial = normalizeKnxSerial(found?.serial);
    if (!serial) return false;
    const pa = foundPa(found);
    const ip = foundIp(found);
    let old = devices.find((d) => d.serial === serial) ?? null;
    let bind = false;
    if (!old) {
      const same = devices.filter((d) => (pa && d.pa === pa) || (ip && d.ip === ip));
      if (same.length === 1 && !same[0].serial) { old = same[0]; bind = true; }
    }
    if (!old) return false;
    const next = { ...old, addresses: [...(found.addresses ?? old.addresses)] };
    if (bind) next.serial = serial;
    for (const k of SEEN) next[k] = found[k] ?? old[k];
    if (pa) next.pa = pa;
    if (ip) next.ip = ip;
    if (typeof found.chip === 'string' && found.chip) next.chip = found.chip;
    if (typeof found.vendorSerial === 'string' && found.vendorSerial.trim()) next.vendorSerial = found.vendorSerial.trim().slice(0, LIMITS.vendorSerial);
    const rep = reportedName(found.reportedName ?? found.name);
    if (rep) next.reported = rep;
    const keys = ['serial', 'pa', 'ip', 'chip', 'vendorSerial', 'reported', ...SEEN];
    if (keys.every((k) => next[k] === old[k]) && next.addresses.join(',') === old.addresses.join(',')) return false;
    try { commit(devices.map((d) => (d.id === old.id ? next : d)), { type: 'updated', device: next }); return true; } catch { return false; }
  }

  function observeFirmware(pa, { firmware, version } = {}) {
    if (locked || !pa || !firmware || !version) return false;
    const same = devices.filter((d) => d.pa === pa);
    if (same.length !== 1) return false;
    const old = same[0];
    if (old.firmware === firmware && old.version === version) return false;
    const next = { ...old, firmware, version };
    try { commit(devices.map((d) => (d.id === old.id ? next : d)), { type: 'updated', device: next }); return true; } catch { return false; }
  }

  function recordChip({ serials = [], info, at = now() } = {}) {
    if (locked) return null;
    const clean = sanitizeChipInfo(info);
    if (!clean) return null;
    const keys = serials.map((s) => normalizeKnxSerial(s)).filter(Boolean);
    const old = keys.map((k) => devices.find((d) => d.serial === k)).find(Boolean);
    if (!old) return null;
    const next = { ...old, chipInfo: { ...clean, at } };
    if (clean.mac) next.vendorSerial = clean.mac;
    try { return clone(commit(devices.map((d) => (d.id === old.id ? next : d)), { type: 'updated', device: next })); } catch { return null; }
  }

  return {
    file, backup,
    list: () => devices.map(clone),
    get: (id) => { const d = devices.find((x) => x.id === id); return d ? clone(d) : null; },
    findBySerial: (serial) => { const d = devices.find((x) => x.serial === String(serial ?? '').trim().toUpperCase()); return d ? clone(d) : null; },
    create, update, remove, adopt, observe, observeFirmware, recordChip,
    status: () => ({ source, locked: Boolean(locked), notice: locked ?? notice }),
    on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
