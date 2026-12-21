import { t, uiLang } from '../../shared/ui/i18n.js';
import { normalizeDpt } from '../../shared/core/dpt-spec.js';
import { monitorNames } from '../core/group-monitor.js';
import { stepName, stepReason, readText, resultInfo } from './testsuite-text.js';

export function createNamesSource(ctx) {
  const entries = new Map();
  let alive = true;
  const offReady = ctx.onProjectReady?.((id) => { if (!alive) return; for (const [k, e] of entries) if (!id || k === id) e.refresh(); });

  function make(prj) {
    const subs = new Set();
    let names = monitorNames(null);
    let model = null;
    let dpts = null;
    let ready = false;
    let loading = false;
    let asking = false;
    const notify = () => { for (const fn of [...subs]) fn(); };
    const apply = (project) => { names = monitorNames(project, t); ready = true; notify(); };
    async function fetchOnce() {
      if (loading || !prj || ctx.projectPending?.(prj)) return;
      loading = true;
      try {
        const [project, list] = await Promise.all([ctx.config.api.projects.get(prj), ctx.config.api.projects.dpts(prj).catch(() => null)]);
        if (!alive) return;
        dpts = list;
        apply(project);
      } catch { } finally { loading = false; }
    }
    const e = {
      get ready() { return ready; },
      get style() { return names.style ?? 'ThreeLevel'; },
      get gas() { return names.gas; },
      get dpts() { return dpts; },
      refresh() {
        const m = prj ? ctx.projectModel?.(prj) ?? null : null;
        if (m) { if (m !== model) { model = m; apply(m); } if (!dpts && !asking && !loading) { asking = true; ctx.config.api.projects.dpts(prj).then((l) => { dpts = l; notify(); }).catch(() => {}).finally(() => { asking = false; }); } return; }
        if (!ready) fetchOnce();
      },
      subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
      dptOf: (ga) => normalizeDpt(names.gas.get(ga)?.dpt) || '',
      has: (ga) => names.gas.has(ga),
      valuesOf: (dpt) => (dpts ?? []).find((d) => d.id === dpt)?.values ?? null,
      stepCtx: () => ({ t, lang: uiLang(), gaStyle: e.style, gaName: (ga) => names.gas.get(ga)?.name || null, dpts }),
      nameOf: (step) => stepName(step, e.stepCtx()),
      reasonOf: (step, reason) => stepReason(step, reason, e.stepCtx()),
      readOf: (step, value) => readText(value, e.dptOf(step.ga), e.stepCtx()),
      infoOf: (step, result) => resultInfo(step, result, e.stepCtx()),
    };
    e.refresh();
    return e;
  }

  return {
    of(prj) {
      if (!entries.has(prj)) entries.set(prj, make(prj));
      return entries.get(prj);
    },
    destroy() { alive = false; offReady?.(); entries.clear(); },
  };
}
