const INPUT_EVENTS = ['wheel', 'pointerdown', 'keydown'];
const SLACK = 1;
export const WAIT_MS = 1500;

const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

export function readScroll(hosts) {
  const out = {};
  for (const [key, e] of Object.entries(hosts ?? {})) {
    if (!e) continue;
    const top = num(e.scrollTop);
    const left = num(e.scrollLeft);
    if (top || left) out[key] = { top, left };
  }
  return out;
}

const fits = (e, { top, left }) => e.scrollHeight - e.clientHeight >= top - SLACK && e.scrollWidth - e.clientWidth >= left - SLACK;

export function applyScroll(hosts, saved, { alive = () => true, wait = WAIT_MS } = {}) {
  const runs = new Map();
  const want = {};
  let timer = 0;

  for (const [key, e] of Object.entries(hosts ?? {})) {
    const s = saved?.[key];
    if (!e || !s) continue;
    const pos = { top: num(s.top), left: num(s.left) };
    if (!pos.top && !pos.left) continue;
    const set = () => { e.scrollTop = pos.top; e.scrollLeft = pos.left; };
    if (fits(e, pos)) { set(); continue; }
    if (typeof ResizeObserver !== 'function') continue;
    want[key] = pos;
    const ac = new AbortController();
    let child = e.firstElementChild;
    let mo = null;
    let ro = null;
    const stop = () => {
      if (!runs.has(key)) return;
      runs.delete(key);
      delete want[key];
      ro.disconnect();
      mo?.disconnect();
      ac.abort();
      if (!runs.size) clearTimeout(timer);
    };
    const finish = () => {
      if (!runs.has(key)) return;
      if (alive()) {
        e.scrollTop = Math.min(pos.top, num(e.scrollHeight - e.clientHeight));
        e.scrollLeft = Math.min(pos.left, num(e.scrollWidth - e.clientWidth));
      }
      stop();
    };
    ro = new ResizeObserver(() => { if (!runs.has(key)) return; if (!alive()) stop(); else if (fits(e, pos)) { set(); stop(); } });
    ro.observe(e);
    if (child) ro.observe(child);
    if (typeof MutationObserver === 'function') {
      mo = new MutationObserver(() => {
        const next = e.firstElementChild;
        if (next === child) return;
        if (child) ro.unobserve(child);
        child = next;
        if (child) ro.observe(child);
      });
      mo.observe(e, { childList: true });
    }
    runs.set(key, { stop, finish });
    for (const type of INPUT_EVENTS) e.addEventListener(type, stop, { signal: ac.signal, passive: true });
  }
  if (runs.size) timer = setTimeout(() => { for (const r of [...runs.values()]) r.finish(); }, wait);

  return {
    cancel() { for (const r of [...runs.values()]) r.stop(); clearTimeout(timer); },
    pending() { return structuredClone(want); },
  };
}

export const ownTabScroll = (x) => {
  if (!x || typeof x !== 'object') return null;
  if (!Object.hasOwn(x, 'tabScroll') || !x.tabScroll || typeof x.tabScroll !== 'object') x.tabScroll = {};
  return x.tabScroll;
};
export const tabScrollKey = (st, v) => `${st?.dev ?? ''}|${v?.tab === 'params' ? v.selected?.params ?? '' : ''}`;

const visible = (hosts) => Object.fromEntries(Object.entries(hosts ?? {}).filter(([, e]) => !!e && e.isConnected && !e.closest('[hidden]')));

export function createTabScroll({ memo, hosts }) {
  let cur = null;
  let run = null;
  function note() {
    if (!cur) return;
    const m = memo(cur.st);
    const h = visible(hosts());
    if (!m || !h.content) return;
    m[cur.tab] = { key: cur.key, ...readScroll(h), ...(run?.pending() ?? {}) };
  }
  function hold() {
    if (!cur) return;
    const m = memo(cur.st);
    const h = visible(hosts());
    if (!m || !h.content) return;
    const got = readScroll(h);
    if (!Object.keys(got).length) return;
    const prev = m[cur.tab]?.key === cur.key ? m[cur.tab] : {};
    m[cur.tab] = { ...prev, key: cur.key, ...got, ...(run?.pending() ?? {}) };
  }
  function cancel() { run?.cancel(); run = null; }
  function shown(st, tab, key, { restore = false } = {}) {
    const same = !!cur && cur.st === st && cur.tab === tab && cur.key === key;
    if (same && !restore) return;
    cancel();
    const at = { st, tab, key };
    cur = at;
    const s = restore ? memo(st)?.[tab] : null;
    if (s?.key === key) run = applyScroll(visible(hosts()), s, { alive: () => cur === at });
    note();
  }
  return { note, hold, shown, cancel };
}
