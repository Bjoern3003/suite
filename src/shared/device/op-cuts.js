
export const MAX_OPS = 20;
export const MAX_REFS = 4000;

const has = (o, k) => Object.hasOwn(o, k);
const same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);

export function backDelta(after, before) {
  const out = {};
  for (const [r, v] of Object.entries(before)) if (after[r] !== v) out[r] = v;
  for (const r of Object.keys(after)) if (!has(before, r)) out[r] = null;
  return out;
}

export function cutOp(st, op, values) {
  (st.histCuts ??= []).push({ op, values });
  op.dirty = false;
}

export const isWaiting = (st, op) => !!st.histCuts?.some((c) => c.op === op && !c.sent);
export function lateValues(st, op, before, after) {
  const i = st.histCuts?.findIndex((c) => c.op === op && !c.sent) ?? -1;
  if (i < 0) return;
  const back = backDelta(after, before);
  for (const c of st.histCuts.slice(i)) for (const r of Object.keys(back)) { if (has(after, r)) c.values[r] = after[r]; else delete c.values[r]; }
}

export function takeOps(st, values, { all = false } = {}) {
  const cuts = st.histCuts ?? [];
  const run = st.histOp;
  if (run?.dirty || (run && cuts.length && !same(cuts.at(-1).values, values))) { (st.histCuts ??= []).push({ op: run, values }); run.dirty = false; }
  const open = st.histCuts ?? [];
  const list = open.filter((c, i) => open[i + 1]?.op !== c.op);
  const later = [];
  let refs = 0;
  let n = 1;
  let whole = false;
  for (; n < list.length; n++) {
    const before = backDelta(n === list.length - 1 ? values : list[n].values, list[n - 1].values);
    const size = Object.keys(before).length;
    if (later.length + 2 > MAX_OPS || refs + size > MAX_REFS) { if (!all) break; whole = true; }
    refs += size;
    if (size) later.push({ op: list[n].op, before });
  }
  const more = n < list.length;
  const parts = more ? open.slice(0, open.indexOf(list[n - 1]) + 1) : [...open];
  for (const c of parts) c.sent = true;
  return { parts, op: list[0]?.op, later, values: more ? list[n - 1].values : values, more, whole };
}

export function opsSaved(st, parts) {
  if (parts.length && st.histCuts) st.histCuts = st.histCuts.filter((c) => !parts.includes(c));
}

export function opsFailed(st, parts) {
  for (const c of parts) c.sent = false;
  const last = parts.at(-1);
  if (!last || st.histOp !== last.op || !st.histCuts) return;
  st.histCuts = st.histCuts.filter((c) => c !== last);
  st.histOp.dirty = true;
}

export function opsClaimed(st, parts, values, changed) {
  opsSaved(st, parts);
  if (st.histCuts) st.histCuts = st.histCuts.filter((c, i) => i > 0 || !same(c.values, values));
  if (st.histOp && st.histOp === parts.at(-1)?.op) st.histOp.dirty = changed;
}

export function dropOps(st) {
  st.histCuts = null;
  if (st.histOp) st.histOp.dirty = false;
}
