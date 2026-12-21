export function extensionsAccess(ctx, onReady) {
  const loader = ctx.config?.modules?.extensions;
  const memo = (ctx.memo ??= {}).extensions ??= { host: null, loading: null, failed: false };
  if (!loader || memo.failed) return { absent: true };
  if (memo.host) return { host: memo.host };
  memo.loading ??= Promise.resolve().then(loader).then((mod) => { memo.host = mod.createExtensionsHost(ctx); }).catch(() => { memo.failed = true; });
  if (onReady && !memo.waiting?.has(onReady.owner ?? onReady)) {
    (memo.waiting ??= new Set()).add(onReady.owner ?? onReady);
    memo.loading.then(() => { memo.waiting.delete(onReady.owner ?? onReady); onReady(); });
  }
  return { host: null };
}

export async function extensionsReady(ctx) {
  const a = extensionsAccess(ctx);
  if (a.absent) return null;
  if (a.host) return a.host;
  await ctx.memo.extensions.loading;
  return ctx.memo.extensions.host ?? null;
}
