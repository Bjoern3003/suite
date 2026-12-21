
export const COUNT_OFFSET = 0xfffffffe;

export function parsePropertySegId(id) {
  const m = /^prop:(?:t(\d+)(?:\.(\d+))?|i(\d+))\/(\d+)$/.exec(String(id ?? ''));
  if (!m) return null;
  const object = m[3] !== undefined ? { index: Number(m[3]) } : { type: Number(m[1]), occurrence: Number(m[2] ?? 0) };
  return { object, pid: Number(m[4]) };
}

export function sameObject(a, b) {
  if (!a || !b) return false;
  if (a.index !== undefined || b.index !== undefined) return a.index !== undefined && a.index === b.index;
  return a.type === b.type && (a.occurrence ?? 0) === (b.occurrence ?? 0);
}

export function objectOfStep(s) {
  const o = s?.object;
  if (o?.index !== undefined) return { index: o.index };
  if (o?.type !== undefined) return { type: o.type, occurrence: o.occurrence ?? 0 };
  if (s?.ObjIdx !== undefined) return { index: s.ObjIdx };
  if (s?.ObjType !== undefined) return { type: s.ObjType, occurrence: s.Occurrence ?? 0 };
  return null;
}

export function propertyLocation(s, elementSize) {
  const se = s.StartElement ?? 1;
  const count = s.Count ?? 1;
  const start = se === 0 ? COUNT_OFFSET : se === 1 ? 0 : elementSize ? (se - 1) * elementSize : null;
  const size = se === 0 ? 2 : elementSize ? count * elementSize : null;
  return { object: objectOfStep(s), pid: s.PropId, start, size };
}

export function findPropertySegment(segments, loc) {
  if (!loc || loc.start === null || loc.start === undefined) return null;
  let hit = null;
  for (const seg of segments ?? []) {
    if (!seg?.bytes || seg.pid !== loc.pid || !sameObject(seg.object, loc.object)) continue;
    const end = seg.start + seg.bytes.length;
    if (seg.start === loc.start || (seg.start < loc.start && loc.start < end)) hit = seg;
  }
  return hit;
}

export function inlineForSize(inline, size) {
  if (!inline) return null;
  if (size === null || size === undefined) return inline;
  return inline.length >= size ? inline.subarray(0, size) : null;
}

export function propertyData({ inline = null, loc, segment = null }) {
  if (!segment) return inline ? { data: inline, mask: null, n: 0, fromImage: false } : null;
  const off = loc.start - segment.start;
  const avail = segment.bytes.length - off;
  const size = loc.size ?? (inline ? inline.length : avail);
  const n = Math.max(0, Math.min(size, avail));
  const img = segment.bytes.subarray(off, off + n);
  const mask = segment.mask ? Uint8Array.from({ length: n }, (_, i) => segment.mask[off + i] ?? 0) : null;
  if (!inline) return { data: Uint8Array.from(img), mask, n, fromImage: true };
  const data = Uint8Array.from(inline);
  for (let i = 0; i < Math.min(n, data.length); i++) data[i] = mask ? (data[i] & ~mask[i] & 0xff) | (img[i] & mask[i]) : img[i];
  return { data, mask: null, n, fromImage: true };
}

export function mergeLoadedProperty(segment, { object, pid, start, bytes }) {
  const off = segment ? start - segment.start : -1;
  if (!segment || off < 0 || off > segment.bytes.length) return { object, pid, start, bytes: Uint8Array.from(bytes), mask: new Uint8Array(bytes.length).fill(0xff), loaded: true };
  const len = segment.bytes.length;
  const out = Uint8Array.from(segment.bytes);
  const mask = new Uint8Array(len);
  if (segment.mask) mask.set(segment.mask.subarray(0, Math.min(segment.mask.length, len)));
  for (let i = 0; i < Math.min(bytes.length, len - off); i++) {
    const k = off + i;
    out[k] = (out[k] & mask[k]) | (bytes[i] & ~mask[k] & 0xff);
    mask[k] = 0xff;
  }
  return { object: segment.object, pid: segment.pid, start: segment.start, bytes: out, mask, loaded: true };
}

export function loadImageRange(segment, loc, granularity = 1) {
  if (!segment) return { start: loc.start, size: loc.size };
  const segLen = segment.bytes.length;
  const l0 = loc.start - segment.start;
  let size = Math.max(0, Math.min(loc.size, segment.start + segLen - loc.start));
  const mask = segment.mask ?? new Uint8Array(segLen);
  let offs = l0;
  while (offs < Math.min(segLen, l0 + size) && mask[offs] === 0xff) { offs++; size--; }
  while (size !== 0 && mask[offs + size - 1] === 0xff) size--;
  if (granularity > 1) {
    offs = granularity * Math.floor(offs / granularity);
    size = granularity * Math.ceil(size / granularity);
  }
  if (size === 0) return null;
  return { start: loc.start + (offs - l0), size };
}

export function propertySegmentsOf(segments, elementSizeOf = () => 0) {
  const out = [];
  for (const s of segments ?? []) {
    const id = parsePropertySegId(s?.id);
    if (!id || !s.bytes) continue;
    let bytes = s.bytes;
    let mask = s.mask ?? (s.bitsUsed ? Uint8Array.from(s.bitsUsed, (b) => (b ? 0xff : 0)) : null);
    const size = elementSizeOf(id.object, id.pid) || 0;
    const params = (s.entries ?? []).filter((e) => e.written && e.size > 0 && Number.isInteger(e.bit)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    if (params.length) {
      let end = 0;
      for (const p of params) {
        const from = p.bit >> 3;
        const to = from + Math.ceil(((p.bit & 7) + p.size) / 8);
        if (to <= end) continue;
        end = Math.max(end, from !== 0 && size > 1 ? Math.ceil(to / size) * size : to);
      }
      if (end > bytes.length) {
        const b = new Uint8Array(end); b.set(bytes);
        const m = new Uint8Array(end); m.set(mask ?? new Uint8Array(bytes.length).fill(0xff));
        bytes = b; mask = m;
      }
    }
    out.push({ ...id, start: 0, bytes, mask });
    if (size && (s.entries ?? []).some((e) => e.written && e.type?.kind === 'raw')) {
      const elements = Math.floor(bytes.length / size);
      out.push({ ...id, start: COUNT_OFFSET, bytes: Uint8Array.of((elements >> 8) & 0xff, elements & 0xff), mask: null });
    }
  }
  return out;
}

export function propertyWriteData(data, mask, elementSize, count = null) {
  if (!elementSize || !data) return { data, mask: null, count: null, mode: 'write' };
  const asked = count ?? Math.ceil(data.length / elementSize);
  let d = data;
  let m = mask;
  if (d.length % elementSize) {
    const len = d.length + elementSize - (d.length % elementSize);
    const pd = new Uint8Array(len); pd.set(d);
    const pm = new Uint8Array(len); pm.set(m ?? new Uint8Array(d.length).fill(0xff));
    d = pd; m = pm;
  }
  const n = d.length < elementSize * asked ? d.length / elementSize : asked;
  const mode = !m || m.every((b) => b === 0xff) ? 'write' : m.every((b) => b === 0) ? 'none' : 'rmw';
  return { data: d, mask: mode === 'write' ? null : m, count: n, mode };
}
