import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { isMain } from '../../src/shared/repo/main.mjs';
import { repoRoot } from '../../src/shared/repo/root.mjs';

const IGNORIERT = new Set(['node_modules', '.git']);
const BUENDELN_MS = 200;
const STOPP_FRIST_MS = 5000;
const UNSICHER_MS = 2000;
export const STOPP_NACHRICHT = { type: 'dev-watch:stop' };

const mitIpc = (stdio) => (typeof stdio === 'string' ? [stdio, stdio, stdio, 'ipc'] : [...stdio, 'ipc']);

const norm = (p) => p.split(path.sep).join('/');

export function parseArgs(argv) {
  const pfade = [];
  let i = 0;
  for (; i < argv.length && argv[i].startsWith('--watch-path='); i++) pfade.push(argv[i].slice('--watch-path='.length));
  return { pfade, kind: argv.slice(i) };
}

export function scanne(cwd, pfad, alt = new Map()) {
  const stand = new Map();
  const gehe = (rel) => {
    let st;
    try { st = fs.statSync(path.join(cwd, rel)); } catch { return; }
    if (st.isDirectory()) {
      let namen;
      try { namen = fs.readdirSync(path.join(cwd, rel)); } catch { return; }
      for (const n of namen) if (!IGNORIERT.has(n)) gehe(`${rel}/${n}`);
    } else if (st.isFile()) {
      const vorher = alt.get(rel);
      const sicher = vorher && vorher.gelesenMs - vorher.mtimeMs > UNSICHER_MS;
      if (sicher && vorher.size === st.size && vorher.mtimeMs === st.mtimeMs) { stand.set(rel, vorher); return; }
      const gelesenMs = Date.now();
      let hash;
      try { hash = crypto.createHash('sha1').update(fs.readFileSync(path.join(cwd, rel))).digest('hex'); } catch { return; }
      stand.set(rel, { size: st.size, mtimeMs: st.mtimeMs, hash, gelesenMs });
    }
  };
  gehe(norm(pfad).replace(/\/+$/, ''));
  return stand;
}

export function vergleiche(alt, teilstand, pfad) {
  const wurzel = norm(pfad).replace(/\/+$/, '');
  const darunter = (k) => k === wurzel || k.startsWith(`${wurzel}/`);
  const geaendert = [];
  const stand = new Map();
  for (const [k, v] of alt) {
    if (!darunter(k)) { stand.set(k, v); continue; }
    const n = teilstand.get(k);
    if (!n) geaendert.push(k);
    else {
      if (n.size !== v.size || n.hash !== v.hash) geaendert.push(k);
      stand.set(k, n);
    }
  }
  for (const [k, n] of teilstand) {
    if (!alt.has(k)) { geaendert.push(k); stand.set(k, n); }
  }
  return { geaendert: geaendert.sort(), stand };
}

