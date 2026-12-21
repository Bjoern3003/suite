import fs from 'node:fs';
import path from 'node:path';
import { createLanguageStore } from '../core/ui-language.js';

const RETRY = new Set(['EBUSY', 'EPERM', 'EACCES']);
const sleep = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

function retry(fn, attempts = 6) {
  for (let i = 0; ; i++) {
    try { return fn(); } catch (e) { if (!RETRY.has(e?.code) || i >= attempts - 1) throw e; sleep(20 * (i + 1)); }
  }
}

export const nodeLanguageIo = {
  read(file) {
    try { return retry(() => fs.readFileSync(file, 'utf8')); } catch (e) { if (e?.code === 'ENOENT') return null; throw e; }
  },
  write(file, text) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    retry(() => {
      const fd = fs.openSync(tmp, 'w');
      try { fs.writeSync(fd, text); try { fs.fsyncSync(fd); } catch { } } finally { fs.closeSync(fd); }
    });
    retry(() => fs.renameSync(tmp, file));
  },
  copy(from, to) { retry(() => fs.copyFileSync(from, to)); },
};

export function createNodeLanguageStore({ file, bak, io = nodeLanguageIo, now } = {}) {
  return createLanguageStore({ file, bak, io, ...(now && { now }) });
}
