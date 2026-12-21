const MAX = 300;

export function createTableMarks() {
  const store = new Map();
  let seq = 0;
  let source = null;
  const remember = (marks) => {
    if (!marks || !Array.isArray(marks.ids) || marks.ids.length < 2) return undefined;
    const key = `m${++seq}`;
    store.set(key, { ...marks, ids: [...marks.ids] });
    if (store.size > MAX) store.delete(store.keys().next().value);
    return key;
  };
  const recall = (key) => (typeof key === 'string' ? store.get(key) ?? null : null);
  const setSource = (fn) => { source = fn; return () => { if (source === fn) source = null; }; };
  const capture = () => { try { return source?.() ?? null; } catch { return null; } };
  const withMarks = (jump, marks = capture()) => {
    if (!jump || typeof jump !== 'object' || jump.marks) return jump;
    const key = remember(marks);
    return key ? { ...jump, marks: key } : jump;
  };
  return { remember, recall, setSource, capture, withMarks };
}

export function withTableMarks(api, marks) {
  if (typeof api?.op !== 'function') return api;
  const wrapped = Object.create(api);
  wrapped.op = (info, fn) => {
    const sel = marks.capture();
    const make = () => {
      const i = typeof info === 'function' ? info() : info;
      return i?.jump ? { ...i, jump: marks.withMarks(i.jump, sel) } : i;
    };
    return api.op(make, fn);
  };
  return wrapped;
}
