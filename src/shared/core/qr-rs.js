
const TABLES = (() => {
  const exp = new Uint8Array(512);
  const log = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    exp[i] = x;
    log[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11D;
  }
  for (let i = 255; i < 512; i++) exp[i] = exp[i - 255];
  return { exp, log };
})();
const { exp: EXP, log: LOG } = TABLES;

const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const div = (a, b) => (a ? EXP[LOG[a] + 255 - LOG[b]] : 0);

function syndromes(block, eccLen) {
  const s = new Uint8Array(eccLen);
  let clean = true;
  for (let j = 0; j < eccLen; j++) {
    let acc = 0;
    for (let i = 0; i < block.length; i++) acc = (acc ? EXP[LOG[acc] + j] : 0) ^ block[i];
    s[j] = acc;
    if (acc) clean = false;
  }
  return { s, clean };
}

function locator(s, eccLen) {
  let c = Uint8Array.of(1);
  let b = Uint8Array.of(1);
  let len = 0;
  let shift = 1;
  let bDelta = 1;
  for (let n = 0; n < eccLen; n++) {
    let delta = s[n];
    for (let i = 1; i <= len; i++) delta ^= mul(c[i] ?? 0, s[n - i]);
    if (delta === 0) { shift++; continue; }
    const coef = div(delta, bDelta);
    const next = new Uint8Array(Math.max(c.length, b.length + shift));
    next.set(c);
    for (let i = 0; i < b.length; i++) next[i + shift] ^= mul(coef, b[i]);
    if (2 * len <= n) {
      b = c;
      len = n + 1 - len;
      bDelta = delta;
      shift = 1;
    } else shift++;
    c = next;
  }
  return { lambda: c.subarray(0, len + 1), errors: len };
}

const evalPoly = (poly, x) => {
  let acc = 0;
  for (let i = poly.length - 1; i >= 0; i--) acc = mul(acc, x) ^ poly[i];
  return acc;
};

export function rsCorrect(block, eccLen) {
  const n = block.length;
  const { s, clean } = syndromes(block, eccLen);
  if (clean) return 0;
  const { lambda, errors } = locator(s, eccLen);
  if (errors === 0 || errors > eccLen >> 1) return -1;
  const positions = [];
  for (let i = 0; i < n; i++) {
    const e = n - 1 - i;
    if (evalPoly(lambda, EXP[(255 - e) % 255]) === 0) positions.push(i);
  }
  if (positions.length !== errors) return -1;
  const omega = new Uint8Array(eccLen);
  for (let i = 0; i < eccLen; i++) for (let j = 0; j <= i && j < lambda.length; j++) omega[i] ^= mul(lambda[j], s[i - j]);
  const deriv = new Uint8Array(Math.max(1, lambda.length - 1));
  for (let i = 1; i < lambda.length; i += 2) deriv[i - 1] = lambda[i];
  for (const pos of positions) {
    const e = n - 1 - pos;
    const xInv = EXP[(255 - e) % 255];
    const denom = evalPoly(deriv, xInv);
    if (denom === 0) return -1;
    block[pos] ^= mul(EXP[e % 255], div(evalPoly(omega, xInv), denom));
  }
  return syndromes(block, eccLen).clean ? errors : -1;
}
