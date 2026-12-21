import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { nimmPasswort, nimmInsecure, nimmHost, nimmPort } from '../../src/shared/server/access/passwort-arg.js';
import { nimmRouting, nimmInterface, ROUTING_ENV, INTERFACE_ENV, ENABLED_ENV } from '../../src/shared/server/access/virtual-start.js';
import { repoRoot } from '../../src/shared/repo/root.mjs';

import { abhaengigkeitenAktuell, ohnePasswort, erzeugePruefer } from './abhaengigkeiten.mjs';

export { abhaengigkeitenAktuell, ohnePasswort };

const root = repoRoot(import.meta.url);

function lauf(befehl, args, { cwd, env }) {
  return new Promise((ok) => {
    const kind = spawn(befehl, args, { cwd, env, stdio: 'inherit', shell: process.platform === 'win32' && befehl.endsWith('.cmd') });
    kind.on('error', () => ok(1));
    const weiter = (s) => kind.kill(s);
    for (const s of ['SIGINT', 'SIGTERM']) process.on(s, weiter);
    kind.on('exit', (c, sig) => { for (const s of ['SIGINT', 'SIGTERM']) process.off(s, weiter); ok(c ?? (sig ? 1 : 0)); });
  });
}

export async function main(modus = 'start', extra = [], { env = process.env, wurzel = root, beobachte, aktuell, startklar, npmCi, laden = (p) => import(pathToFileURL(p).href), bau, pruefe, da, starte, log = (t) => console.log(t), err = (t) => console.error(t) } = {}) {
  if (modus !== 'start' && modus !== 'dev') { err(`Unbekannter Modus „${modus}“ (start oder dev)`); return 1; }
  const pw = nimmPasswort(extra);
  if (pw.fehler) { err(`Error: ${pw.fehler}`); return 2; }
  if (pw.wert !== undefined) {
    if (modus === 'dev') { err('Error: --password is not possible in development mode (npm run dev only works locally, without password)'); return 2; }
    env = { ...env, OPENKNX_PASSWORD: pw.wert };
  }
  extra = pw.rest;
  if (modus === 'start' && extra.includes('--dev')) { err('Error: --dev is not possible with npm start (use npm run dev for the development mode)'); return 2; }
  const ins = nimmInsecure(extra);
  extra = ins.rest;
  if (ins.insecure && modus !== 'dev') env = { ...env, OPENKNX_INSECURE: '1' };
  const host = nimmHost(extra);
  if (host.fehler) { err(`Error: ${host.fehler}`); return 2; }
  if (host.wert !== undefined) {
    if (modus === 'dev') { err('Error: --host is not possible in development mode (npm run dev only works locally, without password)'); return 2; }
    env = { ...env, OPENKNX_HOST: host.wert };
  }
  extra = host.rest;
  const port = nimmPort(extra);
  if (port.fehler) { err(`Error: ${port.fehler}`); return 2; }
  if (port.wert !== undefined) env = { ...env, OPENKNX_PORT: port.wert };
  extra = port.rest;
  const routing = nimmRouting(extra);
  if (routing.fehler) { err(`Error: ${routing.fehler}`); return 2; }
  if (routing.wert !== undefined) env = { ...env, [ROUTING_ENV]: routing.wert ? '1' : '0' };
  extra = routing.rest;
  const karte = nimmInterface(extra);
  if (karte.fehler) { err(`Error: ${karte.fehler}`); return 2; }
  if (karte.wert !== undefined) env = { ...env, [INTERFACE_ENV]: karte.wert };
  extra = karte.rest;
  const pruefer = erzeugePruefer({
    wurzel, env, log, err,
    ...(aktuell ? { aktuell } : {}), ...(startklar ? { startklar } : {}),
    ...(npmCi ? { installiere: async () => ({ code: await npmCi(), unterbrochen: false }) } : {}),
  });
  const dep = await pruefer.pruefe();
  if (!dep.weiter) return dep.code ?? 1;
  const mod = (rel) => laden(path.join(wurzel, rel));
  const { suiteConfig, DEV_WATCH } = await mod('src/shared/server/suite/config.js');
  const { sicherBuildAktuell, bauAlsKind } = await mod('scripts/shared/start-aktuell.mjs');
  const cfg = suiteConfig(env, { data: path.join(wurzel, 'data'), local: modus === 'dev' ? 'dev' : 'local', generate: () => '' });
  if (cfg.errors.length) { for (const e of cfg.errors) err(`Error: ${e}`); return 2; }
  if (modus === 'dev') {
    let erster = true;
    const vorStart = async (o) => { if (erster) { erster = false; return undefined; } const r = await pruefer.pruefe(o); return r.weiter ? undefined : (r.code ?? 1); };
    return (beobachte ?? beobachteSuite)({ wurzel, pfade: [...DEV_WATCH, 'package-lock.json'], kind: ['scripts/shared/start-suite.mjs', 'dev-run', ...extra], env, mod, vorStart });
  }
  const buendel = path.join(wurzel, 'build', 'suite', 'start.mjs');
  try {
    await sicherBuildAktuell({
      key: 'suite', name: 'Suite', root: wurzel, log: () => log('Bündel bauen (build/suite/) …'), ...(pruefe ? { pruefe } : {}),
      bau: bau ?? bauAlsKind(['scripts/shared/build.js', 'suite']),
      da: da ?? (() => fs.existsSync(buendel)),
    });
  } catch (e) { err(`${e.message} – Start abgebrochen.`); return 1; }
  const args = [buendel, '--data', path.join(wurzel, 'data'), '--local', ...extra];
  return (starte ?? ((node, a, o) => lauf(node, a, o)))(process.execPath, args, { cwd: wurzel, env });
}

