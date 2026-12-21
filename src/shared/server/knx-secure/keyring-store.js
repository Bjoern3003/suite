import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildKeyring, readKeyring, keyringPasswordHash, KeyringReadError, BACKBONE_MULTICAST, KEYRING_FILE_PASSWORD_MAX } from './keyring.js';
import { format } from '../../core/i18n.js';
import { createAttemptLimiter } from '../access/attempt-limiter.js';
import { refusal } from '../access/password-gate.js';

export class KeyringError extends Error {
  constructor(status, message, code, params = null, field = null) {
    super(format(message, params));
    this.name = 'KeyringError';
    this.status = status;
    this.code = code;
    this.field = field;
    this.text = message;
    this.params = params;
  }

  translate(t) { return t(this.text, this.params ?? undefined); }
}

const LOCK_STALE_MS = 10000;
const PROJECT = 'OpenKNX Suite';
const CREATED_BY = 'OpenKNX';
const TYPE = 'Tunneling';
const sleep = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const sha = (buf) => (buf ? crypto.createHash('sha256').update(buf).digest('hex') : '');

const isIa = (v) => typeof v === 'string' && /^(\d|1[0-5])\.(\d|1[0-5])\.\d{1,3}$/.test(v) && Number(v.split('.')[2]) <= 255;
const isSecret = (v) => typeof v === 'string' && /^[\x20-\x7E]{1,23}$/.test(v);
const isMulticast = (v) => typeof v === 'string' && /^2(2[4-9]|3\d)(\.\d{1,3}){3}$/.test(v) && v.split('.').every((n) => Number(n) <= 255);

const invalid = {
  host: () => new KeyringError(400, 'Die Individualadresse der Schnittstelle ist ungültig.', 'invalid', null, 'host'),
  tunnelIa: () => new KeyringError(400, 'Die Tunneladresse fehlt oder ist ungültig.', 'invalid', null, 'tunnelIa'),
  user: () => new KeyringError(400, 'Der Benutzer muss eine ganze Zahl von 1 bis 127 sein.', 'invalid', null, 'user'),
  password: () => new KeyringError(400, 'Das Passwort ist ungültig (1 bis 23 druckbare ASCII-Zeichen).', 'invalid', null, 'password'),
  authCode: () => new KeyringError(400, 'Der Authentifizierungscode ist ungültig (1 bis 23 druckbare ASCII-Zeichen).', 'invalid', null, 'authCode'),
  key: () => new KeyringError(400, 'Der Backbone Key ist ungültig (32 Hexadezimalzeichen oder 16 Byte).', 'invalid', null, 'key'),
  multicast: () => new KeyringError(400, 'Die Multicast-Adresse ist ungültig.', 'invalid', null, 'multicast'),
  latency: () => new KeyringError(400, 'Die Latenz ist ungültig (ganze Zahl von 0 bis 65535).', 'invalid', null, 'latency'),
  filePasswordEmpty: () => new KeyringError(400, 'Das Passwort der Datei darf nicht leer sein.', 'invalid', null, 'filePassword'),
  fileOtherPassword: () => new KeyringError(400, 'Die Datei wird mit dem Passwort des Schlüsselbunds verschlüsselt; ein abweichendes Passwort der Datei ist nicht möglich.', 'invalid', null, 'filePassword'),
  filePassword: () => new KeyringError(400, 'Das Passwort des Schlüsselbunds ist zu lang (höchstens {max} Zeichen).', 'invalid', { max: KEYRING_FILE_PASSWORD_MAX }, 'filePassword'),
};
const locked = () => new KeyringError(403, 'Der Schlüsselbund ist gesperrt – bitte zuerst entsperren.', 'locked');
const wrongPassword = () => new KeyringError(403, 'Das Passwort des Schlüsselbunds ist falsch.', 'password');
const damagedError = () => new KeyringError(400, 'Die Schlüsselbund-Datei ist beschädigt oder kein Schlüsselbund.', 'format');

