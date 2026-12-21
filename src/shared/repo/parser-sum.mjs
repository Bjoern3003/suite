import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PARSER_ENTRY = 'shared/core/knxprod.js';
export const PARSER_EXCLUDE = ['shared/core/i18n/en/'];

const STATIC_RE = /^[ \t]*(?:import|export)\b[^;'"`]*?(['"])(\.{1,2}\/[^'"]+)\1/gm;
const DYNAMIC_RE = /\bimport\s*\(\s*(['"])(\.{1,2}\/[^'"]+)\1/g;
export function relativeImports(text) {
  return [...text.matchAll(STATIC_RE), ...text.matchAll(DYNAMIC_RE)].map((m) => m[2]);
}

export function parserSources({ entry = PARSER_ENTRY, exclude = PARSER_EXCLUDE, read } = {}) {
  const seen = new Set();
  const todo = [entry];
  while (todo.length) {
    const file = todo.pop();
    if (seen.has(file) || exclude.some((x) => file.startsWith(x))) continue;
    seen.add(file);
    for (const spec of relativeImports(read(file))) todo.push(path.posix.normalize(path.posix.join(path.posix.dirname(file), spec)));
  }
  return [...seen].sort();
}

const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

export function sumOf({ files, read, admZip }) {
  const each = Object.fromEntries(files.map((f) => [f, sha256(read(f).replace(/\r\n?/g, '\n')).slice(0, 16)]));
  const sum = sha256(`${files.map((f) => `${f}\n${each[f]}\n`).join('')}adm-zip@${admZip}\n`).slice(0, 16);
  return { sum, files: each, admZip };
}

export function parserSourceSum({ srcDir = fileURLToPath(new URL('../../', import.meta.url)), admZip } = {}) {
  const read = (rel) => fs.readFileSync(path.join(srcDir, ...rel.split('/')), 'utf8');
  const version = admZip ?? createRequire(import.meta.url)('adm-zip/package.json').version;
  if (typeof version !== 'string' || !version) throw new Error('Fassung von adm-zip unbekannt');
  return sumOf({ files: parserSources({ read }), read, admZip: version });
}
