import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { repoRoot } from '../../src/shared/repo/root.mjs';
import { buildDate, buildStamp, epochOf } from '../../src/shared/desktop-kit/stamp.mjs';
import { detectDocker, dockerCall, hostPath } from './docker-host.mjs';
import { isMain } from '../../src/shared/repo/main.mjs';

const root = repoRoot(import.meta.url);
export const DOCKERFILE = 'Dockerfile';
export const DEFAULT_TAG = 'openknx-suite:dev';

export function suiteBuildMeta(env = process.env, now = new Date()) {
  const date = buildDate(env, now);
  return { version: buildStamp(date).version, epoch: epochOf(date) };
}

function gitCommit() {
  try {
    const opts = { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
    const sha = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], opts).trim();
    return execFileSync('git', ['status', '--porcelain'], opts).trim() ? `${sha}-dirty` : sha;
  } catch {
    return '';
  }
}

export function dockerBuildArgs(argv, { version, commit, context = root }) {
  const tags = [];
  const rest = [];
  let multi = false;
  let v = version;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--multi') multi = true;
    else if (a === '--tag' || a === '-t') tags.push(argv[++i]);
    else if (a === '--version') v = argv[++i];
    else if (a === '--ohne-buendel') continue;
    else rest.push(a);
  }
  if (!tags.length) tags.push(DEFAULT_TAG);
  const args = multi ? ['buildx', 'build', '--platform', 'linux/amd64,linux/arm64'] : ['build'];
  for (const t of tags) args.push('-t', t);
  args.push('-f', `${context.replace(/[\\/]+$/, '')}/${DOCKERFILE}`, '--build-arg', `VERSION=${v}`, '--build-arg', `COMMIT=${commit}`);
  args.push(...rest, context);
  return args;
}

export function suiteBundleCall(meta, env = process.env) {
  return { cmd: process.execPath, args: [path.join(root, 'scripts', 'shared', 'build.js'), 'suite'], env: { ...env, SOURCE_DATE_EPOCH: meta.epoch } };
}

if (isMain(import.meta.url)) {
  const meta = suiteBuildMeta();
  if (!process.argv.includes('--ohne-buendel')) {
    const b = suiteBundleCall(meta);
    console.log('Suite-Bündel bauen: node scripts/shared/build.js suite');
    const br = spawnSync(b.cmd, b.args, { cwd: root, env: b.env, stdio: 'inherit' });
    if (br.status !== 0) process.exit(br.status ?? 1);
  }
  let docker;
  try { docker = detectDocker(); } catch (e) { console.error(e.message); process.exit(1); }
  const args = dockerBuildArgs(process.argv.slice(2), { ...meta, commit: gitCommit(), context: hostPath(root, docker.wsl) });
  const [cmd, cmdArgs] = dockerCall(docker, args);
  console.log(`${docker.wsl ? 'wsl.exe -e ' : ''}docker ${args.join(' ')}`);
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
