import dgram from 'node:dgram';
import os from 'node:os';
import { MDNS_PORT, MDNS_GROUP, SERVICE_NAME, TYPE, buildQuery, buildMessage, parseMessage, sameName, txtToDevice, isEncodableName } from './mdns-codec.mjs';

const SEEN_REFRESH_MS = 10000;
const ASK_AGAIN_MS = 5000;
const MAX_ENTRIES = 256;
const MAX_ASK_PER_MESSAGE = 16;

const ipToInt = (ip) => String(ip).split('.').reduce((n, p) => ((n << 8) | (Number(p) & 255)) >>> 0, 0);

export const NO_MULTICAST_NAMES = /^(utun|awdl|llw|gif|stf|ipsec|ppp|anpi)\d*$/i;

export function listInterfaces({ networkInterfaces = os.networkInterfaces } = {}) {
  const out = [];
  for (const [name, list] of Object.entries(networkInterfaces() ?? {})) {
    if (NO_MULTICAST_NAMES.test(name)) continue;
    for (const a of list ?? []) {
      if (a.netmask === '255.255.255.255') continue;
      if ((a.family === 'IPv4' || a.family === 4) && !a.internal) out.push({ name, address: a.address, netmask: a.netmask ?? '255.255.255.0' });
    }
  }
  return out;
}

const defaultSocket = () => dgram.createSocket({ type: 'udp4', reuseAddr: true });

