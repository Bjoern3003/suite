import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wslPath, shQuote, nodeVersionOk, wslBuildScript, runLinuxBuilder as kitRunLinuxBuilder, macSteps as kitMacSteps, prereqProblems, assertPrereqs, buildMacViaLinux as kitBuildMacViaLinux } from '../../src/shared/desktop-kit/cross.mjs';
import { bundlePreload, PRELOAD_NAME } from '../../src/shared/desktop-kit/preload-build.mjs';
import { desktopChildEntry } from '../../src/editor/server/calc-vm.js';
import { buildDate, buildStamp, buildOutDir as kitBuildOutDir, builderArgs } from '../../src/shared/desktop-kit/stamp.mjs';
import { assertWorkDir as kitAssertWorkDir, prepareWorkDir as kitPrepareWorkDir, prepareOutDir } from '../../src/shared/desktop-kit/workdir.mjs';
import { zipNameFor, zipArtifact, zipBuild as kitZipBuild, copyRunnables as kitCopyRunnables, publishMacZip as kitPublishMacZip, publishInstaller as kitPublishInstaller, publishAppImage as kitPublishAppImage } from '../../src/shared/desktop-kit/zip.mjs';
import { toolEnv, toolsCurrent, ensureTools as kitEnsureTools, runTool, toolBin, winTargetArgs, TOOLS_DIR, BUILDER_CLI } from '../../src/shared/desktop-kit/tools.mjs';
import { signArgs } from '../../src/shared/desktop-kit/sign.mjs';
import { writeAppIcons } from '../../src/shared/desktop-kit/app-icon.mjs';
import { copyWindowIcon } from '../../src/shared/desktop-kit/window-icon.mjs';
import { stufeSvg } from '../../src/shared/desktop-kit/werkzeug-zeichen.mjs';
import { repoRoot } from '../../src/shared/repo/root.mjs';
import { LAYOUT } from '../../src/shared/repo/layout.mjs';
import { isMain } from '../../src/shared/repo/main.mjs';
import { niedrigePrioritaet } from '../../src/shared/repo/prioritaet.mjs';
import { desktopStand, writeBuildStand } from '../../src/shared/repo/build-stand.mjs';
import { parseStufeArgs, stufeAblauf } from '../../src/shared/desktop-kit/stufe.mjs';
import { holeKps, pruefeKpsDatei, KPS_ZIEL } from '../devices/kps-holen.mjs';
import { stageNodeHid, stageNativeProblems, nativeImPaket, nodeHidLicenses } from '../shared/node-hid-native.mjs';

const root = repoRoot(import.meta.url);
export const DESKTOP = path.join(root, ...LAYOUT.apps.suite.desktop.split('/'));
export const STAGE = path.join(DESKTOP, 'app');
export const RESOURCES = path.join(DESKTOP, 'resources');
export const PAYLOAD = path.join(DESKTOP, 'payload');
export const CALC_CHILD_NAME = 'calc-child.cjs';
export const CALC_MEMORY_MB = 64;
export const DESKTOP_OUT = path.join(root, 'build', 'suite-desktop');
export const DESKTOP_WORK = path.join(root, 'build', 'tmp', 'suite-desktop');
export const WIN_ZIELE = Object.freeze(['portable', 'nsis']);
const bin = (name) => toolBin(name, TOOLS_DIR);

export { buildDate, buildStamp, builderArgs, zipNameFor, zipArtifact, toolEnv, toolsCurrent, TOOLS_DIR, BUILDER_CLI };

export function appPackage(main, version = main.version) {
  return {
    name: 'openknx-suite',
    productName: 'OpenKNX Suite',
    version,
    description: 'OpenKNX Suite – Editor, Gerätemanager und Virtual in einem Programm',
    author: 'OpenKNX',
    license: main.license,
    type: 'module',
    main: 'main.mjs',
    desktopName: 'openknx-suite.desktop',
  };
}

export function buildOutDir(stamp, base = DESKTOP_OUT) {
  return kitBuildOutDir(stamp, base);
}

