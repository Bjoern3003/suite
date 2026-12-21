
export function late(ctx, ...names) {
  return Object.fromEntries(names.map((name) => [name, (...args) => ctx[name](...args)]));
}
