import { spawnSync } from 'node:child_process';
import { wslPath } from './wsl-pfad.mjs';

export function chooseDocker({ platform, native, wsl }) {
  if (native) return { cmd: 'docker', prefix: [], wsl: false };
  if (platform === 'win32' && wsl) return { cmd: 'wsl.exe', prefix: ['-e', 'docker'], wsl: true };
  throw new Error(platform === 'win32'
    ? 'Docker nicht gefunden: weder `docker` auf dem PATH (Docker Desktop starten) noch `wsl.exe -e docker` (Docker in WSL) ist erreichbar.'
    : 'Docker nicht gefunden: `docker` ist nicht auf dem PATH oder der Docker-Dienst läuft nicht.');
}

export const hostPath = (p, wsl) => (wsl ? wslPath(p) : p);

const tryDocker = (cmd, prefix) => {
  const r = spawnSync(cmd, [...prefix, 'version', '--format', '{{.Server.Version}}'], { encoding: 'utf8', timeout: 30000 });
  return !r.error && r.status === 0 && r.stdout.trim() !== '';
};

export function detectDocker(platform = process.platform) {
  const native = tryDocker('docker', []);
  const wsl = !native && platform === 'win32' && tryDocker('wsl.exe', ['-e', 'docker']);
  return chooseDocker({ platform, native, wsl });
}

export function dockerEnv(docker, extra, base = process.env) {
  const env = { ...base, ...extra };
  if (docker.wsl) env.WSLENV = [base.WSLENV, ...Object.keys(extra)].filter(Boolean).join(':');
  return env;
}

export const dockerCall = (docker, args) => [docker.cmd, [...docker.prefix, ...args]];
