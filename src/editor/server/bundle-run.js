
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './start.js';
import { builtDataDir, withoutDataArg } from './data-dir.js';
import { repoRoot } from '../../shared/repo/root.mjs';
import { PORTS } from '../../shared/core/ports.js';
import { resolveEditorPassword } from './password-start.js';
import { systemUsb } from './usb/system-usb.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(here, 'public');
const version = typeof OPENKNX_VERSION === 'string' && OPENKNX_VERSION ? OPENKNX_VERSION : undefined;

export async function runBundle() {
  const pwd = resolveEditorPassword({ argv: withoutDataArg(process.argv.slice(2)), env: process.env });
  if (pwd.error) { console.error(`Error: ${pwd.error}`); process.exit(2); }
  const port = process.env.PORT || pwd.rest[0] || PORTS.editor;
  let wurzel = null;
  try { wurzel = repoRoot(import.meta.url); } catch { }
  const host = process.env.OPENKNX_HOST?.trim() || '127.0.0.1';

  try {
    const started = startServer({
      dataDir: builtDataDir(process.argv.slice(2), wurzel),
      port,
      host,
      password: pwd.password, passwordSource: pwd.source, throttle: pwd.throttle,
      ui: { kind: 'build', dir: publicDir },
      usb: systemUsb(),
      version,
      shutdown: true,
    });
    delete process.env.OPENKNX_PASSWORD;
    await started;
  } catch (e) {
    if (e?.code !== 'EADDRINUSE' && e?.code !== 'DATA_NEWER') throw e;
    console.error(e.message);
    process.exit(1);
  }
}
