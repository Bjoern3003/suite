import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildOutDir, builderArgs } from '../../src/shared/desktop-kit/stamp.mjs';
import { outputDirs, prepareWorkDir, prepareOutDir, assertWorkDir } from '../../src/shared/desktop-kit/workdir.mjs';
import { zipBuild, copyRunnables, publishMacZip } from '../../src/shared/desktop-kit/zip.mjs';
import { TOOLS_DIR, BUILDER_CLI, ensureTools, runTool, toolBin, winTargetArgs } from '../../src/shared/desktop-kit/tools.mjs';
import { assertPrereqs, runLinuxBuilder, buildMacViaLinux } from '../../src/shared/desktop-kit/cross.mjs';
import { writeAppIcons } from '../../src/shared/desktop-kit/app-icon.mjs';
import { copyWindowIcon } from '../../src/shared/desktop-kit/window-icon.mjs';
import { stufeSvg } from '../../src/shared/desktop-kit/werkzeug-zeichen.mjs';
import { bundlePreload, PRELOAD_NAME } from '../../src/shared/desktop-kit/preload-build.mjs';
import { ERLAUBT, ERLAUBTE_DATEIEN, GESPERRT, TYPEN, LICENSES_FILE } from '../../src/devices/server/static.mjs';
import { repoRoot } from '../../src/shared/repo/root.mjs';
import { LAYOUT } from '../../src/shared/repo/layout.mjs';
import { isMain } from '../../src/shared/repo/main.mjs';
import { niedrigePrioritaet } from '../../src/shared/repo/prioritaet.mjs';
import { desktopStand, writeBuildStand } from '../../src/shared/repo/build-stand.mjs';
import { parseStufeArgs, stufeAblauf } from '../../src/shared/desktop-kit/stufe.mjs';
import { holeKps, pruefeKpsDatei, KPS_ZIEL } from './kps-holen.mjs';

const root = repoRoot(import.meta.url);
export const DDESKTOP = path.join(root, ...LAYOUT.apps.devices.desktop.split('/'));
export const STAGE = path.join(DDESKTOP, 'app');
export const PAYLOAD = path.join(DDESKTOP, 'payload');
export const RESOURCES = path.join(DDESKTOP, 'resources');
const dirs = outputDirs('devices-desktop', root);
export const DESKTOP_OUT = dirs.out;
export const DESKTOP_WORK = dirs.work;
export const SERIAL_READER_SOURCE = 'src/devices/serial/win-reader.cjs';
export const SERIAL_READER_NAME = 'serial-reader.cjs';
export const ICON_SOURCE = path.join(root, 'src', 'devices', 'ui', 'icons', 'tool-app-icon.svg');
export const APP_PRODUCT = 'OpenKNX Devices';
export { BUILDER_CLI };

export function appPackage(version, license = 'EUPL-1.2') {
  return { name: 'openknx-devices', productName: 'OpenKNX Devices', version, description: 'OpenKNX Devices – OpenKNX-Geräte finden und verwalten', author: 'OpenKNX', license, type: 'module', main: 'main.mjs', desktopName: 'openknx-devices.desktop' };
}

async function bundleMain(version, buildTime) {
  const { default: esbuild } = await import('esbuild');
  const r = await esbuild.build({
    entryPoints: [path.join(DDESKTOP, 'main.js')],
    bundle: true, format: 'esm', platform: 'node', target: 'node24', minify: true, keepNames: true, legalComments: 'external',
    external: ['electron'], outfile: path.join(STAGE, 'main.mjs'), write: false, logLevel: 'error',
    define: { OPENKNX_VERSION: JSON.stringify(version), OPENKNX_BUILD_TIME: JSON.stringify(buildTime ?? null) },
    banner: { js: "import { createRequire as __openknxRequire } from 'node:module'; const require = __openknxRequire(import.meta.url);" },
  });
  const js = r.outputFiles.find((f) => f.path.endsWith('.mjs'));
  const legal = r.outputFiles.find((f) => f.path.endsWith('.LEGAL.txt'));
  return { js: js.contents, legal: legal?.contents ?? new Uint8Array() };
}

const walk = (dir, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
};

