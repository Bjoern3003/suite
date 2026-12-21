
import fs from 'node:fs';
import path from 'node:path';
import { N_ } from '../../../../shared/core/i18n.js';
import { COVER_MAX } from '../../../../shared/core/image-type.js';
import { StoreError } from './base.js';
import { late } from './ctx.js';
import { COVER_REMOVED, COVER_TYPES, coverType, PLAIN, rawPath, readBytes, SECRET, writeAtomic } from './io.js';
import { projectRoot } from '../../../../shared/server/product-places.js';

export function createCover(ctx) {
  const { keys } = ctx;
  const { boxOf, dirOf, exists, isSealedDir, readProject, saveProject } = late(ctx, 'boxOf', 'dirOf', 'exists', 'isSealedDir', 'readProject', 'saveProject');

  function coverFile(dir) {
    for (const ext of COVER_TYPES) { const f = path.join(dir, `cover.${ext}`); if (fs.existsSync(f)) return f; }
    return null;
  }
  const coverRemoved = (dir) => fs.existsSync(path.join(dir, COVER_REMOVED));
  function rawCover(prj, dir) {
    if (isSealedDir(dir)) {
      const k = keys.get(prj);
      if (!k) return null;
      const box = { dir, cipher: k.cipher };
      return { file: rawPath(box, 'project/project.jpg'), box };
    }
    return { file: path.join(projectRoot(dir), 'project.jpg'), box: { dir, cipher: null } };
  }
  function coverSource(prj, dir) {
    if (coverRemoved(dir)) return null;
    const f = coverFile(dir);
    if (f) return { file: f, box: PLAIN };
    const raw = rawCover(prj, dir);
    return raw && fs.existsSync(raw.file) ? raw : null;
  }
  function coverTag(prj, dir = dirOf(prj)) {
    const src = coverSource(prj, dir);
    if (!src) return null;
    try { const st = fs.statSync(src.file); return `${st.size.toString(36)}-${Math.trunc(st.mtimeMs).toString(36)}`; } catch { return null; }
  }
  function getCover(prj) {
    if (!exists(prj)) throw new StoreError(404, 'Projekt nicht gefunden.');
    const src = coverSource(prj, dirOf(prj));
    let data = null;
    if (src) { try { data = readBytes(src.box, src.file); } catch { data = null; } }
    const ct = data && coverType(data);
    return ct ? { data, ...ct } : null;
  }
  function setCover(prj, data, { touch = false, types = COVER_TYPES } = {}) {
    if (!exists(prj)) throw new StoreError(404, 'Projekt nicht gefunden.');
    const p = touch ? readProject(prj) : null;
    const dir = dirOf(prj);
    let ct = null;
    if (data !== null) {
      if (!Buffer.isBuffer(data) || !data.length) throw new StoreError(400, 'Keine Datei empfangen.');
      if (data.length > COVER_MAX) throw new StoreError(400, 'Das Projektbild ist zu groß (höchstens 20 MiB).');
      ct = coverType(data);
      if (ct && ct.ext !== 'jpg') throw new StoreError(400, N_('Im Projekt gespeichert wird nur ein JPEG-Bild.'));
      if (!ct || !types.includes(ct.ext)) {
        throw new StoreError(400, types.includes('webp') ? N_('Unbekanntes Bildformat – möglich sind JPEG, PNG, GIF, WebP und BMP.') : N_('Unbekanntes Bildformat – möglich sind JPEG, PNG, GIF und BMP.'));
      }
    }
    const old = coverFile(dir);
    const box = boxOf(prj);
    ctx.productsXmlReady?.(prj, { look: true });
    const raw = rawPath(box, 'project/project.jpg');
    const mark = path.join(dir, COVER_REMOVED);
    for (const f of [raw, mark, ...COVER_TYPES.map((e) => path.join(dir, `cover.${e}`))]) ctx.historyTouchFile?.(prj, f);
    if (ct) {
      fs.mkdirSync(path.dirname(raw), { recursive: true });
      writeAtomic(raw, data, box, SECRET);
      writeAtomic(path.join(dir, 'cover.jpg'), data);
      fs.rmSync(mark, { force: true });
      for (const e of COVER_TYPES) if (e !== 'jpg') fs.rmSync(path.join(dir, `cover.${e}`), { force: true });
    } else {
      fs.rmSync(raw, { force: true });
      if (old) fs.rmSync(old, { force: true });
      writeAtomic(mark, Buffer.alloc(0));
    }
    if (p) saveProject(p);
    return ct ? { ...ct, size: data.length } : null;
  }
  return { coverRemoved, coverTag, getCover, setCover };
}
