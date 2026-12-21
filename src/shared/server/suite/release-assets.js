export const ASSETS_FILE = 'assets.json';
export const ASSETS_FORMAT = 1;
export const ASSET_KINDS = Object.freeze({
  installer: Object.freeze({ os: 'win', type: 'setup', arch: 'x64' }),
  portable: Object.freeze({ os: 'win', type: 'portable', arch: 'x64' }),
  mac: Object.freeze({ os: 'mac', type: 'portable', arch: 'arm64' }),
  appimage: Object.freeze({ os: 'lin', type: 'portable', arch: 'x64' }),
});
export const ASSET_OS = ['win', 'mac', 'lin'];
export const ASSET_TYPES = ['setup', 'portable'];
export const ASSET_ARCHS = ['x64', 'arm64'];
const TAG = /^(test\/)?(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})$/;
const SHA512_BASE64 = /^[A-Za-z0-9+/]{86}==$/;

export function tagParts(tag) {
  const m = TAG.exec(String(tag ?? ''));
  return m ? { version: `${m[2]}.${m[3]}.${m[4]}-${m[5]}${m[6]}`, channel: m[1] ? 'test' : 'release' } : null;
}
export const versionOfTag = (tag) => tagParts(tag)?.version ?? null;
export const channelOfTag = (tag) => tagParts(tag)?.channel ?? null;

export const isPlainFileName = (n) => typeof n === 'string' && n.length > 0 && n.length <= 200 && !/[\\/\u0000-\u001f]/.test(n) && !n.includes('..') && n !== '.' && n.trim() === n;

export function buildAssets({ version, channel, files }) {
  return {
    format: ASSETS_FORMAT, version, channel,
    files: files.map((f) => ({ os: f.os, type: f.type, arch: f.arch, name: f.name, size: f.size, sha512: f.sha512 })),
  };
}

export function parseAssets(input, { tag } = {}) {
  let j = input;
  if (typeof input === 'string') { try { j = JSON.parse(input); } catch { return { ok: false, reason: 'not JSON' }; } }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, reason: 'not an object' };
  if (j.format !== ASSETS_FORMAT) return { ok: false, reason: `unknown format ${String(j.format)}` };
  const parts = tagParts(tag);
  if (!parts) return { ok: false, reason: 'invalid tag' };
  if (j.version !== parts.version) return { ok: false, reason: 'version does not match the tag' };
  if (j.channel !== parts.channel) return { ok: false, reason: 'channel does not match the tag' };
  if (!Array.isArray(j.files)) return { ok: false, reason: 'files missing' };
  const files = [];
  for (const f of j.files) {
    if (!f || typeof f !== 'object') continue;
    if (!ASSET_OS.includes(f.os) || !ASSET_TYPES.includes(f.type)) continue;
    if (!ASSET_ARCHS.includes(f.arch)) continue;
    if (!isPlainFileName(f.name)) return { ok: false, reason: `invalid file name for ${f.os}/${f.type}` };
    if (!Number.isSafeInteger(f.size) || f.size <= 0) return { ok: false, reason: `invalid size for ${f.os}/${f.type}` };
    if (typeof f.sha512 !== 'string' || !SHA512_BASE64.test(f.sha512)) return { ok: false, reason: `invalid sha512 for ${f.os}/${f.type}` };
    files.push({ os: f.os, type: f.type, arch: f.arch, name: f.name, size: f.size, sha512: f.sha512 });
  }
  return { ok: true, assets: { format: ASSETS_FORMAT, version: j.version, channel: j.channel, files } };
}

export const needsFile = (distribution) => distribution !== 'docker';
export function findAsset(assets, internal, arch = process.arch) {
  const kind = ASSET_KINDS[internal];
  return kind ? (assets?.files?.find((f) => f.os === kind.os && f.type === kind.type && f.arch === arch) ?? null) : null;
}