export function webFiles(repo = root) {
  const files = [];
  for (const d of ERLAUBT) {
    const abs = path.join(repo, ...d.split('/'));
    if (fs.existsSync(abs)) files.push(...walk(abs).map((f) => path.relative(repo, f).split(path.sep).join('/')));
  }
  for (const rel of [...ERLAUBTE_DATEIEN, LICENSES_FILE]) if (fs.existsSync(path.join(repo, ...rel.split('/')))) files.push(rel);
  return [...new Set(files)].filter((rel) => !GESPERRT.some((re) => re.test(rel)) && !rel.split('/').some((s) => s.startsWith('.')) && (TYPEN.has(path.extname(rel).toLowerCase()) || rel === LICENSES_FILE)).sort();
}

export function stagePayload({ payload = PAYLOAD, repo = root } = {}) {
  fs.rmSync(payload, { recursive: true, force: true });
  const web = webFiles(repo);
  for (const rel of web) {
    const to = path.join(payload, 'web', ...rel.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(repo, ...rel.split('/')), to);
  }
  fs.copyFileSync(path.join(repo, ...SERIAL_READER_SOURCE.split('/')), path.join(payload, SERIAL_READER_NAME));
  return { web: web.length };
}

export function checkPackage({ app = STAGE, payload = PAYLOAD, repo = root, home = os.homedir() } = {}) {
  const problems = [];
  const needles = [];
  for (const base of [repo, home]) {
    if (!base || base.length < 4) continue;
    needles.push(base.split(path.sep).join('/'), base.split('/').join('\\'), base.split('/').join('\\').replaceAll('\\', '\\\\'));
  }
  const textExt = /\.(m?js|cjs|css|html|txt|json|svg)$/i;
  for (const [base, label] of [[app, 'app'], [payload, 'payload']]) {
    if (!fs.existsSync(base)) { problems.push(`${label}: Ordner fehlt`); continue; }
    for (const f of walk(base)) {
      const r = path.relative(base, f).split(path.sep).join('/');
      const bad = (why) => problems.push(`${label}/${r}: ${why}`);
      if (/\.(knxproj|knxprod|okxmem)$/i.test(r) || /\.state\.json$/i.test(r) || /(^|\/)(data|state)\//i.test(r)) bad('Projekt- oder Datendatei darf nicht ins Paket');
      if (/\.map$/i.test(r)) bad('Source Map');
      if (label === 'app' && !/^(package\.json|main\.mjs|icon\.png|preload\.cjs|THIRD-PARTY-LICENSES\.txt)$/.test(r)) bad('Datei außerhalb der erlaubten Liste (package.json, main.mjs, icon.png, preload.cjs, THIRD-PARTY-LICENSES.txt)');
      if (!textExt.test(r)) continue;
      const text = fs.readFileSync(f, 'utf8');
      if (/[#@]\s*sourceMappingURL=/.test(text)) bad('Verweis auf eine Source Map (sourceMappingURL)');
      const hit = needles.find((n) => text.toLowerCase().includes(n.toLowerCase()));
      if (hit) bad(`Entwicklerpfad enthalten (${hit})`);
    }
  }
  if (fs.existsSync(app)) {
    const pj = path.join(app, 'package.json');
    if (!fs.existsSync(pj)) problems.push('app/package.json: fehlt');
    else {
      let pkg = null;
      try { pkg = JSON.parse(fs.readFileSync(pj, 'utf8')); } catch { problems.push('app/package.json: kein gültiges JSON'); }
      if (pkg && pkg.main !== 'main.mjs') problems.push(`app/package.json: main muss „main.mjs“ sein (ist ${JSON.stringify(pkg.main)})`);
    }
    const mj = path.join(app, 'main.mjs');
    if (!fs.existsSync(mj)) problems.push('app/main.mjs: fehlt');
    else {
      const t = fs.readFileSync(mj, 'utf8');
      let istJson = false;
      if (t.trimStart().startsWith('{')) { try { JSON.parse(t); istJson = true; } catch { } }
      if (istJson) problems.push('app/main.mjs: enthält JSON statt Code (package.json überschrieben?)');
    }
  }
  return problems;
}

export function assertPackage(opts) {
  const problems = checkPackage(opts);
  if (problems.length) throw new Error(`Das Paket ist nicht verpackbar (nichts gebaut):\n- ${problems.join('\n- ')}`);
}

export async function stelleKpsBereit({ vorhanden = false, holen = holeKps, pruefen = pruefeKpsDatei, ziel = KPS_ZIEL } = {}) {
  if (!vorhanden) await holen({ ziel });
  return pruefen(ziel);
}

export function kpsImPaket(work = DESKTOP_WORK) {
  const res = path.join(work, 'win-unpacked', 'resources');
  if (!fs.existsSync(res)) return [];
  return ['kps.exe', 'web', SERIAL_READER_NAME].filter((n) => !fs.existsSync(path.join(res, n))).map((n) => `win-unpacked/resources/${n} fehlt (extraResources in src/devices/desktop/package.json)`);
}

export async function buildDesktopApp({ stamp, icon = true } = {}) {
  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.mkdirSync(STAGE, { recursive: true });
  const main = await bundleMain(stamp.version, stamp.iso);
  fs.writeFileSync(path.join(STAGE, 'main.mjs'), main.js);
  fs.writeFileSync(path.join(STAGE, 'THIRD-PARTY-LICENSES.txt'), main.legal);
  fs.writeFileSync(path.join(STAGE, PRELOAD_NAME), await bundlePreload({ entry: path.join(DDESKTOP, 'preload.mjs') }));
  fs.writeFileSync(path.join(STAGE, 'package.json'), `${JSON.stringify(appPackage(stamp.semver), null, 2)}\n`);
  const payload = stagePayload();
  if (icon) await writeAppIcons(RESOURCES, (T) => stufeSvg('devices', T));
  copyWindowIcon(RESOURCES, STAGE);
  return { stage: STAGE, ...payload };
}

async function lauf() {
  const flags = new Set(process.argv.slice(2));
  const stufe = parseStufeArgs(process.argv.slice(2));
  if (!flags.has('--run')) niedrigePrioritaet();
  const all = flags.has('--all');
  const started = Date.now();
  if (all && !['win32', 'linux'].includes(process.platform)) throw new Error('--all (exe, AppImage, mac-Zip) läuft unter Windows (Linux und macOS über WSL) und unter Linux (alles direkt).');
  if (!['win32', 'linux'].includes(process.platform) && !flags.has('--run') && !flags.has('--linux') && !flags.has('--mac') && !stufe.nur) throw new Error('Die portable exe von OpenKNX Devices baut nur Windows und Linux; unter macOS --mac (macOS-Zip).');
  const step = (name, fn) => { try { fn(); } catch (e) { throw new Error(`Schritt „${name}“ fehlgeschlagen: ${e.message}`); } };
  const sa = await stufeAblauf({ stufe, desktop: DDESKTOP, werkzeug: 'devices', baue: (stamp) => buildDesktopApp({ stamp }), pruefe: () => assertPackage() });
  if (sa.fertig) return;
  const windowsKommt = !flags.has('--run') && !flags.has('--linux') && !flags.has('--mac');
  if (windowsKommt) await stelleKpsBereit({ vorhanden: flags.has('--kps-vorhanden') });
  ensureTools(TOOLS_DIR);
  if (all) assertPrereqs();
  const stamp = sa.stamp;
  if (!flags.has('--run')) prepareWorkDir(DESKTOP_WORK, root);
  assertWorkDir(DESKTOP_WORK, root);
  if (!flags.has('--run') && !flags.has('--dir')) prepareOutDir(DESKTOP_OUT, stamp.version, { all });
  const ds = sa.ausStufe ? { ueberspringen: false } : desktopStand('devices-desktop', { root, nurRun: flags.has('--run'), stageDa: fs.existsSync(path.join(STAGE, 'main.mjs')) });
  if (sa.ausStufe) { } else if (ds.ueberspringen) console.log(`Desktop-App aktuell, kein Neubau: ${path.relative(root, STAGE)}/`);
  else {
    if (flags.has('--run')) console.log('Build veraltet → baue neu (Devices Desktop) …');
    const r = await buildDesktopApp({ stamp });
    assertPackage();
    writeBuildStand('devices-desktop', { root, stand: ds.stand });
    console.log(`Desktop-App ${stamp.version} (intern ${stamp.semver}) vorbereitet: ${path.relative(root, r.stage)}/ (${r.web} Dateien der Oberfläche)`);
  }
  const env = { OPENKNX_BUILD: stamp.version };
  const outDir = buildOutDir(stamp, DESKTOP_OUT);
  const builder = (extra) => runTool(toolBin('electron-builder'), ['--projectDir', '.', ...extra, ...builderArgs(stamp), '--publish', 'never'], { cwd: DDESKTOP, env });
  const windows = () => {
    builder([...winTargetArgs(), ...(flags.has('--dir') ? ['--dir'] : [])]);
    const fehlt = kpsImPaket();
    if (fehlt.length) throw new Error(`Windows-Fassung ohne Signierprogramm: ${fehlt.join(', ')}`);
  };
  const linux = () => runLinuxBuilder(['--projectDir', '.', '--linux', 'AppImage', '--x64', ...builderArgs(stamp), '--publish', 'never'], env, { cwd: DDESKTOP, nativeBin: toolBin('electron-builder'), cli: BUILDER_CLI, out: DESKTOP_WORK });
  const mac = () => (process.platform === 'darwin'
    ? (builder(['--mac', 'zip', '--arm64']), publishMacZip(stamp, DESKTOP_WORK, DESKTOP_OUT))
    : buildMacViaLinux({ desktop: DDESKTOP, out: outDir, args: builderArgs(stamp), env, appName: APP_PRODUCT, cli: BUILDER_CLI }));
  const list = () => {
    for (const n of fs.readdirSync(outDir).filter((f) => f.includes(`-${stamp.version}-`) && /.zip$/.test(f))) console.log(`  ${path.relative(root, path.join(outDir, n))}  ${(fs.statSync(path.join(outDir, n)).size / 1048576).toFixed(1)} MB`);
  };
  if (flags.has('--run')) {
    runTool(toolBin('electron'), ['app'], { cwd: DDESKTOP });
  } else if (all) {
    step('Windows (portable exe)', windows);
    step('Linux (AppImage)', linux);
    step('macOS (Zip)', mac);
    step('Zips zum Weitergeben', () => { zipBuild(stamp, DESKTOP_WORK, DESKTOP_OUT); if (!flags.has('--nur-zips')) copyRunnables(stamp, DESKTOP_WORK, DESKTOP_OUT); });
    console.log(`
Alle drei Versionen gebaut (Version ${stamp.version}, ${Math.round((Date.now() - started) / 1000)} s). Zum Weitergeben in ${path.relative(root, outDir)}/ (je Plattform eine Zip):`);
    list();
    console.log(`Arbeitsordner (Zwischenstände, wird je Build geleert): ${path.relative(root, DESKTOP_WORK)}/`);
  } else if (flags.has('--mac')) {
    step('macOS (Zip)', mac);
    console.log(`macOS-Zip gebaut: ${path.relative(root, outDir)}/`);
    list();
  } else if (flags.has('--linux')) {
    step('Linux (AppImage)', linux);
    step('Zip zum Weitergeben', () => { zipBuild(stamp, DESKTOP_WORK, DESKTOP_OUT); if (!flags.has('--nur-zips')) copyRunnables(stamp, DESKTOP_WORK, DESKTOP_OUT); });
    console.log(`Linux-AppImage gebaut: Zip in ${path.relative(root, outDir)}/, AppImage in ${path.relative(root, DESKTOP_WORK)}/`);
    list();
  } else {
    windows();
    if (flags.has('--dir')) {
      console.log(`Desktop-Programm entpackt: ${path.relative(root, DESKTOP_WORK)}/`);
    } else {
      const made = zipBuild(stamp, DESKTOP_WORK, DESKTOP_OUT);
      if (!made.length) throw new Error('Keine portable exe im Arbeitsordner gefunden – keine Zip erzeugt.');
      const exes = flags.has('--nur-zips') ? [] : copyRunnables(stamp, DESKTOP_WORK, DESKTOP_OUT);
      list();
      for (const e of exes) console.log(`  ${path.relative(root, e)}  (zum Starten)`);
      console.log(`Desktop-Programm gebaut (Version ${stamp.version}): Zip und exe (zum Starten, sperrt den Arbeitsordner nicht) in ${path.relative(root, outDir)}/, Zwischenstände in ${path.relative(root, DESKTOP_WORK)}/`);
    }
  }
}

if (isMain(import.meta.url)) await lauf();
