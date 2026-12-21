import fs from 'node:fs';
import path from 'node:path';
import { N_ } from '../../core/i18n.js';
import { randomUUID } from 'node:crypto';
import { renameRetrySync, sleepSync } from '../rename-retry.mjs';

export const USER_AGENT = 'OpenKNX Devicemanager';
export const SOURCES = Object.freeze({
  applications: { url: 'https://catalog.openknx.de/applications.json', file: 'catalog-applications.json', type: 'OpenKNX/Applications' },
  devices: { url: 'https://catalog.openknx.de/devices.json', file: 'catalog-devices.json', type: 'OpenKNX/Devices' },
  releases: { url: 'https://catalog.openknx.de/releases.json', file: 'catalog-releases.json', type: 'OpenKNX/Releases' },
});
export const LEGACY_FILE = /^(?:applications|releases)(?:\.bak)?(?:\.defekt(?:-\d+)?)?\.json(?:\.tmp)?$/;
export const FORMAT = 1;
export const MIN_INTERVAL_MS = 15 * 60 * 1000;
export const FORCE_FLOOR_MS = 10 * 1000;
export const RETRY_MS = 60 * 1000;
export const TIMEOUT_MS = 20 * 1000;
export const MAX_BYTES = 8 * 1024 * 1024;
export const MAX_REDIRECTS = 5;

export class CatalogError extends Error {
  constructor(code, text, params = null, msg = null) {
    super(msg ?? (params ? text.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? '')) : text));
    this.name = 'CatalogError';
    this.code = code;
    this.text = text;
    this.params = params;
  }
}

const codeOf = (e) => String(e?.cause?.code ?? e?.code ?? e?.name ?? 'ERROR');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const SHAPE_TEXT = {
  applications: N_('Die Applikationen des Katalogs haben nicht die erwartete Form'),
  devices: N_('Die Geräte des Katalogs haben nicht die erwartete Form'),
  releases: N_('Die Releases des Katalogs haben nicht die erwartete Form'),
};
const ENTRY_OK = {
  applications: (e) => e.variants === undefined || isObject(e.variants),
  devices: (e) => e.applications === undefined || isObject(e.applications),
  releases: (e) => e.releases === undefined || (Array.isArray(e.releases) && e.releases.every(isObject)),
};

export function checkSource(name, data) {
  const shape = () => ({ ok: false, error: new CatalogError('format', SHAPE_TEXT[name], null, `${name}.json has an unexpected shape`) });
  if (!isObject(data)) return shape();
  if (data.OpenKnxContentType !== SOURCES[name].type) {
    const type = typeof data.OpenKnxContentType === 'string' ? data.OpenKnxContentType : '';
    return { ok: false, error: new CatalogError('format', N_('Die Quelle {name} liefert einen anderen Inhalt ({type})'), { name, type: type || '–' }, `${name}.json has the content type ${type || '-'}`) };
  }
  if (!isObject(data.data) || Object.values(data.data).some((e) => !isObject(e) || !ENTRY_OK[name](e))) return shape();
  return { ok: true };
}
export const checkApplications = (data) => checkSource('applications', data);
export const checkDevices = (data) => checkSource('devices', data);
export const checkReleases = (data) => checkSource('releases', data);
const CHECKS = { applications: checkApplications, devices: checkDevices, releases: checkReleases };

