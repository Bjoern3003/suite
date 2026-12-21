import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import esbuild from 'esbuild';
import { repoRoot } from '../../src/shared/repo/root.mjs';
import { LAYOUT } from '../../src/shared/repo/layout.mjs';
import { execFileSync } from 'node:child_process';
import { buildDate, buildStamp } from '../../src/shared/desktop-kit/stamp.mjs';
import { fingerprint, writeBuildStand } from '../../src/shared/repo/build-stand.mjs';
import { isMain } from '../../src/shared/repo/main.mjs';
import { niedrigePrioritaet } from '../../src/shared/repo/prioritaet.mjs';
import { parserSourceSum } from '../../src/shared/repo/parser-sum.mjs';
import { writeStartFiles as writeStartFilesOf } from './start-files.mjs';

const root = repoRoot(import.meta.url);
const at = (rel) => path.join(root, ...rel.split('/'));
const posixRel = (abs) => path.relative(root, abs).split(path.sep).join('/');
const underDir = (rel, dir) => rel === dir || rel.startsWith(`${dir}/`);
export const VIEWER_OUT = at(`${LAYOUT.build.out}/viewer`);
export const EDITOR_OUT = at(`${LAYOUT.build.out}/editor`);
export const STYLEGUIDE_OUT = at(`${LAYOUT.build.out}/styleguide`);
export const SUITE_OUT = at(`${LAYOUT.build.out}/suite`);
export const HASH_LEN = 8;
export const parserSumDefine = () => ({ OPENKNX_PARSER_SUM: JSON.stringify(parserSourceSum().sum) });
export const ASSET_DIR = 'assets';

export const DEV_BUILD_ENV = 'OPENKNX_DEV_BUILD';
const gitHashNow = () => { try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; } catch { return null; } };
export const stampFor = (date, env = process.env) => (date === undefined && !env.SOURCE_DATE_EPOCH && env[DEV_BUILD_ENV] === '1'
  ? { version: '', iso: null, devHash: gitHashNow() }
  : buildStamp(date ?? buildDate(env)));

const minifyCss = (css) => esbuild.transformSync(css, { loader: 'css', minify: true, legalComments: 'none' }).code;

export const hashOf = (content) => crypto.createHash('sha256').update(content).digest('hex').slice(0, HASH_LEN);

async function bundleWorker(stamp, legal) {
  const r = await esbuild.build({
    entryPoints: [at(`${LAYOUT.apps.viewer.worker}/worker-entry.js`)],
    bundle: true, format: 'iife', platform: 'browser', target: 'es2020', minify: true, legalComments: legal ? 'external' : 'none', write: false, ...(legal && { outfile: path.join(root, 'engine.js') }),
    alias: { 'adm-zip': at(`${LAYOUT.apps.viewer.worker}/adm-zip.js`) },
    inject: [at(`${LAYOUT.apps.viewer.worker}/buffer-inject.js`)],
    define: { global: 'globalThis', ...(stamp && { OPENKNX_VERSION: JSON.stringify(stamp.version), OPENKNX_BUILD_TIME: JSON.stringify(stamp.iso), OPENKNX_DEV_HASH: JSON.stringify(stamp.devHash ?? null) }) },
  });
  return takeLegal(r, legal);
}

function takeLegal(r, legal) {
  if (legal) {
    const lg = r.outputFiles.find((f) => f.path.endsWith('.LEGAL.txt'));
    if (lg) legal.push(Buffer.from(lg.contents).toString('utf8').trim());
    return r.outputFiles.find((f) => !f.path.endsWith('.LEGAL.txt')).contents;
  }
  return r.outputFiles[0].contents;
}

async function bundleApp(entry, workerPath, format = 'esm', legal = null) {
  const configFile = path.join(path.dirname(entry), 'config.js');
  const workerName = workerPath && {
    name: 'worker-name',
    setup(b) {
      b.onLoad({ filter: /[\\/]config\.js$/ }, (args) => {
        if (path.resolve(args.path) !== configFile) return undefined;
        const text = fs.readFileSync(args.path, 'utf8');
        const n = text.split("worker: 'engine.js'").length - 1;
        if (n !== 1) throw new Error(`${path.relative(root, args.path)}: erwartet genau einmal worker: 'engine.js' (gefunden: ${n})`);
        return { contents: text.replace("worker: 'engine.js'", `worker: ${JSON.stringify(workerPath)}`), loader: 'js' };
      });
    },
  };
  const r = await esbuild.build({
    entryPoints: [entry], bundle: true, format, platform: 'browser', target: 'esnext', minify: true,
    legalComments: legal ? 'external' : 'none', write: false, plugins: workerName ? [workerName] : [], ...(legal && { outfile: path.join(root, 'app.js') }),
  });
  return takeLegal(r, legal);
}

