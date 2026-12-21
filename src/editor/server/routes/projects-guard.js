import { StoreError, ID_RE } from '../store/projects.js';
import { parseStepHeader } from '../store/projects/history.js';
import { N_ } from '../../../shared/core/i18n.js';
import { sendError, windowOf, opOf, RequestAborted } from './kit.js';

const P = '/api/projects';
const NOT_RECORDED = /^\/history\//i;

const PRODUCT_DATA = /^\/(model|icon|baggage|help)\/[^/]+\/[^/]+(\/.*)?$/;
const APP_CHANGE_FREE = /^\/devices\/[^/]+\/application\/jobs\/[^/]+$/i;
const UPGRADE_FREE = /^\/upgrade\/jobs\/[^/]+$/;
export const PREPARE_FREE = [
  ['POST', /^\/prepare$/], ['GET', /^\/prepare\/jobs\/[^/]+$/], ['DELETE', /^\/prepare\/jobs\/[^/]+$/],
  ['GET', /^\/cover$/], ['HEAD', /^\/cover$/], ['GET', /^\/last-values$/],
  ['POST', /^\/edit-session(\/heartbeat|\/release)?$/],
  ['POST', /^\/(lock|close)$/], ['DELETE', /^\/?$/],
  ['POST', /^\/password(\/jobs)?$/], ['GET', /^\/password\/jobs\/[^/]+$/], ['DELETE', /^\/password\/jobs\/[^/]+$/],
  ['POST', /^\/snapshots\/[^/]+\/[^/]+\/restore\/jobs$/], ['GET', /^\/restore\/jobs\/[^/]+$/], ['DELETE', /^\/restore\/jobs\/[^/]+$/],
  ['POST', /^\/upgrade-(schema|ets6)$/],
];
export const LOCK_FREE = [
  ['POST', /^\/unlock$/],
  ['POST', /^\/lock$/],
  ['POST', /^\/close$/],
  ['POST', /^\/password(\/jobs)?$/],
  ['GET', /^\/password\/jobs\/[^/]+$/],
  ['GET', UPGRADE_FREE],
  ['DELETE', UPGRADE_FREE],
  ['DELETE', /^\/password\/jobs\/[^/]+$/],
  ['DELETE', /^\/?$/],
  ['GET', /^\/cover$/],
  ['HEAD', /^\/cover$/],
  ['GET', PRODUCT_DATA],
  ['HEAD', PRODUCT_DATA],
  ['POST', /^\/edit-session\/release$/],
];

export const EDIT_FREE = [
  ['POST', /^\/unlock$/],
  ['POST', /^\/close$/],
  ['POST', /^\/edit-session(\/heartbeat|\/release)?$/],
  ['POST', /^\/export$/],
  ['POST', /^\/share$/],
  ['POST', /^\/(export|share)\/jobs$/],
  ['DELETE', /^\/(export|share)\/jobs\/[^/]+$/],
  ['PUT', /^\/view$/],
  ['POST', /^\/duplicate$/],
  ['POST', /^\/backups$/],
  ['POST', /^\/catalog\/[^/]+\/global$/],
  ['POST', /^\/keyring$/],
  ['POST', /^\/devices\/[^/]+\/tunnels\/[^/]+\/keyring$/],
  ['POST', /^\/devices\/[^/]+\/application\/check(\/jobs)?$/],
  ['DELETE', /^\/devices\/[^/]+\/application\/check\/jobs\/[^/]+$/],
  ['POST', /^\/prepare$/],
  ['DELETE', /^\/prepare\/jobs\/[^/]+$/],
  ['POST', /^\/group-addresses\/references$/],
  ['POST', /^\/devices\/[^/]+\/device-bus\/[a-z-]+$/],
  ['DELETE', /^\/last-values$/],
  ['POST', /^\/group-addresses\/import\/plan$/],
];
export const projectReplacedError = () => new StoreError(409, 'Das Projekt wurde inzwischen ersetzt oder zurückgesetzt – die Änderung wurde nicht übernommen.', { code: 'projectReplaced' });
const aborted = (req, res) => res?.destroyed === true || req.socket?.destroyed === true;
export const projectExportingError = () => new StoreError(409, 'Das Projekt wird gerade exportiert – es lässt sich danach wieder öffnen und bearbeiten.', { code: 'projectExporting' });
export const deviceBusyError = () => new StoreError(409, 'Das Gerät wird gerade programmiert – es lässt sich danach wieder bearbeiten.', { code: 'deviceBusy' });
export const PROGRAM_FIELDS = ['address', 'index', 'line', 'serialNumber', 'item', 'productRef', 'ipConfig', 'secureCommissioning', 'secureTunneling', 'ipSecurity', 'assignedIp', 'unicastBroadcastBlocking', 'rfRetransmitter'];
const AHEAD_ROUTES = [
  ['PUT', /^\/devices\/[^/]+\/state\/?$/i],
  ['POST', /^\/devices\/?$/i],
  ['POST', /^\/devices\/[^/]+\/links\/?$/i],
  ['DELETE', /^\/devices\/[^/]+\/links\/[^/]+(?:\/[^/]+)?\/?$/i],
  ['PATCH', /^\/devices\/[^/]+\/links\/[^/]+\/[^/]+\/?$/i],
  ['POST', /^\/links\/batch\/?$/i],
];
const DEVICE_BUSY_RE = /^\/devices\/([^/]+)\/(?:state|links|coms|application|reconstruct)(?:\/|$)/i;
export const isEditFree = (method, sub) => method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || EDIT_FREE.some(([m, re]) => m === method && re.test(sub));

