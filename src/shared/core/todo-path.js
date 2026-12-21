
import { walkGa, gaOf } from './group-addresses.js';
import { walk as walkSpaces } from './buildings.js';
import { deviceLabel } from './device-label.js';

const ART = { device: 'Area', comObject: 'Area', channel: 'Area', space: 'Sp', ga: 'GAs', gaRange: 'GRs' };
const SUB = { comObject: 'CI', channel: 'ChInst' };
const KINDS = Object.keys(ART);

export function parseObjectPath(path) {
  const raw = typeof path === 'string' ? path : '';
  const segments = raw === '' ? [] : raw.split('/');
  const unknown = { kind: 'unknown', id: segments.length ? segments[segments.length - 1] : '', segments, raw };
  const [projectId, is, installationId, art, first, sub, second, ...rest] = segments;
  if (segments.length < 5 || is !== 'Is' || !projectId || !installationId || segments.some((s) => s === '') || rest.length) return unknown;
  const base = { projectId, installationId, segments, raw };
  if (segments.length === 5) {
    if (art === 'Area' && first.includes('_DI-')) return { kind: 'device', id: first, deviceId: first, ...base };
    if (art === 'Sp') return { kind: 'space', id: first, ...base };
    if (art === 'GAs') return { kind: 'ga', id: first, ...base };
    if (art === 'GRs') return { kind: 'gaRange', id: first, ...base };
    return unknown;
  }
  if (segments.length === 7 && art === 'Area' && first.includes('_DI-')) {
    if (sub === 'CI') return { kind: 'comObject', id: second, deviceId: first, ...base };
    if (sub === 'ChInst') return { kind: 'channel', id: second, deviceId: first, ...base };
  }
  return unknown;
}

export function formatObjectPath(p) {
  if (!p || typeof p !== 'object') return null;
  if (p.kind === 'unknown') return typeof p.raw === 'string' ? p.raw : null;
  if (!KINDS.includes(p.kind) || !p.projectId || !p.installationId || !p.id) return null;
  const head = `${p.projectId}/Is/${p.installationId}/${ART[p.kind]}`;
  if (p.kind === 'comObject' || p.kind === 'channel') return p.deviceId ? `${head}/${p.deviceId}/${SUB[p.kind]}/${p.id}` : null;
  return `${head}/${p.id}`;
}

const findDevice = (project, etsId) => (project?.devices ?? []).find((d) => d?.ets?.id === etsId) ?? null;
const devLabel =(d) => deviceLabel({ address: d.address, line: d.parkedOn, name: d.name, description: d.description, product: d.product });

export function resolveObjectPath(parsed, project) {
  const p = typeof parsed === 'string' || parsed == null ? parseObjectPath(parsed) : parsed;
  const dead = { ok: false, kind: p.kind };
  if (p.kind === 'unknown' || p.kind === 'channel') return dead;
  if (p.kind === 'device' || p.kind === 'comObject') {
    const device = findDevice(project, p.deviceId);
    if (!device) return dead;
    if (p.kind === 'device') return { ok: true, kind: 'device', label: devLabel(device), target: { device } };
    if (p.kind === 'comObject') {
      const prefix = `${p.deviceId}_`;
      const ref = p.id.startsWith(prefix) ? p.id.slice(prefix.length) : p.id;
      return { ok: true, kind: 'comObject', label: `${devLabel(device)} – ${ref}`, target: { device, ref, comId: p.id } };
    }
  }
  if (p.kind === 'space') {
    let space = null;
    walkSpaces(project?.buildings, (s) => { if (!space && s?.ets?.id === p.id) space = s; });
    return space ? { ok: true, kind: 'space', label: space.name ?? '', target: { space } } : dead;
  }
  const want = p.kind === 'ga' ? ['ga'] : ['main', 'middle', 'range'];
  let hit = null;
  walkGa(project?.groupAddresses, (n, level) => { if (!hit && want.includes(level) && n?.ets?.id === p.id) hit = n; });
  if (!hit) return dead;
  const found = gaOf(project.groupAddresses, hit.id);
  const text = found?.text ?? '';
  return { ok: true, kind: p.kind, label: [text, hit.name].filter(Boolean).join(' '), target: { node: hit, level: found?.level, text } };
}

export function objectPathFor(project, ref) {
  const projectId = project?.imported?.kind === 'knxproj' ? project.imported.projectId : null;
  if (!projectId || !ref?.id) return null;
  const prefix = /^(.+?-\d+)_/.exec(ref.id)?.[1];
  const installationId = prefix && prefix.startsWith(`${projectId}-`) ? prefix : `${projectId}-0`;
  return formatObjectPath({ projectId, installationId, kind: ref.kind, id: ref.id, deviceId: ref.deviceId });
}
