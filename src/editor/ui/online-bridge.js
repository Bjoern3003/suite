import { N_ } from '../../shared/core/i18n.js';
import { runOnlineEventHandler } from './sandbox-online.js';

const HEARTBEAT_DEFAULT_MS = 1500;

export function resolveEndpoint(endpoint, pageUrl) {
  try {
    const page = new URL(pageUrl);
    const url = new URL(endpoint, page);
    return /^https?:$/.test(url.protocol) && url.origin === page.origin ? url.href : null;
  } catch { return null; }
}

export async function runOnlineButton({ api, project, device, model, values, btn, setRef, activeRefs, charset, lang = 'de', onProgress, onSession, onState, signal, pageUrl = globalThis.location?.href, graceMs, run = runOnlineEventHandler }) {
  const online = api.diagnostics.device.online;
  const empty = (extra) => ({ started: false, changed: [], updates: [], error: null, canceled: false, lost: false, partial: false, ...extra });
  if (signal?.aborted) return empty({ canceled: true });
  const ctl = new AbortController();
  const onOuterAbort = () => ctl.abort();
  signal?.addEventListener('abort', onOuterAbort, { once: true });
  let id = null;
  let timer = null;
  let lost = false;
  try {
    let s;
    try { s = await online.start(project, device, { mode: btn?.online ?? 'ConnectionOriented' }); }
    catch (e) { return empty({ error: String(e?.message ?? e), errorCode: e?.data?.code }); }
    id = s.jobId;
    try { onSession?.(s); } catch (e) { console.warn('Anzeige der Sitzung:', e); }
    const url = resolveEndpoint(s.endpoint, pageUrl);
    if (!url) { const key = N_('Ungültiger Endpunkt der Online-Sitzung'); return empty({ error: key, errorKey: key, errorCode: 'endpoint' }); }
    const gone = () => { lost = true; ctl.abort(); };
    let beating = false;
    const beat = async () => {
      if (beating) return;
      beating = true;
      try { const st = await online.heartbeat(id); onState?.(st); if (st?.state && st.state !== 'running') gone(); }
      catch (e) { if (e?.status === 404 || e?.status === 410) gone(); }
      finally { beating = false; }
    };
    const every = Number.isFinite(s.heartbeatMs) && s.heartbeatMs >= 200 ? Math.min(s.heartbeatMs, 5000) : HEARTBEAT_DEFAULT_MS;
    timer = setInterval(beat, every);
    const res = await run(model, values, btn, setRef, activeRefs, {
      endpoint: url, token: s.token, lang, onProgress, signal: ctl.signal, graceMs,
      onCancel: () => online.cancel(id), deliver: (n, wirkung) => online.effect(id, n, wirkung), charset,
    });
    if (onState) { try { onState(await online.get(id)); } catch { } }
    return { ...empty(), ...res, started: true, lost, partial: !!res.partial || lost };
  } finally {
    clearInterval(timer);
    signal?.removeEventListener('abort', onOuterAbort);
    if (id !== null) { try { await online.end(id); } catch { } }
  }
}
