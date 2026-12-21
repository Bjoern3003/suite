import { readJson } from './io.js';
import { late } from './ctx.js';
import { onDropMemory } from './derive.js';

export function createTemplateAhead(ctx) {
  const { aheadEpochs: epochs, aheadTurns: turns, cache } = ctx;
  const { templateAhead, readProjectShared, stateFile, boxOf, startLangOf, factsMissing } = late(ctx, 'templateAhead', 'readProjectShared', 'stateFile', 'boxOf', 'startLangOf', 'factsMissing');
  const holding = new Set();
  const ref = new WeakRef(epochs);
  onDropMemory((prj) => { const m = ref.deref(); if (m) m.set(prj, (m.get(prj) ?? 0) + 1); });

  function specsAhead(prj, specs) {
    const seen = new Set();
    let left = cache.maxBytes;
    let first = true;
    const room = (bytes) => { const ok = first || bytes <= left; if (ok) { first = false; left -= bytes; } return ok; };
    const out = [];
    let wait = false;
    for (const s of specs) {
      const k = `${s.pid}|${s.appId}|${s.lang ?? ''}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const r = templateAhead(prj, s.pid, s.appId, s.lang, { room });
      if (r && typeof r.then === 'function') wait = true;
      out.push(r);
    }
    return wait ? Promise.all(out) : null;
  }
  function storedLang(prj, dev) {
    try { const l = readJson(stateFile(prj, dev), boxOf(prj))?.lang; return typeof l === 'string' && l ? l : undefined; } catch { return undefined; }
  }
  function devicesAhead(prj, devs, { langs = [], facts = false } = {}) {
    let p;
    try { p = readProjectShared(prj); } catch { return null; }
    const ids = new Set((Array.isArray(devs) ? devs : [devs]).filter((x) => typeof x === 'string'));
    const specs = [];
    for (const d of p.devices ?? []) {
      if (!ids.has(d.id) || !d.pid || !d.appId) continue;
      if (facts) { try { if (!factsMissing(prj, d)) continue; } catch { continue; } }
      for (const lang of [undefined, storedLang(prj, d.id), ...langs]) specs.push({ pid: d.pid, appId: d.appId, lang });
    }
    return specs.length ? specsAhead(prj, specs) : null;
  }
  function appAhead(prj, pid, appId, { langs = [], uiLang } = {}) {
    if (typeof pid !== 'string' || typeof appId !== 'string') return null;
    let start;
    try { start = uiLang ? startLangOf(prj, pid, appId, uiLang) : undefined; } catch { start = undefined; }
    return specsAhead(prj, [undefined, start, ...langs].map((lang) => ({ pid, appId, lang })));
  }

  const settle = (x) => (x && typeof x.then === 'function' ? x.then((v) => v, () => null) : x);
  const tick = () => new Promise((r) => { setImmediate(r); });
  function aheadSlot(prj) {
    const entry = turns.get(prj) ?? { n: 0, tail: null };
    const before = entry.tail;
    let open;
    const gate = new Promise((r) => { open = r; });
    const mine = before ? before.then(() => gate) : gate;
    entry.n++;
    entry.tail = mine;
    turns.set(prj, entry);
    mine.then(() => { if (--entry.n === 0 && turns.get(prj) === entry) turns.delete(prj); });
    let freed = false;
    return { before, free: () => { if (!freed) { freed = true; open(); } } };
  }
  function aheadTurn(prj, wait, core, slot = null) {
    const s = slot ?? aheadSlot(prj);
    if (!s.before && !wait) { try { return core(false); } finally { s.free(); } }
    const out = Promise.all([s.before, settle(wait)]).then(async ([, got]) => {
      const held = { got };
      holding.add(held);
      try {
        if (got) await tick();
        return core(true);
      } finally { holding.delete(held); }
    });
    out.then(s.free, s.free);
    return out;
  }
  const aheadTail = (prj) => turns.get(prj)?.tail ?? null;

  return { devicesAhead, appAhead, templatesAhead: specsAhead, aheadSlot, aheadTurn, aheadTail };
}
