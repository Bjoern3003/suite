import fs from 'node:fs';

const SLEEP = new Int32Array(new SharedArrayBuffer(4));
export const sleepSync = (ms) => { Atomics.wait(SLEEP, 0, 0, ms); };
const RETRY_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RETRY_DELAYS_MS = [20, 50, 100, 200];

export function renameRetrySync(renameSync = fs.renameSync, sleep = sleepSync) {
  return (from, to) => {
    for (let i = 0; ; i++) {
      try { return renameSync(from, to); } catch (e) {
        if (!RETRY_CODES.has(e?.code) || i >= RETRY_DELAYS_MS.length) throw e;
        sleep(RETRY_DELAYS_MS[i]);
      }
    }
  };
}
