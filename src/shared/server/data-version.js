import fs from 'node:fs';
import { DATA_FORMAT, dataLayout } from '../repo/data-layout.mjs';
import { writeFileAtomicDurable } from './durable-write.js';

export const DATA_NEWER = 'DATA_NEWER';

export class DataNewerError extends Error {
  constructor(dir, version) {
    super(`The data folder ${dir} comes from a newer version of OpenKNX Suite (${version}). Please start that version or a newer one.`);
    this.name = 'DataNewerError';
    this.code = DATA_NEWER;
    this.params = { dir, version };
  }
}

function readVersionFile(file, fsImpl) {
  let text;
  try { text = fsImpl.readFileSync(file, 'utf8'); } catch (e) {
    if (e?.code === 'ENOENT') return { state: 'missing' };
    return { state: 'unreadable', reason: e?.message ?? String(e) };
  }
  try {
    const j = JSON.parse(text);
    if (!Number.isInteger(j?.format) || j.format < 1) return { state: 'broken', reason: 'no valid data format' };
    return { state: 'ok', format: j.format, version: typeof j.version === 'string' && j.version ? j.version : '?' };
  } catch (e) {
    return { state: 'broken', reason: e?.message ?? String(e) };
  }
}

export function ensureDataFormat({ dataDir, version, format = DATA_FORMAT, fsImpl = fs, write = writeFileAtomicDurable, log = () => {} } = {}) {
  if (!dataDir) throw new Error('ensureDataFormat: dataDir fehlt');
  const file = dataLayout(dataDir).version;
  const found = readVersionFile(file, fsImpl);
  if (found.state === 'unreadable') {
    log(`Warning: ${file} cannot be read (${found.reason}) – the start continues`);
    return 'unreadable';
  }
  if (found.state === 'ok') {
    if (found.format > format) throw new DataNewerError(dataDir, found.version);
    if (found.format === format) return 'current';
  } else if (found.state === 'broken') {
    log(`Warning: ${file} cannot be read (${found.reason}) – it is replaced by data format ${format}`);
  }
  try {
    write(file, `${JSON.stringify({ format, version: version || 'dev' }, null, 2)}\n`, { fsImpl });
    return 'written';
  } catch (e) {
    log(`Warning: ${file} cannot be written (${e?.message ?? e}) – the start continues`);
    return 'unwritable';
  }
}
