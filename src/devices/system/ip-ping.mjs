import fs from 'node:fs';
import { runCommand } from './run-command.mjs';

export function isCanonicalIpv4(text) {
  if (typeof text !== 'string') return false;
  const p = text.split('.');
  if (p.length !== 4 || !p.every((x) => /^\d{1,3}$/.test(x) && String(Number(x)) === x && Number(x) <= 255)) return false;
  const first = Number(p[0]);
  return first !== 0 && first < 224;
}

const winPing = (env) => `${env.SystemRoot || env.windir || 'C:\\Windows'}\\System32\\PING.EXE`;

export async function pingIp(ip, { run = runCommand, platform = process.platform, env = process.env, exists = fs.existsSync, count = 2, timeoutMs = 4000 } = {}) {
  if (!isCanonicalIpv4(ip)) throw new RangeError('invalid IPv4 address');
  let file;
  let args;
  if (platform === 'win32') { file = winPing(env); args = ['-n', String(count), '-w', '1000', ip]; }
  else if (platform === 'darwin') { file = '/sbin/ping'; args = ['-c', String(count), '-W', '1000', ip]; }
  else { file = ['/bin/ping', '/usr/bin/ping', '/sbin/ping'].find((f) => exists(f)); args = ['-c', String(count), '-W', '1', ip]; }
  if (!file) return null;
  try {
    const out = await run(file, args, { timeoutMs });
    return platform === 'win32' ? /TTL=/i.test(out) : true;
  } catch (e) {
    if (e?.timedOut || e?.code === 'ETIMEDOUT') return false;
    if (e?.code === 'ENOENT' || e?.code === 'EACCES') return null;
    if (e?.code === 1) {
      if (platform === 'win32') return /TTL=/i.test(e.stdout ?? '') ? true : false;
      return String(e.stderr ?? '').trim() === '' ? false : null;
    }
    return null;
  }
}