export const FRIST_AUSSEN_MS = 34_000;

export async function beobachteSuite({ wurzel = root, pfade, kind, env = process.env, mod, log = (t) => console.log(t), watch, vorStart } = {}) {
  const starteBeobachter = watch ?? (await (mod ?? ((rel) => import(pathToFileURL(path.join(wurzel, rel)).href)))('scripts/shared/dev-watch.mjs')).starteBeobachter;
  return new Promise((ok) => {
    let beobachter = null;
    let ende = false;
    const fertig = (code) => { if (ende) return; ende = true; for (const sg of ['SIGINT', 'SIGTERM']) process.off(sg, stop); ok(code); };
    const stop = () => { if (beobachter) beobachter.stoppe(FRIST_AUSSEN_MS).finally(() => fertig(0)); else fertig(0); };
    for (const sg of ['SIGINT', 'SIGTERM']) process.on(sg, stop);
    const laufEnv = { ...env };
    const beiStart = (kindProzess) => kindProzess.on('message', (m) => {
      if (m?.type !== 'virtual:start-released') return;
      if (m.routing) delete laufEnv[ROUTING_ENV];
      if (m.interface) delete laufEnv[INTERFACE_ENV];
      if (typeof m.enabled === 'boolean') laufEnv[ENABLED_ENV] = m.enabled ? '1' : '0';
    });
    beobachter = starteBeobachter({ cwd: wurzel, pfade, kind, env: laufEnv, log, stoppFristMs: FRIST_AUSSEN_MS, onStart: beiStart, vorStart, onAbbruch: (code) => { beobachter?.stoppe(0).finally(() => fertig(code)); }, onExit: (code, signal, geplant) => { if (!geplant) { beobachter?.stoppe(0).finally(() => fertig(code ?? (signal ? 1 : 0))); } } });
  });
}

export async function innererLauf(extra = [], { wurzel = root, env = process.env, laden = (p) => import(pathToFileURL(p).href) } = {}) {
  const { main: suite } = await laden(path.join(wurzel, 'src/suite/server/cli.mjs'));
  const { writeStartFiles } = await laden(path.join(wurzel, 'scripts/shared/start-files.mjs'));
  const startDir = path.join(wurzel, 'data', 'suite-dev', 'start');
  await writeStartFiles(wurzel, startDir);
  const updateDemo = env.OPENKNX_UPDATE_DEMO ? (await laden(path.join(wurzel, 'scripts/shared', 'update-demo.mjs'))).demoUpdate(env) : null;
  return suite(['--data', path.join(wurzel, 'data'), '--local', '--dev', ...extra], { env, sources: { root: wurzel, startDir }, usb: 'system', ...(updateDemo ? { updateDemo } : {}) });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'dev-run') process.exit(await innererLauf(process.argv.slice(3)));
  process.exitCode = await main(process.argv[2] ?? 'start', process.argv.slice(3));
}
