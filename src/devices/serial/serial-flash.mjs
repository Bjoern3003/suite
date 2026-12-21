import nodeFs from 'node:fs';
import { runCommand } from '../system/run-command.mjs';
import { normalizePath, modeArgs, sttyArgs, MODE_EXE, STTY_PATHS } from './serial-node.mjs';

export const SAVE_STATE_BYTE = 0x07;
export const SAVE_STATE_BAUD = 115200;
export const TOUCH_BAUD = 1200;

const code = (e) => String(e?.code ?? e?.name ?? 'error');
export const PORT_VANISHED = new Set(['ENOENT', 'ENXIO', 'ENODEV', 'EIO', 'ENOTTY', 'EBADF', 'ENOTDIR']);

async function openAndWrite({ path, baud, bytes, dropDtr = false, platform = process.platform, run = runCommand, fs = nodeFs, setTimer = setTimeout, clearTimer = clearTimeout, timeoutMs = 3000 }) {
  const steps = [];
  const target = normalizePath(path, platform);
  if (!target) return { ok: false, error: 'bad-path', steps };
  let timer;
  const deadline = new Promise((resolve) => { timer = setTimer(() => resolve('expired'), timeoutMs); timer?.unref?.(); });
  const step = (p) => Promise.race([Promise.resolve(p), deadline]).then((v) => { if (v === 'expired') throw Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }); return v; });
  let fh = null;
  let opening = null;
  try {
    if (platform === 'win32') {
      const args = modeArgs(target.name, 'rp2040').map((a) => (a.startsWith('BAUD=') ? `BAUD=${baud}` : (dropDtr && a === 'DTR=on' ? 'DTR=off' : a)));
      steps.push([MODE_EXE, ...args].join(' '));
      try { await step(run(MODE_EXE, args)); } catch (e) { if (code(e) === 'ETIMEDOUT') throw e; steps.push(`mode failed: ${code(e)}`); }
    } else {
      let stty = null;
      for (const c of STTY_PATHS) { try { await step(fs.promises.access(c)); stty = c; break; } catch (e) { if (code(e) === 'ETIMEDOUT') throw e; } }
      if (stty) {
        const args = sttyArgs(target.device, platform).map((a) => (a === '115200' ? String(baud) : (dropDtr && a === '-hupcl' ? 'hupcl' : a)));
        steps.push([stty, ...args].join(' '));
        try { await step(run(stty, args)); } catch (e) { if (code(e) === 'ETIMEDOUT') throw e; steps.push(`stty failed: ${code(e)}`); }
      }
    }
    const flags = platform === 'win32' ? 'r+' : (fs.constants.O_RDWR | (fs.constants.O_NOCTTY ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
    steps.push(`open ${target.device} @${baud}`);
    opening = Promise.resolve(fs.promises.open(target.device, flags));
    fh = await step(opening);
    if (bytes) {
      steps.push(`write 0x${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`);
      await step(fh.write(bytes, 0, bytes.length, null));
    }
    return { ok: true, error: null, steps };
  } catch (e) {
    steps.push(`error: ${code(e)}`);
    if (dropDtr && PORT_VANISHED.has(code(e))) { steps.push('port vanished = bootloader reboot'); return { ok: true, error: null, vanished: true, steps }; }
    return { ok: false, error: code(e), steps };
  } finally {
    clearTimer(timer);
    if (fh) { steps.push('close'); try { await Promise.race([Promise.resolve(fh.close()), new Promise((resolve) => { const t = setTimer(resolve, 1000); t?.unref?.(); })]); } catch { } }
    else if (opening) opening.then((late) => late?.close?.()).catch(() => {});
  }
}

export const sendSaveState = (opts) => openAndWrite({ ...opts, baud: SAVE_STATE_BAUD, bytes: Buffer.from([SAVE_STATE_BYTE]) });

export const touchBootloader = (opts) => openAndWrite({ ...opts, baud: TOUCH_BAUD, bytes: null, dropDtr: true });
