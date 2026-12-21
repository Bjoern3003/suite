const MAX_S = 254;

export function installBidir(dev) {
  const rfo = dev.rfCore;
  if (!rfo?.unidir || !dev.rf) return null;
  const { clock, T } = dev;
  const progMs = T.bidirProgMs;
  const restartMs = T.bidirRestartMs;
  let until = 0;
  let initMs = 0;
  let timer = null;

  const active = () => clock.now() < until;
  const left = () => (active() ? Math.min(MAX_S, Math.ceil((until - clock.now()) / 1000)) : 0);
  const open = (ms) => { initMs = ms; until = clock.now() + ms; arm(); };
  const addressed = () => { if (active()) { until = clock.now() + initMs; arm(); } };
  function arm() {
    clock.cancel(timer);
    timer = clock.later(() => { timer = null; if (!active()) dev.setProgMode(false); else arm(); }, Math.max(0, until - clock.now()));
  }
  function close() { until = 0; stop(); dev.setProgMode(false); }
  function stop() { clock.cancel(timer); timer = null; }

  function pid60(isCommand, data) {
    if (isCommand) {
      if (data.length !== 1) return [0xff, MAX_S, left()];
      const s = Math.min(data[0], MAX_S);
      if (data[0] === 0) { close(); return [0x00, MAX_S, 0]; }
      open(s * 1000);
    }
    return [0x00, MAX_S, left()];
  }

  Object.defineProperty(dev.rf, 'unidir', { get: () => !active(), enumerable: true, configurable: true });
  dev.rf.semi = true;

  let setProg;
  Object.defineProperty(dev, 'setProgMode', {
    enumerable: true, configurable: true,
    get: () => setProg,
    set(fn) { setProg = (on) => { fn(on); if (on) open(progMs); }; },
  });

  const onRestart = rfo.onRestart;
  rfo.onRestart = (...args) => { onRestart?.(...args); if (dev.powered === false) { until = 0; stop(); return; } open((T.restartMs ?? 0) + restartMs); };

  rfo.pid60 = pid60;

  dev.rfBidir = { active, left, open, addressed, pid60, stop };
  return dev.rfBidir;
}
