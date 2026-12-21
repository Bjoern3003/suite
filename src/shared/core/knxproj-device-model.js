import { resolveModelKey } from './id-zeros.js';
import { instantiate } from './instances.js';

export function deviceRawValues(template, device) {
  const out = {};
  for (const p of device?.parameters ?? []) {
    const key = resolveModelKey(template?.params, p.ref) ?? p.ref;
    if (!Object.hasOwn(out, key)) out[key] = String(p.value ?? '');
  }
  return out;
}

const MAX_PASSES = 4;
export function deviceModelOf(template, device, cache = null) {
  const raw = deviceRawValues(template, device);
  const make = (values) => (cache ? cache.get(template, values) : instantiate(template, values));
  let model = make(raw);
  for (let pass = 1; pass < MAX_PASSES; pass++) {
    let added = false;
    for (const key of Object.keys(raw)) {
      if (Object.hasOwn(model.params, key)) continue;
      const hit = resolveModelKey(model.params, key);
      if (hit !== undefined && !Object.hasOwn(raw, hit)) { raw[hit] = raw[key]; added = true; }
    }
    if (!added) break;
    model = make(raw);
  }
  return model;
}
