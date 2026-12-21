import { initialValues, restoreValues } from './logic.js';
import { importValue, paramType, sameParamValue } from './knxproj-values.js';
import { checkValue } from './upgrade.js';

export function startValues(model, { defaults = initialValues(model) } = {}) {
  const seed = {};
  for (const [ref, p] of Object.entries(model?.params ?? {})) {
    if (p.initial === undefined) continue;
    const type = paramType(model, ref);
    if (checkValue(type, p.initial)) continue;
    const value = importValue(type, p.initial);
    if (!sameParamValue(type, value, defaults[ref])) seed[ref] = value;
  }
  const values = restoreValues(model, seed, { base: defaults });
  const saved = {};
  for (const [ref, v] of Object.entries(values)) if (!sameParamValue(paramType(model, ref), v, defaults[ref])) saved[ref] = v;
  return { saved, values };
}
