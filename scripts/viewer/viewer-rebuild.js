import { PORTS } from '../../src/shared/core/ports.js';
import { LAYOUT } from '../../src/shared/repo/layout.mjs';

export function viewerOptions(argv = [], env = {}, defaultPort = PORTS.viewer) {
  const build = !argv.includes('--no-build');
  const watch = build && !argv.includes('--no-watch');
  const positional = argv.find((a) => !String(a).startsWith('--'));
  return { port: env.PORT || positional || defaultPort, build, watch };
}

export function createRebuilder({ build, debounceMs = 300, log = console.log, logError = console.error, now = () => Date.now() }) {
  let timer = null, running = null, again = false, stopped = false;

  async function run() {
    const t0 = now();
    running = (async () => {
      try {
        await build();
        log(`Viewer neu gebaut (${now() - t0} ms)`);
      } catch (e) {
        logError(`Viewer-Bau fehlgeschlagen (alter Stand bleibt): ${e?.message ?? e}`);
      }
    })();
    await running;
    running = null;
    if (again && !stopped) { again = false; await run(); }
  }

  function fire() {
    timer = null;
    if (stopped) return;
    if (running) { again = true; return; }
    run();
  }

  return {
    trigger() {
      if (stopped) return;
      clearTimeout(timer);
      timer = setTimeout(fire, debounceMs);
    },
    async idle() { while (timer || running || again) { if (running) await running; else await new Promise((r) => setTimeout(r, 5)); } },
    stop() { stopped = true; clearTimeout(timer); timer = null; },
  };
}

export const WATCH_PATHS = [...LAYOUT.apps.viewer.watch, LAYOUT.build.script];

export function createViewerSwap({ out, build, fs, logError = console.error }) {
  const next = `${out}-neu`;
  const alt = `${out}-alt`;
  let root = out;
  return {
    root: () => root,
    next,
    async rebuild() {
      const target = root === out ? next : out;
      await build({ out: target });
      if (target === out) { root = out; return; }
      try {
        fs.rmSync(alt, { recursive: true, force: true });
        fs.renameSync(out, alt);
        fs.renameSync(next, out);
        root = out;
      } catch {
        try { if (!fs.existsSync(out) && fs.existsSync(alt)) fs.renameSync(alt, out); } catch { }
        root = fs.existsSync(next) ? next : (fs.existsSync(out) ? out : root);
        return;
      }
      try { fs.rmSync(alt, { recursive: true, force: true }); } catch (e) { logError(`Alten Viewer-Ordner nicht entfernt: ${e?.message ?? e}`); }
    },
  };
}
