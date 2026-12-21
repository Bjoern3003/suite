
export const RATIO_COUNT = 3;
export const RATIO_TOL = 1;

export function ratioSizes(total) {
  const t = Math.round(total);
  return [Math.round(t / 3), Math.floor(t / 2), Math.round((t * 2) / 3)];
}

export function ratioPointAt(size, total, tol = RATIO_TOL) {
  if (!(total > 0) || !(size > 0)) return -1;
  return ratioSizes(total).findIndex((s) => Math.abs(s - size) <= tol);
}

export function ratioOf(v) {
  if (!v || typeof v !== 'object') return null;
  const i = Math.round(v.i);
  if (!Number.isFinite(i) || i < 0 || i >= RATIO_COUNT) return null;
  return { i, dir: v.dir > 0 ? 1 : v.dir < 0 ? -1 : 0 };
}

export function ratioNext(size, total, state = null) {
  const sizes = ratioSizes(total);
  const at = ratioPointAt(size, total);
  if (at >= 0) {
    let dir = state && state.i === at && state.dir ? state.dir : (at === RATIO_COUNT - 1 ? -1 : 1);
    if (at + dir < 0 || at + dir >= RATIO_COUNT) dir = -dir;
    return { i: at + dir, dir, size: sizes[at + dir] };
  }
  if (size < sizes[0]) return { i: 0, dir: 1, size: sizes[0] };
  if (size < sizes[1]) return { i: 1, dir: 1, size: sizes[1] };
  if (size < sizes[2]) return { i: 1, dir: -1, size: sizes[1] };
  return { i: 2, dir: -1, size: sizes[2] };
}
