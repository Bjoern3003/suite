
const ELLIPSIS = '…';

const isShrinkable = (c) => c.shrink === 'end' || c.shrink === 'middle';
const needOf = (c) => (isShrinkable(c) ? Math.max(c.natural || 0, c.min || 0) : c.natural || 0);
const growOf = (c) => (Number.isFinite(c.grow) && c.grow > 0 ? c.grow : 0);

function distribute(items, amount) {
  const share = new Map(items.map((i) => [i.key, 0]));
  let rest = amount;
  let open = items.filter((i) => i.cap > 0);
  while (rest > 1e-9 && open.length) {
    let weights = open.map((i) => i.weight);
    let total = weights.reduce((a, b) => a + b, 0);
    if (total <= 0) {
      weights = open.map(() => 1);
      total = open.length;
    }
    const capped = open.filter((i, n) => (rest * weights[n]) / total >= i.cap - 1e-9);
    if (!capped.length) {
      open.forEach((i, n) => share.set(i.key, share.get(i.key) + (rest * weights[n]) / total));
      rest = 0;
      break;
    }
    for (const i of capped) {
      share.set(i.key, share.get(i.key) + i.cap);
      rest -= i.cap;
    }
    open = open.filter((i) => !capped.includes(i));
  }
  return share;
}

export function fitColumns({ avail, cols }) {
  const list = (cols || []).map((c, index) => ({ min: 0, grow: 1, optional: null, shrink: null, ...c, index }));
  const room = Math.max(0, Math.floor(Number.isFinite(avail) ? avail : 0));
  const drop = [];
  const dropped = new Set();
  const sumNeed = () => list.reduce((s, c) => (dropped.has(c.key) ? s : s + needOf(c)), 0);

  const optionals = list
    .filter((c) => c.optional !== null && c.optional !== undefined && Number.isFinite(c.optional))
    .sort((a, b) => a.optional - b.optional || b.index - a.index);
  for (const c of optionals) {
    if (sumNeed() <= room) break;
    if (list.length - dropped.size <= 1) break;
    dropped.add(c.key);
    drop.push(c.key);
  }

  const kept = list.filter((c) => !dropped.has(c.key));
  const shrinkables = kept.filter(isShrinkable);
  const widths = {};
  for (const c of kept) widths[c.key] = Math.floor(needOf(c));
  const need = sumNeed();
  const growers = kept.filter((c) => !c.fixed);
  if (need <= room && growers.length) {
    const spare = room - kept.reduce((s, c) => s + widths[c.key], 0);
    const each = Math.floor(spare / growers.length);
    const extra = spare - each * growers.length;
    growers.forEach((c, n) => { widths[c.key] += each + (n >= growers.length - extra ? 1 : 0); });
    return { drop, widths, overflow: false };
  }
  if (!shrinkables.length) return { drop, widths, overflow: need > room };

  const fixed = kept.filter((c) => !isShrinkable(c)).reduce((s, c) => s + Math.floor(needOf(c)), 0);
  const minSum = shrinkables.reduce((s, c) => s + Math.floor(c.min || 0), 0);
  if (fixed + minSum > room) {
    for (const c of shrinkables) widths[c.key] = Math.floor(c.min || 0);
    return { drop, widths, overflow: true };
  }

  const exact = new Map();
  if (need > room) {
    const share = distribute(shrinkables.map((c) => ({ key: c.key, weight: growOf(c), cap: needOf(c) - (c.min || 0) })), need - room);
    for (const c of shrinkables) exact.set(c.key, needOf(c) - share.get(c.key));
  } else {
    const share = distribute(shrinkables.map((c) => ({ key: c.key, weight: growOf(c), cap: Infinity })), room - need);
    for (const c of shrinkables) exact.set(c.key, needOf(c) + share.get(c.key));
  }
  for (const c of shrinkables) widths[c.key] = Math.floor(exact.get(c.key));
  const used = Object.values(widths).reduce((s, w) => s + w, 0);
  const last = shrinkables[shrinkables.length - 1];
  if (room > used) widths[last.key] += room - used;
  return { drop, widths, overflow: false };
}

export function truncateText(text, maxPx, measure, where = 'end') {
  if (!text) return '';
  if (measure(text) <= maxPx) return text;
  const chars = Array.from(text);
  const build = (n) => {
    if (where === 'middle') {
      const head = Math.ceil(n / 2);
      const tail = n - head;
      return chars.slice(0, head).join('') + ELLIPSIS + (tail ? chars.slice(chars.length - tail).join('') : '');
    }
    return chars.slice(0, n).join('') + ELLIPSIS;
  };
  if (measure(build(0)) > maxPx) return ELLIPSIS;
  let lo = 0;
  let hi = chars.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(build(mid)) <= maxPx) lo = mid;
    else hi = mid - 1;
  }
  return build(lo);
}
