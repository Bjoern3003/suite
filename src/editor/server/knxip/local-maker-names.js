import { MASTER_SCHEMAS } from '../../../shared/core/knxproj-master.js';
import { manufacturersOfMaster } from '../../core/product-search.js';

const SCHEMAS = [...MASTER_SCHEMAS].sort((a, b) => b - a);
const makersOf = (data) => {
  const part = /<Manufacturers[\s>][\s\S]*?<\/Manufacturers>/.exec(data.toString('utf8'))?.[0];
  return new Map(part ? manufacturersOfMaster(`<KNX><MasterData>${part}</MasterData></KNX>`).map((m) => [Number.parseInt(m.id, 16), m.name]) : []);
};

export function createLocalMakerNames(source) {
  const known = new Map();
  const namesOf = (schema) => {
    const stamp = source.stamp(schema);
    if (!stamp) return null;
    if (known.get(schema)?.stamp !== stamp) {
      let names = null;
      try { const master = source.cached(schema); names = master && makersOf(master.data); } catch { return null; }
      known.set(schema, { stamp, names });
    }
    return known.get(schema).names;
  };
  return (n) => {
    if (!Number.isInteger(n) || n <= 0 || n >= 0xffff) return null;
    for (const schema of SCHEMAS) { const names = namesOf(schema); if (names?.size) return names.get(n) ?? null; }
    return null;
  };
}
