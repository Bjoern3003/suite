const TEXT = { unexpected: 'Unexpected error:', shutdownFailed: 'Shutdown after error failed:' };

export function installProcessGuards({ log = (...a) => console.error(...a), shutdown = async () => {}, exit = (code) => process.exit(code), proc = process, graceMs = 10000, text = {} } = {}) {
  const t = { ...TEXT, ...text };
  let crashed = false;
  const onRejection = (e) => { try { log(t.unexpected, e); } catch { } };
  const onException = (e) => {
    try { log(t.unexpected, e); } catch { }
    if (crashed) return;
    crashed = true;
    const hard = setTimeout(() => exit(1), graceMs);
    hard.unref?.();
    Promise.resolve().then(shutdown).catch((err) => { try { log(t.shutdownFailed, err); } catch { } }).finally(() => { clearTimeout(hard); exit(1); });
  };
  proc.on('unhandledRejection', onRejection);
  proc.on('uncaughtException', onException);
  return { dispose() { proc.off('unhandledRejection', onRejection); proc.off('uncaughtException', onException); } };
}
