import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PRELOAD_NAME = 'preload.cjs';
const ENTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), 'view-preload.mjs');

export async function bundlePreload({ entry = ENTRY } = {}) {
  const { default: esbuild } = await import('esbuild');
  const r = await esbuild.build({
    entryPoints: [entry], bundle: true, format: 'cjs', platform: 'node', target: 'node24', minify: true, legalComments: 'none',
    external: ['electron'], write: false, logLevel: 'error',
  });
  return r.outputFiles[0].text;
}
