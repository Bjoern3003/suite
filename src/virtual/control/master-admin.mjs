import { N_, MASTER_SCHEMAS, MASTER_MAX_BYTES, masterCheckText, masterLoadFailure } from '../bridge/editor-core.mjs';
import { ControlError } from './control-error.mjs';

const publicEntry = (e) => (e ? { schema: e.schema, present: true, version: e.version, size: e.size, fetchedAt: e.fetchedAt } : null);

function reasonError(reason, schema, fromUrl = false) {
  if (reason === 'schema') return new ControlError('schema', N_('Dieses Schema wird nicht unterstützt (Schema {schema}).'), { schema: String(schema) }, fromUrl ? 400 : 422);
  if (reason === 'noCache') return new ControlError('noCache', N_('Es gibt keinen Zwischenspeicher für Stammdaten (kein Datenordner).'), null, 409);
  const { text, params } = masterCheckText(reason);
  return new ControlError(reason, text, params, 422);
}

function guarded(fn) {
  try { return fn(); } catch (e) {
    if (e?.extra?.code === 'masterUnreadable') throw new ControlError('masterUnreadable', e.text, e.params ?? null, 409);
    throw e;
  }
}

export function createMasterAdmin({ masterSource = null, ets = null } = {}) {
  const forget = (schema) => ets?.forget?.(schema);
  const schemaOf = (value) => {
    const s = /^\d+$/.test(String(value)) ? Number(value) : NaN;
    if (!MASTER_SCHEMAS.includes(s)) throw reasonError('schema', value, true);
    return s;
  };

  function list() {
    const have = new Map((masterSource ? guarded(() => masterSource.list()) : []).map((e) => [e.schema, e]));
    return { schemas: MASTER_SCHEMAS.map((schema) => publicEntry(have.get(schema)) ?? { schema, present: false }), maxBytes: MASTER_MAX_BYTES };
  }

  function put(data) {
    if (!masterSource) throw reasonError('noCache');
    const r = guarded(() => masterSource.put(data));
    if (!r.ok) {
      if (r.reason === 'same') throw new ControlError('same', N_('Für Schema {schema} ist diese Version ({version}) bereits vorhanden.'), { schema: String(r.schema), version: String(r.version) }, 409, { schema: r.schema, version: r.version, currentVersion: r.currentVersion });
      if (r.reason === 'older') throw new ControlError('older', N_('Für Schema {schema} ist bereits eine neuere Version vorhanden ({currentVersion}); die Datei hat Version {version}.'), { schema: String(r.schema), currentVersion: String(r.currentVersion), version: String(r.version) }, 409, { schema: r.schema, version: r.version, currentVersion: r.currentVersion });
      throw reasonError(r.reason, r.schema);
    }
    forget(r.schema);
    return { written: true, schema: r.schema, version: r.version, present: r.present, currentVersion: r.currentVersion, relation: r.relation, entry: publicEntry(r.entry) };
  }

  async function load(value) {
    const schema = schemaOf(value);
    if (!masterSource) throw reasonError('noCache');
    let r;
    try { r = await masterSource.load(schema); } catch (e) { guarded(() => { throw e; }); throw e; } finally { forget(schema); }
    if (!r.ok) {
      if (r.reason === 'noCache') throw reasonError('noCache');
      const f = masterLoadFailure({ ...r, schema });
      throw new ControlError(f.code, f.text, f.params, f.status, f.extra);
    }
    return { ...publicEntry(r.entry), changed: r.changed, replaced: r.replaced };
  }

  function remove(value) {
    const schema = schemaOf(value);
    if (!masterSource) throw reasonError('noCache');
    const r = masterSource.remove(schema);
    forget(schema);
    return { removed: r.removed };
  }

  function read(value) {
    const schema = schemaOf(value);
    if (!masterSource) throw reasonError('noCache');
    const r = guarded(() => masterSource.read(schema));
    if (!r.ok) throw new ControlError('notFound', N_('Für Schema {schema} ist kein Master gespeichert.'), { schema: String(schema) }, 404);
    return { name: `knx_master_${schema}.xml`, data: Buffer.from(r.data) };
  }

  function adopt(bytes, { log = () => {} } = {}) {
    if (!masterSource || !bytes) return { adopted: false };
    try {
      const r = masterSource.adopt(bytes);
      if (r.adopted) forget(r.schema);
      if (r.error) log(`Master from the knxprod not adopted: ${r.error}`);
      return r;
    } catch (e) { log(`Master from the knxprod not adopted: ${String(e?.message ?? e).slice(0, 120)}`); return { adopted: false }; }
  }

  return { list, put, load, remove, read, adopt };
}