export function assertNoData(out) {
  const target = path.resolve(out);
  for (const name of ['data', 'catalog.json', 'products', 'state']) {
    if (fs.existsSync(path.join(target, name))) throw new Error(`Build-Ziel ${target} enthält Daten (${name}) – Abbruch, nichts gelöscht`);
  }
}

function cleanOut(out) {
  assertNoData(out);
  fs.rmSync(out, { recursive: true, force: true });
}

async function buildUi({ page, entry, base, out, worker, standalone = false, stamp, rootRefs = false, extraRoots = [], legal = null }) {
  fs.mkdirSync(path.join(out, ASSET_DIR), { recursive: true });

  const emitted = new Map();
  const emit = (name, ext, content) => {
    const rel = `${ASSET_DIR}/${name}-${hashOf(content)}${ext}`;
    fs.writeFileSync(path.join(out, rel), content);
    return rel;
  };
  const emitFile = (src) => {
    if (!emitted.has(src)) {
      if (!fs.existsSync(src)) throw new Error(`Verweis auf fehlende Datei ${path.relative(root, src)}`);
      const ext = path.extname(src);
      emitted.set(src, emit(path.basename(src, ext), ext, fs.readFileSync(src)));
    }
    return emitted.get(src);
  };
  const designCss = (src) => underDir(posixRel(src), LAYOUT.shared.design) || underDir(posixRel(src), LAYOUT.apps.styleguide.dir);
  const cssText = (src, prefix = '', seen = new Set()) => {
    if (seen.has(src)) throw new Error(`${path.relative(root, src)}: doppelter/zyklischer @import`);
    seen.add(src);
    if (!fs.existsSync(src)) throw new Error(`Verweis auf fehlende Datei ${path.relative(root, src)}`);
    let css = fs.readFileSync(src, 'utf8');
    const woff = ',url("../fonts/materialdesignicons-webfont.woff") format("woff")';
    if (css.includes(woff)) css = css.split(woff).join('');
    if (designCss(src)) {
      css = `${css.replace(/\/\*[\s\S]*?\*\//g, '').split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean).join('\n')}\n`;
    }
    const imports = [];
    css = css.replace(/^@import url\("([^"]+)"\);[ \t]*\r?\n?/gm, (all, ref) => {
      if (/^([a-z]+:|\/)/i.test(ref)) throw new Error(`${path.relative(root, src)}: absoluter @import ${ref}`);
      imports.push(cssText(path.resolve(path.dirname(src), ref), prefix, seen));
      return '';
    });
    if (/@import\b/.test(css.replace(/\/\*[\s\S]*?\*\//g, ''))) throw new Error(`${path.relative(root, src)}: @import nur als eigene Zeile @import url("…");`);
    css = css.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/g, (all, d, s, bare) => {
      const ref = d ?? s ?? bare;
      if (/^(data:|#)/.test(ref)) return all;
      if (/^([a-z]+:|\/)/i.test(ref)) throw new Error(`${path.relative(root, src)}: absoluter Verweis ${ref}`);
      const target = path.resolve(path.dirname(src), ref.replace(/[?#].*$/, ''));
      return `url("${prefix}${path.posix.basename(emitFile(target))}")`;
    });
    return imports.join('') + css;
  };
  const cssName = (src) => (posixRel(src) === LAYOUT.shared.designCss ? 'style' : path.basename(src, '.css').replace(/\.min$/, ''));
  const emitCss = (src) => {
    if (emitted.has(src)) return emitted.get(src);
    const rel = emit(cssName(src), '.css', minifyCss(cssText(src)));
    emitted.set(src, rel);
    return rel;
  };

  const engine = worker ? emit('engine', '.js', await bundleWorker(stamp, legal)) : null;
  let appJs = await bundleApp(entry, engine, standalone ? 'iife' : 'esm', legal);
  {
    let text = Buffer.from(appJs).toString('utf8');
    text = text.replace(/(["'`])\/?src\/(shared\/assets\/[A-Za-z0-9._-]+\.(?:svg|png))\1/g, (all, q, rel) => `${q}${emitFile(at(`src/${rel}`))}${q}`);
    const rest = rootRefs && text.match(/["'`]\/?src\/[^"'`]*["'`]/);
    if (rest) throw new Error(`${path.relative(root, entry)}: Verweis ${rest[0]} im gebauten Code nicht aufgelöst`);
    text = text.replace(/(["'`])LICENSES\.md\1/g, (all, q) => `${q}${emit('licenses', '.txt', fs.readFileSync(at('LICENSES.md')))}${q}`);
    appJs = text;
  }
  const appRel = emit('app', '.js', appJs);

  const pageName = path.relative(root, page).split(path.sep).join('/');
  const resolveRef = (ref) => {
    const rooted = rootRefs && !/^([a-z]+:|\/\/)/i.test(ref);
    const target = rooted ? path.join(root, ...ref.replace(/^\//, '').split('/')) : path.resolve(base, ref);
    if ((!rooted && /^([a-z]+:|\/)/i.test(ref)) || ![...LAYOUT.uiRoots, ...extraRoots].some((d) => underDir(posixRel(target), d))) {
      throw new Error(`${pageName}: unerwarteter Verweis ${ref}`);
    }
    return target;
  };
  const inDesign = (target) => designCss(target);
  let html = fs.readFileSync(page, 'utf8');
  html = html.replace(/<!--\s*Seite der App\.[\s\S]*?-->\n/, '');
  const inline = [];
  if (standalone) {
    html = html.replace(/<link rel="stylesheet" href="([^"]*)">/g, (all, ref) => {
      const target = resolveRef(ref);
      if (!inDesign(target)) return all;
      inline.push(cssText(target, `${ASSET_DIR}/`));
      return `<!--inline-css:${inline.length - 1}-->`;
    });
    html = html.replace(/<script type="module" src="/g, '<script defer src="');
  }
  html = html.replace(/\b(href|src)="([^"]*)"/g, (all, attr, ref) => {
    const target = resolveRef(ref);
    let rel;
    if (target === at(LAYOUT.shared.splash)) {
      if (!emitted.has(target)) emitted.set(target, emit('splash', '.js', esbuild.transformSync(fs.readFileSync(target, 'utf8'), { loader: 'js', minify: true, legalComments: 'none' }).code));
      rel = emitted.get(target);
    } else if (ref.endsWith('.js')) {
      if (target !== path.resolve(entry)) throw new Error(`${pageName}: Skript ${ref} ist nicht der Einstieg ${path.relative(root, entry)}`);
      rel = appRel;
    } else if (ref.endsWith('.css')) rel = emitCss(target);
    else rel = emitFile(target);
    return `${attr}="${rel}"`;
  });
  html = html.replace(/<!--(?!inline-css:)[\s\S]*?-->/g, '').replace(/\s*\n\s*/g, ' ').replace(/>\s+</g, '> <').trim();
  if (inline.length) {
    const js = `(function(t){var a=[];t.forEach(function(x){var s=new CSSStyleSheet();s.replaceSync(x);a.push(s)});document.adoptedStyleSheets=document.adoptedStyleSheets.concat(a)})(${JSON.stringify(inline)});
`;
    const cssJs = emit('css', '.js', js);
    html = html.replace(/<!--inline-css:(\d+)-->/g, (all, i) => (Number(i) === 0 ? `<script src="${cssJs}"></script>` : ''));
  }
  fs.writeFileSync(path.join(out, 'index.html'), `${html}\n`);
  return { out, app: appRel, engine };
}

function standVorBau(key, out, standard) {
  return path.resolve(out) === path.resolve(standard) ? fingerprint(key, { root }) : null;
}

const uiOf = (name) => {
  const b = LAYOUT.build[name];
  return { page: at(b.page), entry: at(b.entry), base: at(b.base), worker: b.worker, standalone: b.standalone };
};

export async function buildViewer({ out = VIEWER_OUT, date } = {}) {
  const stand = standVorBau('viewer', out, VIEWER_OUT);
  cleanOut(out);
  const stamp = stampFor(date);
  const r = { ...(await buildUi({ ...uiOf('viewer'), out, stamp })), version: stamp.version, buildTime: stamp.iso };
  writeBuildStand('viewer', { root, stand });
  return r;
}

export async function buildStyleguide({ out = STYLEGUIDE_OUT } = {}) {
  cleanOut(out);
  return buildUi({ ...uiOf('styleguide'), out });
}

async function bundleServer(version) {
  const r = await esbuild.build({
    entryPoints: [at(LAYOUT.apps.editor.serverBundle)],
    bundle: true, format: 'esm', platform: 'node', target: 'node24', minify: true, keepNames: true, legalComments: 'external',
    outfile: at(`${LAYOUT.build.out}/.server.mjs`), write: false, logLevel: 'error', define: { OPENKNX_VERSION: JSON.stringify(version), ...parserSumDefine() },
    banner: { js: "import { createRequire as __openknxRequire } from 'node:module'; const require = __openknxRequire(import.meta.url);" },
  });
  const js = r.outputFiles.find((f) => f.path.endsWith('.mjs'));
  const legal = r.outputFiles.find((f) => f.path.endsWith('.LEGAL.txt'));
  return { js: js.contents, legal: legal?.contents ?? new Uint8Array() };
}

export const PROBE_WORKER_NAME = 'knxprod-probe-worker.mjs';
export async function bundleProbeWorker(outfile) {
  await esbuild.build({
    entryPoints: [at(LAYOUT.apps.editor.probeWorker)],
    bundle: true, format: 'esm', platform: 'node', target: 'node24', minify: true, keepNames: true, legalComments: 'none', outfile, logLevel: 'error', define: { ...parserSumDefine() },
    banner: { js: "import { createRequire as __openknxRequire } from 'node:module'; const require = __openknxRequire(import.meta.url);" },
  });
  return outfile;
}

export async function buildEditor({ out = EDITOR_OUT, date } = {}) {
  const stand = standVorBau('editor', out, EDITOR_OUT);
  cleanOut(out);
  const ui = await buildUi({ ...uiOf('editor'), out: path.join(out, 'public') });
  const stamp = stampFor(date);
  const version = stamp.version;
  const server = await bundleServer(version);
  fs.writeFileSync(path.join(out, 'server.mjs'), server.js);
  fs.writeFileSync(path.join(out, 'THIRD-PARTY-LICENSES.txt'), server.legal);
  await bundleProbeWorker(path.join(out, PROBE_WORKER_NAME));
  writeBuildStand('editor', { root, stand });
  return { out, server: path.join(out, 'server.mjs'), public: ui.out, app: ui.app, version, buildTime: stamp.iso };
}

export function buildChannel(env = process.env) {
  const v = String(env.OPENKNX_CHANNEL ?? '').trim().toLowerCase();
  return v === 'test' || v === 'release' ? v : '';
}

async function bundleNode(entry, outfile, stamp) {
  const r = await esbuild.build({
    entryPoints: [entry], bundle: true, format: 'esm', platform: 'node', target: 'node24', minify: true, legalComments: 'external',
    outfile, write: false, logLevel: 'error', define: { OPENKNX_VERSION: JSON.stringify(stamp.version), OPENKNX_BUILD_TIME: JSON.stringify(stamp.iso), OPENKNX_CHANNEL: JSON.stringify(buildChannel()), ...parserSumDefine() },
    banner: { js: "import { createRequire as __openknxRequire } from 'node:module'; const require = __openknxRequire(import.meta.url);" },
  });
  const js = r.outputFiles.find((f) => f.path.endsWith('.mjs'));
  const legal = r.outputFiles.find((f) => f.path.endsWith('.LEGAL.txt'));
  fs.mkdirSync(path.dirname(outfile), { recursive: true });
  fs.writeFileSync(outfile, js.contents);
  return Buffer.from(legal?.contents ?? new Uint8Array()).toString('utf8').trim();
}

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (e.isDirectory()) copyDir(path.join(from, e.name), path.join(to, e.name));
    else if (/\.(json|knxprod)$/i.test(e.name) && e.name !== 'package.json') fs.copyFileSync(path.join(from, e.name), path.join(to, e.name));
  }
}

const writeStartFiles = (dir) => writeStartFilesOf(root, dir);

export async function buildSuite({ out = SUITE_OUT, date, ohneStart = false } = {}) {
  const stand = standVorBau('suite', out, SUITE_OUT);
  cleanOut(out);
  const stamp = stampFor(date);
  const apps = LAYOUT.apps;
  const rooted = (app, entry) => ({ page: at(app.page), entry: at(entry), base: '.', worker: false, standalone: false, stamp, rootRefs: true, extraRoots: [app.root] });
  const uiLegal = { editor: [], devices: [], virtual: [] };
  await buildUi({ ...uiOf('editor'), out: path.join(out, 'editor', 'public'), legal: uiLegal.editor });
  await buildUi({ ...rooted(apps.devices, apps.devices.entry), out: path.join(out, 'devices', 'public'), legal: uiLegal.devices });
  await buildUi({ ...rooted(apps.virtual, `${apps.virtual.ui}/main.js`), out: path.join(out, 'virtual', 'public'), legal: uiLegal.virtual });
  const legal = [];
  const bundles = [
    ...(ohneStart ? [] : [['suite', at(`${apps.suite.server}/bin.mjs`), path.join(out, 'start.mjs')]]),
    ['editor-worker', at(apps.editor.probeWorker), path.join(out, 'editor', PROBE_WORKER_NAME)],
    ['virtual-worker', at(`${apps.virtual.root}/plant/knxprod-worker.mjs`), path.join(out, 'virtual', 'knxprod-worker.mjs')],
  ];
  for (const [name, entry, outfile] of bundles) {
    const text = await bundleNode(entry, outfile, stamp);
    if (text) legal.push(`==== ${name} ====\n${text}`);
  }
  for (const [name, texts] of Object.entries(uiLegal)) {
    const unique = [...new Set(texts.filter(Boolean))];
    if (unique.length) legal.push(`==== ${name} (UI) ====\n${unique.join('\n\n')}`);
  }
  copyDir(at(apps.virtual.products), path.join(out, 'virtual', 'products'));
  const reader = fs.readFileSync(at(`${apps.devices.root}/serial/win-reader.cjs`), 'utf8');
  fs.writeFileSync(path.join(out, 'devices', 'win-reader.cjs'), esbuild.transformSync(reader, { loader: 'js', format: 'cjs', platform: 'node', target: 'node24', minify: true, legalComments: 'none' }).code);
  await writeStartFiles(path.join(out, 'start'));
  fs.writeFileSync(path.join(out, 'THIRD-PARTY-LICENSES.txt'), `Third-party licenses of the bundled code (OpenKNX Suite ${stamp.version || 'developer version'})\n\n${legal.join('\n\n')}\n`);
  writeBuildStand('suite', { root, stand });
  return { out, version: stamp.version, buildTime: stamp.iso };
}

function listBuild(out) {
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else files.push(p); } };
  walk(out);
  for (const f of files.sort()) console.log(`${(fs.statSync(f).size / 1024).toFixed(1).padStart(8)} KB  ${path.relative(out, f).split(path.sep).join('/')}`);
}

