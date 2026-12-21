import { N_ } from '../../shared/core/i18n.js';
import { attachmentHeader } from '../../shared/core/download.js';
import { ManagedError } from '../store/managed-store.mjs';
import { FLASH_LOG_NAME } from './flash-log.mjs';

const RE = /^\/api\/flash\/(log|log\/actions|log\/file|log\/actions\/([A-Za-z0-9_-]{1,64})\/file|esp-web-report)$/;
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : v === null || v === undefined ? null : String(v).slice(0, n));
const num = (v) => (Number.isFinite(v) ? v : null);
const VERIFY = new Set(['ok', 'other', 'back', 'timeout', 'skipped']);

export function createFlashLogRoutes({ log, settings, helpers, network = false, access = null, crossSite = () => false } = {}) {
  const { json, readJson } = helpers;
  const header = (res, name) => { res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.setHeader('Content-Disposition', attachmentHeader(name)); res.setHeader('Cache-Control', 'no-store'); };

  async function handle(req, res, url, m) {
    if (network && !access?.required) throw new ManagedError(403, 'noPassword', N_('Ohne Passwort im Netzbetrieb nicht erlaubt: Firmware aufspielen. Bitte OPENKNX_PASSWORD setzen.'));
    if (!access && crossSite(req)) throw new ManagedError(403, 'forbiddenOrigin', N_('Anfrage von einer fremden Seite abgelehnt'));
    const what = m[1];
    const get = req.method === 'GET' || req.method === 'HEAD';
    if (what === 'esp-web-report') {
      if (req.method !== 'POST') throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
      return json(res, 200, { ok: true, logId: report(await readJson(req)) });
    }
    if (what === 'log') {
      if (req.method === 'POST') {
        const body = await readJson(req);
        if (typeof body?.telegrams !== 'boolean') throw new ManagedError(400, 'badRequest', N_('Ungültige Angabe'));
        settings.set(body.telegrams);
      } else if (!get) throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
      return json(res, 200, await log.status());
    }
    if (!get) throw new ManagedError(405, 'method', N_('Diese Methode ist hier nicht erlaubt'));
    if (what === 'log/actions') return json(res, 200, await log.actions());
    if (what === 'log/file') {
      if (!(await log.status()).exists) throw new ManagedError(404, 'noLog', N_('Es gibt noch kein Log vom Aufspielen'));
      header(res, FLASH_LOG_NAME);
      await log.writeAll(res);
      return res.end();
    }
    const entry = (await log.actions()).find((a) => a.id === m[2]);
    if (!entry) throw new ManagedError(404, 'unknownAction', N_('Dieser Eintrag steht nicht (mehr) im Log vom Aufspielen'));
    header(res, log.actionFileName(entry));
    await log.writeAction(entry.id, res);
    return res.end();
  }

  function report(b) {
    const d = b?.device ?? {};
    const f = b?.file ?? {};
    const steps = (Array.isArray(b?.steps) ? b.steps : []).slice(0, 500).map((s) => ({ phase: str(s?.phase, 40) ?? '', done: num(s?.done), total: num(s?.total) }));
    const notes = (Array.isArray(b?.trace) ? b.trace : []).slice(0, 2000).map((t) => ({ event: 'trace', line: typeof t === 'string' ? t.slice(0, 500) : JSON.stringify(t)?.slice(0, 500) }));
    const v = b?.verify && VERIFY.has(b.verify.state) ? { state: b.verify.state, version: str(b.verify.version, 40), firmware: str(b.verify.firmware, 40) } : null;
    if (v) notes.push({ event: 'verify', ...v });
    const warn = v && (v.state === 'other' || v.state === 'timeout');
    const ok = b?.ok === true;
    const meta = { way: 'usb', mode: 'esp-web', device: str(d.name), sn: str(d.sn, 40), target: str(d.path ?? d.host), file: str(f.name, 120), size: num(f.size), sha256: /^[0-9a-f]{64}$/i.test(f.sha256 ?? '') ? f.sha256.toLowerCase() : null, source: str(f.source, 20), release: str(f.release, 80), version: str(b?.version, 40), firmware: str(b?.firmware, 40), reported: 'browser' };
    return log.record(meta, { steps, notes }, ok ? { result: warn ? 'warning' : 'ok', verify: v?.state ?? null } : { result: b?.error?.code === 'aborted' ? 'cancelled' : 'error', code: str(b?.error?.code, 60), error: { message: str(b?.error?.message, 2000) ?? str(b?.error?.code, 60) } });
  }

  return {
    route(req, res, url, fail) {
      const m = RE.exec(url.pathname);
      if (!m) return false;
      handle(req, res, url, m).catch((e) => { req.resume(); if (res.headersSent) res.destroy(); else fail(res, e); });
      return true;
    },
  };
}
