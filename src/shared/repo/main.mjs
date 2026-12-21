import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function echterPfad(p) {
  const abs = path.resolve(p);
  try { return fs.realpathSync.native(abs); } catch { }
  try { return fs.realpathSync(abs); } catch { return abs; }
}

const vergleichbar = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);

export function isMain(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    return vergleichbar(echterPfad(fileURLToPath(metaUrl))) === vergleichbar(echterPfad(argv1));
  } catch { return false; }
}
