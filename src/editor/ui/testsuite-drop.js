import { COM_DRAG_TYPE, gaDragIds, isComDrag, isGaDrag } from '../../shared/ui/topology-tree.js';

export const isSourceDrag = (dt) => !!dt && (isGaDrag(dt) || isComDrag(dt));

export function droppedGas(dt, { gas, model = null, prj = '' }) {
  const raw = new Map([...gas].map(([ga, x]) => [x.id, ga]));
  return [...new Set(droppedIds(dt, { raw, model, prj }).map((id) => raw.get(id)).filter((ga) => ga !== undefined))];
}

function droppedIds(dt, { raw, model, prj }) {
  if (isGaDrag(dt)) return gaDragIds(dt);
  let c = null;
  try { c = JSON.parse(dt?.getData(COM_DRAG_TYPE) || 'null'); } catch { c = null; }
  if (!c?.dev || (c.prj && c.prj !== prj)) return [];
  if (c.fromGa) return [c.fromGa];
  const links = model?.devices?.find((d) => d.id === c.dev)?.links ?? {};
  const coms = Array.isArray(c.coms) && c.coms.length ? c.coms.map((x) => x.com) : [c.com];
  return coms.map((com) => (links[com] ?? []).find((id) => raw.has(id))).filter(Boolean);
}
