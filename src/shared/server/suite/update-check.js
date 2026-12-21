import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomicDurable } from '../durable-write.js';
import { UpdateFailure, classifyError, knownErrorCode } from '../../core/update-errors.js';
import { parseAssets, findAsset, needsFile, ASSETS_FILE } from './release-assets.js';

export const FEED_URL = 'https://github.com/OpenKNX/suite/releases.atom';
export const RELEASES_URL = 'https://github.com/OpenKNX/suite/releases';
export const LATEST_URL = `${RELEASES_URL}/latest`;
export const DOWNLOAD_URL = `${RELEASES_URL}/download/`;
const MAX_ASSETS_BYTES = 256 * 1024;
const MAX_PROBES = 10;
export const USER_AGENT = 'OpenKNX-Suite';
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const RETRY_MS = 60 * 60 * 1000;
export const FORCE_MIN_MS = 5000;
export const TIMEOUT_MS = 10_000;
const MAX_FEED_BYTES = 5 * 1024 * 1024;

export const CHANNELS = ['test', 'release'];
export const DISTRIBUTIONS = ['installer', 'portable', 'appimage', 'mac', 'docker'];
const TAG = /^(test\/)?(\d{4})-(\d{2})-(\d{2})-(\d{4})$/;

export function channelOf(buildChannel, env = {}) {
  const override = String(env?.OPENKNX_UPDATE_CHANNEL ?? '').trim().toLowerCase();
  const v = CHANNELS.includes(override) ? override : String(buildChannel ?? '').trim().toLowerCase();
  return CHANNELS.includes(v) ? v : '';
}

export function desktopDistribution({ platform = process.platform, env = process.env, isPackaged = false } = {}) {
  if (!isPackaged) return null;
  if (platform === 'darwin') return 'mac';
  if (platform === 'win32') return env.PORTABLE_EXECUTABLE_FILE ? 'portable' : 'installer';
  if (platform === 'linux') return env.APPIMAGE ? 'appimage' : null;
  return null;
}

