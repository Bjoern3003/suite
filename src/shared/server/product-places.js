import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const FOLDER = 'knxproj';
export const MASTER_NAME = 'knx_master.xml';
export const LIST_NAMES = ['Baggages.xml', 'Catalog.xml', 'Hardware.xml'];
export const MAKER_FILE = /^M-[0-9A-Fa-f]{4}\/./;
export const PROJECT_DIR = /^P-[0-9A-Fa-f]{4}$/;
export const LEGACY = Object.freeze({ project: 'project', outer: 'outer', encrypted: 'encrypted' });
const LEGACY_DIRS = new Set(Object.values(LEGACY));
export const NO_PROJECT = 'P-';

const isDirectory = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };

const known = new Map();
export const pickProjectFolder = (names) => (names.includes(LEGACY.project) ? LEGACY.project : names.filter((n) => PROJECT_DIR.test(n)).sort()[0] ?? null);
const trying = new Map();
export const tryFolder = (dir, folder) => { if (folder) trying.set(dir, folder); else trying.delete(dir); };
export const isTrying = (dir) => trying.has(dir);
export function projectFolder(dir) {
  if (trying.has(dir)) return trying.get(dir);
  const base = path.join(dir, FOLDER);
  const hit = known.get(dir);
  if (hit && hit !== LEGACY.project && isDirectory(path.join(base, hit)) && !isDirectory(path.join(base, LEGACY.project))) return hit;
  let names = [];
  try { names = fs.readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { }
  const found = pickProjectFolder(names);
  known.delete(dir);
  if (found) {
    known.set(dir, found);
    while (known.size > 256) known.delete(known.keys().next().value);
  }
  return found;
}
export function isLegacy(dir) {
  const pf = projectFolder(dir);
  return pf === LEGACY.project || (pf === null && isDirectory(path.join(dir, FOLDER, LEGACY.outer)));
}

const PROJECT_FIXED = /^(?:project\.xml|project\.jpg|\d+\.xml)$/;
export const projectDiskName = (name) => (PROJECT_FIXED.test(name) ? name : neutralName(name));

export function rawParts(dir, rel, over = {}) {
  const parts = rel.split('/');
  if (parts[0] === 'project' && parts.length > 1) {
    const folder = over.project ?? projectFolder(dir) ?? NO_PROJECT;
    return folder === LEGACY.project ? [folder, ...parts.slice(1)] : [folder, projectDiskName(parts.slice(1).join('/'))];
  }
  if (parts[0] === 'outer' && parts.length > 1) return (over.layout ? over.layout === 'old' : isLegacy(dir)) ? parts : parts.slice(1);
  return parts;
}

const PROJECT_REL = /^knxproj\/(?:project|P-[0-9A-Fa-f]{4})\/(.+)$/;
export const projectFileOf = (rel) => PROJECT_REL.exec(rel)?.[1] ?? null;

const PRODUCT_REL = /^knxproj\/(M-[0-9A-Fa-f]{4}(\.signature(\.json)?|\/.+\.zip))$/i;
export const isProductRel = (rel) => PRODUCT_REL.test(rel);

const EDITOR_REL = /^(import(\.bak)?\.json|journal.*)$|\.(tmp|seal-tmp|clear-tmp)$/;
export function isOuterRel(rel) {
  if (EDITOR_REL.test(rel) || PROJECT_DIR.test(rel.split('/')[0]) || LEGACY_DIRS.has(rel.split('/')[0])) return false;
  return !isProductRel(`knxproj/${rel}`);
}

export const safeRel = (rel) => typeof rel === 'string' && !!rel && !/[\0-\x1f\\]/.test(rel) && !rel.startsWith('/') && !/^[A-Za-z]:/.test(rel)
  && rel.split('/').every((p) => p && p !== '.' && p !== '..');
export const isName = (name) => typeof name === 'string' && !!name && !/^\/|^[a-z]:|\0|\\|\/$/i.test(name) && !name.split('/').includes('..');

export const neutralName = (name) => crypto.createHash('sha256').update(name).digest('hex').slice(0, 32);

export const isListFile = (name) => /^M-[0-9A-Fa-f]{4}\/(?:Hardware|Catalog|Baggages)\.xml$/.test(name);
export const isFixedName = (name) => /^(M-[0-9A-Fa-f]{4})\/(?:(?:Hardware|Catalog|Baggages)\.xml|\1_A-[\w.-]+\.xml)$/.test(name);

export const diskName = (name) => (isName(name) && MAKER_FILE.test(name) ? (isFixedName(name) ? `${name}.zip` : `${name.slice(0, 6)}/${neutralName(name)}.zip`) : null);

export const projectRoot = (dir, over = {}) => path.join(dir, FOLDER, rawParts(dir, 'project/_', over)[0]);

export const outerRoot = (dir) => path.join(dir, FOLDER, ...(isLegacy(dir) ? [LEGACY.outer] : []));
