import fs from 'node:fs';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { buildOutDir } from './stamp.mjs';
import { INSTALLER_ENDUNG, APPIMAGE_ENDUNG } from './release-tag.mjs';

export function zipNameFor(artifactName) {
  if (/-portable\.exe$/i.test(artifactName)) return artifactName.replace(/-portable\.exe$/i, '-windows-x64.zip');
  if (/-linux-x86_64\.AppImage$/.test(artifactName)) return artifactName.replace(/\.AppImage$/, '.zip');
  return null;
}

export function entryNameFor(artifactName, version) {
  const i = version ? artifactName.indexOf(`-${version}-`) : -1;
  if (i <= 0) return artifactName;
  const ext = /\.AppImage$/.test(artifactName) ? '.AppImage' : /\.exe$/i.test(artifactName) ? '.exe' : path.extname(artifactName);
  return `${artifactName.slice(0, i).replace(/-/g, ' ')}${ext}`;
}

export function zipArtifact(file, zipFile, { mode = 0o644, entryName } = {}) {
  const zip = new AdmZip();
  const name = entryName ?? path.basename(file);
  zip.addFile(name, fs.readFileSync(file), '', mode);
  const entry = zip.getEntry(name);
  entry.header.method = 0;
  entry.header.made = (3 << 8) | 20;
  fs.rmSync(zipFile, { force: true });
  zip.writeZip(zipFile);
  return zipFile;
}

export function zipBuild(stamp, work, base) {
  const made = [];
  const out = buildOutDir(stamp, base);
  fs.mkdirSync(out, { recursive: true });
  for (const n of fs.readdirSync(work).filter((f) => f.includes(`-${stamp.version}-`))) {
    const zipName = zipNameFor(n);
    if (!zipName) continue;
    zipArtifact(path.join(work, n), path.join(out, zipName), { mode: /\.AppImage$/.test(n) ? 0o755 : 0o644, entryName: entryNameFor(n, stamp.version) });
    made.push(zipName);
  }
  return made;
}

export function copyRunnables(stamp, work, base) {
  const made = [];
  const out = buildOutDir(stamp, base);
  fs.mkdirSync(out, { recursive: true });
  for (const n of fs.readdirSync(work).filter((f) => f.includes(`-${stamp.version}-`) && /(-portable\.exe|-linux-x86_64\.AppImage)$/.test(f))) {
    const to = path.join(out, n);
    fs.copyFileSync(path.join(work, n), to);
    if (/\.AppImage$/.test(n)) fs.chmodSync(to, 0o755);
    made.push(to);
  }
  return made;
}

export function publishMacZip(stamp, work, base) {
  const made = [];
  const out = buildOutDir(stamp, base);
  fs.mkdirSync(out, { recursive: true });
  for (const n of fs.readdirSync(work).filter((f) => f.includes(`-${stamp.version}-`) && /-mac-arm64\.zip$/.test(f))) {
    fs.copyFileSync(path.join(work, n), path.join(out, n));
    made.push(n);
  }
  return made;
}

export function publishInstaller(stamp, work, base) {
  const made = [];
  const out = buildOutDir(stamp, base);
  fs.mkdirSync(out, { recursive: true });
  for (const n of fs.readdirSync(work).filter((f) => f.includes(`-${stamp.version}-`) && f.endsWith(INSTALLER_ENDUNG))) {
    fs.copyFileSync(path.join(work, n), path.join(out, n));
    made.push(n);
  }
  return made;
}

export function publishAppImage(stamp, work, base) {
  const made = [];
  const out = buildOutDir(stamp, base);
  fs.mkdirSync(out, { recursive: true });
  for (const n of fs.readdirSync(work).filter((f) => f.includes(`-${stamp.version}-`) && f.endsWith(APPIMAGE_ENDUNG))) {
    fs.copyFileSync(path.join(work, n), path.join(out, n));
    fs.chmodSync(path.join(out, n), 0o755);
    made.push(n);
  }
  return made;
}
