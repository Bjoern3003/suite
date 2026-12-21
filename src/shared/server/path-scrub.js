import path from 'node:path';

const WIN_ABS = /(?<!\w)[A-Za-z]:[\\/][^\s'"<>|*?]*/g;
const POSIX_ABS = /(?<![\w.:/\\])\/(?:[^\s'"/\\]+\/)+[^\s'"/\\]*/g;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function rootPattern(root) {
  const abs = path.resolve(String(root)).replace(/[\\/]+$/, '');
  if (!abs) return null;
  const body = abs.split(/[\\/]+/).filter((s, i) => s !== '' || i === 0).map(esc).join('[\\\\/]+');
  return new RegExp(`${body}(?:[\\\\/]+|(?![^\\s'"]))`, process.platform === 'win32' ? 'gi' : 'g');
}

export function scrubPaths(text, roots = [], { generic = true } = {}) {
  if (typeof text !== 'string' || text === '') return text;
  let out = text;
  for (const r of roots) {
    const re = r ? rootPattern(r) : null;
    if (re) out = out.replace(re, (m) => (/[\\/]$/.test(m) ? '' : '.'));
  }
  if (!generic) return out;
  const last = (m) => m.split(/[\\/]+/).filter(Boolean).pop() ?? '';
  return out.replace(WIN_ABS, last).replace(POSIX_ABS, last);
}

const ERROR_KEYS = new Set(['detail', 'error', 'message', 'reason']);
export function scrubParams(params, roots = []) {
  if (!params || typeof params !== 'object') return params;
  return Object.fromEntries(Object.entries(params).map(([k, v]) => [k, typeof v === 'string' ? scrubPaths(v, roots, { generic: ERROR_KEYS.has(k) }) : v]));
}
