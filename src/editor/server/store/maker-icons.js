import fs from 'node:fs';
import path from 'node:path';
import AdmZip from '../../../shared/core/adm-zip-namen.js';
import { renameSync } from '../fs-retry.js';
import { dataLayout } from '../../../shared/repo/data-layout.mjs';
import { N_ } from '../../../shared/core/i18n.js';
import { StoreError } from './projects/base.js';

export const MAKER_ICONS_URL = 'https://update.knx.org/data/media/favicon/32x32/manufacturers.zip';
export const MAKER_ZIP_MAX = 4 * 1024 * 1024;
export const MAKER_ZIP_ENTRIES_MAX = 1000;
export const MAKER_UNPACKED_MAX = 8 * 1024 * 1024;
export const MAKER_FETCH_TIMEOUT_MS = 20000;

export const MAKER_ICON_FILE_RE = /^M([0-9A-F]{4})\.png$/;
export const MAKER_ICON_ID_RE = /^[0-9A-F]{4}$/;
export const MAKER_ICON_MAX = 64 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const pngOk = (data) => data.length >= PNG_SIGNATURE.length && data.length <= MAKER_ICON_MAX && data.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);

const E_NET = N_('Die Herstellericons der KNX Association sind nicht erreichbar.');
const E_ANSWER = N_('Die KNX Association hat die Herstellericons nicht geliefert (Antwort {status}).');
const E_TOO_BIG = N_('Die Datei mit den Herstellericons ist größer als erlaubt und wird nicht gelesen.');
const E_ZIP = N_('Die Datei mit den Herstellericons ist keine gültige ZIP-Datei.');
const E_EMPTY = N_('Die Datei mit den Herstellericons enthält keine gültigen Symbole.');
const bad = (text, params = null) => new StoreError(502, text, {}, params);
const badContent = (text) => new StoreError(500, text);

async function readLimited(res) {
  const len = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(len) && len > MAKER_ZIP_MAX) throw badContent(E_TOO_BIG);
  if (!res.body?.getReader) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAKER_ZIP_MAX) throw badContent(E_TOO_BIG);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > MAKER_ZIP_MAX) { try { await reader.cancel(); } catch { } throw badContent(E_TOO_BIG); }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

function iconsFromZip(bytes) {
  let entries;
  try { entries = new AdmZip(bytes).getEntries(); } catch { throw badContent(E_ZIP); }
  if (entries.length > MAKER_ZIP_ENTRIES_MAX) throw badContent(E_TOO_BIG);
  if (entries.reduce((sum, e) => sum + (e.header?.size ?? 0), 0) > MAKER_UNPACKED_MAX) throw badContent(E_TOO_BIG);
  const out = [];
  let total = 0;
  for (const e of entries) {
    const m = e.isDirectory ? null : MAKER_ICON_FILE_RE.exec(e.entryName);
    if (!m || e.header.size > MAKER_ICON_MAX) continue;
    let data;
    try { data = e.getData(); } catch { continue; }
    total += data.length;
    if (total > MAKER_UNPACKED_MAX) throw badContent(E_TOO_BIG);
    if (pngOk(data)) out.push({ id: m[1], name: e.entryName, data });
  }
  return out;
}

export function createMakerIconStore({ dataDir, fetch = globalThis.fetch, url = MAKER_ICONS_URL, timeoutMs = MAKER_FETCH_TIMEOUT_MS, userAgent = 'OpenKNX-Editor' }) {
  if (!dataDir) throw new Error('createMakerIconStore: dataDir fehlt');
  const DIR = dataLayout(dataDir).shared.vendorIcons;

  async function sync() {
    let bytes;
    try {
      const res = await fetch(url, { headers: { 'User-Agent': userAgent }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
      if (res.url && !/^https:/i.test(res.url)) throw bad(E_NET);
      if (!res.ok) throw bad(E_ANSWER, { status: res.status });
      bytes = await readLimited(res);
    } catch (e) {
      throw e instanceof StoreError ? e : bad(E_NET);
    }
    const found = iconsFromZip(bytes);
    if (!found.length) throw badContent(E_EMPTY);
    fs.mkdirSync(DIR, { recursive: true });
    const r = { added: 0, changed: 0, unchanged: 0, total: found.length };
    for (const { name, data } of found) {
      const target = path.join(DIR, name);
      let old = null;
      try { old = fs.readFileSync(target); } catch { }
      if (old && old.equals(data)) { r.unchanged++; continue; }
      fs.writeFileSync(target + '.tmp', data);
      renameSync(target + '.tmp', target);
      if (old) r.changed++; else r.added++;
    }
    return r;
  }

  function list() {
    const icons = {};
    let names = [];
    try { names = fs.readdirSync(DIR); } catch { return icons; }
    for (const name of names.sort()) {
      const m = MAKER_ICON_FILE_RE.exec(name);
      if (!m) continue;
      try {
        const st = fs.statSync(path.join(DIR, name));
        if (st.isFile()) icons[m[1]] = `${st.size.toString(36)}${Math.floor(st.mtimeMs).toString(36)}`;
      } catch { }
    }
    return icons;
  }

  function get(id) {
    if (!MAKER_ICON_ID_RE.test(String(id))) return null;
    try { return fs.readFileSync(path.join(DIR, `M${id}.png`)); } catch { return null; }
  }

  return { sync, list, get, dir: DIR };
}
