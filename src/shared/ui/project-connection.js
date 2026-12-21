export function wireProjectConnection({ host, ctx, createConnectionSelect, projectApi, onError = null, onManage = null, onAddress = null, usbContext = null }) {
  const shownProject = () => ctx.shownProjectId?.() ?? null;
  let shownFor = null;
  let select = null;
  const known = new Map();
  const sync = () => {
    const prj = shownProject();
    host.hidden = !prj;
    const open = ctx.monitorProjects?.();
    if (open) { const ids = new Set(open.map((o) => o.id)); for (const id of [...known.keys()]) if (!ids.has(id)) known.delete(id); }
    if (prj !== shownFor) {
      shownFor = prj;
      select?.reset?.();
      if (prj) { select?.show?.(known.get(prj) ?? { automatic: true }); select?.refresh?.(); }
    }
  };
  select = createConnectionSelect(host, {
    separator: false,
    api: {
      state: async () => { sync(); const prj = shownProject(); if (!prj) throw new Error('no project'); const s = await projectApi.get(prj); known.set(prj, s); if (prj !== shownProject()) throw new Error('other project'); return s; },
      setActive: (key) => { const prj = shownProject(); if (!prj) throw new Error('no project'); return projectApi.set(prj, key); },
    },
    onError, onManage, onAddress, usbContext,
  });
  ctx.syncConnectionSelect = sync;
  addEventListener('hashchange', () => setTimeout(sync, 0));
  sync();
  return { select, sync };
}
