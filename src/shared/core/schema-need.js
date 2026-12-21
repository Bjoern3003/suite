import { ETS5_SCHEMA, ETS6_SCHEMA, SCHEMA_CHAIN, etsCaps } from './schema-caps.js';
import { usageSuNumber } from './buildings.js';
import { functionType } from './functions.js';

export function minSchemaWith(test) {
  for (let n = ETS5_SCHEMA; n <= ETS6_SCHEMA; n++) if (test(etsCaps(n))) return n;
  return null;
}

export function usageMinSchema(key) {
  const su = usageSuNumber(key);
  return su === null ? null : minSchemaWith((caps) => su <= caps.maxSpaceUsage);
}

export function functionTypeMinSchema(id) {
  const n = functionType(id)?.number;
  return n === undefined ? null : minSchemaWith((caps) => n <= caps.functionTypeMax);
}

export function featureMinSchema(feature) {
  return SCHEMA_CHAIN.find((n) => etsCaps(n)[feature] === true) ?? null;
}