if (isMain(import.meta.url)) {
  niedrigePrioritaet();
  const target = process.argv[2] ?? 'viewer';
  if (!['viewer', 'editor', 'styleguide', 'suite', 'all'].includes(target)) { console.error(`Unbekanntes Build-Ziel „${target}“ (bekannt: viewer, editor, styleguide, suite, all)`); process.exit(1); }
  if (target === 'viewer' || target === 'all') {
    const { out, version } = await buildViewer();
    listBuild(out);
    console.log(`OpenKNX Viewer ${version} gebaut: ${path.relative(root, out)}/ – lokal ansehen: npm run start:viewer:dev`);
  }
  if (target === 'editor' || target === 'all') {
    const { out } = await buildEditor();
    listBuild(out);
    console.log(`OpenKNX Editor gebaut: ${path.relative(root, out)}/ – starten: node ${path.relative(root, out)}/server.mjs (Daten: --data <ordner>)`);
  }
  if (target === 'suite') {
    const { out, version } = await buildSuite();
    listBuild(out);
    console.log(`OpenKNX Suite ${version} gebaut: ${path.relative(root, out)}/ – starten: node ${path.relative(root, out)}/start.mjs --data <ordner>`);
  }
  if (target === 'styleguide' || target === 'all') {
    const { out } = await buildStyleguide();
    listBuild(out);
    console.log(`Musterseite gebaut: ${path.relative(root, out)}/ – lokal ansehen: npm run start:styleguide`);
  }
}
