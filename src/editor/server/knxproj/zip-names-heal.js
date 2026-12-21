import crypto from 'node:crypto';
import { decodeText } from './container.js';
import { recoverZipName } from '../../../shared/core/knxproj-container.js';
import { baggagePathsOf, baggageRefIndexOf, collectBaggageRefs } from '../../../shared/core/knxproj-products.js';
import { resolveBaggageRef } from '../../../shared/core/baggage-ref.js';

const APP_FILE = /^(M-[0-9A-Fa-f]{4})\/M-[0-9A-Fa-f]{4}_A-[^/]+\.xml$/;
const BAG_FILE = /^M-[0-9A-Fa-f]{4}\/Baggages\//;

export function zipNames(info, texts) {
  if (Number(info?.zipNames) >= 1) {
    const cp437 = new Set((info.manifest ?? []).filter((m) => m?.cp437 === true && m.in !== 'project').map((m) => m.name));
    return (name) => ({ name, cp437: cp437.has(name) });
  }
  const known = new Set();
  for (const [m, text] of texts) try { for (const p of baggagePathsOf(m, text).values()) known.add(p.toLowerCase()); } catch { }
  return (name) => recoverZipName(name, (p) => known.has(p.toLowerCase())) ?? { name, cp437: false };
}

export function healCandidates(info) {
  if (!info || typeof info !== 'object' || Number(info.zipNames) >= 1) return [];
  return (info.manifest ?? []).filter((m) => m?.in === 'outer' && typeof m.name === 'string' && BAG_FILE.test(m.name) && /[^\x00-\x7f]/.test(m.name))
    .map((m) => ({ name: m.name, ...(typeof m.sha256 === 'string' && { sha256: m.sha256 }) }));
}

function baggageRefs(data) {
  const refs = new Set();
  collectBaggageRefs(data.toString('latin1'), refs, (t) => Buffer.from(t, 'latin1').toString('utf8'));
  return refs;
}

export function missingBaggages({ dir, read }, candidates) {
  const have = new Set(dir.map((e) => e.name.toLowerCase()));
  const added = [];
  for (const app of dir.filter((e) => APP_FILE.test(e.name))) {
    const m = APP_FILE.exec(app.name)[1];
    const bg = dir.find((e) => e.name === `${m}/Baggages.xml`);
    if (!bg) continue;
    const bgText = decodeText(read(bg));
    const paths = baggagePathsOf(m, bgText);
    const refIdx = baggageRefIndexOf(bgText);
    const known = new Set([...paths.values()].map((p) => p.toLowerCase()));
    const byPath = new Map();
    for (const c of candidates) {
      if (!c.name.startsWith(`${m}/`)) continue;
      const r = recoverZipName(c.name, (p) => known.has(p.toLowerCase()));
      if (r && known.has(r.name.toLowerCase())) byPath.set(r.name.toLowerCase(), { ...c, zipName: r.name, cp437: r.cp437 });
    }
    if (![...byPath.keys()].some((k) => !have.has(k))) continue;
    for (const ref of baggageRefs(read(app))) {
      const k = paths.get(resolveBaggageRef(ref, m, (i) => paths.has(i), refIdx))?.toLowerCase();
      const c = k && !have.has(k) ? byPath.get(k) : null;
      if (!c) continue;
      const data = c.read();
      if (!data || (c.sha256 && crypto.createHash('sha256').update(data).digest('hex') !== c.sha256)) continue;
      added.push({ name: c.zipName, from: c.name, data, ...(c.cp437 && { cp437: true }) });
      have.add(k);
    }
  }
  return added;
}
