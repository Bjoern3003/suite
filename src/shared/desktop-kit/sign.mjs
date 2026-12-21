import { spawnSync } from 'node:child_process';
import path from 'node:path';

export const SIGN_COMMAND_VAR = 'OPENKNX_SIGN_COMMAND';
export const SIGN_PUBLISHER_VAR = 'OPENKNX_SIGN_PUBLISHER';
export const SIGN_PLACEHOLDER = '{file}';

export function signCommand(env = process.env) {
  const v = String(env[SIGN_COMMAND_VAR] ?? '').trim();
  return v === '' ? null : v;
}

export function quoteFile(file, platform = process.platform) {
  return platform === 'win32' ? `"${String(file).replaceAll('"', '')}"` : `'${String(file).replaceAll("'", "'\\''")}'`;
}

export function buildSignLine(command, file, platform = process.platform) {
  const q = quoteFile(file, platform);
  return command.includes(SIGN_PLACEHOLDER) ? command.split(SIGN_PLACEHOLDER).join(q) : `${command} ${q}`;
}

export function runShell(line) {
  const r = spawnSync(line, { shell: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  return { status: r.status ?? (r.error ? -1 : 0), output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? r.error.message : ''}`.trim() };
}

export function signFile(file, { env = process.env, run = runShell, log = console.log, platform = process.platform } = {}) {
  const command = signCommand(env);
  if (!command) return false;
  log(`Signiere ${path.basename(file)}`);
  const r = run(buildSignLine(command, file, platform));
  if (r.status !== 0) {
    throw new Error(`Signieren fehlgeschlagen (${path.basename(file)}, Code ${r.status}); ${SIGN_COMMAND_VAR} ist gesetzt, daher wird nicht ohne Signatur weitergebaut.${r.output ? `\n${r.output}` : ''}`);
  }
  return true;
}

let hinweisGezeigt = false;
export function meldeUnsigniert({ env = process.env, log = console.log, einmal = true } = {}) {
  if (signCommand(env)) return false;
  if (einmal && hinweisGezeigt) return false;
  hinweisGezeigt = true;
  log(`unsigniert (${SIGN_COMMAND_VAR} nicht gesetzt)`);
  return true;
}

export function createSignHook(opts = {}) {
  return async (configuration) => {
    if (!signCommand(opts.env ?? process.env)) { meldeUnsigniert(opts); return; }
    signFile(configuration.path, opts);
  };
}

export function signArgs(env = process.env) {
  const publisher = String(env[SIGN_PUBLISHER_VAR] ?? '').trim();
  return publisher === '' ? [] : [`-c.win.signtoolOptions.publisherName=${publisher}`];
}
