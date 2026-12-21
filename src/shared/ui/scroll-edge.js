export function scrollDir(y, v, edge) {
  const up = (v.top + edge - y) / edge;
  const down = (y - (v.bottom - edge)) / edge;
  if (up > 0) return -Math.min(1, up);
  return down > 0 ? Math.min(1, down) : 0;
}
export const DRAG_EDGE = 36;
export const DRAG_STEP = 6;
export const dragStep = (y, v) => { const d = scrollDir(y, v, DRAG_EDGE); return d ? Math.sign(d) * Math.ceil(Math.abs(d) * DRAG_STEP) : 0; };
