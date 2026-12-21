import fs from 'node:fs';
import { decodeText, readZipDirectory } from '../../knxproj/container.js';
import { decode } from '../../../../shared/core/xml.js';
import { ADDIN_DIR } from '../../../../shared/core/addin-data.js';
import { ATTACHMENT_DIR } from '../../../../shared/core/project-attachments.js';
import { rewriteProjectId } from '../../../../shared/core/knxproj-write.js';
import { sealedRawName } from '../../../../shared/server/vault.js';
import { projectDiskName, projectRoot } from '../../../../shared/server/product-places.js';
import { rawPath, readBytes } from './io.js';
import { isWrapped, wrapName } from './outer-files.js';

export const FIXED_NAMES = ['project.xml', 'project.jpg', ...Array.from({ length: 32 }, (_, i) => `${i}.xml`)];

const TAG = /<(UserFile|AddinData|BinaryData)\s(?:[^>"']|"[^"]*"|'[^']*')*>/g;
const attr = (tag, name) => { const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag); return m ? decode(m[1] ?? m[2]) : null; };
function nameOfTag(tag, kind) {
  if (kind === 'UserFile') { const f = attr(tag, 'Filename'); return f ? `${ATTACHMENT_DIR}${f}` : null; }
  if (kind === 'BinaryData') { const id = attr(tag, 'Id'); return id ? `BinaryData/${id}.dat` : null; }
  const [id, name] = [attr(tag, 'AddinId'), attr(tag, 'Name')];
  return id && name ? `${ADDIN_DIR}${id}/${name}.dat` : null;
}
export function namesInXml(xml) {
  const out = new Set();
  for (const [tag, kind] of String(xml ?? '').matchAll(TAG)) { const name = nameOfTag(tag, kind); if (name) out.add(name); }
  return [...out];
}
export function renamesInXml(xml, from, to) {
  const out = new Map();
  for (const [tag, kind] of String(xml ?? '').matchAll(TAG)) {
    if (!tag.includes(from)) continue;
    const [name, next] = [nameOfTag(tag, kind), nameOfTag(rewriteProjectId(tag, from, to), kind)];
    if (name && next !== name) out.set(name, next);
  }
  return out;
}

const isXml = (name) => name.endsWith('.xml');

export const onDisk = (box, name) => (box.cipher ? sealedRawName(box.cipher, name) : projectDiskName(name));

export function projectNames(box) {
  let files = [];
  try { files = fs.readdirSync(projectRoot(box.dir, box), { withFileTypes: true }).filter((e) => e.isFile() && !/\.(tmp|seal-tmp|clear-tmp)$/.test(e.name)).map((e) => e.name); } catch (e) { if (e?.code !== 'ENOENT') throw e; }
  const there = new Set(files);
  const [present, missing] = [[], []];
  for (const name of FIXED_NAMES) if (there.has(onDisk(box, name))) present.push(name);
  for (const xml of present.filter(isXml)) {
    for (const name of namesInXml(decodeText(readBytes(box, rawPath(box, `project/${xml}`))))) {
      const list = there.has(onDisk(box, name)) ? present : missing;
      if (!list.includes(name)) list.push(name);
    }
  }
  return { present, missing };
}
export const unnamedNote = (names, secret) => `Projektdateien, die keine XML nennt (nicht im Export): ${secret ? names.length : names.join(', ')}`;

const AT = /^knxproj\/(project|P-[0-9A-Fa-f]{4})\/(.+)$/;
export const isProjectXml = (box, rel) => AT.exec(rel)?.[2] === onDisk(box, 'project.xml');
const OLD_LIST = 'knxproj/import.json';
export function createRenamer(from, to) {
  const names = new Map();
  const learn = (list) => { for (const name of list) names.set(onDisk(from, name), name); };
  learn(FIXED_NAMES);
  const xmls = new Set(FIXED_NAMES.filter(isXml).map((name) => onDisk(from, name)));
  return {
    first: (rel) => rel === OLD_LIST || xmls.has(AT.exec(rel)?.[2]),
    path(rel, plain) {
      if (rel.startsWith('knxproj/encrypted/')) return null;
      if (rel === OLD_LIST) {
        try { learn(JSON.parse(plain.toString('utf8')).manifest.filter((m) => m?.in === 'project' && typeof m.name === 'string').map((m) => m.name)); } catch { }
        return { path: rel, known: true };
      }
      if (rel.startsWith('knxproj/') && isWrapped(rel.slice(8))) {
        try { const [e] = readZipDirectory(plain); if (e) return { path: `knxproj/${wrapName(to, e.name)}`, known: true }; } catch { }
        return { path: rel, known: false };
      }
      const at = AT.exec(rel);
      if (!at) return { path: rel, known: true };
      const [, folder, file] = at;
      const name = names.get(file) ?? (folder === 'project' && !from.cipher ? file : null);
      if (name === null) return { path: rel, known: false };
      if (FIXED_NAMES.includes(name) && isXml(name)) learn(namesInXml(decodeText(plain)));
      return { path: `knxproj/${folder}/${folder === 'project' && !to.cipher ? name : onDisk(to, name)}`, known: true };
    },
  };
}
