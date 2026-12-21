import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function mainCheckout(root) {
  try {
    const common = execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return common ? path.resolve(root, common, '..') : null;
  } catch { return null; }
}

const gefunden = new Map();

export function refDir(root, { sub = 'ets', env = process.env, commonCheckout = mainCheckout } = {}) {
  if (env.OPENKNX_REF === 'off') return null;
  const cache = commonCheckout === mainCheckout && env === process.env;
  const key = `${root}\0${sub}\0${env.OPENKNX_REF ?? ''}`;
  if (cache && gefunden.has(key)) return gefunden.get(key);
  const hat = (c) => Boolean(c) && fs.existsSync(path.join(c, sub));
  let found = [env.OPENKNX_REF, path.join(root, 'ref')].find(hat) ?? null;
  if (!found) {
    const main = commonCheckout(root);
    if (main && hat(path.join(main, 'ref'))) found = path.join(main, 'ref');
  }
  if (cache) gefunden.set(key, found);
  return found;
}
