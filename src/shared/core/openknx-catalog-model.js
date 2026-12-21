
export function safeUrl(text) {
  if (typeof text !== 'string') return null;
  try { const u = new URL(text.trim()); return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null; } catch { return null; }
}

export function normalizeAppId(text) {
  const s = String(text ?? '').trim().toUpperCase().replace(/^0X(?=[0-9A-F]{2,8}$)/, '');
  const m = /^\$?([0-9A-Z]{2,8})$/.exec(s);
  return m ? `$${m[1]}` : null;
}

export const isReleaseLabel = (label) => /^release/i.test(String(label ?? '').trim());

export function parseVersion(text) {
  const s = String(text ?? '').trim();
  const m = /(?:^|[^0-9A-Za-z])[vV]?(\d+(?:\.\d+){1,3})/.exec(s) ?? /^[vV]?(\d+)(?![0-9A-Za-z])/.exec(s);
  if (!m) return null;
  return { parts: m[1].split('.').map(Number), text: m[1] };
}

const partsOf = (v) => (typeof v === 'string' ? parseVersion(v)?.parts : Array.isArray(v) ? v : v?.parts) ?? null;

export function compareVersion(a, b) {
  const pa = partsOf(a);
  const pb = partsOf(b);
  if (!pa || !pb) return null;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

const text = (v) => (typeof v === 'string' ? v : '');
const textOrNull = (v) => (typeof v === 'string' && v.trim() ? v : null);
const isoOrNull = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const dataOf = (file) => (isObject(file?.data) ? file.data : {});
const textList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
const linksOf = (v) => Object.fromEntries(Object.entries(isObject(v) ? v : {}).map(([k, u]) => [k, safeUrl(u)]).filter(([, u]) => u));
const lastPart = (url) => { try { return decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? ''); } catch { return ''; } };
const repoOfAssetUrl = (url) => /^https:\/\/github\.com\/[^/]+\/([^/]+)\/releases\//i.exec(text(url))?.[1] ?? null;

function normalizeBinary(b) {
  return {
    name: text(b?.name), deviceId: textOrNull(b?.deviceId), processor: textOrNull(b?.processor), firmware: textOrNull(b?.firmware),
    upload: textList(b?.upload), ota: textOrNull(b?.ota),
  };
}

export const firmwaresOf = (e) => (Array.isArray(e?.firmwares) ? e.firmwares : []);

function normalizeAsset(e) {
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(text(e?.digest));
  const type = text(e?.type) || 'release';
  const beta = e?.beta === true;
  const url = safeUrl(e?.url);
  return {
    name: url ? lastPart(url) : '', size: null, sha256: digest ? digest[1].toLowerCase() : null, url,
    appId: normalizeAppId(e?.appId), type, beta, prerelease: beta || !isReleaseLabel(type),
    binaries: firmwaresOf(e).filter(isObject).map(normalizeBinary),
  };
}

function groupReleases(entries) {
  const byVersion = new Map();
  for (const e of entries) {
    if (!isObject(e)) continue;
    const version = text(e.version).trim();
    if (!byVersion.has(version)) byVersion.set(version, []);
    byVersion.get(version).push(e);
  }
  return [...byVersion].map(([tag, list]) => {
    const v = parseVersion(tag);
    const assets = list.map(normalizeAsset).filter((a) => a.url);
    const dates = list.map((e) => isoOrNull(e.published)).filter(Boolean).sort();
    return {
      tag, name: tag, version: v?.text ?? null, parts: v?.parts ?? null,
      prerelease: list.length > 0 && list.every((e) => e.beta === true || !isReleaseLabel(text(e.type) || 'release')),
      publishedAt: dates.at(-1) ?? null, url: list.map((e) => safeUrl(e.page)).find(Boolean) ?? null, body: list.map((e) => e.notes).find((n) => typeof n === 'string' && n.trim()) ?? '', assets,
      appIds: list.map((e) => ({ appId: normalizeAppId(e.appId), prerelease: e.beta === true || !isReleaseLabel(text(e.type) || 'release') })).filter((x) => x.appId),
    };
  });
}

export function byNewest(a, b) {
  if (a.parts && !b.parts) return -1;
  if (!a.parts && b.parts) return 1;
  const c = a.parts && b.parts ? compareVersion(a.parts, b.parts) : 0;
  if (c) return -c;
  const d = (Date.parse(b.publishedAt ?? '') || 0) - (Date.parse(a.publishedAt ?? '') || 0);
  return d || a.tag.localeCompare(b.tag);
}

function normalizeDevice(id, d, appOfKey) {
  const ff = isObject(d?.formFactor) ? d.formFactor : {};
  const mcu = textOrNull(d?.mcu);
  return {
    id, name: text(d?.name) || id, nr: textOrNull(d?.no), vendor: textOrNull(d?.vendor), maintainer: textOrNull(d?.maintainer), kind: textOrNull(d?.kind),
    category: textOrNull(d?.category), platform: textOrNull(d?.platform),
    formFactor: { type: textOrNull(ff.type), units: Number.isFinite(ff.units) ? ff.units : null, frame: typeof ff.frame === 'boolean' ? ff.frame : textOrNull(ff.frame) },
    mcu, processors: mcu ? [mcu] : [], network: textList(d?.network), ip: d?.ip === true, power: textList(d?.power), status: textOrNull(d?.status),
    availability: textList(d?.availability), description: text(d?.description), links: linksOf(d?.links), image: safeUrl(d?.image),
    applications: Object.entries(isObject(d?.applications) ? d.applications : {}).map(([key, v]) => ({ key, app: appOfKey(key), since: textOrNull(v?.since), last: textOrNull(v?.last) })),
  };
}

