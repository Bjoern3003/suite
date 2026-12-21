
export function withoutOpenknxEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) if (!/^OPENKNX_/i.test(k)) out[k] = v;
  return out;
}
