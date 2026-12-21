
export const SNP_EX_FACTORY = 0x02;
export const SNP_POWER_RESET = 0x03;
export const SNP_CANCEL = 0xff;
export const POWER_RESET_WINDOW_MS = 4 * 60 * 1000;

export function createSerialScan({ clock, factor = 1, random = Math.random, isFactory, serial, send, active }) {
  let poweredAt = clock.now();
  let replied = false;
  const pending = new Map();
  const reply = (op, wait) => ({ apci: 0x1c9, bytes: [0, 0, 0x00, 0xb0, op, wait, ...serial()], system: true });

  function cancel(op) {
    const tok = pending.get(op);
    if (!tok) return;
    clock.cancel(tok.t);
    pending.delete(op);
    if (op === SNP_POWER_RESET) replied = false;
  }
  return {
    handle(op, wait) {
      if (wait === SNP_CANCEL) { cancel(op); return null; }
      if (pending.has(op)) return null;
      if (op === SNP_EX_FACTORY && !isFactory()) return null;
      if (op === SNP_POWER_RESET && (replied || clock.now() - poweredAt >= Math.round(POWER_RESET_WINDOW_MS * factor))) return null;
      if (op === SNP_POWER_RESET) replied = true;
      const r = reply(op, wait);
      const ms = Math.round(random() * wait * 1000 * factor);
      if (ms <= 0) return { replies: [r] };
      const tok = { t: null };
      tok.t = clock.later(() => {
        if (pending.get(op) !== tok) return;
        pending.delete(op);
        if (!active()) return;
        if (op === SNP_EX_FACTORY && !isFactory()) return;
        send(r);
      }, ms);
      pending.set(op, tok);
      return { replies: [], deferred: [r] };
    },
    onRestart() { for (const op of [...pending.keys()]) cancel(op); },
    onPowerOn() { replied = false; poweredAt = clock.now(); },
    stop() { for (const op of [...pending.keys()]) cancel(op); },
  };
}
