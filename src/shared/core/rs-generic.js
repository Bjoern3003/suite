
export function galoisField(bits, poly) {
  const size = 1 << bits;
  const exp = new Uint16Array(size * 2);
  const log = new Uint16Array(size);
  let x = 1;
  for (let i = 0; i < size - 1; i++) {
    exp[i] = x;
    log[x] = i;
    x <<= 1;
    if (x & size) x ^= poly;
  }
  for (let i = size - 1; i < size * 2; i++) exp[i] = exp[i - (size - 1)];
  return { size, exp, log };
}

export function rsCorrectWords(words, eccLen, field, fcr = 1) {
  const { size, exp, log } = field;
  const q = size - 1;
  const mul = (a, b) => (a && b ? exp[log[a] + log[b]] : 0);
  const div = (a, b) => (a ? exp[log[a] + q - log[b]] : 0);
  const n = words.length;
  const syndromes = () => {
    const s = new Array(eccLen).fill(0);
    let clean = true;
    for (let j = 0; j < eccLen; j++) {
      let acc = 0;
      const root = (fcr + j) % q;
      for (let i = 0; i < n; i++) acc = (acc ? exp[log[acc] + root] : 0) ^ words[i];
      s[j] = acc;
      if (acc) clean = false;
    }
    return { s, clean };
  };
  const { s, clean } = syndromes();
  if (clean) return 0;
  let c = [1];
  let b = [1];
  let len = 0;
  let shift = 1;
  let bDelta = 1;
  for (let k = 0; k < eccLen; k++) {
    let delta = s[k];
    for (let i = 1; i <= len; i++) delta ^= mul(c[i] ?? 0, s[k - i]);
    if (delta === 0) { shift++; continue; }
    const coef = div(delta, bDelta);
    const next = new Array(Math.max(c.length, b.length + shift)).fill(0);
    c.forEach((v, i) => { next[i] = v; });
    b.forEach((v, i) => { next[i + shift] ^= mul(coef, v); });
    if (2 * len <= k) { b = c; len = k + 1 - len; bDelta = delta; shift = 1; } else shift++;
    c = next;
  }
  const lambda = c.slice(0, len + 1);
  if (len === 0 || len > eccLen >> 1) return -1;
  const evalPoly = (poly, x) => {
    let acc = 0;
    for (let i = poly.length - 1; i >= 0; i--) acc = mul(acc, x) ^ (poly[i] ?? 0);
    return acc;
  };
  const positions = [];
  for (let i = 0; i < n; i++) {
    const e = n - 1 - i;
    if (evalPoly(lambda, exp[(q - (e % q)) % q]) === 0) positions.push(i);
  }
  if (positions.length !== len) return -1;
  const omega = new Array(eccLen).fill(0);
  for (let i = 0; i < eccLen; i++) for (let j = 0; j <= i && j < lambda.length; j++) omega[i] ^= mul(lambda[j], s[i - j]);
  const deriv = new Array(Math.max(1, lambda.length - 1)).fill(0);
  for (let i = 1; i < lambda.length; i += 2) deriv[i - 1] = lambda[i];
  for (const pos of positions) {
    const e = n - 1 - pos;
    const xInv = exp[(q - (e % q)) % q];
    const denom = evalPoly(deriv, xInv);
    if (denom === 0) return -1;
    const scale = exp[(((1 - fcr) * e) % q + q) % q];
    words[pos] ^= mul(scale, div(evalPoly(omega, xInv), denom));
  }
  return syndromes().clean ? len : -1;
}
