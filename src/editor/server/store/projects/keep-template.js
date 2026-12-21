import { PID_RE } from './base.js';
import { heavyBusy, mainFits } from '../memory-budget.js';

export function createKeepTemplate(ctx) {
  const { cache } = ctx;
  const fits = (bytes) => bytes <= cache.maxBytes - cache.bytes && (ctx.preloadFits ?? mainFits)(bytes / 1048576);
  const tried = new Map();
  function keepTemplate(prj, device) {
    if (heavyBusy(ctx.heavyGate)) { cache.sweep(); return 0; }
    const { pid, appId } = device ?? {};
    if (typeof pid !== 'string' || !PID_RE.test(pid) || typeof appId !== 'string' || !appId) return 0;
    const base = `${prj}/${pid}#T${appId}/`;
    let n = 0;
    for (const key of cache.keys()) {
      if (!key.startsWith(base)) continue;
      const value = cache.peek(key);
      const model = value?.alias ? cache.peek(value.alias)?.model : value?.model;
      if (model && model.lang === model.defaultLanguage && cache.touch(key)) n++;
    }
    if (!n) preload(prj, pid, appId);
    return n;
  }
  function preload(prj, pid, appId) {
    const key = `${prj}/${pid}#T${appId}`;
    const now = cache.clock();
    if (now - (tried.get(key) ?? -Infinity) < cache.idleMs) return;
    try {
      const r = ctx.templateAhead?.(prj, pid, appId, undefined, { onlyIfFile: true, onlyIfIdle: true, room: fits });
      if (r && typeof r.then === 'function') {
        tried.set(key, now);
        if (tried.size > 64) for (const [k, t] of tried) if (now - t >= cache.idleMs) tried.delete(k);
        r.catch(() => {});
      }
    } catch { }
  }
  return { keepTemplate };
}
