
export const SYMBOL_BYTES = 512;
export const SYMBOL_ELEMENTS = 64;
export const PID_DATA = 150;
export const PID_CRC = 151;
export const PID_STATE_CRC = 152;
export const PID_CONTROL = 153;

export function symbolCrc(data) {
  let crc = 0;
  for (let i = 0; i < SYMBOL_BYTES / 2; i++) {
    const w = (data[2 * i] << 8) | data[2 * i + 1];
    for (let b = 0; b < 16; b++) {
      const fb = ((crc >> 15) & 1) ^ ((w >> b) & 1);
      crc = (crc << 1) & 0xffff;
      if (fb) crc ^= 0x1021;
    }
  }
  return crc;
}

export function symbolStoreSpec(v) {
  const spec = { objectIndex: 5, slots: 36, objectType: 50001, delayMs: 100, failCrc: false, ...(v === true ? {} : v) };
  if (!Number.isInteger(spec.objectIndex) || spec.objectIndex < 1 || spec.objectIndex > 255) throw new RangeError('symbolStore.objectIndex: 1..255 erwartet');
  if (!Number.isInteger(spec.slots) || spec.slots < 1 || spec.slots > 144) throw new RangeError('symbolStore.slots: 1..144 erwartet');
  if (!Number.isInteger(spec.objectType) || spec.objectType < 0 || spec.objectType > 0xffff) throw new RangeError('symbolStore.objectType: 0..65535 erwartet');
  return spec;
}

export function createSymbolStore({ spec, objects, touch, clock, register }) {
  const { objectIndex, slots, objectType, delayMs } = spec;
  let failCrc = !!spec.failCrc;
  const data = new Uint8Array(slots * SYMBOL_BYTES);
  const crc = new Uint8Array(slots * 2);
  const control = new Uint8Array(1);
  const state = new Uint8Array(1);
  let timer = null;

  const computeAll = () => {
    for (let n = 0; n < slots; n++) {
      const c = symbolCrc(data.subarray(n * SYMBOL_BYTES, (n + 1) * SYMBOL_BYTES));
      crc[2 * n] = c & 0xff;
      crc[2 * n + 1] = c >> 8;
    }
  };
  const cancel = () => { if (timer !== null) { clock.cancel(timer); timer = null; } };
  const prop = (pid, pdt, size, max, bytes, set) => ({
    spec: { pid, kind: 'extra', pdt, size, max, read: 3, write: set ? 2 : null },
    pid, size, max, count: () => max, get: () => bytes, set, control: null,
  });
  const setData = (b, start) => {
    if (control[0] !== 1) return false;
    data.set(b, (start - 1) * 8);
    touch();
    return true;
  };
  const setControl = (b, start) => {
    if (start !== 1 || b[0] > 2) return false;
    cancel();
    control[0] = b[0];
    if (b[0] === 2) {
      state[0] = 0;
      if (!failCrc) {
        timer = clock.later(() => {
          timer = null;
          if (control[0] !== 2) return;
          computeAll();
          state[0] = 2;
          touch();
        }, delayMs);
      }
    }
    return true;
  };

  const own = [
    [PID_DATA, prop(PID_DATA, 'GENERIC_08', 8, slots * SYMBOL_ELEMENTS, data, setData)],
    [PID_CRC, prop(PID_CRC, 'GENERIC_02', 2, slots, crc, null)],
    [PID_STATE_CRC, prop(PID_STATE_CRC, 'GENERIC_01', 1, 1, state, null)],
    [PID_CONTROL, prop(PID_CONTROL, 'GENERIC_01', 1, 1, control, setControl)],
  ];
  const obj = objects[objectIndex] ??= {
    index: objectIndex, type: objectType,
    props: new Map([[1, { spec: { pid: 1, kind: 'const', pdt: 'UNSIGNED_INT', read: 3, write: null }, pid: 1, size: 2, max: 1, count: () => 1, get: () => Uint8Array.from([objectType >> 8, objectType & 0xff]), set: null, control: null }]]),
  };
  for (const [pid, p] of own) obj.props.set(pid, p);

  register?.(`${objectIndex}:${PID_DATA}`, data, () => data.fill(0));
  register?.(`${objectIndex}:${PID_CRC}`, crc, () => crc.fill(0));

  const onRestart = () => { cancel(); control[0] = 0; state[0] = 0; };

  const api = {
    objectIndex, slots, objectType,
    get failCrc() { return failCrc; },
    set failCrc(v) { failCrc = !!v; },
    control: () => control[0],
    stateCrc: () => state[0],
    symbol: (n) => Uint8Array.from(data.subarray(n * SYMBOL_BYTES, (n + 1) * SYMBOL_BYTES)),
    setSymbol(n, bytes) { data.set(bytes.subarray(0, SYMBOL_BYTES), n * SYMBOL_BYTES); touch(); },
    crc: (n) => crc[2 * n] | (crc[2 * n + 1] << 8),
  };
  return { onRestart, api };
}
