import { initialValues, restoreOverlay } from './logic.js';
import { sharedInitialValues } from './initial-values.js';
import { sameParamValue, paramType } from './knxproj-values.js';
import { fullValues } from './upgrade.js';

export class SharedValuesError extends Error {
  constructor(message) { super(message); this.name = 'SharedValuesError'; }
}
export const SHARED_MAX = 2;
const fail = (why, what) => { throw new SharedValuesError(`Geteilter Wertestand (${why}): ${what}`); };
const sameEntries = (a, b) => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && a[k] === b[k]);
};
export function baseValues(ctx, m) {
  const map = (ctx.baseOf ??= new Map());
  let b = map.get(m);
  if (b) { map.delete(m); map.set(m, b); return b; }
  b = sharedInitialValues(m);
  map.set(m, b);
  if (ctx.verify) (ctx.verifyBases ??= new Map()).set(m, { base: b, snap: initialValues(m) });
  while (map.size > SHARED_MAX) {
    const old = map.keys().next().value;
    map.delete(old);
    const v = ctx.verifyBases?.get(old);
    if (v && !sameEntries(v.base, v.snap)) fail('beim Verwerfen', 'die Ausgangswerte des Modells wurden verändert');
    ctx.verifyBases?.delete(old);
  }
  return b;
}
export function localValues(ctx, m, saved) {
  return ctx.valuesPath === 'full' ? fullValues(m, saved) : restoreOverlay(m, saved ?? {}, baseValues(ctx, m));
}
const modelShape = (m) => ({ keys: Object.keys(m).join(), params: Object.keys(m.params ?? {}).length, coms: Object.keys(m.coms ?? {}).length, dynamic: m.dynamic, defaults: Object.values(m.params ?? {}).map((p) => p.value).join('\u0001') });
function verifyModel(ctx, m, why) {
  const map = (ctx.verifyModels ??= new Map());
  const s = map.get(m);
  if (!s) { map.set(m, modelShape(m)); return; }
  const n = modelShape(m);
  if (s.keys !== n.keys || s.params !== n.params || s.coms !== n.coms || s.dynamic !== n.dynamic || s.defaults !== n.defaults) fail(why, 'das Geräte-Modell wurde nach dem Aufbau verändert');
}
function sameRead(m, a, b) {
  for (const r of Object.keys(m.params)) if (a[r] !== b[r]) return r;
  return null;
}
function verifyShared(ctx, hit, why, given = null) {
  if (!sameEntries({ ...hit.cur }, hit.curSnap)) fail(why, 'wurde nach dem Rechnen verändert');
  if (!sameEntries(hit.stored, hit.storedSnap)) fail(why, 'die gespeicherten Werte wurden nach dem Rechnen verändert');
  if (given && !sameEntries(given, hit.storedSnap)) fail(why, 'die übergebenen gespeicherten Werte sind nicht die des gemerkten Stands (falscher Schlüssel)');
  const bad = sameRead(hit.m, hit.cur, fullValues(hit.m, hit.stored));
  if (bad !== null) fail(why, `weicht vom frisch gerechneten Stand ab (${bad})`);
  verifyModel(ctx, hit.m, why);
  const b = ctx.verifyBases?.get(hit.m);
  if (b && !sameEntries(b.base, b.snap)) fail(why, 'die Ausgangswerte des Modells wurden verändert');
}
export function sharedValues(ctx, m, stored, key = stored) {
  const cache = (ctx.valuesOf ??= new Map());
  const check = !!ctx.verify;
  let hit = cache.get(key);
  if (hit && hit.m === m) {
    if (check) verifyShared(ctx, hit, 'Treffer', stored);
    return hit.cur;
  }
  if (hit && check) verifyShared(ctx, hit, 'beim Ersetzen');
  cache.delete(key);
  hit = { m, stored, cur: localValues(ctx, m, stored) };
  if (check) { verifyModel(ctx, m, 'beim Rechnen'); hit.curSnap = { ...hit.cur }; hit.storedSnap = { ...stored }; }
  cache.set(key, hit);
  while (cache.size > SHARED_MAX) {
    const [k, old] = cache.entries().next().value;
    if (check) verifyShared(ctx, old, 'beim Verwerfen');
    cache.delete(k);
  }
  return hit.cur;
}
export function verifySharedValues(ctx) {
  if (!ctx.verify) return;
  for (const hit of (ctx.valuesOf ?? new Map()).values()) verifyShared(ctx, hit, 'am Ende');
  for (const m of (ctx.verifyModels ?? new Map()).keys()) verifyModel(ctx, m, 'am Ende');
  for (const { base, snap } of (ctx.verifyBases ?? new Map()).values()) if (!sameEntries(base, snap)) fail('am Ende', 'die Ausgangswerte des Modells wurden verändert');
}

export function verifyChanged(ctx, { m, mOld, stored, base, list, cur, old }) {
  if (!ctx.verify) return;
  const why = 'mergeValues';
  const curF = fullValues(m, stored);
  const oldF = fullValues(mOld, base);
  let bad = sameRead(m, cur, curF);
  if (bad !== null) fail(why, `neuer Stand weicht vom vollen ab (${bad})`);
  bad = sameRead(mOld, old, oldF);
  if (bad !== null) fail(why, `alter Stand weicht vom vollen ab (${bad})`);
  const want = Object.keys(m.params).filter((r) => !sameParamValue(paramType(m, r), curF[r], Object.hasOwn(mOld.params, r) ? oldF[r] : m.params[r].value));
  if (want.length !== list.length || want.some((r, i) => r !== list[i])) fail(why, `Liste der Änderungen weicht ab (${want.length} statt ${list.length})`);
}