export function packageLicenses(inputs, repo = root) {
  const dirs = new Set();
  for (const f of Object.keys(inputs)) {
    const m = /^(.*?node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(f.split(path.sep).join('/'));
    if (m) dirs.add(m[1]);
  }
  const out = [];
  for (const rel of [...dirs].sort()) {
    const dir = path.join(repo, ...rel.split('/'));
    let pkg;
    try { pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')); } catch { continue; }
    const file = fs.readdirSync(dir).find((n) => /^(licen[sc]e|copying)(\.(md|txt))?$/i.test(n));
    const text = file ? fs.readFileSync(path.join(dir, file), 'utf8').trim() : '(no license file in the package)';
    out.push(`==== ${pkg.name}@${pkg.version} (${typeof pkg.license === 'string' ? pkg.license : 'see package'}) ====\n${text}`);
  }
  return out.join('\n\n');
}

async function bundleMain(version, buildTime) {
  const { default: esbuild } = await import('esbuild');
  const { parserSumDefine, buildChannel } = await import('../shared/build.js');
  const r = await esbuild.build({
    entryPoints: [path.join(DESKTOP, 'main.js')],
    bundle: true, format: 'esm', platform: 'node', target: 'node24', minify: true, legalComments: 'external',
    external: ['electron'], outfile: path.join(STAGE, 'main.mjs'), write: false, logLevel: 'error', metafile: true,
    define: { OPENKNX_VERSION: JSON.stringify(version), OPENKNX_BUILD_TIME: JSON.stringify(buildTime ?? null), OPENKNX_CHANNEL: JSON.stringify(buildChannel()), ...parserSumDefine() },
    banner: { js: "import { createRequire as __openknxRequire } from 'node:module'; const require = __openknxRequire(import.meta.url);" },
  });
  const js = r.outputFiles.find((f) => f.path.endsWith('.mjs'));
  const legal = r.outputFiles.find((f) => f.path.endsWith('.LEGAL.txt'));
  const pakete = packageLicenses(r.metafile.inputs);
  return { js: js.contents, legal: Buffer.concat([Buffer.from(legal?.contents ?? new Uint8Array()), Buffer.from(pakete ? `\n${pakete}\n` : '')]) };
}

const LOGO = path.join(root, ...LAYOUT.shared.assets.split('/'), 'favicon.svg');
export async function renderIcons({ resources = RESOURCES, payload = PAYLOAD } = {}) {
  const { suiteStufeSvg } = await import('../../src/suite/desktop/symbol.mjs');
  const logo = fs.readFileSync(LOGO, 'utf8');
  await writeAppIcons(resources, (T) => suiteStufeSvg(T, logo));
  const tools = path.join(payload, 'tools');
  fs.mkdirSync(path.join(tools, 'start'), { recursive: true });
  for (const f of ['icon.ico', 'icon.png']) fs.copyFileSync(path.join(resources, f), path.join(tools, 'start', f));
  for (const tool of ['editor', 'devices', 'virtual']) await writeAppIcons(path.join(tools, tool), (T) => stufeSvg(tool, T));
}

export async function stagePayload({ payload = PAYLOAD, stamp = null } = {}) {
  const { buildSuite } = await import('../shared/build.js');
  fs.rmSync(payload, { recursive: true, force: true });
  fs.mkdirSync(path.join(payload, 'extra'), { recursive: true });
  const built = await buildSuite({ out: path.join(payload, 'suite'), date: stamp ? new Date(stamp.iso) : undefined, ohneStart: true });
  fs.writeFileSync(path.join(payload, CALC_CHILD_NAME), desktopChildEntry(CALC_MEMORY_MB));
  await stageNodeHid({ payload });
  return { payload, version: built.version };
}

export async function buildDesktopApp({ stage = STAGE, payload = PAYLOAD, icon = true, buildTime = null, stamp = null } = {}) {
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  const { version } = await stagePayload({ payload, stamp });
  const shown = stamp ? stamp.version : version;
  const main = await bundleMain(shown, buildTime);
  fs.writeFileSync(path.join(stage, 'main.mjs'), main.js);
  fs.writeFileSync(path.join(stage, 'THIRD-PARTY-LICENSES.txt'), Buffer.concat([main.legal, Buffer.from(`\n${nodeHidLicenses()}\n`)]));
  fs.writeFileSync(path.join(stage, PRELOAD_NAME), await bundlePreload({ entry: path.join(root, ...LAYOUT.apps.devices.desktop.split('/'), 'preload.mjs') }));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  fs.writeFileSync(path.join(stage, 'package.json'), `${JSON.stringify(appPackage(pkg, stamp ? stamp.semver : pkg.version), null, 2)}\n`);
  if (icon) await renderIcons({ payload });
  copyWindowIcon(RESOURCES, stage);
  return { stage, payload, version: shown };
}

export function assertWorkDir(dir, repo = root) {
  return kitAssertWorkDir(dir, repo);
}

export function prepareWorkDir(dir = DESKTOP_WORK, repo = root) {
  return kitPrepareWorkDir(dir, repo);
}

export async function stelleKpsBereit({ vorhanden = false, holen = holeKps, pruefen = pruefeKpsDatei, ziel = KPS_ZIEL } = {}) {
  if (!vorhanden) await holen({ ziel });
  return pruefen(ziel);
}

export function setzeKps({ payload = PAYLOAD, mit, quelle = KPS_ZIEL, pruefen = pruefeKpsDatei } = {}) {
  const ziel = path.join(payload, 'extra', 'kps.exe');
  fs.mkdirSync(path.dirname(ziel), { recursive: true });
  if (!mit) { fs.rmSync(ziel, { force: true }); return null; }
  pruefen(quelle);
  fs.copyFileSync(quelle, ziel);
  return ziel;
}

export function kpsImPaket(work = DESKTOP_WORK) {
  const res = path.join(work, 'win-unpacked', 'resources');
  if (!fs.existsSync(res)) return [];
  return ['kps.exe', 'suite', 'tools', CALC_CHILD_NAME].filter((n) => !fs.existsSync(path.join(res, n))).map((n) => `win-unpacked/resources/${n} fehlt (extraResources in src/suite/desktop/package.json)`);
}

export function zipBuild(stamp, work = DESKTOP_WORK, base = DESKTOP_OUT) {
  return kitZipBuild(stamp, work, base);
}

export function copyRunnables(stamp, work = DESKTOP_WORK, base = DESKTOP_OUT) {
  return kitCopyRunnables(stamp, work, base);
}

export function publishInstaller(stamp, work = DESKTOP_WORK, base = DESKTOP_OUT) {
  return kitPublishInstaller(stamp, work, base);
}

export function publishAppImage(stamp, work = DESKTOP_WORK, base = DESKTOP_OUT) {
  return kitPublishAppImage(stamp, work, base);
}

export function publishMacZip(stamp, work = DESKTOP_WORK, base = DESKTOP_OUT) {
  return kitPublishMacZip(stamp, work, base);
}

const STAGE_ALLOWED = [/^package\.json$/, /^main\.mjs$/, /^icon\.png$/, /^preload\.cjs$/, /^THIRD-PARTY-LICENSES\.txt$/];
const STAGE_DATA = [/(^|\/)(catalog|settings)\.json$/i, /(^|\/)(products|state|data)(\/|$)/i, /\.(knxprod|knxproj|okxmem)$/i, /\.vd\d?$/i, /\.bak\.json$/i];
export const MIN_MEAN_LINE = 200;
const TEXT_EXT = /\.(m?js|cjs|css|html|txt|json|svg)$/i;

export function checkStage(dir, { root: repo = root, home = os.homedir() } = {}) {
  const problems = [];
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else files.push(p);
    }
  };
  walk(dir);
  const needles = [];
  for (const base of [repo, home]) {
    if (!base || base.length < 4) continue;
    const fwd = base.split(path.sep).join('/');
    const back = base.split('/').join('\\');
    needles.push(fwd, back, back.replaceAll('\\', '\\\\'));
  }
  for (const file of files) {
    const rel = path.relative(dir, file).split(path.sep).join('/');
    const bad = (why) => problems.push(`${rel}: ${why}`);
    if (STAGE_DATA.some((r) => r.test(rel))) bad('Daten-/Projektdatei darf nicht in die App');
    else if (!STAGE_ALLOWED.some((r) => r.test(rel))) bad('Datei außerhalb der erlaubten Liste (package.json, main.mjs, icon.png, preload.cjs, THIRD-PARTY-LICENSES.txt)');
    if (/\.map$/i.test(rel)) bad('Source Map');
    if (!TEXT_EXT.test(rel)) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (/[#@]\s*sourceMappingURL=/.test(text)) bad('Verweis auf eine Source Map (sourceMappingURL)');
    if (/\.(m?js|cjs|css)$/i.test(rel) && text.length >= 1000) {
      const lines = text.split('\n').length;
      if (text.length / lines < MIN_MEAN_LINE) bad(`nicht minimiert (mittlere Zeilenlänge ${Math.round(text.length / lines)} < ${MIN_MEAN_LINE})`);
    }
    const lower = text.toLowerCase();
    const hit = needles.find((n) => lower.includes(n.toLowerCase()));
    if (hit) bad(`Entwicklerpfad enthalten (${hit})`);
    else if (/(^|[^\w./-])ref\/(knxprod|knxproj|projekte|ets)/i.test(text)) bad('Pfad unter ref/ enthalten');
  }
  return problems;
}

export function checkPayload(dir = PAYLOAD) {
  const problems = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) { walk(f); continue; }
      const rel = path.relative(dir, f).split(path.sep).join('/');
      if (/\.map$/i.test(rel)) problems.push(`${rel}: Source Map`);
      else if (/\.(m?js|cjs|css)$/i.test(rel) && /[#@]\s*sourceMappingURL=/.test(fs.readFileSync(f, 'utf8'))) problems.push(`${rel}: Verweis auf eine Source Map (sourceMappingURL)`);
    }
  };
  if (fs.existsSync(dir)) walk(dir);
  return problems;
}

export function assertStage(dir = STAGE, payload = PAYLOAD) {
  const problems = [...checkStage(dir), ...[...checkPayload(payload), ...stageNativeProblems(payload)].map((x) => `payload/${x}`)];
  if (problems.length) throw new Error(`src/suite/desktop/app ist nicht verpackbar (nichts gebaut):\n- ${problems.join('\n- ')}`);
}

export { wslPath, shQuote, nodeVersionOk, wslBuildScript, prereqProblems };
export const macSteps = (input) => kitMacSteps({ appName: 'OpenKNX Suite', ...input });
const runLinuxBuilder = (args, env) => kitRunLinuxBuilder(args, env, { cwd: DESKTOP, nativeBin: bin('electron-builder'), cli: BUILDER_CLI, out: DESKTOP_WORK });
const buildMacViaLinux = (stamp) => kitBuildMacViaLinux({ desktop: DESKTOP, out: buildOutDir(stamp), args: builderArgs(stamp), env: { OPENKNX_BUILD: stamp.version }, appName: 'OpenKNX Suite', cli: BUILDER_CLI });

function run(cmd, args, env = {}) {
  runTool(cmd, args, { cwd: DESKTOP, env });
}

function ensureTools() {
  kitEnsureTools(TOOLS_DIR);
}

async function lauf() {
  const flags = new Set(process.argv.slice(2));
  const stufe = parseStufeArgs(process.argv.slice(2));
  if (!flags.has('--run')) niedrigePrioritaet();
  const started = Date.now();
  const all = flags.has('--all');
  if (all && !['win32', 'linux'].includes(process.platform)) throw new Error('--all (exe, AppImage, mac-Zip) läuft unter Windows (Linux und macOS über WSL) und unter Linux (alles direkt).');
  const step = (name, fn) => { try { fn(); } catch (e) { throw new Error(`Schritt „${name}“ fehlgeschlagen: ${e.message}`); } };
  const sa = await stufeAblauf({ stufe, desktop: DESKTOP, werkzeug: 'suite', baue: (stamp) => buildDesktopApp({ buildTime: stamp.iso, stamp }), pruefe: () => assertStage() });
  if (sa.fertig) return;
  const windowsKommt = !flags.has('--run') && !flags.has('--linux') && !flags.has('--mac');
  if (windowsKommt) await stelleKpsBereit({ vorhanden: flags.has('--kps-vorhanden') });
  ensureTools();
  if (all) assertPrereqs();
  const stamp = sa.stamp;
  if (!flags.has('--run')) prepareWorkDir();
  if (!flags.has('--run') && !flags.has('--dir')) prepareOutDir(DESKTOP_OUT, stamp.version, { all });
  const ds = sa.ausStufe ? { ueberspringen: false } : desktopStand('suite-desktop', { root, nurRun: flags.has('--run'), stageDa: fs.existsSync(path.join(STAGE, 'main.mjs')) });
  if (sa.ausStufe) { } else if (ds.ueberspringen) console.log(`Desktop-App aktuell, kein Neubau: ${path.relative(root, STAGE)}/`);
  else {
    if (flags.has('--run')) console.log('Build veraltet → baue neu (Suite Desktop) …');
    const { stage, version } = await buildDesktopApp({ buildTime: stamp.iso, stamp });
    assertStage();
    writeBuildStand('suite-desktop', { root, stand: ds.stand });
    console.log(`Desktop-App ${version} (intern ${stamp.semver}) vorbereitet: ${path.relative(root, stage)}/`);
  }
  const env = { OPENKNX_BUILD: stamp.version };
  const outDir = buildOutDir(stamp);
  const windows = () => {
    setzeKps({ mit: true });
    run(bin('electron-builder'), ['--projectDir', '.', ...winTargetArgs(process.platform, WIN_ZIELE), ...(flags.has('--dir') ? ['--dir'] : []), ...builderArgs(stamp), ...signArgs(), '--publish', 'never'], env);
    const fehlt = [...kpsImPaket(), ...nativeImPaket(DESKTOP_WORK)];
    if (fehlt.length) throw new Error(`Windows-Fassung unvollständig: ${fehlt.join(', ')}`);
    if (!flags.has('--dir')) for (const n of publishInstaller(stamp)) console.log(`  ${path.relative(root, path.join(outDir, n))}  (Installer)`);
  };
  const linux = () => { setzeKps({ mit: false }); runLinuxBuilder(['--projectDir', '.', '--linux', 'AppImage', '--x64', ...builderArgs(stamp), '--publish', 'never'], env); };
  const mac = () => (setzeKps({ mit: false }), process.platform === 'darwin'
    ? (run(bin('electron-builder'), ['--projectDir', '.', '--mac', 'zip', '--arm64', ...builderArgs(stamp), '--publish', 'never'], env), publishMacZip(stamp))
    : buildMacViaLinux(stamp));
  if (flags.has('--run')) {
    setzeKps({ mit: fs.existsSync(KPS_ZIEL) });
    run(bin('electron'), ['app']);
  } else if (all) {
    step('Windows (portable exe und Installer)', windows);
    step('Linux (AppImage)', linux);
    step('macOS (Zip)', mac);
    step('Zips zum Weitergeben', () => { zipBuild(stamp); if (!flags.has('--nur-zips')) copyRunnables(stamp); publishAppImage(stamp); });
    console.log(`\nAlle drei Versionen gebaut (Version ${stamp.version}, ${Math.round((Date.now() - started) / 1000)} s). Zum Weitergeben in ${path.relative(root, outDir)}/ (je Plattform eine Zip):`);
    for (const f of fs.readdirSync(outDir).filter((n) => n.includes(`-${stamp.version}-`) && /-(windows-x64|linux-x86_64|mac-arm64)\.zip$|-windows-x64-setup\.exe$|-linux-x86_64\.AppImage$/.test(n))) {
      console.log(`  ${f}  ${(fs.statSync(path.join(outDir, f)).size / 1048576).toFixed(1)} MB`);
    }
    console.log(`Arbeitsordner (Zwischenstände, wird je Build geleert): ${path.relative(root, DESKTOP_WORK)}/`);
  } else if (flags.has('--mac')) {
    mac();
    console.log(`macOS-Zip gebaut: ${path.relative(root, outDir)}/`);
  } else if (flags.has('--linux')) {
    linux();
    step('Zip zum Weitergeben', () => { zipBuild(stamp); if (!flags.has('--nur-zips')) copyRunnables(stamp); publishAppImage(stamp); });
    console.log(`Linux-AppImage gebaut: Zip in ${path.relative(root, outDir)}/, AppImage in ${path.relative(root, DESKTOP_WORK)}/`);
  } else {
    windows();
    if (!flags.has('--dir')) step('Zip zum Weitergeben', () => { zipBuild(stamp); publishAppImage(stamp); for (const e of flags.has('--nur-zips') ? [] : copyRunnables(stamp)) console.log(`  ${path.relative(root, e)}  (zum Starten)`); });
    console.log(flags.has('--dir') ? `Desktop-Programm entpackt: ${path.relative(root, DESKTOP_WORK)}/` : `Desktop-Programm gebaut: Zip in ${path.relative(root, outDir)}/, Zwischenstände in ${path.relative(root, DESKTOP_WORK)}/`);
  }
}

if (isMain(import.meta.url)) await lauf();
