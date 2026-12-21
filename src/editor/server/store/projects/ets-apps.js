
import fs from 'node:fs';
import path from 'node:path';
import { EtsAppError, etsAppPublic, readEtsApp } from '../../../../shared/core/etsapp.js';
import { nodeCodec } from '../../knxproj/codec.js';
import { productId, StoreError } from './base.js';
import { late } from './ctx.js';
import { background, rethrowFrozen } from './xml-doc.js';
import { READER_VERSION, readDerivedFile, writeDerivedFile } from './derive.js';
import { rawPath, rawSize, readBytes, SECRET, safeRel, writeAtomic } from './io.js';
import { ATTACHMENT_COMMENT_MAX, ATTACHMENT_DIR, attachmentNameError, ETSAPP_COMMENT, isEtsAppAttachment, projectAttachments, publicAttachment, userFilesOfXml } from '../../../../shared/core/project-attachments.js';

const CACHE_FILE = 'attachments.json';
const CACHE_KEY = { kind: 'attachments', v: 1, reader: READER_VERSION };

export function createEtsApps(ctx) {
  const { saveXmlProject, boxOf, checkpoint, exists, readProject, xmlTree } = late(ctx, 'saveXmlProject', 'boxOf', 'checkpoint', 'exists', 'readProject', 'xmlTree');

  function readEtsAppIndex(prj) {
    const { box, list } = current(prj);
    const apps = list.filter((a) => a.kind === 'etsApp' && a.path);
    if (!apps.length) return [];
    const known = readDerivedFile(box, CACHE_FILE, CACHE_KEY) ?? {};
    const next = {};
    for (const a of apps) {
      const stamp = stampOf(rawPath(box, `project/${a.path}`));
      if (known[a.name]?.stamp === stamp) { next[a.name] = known[a.name]; continue; }
      const f = attachmentFile(prj, a.name);
      if (!f) continue;
      let etsApp = null;
      try {
        const { meta, icon } = readEtsApp(f.data, { codec: nodeCodec });
        etsApp = { id: productId(f.data), file: a.name, size: f.data.length, ...meta, ...(icon && { iconData: Buffer.from(icon.data).toString('base64') }) };
      } catch (e) { if (!(e instanceof EtsAppError)) throw e; }
      next[a.name] = { stamp, etsApp };
    }
    if (JSON.stringify(next) !== JSON.stringify(known)) writeDerivedFile(box, CACHE_FILE, CACHE_KEY, next);
    return Object.values(next).map((x) => x.etsApp).filter(Boolean);
  }
  const stampOf = (file) => { try { const st = fs.statSync(file); return `${st.size}/${st.mtimeMs}`; } catch { return null; } };
  function listEtsApps(prj) {
    if (!exists(prj)) throw new StoreError(404, 'Projekt nicht gefunden.');
    return readEtsAppIndex(prj).map(etsAppPublic);
  }
  function etsAppIcon(prj, id) {
    if (!exists(prj)) throw new StoreError(404, 'Projekt nicht gefunden.');
    const e = readEtsAppIndex(prj).find((x) => x.id === id);
    if (!e?.icon || typeof e.iconData !== 'string') return null;
    return { data: Buffer.from(e.iconData, 'base64'), type: e.icon.type };
  }

  function baseAttachments(prj, box) {
    let userFiles = [];
    try { userFiles = userFilesOfXml(background(() => xmlTree(prj, 'project.xml'))); } catch (e) {
      if (e instanceof StoreError) { if (e.extra?.code !== 'rawMissing' && e.extra?.code !== 'noXml') throw e; } else rethrowFrozen(e);
    }
    const files = userFiles.map((u) => `${ATTACHMENT_DIR}${u.Filename}`).filter((name) => safeRel(name) && rawSize(box, `project/${name}`) !== null);
    return projectAttachments({ userFiles, files, sizeOf: (name) => (safeRel(name) ? rawSize(box, `project/${name}`) : null) }, { raw: true });
  }
  function current(prj) {
    if (!exists(prj)) throw new StoreError(404, 'Projekt nicht gefunden.');
    const box = boxOf(prj);
    return { box, list: baseAttachments(prj, box) };
  }
  function listAttachments(prj) {
    return current(prj).list.map(publicAttachment);
  }
  function attachmentFile(prj, name) {
    const { box, list } = current(prj);
    const a = typeof name === 'string' ? list.find((x) => x.name === name) : null;
    if (!a?.path || !safeRel(a.path)) return null;
    try { return { data: readBytes(box, rawPath(box, `project/${a.path}`)), name: a.name }; } catch (e) { if (e instanceof StoreError) throw e; return null; }
  }
  const checkedName = (name) => {
    if (attachmentNameError(name)) throw new StoreError(400, 'Ungültiger Dateiname für einen Anhang: „{name}“.', { code: 'invalidName' }, { name: String(name ?? '').slice(0, 300) });
    return name;
  };
  const findLower = (list, name) => list.find((x) => x.name.toLowerCase() === String(name).toLowerCase()) ?? null;
  const findExact = (list, name) => (typeof name === 'string' ? list.find((x) => x.name === name) : null) ?? null;
  const rawFile = (box, name) => rawPath(box, `project/${ATTACHMENT_DIR}${name}`);
  const touch = (prj, f) => ctx.historyTouchFile?.(prj, f);
  const saveUserFiles = (prj, edits) => saveXmlProject(readProject(prj), { touch: false, userFiles: edits });

  function addAttachment(prj, { name, data, overwrite = false } = {}) {
    readProject(prj);
    ctx.productsXmlReady?.(prj, { look: true });
    checkedName(name);
    if (!Buffer.isBuffer(data)) throw new StoreError(400, 'Keine Datei empfangen.');
    const { box, list } = current(prj);
    const before = findLower(list, name);
    if (before && !overwrite) throw new StoreError(409, 'Ein Anhang „{name}“ ist bereits vorhanden.', { code: 'exists' }, { name: before.name });
    if (before) checkpoint(prj, 'replaceAttachment');
    const use = before?.name ?? name;
    const file = rawFile(box, use);
    touch(prj, file);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writeAtomic(file, data, box, SECRET);
    saveUserFiles(prj, { added: [{ name: use, comment: before ? before.xmlComment : isEtsAppAttachment(use) ? ETSAPP_COMMENT : '' }] });
    return { attachment: publicAttachment(findLower(current(prj).list, use)), replaced: !!before };
  }
  function removeAttachment(prj, name) {
    readProject(prj);
    ctx.productsXmlReady?.(prj, { look: true });
    const { box, list } = current(prj);
    const a = findExact(list, name);
    if (!a) throw new StoreError(404, 'Anhang nicht gefunden.');
    const file = rawFile(box, a.name);
    touch(prj, file);
    saveUserFiles(prj, { removed: [a.name] });
    fs.rmSync(file, { force: true });
    return { name: a.name };
  }
  function setAttachmentComment(prj, name, comment) {
    readProject(prj);
    ctx.productsXmlReady?.(prj, { look: true });
    const a = findExact(current(prj).list, name);
    if (!a) throw new StoreError(404, 'Anhang nicht gefunden.');
    if (a.kind === 'etsApp') throw new StoreError(400, 'Der Kommentar einer ETS App lässt sich nicht ändern.', { code: 'etsAppComment' });
    if (typeof comment !== 'string') throw new StoreError(400, 'Ungültiger Kommentar.', { code: 'invalidComment' });
    if (comment.length > ATTACHMENT_COMMENT_MAX) throw new StoreError(400, 'Der Kommentar ist zu lang (höchstens {max} Zeichen).', { code: 'commentTooLong' }, { max: ATTACHMENT_COMMENT_MAX });
    if ((a.xmlComment ?? '') !== comment) saveUserFiles(prj, { comments: [{ name: a.name, comment }] });
    return publicAttachment(findLower(current(prj).list, a.name));
  }
  return { attachmentFile, addAttachment, etsAppIcon, listEtsApps, listAttachments, removeAttachment, setAttachmentComment };
}
