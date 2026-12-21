import { N_ } from './i18n.js';

export const BACKBONE_MEDIA = Object.freeze(['IP', 'TP']);
export const AREA_MEDIA = Object.freeze(['TP', 'RF', 'IP']);
export const SEGMENT_MEDIA = Object.freeze(['TP', 'RF']);
const LINE_MEDIA = Object.freeze(['TP', 'RF']);
const LINE_MEDIA_IP = Object.freeze(['TP', 'IP', 'RF']);

const up = (m) => String(m ?? 'TP').toUpperCase();
export const mediumOf = (el) => el?.mediumRaw ?? el?.medium;
export const hasChildren = (el) => !!(el?.lines?.length || el?.segments?.length);

export function allowedChildMedia(parent, child) {
  const kind = parent?.kind;
  const m = up(parent?.medium);
  if (child === 'area') return kind === 'backbone' && BACKBONE_MEDIA.includes(m) ? [...AREA_MEDIA] : [];
  if (child === 'line') {
    if (kind !== 'area') return [];
    return m === 'TP' ? [...LINE_MEDIA] : m === 'IP' ? [...LINE_MEDIA_IP] : [];
  }
  if (child === 'segment') {
    if (kind === 'backbone') return BACKBONE_MEDIA.includes(m) ? [...SEGMENT_MEDIA] : [];
    return (kind === 'area' || kind === 'line') && m === 'TP' ? [...SEGMENT_MEDIA] : [];
  }
  return [];
}

export const canAddChild = (parent, child) => allowedChildMedia(parent, child).length > 0;

export function defaultChildMedium(parent, child) {
  const list = allowedChildMedia(parent, child);
  return list.includes('TP') ? 'TP' : (list[0] ?? null);
}

export function mediaOptionsFor(kind, parent, current, { withChildren = false } = {}) {
  const cur = up(current);
  let list = kind === 'backbone' ? [...BACKBONE_MEDIA] : kind === 'area' ? [...AREA_MEDIA] : allowedChildMedia(parent, kind);
  if (kind === 'segment' && !list.length) list = [...SEGMENT_MEDIA];
  if (kind === 'line') list = up(parent?.medium) === 'RF' ? ['RF'] : up(parent?.medium) === 'IP' ? [...LINE_MEDIA_IP] : [...LINE_MEDIA];
  if (withChildren && cur !== 'RF') list = list.filter((m) => m !== 'RF');
  if (current && !list.includes(cur)) list = list.length && ['PL', 'IOT', 'PL110'].includes(cur) ? [cur] : [...list, cur];
  return list;
}

export function parentOfLine(topology, line) {
  const [b, l] = String(line).split('.').map(Number);
  const area = topology?.areas?.find((a) => a.address === b);
  if (!area) return null;
  if (l === 0) return { kind: b === 0 ? 'backbone' : 'area', medium: mediumOf(area) };
  const ln = area.lines?.find((x) => x.address === l);
  return ln ? { kind: 'line', medium: mediumOf(ln) } : null;
}

export const MEDIUM_NOT_ALLOWED = N_('Das Medium {medium} ist dort nicht erlaubt (erlaubt: {allowed}).');
export const RF_HAS_CHILDREN = N_('Unter RF lässt sich nichts anlegen – erst Linien bzw. Segmente entfernen.');
export const CHILD_NOT_ALLOWED = N_('Hier können keine {child} angelegt werden.');
export const CHILD_LABELS = { area: N_('Bereiche'), line: N_('Linien'), segment: N_('Segmente') };

const SUPPORTED_MT = new Set(['MT-0', 'MT-2', 'MT-5']);
const MT_NAMES = { 'MT-1': 'PL110', 'MT-6': 'IoT' };
export const unsupportedMediumName = (id) => (id && !SUPPORTED_MT.has(id) ? (id === 'MT-1' ? 'PL' : MT_NAMES[id] ?? id) : null);
export const UNSUPPORTED_MEDIUM = N_('Projekte mit IoT- oder Powerline-Linien werden noch nicht unterstützt (betroffen: {lines}).');

export function unsupportedMedia(installations) {
  const out = [];
  const check = (id, line, segment) => {
    if (id && !SUPPORTED_MT.has(id)) out.push({ line, ...(segment != null && { segment }), medium: MT_NAMES[id] ?? id });
  };
  for (const inst of installations ?? []) {
    for (const area of inst.topology?.areas ?? []) {
      for (const ln of area.lines ?? []) {
        const addr = `${area.address}.${ln.address}`;
        check(ln.attrs?.MediumTypeRefId, addr, null);
        for (const sg of ln.segments ?? []) check(sg.mediumTypeRefId ?? sg.attrs?.MediumTypeRefId, addr, ln.segments.length > 1 || sg.number ? sg.number : null);
      }
    }
  }
  return out;
}

export const unsupportedMediaList = (list) => list.map((x) => `${x.line}${x.segment ? `/${x.segment}` : ''} (${x.medium})`).join(', ');
