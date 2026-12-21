import { execFile as nodeExecFile } from 'node:child_process';
import { withoutOpenknxEnv } from '../../shared/server/access/child-env.js';

export const regExePath = (env = process.env) => `${env.SystemRoot || env.windir || 'C:\\Windows'}\\System32\\reg.exe`;
export const REG_EXE = regExePath();
export const IOREG_PATH = '/usr/sbin/ioreg';
export const MOUNT_PATH = '/sbin/mount';

export function runCommand(file, args = [], { timeoutMs = 3000, maxBuffer = 8 * 1024 * 1024, execFile = nodeExecFile, env = withoutOpenknxEnv(process.env) } = {}) {
  return new Promise((resolve, reject) => {
    try {
      execFile(file, args, { timeout: timeoutMs, maxBuffer, windowsHide: true, encoding: 'utf8', shell: false, env }, (error, stdout, stderr) => {
        if (!error) { resolve(String(stdout ?? '')); return; }
        const timedOut = !!error.killed && error.signal != null;
        reject(Object.assign(new Error(error.message), { code: timedOut ? 'ETIMEDOUT' : (error.code ?? null), stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), timedOut }));
      });
    } catch (e) { reject(e); }
  });
}
