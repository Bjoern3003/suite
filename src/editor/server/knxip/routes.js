import express from 'express';
import { DiscoveryBusy, InvalidTargets } from '../../../shared/server/knxip/discovery.js';
import { BusError } from './bus.js';
import { StoreError } from '../store/projects.js';
import { ConnectionError } from '../../../shared/server/knxip/connections.js';
import { sharedEventLog } from './connection-log.js';
import { validProjectChoice } from './project-connections.js';
import { createOperationLinks } from './operation-links.js';
import { CLOUD_ERROR_TEXT, cloudSerialOf } from '../../../shared/core/cloud-connect.js';
import { USB_ERROR_TEXT, usbIdOf, usbKey } from '../../../shared/core/usb-connect.js';
import { createConnectionTester, accessCandidatesFor } from '../../../shared/server/knxip/connection-test.js';
import { isRouterTunnel, routingSecuredBySearch, CONNECTION_AUTO } from '../../../shared/core/knxip.js';
import { readKeyring, KeyringReadError } from '../../../shared/server/knx-secure/keyring.js';
import { CloudTokenError, MAX_TOKEN } from './cloud-tokens.js';
import { createSecureAccessSessionApi, unlockKeyringFor } from '../../../shared/server/knxip/secure-access-session-api.js';
import { applyParams } from '../../../shared/core/memory.js';
import { LineScanError } from './line-scan.js';
import { jobTag, jobWish } from '../routes/kit.js';
import { DeviceError } from './device.js';
import { ProgModeSearchError } from './progmode.js';
import { DeviceBusError } from './device-bus.js';
import { N_ } from '../../../shared/core/i18n.js';
import { ProgModeError } from '../../../shared/core/prog-mode.js';
import { ProgramError } from '../../core/program-plan.js';
import { LoadRunError } from '../../core/load-run.js';
import { IaProgramError } from '../../../shared/core/ia-program.js';
import { DeviceResetError } from '../../../shared/core/device-reset.js';
import { GroupSendError } from './group-send.js';
import { onlineRoutes } from './online-routes.js';
import { programQueueRoutes } from './program-queue-routes.js';
import { MonitorRegistryError, validMonitorId, MONITOR_MODES } from './monitor-registry.js';
import { createTestRuns, TestRunError } from './test-runs.js';

const projectIdOf = (b) => (typeof b.project === 'string' && b.project.length <= 200 ? b.project : null);

export function busFailure(req, e) {
  if (Object.hasOwn(CLOUD_ERROR_TEXT, e.code)) return { status: 502, error: req.t(CLOUD_ERROR_TEXT[e.code], { detail: e.detail || '?' }), code: e.code };
  if (Object.hasOwn(USB_ERROR_TEXT, e.code)) return { status: 409, error: req.t(USB_ERROR_TEXT[e.code], { detail: e.detail || '?' }), code: e.code };
  switch (e.code) {
    case 'passive': return { status: 409, error: req.t('Im Busmonitor wird nichts gesendet.'), code: 'busmonitorActive' };
    case 'notConnected': case 'none': return { status: 409, error: req.t('Keine Verbindung zum Bus.'), code: e.code };
    case 'addressInUse': return { status: 409, error: req.t('Die Absenderadresse {address} wird von einem anderen Gerät oder Programm genutzt – bitte erneut starten, der Editor nimmt dann die nächste freie.', { address: e.detail || '?' }), code: e.code, detail: e.detail };
    case 'noFreeAddress': return { status: 409, error: req.t('Im Backbone 0.0.x ist keine freie Absenderadresse zu finden.'), code: e.code };
    case 'closed': return { status: 502, error: req.t('Die Verbindung wurde beendet.'), code: e.code };
    case 'ownAddress': return { status: 502, error: req.t('Die Absenderadresse im Backbone 0.0.x konnte nicht ermittelt werden.'), code: e.code };
    case 'frameNotAllowed': return { status: 409, error: req.t('Dieser Rahmen darf nicht gesendet werden.'), code: e.code };
    case 'targetInUse': return { status: 409, error: req.t('Mit diesem Gerät besteht über dieselbe Schnittstelle schon eine Verbindung eines anderen Auftrags.'), code: e.code, detail: e.detail };
    case 'routingKeyMissing': return { status: 409, error: req.t('Das Routing ist gesichert (KNX IP Secure), es fehlt der Backbone Key.'), code: e.code };
    case 'secureNoAccess': return { status: 409, error: req.t('Die Schnittstelle ist gesichert (KNX IP Secure) – für sie sind keine Zugangsdaten hinterlegt.'), code: e.code };
    case 'secureNeedsTcp': return { status: 409, error: req.t('Der Tunnel ist gesichert (KNX IP Secure) und geht nur über TCP – Protokoll auf TCP oder Automatisch stellen.'), code: e.code };
    case 'secureLogin': return { status: 409, error: req.t('Anmeldung an der gesicherten Schnittstelle fehlgeschlagen – Benutzer oder Passwort stimmen nicht.'), code: e.code };
    case 'secureServer': return { status: 409, error: req.t('Die Schnittstelle weist sich nicht mit dem hinterlegten Authentifizierungscode aus – der Code oder das Gerät stimmt nicht.'), code: e.code };
    case 'secureSession': return { status: 502, error: req.t('Die gesicherte Sitzung mit der Schnittstelle konnte nicht aufgebaut werden ({detail}).', { detail: e.detail || '?' }), code: e.code };
    default: return null;
  }
}

function groupSendFailure(req, res, e, { read = false } = {}) {
  if (e instanceof GroupSendError) {
    const x = e.extra;
    const text = {
      busy: () => req.t('Es läuft bereits ein gesicherter Sende- oder Lesevorgang.'),
      none: () => req.t('Keine Verbindung gewählt oder gefunden – siehe die Verbindungsauswahl.'),
      busmonitorActive: () => req.t('Im Busmonitor wird nichts gesendet.'),
      noDevice: () => (read ? req.t('Für die gesicherte Gruppenadresse {ga} gibt es kein Gerät, das im Namen des Editors lesen kann (sicher geladen, mit Gruppenschlüssel). Es wurde nichts gesendet.', { ga: x.ga }) : req.t('Für die gesicherte Gruppenadresse {ga} gibt es kein Gerät, das im Namen des Editors senden kann (sicher geladen, mit Gruppenschlüssel). Es wurde nichts gesendet.', { ga: x.ga })),
      secureApduTooSmall: () => req.t('Der Weg zum Gerät erlaubt zu kleine Telegramme für die gesicherte Übertragung (APDU {apdu}, nötig {minimum}). Es wurde nichts gesendet.', { apdu: x.apdu, minimum: x.minimum }),
      unreachable: () => (read ? req.t('Kein Gerät hat die gesicherte Gruppenadresse {ga} gelesen: {devices} antworten nicht oder der Tool Key passt nicht. Es wurde nichts gesendet.', { ga: x.ga, devices: (x.devices ?? []).join(', ') }) : req.t('Kein Gerät hat die gesicherte Gruppenadresse {ga} gesendet: {devices} antworten nicht oder der Tool Key passt nicht. Es wurde nichts gesendet.', { ga: x.ga, devices: (x.devices ?? []).join(', ') })),
      rejected: () => (read ? req.t('Das Gerät {device} hat den Auftrag, die Gruppenadresse {ga} zu lesen, abgelehnt: {name}. Es wurde nichts gesendet.', { device: x.device, ga: x.ga, name: x.returnName }) : req.t('Das Gerät {device} hat den Auftrag, auf die Gruppenadresse {ga} zu senden, abgelehnt: {name}. Es wurde nichts gesendet.', { device: x.device, ga: x.ga, name: x.returnName })),
    }[e.code] ?? (() => e.message);
    return res.status(e.status).json({ error: text(), code: e.code, ...(x.returnCode !== undefined && { returnCode: x.returnCode }), ...(x.device !== undefined && { device: x.device }) });
  }
  if (e instanceof BusError) {
    const known = busFailure(req, e);
    if (known) return res.status(known.status).json({ error: known.error, code: known.code, ...(known.detail !== undefined && { detail: known.detail }) });
    return res.status(e.code === 'timeout' ? 504 : 502).json({ error: req.t('Fehler bei der Verbindung zum Bus ({detail}).', { detail: e.detail || e.code }), code: e.code });
  }
  return res.status(500).json({ error: req.t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }) });
}

