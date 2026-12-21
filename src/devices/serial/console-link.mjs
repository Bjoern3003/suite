import nodeFs from 'node:fs';
import { normalizePath, sttyArgs, STTY_PATHS, BAUD } from './serial-node.mjs';
import { needsDtr } from '../usb/usb-ids.mjs';
import { runCommand } from '../system/run-command.mjs';
import { createBridgePort } from './bridge-port.mjs';

const BUSY = new Set(['EBUSY', 'EACCES', 'EPERM']);
const GONE = new Set(['ENOENT', 'ENXIO', 'ENODEV', 'EIO', 'ENOTTY']);
const codeOf = (e) => String(e?.code ?? e?.name ?? 'error');
const openError = (code, detail) => Object.assign(new Error(detail || code), { code, detail: detail || code });

export async function openConsoleLink({
  path, chip = null, kind = null, platform = process.platform, createPort = createBridgePort, fs = nodeFs, run = runCommand, setTimer = setTimeout, pollMs = 40, onData = () => {}, onEnd = () => {},
} = {}) {
  const target = normalizePath(path, platform);
  if (!target) throw openError('EBADPATH', 'bad-path');
  let closed = false;
  let ended = false;
  const end = (reason) => { if (closed || ended) return; ended = true; onEnd(reason); };

  if (platform === 'win32') {
    const port = createPort({ path: target.name });
    try { await port.open({ baudRate: BAUD, dtr: needsDtr(chip, kind) }); } catch (e) {
      const msg = String(e?.message ?? e);
      if (/^busy:/.test(msg)) throw openError('EACCES', msg);
      if (/does not exist|nicht vorhanden|ENOENT/i.test(msg)) throw openError('ENOENT', msg);
      throw openError('EOPEN', msg.replace(/^open-failed:\s*/, '').slice(0, 160));
    }
    const reader = port.readable?.getReader();
    (async () => {
      try {
        for (;;) {
          const r = await reader.read();
          if (r.done) { end('ENODEV'); return; }
          if (r.value?.length) onData(r.value);
        }
      } catch (e) { end(String(e?.message ?? e).slice(0, 120) || 'ENODEV'); }
    })();
    return {
      async write(bytes) { const w = port.writable?.getWriter(); if (!w) throw openError('ENODEV', 'not open'); await w.write(Buffer.from(bytes)); },
      async close() { closed = true; await Promise.resolve().then(() => port.close()).catch(() => {}); },
    };
  }

  let stty = null;
  for (const candidate of STTY_PATHS) { try { await fs.promises.access(candidate); stty = candidate; break; } catch { } }
  if (stty) { try { await run(stty, sttyArgs(target.device, platform)); } catch { } }
  const flags = fs.constants.O_RDWR | (fs.constants.O_NOCTTY ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
  let fh;
  try { fh = await fs.promises.open(target.device, flags); } catch (e) {
    const c = codeOf(e);
    throw openError(BUSY.has(c) ? 'EACCES' : GONE.has(c) ? 'ENOENT' : 'EOPEN', `${c}`);
  }
  const wait = (ms) => new Promise((resolve) => { const h = setTimer(resolve, ms); h?.unref?.(); });
  (async () => {
    const buf = Buffer.alloc(4096);
    try {
      while (!closed && !ended) {
        let n = 0;
        try { n = (await fh.read(buf, 0, buf.length, null)).bytesRead; } catch (e) { if (codeOf(e) !== 'EAGAIN') throw e; }
        if (n > 0) onData(new Uint8Array(buf.subarray(0, n)));
        else await wait(pollMs);
      }
    } catch (e) { end(codeOf(e)); }
  })();
  return {
    async write(bytes) {
      const out = Buffer.from(bytes);
      for (let attempt = 0; ; attempt += 1) {
        try { await fh.write(out, 0, out.length, null); return; } catch (e) { if (codeOf(e) !== 'EAGAIN' || attempt >= 20) throw e; await wait(pollMs); }
      }
    },
    async close() { closed = true; await Promise.resolve().then(() => fh.close()).catch(() => {}); },
  };
}