export function buildCatalog({ applications = null, devices = null, releases = null } = {}) {
  const appData = dataOf(applications);
  const relData = dataOf(releases);
  const relsOf = (key) => (Array.isArray(relData[key]?.releases) ? relData[key].releases : []);
  const make = (key, a) => {
    const entries = relsOf(key);
    const repoUrl = safeUrl(a?.repo);
    const repository = (repoUrl && lastPart(repoUrl)) || entries.map((e) => repoOfAssetUrl(e?.url)).find(Boolean) || key;
    const links = linksOf(a?.links);
    const app = {
      key, repository, label: key, productName: textOrNull(a?.productName), description: text(a?.description), category: textOrNull(a?.category), status: textOrNull(a?.status),
      maintainer: textOrNull(a?.maintainer), supersededBy: textOrNull(a?.supersededBy), archived: a?.archived === true, repoUrl, helpThread: links.forum ?? null, links,
      appIds: [], releases: groupReleases(entries).sort(byNewest),
    };
    for (const [id, v] of Object.entries(isObject(a?.variants) ? a.variants : {})) {
      const appId = normalizeAppId(id);
      const label = text(v?.type).trim() || 'release';
      if (appId && !app.appIds.some((x) => x.appId === appId)) app.appIds.push({ appId, label, prerelease: !isReleaseLabel(label), suffix: text(v?.buildSuffixText) });
    }
    return app;
  };
  const apps = [];
  const byKey = new Map();
  for (const [key, a] of Object.entries(appData)) {
    if (!isObject(a)) continue;
    const app = make(key, a);
    byKey.set(key, app);
    apps.push(app);
  }
  const nameCount = new Map();
  for (const app of apps) if (app.productName) nameCount.set(app.productName, (nameCount.get(app.productName) ?? 0) + 1);
  for (const app of apps) app.label = app.productName ? (nameCount.get(app.productName) > 1 ? `${app.productName} (${app.key})` : app.productName) : app.key;
  const byRepo = new Map();
  for (const app of apps) if (!byRepo.has(app.repository)) byRepo.set(app.repository, app);

  const byAppId = new Map();
  const retired = (app) => app.status === 'deprecated' || Boolean(app.supersededBy);
  for (const app of apps) {
    for (const a of app.appIds) {
      const old = byAppId.get(a.appId)?.app;
      if (!old || (retired(old) && !retired(app)) || (old.supersededBy === app.key && !retired(app))) byAppId.set(a.appId, { app, label: a.label, prerelease: a.prerelease });
    }
  }

  const deviceList = [];
  const byDevice = new Map();
  for (const [id, d] of Object.entries(dataOf(devices))) {
    if (!isObject(d)) continue;
    const dev = normalizeDevice(id, d, (key) => byKey.get(key) ?? null);
    byDevice.set(id, dev);
    deviceList.push(dev);
  }

  const appOf = (appId) => byAppId.get(normalizeAppId(appId)) ?? null;
  function latestFor(appId, { includePrerelease } = {}) {
    const hit = appOf(appId);
    if (!hit) return null;
    const id = normalizeAppId(appId);
    const pre = includePrerelease ?? hit.prerelease;
    if (!hit.app.releases.some((r) => r.appIds.some((a) => a.appId === id))) return hit.app.releases.find((r) => r.parts && (pre || !r.prerelease)) ?? null;
    return hit.app.releases.find((r) => r.parts && r.appIds.some((a) => a.appId === id && (pre || !a.prerelease))) ?? null;
  }
  function binariesFor(deviceId, key) {
    const app = byKey.get(key);
    if (!app || !deviceId) return [];
    const out = [];
    for (const release of app.releases) for (const asset of release.assets) for (const binary of asset.binaries) if (binary.deviceId === deviceId) out.push({ release, asset, binary });
    return out;
  }
  function devicesFor(key) {
    const app = byKey.get(key);
    if (!app) return [];
    const found = new Map();
    for (const release of app.releases) for (const asset of release.assets) for (const binary of asset.binaries) {
      if (!binary.deviceId) continue;
      if (!found.has(binary.deviceId)) found.set(binary.deviceId, { id: binary.deviceId, device: byDevice.get(binary.deviceId) ?? null, processors: [] });
      const entry = found.get(binary.deviceId);
      if (binary.processor && !entry.processors.includes(binary.processor)) entry.processors.push(binary.processor);
    }
    return [...found.values()];
  }
  return {
    apps, appOf, latestFor, releasesOf: (key) => byKey.get(key)?.releases ?? [], appOfKey: (key) => byKey.get(key) ?? null, labelOf: (key) => byKey.get(key)?.label ?? key, appOfRepository: (name) => byRepo.get(name) ?? null,
    devices: deviceList, deviceOf: (id) => byDevice.get(id) ?? null, binariesFor, devicesFor,
  };
}
