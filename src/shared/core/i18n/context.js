export const CTX_SEP = '\u0004';

export const ctxKey = (context, text) => `${context}${CTX_SEP}${text}`;

export function stripCtx(key) {
  const i = typeof key === 'string' ? key.indexOf(CTX_SEP) : -1;
  return i < 0 ? key : key.slice(i + 1);
}
