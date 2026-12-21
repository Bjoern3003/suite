import fs from 'node:fs';
import { parseSupportFile, parseUf2Info } from './drive-files.mjs';
import { runCommand, REG_EXE, MOUNT_PATH } from '../system/run-command.mjs';

export const SUPPORT_FILE = 'Support.txt';
export const UF2_FILE = 'INFO_UF2.TXT';
const MAX_BYTES = 16 * 1024;
const MOUNT_PARENTS = ['/media/', '/run/media/', '/mnt/'];
const LINUX_TYPES = new Set(['vfat', 'exfat', 'msdos', 'fuseblk']);
const MAC_SKIP_TYPES = new Set(['apfs', 'hfs', 'smbfs', 'nfs', 'afpfs', 'webdav', 'autofs', 'devfs', 'nullfs', 'cd9660', 'cddafs', 'udf', 'ftp', 'acfs', 'fdesc', 'synthfs', 'tmpfs', 'ntfs']);
const NETWORK_CACHE_MS = 10_000;
const TIMEOUT = Symbol('timeout');
const NOT_READY = new Set(['EIO', 'ENXIO', 'ENODEV', 'EBUSY', 'EPERM', 'EACCES', 'UNKNOWN', 'ENOMEDIUM', 'EROFS']);
const outcome = (e) => (NOT_READY.has(e?.code) ? { result: 'not-ready', detail: e.code } : { result: 'error', detail: e?.code ?? e?.message });

export function parseMounts(text) {
  const unescape = (s) => s.replace(/\\([0-7]{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8)));
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    const p = line.trim().split(/\s+/);
    if (p.length >= 3) out.push({ device: unescape(p[0]), mount: unescape(p[1]), type: p[2] });
  }
  return out;
}

export function parseMacMount(text) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    const m = /^(.+?) on (\/.*?) \(([^,)]+)(?:,[^)]*)?\)\s*$/.exec(line.trim());
    if (m) out.push({ device: m[1], mount: m[2], type: m[3].trim() });
  }
  return out;
}

export async function networkDriveLetters(run = runCommand) {
  let text = '';
  try { text = await run(REG_EXE, ['query', 'HKCU\\Network']); } catch (e) { text = String(e?.stdout ?? ''); }
  return new Set([...text.matchAll(/\\Network\\([A-Za-z])\s*$/gm)].map((m) => m[1].toUpperCase()));
}

export async function candidateRoots({ fsImpl = fs, platform = process.platform, run = runCommand, networkLetters = new Set() } = {}) {
  if (platform === 'win32') return Array.from({ length: 23 }, (_, i) => String.fromCharCode(68 + i)).filter((l) => !networkLetters.has(l)).map((l) => `${l}:\\`);
  if (platform === 'darwin') return parseMacMount(await run(MOUNT_PATH, [])).filter((m) => !MAC_SKIP_TYPES.has(m.type.toLowerCase()) && m.mount.startsWith('/Volumes/')).map((m) => m.mount);
  if (platform === 'linux') {
    const mounts = parseMounts(await fsImpl.promises.readFile('/proc/mounts', 'utf8'));
    return mounts.filter((m) => LINUX_TYPES.has(m.type) && MOUNT_PARENTS.some((p) => m.mount.startsWith(p))).map((m) => m.mount);
  }
  return [];
}

const join = (root, name) => (/[\\/]$/.test(root) ? `${root}${name}` : `${root}${root.includes('\\') ? '\\' : '/'}${name}`);

