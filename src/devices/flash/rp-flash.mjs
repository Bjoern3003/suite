import nodeFs from 'node:fs';
import path from 'node:path';
import { runCommand } from '../system/run-command.mjs';
import { createDriveWatch } from '../drives/drive-watch.mjs';
import { parseUf2Info } from '../drives/drive-files.mjs';
import { sendSaveState as defaultSendSaveState, touchBootloader as defaultTouchBootloader } from '../serial/serial-flash.mjs';
import { parseUf2 } from './uf2.mjs';

export const INFO_FILE = 'INFO_UF2.TXT';
const SURE_OTHER = new Set(['openknx', 'ignored', 'foreign', 'not-ready']);
const CHIP_NAME = { rp2040: 'RP2040', rp2350: 'RP2350' };

export function createBootDriveFinder({ fs = nodeFs, platform = process.platform, run = runCommand, probeTimeoutMs = 1500 } = {}) {
  const watch = createDriveWatch({ fsImpl: fs, platform, run, probeTimeoutMs });
  const find = async () => {
    await watch.scan();
    const st = watch.status();
    if (st.errors.some((e) => !e.mount)) throw new Error(st.errors.find((e) => !e.mount).message);
    return watch.list().filter((d) => d.kind === 'bootloader').map((d) => ({ mount: d.mount, chip: d.chip, boardId: d.board ?? null }));
  };
  find.known = () => watch.status().seen.map((s) => s.mount);
  find.state = () => watch.status().seen.map((s) => ({ mount: s.mount, result: s.result }));
  find.forget = () => watch.forget();
  return find;
}

const norm = (m) => String(m ?? '').replace(/[\\/]+$/, '').toLowerCase();

const joinPath = (root, name) => (/[\\/]$/.test(root) ? `${root}${name}` : `${root}${root.includes('\\') ? '\\' : '/'}${name}`);
const safeName = (n) => { const b = path.basename(String(n ?? 'firmware.uf2').replace(/\\/g, '/')).replace(/[^A-Za-z0-9._-]/g, '_'); return /\.uf2$/i.test(b) ? b : `${b || 'firmware'}.uf2`; };

