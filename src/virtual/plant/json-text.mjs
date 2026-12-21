const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function flat(v) {
  if (Array.isArray(v)) return v.length ? `[${v.map(flat).join(', ')}]` : '[]';
  if (isObj(v)) { const k = Object.keys(v); return k.length ? `{ ${k.map((x) => `${JSON.stringify(x)}: ${flat(v[x])}`).join(', ')} }` : '{}'; }
  return JSON.stringify(v);
}

export function jsonText(value, { width = 140 } = {}) {
  const out = (v, indent, root) => {
    const pad = '  '.repeat(indent);
    const complex = (x) => x !== null && typeof x === 'object';
    const manyRows = Array.isArray(v) && v.length > 1 && v.some(complex);
    const one = flat(v);
    if (!complex(v)) return one;
    if (!root && !manyRows && pad.length + one.length <= width) return one;
    const inner = `${pad}  `;
    if (Array.isArray(v)) return v.length ? `[\n${v.map((x) => `${inner}${out(x, indent + 1, false)}`).join(',\n')}\n${pad}]` : '[]';
    const keys = Object.keys(v);
    return keys.length ? `{\n${keys.map((k) => `${inner}${JSON.stringify(k)}: ${out(v[k], indent + 1, false)}`).join(',\n')}\n${pad}}` : '{}';
  };
  return `${out(value, 0, true)}\n`;
}
