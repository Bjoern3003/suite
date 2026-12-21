export function serverBoot(ctx) {
  ctx.bootRun ??= (async () => {
    const api = ctx.config?.api;
    if (typeof api?.about !== 'function') return { boot: null, suite: false, reachable: true, hasApi: false, about: null };
    try {
      const about = await api.about();
      const boot = about?.boot;
      const suite = about?.suite === true;
      ctx.desktopApp = !!about?.buildTime && !suite;
      if (typeof boot === 'string') { ctx.boot = boot; return { boot, suite, reachable: true, hasApi: true, about }; }
      return { boot: null, suite, reachable: true, hasApi: true, about };
    } catch { return { boot: null, suite: false, reachable: false, hasApi: true, about: null }; }
  })();
  return ctx.bootRun;
}