const PAGE_DEFAULT = 5000;
const PAGE_MAX = 20000;
function telegramPage(monitor, req, known = null) {
  const since = Number(req.query.since) || 0;
  const limit = Math.min(PAGE_MAX, Math.max(1, Math.floor(Number(req.query.limit)) || PAGE_DEFAULT));
  const project = typeof req.query.project === 'string' && req.query.project && req.query.project.length <= 200 ? req.query.project : null;
  const status = known?.(project) ? monitor.status(undefined, { forIa: { project } }) : monitor.status();
  const telegrams = monitor.telegrams(since, limit, { project });
  return { ...status, telegrams, more: telegrams.length > 0 && telegrams.at(-1).id < status.lastId };
}

function fixedRegistry(bus, busmonitor) {
  const items = [['group', bus, 'group'], ['busmon', busmonitor, 'busmon']].filter((x) => x[1]);
  const find = (id) => items.find((x) => x[0] === id);
  return {
    get: (id) => find(id)?.[1] ?? null,
    modeOf: (id) => find(id)?.[2] ?? null,
    list: () => items.map(([id, , mode]) => ({ id, mode })),
    all: () => items.map((x) => x[1]),
    byMode: (mode) => items.filter((x) => x[2] === mode).map((x) => x[1]),
    holders: () => items.map((x) => x[1]),
    touch() {},
    ensure(id, mode) {
      const x = find(id);
      if (x && x[2] === mode) return { inst: x[1], created: false };
      if (x) throw new MonitorRegistryError(409, 'modeMismatch', { id });
      throw new MonitorRegistryError(400, validMonitorId(id) ? 'unsupported' : 'invalidId');
    },
    remove(id) { const b = find(id)?.[1]; if (!b) return false; b.stop(); b.clear?.(); return true; },
  };
}

