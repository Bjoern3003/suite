import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wslPath, shQuote, nodeVersionOk, wslBuildScript, runLinuxBuilder as kitRunLinuxBuilder, macSteps as kitMacSteps, prereqProblems, assertPrereqs, buildMacViaLinux as kitBuildMacViaLinux } from '../../src/shared/desktop-kit/cross.mjs';
import { desktopChildEntry } from '../../src/editor/server/calc-vm.js';
import { buildDate, buildStamp, buildOutDir as kitBuildOutDir, builderArgs } from '../../src/shared/desktop-kit/stamp.mjs';
import { assertWorkDir as kitAssertWorkDir, prepareWorkDir as kitPrepareWorkDir, prepareOutDir } from '../../src/shared/desktop-kit/workdir.mjs';
import { zipNameFor, zipArtifact, zipBuild as kitZipBuild, copyRunnables as kitCopyRunnables, publishMacZip as kitPublishMacZip } from '../../src/shared/desktop-kit/zip.mjs';
import { toolEnv, toolsCurrent, ensureTools as kitEnsureTools, runTool, toolBin, winTargetArgs, TOOLS_DIR, BUILDER_CLI } from '../../src/shared/desktop-kit/tools.mjs';
import { writeAppIcons } from '../../src/shared/desktop-kit/app-icon.mjs';
import { copyWindowIcon } from '../../src/shared/desktop-kit/window-icon.mjs';
import { stufeSvg } from '../../src/shared/desktop-kit/werkzeug-zeichen.mjs';
import { repoRoot } from '../../src/shared/repo/root.mjs';
import { LAYOUT } from '../../src/shared/repo/layout.mjs';
import { isMain } from '../../src/shared/repo/main.mjs';
import { niedrigePrioritaet } from '../../src/shared/repo/prioritaet.mjs';
import { desktopStand, writeBuildStand } from '../../src/shared/repo/build-stand.mjs';
import { parseStufeArgs, stufeAblauf } from '../../src/shared/desktop-kit/stufe.mjs';
import { stageNodeHid, stageNativeProblems, nativeImPaket, nodeHidLicenses } from '../shared/node-hid-native.mjs';

const root = repoRoot(import.meta.url);
export const DESKTOP = path.join(root, ...LAYOUT.apps.editor.desktop.split('/'));
export const STAGE = path.join(DESKTOP, 'app');
export const RESOURCES = path.join(DESKTOP, 'resources');
export const PAYLOAD = path.join(DESKTOP, 'payload');
export const CALC_CHILD_NAME = 'calc-child.cjs';
export const CALC_MEMORY_MB = 64;
export const DESKTOP_OUT = path.join(root, 'build', 'editor-desktop');
export const DESKTOP_WORK = path.join(root, 'build', 'tmp', 'editor-desktop');
export const ICON_SOURCE = path.join(root, 'src', 'editor', 'web', 'icons', 'tool-app-icon.svg');
const bin = (name) => toolBin(name, TOOLS_DIR);

export { buildDate, buildStamp, builderArgs, zipNameFor, zipArtifact, toolEnv, toolsCurrent, TOOLS_DIR, BUILDER_CLI };

export function appPackage(main, version = main.version) {
  return {
    name: 'openknx-editor',
    productName: 'OpenKNX Editor',
    version,
    description: 'OpenKNX Editor – KNX-Projekte bearbeiten wie in der ETS6',
    author: 'OpenKNX',
    license: main.license,
    type: 'module',
    main: 'main.mjs',
    desktopName: 'openknx-editor.desktop',
  };
}

export function buildOutDir(stamp, base = DESKTOP_OUT) {
  return kitBuildOutDir(stamp, base);
}

async function bundleMain(version, buildTime) {
  const { default: esbuild } = await import('esbuild');
  const { parserSumDefine } = await import('../shared/build.js');
  const r = await esbuild.build({
    entryPoints: [path.join(DESKTOP, 'main.js')],
    bundle: true, format: 'esm', platform: 'node', target: 'node24', minify: true, keepNames: true, legalComments: 'external',
    external: ['electron'], outfile: path.join(STAGE, 'main.mjs'), write: false, logLevel: 'error',
    define: { OPENKNX_VERSION: JSON.stringify(version), OPENKNX_BUILD_TIME: JSON.stringify(buildTime ?? null), ...parserSumDefine() },
    banner: { js: "import { createRequire as __openknxRequire } from 'node:module'; const require = __openknxRequire(import.meta.url);" },
  });
  const js = r.outputFiles.find((f) => f.path.endsWith('.mjs'));
  const legal = r.outputFiles.find((f) => f.path.endsWith('.LEGAL.txt'));
  return { js: js.contents, legal: legal?.contents ?? new Uint8Array() };
}

