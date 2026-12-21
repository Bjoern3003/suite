import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildStamp, buildOutDir, builderArgs } from '../../src/shared/desktop-kit/stamp.mjs';
import { outputDirs, prepareWorkDir, prepareOutDir, assertWorkDir } from '../../src/shared/desktop-kit/workdir.mjs';
import { zipBuild, copyRunnables, zipNameFor, publishMacZip } from '../../src/shared/desktop-kit/zip.mjs';
import { TOOLS_DIR, BUILDER_CLI, ensureTools, runTool, toolBin, winTargetArgs } from '../../src/shared/desktop-kit/tools.mjs';
import { assertPrereqs, runLinuxBuilder, buildMacViaLinux, macSteps, wslBuildScript, prereqProblems, nodeVersionOk } from '../../src/shared/desktop-kit/cross.mjs';
import { writeAppIcons } from '../../src/shared/desktop-kit/app-icon.mjs';
import { copyWindowIcon } from '../../src/shared/desktop-kit/window-icon.mjs';
import { stufeSvg } from '../../src/shared/desktop-kit/werkzeug-zeichen.mjs';
import { bundlePreload, PRELOAD_NAME } from '../../src/shared/desktop-kit/preload-build.mjs';
import { ERLAUBT, ERLAUBTE_DATEIEN, GESPERRT, TYPEN, LICENSES_FILE } from '../../src/virtual/control/static.mjs';
import { repoRoot } from '../../src/shared/repo/root.mjs';
import { LAYOUT } from '../../src/shared/repo/layout.mjs';
import { isMain } from '../../src/shared/repo/main.mjs';
import { niedrigePrioritaet } from '../../src/shared/repo/prioritaet.mjs';
import { desktopStand, writeBuildStand } from '../../src/shared/repo/build-stand.mjs';
import { parseStufeArgs, stufeAblauf } from '../../src/shared/desktop-kit/stufe.mjs';

export { buildStamp, buildOutDir, builderArgs, zipNameFor, zipBuild, publishMacZip, assertWorkDir, macSteps, wslBuildScript, prereqProblems, nodeVersionOk };

const root = repoRoot(import.meta.url);
export const VDESKTOP = path.join(root, ...LAYOUT.apps.virtual.desktop.split('/'));
export const STAGE = path.join(VDESKTOP, 'app');
export const PAYLOAD = path.join(VDESKTOP, 'payload');
export const RESOURCES = path.join(VDESKTOP, 'resources');
const dirs = outputDirs('virtual-desktop', root);
export const DESKTOP_OUT = dirs.out;
export const DESKTOP_WORK = dirs.work;
export const ICON_SOURCE = path.join(root, 'src', 'virtual', 'ui', 'icons', 'tool-app-icon.svg');
export const APP_PRODUCT = 'OpenKNX Virtual';
export { BUILDER_CLI };
export const PRODUCTS = path.join(root, ...LAYOUT.apps.virtual.products.split('/'));

export function appPackage(version, license = 'EUPL-1.2') {
  return { name: 'openknx-virtual', productName: 'OpenKNX Virtual', version, description: 'OpenKNX Virtual – virtueller KNX-Bus', author: 'OpenKNX', license, type: 'module', main: 'main.mjs', desktopName: 'openknx-virtual.desktop' };
}

async function bundleMain(version, buildTime) {
  const { default: esbuild } = await import('esbuild');
  const r = await esbuild.build({
    entryPoints: [path.join(VDESKTOP, 'main.js')],
    bundle: true, format: 'esm', platform: 'node', target: 'node24', minify: true, keepNames: true, legalComments: 'external',
    external: ['electron'], outfile: path.join(STAGE, 'main.mjs'), write: false, logLevel: 'error',
    define: { OPENKNX_VERSION: JSON.stringify(version), OPENKNX_BUILD_TIME: JSON.stringify(buildTime ?? null) },
    banner: { js: "import { createRequire as __openknxRequire } from 'node:module'; const require = __openknxRequire(import.meta.url);" },
  });
  const js = r.outputFiles.find((f) => f.path.endsWith('.mjs'));
  const legal = r.outputFiles.find((f) => f.path.endsWith('.LEGAL.txt'));
  return { js: js.contents, legal: legal?.contents ?? new Uint8Array() };
}