export function diagnosticsRoutes(app, { discovery, connections, monitor, bus, busmonitor, monitors = null, toolBus = null, toolsBus = null, toolLanes = null, lineScan, device = null, progModeSearch = null, deviceTarget = null, deviceBus = null, deviceBusTarget = null, infoTarget = null, program = null, programHooks = null, programQueue = null, symbolsWrite = null, projectLocked = null, lockedError = null, serverId = null, lastValues = null, projectExists = null, cloudSend = null, groupSend = null, groupSendTargets = null, groupObjects = null, connectionTest = null, routingSecure = null, secureAccess = null, online = null, onlineTarget = null, editGuard = null, log = null, projectConnections = null, multicastOf = null, cloudTokens = null, createRunBus = null, openSecure = null, usbInfo = null }) {
  const json = express.json({ limit: '16kb', type: 'application/json' });
  const registry = monitors ?? fixedRegistry(bus, busmonitor);
  let testRuns = null;
  const groups = () => registry.byMode('group');
  const busmons = () => registry.byMode('busmon');
  app.use('/api/diagnostics', (_req, _res, next) => { monitor?.needUsb?.(); next(); });
  app.get('/api/diagnostics/interfaces', (req, res) => {
    try { res.json(discovery.interfaces()); } catch (e) { res.status(500).json({ error: req.t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }) }); }
  });
  if (lastValues) {
    app.put('/api/diagnostics/project', json, (req, res) => {
      const id = req.body?.id ?? null;
      if (id !== null && (typeof id !== 'string' || !id || id.length > 200)) return res.status(400).json({ error: req.t('Ungültige Angabe „id“.') });
      if (id !== null && projectExists && !projectExists(id)) return res.status(404).json({ error: req.t('Projekt nicht gefunden.') });
      res.json({ id: lastValues.select(id) });
    });
  }
  app.post('/api/diagnostics/search', json, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (body.interfaces != null && !(Array.isArray(body.interfaces) && body.interfaces.every((x) => typeof x === 'string'))) {
      return res.status(400).json({ error: req.t('Ungültige Angabe „interfaces“.') });
    }
    if (body.addresses != null && (typeof body.addresses !== 'string' || body.addresses.length > 4000)) return res.status(400).json({ error: req.t('Ungültige Angabe „addresses“.') });
    try {
      const o = { timeoutMs: body.timeoutMs, interfaces: body.interfaces ?? null, addresses: body.addresses ?? null };
      res.json(monitor ? await monitor.run(o, { manual: true }) : await discovery.search({ ...o, connections: connections?.list() ?? [] }));
    } catch (e) {
      if (e instanceof InvalidTargets) {
        const msg = e.code === 'limit' ? req.t('Zu viele Adressen ({n}): höchstens {max} sind erlaubt (entspricht einem /22-Netz).', { n: e.detail, max: e.max })
          : e.code === 'forbidden' ? req.t('Adresse nicht erlaubt: {detail} (keine Multicast-, Broadcast-, Loopback- oder 0.x-Ziele).', { detail: e.detail })
            : req.t('Ungültige Adresse: {detail}', { detail: e.detail });
        return res.status(400).json({ error: msg, code: `targets-${e.code}` });
      }
      if (e instanceof DiscoveryBusy) return res.status(409).json({ error: req.t('Die Suche läuft bereits.'), code: 'busy' });
      res.status(500).json({ error: req.t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }) });
    }
  });
  const guard = (fn) => (req, res) => {
    try { fn(req, res); } catch (e) {
      if (e?.status) { if (e.extra?.retryAfter) res.set('Retry-After', String(e.extra.retryAfter)); return res.status(e.status).json({ error: e.translate(req.t), ...e.extra }); }
      res.status(500).json({ error: req.t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }) });
    }
  };
  const linksOf = (sts, usb) => {
    const back = (k) => !!usb?.devices.some((d) => usbKey(d.id) === k);
    const links = {};
    for (const x of sts) if (x.connected && x.connection?.key) links[x.connection.key] = 'open';
    for (const x of sts) if (x.inUse && x.linkKey) links[x.linkKey] = 'busy';
    for (const x of sts) {
      const k = x.target?.key;
      if (k && links[k] !== 'open' && links[k] !== 'busy' && x.error && x.error.code !== 'none' && x.error.code !== 'occupied' && !(x.error.code === 'usbGone' && back(k))) links[k] = 'error';
    }
    return links;
  };
  const toolsOf = () => (toolsBus ? toolsBus() : bus) ?? null;
  const poolBuses = () => app.locals.toolsPool?.all() ?? [];
  const allTools = () => (toolLanes ? toolLanes.all() : [toolBus, ...poolBuses()]).filter(Boolean);
  const globalTools = () => (toolLanes ? toolLanes.global() : [toolBus, ...poolBuses()]).filter(Boolean);
  const choiceIds = toolLanes?.choices ?? [];
  const noChoice = { chosen: null, active: null, auto: false };
  const missing = (st, bound, more = []) => {
    if (!routingSecure) return {};
    const out = {};
    if (routingSecure.rememberFailed?.()) out.routingKeyRememberFailed = true;
    const keys = [bound, ...more, st.monitors?.group?.active, st.monitors?.busmon?.active, ...Object.values(st.projects ?? {}).map((p) => p.active), ...choiceIds.map((id) => st.monitors?.[id]?.active), st.active].filter((k) => typeof k === 'string' && k.startsWith('routing:'));
    for (const k of keys) {
      const card = k.slice('routing:'.length);
      const iface = (st.result?.interfaces ?? []).find((i) => i.name === card);
      if (!iface || !routingSecuredBySearch(st.result, iface)) continue;
      if (routingSecure.key()) {
        const u = routingSecure.unconfirmed?.();
        if (u) out.routingKeyUnconfirmed = u;
        return out;
      }
      if (routingSecure.offByProject?.()) return out;
      let ring = null;
      try { const x = secureAccess?.keyring?.state(); if (x) ring = { exists: x.exists, protected: x.protected, locked: x.locked, damaged: x.damaged }; } catch { }
      const locked = routingSecure.lockedProject?.();
      out.routingKeyMissing = { card, keyring: ring, ...(locked && { reason: 'projectLocked', project: locked }) };
      return out;
    }
    return out;
  };
  const usbView = ({ devices, status }) => ({ devices: devices.map(({ path: _p, timing: _t, ...d }) => { const info = usbInfo?.(usbKey(d.id)); return info ? { ...d, info } : d; }), status });
  const diagState = (req, prj = null) => {
    const noMonitor = () => {
      const saved = connections?.getActive() ?? null;
      return { result: null, running: false, error: null, active: null, auto: true, ...(!saved || saved === CONNECTION_AUTO ? { automatic: true } : {}), chosen: saved === CONNECTION_AUTO ? null : saved };
    };
    const st = monitor ? monitor.state(prj) : noMonitor();
    const snap = monitor ? st : undefined;
    const stOf = new Map();
    const statusOf = (b) => { if (!stOf.has(b)) stOf.set(b, b.status(snap)); return stOf.get(b); };
    const tools = toolBus ?? toolsOf();
    const insts = [...new Set([...registry.holders(), tools, ...allTools()].filter(Boolean))];
    const sts = insts.map(statusOf);
    const links = linksOf(sts, st.usb);
    const bound = [...globalTools(), ...groups()].filter(Boolean).map((b) => statusOf(b).jobKey).find(Boolean) ?? null;
    const bmKeys = busmons().map(statusOf).filter((x) => x.running).map((x) => x.connection?.key ?? x.target?.key ?? null).filter((k) => k?.startsWith('tunnel:') || usbIdOf(k));
    const mBound = (b) => { try { const k = b?.bound?.(); return typeof k === 'string' ? k : null; } catch { return null; } };
    const monitorsOut = {};
    for (const { id, mode } of [{ id: 'group', mode: 'group' }, { id: 'busmon', mode: 'busmon' }, ...registry.list()]) {
      const b = registry.get(id);
      monitorsOut[id] = { ...(st.monitors?.[id] ?? noChoice), mode, ...(mBound(b) && { bound: mBound(b) }) };
    }
    for (const id of choiceIds) {
      const jobKey = toolLanes.of(id).map((b) => statusOf(b).jobKey).find(Boolean) ?? null;
      monitorsOut[id] = { ...(st.monitors?.[id] ?? noChoice), mode: 'tool', ...(jobKey && { bound: jobKey }) };
    }
    return { ...st, ...(st.usb && { usb: usbView(st.usb) }), monitors: monitorsOut, busmonitorKey: bmKeys[0] ?? null, busmonitorKeys: [...new Set(bmKeys)],
      ...missing(st, bound, choiceIds.map((id) => monitorsOut[id]?.bound)),
      tools: { target: tools ? statusOf(tools).target ?? null : null, ...(bound && { bound }) }, links, link: links[st.active ?? st.chosen] ?? 'idle',
      ...(prj && { projectBound: globalTools().map(statusOf).find((x) => x.jobKey && x.jobProject === prj)?.jobKey ?? null }) };
  };
  const strip = ({ projectBound: _b, ...out }) => out;
  const projectView = (req, prj) => {
    const full = diagState(req, prj);
    const own = full.projects?.[prj] ?? (() => { const c = projectConnections?.get(prj) ?? null; return { chosen: c, active: null, auto: true, ...(!c && { automatic: true }) }; })();
    const { projects: _p, projectBound, ...out } = full;
    const { auto: _a, automatic: _m, unreachable: _u, ...base } = out;
    return { ...base, active: own.active ?? null, chosen: own.chosen ?? null, auto: !!own.auto, ...(own.automatic && { automatic: true }), ...(own.unreachable && { unreachable: true }), ...(own.cloud && { cloud: own.cloud }), link: full.links[own.active ?? own.chosen] ?? 'idle',
      tools: { target: own.active ? (out.tools?.target?.key === own.active ? out.tools.target : { key: own.active, kind: String(own.active).startsWith('routing:') ? 'routing' : usbIdOf(own.active) ? 'usb' : 'tunnel' }) : null, bound: projectBound ?? undefined },
      ...(multicastOf && { multicast: multicastOf(prj) ?? undefined }) };
  };
  if (projectConnections) {
    const knownProject = (req, res) => {
      const prj = req.params.prj;
      if (typeof prj !== 'string' || !prj || prj.length > 200 || (projectExists && !projectExists(prj))) { res.status(404).json({ error: req.t('Projekt nicht gefunden.') }); return null; }
      return prj;
    };
    app.get('/api/diagnostics/projects/:prj/connection', (req, res) => { const prj = knownProject(req, res); if (prj) res.json(projectView(req, prj)); });
    app.put('/api/diagnostics/projects/:prj/connection', json, (req, res) => {
      const prj = knownProject(req, res);
      if (!prj) return;
      const key = req.body?.key ?? null;
      if (!validProjectChoice(key)) return res.status(400).json({ error: req.t('Ungültige Verbindung.'), code: 'active' });
      if (cloudSerialOf(key) && !monitor?.state(prj).projects?.[prj]?.cloud?.some((c) => c.key === key)) return res.status(400).json({ error: req.t('Ungültige Verbindung.'), code: 'active' });
      projectConnections.set(prj, key);
      const own = monitor?.state(prj).projects?.[prj] ?? { chosen: projectConnections.get(prj), active: null };
      res.json({ chosen: own.chosen ?? null, active: own.active ?? null });
    });
  }
  if (projectConnections && cloudTokens) {
    const tokenRoute = (fn) => (req, res) => {
      const prj = typeof req.params.prj === 'string' && req.params.prj && req.params.prj.length <= 200 && (!projectExists || projectExists(req.params.prj)) ? req.params.prj : null;
      if (!prj) return res.status(404).json({ error: req.t('Projekt nicht gefunden.') });
      const serial = /^[0-9A-Fa-f]{12}$/.test(req.params.serial) ? req.params.serial.toUpperCase() : null;
      if (!serial || !monitor?.state(prj).projects?.[prj]?.cloud?.some((c) => c.serial?.toUpperCase() === serial)) return res.status(404).json({ error: req.t('Cloud-Gerät nicht gefunden.'), code: 'cloudDevice' });
      try { fn(req, serial); } catch (e) {
        if (e instanceof CloudTokenError) return res.status(400).json({ error: req.t('Ungültiges Zugangs-Token (1 bis {max} sichtbare Zeichen ohne Leerzeichen).', { max: MAX_TOKEN }), code: 'invalid', field: 'token' });
        throw e;
      }
      res.json({ key: `cloud:${serial}`, serial, token: cloudTokens.has(serial) });
    };
    app.put('/api/diagnostics/projects/:prj/cloud/:serial/token', json, tokenRoute((req, serial) => cloudTokens.set(serial, req.body?.token)));
    app.delete('/api/diagnostics/projects/:prj/cloud/:serial/token', tokenRoute((_req, serial) => cloudTokens.remove(serial)));
  }
  const projectOfView = (v) => (typeof v === 'string' && v && v.length <= 200 && projectExists?.(v) ? v : null);
  app.get('/api/diagnostics/state', (req, res) => res.json(strip(diagState(req, projectOfView(req.query.project)))));
  if (connections) {
    const choose = (id, key, project) => {
      if (String(key ?? '').startsWith('cloud:')) {
        if (!project || !projectConnections || !monitor?.state(project).projects?.[project]?.cloud?.some((c) => c.key === key)) throw new StoreError(400, 'Ungültige Verbindung.', { code: 'active' });
        projectConnections.setMonitorCloud(id, { project, key });
      } else {
        connections.setMonitorChoice(id, key);
        projectConnections?.setMonitorCloud(id, null);
      }
    };
    const toolChoice = (id, req, res) => {
      const key = req.body?.key === CONNECTION_AUTO ? null : req.body?.key ?? null;
      const project = projectOfView(req.body?.project);
      choose(id, key, project);
      const after = monitor?.state(project).monitors?.[id] ?? { chosen: key, active: null };
      res.json({ chosen: after.chosen, active: after.active });
    };
    const monitorChoice = (idOf) => guard((req, res) => {
      const id = idOf(req);
      if (choiceIds.includes(id)) return toolChoice(id, req, res);
      const inst = registry.get(id);
      const mode = registry.modeOf(id);
      if (!inst || !mode) return notFoundMonitor(req, res);
      registry.touch(id);
      const key = req.body?.key === CONNECTION_AUTO ? null : req.body?.key ?? null;
      if (inst.recording?.()) throw new StoreError(409, 'Zum Ändern der Verbindung den Monitor anhalten.', { code: 'monitorRunning' });
      const st = monitor?.state();
      if (mode === 'busmon' && st && isRouterTunnel(st.result, key)) throw new StoreError(400, 'Ein Router unterstützt keinen Busmonitor – bitte ein Interface oder Routing wählen.', { code: 'busmonitorRouter' });
      const project = projectOfView(req.body?.project);
      choose(id, key, project);
      const after = monitor?.state(project).monitors[id] ?? noChoice;
      inst?.reconcile();
      res.json({ chosen: after.chosen, active: after.active });
    });
    if (bus) app.put('/api/diagnostics/monitor/connection', json, monitorChoice(() => 'group'));
    if (busmonitor) app.put('/api/diagnostics/busmonitor/connection', json, monitorChoice(() => 'busmon'));
    app.put('/api/diagnostics/monitors/:id/connection', json, monitorChoice((req) => req.params.id));
    if (choiceIds.includes('linescan')) app.put('/api/diagnostics/linescan/connection', json, monitorChoice(() => 'linescan'));
    if (choiceIds.includes('device')) app.put('/api/diagnostics/device/connection', json, monitorChoice(() => 'device'));
    if (choiceIds.includes('progmode')) app.put('/api/diagnostics/progmode/connection', json, monitorChoice(() => 'progmode'));
    app.get('/api/diagnostics/connections', guard((req, res) => res.json(connections.list())));
    const tester = connectionTest ?? createConnectionTester({ accessCandidates: accessCandidatesFor({ secureAccess, getResult: () => monitor?.state().result ?? null }), onEvent: sharedEventLog(log, 'Verbindungstest', 'Tunnel') });
    app.post('/api/diagnostics/connections/test', json, async (req, res) => {
      try { res.json(await tester.test(req.body)); } catch (e) { res.status(500).json({ error: req.t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }) }); }
    });
    app.post('/api/diagnostics/connections', json, guard((req, res) => res.status(201).json(connections.add(req.body))));
    app.put('/api/diagnostics/connections/:id', json, guard((req, res) => res.json(connections.update(req.params.id, req.body))));
    app.delete('/api/diagnostics/connections/:id', guard((req, res) => res.json(connections.remove(req.params.id))));
  }
  const keyring = secureAccess?.keyring ?? null;
  const unlockKeyring = (password) => unlockKeyringFor(keyring, password);
  if (routingSecure) {
    const reconcileAll = () => { for (const b of [...registry.holders(), ...allTools(), ...(testRuns?.buses() ?? [])]) b?.reconcile?.(); };
    const keyOfBody = (b) => {
      if (typeof b.knxkeys === 'string' && b.knxkeys !== '') {
        let ring;
        try { ring = readKeyring(Buffer.from(b.knxkeys, 'base64'), typeof b.password === 'string' ? b.password : ''); } catch (e) {
          if (!(e instanceof KeyringReadError)) throw e;
          throw e.code === 'password' ? new ConnectionError(400, 'Das Passwort der importierten Datei ist falsch.', { code: 'foreignPassword' }) : new ConnectionError(400, 'Die Datei ist kein Schlüsselbund (.knxkeys).', { code: 'format' });
        }
        if (!ring.backbone?.key) throw new ConnectionError(400, 'Die Datei enthält keinen Backbone Key.', { code: 'noBackbone' });
        return Uint8Array.from(Buffer.from(ring.backbone.key, 'base64'));
      }
      if (typeof b.key === 'string' && /^[0-9a-fA-F]{32}$/.test(b.key.trim())) return Uint8Array.from(Buffer.from(b.key.trim(), 'hex'));
      throw new ConnectionError(400, 'Der Backbone Key ist ungültig (32 Hexadezimalzeichen oder 16 Byte).', { code: 'invalid', field: 'key' });
    };
    app.put('/api/diagnostics/routing-secure/session', express.json({ limit: '1mb', type: 'application/json' }), guard((req, res) => {
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      const key = keyOfBody(b);
      const remember = b.remember === true && !!keyring;
      if (remember) unlockKeyring(b.keyringPassword);
      routingSecure.setSessionKey(key, { remember: remember ? () => keyring.setBackbone({ key }) : null });
      reconcileAll();
      res.json({ remember });
    }));
    app.delete('/api/diagnostics/routing-secure/session', guard((req, res) => {
      routingSecure.setSessionKey(null);
      reconcileAll();
      res.json({ ok: true });
    }));
  }
  if (secureAccess?.ram) {
    const session = createSecureAccessSessionApi({ ram: secureAccess.ram, keyring });
    app.get('/api/diagnostics/secure-access/session/pending', guard((req, res) => res.json(session.pending())));
    app.get('/api/diagnostics/secure-access/session', guard((req, res) => res.json(session.list())));
    app.put('/api/diagnostics/secure-access/session', json, guard((req, res) => res.json(session.put(req.body))));
    app.delete('/api/diagnostics/secure-access/session', guard((req, res) => res.json(session.remove(req.query))));
  }
  function notFoundMonitor(req, res) { return res.status(404).json({ error: req.t('Monitor nicht gefunden.'), code: 'notFound' }); }
  const registryFailure = (req, res, e) => {
    const text = {
      invalidId: () => req.t('Ungültige Kennung des Monitors (Kleinbuchstaben, Ziffern und Bindestrich, höchstens 24 Zeichen).'),
      invalidMode: () => req.t('Ungültige Art des Monitors (group oder busmon).'),
      modeMismatch: () => req.t('Der Monitor {id} hat eine andere Art.', { id: e.params?.id ?? '' }),
      tooMany: () => req.t('Es sind schon {max} Monitore dieser Art geöffnet.', { max: e.params?.max ?? '' }),
      unsupported: () => req.t('Weitere Monitore werden hier nicht unterstützt.'),
    }[e.code] ?? (() => e.message);
    return res.status(e.status).json({ error: text(), code: e.code, ...(e.code === 'tooMany' && { max: e.params?.max }) });
  };
  const instOf = (idOf) => (req, res, next) => {
    const id = idOf(req);
    const inst = registry.get(id);
    if (!inst) return notFoundMonitor(req, res);
    registry.touch(id);
    req.monitorId = id;
    req.monitorInst = inst;
    req.monitorMode = registry.modeOf(id);
    next();
  };
  const projectFromBody = (req, res) => {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    if (b.project === undefined || b.project === null) return { project: b.project };
    if (typeof b.project !== 'string' || !b.project || b.project.length > 200) { res.status(400).json({ error: req.t('Ungültige Angabe „project“.'), code: 'invalid' }); return false; }
    if (projectExists && !projectExists(b.project)) { res.status(404).json({ error: req.t('Projekt nicht gefunden.') }); return false; }
    return { project: b.project };
  };
  const startOf = async (req, res) => {
    const got = projectFromBody(req, res);
    if (!got) return;
    const { project } = got;
    try { res.json(await req.monitorInst.start(project === undefined ? {} : { project })); } catch (e) {
      if (e instanceof BusError && e.code === 'closed') return notFoundMonitor(req, res);
      throw e;
    }
  };
  const operations = createOperationLinks();
  const sendOf = async (req, res) => {
      const inst = req.monitorInst;
      if (req.monitorMode === 'busmon') return res.status(409).json({ error: req.t('Im Busmonitor wird nichts gesendet.'), code: 'busmonitorActive' });
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      const data = b.data ?? [];
      const okData = Array.isArray(data) && data.length <= 14 && data.every((x) => Number.isInteger(x) && x >= 0 && x <= 255);
      if (!Number.isInteger(b.ga) || b.ga < 1 || b.ga > 0xffff || !['write', 'read'].includes(b.service) || !okData
        || (b.small && (data.length !== 1 || data[0] > 0x3f)) || (b.service === 'write' && !data.length)) {
        return res.status(400).json({ error: req.t('Ungültiges Telegramm.'), code: 'invalid' });
      }
      const readFor = b.service === 'read' && b.readFor !== undefined && b.readFor !== null ? b.readFor : null;
      if (readFor !== null && (typeof readFor !== 'string' || !readFor || readFor.length > 200)) return res.status(400).json({ error: req.t('Ungültige Angabe „readFor“.'), code: 'invalid' });
      if (readFor !== null && projectExists && !projectExists(readFor)) return res.status(404).json({ error: req.t('Projekt nicht gefunden.') });
      const writeFor = b.service === 'write' && b.writeFor !== undefined && b.writeFor !== null ? b.writeFor : null;
      if (writeFor !== null && (typeof writeFor !== 'string' || !writeFor || writeFor.length > 200)) return res.status(400).json({ error: req.t('Ungültige Angabe „writeFor“.'), code: 'invalid' });
      if (writeFor !== null && projectExists && !projectExists(writeFor)) return res.status(404).json({ error: req.t('Projekt nicht gefunden.') });
      const wrote = () => { if (writeFor !== null) lastValues?.setFor(writeFor, { dst: b.ga, data, small: !!b.small }); };
      const cloudViaOf = (p) => {
        if (typeof p !== 'string' || !p || !projectExists?.(p)) return null;
        const m = monitor?.state(p).projects?.[p];
        const key = m?.pick ? m.pick() : m?.active;
        return typeof key === 'string' && key.startsWith('cloud:') ? key : null;
      };
      const from = readFor ?? writeFor;
      const own = inst.cloudProject?.() ?? null;
      const held = req.testRun ? inst.holds?.() ?? null : null;
      if (req.testRun && inst.active && !inst.active()) { const { status, error, code } = busFailure(req, new BusError('notConnected')); return res.status(status).json({ error, code }); }
      const bound = held && (held.startsWith('cloud:') || cloudViaOf(from)) ? held : null;
      let cloudVia = bound ? (bound.startsWith('cloud:') ? bound : null) : cloudViaOf(from);
      const op = typeof b.op === 'string' && b.op && b.op.length <= 64 ? `${from ?? ''}|${b.op}` : null;
      const sticky = op ? operations.keyOf(op) : null;
      if (sticky && from) cloudVia = sticky === inst.holds?.() && !own ? null : sticky;
      else if (from && !bound && !cloudVia && (own || b.direct === true) && projectExists?.(from)) {
        cloudVia = monitor?.state(from).projects?.[from]?.active ?? null;
        if (!cloudVia) return res.status(409).json({ error: req.t('Keine Verbindung zum Bus.'), code: 'none' });
      }
      const ownKey = bound ?? (from ? null : inst.holds?.() ?? null);
      let found = null;
      let securePrj = null;
      if (groupSend && groupSendTargets) {
        for (const p of new Set([...(cloudVia ? [from] : own ? [own] : []), b.project])) {
          if (typeof p !== 'string' || !p || p.length > 200) continue;
          let f = null;
          try { f = groupSendTargets(p, b.ga); } catch { return res.status(409).json({ error: req.t('Projekt nicht lesbar – es wurde nichts gesendet.'), code: 'projectUnreadable' }); }
          if (f?.secure) { found = f; securePrj = p; break; }
        }
      }
      if (!cloudVia) {
        try { inst.checkCloud?.(from ?? b.project); } catch (e) {
          const known = busFailure(req, e);
          if (!known) throw e;
          return res.status(known.status).json({ error: known.error, code: known.code });
        }
      }
      const groupNow = () => (inst.holds?.()?.startsWith('routing:') ? inst.routingGroup?.() ?? null : null);
      const group = sticky ? operations.groupOf(op) : ownKey ? groupNow() : null;
      const via = { ...((sticky ?? ownKey) && { key: sticky ?? ownKey }), ...(group && { group }) };
      if (found && b.service === 'read') {
        const direct = (via.key ?? cloudViaOf(securePrj) ?? '').startsWith('cloud:') ? readFor ?? securePrj : null;
        if (readFor !== null && !direct) lastValues?.expectRead(readFor, b.ga);
        try {
          const objectsOf = (t) => { try { return groupObjects ? groupObjects(securePrj, t.id, b.ga) : []; } catch { return []; } };
          const r = await groupSend.read({ project: securePrj, ga: b.ga, text: found.text, targets: found.targets, objectsOf, ...via });
          operations.bind(op, r.key, { group });
          const value = r.value && { group: true, dst: b.ga, service: 'response', data: r.value.data, small: r.value.small, src: r.ia };
          if (value) req.secureValue?.({ data: [...value.data], small: !!value.small });
          if (value && direct) lastValues?.receive(direct, value);
          else if (value) lastValues?.record(value, 'in');
          else if (readFor !== null && !direct) lastValues?.cancelRead(readFor, b.ga);
          return res.json({ ok: true, secure: true, device: r.device, answered: !!r.value });
        } catch (e) {
          if (readFor !== null && !direct) lastValues?.cancelRead(readFor, b.ga);
          return groupSendFailure(req, res, e, { read: true });
        }
      }
      if (found) {
        try {
          const r = await groupSend.send({ project: securePrj, ga: b.ga, text: found.text, data, small: !!b.small, targets: found.targets, ...via });
          operations.bind(op, r.key, { group });
          wrote();
          return res.json({ ok: true, secure: true, device: r.device });
        } catch (e) { return groupSendFailure(req, res, e); }
      }
      if (readFor !== null && !cloudVia) lastValues?.expectRead(readFor, b.ga);
      try {
        if (cloudVia) await cloudSend.send({ project: from, key: cloudVia, ...(group && { group }), ga: b.ga, service: b.service, data: b.service === 'read' ? [] : data, small: !!b.small });
        else if (sticky && sticky !== inst.holds?.()) throw new BusError('notConnected');
        else await inst.send({ ga: b.ga, service: b.service, data: b.service === 'read' ? [] : data, small: !!b.small, ...(typeof b.project === 'string' && b.project.length <= 200 && { project: b.project }) });
        operations.bind(op, cloudVia ?? inst.holds?.(), { group: cloudVia ? group : groupNow() });
        wrote();
        res.json({ ok: true });
      } catch (e) {
        if (readFor !== null && !cloudVia) lastValues?.cancelRead(readFor, b.ga);
        if (!(e instanceof BusError)) return res.status(500).json({ error: req.t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }) });
        const known = busFailure(req, e);
        if (known) return res.status(known.status).json({ error: known.error, code: known.code, ...(known.detail !== undefined && { detail: known.detail }) });
        if (e.code === 'timeout') return res.status(504).json({ error: req.t('Das Gerät hat das Telegramm nicht bestätigt.'), code: e.code });
        res.status(502).json({ error: req.t('Das Gerät hat das Telegramm abgelehnt ({detail}).', { detail: e.detail }), code: e.code });
      }
  };
  const instanceRoutes = (base, idOf) => {
    const of = instOf(idOf);
    app.get(base, of, (req, res) => res.json(telegramPage(req.monitorInst, req, (p) => !!p && !!projectExists?.(p))));
    app.post(`${base}/start`, of, json, startOf);
    app.post(`${base}/stop`, of, (req, res) => res.json(req.monitorInst.stop()));
    app.post(`${base}/clear`, of, (req, res) => res.json(req.monitorInst.clear()));
    app.put(`${base}/project`, of, json, (req, res) => {
      const got = projectFromBody(req, res);
      if (!got) return;
      res.json(req.monitorInst.setProject?.(got.project === undefined ? null : got.project) ?? req.monitorInst.status());
    });
    app.post(`${base}/send`, of, json, sendOf);
  };
  if (bus) instanceRoutes('/api/diagnostics/monitor', () => 'group');
  if (busmonitor) instanceRoutes('/api/diagnostics/busmonitor', () => 'busmon');
  app.get('/api/diagnostics/monitors', (req, res) => res.json(registry.list()));
  app.put('/api/diagnostics/monitors/:id', json, (req, res) => {
    const mode = req.body?.mode;
    try {
      const { inst, created } = registry.ensure(req.params.id, typeof mode === 'string' && MONITOR_MODES.includes(mode) ? mode : String(mode ?? ''));
      res.status(created ? 201 : 200).json({ id: req.params.id, mode, created, ...inst.status() });
    } catch (e) {
      if (e instanceof MonitorRegistryError) return registryFailure(req, res, e);
      throw e;
    }
  });
  app.delete('/api/diagnostics/monitors/:id', (req, res) => {
    if (registry.modeOf(req.params.id) && !['group', 'busmon'].includes(req.params.id)) projectConnections?.setMonitorCloud(req.params.id, null);
    if (!registry.remove(req.params.id)) return notFoundMonitor(req, res);
    res.json({ ok: true });
  });
  instanceRoutes('/api/diagnostics/monitors/:id', (req) => req.params.id);
  if (createRunBus) {
    const sendVia = (inst, body, t) => new Promise((resolve, reject) => {
      let status = 200;
      let value = null;
      const res = { status(c) { status = c; return res; }, json(b) { resolve({ status, body: value ? { ...b, value } : b }); return res; } };
      sendOf({ monitorInst: inst, monitorMode: 'group', testRun: true, body, t, secureValue: (v) => { value = v; } }, res).then(() => resolve({ status: 500, body: { code: 'internal' } }), reject);
    });
    const describeError = (x, t) => busFailure({ t }, new BusError(x.code, x.detail))?.error ?? t('Fehler bei der Verbindung zum Bus ({detail}).', { detail: x.detail || x.code });
    const runs = createTestRuns({ createRunBus, sendVia, open: openSecure, projectExists, describeError, log,
      onValue: lastValues && ((project, tg, dir) => { lastValues.receive(project, tg, dir, openSecure); if (tg?.service === 'response') lastValues.cancelRead(project, tg.dst); }) });
    testRuns = runs;
    app.locals.testRuns = runs;
    const runJson = express.json({ limit: '1mb', type: 'application/json' });
    const runGone = (req, res) => res.status(404).json({ error: req.t('Testlauf nicht gefunden.'), code: 'notFound' });
    app.post('/api/diagnostics/testruns', runJson, (req, res) => {
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      try {
        res.status(202).json(runs.start({ project: b.project, steps: b.steps, t: req.t }));
      } catch (e) {
        if (!(e instanceof TestRunError)) return res.status(500).json({ error: req.t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }) });
        res.status(e.status).json({ error: e.message, code: e.code, ...e.params });
      }
    });
    app.get('/api/diagnostics/testruns', (req, res) => {
      const project = typeof req.query.project === 'string' ? req.query.project : '';
      res.json((project && runs.latest(project)) || { state: 'idle' });
    });
    app.get('/api/diagnostics/testruns/:run', async (req, res) => {
      const view = await runs.waitChange(req.params.run, req.query.since, req.query.wait);
      if (!view) return runGone(req, res);
      res.json(view);
    });
    app.delete('/api/diagnostics/testruns/:run', (req, res) => {
      const view = runs.cancel(req.params.run);
      if (!view) return runGone(req, res);
      res.json(view);
    });
  }
  if (lineScan) {
    const refusal = {
      invalid: (req) => req.t('Ungültige Linie – erwartet wird „Bereich.Linie“, z. B. 1.1.'),
      busy: (req) => req.t('Es läuft bereits ein Linien-Scan.'),
      busmonitorActive: (req) => req.t('Der Busmonitor läuft – bitte erst anhalten.'),
      rfSemiUnreachable: (req) => req.t('Das semi-direktionale RF-Gerät ist nicht erreichbar – bitte die Programmiertaste drücken und erneut versuchen.'),
      none: (req) => req.t('Keine Verbindung gewählt oder gefunden – siehe die Verbindungsauswahl.'),
    };
    const scanJson = express.json({ limit: '8kb', type: 'application/json' });
    app.post('/api/diagnostics/linescan/jobs', scanJson, (req, res) => {
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      try {
        const job = lineScan.start({ line: b.line, details: b.details !== false, application: b.application !== false, status: b.status === true, apdu: b.apdu === true, project: typeof b.project === 'string' ? b.project : null, expect: Array.isArray(b.expect) ? b.expect : null, page: typeof b.page === 'string' ? b.page : null,
          job: { tag: jobTag(req, { scope: 'project', project: projectIdOf(b), meta: { line: String(b.line ?? '') } }) } });
        res.status(202).json(lineScan.view(job));
      } catch (e) {
        if (!(e instanceof LineScanError)) return res.status(500).json({ error: req.t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }) });
        res.status(e.status).json({ error: (refusal[e.code] ?? (() => e.message))(req), code: e.code });
      }
    });
    app.post('/api/diagnostics/linescan/recheck', express.json({ limit: '1kb', type: 'application/json' }), async (req, res) => {
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      try {
        res.json(await lineScan.recheck(b.address, { project: typeof b.project === 'string' ? b.project : null }));
      } catch (e) {
        if (e instanceof LineScanError) {
          const text = { ...refusal, invalid: (r) => r.t('Ungültige physikalische Adresse – erwartet wird „Bereich.Linie.Gerät“, z. B. 1.1.5.') };
          return res.status(e.status).json({ error: (text[e.code] ?? (() => e.message))(req), code: e.code });
        }
        if (e instanceof BusError) {
          const known = busFailure(req, e);
          if (known) return res.status(known.status).json({ error: known.error, code: known.code, ...(known.detail !== undefined && { detail: known.detail }) });
          return res.status(e.code === 'timeout' ? 504 : 502).json({ error: req.t('Fehler bei der Verbindung zum Bus ({detail}).', { detail: e.detail || e.code }), code: e.code });
        }
        res.status(500).json({ error: req.t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }) });
      }
    });
    app.get('/api/diagnostics/linescan', (req, res) => {
      const job = lineScan.latest();
      res.json(job ? lineScan.view(job) : { state: 'idle' });
    });
    const notFound = (req, res) => res.status(404).json({ error: req.t('Scan nicht gefunden.'), code: 'notFound' });
    app.get('/api/diagnostics/linescan/jobs/:job', (req, res) => {
      const job = lineScan.get(req.params.job);
      if (!job) return notFound(req, res);
      res.json(lineScan.view(job));
    });
    app.delete('/api/diagnostics/linescan/jobs/:job', (req, res) => {
      const job = lineScan.cancel(req.params.job);
      if (!job) return notFound(req, res);
      res.json(lineScan.view(job));
    });
  }
  if (progModeSearch) {
    const searchJson = express.json({ limit: '1kb', type: 'application/json' });
    app.post('/api/diagnostics/progmode/jobs', searchJson, (req, res) => {
      const b = req.body && typeof req.body === 'object' ? req.body : {};
      try {
        res.status(202).json(progModeSearch.view(progModeSearch.start({ project: b.project ?? null, job: { tag: jobTag(req, { scope: 'project', project: projectIdOf(b) }) } })));
      } catch (e) {
        if (e instanceof ProgModeSearchError) return res.status(e.status).json({ error: e.code, code: e.code });
        res.status(500).json({ error: req.t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }) });
      }
    });
    app.get('/api/diagnostics/progmode', (req, res) => {
      const job = progModeSearch.latest();
      res.json(job ? progModeSearch.view(job) : { state: 'idle' });
    });
    const searchGone = (req, res) => res.status(404).json({ error: 'notFound', code: 'notFound' });
    app.get('/api/diagnostics/progmode/jobs/:job', (req, res) => {
      const job = progModeSearch.seen(req.params.job);
      if (!job) return searchGone(req, res);
      res.json(progModeSearch.view(job));
    });
    app.delete('/api/diagnostics/progmode/jobs/:job', (req, res) => {
      const job = progModeSearch.cancel(req.params.job);
      if (!job) return searchGone(req, res);
      res.json(progModeSearch.view(job));
    });
  }
  if (online && onlineTarget) onlineRoutes(app, { online, onlineTarget, busFailure, editGuard });
  if (device) {
    const refusal = {
      invalid: (req) => req.t('Ungültige physikalische Adresse – erwartet wird „Bereich.Linie.Gerät“, z. B. 1.1.5.'),
      busy: (req) => req.t('Es läuft bereits eine Geräteaktion.'),
      busmonitorActive: (req) => req.t('Der Busmonitor läuft – bitte erst anhalten.'),
      none: (req) => req.t('Keine Verbindung gewählt oder gefunden – siehe die Verbindungsauswahl.'),
      secureUnsupported: (req) => req.t('Das Gerät arbeitet im sicheren Modus (KNX Secure), im Projekt ist die sichere Inbetriebnahme aber nicht aktiviert – bitte im Eigenschaften-Panel des Geräts aktivieren (mit dem Gerätezertifikat) oder das Gerät zurücksetzen.'),
    };
    const fail = (req, res, e) => {
      if (typeof e?.translate === 'function' && Number.isInteger(e.status)) return res.status(e.status).json({ error: e.translate(req.t), ...e.extra });
      if (e instanceof ProgramError || e instanceof LoadRunError || e instanceof IaProgramError || e instanceof DeviceResetError) {
        const status = ['masterResetUnsupported', 'invalidDevices', 'invalidMode', 'badKind'].includes(e.code) ? 400 : 409;
        return res.status(status).json({ error: req.t('Die Programmierung ist nicht möglich ({code}).', { code: e.code }), code: e.code, params: e.params });
      }
      if (e instanceof DeviceError) return res.status(e.status).json({ error: (refusal[e.code] ?? (() => e.message))(req), code: e.code });
      if (e instanceof ProgModeError) {
        const text = {
          unsupported: () => req.t('Dieses Gerät unterstützt das Schalten des Programmiermodus nicht (Maskenversion {mask}).', { mask: e.detail || '?' }),
          noReply: () => req.t('Das Gerät antwortet nicht.'), closed: () => req.t('Das Gerät hat die Verbindung beendet.'),
          refused: () => req.t('Das Gerät hat den Programmiermodus nicht übernommen.'), verify: () => req.t('Das Gerät hat den Programmiermodus nicht übernommen.'),
          secureNoSync: () => req.t('Das Gerät antwortet nicht auf den gesicherten Zugriff – der Tool Key des Projekts passt nicht. Bitte das Gerät in den Werkszustand zurücksetzen oder das Projekt prüfen.'),
          secureApduTooSmall: () => req.t('Der Weg zum Gerät erlaubt nur {apdu} Oktette je Telegramm; für KNX Secure sind mindestens {minimum} nötig.', e.params ?? {}),
        }[e.code] ?? (() => e.message);
        return res.status(e.code === 'noReply' ? 504 : e.code === 'closed' ? 502 : 409).json({ error: text(), code: e.code, detail: e.detail, ...(e.params && { params: e.params }), ...(e.restored !== undefined && { restored: e.restored }) });
      }
      if (e instanceof BusError) {
        const known = busFailure(req, e);
        if (known) return res.status(known.status).json({ error: known.error, code: known.code, ...(known.detail !== undefined && { detail: known.detail }) });
        return res.status(e.code === 'timeout' ? 504 : 502).json({ error: req.t('Fehler bei der Verbindung zum Bus ({detail}).', { detail: e.detail || e.code }), code: e.code });
      }
      return res.status(500).json({ error: req.t('Interner Fehler: {detail}', { detail: String(e?.message ?? e) }) });
    };
    const deviceJson = express.json({ limit: '1kb', type: 'application/json' });
    const bodyOf = (req) => (req.body && typeof req.body === 'object' ? req.body : {});
    const projectOf = projectIdOf;
    const FROM = ['linescan', 'device', 'progmode', 'project'];
    const fromOf = (b) => (b.from === undefined || b.from === null ? null : FROM.includes(b.from) ? b.from : undefined);
    const badFrom = (req, res) => res.status(400).json({ error: req.t('Ungültige Angabe „from“.'), code: 'invalid' });
    app.post('/api/diagnostics/device/check', deviceJson, async (req, res) => {
      const b = bodyOf(req);
      if (fromOf(b) === undefined) return badFrom(req, res);
      try { res.json(await device.check(b.address, { application: b.application === true, project: projectOf(b), from: fromOf(b) })); } catch (e) { fail(req, res, e); }
    });
    app.post('/api/diagnostics/device/ip', deviceJson, async (req, res) => {
      const b = bodyOf(req);
      if (fromOf(b) === undefined) return badFrom(req, res);
      try { res.json(await device.readIp(b.address, { project: projectOf(b), from: fromOf(b) })); } catch (e) { fail(req, res, e); }
    });
    app.post('/api/diagnostics/device/progmode', deviceJson, async (req, res) => {
      const b = bodyOf(req);
      if (typeof b.on !== 'boolean') return res.status(400).json({ error: req.t('Ungültige Angabe „on“.'), code: 'invalid' });
      if (fromOf(b) === undefined) return badFrom(req, res);
      try { res.json(await device.setProgMode(b.address, b.on, { project: projectOf(b), from: fromOf(b) })); } catch (e) { fail(req, res, e); }
    });
    app.post('/api/diagnostics/device/blink/jobs', deviceJson, (req, res) => {
      const b = bodyOf(req);
      if (fromOf(b) === undefined) return badFrom(req, res);
      try { res.status(202).json(device.view(device.startBlink(b.address, { project: projectOf(b), from: fromOf(b) }))); } catch (e) { fail(req, res, e); }
    });
    app.get('/api/diagnostics/device/blink', (req, res) => {
      const job = device.latest();
      res.json(job ? device.view(job) : { state: 'idle' });
    });
    const gone = (req, res) => res.status(404).json({ error: req.t('Auftrag nicht gefunden.'), code: 'notFound' });
    if (deviceTarget) {
      app.post('/api/diagnostics/device/memory/jobs', deviceJson, (req, res) => {
        const b = bodyOf(req);
        if (fromOf(b) === undefined) return badFrom(req, res);
        try {
          const target = deviceTarget(String(b.project ?? ''), String(b.device ?? ''));
          const params = applyParams(target.model, typeof b.params === 'boolean' ? b.params : undefined);
          res.status(202).json(device.readView(device.startRead(target.address, target.model, { params, project: projectOf(b), from: fromOf(b), ...(typeof b.op === 'string' && b.op && b.op.length <= 64 && { op: b.op }),
            job: { tag: jobTag(req, { scope: 'project', project: projectOf(b), device: String(b.device ?? ''), meta: { address: target.address } }) } })));
        } catch (e) { fail(req, res, e); }
      });
      app.get('/api/diagnostics/device/memory', (req, res) => {
        const job = device.latestRead();
        res.json(job ? device.readView(job) : { state: 'idle' });
      });
      app.get('/api/diagnostics/device/memory/jobs/:job', (req, res) => {
        const job = device.get(req.params.job);
        if (!job?.meta || !('appId' in job.meta)) return gone(req, res);
        res.json(device.readView(job));
      });
      app.delete('/api/diagnostics/device/memory/jobs/:job', (req, res) => {
        const job = device.cancel(req.params.job);
        if (!job?.meta || !('appId' in job.meta)) return gone(req, res);
        res.json(device.readView(job));
      });
    }
    if (deviceBus && deviceBusTarget) {
      const base = '/api/projects/:prj/devices/:dev/device-bus';
      const busJson = express.json({ limit: '24kb', type: 'application/json' });
      const bad = (field) => new DeviceBusError(400, 'invalid', N_('Ungültige Angabe „{field}“.'), { field });
      const ctxOf = (req) => ({ project: String(req.params.prj), deviceId: String(req.params.dev) });
      const sid = (b) => (typeof b.sessionId === 'string' && b.sessionId.length <= 100 ? b.sessionId : (() => { throw bad('sessionId'); })());
      const hexBytes = (v) => { if (typeof v !== 'string' || v.length % 2 || v.length > 8192 || !/^[0-9a-fA-F]*$/.test(v)) throw bad('hex'); return Uint8Array.from(Buffer.from(v, 'hex')); };
      const guardWrite = (req) => editGuard?.(req, String(req.params.prj));
      app.post(`${base}/open`, busJson, async (req, res) => {
        try { const c = ctxOf(req); res.json(await deviceBus.open({ ...c, address: deviceBusTarget(c.project, c.deviceId).address })); } catch (e) { fail(req, res, e); }
      });
      app.post(`${base}/prop-read`, busJson, async (req, res) => {
        try {
          const b = bodyOf(req);
          res.json({ hex: Buffer.from(await deviceBus.propRead(sid(b), { ...ctxOf(req), obj: b.obj, pid: b.pid, start: b.start, count: b.count, elemSize: b.elemSize })).toString('hex') });
        } catch (e) { fail(req, res, e); }
      });
      app.post(`${base}/prop-write`, busJson, async (req, res) => {
        try {
          const b = bodyOf(req);
          guardWrite(req);
          res.json(await deviceBus.propWrite(sid(b), { ...ctxOf(req), obj: b.obj, pid: b.pid, start: b.start, elemSize: b.elemSize, bytes: hexBytes(b.hex), system: b.system === true }));
        } catch (e) { fail(req, res, e); }
      });
      app.post(`${base}/mem-read`, busJson, async (req, res) => {
        try {
          const b = bodyOf(req);
          res.json({ hex: Buffer.from(await deviceBus.memRead(sid(b), { ...ctxOf(req), address: b.address, length: b.length })).toString('hex') });
        } catch (e) { fail(req, res, e); }
      });
      app.post(`${base}/mem-write`, busJson, async (req, res) => {
        try {
          const b = bodyOf(req);
          guardWrite(req);
          res.json(await deviceBus.memWrite(sid(b), { ...ctxOf(req), address: b.address, bytes: hexBytes(b.hex), system: b.system === true }));
        } catch (e) { fail(req, res, e); }
      });
      for (const [name, method, writes] of [['func-command', 'funcCommand', true], ['func-state', 'funcState', false]]) {
        app.post(`${base}/${name}`, busJson, async (req, res) => {
          try {
            const b = bodyOf(req);
            if (writes) guardWrite(req);
            const r = await deviceBus[method](sid(b), { ...ctxOf(req), obj: b.obj, pid: b.pid, service: b.service, bytes: b.hex === undefined ? undefined : hexBytes(b.hex) });
            res.json({ returnCode: r.returnCode, service: r.service, hex: Buffer.from(r.data).toString('hex') });
          } catch (e) { fail(req, res, e); }
        });
      }
      app.post(`${base}/authorize`, busJson, async (req, res) => {
        try {
          const b = bodyOf(req);
          if (typeof b.key !== 'string' || !/^[0-9a-fA-F]{8}$/.test(b.key)) throw bad('key');
          res.json(await deviceBus.authorize(sid(b), { ...ctxOf(req), key: parseInt(b.key, 16) }));
        } catch (e) { fail(req, res, e); }
      });
      app.post(`${base}/device-descriptor`, busJson, async (req, res) => {
        try { res.json(await deviceBus.deviceDescriptor(sid(bodyOf(req)), ctxOf(req))); } catch (e) { fail(req, res, e); }
      });
      app.post(`${base}/restart`, busJson, async (req, res) => {
        try { const b = bodyOf(req); guardWrite(req); res.json(await deviceBus.restart(sid(b), ctxOf(req))); } catch (e) { fail(req, res, e); }
      });
      app.post(`${base}/close`, busJson, async (req, res) => {
        try { res.json(await deviceBus.close(sid(bodyOf(req)), ctxOf(req))); } catch (e) { fail(req, res, e); }
      });
    }
    if (infoTarget) {
      const isInfo = (job) => !!job?.meta?.info;
      app.post('/api/diagnostics/device/info/jobs', deviceJson, (req, res) => {
        const b = bodyOf(req);
        if (fromOf(b) === undefined) return badFrom(req, res);
        try {
          if (typeof b.address === 'string' && !b.device) {
            const prj = projectOf(b);
            const known = prj && (!projectExists || projectExists(prj)) ? prj : null;
            const t = infoTarget(known, '', b.address);
            return res.status(202).json(device.infoView(device.startInfo(b.address, { model: t.model, describe: t.describe, project: known, from: fromOf(b) })));
          }
          const target = infoTarget(String(b.project ?? ''), String(b.device ?? ''));
          res.status(202).json(device.infoView(device.startInfo(target.address, { model: target.model, groups: b.groups === true, groupsOnly: b.groupsOnly === true, projectGroups: target.projectGroups, describe: target.describe, project: projectOf(b), from: fromOf(b),
            job: { id: jobWish(req), tag: jobTag(req, { scope: 'window', project: projectOf(b), device: String(b.device ?? ''), meta: { address: target.address, groups: b.groups === true || b.groupsOnly === true, groupsOnly: b.groupsOnly === true } }) } })));
        } catch (e) { fail(req, res, e); }
      });
      app.get('/api/diagnostics/device/info', (req, res) => {
        const job = device.latestInfo();
        res.json(job ? device.infoView(job) : { state: 'idle' });
      });
      app.get('/api/diagnostics/device/info/jobs/:job', (req, res) => {
        const job = device.get(req.params.job);
        if (!isInfo(job)) return gone(req, res);
        res.json(device.infoView(job));
      });
      app.delete('/api/diagnostics/device/info/jobs/:job', (req, res) => {
        const job = device.get(req.params.job);
        if (!isInfo(job)) return gone(req, res);
        res.json(device.infoView(device.cancel(req.params.job)));
      });
    }
    if (program && programHooks) {
      if (programQueue) programQueueRoutes(app, { queue: programQueue, symbolsWrite, editGuard, projectExists, projectLocked, lockedError, serverId });
      const programJson = express.json({ limit: '64kb', type: 'application/json' });
      const isProgram = (job) => !!job?.meta?.items;
      app.post('/api/diagnostics/device/program/jobs', programJson, async (req, res) => {
        const received = Date.now();
        const b = bodyOf(req);
        try {
          const project = String(b.project ?? '');
          const kind = String(b.kind ?? '');
          const mode = b.mode === undefined ? 'button' : b.mode;
          editGuard?.(req, project);
          const batch = typeof b.batch === 'string' ? b.batch.slice(0, 64) : null;
          const noTask = () => { if (programQueue?.taskActive?.()) throw new DeviceError(409, 'busy'); };
          noTask();
          await deviceBus?.closeFor?.({ project });
          const items = await programHooks.targets({ project, kind, devices: b.devices, mode, oldIas: b.oldIas, batch });
          noTask();
          const job = program.start({ kind, project, items, mode, keepIa: b.keepIa === true, batch, startedAt: b.startedAt, receivedAt: received, onDevice: programHooks.onDevice({ project, keepIa: b.keepIa === true }),
            job: { tag: jobTag(req, { scope: 'project', project, meta: { kind, devices: Array.isArray(b.devices) ? b.devices.filter((x) => typeof x === 'string').slice(0, 500) : [] } }) } });
          res.status(202).json(program.view(job));
        } catch (e) { fail(req, res, e); }
      });
      app.get('/api/diagnostics/device/program', (req, res) => {
        const job = program.latest();
        res.json(job ? program.view(job) : { state: 'idle' });
      });
      app.get('/api/diagnostics/device/program/written', (req, res) => {
        try {
          const state = programHooks.written(String(req.query.project ?? ''), String(req.query.device ?? ''));
          if (!state) return res.status(404).json({ error: req.t('Für dieses Gerät ist kein geladenes Abbild bekannt.'), code: 'noWrittenState' });
          res.json(state);
        } catch (e) { fail(req, res, e); }
      });
      app.get('/api/diagnostics/device/program/jobs/:job', (req, res) => {
        const job = program.get(req.params.job);
        if (!isProgram(job)) return gone(req, res);
        res.json(program.view(job));
      });
      app.post('/api/diagnostics/device/program/jobs/:job/answer', programJson, (req, res) => {
        const job = program.get(req.params.job);
        if (!isProgram(job)) return gone(req, res);
        const answer = req.body?.answer;
        if (answer !== 'yes' && answer !== 'no') return res.status(400).json({ error: req.t('Ungültige Angabe „answer“.'), code: 'invalid' });
        if (!program.answer(req.params.job, answer === 'yes')) return res.status(409).json({ error: req.t('Der Auftrag stellt gerade keine Frage.'), code: 'noQuestion' });
        res.json(program.view(job));
      });
      app.delete('/api/diagnostics/device/program/jobs/:job', (req, res) => {
        const job = program.get(req.params.job);
        if (!isProgram(job)) return gone(req, res);
        program.cancel(req.params.job);
        res.json(program.view(job));
      });
    }
    app.get('/api/diagnostics/device/blink/jobs/:job', (req, res) => {
      const job = device.get(req.params.job);
      if (!job) return gone(req, res);
      res.json(device.view(job));
    });
    app.delete('/api/diagnostics/device/blink/jobs/:job', (req, res) => {
      const job = device.cancel(req.params.job);
      if (!job) return gone(req, res);
      res.json(device.view(job));
    });
  }
}
