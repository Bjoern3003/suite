import { activeMemoryMask, invisibleMode } from '../../shared/core/memory.js';
export function attachParamOctets(image, model) {
  const typeOfPid = {};
  for (const p of Object.values(model.params ?? {})) typeOfPid[p.pid] ??= p.type;
  const bySeg = new Map((image.segments ?? []).map((s) => [s.id, s]));
  for (const s of image.segments ?? []) s.paramOctets = new Uint8Array(s.bytes?.length ?? 0);
  for (const [pid, mem] of Object.entries(model.memParams ?? {})) {
    const seg = bySeg.get(mem.seg);
    const size = model.types?.[typeOfPid[pid]]?.size ?? 0;
    if (!seg || !size) continue;
    for (let b = mem.bit >> 3; b <= (mem.bit + size - 1) >> 3 && b < seg.paramOctets.length; b++) seg.paramOctets[b] = 1;
  }
  return image;
}

export function attachActiveOctets(image, model, values) {
  const masks = activeMemoryMask(model, values);
  image.invisibleMode = invisibleMode(model, { download: true });
  for (const s of image.segments ?? []) {
    const m = masks.get(s.id);
    if (!m || !s.bytes) continue;
    s.activeOctets = Uint8Array.from({ length: s.bytes.length }, (_, i) => (m[i] || s.bitsUsed?.[i] ? 1 : 0));
    if (s.kind === 'RelativeSegment') s.staticOctets = staticOctetsOf(s);
  }
  return image;
}

export function staticOctetsOf(seg) {
  const n = seg.bytes?.length ?? 0;
  const out = new Uint8Array(n);
  if (seg.mask) { for (let i = 0; i < Math.min(n, seg.mask.length); i++) if (seg.mask[i]) out[i] = 1; }
  else if (seg.baseBytes) out.fill(1, 0, Math.min(n, seg.baseBytes));
  return out;
}

export function segmentKnownWhole(seg, { part = false, mode = 0 } = {}) {
  return Boolean(part) || mode === 1 || !seg?.paramOctets;
}
