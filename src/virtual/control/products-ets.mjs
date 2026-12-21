import zlib from 'node:zlib';
import { N_, masterUrl, KnxprojFileError, readZipDirectory, readZipEntry, MASTER_MAX_BYTES } from '../bridge/editor-core.mjs';
import { MANUAL_INVALID } from '../bridge/server-master.mjs';
import { etsPackage, packMaster, packageSchema } from '../plant/knxprod-ets-package.mjs';
import { ControlError } from './control-error.mjs';

export const codec = {
  inflateRaw: (b, size) => zlib.inflateRawSync(b, size === undefined ? {} : { maxOutputLength: Math.max(1, size) }),
  deflateRaw: (b) => zlib.deflateRawSync(b),
  crc32: (b) => zlib.crc32(b) >>> 0,
};

export const masterFileOf = (schema) => `shared/master/project-${Number(schema)}.xml`;

export class MasterUnavailableError extends ControlError {
  constructor(schema, reason) {
    const r = String(reason);
    const params = { schema: String(schema), reason: r, url: masterUrl(schema), file: masterFileOf(schema) };
    if (r === 'unreadable') {
      super('masterUnavailable', N_('Der Zwischenspeicher des offiziellen KNX-Masters (Schema {schema}, {file} im Datenordner) ist gerade nicht lesbar – es wurde nichts geändert. Bitte später erneut versuchen.'), params, 503);
    } else if (r.startsWith(`${MANUAL_INVALID}:`)) {
      params.reason = r.slice(MANUAL_INVALID.length + 1);
      super('masterUnavailable', N_('Die von Hand abgelegte Datei {file} im Datenordner ist kein gültiger KNX-Master für Schema {schema} ({reason}) – sie wurde nicht verändert. Bitte durch die Datei von {url} ersetzen und erneut versuchen.'), params, 503);
    } else {
      super('masterUnavailable', N_('Der offizielle KNX-Master (knx_master.xml, Schema {schema}) ist nicht verfügbar ({reason}): Er wird für die ETS-Fassung der Testgeräte gebraucht und kommt von {url}. Ohne Internet die Datei dort laden und unter Einstellungen → KNX-Master hochladen (oder als {file} im Datenordner ablegen), dann erneut versuchen.'), params, 503);
    }
  }
}

const SCHEMA_UNKNOWN = () => new ControlError('schemaUnknown', N_('Das Schema der Datei ist nicht zu bestimmen (Namensraum der Hardware.xml) – die ETS-Fassung ist nicht möglich.'), null, 422);

export function masterOfKnxprod(bytes) {
  try {
    const fail = (code, text, params) => new KnxprojFileError(code, text, params);
    const e = readZipDirectory(bytes, { fail }).find((x) => !x.dir && x.name.replace(/\\/g, '/') === 'knx_master.xml');
    if (!e || e.size > MASTER_MAX_BYTES) return null;
    return readZipEntry(bytes, e, { codec, fail });
  } catch { return null; }
}

export function createEtsPackager({ masterSource = null } = {}) {
  const kept = new Map();
  const stampOf = (schema) => { try { return masterSource?.stamp?.(schema) ?? null; } catch { return null; } };

  async function load(schema) {
    let r = { master: null, error: 'offline' };
    try { if (masterSource) r = await masterSource.official(schema); } catch (e) { r = { master: null, error: e?.extra?.code === 'masterUnreadable' ? 'unreadable' : (e?.message ?? String(e)) }; }
    if (!r?.master) throw new MasterUnavailableError(schema, r?.error ?? 'offline');
    const data = new Uint8Array(r.master.data);
    return { sha256: r.master.sha256, data, raw: packMaster(data, codec) };
  }

  async function masterOf(schema, masters = null) {
    if (masters?.has(schema)) return masters.get(schema);
    let k = kept.get(schema);
    if (k && k.stamp !== stampOf(schema)) { kept.delete(schema); k = undefined; }
    if (!k) {
      const mine = { promise: load(schema), stamp: stampOf(schema) };
      k = mine;
      kept.set(schema, mine);
      mine.promise.then(() => { if (mine.stamp === null) mine.stamp = stampOf(schema); }, () => { if (kept.get(schema) === mine) kept.delete(schema); });
    }
    const m = await k.promise;
    masters?.set(schema, m);
    return m;
  }

  async function pack(bytes, { masters = null } = {}) {
    const schema = packageSchema(bytes, { codec });
    if (schema === null) {
      try { etsPackage(bytes, { master: new Uint8Array(), codec }); } catch (e) {
        if (e instanceof KnxprojFileError && e.code === 'masterInvalid') throw SCHEMA_UNKNOWN();
        throw e;
      }
      throw SCHEMA_UNKNOWN();
    }
    const m = await masterOf(schema, masters);
    return etsPackage(bytes, { master: m.data, masterRaw: m.raw, codec });
  }

  function forget(schema) { kept.delete(Number(schema)); }

  return { pack, masterOf, forget };
}