const ifaceId = (i) => `iface:${i.host}:${i.userId ?? 0}`;
const emptyModel = () => ({ project: PROJECT, createdBy: CREATED_BY, backbone: null, interfaces: [], groups: [], devices: [] });
const isManagement = (d) => !!d.managementPassword;
const hexSerial = (v) => { const h = String(v ?? '').replace(/[^0-9a-f]/gi, '').toUpperCase(); return /^[0-9A-F]{12}$/.test(h) ? h : null; };

function normalize(r) {
  const m = { project: r.project || PROJECT, createdBy: r.createdBy || CREATED_BY, backbone: r.backbone, interfaces: [], groups: (r.groups ?? []).filter((g) => g.key), devices: (r.devices ?? []).map((d) => ({ ...d })) };
  for (const i of r.interfaces ?? []) {
    if (i.userId === 1 && i.password && isIa(i.host)) setManagement(m, i.host, i.password, i.authentication);
    else m.interfaces.push({ ...i, groups: i.groups ?? [] });
  }
  return m;
}
function setManagement(m, host, password, authCode) {
  let d = m.devices.find((x) => x.individualAddress === host);
  if (!d) { d = { individualAddress: host }; m.devices.push(d); }
  d.managementPassword = password;
  d.authentication = authCode ?? null;
}
const un = (v) => (v == null || v === '' ? undefined : v);
function toData(m) {
  return {
    project: m.project, createdBy: m.createdBy,
    backbone: m.backbone ? { multicast: m.backbone.multicast, ...(m.backbone.latency != null && { latency: m.backbone.latency }), ...(m.backbone.key && { key: m.backbone.key }) } : undefined,
    interfaces: m.interfaces.map((i) => ({ individualAddress: i.individualAddress || i.host, type: i.type || TYPE, host: i.host, userId: un(i.userId), password: un(i.password), authentication: un(i.authentication), groups: i.groups ?? [] })),
    groups: m.groups,
    devices: m.devices.map((d) => ({ individualAddress: un(d.individualAddress), serialNumber: un(d.serialNumberRaw ?? d.serialNumber), toolKey: un(d.toolKey), managementPassword: un(d.managementPassword), authentication: un(d.authentication), sequenceNumber: un(d.sequenceNumber), fdsk: un(d.fdsk) })),
  };
}

