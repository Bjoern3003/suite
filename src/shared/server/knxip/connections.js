import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseTargets, KNXIP_PORT, CONNECTION_AUTO } from '../../core/knxip.js';
import { usbIdOf } from '../../core/usb-connect.js';
import { format } from '../../core/i18n.js';
import { isApduMax, apduMaxOf, wayCapOf, APDU_MAX_LIMITS } from '../../core/apdu-max-setting.js';

export class ConnectionError extends Error {
  constructor(status, message, extra = {}, params = null) {
    super(format(message, params));
    this.name = 'ConnectionError';
    this.status = status;
    this.extra = extra;
    this.text = message;
    this.params = params;
  }

  translate(t) { return t(this.text, this.params ?? undefined); }
}

const MAX_NAME = 80;
const ACTIVE_RE = /^(tunnel:[0-9.]{7,15}:\d{1,5}|routing:[^\0\r\n]{1,200})$/;
export const PROTOCOLS = ['auto', 'udp', 'tcp'];
export const MONITOR_ID_RE = /^[a-z0-9-]{1,24}$/;
export const validId = (id) => typeof id === 'string' && MONITOR_ID_RE.test(id) && !Object.prototype.hasOwnProperty.call(Object.prototype, id);
const LOCK_STALE_MS = 10000;
const validKey = (k) => typeof k === 'string' && ACTIVE_RE.test(k);
const validMonitorKey = (k) => validKey(k) || usbIdOf(k) !== null;
const now = () => new Date().toISOString();
const sleep = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const signature = (file) => { try { const st = fs.statSync(file); return `${st.mtimeMs}:${st.size}`; } catch { return ''; } };

const LOCKED = new Set(['EBUSY', 'EPERM', 'EACCES']);

function readText(file, strict = false) {
  for (let attempt = 0; ; attempt++) {
    try { return fs.readFileSync(file, 'utf8'); } catch (e) {
      if (LOCKED.has(e?.code) && attempt < 5) { sleep(20 * (attempt + 1)); continue; }
      if (LOCKED.has(e?.code) && strict) throw e;
      return null;
    }
  }
}

function readFile(file, strict = false) {
  const text = readText(file, strict);
  if (text === null) return null;
  try {
    const v = JSON.parse(text);
    return v && Array.isArray(v.connections) ? v : null;
  } catch { return null; }
}

