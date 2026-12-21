
export function panelOf(ctx, st, area) {
  const d = st?.prj ? ctx.projectData?.(st.prj) : null;
  return d?.lower ? (area === 'split' ? d.lower : d) : null;
}

const sharedSize = (ctx, area) => { const v = Number(ctx.sharedHelpSize?.(area)); return Number.isFinite(v) && v > 0 ? Math.round(v) : 0; };
const sharedStart = (ctx, area) => ({
  help: ctx.P?.helpPane?.[area] !== false,
  hl: !!(area === 'split' ? ctx.highlightSplit : ctx.highlight),
  helpH: sharedSize(ctx, area),
});

export function toolsOf(ctx, panel, area) {
  if (!Object.hasOwn(panel, 'tools')) panel.tools = sharedStart(ctx, area ?? (panel.isLower ? 'split' : 'main'));
  return panel.tools;
}
export const switchesOf = (ctx, area, st = ctx.S) => { const p = panelOf(ctx, st, area); return p ? toolsOf(ctx, p, area) : null; };

export const helpOn = (ctx, area = 'main', st = ctx.S) => { const sw = switchesOf(ctx, area, st); return sw ? sw.help : !!ctx.P?.helpPane?.[area]; };
export const hlOn = (ctx, area = 'main', st = ctx.S) => { const sw = switchesOf(ctx, area, st); return sw ? sw.hl : !!(area === 'split' ? ctx.highlightSplit : ctx.highlight); };

export const toolsEntry = (ctx, panel) => { const t = toolsOf(ctx, panel); return { help: t.help, hl: t.hl, helpH: t.helpH }; };
export function applyToolsEntry(ctx, panel, e, area) {
  const start = sharedStart(ctx, area);
  panel.tools = {
    help: typeof e?.help === 'boolean' ? e.help : start.help,
    hl: typeof e?.hl === 'boolean' ? e.hl : start.hl,
    helpH: Number.isFinite(e?.helpH) && e.helpH >= 0 ? Math.round(e.helpH) : start.helpH,
  };
}
