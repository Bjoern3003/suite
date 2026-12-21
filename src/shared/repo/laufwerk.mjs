import { readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const NEUSTART_ENV = 'OPENKNX_LAUFWERK_NEUSTART';
const KLEIN = /^[a-z]:[\\/]/;
const TRENNER_ENDE = /[\\/]$/;
const STARTDATEIEN = [
  /[\\/]node_modules[\\/]vitest[\\/]vitest\.mjs$/i,
  /[\\/]node_modules[\\/](?:@playwright[\\/]test|playwright)[\\/]cli\.js$/i,
];

export const grossesLaufwerk = (p) => (typeof p === 'string' && KLEIN.test(p) ? p[0].toUpperCase() + p.slice(1) : p);

const grossesArgument = (a) => {
  const m = /^(--?[\w-]+=)([a-z]:[\\/].*)$/.exec(a);
  return m ? m[1] + grossesLaufwerk(m[2]) : grossesLaufwerk(a);
};

export function dateiAdresse(p) {
  const abs = grossesLaufwerk(path.resolve(p));
  return pathToFileURL(TRENNER_ENDE.test(p) && !TRENNER_ENDE.test(abs) ? abs + path.sep : abs).href;
}

export function neustartPlan({ platform = process.platform, argv = process.argv, env = process.env, cwd = process.cwd(), realpath = realpathSync, startdatei = null } = {}) {
  if (platform !== 'win32' || env[NEUSTART_ENV] || !argv[1]) return null;
  const aufruf = path.win32.resolve(cwd, argv[1]);
  let script;
  try { script = realpath(grossesLaufwerk(aufruf)); } catch { return null; }
  const eigene = startdatei !== null && path.win32.resolve(cwd, startdatei).toLowerCase() === aufruf.toLowerCase();
  if (!eigene && !STARTDATEIEN.some((re) => re.test(script))) return null;
  if (!KLEIN.test(aufruf) && !KLEIN.test(cwd)) return null;
  return { script, cwd: grossesLaufwerk(cwd), args: argv.slice(2).map(grossesArgument) };
}

export function raeumeViteReste(dir, { jetzt = Date.now(), alterMs = 10 * 60 * 1000 } = {}) {
  let n = 0;
  try {
    for (const name of readdirSync(dir)) {
      if (!/^(?:vitest|vite)\.config\.[cm]?[jt]s\.timestamp-\d+-[0-9a-f]+\.[cm]?js$/.test(name)) continue;
      try {
        const f = path.join(dir, name);
        if (jetzt - statSync(f).mtimeMs < alterMs) continue;
        rmSync(f, { force: true });
        n++;
      } catch { }
    }
  } catch { }
  return n;
}

export function mitGrossemLaufwerk({ startdatei } = {}) {
  const eigene = startdatei === undefined ? null : (startdatei instanceof URL || /^file:/.test(startdatei) ? fileURLToPath(startdatei) : startdatei);
  const plan = neustartPlan({ startdatei: eigene });
  if (!plan) return;
  const { spawnSync } = process.getBuiltinModule('node:child_process');
  process.on('SIGINT', () => {});
  process.on('SIGTERM', () => {});
  const r = spawnSync(process.execPath, [...process.execArgv, plan.script, ...plan.args],
    { cwd: plan.cwd, stdio: 'inherit', env: { ...process.env, [NEUSTART_ENV]: '1' } });
  if (r.error) console.error(r.error);
  raeumeViteReste(path.join(plan.cwd, 'node_modules', '.vite-temp'));
  process.exit(r.status ?? 1);
}
