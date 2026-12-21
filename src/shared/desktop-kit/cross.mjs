import { spawnSync } from 'node:child_process';
import { runTool } from './tools.mjs';

export function wslPath(winPath) {
  const m = /^([A-Za-z]):[\\/]*(.*)$/.exec(winPath);
  if (!m) throw new Error(`Kein Windows-Pfad mit Laufwerksbuchstaben: ${winPath}`);
  const rest = m[2].split(/[\\/]+/).filter(Boolean).join('/');
  return `/mnt/${m[1].toLowerCase()}${rest ? `/${rest}` : ''}`;
}

export function shQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

export const EDITOR_CLI = 'node_modules/electron-builder/cli.js';

export function nodeVersionOk(text) {
  const m = /^v?(\d+)\.(\d+)/.exec(String(text).trim());
  if (!m) return false;
  const major = Number(m[1]);
  return major >= 24;
}

export function wslBuildScript(winDir, args, env, cli = EDITOR_CLI) {
  const vars = Object.entries(env).map(([k, v]) => `${k}=${shQuote(v)}`).join(' ');
  return `cd ${shQuote(wslPath(winDir))} && ${vars} node ${cli} ${args.map(shQuote).join(' ')}`;
}

export function linuxSteps({ desktop, work, out, args, env, cli = EDITOR_CLI }) {
  const vars = Object.entries(env).map(([k, v]) => `${k}=${shQuote(v)}`).join(' ');
  const builderArgs = [...args, `-c.directories.output=${work}`];
  return [
    { name: 'Linux-AppImage bauen', script: `cd ${shQuote(desktop)} && ${vars} node ${cli} ${builderArgs.map(shQuote).join(' ')}` },
    { name: 'Linux-AppImage kopieren', script: `mkdir -p ${shQuote(out)} && cp ${shQuote(work)}/*.AppImage ${shQuote(out)}/` },
  ];
}

function inLinuxTemp(makeSteps) {
  const made = shell('mktemp -d', true);
  const work = String(made.stdout).trim();
  if (made.status !== 0 || !work.startsWith('/') || work.startsWith('/mnt/')) throw new Error('Zwischenordner im Linux-Dateisystem konnte nicht angelegt werden.');
  try {
    for (const s of makeSteps(work)) {
      console.log(`== ${s.name}`);
      const r = shell(s.script);
      if (r.status !== 0) throw new Error(`${s.name} fehlgeschlagen (Code ${r.status})`);
    }
  } finally {
    shell(`rm -rf ${shQuote(work)}`);
  }
}

export function runLinuxBuilder(args, env, { cwd, nativeBin, cli = EDITOR_CLI, out }) {
  if (process.platform === 'linux') return runTool(nativeBin, args, { cwd, env });
  if (process.platform !== 'win32') {
    throw new Error('Das Linux-AppImage lässt sich nur unter Linux oder unter Windows (über WSL) bauen – auf macOS wird das nicht unterstützt.');
  }
  if (!out) throw new Error('runLinuxBuilder: Ausgabeordner (out) fehlt.');
  const probe = spawnSync('wsl.exe', ['-e', 'bash', '-lc', 'node --version'], { encoding: 'utf8' });
  if (probe.error || probe.status === null) {
    throw new Error('wsl.exe nicht gefunden. Für das Linux-Paket unter Windows WSL einrichten (wsl --install -d Ubuntu) und darin Node ≥ 24 installieren.');
  }
  if (probe.status !== 0 || !nodeVersionOk(probe.stdout)) {
    throw new Error(`In WSL fehlt Node ≥ 24 (gefunden: ${probe.status === 0 ? probe.stdout.trim() : 'kein node'}). In der WSL-Distribution installieren (z. B. mit nvm) und prüfen: wsl.exe -e bash -lc "node --version".`);
  }
  inLinuxTemp((work) => linuxSteps({ desktop: wslPath(cwd), work, out: wslPath(out), args, env, cli }));
}

