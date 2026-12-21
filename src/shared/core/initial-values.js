import { initialValues } from './logic.js';

const valuesOf = new WeakMap();

export function sharedInitialValues(model) {
  const hit = valuesOf.get(model);
  if (hit && hit.params === model.params && hit.dynamic === model.dynamic) return hit.values;
  const values = initialValues(model);
  valuesOf.set(model, { params: model.params, dynamic: model.dynamic, values });
  return values;
}
