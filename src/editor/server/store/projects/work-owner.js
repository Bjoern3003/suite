import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const LOCK = 'LOCK';
export const BEAT_MS = 3000;
export const SAME_PID_STALE_MS = 30000;
export const SAME_HOST_STALE_MS = 600000;
export const REMOTE_STALE_MS = 120000;
const FRESH_MS = 5000;
const SKEW_MS = 60000;
const TAKEOVER_STALE_MS = 10000;

const pidAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; }
};

export const lockFileOf = (workParent) => path.join(workParent, LOCK);

function readLock(file) {
  let raw;
  let mtime;
  try { raw = fs.readFileSync(file, 'utf8'); mtime = fs.statSync(file).mtimeMs; } catch (e) { return e?.code === 'ENOENT' ? null : { error: e }; }
  let owner = null;
  try { const o = JSON.parse(raw); if (o && typeof o === 'object') owner = o; } catch { }
  return { raw, owner, mtime };
}

const aliveTokens = new Set();
export function holdAlive(token) { aliveTokens.add(token); return () => { aliveTokens.delete(token); }; }
export function releaseOwnedLock(workParent, token) {
  const file = lockFileOf(workParent);
  const l = readLock(file);
  if (!l || l.error || !token || l.owner?.token !== token || l.owner.pid !== process.pid || l.owner.host !== os.hostname()) return false;
  try { fs.rmSync(file, { force: true }); } catch { return false; }
  try { fs.rmdirSync(workParent); } catch { }
  return true;
}

const futureSeen = new Map();

export function lockState(workParent, token, { now = Date.now() } = {}) {
  const l = readLock(lockFileOf(workParent));
  if (!l) return { state: 'none' };
  if (l.error) return { state: 'foreign', op: null };
  let age = now - l.mtime;
  const o = l.owner;
  if (o && o.token === token) return { state: 'mine', op: o.op, raw: l.raw };
  const sameHost = !!o && o.host === os.hostname();
  if (sameHost && o.pid === process.pid && aliveTokens.has(o.token)) return { state: 'foreign', op: o.op, token: o.token };
  if (sameHost && o.pid !== process.pid && !pidAlive(o.pid)) return { state: 'dead', op: o.op, raw: l.raw };
  if (age < -SKEW_MS && !sameHost) {
    const seen = futureSeen.get(lockFileOf(workParent));
    if (!seen || seen.mtime !== l.mtime) { futureSeen.set(lockFileOf(workParent), { mtime: l.mtime, at: now }); return { state: 'foreign', op: o?.op ?? null }; }
    if (now - seen.at >= 2 * BEAT_MS) return { state: 'dead', op: o?.op ?? null, raw: l.raw };
    return { state: 'foreign', op: o?.op ?? null };
  }
  if (!o) return { state: age < FRESH_MS ? 'foreign' : 'dead', op: null, raw: l.raw };
  let limit = REMOTE_STALE_MS;
  if (sameHost) limit = o.pid === process.pid ? SAME_PID_STALE_MS : SAME_HOST_STALE_MS;
  return { state: age < limit ? 'foreign' : 'dead', op: o.op, raw: l.raw };
}

const busy = (op) => Object.assign(new Error('Vorgang läuft'), { workBusy: true, op: op ?? null });
export const isWorkBusy = (e) => !!e?.workBusy;

function takeOver(workParent, token, staleRaw) {
  const file = lockFileOf(workParent);
  const tk = `${file}.takeover`;
  let fd;
  try { fd = fs.openSync(tk, 'wx'); } catch (e) {
    if (e?.code !== 'EEXIST') throw e;
    let age = 0;
    try { age = Date.now() - fs.statSync(tk).mtimeMs; } catch { }
    if (age > TAKEOVER_STALE_MS) { try { fs.rmSync(tk, { force: true }); } catch { } }
    return false;
  }
  try {
    fs.writeSync(fd, String(process.pid));
    fs.closeSync(fd);
    const again = readLock(file);
    if (again && !again.error && again.raw === staleRaw && lockState(workParent, token).state === 'dead') fs.rmSync(file, { force: true });
    return !readLock(file);
  } finally { try { fs.rmSync(tk, { force: true }); } catch { } }
}

const held = new Map();

export function acquireLock(workParent, token, op, { beatMs = BEAT_MS } = {}) {
  const file = lockFileOf(workParent);
  fs.mkdirSync(workParent, { recursive: true });
  const nonce = crypto.randomUUID();
  const body = JSON.stringify({ pid: process.pid, host: os.hostname(), token, nonce, op, since: Date.now() });
  let got = false;
  for (let i = 0; i < 4 && !got; i++) {
    let fd;
    try { fd = fs.openSync(file, 'wx'); } catch (e) {
      if (e?.code !== 'EEXIST') throw e;
      const st = lockState(workParent, token);
      if (st.state === 'foreign') throw busy(st.op);
      if (st.state === 'mine' && held.has(file)) throw busy(st.op);
      if (st.state === 'mine') { try { fs.rmSync(file, { force: true }); } catch { } continue; }
      if (st.state === 'dead' && !takeOver(workParent, token, st.raw)) { if (i === 3) throw busy(st.op); }
      continue;
    }
    let written = false;
    try { fs.writeSync(fd, body); written = true; } finally {
      fs.closeSync(fd);
      if (!written) { try { fs.rmSync(file, { force: true }); } catch { } }
    }
    held.set(file, nonce);
    got = true;
  }
  if (!got) throw busy(null);
  const mine = () => { const l = readLock(file); return !!l && !l.error && l.owner?.nonce === nonce; };
  const timer = setInterval(() => {
    const l = readLock(file);
    if (!l || (!l.error && l.owner?.nonce !== nonce)) { clearInterval(timer); return; }
    if (l.error) return;
    try { const t = new Date(); fs.utimesSync(file, t, t); } catch { }
  }, beatMs);
  timer.unref?.();
  return {
    nonce,
    check() { if (!mine()) throw Object.assign(new Error('Sperre verloren'), { workLost: true }); },
    release() {
      clearInterval(timer);
      try { if (mine()) fs.rmSync(file, { force: true }); } catch { }
      if (held.get(file) === nonce) held.delete(file);
      try { fs.rmdirSync(workParent); } catch { }
    },
  };
}
export const isWorkLost = (e) => !!e?.workLost;
