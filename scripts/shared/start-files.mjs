import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { LAYOUT } from '../../src/shared/repo/layout.mjs';
import { glyphSvg } from '../../src/shared/desktop-kit/werkzeug-zeichen.mjs';
import { startCss, START_FILES, START_ICON } from '../../src/shared/server/suite/start-page.js';

const minifyCss = (css) => esbuild.transformSync(css, { loader: 'css', minify: true, legalComments: 'none' }).code;

export const START_ICONS = ['arrow-up-circle', 'arrow-up-circle-outline', 'loading', 'check', 'alert-outline', 'close', 'content-copy', 'open-in-new', 'web', 'book-open-page-variant', 'hand-heart'];
const START_EXTRA_TEXTS = ['Schließen', 'Abbrechen', 'Später', 'Neu', 'Vorabversion'];

export function mdiSubsetCss(mdiCss, icons = START_ICONS) {
  const head = mdiCss.slice(0, mdiCss.indexOf('.mdi-ab-testing')).replace(/src:url\([^)]*\) format\("woff2"\),url\([^)]*\) format\("woff"\)/, 'src:url("mdi.woff2") format("woff2")');
  const rules = icons.map((n) => {
    const m = new RegExp(`\\.mdi-${n}::before\\{content:"[^"]*"\\}`).exec(mdiCss);
    if (!m) throw new Error(`MDI-Symbol fehlt: ${n}`);
    return m[0];
  });
  const spin = /\.mdi-spin:before\{[^}]*\}/.exec(mdiCss)?.[0];
  const frames = /@keyframes mdi-spin\{(?:[^{}]|\{[^{}]*\})*\}/.exec(mdiCss)?.[0];
  if (!spin || !frames) throw new Error('MDI: mdi-spin fehlt');
  return `${head}${rules.join('')}${spin}${frames}.mdi.mdi-spin::before{animation-delay:var(--spin-phase,0s)}`;
}

function dialogCss(at) {
  const read = (rel) => fs.readFileSync(at(rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const d = LAYOUT.shared.design;
  return [read(`${d}/tokens.css`), read(`${d}/components/dialog.css`), read(`${d}/components/dialog-frame.css`), read(`${d}/components/update-action.css`), read(`${d}/components/update-dialog.css`),
    'dialog.dlg { font-family: var(--font-family); }',
    mdiSubsetCss(fs.readFileSync(at(`${LAYOUT.shared.assets}/vendor/mdi/css/materialdesignicons.min.css`), 'utf8'))].join('\n');
}

export async function startScript(root) {
  const { en } = await import(pathToFileURL(path.join(root, 'src/shared/core/i18n/en/index.js')).href);
  const { default: update } = await import(pathToFileURL(path.join(root, 'src/shared/core/i18n/en/update.js')).href);
  const picked = Object.fromEntries([...Object.keys(update), ...START_EXTRA_TEXTS].filter((k) => Object.hasOwn(en, k)).map((k) => [k, en[k]]));
  const smallDict = {
    name: 'start-dict',
    setup(b) {
      b.onResolve({ filter: /i18n[\\/]en[\\/]index\.js$/ }, () => ({ path: 'start-dict', namespace: 'start-dict' }));
      b.onLoad({ filter: /.*/, namespace: 'start-dict' }, () => ({ contents: `export const en = ${JSON.stringify(picked)}; export const PARTS = {}; export default en;`, loader: 'js' }));
    },
  };
  const r = await esbuild.build({
    stdin: { contents: "import { wireStartUpdate } from './src/shared/ui/start-update.js';\nimport { quietLinks } from './src/shared/ui/quiet-link.js';\nquietLinks(document, '.start-link');\nwireStartUpdate();\n", resolveDir: root, sourcefile: 'start-entry.js' },
    bundle: true, format: 'esm', target: 'es2022', minify: true, legalComments: 'none', write: false, plugins: [smallDict], logLevel: 'silent',
  });
  return r.outputFiles[0].text;
}

export async function writeStartFiles(root, dir) {
  const at = (rel) => path.join(root, ...rel.split('/'));
  fs.mkdirSync(dir, { recursive: true });
  const svg = (rel) => fs.readFileSync(at(rel), 'utf8').replace(/<!--[\s\S]*?-->\s*/g, '');
  const files = {
    'start.css': minifyCss(`${startCss(fs.readFileSync(at(`${LAYOUT.shared.boot}/splash.css`), 'utf8'))}\n${dialogCss(at)}`),
    'logo-mono.svg': svg(`${LAYOUT.shared.assets}/logo-mono.svg`),
    'editor.svg': glyphSvg('editor', START_ICON).replace(/<!--[\s\S]*?-->\s*/g, ''),
    'devices.svg': glyphSvg('devices', START_ICON).replace(/<!--[\s\S]*?-->\s*/g, ''),
    'virtual.svg': glyphSvg('virtual', START_ICON).replace(/<!--[\s\S]*?-->\s*/g, ''),
    'start.js': await startScript(root),
    'mdi.woff2': fs.readFileSync(at(`${LAYOUT.shared.assets}/vendor/mdi/fonts/materialdesignicons-webfont.woff2`)),
  };
  for (const name of Object.keys(START_FILES)) {
    if (!files[name]) throw new Error(`Datei der Startseite fehlt im Build: ${name}`);
    fs.writeFileSync(path.join(dir, name), files[name]);
  }
}
