import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { releaseNotes } from '../../src/shared/desktop-kit/release-notes.mjs';
import { isMain } from '../../src/shared/repo/main.mjs';
import { repoRoot } from '../../src/shared/repo/root.mjs';

if (isMain(import.meta.url)) {
  try {
    const e = process.env;
    for (const k of ['TAG', 'VERSION', 'REPO', 'IMAGE']) if (!e[k]) throw new Error(`Umgebungsvariable ${k} fehlt.`);
    const assets = e.ASSETS_DIR ? readdirSync(e.ASSETS_DIR).filter((f) => f.endsWith('.zip') || f.endsWith('-setup.exe')).sort() : undefined;
    const datei = e.NOTES_FILE || path.join(repoRoot(import.meta.url), 'RELEASE_NOTES.md');
    const text = existsSync(datei) ? readFileSync(datei, 'utf8') : '';
    const { title, body } = releaseNotes({ version: e.VERSION, tag: e.TAG, prerelease: e.PRERELEASE === 'true', repo: e.REPO, image: e.IMAGE, assets, text });
    writeFileSync(process.argv[2] ?? 'notes.md', body);
    process.stdout.write(`${title}\n`);
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