export const RCODESIGN_ENV_FREI = "for v in $(compgen -e | grep '^RCODESIGN_'); do unset \"$v\"; done;";

export function macSteps({ desktop, work, out, args, env, appName = 'OpenKNX Editor', cli = EDITOR_CLI, nodeBin = process.platform === 'win32' ? 'node' : shQuote(process.execPath) }) {
  const app = `${work}/mac-arm64/${appName}.app`;
  const vars = Object.entries(env).map(([k, v]) => `${k}=${shQuote(v)}`).join(' ');
  const builder = (extra) => `cd ${shQuote(desktop)} && ${vars} ${nodeBin} ${cli} ${[...extra, ...args].map(shQuote).join(' ')}`;
  const common = ['--projectDir', '.', '--arm64', '-c.mac.identity=null', `-c.directories.output=${work}`, '--publish', 'never'];
  return [
    { name: 'macOS-App bauen', script: builder([...common, '--mac', 'dir']) },
    { name: 'macOS-App signieren (ad-hoc, rcodesign)', script: `${RCODESIGN_ENV_FREI} rcodesign sign ${shQuote(app)}` },
    { name: 'macOS-Zip packen', script: builder([...common, '--mac', 'zip', '--prepackaged', app]) },
    { name: 'macOS-Zip kopieren', script: `mkdir -p ${shQuote(out)} && cp ${shQuote(work)}/*-mac-arm64.zip ${shQuote(out)}/` },
  ];
}

export function prereqProblems({ wsl, node, rcodesign }, platform = process.platform) {
  const win = platform === 'win32';
  const ort = win ? 'In WSL' : 'In der Bash';
  if (!wsl) return [win ? 'wsl.exe nicht gefunden. WSL einrichten (wsl --install -d Ubuntu); darin werden Node ≥ 24 und rcodesign gebraucht.' : 'bash nicht gefunden. Für die macOS-Zips werden bash, Node ≥ 24 und rcodesign gebraucht.'];
  const problems = [];
  if (node.status !== 0 || !nodeVersionOk(node.stdout)) {
    problems.push(`${ort} fehlt Node ≥ 24 (gefunden: ${node.status === 0 ? String(node.stdout).trim() : 'kein node'}). Installieren${win ? ' (z. B. mit nvm) und prüfen: wsl.exe -e bash -lc "node --version".' : ' und prüfen: node --version.'}`);
  }
  if (rcodesign.status !== 0) {
    problems.push(`${ort} fehlt rcodesign (apple-codesign 0.29.0)${win ? ' in der Login-Shell' : ' im PATH'}. Ohne Root nach ~/.local/bin installieren (Release-tar von GitHub indygreg/apple-platform-rs, SHA256 prüfen); Einzelheiten: docs/editor/betrieb/desktop-build.md „Pipeline“.`);
  }
  return problems;
}

export function shell(script, capture = false) {
  const [cmd, args] = process.platform === 'win32' ? ['wsl.exe', ['-e', 'bash', '-lc', script]] : ['bash', ['-c', script]];
  return spawnSync(cmd, args, capture ? { encoding: 'utf8' } : { stdio: 'inherit' });
}

export function assertPrereqs() {
  const node = shell('node --version', true);
  const probe = node.error || node.status === null
    ? { wsl: false }
    : { wsl: true, node: { status: node.status, stdout: node.stdout }, rcodesign: { status: shell('rcodesign --version', true).status } };
  const problems = prereqProblems(probe);
  if (problems.length) throw new Error(`Voraussetzungen fehlen (nichts gebaut):\n- ${problems.join('\n- ')}`);
}

export function buildMacViaLinux({ desktop, out, args, env, appName, cli }) {
  const toLinux = (p) => (process.platform === 'win32' ? wslPath(p) : p);
  inLinuxTemp((work) => macSteps({ desktop: toLinux(desktop), work, out: toLinux(out), args, env, appName, cli }));
}
