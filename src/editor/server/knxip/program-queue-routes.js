import express from 'express';
import { N_ } from '../../../shared/core/i18n.js';
import { isProgramAction } from '../../../shared/core/program-jobs.js';
import { JOB_ID_RE } from '../../../shared/core/import-jobs.js';
import { DATA_BYTES } from '../../core/symbol-format.js';

export const QUEUE_PATH = '/api/diagnostics/device/program/queue';
const DEVICES_MAX = 2000;
const TEXT_MAX = 200;
const FINISHED_STATES = new Set(['done', 'cancelled', 'skipped', 'error']);

const isText = (v, max = TEXT_MAX) => typeof v === 'string' && v.length <= max;
const isId = (v) => isText(v) && v !== '';
const SYMBOL_B64 = /^[A-Za-z0-9+/]{683}=$/;
const isMask = (v) => Number.isInteger(v) && v >= 0 && v <= 0xffff;
const shown = (v) => (typeof v === 'string' ? v.slice(0, TEXT_MAX) : '');

function deviceOf(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d) || !isId(d.id)) return null;
  for (const k of ['label', 'address', 'name']) if (d[k] !== undefined && d[k] !== null && typeof d[k] !== 'string') return null;
  if (d.mask !== undefined && d.mask !== null && !isMask(d.mask)) return null;
  return {
    id: d.id, label: shown(d.label), address: shown(d.address), name: shown(d.name),
    ...(d.offer && typeof d.offer === 'object' && { offer: { usable: d.offer.usable === true } }),
    ...(typeof d.adr === 'boolean' && { adr: d.adr }),
    ...(d.coupler === true && { coupler: true }),
    ...(d.segmentCoupler === true && { segmentCoupler: true }),
    ...(isMask(d.mask) && { mask: d.mask }),
  };
}

function oldIasOf(v) {
  if (v === undefined || v === null) return null;
  if (typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (!isId(k) || !isText(x, 40)) return undefined;
    out[k] = x;
  }
  return out;
}

function symbolsOf(list, count) {
  if (!Array.isArray(list) || !list.length || list.length > count) return null;
  const seen = new Set();
  const out = [];
  for (const s of list) {
    if (!Number.isInteger(s?.slot) || s.slot < 0 || s.slot >= count || seen.has(s.slot) || typeof s.data !== 'string' || !SYMBOL_B64.test(s.data)) return null;
    const data = Uint8Array.from(Buffer.from(s.data, 'base64'));
    if (data.length !== DATA_BYTES) return null;
    seen.add(s.slot);
    out.push({ slot: s.slot, data });
  }
  return out;
}

