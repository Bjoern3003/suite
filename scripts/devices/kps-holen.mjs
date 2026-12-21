import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { repoRoot } from '../../src/shared/repo/root.mjs';
import { isMain } from '../../src/shared/repo/main.mjs';

const root = repoRoot(import.meta.url);
export const KPS_REPO = 'OpenKNX/kps';
export const KPS_TAG = 'latest';
export const KPS_ASSET = 'kps.exe';
export const KPS_ZIEL_REL = 'build/kps/kps.exe';
export const KPS_ZIEL = path.join(root, ...KPS_ZIEL_REL.split('/'));
export const KPS_MIN_BYTES = 16 * 1024;
export const KPS_MAX_BYTES = 256 * 1024 * 1024;
const API = 'https://api.github.com';
const MAX_WEITERLEITUNGEN = 5;

export function kpsProbleme(bytes) {
  const p = [];
  if (!bytes || !bytes.length) return ['Datei ist leer'];
  if (bytes.length < KPS_MIN_BYTES) p.push(`zu klein (${bytes.length} Byte, mindestens ${KPS_MIN_BYTES})`);
  if (bytes.length > KPS_MAX_BYTES) p.push(`zu groß (${bytes.length} Byte, höchstens ${KPS_MAX_BYTES})`);
  if (bytes[0] !== 0x4d || bytes[1] !== 0x5a) p.push('kein Windows-Programm (PE-Kopf „MZ“ fehlt)');
  return p;
}

export function pruefeKpsDatei(datei = KPS_ZIEL) {
  if (!fs.existsSync(datei)) throw new Error(`kps.exe fehlt (${path.relative(root, datei) || datei}): ohne sie wird die Windows-Fassung des Gerätemanagers nicht gebaut. Holen mit: node scripts/devices/kps-holen.mjs (Zugang zu ${KPS_REPO} nötig, GH_TOKEN oder gh auth login)`);
  const probleme = kpsProbleme(fs.readFileSync(datei));
  if (probleme.length) throw new Error(`kps.exe unbrauchbar (${path.relative(root, datei) || datei}): ${probleme.join(', ')}`);
  return datei;
}

export function ghToken({ exec = execFileSync } = {}) {
  try {
    const t = String(exec('gh', ['auth', 'token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15000, windowsHide: true, shell: false })).trim();
    return t || null;
  } catch { return null; }
}

export function findeToken({ env = process.env, gh = ghToken } = {}) {
  return (env.GH_TOKEN || '').trim() || (env.GITHUB_TOKEN || '').trim() || gh() || null;
}

const kopf = (token, accept) => ({ Accept: accept, 'User-Agent': 'OpenKNX-Suite-Build', 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: `Bearer ${token}` } : {}) });

async function ladeAsset(url, token, fetchImpl) {
  let ziel = new URL(url);
  for (let i = 0; i <= MAX_WEITERLEITUNGEN; i++) {
    const eigen = ziel.origin === API;
    const res = await fetchImpl(ziel.href, { headers: kopf(eigen ? token : null, 'application/octet-stream'), redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      const weiter = res.headers.get('location');
      if (!weiter) throw new Error(`Weiterleitung ohne Ziel (${res.status})`);
      ziel = new URL(weiter, ziel);
      if (ziel.protocol !== 'https:') throw new Error('Weiterleitung auf eine Adresse ohne https');
      continue;
    }
    if (!res.ok) throw new Error(`Laden von ${KPS_ASSET} fehlgeschlagen (HTTP ${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }
  throw new Error('Zu viele Weiterleitungen beim Laden von kps.exe');
}

export async function holeKps({ ziel = KPS_ZIEL, fetchImpl = globalThis.fetch, env = process.env, gh = ghToken, log = (z) => console.log(z) } = {}) {
  const token = findeToken({ env, gh });
  if (!token) throw new Error(`Kein Zugang zu ${KPS_REPO}: GH_TOKEN setzen oder mit „gh auth login“ anmelden (Lesezugriff auf ${KPS_REPO} nötig). Ohne kps.exe wird die Windows-Fassung des Gerätemanagers nicht gebaut.`);
  const res = await fetchImpl(`${API}/repos/${KPS_REPO}/releases/tags/${KPS_TAG}`, { headers: kopf(token, 'application/vnd.github+json') });
  if (res.status === 404 || res.status === 401 || res.status === 403) throw new Error(`Release „${KPS_TAG}“ von ${KPS_REPO} nicht gefunden oder kein Zugriff (HTTP ${res.status})`);
  if (!res.ok) throw new Error(`GitHub antwortet mit HTTP ${res.status} (Release „${KPS_TAG}“ von ${KPS_REPO})`);
  const release = await res.json();
  const asset = (release?.assets ?? []).find((a) => a?.name === KPS_ASSET);
  if (!asset?.id) throw new Error(`Das Release „${KPS_TAG}“ von ${KPS_REPO} enthält kein ${KPS_ASSET}`);
  const bytes = await ladeAsset(`${API}/repos/${KPS_REPO}/releases/assets/${asset.id}`, token, fetchImpl);
  const probleme = kpsProbleme(bytes);
  if (probleme.length) throw new Error(`Geladenes ${KPS_ASSET} unbrauchbar: ${probleme.join(', ')}`);
  fs.mkdirSync(path.dirname(ziel), { recursive: true });
  const neben = `${ziel}.neu`;
  fs.writeFileSync(neben, bytes);
  fs.renameSync(neben, ziel);
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  log(`kps.exe geholt (${KPS_REPO}, Release ${KPS_TAG}): ${path.relative(root, ziel) || ziel}, ${bytes.length} Byte, SHA-256 ${sha256}`);
  return { ziel, bytes: bytes.length, sha256 };
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--ziel');
  const ziel = i >= 0 && argv[i + 1] ? path.resolve(argv[i + 1]) : KPS_ZIEL;
  try { await holeKps({ ziel }); } catch (e) { console.error(`Fehler: ${e.message}`); process.exit(1); }
}
