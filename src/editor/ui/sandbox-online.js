import { N_ } from '../../shared/core/i18n.js';
import { createRunner, errorKeyOf, eventRequest, scriptWriter, copyValues, acceptWrite, denied, coded, MAX_WRITES } from '../../shared/platform/sandbox.js';
import { MAX_PROTOCOL_TEXT } from '../../shared/platform/sandbox-worker.js';
import { updatesOf } from '../../shared/core/calc/script-write.js';
import { assignHistory } from '../../shared/core/logic.js';
import { SANDBOX_ONLINE_WORKER_SOURCE } from './sandbox-worker-online.js';

export const ONLINE_WORKER_URL = 'data:text/javascript;charset=utf-8,' + encodeURIComponent(SANDBOX_ONLINE_WORKER_SOURCE);
export const ONLINE_CANCEL_GRACE_MS = 3000;
const MAX_PROGRESS_TEXT = 200;
const MAX_PROGRESS_PER_SECOND = 50;

const CODES = {
  ended: () => coded(N_('Die Online-Sitzung wurde beendet.')),
  reply: () => coded(N_('Ungültige Antwort der Online-Sitzung.')),
  args: (m) => coded(N_('Ungültige Argumente für {name}()'), { name: String(typeof m.name === 'string' ? m.name : '').slice(0, 80) }),
  cfgSet: () => coded(N_('Die Online-Konfiguration des Skript-Workers ist bereits gesetzt.')),
  cfgInvalid: () => coded(N_('Die Online-Konfiguration des Skript-Workers ist ungültig.')),
  cfgMissing: () => coded(N_('Die Online-Konfiguration des Skript-Workers fehlt.')),
};
export const codeError = (m) => (Object.hasOwn(CODES, m.code) ? CODES[m.code](m) : null);

export function acceptProgress(m) {
  const out = {};
  if (typeof m.text === 'string' && m.text.length <= MAX_PROGRESS_TEXT) out.text = m.text;
  if (typeof m.value === 'number' && Number.isFinite(m.value)) out.value = m.value;
  return 'text' in out || 'value' in out ? out : null;
}

export async function runOnlineEventHandler(model, values, btn, setRef, activeRefs, session = {}) {
  const { endpoint, token, lang = 'de', onProgress, signal, onCancel, graceMs = ONLINE_CANCEL_GRACE_MS, deliver, charset } = session;
  const result = (extra) => ({ changed: [], updates: [], error: null, canceled: false, partial: false, ...extra });
  if (!model.script || !btn.handler) return result();
  if (signal?.aborted) return result({ canceled: true });
  let canceled = false;
  let graceTimer = null;
  let windowStart = 0;
  let inWindow = 0;
  let queued = null;
  let queueTimer = null;
  const show = (p) => { try { onProgress?.(p); } catch (e) { console.warn('Fortschrittsanzeige:', e); } };
  const flushQueued = () => {
    clearTimeout(queueTimer); queueTimer = null;
    if (queued) { const q = queued; queued = null; windowStart = Date.now(); inWindow = 1; show(q); }
  };
  const progress = (m) => {
    const p = acceptProgress(m);
    if (!p) { console.warn('Skript der Applikation: Fortschrittsmeldung des Workers verworfen'); return; }
    queued = { ...queued, ...p };
    const now = Date.now();
    if (now - windowStart >= 1000) { windowStart = now; inWindow = 0; }
    if (inWindow < MAX_PROGRESS_PER_SECOND) { inWindow++; const q = queued; queued = null; show(q); return; }
    queueTimer ??= setTimeout(flushQueued, Math.max(0, windowStart + 1000 - now));
  };
  const base = copyValues(values);
  const copy = copyValues(values);
  const writer = scriptWriter(model, copy, { active: activeRefs, charset });
  const effects = [];
  let writes = 0;
  let chars = 0;
  let queue = Promise.resolve();
  let broken = null;
  let over = false;
  const stop = (e) => { if (over || broken) return; broken = e; runner.dispose(); };
  const write = (m) => {
    if (over || broken) return;
    const w = acceptWrite(model, m.ref, m.v, m.x);
    chars += typeof m.v === 'string' ? m.v.length : 0;
    if (!w || m.n !== ++writes || writes > MAX_WRITES || chars > MAX_PROTOCOL_TEXT) {
      console.warn('Skript der Applikation: Schreibzugriff des Workers verworfen (fremde Referenz, falsche Nummer oder zu viele)');
      stop(coded(N_('Ungültiger Schreibzugriff des Skript-Workers.')));
      return;
    }
    queue = queue.then(async () => {
      const fx = await writer.write(...w);
      const { e, c, n, on, off } = writer.wire(fx);
      effects.push(fx);
      if (over || broken) return;
      Promise.resolve().then(() => deliver(m.n, { e, c, n, on, off })).catch((err) => { if (err?.status !== 404 && err?.status !== 410) stop(err); });
    }).catch(stop);
  };
  const written = async () => {
    over = true;
    await queue;
    const updates = updatesOf(effects, base, copy);
    return { updates, changed: updates.map(([ref]) => ref), history: { start: assignHistory(base), end: assignHistory(copy) } };
  };
  const runner = createRunner(model.script, { url: ONLINE_WORKER_URL, init: false, onProgress: progress, onWrite: write, codeError });
  const onAbort = () => {
    canceled = true;
    Promise.resolve().then(() => onCancel?.()).catch(() => { });
    graceTimer = setTimeout(() => runner.dispose(), graceMs);
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    if (runner.error) return result({ error: runner.error.message });
    await runner.call({ type: 'online-config', endpoint, token, lang }, { expect: 'ready', timeout: null });
    await runner.call({ type: 'init', script: model.script });
    await runner.call(eventRequest(model, base, btn, activeRefs), { timeout: null });
    const done = await written();
    if (canceled) return result({ ...done, canceled: true, partial: true });
    for (const [ref, nv] of done.updates) setRef?.(ref, nv);
    return result(done);
  } catch (err) {
    const part = { ...(await written()), partial: true };
    const e = broken ?? denied(err, effects);
    if (canceled) return result({ ...part, canceled: true, ...(e?.timeout ? {} : { scriptError: String(e?.message ?? e).slice(0, 500) }) });
    return result({ ...part, error: String(e?.message ?? e).slice(0, 500), ...errorKeyOf(e) });
  } finally {
    flushQueued();
    clearTimeout(graceTimer);
    signal?.removeEventListener('abort', onAbort);
    runner.dispose();
  }
}
