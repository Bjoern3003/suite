import fs from 'node:fs';
import path from 'node:path';
import { buildDate, buildStamp } from './stamp.mjs';

export const STUFE_ORDNER = Object.freeze(['app', 'payload', 'resources']);
export const STUFE_DATEI = 'stufe.json';

export function parseStufeArgs(argv) {
  const out = { nur: null, aus: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    for (const [flag, key] of [['--nur-stufe', 'nur'], ['--aus-stufe', 'aus']]) {
      if (a !== flag && !a.startsWith(`${flag}=`)) continue;
      const wert = a === flag ? argv[++i] : a.slice(flag.length + 1);
      if (!wert || wert.startsWith('--')) throw new Error(`${flag} braucht einen Ordner`);
      out[key] = wert;
    }
  }
  if (out.nur && out.aus) throw new Error('--nur-stufe und --aus-stufe schließen sich aus');
  return out;
}

export function exportStage({ desktop, to, werkzeug, stamp }) {
  for (const d of STUFE_ORDNER) {
    if (!fs.existsSync(path.join(desktop, d))) throw new Error(`Stufe unvollständig: ${path.join(desktop, d)} fehlt`);
  }
  fs.mkdirSync(to, { recursive: true });
  for (const d of [...STUFE_ORDNER, STUFE_DATEI]) fs.rmSync(path.join(to, d), { recursive: true, force: true });
  for (const d of STUFE_ORDNER) fs.cpSync(path.join(desktop, d), path.join(to, d), { recursive: true });
  const info = { werkzeug, version: stamp.version, semver: stamp.semver, iso: stamp.iso };
  fs.writeFileSync(path.join(to, STUFE_DATEI), `${JSON.stringify(info, null, 2)}\n`);
  return info;
}

export function readStageInfo(from, werkzeug) {
  const file = path.join(from, STUFE_DATEI);
  if (!fs.existsSync(file)) throw new Error(`Keine Stufe in ${from} (${STUFE_DATEI} fehlt)`);
  const info = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (info.werkzeug !== werkzeug) throw new Error(`Die Stufe in ${from} ist für „${info.werkzeug}“, nicht für „${werkzeug}“`);
  for (const d of STUFE_ORDNER) {
    if (!fs.existsSync(path.join(from, d))) throw new Error(`Stufe unvollständig: ${path.join(from, d)} fehlt`);
  }
  return info;
}

export function stampAusStufe(info, env = process.env) {
  const date = env.SOURCE_DATE_EPOCH ? buildDate(env) : new Date(info.iso);
  const stamp = buildStamp(date);
  if (stamp.iso !== info.iso || stamp.version !== info.version) {
    throw new Error(`Die Stufe trägt Version ${info.version} (${info.iso}), das Packen hätte ${stamp.version} (${stamp.iso}): SOURCE_DATE_EPOCH muss wie beim Bau der Stufe gesetzt sein.`);
  }
  return stamp;
}

export function importStage({ from, desktop }) {
  for (const d of STUFE_ORDNER) {
    fs.rmSync(path.join(desktop, d), { recursive: true, force: true });
    fs.cpSync(path.join(from, d), path.join(desktop, d), { recursive: true });
  }
}

export async function stufeAblauf({ stufe, desktop, werkzeug, env = process.env, baue, pruefe, log = console.log }) {
  if (stufe.nur) {
    const stamp = buildStamp(buildDate(env));
    await baue(stamp);
    pruefe();
    exportStage({ desktop, to: stufe.nur, werkzeug, stamp });
    log(`App-Stufe ${stamp.version} (${werkzeug}) abgelegt: ${stufe.nur}/`);
    return { stamp, fertig: true, ausStufe: false };
  }
  if (stufe.aus) {
    const info = readStageInfo(stufe.aus, werkzeug);
    const stamp = stampAusStufe(info, env);
    importStage({ from: stufe.aus, desktop });
    pruefe();
    log(`App-Stufe ${stamp.version} (${werkzeug}) übernommen aus ${stufe.aus}/ – kein Neubau`);
    return { stamp, fertig: false, ausStufe: true };
  }
  return { stamp: buildStamp(buildDate(env)), fertig: false, ausStufe: false };
}