export const WORKER_NAME = 'knxprod-worker.mjs';
export async function bundleKnxprodWorker(outfile) {
  const { default: esbuild } = await import('esbuild');
  await esbuild.build({
    entryPoints: [path.join(root, ...LAYOUT.apps.virtual.root.split('/'), 'plant', WORKER_NAME)],
    bundle: true, format: 'esm', platform: 'node', target: 'node24', minify: true, keepNames: true, legalComments: 'none', outfile, logLevel: 'error',
    banner: { js: "import { createRequire as __openknxRequire } from 'node:module'; const require = __openknxRequire(import.meta.url);" },
  });
  return outfile;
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
  files.push(...ERLAUBTE_DATEIEN, LICENSES_FILE);
  return [...new Set(files)].filter((rel) => !GESPERRT.some((re) => re.test(rel)) && (TYPEN.has(path.extname(rel).toLowerCase()) || rel === LICENSES_FILE)).sort();
}

export function productFiles(dir = PRODUCTS) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  return [...new Set(manifest.map((p) => p.file))].sort();
}

export function stagePayload({ payload = PAYLOAD, repo = root, products = path.join(repo, ...LAYOUT.apps.virtual.products.split('/')) } = {}) {
  fs.rmSync(payload, { recursive: true, force: true });
  const web = webFiles(repo);
  for (const rel of web) {
    const to = path.join(payload, 'web', ...rel.split('/'));
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(repo, ...rel.split('/')), to);
  }
  fs.mkdirSync(path.join(payload, 'products'), { recursive: true });
  const names = productFiles(products);
  for (const n of ['manifest.json', ...names]) fs.copyFileSync(path.join(products, n), path.join(payload, 'products', n));
  return { web: web.length, products: names.length };
}

