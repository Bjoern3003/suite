
export const REVEAL_ACTION = 'ext-reveal:';
export const isRevealAction = (action) => typeof action === 'string' && action.startsWith(REVEAL_ACTION) && action.length > REVEAL_ACTION.length;
const hostOf = (ctx) => ctx?.memo?.extensions?.host ?? null;

export function revealMenuItems(ctx, st, area, place) {
  const host = hostOf(ctx);
  if (!host?.revealItems || !st?.prj) return [];
  let list;
  try { list = host.revealItems(st, area, place); } catch { return []; }
  return (Array.isArray(list) ? list : []).map((x) => ({ action: `${REVEAL_ACTION}${x.id}`, icon: x.icon ?? undefined, label: x.label, disabled: !!x.blocked, title: x.blocked || undefined }));
}

export function runReveal(ctx, st, area, action, place) {
  const host = hostOf(ctx);
  if (!isRevealAction(action) || !host?.reveal) return false;
  try { return host.reveal(st, area, action.slice(REVEAL_ACTION.length), place) === true; } catch { return false; }
}

export function planReveal(ctx, st, area, action, place, still = null) {
  const host = hostOf(ctx);
  if (!isRevealAction(action) || !host?.revealPlan) return false;
  try { return host.revealPlan(st, area, action.slice(REVEAL_ACTION.length), place, still) === true; } catch { return false; }
}
export function settleReveal(ctx, st, area, mine) {
  try { hostOf(ctx)?.revealSettle?.(st, area, mine); } catch { }
}