export function createDriveWatch({
  fsImpl = fs, platform = process.platform, run = runCommand, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, intervalMs = 1000, probeTimeoutMs = 1500, maxPending = 2,
} = {}) {
  const devices = new Map();
  const known = new Map();
  const pending = new Set();
  const listeners = { change: new Set(), status: new Set() };
  let seen = [];
  let errors = [];
  let running = false;
  let timer = null;
  let scanning = null;
  let lastStatus = '';
  let gen = 0;
  let rootsPending = false;
  let network = { at: -Infinity, letters: new Set() };

  const emit = (type, payload) => { for (const fn of [...listeners[type]]) { try { fn(payload); } catch { } } };
  const status = () => ({ running, platform, seen: seen.map((s) => ({ ...s })), errors: errors.map((e) => ({ ...e })) });

  const race = (promise) => new Promise((resolve) => {
    const t = setTimer(() => resolve(TIMEOUT), probeTimeoutMs);
    t?.unref?.();
    promise.then((v) => { clearTimer(t); resolve({ value: v }); }, (e) => { clearTimer(t); resolve({ error: e }); });
  });

  async function readHead(file) {
    const fh = await fsImpl.promises.open(file, 'r');
    try {
      const buf = Buffer.alloc(MAX_BYTES);
      const { bytesRead } = await fh.read(buf, 0, MAX_BYTES, 0);
      return buf.subarray(0, bytesRead).toString('utf8');
    } finally { await fh.close().catch(() => {}); }
  }

  async function probe(root) {
    let sig;
    try { sig = signature(await fsImpl.promises.stat(root)); } catch (e) { if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') return null; return outcome(e); }
    const r = await probeFiles(root);
    return r.result === 'openknx' || r.result === 'bootloader' || r.result === 'ignored' || r.result === 'foreign' ? { ...r, sig, uf2: await hasUf2(root) } : r;
  }

  async function probeFiles(root) {
    let foreign = false;
    for (const [name, parse, build] of [[SUPPORT_FILE, parseSupportFile, buildOpenknx], [UF2_FILE, parseUf2Info, buildBootloader]]) {
      let text;
      try { text = await readHead(join(root, name)); } catch (e) {
        if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') continue;
        return outcome(e);
      }
      const info = parse(text);
      if (info) return { result: info.kind ?? build.kind, device: build(root, info) };
      foreign = true;
    }
    return { result: foreign ? 'foreign' : 'ignored' };
  }

  const signature = (st) => `${st?.dev ?? ''}:${st?.ino ?? ''}`;

  async function hasUf2(root) { try { await fsImpl.promises.stat(join(root, UF2_FILE)); return true; } catch { return false; } }

  async function alive(root) {
    try { const sig = signature(await fsImpl.promises.stat(root)); return { sig, uf2: await hasUf2(root) }; } catch (e) { if (e?.code === 'ENOENT' || e?.code === 'ENOTDIR') return null; throw e; }
  }

  function buildOpenknx(root, info) {
    return {
      id: `drive:${root}`, source: 'drive', mount: root, kind: 'openknx', state: 'ok', serial: info.serial, firmwareName: info.firmwareName, firmwareVersion: info.firmwareVersion,
      firmwareNumber: info.firmwareNumber, individualAddress: info.individualAddress, configured: info.configured, applicationNumber: info.applicationNumber,
      applicationVersion: info.applicationVersion, board: info.board, cpuMode: info.cpuMode, chip: null, bootloader: null,
    };
  }
  buildOpenknx.kind = 'openknx';
  function buildBootloader(root, info) {
    return {
      id: `drive:${root}`, source: 'drive', mount: root, kind: 'bootloader', state: 'bootloader', serial: null, firmwareName: null, firmwareVersion: null, firmwareNumber: null,
      individualAddress: null, configured: null, applicationNumber: null, applicationVersion: null, board: info.boardId, cpuMode: null, chip: info.chip,
      bootloader: { version: info.version, model: info.model, boardId: info.boardId },
    };
  }
  buildBootloader.kind = 'bootloader';

  const sameDevice = (a, b) => JSON.stringify({ ...a, since: 0 }) === JSON.stringify({ ...b, since: 0 });

  async function findRoots() {
    if (rootsPending) return { keep: true };
    rootsPending = true;
    const op = (async () => {
      let letters = network.letters;
      if (platform === 'win32' && now() - network.at > NETWORK_CACHE_MS) { letters = await networkDriveLetters(run); network = { at: now(), letters }; }
      return candidateRoots({ fsImpl, platform, run, networkLetters: letters });
    })();
    op.finally(() => { rootsPending = false; }).catch(() => {});
    const r = await race(op);
    if (r === TIMEOUT) return { keep: true, error: { message: 'candidate roots: timeout' } };
    if (r.error) return { roots: [], error: { message: `${r.error?.code ?? ''} ${r.error?.message ?? r.error}`.trim() } };
    return { roots: r.value };
  }

  function scan() {
    if (scanning) return scanning;
    const myGen = gen;
    const mine = (async () => {
      const nextErrors = [];
      const found = await findRoots();
      if (found.error) nextErrors.push(found.error);
      const roots = found.roots ?? [];
      const nextSeen = [];
      const present = new Set();
      const results = [];
      for (const root of roots) {
        if (myGen !== gen) return;
        if (pending.has(root) || pending.size >= maxPending) { results.push({ root, skipped: true }); continue; }
        pending.add(root);
        const wasKnown = known.has(root);
        const op = wasKnown
          ? alive(root).then((a) => { if (a === null) return null; const k = known.get(root); return k && k.sig === a.sig && k.uf2 === a.uf2 ? { cached: k } : probe(root); })
          : probe(root);
        op.finally(() => pending.delete(root)).catch(() => {});
        results.push({ root, r: await race(op), wasKnown });
      }
      if (myGen !== gen) return;
      for (const { root, r, skipped, wasKnown } of results) {
        if (skipped) { nextSeen.push({ mount: root, result: 'skipped', detail: null }); if (devices.has(root)) present.add(root); continue; }
        if (r === TIMEOUT) { nextSeen.push({ mount: root, result: 'timeout', detail: null }); if (devices.has(root)) present.add(root); continue; }
        if (r.error) {
          if (wasKnown) known.delete(root);
          nextSeen.push({ mount: root, result: 'error', detail: r.error?.code ?? r.error?.message ?? null });
          nextErrors.push({ mount: root, message: String(r.error?.message ?? r.error) });
          continue;
        }
        let p = r.value;
        if (p?.cached) p = p.cached;
        else if (wasKnown) known.delete(root);
        if (!p) continue;
        if (!r.value.cached && ['openknx', 'bootloader', 'ignored', 'foreign'].includes(p.result)) known.set(root, p);
        nextSeen.push({ mount: root, result: p.result, detail: p.detail ?? null });
        if (p.result === 'error') nextErrors.push({ mount: root, message: String(p.detail ?? 'error') });
        if (!p.device) continue;
        present.add(root);
        const old = devices.get(root);
        const device = { ...p.device, since: old?.since ?? now() };
        devices.set(root, device);
        if (!old) emit('change', { type: 'added', device: { ...device } });
        else if (!sameDevice(old, device)) emit('change', { type: 'updated', device: { ...device } });
      }
      if (!found.keep) for (const root of [...known.keys()]) if (!roots.includes(root)) known.delete(root);
      for (const [root, device] of [...devices]) {
        if (present.has(root) || found.keep) continue;
        devices.delete(root);
        emit('change', { type: 'removed', device: { ...device } });
      }
      if (found.keep) { seen = seen.length ? seen : nextSeen; } else seen = nextSeen;
      errors = nextErrors;
      const st = status();
      const text = JSON.stringify(st);
      if (text !== lastStatus) { lastStatus = text; emit('status', st); }
    })().finally(() => { if (scanning === mine) scanning = null; });
    scanning = mine;
    return mine;
  }

  function schedule() {
    if (!running) return;
    const myGen = gen;
    timer = setTimer(() => { scan().catch(() => {}).finally(() => { if (myGen === gen) schedule(); }); }, intervalMs);
    timer?.unref?.();
  }

  return {
    async start() {
      if (running) return status();
      running = true;
      const myGen = gen;
      await scan().catch(() => {});
      if (myGen === gen && running) schedule();
      return status();
    },
    stop() {
      running = false;
      gen += 1;
      scanning = null;
      if (timer) clearTimer(timer);
      timer = null;
      for (const [, device] of [...devices]) emit('change', { type: 'removed', device: { ...device } });
      devices.clear();
      known.clear();
      seen = [];
    },
    list: () => [...devices.values()].map((d) => ({ ...d })),
    status, scan,
    forget: () => { known.clear(); },
    on: (type, fn) => { listeners[type].add(fn); return () => listeners[type].delete(fn); },
  };
}