export function programQueueRoutes(app, { queue, symbolsWrite = null, editGuard = null, projectExists = null, projectLocked = null, lockedError = null, serverId = null }) {
  const json = express.json({ limit: '1mb', type: 'application/json' });
  const bodyOf = (req) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});
  const invalid = (req, res, text) => res.status(400).json({ error: req.t(text), code: 'invalid' });
  const noProject = (req, res) => res.status(404).json({ error: req.t(N_('Projekt nicht gefunden.')), code: 'notFound' });
  const noEntry = (req, res) => res.status(404).json({ error: req.t(N_('Auftrag nicht gefunden.')), code: 'notFound' });
  const noQuestion = (req, res) => res.status(409).json({ error: req.t(N_('Der Auftrag stellt gerade keine Frage.')), code: 'noQuestion' });
  const exists = (prj) => isId(prj) && (!projectExists || projectExists(prj));
  const locked = (prj) => { try { return !!projectLocked?.(prj); } catch { return true; } };

  const visible = () => {
    const seen = new Map();
    return (e) => {
      if (!seen.has(e.project)) seen.set(e.project, exists(e.project) && !locked(e.project));
      return seen.get(e.project);
    };
  };
  const stand = () => { const s = queue.state(); return { server: serverId, entries: s.entries.filter(visible()), historyRev: s.historyRev }; };
  const historyOf = () => { const h = queue.history(); return { historyRev: h.historyRev, history: h.history.filter(visible()) }; };

  const allowed = (req, res, prj, missing = noProject) => {
    if (!exists(prj)) { missing(req, res); return false; }
    if (locked(prj)) { res.status(423).json({ error: req.t(N_('Das Projekt ist verschlüsselt und gesperrt – bitte mit dem Projektpasswort öffnen.')), code: 'locked', ...lockedError?.(prj).extra }); return false; }
    try { editGuard?.(req, prj); } catch (e) {
      if (typeof e?.translate === 'function' && Number.isInteger(e.status)) { res.status(e.status).json({ error: e.translate(req.t), ...e.extra }); return false; }
      throw e;
    }
    return true;
  };
  const entryRoute = (fn) => (req, res) => {
    const id = req.params.id;
    const prj = isId(id) ? queue.projectOf(id) : null;
    if (prj === null || prj === undefined) return noEntry(req, res);
    if (!allowed(req, res, prj, noEntry)) return;
    fn(req, res, id);
  };
  const safe = (fn) => (req, res) => {
    try { fn(req, res); } catch (e) {
      console.error(e);
      if (!res.headersSent) res.status(500).json({ error: req.t(N_('Interner Fehler: {detail}'), { detail: String(e?.message ?? e) }) });
    }
  };

  app.get(QUEUE_PATH, safe((req, res) => { res.set('Cache-Control', 'no-store').json(stand()); }));
  app.get(`${QUEUE_PATH}/history`, safe((req, res) => { res.set('Cache-Control', 'no-store').json(historyOf()); }));

  const batchOk = (v) => v === undefined || v === null || (typeof v === 'string' && JOB_ID_RE.test(v));
  const startedOf = (res, project, started) => res.status(202).json({ ...stand(), started: started.filter((e) => e.project === project).map((e) => e.id) });
  app.post(QUEUE_PATH, json, safe((req, res) => {
    const b = bodyOf(req);
    const project = typeof b.project === 'string' ? b.project : '';
    if (!allowed(req, res, project)) return;
    if (!isProgramAction(b.action)) return invalid(req, res, N_('Ungültige Angabe „action“.'));
    const devices = Array.isArray(b.devices) && b.devices.length <= DEVICES_MAX ? b.devices.map(deviceOf) : null;
    if (!devices?.length || devices.some((d) => d === null)) return invalid(req, res, N_('Ungültige Angabe „devices“.'));
    if (!batchOk(b.batch)) return invalid(req, res, N_('Ungültige Angabe „batch“.'));
    const oldIas = oldIasOf(b.oldIas);
    if (oldIas === undefined) return invalid(req, res, N_('Ungültige Angabe „oldIas“.'));
    const projectName = shown(b.projectName);
    startedOf(res, project, queue.start({ project, projectName, action: b.action, devices, oldIas, batch: b.batch ?? null }));
  }));

  if (symbolsWrite) {
    app.post(`${QUEUE_PATH}/symbols`, express.json({ limit: '64kb', type: 'application/json' }), safe((req, res) => {
      const b = bodyOf(req);
      const project = typeof b.project === 'string' ? b.project : '';
      if (!allowed(req, res, project)) return;
      const device = deviceOf(b.device);
      if (!device) return invalid(req, res, N_('Ungültige Angabe „device“.'));
      if (!batchOk(b.batch)) return invalid(req, res, N_('Ungültige Angabe „batch“.'));
      const target = symbolsWrite.check(project, device.id, b.extension);
      if (target.code === 'notFound') return res.status(404).json({ error: req.t(N_('Gerät nicht gefunden.')), code: 'notFound' });
      if (target.code === 'extension') return invalid(req, res, N_('Ungültige Angabe „extension“.'));
      if (target.code === 'noAddress') return res.status(409).json({ error: req.t(N_('Das Gerät hat keine physikalische Adresse.')), code: 'noAddress' });
      const symbols = symbolsOf(b.symbols, target.count);
      if (!symbols) return invalid(req, res, N_('Ungültige Angabe „symbols“.'));
      if (!queue.hasBatch(b.batch) && queue.deviceOpen(project, device.id)) return res.status(409).json({ error: req.t(N_('Das Gerät wird gerade programmiert.')), code: 'deviceBusy' });
      startedOf(res, project, queue.startTask({ project, projectName: shown(b.projectName), action: 'symbols-write', device, data: { extension: b.extension, symbols }, batch: b.batch ?? null }));
    }));
  }

  app.delete(QUEUE_PATH, safe((req, res) => {
    const project = req.query.project;
    if (!isId(project)) return invalid(req, res, N_('Ungültige Angabe „project“.'));
    if (!allowed(req, res, project)) return;
    queue.cancelProject(project);
    res.json(stand());
  }));

  app.delete(`${QUEUE_PATH}/entries/:id`, safe(entryRoute((req, res, id) => { queue.cancel(id); res.json(stand()); })));

  app.post(`${QUEUE_PATH}/entries/:id/answer`, json, safe(entryRoute((req, res, id) => {
    const answer = bodyOf(req).answer;
    if (answer !== 'yes' && answer !== 'no') return invalid(req, res, N_('Ungültige Angabe „answer“.'));
    if (!queue.answer(id, answer === 'yes')) return noQuestion(req, res);
    res.json(stand());
  })));

  app.post(`${QUEUE_PATH}/entries/:id/serial`, json, safe(entryRoute((req, res, id) => {
    if (!queue.useSerial(id, { all: bodyOf(req).all === true })) return noQuestion(req, res);
    res.json(stand());
  })));

  app.post(`${QUEUE_PATH}/entries/:id/dismiss`, safe(entryRoute((req, res, id) => { queue.dismiss(id); res.json(stand()); })));

  app.delete(`${QUEUE_PATH}/history`, safe((req, res) => {
    const { project, state, entry } = req.query;
    if (!isId(project)) return invalid(req, res, N_('Ungültige Angabe „project“.'));
    if (state !== undefined && !FINISHED_STATES.has(state)) return invalid(req, res, N_('Ungültige Angabe „state“.'));
    if (entry !== undefined && !isId(entry)) return invalid(req, res, N_('Ungültige Angabe „entry“.'));
    if (!allowed(req, res, project)) return;
    queue.clearHistory({ project, state: state ?? null, entry: entry ?? null });
    res.set('Cache-Control', 'no-store').json(historyOf());
  }));
}
