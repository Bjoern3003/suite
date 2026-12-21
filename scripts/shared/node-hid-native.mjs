import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { repoRoot } from '../../src/shared/repo/root.mjs';

const root = repoRoot(import.meta.url);
export function nodeHidModules() {
  try {
    return path.dirname(path.dirname(createRequire(import.meta.url).resolve('node-hid/package.json')));
  } catch {
    return path.join(root, 'node_modules');
  }
}
export const NATIVE_TARGETS = Object.freeze({ windows: 'win32-x64', mac: 'darwin-arm64' });
const BUNDLE = 'node-hid.cjs';
const binary = (target) => `prebuilds/HID-${target}/node-napi-v4.node`;
export const nativeFiles = (target) => [BUNDLE, binary(target)];

export async function stageNodeHid({ payload, modules = nodeHidModules() }) {
  const from = path.join(modules, 'node-hid');
  if (!fs.existsSync(path.join(from, 'package.json'))) throw new Error('node-hid fehlt in node_modules (optionale Abhängigkeit, gebraucht für KNX-USB im Desktop-Programm): npm ci ausführen');
  const { default: esbuild } = await import('esbuild');
  const native = path.join(payload, 'native');
  fs.rmSync(native, { recursive: true, force: true });
  for (const target of Object.values(NATIVE_TARGETS)) {
    const to = path.join(native, target);
    await esbuild.build({
      entryPoints: [path.join(from, 'nodehid.js')], bundle: true, format: 'cjs', platform: 'node', target: 'node24', minify: true, legalComments: 'none', outfile: path.join(to, BUNDLE), logLevel: 'error',
      define: { __webpack_require__: 'undefined', jest: 'undefined' },
    });
    fs.mkdirSync(path.dirname(path.join(to, binary(target))), { recursive: true });
    fs.copyFileSync(path.join(from, binary(target)), path.join(to, binary(target)));
  }
}

export const nativeProblems = (dir, target) => nativeFiles(target).filter((f) => !fs.existsSync(path.join(dir, f))).map((f) => `native/${f} fehlt (KNX-USB, ${target})`);

export const stageNativeProblems = (payload) => Object.values(NATIVE_TARGETS).flatMap((t) => nativeProblems(path.join(payload, 'native', t), t));

export function nativeImPaket(work) {
  const res = path.join(work, 'win-unpacked', 'resources');
  return fs.existsSync(res) ? nativeProblems(path.join(res, 'native'), NATIVE_TARGETS.windows).map((p) => `win-unpacked/resources/${p}`) : [];
}

export function nodeHidLicenses({ modules = nodeHidModules() } = {}) {
  const read = (file) => fs.readFileSync(path.join(modules, ...file.split('/')), 'utf8').replaceAll('\r\n', '\n').trim();
  const version = (name) => JSON.parse(read(`${name}/package.json`)).version;
  const header = read('node-hid/src/HIDAsync.cc').split('#include')[0].split('\n').map((l) => l.replace(/^\/\/ ?/, '')).filter((l) => !l.includes('-*-')).join('\n').trim();
  return [
    [`node-hid@${version('node-hid')} (MIT OR X11)`, `${header}\n\n${read('node-hid/LICENSE-bsd.txt')}`],
    [`hidapi ${read('node-hid/hidapi/VERSION')} (BSD-3-Clause, in node-hid)`, `${read('node-hid/hidapi/LICENSE-bsd.txt')}\n\n${read('node-hid/hidapi/LICENSE-orig.txt')}`],
    [`node-addon-api@${version('node-addon-api')} (MIT, in node-hid)`, read('node-addon-api/LICENSE.md')],
    [`pkg-prebuilds@${version('pkg-prebuilds')} (MIT)`, read('pkg-prebuilds/LICENSE')],
  ].map(([title, text]) => `==== ${title} ====\n${text}`).join('\n\n');
}
