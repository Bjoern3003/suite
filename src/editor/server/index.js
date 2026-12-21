
import { startServer } from './start.js';
import { devDataDir, withoutDataArg } from './data-dir.js';
import { parseArgs } from './dev-args.js';
import { PORTS } from '../../shared/core/ports.js';
import { repoRoot } from '../../shared/repo/root.mjs';
import { resolveEditorPassword } from './password-start.js';
import { systemUsb } from './usb/system-usb.mjs';

const ROOT = repoRoot(import.meta.url);

const DEV_HOST = process.env.OPENKNX_DEV_HOST || '127.0.0.1';

const args = process.argv.slice(2);
const isDev = args.includes('--dev');
const pwd = resolveEditorPassword({ argv: withoutDataArg(args), env: process.env, dev: isDev, host: DEV_HOST });
if (pwd.error) { console.error(`Error: ${pwd.error}`); process.exit(2); }
const { dev, port } = parseArgs(pwd.rest, process.env, PORTS.editor);

try {
  await startServer({
    dataDir: devDataDir(process.argv.slice(2), ROOT),
    port,
    dev,
    host: DEV_HOST,
    password: pwd.password, passwordSource: pwd.source, throttle: pwd.throttle,
    ui: { kind: 'source', root: ROOT },
    usb: systemUsb(),
    shutdown: true,
  });
  delete process.env.OPENKNX_PASSWORD;
} catch (e) {
  if (e?.code !== 'EADDRINUSE' && e?.code !== 'DATA_NEWER') throw e;
  console.error(e.message);
  process.exit(1);
}
