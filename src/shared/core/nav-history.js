
export function createNavHistory({ limit = 50 } = {}) {
  const max = Number.isInteger(limit) && limit >= 1 ? limit : 50;
  let list = [];
  let pos = -1;

  const rj = (r) => JSON.stringify(r ?? null);
  const sameEntry = (a, b) => !!a && !!b && a.hash === b.hash && rj(a.region) === rj(b.region);
  const alike = (a, b) => sameEntry(a, b) || (!!a && !!b && a.hash === b.hash && (a.region == null || b.region == null));
  const take = (stay, gone) => { for (const k of ['region', 'place']) if (stay[k] == null && gone[k] != null) stay[k] = gone[k]; return stay; };

  return {
    record(hash, info = {}) {
      const cur = list[pos];
      const given = Object.fromEntries(Object.entries(info ?? {}).filter(([, v]) => v !== undefined));
      const sameRegion = given.region == null || cur?.region == null || rj(given.region) === rj(cur.region);
      if (cur && cur.hash === hash && sameRegion) { Object.assign(cur, given); return cur; }
      list = list.slice(0, pos + 1);
      const entry = { hash, ...given };
      list.push(entry);
      if (list.length > max) list = list.slice(list.length - max);
      pos = list.length - 1;
      return entry;
    },
    push(hash, info = {}) {
      const given = Object.fromEntries(Object.entries(info ?? {}).filter(([, v]) => v !== undefined));
      list = list.slice(0, pos + 1);
      const entry = { hash, ...given };
      list.push(entry);
      if (list.length > max) list = list.slice(list.length - max);
      pos = list.length - 1;
      return entry;
    },
    replace(hash, info = {}) {
      const given = Object.fromEntries(Object.entries(info ?? {}).filter(([, v]) => v !== undefined));
      if (!list[pos]) return this.record(hash, given);
      list = list.slice(0, pos + 1);
      list[pos] = { hash, ...given };
      if (pos > 0 && sameEntry(list[pos - 1], list[pos])) { list.splice(pos, 1); pos--; }
      return list[pos];
    },
    step(dir) {
      const to = pos + (dir < 0 ? -1 : 1);
      if (to < 0 || to >= list.length) return null;
      const from = list[pos];
      pos = to;
      const entry = list[pos];
      return { entry, from, focus: dir < 0 ? from?.focus : entry.focus };
    },
    canBack: () => pos > 0,
    canForward: () => pos >= 0 && pos < list.length - 1,
    current: () => list[pos] ?? null,
    mark(extra) {
      if (!list[pos]) return;
      Object.assign(list[pos], extra);
      if (extra?.hash !== undefined) {
        const cur = list[pos];
        if (alike(list[pos + 1], cur)) take(cur, list.splice(pos + 1, 1)[0]);
        if (pos > 0 && alike(list[pos - 1], cur)) { pos--; take(cur, list.splice(pos, 1)[0]); }
      }
    },
    removeWhere(pred) {
      if (!list.length) return;
      const keep = [];
      let newPos = -1;
      list.forEach((e, i) => {
        if (pred(e)) return;
        if (keep.length && sameEntry(keep[keep.length - 1], e)) { if (i <= pos) newPos = keep.length - 1; return; }
        keep.push(e);
        if (i <= pos) newPos = keep.length - 1;
      });
      list = keep;
      pos = list.length ? Math.max(newPos, 0) : -1;
    },
    rewrite(fn) {
      const same = list.map((e, i) => alike(list[i - 1], e));
      const cur = list[pos];
      for (const e of list) Object.assign(e, fn({ ...e }));
      const keep = [];
      list.forEach((e, i) => {
        const prev = keep.at(-1);
        if (same[i] || !alike(prev, e)) { keep.push(e); return; }
        keep[keep.length - 1] = e === cur ? take(e, prev) : take(prev, e);
      });
      list = keep;
      pos = list.indexOf(cur);
    },
    entries: () => list.map((e) => ({ ...e })),
  };
}
