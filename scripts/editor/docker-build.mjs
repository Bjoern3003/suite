import { execFileSync, spawnSync } from 'node:child_process';
import { repoRoot } from '../../src/shared/repo/root.mjs';
import { buildDate, buildStamp, epochOf } from '../../src/shared/desktop-kit/stamp.mjs';
import { detectDocker, dockerCall, hostPath } from '../shared/docker-host.mjs';
import { isMain } from '../../src/shared/repo/main.mjs';

const root = repoRoot(import.meta.url);
export const DOCKERFILE = 'src/editor/docker/Dockerfile';

export function dockerBuildMeta(env = process.env, now = new Date()) {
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

export function dockerBuildArgs(argv, { version, commit, epoch = '', context = root }) {
  const tags = [];
  const rest = [];
  let multi = false;
  let v = version;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--multi') multi = true;
    else if (a === '--tag' || a === '-t') tags.push(argv[++i]);
    else if (a === '--version') v = argv[++i];
    else rest.push(a);
  }
  if (!tags.length) tags.push('openknx-editor:dev');
  const args = multi ? ['buildx', 'build', '--platform', 'linux/amd64,linux/arm64'] : ['build'];
  for (const t of tags) args.push('-t', t);
  args.push('-f', `${context.replace(/[\/]+$/, '')}/${DOCKERFILE}`, '--build-arg', `VERSION=${v}`, '--build-arg', `COMMIT=${commit}`);
  if (epoch) args.push('--build-arg', `SOURCE_DATE_EPOCH=${epoch}`);
  args.push(...rest, context);
  return args;
}

if (isMain(import.meta.url)) {
  const meta = dockerBuildMeta();
  let docker;
  try { docker = detectDocker(); } catch (e) { console.error(e.message); process.exit(1); }
  const args = dockerBuildArgs(process.argv.slice(2), { ...meta, commit: gitCommit(), context: hostPath(root, docker.wsl) });
  const [cmd, cmdArgs] = dockerCall(docker, args);
  console.log(`${docker.wsl ? 'wsl.exe -e ' : ''}docker ${args.join(' ')}`);
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}
