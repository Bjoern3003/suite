import { createDummy } from '../device/device.mjs';
import { createDummyLine, IA } from '../bus/line.mjs';
import { createTool } from './tool.mjs';
import { profileOf } from '../device/profiles.mjs';
import { DUMMY_FAST } from '../device/switches.mjs';

export const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
export async function settleLines(lines, { pollMs = 8, maxMs = 3000 } = {}) {
  const count = () => lines.reduce((n, l) => n + l.log.total, 0);
  const t0 = Date.now();
  let last = -1;
  let calm = 0;
  while (calm < 2 && Date.now() - t0 < maxMs) {
    await sleep(pollMs);
    const n = count();
    calm = n === last ? calm + 1 : 0;
    last = n;
  }
}
export async function afterRestart(dev) {
  const t0 = Date.now();
  while (!dev.offline && Date.now() - t0 < dev.T.restartMs + 100) { await sleep(2); if (dev.restarts > 0 && Date.now() - t0 > 20) break; }
  while (dev.offline) await sleep(4);
  await sleep(2);
}

export function makeRig(mask, { ia = IA(1, 1, 5), opts = {}, timing = {} } = {}) {
  const dev = createDummy(profileOf(mask), { ia, ...DUMMY_FAST, ...opts });
  const line = createDummyLine({ devices: [dev] });
  const tool = createTool(line, { timing });
  return { dev, line, tool, ia, open: (options) => tool.open(ia, options), stop() { tool.dispose(); line.stop(); } };
}
