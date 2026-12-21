import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import AdmZip from '../../../shared/core/adm-zip-namen.js';
import { N_ } from '../../../shared/core/i18n.js';
import { renameAsync } from '../fs-retry.js';
import { dataLayout } from '../../../shared/repo/data-layout.mjs';
import { createOnlineCatalog, MARKET_RE, OnlineCatalogError } from '../../core/online-catalog.js';

export const SEARCH_TIMEOUT_MS = 1500;

export function createSearchGuard({ timeoutMs = SEARCH_TIMEOUT_MS } = {}) {
  return (run) => {
    try {
      return vm.runInNewContext('run()', { run }, { timeout: timeoutMs });
    } catch (e) {
      if (e?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw new OnlineCatalogError('tooCostly', N_('Suche zu aufwendig – bitte den Ausdruck vereinfachen'));
      throw e;
    }
  };
}

function fileOf(key) {
  if (key === 'markets' || key === 'state') return `${key}.json`;
  const m = /^index:(.+)$/.exec(key);
  if (m && MARKET_RE.test(m[1])) return `index-${m[1].toLowerCase()}.json`;
  throw new Error(`online-catalog: unbekannter Schlüssel ${key}`);
}

let tmpCounter = 0;

export function createOnlineCatalogStore({ dataDir }) {
  if (!dataDir) throw new Error('createOnlineCatalogStore: dataDir fehlt');
  const dir = dataLayout(dataDir).shared.catalogOnline;
  return {
    async get(key) {
      const file = path.join(dir, fileOf(key));
      try { return JSON.parse(await fs.promises.readFile(file, 'utf8')); } catch { return undefined; }
    },
    async put(key, value) {
      const file = path.join(dir, fileOf(key));
      await fs.promises.mkdir(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.${++tmpCounter}.tmp`;
      await fs.promises.writeFile(tmp, JSON.stringify(value));
      await renameAsync(tmp, file, { maxMs: 1500 });
    },
  };
}

export function unzipAll(bytes) {
  const zip = new AdmZip(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return new Map(zip.getEntries().filter((e) => !e.isDirectory).map((e) => [e.entryName, new Uint8Array(e.getData())]));
}

export function createServerOnlineCatalog({ dataDir, fetch = globalThis.fetch, version = '', searchTimeoutMs = SEARCH_TIMEOUT_MS }) {
  return createOnlineCatalog({
    fetch,
    store: createOnlineCatalogStore({ dataDir }),
    unzip: unzipAll,
    guard: createSearchGuard({ timeoutMs: searchTimeoutMs }),
    headers: { 'User-Agent': `OpenKNX-Editor${version ? `/${version}` : ''}` },
  });
}