export async function flashRp({
  uf2, port = null, driveRoot = null, fileName = 'firmware.uf2', platform = process.platform, run = runCommand, fs = nodeFs, setTimer = setTimeout, clearTimer = clearTimeout,
  now = Date.now, onProgress = () => {}, sendSaveState = defaultSendSaveState, touchBootloader = defaultTouchBootloader, findBootDrives = null,
  settleMs = 1000, driveTimeoutMs = 20000, ejectTimeoutMs = 10000, pollMs = 500, quietMs = 1500, chunkBytes = 32768, matchDrive = null, knownMounts = [],
  confirmReboot = null, rebootTimeoutMs = 12000,
} = {}) {
  const steps = [];
  const progress = (p) => { try { onProgress(p); } catch { } };
  const fail = (error, extra = {}) => { steps.push(`fail: ${error}`); progress({ phase: 'done', ok: false, error }); return { ok: false, error, drive: null, bytes: 0, steps, info: null, ...extra }; };
  const sleep = (ms) => new Promise((resolve) => { const t = setTimer(resolve, ms); t?.unref?.(); });

  progress({ phase: 'check' });
  const info = parseUf2(uf2);
  if (!info.ok) return fail(info.error, { info });
  const chip = CHIP_NAME[info.chip];
  steps.push(`uf2 ${info.family}, ${info.blocks} blocks`);
  if (!driveRoot && !port) return fail('no-target', { info });
  const find = findBootDrives ?? createBootDriveFinder({ fs, platform, run });

  let drive = driveRoot;
  if (drive) {
    const v = await verifyDrive(drive);
    if (v.error) return fail(v.error, { info });
  } else {
    let first;
    try { first = await find(); } catch (e) { steps.push(`drives: ${e?.message ?? e}`); return fail('drives-unknown', { info }); }
    const blocked = new Set();
    const result = new Map();
    for (const e of knownMounts) { if (typeof e === 'string') blocked.add(norm(e)); else if (e?.mount) result.set(norm(e.mount), e.result ?? null); }
    if (typeof find.state === 'function') for (const e of find.state()) { const k = norm(e.mount); if (result.get(k) !== 'bootloader' || SURE_OTHER.has(e.result)) result.set(k, e.result ?? null); }
    else if (typeof find.known === 'function') for (const m of find.known()) blocked.add(norm(m));
    for (const d of first) result.set(norm(d.mount), 'bootloader');
    for (const [m, r] of result) if (matchDrive ? r === 'bootloader' : !SURE_OTHER.has(r)) blocked.add(m);
    steps.push(`drives before: ${[...result].map(([m, r]) => `${m}=${r}`).join(' ') || '-'}${blocked.size ? ` (never new: ${[...blocked].join(' ')})` : ''}`);
    const before = blocked;
    progress({ phase: 'prelude' });
    const a = await sendSaveState({ path: port, platform, run, fs, setTimer, clearTimer });
    steps.push(`save-state: ${a.ok ? 'ok' : a.error}`, ...a.steps.map((s) => `  ${s}`));
    await sleep(settleMs);
    progress({ phase: 'touch' });
    const b = await touchBootloader({ path: port, platform, run, fs, setTimer, clearTimer });
    steps.push(`touch-1200: ${b.ok ? 'ok' : b.error}`, ...b.steps.map((s) => `  ${s}`));
    if (!b.ok) return fail('touch-failed', { info, detail: b.error });
    progress({ phase: 'wait-drive' });
    const found = await waitForDrive(before);
    if (found.error) return fail(found.error, { info, ...(found.error === 'no-drive' ? { detail: platform } : {}) });
    drive = found.mount;
    const v = await verifyDrive(drive);
    if (v.error) return fail(v.error, { info });
  }

  const dest = joinPath(drive, safeName(fileName));
  steps.push(`copy ${dest}`);
  const total = uf2.length;
  let done = 0;
  let fh = null;
  let inLast = false;
  try {
    fh = await fs.promises.open(dest, 'w');
    for (let off = 0; off < total; off += chunkBytes) {
      const chunk = uf2.subarray(off, Math.min(off + chunkBytes, total));
      inLast = off > 0 && off + chunk.length >= total;
      await fh.write(chunk, 0, chunk.length, off);
      done = off + chunk.length;
      progress({ phase: 'copy', done, total });
    }
  } catch (e) {
    await fh?.close().catch(() => {});
    const gone = await driveGone(drive);
    if (inLast && gone) { done = total; steps.push(`last block: ${e?.code ?? e?.message ?? e}, drive gone`); return finishAfterReboot(); }
    return fail(gone ? 'drive-lost' : 'copy-failed', { drive, bytes: done, info, detail: String(e?.code ?? e?.message ?? e) });
  }
  try { if (typeof fh.sync === 'function') await fh.sync(); } catch { }
  try { await fh.close(); } catch { }

  progress({ phase: 'eject' });
  const ejected = await waitUntil(() => driveGone(drive), ejectTimeoutMs);
  if (!ejected) return fail('no-reboot', { drive, bytes: done, info });
  steps.push('drive gone');
  return finishAfterReboot();

  async function finishAfterReboot() {
    if (confirmReboot) {
      progress({ phase: 'confirm' });
      const back = await waitUntil(async () => { try { return !!(await confirmReboot()); } catch { return false; } }, rebootTimeoutMs);
      if (!back) { steps.push('reboot not confirmed'); return fail('unconfirmed', { drive, bytes: done, info, unconfirmed: true }); }
      steps.push('device back');
    }
    progress({ phase: 'done', ok: true, bytes: done });
    return { ok: true, error: null, drive, bytes: done, steps, info };
  }

  async function verifyDrive(root) {
    let text;
    try { text = String(await fs.promises.readFile(joinPath(root, INFO_FILE), 'utf8')); } catch { return { error: 'bad-drive' }; }
    const u = parseUf2Info(text);
    if (!u) return { error: 'bad-drive' };
    if (u.chip && u.chip !== chip) return { error: 'chip-mismatch' };
    return { chip: u.chip };
  }

  async function driveGone(root) {
    try { await fs.promises.stat(joinPath(root, INFO_FILE)); return false; } catch (e) { return e?.code === 'ENOENT' || e?.code === 'ENOTDIR' || e?.code === 'ENXIO' || e?.code === 'EIO' || e?.code === 'UNKNOWN'; }
  }

  async function waitUntil(fn, ms) {
    const end = now() + ms;
    for (;;) {
      if (await fn()) return true;
      if (now() >= end) return false;
      await sleep(pollMs);
    }
  }

  async function waitForDrive(before) {
    const end = now() + driveTimeoutMs;
    let first = null;
    let firstAt = 0;
    let lastSeen = '';
    for (;;) {
      find.forget?.();
      const fresh = (await find().catch(() => [])).filter((d) => !before.has(norm(d.mount)));
      if (typeof find.state === 'function') {
        const text = find.state().map((e) => `${e.mount}=${e.result}${before.has(norm(e.mount)) ? '!' : ''}`).join(' ');
        if (text !== lastSeen) { lastSeen = text; steps.push(`wait: ${text || '-'}`); }
      }
      if (matchDrive) {
        const hit = fresh.filter((d) => { try { return !!matchDrive({ ...d }); } catch { return false; } });
        if (hit.length === 1) return { mount: hit[0].mount };
        if (hit.length > 1) return { error: 'ambiguous-drive' };
      } else if (fresh.length) {
        if (fresh.length > 1 || (fresh[0].chip && fresh[0].chip !== chip)) return { error: 'ambiguous-drive' };
        if (first !== fresh[0].mount) { if (first !== null) return { error: 'ambiguous-drive' }; first = fresh[0].mount; firstAt = now(); }
        if (now() - firstAt >= quietMs) return { mount: first };
      } else first = null;
      if (first === null && now() >= end) return { error: 'no-drive' };
      await sleep(pollMs);
    }
  }
}