export function projectGuards({ app, projects, deviceBusy, exportLock }) {
  const writing = new Map();
  const writesRunning = (prj) => writing.get(prj) ?? 0;
  const busyGuard = (check) => (req, res, next) => { try { check(req); next(); } catch (e) { sendError(req, res, e); } };
  const guardDevice = (prj, dev) => { if (deviceBusy?.(prj, dev)) throw deviceBusyError(); };
  const idsBelow = (node, id) => {
    const out = new Set();
    const walk = (n, inside) => {
      if (Array.isArray(n)) { for (const x of n) walk(x, inside); return; }
      if (!n || typeof n !== 'object') return;
      const here = inside || n.id === id;
      if (here && typeof n.id === 'string') out.add(n.id);
      for (const v of Object.values(n)) if (v && typeof v === 'object') walk(v, here);
    };
    walk(node, false);
    return out;
  };
  const guardGroup = (prj, id) => {
    const project = projects.readProjectShared(prj);
    const ids = idsBelow(project.groupAddresses, id);
    ids.add(id);
    for (const d of project.devices ?? []) if (Object.values(d.links ?? {}).some((l) => l.some((g) => ids.has(g)))) guardDevice(prj, d.id);
  };

  app.param('prj', function guardProject(req, res, next, prj) {
    if (!ID_RE.test(prj)) return res.status(400).json({ error: req.t('Ungültige Projektkennung.') });
    if (!projects.exists(prj)) return res.status(404).json({ error: req.t('Projekt nicht gefunden.') });
    const base = `${P}/${prj}`.toLowerCase();
    const lower = req.path.toLowerCase();
    const inside = lower === base || lower.startsWith(`${base}/`);
    const sub = inside ? req.path.slice(base.length) : null;
    if (inside && !isEditFree(req.method, sub)) {
      if (aborted(req, res)) return undefined;
      if (!req.aheadWaited && !req.aheadSlot) {
        if (AHEAD_ROUTES.some(([m, re]) => m === req.method && re.test(sub))) {
          const slot = projects.aheadSlot?.(prj);
          if (slot) { req.aheadSlot = slot; req.aheadEpoch = projects.aheadEpoch?.(prj) ?? 0; res.on('finish', slot.free); res.on('close', slot.free); }
        } else {
          const tail = projects.aheadTail?.(prj);
          if (tail) { req.aheadWaited = true; tail.then(() => guardProject(req, res, next, prj)).catch((e) => sendError(req, res, e)); return undefined; }
        }
      }
    }
    const whilePreparing = sub !== null && projects.prepareHeld?.(prj) && PREPARE_FREE.some(([m, re]) => m === req.method && re.test(sub));
    if (!whilePreparing && !((req.method === 'GET' || req.method === 'DELETE') && sub !== null && UPGRADE_FREE.test(sub))) { const busy = projects.workLockError?.(prj); if (busy) return sendError(req, res, busy); }
    const releaseOnly = req.method === 'POST' && sub === '/edit-session/release';
    if (!releaseOnly && !(sub !== null && (((req.method === 'GET' || req.method === 'DELETE') && APP_CHANGE_FREE.test(sub)) || (req.method === 'POST' && sub === '/edit-session/heartbeat')))) {
      const busy = projects.appChangeLockError?.(prj);
      if (busy) return sendError(req, res, busy);
    }
    if (!req.get('X-OpenKNX-Background') && !(sub !== null && /^\/edit-session\/(heartbeat|release)$/.test(sub))) { const at = projects.activityNow(); projects.touchActivity(prj, at); res.on('finish', () => projects.touchActivity(prj, at)); }
    if (inside && req.method === 'POST' && sub === '/edit-session/heartbeat' && projects.closedFor(prj, windowOf(req))) return sendError(req, res, projects.closedError(prj));
    if (!(sub !== null && LOCK_FREE.some(([m, re]) => m === req.method && re.test(sub))) && projects.lockState(prj).locked) {
      try { projects.getProject(prj); } catch (e) { return sendError(req, res, e); }
    }
    if (inside && req.method === 'POST' && (sub === '/edit-session' || sub === '/close') && exportLock?.active(prj)) return sendError(req, res, projectExportingError());
    if (inside && !isEditFree(req.method, sub)) {
      writing.set(prj, writesRunning(prj) + 1);
      let counted = true;
      const done = () => { if (!counted) return; counted = false; const n = writesRunning(prj) - 1; if (n > 0) writing.set(prj, n); else writing.delete(prj); };
      res.on('finish', done);
      res.on('close', done);
      if (exportLock?.active(prj)) return sendError(req, res, projectExportingError());
      try { projects.guardEdit(prj, windowOf(req)); } catch (e) {
        if (e?.extra?.code === 'editLocked' && req.method === 'POST' && /^\/upgrade-(schema|ets6)$/.test(sub)) {
          return sendError(req, res, new StoreError(409, N_('Das Projekt wird in einem anderen Fenster bearbeitet – dort muss es zuerst geschlossen werden, bevor das Schema angehoben werden kann.'), { code: 'upgradeEditLocked', prj }));
        }
        return sendError(req, res, e);
      }
      const busyDev = DEVICE_BUSY_RE.exec(sub)?.[1];
      if (busyDev && deviceBusy?.(prj, decodeURIComponent(busyDev))) return sendError(req, res, deviceBusyError());
      if (!NOT_RECORDED.test(sub)) return projects.historyScope({ prj, win: windowOf(req), op: opOf(req), step: parseStepHeader(req.get('X-OpenKNX-Step')), method: req.method, sub }, res, next);
    }
    next();
  });
  const aheadRun = (req, wait, core, extra = null) => {
    const epoch = req.aheadEpoch ?? projects.aheadEpoch?.(req.params.prj) ?? 0;
    return projects.aheadTurn(req.params.prj, wait, (waited) => {
      if (waited) {
        if (aborted(req, req.res)) throw new RequestAborted();
        recheck(req, extra, epoch);
      }
      return core();
    }, req.aheadSlot ?? null);
  };
  function recheck(req, extra, epoch) {
    const prj = req.params.prj;
    const busy = projects.workLockError?.(prj) ?? projects.appChangeLockError?.(prj);
    if (busy) throw busy;
    if (projects.lockState(prj).locked) projects.getProject(prj);
    if ((projects.aheadEpoch?.(prj) ?? 0) !== epoch) throw projectReplacedError();
    if (exportLock?.active(prj)) throw projectExportingError();
    projects.guardEdit(prj, windowOf(req));
    const base = `${P}/${prj}`.toLowerCase();
    const busyDev = DEVICE_BUSY_RE.exec(req.path.slice(base.length))?.[1];
    if (busyDev && deviceBusy?.(prj, decodeURIComponent(busyDev))) throw deviceBusyError();
    extra?.(req);
  }
  return { busyGuard, guardDevice, guardGroup, writesRunning, aheadRun };
}