export function tagKey(tag) {
  const m = TAG.exec(String(tag ?? ''));
  return m ? `${m[2]}${m[3]}${m[4]}${m[5]}` : null;
}
export function versionKey(version) {
  const m = /^(\d{4})\.(\d{2})\.(\d{2})-(\d{4})$/.exec(String(version ?? ''));
  return m ? `${m[1]}${m[2]}${m[3]}${m[4]}` : null;
}
export const versionOfTag = (tag) => String(tag).replace(/^test\//, '').replace(/^(\d{4})-(\d{2})-(\d{2})-/, '$1.$2.$3-');
export const channelOfTag = (tag) => (String(tag).startsWith('test/') ? 'test' : 'release');
export const releaseUrl = (tag) => `${RELEASES_URL}/tag/${tag}`;

export function parseFeed(xml) {
  const out = [];
  for (const m of String(xml).matchAll(/<entry\b[\s\S]*?<\/entry>/g)) {
    const entry = m[0];
    const link = /<link\b[^>]*\bhref="([^"]*\/releases\/tag\/[^"]+)"/.exec(entry);
    if (!link) continue;
    let tag;
    try { tag = decodeURIComponent(link[1].replace(/&amp;/g, '&').split('/releases/tag/')[1]); } catch { continue; }
    if (!TAG.test(tag)) continue;
    const updated = /<updated>([^<]*)<\/updated>/.exec(entry)?.[1] ?? null;
    out.push({ tag, updated });
  }
  return out;
}

export function createUpdateCheck({
  channel = '', distribution = '', current = '', file = null, fetchImpl = globalThis.fetch, now = () => Date.now(), arch = process.arch,
  setTimer = (fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; }, clearTimer = (t) => clearTimeout(t), log = () => {},
  feedUrl = FEED_URL, latestUrl = LATEST_URL, downloadUrl = DOWNLOAD_URL, intervalMs = CHECK_INTERVAL_MS, retryMs = RETRY_MS, forceMinMs = FORCE_MIN_MS, timeoutMs = TIMEOUT_MS,
} = {}) {
  const enabled = CHANNELS.includes(channel) && DISTRIBUTIONS.includes(distribution) && versionKey(current) !== null && typeof fetchImpl === 'function';
  let cache = { checkedAt: null, attemptedAt: null, etag: null, releases: [], found: {}, absent: [], error: null };
  let loaded = false;
  let running = null;
  let timer = null;
  let stopped = false;
  let controller = null;

  function load() {
    if (loaded) return;
    loaded = true;
    if (!file) return;
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (j && typeof j === 'object') {
        const releases = Array.isArray(j.releases) ? j.releases.filter((r) => r && typeof r.tag === 'string' && TAG.test(r.tag)).map((r) => ({ tag: r.tag, updated: typeof r.updated === 'string' ? r.updated : null })) : [];
        const found = {};
        if (j.found && typeof j.found === 'object') for (const t of Object.keys(j.found)) if (TAG.test(t) && j.found[t] === true) found[t] = true;
        cache = {
          checkedAt: Number.isFinite(j.checkedAt) ? j.checkedAt : null, attemptedAt: Number.isFinite(j.attemptedAt) ? j.attemptedAt : null,
          etag: typeof j.etag === 'string' ? j.etag : null, releases, found,
          absent: Array.isArray(j.absent) ? j.absent.filter((t) => typeof t === 'string' && TAG.test(t)) : [],
          error: typeof j.error === 'string' ? j.error : null,
        };
      }
    } catch { }
  }
  function save() {
    if (!file) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      writeFileAtomicDurable(file, `${JSON.stringify(cache, null, 2)}\n`);
    } catch (e) { log(`Warning: update check: cache not written: ${e?.message ?? e}`); }
  }

  function nextDue() {
    const regular = cache.checkedAt !== null ? cache.checkedAt + intervalMs : -Infinity;
    if (regular > now()) return regular;
    if (cache.error && cache.attemptedAt !== null) return cache.attemptedAt + retryMs;
    return regular;
  }
  const due = () => now() >= nextDue();
  const stale = () => cache.checkedAt === null || now() >= cache.checkedAt + intervalMs;

  function state() {
    load();
    const base = { enabled, channel: enabled ? channel : '', distribution: enabled ? distribution : '', current: versionKey(current) ? current : String(current || ''), latest: null, newer: 0, listUrl: RELEASES_URL, checkedAt: null, checking: running !== null, error: null };
    if (!enabled) return base;
    const cur = versionKey(current);
    const known = cache.releases.filter((r) => channelOfTag(r.tag) === channel && tagKey(r.tag) > cur && !cache.absent.includes(r.tag)).sort((a, b) => (tagKey(b.tag) < tagKey(a.tag) ? -1 : 1));
    const first = known.findIndex((r) => cache.found[r.tag]);
    const newer = first < 0 ? [] : known.slice(first);
    return {
      ...base, newer: newer.length, checkedAt: cache.checkedAt, error: knownErrorCode(cache.error),
      latest: newer.length ? { version: versionOfTag(newer[0].tag), tag: newer[0].tag, url: releaseUrl(newer[0].tag) } : null,
    };
  }

  async function get(url, what, init = {}) {
    const headers = { 'User-Agent': USER_AGENT, ...(init.headers ?? {}) };
    let res;
    try { res = await fetchImpl(url, { ...init, headers, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]) }); } catch (e) { throw new UpdateFailure(classifyError(e), `${what}: ${e?.message ?? e}`); }
    return res;
  }

  async function requestFeed() {
    const headers = { Accept: 'application/atom+xml, application/xml;q=0.9, */*;q=0.5' };
    if (cache.etag) headers['If-None-Match'] = cache.etag;
    const res = await get(feedUrl, 'feed', { headers });
    if (res.status === 304) return;
    if (res.status !== 200) throw new UpdateFailure('bad-response', `feed: HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > MAX_FEED_BYTES) throw new UpdateFailure('bad-response', 'feed too large');
    if (!/<feed\b/.test(text)) throw new UpdateFailure('bad-response', 'feed: unexpected answer');
    cache.releases = parseFeed(text);
    cache.etag = res.headers?.get?.('etag') ?? null;
  }

  async function requestLatest() {
    const res = await get(latestUrl, 'latest', { method: 'HEAD', redirect: 'manual' });
    if (res.status === 404) return;
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers?.get?.('location') ?? '';
      let tag = null;
      try { tag = decodeURIComponent(String(loc).split('/releases/tag/')[1] ?? '').trim(); } catch { tag = null; }
      if (tag && TAG.test(tag) && !cache.releases.some((r) => r.tag === tag)) cache.releases = [...cache.releases, { tag, updated: null }];
      return;
    }
    if (res.status >= 500 || res.status === 429 || res.status === 403) throw new UpdateFailure('bad-response', `latest: HTTP ${res.status}`);
  }

  async function probe(tag) {
    const res = await get(`${downloadUrl}${tag}/${ASSETS_FILE}`, `assets.json ${tag}`);
    if (res.status === 404) return false;
    if (res.status !== 200) throw new UpdateFailure('bad-response', `assets.json ${tag}: HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > MAX_ASSETS_BYTES) return false;
    const parsed = parseAssets(text, { tag });
    if (!parsed.ok) { log(`Note: update check: assets.json of ${tag} ignored: ${parsed.reason}`); return false; }
    return needsFile(distribution) ? findAsset(parsed.assets, distribution, arch) !== null : true;
  }

  async function verifyCandidates() {
    const cur = versionKey(current);
    const candidates = cache.releases.filter((r) => channelOfTag(r.tag) === channel && tagKey(r.tag) > cur).sort((x, y) => (tagKey(y.tag) < tagKey(x.tag) ? -1 : 1)).map((r) => r.tag);
    const absent = [];
    let probes = 0;
    for (const tag of candidates) {
      if (cache.found[tag]) break;
      if (probes >= MAX_PROBES) break;
      probes += 1;
      if (await probe(tag)) { cache.found[tag] = true; break; }
      absent.push(tag);
    }
    cache.absent = absent;
    for (const t of Object.keys(cache.found)) if (!cache.releases.some((r) => r.tag === t)) delete cache.found[t];
  }

  async function request() {
    await requestFeed();
    if (channel === 'release') await requestLatest();
    await verifyCandidates();
    cache.error = null;
    cache.checkedAt = now();
  }

  async function doCheck() {
    controller = new AbortController();
    cache.attemptedAt = now();
    try { await request(); } catch (e) {
      if (stopped) return undefined;
      cache.error = classifyError(e);
      log(`Note: update check failed: ${cache.error}: ${String(e?.message ?? e).slice(0, 200)}`);
    }
    if (stopped) return undefined;
    save();
    return undefined;
  }

  async function check({ force = false, startup = false } = {}) {
    if (!enabled || stopped) return state();
    load();
    if (running) { await running; return state(); }
    if (!force && !(startup ? stale() : due())) return state();
    if (force && cache.attemptedAt !== null && now() - cache.attemptedAt < forceMinMs) return state();
    running = doCheck().finally(() => { running = null; controller = null; });
    await running;
    return state();
  }

  function schedule() {
    if (stopped || !enabled) return;
    if (timer) clearTimer(timer);
    const delay = Math.min(Math.max(nextDue() - now(), 1000), 2 ** 31 - 1);
    timer = setTimer(() => { timer = null; tick(); }, delay);
  }
  async function tick() {
    if (stopped) return;
    if (due()) await check();
    schedule();
  }

  function start() {
    if (!enabled) return;
    stopped = false;
    load();
    if (stale()) check({ startup: true }).catch(() => {}).finally(schedule);
    else schedule();
  }
  function stop() {
    stopped = true;
    controller?.abort();
    if (timer) { clearTimer(timer); timer = null; }
  }

  return { enabled, state, check, start, stop };
}
