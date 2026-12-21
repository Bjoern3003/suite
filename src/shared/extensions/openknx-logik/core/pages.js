
const f = (c) => `LOG_f${c}`;
const padded = (c) => `LOG_f${String(c).padStart(2, '0')}Logic`;

export function pageNamesFor(row, c, { timer = false } = {}) {
  const head = timer ? [`${f(c)}Timer`, `${f(c)}Logic`, padded(c)] : [`${f(c)}Logic`, `${f(c)}Timer`, padded(c)];
  switch (row) {
    case 'E1': case 'E2': { const k = row.slice(1); return [`${f(c)}ExtInput${k}`, `${f(c)}ExtInput${k}Delta`, ...head]; }
    case 'I1': return [`${f(c)}IntInput3`, `${f(c)}IntInput`, `${f(c)}IntInput2`, ...head];
    case 'I2': return [`${f(c)}IntInput4`, `${f(c)}IntInput`, `${f(c)}IntInput2`, ...head];
    case 'steps': return [`${f(c)}Processing`, `${f(c)}Output`, ...head];
    case 'O': return [`${f(c)}Output`, ...head];
    default: return head;
  }
}
