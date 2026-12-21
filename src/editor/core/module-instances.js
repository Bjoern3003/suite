import { subInstanceState } from '../../shared/core/knxproj-write-helpers.js';

const SYMBOLIC = /^L-\d+$/;

export function checkModuleInstances(model, device) {
  const file = device?.moduleInstances ?? [];
  const out = { instances: file.length, symbolic: 0, repacked: [], mismatched: [] };
  if (!file.length || !model?.modules?.length) return out;
  const local = (id) => id.slice(model.id.length + 1);
  const subs = model.subModules ?? [];
  const calc = new Map(model.modules.map((x) => [`${local(x.module)}_MI-${x.k}`, x]));
  for (const x of subs) calc.set(local(x.fileId), x);
  const sub = subInstanceState(file.map((mi) => mi.id), new Set(subs.map((x) => local(x.fileId))));
  const skipSubs = sub.unknown;
  const refOf = (x, a) => (x.fileId ? a.ref.slice(x.topDef.length + 1) : local(a.ref));
  for (const mi of file) {
    const x = calc.get(mi.id);
    if (skipSubs && mi.id.includes('_SM-')) continue;
    if (!x) { out.mismatched.push({ id: mi.id, kind: 'missing' }); continue; }
    const mine = new Map(x.args.map((a) => [refOf(x, a), a]));
    if (mi.arguments.some((a) => SYMBOLIC.test(a.value))) out.symbolic++;
    for (const a of mi.arguments) {
      const m = mine.get(a.refId);
      if (SYMBOLIC.test(a.value) || !m || m.value === a.value) continue;
      if (m.allocator) out.repacked.push({ id: mi.id, ref: a.refId, file: a.value, calc: m.value });
      else out.mismatched.push({ id: mi.id, kind: 'value', ref: a.refId, file: a.value, calc: m.value });
    }
  }
  const inFile = new Set(file.map((mi) => mi.id));
  for (const [id, x] of calc) if (!inFile.has(id) && !(x.fileId && (skipSubs || !sub.has))) out.mismatched.push({ id, kind: 'extra' });
  return out;
}