export function checkPackage({ app = STAGE, payload = PAYLOAD, repo = root, home = os.homedir() } = {}) {
  const problems = [];
  const rel = (base, f) => path.relative(base, f).split(path.sep).join('/');
  let listed = new Set();
  try { listed = new Set(productFiles(path.join(payload, 'products'))); } catch { problems.push('products/manifest.json fehlt oder ist unlesbar'); }
  const needles = [];
  for (const base of [repo, home]) {
    if (!base || base.length < 4) continue;
    needles.push(base.split(path.sep).join('/'), base.split('/').join('\\'), base.split('/').join('\\').replaceAll('\\', '\\\\'));
  }
  const textExt = /\.(m?js|cjs|css|html|txt|json|svg)$/i;
  if (fs.existsSync(payload) && !fs.existsSync(path.join(payload, WORKER_NAME))) problems.push(`payload/${WORKER_NAME}: fehlt (Worker der eingelesenen knxprods, VIR-57)`);
  for (const [base, label] of [[app, 'app'], [payload, 'payload']]) {
    if (!fs.existsSync(base)) { problems.push(`${label}: Ordner fehlt`); continue; }
    for (const f of walk(base)) {
      const r = rel(base, f);
      const name = `${label}/${r}`;
      const bad = (why) => problems.push(`${name}: ${why}`);
      if (/\.state\.json$/i.test(r)) bad('Zustandsdatei (*.state.json) darf nicht ins Paket');
      if (/(^|\/)openknx-virtual(\.settings|\.alt[^/]*)?\.(xml|json)$/i.test(r) || /\.settings\.alt\.json$/i.test(r)) bad('Anlagen- oder Einstellungsdatei (Nutzerdaten) darf nicht ins Paket');
      if (/\.(knxproj|okxmem)$/i.test(r) || /(^|\/)(data|state)\//i.test(r)) bad('Projekt- oder Datendatei darf nicht ins Paket');
      if (/\.knxprod$/i.test(r) && !(label === 'payload' && r.startsWith('products/') && listed.has(r.slice('products/'.length)))) bad('knxprod, die nicht zu den unsignierten Testprodukten des Manifests gehört');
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

export async function buildDesktopApp({ stamp, icon = true } = {}) {
  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.mkdirSync(STAGE, { recursive: true });
  const main = await bundleMain(stamp.version, stamp.iso);
  fs.writeFileSync(path.join(STAGE, 'main.mjs'), main.js);
  fs.writeFileSync(path.join(STAGE, 'THIRD-PARTY-LICENSES.txt'), main.legal);
  fs.writeFileSync(path.join(STAGE, PRELOAD_NAME), await bundlePreload());
  fs.writeFileSync(path.join(STAGE, 'package.json'), `${JSON.stringify(appPackage(stamp.semver), null, 2)}\n`);
  const payload = stagePayload();
  await bundleKnxprodWorker(path.join(PAYLOAD, WORKER_NAME));
  if (icon) await writeAppIcons(RESOURCES, (T) => stufeSvg('virtual', T));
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
  if (!['win32', 'linux'].includes(process.platform) && !flags.has('--run') && !flags.has('--linux') && !flags.has('--mac') && !stufe.nur) throw new Error('Die portable exe von OpenKNX Virtual baut nur Windows und Linux; unter macOS --mac (macOS-Zip).');
  const step = (name, fn) => { try { fn(); } catch (e) { throw new Error(`Schritt „${name}“ fehlgeschlagen: ${e.message}`); } };
  const sa = await stufeAblauf({ stufe, desktop: VDESKTOP, werkzeug: 'virtual', baue: (stamp) => buildDesktopApp({ stamp }), pruefe: () => assertPackage() });
  if (sa.fertig) return;
  ensureTools(TOOLS_DIR);
  if (all) assertPrereqs();
  const stamp = sa.stamp;
  if (!flags.has('--run')) prepareWorkDir(DESKTOP_WORK, root);
  assertWorkDir(DESKTOP_WORK, root);
  if (!flags.has('--run') && !flags.has('--dir')) prepareOutDir(DESKTOP_OUT, stamp.version, { all });
  const ds = sa.ausStufe ? { ueberspringen: false } : desktopStand('virtual-desktop', { root, nurRun: flags.has('--run'), stageDa: fs.existsSync(path.join(STAGE, 'main.mjs')) });
  if (sa.ausStufe) { } else if (ds.ueberspringen) console.log(`Desktop-App aktuell, kein Neubau: ${path.relative(root, STAGE)}/`);
  else {
    if (flags.has('--run')) console.log('Build veraltet → baue neu (Virtual Desktop) …');
    const r = await buildDesktopApp({ stamp });
    assertPackage();
    writeBuildStand('virtual-desktop', { root, stand: ds.stand });
    console.log(`Desktop-App ${stamp.version} (intern ${stamp.semver}) vorbereitet: ${path.relative(root, r.stage)}/ (${r.web} Dateien der Oberfläche, ${r.products} Testprodukte)`);
  }
  const env = { OPENKNX_BUILD: stamp.version };
  const outDir = buildOutDir(stamp, DESKTOP_OUT);
  const builder = (extra) => runTool(toolBin('electron-builder'), ['--projectDir', '.', ...extra, ...builderArgs(stamp), '--publish', 'never'], { cwd: VDESKTOP, env });
  const windows = () => builder([...winTargetArgs(), ...(flags.has('--dir') ? ['--dir'] : [])]);
  const linux = () => runLinuxBuilder(['--projectDir', '.', '--linux', 'AppImage', '--x64', ...builderArgs(stamp), '--publish', 'never'], env, { cwd: VDESKTOP, nativeBin: toolBin('electron-builder'), cli: BUILDER_CLI, out: DESKTOP_WORK });
  const mac = () => (process.platform === 'darwin'
    ? (builder(['--mac', 'zip', '--arm64']), publishMacZip(stamp, DESKTOP_WORK, DESKTOP_OUT))
    : buildMacViaLinux({ desktop: VDESKTOP, out: outDir, args: builderArgs(stamp), env, appName: APP_PRODUCT, cli: BUILDER_CLI }));
  const list = () => {
    for (const n of fs.readdirSync(outDir).filter((f) => f.includes(`-${stamp.version}-`) && /.zip$/.test(f))) console.log(`  ${path.relative(root, path.join(outDir, n))}  ${(fs.statSync(path.join(outDir, n)).size / 1048576).toFixed(1)} MB`);
  };
  if (flags.has('--run')) {
    runTool(toolBin('electron'), ['app'], { cwd: VDESKTOP });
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
      console.log(`Desktop-Programm gebaut (Version ${stamp.version}): Zip in ${path.relative(root, outDir)}/, Zwischenstände in ${path.relative(root, DESKTOP_WORK)}/`);
    }
  }
}

if (isMain(import.meta.url)) await lauf();
