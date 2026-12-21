import fs from 'node:fs';
import path from 'node:path';
import { readZipDirectory, readZipEntry } from '../../knxproj/container.js';
import { isCp437Name } from '../../../../shared/core/knxproj-container.js';
import { writeZip } from '../../knxproj/zip-write.js';
import { isMissing, unreadableError } from '../read-safe.js';
import { N_ } from '../../../../shared/core/i18n.js';
import { sealedRawName } from '../../../../shared/server/vault.js';
import { FOLDER, isFixedName, isName, isOuterRel, neutralName } from '../../../../shared/server/product-places.js';
import { plainIfClear, rawPath, readBytes, sealFor } from './io.js';

const ROOT_FIXED = /^(?:knx_master\.xml|\.validation|[MP]-[0-9A-Fa-f]{4}\.(?:info|signature|certificate|validation))$/;
const fixed = (name) => ROOT_FIXED.test(name) || isFixedName(name);
const WRAPPED = /^[0-9a-f]{32,40}\.zip$/;
export const isWrapped = (rel) => WRAPPED.test(rel);
export const wrapName = (box, name) => `${box.cipher ? sealedRawName(box.cipher, name) : neutralName(name)}.zip`;

const rootOf = (box) => path.join(box.dir, FOLDER);
const unreadable = () => unreadableError('rawUnreadable', N_('Eine Rohdatei des Projekts ist gerade nicht lesbar – es wurde nichts geändert. Bitte später erneut versuchen.'));
function places(box) {
  const out = [];
  const list = (rel) => {
    for (const e of fs.readdirSync(path.join(rootOf(box), rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isFile() && isOuterRel(r)) out.push(r); else if (!rel && e.isDirectory() && /^M-[0-9A-Fa-f]{4}$/.test(e.name)) list(e.name);
    }
  };
  try { list(''); } catch (e) { if (isMissing(e)) return []; throw unreadable(); }
  return out;
}
function unwrap(box, rel, bytes) {
  try {
    const [e, more] = readZipDirectory(bytes);
    return e && !more && wrapName(box, e.name) === rel ? { name: e.name, cp437: isCp437Name(e), read: () => readZipEntry(bytes, e) } : null;
  } catch { return null; }
}
const names = new Map();
const NAMES_MAX = 4096;
function nameAt(box, rel) {
  if (!isWrapped(rel)) return rel;
  const file = path.join(rootOf(box), rel);
  const st = fs.statSync(file);
  const state = `${st.size}/${st.mtimeMs}/${st.ctimeMs}`;
  let hit = names.get(file);
  if (hit?.state !== state) {
    hit = { state, name: unwrap(box, rel, readBytes(plainIfClear(box, file), file))?.name ?? rel };
    names.delete(file);
    if (!box.cipher) names.set(file, hit);
    while (names.size > NAMES_MAX) names.delete(names.keys().next().value);
  }
  return hit.name;
}
export function outerNames(box) {
  return places(box).map((rel) => { try { return nameAt(box, rel); } catch (e) { if (e?.status) throw e; throw unreadable(); } });
}
export function outerStamp(box) {
  return places(box).map((rel) => { try { const st = fs.statSync(path.join(rootOf(box), rel)); return `${rel} ${st.size} ${st.mtimeMs}`; } catch { return `${rel} -`; } }).join('\n');
}

export const outerFile = (box, name) => (fixed(name) ? rawPath(box, `outer/${name}`) : path.join(rootOf(box), wrapName(box, name)));
export function readOuterEntry(box, name) {
  const file = outerFile(box, name);
  const bytes = readBytes(plainIfClear(box, file), file);
  const inside = fixed(name) ? null : unwrap(box, path.basename(file), bytes);
  return { data: inside ? inside.read() : bytes, cp437: !!inside?.cp437 };
}
export const readOuter = (box, name) => readOuterEntry(box, name).data;
export const sealOuter = (box, file, bytes) => sealFor(plainIfClear(box, file), bytes);

export function outerWriter(box) {
  return {
    place(name) {
      if (!isName(name)) return null;
      return fixed(name) ? { file: outerFile(box, name), pack: (data) => data } : { file: outerFile(box, name), pack: (data, cp437) => writeZip([{ name, data, ...(cp437 && { cp437 }) }]) };
    },
  };
}
export function outerChanges(box, files, { cp437 = false } = {}) {
  const out = [];
  for (const [name, data] of files) {
    const at = data !== null ? outerWriter(box).place(name) : { file: outerFile(box, name) };
    if (at) out.push({ rel: path.relative(box.dir, at.file).split(path.sep).join('/'), bytes: data === null ? null : sealOuter(box, at.file, at.pack(data, cp437)) });
  }
  return out;
}
