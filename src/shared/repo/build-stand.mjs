import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { LAYOUT } from './layout.mjs';

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

const buildScript = LAYOUT.build.script;
const START_DATEIEN = 'scripts/shared/start-files.mjs';
const NATIVE_HID = 'scripts/shared/node-hid-native.mjs';
const KPS_HOLEN = 'scripts/devices/kps-holen.mjs';
const ELEKTRON = [`${LAYOUT.shared.electron}/package.json`, `${LAYOUT.shared.electron}/package-lock.json`];
const GEMEINSAM = ['package.json', 'package-lock.json', 'LICENSES.md'];
export const RELEVANT = {
  editor: ['src/editor', LAYOUT.shared.root, buildScript, START_DATEIEN, ...GEMEINSAM],
  viewer: [LAYOUT.apps.viewer.watch[0], LAYOUT.shared.root, buildScript, START_DATEIEN, ...GEMEINSAM],
  suite: ['src/editor', 'src/devices', 'src/virtual', LAYOUT.apps.suite.root, LAYOUT.shared.root, buildScript, START_DATEIEN, ...GEMEINSAM],
  'editor-desktop': ['src/editor', LAYOUT.shared.root, buildScript, START_DATEIEN, `${LAYOUT.apps.editor.scripts}/build-desktop.mjs`, NATIVE_HID, ...ELEKTRON, ...GEMEINSAM],
  'virtual-desktop': [LAYOUT.apps.virtual.root, LAYOUT.shared.root, `${LAYOUT.apps.virtual.scripts}/build-desktop.mjs`, ...ELEKTRON, ...GEMEINSAM],
  'suite-desktop': [LAYOUT.apps.suite.root, 'src/editor', 'src/devices', 'src/virtual', LAYOUT.shared.root, buildScript, START_DATEIEN, `${LAYOUT.apps.suite.scripts}/build-desktop.mjs`, KPS_HOLEN, NATIVE_HID, ...ELEKTRON, ...GEMEINSAM],
  'devices-desktop': [LAYOUT.apps.devices.root, LAYOUT.shared.root, `${LAYOUT.apps.devices.scripts}/build-desktop.mjs`, KPS_HOLEN, ...ELEKTRON, ...GEMEINSAM],
};
const AUSGABEN = [...LAYOUT.apps.suite.buildOutputs, ...LAYOUT.apps.editor.buildOutputs, ...LAYOUT.apps.virtual.buildOutputs, ...LAYOUT.apps.devices.buildOutputs];

const standDatei = (root, key) => path.join(root, LAYOUT.build.out, 'stand', `${key}.json`);

function gitAusgabe(root, args, run, input) {
  return String(run('git', args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024, windowsHide: true, ...(input !== undefined && { input }) }));
}

function inhaltMitGit(root, paths, run) {
  const karte = new Map();
  for (const e of gitAusgabe(root, ['ls-tree', '-r', '-z', 'HEAD', '--', ...paths], run).split('\0')) {
    const m = /^(\d+) (\w+) ([0-9a-f]+)\t([\s\S]+)$/.exec(e);
    if (m && m[2] === 'blob') karte.set(m[4], m[3]);
  }
  const geaendert = gitAusgabe(root, ['status', '--porcelain=v1', '-z', '-uall', '--no-renames', '--', ...paths], run)
    .split('\0').filter((e) => e.length > 3).map((e) => e.slice(3));
  const vorhanden = [];
  for (const rel of geaendert) {
    let st = null;
    try { st = fs.statSync(path.join(root, rel)); } catch { }
    if (st?.isFile()) vorhanden.push(rel); else karte.delete(rel);
  }
  if (vorhanden.length) {
    const kennungen = gitAusgabe(root, ['hash-object', '--stdin-paths'], run, `${vorhanden.join('\n')}\n`).split(/\r?\n/).filter(Boolean);
    if (kennungen.length !== vorhanden.length) throw new Error('git hash-object: unerwartete Anzahl Kennungen');
    vorhanden.forEach((rel, i) => karte.set(rel, kennungen[i]));
  }
  return [...karte].map(([rel, id]) => `${rel}\t${id}`).sort().join('\n');
}

function dateienOhneGit(root, paths) {
  const ergebnis = [];
  const gehe = (rel) => {
    if (AUSGABEN.includes(rel) || path.basename(rel) === 'node_modules') return;
    let st;
    try { st = fs.statSync(path.join(root, rel)); } catch { return; }
    if (st.isDirectory()) { for (const n of fs.readdirSync(path.join(root, rel)).sort()) gehe(`${rel}/${n}`); }
    else ergebnis.push(`${rel}\t${st.size}\t${Math.floor(st.mtimeMs)}`);
  };
  for (const p of paths) gehe(p);
  return ergebnis.join('\n');
}

export function fingerprint(key, { root, run = execFileSync } = {}) {
  const paths = RELEVANT[key];
  if (!paths) throw new Error(`Unbekannter Build-Schlüssel „${key}“`);
  if (!paths.some((p) => fs.existsSync(path.join(root, p)))) return null;
  let inhalt;
  try { inhalt = inhaltMitGit(root, paths, run); } catch { inhalt = null; }
  if (inhalt === null) return sha(`ohne-git\n${dateienOhneGit(root, paths)}`);
  return sha(`git\n${inhalt}`);
}

export function writeBuildStand(key, { root, stand, now = new Date() }) {
  if (!stand) return null;
  const datei = standDatei(root, key);
  fs.mkdirSync(path.dirname(datei), { recursive: true });
  fs.writeFileSync(datei, `${JSON.stringify({ stand, gebaut: now.toISOString() }, null, 2)}\n`);
  return datei;
}

export function readBuildStand(key, { root }) {
  try { return JSON.parse(fs.readFileSync(standDatei(root, key), 'utf8')).stand ?? null; } catch { return null; }
}

export function pruefeBuildStand(key, { root, run }) {
  const stand = fingerprint(key, { root, run });
  if (stand === null) return { aktuell: true, stand };
  return { aktuell: readBuildStand(key, { root }) === stand, stand };
}

export function desktopStand(key, { root, nurRun, stageDa, run }) {
  if (!nurRun) return { stand: fingerprint(key, { root, run }), ueberspringen: false };
  const { aktuell, stand } = pruefeBuildStand(key, { root, run });
  return { stand, ueberspringen: aktuell && stageDa };
}
