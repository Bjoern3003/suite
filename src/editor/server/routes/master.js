import multer from 'multer';
import { MASTER_SCHEMAS, MASTER_MAX_BYTES, masterCheckText, masterLoadFailure } from '../../../shared/core/knxproj-master.js';
import { N_ } from '../../../shared/core/i18n.js';
import { StoreError } from '../store/projects.js';
import { handle, CONTENT_HEADERS } from './kit.js';

const publicEntry = (e) => (e ? { schema: e.schema, present: true, version: e.version, size: e.size, fetchedAt: e.fetchedAt } : null);

function reasonError(reason, schema, fromUrl = false) {
  if (reason === 'schema') return new StoreError(fromUrl ? 400 : 422, N_('Dieses Schema wird nicht unterstützt (Schema {schema}).'), { code: 'schema', reason }, { schema });
  if (reason === 'noCache') return new StoreError(409, N_('Es gibt keinen Zwischenspeicher für Stammdaten (kein Datenordner).'), { code: 'noCache', reason });
  const { text, params } = masterCheckText(reason);
  return new StoreError(422, text, { code: reason, reason }, params ?? {});
}

function versionError(r) {
  const extra = { code: r.reason, reason: r.reason, schema: r.schema, version: r.version, currentVersion: r.currentVersion };
  return r.reason === 'same'
    ? new StoreError(409, N_('Für Schema {schema} ist diese Version ({version}) bereits vorhanden.'), extra, { schema: r.schema, version: r.version })
    : new StoreError(409, N_('Für Schema {schema} ist bereits eine neuere Version vorhanden ({currentVersion}); die Datei hat Version {version}.'), extra, { schema: r.schema, currentVersion: r.currentVersion, version: r.version });
}

export function masterRoutes(app, { source }) {
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MASTER_MAX_BYTES, files: 1 } });
  const schemaOf = (req) => {
    const s = /^\d+$/.test(req.params.schema) ? Number(req.params.schema) : NaN;
    if (!MASTER_SCHEMAS.includes(s)) throw reasonError('schema', req.params.schema, true);
    return s;
  };

  app.get('/api/master', handle((req, res) => {
    const have = new Map(source.list().map((e) => [e.schema, e]));
    res.json({
      schemas: MASTER_SCHEMAS.map((schema) => publicEntry(have.get(schema)) ?? { schema, present: false }),
      maxBytes: MASTER_MAX_BYTES,
    });
  }));

  const single = (req, res, next) => upload.single('file')(req, res, (err) => {
    if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') return next(new StoreError(413, N_('Der Inhalt ist zu groß (höchstens {max} Byte)'), { code: 'tooLarge' }, { max: MASTER_MAX_BYTES }));
    return next(err);
  });
  app.post('/api/master', single, handle((req, res) => {
    if (!req.file) throw new StoreError(400, N_('Es wurde keine Datei hochgeladen.'), { code: 'noFile', reason: 'noFile' });
    const r = source.put(req.file.buffer);
    if (!r.ok) throw (r.reason === 'same' || r.reason === 'older' ? versionError(r) : reasonError(r.reason, r.schema));
    res.json({ written: true, schema: r.schema, version: r.version, present: r.present, currentVersion: r.currentVersion, relation: r.relation, entry: publicEntry(r.entry) });
  }));

  app.post('/api/master/:schema/load', handle(async (req, res) => {
    const schema = schemaOf(req);
    const r = await source.load(schema);
    if (!r.ok) {
      if (r.reason === 'noCache') throw reasonError('noCache');
      const f = masterLoadFailure({ ...r, schema });
      throw new StoreError(f.status, f.text, { code: f.code, ...f.extra }, f.params);
    }
    res.json({ ...publicEntry(r.entry), changed: r.changed, replaced: r.replaced });
  }));

  app.get('/api/master/:schema', handle((req, res) => {
    const r = source.read(schemaOf(req));
    if (!r.ok) {
      if (r.reason === 'noCache') throw reasonError('noCache');
      throw new StoreError(404, N_('Für Schema {schema} ist kein Master gespeichert.'), { code: 'notFound' }, { schema: req.params.schema });
    }
    res.set({ 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `attachment; filename="knx_master_${r.entry.schema}.xml"`, 'Cache-Control': 'no-store', ...CONTENT_HEADERS });
    res.send(Buffer.from(r.data));
  }));

  app.delete('/api/master/:schema', handle((req, res) => {
    const r = source.remove(schemaOf(req));
    if (r.reason === 'noCache') throw reasonError('noCache');
    res.json({ removed: r.removed });
  }));
}
