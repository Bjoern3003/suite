
export function createLiveOrder() {
  let sig = null;
  let ids = [];
  let keys = [];
  let done = 0;
  let low = 0;

  return {
    update({ sig: next, first, last, accept, keyOf, cmp, dir = 1, recheckLast = false }) {
      if (next !== sig || last < done) { sig = next; ids = []; keys = []; done = first - 1; low = first; }
      if (low < first) {
        const keepIds = [];
        const keepKeys = [];
        for (let i = 0; i < ids.length; i++) if (ids[i] >= first) { keepIds.push(ids[i]); keepKeys.push(keys[i]); }
        ids = keepIds;
        keys = keepKeys;
        low = first;
      }
      const before = (ka, ia, kb, ib) => (cmp(ka, kb) * dir || ia - ib) < 0;
      let from = done + 1;
      if (recheckLast && done >= first) {
        const k = ids.lastIndexOf(done);
        if (k >= 0) { ids.splice(k, 1); keys.splice(k, 1); }
        from = done;
      }
      const addIds = [];
      const addKeys = [];
      for (let id = Math.max(from, first); id <= last; id++) if (accept(id)) { addIds.push(id); addKeys.push(keyOf(id)); }
      done = last;
      if (addIds.length && addIds.length <= 8) {
        for (let k = 0; k < addIds.length; k++) {
          let lo = 0;
          let hi = ids.length;
          while (lo < hi) { const mid = (lo + hi) >> 1; if (before(keys[mid], ids[mid], addKeys[k], addIds[k])) lo = mid + 1; else hi = mid; }
          ids.splice(lo, 0, addIds[k]);
          keys.splice(lo, 0, addKeys[k]);
        }
      } else if (addIds.length) {
        const order = addIds.map((_, k) => k).sort((x, y) => (cmp(addKeys[x], addKeys[y]) * dir) || addIds[x] - addIds[y]);
        const outIds = new Array(ids.length + order.length);
        const outKeys = new Array(outIds.length);
        let a = 0;
        let b = 0;
        let o = 0;
        while (a < ids.length && b < order.length) {
          const k = order[b];
          if (before(addKeys[k], addIds[k], keys[a], ids[a])) { outIds[o] = addIds[k]; outKeys[o++] = addKeys[k]; b++; } else { outIds[o] = ids[a]; outKeys[o++] = keys[a]; a++; }
        }
        for (; a < ids.length; a++) { outIds[o] = ids[a]; outKeys[o++] = keys[a]; }
        for (; b < order.length; b++) { outIds[o] = addIds[order[b]]; outKeys[o++] = addKeys[order[b]]; }
        ids = outIds;
        keys = outKeys;
      }
      const list = ids;
      return { n: list.length, id: (i) => list[i] };
    },
  };
}
