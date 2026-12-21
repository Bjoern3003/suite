import { telegramInfo } from '../core/group-monitor.js';
import { dptById } from '../../shared/core/group-addresses.js';

export function createLastValues({ api, lang }) {
  const cache = new Map();
  let wish;
  let sent;
  let flying = false;
  const gens = new Map();
  const gen = (prj) => gens.get(prj) ?? 0;
  const listeners = new Set();
  const emit = (prj, keys) => { for (const fn of [...listeners]) { try { fn(prj, keys); } catch (e) { console.error(e); } } };

  function send() {
    if (!api.diagnostics?.setProject) return Promise.resolve();
    const want = wish;
    flying = true;
    return Promise.resolve(api.diagnostics.setProject(want)).then(() => { sent = want; }, () => { sent = undefined; })
      .finally(() => { flying = false; });
  }

  return {
    entry: (prj, ga) => cache.get(prj)?.values.get(String(ga)),
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    text(prj, ga, dpt, dpts = null) {
      const e = cache.get(prj)?.values.get(String(ga));
      if (!e) return '';
      const values = dpt ? dptById(dpts, dpt)?.values ?? null : null;
      return telegramInfo({ service: e.service, data: e.data }, dpt || null, values, lang());
    },
    async sync(prj) {
      if (!prj) return false;
      const have = cache.get(prj);
      const g = gen(prj);
      let r;
      try { r = await api.projects.lastValues(prj, have ? have.rev : null, have ? have.epoch : null, true);
 } catch { return false; }
      if (!r || g !== gen(prj)) return false;
      if (wish !== undefined && !flying && (r.selected ?? null) !== wish) send();
      if (have && r.rev === have.rev && r.epoch === have.epoch && !r.values) return false;
      const entries = Object.entries(r.values ?? {});
      if (r.full || !have) {
        const changed = entries.length > 0 || (have?.values.size ?? 0) > 0;
        const fresh = new Map(entries);
        const gone = [...(have?.values.keys() ?? [])].filter((ga) => !fresh.has(ga));
        cache.set(prj, { rev: r.rev, epoch: r.epoch, values: fresh });
        if (changed) emit(prj, [...entries.map(([ga]) => ga), ...gone]);
        return changed;
      }
      for (const [ga, e] of entries) have.values.set(ga, e);
      have.rev = r.rev;
      if (entries.length) emit(prj, entries.map(([ga]) => ga));
      return entries.length > 0;
    },
    async clear(prj) {
      if (!prj || !api.projects?.clearLastValues) return false;
      gens.set(prj, gen(prj) + 1);
      try { await api.projects.clearLastValues(prj); } finally { gens.set(prj, gen(prj) + 1); }
      const have = cache.get(prj);
      cache.delete(prj);
      const keys = [...(have?.values.keys() ?? [])];
      if (keys.length) emit(prj, keys);
      return keys.length > 0;
    },
    report(id) {
      const want = id || null;
      if (wish === want && (sent === want || flying)) return undefined;
      wish = want;
      return send();
    },
  };
}