export function starteBeobachter({ cwd = process.cwd(), pfade, kind, buendelnMs = BUENDELN_MS, stoppFristMs = STOPP_FRIST_MS, log = (m) => console.log(m), env = process.env, stdio = 'inherit', onStart = null, onExit = null, vorStart = null, onAbbruch = null }) {
  let stand = new Map();
  for (const p of pfade) for (const [k, v] of scanne(cwd, p)) stand.set(k, v);

  let proz = null;
  let beendet = false;
  let neustartLaeuft = false;
  const ausstehend = new Set();
  let timer = null;
  const abbrecher = new AbortController();
  let vorbereitung = null;
  let laeuft = false;

  const starte = () => {
    const p = spawn(process.execPath, kind, { cwd, stdio: mitIpc(stdio), env: { ...env, WATCH_REPORT_DEPENDENCIES: '1' } });
    proz = p;
    p.on('exit', (code, signal) => {
      if (proz !== p) return;
      proz = null;
      const geplant = beendet || neustartLaeuft;
      if (!geplant && !onExit) log(`[dev-watch] Prozess beendet (${signal ?? `Code ${code}`}); wartet auf die nächste Änderung`);
      try { onExit?.(code, signal, geplant); } catch { }
    });
    try { onStart?.(p); } catch { }
    return p;
  };

  const stoppeKind = (fristMs = stoppFristMs) => new Promise((resolve) => {
    const p = proz;
    if (!p || p.exitCode !== null || p.signalCode !== null) { proz = null; resolve(); return; }
    let frist;
    p.once('exit', () => { clearTimeout(frist); resolve(); });
    let gebeten = false;
    if (p.connected) { try { gebeten = Boolean(p.send(STOPP_NACHRICHT, () => {})); } catch { gebeten = false; } }
    if (!gebeten) { p.kill('SIGTERM'); return; }
    frist = setTimeout(() => { log('[dev-watch] Prozess beendet sich nicht geordnet – hart beendet'); p.kill('SIGKILL'); }, fristMs);
  });

  const plane = () => {
    if (!timer && !laeuft && !beendet) timer = setTimeout(() => { pruefe().catch((e) => log(`[dev-watch] Fehler: ${e.message}`)); }, buendelnMs);
  };

  const pruefe = async () => {
    timer = null;
    laeuft = true;
    try { await durchgang(); } finally { laeuft = false; if (ausstehend.size) plane(); }
  };

  const vergleicheAusstehend = () => {
    const ziele = [...ausstehend];
    ausstehend.clear();
    const geaendert = [];
    for (const z of ziele) {
      const r = vergleiche(stand, scanne(cwd, z, stand), z);
      stand = r.stand;
      geaendert.push(...r.geaendert);
    }
    return geaendert;
  };

  const startNachVorbereitung = async () => {
    if (vorStart) {
      let code;
      vorbereitung = Promise.resolve().then(() => vorStart({ signal: abbrecher.signal }));
      try { code = await vorbereitung; } catch (e) { log(`[dev-watch] Fehler vor dem Start: ${e.message}`); } finally { vorbereitung = null; }
      if (beendet) return false;
      if (typeof code === 'number') { try { onAbbruch?.(code); } catch { } return false; }
      vergleicheAusstehend();
    }
    if (beendet) return false;
    starte();
    return true;
  };

  const durchgang = async () => {
    const geaendert = vergleicheAusstehend();
    if (!geaendert.length || beendet) return;
    neustartLaeuft = true;
    log(`[dev-watch] Änderung: ${[...new Set(geaendert)].slice(0, 3).join(', ')}${geaendert.length > 3 ? ' …' : ''} – Neustart`);
    await stoppeKind();
    try { await startNachVorbereitung(); } finally { neustartLaeuft = false; }
  };

  const watcher = pfade.map((p) => {
    let istDatei = false;
    try { istDatei = fs.statSync(path.join(cwd, p)).isFile(); } catch { }
    const w = fs.watch(path.join(cwd, p), { recursive: true }, (_art, name) => {
      ausstehend.add(name && !istDatei ? norm(path.join(p, name.toString())) : norm(p));
      plane();
    });
    w.on('error', () => {});
    return w;
  });

  if (vorStart) {
    laeuft = true;
    startNachVorbereitung().finally(() => { laeuft = false; if (ausstehend.size && !beendet) plane(); });
  } else starte();

  return {
    get pid() { return proz?.pid ?? null; },
    async stoppe(fristMs) {
      beendet = true;
      if (timer) clearTimeout(timer);
      for (const w of watcher) w.close();
      abbrecher.abort();
      if (vorbereitung) await vorbereitung.catch(() => {});
      await stoppeKind(fristMs);
    },
    hart() { try { proz?.kill('SIGKILL'); } catch { } },
  };
}

if (isMain(import.meta.url)) {
  const { pfade, kind } = parseArgs(process.argv.slice(2));
  if (!pfade.length || !kind.length) {
    console.error('Aufruf: node scripts/shared/dev-watch.mjs --watch-path=<pfad> … <programm.js> [argumente …]');
    process.exit(2);
  }
  const { erzeugePruefer } = await import('./abhaengigkeiten.mjs');
  const pruefer = erzeugePruefer({ wurzel: repoRoot(import.meta.url), usb: kind.some((k) => /(^|[\\/])editor[\\/]/.test(k)) });
  const b = starteBeobachter({
    pfade, kind,
    vorStart: async (o) => { const r = await pruefer.pruefe(o); return r.weiter ? undefined : (r.code ?? 1); },
    onAbbruch: (code) => { b.stoppe().finally(() => process.exit(code)); },
  });
  const ende = () => { b.stoppe().finally(() => process.exit(0)); };
  process.on('SIGINT', ende);
  process.on('SIGTERM', ende);
}
