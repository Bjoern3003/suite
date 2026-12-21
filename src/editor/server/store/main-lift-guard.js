import { N_ } from '../../../shared/core/i18n.js';
import { StoreError } from './projects/base.js';
import { mainLiftLimit, zipBytesOf } from './memory-budget.js';

export function checkMainThreadLift(source, { file = '', schema, limits } = {}) {
  const hit = mainLiftLimit(zipBytesOf(source), limits);
  if (!hit) return;
  throw new StoreError(409, N_('Die Produktdaten „{file}“ sind zu groß, um sie hier auf das Schema {schema} umzuwandeln: Das braucht mehr Arbeitsspeicher, als der Server hat ({mb} MB, abhängig vom Rechner bzw. Container) – nichts wurde geändert.'),
    { code: 'liftMemory', limit: hit.kind }, { file, schema, mb: hit.mb });
}
