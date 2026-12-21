import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { repoRoot } from '../../src/shared/repo/root.mjs';
import { isMain } from '../../src/shared/repo/main.mjs';
import { pruefeBuildStand } from '../../src/shared/repo/build-stand.mjs';
import { nimmPasswort, nimmInsecure } from '../../src/shared/server/access/passwort-arg.js';
import { PORTS } from '../../src/shared/core/ports.js';
import { erzeugePruefer } from './abhaengigkeiten.mjs';

const root = repoRoot(import.meta.url);
const NODE = process.execPath;

const WERKZEUGE = {
  editor: { key: 'editor', bau: ['scripts/shared/build.js', 'editor'], start: (args) => ['build/editor/server.mjs', ...args], da: 'build/editor/server.mjs', name: 'Editor' },
  viewer: { key: 'viewer', bau: ['scripts/shared/build.js', 'viewer'], start: (args) => ['scripts/viewer/serve-viewer.js', ...(/^\d+$/.test(args[0] ?? '') ? [] : [String(PORTS.viewer)]), ...args, '--no-build'], da: 'build/viewer/index.html', name: 'Viewer' },
};

export async function sicherBuildAktuell({ key, bau, da = () => true, log = console.log, pruefe = pruefeBuildStand, root: wurzel = root, name = key }) {
  const { aktuell, stand } = pruefe(key, { root: wurzel });
  const fehlt = stand !== null && !da();
  if (aktuell && !fehlt) return { gebaut: false, stand };
  log(`Build veraltet → baue neu (${name}) …`);
  await bau();
  return { gebaut: true, stand };
}

export const bauAlsKind = (skript) => () => new Promise((ok, fehler) => {
  spawn(NODE, skript, { cwd: root, stdio: 'inherit', env: { ...process.env, OPENKNX_DEV_BUILD: '1' } }).on('exit', (c) => (c === 0 ? ok() : fehler(new Error(`Bau fehlgeschlagen (Exit ${c})`))));
});

export async function main(app, args = [], { env = process.env, sicher = sicherBuildAktuell, starte, err = (t) => console.error(t), abhaengigkeiten } = {}) {
  const w = WERKZEUGE[app];
  if (!w) { err(`Unbekanntes Werkzeug „${app}“ (bekannt: ${Object.keys(WERKZEUGE).join(', ')})`); return 1; }
  const pw = nimmPasswort(args);
  if (pw.fehler) { err(`Error: ${pw.fehler}`); return 2; }
  if (pw.wert !== undefined) {
    if (app !== 'editor') { err(`Error: --password is not possible for ${w.name} (it has no password)`); return 2; }
    env = { ...env, OPENKNX_PASSWORD: pw.wert };
  }
  args = pw.rest;
  const ins = nimmInsecure(args);
  if (ins.insecure) {
    if (app !== 'editor') { err(`Error: --insecure is not possible for ${w.name} (it has no password)`); return 2; }
    env = { ...env, OPENKNX_INSECURE: '1' };
  }
  args = ins.rest;
  const dep = await (abhaengigkeiten ?? erzeugePruefer({ wurzel: root, env, err, usb: app === 'editor' })).pruefe();
  if (!dep.weiter) return dep.code ?? 1;
  try {
    await sicher({ key: w.key, bau: bauAlsKind(w.bau), da: () => fs.existsSync(path.join(root, w.da)), name: w.name });
  } catch (e) { err(`${e.message} – Start abgebrochen.`); return 1; }
  if (starte) return starte(NODE, w.start(args), { cwd: root, env });
  return new Promise((ok) => {
    const kind = spawn(NODE, w.start(args), { cwd: root, stdio: 'inherit', env });
    for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => kind.kill(s));
    kind.on('exit', (c, sig) => ok(c ?? (sig ? 1 : 0)));
  });
}

if (isMain(import.meta.url)) {
  process.exitCode = await main(process.argv[2], process.argv.slice(3));
}
