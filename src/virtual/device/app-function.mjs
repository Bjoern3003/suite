const TOO_LONG = 0xf8;

export function createAppFunctions({ list, objects, maxApdu }) {
  const calls = [];
  const indexOf = (x) => {
    if (x.object !== undefined) return x.object;
    return objects.findIndex((o, i) => o && o.type === x.objType && objects.slice(0, i).filter((q) => q && q.type === x.objType).length === (x.occurrence ?? 0));
  };
  const R = (bytes) => ({ replies: [{ apci: 0x2c9, bytes }] });
  function serve(a, isCommand = true) {
    const head = [a[1] ?? 0, a[2] ?? 0];
    const fn = list.find((x) => x.pid === a[2] && indexOf(x) === a[1] && objects[a[1]]);
    if (!fn) return R(head);
    const data = Uint8Array.from(a.subarray(3));
    calls.push({ object: a[1], pid: a[2], data, command: isCommand });
    if (fn.returnCode) return R([...head, fn.returnCode]);
    const out = typeof fn.response === 'function' ? [...fn.response(data)] : [...(fn.response ?? [])];
    const limit = typeof maxApdu === 'function' ? maxApdu() : maxApdu;
    return R(head.length + 1 + out.length + 1 > limit ? [...head, TOO_LONG] : [...head, 0x00, ...out]);
  }
  return { serve, calls };
}
