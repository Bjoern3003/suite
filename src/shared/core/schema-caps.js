import { ETS5_SCHEMA, ETS6_SCHEMA, SCHEMA_MIN, SCHEMA_MIN_PRODUCT, SCHEMA_CHAIN, nextSchema } from '../knx-convert/src/schema.js';
import { format, N_ } from './i18n.js';
import { etsVersionText } from './schema-ets-version.js';
export { etsVersionText };

export { ETS5_SCHEMA, ETS6_SCHEMA, SCHEMA_MIN, SCHEMA_MIN_PRODUCT, SCHEMA_CHAIN, nextSchema };

export function upgradeTarget(from) {
  const n = Number(from);
  if (!SCHEMA_CHAIN.includes(n)) return null;
  if (n < ETS5_SCHEMA) return ETS5_SCHEMA;
  return n < ETS6_SCHEMA ? ETS6_SCHEMA : null;
}

export const NEW_PROJECT_SCHEMAS = Object.freeze([ETS6_SCHEMA, ETS5_SCHEMA]);

export const PROJECT_NAME_MAX = 50;

const capsOf = (n) => ({
  schema: n,
  ets5: n <= ETS5_SCHEMA,
  maxSpaceUsage: n <= ETS5_SCHEMA ? 19 : n === 21 ? 20 : n === 22 ? 26 : 27,
  functionTypeMax: n >= 23 ? 10 : 9,
  usageTags: n >= 23,
  projectType: n > ETS5_SCHEMA,
  tags: n > ETS5_SCHEMA,
  secure: n >= 13,
  routingLatency: n >= 13,
  secureHashes: n >= 14,
  groupSecurity: n >= 13,
  busInterfaces: n >= 14,
  segmentCoupler: n >= 21,
  subnetIsolation: n >= 21,
  segments: n > ETS5_SCHEMA,
  rfRetransmitter: true,
  tunnelAddressOptional: n >= 22,
  groupObjectTree: n >= 20,
  groupObjectTreeText: n >= 21,
});

export function etsCaps(schema) {
  const n = Number(schema);
  const empty = schema === null || schema === undefined || schema === '' || !Number.isFinite(n);
  return capsOf(empty ? ETS6_SCHEMA : Math.trunc(n));
}

export function etsClassOf(schema) {
  if (schema === null || schema === undefined || schema === '' || !Number.isFinite(Number(schema))) return null;
  return Number(schema) <= ETS5_SCHEMA ? 'ETS5' : 'ETS6';
}

export function schemaChoiceLabel(schema, tr = format) {
  const ets = etsClassOf(schema);
  if (!ets) return null;
  const version = etsVersionText(schema, tr);
  return version ? tr(N_('Schema {schema} – {ets} ({version})'), { schema: Number(schema), ets, version }) : tr(N_('Schema {schema} – {ets}'), { schema: Number(schema), ets });
}

export function productSchemaAllowed(projectSchema, productSchema) {
  return productSchemaBlock(projectSchema, productSchema) === null;
}

export function productSchemaBlock(projectSchema, productSchema) {
  const none = (v) => v === null || v === undefined || v === '' || !Number.isFinite(Number(v));
  if (none(projectSchema) || none(productSchema)) return null;
  const prod = Number(productSchema);
  if (prod < SCHEMA_MIN_PRODUCT) return 'tooOld';
  return prod > Number(projectSchema) ? 'newerThanProject' : null;
}
