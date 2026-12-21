import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { installerName, appImageName, zipName, programmDateien } from '../../src/shared/desktop-kit/release-tag.mjs';
import { buildAssets, parseAssets, tagParts, ASSETS_FILE, ASSET_KINDS } from '../../src/shared/server/suite/release-assets.js';
import { isMain } from '../../src/shared/repo/main.mjs';

export const auslieferungen = (version) => [
  { ...ASSET_KINDS.installer, name: installerName(version) },
  { ...ASSET_KINDS.portable, name: zipName(version, 'windows-x64') },
  { ...ASSET_KINDS.appimage, name: appImageName(version) },
  { ...ASSET_KINDS.mac, name: zipName(version, 'mac-arm64') },
];

export function assetsAusDateien({ version, channel, info }) {
  const files = auslieferungen(version).map((a) => {
    const i = info(a.name);
    if (!i) throw new Error(`Datei fehlt: ${a.name}`);
    return { ...a, size: i.size, sha512: i.sha512 };
  });
  return buildAssets({ version, channel, files });
}

const sha512Base64 = (file) => crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64');

export function schreibeAssets({ dir, version, channel }) {
  for (const n of programmDateien(version)) if (!fs.existsSync(path.join(dir, n))) throw new Error(`Datei fehlt: ${n}`);
  const assets = assetsAusDateien({
    version, channel,
    info: (name) => { const f = path.join(dir, name); return fs.existsSync(f) ? { size: fs.statSync(f).size, sha512: sha512Base64(f) } : null; },
  });
  fs.writeFileSync(path.join(dir, ASSETS_FILE), `${JSON.stringify(assets, null, 2)}\n`);
  return assets;
}

export function pruefeAssets({ dir, version, channel }) {
  const names = fs.readdirSync(dir).filter((n) => fs.statSync(path.join(dir, n)).isFile());
  const erwartet = [...programmDateien(version), ASSETS_FILE];
  if (names.length !== 6 || erwartet.some((n) => !names.includes(n))) throw new Error(`Erwartet genau sechs Dateien (${erwartet.join(', ')}), gefunden: ${names.join(', ')}`);
  const tag = `${channel === 'test' ? 'test/' : ''}${version.replace(/^(\d{4})\.(\d{2})\.(\d{2})-/, '$1-$2-$3-')}`;
  const r = parseAssets(fs.readFileSync(path.join(dir, ASSETS_FILE), 'utf8'), { tag });
  if (!r.ok) throw new Error(`assets.json ungültig: ${r.reason}`);
  if (!tagParts(tag)) throw new Error(`Ungültige Version ${version}`);
  for (const f of r.assets.files) {
    const p = path.join(dir, f.name);
    if (!fs.existsSync(p)) throw new Error(`assets.json nennt eine fehlende Datei: ${f.name}`);
    if (fs.statSync(p).size !== f.size) throw new Error(`Größe weicht ab: ${f.name}`);
  }
  if (r.assets.files.length !== auslieferungen(version).length) throw new Error('assets.json nennt nicht alle Auslieferungen');
  return r.assets;
}

if (isMain(import.meta.url)) {
  try {
    const a = process.argv.slice(2);
    const get = (k) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : undefined; };
    const dir = get('--dir'); const version = get('--version'); const channel = get('--channel');
    if (!dir || !version || !['test', 'release'].includes(channel)) throw new Error('Aufruf: --dir <ordner> --version <JJJJ.MM.TT-hhmm> --channel test|release [--pruefen]');
    if (a.includes('--pruefen')) { pruefeAssets({ dir, version, channel }); console.log('assets.json und sechs Dateien in Ordnung'); }
    else { const r = schreibeAssets({ dir, version, channel }); console.log(`assets.json geschrieben (${r.files.length} Auslieferungen)`); }
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
