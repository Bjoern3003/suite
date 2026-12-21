import { N_ } from '../../shared/core/i18n.js';
import { parseAddress } from '../../shared/core/line-scan.js';
import { iaText } from '../../shared/core/knxip.js';
import { ManagedError } from '../store/managed-store.mjs';
import { crossSite } from './flash.mjs';
import { pingIp, isCanonicalIpv4 } from '../system/ip-ping.mjs';
import { windowOf } from './window.mjs';

const RUN_SLOTS = 5;
const RUN_MAX = 5000;
const RUN_BODY = 1024 * 1024;

export function createPing({ files, send = () => {}, helpers, access = null, managed = null, now = () => Date.now(), ipPing = pingIp } = {}) {
  const results = new Map();

  const record = (kind, target, reachable, fw) => {
    const entry = { kind, target, reachable, at: now(), ...(kind === 'knx' ? { firmware: fw?.firmware ?? null, version: fw?.version ?? null } : {}) };
    results.set(`${kind}:${target}`, entry);
    send('ping', entry);
    return entry;
  };
  const runs = new Map();

  const recordKnx = (ia, v) => {
    const fw = v?.reachable ? v.firmware : null;
    const entry = record('knx', iaText(ia), Boolean(v?.reachable), fw);
    if (fw) { try { managed?.observeFirmware(iaText(ia), fw); } catch { } }
    return entry;
  };
  const shape = ({ target, reachable, at, firmware, version }) => ({ target, reachable, at, ...(firmware !== undefined ? { firmware, version } : {}) });

  const outRun = (r) => ({ way: r.way, running: r.running, done: r.done, total: r.total, active: [...r.active], owner: r.owner, ...(r.error ? { error: r.error } : {}) });
  const errorOf = (e) => {
    const code = e?.code ?? e?.extra?.code ?? (e?.status === 404 ? 'notFound' : e instanceof ManagedError ? 'invalid' : 'internal');
    if (e instanceof ManagedError || e?.status) return { code, ...(e.text ? { text: e.text } : {}), ...(e.params ? { params: e.params } : {}) };
    return { code: 'internal', text: N_('Interner Fehler: {reason}'), params: { reason: String(e?.message ?? e) } };
  };

  function startRun(way, items, owner) {
    const run = { way, running: true, done: 0, total: items.length, active: [], owner, error: null };
    runs.set(way, run);
    const emit = () => { try { send('pingrun', outRun(run)); } catch { } };
    emit();
    let next = 0;
    const check = async (item) => {
      if (way === 'ip') {
        let v = null;
        try { v = await ipPing(item.ip); } catch { v = null; }
        record('ip', item.ip, v);
      } else recordKnx(item.ia, await files.ping(item.ia));
    };
    const worker = async () => {
      while (next < items.length) {
        const item = items[next]; next += 1;
        run.active.push(item.request);
        emit();
        try { await check(item); } catch (e) { if (!run.error) run.error = errorOf(e); }
        run.active.splice(run.active.indexOf(item.request), 1);
        run.done += 1;
        if (run.done >= run.total) run.running = false;
        emit();
      }
    };
    for (let i = 0; i < Math.min(RUN_SLOTS, items.length); i += 1) worker().catch(() => {});
    return run;
  }

  function routeAll(req, res, fail) {
    const run = async () => {
      if (req.method !== 'POST') throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
      if (!access && crossSite(req)) throw new ManagedError(403, 'forbiddenOrigin', N_('Anfrage von einer fremden Seite abgelehnt'));
      const body = await helpers.readJson(req, { limit: RUN_BODY });
      const way = body?.way;
      const invalid = () => new ManagedError(400, 'invalid', N_('Ungültige Anfrage'));
      if (way !== 'knx' && way !== 'ip') throw invalid();
      if (!Array.isArray(body.requests) || body.requests.length === 0 || body.requests.length > RUN_MAX) throw invalid();
      const items = body.requests.map((r) => {
        if (way === 'knx') {
          const ia = r && typeof r.address === 'string' ? parseAddress(r.address) : null;
          if (ia === null || ia === 0 || ia === 0xffff) throw invalid();
          return { ia, request: { address: iaText(ia) } };
        }
        if (!r || !isCanonicalIpv4(r.ip)) throw invalid();
        return { request: { ip: r.ip }, ip: r.ip };
      });
      if (runs.get(way)?.running) throw new ManagedError(409, 'busy', N_('Es läuft bereits ein Lauf'));
      startRun(way, items, windowOf(req));
      return helpers.json(res, 202, { way, total: items.length });
    };
    run().catch((e) => fail(res, e));
    return true;
  }

  function route(req, res, url, fail) {
    if (url.pathname === '/api/ping/all') return routeAll(req, res, fail);
    if (url.pathname !== '/api/ping') return false;
    const run = async () => {
      if (req.method !== 'POST') throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
      if (!access && crossSite(req)) throw new ManagedError(403, 'forbiddenOrigin', N_('Anfrage von einer fremden Seite abgelehnt'));
      const body = await helpers.readJson(req);
      const hasAddress = body?.address !== undefined && body?.address !== null && body?.address !== '';
      const hasIp = body?.ip !== undefined && body?.ip !== null && body?.ip !== '';
      let ia = null;
      if (hasAddress) {
        ia = parseAddress(body.address);
        if (ia === null || ia === 0 || ia === 0xffff) throw new ManagedError(400, 'badAddress', N_('Ungültige Physikalische Adresse des Geräts'));
      }
      if (hasIp && !isCanonicalIpv4(body.ip)) throw new ManagedError(400, 'badIp', N_('Ungültige IP-Adresse des Geräts'));
      if (!hasAddress && !hasIp) throw new ManagedError(400, 'badAddress', N_('Ungültige Physikalische Adresse des Geräts'));

      const [ipRes, knxRes] = await Promise.allSettled([
        hasIp ? ipPing(body.ip) : Promise.resolve(undefined),
        hasAddress ? files.ping(ia) : Promise.resolve(undefined),
      ]);
      const out = { knx: null, ip: null };
      if (hasIp) out.ip = shape(record('ip', body.ip, ipRes.status === 'fulfilled' ? ipRes.value : null));
      if (hasAddress) {
        if (knxRes.status === 'fulfilled') {
          out.knx = shape(recordKnx(ia, knxRes.value));
        }
        else if (!(hasIp && knxRes.reason instanceof ManagedError && knxRes.reason.code === 'noConnection')) throw knxRes.reason;
      }
      return helpers.json(res, 200, out);
    };
    run().catch((e) => fail(res, e));
    return true;
  }

  return { route, snapshot: () => [...results.values()], runs: () => [...runs.values()].map(outRun) };
}