const renderIcons = () => writeAppIcons(RESOURCES, (T) => stufeSvg('editor', T));

export function stagePayload({ payload = PAYLOAD } = {}) {
  fs.rmSync(payload, { recursive: true, force: true });
  fs.mkdirSync(payload, { recursive: true });
  fs.writeFileSync(path.join(payload, CALC_CHILD_NAME), desktopChildEntry(CALC_MEMORY_MB));
  return { payload };
}

export async function stageProbeWorker({ payload = PAYLOAD } = {}) {
  const { bundleProbeWorker, PROBE_WORKER_NAME } = await import('../shared/build.js');
  fs.mkdirSync(payload, { recursive: true });
  await bundleProbeWorker(path.join(payload, PROBE_WORKER_NAME));
  return { payload };
}

export async function buildDesktopApp({ stage = STAGE, payload = PAYLOAD, icon = true, buildTime = null, stamp = null } = {}) {
  const { buildEditor, PROBE_WORKER_NAME } = await import('../shared/build.js');
  const editor = await buildEditor({ out: stage, date: stamp ? new Date(stamp.iso) : undefined });
  const version = stamp ? stamp.version : editor.version;
  fs.rmSync(path.join(stage, 'server.mjs'), { force: true });
  fs.rmSync(path.join(stage, PROBE_WORKER_NAME), { force: true });
  const main = await bundleMain(version, buildTime);
  fs.writeFileSync(path.join(stage, 'main.mjs'), main.js);
  fs.writeFileSync(path.join(stage, 'THIRD-PARTY-LICENSES.txt'), Buffer.concat([Buffer.from(main.legal), Buffer.from(`\n${nodeHidLicenses()}\n`)]));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  fs.writeFileSync(path.join(stage, 'package.json'), `${JSON.stringify(appPackage(pkg, stamp ? stamp.semver : pkg.version), null, 2)}\n`);
  stagePayload({ payload });
  await stageProbeWorker({ payload });
  await stageNodeHid({ payload });
  if (icon) await renderIcons();
  copyWindowIcon(RESOURCES, stage);
  return { stage, payload, version };
}

export function assertWorkDir(dir, repo = root) {
  return kitAssertWorkDir(dir, repo);
}

export function prepareWorkDir(dir = DESKTOP_WORK, repo = root) {
  return kitPrepareWorkDir(dir, repo);
}

export function zipBuild(stamp, work = DESKTOP_WORK, base = DESKTOP_OUT) {
  return kitZipBuild(stamp, work, base);
}

export function copyRunnables(stamp, work = DESKTOP_WORK, base = DESKTOP_OUT) {
  return kitCopyRunnables(stamp, work, base);
}

export function publishMacZip(stamp, work = DESKTOP_WORK, base = DESKTOP_OUT) {
  return kitPublishMacZip(stamp, work, base);
}

const STAGE_ALLOWED = [/^package\.json$/, /^main\.mjs$/, /^icon\.png$/,/^THIRD-PARTY-LICENSES\.txt$/, /^public\/index\.html$/, /^public\/assets\/[\w.-]+-[0-9a-f]{8}\.[a-z0-9]+$/i];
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
    else if (!STAGE_ALLOWED.some((r) => r.test(rel))) bad('Datei außerhalb der erlaubten Liste (package.json, main.mjs, icon.png, THIRD-PARTY-LICENSES.txt, public/index.html, public/assets/<name>-<hash>.<ext>)');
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

export function assertStage(dir = STAGE, payload = PAYLOAD) {
  const problems = [...checkStage(dir), ...stageNativeProblems(payload).map((x) => `payload/${x}`)];
  if (problems.length) throw new Error(`src/editor/desktop/app ist nicht verpackbar (nichts gebaut):\n- ${problems.join('\n- ')}`);
}