export function createMdnsBrowser({
  createSocket = defaultSocket, interfaces = listInterfaces, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
  queryIntervalMs = 30000, initialRepeatMs = 1000, maxTtlSeconds = 120, service = SERVICE_NAME, port = MDNS_PORT, group = MDNS_GROUP,
} = {}) {
  const instances = new Map();
  const hosts = new Map();
  const known = new Map();
  const asked = new Map();
  const listeners = { change: new Set(), status: new Set() };
  let socket = null;
  let generation = 0;
  let joined = [];
  let errors = [];
  let expiryTimer = null;
  let queryTimer = null;
  let repeatTimer = null;

  const status = () => ({ running: !!socket, interfaces: joined.map(({ name, address }) => ({ name, address })), errors: errors.map(({ interface: i, message }) => ({ interface: i, message })) });
  const emit = (type, payload) => { for (const fn of [...listeners[type]]) { try { fn(payload); } catch { } } };
  const noteError = (iface, e, kind = 'other') => {
    const message = e?.message ?? String(e);
    if (errors.some((x) => x.interface === iface && x.message === message)) return false;
    errors.push({ interface: iface, message, kind });
    if (errors.length > 20) errors.shift();
    return true;
  };
  const clearErrors = (iface, kind) => { const n = errors.length; errors = errors.filter((x) => !(x.interface === iface && x.kind === kind)); return errors.length !== n; };
  const timer = (fn, ms) => { const h = setTimer(fn, ms); h?.unref?.(); return h; };
  const ttlMs = (ttl) => Math.min(ttl, maxTtlSeconds) * 1000;

  const suffix = `.${service}`.toLowerCase();
  const labelOf = (fqdn) => (fqdn.toLowerCase().endsWith(suffix) ? fqdn.slice(0, fqdn.length - suffix.length) : fqdn).replace(/\\(.)/g, '$1');

  function derive(inst) {
    if (!inst.ptr) return null;
    const f = txtToDevice(inst.txt?.entries ?? {});
    const instance = labelOf(inst.fqdn);
    const targetHost = inst.srv?.host ?? null;
    const addresses = targetHost ? [...(hosts.get(targetHost.toLowerCase())?.keys() ?? [])].sort((a, b) => ipToInt(a) - ipToInt(b)) : [];
    const iface = addresses.map(ifaceOf).find(Boolean) ?? inst.iface;
    return {
      id: f.serial ?? instance, instance, hostname: targetHost ? targetHost.replace(/\.local$/i, '') : null, addresses, interface: iface,
      serial: f.serial, firmware: f.firmware, version: f.version, address: f.address, otaPort: f.otaPort, configured: f.configured, lastSeen: inst.seen,
    };
  }

  function devices() {
    const out = new Map();
    for (const inst of instances.values()) {
      const d = derive(inst);
      if (d && (!out.has(d.id) || out.get(d.id).lastSeen < d.lastSeen)) out.set(d.id, d);
    }
    return out;
  }

  const fingerprint = (d) => JSON.stringify({ ...d, lastSeen: 0 });

  function refresh() {
    const t = now();
    for (const [key, inst] of instances) {
      if (inst.ptr && inst.ptr.expires <= t) inst.ptr = null;
      if (inst.srv && inst.srv.expires <= t) inst.srv = null;
      if (inst.txt && inst.txt.expires <= t) inst.txt = null;
      if (!inst.ptr && !inst.srv && !inst.txt) instances.delete(key);
    }
    for (const [host, addrs] of hosts) {
      for (const [a, v] of addrs) if (v.expires <= t) addrs.delete(a);
      if (!addrs.size) hosts.delete(host);
    }
    const current = devices();
    for (const [id, d] of known) {
      if (!current.has(id)) { known.delete(id); emit('change', { type: 'removed', device: d.device }); }
    }
    for (const [id, d] of current) {
      const before = known.get(id);
      if (!before) { known.set(id, { json: fingerprint(d), emitted: d.lastSeen, device: d }); emit('change', { type: 'added', device: d }); continue; }
      const changed = before.json !== fingerprint(d);
      if (changed || d.lastSeen - before.emitted >= SEEN_REFRESH_MS) {
        known.set(id, { json: fingerprint(d), emitted: d.lastSeen, device: d });
        emit('change', { type: 'updated', device: d });
      }
    }
    scheduleExpiry();
  }

  function scheduleExpiry() {
    if (expiryTimer) { clearTimer(expiryTimer); expiryTimer = null; }
    if (!socket) return;
    let next = Infinity;
    for (const inst of instances.values()) for (const e of [inst.ptr, inst.srv, inst.txt]) if (e) next = Math.min(next, e.expires);
    for (const addrs of hosts.values()) for (const v of addrs.values()) next = Math.min(next, v.expires);
    if (next === Infinity) return;
    expiryTimer = timer(() => { expiryTimer = null; refresh(); }, Math.min(Math.max(next - now(), 50), 2 ** 31 - 1));
  }

  const ifaceOf = (address) => {
    const a = ipToInt(address);
    const hit = joined.find((i) => (ipToInt(i.address) & ipToInt(i.netmask)) === (a & ipToInt(i.netmask)));
    return hit?.name ?? null;
  };

  function instanceFor(name, t, iface) {
    const key = name.toLowerCase();
    let inst = instances.get(key);
    if (!inst) {
      if (instances.size >= MAX_ENTRIES) instances.delete(instances.keys().next().value);
      inst = { fqdn: name, ptr: null, srv: null, txt: null, seen: t, iface }; instances.set(key, inst);
    }
    return inst;
  }

  function handle(buffer, rinfo) {
    try { processMessage(buffer, rinfo); } catch (e) { if (noteError(null, e)) emit('status', status()); }
  }

  function processMessage(buffer, rinfo) {
    let msg;
    try { msg = parseMessage(buffer); } catch { return; }
    if (!msg.response || msg.rcode !== 0) return;
    const t = now();
    const iface = rinfo?.address ? ifaceOf(rinfo.address) : null;
    const records = [...msg.answers, ...msg.additionals];
    const seenAddrs = new Map();
    for (const r of records) {
      const expires = t + ttlMs(r.ttl);
      if (r.type === TYPE.PTR && sameName(r.name, service)) {
        const target = r.data.target;
        if (!target.toLowerCase().endsWith(suffix)) continue;
        if (r.ttl === 0) { instances.delete(target.toLowerCase()); continue; }
        const inst = instanceFor(target, t, iface);
        inst.ptr = { expires };
        inst.seen = t;
        if (iface) inst.iface = iface;
      } else if ((r.type === TYPE.SRV || r.type === TYPE.TXT) && r.name.toLowerCase().endsWith(suffix)) {
        if (r.ttl === 0) { const inst = instances.get(r.name.toLowerCase()); if (inst) inst[r.type === TYPE.SRV ? 'srv' : 'txt'] = null; continue; }
        const inst = instanceFor(r.name, t, iface);
        if (r.type === TYPE.SRV) inst.srv = { host: r.data.target, port: r.data.port, expires };
        else inst.txt = { entries: r.data.entries, expires };
        if (inst.ptr) { inst.seen = t; if (iface) inst.iface = iface; }
      } else if (r.type === TYPE.A) {
        const key = r.name.toLowerCase();
        let addrs = hosts.get(key);
        if (r.ttl === 0) { addrs?.delete(r.data.address); continue; }
        if (!addrs) {
          if (hosts.size >= MAX_ENTRIES) hosts.delete(hosts.keys().next().value);
          addrs = new Map(); hosts.set(key, addrs);
        }
        addrs.set(r.data.address, { expires, seen: t });
        if (!seenAddrs.has(key)) seenAddrs.set(key, new Set());
        seenAddrs.get(key).add(r.data.address);
        if (r.cacheFlush) {
          for (const [a, v] of addrs) if (!seenAddrs.get(key).has(a) && v.seen <= t - 1000) addrs.delete(a);
        }
      }
    }
    const questions = [];
    for (const inst of instances.values()) {
      if (!inst.ptr) continue;
      if (!inst.srv) questions.push({ name: inst.fqdn, type: TYPE.SRV });
      if (!inst.txt) questions.push({ name: inst.fqdn, type: TYPE.TXT });
      if (inst.srv && !hosts.has(inst.srv.host.toLowerCase())) questions.push({ name: inst.srv.host, type: TYPE.A });
    }
    askOnce(questions.slice(0, MAX_ASK_PER_MESSAGE), t);
    refresh();
  }

  function askOnce(questions, t) {
    const fresh = questions.filter((q) => {
      if (!isEncodableName(q.name)) return false;
      const k = `${q.type}:${q.name.toLowerCase()}`;
      if ((asked.get(k) ?? -Infinity) > t - ASK_AGAIN_MS) return false;
      asked.set(k, t);
      return true;
    });
    if (fresh.length) sendAll(buildMessage({ response: false, questions: fresh }));
    if (asked.size > 200) for (const [k, v] of asked) if (v < t - ASK_AGAIN_MS) asked.delete(k);
  }

  const sendQueue = [];
  let sending = false;

  function pump() {
    if (sending) return;
    const job = sendQueue.shift();
    if (!job) return;
    if (job.gen !== generation || !socket) { pump(); return; }
    sending = true;
    let done = false;
    const name = job.iface?.name ?? null;
    const next = () => { if (done) return; done = true; if (job.gen !== generation) return; sending = false; pump(); };
    const fail = (e) => { if (job.gen === generation && noteError(name, e, 'send')) emit('status', status()); };
    try {
      if (job.iface) socket.setMulticastInterface(job.iface.address);
      socket.send(job.packet, 0, job.packet.length, port, group, (err) => {
        if (job.gen !== generation) return;
        if (err) fail(err); else if (clearErrors(name, 'send')) emit('status', status());
        next();
      });
    } catch (e) { fail(e); next(); }
  }

  function sendAll(packet) {
    if (!socket) return;
    for (const iface of joined.length ? joined : [null]) sendQueue.push({ packet, iface, gen: generation });
    pump();
  }

  function query() { sendAll(buildQuery(service)); }

  function syncInterfaces() {
    const s = socket;
    let changed = false;
    let wanted;
    try {
      wanted = typeof interfaces === 'function' ? interfaces() : interfaces;
      changed = clearErrors(null, 'iface');
    } catch (e) {
      return noteError(null, e, 'iface');
    }
    const byAddress = new Map(wanted.map((i) => [i.address, i]));
    for (const i of [...joined]) {
      if (byAddress.has(i.address)) continue;
      try { s.dropMembership?.(group, i.address); } catch { }
      joined = joined.filter((j) => j !== i);
      clearErrors(i.name, 'send');
      changed = true;
    }
    for (const i of wanted) {
      if (joined.some((j) => j.address === i.address)) continue;
      try { s.addMembership(group, i.address); joined.push(i); clearErrors(i.name, 'join'); changed = true; } catch (e) { changed = noteError(i.name, e, 'join') || changed; }
    }
    const names = new Set(wanted.map((i) => i.name));
    const before = errors.length;
    errors = errors.filter((x) => !(x.kind === 'join' && !names.has(x.interface)));
    const renewed = joined.map((j) => byAddress.get(j.address) ?? j);
    if (renewed.some((j, k) => j.name !== joined[k].name)) changed = true;
    joined = renewed;
    return changed || errors.length !== before;
  }

  function loop() {
    queryTimer = timer(() => {
      if (!socket) return;
      if (syncInterfaces()) emit('status', status());
      query();
      loop();
    }, queryIntervalMs);
  }

  async function start() {
    if (socket) return status();
    errors = [];
    joined = [];
    const s = createSocket();
    socket = s;
    s.on('message', handle);
    try {
      await new Promise((resolve, reject) => { s.once('error', reject); s.bind(port, () => { s.removeListener('error', reject); resolve(); }); });
    } catch (e) {
      socket = null;
      try { s.close(); } catch { }
      noteError(null, e);
      emit('status', status());
      throw e;
    }
    s.on('error', (e) => { if (socket === s && noteError(null, e)) emit('status', status()); });
    try { s.setMulticastTTL(255); } catch (e) { noteError(null, e); }
    syncInterfaces();
    query();
    repeatTimer = timer(() => { repeatTimer = null; query(); }, initialRepeatMs);
    loop();
    emit('status', status());
    return status();
  }

  function stop() {
    for (const h of [expiryTimer, queryTimer, repeatTimer]) if (h) clearTimer(h);
    expiryTimer = queryTimer = repeatTimer = null;
    const s = socket;
    socket = null;
    generation += 1;
    sendQueue.length = 0;
    sending = false;
    joined = [];
    if (s) { try { s.close(); } catch { } }
    for (const [id, d] of known) { known.delete(id); emit('change', { type: 'removed', device: d.device }); }
    instances.clear();
    hosts.clear();
    asked.clear();
    emit('status', status());
  }

  const on = (type, fn) => { if (!listeners[type]) throw new Error(`Unbekanntes Ereignis: ${type}`); listeners[type].add(fn); return () => listeners[type].delete(fn); };
  const list = () => [...devices().values()].sort((a, b) => (a.hostname ?? a.instance).localeCompare(b.hostname ?? b.instance) || a.id.localeCompare(b.id));

  return { start, stop, query, list, status, on };
}
