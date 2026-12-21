import { NO_PROPERTIES, BCU2, parseProgramVersion, parseMemoryApplication } from './line-scan.js';
import { parseProjectApp, applicationText } from './line-scan-catalog.js';

export const PID_PROGRAM_VERSION = 13;
export const BCU1_APP_ADDRESS = 0x0104;
export const BCU2_APP_ADDRESS = 0x0103;
const MAX_OBJECTS = 16;
const BCU_APP_OBJECT = 3;

export const expectedApp = (appId) => parseProjectApp(appId);

export const appLabel = applicationText;

export function sameApp(found, expected) {
  if (!found || !expected) return false;
  const man = found.short ? (expected.manufacturer & 0xff) : expected.manufacturer;
  return found.manufacturer === man && found.number === expected.number && found.version === expected.version;
}

export async function readDeviceApp({ mask, appObject = null, prop, mem }) {
  if (NO_PROPERTIES.has(mask)) {
    const app = parseMemoryApplication(await mem(BCU1_APP_ADDRESS, 4), { short: true });
    return app ? { ...app, source: 'memory', short: true } : null;
  }
  const bcu = BCU2.has(mask) || mask === 0x0700 || mask === 0x0701 || mask === 0x0705 || mask === 0x2705 || mask === 0x5705;
  const first = Number.isInteger(appObject) ? appObject : bcu ? BCU_APP_OBJECT : null;
  const order = [...(first === null ? [] : [first]), 0];
  for (let o = 1; o < MAX_OBJECTS; o++) if (o !== first) order.push(o);
  for (const object of order) {
    const app = parseProgramVersion(await prop(PID_PROGRAM_VERSION, object));
    if (app) return { ...app, source: 'property', object };
  }
  if (BCU2.has(mask)) {
    const app = parseMemoryApplication(await mem(BCU2_APP_ADDRESS, 5));
    if (app) return { ...app, source: 'memory' };
  }
  return null;
}
