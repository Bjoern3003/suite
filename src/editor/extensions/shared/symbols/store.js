import { SymbolFormatError, bmpFromGray, crcMatches, grayFromBmp, toDeviceData, toGray, withCrc } from '../../../core/symbol-format.js';
import { parseSent, readSent } from './sent.js';
import { bmpName, dataName, libName, paOfDevice, sentName } from '../../../core/symbol-names.js';

const bad = (code) => Object.assign(new Error(code), { code: 'invalid' });

const generationOf = (spec, bytes, applicationId) => {
  if (!spec.generations) return 1;
  if (bytes?.length > 0 && (bytes[0] === 0 || bytes[0] === 1)) return bytes[0] + 1;
  return spec.defaultGeneration?.(applicationId) ?? 1;
};

export async function loadState(context, spec) {
  const pa = paOfDevice(context);
  if (pa === null) throw bad('address');
  const names = new Set((await context.projectData.list()).map((e) => e.name));
  const own = new Array(spec.count).fill(null);
  for (let n = 0; n < spec.count; n++) {
    const hasData = names.has(dataName(pa, n));
    const hasBmp = names.has(bmpName(pa, n));
    if (!hasData && !hasBmp) continue;
    if (hasData) {
      const data = await context.projectData.get(dataName(pa, n));
      if (crcMatches(data)) { own[n] = data; continue; }
    }
    if (hasBmp) {
      try { own[n] = withCrc(toDeviceData(grayFromBmp(await context.projectData.get(bmpName(pa, n))))); } catch (e) { if (!(e instanceof SymbolFormatError)) throw e; }
    }
  }
  const lib = spec.generations && names.has(libName(pa)) ? await context.projectData.get(libName(pa)) : null;
  const sentEntry = sentName(pa);
  const sent = sentEntry && names.has(sentEntry) ? await readSent(context, pa, spec.count) : parseSent(null, spec.count);
  return { pa, own, generation: generationOf(spec, lib, context.device.application), sent };
}

export async function applyChanges(context, spec, pa, { put = [], drop = [], generation = null, label } = {}) {
  const ops = [];
  const values = {};
  const check = (n) => { if (!Number.isInteger(n) || n < spec.locked || n >= spec.count) throw bad('slot'); };
  for (const { n, data } of put) {
    check(n);
    if (!(data instanceof Uint8Array) || !crcMatches(data)) throw bad('data');
    ops.push({ name: bmpName(pa, n), data: bmpFromGray(toGray(data)) }, { name: dataName(pa, n), data });
    values[n] = '1';
  }
  for (const n of drop) {
    check(n);
    ops.push({ name: dataName(pa, n), delete: true }, { name: bmpName(pa, n), delete: true });
    values[n] = '0';
  }
  if (generation !== null && spec.generations) ops.push({ name: libName(pa), data: Uint8Array.of(generation - 1) });
  if (!ops.length) return;
  if (spec.paramPrefix) await context.device.settle?.();
  await context.undo.group(label, async () => {
    await context.projectData.batch(ops);
    if (!spec.paramPrefix) return;
    const active = new Set((await context.params.list({ pattern: `${spec.paramPrefix}*`, activeOnly: true })).map((p) => p.name));
    const set = Object.fromEntries(Object.entries(values).filter(([n]) => active.has(`${spec.paramPrefix}${n}`)).map(([n, v]) => [`${spec.paramPrefix}${n}`, v]));
    if (Object.keys(set).length) await context.params.set(set, { label });
  });
}