export function createCatalogSource({
  dir, fetchImpl = (...a) => globalThis.fetch(...a), now = Date.now, fsImpl = fs, rename = null, sleep = sleepSync,
  timeoutMs = TIMEOUT_MS, minIntervalMs = MIN_INTERVAL_MS, forceFloorMs = FORCE_FLOOR_MS, retryMs = RETRY_MS, urls = {}, log = () => {}, userAgent = USER_AGENT,
} = {}) {
  if (!dir) throw new TypeError('createCatalogSource: dir fehlt');
  const move = rename ?? renameRetrySync((from, to) => fsImpl.renameSync(from, to), sleep);
  const names = Object.keys(SOURCES);
  const urlOf = (name) => urls[name] ?? SOURCES[name].url;
  const fileOf = (name) => path.join(dir, SOURCES[name].file);
  const backupOf = (name) => path.join(dir, SOURCES[name].file.replace('.json', '.bak.json'));

  const entries = Object.fromEntries(names.map((n) => [n, null]));
  const backedUp = new Set();
  const listeners = new Set();
  let error = null;
  let errors = [];
  let dataRevision = 0;
  let refreshing = false;
  let skipped = false;
  let lastAttemptAt = null;
  let lastFailed = false;
  let revision = 0;
  let inflight = null;

  let present = [];
  try { present = fsImpl.readdirSync(dir); } catch { present = []; }
  for (const file of present) {
    if (!LEGACY_FILE.test(file)) continue;
    try { fsImpl.rmSync(path.join(dir, file), { force: true }); } catch (e) { log(`Old catalog file ${file} could not be removed: ${e?.message ?? e}`); }
  }

  function readEnvelope(name, file) {
    let text;
    try { text = fsImpl.readFileSync(file, 'utf8'); } catch (e) { return e?.code === 'ENOENT' ? { absent: true } : { unreadable: e }; }
    let env;
    try { env = JSON.parse(text); } catch { return { corrupt: true }; }
    if (!isObject(env) || env.format !== FORMAT || !CHECKS[name](env.data).ok) return { corrupt: true };
    return { entry: { data: env.data, etag: typeof env.etag === 'string' ? env.etag : null, lastModified: typeof env.lastModified === 'string' ? env.lastModified : null, checkedAt: Number.isFinite(env.fetchedAt) ? env.fetchedAt : null, from: 'cache' } };
  }
  function aside(file) {
    let to = file.replace('.json', '.defekt.json');
    for (let i = 2; fsImpl.existsSync(to); i++) to = file.replace('.json', `.defekt-${i}.json`);
    try { move(file, to); log(`Catalog file ${file} is damaged – set aside as ${to}`); } catch (e) { log(`Catalog file ${file} is damaged and could not be set aside: ${e?.message ?? e}`); }
  }
  for (const name of names) {
    const first = readEnvelope(name, fileOf(name));
    if (first.entry) { entries[name] = first.entry; continue; }
    if (first.corrupt) aside(fileOf(name));
    if (first.corrupt || first.absent || first.unreadable) {
      const bak = readEnvelope(name, backupOf(name));
      if (bak.entry) { entries[name] = bak.entry; log(`Catalog ${name} restored from the backup`); }
      else if (bak.corrupt) aside(backupOf(name));
    }
  }

  function save(name, entry) {
    const file = fileOf(name);
    fsImpl.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    fsImpl.writeFileSync(tmp, JSON.stringify({ format: FORMAT, url: urlOf(name), fetchedAt: entry.checkedAt, etag: entry.etag, lastModified: entry.lastModified, data: entry.data }));
    if (!backedUp.has(name) && fsImpl.existsSync(file) && readEnvelope(name, file).entry) { fsImpl.copyFileSync(file, backupOf(name)); backedUp.add(name); }
    try { move(tmp, file); } catch (e) { try { fsImpl.rmSync(tmp, { force: true }); } catch { } throw e; }
  }

  async function download(name, signal) {
    const prev = entries[name];
    const headers = { 'User-Agent': userAgent, Accept: 'application/json' };
    if (prev?.etag) headers['If-None-Match'] = prev.etag;
    if (prev?.lastModified) headers['If-Modified-Since'] = prev.lastModified;
    let url = urlOf(name);
    let res;
    for (let hop = 0; ; hop++) {
      if (!/^https:\/\//i.test(url)) throw new CatalogError('redirect', N_('Die Quelle {name} leitet auf eine unsichere Adresse weiter'), { name }, `Source ${name} redirects to an insecure address`);
      try { res = await fetchImpl(url, { method: 'GET', redirect: 'manual', headers, signal }); } catch (e) {
        if (signal.aborted) throw new CatalogError('timeout', N_('Die Quelle {name} antwortet nicht rechtzeitig'), { name }, `Source ${name} did not answer in time`);
        throw new CatalogError('network', N_('Die Quelle {name} ist nicht erreichbar ({reason})'), { name, reason: codeOf(e) }, `Source ${name} is not reachable: ${e?.message ?? e}`);
      }
      if (res.status >= 300 && res.status < 400 && res.status !== 304) {
        const location = res.headers?.get?.('location');
        if (!location || hop >= MAX_REDIRECTS) throw new CatalogError('redirect', N_('Die Weiterleitung der Quelle {name} ist ungültig'), { name }, `Source ${name} has an invalid redirect`);
        try { url = new URL(location, url).href; } catch { throw new CatalogError('redirect', N_('Die Weiterleitung der Quelle {name} ist ungültig'), { name }, `Source ${name} has an invalid redirect`); }
        try { await res.body?.cancel?.(); } catch { }
        continue;
      }
      break;
    }
    if (res.status === 304) {
      if (!prev) throw new CatalogError('http', N_('Die Quelle {name} antwortet mit HTTP {status}'), { name, status: 304 }, `Source ${name} answered HTTP 304 without a stored state`);
      return { notModified: true };
    }
    if (res.status !== 200) throw new CatalogError('http', N_('Die Quelle {name} antwortet mit HTTP {status}'), { name, status: res.status }, `Source ${name} answered HTTP ${res.status}`);
    const tooLarge = () => new CatalogError('tooLarge', N_('Die Antwort der Quelle {name} ist zu groß'), { name }, `Source ${name} answered with too much data`);
    if (Number(res.headers?.get?.('content-length')) > MAX_BYTES) throw tooLarge();
    let text;
    try {
      const chunks = [];
      let size = 0;
      const reader = res.body.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_BYTES) { try { await reader.cancel(); } catch { } throw tooLarge(); }
        chunks.push(value);
      }
      text = Buffer.concat(chunks).toString('utf8');
    } catch (e) {
      if (e instanceof CatalogError) throw e;
      if (signal.aborted) throw new CatalogError('timeout', N_('Die Quelle {name} antwortet nicht rechtzeitig'), { name }, `Source ${name} did not answer in time`);
      throw new CatalogError('network', N_('Die Quelle {name} ist nicht erreichbar ({reason})'), { name, reason: codeOf(e) }, `Source ${name} is not reachable: ${e?.message ?? e}`);
    }
    let data;
    try { data = JSON.parse(text); } catch { throw new CatalogError('format', N_('Die Antwort der Quelle {name} ist kein gültiges JSON'), { name }, `Source ${name} did not answer with valid JSON`); }
    const checked = CHECKS[name](data);
    if (!checked.ok) throw checked.error;
    return { data, etag: res.headers?.get?.('etag') ?? null, lastModified: res.headers?.get?.('last-modified') ?? null };
  }

  async function updateOne(name) {
    const signal = AbortSignal.timeout(timeoutMs);
    let got;
    try { got = await download(name, signal); } catch (e) {
      const err = e instanceof CatalogError ? e : new CatalogError('network', N_('Die Quelle {name} ist nicht erreichbar ({reason})'), { name, reason: codeOf(e) });
      err.source = name;
      return err;
    }
    const prev = entries[name];
    const entry = got.notModified
      ? { ...prev, checkedAt: now(), from: 'network' }
      : { data: got.data, etag: got.etag, lastModified: got.lastModified, checkedAt: now(), from: 'network' };
    entries[name] = entry;
    if (!got.notModified) dataRevision += 1;
    try { save(name, entry); } catch (e) {
      log(`Catalog ${name} could not be written: ${e?.message ?? e}`);
      const err = new CatalogError('save', N_('Der Katalog ({name}) konnte nicht gespeichert werden: {reason}'), { name, reason: codeOf(e) }, `Catalog ${name} could not be saved: ${e?.message ?? e}`);
      err.source = name;
      return err;
    }
    return null;
  }

  const updatedAtOf = () => (names.every((n) => entries[n]?.checkedAt) ? Math.min(...names.map((n) => entries[n].checkedAt)) : null);
  const sourceOf = () => (names.every((n) => !entries[n]) ? 'none' : names.some((n) => entries[n]?.from === 'network') ? 'network' : 'cache');
  function state() {
    return {
      ...Object.fromEntries(names.map((n) => [n, entries[n]?.data ?? null])),
      updatedAt: updatedAtOf(), checkedAt: Object.fromEntries(names.map((n) => [n, entries[n]?.checkedAt ?? null])),
      lastAttemptAt, refreshing, skipped,
      errors: errors.map(describe), dataRevision,
      error: error ? { code: error.code, text: error.text, params: error.params, msg: error.message, source: error.source ?? null } : null,
      revision, source: sourceOf(), minIntervalMs,
    };
  }
  const describe = (e) => ({ code: e.code, text: e.text, params: e.params, msg: e.message, source: e.source ?? null });
  const emit = () => { revision += 1; const s = state(); for (const fn of [...listeners]) fn(s); };

  function refresh({ force = false } = {}) {
    if (inflight) return inflight;
    const t = now();
    const age = updatedAtOf();
    const since = lastAttemptAt === null ? Infinity : t - lastAttemptAt;
    let tooSoon;
    if (force) tooSoon = since < forceFloorMs;
    else if (lastFailed) tooSoon = since < retryMs;
    else tooSoon = age !== null && t - age < minIntervalMs;
    if (tooSoon) { skipped = true; return Promise.resolve(state()); }
    skipped = false;
    refreshing = true;
    lastAttemptAt = t;
    emit();
    inflight = (async () => {
      const results = await Promise.all(names.map((n) => updateOne(n)));
      errors = results.filter(Boolean);
      const failed = errors[0] ?? null;
      error = failed;
      lastFailed = Boolean(failed);
      refreshing = false;
      inflight = null;
      emit();
      return state();
    })();
    return inflight;
  }

  return { state, refresh, on: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, dir, now };
}
