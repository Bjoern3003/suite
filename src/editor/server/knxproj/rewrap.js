import zlib from 'node:zlib';
import { openZip, readZipDirectory, zipComment } from './container.js';
import { ETS5_SCHEMA } from '../../../shared/knx-convert/src/index.js';
import { writeZip } from './zip-write.js';
import { withFolderEntries } from '../../../shared/core/zip-write.js';
import { isCp437Name } from '../../../shared/core/knxproj-container.js';
import { knxprojInfoText } from '../../../shared/core/knxproj-share-write.js';

const INNER_RE = /^(P-[0-9A-Fa-f]{4})\.zip$/;
const INFO_RE = /^(P-[0-9A-Fa-f]{4})\.info$/;

export function knxprojProtection(buffer) {
  try {
    const names = readZipDirectory(buffer).filter((e) => !e.dir).map((e) => e.name);
    const innerName = names.find((n) => INNER_RE.test(n));
    if (innerName) return readZipDirectory(openZip(buffer).read(innerName)).some((e) => !e.dir && (e.method === 99 || e.encrypted)) ? 'encrypted' : null;
    if (names.some((n) => /^P-[0-9A-Fa-f]{4}\//.test(n))) return 'plain';
    return null;
  } catch { return null; }
}

const parseInfo = (buf) => { try { return JSON.parse(buf.toString('utf8').replace(/^﻿/, '')); } catch { return null; } };

const unescapeXml = (t) => t.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, g) => {
  const k = g.toLowerCase();
  if (k === 'amp') return '&'; if (k === 'lt') return '<'; if (k === 'gt') return '>'; if (k === 'quot') return '"'; if (k === 'apos') return "'";
  return String.fromCodePoint(k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10));
});
const schemaOf = (files) => {
  const head = files.find((f) => f.name === '0.xml')?.data.subarray(0, 4096).toString('utf8') ?? '';
  const m = /knx\.org\/xml\/project\/(\d+)/.exec(head);
  return m ? Number(m[1]) : null;
};
const projectNameOf = (files) => {
  const head = files.find((f) => f.name === 'project.xml')?.data.toString('utf8') ?? '';
  const m = /<ProjectInformation[^>]*?\sName="([^"]*)"/.exec(head);
  return m ? unescapeXml(m[1]) : '';
};

export function rewrapKnxproj(buffer, oldZip, newZip, { oldPlain = null, newPlain = null } = {}) {
  try {
    const state = knxprojProtection(buffer);
    if (!state) return null;
    const outer = openZip(buffer);
    const infoName = outer.names.find((n) => INFO_RE.test(n));
    const id = infoName ? INFO_RE.exec(infoName)[1] : outer.names.map((n) => INNER_RE.exec(n)?.[1] ?? /^(P-[0-9A-Fa-f]{4})\//.exec(n)?.[1]).find(Boolean) ?? null;
    if (!id) return null;

    let files;
    let ets5;
    let comment = null;
    if (state === 'encrypted') {
      const data = outer.read(`${id}.zip`);
      const dir = readZipDirectory(data).filter((e) => !e.dir);
      ets5 = dir.some((e) => e.encrypted && e.method !== 99);
      const pw = ets5 ? oldPlain : oldZip;
      if (!pw) return null;
      if (!ets5 && !infoName) return null;
      const inner = openZip(data, { zipPassword: pw });
      files = inner.names.filter((n) => !n.endsWith('/')).map((n) => ({ name: n, data: inner.read(n), ...(isCp437Name(inner.entry(n)) && { cp437: true }) }));
      if (ets5) comment = zipComment(data);
    } else {
      files = outer.names.filter((n) => n.startsWith(`${id}/`) && !n.endsWith('/')).map((n) => ({ name: n.slice(id.length + 1), data: outer.read(n), ...(isCp437Name(outer.entry(n)) && { cp437: true }) }));
      const schema = schemaOf(files);
      ets5 = schema !== null && schema <= ETS5_SCHEMA;
      if (!ets5 && !infoName) return null;
    }
    if (!files.length) return null;
    if (ets5) { oldZip = oldPlain; newZip = newPlain; }
    let newInfo = null;
    if (infoName) {
      const info = parseInfo(outer.read(infoName));
      if (info?.ProjectGuid) newInfo = Buffer.from(knxprojInfoText(info.ProjectGuid, info.ProjectName ?? '', !!newZip), 'utf8');
      else if (!ets5) return null;
    }
    if (ets5 && newZip && !comment?.length) comment = Buffer.from(projectNameOf(files), 'utf8');

    const innerPrefix = `${id}/`;
    const out = [];
    let placed = false;
    const place = () => {
      if (placed) return;
      placed = true;
      if (newZip) {
        const inner = writeZip(files, { password: newZip, ...(ets5 && { zipCrypto: true, comment }) });
        out.push({ name: `${id}.zip`, raw: { method: 0, crc: zlib.crc32(inner) >>> 0, size: inner.length, data: inner } });
      } else for (const f of files) out.push({ name: innerPrefix + f.name, data: f.data, ...(f.cp437 && { cp437: true }) });
    };
    const keepName = (n) => (isCp437Name(outer.entry(n)) ? { cp437: true } : {});
    for (const n of outer.names) {
      if (n === `${id}.zip` || n.startsWith(innerPrefix)) { place(); continue; }
      if (n.endsWith('/')) continue;
      if (n === infoName) { out.push(newInfo ? { name: n, data: newInfo, ...keepName(n) } : { name: n, raw: outer.raw(n), ...keepName(n) }); continue; }
      out.push({ name: n, raw: outer.raw(n), ...keepName(n) });
    }
    place();
    const buf = writeZip(newZip || ets5 ? out : withFolderEntries(out));

    const check = openZip(buf);
    if (newZip) {
      const inner = openZip(check.read(`${id}.zip`), { zipPassword: newZip });
      if (inner.names.filter((n) => !n.endsWith('/')).length !== files.length || files.some((f) => !inner.read(f.name).equals(f.data))) return null;
    } else if (files.some((f) => !check.read(innerPrefix + f.name).equals(f.data))) return null;
    for (const n of outer.names) if (!n.endsWith('/') && n !== infoName && n !== `${id}.zip` && !n.startsWith(innerPrefix) && !check.raw(n).data.equals(outer.raw(n).data)) return null;
    return { buffer: buf, encrypted: !!newZip };
  } catch {
    return null;
  }
}
