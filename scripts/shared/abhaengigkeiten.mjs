import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';

export function abhaengigkeitenAktuell(wurzel, { lesen = (p) => fs.readFileSync(p, 'utf8'), plattform = process.platform, usb = true } = {}) {
  const braucht = usb && ['win32', 'darwin'].includes(plattform) ? 'node_modules/node-hid' : null;
  let sperre; let stand;
  try {
    sperre = JSON.parse(lesen(path.join(wurzel, 'package-lock.json')));
    stand = JSON.parse(lesen(path.join(wurzel, 'node_modules', '.package-lock.json')));
  } catch { return false; }
  for (const [pfad, p] of Object.entries(sperre.packages ?? {})) {
    if (pfad !== braucht && (pfad === '' || p.link || p.optional || p.os || p.cpu)) continue;
    if (stand.packages?.[pfad]?.version !== p.version) return false;
  }
  return true;
}

export const ohnePasswort = (env) => { const k = { ...env }; delete k.OPENKNX_PASSWORD; return k; };

export function sperrStand(wurzel, lesen = (p) => fs.readFileSync(p)) {
  try { return crypto.createHash('sha1').update(lesen(path.join(wurzel, 'package-lock.json'))).digest('hex'); } catch { return null; }
}

function beendeBaum(kind) {
  if (kind.pid === undefined) return;
  if (process.platform === 'win32') {
    try { spawn('taskkill', ['/pid', String(kind.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => {}); } catch { }
  } else { try { kind.kill('SIGTERM'); } catch { } }
}

export function npmLauf(args, { cwd, env, signal } = {}) {
  return new Promise((ok) => {
    let unterbrochen = false;
    let kind;
    const eigene = signal ? null : new AbortController();
    const sig = signal ?? eigene.signal;
    const abbruch = () => { unterbrochen = true; if (kind) beendeBaum(kind); };
    const signale = ['SIGINT', 'SIGTERM'];
    const hoerer = () => eigene.abort();
    if (eigene) for (const s of signale) process.on(s, hoerer);
    sig.addEventListener('abort', abbruch, { once: true });
    const fertig = (code) => {
      sig.removeEventListener('abort', abbruch);
      if (eigene) for (const s of signale) process.off(s, hoerer);
      ok({ code, unterbrochen });
    };
    if (sig.aborted) { unterbrochen = true; fertig(1); return; }
    kind = spawn(NPM, args, { cwd, env, stdio: 'inherit', shell: process.platform === 'win32' });
    kind.on('error', () => fertig(1));
    kind.on('exit', (c, s) => fertig(c ?? (s ? 1 : 0)));
  });
}

export function erzeugePruefer({
  wurzel, env = process.env, log = (t) => console.log(t), err = (t) => console.error(t),
  aktuell = () => abhaengigkeitenAktuell(wurzel, { usb }), startklar = () => abhaengigkeitenAktuell(wurzel, { usb: false }), sperre = () => sperrStand(wurzel),
  installiere, usb = true, npm = npmLauf,
} = {}) {
  let versucht = null;
  const lauf = installiere ?? (async (art, { signal }) => (art === 'ci'
    ? npm(['ci'], { cwd: wurzel, env: ohnePasswort(env), signal })
    : npm(['install', '--no-save', '--no-audit', '--no-fund'], { cwd: wurzel, env: ohnePasswort(env), signal })));
  const hinweis = (grund) => err(`Abhängigkeiten nicht installiert (${grund}) – Start ${usb ? 'ohne KNX-USB (node-hid fehlt)' : 'trotzdem'}. Andere laufende Suite- oder Node-Prozesse dieses Ordners beenden, dann „npm ci“ ausführen.`);

  return {
    async pruefe({ signal } = {}) {
      for (;;) {
        if (signal?.aborted) return { weiter: false, code: 130 };
        const stand = sperre();
        if (stand === null) return { weiter: true };
        if (aktuell()) return { weiter: true };
        if (versucht === stand) {
          if (startklar()) { hinweis('früherer Versuch gescheitert'); return { weiter: true }; }
          err('Abhängigkeiten fehlen und die Installation ist für diesen Stand von package-lock.json schon gescheitert – Start abgebrochen. „npm ci“ von Hand ausführen.');
          return { weiter: false, code: 1 };
        }
        versucht = stand;
        const nurUsb = startklar();
        log(nurUsb ? 'KNX-USB (node-hid) nachinstallieren (npm install --no-save) …' : 'Abhängigkeiten installieren (npm ci) …');
        const { code, unterbrochen } = await lauf(nurUsb ? 'nur-usb' : 'ci', { signal });
        if (unterbrochen) return { weiter: false, code: 130 };
        if (code === 0 && aktuell()) versucht = null;
        if (sperre() !== stand && !aktuell()) continue;
        if (code !== 0 && !startklar()) { err(`npm ${nurUsb ? 'install' : 'ci'} fehlgeschlagen (Exit ${code}) – Start abgebrochen.`); return { weiter: false, code: 1 }; }
        if (code !== 0) hinweis(`Exit ${code}`);
        return { weiter: true };
      }
    },
  };
}
