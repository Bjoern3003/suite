
import fs from 'node:fs';
import { readDeviceExtras, readRawInfo } from '../../../../shared/core/knxproj-read.js';
import { CACHE_MAX } from './base.js';
import { late } from './ctx.js';
import { rawPath } from './io.js';
import { rethrowFrozen } from './xml-doc.js';

export function createRawData(ctx) {
  const { infoCache, rawCache } = ctx;
  const { boxOf, xmlDeviceState, xmlTree } = late(ctx, 'boxOf', 'xmlDeviceState', 'xmlTree');

  const rawTree = (prj) => xmlTree(prj, '0.xml');
  function rawExtras(prj) {
    const box = boxOf(prj);
    const file = rawPath(box, 'project/0.xml');
    let st;
    try { st = fs.statSync(file); } catch { rawCache.delete(prj); return new Map(); }
    const key = `${st.size}/${st.mtimeMs}`;
    const hit = rawCache.get(prj);
    if (hit?.key === key) return hit.extras;
    let extras = new Map();
    try { extras = readDeviceExtras(rawTree(prj)); } catch (e) { rethrowFrozen(e); }
    rawCache.set(prj, { key, extras });
    while (rawCache.size > CACHE_MAX) rawCache.delete(rawCache.keys().next().value);
    return extras;
  }

  function rawInfo(prj) {
    const box = boxOf(prj);
    const file = rawPath(box, 'project/0.xml');
    let st;
    try { st = fs.statSync(file); } catch { return null; }
    const key = `${st.size}/${st.mtimeMs}`;
    const hit = infoCache.get(prj);
    if (hit?.key === key) return hit.info;
    let info = null;
    try { info = readRawInfo(rawTree(prj)); } catch (e) { rethrowFrozen(e); }
    infoCache.set(prj, { key, info });
    while (infoCache.size > CACHE_MAX) infoCache.delete(infoCache.keys().next().value);
    return info;
  }

  const readState = (prj, d, modelFn = null, opts = undefined) => xmlDeviceState(prj, d, modelFn, opts);

  return { rawExtras, rawInfo, rawTree, readState };
}
