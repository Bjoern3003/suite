
export function createUsbLearn({ usbInfo, createBus }) {
  const open = new Set();
  return {
    async learn(target, signal = null) {
      if (target?.kind !== 'usb' || usbInfo(target.key) || signal?.aborted) return target;
      const bus = createBus();
      open.add(bus);
      try {
        (await bus.acquire({ key: target.key, signal })).release();
        return bus.targetFor(target.key) ?? target;
      } catch { return target; } finally { open.delete(bus); bus.dispose('job'); }
    },
    buses: () => [...open],
  };
}
