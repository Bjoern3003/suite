import { buildDate, buildStamp } from './stamp.mjs';

export const TAG_MUSTER = /^(test\/)?(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})$/;

export function releaseAusTag(tag) {
  const m = TAG_MUSTER.exec(String(tag ?? ''));
  if (!m) throw new Error(`Ungültiger Tag „${tag}“: erwartet JJJJ-MM-TT-hhmm oder test/JJJJ-MM-TT-hhmm.`);
  const [y, mo, d, h, mi] = m.slice(2).map(Number);
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi));
  if (y < 2000 || date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d || date.getUTCHours() !== h || date.getUTCMinutes() !== mi) {
    throw new Error(`Ungültiger Tag „${tag}“: ${m[2]}-${m[3]}-${m[4]} ${m[5]}:${m[6]} ist kein gültiges Datum mit Uhrzeit.`);
  }
  const art = m[1] ? 'test' : 'echt';
  return {
    tag,
    art,
    prerelease: art === 'test',
    version: `${m[2]}.${m[3]}.${m[4]}-${m[5]}${m[6]}`,
    epoch: String(date.getTime() / 1000),
    iso: date.toISOString(),
  };
}

export function pruefeVersion(release) {
  const v = buildStamp(buildDate({ SOURCE_DATE_EPOCH: release.epoch })).version;
  if (v !== release.version) throw new Error(`Die Version aus SOURCE_DATE_EPOCH (${v}) weicht vom Tag ab (${release.version})`);
  return v;
}

export const imageTagNamen = (art, version) => (art === 'test' ? [`test-${version}`, 'test'] : [version, 'latest']);

export const imageTags = (image, art, version) => imageTagNamen(art, version).map((t) => `${image}:${t}`);

export const ASSET_PROGRAMME = ['OpenKNX-Suite'];
export const ASSET_PLATTFORMEN = ['windows-x64', 'linux-x86_64', 'mac-arm64'];
export const INSTALLER_ENDUNG = '-windows-x64-setup.exe';
export const APPIMAGE_ENDUNG = '-linux-x86_64.AppImage';
export { ASSETS_FILE } from '../server/suite/release-assets.js';
export const zipName = (version, plattform, programm = ASSET_PROGRAMME[0]) => `${programm}-${version}-${plattform}.zip`;
export const installerName = (version, programm = ASSET_PROGRAMME[0]) => `${programm}-${version}${INSTALLER_ENDUNG}`;
export const appImageName = (version, programm = ASSET_PROGRAMME[0]) => `${programm}-${version}${APPIMAGE_ENDUNG}`;
export const programmDateien = (version) => ASSET_PROGRAMME.flatMap((p) => [...ASSET_PLATTFORMEN.map((pl) => zipName(version, pl, p)), installerName(version, p), appImageName(version, p)]);
export const assetNamen = (version) => [...programmDateien(version), 'assets.json'];

export function githubOutput(release, image) {
  const lines = [`art=${release.art}`, `prerelease=${release.prerelease}`, `version=${release.version}`, `epoch=${release.epoch}`];
  if (image) lines.push('tags<<EOT', ...imageTags(image, release.art, release.version), 'EOT');
  return `${lines.join('\n')}\n`;
}