export { wslPath, shQuote, nodeVersionOk, wslBuildScript, prereqProblems };
export const macSteps = (input) => kitMacSteps({ appName: 'OpenKNX Editor', ...input });
const runLinuxBuilder = (args, env) => kitRunLinuxBuilder(args, env, { cwd: DESKTOP, nativeBin: bin('electron-builder'), cli: BUILDER_CLI, out: DESKTOP_WORK });
const buildMacViaLinux = (stamp) => kitBuildMacViaLinux({ desktop: DESKTOP, out: buildOutDir(stamp), args: builderArgs(stamp), env: { OPENKNX_BUILD: stamp.version }, appName: 'OpenKNX Editor', cli: BUILDER_CLI });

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
  const sa = await stufeAblauf({ stufe, desktop: DESKTOP, werkzeug: 'editor', baue: (stamp) => buildDesktopApp({ buildTime: stamp.iso, stamp }), pruefe: () => assertStage() });
  if (sa.fertig) return;
  ensureTools();
  if (all) assertPrereqs();
  const stamp = sa.stamp;
  if (!flags.has('--run')) prepareWorkDir();
  if (!flags.has('--run') && !flags.has('--dir')) prepareOutDir(DESKTOP_OUT, stamp.version, { all });
  const ds = sa.ausStufe ? { ueberspringen: false } : desktopStand('editor-desktop', { root, nurRun: flags.has('--run'), stageDa: fs.existsSync(path.join(STAGE, 'main.mjs')) });
  if (sa.ausStufe) { } else if (ds.ueberspringen) console.log(`Desktop-App aktuell, kein Neubau: ${path.relative(root, STAGE)}/`);
  else {
    if (flags.has('--run')) console.log('Build veraltet → baue neu (Editor Desktop) …');
    const { stage, version } = await buildDesktopApp({ buildTime: stamp.iso, stamp });
    assertStage();
    writeBuildStand('editor-desktop', { root, stand: ds.stand });
    console.log(`Desktop-App ${version} (intern ${stamp.semver}) vorbereitet: ${path.relative(root, stage)}/`);
  }
  const env = { OPENKNX_BUILD: stamp.version };
  const outDir = buildOutDir(stamp);
  const windows = () => {
    run(bin('electron-builder'), ['--projectDir', '.', ...winTargetArgs(), ...(flags.has('--dir') ? ['--dir'] : []), ...builderArgs(stamp), '--publish', 'never'], env);
    const fehlt = nativeImPaket(DESKTOP_WORK);
    if (fehlt.length) throw new Error(`Windows-Fassung unvollständig: ${fehlt.join(', ')}`);
  };
  const linux = () => runLinuxBuilder(['--projectDir', '.', '--linux', 'AppImage', '--x64', ...builderArgs(stamp), '--publish', 'never'], env);
  const mac = () => (process.platform === 'darwin'
    ? (run(bin('electron-builder'), ['--projectDir', '.', '--mac', 'zip', '--arm64', ...builderArgs(stamp), '--publish', 'never'], env), publishMacZip(stamp))
    : buildMacViaLinux(stamp));
  if (flags.has('--run')) {
    run(bin('electron'), ['app']);
  } else if (all) {
    step('Windows (portable exe)', windows);
    step('Linux (AppImage)', linux);
    step('macOS (Zip)', mac);
    step('Zips zum Weitergeben', () => { zipBuild(stamp); if (!flags.has('--nur-zips')) copyRunnables(stamp); });
    console.log(`\nAlle drei Versionen gebaut (Version ${stamp.version}, ${Math.round((Date.now() - started) / 1000)} s). Zum Weitergeben in ${path.relative(root, outDir)}/ (je Plattform eine Zip):`);
    for (const f of fs.readdirSync(outDir).filter((n) => n.includes(`-${stamp.version}-`) && /-(windows-x64|linux-x86_64|mac-arm64)\.zip$/.test(n))) {
      console.log(`  ${f}  ${(fs.statSync(path.join(outDir, f)).size / 1048576).toFixed(1)} MB`);
    }
    console.log(`Arbeitsordner (Zwischenstände, wird je Build geleert): ${path.relative(root, DESKTOP_WORK)}/`);
  } else if (flags.has('--mac')) {
    mac();
    console.log(`macOS-Zip gebaut: ${path.relative(root, outDir)}/`);
  } else if (flags.has('--linux')) {
    linux();
    step('Zip zum Weitergeben', () => { zipBuild(stamp); if (!flags.has('--nur-zips')) copyRunnables(stamp); });
    console.log(`Linux-AppImage gebaut: Zip in ${path.relative(root, outDir)}/, AppImage in ${path.relative(root, DESKTOP_WORK)}/`);
  } else {
    windows();
    if (!flags.has('--dir')) step('Zip zum Weitergeben', () => { zipBuild(stamp); for (const e of flags.has('--nur-zips') ? [] : copyRunnables(stamp)) console.log(`  ${path.relative(root, e)}  (zum Starten)`); });
    console.log(flags.has('--dir') ? `Desktop-Programm entpackt: ${path.relative(root, DESKTOP_WORK)}/` : `Desktop-Programm gebaut: Zip in ${path.relative(root, outDir)}/, Zwischenstände in ${path.relative(root, DESKTOP_WORK)}/`);
  }
}

if (isMain(import.meta.url)) await lauf();
