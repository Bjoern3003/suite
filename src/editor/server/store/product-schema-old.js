import { format, N_ } from '../../../shared/core/i18n.js';
import { SCHEMA_MIN_PRODUCT } from '../../../shared/core/schema-caps.js';

function checkProductSchemaOld(schema) {
  const n = Number(schema);
  if (schema === null || schema === undefined || schema === '' || !Number.isFinite(n) || n >= SCHEMA_MIN_PRODUCT) return;
  const text = N_('Die Produktdaten haben Schema {schema} (älter als {min}, vor der ETS4) und lassen sich nicht auf ein aktuelles Schema umwandeln – die Datei wird nicht aufgenommen.');
  const params = { schema: n, min: SCHEMA_MIN_PRODUCT };
  const err = new Error(format(text, params));
  err.text = text;
  err.params = params;
  err.code = 'SCHEMA_OLD';
  throw err;
}

export { checkProductSchemaOld };