export function createKeyringStore({ file, bak, lock: lockFile, damaged, rename = fs.renameSync, now = Date.now, random = crypto.randomBytes, lockStaleMs = LOCK_STALE_MS, lockWaitMs = lockStaleMs + 1000 } = {}) {
  if (!file) throw new Error('createKeyringStore: file fehlt');
  const FILE = file;
  const DIR = path.dirname(FILE);
  const BAK = bak ?? path.join(DIR, 'keyring.bak.knxkeys');
  const LOCK = lockFile ?? path.join(DIR, 'keyring.lock');
  const DAMAGED = damaged ?? path.join(DIR, 'keyring.damaged-');

  let hashes = new Map();
  const trial = new Map();
  const hashOf = (pw) => {
    if (pw === '') return keyringHash0;
    let h = hashes.get(pw) ?? trial.get(pw);
    if (!h) { h = keyringPasswordHash(pw); if (trial.size >= 4) trial.delete(trial.keys().next().value); trial.set(pw, h); }
    return h;
  };
  const verified = (pw) => {
    const h = hashes.get(pw) ?? trial.get(pw);
    trial.delete(pw);
    if (!h) return;
    if (hashes.size >= 4) hashes.delete(hashes.keys().next().value);
    hashes.set(pw, h);
  };
  const keyringHash0 = keyringPasswordHash('');

  const limiter = createAttemptLimiter({ now });
  const LIMIT_KEY = 'keyring';
  function throttle() {
    const ms = limiter.retryMs(LIMIT_KEY);
    if (ms <= 0) return;
    const f = refusal({ state: 'blocked', retryMs: ms });
    const e = new KeyringError(429, f.text, f.code, f.params);
    e.retryAfter = f.retryAfter;
    throw e;
  }
  function checkPassword(pw) {
    throttle();
    const a = analyse(pw);
    if (a.damaged) throw damagedError();
    if (!a.model) { if (pw !== '') limiter.fail(LIMIT_KEY); throw wrongPassword(); }
    limiter.reset(LIMIT_KEY);
    return a;
  }
  const ropts = { passwordHash: hashOf, strict: true };

  const none = { key: null, exists: false, damaged: false, restored: false, fileBroken: false, protected: false, model: null };
  let cache = none;
  let memoryPassword = null;

  const readOpt = (f) => { try { return fs.readFileSync(f); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } };

  function decode(buf, candidate) {
    if (!buf) return { exists: false, damaged: false, protected: false, model: null, password: '' };
    try { return { exists: true, damaged: false, protected: false, model: normalize(readKeyring(buf, '', ropts)), password: '' }; } catch (e) {
      if (!(e instanceof KeyringReadError)) throw e;
      if (e.code === 'format') return { exists: true, damaged: true, protected: false, model: null, password: null };
    }
    if (candidate != null && candidate !== '') {
      try { return { exists: true, damaged: false, protected: true, model: normalize(readKeyring(buf, candidate, ropts)), password: candidate }; } catch (e) {
        if (!(e instanceof KeyringReadError)) throw e;
        if (e.code === 'format') return { exists: true, damaged: true, protected: true, model: null, password: null };
      }
    }
    return { exists: true, damaged: false, protected: true, model: null, password: null };
  }

  function analyse(candidate) {
    const fb = readOpt(FILE);
    let d = decode(fb, candidate);
    let restored = false;
    let bb = null;
    const fileBroken = d.damaged;
    if (fileBroken) {
      bb = readOpt(BAK);
      const b = decode(bb, candidate);
      if (b.exists && !b.damaged) { d = b; restored = true; }
    }
    if (candidate != null && candidate !== '') { if (d.protected && d.model) verified(candidate); else if (d.protected) trial.clear(); }
    return { key: `${sha(fb)}:${fileBroken ? sha(bb) : ''}`, exists: d.exists, damaged: d.damaged, restored, fileBroken, protected: d.protected, model: d.model, password: d.password };
  }
  const keep = ({ password, ...c }) => c;

  function load() {
    const fb = readOpt(FILE);
    const key = `${sha(fb)}:${cache.fileBroken ? sha(readOpt(BAK)) : ''}`;
    if (key === cache.key) return cache;
    const a = analyse(memoryPassword);
    memoryPassword = a.password;
    if (memoryPassword === null) { hashes = new Map(); trial.clear(); }
    cache = keep(a);
    return cache;
  }

  function acquire() {
    fs.mkdirSync(DIR, { recursive: true });
    const until = Date.now() + lockWaitMs;
    for (;;) {
      let openError;
      try { fs.closeSync(fs.openSync(LOCK, 'wx')); return; } catch (e) {
        if (e.code !== 'EEXIST' && e.code !== 'EPERM' && e.code !== 'EACCES') throw e;
        openError = e;
      }
      let age;
      try { age = Date.now() - fs.statSync(LOCK).mtimeMs; } catch {
        if (Date.now() > until) throw openError;
        sleep(5);
        continue;
      }
      if (age > lockStaleMs || Date.now() > until) { try { fs.unlinkSync(LOCK); } catch { } continue; }
      sleep(5);
    }
  }
  const release = () => { try { fs.unlinkSync(LOCK); } catch { } };

  const build = (model, password, created) => buildKeyring(toData(model), { password, ...(created && { created }), random, passwordHash: hashOf });

  function atomicWrite(target, buf) {
    const tmp = `${target}.tmp`;
    try { fs.unlinkSync(tmp); } catch { }
    try {
      const fd = fs.openSync(tmp, 'w', 0o600);
      try { fs.writeSync(fd, buf); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      rename(tmp, target);
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch { }
      throw e;
    }
  }

  function write(model, password, oldModel) {
    const created = new Date(now()).toISOString().replace(/\.\d+Z$/, '');
    if (oldModel) atomicWrite(BAK, build(oldModel, password, created));
    atomicWrite(FILE, build(model, password, created));
    if (typeof password === 'string' && password !== '') verified(password);
  }

  function mutate(fn, { current, next } = {}) {
    hashOf(current ?? memoryPassword ?? '');
    if (typeof next === 'string') hashOf(next);
    acquire();
    try {
      const a = analyse(current ?? memoryPassword);
      if (a.damaged) throw damagedError();
      if (a.exists && a.protected && !a.model) throw current != null ? wrongPassword() : locked();
      const model = a.model ?? emptyModel();
      const oldModel = a.model ? structuredClone(a.model) : null;
      const result = fn(model, a.password);
      const password = result === undefined ? a.password : result;
      write(model, password, oldModel);
      memoryPassword = password;
      cache = none;
    } finally { release(); }
    return state();
  }

  function state() {
    const c = load();
    const m = c.model;
    return {
      exists: c.exists, damaged: c.damaged, restoredFromBak: c.restored, protected: c.protected, locked: c.protected && !m,
      interfaces: [
        ...(m?.interfaces ?? []).map((i) => ({ id: ifaceId(i), host: i.host, tunnelIa: i.individualAddress && i.individualAddress !== i.host ? i.individualAddress : null, user: i.userId, hasPassword: !!i.password, hasAuthCode: !!i.authentication })),
        ...(m?.devices ?? []).filter(isManagement).map((d) => ({ id: `iface:${d.individualAddress}:1`, host: d.individualAddress, tunnelIa: null, user: 1, hasPassword: true, hasAuthCode: !!d.authentication })),
      ],
      backbone: m?.backbone ? { multicast: m.backbone.multicast ?? BACKBONE_MULTICAST, hasKey: !!m.backbone.key } : null,
    };
  }

  function unlock(password) {
    const pw = typeof password === 'string' ? password : '';
    const c = load();
    if (c.damaged) throw damagedError();
    if (c.protected && (!c.model || pw !== memoryPassword)) {
      const a = checkPassword(pw);
      memoryPassword = pw;
      cache = keep(a);
    }
    return state();
  }

  function lock() {
    memoryPassword = null;
    hashes = new Map(); trial.clear();
    cache = none;
    return state();
  }

  function setPassword({ current, next } = {}) {
    const n = typeof next === 'string' ? next : '';
    if (n.length > KEYRING_FILE_PASSWORD_MAX) throw invalid.filePassword();
    const c = load();
    if (c.protected) { if (typeof current !== 'string') throw wrongPassword(); checkPassword(current); }
    return mutate(() => n, { ...(c.protected && { current }), next: n });
  }

  function addManagement({ host, password, authCode = null, serial = null } = {}) {
    if (!isIa(host)) throw invalid.host();
    if (!isSecret(password)) throw invalid.password();
    if (authCode != null && !isSecret(authCode)) throw invalid.authCode();
    const sn = hexSerial(serial);
    return mutate((m) => {
      setManagement(m, host, password, authCode);
      const d = m.devices.find((x) => x.individualAddress === host);
      if (sn && d && !d.serialNumber && !d.serialNumberRaw) { d.serialNumberRaw = sn; d.serialNumber = sn; }
    });
  }

  function addInterface({ host, tunnelIa = null, user, password, authCode = null } = {}) {
    if (!isIa(host)) throw invalid.host();
    if (!Number.isInteger(user) || user < 1 || user > 127) throw invalid.user();
    if (user === 1) return addManagement({ host, password, authCode });
    if (!isIa(tunnelIa)) throw invalid.tunnelIa();
    if (!isSecret(password)) throw invalid.password();
    if (authCode != null && !isSecret(authCode)) throw invalid.authCode();
    return mutate((m) => {
      const old = m.interfaces.find((i) => i.host === host && i.userId === user);
      const entry = { individualAddress: tunnelIa, type: TYPE, host, userId: user, password, authentication: authCode ?? null, groups: old?.groups ?? [] };
      m.interfaces = [...m.interfaces.filter((i) => i !== old), entry];
    });
  }

  function setBackbone({ key, multicast = BACKBONE_MULTICAST, latency } = {}) {
    let raw = null;
    if (typeof key === 'string' && /^[0-9a-fA-F]{32}$/.test(key)) raw = Buffer.from(key, 'hex');
    else if ((Buffer.isBuffer(key) || key instanceof Uint8Array) && key.length === 16) raw = Buffer.from(key);
    if (!raw) throw invalid.key();
    if (!isMulticast(multicast)) throw invalid.multicast();
    if (latency != null && !(Number.isInteger(latency) && latency >= 0 && latency <= 65535)) throw invalid.latency();
    return mutate((m) => { m.backbone = { multicast, latency: latency ?? m.backbone?.latency ?? null, key: raw.toString('base64') }; });
  }

  function remove(id) {
    return mutate((m) => {
      if (id === 'backbone' && m.backbone) { m.backbone = null; return; }
      const i = m.interfaces.findIndex((x) => ifaceId(x) === id);
      if (i >= 0) { m.interfaces = m.interfaces.filter((_, k) => k !== i); return; }
      const d = m.devices.find((x) => isManagement(x) && `iface:${x.individualAddress}:1` === id);
      if (!d) throw new KeyringError(404, 'Den Eintrag gibt es nicht.', 'notFound');
      d.managementPassword = null;
      d.authentication = null;
      if (!d.toolKey && !d.fdsk && !d.serialNumberRaw && !d.serialNumber && d.sequenceNumber == null) m.devices = m.devices.filter((x) => x !== d);
    });
  }

  function importKnxkeys({ data, password } = {}) {
    let foreign;
    try { foreign = readKeyring(data, typeof password === 'string' ? password : ''); } catch (e) {
      if (!(e instanceof KeyringReadError)) throw e;
      throw e.code === 'password' ? new KeyringError(403, 'Das Passwort der importierten Datei ist falsch.', 'foreignPassword') : new KeyringError(400, 'Die Datei ist kein Schlüsselbund (.knxkeys).', 'format');
    }
    const okUser = (i) => isIa(i.host) && Number.isInteger(i.userId) && i.userId >= 1 && i.userId <= 127 && i.password;
    const tunnels = foreign.interfaces.filter((i) => okUser(i) && i.userId >= 2 && isIa(i.individualAddress));
    const mgmt = new Map();
    for (const i of foreign.interfaces) if (okUser(i) && i.userId === 1) mgmt.set(i.host, { password: i.password, authentication: i.authentication });
    for (const d of foreign.devices) if (isIa(d.individualAddress) && d.managementPassword) mgmt.set(d.individualAddress, { password: d.managementPassword, authentication: d.authentication });
    const bb = foreign.backbone?.key ? foreign.backbone : null;
    mutate((m) => {
      for (const i of tunnels) {
        const old = m.interfaces.find((x) => x.host === i.host && x.userId === i.userId);
        m.interfaces = [...m.interfaces.filter((x) => x !== old),
          { individualAddress: i.individualAddress, type: i.type || TYPE, host: i.host, userId: i.userId, password: i.password, authentication: i.authentication ?? null, groups: old?.groups ?? [] }];
      }
      for (const [host, v] of mgmt) setManagement(m, host, v.password, v.authentication);
      if (bb) m.backbone = { multicast: isMulticast(bb.multicast) ? bb.multicast : BACKBONE_MULTICAST, latency: bb.latency, key: bb.key };
    });
    return { interfaces: tunnels.length + mgmt.size, backbone: !!bb };
  }

  function exportKnxkeys({ password, current } = {}) {
    const c = load();
    if (c.damaged) throw damagedError();
    let pw = typeof password === 'string' ? password : '';
    let model = c.model;
    if (c.protected) {
      if (typeof current !== 'string') throw c.model ? wrongPassword() : locked();
      if (password !== undefined && password !== current) throw invalid.fileOtherPassword();
      pw = current;
    }
    if (pw === '' && !c.protected) throw invalid.filePasswordEmpty();
    if (pw.length > KEYRING_FILE_PASSWORD_MAX) throw invalid.filePassword();
    if (c.protected) model = checkPassword(current).model;
    return buildKeyring(toData(model ?? emptyModel()), { password: pw, random });
  }

  function deviceOf(m, hostIa, serial, wantManagement = false) {
    const sn = hexSerial(serial);
    const ok = (d) => !wantManagement || isManagement(d);
    const bySn = sn ? m.devices.find((d) => hexSerial(d.serialNumber ?? d.serialNumberRaw) === sn && ok(d)) : null;
    if (bySn) return bySn;
    return m.devices.find((d) => d.individualAddress === hostIa && ok(d) && (!sn || !hexSerial(d.serialNumber ?? d.serialNumberRaw) || hexSerial(d.serialNumber ?? d.serialNumberRaw) === sn)) ?? null;
  }

  function findInterface({ hostIa, serial = null, tunnelIa = null, purpose = 'tunnel' } = {}) {
    const m = load().model;
    if (!m) return null;
    const mgmt = deviceOf(m, hostIa, serial, true);
    const anyDev = hexSerial(serial) ? deviceOf(m, hostIa, serial) : null;
    if (hexSerial(serial) && !anyDev && purpose !== 'management' && m.devices.some((d) => d.individualAddress === hostIa)) return null;
    const host = anyDev?.individualAddress ?? hostIa;
    const asManagement = mgmt ? { user: 1, password: mgmt.managementPassword, authCode: mgmt.authentication ?? null } : null;
    if (purpose === 'management') return asManagement;
    const own = m.interfaces.filter((i) => i.host === host && i.password && i.userId >= 2);
    const hit = (tunnelIa && own.find((i) => i.individualAddress === tunnelIa)) || own[0];
    return hit ? { user: hit.userId, password: hit.password, authCode: hit.authentication ?? null } : null;
  }

  function moveAddresses({ serial = null, host, own = null, tunnels = [] } = {}) {
    if (!isIa(host)) throw invalid.host();
    let out = { skipped: 'noMatch' };
    mutate((m) => {
      const sn = hexSerial(serial);
      const snOf = (d) => hexSerial(d.serialNumber ?? d.serialNumberRaw);
      let devs = sn ? m.devices.filter((d) => snOf(d) === sn) : [];
      if (!devs.length) devs = m.devices.filter((d) => d.individualAddress === host && (!sn || !snOf(d)));
      const hostOf = devs.length === 1 ? devs[0].individualAddress ?? host : devs.length === 0 ? host : null;
      if (hostOf === null) { out = { skipped: 'ambiguous' }; return; }
      const mine = m.interfaces.filter((i) => i.host === hostOf);
      if (!devs.length && !mine.length) return;
      let n = 0;
      const map = new Map(tunnels.map((t) => [t.from, t.to]));
      for (const i of mine) if (map.has(i.individualAddress)) { i.individualAddress = map.get(i.individualAddress); n++; }
      if (own && own !== hostOf) {
        for (const d of devs) { d.individualAddress = own; n++; }
        for (const i of mine) { i.host = own; n++; }
      }
      out = n ? { updated: n } : { skipped: 'noMatch' };
    });
    return out;
  }

  function backboneKey() {
    const k = load().model?.backbone?.key;
    return k ? new Uint8Array(Buffer.from(k, 'base64')) : null;
  }

  function reset() {
    acquire();
    try {
      const a = analyse(null);
      if (!a.fileBroken) throw new KeyringError(409, 'Die Schlüsselbund-Datei ist nicht beschädigt.', 'notDamaged');
      const d = new Date(now());
      const p2 = (n) => String(n).padStart(2, '0');
      const stamp = `${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}-${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}`;
      let target = `${DAMAGED}${stamp}.knxkeys`;
      for (let n = 1; fs.existsSync(target); n++) target = `${DAMAGED}${stamp}-${n}.knxkeys`;
      rename(FILE, target);
      if (fs.existsSync(BAK)) rename(BAK, target.replace(/\.knxkeys$/, '.bak.knxkeys'));
      memoryPassword = null;
      hashes = new Map(); trial.clear();
      cache = none;
    } finally { release(); }
    return state();
  }

  return { state, unlock, lock, setPassword, addInterface, addManagement, setBackbone, remove, importKnxkeys, exportKnxkeys, findInterface, moveAddresses, backboneKey, reset };
}
