import { DATA_BYTES, crcOf, crcFromProperty } from './symbol-format.js';

export const OBJ = 5;
export const PID = Object.freeze({ data: 150, crc: 151, stateCrc: 152, control: 153 });
export const ELEMENTS = 64;
export const CRC_WAIT_MS = 200;
export const STATE_DONE = 2;
export const CRC_READ_MAX = 15;

export class TransferError extends Error {
  constructor(code, phase, cause) {
    super(`${code} (${phase})`);
    this.name = 'TransferError';
    this.code = code;
    this.phase = phase;
    this.cause = cause;
  }
}

const wrap = (phase) => (e) => { throw e instanceof TransferError ? e : new TransferError(e?.code ?? 'internal', phase, e); };
const control = (bus, value) => bus.propWrite({ obj: OBJ, pid: PID.control, start: 1, elemSize: 1, data: Uint8Array.of(value) });
const defaultSleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

export const stepsFor = (n) => 2 * n + 3;

export async function transferSymbols({ bus, symbols, signal, onProgress = () => {}, sleep = defaultSleep }) {
  if (!symbols.length) return { results: [] };
  const total = stepsFor(symbols.length);
  let done = 0;
  const step = () => {
    onProgress(++done, total);
    if (signal?.aborted) throw new TransferError('canceled', 'abort');
  };
  let controlOn = false;
  try {
    await control(bus, 1).catch(wrap('control1'));
    controlOn = true;
    step();
    for (const { slot, data } of symbols) {
      await bus.propWrite({ obj: OBJ, pid: PID.data, start: slot * ELEMENTS + 1, elemSize: 8, data: data.subarray(0, DATA_BYTES) }).catch(wrap('write'));
      step();
    }
    await control(bus, 2).catch(wrap('control2'));
    await sleep(CRC_WAIT_MS);
    const state = (await bus.propRead({ obj: OBJ, pid: PID.stateCrc, start: 1, count: 1, elemSize: 1 }).catch(wrap('state')))?.[0];
    step();
    if (state !== STATE_DONE) {
      await control(bus, 0).catch(() => {});
      controlOn = false;
      await bus.restart().catch(() => {});
      throw new TransferError('crcState', 'state');
    }
    await control(bus, 0).catch(wrap('control0'));
    controlOn = false;
    step();
    const slots = symbols.map((s) => s.slot);
    const first = Math.min(...slots);
    const last = Math.max(...slots);
    const crcs = new Map();
    for (let from = first; from <= last; from += CRC_READ_MAX) {
      const count = Math.min(CRC_READ_MAX, last - from + 1);
      const bytes = await bus.propRead({ obj: OBJ, pid: PID.crc, start: from + 1, count, elemSize: 2 }).catch(wrap('crc'));
      if (!bytes || bytes.length < count * 2) throw new TransferError('internal', 'crc');
      for (let i = 0; i < count; i++) crcs.set(from + i, crcFromProperty(bytes, i * 2));
    }
    const results = [];
    for (const { slot, data } of symbols) {
      const deviceCrc = crcs.get(slot);
      const expectedCrc = crcOf(data);
      results.push({ slot, ok: deviceCrc === expectedCrc, deviceCrc, expectedCrc });
      step();
    }
    await bus.restart().catch(wrap('restart'));
    return { results };
  } catch (e) {
    if (controlOn) await control(bus, 0).catch(() => {});
    throw e;
  }
}

export async function readSymbols({ bus, slots, signal, onProgress = () => {} }) {
  const symbols = [];
  for (const slot of slots) {
    const bytes = await bus.propRead({ obj: OBJ, pid: PID.data, start: slot * ELEMENTS + 1, count: ELEMENTS, elemSize: 8 }).catch(wrap('read'));
    if (!bytes || bytes.length < DATA_BYTES) throw new TransferError('internal', 'read');
    symbols.push({ slot, data: Uint8Array.from(bytes.subarray(0, DATA_BYTES)) });
    onProgress(symbols.length, slots.length);
    if (signal?.aborted) throw new TransferError('canceled', 'abort');
  }
  return { symbols };
}
