import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CACHE_MAX } from './base.js';
import { onCachesRenewed, onDropMemory, READER_VERSION, readDerivedFile, stampFits, writeDerivedFile } from './derive.js';
import { isEntry } from './io.js';
import { isWrapped } from './outer-files.js';
import { folderTimes } from './product-store.js';

const FILE = 'device-app.json';
const sha1 = (x) => crypto.createHash('sha1').update(x).digest('hex');
let count = 0;

const outerSeen = new Map();
const outerHashes = new Map();
function outerSource(dir, masters) {
  const hit = outerSeen.get(dir);
  if (hit?.times && hit.masters === masters && folderTimes(hit.dirs) === hit.times) return hit.text;
  const names = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, withFileTypes: true }) : [];
  const at = (e) => path.join(e.parentPath, e.name);
  const dirs = [dir, ...names.filter((e) => e.isDirectory()).map(at)];
  const times = folderTimes(dirs);
  const wanted = names.filter((e) => e.isFile()).map((e) => [path.relative(dir, at(e)).split(path.sep).join('/'), at(e)])
    .filter(([n]) => (masters && n === 'knx_master.xml') || isWrapped(n) || /^M-[0-9A-Fa-f]{4}\/[^/]+\.xml$/i.test(n)).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const text = wanted.map(([n, file]) => {
    const st = fs.statSync(file);
    const stat = `${st.size}/${st.mtimeMs}/${st.ctimeMs}`;
    let h = outerHashes.get(file);
    if (h?.stat !== stat) { h = { stat, hash: sha1(fs.readFileSync(file)) }; outerHashes.set(file, h); }
    return `${n}:${h.hash}`;
  }).join('|');
  outerSeen.set(dir, { dirs, times, masters, text });
  while (outerSeen.size > CACHE_MAX) outerSeen.delete(outerSeen.keys().next().value);
  return text;
}

const indexMarks = new WeakMap();
export function indexMark(list) {
  let m = indexMarks.get(list);
  if (!m) { m = sha1(JSON.stringify(list.filter(isEntry).map((e) => [e.id, (e.apps ?? []).map((a) => a?.id), (e.items ?? []).map((i) => i?.id)]))); indexMarks.set(list, m); }
  return m;
}

const held = new Map();
onCachesRenewed((prj) => { held.delete(prj); });
onDropMemory((prj) => { held.delete(prj); outerSeen.clear(); outerHashes.clear(); });

const keyOf = (at) => ({ kind: 'device-app', v: 4, reader: READER_VERSION, cat: sha1(`${at.indexMark}#${outerSource(at.outerDir, !at.index.length)}`) });
const sameKey = (a, b) => a.cat === b.cat;
const filesOf = (at) => Object.fromEntries(at.index.map((e) => [e.id, at.stampOf(e.id) ?? null]));
const appAt = (at, k) => { const i = k.indexOf('/'); return at.appOf(k.slice(0, i), k.slice(i + 1)) ?? null; };
const fits = (at, m, files) => Object.entries(files).every(([pid, s]) => stampFits(m.files[pid] ?? null, s))
  && Object.entries(m.gaps).every(([pid, s]) => (files[pid] ?? null) === s)
  && Object.entries(m.uses).every(([k, s]) => stampFits(s, appAt(at, k)));
const isMap = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

export function load(at, { key = keyOf(at), files = filesOf(at) } = {}) {
  const file = readDerivedFile(at.box, FILE, key);
  const ok = [file?.map, file?.uses, file?.gaps, file?.files].every(isMap) && fits(at, file, files);
  const saved = ok ? file : { map: {}, uses: {}, gaps: {}, files };
  return { seq: ++count, owner: at.owner, indexMark: at.indexMark, place: null, key, saved, state: null, map: new Map(Object.entries(saved.map)), files: saved.files, uses: saved.uses, gaps: saved.gaps };
}

export function sync(prj, at) {
  const m = held.get(prj);
  const place = at.place();
  const key = keyOf(at);
  const known = m && m.owner === at.owner && sameKey(m.key, key);
  if (known && place !== null && m.place === place && Object.entries(m.uses).every(([k, s]) => stampFits(s, appAt(at, k)))) return m;
  const files = filesOf(at);
  const next = known && fits(at, m, files) ? m : load(at, { key, files });
  next.place = place;
  if (next !== m) { held.delete(prj); held.set(prj, next); }
  return next;
}

export function store(memo, at, k, value) {
  memo.map.set(k, value);
  memo.saved.map[k] = value;
  writeDerivedFile(at.box, FILE, memo.key, memo.saved);
}
export const used = (memo, at, pid, appId) => { const k = `${pid}/${appId}`; if (!(k in memo.uses)) { memo.uses[k] = at.appOf(pid, appId) ?? null; memo.state = null; } };
export const gap = (memo, at, pid) => { memo.gaps[pid] = at.stampOf(pid) ?? null; memo.state = null; };

const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
export const stateOf = (memo) => (memo.state ??= { cat: memo.key.cat, files: sorted(memo.files), uses: sorted(memo.uses), gaps: sorted(memo.gaps) });
export const holds = (memo, at, state) => !!state && (state === memo.state || (sameKey(memo.key, state) && [state.files, state.uses, state.gaps].every(isMap) && fits(at, state, filesOf(at))));
