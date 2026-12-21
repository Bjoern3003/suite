import fs from 'node:fs';

export const isMissing = (e) => e?.code === 'ENOENT' || e?.code === 'ENOTDIR';

export function readOrMissing(file) {
  try { return fs.readFileSync(file); } catch (e) { if (isMissing(e)) return null; throw e; }
}