function readObject(file) {
  const text = file ? readText(file, true) : null;
  if (text === null) return null;
  try { const v = JSON.parse(text); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}

function monitorsOf(m) {
  const out = { group: validMonitorKey(m.group) ? m.group : null, busmon: validMonitorKey(m.busmon) ? m.busmon : null };
  for (const [id, k] of Object.entries(m)) if (validId(id) && !(id in out) && (k === null || validMonitorKey(k))) out[id] = k;
  return out;
}

const clean = (list) => list.filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string' && typeof c.ip === 'string' && Number.isInteger(c.port))
  .map(({ id, name, ip, port, nat, protocol }) => ({ id, name, ip, port, nat: nat === true, protocol: PROTOCOLS.includes(protocol) ? protocol : 'auto' }));

export function checkConnection(input) {
  const body = input && typeof input === 'object' ? input : {};
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) throw new ConnectionError(400, 'Name fehlt.', { code: 'name' });
  if (name.length > MAX_NAME) throw new ConnectionError(400, 'Der Name ist zu lang (höchstens {max} Zeichen).', { code: 'name' }, { max: MAX_NAME });
  const ipText = typeof body.ip === 'string' ? body.ip.trim() : '';
  const p = parseTargets(ipText, { max: 1 });
  if (!p.ok || p.addresses.length !== 1 || p.addresses[0] !== ipText) throw new ConnectionError(400, 'Ungültige IP-Adresse: {detail}', { code: 'ip' }, { detail: ipText });
  const port = body.port === undefined || body.port === null || body.port === '' ? KNXIP_PORT : Number(body.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ConnectionError(400, 'Ungültiger Port: {detail}', { code: 'port' }, { detail: String(body.port) });
  if (body.nat !== undefined && typeof body.nat !== 'boolean') throw new ConnectionError(400, 'Ungültige Angabe „nat“.', { code: 'nat' });
  if (body.protocol !== undefined && !PROTOCOLS.includes(body.protocol)) throw new ConnectionError(400, 'Ungültige Angabe „protocol“.', { code: 'protocol' });
  return { name, ip: ipText, port, nat: body.nat === true, protocol: body.protocol ?? 'auto' };
}

export function createConnectionStore({ file, bak, dataDir, legacyFile = null, legacyBak = null, rename = fs.renameSync, lockStaleMs = LOCK_STALE_MS, lockWaitMs = lockStaleMs + 1000 }) {
  if (!file && !dataDir) throw new Error('createConnectionStore: file oder dataDir fehlt');
  const FILE = file ?? path.join(dataDir, 'connections.json');
  const BAK = bak ?? path.join(path.dirname(FILE), 'connections.bak.json');
  const LOCK = `${FILE.replace(/\.json$/, '')}.lock`;
  const DIR = path.dirname(FILE);
  let seen = signature(FILE);

  let warned = '';
  function load(strict = false) {
    let f = readFile(FILE, strict);
    if (!f) {
      f = readFile(BAK, strict);
      const sig = signature(FILE);
      if (f && sig && sig !== warned) { warned = sig; console.warn(`connections.json is damaged, the backup ${path.basename(BAK)} is used (maximum APDU length: taken over from the editor settings or 239 if the backup has none)`); }
    }
    const m = f?.monitors && typeof f.monitors === 'object' ? f.monitors : {};
    const { connections: _c, active: _a, monitors: _m, apduMax: _p, savedAt: _s, ...extra } = f ?? {};
    return { connections: clean(f?.connections ?? []), active: f?.active === CONNECTION_AUTO || validKey(f?.active) ? f.active : null,
      monitors: monitorsOf(m),
      apduMax: isApduMax(f?.apduMax) ? f.apduMax : null, extra };
  }

  function apduMax() {
    const own = load(true).apduMax;
    if (own !== null) return own;
    return apduMaxOf(readObject(legacyFile) ?? readObject(legacyBak) ?? {});
  }

  function lock() {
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
  const unlock = () => { try { fs.unlinkSync(LOCK); } catch { } };

  function write(state) {
    if (readFile(FILE, true)) fs.copyFileSync(FILE, BAK);
    const tmp = `${FILE}.tmp`;
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeSync(fd, JSON.stringify({ ...state.extra, connections: state.connections, active: state.active, monitors: state.monitors, ...(state.apduMax !== null && { apduMax: state.apduMax }), savedAt: now() }, null, 2));
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    rename(tmp, FILE);
    seen = signature(FILE);
  }

  function mutate(fn) {
    lock();
    try {
      const next = fn(load(true));
      if (next) write(next);
    } finally { unlock(); }
  }

  const dup = (list, c, except) => list.some((x) => x.id !== except && x.ip === c.ip && x.port === c.port);
  const duplicate = (c) => new ConnectionError(409, 'Diese Verbindung ({ip}:{port}) gibt es schon.', { code: 'duplicate' }, { ip: c.ip, port: c.port });

  const list = () => load().connections;
  const getActive = () => load().active;

  function add(input) {
    const c = checkConnection(input);
    const entry = { id: crypto.randomUUID(), ...c };
    mutate((s) => {
      if (dup(s.connections, c)) throw duplicate(c);
      return { ...s, connections: [...s.connections, entry] };
    });
    return entry;
  }

  function update(id, input) {
    let entry;
    mutate((s) => {
      const old = s.connections.find((x) => x.id === id);
      if (!old) throw new ConnectionError(404, 'Verbindung nicht gefunden.');
      const c = checkConnection({ ...old, ...(input && typeof input === 'object' ? input : {}) });
      if (dup(s.connections, c, id)) throw duplicate(c);
      entry = { id, ...c };
      const was = `tunnel:${old.ip}:${old.port}`;
      const follow = (k) => (k === was ? `tunnel:${c.ip}:${c.port}` : k);
      return { ...s, connections: s.connections.map((x) => (x.id === id ? entry : x)), active: follow(s.active), monitors: Object.fromEntries(Object.entries(s.monitors).map(([m, k]) => [m, follow(k)])) };
    });
    return entry;
  }

  function remove(id) {
    let old;
    mutate((s) => {
      old = s.connections.find((x) => x.id === id);
      if (!old) throw new ConnectionError(404, 'Verbindung nicht gefunden.');
      return { ...s, connections: s.connections.filter((x) => x.id !== id) };
    });
    return old;
  }

  function setActive(key) {
    if (key !== null && key !== CONNECTION_AUTO && !(typeof key === 'string' && ACTIVE_RE.test(key))) throw new ConnectionError(400, 'Ungültige Verbindung.', { code: 'active' });
    mutate((s) => (s.active !== key ? { ...s, active: key } : null));
    return key;
  }

  const getMonitorChoice = (id) => (validId(id) ? load().monitors[id] ?? null : null);

  function setMonitorChoice(id, key) {
    if (key === CONNECTION_AUTO) key = null;
    if (!validId(id) || (key !== null && !validMonitorKey(key))) throw new ConnectionError(400, 'Ungültige Verbindung.', { code: 'active' });
    mutate((s) => (s.monitors[id] !== key || !(id in s.monitors) ? { ...s, monitors: { ...s.monitors, [id]: key } } : null));
    return key;
  }

  function removeMonitorChoice(id) {
    if (!validId(id) || id === 'group' || id === 'busmon') return false;
    let removed = false;
    mutate((s) => {
      if (!(id in s.monitors)) return null;
      const { [id]: _gone, ...rest } = s.monitors;
      removed = true;
      return { ...s, monitors: rest };
    });
    return removed;
  }

  function setApduMax(v) {
    if (!isApduMax(v)) throw new ConnectionError(400, 'Ungültiger Wert: 0 (unbegrenzt) oder eine ganze Zahl von {min} bis {max} erwartet.', { code: 'invalid' }, { min: APDU_MAX_LIMITS[0], max: APDU_MAX_LIMITS[1] });
    mutate((s) => (s.apduMax !== v ? { ...s, apduMax: v } : null));
    return v;
  }

  function routingOwn(program, cardKey) {
    const v = load().extra.routingOwn?.[program]?.[cardKey];
    const m = typeof v === 'string' ? /^(\d{1,2})\.(\d{1,2})\.(\d{1,3})$/.exec(v) : null;
    return m && +m[1] <= 15 && +m[2] <= 15 && +m[3] <= 255 ? (+m[1] << 12) | (+m[2] << 8) | +m[3] : null;
  }
  function setRoutingOwn(program, cardKey, ia) {
    if (!['editor', 'devices'].includes(program) || !ACTIVE_RE.test(String(cardKey)) || !String(cardKey).startsWith('routing:')) throw new ConnectionError(400, 'Ungültige Verbindung.', { code: 'active' });
    mutate((s) => {
      const all = s.extra.routingOwn && typeof s.extra.routingOwn === 'object' ? s.extra.routingOwn : {};
      const mine = { ...(all[program] && typeof all[program] === 'object' ? all[program] : {}) };
      const text = ia === null ? null : `${(ia >> 12) & 0xf}.${(ia >> 8) & 0xf}.${ia & 0xff}`;
      if ((mine[cardKey] ?? null) === text) return null;
      if (text === null) delete mine[cardKey]; else mine[cardKey] = text;
      return { ...s, extra: { ...s.extra, routingOwn: { ...all, [program]: mine } } };
    });
    return ia;
  }

  const snapshot = () => { const { extra: _e, apduMax: stored, ...rest } = load(); return { ...rest, ...(stored !== null && { apduMax: stored }) }; };

  function watch(onChange, { debounceMs = 100, pollMs = 2000 } = {}) {
    try { fs.mkdirSync(DIR, { recursive: true }); } catch { }
    seen = signature(FILE);
    let timer = null;
    let stopped = false;
    const check = () => {
      timer = null;
      if (stopped) return;
      const current = signature(FILE);
      if (current === seen) return;
      seen = current;
      try { onChange(snapshot()); } catch { }
    };
    const kick = () => { if (!timer && !stopped) { timer = setTimeout(check, debounceMs); timer.unref?.(); } };
    let watcher = null;
    try {
      watcher = fs.watch(DIR, (_ev, name) => { if (!name || String(name) === path.basename(FILE)) kick(); });
      watcher.on('error', () => {});
      watcher.unref?.();
    } catch { }
    const poll = setInterval(kick, pollMs);
    poll.unref?.();
    return () => { stopped = true; clearTimeout(timer); clearInterval(poll); try { watcher?.close(); } catch { } };
  }

  return { list, add, update, remove, getActive, setActive, getMonitorChoice, setMonitorChoice, removeMonitorChoice, apduMax, setApduMax, routingOwn, setRoutingOwn, wayCap: () => wayCapOf({ apduMax: apduMax() }), snapshot, watch };
}
